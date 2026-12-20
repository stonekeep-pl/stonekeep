/**
 * What MySQL and MariaDB say about their tables. `information_schema` hides everything this login has
 * no right to, without a word, so `mysql-proof.ts` checks the rights first.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { Catalog, ForeignKeyInfo, TableInfo } from './catalog.js';
import type { Dialect, Identity } from './dialect.js';
import { matchesMaria, mysqlFragments } from './mysql-sql.js';
import { farKey, type FarKey } from './links.js';
import type { Relation, Surroundings } from './scope.js';
import type { Guard } from './settle.js';
import { q } from './sql.js';

/** Which databases to read, as a condition on a column with the name of one. */
type Which = (column: string) => string;
const only =
  (schema: string): Which =>
  (column) =>
    `${column} = '${schema.replaceAll("'", "''")}'`;
const ofUsers: Which = (column) =>
  `${column} NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')`;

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
}

/**
 * Each list is read on its own and put together here: MariaDB opens every table again for every row of
 * a join inside `information_schema`, which took more than a minute in a shop with 276 tables.
 */
async function readColumns(client: pg.Client, which: Which): Promise<ColumnRow[]> {
  const tables = await client.query<{ s: string; t: string }>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t FROM information_schema.TABLES
      WHERE TABLE_TYPE IN ('BASE TABLE', 'SYSTEM VERSIONED') AND ${which('TABLE_SCHEMA')}`,
  );
  const real = new Set(tables.rows.map(({ s, t }) => JSON.stringify([s, t])));
  const columns = await client.query<ColumnRow>(
    `SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type, COLUMN_TYPE AS full,
            IS_NULLABLE AS nullable, CHARACTER_MAXIMUM_LENGTH AS length, EXTRA AS extra,
            GENERATION_EXPRESSION AS expression, PRIVILEGES AS rights
       FROM information_schema.COLUMNS WHERE ${which('TABLE_SCHEMA')}
      ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION`,
  );
  return columns.rows.filter(({ s, t }) => real.has(JSON.stringify([s, t])));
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
             FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = $1`
        : `SELECT k.TABLE_NAME AS t, c.CONSTRAINT_NAME AS name, c.CHECK_CLAUSE AS clause
         FROM information_schema.CHECK_CONSTRAINTS c
         JOIN information_schema.TABLE_CONSTRAINTS k
           ON k.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND k.CONSTRAINT_TYPE = 'CHECK'
        WHERE c.CONSTRAINT_SCHEMA = $1`,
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
      WHERE TABLE_SCHEMA = $1 AND NON_UNIQUE = 0 AND INDEX_NAME <> 'PRIMARY'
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
  },
};

export const mariadb: Dialect = { ...mysql, matches: matchesMaria };

