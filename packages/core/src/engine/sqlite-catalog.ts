/**
 * What an SQLite file says about its tables. Everything is read from `sqlite_schema` and the PRAGMAs of the
 * file itself, never from a row of a table. One file is one database: its name here is `main`.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { PlaceRow } from './account.js';
import type { Catalog, ColumnInfo, ForeignKeyInfo, TableInfo } from './catalog.js';
import type { Dialect, Identity } from './dialect.js';
import type { Relation, Surroundings } from './scope.js';
import type { Guard } from './settle.js';
import { q } from './sql.js';
import { sqliteFragments } from './sqlite-sql.js';

export const MAIN = 'main';

/** One table as `PRAGMA table_list` and `sqlite_schema` name it. */
export interface SqliteTable {
  name: string;
  /** `table`, `view`, `virtual`, or `shadow`: a table that a virtual one keeps its rows and its index in. */
  kind: 'table' | 'view' | 'virtual' | 'shadow';
  withoutRowid: boolean;
  strict: boolean;
  /** The statement that made it, as the file keeps it. */
  sql: string;
  columns: SqliteColumn[];
  /** A virtual table of a module this process does not have: nothing can read it. */
  unreadable: boolean;
}
export interface SqliteColumn {
  name: string;
  type: string;
  notNull: boolean;
  /** Place in the primary key, from 1; 0: not in it. */
  pk: number;
  /** 2 and 3: made by the database of other columns (VIRTUAL, STORED). 1: hidden column of a virtual table. */
  hidden: number;
}
interface KeyRow {
  id: string;
  seq: string;
  table: string;
  from: string;
  to: string | null;
  on_update: string;
  on_delete: string;
}
export interface SqliteKey {
  name: string;
  table: string;
  columns: string[];
  /** As the file names it. No table of that name: `parent` is undefined. */
  refName: string;
  parent: string | undefined;
  refColumns: string[];
  onDelete: string;
  onUpdate: string;
  /** The parent has no primary key or unique index on exactly these columns: SQLite refuses to follow it. */
  broken: boolean;
  /**
   * By `refColumns`: how the parent column compares texts, in capitals, as its unique indexes say it (`BINARY`,
   * `NOCASE`, `RTRIM` or a name of the application). SQLite follows a key by the collation of the PARENT column,
   * whatever the child column says. Several names: the indexes on these columns disagree.
   */
  collations: string[][];
}
export interface SqliteTrigger {
  name: string;
  table: string;
  sql: string;
  onDelete: boolean;
  onUpdate: boolean;
  onInsert: boolean;
}
/** The whole structure of the file, read once per question. */
export interface SqliteWorld {
  tables: Map<string, SqliteTable>;
  keys: SqliteKey[];
  /**
   * Unique indexes of plain columns, without partial ones: table, name, columns, where it comes from, and by
   * column the collation the index compares with.
   */
  unique: {
    table: string;
    name: string;
    columns: string[];
    origin: string;
    collations: string[];
  }[];
  /** Indexes on an expression or with WHERE: their statement uses functions as the file meant them. */
  indexes: { table: string; name: string; sql: string }[];
  triggers: SqliteTrigger[];
}

const CODES: Readonly<Record<string, string>> = {
  CASCADE: 'c',
  'SET NULL': 'n',
  'SET DEFAULT': 'd',
  RESTRICT: 'r',
  'NO ACTION': 'a',
};

const rowsOf = async <T>(client: pg.Client, text: string, params: unknown[] = []): Promise<T[]> =>
  (await client.query(text, params)).rows as T[];

/** SQLite compares the names of tables and columns without the case of ASCII letters. */
const fold = (name: string): string => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

