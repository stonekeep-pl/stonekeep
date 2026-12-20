/**
 * A project that somebody else wrote, scanned on your computer or in your CI. Its files may choose neither
 * what else is read or written here, nor how long the run takes, nor what the terminal shows.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';

const temps: string[] = [];
const links: string[] = [];
afterAll(() => {
  for (const l of links) rmdirSync(l);
  for (const t of temps) rmSync(t, { recursive: true, force: true });
});

const SCHEMA = 'CREATE TABLE klienci (\n  id integer PRIMARY KEY,\n  email text\n);\n';
const SECRET = 'korzen:x:0:0:TAJNE-9931';

/** A folder with a file that belongs to somebody else, and the project beside it. */
function place(files: Record<string, string> = {}): { top: string; dir: string; other: string } {
  const top = mkdtempSync(join(tmpdir(), 'stonekeep-obcy-'));
  temps.push(top);
  const dir = join(top, 'projekt');
  const all = { 'db/schema.sql': SCHEMA, ...files };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const other = join(top, 'cudze.json');
  writeFileSync(other, SECRET);
  return { top, dir, other };
}
const config = (value: object): Record<string, string> => ({
  'stonekeep.config.json': JSON.stringify(value),
});

async function run(argv: string[], cwd: string, env: Io['env'] = {}) {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd,
    env,
  };
  const code = await main(argv, io);
  return { code, stdout, stderr, all: stdout + stderr };
}

