/**
 * The places where the SQL of the engine differs between servers. What the engine decides is written
 * once; only these fragments and the reading of the catalog are not the same. A catalog without
 * `sql` is one of PostgreSQL.
 */
import type pg from 'pg';
import type { PlaceRow } from './account.js';
import type { Catalog, ColumnInfo, ForeignKeyInfo } from './catalog.js';
import type { FarKey } from './links.js';
import { holdsHers, type Hers } from './own-values.js';
import type { Guard } from './settle.js';
import { asText, EQ, MATCHES, NE, q, qList, qTuple } from './sql.js';

/** How the rows of one table are told apart. */
export interface Identity {
  columns: string[];
  types: string[];
  /** False: the id changes with the row, e.g. its place. */
  lasting: boolean;
}

export interface Dialect {
  text: (value: string) => string;
  /** Text for patterns, for functions on text and for DISTINCT: letter by letter, whatever the column does. */
  asText: (value: string) => string;
  /** Several columns as one thing inside `count(DISTINCT …)`. */
  together: (columns: readonly string[]) => string;
  trim: (value: string) => string;
  /** The number of characters, by the function of the server itself. */
  chars: (value: string) => string;
  /** The last nine digits. */
  phone: (value: string) => string;
  onlyDigits: (value: string) => string;
  /** Is this text, letter by letter, one of the list in parameter `place`? */
  anyOf: (value: string, place: number) => string;
  differs: (a: string, b: string) => string;
  same: (a: string, b: string) => string;
  /**
   * Equal as the server itself means it, whatever operators a shop added: `OPERATOR(pg_catalog.=)` on PostgreSQL.
   * MySQL and MariaDB compare letter by letter: their `=` follows the collation (`ł` = `l`, `A` = `a`,
   * trailing spaces do not count) and turns a text into a number (`'7abc' = 7`).
   */
  eq: (a: string, b: string) => string;
  ne: (a: string, b: string) => string;
  /** Is the text one of a list given as one value (`param(n, 'text[]')`)? By `eq`. */
  eqAny: (value: string, list: string) => string;
  /** Is the text one of the values these SELECTs give? `{ value, from }` is `SELECT value FROM from`. By `eq`. */
  inSelect: (value: string, rows: readonly { value: string; from: string }[]) => string;
  /**
   * Does a row of `from` (with `where`) hold these values together? Each pair: a value of this row, the one of
   * that row. By `eq`.
   */
  sameRow: (pairs: readonly (readonly [string, string])[], from: string, where: string) => string;
  /** A text against a pattern of the engine in ASCII, where letter case does not matter. */
  regex: (text: string, pattern: string) => string;
  /**
   * A value as the text that is compared with her short numbers and phones. MySQL and MariaDB print a DECIMAL
   * with all its places (`2223344.00`), where PostgreSQL prints `numeric` as it is: there the zeros after the
   * point go, which is the same number and finds what PostgreSQL finds.
   */
  numberText: (value: string) => string;
  /** The text without any of `signs` at its start and end, as `btrim(text, signs)` of PostgreSQL. */
  trimSet: (value: string, signs: string) => string;
  /** A count as a number: PostgreSQL gives a `bigint` as text, the other servers a number. */
  toInt: (value: string) => string;
  /** The placeholder `$n` as a value of `type` (`text`, `text[]`, the type of a column). */
  param: (place: number, type: string) => string;
  /** Without the signs people put between digits, in small letters. */
  bareNumber: (value: string) => string;
  /** Is one of her values in this column, read as text in small letters? Adds to `params`. */
  matches: (column: string, hers: Hers, params: unknown[]) => string;
  /** Does this key lead anywhere? Shops on MySQL write 0 for "nobody", because they have no NULL there. */
  given: (column: string) => string;
  nobody: (column: string) => string;
  /** The same for a key as text. */
  someone: (text: string) => string;
  noOne: (text: string) => string;
  /** In small letters, with one space between words. */
  written: (expression: string) => string;
  /** Two texts with a space between them. */
  both: (a: string, b: string) => string;
  some: (condition: string) => string;
  /** Is there anything but one number in this text? `+12345`, `012345` and `12345.0` are numbers too. */
  notOnlyDigits: (value: string) => string;
  yesNo: (condition: string) => string;
  countIf: (condition: string) => string;
  every: (condition: string) => string;
  /** Digest of some columns of a row. */
  digest: (columns: readonly string[]) => string;
  /** The id of a row as JSON text. `at`: alias with a dot, or nothing. */
  rowId: (identity: Identity, at: string) => string;
  /** Condition for exactly these rows; adds its values to `params`. */
  among: (identity: Identity, rows: readonly string[][], params: unknown[]) => string;
  /** What PostgreSQL does not need, because the engine was written for it. */
  other?: OtherServer;
}

