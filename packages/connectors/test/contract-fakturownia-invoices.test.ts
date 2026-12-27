/**
 * The invoice part of the Fakturownia contract check, against a stand-in only. The stand-in answers
 * for clients as the real trial account did on 2026-12-27 (200 to a deletion, then 404; a search by
 * the whole address), and for invoices as the README describes them. Its switches are the answers
 * nobody has seen yet: each of them has to end as a difference or as a refusal, never as a pass.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTRACT_CHECKS,
  contractExitCode,
  contractSummaryPl,
  runContractCheck,
  type ContractResult,
} from '../src/contract-check.js';
import { testHttp } from './fakes.js';
import { FA, TOKEN, Trial, type Row } from './fakturownia-trial.js';

const TAG = 'abc123def456';
const P = 'STONEKEEP_CONTRACT_';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
});
let fa: Trial;
beforeEach(() => {
  server.resetHandlers();
  fa = new Trial();
  server.use(...fa.handlers());
});

const options = {
  http: testHttp(),
  tag: () => TAG,
  now: () => new Date('2026-12-27T10:00:00Z'),
  standInBaseUrl: FA,
};
const env = (more: Record<string, string> = {}): Record<string, string> => ({
  [`${P}FAKTUROWNIA_DOMAIN`]: 'stonekeep-test',
  [`${P}FAKTUROWNIA_TOKEN`]: TOKEN,
  [`${P}FAKTUROWNIA_INVOICES`]: 'yes',
  ...more,
});
const check = (more: Record<string, string> = {}): Promise<ContractResult> =>
  runContractCheck('fakturownia', env(more), options);
const of = (r: ContractResult, id: string) => r.assumptions.find((a) => a.id === id);
const seen = (r: ContractResult): string[] =>
  r.assumptions.filter((a) => a.result === 'seen').map((a) => a.id);
const differs = (r: ContractResult): string[] =>
  r.assumptions.filter((a) => a.result === 'differs').map((a) => a.id);
/** No key, and no address of an invented buyer, is in what the check says. */
const silent = (r: ContractResult): void => {
  const text = JSON.stringify(r) + contractSummaryPl(r);
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain('@');
};
const stranger = (id: number): Row => ({
  ...{ id, client_id: 7, kind: 'vat', number: `FV/${id}` },
  buyer_name: 'Alice Liddell',
  buyer_email: 'alice@example.test',
});
const INVOICE_IDS = [
  ...['host', 'paging', 'client_fields', 'invoices_of_client', 'invoice_rows'],
  ...['no_search_by_buyer', 'categories', 'validation_error', 'other_errors', 'invoice_calls'],
  ...['invoice_after_anonymise', 'invoice_after_client_delete'],
];

describe('switched off', () => {
  it('nothing about invoices is asked or made, as before', async () => {
    const r = await runContractCheck(
      'fakturownia',
      env({ [`${P}FAKTUROWNIA_INVOICES`]: '' }),
      options,
    );
    expect(r).toMatchObject({ checked: true, cleanedUp: true });
    expect(seen(r).sort()).toEqual(
      [
        ...['address_compare', 'auth', 'client_calls', 'client_search'],
        ...['delete_answer', 'missing_client'],
      ].sort(),
    );
    for (const id of INVOICE_IDS) expect(of(r, id)?.result, id).toBe('not_checked');
    expect(fa.calls.filter((c) => c.startsWith('POST /invoices'))).toEqual([]);
    expect(r.remarksPl).toBeUndefined();
  });

  it('any other word than yes is refused before anything is called', async () => {
    const r = await check({ [`${P}FAKTUROWNIA_INVOICES`]: 'tak' });
    expect(r.checked).toBe(false);
    expect(r.reasonPl).toContain('ma mieć wartość yes');
    expect(fa.calls).toEqual([]);
  });

  it('the list of the command names the switch and what it makes', () => {
    const info = CONTRACT_CHECKS.find((c) => c.provider === 'fakturownia');
    expect(info?.optional?.map((o) => o.env)).toEqual([
      `${P}FAKTUROWNIA_INVOICES`,
      `${P}FAKTUROWNIA_CONNECTOR`,
    ]);
    expect(info?.optional?.[0]?.pl).toContain('dwie wymyślone faktury proforma');
    expect(info?.optional?.[0]?.pl).not.toContain('—');
  });
});

