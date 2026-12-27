/**
 * The commands of the database on an SQLite file: what works, and what is refused in Polish before the file
 * is opened. The data is the invented shop of `fixtures/postgres-shop`.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  open,
  otherProcess,
  shopSql,
  shopYaml,
} from '../../core/test/integration/sqlite-harness.js';
import {
  knownFromEntitiesOnly,
  refusedOnSqlite,
  noSqliteModulePl,
} from '../src/engine-commands.js';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';
import {
  SQLITE_BYTES_STAY_PL,
  SQLITE_WRITES_REFUSED_PL,
  sqliteProblemPl,
} from '../src/sqlite-pl.js';
import { sqliteSigns } from '../src/sqlite-signs.js';

const temps: string[] = [];
afterAll(() => {
  for (const t of temps) rmSync(t, { recursive: true, force: true, maxRetries: 5 });
});

/** A project folder with the connector config and the shop in `dane/sklep.sqlite`. */
function project(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-cli-sqlite-'));
  temps.push(dir);
  mkdirSync(join(dir, 'dane'));
  const file = join(dir, 'dane', 'sklep.sqlite');
  const db = open(file);
  db.exec(shopSql());
  db.close();
  writeFileSync(join(dir, 'stonekeep.connector.yaml'), shopYaml());
  return { dir, file };
}
async function run(cwd: string, argv: string[], env: Io['env'] = {}) {
  let stdout = '';
  let stderr = '';
  const io: Io = { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t), cwd, env };
  const code = await main(argv, io);
  // Polish for a person: no dash of a machine anywhere.
  expect(`${stdout}${stderr}`).not.toContain('—');
  // On Windows the program is typed `stonekeep.cmd`; the sentences are the same.
  return { code, stdout, stderr: stderr.replaceAll('stonekeep.cmd', 'stonekeep') };
}
const bytes = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');
const OTHERS = [
  'bob.marley.reggae@islandnet.org',
  'carol.danvers@starforce-hq.io',
  'Bobby Marlowe',
];

