#!/usr/bin/env node
// Measures how well fields are recognised in their table: name, neighbours and comment together.
// Usage: node packages/core/eval/context/run.mjs [--part dev|control] [--errors] [--json <file>]
// `--errors` lists the misses of dev only; the control set stays closed.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { score } from '../metrics.mjs';

/** `nr text -> contact -- numer telefonu` */
const LINE = /^(\S+) (.+) -> (\S+?)(?: -- (.+))?$/;

export function readSet(part) {
  const url = new URL(`./${part}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')).tables.flatMap(({ lang, table, columns }) => [
    {
      lang,
      table,
      columns: columns.map((line) => {
        const [, field, type, label, comment] = LINE.exec(line) ?? [];
        if (field === undefined) throw new Error(`${part}/${table}: cannot read "${line}"`);
        return { field, type, expected: label === 'none' ? null : label, comment };
      }),
    },
  ]);
}

/** One table as SQL, the way a project would keep it. */
export function toSql({ table, columns }) {
  const comments = columns
    .filter((c) => c.comment !== undefined)
    .map((c) => `COMMENT ON COLUMN ${table}.${c.field} IS '${c.comment.replaceAll("'", "''")}';\n`);
  return `CREATE TABLE ${table} (\n${columns.map((c) => `  ${c.field} ${c.type}`).join(',\n')}\n);\n${comments.join('')}`;
}

/** Every table is a project of its own, scanned from files through the public API. */
export function measure(part, core) {
  return readSet(part).flatMap((t) => {
    const dir = mkdtempSync(join(tmpdir(), 'stonekeep-context-'));
    try {
      writeFileSync(join(dir, 'schema.sql'), toSql(t), 'utf8');
      const { fields, toCheck, schemaFieldCount } = core.scan(core.loadConfig(dir));
      if (schemaFieldCount !== t.columns.length) throw new Error(`${t.table}: a column was lost`);
      const found = new Map(fields.map((f) => [f.field, f.category]));
      const asked = new Set(toCheck.map((f) => f.field));
      return t.columns.map((c) => ({
        case: { id: `${t.table}.${c.field}`, lang: t.lang, expected: c.expected ?? null },
        predicted: found.get(c.field) ?? null,
        asked: asked.has(c.field),
        parsed: true,
      }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

const f3 = (x) => (x === null ? '  n/a' : x.toFixed(3));
export function summary(results) {
  const missed = results.filter(
    (r) => r.case.expected !== null && r.case.expected !== 'ambiguous' && r.predicted === null,
  );
  return {
    ...score(results),
    /** Missed fields that are at least on the list for a person. They still count as missed. */
    missedButAsked: missed.filter((r) => r.asked).length,
    missed: missed.length,
    askedInVain: results.filter((r) => r.case.expected === null && r.asked).length,
  };
}

async function main(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const core = await import(new URL('../../dist/index.js', import.meta.url).href);
  const out = (line) => process.stdout.write(`${line}\n`);
  const report = {};
  out('Synthetic tables, not real-world accuracy.');
  for (const part of value('--part') ? [value('--part')] : ['dev', 'control']) {
    const all = measure(part, core);
    report[part] = { all: summary(all) };
    for (const lang of ['pl', 'en'])
      report[part][lang] = summary(all.filter((r) => r.case.lang === lang));
    for (const [group, s] of Object.entries(report[part])) {
      out(
        `\n${part} / ${group}: P ${f3(s.micro.precision)}  R ${f3(s.micro.recall)}  F1 ${f3(s.micro.f1)}  ` +
          `TP ${s.micro.tp} FP ${s.micro.fp} FN ${s.micro.fn}  false alarms ${s.falseAlarms}/${s.negatives}\n` +
          `  missed ${s.missed}, of them on the list to look at ${s.missedButAsked}; asked in vain ${s.askedInVain}; ` +
          `ambiguous ${s.ambiguous.total}, reported ${s.ambiguous.flagged}`,
      );
      for (const [name, c] of Object.entries(s.perCategory))
        out(
          `    ${name.padEnd(18)} P ${f3(c.precision)}  R ${f3(c.recall)}  TP ${c.tp} FP ${c.fp} FN ${c.fn}`,
        );
    }
    if (argv.includes('--errors') && part === 'dev')
      for (const r of all)
        if (r.case.expected !== 'ambiguous' && r.predicted !== r.case.expected)
          out(`  ${r.case.id}: ${r.case.expected} <- ${r.predicted}${r.asked ? ' (asked)' : ''}`);
  }
  if (value('--json')) writeFileSync(value('--json'), `${JSON.stringify(report, null, 2)}\n`);
}
if (process.argv[1]?.endsWith('run.mjs') && import.meta.filename === process.argv[1])
  await main(process.argv.slice(2));
