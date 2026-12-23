/**
 * A command that names a version of the program must name one that knows the command: `npx` fetches
 * exactly that one from npm. The list below is the help of the published 0.9.0 (tag v0.9.0, 918be36),
 * written here by hand so that the program cannot agree with itself.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { MissingPackageError, VERSION } from '@stonekeep/core';
import { gitlabJob, githubWorkflow } from '../src/ci.js';
import { typed } from '../src/hint.js';
import { howToAdd } from '../src/missing-package.js';
import { main, type Io } from '../src/index.js';

const IN_0_9_0 = new Set(
  ['scan', 'check', 'init', 'porady', 'dokumenty', 'ropa', 'breach', 'setup', 'skill'].concat([
    'discover',
    'export',
    'delete',
    'mask',
    'evidence',
  ]),
);
const NEXT = '0.10.0';
const newer = (a: string, b: string): boolean => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++)
    if ((x?.[i] ?? 0) !== (y?.[i] ?? 0)) return (x?.[i] ?? 0) > (y?.[i] ?? 0);
  return false;
};
/** The first version that knows a command, as far as this test is concerned. */
const first = (command: string): string => (IN_0_9_0.has(command) ? '0.9.0' : NEXT);

/** Every `@stonekeep/cli@<v> … stonekeep <command>` in a text, and its `npx @stonekeep/cli@<v> <command>`. */
function named(text: string): { version: string; command: string; line: string }[] {
  return text.split('\n').flatMap((line) => {
    const at = /@stonekeep\/cli@(\d+\.\d+\.\d+)/.exec(line);
    if (!at?.[1]) return [];
    const rest = line.slice(at.index + at[0].length);
    const command =
      /(?:^|\s)stonekeep(?:\.cmd)? ([a-z][a-z-]*)/.exec(rest)?.[1] ??
      /^\s+([a-z][a-z-]*)/.exec(rest)?.[1];
    return command === undefined ? [] : [{ version: at[1], command, line }];
  });
}

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true, maxRetries: 5 })));

async function init(ci: 'github' | 'gitlab', lang: 'pl' | 'en'): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-wersje-'));
  temps.push(dir);
  mkdirSync(join(dir, 'db'));
  writeFileSync(
    join(dir, 'db/001.sql'),
    'CREATE TABLE customers (id integer PRIMARY KEY, email text);\n',
  );
  if (ci === 'gitlab') writeFileSync(join(dir, '.gitlab-ci.yml'), 'stages: [test]\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { npm_command: 'exec' },
  };
  expect(await main(['init', '--ci', ci, '--lang', lang], io)).toBe(0);
  const written =
    ci === 'github' ? readFileSync(join(dir, '.github/workflows/stonekeep.yml'), 'utf8') : '';
  return `${out}\n${written}`;
}

describe('a command names a version that knows it', () => {
  it('in the CI files, in what init prints and in the hints after npx', async () => {
    const texts = [
      githubWorkflow('', 'pl'),
      githubWorkflow('apps/Mały Sklep', 'en'),
      gitlabJob(''),
      gitlabJob('', '', 'en'),
      await init('github', 'pl'),
      await init('gitlab', 'en'),
      ...['pr', 'flows', 'wydanie', 'check', 'request-status', 'report', 'panel'].flatMap((c) => [
        typed(`potem: stonekeep ${c} --help`, { npm_command: 'exec' }, 'linux'),
        typed(`potem: stonekeep ${c} --help`, { npm_command: 'exec' }, 'win32'),
      ]),
      ...['pr', 'scan'].map((command) =>
        howToAdd(new MissingPackageError(['pg']), command, {
          program: '/home/a/.npm/_npx/1/node_modules/@stonekeep/cli/dist/index.js',
          cwd: '/home/a/sklep',
          platform: 'linux',
          version: VERSION,
        }),
      ),
    ];
    const all = texts.flatMap(named);
    expect(all.map((n) => n.command)).toEqual(expect.arrayContaining(['pr', 'check', 'flows']));
    for (const { version, command, line } of all)
      expect(newer(first(command), version), `${command} in: ${line}`).toBe(false);
  });

  it('a job that needs a version newer than this one says so, in the file and on the screen', async () => {
    const needed = newer(NEXT, VERSION);
    for (const [text, words] of [
      [githubWorkflow('', 'pl'), `od wersji ${NEXT}`],
      [githubWorkflow('', 'en'), `needs ${NEXT}`],
      [gitlabJob(''), `od wersji ${NEXT}`],
      [gitlabJob('', '', 'en'), `needs ${NEXT}`],
      [await init('github', 'pl'), `pierwszą wersję z poleceniem pr`],
      [await init('gitlab', 'en'), `the first version with the command pr`],
    ] as const)
      expect(text.includes(words), words).toBe(needed);
  });
});
