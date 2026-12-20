/** The SQL of MySQL and MariaDB. Both were tried; where they differ, the form both accept is used. */
import { randomBytes } from 'node:crypto';
import { StonekeepError } from '../errors.js';
import type { ColumnInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import { exactly, type Dialect, type OtherServer } from './dialect.js';
import { q } from './sql.js';

/** A value that is not sent as text: digits, or bytes as hexadecimal digits. */
export interface Digits {
  digits: string;
}
export interface Bytes {
  bytes: string;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * One value as SQL. Text goes as hexadecimal digits unless it is made of harmless signs only, so
 * that nothing depends on `sql_mode` or on the character set of the session.
 */
export function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'string')
    return /^[\w@.+: -]*$/.test(value)
      ? `'${value}'`
      : `_utf8mb4 X'${Buffer.from(value, 'utf8').toString('hex')}'`;
  if (isList(value)) return `(${value.map(literal).join(', ')})`;
  if (typeof value === 'object') {
    const { digits, bytes } = value as Partial<Digits & Bytes>;
    if (typeof digits === 'string' && /^-?\d+(?:\.\d+)?$/.test(digits)) return digits;
    if (typeof bytes === 'string' && /^(?:[0-9A-Fa-f]{2})*$/.test(bytes)) return `X'${bytes}'`;
  }
  throw new StonekeepError('DATABASE', 'A value cannot be written as SQL');
}

/** A list for `IN`. Nothing is in an empty one, also not "unknown". */
const list = (values: readonly unknown[]): string =>
  values.length === 0 ? '(SELECT NULL FROM DUAL WHERE FALSE)' : literal(values);

/**
 * Puts the values in place of `$1`, `$2` … outside of quotes. The engine writes `count(*)::text`
 * because the driver of PostgreSQL needs it; here every value arrives as text anyway.
 */
export function render(text: string, params: readonly unknown[] = []): string {
  return text.replace(
    /'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|count\(\*\)::text|\$(\d+)/g,
    (found, place?: string) => {
      if (found === 'count(*)::text') return 'count(*)';
      if (place === undefined) return found;
      const at = Number(place) - 1;
      if (!(at in params)) throw new StonekeepError('DATABASE', `No value for $${place}`);
      const value = params[at];
      return isList(value) ? list(value) : literal(value);
    },
  );
}

const digest = (columns: readonly string[]): string =>
  // Each column on its own first: one long text of all of them can be too long for the server.
  `SHA2(CONCAT_WS(',', ${columns.map((c) => `IFNULL(SHA2(${c}, 256), '-')`).join(', ')}), 256)`;

/**
 * 32 digits by chance, other ones for every row. `RANDOM_BYTES` is missing in MariaDB before 10.10, so
 * the part nobody can guess comes from here, and UUID() with RAND() makes each row different.
 */
const HEX = `LEFT(SHA2(CONCAT('${randomBytes(16).toString('hex')}', UUID(), RAND()), 256), 32)`;
/** `TIMESTAMP` starts in 1970. */
const dateOf = (column: ColumnInfo): string =>
  column.udtName === 'timestamptz' ? '1971-01-01' : '1900-01-01';

/** Compared letter by letter: the collation of a column would also decide what a pattern fits. */
const inSmallLetters = (text: string): string =>
  `(LOWER(CONVERT(${text} USING utf8mb4)) COLLATE utf8mb4_bin)`;
/**
 * MariaDB reads a pattern in a text of any length quickly, and takes minutes to take signs out of one.
 * When a pattern reaches a limit it says "no" with a warning: `MysqlSession` makes an error of that.
 */
export const matchesMaria: Dialect['matches'] = (v, { pattern }, params) =>
  `${inSmallLetters(v)} REGEXP $${params.push(pattern)}`;

type Fragments = Pick<OtherServer, 'noClash' | 'inColumn' | 'anonymous' | 'isAnonymous'>;

