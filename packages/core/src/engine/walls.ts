/**
 * A row that its own key gives to another customer is his. An answer about something else never pulls it in:
 * not a link of the config written after a question about other rows, not a link the program infers, not a
 * list she added an entry to, and not a declared key from a row of hers above it: his order in a category
 * she made is his order. The cloud found 212 such rows deleted, 218 changed and 18 copied (105be2f), and on
 * 569539a his order offered for deletion as "her row that also concerns others".
 */
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { pointsAt } from './graph.js';
import { besideOf, herKeyColumns, keysFor, partHere } from './her-keys.js';
import { isClearKey, namesPerson, personKeys } from './key-names.js';
import { sqlOf } from './dialect.js';
import { q, qt } from './sql.js';
import { keysWithoutLink } from './unclear-rows.js';

/**
 * SQL for the rows of this table that a clear key gives to another person who exists, and none to her:
 * `klient_id` with a key or without one. A guest (`0`, `-1`, an empty text), a customer who is gone and her
 * own number written another way are nobody's here: such a row stays a question and is never left out in
 * silence. A number that she and another person both have (`nr = 5` in two shops) proves nothing for her:
 * such a row is held like his, also below a row of hers, and the search names it or asks about it with the
 * rest of the unique key (`holdsKey`). Uses `$1`, the key of the person. Undefined: the table has no such key.
 */
export function hisOwn(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
): string | undefined {
  const { schema } = catalog;
  const { table: person, key } = config.subject;
  if (table === person) return undefined;
  const herRow = `${q(key)} = $1`;
  const clear = personKeys(catalog, person, table).filter((fk) => isClearKey(fk, person));
  const ownKeys = [key, ...(catalog.tables.get(person)?.primaryKey ?? [])];
  const mine = herKeyColumns(catalog, config).map((c) => ({
    column: c.name,
    ...(ownKeys.includes(c.name) ? { own: true as const } : {}),
  }));
  const loose = keysWithoutLink(catalog, config, table)
    .filter((c) => namesPerson(c, person))
    .map((c) => ({ c, of: keysFor(mine, c).map((k) => k.column) }))
    .filter((x) => x.of.length > 0);
  if (clear.length + loose.length === 0) return undefined;
  const columns = catalog.tables.get(table)?.columns ?? [];
  // Compared as the search compares them: spaces around a value do not count.
  const sql = sqlOf(catalog);
  const same = (x: string): string => sql.trim(sql.asText(x));
  const of = (c: string, people: readonly string[], who: string): string =>
    sql.inSelect(
      same(q(c)),
      people.map((x) => ({
        value: same(`p.${q(x)}`),
        from: `${qt(schema, person)} p WHERE ${who}`,
      })),
    );
  /** Her number, and nobody else's: by the number alone, or with the rest of a unique key in this row. */
  const proven = (c: string, x: string, people: readonly string[]): string => {
    // Her own key is she. Any other number of hers only when nobody else has it in a column that is
    // compared with this one: her `login` 7 against his `uuid` 7.
    const alone =
      x === key
        ? of(c, [x], `p.${herRow}`)
        : `(${of(c, [x], `p.${herRow}`)} AND NOT ${of(c, people, `NOT (p.${herRow})`)})`;
    const beside = x === key ? [] : besideOf(catalog, config, x);
    const here = beside.map((part) => partHere(columns, c, x, part));
    if (beside.length === 0 || here.some((h) => h === undefined)) return alone;
    // Each part with the operator of the server: a row compared with `IN` would look `=` up in `search_path`.
    // The values of this row get names first, so that `sklep_id` is not read as the column of the person.
    const parts = [x, ...beside];
    const mineHere = [c, ...here.map((h) => h ?? '')];
    const pairs = parts.map((h, i) => [same(q(mineHere[i] ?? '')), same(`p.${q(h)}`)] as const);
    return `(${alone} OR ${sql.sameRow(pairs, `${qt(schema, person)} p`, `p.${herRow}`)})`;
  };
  const isHers = [
    ...clear.map((fk) => `coalesce(${pointsAt(schema, fk, herRow)}, false)`),
    ...loose.flatMap(({ c, of: people }) =>
      people.map((x) => `coalesce(${proven(c, x, people)}, false)`),
    ),
  ];
  const isHis = [
    ...clear.map((fk) => `coalesce(${pointsAt(schema, fk, `NOT (${herRow})`)}, false)`),
    ...loose.map(({ c, of: people }) => `coalesce(${of(c, people, `NOT (p.${herRow})`)}, false)`),
  ];
  return `((${isHis.join(' OR ')}) AND NOT (${isHers.join(' OR ')}))`;
}
