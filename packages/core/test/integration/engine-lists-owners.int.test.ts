/**
 * Who added a language to a list says nothing about the orders of the others that use it. The cloud found
 * (8393bbe, 496 runs): `jezyki.dodal_id` with her number was offered as hers, and after the answers the
 * orders of two other customers that point at those languages over a link the program infers were deleted
 * or changed. A row that its own key gives to another customer is never pulled in by an answer about her.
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
const run = (places: Places = [], yaml = '', dryRun = false): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun, places });
const rows = async (table: string): Promise<string[]> =>
  (await sql(url, `SELECT * FROM ${table} ORDER BY id`)).map((r) => JSON.stringify(r));

/** Languages she added, and orders of hers and of two others that use them. No key anywhere but klient_id. */
const SHOP = (
  key: string,
): string => `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
  INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001'), (2, 'jan@sklep.pl', NULL), (3, 'iga@sklep.pl', NULL);
  CREATE TABLE jezyki (id int PRIMARY KEY, name text, dodal_id int); INSERT INTO jezyki VALUES (5, 'pl', 1), (6, 'en', 1), (7, 'de', 2);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), jezyk_id int ${key}, uwagi text);
  INSERT INTO zamowienia VALUES (10, 1, 5, 'x'), (20, 2, 5, 'x'), (30, 3, 6, 'x');`;

describe.each([
  ['a link the program infers', ''],
  ['a declared key', 'REFERENCES jezyki (id)'],
])('languages she added, used by orders of others, over %s', (_name, key) => {
  it('are not offered as hers, and no answer touches an order of somebody else', async () => {
    await sql(url, SHOP(key));
    const plan = await run([], '', true);
    const offered = (plan.uncovered ?? []).filter(
      (u) => u.table === 'jezyki' && u.theirs !== true && (u.rows ?? 0) > 0,
    );
    expect(offered).toEqual([]);
    const before = await rows('zamowienia');
    // Every answer a person could give, one after the other.
    for (const places of [
      [{ table: 'jezyki', column: 'dodal_id', answer: 'hers' }],
      [{ table: 'jezyki', column: 'dodal_id', answer: 'leave' }],
    ] satisfies Places[]) {
      await sql(url, `DROP TABLE zamowienia, jezyki, klienci; ${SHOP(key)}`);
      await run(places).catch(() => undefined);
      const after = await rows('zamowienia');
      expect(after.filter((r) => !r.includes('"klient_id":1'))).toEqual(
        before.filter((r) => !r.includes('"klient_id":1')),
      );
    }
  });
});

it('a yes about her row takes nothing below it that its own key gives to another customer', async () => {
  // Her note, found by her phone, and his order hanging on it by a column nobody declared.
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
     INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001'), (2, 'jan@sklep.pl', NULL);
     CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (4, 'dzwonic +48 600 100 001');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), notatka_id int);
     INSERT INTO zamowienia VALUES (20, 2, 4);`,
  );
  const before = await rows('zamowienia');
  for (const yaml of [
    '',
    'tables: { zamowienia: { foreignKeys: [{ column: notatka_id, references: notatki.id }] } }\n',
  ]) {
    await run([{ table: 'notatki', column: 'tresc', answer: 'hers' }], yaml).catch(() => undefined);
    expect([yaml, await rows('zamowienia')]).toEqual([yaml, before]);
  }
});
