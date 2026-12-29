/**
 * "Complete" may be said only when no place is left over. This database has every kind of relation and
 * every type the server knows, and the list of the run is held against `pg_class` and `pg_attribute`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
  type UncoveredTable,
} from '../../src/engine/index.js';
import pg from 'pg';
import { accountFor } from '../../src/engine/account.js';
import { applyConfig, introspect } from '../../src/engine/catalog.js';
import type { ToLook } from '../../src/engine/looking.js';
import { readSurroundings } from '../../src/engine/scope.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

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

const engine = (yaml = '', at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', at = url): Promise<DeleteResult> =>
  engine(yaml, at).delete('1', 'delete', { dryRun: true });
const open = (r: { uncovered?: UncoveredTable[] }, table: string): UncoveredTable[] =>
  (r.uncovered ?? []).filter((u) => u.table === table && u.settled !== true);

const K = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text UNIQUE, telefon text);
  INSERT INTO klienci VALUES (1, 'Anna', 'anna.kowalska@example.pl', '+48 600 123 456'), (2, 'Bob', 'bob@example.pl', '501 222 333'), (3, 'Cela', 'cela@example.pl', NULL), (4, 'Dana', 'dana@example.pl', NULL);`;
const HER = 'anna.kowalska@example.pl';

/** Every column of every relation that is no system table, as the server has them. */
const COLUMNS = `SELECT CASE WHEN n.nspname = 'public' THEN '' ELSE n.nspname || '.' END || c.relname || '.' || a.attname AS c
   FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind NOT IN ('i', 'I', 'S', 't', 'c') AND a.attnum > 0 AND NOT a.attisdropped
    AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_' ORDER BY 1`;
const inList = (r: Pick<DeleteResult, 'looked'>): string[] =>
  (r.looked ?? []).flatMap((t) => t.columns.map((c) => `${t.table}.${c.name}`)).sort();
const sorted = async (at = url): Promise<string[]> =>
  (await sql<{ c: string }>(at, COLUMNS)).map((x) => x.c).sort();

