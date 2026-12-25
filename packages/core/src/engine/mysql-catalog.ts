/**
 * What MySQL and MariaDB say about their tables. `information_schema` hides everything this login has
 * no right to, without a word, so `mysql-proof.ts` checks the rights first.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { Catalog, ForeignKeyInfo, TableInfo } from './catalog.js';
import { StonekeepError } from '../errors.js';
import type { ConnectorConfig } from './config.js';
import type { Dialect, Identity } from './dialect.js';
import { matchesMaria, mysqlFragments, phoneOfWith } from './mysql-sql.js';
import { isLocal } from './mysql-triggers.js';
import { farKey, type FarKey } from './links.js';
import type { Relation, Surroundings } from './scope.js';
import type { PlaceRow } from './account.js';
import type { Guard } from './settle.js';
import type { RunNote } from './types.js';
import { q } from './sql.js';

/** Which databases to read, as a condition on a column with the name of one. */
type Which = (column: string) => string;
/**
 * MariaDB compares names in `information_schema` without case and accents, so `sklep` would also bring the
 * tables of `Sklep`. The plain comparison stays in front: with it the server opens only this database.
 */
export const exactName = (column: string, value: string): string =>
  `(${column} = ${value} AND CAST(${column} AS BINARY) = CAST(${value} AS BINARY))`;
const only =
  (schema: string): Which =>
  (column) =>
    exactName(column, `'${schema.replaceAll("'", "''")}'`);
/** Rows in an order that does not depend on how the server compares names. */
const inOrder = (rows: readonly unknown[]): string[] => rows.map((r) => JSON.stringify(r)).sort();
/** Letter by letter as well: `sýs` is a database of somebody, and MariaDB would leave it out with `sys`. */
export const ofUsers: Which = (column) =>
  `CAST(${column} AS BINARY) NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')`;

/** The names the engine knows, which are those of PostgreSQL. */
function typeName(column: { type: string; full: string; json: boolean }): string {
  const { type } = column;
  if (column.json) return 'json';
  if (/^tinyint\(1\)/.test(column.full)) return 'bool';
  if (/^(?:tiny|medium|long)?text$/.test(type)) return 'text';
  if (/^(?:(?:tiny|medium|long)?blob|(?:var)?binary)$/.test(type)) return 'bytea';
  return TYPES[type] ?? type;
}
const TYPES: Readonly<Record<string, string>> = {
  char: 'bpchar',
  tinyint: 'int2',
  smallint: 'int2',
  year: 'int2',
  mediumint: 'int4',
  int: 'int4',
  bigint: 'int8',
  decimal: 'numeric',
  float: 'float4',
  double: 'float8',
  datetime: 'timestamp',
  timestamp: 'timestamptz',
  inet4: 'inet',
  inet6: 'inet',
};

interface ColumnRow {
  s: string;
  t: string;
  c: string;
  type: string;
  full: string;
  nullable: string;
  length: string | null;
  extra: string;
  expression: string | null;
  rights: string;
  engine: string;
}

/**
 * Each list is read on its own and put together here: MariaDB opens every table again for every row of
 * a join inside `information_schema`, which took more than a minute in a shop with 276 tables.
 */
