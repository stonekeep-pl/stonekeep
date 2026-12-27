/**
 * The part of the contract check in which the program's own connector works on the account, against
 * stand-ins only. What the connector says is never taken as the proof: after each step the check
 * reads the account itself, and these tests look into the stand-in a third time.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONTRACT_CHECKS,
  contractExitCode,
  contractSummaryPl,
  runContractCheck,
  type ConnectorSeen,
  type ContractResult,
} from '../src/contract-check.js';
import { testHttp } from './fakes.js';
import { FA, TOKEN, Trial } from './fakturownia-trial.js';

const TAG = 'abc123def456';
const P = 'STONEKEEP_CONTRACT_';

const server = setupServer();
let hosts: string[] = [];
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  server.events.on('request:start', ({ request }) => {
    hosts.push(`${request.method} ${new URL(request.url).host}`);
  });
});
afterAll(() => {
  server.close();
});
let fa: Trial;
beforeEach(() => {
  hosts = [];
  server.resetHandlers();
  fa = new Trial();
});

const options = { http: testHttp(), tag: () => TAG, now: () => new Date('2026-12-27T10:00:00Z') };
const json = (body: unknown, status = 200): Response =>
  HttpResponse.json(body as Record<string, unknown>, { status });
const op = (r: ContractResult, name: string): ConnectorSeen | undefined =>
  r.connector?.find((o) => `${o.resource}.${o.operation}` === name);
const names = (r: ContractResult, result: ConnectorSeen['result']): string[] =>
  (r.connector ?? []).filter((o) => o.result === result).map((o) => `${o.resource}.${o.operation}`);
/** No key, no address and no number of an invented person is in what the check says. */
const silent = (r: ContractResult, secrets: string[]): void => {
  const text =
    JSON.stringify({ ...r, leftPl: undefined }) + contractSummaryPl({ ...r, leftPl: [] });
  for (const s of [...secrets, '@', TAG, 'contract-abc']) expect(text).not.toContain(s);
};

// ------------------------------------------------------------- Fakturownia

const FA_OPERATIONS = [
  ...['client_card.search', 'client_card.export', 'client_card.erase', 'client_card.confirm'],
  ...['client_contact.search', 'client_contact.erase', 'client_contact.confirm'],
  ...['other_client.search', 'invoice.search', 'invoice.export', 'invoice_not_linked.manual'],
];
/** Named in every result, and no record of the check can stand there: seen without a record. */
const FA_NOTHING = ['cost_invoice.manual'];

