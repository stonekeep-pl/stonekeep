#!/usr/bin/env node
// Checks the assumptions of one connector against a TEST account of its provider.
//   pnpm --filter @stonekeep/connectors build
//   node packages/connectors/scripts/contract-check.mjs <provider> [--out <file>]
//   node packages/connectors/scripts/contract-check.mjs --list
// Keys come from environment variables only (STONEKEEP_CONTRACT_*), never from arguments or files.
// Exit code: 0 seen and nothing differs, 1 something differs or a test record was left,
// 2 nothing was checked (no keys, or not a test address). 2 is not a pass.
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const out = (m) => process.stdout.write(`${m}\n`);
const err = (m) => process.stderr.write(`${m}\n`);
const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/contract-check.js');
if (!existsSync(dist)) {
  err(`Brak ${dist}. Najpierw: pnpm --filter @stonekeep/connectors build`);
  process.exit(2);
}
const { CONTRACT_CHECKS, runContractCheck, contractExitCode, contractSummaryPl } = await import(
  pathToFileURL(dist).href
);

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--list') || args.includes('--help')) {
  out('Użycie: contract-check.mjs <dostawca> [--out <plik>]');
  out('Klucze tylko ze zmiennych środowiskowych. Tylko konta testowe.');
  for (const c of CONTRACT_CHECKS) {
    out(`\n${c.provider}\n  zmienne: ${c.env.join(', ')}\n  konto: ${c.accountPl}`);
    for (const o of c.optional ?? []) out(`  dodatkowo ${o.env}: ${o.pl}`);
  }
  process.exit(2);
}
const provider = args[0];
const at = args.indexOf('--out');
const file = resolve(
  at >= 0 && args[at + 1] ? args[at + 1] : `stonekeep-contract-${provider}.json`,
);
if (!CONTRACT_CHECKS.some((c) => c.provider === provider)) {
  err(`Nieznany dostawca „${provider}”. Lista: contract-check.mjs --list`);
  process.exit(2);
}
const result = await runContractCheck(provider, process.env);
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
out(contractSummaryPl(result));
out(`Wynik zapisano w ${file}`);
process.exit(contractExitCode(result));
