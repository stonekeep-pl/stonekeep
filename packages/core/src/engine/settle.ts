/**
 * Which value may replace personal data in a column of this database. NULL and the placeholders of
 * `anonymize.ts` fit the type; a CHECK, a unique index or a domain can still refuse them, and then
 * the whole run would be rolled back. So the new row is tried in a SELECT first, also in a dry run.
 */
import type pg from 'pg';
import { anonymizeExpression } from './anonymize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import { sqlOf } from './dialect.js';
import { q, qt } from './sql.js';

/** How one column gets its new value. Columns that are not named keep the usual choice. */
export type Choice = { use: 'placeholder' } | { use: 'nothing'; why: string };
/** By `table.column`. */
export type Choices = ReadonlyMap<string, Choice>;

/** One table of the plan with the columns that would be changed. */
export interface Draft {
  table: string;
  /** The rows that would change, with its values. */
  predicate: string;
  params: readonly unknown[];
  columns: readonly { column: ColumnInfo; rule: string; question: boolean }[];
}

export interface Guard {
  table: string;
  name: string;
  columns: string[];
  /** Expression of a CHECK. Missing for a unique index. */
  check?: string;
  /** NULLS NOT DISTINCT */
  nullsEqual?: boolean;
}

const GUARDS = `
  SELECT json_build_object('table', t.relname, 'name', c.conname, 'check', pg_get_expr(c.conbin, c.conrelid),
           'columns', (SELECT coalesce(json_agg(a.attname), '[]') FROM pg_attribute a
                        WHERE a.attrelid = t.oid AND a.attnum = ANY (c.conkey))) AS j
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE c.contype = 'c' AND n.nspname = $1
  UNION ALL
  SELECT json_build_object('table', t.relname, 'name', x.relname,
           'nullsEqual', coalesce((to_jsonb(i) ->> 'indnullsnotdistinct')::boolean, false),
           'columns', (SELECT coalesce(json_agg(a.attname), '[]') FROM pg_attribute a
                        WHERE a.attrelid = t.oid AND a.attnum = ANY (i.indkey::int2[]))) AS j
    FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_class x ON x.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE i.indisunique AND NOT i.indisprimary AND i.indexprs IS NULL AND n.nspname = $1`;

const TYPES = `
  SELECT json_build_object('table', t.relname, 'column', a.attname,
           'type', format_type(a.atttypid, a.atttypmod), 'domain', y.typtype = 'd') AS j
    FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_type y ON y.oid = a.atttypid
   WHERE n.nspname = $1 AND t.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped`;

const LIMITS = {
  check: (name: string) => `the CHECK constraint ${name} refuses a placeholder`,
  unique: (name: string) => `the unique index ${name} refuses a second placeholder`,
  domain: (type: string) => `the type ${type} refuses a placeholder`,
};

/** `NULL` or a placeholder, whatever the column gets with this choice. */
export function expressionFor(
  catalog: Catalog,
  column: ColumnInfo,
  rule: string,
  choice: Choice | undefined,
): string | undefined {
  if (choice?.use === 'nothing') return undefined;
  return anonymizeExpression(chosen(column, choice), rule, catalog);
}

/** A nullable column that has to take a placeholder is treated like one that is NOT NULL. */
export const chosen = (column: ColumnInfo, choice: Choice | undefined): ColumnInfo =>
  choice?.use === 'placeholder' ? { ...column, nullable: false } : column;

