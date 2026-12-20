/**
 * What a trigger can do besides changing rows. The counters of the server show every change of its own
 * system tables too, so TRUNCATE, DDL and large objects are seen before COMMIT. What leaves the
 * database, or runs code nobody can read here, is not: it is refused before the start, by the name of
 * the function, unless a person accepted exactly that function.
 */
import type pg from 'pg';
import type { ConnectorConfig } from './config.js';
import type { Surroundings } from './scope.js';
import type { ScopeFinding } from './types.js';

/** Changes this transaction made to the system tables, by their names. */
export type SystemChanges = ReadonlyMap<string, { ins: number; upd: number; del: number }>;

export async function readSystemChanges(client: pg.Client): Promise<SystemChanges> {
  const r = await client.query<Record<'t' | 'ins' | 'upd' | 'del', string>>(
    `SELECT relname::text AS t, n_tup_ins::text AS ins, n_tup_upd::text AS upd, n_tup_del::text AS del
       FROM pg_stat_xact_all_tables
      WHERE schemaname = 'pg_catalog' AND n_tup_ins + n_tup_upd + n_tup_del > 0`,
  );
  return new Map(
    r.rows.map((x) => [x.t, { ins: Number(x.ins), upd: Number(x.upd), del: Number(x.del) }]),
  );
}

/** Where an unlinked or rewritten large object shows, with what goes along with it. */
const LARGE_OBJECTS = new Set(['pg_largeobject', 'pg_largeobject_metadata']);
const ALONG = new Set([
  'pg_depend',
  'pg_shdepend',
  'pg_description',
  'pg_init_privs',
  'pg_seclabel',
]);

/**
 * What else than rows changed: names of tables where they can be told, otherwise the system table. A
 * temporary table that a trigger makes for itself is nobody's loss.
 */
export async function otherChanges(
  client: pg.Client,
  before: SystemChanges,
  /** A person accepted a function that works on large objects. */
  largeObjects: boolean,
): Promise<string[]> {
  const changed = [...(await readSystemChanges(client))].flatMap(([table, now]) => {
    const old = before.get(table);
    const d = {
      table,
      ins: now.ins - (old?.ins ?? 0),
      upd: now.upd - (old?.upd ?? 0),
      del: now.del - (old?.del ?? 0),
    };
    return d.ins + d.upd + d.del > 0 ? [d] : [];
  });
  const large = changed.filter((c) => LARGE_OBJECTS.has(c.table));
  const rest = changed.filter(
    (c) => !LARGE_OBJECTS.has(c.table) && !(large.length > 0 && ALONG.has(c.table)),
  );
  const out = large.length > 0 && !largeObjects ? ['large objects'] : [];
  if (rest.length === 0) return out;
  // This connection reads every value as text, also true and false.
  // Rows of the catalog that this very transaction wrote: visible, and their writer is not done yet.
  const own = (x: string): string =>
    `CASE WHEN age(${x}.xmin) <= 0 THEN txid_status(txid_current() - age(${x}.xmin)) = 'in progress' ELSE false END`;
  const r = await client.query<{ name: string; temp: string }>(
    `SELECT concat_ws('.', nullif(n.nspname, current_schema()), c.relname) AS name, (n.nspname ~ '^pg_(temp|toast)')::text AS temp
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${own('c')}
     UNION ALL
     SELECT concat_ws('.', nullif(n.nspname, current_schema()), p.proname) || '()', 'false'
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${own('p')}`,
  );
  const names = [...new Set(r.rows.filter((x) => x.temp !== 'true').map((x) => x.name))].sort();
  const onlyTemporary =
    names.length === 0 &&
    r.rows.length > 0 &&
    rest.every((c) => c.del === 0 && (c.upd === 0 || c.table !== 'pg_proc'));
  if (onlyTemporary) return out;
  return [...out, ...(names.length > 0 ? names : rest.map((c) => c.table).sort())];
}

/** How a person accepts a function that works where nobody here can look: its exact name. */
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

