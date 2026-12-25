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
import { isDivided } from './parts.js';
import { EngineStop } from './scope.js';

const USER = `n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'`;
// Operators and casts by what they call: an ordinary role may not read their own tables everywhere.
const RUNS_BY_ITSELF = `
       SELECT concat_ws(' ', 'function', p.oid::text, p.proowner::text, p.prolang::text, p.prosecdef::text, md5(p.prosrc), md5(coalesce(to_jsonb(p) ->> 'prosqlbody', '')), p.probin)
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'operator or cast', classid::text, objid::text, refobjid::text) FROM pg_depend
         WHERE classid IN ('pg_operator'::regclass, 'pg_cast'::regclass) AND objid >= 16384
       UNION ALL SELECT concat_ws(' ', 'extension', oid::text, extversion) FROM pg_extension
       UNION ALL SELECT concat_ws(' ', 'server', oid::text) FROM pg_foreign_server
       UNION ALL SELECT concat_ws(' ', 'far part', i.inhrelid::text, i.inhparent::text) FROM pg_inherits i WHERE ${isDivided('i.inhparent')}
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

/**
 * The same by names, for the code of a plan. Object ids are right inside one run: a table made again under
 * the same name is another one. After a dump and a restore they are all different, and nothing about the plan
 * has changed. The stored forms of expressions hold ids and positions too, so the server writes them out;
 * how it does that depends on `search_path`, and may differ between two versions of PostgreSQL.
 */
export async function schemaText(client: pg.Client): Promise<string> {
  const before = await client.query<{ p: string; i: string }>(
    "SELECT current_setting('search_path') AS p, current_setting('quote_all_identifiers') AS i",
  );
  const set = (path: string, quoted: string): Promise<unknown> =>
    client.query(
      "SELECT set_config('search_path', $1, true), set_config('quote_all_identifiers', $2, true)",
      [path, quoted],
    );
  await set('pg_catalog', 'off');
  const at = "format('%I.%I', n.nspname, c.relname)";
  const r = await client.query<{ m: string }>(
    `SELECT md5(coalesce(string_agg(x, ',' ORDER BY x COLLATE "C"), '')) AS m FROM (
       SELECT concat_ws(' ', 'function', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), pg_get_userbyid(p.proowner), p.probin,
                CASE WHEN p.prokind IN ('f', 'p') THEN pg_get_functiondef(p.oid) ELSE pg_get_function_result(p.oid) END) AS x
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'aggregate', pg_describe_object(d.classid, d.objid, 0), pg_describe_object(d.refclassid, d.refobjid, 0))
         FROM pg_depend d JOIN pg_proc p ON d.classid = 'pg_proc'::regclass AND d.objid = p.oid JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.prokind = 'a' AND d.refclassid = 'pg_proc'::regclass AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'uses', pg_describe_object(classid, objid, 0), pg_describe_object(refclassid, refobjid, 0)) FROM pg_depend
         WHERE classid IN ('pg_operator'::regclass, 'pg_cast'::regclass) AND objid >= 16384
       UNION ALL SELECT concat_ws(' ', 'extension', extname, extversion) FROM pg_extension
       UNION ALL SELECT concat_ws(' ', 'server', srvname) FROM pg_foreign_server
       UNION ALL SELECT concat_ws(' ', 'rule', ${at}, r.rulename, r.ev_enabled::text, pg_get_ruledef(r.oid)) FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'default', ${at}, a.attname, pg_get_expr(d.adbin, d.adrelid)) FROM pg_attrdef d JOIN pg_class c ON c.oid = d.adrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum WHERE ${USER}
       UNION ALL SELECT concat_ws(' ', 'check', ${at}, k.conname, pg_get_constraintdef(k.oid)) FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE k.contype = 'c' AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'index', pg_get_indexdef(i.indexrelid)) FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE (i.indexprs IS NOT NULL OR i.indpred IS NOT NULL) AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'trigger', g.tgenabled::text, pg_get_triggerdef(g.oid)) FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE NOT g.tgisinternal AND ${USER}
       UNION ALL SELECT concat_ws(' ', 'policy', ${at}, o.polname, o.polcmd::text, pg_get_expr(o.polqual, o.polrelid), pg_get_expr(o.polwithcheck, o.polrelid)) FROM pg_policy o JOIN pg_class c ON c.oid = o.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     ) all_parts`,
  );
  const { p = '', i = 'off' } = before.rows[0] ?? {};
  await set(p, i);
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
