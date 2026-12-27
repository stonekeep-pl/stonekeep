#!/usr/bin/env node
// Records a run of the program's own connector on a test account, from the result file that
// `contract-check.mjs <provider> --out <file>` or `sprawdz-konta.mjs` wrote. It rewrites
// src/capabilities/connector-runs.ts; the declarations take `verified` from there, so nobody
// raises one by hand. Reads the built package: run the connectors build first.
//
//   node packages/connectors/scripts/record-connector-run.mjs <result.json> [--print]
//
// `--print` writes nothing and shows what would be recorded. A result with a difference, with a
// record left behind, without the connector part, or from another host than a test account is
// refused. Afterwards: build, then write-capability-table.mjs, and commit the three files.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const err = (m) => process.stderr.write(`${m}\n`);
const out = (m) => process.stdout.write(`${m}\n`);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const dist = resolve(here, '../dist');
const target = resolve(here, '../src/capabilities/connector-runs.ts');

const args = process.argv.slice(2);
const print = args.includes('--print');
const files = args.filter((a) => a !== '--print');
if (files.length !== 1 || files[0].startsWith('-')) {
  err('Usage: record-connector-run.mjs <result.json> [--print]');
  process.exit(2);
}
for (const f of ['connector-runs.js', 'capabilities/connector-runs.js']) {
  if (!existsSync(resolve(dist, f))) {
    err(`Missing ${resolve(dist, f)}. Build the connectors package first.`);
    process.exit(2);
  }
}
const { connectorRunFrom } = await import(pathToFileURL(resolve(dist, 'connector-runs.js')).href);
const { CONNECTOR_RUNS } = await import(
  pathToFileURL(resolve(dist, 'capabilities/connector-runs.js')).href
);

let recorded;
try {
  recorded = connectorRunFrom(JSON.parse(readFileSync(resolve(files[0]), 'utf8')));
} catch (error) {
  err(error instanceof Error ? error.message : 'the file cannot be read');
  process.exit(1);
}
const { provider, run } = recorded;
out(`${provider}, ${run.on}, ${run.host}`);
out(`  on a record (verified rises): ${run.record.join(', ') || 'none'}`);
out(`  nothing to find (verified stays): ${run.nothing.join(', ') || 'none'}`);
if (print) process.exit(0);

const all = { ...CONNECTOR_RUNS, [provider]: run };
const sorted = Object.fromEntries(
  Object.keys(all)
    .sort()
    .map((k) => [k, all[k]]),
);
writeFileSync(
  target,
  `// Written by scripts/record-connector-run.mjs from a result file of the contract check.
// Not edited by hand: a run on a test account is the only thing that changes it.
import type { ConnectorRun } from '../connector-runs.js';

export const CONNECTOR_RUNS: Readonly<Partial<Record<string, ConnectorRun>>> = ${JSON.stringify(sorted, null, 2)};
`,
);
execFileSync(
  process.execPath,
  [resolve(root, 'node_modules/prettier/bin/prettier.cjs'), '--write', target],
  { stdio: 'ignore' },
);
out(`wrote ${target}`);
out('next: pnpm build in packages/connectors, then node scripts/write-capability-table.mjs');
