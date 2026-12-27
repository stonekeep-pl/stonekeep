// Can a change hide its own file from the check? One row for every way. The rule: what was outside the
// check before this change is a remark, what this change puts outside is a gap.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_FILE_BYTES, type ChangeReview } from '@stonekeep/core';
import { main } from '../src/index.js';

const LEAK = `import type { User } from './user';
export const wyslij = (user: User) => console.log(user.telefon);
`;
const CONFIG = {
  exclude: ['stare/**'],
  flows: { models: { User: 'users' }, modelModules: { User: ['src/user.ts'] } },
};
const json = (value: object) => JSON.stringify(value);

let template: string;
const temps: string[] = [];
const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
    cwd: dir,
    stdio: 'pipe',
  }).toString();
type Files = Record<string, string | null>;
const put = (dir: string, files: Files) => {
  for (const [file, text] of Object.entries(files)) {
    if (text === null) rmSync(join(dir, file));
    else {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  }
  // by force: what git ignores is committed too
  git(dir, 'add', '-A', '-f');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'x');
};
async function pr(before: Files, now: Files | ((dir: string) => void)) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-hiding-'));
  temps.push(dir);
  cpSync(template, dir, { recursive: true });
  put(dir, before);
  git(dir, 'switch', '-q', '-c', 'zmiana');
  if (typeof now === 'function') now(dir);
  else put(dir, now);
  let [out, err] = ['', ''];
  const io = {
    stdout: (t: string) => (out += t),
    stderr: (t: string) => (err += t),
    env: {},
    cwd: dir,
  };
  const code = await main(['pr', '--base', 'main', '--format', 'json'], io);
  if (out === '') throw new Error(err);
  return { code, review: JSON.parse(out) as ChangeReview };
}

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), 'stonekeep-hiding-'));
  temps.push(template);
  git(template, 'init', '-q', '-b', 'main');
  git(template, 'config', 'core.autocrlf', 'false');
  put(template, {
    '.gitignore': 'dist/\nnode_modules/\n',
    'db/1.sql': 'CREATE TABLE users (id int, email text, telefon text);\n',
    'src/user.ts': 'export interface User { email: string; telefon: string }\n',
    'src/a.ts': 'export const a = 1;\n',
    'stonekeep.config.json': json(CONFIG),
  });
  const quiet = { stdout: () => undefined, stderr: () => undefined, env: {}, cwd: template };
  await main(['scan'], quiet);
  put(template, {});
});
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 3 })));

const MARK = '// @generated\n';
const HUGE = `// ${'x'.repeat(MAX_FILE_BYTES)}\n`;
const submodule = (dir: string) => {
  git(
    dir,
    'update-index',
    '--add',
    '--cacheinfo',
    `160000,${git(dir, 'rev-parse', 'HEAD').trim()},lib/x`,
  );
  mkdirSync(join(dir, 'lib/x'), { recursive: true });
  git(dir, 'commit', '-q', '-m', 'x');
};

