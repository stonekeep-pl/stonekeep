/**
 * Two kinds of people with the same numbers in one column (`osoba_id` + `osoba_typ`). A config of
 * 0.9.0 could declare that the column leads to the customers, and then the copy and the deletion for
 * customer 1 took the rows of supplier 1 as well (GHSA-xcqr-f4x9-fp5q).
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
} from '../../src/engine/index.js';
import { kindColumn } from '../../src/engine/kinds.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'sk-kinds-'));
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

const engine = (yaml: string): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const remove = (yaml: string, places: NonNullable<DeleteOptions['places']> = []) =>
  engine(yaml).delete('1', 'delete', { dryRun: false, places });
let n = 0;
const copy = async (yaml: string) => {
  const file = join(dir, `copy-${++n}.zip`);
  const r = await engine(yaml).export('1', { outFile: file });
  const text = Object.values(unzipSync(readFileSync(file)))
    .map((f) => strFromU8(f))
    .join('\n');
  return { r, text };
};
const ids = async (table: string): Promise<number[]> =>
  (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

const FK = 'foreignKeys: [{ column: osoba_id, references: klienci.id }]';
/** As 0.9.0 let people write it: there was no `owner` then. */
const OLD = `tables: { notatki: { ${FK} } }\n`;
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, email text);
  CREATE TABLE kontrahenci (id int PRIMARY KEY, email text);
  INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'bartek@example.test');
  INSERT INTO kontrahenci VALUES (1, 'firma@example.test');`;
const NOTES = (rows: string) => `${PEOPLE}
  CREATE TABLE notatki (id int PRIMARY KEY, osoba_id int, osoba_typ text, tresc text);
  INSERT INTO notatki VALUES ${rows};`;
const MIXED = NOTES(
  "(1, 1, 'klient', 'o annie'), (2, 1, 'kontrahent', 'o firmie'), (3, 2, 'klient', 'o bartku')",
);
const ONE_KIND = NOTES("(1, 1, 'klient', 'o annie'), (3, 2, 'App\\Models\\Klient', 'o bartku')");

describe('a key that the config declares over numbers of two kinds of people', () => {
  it('the copy leaves the table out and names it, with the column that says the kind', async () => {
    await sql(url, MIXED);
    const { r, text } = await copy(OLD);
    expect(text).toContain('anna@example.test');
    for (const other of ['o firmie', 'o bartku', 'firma@example.test'])
      expect(text).not.toContain(other);
    expect(r.tables.map((t) => t.table)).toEqual(['klienci']);
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'notatki',
        reason: 'looks_linked',
        columns: ['osoba_id'],
        kinds: ['osoba_typ'],
      }),
    );
    expect(r.complete).toBe(false);
  });

  it('the deletion leaves the rows and keeps the request open', async () => {
    await sql(url, MIXED);
    const r = await remove(OLD);
    expect(await ids('notatki')).toEqual([1, 2, 3]);
    expect(await ids('klienci')).toEqual([2]);
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'notatki', rows: 2, kinds: ['osoba_typ'] }),
    );
  });

  it('"hers" is no answer here, "not hers" after a look is', async () => {
    await sql(url, MIXED);
    const place = { table: 'notatki', column: 'osoba_id' };
    const hers = await engine(OLD).delete('1', 'delete', {
      places: [{ ...place, answer: 'hers' }],
    });
    expect(hers.uncovered?.map((u) => u.table)).toContain('notatki');
    const not = await remove(OLD, [{ ...place, answer: 'not_hers' }]);
    expect(not.uncovered?.map((u) => u.table)).not.toContain('notatki');
    expect(not.judged).toEqual([{ table: 'notatki', columns: ['osoba_id'], rows: 2 }]);
    expect(await ids('notatki')).toEqual([1, 2, 3]);
  });

  it('an answer saved when there was one kind does not count for the second', async () => {
    await sql(url, MIXED);
    const saved = `tables: { notatki: { owner: osoba_id, ${FK}, decided: { on: '2026-01-02', owner: 1 } } }\n`;
    await remove(saved);
    expect(await ids('notatki')).toEqual([1, 2, 3]);
  });

  it('one kind that is called like the table: followed as before', async () => {
    await sql(url, ONE_KIND);
    expect((await copy(OLD)).text).toContain('o annie');
    await remove(OLD);
    expect(await ids('notatki')).toEqual([3]);
  });

  it('the other column means something else, and the owner written by hand says so', async () => {
    await sql(url, NOTES("(1, 1, 'firma', 'o annie'), (3, 2, 'prywatny', 'o bartku')"));
    expect((await copy(OLD)).text).not.toContain('o annie');
    await remove(`tables: { notatki: { owner: osoba_id, ${FK} } }\n`);
    expect(await ids('notatki')).toEqual([3]);
  });

  it('a step further: comments under a product with the number of her post', async () => {
    await sql(
      url,
      `${PEOPLE}
       CREATE TABLE posty (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), tresc text);
       CREATE TABLE opinie (id int PRIMARY KEY, obiekt_id int, obiekt_typ text, tresc text);
       INSERT INTO posty VALUES (5, 1, 'post anny');
       INSERT INTO opinie VALUES (1, 5, 'post', 'pod postem'), (2, 5, 'produkt', 'pod produktem');`,
    );
    const yaml =
      'tables: { opinie: { foreignKeys: [{ column: obiekt_id, references: posty.id }] } }\n';
    const { r, text } = await copy(yaml);
    expect(text).toContain('post anny');
    expect(text).not.toContain('pod produktem');
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'opinie', kinds: ['obiekt_typ'] }),
    );
    const done = await remove(yaml);
    expect(await ids('opinie')).toEqual([1, 2]);
    expect(await ids('posty')).toEqual([]);
    expect(done.uncovered?.map((u) => u.table)).toContain('opinie');
  });
});

describe('the same numbers without a declared key', () => {
  it('the found rows say that the number may be of somebody else', async () => {
    await sql(url, MIXED);
    const r = await engine('').delete('1', 'delete', {
      places: [{ table: 'notatki', column: 'osoba_id', answer: 'hers' }],
    });
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'notatki', rows: 2, kinds: ['osoba_typ'] }),
    );
  });
});

it.each([
  ['osoba_id', 'osoba_typ', 'osoba_typ'],
  ['osoba_id', 'rodzaj_osoby', 'rodzaj_osoby'],
  ['ownerId', 'ownerType', 'ownerType'],
  ['osoba_id', 'typ', undefined],
  ['osoba_id', 'platnosc_typ', undefined],
  ['email', 'email_typ', undefined],
])('%s beside %s: %s', (column, other, kind) => {
  expect(kindColumn([{ name: column }, { name: other }], column)).toBe(kind);
});
