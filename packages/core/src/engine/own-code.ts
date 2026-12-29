/**
 * Which functions could a statement of ours start, although we never call one? Told from the catalog alone,
 * before any table is read. Of the shop is everything that is neither built in nor part of an extension that
 * only counts, compares or stores; a built-in one counts as well unless it is known to compute and nothing
 * else (`only-computes.ts`).
 *
 * Reading a table starts the functions of its policies, of columns that are computed when they are read and
 * of casts, and it may start an operator or a function that is called like a built-in one. None of that
 * can be avoided by whoever reads, so it is named first. Everything else is avoided: see the list in
 * `packages/docs/engine.md`.
 */
import type pg from 'pg';
import { judge } from './only-computes.js';

/** Extensions and libraries with code in C that only count, compare or store. Any other may reach outside. */
export const INSIDE =
  'amcheck autoinc bloom btree_gin btree_gist citext cube dict_int dict_xsyn earthdistance fuzzystrmatch hstore insert_username intarray isn lo ltree moddatetime pageinspect pg_buffercache pg_freespacemap pg_hint_plan pg_ivm pg_partman pg_partman_bgw pg_prewarm pg_repack pg_stat_kcache pg_stat_statements pg_surgery pg_trgm pg_visibility pg_walinspect pgcrypto pgrouting pgrowlocks pgstattuple plpgsql postgis postgis_raster postgis_sfcgal postgis_topology refint rum seg sslinfo tablefunc tcn timescaledb tsm_system_rows tsm_system_time unaccent uuid-ossp vector xml2';

export interface OwnCode {
  /** Without the schema of the config, like everywhere. */
  function: string;
  /** The table, type or sign that starts it. */
  on: string;
  /** `hidden`: MySQL and MariaDB, accepted, and its text could not be read here. */
  why: 'policy' | 'generated' | 'cast' | 'operator' | 'name' | 'check' | 'hidden';
}

/** The first object id that does not belong to the server itself. */
const OURS = 16_384;
const own = (p: string): string =>
  `${p}.oid >= ${OURS} AND NOT EXISTS (SELECT 1 FROM pg_depend e JOIN pg_extension x ON x.oid = e.refobjid
      WHERE e.classid = 'pg_proc'::regclass AND e.objid = ${p}.oid AND e.refclassid = 'pg_extension'::regclass AND e.deptype = 'e' AND x.extname = ANY (string_to_array('${INSIDE}', ' ')))`;

/** Functions of the shop in the stored form of an object, also those behind an operator. */
const used = (classid: string, objid: string): string =>
  `(SELECT DISTINCT n.nspname::text AS s, p.proname::text AS f
      FROM pg_depend d
      JOIN pg_depend o ON (o.classid, o.objid, o.refclassid, o.refobjid, o.deptype) = (d.classid, d.objid, d.refclassid, d.refobjid, d.deptype)
                       OR (d.refclassid = 'pg_operator'::regclass AND o.classid = 'pg_operator'::regclass AND o.objid = d.refobjid)
      JOIN pg_proc p ON o.refclassid = 'pg_proc'::regclass AND p.oid = o.refobjid
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE d.classid = ${classid} AND d.objid = ${objid} AND ${own('p')})`;

/**
 * Names and signs that stand in our statements. A function or an operator of the shop with one of them can
 * be chosen by the server instead of its own, where the types fit better.
 */
export const NAMES: readonly string[] = (
  'abs array_agg bool_and bool_or btrim cardinality clock_timestamp concat_ws count current_database current_schema ' +
  'current_schemas current_setting decode encode format format_type gen_random_uuid has_schema_privilege has_table_privilege host ' +
  'inet_server_addr inet_server_port json_agg json_array_elements_text json_build_array json_build_object jsonb_build_object left ' +
  'length lo_get lo_open lower max md5 min num_nonnulls octet_length pg_control_system pg_describe_object pg_get_constraintdef ' +
  'pg_get_expr pg_get_function_identity_arguments pg_get_function_result pg_get_function_sqlbody pg_get_functiondef ' +
  'pg_get_indexdef pg_get_ruledef pg_get_triggerdef pg_get_userbyid pg_has_role pg_partition_root pg_postmaster_start_time ' +
  'regexp_replace replace right row_security_active set_config setval split_part starts_with string_agg string_to_array strpos sum ' +
  'to_json to_jsonb to_regclass translate txid_current txid_status unnest upper age has_column_privilege has_function_privilege ' +
  'pg_function_is_visible version now row_number coalesce ceil'
).split(' ');
const SIGNS = '= <> < > <= >= ~ !~ ~~ !~~ ~* || + - * / -> ->>'.split(' ');

