/**
 * Databases a deletion does not support yet. The dry run explains it, the real run refuses. The list
 * is short on purpose and is written down in `packages/docs/engine.md`.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { isClearKey } from './key-names.js';
import { ORGANISATION } from './others.js';
import type { Surroundings } from './scope.js';
import { q, qt } from './sql.js';
import type { ScopeFinding } from './types.js';

/** The oldest server this was written for; the tests run on 17. */
const OLDEST = 130000;

export async function unsupported(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  around: Surroundings,
  /** Tables that lose or change rows. */
  changing: ReadonlySet<string>,
): Promise<ScopeFinding[]> {
  const out: ScopeFinding[] = [];
  const person = config.subject.table;
  const no = (table: string, why: NonNullable<ScopeFinding['why']>, columns?: string[]): void => {
    out.push({ table, cause: 'not_supported', rows: null, why, ...(columns ? { columns } : {}) });
  };

  // `users.tenant_id` and `tenants.owner_id`, or keys made of both: staff and customers of many
  // organisations in one table. Whose data is whose cannot be told from the keys.
  // A photo, a default card or an address is one person's own, so only a table that several people share
  // or that is called like an organisation counts.
  const organisations = new Set<string>();
  for (const up of catalog.foreignKeys) {
    if (up.table !== person || up.refTable === person) continue;
    const back = catalog.foreignKeys.filter(
      (fk) => fk.table === up.refTable && fk.refTable === person,
    );
    if (back.length === 0 || organisations.has(up.refTable)) continue;
    const at = up.columns.map(q).join(', ');
    const shared =
      back.some((fk) => !isClearKey(fk, person)) &&
      ((
        await client.query(
          `SELECT 1 FROM ${qt(catalog.schema, person)} WHERE ${up.columns.map((c) => `${q(c)} IS NOT NULL`).join(' AND ')} GROUP BY ${at} HAVING count(*) > 1 LIMIT 1`,
        )
      ).rowCount ?? 0) > 0;
    if (shared || ORGANISATION.test(normalizeName(up.refTable))) organisations.add(up.refTable);
  }
  for (const fk of catalog.foreignKeys)
    if (fk.refTable === person && fk.columns.length > 1) organisations.add(fk.table);
  for (const table of [...organisations].sort()) no(table, 'organisation');

  const triggers = new Set(
    around.triggers.flatMap((t) => around.relations.get(t.table)?.root ?? []),
  );
  for (const table of [...triggers].sort()) if (changing.has(table)) no(table, 'partition_trigger');

  if (catalog.sql) return out; // `mysql.ts` has its own list of versions
  const r = await client.query<{ v: string }>("SELECT current_setting('server_version_num') AS v");
  if (Number(r.rows[0]?.v ?? 0) < OLDEST) no(person, 'server_version');
  return out;
}
