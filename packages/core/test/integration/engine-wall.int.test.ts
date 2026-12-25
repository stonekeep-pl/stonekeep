/**
 * A row that its own key gives to another customer is never pulled in by an answer about something else.
 * The cloud (105be2f, rule d4195b7, "hers" to everything): 212 rows of customer 2 deleted, 218 orders
 * changed and 18 rows copied, always over a link the program infers or a list she added an entry to.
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
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-wall-'));
let harness: PgHarness;
let url: string;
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

type Places = NonNullable<DeleteOptions['places']>;
const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const remove = (places: Places = [], yaml = ''): Promise<DeleteResult | Error> =>
  engine(yaml)
    .delete('1', 'delete', { dryRun: false, places })
    .catch((error: unknown) => error as Error);
/** The rows of the copy, as the file holds them. */
const copied = async (places: Places = [], yaml = ''): Promise<string> => {
  const file = join(dir, `k${Date.now()}.zip`);
  await engine(yaml)
    .export('1', { outFile: file, places })
    .catch(() => undefined);
  try {
    return Object.entries(unzipSync(readFileSync(file)))
      .filter(([name]) => name.startsWith('data/'))
      .map(([, f]) => strFromU8(f))
      .join('\n');
  } catch {
    return '';
  }
};
const all = async (table: string): Promise<string> =>
  JSON.stringify(await sql(url, `SELECT * FROM ${table} ORDER BY id`));

/** Seed 7000180 of the cloud, as it was found. */
const SEED_7000180 = `CREATE TABLE klienci (id int PRIMARY KEY, email text, kraj_id int); INSERT INTO klienci VALUES (1,'ola@sklep.pl',2),(2,'jan@sklep.pl',2);
  CREATE TABLE kategorie (id int PRIMARY KEY, name text, utworzyl_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,2,1);`;

describe('seed 7000180', () => {
  it('her pointer to a list is no number of hers: order 10 of customer 2 is not asked about', async () => {
    await sql(url, SEED_7000180);
    // Asked after "Dodaj je do kopii" about her category.
    const yaml =
      "tables: { kategorie: { copyRows: [{ column: utworzyl_id, action: keep, reason: 'x' }] } }\n";
    const plan = await engine(yaml).export('1', { dryRun: true });
    expect(
      (plan.uncovered ?? []).filter((u) => u.table === 'zamowienia' && u.reason === 'looks_linked'),
    ).toEqual([]);
  });

  it('order 10 of customer 2 is not in her copy, whatever was answered about her category', async () => {
    await sql(url, SEED_7000180);
    for (const places of [
      [],
      [{ table: 'zamowienia', column: 'klient_id', answer: 'not_hers' }],
      [{ table: 'zamowienia', column: 'klient_id', answer: 'leave' }],
    ] satisfies Places[])
      for (const yaml of [
        '',
        "tables: { kategorie: { copyRows: [{ column: utworzyl_id, action: keep, reason: 'x' }] } }\n",
        'tables: { kategorie: { owner: [utworzyl_id] } }\n',
      ]) {
        const text = await copied(places, yaml);
        expect([yaml, JSON.stringify(places), /"id": ?10\b/.test(text)]).toEqual([
          yaml,
          JSON.stringify(places),
          false,
        ]);
      }
  });
});

/**
 * Languages she added; orders of hers and of two others use them. The customer of an order is a column
 * without a key, and her own row points at country 2: a number customer 2 has too.
 */