export async function readWorld(client: pg.Client): Promise<SqliteWorld> {
  const listed = await rowsOf<Record<'name' | 'type' | 'wr' | 'strict', string>>(
    client,
    `SELECT name, type, wr, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`,
  );
  const made = new Map(
    (
      await rowsOf<Record<'name' | 'type' | 'tbl' | 'sql', string | null>>(
        client,
        `SELECT name, type, tbl_name AS tbl, sql FROM main.sqlite_schema`,
      )
    ).map((r) => [`${r.type ?? ''} ${r.name ?? ''}`, r]),
  );
  const tables = new Map<string, SqliteTable>();
  for (const t of listed.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const kind = t.type as SqliteTable['kind'];
    let unreadable = false;
    let columns: SqliteColumn[] = [];
    try {
      columns = (
        await rowsOf<Record<'name' | 'type' | 'notnull' | 'pk' | 'hidden', string>>(
          client,
          `SELECT name, type, "notnull", pk, hidden FROM pragma_table_xinfo($1, 'main') ORDER BY cid`,
          [t.name],
        )
      ).map((c) => ({
        name: c.name,
        type: c.type,
        notNull: c.notnull === '1',
        pk: Number(c.pk),
        hidden: Number(c.hidden),
      }));
      if (kind === 'virtual') await client.query(`SELECT 1 FROM ${q(MAIN)}.${q(t.name)} LIMIT 0`);
    } catch {
      unreadable = true;
    }
    tables.set(t.name, {
      name: t.name,
      kind,
      withoutRowid: t.wr === '1',
      strict: t.strict === '1',
      sql: made.get(`${kind === 'view' ? 'view' : 'table'} ${t.name}`)?.sql ?? '',
      columns,
      unreadable,
    });
  }
  const real = new Map([...tables.keys()].map((name) => [fold(name), name]));
  const unique: SqliteWorld['unique'] = [];
  const indexes: SqliteWorld['indexes'] = [];
  const keys: SqliteKey[] = [];
  for (const table of tables.values()) {
    if (table.kind === 'view' || table.unreadable) continue;
    const list = await rowsOf<Record<'name' | 'unique' | 'origin' | 'partial', string>>(
      client,
      `SELECT name, "unique", origin, partial FROM pragma_index_list($1, 'main')`,
      [table.name],
    );
    for (const index of list.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const parts = await rowsOf<{ name: string | null; coll: string | null }>(
        client,
        `SELECT name, coll FROM pragma_index_xinfo($1, 'main') WHERE key = 1 ORDER BY seqno`,
        [index.name],
      );
      const plain = parts.every((p) => p.name !== null) && index.partial === '0';
      if (!plain)
        indexes.push({
          table: table.name,
          name: index.name,
          sql: made.get(`index ${index.name}`)?.sql ?? '',
        });
      if (index.unique === '1' && plain)
        unique.push({
          table: table.name,
          name: index.name,
          columns: parts.map((p) => p.name ?? ''),
          origin: index.origin,
          collations: parts.map((p) => (p.coll ?? 'BINARY').toUpperCase()),
        });
    }
  }
  const uniqueOf = (table: SqliteTable): string[][] => [
    table.columns
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name),
    ...unique.filter((u) => u.table === table.name).map((u) => u.columns),
  ];
  for (const table of tables.values()) {
    if (table.kind !== 'table') continue;
    const rows = await rowsOf<KeyRow>(
      client,
      `SELECT id, seq, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list($1, 'main') ORDER BY id, seq`,
      [table.name],
    );
    for (const id of [...new Set(rows.map((r) => r.id))]) {
      const these = rows.filter((r) => r.id === id);
      const [first] = these;
      if (!first) continue;
      const parent = real.get(fold(first.table));
      const info = parent === undefined ? undefined : tables.get(parent);
      const primary = (info?.columns ?? [])
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);
      // `REFERENCES parent` without columns means its primary key.
      const named = these.map((r) => r.to);
      const refColumns = named.every((n): n is string => n !== null)
        ? named.map((n) => info?.columns.find((c) => fold(c.name) === fold(n))?.name ?? n)
        : primary;
      const same = (a: string[], b: string[]): boolean =>
        a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
      keys.push({
        name: `fk_${table.name}_${id}`,
        table: table.name,
        columns: these.map((r) => r.from),
        refName: first.table,
        parent: info?.kind === 'table' ? parent : undefined,
        refColumns,
        onDelete: CODES[first.on_delete.toUpperCase()] ?? 'a',
        onUpdate: CODES[first.on_update.toUpperCase()] ?? 'a',
        broken:
          info === undefined ||
          refColumns.length !== these.length ||
          !uniqueOf(info).some((u) => u.length > 0 && same(u, refColumns)),
        // `INTEGER PRIMARY KEY` has no index and holds no text: nothing to collate.
        collations: refColumns.map((column) => [
          ...new Set(
            unique
              .filter((u) => u.table === parent && same(u.columns, refColumns))
              .map((u) => u.collations[u.columns.indexOf(column)] ?? 'BINARY'),
          ),
        ]),
      });
    }
  }
  const triggers = [...made.values()]
    .filter((r) => r.type === 'trigger')
    .map((r): SqliteTrigger => {
      const sql = r.sql ?? '';
      // Up to the first BEGIN: the event. A name with `begin` in it is quoted away first.
      const head = sql
        .replace(/"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|'(?:[^']|'')*'/g, '""')
        .split(/\bbegin\b/i)[0];
      const event = /\b(delete|insert|update)\b(?:\s+of\b[^]*?)?\s+on\b/i.exec(head ?? '')?.[1];
      return {
        name: r.name ?? '',
        table: real.get(fold(r.tbl ?? '')) ?? r.tbl ?? '',
        sql,
        // An event nobody here can read counts as every event.
        onDelete: event === undefined || /delete/i.test(event),
        onUpdate: event === undefined || /update/i.test(event),
        onInsert: event === undefined || /insert/i.test(event),
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return { tables, keys, unique, indexes, triggers };
}

/**
 * The names the engine knows, which are those of PostgreSQL. SQLite keeps what it is given: outside a STRICT
 * table a column of numbers can hold a text. So only a column that says it is a whole number, a fraction, a
 * truth value or a date is taken for one, and everything else, also a column without a type, is searched as text.
 */
export function typeName(declared: string, strict: boolean): string {
  const type = declared.trim().toUpperCase();
  if (type === '' || (strict && type === 'ANY')) return 'text';
  if (type.includes('INT')) return 'int8';
  if (/CHAR|CLOB|TEXT/.test(type)) return 'text';
  if (type.includes('BLOB')) return 'bytea';
  if (/REAL|FLOA|DOUB/.test(type)) return 'float8';
  if (/^BOOL/.test(type)) return 'bool';
  if (type === 'DATE') return 'date';
  if (/^(?:DATETIME|TIMESTAMP)/.test(type)) return 'timestamp';
  if (/^JSON/.test(type)) return 'json';
  if (/^(?:NUMERIC|DECIMAL|NUMBER)/.test(type)) return 'numeric';
  return 'text';
}

/** `id INTEGER PRIMARY KEY` of a table with rowids is the rowid itself: never NULL, and it lasts. */
const isRowidAlias = (table: SqliteTable, column: SqliteColumn): boolean =>
  !table.withoutRowid &&
  table.kind === 'table' &&
  column.pk === 1 &&
  table.columns.filter((c) => c.pk > 0).length === 1 &&
  column.type.trim().toUpperCase() === 'INTEGER';

/** Tables the engine reads as tables: plain ones, the tables behind a virtual one, and a virtual one it can read. */
const isTable = (t: SqliteTable): boolean => t.kind !== 'view' && !t.unreadable;

const columnInfo = (table: SqliteTable, c: SqliteColumn): ColumnInfo => ({
  name: c.name,
  dataType: c.type === '' ? 'none' : c.type.toLowerCase(),
  udtName: typeName(c.type, table.strict),
  // A primary key of a table with rowids may hold NULL, by an old mistake that SQLite keeps.
  nullable: !(c.notNull || isRowidAlias(table, c) || (table.withoutRowid && c.pk > 0)),
  // A length in the type means nothing to SQLite.
  maxLength: null,
  identity: null,
  generated: c.hidden === 2 || c.hidden === 3,
});

export function catalogOf(world: SqliteWorld, sql: Dialect): Catalog {
  const tables = new Map<string, TableInfo>();
  const stored = new Set<string>();
  for (const t of world.tables.values()) {
    if (t.kind === 'view') continue;
    if (!isTable(t)) {
      stored.add(t.name);
      continue;
    }
    const columns = t.columns.filter((c) => c.hidden !== 1);
    const unique = [
      columns
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name),
      ...world.unique.filter((u) => u.table === t.name && u.origin !== 'pk').map((u) => u.columns),
    ].filter((u) => u.length > 0);
    tables.set(t.name, {
      name: t.name,
      columns: columns.map((c) => columnInfo(t, c)),
      primaryKey: unique[0] !== undefined && columns.some((c) => c.pk > 0) ? unique[0] : [],
      ...(unique.length > 0 ? { unique } : {}),
    });
  }
  const outside = world.keys
    .filter((k) => k.parent === undefined && tables.has(k.table))
    .map(({ table, columns }) => ({ table, columns }));
  const foreignKeys = world.keys
    .filter((k) => k.parent !== undefined && tables.has(k.table) && tables.has(k.parent))
    .map((k): ForeignKeyInfo => ({
      name: k.name,
      table: k.table,
      columns: k.columns,
      refTable: k.parent ?? '',
      refColumns: k.refColumns,
      onDelete: k.onDelete,
      onUpdate: k.onUpdate,
      source: 'database',
    }));
  return {
    ...{ schema: MAIN, tables, foreignKeys, sql },
    ...(outside.length > 0 ? { outside } : {}),
    ...(stored.size > 0 ? { stored } : {}),
  };
}

export function surroundingsOf(world: SqliteWorld): Surroundings {
  const relations = new Map<string, Relation>();
  const stored = new Map<string, ReturnType<Surroundings['stored']['get']> & object>();
  for (const t of world.tables.values()) {
    if (t.kind === 'view') continue;
    const fields = t.columns
      .filter((c) => c.hidden !== 1)
      .map((c) => ({ name: c.name, type: typeName(c.type, t.strict) }));
    if (!isTable(t)) {
      stored.set(t.name, {
        ...{ schema: MAIN, name: t.name, kind: 'foreign table', populated: true, extension: false },
        readable: false,
        fields,
      });
      continue;
    }
    relations.set(t.name, {
      ...{ schema: MAIN, name: t.name, rowSecurity: false, partition: false, heirs: [] },
      extension: false,
      readable: true,
      columns: fields.map((f) => f.name),
      fields,
      required: t.columns
        .filter((c) => c.hidden !== 1 && !columnInfo(t, c).nullable)
        .map((c) => c.name),
    });
  }
  const texts = codeOf(world);
  return {
    relations,
    foreignKeys: world.keys
      .filter((k) => k.parent !== undefined)
      .map((k) => ({
        child: k.table,
        parent: k.parent ?? '',
        columns: k.columns,
        refColumns: k.refColumns,
        onDelete: k.onDelete,
        onUpdate: k.onUpdate,
      })),
    triggers: world.triggers.map((t) => ({
      table: t.table,
      name: t.name,
      onDelete: t.onDelete,
      onUpdate: t.onUpdate,
      notifies: false,
      // With every view and trigger it can reach: a trigger runs whatever they say now.
      definition: createHash('sha256')
        .update(JSON.stringify([t.sql, texts]))
        .digest('hex'),
    })),
    materialized: [],
    stored,
  };
}

/** The text of everything that runs by itself or is read through: triggers and views. */
export const codeOf = (world: SqliteWorld): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        world.triggers.map((t) => [t.name, t.table, t.sql]),
        [...world.tables.values()].filter((t) => t.kind === 'view').map((t) => [t.name, t.sql]),
      ]),
    )
    .digest('hex');