/** What the change does, what was there before, what it writes, the reason, a word of the sentence. */
const GAPS: [string, Files, Files | ((dir: string) => void), string, string][] = [
  [
    'one NUL byte',
    {},
    { 'src/a.ts': `${LEAK}// \0\n` },
    'binary src/a.ts',
    'nie jest plik tekstowy',
  ],
  ['a syntax error', {}, { 'src/a.ts': `${LEAK}const x = {\n` }, 'syntax src/a.ts', 'błąd składni'],
  ['more than the size limit', {}, { 'src/a.ts': LEAK + HUGE }, 'size src/a.ts', 'za duży'],
  [
    'a schema of another tool beside a syntax error',
    {},
    { 'src/a.ts': `${LEAK}new mongoose.Schema({ a: String });\nconst x = {\n` },
    'syntax src/a.ts',
    'błąd składni',
  ],
  [
    'exclude and flows written in the same change',
    { 'stonekeep.config.json': '{}' },
    { 'stonekeep.config.json': json({ ...CONFIG, exclude: ['src/a.ts'] }), 'src/a.ts': LEAK },
    'excluded src/a.ts',
    'wyłączono go z kontroli w tej zmianie',
  ],
  [
    'moved to an excluded folder',
    { 'src/a.ts': LEAK },
    { 'src/a.ts': null, 'stare/a.ts': LEAK },
    'renamed stare/a.ts',
    'poza kontrolą',
  ],
  [
    'moved there and changed',
    {},
    { 'src/a.ts': null, 'stare/a.ts': LEAK },
    'renamed stare/a.ts',
    'poza kontrolą',
  ],
  [
    '.ts renamed to .txt',
    { 'src/a.ts': LEAK },
    { 'src/a.ts': null, 'src/a.txt': LEAK },
    'renamed src/a.txt',
    'poza kontrolą',
  ],
  [
    '.ts renamed to .txt and changed',
    {},
    { 'src/a.ts': null, 'src/a.txt': LEAK },
    'renamed src/a.txt',
    'poza kontrolą',
  ],
  [
    'new code in a .txt that a file imports',
    {},
    { 'src/a.ts': "import './ukryty.txt';\n", 'src/ukryty.txt': LEAK },
    'renamed src/ukryty.txt',
    'poza kontrolą',
  ],
  [
    '.ts renamed to .coffee',
    {},
    { 'src/a.ts': null, 'src/a.coffee': 'console.log user.telefon\n' },
    'renamed src/a.coffee',
    'poza kontrolą',
  ],
  ['a new submodule', {}, submodule, 'submodule lib/x', 'dodano w tej zmianie'],
];
/** Outside the check before the change, by a choice that somebody accepted, or never meant to be read. */
const REMARKS: [string, Files, Files, string[]][] = [
  [
    'a new file in a folder that the base excludes',
    {},
    { 'stare/b.ts': LEAK },
    ['excluded stare/b.ts'],
  ],
  // Ruby: Python stood here until it was read
  ['another language', {}, { 'web/b.rb': 'x()\n' }, ['language web/b.rb']],
  ['a test', {}, { 'src/a.test.ts': LEAK }, ['test src/a.test.ts']],
  ['an unknown kind of file', {}, { 'dane/b.dziwne': 'x\n' }, ['unknown-type dane/b.dziwne']],
  [
    'ordinary files beside and instead of code',
    {},
    {
      'src/a.ts': "import './a.css';\nimport dane from './a.json';\nexport default dane;\n",
      'src/a.css': 'a{}\n',
      'src/a.json': '{}\n',
      'src/opis.md': 'Opis\n',
    },
    [],
  ],
];

