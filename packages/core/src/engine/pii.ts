import { classify, entityKind } from '../classifier.js';
import type { FieldOverride } from '../config.js';
import { normalizeName } from '../normalize.js';
import type { RuleSet } from '../rules.js';
import { judgeTable } from '../scanner.js';
import type { DataMap, FieldToCheck } from '../types.js';
import type { Catalog, TableInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { buildScopes } from './graph.js';
import type { StayingColumn } from './types.js';

export interface PiiContext {
  /** Committed datamap from `stonekeep scan` (primary source). */
  datamap: DataMap | undefined;
  /** Rules used to re-classify live database columns as a safety net. */
  ruleSet: RuleSet;
  minConfidence: number;
  /** stonekeep.config.json overrides; `ignore: true` entries are honoured. */
  overrides: Record<string, FieldOverride>;
}

export interface PiiColumn {
  table: string;
  column: string;
  category: string;
  rule: string;
  /** Where the decision came from. */
  source: 'datamap' | 'rules' | 'config';
  /**
   * The scanner is not sure and asks a person. Whoever deletes or masks reads it as "yes": a wrong
   * "no" leaves somebody's data behind.
   */
  question?: FieldToCheck['why'];
  /** The name of the table is a role of a person, by the words of the rules: `visitors`, `odbiorcy`. */
  role?: true;
}

export interface PiiResolution {
  columns: PiiColumn[];
  /** Datamap ids (SQL/ORM sources) that matched no database column. Identifiers only. */
  unmatchedDatamap: string[];
}

const DB_SOURCES = new Set(['sql', 'prisma', 'typeorm']);

/**
 * What only a person has, row by row: a name that is no label, a birth date, a number of the state, an own
 * e-mail or phone. It counts also where the name of the table made the rules unsure (`zespol`, `sklep`).
 */
export const EVIDENCE = /(?:^|-)(?:person-name|government-id|date-of-birth|email|phone)$/;
/** A name every list has. Alone it names a thing. */
export const LABEL = /^(?:name|nazwa|title|tytul|label|etykieta)$/;

function entityMatchesTable(entity: string, table: string): boolean {
  const e = normalizeName(entity);
  const t = normalizeName(table);
  return e === t || `${e}s` === t || `${e}es` === t;
}

/**
 * Decide which database columns hold personal data, combining:
 *  1. the committed datamap (mapped to tables/columns by normalized name),
 *  2. live re-classification of the catalog with the same rules as `stonekeep scan`,
 *  3. explicit config (`tables.<t>.anonymize`, `retain.anonymize`, `mask.columns`),
 *  4. the questions of the scanner, marked as such.
 */
export function resolvePiiColumns(
  catalog: Catalog,
  config: ConnectorConfig,
  ctx: PiiContext,
  purpose: 'anonymize' | 'mask',
): PiiResolution {
  const found = new Map<string, PiiColumn>();
  const key = (t: string, c: string): string => `${t}.${c}`;
  const ignored = (t: string, c: string): boolean => ctx.overrides[key(t, c)]?.ignore === true;
  const add = (col: PiiColumn): void => {
    if (!found.has(key(col.table, col.column))) found.set(key(col.table, col.column), col);
  };

  const unmatched: string[] = [];
  for (const field of ctx.datamap?.fields ?? []) {
    if (!DB_SOURCES.has(field.source)) continue;
    let matched = false;
    for (const table of catalog.tables.values()) {
      if (!entityMatchesTable(field.entity, table.name)) continue;
      const column = table.columns.find(
        (c) => normalizeName(c.name) === normalizeName(field.field),
      );
      if (!column) continue;
      matched = true;
      if (!ignored(table.name, column.name)) {
        add({
          table: table.name,
          column: column.name,
          category: field.category,
          rule: field.rule,
          source: 'datamap',
        });
      }
    }
    if (!matched) unmatched.push(field.id);
  }

  const questions: PiiColumn[] = [];
  const linked = linkedTables(catalog, config);
  for (const table of catalog.tables.values()) {
    const judged = judgeTable(
      {
        name: table.name,
        columns: table.columns.map((c) => ({ name: c.name, type: c.udtName })),
        linked: linked.has(table.name),
      },
      ctx,
    );
    const rules = new Map<string, string>();
    for (const column of table.columns) {
      if (ignored(table.name, column.name)) continue;
      const c = classify(
        { names: [column.name], rawType: column.udtName, entity: table.name },
        ctx.ruleSet,
      );
      if (c) rules.set(column.name, c.rule);
      if (c && c.confidence >= ctx.minConfidence) {
        add({
          table: table.name,
          column: column.name,
          category: c.category,
          rule: c.rule,
          source: 'rules',
        });
      }
    }
    for (const { column, category, rule } of judged.found)
      add({ table: table.name, column, category, rule, source: 'rules' });
    // Read by its name alone, the column is about a person, and only the name of the table said otherwise.
    for (const column of table.columns) {
      const at = key(table.name, column.name);
      if (
        found.has(at) ||
        judged.questions.some((q) => q.column === column.name) ||
        ignored(table.name, column.name) ||
        LABEL.test(normalizeName(column.name))
      )
        continue;
      const alone = classify({ names: [column.name], rawType: column.udtName }, ctx.ruleSet);
      if (alone && alone.confidence >= ctx.minConfidence && EVIDENCE.test(alone.rule))
        questions.push({
          table: table.name,
          column: column.name,
          category: alone.category,
          rule: alone.rule,
          source: 'rules',
          question: 'unclear',
        });
    }
    for (const { column, category, why } of judged.questions)
      questions.push({
        table: table.name,
        column,
        category: category ?? 'other',
        rule: rules.get(column) ?? 'question',
        source: 'rules',
        question: why,
      });
  }

  for (const [tableName, t] of Object.entries(config.tables)) {
    for (const column of [...t.anonymize, ...(t.retain?.anonymize ?? [])]) {
      add({ table: tableName, column, category: 'configured', rule: 'config', source: 'config' });
    }
  }
  for (const [ref, strategy] of Object.entries(config.mask.columns)) {
    const [table = '', column = ''] = ref.split('.');
    // `keep` only opts a column out of masking; delete/anonymize still treat it as PII.
    if (strategy === 'keep') {
      if (purpose === 'mask') found.delete(key(table, column));
    } else add({ table, column, category: 'configured', rule: 'config', source: 'config' });
  }

  for (const c of questions) {
    if (purpose === 'mask' && config.mask.columns[key(c.table, c.column)] === 'keep') continue;
    // A foreign key repeats a value of its parent, and the parent is judged on its own.
    if (!isLink(catalog, c.table, c.column)) add(c);
  }

  const columns = [...found.values()]
    .map((c) =>
      entityKind(c.table, ctx.ruleSet, false) === 'person' ? { ...c, role: true as const } : c,
    )
    .sort((a, b) => (key(a.table, a.column) < key(b.table, b.column) ? -1 : 1));
  return { columns, unmatchedDatamap: unmatched.sort() };
}

export const isLink = (catalog: Catalog, table: string, column: string): boolean =>
  catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column)) ||
  catalog.outside?.some((fk) => fk.table === table && fk.columns.includes(column)) === true;

