// One rule for the language: what was asked for now, then the settings of the project, then Polish.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { main } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-jezyk-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
async function run(...args: string[]) {
  let out = '';
  const say = (t: string) => (out += t);
  return { code: await main(args, { stdout: say, stderr: say, env: {}, cwd: dir }), out };
}
const ENGLISH =
  /\b(?:the|and|could|fields?|not|run|entry|entries|changed|written|left|fix|above|unmapped)\b/i;
/** Our own lines. What the parser says about one broken file is English, see the changelog. */
const ours = (out: string) =>
  out
    .split('\n')
    .filter((l) => !l.includes('b.sql'))
    .join('\n')
    .replace(/`[^`]*`|"[^"]*"|\bStonekeep (?:scan|check)\b/g, '');

it('speaks Polish without being asked, also where something is wrong', async () => {
  expect((await run('scan')).out).toContain('Nie odczytano żadnego schematu');
  write('a.sql', 'CREATE TABLE klienci (id int, email text, uwagi text);\n');
  write('b.sql', 'CREATE TABLE klienci (\n  id int,\n');
  const scan = await run('scan');
  expect(scan.out).toContain('Skan nie obejmuje całego repozytorium');
  write('a.sql', 'CREATE TABLE klienci (id int, pesel text, telefon text);\n');
  const check = await run('check', '--strict');
  expect(check.out).toContain('poza mapą danych');
  expect(check.out).toContain('Nie odczytano plików ze schematem: 1');
  rmSync(join(dir, 'b.sql'));
  const stale = await run('check', '--strict');
  expect(stale.out).toContain('Pola z mapy danych, których nie ma już w kodzie: 1');
  const github = await run('check', '--format', 'github');
  expect(github.out).toContain('::Pole z danymi osobowymi „klienci.pesel” poza mapą danych');
  for (const { out } of [scan, check, stale, github]) expect(ours(out)).not.toMatch(ENGLISH);
});

it('speaks the language of the settings, and --lang is stronger', async () => {
  write('a.sql', 'CREATE TABLE klienci (id int, email text);\n');
  write('stonekeep.config.json', '{ "language": "en" }');
  expect((await run('scan')).out).toContain('personal data fields');
  expect((await run('check')).out).toContain('all mapped');
  expect((await run('check', '--lang', 'pl')).out).toContain('wszystkie są w mapie');
  write('stonekeep.config.json', '{ "language": "de" }');
  expect((await run('scan')).code).toBe(2);
});

it('porady follow the same order', async () => {
  write('a.sql', 'CREATE TABLE klienci (id int, email text, pesel text);\n');
  await run('scan');
  expect((await run('porady')).out).toContain('stonekeep');
  const polish = (await run('porady', '--format', 'markdown')).out;
  write('stonekeep.config.json', '{ "language": "en" }');
  const english = (await run('porady', '--format', 'markdown')).out;
  expect(english).not.toBe(polish);
  expect((await run('porady', '--format', 'markdown', '--lang', 'en')).out).toBe(english);
  expect((await run('porady', '--format', 'markdown', '--lang', 'pl')).out).toBe(polish);
});

it('without a data map, or with a damaged one, says in Polish what to do', async () => {
  write('a.sql', 'CREATE TABLE klienci (id int, email text);\n');
  const none = await run('check');
  expect(none.code).toBe(2);
  expect(none.out).toContain('Nie ma mapy danych');
  expect(none.out).toMatch(/Najpierw uruchom `stonekeep(?:\.cmd)? scan`/);
  expect(ours(none.out)).not.toMatch(ENGLISH);
  expect((await run('check', '--lang', 'en')).out).toContain('Datamap not found');
  write('stonekeep-datamap.json', '{ "version": 1, ');
  const damaged = await run('check');
  expect(damaged.code).toBe(2);
  expect(damaged.out).toContain('Nie da się odczytać mapy danych');
  rmSync(join(dir, 'stonekeep-datamap.json'));
  write('inny.json', '{ "language": "en" }');
  expect((await run('check', '--config', 'inny.json')).out).toContain('Datamap not found');
  write('stonekeep.config.json', '{ "language": "en" }');
  expect((await run('check')).out).toContain('Datamap not found');
});
