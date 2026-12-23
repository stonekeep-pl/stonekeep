/** The ids and numbers the person is called by, to compare with columns that have no foreign key. */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { isDeed } from './key-names.js';
import { q, qt } from './sql.js';

export interface HerKey {
  /** Column of the table of people. */
  column: string;
  value: string;
  type: string;
}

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

export async function herKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<HerKey[]> {
  const { table: person, key } = config.subject;
  const out: HerKey[] = [];
  for (const column of herKeyColumns(catalog, config)) {
    const { name } = column;
    const r = await client.query<{ v: string | null }>(
      `SELECT DISTINCT ${q(name)}::text AS v FROM ${qt(catalog.schema, person)} WHERE ${q(key)} = $1`,
      [subject],
    );
    for (const { v } of r.rows) {
      const value = v?.trim() ?? '';
      if (value !== '') out.push({ column: name, value, type: column.udtName });
    }
  }
  return out;
}

/** What to look for in a column that is called like the key of a person; nothing: not settled. */
export function keysFor<T extends Pick<HerKey, 'column'>>(hers: readonly T[], column: string): T[] {
  const numbers = hers.filter((h) => called(h.column) === 'number');
  return called(column) === 'number' ? numbers : hers.filter((h) => !numbers.includes(h));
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