describe('every place of the database is in the list', () => {
  it('every type the server has, and types of the shop', async () => {
    await sql(
      url,
      `${K} CREATE TYPE stan AS ENUM ('a', 'b'); CREATE TYPE adres AS (ulica text, mail text); CREATE DOMAIN poczta AS text CHECK (VALUE <> '');
       CREATE TYPE zakres AS RANGE (subtype = text);`,
    );
    const types = await sql<{ n: string }>(
      url,
      `SELECT format_type(t.oid, NULL) AS n FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE t.typtype IN ('b', 'd', 'e', 'c', 'r', 'm') AND t.typrelid NOT IN (SELECT oid FROM pg_class WHERE relkind <> 'c')
          AND n.nspname IN ('pg_catalog', 'public') AND t.typname !~ '^_?(?:pg_|aclitem|gtsvector|unknown|cstring)' AND t.typname NOT IN ('char', '_char', 'refcursor', '_refcursor')
        ORDER BY 1`,
    );
    expect(types.length).toBeGreaterThan(100);
    const refused: string[] = [];
    for (const [i, { n }] of types.entries())
      // A row, without a value: a table without any is named as empty and not looked into.
      await sql(
        url,
        `CREATE TABLE typ_${i} (id int PRIMARY KEY, wartosc ${n}); INSERT INTO typ_${i} (id) VALUES (1);`,
      ).catch(() => refused.push(n));
    expect(refused).toEqual([]);
    const r = await plan();
    expect(inList(r)).toEqual(await sorted());
    // No type is a riddle to the program, and what it cannot look into is open.
    const states = new Map<string, Set<string>>();
    for (const [i, { n }] of types.entries()) {
      const state = r.looked
        ?.find((t) => t.table === `typ_${i}`)
        ?.columns.find((c) => c.name === 'wartosc')?.state;
      states.set(state ?? 'missing', (states.get(state ?? 'missing') ?? new Set()).add(n));
    }
    expect([...states.keys()].sort()).toEqual(['no_value', 'open', 'searched']);
    expect([...(states.get('open') ?? [])].sort()).toEqual(['bytea', 'bytea[]']);
    for (const n of ['bytea', 'bytea[]']) {
      const table = `typ_${types.findIndex((t) => t.n === n)}`;
      expect([n, open(r, table)]).toEqual([
        n,
        [{ table, reason: 'not_searched', columns: ['wartosc'], why: 'type' }],
      ]);
    }
    for (const n of [
      'text',
      'jsonb',
      'text[]',
      'adres',
      'poczta',
      'zakres',
      'adres[]',
      'name',
      'tsvector',
      'uuid',
    ])
      expect([n, states.get('searched')?.has(n)]).toEqual([n, true]);
  }, 120_000);

  it('every kind of relation, and her address in each of them is named', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA crm; CREATE TYPE adres AS (ulica text, mail text);
       CREATE TABLE zwykla (id int PRIMARY KEY, tresc text); INSERT INTO zwykla VALUES (1, '${HER}');
       CREATE UNLOGGED TABLE niezapisywana (id int PRIMARY KEY, tresc text); INSERT INTO niezapisywana VALUES (1, '${HER}');
       CREATE TABLE zlozona (id int PRIMARY KEY, kto adres); INSERT INTO zlozona VALUES (1, ROW('x', '${HER}'));
       CREATE TABLE dzielona (id int, rok int, tresc text) PARTITION BY LIST (rok); CREATE TABLE dzielona_24 PARTITION OF dzielona FOR VALUES IN (2024); INSERT INTO dzielona VALUES (1, 2024, '${HER}');
       CREATE TABLE przodek (id int, tresc text); CREATE TABLE potomek (wlasna text) INHERITS (przodek); INSERT INTO potomek VALUES (1, 'x', '${HER}');
       CREATE TABLE bez_klucza (tresc text); INSERT INTO bez_klucza VALUES ('${HER}');
       CREATE TABLE crm.notatki (id int PRIMARY KEY, tresc text); INSERT INTO crm.notatki VALUES (1, '${HER}');
       CREATE MATERIALIZED VIEW raport AS SELECT * FROM zwykla; CREATE MATERIALIZED VIEW crm.raport AS SELECT * FROM zwykla;
       CREATE MATERIALIZED VIEW pusty AS SELECT * FROM zwykla WITH NO DATA; CREATE VIEW widok AS SELECT * FROM zwykla;`,
    );
    const r = await plan();
    expect(inList(r)).toEqual(await sorted());
    for (const table of [
      'zwykla',
      'niezapisywana',
      'zlozona',
      'dzielona',
      'potomek',
      'bez_klucza',
      'crm.notatki',
      'raport',
      'crm.raport',
    ])
      expect([table, open(r, table).map((u) => u.rows)]).toEqual([table, [1]]);
    expect((await engine().export('1', { dryRun: true })).complete).toBe(false);
  });

  it('a relation without rights, and one on another server: open, and one decision settles it', async () => {
    await sql(
      url,
      `${K} CREATE TABLE tajna (id int PRIMARY KEY, tresc text); CREATE MATERIALIZED VIEW tajny_raport AS SELECT * FROM tajna;
       CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic; CREATE FOREIGN TABLE zdalna (id int, tresc text) SERVER daleko;`,
    );
    const settledWith = (source: string): string =>
      `unrelatedTables: { zdalna: { reason: 'x', ${source}columns: [id, tresc] }, tajny_raport: { reason: 'x', columns: [id, tresc] } }\n`;
    const r = await plan();
    const source = open(r, 'zdalna')[0]?.source ?? '';
    expect(source).toMatch(/^daleko#[0-9a-f]{16}$/);
    expect(open(r, 'zdalna')).toEqual([
      { table: 'zdalna', reason: 'not_searched', columns: ['id', 'tresc'], why: 'foreign', source },
    ]);
    expect(open(await plan(settledWith(`source: '${source}', `)), 'zdalna')).toEqual([]);
    // Without the place it leads to, nobody can tell whether it is still the same one.
    expect(open(await plan(settledWith('')), 'zdalna')).toHaveLength(1);
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        const q = await plan('', at);
        expect(inList(q)).toEqual(await sorted(at));
        expect(open(q, 'tajny_raport')).toEqual([
          {
            table: 'tajny_raport',
            reason: 'not_searched',
            columns: ['id', 'tresc'],
            why: 'no_rights',
          },
        ]);
        expect(q.sideEffects).toContainEqual({ table: 'tajna', cause: 'no_rights', rows: null });
      },
    );
  });

  it('a table on another server is never read, because some of them start a program', async () => {
    await sql(
      url,
      `${K} CREATE FOREIGN DATA WRAPPER nic; CREATE SERVER daleko FOREIGN DATA WRAPPER nic; CREATE FOREIGN TABLE zdalna (id int, email text) SERVER daleko OPTIONS (program 'nic');`,
    );
    const sent: string[] = [];
    const plain = Reflect.get(pg.Client.prototype, 'query') as (...a: unknown[]) => unknown;
    Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
      const first = args[0] as string | { text?: string };
      sent.push(typeof first === 'string' ? first : (first.text ?? ''));
      return plain.apply(this, args);
    });
    try {
      await plan();
      await engine().export('1', { dryRun: true });
      await engine().delete('1', 'delete', { dryRun: false });
    } finally {
      Reflect.set(pg.Client.prototype, 'query', plain);
    }
    expect(sent.some((t) => t.includes('"klienci"'))).toBe(true);
    // Our statements name a table only with its schema and in quotes.
    expect(sent.filter((t) => /"zdalna"/.test(t))).toEqual([]);
  });

  it('a list with a hole is open by itself', async () => {
    await sql(
      url,
      `${K} CREATE TABLE pliki (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), plik bytea);`,
    );
    const states = (await plan()).looked?.find((t) => t.table === 'pliki')?.columns;
    expect(states).toEqual([
      { name: 'id', state: 'searched' },
      { name: 'klient_id', state: 'key' },
      { name: 'plik', state: 'owned' },
    ]);
  });
});

describe('the cases that were called complete', () => {
  it('a materialized view over a table that is not hers, whose source is gone', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zdarzenia (id int PRIMARY KEY, linia text); INSERT INTO zdarzenia VALUES (1, 'mail to ${HER}');
       CREATE MATERIALIZED VIEW raport AS SELECT * FROM zdarzenia; DELETE FROM zdarzenia;`,
    );
    expect(open(await plan(), 'raport')).toEqual([
      {
        table: 'raport',
        reason: 'materialized_view',
        columns: ['linia'],
        values: ['linia'],
        rows: 1,
      },
    ]);
    expect((await engine().export('1', { dryRun: true })).complete).toBe(false);
    await sql(url, 'REFRESH MATERIALIZED VIEW raport');
    expect(open(await plan(), 'raport')).toEqual([]);
    expect((await engine().export('1', { dryRun: true })).complete).toBe(true);
  });

  it('a view that repeats her own rows: named once for a deletion, no gap in a copy', async () => {
    await sql(url, `${K} CREATE MATERIALIZED VIEW adresy AS SELECT id, email FROM klienci;`);
    const r = await plan();
    expect(open(r, 'adresy')).toEqual([]);
    expect(r.sideEffects).toContainEqual({
      table: 'adresy',
      cause: 'materialized_view',
      rows: null,
    });
    expect((await engine().export('1', { dryRun: true })).complete).toBe(true);
  });

  it.each(['email_faktury', 'faktura_email', 'mail_faktura', 'do_wysylki', 'x'])(
    'the address of one order in a column called %s',
    async (column) => {
      await sql(
        url,
        `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), ${column} text); INSERT INTO zamowienia VALUES (1, 1, 'adres1.anny@firma-anny.pl'), (2, 2, 'inny@example.pl');
         CREATE TABLE wysylki_log (id int PRIMARY KEY, linia text); INSERT INTO wysylki_log VALUES (1, 'faktura wysłana do adres1.anny@firma-anny.pl'), (2, 'do inny@example.pl');`,
      );
      expect(open(await plan(), 'wysylki_log')).toMatchObject([{ columns: ['linia'], rows: 1 }]);
    },
  );

  it.each(['nr_telefonu', 'tel_kontaktowy', 'uwaga'])(
    'the phone of one order in %s',
    async (column) => {
      await sql(
        url,
        `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), ${column} text); INSERT INTO zamowienia VALUES (1, 1, '+48 700 800 900');
       CREATE TABLE sms (id int PRIMARY KEY, linia text); INSERT INTO sms VALUES (1, 'wysłano na 700-800-900');`,
      );
      expect(open(await plan(), 'sms')).toMatchObject([{ columns: ['linia'], rows: 1 }]);
    },
  );

  it('the address of the shop in rows of many people is not hers, and that is said', async () => {
    await sql(
      url,
      `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), obsluga text, dom text);
       INSERT INTO zamowienia VALUES (1, 1, 'biuro@sklep.pl', 'dom@example.pl'), (2, 2, 'biuro@sklep.pl', 'dom@example.pl'), (3, 3, 'biuro@sklep.pl', NULL);
       CREATE TABLE log (id int PRIMARY KEY, linia text); INSERT INTO log VALUES (1, 'od biuro@sklep.pl'), (2, 'do dom@example.pl');`,
    );
    const r = await plan();
    // Shared by two people of one house it is still looked for.
    expect(open(r, 'log')).toMatchObject([{ columns: ['linia'], rows: 1 }]);
    expect(r.shopWide).toEqual([{ table: 'zamowienia', column: 'obsluga', values: 1 }]);
  });

  it.each(['uwagi', 'numer', 'dane'])(
    'a row that says only "1" beside her address in column %s is not hers, also after a yes',
    async (column) => {
      await sql(
        url,
        `${K} CREATE TABLE wpisy (id int PRIMARY KEY, ${column} text); INSERT INTO wpisy VALUES (1, 'pisała ${HER}'), (2, '1'), (3, ' 1 '), (4, 'x');`,
      );
      expect(open(await plan(), 'wpisy')).toMatchObject([{ columns: [column], rows: 1 }]);
      await engine().delete('1', 'delete', {
        dryRun: false,
        places: [{ table: 'wpisy', column, answer: 'hers' }],
      });
      expect((await sql(url, 'SELECT id FROM wpisy ORDER BY id')).map((x) => x.id)).toEqual([
        2, 3, 4,
      ]);
    },
  );

  it('her address in the row of another customer: named, and that customer is never offered for deletion', async () => {
    await sql(
      url,
      `${K} ALTER TABLE klienci ADD COLUMN uwagi text; UPDATE klienci SET uwagi = 'poleciła ${HER}' WHERE id = 2;`,
    );
    expect(open(await plan(), 'klienci')).toMatchObject([
      { columns: ['uwagi'], rows: 1, people: true },
    ]);
    const done = await engine().delete('1', 'delete', {
      dryRun: false,
      places: [{ table: 'klienci', column: 'uwagi', answer: 'hers' }],
    });
    expect(open(done, 'klienci')).toMatchObject([{ rows: 1, people: true }]);
    expect((await sql(url, 'SELECT id FROM klienci ORDER BY id')).map((x) => x.id)).toEqual([
      2, 3, 4,
    ]);
  });
});

