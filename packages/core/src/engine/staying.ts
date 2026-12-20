/**
 * Rows that stay. The plan cuts a link in the order of somebody else, or clears her columns in a row
 * that is kept; a trigger of the shop may take that for an occasion to rewrite the amount as well. So
 * everything the plan does not change in such a row is compared, inside the transaction, before COMMIT.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { RowId, RowIds } from './row-plan.js';
import type { Surroundings } from './scope.js';
import { q, qt } from './sql.js';
import type { PlannedStep } from './statements.js';
import type { ScopeFinding } from './types.js';

/** Written by the database or the program at every change: `updated_at`, `data_modyfikacji`. */
const isLastChanged = (column: string): boolean =>
  /(?:^|_)(?:updated|modified|changed|last_update|edited|zmodyfikowano|modyfikacji|zmiany|zmieniono|aktualizacji|zaktualizowano|lock_version|row_version)(?:_|$)/.test(
    normalizeName(column),
  );

const add = <K, V>(map: Map<K, Set<V>>, key: K, values: Iterable<V>): void => {
  const set = map.get(key) ?? new Set<V>();
  for (const v of values) set.add(v);
  map.set(key, set);
};

/** Columns that get the new value of their parent from the database (ON UPDATE CASCADE). */
function followers(around: Surroundings, steps: readonly PlannedStep[]): Map<string, Set<string>> {
  const rewritten = new Map<string, Set<string>>();
  for (const s of steps) if (s.action !== 'delete') add(rewritten, s.table, s.columns);
  const out = new Map<string, Set<string>>();
  for (let grown = true; grown;) {
    grown = false;
    for (const fk of around.foreignKeys) {
      if (fk.onUpdate === 'a' || fk.onUpdate === 'r') continue;
      if (!fk.refColumns.some((c) => rewritten.get(fk.parent)?.has(c) === true)) continue;
      if (fk.columns.every((c) => out.get(fk.child)?.has(c) === true)) continue;
      add(out, fk.child, fk.columns);
      add(rewritten, fk.child, fk.columns);
      grown = true;
    }
  }
  return out;
}

type Look = () => Promise<ScopeFinding[]>;