describe('files that a project names outside of itself', () => {
  it.each([
    ['../cudze.json', 'relative'],
    ['db/../../cudze.json', 'through a folder'],
    ['..\\cudze.json', 'with the separator of Windows'],
    ['\\\\serwer\\udzial\\cudze.json', 'on a share'],
    ['\\\\?\\C:\\cudze.json', 'as a device path'],
    ['Z:\\cudze.json', 'on another drive'],
    ['Z:cudze.json', 'on another drive, relative'],
    ['/etc/cudze.json', 'from the root'],
  ])('"datamap": %s (%s) is refused, and nothing is written', async (datamap) => {
    const { top, dir, other } = place(config({ datamap }));
    for (const command of ['scan', 'check', 'porady', 'dokumenty', 'ropa']) {
      const r = await run([command, dir], top);
      expect(r.code, command).toBe(EXIT_ERROR);
      expect(r.stderr, command).toContain('poza projektem');
      expect(r.stderr, command).toContain('--datamap <plik>');
      expect(r.all, command).not.toContain('TAJNE');
    }
    expect(readFileSync(other, 'utf8')).toBe(SECRET);
    expect(readdirSync(top).sort()).toEqual(['cudze.json', 'projekt']);
  });

  it('an absolute path is refused too, and one inside of the project is not', async () => {
    const { top, dir, other } = place();
    const named = (datamap: string) =>
      writeFileSync(join(dir, 'stonekeep.config.json'), JSON.stringify({ datamap }));
    named(other);
    expect((await run(['scan', dir], top)).code).toBe(EXIT_ERROR);
    expect(readFileSync(other, 'utf8')).toBe(SECRET);
    named(join(dir, 'mapa.json'));
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect(existsSync(join(dir, 'mapa.json'))).toBe(true);
  });

  it('a folder that is a link leads outside all the same', async () => {
    const { top, dir } = place(config({ datamap: 'mapy/mapa.json' }));
    const elsewhere = join(top, 'gdzie-indziej');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(dir, 'mapy'), 'junction');
    links.push(join(dir, 'mapy'));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('dowiąza');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('documents are not written through a link either', async () => {
    const { top, dir } = place();
    const elsewhere = join(top, 'gdzie-indziej');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(dir, 'rodo'), 'junction');
    links.push(join(dir, 'rodo'));
    await run(['scan', dir], top);
    const r = await run(['dokumenty', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('poza projektem');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('what a person types may point anywhere, for a map that lies next to the project', async () => {
    const { top, dir } = place();
    const map = join(top, 'mapa.json');
    expect((await run(['scan', dir, '--datamap', map], top)).code).toBe(EXIT_OK);
    expect(existsSync(map)).toBe(true);
    for (const command of ['check', 'ropa --init', 'ropa', 'porady', 'dokumenty', 'policy --init'])
      expect((await run([...command.split(' '), dir, '--datamap', map], top)).code, command).toBe(
        EXIT_OK,
      );
  });

  it('"rulesFile" outside is refused before it is read, in English too', async () => {
    const { top, dir } = place(config({ rulesFile: '../cudze.json', language: 'en' }));
    for (const command of ['scan', 'check']) {
      const r = await run([command, dir], top);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.stderr).toContain('outside the project');
      expect(r.all).not.toContain('TAJNE');
      expect(r.all).not.toContain('korzen');
    }
  });

  it('settings that a person keeps next to the project may name rules beside them', async () => {
    const { top, dir } = place();
    const own = join(top, 'agencja');
    mkdirSync(own);
    writeFileSync(
      join(own, 'reguly.json'),
      JSON.stringify({
        version: 1,
        rules: [{ id: 'e', category: 'contact', match: [{ pattern: '^email$', confidence: 0.9 }] }],
      }),
    );
    writeFileSync(join(own, 'u.json'), JSON.stringify({ rulesFile: '../agencja/reguly.json' }));
    const r = await run(['scan', dir, '--config', join(own, 'u.json'), '--dry-run'], top);
    expect(r.stderr).toBe('');
    expect(r.code).toBe(EXIT_OK);
  });
});

describe('a file that cannot be parsed', () => {
  it.each([
    ['stonekeep.config.json', 'scan'],
    ['reguly.json', 'scan'],
    ['stonekeep-datamap.json', 'check'],
    ['stonekeep.ropa.yaml', 'ropa'],
    ['stonekeep.ropa.yaml', 'porady'],
    ['stonekeep.ropa.yaml', 'dokumenty'],
  ])('%s is never quoted (%s)', async (file, command) => {
    const { top, dir } = place(file === 'reguly.json' ? config({ rulesFile: file }) : {});
    if (command !== 'scan') await run(['scan', dir], top);
    writeFileSync(join(dir, file), `${SECRET}: a: b\n  - ["${SECRET}`);
    const r = await run([command, dir], top);
    expect(r.all).toContain(file);
    expect(r.all).not.toContain('TAJNE');
    expect(r.all).not.toContain('korzen');
  });

  it('the connector config is not quoted, and names no file outside of its folder', async () => {
    const { top, dir } = place({ 'stonekeep.connector.yaml': `${SECRET}: a: b\n` });
    const broken = await run(['discover'], dir);
    expect(broken.code).toBe(EXIT_ERROR);
    expect(broken.all).not.toContain('TAJNE');
    const start = 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n';
    for (const line of [
      'datamap: ../cudze.json',
      'retention: { rules: ../cudze.json }',
      'consent: { ledger: ../cudze.json }',
      'consent: { ledger: ../nowy.db }',
    ]) {
      writeFileSync(join(dir, 'stonekeep.connector.yaml'), `${start}${line}\n`);
      const r = await run(['discover'], dir, {
        STONEKEEP_DATABASE_URL: 'postgres://127.0.0.1:1/x',
      });
      expect(r.code, line).toBe(EXIT_ERROR);
      expect(r.stderr, line).toContain('poza folderem tej konfiguracji');
      expect(r.all).not.toContain('TAJNE');
    }
    expect(readdirSync(top).sort()).toEqual(['cudze.json', 'projekt']);
  });
});

describe('expressions of a project', () => {
  // 2^30 ways through the old engine: about ten seconds for each time it is asked
  const name = `${'a'.repeat(30)}b`;
  const sql = `CREATE TABLE klienci (email text, ${name} text);\n`;
  const rule = (pattern: string) => ({
    id: 'wlasna',
    category: 'contact',
    match: [{ pattern, confidence: 0.9 }],
  });

  it.each([
    ['extraRules', { extraRules: [rule('^(a+)+$')] }],
    ['an exclude of a rule', { extraRules: [{ ...rule('^email$'), exclude: ['^(a|a)*$'] }] }],
  ])('%s cannot make a scan run for ever', async (_, value) => {
    const { top, dir } = place({ 'db/schema.sql': sql, ...config(value) });
    const started = Date.now();
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('klienci.email');
    expect(Date.now() - started).toBeLessThan(8_000);
  });

  it('a back reference is refused with a sentence, and the expression is not quoted', async () => {
    const { top, dir } = place(config({ extraRules: [rule('^(a+)\\1$')] }));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('rule "wlasna" match[0]');
    expect(r.stderr).toContain('Zapisz je bez tego');
  });

  it('a glob with many stars is one step for each character', async () => {
    const glob = `${'*a'.repeat(14)}*x`;
    const { top, dir } = place({
      ...config({ exclude: [glob, `${'**/'.repeat(20)}x`], sources: { a: [glob] } }),
      [`db/${'a'.repeat(120)}.sql`]: SCHEMA,
    });
    const started = Date.now();
    expect((await run(['scan', dir], top)).code).toBe(EXIT_OK);
    expect(Date.now() - started).toBeLessThan(8_000);
  });
});

describe('names with control characters', () => {
  const ESC = '\u001b';
  const named = `zdrowie${ESC}[2J${ESC}]0;x\u0007\u009b31m\u202e`;
  // eslint-disable-next-line no-control-regex
  const raw = new RegExp('[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u202a-\\u202e]');
  const MAP = JSON.stringify({
    version: 1,
    fields: ['pesel', 'diagnoza'].map((field) => ({
      id: `${named}.${field}`,
      entity: named,
      field,
      category: field === 'pesel' ? 'government_id' : 'health',
      rule: 'override',
      confidence: 1,
      source: 'sql',
      location: { file: `db/${ESC}[8m.sql`, line: 1 },
    })),
  });

  it.each([
    'ropa --init',
    'ropa',
    'ropa --format json',
    'porady',
    'porady --format markdown',
    'porady --format json',
    'dokumenty',
    'policy --init --dry-run',
    'check',
    'check --format json',
    'check --format github',
  ])('%s prints none of them raw and writes none into a file', async (command) => {
    const { top, dir } = place({ 'stonekeep-datamap.json': MAP });
    const before = new Set(readdirSync(dir));
    if (command.startsWith('ropa') && command !== 'ropa --init')
      await run(['ropa', dir, '--init'], top);
    const [name = '', ...rest] = command.split(' ');
    const r = await run([name, dir, ...rest], top);
    expect(r.all).not.toMatch(raw);
    expect(r.all.length).toBeGreaterThan(0);
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true }))
      if (entry.isFile() && !before.has(entry.name))
        expect(readFileSync(join(entry.parentPath, entry.name), 'utf8'), entry.name).not.toMatch(
          raw,
        );
    if (command === 'dokumenty')
      expect(readFileSync(join(dir, 'rodo/okresy-przechowywania.md'), 'utf8')).toContain(
        'zdrowie\\u001b[2J',
      );
  });

  it('JSON still holds the name itself', async () => {
    const { top, dir } = place({ 'stonekeep-datamap.json': MAP });
    const r = await run(['check', dir, '--format', 'json'], top);
    const { stale } = JSON.parse(r.stdout) as { stale: { entity: string }[] };
    expect(stale[0]?.entity).toBe(named);
  });

  it('a file name that a person sees in an error is readable too', async () => {
    const { top, dir } = place(config({ datamap: `../${ESC}[2J.json` }));
    const r = await run(['scan', dir], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.all).not.toMatch(raw);
  });
});