/** Tables whose rows lead to the person by foreign keys, also those the config leaves out. */
export function linkedTables(catalog: Catalog, config: ConnectorConfig): ReadonlySet<string> {
  const everything = {
    ...config,
    tables: Object.fromEntries(
      Object.entries(config.tables).map(([name, t]) => [name, { ...t, exclude: false }]),
    ),
  };
  return new Set(
    buildScopes(catalog, everything, { stopAtRetained: false, everyKey: true }).keys(),
  );
}

/** Names made only of words for bookkeeping, such as `created_at` or `version`. */
export function isTechnical(name: string, ruleSet: RuleSet): boolean {
  const words = ruleSet.vocabulary?.words(name) ?? [];
  const says = (roles: readonly string[]) => (w: { concepts: readonly string[] }) =>
    w.concepts.some((c) => roles.includes(c));
  return words.some(says(['@system', '@technical'])) && words.every(says(TECHNICAL));
}
const TECHNICAL = ['@system', '@technical', '@filler', 'id'];

/**
 * Columns that keep their value in one table of the person, except keys, links and bookkeeping.
 * Without this list nobody would learn of a column that the rules do not know.
 */
export function stayingIn(
  catalog: Catalog,
  config: ConnectorConfig,
  ctx: PiiContext,
  table: TableInfo,
  input: {
    known: readonly PiiColumn[];
    accounted: ReadonlySet<string>;
    keptAs: StayingColumn['cause'];
  },
): StayingColumn[] {
  const known = new Set(input.known.map((c) => c.column));
  const kept = new Map(config.tables[table.name]?.keep.map((k) => [k.column, k.reason]));
  return table.columns.flatMap(({ name: column }): StayingColumn[] => {
    if (input.accounted.has(column)) return [];
    const at = { table: table.name, column };
    const reason = kept.get(column);
    if (reason !== undefined) return [{ ...at, cause: 'kept', reason }];
    if (ctx.overrides[`${table.name}.${column}`]?.ignore === true)
      return [{ ...at, cause: 'ignored' }];
    if (known.has(column)) return [{ ...at, cause: input.keptAs }];
    // A key into another schema: no table of the plan holds the text it repeats, so it is named here.
    const away = catalog.outside?.some(
      (fk) => fk.table === table.name && fk.columns.includes(column),
    );
    const type = table.columns.find((c) => c.name === column)?.udtName ?? '';
    if (away === true && /^(?:text|varchar|bpchar|citext)$/.test(type))
      return [{ ...at, cause: 'key' }];
    if (table.primaryKey.includes(column) || isLink(catalog, table.name, column)) return [];
    return isTechnical(column, ctx.ruleSet) ? [] : [{ ...at, cause: 'not_recognised' }];
  });
}
