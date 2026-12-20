import type { ColumnInfo } from './catalog.js';

export type ValueKind =
  'text' | 'number' | 'boolean' | 'date' | 'inet' | 'uuid' | 'json' | 'bytes' | 'other';

const KINDS: Record<string, ValueKind> = {
  text: 'text',
  varchar: 'text',
  bpchar: 'text',
  citext: 'text',
  name: 'text',
  int2: 'number',
  int4: 'number',
  int8: 'number',
  numeric: 'number',
  float4: 'number',
  float8: 'number',
  money: 'number',
  bool: 'boolean',
  date: 'date',
  timestamp: 'date',
  timestamptz: 'date',
  inet: 'inet',
  cidr: 'inet',
  uuid: 'uuid',
  json: 'json',
  jsonb: 'json',
  bytea: 'bytes',
};

/**
 * No e-mail, phone or number of a person fits in these: truth values, times, measures, places on a map,
 * addresses of computers, ids of the server itself. Every other type is searched as the text it shows, also
 * one that nobody here has heard of.
 */
const NO_VALUE = new Set(
  (
    'bool date timestamp timestamptz time timetz interval float4 float8 money int2 bit varbit char ' +
    'point line lseg box path polygon circle geometry geography raster box2d box3d vector halfvec sparsevec ' +
    'inet cidr macaddr macaddr8 oid tid xid xid8 cid pg_lsn txid_snapshot pg_snapshot ' +
    'regclass regcollation regconfig regdictionary regnamespace regoper regoperator regproc regprocedure regrole regtype lo ' +
    'daterange tsrange tstzrange datemultirange tsmultirange tstzmultirange'
  ).split(' '),
);
/** By the name of the type; an array goes by its elements. */
export const canHoldValue = (udtName: string): boolean => !NO_VALUE.has(udtName.replace(/^_/, ''));
/** Bytes that mean something only to the program that wrote them. */
export const isFile = (udtName: string): boolean => /^_?bytea$/.test(udtName);

export function valueKind(column: ColumnInfo): ValueKind {
  return KINDS[column.udtName] ?? 'other';
}

/** Truncate a generated value to the column's declared length. */
export function fitLength(value: string, column: ColumnInfo): string {
  return column.maxLength !== null && value.length > column.maxLength
    ? value.slice(0, column.maxLength)
    : value;
}