describe('an empty test account', () => {
  it('two clients and two proformas are made, read and removed; everything agrees', async () => {
    const r = await check();
    expect(differs(r)).toEqual([]);
    expect(r).toMatchObject({ checked: true, cleanedUp: true });
    expect(r.leftPl).toBeUndefined();
    // `host` is not shown by a stand-in, which has another address
    expect(seen(r)).toEqual(expect.arrayContaining(INVOICE_IDS.filter((id) => id !== 'host')));
    expect(of(r, 'host')?.result).toBe('not_checked');
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
    expect(contractExitCode(r)).toBe(0);
    expect(of(r, 'invoice_after_client_delete')?.note).toBe(
      'klient usunięty, faktura została z danymi nabywcy',
    );
    expect(r.remarksPl?.join(' ')).toContain('faktury bez karty tej osoby');
    // as on the real account: the list by the number of a client that is gone is no list
    expect(r.remarksPl?.join(' ')).toContain(
      'lista faktur po dawnym numerze klienta: odpowiedź nie jest listą (HTTP 404)',
    );
    silent(r);
  });

  it('only a proforma is made, and nothing is sent, cancelled or said to KSeF', async () => {
    await check();
    const writes = fa.calls.filter((c) => !c.startsWith('GET '));
    expect(fa.calls.filter((c) => c.startsWith('FORBIDDEN'))).toEqual([]);
    for (const w of writes)
      expect(w).toMatch(
        /^(POST \/(clients|invoices)\.json|(PUT|DELETE) \/(clients|invoices)\/\d+\.json)$/,
      );
    expect(writes.filter((w) => w === 'POST /invoices.json')).toHaveLength(2);
    expect(fa.calls.join('\n')).not.toMatch(/ksef|gov_|send|cancel|change_status|email_to/i);
    expect(fa.calls.some((c) => c.startsWith('PUT /invoices'))).toBe(false);
  });

  it('the invoices it makes are proformas of invented buyers with the mark of the check', async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.post(`${FA}/invoices.json`, async ({ request }) => {
        bodies.push(
          ((await request.clone().json()) as { invoice: Record<string, unknown> }).invoice,
        );
        return undefined;
      }),
    );
    await check();
    expect(bodies).toHaveLength(2);
    for (const b of bodies) {
      expect(b).toMatchObject({ kind: 'proforma', oid: `stonekeep-contract-${TAG}` });
      expect(String(b.buyer_name)).toMatch(/^Contract Check abc123def456 [BC]$/);
      expect(String(b.buyer_email)).toMatch(/@stonekeep-contract\.invalid$/);
      expect(Object.keys(b).join()).not.toMatch(/gov|ksef|send|email_to/i);
    }
  });

  it('a second run right after is the same: nothing of the first is in its way', async () => {
    const first = await check();
    const second = await check();
    expect(second.assumptions).toEqual(first.assumptions);
    expect(second.remarksPl).toEqual(first.remarksPl);
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
  });
});

