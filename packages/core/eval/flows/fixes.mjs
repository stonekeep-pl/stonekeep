// Prepares a fix for every log and AI path of the labelled projects and checks each one: the path is
// gone, every other path is the same, the changed file can still be parsed, every piece of code that is
// gone was one value under its own label (see pieces.mjs, which does not use the analysis), and nothing
// marked as fixable is refused. Writes nothing to the projects. Ends with 1 when one of these does not hold.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { wrongPieces } from './pieces.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const { values } = parseArgs({
  options: {
    set: {
      type: 'string',
      multiple: true,
      default: ['dev', 'control-1', 'control-2', 'control-3'],
    },
    core: { type: 'string', default: join(here, '../../dist/index.js') },
  },
});
const core = await import(pathToFileURL(values.core).href);

const sum = {
  projects: 0,
  paths: 0,
  fixable: 0,
  fixed: 0,
  fixedOutsideTheCall: 0,
  refusedThoughFixable: 0,
  invalidCode: 0,
  otherPathsChanged: 0,
  moreThanTheFieldGone: 0,
};
/** Texts of all code files of a project. */
const codeOf = (root) =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(?:[cm]?[jt]sx?|php|inc|module)$/.test(f))
    .map((f) => readFileSync(join(root, f), 'utf8'));
const form = (f) => `${f.variant}|${f.alsoAt.length}`;
const rest = (report, id) =>
  report.findings
    .filter((f) => f.id !== id)
    .map(form)
    .sort()
    .join();

for (const set of values.set)
  for (const entry of readdirSync(join(here, set), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const root = join(here, set, entry.name);
    const file = join(root, 'stonekeep.config.json');
    const config = core.resolveConfig(
      root,
      existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {},
    );
    const options = {
      root,
      config: config.flows ?? {},
      map: { version: 1, fields: core.scan(config).fields },
      ruleSet: config.ruleSet,
      overrides: config.overrides,
      exclude: config.exclude,
    };
    const start = await core.analysePaths(options);
    sum.projects++;
    const ids = new Map();
    for (const f of start.findings)
      if (f.sink.kind === 'log' || f.sink.kind === 'ai')
        ids.set(f.id, (ids.get(f.id) ?? true) && f.fixable);
    for (const [id, isMarked] of ids) {
      sum.paths++;
      if (isMarked) sum.fixable++;
      const { source, sink } = start.findings.find((f) => f.id === id);
      const name = `${set}/${entry.name} ${source.entity}.${source.field} -> ${sink.recipient.name}, ${sink.location.file}:${sink.location.line}`;
      const fix = await core.prepareFix(options, id);
      if (fix.refused) {
        if (!isMarked) continue;
        sum.refusedThoughFixable++;
        console.log('REFUSED', fix.refused.why, name);
        continue;
      }
      sum.fixed++;
      if (fix.shared.length > 0) sum.fixedOutsideTheCall++;
      for (const [fileName, text] of fix.files) {
        for (const gone of wrongPieces(
          fix.before.get(fileName) ?? '',
          text,
          fileName,
          codeOf(root),
        )) {
          sum.moreThanTheFieldGone++;
          console.log('GONE', JSON.stringify(gone), name);
        }
        if (!/\.[cm]?[jt]sx?$/.test(fileName)) continue;
        const { diagnostics } = ts.transpileModule(text, { reportDiagnostics: true, fileName });
        if (diagnostics.length === 0) continue;
        sum.invalidCode++;
        console.log('INVALID', name);
      }
      const after = await core.analysePaths({ ...options, overlay: fix.files });
      if (after.findings.some((f) => f.id === id) || rest(after, id) !== rest(start, id)) {
        sum.otherPathsChanged++;
        console.log('CHANGED', name);
      }
    }
  }
console.log(JSON.stringify(sum, null, 2));
if (
  sum.refusedThoughFixable + sum.invalidCode + sum.otherPathsChanged + sum.moreThanTheFieldGone >
  0
)
  process.exitCode = 1;
