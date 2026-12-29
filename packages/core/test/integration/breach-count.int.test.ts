import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

/**
 * Breach counts on synthetic schemas, each with the true number of people derived by hand.
 * Contract: `min` is never above the people truly reachable, `max` never below the people that
 * cannot be excluded (unlinked rows and rows whose owner is unknown each may be another person).
 */
let harness: PgHarness;
let url: string;
const ctx = loadEngineContext(CONNECTOR_YAML);
const discoveredAt = new Date('2026-11-08T09:30:00Z');

const USERS = `
  CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'u1@example.test'), (2, 'u2@example.test'), (3, 'u3@example.test');`;

async function assess(setup: string, tables: string[], extraYaml = '') {
  await sql(url, setup);
  const yaml = `version: 1\nconnector: postgres\nconnection:\n  urlEnv: STONEKEEP_DATABASE_URL\n  schema: public\nsubject:\n  table: users\n  key: id\n${extraYaml}`;
  const { config } = parseConnectorConfig(yaml, 'inline.yaml');
  const connector = new PostgresConnector({ config, url, pii: ctx.pii });
  return connector.assessBreach(tables, { discoveredAt });
}
const byTable = (impact: Awaited<ReturnType<typeof assess>>, t: string) =>
  impact.tables.find((x) => x.table === t) as
    (Awaited<ReturnType<typeof assess>>['tables'][number] & { orphanRows?: number }) | undefined;

beforeAll(async () => {
  harness = await startHarness();
});
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
});

