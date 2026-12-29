import type pg from 'pg';
import { StonekeepError } from '../errors.js';

/** Quote an SQL identifier. Every identifier Stonekeep emits goes through this. */
export function q(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function qt(schema: string, table: string): string {
  return `${q(schema)}.${q(table)}`;
}

export function qList(columns: readonly string[]): string {
  return columns.map(q).join(', ');
}

/**
 * A value as text for patterns and for functions on text. A column whose collation does not tell large
 * letters from small ones refuses both (0A000), so the collation of the database is named.
 */
export const asText = (expression: string): string => `(${expression})::text COLLATE "default"`;

/** Equal, as the server means it. `=` alone is whatever stands first in `search_path` or fits best. */
export const EQ = 'OPERATOR(pg_catalog.=)';
/** Not equal, as the server means it. */
export const NE = 'OPERATOR(pg_catalog.<>)';
/** A text against a pattern, as the server means it: `~` alone is looked up in `search_path` too. */
export const MATCHES = 'OPERATOR(pg_catalog.~)';

/**
 * The type of a column as it is written, and for a domain the type under it: a value that is turned into a
 * domain runs the checks of that domain, and those may be functions of the shop.
 */
export const plainType = (type: string, modifier: string): string =>
  `(WITH RECURSIVE b (oid, kind, base) AS (
      SELECT y.oid, y.typtype, y.typbasetype FROM pg_type y WHERE y.oid = ${type}
      UNION ALL SELECT y.oid, y.typtype, y.typbasetype FROM b JOIN pg_type y ON y.oid = b.base WHERE b.kind = 'd')
    SELECT CASE WHEN b.oid = ${type} THEN format_type(b.oid, ${modifier}) ELSE format_type(b.oid, -1) END FROM b WHERE b.kind <> 'd')`;

/** `(a, b)` for composite keys, `a` for single columns. */
export function qTuple(columns: readonly string[]): string {
  return columns.length === 1 ? q(columns[0] ?? '') : `(${qList(columns)})`;
}

const RAW = (value: string): string => value;

/**
 * Type parsers that return Postgres' text representation for every type.
 * Used when copying data so values round-trip exactly (dates, numerics,
 * arrays, json, bytea, ranges ...) without JS conversion.
 */
export const rawTypes = { getTypeParser: (): ((value: string) => string) => RAW };

const EXPORT_PARSERS: Record<number, (value: string) => unknown> = {
  16: (v) => v === 't', // bool
  21: Number, // int2
  23: Number, // int4
  700: Number, // float4
  701: Number, // float8
  114: (v) => JSON.parse(v) as unknown, // json
  3802: (v) => JSON.parse(v) as unknown, // jsonb
};

/** Type parsers for exports: natural JSON types where lossless, text otherwise. */
export const exportTypes = {
  getTypeParser: (oid: number): ((value: string) => unknown) => EXPORT_PARSERS[oid] ?? RAW,
};

const CONDITION_NAMES: Record<string, string> = {
  '23503': 'foreign_key_violation',
  '23505': 'unique_violation',
  '23502': 'not_null_violation',
  '23514': 'check_violation',
  '22001': 'string_data_right_truncation',
  '22P02': 'invalid_text_representation',
  '22007': 'invalid_datetime_format',
  '40001': 'serialization_failure',
  '40P01': 'deadlock_detected',
  '55P03': 'lock_not_available',
  '57014': 'query_canceled',
  '42P01': 'undefined_table',
  '42703': 'undefined_column',
  '42501': 'insufficient_privilege',
  '25006': 'read_only_sql_transaction',
  '28P01': 'invalid_password',
  '3D000': 'invalid_catalog_name',
};

/**
 * An answer of the server, told by its fields: loading the driver for `instanceof` would make `pg`
 * necessary for everybody who only reads a catalog or calculates a retention plan.
 */
export const isDatabaseError = (error: unknown): error is pg.DatabaseError =>
  error instanceof Error &&
  'code' in error &&
  typeof error.code === 'string' &&
  ('severity' in error || 'length' in error);

/**
 * Convert any database/driver error into a StonekeepError WITHOUT the
 * server message or detail — those can echo data values, e.g.
 * `Key (email)=(jane@example.com) already exists`. Only the SQLSTATE and
 * identifiers (table, column, constraint) are kept. The original error is
 * deliberately not attached as `cause`.
 */
export function sanitizeDbError(error: unknown, context: string): StonekeepError {
  if (error instanceof StonekeepError) return error;
  if (isDatabaseError(error)) {
    const code = error.code ?? 'unknown';
    const parts = [
      `Database error ${code}${CONDITION_NAMES[code] ? ` (${CONDITION_NAMES[code]})` : ''} during ${context}`,
    ];
    // 42501 names the table only in its text. A name is taken from the English text alone, and only
    // where it is a plain name: nothing else of a message of the server is ever repeated.
    const denied =
      code === '42501' && !error.table
        ? /^permission denied for (?:table|view|materialized view|foreign table|relation) ([\p{L}_][\p{L}\p{N}_$]{0,62})$/u.exec(
            error.message,
          )?.[1]
        : undefined;
    if (error.table ?? denied) parts.push(`table "${error.table ?? denied ?? ''}"`);
    if (error.column) parts.push(`column "${error.column}"`);
    // MySQL and MariaDB: the right that the server said is missing (`DELETE command denied`), only that word.
    const { command } = error as { command?: unknown };
    if (typeof command === 'string' && /^(?:SELECT|INSERT|UPDATE|DELETE)$/.test(command))
      parts.push(`command "${command}"`);
    if (error.constraint) parts.push(`constraint "${error.constraint}"`);
    return new StonekeepError('DATABASE', parts.join(', '));
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  return new StonekeepError(
    'DATABASE',
    `Database connection or driver error during ${context}${code ? ` (${code})` : ''}`,
  );
}

/**
 * A quoted name, a text, or a mark for a value outside both: `"cena$1"` and `'$1'` hold no mark. With the
 * mark comes the type it is cast to on the spot (`$1::text`, `$2::text[]`), if any.
 */
const MARK = /"(?:[^"]|"")*"|'(?:[^']|'')*'|\$(\d+)(\s*::\s*[A-Za-z_][A-Za-z0-9_.]*(?:\s*\[\])?)?/g;

