/** The record of a Polish project is written about in Polish, on the screen as in the file. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-rejestr-'));
  mkdirSync(join(dir, 'db'));
  writeFileSync(
    join(dir, 'db', '1.sql'),
    'CREATE TABLE klienci (id int PRIMARY KEY, email text, nazwisko text);\nCREATE TABLE opinie (id int PRIMARY KEY, email text);\n',
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

async function run(...args: string[]) {
  const io = { out: '', err: '' };
  const code = await main(args, {
    stdout: (t) => (io.out += t),
    stderr: (t) => (io.err += t),
    cwd: dir,
    env: {},
  });
  return { code, ...io };
}
const ENGLISH =
  /\b(?:Wrote|warning|is still a TODO|holds personal data|processing activit|open points?)\b/;

it('the template of a Polish project explains itself in Polish and keeps the values the program reads', async () => {
  expect((await run('init', '--ci', 'none')).code).toBe(0);
  const template = readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8');
  const comments = template.split('\n').filter((l) => l.startsWith('#'));
  expect(comments[0]).toBe(
    '# Rejestr czynności przetwarzania (art. 30 ust. 1 RODO). Prowadzi go administrator.',
  );
  expect(comments.join('\n')).not.toMatch(/\b(?:Record|maintained|Split|Legal bases|conditions)\b/);
  // what has to be typed stays as the program reads it
  expect(comments.join('\n')).toContain('legitimate_interests');
  expect(comments.join('\n')).toContain('explicit_consent');
  expect(template).toContain('language: pl');
});

it('ropa -o says in Polish what it wrote and what is open, in the words of the document', async () => {
  await run('init', '--ci', 'none');
  // one table that no activity covers
  const file = join(dir, 'stonekeep.ropa.yaml');
  writeFileSync(file, readFileSync(file, 'utf8').replace('      - "opinie"\n', ''));
  const r = await run('ropa', '-o', 'rejestr.md');
  expect(r.code).toBe(0);
  expect(r.out).toMatch(
    /^Zapisano rejestr\.md\. Czynności przetwarzania: 1, kwestie do wyjaśnienia: 12\.\n$/,
  );
  expect(r.err).toContain('uwaga: wartość `controller.name` nie jest jeszcze uzupełniona (TODO)\n');
  expect(r.err).toContain(
    'uwaga: encja `opinie` zawiera dane osobowe, ale żadna czynność przetwarzania jej nie obejmuje\n',
  );
  expect(r.out + r.err).not.toMatch(ENGLISH);
  // every sentence on the screen is a line of the list in the document
  const document = readFileSync(join(dir, 'rejestr.md'), 'utf8');
  const said = r.err
    .split('\n')
    .filter((l) => l.startsWith('uwaga: ') && !l.startsWith('uwaga: pola,'));
  expect(said).toHaveLength(12);
  for (const line of said) expect(document).toContain(`- ${line.slice('uwaga: '.length)}`);
});

it('a transfer without a named safeguard is advice: said, not counted, and --strict passes on it', async () => {
  await run('init', '--ci', 'none');
  const file = join(dir, 'stonekeep.ropa.yaml');
  const before = await run('ropa', '--strict', '-o', 'przed.md');
  const count = (out: string): number => Number(/kwestie do wyjaśnienia: (\d+)/.exec(out)?.[1]);
  const set = (transfers: string): void => {
    const text = readFileSync(file, 'utf8');
    expect(text).toMatch(/^ {4}transfers: .*$/m);
    writeFileSync(file, text.replace(/^ {4}transfers: .*$/m, `    transfers: ${transfers}`));
  };
  set('[{ country: USA }]');
  const plain = await run('ropa', '--strict', '-o', 'rejestr.md');
  expect(count(plain.out)).toBe(count(before.out));
  expect(plain.err).toContain(
    'wskazówka: `todo`: przekazanie do: USA: rejestr nie nazywa jego podstawy',
  );
  expect(plain.err).not.toMatch(/uwaga: .*przekazanie do: USA/);
  expect(readFileSync(join(dir, 'rejestr.md'), 'utf8')).toContain('## Wskazówki');
  set('[{ country: USA, art49Second: true }]');
  const art49 = await run('ropa', '--strict', '-o', 'rejestr.md');
  expect(art49.code).toBe(1);
  expect(count(art49.out)).toBe(count(before.out) + 1);
  expect(art49.err).toContain(
    'uwaga: `todo`: przekazanie do: USA na podstawie art. 49 ust. 1 akapit drugi RODO bez dokumentacji odpowiednich zabezpieczeń, której wymaga art. 30 ust. 1 lit. e',
  );
});

it('asked for English, it answers in English as before', async () => {
  await run('init', '--ci', 'none');
  const r = await run('ropa', '--lang', 'en', '-o', 'record.md');
  expect(r.out).toBe('Wrote record.md: 1 processing activity, 11 open points\n');
  expect(r.err).toContain('warning: "controller.name" is still a TODO.\n');
  expect(r.err).not.toMatch(/uwaga: wartość/);
});

it('ropa --init speaks the language of the project', async () => {
  await run('scan');
  const pl = await run('ropa', '--init');
  expect(pl.out).toMatch(/^Zapisano stonekeep\.ropa\.yaml\. Podziel czynność TODO/);
  rmSync(join(dir, 'stonekeep.ropa.yaml'));
  const en = await run('ropa', '--init', '--lang', 'en');
  expect(en.out).toMatch(/^Wrote stonekeep\.ropa\.yaml\. Split the TODO activity/);
});

it('the note of a map that a scan left incomplete uses the words of the other commands', async () => {
  const { ropaIssueText } = await import('../../core/src/ropa-render.js');
  const said = ropaIssueText({ code: 'incomplete-map', message: '' }, 'pl');
  expect(said).toContain('nie odczytał albo nie ocenił wszystkich plików schematu');
  expect(said).not.toMatch(/did not read|data map/);
});
