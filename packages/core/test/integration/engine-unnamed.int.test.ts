/**
 * What the engine cannot tie to a person keeps the request open (D01). A reply signed only with a text
 * and a column `dotyczy` without a key ended as "can be closed", and the reply of somebody else was gone.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  applyConfig,
  introspect,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { RowIds } from '../../src/engine/row-plan.js';
import { guessedColumns } from '../../src/engine/unnamed.js';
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

const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', who = '1'): Promise<DeleteResult> =>
  engine(yaml).delete(who, 'delete', { dryRun: true });
const run = (yaml = '', places: NonNullable<DeleteOptions['places']> = []): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun: false, places });
const ids = async (table: string): Promise<number[]> =>
  (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);
const going = (r: DeleteResult, table: string): number =>
  r.steps.find((s) => s.table === table && s.action === 'delete')?.rows ?? 0;
const shared = (r: DeleteResult, table: string) =>
  r.decisions?.find((d) => d.kind === 'shared' && d.table === table);

const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text, imie text, nazwisko text);
  INSERT INTO users VALUES (1, 'anna@example.test', 'Anna', 'Nowak'), (2, 'bartek@example.test', 'Bartek', 'Kowal'), (3, 'celina@example.test', 'Celina', 'Lis');`;
const answer = (table: string, action: 'keep' | 'delete'): string =>
  `tables: { ${table}: { sharedRows: { action: ${action}, reason: 'x' } } }\n`;

describe('rows below hers whose author is only a text, or nobody', () => {
  const FORUM = `${USERS}
    CREATE TABLE watki (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), tytul text);
    CREATE TABLE odpowiedzi (id int PRIMARY KEY, watek_id int NOT NULL REFERENCES watki (id), autor text, tresc text);
    CREATE TABLE zalaczniki (id int PRIMARY KEY, odpowiedz_id int NOT NULL REFERENCES odpowiedzi (id), plik text);
    INSERT INTO watki VALUES (1, 1, 'jej watek'), (2, 2, 'watek Bartka');
    INSERT INTO odpowiedzi VALUES (1, 1, 'Bartek', 'odp'), (2, 1, 'Celina', 'odp'), (3, 1, ' ANNA@example.test ', 'jej'), (4, 2, 'Bartek', 'odp');
    INSERT INTO zalaczniki VALUES (1, 1, 'plik Bartka'), (3, 3, 'jej plik');`;

  it('is a question: how many rows, and by which column', async () => {
    await sql(url, FORUM);
    const r = await plan();
    expect(shared(r, 'odpowiedzi')).toMatchObject({ rows: 2, keys: ['autor'] });
    expect(shared(r, 'odpowiedzi')).not.toHaveProperty('unsigned');
    // Until somebody answers, the thread stays for the others, and her own reply in it as well.
    for (const table of ['watki', 'odpowiedzi', 'zalaczniki']) expect(going(r, table)).toBe(0);
    await expect(run()).rejects.toEqual(expect.objectContaining({ reason: 'decision_needed' }));
    expect(await ids('odpowiedzi')).toEqual([1, 2, 3, 4]);
  });

  it('"leave": the replies stay with what they need, and the request stays open', async () => {
    await sql(url, FORUM);
    const r = await run(answer('odpowiedzi', 'keep'));
    expect(await ids('odpowiedzi')).toEqual([1, 2, 3, 4]);
    expect(await ids('zalaczniki')).toEqual([1, 3]);
    expect(await ids('watki')).toEqual([1, 2]);
    expect(r.uncovered).toContainEqual(
      // Two of others, and her own one that stays with the thread.
      expect.objectContaining({ table: 'odpowiedzi', reason: 'shared_rows', rows: 3 }),
    );
  });

  it('"delete" settles the column, and the result still counts the rows', async () => {
    await sql(url, FORUM);
    const r = await run(answer('odpowiedzi', 'delete'));
    expect(await ids('odpowiedzi')).toEqual([4]);
    expect(await ids('watki')).toEqual([2]);
    expect(r.alsoOthers).toContainEqual({ table: 'odpowiedzi', rows: 2 });
  });

  it('a row signed with her e-mail, her number or her full name is hers', async () => {
    await sql(
      url,
      `${FORUM} UPDATE odpowiedzi SET autor = CASE id WHEN 1 THEN '1' WHEN 2 THEN 'Anna  nowak' ELSE autor END;`,
    );
    const r = await plan();
    expect(r.decisions).toBeUndefined();
    expect(going(r, 'odpowiedzi')).toBe(3);
  });

  it('a first name alone, or a full name two people have, does not say that it is her', async () => {
    await sql(
      url,
      `${FORUM} INSERT INTO users VALUES (4, 'x@example.test', 'Anna', 'Nowak');
       UPDATE odpowiedzi SET autor = CASE id WHEN 1 THEN 'Anna' WHEN 2 THEN 'Anna Nowak' ELSE autor END;`,
    );
    expect(shared(await plan(), 'odpowiedzi')).toMatchObject({ rows: 2, keys: ['autor'] });
  });

  it('a message that nothing signs: somebody else may have written it', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE zgloszenia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), temat text);
       CREATE TABLE wiadomosci (id int PRIMARY KEY, zgloszenie_id int NOT NULL REFERENCES zgloszenia (id), tresc text, wyslano date);
       INSERT INTO zgloszenia VALUES (1, 1, 't'), (2, 2, 't');
       INSERT INTO wiadomosci VALUES (1, 1, 'kto to pisal?', NULL), (2, 1, NULL, NULL), (3, 2, 'x', NULL);`,
    );
    const r = await plan();
    expect(shared(r, 'wiadomosci')).toMatchObject({ rows: 1, keys: ['tresc'], unsigned: 1 });
    await run(answer('wiadomosci', 'delete'));
    expect(await ids('wiadomosci')).toEqual([3]);
  });

  it('a comment of a guest by name and e-mail, beside a number without a key', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users (id), post_title text);
       CREATE TABLE comments (id int PRIMARY KEY, post_id int NOT NULL REFERENCES posts (id), comment_author text, comment_author_email text, comment_content text, user_id int);
       INSERT INTO posts VALUES (1, 1, 't');
       INSERT INTO comments VALUES (1, 1, 'Gosc', 'g@example.test', 'c', NULL), (2, 1, 'Ania', 'ania@inna.test', 'c', 1), (3, 1, NULL, NULL, 'c', NULL);`,
    );
    const r = await plan();
    // Number 2 has her number: not one of the two. Until 2db15ad the two were rows of hers that also
    // concern others (`shared`, one of them unsigned). Their own column of a person is empty, so they are
    // rows of nobody now: out of the plan, and asked about for the copy and the deletion alike.
    expect(shared(r, 'comments')).toBeUndefined();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'comments',
        columns: ['post_id'],
        rows: 2,
        nobody: { parent: 'posts', columns: ['user_id'] },
      }),
    );
  });

  it('a row with her own key is hers, whatever else is written in it', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE opinie (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), autor text, tresc text);
       INSERT INTO opinie VALUES (1, 1, 'ania_z_gdyni', 'x'), (2, 2, 'b', 'x');`,
    );
    const r = await plan();
    expect(r.decisions).toBeUndefined();
    expect(going(r, 'opinie')).toBe(1);
  });

  it('asks nobody whose the parts of an order are: goods, the address, a payment', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), uwagi text);
       CREATE TABLE items (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), name text, opis text, qty int);
       CREATE TABLE addresses (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), imie text, nazwisko text, telefon text);
       CREATE TABLE payments (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), method text, amount numeric);
       INSERT INTO orders VALUES (1, 1, 'x'), (2, 2, 'x'); INSERT INTO items VALUES (1, 1, 'kubek', 'o', 1), (2, 2, 'kubek', 'o', 1);
       INSERT INTO addresses VALUES (1, 1, 'Jan', 'Nowak', '600'); INSERT INTO payments VALUES (1, 1, 'karta', 20);`,
    );
    // Only whether a payment may go at all: it is a document of the books.
    const r = await run('tables: { payments: { erase: test } }\n');
    expect(r.uncovered ?? []).toEqual([]);
    for (const table of ['items', 'orders']) expect(await ids(table)).toEqual([2]);
    expect(await ids('addresses')).toEqual([]);
  });
});

describe('a column without a key and without a name that says "a person"', () => {
  const NOTES = `${USERS}
    CREATE TABLE uwagi_obslugi (id int PRIMARY KEY, dotyczy int, tresc text);
    INSERT INTO uwagi_obslugi VALUES (1, 1, 'Anna Nowak klnie'), (2, 3, 'x'), (3, 1, 'znow');`;
  const about = (r: DeleteResult, table = 'uwagi_obslugi') =>
    r.uncovered?.find((u) => u.table === table);

  it('her number in it keeps the request open, with the rows and the column', async () => {
    await sql(url, NOTES);
    const r = await run();
    expect(about(r)).toMatchObject({
      reason: 'looks_linked',
      columns: ['dotyczy'],
      rows: 2,
      guess: ['dotyczy'],
    });
    expect(await ids('uwagi_obslugi')).toEqual([1, 2, 3]);
  });

  it('somebody whose number is not there is not held up', async () => {
    await sql(url, NOTES);
    expect((await plan('', '2')).uncovered ?? []).toEqual([]);
  });

  it('one answer settles the column for good, or the rows of one request', async () => {
    await sql(url, NOTES);
    const never = "tables: { uwagi_obslugi: { notPerson: [{ column: dotyczy, reason: 'x' }] } }\n";
    expect((await plan(never)).uncovered ?? []).toEqual([]);
    const place = { table: 'uwagi_obslugi', column: 'dotyczy' };
    const judged = await run('', [{ ...place, answer: 'not_hers' }]);
    expect(judged.judged).toEqual([{ table: 'uwagi_obslugi', columns: ['dotyczy'], rows: 2 }]);
    await expect(
      plan("tables: { uwagi_obslugi: { notPerson: [{ column: dotycy, reason: 'x' }] } }\n"),
    ).rejects.toThrow(/uwagi_obslugi\.dotycy/);
  });

  it('"hers" deletes exactly these rows', async () => {
    await sql(url, NOTES);
    await run('', [{ table: 'uwagi_obslugi', column: 'dotyczy', answer: 'hers' }]);
    expect(await ids('uwagi_obslugi')).toEqual([2]);
  });

  it('counts, prices, flags, its own number and keys of other tables are no persons', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE magazyny (id int PRIMARY KEY, nazwa text);
       CREATE TABLE stany (id int PRIMARY KEY, magazyn_id int, ilosc int, cena int, vat_stawka int, kolejnosc int, status int, wersja int, rok int, parent_id int, sku text, warehouse int, payment_method int);
       INSERT INTO magazyny VALUES (1, 'm'); INSERT INTO stany VALUES (1, 1, 1, 1, 1, 1, 1, 1, 1, 1, '1', 1, 1);`,
    );
    expect((await plan()).uncovered ?? []).toEqual([]);
  });

  it('a column named after another table holds its keys; without that table it is a riddle', async () => {
    const VISITS = `${USERS} CREATE TABLE terminy (id int PRIMARY KEY, salon_id int, pierwszy_salon_id int); INSERT INTO terminy VALUES (5, 1, 1);`;
    await sql(url, VISITS);
    expect((await plan()).uncovered).toMatchObject([
      { table: 'terminy', columns: ['salon_id', 'pierwszy_salon_id'], rows: 1 },
    ]);
    await sql(url, 'CREATE TABLE salony (id int PRIMARY KEY, kolor text)');
    expect((await plan()).uncovered).toEqual([]);
  });

  it('rows of the plan are left out of the search, so nothing is read twice for them', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE zamowienia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), kontakt text);
       INSERT INTO zamowienia VALUES (10, 1, 'anna@example.test'), (20, 2, 'bartek@example.test');`,
    );
    const { config } = parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n',
      CONNECTOR_YAML,
    );
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      // The limit of time works with a savepoint.
      await client.query('BEGIN');
      const catalog = applyConfig(await introspect(client, 'public'), config);
      const ids = await RowIds.read(client, catalog);
      const r = await client.query<{ k: string }>(
        `SELECT ${ids.id('zamowienia')} AS k FROM zamowienia WHERE user_id = 1`,
      );
      const email = {
        column: 'email',
        category: 'contact',
        rule: 'email',
        source: 'rules' as const,
      };
      const byTable = new Map([['users', [{ table: 'users', ...email }]]]);
      const search = async (own: ReadonlyMap<string, ReadonlySet<string>>): Promise<unknown[]> =>
        (await guessedColumns(client, catalog, config, ids, own, '1', byTable)).found;
      expect(await search(new Map([['zamowienia', new Set(r.rows.map((x) => x.k))]]))).toEqual([]);
      // the control: without the plan the same row is found
      expect(await search(new Map())).toEqual([
        { table: 'zamowienia', numbers: [], values: ['kontakt'] },
      ]);
    } finally {
      await client.end();
    }
  });

  it('the number of a row itself is no person, also where no primary key is declared', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE ustawienia (id int, klucz text); INSERT INTO ustawienia VALUES (1, 'x'), (2, 'y');`,
    );
    expect((await plan()).uncovered ?? []).toEqual([]);
  });

  it('a long value needs no name: an e-mail, a uuid, a number as text', async () => {
    const u = '11111111-1111-4111-8111-111111111111';
    await sql(
      url,
      `CREATE TABLE users (id uuid PRIMARY KEY, email text); INSERT INTO users VALUES ('${u}', 'anna@example.test');
       CREATE TABLE zdarzenia (id int PRIMARY KEY, ref uuid); INSERT INTO zdarzenia VALUES (1, '${u}');
       CREATE TABLE kolejka (id int PRIMARY KEY, ref text); INSERT INTO kolejka VALUES (1, '${u}');
       CREATE TABLE wpisy (id int PRIMARY KEY, kolumna text); INSERT INTO wpisy VALUES (1, 'Anna@example.test');
       CREATE TABLE ustawienia (klucz text PRIMARY KEY, wartosc text); INSERT INTO ustawienia VALUES ('a', 'b');`,
    );
    const r = await plan('', u);
    expect(r.uncovered?.map((x) => [x.table, x.columns, x.rows])).toEqual([
      ['kolejka', ['ref'], 1],
      ['wpisy', ['kolumna'], 1],
      ['zdarzenia', ['ref'], 1],
    ]);
  });

  it('digits in a text column count as a number, words do not', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE a (id int PRIMARY KEY, dotyczy text); INSERT INTO a VALUES (1, '1'), (2, '3');
       CREATE TABLE b (id int PRIMARY KEY, dotyczy text); INSERT INTO b VALUES (1, '1'), (2, 'zwrot');`,
    );
    expect((await plan()).uncovered?.map((u) => u.table)).toEqual(['a']);
  });

  it('also in a table of the plan, in the rows of somebody else', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), wystawil int);
       INSERT INTO orders VALUES (1, 1, 1), (2, 2, 1), (3, 2, 3);`,
    );
    const r = await run();
    expect(about(r, 'orders')).toMatchObject({
      columns: ['wystawil'],
      rows: 1,
      guess: ['wystawil'],
    });
    expect(await ids('orders')).toEqual([2, 3]);
  });
});

it('the number of a thing is no number of hers, also where its table has no key of one column', async () => {
  // `magazyn_id` = 1 and the person is number 1. Nothing can be joined, but the name says what it is.
  await sql(
    url,
    `CREATE TABLE ludzie_x (id int PRIMARY KEY, email text); INSERT INTO ludzie_x VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
     CREATE TABLE magazyny (kod text, nr int, PRIMARY KEY (kod, nr)); INSERT INTO magazyny VALUES ('a', 1);
     CREATE TABLE ruchy (id int PRIMARY KEY, magazyn_id int, zmiana_id int); INSERT INTO ruchy VALUES (10, 1, 1);`,
  );
  const r = await new PostgresConnector({
    config: parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: ludzie_x, key: id }\n',
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...loadEngineContext(CONNECTOR_YAML).pii, datamap: undefined },
  }).delete('1', 'delete', { dryRun: true });
  const asked = (r.uncovered ?? [])
    .filter((u) => u.table === 'ruchy')
    .flatMap((u) => u.columns ?? []);
  expect(asked).toEqual(['zmiana_id']);
});

/**
 * 344 of 1,000 generated shops ended every deletion and every copy with 42P18 on 0a9ec10: the statement
 * about a second number of hers passed her key as $1 and, in a table without any other column of a
 * person, did not use it.
 */
