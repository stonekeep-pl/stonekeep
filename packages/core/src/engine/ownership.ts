/**
 * Whose row is it? A foreign key to the person says that a row has to do with her, not that it is
 * hers: an order also points at the employee who packed it. The plan deletes by itself only what one
 * clearly named key makes hers and what points at nobody else. The rest stays, its link to the person
 * is cut, and a person is asked whether that is right.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { RetentionPolicy } from '../retention/types.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { isOwner, pointsAt, type Scope } from './graph.js';
import { isClearKey, keyName, namesPerson, personKeys } from './key-names.js';
import { goingRows, type RowPlan } from './row-plan.js';
import { q, qt } from './sql.js';
import type { Decision, EarlierAnswer } from './types.js';

export const freeColumns = (catalog: Catalog, fk: ForeignKeyInfo): string[] =>
  fk.columns.filter(
    (c) => catalog.tables.get(fk.table)?.columns.find((x) => x.name === c)?.nullable === true,
  );

const ACCOUNTING_TABLE =
  /(?:^|_)(?:faktur\w*|fv|invoices?|rachunki?|paragon\w*|receipts?|ksiegow\w*|ksiegi|accounting|bookkeeping|credit_notes?|korekt\w*|rechnung\w*|factures?|facturas?)(?:_|$)/;
/**
 * What a shop books: sales and their lines. Not `sales_regions`. Not payments: one hangs on its order, so
 * "keep" would keep the order and her own card in the commonest shop; the invoice is the document there.
 */
const BOOKED_TABLE =
  /(?:^|_)(?:sales?|sprzedaz\w*|transactions?|transakcj\w*)(?:_(?:items?|lines?|details?|positions?|pozycj\w*|lini\w*))?$/;
const ACCOUNTING_COLUMN =
  /^(?:(?:nr|numer|no|number)_(?:faktury|fv|rachunku|paragonu|invoice)|invoice_(?:number|no|nr|id_number)|kwota_brutto|brutto|gross(?:_amount|_total)?|vat|kwota_vat|stawka_vat|vat_(?:rate|amount|total)|tax_(?:amount|rate|total))$/;
const AMOUNT = /(?:^|_)(?:kwota|netto|amount|total|suma|net)(?:_|$)/;
const MEDICAL_TABLE =
  /(?:^|_)(?:dokumentacj\w*|recept\w*|rozpozn\w*|skierowan\w*|szczepien\w*|hospitalizacj\w*|medical\w*|prescriptions?|diagnos\w*|vaccinations?|patient_records?|clinical\w*)(?:_|$)/;
const MEDICAL_COLUMN =
  /^(?:rozpoznanie|recepta(?:_id)?|wizyta(?:_id)?|diagnoz\w*|diagnosis|icd(?:_?10|_?9|_code)?|zalecenia|prescription(?:_id)?|leki|medications?|symptoms?|objawy)$/;
const PATIENTS = /^(?:pacjen(?:t|ci)|patients?)$/;
const VISITS =
  /(?:^|_)(?:wizyt\w*|visits?|appointments?|badani\w*|zabieg\w*|examinations?|treatments?)(?:_|$)/;

/** Records that a law may order to keep, told by the name of the table or by its columns. */
export function recordKind(
  catalog: Catalog,
  subject: string,
  table: string,
): 'accounting' | 'medical' | undefined {
  const name = normalizeName(table);
  const columns = (catalog.tables.get(table)?.columns ?? []).map((c) => normalizeName(c.name));
  const has = (pattern: RegExp): boolean => columns.some((c) => pattern.test(c));
  if (
    ACCOUNTING_TABLE.test(name) ||
    BOOKED_TABLE.test(name) ||
    has(ACCOUNTING_COLUMN) ||
    (columns.includes('nip') && has(AMOUNT))
  )
    return 'accounting';
  if (
    MEDICAL_TABLE.test(name) ||
    has(MEDICAL_COLUMN) ||
    (VISITS.test(name) && PATIENTS.test(normalizeName(subject)))
  )
    return 'medical';
  return undefined;
}