describe('an account that is not empty', () => {
  it('an invoice that is not ours: nothing is written, and the result says why', async () => {
    fa.invoices = [stranger(1)];
    const r = await check();
    expect(seen(r)).toEqual(['auth']);
    expect(r.remarksPl?.[0]).toContain('faktury, które nie pochodzą z tego sprawdzenia (1)');
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    expect(fa.invoices).toHaveLength(1);
    expect(r.cleanedUp).toBeNull();
    silent(r);
  });

  it.each([
    ['a proforma of somebody with our kind of name only', { buyer_name: 'Contract Check GmbH' }],
    ['a VAT invoice with our name', { kind: 'vat', buyer_name: `Contract Check ${TAG} B` }],
    [
      'a proforma with our name and neither our mark nor our address',
      { kind: 'proforma', buyer_name: `Contract Check ${TAG} B` },
    ],
  ])('%s is not clearly ours: refused, and it stays', async (_n, more) => {
    fa.invoices = [{ ...stranger(1), ...more }];
    const r = await check();
    expect(seen(r)).toEqual(['auth']);
    expect(fa.invoices).toHaveLength(1);
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
  });

  it('a client named like ours that is not ours: refused, and it stays', async () => {
    fa.clients = [{ id: 1, name: 'Contract Check Sp. z o.o.', email: 'biuro@example.test' }];
    const r = await check();
    expect(seen(r)).toEqual(['auth']);
    expect(r.remarksPl?.[0]).toContain('nie rozpoznaje jako swoich (1)');
    expect(fa.clients).toHaveLength(1);
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
  });

  it('other clients of the test account are left alone', async () => {
    fa.clients = [{ id: 1, name: 'Sklep Testowy', email: 'sklep@example.test' }];
    const r = await check();
    expect(differs(r)).toEqual([]);
    expect(fa.clients).toEqual([{ id: 1, name: 'Sklep Testowy', email: 'sklep@example.test' }]);
  });

  it('a list too long to read in one page: refused', async () => {
    fa.clients = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: `K ${i}` }));
    const r = await check();
    expect(seen(r)).toEqual(['auth']);
    expect(r.remarksPl?.[0]).toContain('nie dała się przeczytać w całości');
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
  });

  it('what a run that broke off left behind is recognised, removed, and said', async () => {
    const old = '0123456789ab';
    fa.clients = [
      { id: 11, name: `Contract Check ${old}`, external_id: old, email: '' },
      // emptied by the step that broke off: no address any more
      {
        id: 12,
        name: `Contract Check ${old} B`,
        external_id: `stonekeep-contract-${old}-b`,
        email: '',
      },
      { id: 13, name: `Contract Check ${old} C`, external_id: `stonekeep-contract-${old}-c` },
    ];
    fa.invoices = [
      {
        ...{ id: 21, client_id: 12, kind: 'proforma', oid: `stonekeep-contract-${old}` },
        buyer_name: `Contract Check ${old} B`,
      },
      {
        ...{ id: 22, client_id: 13, kind: 'proforma' },
        buyer_name: `Contract Check ${old} C`,
        buyer_email: `contract-${old}-c@stonekeep-contract.invalid`,
      },
    ];
    const r = await check();
    expect(r.remarksPl?.[0]).toBe(
      'usunięto pozostałości przerwanego wcześniej sprawdzenia: faktury 2, klienci 3',
    );
    expect(differs(r)).toEqual([]);
    expect(r.cleanedUp).toBe(true);
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
  });

  it('without the switch an account with a left proforma is only read, as any account with an invoice', async () => {
    fa.invoices = [
      {
        id: 21,
        client_id: 12,
        kind: 'proforma',
        buyer_name: `Contract Check ${TAG} B`,
        oid: 'stonekeep-contract-x',
      },
    ];
    const r = await check({ [`${P}FAKTUROWNIA_INVOICES`]: '' });
    expect(seen(r)).toEqual(['auth']);
    expect(fa.invoices).toHaveLength(1);
  });
});

