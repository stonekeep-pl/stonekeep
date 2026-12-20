/**
 * What a rollback does not bring back: another server, a file, a program. How such a function is reached
 * does not matter. A trigger, an operator, a cast, a default, a generated column, a CHECK, an index on an
 * expression: following them is a race that is lost with the next way. So where something is installed
 * that can leave the transaction, every function and every object of the database that could use it is
 * looked at, and refused before the start unless a person accepted it by name.
 */
import type pg from 'pg';
import { buildsText, copiesOut, readable } from './built-text.js';
import type { ConnectorConfig } from './config.js';
import { scopeRefused } from './scope.js';
import type { ScopeFinding } from './types.js';

/** How a person accepts a function nobody here can look into: its exact name. */
export const FUNCTION_PREFIX = 'trigger-function:';

export function acceptedFunctions(config: ConnectorConfig, today: string): ReadonlySet<string> {
  return new Set(
    config.retentionApprovals
      .filter(
        (a) =>
          a.connector === 'postgres' &&
          a.resource.startsWith(FUNCTION_PREFIX) &&
          a.approvedOn <= today &&
          (a.reviewBy === undefined || a.reviewBy >= today),
      )
      .map((a) => a.resource.slice(FUNCTION_PREFIX.length)),
  );
}

/** Extensions and libraries with code in C that only count, compare or store. Any other may reach outside. */
const INSIDE =
  'amcheck autoinc bloom btree_gin btree_gist citext cube dict_int dict_xsyn earthdistance fuzzystrmatch hstore insert_username intarray isn lo ltree moddatetime pageinspect pg_buffercache pg_freespacemap pg_hint_plan pg_ivm pg_partman pg_partman_bgw pg_prewarm pg_repack pg_stat_kcache pg_stat_statements pg_surgery pg_trgm pg_visibility pg_walinspect pgcrypto pgrouting pgrowlocks pgstattuple plpgsql postgis postgis_raster postgis_sfcgal postgis_topology refint rum seg sslinfo tablefunc tcn timescaledb tsm_system_rows tsm_system_time unaccent uuid-ossp vector xml2';
/** The same by the file of the library: `$libdir/postgis-3`, `$libdir/uuid-ossp`. */
const LIBRARY = `regexp_replace(regexp_replace(p.probin, '^.*/', ''), '(-[0-9.]+)?(\\.(so|dll|dylib))?$', '')`;

const USER = (n: string): string =>
  `${n}.nspname <> 'information_schema' AND ${n}.nspname !~ '^pg_'`;
const OF_EXTENSION = (classid: string, oid: string): string =>
  `EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = ${classid} AND e.objid = ${oid} AND e.deptype = 'e')`;
/** May this role start programs or write files on the server? An administrator always may. */
const MAY = (role: string): string =>
  `(pg_has_role(${role}, 'pg_execute_server_program', 'MEMBER') OR pg_has_role(${role}, 'pg_write_server_files', 'MEMBER'))`;
const BY_COPY = 'COPY TO PROGRAM';

