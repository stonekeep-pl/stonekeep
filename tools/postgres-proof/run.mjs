#!/usr/bin/env node
/**
 * Proves on a real PostgreSQL what PGlite cannot show.
 *
 *   DATABASE_URL=postgres://user:password@127.0.0.1:5432/postgres node tools/postgres-proof/run.mjs
 *
 * The user must be allowed to create databases and roles and to end sessions (a superuser of a TEST
 * server). It creates databases `stonekeep_test_*` there and removes the ones it made. PgBouncer: set
 * PGBOUNCER_URL (transaction mode, same server), or have `pgbouncer` in PATH. Without DATABASE_URL it
 * runs on PGlite and lists what stays unproven.
 *
 * Exit 0: every case passed. 1: a case failed. 3: nothing failed, but something was not proven.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const say = (text) => process.stdout.write(`${text}\n`);
const complain = (text) => process.stderr.write(`${text}\n`);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const url = process.env.DATABASE_URL;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

if (url !== undefined) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    complain('DATABASE_URL is not a URL such as postgres://user:password@127.0.0.1:5432/postgres');
    process.exit(2);
  }
  // It ends sessions and makes roles: never on a server that somebody else uses.
  if (!LOCAL.has(host) && !process.argv.includes('--this-is-a-test-server')) {
    complain(
      `The server ${host} is not on this computer. The proof creates databases and roles and ends sessions there.\n` +
        'If it is a test server that nobody else uses, add --this-is-a-test-server.',
    );
    process.exit(2);
  }
}

const out = mkdtempSync(join(tmpdir(), 'stonekeep-proof-'));
const result = join(out, 'result.json');
const before = url === undefined ? [] : await databases();
const vitest = join(
  dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')),
  'vitest.mjs',
);
const run = spawnSync(
  process.execPath,
  [
    vitest,
    'run',
    '--maxWorkers=1',
    '--reporter=json',
    `--outputFile=${result}`,
    'packages/core/test/integration/postgres-proof.int.test.ts',
    // Cascades, triggers, inheritance and constraints: seen on PGlite only until this ran here.
    ...(url !== undefined
      ? ['engine-scope', 'engine-ownership', 'engine-questions'].map(
          (name) => `packages/core/test/integration/${name}.int.test.ts`,
        )
      : []),
  ],
  {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, ...(url !== undefined ? { STONEKEEP_TEST_DATABASE_URL: url } : {}) },
  },
);
let cases = [];
try {
  cases = JSON.parse(readFileSync(result, 'utf8')).testResults.flatMap((f) => f.assertionResults);
} catch {
  complain('The test run left no result.');
}
rmSync(out, { recursive: true, force: true });

const title = (c) => [...c.ancestorTitles, c.title].join(' > ');
const of = (status) => cases.filter((c) => c.status === status);
const unproven = cases.filter((c) => c.status !== 'passed' && c.status !== 'failed');
for (const c of of('passed')) say(`PROVEN      ${title(c)}`);
for (const c of unproven) say(`NOT PROVEN  ${title(c)}`);
for (const c of of('failed'))
  say(`FAILED      ${title(c)}\n${(c.failureMessages[0] ?? '').split('\n')[0]}`);
say(
  `\n${url === undefined ? 'PGlite (no DATABASE_URL)' : 'Real server'}: ${of('passed').length} proven, ${unproven.length} not proven, ${of('failed').length} failed`,
);
if (url !== undefined) await clean(before);
process.exit(cases.length === 0 || run.status !== 0 ? 1 : unproven.length > 0 ? 3 : 0);

async function client() {
  const require = createRequire(join(root, 'packages', 'core', 'package.json'));
  const pg = require('pg');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  return c;
}
/** The tests name their databases so (see harness.ts); on a shared server give each run its own. */
const prefix = (process.env.STONEKEEP_TEST_DB_PREFIX ?? 'stonekeep_test').replace(/\W/g, '_');
const ours = new RegExp(`^${prefix}_\\d+_\\d+_\\d+$`);
async function databases() {
  const c = await client();
  const r = await c.query('SELECT datname FROM pg_database');
  await c.end();
  return r.rows.map((x) => x.datname).filter((d) => ours.test(d));
}
/** Only databases that appeared during this run. */
async function clean(old) {
  const made = (await databases()).filter((d) => !old.includes(d));
  const c = await client();
  for (const d of made) await c.query(`DROP DATABASE "${d}" WITH (FORCE)`);
  await c.end();
  say(`Removed ${made.length} test databases.`);
}
