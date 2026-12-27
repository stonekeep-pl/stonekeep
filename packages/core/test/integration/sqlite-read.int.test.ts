/**
 * Reading an SQLite file: `discover`, the search for one person, a copy and the plan of a deletion. On both
 * drivers. All data is invented.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { StonekeepError } from '../../src/index.js';
import { sha256Hex, type ExportManifest } from '../../src/engine/index.js';
import { sqliteFilesBeside, WRITES_REFUSED } from '../../src/engine/sqlite.js';
import { findPii } from './harness.js';
import { connector, count, DRIVERS, newFile, open, shopSql, type Plain } from './sqlite-harness.js';

const digest = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
/** Everything of the file that a run could have touched: its bytes, its time, and the files beside it. */
const state = (path: string): unknown => ({
  bytes: digest(path),
  mtime: statSync(path).mtimeMs,
  size: statSync(path).size,
  // `-shm` is the shared memory of the readers of a WAL, not data: SQLite makes it for every reader.
  beside: readdirSync(dirname(path))
    .filter((n) => !n.endsWith('-shm'))
    .sort()
    .map((n) => [n, digest(join(dirname(path), n)), statSync(join(dirname(path), n)).mtimeMs]),
});

const yaml = (table: string, key: string, extra = ''): string =>
  `version: 1\nconnector: sqlite\nsubject:\n  table: ${table}\n  key: ${key}\n${extra}`;

const SKLEP = `
CREATE TABLE klienci (
  id       INTEGER PRIMARY KEY,
  login    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email    TEXT COLLATE NOCASE,
  telefon  TEXT,
  uwagi,
  staz     INTEGER GENERATED ALWAYS AS (length(login)) VIRTUAL,
  skrot    TEXT GENERATED ALWAYS AS (upper(substr(login, 1, 2))) STORED
);
CREATE INDEX klienci_login_male ON klienci (lower(login));
CREATE TABLE adresy (
  id               INTEGER PRIMARY KEY,
  klient_id        INTEGER NOT NULL REFERENCES klienci (id) ON DELETE CASCADE,
  ulica            TEXT,
  email_do_faktury TEXT
);
CREATE TABLE punkty (klient_ref TEXT, punkty INTEGER);
CREATE TABLE koszyk (
  klient_id INTEGER NOT NULL REFERENCES klienci (id),
  towar     TEXT NOT NULL,
  PRIMARY KEY (klient_id, towar)
) WITHOUT ROWID;
CREATE TABLE ustawienia (klient_id INT REFERENCES klienci (id), klucz TEXT, wartosc ANY) STRICT;
CREATE VIEW klienci_z_adresem AS SELECT k.login, a.ulica FROM klienci k JOIN adresy a ON a.klient_id = k.id;
CREATE VIRTUAL TABLE szukaj USING fts5(tresc);
INSERT INTO klienci (id, login, email, telefon, uwagi) VALUES
  (7, 'Bogna', 'bogna.lis@poczta-wymyslona.example', '+48 600 700 800', 'woli kontakt listowny'),
  (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example', '500600700', NULL),
  (70, 'Daria', 'daria.ryś@poczta-wymyslona.example', NULL, X'00FF10');
INSERT INTO adresy VALUES
  (1, 7, 'ul. Krótka 1, Puck', NULL),
  (2, 8, 'ul. Długa 2, Hel', NULL),
  (3, 99, 'ul. Stara 9, Puck', 'BOGNA.LIS@poczta-wymyslona.example'),
  (4, 70, 'ul. Nowa 3, Hel', NULL);
INSERT INTO punkty VALUES ('7', 10), ('07', 20), ('7.0', 30), ('70', 40), (' 7', 50);
INSERT INTO koszyk VALUES (7, 'herbata'), (7, 'miód'), (8, 'kawa');
INSERT INTO ustawienia VALUES (7, 'motyw', 'ciemny'), (8, 'motyw', 1);
INSERT INTO szukaj (tresc) VALUES ('Bogna Lis prosi o kontakt: +48 600 700 800'), ('promocja na kawę');
`;
const PUNKTY = `tables:
  punkty:
    foreignKeys:
      - column: klient_ref
        references: klienci.id
    owner: klient_ref
`;

