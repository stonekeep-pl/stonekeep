/**
 * Rows that hang on rows of hers through a column nobody declared as a key: order items whose
 * `zamowienie_id` is only a number. Nothing is deleted through such a link without an answer, and nothing
 * of it stays without a word: table, column and count are named until a person settles the column.
 */
import type pg from 'pg';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { pointers, uniqueColumns } from './links.js';
import type { RowId, RowIds } from './row-plan.js';
import { exactly, sqlOf } from './dialect.js';
import { q, qt } from './sql.js';
import type { DeleteResult, UncoveredTable } from './types.js';
import { settledUnrelated } from './unclear-rows.js';

export interface Hanging {
  open: UncoveredTable[];
  /** Columns a person settled with `keepRows`: the rows stay, and the result still names them. */
  kept: NonNullable<DeleteResult['judged']>;
}

export async function hangingRows(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  /** Rows that go, are cleared or are copied. */
  gone: ReadonlyMap<string, ReadonlySet<RowId>>,
  /** Rows the plan knows. What happens to them is said elsewhere. */
  known: ReadonlyMap<string, ReadonlySet<RowId>>,
  /** Only rows that meet this condition. */
  only: (table: string, params: unknown[]) => string = () => 'true',
): Promise<Hanging> {
  const out: Hanging = { open: [], kept: [] };
  const { schema } = catalog;
  const sql = sqlOf(catalog);
  for (const p of pointers(catalog, config, await uniqueColumns(client, schema, sql.other))) {
    const above = gone.get(p.refTable);
    const settings = config.tables[p.table];
    const info = catalog.tables.get(p.table);
    if (!above || above.size === 0 || !info) continue;
    if (settledUnrelated(config, p.table, info.columns)) continue;
    const params: unknown[] = [];
    // MySQL calls `7 sztuk` and 7 equal, and follows the collation between two texts.
    const as = (x: string): string => (sql.other ? exactly(x) : p.sameType ? x : sql.text(x));
    if (p.where) params.push(p.where.value);
    const kind = p.where
      ? ` WHERE ${sql.eq(sql.text(`r.${q(p.where.column)}`), sql.param(params.length, 'text'))}`
      : '';
    const conditions = [
      `${as(`c.${q(p.column)}`)} IN (SELECT ${as(`r.${q(p.refColumn)}`)} FROM (SELECT * FROM ${qt(schema, p.refTable)} WHERE ${ids.among(p.refTable, above, params)}) r${kind})`,
      only(p.table, params),
    ];
    const mine = new Set([...(known.get(p.table) ?? []), ...(gone.get(p.table) ?? [])]);
    if (mine.size > 0) conditions.push(`NOT ${ids.among(p.table, mine, params)}`);
    const r = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${qt(schema, p.table)} c WHERE ${conditions.join(' AND ')}`,
      params,
    );
    const rows = Number(r.rows[0]?.n ?? 0);
    if (rows === 0) continue;
    if (settings?.keepRows.some((k) => k.column === p.column) === true)
      out.kept.push({ table: p.table, columns: [p.column], rows, through: p.refTable });
    else
      out.open.push({
        table: p.table,
        reason: settings?.exclude === true ? 'excluded' : 'undeclared_link',
        columns: [p.column],
        rows,
        parent: p.refTable,
        match: p.refColumn,
      });
  }
  return out;
}
