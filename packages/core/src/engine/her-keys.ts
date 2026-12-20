/** The ids and numbers the person is called by, to compare with columns that have no foreign key. */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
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

export async function herKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<HerKey[]> {
  const { table: person, key } = config.subject;
  const info = catalog.tables.get(person);
  const out: HerKey[] = [];
  for (const column of info?.columns ?? []) {
    const { name } = column;
    if (
      name !== key &&
      info?.primaryKey.includes(name) !== true &&
      !/(?:^|_)(?:id|uuid|guid|nr|no|numer|number|num|kod|code|login|username)$/.test(
        normalizeName(name),
      )
    )
      continue;
    if (catalog.foreignKeys.some((fk) => fk.table === person && fk.columns.includes(name)))
      continue;
    const r = await client.query<{ v: string | null }>(
      `SELECT DISTINCT ${sqlOf(catalog).text(q(name))} AS v FROM ${qt(catalog.schema, person)} WHERE ${q(key)} = $1`,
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
export function keysFor(hers: readonly HerKey[], column: string): HerKey[] {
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
