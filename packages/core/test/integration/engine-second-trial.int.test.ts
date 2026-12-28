/**
 * Fourteen firms and somebody in a hurry who believes what the program prints. No request was called closed
 * that was not, but rows of others lost a link, a place was forgotten and a table vanished from every report.
 */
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

const run = (
  mode: 'delete' | 'anonymize',
  options: DeleteOptions = { dryRun: true },
  more = '',
): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', mode, options);
const REAL: DeleteOptions = { dryRun: false };
const openAt = (r: DeleteResult, table: string) =>
  (r.uncovered ?? []).filter((u) => u.table === table);
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, nazwisko text, email text);
  INSERT INTO klienci VALUES (1, 'Anna', 'Nowak', 'anna@example.test'), (2, 'Jan', 'Nowak', 'jan@example.test');`;

describe('a kept record loses its link only to a row that goes', () => {
  // Card 1 is hers alone, card 2 is hers and her husband's and stays.
  const CARDS = `${PEOPLE} CREATE TABLE karty (nr varchar(20) PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), drugi_klient_id int REFERENCES klienci (id), punkty int);
    INSERT INTO karty VALUES ('K1', 1, NULL, 5), ('K2', 1, 2, 7);
    CREATE TABLE paragony (id int PRIMARY KEY, nr_karty varchar(20) REFERENCES karty (nr), suma int);
    INSERT INTO paragony VALUES (1, 'K1', 10), (2, 'K1', 20), (3, 'K1', 30), (4, 'K2', 40), (5, 'K2', 50), (6, NULL, 60);`;
  const RULES = `tables:
  karty: { sharedRows: { action: keep, reason: 'karta także męża' } }
  paragony: { retain: { reason: 'Dokumenty księgowe' } }\n`;
  const links = async (): Promise<unknown> =>
    (await sql(url, 'SELECT id, nr_karty FROM paragony ORDER BY id')).map((r) =>
      Object.values(r).join(' '),
    );

  it('the receipts of the shared card keep it', async () => {
    await sql(url, CARDS);
    const plan = await run('delete', undefined, RULES);
    expect(plan.totalRows).toBe(4); // three links and one card
    await run('delete', REAL, RULES);
    expect(await links()).toEqual(['1 ', '2 ', '3 ', '4 K2', '5 K2', '6 ']);
    expect(await sql(url, 'SELECT nr FROM karty')).toEqual([{ nr: 'K2' }]);
  });

  it('no link is lost where nothing goes: an anonymization', async () => {
    await sql(url, CARDS);
    // The receipts still lead to her, so clearing her name is a decision of its own.
    const plan = await run('anonymize', undefined, RULES);
    expect(plan.decisions).toMatchObject([
      { kind: 'record_person', table: 'klienci', records: ['paragony'], rows: 1 },
    ]);
    await run('anonymize', REAL, `${RULES}  klienci: { anonymize: [imie, nazwisko] }\n`);
    expect(await links()).toEqual(['1 K1', '2 K1', '3 K1', '4 K2', '5 K2', '6 ']);
  });

  it('on the second level, and for a parent that a record needs', async () => {
    await sql(
      url,
      `${CARDS} CREATE TABLE doladowania (id int PRIMARY KEY, nr_karty varchar(20) NOT NULL REFERENCES karty (nr));
       INSERT INTO doladowania VALUES (1, 'K1'), (2, 'K2');
       CREATE TABLE potwierdzenia (id int PRIMARY KEY, doladowanie_id int REFERENCES doladowania (id));
       INSERT INTO potwierdzenia VALUES (1, 1), (2, 2);`,
    );
    const rules = `${RULES}  potwierdzenia: { retain: { reason: 'Dokumenty księgowe' } }\n`;
    await run('delete', REAL, rules);
    expect(await sql(url, 'SELECT id, doladowanie_id AS d FROM potwierdzenia ORDER BY id')).toEqual(
      [
        { id: 1, d: null },
        { id: 2, d: 2 },
      ],
    );
  });

  it('the link straight to the person goes, as the rule of keeping says', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id));
       INSERT INTO faktury VALUES (1, 1), (2, 2);`,
    );
    await run('delete', REAL, "tables: { faktury: { retain: { reason: 'Podatki' } } }\n");
    expect(await sql(url, 'SELECT id, klient_id AS k FROM faktury ORDER BY id')).toEqual([
      { id: 1, k: null },
      { id: 2, k: 2 },
    ]);
  });
});

