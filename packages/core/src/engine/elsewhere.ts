/**
 * Her values in tables of other schemas. The plan never reaches there, so what is found is only named. A
 * table this role may not read is named as well, until somebody who may has looked.
 */
import type pg from 'pg';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { withinTime } from './own-values.js';
import type { Surroundings } from './scope.js';
import { asText, q, qt } from './sql.js';
import type { UncoveredTable } from './types.js';
import { settledUnrelated } from './unclear-rows.js';

const TEXT = /^(?:text|varchar|bpchar|citext|uuid|jsonb?|xml|hstore|_text|_varchar|tsvector)$/;

export async function searchElsewhere(
  client: pg.Client,
  around: Surroundings,
  catalog: Catalog,
  config: ConnectorConfig,
  pattern: string | undefined,
  /** What the names alone already say about these tables. */
  listed: readonly UncoveredTable[],
): Promise<UncoveredTable[]> {
  const { searchTimeoutMs, statementTimeoutMs } = config.connection;
  const end = Date.now() + searchTimeoutMs;
  const found = new Map<string, UncoveredTable>();
  for (const [table, rel] of [...around.relations].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (rel.schema === catalog.schema || rel.partition) continue;
    if (settledUnrelated(config, table, rel.fields)) continue;
    // A key to a row of the plan is looked after where links are counted, and the database keeps it right.
    const columns = rel.fields
      .filter(
        (f) =>
          TEXT.test(f.type) &&
          !around.foreignKeys.some((fk) => fk.child === table && fk.columns.includes(f.name)),
      )
      .map((f) => f.name);
    if (columns.length === 0) continue;
    const open = listed.some((u) => u.table === table);
    if (!rel.readable || rel.rowSecurity) {
      if (!open) found.set(table, { table, reason: 'not_searched', columns, why: 'no_rights' });
      continue;
    }
    if (pattern === undefined) continue;
    const here = columns.map((c) => `lower(${asText(q(c))}) ~ $1::text`);
    const r = await withinTime(client, end, statementTimeoutMs, () =>
      client.query<Record<string, string | null>>(
        `SELECT count(*)::text AS n, ${here.map((h, i) => `(bool_or(${h}))::text AS c${i}`).join(', ')} FROM ${qt(rel.schema, rel.name)} WHERE ${here.join(' OR ')}`,
        [pattern],
      ),
    );
    if (r === undefined) {
      if (!open) found.set(table, { table, reason: 'not_searched', why: 'time' });
      continue;
    }
    const row = r.rows[0] ?? {};
    const values = columns.filter((_, i) => row[`c${i}`] === 'true');
    if (values.length > 0)
      found.set(table, {
        table,
        reason: 'other_schema',
        columns: values,
        values,
        rows: Number(row.n ?? 0),
      });
  }
  // What was found says more than a name.
  return [...listed.filter((u) => !found.has(u.table)), ...found.values()];
}