/**
 * The same for this file before and after: nobody changed a table meanwhile. `schema_version` counts every
 * change of the structure, and the statements say what it is now.
 */
export async function schemaMarkSqlite(client: pg.Client): Promise<string> {
  const rows = await rowsOf<Record<string, string | null>>(
    client,
    `/* schema mark */ SELECT type, name, tbl_name, sql FROM main.sqlite_schema ORDER BY type, name`,
  );
  const [version] = await rowsOf<{ v: string }>(
    client,
    'SELECT schema_version AS v FROM pragma_schema_version',
  );
  return createHash('sha256')
    .update(JSON.stringify([rows, version?.v ?? '']))
    .digest('hex');
}

const idType = (udtName: string): string => {
  if (/^(?:int8|numeric|bool)$/.test(udtName)) return 'digits';
  if (udtName === 'bytea') return 'bytes';
  // The text of a fraction is not the fraction itself.
  return /^(?:float8|json)$/.test(udtName) ? 'unsafe' : 'text';
};

/**
 * Columns that name one row: the primary key, else a unique index without NULLs, else the rowid. A rowid that no
 * column names can change when the file is rebuilt (VACUUM), so it tells rows apart for one run only.
 */
export function identitiesOf(world: SqliteWorld, catalog: Catalog): ReadonlyMap<string, Identity> {
  const out = new Map<string, Identity>();
  for (const [name, table] of catalog.tables) {
    const real = world.tables.get(name);
    const usable = (table.unique ?? []).find((columns) =>
      columns.every((c) => {
        const column = table.columns.find((x) => x.name === c);
        return column !== undefined && !column.nullable && idType(column.udtName) !== 'unsafe';
      }),
    );
    if (usable !== undefined) {
      out.set(name, {
        columns: usable.map(q),
        types: usable.map((c) => idType(table.columns.find((x) => x.name === c)?.udtName ?? '')),
        lasting:
          usable.length === table.primaryKey.length &&
          usable.every((c, i) => c === table.primaryKey[i]),
      });
      continue;
    }
    // `rowid`, `_rowid_` and `oid` all name it, unless a column took the name.
    const free = ['rowid', '_rowid_', 'oid'].find(
      (alias) => !table.columns.some((c) => fold(c.name) === alias),
    );
    out.set(
      name,
      real?.withoutRowid === true || free === undefined
        ? { columns: table.columns.map((c) => q(c.name)), types: ['digest'], lasting: false }
        : { columns: [free], types: ['digits'], lasting: false },
    );
  }
  return out;
}