describe('a number with its kind beside it', () => {
  it.each([
    ['model_id', 'model_type'],
    ['notifiable_id', 'notifiable_type'],
    ['renter_id', 'renter_type'],
    ['wlasciciel_id', 'wlasciciel_rodzaj'],
    ['notable_id', 'notable_class'],
  ])('%s beside %s: the kinds are counted, and no answer takes them all', async (number, kind) => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE pliki (id int PRIMARY KEY, ${number} int, ${kind} text);
       INSERT INTO pliki VALUES (1, 1, 'App\\Models\\Klient'), (2, 1, 'App\\Models\\Narzedzie'), (3, 1, 'App\\Models\\Narzedzie'), (4, 2, 'App\\Models\\Klient');`,
    );
    const [found] = openAt(await run('delete'), 'pliki');
    expect(found).toMatchObject({
      reason: 'looks_linked',
      columns: [number],
      kinds: [kind],
      rows: 3,
      kindRows: [
        { kind: 'App\\Models\\Klient', rows: 1 },
        { kind: 'App\\Models\\Narzedzie', rows: 2 },
      ],
    });
    // "hers" about them would take the files of a tool.
    await run('delete', {
      dryRun: false,
      places: [{ table: 'pliki', column: number, answer: 'hers' }],
    });
    expect(await sql(url, 'SELECT count(*)::int AS n FROM pliki')).toEqual([{ n: 4 }]);
  });

  it('nor does a line of the config, where one of the kinds is called like the table of people', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE pliki (id int PRIMARY KEY, model_id int, model_type text);
       INSERT INTO pliki VALUES (1, 1, 'klient'), (2, 1, 'narzedzie');`,
    );
    const line =
      'tables: { pliki: { owner: model_id, foreignKeys: [{ column: model_id, references: klienci.id }] } }\n';
    await run('delete', REAL, line);
    expect(await sql(url, 'SELECT count(*)::int AS n FROM pliki')).toEqual([{ n: 2 }]);
  });

  it('one kind alone, the one of the people, is an ordinary place', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE pliki (id int PRIMARY KEY, model_id int, model_type text);
       INSERT INTO pliki VALUES (1, 1, 'klient'), (2, 2, 'klient');`,
    );
    const [found] = openAt(await run('delete'), 'pliki');
    expect(found).toMatchObject({ rows: 1 });
    expect(found?.kinds).toBeUndefined();
  });
});

describe('a place that was named is not forgotten', () => {
  const SHOP = `${PEOPLE} CREATE TABLE powiadomienia (id int PRIMARY KEY, email text);
    INSERT INTO powiadomienia VALUES (1, 'anna@example.test'), (2, 'anna@example.test'), (3, 'jan@example.test');`;
  const left = async (): Promise<unknown[]> =>
    (await sql(url, 'SELECT id FROM powiadomienia ORDER BY id')).map((r) => r['id']);
  const place = (answer: 'hers' | 'not_hers' | 'leave'): DeleteOptions => ({
    dryRun: false,
    places: [{ table: 'powiadomienia', column: 'email', answer }],
  });

  it('a cleaning with the answer "hers" does the place itself, before her address is gone', async () => {
    await sql(url, SHOP);
    const r = await run('anonymize', place('hers'));
    expect(await left()).toEqual([3]);
    expect(openAt(r, 'powiadomienia')).toEqual([]);
    expect(JSON.stringify(await sql(url, 'SELECT * FROM klienci WHERE id = 1'))).not.toContain(
      'anna@',
    );
  });

  it('a cleaning without an answer stops, because nothing would find the place afterwards', async () => {
    await sql(url, SHOP);
    const plan = await run('anonymize');
    expect(plan.decisions).toMatchObject([{ kind: 'place', table: 'powiadomienia' }]);
    await expect(run('anonymize', REAL)).rejects.toMatchObject({ reason: 'decision_needed' });
    expect(JSON.stringify(await sql(url, 'SELECT * FROM klienci WHERE id = 1'))).toContain('anna@');
    await run('anonymize', place('not_hers'));
    expect(await left()).toEqual([1, 2, 3]);
  });

  it('a run after a cleaning says that it can find nothing any more', async () => {
    await sql(url, SHOP);
    await run('anonymize', place('not_hers'));
    const later = await run('delete');
    expect(later.clearedBefore).toBe(true);
    // Nobody may read "looked for, and she is not here" out of this run.
    expect(later.looked?.find((t) => t.table === 'powiadomienia')?.columns).toContainEqual({
      name: 'email',
      state: 'open',
    });
  });
});

describe('what a person has put aside is said every time', () => {
  const PAID = `${PEOPLE} CREATE TABLE rezerwacje (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id));
    INSERT INTO rezerwacje VALUES (10, 1), (20, 2);
    CREATE TABLE platnosci (id int PRIMARY KEY, rezerwacja_id int NOT NULL REFERENCES rezerwacje (id), platnik text, platnik_email text);
    INSERT INTO platnosci VALUES (1, 10, 'Anna Nowak', 'anna@example.test'), (2, 20, 'Anna Nowak', 'anna@example.test'), (3, 20, 'Jan Nowak', 'jan@example.test');`;
  const ASIDE = `tables:
  rezerwacje: { retain: { reason: 'Pięć lat' } }
  platnosci: { owner: [], foreignKeys: [{ column: platnik_email, references: klienci.email }], retain: { reason: 'Pięć lat' } }\n`;

  it.each(['delete', 'anonymize'] as const)('owner: [] in a run to %s', async (mode) => {
    await sql(url, PAID);
    const r = await run(mode, undefined, ASIDE);
    expect(r.putAside).toEqual([{ table: 'platnosci', by: 'owner' }]);
    expect(openAt(r, 'platnosci')).toContainEqual(
      expect.objectContaining({ why: 'set_aside', columns: ['platnik_email'], rows: 2 }),
    );
  });
});
