import { anonymizeExpression } from '../engine/anonymize.js';
import type { ForeignKeyInfo, TableInfo } from '../engine/catalog.js';
import { buildScopes } from '../engine/graph.js';
import { checkEngineSupport, type DocumentRequirement } from './engine-support.js';
import type { RetentionPlanInput } from './plan.js';
import type {
  PlanSupportProblem,
  RecordGroup,
  RetentionDecision,
  RetentionEngineProblem,
  RetentionEngineSupport,
  RetentionFacts,
  RetentionPolicy,
} from './types.js';

/**
 * Compares the plan with what `stonekeep delete` would really do with this config. The engine works
 * on the whole person and on whole tables, the plan on records and columns: any difference forbids
 * execution. Reads only the catalog and the config.
 */

type NonEmpty<T> = readonly [T, ...T[]];
export const nonEmpty = <T>(list: readonly T[]): NonEmpty<T> | undefined =>
  list.length > 0 ? (list as unknown as NonEmpty<T>) : undefined;

/** Keeps the first of equal entries, compared by content. */
export function unique<T>(list: readonly T[]): T[] {
  return [...new Map(list.map((v) => [JSON.stringify(v), v] as const)).values()];
}

export const groupsOf = (facts: RetentionFacts): readonly RecordGroup[] =>
  facts.groups ?? [facts.group];

/** Columns the policy does not declare as needing no rule. A key counts: it can be an e-mail. */
export function unexplainedColumns(info: TableInfo, policy: RetentionPolicy): string[] {
  const declared = new Set([
    ...(policy.noRuleNeeded ?? []).filter((n) => n.table === info.name).flatMap((n) => n.columns),
  ]);
  return info.columns.map((c) => c.name).filter((c) => !declared.has(c));
}

export const tableOf = (d: RetentionDecision): string => d.columns[0].split('.')[0] ?? '';

/** What one run of `stonekeep delete` does to the tables, including what the database does itself. */
export interface EngineEffect {
  /** Tables the engine itself reaches from the person. */
  reach: ReadonlySet<string>;
  /** Tables that lose rows: deleted by the engine or by ON DELETE CASCADE. */
  deleted: ReadonlySet<string>;
  /** Foreign keys of surviving rows that get another value. */
  overwritten: ReadonlyMap<string, ReadonlySet<string>>;
  affected: ReadonlySet<string>;
}

/** `undefined` when the config is not given, so nothing can be said. */
export function engineEffect(database: RetentionPlanInput['database']): EngineEffect | undefined {
  if (!database?.config) return undefined;
  const { catalog, config } = database;
  const reach = new Set(buildScopes(catalog, config, { stopAtRetained: true }).keys());
  const retained = (t: string): boolean => config.tables[t]?.retain !== undefined;
  const active = new Set([...reach].filter((t) => !retained(t)));
  // The engine cuts these links before it deletes the parent, so a cascade finds nothing there.
  const cutFirst = (fk: ForeignKeyInfo): boolean =>
    retained(fk.table) && reach.has(fk.table) && active.has(fk.refTable);

  const deleted = new Set(active);
  for (let grew = true; grew;) {
    grew = false;
    for (const fk of catalog.foreignKeys) {
      if (fk.onDelete !== 'c' || !deleted.has(fk.refTable)) continue;
      if (deleted.has(fk.table) || cutFirst(fk)) continue;
      deleted.add(fk.table);
      grew = true;
    }
  }
  const overwritten = new Map<string, Set<string>>();
  for (const fk of catalog.foreignKeys) {
    if (deleted.has(fk.table) || !deleted.has(fk.refTable)) continue;
    if (!cutFirst(fk) && fk.onDelete !== 'n' && fk.onDelete !== 'd') continue;
    const columns = overwritten.get(fk.table) ?? new Set<string>();
    for (const c of fk.columns) columns.add(c);
    overwritten.set(fk.table, columns);
  }
  return {
    reach,
    deleted,
    overwritten,
    affected: new Set([...reach, ...deleted, ...overwritten.keys()]),
  };
}

/**
 * Tables where the facts are not proven to describe every row the run would change. The engine takes
 * all rows of the person, so one row missing in the facts would be lost without a decision. Tables
 * whose columns the owner declared as needing no rule are left out.
 */
export function incompleteTables(input: RetentionPlanInput, effect: EngineEffect): string[] {
  const out: string[] = [];
  for (const table of effect.affected) {
    const info = input.database?.catalog.tables.get(table);
    const described = input.facts.filter((f) => f.table === table).length;
    if (described === 0 && info && unexplainedColumns(info, input.policy).length === 0) continue;
    const counted = input.rowCounts?.[table];
    if (counted === described) continue;
    out.push(
      counted === undefined
        ? `${table}: nie podano liczby wierszy osoby (rowCounts), fakty opisują ${described}`
        : `${table}: w bazie wierszy osoby: ${counted}, w faktach: ${described}`,
    );
  }
  return out;
}

const namesOf = (d: RetentionDecision): string[] => d.columns.map((c) => c.split('.')[1] ?? '');