/** Whatever its folder, its mark or its name says: a changed file is read. */
const READ: [string, Files, Files, string][] = [
  ['a mark "generated" added to a file', {}, { 'src/a.ts': MARK + LEAK }, 'src/a.ts'],
  ['a new file with that mark', {}, { 'src/b.ts': MARK + LEAK }, 'src/b.ts'],
  [
    'a file that had the mark before',
    { 'src/a.ts': `${MARK}export type A = 1;\n` },
    { 'src/a.ts': MARK + LEAK },
    'src/a.ts',
  ],
  ...['dist', 'build', 'out', 'vendor', 'third_party', 'node_modules/x'].map(
    (folder): [string, Files, Files, string] => [
      `${folder}/, added by force`,
      {},
      { [`${folder}/b.ts`]: LEAK.replace('./user', `${folder.replace(/[^/]+/g, '..')}/src/user`) },
      `${folder}/b.ts`,
    ],
  ),
  [
    'code in a declaration file',
    {},
    { 'src/a.ts': "export { wyslij } from './wyslij.d.ts';\n", 'src/wyslij.d.ts': LEAK },
    'src/wyslij.d.ts',
  ],
  [
    'a function with a body there',
    {},
    {
      'src/b.d.mts': LEAK.replace(
        /export const wyslij = (.*) => (.*);/,
        'export function wyslij$1 { $2; }',
      ),
    },
    'src/b.d.mts',
  ],
  [
    '.ts renamed to .d.ts',
    { 'src/a.ts': LEAK.replace('telefon', 'email') },
    { 'src/a.ts': null, 'src/a.d.ts': LEAK },
    'src/a.d.ts',
  ],
];
/** Nothing to say about these, and no red result. */
const CALM: [string, Files, Files][] = [
  [
    'declarations only',
    {},
    {
      'src/typy.d.ts':
        "import type { User } from './user';\nexport declare const wersja = '1.0';\nexport declare const adres: (u: User) => string;\ndeclare function f(u: User): void;\nexport default f;\ndeclare global { interface Window { user: User } }\nexport declare class A { pole: User; metoda(u: User): void }\n",
    },
  ],
  [
    'a generated client committed for the first time',
    {},
    {
      'src/gen/klient.ts': `${MARK}import type { User } from '../user';\nexport type Lista = User[];\n`,
    },
  ],
  ['a chunk that a team keeps in git', {}, { 'build/kawalek.ts': 'export const b = 1;\n' }],
  ['a library in vendor', {}, { 'vendor/lib/a.ts': 'export const c = 1;\n' }],
  [
    'a file that was in dist before',
    { 'dist/b.ts': 'export const b = 1;\n' },
    { 'dist/b.ts': 'export const b = 2;\n' },
  ],
];

