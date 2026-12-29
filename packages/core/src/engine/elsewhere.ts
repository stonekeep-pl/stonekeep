/**
 * Her values in places the plan never reaches: tables of other schemas, materialized views, tables on
 * another server. What is found is only named. What this role may not read is named as well, until somebody
 * who may has looked.
 */
import type pg from 'pg';
import type { Catalog } from './catalog.js';
import { canHoldValue, isFile } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import type { Surroundings } from './scope.js';
import { withinTime } from './short-reads.js';
import { hersIn, isNumberType, isPhoneName, type Hers } from './own-values.js';
import { q, qt } from './sql.js';
import type { UncoveredTable } from './types.js';
import { settledUnrelated } from './unclear-rows.js';

export interface Elsewhere {
  open: UncoveredTable[];
  /** Columns that were really read, by table. */
  searched: Map<string, Set<string>>;
}

export async function searchElsewhere(
  client: pg.Client,
  around: Surroundings,
  catalog: Catalog,
  config: ConnectorConfig,
  pattern: Hers | undefined,
  /** What the names alone already say about these tables. */
  listed: readonly UncoveredTable[],
  /** Tables whose rows the plan knows: a view over them alone repeats what it deletes or copies. */
  known: ReadonlySet<string>,
  forCopy: boolean,
  /** The moment the whole search of this run ends. */
  end: number,
  /** It ended before anybody knew what to look for. */
  late: boolean,
  /** Rows with one of these are named already. */
  but?: Hers,
  /** Her whole name, instead of the values: only a column that holds nothing else is it. */
  herName?: readonly string[],
): Promise<Elsewhere> {
  const { statementTimeoutMs } = config.connection;
  const sql = sqlOf(catalog);
  const searched: Elsewhere['searched'] = new Map();
  const found = new Map<string, UncoveredTable>();
  const vacant = new Set<string>();
  /** Files are a place of their own: what is found in the other columns does not replace them. */
  const filesIn = (table: string): string => `${table}\u0000files`;
  const places = [
    ...[...around.relations].flatMap(([table, rel]) =>
      rel.schema === catalog.schema || rel.partition
        ? []
        : [{ table, rel, kind: 'table' as const, readable: rel.readable && !rel.rowSecurity }],
    ),
    ...[...around.stored].map(([table, rel]) => ({
      table,
      rel,
      kind: rel.kind,
      readable: rel.readable,
    })),
  ].sort((a, b) => (a.table < b.table ? -1 : 1));
  for (const { table, rel, kind, readable } of places) {
    // Its parts are in this list themselves, and large objects are looked at in `object-places.ts`.
    if (kind === 'parts' || kind === 'objects') continue;
    if (settledUnrelated(config, table, rel.fields)) continue;
    // A key to a row of the plan is looked after where links are counted, and the database keeps it right.
    const columns = rel.fields
      .filter(
        (f) =>
          canHoldValue(f.type) &&
          !isFile(f.type) &&
          (kind === 'heir abroad' ||
            !around.foreignKeys.some((fk) => fk.child === table && fk.columns.includes(f.name))),
      )
      .map((f) => f.name);
    const files = rel.fields.filter((f) => isFile(f.type)).map((f) => f.name);
    const name = (why: NonNullable<UncoveredTable['why']>, these: string[]): void => {
      // The settings of an extension are its own business, unless something of hers is found there.
      if (!rel.extension && these.length > 0)
        found.set(why === 'type' ? filesIn(table) : table, {
          table,
          reason: 'not_searched',
          columns: these,
          why,
        });
    };
    if (!readable) {
      name('no_rights', [...columns, ...files]);
      continue;
    }
    // Reading it would start queries on another server, and nobody knows what they do there.
    if (kind === 'foreign table' || kind === 'heir abroad') {
      name(kind === 'heir abroad' ? 'foreign_part' : 'foreign', [...columns, ...files]);
      continue;
    }
    // Called like a table about people, and without a row: there is nothing to look at and nothing to ask.
    if (listed.some((u) => u.table === table)) {
      const empty = await withinTime(client, sql, end, statementTimeoutMs, (reader) =>
        reader.query(`SELECT 1 FROM ${qt(rel.schema, rel.name)} LIMIT 1`),
      );
      if (empty?.rowCount === 0) {
        vacant.add(table);
        searched.set(table, new Set(rel.fields.map((f) => f.name)));
        continue;
      }
    }
    name('type', files);
    if (columns.length === 0) continue;
    if (kind === 'materialized view' && !('populated' in rel && rel.populated)) {
      searched.set(table, new Set(columns));
      continue;
    }
    const unread: UncoveredTable = { table, reason: 'not_searched', why: 'time' };
    if (late) {
      found.set(table, unread);
      continue;
    }
    if (pattern === undefined && herName === undefined) {
      searched.set(table, new Set(columns));
      continue;
    }
    const params: unknown[] = [];
    // A whole number holds a phone or a short number of hers only by chance, unless the column is called so.
    const typeOf = (c: string): string => rel.fields.find((f) => f.name === c)?.type ?? '';
    const asked = columns.flatMap((c) => {
      if (pattern === undefined) {
        if (!/^(?:text|varchar|bpchar|citext)$/.test(typeOf(c))) return [];
        params.push(herName);
        return [{ c, sql: sql.anyOf(sql.written(q(c)), params.length) }];
      }
      const these = hersIn(pattern, isPhoneName(c) || !isNumberType(typeOf(c)) ? 'text' : 'number');
      return these ? [{ c, sql: sql.matches(q(c), these, params) }] : [];
    });
    if (asked.length === 0) {
      searched.set(table, new Set(columns));
      continue;
    }
    const here = asked.map((a) => a.sql);
    const not = columns.flatMap((c) => {
      const these =
        but && hersIn(but, isPhoneName(c) || !isNumberType(typeOf(c)) ? 'text' : 'number');
      return these
        ? [` AND CASE WHEN ${sql.matches(q(c), these, params)} THEN 1 ELSE 0 END = 0`]
        : [];
    });
    const r = await withinTime(client, sql, end, statementTimeoutMs, (reader) =>
      reader.query<Record<string, string | null>>(
        `SELECT count(*)::text AS n, ${here.map((h, i) => `${sql.yesNo(sql.some(h))} AS c${i}`).join(', ')} FROM ${qt(rel.schema, rel.name)} WHERE (${here.join(' OR ')})${not.join('')}`,
        params,
      ),
    );
    if (r === undefined) {
      found.set(table, unread);
      continue;
    }
    searched.set(table, new Set(columns));
    const row = r.rows[0] ?? {};
    const values = asked.filter((_, i) => row[`c${i}`] === 'true').map((a) => a.c);
    if (values.length === 0) continue;
    const of = around.materialized.filter((m) => m.view === table).map((m) => m.table);
    const repeats = of.length > 0 && of.every((t) => known.has(t));
    found.set(table, {
      table,
      reason: kind === 'materialized view' ? 'materialized_view' : 'other_schema',
      columns: values,
      values,
      rows: Number(row.n ?? 0),
      ...(forCopy && repeats ? { settled: true as const } : {}),
    });
  }
  // What was found says more than a name.
  const names = listed.filter(
    (u) => !found.has(u.table) && !found.has(filesIn(u.table)) && !vacant.has(u.table),
  );
  return { open: [...names, ...found.values()], searched };
}
