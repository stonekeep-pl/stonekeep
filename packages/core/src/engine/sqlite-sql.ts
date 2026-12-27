/**
 * The SQL of SQLite: how a value is written into a statement, the fragments of the engine in its words, and the
 * functions SQLite does not have. Those functions are JavaScript of this process, defined on the one connection
 * of a run. No statement and no value leaves the process.
 */
import { createHash } from 'node:crypto';
import { StonekeepError } from '../errors.js';
import type { SqliteFile } from '../optional.js';
import type { ColumnInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import type { Dialect, OtherServer } from './dialect.js';
import type { HerValue, Hers } from './own-values.js';
import { q } from './sql.js';

/** A value that is not sent as text: digits, or bytes as hexadecimal digits. */
interface Digits {
  digits: string;
}
interface Bytes {
  bytes: string;
}

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
/** A number as SQLite reads one. Anything else in a key stays a text, which is what the file holds then. */
const NUMBER = /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,15})?$/;

/**
 * One value as SQL. A text with anything but harmless signs goes as bytes, so that no quote, no NUL and no
 * backslash of a value is ever read as SQL.
 */
export function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'string')
    return /^[\w@.+: -]*$/.test(value)
      ? `'${value}'`
      : `CAST(X'${Buffer.from(value, 'utf8').toString('hex')}' AS TEXT)`;
  if (isList(value)) return `(${value.map(literal).join(', ')})`;
  if (typeof value === 'object') {
    const { digits, bytes } = value as Partial<Digits & Bytes>;
    // A key of a table without STRICT can hold a text in a column of numbers: then it is compared as a text.
    if (typeof digits === 'string') return NUMBER.test(digits) ? digits : literal(digits);
    if (typeof bytes === 'string' && /^(?:[0-9A-Fa-f]{2})*$/.test(bytes)) return `X'${bytes}'`;
  }
  throw new StonekeepError('DATABASE', 'A value cannot be written as SQL');
}

/** A list for `IN`: `(a, b)`, or rows of several values as `(VALUES (a, b), (c, d))`. */
const list = (values: readonly unknown[]): string => {
  if (values.length === 0) return '(SELECT NULL WHERE 0)';
  return values.every(isList) ? `(VALUES ${values.map(literal).join(', ')})` : literal(values);
};

/**
 * `lower` and `upper` of SQLite know the letters of ASCII only. Ours are not put in their place on the
 * connection: an index on `lower(email)` of the file must go on being read with the function that wrote it. Only
 * the statements of the engine name ours, and that is done here.
 */
const OWN: Readonly<Record<string, string>> = { lower: 'sk_lower', upper: 'sk_upper' };

/**
 * The statement as SQLite takes it: the values in place of `$1`, `$2` … outside of quotes, and the few words the
 * engine writes for every server in the way of PostgreSQL or MySQL.
 */