async function readColumns(client: pg.Client, which: Which): Promise<ColumnRow[]> {
  const tables = await client.query<{ s: string; t: string; e: string | null }>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, ENGINE AS e FROM information_schema.TABLES
      WHERE TABLE_TYPE IN ('BASE TABLE', 'SYSTEM VERSIONED') AND ${which('TABLE_SCHEMA')}`,
  );
  const real = new Map(tables.rows.map(({ s, t, e }) => [JSON.stringify([s, t]), e ?? '']));
  const columns = await client.query<Omit<ColumnRow, 'engine'>>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type, COLUMN_TYPE AS full,
            IS_NULLABLE AS nullable, CHARACTER_MAXIMUM_LENGTH AS length, EXTRA AS extra,
            GENERATION_EXPRESSION AS expression, PRIVILEGES AS rights
       FROM information_schema.COLUMNS WHERE ${which('TABLE_SCHEMA')}
      ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  );
  return columns.rows.flatMap((r) => {
    const engine = real.get(JSON.stringify([r.s, r.t]));
    return engine === undefined ? [] : [{ ...r, engine }];
  });
}

/** MariaDB keeps JSON in a text column with a CHECK. */
const jsonColumns = (checks: readonly { t: string; clause: string }[]): ReadonlySet<string> =>
  new Set(
    checks.flatMap(({ t, clause }) => {
      const c = /^\(?json_valid\([`"]([^`"]+)[`"]\)\)?$/i.exec(clause)?.[1];
      return c === undefined ? [] : [JSON.stringify([t, c])];
    }),
  );

const readChecks = async (
  client: pg.Client,
  schema: string,
): Promise<{ t: string; name: string; clause: string }[]> =>
  (
    await client.query<{ t: string; name: string; clause: string }>(
      (await isMaria(client))
        ? `SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS name, CHECK_CLAUSE AS clause
             FROM information_schema.CHECK_CONSTRAINTS WHERE ${exactName('CONSTRAINT_SCHEMA', '$1')}`
        : `SELECT k.TABLE_NAME AS t, c.CONSTRAINT_NAME AS name, c.CHECK_CLAUSE AS clause
         FROM information_schema.CHECK_CONSTRAINTS c
         JOIN information_schema.TABLE_CONSTRAINTS k
           ON k.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND k.CONSTRAINT_TYPE = 'CHECK'
        WHERE ${exactName('c.CONSTRAINT_SCHEMA', '$1')}`,
      [schema],
    )
  ).rows.map((r) => ({
    ...r,
    // MySQL escapes the whole text once more, and this session has no escapes in texts.
    clause: /\\'/.test(r.clause)
      ? r.clause.replace(/\\([\s\S])/g, '$1').replaceAll("\\'", "''")
      : r.clause,
  }));

export const isMaria = async (client: pg.Client): Promise<boolean> =>
  /mariadb/i.test((await client.query<{ v: string }>('SELECT VERSION() AS v')).rows[0]?.v ?? '');

interface Key {
  name: string;
  s: string;
  t: string;
  columns: string[];
  rs: string;
  rt: string;
  refColumns: string[];
  onDelete: string;
  onUpdate: string;
}

const CODES: Readonly<Record<string, string>> = {
  CASCADE: 'c',
  'SET NULL': 'n',
  'SET DEFAULT': 'd',
  RESTRICT: 'r',
  'NO ACTION': 'a',
};

async function readKeys(client: pg.Client, which: Which): Promise<Key[]> {
  const rules = await client.query<Record<'s' | 't' | 'name' | 'd' | 'u', string>>(
    `SELECT CONSTRAINT_SCHEMA AS s, TABLE_NAME AS t, CONSTRAINT_NAME AS name, DELETE_RULE AS d, UPDATE_RULE AS u
       FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE ${which('CONSTRAINT_SCHEMA')}`,
  );
  const keys = new Map<string, Key>(
    rules.rows.map(({ s, t, name, d, u }) => [
      JSON.stringify([s, t, name]),
      {
        ...{ name, s, t, rs: '', rt: '', columns: [], refColumns: [] },
        onDelete: CODES[d] ?? 'a',
        onUpdate: CODES[u] ?? 'a',
      },
    ]),
  );
  if (keys.size === 0) return [];
  const columns = await client.query<Record<'s' | 't' | 'name' | 'c' | 'rs' | 'rt' | 'rc', string>>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, CONSTRAINT_NAME AS name, COLUMN_NAME AS c,
            REFERENCED_TABLE_SCHEMA AS rs, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE REFERENCED_TABLE_NAME IS NOT NULL AND ${which('TABLE_SCHEMA')}
      ORDER BY TABLE_SCHEMA, TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
  );
  for (const { s, t, name, c, rs, rt, rc } of columns.rows) {
    const key = keys.get(JSON.stringify([s, t, name]));
    if (!key) continue;
    Object.assign(key, { rs, rt });
    key.columns.push(c);
    key.refColumns.push(rc);
  }
  return [...keys.values()].sort((a, b) =>
    JSON.stringify([a.s, a.t, a.name]) < JSON.stringify([b.s, b.t, b.name]) ? -1 : 1,
  );
}

/** Columns that name one row: the primary key, else a unique index without prefixes and NULLs. */
async function readIdentities(
  client: pg.Client,
  catalog: Catalog,
): Promise<ReadonlyMap<string, Identity>> {
  const schemas = new Set([
    catalog.schema,
    ...[...(catalog.far?.values() ?? [])].map((f) => f.schema),
  ]);
  const r = await client.query<
    Record<'s' | 't' | 'i', string> & Record<'c' | 'part', string | null>
  >(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, INDEX_NAME AS i, COLUMN_NAME AS c, SUB_PART AS part
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA IN $1 AND NON_UNIQUE = 0
      ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME = 'PRIMARY' DESC, INDEX_NAME, SEQ_IN_INDEX`,
    [[...schemas]],
  );
  const out = new Map<string, Identity>();
  for (const [name, table] of catalog.tables) {
    const place = catalog.far?.get(name) ?? { schema: catalog.schema, name };
    const here = r.rows.filter((x) => x.s === place.schema && x.t === place.name);
    const typeOf = (c: string): string => {
      const type = table.columns.find((x) => x.name === c)?.udtName ?? '';
      if (/^(?:int[248]|numeric|bool)$/.test(type)) return 'digits';
      if (type === 'bytea') return 'bytes';
      // The text of these is not the value itself.
      return /^(?:float[48]|bit|json)$|geo|point|polygon|line/.test(type) ? 'unsafe' : 'text';
    };
    const indexes = [...new Set(here.map((x) => x.i))];
    const usable = indexes.find((i) =>
      here
        .filter((x) => x.i === i)
        .every(
          ({ c, part }) =>
            c !== null &&
            part === null &&
            typeOf(c) !== 'unsafe' &&
            table.columns.find((x) => x.name === c)?.nullable === false,
        ),
    );
    const columns = here.flatMap((x) => (x.i === usable && x.c !== null ? [x.c] : []));
    out.set(
      name,
      usable === undefined
        ? { columns: table.columns.map((c) => q(c.name)), types: ['digest'], lasting: false }
        : { columns: columns.map(q), types: columns.map(typeOf), lasting: usable === 'PRIMARY' },
    );
  }
  return out;
}