/** Reads the rows as they are now. The answer compares them with what they are by then. */
export async function watchRowsThatStay(
  client: pg.Client,
  input: {
    catalog: Catalog;
    around: Surroundings;
    ids: RowIds;
    steps: readonly PlannedStep[];
    /** Records that are kept, also those the plan does not touch. */
    kept: ReadonlyMap<string, readonly RowId[]>;
    /** Tables whose rows the database changes by itself. */
    effects: Iterable<string>;
  },
): Promise<Look> {
  const { catalog, around, ids, steps, kept } = input;
  const gone = new Map<string, Set<RowId>>();
  for (const s of steps) if (s.action === 'delete') add(gone, s.table, s.rows);
  const follow = followers(around, steps);
  /** What the plan changes in each row: not the same in every row of a table. */
  const planned = new Map<string, Map<RowId, Set<string>>>();
  const row = (table: string, id: RowId, columns: Iterable<string>): void => {
    if (gone.get(table)?.has(id) === true) return;
    const rows = planned.get(table) ?? new Map<RowId, Set<string>>();
    planned.set(table, rows);
    add(rows, id, columns);
  };
  for (const s of steps)
    for (const { columns, rows } of s.touches ?? [])
      for (const id of rows) row(s.table, id, columns);
  for (const [table, rows] of kept) for (const id of rows) row(table, id, []);

  const triggers = (table: string): string[] =>
    [
      ...new Set(around.triggers.filter((t) => t.table === table && t.onUpdate).map((t) => t.name)),
    ].sort();
  const finding = (
    table: string,
    rows: number | null,
    columns: Iterable<string>,
  ): ScopeFinding => ({
    table,
    cause: 'unplanned_change',
    rows,
    columns: [...columns].sort(),
    ...(triggers(table).length > 0 ? { trigger: triggers(table).join(', ') } : {}),
  });
  /** The database derives these from the row itself. */
  const derived = (table: string, column: string): boolean => {
    const info = catalog.tables.get(table)?.columns.find((c) => c.name === column);
    const type =
      info?.udtName ?? around.relations.get(table)?.fields.find((f) => f.name === column)?.type;
    return info?.generated === true || type === 'tsvector' || isLastChanged(column);
  };

  const looks: Look[] = [];
  for (const [table, rows] of planned) {
    const columns = (catalog.tables.get(table)?.columns ?? [])
      .map((c) => c.name)
      .filter((c) => !derived(table, c) && follow.get(table)?.has(c) !== true);
    if (!ids.lasting(table) || columns.length === 0) continue;
    const read = async (): Promise<Map<RowId, string[]>> => {
      const params: unknown[] = [];
      const among = ids.among(table, [...rows.keys()], params);
      const r = await client.query<{ k: string; h: string }>(
        `SELECT ${ids.id(table)} AS k, concat_ws(',', ${columns.map((c) => `coalesce(md5(${q(c)}::text), '-')`).join(', ')}) AS h
           FROM ${qt(ids.schema, table)} WHERE ${among}`,
        params,
      );
      return new Map(r.rows.map((x) => [x.k, x.h.split(',')]));
    };
    const before = await read();
    looks.push(async () => {
      const now = await read();
      const other = new Set<string>();
      let n = 0;
      for (const [id, old] of before) {
        const free = rows.get(id);
        const here = columns.filter((c, i) => free?.has(c) !== true && now.get(id)?.[i] !== old[i]);
        if (here.length > 0) n++;
        for (const c of here) other.add(c);
      }
      return n > 0 ? [finding(table, n, other)] : [];
    });
  }

  // Rows that cannot be found again (no primary key) or that the database changes by itself: the sum
  // over the table, column by column. Only where something could change them on the way.
  const whole = new Set([...input.effects, ...[...planned.keys()].filter((t) => !ids.lasting(t))]);
  for (const table of whole) {
    const rel = around.relations.get(table);
    if (!rel?.readable || triggers(table).length === 0) continue;
    const free = new Set([
      ...(follow.get(table) ?? []),
      ...[...(planned.get(table)?.values() ?? [])].flatMap((c) => [...c]),
      ...around.foreignKeys
        .filter(
          (fk) =>
            fk.child === table &&
            (fk.onDelete === 'n' || fk.onDelete === 'd') &&
            gone.has(fk.parent),
        )
        .flatMap((fk) => fk.columns),
    ]);
    const columns = rel.columns.filter((c) => !free.has(c) && !derived(table, c));
    if (columns.length === 0) continue;
    const read = async (leaving?: ReadonlySet<RowId>): Promise<Record<string, string | null>> => {
      const params: unknown[] = [];
      const rest =
        leaving && leaving.size > 0 ? ` WHERE NOT (${ids.among(table, leaving, params)})` : '';
      const r = await client.query<Record<string, string | null>>(
        `SELECT ${columns.map((c, i) => `sum(('x' || left(md5(coalesce('=' || ${q(c)}::text, '-')), 15))::bit(60)::bigint)::text AS c${i}`).join(', ')}
           FROM ${qt(rel.schema, rel.name)}${rest}`,
        params,
      );
      return r.rows[0] ?? {};
    };
    const before = await read(gone.get(table));
    looks.push(async () => {
      const now = await read();
      const other = columns.filter((_, i) => now[`c${i}`] !== before[`c${i}`]);
      return other.length > 0 ? [finding(table, null, other)] : [];
    });
  }
  return async () => {
    const out: ScopeFinding[] = [];
    for (const look of looks) out.push(...(await look()));
    return out.filter((f, i) => out.findIndex((x) => x.table === f.table) === i);
  };
}
