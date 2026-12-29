// The analysis of the code has a time limit. What it did not reach must not look like a checked file,
// a new path or a removed one. The time is set here: no test waits for it.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReleaseReport } from '@stonekeep/connectors';
import {
  PATHS_TIME_BUDGET_MS,
  type AnalysePathsOptions,
  type ChangeReview,
  type copyBaseFiles,
} from '@stonekeep/core';
import { main } from '../src/index.js';

type Limit = Pick<AnalysePathsOptions, 'timeBudgetMs' | 'now'>;
const time = vi.hoisted(() => ({
  base: (): object => ({}),
  head: (): object => ({}),
  given: [] as { side: string; ms: number; fixes: readonly string[] | undefined }[],
  copy: undefined as ((real: typeof copyBaseFiles) => typeof copyBaseFiles) | undefined,
}));
vi.mock('@stonekeep/core', async (original) => {
  const real = await original<typeof import('@stonekeep/core')>();
  return {
    ...real,
    copyBaseFiles: (...a: Parameters<typeof copyBaseFiles>) =>
      (time.copy?.(real.copyBaseFiles) ?? real.copyBaseFiles)(...a),
    analysePaths: (o: AnalysePathsOptions) => {
      const side = o.root.includes('stonekeep-base-') ? 'base' : 'head';
      time.given.push({ side, ms: o.timeBudgetMs ?? Infinity, fixes: o.fixesFor });
      return real.analysePaths({ ...o, ...time[side]() });
    },
  };
});
const none = (): Limit => ({ timeBudgetMs: 0 });
/** The clock moves at its first looks and then stands: there is time to read the first file only. */
const oneFile = (): Limit => {
  let t = 0;
  return { timeBudgetMs: 10, now: () => Math.min(t++, 3) };
};
const enough = (): Limit => ({});

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));
beforeEach(() => Object.assign(time, { base: enough, head: enough, copy: undefined, given: [] }));

const sends = (target: string, from = './user') => `import axios from 'axios';
import { KURIER_URL, SMS_URL } from './adresy';
import type { User } from '${from}';

export async function wyslij(user: User) {
  await axios.post(${target}, { tel: user.telefon });
}
`;
const QUIET = `import type { User } from './user';\nexport const kto = (user: User) => user.email;\n`;
const CONFIG = {
  project: 'sklep',
  flows: {
    models: { User: 'users' },
    modelModules: { User: ['src/user.ts', '!src/gosc.ts'] },
    http: {
      client: 'axios',
      targets: {
        KURIER_URL: { name: 'kurier', kind: 'external_service' },
        SMS_URL: { name: 'sms', kind: 'external_service' },
      },
    },
  },
};
const RULES = `version: 1
revision: '1'
project: sklep
prohibitions:
  - id: bez-sms
    fields: [users.telefon]
    recipients: [sms]
    reason: Klient nie zgadza się na tego odbiorcę.
`;
const entry = (field: string, rule: string) => ({
  id: `users.${field}`,
  entity: 'users',
  field,
  category: 'contact',
  rule,
  confidence: 0.95,
  source: 'sql',
  location: { file: 'db/1.sql', line: 1 },
});

/** `src/a-stare.ts` comes first in the alphabet and does not change; `src/wysylka.ts` changes. */
function project(now: Record<string, string>, before: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-pr-budget-'));
  temps.push(dir);
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const commit = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'zmiana');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  commit({
    'db/1.sql': 'CREATE TABLE users (id int, email text, telefon text);\n',
    'src/user.ts': 'export interface User { email: string; telefon: string }\n',
    'src/a-stare.ts': sends('KURIER_URL'),
    'src/wysylka.ts': QUIET,
    'stonekeep.config.json': JSON.stringify(CONFIG),
    'stonekeep.change-policy.yaml': RULES,
    'stonekeep-datamap.json': JSON.stringify({
      version: 1,
      fields: [entry('email', 'email'), entry('telefon', 'phone')],
    }),
    ...before,
  });
  git('switch', '-q', '-c', 'zmiana');
  commit(now);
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
  const pr = async (...more: string[]) => {
    const r = await run('pr', '--base', 'main', '--format', 'json', ...more);
    if (r.out === '') throw new Error(r.err);
    return { code: r.code, ...(JSON.parse(r.out) as ChangeReview) };
  };
  return { dir, run, pr };
}
const ways = (r: ChangeReview) =>
  r.items.filter((i) => i.recipient).map((i) => `${i.decision} ${i.kind} ${i.recipient}`);

