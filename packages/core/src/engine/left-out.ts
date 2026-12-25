/**
 * Rows that may be hers and are not in her copy, although nothing in them points at somebody else: the
 * column of the person is empty and the row hangs below a row of hers, or a column without a foreign
 * key holds her number. A copy must not look complete without them, so they are counted and named.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { herKeys, keysFor } from './her-keys.js';
import { personKeys } from './key-names.js';
import { andBelow } from './others.js';
import type { RowId, RowIds } from './row-plan.js';
import { q } from './sql.js';
import type { UncoveredTable } from './types.js';
import { keysWithoutLink } from './unclear-rows.js';

export async function leftOut(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  subject: string,
  /** Rows of the copy. */
  copied: ReadonlyMap<string, ReadonlySet<RowId>>,
  /** Rows that are left out and named already. */
  named: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<UncoveredTable[]> {
  const person = config.subject.table;
  const known = await herKeys(client, catalog, config, subject);
  const loose = (table: string): string[] =>
    keysWithoutLink(catalog, config, table).filter(
      (c) => !/(?:mail|email)$/.test(normalizeName(c)),
    );
  const sql = sqlOf(catalog);
  const value = (column: string): string => sql.trim(sql.text(q(column)));
  const hers = (column: string, params: unknown[]): string => {
    params.push(keysFor(known, column).map((k) => k.value));
    return sql.anyOf(value(column), params.length);
  };
  const linked = (table: string): string[] => [
    ...new Set(personKeys(catalog, person, table).flatMap((fk) => fk.columns)),
  ];
  const nobodyElse = (table: string, params: unknown[]): string =>
    [
      'true',
      ...linked(table).map((c) => `NOT (${sql.given(q(c))})`),
      ...loose(table).map(
        (c) => `(NOT (${sql.someone(`coalesce(${value(c)}, '')`)}) OR ${hers(c, params)})`,
      ),
    ].join(' AND ');

  const under = await andBelow(client, catalog, ids, undefined, copied, nobodyElse);
  const out: UncoveredTable[] = [];
  for (const table of [...catalog.tables.keys()].sort()) {
    if (table === person || config.tables[table]?.exclude === true) continue;
    const columns = loose(table);
    const rows = new Set(under.get(table));
    // A table without any link is listed as a whole; here only one that the copy seems to cover.
    if (columns.length > 0 && (copied.has(table) || linked(table).length > 0)) {
      const params: unknown[] = [];
      const where = columns.map((c) => hers(c, params)).join(' OR ');
      for (const r of await ids.matching(client, table, where, params)) rows.add(r);
    }
    const left = [...rows].filter(
      (r) => copied.get(table)?.has(r) !== true && named.get(table)?.has(r) !== true,
    );
    if (left.length > 0)
      out.push({
        table,
        reason: 'looks_linked',
        columns: [...new Set([...columns, ...linked(table)])],
        rows: left.length,
      });
  }
  return out;
}