export function planEngineSupport(
  decisions: readonly RetentionDecision[],
  input: RetentionPlanInput,
): RetentionEngineSupport {
  if (!decisions.some((d) => d.outcome === 'may_erase')) return { state: 'not_needed' };
  const { database, policy } = input;
  const effect = engineEffect(database);
  if (!database?.config || !effect) return { state: 'not_checked' };
  const { catalog, config } = database;

  const byTable = new Map<string, RetentionDecision[]>();
  for (const d of decisions) byTable.set(tableOf(d), [...(byTable.get(tableOf(d)) ?? []), d]);

  const documents: DocumentRequirement[] = [];
  for (const [table, list] of byTable) {
    const kept = list.filter((d) => d.outcome !== 'may_erase');
    if (kept.length === 0) continue;
    const ruleIds = new Set(
      kept.flatMap((d) => d.bases.filter((b) => b.state !== 'not_applicable').map((b) => b.ruleId)),
    );
    const rules = policy.rules.filter((r) => ruleIds.has(r.id));
    const links = new Set(rules.flatMap((r) => r.requiredLinks ?? []));
    documents.push({
      table,
      mandatoryColumns: unique(kept.flatMap(namesOf)),
      linkedTables: unique(
        catalog.foreignKeys
          .filter((fk) => fk.table === table && fk.columns.some((c) => links.has(`${table}.${c}`)))
          .map((fk) => fk.refTable),
      ),
      // Rows that hang below a kept document (its lines) go or stay with it.
      dependentTables: unique(
        catalog.foreignKeys
          .filter((fk) => fk.refTable === table && !byTable.has(fk.table))
          .map((fk) => fk.table)
          .filter((child) => input.rowCounts?.[child] !== 0),
      ),
      dataHeldIn: rules.flatMap((r) =>
        (r.dataHeldIn ?? []).map((h) => ({ table: h.table, columns: [...h.columns] })),
      ),
    });
  }
  const problems: RetentionEngineProblem[] = [
    ...checkEngineSupport(catalog, config, { documents }).problems,
  ];
  const reportedTables = new Set(problems.map((p) => p.table));
  const reportedColumns = new Set(problems.map((p) => `${p.table}.${p.column ?? ''}`));
  const add = (p: PlanSupportProblem): void => {
    problems.push(p);
  };

  for (const [table, list] of byTable) {
    const retain = config.tables[table]?.retain;
    const erased = new Set(list.filter((d) => d.outcome === 'may_erase').flatMap(namesOf));
    const kept = new Set(list.filter((d) => d.outcome !== 'may_erase').flatMap(namesOf));
    const overwritten = effect.overwritten.get(table);
    if (!effect.affected.has(table)) {
      if (erased.size > 0) {
        add({
          code: 'config_differs_from_plan',
          table,
          explanation: `Silnik nie widzi powiązania tabeli ${table} z osobą albo tabela jest wyłączona, więc niczego w niej nie usunie.`,
        });
      }
      continue;
    }
    const records = new Set(list.map((d) => d.recordId));
    const notWhole = new Set(list.filter((d) => d.outcome !== 'may_erase').map((d) => d.recordId));
    if (
      [...erased].some((c) => kept.has(c)) ||
      (notWhole.size > 0 && notWhole.size < records.size)
    ) {
      add({
        code: 'mixed_outcomes_in_table',
        table,
        explanation:
          `Wiersze tabeli ${table} mają różne wyniki, a silnik traktuje wszystkie wiersze osoby jednakowo. ` +
          'Nie usunie jednego wiersza, zostawiając drugi.',
      });
      continue;
    }
    if (effect.deleted.has(table)) {
      if (kept.size > 0 && !reportedTables.has(table)) {
        add({
          code: 'config_differs_from_plan',
          table,
          explanation: `Wiersze tabeli ${table} zostaną usunięte w całości przez silnik albo kaskadą w bazie, a plan zostawia część kolumn.`,
        });
      }
      continue;
    }
    for (const column of overwritten ?? []) {
      if (!kept.has(column) || reportedColumns.has(`${table}.${column}`)) continue;
      add({
        code: 'config_differs_from_plan',
        table,
        column,
        explanation: `Po usunięciu osoby baza lub silnik nadpisze ${table}.${column}, a plan zostawia tę kolumnę.`,
      });
    }
    const anonymize = retain?.anonymize ?? [];
    for (const column of anonymize) {
      const ref = `${table}.${column}`;
      if (!erased.has(column)) {
        if (!reportedColumns.has(ref)) {
          add({
            code: 'config_differs_from_plan',
            table,
            column,
            explanation: `Konfiguracja silnika anonimizuje kolumnę ${ref}, której plan nie pozwala usunąć.`,
          });
        }
        continue;
      }
      const info = catalog.tables.get(table)?.columns.find((c) => c.name === column);
      const expression = info ? anonymizeExpression(info, 'config') : undefined;
      if (expression === undefined) {
        add({
          code: 'column_not_anonymizable',
          table,
          column,
          explanation: `Silnik nie umie bezpiecznie zastąpić wartości w kolumnie ${ref} i ją pominie.`,
        });
      } else if (expression !== 'NULL' && kept.size > 0) {
        add({
          code: 'placeholder_in_document',
          table,
          column,
          explanation: `Kolumna ${ref} nie przyjmuje NULL, więc w zachowanym wierszu pojawi się wartość zastępcza zamiast prawdziwej.`,
        });
      }
    }
    for (const column of erased) {
      if (anonymize.includes(column) || overwritten?.has(column)) continue;
      add({
        code: 'config_differs_from_plan',
        table,
        column,
        explanation: `Plan pozwala usunąć ${table}.${column}, ale silnik zostawi tę kolumnę bez zmian.`,
      });
    }
  }

  const found = nonEmpty(problems);
  return found ? { state: 'unsupported', problems: found } : { state: 'supported' };
}
