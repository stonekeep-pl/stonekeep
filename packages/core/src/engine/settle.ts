/**
 * Which value may replace personal data in a column of this database. NULL and the placeholders of
 * `anonymize.ts` fit the type; a CHECK, a unique index or a domain can still refuse them, and then
 * the whole run would be rolled back. So the new row is tried in a SELECT first, also in a dry run. That
 * starts whatever stands behind the rule. So a value is tried only where the whole rule is known to compute
 * and nothing else (`only-computes.ts`), or where a person accepted it; otherwise the plan says so.
 */
import type pg from 'pg';
import { anonymizeExpression } from './anonymize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import { sqlOf } from './dialect.js';
import { judge } from './only-computes.js';
import type { OwnCode } from './own-code.js';
import { q, qt } from './sql.js';
import type { UntriedValue } from './types.js';
import type { Permission } from './ways-out.js';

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
  /** Of a unique index: the operator it compares each column with, and the type that operator takes. */
  compare?: { column: string; sign: string; oid: string; type: string }[];
  /** An exclusion constraint: only a write asks it, so nothing here can. These columns it compares themselves. */
  excludes?: string[];
  /** NULLS NOT DISTINCT */
  nullsEqual?: boolean;
  /** The rule as the server keeps it, with the ids of everything in it. */
  tree?: string;
}
interface TypeInfo {
  type: string;
  domain: boolean;
  /** Its object id: what compares two values of it may be code of the shop. */
  oid: string;
  /** Checks of the domain and of the domains under it. */
  checks: { name: string; tree: string; text: string }[];
}

const GUARDS = `
  SELECT json_build_object('table', t.relname, 'name', c.conname, 'check', pg_get_expr(c.conbin, c.conrelid), 'tree', c.conbin::text,
           'columns', (SELECT coalesce(json_agg(a.attname), '[]') FROM pg_attribute a
                        WHERE a.attrelid = t.oid AND a.attnum = ANY (c.conkey))) AS j
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE c.contype = 'c' AND n.nspname = $1
  UNION ALL
  SELECT json_build_object('table', t.relname, 'name', x.relname,
           'nullsEqual', coalesce((to_jsonb(i) ->> 'indnullsnotdistinct')::boolean, false),
           'columns', (SELECT coalesce(json_agg(a.attname), '[]') FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(num, i)
                         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.num WHERE k.i <= i.indnkeyatts),
           'compare', (SELECT coalesce(json_agg(json_build_object('column', a.attname, 'oid', o.oid::text,
                                'sign', format('OPERATOR(%I.%s)', s.nspname, o.oprname), 'type', format_type(b.oid, -1))), '[]')
                         FROM unnest(i.indkey::int2[], i.indclass::oid[]) WITH ORDINALITY k(num, class, i)
                         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.num
                         JOIN pg_opclass l ON l.oid = k.class
                         JOIN pg_amop m ON m.amopfamily = l.opcfamily AND m.amoplefttype = l.opcintype
                                       AND m.amoprighttype = l.opcintype AND m.amopstrategy = 3 AND m.amoppurpose = 's'
                         JOIN pg_operator o ON o.oid = m.amopopr JOIN pg_namespace s ON s.oid = o.oprnamespace
                         CROSS JOIN LATERAL (
                           WITH RECURSIVE d (oid, kind, base) AS (
                             SELECT y.oid, y.typtype, y.typbasetype FROM pg_type y WHERE y.oid = a.atttypid
                             UNION ALL SELECT z.oid, z.typtype, z.typbasetype FROM d JOIN pg_type z ON z.oid = d.base WHERE d.kind = 'd')
                           SELECT d.oid FROM d WHERE d.kind <> 'd') b)) AS j
    FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_class x ON x.oid = i.indexrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_am am ON am.oid = x.relam AND am.amname = 'btree'
   WHERE i.indisunique AND NOT i.indisprimary AND i.indexprs IS NULL AND n.nspname = $1
  UNION ALL
  SELECT json_build_object('table', t.relname, 'name', c.conname,
           'excludes', (SELECT coalesce(json_agg(a.attname), '[]') FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attnum = ANY (c.conkey)),
           'columns', (SELECT coalesce(json_agg(a.attname), '[]') FROM pg_attribute a
                        WHERE a.attrelid = t.oid AND a.attnum > 0 AND (a.attnum = ANY (c.conkey) OR EXISTS (
                          SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.conindid
                             AND d.refclassid = 'pg_class'::regclass AND d.refobjid = t.oid AND d.refobjsubid = a.attnum)))) AS j
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE c.contype = 'x' AND n.nspname = $1`;

