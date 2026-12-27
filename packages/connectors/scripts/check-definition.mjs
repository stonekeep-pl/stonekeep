#!/usr/bin/env node
// Checks a description of a service (stonekeep.uslugi/<id>.json) without any call to the network.
// For work inside this repository; a user runs the same check as `stonekeep uslugi sprawdz <plik>`.
//   pnpm --filter @stonekeep/connectors build
//   node packages/connectors/scripts/check-definition.mjs stonekeep.uslugi/moj-crm.json
// Exit code: 0 the description passes, 1 it has errors, 2 the file could not be read.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const out = (m) => process.stdout.write(`${m}\n`);
const err = (m) => process.stderr.write(`${m}\n`);
const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/index.js');
if (!existsSync(dist)) {
  err(`Brak ${dist}. Najpierw: pnpm --filter @stonekeep/connectors build`);
  process.exit(2);
}
const files = process.argv.slice(2);
if (files.length === 0 || files.includes('--help')) {
  out('Użycie: check-definition.mjs <plik.json> [kolejny.json …]');
  out('Sprawdza opis usługi bez żadnego połączenia z siecią.');
  process.exit(files.length === 0 ? 2 : 0);
}
const { explainDefinitionPl, createDefaultRegistry } = await import(pathToFileURL(dist).href);
const builtin = new Set(
  createDefaultRegistry()
    .list()
    .map((p) => p.type),
);
let code = 0;
for (const file of files) {
  let text;
  try {
    if (statSync(file).size > 200_000) throw new Error('too big');
    text = readFileSync(file, 'utf8');
  } catch {
    err(`${file}: nie da się odczytać pliku (albo ma ponad 200 kB)`);
    code = 2;
    continue;
  }
  const verdict = explainDefinitionPl(text);
  const problems = [...verdict.problemsPl];
  if (verdict.ok) {
    const id = JSON.parse(text).id;
    if (basename(file) !== `${id}.json`)
      problems.push(`plik: nazwa pliku musi być taka jak id, czyli ${id}.json`);
    if (builtin.has(id)) problems.push('id: ta nazwa jest zajęta przez wbudowaną usługę');
  }
  if (problems.length === 0) {
    out(
      `${file}: opis jest poprawny. To definicja własna: Stonekeep niczego w niej nie usuwa i mówi, że nie jest sprawdzona.`,
    );
    for (const w of verdict.warningsPl ?? []) out(`  uwaga: ${w}`);
    continue;
  }
  if (code === 0) code = 1;
  out(`${file}: błędów: ${problems.length}`);
  for (const p of problems) out(`  - ${p}`);
  if (verdict.notePl) out(`  ${verdict.notePl}`);
}
process.exit(code);