/**
 * What a person should decide, with the rows it is about. Every question has a safe answer, which is
 * what the plan already does: the rows stay. Nothing is asked about tables without rows of hers.
 */
export async function askOwnership(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  rows: RowPlan,
  subject: string,
  policy?: RetentionPolicy,
): Promise<Decision[]> {
  const person = config.subject.table;
  const out: Decision[] = [];
  for (const table of [...catalog.tables.keys()].sort()) {
    const settings = config.tables[table];
    if (settings?.exclude === true) continue;
    const keys = personKeys(catalog, person, table);
    const open =
      settings?.owner === undefined ? keys.filter((fk) => !isOwner(catalog, config, fk)) : [];
    const counted = [];
    for (const fk of open) {
      const hers = pointsAt(catalog.schema, fk, `${q(config.subject.key)} = $1`);
      const others = keys
        .filter((k) => k !== fk)
        .map(
          (k) =>
            `(${k.columns.map((c) => `${q(c)} IS NOT NULL`).join(' AND ')} AND NOT coalesce(${pointsAt(catalog.schema, k, `${q(config.subject.key)} = $1`)}, false))`,
        );
      const r = await client.query<{ n: string; o: string }>(
        `SELECT count(*)::text AS n, ${sqlOf(catalog).countIf(others.length > 0 ? others.join(' OR ') : 'false')} AS o
           FROM ${qt(catalog.schema, table)} WHERE ${hers}`,
        [subject],
      );
      counted.push({
        name: keyName(fk),
        columns: [...fk.columns],
        rows: Number(r.rows[0]?.n ?? 0),
        others: Number(r.rows[0]?.o ?? 0),
        required:
          freeColumns(catalog, fk).length === 0 &&
          fk.columns.every((c) => settings?.placeholder[c] === undefined),
      });
    }
    const found = counted.filter((k) => k.rows > 0);
    if (found.length > 0)
      out.push({
        kind: 'owner',
        table,
        keys: found,
        owned: keys.filter((fk) => isOwner(catalog, config, fk)).map(keyName),
      });
    const shared = rows.shared.get(table);
    const signed = rows.signed.get(table);
    const unsigned = [...(shared?.keys() ?? [])].filter((r) => signed?.get(r)?.unsigned).length;
    if (
      shared &&
      shared.size > 0 &&
      settings?.sharedRows === undefined &&
      settings?.retain === undefined &&
      !undecidedRecord(catalog, config, table, policy)
    )
      out.push({
        kind: 'shared',
        table,
        rows: shared.size,
        keys: [...new Set(shared.values())].sort(),
        ...(unsigned > 0 ? { unsigned } : {}),
      });
  }
  return out;
}

/** Does it look like records a law orders to keep, and has nobody said what to do with them? */
function undecidedRecord(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  policy: RetentionPolicy | undefined,
): 'accounting' | 'medical' | undefined {
  const settings = config.tables[table];
  if (
    table === config.subject.table ||
    settings?.erase !== undefined ||
    settings?.retain !== undefined ||
    policy?.rules.some((r) => r.scope.table === table) === true
  )
    return undefined;
  return recordKind(catalog, config.subject.table, table);
}

/** Accounting and medical records that would be deleted and that nobody has decided about. */
export function askRetention(
  catalog: Catalog,
  config: ConnectorConfig,
  rows: RowPlan,
  policy: RetentionPolicy | undefined,
  /** Rows without a link where her e-mail, phone or key was found. */
  places: readonly { table: string; rows: number }[],
): Decision[] {
  const found = new Map(places.map((p) => [p.table, p.rows]));
  for (const [table, stay] of rows.stay) {
    const open =
      config.tables[table]?.sharedRows === undefined
        ? [...stay.values()].filter((s) => s.reason === 'shared').length
        : 0;
    const n = goingRows(rows, table).length + open;
    if (n > 0) found.set(table, n);
  }
  return [...found]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([table, n]): Decision[] => {
      const record = undecidedRecord(catalog, config, table, policy);
      return record === undefined ? [] : [{ kind: 'retention', table, record, rows: n }];
    });
}