export function render(text: string, params: readonly unknown[] = []): string {
  return (
    text
      // `exactly()` of dialect.ts, written for MySQL: the same thing here is the text, sign by sign.
      .replaceAll('CAST(CONVERT(', '(CAST((')
      .replaceAll(' USING utf8mb4) AS BINARY)', ') AS TEXT) COLLATE BINARY)')
      // Every column of a table: SQLite takes `"t".*` and not `"main"."t".*`.
      .replace(/"main"\.("(?:[^"]|"")+")\.\*/g, '$1.*')
      .replace(
        /\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|count\(\*\)::text|\b(lower|upper)(?=\()|\$(\d+)/gi,
        (found, word?: string, place?: string) => {
          if (found.toLowerCase() === 'count(*)::text') return 'count(*)';
          if (word !== undefined) return OWN[word.toLowerCase()] ?? found;
          if (place === undefined) return found;
          const at = Number(place) - 1;
          if (!(at in params)) throw new StonekeepError('DATABASE', `No value for $${place}`);
          const value = params[at];
          return isList(value) ? list(value) : literal(value);
        },
      )
  );
}

// ------------------------------------------------------------------ functions

/** A pattern of the engine, written for PostgreSQL, as JavaScript reads it. One it cannot read ends the run. */
const patterns = new Map<string, RegExp>();
export function patternOf(pattern: string, flags = ''): RegExp {
  const key = `${flags}/${pattern}`;
  const known = patterns.get(key);
  if (known) return known;
  const js = pattern
    .replaceAll('[[:space:]]', '\\s')
    .replaceAll('[[:digit:]]', '[0-9]')
    .replaceAll('[[:alpha:]]', '\\p{L}')
    .replaceAll('[[:alnum:]]', '[\\p{L}\\p{N}]');
  if (/\[\[:|\[:\w+:\]|\\[mMyYAZ]/.test(js))
    throw new StonekeepError('DATABASE', 'A pattern of the engine cannot be read here');
  let made: RegExp;
  try {
    // `.` also stands for a line break, as in PostgreSQL.
    made = new RegExp(js, `su${flags}`);
  } catch {
    try {
      made = new RegExp(js, `s${flags}`);
    } catch {
      throw new StonekeepError('DATABASE', 'A pattern of the engine cannot be read here');
    }
  }
  if (patterns.size > 5000) patterns.clear();
  patterns.set(key, made);
  return made;
}

/** A value of SQLite as the text `CAST(x AS TEXT)` gives. NULL stays NULL. */
const textOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  if (typeof value === 'number' && Number.isInteger(value)) return value.toFixed(1);
  return typeof value === 'number' || typeof value === 'bigint' ? String(value) : null;
};

const sha256 = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const hash = createHash('sha256');
  hash.update(value instanceof Uint8Array ? value : (textOf(value) ?? ''));
  return hash.digest('hex');
};

/** The names of the functions defined on a connection. A file that uses one of them itself is not changed. */
export const FUNCTIONS = [
  'sk_lower',
  'sk_upper',
  'sk_regexp',
  'sk_re_replace',
  'sk_re_substr',
  'sk_sha256',
  'sk_hexint',
] as const;

export function defineFunctions(file: SqliteFile): void {
  file.define('sk_lower', (x) => textOf(x)?.toLowerCase() ?? null);
  file.define('sk_upper', (x) => textOf(x)?.toUpperCase() ?? null);
  // (pattern, text): 1, 0, or NULL for no text.
  file.define('sk_regexp', (pattern, x) => {
    const [p, t] = [textOf(pattern), textOf(x)];
    return p === null || t === null ? null : patternOf(p).test(t) ? 1n : 0n;
  });
  // Every match is replaced; a group is `$1` in the new text.
  file.define('sk_re_replace', (x, pattern, to) => {
    const [t, p, n] = [textOf(x), textOf(pattern), textOf(to)];
    return t === null || p === null || n === null ? null : t.replace(patternOf(p, 'g'), n);
  });
  // The first match, or NULL.
  file.define('sk_re_substr', (x, pattern) => {
    const [t, p] = [textOf(x), textOf(pattern)];
    return t === null || p === null ? null : (patternOf(p).exec(t)?.[0] ?? null);
  });
  file.define('sk_sha256', sha256);
  file.define('sk_hexint', (x) => {
    const t = textOf(x);
    return t === null || !/^[0-9a-f]{1,12}$/.test(t) ? null : BigInt(`0x${t}`);
  });
}

// ------------------------------------------------------------------ fragments

/** Sign by sign: a column with `COLLATE NOCASE` would call `Was@x` and `was@x` equal, and keeps doing so through CAST. */
const exact = (v: string): string => `(CAST(${v} AS TEXT) COLLATE BINARY)`;
const small = (v: string): string => `sk_lower(CAST(${v} AS TEXT))`;
const string = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** Every column on its own, with its kind: `7`, `'7'`, `7.0`, `X'37'` and NULL are five different things. */
const digest = (columns: readonly string[]): string =>
  `sk_sha256(${columns.map((c) => `quote(${c})`).join(" || ',' || ")})`;

const valuesOf = (hers: Hers): readonly HerValue[] => {
  if (hers.each === undefined || hers.each.length === 0)
    throw new StonekeepError(
      'DATABASE',
      'Her values were not made one by one for this database, so nothing was searched.',
    );
  return hers.each;
};

const HEX = 'lower(hex(randomblob(16)))';

type Fragments = Pick<
  OtherServer,
  'noClash' | 'inColumn' | 'anonymous' | 'isAnonymous' | 'print' | 'sumOf' | 'locks' | 'phoneOf'
>;

export const sqliteFragments: Omit<Dialect, 'other'> & { other: Fragments } = {
  text: (v) => `CAST(${v} AS TEXT)`,
  asText: exact,
  // `count(DISTINCT a, b)` is not SQLite.
  together: (columns) =>
    columns.length === 1 ? (columns[0] ?? '') : `json_array(${columns.join(', ')})`,
  trim: (v) => `trim(${v})`,
  chars: (v) => `length(${v})`,
  phone: (v) => `substr(sk_re_replace(${v}, '[^0-9]', ''), -9)`,
  onlyDigits: (v) => `sk_regexp('^[0-9]+$', ${v})`,
  anyOf: (v, place) => `(${exact(v)} IN $${place})`,
  differs: (a, b) => `(${exact(a)} IS NOT ${exact(b)})`,
  same: (a, b) => `${exact(a)} = ${exact(b)}`,
  eq: (a, b) => `${exact(a)} = ${exact(b)}`,
  ne: (a, b) => `${exact(a)} <> ${exact(b)}`,
  eqAny: (v, values) => `(${exact(v)} IN ${values})`,
  inSelect: (v, rows) =>
    `(${exact(v)} IN (${rows.map((r) => `SELECT ${exact(r.value)} FROM ${r.from}`).join(' UNION ')}))`,
  sameRow: (pairs, from, where) =>
    `((${pairs.map(([here]) => exact(here)).join(', ')}) IN (SELECT ${pairs.map(([, there]) => exact(there)).join(', ')} FROM ${from} WHERE ${where}))`,
  regex: (t, p) => `sk_regexp(${p}, ${t})`,
  // The session writes the value itself; a list becomes `(a, b)`.
  param: (n) => `$${n}`,
  trimSet: (v, signs) => `trim(${v}, ${string(signs)})`,
  toInt: (v) => v,
  // `7.50` and `7.5` are one number; a whole number is written without a point.
  numberText: (v) => {
    const text = `trim(CAST(${v} AS TEXT))`;
    return `(CASE WHEN instr(${text}, '.') > 0 AND instr(${text}, 'e') = 0 THEN rtrim(rtrim(${text}, '0'), '.') ELSE ${text} END)`;
  },
  bareNumber: (v) => `sk_lower(sk_re_replace(${v}, '[ .()/-]', ''))`,
  // Each value by itself, and a piece of it first: the pattern is tried only where that piece stands.
  matches: (v, hers, params) =>
    `(${valuesOf(hers)
      .map(({ pattern, core }) => {
        const there = core === '' ? '' : `instr(${small(v)}, $${params.push(core)}) > 0 AND `;
        return `(${there}sk_regexp($${params.push(pattern)}, ${small(v)}))`;
      })
      .join(' OR ')})`,
  given: (column) => `${column} IS NOT NULL`,
  nobody: (column) => `${column} IS NULL`,
  someone: (text) => `${text} <> ''`,
  noOne: (text) => `coalesce(${text}, '') = ''`,
  written: (v) => `sk_lower(sk_re_replace(trim(CAST(${v} AS TEXT)), '\\s+', ' '))`,
  both: (a, b) => `(CAST(${a} AS TEXT) || ' ' || CAST(${b} AS TEXT))`,
  some: (condition) => `MAX(${condition})`,
  notOnlyDigits: (v) => `NOT sk_regexp('^\\s*[+]?[0-9]*(?:[.,][0-9]*)?\\s*$', CAST(${v} AS TEXT))`,
  yesNo: (condition) => `CASE WHEN ${condition} THEN 'true' ELSE 'false' END`,
  countIf: (condition) => `count(CASE WHEN ${condition} THEN 1 END)`,
  every: (condition) => `MIN(${condition})`,
  digest: (columns) => digest(columns.map(q)),
  rowId: ({ columns, types }, at) =>
    types[0] === 'digest'
      ? `json_array(${digest(columns.map((c) => `${at}${c}`))})`
      : `json_array(${columns
          .map((c, i) => (types[i] === 'bytes' ? `hex(${at}${c})` : `CAST(${at}${c} AS TEXT)`))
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
    phoneOf: (x, desk, deskOnly) => {
      const low = `sk_lower(${x})`;
      const digits = (text: string): string => `sk_re_replace(${text}, '[^0-9]', '')`;
      const phone = digits(`sk_re_replace(${low}, ${string(desk)}, '$1')`);
      const only = `sk_re_replace(sk_re_replace(sk_re_substr(${low}, ${string(deskOnly)}), ${string(`^${deskOnly}`)}, '$1'), '^0+(?=[0-9])', '')`;
      return `(CASE WHEN length(${phone}) >= 7 THEN substr(${phone}, -9) || coalesce('w' || ${only}, '') ELSE substr(${digits(x)}, -9) END)`;
    },
    print: (c) => `ifnull(sk_sha256(${c}), '-')`,
    // Ten digits of each: the sum of eight million rows still fits, and more than that ends with an error.
    sumOf: (d) => `CAST(sum(sk_hexint(substr(sk_sha256(${d}), 1, 10))) AS TEXT)`,
    // No lock on a row here. A run that writes holds the whole file from BEGIN IMMEDIATE on.
    locks: { change: '', keep: '' },
    noClash: (from, rows, keys, select) => {
      const n = `(SELECT ${select} FROM ${from} WHERE ${rows}) n`;
      const filled = keys.map((k) => `n.${q(k)} IS NOT NULL`).join(' AND ');
      const same = keys.map((k) => `t.${q(k)} = n.${q(k)}`).join(' AND ');
      return `SELECT NOT EXISTS (SELECT 1 FROM ${n} WHERE ${filled} GROUP BY ${keys.map((k) => `n.${q(k)}`).join(', ')} HAVING count(*) > 1)
         AND NOT EXISTS (SELECT 1 FROM (SELECT * FROM ${from} WHERE NOT (${rows})) t JOIN ${n} ON ${same}) AS ok`;
    },
    // The column on the left of a comparison decides how texts are compared, so the new value needs nothing.
    inColumn: (value) => value,
    anonymous: (column, rule) => {
      if (column.nullable) return 'NULL';
      switch (valueKind(column)) {
        case 'text':
          return `('anon_' || ${HEX}${rule === 'email' ? ` || '@anonymized.invalid'` : ''})`;
        case 'number':
        case 'boolean':
          return '0';
        case 'date':
          return `'1900-01-01'`;
        case 'json':
          return `'{}'`;
        case 'bytes':
          return `X''`;
        case 'inet':
        case 'uuid':
        case 'other':
          return undefined;
      }
    },
    isAnonymous: (column: ColumnInfo, ref) => {
      if (column.nullable) return `${ref} IS NULL`;
      switch (valueKind(column)) {
        case 'text':
          return `substr(CAST(${ref} AS TEXT), 1, 5) = 'anon_'`;
        case 'number':
        case 'boolean':
          return `${ref} = 0`;
        case 'date':
          return `CAST(${ref} AS TEXT) = '1900-01-01'`;
        case 'json':
          return `CAST(${ref} AS TEXT) = '{}'`;
        case 'bytes':
          return `length(${ref}) = 0`;
        case 'inet':
        case 'uuid':
        case 'other':
          return 'true';
      }
    },
  },
};
