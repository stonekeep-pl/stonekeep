/** Places and rows that may belong to the person although no foreign key says so. */
import type pg from 'pg';
import { StonekeepError } from '../errors.js';
import { normalizeName } from '../normalize.js';
import { judgeTable } from '../scanner.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import { valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { pointsAt, type Scope } from './graph.js';
import { keyName, namesOtherTable, namesOwnRow, namesSomebody, personKeys } from './key-names.js';
import type { PiiContext } from './pii.js';
import type { Surroundings } from './scope.js';
import { q, qt } from './sql.js';
import type { ScopeFinding, UncoveredTable } from './types.js';

/**
 * Earlier versions of the rows of the table of people, as django-simple-history or a trigger writes them: the same
 * columns, her key among them without being the key of the row, and columns about the version itself.
 */
export const isVersions = (catalog: Catalog, config: ConnectorConfig, table: string): boolean => {
  const { table: person, key } = config.subject;
  const info = catalog.tables.get(table);
  if (table === person || info === undefined) return false;
  if (info.primaryKey.length === 1 && info.primaryKey[0] === key) return false;
  const here = info.columns.map((c) => c.name);
  const there = (catalog.tables.get(person)?.columns ?? []).map((c) => c.name);
  const about = here.filter((c) => VERSION.test(normalizeName(c))).length;
  return (
    there.length > 2 &&
    here.includes(key) &&
    about >= 2 &&
    there.filter((c) => here.includes(c)).length * 5 >= there.length * 4
  );
};
const VERSION =
  /^(?:history|hist|version|wersja|historia)_\w+$|^(?:valid_from|valid_to|changed_at|changed_by|operation)$/;
/** Who made the version is not whose the row is. */
export const isVersionNote = (
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): boolean => VERSION.test(normalizeName(column)) && isVersions(catalog, config, table);

/**
 * The key of the table itself: the database counts it, or another column is the link to a person
 * (`wc_customer_lookup.customer_id` beside `user_id`). Called like the key of a person, equal to hers by chance.
 * `profil.klient_id PRIMARY KEY` that nobody counts, alone in its table, is the number of the person.
 */
export const isOwnNumber = (
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): boolean => {
  const info = catalog.tables.get(table);
  if (table === config.subject.table || info?.primaryKey.length !== 1) return false;
  if (info.primaryKey[0] !== column) return false;
  if (
    catalog.foreignKeys.some(
      (fk) => fk.source === 'database' && fk.table === table && keyName(fk) === column,
    )
  )
    return false;
  const own = info.columns.find((c) => c.name === column);
  return (
    own?.serial === true ||
    own?.identity != null ||
    personKeys(catalog, config.subject.table, table).some((fk) => keyName(fk) !== column) ||
    keysWithoutLink(catalog, config, table).some((c) => c !== column)
  );
};

/** Columns without a foreign key that are called like the key of a person. */
export const keysWithoutLink = (
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
): string[] =>
  (catalog.tables.get(table)?.columns ?? [])
    .map((c) => c.name)
    .filter(
      (c) =>
        ((c === config.subject.key && isVersions(catalog, config, table)) ||
          (namesSomebody(c, config.subject.table) &&
            !namesOtherTable(catalog, c, config.subject.table) &&
            !namesOwnRow(catalog, table, c, config.subject.table) &&
            !isVersionNote(catalog, config, table, c))) &&
        config.tables[table]?.notPerson.some((n) => n.column === c) !== true &&
        !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c)),
    );

/**
 * The plan goes by foreign keys. Where a table it knows also has a column called like the key of a
 * person, her rows may be there too without one: they are looked for and listed.
 */
export const looseKeys = (
  catalog: Catalog,
  config: ConnectorConfig,
  scopes: ReadonlyMap<string, Scope>,
  listed: readonly UncoveredTable[],
): UncoveredTable[] =>
  [...catalog.tables.keys()].sort().flatMap((table): UncoveredTable[] => {
    const { subject } = config;
    if (table === subject.table || config.tables[table]?.exclude === true) return [];
    if (listed.some((u) => u.table === table)) return [];
    if (!scopes.has(table) && personKeys(catalog, subject.table, table).length === 0) return [];
    const columns = keysWithoutLink(catalog, config, table);
    return columns.length > 0 ? [{ table, reason: 'looks_linked', columns }] : [];
  });

/**
 * Without statements about tables on another server that lead somewhere else now. Their columns may be the
 * same, and the table behind them another one.
 */
export function currentStatements(config: ConnectorConfig, around: Surroundings): ConnectorConfig {
  const still = Object.entries(config.unrelatedTables).filter(
    ([table, said]) => (around.stored.get(table)?.source ?? undefined) === said.source,
  );
  return still.length === Object.keys(config.unrelatedTables).length
    ? config
    : { ...config, unrelatedTables: Object.fromEntries(still) };
}

/** A decision about a table counts as long as the table has the columns it had then. */
export const settledUnrelated = (
  config: ConnectorConfig,
  table: string,
  columns: readonly { name: string }[],
): boolean => {
  const then = config.unrelatedTables[table]?.columns;
  return (
    then !== undefined &&
    JSON.stringify([...then].sort()) === JSON.stringify(columns.map((c) => c.name).sort())
  );
};