describe('a table that the time limit left out', () => {
  it.each(['public', 'crm'])(
    'is named for that, also where its names alone would raise a question (%s)',
    async (schema) => {
      await sql(
        url,
        `${K} CREATE SCHEMA IF NOT EXISTS ${schema}; CREATE TABLE ${schema}.zdarzenia (id int PRIMARY KEY, email text, klient_uwagi text, dane jsonb);
         INSERT INTO ${schema}.zdarzenia SELECT g, 'x' || g || '@example.org', repeat('wpis ', 300), '{}' FROM generate_series(1, 4000) g;
         CREATE TABLE ${schema}.a_wczesniej AS SELECT * FROM ${schema}.zdarzenia;`,
      );
      const name = schema === 'public' ? 'zdarzenia' : 'crm.zdarzenia';
      const r = await plan('connection: { searchTimeoutMs: 1 }\n');
      expect(open(r, name)).toEqual([{ table: name, reason: 'not_searched', why: 'time' }]);
      expect(
        r.looked?.find((t) => t.table === name)?.columns.map((c) => [c.name, c.state]),
      ).toEqual(['id', 'email', 'klient_uwagi', 'dane'].map((c) => [c, 'open']));
      expect(
        (await engine('connection: { searchTimeoutMs: 1 }\n').export('1', { dryRun: true }))
          .complete,
      ).toBe(false);
      expect(open(await plan(), name).some((u) => u.why === 'time')).toBe(false);
    },
  );
});

