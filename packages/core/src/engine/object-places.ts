/**
 * Large objects are files inside the database. A row holds only the number of one, so nothing there looks
 * like data, and the search went past it without a word. The program does not open them, as it does not open
 * a `bytea`: a column whose numbers lead to objects is a place nobody can search. An object that no column
 * of this kind names is one as well; some programs keep the number in a text.
 */
import type pg from 'pg';
import type { ConnectorConfig } from './config.js';
import type { Surroundings } from './scope.js';
import { sqlOf } from './dialect.js';
import { withinTime } from './short-reads.js';

/** Only PostgreSQL has large objects. */
const POSTGRES = sqlOf({});
import { EQ, plainType, q, qt } from './sql.js';
import type { UncoveredTable } from './types.js';

/** The place for objects that no column names, and what it is made of, for a statement about it. */
export const LOOSE = 'pg_catalog.pg_largeobject';
export const LOOSE_FIELDS = [{ name: 'data', type: 'bytea' }];

export interface ObjectColumn {
  table: string;
  column: string;
  /** `any` for an array. */
  as: 'one' | 'any';
}

const holdsObjects = async (client: pg.Client): Promise<boolean> =>
  (await client.query('SELECT 1 FROM pg_largeobject_metadata LIMIT 1')).rows.length > 0;

/** Columns that can name an object, also through a domain. None where the database holds no object. */
export async function objectColumns(
  client: pg.Client,
  around: Surroundings,
): Promise<ObjectColumn[]> {
  if (!(await holdsObjects(client))) return [];
  const r = await client.query<{ s: string; t: string; c: string; ty: string }>(
    `SELECT x.s, x.t, x.c, x.ty FROM (
       SELECT n.nspname::text AS s, c.relname::text AS t, a.attname::text AS c, a.attnum AS i, ${plainType('a.atttypid', '-1')} AS ty
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_') x
      WHERE x.ty ~ '^(oid|(.*[.])?lo)(\\[\\])?$' ORDER BY 1, 2, x.i`,
  );
  const keyOf = new Map(
    [...around.relations].flatMap(([key, rel]) =>
      rel.partition ? [] : [[JSON.stringify([rel.schema, rel.name]), key] as const],
    ),
  );
  return r.rows.flatMap((x): ObjectColumn[] => {
    const table = keyOf.get(JSON.stringify([x.s, x.t]));
    return table === undefined
      ? []
      : [{ table, column: x.c, as: x.ty.endsWith('[]') ? 'any' : 'one' }];
  });
}

export async function objectPlaces(
  client: pg.Client,
  around: Surroundings,
  config: ConnectorConfig,
  /** Tables whose rows have a clear owner: a file goes with its row, and the plan says so. */
  known: { has(table: string): boolean },
  /** The moment the whole search of this run ends. */
  end: number,
): Promise<UncoveredTable[]> {
  const out: UncoveredTable[] = [];
  const add = (table: string, column: string, why: 'type' | 'no_rights' | 'time'): void => {
    const here = out.find((u) => u.table === table && u.why === why);
    if (here) here.columns = [...(here.columns ?? []), column];
    else out.push({ table, reason: 'not_searched', columns: [column], why });
  };
  const { statementTimeoutMs } = config.connection;
  const late: UncoveredTable = { table: LOOSE, reason: 'not_searched', why: 'time' };
  // One row of the catalog, so it does not take from the time of the search: a database without objects must
  // not be asked about them because a table was slow.
  const some = await withinTime(
    client,
    POSTGRES,
    Date.now() + statementTimeoutMs,
    statementTimeoutMs,
    holdsObjects,
  );
  if (some === undefined) return [late];
  if (!some) return [];
  const columns = await objectColumns(client, around);
  const same = (c: ObjectColumn): string =>
    c.as === 'any'
      ? `m.oid ${EQ} ANY (t.${q(c.column)}::oid[])`
      : `m.oid ${EQ} t.${q(c.column)}::oid`;
  const at = (c: ObjectColumn): string => {
    const rel = around.relations.get(c.table);
    return qt(rel?.schema ?? '', rel?.name ?? '');
  };
  const read: ObjectColumn[] = [];
  for (const c of columns) {
    const rel = around.relations.get(c.table);
    const answered =
      config.tables[c.table]?.exclude === true ||
      config.tables[c.table]?.notSearched.some((n) => n.column === c.column) === true;
    if (rel?.readable !== true || rel.rowSecurity) {
      if (!answered && rel?.extension !== true) add(c.table, c.column, 'no_rights');
      continue;
    }
    read.push(c);
    if (answered || known.has(c.table)) continue;
    const r = await withinTime(client, POSTGRES, end, statementTimeoutMs, (reader) =>
      reader.query(`SELECT 1 FROM ${at(c)} t JOIN pg_largeobject_metadata m ON ${same(c)} LIMIT 1`),
    );
    if (r === undefined) add(c.table, c.column, 'time');
    else if (r.rows.length > 0) add(c.table, c.column, 'type');
  }
  const loose = await withinTime(client, POSTGRES, end, statementTimeoutMs, (reader) =>
    reader.query(
      `SELECT 1 FROM pg_largeobject_metadata m${read
        .map(
          (c, i) =>
            `${i === 0 ? ' WHERE' : ' AND'} NOT EXISTS (SELECT 1 FROM ${at(c)} t WHERE ${same(c)})`,
        )
        .join('')} LIMIT 1`,
    ),
  );
  // Without an answer nobody can say that every object has its row, and nobody may be offered to say so.
  if (loose === undefined) out.push(late);
  else if (loose.rows.length > 0)
    out.push({
      table: LOOSE,
      reason: 'not_searched',
      columns: LOOSE_FIELDS.map((f) => f.name),
      why: 'objects',
    });
  return out;
}
