/**
 * `verified` of an operation rises only from the result file of a run of the program's own
 * connector on a test account, and only for what that run saw done on a record.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pluginCapabilitiesSchema } from '../src/capabilities.js';
import { CONNECTOR_RUNS } from '../src/capabilities/connector-runs.js';
import { baselinkerDeclared } from '../src/capabilities/baselinker.js';
import { fakturowniaCapabilities, fakturowniaDeclared } from '../src/capabilities/fakturownia.js';
import { payuDeclared } from '../src/capabilities/payu.js';
import { howCheckedPl } from '../src/capability-table.js';
import { connectorRunFrom, withConnectorRun, type ConnectorRun } from '../src/connector-runs.js';
import { runContractCheck, type ContractResult } from '../src/contract-check.js';
import { checkedAgainst } from '../src/report/build.js';
import { testHttp } from './fakes.js';
import { FA, TOKEN, Trial } from './fakturownia-trial.js';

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

/** A whole run against the stand-in, as the owner's run on the trial account would be written. */
async function standInRun(): Promise<ContractResult> {
  return await runContractCheck(
    'fakturownia',
    {
      [`${P}FAKTUROWNIA_DOMAIN`]: 'stonekeep-test',
      [`${P}FAKTUROWNIA_TOKEN`]: TOKEN,
      [`${P}FAKTUROWNIA_CONNECTOR`]: 'yes',
    },
    {
      http: testHttp(),
      tag: () => 'abc123def456',
      now: () => new Date('2026-12-28T10:00:00Z'),
      standInBaseUrl: FA,
    },
  );
}
const REAL_HOST = 'stonekeep-test.fakturownia.pl';
const verifiedOf = (c: typeof fakturowniaDeclared): Record<string, string> =>
  Object.fromEntries(
    c.resources.flatMap((r) =>
      Object.entries(r.operations).map(([o, s]) => [`${r.resource}.${o}`, s.verified]),
    ),
  );

describe('what a result file proves', () => {
  it('a run against a stand-in is refused by its host, whatever it saw', async () => {
    const r = await standInRun();
    expect(r.host).toBe('fakturownia.test');
    expect(() => connectorRunFrom(r)).toThrow('the host is not a test account of the provider');
  });

  it('a clean run on a test account: every operation it saw on a record, and nothing else', async () => {
    const { provider, run } = connectorRunFrom({ ...(await standInRun()), host: REAL_HOST });
    expect(provider).toBe('fakturownia');
    expect(run).toEqual({
      on: '2026-12-28',
      host: REAL_HOST,
      record: [
        ...['client_card.confirm', 'client_card.erase', 'client_card.export'],
        ...['client_card.search', 'client_contact.confirm', 'client_contact.erase'],
        ...['client_contact.search', 'invoice.export', 'invoice.search'],
        ...['invoice_not_linked.manual', 'other_client.search'],
      ],
      nothing: ['cost_invoice.manual'],
    });
  });

  it.each([
    ['a production account', (r: ContractResult) => ({ ...r, host: 'sklep-anny.fakturownia.pl' })],
    [
      'another host',
      (r: ContractResult) => ({ ...r, host: 'stonekeep-test.fakturownia.pl.example.test' }),
    ],
    ['a record left behind', (r: ContractResult) => ({ ...r, cleanedUp: false })],
    ['a record named as left', (r: ContractResult) => ({ ...r, leftPl: ['klient'] })],
    ['nothing checked', (r: ContractResult) => ({ ...r, checked: false })],
    ['no part with the connector', (r: ContractResult) => ({ ...r, connector: undefined })],
    ['an unknown provider', (r: ContractResult) => ({ ...r, provider: 'stripe' })],
    [
      'an assumption that differs',
      (r: ContractResult) => ({
        ...r,
        assumptions: r.assumptions.map((a, i) => (i === 1 ? { ...a, result: 'differs' } : a)),
      }),
    ],
    [
      'an operation that differs',
      (r: ContractResult) => ({
        ...r,
        connector: r.connector?.map((o, i) => (i === 3 ? { ...o, result: 'differs' } : o)),
      }),
    ],
    [
      'no operation seen',
      (r: ContractResult) => ({
        ...r,
        connector: r.connector?.map((o) => ({ ...o, result: 'not_checked' })),
      }),
    ],
  ])('%s is refused', async (_name, spoil) => {
    const good = { ...(await standInRun()), host: REAL_HOST };
    expect(() => connectorRunFrom(good)).not.toThrow();
    expect(() => connectorRunFrom(spoil(good))).toThrow('not a result that can be recorded');
  });

  it('a difference seen by the run itself is refused: a service that changes the invoice', async () => {
    fa.cardChangesInvoice = true;
    const r = { ...(await standInRun()), host: REAL_HOST };
    expect(() => connectorRunFrom(r)).toThrow('the connector did something else than expected');
  });

  it('PayU and BaseLinker have fixed test hosts', () => {
    const result = (provider: string, host: string) => ({
      ...{ version: 1, provider, date: '2026-12-27', checked: true, host, cleanedUp: null },
      assumptions: [{ id: 'token', result: 'seen' }],
      connector: [{ resource: 'x', operation: 'search', result: 'seen', on: 'nothing' }],
    });
    expect(connectorRunFrom(result('payu', 'secure.snd.payu.com')).run.nothing).toEqual([
      'x.search',
    ]);
    expect(() => connectorRunFrom(result('payu', 'secure.payu.com'))).toThrow('not a test account');
    expect(() => connectorRunFrom(result('baselinker', 'baselinker.test'))).toThrow();
  });
});