/** What reading the tables of this database may start. Nothing of it runs here. */
export async function startedByReading(client: pg.Client, schema: string): Promise<OwnCode[]> {
  const r = await client.query<{ s: string; f: string; o: string; why: OwnCode['why'] }>(
    `WITH RECURSIVE policy AS (
       SELECT 'pg_policy'::regclass::oid AS c, p.oid AS o, n.nspname || '.' || t.relname AS t
         FROM pg_policy p JOIN pg_class t ON t.oid = p.polrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE t.relrowsecurity AND row_security_active(t.oid)
          AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = t.oid AND e.deptype = 'e')
       UNION
       SELECT 'pg_rewrite'::regclass::oid, r.oid, policy.t FROM policy
         JOIN pg_depend d ON d.classid = policy.c AND d.objid = policy.o AND d.refclassid = 'pg_class'::regclass
         JOIN pg_rewrite r ON r.ev_class = d.refobjid AND r.ev_type = '1'
     )
     SELECT u.s, u.f, policy.t AS o, 'policy' AS why FROM policy CROSS JOIN LATERAL ${used('policy.c', 'policy.o')} u
     UNION
     SELECT u.s, u.f, n.nspname || '.' || t.relname, 'generated' FROM pg_attrdef a JOIN pg_attribute x ON x.attrelid = a.adrelid AND x.attnum = a.adnum
       JOIN pg_class t ON t.oid = a.adrelid JOIN pg_namespace n ON n.oid = t.relnamespace CROSS JOIN LATERAL ${used("'pg_attrdef'::regclass", 'a.oid')} u WHERE x.attgenerated = 'v'
     UNION
     SELECT n.nspname::text, p.proname::text, (SELECT string_agg(d2.refobjid::regtype::text, ' ') FROM pg_depend d2 WHERE d2.classid = d.classid AND d2.objid = d.objid AND d2.refclassid = 'pg_type'::regclass), 'cast'
       FROM pg_depend d JOIN pg_proc p ON p.oid = d.refobjid JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE d.classid = 'pg_cast'::regclass AND d.refclassid = 'pg_proc'::regclass AND ${own('p')}
     UNION
     SELECT n.nspname::text, p.proname::text, d.objid::regoperator::text, 'operator'
       FROM pg_depend d JOIN pg_proc p ON p.oid = d.refobjid JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE d.classid = 'pg_operator'::regclass AND d.refclassid = 'pg_proc'::regclass AND ${own('p')}
        AND regexp_replace(split_part(d.objid::regoperator::text, '(', 1), '^.*\\.', '') = ANY ($1::text[])
     UNION
     SELECT n.nspname::text, p.proname::text, p.proname::text, 'name'
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname = ANY ($2::text[]) AND pg_function_is_visible(p.oid) AND ${own('p')}
     ORDER BY 4, 3, 1, 2`,
    [SIGNS, [...NAMES]],
  );
  // The query above sees what belongs to the shop. A built-in function that runs a text is not in there.
  const kept = await client.query<{ t: string; why: OwnCode['why']; tree: string }>(
    `WITH RECURSIVE policy AS (
       SELECT 'pg_policy'::regclass::oid AS c, p.oid AS o, n.nspname || '.' || t.relname AS t, concat_ws(' ', p.polqual::text, p.polwithcheck::text) AS tree
         FROM pg_policy p JOIN pg_class t ON t.oid = p.polrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE t.relrowsecurity AND row_security_active(t.oid)
          AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = t.oid AND e.deptype = 'e')
       UNION
       SELECT 'pg_rewrite'::regclass::oid, r.oid, policy.t, r.ev_action::text FROM policy
         JOIN pg_depend d ON d.classid = policy.c AND d.objid = policy.o AND d.refclassid = 'pg_class'::regclass
         JOIN pg_rewrite r ON r.ev_class = d.refobjid AND r.ev_type = '1'
     )
     SELECT t, 'policy' AS why, tree FROM policy
     UNION ALL
     SELECT n.nspname || '.' || t.relname, 'generated', a.adbin::text FROM pg_attrdef a JOIN pg_attribute x ON x.attrelid = a.adrelid AND x.attnum = a.adnum
       JOIN pg_class t ON t.oid = a.adrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE x.attgenerated = 'v'`,
  );
  const more: OwnCode[] = [];
  for (const x of kept.rows) {
    const { unknown, own } = await judge(client, [x.tree], false);
    for (const u of unknown)
      if (!own.some(([a, b]) => u === `${a}.${b}`)) more.push({ function: u, on: x.t, why: x.why });
  }
  const short = (name: string): string =>
    name.startsWith(`${schema}.`) ? name.slice(schema.length + 1) : name;
  const all = [
    ...r.rows.map((x): OwnCode => ({
      function: x.s === schema ? x.f : `${x.s}.${x.f}`,
      on: short(x.o),
      why: x.why,
    })),
    ...more.map((x): OwnCode => ({ ...x, on: short(x.on) })),
  ];
  return all.filter(
    (x, i) =>
      all.findIndex((y) => y.function === x.function && y.on === x.on && y.why === x.why) === i,
  );
}
