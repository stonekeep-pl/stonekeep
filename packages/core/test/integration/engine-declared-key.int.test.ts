/**
 * A key that only the config declares. An operator took over the line the program had offered, made the number of
 * the table itself (`customer_id`) the link to the person, and the row of another customer was deleted. And rows
 * that a person had called "not hers" were unlinked in the same plan.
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
  options: DeleteOptions = { dryRun: true },
  tables = '',
  mode: 'delete' | 'anonymize' = 'delete',
): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${tables === '' ? '' : `tables: { ${tables} }\n`}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', mode, options);
const openAt = (r: DeleteResult, table: string) =>
  (r.uncovered ?? []).filter((u) => u.table === table);
const ids = async (table: string, key = 'id'): Promise<unknown[]> =>
  (await sql(url, `SELECT ${key} FROM ${table} ORDER BY ${key}`)).map((r) => r[key]);
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(80), email varchar(80), telefon varchar(40));
  INSERT INTO klienci VALUES (1, 'Anna', 'anna@example.test', '600 100 200'), (2, 'Jan', 'jan@example.test', '600 300 400'), (3, 'Ewa', 'ewa@example.test', NULL), (4, 'Sklep', 'biuro@sklep.test', NULL);`;
const LINK = (table: string, column: string, more = ''): string =>
  `${table}: { owner: ${column}, foreignKeys: [{ column: ${column}, references: klienci.id }]${more} }`;
const TAKE = `, sharedRows: { action: delete, reason: test }`;

describe('the row of another customer stays, whatever a line of the config says', () => {
  const LOOKUP = `${PEOPLE} CREATE TABLE spis (customer_id int PRIMARY KEY, user_id int, email varchar(80));
    INSERT INTO spis VALUES (1, 2, 'jan@example.test'), (7, 1, 'anna@example.test');`;

  it('the number of the table itself taken for hers, with sharedRows: delete', async () => {
    await sql(url, LOOKUP);
    const both = `spis: { owner: customer_id, foreignKeys: [{ column: customer_id, references: klienci.id }, { column: user_id, references: klienci.id }]${TAKE} }`;
    const done = await run({ dryRun: false }, both);
    expect(await sql(url, 'SELECT * FROM spis WHERE customer_id = 1')).toEqual([
      { customer_id: 1, user_id: 2, email: 'jan@example.test' },
    ]);
    expect(openAt(done, 'spis')).toContainEqual(
      expect.objectContaining({ why: 'others_too', rows: 1 }),
    );
    expect(done.decisions ?? []).toEqual([]);
  });

  it('by the address of another customer, by another link, in every mode', async () => {
    const LOG = `${PEOPLE} CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int, opiekun_id int, dodane_przez int, tresc varchar(200));
      INSERT INTO wpisy VALUES (1, 1, NULL, NULL, 'x'), (2, 1, NULL, NULL, 'dla jan@example.test'), (3, 1, NULL, NULL, 'tel. 600300400'),
        (4, 1, NULL, NULL, 'prezent dla obcy@example.test'), (5, 1, 2, NULL, 'x'), (6, 1, 1, 4, 'x'), (7, 2, NULL, NULL, 'x');`;
    await sql(url, LOG);
    const done = await run({ dryRun: false }, LINK('wpisy', 'klient_id', TAKE));
    // A gift for somebody who is no customer goes with her row, and so does what an employee typed in.
    expect(await ids('wpisy')).toEqual([2, 3, 5, 7]);
    expect(openAt(done, 'wpisy').filter((u) => u.why === 'others_too')).toEqual([
      expect.objectContaining({ rows: 2, of: 6 }),
      expect.objectContaining({ rows: 1, of: 6, columns: ['opiekun_id'] }),
    ]);
  });

  it('a shop that writes id_customer keeps no address of hers for the phone in it, and says each thing once', async () => {
    // PrestaShop: the phone stands only in her address, so nobody can tell that it is hers.
    await sql(
      url,
      `${PEOPLE} CREATE TABLE adresy (id int PRIMARY KEY, id_customer int, telefon varchar(40), uwagi varchar(80)); INSERT INTO adresy VALUES (1, 1, '700 800 900', NULL), (2, 1, NULL, 'dla jan@example.test');
       CREATE TABLE zgody (id int PRIMARY KEY, id_klienta int, kontakt varchar(80)); INSERT INTO zgody VALUES (1, 1, 'stary@example.test');`,
    );
    const done = await run(
      { dryRun: false },
      `${LINK('adresy', 'id_customer')}, ${LINK('zgody', 'id_klienta')}`,
    );
    expect([await ids('adresy'), await ids('zgody')]).toEqual([[2], []]);
    expect(openAt(done, 'adresy')).toHaveLength(1);
  });

  it('the sender of every mail may be in the table of people: no customer is he', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE wysylki (id int PRIMARY KEY, klient_id int, nadawca varchar(80));
       INSERT INTO wysylki VALUES (1, 1, 'biuro@sklep.test'), (2, 1, 'biuro@sklep.test'), (3, 2, 'biuro@sklep.test'), (4, 3, 'biuro@sklep.test'), (5, 3, 'biuro@sklep.test');`,
    );
    await run({ dryRun: false }, LINK('wysylki', 'klient_id'));
    expect(await ids('wysylki')).toEqual([3, 4, 5]);
  });

  it('a key of the database says it for certain, as before', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), tresc varchar(200)); INSERT INTO wpisy VALUES (1, 1, 'dla jan@example.test');`,
    );
    await run({ dryRun: false });
    expect(await ids('wpisy')).toEqual([]);
  });

  it('the number of the table itself is offered as no link', async () => {
    await sql(url, LOOKUP);
    // The row that has only the same number is the row of another customer, and no longer in one question with hers.
    expect(openAt(await run(), 'spis')).toMatchObject([
      { columns: ['customer_id'], theirs: true, rows: 1 },
      { columns: ['user_id', 'email'], match: 'id', links: ['user_id'], rows: 1 },
    ]);
    url = await harness.newDatabase();
    await sql(
      url,
      `${PEOPLE} CREATE TABLE punkty (klient_id serial PRIMARY KEY, ile int); INSERT INTO punkty VALUES (1, 5);
       CREATE TABLE profile (klient_id int PRIMARY KEY, ile int); INSERT INTO profile VALUES (1, 5);`,
    );
    const r = await run();
    expect(openAt(r, 'punkty')[0]?.match).toBeUndefined();
    // Not counted by the database, and the only link there: the number of the person, as ever.
    expect(openAt(r, 'profile')[0]?.match).toBe('id');
  });
});

describe('a row answered "not hers" is not touched by anything', () => {
  // `nr` of a person who is gone was given to her: the rows of the earlier holder carry it too.
  const WORK = (
    key: string,
  ): string => `${PEOPLE} ALTER TABLE klienci ADD COLUMN stary_nr int; UPDATE klienci SET stary_nr = 64 WHERE id = 1;
    CREATE TABLE zlecenia (id int PRIMARY KEY, klient_id int${key}, telefon varchar(40), opis varchar(80));
    INSERT INTO zlecenia VALUES (1, 1, '600 100 200', 'x'), (2, 1, '700 800 900', 'x'), (3, 1, NULL, 'x'), (4, 2, NULL, 'x');`;
  const NONE =
    'zlecenia: { owner: [], foreignKeys: [{ column: klient_id, references: klienci.id }] }';
  const NOT: DeleteOptions = {
    dryRun: false,
    places: [{ table: 'zlecenia', column: 'telefon', answer: 'not_hers' }],
  };

  it.each(['delete', 'anonymize'] as const)('no unlinking and no clearing: %s', async (mode) => {
    await sql(url, WORK(''));
    const done = await run(NOT, NONE, mode);
    expect(done.judged).toContainEqual({ table: 'zlecenia', columns: ['telefon'], rows: 1 });
    expect(await sql(url, 'SELECT * FROM zlecenia WHERE id = 1')).toEqual([
      { id: 1, klient_id: 1, telefon: '600 100 200', opis: 'x' },
    ]);
    if (mode === 'delete') {
      expect(done.steps.filter((s) => s.table === 'zlecenia').map((s) => s.rows)).toEqual([2]);
      expect(await sql(url, 'SELECT klient_id FROM zlecenia WHERE id IN (2, 3)')).toEqual([
        { klient_id: null },
        { klient_id: null },
      ]);
    }
  });

  it('a key of the database cannot stay without her row: her row stays, and the plan says why', async () => {
    await sql(url, WORK(' REFERENCES klienci (id)'));
    const done = await run(NOT, 'zlecenia: { owner: [] }');
    expect(await ids('klienci')).toEqual([1, 2, 3, 4]);
    expect(await sql(url, 'SELECT klient_id FROM zlecenia WHERE id = 1')).toEqual([
      { klient_id: 1 },
    ]);
    expect(done.sideEffects).toContainEqual(
      expect.objectContaining({ table: 'klienci', cause: 'still_needed' }),
    );
  });

  it('nor does it go below a row that was called hers', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE watki (id int PRIMARY KEY, email varchar(80)); INSERT INTO watki VALUES (1, 'anna@example.test'), (2, 'anna@example.test');
       CREATE TABLE wpisy (id int PRIMARY KEY, watek_id int NOT NULL REFERENCES watki (id), telefon varchar(40)); INSERT INTO wpisy VALUES (1, 1, NULL), (2, 2, '600 100 200');`,
    );
    await run({
      dryRun: false,
      places: [
        { table: 'watki', column: 'email', answer: 'hers' },
        { table: 'wpisy', column: 'telefon', answer: 'not_hers' },
      ],
    });
    expect([await ids('watki'), await ids('wpisy')]).toEqual([[2], [2]]);
  });
});