describe('stonekeep on an SQLite file', () => {
  it('discover, a plan of a deletion, a plan of a copy and a copy work, and leave the file as it was', async () => {
    const { dir, file } = project();
    const env = { STONEKEEP_DATABASE_URL: file };
    const before = bytes(file);

    const discover = await run(dir, ['discover'], env);
    expect(discover.code).toBe(EXIT_OK);
    for (const table of ['users', 'orders', 'invoices']) expect(discover.stdout).toContain(table);

    const plan = await run(dir, ['delete', '--subject', '1'], env);
    expect(plan.code).toBe(EXIT_OK);
    expect(plan.stdout).toMatch(/orders/);
    expect(plan.stdout).toMatch(/invoices/);
    const json = await run(dir, ['delete', '--subject', '1', '--json'], env);
    const report = JSON.parse(json.stdout) as {
      database?: { steps?: { table: string; rows: number }[] };
    };
    expect(JSON.stringify(report)).toMatch(/"table":\s*"orders"/);
    // A later change would take the rows and leave their bytes: the plan says it now, and never inside the JSON.
    expect(plan.stdout).toContain(`Uwaga: ${SQLITE_BYTES_STAY_PL}`);
    expect(SQLITE_BYTES_STAY_PL).toMatch(
      /nie wymazuje jego bajtów.*VACUUM.*secure_delete jest wyłączone/,
    );
    expect(json.stderr).toContain(`uwaga: ${SQLITE_BYTES_STAY_PL}`);
    expect(json.stdout).not.toContain('VACUUM');

    const dry = await run(dir, ['export', '--subject', '1', '--dry-run'], env);
    expect(dry.code).toBe(EXIT_OK);
    const copy = await run(dir, ['export', '--subject', '1', '--out', 'alice.zip'], env);
    expect(copy.code).toBe(EXIT_OK);
    expect(existsSync(join(dir, 'alice.zip'))).toBe(true);

    for (const said of [discover, plan, json, dry, copy])
      for (const other of OTHERS) expect(`${said.stdout}${said.stderr}`).not.toContain(other);
    expect(bytes(file)).toBe(before);
  });

  it.each([
    [['delete', '--subject', '1', '--apply']],
    [['delete', '--subject', '1', '--mode', 'anonymize', '--apply']],
    [['delete', '--subject', '1', '--apply', '--require-closable']],
  ])('%j is refused with one Polish sentence, and the file is not touched', async (argv) => {
    const { dir, file } = project();
    const before = bytes(file);
    const r = await run(dir, argv, { STONEKEEP_DATABASE_URL: file });
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(SQLITE_WRITES_REFUSED_PL);
    expect(r.stdout).toBe('');
    expect(bytes(file)).toBe(before);
    // Before anything is opened: the same sentence where there is no file at all, and none is made.
    const nowhere = await run(dir, argv, { STONEKEEP_DATABASE_URL: join(dir, 'nie-ma.sqlite') });
    expect(nowhere.stderr).toContain(SQLITE_WRITES_REFUSED_PL);
    expect(existsSync(join(dir, 'nie-ma.sqlite'))).toBe(false);
    const unset = await run(dir, argv, {});
    expect(unset.stderr).toContain(SQLITE_WRITES_REFUSED_PL);
  });

  it.each(['mask', 'breach'])('%s is refused in Polish and names what works', async (command) => {
    const { dir, file } = project();
    const before = bytes(file);
    const r = await run(dir, [command], { STONEKEEP_DATABASE_URL: file });
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain(`\`stonekeep ${command}\` nie działa z plikiem SQLite`);
    expect(r.stderr).toContain('Niczego nie odczytano ani nie zmieniono');
    expect(r.stderr).toContain('discover, export i plan usunięcia');
    expect(bytes(file)).toBe(before);
  });

  it('a missing file, a database in memory and an address of a server are said in Polish; no file is made', async () => {
    const { dir } = project();
    const missing = await run(dir, ['discover'], {
      STONEKEEP_DATABASE_URL: join(dir, 'dane', 'inny.sqlite'),
    });
    expect(missing.code).toBe(EXIT_ERROR);
    expect(missing.stderr).toContain(
      'Pod adresem ze zmiennej STONEKEEP_DATABASE_URL nie ma pliku SQLite',
    );
    expect(missing.stderr).toContain('Niczego nie utworzono');
    expect(existsSync(join(dir, 'dane', 'inny.sqlite'))).toBe(false);

    const memory = await run(dir, ['delete', '--subject', '1'], {
      STONEKEEP_DATABASE_URL: ':memory:',
    });
    expect(memory.code).not.toBe(EXIT_OK);
    expect(memory.stdout).toContain('bazę w pamięci');
    expect(memory.stdout).toContain('[SQLite]');
    expect(memory.stdout).not.toContain('postgres');

    const server = await run(dir, ['discover'], {
      STONEKEEP_DATABASE_URL: 'postgres://sklep:tajne-haslo-testowe@baza.example/sklep',
    });
    expect(server.code).toBe(EXIT_ERROR);
    expect(server.stderr).toContain('nie jest plikiem');
    expect(server.stderr).not.toContain('tajne-haslo-testowe');

    writeFileSync(
      join(dir, 'dane', 'notatki.db'),
      'to nie jest baza danych, tylko notatki\n'.repeat(30),
    );
    const other = await run(dir, ['discover'], {
      STONEKEEP_DATABASE_URL: join(dir, 'dane', 'notatki.db'),
    });
    expect(other.code).toBe(EXIT_ERROR);
    expect(other.stderr).toContain('nie jest bazą SQLite');
    expect(other.stderr).not.toContain('notatki\n');
  });

  it('a plan names the rows that a key reaches only by COLLATE NOCASE, in Polish, and reads no request as done', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-cli-sqlite-'));
    temps.push(dir);
    const file = join(dir, 'sklep.sqlite');
    const db = open(file);
    db.exec(`
      CREATE TABLE klienci (id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE, email TEXT);
      CREATE TABLE zamowienia (id INTEGER PRIMARY KEY, login TEXT NOT NULL REFERENCES klienci (login) ON UPDATE CASCADE ON DELETE CASCADE, towar TEXT);
      INSERT INTO klienci VALUES (7, 'Bogna', 'bogna.lis@poczta-wymyslona.example'), (8, 'Cezary', 'cezary.kuna@poczta-wymyslona.example');
      INSERT INTO zamowienia VALUES (1, 'Bogna', 'kubek'), (2, 'BOGNA', 'talerz'), (3, 'Cezary', 'miska');
    `);
    db.close();
    writeFileSync(
      join(dir, 'stonekeep.connector.yaml'),
      'version: 1\nconnector: sqlite\nsubject:\n  table: klienci\n  key: id\ntables:\n  zamowienia:\n    owner: login\n',
    );
    const before = bytes(file);
    const plan = await run(dir, ['delete', '--subject', '7'], { STONEKEEP_DATABASE_URL: file });
    expect(plan.code).toBe(5);
    // Her order written `BOGNA`: one row, counted with the comparison of SQLite itself, and what to do about it.
    expect(plan.stdout).toMatch(
      /ODMOWA\s+zamowienia: klucz obcy łączy te wiersze z osobą tylko dlatego/,
    );
    expect(plan.stdout).toContain(
      '(COLLATE NOCASE, RTRIM). SQLite sam by je usunął lub zmienił, a plan ich nie liczy (1 wiersz)',
    );
    expect(plan.stdout).toContain(
      'Sprawdź, czyje są, i zapisz w nich tę wartość dokładnie tak jak w wierszu osoby',
    );
    expect(plan.stdout).not.toContain('Wniosek można zamknąć');
    expect(bytes(file)).toBe(before);
  });

  it('a plan on a file that another process holds says so in Polish, and no sentence has "undefined" in it', async () => {
    const { dir, file } = project();
    const env = { STONEKEEP_DATABASE_URL: file };
    const yamlPath = join(dir, 'stonekeep.connector.yaml');
    // A short wait, so that the test does not take a minute.
    writeFileSync(
      yamlPath,
      readFileSync(yamlPath, 'utf8').replace(
        /^connection:\n/m,
        'connection:\n  lockTimeoutMs: 300\n',
      ),
    );
    expect(readFileSync(yamlPath, 'utf8')).toContain('lockTimeoutMs: 300');
    const holder = await otherProcess(file);
    try {
      await holder.exec('BEGIN EXCLUSIVE');
      for (const argv of [
        ['delete', '--subject', '1'],
        ['delete', '--subject', '1', '--mode', 'anonymize'],
        ['export', '--subject', '1', '--dry-run'],
        ['discover'],
      ]) {
        const r = await run(dir, argv, env);
        expect(r.code, argv.join(' ')).not.toBe(EXIT_OK);
        expect(`${r.stdout}${r.stderr}`, argv.join(' ')).toContain(
          'Plik SQLite jest zajęty przez inny program',
        );
        expect(`${r.stdout}${r.stderr}`, argv.join(' ')).not.toMatch(/undefined/);
      }
      const json = await run(dir, ['delete', '--subject', '1', '--json'], env);
      expect(json.stdout).toContain('SQLITE_BUSY during delete');
      expect(`${json.stdout}${json.stderr}`).not.toMatch(/undefined/);
    } finally {
      await holder.close();
    }
  });

  it('another SQLite file in the folder is named by discover, by a plan and by a copy', async () => {
    const { dir, file } = project();
    const second = open(join(dir, 'dane', 'archiwum.db'));
    second.exec('CREATE TABLE stare (email TEXT)');
    second.close();
    const env = { STONEKEEP_DATABASE_URL: file };
    const words = 'w folderze tego pliku jest jeszcze jeden plik SQLite';
    expect((await run(dir, ['discover'], env)).stderr).toContain(words);
    const plan = await run(dir, ['delete', '--subject', '1'], env);
    expect(plan.stdout).toContain(words);
    expect(plan.stdout).not.toMatch(/bez zmian {2}\*/);
    expect((await run(dir, ['export', '--subject', '1', '--dry-run'], env)).stdout).toContain(
      words,
    );
  });
});

