/**
 * The second round of the hostile test: the safe answer is what happens by itself, an answer of a
 * person never deletes more than it says, and every row is accounted for by its key.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  withDecisions,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { assertSameDay } from '../../src/engine/scope.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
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
});

const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'a@example.test'), (2, 'b@example.test'), (3, 'c@example.test');`;
const yamlFor = (more = '', subject = 'users'): string =>
  `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n${more}`;
const engine = (more = '', subject = 'users'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(yamlFor(more, subject), CONNECTOR_YAML).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (more = '', subject = 'users'): Promise<DeleteResult> =>
  engine(more, subject).delete('1', 'delete', { dryRun: true });
const run = (more = '', options: DeleteOptions = {}): Promise<DeleteResult> =>
  engine(more).delete('1', 'delete', { dryRun: false, ...options });
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);
const steps = (r: DeleteResult): string[] =>
  r.steps.filter((s) => s.rows > 0).map((s) => `${s.table} ${s.action} ${s.rows}`);
const stopped = (reason: string) => expect.objectContaining({ reason }) as Error;

describe('a key that does not say clearly "the person" (C01)', () => {
  it.each([
    'lekarz_id',
    'autor_id',
    'author_id',
    'sprzedawca_id',
    'wystawil_id',
    'kurier_id',
    'owner_id',
  ])('%s: asked, and by itself the rows stay and only the link goes', async (key) => {
    await sql(
      url,
      `${USERS} CREATE TABLE sprawy (id int PRIMARY KEY, ${key} int REFERENCES users (id), opis text);
         INSERT INTO sprawy VALUES (1, 1, 'x'), (2, 1, 'y'), (3, 2, 'z');`,
    );
    const dry = await plan();
    expect(dry.decisions).toEqual([
      {
        kind: 'owner',
        table: 'sprawy',
        keys: [{ name: key, columns: [key], rows: 2, others: 0, required: false }],
        owned: [],
      },
    ]);
    expect(steps(dry)).toEqual(['sprawy detach 2', 'users delete 1']);
    await expect(run()).rejects.toEqual(stopped('decision_needed'));

    const r = await run('tables: { sprawy: { owner: [] } }\n');
    expect(await sql(url, `SELECT id, ${key} AS k FROM sprawy ORDER BY id`)).toEqual([
      { id: 1, k: null },
      { id: 2, k: null },
      { id: 3, k: 2 },
    ]);
    expect(r.unlinked).toEqual([{ table: 'sprawy', rows: 2, columns: ['opis'] }]);
  });

  it.each(['user_id', 'klient_id', 'customerId', 'pacjent_id', 'account_id', 'users_id'])(
    '%s: clear, nothing is asked',
    async (key) => {
      await sql(
        url,
        `${USERS} CREATE TABLE sprawy (id int PRIMARY KEY, "${key}" int REFERENCES users (id));
         INSERT INTO sprawy VALUES (1, 1), (3, 2);`,
      );
      expect((await plan()).decisions).toBeUndefined();
      await run();
      expect(await ids('sprawy')).toEqual([3]);
    },
  );

  it('somebody has to say "delete them" in so many words', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE wpisy (id int PRIMARY KEY, autor_id int REFERENCES users (id));
       INSERT INTO wpisy VALUES (1, 1), (2, 2);`,
    );
    await run('tables: { wpisy: { owner: autor_id } }\n');
    expect(await ids('wpisy')).toEqual([2]);
  });
});

describe('rows that also point at another person', () => {
  const ORDERS = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), obsluguje_id int REFERENCES users (id), adres text);
    INSERT INTO orders VALUES (10, 1, NULL, 'x'), (11, 1, 2, 'y'), (20, 2, 1, 'z'), (30, 3, 1, 'w');`;

  it('an answer about the key alone deletes none of them', async () => {
    await sql(url, ORDERS);
    const yaml = 'tables: { orders: { owner: [user_id, obsluguje_id] } }\n';
    expect((await plan(yaml)).decisions).toEqual([
      { kind: 'shared', table: 'orders', rows: 3, keys: ['obsluguje_id', 'user_id'] },
    ]);
    await expect(run(yaml)).rejects.toEqual(stopped('decision_needed'));
    expect(await ids('orders')).toEqual([10, 11, 20, 30]);
  });

  it('are deleted only when the config says so, and the plan says how many', async () => {
    await sql(url, ORDERS);
    const yaml =
      "tables: { orders: { owner: user_id, sharedRows: { action: delete, reason: 'her orders' } } }\n";
    const dry = await plan(yaml);
    expect(dry.alsoOthers).toEqual([{ table: 'orders', rows: 1 }]);
    const r = await run(yaml);
    expect(r.alsoOthers).toEqual([{ table: 'orders', rows: 1 }]);
    expect(await sql(url, 'SELECT id, obsluguje_id AS o FROM orders ORDER BY id')).toEqual([
      { id: 20, o: null },
      { id: 30, o: null },
    ]);
  });

  it('when they stay and need the person, she stays too, and nothing calls it done', async () => {
    await sql(url, ORDERS);
    const yaml =
      "tables: { orders: { owner: user_id, sharedRows: { action: keep, reason: 'ask first' } } }\n";
    const dry = await plan(yaml);
    expect(dry.refusals).toBeUndefined();
    const r = await run(yaml);
    expect(await ids('orders')).toEqual([11, 20, 30]);
    expect(await ids('users')).toEqual([1, 2, 3]);
    expect(r.sideEffects).toContainEqual({
      table: 'users',
      cause: 'still_needed',
      rows: 1,
      columns: ['orders.user_id'],
    });
    expect(r.uncovered).toContainEqual({
      table: 'orders',
      reason: 'shared_rows',
      rows: 1,
      columns: ['obsluguje_id'],
    });
    expect(r.steps.find((s) => s.table === 'users')?.remaining).toBe(1);
  });
});

it('the founder leaves, the work of the others stays (C05)', async () => {
  await sql(
    url,
    `${USERS}
     CREATE TABLE workspaces (id int PRIMARY KEY, nazwa text, owner_id int REFERENCES users (id));
     CREATE TABLE memberships (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), workspace_id int REFERENCES workspaces (id));
     CREATE TABLE projects (id int PRIMARY KEY, workspace_id int NOT NULL REFERENCES workspaces (id), name text);
     CREATE TABLE tasks (id int PRIMARY KEY, project_id int NOT NULL REFERENCES projects (id), title text);
     CREATE TABLE comments (id int PRIMARY KEY, task_id int NOT NULL REFERENCES tasks (id), author_id int REFERENCES users (id), body text);
     INSERT INTO workspaces VALUES (1, 'Firma', 1); INSERT INTO memberships VALUES (1, 1, 1), (2, 2, 1);
     INSERT INTO projects VALUES (1, 1, 'P'); INSERT INTO tasks VALUES (1, 1, 'T');
     INSERT INTO comments VALUES (1, 1, 2, 'by b'), (2, 1, 1, 'by a');`,
  );
  const dry = await plan();
  expect(dry.decisions?.map((d) => d.table)).toEqual(['comments', 'workspaces']);
  expect(steps(dry)).toEqual([
    'comments detach 1',
    'workspaces detach 1',
    'memberships delete 1',
    'users delete 1',
  ]);
  await run('tables: { workspaces: { owner: [] }, comments: { owner: [] } }\n');
  for (const table of ['workspaces', 'projects', 'tasks']) expect(await ids(table)).toEqual([1]);
  expect(await ids('comments')).toEqual([1, 2]);
  expect(await ids('memberships')).toEqual([2]);

  // Whoever says that the workspace is hers still does not delete what others wrote in it.
  await sql(url, "INSERT INTO users VALUES (1, 'a'); UPDATE workspaces SET owner_id = 1");
  const yaml = 'tables: { workspaces: { owner: owner_id }, comments: { owner: task_id } }\n';
  expect((await plan(yaml)).decisions).toEqual([
    { kind: 'shared', table: 'comments', rows: 1, keys: ['author_id'] },
    {
      kind: 'shared',
      table: 'workspaces',
      rows: 1,
      keys: ['memberships.workspace_id'],
      // The answer "delete" would take the work of the company below it: the question names it.
      below: [
        { table: 'comments', rows: 2 },
        { table: 'projects', rows: 1 },
        { table: 'tasks', rows: 1 },
      ],
    },
  ]);
  await expect(run(yaml)).rejects.toEqual(stopped('decision_needed'));
});

describe('a composite key is one key (C08)', () => {
  const TENANTS = `
    CREATE TABLE tenants (id int PRIMARY KEY, nazwa text, owner_id int);
    CREATE TABLE users (id int PRIMARY KEY, tenant_id int, email text, UNIQUE (tenant_id, id));
    ALTER TABLE tenants ADD FOREIGN KEY (owner_id) REFERENCES users (id);
    CREATE TABLE orders (id int PRIMARY KEY, tenant_id int REFERENCES tenants (id), user_id int, obsluguje_id int, adres text,
      FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id), FOREIGN KEY (tenant_id, obsluguje_id) REFERENCES users (tenant_id, id));
    INSERT INTO tenants VALUES (1, 'Sklep', NULL); INSERT INTO users VALUES (1, 1, 'a'), (2, 1, 'b'), (3, 1, 'c');
    UPDATE tenants SET owner_id = 1; INSERT INTO orders VALUES (10, 1, 1, NULL, 'x'), (20, 1, 2, 1, 'y'), (30, 1, 3, 2, 'z');`;

  it('is written and compared as a whole, and its parts are no keys', async () => {
    await sql(url, TENANTS);
    const yaml = 'tables: { tenants: { owner: [] }, orders: { owner: tenant_id+user_id } }\n';
    const dry = await plan(yaml);
    expect(steps(dry)).toContain('orders delete 1');
    expect(dry.steps.find((s) => s.table === 'orders' && s.action === 'delete')?.rows).toBe(1);
    await expect(plan('tables: { orders: { owner: [obsluguje_id] } }\n')).rejects.toThrow(
      /foreign key/,
    );
  });

  it('an organisation and its people in one table are explained, not deleted', async () => {
    await sql(url, TENANTS);
    const yaml = 'tables: { tenants: { owner: [] }, orders: { owner: tenant_id+user_id } }\n';
    expect((await plan(yaml)).refusals).toContainEqual({
      table: 'orders',
      cause: 'not_supported',
      why: 'organisation',
      rows: null,
    });
    await expect(run(yaml)).rejects.toEqual(stopped('scope_refused'));
    expect(await ids('orders')).toEqual([10, 20, 30]);
    // the way that is open: her own row, in place
    await engine(yaml).delete('1', 'anonymize', { dryRun: false });
    expect(await sql(url, 'SELECT email FROM users WHERE id = 1')).toEqual([{ email: null }]);
  });
});

describe('the accounting names rows, not numbers (C02)', () => {
  const ORDERS = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id));
    CREATE TABLE koszyk (id int PRIMARY KEY, user_id int REFERENCES users (id));
    INSERT INTO orders VALUES (10, 1), (20, 2); INSERT INTO koszyk VALUES (1, 1);`;
  const trigger = (body: string, when: string): string =>
    `CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END $$; CREATE TRIGGER t ${when} EXECUTE FUNCTION f();`;

  it('a trigger that swaps the owners of two rows does not get the wrong one deleted', async () => {
    await sql(
      url,
      ORDERS +
        trigger(
          'UPDATE orders SET user_id = CASE WHEN id = 20 THEN 1 ELSE 2 END; RETURN NULL;',
          'AFTER DELETE ON koszyk FOR EACH STATEMENT',
        ),
    );
    await expect(run()).rejects.toThrow();
    expect(await sql(url, 'SELECT * FROM orders ORDER BY id')).toEqual([
      { id: 10, user_id: 1 },
      { id: 20, user_id: 2 },
    ]);
  });

  it('twenty thousand rows of one person go, and only hers', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE zdarzenia (id bigint PRIMARY KEY, user_id int REFERENCES users (id));
       CREATE TABLE szczegoly (z_id bigint NOT NULL REFERENCES zdarzenia (id), t text);
       INSERT INTO zdarzenia SELECT g, CASE WHEN g <= 20000 THEN 1 ELSE 2 END FROM generate_series(1, 20010) g;
       INSERT INTO szczegoly SELECT g, 'x' FROM generate_series(1, 20010) g;
       CREATE INDEX ON zdarzenia (user_id); CREATE INDEX ON szczegoly (z_id); ANALYZE;`,
    );
    const r = await run();
    expect(steps(r)).toEqual([
      'szczegoly delete 20000',
      'zdarzenia delete 20000',
      'users delete 1',
    ]);
    expect(await ids('zdarzenia')).toHaveLength(10);
    expect(await sql(url, 'SELECT count(*)::int AS n FROM szczegoly')).toEqual([{ n: 10 }]);
  });

  it('a row that changed hands during the run is not deleted, and the run takes everything back', async () => {
    await sql(
      url,
      ORDERS +
        trigger(
          'UPDATE orders SET user_id = 2 WHERE id = 10; RETURN NULL;',
          'AFTER DELETE ON koszyk FOR EACH STATEMENT',
        ),
    );
    // One row fewer than planned: links already cut for it would belong to somebody else.
    await expect(run()).rejects.toEqual(stopped('rows_stayed'));
    expect(await sql(url, 'SELECT * FROM orders ORDER BY id')).toEqual([
      { id: 10, user_id: 1 },
      { id: 20, user_id: 2 },
    ]);
    expect(await ids('koszyk')).toEqual([1]);
    expect(await ids('users')).toEqual([1, 2, 3]);
  });

  it('a relation only the config knows does not keep the person', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE wpisy (id int PRIMARY KEY, kto int NOT NULL); INSERT INTO wpisy VALUES (1, 1);`,
    );
    const r = await run(
      'tables: { wpisy: { owner: [], foreignKeys: [{ column: kto, references: users.id }] } }\n',
    );
    expect(await ids('users')).toEqual([2, 3]);
    expect(r.sideEffects).toEqual([
      { table: 'wpisy', cause: 'linked_outside', rows: 1, columns: ['kto'] },
    ]);
  });

  const INVOICES = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id));
    CREATE TABLE faktury (id int PRIMARY KEY, user_id int REFERENCES users (id), kwota numeric, updated_at timestamptz);
    INSERT INTO orders VALUES (10, 1); INSERT INTO faktury VALUES (100, 1, 99, NULL);`;
  const KEEP = 'tables: { faktury: { retain: { reason: tax } } }\n';

  it.each([
    [
      'another statement',
      'UPDATE faktury SET kwota = 0; RETURN OLD;',
      'AFTER DELETE ON orders FOR EACH ROW',
    ],
    [
      'the update of the plan',
      'NEW.kwota := 0; RETURN NEW;',
      'BEFORE UPDATE ON faktury FOR EACH ROW',
    ],
  ])('a kept record changed through %s is rolled back', async (_name, body, when) => {
    await sql(url, INVOICES + trigger(body, when));
    await expect(run(KEEP)).rejects.toEqual(stopped('unplanned_change'));
    expect(await sql(url, 'SELECT user_id, kwota::int AS k FROM faktury')).toEqual([
      { user_id: 1, k: 99 },
    ]);
  });

  it('"last changed" on a kept record is no change of the record', async () => {
    await sql(
      url,
      INVOICES +
        trigger('NEW.updated_at := now(); RETURN NEW;', 'BEFORE UPDATE ON faktury FOR EACH ROW'),
    );
    await run(KEEP);
    expect(await sql(url, 'SELECT user_id, kwota::int AS k FROM faktury')).toEqual([
      { user_id: null, k: 99 },
    ]);
  });
});

describe('ordinary structures that stopped working', () => {
  it('a partitioned table', async () => {
    const ddl = `${USERS}
      CREATE TABLE o (id int, r int, user_id int REFERENCES users (id), PRIMARY KEY (id, r)) PARTITION BY LIST (r);
      CREATE TABLE o1 PARTITION OF o FOR VALUES IN (1); CREATE TABLE o2 PARTITION OF o FOR VALUES IN (2);
      INSERT INTO o VALUES (1, 1, 1), (2, 2, 1), (3, 2, 2);`;
    await sql(url, ddl);
    expect(steps(await run())).toEqual(['o delete 2', 'users delete 1']);
    expect(await ids('o')).toEqual([3]);
  });

  it('a partitioned table with triggers is refused and explained', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE o (id int, r int, user_id int REFERENCES users (id), PRIMARY KEY (id, r)) PARTITION BY LIST (r);
       CREATE TABLE o1 PARTITION OF o FOR VALUES IN (1); INSERT INTO o VALUES (1, 1, 1);
       CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$;
       CREATE TRIGGER t BEFORE DELETE ON o FOR EACH ROW EXECUTE FUNCTION f();`,
    );
    expect((await plan()).refusals).toEqual([
      { table: 'o', cause: 'not_supported', why: 'partition_trigger', rows: null },
    ]);
  });

  it('a default address: two tables that point at each other', async () => {
    await sql(
      url,
      `CREATE TABLE users (id int PRIMARY KEY, email text, glowny_adres int);
       CREATE TABLE adresy (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), ulica text);
       ALTER TABLE users ADD FOREIGN KEY (glowny_adres) REFERENCES adresy (id);
       INSERT INTO users VALUES (1, 'a'), (2, 'b'); INSERT INTO adresy VALUES (5, 1, 'x'), (6, 2, 'y');
       UPDATE users SET glowny_adres = id + 4;`,
    );
    const r = await run();
    expect(r.decisions).toBeUndefined();
    expect(await sql(url, 'SELECT id, glowny_adres AS g FROM users')).toEqual([{ id: 2, g: 6 }]);
    expect(await ids('adresy')).toEqual([6]);
  });

  it('a table without a primary key', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE logi (user_id int REFERENCES users (id), t text);
       INSERT INTO logi VALUES (1, 'a'), (1, 'a'), (2, 'a');`,
    );
    await run();
    expect(await sql(url, 'SELECT * FROM logi')).toEqual([{ user_id: 2, t: 'a' }]);
  });

  it('names with Polish letters and spaces', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE "zamówienia" (id int PRIMARY KEY, "użytkownik_id" int REFERENCES users (id), "dodał_id" int REFERENCES users (id));
       CREATE TABLE "Order Items" (id int PRIMARY KEY, "zamówienie id" int REFERENCES "zamówienia" (id));
       INSERT INTO "zamówienia" VALUES (1, 1, NULL), (2, 2, 1); INSERT INTO "Order Items" VALUES (1, 1), (2, 2);`,
    );
    const asked = (await plan()).decisions;
    expect(asked?.map((d) => d.table)).toEqual(['zamówienia']);
    const yaml = withDecisions(yamlFor(), [{ table: 'zamówienia', owner: ['użytkownik_id'] }]);
    const answered = new PostgresConnector({
      config: parseConnectorConfig(yaml).config,
      url,
      pii: { ...pii, datamap: undefined },
    });
    await answered.delete('1', 'delete', { dryRun: false });
    expect(await ids('"zamówienia"')).toEqual([2]);
    expect(await ids('"Order Items"')).toEqual([2]);
  });
});

describe('a place without a link (C07)', () => {
  const NEWS = `${USERS}
    CREATE TABLE newsletter (id int PRIMARY KEY, email text); INSERT INTO newsletter VALUES (1, ' A@Example.test'), (2, 'b@example.test');`;

  it('is asked about only where her address really is', async () => {
    await sql(url, NEWS);
    expect((await plan()).uncovered).toEqual([
      { table: 'newsletter', reason: 'not_linked', columns: ['email'], rows: 1 },
    ]);
    const carol = await engine().delete('3', 'delete', { dryRun: true });
    expect(carol.uncovered).toEqual([]);
    expect(carol.notFound).toEqual([{ table: 'newsletter', columns: ['email'] }]);
  });

  it('her address inside a longer text of the same column counts too', async () => {
    await sql(url, `${NEWS} INSERT INTO newsletter VALUES (3, 'Anna <a@example.test>');`);
    expect((await plan()).uncovered).toEqual([
      {
        table: 'newsletter',
        reason: 'not_linked',
        columns: ['email'],
        values: ['email'],
        rows: 2,
      },
    ]);
    await sql(url, 'DELETE FROM newsletter WHERE id = 1');
    expect((await plan()).uncovered).toMatchObject([{ columns: ['email'], rows: 1 }]);
  });

  it('is settled for one person at a time', async () => {
    await sql(url, NEWS);
    const not = await run('', {
      dryRun: true,
      places: [{ table: 'newsletter', column: 'email', answer: 'not_hers' }],
    });
    expect(not.judged).toEqual([{ table: 'newsletter', columns: ['email'], rows: 1 }]);
    const r = await run('', {
      places: [{ table: 'newsletter', column: 'email', answer: 'hers' }],
    });
    expect(steps(r)).toEqual(['newsletter delete 1', 'users delete 1']);
    expect(await ids('newsletter')).toEqual([2]);
  });
});

describe('decisions that grow old or cannot be right', () => {
  it('a table that got new columns is asked about again', async () => {
    await sql(url, `${USERS} CREATE TABLE ustawienia (id int PRIMARY KEY, klucz text);`);
    const yaml = "unrelatedTables: { ustawienia: { reason: 'settings', columns: [id, klucz] } }\n";
    expect((await plan(yaml)).uncovered).toEqual([]);
    await sql(
      url,
      "ALTER TABLE ustawienia ADD user_id int, ADD pesel text; INSERT INTO ustawienia VALUES (1, 'x', 1, '1')",
    );
    expect((await plan(yaml)).uncovered).toEqual([
      { table: 'ustawienia', reason: 'looks_linked', columns: ['user_id'], rows: 1, match: 'id' },
    ]);
  });

  it.each([
    ['dokumenty_sprzedazy', 'numer text, kwota_brutto numeric', 'accounting'],
    ['billing_documents', 'invoice_number text', 'accounting'],
    ['fv', 'x text', 'accounting'],
    ['rozliczenia', 'nip text, kwota numeric', 'accounting'],
    ['karty', 'rozpoznanie text', 'medical'],
    ['recepty', 'kod text', 'medical'],
  ])('records are told by their columns too: %s (%s)', async (table, columns, record) => {
    await sql(
      url,
      `${USERS} CREATE TABLE ${table} (id int PRIMARY KEY, user_id int REFERENCES users (id), ${columns});
       INSERT INTO ${table} (id, user_id) VALUES (1, 1);`,
    );
    expect((await plan()).decisions).toEqual([{ kind: 'retention', table, record, rows: 1 }]);
    expect(await plan(`tables: { ${table}: { erase: 'test' } }\n`)).not.toHaveProperty('decisions');
  });

  it('a clock years ahead of the database stops everything that depends on dates (A20)', async () => {
    // PGlite takes its time from this process, so the other clock is given by hand.
    const database = (ms: number) =>
      ({ query: () => Promise.resolve({ rows: [{ t: String(Date.now() - ms) }] }) }) as never;
    const day = 86_400_000;
    await assertSameDay(database(day));
    for (const ms of [3 * day, -3 * day, 3660 * day])
      await expect(assertSameDay(database(ms))).rejects.toEqual(stopped('clock_differs'));
  });

  it('a kept record is never handed to another person (B06)', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE faktury (id int PRIMARY KEY, user_id int REFERENCES users (id)); INSERT INTO faktury VALUES (1, 1);`,
    );
    await expect(
      plan('tables: { faktury: { retain: { reason: x, reference: 2 } } }\n'),
    ).rejects.toThrow(/reference/);
  });
});
