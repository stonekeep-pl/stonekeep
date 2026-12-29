/** The real run does what a person saw, and what the retention rules allow. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type PlanFacts,
} from '../../src/engine/index.js';
import type { RetentionFacts, RetentionPolicy } from '../../src/retention/types.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness, type PgHarness } from './harness.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const base = readFileSync(CONNECTOR_YAML, 'utf8');
let harness: PgHarness;
let url: string;

beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
});

const engine = (yaml = base, at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(yaml, CONNECTOR_YAML).config,
    url: at,
    pii: ctx.pii,
  });
const facts = async (yaml = base, at = url, subject = '1'): Promise<PlanFacts> => {
  const { plan } = await engine(yaml, at).delete(subject, 'delete', { dryRun: true });
  if (!plan) throw new Error('no facts');
  return plan;
};
const count = async (from: string): Promise<number> =>
  (await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM ${from}`))[0]?.n ?? -1;

describe('facts of a plan', () => {
  it('are the same in a dry run and inside the real transaction', async () => {
    const seen = await facts();
    let inside: PlanFacts | undefined;
    await engine().delete('1', 'delete', {
      dryRun: false,
      confirm: (f) => {
        inside = f;
        return [];
      },
    });
    expect(inside).toEqual(seen);
    expect(seen.rows).toMatchObject({
      'orders delete': 2,
      'invoices retain': 1,
      'users delete': 1,
    });
  });

  it('ignore what does not matter: comments and the order of keys in the config', async () => {
    expect(await facts(`# a comment\n${base}`)).toEqual(await facts());
  });

  it.each<[keyof PlanFacts, string, string | ((yaml: string) => string)]>([
    ['rows', 'a new order', 'INSERT INTO orders (user_id, total_cents) VALUES (1, 5)'],
    ['schema', 'a new column', 'ALTER TABLE orders ADD note text'],
    [
      'schema',
      'another ON DELETE',
      'ALTER TABLE orders DROP CONSTRAINT orders_user_id_fkey, ADD CONSTRAINT orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE',
    ],
    [
      'schema',
      'a linked table in another schema',
      'CREATE SCHEMA crm; CREATE TABLE crm.n (u int REFERENCES public.users (id))',
    ],
    [
      'config',
      'no retain',
      (y) => y.replace(/ {2}invoices:\n {4}retain:\n[\s\S]*?anonymize: \[billing_email\]\n/, ''),
    ],
  ])('%s: %s is noticed', async (part, _what, change) => {
    const before = await facts();
    if (typeof change === 'string') await sql(url, change);
    const after = await facts(typeof change === 'string' ? base : change(base));
    expect(after[part]).not.toEqual(before[part]);
  });

  it.each([
    [
      'a table of another schema that was empty',
      'CREATE SCHEMA archiwum; CREATE TABLE archiwum.stare (id int, email text)',
      'INSERT INTO archiwum.stare SELECT 1, email FROM users WHERE id = 1',
    ],
    [
      'a table of another schema that held somebody else',
      "CREATE SCHEMA archiwum; CREATE TABLE archiwum.stare (id int, email text); INSERT INTO archiwum.stare VALUES (1, 'kto@example.test')",
      'INSERT INTO archiwum.stare SELECT 2, email FROM users WHERE id = 1',
    ],
    [
      'a log in the same schema',
      "CREATE TABLE dziennik (id int, linia text); INSERT INTO dziennik VALUES (1, 'x')",
      "INSERT INTO dziennik SELECT 2, 'mail do ' || email FROM users WHERE id = 1",
    ],
  ])('her data in a place the plan did not name is noticed: %s', async (_name, before, after) => {
    await sql(url, before);
    const seen = await facts();
    expect((await facts()).keys).toBe(seen.keys);
    await sql(url, after);
    const now = await facts();
    expect(now.keys).not.toBe(seen.keys);
    // One more row in a place that was named says nothing new.
    await sql(url, after);
    expect((await facts()).keys).toBe(now.keys);
  });

  it('a trigger function that got another body is noticed', async () => {
    const body = (text: string) =>
      sql(
        url,
        `CREATE OR REPLACE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${text} RETURN OLD; END $$`,
      );
    await body('');
    await sql(url, 'CREATE TRIGGER t AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION f()');
    const before = await facts();
    await body("PERFORM pg_notify('x', 'y');");
    expect((await facts()).schema).not.toBe(before.schema);
  });

  it('another database is noticed', async () => {
    const other = await harness.newDatabase();
    await loadFixture(other);
    const [a, b] = [await facts(), await facts(base, other)];
    expect(b.database).not.toBe(a.database);
    // the keys of the rows are keyed with the server
    expect(b.keys).not.toBe(a.keys);
    const same = { database: '', keys: '' };
    expect({ ...b, ...same }).toEqual({ ...a, ...same });
  });

  it('hold no value of the person', async () => {
    const text = JSON.stringify(await facts());
    for (const value of ['alice.liddell', 'Alice', 'cus_Alice']) expect(text).not.toContain(value);
  });
});

describe('the last word before the first change', () => {
  it('a difference stops the run and is named; no statement of the plan ran', async () => {
    await sql(
      url,
      `CREATE FUNCTION loud() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ran'; END $$;
       CREATE TRIGGER s BEFORE UPDATE ON invoices EXECUTE FUNCTION loud()`,
    );
    await expect(
      engine().delete('1', 'delete', { dryRun: false, confirm: () => ['orders delete: 2 -> 3'] }),
    ).rejects.toMatchObject({
      reason: 'plan_changed',
      message: expect.stringContaining('orders delete: 2 -> 3') as string,
    });
    expect(await count('users WHERE id = 1')).toBe(1);
  });

  it('a row that appears after the count is not deleted with the others', async () => {
    // Stands for a concurrent insert: PGlite has one session, so a trigger adds the row.
    await sql(
      url,
      `CREATE FUNCTION more() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN UPDATE addresses SET user_id = 1 WHERE user_id = 2; RETURN OLD; END $$;
       CREATE TRIGGER m AFTER DELETE ON order_items FOR EACH STATEMENT EXECUTE FUNCTION more()`,
    );
    await expect(engine().delete('1', 'delete', { dryRun: false })).rejects.toMatchObject({
      reason: 'unplanned_change',
    });
    expect(await count('addresses')).toBeGreaterThan(1);
    expect(await count('addresses WHERE user_id = 2')).toBe(1);
  });
});

describe('retention rules', () => {
  const source = {
    title: 'przykład',
    url: 'https://example.test',
    version: '1',
    readOn: '2026-01-01',
  };
  const policy = (years: number): RetentionPolicy => ({
    version: 1,
    policyVersion: '1',
    rules: [
      {
        id: 'ZAMOWIENIA',
        group: 'order',
        kind: 'defense',
        purpose: 'obrona przed roszczeniami',
        scope: { table: 'orders', columns: ['total_cents'] },
        start: {
          pick: 'latest',
          events: [{ event: 'order_placed', column: 'orders.placed_at', required: true }],
        },
        period: { years, endsAt: 'exact' },
        source,
        confirmation: { status: 'confirmed', by: 'właściciel sklepu', on: '2026-01-01' },
        reviewBy: '2099-01-01',
        owner: 'właściciel sklepu',
      },
    ],
    noRuleNeeded: [],
  });
  const none = { state: 'none' } as const;
  const orders = async (): Promise<RetentionFacts[]> =>
    (await sql<{ id: number }>(url, 'SELECT id FROM orders WHERE user_id = 1')).map(({ id }) => ({
      recordId: String(id),
      group: 'order',
      table: 'orders',
      dates: { order_placed: { state: 'known', date: '2024-01-01' } },
      holds: {
        dispute: none,
        claim: none,
        proceedings: none,
        limitation_changed: none,
        restriction_requested: none,
      },
      flags: {},
    }));
  const run = (retention: DeleteOptions['retention'], dryRun = false) =>
    engine().delete('1', 'delete', { dryRun, ...(retention ? { retention } : {}) });

  it('a rule that still keeps the rows forbids the run, with the rule and the table', async () => {
    const retention = { policy: policy(50), facts: await orders() };
    const dry = await run(retention, true);
    expect(dry.retention).toMatchObject({
      allowed: false,
      keeps: [{ table: 'orders', rule: 'ZAMOWIENIA', until: '2074-01-01' }],
    });
    await expect(run(retention)).rejects.toMatchObject({
      reason: 'retention_forbids',
      findings: [{ table: 'orders', cause: 'retention', rule: 'ZAMOWIENIA' }],
    });
    expect(await count('orders WHERE user_id = 1')).toBe(2);
  });

  it('rules without facts about this person forbid it too', async () => {
    await expect(run({ policy: policy(1) })).rejects.toMatchObject({ reason: 'retention_forbids' });
    expect(await count('users WHERE id = 1')).toBe(1);
  });

  it('rules that do not fit the database forbid it and name what does not fit', async () => {
    const wrong = policy(1);
    const [rule] = wrong.rules;
    const rules: RetentionPolicy['rules'] = [
      { ...rule, scope: { table: 'orders', columns: ['nie_ma_takiej'] } },
    ];
    const dry = await run({ policy: { ...wrong, rules }, facts: await orders() }, true);
    expect(dry.retention?.keeps).toEqual([{ table: 'orders', rule: 'ZAMOWIENIA', until: null }]);
    expect(dry.retention?.reasons.join(' ')).toContain('nie_ma_takiej');
  });

  it('rules for tables the plan does not touch do not matter', async () => {
    const other = policy(50);
    const [rule] = other.rules;
    const rules: RetentionPolicy['rules'] = [
      {
        ...rule,
        scope: { table: 'products', columns: ['title'] },
        start: {
          ...rule.start,
          events: [{ event: 'order_placed', column: 'products.title', required: true }],
        },
      },
    ];
    await expect(run({ policy: { ...other, rules } })).resolves.toMatchObject({
      subjectFound: true,
    });
  });

  it('an override runs, and the result says what was overridden', async () => {
    const r = await run({ policy: policy(50), facts: await orders(), override: true });
    expect(r.retention).toMatchObject({ allowed: false, overridden: true });
    expect(await count('orders WHERE user_id = 1')).toBe(0);
  });

  it('the decision of the rules is part of the plan', async () => {
    const f = await orders();
    const a = await run({ policy: policy(50), facts: f }, true);
    const b = await run({ policy: policy(40), facts: f }, true);
    expect(a.plan?.retention).toBeDefined();
    expect(b.plan?.retention).not.toBe(a.plan?.retention);
  });
});