/** What stands in quotes or in a comment, as blanks of the same length: no word of a value is read as SQL. */
const masked = (sql: string): string =>
  sql.replace(
    /\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]/g,
    (found) =>
      /^['"`[]/.test(found)
        ? `${found[0] ?? ''}${' '.repeat(found.length - 2)}${found.at(-1) ?? ''}`
        : ' '.repeat(found.length),
  );

/** The expressions of every `CHECK (…)` in the statement of a table, as they are written there. */
export function checksIn(sql: string): string[] {
  const plain = masked(sql);
  const out: string[] = [];
  for (const m of plain.matchAll(/\bcheck\s*\(/gi)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    for (let i = open; i < plain.length; i += 1) {
      if (plain[i] === '(') depth += 1;
      else if (plain[i] === ')' && (depth -= 1) === 0) {
        out.push(sql.slice(open + 1, i));
        break;
      }
    }
  }
  return out;
}

/** CHECK constraints and unique indexes a new value has to pass. */
export function guardsOf(world: SqliteWorld): Guard[] {
  const out: Guard[] = [];
  for (const t of world.tables.values()) {
    if (t.kind !== 'table') continue;
    for (const [i, check] of checksIn(t.sql).entries()) {
      // A name in quotes, or a word: every column the rule can mean.
      const words = new Set(
        [
          ...check.matchAll(/"((?:[^"]|"")+)"|`([^`]+)`|\[([^\]]+)\]|([\p{L}_][\p{L}\p{N}_$]*)/gu),
        ].map((m) => fold(m[1]?.replaceAll('""', '"') ?? m[2] ?? m[3] ?? m[4] ?? '')),
      );
      out.push({
        table: t.name,
        name: `${t.name}_check_${i + 1}`,
        columns: t.columns.filter((c) => words.has(fold(c.name))).map((c) => c.name),
        check,
      });
    }
  }
  for (const u of world.unique)
    if (u.origin !== 'pk') out.push({ table: u.table, name: u.name, columns: u.columns });
  return out;
}

