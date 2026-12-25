/** Rows of somebody else that hang on rows of the person, and answers that were given for fewer rows. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  loadEngineContext,
  parseConnectorConfig,
  PostgresConnector,
} from '../../src/engine/index.js';
import type { DeleteOptions, DeleteResult } from '../../src/engine/types.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(() => harness.stop());
beforeEach(async () => {
  url = await harness.newDatabase();
});

interface Run extends DeleteOptions {
  table?: string;
  key?: string;
  who?: string;
  mode?: 'delete' | 'anonymize';
  yaml?: string;
}
const run = ({
  table = 'users',
  key = 'id',
  who = '1',
  mode = 'delete',
  yaml = '',
  ...options
}: Run = {}): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${table}, key: ${key} }\n${yaml}`,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete(who, mode, { dryRun: true, ...options });
const asked = (r: DeleteResult): string[] => (r.decisions ?? []).map((d) => `${d.kind} ${d.table}`);
const goes = (r: DeleteResult): string[] =>
  r.steps.filter((s) => s.action === 'delete' && s.rows > 0).map((s) => s.table);
const USERS =
  "CREATE TABLE users (id int PRIMARY KEY, email text); INSERT INTO users VALUES (1, 'a@x.test'), (2, 'b@x.test'), (3, 'c@x.test');";

describe('a row that rows of others point at (D04)', () => {
  const WORK = `CREATE TABLE projects (id int PRIMARY KEY, workspace_id int NOT NULL REFERENCES workspaces (id), name text);
    CREATE TABLE tasks (id int PRIMARY KEY, project_id int NOT NULL REFERENCES projects (id), title text);
    INSERT INTO projects VALUES (1, 1, 'P'); INSERT INTO tasks VALUES (1, 1, 'x');`;

  it.each(['', 'NOT NULL'])(
    'a workspace with members stays with all its work (%s)',
    async (required) => {
      await sql(
        url,
        `${USERS} CREATE TABLE workspaces (id int PRIMARY KEY, user_id int REFERENCES users (id), nazwa text);
       CREATE TABLE memberships (id int PRIMARY KEY, user_id int ${required} REFERENCES users (id), workspace_id int ${required} REFERENCES workspaces (id));
       INSERT INTO workspaces VALUES (1, 1, 'F'); INSERT INTO memberships VALUES (1, 1, 1), (2, 2, 1), (3, 3, 1); ${WORK}`,
      );
      const r = await run();
      expect(asked(r)).toEqual(['shared workspaces']);
      expect(goes(r)).toEqual(['memberships', 'users']);
    },
  );

  it('people and the workspace they belong to are not supported, and nothing is asked', async () => {
    await sql(
      url,
      `CREATE TABLE workspaces (id int PRIMARY KEY, user_id int);
       CREATE TABLE users (id int PRIMARY KEY, email text, workspace_id int REFERENCES workspaces (id));
       INSERT INTO workspaces VALUES (1, 1); INSERT INTO users VALUES (1, 'a', 1), (2, 'b', 1);
       ALTER TABLE workspaces ADD FOREIGN KEY (user_id) REFERENCES users (id); ${WORK}`,
    );
    const r = await run();
    expect(r.refusals?.map((f) => f.why)).toEqual(['organisation']);
    expect(r.decisions).toBeUndefined();
  });

  it('an order without rows of others still goes', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id));
       CREATE TABLE notes (id int PRIMARY KEY, order_id int REFERENCES orders (id), author_id int REFERENCES users (id));
       INSERT INTO orders VALUES (10, 1), (11, 1); INSERT INTO notes VALUES (1, 10, 2);`,
    );
    const r = await run();
    expect(asked(r)).toEqual(['shared orders']);
    expect(r.steps.find((s) => s.table === 'orders' && s.action === 'delete')?.rows).toBe(1);
  });

  it.each([
    ['files', 'uploaded_by', 'avatar_id'],
    ['karty', 'wlasciciel_id', 'domyslna_karta_id'],
  ])('%s of one person are no organisation', async (table, owner, link) => {
    await sql(
      url,
      `CREATE TABLE ${table} (id int PRIMARY KEY, ${owner} int);
       CREATE TABLE users (id int PRIMARY KEY, email text, ${link} int REFERENCES ${table} (id));
       INSERT INTO ${table} VALUES (1, 1); INSERT INTO users VALUES (1, 'a', 1), (2, 'b', NULL);
       ALTER TABLE ${table} ADD FOREIGN KEY (${owner}) REFERENCES users (id);`,
    );
    const r = await run();
    expect(r.refusals).toBeUndefined();
    expect(asked(r)).toEqual([`owner ${table}`]);
  });
});

describe('a second table of people (D01)', () => {
  it('a report of a customer that an employee handled stays', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (7, 'e'), (8, 'j');
       CREATE TABLE zgloszenia (id int PRIMARY KEY, user_id int REFERENCES users (id), klient_id int REFERENCES klienci (id));
       INSERT INTO zgloszenia VALUES (1, 1, 7), (2, 1, 8), (3, 1, NULL);`,
    );
    const r = await run();
    expect(asked(r)).toEqual(['shared zgloszenia']);
    expect(r.steps.find((s) => s.table === 'zgloszenia' && s.action === 'delete')?.rows).toBe(1);
    // also when it is reached through another table
    await sql(
      url,
      `CREATE TABLE oceny (id int PRIMARY KEY, user_id int REFERENCES users (id), z_id int REFERENCES zgloszenia (id));
       UPDATE zgloszenia SET user_id = 2 WHERE id = 1; INSERT INTO oceny VALUES (1, 1, 1), (2, 1, 3);`,
    );
    const next = await run();
    expect(asked(next)).toEqual(['shared oceny', 'shared zgloszenia']);
    expect(next.steps.find((s) => s.table === 'oceny' && s.action === 'delete')?.rows).toBe(1);
  });

  it('also in a table without a primary key, and when a column is called k', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE spotkania (k int REFERENCES users (id), user_id int REFERENCES users (id), c text, p text);
       CREATE TABLE notatki (k int, user_id int REFERENCES users (id)); CREATE TABLE pliki (k text PRIMARY KEY, user_id int REFERENCES users (id));
       CREATE TABLE kopie (k text REFERENCES pliki (k), user_id int REFERENCES users (id));
       INSERT INTO spotkania VALUES (2, 1, '', ''), (NULL, 1, '', ''); INSERT INTO notatki VALUES (1, 1);
       INSERT INTO pliki VALUES ('a', 1), ('b', 2); INSERT INTO kopie VALUES ('a', 1), ('b', 1);`,
    );
    const r = await run();
    expect(asked(r)).toEqual(['shared kopie', 'shared spotkania']);
    expect(
      r.steps
        .filter((s) => s.action === 'delete')
        .map((s) => `${s.table} ${s.rows}`)
        .sort(),
    ).toEqual(['kopie 1', 'notatki 1', 'pliki 1', 'spotkania 1', 'users 1']);
  });

  it('a person reached through a key with an unclear name counts (D08)', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE rzecz0 (id int PRIMARY KEY, autor_id int REFERENCES users (id));
       CREATE TABLE rzecz1 (id int PRIMARY KEY, user_id int REFERENCES users (id), rzecz0_id int REFERENCES rzecz0 (id));
       INSERT INTO rzecz0 VALUES (1, 2), (2, NULL); INSERT INTO rzecz1 VALUES (1, 1, 1), (2, 1, 2);`,
    );
    const r = await run();
    expect(asked(r)).toEqual(['shared rzecz1']);
    expect(r.steps.find((s) => s.table === 'rzecz1' && s.action === 'delete')?.rows).toBe(1);
  });
});

it('an anonymization names the text of rows with any key to the person (D07)', async () => {
  await sql(
    url,
    `${USERS} CREATE TABLE comments (id int PRIMARY KEY, author_id int REFERENCES users (id), body text);
     CREATE TABLE hits (id int PRIMARY KEY, author_id int REFERENCES users (id), n int);
     INSERT INTO comments VALUES (1, 1, 'x'), (2, 2, 'y'); INSERT INTO hits VALUES (1, 1, 5);`,
  );
  const named = { table: 'comments', reason: 'linked_text', rows: 1, columns: ['body'] };
  expect((await run({ mode: 'anonymize' })).uncovered).toEqual([named]);
  const left = await run({
    mode: 'anonymize',
    yaml: 'tables: { comments: { owner: [] }, hits: { owner: [] } }\n',
    dryRun: false,
  });
  expect(left.uncovered).toEqual([named]);
  const hers = await run({
    mode: 'anonymize',
    yaml: 'tables: { comments: { owner: author_id } }\n',
  });
  expect(hers.uncovered).toEqual([]);
  expect(hers.steps.find((s) => s.table === 'comments')?.rows).toBe(1);
});

describe('a person in a column without a foreign key, in a table of the plan (E04)', () => {
  const blog = (more = ''): Promise<unknown> =>
    sql(
      url,
      `${USERS} CREATE TABLE posts (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id));
       CREATE TABLE comments (id int PRIMARY KEY, user_id int, post_id int REFERENCES posts (id), tresc text${more});
       INSERT INTO posts VALUES (1, 1), (2, 2);
       INSERT INTO comments (id, user_id, post_id) VALUES (1, 2, 1), (2, 1, 2), (3, 1, 1), (4, NULL, 1);`,
    );

  it('the comment of somebody else stays, and her own under another post is listed', async () => {
    await blog();
    const r = await run();
    // Comment 1 has `user_id = 2`: it is his, not a row of hers that also concerns him. Her post is the
    // row that somebody else's row points at.
    expect(asked(r)).toEqual(['shared posts']);
    expect(r.decisions?.[0]).toMatchObject({
      rows: 1,
      keys: ['comments.post_id'],
      // His comment 1, and comment 4 that names nobody: it is not hers until a person says so.
      loses: [{ table: 'comments', columns: ['post_id'], rows: 2, value: 'empty' }],
    });
    expect(r.uncovered).toContainEqual({
      table: 'comments',
      reason: 'looks_linked',
      columns: ['user_id'],
      rows: 1,
      match: 'id',
    });
    expect(r.uncovered).toContainEqual({
      table: 'comments',
      reason: 'looks_linked',
      columns: ['post_id'],
      rows: 1,
      nobody: { parent: 'posts', columns: ['user_id'] },
    });
    await run({
      yaml: 'tables: { posts: { sharedRows: { action: keep, reason: x } } }\n',
      dryRun: false,
    });
    // her post stays because his comment hangs on it, and the rest below the post stays with it
    expect(await sql(url, 'SELECT id FROM comments ORDER BY id')).toHaveLength(4);
    expect(await sql(url, 'SELECT id FROM posts')).toHaveLength(2);
  });

  it('in an anonymization too', async () => {
    await blog();
    const r = await run({ mode: 'anonymize' });
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'comments', reason: 'looks_linked', rows: 1 }),
    );
  });

  it('with the key of the config being her address, and with an unclear name', async () => {
    await blog(', sprawdzone_przez int');
    await sql(url, 'UPDATE comments SET sprawdzone_przez = 3 WHERE id = 3');
    const r = await run({ key: 'email', who: 'a@x.test' });
    // Comment 3, hers and checked by 3. Comment 1 is his (`user_id = 2`) and no row of hers.
    expect(r.decisions?.find((d) => d.kind === 'shared' && d.table === 'comments')).toMatchObject({
      table: 'comments',
      rows: 1,
    });
  });

  it('a name of a program in created_by is no person, and an ordinary shop is asked nothing', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id), created_by text, customer_no text, client_email text);
       INSERT INTO orders VALUES (1, 1, 'import', 'K-1', 'other@x.test'), (2, 2, 'import', 'K-2', NULL);`,
    );
    const r = await run();
    expect(asked(r)).toEqual([]);
    expect(r.uncovered).toEqual([]);
    expect(goes(r)).toEqual(['orders', 'users']);
  });

  it('a plan that also takes such rows holds exactly these rows', async () => {
    await blog();
    await sql(url, 'DELETE FROM comments WHERE id = 1');
    // Her comments by the number, and the one without a name below her post.
    const places = [
      { table: 'comments', column: 'user_id', answer: 'hers' as const },
      { table: 'comments', column: 'post_id', answer: 'hers' as const },
    ];
    const seen = (await run({ places })).plan?.keys;
    await sql(url, 'UPDATE comments SET id = 9 WHERE id = 2');
    expect((await run({ places })).plan?.keys).not.toBe(seen);
    await run({ places, dryRun: false });
    expect(await sql(url, 'SELECT id FROM comments')).toEqual([]);
  });
});

describe('her key in a table without a link', () => {
  const PEOPLE =
    "CREATE TABLE klienci (id int PRIMARY KEY, nr text, email text UNIQUE); INSERT INTO klienci VALUES (1, 'K-0001', 'a@x.test'), (2, '1', 'b@x.test');";

  it('is looked for by every value of hers, not by the one in the config', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE wiadomosci (id int PRIMARY KEY, user_id int, tresc text); INSERT INTO wiadomosci VALUES (1, 1, 'x');`,
    );
    const r = await run({ table: 'klienci', key: 'email', who: 'a@x.test' });
    // Since f18199e the question says what the column was compared with, and that 1 is also the `nr` of
    // the other customer: the row is found by her id, and nobody but a person can say it is not his number.
    expect(r.uncovered).toEqual([
      {
        table: 'wiadomosci',
        reason: 'looks_linked',
        columns: ['user_id'],
        rows: 1,
        by: { from: ['email', 'id'], alsoHis: ['nr'] },
      },
    ]);
  });

  it('a number is compared with a number, an id with an id', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE punkty (id int PRIMARY KEY, klient_nr text); INSERT INTO punkty VALUES (1, 'K-0001'), (2, '1');`,
    );
    const r = await run({ table: 'klienci' });
    expect(r.uncovered?.[0]).toMatchObject({ table: 'punkty', rows: 1 });
    await run({
      table: 'klienci',
      places: [{ table: 'punkty', column: 'klient_nr', answer: 'hers' }],
      dryRun: false,
    });
    expect(await sql(url, 'SELECT id FROM punkty')).toEqual([{ id: 2 }]);
  });

  it('nothing to compare with is not "not there"', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE punkty (id int PRIMARY KEY, user_nr text); INSERT INTO punkty VALUES (1, 'K-0001');`,
    );
    const r = await run();
    expect(r.notFound).toBeUndefined();
    expect(r.uncovered).toEqual([
      { table: 'punkty', reason: 'looks_linked', columns: ['user_nr'] },
    ]);
  });

  it('her address is not there, and the number could not be compared: still open', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE punkty (id int PRIMARY KEY, email text, user_nr text); INSERT INTO punkty VALUES (1, 'z@x.test', 'K-1');`,
    );
    const r = await run();
    expect(r.notFound).toBeUndefined();
    expect(r.uncovered).toEqual([
      { table: 'punkty', reason: expect.any(String) as string, columns: ['user_nr'] },
    ]);
  });

  it('an invoice found by her address is a question about records first (D03)', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE faktury (id int PRIMARY KEY, email text, numer text, kwota_brutto numeric);
       INSERT INTO faktury VALUES (1, 'a@x.test', 'FV/1', 99), (2, 'x@x.test', 'FV/2', 9);`,
    );
    const places = [{ table: 'faktury', column: 'email', answer: 'hers' as const }];
    const question = { kind: 'retention', table: 'faktury', record: 'accounting', rows: 1 };
    expect((await run({ table: 'klienci' })).decisions).toEqual([question]);
    await expect(run({ table: 'klienci', places, dryRun: false })).rejects.toMatchObject({
      reason: 'decision_needed',
    });
    await run({
      table: 'klienci',
      places,
      dryRun: false,
      yaml: 'tables: { faktury: { retain: { reason: x } } }\n',
    });
    expect(await sql(url, 'SELECT id FROM faktury ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

describe('an answer given for a few rows', () => {
  const of = (rows: number): Promise<unknown> =>
    sql(
      url,
      `${USERS} CREATE TABLE sprawy (id int PRIMARY KEY, opiekun_id int REFERENCES users (id));
       INSERT INTO sprawy SELECT g, 1 FROM generate_series(1, ${rows}) g;`,
    );
  const yaml = (rows: number): string =>
    `tables: { sprawy: { owner: [opiekun_id], decided: { on: '2026-12-01', owner: ${rows} } } }\n`;

  it.each([
    [10, 1, false],
    [11, 1, true],
    [50, 20, false],
    [51, 20, true],
    [51, 51, false],
  ])('%i rows after an answer about %i: asked again %s', async (now, then, again) => {
    await of(now);
    const r = await run({ yaml: yaml(then) });
    expect(goes(r)).toEqual(again ? ['users'] : ['sprawy', 'users']);
    expect(r.decisions?.[0]?.before).toEqual(
      again ? { rows: then, on: '2026-12-01', reason: 'opiekun_id' } : undefined,
    );
  });
});
