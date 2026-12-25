/** The SQL of MySQL and MariaDB. Both were tried; where they differ, the form both accept is used. */
import { randomBytes } from 'node:crypto';
import { StonekeepError } from '../errors.js';
import type { ColumnInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import { exactly, type Dialect, type OtherServer } from './dialect.js';
import { SIGNS, type HerValue, type Hers } from './own-values.js';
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
    // A comment as the server reads it: `/* */`, `-- ` and `#` to the end of the line. Nothing in it is a text or a mark.
    /\/\*[\s\S]*?\*\/|--(?=[ \t\r\n])[^\n]*|#[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|count\(\*\)::text|\$(\d+)/g,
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

/** Letter by letter: the collation of a column would also decide what is equal and what a pattern fits. */
const exactText = (v: string): string =>
  `(CONVERT(CAST(${v} AS CHAR) USING utf8mb4) COLLATE utf8mb4_bin)`;
const inSmallLetters = (column: string): string =>
  `(LOWER(${exactText(column)}) COLLATE utf8mb4_bin)`;

/** What other programs write instead of a sign, in small letters, and what it stands for. */
const WRITTEN: readonly (readonly [string, string])[] = [
  // Zeros in front: `&#0000064;`. Each turn takes one away.
  ...Array.from({ length: 5 }, () => ['&#0', '&#'] as const),
  ...Array.from({ length: 4 }, () => ['&#x0', '&#x'] as const),
  ...['%40', '&#64;', '&#x40;', '&commat;', '\\u0040'].map((x) => [x, '@'] as const),
  ...['%2b', '&#43;', '&#x2b;', '&plus;', '\\u002b'].map((x) => [x, '+'] as const),
  ...['%c2%a0', '%a0', '%20', '&nbsp;', '&#160;', '&#xa0;', '\\u00a0', ...Array.from(SIGNS)].map(
    (x) => [x, ''] as const,
  ),
];
/** A text as bytes in small letters, without the signs people write between digits. */
const loose = (column: string): string =>
  WRITTEN.reduce(
    (x, [from, to]) => `REPLACE(${x}, ${literal(from)}, '${to}')`,
    `CAST(${inSmallLetters(column)} AS BINARY)`,
  );
/** PCRE writes a sign by its number in another way than PostgreSQL and ICU. */
const forPcre = (pattern: string): string =>
  pattern.replace(/(\\\\)|\\u([0-9a-f]{4})/g, (found, pair?: string, hex?: string) =>
    pair === undefined ? `\\x{${hex ?? ''}}` : found,
  );
/**
 * MariaDB reads a pattern in a text of any length quickly, and takes minutes to take signs out of one.
 * When a pattern reaches a limit it says "no" with a warning: `MysqlSession` makes an error of that.
 */
export const matchesMaria: Dialect['matches'] = (v, hers, params) =>
  `(${valuesOf(hers)
    .map((h) => fits(v, { ...h, pattern: forPcre(h.pattern) }, params))
    .join(' OR ')})`;

/** Her values one by one. A search without them would find nothing and say nothing: it ends instead. */
const valuesOf = (hers: Hers): readonly HerValue[] => {
  if (hers.each === undefined || hers.each.length === 0)
    throw new StonekeepError(
      'DATABASE',
      'Her values were not made one by one for this server, so nothing was searched.',
    );
  return hers.each;
};

/** A pattern is tried at every sign of a text, so a piece of the value is looked for first. */
const fits = (column: string, { pattern, core }: HerValue, params: unknown[]): string => {
  const text = inSmallLetters(column);
  const there = core === '' ? '' : `LOCATE($${params.push(core)}, ${text}) > 0 AND `;
  return `(${there}${text} REGEXP $${params.push(pattern)})`;
};

type Fragments = Pick<
  OtherServer,
  'noClash' | 'inColumn' | 'anonymous' | 'isAnonymous' | 'print' | 'sumOf' | 'locks' | 'phoneOf'
>;

/**
 * The phone of `same('phone')` with the functions of these servers. The patterns end with `$`, so a match starts
 * where it starts in PostgreSQL, and its group takes every digit at the end. `||` is OR here: CONCAT. Only the
 * way to name a group in the new text differs: `$1` in MySQL (ICU), a backslash and 1 in MariaDB (PCRE). Where
 * nothing matches, REGEXP_SUBSTR of MariaDB gives an empty text and that of MySQL NULL: both are NULL here.
 */
export const phoneOfWith =
  (group: (n: number) => string): OtherServer['phoneOf'] =>
  (x, desk, deskOnly) => {
    const small = `LOWER(${x})`;
    const digits = (text: string): string => `REGEXP_REPLACE(${text}, '[^0-9]', '')`;
    const phone = digits(`REGEXP_REPLACE(${small}, '${desk}', '${group(1)}')`);
    const only = `REGEXP_REPLACE(REGEXP_REPLACE(NULLIF(REGEXP_SUBSTR(${small}, '${deskOnly}'), ''), '^${deskOnly}', '${group(1)}'), '^0+(?=[0-9])', '')`;
    return `(CASE WHEN CHAR_LENGTH(${phone}) >= 7 THEN CONCAT(RIGHT(${phone}, 9), COALESCE(CONCAT('w', ${only}), '')) ELSE RIGHT(${digits(x)}, 9) END)`;
  };

export const mysqlFragments: Omit<Dialect, 'other'> & { other: Fragments } = {
  text: (v) => `CAST(${v} AS CHAR)`,
  asText: exactText,
  together: (columns) => columns.join(', '),
  trim: (v) => `TRIM(${v})`,
  chars: (v) => `CHAR_LENGTH(${v})`,
  phone: (v) => `RIGHT(REGEXP_REPLACE(${v}, '[^0-9]', ''), 9)`,
  onlyDigits: (v) => `${v} REGEXP '^[0-9]+$'`,
  anyOf: (v, place) => `(${exactly(v)} IN $${place})`,
  differs: (a, b) => `NOT (${exactly(a)} <=> ${exactly(b)})`,
  same: (a, b) => `${exactly(a)} = ${exactly(b)}`,
  eq: (a, b) => `${exactly(a)} = ${exactly(b)}`,
  ne: (a, b) => `${exactly(a)} <> ${exactly(b)}`,
  eqAny: (v, list) => `(${exactly(v)} IN ${list})`,
  inSelect: (v, rows) =>
    `(${exactly(v)} IN (${rows.map((r) => `SELECT ${exactly(r.value)} FROM ${r.from}`).join(' UNION ')}))`,
  // No operators of a shop here, so a row of values is compared with IN, and the values of this row stay
  // outside the subquery, where no column of `from` can stand for them.
  sameRow: (pairs, from, where) =>
    `((${pairs.map(([here]) => exactly(here)).join(', ')}) IN (SELECT ${pairs.map(([, there]) => exactly(there)).join(', ')} FROM ${from} WHERE ${where}))`,
  // The patterns of the engine given here are in ASCII and do not depend on letter case.
  regex: (t, p) => `(${t} REGEXP ${p})`,
  // The session writes the value itself; a list becomes `(a, b)`.
  param: (n) => `$${n}`,
  // TRIM of these servers takes away a whole text, not a set of signs. A class of signs is the same in ICU
  // and in PCRE; the backslash reaches the pattern as it is (NO_BACKSLASH_ESCAPES).
  trimSet: (v, signs) => {
    // A dash only at the end of the class, where it is no range.
    const set = [...new Set(signs)].filter((s) => s !== '-');
    const signsOf = set
      .map((s) => (/[\\\]^]/.test(s) ? `\\${s}` : s))
      .join('')
      .concat(signs.includes('-') ? '-' : '')
      .replaceAll("'", "''");
    return `REGEXP_REPLACE(${v}, '^[${signsOf}]+|[${signsOf}]+$', '')`;
  },
  toInt: (v) => v,
  numberText: (v) => {
    const text = `TRIM(CAST(${v} AS CHAR))`;
    return `(CASE WHEN ${text} LIKE '%.%' THEN TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM ${text})) ELSE ${text} END)`;
  },
  bareNumber: (v) => `LOWER(REGEXP_REPLACE(${v}, '[ .()/-]', ''))`,
  // MySQL gives up on a long pattern in a long text, and says so: twenty values in one pattern end at 3,000
  // signs, one value alone works at 20,000. So each value goes by itself, and a longer text is searched for
  // the bare value, in bytes: that finds more, never less.
  matches: (v, hers, params) => {
    const each = valuesOf(hers);
    const short = each.map((h) => fits(v, h, params));
    // LIMIT keeps the server from writing the long expression into every comparison again.
    const has = `(SELECT ${each.map((h) => `LOCATE(CAST($${params.push(h.bare)} AS BINARY), loose.t) > 0`).join(' OR ')} FROM (SELECT ${loose(v)} AS t LIMIT 1) loose)`;
    return `(CASE WHEN CHAR_LENGTH(CAST(${v} AS CHAR)) <= 10000 THEN (${short.join(' OR ')}) ELSE ${has} END)`;
  },
  given: (column) => `(${column} IS NOT NULL AND CAST(${column} AS CHAR) <> '0')`,
  nobody: (column) => `(${column} IS NULL OR CAST(${column} AS CHAR) = '0')`,
  someone: (text) => `${text} NOT IN ('', '0')`,
  noOne: (text) => `coalesce(${text}, '') IN ('', '0')`,
  written: (v) => `LOWER(REGEXP_REPLACE(TRIM(CAST(${v} AS CHAR)), '[[:space:]]+', ' '))`,
  both: (a, b) => `CONCAT(CAST(${a} AS CHAR), ' ', CAST(${b} AS CHAR))`,
  some: (condition) => `MAX(${condition})`,
  notOnlyDigits: (v) =>
    `NOT (CAST(${v} AS CHAR) REGEXP '^[[:space:]]*[+]?[0-9]*(?:[.,][0-9]*)?[[:space:]]*$')`,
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
    phoneOf: phoneOfWith((n) => `$${n}`),
    print: (c) => `IFNULL(SHA2(${c}, 256), '-')`,
    sumOf: (d) =>
      `CAST(SUM(CAST(CONV(LEFT(SHA2(${d}, 256), 15), 16, 10) AS DECIMAL(20, 0))) AS CHAR)`,
    locks: { change: ' FOR UPDATE', keep: ' LOCK IN SHARE MODE' },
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