describe('a changed file that was not read in time', () => {
  it('is a gap: pr does not pass, also with --allow-incomplete', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    Object.assign(time, { base: none, head: none });
    for (const more of [[], ['--allow-incomplete']]) {
      const r = await p.pr(...more);
      expect([r.code, r.ok, r.complete]).toEqual([1, false, false]);
      // the changed file, and the others: a way can lead through them
      expect(r.gaps).toHaveLength(2);
      expect(r.gaps[0]).toContain('których ta zmiana nie dotyka (2): src/a-stare.ts');
      expect(r.gaps[1]).toContain('zmienionego pliku: src/wysylka.ts');
      for (const g of r.gaps) expect(g).toContain('Uruchom sprawdzenie jeszcze raz');
      expect(r.unread).toMatchObject([{ file: 'src/wysylka.ts', reason: 'not-finished' }]);
    }
    const { out } = await p.run('pr', '--base', 'main');
    expect(out).toContain('Nie wiadomo, bo porównanie jest niepełne');
  });

  it('makes the report of a release incomplete, and only the team sees the path', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    Object.assign(time, { base: none, head: none });
    const r = await p.run('wydanie', '--base', 'main', '--client', 'Sklep', '-o', 'raport');
    expect(r.code).toBe(1);
    expect(r.err).toContain('src/wysylka.ts');
    const text = readFileSync(join(p.dir, 'raport', 'raport-wydania.json'), 'utf8');
    const report = JSON.parse(text) as ReleaseReport;
    expect(report.state).toBe('incomplete');
    expect(report.gaps).toEqual([
      'Nie dokończono odczytu plików, których ta zmiana nie dotyka',
      'Nie odczytano zmienionego pliku',
    ]);
    expect(text).not.toMatch(/wysylka\.ts|a-stare/);
  });

  it('is not taken for a generated one because of a word in it', async () => {
    const text = `${sends('SMS_URL')}export const opis = 'nie @generated';\n`;
    const p = project({ 'src/wysylka.ts': text });
    Object.assign(time, { base: none, head: none });
    const r = await p.pr();
    expect(r.unread).toMatchObject([{ file: 'src/wysylka.ts', reason: 'not-finished' }]);
    expect(r.ok).toBe(false);
  });

  it('a changed file is read although it is marked as generated', async () => {
    const p = project(
      { 'src/wysylka.ts': `// @generated\n${sends('SMS_URL')}` },
      { 'src/wysylka.ts': `// @generated\n${QUIET}` },
    );
    const r = await p.pr();
    expect([r.unread, r.gaps]).toEqual([[], []]);
    expect(ways(r)).toEqual(['block new-recipient sms']);
  });
});

describe('one time for both versions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('the new version gets what the earlier one left, and nobody works out edits', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    const r = await p.pr();
    expect(r.gaps).toEqual([]);
    expect(time.given.map((x) => [x.side, x.fixes])).toEqual([
      ['base', []],
      ['head', []],
    ]);
    const [base, head] = time.given;
    expect(base?.ms).toBeLessThanOrEqual(PATHS_TIME_BUDGET_MS / 2);
    expect(head?.ms).toBeGreaterThan(base?.ms ?? Infinity);
    expect(head?.ms).toBeLessThan(PATHS_TIME_BUDGET_MS);
  });

  it('when the earlier version takes all of it, the result says what was not finished', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    const real = performance.now.bind(performance);
    let passed = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => real() + passed);
    time.head = () => {
      passed = 2 * PATHS_TIME_BUDGET_MS;
      return {};
    };
    const r = await p.pr();
    expect([r.code, r.ok, r.complete]).toEqual([1, false, false]);
    expect(r.unread).toMatchObject([{ file: 'src/wysylka.ts', reason: 'not-finished' }]);
    expect(r.gaps.join()).toContain('zmienionego pliku: src/wysylka.ts');
  });
});