/** Leaves the database or writes files, as it is written down. */
const AWAY =
  /\b(?:dblink\w*|lo_(?:import|export)|pg_background_launch|pg_(?:file_(?:write|unlink|rename|sync)|write_file)|http_(?:get|post|put|patch|delete)|net\s*\.\s*http_\w+)\s*\(/i;

interface Fn {
  oid: string;
  s: string;
  n: string;
  l: string;
  body: string;
  strange: string;
}

export async function unseenCode(
  client: pg.Client,
  schema: string,
  accepted: ReadonlySet<string>,
  /**
   * What the run changes, as `schema.table`, and whether a trigger or rule of it fires: that one may
   * write into any other table. Missing: not known yet, so everything counts.
   */
  run?: { tables: ReadonlySet<string>; fires: boolean },
): Promise<ScopeFinding[]> {
  const installed = await client.query<{ n: string; e: string | null }>(
    `SELECT e.extname::text AS n, e.oid::text AS e FROM pg_extension e
      WHERE e.extname <> ALL (string_to_array($1, ' '))
        AND EXISTS (SELECT 1 FROM pg_depend d JOIN pg_proc p ON p.oid = d.objid JOIN pg_language l ON l.oid = p.prolang
                     WHERE d.classid = 'pg_proc'::regclass AND d.refclassid = 'pg_extension'::regclass
                       AND d.refobjid = e.oid AND d.deptype = 'e' AND l.lanname = 'c')
     UNION ALL SELECT f.fdwname::text, NULL FROM pg_foreign_data_wrapper f WHERE NOT ${OF_EXTENSION("'pg_foreign_data_wrapper'::regclass", 'f.oid')}
        OR EXISTS (SELECT 1 FROM pg_foreign_server v WHERE v.srvfdw = f.oid)
     UNION ALL SELECT lanname::text, NULL FROM pg_language WHERE NOT lanpltrusted AND lanname NOT IN ('internal', 'c')
     UNION ALL SELECT $2, NULL WHERE ${MAY('current_user')}
     UNION ALL SELECT $2 || ' (SECURITY DEFINER)', NULL WHERE EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE p.prosecdef AND ${USER('n')} AND ${MAY('p.proowner')} AND NOT ${OF_EXTENSION("'pg_proc'::regclass", 'p.oid')})`,
    [INSIDE, BY_COPY],
  );
  const functions = await client.query<Fn>(
    `SELECT p.oid::text AS oid, n.nspname::text AS s, p.proname::text AS n, l.lanname::text AS l,
            coalesce(p.prosrc, '') AS body,
            (l.lanname = 'c' AND ${LIBRARY} <> ALL (string_to_array($1, ' ')))::text AS strange
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
      WHERE ${USER('n')} AND NOT ${OF_EXTENSION("'pg_proc'::regclass", 'p.oid')}`,
    [INSIDE],
  );
  // A library nobody knows is a way out by itself.
  const strange = functions.rows.filter((f) => f.strange === 'true');
  const ways = [...new Set([...installed.rows.map((r) => r.n), ...strange.map((f) => f.n)])].sort();
  if (ways.length === 0) return [];

  const own = await client.query<{ oid: string; n: string }>(
    `SELECT p.oid::text AS oid, p.proname::text AS n FROM pg_proc p JOIN pg_depend d
         ON d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.refclassid = 'pg_extension'::regclass AND d.deptype = 'e'
      WHERE d.refobjid = ANY ($1::oid[])`,
    [`{${installed.rows.flatMap((r) => r.e ?? []).join(',')}}`],
  );
  const gates = [...own.rows, ...strange];
  const gate = new Set(gates.map((g) => g.n.toLowerCase()));
  // Tables of other servers, and tables and views through which a write would get there.
  const remote = await client.query<{ n: string }>(
    `WITH RECURSIVE away AS (
       SELECT oid FROM pg_class WHERE relkind = 'f'
       UNION
       SELECT x.oid FROM away a JOIN LATERAL (
         SELECT i.inhparent AS oid FROM pg_inherits i WHERE i.inhrelid = a.oid
         UNION ALL
         SELECT r.ev_class FROM pg_depend d JOIN pg_rewrite r ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
          WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = a.oid AND r.ev_class <> a.oid) x ON true)
     SELECT c.relname::text AS n FROM away JOIN pg_class c ON c.oid = away.oid`,
  );
  const far = new Set(remote.rows.map((r) => r.n.toLowerCase()));

  const found = new Set<string>();
  for (const f of functions.rows) {
    const name = f.s === schema ? f.n : `${f.s}.${f.n}`;
    if (accepted.has(name)) continue;
    const text = f.l === 'c' || f.l === 'internal' ? '' : readable(f.body);
    const names = new Set(
      [...text.matchAll(/[\p{L}_][\p{L}\p{N}_$]*/gu)].map((m) => m[0].toLowerCase()),
    );
    if (
      f.strange === 'true' ||
      // `plpython3u` may do anything; `plperl` and `plv8` are trusted, but nobody here reads them.
      !/^(?:sql|plpgsql|c|internal)$/.test(f.l) ||
      AWAY.test(text) ||
      copiesOut(f.body) ||
      [...names].some((w) => gate.has(w) || far.has(w)) ||
      buildsText(f.body, far.size > 0)
    )
      found.add(name);
  }
  // Operators, casts, defaults, checks, indexes, rules, views, policies, aggregates: the server knows what
  // they call, as long as no function with a body of text stands between, and those were looked at above.
  if (gates.length > 0) {
    // A trigger, a rule, a default, a check, a policy or an index belongs to a table and runs only when a
    // row there changes. Those of an extension on its own table (the jobs of pg_cron) are its business.
    const using = await client.query<{ n: string; at: string | null }>(
      `SELECT DISTINCT x.n, n.nspname || '.' || c.relname AS at FROM (
         SELECT pg_describe_object(d.classid, d.objid, 0) AS n, coalesce(
                  (SELECT tgrelid FROM pg_trigger WHERE d.classid = 'pg_trigger'::regclass AND oid = d.objid),
                  (SELECT ev_class FROM pg_rewrite WHERE d.classid = 'pg_rewrite'::regclass AND oid = d.objid),
                  (SELECT adrelid FROM pg_attrdef WHERE d.classid = 'pg_attrdef'::regclass AND oid = d.objid),
                  (SELECT nullif(conrelid, 0) FROM pg_constraint WHERE d.classid = 'pg_constraint'::regclass AND oid = d.objid),
                  (SELECT polrelid FROM pg_policy WHERE d.classid = 'pg_policy'::regclass AND oid = d.objid),
                  (SELECT indrelid FROM pg_index WHERE d.classid = 'pg_class'::regclass AND indexrelid = d.objid)) AS rel
           FROM pg_depend d
          WHERE d.refclassid = 'pg_proc'::regclass AND d.refobjid = ANY ($1::oid[]) AND d.deptype <> 'e'
            AND NOT ${OF_EXTENSION('d.classid', 'd.objid')}) x
         LEFT JOIN pg_class c ON c.oid = x.rel LEFT JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.oid IS NULL OR NOT ${OF_EXTENSION("'pg_class'::regclass", 'c.oid')}
        ORDER BY 1`,
      [`{${gates.map((g) => g.oid).join(',')}}`],
    );
    for (const { n, at } of using.rows) {
      const idle = run !== undefined && !run.fires && at !== null && !run.tables.has(at);
      if (!accepted.has(n) && !idle) found.add(n);
    }
  }
  return [...found].sort().map((name) => ({
    table: name,
    cause: 'unseen_function',
    function: name,
    outside: ways,
    rows: null,
  }));
}

/**
 * Some functions run when a row is only read: the expression of a row level security policy, a virtual
 * generated column, a cast to text. Then even a dry run or a copy would start them, so the look comes
 * before the first read of any table. Where reading starts nothing, the plan is shown with the refusal.
 */
export async function assertReadable(
  client: pg.Client,
  schema: string,
  accepted: ReadonlySet<string>,
): Promise<void> {
  const r = await client.query<{ on: string }>(
    `SELECT (EXISTS (SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relrowsecurity AND row_security_active(c.oid) AND NOT ${OF_EXTENSION("'pg_class'::regclass", 'c.oid')})
          OR EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
                      WHERE a.attgenerated = 'v' AND ${USER('n')})
          OR EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_cast'::regclass AND d.refclassid = 'pg_proc'::regclass AND d.objid >= 16384
                       AND NOT ${OF_EXTENSION('d.classid', 'd.objid')}))::text AS on`,
  );
  if (r.rows[0]?.on !== 'true') return;
  const found = await unseenCode(client, schema, accepted);
  if (found.length > 0) throw scopeRefused(found);
}