describe('Fakturownia: the program’s own connector on a trial account', () => {
  const env = (more: Record<string, string> = {}): Record<string, string> => ({
    [`${P}FAKTUROWNIA_DOMAIN`]: 'stonekeep-test',
    [`${P}FAKTUROWNIA_TOKEN`]: TOKEN,
    [`${P}FAKTUROWNIA_CONNECTOR`]: 'yes',
    ...more,
  });
  const check = (more: Record<string, string> = {}): Promise<ContractResult> =>
    runContractCheck('fakturownia', env(more), { ...options, standInBaseUrl: FA });
  beforeEach(() => {
    server.use(...fa.handlers());
  });
  const writesTo = (what: string): string[] =>
    fa.calls.filter((c) => !c.startsWith('GET ') && c.includes(what));

  it('switched off: the result has no part about the connector and no further client is made', async () => {
    const r = await check({ [`${P}FAKTUROWNIA_CONNECTOR`]: '' });
    expect(r).toMatchObject({ checked: true, cleanedUp: true });
    expect(r.connector).toBeUndefined();
    expect(fa.calls.filter((c) => c.startsWith('POST '))).toEqual(['POST /clients.json']);
    expect(contractSummaryPl(r)).not.toContain('sam program');
  });

  it('any other word than yes is refused before anything is called', async () => {
    const r = await check({ [`${P}FAKTUROWNIA_CONNECTOR`]: 'tak' });
    expect(r.checked).toBe(false);
    expect(r.reasonPl).toContain('FAKTUROWNIA_CONNECTOR ma mieć wartość yes');
    expect(fa.calls).toEqual([]);
  });

  it('a production account is refused as before, and the connector is never made', async () => {
    const r = await check({ [`${P}FAKTUROWNIA_DOMAIN`]: 'sklep-anny' });
    expect(r).toMatchObject({ checked: false, host: null });
    expect(r.connector).toBeUndefined();
    expect(hosts).toEqual([]);
  });

  it('the list of the command names the switch and says what it does not touch', () => {
    const info = CONTRACT_CHECKS.find((c) => c.provider === 'fakturownia');
    const text = info?.optional?.find((o) => o.env === `${P}FAKTUROWNIA_CONNECTOR`)?.pl ?? '';
    expect(text).toContain('sam program');
    expect(text).toContain('Faktur łącznik nie zmienia');
    expect(text).not.toContain('—');
  });

  it('five invented people: every operation the connector implements is seen on a record', async () => {
    const r = await check();
    expect(names(r, 'differs')).toEqual([]);
    expect(r.assumptions.filter((a) => a.result === 'differs')).toEqual([]);
    expect(names(r, 'seen').sort()).toEqual([...FA_OPERATIONS, ...FA_NOTHING].sort());
    expect(
      r.connector?.filter((o) => o.on !== 'record').map((o) => `${o.resource}.${o.operation}`),
    ).toEqual(FA_NOTHING);
    expect(names(r, 'not_checked')).toEqual([]);
    expect(r).toMatchObject({ checked: true, cleanedUp: true });
    expect(r.leftPl).toBeUndefined();
    expect(r.remarksPl).toBeUndefined();
    // nothing of the run is left on the account
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
    expect(contractExitCode(r)).toBe(0);
    // an invoice is made twice and deleted twice by the check; nothing ever changes one
    expect(writesTo('/invoices')).toEqual([
      'POST /invoices.json',
      'POST /invoices.json',
      expect.stringMatching(/^DELETE \/invoices\/\d+\.json$/),
      expect.stringMatching(/^DELETE \/invoices\/\d+\.json$/),
    ]);
    expect(fa.calls.filter((c) => c.startsWith('FORBIDDEN'))).toEqual([]);
    expect(op(r, 'client_card.erase')?.note).toContain('DELETE 1');
    expect(op(r, 'client_contact.erase')?.note).toContain('PUT 1');
    const summary = contractSummaryPl(r);
    expect(summary).toContain('sam program (jego łącznik) na tym koncie:');
    expect(summary).toContain('na wpisie      invoice_not_linked.manual');
    expect(summary).not.toContain('—');
    silent(r, [TOKEN]);
  });

  it('together with the part about invoices: both run, and the account is empty afterwards', async () => {
    const r = await check({ [`${P}FAKTUROWNIA_INVOICES`]: 'yes' });
    expect(names(r, 'seen').sort()).toEqual([...FA_OPERATIONS, ...FA_NOTHING].sort());
    expect(r.assumptions.filter((a) => a.result === 'differs')).toEqual([]);
    expect(r.assumptions.find((a) => a.id === 'invoice_after_client_delete')?.result).toBe('seen');
    expect(writesTo('/invoices').filter((c) => c.startsWith('POST'))).toHaveLength(4);
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
    expect(contractExitCode(r)).toBe(0);
  });

  it('every change on the account, in order: the trial runs of the connector change nothing', async () => {
    await check();
    // 500 is the client of the first part; D to H are 501 to 505, the proformas 506 and 507
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([
      ...['POST /clients.json', 'PUT /clients/500.json', 'DELETE /clients/500.json'],
      ...Array.from({ length: 5 }, () => 'POST /clients.json'),
      // the check: contact data for E, a proforma for E and for H, and H loses her card
      ...['PUT /clients/502.json', 'POST /invoices.json', 'POST /invoices.json'],
      'DELETE /clients/505.json',
      // the connector, and nothing else of it: D deleted, E emptied, F deleted by her number
      ...['DELETE /clients/501.json', 'PUT /clients/502.json', 'DELETE /clients/503.json'],
      // the check removes what is left: both proformas, then E and G
      ...['DELETE /invoices/506.json', 'DELETE /invoices/507.json'],
      ...['DELETE /clients/502.json', 'DELETE /clients/504.json'],
    ]);
  });

  it('a service that empties the buyer on the invoice with the card: the connector’s change differs', async () => {
    fa.cardChangesInvoice = true;
    const r = await check();
    expect(names(r, 'differs').sort()).toEqual(['client_contact.confirm', 'invoice.search']);
    expect(op(r, 'client_contact.confirm')?.note).toBe('faktura wygląda inaczej albo jej nie ma');
    expect(contractExitCode(r)).toBe(1);
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
  });

  it('a card that stays after its deletion: the erasure differs, and what is left is named', async () => {
    fa.keepsClient = (c) => c.name === `Contract Check ${TAG} D`;
    const r = await check();
    expect(names(r, 'differs')).toEqual(
      expect.arrayContaining(['client_card.erase', 'client_card.confirm']),
    );
    expect(r.cleanedUp).toBe(false);
    expect(r.leftPl?.join(' ')).toContain(`Contract Check ${TAG} D`);
    expect(contractExitCode(r)).toBe(1);
  });

  it('a service that deletes the invoice with its client: that case is said to be unchecked', async () => {
    fa.clientWithInvoice = 'cascade';
    const r = await check();
    expect(names(r, 'differs')).toEqual([]);
    expect(op(r, 'invoice_not_linked.manual')).toMatchObject({ result: 'seen', on: 'nothing' });
    expect(r.remarksPl?.join(' ')).toContain('przypadku faktury bez karty nie sprawdzono');
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
  });

  it('a service that takes no second client with one address: stopped, said, cleaned up', async () => {
    fa.sameAddress = 'refused';
    const r = await check();
    expect(names(r, 'seen')).toEqual([]);
    expect(names(r, 'not_checked').sort()).toEqual([...FA_OPERATIONS, ...FA_NOTHING].sort());
    expect(r.remarksPl?.join(' ')).toContain(
      'usługa nie przyjęła wymyślonego klienta; dalszych kroków z samym programem nie wykonano',
    );
    expect(r.cleanedUp).toBe(true);
    expect(fa.clients).toEqual([]);
    expect(contractSummaryPl(r)).toContain('nieuruchomione: client_card.search');
  });

  it('an account with an invoice of somebody: nothing is written and no connector runs', async () => {
    fa.invoices.push({
      id: 9,
      client_id: 7,
      kind: 'vat',
      number: 'FV/9',
      buyer_name: 'Alice Liddell',
    });
    const r = await check();
    expect(r.connector).toBeUndefined();
    expect(fa.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    expect(fa.invoices).toHaveLength(1);
  });

  it('a change of the connector that gets no answer: differs, and everything is removed all the same', async () => {
    let changes = 0;
    server.use(
      http.put(`${FA}/clients/:id`, () => {
        changes++;
        // the third change of a card is the connector's
        return changes > 2 ? HttpResponse.error() : undefined;
      }),
    );
    const r = await check();
    expect(names(r, 'differs')).toEqual(
      expect.arrayContaining(['client_contact.erase', 'client_contact.confirm']),
    );
    expect(op(r, 'client_contact.erase')?.note).toBe('program przerwał: brak odpowiedzi');
    expect(names(r, 'seen')).toEqual(
      expect.arrayContaining(['client_card.erase', 'other_client.search']),
    );
    expect(fa.clients).toEqual([]);
    expect(fa.invoices).toEqual([]);
    expect(r.cleanedUp).toBe(true);
    expect(contractExitCode(r)).toBe(1);
    silent(r, [TOKEN]);
  });
});

// -------------------------------------------------------------------- PayU

describe('PayU: the program’s own connector in the sandbox, without a card', () => {
  const HOST = 'https://secure.snd.payu.com';
  const secret = 'payu-client-secret-0123456789abcdef';
  /** As the real sandbox answered on 2026-12-27 for an invented customer. */
  const METHODS = {
    cardTokens: [],
    payByLinks: [{ value: 'blik', name: 'BLIK', status: 'ENABLED' }],
    status: { statusCode: 'SUCCESS' },
  };
  let sent: string[] = [];
  const standIn = (methods: Record<string, unknown> = METHODS) => [
    http.post(`${HOST}/pl/standard/user/oauth/authorize`, async ({ request }) => {
      const f = new URLSearchParams(await request.text());
      sent.push(`POST ${f.get('grant_type') ?? ''}`);
      if (f.get('client_secret') !== secret) return json({ error: 'invalid_client' }, 401);
      return json({ access_token: '00000000-0000-4000-8000-000000000000', token_type: 'bearer' });
    }),
    http.get(`${HOST}/api/v2_1/paymethods`, () => {
      sent.push('GET paymethods');
      return json(methods);
    }),
    http.delete(`${HOST}/api/v2_1/tokens/:token`, () => {
      sent.push('DELETE token');
      return json({ status: { statusCode: 'ERROR_VALUE_INVALID' } }, 403);
    }),
  ];
  const env = (more: Record<string, string> = {}): Record<string, string> => ({
    [`${P}PAYU_CLIENT_ID`]: '300746',
    [`${P}PAYU_CLIENT_SECRET`]: secret,
    [`${P}PAYU_CONNECTOR`]: 'yes',
    ...more,
  });
  beforeEach(() => {
    sent = [];
  });

  it('switched off: four calls as before and no part about the connector', async () => {
    server.use(...standIn());
    const r = await runContractCheck('payu', env({ [`${P}PAYU_CONNECTOR`]: '' }), options);
    expect(r.connector).toBeUndefined();
    expect(sent).toHaveLength(4);
  });

  it('the connector logs in and reads an empty list, on trial and for real; it deletes nothing', async () => {
    server.use(...standIn());
    const r = await runContractCheck('payu', env(), options);
    expect(r.assumptions.filter((a) => a.result === 'differs')).toEqual([]);
    expect(names(r, 'seen').sort()).toEqual(['blik_token.search', 'card_token.search']);
    // an empty list shows no operation on a record
    expect(r.connector?.filter((o) => o.on === 'record')).toEqual([]);
    expect(names(r, 'not_checked')).toContain('card_token.erase');
    // the one deletion is the check's own, of a token that nobody has
    expect(sent.filter((c) => c.startsWith('DELETE'))).toHaveLength(1);
    expect(sent.slice(4).every((c) => c.startsWith('POST ') || c === 'GET paymethods')).toBe(true);
    expect(sent.slice(4).filter((c) => c === 'GET paymethods')).toHaveLength(2);
    expect(new Set(hosts.map((h) => h.split(' ')[1]))).toEqual(new Set(['secure.snd.payu.com']));
    expect(contractExitCode(r)).toBe(0);
    silent(r, [secret]);
  });

  it('a sandbox that lists a card for the invented customer: differs, and no real run is made', async () => {
    server.use(
      ...standIn({ ...METHODS, cardTokens: [{ value: 'TOKC_SOMEBODY', status: 'ACTIVE' }] }),
    );
    const r = await runContractCheck('payu', env(), options);
    expect(names(r, 'differs').sort()).toEqual(['blik_token.search', 'card_token.search']);
    expect(sent.filter((c) => c.startsWith('DELETE'))).toHaveLength(1);
    expect(sent.slice(4).filter((c) => c === 'GET paymethods')).toHaveLength(1);
    expect(contractExitCode(r)).toBe(1);
  });

  it('any other word than yes is refused before anything is called', async () => {
    server.use(...standIn());
    const r = await runContractCheck('payu', env({ [`${P}PAYU_CONNECTOR`]: '1' }), options);
    expect(r.checked).toBe(false);
    expect(sent).toEqual([]);
  });
});

// -------------------------------------------------------------- BaseLinker

describe('BaseLinker: the program’s own connector, reading only', () => {
  const BL = 'https://baselinker.test';
  const BL_TOKEN = '1234-56789-BLTOKENBLTOKENBLTOKEN';
  let methods: string[] = [];
  const standIn = (orders: unknown[] = []) =>
    http.post(`${BL}/connector.php`, async ({ request }) => {
      if (request.headers.get('x-bltoken') !== BL_TOKEN)
        return json({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN', error_message: 'Bad token' });
      const method = new URLSearchParams(await request.text()).get('method') ?? '';
      methods.push(method);
      return json(
        method === 'getOrderSources'
          ? { status: 'SUCCESS', sources: { personal: { 0: 'Osobiście' } } }
          : { status: 'SUCCESS', orders },
      );
    });
  const env = (more: Record<string, string> = {}): Record<string, string> => ({
    [`${P}BASELINKER_TOKEN`]: BL_TOKEN,
    [`${P}BASELINKER_ACCOUNT`]: 'test',
    [`${P}BASELINKER_CONNECTOR`]: 'yes',
    ...more,
  });
  const check = (more: Record<string, string> = {}): Promise<ContractResult> =>
    runContractCheck('baselinker', env(more), { ...options, standInBaseUrl: BL });
  beforeEach(() => {
    methods = [];
  });

  it('switched off: three reading calls as before', async () => {
    server.use(standIn());
    const r = await check({ [`${P}BASELINKER_CONNECTOR`]: '' });
    expect(r.connector).toBeUndefined();
    expect(methods).toEqual(['getOrderSources', 'getOrdersByEmail', 'getOrders']);
  });

  it('search and copy on an empty account: nothing found is said, and only reading methods are sent', async () => {
    server.use(standIn());
    const r = await check();
    expect(r.assumptions.filter((a) => a.result === 'differs')).toEqual([]);
    expect(names(r, 'seen').sort()).toEqual(['order.export', 'order.search']);
    expect(r.connector?.filter((o) => o.on === 'record')).toEqual([]);
    expect(new Set(methods)).toEqual(new Set(['getOrderSources', 'getOrdersByEmail', 'getOrders']));
    expect(methods.length).toBeGreaterThan(3);
    expect(contractExitCode(r)).toBe(0);
    silent(r, [BL_TOKEN]);
  });

  it('without the word test for the account nothing is called, and no connector is made', async () => {
    server.use(standIn());
    const r = await check({ [`${P}BASELINKER_ACCOUNT`]: 'sklep' });
    expect(r.checked).toBe(false);
    expect(methods).toEqual([]);
  });

  it('an account that has an order under the invented address: differs, never a pass', async () => {
    const order = {
      order_id: 71,
      email: `contract-${TAG}@stonekeep-contract.invalid`,
      delivery_fullname: 'Alice Liddell',
      date_confirmed: 1_700_000_000,
    };
    server.use(standIn([order]));
    const r = await check();
    expect(names(r, 'differs').sort()).toEqual(['order.export', 'order.search']);
    expect(contractExitCode(r)).toBe(1);
  });
});