describe('answers that nobody has seen yet end as a difference, not as a pass', () => {
  it('the deletion of a client with an invoice is refused: the invoice is safe, and it is said', async () => {
    fa.clientWithInvoice = 'refuse';
    const r = await check();
    expect(of(r, 'invoice_after_client_delete')).toMatchObject({
      result: 'seen',
      note: 'usługa nie usunęła klienta z fakturą (HTTP 422)',
    });
    // the invoice goes first, and then the client can go too
    expect(r.cleanedUp).toBe(true);
    expect(fa.clients).toEqual([]);
  });

  it.each([
    ['cascade', 'klient usunięty, faktura zniknęła razem z nim'],
    ['blank', 'klient usunięty, dane nabywcy na fakturze zmieniły się'],
  ] as const)(
    'the deletion of a client takes its invoice along (%s): differs',
    async (mode, note) => {
      fa.clientWithInvoice = mode;
      const r = await check();
      expect(of(r, 'invoice_after_client_delete')).toMatchObject({ result: 'differs', note });
      expect(contractExitCode(r)).toBe(1);
      expect(fa.invoices).toEqual([]);
    },
  );

  it('emptying a card changes the buyer on its invoice: differs', async () => {
    fa.cardChangesInvoice = true;
    const r = await check();
    expect(of(r, 'invoice_after_anonymise')).toMatchObject({
      result: 'differs',
      note: 'dane nabywcy na fakturze zmieniły się',
    });
  });

  it('a filter by the address of the buyer exists after all: differs, and the parameter is named', async () => {
    fa.buyerFilter = true;
    const r = await check();
    expect(of(r, 'no_search_by_buyer')).toMatchObject({
      result: 'differs',
      note: 'parametr buyer_email wybrał fakturę po adresie nabywcy',
    });
  });

  it('a client without a name is taken: differs, and the name is put back', async () => {
    fa.takesNameless = true;
    const r = await check();
    expect(of(r, 'validation_error')).toMatchObject({ result: 'differs', note: 'HTTP 200' });
    expect(r.cleanedUp).toBe(true);
    expect(fa.clients).toEqual([]);
  });

  it('lists that leave out proformas: differs, with the reason that it may be the kind', async () => {
    fa.hidesProforma = true;
    const r = await check();
    expect(of(r, 'invoices_of_client')?.result).toBe('differs');
    expect(r.remarksPl?.join(' ')).toContain('lista faktur nie pokazała faktur proforma');
    // what no list shows is still removed, by the number the service gave it
    expect(r.cleanedUp).toBe(true);
    expect(fa.invoices).toEqual([]);
    expect(contractExitCode(r)).toBe(1);
  });

  it('a KSeF status on a proforma stops the check at once', async () => {
    fa.govStatus = 'processing';
    const r = await check();
    expect(r.remarksPl?.join(' ')).toContain('status KSeF');
    expect(fa.calls.filter((c) => c === 'POST /invoices.json')).toHaveLength(1);
    expect(of(r, 'invoices_of_client')?.result).toBe('not_checked');
    expect(fa.invoices).toEqual([]);
    expect(fa.clients).toEqual([]);
    expect(r.cleanedUp).toBe(true);
  });

  it.each(['not_applicable', 'not_connected'])(
    'the status %s is what the documentation says',
    async (s) => {
      fa.govStatus = s;
      expect(differs(await check())).toEqual([]);
    },
  );
});

describe('a break in the middle', () => {
  it('the second invoice is refused: what was made is removed, and the rest stays unchecked', async () => {
    fa.secondInvoice = HttpResponse.json({ code: 'error' }, { status: 422 });
    const r = await check();
    expect(r.remarksPl?.join(' ')).toContain('nie przyjęła wymyślonej faktury proforma (HTTP 422)');
    expect(of(r, 'invoices_of_client')?.result).toBe('not_checked');
    expect(r.cleanedUp).toBe(true);
    expect(fa.invoices).toEqual([]);
    expect(fa.clients).toEqual([]);
  });

  it('the answer to the second invoice is lost: the invoice is found by its mark and removed', async () => {
    fa.secondInvoice = 'throw';
    const r = await check();
    expect(fa.invoices).toEqual([]);
    expect(fa.clients).toEqual([]);
    expect(r.cleanedUp).toBe(true);
    expect(r.leftPl).toBeUndefined();
  });

  it('an invoice that cannot be removed is named, with the place to look for it', async () => {
    fa.invoiceDeletion = 'refused';
    const r = await check();
    expect(r.cleanedUp).toBe(false);
    // the clients could be removed, the invoices not
    expect(r.leftPl).toHaveLength(2);
    expect(fa.clients).toEqual([]);
    expect(r.leftPl?.[0]).toMatch(
      /^faktura proforma o identyfikatorze \d+, nabywca „Contract Check abc123def456 B” \(zakładka Przychody\)$/,
    );
    expect(of(r, 'invoice_calls')?.result).toBe('differs');
    expect(contractExitCode(r)).toBe(1);
    expect(contractSummaryPl(r)).toContain('MOGŁO ZOSTAĆ U DOSTAWCY: faktura proforma');
    silent(r);
  });

  it('a deletion that answers 200 and removes nothing is not believed', async () => {
    fa.invoiceDeletion = 'stays';
    const r = await check();
    expect(r.cleanedUp).toBe(false);
    expect(r.leftPl?.length).toBeGreaterThan(0);
    expect(of(r, 'invoice_calls')?.result).toBe('differs');
  });

  it('the next run after such a break removes it, once the service lets it', async () => {
    fa.invoiceDeletion = 'refused';
    await check();
    expect(fa.invoices).toHaveLength(2);
    fa.invoiceDeletion = 'works';
    const r = await check();
    expect(r.remarksPl?.[0]).toContain(
      'usunięto pozostałości przerwanego wcześniej sprawdzenia: faktury 2',
    );
    expect(r.cleanedUp).toBe(true);
    expect(fa.invoices).toEqual([]);
    expect(fa.clients).toEqual([]);
  });
});

