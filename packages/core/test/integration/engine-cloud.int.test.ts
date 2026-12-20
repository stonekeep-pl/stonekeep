/**
 * Findings of the attack on PostgreSQL 16 (20.12.2026), by their numbers, each with its schema.
 * Person 1 asks; whatever is called `k2` belongs to somebody else and has to stay as it is.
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
  type DeleteResult,
  type ExportManifest,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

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
    const { r } = await copy();
    expect(r.complete).toBe(false);
    expect(r.uncovered?.map((u) => u.table)).toContain('klienci_firmowi');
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

describe('11. a refusal with a sentence', () => {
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
});
