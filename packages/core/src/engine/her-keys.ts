/** The ids and numbers the person is called by, to compare with columns that have no foreign key. */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { isDeed } from './key-names.js';
import { sqlOf } from './dialect.js';
import { q, qt } from './sql.js';

export interface HerKey {
  /** Column of the table of people. */
  column: string;
  value: string;
  type: string;
  /**
   * Somebody else in the table of people has the same value in this column, so alone it names nobody:
   * `nr = 5` in two shops. With the other columns of a unique key of that table it does (`sklep_id` beside
   * `nr`); they are here with her values. Empty: no unique key says more.
   */
  shared?: { column: string; value: string }[];
  /** The key of the request or of the table: any column that names a person may hold it. */
  own?: true;
}

/** What a column names beside the person: `firma` for `firma_id`, `crm` for `id_crm`; nothing for `id`. */
const thingOf = (column: string): string | undefined => {
  const n = normalizeName(column);
  return /^(.+)_id$/.exec(n)?.[1] ?? /^id_(.+)$/.exec(n)?.[1];
};
/** Columns that are compared with the same columns of other tables: numbers, ids, or ids of one thing. */
const groupOf = (column: string, own: boolean): string =>
  called(column) === 'number' ? 'number' : own ? '' : `id ${thingOf(column) ?? ''}`.trim();

/** `klient_id` holds an id, `klient_nr` a number people are called by: not the same values. */
const called = (column: string): 'number' | 'id' =>
  /(?:^|_)(?:nr|no|numer|number|num|kod|code)$/.test(normalizeName(column)) ? 'number' : 'id';

/** Words of lists: `kraj_id = 2` in her row is her country, and 2 is no number of hers. */
const LIST =
  /^(?:kraj|country|jezyk|language|lang|locale|waluta|currency|region|wojewodztwo|province|state|stan|status|typ|type|grupa|group|kategoria|category|sklep|shop|store|oddzial|branch|plec|gender|strefa|zone|podatek|tax|tryb|mode|zrodlo|source|kanal|channel)$/;

/** The columns of the table of people that hold a number she is called by, not a pointer to anything. */
export function herKeyColumns(catalog: Catalog, config: ConnectorConfig): ColumnInfo[] {
  const { table: person, key } = config.subject;
  const info = catalog.tables.get(person);
  return (info?.columns ?? []).filter(({ name }) => {
    const n = normalizeName(name);
    const pointer = /^(.+)_id$/.exec(n)?.[1] ?? /^id_(.+)$/.exec(n)?.[1];
    return (
      (name === key ||
        info?.primaryKey.includes(name) === true ||
        // A number the table of people allows only once (`nr_klienta int UNIQUE`) is a number of hers.
        info?.unique?.some((u) => u.length === 1 && u[0] === name) === true ||
        /(?:^|_)(?:id|uuid|guid|nr|no|numer|number|num|kod|code|login|username)$/.test(n)) &&
      !catalog.foreignKeys.some((fk) => fk.table === person && fk.columns.includes(name)) &&
      (name === key ||
        pointer === undefined ||
        (!LIST.test(pointer) &&
          ![...catalog.tables.keys()].some(
            (t) =>
              t !== person && [pointer, `${pointer}s`, `${pointer}es`].includes(normalizeName(t)),
          )))
    );
  });
}

/**
 * The other columns of the shortest unique index of the table of people that holds this column with
 * others: `sklep_id` for `nr` under `UNIQUE (sklep_id, nr)`. Empty: no index says more than the number.
 */
export function besideOf(catalog: Catalog, config: ConnectorConfig, column: string): string[] {
  const [beside = []] = (catalog.tables.get(config.subject.table)?.unique ?? [])
    .filter((u) => u.includes(column))
    .map((u) => u.filter((c) => c !== column))
    .sort((x, y) => x.length - y.length);
  return beside;
}

