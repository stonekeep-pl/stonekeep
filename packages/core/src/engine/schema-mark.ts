/**
 * Did somebody change the tables while the run was looking at them? The catalog is read by several
 * queries and before any lock, so a migration in between gives a picture that never existed. One mark
 * of the schema, taken before and after, tells. It holds object ids: a table that was dropped and made
 * again under the same name is another table. It also holds the text of everything that runs by itself
 * when a row changes, in every schema: functions, operators, casts, rules, defaults, generated columns,
 * checks, indexes on expressions, triggers, policies. Whoever replaces one of them after this run looked at
 * it and before the row is changed, within milliseconds, is not seen: nothing can lock a function.
 */
import type pg from 'pg';
import { EngineStop } from './scope.js';

const USER = `n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'`;
// Operators and casts by what they call: an ordinary role may not read their own tables everywhere.
const RUNS_BY_ITSELF = `
       SELECT concat_ws(' ', 'function', p.oid::text, p.proowner::text, p.prolang::text, p.prosecdef::text, md5(p.prosrc), p.probin)
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'operator or cast', classid::text, objid::text, refobjid::text) FROM pg_depend
         WHERE classid IN ('pg_operator'::regclass, 'pg_cast'::regclass) AND objid >= 16384
       UNION ALL SELECT concat_ws(' ', 'extension', oid::text, extversion) FROM pg_extension
       UNION ALL SELECT concat_ws(' ', 'server', oid::text) FROM pg_foreign_server
       UNION ALL SELECT concat_ws(' ', 'rule', r.oid::text, r.ev_enabled::text, md5(r.ev_action::text), md5(r.ev_qual::text)) FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'default', d.oid::text, md5(d.adbin::text)) FROM pg_attrdef d JOIN pg_class c ON c.oid = d.adrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'check', k.oid::text, md5(k.conbin::text)) FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace WHERE k.contype = 'c' AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'index', i.indexrelid::text, md5(i.indexprs::text), md5(i.indpred::text)) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE (i.indexprs IS NOT NULL OR i.indpred IS NOT NULL) AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'fires', g.oid::text, g.tgfoid::text, g.tgenabled::text, md5(g.tgqual::text)) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE NOT g.tgisinternal AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'policy', oid::text, md5(polqual::text), md5(polwithcheck::text)) FROM pg_policy`;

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
         FROM pg_trigger g JOIN t ON t.oid = g.tgrelid WHERE NOT g.tgisinternal
       UNION ALL ${RUNS_BY_ITSELF}) all_parts`,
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