describe('a second number of hers beside a table with one column that may hold it', () => {
  const SHOP = `CREATE TABLE users (id int PRIMARY KEY, email text, nr_klienta int);
    INSERT INTO users VALUES (1, 'ola@sklep.test', 5), (2, 'jan@sklep.test', 6);
    CREATE TABLE wnioski_txt (id int PRIMARY KEY, nr_klienta_txt text);`;
  it.each(['', `INSERT INTO wnioski_txt VALUES (1, '5'), (2, '6');`])(
    'the search runs, and her rows there are a question (%s)',
    async (rows) => {
      await sql(url, SHOP + rows);
      const planned = await engine().delete('1', 'delete', { dryRun: true });
      expect(planned.subjectFound).toBe(true);
      const open = (planned.uncovered ?? []).filter((u) => u.table === 'wnioski_txt');
      if (rows === '') expect(open.filter((u) => (u.rows ?? 0) > 0)).toEqual([]);
      else
        expect(open).toContainEqual(
          expect.objectContaining({ rows: 1, side: { from: ['nr_klienta'] } }),
        );
      await expect(engine().export('1', { dryRun: true })).resolves.toBeDefined();
      expect(await sql(url, 'SELECT id FROM wnioski_txt ORDER BY id')).toHaveLength(rows ? 2 : 0);
    },
  );
});
