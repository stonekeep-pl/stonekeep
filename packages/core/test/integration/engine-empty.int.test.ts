/**
 * "Check whether her data is here" about a table without a row can only be answered by looking at nothing.
 * Thirteen of nineteen questions of an installed PrestaShop were such. An empty table asks nothing and is
 * named, but only when the server says so to a role that would see every row.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
  type ExportResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, asRole, pg, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-empty-'));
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
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});
/** Sees every query of the run, before it is sent. */
const watch = (seen: (text: string, client: pg.Client) => Promise<void> | void): void => {
  Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
    const q = args[0] as string | { text: string };
    await seen(typeof q === 'string' ? q : q.text, this);
    return plain.apply(this, args);
  });
};

const engine = (at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
  });
const plan = (at = url): Promise<DeleteResult> =>
  engine(at).delete('1', 'delete', { dryRun: true });
const asked = (r: { uncovered?: DeleteResult['uncovered'] }): string[] =>
  (r.uncovered ?? []).map((u) => u.table).sort();

const K = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'b@example.test');`;
const NAMES = 'CREATE TABLE stan (id int PRIMARY KEY, imie text);';
/** The look whether there is a row at all. */
const isLook = (text: string): boolean => /^SELECT 1 FROM \S+stan\S* LIMIT 1$/.test(text);

describe('a table without a row', () => {
  it('asks nothing, is named, and the copy is whole; with a row every question is back', async () => {
    const tables = {
      stan: 'imie text',
      ustalenia: 'tresc jsonb',
      skany: 'plik bytea',
      listy: 'klient_nr int',
    };
    await sql(
      url,
      K +
        Object.entries(tables)
          .map(([t, c]) => `CREATE TABLE ${t} (id int PRIMARY KEY, ${c});`)
          .join(''),
    );
    const names = Object.keys(tables).sort();
    const all: (DeleteResult | ExportResult)[] = [
      await plan(),
      await engine().export('1', { dryRun: true }),
    ];
    for (const r of all) expect([asked(r), r.empty]).toEqual([[], names]);
    expect(all[1]).toMatchObject({ complete: true });
    expect(
      all[0]?.looked?.filter((t) => t.columns.some((c) => c.state === 'open')).map((t) => t.table),
    ).toEqual([]);
    await sql(url, names.map((t) => `INSERT INTO ${t} (id) VALUES (7);`).join(''));
    for (const r of [await plan(), await engine().export('1', { dryRun: true })])
      expect([asked(r), r.empty]).toEqual([names, undefined]);
    await sql(url, names.map((t) => `DELETE FROM ${t};`).join(''));
    const done = await engine().delete('1', 'delete', { dryRun: false });
    expect([asked(done), done.empty]).toEqual([[], names]);
  });
});

describe('is not called empty', () => {
  it('when row level security may hide a row', async () => {
    await sql(
      url,
      `${K} ${NAMES} INSERT INTO stan VALUES (1, 'Anna'); ALTER TABLE stan ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON stan USING (false);`,
    );
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci, stan TO ${role};`,
      async (at) => {
        const r = await plan(at);
        expect([asked(r), r.empty]).toEqual([['stan'], undefined]);
      },
    );
  });

  it('without the right to read it, or with the right to some columns only', async () => {
    for (const right of [
      '',
      'GRANT SELECT (id) ON stan TO ROLE;',
      'GRANT INSERT ON stan TO ROLE;',
    ]) {
      await sql(url, `DROP TABLE IF EXISTS klienci, stan; ${K} ${NAMES}`);
      await asRole(
        harness,
        url,
        (role) =>
          `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role}; ${right.replace('ROLE', role)}`,
        async (at) => {
          // With a part of the rights the run stops, as it did before. That is not "empty" either.
          const empty = await plan(at).then(
            (r) => r.empty,
            (error: unknown) => {
              expect(String(error)).toContain('42501');
              return undefined;
            },
          );
          expect([right, empty]).toEqual([right, undefined]);
        },
      );
    }
  });

  it('on another server, or as the parent of partitions or of tables that inherit', async () => {
    await sql(
      url,
      `${K} CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic; CREATE FOREIGN TABLE zdalna (id int, imie text) SERVER daleko;
       CREATE TABLE dzielona (id int, rok int, imie text) PARTITION BY LIST (rok); CREATE TABLE dzielona_24 PARTITION OF dzielona FOR VALUES IN (2024);
       CREATE TABLE rodzic (id int, imie text); CREATE TABLE potomek (wiek int) INHERITS (rodzic);
       CREATE SCHEMA crm; CREATE TABLE crm.osoby (id int, imie text);`,
    );
    const r = await plan();
    // Another schema never comes to this look: its tables are searched by a rule of their own.
    expect(r.empty ?? []).not.toContain('crm.osoby');
    expect(asked(r)).toEqual(expect.arrayContaining(['dzielona', 'rodzic', 'zdalna']));
    for (const table of ['dzielona', 'dzielona_24', 'rodzic', 'zdalna'])
      expect(r.empty ?? []).not.toContain(table);
  });

  it('as a parent with a part on another server, with no row in the part that is here', async () => {
    await sql(
      url,
      `${K} CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic;
       CREATE TABLE wpisy (id int, rok int, imie text) PARTITION BY LIST (rok);
       CREATE TABLE wpisy_24 PARTITION OF wpisy FOR VALUES IN (2024);
       CREATE FOREIGN TABLE wpisy_23 PARTITION OF wpisy FOR VALUES IN (2023) SERVER daleko;`,
    );
    const r = await plan();
    // The rows of the other server were not read: nobody may say that there are none.
    for (const table of ['wpisy', 'wpisy_24', 'wpisy_23'])
      expect(r.empty ?? []).not.toContain(table);
    // Both parts stay open under their own names, the one that is here too.
    expect(asked(r)).toEqual(expect.arrayContaining(['wpisy_23', 'wpisy_24']));
  });

  it.each([
    ['57014', 'out of time'],
    ['55P03', 'locked by somebody else'],
  ])('when the look ended with %s, %s', async (code) => {
    await sql(url, `${K} ${NAMES}`);
    let looks = 0;
    watch((text) => {
      if (!isLook(text)) return;
      looks++;
      throw Object.assign(new Error('x'), { code, severity: 'ERROR' });
    });
    const r = await plan();
    expect([looks > 0, asked(r), r.empty]).toEqual([true, ['stan'], undefined]);
  });

  it('when a row is written and not yet committed: the deletion waits for it, or calls nothing empty', async ({
    skip,
  }) => {
    // PGlite has one session only.
    if (harness.backend === 'pglite') return skip();
    await sql(url, `${K} ${NAMES}`);
    const other = new pg.Client({ connectionString: url });
    await other.connect();
    try {
      await other.query("BEGIN; INSERT INTO stan VALUES (1, 'Anna')");
      const slow = new PostgresConnector({
        config: parseConnectorConfig(
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\nconnection: { statementTimeoutMs: 1500 }\n',
          CONNECTOR_YAML,
        ).config,
        url,
        pii: { ...pii, datamap: undefined },
      });
      const r = await slow.delete('1', 'delete', { dryRun: false });
      expect([asked(r), r.empty]).toEqual([['stan'], undefined]);
    } finally {
      await other.query('ROLLBACK');
      await other.end();
    }
  });

  it.each(['deletion', 'copy'] as const)(
    'when it got a row between the look and the transaction of the %s: the question is back',
    async (what) => {
      await sql(url, `${K} ${NAMES}`);
      let looked = false;
      let came = false;
      watch(async (text, client) => {
        if (isLook(text)) looked = true;
        if (!looked || came || !/^BEGIN.*ISOLATION/.test(text)) return;
        came = true;
        await plain.call(client, "INSERT INTO stan VALUES (1, 'Anna')");
      });
      const r =
        what === 'copy'
          ? await engine().export('1', { outFile: join(dir, 'k.zip') })
          : await engine().delete('1', 'delete', { dryRun: false });
      expect([came, asked(r), r.empty]).toEqual([true, ['stan'], undefined]);
      if ('complete' in r) expect(r.complete).toBe(false);
    },
  );
});