/** Every column of every table and view of the file, read apart from what the search walks through. */
export function placesOf(world: SqliteWorld): PlaceRow[] {
  return [...world.tables.values()].flatMap((t) =>
    t.columns
      .filter((c) => c.hidden !== 1)
      .map((c): PlaceRow => ({
        ...{ s: MAIN, t: t.name, c: c.name, p: 'false', d: 'false', e: 'false', o: 'false' },
        k: t.kind === 'view' ? 'v' : t.unreadable ? 'f' : 'r',
        ty: typeName(c.type, t.strict),
        g: String(c.hidden === 2 || c.hidden === 3),
      })),
  );
}

/** Columns that are unique by themselves. */
export const singleUnique = (world: SqliteWorld): { t: string; c: string }[] => [
  ...world.unique.flatMap((u) =>
    u.columns.length === 1 ? [{ t: u.table, c: u.columns[0] ?? '' }] : [],
  ),
  ...[...world.tables.values()].flatMap((t) => {
    const pk = t.columns.filter((c) => c.pk > 0);
    return t.kind === 'table' && pk.length === 1 ? [{ t: t.name, c: pk[0]?.name ?? '' }] : [];
  }),
];

/** Without any limit of time: SQLite runs in this process and has none. The work is done, however long it takes. */
const withinTime: NonNullable<Dialect['other']>['withinTime'] = (_client, _limit, _usual, work) =>
  work();

export const sqlite: Dialect = {
  ...sqliteFragments,
  other: {
    ...sqliteFragments.other,
    introspect: async (client) => catalogOf(await readWorld(client), sqlite),
    farKeys: () => Promise.resolve([]),
    unique: async (client) => singleUnique(await readWorld(client)),
    places: async (client) => placesOf(await readWorld(client)),
    withinTime,
    identities: async (client, catalog) => identitiesOf(await readWorld(client), catalog),
    guards: async (client) => guardsOf(await readWorld(client)),
    // A read sees every committed row, and a run that writes holds the file: nobody else has anything open in it.
    emptyHere: async (client, at) =>
      ((await client.query(`SELECT 1 FROM ${at} LIMIT 1`)).rowCount ?? 0) === 0,
  },
};