describe('what a recorded run changes in a declaration', () => {
  const run: ConnectorRun = {
    on: '2026-12-28',
    host: REAL_HOST,
    record: ['client_card.search', 'client_card.erase'],
    nothing: ['invoice.search'],
  };

  it('nothing recorded: the declaration as written by hand, and nothing above mock', () => {
    expect(withConnectorRun(fakturowniaDeclared, 'fakturownia', undefined)).toBe(
      fakturowniaDeclared,
    );
    for (const declared of [fakturowniaDeclared, payuDeclared, baselinkerDeclared])
      expect(Object.values(verifiedOf(declared)).every((v) => v === 'mock' || v === 'none')).toBe(
        true,
      );
  });

  it('verified rises for the operations done on a record, and for no other', () => {
    const after = withConnectorRun(fakturowniaDeclared, 'fakturownia', run);
    const before = verifiedOf(fakturowniaDeclared);
    expect(verifiedOf(after)).toEqual({
      ...before,
      'client_card.search': 'production',
      'client_card.erase': 'production',
    });
    // an operation that met nothing stays where it was
    expect(verifiedOf(after)['invoice.search']).toBe('mock');
    expect(pluginCapabilitiesSchema.safeParse(after).success).toBe(true);
    expect(fakturowniaDeclared.connectorRan).toBeUndefined();
  });

  it('a sandbox is called a sandbox', () => {
    const after = withConnectorRun(payuDeclared, 'payu', {
      ...{ on: '2026-12-27', host: 'secure.snd.payu.com' },
      ...{ record: ['card_token.search'], nothing: [] },
    });
    expect(verifiedOf(after)['card_token.search']).toBe('sandbox');
  });

  it('a run that names what is not implemented, or another host, is refused', () => {
    expect(() =>
      withConnectorRun(fakturowniaDeclared, 'fakturownia', { ...run, record: ['invoice.erase'] }),
    ).toThrow('not implemented');
    expect(() =>
      withConnectorRun(fakturowniaDeclared, 'fakturownia', {
        ...run,
        host: 'sklep.fakturownia.pl',
      }),
    ).toThrow('not from a test account');
  });

  it('the sentence about how it was checked says where, how much and what not', () => {
    const tail =
      'a założenia sprawdzono 2026-12-27 na koncie próbnym Fakturowni (klienci i faktury proforma: wyszukanie, zmiana i usunięcie karty, lista faktur klienta, faktura po wyczyszczeniu i po usunięciu karty, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem)';
    expect(howCheckedPl('fakturownia', fakturowniaDeclared)).toContain(
      `atrapa (program udający usługę): tak; prawdziwe konto: sam program dotąd nie, a same założenia sprawdzono ${tail.slice('a założenia sprawdzono '.length)}`,
    );
    expect(
      howCheckedPl('fakturownia', withConnectorRun(fakturowniaDeclared, 'fakturownia', run)),
    ).toContain(
      `atrapa (program udający usługę): tak; prawdziwe konto: sam program działał 2026-12-28 na koncie próbnym Fakturowni (operacje na wymyślonych wpisach: 2, operacje, które nie miały czego znaleźć: 1, faktury tylko proforma, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem), ${tail}`,
    );
    const reading = withConnectorRun(baselinkerDeclared, 'baselinker', {
      ...{ on: '2026-12-28', host: 'api.baselinker.com' },
      ...{ record: [], nothing: ['order.search', 'order.export'] },
    });
    expect(howCheckedPl('baselinker', reading)).toContain(
      'prawdziwe konto: sam program działał 2026-12-28 na koncie testowym BaseLinkera (operacje, które nie miały czego znaleźć: 2, bez żadnego zamówienia tej osoby)',
    );
    expect(howCheckedPl('baselinker', reading)).not.toContain('prawdziwe konto: tak');
  });

  it('the appendix of a report says the same: a stand-in still, and where the program itself ran', () => {
    expect(checkedAgainst(fakturowniaDeclared)).toMatch(
      /^lokalna atrapa \(mock\), nie prawdziwy dostawca; dokumentacja dostawcy czytana .*; na prawdziwym koncie dotąd nie sprawdzono$/,
    );
    const after = checkedAgainst(withConnectorRun(fakturowniaDeclared, 'fakturownia', run));
    // some operations were not run there, so the weakest check is still the stand-in
    expect(after).toMatch(/^lokalna atrapa \(mock\), nie prawdziwy dostawca; /);
    expect(after).toContain(
      '; sam program działał 2026-12-28 na koncie próbnym Fakturowni (operacje na wymyślonych wpisach: 2, operacje, które nie miały czego znaleźć: 1, faktury tylko proforma, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem)',
    );
    expect(after).not.toContain('dotąd nie sprawdzono');
  });

  it('the declarations of the program follow the recorded file, and nothing else', () => {
    expect(fakturowniaCapabilities).toEqual(
      withConnectorRun(fakturowniaDeclared, 'fakturownia', CONNECTOR_RUNS.fakturownia),
    );
    for (const [provider, recorded] of Object.entries(CONNECTOR_RUNS))
      expect(recorded?.on, provider).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

// The owner's run of 2026-12-27 in invented form: a trial account, everything cleaned up, and the
// connector did something else in ten of eleven operations. Nothing of it may raise `verified`.
describe('a run in which the connector did not do what it should', () => {
  const OPERATIONS = [
    ...['client_card.search', 'client_card.export', 'client_card.erase', 'client_card.confirm'],
    ...['client_contact.search', 'client_contact.erase', 'client_contact.confirm'],
    ...['other_client.search', 'invoice.search', 'invoice.export'],
  ];
  const result = {
    ...{ version: 1, provider: 'fakturownia', date: '2026-12-27', checked: true },
    ...{ host: 'przyklad-test.fakturownia.pl', cleanedUp: true },
    assumptions: [
      { id: 'host', result: 'seen' },
      { id: 'auth', result: 'seen', note: 'HTTP 200' },
      { id: 'client_search', result: 'seen', note: 'HTTP 200' },
    ],
    connector: [
      ...OPERATIONS.map((o) => ({
        ...{ resource: o.split('.')[0], operation: o.split('.')[1] },
        ...{ result: 'differs', on: o === 'invoice.search' ? 'nothing' : 'record' },
      })),
      { resource: 'invoice_not_linked', operation: 'manual', result: 'seen', on: 'record' },
    ],
  };

  it('is refused, although one operation was seen and the account was left clean', () => {
    expect(() => connectorRunFrom(result)).toThrow(
      'not a result that can be recorded: the connector did something else than expected',
    );
  });

  it('is refused also when only one operation differs', () => {
    const [first, ...rest] = result.connector;
    const connector = [first, ...rest.map((o) => ({ ...o, result: 'seen' }))];
    expect(() => connectorRunFrom({ ...result, connector })).toThrow(
      'something else than expected',
    );
  });
});

describe('the command that records a run', () => {
  const script = resolve(__dirname, '../scripts/record-connector-run.mjs');
  const target = resolve(__dirname, '../src/capabilities/connector-runs.ts');
  const run = (file: string) =>
    spawnSync(process.execPath, [script, file, '--print'], { encoding: 'utf8' });

  it('shows what a clean result would record and writes nothing; refuses a stand-in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-run-'));
    try {
      const before = readFileSync(target, 'utf8');
      const r = await standInRun();
      writeFileSync(join(dir, 'real.json'), JSON.stringify({ ...r, host: REAL_HOST }));
      writeFileSync(join(dir, 'stand-in.json'), JSON.stringify(r));
      const good = run(join(dir, 'real.json'));
      expect(good.status).toBe(0);
      expect(good.stdout).toContain('fakturownia, 2026-12-28, stonekeep-test.fakturownia.pl');
      expect(good.stdout).toContain('client_contact.erase');
      const bad = run(join(dir, 'stand-in.json'));
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('the host is not a test account of the provider');
      expect(readFileSync(target, 'utf8')).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
