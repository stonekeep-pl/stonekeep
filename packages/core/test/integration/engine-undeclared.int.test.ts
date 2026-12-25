/**
 * Rows that hang on rows of hers through a column nobody declared as a key (order items without one).
 * They may stay, but never without a word: the run names table, column and count, and the request stays
 * open until somebody says once what they are. A number that only happens to match is not enough: the
 * name of the column has to point to the table.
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
  type DeleteMode,
  type DeleteResult,
  type UncoveredTable,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, emptied, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-undeclared-'));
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
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const run = (yaml = '', dryRun = false, mode: DeleteMode = 'delete'): Promise<DeleteResult> =>
  engine(yaml).delete('1', mode, { dryRun });
const hanging = (r: { uncovered?: UncoveredTable[] }): UncoveredTable[] =>
  (r.uncovered ?? []).filter((u) => u.reason === 'undeclared_link');
const ids = async (table: string): Promise<number[]> =>
  (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

const K = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), stan text);
  INSERT INTO zamowienia VALUES (10, 1, 'x'), (11, 1, 'x'), (20, 2, 'x');`;
const ITEMS = `${K} CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int, ile int);
  INSERT INTO pozycje VALUES (1, 10, 1), (2, 11, 1), (3, 20, 1), (4, NULL, 10);`;
const NAMED = {
  table: 'pozycje',
  reason: 'undeclared_link',
  columns: ['zamowienie_id'],
  rows: 2,
  parent: 'zamowienia',
  match: 'id',
};
const LINK =
  'tables: { pozycje: { foreignKeys: [{ column: zamowienie_id, references: zamowienia.id }] } }\n';
const KEEP =
  "tables: { pozycje: { keepRows: [{ column: zamowienie_id, reason: 'statystyka' }] } }\n";

describe('deletion', () => {
  it('names table, column and count, deletes none of them and keeps the request open', async () => {
    await sql(url, ITEMS);
    expect(hanging(await run('', true))).toEqual([NAMED]);
    const r = await run();
    expect(hanging(r)).toEqual([NAMED]);
    expect(await ids('pozycje')).toEqual([1, 2, 3, 4]);
    expect(await ids('zamowienia')).toEqual([20]);
  });

  it('the answer "with them" is a key in the config: exactly these rows go', async () => {
    await sql(url, ITEMS);
    const r = await run(LINK);
    expect(hanging(r)).toEqual([]);
    expect(await ids('pozycje')).toEqual([3, 4]);
  });

  it('the answer "keep" settles the column, and the result still names the rows', async () => {
    await sql(url, ITEMS);
    const r = await run(KEEP);
    expect(r.uncovered ?? []).toEqual([]);
    expect(r.judged).toEqual([
      { table: 'pozycje', columns: ['zamowienie_id'], rows: 2, through: 'zamowienia' },
    ]);
    expect(await ids('pozycje')).toEqual([1, 2, 3, 4]);
    await expect(
      run("tables: { pozycje: { keepRows: [{ column: zamowienia_id, reason: 'x' }] } }\n"),
    ).rejects.toThrow(/pozycje\.zamowienia_id/);
  });

  it('a row of hers that goes by its own key is not named a second time', async () => {
    await sql(
      url,
      `${K} CREATE TABLE uwagi (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), zamowienie_id int);
       INSERT INTO uwagi VALUES (1, 1, 10), (2, 1, 11);`,
    );
    const r = await run();
    expect(hanging(r)).toEqual([]);
    expect(await ids('uwagi')).toEqual([]);
  });

  it('nothing is said when no row hangs on hers', async () => {
    await sql(url, `${ITEMS} DELETE FROM pozycje WHERE zamowienie_id IN (10, 11);`);
    const r = await run();
    expect(hanging(r)).toEqual([]);
    expect(r.judged).toBeUndefined();
  });

  it('rows below such rows are found once their key is known', async () => {
    await sql(
      url,
      `${ITEMS} CREATE TABLE zwroty (id int PRIMARY KEY, pozycja_id int, powod text); INSERT INTO zwroty VALUES (1, 1, 'x'), (2, 3, 'x');`,
    );
    expect(hanging(await run(LINK, true))).toEqual([
      expect.objectContaining({ table: 'zwroty', columns: ['pozycja_id'], rows: 1 }),
    ]);
  });

  it('rows of somebody else that hang on hers are named as well', async () => {
    await sql(
      url,
      `${K} CREATE TABLE uwagi (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), zamowienie_id int, opis text); INSERT INTO uwagi VALUES (1, 2, 10, 'k2 do k1');`,
    );
    const yaml = 'tables: { zamowienia: { sharedRows: { action: delete, reason: x } } }\n';
    expect(hanging(await run(yaml))).toEqual([
      expect.objectContaining({ table: 'uwagi', columns: ['zamowienie_id'], rows: 1 }),
    ]);
    expect(await ids('uwagi')).toEqual([1]);
  });

  it('clearing her rows in place names them too', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text); INSERT INTO klienci VALUES (1, 'k1', 'a@example.test');
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), adres text); INSERT INTO zamowienia VALUES (10, 1, 'Polna 1');
       CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int, dedykacja text); INSERT INTO pozycje VALUES (1, 10, 'dla Anny');`,
    );
    expect(hanging(await run('', true, 'anonymize'))).toEqual([{ ...NAMED, rows: 1 }]);
  });
});

describe('only a name that points to the table counts', () => {
  const found = async (ddl: string): Promise<unknown[]> => {
    await sql(url, ddl);
    return hanging(await run('', true)).map((u) => [
      u.table,
      u.columns?.[0],
      u.parent,
      u.match,
      u.rows,
    ]);
  };

  it.each([
    [
      'another order of the words',
      'id_zamowienia int',
      'x',
      ['x', 'id_zamowienia', 'zamowienia', 'id', 1],
    ],
    ['a number as text', 'zamowienie_id text', 'x', ['x', 'zamowienie_id', 'zamowienia', 'id', 1]],
    [
      'a word in front',
      'pierwotne_zamowienie_id int',
      'x',
      ['x', 'pierwotne_zamowienie_id', 'zamowienia', 'id', 1],
    ],
  ])('%s: %s', async (_name, column, table, expected) => {
    expect(
      await found(
        `${K} CREATE TABLE ${table} (id int PRIMARY KEY, ${column}); INSERT INTO ${table} VALUES (1, 10);`,
      ),
    ).toEqual([expected]);
  });

  it('English names, and a prefix all tables have', async () => {
    expect(
      await found(
        `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1');
         CREATE TABLE wp_posts (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO wp_posts VALUES (5, 1);
         CREATE TABLE wp_postmeta (meta_id int PRIMARY KEY, post_id int, meta_key text); INSERT INTO wp_postmeta VALUES (1, 5, 'x'), (2, 6, 'x');`,
      ),
    ).toEqual([['wp_postmeta', 'post_id', 'wp_posts', 'id', 1]]);
  });

  it('order_id leads to the orders among the posts of WordPress, not to a page of hers', async () => {
    expect(
      await found(
        `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1');
         CREATE TABLE wp_posts (id int PRIMARY KEY, post_type text, klient_id int REFERENCES klienci (id)); INSERT INTO wp_posts VALUES (5, 'shop_order', 1), (6, 'page', 1);
         CREATE TABLE wp_woocommerce_order_items (order_item_id int PRIMARY KEY, order_id int, nazwa text); INSERT INTO wp_woocommerce_order_items VALUES (1, 5, 'kubek'), (2, 6, 'x');
         CREATE TABLE wp_options (option_id int PRIMARY KEY, nazwa text); CREATE TABLE wp_terms (term_id int PRIMARY KEY, nazwa text);`,
      ),
    ).toEqual([['wp_woocommerce_order_items', 'order_id', 'wp_posts', 'id', 1]]);
  });

  it('a number people write is compared with the number, not with the id', async () => {
    expect(
      await found(
        `${K} ALTER TABLE zamowienia ADD COLUMN numer text UNIQUE; UPDATE zamowienia SET numer = 'Z/' || id;
         CREATE TABLE paczki (id int PRIMARY KEY, zamowienie_nr text); INSERT INTO paczki VALUES (1, 'Z/10'), (2, 'Z/20');`,
      ),
    ).toEqual([['paczki', 'zamowienie_nr', 'zamowienia', 'numer', 1]]);
  });

  it('a sku leads to the table only where it is unique', async () => {
    // MySQL and MariaDB index a text only with a length.
    const sku = process.env.STONEKEEP_TEST_ENGINE === undefined ? 'text' : 'varchar(50)';
    const goods = (unique: string): string =>
      `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1');
       CREATE TABLE projekty (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), sku ${sku} ${unique}); INSERT INTO projekty VALUES (1, 1, 'P-77');
       CREATE TABLE wydruki (id int PRIMARY KEY, sku ${sku}); INSERT INTO wydruki VALUES (1, 'P-77');`;
    await emptied(url);
    expect(await found(goods('UNIQUE'))).toEqual([['wydruki', 'sku', 'projekty', 'sku', 1]]);
    await emptied(url);
    expect(await found(goods(''))).toEqual([]);
    await emptied(url);
    expect(await found(`${goods('')} CREATE INDEX ON projekty (sku);`)).toEqual([]);
  });

  it('equal numbers under other names say nothing', async () => {
    expect(
      await found(
        `${K} CREATE TABLE produkty (id int PRIMARY KEY, nazwa text); INSERT INTO produkty VALUES (10, 'kubek');
         CREATE TABLE stany (id int PRIMARY KEY, produkt_id int, ilosc int, polka int, zamowienia_dziennie int, regal_id int);
         INSERT INTO stany VALUES (10, 10, 10, 10, 10, 10);`,
      ),
    ).toEqual([]);
  });
});

describe('the copy', () => {
  const copy = async (yaml = '') => {
    const file = join(dir, 'copy.zip');
    const r = await engine(yaml).export('1', { outFile: file });
    const zip = unzipSync(readFileSync(file));
    return {
      r,
      tables: Object.keys(zip).filter((n) => n.endsWith('.json') && n.startsWith('data/')),
      items: strFromU8(zip['data/pozycje.json'] ?? new Uint8Array()),
    };
  };

  it('is not complete until somebody says whose these rows are', async () => {
    await sql(url, ITEMS);
    const open = await copy();
    expect(hanging(open.r)).toEqual([NAMED]);
    expect(open.r.complete).toBe(false);
    expect(open.tables).not.toContain('data/pozycje.json');

    const hers = await copy(LINK);
    expect(hers.r.complete).toBe(true);
    expect((JSON.parse(hers.items) as { rows: { id: number }[] }).rows.map((x) => x.id)).toEqual([
      1, 2,
    ]);

    const not = await copy(KEEP);
    expect(not.r.complete).toBe(true);
    expect(not.r.judged).toEqual([
      { table: 'pozycje', columns: ['zamowienie_id'], rows: 2, through: 'zamowienia' },
    ]);
  });
});
