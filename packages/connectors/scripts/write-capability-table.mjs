#!/usr/bin/env node
// Writes the generated capability table into docs/integracje.md and, when it has the markers,
// packages/site/index.html. Reads the built package: run the connectors build first.
// `--check` writes nothing and exits 1 when a file differs from what would be generated.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const err = (m) => process.stderr.write(`${m}\n`);
const out = (m) => process.stdout.write(`${m}\n`);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const dist = resolve(here, '../dist');
const check = process.argv.includes('--check');

for (const f of ['index.js', 'capability-table.js']) {
  if (!existsSync(resolve(dist, f))) {
    err(
      `Missing ${resolve(dist, f)}. Build the connectors package first (pnpm --filter @stonekeep/connectors build).`,
    );
    process.exit(2);
  }
}
const { createDefaultRegistry } = await import(pathToFileURL(resolve(dist, 'index.js')).href);
const {
  renderCapabilityMarkdown,
  renderCapabilityHtml,
  renderCapabilitySummaryMarkdown,
  renderCapabilitySummaryHtml,
  renderStateMarkdown,
  replaceGenerated,
} = await import(pathToFileURL(resolve(dist, 'capability-table.js')).href);
const registry = createDefaultRegistry();
if (typeof registry.listCapabilities !== 'function') {
  err('registry.listCapabilities() is missing in dist: rebuild @stonekeep/connectors.');
  process.exit(2);
}
const inputs = registry.listCapabilities();

// Each target lists its blocks; `required` blocks must have markers, the rest are skipped when absent.
const targets = [
  {
    file: resolve(root, 'packages/docs/integracje.md'),
    blocks: [
      { id: 'capabilities', render: renderCapabilityMarkdown, required: true },
      { id: 'capabilities-summary', render: renderCapabilitySummaryMarkdown, required: false },
      { id: 'integration-state', render: renderStateMarkdown, required: false },
    ],
  },
  {
    file: resolve(root, 'packages/site/index.html'),
    blocks: [
      { id: 'capabilities', render: renderCapabilityHtml, required: false },
      { id: 'capabilities-summary', render: renderCapabilitySummaryHtml, required: false },
    ],
  },
];

let drift = false;
for (const { file, blocks } of targets) {
  if (!existsSync(file)) {
    if (blocks.some((b) => b.required)) {
      err(`Missing ${file}`);
      process.exit(2);
    }
    continue;
  }
  const before = readFileSync(file, 'utf8');
  let after = before;
  for (const { id, render, required } of blocks) {
    if (!required && !after.includes(`<!-- generated:${id}:start -->`)) {
      out(`skip ${file}: no generated:${id} markers`);
      continue;
    }
    after = replaceGenerated(after, id, render(inputs));
  }
  if (after === before) continue;
  if (check) {
    drift = true;
    err(`drift: ${file} differs from the declarations; run the write script`);
  } else {
    writeFileSync(file, after);
    out(`wrote ${file}`);
  }
}
process.exit(drift ? 1 : 0);