describe.each(DRIVERS)('SQLite engine on %s: reading', (driver) => {
  const sklep = (extra = PUNKTY) => ({ yaml: yaml('klienci', 'id', extra), rulesOnly: true });

  describe('the file is never changed, never made and never a database in memory', () => {
    it('discover, a copy and both plans leave every byte and the time of the file as they were', async () => {
      const file = newFile(shopSql());
      // An old time: a write of this second would not show otherwise.
      utimesSync(file, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
      const before = state(file);
      const c = connector(file, driver);
      await c.discover();
      await c.export('1', { dryRun: true });
      await c.export('1', {
        outFile: join(dirname(file), '..', `kopia-${process.pid}-${driver.replace(':', '')}.zip`),
      });
      await c.delete('1', 'delete');
      await c.delete('1', 'anonymize');
      await c.checkErasure('1', 'x');
      await c.canonicalKey('1');
      expect(state(file)).toEqual(before);
    });

    it('the same with a WAL beside the file that holds rows nobody has checkpointed yet', async () => {
      const file = newFile(shopSql());
      // Another program has the file open in WAL mode and has written without a checkpoint.
      const app: Plain = open(file);
      try {
        app.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
        app.exec(
          "INSERT INTO addresses (user_id, street, postal_code, city) VALUES (1, '3 Looking Glass Row', 'OX2', 'Oxfordshire')",
        );
        expect(statSync(`${file}-wal`).size).toBeGreaterThan(0);
        const before = state(file);
        const r = await connector(file, driver).delete('1', 'delete');
        // The plan sees the row that is only in the WAL.
        expect(r.steps.find((s) => s.table === 'addresses')?.rows).toBe(2);
        await connector(file, driver).export('1', { dryRun: true });
        expect(state(file)).toEqual(before);
        // And the other program goes on writing: no lock of ours is left.
        app.exec("UPDATE products SET title = 'Teacup, large' WHERE sku = 'MUG-02'");
      } finally {
        app.close();
      }
    });

    it('a program that tries to write through a read connection is refused by SQLite itself', async () => {
      const file = newFile(shopSql());
      const c = connector(file, driver);
      const session = c as unknown as {
        withClient: (
          context: string,
          types: unknown,
          fn: (client: { query: (sql: string) => Promise<unknown> }) => Promise<unknown>,
        ) => Promise<unknown>;
      };
      await expect(
        session.withClient('discover', {}, (client) => client.query('DELETE FROM users')),
      ).rejects.toThrow(/SQLITE_READONLY/);
      expect(count(file, 'users')).toBe(3);
    });

    it('a file that is not there is an error, and no file is made', async () => {
      const file = join(dirname(newFile('CREATE TABLE t (a)')), 'nie-ma.sqlite');
      for (const run of [
        () => connector(file, driver).discover(),
        () => connector(file, driver).delete('1', 'delete'),
        () => connector(file, driver, { writes: true }).delete('1', 'delete', { dryRun: false }),
      ])
        await expect(run()).rejects.toThrow(/does not exist. Nothing was created/);
      expect(existsSync(file)).toBe(false);
      expect(readdirSync(dirname(file))).toEqual(['sklep.sqlite']);
    });

    it.each([':memory:', 'file::memory:', 'file::memory:?cache=shared', ''])(
      'the address "%s" is refused',
      async (address) => {
        await expect(connector(address, driver).discover()).rejects.toThrow(
          /database in memory cannot be read/,
        );
      },
    );

    it('a file: URL names the file; one with options is refused', async () => {
      const file = newFile(shopSql());
      const d = await connector(pathToFileURL(file).href, driver).discover();
      expect(d.tables.map((t) => t.name)).toContain('users');
      await expect(
        connector(`${pathToFileURL(file).href}?mode=rwc`, driver).discover(),
      ).rejects.toThrow(/file: URL with options is not taken/);
      await expect(connector('postgres://u@h/db', driver).discover()).rejects.toThrow(/not a file/);
    });

    it('something that is no SQLite file is an error without its content', async () => {
      const file = newFile(shopSql());
      const other = join(dirname(file), 'notatki.sqlite');
      const { writeFileSync } = await import('node:fs');
      writeFileSync(other, 'Halina Wróbel, tel. 601 202 303, to nie jest baza danych\n'.repeat(40));
      const error = await connector(other, driver)
        .discover()
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(error).toBeInstanceOf(StonekeepError);
      expect(String(error)).not.toMatch(/Halina|601/);
    });
  });

  describe('changing a file is refused', () => {
    it.each(['delete', 'anonymize'] as const)(
      '%s with dryRun false ends before the file is opened, with one sentence',
      async (mode) => {
        const file = newFile(shopSql());
        const before = state(file);
        const error = await connector(file, driver)
          .delete('1', mode, { dryRun: false })
          .then(
            () => undefined,
            (e: unknown) => e,
          );
        expect(error).toBeInstanceOf(StonekeepError);
        expect((error as StonekeepError).code).toBe('SAFETY');
        expect((error as StonekeepError).message).toBe(WRITES_REFUSED);
        expect(state(file)).toEqual(before);
        expect(count(file, 'users')).toBe(3);
      },
    );

    it('also for a file that does not exist: the refusal comes first', async () => {
      await expect(
        connector('C:/nie/ma/takiego/pliku.sqlite', driver).delete('1', 'delete', {
          dryRun: false,
        }),
      ).rejects.toThrow(WRITES_REFUSED);
    });

    it('`breach` says that it works with PostgreSQL only', async () => {
      await expect(connector(newFile(shopSql()), driver).assessBreach()).rejects.toThrow(
        /only with PostgreSQL/,
      );
    });
  });

  describe('what SQLite has and a server has not', () => {
    it('reads tables without rowid, typeless and STRICT columns, generated columns, views and virtual tables', async () => {
      const d = await connector(newFile(SKLEP), driver, sklep()).discover();
      const table = (name: string) => d.tables.find((t) => t.name === name);
      const types = (name: string) =>
        Object.fromEntries((table(name)?.columns ?? []).map((c) => [c.name, c.type]));
      expect(types('klienci')).toEqual({
        id: 'int8',
        login: 'text',
        email: 'text',
        telefon: 'text',
        // No type at all: it can hold anything, so it is read as text and searched.
        uwagi: 'text',
        staz: 'int8',
        skrot: 'text',
      });
      expect(types('ustawienia')).toEqual({ klient_id: 'int8', klucz: 'text', wartosc: 'text' });
      expect(table('koszyk')?.primaryKey).toEqual(['klient_id', 'towar']);
      // The rowid itself: never NULL. A text key of a table with rowids may hold NULL.
      expect(table('klienci')?.columns.find((c) => c.name === 'id')?.nullable).toBe(false);
      // A view stores nothing and is no table of the plan.
      expect(table('klienci_z_adresem')).toBeUndefined();
      // The virtual table and the tables SQLite keeps behind it are all read.
      expect(d.tables.map((t) => t.name)).toEqual(
        expect.arrayContaining(['szukaj', 'szukaj_content', 'szukaj_data', 'szukaj_idx']),
      );
      expect(
        d.foreignKeys
          .map(
            (k) =>
              `${k.table}.${k.columns.join()} -> ${k.refTable}.${k.refColumns.join()} ${k.source}`,
          )
          .sort(),
      ).toEqual([
        'adresy.klient_id -> klienci.id database',
        'koszyk.klient_id -> klienci.id database',
        'punkty.klient_ref -> klienci.id config',
        'ustawienia.klient_id -> klienci.id database',
      ]);
      expect(findPii(d)).toEqual([]);
    });

    it('plans rows over declared keys, a composite key without rowid and a key of the config', async () => {
      const r = await connector(newFile(SKLEP), driver, sklep()).delete('7', 'delete');
      expect(r.subjectFound).toBe(true);
      expect(Object.fromEntries(r.steps.map((s) => [`${s.action}:${s.table}`, s.rows]))).toEqual({
        'delete:adresy': 1,
        'delete:koszyk': 2,
        // Only the text `7`. `07`, `7.0`, ` 7` and `70` are other texts, although SQLite calls three of
        // them equal to the number 7.
        'delete:punkty': 1,
        'delete:ustawienia': 1,
        'delete:klienci': 1,
      });
      // Generated columns are never written to.
      const a = await connector(newFile(SKLEP), driver, sklep()).delete('7', 'anonymize');
      expect(a.steps.flatMap((s) => s.columns)).not.toEqual(
        expect.arrayContaining(['staz', 'skrot']),
      );
    });

    it('a copy holds the values as the file keeps them, and its manifest can be checked', async () => {
      const file = newFile(SKLEP);
      const out = join(dirname(file), 'bogna.zip');
      const r = await connector(file, driver, sklep()).export('70', { outFile: out });
      expect(r.tables).toEqual(
        expect.arrayContaining([
          { table: 'klienci', rows: 1 },
          { table: 'adresy', rows: 1 },
        ]),
      );
      const files = unzipSync(readFileSync(out));
      const manifest = JSON.parse(
        strFromU8(files['manifest.json'] ?? new Uint8Array()),
      ) as ExportManifest;
      for (const f of manifest.files)
        expect(sha256Hex(files[f.path] ?? new Uint8Array()), f.path).toBe(f.sha256);
      const { rows } = JSON.parse(strFromU8(files['data/klienci.json'] ?? new Uint8Array())) as {
        rows: Record<string, unknown>[];
      };
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual({
        id: 70,
        login: 'Daria',
        email: 'daria.ryś@poczta-wymyslona.example',
        telefon: null,
        // Bytes in a column without a type.
        uwagi: '\\x00ff10',
        staz: 5,
        skrot: 'DA',
      });
      expect(r.sha256).toBe(sha256Hex(readFileSync(out)));
    });
  });

  describe('the key of the person', () => {
    it('a key that is only similar names nobody: other case in a NOCASE column, a number written otherwise', async () => {
      const file = newFile(SKLEP);
      const byLogin = { yaml: yaml('klienci', 'login', ''), rulesOnly: true };
      // SQLite finds the row of `Bogna` for all of these with `=`.
      expect(count(file, 'klienci', "login = 'BOGNA'")).toBe(1);
      expect((await connector(file, driver, byLogin).delete('Bogna', 'delete')).subjectFound).toBe(
        true,
      );
      for (const key of ['BOGNA', 'bogna', 'Bogna '])
        expect((await connector(file, driver, byLogin).delete(key, 'delete')).subjectFound).toBe(
          false,
        );
      expect(count(file, 'klienci', "id = '7.0'")).toBe(1);
      for (const key of ['7.0', '07', ' 7', '7abc', '+7'])
        expect((await connector(file, driver, sklep()).delete(key, 'delete')).subjectFound).toBe(
          false,
        );
      await expect(connector(file, driver, sklep()).export('07', { dryRun: true })).rejects.toThrow(
        /Nobody has this key|not found/i,
      );
      expect(await connector(file, driver, sklep()).canonicalKey(' +7 ')).toBe('7');
    });

    it('two rows that SQLite calls equal to the key stop the run', async () => {
      const file = newFile(`
        CREATE TABLE osoby (kod TEXT COLLATE NOCASE, imie TEXT);
        INSERT INTO osoby VALUES ('ab-1', 'Olga'), ('AB-1', 'Oskar');
      `);
      const options = { yaml: yaml('osoby', 'kod'), rulesOnly: true };
      await expect(connector(file, driver, options).delete('ab-1', 'delete')).rejects.toThrow(
        /More than one person has this key/,
      );
    });
  });

  describe('her data outside the plan keeps the request open', () => {
    it('an orphan row that only declared keys would have taken, a table without a key and the index of a search', async () => {
      const file = newFile(SKLEP);
      // Row 3 of `adresy` points at client 99, who is gone: the programs of this shop write with the keys off.
      expect(count(file, 'adresy', 'klient_id NOT IN (SELECT id FROM klienci)')).toBe(1);
      const r = await connector(file, driver, sklep()).delete('7', 'delete');
      const open = Object.fromEntries((r.uncovered ?? []).map((u) => [u.table, u]));
      // Her e-mail in the row of nobody, written in other letters: found, and named with the number of rows.
      expect(open['adresy']).toMatchObject({ rows: 1, columns: ['email_do_faktury'] });
      // Her name and phone in the text of the full-text search, and in the table SQLite keeps it in.
      expect(open['szukaj']).toMatchObject({ rows: 1, columns: ['tresc'] });
      expect(open['szukaj_content']).toMatchObject({ rows: 1 });
      // The index itself is bytes that nobody here can search: said, not passed over.
      expect(open['szukaj_data']).toMatchObject({ reason: 'not_searched', columns: ['block'] });
      // None of these rows is in the plan.
      expect(r.steps.map((s) => s.table)).not.toEqual(
        expect.arrayContaining(['szukaj', 'szukaj_content']),
      );
      // The same for a copy: it says itself that it is not whole.
      const e = await connector(file, driver, sklep()).export('7', { dryRun: true });
      expect(e.complete).toBe(false);
      expect(e.uncovered?.map((u) => u.table)).toEqual(
        expect.arrayContaining(['adresy', 'szukaj', 'szukaj_content', 'szukaj_data']),
      );
    });

    it('columns nobody knows are asked about, and a column of free text is named', async () => {
      const file = newFile(`
        CREATE TABLE klienci (id INTEGER PRIMARY KEY, email TEXT, pseudonim TEXT, kod_rabatowy TEXT, wzrost_cm INTEGER);
        CREATE TABLE zgloszenia (id INTEGER PRIMARY KEY, klient_id INTEGER NOT NULL REFERENCES klienci (id), opis TEXT, priorytet INTEGER);
        INSERT INTO klienci VALUES (1, 'olga.bak@poczta-wymyslona.example', 'olka', 'LATO10', 170);
        INSERT INTO zgloszenia VALUES (1, 1, 'Proszę o fakturę na firmę', 2);
      `);
      const r = await connector(file, driver, {
        yaml: yaml('klienci', 'id'),
        rulesOnly: true,
      }).delete('1', 'anonymize');
      const asked = (r.questions ?? []).map((c) => `${c.table}.${c.column}`);
      const stays = (r.staying ?? []).map((c) => `${c.table}.${c.column}`);
      // Every column of her rows is cleared, asked about or named as staying: none is passed over.
      const cleared = r.steps.flatMap((s) => s.columns.map((c) => `${s.table}.${c}`));
      for (const column of ['klienci.pseudonim', 'klienci.kod_rabatowy', 'zgloszenia.opis'])
        expect([...asked, ...stays, ...cleared], column).toContain(column);
      expect(cleared).toContain('klienci.email');
    });
  });

  // A database that the application attaches (ATTACH) is seen only by the connection that attached it, and a
  // backup beside the file holds her rows too. A copy or a plan made from the one file must not call itself
  // whole: a version that reads only the address would close her request with her rows next door.
  it('another SQLite file in the folder keeps a copy incomplete and is named in the plan', async () => {
    const file = newFile(shopSql());
    const alone = await connector(file, driver).export('1', { dryRun: true });
    expect(alone.complete).toBe(true);
    const second = open(join(dirname(file), 'archiwum.db'));
    second.exec(
      "CREATE TABLE stare_zamowienia (email TEXT); INSERT INTO stare_zamowienia VALUES ('alice.liddell@wonderland-mail.net')",
    );
    second.close();
    const whole = { table: '*', reason: 'not_readable', rows: 1 };
    const copy = await connector(file, driver).export('1', { dryRun: true });
    expect(copy.complete).toBe(false);
    expect(copy.uncovered).toContainEqual(whole);
    const plan = await connector(file, driver).delete('1', 'delete');
    expect(plan.uncovered).toContainEqual(whole);
    // The rows of the plan are the same: the other file is not opened and changes nothing else.
    expect(plan.steps).toEqual(
      (await connector(newFile(shopSql()), driver).delete('1', 'delete')).steps,
    );
  });

  it('counts other SQLite files in the folder, by their first bytes', () => {
    const file = newFile(shopSql());
    expect(sqliteFilesBeside(file)).toBe(0);
    const kopia = open(join(dirname(file), 'kopia-zapasowa.bak'));
    kopia.exec('CREATE TABLE t (a)');
    kopia.close();
    expect(sqliteFilesBeside(file)).toBe(1);
  });
});
