/**
 * Whose row is it, and did exactly those rows change? Every case comes from an attack that deleted
 * other people's data or kept documents, and has a counterpart that must go on working.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import type { RetentionPolicy } from '../../src/retention/types.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'a@example.test'), (2, 'b@example.test'), (3, 'c@example.test');`;

let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-owner-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
});

const engine = (yaml = '', subject = 'users'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', more: DeleteOptions = {}): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun: true, ...more });
const run = (yaml = '', more: DeleteOptions = {}): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun: false, ...more });
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);
const stopped = (reason: string) => expect.objectContaining({ reason }) as Error;
const steps = (r: DeleteResult): string[] =>
  r.steps.filter((s) => s.rows > 0).map((s) => `${s.table} ${s.action} ${s.rows}`);

describe('a key inside the table of people', () => {
  const SELF = `CREATE TABLE users (id int PRIMARY KEY, email text, polecony_przez int REFERENCES users (id) ON DELETE CASCADE);
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id) ON DELETE CASCADE, total int);
    INSERT INTO users VALUES (1, 'a', NULL), (2, 'b', 1), (3, 'c', 2);
    INSERT INTO orders VALUES (10, 1, 5), (20, 2, 7), (30, 3, 9);`;

  it('never deletes the people it leads to: their link is cut first (A01)', async () => {
    await sql(url, SELF);
    expect(steps(await plan())).toEqual(['users detach 1', 'orders delete 1', 'users delete 1']);
    const r = await run();
    expect(steps(r)).toEqual(['users detach 1', 'orders delete 1', 'users delete 1']);
    expect(await ids('users')).toEqual([2, 3]);
    expect(await ids('orders')).toEqual([20, 30]);
    expect(r.sideEffects ?? []).toEqual([]);
  });

  it('a colleague who may not be without a boss keeps the row of the boss, named and open', async () => {
    await sql(
      url,
      `CREATE TABLE users (id int PRIMARY KEY, email text, szef int NOT NULL REFERENCES users (id) ON DELETE CASCADE);
       CREATE TABLE koszyki (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id));
       INSERT INTO users VALUES (9, 'boss of all', 9), (1, 'a', 9), (2, 'b', 1); INSERT INTO koszyki VALUES (1, 1);`,
    );
    const r = await run();
    expect(r.sideEffects).toEqual([
      { table: 'users', cause: 'still_needed', rows: 1, columns: ['users.szef'] },
    ]);
    expect(r.steps.find((s) => s.table === 'users')?.remaining).toBe(1);
    expect(await ids('users')).toEqual([1, 2, 9]);
    expect(await ids('koszyki')).toEqual([]);
    // the way on: her row in place
    await engine().delete('1', 'anonymize', { dryRun: false });
    expect(await sql(url, 'SELECT email FROM users WHERE id = 1')).toEqual([{ email: null }]);
    await expect(plan('tables: { users: { placeholder: { szef: 9 } } }\n')).rejects.toThrow(
      /another row/,
    );
  });
});

describe('rows of other people', () => {
  it('a cascade between two planned tables takes nobody else’s row (A02)', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE cards (id int PRIMARY KEY, user_id int REFERENCES users (id) ON DELETE CASCADE);
       CREATE TABLE payments (id int PRIMARY KEY, card_id int REFERENCES cards (id) ON DELETE CASCADE);
       CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id) ON DELETE CASCADE, payment_id int REFERENCES payments (id) ON DELETE CASCADE);
       INSERT INTO cards VALUES (5, 1); INSERT INTO payments VALUES (50, 5), (51, 5);
       INSERT INTO orders VALUES (10, 1, 50), (20, 2, 51);`,
    );
    // somebody else's order hangs on one payment: that one stays until a person says otherwise
    // (a payment is a document of the books, which is asked about first)
    const asked = async (more?: string) =>
      (await plan(more)).decisions?.map((d) => `${d.kind} ${d.table}`);
    expect(await asked()).toEqual(['retention payments']);
    expect(await asked('tables: { payments: { erase: test } }\n')).toEqual(['shared payments']);
    await run(
      'tables: { payments: { erase: test, sharedRows: { action: delete, reason: test } } }\n',
    );
    expect(await sql(url, 'SELECT * FROM orders')).toEqual([
      { id: 20, user_id: 2, payment_id: null },
    ]);
    expect(await ids('payments')).toEqual([]);
  });

  const STAFF = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), obsluguje_id int REFERENCES users (id), adres text);
    INSERT INTO orders VALUES (10, 1, NULL, 'x'), (20, 2, 1, 'Polna 1'), (30, 3, 1, 'Lesna 2');`;

  it('two keys to a person: asked, and by itself only the link of the employee goes (A04)', async () => {
    await sql(url, STAFF);
    const dry = await plan();
    expect(dry.decisions).toEqual([
      {
        kind: 'owner',
        table: 'orders',
        keys: [
          { name: 'obsluguje_id', columns: ['obsluguje_id'], rows: 2, others: 2, required: false },
        ],
        owned: ['user_id'],
      },
    ]);
    expect(steps(dry)).toEqual(['orders detach 2', 'orders delete 1', 'users delete 1']);
    await expect(run()).rejects.toEqual(stopped('decision_needed'));
    expect(await ids('orders')).toEqual([10, 20, 30]);

    await run('tables: { orders: { owner: user_id } }\n');
    expect(await sql(url, 'SELECT id, obsluguje_id, adres FROM orders ORDER BY id')).toEqual([
      { id: 20, obsluguje_id: null, adres: 'Polna 1' },
      { id: 30, obsluguje_id: null, adres: 'Lesna 2' },
    ]);
  });

  it('a row between two people stays, and goes only when both answers say so', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE znajomi (id int PRIMARY KEY, od_id int NOT NULL REFERENCES users (id), do_id int NOT NULL REFERENCES users (id));
       INSERT INTO znajomi VALUES (1, 1, 2), (2, 2, 1), (3, 2, 3);`,
    );
    const both = 'owner: [od_id, do_id]';
    const kept = await run(
      `tables: { znajomi: { ${both}, sharedRows: { action: keep, reason: ask } } }\n`,
    );
    expect(kept.sideEffects?.[0]?.cause).toBe('still_needed');
    expect(await ids('znajomi')).toEqual([1, 2, 3]);
    await run(
      `tables: { znajomi: { ${both}, sharedRows: { action: delete, reason: 'both know' } } }\n`,
    );
    expect(await ids('znajomi')).toEqual([3]);
    expect(await ids('users')).toEqual([2, 3]);
  });

  it('the decision counts for an anonymization and for retained records too', async () => {
    await sql(url, STAFF);
    await engine('tables: { orders: { owner: user_id } }\n').delete('1', 'anonymize', {
      dryRun: false,
    });
    expect(await sql(url, 'SELECT adres FROM orders WHERE id > 10 ORDER BY id')).toEqual([
      { adres: 'Polna 1' },
      { adres: 'Lesna 2' },
    ]);
    await run(
      `tables: { orders: { owner: user_id, retain: { reason: x, anonymize: [adres] } } }\n`,
    );
    // her order may not be without a person, so her row stays with it; only the links of others go
    expect(await sql(url, 'SELECT * FROM orders ORDER BY id')).toEqual([
      { id: 10, user_id: 1, obsluguje_id: null, adres: null },
      { id: 20, user_id: 2, obsluguje_id: null, adres: 'Polna 1' },
      { id: 30, user_id: 3, obsluguje_id: null, adres: 'Lesna 2' },
    ]);
  });

  it('who added the goods does not own the catalogue (A24b)', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE products (id int PRIMARY KEY, created_by int REFERENCES users (id), nazwa text);
       CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id));
       CREATE TABLE order_items (id int PRIMARY KEY, order_id int REFERENCES orders (id), product_id int REFERENCES products (id));
       INSERT INTO products VALUES (1, 1, 'kubek'), (2, 1, 'talerz'); INSERT INTO orders VALUES (10, 1), (20, 2);
       INSERT INTO order_items VALUES (1, 10, 1), (2, 20, 2);`,
    );
    const dry = await plan();
    expect(dry.decisions?.map((d) => d.table)).toEqual(['products']);
    await expect(run()).rejects.toEqual(stopped('decision_needed'));
    const r = await run('tables: { products: { owner: [] } }\n');
    expect(r.sideEffects ?? []).toEqual([]);
    expect(await ids('products')).toEqual([1, 2]);
    expect(await ids('order_items')).toEqual([2]);
  });

  it('asks nothing in an honest shop, where all keys lead to the same person', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE addresses (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id));
       CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), address_id int REFERENCES addresses (id));
       CREATE TABLE products (id int PRIMARY KEY, title text);
       CREATE TABLE order_items (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), product_id int NOT NULL REFERENCES products (id));
       INSERT INTO addresses VALUES (1, 1), (2, 2); INSERT INTO orders VALUES (10, 1, 1), (20, 2, 2);
       INSERT INTO products VALUES (7, 'x'); INSERT INTO order_items VALUES (1, 10, 7), (2, 20, 7);`,
    );
    const dry = await plan();
    expect(dry.decisions).toBeUndefined();
    expect(dry.refusals).toBeUndefined();
    const r = await run();
    expect(steps(r)).toEqual(steps(dry));
    expect(r.uncovered).toEqual([]);
    expect(await ids('orders')).toEqual([20]);
    expect(await ids('order_items')).toEqual([2]);
  });

  it('a relation by a value that two people share is refused (B01)', async () => {
    await sql(
      url,
      `CREATE TABLE users (id int PRIMARY KEY, email text);
       INSERT INTO users VALUES (1, 'dom@example.test'), (2, 'dom@example.test'), (3, 'Ala@example.test');
       CREATE TABLE zapisy (id int PRIMARY KEY, email text);
       INSERT INTO zapisy VALUES (1, 'dom@example.test'), (2, ' ala@Example.test');`,
    );
    const yaml =
      'tables: { zapisy: { owner: email, foreignKeys: [{ column: email, references: users.email }] } }\n';
    expect((await plan(yaml)).refusals).toEqual([
      { table: 'zapisy', cause: 'shared_key', rows: 1, columns: ['email'] },
    ]);
    await expect(run(yaml)).rejects.toEqual(stopped('scope_refused'));
    expect(await ids('zapisy')).toEqual([1, 2]);
    // A06: another letter case is not "no data", also while nobody said whose the rows are
    const asked = await engine(yaml.replace('owner: email, ', '')).delete('3', 'delete', {
      dryRun: true,
    });
    expect(asked.sideEffects?.map((s) => s.cause)).toEqual(['similar_key']);
    const other = await engine(yaml).delete('3', 'delete', { dryRun: false });
    expect(other.sideEffects).toEqual([
      { table: 'zapisy', cause: 'similar_key', rows: 1, columns: ['email'] },
    ]);
  });
});

describe('exactly the rows of the plan', () => {
  const ORDERS = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id), status text);
    INSERT INTO orders VALUES (10, 1, 'nowe'), (20, 2, 'nowe'), (21, 2, 'nowe');`;
  const trigger = (body: string, on = 'users'): string =>
    `CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$;
     CREATE TRIGGER t AFTER DELETE ON ${on} FOR EACH ROW EXECUTE FUNCTION f();`;

  it('a trigger that deletes others in a planned table ends in a rollback (A03)', async () => {
    await sql(url, ORDERS + trigger(`DELETE FROM orders WHERE status = 'nowe'; RETURN OLD;`));
    const accepted = `retentionApprovals:\n  - { connector: postgres, resource: 'trigger-table:orders', reference: x, approvedBy: właściciel sklepu, approvedOn: '2026-01-01' }\n`;
    for (const yaml of ['', accepted])
      await expect(run(yaml)).rejects.toEqual(stopped('unplanned_change'));
    expect(await ids('orders')).toEqual([10, 20, 21]);
    expect(await ids('users')).toEqual([1, 2, 3]);
  });

  it('a trigger that changes the row of another person in a planned table is caught (B01)', async () => {
    await sql(
      url,
      ORDERS + trigger(`UPDATE orders SET status = OLD.email WHERE id = 20; RETURN OLD;`),
    );
    await expect(run()).rejects.toMatchObject({
      reason: 'unplanned_change',
      findings: [{ table: 'orders', cause: 'unplanned_change', rows: 1 }],
    });
    expect(await sql(url, 'SELECT status FROM orders WHERE id = 20')).toEqual([{ status: 'nowe' }]);
  });

  it('a trigger that only touches rows of the plan does not stop it', async () => {
    await sql(
      url,
      `${ORDERS}
       CREATE TABLE items (id int PRIMARY KEY, order_id int REFERENCES orders (id));
       INSERT INTO items VALUES (1, 10), (2, 10), (3, 20);
       ${trigger(`UPDATE orders SET status = 'zmiana' WHERE id = OLD.order_id; RETURN OLD;`, 'items')}`,
    );
    const r = await run();
    expect(steps(r)).toEqual(['items delete 2', 'orders delete 1', 'users delete 1']);
    expect(await ids('orders')).toEqual([20, 21]);
  });

  it.each(['exclude: true', "retain: { reason: 'x' }", ''])(
    'a table that inherits from a planned one is not emptied through it (A10: %s)',
    async (protection) => {
      await sql(
        url,
        `${USERS}
         CREATE TABLE dokumenty (id int PRIMARY KEY, user_id int REFERENCES users (id), tytul text);
         CREATE TABLE umowy (numer text) INHERITS (dokumenty);
         INSERT INTO dokumenty VALUES (1, 1, 'list'); INSERT INTO umowy VALUES (2, 1, 'umowa', 'U/1');`,
      );
      const yaml = protection === '' ? '' : `tables: { umowy: { ${protection} } }\n`;
      expect((await plan(yaml)).refusals).toEqual([
        { table: 'umowy', cause: 'inherited_table', rows: 1 },
      ]);
      await expect(run(yaml)).rejects.toEqual(stopped('scope_refused'));
      expect(await ids('umowy')).toEqual([2]);
    },
  );

  it('binds the plan to these very rows, not to their number', async () => {
    await sql(url, ORDERS);
    const before = (await plan()).plan;
    await sql(
      url,
      'UPDATE orders SET user_id = 2 WHERE id = 10; UPDATE orders SET user_id = 1 WHERE id = 20',
    );
    const after = (await plan()).plan;
    expect(after?.rows).toEqual(before?.rows);
    expect(after?.keys).not.toBe(before?.keys);
  });
});

describe('a kept record', () => {
  const INVOICES = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id));
    CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users (id), numer text);
    CREATE TABLE invoice_lines (id int PRIMARY KEY, invoice_id int NOT NULL REFERENCES invoices (id), order_id int REFERENCES orders (id), kwota numeric);
    CREATE TABLE line_notes (id int PRIMARY KEY, line_id int NOT NULL REFERENCES invoice_lines (id));
    INSERT INTO orders VALUES (10, 1), (20, 2); INSERT INTO invoices VALUES (100, 1, 'FV/1'), (200, 2, 'FV/2');
    INSERT INTO invoice_lines VALUES (1000, 100, 10, 1), (1001, 100, 10, 2), (2000, 200, 20, 3);
    INSERT INTO line_notes VALUES (1, 1000);`;
  const KEEP = `tables: { invoices: { retain: { reason: tax } } }\n`;

  it('keeps its parts, and only their link to what goes is cut (A05)', async () => {
    await sql(url, INVOICES);
    const r = await run(KEEP);
    expect(await ids('invoices')).toEqual([100, 200]);
    expect(await sql(url, 'SELECT id, order_id FROM invoice_lines ORDER BY id')).toEqual([
      { id: 1000, order_id: null },
      { id: 1001, order_id: null },
      { id: 2000, order_id: 20 },
    ]);
    expect(await ids('line_notes')).toEqual([1]);
    expect(await ids('orders')).toEqual([20]);
    expect(r.uncovered).toContainEqual({
      table: 'invoice_lines',
      reason: 'kept_with_parent',
      parent: 'invoices',
    });
  });

  it('is not left with a hole: what it needs stays too, and the person is told', async () => {
    await sql(
      url,
      `${INVOICES} ALTER TABLE invoice_lines ALTER order_id SET NOT NULL; ALTER TABLE orders ALTER user_id SET NOT NULL;`,
    );
    const r = await run(KEEP);
    expect(r.sideEffects).toEqual([
      { table: 'users', cause: 'record_needs', rows: 1, columns: ['orders.user_id'] },
      { table: 'orders', cause: 'record_needs', rows: 1, columns: ['invoice_lines.order_id'] },
    ]);
    expect(await ids('invoice_lines')).toEqual([1000, 1001, 2000]);
    expect(await ids('orders')).toEqual([10, 20]);
  });

  it('documents that nobody decided about are asked for, once (A24a)', async () => {
    await sql(url, INVOICES);
    expect((await plan()).decisions).toEqual([
      { kind: 'retention', table: 'invoice_lines', record: 'accounting', rows: 2 },
      { kind: 'retention', table: 'invoices', record: 'accounting', rows: 1 },
    ]);
    await expect(run()).rejects.toEqual(stopped('decision_needed'));
    expect(await ids('invoices')).toEqual([100, 200]);
    await run(
      `tables: { invoices: { erase: 'test data' }, invoice_lines: { erase: 'test data' } }\n`,
    );
    expect(await ids('invoices')).toEqual([200]);
    expect(await ids('invoice_lines')).toEqual([2000]);
  });

  const policy = (table: string, more = {}): RetentionPolicy =>
    ({
      version: 1,
      policyVersion: 'x',
      rules: [
        {
          id: 'FAKTURA',
          group: 'invoice',
          kind: 'obligation',
          purpose: 'x',
          scope: { table, columns: ['numer'] },
          start: {
            pick: 'latest',
            events: [
              {
                event: 'tax_year_end_of_payment_deadline',
                column: `${table}.termin`,
                required: true,
              },
            ],
          },
          period: { years: 5, endsAt: 'end_of_calendar_year' },
          source: {
            title: 'x',
            url: 'https://example.invalid/x',
            version: 'x',
            readOn: '2026-12-15',
          },
          confirmation: { status: 'confirmed', by: 'x', on: '2026-12-15' },
          reviewBy: '2099-06-30',
          owner: 'x',
          ...more,
        },
      ],
    }) as unknown as RetentionPolicy;

  it('a rule for a table that does not exist stops instead of protecting nothing (A09)', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE pisma (id int PRIMARY KEY, user_id int REFERENCES users (id), numer text, termin date);
       INSERT INTO pisma VALUES (1, 1, 'x', '2027-01-25');`,
    );
    for (const table of ['pismo', 'Pisma', 'pisma'])
      await expect(run('', { retention: { policy: policy(table) } })).rejects.toEqual(
        stopped('retention_forbids'),
      );
    expect(await ids('pisma')).toEqual([1]);
  });

  it('a rule is asked when its data lives in a table of the person (A15)', async () => {
    await sql(
      url,
      `CREATE TABLE users (id int PRIMARY KEY, full_name text); INSERT INTO users VALUES (1, 'Jan Testowy');
       CREATE TABLE dowody (id int PRIMARY KEY, nr_klienta int, numer text, termin date);
       INSERT INTO dowody VALUES (1, 1, 'x', '2027-01-25');`,
    );
    const held = policy('dowody', { dataHeldIn: [{ table: 'users', columns: ['full_name'] }] });
    await expect(run('', { retention: { policy: held } })).rejects.toMatchObject({
      reason: 'retention_forbids',
      findings: [{ table: 'users', rule: 'FAKTURA' }],
    });
    expect(await ids('users')).toEqual([1]);
  });
});

describe('places nobody connected with the person', () => {
  const PLACES = `${USERS}
    CREATE TABLE wiadomosci (id int PRIMARY KEY, user_id int, tresc text);
    CREATE TABLE zdjecia (id int PRIMARY KEY, owner_type text, owner_id int, plik text);
    CREATE TABLE waluty (id int PRIMARY KEY, kod text);
    CREATE SCHEMA crm; CREATE TABLE crm.users (id int PRIMARY KEY, pesel text); INSERT INTO crm.users VALUES (7, '0'); CREATE TABLE crm.stawki (id int, stawka numeric);
    INSERT INTO wiadomosci VALUES (7, 1, 'x'), (8, 2, 'y'); INSERT INTO zdjecia VALUES (1, 'User', 1, 'x');`;

  it('are named, also in another schema, and keep the request open (A07, A08)', async () => {
    await sql(url, PLACES);
    const r = await run();
    expect(r.uncovered).toEqual([
      { table: 'wiadomosci', reason: 'looks_linked', columns: ['user_id'], rows: 1, match: 'id' },
      { table: 'zdjecia', reason: 'looks_linked', columns: ['owner_id'], rows: 1, match: 'id' },
      { table: 'crm.users', reason: 'other_schema', columns: ['pesel'] },
    ]);
  });

  it('are settled once, by a person, with the name and the reason', async () => {
    await sql(url, PLACES);
    const r = await plan(
      `unrelatedTables:
  zdjecia: { reason: goods only, columns: [id, owner_type, owner_id, plik] }
  crm.users: { reason: staff of another company, columns: [pesel, id] }
tables: { wiadomosci: { foreignKeys: [{ column: user_id, references: users.id }] } }\n`,
    );
    expect(r.uncovered).toEqual([]);
    expect(r.unrelated).toEqual(['crm.users', 'zdjecia']);
    expect(r.steps.map((s) => s.table)).toContain('wiadomosci');
  });

  it('cannot be settled with a misspelled name or against a foreign key', async () => {
    await sql(
      url,
      `${PLACES} CREATE TABLE koszyki (id int PRIMARY KEY, user_id int REFERENCES users (id));`,
    );
    await expect(
      plan('unrelatedTables: { zdjecie: { reason: x, columns: [id] } }\n'),
    ).rejects.toThrow(/zdjecie/);
    await expect(
      plan('unrelatedTables: { crm.user: { reason: x, columns: [id] } }\n'),
    ).rejects.toThrow(/crm\.user/);
    await expect(
      plan('unrelatedTables: { koszyki: { reason: x, columns: [id] } }\n'),
    ).rejects.toThrow(/owner/);
    await expect(plan('tables: { koszyki: { owner: [id] } }\n')).rejects.toThrow(/foreign key/);
  });
});

describe('traces that no key shows', () => {
  it('JSON without a link, large objects and ids at other systems are named', async () => {
    await sql(
      url,
      `CREATE TABLE users (id int PRIMARY KEY, email text, skan oid, stripe_customer_id text, auth0_user_id text);
       CREATE TABLE zdarzenia (id int PRIMARY KEY, dane jsonb); INSERT INTO zdarzenia VALUES (1, '{}');
       INSERT INTO users VALUES (1, 'a@example.test', lo_from_bytea(0, 'x'), 'cus_test', NULL);`,
    );
    const r = await run();
    expect(r.uncovered).toEqual([{ table: 'zdarzenia', reason: 'free_form', columns: ['dane'] }]);
    expect(r.sideEffects).toEqual([
      { table: 'users', cause: 'large_object', rows: 1, columns: ['skan'] },
    ]);
    expect(r.elsewhere).toEqual(['stripe_customer_id']);
    expect(JSON.stringify(r)).not.toContain('cus_test');
  });

  it('another account under nearly the same key is named, never deleted', async () => {
    await sql(
      url,
      `CREATE TABLE users (id text PRIMARY KEY, imie text);
       INSERT INTO users VALUES ('anna@example.test', 'a'), ('Anna@example.test', 'a'), ('b@example.test', 'b');`,
    );
    const r = await engine().delete('anna@example.test', 'delete', { dryRun: false });
    expect(r.sideEffects).toEqual([
      { table: 'users', cause: 'similar_key', rows: 1, columns: ['id'] },
    ]);
    expect(await ids('users')).toHaveLength(2);
  });

  it('one person has one key, however it was typed (A17)', async () => {
    await sql(
      url,
      `CREATE TABLE users (id uuid PRIMARY KEY); INSERT INTO users VALUES ('0f4ff4fe-b3ec-4445-92cf-95a5c35fbd42');`,
    );
    const key = '0f4ff4fe-b3ec-4445-92cf-95a5c35fbd42';
    expect(await engine().canonicalKey(key.toUpperCase())).toBe(key);
    expect(await engine().canonicalKey(` {${key}} `.trim())).toBe(key);
    expect(await engine().canonicalKey('no key')).toBe('no key');
  });

  it('a server that hides its identifier still has plans of its own (B06)', async () => {
    const other = await harness.newDatabase();
    const hidden = (role: string): string => `GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role};
      REVOKE EXECUTE ON FUNCTION pg_control_system() FROM PUBLIC`;
    const at = url;
    const marks: unknown[] = [];
    for (const place of [at, other]) {
      await sql(place, USERS);
      const { plan: facts } = await asRole(harness, place, hidden, (login) => {
        url = login;
        return plan();
      });
      marks.push(facts?.database, facts?.keys);
    }
    expect(marks).not.toContain(undefined);
    expect(new Set(marks).size).toBe(4);
  });
});

describe('the copy for one person (A19)', () => {
  const BOTH = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id), obsluguje_id int REFERENCES users (id), adres text);
    CREATE TABLE wiadomosci (id int PRIMARY KEY, od_id int REFERENCES users (id), do_id int REFERENCES users (id), tresc text);
    CREATE TABLE zalaczniki (id int PRIMARY KEY, wiadomosc_id int REFERENCES wiadomosci (id), opis text);
    INSERT INTO orders VALUES (10, 1, 2, 'hers'), (20, 2, 1, 'stranger');
    INSERT INTO wiadomosci VALUES (1, 2, 1, 'secret of b'), (2, 1, NULL, 'note of a');
    INSERT INTO zalaczniki VALUES (1, 1, 'photo of b'), (2, 2, 'photo of a');`;

  it('is not made before somebody decides whose the rows are', async () => {
    await sql(url, BOTH);
    const dry = await engine().export('1', { dryRun: true });
    expect(dry.decisions?.map((d) => d.table)).toEqual(['orders', 'wiadomosci']);
    await expect(engine().export('1', { outFile: join(dir, 'no.zip') })).rejects.toEqual(
      stopped('decision_needed'),
    );
  });

  it('never holds rows of others, and says how many it left out', async () => {
    await sql(url, BOTH);
    const file = join(dir, 'copy.zip');
    // Rows of hers that name the other side are a decision of the controller, once for each column.
    const owner = 'owner: [od_id, do_id]';
    const asked = await engine(
      `tables: { orders: { owner: user_id }, wiadomosci: { ${owner} } }\n`,
    ).export('1', { dryRun: true });
    expect(asked.decisions).toEqual([
      { kind: 'copy', table: 'orders', column: 'obsluguje_id', rows: 1, why: 'names_other' },
      {
        kind: 'copy',
        table: 'wiadomosci',
        column: 'od_id',
        rows: 1,
        why: 'names_other',
        below: [{ table: 'zalaczniki', rows: 1 }],
      },
    ]);
    const rows = (column: string, action: string): string =>
      `copyRows: [{ column: ${column}, action: ${action}, reason: x }]`;
    const r = await engine(
      `tables: { orders: { owner: user_id, ${rows('obsluguje_id', 'keep')} }, wiadomosci: { ${owner}, ${rows('od_id', 'leave_out')} } }\n`,
    ).export('1', { outFile: file });
    const text = Object.values(unzipSync(readFileSync(file)))
      .map((f) => strFromU8(f))
      .join('\n');
    for (const hers of ['hers', 'note of a', 'photo of a']) expect(text).toContain(hers);
    for (const other of ['stranger', 'secret of b', 'photo of b'])
      expect(text).not.toContain(other);
    expect(r.leftOut).toEqual([
      { table: 'wiadomosci', rows: 1, columns: ['od_id'] },
      { table: 'zalaczniki', rows: 1, columns: [] },
    ]);
  });
});
