/**
 * `stonekeep delete --apply` on an SQLite file, through the command line, on both drivers. The proofs of the
 * write path itself are in `core/test/integration/sqlite-write-proof.int.test.ts`; here is what a person gets:
 * the same flow as on PostgreSQL (a plan code, a report, the journal of the run), the refusal where nobody
 * checked, and what is said after the run. The data is the invented shop of `fixtures/postgres-shop`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import nodeModule from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  count,
  DRIVERS,
  open,
  otherProcess,
  query,
  shopSql,
  shopYaml,
} from '../../core/test/integration/sqlite-harness.js';
import {
  EXIT_NOT_CLOSABLE,
  EXIT_STOPPED,
  refusedInPilot,
  sqliteApplyRefusedPl,
} from '../src/engine-commands.js';
import { EXIT_ERROR, EXIT_OK, type Io } from '../src/index.js';
import { main } from './agreed.js';
import {
  SQLITE_BYTES_LEFT_PL,
  sqliteNotCheckedHerePl,
  sqliteNoWriterPl,
  sqliteProblemPl,
} from '../src/sqlite-pl.js';
import { CARRIED_OUT } from './carried-out.js';
import { someCode } from './planned.js';

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true, maxRetries: 5 });
});

const ALICE = 'alice.liddell@wonderland-mail.net';
/** Only in her own row: her e-mail is also in an invoice, which is kept. */
const HERS_ALONE = 'auth0|alice0001';
const OTHERS = ['bob.marley.reggae@islandnet.org', 'carol.danvers@starforce-hq.io'];

/** A project folder with the connector config and the shop in `dane/sklep.sqlite`. */
function project(more = ''): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-cli-sqlite-apply-'));
  temps.push(dir);
  mkdirSync(join(dir, 'dane'));
  const file = join(dir, 'dane', 'sklep.sqlite');
  const db = open(file);
  db.exec(shopSql());
  if (more !== '') db.exec(more);
  db.close();
  // A short wait for a lock, so that a busy file is said in a moment.
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    shopYaml().replace(/^connection:\n/m, 'connection:\n  lockTimeoutMs: 400\n'),
  );
  return { dir, file };
}
const bytes = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
/**
 * Every row of the people who did not ask, as SQLite itself writes the values. One thing in them is hers: the
 * link of an employee to her as his manager, which the plan empties (`manager_id`), as on PostgreSQL.
 */
const others = (file: string): unknown =>
  ['users', 'addresses', 'orders'].map((table) =>
    query(
      file,
      `SELECT * FROM ${table} WHERE ${table === 'users' ? 'id' : 'user_id'} <> 1 ORDER BY 1`,
    ).map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'manager_id'))),
  );
const planCode = (stdout: string): string => /"code": "(plan1-[^"]+)"/.exec(stdout)?.[1] ?? '';

