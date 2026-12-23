/**
 * A row that its own key gives to another customer is his. An answer about something else never pulls it in:
 * not a link of the config written after a question about other rows, not a link the program infers, not a
 * list she added an entry to. The cloud found 212 such rows deleted, 218 changed and 18 copied (105be2f).
 */
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { pointsAt } from './graph.js';
import { herKeyColumns, keysFor } from './her-keys.js';
import { isClearKey, namesPerson, personKeys } from './key-names.js';
import { q, qt } from './sql.js';
import { keysWithoutLink } from './unclear-rows.js';

/**
 * SQL for the rows of this table that a clear key gives to somebody else and none to her: `klient_id` with
 * a key or without one. Uses `$1`, the key of the person. Undefined: the table has no such key.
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
  const value = (c: string): string => `btrim(${q(c)}::text)`;
  const hers = (c: string, of: readonly string[]): string =>
    `${value(c)} IN (${of.map((x) => `SELECT btrim(p.${q(x)}::text) FROM ${qt(schema, person)} p WHERE p.${herRow}`).join(' UNION ')})`;
  const isHers = [
    ...clear.map((fk) => `coalesce(${pointsAt(schema, fk, herRow)}, false)`),
    ...loose.map(({ c, of }) => `coalesce(${hers(c, of)}, false)`),
  ];
  const isHis = [
    ...clear.map(
      (fk) =>
        `(${fk.columns.map((c) => `${q(c)} IS NOT NULL`).join(' AND ')} AND NOT coalesce(${pointsAt(schema, fk, herRow)}, false))`,
    ),
    ...loose.map(
      ({ c, of }) => `(coalesce(${value(c)}, '') <> '' AND NOT coalesce(${hers(c, of)}, false))`,
    ),
  ];
  return `((${isHis.join(' OR ')}) AND NOT (${isHers.join(' OR ')}))`;
}
