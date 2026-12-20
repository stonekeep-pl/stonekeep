/**
 * `export` with the config that the real 0.9.0 wrote (from-0.9.0). It made the ZIP at once. Now what
 * goes in and what is left out is said first, and no row of another person gets in.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main, type Io } from '../src/index.js';

const { strFromU8, unzipSync } = createRequire(new URL('../../core/package.json', import.meta.url))(
  'fflate',
) as typeof import('fflate');
const FIXTURE = fileURLToPath(new URL('./from-0.9.0', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-export-plan-'));
const yaml = join(dir, 'stonekeep.connector.yaml');
const zip = join(dir, 'kopia.zip');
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
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(zip, { force: true });
  url = await harness.newDatabase();
  await sql(url, readFileSync(join(FIXTURE, 'db/001_start.sql'), 'utf8'));
  await sql(
    url,
    `CREATE TABLE dostawcy (id int PRIMARY KEY, email text);
     CREATE TABLE notatki (id int PRIMARY KEY, osoba_id int, osoba_typ text, tresc text);
     INSERT INTO users (id, email, imie_nazwisko) VALUES (1, 'anna@example.test', 'Anna A'), (2, 'bartek@example.test', 'Bartek B');
     INSERT INTO dostawcy VALUES (1, 'dostawca@example.test');
     INSERT INTO orders (id, user_id, adres_dostawy, kwota, status) VALUES (10, 1, 'ulica Anny', 1, 'x'), (20, 2, 'ulica Bartka', 1, 'x');
     INSERT INTO invoices VALUES (1, 10, 'FV/1', 'Anna A', 'ulica Anny', NULL, '2026-01-02'), (2, 20, 'FV/2', 'Bartek B', 'ulica Bartka', NULL, '2026-01-02');
     INSERT INTO notatki VALUES (1, 1, 'user', 'o annie'), (2, 1, 'dostawca', 'o dostawcy 1'), (3, 2, 'user', 'o bartku');`,
  );
});

async function run(argv: string[], answers?: string[]) {
  const io = { stdout: '', stderr: '', asked: [] as string[], planBeforeFile: false };
  const code = await main(argv, {
    stdout: (t) => {
      io.stdout += t;
      if (t.startsWith('Plan kopii')) io.planBeforeFile = !existsSync(zip);
    },
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ...(answers
      ? {
          ask: (q: string) => {
            if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
            io.asked.push(q);
            return Promise.resolve(answers.shift() ?? 'nie');
          },
        }
      : {}),
  } satisfies Io);
  return { code, ...io };
}
const EXPORT = ['export', '--subject-env', 'KTO'];
const OTHERS = ['ulica Bartka', 'Bartek B', 'bartek@example.test', 'o dostawcy 1', 'o bartku'];
const inZip = (): string =>
  Object.values(unzipSync(readFileSync(zip)))
    .map((f) => strFromU8(f))
    .join('\n');
/** What 0.9.0 let people declare for a column without a foreign key. */
const declare = (): void =>
  writeFileSync(
    yaml,
    `${readFileSync(yaml, 'utf8')}  notatki:\n    foreignKeys: [{ column: osoba_id, references: users.id }]\n`,
  );

it('the plan is on the screen before the file, and the file holds only her rows', async () => {
  const r = await run([...EXPORT, '-o', 'kopia.zip']);
  // A note with her number may be about a supplier with the same one: the copy is not complete.
  expect(r.code).toBe(4);
  expect(r.planBeforeFile).toBe(true);
  expect(r.stdout.indexOf('Plan kopii')).toBeLessThan(r.stdout.indexOf('Zapisano kopia.zip'));
  expect(r.stdout).toMatch(/orders +1 wiersz\n/);
  expect(r.stdout).toMatch(/notatki: może zawierać dane tej osoby/);
  expect(r.stdout).toContain('Kopia nie jest pełna');
  for (const hers of ['ulica Anny', 'anna@example.test', 'FV/1']) expect(inZip()).toContain(hers);
  for (const other of OTHERS) expect(inZip()).not.toContain(other);
});

it('a declared key over two kinds of people: left out, and the plan says why', async () => {
  declare();
  const r = await run([...EXPORT, '-o', 'kopia.zip']);
  expect(r.code).toBe(4);
  expect(r.stdout).toContain('Kolumna osoba_typ mówi, z której tabeli jest ten numer');
  expect(r.stdout).not.toMatch(/notatki +\d/);
  for (const other of OTHERS) expect(inZip()).not.toContain(other);
});

it('a question stops it before there is a file', async () => {
  await sql(
    url,
    'ALTER TABLE orders ADD COLUMN obsluguje_id int REFERENCES users (id); UPDATE orders SET obsluguje_id = 1 WHERE id = 20',
  );
  const r = await run([...EXPORT, '-o', 'kopia.zip']);
  expect(r.code).toBe(5);
  expect(r.stdout).toContain('Nie utworzono pliku');
  expect(existsSync(zip)).toBe(false);
});

it('rows of hers that name another person are said before the file', async () => {
  await sql(
    url,
    'ALTER TABLE orders ADD COLUMN polecil_id int REFERENCES users (id); UPDATE orders SET polecil_id = 2 WHERE user_id = 1',
  );
  const open = await run([...EXPORT, '-o', 'kopia.zip']);
  expect(open.code).toBe(5);
  expect(existsSync(zip)).toBe(false);
  writeFileSync(
    yaml,
    readFileSync(yaml, 'utf8').replace(
      /\n {2}orders:.*\n/,
      (line) => `${line}    copyRows: [{ column: polecil_id, action: keep, reason: 'x' }]\n`,
    ),
  );
  const r = await run([...EXPORT, '-o', 'kopia.zip']);
  expect(r.code).toBe(4);
  const said = r.stdout.indexOf(
    'UWAGA: w kopii są też wiersze, które wskazują inne osoby: invoices: 1 wiersz (order_id); orders: 1 wiersz (polecil_id).',
  );
  expect(said).toBeGreaterThan(-1);
  expect(said).toBeLessThan(r.stdout.indexOf('Zapisano kopia.zip'));
});

it('without a place for the file it shows the plan and says what to add', async () => {
  const r = await run(EXPORT);
  expect(r.code).toBe(2);
  expect(r.stdout).toContain('Plan kopii');
  expect(r.stderr).toContain('podaj, gdzie zapisać kopię');
});

it('delete: the question offers no "hers", and the answer is about this request only', async () => {
  declare();
  const script = await run(['delete', '--subject-env', 'KTO']);
  expect(script.stdout).toContain('--place "notatki.osoba_id=not-hers"');
  expect(script.stdout).not.toContain('=hers"');
  const before = readFileSync(yaml, 'utf8');
  const r = await run(['delete', '--subject-env', 'KTO'], ['2', '2', '2', '2']);
  expect(r.stdout).toContain('Sprawdzone, nie ma wśród nich jej wierszy');
  expect(r.stdout).toMatch(/notatki \(osoba_id\): 2 wiersze zostają, bo człowiek ocenił/);
  expect(before).toContain('notatki');
  expect(await sql(url, 'SELECT id FROM notatki')).toHaveLength(3);
});