const LANGUAGES = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text, kraj_id int);
  INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001', 2), (2, 'jan@sklep.pl', NULL, 2), (3, 'iga@sklep.pl', NULL, 3);
  CREATE TABLE jezyki (id int PRIMARY KEY, name text, autor_id int); INSERT INTO jezyki VALUES (5, 'pl', 1), (6, 'en', 1);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, jezyk_id int REFERENCES jezyki (id), uwagi text);
  INSERT INTO zamowienia VALUES (10, 1, 5, 'x'), (15, 2, 5, 'x'), (30, 3, 6, 'x');
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), opis text);
  INSERT INTO pozycje VALUES (1, 10, 'x'), (2, 15, 'x'), (3, 30, 'x');`;
const HERS_TO_EVERYTHING: Places = [
  { table: 'jezyki', column: 'autor_id', answer: 'hers' },
  { table: 'zamowienia', column: 'jezyk_id', answer: 'hers' },
];
/** What the terminal writes after "they go with it" about the customer column nobody declared. */
const LINKED =
  'tables: { zamowienia: { foreignKeys: [{ column: klient_id, references: klienci.id }] } }\n';

describe('seed 9100031: rows below a list she added an entry to', () => {
  it('rows of other customers are never in her copy, whatever was answered', async () => {
    await sql(url, LANGUAGES);
    for (const yaml of ['', LINKED]) {
      const text = await copied(HERS_TO_EVERYTHING, yaml);
      expect([
        yaml,
        /"klient_id": ?[23]\b/.test(text),
        /"zamowienie_id": ?(?:15|30)\b/.test(text),
      ]).toEqual([yaml, false, false]);
    }
  });

  it('nor deleted or changed by a deletion, whatever was answered', async () => {
    for (const yaml of ['', LINKED]) {
      await sql(url, `DROP SCHEMA public CASCADE; CREATE SCHEMA public; ${LANGUAGES}`);
      const [orders, items] = [await all('zamowienia'), await all('pozycje')];
      await remove(HERS_TO_EVERYTHING, yaml);
      const others = (text: string): unknown =>
        (JSON.parse(text) as { id: number; klient_id?: number; zamowienie_id?: number }[]).filter(
          (r) => r.klient_id !== 1 && r.zamowienie_id !== 10 && r.id !== 10,
        );
      expect([yaml, others(await all('zamowienia')), others(await all('pozycje'))]).toEqual([
        yaml,
        others(orders),
        others(items),
      ]);
    }
  });
});

describe('evidence of people in the table outweighs every word in its name', () => {
  /** Random-shops "lists, part 1", seed 20271260, and the shapes of the cloud after it. */
  const SHARED = (table: string, columns: string, values: string): string =>
    `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1,'Ola'),(2,'Jan');
     CREATE TABLE ${table} (id int PRIMARY KEY, ${columns}); INSERT INTO ${table} VALUES (1, ${values});
     CREATE TABLE rzecz (id int UNIQUE, opis text, klient_id int REFERENCES klienci (id), x_id int REFERENCES ${table} (id)); INSERT INTO rzecz VALUES (3,'x',1,1),(4,'y',1,NULL);`;
  it.each([
    ['zespol', 'name text, birth_date date', "'Ewa', '1980-01-01'"],
    ['sklep', 'name text, pesel text', "'Ewa', '80010112345'"],
    ['waluty', 'imie text, nazwisko text', "'Ewa', 'Lis'"],
    ['workspace', 'email text', "'ewa@example.test'"],
    ['kontakty_x', 'email text, telefon text', "'ewa@example.test', '600100200'"],
    ['region', 'telefon text', "'600100200'"],
  ])(
    '%s (id, %s): her row shared with that person stays and is asked about',
    async (table, columns, values) => {
      await sql(url, SHARED(table, columns, values));
      // Without that evidence nothing was asked and both rows went.
      const copy = await engine().export('1', { dryRun: true });
      expect([table, copy.decisions?.map((d) => d.table)]).toEqual([table, ['rzecz']]);
      // What Enter writes for her shared rows.
      await remove([], "tables: { rzecz: { sharedRows: { action: keep, reason: 'x' } } }\n");
      const rows = (await sql(url, 'SELECT id FROM rzecz ORDER BY id')).map((r) => r.id);
      expect([table, rows]).toEqual([table, [3]]);
    },
  );
});