export interface OtherServer {
  introspect: (client: pg.Client, schema: string) => Promise<Catalog>;
  farKeys: (client: pg.Client) => Promise<FarKey[]>;
  /** Columns that are unique by themselves, as pairs of table and column. */
  unique: (client: pg.Client, schema: string) => Promise<{ t: string; c: string }[]>;
  /** Every column of every table and view this login sees: for the list of all places. */
  places: (client: pg.Client) => Promise<PlaceRow[]>;
  /** The queries of `work` with `limit` ms each, then `usual` again. Undefined: the time was over. */
  withinTime: <T>(
    client: pg.Client,
    limit: number,
    usual: number,
    work: () => Promise<T>,
  ) => Promise<T | undefined>;
  identities: (client: pg.Client, catalog: Catalog) => Promise<ReadonlyMap<string, Identity>>;
  /** CHECK constraints and unique indexes a new value has to pass. */
  guards: (client: pg.Client, schema: string) => Promise<Guard[]>;
  /** Digest of one value, also of bytes. */
  print: (column: string) => string;
  /** One number for all these digests together, whatever the order of the rows. */
  sumOf: (digest: string) => string;
  /** Nobody else may write into rows that are compared: there is no telling whose change it was. */
  locks: { change: string; keep: string };
  /** Does no new value of a unique index meet another one? `rows`: condition for the changed rows. */
  noClash: (from: string, rows: string, keys: readonly string[], select: string) => string;
  /** A new value with the collation of its column, as it will have there. */
  inColumn: (value: string, column: string) => string;
  /** Replaces a value for good; `undefined`: the type has no such value. */
  anonymous: (column: ColumnInfo, rule: string) => string | undefined;
  isAnonymous: (column: ColumnInfo, ref: string) => string;
  /**
   * A phone as `same('phone')` of `own-values.ts` writes it on PostgreSQL: the last nine digits, and `w` with the
   * number of a desk behind it. `desk` and `deskOnly` are the patterns of that file.
   */
  phoneOf: (text: string, desk: string, deskOnly: string) => string;
  /**
   * Inside the transaction of a deletion: is the table empty, also of rows that somebody wrote and has not
   * committed yet? Takes no lock that stays: InnoDB keeps a lock until COMMIT, also after a savepoint.
   */
  emptyHere: (client: pg.Client, at: string) => Promise<boolean>;
}

/** Types whose `=` is that of `pg_catalog`. */
const BUILT_IN =
  /^(?:smallint|integer|bigint|oid|tid|text|name|uuid|date|boolean|(?:numeric|character|timestamp|time)\b[ a-z()0-9,]*)$/;

