#!/usr/bin/env node
/**
 * Runs every test of the engine for MySQL and MariaDB on one server, and says what that server is.
 *
 *   SERVER_URL=mysql://root:password@127.0.0.1:3306/ node tools/mysql-proof/run.mjs [own|shared|cli|random …]
 *
 * The login must be allowed to create databases and logins and to set global variables: an administrator
 * of a TEST server that nobody else uses. The tests make databases `sk_sklepy_*` and logins `sk_s_*` and
 * remove them; they change some global settings for a moment and put them back.
 *
 * The program refuses every deletion on a server that is not in `TESTED_SERVERS`. The tests treat this one
 * as if it were, so that they can prove it; nothing else does. When all groups passed, the line to add
 * is printed. One run proves one version of one build on one system, and no other.
 *
 * Exit 0: every group ran and passed. 1: something failed, or a group ran no test. 2: wrong call.
 * 3: what ran has passed, but not every group was asked for.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { release, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const say = (text) => process.stdout.write(`${text}\n`);
const complain = (text) => process.stderr.write(`${text}\n`);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const core = 'packages/core/test/integration/';

const GROUPS = {
  // written for these servers
  own: {
    files: [
      ...['mysql', 'mysql-cloud', 'mysql-schema-change', 'mysql-triggers', 'own-values'].map(
        (name) => `${core}${name}.int.test.ts`,
      ),
      'packages/connectors/test/mysql-finish.int.test.ts',
    ],
  },
  // written for PostgreSQL; what only PostgreSQL has is skipped by name, with the reason
  shared: {
    config: 'vitest.mysql.config.ts',
    files: [
      ...[
        ...['answers', 'cloud', 'copy', 'export-others', 'kinds', 'others', 'ownership'],
        ...['plan', 'questions', 'rows', 'scope', 'unnamed'],
      ].map((name) => `${core}engine-${name}.int.test.ts`),
      `${core}engine.int.test.ts`,
    ],
  },
  // the command line, which is what a person uses; its configs get the engine of this server
  cli: {
    config: 'vitest.mysql.config.ts',
    files: [
      ...['answers-linked', 'decisions', 'delete-plan', 'delete-safety', 'engine-cli'],
      ...['engine-questions-cli', 'evidence-cli', 'export-plan', 'five-shops', 'request-status'],
      ...['saas-cli', 'unnamed-cli'],
    ].map((name) => `packages/cli/test/${name}.int.test.ts`),
  },
  random: {
    config: 'vitest.mysql.config.ts',
    files: ['random-shops', 'random-shapes'].map((name) => `packages/cli/test/${name}.int.test.ts`),
  },
};

const asked = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const url = process.env.SERVER_URL;
let host;
try {
  const u = new URL(url ?? '');
  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:') throw new Error('protocol');
  host = u.hostname;
} catch {
  complain('SERVER_URL is not a URL such as mysql://root:password@127.0.0.1:3306/');
  process.exit(2);
}
if (asked.some((a) => !(a in GROUPS))) {
  complain(`Groups: ${Object.keys(GROUPS).join(', ')}`);
  process.exit(2);
}
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(host) &&
  !process.argv.includes('--this-is-a-test-server')
) {
  complain(
    `The server ${host} is not on this computer. The tests make databases and logins there and change global settings.\n` +
      'If it is a test server that nobody else uses, add --this-is-a-test-server.',
  );
  process.exit(2);
}

const fromCore = createRequire(join(root, 'packages/core/package.json'));
const { default: mysql } = await import(pathToFileURL(fromCore.resolve('mysql2/promise')).href);
const connection = await mysql.createConnection({ uri: url, allowPublicKeyRetrieval: true });
const [[about]] = await connection.query(
  'SELECT VERSION() AS v, @@version_compile_os AS os, @@version_comment AS made, @@lower_case_table_names AS names',
);
await connection.end();
const line = { version: about.v, system: about.os, build: about.made };
const engine = /mariadb/i.test(about.v) ? 'mariadb' : 'mysql';
const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' });
const changed = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
say(
  `server   ${about.v} · ${about.made} · ${about.os} · lower_case_table_names=${about.names}\n` +
    `here     ${process.platform} ${release()} · Node ${process.version} · commit ${commit.stdout.trim()}${changed.stdout.trim() === '' ? '' : ' with changes that are not committed'}`,
);

const out = mkdtempSync(join(tmpdir(), 'stonekeep-mysql-proof-'));
const vitest = join(
  dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')),
  'vitest.mjs',
);
const wanted = asked.length > 0 ? asked : Object.keys(GROUPS);
// Only this server, whatever else is set here.
const OTHERS =
  /^(?:SERVER_URL|STONEKEEP_TEST_(?:MYSQL_URL|MARIADB_URL|ENGINE|DATABASE_URL|REQUIRE_MYSQL))$/;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !OTHERS.test(name))),
  [engine === 'mysql' ? 'STONEKEEP_TEST_MYSQL_URL' : 'STONEKEEP_TEST_MARIADB_URL']: url,
  STONEKEEP_TEST_CANDIDATE: JSON.stringify(line),
};

let bad = false;
const skipped = new Map();
try {
  for (const group of wanted) {
    const { config, files } = GROUPS[group];
    const report = join(out, `${group}.json`);
    const began = Date.now();
    const run = spawnSync(
      process.execPath,
      [
        ...[vitest, 'run', '--maxWorkers=1', '--reporter=json', `--outputFile=${report}`],
        ...(config === undefined ? [] : ['--config', config]),
        ...files,
      ],
      {
        cwd: root,
        env: config === undefined ? env : { ...env, STONEKEEP_TEST_ENGINE: engine },
        encoding: 'utf8',
        maxBuffer: 100_000_000,
      },
    );
    let result;
    try {
      result = JSON.parse(readFileSync(report, 'utf8'));
    } catch {
      bad = true;
      complain(`${group}: no result\n${(run.stderr ?? '').slice(-2000)}`);
      continue;
    }
    const tests = result.testResults.flatMap((f) => f.assertionResults);
    const of = (status) => tests.filter((t) => t.status === status);
    // A file that could not even be loaded has no tests of its own.
    const broken = result.testResults.filter(
      (f) => f.status === 'failed' && f.assertionResults.every((t) => t.status !== 'failed'),
    );
    const failed = of('failed');
    const good =
      run.status === 0 && of('passed').length > 0 && failed.length === 0 && broken.length === 0;
    if (!good) bad = true;
    say(
      `${good ? 'passed ' : 'FAILED '}  ${group}: ${of('passed').length} passed, ${failed.length} failed, ` +
        `${tests.length - of('passed').length - failed.length} skipped, ${Math.round((Date.now() - began) / 1000)} s`,
    );
    for (const t of failed)
      say(`  × ${t.fullName}\n      ${(t.failureMessages[0] ?? '').split('\n')[0].slice(0, 200)}`);
    for (const f of broken) say(`  × ${f.name}\n      ${(f.message ?? '').slice(0, 400)}`);
    const rest = tests.filter((t) => t.status !== 'passed' && t.status !== 'failed');
    if (rest.length > 0)
      skipped.set(
        group,
        rest.map((t) => t.fullName),
      );
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}

for (const [group, names] of skipped)
  say(`\nskipped in ${group} (${names.length}):\n${names.map((n) => `  - ${n}`).join('\n')}`);
const all = Object.keys(GROUPS).every((g) => wanted.includes(g));
if (bad) say('\nNot proven. Nothing may be added to TESTED_SERVERS.');
else if (!all) say('\nWhat ran has passed, but not every group ran: this is no proof yet.');
else
  say(
    `\nEverything passed. The line for TESTED_SERVERS in packages/core/src/engine/mysql.ts:\n  ` +
      `{ version: '${line.version}', system: '${line.system}', build: '${line.build}' },`,
  );
process.exit(bad ? 1 : all ? 0 : 3);