/** Tables, columns, primary keys and foreign keys of one database. Never reads table data. */
export async function introspectMysql(client: pg.Client, schema: string): Promise<Catalog> {
  const json = jsonColumns(await readChecks(client, schema));
  const tables = new Map<string, TableInfo>();
  for (const r of await readColumns(client, only(schema))) {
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
      WHERE TABLE_SCHEMA = $1 AND INDEX_NAME = 'PRIMARY' ORDER BY TABLE_NAME, SEQ_IN_INDEX`,
    [schema],
  );
  for (const { t, c } of primary.rows) tables.get(t)?.primaryKey.push(c);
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
  return { schema, tables, foreignKeys, sql, ...(outside.length > 0 ? { outside } : {}) };
}

/**
 * The same for this schema before and after: nobody changed a table meanwhile. `CREATE_TIME` also
 * changes when a table was dropped and made again under its name.
 */
export async function schemaMarkMysql(client: pg.Client, schema: string): Promise<string> {
  const parts: unknown[] = [];
  for (const text of [
    "/* schema mark */ SELECT TABLE_NAME AS t, CREATE_TIME AS at FROM information_schema.TABLES WHERE TABLE_SCHEMA = $1 AND TABLE_TYPE <> 'VIEW' ORDER BY TABLE_NAME",
    'SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS y, IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = $1 ORDER BY TABLE_NAME, ORDINAL_POSITION',
    'SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS k, REFERENCED_TABLE_NAME AS r, DELETE_RULE AS d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = $1 ORDER BY TABLE_NAME, CONSTRAINT_NAME',
    'SELECT EVENT_OBJECT_TABLE AS t, TRIGGER_NAME AS g, CREATED AS at, ACTION_TIMING AS w, EVENT_MANIPULATION AS e FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = $1 ORDER BY TRIGGER_NAME',
  ])
    parts.push((await client.query(text, [schema])).rows);
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Functions that only calculate. A trigger with any other call may write somewhere. */
const HARMLESS = new Set(
  (
    'abs ascii cast ceil ceiling char char_length character_length coalesce concat concat_ws convert curdate current_date ' +
    'current_timestamp curtime date date_add date_format date_sub datediff day elseif exists find_in_set floor format from_unixtime ' +
    'greatest hex if ifnull in insert instr interval isnull json_array json_contains json_extract json_object json_unquote ' +
    'json_valid last_day lcase least left length localtime localtimestamp locate lower lpad ltrim md5 mid mod month now nullif ' +
    'octet_length position rand regexp_replace repeat replace reverse right round rpad rtrim sha sha1 sha2 sign soundex space ' +
    'str_to_date strcmp substr substring substring_index sysdate time timestamp timestampdiff trim truncate ucase ' +
    'unix_timestamp upper utc_timestamp uuid values varchar when and or not then else while until return decimal year'
  ).split(' '),
);

/**
 * Can this trigger change anything but the row it fires for? A trigger may write into a table without
 * transactions, where nothing can be taken back, so this is asked before the first change.
 */
export function triggerWrites(body: string): boolean {
  // Code inside a comment that only some versions run, and a quoted name of a function.
  if (/\/\*M?!|"\s*\(/.test(body)) return true;
  const comment = String.raw`|/\*[\s\S]*?\*/|--[ \t][^\n]*|#[^\n]*`;
  // Where a text ends depends on the sql_mode of the trigger, so both readings have to be harmless.
  return [
    String.raw`'(?:[^'\\]|''|\\[\s\S])*'|"(?:[^"\\]|""|\\[\s\S])*"`,
    `'(?:[^']|'')*'|"(?:[^"]|"")*"`,
  ].some((text) => writes(body.replace(new RegExp(text + comment, 'g'), " '' ")));
}
function writes(code: string): boolean {
  if (/\b(?:update|delete|call|load|handler|do|execute|get_lock)\b/i.test(code)) return true;
  if (/\b(?:insert|replace|truncate)\b(?!\s*\()/i.test(code)) return true;
  return [...code.matchAll(/([\w$`.]+)\s*\(/g)].some(
    ([, name = '']) => !HARMLESS.has(name.toLowerCase()) && !/^\d/.test(name),
  );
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
  for (const r of all) {
    const old = relations.get(key(r.s, r.t));
    const field = { name: r.c, type: typeName({ ...r, json: false }) };
    relations.set(key(r.s, r.t), {
      ...{ schema: r.s, name: r.t, rowSecurity: false, partition: false, heirs: [] },
      readable: (old?.readable ?? true) && r.rights.includes('select'),
      columns: [...(old?.columns ?? []), r.c],
      fields: [...(old?.fields ?? []), field],
      required: [...(old?.required ?? []), ...(r.nullable === 'NO' ? [r.c] : [])],
    });
  }
  const triggers = await client.query<Record<'s' | 't' | 'n' | 'e' | 'w' | 'b', string>>(
    `SELECT EVENT_OBJECT_SCHEMA AS s, EVENT_OBJECT_TABLE AS t, TRIGGER_NAME AS n, EVENT_MANIPULATION AS e,
            ACTION_TIMING AS w, ACTION_STATEMENT AS b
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
    triggers: triggers.rows.map(({ s, t, n, e, w, b }) => ({
      table: key(s, t),
      name: n,
      onDelete: e === 'DELETE',
      onUpdate: e === 'UPDATE',
      definition: createHash('sha256')
        .update(JSON.stringify([e, w, b]))
        .digest('hex'),
      ...(triggerWrites(b) ? { writes: true as const } : {}),
    })),
    materialized: [],
  };
}
