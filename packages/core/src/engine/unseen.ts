/**
 * What a trigger can do besides changing rows. The counters of the server show every change of its own
 * system tables too, so TRUNCATE, DDL and large objects are seen before COMMIT. What leaves the database
 * is not: see `ways-out.ts`.
 */
import type pg from 'pg';

/** Changes this transaction made to the system tables, by their names. */
export interface Counts {
  ins: number;
  upd: number;
  del: number;
}
export type SystemChanges = ReadonlyMap<string, Counts>;
/** What happened to large objects: the list of them, and the pages with their content. */
export interface LargeChanges {
  objects: Counts;
  pages: Counts;
}

export async function readSystemChanges(client: pg.Client): Promise<SystemChanges> {
  const r = await client.query<Record<'t' | 'ins' | 'upd' | 'del', string>>(
    `SELECT relname::text AS t, n_tup_ins::text AS ins, n_tup_upd::text AS upd, n_tup_del::text AS del
       FROM pg_stat_xact_all_tables
      WHERE schemaname = 'pg_catalog' AND n_tup_ins + n_tup_upd + n_tup_del > 0`,
  );
  return new Map(
    r.rows.map((x) => [x.t, { ins: Number(x.ins), upd: Number(x.upd), del: Number(x.del) }]),
  );
}

/** Where an unlinked or rewritten large object shows, with what goes along with it. */
const LARGE_OBJECTS = new Set(['pg_largeobject', 'pg_largeobject_metadata']);
const ALONG = new Set([
  'pg_depend',
  'pg_shdepend',
  'pg_description',
  'pg_init_privs',
  'pg_seclabel',
]);

/**
 * What else than rows changed: names of tables where they can be told, otherwise the system table. A
 * temporary table that a trigger makes for itself is nobody's loss.
 */
export async function otherChanges(
  client: pg.Client,
  before: SystemChanges,
  /** Only the large objects of the rows that go are gone, and nothing else about any of them. */
  onlyHers: (changes: LargeChanges) => Promise<boolean>,
): Promise<string[]> {
  const changed = [...(await readSystemChanges(client))].flatMap(([table, now]) => {
    const old = before.get(table);
    const d = {
      table,
      ins: now.ins - (old?.ins ?? 0),
      upd: now.upd - (old?.upd ?? 0),
      del: now.del - (old?.del ?? 0),
    };
    return d.ins + d.upd + d.del > 0 ? [d] : [];
  });
  const large = changed.filter((c) => LARGE_OBJECTS.has(c.table));
  const rest = changed.filter(
    (c) => !LARGE_OBJECTS.has(c.table) && !(large.length > 0 && ALONG.has(c.table)),
  );
  const of = (t: string): Counts => large.find((c) => c.table === t) ?? { ins: 0, upd: 0, del: 0 };
  const out =
    large.length > 0 &&
    !(await onlyHers({ objects: of('pg_largeobject_metadata'), pages: of('pg_largeobject') }))
      ? ['large objects']
      : [];
  if (rest.length === 0) return out;
  // This connection reads every value as text, also true and false.
  // Rows of the catalog that this very transaction wrote: visible, and their writer is not done yet.
  const own = (x: string): string =>
    `CASE WHEN age(${x}.xmin) <= 0 THEN txid_status(txid_current() - age(${x}.xmin)) = 'in progress' ELSE false END`;
  const r = await client.query<{ name: string; temp: string }>(
    `SELECT concat_ws('.', nullif(n.nspname, current_schema()), c.relname) AS name, (n.nspname ~ '^pg_(temp|toast)')::text AS temp
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${own('c')}
     UNION ALL
     SELECT concat_ws('.', nullif(n.nspname, current_schema()), p.proname) || '()', 'false'
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${own('p')}`,
  );
  const names = [...new Set(r.rows.filter((x) => x.temp !== 'true').map((x) => x.name))].sort();
  const onlyTemporary =
    names.length === 0 &&
    r.rows.length > 0 &&
    rest.every((c) => c.del === 0 && (c.upd === 0 || c.table !== 'pg_proc'));
  if (onlyTemporary) return out;
  return [...out, ...(names.length > 0 ? names : rest.map((c) => c.table).sort())];
}
