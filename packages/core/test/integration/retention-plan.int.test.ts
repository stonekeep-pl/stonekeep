import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import {
  calculateRetentionPlan,
  introspectForSupport,
  type HoldFact,
  type HoldKind,
  type RecordGroup,
  type RetentionFacts,
  type RetentionPlan,
  type RetentionPolicy,
  type RetentionRule,
  type RuleKind,
} from '../../src/retention/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

/**
 * What a plan allows is compared with what the engine then really does (throw-away PGlite
 * database, synthetic rows). It says nothing about triggers or rules of a production database.
 */
let harness: PgHarness;
const pii = loadEngineContext(CONNECTOR_YAML).pii;

beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});

const rule = (
  id: string,
  group: RecordGroup,
  kind: RuleKind,
  table: string,
  column: string,
): RetentionRule => ({
  id,
  group,
  kind,
  purpose: 'przykład',
  scope: { table, columns: ['d', column] },
  start: {
    pick: 'latest',
    events: [{ event: 'order_placed', column: `${table}.d`, required: true }],
  },
  period: { years: 1, endsAt: 'exact' },
  source: { title: 'x', url: 'https://example.invalid', version: '1', readOn: '2026-01-01' },
  confirmation: { status: 'confirmed', by: 'rola', on: '2026-01-01' },
  reviewBy: '2027-01-01',
  owner: 'rola',
});
const none: HoldFact = { state: 'none' };
const holds: Record<HoldKind, HoldFact> = {
  dispute: none,
  claim: none,
  proceedings: none,
  limitation_changed: none,
  restriction_requested: none,
};
const record = (
  recordId: string,
  group: RecordGroup,
  table: string,
  date: string,
): RetentionFacts => ({
  recordId,
  group,
  table,
  dates: { order_placed: { state: 'known', date } },
  holds,
  flags: {},
  linkedDocuments: [],
});

interface Scenario {
  plan: (facts: RetentionFacts[], rowCounts: Record<string, number>) => RetentionPlan;
  erase: () => Promise<unknown>;
  ids: (table: string) => Promise<unknown[]>;
}

async function scenario(ddl: string, tables: string, policy: RetentionPolicy): Promise<Scenario> {
  const url = await harness.newDatabase();
  await sql(url, ddl);
  const { config } = parseConnectorConfig(
    `version: 1\nconnector: postgres\nsubject: { table: users, key: id }\ntables:\n${tables}`,
    CONNECTOR_YAML,
  );
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const catalog = await introspectForSupport(client, config);
  await client.end();
  return {
    plan: (facts, rowCounts) =>
      calculateRetentionPlan({
        policy,
        facts,
        rowCounts,
        day: '2026-06-15',
        mode: 'erasure_request',
        database: { catalog, config },
      }),
    erase: () =>
      new PostgresConnector({ config, url, pii }).delete('1', 'delete', { dryRun: false }),
    ids: async (table) =>
      (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id),
  };
}
const refusals = (plan: RetentionPlan): readonly string[] =>
  plan.execution.allowed ? [] : plan.execution.refusals;