it('a table of another schema that is called like hers and is empty is no question', async () => {
  // pg_partman keeps such a template beside every table it divides, and it never gets a row.
  await sql(
    url,
    `${K} CREATE SCHEMA partman; CREATE TABLE partman.template_public_zamowienia (id int, klient_id int, email text);`,
  );
  const r = await plan();
  expect(open(r, 'partman.template_public_zamowienia')).toEqual([]);
  expect(inList(r)).toEqual(await sorted());
  expect((await engine().export('1', { dryRun: true })).complete).toBe(true);
  await sql(url, 'INSERT INTO partman.template_public_zamowienia VALUES (1, 1, NULL)');
  expect(open(await plan(), 'partman.template_public_zamowienia')).toMatchObject([
    { reason: 'other_schema' },
  ]);
});

describe('the list itself', () => {
  it('a column that no part of the search claims is left over, and that is open', async () => {
    await sql(url, `${K} CREATE TABLE dziennik (id int PRIMARY KEY, linia text, kiedy date);`);
    // Whoever pasted such a line for a text has not looked there either.
    const { config } = parseConnectorConfig(
      "version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { dziennik: { notSearched: [{ column: linia, reason: 'x' }] } }\n",
      CONNECTOR_YAML,
    );
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const w = {
        catalog: applyConfig(await introspect(client, 'public'), config),
        config,
        around: await readSurroundings(client, 'public'),
        known: new Map(),
      } as unknown as ToLook;
      const all = new Map([
        ['klienci', new Set(['id', 'imie', 'email', 'telefon'])],
        ['dziennik', new Set(['id'])],
      ]);
      const r = await accountFor(client, w, all, []);
      expect(r.left).toEqual([
        { table: 'dziennik', reason: 'not_searched', columns: ['linia'], why: 'unknown' },
      ]);
    } finally {
      await client.end();
    }
  });
});

