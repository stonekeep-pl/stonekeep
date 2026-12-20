#!/usr/bin/env node
// Measures how well fields are recognised in their table: name, neighbours and comment together.
// Usage: node packages/core/eval/context/run.mjs [--part <name>] [--errors] [--json <file>]
// Parts: dev, dev-2-open, dev-2-held, dev-3-open, dev-3-held, dev-4-open, control. `--errors` lists the misses of dev
// and of the open parts only.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { score } from '../metrics.mjs';

/** `nr text -> contact -- numer telefonu` */
const LINE = /^(\S+) (.+) -> (\S+?)(?: -- (.+))?$/;

const PARTS = [
  'dev',
  'dev-2-open',
  'dev-2-held',
  'dev-3-open',
  'dev-3-held',
  'dev-4-open',
  'control',
];
const OPEN = ['dev', 'dev-2-open', 'dev-3-open', 'dev-4-open'];
/** The other half of the file is not here: nobody who changes the rules can read it by accident. */
const ALONE = ['dev-4-open'];
/** A third of the set, fixed before anybody who changes the rules had read the set. */
const isHeld = (file, table) =>
  parseInt(createHash('sha256').update(`${file}:${table}`).digest('hex').slice(0, 8), 16) % 3 === 0;

export function readSet(part) {
  const [, file, half] = ALONE.includes(part)
    ? [part, part]
    : /^(.+?)(?:-(open|held))?$/.exec(part);
  const url = new URL(`./${file}.json`, import.meta.url);
  const { tables } = JSON.parse(readFileSync(url, 'utf8'));
  const wanted = tables.filter(
    (t) => half === undefined || isHeld(file, t.table) === (half === 'held'),
  );
  return wanted.flatMap(({ lang, table, columns }) => [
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
      const { fields, toCheck, identities, notAssessed, passedOver } = core.scan(
        core.loadConfig(dir),
      );
      const record = new Set(passedOver.filter((p) => p.as === 'record').flatMap((p) => p.columns));
      const open = new Set(notAssessed.flatMap((x) => x.columns));
      const read = new Set(identities.map((f) => f.field));
      const found = new Map(fields.map((f) => [f.field, f.category]));
      const asked = new Set(toCheck.map((f) => f.field));
      return t.columns.map((c) => ({
        case: { id: `${t.table}.${c.field}`, lang: t.lang, expected: c.expected ?? null },
        predicted: found.get(c.field) ?? null,
        asked: asked.has(c.field),
        table: t.table,
        /** In a table that waits for one decision as a whole. */
        unassessed: open.has(c.field),
        /** Stated once as a part of the person's record, without a question of its own. */
        stated: record.has(c.field),
        // a column the parser drops counts as missed here, whoever is to blame
        parsed: true,
        lost: !read.has(c.field),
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
  const clear = results.filter((r) => r.case.expected !== 'ambiguous');
  const personal = clear.filter((r) => r.case.expected !== null);
  const found = clear.filter((r) => r.predicted !== null);
  const part = (n, all) => (all === 0 ? null : n / all);
  const right = personal.filter((r) => r.predicted !== null).length;
  return {
    ...score(results),
    /** Personal at all, whatever the category. */
    anyPrecision: part(right, found.length),
    anyRecall: part(right, personal.length),
    /** Personal columns that reach a person: found, or on the list to look at. */
    reached: part(personal.filter((r) => r.predicted !== null || r.asked).length, personal.length),
    /** Personal columns that are only stated with the record: named, and not asked about. */
    stated: part(personal.filter((r) => r.stated).length, personal.length),
    /** Personal columns nobody hears about, not even through their table. */
    silent: part(
      personal.filter((r) => r.predicted === null && !r.asked && !r.unassessed && !r.stated).length,
      personal.length,
    ),
    tables: new Set(results.map((r) => r.table)).size,
    /** The work: one decision settles the questions of a table, or the table as a whole. */
    decisions: new Set(results.filter((r) => r.asked || r.unassessed).map((r) => r.table)).size,
    /** Of these, tables without any personal column. */
    decisionsInVain: [
      ...new Set(results.filter((r) => r.asked || r.unassessed).map((r) => r.table)),
    ].filter((table) => !results.some((r) => r.table === table && r.case.expected !== null)).length,
    /** Questions about columns that are not personal, for every 100 columns. */
    vainPer100: part(
      100 * clear.filter((r) => r.case.expected === null && r.asked).length,
      results.length,
    ),
    /** All questions, for every 100 columns; undecidable columns are rightly asked about. */
    askedPer100: part(100 * results.filter((r) => r.asked).length, results.length),
    /** Missed fields that are at least on the list for a person. They still count as missed. */
    missedButAsked: missed.filter((r) => r.asked).length,
    missed: missed.length,
    lost: results.filter((r) => r.lost).length,
    askedInVain: results.filter((r) => r.case.expected === null && r.asked).length,
  };
}

async function main(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const core = await import(new URL('../../dist/index.js', import.meta.url).href);
  const out = (line) => process.stdout.write(`${line}\n`);
  const report = {};
  out('Synthetic tables, not real-world accuracy.');
  for (const part of value('--part') ? [value('--part')] : PARTS) {
    const all = measure(part, core);
    report[part] = { all: summary(all) };
    for (const lang of ['pl', 'en'])
      report[part][lang] = summary(all.filter((r) => r.case.lang === lang));
    for (const [group, s] of Object.entries(report[part])) {
      out(
        `\n${part} / ${group}: P ${f3(s.micro.precision)}  R ${f3(s.micro.recall)}  F1 ${f3(s.micro.f1)}  ` +
          `TP ${s.micro.tp} FP ${s.micro.fp} FN ${s.micro.fn}  false alarms ${s.falseAlarms}/${s.negatives}\n` +
          `  personal at all: P ${f3(s.anyPrecision)}  R ${f3(s.anyRecall)}  found or asked ${f3(s.reached)};  ` +
          `silent ${f3(s.silent)}\n` +
          `  decisions: ${s.decisions} for ${s.tables} tables, ${s.decisionsInVain} of them about tables without personal data; ` +
          `for 100 columns: asked ${s.askedPer100.toFixed(1)}, in vain ${s.vainPer100.toFixed(1)}\n` +
          `  missed ${s.missed} (${s.lost} columns lost by the parser), of them on the list to look at ${s.missedButAsked}; asked in vain ${s.askedInVain}; ` +
          `ambiguous ${s.ambiguous.total}, reported ${s.ambiguous.flagged}`,
      );
      for (const [name, c] of Object.entries(s.perCategory))
        out(
          `    ${name.padEnd(18)} P ${f3(c.precision)}  R ${f3(c.recall)}  TP ${c.tp} FP ${c.fp} FN ${c.fn}`,
        );
    }
    if (argv.includes('--errors') && OPEN.includes(part))
      for (const r of all)
        if (r.case.expected !== 'ambiguous' && r.predicted !== r.case.expected)
          out(`  ${r.case.id}: ${r.case.expected} <- ${r.predicted}${r.asked ? ' (asked)' : ''}`);
  }
  if (value('--json')) writeFileSync(value('--json'), `${JSON.stringify(report, null, 2)}\n`);
}
if (process.argv[1]?.endsWith('run.mjs') && import.meta.filename === process.argv[1])
  await main(process.argv.slice(2));