export const mysqlFragments: Omit<Dialect, 'other'> & { other: Fragments } = {
  text: (v) => `CAST(${v} AS CHAR)`,
  trim: (v) => `TRIM(${v})`,
  phone: (v) => `RIGHT(REGEXP_REPLACE(${v}, '[^0-9]', ''), 9)`,
  onlyDigits: (v) => `${v} REGEXP '^[0-9]+$'`,
  anyOf: (v, place) => `(${exactly(v)} IN $${place})`,
  differs: (a, b) => `NOT (${exactly(a)} <=> ${exactly(b)})`,
  same: (a, b) => `${exactly(a)} = ${exactly(b)}`,
  bareNumber: (v) => `LOWER(REGEXP_REPLACE(${v}, '[ .()/-]', ''))`,
  // MySQL gives up on a pattern in a text of 50,000 signs. A longer one is searched for the bare value,
  // in bytes: that finds more, never less.
  matches: (v, { pattern, bare }, params) => {
    const text = [' ', '.', '(', ')', '/', '-'].reduce(
      (x, sign) => `REPLACE(${x}, '${sign}', '')`,
      `CAST(${inSmallLetters(v)} AS BINARY)`,
    );
    const fits = `${inSmallLetters(v)} REGEXP $${params.push(pattern)}`;
    const has = bare
      .map((b) => `LOCATE(CAST($${params.push(b)} AS BINARY), ${text}) > 0`)
      .join(' OR ');
    return `(CASE WHEN CHAR_LENGTH(${v}) <= 2000 THEN ${fits} ELSE ${has} END)`;
  },
  given: (column) => `(${column} IS NOT NULL AND CAST(${column} AS CHAR) <> '0')`,
  nobody: (column) => `(${column} IS NULL OR CAST(${column} AS CHAR) = '0')`,
  someone: (text) => `${text} NOT IN ('', '0')`,
  noOne: (text) => `coalesce(${text}, '') IN ('', '0')`,
  written: (v) => `LOWER(REGEXP_REPLACE(TRIM(CAST(${v} AS CHAR)), '[[:space:]]+', ' '))`,
  both: (a, b) => `CONCAT(CAST(${a} AS CHAR), ' ', CAST(${b} AS CHAR))`,
  some: (condition) => `MAX(${condition})`,
  notOnlyDigits: (v) => `NOT (CAST(${v} AS CHAR) REGEXP '^[[:space:]]*[0-9]*[[:space:]]*$')`,
  yesNo: (condition) => `CASE WHEN ${condition} THEN 'true' ELSE 'false' END`,
  countIf: (condition) => `count(CASE WHEN ${condition} THEN 1 END)`,
  every: (condition) => `MIN(${condition})`,
  digest: (columns) => digest(columns.map(q)),
  rowId: ({ columns, types }, at) =>
    types[0] === 'digest'
      ? `JSON_ARRAY(${digest(columns.map((c) => `${at}${c}`))})`
      : `JSON_ARRAY(${columns
          .map((c, i) => (types[i] === 'bytes' ? `HEX(${at}${c})` : `CAST(${at}${c} AS CHAR)`))
          .join(', ')})`,
  among: ({ columns, types }, rows, params) => {
    const value = (v: string, i: number): unknown =>
      types[i] === 'digits' ? { digits: v } : types[i] === 'bytes' ? { bytes: v } : v;
    const single = columns.length === 1 || types[0] === 'digest';
    params.push(rows.map((r) => (single ? value(r[0] ?? '', 0) : r.map(value))));
    const left = types[0] === 'digest' ? digest(columns) : columns.join(', ');
    return `${single ? left : `(${left})`} IN $${params.length}`;
  },
  other: {
    noClash: (from, rows, keys, select) => {
      const n = `(SELECT ${select} FROM ${from} WHERE ${rows}) n`;
      const filled = keys.map((k) => `n.${q(k)} IS NOT NULL`).join(' AND ');
      const same = keys.map((k) => `t.${q(k)} = n.${q(k)}`).join(' AND ');
      return `SELECT NOT EXISTS (SELECT 1 FROM ${n} WHERE ${filled} GROUP BY ${keys.map((k) => `n.${q(k)}`).join(', ')} HAVING count(*) > 1)
         AND NOT EXISTS (SELECT 1 FROM (SELECT * FROM ${from} WHERE NOT (${rows})) t JOIN ${n} ON ${same}) AS ok`;
    },
    inColumn: (value, column) => `CASE WHEN TRUE THEN ${value} ELSE ${column} END`,
    anonymous: (column, rule) => {
      const fit = (expr: string): string =>
        column.maxLength === null ? expr : `LEFT(${expr}, ${column.maxLength})`;
      if (column.nullable) return 'NULL';
      switch (valueKind(column)) {
        case 'text':
          return fit(`CONCAT('anon_', ${HEX}${rule === 'email' ? `, '@anonymized.invalid'` : ''})`);
        case 'number':
        case 'boolean':
          return '0';
        case 'date':
          return `'${dateOf(column)}'`;
        case 'inet':
          return column.dataType === 'inet4' ? `'0.0.0.0'` : `'::'`;
        case 'uuid':
          return 'UUID()';
        case 'json':
          return `'{}'`;
        case 'bytes':
          return `''`;
        case 'other':
          return undefined;
      }
    },
    isAnonymous: (column, ref) => {
      if (column.nullable) return `${ref} IS NULL`;
      switch (valueKind(column)) {
        case 'text': {
          const start = 'anon_'.slice(0, column.maxLength ?? undefined);
          return `LEFT(CAST(${ref} AS CHAR), ${start.length}) = '${start}'`;
        }
        case 'number':
        case 'boolean':
          return `${ref} = 0`;
        case 'date':
          return `CAST(${ref} AS DATE) = '${dateOf(column)}'`;
        case 'inet':
          return `CAST(${ref} AS CHAR) IN ('0.0.0.0', '::')`;
        case 'json':
          return `JSON_LENGTH(${ref}) = 0`;
        case 'bytes':
          return `OCTET_LENGTH(${ref}) = 0`;
        case 'uuid':
        case 'other':
          return 'true';
      }
    },
  },
};