export async function settlePlaceholders(
  client: pg.Client,
  catalog: Catalog,
  drafts: readonly Draft[],
): Promise<Choices> {
  const { schema } = catalog;
  const { other, every } = sqlOf(catalog);
  const choices = new Map<string, Choice>();
  if (!drafts.some((d) => d.columns.length > 0)) return choices;
  const read = async <T>(text: string): Promise<T[]> =>
    (await client.query<{ j: string | T }>(text, [schema])).rows.map((r) =>
      typeof r.j === 'string' ? (JSON.parse(r.j) as T) : r.j,
    );
  const guards = other ? await other.guards(client, schema) : await read<Guard>(GUARDS);
  const types = new Map<string, { type: string; domain: boolean }>(
    (other
      ? []
      : await read<{ table: string; column: string; type: string; domain: boolean }>(TYPES)
    ).map((t) => [`${t.table}.${t.column}`, t]),
  );
  /** `undefined`: the database could not answer. The transaction goes on. */
  const ask = async (
    text: string,
    params: readonly unknown[] = [],
  ): Promise<boolean | undefined> => {
    await client.query('SAVEPOINT stonekeep_probe');
    try {
      const r = await client.query<{ ok: unknown }>(text, [...params]);
      const ok = r.rows[0]?.ok;
      return ok === true || ok === 't' || ok === '1';
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT stonekeep_probe');
      return undefined;
    } finally {
      await client.query('RELEASE SAVEPOINT stonekeep_probe');
    }
  };

  for (const { table, predicate, params, columns } of drafts) {
    const key = (c: string): string => `${table}.${c}`;
    const from = qt(schema, table);
    const value = (c: Draft['columns'][number]): string | undefined => {
      const expr = expressionFor(catalog, c.column, c.rule, choices.get(key(c.column.name)));
      const type = types.get(key(c.column.name))?.type;
      if (expr !== undefined && other) return other.inColumn(expr, q(c.column.name));
      return expr === undefined || type === undefined ? expr : `(${expr})::${type}`;
    };
    /** The next choice for a column that was refused. False: there is none left. */
    const retreat = (c: Draft['columns'][number], why: string): boolean => {
      const now = choices.get(key(c.column.name));
      if (now?.use === 'nothing' || value(c) === undefined) return false;
      const placeholder = anonymizeExpression({ ...c.column, nullable: false }, c.rule, catalog);
      choices.set(
        key(c.column.name),
        now === undefined && c.column.nullable && placeholder !== undefined
          ? { use: 'placeholder' }
          : { use: 'nothing', why },
      );
      return true;
    };
    const isNull = (c: Draft['columns'][number]): boolean =>
      c.column.nullable && !choices.has(key(c.column.name));

    for (const c of columns) {
      const type = types.get(key(c.column.name));
      if (type?.domain !== true) continue;
      for (let expr = value(c); expr !== undefined; expr = value(c)) {
        if ((await ask(`SELECT true AS ok FROM (SELECT ${expr}) x`)) === true) break;
        retreat(c, LIMITS.domain(type.type));
      }
    }

    const all = catalog.tables.get(table)?.columns ?? [];
    for (const guard of guards.filter((g) => g.table === table)) {
      const inGuard = columns.filter((c) => guard.columns.includes(c.column.name));
      const refused = async (): Promise<boolean> => {
        const now = new Map(inGuard.map((c) => [c.column.name, value(c)] as const));
        if (![...now.values()].some((v) => v !== undefined)) return false;
        const select = (names: readonly string[]): string =>
          names.map((n) => `${now.get(n) ?? q(n)} AS ${q(n)}`).join(', ');
        if (guard.check !== undefined) {
          const row = `SELECT ${select(all.map((c) => c.name))} FROM ${from} WHERE ${predicate}`;
          return (
            (await ask(
              `SELECT coalesce(${every(`(${guard.check}) IS NOT FALSE`)}, true) AS ok FROM (${row}) AS ${q(table)}`,
              params,
            )) === false
          );
        }
        const keys = guard.columns;
        if (other)
          return (await ask(other.noClash(from, predicate, keys, select(keys)), params)) === false;
        const same = guard.nullsEqual ? 'IS NOT DISTINCT FROM' : '=';
        const filled = guard.nullsEqual
          ? 'true'
          : keys.map((k) => `n.${q(k)} IS NOT NULL`).join(' AND ');
        const names = keys.map((k) => `n.${q(k)}`).join(', ');
        return (
          (await ask(
            `WITH n AS MATERIALIZED (SELECT tableoid AS o, ctid AS i, ${select(keys)} FROM ${from} WHERE ${predicate})
             SELECT NOT EXISTS (SELECT 1 FROM n WHERE ${filled} GROUP BY ${names} HAVING count(*) > 1)
                AND NOT EXISTS (SELECT 1 FROM ${from} t JOIN n ON ${keys.map((k) => `t.${q(k)} ${same} n.${q(k)}`).join(' AND ')}
                                 WHERE (t.tableoid, t.ctid) NOT IN (SELECT o, i FROM n)) AS ok`,
            params,
          )) === false
        );
      };
      const why = guard.check === undefined ? LIMITS.unique(guard.name) : LIMITS.check(guard.name);
      while (await refused()) {
        // First another value, then what nobody is sure about, and only then what is known.
        const next =
          inGuard.find(isNull) ??
          inGuard.find((c) => c.question && value(c) !== undefined) ??
          inGuard.find((c) => value(c) !== undefined);
        if (!next || !retreat(next, why)) break;
      }
    }
  }
  return choices;
}