describe('the code of a plan goes by names', () => {
  const SHOP = `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), n int DEFAULT 7 CHECK (n > 0)); INSERT INTO zamowienia VALUES (1, 1, 5);
    CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN OLD; END$$; CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();
    CREATE INDEX ON zamowienia ((n + 1)); CREATE FUNCTION plus(int, int) RETURNS int LANGUAGE sql AS 'SELECT $1 + $2'; CREATE OPERATOR ## (FUNCTION = plus, LEFTARG = int, RIGHTARG = int);
    CREATE RULE r AS ON UPDATE TO zamowienia WHERE OLD.n < 0 DO INSTEAD NOTHING; CREATE VIEW v AS SELECT n FROM zamowienia;`;

  it('the same database made twice, once with other ids and places of columns', async () => {
    await sql(url, SHOP);
    const a = (await plan()).plan?.schema;
    url = await harness.newDatabase();
    // As after a dump and a restore: other ids, and a dropped column is gone for good.
    await sql(
      url,
      `CREATE TABLE zajmuje (a int, b text); CREATE FUNCTION zajmuje() RETURNS int LANGUAGE sql AS 'SELECT 1'; DROP TABLE zajmuje; DROP FUNCTION zajmuje;
       ${SHOP.replace('(id int PRIMARY KEY, klient_id', '(stara text, id int PRIMARY KEY, klient_id').replace('INSERT INTO zamowienia VALUES', 'ALTER TABLE zamowienia DROP COLUMN stara; INSERT INTO zamowienia VALUES')}`,
    );
    expect((await plan()).plan?.schema).toBe(a);
    await sql(
      url,
      'CREATE OR REPLACE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NULL; END$$',
    );
    expect((await plan()).plan?.schema).not.toBe(a);
  });
});
