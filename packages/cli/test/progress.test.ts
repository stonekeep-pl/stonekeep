/**
 * A word before a long run. It reaches a person at a terminal and nothing else: no pipe, no build log, and
 * never a run whose result a program reads.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/index.js';
import { statusLine, watched, WORKING, type Working } from '../src/progress.js';

const terminal = (columns = 80) => {
  const written: string[] = [];
  return { isTTY: true, columns, write: (t: string) => written.push(t), written };
};

describe('the line itself', () => {
  it('is written without a line end and wiped before the next thing that is printed', () => {
    const stream = terminal();
    const status = statusLine(stream, {});
    const out: string[] = [];
    const write = status.before((t) => out.push(t));
    status.say?.('Stonekeep: czytam...');
    expect(stream.written).toEqual(['Stonekeep: czytam...']);
    write('wynik\n');
    expect(stream.written).toEqual(['Stonekeep: czytam...', `\r${' '.repeat(20)}\r`]);
    expect(out).toEqual(['wynik\n']);
    // nothing stands any more: the next text wipes nothing
    write('dalej\n');
    status.clear();
    expect(stream.written).toHaveLength(2);
  });

  it('a new word replaces the old one, and an empty one only wipes', () => {
    const stream = terminal();
    const status = statusLine(stream, {});
    status.say?.('abc');
    status.say?.('defgh');
    status.say?.('');
    expect(stream.written).toEqual(['abc', '\r   \r', 'defgh', '\r     \r']);
  });

  it('never fills the width of the terminal and never holds a line end', () => {
    const stream = terminal(10);
    statusLine(stream, {}).say?.('0123456789abcdef\ndruga linia');
    expect(stream.written).toEqual(['012345678']);
  });

  it.each([
    ['a pipe or a file', { isTTY: false }, {}],
    ['a stream that says nothing about itself', {}, {}],
    ['CI', { isTTY: true }, { CI: 'true' }],
    ['GitHub Actions', { isTTY: true }, { GITHUB_ACTIONS: 'true' }],
    ['GitLab CI', { isTTY: true }, { GITLAB_CI: 'true' }],
    ['a terminal that cannot move its cursor', { isTTY: true }, { TERM: 'dumb' }],
  ])('%s gets no word at all', (_, about, env) => {
    const written: string[] = [];
    const stream = { ...about, write: (t: string) => written.push(t) };
    expect(watched(stream, env)).toBe(false);
    const status = statusLine(stream, env);
    expect(status.say).toBeUndefined();
    expect(status.working).toBeUndefined();
    status.before(() => undefined)('wynik');
    status.clear();
    expect(written).toEqual([]);
  });

  it('a terminal of a person gets it, also where CI is set to "no"', () => {
    expect(watched({ isTTY: true, write: () => undefined }, {})).toBe(true);
    expect(watched({ isTTY: true, write: () => undefined }, { CI: 'false' })).toBe(true);
    expect(watched({ isTTY: true, write: () => undefined }, { CI: '0', TERM: 'xterm' })).toBe(true);
  });
});

describe('the commands', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'stonekeep-slowo-'));
    mkdirSync(join(dir, 'db'));
    writeFileSync(
      join(dir, 'db', '1.sql'),
      'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n',
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

  /** `watching`: a person at a terminal. The order of everything that was said is kept. */
  async function run(watching: boolean, ...args: string[]) {
    const said: string[] = [];
    const io = { out: '', err: '' };
    const code = await main(args, {
      stdout: (t) => {
        io.out += t;
        said.push('out');
      },
      stderr: (t) => {
        io.err += t;
        said.push('err');
      },
      cwd: dir,
      env: {},
      ...(watching
        ? {
            progress: (what: Working | '', lang: 'pl' | 'en' = 'pl') =>
              said.push(`word:${what === '' ? '' : WORKING[lang][what]}`),
          }
        : {}),
    });
    return { code, ...io, said, words: said.filter((s) => s.startsWith('word:') && s !== 'word:') };
  }
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  };

  it('scan, check and init say what they read before the wait, and wipe it at the end', async () => {
    for (const command of [['init', '--ci', 'none'], ['scan'], ['check']]) {
      const r = await run(true, ...command);
      expect(r.words, command[0]).toEqual([`word:${WORKING.pl.schemas}`]);
      // init prints its title first; the result of each comes after the word
      const at = r.said.indexOf(`word:${WORKING.pl.schemas}`);
      expect(at, command[0]).toBeGreaterThanOrEqual(0);
      if (command[0] !== 'init') expect(at, command[0]).toBeLessThan(r.said.indexOf('out'));
      expect(r.said.slice(at + 1), command[0]).toContain('out');
      expect(r.said.at(-1), command[0]).toBe('word:');
    }
  });

  it('a result for a program never gets a word, whoever watches', async () => {
    await run(false, 'scan');
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'start');
    for (const command of [
      ['scan', '--json', '--dry-run'],
      ['check', '--format', 'json'],
      ['check', '--format', 'sarif'],
      ['check', '--format', 'github'],
      ['pr', '--base', 'main', '--format', 'json'],
      ['pr', '--base', 'main', '--format', 'sarif'],
      ['pr', '--base', 'main', '--format', 'github'],
      ['pr', '--base', 'main', '--format', 'gitlab'],
    ]) {
      const r = await run(true, ...command);
      expect(r.words, command.join(' ')).toEqual([]);
      expect(r.code, command.join(' ')).toBe(0);
    }
    // the same comparison for a person does get it
    expect((await run(true, 'pr', '--base', 'main')).words).toEqual([`word:${WORKING.pl.compare}`]);
  });

  it('the word changes nothing that is printed', async () => {
    await run(false, 'scan');
    for (const command of [['scan', '--dry-run'], ['check'], ['check', '--format', 'json']]) {
      const quiet = await run(false, ...command);
      const watchedRun = await run(true, ...command);
      expect(watchedRun.out).toBe(quiet.out);
      expect(watchedRun.err).toBe(quiet.err);
      expect(watchedRun.code).toBe(quiet.code);
    }
  });

  it('an English project hears it in English', async () => {
    writeFileSync(join(dir, 'stonekeep.config.json'), '{ "language": "en" }');
    expect((await run(true, 'scan')).words).toEqual([`word:${WORKING.en.schemas}`]);
  });

  it('every word fits a terminal of 80 columns and promises nothing', () => {
    for (const text of [...Object.values(WORKING.pl), ...Object.values(WORKING.en)]) {
      expect(text.length).toBeLessThan(80);
      expect(text).not.toMatch(/—|zgodn|complian/i);
    }
  });
});

describe('the work by its name, as a command gives it', () => {
  it('is said in the language asked for, in Polish when none is, and an empty name wipes it', () => {
    const stream = terminal();
    const status = statusLine(stream, {});
    status.working?.('schemas');
    status.working?.('compare', 'en');
    status.working?.('');
    expect(stream.written.filter((t) => !t.startsWith('\r'))).toEqual([
      WORKING.pl.schemas,
      WORKING.en.compare,
    ]);
    expect(stream.written.at(-1)).toBe(`\r${' '.repeat(WORKING.en.compare.length)}\r`);
  });
});
