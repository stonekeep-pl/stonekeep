// Every sentence that the scanner can say about a file has a Polish form, and the machine output keeps its own.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';
import { mapProblemPl, parserProblemPl } from '../src/parser-pl.js';
import { unreadSchema } from '../src/changes.js';

const CORE = fileURLToPath(new URL('../../core/src/', import.meta.url));
/** The templates of the sources, with an example for each value that they put in. */
function sentences(): string[] {
  const files = ['scanner.ts', ...readdirSync(join(CORE, 'parsers')).map((f) => `parsers/${f}`)];
  const found = files.flatMap((f) => {
    const text = readFileSync(join(CORE, f), 'utf8').replace(/\r\n/g, '\n');
    const calls =
      /\b(?:report|note|incomplete\.push|\(certain \? incomplete : warnings\)\.push)\(\s*(?=[`'])/g;
    return [...text.matchAll(calls)].map((m) => {
      const from = text.slice(m.index + m[0].length);
      const whole =
        /^(?:(?:`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*')(?:\s*\+\s*(?=[`']))?)+/.exec(from)?.[0] ?? '';
      return [...whole.matchAll(/`((?:[^`\\]|\\.)*)`|'((?:[^'\\]|\\.)*)'/g)]
        .map((p) => p[1] ?? p[2] ?? '')
        .join('');
    });
  });
  return [...new Set(found)].map((t) =>
    t
      .replace(/\$\{at\([^}]*\)\}/g, 'db/1.sql near line 7')
      .replace(/\$\{lines\.lineAt\([^}]*\)\}/g, '7')
      .replace(/\$\{MAX_FILE_BYTES\}/g, '5242880')
      .replace(/\$\{(?:[^{}]|\{[^}]*\})*\}/g, 'x.sql'),
  );
}
const POLISH = /[ąćęłńóśźż]|nie /;
const ENGLISH = /\b(?:the|was|were|which|not|read|could|columns|file|table|never)\b/i;

describe('a sentence of the scanner', () => {
  it('is found in the sources', () => expect(sentences().length).toBeGreaterThanOrEqual(15));
  it.each(sentences().map((s) => [s]))('%s', (sentence) => {
    const said = parserProblemPl(sentence);
    expect(said).toMatch(POLISH);
    expect(said.replace(/CREATE TABLE|„ignore”|„exclude”/g, '')).not.toMatch(ENGLISH);
  });
  it('keeps the place and the names, and an unknown one stays as it is', () => {
    expect(
      parserProblemPl(
        'Unbalanced brackets in CREATE TABLE in db/1.sql near line 12: its columns were not read',
      ),
    ).toBe(
      'db/1.sql, wiersz 12: w CREATE TABLE brakuje nawiasu, więc kolumn tej tabeli nie odczytano',
    );
    expect(
      parserProblemPl('Could not parse a.prisma: "model User" has no closing brace'),
    ).toContain('a.prisma: „model User”');
    expect(parserProblemPl('Something new')).toBe('Something new');
  });
});

describe('a broken file', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'stonekeep-parser-'));
    mkdirSync(join(dir, 'db'));
    writeFileSync(join(dir, 'db/1.sql'), 'CREATE TABLE klienci (id int, email text);\n');
    writeFileSync(join(dir, 'db/2.sql'), 'CREATE TABLE zamowienia (\n  id int,\n');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const run = async (...args: string[]) => {
    let [out, err] = ['', ''];
    const io = {
      stdout: (t: string) => (out += t),
      stderr: (t: string) => (err += t),
      env: {},
      cwd: dir,
    };
    return { code: await main(args, io), out, err };
  };
  it('is named in Polish by scan and check, in English when asked, and in JSON always the same', async () => {
    const wanted = 'db/2.sql, wiersz 1: w CREATE TABLE brakuje nawiasu';
    expect((await run('scan')).err).toContain(wanted);
    const check = await run('check');
    expect(check.out).toContain(wanted);
    expect((await run('check', '--format', 'github')).out).toContain(wanted);
    expect((await run('check', '--lang', 'en')).out).toContain('Unbalanced brackets');
    for (const lang of ['pl', 'en'])
      expect((await run('check', '--format', 'json', '--lang', lang)).out).toContain(
        'Unbalanced brackets',
      );
  });
});

describe('a file of the project over its limit', () => {
  it('is said in Polish with the limit and what to do', () => {
    const policy = mapProblemPl(
      'Policy stonekeep.policy.yaml is too large: more than 3 MB, the limit for the policy of a project, which people write. Check that it is the right file. A project with more decisions is checked in parts, one folder at a time.',
    );
    expect(policy).toContain('Plik zasad stonekeep.policy.yaml jest za duży: ma ponad 3 MB');
    expect(policy).toContain('Sprawdź, czy to właściwy plik');
    expect(
      parserProblemPl(
        'Skipped db/rura.sql: not a regular file (a pipe, a device or a link to one), which is never opened',
      ),
    ).toMatch(/^db\/rura\.sql: to nie jest zwykły plik/);
  });
});

describe('a file that pr could not read', () => {
  it('is a schema file by its name, and only a file when it is a schema by its content', () => {
    const pipe = (file: string) =>
      `Skipped ${file}: not a regular file (a pipe, a device or a link to one), which is never opened`;
    expect(unreadSchema(pipe('db/1.sql'))).toMatch(/^Nie odczytano pliku schematu: db\/1\.sql: /);
    expect(unreadSchema(pipe('schema.prisma'))).toMatch(/^Nie odczytano pliku schematu: /);
    for (const file of ['src/dziennik.ts', 'schemas/lead.schema.json', 'openapi.yaml', 'api.yml'])
      expect(unreadSchema(pipe(file))).toMatch(
        new RegExp(`^Nie odczytano pliku: ${file.replace(/\./g, '\\.')}: `),
      );
  });
});