async function readGuards(client: pg.Client, schema: string): Promise<Guard[]> {
  const unique = await client.query<{ t: string; i: string; c: string | null }>(
    `SELECT TABLE_NAME AS t, INDEX_NAME AS i, COLUMN_NAME AS c FROM information_schema.STATISTICS
      WHERE ${exactName('TABLE_SCHEMA', '$1')} AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
      ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    [schema],
  );
  const guards = new Map<string, Guard>();
  for (const { t, i, c } of unique.rows) {
    const id = JSON.stringify([t, i]);
    const guard = guards.get(id) ?? { table: t, name: i, columns: [] };
    if (c !== null) guard.columns.push(c);
    guards.set(id, guard);
  }
  return [
    ...(await readChecks(client, schema)).map(({ t, name, clause }) => ({
      table: t,
      name,
      columns: [...clause.matchAll(/[`"]([^`"]+)[`"]/g)].map((m) => m[1] ?? ''),
      check: clause,
    })),
    ...guards.values(),
  ];
}

/** Keys from one database into another that this login sees. */
const readFarKeys = async (client: pg.Client): Promise<FarKey[]> =>
  (await readKeys(client, ofUsers))
    .filter((k) => k.s !== k.rs)
    .map(({ name, s, t, rs, rt, columns, refColumns }) => ({
      ...{ n: name, s, t, rs, rt },
      ...{ c: JSON.stringify(columns), rc: JSON.stringify(refColumns) },
    }));

/** A warning of MariaDB: the pattern reached a limit, and the answer "no" means nothing. */
export const REGEX_LIMIT = 1139;
/** The statement took too long (both servers), or the pattern did. */
const TOO_LONG = new Set([REGEX_LIMIT, 1969, 3024, 3698, 3699]);

type MapValue<M> = M extends ReadonlyMap<unknown, infer V> ? V : never;

/** Every column of every table and view, read apart from what the search walks through. */
async function readPlaces(client: pg.Client): Promise<PlaceRow[]> {
  const kinds = await client.query<{ s: string; t: string; k: string; e: string | null }>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, TABLE_TYPE AS k, ENGINE AS e FROM information_schema.TABLES
      WHERE ${ofUsers('TABLE_SCHEMA')}`,
  );
  const kindOf = new Map(
    kinds.rows.map(({ s, t, k, e }) => [
      JSON.stringify([s, t]),
      /view/i.test(k) ? 'v' : isLocal(e ?? '') ? 'r' : 'f',
    ]),
  );
  const columns = await client.query<
    Record<'s' | 't' | 'c' | 'type' | 'full', string> & { expression: string | null }
  >(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type, COLUMN_TYPE AS full,
            GENERATION_EXPRESSION AS expression
       FROM information_schema.COLUMNS WHERE ${ofUsers('TABLE_SCHEMA')}
      ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  );
  return columns.rows.map(({ s, t, c, type, full, expression }) => ({
    // No table here is made of parts on other servers, and no column names a large object: a BLOB is in its row.
    ...{ s, t, c, p: 'false', d: 'false', e: 'false', o: 'false' },
    k: kindOf.get(JSON.stringify([s, t])) ?? 'r',
    ty: typeName({ type, full, json: false }),
    g: String((expression ?? '') !== ''),
  }));
}

