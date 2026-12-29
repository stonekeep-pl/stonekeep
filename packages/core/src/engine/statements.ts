/** The statements of a row plan. Every one names its rows by their keys. */
import { anonymizeExpression, looksAnonymized } from './anonymize.js';
import type { Catalog, TableInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import type { Scope } from './graph.js';
import type { PiiColumn } from './pii.js';
import { goingRows, type Cut, type RowId, type RowPlan } from './row-plan.js';
import { chosen, expressionFor, type Choices, type Draft } from './settle.js';
import { q, qt } from './sql.js';
import type { DeleteMode, QuestionColumn, SkippedColumn, StepAction } from './types.js';

export interface PlannedStep {
  table: string;
  action: StepAction;
  columns: string[];
  reason?: string;
  rows: RowId[];
  /** Of a kept record: the rows that `sql` really writes. Missing: all of `rows`. */
  written?: RowId[];
  /** Missing when the step changes nothing: a retained record whose link has to stay. */
  sql?: string;
  params: unknown[];
  /** Columns the step changes, and in which rows. Missing for a deletion. */
  touches?: { columns: readonly string[]; rows: ReadonlySet<RowId> }[];
  /** Counts rows that are still there, or still hold the old value, after `sql`. */
  check?: { sql: string; params: unknown[] };
  /** The same for each column that is cleared, to say which one came back. */
  parts?: { column: string; check: { sql: string; params: unknown[] } }[];
}

export interface Statements {
  steps: PlannedStep[];
  skipped: SkippedColumn[];
  questions: QuestionColumn[];
  drafts: Draft[];
}

interface Change {
  column: string;
  rows: ReadonlySet<RowId>;
  value: string | number | null;
}

const changesOf = (cuts: readonly Cut[]): Change[] =>
  cuts.flatMap(({ rows, values }) =>
    [...values].map(([column, value]) => ({ column, rows, value })),
  );

/** One UPDATE for all links of one table, so that no row is touched twice. */
function updateStep(
  catalog: Catalog,
  plan: RowPlan,
  table: string,
  changes: readonly Change[],
  rows: ReadonlySet<RowId>,
  anonymize: readonly { column: string; expression: string }[],
): Pick<PlannedStep, 'sql' | 'params' | 'check' | 'touches'> {
  const { ids } = plan;
  const params: unknown[] = [];
  const sets: string[] = [];
  const touches = [
    ...changes.map((c) => ({ columns: [c.column], rows: c.rows })),
    ...(anonymize.length > 0 ? [{ columns: anonymize.map((a) => a.column), rows }] : []),
  ];
  // A link that is to be cleared as well stands in the statement once: her link goes, any other row is cleared.
  const cleared = new Map(anonymize.map((a) => [a.column, a.expression]));
  for (const column of new Set(changes.map((c) => c.column))) {
    const cases = changes
      .filter((c) => c.column === column)
      .map((c) => {
        const among = ids.among(table, c.rows, params);
        if (c.value === null) return `WHEN ${among} THEN NULL`;
        params.push(c.value);
        return `WHEN ${among} THEN $${params.length}`;
      });
    sets.push(
      `${q(column)} = CASE ${cases.join(' ')} ELSE ${cleared.get(column) ?? q(column)} END`,
    );
    cleared.delete(column);
  }
  for (const [column, expression] of cleared) sets.push(`${q(column)} = ${expression}`);
  if (sets.length === 0) return { params: [] };
  const where = ids.among(table, rows, params);
  if (!ids.lasting(table))
    return {
      sql: `UPDATE ${qt(ids.schema, table)} SET ${sets.join(', ')} WHERE ${where}`,
      params,
      touches,
    };
  const seen: unknown[] = [];
  const left = changes.map((c) => {
    const among = ids.among(table, c.rows, seen);
    if (c.value === null) return `(${among} AND ${q(c.column)} IS NOT NULL)`;
    seen.push(String(c.value));
    const sql = sqlOf(catalog);
    // Not IS DISTINCT FROM: it looks for `=` by its name alone.
    return `(${among} AND coalesce(${sql.eq(sql.text(q(c.column)), sql.param(seen.length, 'text'))}, false) IS FALSE)`;
  });
  return {
    sql: `UPDATE ${qt(ids.schema, table)} SET ${sets.join(', ')} WHERE ${where}`,
    params,
    touches,
    ...(left.length > 0
      ? {
          check: {
            sql: `SELECT count(*)::text AS n FROM ${qt(ids.schema, table)} WHERE ${left.join(' OR ')}`,
            params: seen,
          },
        }
      : {}),
  };
}

export function buildStatements(input: {
  catalog: Catalog;
  config: ConnectorConfig;
  mode: DeleteMode;
  scopes: ReadonlyMap<string, Scope>;
  plan: RowPlan;
  byTable: ReadonlyMap<string, readonly PiiColumn[]>;
  choices: Choices;
  order: readonly string[];
  subject: string;
  /** Columns a trigger fills, accepted as `table.column`: left to it, and looked into afterwards. */
  derived: ReadonlySet<string>;
}): Statements {
  const { catalog, config, mode, scopes, plan, byTable, choices, subject } = input;
  const { ids } = plan;
  const { subject: person, tables: settings } = config;
  const steps: PlannedStep[] = [];
  const skipped: SkippedColumn[] = [];
  const questions: QuestionColumn[] = [];
  const drafts: Draft[] = [];
  const info = (name: string): TableInfo =>
    catalog.tables.get(name) ?? { name, columns: [], primaryKey: [] };
  const cutsOf = (table: string): Cut[] =>
    [...plan.cuts, ...plan.loops].filter((c) => c.fk.table === table);

  // 1. Retained records: the link to the person and the listed columns, in her records only.
  for (const { table } of scopes.values()) {
    const retain = settings[table]?.retain;
    if (!retain) continue;
    const own = plan.own.get(table) ?? new Set<RowId>();
    const changes = changesOf(cutsOf(table)).map((c) => ({
      ...c,
      rows: new Set([...c.rows].filter((r) => own.has(r))),
    }));
    const anonymize = retain.anonymize.flatMap((name) => {
      const column = info(table).columns.find((c) => c.name === name);
      const rule = byTable.get(table)?.find((p) => p.column === name)?.rule ?? 'config';
      const expression = column ? anonymizeExpression(column, rule, catalog) : undefined;
      if (expression !== undefined) return [{ column: name, expression }];
      skipped.push({
        table,
        column: name,
        reason: `type ${column?.udtName ?? 'unknown'} cannot be anonymized`,
      });
      return [];
    });
    const links = catalog.foreignKeys
      .filter(
        (fk) => fk.table === table && scopes.has(fk.refTable) && !settings[fk.refTable]?.retain,
      )
      .flatMap((fk) => fk.columns);
    const cut = new Set(changes.filter((c) => c.rows.size > 0).map((c) => c.column));
    // Seven receipts of a card that stays were once written "as they were", and counted as changed.
    const written = anonymize.length > 0 ? own : new Set(changes.flatMap((c) => [...c.rows]));
    steps.push({
      table,
      action: 'retain',
      columns: [
        ...new Set([
          ...links.filter((c) => own.size === 0 || cut.has(c)),
          ...anonymize.map((a) => a.column),
        ]),
      ],
      reason: retain.reason,
      rows: [...own],
      written: [...written],
      ...updateStep(
        catalog,
        plan,
        table,
        changes.filter((c) => c.rows.size > 0),
        written,
        anonymize,
      ),
    });
  }

  // 2. Links from rows that stay to rows that go, whoever the rows belong to.
  const later = new Map<string, PlannedStep>();
  const place = new Map(input.order.map((t, i) => [t, i]));
  /**
   * Her order stays, because a record needs it, but its items go. They are hers only through the order, so
   * the order may lose its link to her only after them.
   */
  const waits = (table: string, rows: ReadonlySet<RowId>): boolean => {
    const here = place.get(table) ?? -1;
    return (
      [...rows].some((r) => plan.own.get(table)?.has(r) === true) &&
      cutsOf(table).every((c) => (place.get(c.fk.refTable) ?? -1) > here) &&
      // Not only its own parts: what goes may hang on it through rows that stay.
      input.order.slice(0, Math.max(0, here)).some((t) => goingRows(plan, t).length > 0)
    );
  };
  if (mode === 'delete')
    for (const table of new Set([...plan.cuts, ...plan.loops].map((c) => c.fk.table))) {
      const own = settings[table]?.retain
        ? (plan.own.get(table) ?? new Set<RowId>())
        : new Set<RowId>();
      const changes = changesOf(cutsOf(table))
        .map((c) => ({ ...c, rows: new Set([...c.rows].filter((r) => !own.has(r))) }))
        .filter((c) => c.rows.size > 0);
      const rows = new Set(changes.flatMap((c) => [...c.rows]));
      if (rows.size === 0) continue;
      const step: PlannedStep = {
        table,
        action: 'detach',
        columns: [...new Set(changes.map((c) => c.column))],
        rows: [...rows],
        ...updateStep(catalog, plan, table, changes, rows, []),
      };
      if (waits(table, rows)) later.set(table, step);
      else steps.push(step);
    }

  if (mode === 'delete') {
    // 3. Children first, the person last.
    for (const table of input.order) {
      const cut = later.get(table);
      if (cut) steps.push(cut);
      const rows = goingRows(plan, table);
      const params: unknown[] = [subject];
      const among = ids.among(table, rows, params);
      const check: unknown[] = [];
      steps.push({
        table,
        action: 'delete',
        columns: [],
        rows,
        // Asked again: a row that changed hands since it was read is not hers any more.
        sql: `DELETE FROM ${qt(ids.schema, table)} WHERE ${among} AND (${scopes.get(table)?.predicate ?? 'false'})`,
        params,
        check: {
          sql: `SELECT count(*)::text AS n FROM ${qt(ids.schema, table)} WHERE ${ids.among(table, rows, check)}`,
          params: check,
        },
      });
    }
    return { steps, skipped, questions, drafts };
  }

  // 3'. Personal columns of her rows, in place. Keys stay, so that relations keep working.
  for (const scope of [...scopes.values()].sort((a, b) => b.depth - a.depth)) {
    const table = info(scope.table);
    if (settings[table.name]?.retain) continue;
    const rows = goingRows(plan, table.name);
    const changes: string[] = [];
    const checks: string[] = [];
    const columns: string[] = [];
    const draft: Draft['columns'][number][] = [];
    const kept = new Set(settings[table.name]?.keep.map((k) => k.column));
    for (const p of byTable.get(table.name) ?? []) {
      const column = table.columns.find((c) => c.name === p.column);
      if (!column || input.derived.has(`${table.name}.${column.name}`)) continue;
      const unsure = p.question !== undefined;
      // A person decided about what nobody was sure of. `staying` names it.
      if (unsure && kept.has(column.name)) continue;
      if (unsure && table.name === person.table && column.name === person.key) continue;
      const isFkChild = catalog.foreignKeys.some(
        (fk) => fk.table === table.name && fk.columns.includes(column.name),
      );
      const referencedBy = catalog.foreignKeys.filter(
        (fk) => fk.refTable === table.name && fk.refColumns.includes(column.name),
      );
      const reason = table.primaryKey.includes(column.name)
        ? 'primary key column'
        : isFkChild
          ? 'foreign key column (updated via its parent)'
          : catalog.outside?.some(
                (fk) => fk.table === table.name && fk.columns.includes(column.name),
              ) === true
            ? 'foreign key column into another schema'
            : referencedBy.some((fk) => fk.onUpdate !== 'c')
              ? 'referenced by a foreign key without ON UPDATE CASCADE'
              : column.generated
                ? 'generated column'
                : kept.has(column.name)
                  ? 'personal data that the config keeps'
                  : undefined;
      if (reason !== undefined) {
        skipped.push({ table: table.name, column: column.name, reason });
        continue;
      }
      const choice = choices.get(`${table.name}.${column.name}`);
      const expression = expressionFor(catalog, column, p.rule, choice);
      if (expression === undefined) {
        skipped.push({
          table: table.name,
          column: column.name,
          reason:
            choice?.use === 'nothing' ? choice.why : `type ${column.udtName} cannot be anonymized`,
        });
        continue;
      }
      changes.push(`${q(column.name)} = ${expression}`);
      columns.push(column.name);
      checks.push(looksAnonymized(chosen(column, choice), q(column.name), catalog));
      draft.push({ column, rule: p.rule, question: unsure });
      if (p.question !== undefined)
        questions.push({ table: table.name, column: column.name, why: p.question });
    }
    const params: unknown[] = [];
    const among = ids.among(table.name, rows, params);
    drafts.push({ table: table.name, predicate: among, params, columns: draft });
    if (changes.length === 0) continue;
    const at = qt(ids.schema, table.name);
    // Without a primary key a changed row has another place, so it is looked for through the person.
    const again = ids.lasting(table.name)
      ? { where: among, params }
      : (plan.stay.get(table.name)?.size ?? 0) === 0
        ? { where: scope.predicate, params: [subject] }
        : undefined;
    steps.push({
      table: table.name,
      action: 'anonymize',
      columns,
      rows,
      sql: `UPDATE ${at} SET ${changes.join(', ')} WHERE ${among}`,
      params,
      touches: [{ columns, rows: new Set(rows) }],
      ...(again
        ? {
            check: {
              sql: `SELECT count(*)::text AS n FROM ${at} WHERE (${again.where}) AND NOT (${checks.join(' AND ')})`,
              params: again.params,
            },
            parts: columns.map((column, i) => ({
              column,
              check: {
                sql: `SELECT count(*)::text AS n FROM ${at} WHERE (${again.where}) AND NOT (${checks[i] ?? 'true'})`,
                params: again.params,
              },
            })),
          }
        : {}),
    });
  }
  // A column changes with its parent only when this plan really rewrites the parent column. A key into
  // a dictionary table cascades too, but nobody touches the dictionary.
  const rewritten = new Set(steps.flatMap((s) => s.columns.map((c) => `${s.table}.${c}`)));
  for (const s of skipped) {
    const viaParent = catalog.foreignKeys.some((fk) => {
      const parentColumn = fk.refColumns[fk.columns.indexOf(s.column)] ?? '';
      return (
        fk.table === s.table &&
        fk.onUpdate === 'c' &&
        rewritten.has(`${fk.refTable}.${parentColumn}`)
      );
    });
    if (viaParent) s.updatedByParent = true;
  }
  return { steps, skipped, questions, drafts };
}