describe('the sentences themselves', () => {
  it('refuse every change of an SQLite file and nothing that only reads', () => {
    expect(refusedOnSqlite('delete', { apply: true })).toBe(SQLITE_WRITES_REFUSED_PL);
    expect(refusedOnSqlite('delete', { apply: false })).toBeUndefined();
    expect(refusedOnSqlite('export', { apply: false })).toBeUndefined();
    expect(refusedOnSqlite('discover', { apply: false })).toBeUndefined();
    expect(refusedOnSqlite('mask', { apply: false })).toContain('nie działa z plikiem SQLite');
    expect(refusedOnSqlite('breach', { apply: false })).toContain('nie działa z plikiem SQLite');
    expect(SQLITE_WRITES_REFUSED_PL).toContain('Pliku nie otwarto i niczego nie zmieniono');
    expect(SQLITE_WRITES_REFUSED_PL).toContain('niezależny przegląd');
    expect(SQLITE_WRITES_REFUSED_PL).toContain('bez --apply');
  });

  it('say what to do on a Node.js without SQLite', () => {
    const text = noSqliteModulePl('v20.11.0');
    expect(text).toContain('v20.11.0');
    expect(text).toContain('Node.js 22.13');
    expect(text).toContain('npm install --save-dev better-sqlite3@12');
    expect(text).not.toContain('—');
  });

  it('translate only what the SQLite connector says', () => {
    expect(sqliteProblemPl('Database error SQLITE_BUSY during delete', 'BAZA')).toContain(
      'Plik SQLite jest zajęty',
    );
    expect(sqliteProblemPl('Database error SQLITE_NOTADB during discover', 'BAZA')).toContain(
      'zmiennej BAZA',
    );
    // PostgreSQL, MySQL and MariaDB: untouched.
    for (const other of [
      'Database error 55P03 (lock_not_available) during delete, table "orders"',
      'Database error ER_LOCK_WAIT_TIMEOUT during delete',
      'Database connection or driver error during discover (ECONNREFUSED)',
      'More than one person has this key',
    ])
      expect(sqliteProblemPl(other)).toBeUndefined();
  });

  it('say of models of Mongoose and dbt that this command does not cover them, in a sentence of their own', () => {
    const field = (id: string, source: string) => ({ id, source });
    const text = knownFromEntitiesOnly([
      field('Klient.email', 'mongoose'),
      field('zamowienia.email', 'dbt'),
      field('pacjenci.pesel', 'sql'),
    ]);
    expect(text).toBe(
      'ostrzeżenie: mapa danych zna pola (2) ze schematów, które nie opisują tej bazy (modele Mongoose, modele dbt): Klient.email, zamowienia.email. ' +
        'To polecenie ich nie obejmuje, więc jego wynik nie mówi nic o tych danych. ' +
        'Dokumenty MongoDB czyta osobne polecenie `stonekeep mongo`. Z hurtownią opisaną w dbt program się nie łączy.\n',
    );
    // No advice to add SQL migrations for documents: that would not help.
    expect(text).not.toContain('zrzut schematu SQL');
    expect(knownFromEntitiesOnly([field('Opinia.autor', 'mongoose')])).not.toContain('dbt');
    // The sentence about entities is the one it was, sign by sign, with or without the new one behind it.
    const old =
      'ostrzeżenie: mapa danych zna jedno pole tylko ze schematu w kodzie (encje Doctrine, tabele Drizzle): P.kod. ' +
      'Polecenia działające na bazie nie biorą takich pól z mapy. Kolumny tych tabel rozpoznaję tylko regułami, po nazwach w bazie, ' +
      'więc kolumna opisana tylko komentarzem albo decyzją w mapie może zostać pominięta. ' +
      'Dodaj do projektu migracje albo zrzut schematu SQL i uruchom `stonekeep scan`, a mapa pozna kolumny bazy.\n';
    expect(knownFromEntitiesOnly([field('P.kod', 'doctrine')])).toBe(old);
    const both = knownFromEntitiesOnly([field('P.kod', 'doctrine'), field('O.autor', 'mongoose')]);
    expect(both?.startsWith(old)).toBe(true);
    expect(both?.split('\n').filter((l) => l.startsWith('ostrzeżenie:'))).toHaveLength(2);
  });
});