/** A row that another transaction holds: MySQL (NOWAIT) and MariaDB (NOWAIT is a wait of no time). */
const HELD = new Set([3572, 1205]);

/**
 * A plain read first: a row that is committed says no lock is needed. Without one, a locking read that does not
 * wait: the transaction of a deletion reads with READ COMMITTED, where InnoDB locks no gap, so on such a table
 * it meets only a row that somebody wrote and has not committed, and ends at once there. Then the table is not
 * empty. MariaDB rolls the whole transaction back on that error where `innodb_rollback_on_timeout` is on: there
 * nothing is asked, and the table is not called empty.
 */
async function emptyHere(client: pg.Client, at: string): Promise<boolean> {
  if (((await client.query(`SELECT 1 FROM ${at} LIMIT 1`)).rowCount ?? 0) > 0) return false;
  const maria = await isMaria(client);
  if (maria) {
    const [r] = (await client.query<{ v: string }>('SELECT @@innodb_rollback_on_timeout AS v'))
      .rows;
    if (r?.v !== '0') return false;
  }
  const session = client as unknown as { mayEnd: ReadonlySet<number> };
  const was = session.mayEnd;
  session.mayEnd = new Set([...was, ...HELD]);
  try {
    const lock = maria ? 'LOCK IN SHARE MODE NOWAIT' : 'FOR SHARE NOWAIT';
    return ((await client.query(`SELECT 1 FROM ${at} LIMIT 1 ${lock}`)).rowCount ?? 0) === 0;
  } catch (error) {
    if (HELD.has((error as { errno?: number }).errno ?? 0)) return false;
    throw error;
  } finally {
    session.mayEnd = was;
  }
}

/** The transaction goes on after such an error: only the statement ends. Both servers were asked. */
async function withinTime<T>(
  client: pg.Client,
  limit: number,
  usual: number,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const session = client as unknown as { mayEnd: ReadonlySet<number> };
  const maria = await isMaria(client);
  const set = (ms: number): Promise<unknown> =>
    client.query(
      maria
        ? `SET SESSION max_statement_time = ${ms / 1000}`
        : `SET SESSION max_execution_time = ${ms}`,
    );
  await set(Math.max(1, Math.floor(limit)));
  session.mayEnd = TOO_LONG;
  try {
    return await work();
  } catch (error) {
    if (TOO_LONG.has((error as { errno?: number }).errno ?? 0)) return undefined;
    throw error;
  } finally {
    session.mayEnd = new Set();
    await set(usual).catch(() => undefined);
  }
}

export const mysql: Dialect = {
  ...mysqlFragments,
  other: {
    ...mysqlFragments.other,
    identities: readIdentities,
    guards: readGuards,
    introspect: (client, schema) => introspectMysql(client, schema),
    farKeys: readFarKeys,
    withinTime,
    emptyHere,
    unique: async (client, schema) => {
      const { rows } = await client.query<
        Record<'t' | 'i', string> & Record<'c' | 'part', string | null>
      >(
        `SELECT TABLE_NAME AS t, INDEX_NAME AS i, COLUMN_NAME AS c, SUB_PART AS part
           FROM information_schema.STATISTICS WHERE ${exactName('TABLE_SCHEMA', '$1')} AND NON_UNIQUE = 0`,
        [schema],
      );
      // Grouped here: the server would put the indexes of `Klienci` and `klienci` together.
      const size = new Map<string, number>();
      const key = (r: { t: string; i: string }): string => JSON.stringify([r.t, r.i]);
      for (const r of rows) size.set(key(r), (size.get(key(r)) ?? 0) + 1);
      return rows.flatMap((r) =>
        size.get(key(r)) === 1 && r.c !== null && r.part === null ? [{ t: r.t, c: r.c }] : [],
      );
    },
    places: readPlaces,
  },
};

