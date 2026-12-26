/**
 * `init` and `check` say of a table of goods that nothing has to be done. When a change adds a column that
 * ends that, `pr` says so, as new, and does not speak as if the table had always waited.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const SHOP =
  'CREATE TABLE klienci (id int PRIMARY KEY, email text, uwagi text);\n' +
  'CREATE TABLE produkty (id int PRIMARY KEY, nazwa text, cena numeric);\n';

async function shop(first: string, change: string) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-lista-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const code = await main(args, {
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      env: {},
      cwd: dir,
    });
    return { code, out, err };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  put('db/1.sql', first);
  const before = await run('scan');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'start');
  git('checkout', '-q', '-b', 'zmiana');
  put('db/2.sql', change);
  await run('scan');
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'zmiana');
  return { before, pr: await run('pr', '--base', 'main') };
}
const about = (text: string, table: string): string[] =>
  text.split('\n').filter((l) => l.includes(`„${table}”`) || l.includes(`„${table}.`));

it('a list of things that gets a column with an open name: one line, new, and it says what changed', async () => {
  const { before, pr } = await shop(SHOP, 'ALTER TABLE produkty ADD COLUMN opis text;\n');
  expect(before.out).toContain('Pominięte jako listy rzeczy: produkty. Nic nie trzeba robić.');
  const lines = about(pr.out, 'produkty');
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('[nowe] Tabela „produkty”: dotąd pominięta jako lista rzeczy');
  expect(lines[0]).toContain('Ta zmiana dodaje kolumnę opis, której nazwa tego nie rozstrzyga');
  expect(pr.out).not.toContain('nikt jej jeszcze nie ocenił');
});

it('two such columns are both named', async () => {
  const { pr } = await shop(
    SHOP,
    'ALTER TABLE produkty ADD COLUMN opis text;\nALTER TABLE produkty ADD COLUMN dopisek text;\n',
  );
  expect(about(pr.out, 'produkty').join('\n')).toMatch(
    /dodaje kolumny (opis, dopisek|dopisek, opis), których nazwy tego nie rozstrzygają/,
  );
});

it('a column that leaves it a list of things changes nothing: pr is silent about the table', async () => {
  const { pr } = await shop(SHOP, 'ALTER TABLE produkty ADD COLUMN waga numeric;\n');
  expect(about(pr.out, 'produkty')).toEqual([]);
});

it('a table that waited before the change is still said to wait, and not as new', async () => {
  const first = `${SHOP}CREATE TABLE wpisy_qx (id int PRIMARY KEY, miara_qz text, uwaga_qv text);\n`;
  const { before, pr } = await shop(first, 'ALTER TABLE wpisy_qx ADD COLUMN dopisek_qy text;\n');
  expect(before.out).not.toMatch(/Pominięte jako listy rzeczy: [^.]*wpisy_qx/);
  const lines = about(pr.out, 'wpisy_qx');
  expect(lines.join('\n')).toContain('nikt jej jeszcze nie ocenił');
  expect(lines.join('\n')).not.toContain('dotąd pominięta jako lista rzeczy');
  expect(lines.find((l) => l.includes('Tabela „wpisy_qx”'))).not.toContain('[nowe]');
});