/** Tables of other schemas with columns that look like personal data or like the key of a person. */
export function otherSchemas(
  around: Surroundings,
  catalog: Catalog,
  config: ConnectorConfig,
  pii: PiiContext,
  linked: ReadonlySet<string>,
): UncoveredTable[] {
  const unknown = Object.keys(config.unrelatedTables).filter(
    (t) => !around.relations.has(t) && !around.stored.has(t),
  );
  if (unknown.length > 0)
    throw new StonekeepError('CONFIG', `unrelatedTables: no such table: ${unknown.join(', ')}`);
  const out: UncoveredTable[] = [];
  for (const [table, rel] of around.relations) {
    // The settings of an extension (the jobs of pg_cron) are no data of the shop.
    if (rel.schema === catalog.schema || rel.partition || rel.extension || linked.has(table))
      continue;
    if (settledUnrelated(config, table, rel.fields)) continue;
    const { found, questions } = judgeTable({ name: rel.name, columns: rel.fields }, pii);
    const columns = new Set([
      ...found.map((f) => f.column),
      ...questions.map((f) => f.column),
      ...rel.columns.filter((c) => namesSomebody(c, config.subject.table)),
    ]);
    if (columns.size > 0) out.push({ table, reason: 'other_schema', columns: [...columns].sort() });
  }
  return out.sort((a, b) => (a.table < b.table ? -1 : 1));
}

const PROVIDER =
  /(?:^|_)(?:stripe|auth0|mailchimp|payu|przelewy24|p24|paypal|braintree|adyen|tpay|hubspot|salesforce|pipedrive|intercom|zendesk|freshdesk|sendgrid|klaviyo|getresponse|mailerlite|freshmail|brevo|firebase|cognito|okta|clerk|supabase|shopify|baselinker|fakturownia|wfirma|ifirma|infakt|inpost|furgonetka)(?:_|$)/;

/**
 * Ids of this person at other systems that no configured connector uses: the plan does not reach
 * them, and after the deletion nobody would know them any more. Names of columns only.
 */
export async function idsElsewhere(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<string[]> {
  const { table, key } = config.subject;
  const used = JSON.stringify(config.saas);
  const columns = (catalog.tables.get(table)?.columns ?? [])
    .map((c) => c.name)
    .filter((c) => PROVIDER.test(normalizeName(c)) && !used.includes(JSON.stringify(c)));
  if (columns.length === 0) return [];
  const r = await client.query<Record<string, string>>(
    `SELECT ${columns.map((c, i) => `${sqlOf(catalog).yesNo(`${q(c)} IS NOT NULL`)} AS c${i}`).join(', ')} FROM ${qt(catalog.schema, table)} WHERE ${q(key)} = $1`,
    [subject],
  );
  return columns.filter((_, i) => r.rows[0]?.[`c${i}`] === 'true').sort();
}

/** Relations of the config may use a value that is not unique, such as an e-mail. */
export const byValue = (fk: ForeignKeyInfo): boolean => fk.source === 'config';

/**
 * Rows connected through a value. `shared_key`: somebody else has the same value, so nobody can tell
 * whose row it is. `similar_key`: the value differs by letter case or spaces only.
 */
export async function rowsSharedByValue(
  client: pg.Client,
  catalog: Catalog,
  scopes: ReadonlyMap<string, Scope>,
  config: ConnectorConfig,
  subject: string,
): Promise<{ shared: ScopeFinding[]; similar: ScopeFinding[] }> {
  const { schema } = catalog;
  const shared: ScopeFinding[] = [];
  const similar: ScopeFinding[] = [];
  const isText = (t: string, c: string): boolean => {
    const info = catalog.tables.get(t)?.columns.find((x) => x.name === c);
    return info !== undefined && valueKind(info) === 'text';
  };
  const sql = sqlOf(catalog);
  const loose = (c: string): string => `lower(${sql.trim(sql.text(q(c)))})`;
  const count = async (table: string, where: string): Promise<number> => {
    const r = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${qt(schema, table)} WHERE ${where}`,
      [subject],
    );
    return Number(r.rows[0]?.n ?? 0);
  };
  const person = config.subject;
  // `Anna@x` next to `anna@x` may be a second account of the same person.
  if (isText(person.table, person.key)) {
    const rows = await count(
      person.table,
      `${loose(person.key)} = lower(${sql.trim('$1')}) AND ${q(person.key)} <> $1`,
    );
    if (rows > 0)
      similar.push({ table: person.table, cause: 'similar_key', rows, columns: [person.key] });
  }
  // Also keys that do not decide whose a row is: a person is asked only where a row was found.
  for (const fk of catalog.foreignKeys.filter(byValue)) {
    const parent = scopes.get(fk.refTable);
    const { table } = fk;
    if (!parent || table === fk.refTable || config.tables[table]?.exclude === true) continue;
    const own = parent.predicate;
    const columns = [...fk.columns];
    if (scopes.get(table)?.via.includes(fk) === true) {
      const rows = await count(
        table,
        `${pointsAt(schema, fk, own)} AND ${pointsAt(schema, fk, `NOT coalesce((${own}), false)`)}`,
      );
      if (rows > 0) shared.push({ table, cause: 'shared_key', rows, columns });
    }
    const [column = '', value = ''] = [fk.columns[0], fk.refColumns[0]];
    if (fk.columns.length > 1 || !isText(table, column) || !isText(fk.refTable, value)) continue;
    const alike = await count(
      table,
      `${loose(column)} IN (SELECT ${loose(value)} FROM ${qt(schema, fk.refTable)} WHERE ${own}) AND NOT coalesce(${pointsAt(schema, fk, own)}, false)`,
    );
    if (alike > 0) similar.push({ table, cause: 'similar_key', rows: alike, columns });
  }
  return { shared, similar };
}