export const mariadb: Dialect = {
  ...mysql,
  matches: matchesMaria,
  ...(mysql.other ? { other: { ...mysql.other, phoneOf: phoneOfWith((n) => `\\${n}`) } } : {}),
};

/** Tables, columns, primary keys and foreign keys of one database. Never reads table data. */
export async function introspectMysql(client: pg.Client, schema: string): Promise<Catalog> {
  const json = jsonColumns(await readChecks(client, schema));
  const tables = new Map<string, TableInfo>();
  const stored = new Set<string>();
  for (const r of await readColumns(client, only(schema))) {
    if (!isLocal(r.engine)) {
      stored.add(r.t);
      continue;
    }
    // The server shows a column that this login may only change. Reading it would end the whole run, so it is
    // left out here and named as a place nobody could look into.
    if (!r.rights.includes('select')) continue;
    const table = tables.get(r.t) ?? { name: r.t, columns: [], primaryKey: [] };
    tables.set(r.t, table);
    table.columns.push({
      name: r.c,
      dataType: r.type,
      udtName: typeName({ ...r, json: json.has(JSON.stringify([r.t, r.c])) }),
      nullable: r.nullable === 'YES',
      maxLength: r.length === null ? null : Number(r.length),
      identity: r.extra.includes('auto_increment') ? 'BY DEFAULT' : null,
      generated: (r.expression ?? '') !== '',
    });
  }
  const primary = await client.query<{ t: string; c: string }>(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.STATISTICS
      WHERE ${exactName('TABLE_SCHEMA', '$1')} AND INDEX_NAME = 'PRIMARY' ORDER BY SEQ_IN_INDEX`,
    [schema],
  );
  for (const { t, c } of primary.rows) tables.get(t)?.primaryKey.push(c);
  // What cannot be there twice, the primary key included: a number that two people share is hers only with
  // the rest of such a key (`besideOf`). An index with a part that is an expression says nothing of a column.
  const unique = await client.query<{ t: string; i: string; c: string | null }>(
    `SELECT TABLE_NAME AS t, INDEX_NAME AS i, COLUMN_NAME AS c FROM information_schema.STATISTICS
      WHERE ${exactName('TABLE_SCHEMA', '$1')} AND NON_UNIQUE = 0 ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    [schema],
  );
  const indexes = new Map<string, { t: string; columns: (string | null)[] }>();
  for (const { t: table, i, c } of unique.rows) {
    const id = JSON.stringify([table, i]);
    const index = indexes.get(id) ?? { t: table, columns: [] };
    index.columns.push(c);
    indexes.set(id, index);
  }
  for (const { t: table, columns } of indexes.values()) {
    const info = tables.get(table);
    const named = columns.filter((c): c is string => c !== null);
    if (info && named.length === columns.length) info.unique = [...(info.unique ?? []), named];
  }
  const keys = await readKeys(client, only(schema));
  const sql = (await isMaria(client)) ? mariadb : mysql;
  const outside = keys
    .filter((k) => k.rs !== schema && tables.has(k.t))
    .map(({ t, columns }) => ({ table: t, columns }));
  const foreignKeys = keys
    .filter((k) => k.rs === schema && tables.has(k.t) && tables.has(k.rt))
    .map(({ name, t, columns, rt, refColumns, onDelete, onUpdate }): ForeignKeyInfo => ({
      ...{ name, table: t, columns, refTable: rt, refColumns, onDelete, onUpdate },
      source: 'database',
    }));
  return {
    ...{ schema, tables, foreignKeys, sql },
    ...(outside.length > 0 ? { outside } : {}),
    ...(stored.size > 0 ? { stored } : {}),
  };
}

/**
 * The same for this schema before and after: nobody changed a table meanwhile. `CREATE_TIME` also
 * changes when a table was dropped and made again under its name.
 */