/** More rows than somebody had in mind who answered about `then` of them. */
const outgrown = (now: number, then: number | undefined): boolean =>
  then !== undefined && now > then && (now > 10 * then || now > 50);

/**
 * Answers that delete rows count for about as many rows as they were given for. With many more, the
 * plan goes back to what it does without the answer, and the question comes back with the old one.
 */
export async function outgrownAnswers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  rows: RowPlan,
  subject: string,
): Promise<{ config: ConnectorConfig; before: Map<string, EarlierAnswer> }> {
  const before = new Map<string, EarlierAnswer>();
  const tables = { ...config.tables };
  for (const [table, settings] of Object.entries(config.tables)) {
    const { decided } = settings;
    if (decided === undefined) continue;
    const on = decided.on;
    const again = (what: 'owner' | 'sharedRows' | 'erase', then: number, reason?: string): void => {
      before.set(
        `${what === 'sharedRows' ? 'shared' : what === 'erase' ? 'retention' : what} ${table}`,
        {
          rows: then,
          on,
          ...(reason !== undefined ? { reason } : {}),
        },
      );
      tables[table] = { ...(tables[table] ?? settings), [what]: undefined };
    };
    const unclear = personKeys(catalog, config.subject.table, table).filter(
      (fk) => !isClearKey(fk, config.subject.table) && settings.owner?.includes(keyName(fk)),
    );
    if (decided.owner !== undefined && unclear.length > 0) {
      const r = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${qt(catalog.schema, table)} WHERE ${unclear
          .map((fk) => pointsAt(catalog.schema, fk, `${q(config.subject.key)} = $1`))
          .join(' OR ')}`,
        [subject],
      );
      if (outgrown(Number(r.rows[0]?.n ?? 0), decided.owner))
        again('owner', decided.owner, settings.owner?.join(', '));
    }
    if (outgrown(rows.shared.get(table)?.size ?? 0, decided.sharedRows))
      again('sharedRows', decided.sharedRows ?? 0, settings.sharedRows?.reason);
    if (outgrown(rows.own.get(table)?.size ?? 0, decided.erase))
      again('erase', decided.erase ?? 0, settings.erase);
  }
  return { config: before.size > 0 ? { ...config, tables } : config, before };
}

export interface RowSet {
  /** Rows of the person: `$1` is the subject key. */
  own: string;
  /** Kept tables these rows may hang below. */
  keptBy: string[];
}

/** Which tables hang below kept records, from the structure alone. For checks without a database. */
export function rowSets(
  catalog: Catalog,
  config: ConnectorConfig,
  scopes: ReadonlyMap<string, Scope>,
): Map<string, RowSet> {
  const retained = (t: string): boolean => config.tables[t]?.retain !== undefined;
  const partOf = (fk: ForeignKeyInfo): boolean =>
    config.tables[fk.table]?.owner !== undefined
      ? isOwner(catalog, config, fk)
      : freeColumns(catalog, fk).length === 0 ||
        personKeys(catalog, config.subject.table, fk.table).length === 0;
  const kept = (table: string, path: readonly string[]): Set<string> => {
    const by = new Set<string>();
    if (table === config.subject.table) return by;
    for (const fk of catalog.foreignKeys) {
      if (fk.table !== table || path.includes(fk.refTable) || !partOf(fk)) continue;
      if (retained(fk.refTable)) by.add(fk.refTable);
      else if (scopes.has(fk.refTable))
        kept(fk.refTable, [...path, fk.refTable]).forEach((t) => by.add(t));
    }
    return by;
  };
  return new Map(
    [...scopes.values()]
      .filter(({ table }) => !retained(table))
      .map(({ table, predicate }) => [
        table,
        { own: predicate, keptBy: [...kept(table, [table])] },
      ]),
  );
}

export { isClearKey, keyName, namesPerson };
