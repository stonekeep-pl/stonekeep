// Measures `stonekeep flows` on the labelled projects. See README.md for the rules of counting.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const here = fileURLToPath(new URL('.', import.meta.url));
const { values } = parseArgs({
  options: {
    set: { type: 'string', multiple: true },
    json: { type: 'string' },
    errors: { type: 'boolean', default: false },
    core: { type: 'string', default: join(here, '../../dist/index.js') },
  },
});
const core = await import(pathToFileURL(values.core).href);

const CATEGORIES =
  'contact|identity|location|government_id|financial|online_identifier|demographic|health|special_category|credential';
const LABEL = new RegExp(
  String.raw`^(${CATEGORIES})\s*->\s*(log|ai|analytics|http|storage|export)\s*(?:\[([a-z, ]+)\])?$`,
);
const LANGUAGE = {
  ts: 'ts',
  tsx: 'ts',
  mts: 'ts',
  cts: 'ts',
  js: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  php: 'php',
  py: 'py',
};

function* sources(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* sources(path);
    else if (LANGUAGE[e.name.split('.').pop()] && statSync(path).size > 0) yield path;
  }
}

/** Labels of a project: `file:line` -> what is expected there. */
function labelsOf(root) {
  const out = new Map();
  for (const path of sources(root)) {
    const file = relative(root, path).replaceAll('\\', '/');
    readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .forEach((text, i) => {
        const m = /EXPECT(-NONE|-REVIEW|-GAP)?\b:?\s*(.*?)\s*(?:\*\/|\?>|-->)?\s*$/.exec(text);
        if (!m) return;
        const label = {
          file,
          line: i + 1,
          kind: (m[1] ?? '').slice(1).toLowerCase() || 'path',
          paths: [],
        };
        if (label.kind === 'path')
          for (const part of m[2].split(';')) {
            const p = LABEL.exec(part.trim());
            if (!p) throw new Error(`Cannot read the label in ${file}:${i + 1}`);
            const tf = (p[3] ?? '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
              .sort();
            label.paths.push({ category: p[1], sink: p[2], tf: tf.join() });
          }
        if (label.kind === 'review') label.sink = m[2].trim();
        out.set(`${file}:${i + 1}`, label);
      });
  }
  return out;
}

async function measure(root) {
  const config = core.loadConfig(root);
  const { fields } = core.scan(config);
  return core.analysePaths({
    root: config.root,
    config: config.flows ?? {},
    map: { version: 1, fields },
    ruleSet: config.ruleSet,
    overrides: config.overrides,
    exclude: config.exclude,
  });
}

const blank = () => ({
  positives: 0,
  negatives: 0,
  gapLabels: 0,
  reviewLabels: 0,
  tp: 0,
  fp: 0,
  fn: 0,
  manual: 0,
  fnInGap: 0,
  trueNegatives: 0,
  gapsFound: 0,
  /** Listed up to 3 lines above the label: `const v = o[key]; log(v); // EXPECT-GAP`. */
  gapsNear: 0,
  /** Questions for a person on lines where nothing personal arrives. */
  askedOnNegative: 0,
  reviewsFound: 0,
  findings: 0,
  needsReview: 0,
});
const result = {
  synthetic: true,
  note: 'Synthetic code, labels need an external review',
  sets: {},
};

for (const set of values.set ??
  readdirSync(here)
    .filter((d) => /^(?:py-)?(dev|control-\d+)$/.test(d))
    .sort()) {
  const root = join(here, set);
  const totals = { ts: blank(), js: blank(), php: blank(), py: blank() };
  const errors = [];
  for (const project of readdirSync(root)
    .filter((d) => statSync(join(root, d)).isDirectory())
    .sort()) {
    const dir = join(root, project);
    if (!existsSync(join(dir, 'stonekeep.config.json'))) throw new Error(`${project}: no config`);
    const labels = labelsOf(dir);
    const report = await measure(dir);
    /** What was found, by place. */
    const found = new Map();
    for (const f of report.findings)
      for (const at of [f.sink.location, ...f.alsoAt]) {
        const key = `${at.file}:${at.line}`;
        const tf = [...new Set(f.transformations.map((t) => t.kind))].sort().join();
        const item = {
          category: f.source.category,
          sink: f.sink.kind,
          tf,
          review: f.certainty === 'needs_review',
          field: `${f.source.entity}.${f.source.field}`,
        };
        found.set(key, [...(found.get(key) ?? []), item]);
        const t = totals[LANGUAGE[at.file.split('.').pop()]];
        t.findings++;
        if (item.review) t.needsReview++;
      }
    const gapAt = new Set(
      report.coverage.gaps.flatMap((g) => g.at.map((a) => `${a.file}:${a.line}`)),
    );
    const gapFiles = new Set([
      ...report.coverage.gaps.flatMap((g) => g.at.map((a) => a.file)),
      ...report.coverage.unread.map((u) => u.file),
    ]);
    const note = (kind, key, text) => errors.push({ kind, project, at: key, text });
    for (const [key, label] of labels) {
      const t = totals[LANGUAGE[label.file.split('.').pop()]];
      const here = found.get(key) ?? [];
      if (label.kind === 'none') {
        t.negatives++;
        if (here.length === 0) t.trueNegatives++;
        if (here.some((f) => f.review)) t.askedOnNegative++;
        continue;
      }
      if (label.kind === 'gap') {
        t.gapLabels++;
        if ([1, 2, 3].some((n) => gapAt.has(`${label.file}:${label.line - n}`)) || gapAt.has(key))
          t.gapsNear++;
        if (gapAt.has(key)) t.gapsFound++;
        else note('GAP', key, 'not listed in the coverage');
        continue;
      }
      if (label.kind === 'review') {
        t.reviewLabels++;
        if (here.some((f) => f.review && f.sink === label.sink)) t.reviewsFound++;
        else note('REVIEW', key, `no question, found ${here.length}`);
        continue;
      }
      for (const p of label.paths) {
        t.positives++;
        const same = here.filter((f) => f.category === p.category && f.sink === p.sink);
        if (same.some((f) => !f.review && f.tf === p.tf)) t.tp++;
        else {
          t.fn++;
          const asked = here.some((f) => f.review && f.sink === p.sink);
          if (asked) t.manual++;
          if (gapFiles.has(label.file)) t.fnInGap++;
          note(
            'FN',
            key,
            `${p.category} -> ${p.sink} [${p.tf}]${asked ? ' (a question is asked)' : ''}${same.length ? ` found with [${same.map((f) => f.tf)}]` : ''}`,
          );
        }
      }
    }
    for (const [key, items] of found) {
      const label = labels.get(key);
      const t = totals[LANGUAGE[key.replace(/:\d+$/, '').split('.').pop()]];
      const seen = new Set();
      for (const f of items) {
        // one answer per category, sink and transformation, as in the labels
        const id = [f.category, f.sink, f.tf, f.review].join('|');
        if (f.review || seen.has(id)) continue;
        seen.add(id);
        const expected =
          label?.kind === 'path' &&
          label.paths.some((p) => p.category === f.category && p.sink === f.sink && p.tf === f.tf);
        if (expected || label?.kind === 'review') continue;
        t.fp++;
        note(
          'FP',
          key,
          `${f.field} ${f.category} -> ${f.sink} [${f.tf}]${label ? '' : ' (no label)'}`,
        );
      }
    }
  }
  const all = blank();
  for (const t of Object.values(totals)) for (const k of Object.keys(all)) all[k] += t[k];
  const rate = (a, b) => (b === 0 ? null : Math.round((a / b) * 10000) / 10000);
  const sum = (t) => ({
    ...t,
    precision: rate(t.tp, t.tp + t.fp),
    recall: rate(t.tp, t.tp + t.fn),
    reviewShare: rate(t.needsReview, t.findings),
  });
  result.sets[set] = {
    ts: sum(totals.ts),
    js: sum(totals.js),
    php: sum(totals.php),
    // a set without Python keeps the rows it always had
    ...(totals.py.positives + totals.py.negatives + totals.py.findings > 0 && {
      py: sum(totals.py),
    }),
    all: sum(all),
  };
  console.log(`\n${set}`);
  console.table(
    Object.fromEntries(
      Object.entries(result.sets[set]).map(([k, t]) => [
        k,
        {
          pos: t.positives,
          neg: t.negatives,
          TP: t.tp,
          FP: t.fp,
          FN: t.fn,
          precision: t.precision,
          recall: t.recall,
          gaps: `${t.gapsFound}/${t.gapLabels}`,
          'gaps near': `${t.gapsNear}/${t.gapLabels}`,
          review: `${t.reviewsFound}/${t.reviewLabels}`,
          'FN in gaps': t.fnInGap,
          'asked on NONE': t.askedOnNegative,
          'asked instead': t.manual,
          'review share': t.reviewShare,
        },
      ]),
    ),
  );
  if (values.errors)
    for (const e of errors) console.log(`${e.kind.padEnd(6)} ${e.project}/${e.at}  ${e.text}`);
}
if (values.json) writeFileSync(values.json, `${JSON.stringify(result, null, 2)}\n`);
