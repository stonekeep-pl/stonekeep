/**
 * The copy for one person (art. 15): a copy with gaps says so, and what to do with rows of hers that
 * also name somebody else is asked once for each column. No answer, no file.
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
  withDecisions,
  type DeleteOptions,
  type ExportManifest,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-copy-'));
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

const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const dry = (yaml = '') => engine(yaml).export('1', { dryRun: true });
let n = 0;
const copy = async (yaml = '', places: NonNullable<DeleteOptions['places']> = []) => {
  const file = join(dir, `copy-${++n}.zip`);
  const r = await engine(yaml).export('1', { outFile: file, places });
  const zip = unzipSync(readFileSync(file));
  const manifest = JSON.parse(
    strFromU8(zip['manifest.json'] ?? new Uint8Array()),
  ) as ExportManifest;
  const text = Object.entries(zip)
    .filter(([name]) => name.startsWith('data/'))
    .map(([, f]) => strFromU8(f))
    .join('\n');
  return { r, text, manifest };
};
const rowsOf = (column: string, action: 'keep' | 'leave_out'): string =>
  `copyRows: [{ column: ${column}, action: ${action}, reason: x }]`;

const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'anna@example.test'), (2, 'bartek@example.test');`;
const ORDERS = `${USERS}
  CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), polecony_id int REFERENCES users (id), opis text);
  CREATE TABLE items (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), opis text);
  INSERT INTO orders VALUES (1, 1, 2, 'hers, names bartek'), (2, 1, NULL, 'only hers'), (3, 2, NULL, 'of bartek');
  INSERT INTO items VALUES (1, 1, 'item one'), (2, 2, 'item two'), (3, 3, 'item of bartek');`;

describe('a column the scanner states with the record and does not ask about', () => {
  // `as: 'record'`: an amount, a count, a date. No field of the map, and no financial data.
  const email = {
    id: 'users.email',
    entity: 'users',
    field: 'email',
    category: 'contact',
    rule: 'email',
    confidence: 1,
    source: 'sql' as const,
    location: { file: 'schema.sql', line: 1 },
  };
  const SHOP = `CREATE TABLE users (id int PRIMARY KEY, email text, saldo numeric, punkty int);
    INSERT INTO users VALUES (1, 'anna@example.test', 1234.56, 777), (2, 'bartek@example.test', 98.76, 5);
    CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), kwota numeric, sztuk int, kiedy date);
    INSERT INTO orders VALUES (1, 1, 4321.09, 33, '2026-02-03'), (2, 2, 11.22, 1, '2026-02-04');`;
  const mapped = (): PostgresConnector =>
    new PostgresConnector({
      config: parseConnectorConfig(
        'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n',
        CONNECTOR_YAML,
      ).config,
      url,
      pii: {
        ...pii,
        datamap: {
          version: 1,
          fields: [email],
          settled: { 'users.saldo': 'closed', 'orders.kwota': 'closed' },
        },
      },
    });

  it('is in the copy like the rest of her row, and only hers', async () => {
    await sql(url, SHOP);
    const file = join(dir, `copy-${++n}.zip`);
    const r = await mapped().export('1', { outFile: file });
    expect(r.complete).toBe(true);
    const text = Object.entries(unzipSync(readFileSync(file)))
      .filter(([name]) => name.startsWith('data/'))
      .map(([, f]) => strFromU8(f))
      .join('\n');
    for (const hers of ['1234.56', '777', '4321.09', '33', '2026-02-03'])
      expect(text).toContain(hers);
    for (const his of ['98.76', '11.22', '2026-02-04']) expect(text).not.toContain(his);
  });

  it('goes with her row in a deletion, and the rows of others keep theirs', async () => {
    await sql(url, SHOP);
    await mapped().delete('1', 'delete', { dryRun: false });
    expect(await sql(url, 'SELECT id, saldo::text AS s, punkty FROM users')).toEqual([
      { id: 2, s: '98.76', punkty: 5 },
    ]);
    expect(await sql(url, 'SELECT id, kwota::text AS k, sztuk FROM orders')).toEqual([
      { id: 2, k: '11.22', sztuk: 1 },
    ]);
  });
});

describe('her rows that also name somebody else', () => {
  const orders = (action: 'keep' | 'leave_out'): string =>
    `tables: { orders: { ${rowsOf('polecony_id', action)} } }\n`;

  it('are a question with the column and the rows; without an answer there is no file', async () => {
    await sql(url, ORDERS);
    const r = await dry();
    expect(r.decisions).toEqual([
      {
        kind: 'copy',
        table: 'orders',
        column: 'polecony_id',
        rows: 1,
        why: 'names_other',
        below: [{ table: 'items', rows: 1 }],
      },
    ]);
    expect(r.complete).toBe(false);
    const file = join(dir, 'never.zip');
    await expect(engine().export('1', { outFile: file })).rejects.toEqual(
      expect.objectContaining({ reason: 'decision_needed' }),
    );
    expect(() => readFileSync(file)).toThrow();
  });

  it('"leave out": the row and what hangs below it; the manifest says so, the copy is settled', async () => {
    await sql(url, ORDERS);
    const { r, text, manifest } = await copy(orders('leave_out'));
    for (const out of ['names bartek', 'item one']) expect(text).not.toContain(out);
    for (const hers of ['only hers', 'item two']) expect(text).toContain(hers);
    const left = [
      { table: 'items', rows: 1, columns: [] },
      { table: 'orders', rows: 1, columns: ['polecony_id'] },
    ];
    expect(r).toMatchObject({ complete: true, leftOut: left });
    expect(manifest).toMatchObject({ complete: true, leftOut: left });
    expect(r).not.toHaveProperty('alsoOthers');
  });

  it('"keep": they are in the copy and the result still names them', async () => {
    await sql(url, ORDERS);
    const { r, text, manifest } = await copy(orders('keep'));
    for (const hers of ['names bartek', 'item one', 'only hers']) expect(text).toContain(hers);
    expect(text).not.toContain('of bartek');
    expect(r.complete).toBe(true);
    expect(r.alsoOthers?.map((a) => a.table)).toEqual(['items', 'orders']);
    expect(manifest).not.toHaveProperty('leftOut');
  });

  it('two columns are two questions, and one "leave out" is enough for a row', async () => {
    await sql(
      url,
      `${ORDERS} ALTER TABLE orders ADD COLUMN odbiorca_id int REFERENCES users (id); UPDATE orders SET odbiorca_id = 2 WHERE user_id = 1;`,
    );
    const both = await dry();
    expect(both.decisions?.map((d) => ('column' in d ? [d.column, d.rows] : []))).toEqual([
      ['odbiorca_id', 2],
      ['polecony_id', 1],
    ]);
    const half = await dry(`tables: { orders: { ${rowsOf('odbiorca_id', 'leave_out')} } }\n`);
    expect(half.decisions).toBeUndefined();
    expect(half.tables.find((t) => t.table === 'orders')?.rows).toBe(0);
  });

  it('a row of hers under an order of somebody else names a thing, not a person: only said', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id), opis text);
       CREATE TABLE returns (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), order_id int REFERENCES orders (id), opis text);
       INSERT INTO orders VALUES (1, 1, 'hers'), (2, 2, 'his'); INSERT INTO returns VALUES (1, 1, 1, 'r1'), (2, 1, 2, 'r2');`,
    );
    const r = await dry();
    expect(r).toMatchObject({
      complete: true,
      alsoOthers: [{ table: 'returns', rows: 1, columns: ['order_id'] }],
    });
    expect(r.decisions).toBeUndefined();
  });

  it('two parents, one of them somebody else’s: asked, not dropped without a word', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users (id), opis text);
       CREATE TABLE parcels (id int PRIMARY KEY, user_id int REFERENCES users (id), opis text);
       CREATE TABLE packed (id int PRIMARY KEY, order_id int REFERENCES orders (id), parcel_id int REFERENCES parcels (id), opis text);
       INSERT INTO orders VALUES (1, 1, 'o1'), (2, 2, 'o2'), (3, NULL, 'guest'); INSERT INTO parcels VALUES (1, 1, 'p1');
       INSERT INTO packed VALUES (1, 1, 1, 'both'), (2, 2, 1, 'his order'), (3, 3, 1, 'guest order');`,
    );
    expect((await dry()).decisions).toEqual([
      { kind: 'copy', table: 'packed', column: 'order_id', rows: 2, why: 'names_other' },
    ]);
  });

  it('a reply in her thread signed only with a text is the same question', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE watki (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), tytul text);
       CREATE TABLE odpowiedzi (id int PRIMARY KEY, watek_id int NOT NULL REFERENCES watki (id), autor text, tresc text);
       INSERT INTO watki VALUES (1, 1, 'w'); INSERT INTO odpowiedzi VALUES (1, 1, 'Bartek', 'odp Bartka'), (2, 1, 'anna@example.test', 'jej odp');`,
    );
    expect((await dry()).decisions).toEqual([
      { kind: 'copy', table: 'odpowiedzi', column: 'autor', rows: 1, why: 'names_other' },
    ]);
    const { text } = await copy(`tables: { odpowiedzi: { ${rowsOf('autor', 'leave_out')} } }\n`);
    expect(text).toContain('jej odp');
    expect(text).not.toContain('odp Bartka');
  });

  it('the empty column of the person below her row: kept only when somebody says so', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), opis text);
       CREATE TABLE parcels (id int PRIMARY KEY, user_id int REFERENCES users (id), order_id int NOT NULL REFERENCES orders (id), opis text);
       CREATE TABLE marks (id int PRIMARY KEY, parcel_id int NOT NULL REFERENCES parcels (id), opis text);
       INSERT INTO orders VALUES (1, 1, 'order'); INSERT INTO parcels VALUES (1, 1, 1, 'signed'), (2, NULL, 1, 'nobody'), (3, 2, 1, 'of bartek');
       INSERT INTO marks VALUES (1, 2, 'below nobody'), (2, 3, 'below bartek');`,
    );
    expect((await dry()).decisions).toEqual([
      {
        kind: 'copy',
        table: 'parcels',
        column: 'user_id',
        rows: 1,
        why: 'nobody',
        below: [{ table: 'marks', rows: 1 }],
      },
    ]);
    const parcels = (a: 'keep' | 'leave_out'): string =>
      `tables: { parcels: { ${rowsOf('user_id', a)} } }\n`;
    const kept = await copy(parcels('keep'));
    for (const t of ['nobody', 'below nobody']) expect(kept.text).toContain(t);
    expect(kept.text).not.toContain('bartek"');
    expect(kept.r.complete).toBe(true);
    const out = await copy(parcels('leave_out'));
    expect(out.text).not.toContain('nobody');
    expect(out.r.leftOut).toEqual([
      { table: 'marks', rows: 1, columns: [] },
      { table: 'parcels', rows: 1, columns: ['user_id'] },
    ]);
  });
});

describe('a copy that is not complete', () => {
  const MAIL = `${USERS} CREATE TABLE newsletter (id int PRIMARY KEY, email text, zgoda text);`;

  it('names the place in the result and in the manifest', async () => {
    await sql(url, `${MAIL} INSERT INTO newsletter VALUES (1, 'Anna@example.test', 'tak');`);
    const { r, text, manifest } = await copy();
    expect(r.complete).toBe(false);
    expect(text).not.toContain('Anna@example.test');
    expect(manifest.complete).toBe(false);
    expect(manifest.missing).toEqual([{ table: 'newsletter', rows: 1, columns: ['email'] }]);
  });

  it('an answer about the place settles it: the row goes in, or a person judged it', async () => {
    await sql(
      url,
      `${MAIL} INSERT INTO newsletter VALUES (1, 'Anna@example.test', 'tak'), (2, 'x@y.test', 'nie');`,
    );
    const place = { table: 'newsletter', column: 'email' };
    const hers = await copy('', [{ ...place, answer: 'hers' }]);
    expect(hers.r.complete).toBe(true);
    expect(hers.text).toContain('Anna@example.test');
    expect(hers.text).not.toContain('x@y.test');
    const not = await copy('', [{ ...place, answer: 'not_hers' }]);
    expect(not.r).toMatchObject({
      complete: true,
      judged: [{ table: 'newsletter', columns: ['email'], rows: 1 }],
    });
  });

  it('a place where she is not found does not count', async () => {
    await sql(url, `${MAIL} INSERT INTO newsletter VALUES (2, 'x@y.test', 'nie');`);
    const { r, manifest } = await copy();
    expect(r).toMatchObject({
      complete: true,
      notFound: [{ table: 'newsletter', columns: ['email'] }],
    });
    expect(manifest.complete).toBe(true);
    expect(manifest).not.toHaveProperty('missing');
  });

  it('her number in a column that does not say what it holds', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE uwagi (id int PRIMARY KEY, dotyczy int, tresc text); INSERT INTO uwagi VALUES (1, 1, 'o annie'), (2, 2, 'o bartku');`,
    );
    const { r } = await copy();
    expect(r.complete).toBe(false);
    expect(r.uncovered).toEqual([
      expect.objectContaining({
        table: 'uwagi',
        columns: ['dotyczy'],
        guess: ['dotyczy'],
        rows: 1,
      }),
    ]);
    const hers = await copy('', [{ table: 'uwagi', column: 'dotyczy', answer: 'hers' }]);
    expect(hers.text).toContain('o annie');
    expect(hers.text).not.toContain('o bartku');
  });

  it('rows of others do not make it incomplete: his comment under her post, an order she only packed', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE posts (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), opis text);
       CREATE TABLE comments (id int PRIMARY KEY, user_id int, post_id int NOT NULL REFERENCES posts (id), opis text);
       CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), packed_by int REFERENCES users (id), opis text);
       INSERT INTO posts VALUES (1, 1, 'post'); INSERT INTO comments VALUES (1, 2, 1, 'his comment'), (2, 1, 1, 'her comment');
       INSERT INTO orders VALUES (1, 2, 1, 'his order');`,
    );
    const { r, text } = await copy('tables: { orders: { owner: [user_id] } }\n');
    expect(r.complete).toBe(true);
    expect(text).toContain('her comment');
    for (const his of ['his comment', 'his order']) expect(text).not.toContain(his);
    // His comment (`user_id = 2`) is no row of hers that was left out: it is his, and not named as hers.
    expect(r.uncovered).toEqual([
      { table: 'orders', reason: 'shared_rows', rows: 1, settled: true },
    ]);
  });
});

it('an answer about a column replaces the earlier one, and columns that are not there are refused', async () => {
  const base = 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n';
  const said = (action: 'keep' | 'leave_out', column = 'polecony_id') => ({
    table: 'orders',
    copyRows: { column, action, reason: 'x' },
  });
  const twice = withDecisions(withDecisions(base, [said('keep'), said('keep', 'od_id')]), [
    said('leave_out'),
  ]);
  expect(parseConnectorConfig(twice).config.tables.orders?.copyRows).toEqual([
    { column: 'polecony_id', action: 'leave_out', reason: 'x' },
    { column: 'od_id', action: 'keep', reason: 'x' },
  ]);
  await sql(url, ORDERS);
  await expect(dry(`tables: { orders: { ${rowsOf('polecona_id', 'keep')} } }\n`)).rejects.toThrow(
    /orders\.polecona_id/,
  );
});

describe('the copy is judged by what is in it', () => {
  const SHOP = `CREATE TABLE users (id int PRIMARY KEY, email text); INSERT INTO users VALUES (1, 'a@example.test'), (2, 'b@example.test');
    CREATE TABLE posts (id int PRIMARY KEY, user_id int REFERENCES users (id), tekst text); INSERT INTO posts VALUES (1, 1, 'jej'), (2, 2, 'jego');
    CREATE TABLE comments (id int PRIMARY KEY, user_id int REFERENCES users (id), post_id int REFERENCES posts (id), tekst text);
    INSERT INTO comments VALUES (1, 1, 1, 'x'), (2, 1, 2, 'y');
    CREATE TABLE bez_klucza (user_id int REFERENCES users (id), tekst text); INSERT INTO bez_klucza VALUES (1, 'x');`;

  it('the manifest names the rows that point at other people', async () => {
    await sql(url, SHOP);
    const { r, manifest } = await copy();
    expect(r.alsoOthers).toEqual([{ table: 'comments', rows: 1, columns: ['post_id'] }]);
    expect(manifest.alsoOthers).toEqual(r.alsoOthers);
    await sql(url, 'DELETE FROM comments WHERE id = 2');
    expect((await copy()).manifest).not.toHaveProperty('alsoOthers');
  });

  it.each([
    ['a row more', "INSERT INTO comments VALUES (3, 1, 1, 'z')", 'comments'],
    [
      'another row instead',
      "UPDATE comments SET user_id = 2 WHERE id = 1; INSERT INTO comments VALUES (3, 1, 1, 'z')",
      'comments',
    ],
    [
      'a row that now points at somebody else',
      'UPDATE comments SET post_id = 2 WHERE id = 1',
      'comments',
    ],
    ['another row in a table without a key', "UPDATE bez_klucza SET tekst = 'inny'", 'bez_klucza'],
    [
      'a new place nobody looked at',
      "CREATE TABLE skargi (id int PRIMARY KEY, email text); INSERT INTO skargi VALUES (1, 'a@example.test')",
      'skargi',
    ],
  ])('%s after the plan was confirmed: no file', async (_name, change, table) => {
    await sql(url, SHOP);
    const e = engine();
    const confirmed = await e.export('1', { dryRun: true });
    expect(JSON.stringify(confirmed)).not.toMatch(/[0-9a-f]{32}/);
    await sql(url, change);
    const outFile = join(dir, `never-${++n}.zip`);
    await expect(e.export('1', { outFile, confirmed })).rejects.toMatchObject({
      reason: 'plan_changed',
      findings: [expect.objectContaining({ table })],
    });
    expect(() => readFileSync(outFile)).toThrow();
  });

  it('nothing changed, or only in rows of other people: the file is made', async () => {
    await sql(url, SHOP);
    const e = engine();
    const confirmed = await e.export('1', { dryRun: true });
    await sql(
      url,
      "INSERT INTO comments VALUES (9, 2, 2, 'jego'); UPDATE posts SET tekst = 'nowy' WHERE id = 1",
    );
    const r = await e.export('1', { outFile: join(dir, `copy-${++n}.zip`), confirmed });
    expect(r.file).toBeDefined();
    await expect(
      engine().export('1', { outFile: join(dir, 'never.zip'), confirmed }),
    ).rejects.toMatchObject({ code: 'CONFIG' });
  });
});

describe('rows in which she is only named', () => {
  const POSTS = `CREATE TABLE users (id int PRIMARY KEY, email text); INSERT INTO users VALUES (1, 'a@example.test'), (2, 'b@example.test');
    CREATE TABLE wpisy (id int PRIMARY KEY, opis text, autor_id int NOT NULL REFERENCES users (id)); INSERT INTO wpisy VALUES (1, 'jej', 1), (2, 'jego', 2);`;
  const named = { table: 'wpisy', reason: 'only_named', columns: ['autor_id'], rows: 1 };

  it('"not her rows" for a deletion leaves the copy open, and the manifest says where', async () => {
    await sql(url, POSTS);
    const { r, manifest } = await copy('tables: { wpisy: { owner: [] } }\n');
    expect(r.complete).toBe(false);
    expect(r.uncovered).toEqual([named]);
    expect(manifest).toMatchObject({
      complete: false,
      missing: [{ table: 'wpisy', rows: 1, columns: ['autor_id'] }],
    });
  });

  it('an explicit answer about the copy settles it, either way', async () => {
    await sql(url, POSTS);
    const not = await copy(`tables: { wpisy: { ${rowsOf('autor_id', 'leave_out')} } }\n`);
    expect(not.r.complete).toBe(true);
    expect(not.r.judged).toEqual([{ table: 'wpisy', columns: ['autor_id'], rows: 1 }]);
    expect(not.text).not.toContain('"jej"');
    const hers = await copy(`tables: { wpisy: { owner: [], ${rowsOf('autor_id', 'keep')} } }\n`);
    expect(hers.r.complete).toBe(true);
    expect(hers.text).toContain('"jej"');
    expect(hers.text).not.toContain('"jego"');
  });

  it('a row that names somebody else as well is his, and needs no answer', async () => {
    await sql(
      url,
      `${POSTS} DROP TABLE wpisy; CREATE TABLE zamowienia (id int PRIMARY KEY, user_id int REFERENCES users (id), pakowal_id int REFERENCES users (id)); INSERT INTO zamowienia VALUES (1, 2, 1), (2, NULL, 1);`,
    );
    const { r } = await copy('tables: { zamowienia: { owner: [user_id] } }\n');
    expect(r.uncovered).toEqual([
      { table: 'zamowienia', reason: 'only_named', columns: ['pakowal_id'], rows: 1 },
      { table: 'zamowienia', reason: 'shared_rows', rows: 1, settled: true },
    ]);
  });
});