describe.each(DRIVERS)('stonekeep delete --apply on an SQLite file, %s', (sqliteDriver) => {
  async function run(cwd: string, argv: string[], file: string, more: Partial<Io> = {}) {
    let stdout = '';
    let stderr = '';
    const io: Io = {
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      cwd,
      env: { STONEKEEP_DATABASE_URL: file },
      sqliteDriver,
      ...more,
    };
    const code = await main(argv, io);
    expect(`${stdout}${stderr}`).not.toContain('—');
    expect(`${stdout}${stderr}`).not.toMatch(/undefined/);
    return { code, stdout, stderr: stderr.replaceAll('stonekeep.cmd', 'stonekeep') };
  }
  const code = async (dir: string, file: string, mode: string[] = []): Promise<string> => {
    const dry = await run(dir, ['delete', '--subject', '1', ...mode, '--json'], file);
    const found = planCode(dry.stdout);
    expect(found, dry.stdout.slice(0, 400)).toMatch(/^plan1-/);
    return found;
  };

  it('a deletion: the plan a person saw is carried out, others keep every sign, and the run says what is left to do', async () => {
    const { dir, file } = project();
    const before = others(file);
    const plan = await code(dir, file);
    const r = await run(
      dir,
      ['delete', '--subject', '1', '--apply', '--plan', plan, '-o', 'raport.json'],
      file,
    );
    expect(r.code, `${r.stdout}${r.stderr}`).toBe(EXIT_OK);
    expect(r.stdout).toMatch(CARRIED_OUT);
    expect(count(file, 'users', 'id = 1')).toBe(0);
    expect(count(file, 'addresses', 'user_id = 1')).toBe(0);
    expect(others(file)).toEqual(before);
    // The link of her employee to her is emptied, and nothing else of his row.
    expect(query(file, 'SELECT manager_id FROM users WHERE id = 2')).toEqual([
      { manager_id: null },
    ]);
    expect(query(file, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    // The same report as on PostgreSQL, kept where the person said, and no journal of the run is left.
    const report = JSON.parse(readFileSync(join(dir, 'raport.json'), 'utf8')) as {
      dryRun: boolean;
      status: string;
      connectors: { server?: string }[];
    };
    expect(report).toMatchObject({ dryRun: false, status: 'completed' });
    expect(report.connectors[0]?.server).toBe('sqlite');
    expect(readdirSync(dir).filter((f) => /przebieg|run-note|\.part$/.test(f))).toEqual([]);
    // What the person still has to do, with the two commands, and how the assessment counts it.
    expect(r.stdout).toContain(SQLITE_BYTES_LEFT_PL);
    expect(r.stdout).toContain('VACUUM;');
    expect(r.stdout).toContain('PRAGMA wal_checkpoint(TRUNCATE);');
    expect(r.stdout).toContain('Ocena wniosku tego nie obejmuje');
    expect(r.stdout).not.toContain('Uwaga: usunięcie wiersza z pliku SQLite nie wymazuje');
    // The assessment is the one of the engine: records that are kept without an approval keep it open.
    expect(r.stdout).toContain('Wniosku nie można jeszcze zamknąć');
    for (const other of OTHERS) expect(`${r.stdout}${r.stderr}`).not.toContain(other);
    expect(`${r.stdout}${r.stderr}`).not.toContain(ALICE);

    // A second run finds nobody and changes nothing.
    const again = await run(dir, ['delete', '--subject', '1'], file);
    expect(again.code).toBe(EXIT_STOPPED);
    expect(others(file)).toEqual(before);
  });

  it('the two commands of the notice do erase the bytes, and the program has not run them', async () => {
    const { dir, file } = project();
    // The application has the file open in WAL mode, as it would: no checkpoint happens by itself.
    const app = await otherProcess(file);
    try {
      await app.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
      await app.all('SELECT 1 FROM users');
      const plan = await code(dir, file);
      const r = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', plan], file);
      expect(r.code, `${r.stdout}${r.stderr}`).toBe(EXIT_OK);
      expect(count(file, 'users', 'id = 1')).toBe(0);
      const raw = (): string =>
        Buffer.concat([
          readFileSync(file),
          existsSync(`${file}-wal`) ? readFileSync(`${file}-wal`) : Buffer.alloc(0),
        ]).toString('latin1');
      // Deleted, and still readable in the bytes: the program ran neither command.
      expect(raw()).toContain(HERS_ALONE);
      await app.exec('VACUUM;');
      await app.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      expect(raw()).not.toContain(HERS_ALONE);
    } finally {
      await app.close();
    }
  });

  it('--json: the report on stdout is JSON alone, and the notice goes to stderr', async () => {
    const { dir, file } = project();
    const plan = await code(dir, file);
    const r = await run(
      dir,
      ['delete', '--subject', '1', '--apply', '--plan', plan, '--json'],
      file,
    );
    expect(r.code).toBe(EXIT_OK);
    expect((JSON.parse(r.stdout) as { dryRun: boolean }).dryRun).toBe(false);
    expect(r.stdout).not.toContain('VACUUM');
    expect(r.stderr).toContain(`uwaga: ${SQLITE_BYTES_LEFT_PL}`);
    expect(count(file, 'users', 'id = 1')).toBe(0);
  });

  it('an anonymization: her row stays without her data, and the same notice follows', async () => {
    const { dir, file } = project();
    const before = others(file);
    const mode = ['--mode', 'anonymize'];
    const plan = await code(dir, file, mode);
    const r = await run(
      dir,
      ['delete', '--subject', '1', ...mode, '--apply', '--plan', plan],
      file,
    );
    expect(r.code, `${r.stdout}${r.stderr}`).toBe(EXIT_OK);
    expect(r.stdout).toMatch(CARRIED_OUT);
    expect(count(file, 'users', 'id = 1')).toBe(1);
    expect(JSON.stringify(query(file, 'SELECT * FROM users WHERE id = 1'))).not.toContain('alice');
    expect(others(file)).toEqual(before);
    expect(r.stdout).toContain(SQLITE_BYTES_LEFT_PL);
  });

  it('--require-closable ends with 4 while kept records have no approval, after the run was carried out', async () => {
    const { dir, file } = project();
    const plan = await code(dir, file);
    const r = await run(
      dir,
      ['delete', '--subject', '1', '--apply', '--plan', plan, '--require-closable'],
      file,
    );
    expect(r.code).toBe(EXIT_NOT_CLOSABLE);
    expect(r.stdout).toMatch(CARRIED_OUT);
    expect(count(file, 'users', 'id = 1')).toBe(0);
  });

  it('without a plan code, with a code of no plan and with the code of the other mode nothing is changed', async () => {
    const { dir, file } = project();
    const before = bytes(file);
    const none = await run(dir, ['delete', '--subject', '1', '--apply'], file);
    expect(none.code).not.toBe(EXIT_OK);
    expect(none.stdout).not.toMatch(CARRIED_OUT);
    const wrong = await run(
      dir,
      ['delete', '--subject', '1', '--apply', '--plan', someCode()],
      file,
    );
    expect(wrong.code).toBe(EXIT_STOPPED);
    expect(wrong.stdout).not.toMatch(CARRIED_OUT);
    const other = await code(dir, file, ['--mode', 'anonymize']);
    const mixed = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', other], file);
    expect(mixed.code).toBe(EXIT_STOPPED);
    // A code made long ago: the minute inside it is old.
    const fresh = await code(dir, file);
    const old = fresh.replace(/^plan1-[^-]+-/, 'plan1-1-');
    const expired = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', old], file);
    expect(expired.code).toBe(EXIT_STOPPED);
    expect(expired.stdout).not.toMatch(CARRIED_OUT);
    expect(bytes(file)).toBe(before);
    expect(count(file, 'users', 'id = 1')).toBe(1);
  });

  it('a file that changed between the plan and the run: stopped, and the new row is still there', async () => {
    const { dir, file } = project();
    const plan = await code(dir, file);
    query(
      file,
      "INSERT INTO addresses (user_id, street, postal_code, city) VALUES (1, '3 Looking Glass Row', 'OX2', 'Oxfordshire') RETURNING id",
    );
    const before = bytes(file);
    const r = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', plan], file);
    expect(r.code).toBe(EXIT_STOPPED);
    expect(r.stdout).toContain('To nie jest już plan, który był pokazany');
    expect(r.stdout).not.toMatch(CARRIED_OUT);
    expect(bytes(file)).toBe(before);
  });

  it('another program that is writing: said in Polish after the time limit, nothing changed, and then it goes through', async () => {
    const { dir, file } = project();
    const plan = await code(dir, file);
    const writer = await otherProcess(file);
    try {
      await writer.exec('BEGIN IMMEDIATE');
      const r = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', plan], file);
      expect(r.code).not.toBe(EXIT_OK);
      expect(`${r.stdout}${r.stderr}`).toContain('Plik SQLite jest zajęty przez inny program');
      expect(r.stdout).not.toMatch(CARRIED_OUT);
      await writer.exec('ROLLBACK');
    } finally {
      await writer.close();
    }
    expect(count(file, 'users', 'id = 1')).toBe(1);
    const done = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', plan], file);
    expect(done.code, `${done.stdout}${done.stderr}`).toBe(EXIT_OK);
    expect(count(file, 'users', 'id = 1')).toBe(0);
  });

  // root writes to a file without the right to write, so for root there is no such file
  it.skipIf(process.getuid?.() === 0)(
    'a file this user may not change: said, and not a byte of it is different',
    async () => {
      const { dir, file } = project();
      const plan = await code(dir, file);
      const before = bytes(file);
      chmodSync(file, 0o444);
      try {
        const r = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', plan], file);
        expect(r.code).not.toBe(EXIT_OK);
        expect(r.stdout).not.toMatch(CARRIED_OUT);
        expect(`${r.stdout}${r.stderr}`).toMatch(/SQLITE_READONLY|SQLITE_CANTOPEN/);
        expect(bytes(file)).toBe(before);
      } finally {
        chmodSync(file, 0o644);
      }
    },
  );

  it('macOS and every other system nobody checked: refused before the file is opened, and the plan still works', async () => {
    const { dir, file } = project();
    const plan = await code(dir, file);
    const before = bytes(file);
    for (const platform of ['darwin', 'freebsd', 'sunos']) {
      for (const mode of [[], ['--mode', 'anonymize']]) {
        const r = await run(
          dir,
          ['delete', '--subject', '1', ...mode, '--apply', '--plan', plan],
          file,
          { platform },
        );
        expect(r.code).toBe(EXIT_ERROR);
        expect(r.stderr).toContain(sqliteNotCheckedHerePl(platform));
        expect(r.stdout).toBe('');
      }
      // Before anything is opened: the same where there is no file at all, and none is made.
      const nowhere = await run(
        dir,
        ['delete', '--subject', '1', '--apply', '--plan', plan],
        join(dir, 'nie-ma.sqlite'),
        { platform },
      );
      expect(nowhere.stderr).toContain(sqliteNotCheckedHerePl(platform));
      expect(existsSync(join(dir, 'nie-ma.sqlite'))).toBe(false);
    }
    expect(sqliteNotCheckedHerePl('darwin')).toContain('a to jest macOS');
    expect(sqliteNotCheckedHerePl('darwin')).toContain('Tutaj jej nie sprawdzono');
    expect(bytes(file)).toBe(before);
    const dry = await run(dir, ['delete', '--subject', '1'], file, { platform: 'darwin' });
    expect(dry.code).toBe(EXIT_OK);
    expect(bytes(file)).toBe(before);
  });

  // The sources, as vitest sees them, in a process that can really be killed.
  const LOADER = new URL('./sources-loader.mjs', import.meta.url).href;
  const ENTRY = new URL('../src/index.ts', import.meta.url).href;

  // Reported as skipped, not as passed, where the sources cannot run in a process of their own.
  it.skipIf(!('registerHooks' in nodeModule))(
    'a run that is killed in the middle leaves the file whole: all of her rows or none, and the next run says so',
    { timeout: 240_000 },
    async () => {
      const MANY = 4000;
      const { dir, file } = project(`
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MANY})
        INSERT INTO addresses (user_id, street, postal_code, city)
        SELECT 1, i || ' Rabbit Hole Lane', 'OX1', 'Oxford' FROM n;`);
      const mine = count(file, 'addresses', 'user_id = 1');
      const before = others(file);
      const plan = await code(dir, file);
      const args = [
        ...['delete', '--subject', '1', '--apply', '--plan', plan, '-o', 'raport.json'],
        ...['--database', basename(file)],
      ];
      const io = `{ stdout: (t) => process.stdout.write(t), stderr: (t) => process.stderr.write(t), cwd: process.cwd(), env: process.env, sqliteDriver: ${JSON.stringify(sqliteDriver)} }`;
      const killed = await new Promise<{ signal: string | null }>((done) => {
        const p = spawn(
          process.execPath,
          [
            '--import',
            LOADER,
            '--input-type=module',
            '-e',
            `const { main } = await import(${JSON.stringify(ENTRY)}); process.exitCode = await main(${JSON.stringify(args)}, ${io});`,
          ],
          { cwd: dir, env: { ...process.env, STONEKEEP_DATABASE_URL: file }, stdio: 'ignore' },
        );
        // The journal of SQLite is there from the first change of the transaction to its COMMIT.
        const watch = setInterval(() => {
          if (existsSync(`${file}-journal`)) p.kill('SIGKILL');
        }, 1);
        p.on('exit', (_c, signal) => {
          clearInterval(watch);
          done({ signal });
        });
      });
      expect(killed.signal, 'the run ended before it could be killed').toBe('SIGKILL');
      // Whoever opens the file next takes back what the dead run had begun.
      expect(query(file, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
      const people = count(file, 'users', 'id = 1');
      const left = count(file, 'addresses', 'user_id = 1');
      expect([
        [1, mine],
        [0, 0],
      ]).toContainEqual([people, left]);
      expect(others(file)).toEqual(before);
      expect(existsSync(join(dir, 'raport.json'))).toBe(false);
      // The next run names the interrupted one.
      const next = await run(dir, ['delete', '--subject', '1'], file);
      expect(next.stderr).toContain('Poprzednie usuwanie zostało przerwane');
      // And a new plan carries it out, where the dead run was taken back.
      if (people === 1) {
        const again = await code(dir, file);
        const done = await run(dir, ['delete', '--subject', '1', '--apply', '--plan', again], file);
        expect(done.code, `${done.stdout}${done.stderr}`).toBe(EXIT_OK);
        expect(count(file, 'addresses', 'user_id = 1')).toBe(0);
        expect(others(file)).toEqual(before);
      }
    },
  );
});

describe('where a real run on SQLite is allowed', () => {
  it('Linux and Windows with the SQLite of Node.js 22.13 or with better-sqlite3, and nowhere else', async () => {
    const { sqliteWritesHere } = await import('@stonekeep/core/engine');
    const both = ['node:sqlite', 'better-sqlite3'] as const;
    for (const platform of ['linux', 'win32']) {
      expect(sqliteWritesHere({ platform, node: '22.13.0', drivers: both })).toEqual({
        driver: 'node:sqlite',
      });
      expect(sqliteWritesHere({ platform, node: '26.1.0', drivers: ['node:sqlite'] })).toEqual({
        driver: 'node:sqlite',
      });
      // An older Node.js has its SQLite behind a flag, as an experiment: the package is taken, or nothing.
      expect(sqliteWritesHere({ platform, node: '22.12.0', drivers: both })).toEqual({
        driver: 'better-sqlite3',
      });
      expect(sqliteWritesHere({ platform, node: '20.19.0', drivers: ['better-sqlite3'] })).toEqual({
        driver: 'better-sqlite3',
      });
      expect(
        sqliteWritesHere({ platform, node: '22.12.0', drivers: ['node:sqlite'] }),
      ).toMatchObject({ refused: 'node' });
      expect(sqliteWritesHere({ platform, node: '20.19.0', drivers: [] })).toMatchObject({
        refused: 'node',
      });
    }
    for (const platform of ['darwin', 'freebsd', 'openbsd', 'sunos', 'aix', 'android', ''])
      expect(sqliteWritesHere({ platform, node: '26.1.0', drivers: both })).toMatchObject({
        refused: 'platform',
      });
  });

  it('says each refusal in Polish, with what still works', () => {
    expect(sqliteApplyRefusedPl({ driver: 'node:sqlite' })).toBeUndefined();
    const mac = sqliteApplyRefusedPl({ refused: 'platform', platform: 'darwin', node: '26.1.0' });
    expect(mac).toBe(sqliteNotCheckedHerePl('darwin'));
    expect(mac).toContain('Pliku nie otwarto i niczego nie zmieniono');
    expect(mac).toContain('bez --apply');
    const old = sqliteApplyRefusedPl({ refused: 'node', platform: 'linux', node: '22.12.0' });
    expect(old).toBe(sqliteNoWriterPl('22.12.0'));
    expect(old).toContain('better-sqlite3@12');
    // The engine refuses the same on its own; its sentences are known here.
    expect(
      sqliteProblemPl(
        'Changing an SQLite file was checked on Linux and Windows only, and this system is macOS: it was not checked here. Nothing was opened or changed.',
        'STONEKEEP_DATABASE_URL',
      ),
    ).toBe(sqliteNotCheckedHerePl('darwin'));
    expect(
      sqliteProblemPl(
        'Changing an SQLite file needs the SQLite of Node.js 22.13 or later, or the package better-sqlite3, and this Node.js 22.12.0 has neither. Nothing was opened or changed.',
        'STONEKEEP_DATABASE_URL',
      ),
    ).toBe(sqliteNoWriterPl('22.12.0'));
  });

  it('the pilot kit refuses every real run before it looks at the kind of database', () => {
    expect(refusedInPilot('delete', { apply: true, dryRun: false }, true)).toContain(
      'W wersji pilotażowej Stonekeep tylko czyta projekt i pokazuje plan',
    );
    expect(refusedInPilot('delete', { apply: false, dryRun: false }, true)).toBeUndefined();
    expect(refusedInPilot('delete', { apply: true, dryRun: false }, false)).toBeUndefined();
  });
});
