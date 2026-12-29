import type { Catalog, ColumnInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import { EQ } from './sql.js';

const RANDOM_HEX = `replace(gen_random_uuid()::text, '-', '')`;

function limit(expr: string, column: ColumnInfo): string {
  return column.maxLength === null ? expr : `left(${expr}, ${column.maxLength})`;
}

/**
 * SQL expression that irreversibly replaces a personal-data value in place.
 * Nullable columns become NULL. Otherwise a random (non-deterministic)
 * placeholder of the right type is used, so unique constraints still hold.
 * Returns `undefined` when the type cannot be anonymized safely.
 */
export function anonymizeExpression(
  column: ColumnInfo,
  rule: string,
  catalog?: Pick<Catalog, 'sql'>,
): string | undefined {
  const { other } = catalog?.sql ?? {};
  if (other) return other.anonymous(column, rule);
  if (column.nullable) return 'NULL';
  switch (valueKind(column)) {
    case 'text':
      return rule === 'email'
        ? limit(`'anon_' || ${RANDOM_HEX} || '@anonymized.invalid'`, column)
        : limit(`'anon_' || ${RANDOM_HEX}`, column);
    case 'number':
      return '0';
    case 'boolean':
      return 'false';
    case 'date':
      return `'1900-01-01'`;
    case 'inet':
      return `'0.0.0.0'`;
    case 'uuid':
      return 'gen_random_uuid()';
    case 'json':
      return `'{}'`;
    case 'bytes':
      return `''::bytea`;
    case 'other':
      return undefined;
  }
}

/**
 * SQL condition that is true when `ref` holds a value `anonymizeExpression` would have written. It
 * is read back after the update, because a trigger can silently restore the old value. Random UUIDs
 * cannot be told from real ones, so for them the condition is always true.
 */
export function looksAnonymized(
  column: ColumnInfo,
  ref: string,
  catalog?: Pick<Catalog, 'sql'>,
): string {
  const { other } = catalog?.sql ?? {};
  if (other) return other.isAnonymous(column, ref);
  if (column.nullable) return `${ref} IS NULL`;
  switch (valueKind(column)) {
    case 'text':
      return `pg_catalog.starts_with(${ref}::text, '${'anon_'.slice(0, column.maxLength ?? undefined)}')`;
    case 'number':
      return `${ref}::numeric ${EQ} 0::numeric`; // `money` has no operator for integers
    case 'boolean':
      return `${ref}::boolean ${EQ} false`;
    case 'date':
      return `${ref}::date ${EQ} '1900-01-01'::date`;
    case 'inet':
      return `pg_catalog.host(${ref}::inet) ${EQ} '0.0.0.0'::text`;
    case 'json':
      return `${ref}::text ${EQ} '{}'::text`;
    case 'bytes':
      return `pg_catalog.octet_length(${ref}::bytea) ${EQ} 0`;
    case 'uuid':
    case 'other':
      return 'true';
  }
}
