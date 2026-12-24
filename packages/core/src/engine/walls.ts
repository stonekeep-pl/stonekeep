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
import { herKeyColumns, keysFor } from './her-keys.js';
import { isClearKey, namesPerson, personKeys } from './key-names.js';
import { asText, q, qt } from './sql.js';
import { keysWithoutLink } from './unclear-rows.js';

/**
 * SQL for the rows of this table that a clear key gives to another person who exists, and none to her:
 * `klient_id` with a key or without one. A guest (`0`, `-1`, an empty text), a customer who is gone and her
 * own number written another way are nobody's here: such a row stays a question and is never left out in
 * silence. Uses `$1`, the key of the person. Undefined: the table has no such key.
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
  const mine = herKeyColumns(catalog, config).map((c) => ({ column: c.name }));
  const loose = keysWithoutLink(catalog, config, table)
    .filter((c) => namesPerson(c, person))
    .map((c) => ({ c, of: keysFor(mine, c).map((k) => k.column) }))
    .filter((x) => x.of.length > 0);
  if (clear.length + loose.length === 0) return undefined;
  // Compared as the search compares them: spaces around a value do not count.
  const same = (x: string): string => `btrim(${asText(x)})`;
  const of = (c: string, people: readonly string[], who: string): string =>
    `${same(q(c))} IN (${people.map((x) => `SELECT ${same(`p.${q(x)}`)} FROM ${qt(schema, person)} p WHERE ${who}`).join(' UNION ')})`;
  const isHers = [
    ...clear.map((fk) => `coalesce(${pointsAt(schema, fk, herRow)}, false)`),
    ...loose.map(({ c, of: people }) => `coalesce(${of(c, people, `p.${herRow}`)}, false)`),
  ];
  const isHis = [
    ...clear.map((fk) => `coalesce(${pointsAt(schema, fk, `NOT (${herRow})`)}, false)`),
    ...loose.map(({ c, of: people }) => `coalesce(${of(c, people, `NOT (p.${herRow})`)}, false)`),
  ];
  return `((${isHis.join(' OR ')}) AND NOT (${isHers.join(' OR ')}))`;
}
