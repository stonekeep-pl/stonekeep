/**
 * Her phone in the note of an order says nothing about whose order it is. A row that a key gives to
 * somebody else, also over other tables, is never deleted or copied as hers, whatever was answered.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type UncoveredTable,
} from '../../src/engine/index.js';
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
const remove = (places: Places = [], yaml = '', dryRun = false) =>
  engine(yaml).delete('1', 'delete', { dryRun, places });
const open = (r: { uncovered?: UncoveredTable[] }, table: string): UncoveredTable[] =>
  (r.uncovered ?? []).filter((u) => u.table === table && u.settled !== true);
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((x) => x.id);

const K = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
  INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001'), (2, 'jan@sklep.pl', '+48 600 100 002');`;
const NOTE = 'oddzwonić do pani z numerem +48 600 100 001';

describe('a row that a key gives to somebody else', () => {
  it.each([
    ['a declared key', 'klient_id int REFERENCES klienci (id)'],
    ['a key nobody declared', 'klient_id int'],
    ['a key that only says who did it', 'dodal_id int REFERENCES klienci (id)'],
  ])('%s: stays with every answer, and only "leave" settles it', async (_name, column) => {
    const ddl = `DROP TABLE IF EXISTS zamowienia, klienci; ${K} CREATE TABLE zamowienia (id int PRIMARY KEY, ${column}, notatka text);
      INSERT INTO zamowienia VALUES (20, 2, '${NOTE}'), (30, NULL, '${NOTE}'), (40, 2, 'x');`;
    await sql(url, ddl);
    const r = await remove([], '', true);
    expect(open(r, 'zamowienia')).toMatchObject([
      { theirs: true, columns: ['notatka'], rows: 1 },
      { columns: ['notatka'], rows: 1 },
    ]);
    expect(open(r, 'zamowienia')[1]?.theirs).toBeUndefined();
    for (const [answer, left] of [
      ['hers', [20, 40]],
      ['not_hers', [20, 30, 40]],
      ['leave', [20, 30, 40]],
    ] as const) {
      await sql(url, ddl);
      const places: Places = [{ table: 'zamowienia', column: 'notatka', answer }];
      const done = await remove(places);
      expect([answer, await ids('zamowienia')]).toEqual([answer, [...left]]);
      // What nobody settled is open: the rows of others after "hers", the row of nobody after "leave".
      expect([answer, open(done, 'zamowienia').map((u) => u.theirs === true)]).toEqual([
        answer,
        [answer !== 'leave'],
      ]);
    }
  });

  it('an item of his order, with and without a declared link', async () => {
    for (const link of ['REFERENCES zamowienia (id)', '']) {
      await sql(
        url,
        `DROP TABLE IF EXISTS pozycje, zamowienia, klienci; ${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO zamowienia VALUES (20, 2);
         CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int ${link}, opis text); INSERT INTO pozycje VALUES (1, 20, '${NOTE}'), (2, NULL, '${NOTE}');`,
      );
      const r = await remove([{ table: 'pozycje', column: 'opis', answer: 'hers' }]);
      expect([link, await ids('pozycje')]).toEqual([link, [1]]);
      expect([link, open(r, 'pozycje')]).toMatchObject([link, [{ theirs: true, rows: 1 }]]);
    }
  });

  it('her comment under his post is hers after a yes, unless he is in it or answered it', async () => {
    await sql(
      url,
      `${K} CREATE TABLE posty (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO posty VALUES (1, 2);
       CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int, adresat_id int REFERENCES klienci (id), post_id int REFERENCES posty (id), nad_id int REFERENCES komentarze (id), tresc text);
       INSERT INTO komentarze VALUES (1, 1, NULL, 1, NULL, '${NOTE}'), (2, 1, 2, 1, NULL, 'x'), (3, 1, NULL, 1, NULL, 'x'), (4, 2, NULL, 1, 3, 'x');`,
    );
    const r = await remove([{ table: 'komentarze', column: 'klient_id', answer: 'hers' }]);
    expect(await ids('komentarze')).toEqual([2, 3, 4]);
    // Comment 2 names him. Comment 3 has her clear key and is no row of his because he answered it: it is
    // held by his answer below it, and named as such.
    expect(open(r, 'komentarze')).toHaveLength(2);
    expect(open(r, 'komentarze')).toContainEqual(
      expect.objectContaining({ theirs: true, rows: 1 }),
    );
    expect(open(r, 'komentarze')).toContainEqual(
      expect.objectContaining({ reason: 'looks_linked', columns: ['klient_id'], rows: 1 }),
    );
  });

  it('a row that his order points at', async () => {
    await sql(
      url,
      `${K} CREATE TABLE adresy (id int PRIMARY KEY, uwagi text); INSERT INTO adresy VALUES (1, '${NOTE}'), (2, '${NOTE}');
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), adres_id int REFERENCES adresy (id) ON DELETE CASCADE); INSERT INTO zamowienia VALUES (20, 2, 1);`,
    );
    const r = await remove([{ table: 'adresy', column: 'uwagi', answer: 'hers' }]);
    expect(await ids('adresy')).toEqual([1]);
    expect(await ids('zamowienia')).toEqual([20]);
    expect(open(r, 'adresy')).toMatchObject([{ theirs: true, rows: 1 }]);
  });

  it.each(['', 'ON DELETE CASCADE', 'ON DELETE SET NULL'])(
    'a yes takes what hangs below with it, also where the database would refuse (%s)',
    async (rule) => {
      await sql(
        url,
        `${K} CREATE TABLE adresy (id int PRIMARY KEY, uwagi text); INSERT INTO adresy VALUES (1, '${NOTE}'), (2, '${NOTE}'), (3, 'x');
         CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), adres_id int REFERENCES adresy (id) ${rule}, notatka text); INSERT INTO zamowienia VALUES (10, 1, 1, 'x'), (30, NULL, 2, '${NOTE}'), (40, 2, 3, 'x');
         CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ${rule}, opis text); INSERT INTO pozycje VALUES (1, 30, 'x'), (2, 40, 'x');`,
      );
      await remove([
        { table: 'adresy', column: 'uwagi', answer: 'hers' },
        { table: 'zamowienia', column: 'notatka', answer: 'hers' },
      ]);
      expect([await ids('adresy'), await ids('zamowienia'), await ids('pozycje')]).toEqual([
        [3],
        [40],
        [2],
      ]);
    },
  );

  it('a kept record below holds the whole place, and it stays open', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, notatka text); INSERT INTO zamowienia VALUES (30, '${NOTE}');
       CREATE TABLE faktury (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id)); INSERT INTO faktury VALUES (1, 30);`,
    );
    const r = await remove(
      [{ table: 'zamowienia', column: 'notatka', answer: 'hers' }],
      "tables: { faktury: { retain: { reason: 'x' } } }\n",
    );
    expect(await ids('zamowienia')).toEqual([30]);
    expect(open(r, 'zamowienia')).toMatchObject([{ columns: ['notatka'], rows: 1 }]);
  });

  it('a decision about rows of several people says nothing about rows that are not hers', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), notatka text); INSERT INTO zamowienia VALUES (20, 2, '${NOTE}');`,
    );
    await remove(
      [{ table: 'zamowienia', column: 'notatka', answer: 'hers' }],
      "tables: { zamowienia: { sharedRows: { action: delete, reason: 'x' } } }\n",
    );
    expect(await ids('zamowienia')).toEqual([20]);
  });

  it('her own order stays hers, and her address in her own rows is no question', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), notatka text); INSERT INTO zamowienia VALUES (10, 1, '${NOTE}'), (20, 2, 'x');
       CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id), nazwa text); INSERT INTO pozycje VALUES (1, 10, '${NOTE}');`,
    );
    const r = await remove();
    expect(r.uncovered ?? []).toEqual([]);
    expect(await ids('zamowienia')).toEqual([20]);
    expect(await ids('pozycje')).toEqual([]);
  });

  it('an address that an order of both people uses stays, also when that order may go', async () => {
    await sql(
      url,
      `${K} CREATE TABLE adresy (id int PRIMARY KEY, uwagi text); INSERT INTO adresy VALUES (1, '${NOTE}');
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), odbiorca_id int REFERENCES klienci (id), adres_id int REFERENCES adresy (id)); INSERT INTO zamowienia VALUES (10, 1, 2, 1);`,
    );
    const r = await remove(
      [{ table: 'adresy', column: 'uwagi', answer: 'hers' }],
      "tables: { zamowienia: { owner: [klient_id], sharedRows: { action: delete, reason: 'x' } } }\n",
    );
    expect(await ids('zamowienia')).toEqual([]);
    expect(await ids('adresy')).toEqual([1]);
    expect(open(r, 'adresy')).toMatchObject([{ theirs: true, rows: 1 }]);
  });

  it('a row that leads to her own account, without a declared link, is hers after a yes', async () => {
    await sql(
      url,
      `${K} CREATE TABLE konta (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO konta VALUES (7, 1), (8, 2);
       CREATE TABLE wpisy (id int PRIMARY KEY, konta_id int, tresc text); INSERT INTO wpisy VALUES (1, 7, '${NOTE}'), (2, 8, '${NOTE}');`,
    );
    const r = await remove([{ table: 'wpisy', column: 'tresc', answer: 'hers' }]);
    expect(await ids('wpisy')).toEqual([2]);
    expect(open(r, 'wpisy')).toContainEqual(expect.objectContaining({ theirs: true, rows: 1 }));
  });

  it('is not in her copy, and the copy says that it is not complete', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), notatka text); INSERT INTO zamowienia VALUES (20, 2, '${NOTE}');`,
    );
    const copy = (places: Places) => engine().export('1', { dryRun: true, places });
    const at = { table: 'zamowienia', column: 'notatka' };
    const hers = await copy([{ ...at, answer: 'hers' }]);
    expect(hers.complete).toBe(false);
    expect(hers.tables.find((t) => t.table === 'zamowienia')?.rows ?? 0).toBe(0);
    const left = await copy([{ ...at, answer: 'leave' }]);
    expect(left.complete).toBe(true);
    expect(left.judged).toEqual([
      { table: 'zamowienia', columns: ['notatka'], rows: 1, theirs: true },
    ]);
  });
});
