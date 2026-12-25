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
import { normalizeName } from '../normalize.js';
import { bareName, isClearKey, isDeed, namesPerson, namesTable, personKeys } from './key-names.js';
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
  const s = sides(catalog, config, table, true);
  return s && `((${s.isHis.join(' OR ')}) AND NOT (${s.isHers.join(' OR ')}))`;
}

/**
 * The columns without a foreign key by which `hisOwn` gives a row to another customer although they are not
 * called like the key of a customer: `autor_id`, `od_id`. A person who knows that such a column never names
 * a customer says so about the column (`notPerson`), and a question names that way.
 */
export function hisByGuess(catalog: Catalog, config: ConnectorConfig, table: string): string[] {
  const person = config.subject.table;
  return (sides(catalog, config, table, true)?.columns ?? []).filter(
    (c) =>
      !namesPerson(c, person) &&
      !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c)),
  );
}

/**
 * SQL for the rows of this table that their own columns of a customer give to nobody: empty, a guest, a
 * customer who is gone, a number nobody can place. Below a row of hers such a row is not hers until a person
 * says so; a row of a table without any such column (the items of her order) is. Uses `$1` like `hisOwn`.
 */
export function nobodysOwn(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
): { sql: string; columns: string[] } | undefined {
  const s = sides(catalog, config, table);
  return s && { sql: `NOT (${[...s.isHis, ...s.isHers].join(' OR ')})`, columns: s.columns };
}

/**
 * SQL: this column, called like the key of a customer and without a foreign key, holds the number of another
 * person who exists. A guest (`0`), a customer who is gone and a number nobody has name nobody. Uses `$1`.
 * Undefined: the column is not compared with any number of the table of people.
 */
export function otherExists(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): string | undefined {
  const { table: person, key } = config.subject;
  if (!namesPerson(column, person)) return undefined;
  const ownKeys = [key, ...(catalog.tables.get(person)?.primaryKey ?? [])];
  const people = keysFor(
    herKeyColumns(catalog, config).map((c) => ({
      column: c.name,
      ...(ownKeys.includes(c.name) ? { own: true as const } : {}),
    })),
    column,
  );
  if (people.length === 0) return undefined;
  const sql = sqlOf(catalog);
  const same = (x: string): string => sql.trim(sql.asText(x));
  return `coalesce(${sql.inSelect(
    same(q(column)),
    people.map((x) => ({
      value: same(`p.${q(x.column)}`),
      from: `${qt(catalog.schema, person)} p WHERE NOT (p.${q(key)} = $1)`,
    })),
  )}, false)`;
}

function sides(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  /**
   * Also columns that only may name a person (`autor_id`, `od_id`): the number of another customer who
   * exists in one of them makes a row his, as long as no key of hers is in the row. Not a column that says
   * who typed the row in (`created_by`), not an e-mail, and not one called like another table
   * (`pracownik_id` beside `pracownicy`).
   */
  wide = false,
): { isHis: string[]; isHers: string[]; columns: string[] } | undefined {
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
  const elsewhere = (c: string): boolean =>
    [...catalog.tables.keys()].some((t) => t !== person && namesTable(bareName(c), t));
  const loose = keysWithoutLink(catalog, config, table)
    .filter(
      (c) =>
        namesPerson(c, person) ||
        (wide && !isDeed(c) && !/(?:mail|email)$/.test(normalizeName(c)) && !elsewhere(c)),
    )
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
  return {
    isHis,
    isHers,
    columns: [...clear.flatMap((fk) => fk.columns), ...loose.map((l) => l.c)],
  };
}