describe('time for a part of the files', () => {
  it('is spent on the changed file first, in both versions', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    Object.assign(time, { base: oneFile, head: oneFile });
    const r = await p.pr();
    expect(ways(r)).toEqual(['block new-recipient sms']);
    // a way can lead through a file that did not change, so this one has to be read as well
    expect(r.gaps.join()).toContain('których ta zmiana nie dotyka (2): src/a-stare.ts');
    // told, and not as something new
    const left = r.unchecked.filter((u) => u.file === 'src/a-stare.ts');
    expect(left.map((u) => u.isNew)).toEqual([false]);
  });

  it('a path of an unchanged file that only the base did not reach is not new', async () => {
    const p = project({ 'src/wysylka.ts': `${QUIET}export const x = 1;\n` });
    time.base = oneFile;
    const r = await p.pr();
    expect(ways(r)).toEqual([]);
    expect(r.history.transfers).toBe(1);
    expect([r.code, r.gaps.join().includes('src/a-stare.ts')]).toEqual([1, true]);
  });

  it('and one that only the new version did not reach is not gone', async () => {
    const p = project({ 'src/wysylka.ts': `${QUIET}export const x = 1;\n` });
    time.head = oneFile;
    const r = await p.pr();
    expect(ways(r)).toEqual([]);
    const left = r.unchecked.filter((u) => u.file === 'src/a-stare.ts');
    expect(left.map((u) => u.isNew)).toEqual([false]);
  });

  it('a changed file whose earlier version was not read: no path is called new, but nothing passes', async () => {
    const p = project(
      { 'src/wysylka.ts': `${sends('SMS_URL')}// dopisek\n` },
      { 'src/wysylka.ts': sends('SMS_URL') },
    );
    time.base = none;
    const r = await p.pr();
    expect(ways(r)).toEqual([]);
    expect(r.gaps.join()).toContain('wcześniejszej wersji pliku: src/wysylka.ts');
    expect(r.code).toBe(1);
  });

  it('a file moved and changed by nobody else keeps its paths', async () => {
    const p = project({ 'src/wysylka.ts': `${QUIET}export const x = 1;\n` });
    execFileSync('git', ['mv', 'src/a-stare.ts', 'src/b-stare.ts'], { cwd: p.dir });
    time.base = none;
    const r = await p.pr();
    expect(ways(r).filter((w) => !w.includes('moved'))).toEqual([]);
  });
});

describe('an unchanged file that time ran out for', () => {
  const barrel = (from: string) => `export type { User } from './${from}';\n`;
  const before = {
    'src/gosc.ts': 'export interface User { telefon: string }\n',
    'src/typy.ts': barrel('gosc'),
    'src/a-stare.ts': sends('SMS_URL', './typy'),
  };
  it('is a gap when the change turns a type', async () => {
    const p = project({ 'src/typy.ts': barrel('user') }, before);
    expect(ways(await p.pr())).toEqual(['block new-recipient sms']);
    for (const sides of [
      { base: oneFile, head: oneFile },
      { base: oneFile, head: enough },
    ]) {
      Object.assign(time, sides);
      const r = await p.pr();
      expect(r.gaps.join()).toContain('src/a-stare.ts');
      expect(r.code).toBe(1);
    }
  });
  it('and when it changes any other code', async () => {
    const p = project(
      { 'src/typy.ts': `${barrel('gosc')}export * from './nowe';\n`, 'src/nowe.ts': QUIET },
      before,
    );
    Object.assign(time, { base: oneFile, head: oneFile });
    const r = await p.pr();
    expect([r.code, r.gaps.join().includes('src/a-stare.ts')]).toEqual([1, true]);
  });
  it('stays a remark when no code is changed', async () => {
    const p = project({ 'README.md': 'Opis\n' }, before);
    Object.assign(time, { base: oneFile, head: oneFile });
    const r = await p.pr();
    expect([r.code, r.gaps]).toEqual([0, []]);
    expect(r.unchecked.map((u) => u.file)).toContain('src/a-stare.ts');
  });
});

describe('a file or a folder that cannot be opened for a moment', () => {
  /** Another program holds it from the start of the analysis until all files have been read. */
  const held = (path: string) => (): Limit => {
    let t = 0;
    return {
      now: () => {
        t++;
        if (t === 1) renameSync(path, `${path}.zajety`);
        if (t === 2) renameSync(`${path}.zajety`, path);
        return 0;
      },
    };
  };
  it('is a gap like one that time ran out for', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    time.head = held(join(p.dir, 'src/wysylka.ts'));
    const r = await p.pr();
    expect(r.gaps.join()).toContain('zmienionego pliku: src/wysylka.ts');
    expect(r.code).toBe(1);
  });
});