const TYPES = `
  SELECT json_build_object('table', t.relname, 'column', a.attname,
           'type', format_type(a.atttypid, a.atttypmod), 'domain', y.typtype = 'd', 'oid', a.atttypid::text,
           'checks', CASE WHEN y.typtype <> 'd' THEN '[]'::json ELSE (
              WITH RECURSIVE b (oid, kind, base) AS (
                SELECT y.oid, y.typtype, y.typbasetype
                UNION ALL SELECT z.oid, z.typtype, z.typbasetype FROM b JOIN pg_type z ON z.oid = b.base WHERE b.kind = 'd')
              SELECT coalesce(json_agg(json_build_object('name', k.conname, 'tree', k.conbin::text, 'text', pg_get_constraintdef(k.oid)) ORDER BY k.conname), '[]')
                FROM b JOIN pg_constraint k ON k.contypid = b.oid) END) AS j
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

export interface Settled {
  choices: Choices;
  untried: UntriedValue[];
  /** Accepted functions that a try started. */
  ran: OwnCode[];
}

/**
 * A sign without a schema means the one that fits best or stands first in `search_path`, and that can be one of
 * the shop. So the built-in ones come first here, for every text that is read and tried.
 */
export async function settlePlaceholders(
  client: pg.Client,
  catalog: Catalog,
  drafts: readonly Draft[],
  permission: Permission,
): Promise<Settled> {
  if (!drafts.some((d) => d.columns.length > 0))
    return { choices: new Map(), untried: [], ran: [] };
  // Names in a rule are found by `search_path` on PostgreSQL alone.
  if (sqlOf(catalog).other) return settle(client, catalog, drafts, permission);
  const set = "SELECT set_config('search_path', $1, true)";
  const was =
    (await client.query<{ p: string }>("SELECT current_setting('search_path') AS p")).rows[0]?.p ??
    '';
  await client.query(set, [was.trim() === '' ? 'pg_catalog' : `pg_catalog, ${was}`]);
  const settled = await settle(client, catalog, drafts, permission);
  // After an error the transaction is over, and the setting with it.
  await client.query(set, [was]);
  return settled;
}

async function settle(
  client: pg.Client,
  catalog: Catalog,
  drafts: readonly Draft[],
  permission: Permission,
): Promise<Settled> {
  const { schema } = catalog;
  const { other, every } = sqlOf(catalog);
  const choices = new Map<string, Choice>();
  const untried: UntriedValue[] = [];
  const ran: OwnCode[] = [];
  const read = async <T>(text: string): Promise<T[]> =>
    (await client.query<{ j: string | T }>(text, [schema])).rows.map((r) =>
      typeof r.j === 'string' ? (JSON.parse(r.j) as T) : r.j,
    );
  const guards = other ? await other.guards(client, schema) : await read<Guard>(GUARDS);
  const types = new Map<string, TypeInfo>(
    (other ? [] : await read<TypeInfo & { table: string; column: string }>(TYPES)).map((t) => [
      `${t.table}.${t.column}`,
      t,
    ]),
  );
  /** May this rule be tried with a new value in these columns? The domains of these columns run as well. */
  const may = async (
    table: string,
    columns: readonly string[],
    guard: { name: string; tree: string; text: string },
  ): Promise<boolean> => {
    // MySQL and MariaDB read no stored function in a CHECK or a unique index (`readGuards`): nothing of the
    // shop runs there when a value is tried, as the proofs on both servers show.
    if (other) return true;
    let free = true;
    for (const { name, tree, text } of [
      guard,
      ...columns.flatMap((c) => types.get(`${table}.${c}`)?.checks ?? []),
    ]) {
      const { unknown, own } = await judge(client, [tree]);
      if (unknown.length === 0) continue;
      // Also a function that stands only in a text of the rule: something else may run that text.
      const asked = await permission.ask([...own, ...(await permission.namedIn(text, own))]);
      const others = unknown.filter((u) => !own.some(([a, b]) => u === `${a}.${b}`));
      const rule =
        others.length > 0 ? permission.rule(`rule ${table}.${name}`, text) : { open: false };
      const functions = [...asked.functions, ...others];
      if (asked.open.length === 0 && !rule.open) {
        for (const f of functions)
          if (!ran.some((x) => x.function === f && x.on === table))
            ran.push({ function: f, on: table, why: 'check' });
        continue;
      }
      free = false;
      if (!untried.some((u) => u.table === table && u.guard === name))
        untried.push({
          table,
          columns: [...columns],
          guard: name,
          functions: [...asked.open, ...(rule.open ? others : [])],
          accept: [...asked.accept, ...(rule.open && 'accept' in rule ? [rule.accept] : [])],
        });
    }
    return free;
  };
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
      if (type?.domain !== true || value(c) === undefined) continue;
      if (!(await may(table, [c.column.name], { name: type.type, tree: '', text: '' }))) continue;
      for (let expr = value(c); expr !== undefined; expr = value(c)) {
        if ((await ask(`SELECT true AS ok FROM (SELECT ${expr}) x`)) === true) break;
        retreat(c, LIMITS.domain(type.type));
      }
    }

    const all = catalog.tables.get(table)?.columns ?? [];
    for (const guard of guards.filter((g) => g.table === table && !g.excludes)) {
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
        // The operator of the index, for the type under a domain: `=` alone could be one of the shop.
        const same = (guard.compare ?? [])
          .map(({ column, sign, type }) => {
            const [a, b] = [`t.${q(column)}`, `n.${q(column)}`];
            const equal = `${a}::${type} ${sign} ${b}::${type}`;
            return guard.nullsEqual
              ? `(coalesce(${equal}, false) OR (${a} IS NULL AND ${b} IS NULL))`
              : `(${equal})`;
          })
          .join(' AND ');
        const filled = guard.nullsEqual
          ? 'true'
          : keys.map((k) => `n.${q(k)} IS NOT NULL`).join(' AND ');
        const names = keys.map((k) => `n.${q(k)}`).join(', ');
        return (
          (await ask(
            `WITH n AS MATERIALIZED (SELECT tableoid AS o, ctid AS i, ${select(keys)} FROM ${from} WHERE ${predicate})
             SELECT NOT EXISTS (SELECT 1 FROM n WHERE ${filled} GROUP BY ${names} HAVING count(*) > 1)
                AND NOT EXISTS (SELECT 1 FROM ${from} t JOIN n ON ${same}
                                 WHERE (t.tableoid, t.ctid) NOT IN (SELECT o, i FROM n)) AS ok`,
            params,
          )) === false
        );
      };
      const why = guard.check === undefined ? LIMITS.unique(guard.name) : LIMITS.check(guard.name);
      const changed = inGuard.filter((c) => value(c) !== undefined).map((c) => c.column.name);
      // A unique index compares values: its operators and the types of its columns decide what runs.
      const tree =
        guard.tree ??
        [
          ...guard.columns.map((c) => `:vartype ${types.get(key(c))?.oid ?? '0'}`),
          ...(guard.compare ?? []).map((c) => `:opno ${c.oid}`),
        ].join(' ');
      const text = guard.check ?? `UNIQUE (${guard.columns.join(', ')})`;
      if (changed.length === 0 || !(await may(table, changed, { name: guard.name, tree, text })))
        continue;
      while (await refused()) {
        // First another value, then what nobody is sure about, and only then what is known.
        const next =
          inGuard.find(isNull) ??
          inGuard.find((c) => c.question && value(c) !== undefined) ??
          inGuard.find((c) => value(c) !== undefined);
        if (!next || !retreat(next, why)) break;
      }
    }
    // Last, when every value is settled. A row with an empty value in a compared column excludes nothing;
    // an empty value in the condition of the rule says nothing of the kind.
    for (const guard of guards.filter((g) => g.table === table && g.excludes)) {
      const changed = columns.filter(
        (c) => guard.columns.includes(c.column.name) && value(c) !== undefined,
      );
      const free = changed.some((c) => guard.excludes?.includes(c.column.name) && isNull(c));
      if (changed.length > 0 && !free)
        untried.push({
          table,
          columns: changed.map((c) => c.column.name),
          guard: guard.name,
          functions: [],
          accept: [],
        });
    }
  }
  return { choices, untried, ran };
}
