/**
 * Large objects are files inside the database, named by a number in a column. A trigger (`lo_manage`,
 * `lo_unlink`) may remove them with the row. What matters is which object it was: only one that rows of
 * hers name, and no row that stays. Whoever is accepted to do it does not change that.
 */
import type pg from 'pg';
import { objectColumns } from './object-places.js';
import type { RowId, RowIds } from './row-plan.js';
import type { Surroundings } from './scope.js';
import { EQ, q, qt } from './sql.js';
import type { ScopeFinding } from './types.js';
import type { LargeChanges } from './unseen.js';

/** How a column of objects appears in a plan. */
export interface LargeObjects {
  /** Objects that rows of hers name and rows that stay do not, with the number of pages, if readable. */
  hers: ReadonlyMap<string, number | null>;
  /** Objects both name: the table of her rows, the columns, how many. */
  shared: ScopeFinding[];
  /** This role cannot read every table that may name an object. */
  blind: boolean;
}

export async function largeObjectsOf(
  client: pg.Client,
  schema: string,
  around: Surroundings,
  ids: RowIds,
  going: ReadonlyMap<string, readonly RowId[]>,
): Promise<LargeObjects> {
  // An array is left out: nothing here tells which of its objects belongs to whom.
  const places = (await objectColumns(client, around)).flatMap(({ table, column, as }) => {
    const rel = around.relations.get(table);
    return rel === undefined || as === 'any' ? [] : [{ table, rel, column }];
  });
  const own = new Map<string, { table: string; column: string }>();
  for (const { table, column } of places) {
    const rows = going.get(table) ?? [];
    if (rows.length === 0) continue;
    const params: unknown[] = [];
    const r = await client.query<{ o: string }>(
      `SELECT DISTINCT t.${q(column)}::oid::text AS o FROM (SELECT * FROM ${qt(schema, table)} WHERE ${ids.among(table, rows, params)}) t
         JOIN pg_largeobject_metadata m ON m.oid = t.${q(column)}::oid`,
      params,
    );
    for (const { o } of r.rows) if (!own.has(o)) own.set(o, { table, column });
  }
  const none: LargeObjects = { hers: new Map(), shared: [], blind: false };
  if (own.size === 0) return none;

  let blind = false;
  const both = new Set<string>();
  for (const { table, rel, column } of places) {
    if (!rel.readable || rel.rowSecurity) {
      blind = true;
      continue;
    }
    const params: unknown[] = [`{${[...own.keys()].join(',')}}`];
    const rows = going.get(table) ?? [];
    const rest = rows.length > 0 ? ` AND NOT ${ids.among(table, rows, params)}` : '';
    const r = await client.query<{ o: string }>(
      `SELECT DISTINCT ${q(column)}::oid::text AS o FROM ${qt(rel.schema, rel.name)} WHERE ${q(column)}::oid ${EQ} ANY ($1::oid[])${rest}`,
      params,
    );
    for (const { o } of r.rows) both.add(o);
  }
  const hers = new Map<string, number | null>();
  for (const o of own.keys()) if (!both.has(o)) hers.set(o, await pagesOf(client, o));
  const shared = new Map<string, ScopeFinding>();
  for (const o of both) {
    const { table, column } = own.get(o) ?? { table: '?', column: '?' };
    const f = shared.get(table) ?? { table, cause: 'large_object_shared', rows: 0, columns: [] };
    shared.set(table, {
      ...f,
      rows: (f.rows ?? 0) + 1,
      columns: [...new Set([...(f.columns ?? []), column])].sort(),
    });
  }
  return { hers, shared: [...shared.values()], blind };
}

/** Pages an object takes when it has no holes. Null: this role may not open it. */
async function pagesOf(client: pg.Client, oid: string): Promise<number | null> {
  await client.query('SAVEPOINT stonekeep_object');
  try {
    // 262144: INV_READ. The end of the object, without its content.
    const r = await client.query<{ n: string }>(
      `SELECT ceil(lo_lseek64(fd, 0, 2) / (current_setting('block_size')::numeric / 4))::text AS n FROM (SELECT lo_open($1::oid, 262144) AS fd OFFSET 0) x`,
      [oid],
    );
    await client.query('RELEASE SAVEPOINT stonekeep_object');
    return Number(r.rows[0]?.n ?? NaN);
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT stonekeep_object');
    return null;
  }
}

/**
 * Are exactly objects of hers gone, whole, and was nothing written? The server counts what changed in its
 * own tables, but not which object it was, and an ordinary role may not read the pages. So the numbers
 * have to fit: as many objects gone as are missing of hers, and as many pages as those had.
 */
export async function onlyHersGone(
  client: pg.Client,
  { hers, blind }: LargeObjects,
  { objects, pages }: LargeChanges,
): Promise<boolean> {
  if (blind || objects.ins + objects.upd + pages.ins + pages.upd > 0) return false;
  const left = await client.query<{ o: string }>(
    'SELECT oid::text AS o FROM pg_largeobject_metadata WHERE oid = ANY ($1::oid[])',
    [`{${[...hers.keys()].join(',')}}`],
  );
  const there = new Set(left.rows.map((r) => r.o));
  const gone = [...hers].filter(([o]) => !there.has(o)).map(([, n]) => n);
  if (gone.length !== objects.del) return false;
  // An object this role may not open counts as no page, so the sum does not fit, which is a rollback. The
  // sum also holds against somebody who deletes pages by hand: a shorter object is seen above already.
  return gone.reduce<number>((sum, n) => sum + (n ?? 0), 0) === pages.del;
}
