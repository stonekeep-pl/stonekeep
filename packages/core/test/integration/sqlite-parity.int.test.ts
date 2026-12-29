/**
 * "The same guarantees" measured, not said: the shop of `fixtures/postgres-shop` once in PostgreSQL and once in
 * an SQLite file, with the same rows, keys and config. The plan of a deletion, of an anonymization and of a copy
 * has to be the same on both, for every person of the shop: tables, rows, what stays and why, and the questions.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import type { DeleteResult, ExportResult } from '../../src/engine/types.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness, type PgHarness } from './harness.js';
import { connector, count, DRIVERS, newFile, shopSql } from './sqlite-harness.js';
import { PRZYCHODNIA_SQL, PRZYCHODNIA_YAML } from './sqlite-przychodnia.js';

let harness: PgHarness;
let url: string;
let clinicUrl: string;
const ctx = loadEngineContext(CONNECTOR_YAML);
const postgres = (): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(readFileSync(CONNECTOR_YAML, 'utf8'), CONNECTOR_YAML).config,
    url,
    pii: ctx.pii,
  });

beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
  await loadFixture(url);
  clinicUrl = await harness.newDatabase();
  await sql(clinicUrl, PRZYCHODNIA_SQL);
});
const clinic = (): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(PRZYCHODNIA_YAML('postgres'), CONNECTOR_YAML).config,
    url: clinicUrl,
    pii: { ...ctx.pii, datamap: undefined },
  });
const CLINIC = { yaml: PRZYCHODNIA_YAML('sqlite'), rulesOnly: true };
afterAll(async () => {
  await harness.stop();
});

/**
 * What a person reads in a plan. Left out: the mark of the server and of the plan (another database), and in
 * `looked` the state of the two columns that are an address of a computer in PostgreSQL (`inet`: no value of
 * hers fits) and a text in SQLite, which has no such type and searches them.
 */
const INET = new Set(['users.last_login_ip', 'login_events.ip_address']);
function shown(r: DeleteResult | ExportResult): unknown {
  // `server` names the database in a report: SQLite here, nothing on PostgreSQL.
  // `searchedAt`: two plans are two moments.
  const rest = {
    ...(r as DeleteResult),
    plan: undefined,
    server: undefined,
    searchedAt: undefined,
  };
  return JSON.parse(
    JSON.stringify({
      ...rest,
      ...(rest.looked
        ? {
            looked: rest.looked.map((t) => ({
              ...t,
              columns: t.columns.filter((c) => !INET.has(`${t.table}.${c.name}`)),
            })),
          }
        : {}),
    }),
  ) as unknown;
}

