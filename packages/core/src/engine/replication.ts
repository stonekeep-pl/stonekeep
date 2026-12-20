/**
 * Subscribers of a publication hold copies. One that does not publish deletions leaves her rows there,
 * and a table that publishes them without saying which row it was refuses the deletion in the middle.
 */
import type pg from 'pg';
import type { ScopeFinding } from './types.js';

export async function publications(
  client: pg.Client,
  schema: string,
  deleted: readonly string[],
  changed: readonly string[],
): Promise<{ refusals: ScopeFinding[]; sideEffects: ScopeFinding[] }> {
  const refusals: ScopeFinding[] = [];
  const sideEffects: ScopeFinding[] = [];
  const r = await client.query<Record<'t' | 'p' | 'd' | 'u' | 'known', string>>(
    `WITH RECURSIVE up AS (
       SELECT c.oid AS id, c.oid AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = ANY ($2::text[])
       UNION SELECT up.id, i.inhrelid FROM up JOIN pg_inherits i ON i.inhparent = up.rel)
     SELECT DISTINCT top.relname::text AS t, p.pubname::text AS p, p.pubdelete::text AS d, p.pubupdate::text AS u,
            (CASE c.relreplident
               WHEN 'f' THEN true
               WHEN 'd' THEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary)
               WHEN 'i' THEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisreplident)
               ELSE false END)::text AS known
       FROM up JOIN pg_class top ON top.oid = up.id JOIN pg_class c ON c.oid = up.rel
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_publication_tables pt ON pt.schemaname = n.nspname AND pt.tablename = c.relname
       JOIN pg_publication p ON p.pubname = pt.pubname
      ORDER BY 1, 2`,
    [schema, [...new Set([...deleted, ...changed])]],
  );
  for (const x of r.rows)
    for (const [tables, sent] of [
      [deleted, x.d],
      [changed, x.u],
    ] as const) {
      if (!tables.includes(x.t)) continue;
      const list = sent === 'true' ? refusals : sideEffects;
      const cause = sent === 'true' ? 'no_replica_identity' : 'publication_keeps';
      if (sent === 'true' && x.known === 'true') continue;
      if (!list.some((f) => f.table === x.t && f.publication === x.p))
        list.push({ table: x.t, cause, publication: x.p, rows: null });
    }
  return { refusals, sideEffects };
}

/**
 * A logical slot holds back the log until its reader has taken it, and the log has the old values of every
 * deleted row. Who reads it, and when, is not seen from here.
 */
export async function replicationSlots(client: pg.Client): Promise<ScopeFinding[]> {
  await client.query('SAVEPOINT stonekeep_slots');
  try {
    const r = await client.query<{ n: string; p: string | null; a: string }>(
      `SELECT slot_name::text AS n, plugin::text AS p, active::text AS a FROM pg_replication_slots
        WHERE slot_type = 'logical' AND database = current_database() ORDER BY 1`,
    );
    await client.query('RELEASE SAVEPOINT stonekeep_slots');
    return r.rows.map(({ n, p, a }) => ({
      table: n,
      cause: 'replication_slot',
      plugin: p ?? '?',
      active: a === 'true',
      rows: null,
    }));
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT stonekeep_slots');
    return [{ table: 'pg_replication_slots', cause: 'replication_slots_hidden', rows: null }];
  }
}