/**
 * A statement as the server can type it, with its values numbered again from 1.
 *
 * Only the values its text uses: a value that an optional part of the text would have used cannot be typed
 * by the server (42P18), and with positional marks it would shift every value after it.
 *
 * And one mark for one type: the server types a mark once, by its first use, so `$1::text IS NOT NULL AND
 * "id" = $1` compares an integer key with a text (42883). A value that is cast in one place and bare in
 * another, or cast to two types, gets a mark for each, with the same value behind them. Every statement of
 * a run passes here, so no statement has to remember it.
 */
export function onlyUsed(text: string, values: readonly unknown[]): [string, unknown[]] {
  const kind = (cast?: string): string => (cast ?? '').replace(/\s+/g, '').toLowerCase();
  /** `3` for the bare `$3`, `3::text` for the cast one: each is a mark of its own. */
  const seen = new Map<string, number>();
  for (const m of text.matchAll(MARK))
    if (m[1] !== undefined) seen.set(`${m[1]}${kind(m[2])}`, Number(m[1]));
  const used = [...seen].sort(([, a], [, b]) => a - b);
  if (used.length === values.length && used.every(([, n], i) => n === i + 1))
    return [text, [...values]];
  const now = new Map(used.map(([key], i) => [key, i + 1]));
  return [
    text.replace(MARK, (whole: string, n?: string, cast?: string) =>
      n === undefined ? whole : `$${now.get(`${n}${kind(cast)}`) ?? n}${cast ?? ''}`,
    ),
    used.map(([, n]) => values[n - 1]),
  ];
}