describe.each(DRIVERS)('the same shop in PostgreSQL and in SQLite (%s)', (driver) => {
  it.each(['1', '2', '3', '999'])('plan of a deletion for person %s', async (person) => {
    const file = newFile(shopSql());
    const here = await connector(file, driver).delete(person, 'delete');
    const there = await postgres().delete(person, 'delete');
    expect(shown(here)).toEqual(shown(there));
    expect(here.steps.length).toBeGreaterThan(0);
  });

  it.each(['1', '2', '3'])('plan of an anonymization for person %s', async (person) => {
    const file = newFile(shopSql());
    const here = await connector(file, driver).delete(person, 'anonymize');
    const there = await postgres().delete(person, 'anonymize');
    expect(shown(here)).toEqual(shown(there));
  });

  it.each(['1', '2', '3'])('plan of a copy for person %s', async (person) => {
    const file = newFile(shopSql());
    const here = await connector(file, driver).export(person, { dryRun: true });
    const there = await postgres().export(person, { dryRun: true });
    expect(shown(here)).toEqual(shown(there));
    expect(here.totalRows).toBeGreaterThan(0);
  });

  it('discover names the same tables, roles, keys and kinds of personal data', async () => {
    const file = newFile(shopSql());
    const here = await connector(file, driver).discover();
    const there = await postgres().discover();
    const told = (d: typeof here): unknown => ({
      tables: d.tables.map((t) => ({
        name: t.name,
        role: t.role,
        primaryKey: t.primaryKey,
        columns: t.columns
          // A text key of a table with rowids may hold NULL in SQLite (its own old rule), and never in
          // PostgreSQL: the one column on which the two honestly differ.
          .filter((c) => `${t.name}.${c.name}` !== 'products.sku')
          .map((c) => ({ name: c.name, nullable: c.nullable, pii: c.pii })),
      })),
      keys: d.foreignKeys
        .map(
          (k) =>
            `${k.table}(${k.columns.join()}) -> ${k.refTable}(${k.refColumns.join()}) ${k.source}`,
        )
        .sort(),
    });
    expect(told(here)).toEqual(told(there));
  });

  /**
   * The clinic is made of the cases in which a careless deletion takes somebody else's row: two people with
   * one e-mail, phone and address, a visit of two patients, a table without a key, free text, a phone as a
   * number. A wrong SQLite reading (a loose `=`, a NOCASE match, a key guessed from equal values) would plan
   * other rows than PostgreSQL does.
   */
  describe('a clinic where people share an e-mail, a phone, an address and a visit', () => {
    it.each(['1', '2', '3', '4'])('the same plan of a deletion for patient %s', async (person) => {
      const here = await connector(newFile(PRZYCHODNIA_SQL), driver, CLINIC).delete(
        person,
        'delete',
      );
      expect(shown(here)).toEqual(shown(await clinic().delete(person, 'delete')));
    });
    it.each(['1', '3'])(
      'the same plan of an anonymization and of a copy for patient %s',
      async (person) => {
        const file = newFile(PRZYCHODNIA_SQL);
        const here = await connector(file, driver, CLINIC).delete(person, 'anonymize');
        expect(shown(here)).toEqual(shown(await clinic().delete(person, 'anonymize')));
        const copy = await connector(file, driver, CLINIC).export(person, { dryRun: true });
        expect(shown(copy)).toEqual(shown(await clinic().export(person, { dryRun: true })));
      },
    );

    it('with Enter alone no row of another patient is in the plan, and the request stays open', async () => {
      const file = newFile(PRZYCHODNIA_SQL);
      const r = await connector(file, driver, CLINIC).delete('1', 'delete');
      const rows = Object.fromEntries(r.steps.map((s) => [`${s.action}:${s.table}`, s.rows]));
      // Halina (1) has two visits. Visit 11 is also Zenon's (he is its guardian), so it stays, with its
      // prescription; and Halina herself stays, because she is the guardian of Igor's visit 13.
      expect(rows).toEqual({
        'retain:rachunki': 1,
        'delete:recepty': 1,
        'delete:opiekunowie_wizyt': 0,
        'delete:wizyty': 1,
        'delete:pacjenci': 0,
      });
      expect(count(file, 'wizyty', 'pacjent_id = 1')).toBe(2);
      // Zenon has her e-mail, phone and street. Nothing of his is planned or even counted as hers.
      expect(rows['delete:pacjenci']).toBe(0);
      const open = (r.uncovered ?? []).map((u) => `${u.table}:${u.reason}`);
      expect(open).toEqual(
        expect.arrayContaining([
          'powiadomienia:not_searched',
          'wizyty:shared_rows',
          'recepty:shared_rows',
          'opiekunowie_wizyt:shared_rows',
        ]),
      );
      // The table without a key holds her e-mail, which is Zenon's too: it is named with its rows, none planned.
      expect(r.uncovered).toContainEqual(
        expect.objectContaining({ table: 'powiadomienia', why: 'same_value' }),
      );
      expect(r.steps.find((s) => s.table === 'powiadomienia')).toBeUndefined();
      expect(r.personGoes).not.toBe(true);
    });

    it('a phone kept as a number and an e-mail in other letters are found and never planned', async () => {
      const r = await connector(newFile(PRZYCHODNIA_SQL), driver, CLINIC).delete('3', 'delete');
      const open = Object.fromEntries((r.uncovered ?? []).map((u) => [u.table, u]));
      // 512000111 as INTEGER is Igor's phone `+48 512 000 111`.
      expect(open['centrala']).toMatchObject({ rows: 1 });
      expect(open['centrala']?.columns).toContain('numer');
      // `IGOR.SOWA@...` and `igor.sowa@...`: both rows are his, and both are left to a person to decide.
      expect(open['powiadomienia']).toMatchObject({ reason: 'not_linked', rows: 2 });
      expect(open['dziennik']).toMatchObject({ rows: 1, columns: ['wpis'] });
      expect(r.steps.map((s) => s.table)).not.toEqual(
        expect.arrayContaining(['centrala', 'powiadomienia', 'dziennik']),
      );
    });
  });
});