describe('a place where nothing can be written', () => {
  it('is said in a plain sentence with exit code 2, without a stack', async () => {
    const { top, dir } = place();
    // a file where a folder is needed: refused on every system and for every user
    const r = await run(['scan', dir, '--out', join(dir, 'db/schema.sql/mapa.json')], top);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toMatch(/^error: Nie można zapisać „/);
    expect(r.stderr).not.toContain('Nieoczekiwany');
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
  });

  it.each([
    ['EACCES', 'mkdir', 'nie masz do tego prawa'],
    ['EPERM', 'open', 'nie masz do tego prawa'],
    ['EROFS', 'open', 'ten dysk pozwala tylko czytać'],
    ['ENOSPC', 'write', 'nie ma miejsca'],
  ])('%s from the system (%s)', async (code, syscall, why) => {
    const { unexpected } = await import('../src/hint.js');
    let said = '';
    const io: Io = { stdout: () => undefined, stderr: (t) => (said += t), cwd: '/p', env: {} };
    const error = Object.assign(new Error(`${code}: x`), {
      code,
      syscall,
      path: '/p/stonekeep-datamap.json.tmp-0123456789ab',
    });
    expect(unexpected(error, io)).toBe(EXIT_ERROR);
    expect(said).toContain(why);
    expect(said).toContain(`(${code})`);
    expect(said).toContain('stonekeep-datamap.json”');
    expect(said).not.toContain('tmp-');
    expect(said).not.toContain(' at ');
  });
});
