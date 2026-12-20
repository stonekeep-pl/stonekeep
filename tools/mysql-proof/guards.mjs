#!/usr/bin/env node
/**
 * Is every guard of the MySQL engine really held by a test? Switches them off one by one, in memory only,
 * and expects the named tests to fail.
 *
 *   STONEKEEP_TEST_MYSQL_URL=… STONEKEEP_TEST_MARIADB_URL=… node tools/mysql-proof/guards.mjs [number …]
 *
 * Run it after a green `run.mjs`: a test that fails anyway proves nothing here. Exit 0: all were caught.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUTATIONS } from '../mysql-mutations.mjs';

const say = (text) => process.stdout.write(`${text}\n`);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const vitest = join(
  dirname(createRequire(join(root, 'package.json')).resolve('vitest/package.json')),
  'vitest.mjs',
);
const asked = process.argv.slice(2).map(Number);
const numbers = asked.length > 0 ? asked : MUTATIONS.map((_, i) => i);
const out = mkdtempSync(join(tmpdir(), 'stonekeep-guards-'));
let missed = 0;
let elsewhere = 0;
try {
  for (const i of numbers) {
    const [file, , , filter, only] = MUTATIONS[i] ?? [];
    if (file === undefined) throw new Error(`no guard ${i}`);
    if (only !== undefined && !process.env[`STONEKEEP_TEST_${only.toUpperCase()}_URL`]) {
      elsewhere += 1;
      say(`not here ${i} ${file} "${filter}": only ${only} needs it`);
      continue;
    }
    const report = join(out, `${i}.json`);
    const run = spawnSync(
      process.execPath,
      [
        ...[vitest, 'run', '--maxWorkers=1', '--config', 'tools/mysql-proof/guard.config.mjs'],
        ...['--reporter=json', `--outputFile=${report}`, '-t', filter],
        ...['mysql', 'mysql-cloud', 'mysql-schema-change', 'mysql-triggers', 'own-values'].map(
          (name) => `packages/core/test/integration/${name}.int.test.ts`,
        ),
      ],
      {
        cwd: root,
        env: { ...process.env, GUARD: String(i) },
        encoding: 'utf8',
        maxBuffer: 100_000_000,
      },
    );
    let failed = [];
    let note = '';
    try {
      const result = JSON.parse(readFileSync(report, 'utf8'));
      failed = result.testResults
        .flatMap((f) => f.assertionResults)
        .filter((t) => t.status === 'failed');
      if (result.testResults.some((f) => /GUARD NOT FOUND/.test(f.message ?? '')))
        note = 'the list does not fit the code';
    } catch {
      note = `no result: ${(run.stderr ?? '').slice(-200)}`;
    }
    const caught = note === '' && failed.length > 0;
    if (!caught) missed += 1;
    say(
      `${caught ? 'caught  ' : 'SURVIVED'} ${i} ${file} "${filter}": ${note || `${failed.length} failed`}`,
    );
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
const tried = numbers.length - elsewhere;
say(missed === 0 ? `All ${tried} were caught.` : `${missed} of ${tried} not.`);
process.exit(missed === 0 ? 0 : 1);
