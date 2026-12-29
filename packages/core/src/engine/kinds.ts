/**
 * `osoba_id` beside `osoba_typ`: the number alone does not say who it is. Customer 1 and supplier 1
 * have the same one, and a database has no foreign key for such a column, so only the config can
 * claim that it leads to one table. Followed blindly, it gives the rows of one person to another.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { bareName, keyName, namesTable } from './key-names.js';
import { q, qt } from './sql.js';

/** A key of the config that is not followed, because its rows may belong to another kind of thing. */
export interface UnclearKey {
  table: string;
  column: string;
  refTable: string;
  /** The column that says which table the number is from. */
  kind: string;
}

/** `osoba_id` -> `osoba_typ`, `ownerId` -> `ownerType`, `osoba_id` -> `rodzaj_osoby`. */
export function kindColumn(
  columns: readonly { name: string }[],
  column: string,
): string | undefined {
  const stem = bareName(column);
  if (stem.length < 3 || stem === normalizeName(column)) return undefined;
  return columns.find(({ name }) => {
    const n = normalizeName(name);
    const behind = /^(.+)_(?:type|typ|kind|rodzaj|class|model)$/.exec(n)?.[1];
    const before = /^(?:type|typ|kind|rodzaj)_(.+)$/.exec(n)?.[1];
    return behind === stem || before?.slice(0, stem.length - 1) === stem.slice(0, -1);
  })?.name;
}

/** `klient` and `klienci` too: the singular in -t is not one that `namesTable` knows. */
const isKindOf = (value: string, table: string): boolean =>
  namesTable(value, table) || normalizeName(table).replace(/ci$/, 't') === value;
/** Is this kind, as it is written (`App\\Models\\Customer`), called like the table of people? */
export const isPersonKind = (kind: string, person: string): boolean =>
  isKindOf(normalizeName(kind.split(/[\\/.:]/).pop() ?? kind), person);

/**
 * `autor_id` never names a person, says the config, and `autor_typ` beside it says of whom the number is: which
 * kinds may be the person. Where one is called like the table of people it is that one; otherwise nobody knows,
 * and undefined stands for all.
 */
export async function kindsOfPerson(
  client: pg.Client,
  catalog: Catalog,
  table: string,
  kind: string,
  person: string,
): Promise<string[] | undefined> {
  const r = await client.query<{ v: string }>(
    `SELECT DISTINCT ${sqlOf(catalog).text(q(kind))} AS v FROM ${qt(catalog.schema, table)} WHERE ${q(kind)} IS NOT NULL`,
  );
  const these = r.rows
    .map(({ v }) => v)
    .filter((v) => isKindOf(normalizeName(v.split(/[\\/.:]/).pop() ?? v), person));
  return these.length > 0 ? these : undefined;
}

/**
 * The kind column, when some row of the table names another kind than `refTable`. The whole table
 * counts and not only the rows of one person: the config is used for everybody.
 */
export async function otherKinds(
  client: pg.Client,
  catalog: Catalog,
  table: string,
  column: string,
  refTable: string,
): Promise<string | undefined> {
  const kind = kindColumn(catalog.tables.get(table)?.columns ?? [], column);
  if (kind === undefined) return undefined;
  const r = await client.query<{ v: string }>(
    `SELECT DISTINCT ${sqlOf(catalog).text(q(kind))} AS v FROM ${qt(catalog.schema, table)}
      WHERE ${q(kind)} IS NOT NULL AND ${q(column)} IS NOT NULL`,
  );
  // `klient`, `Klienci`, `App\Models\User`
  return r.rows.every(({ v }) => isKindOf(normalizeName(v.split(/[\\/.:]/).pop() ?? v), refTable))
    ? undefined
    : kind;
}

/**
 * Without the keys of the config that rows of another kind make unclear. `owner` written by hand is
 * the way to say that the column means something else; an answer to a question (it has `decided`)
 * was about the rows of that day.
 */
export async function withoutUnclearKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
): Promise<Catalog> {
  const unclear: UnclearKey[] = [];
  const foreignKeys: Catalog['foreignKeys'] = [];
  for (const fk of catalog.foreignKeys) {
    const { owner, decided } = config.tables[fk.table] ?? {};
    const column = fk.columns.at(-1) ?? '';
    const beside = kindColumn(catalog.tables.get(fk.table)?.columns ?? [], column);
    // `owner` by hand says that the column of kinds means something else. Where one of the kinds is called like
    // the table of people it means just that, and the key would take the rows of a tool with the same number.
    const byHand =
      owner?.includes(keyName(fk)) === true &&
      decided?.owner === undefined &&
      (beside === undefined ||
        (await kindsOfPerson(client, catalog, fk.table, beside, fk.refTable)) === undefined);
    const kind =
      fk.source === 'config' && !byHand
        ? await otherKinds(client, catalog, fk.table, column, fk.refTable)
        : undefined;
    if (kind === undefined) foreignKeys.push(fk);
    else unclear.push({ table: fk.table, column, refTable: fk.refTable, kind });
  }
  return unclear.length > 0 ? { ...catalog, foreignKeys, unclear } : catalog;
}