describe('assessBreach: records versus people', () => {
  it('one person with many rows is one person', async () => {
    // orders: 5 rows of user 1, 1 row of user 2 -> 6 records, 2 people.
    const i = await assess(
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id), email text);
       INSERT INTO orders SELECT g, CASE WHEN g <= 5 THEN 1 ELSE 2 END, 'x@example.test' FROM generate_series(1, 6) g;`,
      ['orders'],
    );
    expect(i.records).toBe(6);
    expect(byTable(i, 'orders')).toMatchObject({ rows: 6, subjects: 2, orphanRows: 0 });
    expect(i.subjects).toMatchObject({ linked: 2, min: 2, max: 2 });
  });

  it('a row linked to two people reaches both', async () => {
    // (buyer, recipient): (1,2), (1,1), (3,NULL) -> people {1,2,3} = 3, 3 records.
    const i = await assess(
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, buyer_id int REFERENCES users(id), recipient_id int REFERENCES users(id), email text);
       INSERT INTO orders VALUES (1,1,2,'a@example.test'), (2,1,1,'a@example.test'), (3,3,NULL,'a@example.test');`,
      ['orders'],
    );
    expect(byTable(i, 'orders')).toMatchObject({ rows: 3, subjects: 3, orphanRows: 0 });
    expect(i.subjects).toMatchObject({ linked: 3, min: 3, max: 3 });
  });

  it('the same person over two paths or two tables counts once', async () => {
    // orders: user 1 as buyer and recipient (1 person). addresses: user 1 and user 2.
    // Union over both tables = {1,2} = 2 people.
    const i = await assess(
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, buyer_id int REFERENCES users(id), recipient_id int REFERENCES users(id), email text);
       INSERT INTO orders VALUES (1,1,1,'a@example.test');
       CREATE TABLE addresses (id int PRIMARY KEY, user_id int REFERENCES users(id), email text);
       INSERT INTO addresses VALUES (1,1,'a@example.test'), (2,2,'b@example.test');`,
      ['orders', 'addresses'],
    );
    expect(byTable(i, 'orders')?.subjects).toBe(1);
    expect(byTable(i, 'addresses')?.subjects).toBe(2);
    expect(i.subjects).toMatchObject({ linked: 2, min: 2, max: 2 });
  });

  it('rows with a NULL foreign key in a linked table stay in the upper bound', async () => {
    // tickets: (user 1), (user 1), (NULL), (NULL). Reachable: 1 person. The two NULL rows could be
    // two other people, so min = 1 and max = 1 + 2 = 3.
    const i = await assess(
      `${USERS}
       CREATE TABLE tickets (id int PRIMARY KEY, user_id int REFERENCES users(id), email text);
       INSERT INTO tickets VALUES (1,1,'a@example.test'), (2,1,'a@example.test'), (3,NULL,'b@example.test'), (4,NULL,'c@example.test');`,
      ['tickets'],
    );
    expect(byTable(i, 'tickets')).toMatchObject({ rows: 4, subjects: 1, orphanRows: 2 });
    expect(i.subjects.min).toBe(1);
    expect(i.subjects.max).toBe(3);
  });

  it('rows with a dangling soft reference are orphans too', async () => {
    // Soft foreign key (not enforced): requester 1, 1, 99 (no such user). 1 person + 1 unknown.
    const i = await assess(
      `${USERS}
       CREATE TABLE tickets (id int PRIMARY KEY, requester_id int, email text);
       INSERT INTO tickets VALUES (1,1,'a@example.test'), (2,1,'a@example.test'), (3,99,'z@example.test');`,
      ['tickets'],
      'tables:\n  tickets:\n    foreignKeys:\n      - column: requester_id\n        references: users.id\n',
    );
    expect(byTable(i, 'tickets')).toMatchObject({ rows: 3, subjects: 1, orphanRows: 1 });
    expect(i.subjects.min).toBe(1);
    expect(i.subjects.max).toBe(2);
  });

  it('a self-referencing table does not double count', async () => {
    // comments: (id, author, parent): (1,u1,NULL), (2,u2,1), (3,u1,2). People {1,2} = 2, 3 records.
    const i = await assess(
      `${USERS}
       CREATE TABLE comments (id int PRIMARY KEY, user_id int REFERENCES users(id), parent_id int REFERENCES comments(id), email text);
       INSERT INTO comments VALUES (1,1,NULL,'a@example.test'), (2,2,1,'a@example.test'), (3,1,2,'a@example.test');`,
      ['comments'],
    );
    expect(byTable(i, 'comments')).toMatchObject({ rows: 3, subjects: 2, orphanRows: 0 });
    expect(i.subjects).toMatchObject({ linked: 2, min: 2, max: 2 });
  });

  it('a table that only references itself is unlinked', async () => {
    // tree: 3 rows, no path to users -> 0 known people, each row may be one: min 0, max 3.
    const i = await assess(
      `${USERS}
       CREATE TABLE tree (id int PRIMARY KEY, parent_id int REFERENCES tree(id), email text);
       INSERT INTO tree VALUES (1,NULL,'a@example.test'), (2,1,'b@example.test'), (3,1,'c@example.test');`,
      ['tree'],
    );
    expect(byTable(i, 'tree')).toMatchObject({ linked: false, subjects: null });
    expect(i.subjects).toMatchObject({ linked: 0, unlinkedRows: 3, min: 0, max: 3 });
  });

  it('an unlinked table with a repeated e-mail is an upper bound, never below the truth', async () => {
    // newsletter: the same address twice = 1 real person, but rows cannot be matched to people
    // without trusting values. Truth 1 lies within [min 0, max 2].
    const i = await assess(
      `${USERS}
       CREATE TABLE newsletter (email text);
       INSERT INTO newsletter VALUES ('same@example.test'), ('same@example.test');`,
      ['newsletter'],
    );
    expect(i.subjects).toMatchObject({ linked: 0, unlinkedRows: 2, min: 0, max: 2 });
  });

  it('a shared family e-mail on two users is two people', async () => {
    // users 1 and 2 share one address; people are counted by key, not by e-mail: 2.
    const i = await assess(
      `CREATE TABLE users (id int PRIMARY KEY, email text);
       INSERT INTO users VALUES (1,'family@example.test'), (2,'family@example.test'), (3,'u3@example.test');`,
      ['users'],
    );
    expect(i.records).toBe(3);
    expect(i.subjects).toMatchObject({ linked: 3, min: 3, max: 3 });
    const j = await assess('', ['users']);
    expect(j.subjects.linked).toBe(3);
  });

  it('zero rows give zero everywhere', async () => {
    const i = await assess(
      `CREATE TABLE users (id int PRIMARY KEY, email text);
       CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id), email text);
       CREATE TABLE newsletter (email text);`,
      ['users', 'orders', 'newsletter'],
    );
    expect(i.records).toBe(0);
    expect(i.subjects).toMatchObject({ linked: 0, unlinkedRows: 0, min: 0, max: 0 });
    expect(byTable(i, 'orders')).toMatchObject({ rows: 0, subjects: 0, orphanRows: 0 });
  });

  it('a table linked through a retained table is still linked', async () => {
    // invoices (retained) -> users; invoice_lines -> invoices. Lines: invoice 1 (user 1) x2,
    // invoice 2 (user 2) x1 -> 2 people, 3 records.
    const i = await assess(
      `${USERS}
       CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id));
       INSERT INTO invoices VALUES (1,1), (2,2);
       CREATE TABLE invoice_lines (id int PRIMARY KEY, invoice_id int REFERENCES invoices(id), email text);
       INSERT INTO invoice_lines VALUES (1,1,'a@example.test'), (2,1,'a@example.test'), (3,2,'b@example.test');`,
      ['invoice_lines'],
      'tables:\n  invoices:\n    retain:\n      reason: tax law\n      reference: null\n',
    );
    expect(byTable(i, 'invoice_lines')).toMatchObject({ rows: 3, subjects: 2, orphanRows: 0 });
    expect(i.subjects).toMatchObject({ linked: 2, min: 2, max: 2 });
  });

  it('an orphan parent makes its children orphans', async () => {
    // invoices: (1,user 1), (2,NULL). Lines: 1 on invoice 1, 2 on invoice 2 -> 1 person,
    // 2 lines with unknown owner: min 1, max 3.
    const i = await assess(
      `${USERS}
       CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id));
       INSERT INTO invoices VALUES (1,1), (2,NULL);
       CREATE TABLE invoice_lines (id int PRIMARY KEY, invoice_id int REFERENCES invoices(id), email text);
       INSERT INTO invoice_lines VALUES (1,1,'a@example.test'), (2,2,'b@example.test'), (3,2,'c@example.test');`,
      ['invoice_lines'],
    );
    expect(byTable(i, 'invoice_lines')).toMatchObject({ rows: 3, subjects: 1, orphanRows: 2 });
    expect(i.subjects.min).toBe(1);
    expect(i.subjects.max).toBe(3);
  });

  it('composite keys: a NULL part leaves the row without an owner', async () => {
    // memberships PK (user_id, org_id): (1,10), (1,11), (2,10). Events reference the pair:
    // (1,10), (1,10), (2,10), (NULL,10) [MATCH SIMPLE accepts it] -> people {1,2} = 2, 1 orphan:
    // min 2, max 3.
    const i = await assess(
      `${USERS}
       CREATE TABLE memberships (user_id int REFERENCES users(id), org_id int, PRIMARY KEY (user_id, org_id));
       INSERT INTO memberships VALUES (1,10), (1,11), (2,10);
       CREATE TABLE membership_events (id int PRIMARY KEY, user_id int, org_id int, email text,
         FOREIGN KEY (user_id, org_id) REFERENCES memberships (user_id, org_id));
       INSERT INTO membership_events VALUES (1,1,10,'a@example.test'), (2,1,10,'a@example.test'),
         (3,2,10,'b@example.test'), (4,NULL,10,'c@example.test');`,
      ['membership_events'],
    );
    expect(byTable(i, 'membership_events')).toMatchObject({
      rows: 4,
      subjects: 2,
      orphanRows: 1,
    });
    expect(i.subjects.min).toBe(2);
    expect(i.subjects.max).toBe(3);
  });
});
