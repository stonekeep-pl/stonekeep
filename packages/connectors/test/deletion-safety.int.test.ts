/**
 * Whom a run may erase, in which order, and what it may claim afterwards. The provider is a local
 * stand-in: it shows what Stonekeep does with an answer, never how a real provider behaves.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EndlessListError } from '../src/plugins/shared.js';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  ACCOUNTS_HANDLED,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  assessRequest,
  runDeletion,
  type DeletionOptions,
  type DeletionReport,
  type RetentionApproval,
  type SaasConnector,
  type SubjectIdentity,
} from '../src/index.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const yaml = `${readFileSync(CONNECTOR_YAML, 'utf8')}${ACCOUNTS_HANDLED}`;
const ALICE = 'cus_Alice00000001';
const BOB = 'cus_Bob000000002';
let harness: PgHarness;
let url: string;
let calls: SubjectIdentity[];

beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  calls = [];
});

const engine = (text = yaml, at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(text, CONNECTOR_YAML).config,
    url: at,
    pii: ctx.pii,
  });
const person = async (): Promise<boolean> =>
  (await sql(url, 'SELECT 1 FROM users WHERE id = 1')).length === 1;
const provider = (over: Partial<SaasConnector> = {}): SaasConnector => ({
  name: 'stripe',
  type: 'stripe',
  identityColumns: { customerId: 'stripe_customer_id', email: 'email' },
  verifyCredentials: () => Promise.resolve(),
  account: () => Promise.resolve({ id: 'acct-own' }),
  erase: (identity) => {
    calls.push(identity);
    return Promise.resolve({
      status: 'succeeded',
      steps: [],
      retained: [],
      coverage: [
        { resource: 'customer', state: 'executed', reason: 'acknowledged_by_system', count: 1 },
      ],
    });
  },
  ...over,
});
const approval = (resource: string): RetentionApproval => ({
  connector: 'postgres',
  resource,
  reference: 'ROPA: faktury',
  approvedBy: 'właściciel sklepu',
  approvedOn: '2026-01-01',
});
const run = (over: Partial<DeletionOptions> = {}): Promise<DeletionReport> =>
  runDeletion({
    database: engine(),
    saas: [provider()],
    subject: '1',
    mode: 'delete',
    dryRun: false,
    retentionApprovals: [approval('invoices')],
    acceptedAccounts: { stripe: 'acct-own' },
    ...over,
  });
const codeOf = (r: DeletionReport): string =>
  /--finish-earlier-erasure (\S+)/.exec(r.hints.join(' '))?.[1] ?? '';

describe('nobody, or more than one person', () => {
  it.each([true, false])(
    'nobody: no provider is asked, and it is a stop (dry run: %s)',
    async (dryRun) => {
      const r = await run({
        subject: '999',
        dryRun,
        identityOverrides: { stripe: { customerId: BOB } },
      });
      expect(calls).toEqual([]);
      expect(r).toMatchObject({
        status: 'failed',
        abortedAt: 'subject',
        stopped: { reason: 'subject_not_found' },
      });
      expect(r.stopped?.messagePl).toContain('Nie znaleziono');
      expect(r.connectors.map((c) => [c.connector, c.status])).toEqual([
        ['postgres', 'skipped'],
        ['stripe', 'skipped'],
      ]);
      expect(r.request.canConfirm).toBe(false);
    },
  );

  it.each([true, false])(
    'two people: nothing is changed anywhere (dry run: %s)',
    async (dryRun) => {
      await sql(url, "UPDATE users SET phone = 'firma-1' WHERE id IN (1, 2)");
      const r = await run({
        dryRun,
        subject: 'firma-1',
        database: engine(yaml.replace('key: id', 'key: phone')),
      });
      expect(calls).toEqual([]);
      expect(r).toMatchObject({
        status: 'failed',
        abortedAt: 'subject',
        stopped: { reason: 'subject_not_unique' },
      });
      expect(JSON.stringify(r)).not.toContain('firma-1');
      expect((await sql(url, 'SELECT 1 FROM users')).length).toBe(3);
    },
  );
});

describe('a typed id of another person', () => {
  it.each([true, false])(
    'stops before the database and the provider (dry run: %s)',
    async (dryRun) => {
      const r = await run({ dryRun, identityOverrides: { stripe: { customerId: BOB } } });
      expect(calls).toEqual([]);
      expect(await person()).toBe(true);
      expect(r).toMatchObject({
        status: 'failed',
        abortedAt: 'identity',
        stopped: { reason: 'identity_mismatch' },
      });
      expect(r.stopped?.messagePl).toContain('stripe.customerId');
      expect(JSON.stringify(r)).not.toContain(BOB);
      expect(JSON.stringify(r)).not.toContain(ALICE);
    },
  );

  it('the same id, or an e-mail in other letters, is no difference', async () => {
    const [row] = await sql<{ email: string }>(url, 'SELECT email FROM users WHERE id = 1');
    const r = await run({
      identityOverrides: {
        stripe: { customerId: ALICE, email: row?.email.toUpperCase() ?? '' },
      },
    });
    expect(r.status).toBe('completed');
    expect(calls).toHaveLength(1);
  });

  it('an id the database does not have is used, and the report says it was not compared', async () => {
    const id = 'cus_nobodyhas1';
    const r = await run({ subject: '3', identityOverrides: { stripe: { customerId: id } } });
    expect(calls[0]?.customerId).toBe(id);
    expect(r.hints.join(' ')).toContain('stripe.customerId nie dało się porównać z bazą');
  });

  it.each([true, false])(
    'an id that another person in the database has stops the run (dry run: %s)',
    async (dryRun) => {
      const typed = await run({
        subject: '3',
        dryRun,
        identityOverrides: { stripe: { customerId: BOB } },
      });
      // the same without typing anything: a company account of two people
      await sql(
        url,
        `ALTER TABLE users DROP CONSTRAINT users_stripe_customer_id_key;
         UPDATE users SET stripe_customer_id = '${BOB}' WHERE id = 1`,
      );
      for (const r of [typed, await run({ dryRun })]) {
        expect(r.stopped?.reason).toBe('identity_shared');
        expect(r.stopped?.messagePl).toContain('stripe.customerId');
        expect(JSON.stringify(r)).not.toContain(BOB);
      }
      expect(calls).toEqual([]);
      expect(await sql(url, 'SELECT id FROM users WHERE id IN (1, 3)')).toHaveLength(2);
    },
  );
});

describe('a provider that is not ready', () => {
  const blocked = {
    code: 'active_subscription' as const,
    messagePl: 'Trwa subskrypcja.',
  };
  it.each<[string, () => Promise<(typeof blocked)[]>, string]>([
    ['says so', () => Promise.resolve([blocked]), 'Trwa subskrypcja.'],
    ['does not answer', () => Promise.reject(new Error('x')), 'nie udało się sprawdzić'],
  ])('%s: the database is not touched', async (_name, precheck, says) => {
    const r = await run({ saas: [provider({ precheck })] });
    expect(r).toMatchObject({ abortedAt: 'provider', stopped: { reason: 'provider_not_ready' } });
    expect(r.stopped?.messagePl).toContain(says);
    expect(calls).toEqual([]);
    expect(await sql(url, 'SELECT id FROM users WHERE id = 1')).toHaveLength(1);
  });

  it('fails in the dry run: there is no plan to carry out', async () => {
    const erase = () => Promise.reject(new Error('x'));
    const r = await run({ dryRun: true, saas: [provider({ erase })] });
    expect(r.status).toBe('partial');
    expect(r.plan).toBeUndefined();
    expect((await run({ dryRun: true })).plan?.code).toMatch(/^plan1-/);
  });
});

describe('database first', () => {
  it('a provider is asked only after the database has answered', async () => {
    // PGlite queues connections, so looking at the row from outside would prove nothing.
    const order: string[] = [];
    const e = engine();
    await run({
      database: {
        lookupSubject: (...x) => e.lookupSubject(...x),
        delete: async (...x) => {
          await new Promise((r) => setTimeout(r, 50));
          const result = await e.delete(...x);
          order.push('database');
          return result;
        },
      },
      saas: [
        provider({
          erase: () => {
            order.push('provider');
            return Promise.resolve({ status: 'succeeded', steps: [], retained: [] });
          },
        }),
      ],
    });
    expect(order).toEqual(['database', 'provider']);
  });

  it('a database that refuses: no provider was called', async () => {
    await sql(
      url,
      `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'hold' USING ERRCODE = '23514'; END $$;
       CREATE TRIGGER t BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION refuse()`,
    );
    const r = await run();
    expect(calls).toEqual([]);
    expect(await person()).toBe(true);
    expect(r.status).toBe('failed');
    expect(r.connectors[1]).toMatchObject({
      status: 'skipped',
      coverage: [{ reason: 'not_started' }],
    });
    expect(r.hints.join(' ')).toContain('Nie wywołano żadnego dostawcy');
  });

  it('a change outside the plan: rolled back, named, no provider called', async () => {
    await sql(
      url,
      `CREATE SCHEMA audit; CREATE TABLE audit.l (d jsonb);
       CREATE FUNCTION audit.f() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN INSERT INTO audit.l VALUES (to_jsonb(OLD)); RETURN OLD; END $$;
       CREATE TRIGGER a AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION audit.f()`,
    );
    const r = await run();
    expect(calls).toEqual([]);
    expect(r).toMatchObject({
      status: 'failed',
      abortedAt: 'scope',
      stopped: { reason: 'unplanned_change', tables: ['audit.l'] },
    });
    expect(r.stopped?.messagePl).toContain('trigger-table:audit.l');
    expect(await person()).toBe(true);
  });

  it('a refused plan stands in the dry run with the same reason', async () => {
    await sql(
      url,
      `CREATE SCHEMA k;
       CREATE TABLE k.f (user_id int REFERENCES public.users (id) ON DELETE CASCADE);
       INSERT INTO k.f VALUES (1)`,
    );
    for (const dryRun of [true, false]) {
      const r = await run({ dryRun });
      expect(r).toMatchObject({
        status: 'failed',
        abortedAt: 'scope',
        stopped: { reason: 'scope_refused', tables: ['k.f'] },
      });
    }
    expect(calls).toEqual([]);
    expect((await sql(url, 'SELECT 1 FROM k.f')).length).toBe(1);
  });

  it('two operators: the provider is asked once', async () => {
    const waiting: (() => void)[] = [];
    const meeting = (): DeletionOptions['database'] => {
      const e = engine();
      return {
        lookupSubject: async (...a) => {
          const row = await e.lookupSubject(...a);
          await new Promise<void>((go) => {
            waiting.push(go);
            if (waiting.length === 2) for (const f of waiting) f();
          });
          return row;
        },
        delete: (...a) => e.delete(...a),
      };
    };
    const reports = await Promise.all([run({ database: meeting() }), run({ database: meeting() })]);
    expect(calls).toHaveLength(1);
    expect(reports.map((r) => r.stopped?.reason ?? 'done').sort()).toEqual([
      'done',
      'subject_not_found',
    ]);
  });
});

describe('a provider that failed can still be finished', () => {
  it('with the code of that run and the typed id, without a ledger', async () => {
    const first = await run({
      saas: [provider({ erase: () => Promise.reject(new Error('down')) })],
    });
    expect(first.status).toBe('partial');
    const code = codeOf(first);
    expect(code).not.toBe('');

    const typed = { identityOverrides: { stripe: { customerId: ALICE } } };
    expect((await run(typed)).stopped?.reason).toBe('subject_not_found');
    expect(calls).toEqual([]);

    // the code knows which providers that run had, so none is forgotten
    await expect(run({ saas: [], finishEarlierErasure: code })).rejects.toThrow('stripe');

    const done = await run({ ...typed, finishEarlierErasure: code });
    expect(done.status).toBe('completed');
    expect(calls).toEqual([{ customerId: ALICE }]);
    await expect(run({ ...typed, subject: '2', finishEarlierErasure: code })).rejects.toThrow(
      'not issued',
    );
  });

  it('a list that never ends is no lost change, and running again is not the advice', async () => {
    const error = new EndlessListError('IO', 'lista u dostawcy nie ma końca');
    const { status, hints } = await run({
      saas: [provider({ erase: () => Promise.reject(error) })],
    });
    expect(status).toBe('partial');
    const said = hints.join(' ');
    expect(said).toContain('Lista u dostawcy nie ma końca: stripe');
    expect(said).not.toMatch(/żeby powtórzyć|mogła zaginąć|Odpowiedź zaginęła/);
  });

  it('the code says nothing about the person without the password of the database', async () => {
    const open = new URL(url);
    open.password = '';
    expect(engine(yaml, open.href).finishCode('1', 'x')).toBeUndefined();
    // The key depends on the server. Nobody gets a code made without asking it.
    expect(() => engine().finishCode('1', 'x')).toThrow('identify()');
    const [a, b] = [engine(), engine()];
    await Promise.all([a.identify(), b.identify()]);
    expect(a.finishCode('1', 'x')).toMatch(/^[0-9a-f]{32}$/);
    expect(b.finishCode('1', 'x')).toBe(a.finishCode('1', 'x'));
    expect(a.finishCode('2', 'x')).not.toBe(a.finishCode('1', 'x'));
    const other = new URL(url);
    other.password = 'another';
    const c = engine(yaml, other.href);
    await c.identify();
    expect(c.finishCode('1', 'x')).not.toBe(a.finishCode('1', 'x'));
  });
});

it('a standing decision about a table does not settle a person whose key is really there', async () => {
  await sql(
    url,
    'CREATE TABLE wpisy (id int, user_id int, t text); INSERT INTO wpisy VALUES (1, 1, NULL)',
  );
  const r = await run();
  const approvals = [approval('invoices'), approval('wpisy')];
  expect(assessRequest(r, { approvals }).decision).toBe('open');
  // Her own row is gone with this run: the step says so, because the same command finds nobody now.
  expect(r.request.nextActions).toEqual([
    {
      code: 'check_table',
      connector: 'postgres',
      resource: 'wpisy',
      cause: 'value_found',
      person: 'gone',
    },
  ]);
  const judged = await run({
    subject: '2',
    places: [{ table: 'wpisy', column: 'user_id', answer: 'not_hers' }],
  });
  // somebody else is not there: checked, and nothing to do
  expect(judged.connectors[0]?.database?.notFound).toEqual([
    { table: 'wpisy', columns: ['user_id'] },
  ]);
});

describe('rows that lost only their link to the person', () => {
  const notes = (columns: string): Promise<unknown> =>
    sql(
      url,
      `CREATE TABLE notes (id int PRIMARY KEY, author_id int REFERENCES users (id)${columns});
       INSERT INTO notes (id, author_id) VALUES (1, 1), (2, 1), (3, 2)`,
    );
  const decided = yaml.replace('tables:\n', 'tables:\n  notes: { owner: [] }\n');

  it('with text: not done, open until somebody looked once for the table', async () => {
    await notes(', body text');
    const r = await run({ database: engine(decided) });
    expect(r.request.resources).toContainEqual(
      expect.objectContaining({
        resource: 'link:notes',
        state: 'retained',
        reason: 'link_removed',
        cause: 'text_stays',
        count: 2,
      }),
    );
    expect(r.request.nextActions).toEqual([
      {
        code: 'check_text',
        connector: 'postgres',
        resource: 'link:notes',
        cause: 'text_stays',
        count: 2,
      },
    ]);
    const approvals = [approval('invoices'), approval('link:notes')];
    expect(assessRequest(r, { approvals }).decision).toBe('closable');
    // a decision about the table itself is another one
    expect(
      assessRequest(r, { approvals: [approval('invoices'), approval('notes')] }).decision,
    ).toBe('open');
  });

  it('without text: named, and nothing is left to do', async () => {
    await notes(', hits int');
    const r = await run({ database: engine(decided) });
    expect(r.request.resources).toContainEqual(
      expect.objectContaining({ resource: 'link:notes', state: 'retained', count: 2 }),
    );
    expect(r.request.decision).toBe('closable');
  });
});

describe('nothing that may keep data ends as closable', () => {
  it.each<[name: string, setup: string, resource: string]>([
    [
      'a trigger',
      `CREATE FUNCTION q() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN PERFORM pg_notify('x', OLD.id::text); RETURN OLD; END $$;
       CREATE TRIGGER a AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION q()`,
      'trigger:users.a',
    ],
    [
      'a cleared link',
      `CREATE SCHEMA crm;
       CREATE TABLE crm.notes (user_id int REFERENCES public.users (id) ON DELETE SET NULL, email text);
       INSERT INTO crm.notes VALUES (1, 'synthetic@example.test')`,
      'crm.notes',
    ],
    ['a materialized view', 'CREATE MATERIALIZED VIEW copy AS SELECT * FROM users', 'copy'],
  ])('%s: open, named, and a person can settle exactly that', async (_name, setup, resource) => {
    await sql(url, setup);
    const r = await run();
    expect(r.request.decision).toBe('open');
    expect(r.request.resources).toContainEqual(
      expect.objectContaining({
        connector: 'postgres',
        resource,
        state: 'unknown',
        reason: 'not_covered',
      }),
    );
    expect(r.request.nextActions).toHaveLength(1);
    const approvals = [approval('invoices'), approval(resource)];
    expect(assessRequest(r, { approvals }).decision).toBe('closable');
    expect(assessRequest(r, { approvals: [approval('invoices'), approval('*')] }).decision).toBe(
      'open',
    );
  });
});

describe('a report that was changed afterwards', () => {
  const approvals = [approval('invoices')];
  const saved = async (over: Partial<DeletionOptions> = {}): Promise<DeletionReport> =>
    JSON.parse(JSON.stringify(await run(over))) as DeletionReport;
  const broken = provider({ erase: () => Promise.reject(new Error('x')) });

  it('control: an untouched report keeps its verdict', async () => {
    const r = await saved();
    expect(assessRequest(r, { approvals })).toEqual(r.request);
    expect(r.request.decision).toBe('closable');
  });

  it.each<[string, (r: DeletionReport) => void]>([
    ['the failed system is cut out', (r) => void r.connectors.pop()],
    [
      'the failed system is cut out of both lists',
      (r) => {
        r.connectors.pop();
        r.request.resources = r.request.resources.filter((x) => x.connector !== 'stripe');
      },
    ],
    [
      'the error is rewritten',
      (r) => {
        r.connectors[1] = {
          connector: 'stripe',
          type: 'stripe',
          status: 'succeeded',
          durationMs: 1,
          coverage: [
            { resource: 'customer', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
          ],
        };
      },
    ],
    [
      'the assessment is taken out',
      (r) => {
        delete (r as Partial<DeletionReport>).request;
      },
    ],
  ])('%s: never closable, and no confirmation settles it', async (_name, change) => {
    const r = await saved({ saas: [broken] });
    change(r);
    const confirmations = ['postgres', 'stripe'].map((connector) => ({
      connector,
      resource: '*',
      report: r.id,
      confirmedBy: 'IOD',
      confirmedOn: '2099-01-01',
      evidence: 'x',
    }));
    const a = assessRequest(r, {
      approvals,
      confirmations,
      today: '2099-01-01',
    });
    expect(a.canConfirm).toBe(false);
    expect(a.problems?.length).toBeGreaterThan(0);
  });

  it('a dry run turned into a real run', async () => {
    const r = JSON.parse(
      JSON.stringify(await saved({ dryRun: true })).replaceAll('"dryRun":true', '"dryRun":false'),
    ) as DeletionReport;
    expect(assessRequest(r, { approvals }).canConfirm).toBe(false);
  });

  it('an approval typed into the report', async () => {
    const r = await saved({ retentionApprovals: [] });
    for (const x of r.request.resources)
      if (x.state === 'retained') x.approval = approval('invoices');
    const typed = r.request.resources.flatMap((x) => (x.approval ? [x.approval] : []));
    expect(assessRequest(r, { approvals: typed }).problems).toContainEqual({
      code: 'decision_differs',
    });
  });
});
