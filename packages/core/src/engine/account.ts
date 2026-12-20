/**
 * Every relation and every column of the database, each with what became of it in this run. "Complete" may
 * be said only when nothing is left over. The list comes from `pg_class` and `pg_attribute`, not from what
 * the search walked through: a place that some rule forgot is in it without a state, and that is open.
 */
import type pg from 'pg';
import { canHoldValue, isFile } from './coltypes.js';
import { sqlOf } from './dialect.js';
import type { ToLook } from './looking.js';
import type { UncoveredTable } from './types.js';
import { keysWithoutLink, settledUnrelated } from './unclear-rows.js';

export type ColumnState =
  /** Looked for her values here, row by row. What was found is named elsewhere. */
  | 'searched'
  /** A key: whose the row is, is said by the row it points at. */
  | 'key'
  /** A truth value, a date, a place on a map: no e-mail, phone or number of hers fits in. */
  | 'no_value'
  /** A file in a row whose owner a key names. */
  | 'owned'
  /** The database makes it of other columns of the same row. */
  | 'derived'
  /** A view stores nothing; its tables are in this list. */
  | 'view'
  /** A part of a table that is in this list. */
  | 'partition'
  /** Belongs to an installed extension: its settings, not data of the shop. */
  | 'extension'
  /** A person answered in the config. */
  | 'answered'
  /** Nobody has looked yet. Named under `uncovered`, and the request stays open. */
  | 'open';

export interface LookedAt {
  /** `schema.table`, or only `table` in the schema of the config. */
  table: string;
  columns: { name: string; state: ColumnState }[];
}

/** One column of one table or view, under the names PostgreSQL has for types and kinds. */
export interface PlaceRow {
  s: string;
  t: string;
  k: string;
  p: string;
  e: string;
  c: string;
  ty: string;
  g: string;
}

export async function accountFor(
  client: pg.Client,
  w: ToLook,
  /** Columns that were really searched, by table. */
  searched: ReadonlyMap<string, ReadonlySet<string>>,
  /** What is named as open already, with the columns or for the whole table. */
  open: readonly UncoveredTable[],
): Promise<{ looked: LookedAt[]; left: UncoveredTable[] }> {
  const { other } = sqlOf(w.catalog);
  const read = async (): Promise<PlaceRow[]> =>
    (
      await client.query<PlaceRow>(
        `SELECT n.nspname::text AS s, c.relname::text AS t, c.relkind::text AS k, c.relispartition::text AS p,
            (EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = c.oid AND e.deptype = 'e'))::text AS e,
            a.attname::text AS c, y.typname::text AS ty, (a.attgenerated <> '')::text AS g
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_type y ON y.oid = a.atttypid
      WHERE c.relkind IN ('r', 'p', 'm', 'f', 'v') AND a.attnum > 0 AND NOT a.attisdropped
        AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
      ORDER BY 1, 2, a.attnum`,
      )
    ).rows;
  const { schema } = w.catalog;
  const keyOf = new Map<string, string>();
  for (const [key, rel] of [...w.around.relations, ...w.around.stored])
    keyOf.set(`${rel.schema}\u0000${rel.name}`, key);
  const tables = new Map<string, LookedAt>();
  const left = new Map<string, string[]>();
  for (const x of await (other ? other.places(client) : read())) {
    const table = keyOf.get(`${x.s}\u0000${x.t}`) ?? (x.s === schema ? x.t : `${x.s}.${x.t}`);
    const state = stateOf(w, x, table, searched, open);
    const entry = tables.get(table) ?? { table, columns: [] };
    tables.set(table, entry);
    entry.columns.push({ name: x.c, state: state ?? 'open' });
    if (state === undefined) left.set(table, [...(left.get(table) ?? []), x.c]);
  }
  return {
    looked: [...tables.values()].sort((a, b) => (a.table < b.table ? -1 : 1)),
    left: [...left].map(([table, columns]) => ({
      table,
      reason: 'not_searched',
      columns,
      why: 'unknown',
    })),
  };
}

/** Undefined: no rule says anything about this column. Then nobody may call the request complete. */
function stateOf(
  w: ToLook,
  x: PlaceRow,
  table: string,
  searched: ReadonlyMap<string, ReadonlySet<string>>,
  open: readonly UncoveredTable[],
): ColumnState | undefined {
  const { catalog, config, around } = w;
  if (x.k === 'v') return 'view';
  // A partition is read through its table, also where it lies on another server.
  if (x.p === 'true') return 'partition';
  if (searched.get(table)?.has(x.c) === true) return 'searched';
  if (x.e === 'true') return 'extension';
  const info = catalog.tables.get(table);
  if (
    around.foreignKeys.some((fk) => fk.child === table && fk.columns.includes(x.c)) ||
    catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(x.c))
  )
    return 'key';
  // Compared with her numbers because of its name; what was found or could not be compared is open.
  if (info && keysWithoutLink(catalog, config, table).includes(x.c)) return 'searched';
  if (!canHoldValue(x.ty)) return 'no_value';
  const fields =
    info?.columns ?? around.relations.get(table)?.fields ?? around.stored.get(table)?.fields;
  if (
    config.tables[table]?.exclude === true ||
    // Only where nobody can look: a decision never stands in for a search that is possible.
    ((isFile(x.ty) || x.ty === 'tsvector') &&
      config.tables[table]?.notSearched.some((n) => n.column === x.c) === true) ||
    (fields !== undefined && settledUnrelated(config, table, fields))
  )
    return 'answered';
  if (x.g === 'true') return 'derived';
  if (
    open.some(
      (u) =>
        u.table === table &&
        (u.reason === 'not_searched' || u.reason === 'not_readable') &&
        (u.columns === undefined || u.columns.includes(x.c)),
    )
  )
    return 'open';
  // Nobody here may read it; the run names such tables with the rights of the role.
  if (around.relations.get(table)?.readable === false) return 'open';
  if (isFile(x.ty) || x.ty === 'tsvector') return w.known.has(table) ? 'owned' : undefined;
  return undefined;
}
