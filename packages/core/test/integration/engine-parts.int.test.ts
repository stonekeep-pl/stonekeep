/**
 * A part of a local table can lie on another server. A statement about the table goes into that part too: a
 * search sends the address of the person there, and a deletion removes rows there. The wrapper here has no
 * handler, so whatever reaches such a part fails; and every statement we send is looked at.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type UncoveredTable,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const HER = 'ola@sklep.pl';
let harness: PgHarness;
let url: string;
let sent: string[] = [];
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-parts-'));
const plain = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  sent = [];
  Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
    const first = args[0] as string | { text?: string };
    sent.push(typeof first === 'string' ? first : (first.text ?? ''));
    return plain.apply(this, args);
  });
});
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});

const engine = (yaml = '', subject = 'klienci'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, '${HER}'), (2, 'jan@sklep.pl');
  CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic; CREATE SCHEMA archiwum;`;
/** A copy that is really made, not only planned. */
let copies = 0;
const copyOf = () => engine().export('1', { outFile: join(dir, `${++copies}.zip`) });
/** Statements of ours that name this table where rows are read or changed. */
const reaching = (...names: string[]): string[] =>
  sent.filter((t) =>
    names.some((n) =>
      new RegExp(`(?:FROM|JOIN|UPDATE|INTO|TRUNCATE)\\s+"\\w+"\\."${n}"`, 'i').test(t),
    ),
  );
const place = (r: { uncovered?: UncoveredTable[] }, table: string): UncoveredTable[] =>
  (r.uncovered ?? []).filter((u) => u.table === table);

const LOCAL = `ALTER TABLE wpisy_pl ADD FOREIGN KEY (klient_id) REFERENCES klienci (id);
  INSERT INTO wpisy_pl VALUES (150, 1, 'x'), (151, 2, 'napisz do ${HER}'), (152, 2, 'y');`;
const WPISY = 'CREATE TABLE wpisy (id int, klient_id int, tresc text) PARTITION BY RANGE (id);';
describe('a partition on another server', () => {
  it.each([
    [
      'beside a local one',
      `${WPISY} CREATE TABLE wpisy_pl PARTITION OF wpisy FOR VALUES FROM (100) TO (200);
       CREATE FOREIGN TABLE wpisy_eu PARTITION OF wpisy FOR VALUES FROM (0) TO (100) SERVER daleko OPTIONS (table_name 'klienci_eu');`,
      'wpisy_eu',
      ['wpisy'],
    ],
    [
      'in another schema',
      `${WPISY} CREATE TABLE wpisy_pl PARTITION OF wpisy FOR VALUES FROM (100) TO (200);
       CREATE FOREIGN TABLE archiwum.wpisy_eu PARTITION OF wpisy FOR VALUES FROM (0) TO (100) SERVER daleko;`,
      'archiwum.wpisy_eu',
      ['wpisy'],
    ],
    [
      'as a part of a part',
      `${WPISY} CREATE TABLE wpisy_pl PARTITION OF wpisy FOR VALUES FROM (100) TO (200) PARTITION BY RANGE (id);
       CREATE TABLE wpisy_pl_1 PARTITION OF wpisy_pl FOR VALUES FROM (100) TO (200);
       CREATE TABLE wpisy_stare PARTITION OF wpisy FOR VALUES FROM (0) TO (100) PARTITION BY RANGE (id);
       CREATE FOREIGN TABLE wpisy_eu PARTITION OF wpisy_stare FOR VALUES FROM (0) TO (50) SERVER daleko;`,
      'wpisy_eu',
      ['wpisy', 'wpisy_stare'],
    ],
  ])(
    '%s: the local rows are handled, and the part is a place to ask about',
    async (_name, ddl, far, divided) => {
      await sql(url, `${SHOP} ${ddl} ${LOCAL}`);
      sent = [];
      const seen = await engine().delete('1', 'delete', { dryRun: true });
      expect(place(seen, far)).toMatchObject([{ reason: 'not_searched', why: 'foreign' }]);
      // The local part is searched by itself: her key, and her address in the row of somebody else.
      expect(seen.steps).toContainEqual(
        expect.objectContaining({ table: 'wpisy_pl', action: 'delete' }),
      );
      expect(place(seen, 'wpisy_pl')).not.toEqual([]);
      for (const table of divided) expect(place(seen, table)).toEqual([]);
      const copy = await copyOf();
      expect(place(copy, far)).toMatchObject([{ why: 'foreign' }]);
      await engine().delete('1', 'delete', { dryRun: false });
      expect(reaching(...divided, 'wpisy_eu')).toEqual([]);
      expect(await sql(url, 'SELECT id FROM wpisy_pl ORDER BY id')).toEqual([
        { id: 151 },
        { id: 152 },
      ]);
    },
  );

  it('no answer about the divided table is taken, so no row there can be changed', async () => {
    await sql(
      url,
      `${SHOP} ${WPISY} CREATE TABLE wpisy_pl PARTITION OF wpisy FOR VALUES FROM (100) TO (200);
       CREATE FOREIGN TABLE wpisy_eu PARTITION OF wpisy FOR VALUES FROM (0) TO (100) SERVER daleko; ${LOCAL}`,
    );
    sent = [];
    const about = [
      'tables: { wpisy: { foreignKeys: [{ column: klient_id, references: klienci.id }] } }\n',
      'tables: { wpisy: { primaryKey: [id] } }\n',
    ];
    for (const yaml of about)
      await expect(engine(yaml).delete('1', 'delete', { dryRun: true })).rejects.toThrow(
        /has a part there/,
      );
    await expect(engine('', 'wpisy').delete('150', 'delete', { dryRun: true })).rejects.toThrow(
      /has a part there/,
    );
    expect(reaching('wpisy', 'wpisy_eu')).toEqual([]);
  });

  it('a table divided only here is read as one table, as before', async () => {
    await sql(
      url,
      `${SHOP} ${WPISY} CREATE TABLE wpisy_pl PARTITION OF wpisy FOR VALUES FROM (100) TO (200); ${LOCAL}`,
    );
    const seen = await engine().delete('1', 'delete', { dryRun: true });
    expect(place(seen, 'wpisy')).not.toEqual([]);
    expect(place(seen, 'wpisy_pl')).toEqual([]);
  });
});