describe('Fakturownia: the list of invoices of a client that is gone', () => {
  it('a service that answers with a list is told so, with the number of invoices', async () => {
    fa.listOfGoneClient = 'list';
    const r = await check();
    expect(differs(r)).toEqual([]);
    expect(r.remarksPl?.join(' ')).toContain('lista faktur po dawnym numerze klienta: faktur 1.');
    silent(r);
  });
});

describe('Fakturownia: after a run that was killed, the next run without the invoice part', () => {
  const plain = (): Promise<ContractResult> => check({ [`${P}FAKTUROWNIA_INVOICES`]: '' });
  const leftClient = (id: number, letter: string): Row => ({
    id,
    name: `Contract Check 0123456789ab ${letter}`,
    external_id: `stonekeep-contract-0123456789ab-${letter.toLowerCase()}`,
  });
  const leftInvoice = (id: number, client: number, letter: string): Row => ({
    ...{ id, client_id: client, kind: 'proforma', number: `PRO/${id}` },
    buyer_name: `Contract Check 0123456789ab ${letter}`,
    oid: 'stonekeep-contract-0123456789ab',
  });

  it('names the proforma and the client that are left, says how to remove them, and writes nothing', async () => {
    fa.clients.push(leftClient(41, 'B'));
    fa.invoices.push(leftInvoice(42, 41, 'B'));
    const r = await plain();
    expect(r.leftPl).toEqual([
      'faktura proforma o identyfikatorze 42, nabywca „Contract Check 0123456789ab B” (zakładka Przychody), z wcześniejszego sprawdzenia',
      'klient o identyfikatorze 41, nazwa „Contract Check 0123456789ab B” (zakładka Klienci), z wcześniejszego sprawdzenia',
    ]);
    expect(r.remarksPl?.join(' ')).toContain(
      'pozostałości wcześniejszego, przerwanego sprawdzenia (faktury proforma: 1, klienci: 1)',
    );
    expect(r.remarksPl?.join(' ')).toContain('na pytanie o faktury odpowiedz tak');
    expect(r.remarksPl?.join(' ')).toContain('dopóki te faktury są na koncie');
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    expect(contractSummaryPl(r)).toContain(
      'MOGŁO ZOSTAĆ U DOSTAWCY: faktura proforma o identyfikatorze 42',
    );
    // and the run with the invoice part does remove them
    const second = await check();
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
    expect(second.leftPl).toBeUndefined();
  });

  it('a client alone that is left is named too, and the part about clients still runs', async () => {
    fa.clients.push(leftClient(41, 'C'));
    const r = await plain();
    expect(r.leftPl).toHaveLength(1);
    expect(r.leftPl?.[0]).toContain('klient o identyfikatorze 41');
    // something is left at the provider: that is never a clean pass
    expect(contractExitCode(r)).toBe(1);
    expect(seen(r)).toContain('client_search');
    expect(fa.clients.map((c) => c.id)).toEqual([41]);
  });

  it('an invoice of somebody else: said plainly, and nothing of it is named', async () => {
    fa.invoices.push(stranger(9));
    const r = await plain();
    expect(r.leftPl).toBeUndefined();
    expect(r.remarksPl).toEqual([
      'na koncie są faktury, więc to uruchomienie niczego nie zapisało: bez części o fakturach sprawdzenie zapisuje tylko na koncie bez żadnej faktury',
    ]);
    expect(JSON.stringify(r)).not.toContain('Alice');
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
  });

  it('an empty account: nothing is said, as before', async () => {
    const r = await plain();
    expect(r.remarksPl).toBeUndefined();
    expect(r.leftPl).toBeUndefined();
  });
});
