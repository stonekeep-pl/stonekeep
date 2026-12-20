/** What `sprawdz.mjs` and `zmierz.mjs` share: a computer with nothing on it, and an invented shop. */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join, relative } from 'node:path';

const { unzipSync } = createRequire(new URL('../../packages/core/package.json', import.meta.url))(
  'fflate',
);
export const windows = process.platform === 'win32';
const GUARD = new URL('../test-network/local-only.mjs', import.meta.url).href;

/** Every file under `dir`, with `/`. */
export const filesIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort();

export function put(dir, files) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
}

/** Unpacks the ZIP and returns the one folder in it. */
export function unzip(zip, into) {
  const files = unzipSync(readFileSync(zip));
  put(into, files);
  return join(into, Object.keys(files)[0].split('/')[0]);
}

/**
 * A home folder, caches and temporary files of their own, all empty. `npm` and the like are traps that
 * only write down their name. With `guard`, a connection to another computer fails and is written down.
 */
export function emptyComputer(dir, { guard = true } = {}) {
  const home = join(dir, 'dom');
  const temp = join(dir, 'tmp');
  const traps = join(dir, 'pulapki');
  const called = join(dir, 'wolane.txt');
  const tried = join(dir, 'polaczenia.txt');
  for (const d of [home, temp, traps]) mkdirSync(d, { recursive: true });
  writeFileSync(called, '');
  writeFileSync(tried, '');
  for (const name of ['npm', 'npx', 'pnpm', 'yarn', 'curl', 'wget']) {
    writeFileSync(
      join(traps, name),
      `#!/bin/sh\necho ${name} >> "${called.replaceAll('\\', '/')}"\nexit 1\n`,
    );
    chmodSync(join(traps, name), 0o755);
    if (windows)
      writeFileSync(join(traps, `${name}.cmd`), `@echo ${name}>> "${called}"\r\n@exit /b 1\r\n`);
  }
  const keep = Object.entries(process.env).filter(
    ([k]) =>
      !/^(?:npm_.*|CI|GITHUB_.*|NODE_.*|NO_COLOR|STONEKEEP_.*|path|XDG_.*|.*_proxy)$/i.test(k),
  );
  const path = process.env.PATH ?? process.env.Path ?? '';
  const env = {
    ...Object.fromEntries(keep),
    PATH: [traps, dirname(process.execPath), path].join(delimiter),
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, 'AppData/Roaming'),
    LOCALAPPDATA: join(home, 'AppData/Local'),
    npm_config_cache: join(home, 'npm-cache'),
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    ...(guard && { NODE_OPTIONS: `--import ${GUARD}`, STONEKEEP_TESTS_BLOCKED: tried }),
  };
  const lines = (file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  return {
    env,
    /** What was left outside of the folders that the person chose. */
    left: () => [...filesIn(home), ...filesIn(temp)],
    called: () => lines(called),
    tried: () => lines(tried),
  };
}

/** Runs a program and gives back all that it said. */
export function run(command, args, { cwd, env, shell = false }) {
  const r = shell
    ? spawnSync([`"${command}"`, ...args.map((a) => `"${a}"`)].join(' '), {
        cwd,
        env,
        encoding: 'utf8',
        shell: true,
      })
    : spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  return {
    code: r.status,
    out: r.stdout ?? '',
    err: r.stderr ?? '',
    all: `kod ${r.status}\n${r.stdout}${r.stderr}${r.error ?? ''}`,
  };
}

const git =
  (dir, env) =>
  (...args) => {
    const who = [
      '-c',
      'user.name=Sklep',
      '-c',
      'user.email=sklep@example.test',
      '-c',
      'core.autocrlf=false',
    ];
    const r = run('git', [...who, ...args], { cwd: dir, env });
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.all}`);
  };

/** An invented shop with one release behind it. Nothing of Stonekeep is in it. */
export function shop(dir, env) {
  put(dir, {
    'db/001.sql':
      'CREATE TABLE users (id int PRIMARY KEY, email text, telefon text);\n' +
      'CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id), kwota numeric);\n',
    'src/user.ts': 'export interface User { email: string; telefon: string }\n',
    'src/wysylka.ts':
      "import type { User } from './user';\nexport const adres = (user: User) => user.email;\n",
    '.github/CODEOWNERS': '* @sklep/zespol\n',
    'README.md': 'Sklep wymyślony na potrzeby próby.\n',
  });
  const g = git(dir, env);
  g('init', '-q', '-b', 'main');
  g('add', '-A');
  g('commit', '-q', '-m', 'wydanie 1.0');
  g('tag', 'v1.0');
  return g;
}

/** The next change of the shop: a new field, and a way to the log that only the code shows. */
export const CHANGE = {
  'db/002.sql': 'ALTER TABLE users ADD COLUMN pesel char(11);\n',
  'src/wysylka.ts':
    "import type { User } from './user';\nexport const adres = (user: User) => user.email;\nexport function wyslij(user: User) {\n  console.log(user.telefon);\n}\n",
};
export const FLOWS = JSON.stringify({
  flows: { models: { User: 'users' }, modelModules: { User: ['src/user.ts'] } },
});