describe('a table on another server that inherits from a local one', () => {
  const LOG = `CREATE TABLE dziennik (id int, klient_id int REFERENCES klienci (id) ON DELETE CASCADE, tresc text);
    CREATE FOREIGN TABLE dziennik_eu () INHERITS (dziennik) SERVER daleko;`;

  it('neither is read, both are named, and a key of the table that leads to her stops the deletion', async () => {
    await sql(url, `${SHOP} ${LOG} INSERT INTO dziennik VALUES (1, 1, 'x');`);
    sent = [];
    const seen = await engine().delete('1', 'delete', { dryRun: true });
    expect(place(seen, 'dziennik_eu')).toMatchObject([{ why: 'foreign' }]);
    // This one is here, and only a part of it is not: its own rows were not read, and that is said.
    expect(place(seen, 'dziennik')).toMatchObject([{ why: 'foreign_part' }]);
    expect(seen.refusals).toContainEqual(
      expect.objectContaining({ table: 'dziennik', cause: 'cascade_outside_plan' }),
    );
    await expect(engine().delete('1', 'delete', { dryRun: false })).rejects.toThrow();
    await copyOf();
    expect(reaching('dziennik', 'dziennik_eu')).toEqual([]);
    expect(await sql(url, 'SELECT id FROM ONLY dziennik')).toEqual([{ id: 1 }]);
  });
});

it('the server itself refuses such a table in our transactions, where it knows how', async (ctx) => {
  await sql(url, `${SHOP} CREATE FOREIGN TABLE zdalna (id int) SERVER daleko;`);
  const knows = await sql(
    url,
    "SELECT 1 AS ok FROM pg_settings WHERE name = 'restrict_nonsystem_relation_kind'",
  );
  if (knows.length === 0) ctx.skip('A server from before August 2024.');
  sent = [];
  await engine().delete('1', 'delete', { dryRun: false });
  await engine().delete('2', 'delete', { dryRun: true });
  const begins = sent.filter((t) => t.startsWith('BEGIN')).length;
  expect(begins).toBeGreaterThan(1);
  expect(sent.filter((t) => t.includes('restrict_nonsystem_relation_kind'))).toHaveLength(begins);
});
