#!/usr/bin/env node
// Runs the synthetic Polish corpus through the built scanner and prints quality tables.
// Usage: node packages/core/eval/run.mjs [--json <file>] [--part all|tune|heldout]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorTable, score, splitOf } from './metrics.mjs';

const out = (line) => process.stdout.write(`${line}\n`);
const here = dirname(fileURLToPath(import.meta.url));
const distEntry = join(here, '..', 'dist', 'index.js');
const corpusPath = join(here, 'corpus.pl.json');
const formatsPath = join(here, 'formats.mjs');

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { json: undefined, part: 'all' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json' && argv[i + 1]) opts.json = argv[++i];
    else if (argv[i] === '--part' && ['all', 'tune', 'heldout'].includes(argv[i + 1]))
      opts.part = argv[++i];
    else fail('Usage: node packages/core/eval/run.mjs [--json <file>] [--part all|tune|heldout]');
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (!existsSync(distEntry))
  fail(
    `packages/core/dist is missing (${distEntry}). Build @stonekeep/core first: pnpm --filter @stonekeep/core build`,
  );
if (!existsSync(corpusPath)) fail(`Corpus not found: ${corpusPath}`);
if (!existsSync(formatsPath)) fail(`Formats module not found: ${formatsPath}`);

const core = await import(pathToFileURL(distEntry).href);
const { FORMATS, renderProject, expectedId, parsedIds } = await import(
  pathToFileURL(formatsPath).href
);
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
const cases = corpus.cases
  .map((c) => ({ ...c, part: splitOf(c.family) }))
  .filter((c) => opts.part === 'all' || c.part === opts.part)
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const formatName = (f) => (typeof f === 'string' ? f : (f.name ?? f.id ?? String(f)));

/**
 * Name variants of one concept can share an id in a format that folds case or diacritics. Put such
 * cases into separate projects, so that one never hides the parse loss of another.
 */
function batches(format) {
  const out = [];
  for (const c of cases) {
    const id = expectedId(c, format).toLowerCase();
    let batch = out.find((b) => !b.ids.has(id));
    if (!batch) out.push((batch = { ids: new Set(), cases: [] }));
    batch.ids.add(id);
    batch.cases.push(c);
  }
  return out.map((b) => b.cases);
}

const runFormat = (format) => batches(format).flatMap((batch) => runBatch(batch, format));

/** Render one format into a temp directory and scan it with the public API. */
function runBatch(cases, format) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-eval-'));
  try {
    for (const { file, text } of renderProject(cases, format)) {
      const target = join(dir, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text, 'utf8');
    }
    const config = core.loadConfig(dir);
    const parsed = new Set(parsedIds(core.collectSchemaFields(config).fields));
    const predicted = new Map(core.scan(config).fields.map((f) => [f.id, f.category]));
    return cases.map((c) => {
      const id = expectedId(c, format);
      return { case: c, predicted: predicted.get(id) ?? null, parsed: parsed.has(id) };
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const byFormat = {};
const all = [];
for (const format of FORMATS) {
  const results = runFormat(format);
  byFormat[formatName(format)] = results;
  all.push(...results.map((r) => ({ ...r, format: formatName(format) })));
}

const group = (keyOf) => {
  const groups = {};
  for (const r of all) (groups[keyOf(r)] ??= []).push(r);
  return Object.fromEntries(
    Object.entries(groups).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
};
const report = {
  note: 'Synthetic metrics on a synthetic corpus, not real-world accuracy.',
  part: opts.part,
  cases: cases.length,
  overall: score(all),
  byFormat: Object.fromEntries(Object.entries(byFormat).map(([k, v]) => [k, score(v)])),
  byPart: Object.fromEntries(
    Object.entries(group((r) => r.case.part)).map(([k, v]) => [k, score(v)]),
  ),
  byLanguage: Object.fromEntries(
    Object.entries(group((r) => r.case.lang ?? '?')).map(([k, v]) => [k, score(v)]),
  ),
  errors: errorTable(all).map((e) => ({ ...e, ids: e.ids.slice(0, 20) })),
};

const f3 = (x) => (x === null ? 'n/a' : x.toFixed(3));
function table(title, rows) {
  const head = ['group', 'P', 'R', 'F1', 'TP', 'FP', 'FN', 'parse loss', 'ambiguous flagged'];
  const lines = rows.map(([name, s]) => [
    name,
    f3(s.micro.precision),
    f3(s.micro.recall),
    f3(s.micro.f1),
    s.micro.tp,
    s.micro.fp,
    s.micro.fn,
    `${s.parseLoss.count}/${s.parseLoss.total}`,
    `${s.ambiguous.flagged}/${s.ambiguous.total}`,
  ]);
  const all = [head, ...lines].map((r) => r.map(String));
  const w = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  const fmt = (r) => r.map((c, i) => (i === 0 ? c.padEnd(w[i]) : c.padStart(w[i]))).join('  ');
  out(`\n${title}`);
  out(fmt(all[0]));
  for (const r of all.slice(1)) out(fmt(r));
}

out('Stonekeep detection evaluation (synthetic Polish corpus)');
out('These are synthetic metrics on a synthetic corpus, not real-world accuracy.');
out(`part: ${opts.part}, cases: ${cases.length}, formats: ${Object.keys(byFormat).join(', ')}`);
table('By format', [['all', report.overall], ...Object.entries(report.byFormat)]);
table('By part', Object.entries(report.byPart));
table('By language', Object.entries(report.byLanguage));
const catRows = Object.entries(report.overall.perCategory).map(([name, c]) => [
  name,
  { micro: c, parseLoss: { count: 0, total: 0 }, ambiguous: { flagged: 0, total: 0 } },
]);
table('By category (per-category counts; parse loss and ambiguous shown in other tables)', catRows);
out('\nErrors by class and family (top 20)');
for (const e of report.errors.slice(0, 20))
  out(`${String(e.count).padStart(4)}  ${e.errorClass}  ${e.family}`);
if (report.errors.length === 0) out('none');

if (opts.json) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