const postgres: Dialect = {
  text: (v) => `${v}::text`,
  asText,
  together: (columns) => `(${columns.join(', ')})`,
  trim: (v) => `btrim(${v})`,
  chars: (v) => `pg_catalog.char_length(${v})`,
  phone: (v) => `right(regexp_replace(${v}, '\\D', '', 'g'), 9)`,
  onlyDigits: (v) => `${v} ~ '^[0-9]+$'`,
  anyOf: (v, place) => `${v} = ANY ($${place}::text[])`,
  differs: (a, b) => `${a} IS DISTINCT FROM ${b}`,
  same: (a, b) => `${a} = ${b}`,
  eq: (a, b) => `${a} ${EQ} ${b}`,
  ne: (a, b) => `${a} ${NE} ${b}`,
  eqAny: (v, list) => `${v} ${EQ} ANY (${list})`,
  inSelect: (v, rows) =>
    `${v} ${EQ} ANY (${rows.map((r) => `SELECT ${r.value} FROM ${r.from}`).join(' UNION ')})`,
  // The values of this row get names first: a row compared with `IN` would look `=` up in `search_path`.
  sameRow: (pairs, from, where) =>
    `EXISTS (SELECT 1 FROM (SELECT ${pairs.map(([here], i) => `${here} AS a${i}`).join(', ')}) o, ${from} WHERE ${where} AND ${pairs.map(([, there], i) => `o.a${i} ${EQ} ${there}`).join(' AND ')})`,
  regex: (t, p) => `${t} ${MATCHES} ${p}`,
  param: (n, type) => `$${n}::${type}`,
  trimSet: (v, signs) => `btrim(${v}, '${signs.replaceAll("'", "''")}')`,
  toInt: (v) => `${v}::int`,
  numberText: (v) => `btrim(${v}::text)`,
  bareNumber: (v) => `lower(regexp_replace(${v}, '[ .()/-]', '', 'g'))`,
  matches: (c, hers, params) => holdsHers(hers, params)(c),
  given: (column) => `${column} IS NOT NULL`,
  nobody: (column) => `${column} IS NULL`,
  someone: (text) => `${text} ${NE} ''`,
  noOne: (text) => `coalesce(${text}, '') ${EQ} ''`,
  written: (v) => `lower(regexp_replace(btrim(${asText(v)}), '\\s+', ' ', 'g'))`,
  both: (a, b) => `(${a}::text || ' ' || ${b}::text)`,
  some: (condition) => `bool_or(${condition})`,
  notOnlyDigits: (v) => `${asText(v)} !~ '^\\s*[+]?[0-9]*(?:[.,][0-9]*)?\\s*$'`,
  yesNo: (condition) => `(${condition})::text`,
  countIf: (condition) => `count(*) FILTER (WHERE ${condition})::text`,
  every: (condition) => `bool_and(${condition})`,
  digest: (columns) => `md5(ROW(${columns.map(q).join(', ')})::text)`,
  rowId: ({ columns }, at) =>
    `json_build_array(${columns.map((c) => `${at}${c}::text`).join(', ')})::text`,
  among: ({ columns, types }, rows, params) => {
    const first = params.length + 1;
    types.forEach((_, i) => params.push(rows.map((v) => v[i])));
    const [type = 'text'] = types;
    // A type of an extension has an operator of its own, for example without regard to capital letters.
    const same = types.every((t) => BUILT_IN.test(t)) ? EQ : '=';
    return columns.length === 1
      ? `${columns[0] ?? ''} ${same} ANY ($${first}::${type}[])`
      : `(${columns.join(', ')}) ${same} ANY (SELECT * FROM unnest(${types.map((t, i) => `$${first + i}::${t}[]`).join(', ')}))`;
  },
};

export const sqlOf = (catalog: Pick<Catalog, 'sql'>): Dialect => catalog.sql ?? postgres;

/**
 * Letter by letter, for MySQL and MariaDB: there `=` follows the collation of the column, so
 * `was@x`, `wąs@x` and `WAS@x ` can be equal, and the text `7 stones` is equal to the number 7.
 */
export const exactly = (value: string): string => `CAST(CONVERT(${value} USING utf8mb4) AS BINARY)`;

/** Both ends of a link, compared the way the link itself is. See `ForeignKeyInfo.exact`. */
export const joined = (fk: ForeignKeyInfo, child = 'c', parent = 'p'): string =>
  fk.columns
    .flatMap((c, i) => {
      const [a, b] = [`${child}.${q(c)}`, `${parent}.${q(fk.refColumns[i] ?? '')}`];
      return [`${a} = ${b}`, ...(fk.exact === true ? [`${exactly(a)} = ${exactly(b)}`] : [])];
    })
    .join(' AND ');

/** `(a, b) IN (SELECT x, y FROM parent WHERE …)`. */
export const linkedTo = (fk: ForeignKeyInfo, parent: string, where: string): string => {
  const loose = `${qTuple(fk.columns)} IN (SELECT ${qList(fk.refColumns)} FROM ${parent} WHERE ${where})`;
  if (fk.exact !== true) return loose;
  const of = (columns: readonly string[]): string => columns.map((c) => exactly(q(c))).join(', ');
  return `(${loose} AND (${of(fk.columns)}) IN (SELECT ${of(fk.refColumns)} FROM ${parent} WHERE ${where}))`;
};
