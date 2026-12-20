// The CI files that `stonekeep init` writes, run on this computer: the text of the file, the variables of a
// push, a pull request and a merge request, and a clone as deep as the file asks for. No cloud takes part.
//   node --test examples/sklep-wisla/przebieg/init-ci.test.mjs        (after pnpm build)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../../../tools/test-network/local-only.mjs';
import { runGithub, runGitlab } from './ci.mjs';
import { findBash } from './srodowisko.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = join(ROOT, 'packages/cli/bin/stonekeep.js');
const { parse } = createRequire(join(ROOT, 'packages/core/package.json'))('yaml');
const FILE = '.github/workflows/stonekeep.yml';
const bash = findBash();
const env = {
  ...Object.fromEntries(
    ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'NODE_OPTIONS']
      .filter((n) => process.env[n] !== undefined)
      .map((n) => [n, process.env[n]]),
  ),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

let dir;
let nr = 0;
const git = (cwd, ...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=S', '-c', 'user.email=s@example.test', '-c', 'core.autocrlf=false', ...args],
    { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
const stonekeep = (cwd, ...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}${r.stdout}`);
  return r.stdout;
};
const put = (path, text) => {
  mkdirSync(dirname(join(dir, 'sklep', path)), { recursive: true });
  writeFileSync(join(dir, 'sklep', path), text);
};
const repo = () => join(dir, 'sklep');
const push = (message) => {
  git(repo(), 'add', '-A');
  git(repo(), 'commit', '-qm', message);
  git(repo(), 'push', '-q', '-u', 'origin', 'HEAD');
};
/** As `actions/checkout` does it: one commit, unless the file asks for the whole history. */
const clone = (branch, depth) => {
  const to = join(dir, `ci-${++nr}`);
  const part = depth === 0 ? [] : ['--depth', String(depth)];
  const from = pathToFileURL(join(dir, 'zdalne.git')).href;
  git(dir, 'clone', '-q', ...part, '--branch', branch, from, to);
  return to;
};
const depthOf = (text) =>
  Object.values(parse(text).jobs)[0].steps.find((s) => /^actions\/checkout@/.test(s.uses ?? ''))
    .with?.['fetch-depth'] ?? 1;
const github = (branch, event, depth = depthOf(readFileSync(join(repo(), FILE), 'utf8'))) =>
  runGithub({ repo: clone(branch, depth), file: FILE, base: 'main', bash, env, event });

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-ci-'));
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'zdalne.git')]);
  put('db/001.sql', 'CREATE TABLE customers (id integer PRIMARY KEY, email text NOT NULL);\n');
  git(repo(), 'init', '-q', '-b', 'main');
  git(repo(), 'remote', 'add', 'origin', pathToFileURL(join(dir, 'zdalne.git')).href);
  const said = stonekeep(repo(), 'init', '--ci', 'github');
  assert.match(said, /Od teraz każdy pull request/);
  push('Stonekeep');
  git(repo(), 'switch', '-qc', 'telefon');
  put('db/002.sql', 'ALTER TABLE customers ADD COLUMN phone text;\n');
  push('Telefon bez mapy');
});
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

test('GitHub: a push checks the map, a pull request without the new field in it is red', () => {
  const main = github('main', 'push');
  assert.deepEqual([main.code, main.steps.length], [0, 1], main.steps.at(-1).text);
  const red = github('telefon', 'pull_request');
  assert.deepEqual([red.code, red.steps.length], [1, 1], 'the first step stops it');
  assert.match(red.steps[0].text, /customers\.phone/);
});

test('GitHub: with the map it is green and the change is named, with rules of the client it stops', () => {
  stonekeep(repo(), 'scan');
  push('Mapa');
  const green = github('telefon', 'pull_request');
  assert.deepEqual([green.code, green.steps.length], [0, 2], green.steps.at(-1).text);
  assert.match(green.steps[1].text, /customers\.phone/);
  // The reason for `fetch-depth: 0`: without the history there is nothing to compare with.
  assert.notEqual(github('telefon', 'pull_request', 1).code, 0);
});

test('GitLab: the job of init runs in an empty project, and leaves the report of quality', () => {
  put('.gitlab-ci.yml', '');
  const said = stonekeep(repo(), 'init', '--ci', 'gitlab');
  const job = said.slice(said.indexOf('stonekeep:\n'), said.indexOf('\nCo dalej:'));
  const text = job.slice(0, job.search(/\n\n|\n! |\n$/) + 1);
  put('.gitlab-ci.yml', text);
  push('GitLab');
  const r = runGitlab({
    repo: clone('telefon', parse(text).stonekeep.variables.GIT_DEPTH),
    baseSha: git(repo(), 'merge-base', 'origin/main', 'HEAD'),
    bash,
    env,
  });
  assert.equal(r.code, 0, r.steps[0].text);
  assert.ok(r.artifact !== undefined && JSON.parse(readFileSync(r.artifact, 'utf8')).length > 0);
});