describe('init', () => {
  const folder = (files: Record<string, string | Buffer>): string => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-sqlite-'));
    temps.push(dir);
    mkdirSync(join(dir, '.git'));
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    return dir;
  };
  const SQL = 'CREATE TABLE users (\n  id int,\n  email text\n);\n';

  it('sees an SQLite file, a package, the provider of Prisma and the dialect of Drizzle', () => {
    const dir = folder({
      'schema.sql': SQL,
      'package.json': JSON.stringify({
        dependencies: { 'better-sqlite3': '^12.0.0', pg: '^8.0.0' },
      }),
      'prisma/schema.prisma':
        'datasource db {\n  provider = "sqlite"\n  url = "file:./dev.db"\n}\n',
      'drizzle.config.ts': "export default { dialect: 'sqlite' };\n",
      // A file with the ending and without the first bytes of SQLite is no sign.
      'data/eksport.db': 'id;email\n',
    });
    const db = open(join(dir, 'data', 'sklep.sqlite'));
    db.exec('CREATE TABLE t (a)');
    db.close();
    expect(sqliteSigns(dir)).toEqual([
      'plik data/sklep.sqlite',
      'pakiet better-sqlite3',
      'provider Prismy w prisma/schema.prisma',
      'dialekt Drizzle w drizzle.config.ts',
    ]);
    expect(
      sqliteSigns(folder({ 'schema.sql': SQL, 'package.json': '{"dependencies":{"pg":"8"}}' })),
    ).toEqual([]);
  });

  it('says what the program does with SQLite, and says nothing new to every other project', async () => {
    const withSqlite = folder({
      'schema.sql': SQL,
      'package.json': JSON.stringify({
        name: 'sklep',
        dependencies: { 'better-sqlite3': '^12.0.0' },
      }),
    });
    const r = await run(withSqlite, ['init', '.']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('W projekcie widać bazę SQLite (pakiet better-sqlite3).');
    expect(r.stdout).toContain('samego pliku jeszcze nie zmienia');
    expect(r.stdout).toContain('connector: sqlite');

    const without = folder({
      'schema.sql': SQL,
      'package.json': JSON.stringify({ name: 'sklep', dependencies: { pg: '^8.0.0' } }),
    });
    const plain = await run(without, ['init', '.']);
    expect(plain.code).toBe(EXIT_OK);
    expect(plain.stdout).not.toContain('SQLite');
    // The two outputs differ by that one paragraph and by nothing else.
    const paragraph = /\nW projekcie widać bazę SQLite[^\n]*\n/;
    expect(r.stdout.replace(paragraph, '')).toBe(plain.stdout);
  });
});