describe('a version compared with itself', () => {
  it('is said first, finds nothing new and does not turn the main branch red', async () => {
    const p = project({ 'src/wysylka.ts': sends('KURIER_URL') });
    execFileSync('git', ['switch', '-q', 'main'], { cwd: p.dir });
    execFileSync('git', ['merge', '-q', '--ff-only', 'zmiana'], { cwd: p.dir });
    for (const limit of [enough, oneFile]) {
      time.base = limit;
      const { code, out } = await p.run('pr', '--base', 'main');
      expect(code).toBe(0);
      expect(out.split('\n')[1]).toMatch(/^Porównano wersję z nią samą/);
      expect(out).not.toContain('Nic nie wymaga decyzji');
      // what happened, what is still seen, and the next step
      expect(out).toContain('wersja podana w --base to ta, na której teraz pracujesz');
      expect(out).toContain('których jeszcze nie zapisano w repozytorium (bez git commit)');
      expect(out).toContain('podaj starszą wersję, np. --base HEAD~1');
      expect((await p.pr()).items).toEqual([]);
    }
    const md = (await p.run('pr', '--base', 'main', '--format', 'markdown')).out;
    expect(md).toContain('**Porównano wersję z nią samą');
  });
  it('does not call a file new that git ignores, here and in a pull request', async () => {
    const p = project(
      { 'src/wysylka.ts': `${QUIET}export const x = 1;\n` },
      { '.gitignore': 'gen/\n' },
    );
    mkdirSync(join(p.dir, 'gen'));
    writeFileSync(join(p.dir, 'gen/klient.ts'), sends('SMS_URL', '../src/user'));
    for (const base of ['HEAD', 'main']) {
      const r = await p.run('pr', '--base', base, '--format', 'json');
      expect(ways(JSON.parse(r.out) as ChangeReview)).toEqual([]);
      expect(r.code).toBe(0);
    }
  });
  it('still shows what is not committed yet', async () => {
    const p = project({});
    writeFileSync(join(p.dir, 'src/wysylka.ts'), sends('SMS_URL'));
    const r = await p.run('pr', '--base', 'HEAD');
    expect(r.code).toBe(1);
    expect(r.out.split('\n')[1]).toMatch(/^Porównano wersję z nią samą.*Zmiana zatrzymana/);
    expect(r.out).toContain('których jeszcze nie zapisano w repozytorium (bez git commit)');
    // something was seen, so the advice to look further back would only distract
    expect(r.out).not.toContain('podaj starszą wersję');
    // and an ordinary comparison says none of it
    execFileSync('git', ['add', '-A'], { cwd: p.dir });
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'zapisane'],
      { cwd: p.dir },
    );
    const earlier = await p.run('pr', '--base', 'HEAD~1');
    expect(earlier.out).not.toMatch(/Porównano wersję z nią samą|bez git commit/);
  });
});

describe('the files of the earlier version', () => {
  it('cannot be written down: one sentence and exit code 2, no report', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    time.copy = () => () => {
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), {
        code: 'ENOSPC',
        syscall: 'write',
      });
    };
    for (const args of [['pr'], ['wydanie', '--client', 'Sklep', '-o', 'raport']]) {
      const r = await p.run(...args, '--base', 'main');
      expect(r.code).toBe(2);
      expect(r.err).toContain('Nie udało się zapisać wcześniejszej wersji');
      expect(r.err).toContain('ENOSPC');
    }
    expect(existsSync(join(p.dir, 'raport'))).toBe(false);
  });
  it('have no folder to go to', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, join(p.dir, 'nie-ma'));
    const r = await p.run('pr', '--base', 'main').finally(() => vi.unstubAllEnvs());
    expect(r.code).toBe(2);
    expect(r.err).toContain('Nie udało się zapisać wcześniejszej wersji');
  });
  it('were listed only in part: a gap, because the rest looks new', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    for (const lost of [/./, /a-stare/]) {
      time.copy = (real) => (root, commit, wanted, target) =>
        real(root, commit, (f) => wanted(f) && !lost.test(f), target);
      const r = await p.pr();
      expect(r.gaps.join()).toContain('Git nie podał wszystkich plików wcześniejszej wersji');
      expect(r.code).toBe(1);
    }
  });
  it('and a project that had no code before is no gap', async () => {
    const p = project({ 'src/wysylka.ts': sends('SMS_URL') });
    const git = (...args: string[]) => execFileSync('git', args, { cwd: p.dir, stdio: 'pipe' });
    git('switch', '-q', 'main');
    git('rm', '-rq', 'src');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'bez kodu');
    git('switch', '-qc', 'pierwszy');
    git('checkout', 'zmiana', '--', 'src');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'kod');
    const r = await p.pr();
    expect(r.gaps).toEqual([]);
    expect(ways(r)).toContain('block new-recipient sms');
  });
});

it('a file that changes while the check is running makes it a result about another version', async () => {
  const p = project({ 'src/wysylka.ts': sends('KURIER_URL') });
  time.head = () => {
    writeFileSync(join(p.dir, 'src/wysylka.ts'), sends('SMS_URL'));
    return {};
  };
  const r = await p.pr();
  expect(r.gaps.join()).toContain('W trakcie sprawdzania zmieniły się pliki');
  expect(r.gaps.join()).toContain('src/wysylka.ts');
  expect(r.code).toBe(1);
  // the next run sees one version from beginning to end
  time.head = enough;
  expect((await p.pr()).gaps).toEqual([]);
});
