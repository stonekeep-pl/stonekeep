/**
 * Findings of the attack on PostgreSQL 16 (20.12.2026), by their numbers, each with its schema.
 * Person 1 asks; whatever is called `k2` belongs to somebody else and has to stay as it is.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  withDecisions,
  type DeleteResult,
  type ExportManifest,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-cloud-'));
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

const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = ''): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun: true });
const run = (yaml = ''): Promise<DeleteResult> =>
  engine(yaml).delete('1', 'delete', { dryRun: false });
const rows = (query: string): Promise<Record<string, unknown>[]> => sql(url, query);
const stopped = (reason: string): unknown => expect.objectContaining({ reason });
const causes = (r: DeleteResult): string[] =>
  (r.refusals ?? []).map((f) => `${f.table} ${f.cause}`);
let n = 0;
const copy = async (yaml = '') => {
  const file = join(dir, `copy-${++n}.zip`);
  const r = await engine(yaml).export('1', { outFile: file });
  const zip = unzipSync(readFileSync(file));
  return {
    r,
    zip,
    manifest: JSON.parse(strFromU8(zip['manifest.json'] ?? new Uint8Array())) as ExportManifest,
    text: Object.values(zip)
      .map((f) => strFromU8(f))
      .join('\n'),
  };
};
const K = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');`;

describe('1. the copy is for one person', () => {
  const TWO = `CREATE TABLE klienci (id int NOT NULL, imie text, email text);
    INSERT INTO klienci VALUES (1, 'Anna', 'anna@example.test'), (1, 'Jan', 'jan@example.test');`;

  it('a key that names two people is refused, as a deletion refuses it', async () => {
    await sql(url, TWO);
    for (const dryRun of [true, false])
      await expect(
        engine().export('1', { dryRun, ...(dryRun ? {} : { outFile: join(dir, 'never.zip') }) }),
      ).rejects.toEqual(stopped('subject_not_unique'));
    expect(() => readFileSync(join(dir, 'never.zip'))).toThrow();
  });

  it('the same through a table that inherits', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int NOT NULL, imie text); INSERT INTO klienci VALUES (1, 'Anna');
       CREATE TABLE klienci_firmowi (nip text) INHERITS (klienci); INSERT INTO klienci_firmowi VALUES (1, 'firma 1', '123');`,
    );
    await expect(engine().export('1', { dryRun: true })).rejects.toEqual(
      stopped('subject_not_unique'),
    );
  });

  it('a row that lives in an inheriting table has columns the copy does not: not complete', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int NOT NULL, imie text); INSERT INTO klienci VALUES (2, 'k2');
       CREATE TABLE klienci_firmowi (nip text) INHERITS (klienci); INSERT INTO klienci_firmowi VALUES (1, 'firma 1', '123');`,
    );
    const named = { table: 'klienci_firmowi', reason: 'inherited', rows: 1 };
    const { r } = await copy();
    expect(r.complete).toBe(false);
    expect(r.uncovered).toContainEqual(named);
    // Also when somebody once said that the table has nothing to do with people: her row is in it.
    const settled = await copy(
      'unrelatedTables: { klienci_firmowi: { reason: x, columns: [id, imie, nip] } }\n',
    );
    expect(settled.r.complete).toBe(false);
    expect(settled.r.uncovered).toEqual([named]);
  });

  it('a breach counts both people behind one key', async () => {
    await sql(
      url,
      `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opis text); INSERT INTO zamowienia VALUES (1, 1, 'x');`,
    );
    const r = await engine(
      'tables: { zamowienia: { foreignKeys: [{ column: klient_id, references: klienci.id }] } }\n',
    ).assessBreach(['klienci', 'zamowienia']);
    expect(r.tables.map((x) => [x.table, x.subjects])).toEqual([
      ['klienci', 2],
      ['zamowienia', 2],
    ]);
  });

  it('a key that names nobody is refused too (finding 11)', async () => {
    await sql(url, K);
    await expect(engine().export('7', { dryRun: true })).rejects.toEqual(
      stopped('subject_not_found'),
    );
  });
});

describe('2 and 3. what a trigger does beside rows is seen before COMMIT, or refused before the start', () => {
  const ORDERS = `${K}
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text);
    INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'y');
    CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (1, 'of k2');`;
  const trigger = (body: string, when = 'AFTER DELETE ON zamowienia FOR EACH ROW'): string =>
    `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body}; RETURN OLD; END$$;
     CREATE TRIGGER t ${when} EXECUTE FUNCTION w();`;
  const untouched = async (): Promise<void> => {
    expect(await rows('SELECT tresc FROM notatki')).toEqual([{ tresc: 'of k2' }]);
    expect(await rows('SELECT opis FROM zamowienia ORDER BY id')).toEqual([
      { opis: 'x' },
      { opis: 'y' },
    ]);
  };

  it.each([
    ['TRUNCATE', 'TRUNCATE notatki', undefined],
    ['DROP TABLE', 'DROP TABLE notatki', undefined],
    ['a new column', 'ALTER TABLE notatki ADD COLUMN x int', undefined],
    [
      'a rewrite of another column',
      'ALTER TABLE zamowienia ALTER COLUMN opis TYPE text USING NULL',
      'AFTER DELETE ON klienci FOR EACH STATEMENT',
    ],
    ['a function', "CREATE FUNCTION nowa() RETURNS int LANGUAGE sql AS 'SELECT 1'", undefined],
  ])('%s inside a trigger ends in a rollback', async (_name, body, when) => {
    await sql(url, `${ORDERS} ${trigger(body, when)}`);
    await expect(run()).rejects.toEqual(stopped('unplanned_change'));
    await untouched();
  });

  it('also TRUNCATE in a trigger that a person accepted for its table', async () => {
    await sql(url, `${ORDERS} ${trigger('TRUNCATE notatki')}`);
    await expect(
      run(
        "retentionApprovals:\n  - { connector: postgres, resource: 'trigger-table:notatki', reference: x, approvedBy: IOD, approvedOn: 2026-01-01 }\n",
      ),
    ).rejects.toEqual(stopped('unplanned_change'));
    await untouched();
  });

  it('a large object that a trigger unlinks is refused before the start, by the name of the function', async () => {
    await sql(
      url,
      `${K} CREATE TABLE skany (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id) ON DELETE CASCADE, plik oid);
       SELECT lo_from_bytea(424242, 'scan'::bytea); INSERT INTO skany VALUES (1, 1, 424242), (2, 2, 424242);
       CREATE FUNCTION sprzataj() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM lo_unlink(OLD.plik); RETURN OLD; END$$;
       CREATE TRIGGER t BEFORE DELETE ON skany FOR EACH ROW EXECUTE FUNCTION sprzataj();`,
    );
    const r = await plan();
    expect(r.refusals).toContainEqual(
      expect.objectContaining({ table: 'skany', cause: 'unseen_function', function: 'sprzataj' }),
    );
    await expect(run()).rejects.toEqual(stopped('scope_refused'));
    expect(await rows('SELECT oid::int AS o FROM pg_largeobject_metadata')).toEqual([
      { o: 424242 },
    ]);
    const accepted =
      "retentionApprovals:\n  - { connector: postgres, resource: 'trigger-function:sprzataj', reference: x, approvedBy: IOD, approvedOn: 2026-01-01 }\n";
    expect(causes(await plan(accepted))).toEqual([]);
  });

  it('a large object unlinked under a name nobody can read beforehand is seen before COMMIT', async () => {
    const scans = async (): Promise<unknown> => [
      await rows('SELECT oid::int AS o FROM pg_largeobject_metadata ORDER BY 1'),
      await rows("SELECT convert_from(lo_get(424242), 'UTF8') AS scan"),
      await rows('SELECT id FROM skany ORDER BY id'),
    ];
    await sql(
      url,
      `${K} CREATE TABLE skany (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), plik oid);
       SELECT lo_from_bytea(424242, 'scan'::bytea); INSERT INTO skany VALUES (1, 1, 424242), (2, 2, 424242);
       CREATE FUNCTION po_cichu() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN EXECUTE 'SELECT lo_' || 'unlink($1)' USING OLD.plik; RETURN OLD; END$$;
       CREATE TRIGGER t BEFORE DELETE ON skany FOR EACH ROW EXECUTE FUNCTION po_cichu();`,
    );
    const before = await scans();
    // As an administrator, who may start programs, such a function is refused before the start.
    expect(causes(await plan())).toEqual(['skany unseen_function']);
    await asRole(
      harness,
      url,
      (role) =>
        `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role}; ALTER LARGE OBJECT 424242 OWNER TO ${role};`,
      async (at) => {
        const program = new PostgresConnector({
          config: parseConnectorConfig(
            'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
            CONNECTOR_YAML,
          ).config,
          url: at,
          pii: { ...pii, datamap: undefined },
        });
        expect(causes(await program.delete('1', 'delete', { dryRun: true }))).toEqual([]);
        await expect(program.delete('1', 'delete', { dryRun: false })).rejects.toMatchObject({
          reason: 'unplanned_change',
          message: expect.stringContaining('large objects') as string,
        });
        expect(await scans()).toEqual(before);
      },
    );
  });

  it('a language that is not trusted is refused by its name in the catalog', async () => {
    await sql(
      url,
      `${ORDERS} ${trigger('NULL')} CREATE LANGUAGE obcy HANDLER plpgsql_call_handler INLINE plpgsql_inline_handler VALIDATOR plpgsql_validator;
       CREATE FUNCTION obca() RETURNS trigger LANGUAGE obcy AS $$BEGIN RETURN OLD; END$$;
       CREATE TRIGGER t2 AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION obca();`,
    );
    expect((await plan()).refusals).toEqual([
      expect.objectContaining({ cause: 'unseen_function', function: 'obca' }),
    ]);
  });

  it('a function that calls another one is looked into as well; an ordinary audit trigger is not refused', async () => {
    await sql(
      url,
      `${ORDERS} CREATE FUNCTION gleboko(o oid) RETURNS void LANGUAGE plpgsql AS $$BEGIN PERFORM lo_unlink(o); END$$;
       ${trigger('PERFORM gleboko(1)')}`,
    );
    expect(causes(await plan())).toEqual(['zamowienia unseen_function']);
    await sql(
      url,
      'CREATE OR REPLACE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW := NULL; RETURN OLD; END$$;',
    );
    expect(causes(await plan())).toEqual([]);
  });
});

describe('5 and 6. links of other people', () => {
  it('an invoice of somebody else keeps its link when the note it points at stays', async () => {
    await sql(
      url,
      `${K} CREATE TABLE notatki (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text); INSERT INTO notatki VALUES (6, 1, 'note of k1');
       CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), notatki_id int REFERENCES notatki (id) ON DELETE SET NULL, opis text);
       INSERT INTO faktury VALUES (5, 1, NULL, 'invoice of k1'), (6, 2, 6, 'invoice of k2');`,
    );
    await run(
      'tables: { faktury: { retain: { reason: x } }, notatki: { sharedRows: { action: keep, reason: x } } }\n',
    );
    expect(await rows('SELECT id, klient_id, notatki_id FROM faktury ORDER BY id')).toEqual([
      { id: 5, klient_id: null, notatki_id: null },
      { id: 6, klient_id: 2, notatki_id: 6 },
    ]);
    expect(await rows('SELECT id FROM notatki')).toEqual([{ id: 6 }]);
  });

  it('a soft delete that keeps the rows: everything is rolled back, also the links', async () => {
    await sql(
      url,
      `${K} CREATE TABLE posty (id int PRIMARY KEY, klient_id int REFERENCES klienci (id) ON DELETE SET NULL, rodzic_id int REFERENCES posty (id) ON DELETE CASCADE, usuniety bool NOT NULL DEFAULT false, opis text);
       INSERT INTO posty VALUES (3, 1, NULL, false, 'post of k1'), (5, 2, 3, false, 'reply of k2');
       CREATE FUNCTION miekko() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE posty SET usuniety = true WHERE id = OLD.id; RETURN NULL; END$$;
       CREATE TRIGGER t BEFORE DELETE ON posty FOR EACH ROW EXECUTE FUNCTION miekko();`,
    );
    await expect(
      run('tables: { posty: { sharedRows: { action: delete, reason: x } } }\n'),
    ).rejects.toEqual(stopped('rows_stayed'));
    expect(await rows('SELECT id, klient_id, rodzic_id, usuniety FROM posty ORDER BY id')).toEqual([
      { id: 3, klient_id: 1, rodzic_id: null, usuniety: false },
      { id: 5, klient_id: 2, rodzic_id: 3, usuniety: false },
    ]);
    expect(await rows('SELECT id FROM klienci ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

describe('8. "done" means that her own values were looked for', () => {
  const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text UNIQUE, telefon text, pesel text);
    INSERT INTO klienci VALUES (1, 'k1', 'anna@example.test', '+48 600 100 200', '44051401359'), (2, 'k2', 'bob@example.test', NULL, NULL);`;

  it.each([
    ['an e-mail', "'Anna@example.test'"],
    ['a phone written in another way', "'600-100-200'"],
    ['an identifying number', "'44051401359'"],
  ])('%s in a key/value table keeps the request open, without the value', async (_name, value) => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE meta (id int PRIMARY KEY, klucz text, wartosc text); INSERT INTO meta VALUES (1, 'x', ${value}), (2, 'x', 'bob@example.test');`,
    );
    const r = await run();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'meta', columns: ['wartosc'], rows: 1 }),
    );
    expect(JSON.stringify(r)).not.toContain(value.slice(1, -1));
    expect((await rows('SELECT id FROM meta')).length).toBe(2);
  });

  const meta = (value: string): string =>
    `${PEOPLE} CREATE TABLE meta (id int PRIMARY KEY, klucz text, wartosc text);
     INSERT INTO meta VALUES (1, '_billing_address_index', '${value}'), (2, '_billing_address_index', 'Jan Kowal Polna 1 Gdynia bob@example.test 601 200 300');`;
  const found = async (yaml = ''): Promise<unknown> =>
    (await plan(yaml)).uncovered?.find((u) => u.table === 'meta');

  it.each([
    [
      'the index WooCommerce writes for every order',
      'Anna Nowak Polna 1 00-950 Warszawa anna@example.test 600100200',
    ],
    ['only her e-mail, in another case and at the end of a sentence', 'Pisz na ANNA@Example.test.'],
    ['only her phone, with a prefix and dashes', 'tel. +48 600-100-200, po 17'],
    ['JSON', '{"billing":{"email":"anna@example.test"}}'],
    ['an identifying number inside a sentence', 'PESEL: 44051401359 (dowod)'],
  ])('inside a longer text: %s', async (_name, value) => {
    await sql(url, meta(value));
    expect(await found()).toMatchObject({ columns: ['wartosc'], values: ['wartosc'], rows: 1 });
  });

  it.each([
    ['the address of somebody else that ends like hers', 'hanna@example.test'],
    ['an address that goes on', 'anna@example.test.pl'],
    ['a longer number', '9144051401359 i 1600100200'],
    ['her first name and her town', 'k1, Warszawa'],
  ])('is not taken for her: %s', async (_name, value) => {
    await sql(url, meta(value));
    expect(await found()).toBeUndefined();
  });

  it('a phone two people share says nothing about her alone', async () => {
    await sql(
      url,
      `${meta('dom 600 100 200')} UPDATE klienci SET telefon = '600100200' WHERE id = 2;`,
    );
    expect(await found()).toBeUndefined();
  });

  it('"never the number of a person" does not hide her e-mail in the same column', async () => {
    await sql(url, meta('anna@example.test'));
    const never = "tables: { meta: { notPerson: [{ column: wartosc, reason: 'x' }] } }\n";
    expect(await found(never)).toMatchObject({ columns: ['wartosc'], values: ['wartosc'] });
  });

  it('in a column of JSON, and in the copy as well', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE zdarzenia (id int PRIMARY KEY, dane jsonb); INSERT INTO zdarzenia VALUES (1, '{"kto": "anna@example.test"}'), (2, '{}');`,
    );
    expect((await plan()).uncovered).toContainEqual(
      expect.objectContaining({ table: 'zdarzenia' }),
    );
    expect((await copy()).r.complete).toBe(false);
  });

  it('a search that ran out of time says so and keeps the request open', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE dziennik (id int PRIMARY KEY, wpis text); INSERT INTO dziennik SELECT g, repeat('x', 200) FROM generate_series(1, 20000) g;`,
    );
    const r = await plan('connection: { searchTimeoutMs: 1 }\n');
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'dziennik', reason: 'not_searched' }),
    );
  });
});

it('10. the copy is planned and read in one moment: a second person written in between is not in it unnamed', async () => {
  await sql(
    url,
    `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), polecony_id int REFERENCES klienci (id), opis text);
     INSERT INTO zamowienia VALUES (1, 1, NULL, 'x');`,
  );
  // The shop writes right before the transaction of the copy begins, after whatever came earlier.
  const plain = Reflect.get(pg.Client.prototype, 'query') as (
    ...args: unknown[]
  ) => Promise<unknown>;
  Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
    if (typeof args[0] === 'string' && args[0].startsWith('BEGIN'))
      await plain.call(this, 'UPDATE zamowienia SET polecony_id = 2');
    return plain.apply(this, args);
  });
  try {
    const r = await engine().export('1', { dryRun: true });
    expect(r.decisions).toEqual([
      { kind: 'copy', table: 'zamowienia', column: 'polecony_id', rows: 1, why: 'names_other' },
    ]);
  } finally {
    Reflect.set(pg.Client.prototype, 'query', plain);
  }
});

describe('4. every link counts, not only a declared key to another table', () => {
  it('a reply to the ticket of somebody else in the same table is asked about', async () => {
    await sql(
      url,
      `${K} CREATE TABLE tickets (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), rodzic_id int REFERENCES tickets (id), opis text);
       INSERT INTO tickets VALUES (1, 2, NULL, 'k2 asks'), (2, 1, 1, 'k1 answers k2');`,
    );
    const r = await plan();
    expect(r.decisions).toContainEqual(
      expect.objectContaining({ kind: 'shared', table: 'tickets', rows: 1, keys: ['rodzic_id'] }),
    );
    expect((await copy()).r.alsoOthers).toContainEqual({
      table: 'tickets',
      rows: 1,
      columns: ['rodzic_id'],
    });
  });

  it.each([
    ['another schema', 'REFERENCES inne.watki (id)', 'CREATE SCHEMA inne;', 'inne.watki'],
    ['an undeclared link', '', '', 'watki'],
  ])('a thread in %s', async (_name, key, before, table) => {
    await sql(
      url,
      `${K} ${before} CREATE TABLE ${table} (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), tytul text);
       CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), watek_id int ${key}, opis text);
       INSERT INTO ${table} VALUES (1, 2, 'thread of k2'); INSERT INTO wpisy VALUES (1, 1, 1, 'k1 writes to k2'), (2, 1, NULL, 'alone');`,
    );
    expect((await plan()).decisions).toContainEqual(
      expect.objectContaining({ kind: 'shared', table: 'wpisy', rows: 1, keys: ['watek_id'] }),
    );
    expect((await copy()).r.alsoOthers).toContainEqual({
      table: 'wpisy',
      rows: 1,
      columns: ['watek_id'],
    });
  });
});

it('7. clearing shared rows names the rows below that are cleared too', async () => {
  await sql(
    url,
    `${K} CREATE TABLE zwroty (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), drugi_klient_id int REFERENCES klienci (id), opis text); INSERT INTO zwroty VALUES (3, 1, 2, 'x');
     CREATE TABLE zamowienia (id int PRIMARY KEY, zwroty_id int REFERENCES zwroty (id), opis text); INSERT INTO zamowienia VALUES (3, 3, 'y');`,
  );
  const r = await engine().delete('1', 'anonymize', { dryRun: true });
  expect(r.decisions).toContainEqual(
    expect.objectContaining({
      kind: 'shared',
      table: 'zwroty',
      below: [{ table: 'zamowienia', rows: 1 }],
    }),
  );
});

it('9. two tables whose names become the same file name both reach the copy', async () => {
  await sql(
    url,
    `${K} CREATE TABLE "zamówienia" (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text); INSERT INTO "zamówienia" VALUES (1, 1, 'pierwsza');
     CREATE TABLE zam_wienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text); INSERT INTO zam_wienia VALUES (1, 1, 'druga');
     CREATE TABLE "ZAM_wienia" (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), opis text); INSERT INTO "ZAM_wienia" VALUES (1, 1, 'trzecia');`,
  );
  const { text, manifest, zip } = await copy();
  for (const t of ['pierwsza', 'druga', 'trzecia']) expect(text).toContain(t);
  const files = manifest.tables.flatMap((t) => t.files);
  // Windows and macOS do not tell large letters from small ones.
  expect(new Set(files.map((f) => f.toLowerCase())).size).toBe(files.length);
  for (const f of files) expect(Object.keys(zip)).toContain(f);
});

it('a config with a name the database does not have is refused, and nothing of it runs as SQL', async () => {
  const bad = ['klienci; DROP TABLE x', 'klienci"; DROP TABLE x; --'];
  for (const name of bad) {
    await sql(
      url,
      'DROP TABLE IF EXISTS klienci, x; CREATE TABLE klienci (id int PRIMARY KEY); CREATE TABLE x (id int);',
    );
    for (const yaml of [
      `subject: { table: ${JSON.stringify(name)}, key: id }\n`,
      `subject: { table: klienci, key: ${JSON.stringify(name)} }\n`,
      `subject: { table: klienci, key: id }\ntables: { klienci: { keep: [{ column: ${JSON.stringify(name)}, reason: x }] } }\n`,
    ]) {
      const c = new PostgresConnector({
        config: parseConnectorConfig(`version: 1\nconnector: postgres\n${yaml}`, CONNECTOR_YAML)
          .config,
        url,
        pii: { ...pii, datamap: undefined },
      });
      await c.canonicalKey('1').catch(() => undefined);
      await c.mentionsPerson('1', 'x').catch(() => undefined);
      await expect(c.delete('1', 'delete', { dryRun: false })).rejects.toMatchObject({
        code: 'CONFIG',
      });
      await expect(c.export('1', { dryRun: true })).rejects.toMatchObject({ code: 'CONFIG' });
      expect(await sql(url, "SELECT to_regclass('x') IS NOT NULL AS there")).toEqual([
        { there: true },
      ]);
    }
  }
});

describe('11. a refusal with a sentence, and names with quotes', () => {
  it('rows of another schema that need hers are named by the dry run and refused', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA arch; CREATE TABLE arch.wiadomosci (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO arch.wiadomosci VALUES (1, 1), (2, 2);`,
    );
    expect((await plan()).refusals).toContainEqual(
      expect.objectContaining({ table: 'arch.wiadomosci', cause: 'needed_outside', rows: 1 }),
    );
    await expect(run()).rejects.toEqual(stopped('scope_refused'));
  });

  it('a table called "arch.notatki" is not the table notatki of the schema arch', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA arch; CREATE TABLE arch.notatki (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id));
       INSERT INTO arch.notatki VALUES (1, 1), (2, 2);
       CREATE TABLE "arch.notatki" (id int PRIMARY KEY, tresc text); INSERT INTO "arch.notatki" VALUES (1, 'of k2');`,
    );
    expect((await plan()).refusals).toEqual([
      expect.objectContaining({ table: '"arch"."notatki"', cause: 'needed_outside', rows: 1 }),
    ]);
    await expect(run()).rejects.toEqual(stopped('scope_refused'));
  });

  it('accepting what a trigger writes to "arch.log" says nothing about the table log of arch', async () => {
    const write = (table: string): string =>
      `CREATE OR REPLACE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN INSERT INTO ${table} VALUES (1); RETURN OLD; END$$;`;
    await sql(
      url,
      `${K} CREATE SCHEMA arch; CREATE TABLE arch.log (n int); CREATE TABLE "arch.log" (n int);
       ${write('arch.log')} CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION w();`,
    );
    const accepted =
      "retentionApprovals:\n  - { connector: postgres, resource: 'trigger-table:arch.log', reference: x, approvedBy: IOD, approvedOn: 2026-01-01 }\n";
    await expect(run(accepted)).rejects.toEqual(stopped('unplanned_change'));
    expect(await rows('SELECT n FROM arch.log')).toEqual([]);
    await sql(url, write('"arch.log"'));
    await run(accepted);
    expect(await rows('SELECT n FROM "arch.log"')).toEqual([{ n: 1 }]);
  });

  it('a table name with quotes can be decided about and deleted from', async () => {
    await sql(
      url,
      `${K} CREATE TABLE "zam ""pilne""" (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), autor_id int REFERENCES klienci (id));
       INSERT INTO "zam ""pilne""" VALUES (1, 1, NULL), (2, 2, 1);`,
    );
    const yaml = withDecisions(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      [{ table: 'zam "pilne"', owner: ['klient_id'] }],
    )
      .split('\n')
      .slice(3)
      .join('\n');
    await run(yaml);
    expect(await rows('SELECT id, autor_id FROM "zam ""pilne"""')).toEqual([
      { id: 2, autor_id: null },
    ]);
  });

  it('a table called like a table of another schema is not taken for it', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA sklep; CREATE TABLE sklep.zam (id int PRIMARY KEY, inny int); INSERT INTO sklep.zam VALUES (1, 1);
       CREATE TABLE "sklep.zam" (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id)); INSERT INTO "sklep.zam" VALUES (1, 1), (2, 2);`,
    );
    await run();
    expect(await rows('SELECT id FROM "sklep.zam"')).toEqual([{ id: 2 }]);
    expect(await rows('SELECT id FROM sklep.zam')).toEqual([{ id: 1 }]);
  });

  it('clearing does not break a composite key into another schema', async () => {
    await sql(
      url,
      `CREATE SCHEMA inne; CREATE TABLE inne.miejsca (miasto text, ulica text, PRIMARY KEY (miasto, ulica)); INSERT INTO inne.miejsca VALUES ('Gdynia', 'Polna 1');
       CREATE TABLE klienci (id int PRIMARY KEY, imie text, miasto text, ulica text, FOREIGN KEY (miasto, ulica) REFERENCES inne.miejsca (miasto, ulica));
       INSERT INTO klienci VALUES (1, 'k1', 'Gdynia', 'Polna 1'), (2, 'k2', NULL, NULL);`,
    );
    const r = await engine().delete('1', 'anonymize', { dryRun: false });
    // They cannot be cleared here, so the report names them and says why.
    expect(r.skipped.map((x) => [x.column, x.reason])).toEqual(
      expect.arrayContaining(
        ['miasto', 'ulica'].map((c) => [c, 'foreign key column into another schema']),
      ),
    );
    expect(await rows('SELECT miasto, ulica FROM klienci WHERE id = 1')).toEqual([
      { miasto: 'Gdynia', ulica: 'Polna 1' },
    ]);
  });
});
