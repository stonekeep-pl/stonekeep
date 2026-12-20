/**
 * Did somebody change the tables while the run was looking at them? The catalog is read by several
 * queries and before any lock, so a migration in between gives a picture that never existed. One mark
 * of the schema, taken before and after, tells. It holds object ids: a table that was dropped and made
 * again under the same name is another table.
 */
import type pg from 'pg';
import { EngineStop } from './scope.js';

export async function schemaMark(client: pg.Client, schema: string): Promise<string> {
  const r = await client.query<{ m: string }>(
    `/* schema mark */ WITH t AS (
       SELECT c.oid, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind IN ('r', 'p'))
     SELECT md5(coalesce(string_agg(x, ',' ORDER BY x), '')) AS m FROM (
       SELECT concat_ws(' ', 'table', oid::text, relname::text, relkind::text) AS x FROM t
       UNION ALL
       SELECT concat_ws(' ', 'column', a.attrelid::text, a.attnum::text, a.attname::text, a.atttypid::text, a.attnotnull::text)
         FROM pg_attribute a JOIN t ON t.oid = a.attrelid WHERE a.attnum > 0 AND NOT a.attisdropped
       UNION ALL
       SELECT concat_ws(' ', 'constraint', k.oid::text, k.conrelid::text, k.confrelid::text, k.confdeltype::text)
         FROM pg_constraint k JOIN t ON t.oid = k.conrelid
       UNION ALL
       SELECT concat_ws(' ', 'trigger', g.oid::text, g.tgrelid::text, g.tgenabled::text)
         FROM pg_trigger g JOIN t ON t.oid = g.tgrelid WHERE NOT g.tgisinternal) all_parts`,
    [schema],
  );
  return r.rows[0]?.m ?? '';
}

export const schemaChanged = (): EngineStop =>
  new EngineStop(
    'schema_changed',
    'The tables of the database were changed while this run was reading them. Nothing was changed. ' +
      'Wait until the migration is done and make a new plan.',
  );

/** Something the catalog named a moment ago is not there any more. */
export const isMissing = (code: string | undefined): boolean =>
  code !== undefined && /^(?:42703|42P01|42704|42883|42P10|3F000|XX000)$/.test(code);