export async function herKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<HerKey[]> {
  const { table: person, key } = config.subject;
  const at = qt(catalog.schema, person);
  const out: HerKey[] = [];
  const sql = sqlOf(catalog);
  const all = herKeyColumns(catalog, config);
  const isOwn = (c: string): boolean =>
    c === key || catalog.tables.get(person)?.primaryKey.includes(c) === true;
  const group = (c: string): string => groupOf(c, isOwn(c)).replace(/^$/, 'id');
  for (const column of all) {
    const { name } = column;
    // The key of the request is she, whatever else is true. Any other number may be somebody else's too:
    // the rows say so, and where the server keeps it from being there twice they never do.
    const beside = name === key ? [] : besideOf(catalog, config, name);
    const same = (alias: string): string => sql.trim(sql.asText(`${alias}.${q(name)}`));
    const twice =
      name === key
        ? 'false'
        : // In any column that is compared with the same columns elsewhere: her `nr` 5 and his `kod` 5.
          `EXISTS (SELECT 1 FROM ${at} o WHERE ${sql.differs(`o.${q(key)}`, `p.${q(key)}`)} AND (${all
            .filter((c) => group(c.name) === group(name))
            .map((c) => sql.eq(sql.trim(sql.asText(`o.${q(c.name)}`)), same('p')))
            .join(' OR ')}))`;
    const r = await client.query<Record<string, string | null>>(
      `SELECT DISTINCT ${sql.text(`p.${q(name)}`)} AS v, ${sql.yesNo(twice)} AS n${beside
        .map((c, i) => `, ${sql.trim(sql.asText(`p.${q(c)}`))} AS b${i}`)
        .join('')}
         FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    for (const row of r.rows) {
      const value = row.v?.trim() ?? '';
      if (value === '') continue;
      const parts = beside.map((c, i) => ({ column: c, value: row[`b${i}`] ?? '' }));
      out.push({
        column: name,
        value,
        type: column.udtName,
        ...(isOwn(name) ? { own: true as const } : {}),
        ...(row.n === 'true' ? { shared: parts.some((p) => p.value === '') ? [] : parts } : {}),
      });
    }
  }
  return out;
}

/**
 * What to look for in a column that is called like the key of a person; nothing: not settled. A column of
 * the table of people that names something else (`firma_id`, `crm_id`) is compared only where the column
 * carries that word too (`klient_crm_id`): `klient_id` holds her id, never the number of her firm.
 */
export function keysFor<T extends Pick<HerKey, 'column' | 'own'>>(
  hers: readonly T[],
  column: string,
): T[] {
  const numbers = hers.filter((h) => called(h.column) === 'number');
  if (called(column) === 'number') return numbers;
  const words = normalizeName(column).split('_');
  return hers.filter((h) => {
    if (numbers.includes(h)) return false;
    const thing = h.own === true ? undefined : thingOf(h.column);
    return thing === undefined || thing.split('_').every((w) => words.includes(w));
  });
}

/** In a column of whole numbers 7 is written in one way only. */
const WHOLE = /^(?:int[248]|oid)$/;
/** `7` as other programs and people write it: `007`, `7.0`, `+7`. */
function writtenOtherwise(values: readonly string[]): string | undefined {
  const digits = values.filter((v) => /^\d+$/.test(v)).map((v) => v.replace(/^0+(?=\d)/, ''));
  return digits.length > 0 ? `^[+]?0*(?:${[...new Set(digits)].join('|')})(?:[.,]0+)?$` : undefined;
}

/**
 * The column of another table that holds the same as `part` of the table of people beside her number:
 * `sklep_id` beside `klient_nr`, or `klient_sklep_id`.
 */
export function partHere(
  columns: readonly ColumnInfo[],
  column: string,
  her: string,
  part: string,
): string | undefined {
  const [c, h, p] = [normalizeName(column), normalizeName(her), normalizeName(part)];
  const prefix = c.endsWith(h) ? c.slice(0, c.length - h.length) : undefined;
  const names = [p, ...(prefix === undefined || prefix === '' ? [] : [`${prefix}${p}`])];
  return columns.find((x) => x.name !== column && names.includes(normalizeName(x.name)))?.name;
}

export interface KeyMatch {
  /** Her key, and nobody else's. */
  hers: string;
  /** Her number and another person's too, and nothing in the row says which of them is meant. */
  shared: string;
  /** Her number written another way. Hers only if a person says so. */
  alike: string;
}

/**
 * How the rows of a column called like the key of a person compare with `keys` (see `keysFor`), as SQL;
 * adds its values to `params`. A number she shares with somebody else is hers only together with the rest
 * of the unique key, when this table has those columns too. Without them it is nobody's alone.
 */
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
): KeyMatch;
/**
 * Only `hers`, for the question "does this row name somebody else": her number written another way names
 * nobody else, so it counts here. A statement may hold no value it does not use.
 */
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
  only: 'hers',
): Pick<KeyMatch, 'hers'>;
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
  only?: 'hers',
): KeyMatch {
  const columns = catalog.tables.get(table)?.columns ?? [];
  const sql = sqlOf(catalog);
  const value = (c: string): string => sql.trim(sql.asText(q(c)));
  const v = value(column);
  const add = (x: unknown, type: string): string => {
    params.push(x);
    return sql.param(params.length, type);
  };
  const all = only === undefined;
  const alone = keys.filter((k) => k.shared === undefined);
  // Her own key says who she is: the same value in another number of hers adds no doubt.
  const sure = new Set(alone.filter((k) => k.own === true).map((k) => k.value));
  const twice = keys.filter((k) => k.shared !== undefined && !sure.has(k.value));
  const hers = [
    sql.eqAny(
      v,
      add(
        alone.map((k) => k.value),
        'text[]',
      ),
    ),
  ];
  const shared: string[] = [];
  for (const k of twice) {
    const parts = (k.shared ?? []).map((p) => ({
      value: p.value,
      here: partHere(columns, column, k.column, p.column),
    }));
    const whole = parts.flatMap((p) =>
      p.here === undefined ? [] : [{ at: value(p.here), is: p.value }],
    );
    if (whole.length === 0 || whole.length < parts.length) {
      if (all) shared.push(sql.eq(v, add(k.value, 'text')));
      continue;
    }
    const is = sql.eq(v, add(k.value, 'text'));
    hers.push(`(${[is, ...whole.map((p) => sql.eq(p.at, add(p.is, 'text')))].join(' AND ')})`);
    // A part that is not filled in says nothing.
    if (all)
      shared.push(
        `(${is} AND (${whole.map((p) => sql.eq(`coalesce(${p.at}, '')`, "''")).join(' OR ')}))`,
      );
  }
  let alike = 'false';
  const text = !WHOLE.test(columns.find((c) => c.name === column)?.udtName ?? '');
  if (!all && text) {
    const other = writtenOtherwise(keys.map((k) => k.value));
    if (other !== undefined) hers.push(sql.regex(v, add(other, 'text')));
  }
  if (all && text) {
    const exact = (): string =>
      sql.eqAny(
        v,
        add(
          keys.map((k) => k.value),
          'text[]',
        ),
      );
    const [mine, both] = [alone, twice].map((list) => writtenOtherwise(list.map((k) => k.value)));
    if (mine !== undefined) alike = `(${sql.regex(v, add(mine, 'text'))} AND NOT ${exact()})`;
    if (both !== undefined) shared.push(`(${sql.regex(v, add(both, 'text'))} AND NOT ${exact()})`);
  }
  return {
    hers: hers.length === 1 ? (hers[0] ?? 'false') : `(${hers.join(' OR ')})`,
    shared: shared.length === 0 ? 'false' : `(${shared.join(' OR ')})`,
    alike,
  };
}

/**
 * `import` in a text column `created_by` is no person where people have numbers: only digits count
 * there. Every other column with the name of a person counts whatever it holds.
 */
export function onlyDigits(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): boolean {
  const isText = (t: string, c: string): boolean => {
    const type = catalog.tables.get(t)?.columns.find((x) => x.name === c)?.udtName ?? '';
    return !/^(?:int[248]|numeric|oid)$/.test(type);
  };
  const { table: person } = config.subject;
  const ids = catalog.tables.get(person)?.primaryKey ?? [];
  return (
    isDeed(column) && isText(table, column) && ids.length > 0 && !ids.some((c) => isText(person, c))
  );
}