describe('a change that puts its own file outside the check', () => {
  it.each(READ)('%s: read', async (_name, before, now, file) => {
    const { review } = await pr(before, now);
    expect([review.unread, review.gaps]).toEqual([[], []]);
    const found = review.items.filter((i) => i.fieldId === 'users.telefon' && i.sink === 'log');
    expect(found.map((i) => i.location?.file)).toEqual([file]);
  });
  it.each([
    ['dist/b.js', 'module.exports = (req) => console.log(req.body.telefon);\n'],
    ['build/b.mjs', `${MARK}export const b = (req) => console.log(req.body.telefon);\n`],
    ['vendor/b.php', "<?php\nerror_log($_POST['telefon']);\n"],
    ['src/b.php', `<?php\n${MARK}error_log($_POST['telefon']);\n`],
  ])('JavaScript and PHP, %s: read', async (file, text) => {
    const { review } = await pr({}, { [file]: text });
    expect([review.unread, review.gaps]).toEqual([[], []]);
    const found = review.items.filter((i) => i.sink === 'log' && i.fieldId.endsWith('.telefon'));
    expect(found.map((i) => i.location?.file)).toEqual([file]);
  });
  it('a minified library is not read, and is named', async () => {
    const line = 'console.log(user.telefon);'.repeat(1200);
    const { code, review } = await pr({}, { 'dist/a.min.js': line, 'src/b.js': line });
    expect(review.unread.map((u) => `${u.reason} ${u.file}`)).toEqual([
      'library dist/a.min.js',
      'library src/b.js',
    ]);
    // the second one has no name of a library: this change put code where nobody reads it
    expect([code, review.gaps.join().includes('src/b.js')]).toEqual([1, true]);
  });
  it.each(CALM)('%s: nothing to say', async (_name, before, now) => {
    const { code, review } = await pr(before, now);
    expect([code, review.items, review.unread, review.gaps]).toEqual([0, [], [], []]);
  });
  it('a declaration file with a syntax error is a gap like any other', async () => {
    const { code, review } = await pr({}, { 'src/b.d.ts': `${LEAK}const x = {\n` });
    expect(review.unread.map((u) => `${u.reason} ${u.file}`)).toEqual(['syntax src/b.d.ts']);
    expect(code).toBe(1);
  });
  it('a call to the network in a declaration file is asked about', async () => {
    const { review } = await pr({}, { 'src/b.d.ts': "fetch('https://a.example.invalid');\n" });
    expect(review.items.map((i) => `${i.kind} ${i.recipient}`)).toEqual([
      'unknown-recipient a.example.invalid',
    ]);
  });
  it.each(GAPS)('%s: a gap', async (_name, before, now, reason, word) => {
    const { code, review } = await pr(before, now);
    expect(review.unread.map((u) => `${u.reason} ${u.file}`)).toEqual([reason]);
    expect(review.gaps.join()).toContain(word);
    expect([code, review.ok]).toEqual([1, false]);
  });
  it.each(REMARKS)('%s: a remark', async (_name, before, now, unread) => {
    const { code, review } = await pr(before, now);
    expect(review.unread.map((u) => `${u.reason} ${u.file}`)).toEqual(unread);
    expect([code, review.gaps]).toEqual([0, []]);
  });
  it('without rules of the client the result says what stopped it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-hiding-'));
    temps.push(dir);
    cpSync(template, dir, { recursive: true });
    git(dir, 'switch', '-q', '-c', 'zmiana');
    const said = async (files: Files) => {
      put(dir, files);
      let out = '';
      const io = { stdout: (t: string) => (out += t), stderr: () => undefined, env: {}, cwd: dir };
      return { code: await main(['pr', '--base', 'main'], io), out };
    };
    const calm = await said({ 'src/a.ts': 'export const a = 2;\n' });
    expect(calm.code).toBe(0);
    expect(calm.out).toContain('więc nic z tej listy samo nie zatrzymuje zmiany');
    const field = await said({ 'db/2.sql': 'CREATE TABLE klienci (id int, pesel text);\n' });
    expect(field.code).toBe(1);
    expect(field.out).not.toContain('samo nie zatrzymuje');
    expect(field.out).toContain('Zmianę zatrzymują pola, których nie ma w mapie danych');
    expect(field.out).toContain('a nie zasady klienta');
    const both = await said({ 'src/a.ts': 'const x = {\n' });
    expect(both.out).toContain('pola, których nie ma w mapie danych, i niepełne porównanie');
  });
  it('a submodule that points to another commit is a remark that names both', async () => {
    const at = (commit: string) => (dir: string) => {
      git(dir, 'update-index', '--add', '--cacheinfo', `160000,${commit.repeat(40)},lib/x`);
      mkdirSync(join(dir, 'lib/x'), { recursive: true });
      git(dir, 'commit', '-q', '-m', 'x');
    };
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-hiding-'));
    temps.push(dir);
    cpSync(template, dir, { recursive: true });
    at('a')(dir);
    git(dir, 'switch', '-q', '-c', 'zmiana');
    at('b')(dir);
    let out = '';
    const io = { stdout: (t: string) => (out += t), stderr: () => undefined, env: {}, cwd: dir };
    expect(await main(['pr', '--base', 'main'], io)).toBe(0);
    expect(out).toContain('„lib/x”');
    expect(out).toContain('z aaaaaaa na bbbbbbb');
    expect(out).toContain('kodu z tego modułu nikt tu nie sprawdził');
  });
  it('every new code file in an excluded place is named, with their number', async () => {
    const now = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [`stare/n${n}.ts`, LEAK]));
    const { code, review } = await pr(
      { 'stare/a.ts': 'export {};\n' },
      { ...now, 'stare/w.js': 'x();\n', 'stare/a.ts': LEAK },
    );
    expect(code).toBe(0);
    expect(review.notes.join('\n')).toContain(
      `Nowe pliki z kodem w miejscach pominiętych w ustawieniach (8): ${Object.keys(now).join(', ')}, stare/w.js.`,
    );
  });
  it('exclude added to settings that checked the code before hides nothing', async () => {
    const { code, review } = await pr(
      {},
      {
        'stonekeep.config.json': json({ ...CONFIG, exclude: ['stare/**', 'src/a.ts'] }),
        'src/a.ts': LEAK,
      },
    );
    expect(review.unread).toEqual([]);
    expect(review.items.some((i) => i.fieldId === 'users.telefon' && i.sink === 'log')).toBe(true);
    expect(code).toBe(0);
  });
});