describe('a plan and the rows the engine really deletes', () => {
  it('forbids a run that would take an invoice the facts do not mention', async () => {
    const s = await scenario(
      `CREATE TABLE users (id int PRIMARY KEY);
       CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id), d date, buyer text);
       INSERT INTO users VALUES (1);
       INSERT INTO invoices VALUES (1, 1, '2020-01-01', 'a'), (2, 1, '2026-06-01', 'a');`,
      "  { invoices: { erase: 'test data' } }",
      {
        version: 1,
        policyVersion: '1',
        rules: [rule('I', 'invoice', 'obligation', 'invoices', 'buyer')],
        noRuleNeeded: [
          { table: 'users', columns: ['id'], why: 'x' },
          { table: 'invoices', columns: ['id', 'user_id'], why: 'x' },
        ],
      },
    );
    const old = record('1', 'invoice', 'invoices', '2020-01-01');
    expect(refusals(s.plan([old], {}))).toEqual(['records_incomplete']);
    expect(refusals(s.plan([old], { invoices: 2 }))).toEqual(['records_incomplete']);
    // With both rows described the plan keeps one of them, which the engine cannot do.
    const fresh = record('2', 'invoice', 'invoices', '2026-06-01');
    expect(refusals(s.plan([old, fresh], { invoices: 2 }))).toContain('engine_unsupported');

    // The reason: the engine takes both.
    await s.erase();
    expect(await s.ids('invoices')).toEqual([]);
  });

  const cascade = (kind: RuleKind, tables = '  orders: { exclude: true }') =>
    scenario(
      `CREATE TABLE users (id int PRIMARY KEY);
       CREATE TABLE mk (id int PRIMARY KEY, user_id int REFERENCES users(id), d date, email text);
       CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id) ON DELETE CASCADE, d date, status text);
       INSERT INTO users VALUES (1);
       INSERT INTO mk VALUES (1, 1, '2026-01-01', 'a');
       INSERT INTO orders VALUES (5, 1, '2026-06-01', 'open');`,
      tables,
      {
        version: 1,
        policyVersion: '1',
        rules: [
          rule('M', 'marketing_profile', 'maximum', 'mk', 'email'),
          rule('O', 'order', kind, 'orders', 'status'),
        ],
        noRuleNeeded: [
          { table: 'users', columns: ['id'], why: 'x' },
          { table: 'mk', columns: ['id', 'user_id'], why: 'x' },
          { table: 'orders', columns: ['id', 'user_id'], why: 'x' },
        ],
      },
    );
  const facts = [
    record('1', 'marketing_profile', 'mk', '2026-01-01'),
    record('5', 'order', 'orders', '2026-06-01'),
  ];

  it.each([
    ['contract', 'person_decides'],
    ['defense', 'keep_until'],
  ] as const)(
    'forbids a run whose cascade would take an excluded order (%s: %s)',
    async (kind, outcome) => {
      const s = await cascade(kind);
      const plan = s.plan(facts, { mk: 1, orders: 1 });
      expect(plan.status === 'calculated' && plan.decisions.map((d) => d.outcome)).toEqual([
        'may_erase',
        outcome,
      ]);
      expect(refusals(plan)).toContain('engine_unsupported');
      // Not mentioning the order does not help either.
      expect(refusals(s.plan(facts.slice(0, 1), { mk: 1 }))).toEqual(['records_incomplete']);

      // Whoever ignores the plan is stopped by the engine. Until 0.9.0 the order was deleted.
      await expect(s.erase()).rejects.toMatchObject({ reason: 'scope_refused' });
      expect(await s.ids('orders')).toEqual([5]);
    },
  );

  it('forbids a run that would take an original whose correction is in another table', async () => {
    const s = await scenario(
      `CREATE TABLE users (id int PRIMARY KEY);
       CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id), d date, buyer text);
       CREATE TABLE corrections (id int PRIMARY KEY, user_id int REFERENCES users(id), inv int, d date, buyer text);
       INSERT INTO users VALUES (1);
       INSERT INTO invoices VALUES (1, 1, '2019-01-01', 'a');
       INSERT INTO corrections VALUES (1, 1, 1, '2026-01-01', 'a');`,
      "  corrections: { retain: { reason: przyklad } }\n  invoices: { erase: 'test data' }",
      {
        version: 1,
        policyVersion: '1',
        rules: [
          rule('I', 'invoice', 'obligation', 'invoices', 'buyer'),
          rule('K', 'invoice', 'obligation', 'corrections', 'buyer'),
        ],
        noRuleNeeded: [
          { table: 'users', columns: ['id'], why: 'x' },
          { table: 'invoices', columns: ['id', 'user_id'], why: 'x' },
          { table: 'corrections', columns: ['id', 'user_id', 'inv'], why: 'x' },
        ],
      },
    );
    // Both rows have the number 1, so a link without the table would point at the invoice itself.
    const plan = s.plan(
      [
        {
          ...record('1', 'invoice', 'invoices', '2019-01-01'),
          linkedDocuments: [{ table: 'corrections', recordId: '1', relation: 'corrected_by' }],
        },
        {
          ...record('1', 'invoice', 'corrections', '2026-01-01'),
          linkedDocuments: [{ table: 'invoices', recordId: '1', relation: 'corrects' }],
        },
      ],
      { invoices: 1, corrections: 1 },
    );
    expect(plan.status === 'calculated' && plan.decisions.map((d) => d.outcome)).toEqual([
      'person_decides',
      'keep_until',
    ]);
    expect(plan.execution.allowed).toBe(false);
    await s.erase();
    expect([await s.ids('invoices'), await s.ids('corrections')]).toEqual([[], [1]]);
  });

  it('forbids a run over a shared table when a rule of another group still needs it', async () => {
    const s = await scenario(
      `CREATE TABLE users (id int PRIMARY KEY, d date, email text);
       INSERT INTO users VALUES (1, '2026-05-01', 'a');`,
      '  {}',
      {
        version: 1,
        policyVersion: '1',
        rules: [
          rule('M', 'marketing_profile', 'maximum', 'users', 'email'),
          rule('O', 'order', 'defense', 'users', 'email'),
        ],
        noRuleNeeded: [{ table: 'users', columns: ['id'], why: 'x' }],
      },
    );
    const one = record('1', 'marketing_profile', 'users', '2026-05-01');
    const both = {
      ...one,
      group: undefined,
      groups: ['marketing_profile', 'order'],
    } as unknown as RetentionFacts;
    for (const [facts, outcome] of [
      [one, 'person_decides'],
      [both, 'keep_until'],
    ] as const) {
      const plan = s.plan([facts], { users: 1 });
      expect(plan.status === 'calculated' && plan.decisions.map((d) => d.outcome)).toEqual([
        outcome,
      ]);
      expect(plan.execution.allowed).toBe(false);
    }
    await s.erase();
    expect(await s.ids('users')).toEqual([]);
  });

  it('allows a run that deletes exactly what the plan says', async () => {
    // The plan also allows this with `exclude`, and the engine then refuses: stricter, not wrong.
    const excluded = await cascade('maximum');
    expect(excluded.plan(facts, { mk: 1, orders: 1 }).execution).toEqual({ allowed: true });
    await expect(excluded.erase()).rejects.toMatchObject({ reason: 'scope_refused' });

    const s = await cascade('maximum', '  {}');
    expect(s.plan(facts, { mk: 1, orders: 1 }).execution).toEqual({ allowed: true });
    await s.erase();
    expect([...(await s.ids('mk')), ...(await s.ids('orders'))]).toEqual([]);
  });
});
