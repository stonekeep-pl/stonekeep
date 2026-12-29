/**
 * The write path of SQLite. The program opens it for `delete --apply` on the systems where an independent
 * review ran these proofs, and refuses it everywhere else. The tests reach it through the switch of
 * `sqlite-harness.ts`, on any system. Every test says which wrong implementation it catches. All data is
 * invented.
 */
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EngineStop,
  PostgresConnector,
  createPostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { PROOF, RELEASED, SqliteConnector, WRITES_REFUSED } from '../../src/engine/sqlite.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness, type PgHarness } from './harness.js';
import {
  connector,
  count,
  DRIVERS,
  newFile,
  open,
  otherProcess,
  otherProcessOnce,
  query,
  shopSql,
} from './sqlite-harness.js';

const ctx = loadEngineContext(CONNECTOR_YAML);

/** Every row of every table of the file, as SQLite itself writes the values (`quote`), in a fixed order. */
function snapshot(path: string): Record<string, string[]> {
  const db = open(path);
  try {
    const out: Record<string, string[]> = {};
    const tables = db.all<{ name: string }>(
      "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    for (const { name } of tables) {
      const columns = db
        .all<{ name: string }>(`SELECT name FROM pragma_table_xinfo('${name}') WHERE hidden = 0`)
        .map((c) => `quote("${c.name}")`);
      out[name] = db
        .all<{ r: string }>(`SELECT ${columns.join(" || '|' || ")} AS r FROM "${name}"`)
        .map((x) => x.r)
        .sort();
    }
    return out;
  } finally {
    db.close();
  }
}
const sound = (path: string): void => {
  expect(query(path, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
};

const yaml = (table: string, key: string, extra = ''): string =>
  `version: 1\nconnector: sqlite\nsubject:\n  table: ${table}\n  key: ${key}\n${extra}`;

/** What a failed run threw, with what it says. */
async function failure(run: Promise<unknown>): Promise<{
  error: unknown;
  text: string;
  stop: string | undefined;
}> {
  const error = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'the run was expected to end with an error').toBeDefined();
  return {
    error,
    text: `${String(error)} ${JSON.stringify(error)}`,
    stop: error instanceof EngineStop ? error.reason : undefined,
  };
}

/** A shop with a list of clients, their addresses and notes. Keys are declared; the shop writes with them off. */
const SKLEP = `
CREATE TABLE klienci (
  id      INTEGER PRIMARY KEY,
  login   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email   TEXT,
  telefon TEXT
);
CREATE TABLE adresy (
  id        INTEGER PRIMARY KEY,
  klient_id INTEGER NOT NULL REFERENCES klienci (id),
  ulica     TEXT
);
INSERT INTO klienci VALUES
  (7, 'Bogna', 'bogna.lis@poczta-wymyslona.example', '+48 600 700 800'),
  (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example', '500600700'),
  (9, 'Daria', 'daria.rys@poczta-wymyslona.example', NULL);
INSERT INTO adresy VALUES (1, 7, 'ul. Krótka 1, Puck'), (2, 8, 'ul. Długa 2, Hel'), (3, 9, 'ul. Nowa 3, Hel');
`;
const sklep = (extra = '') => ({
  yaml: yaml('klienci', 'id', extra),
  rulesOnly: true,
  writes: true,
});

/** The same shop, with a short wait for a lock. */
const quickly = () => ({
  ...sklep(),
  config: (c: ReturnType<typeof parseConnectorConfig>['config']) => ({
    ...c,
    connection: { ...c.connection, lockTimeoutMs: 300 },
  }),
});

describe.each(DRIVERS)('SQLite write path on %s (through the switch of the proofs)', (driver) => {
  const apply = (
    file: string,
    person: string,
    mode: 'delete' | 'anonymize' = 'delete',
    options: Parameters<typeof connector>[2] = sklep(),
    more: DeleteOptions = {},
  ): Promise<DeleteResult> =>
    connector(file, driver, options).delete(person, mode, { ...more, dryRun: false });

  describe('the switch', () => {
    // Catches: a switch that anything but the one symbol of sqlite.ts opens, or a factory that passes it.
    it('is the one symbol of the engine: nothing a config, a flag or a variable can hold opens it', async () => {
      const file = newFile(SKLEP);
      const before = snapshot(file);
      const { config } = parseConnectorConfig(yaml('klienci', 'id'), CONNECTOR_YAML);
      const options = { config, url: file, pii: ctx.pii };
      const tries: unknown[] = [
        true,
        1,
        'PROOF',
        'true',
        Symbol('stonekeep sqlite write path, for its proofs'),
        Symbol('stonekeep sqlite write path, where it was proven'),
        {},
      ];
      for (const writes of tries) {
        const c = new SqliteConnector(options, { driver, writes: writes as typeof PROOF });
        await expect(c.delete('7', 'delete', { dryRun: false })).rejects.toThrow(WRITES_REFUSED);
      }
      // What the program itself builds, with every variable a person could think of.
      for (const name of ['STONEKEEP_SQLITE_WRITES', 'STONEKEEP_PROOF', 'SQLITE_WRITES', 'PROOF'])
        process.env[name] = '1';
      try {
        const made = createPostgresConnector(
          { ...ctx, connector: { ...ctx.connector, config } },
          { ...process.env, [config.connection.urlEnv]: file },
        );
        expect(made).toBeInstanceOf(SqliteConnector);
        await expect(made.delete('7', 'delete', { dryRun: false })).rejects.toThrow(WRITES_REFUSED);
      } finally {
        for (const name of ['STONEKEEP_SQLITE_WRITES', 'STONEKEEP_PROOF', 'SQLITE_WRITES', 'PROOF'])
          Reflect.deleteProperty(process.env, name);
      }
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: a switch of the program that opens on a system nobody checked, or with an SQLite that is an
    // experiment behind a flag, or that looks at the file before it refuses.
    it('the switch of the program opens on Linux and Windows only, and says where it does not', async () => {
      const file = newFile(SKLEP);
      const before = snapshot(file);
      const { config } = parseConnectorConfig(yaml('klienci', 'id'), CONNECTOR_YAML);
      const made = (platform: string, url = file) =>
        createPostgresConnector(
          {
            ...ctx,
            connector: { ...ctx.connector, config },
            pii: { ...ctx.pii, datamap: undefined },
          },
          { [config.connection.urlEnv]: url },
          undefined,
          { sqliteWrites: true, platform, sqliteDriver: driver },
        );
      for (const platform of ['darwin', 'freebsd', 'sunos', '']) {
        for (const url of [file, `${file}.nie-ma`]) {
          const f = await failure(made(platform, url).delete('7', 'delete', { dryRun: false }));
          expect(f.text).toMatch(/was checked on Linux and Windows only/);
          expect(f.text).toMatch(/Nothing was opened or changed/);
        }
        // The plan works there as everywhere.
        expect((await made(platform).delete('7', 'delete')).subjectFound).toBe(true);
      }
      expect((await failure(made('darwin').delete('7', 'delete', { dryRun: false }))).text).toMatch(
        /this system is macOS/,
      );
      const old = new SqliteConnector(
        { config, url: file, pii: ctx.pii },
        { driver: 'node:sqlite', writes: RELEASED, platform: 'linux', node: '22.12.0' },
      );
      expect((await failure(old.delete('7', 'delete', { dryRun: false }))).text).toMatch(
        /needs the SQLite of Node\.js 22\.13 or later, or the package better-sqlite3/,
      );
      expect(snapshot(file)).toEqual(before);
      // Where it was checked, the same call runs.
      for (const platform of ['linux', 'win32']) {
        const fresh = newFile(SKLEP);
        const done = await made(platform, fresh).delete('7', 'delete', { dryRun: false });
        expect(done.steps.find((s) => s.table === 'klienci')?.rows).toBe(1);
        expect(count(fresh, 'klienci')).toBe(2);
      }
    });
  });

  describe('what was planned is exactly what changed', () => {
    let harness: PgHarness;
    beforeAll(async () => {
      harness = await startHarness();
    });
    afterAll(async () => {
      await harness.stop();
    });

    // Catches: a write path that deletes by a looser condition than the plan counted (another person's
    // rows), that skips a table of the plan, or that reports rows it did not change.
    it.each(['delete', 'anonymize'] as const)(
      '%s of one person in the shop: the rows of the plan and no others, as in PostgreSQL',
      async (mode) => {
        const file = newFile(shopSql());
        const before = snapshot(file);
        const plan = await connector(file, driver).delete('1', mode);
        const done = await apply(file, '1', mode, { writes: true });
        const after = snapshot(file);

        // The real run did what the dry run of the unchanged file had said.
        expect(done.steps.map((s) => [s.table, s.action, s.rows])).toEqual(
          plan.steps.map((s) => [s.table, s.action, s.rows]),
        );
        // Table by table: as many rows fewer as the plan deletes, and never one more.
        for (const [table, rows] of Object.entries(before)) {
          const deleted = done.steps
            .filter((s) => s.table === table && s.action === 'delete')
            .reduce((n, s) => n + s.rows, 0);
          expect(after[table]?.length, table).toBe(rows.length - deleted);
        }
        // Rows of Bob (2) and Carol (3) and of the products: not one sign differs. A row of theirs that
        // pointed at her (`users.manager_id`, an invoice) is the only kind that may change, and is named.
        const touched = new Set(done.steps.map((s) => s.table));
        for (const [table, rows] of Object.entries(before)) {
          const kept = rows.filter((r) => (after[table] ?? []).includes(r));
          const changed = rows.length - kept.length;
          const planned = done.steps
            .filter((s) => s.table === table)
            .reduce((n, s) => n + s.rows, 0);
          if (!touched.has(table)) expect(changed, table).toBe(0);
          else expect(changed, table).toBeLessThanOrEqual(planned);
        }
        expect(after['products']).toEqual(before['products']);
        expect(after['users']?.filter((r) => r.includes('carol.danvers'))).toEqual(
          before['users']?.filter((r) => r.includes('carol.danvers')),
        );
        sound(file);

        // The same shop in PostgreSQL, the same run: the same report, and the same number of rows left.
        const url = await harness.newDatabase();
        await loadFixture(url);
        const there = await new PostgresConnector({
          config: parseConnectorConfig(readFileSync(CONNECTOR_YAML, 'utf8'), CONNECTOR_YAML).config,
          url,
          pii: ctx.pii,
        }).delete('1', mode, { dryRun: false });
        const told = (r: DeleteResult): unknown =>
          JSON.parse(
            JSON.stringify({
              ...r,
              plan: undefined,
              looked: undefined,
              // two runs, two moments
              searchedAt: undefined,
              transactionId: undefined,
              server: undefined,
            }),
          );
        expect(told(done)).toEqual(told(there));
        for (const table of Object.keys(before)) {
          const [row] = await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM "${table}"`);
          expect(after[table]?.length, table).toBe(row?.n);
        }
        // And she is gone, or nameless.
        if (mode === 'delete') expect(count(file, 'users', 'id = 1')).toBe(0);
        else expect(JSON.stringify(after)).not.toMatch(/alice\.liddell|Rabbit Hole/);
      },
    );

    // Catches: a deletion that matches the key loosely. `=` of SQLite calls 'BOGNA' equal to 'Bogna' in this
    // column, so `DELETE … WHERE login = ?` would take the row for a key nobody has.
    it('a key that is only similar changes nothing', async () => {
      const file = newFile(SKLEP);
      const before = snapshot(file);
      const byLogin = { yaml: yaml('klienci', 'login'), rulesOnly: true, writes: true };
      for (const key of ['BOGNA', 'bogna', ' Bogna']) {
        const r = await apply(file, key, 'delete', byLogin).catch(() => undefined);
        // Nobody has this key: the run says so, or ends with an error. Either way nothing is changed.
        if (r) expect(r.subjectFound).toBe(false);
        expect(snapshot(file)).toEqual(before);
      }
      const r = await apply(file, 'Bogna', 'delete', byLogin);
      expect(r.subjectFound).toBe(true);
    });
  });

  describe('one transaction, and all of it back after any error', () => {
    // Catches: statements that are not in one transaction (the rows deleted before the failing one would be
    // gone), and an error text that repeats what the trigger of the file says about a row.
    it('a failure in the middle (a trigger that aborts on the last table) leaves every byte of the data', async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER nie_usuwaj BEFORE DELETE ON klienci
        BEGIN SELECT RAISE(ABORT, 'nie wolno usunac ' || old.email); END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(snapshot(file)).toEqual(before);
      // Her addresses and comments had been deleted before the trigger fired: they are back.
      expect(count(file, 'adresy', 'klient_id = 7')).toBe(1);
      expect(f.text).not.toMatch(/bogna|poczta-wymyslona/);
      sound(file);
    });

    // Catches: COMMIT whose failure is taken for success, or after which the transaction is left open. In
    // the journal mode a reader holds a lock that lets us write and refuses the COMMIT (SQLITE_BUSY).
    it('a COMMIT that fails leaves the file as it was, says so, and holds no lock afterwards', async () => {
      const file = newFile(SKLEP);
      expect(query(file, 'PRAGMA journal_mode')).toEqual([{ journal_mode: 'delete' }]);
      const before = snapshot(file);
      const reader = await otherProcess(file);
      try {
        await reader.exec('BEGIN');
        await reader.all('SELECT count(*) FROM klienci');
        const options = {
          ...sklep(),
          config: (c: ReturnType<typeof parseConnectorConfig>['config']) => ({
            ...c,
            connection: { ...c.connection, lockTimeoutMs: 300 },
          }),
        };
        const started = Date.now();
        const f = await failure(apply(file, '7', 'delete', options));
        expect(Date.now() - started).toBeLessThan(15_000);
        expect(f.text).toMatch(/SQLITE_BUSY/);
        expect(f.text).not.toMatch(/CommitUnknown|may or may not/i);
        await reader.exec('ROLLBACK');
      } finally {
        await reader.close();
      }
      expect(snapshot(file)).toEqual(before);
      expect(existsSync(`${file}-journal`)).toBe(false);
      // Nothing of ours is left: the same run goes through now.
      const done = await apply(file, '7');
      expect(done.steps.find((s) => s.table === 'klienci')?.rows).toBe(1);
      expect(count(file, 'klienci')).toBe(2);
    });
  });

  describe('triggers of the file', () => {
    const dry = (file: string) =>
      connector(file, driver, { ...sklep(), writes: false }).delete('7', 'delete');

    // Catches: a run that does not look at what a trigger did. The copy of her row in another table is her
    // data again, in a place the plan never named.
    it('a trigger that copies her row to an archive: seen in the plan, and the real run is taken back', async () => {
      const file = newFile(`${SKLEP}
        CREATE TABLE archiwum (id INTEGER PRIMARY KEY, email TEXT, kiedy TEXT);
        CREATE TRIGGER do_archiwum AFTER DELETE ON klienci
        BEGIN INSERT INTO archiwum (email, kiedy) VALUES (old.email, 'dzis'); END;`);
      const before = snapshot(file);
      const plan = await dry(file);
      expect(plan.sideEffects).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: 'klienci', cause: 'trigger', trigger: 'do_archiwum' }),
        ]),
      );
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('unplanned_change');
      expect((f.error as EngineStop).findings).toEqual([
        // SQLite has no approval for such a table: `noAccept` keeps the program from advising one
        { table: 'archiwum', rows: 1, cause: 'unplanned_change', noAccept: true },
      ]);
      expect(snapshot(file)).toEqual(before);
      expect(f.text).not.toMatch(/bogna/);
    });

    // Catches: a check that only counts statements of its own. The row is "deleted" (one row changed, as
    // planned) and is in the table again.
    it('a trigger that puts her row back: taken back, never reported as deleted', async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER wraca AFTER DELETE ON adresy
        BEGIN INSERT INTO adresy (id, klient_id, ulica) VALUES (old.id + 100, 8, old.ulica); END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('unplanned_change');
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: the worst case. Deleting her address also deletes everybody's. Only a count of all rows of
    // the table before and after, against the plan, sees it.
    it("a trigger that deletes other people's rows: taken back, and their rows are all there", async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER sprzatanie AFTER DELETE ON adresy
        BEGIN DELETE FROM adresy WHERE klient_id <> old.klient_id; END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('unplanned_change');
      expect(snapshot(file)).toEqual(before);
      expect(count(file, 'adresy')).toBe(3);
    });

    // Catches: a check that only counts rows per table. The number of rows of every table is as planned, and
    // the street of another client is not his any more. Only the count of all changes of the connection, or a
    // digest of the rows of others, sees it.
    it("a trigger that rewrites another person's row and changes no count: taken back", async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER przepisz AFTER DELETE ON adresy
        BEGIN UPDATE adresy SET ulica = 'ul. Zmieniona 9, Hel' WHERE klient_id = 8; END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('unplanned_change');
      expect(f.text).toMatch(/The deletion changed \d+ rows and the plan explains \d+/);
      expect(snapshot(file)).toEqual(before);
      expect(count(file, 'adresy')).toBe(3);
    });

    // Catches: a stop that calls every run a deletion. Nothing was to be deleted here.
    it('the same in an anonymization: taken back, and the stop names an anonymization', async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER przepisz AFTER UPDATE ON klienci
        BEGIN UPDATE adresy SET ulica = 'ul. Zmieniona 9, Hel' WHERE klient_id = 8; END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7', 'anonymize'));
      expect(f.stop).toBe('unplanned_change');
      expect(f.text).toMatch(/The anonymization changed \d+ rows and the plan explains \d+/);
      expect(f.text).not.toMatch(/deletion/);
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: a message built around a word nobody gave. A caller without types can leave the mode out.
    it('a run without a mode is refused before the file is opened, and no message ends in "undefined"', async () => {
      const file = newFile(SKLEP);
      const before = readFileSync(file);
      for (const writes of [true, false]) {
        const c = connector(file, driver, { ...sklep(), writes });
        const run = (c.delete as (subject: string) => Promise<unknown>).call(c, '7');
        const f = await failure(run);
        expect(f.text).toMatch(/the mode is "delete" or "anonymize"/);
        expect(f.text).not.toMatch(/undefined/);
      }
      expect(readFileSync(file).equals(before)).toBe(true);
    });

    // Catches: the same on a file that is locked, where the message names what was being done.
    it('a plan on a file that another process holds: SQLITE_BUSY during the run it was, never "undefined"', async () => {
      const file = newFile(SKLEP);
      const holder = await otherProcess(file);
      try {
        await holder.exec('BEGIN EXCLUSIVE');
        for (const mode of ['delete', 'anonymize'] as const) {
          const f = await failure(
            connector(file, driver, { ...quickly(), writes: false }).delete('7', mode),
          );
          expect(f.text).toMatch(new RegExp(`SQLITE_BUSY during ${mode}`));
          expect(f.text).not.toMatch(/undefined/);
        }
      } finally {
        await holder.close();
      }
    });

    // Catches: an error of a trigger that is swallowed, with the rest committed.
    it('a trigger that aborts: nothing is changed, and its text is not repeated', async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER stop BEFORE DELETE ON adresy
        BEGIN SELECT RAISE(ABORT, 'adres ' || old.ulica || ' zostaje'); END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.text).not.toMatch(/Krótka|Puck/);
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: a trigger that fires on its own deletions. Deleting her address deletes the next one (of
    // Cezary), and where an application turns recursive triggers on, the one after it (of Daria) too.
    it('a trigger that deletes the next row, and would go on recursively: taken back', async () => {
      const file = newFile(`${SKLEP}
        CREATE TRIGGER lancuch AFTER DELETE ON adresy
        BEGIN DELETE FROM adresy WHERE id = old.id + 1; END;`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('unplanned_change');
      expect(snapshot(file)).toEqual(before);
      expect(count(file, 'adresy', 'klient_id IN (8, 9)')).toBe(2);
    });

    // Catches: a rule of the file read with a function of this program. With trusted_schema off SQLite
    // itself refuses a trigger that calls one, and the gate refuses the run before that.
    it('a file whose own SQL names a function of this program is not changed', async () => {
      const file = newFile(SKLEP);
      // SQLite does not look for the function when the trigger is made, only when it fires.
      query(
        file,
        'CREATE TRIGGER obcy AFTER DELETE ON adresy BEGIN SELECT sk_lower(old.ulica); END',
      );
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('scope_refused');
      expect(f.text).toMatch(/sqlite_table/);
      expect(snapshot(file)).toEqual(before);
    });
  });

  describe('WAL', () => {
    const walFile = (): string => {
      const file = newFile(SKLEP);
      const db = open(file);
      db.exec('PRAGMA journal_mode = WAL');
      db.close();
      return file;
    };

    // Catches: a write path that needs the file for itself (it would fail or wait for ever beside a reader),
    // and a reader whose picture changes under it.
    it('a reader that holds its picture of the file keeps it; everybody after the COMMIT sees her gone', async () => {
      const file = walFile();
      const reader = await otherProcess(file);
      try {
        await reader.exec('PRAGMA wal_autocheckpoint = 0; BEGIN');
        expect(await reader.all('SELECT count(*) AS n FROM klienci')).toEqual([{ n: 3 }]);
        const done = await apply(file, '7');
        expect(done.steps.find((s) => s.table === 'klienci')?.rows).toBe(1);
        // The reader is still inside its transaction: its picture is the old one.
        expect(await reader.all('SELECT count(*) AS n FROM klienci')).toEqual([{ n: 3 }]);
        expect(count(file, 'klienci')).toBe(2);
        await reader.exec('COMMIT');
        expect(await reader.all('SELECT count(*) AS n FROM klienci')).toEqual([{ n: 2 }]);
      } finally {
        await reader.close();
      }
      sound(file);
    });

    // Not a guarantee but the limit of one, pinned so that nobody writes "erased from the disk": after a
    // committed deletion her e-mail is still in the bytes of the file, until a checkpoint and VACUUM.
    it('a deleted row is still in the bytes of the file until a checkpoint and VACUUM, and the test says so', async () => {
      const file = walFile();
      const holder = await otherProcess(file);
      try {
        // Somebody keeps the file open, as an application does: no checkpoint happens by itself.
        await holder.exec('PRAGMA wal_autocheckpoint = 0');
        await holder.all('SELECT 1 FROM klienci');
        await apply(file, '7');
        expect(count(file, 'klienci', 'id = 7')).toBe(0);
        const bytes = (): string =>
          Buffer.concat([
            readFileSync(file),
            existsSync(`${file}-wal`) ? readFileSync(`${file}-wal`) : Buffer.alloc(0),
          ]).toString('latin1');
        expect(statSync(`${file}-wal`).size).toBeGreaterThan(0);
        expect(bytes()).toContain('bogna.lis@poczta-wymyslona.example');
        await holder.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        await holder.exec('VACUUM');
        await holder.exec('PRAGMA wal_checkpoint(TRUNCATE)');
        expect(bytes()).not.toContain('bogna.lis@poczta-wymyslona.example');
      } finally {
        await holder.close();
      }
    });
  });

  describe('tables without rowid, generated columns and rules on values', () => {
    const RICH = `
      CREATE TABLE klienci (
        id      INTEGER PRIMARY KEY,
        login   TEXT NOT NULL UNIQUE COLLATE NOCASE,
        email   TEXT NOT NULL UNIQUE CHECK (email LIKE '%_@_%'),
        telefon TEXT CHECK (telefon IS NULL OR length(telefon) >= 9),
        nazwisko TEXT NOT NULL CHECK (length(nazwisko) BETWEEN 2 AND 60),
        dlugosc INTEGER GENERATED ALWAYS AS (length(email)) VIRTUAL,
        domena  TEXT GENERATED ALWAYS AS (substr(email, instr(email, '@') + 1)) STORED
      );
      CREATE INDEX klienci_male ON klienci (lower(email));
      CREATE INDEX klienci_domena ON klienci (domena);
      CREATE TABLE koszyk (
        klient_id INTEGER NOT NULL REFERENCES klienci (id),
        towar     TEXT NOT NULL,
        sztuk     INTEGER NOT NULL,
        PRIMARY KEY (klient_id, towar)
      ) WITHOUT ROWID;
      INSERT INTO klienci (id, login, email, telefon, nazwisko) VALUES
        (7, 'Bogna', 'bogna.lis@poczta-wymyslona.example', '+48 600 700 800', 'Lis'),
        (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example', '500600700', 'Kuna');
      INSERT INTO koszyk VALUES (7, 'herbata', 1), (7, 'miód', 2), (8, 'kawa', 1), (8, 'herbata', 3);
    `;

    // Catches: a deletion that finds rows by rowid in a table that has none, or by the first column of a key
    // of two (it would take the tea of Cezary with the tea of Bogna).
    it('WITHOUT ROWID with a key of two columns: her rows go, the same goods of another client stay', async () => {
      const file = newFile(RICH);
      const done = await apply(file, '7');
      expect(done.steps.find((s) => s.table === 'koszyk')).toMatchObject({
        action: 'delete',
        rows: 2,
      });
      expect(query(file, 'SELECT klient_id, towar, sztuk FROM koszyk ORDER BY towar')).toEqual([
        { klient_id: 8, towar: 'herbata', sztuk: 3 },
        { klient_id: 8, towar: 'kawa', sztuk: 1 },
      ]);
      sound(file);
    });

    // Catches: an UPDATE that names a generated column (SQLite refuses it and the run fails), a new value
    // that breaks a CHECK or meets a UNIQUE one (half an anonymization), and an index on an expression that
    // no longer agrees with its table.
    it('anonymization passes CHECK and UNIQUE, never writes a generated column, and the indexes stay sound', async () => {
      const file = newFile(RICH);
      const before = snapshot(file);
      const done = await apply(file, '7', 'anonymize');
      const columns = done.steps.flatMap((s) => s.columns.map((c) => `${s.table}.${c}`));
      expect(columns).toEqual(expect.arrayContaining(['klienci.email']));
      expect(columns).not.toEqual(expect.arrayContaining(['klienci.dlugosc']));
      expect(columns).not.toEqual(expect.arrayContaining(['klienci.domena']));
      const [row] = query(file, 'SELECT * FROM klienci WHERE id = 7');
      expect(JSON.stringify(row)).not.toMatch(/bogna|Lis"|600 700/);
      // SQLite computed the generated columns from the new value.
      expect(row?.['dlugosc']).toBe(String(row?.['email']).length);
      expect(row?.['domena']).toBe(String(row?.['email']).split('@')[1]);
      // Every CHECK still holds, and the indexes agree with the table.
      expect(count(file, 'klienci', "NOT (email LIKE '%_@_%')")).toBe(0);
      expect(count(file, 'klienci', 'length(nazwisko) NOT BETWEEN 2 AND 60')).toBe(0);
      sound(file);
      expect(snapshot(file)['klienci']?.filter((r) => r.includes('cezary'))).toEqual(
        before['klienci']?.filter((r) => r.includes('cezary')),
      );
      expect(snapshot(file)['koszyk']).toEqual(before['koszyk']);
    });

    // Catches: an UPDATE that runs into a rule of the file in the middle of the run, and an e-mail that stays
    // without a word. As on PostgreSQL the column is left out before anything is written, and named.
    it('a CHECK that no placeholder can pass: the column is named as staying, and the rule still holds', async () => {
      const file = newFile(`
        CREATE TABLE klienci (
          id INTEGER PRIMARY KEY,
          email TEXT NOT NULL CHECK (email LIKE '%@poczta-wymyslona.example'),
          nazwisko TEXT NOT NULL
        );
        CREATE TABLE adresy (id INTEGER PRIMARY KEY, klient_id INTEGER NOT NULL REFERENCES klienci (id), ulica TEXT);
        INSERT INTO klienci VALUES (7, 'bogna.lis@poczta-wymyslona.example', 'Lis');
        INSERT INTO adresy VALUES (1, 7, 'ul. Krótka 1, Puck');
      `);
      const before = snapshot(file);
      const r = await apply(file, '7', 'anonymize');
      expect(r.skipped).toEqual([
        expect.objectContaining({
          table: 'klienci',
          column: 'email',
          reason: expect.stringMatching(/CHECK/) as string,
        }),
      ]);
      expect(r.steps.flatMap((s) => s.columns)).not.toContain('email');
      const after = snapshot(file);
      // The e-mail is as it was, the rest of her row is not, and the row count is the same.
      expect(after['klienci']?.[0]).toMatch(/^7\|'bogna\.lis@poczta-wymyslona\.example'\|'anon_/);
      expect(after['adresy']).toEqual(['1|7|NULL']);
      expect(before['klienci']).toHaveLength(1);
      expect(count(file, 'klienci', "NOT (email LIKE '%@poczta-wymyslona.example')")).toBe(0);
      sound(file);
    });
  });

  describe('foreign keys that the writers of the file do not enforce', () => {
    const KEYS = `
      CREATE TABLE klienci (id INTEGER PRIMARY KEY, email TEXT, polecil INTEGER REFERENCES klienci (id) ON DELETE SET NULL);
      CREATE TABLE adresy (id INTEGER PRIMARY KEY, klient_id INTEGER NOT NULL REFERENCES klienci (id) ON DELETE CASCADE, ulica TEXT, kontakt TEXT);
      CREATE TABLE paczki (id INTEGER PRIMARY KEY, adres_id INTEGER REFERENCES adresy (id) ON DELETE CASCADE, numer TEXT);
      CREATE TABLE oceny (id INTEGER PRIMARY KEY, klient_id INTEGER REFERENCES klienci (id) ON DELETE SET NULL, gwiazdki INTEGER);
      INSERT INTO klienci VALUES (7, 'bogna.lis@poczta-wymyslona.example', NULL), (8, 'cezary.kuna@poczta-wymyslona.example', 7), (9, 'daria.rys@poczta-wymyslona.example', 8);
      INSERT INTO adresy VALUES (1, 7, 'ul. Krótka 1, Puck', NULL), (2, 8, 'ul. Długa 2, Hel', NULL),
        -- a row of a client who was deleted by a program with the keys off: an orphan, with her e-mail in it
        (3, 99, 'ul. Stara 9, Puck', 'bogna.lis@poczta-wymyslona.example');
      INSERT INTO paczki VALUES (1, 1, 'PL-0001'), (2, 2, 'PL-0002'), (3, 3, 'PL-0003');
      INSERT INTO oceny VALUES (1, 7, 5), (2, 8, 4);
    `;

    // Catches: a deletion in an order that the keys refuse, and one that leaves rows pointing at nobody. It
    // does not depend on the keys being on: the engine deletes the rows of every table itself (seen by
    // breaking the code: with `foreign_keys` off this test stays green, and the next one goes red).
    it('a deletion over CASCADE and SET NULL keys: every row of hers goes, and no new orphan is made', async () => {
      const file = newFile(KEYS);
      const orphans = (): number =>
        Number(
          query<{ n: number }>(file, 'SELECT count(*) AS n FROM pragma_foreign_key_check')[0]?.n,
        );
      // The file itself is opened by its programs without them: the old orphan is there.
      expect(orphans()).toBe(1);
      const done = await apply(file, '7', 'delete', {
        yaml: yaml('klienci', 'id'),
        rulesOnly: true,
        writes: true,
      });
      expect(count(file, 'klienci', 'id = 7')).toBe(0);
      expect(count(file, 'adresy', 'klient_id = 7')).toBe(0);
      expect(count(file, 'paczki', 'adres_id = 1')).toBe(0);
      // A link to her from a row that stays is emptied, the row itself is as it was.
      expect(query(file, 'SELECT id, polecil FROM klienci ORDER BY id')).toEqual([
        { id: 8, polecil: null },
        { id: 9, polecil: 8 },
      ]);
      expect(count(file, 'oceny', 'klient_id = 7')).toBe(0);
      // Other people: address, parcel and rating untouched.
      expect(count(file, 'adresy', 'klient_id = 8')).toBe(1);
      expect(count(file, 'paczki', 'adres_id = 2')).toBe(1);
      expect(query(file, 'SELECT klient_id, gwiazdki FROM oceny WHERE id = 2')).toEqual([
        { klient_id: 8, gwiazdki: 4 },
      ]);
      // Not one orphan more than before.
      expect(orphans()).toBe(1);
      // The old orphan holds her e-mail and no key leads to it: it is still there, and the result says so.
      expect(count(file, 'adresy', 'id = 3')).toBe(1);
      expect((done.uncovered ?? []).map((u) => u.table)).toContain('adresy');
      sound(file);
    });

    // Catches: a connection with the keys off, as SQLite opens one by default. Her e-mail is repeated in a
    // table whose key follows the parent (ON UPDATE CASCADE). The engine changes the parent and leaves the
    // child to the key; with the keys off the old e-mail would stay in the child, in a run called complete.
    it('the keys are on in our connection: a value that a key repeats elsewhere changes there too', async () => {
      const file = newFile(`
        CREATE TABLE klienci (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, nazwisko TEXT);
        CREATE TABLE logowania (
          id INTEGER PRIMARY KEY,
          email TEXT NOT NULL REFERENCES klienci (email) ON UPDATE CASCADE ON DELETE CASCADE,
          kiedy TEXT
        );
        INSERT INTO klienci VALUES (7, 'bogna.lis@poczta-wymyslona.example', 'Lis'), (8, 'cezary.kuna@poczta-wymyslona.example', 'Kuna');
        INSERT INTO logowania VALUES (1, 'bogna.lis@poczta-wymyslona.example', '2026-05-01'), (2, 'cezary.kuna@poczta-wymyslona.example', '2026-05-02'), (3, 'bogna.lis@poczta-wymyslona.example', '2026-05-03');
      `);
      await apply(file, '7', 'anonymize', {
        // whose a row of `logowania` is: said by a person, as the engine asks
        yaml: yaml('klienci', 'id', 'tables:\n  logowania:\n    owner: email\n'),
        rulesOnly: true,
        writes: true,
      });
      const [she] = query<{ email: string }>(file, 'SELECT email FROM klienci WHERE id = 7');
      expect(she?.email).not.toMatch(/bogna/);
      expect(query(file, 'SELECT email FROM logowania ORDER BY id')).toEqual([
        { email: she?.email },
        { email: 'cezary.kuna@poczta-wymyslona.example' },
        { email: she?.email },
      ]);
      expect(JSON.stringify(snapshot(file))).not.toMatch(/bogna\.lis/);
      expect(query(file, 'SELECT count(*) AS n FROM pragma_foreign_key_check')).toEqual([{ n: 0 }]);
    });

    // Catches: a run on a table SQLite cannot check. With the keys on, every change of a table whose key
    // names columns that are not unique in the parent ends with "foreign key mismatch", in the middle.
    it('a key that names columns which are not unique in the parent: refused before the first change', async () => {
      const file = newFile(`${SKLEP}
        CREATE TABLE rabaty (id INTEGER PRIMARY KEY, email TEXT REFERENCES klienci (email), procent INTEGER);
        INSERT INTO rabaty VALUES (1, 'bogna.lis@poczta-wymyslona.example', 10);`);
      const before = snapshot(file);
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('scope_refused');
      expect(f.text).toMatch(/sqlite_table/);
      expect(snapshot(file)).toEqual(before);
    });

    describe('a key whose parent column compares loosely (COLLATE)', () => {
      const loose = (collation: string, hers: string, his: string): string => `
        CREATE TABLE klienci (id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE ${collation}, email TEXT);
        CREATE TABLE zamowienia (
          id INTEGER PRIMARY KEY,
          login TEXT NOT NULL REFERENCES klienci (login) ON UPDATE CASCADE ON DELETE CASCADE,
          towar TEXT
        );
        INSERT INTO klienci VALUES (7, 'Bogna', 'bogna.lis@poczta-wymyslona.example'), (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example');
        INSERT INTO zamowienia VALUES (1, 'Bogna', 'kubek'), (2, '${hers}', 'talerz'), (3, 'Cezary', 'miska'), (4, '${his}', 'sitko');
      `;
      const orders = {
        yaml: yaml('klienci', 'id', 'tables:\n  zamowienia:\n    owner: login\n'),
        rulesOnly: true,
        writes: true,
      };
      const plan = (file: string, mode: 'delete' | 'anonymize' = 'delete') =>
        connector(file, driver, { ...orders, writes: false }).delete('7', mode);

      // Catches: a plan that counts by its own comparison what SQLite follows by the parent's. Under NOCASE the
      // order `BOGNA` belongs to `Bogna` for SQLite: its cascade reaches it, and the plan held one order of two.
      // Before, the plan said nothing and the real run ended with "changed 3 rows and the plan explains 2".
      it.each(['delete', 'anonymize'] as const)(
        'NOCASE, %s: the row only the collation reaches is counted and named, and nothing runs',
        async (mode) => {
          const file = newFile(loose('NOCASE', 'BOGNA', 'CEZARY'));
          const before = snapshot(file);
          const seen = await plan(file, mode);
          // One row: hers. The same kind of row of Cezary is not counted as hers.
          expect(seen.refusals).toContainEqual({
            table: 'zamowienia',
            cause: 'collation_key',
            rows: 1,
            columns: ['login'],
          });
          const f = await failure(apply(file, '7', mode, orders));
          expect(f.stop).toBe('scope_refused');
          expect(f.text).toMatch(/collation_key/);
          expect(f.text).not.toMatch(/unplanned_change/);
          expect(snapshot(file)).toEqual(before);
        },
      );

      it('NOCASE: once a person has written her value the same way, both orders go and the others stay', async () => {
        const file = newFile(loose('NOCASE', 'BOGNA', 'CEZARY'));
        query(file, "UPDATE zamowienia SET login = 'Bogna' WHERE id = 2 RETURNING id");
        expect((await plan(file)).refusals ?? []).toEqual([]);
        const done = await apply(file, '7', 'delete', orders);
        expect(done.steps.find((s) => s.table === 'zamowienia')?.rows).toBe(2);
        expect(query(file, 'SELECT id, login FROM zamowienia ORDER BY id')).toEqual([
          { id: 3, login: 'Cezary' },
          { id: 4, login: 'CEZARY' },
        ]);
        sound(file);
      });

      // Catches: a count made with a comparison of this program instead of SQLite's own. RTRIM ignores spaces
      // at the end and nothing else.
      it('RTRIM: a value with spaces at the end is reached and named; one with a space in front is not', async () => {
        const file = newFile(loose('RTRIM', 'Bogna  ', ' Bogna'));
        const seen = await plan(file);
        expect(seen.refusals).toContainEqual({
          table: 'zamowienia',
          cause: 'collation_key',
          rows: 1,
          columns: ['login'],
        });
        const f = await failure(apply(file, '7', 'delete', orders));
        expect(f.stop).toBe('scope_refused');
      });

      // Catches: NOCASE taken for a fold of every letter. SQLite folds the 26 letters of ASCII only, so
      // `żaneta` is not under `Żaneta`: no cascade reaches it, and it is not named as reached.
      it('NOCASE is ASCII only: a Polish letter in another case is not reached, and the run goes through', async () => {
        const file = newFile(`
          CREATE TABLE klienci (id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE, email TEXT);
          CREATE TABLE zamowienia (id INTEGER PRIMARY KEY, login TEXT NOT NULL REFERENCES klienci (login) ON DELETE CASCADE, towar TEXT);
          INSERT INTO klienci VALUES (7, 'Żaneta', 'zaneta.sum@poczta-wymyslona.example'), (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example');
          INSERT INTO zamowienia VALUES (1, 'Żaneta', 'kubek'), (2, 'żaneta', 'talerz'), (3, 'Cezary', 'miska');
        `);
        const seen = await plan(file);
        expect((seen.refusals ?? []).filter((r) => r.cause === 'collation_key')).toEqual([]);
        const done = await apply(file, '7', 'delete', orders);
        expect(done.steps.find((s) => s.table === 'zamowienia')?.rows).toBe(1);
        // The row SQLite itself does not give her is still there, an orphan as the shop wrote it.
        expect(query(file, 'SELECT id FROM zamowienia ORDER BY id')).toEqual([
          { id: 2 },
          { id: 3 },
        ]);
      });

      // Catches: a guess about a comparison nobody here has. A collation of the application exists only in the
      // connection of the application, so nothing can be counted: refused, with the reason.
      it('a collation of the application: refused with the reason, nothing changed', async () => {
        const file = newFile(loose('NOCASE', 'BOGNA', 'CEZARY'));
        const db = open(file, { schema: true });
        try {
          db.exec('PRAGMA writable_schema = ON');
          db.exec(
            "UPDATE sqlite_schema SET sql = replace(sql, 'COLLATE NOCASE', 'COLLATE POLSKI') WHERE name = 'klienci'",
          );
        } finally {
          db.close();
        }
        const before = readFileSync(file);
        const f = await failure(apply(file, '7', 'delete', orders));
        expect(f.text).toMatch(/sqlite_collation|collation of its application/);
        expect(f.text).not.toMatch(/during undefined/);
        expect(readFileSync(file).equals(before)).toBe(true);
      });
    });

    // Catches: a change of a virtual table, whose module moves rows in its own tables that no count follows.
    it('rows of a full-text index are never changed, even when a person calls them hers', async () => {
      const file = newFile(`${SKLEP}
        CREATE VIRTUAL TABLE szukaj USING fts5(tresc);
        INSERT INTO szukaj (tresc) VALUES ('Bogna prosi o kontakt: bogna.lis@poczta-wymyslona.example'), ('promocja');`);
      const before = snapshot(file);
      const run = apply(file, '7', 'delete', sklep(), {
        places: [
          { table: 'szukaj', column: 'tresc', answer: 'hers' },
          { table: 'szukaj_content', column: 'c0', answer: 'hers' },
        ],
      });
      const f = await failure(run);
      expect(f.stop).toBe('scope_refused');
      expect(f.text).toMatch(/sqlite_table/);
      expect(snapshot(file)).toEqual(before);
    });
  });

  describe('a full-text index that the shop keeps in step by triggers', () => {
    const FTS = `${SKLEP}
      CREATE VIRTUAL TABLE szukaj USING fts5(email);
      INSERT INTO szukaj (rowid, email) SELECT id, email FROM klienci;
      CREATE TRIGGER klienci_ad AFTER DELETE ON klienci
      BEGIN DELETE FROM szukaj WHERE rowid = old.id; END;
      CREATE TRIGGER klienci_au AFTER UPDATE ON klienci
      BEGIN UPDATE "Szukaj" SET email = new.email WHERE rowid = old.id; END;`;

    // Catches: a plan that names the trigger and lets a person believe the run will work. The module of the
    // index changes rows in its own tables, the count never agrees, and every run was taken back at the end.
    // The plan says so before anything is tried.
    it.each(['delete', 'anonymize'] as const)(
      '%s: the plan already says that the run would be taken back, and the real run changes nothing',
      async (mode) => {
        const file = newFile(FTS);
        const before = snapshot(file);
        const seen = await connector(file, driver, { ...sklep(), writes: false }).delete('7', mode);
        expect(seen.refusals).toContainEqual({
          table: 'klienci',
          cause: 'not_supported',
          rows: null,
          why: 'sqlite_trigger_virtual',
        });
        const f = await failure(apply(file, '7', mode));
        expect(f.stop).toBe('scope_refused');
        expect(f.text).toMatch(/sqlite_trigger_virtual/);
        expect(snapshot(file)).toEqual(before);
      },
    );

    // Catches: a look at the text of the first trigger only. The shop writes through a view whose INSTEAD OF
    // trigger feeds the index, or through a table between; the name of the index is in neither first trigger.
    it.each([
      [
        'a view with an INSTEAD OF trigger',
        `CREATE VIEW do_szukania AS SELECT rowid AS id, email FROM szukaj;
         CREATE TRIGGER widok_usun INSTEAD OF DELETE ON do_szukania
         BEGIN DELETE FROM szukaj WHERE rowid = old.id; END;
         CREATE TRIGGER klienci_ad AFTER DELETE ON klienci
         BEGIN DELETE FROM do_szukania WHERE id = old.id; END;`,
      ],
      [
        'a table between, with a trigger of its own',
        `CREATE TABLE kolejka (id INTEGER PRIMARY KEY, klient INTEGER);
         CREATE TRIGGER kolejka_ai AFTER INSERT ON kolejka
         BEGIN DELETE FROM szukaj WHERE rowid = new.klient; END;
         CREATE TRIGGER klienci_ad AFTER DELETE ON klienci
         BEGIN INSERT INTO kolejka (klient) VALUES (old.id); END;`,
      ],
    ])('the index is reached through %s: the plan says so as well', async (_what, sql) => {
      const file = newFile(`${SKLEP}
        CREATE VIRTUAL TABLE szukaj USING fts5(email);
        INSERT INTO szukaj (rowid, email) SELECT id, email FROM klienci;
        ${sql}`);
      const before = snapshot(file);
      const seen = await connector(file, driver, { ...sklep(), writes: false }).delete(
        '7',
        'delete',
      );
      expect(seen.refusals).toContainEqual({
        table: 'klienci',
        cause: 'not_supported',
        rows: null,
        why: 'sqlite_trigger_virtual',
      });
      const f = await failure(apply(file, '7'));
      expect(f.stop).toBe('scope_refused');
      expect(snapshot(file)).toEqual(before);
    });

    const WITH_INDEX = `${SKLEP}
      CREATE VIRTUAL TABLE szukaj USING fts5(email);
      INSERT INTO szukaj (rowid, email) SELECT id, email FROM klienci;
      CREATE TABLE dziennik (id INTEGER PRIMARY KEY, co TEXT);
      CREATE TABLE dokumenty (id INTEGER PRIMARY KEY, tresc TEXT);`;
    const refusedFor = async (
      file: string,
      mode: 'delete' | 'anonymize',
      options = sklep(),
    ): Promise<string[]> =>
      (
        (await connector(file, driver, { ...options, writes: false }).delete('7', mode)).refusals ??
        []
      )
        .filter((r) => r.why === 'sqlite_trigger_virtual')
        .map((r) => r.table);

    // Catches: the name of the index, or of any shadow table of it, matched as text inside a literal or a
    // comment. An honest shop that only writes a word into its log was refused, and now runs for real.
    it.each([
      [`INSERT INTO dziennik (co) VALUES ('touched szukaj here');`],
      [`INSERT INTO dziennik (co) VALUES ('szukaj'); -- DELETE FROM szukaj\n`],
      [`INSERT INTO dziennik (co) VALUES (/* szukaj_data */ 'szukaj_data, szukaj_idx');`],
      [`INSERT INTO dokumenty (tresc) VALUES ('usunieto z dokumenty i szukaj');`],
    ])('a body that only says the name in a text or a comment is not refused: %s', async (sql) => {
      const file = newFile(`${WITH_INDEX}
        CREATE TRIGGER klienci_ad AFTER DELETE ON klienci BEGIN ${sql} END;
        CREATE TRIGGER adresy_ad AFTER DELETE ON adresy BEGIN ${sql} END;`);
      expect(await refusedFor(file, 'delete')).toEqual([]);
      // No rule says what to do with the log of the shop, so the run is not tried: the plan is the proof.
    });

    // Catches: a reading that a quoting gets past. Each of these does write into the index.
    it.each([
      [`DELETE FROM "Szukaj" WHERE rowid = old.id;`],
      [`DELETE FROM [szukaj] WHERE rowid = old.id;`],
      ['DELETE FROM `szukaj` WHERE rowid = old.id;'],
      [`DELETE FROM 'szukaj' WHERE rowid = old.id;`],
      [
        `INSERT INTO dziennik (co) VALUES ('x');DELETE/**/FROM/* */szukaj--\n WHERE rowid = old.id;`,
      ],
      [`INSERT INTO dziennik (co) VALUES ('--'); DELETE FROM szukaj WHERE rowid = old.id;`],
      [`INSERT INTO 'szukaj'(szukaj) VALUES ('rebuild');`],
    ])('every quoting of the name stays refused: %s', async (sql) => {
      const file = newFile(`${WITH_INDEX}
        CREATE TRIGGER klienci_ad AFTER DELETE ON klienci BEGIN ${sql} END;`);
      const before = snapshot(file);
      expect(await refusedFor(file, 'delete')).toEqual(['klienci']);
      expect((await failure(apply(file, '7'))).stop).toBe('scope_refused');
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: an UPDATE trigger counted for a run that only deletes, and a DELETE trigger for one that only
    // updates. The deletion below really runs, with the trigger in the file, and the index is untouched.
    it.each([
      [
        'directly',
        `CREATE TRIGGER klienci_au AFTER UPDATE ON klienci
         BEGIN UPDATE szukaj SET email = new.email WHERE rowid = old.id; END;`,
      ],
      [
        'with UPDATE OF a column',
        `CREATE TRIGGER klienci_au AFTER UPDATE OF email ON klienci
         BEGIN UPDATE szukaj SET email = new.email WHERE rowid = old.id; END;`,
      ],
      [
        'through a view',
        `CREATE VIEW do_szukania AS SELECT rowid AS id, email FROM szukaj;
         CREATE TRIGGER widok_zmien INSTEAD OF UPDATE ON do_szukania
         BEGIN UPDATE szukaj SET email = new.email WHERE rowid = old.id; END;
         CREATE TRIGGER klienci_au AFTER UPDATE ON klienci
         BEGIN UPDATE do_szukania SET email = new.email WHERE id = old.id; END;`,
      ],
      [
        'through a table between',
        `CREATE TABLE kolejka (id INTEGER PRIMARY KEY, klient INTEGER);
         CREATE TRIGGER kolejka_ai AFTER INSERT ON kolejka
         BEGIN DELETE FROM szukaj WHERE rowid = new.klient; END;
         CREATE TRIGGER klienci_au AFTER UPDATE ON klienci
         BEGIN INSERT INTO kolejka (klient) VALUES (old.id); END;`,
      ],
    ])(
      'an UPDATE trigger that feeds the index %s: a deletion runs, an anonymization is refused',
      async (_how, sql) => {
        const file = newFile(`${WITH_INDEX}
        ${sql}`);
        expect(await refusedFor(file, 'anonymize')).toEqual(['klienci']);
        const before = snapshot(file);
        expect((await failure(apply(file, '7', 'anonymize'))).stop).toBe('scope_refused');
        expect(snapshot(file)).toEqual(before);
        expect(await refusedFor(file, 'delete')).toEqual([]);
        const index = query(file, 'SELECT rowid, email FROM szukaj ORDER BY rowid');
        await apply(file, '7');
        expect(count(file, 'klienci')).toBe(2);
        expect(count(file, 'adresy', 'klient_id = 7')).toBe(0);
        expect(query(file, 'SELECT rowid, email FROM szukaj ORDER BY rowid')).toEqual(index);
      },
    );

    // Catches: the same the other way, and a table whose rows the run does update in a deletion: the address
    // of a person who goes is emptied by the rule (detach), so its UPDATE trigger does fire.
    it('a DELETE trigger does not refuse an anonymization, and an UPDATE trigger on a detached table refuses a deletion', async () => {
      const onDelete = newFile(`${WITH_INDEX}
        CREATE TRIGGER klienci_ad AFTER DELETE ON klienci
        BEGIN DELETE FROM szukaj WHERE rowid = old.id; END;`);
      expect(await refusedFor(onDelete, 'anonymize')).toEqual([]);
      expect(await refusedFor(onDelete, 'delete')).toEqual(['klienci']);
      // Nothing keeps the index in step with a cleaning, so her address stays in it: that is said first now, because
      // after the cleaning no run would find it. Whoever builds the index anew says so.
      expect((await failure(apply(onDelete, '7', 'anonymize'))).stop).toBe('decision_needed');
      const places = ['szukaj', 'szukaj_content'].map((table) => ({
        table,
        column: table === 'szukaj' ? 'email' : 'c0',
        answer: 'not_hers' as const,
      }));
      await apply(onDelete, '7', 'anonymize', sklep(), { places });
      expect(count(onDelete, 'klienci')).toBe(3);
      expect(count(onDelete, 'szukaj')).toBe(3);

      // Her employee keeps his row and loses the link to her: that is an UPDATE of `klienci` in a deletion.
      const detached = newFile(`${WITH_INDEX}
        ALTER TABLE klienci ADD COLUMN opiekun INTEGER REFERENCES klienci (id) ON DELETE SET NULL;
        UPDATE klienci SET opiekun = 7 WHERE id = 8;
        CREATE TRIGGER klienci_au AFTER UPDATE ON klienci
        BEGIN UPDATE szukaj SET email = new.email WHERE rowid = old.id; END;`);
      const before = snapshot(detached);
      const seen = await connector(detached, driver, { ...sklep(), writes: false }).delete(
        '7',
        'delete',
      );
      expect(
        seen.steps.some((s) => s.table === 'klienci' && s.action !== 'delete' && s.rows > 0),
        JSON.stringify(seen.steps),
      ).toBe(true);
      expect(await refusedFor(detached, 'delete')).toEqual(['klienci']);
      expect((await failure(apply(detached, '7'))).stop).toBe('scope_refused');
      expect(snapshot(detached)).toEqual(before);
    });

    // Catches: a refusal for every trigger. One that writes into a plain table is counted as before, and one
    // whose text only holds the name inside a longer word is not taken for a writer of the index.
    it('a trigger that only has the name of the index inside a longer name is not refused for it', async () => {
      const file = newFile(`${SKLEP}
        CREATE VIRTUAL TABLE szukaj USING fts5(email);
        CREATE TABLE szukaj_dziennik (id INTEGER PRIMARY KEY, co TEXT);
        CREATE TRIGGER klienci_ad AFTER DELETE ON klienci
        BEGIN INSERT INTO szukaj_dziennik (co) VALUES ('usunieto'); END;`);
      const seen = await connector(file, driver, { ...sklep(), writes: false }).delete(
        '7',
        'delete',
      );
      expect((seen.refusals ?? []).filter((r) => r.why === 'sqlite_trigger_virtual')).toEqual([]);
    });
  });

  describe('another writer', () => {
    const quick = {
      ...sklep(),
      config: (c: ReturnType<typeof parseConnectorConfig>['config']) => ({
        ...c,
        connection: { ...c.connection, lockTimeoutMs: 400 },
      }),
    };

    // Catches: a run that waits for ever for a file somebody is writing, or that goes on without the lock.
    it('a second connection that is writing: SQLITE_BUSY after our time limit, and nothing changed', async () => {
      const file = newFile(SKLEP);
      const before = snapshot(file);
      const writer = await otherProcess(file);
      try {
        await writer.exec('BEGIN IMMEDIATE');
        const started = Date.now();
        const f = await failure(apply(file, '7', 'delete', quick));
        const took = Date.now() - started;
        expect(f.text).toMatch(/SQLITE_BUSY/);
        expect(took).toBeGreaterThanOrEqual(300);
        expect(took).toBeLessThan(20_000);
        await writer.exec('ROLLBACK');
      } finally {
        await writer.close();
      }
      expect(snapshot(file)).toEqual(before);
    });

    // Catches: the same with a lock that only another process holds (locks of one process can hide each other).
    it('another process that is writing: the same, and the run goes through once it has ended', async () => {
      const file = newFile(SKLEP);
      const before = snapshot(file);
      const code = `
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(process.argv[1]);
        db.exec('BEGIN IMMEDIATE');
        db.exec("INSERT INTO adresy (id, klient_id, ulica) VALUES (50, 8, 'ul. Inna 5, Hel')");
        process.stdout.write('locked\\n');
        process.stdin.once('data', () => { db.exec('COMMIT'); db.close(); process.exit(0); });
      `;
      const child = spawn(process.execPath, ['-e', code, file], {
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      try {
        await new Promise<void>((resolve, reject) => {
          child.stdout.once('data', () => resolve());
          child.once('error', reject);
          child.once('exit', () => reject(new Error('the other process ended early')));
        });
        const f = await failure(apply(file, '7', 'delete', quick));
        expect(f.text).toMatch(/SQLITE_BUSY/);
        expect(snapshot(file)).toEqual(before);
      } finally {
        const ended = new Promise((resolve) => child.once('exit', resolve));
        child.stdin.write('go\n');
        await ended;
      }
      // The other process committed its row; ours runs now and leaves that row alone.
      const done = await apply(file, '7', 'delete', quick);
      expect(done.steps.find((s) => s.table === 'klienci')?.rows).toBe(1);
      expect(count(file, 'adresy', 'id = 50')).toBe(1);
    });

    // Catches: BEGIN DEFERRED. With it another program could add a row of hers after the plan of the run was
    // counted and before its COMMIT. Inside our transaction nobody else may write at all. In WAL mode, where
    // a reader stops no writer, only the write lock taken at BEGIN does that.
    it('from the plan inside the run to its COMMIT nobody else can write', async () => {
      const file = newFile(SKLEP);
      query(file, 'PRAGMA journal_mode = WAL');
      let tried = false;
      await apply(file, '7', 'delete', sklep(), {
        confirm: () => {
          // Another process, while this one stands inside its transaction.
          const other = otherProcessOnce(
            file,
            "INSERT INTO adresy (id, klient_id, ulica) VALUES (60, 7, 'ul. Nowa 1')",
          );
          expect(other.error).toMatch(/locked|busy/i);
          tried = true;
          return [];
        },
      });
      expect(tried).toBe(true);
      expect(count(file, 'adresy', 'klient_id = 7')).toBe(0);
    });

    // Catches: a real run that deletes by a plan a person saw yesterday. A row of hers added after the plan
    // makes the facts differ: the run stops, says the plan changed, and takes everything back.
    it('a row added between the plan a person saw and the real run: stopped and rolled back', async () => {
      const file = newFile(SKLEP);
      const seen = await connector(file, driver, { ...sklep(), writes: false }).delete(
        '7',
        'delete',
      );
      query(
        file,
        "INSERT INTO adresy (id, klient_id, ulica) VALUES (61, 7, 'ul. Druga 2, Puck') RETURNING id",
      );
      const before = snapshot(file);
      const f = await failure(
        apply(file, '7', 'delete', sklep(), {
          confirm: (facts) =>
            JSON.stringify(facts.rows) === JSON.stringify(seen.plan?.rows) ? [] : ['rows'],
        }),
      );
      expect(f.stop).toBe('plan_changed');
      expect(snapshot(file)).toEqual(before);
      expect(count(file, 'adresy', 'klient_id = 7')).toBe(2);
    });
  });
});
