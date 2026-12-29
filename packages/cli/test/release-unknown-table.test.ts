// A recipient in the report for the client is a statement about a table. Where the code names the table,
// only that table is in the report; where it does not, the report says that the table is not known.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import { main } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const SQL = `CREATE TABLE klienci (id serial PRIMARY KEY, email text NOT NULL, imie text NOT NULL);
CREATE TABLE newsletter (id serial PRIMARY KEY, email text NOT NULL, imie text);
`;
const code = (query: string): string => `import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export async function wyslijZyczenia() {
  const r = await pool.query(${query});
  for (const k of r.rows as { email: string; imie: string }[]) {
    await fetch("https://api.sendgrid.com/v3/mail/send", {
      method: "POST",
      body: JSON.stringify({ to: k.email, subject: \`Wszystkiego najlepszego, \${k.imie}!\` }),
    });
  }
}
`;

async function report(query: string): Promise<{ entries: ReleaseReport['entries']; html: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-release-table-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  const run = async (...args: string[]) => {
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: (t: string) => (out += t) };
    const code = await main(args, { ...io, env: {}, cwd: dir });
    return { code, out };
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write('migrations/1.sql', SQL);
  write('src/db.ts', 'export const x = 1;\n');
  write('stonekeep.config.json', JSON.stringify({ project: 'Sklep', flows: {} }));
  const scan = await run('scan');
  if (scan.code !== 0) throw new Error(scan.out);
  git('add', '-A');
  git('commit', '-q', '-m', 'sklep');
  git('switch', '-q', '-c', 'urodziny');
  write('src/urodziny.ts', code(query));
  const again = await run('scan');
  if (again.code !== 0) throw new Error(again.out);
  git('add', '-A');
  git('commit', '-q', '-m', 'urodziny');
  const r = await run('wydanie', '--base', 'main', '--client', 'Sklep', '-o', 'raport');
  let text: string;
  try {
    text = readFileSync(join(dir, 'raport', 'raport-wydania.json'), 'utf8');
  } catch {
    throw new Error(r.out);
  }
  const { entries } = JSON.parse(text) as ReleaseReport;
  return {
    entries: entries.filter((e) => e.to === 'sendgrid'),
    html: readFileSync(join(dir, 'raport', 'raport-wydania.html'), 'utf8'),
  };
}

it('the query names klienci: the newsletter is no recipient entry', async () => {
  const { entries } = await report('"SELECT email, imie FROM klienci WHERE id > 0"');
  expect(entries.map((e) => e.about).sort()).toEqual(['email (klienci)', 'imie (klienci)']);
}, 120_000);

it('the table is not known: every entry says so, and none states a table as a fact', async () => {
  const { entries, html } = await report('process.env.ZAPYTANIE ?? ""');
  expect(entries).toHaveLength(4);
  for (const e of entries) {
    expect(e.about).toMatch(/^(email|imie) \((klienci|newsletter)\), jeśli to ta tabela/);
    expect(e.question).toMatch(/Kod nie mówi, z której tabeli są te dane/);
  }
  expect(html).toContain('jeśli to ta tabela');
}, 120_000);