export async function schemaMarkMysql(client: pg.Client, schema: string): Promise<string> {
  const parts: unknown[] = [];
  for (const text of [
    `/* schema mark */ SELECT TABLE_NAME AS t, CREATE_TIME AS at FROM information_schema.TABLES WHERE ${exactName('TABLE_SCHEMA', '$1')} AND TABLE_TYPE <> 'VIEW'`,
    `SELECT TABLE_NAME AS t, ORDINAL_POSITION AS o, COLUMN_NAME AS c, COLUMN_TYPE AS y, IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE ${exactName('TABLE_SCHEMA', '$1')}`,
    `SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS k, REFERENCED_TABLE_NAME AS r, DELETE_RULE AS d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE ${exactName('CONSTRAINT_SCHEMA', '$1')}`,
    `SELECT EVENT_OBJECT_TABLE AS t, TRIGGER_NAME AS g, ACTION_ORDER AS o, CREATED AS at, ACTION_TIMING AS w, EVENT_MANIPULATION AS e, ACTION_STATEMENT AS b, SQL_MODE AS m FROM information_schema.TRIGGERS WHERE ${exactName('TRIGGER_SCHEMA', '$1')}`,
  ])
    parts.push(inOrder((await client.query(text, [schema])).rows));
  parts.push(await codeMark(client));
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/**
 * The config with the names of tables as the server has them. With `lower_case_table_names` 1 or 2 it finds
 * `Klienci` under `klienci`, and so must we; with 0 those are two tables, and nothing is touched.
 */
export async function namesOfServer(
  client: pg.Client,
  config: ConnectorConfig,
): Promise<ConnectorConfig> {
  const [r] = (await client.query<{ n: string }>('SELECT @@lower_case_table_names AS n')).rows;
  if (r?.n !== '1' && r?.n !== '2') return config;
  const { rows } = await client.query<{ s: string; t: string }>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t FROM information_schema.TABLES WHERE ${ofUsers('TABLE_SCHEMA')}`,
  );
  const own = config.connection.schema.toLowerCase();
  const schema = rows.find((x) => x.s.toLowerCase() === own)?.s ?? config.connection.schema;
  const real = new Map(
    rows.flatMap(({ s, t }) => [
      [`${s}.${t}`.toLowerCase(), `${s}.${t}`] as const,
      ...(s === schema ? [[t.toLowerCase(), t] as const] : []),
    ]),
  );
  const named = (name: string): string => real.get(name.toLowerCase()) ?? name;
  /** `Klienci.id` */
  const column = (reference: string): string => {
    const dot = reference.lastIndexOf('.');
    return dot < 0 ? reference : `${named(reference.slice(0, dot))}${reference.slice(dot)}`;
  };
  const keys = <T>(record: Readonly<Record<string, T>>, where: string): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [name, value] of Object.entries(record)) {
      if (Object.hasOwn(out, named(name)))
        throw new StonekeepError(
          'CONFIG',
          `${where}: "${name}" is there twice, only in another case`,
        );
      out[named(name)] = value;
    }
    return out;
  };
  return {
    ...config,
    connection: { ...config.connection, schema },
    subject: { ...config.subject, table: named(config.subject.table) },
    tables: Object.fromEntries(
      Object.entries(keys(config.tables, 'tables')).map(([name, table]) => [
        name,
        {
          ...table,
          foreignKeys: table.foreignKeys.map((fk) => ({
            ...fk,
            references: Array.isArray(fk.references)
              ? fk.references.map(column)
              : column(fk.references),
          })),
        },
      ]),
    ),
    unrelatedTables: keys(config.unrelatedTables, 'unrelatedTables'),
    retentionApprovals: config.retentionApprovals.map((a) => {
      const [, kind = '', table = a.resource] = /^(trigger-table:)(.+)$/.exec(a.resource) ?? [];
      return a.connector === 'postgres' ? { ...a, resource: `${kind}${named(table)}` } : a;
    }),
  };
}

/** Every database this login sees, but the empty `test` that MariaDB shows to everybody. */
export async function readDatabases(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ n: string }>(
    `SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE ${ofUsers('SCHEMA_NAME')}
        AND (SCHEMA_NAME <> 'test' OR EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'test'))`,
  );
  return rows.map((r) => r.n).sort();
}

/** What works on this server by itself or writes down what is asked, for a sentence beside the plan. */
export async function readNotes(client: pg.Client, schema: string): Promise<RunNote[]> {
  const events = await client.query<{ n: string }>(
    `SELECT EVENT_NAME AS n FROM information_schema.EVENTS WHERE ${exactName('EVENT_SCHEMA', '$1')} AND STATUS = 'ENABLED' ORDER BY EVENT_NAME`,
    [schema],
  );
  const [logs] = (
    await client.query<Record<'all' | 'slow' | 'bin', string>>(
      'SELECT @@GLOBAL.general_log AS "all", @@GLOBAL.slow_query_log AS "slow", @@GLOBAL.log_bin AS "bin"',
    )
  ).rows;
  return [
    ...events.rows.map(({ n }): RunNote => ({ kind: 'event', name: n })),
    ...(logs?.all === '1' ? [{ kind: 'general_log' as const }] : []),
    ...(logs?.slow === '1' ? [{ kind: 'slow_log' as const }] : []),
    ...(logs?.bin === '1' ? [{ kind: 'binary_log' as const }] : []),
  ];
}

/**
 * A mark of every view and routine this login sees: the text, and for a routine whose text it may not read
 * the moment of its last change.
 */
export async function codeMark(client: pg.Client): Promise<string> {
  const parts: unknown[] = [];
  for (const text of [
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS n, VIEW_DEFINITION AS b, SECURITY_TYPE AS y FROM information_schema.VIEWS
      WHERE ${ofUsers('TABLE_SCHEMA')}`,
    `SELECT ROUTINE_SCHEMA AS s, ROUTINE_NAME AS n, ROUTINE_TYPE AS y, ROUTINE_DEFINITION AS b, SQL_MODE AS m,
            CREATED AS c, LAST_ALTERED AS a
       FROM information_schema.ROUTINES WHERE ${ofUsers('ROUTINE_SCHEMA')}`,
  ])
    parts.push(inOrder((await client.query(text)).rows));
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Every database this login sees, like every schema of PostgreSQL. */
export async function readSurroundingsMysql(
  client: pg.Client,
  schema: string,
): Promise<Surroundings> {
  const all = await readColumns(client, ofUsers);
  const here = new Set(all.filter((r) => r.s === schema).map((r) => r.t));
  const key = (s: string, t: string): string =>
    s === schema ? t : farKey(s, t, (k) => here.has(k));
  const relations = new Map<string, Relation>();
  /** FEDERATED, CONNECT, Spider: a search would fetch every row over the network, and no rollback reaches there. */
  const stored = new Map<string, MapValue<Surroundings['stored']>>();
  for (const r of all) {
    const field = { name: r.c, type: typeName({ ...r, json: false }) };
    if (!isLocal(r.engine)) {
      const far = stored.get(key(r.s, r.t));
      stored.set(key(r.s, r.t), {
        ...{ schema: r.s, name: r.t, kind: 'foreign table', populated: true, extension: false },
        readable: (far?.readable ?? true) && r.rights.includes('select'),
        fields: [...(far?.fields ?? []), field],
      });
      continue;
    }
    const old = relations.get(key(r.s, r.t));
    relations.set(key(r.s, r.t), {
      ...{ schema: r.s, name: r.t, rowSecurity: false, partition: false, heirs: [] },
      extension: false,
      readable: (old?.readable ?? true) && r.rights.includes('select'),
      columns: [...(old?.columns ?? []), r.c],
      fields: [...(old?.fields ?? []), field],
      required: [...(old?.required ?? []), ...(r.nullable === 'NO' ? [r.c] : [])],
    });
  }
  const texts = await codeMark(client);
  const triggers = await client.query<Record<'s' | 't' | 'n' | 'e' | 'w' | 'b' | 'm', string>>(
    `SELECT EVENT_OBJECT_SCHEMA AS s, EVENT_OBJECT_TABLE AS t, TRIGGER_NAME AS n, EVENT_MANIPULATION AS e,
            ACTION_TIMING AS w, ACTION_STATEMENT AS b, SQL_MODE AS m
       FROM information_schema.TRIGGERS WHERE ${ofUsers('EVENT_OBJECT_SCHEMA')}
      ORDER BY EVENT_OBJECT_SCHEMA, EVENT_OBJECT_TABLE, TRIGGER_NAME`,
  );
  return {
    relations,
    foreignKeys: (await readKeys(client, ofUsers)).map((k) => ({
      child: key(k.s, k.t),
      parent: key(k.rs, k.rt),
      ...{ columns: k.columns, refColumns: k.refColumns },
      ...{ onDelete: k.onDelete, onUpdate: k.onUpdate },
    })),
    triggers: triggers.rows.map(({ s, t, n, e, w, b, m }) => ({
      table: key(s, t),
      name: n,
      onDelete: e === 'DELETE',
      onUpdate: e === 'UPDATE',
      notifies: false,
      // With the views and functions it can reach: the plan of a person is one about them too.
      definition: createHash('sha256')
        .update(JSON.stringify([e, w, b, m, texts]))
        .digest('hex'),
    })),
    materialized: [],
    stored,
  };
}