/** Leaves the database, writes files or works on large objects. */
const AWAY =
  /\b(?:dblink\w*|lo_(?:unlink|manage|put|import|export|truncate(?:64)?|create|creat|from_bytea)|lowrite|pg_background_launch|pg_(?:file_(?:write|unlink|rename)|write_file)|http_(?:get|post|put|patch|delete)|net\.http_\w+)\s*\(|\bCOPY\b[^;]*\bTO\s+(?:PROGRAM|')/i;
export const onLargeObjects = (name: string): boolean => /^lo_manage$/.test(name);
/** Trigger functions in C that come with PostgreSQL and change only the row itself. */
const HARMLESS = new Set(['moddatetime', 'autoinc', 'insert_username']);
const DEEPEST = 8;

interface Fn {
  name: string;
  language: string;
  trusted: boolean;
  body: string;
}

/**
 * Functions behind these triggers, also those they call and those behind the triggers of tables they
 * name, that do something no check here could see.
 */
export async function unseenFunctions(
  client: pg.Client,
  schema: string,
  /** Triggers and rules that fire, as `table` and `trigger`. */
  firing: readonly ScopeFinding[],
  around: Surroundings,
  accepted: ReadonlySet<string>,
): Promise<ScopeFinding[]> {
  if (firing.length === 0) return [];
  const fns = await client.query<{
    oid: string;
    s: string;
    n: string;
    l: string;
    t: string;
    b: string;
  }>(
    `SELECT p.oid::text AS oid, ns.nspname AS s, p.proname AS n, l.lanname AS l, l.lanpltrusted::text AS t, p.prosrc AS b
       FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
      WHERE ns.nspname NOT IN ('pg_catalog', 'information_schema')
         OR p.oid IN (SELECT tgfoid FROM pg_trigger WHERE NOT tgisinternal)`,
  );
  const byOid = new Map<string, Fn>();
  const byName = new Map<string, Fn[]>();
  for (const f of fns.rows) {
    const fn: Fn = {
      name: f.s === schema || f.s === 'pg_catalog' ? f.n : `${f.s}.${f.n}`,
      language: f.l,
      trusted: f.t === 'true',
      body: f.b,
    };
    byOid.set(f.oid, fn);
    byName.set(f.n.toLowerCase(), [...(byName.get(f.n.toLowerCase()) ?? []), fn]);
  }
  const bound = await client.query<{
    s: string;
    t: string;
    n: string;
    f: string | null;
    d: string;
  }>(
    `SELECT n.nspname AS s, c.relname AS t, g.tgname AS n, g.tgfoid::text AS f, '' AS d
       FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT g.tgisinternal AND g.tgenabled IN ('O', 'A')
     UNION ALL
     SELECT n.nspname, c.relname, r.rulename, NULL, pg_get_ruledef(r.oid)
       FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND r.ev_enabled IN ('O', 'A')`,
  );
  const foreign = await client.query<{ t: string }>(
    "SELECT relname AS t FROM pg_class WHERE relkind = 'f'",
  );
  const remote = new Set(foreign.rows.map((r) => r.t.toLowerCase()));
  /** By the bare name of the table: a body names it in many ways. */
  const onTable = new Map<string, typeof bound.rows>();
  for (const b of bound.rows) {
    const key = b.t.toLowerCase();
    onTable.set(key, [...(onTable.get(key) ?? []), b]);
  }
  const words = (text: string): Set<string> =>
    new Set([...text.matchAll(/[\p{L}_][\p{L}\p{N}_$]*/gu)].map((m) => m[0].toLowerCase()));

  const found = new Map<string, string>();
  const seen = new Set<string>();
  const bad = (table: string, name: string): void => {
    if (!accepted.has(name)) found.set(name, found.get(name) ?? table);
  };
  const look = (table: string, body: string, depth: number): void => {
    if (depth > DEEPEST) return;
    for (const w of words(body)) {
      if (remote.has(w)) bad(table, w);
      for (const f of byName.get(w) ?? []) visit(table, f, depth + 1, false);
      for (const b of onTable.get(w) ?? []) {
        const f = b.f === null ? undefined : byOid.get(b.f);
        if (f) visit(table, f, depth + 1, true);
      }
    }
  };
  const visit = (table: string, f: Fn, depth: number, trigger: boolean): void => {
    const id = `${f.name} ${String(trigger)}`;
    if (seen.has(id)) return;
    seen.add(id);
    if (f.language === 'internal') return;
    // A function in C that a trigger calls (`uuid_generate_v4`) only returns a value, as a rule. One
    // that is the trigger may do anything, and its text says nothing.
    if (f.language === 'c') {
      if (trigger && !HARMLESS.has(f.name.split('.').pop() ?? '')) bad(table, f.name);
      return;
    }
    if (!f.trusted) {
      bad(table, f.name);
      return;
    }
    if (AWAY.test(f.body)) bad(table, f.name);
    look(table, f.body, depth);
  };
  for (const t of firing) {
    const rel = around.relations.get(t.table);
    for (const b of bound.rows) {
      if (b.n !== t.trigger || b.t !== rel?.name || b.s !== rel.schema) continue;
      const f = b.f === null ? undefined : byOid.get(b.f);
      if (f) visit(t.table, f, 0, true);
      else if (AWAY.test(b.d)) bad(t.table, b.n);
      else look(t.table, b.d, 0);
    }
  }
  return [...found]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, table]) => ({ table, cause: 'unseen_function', function: name, rows: null }));
}
