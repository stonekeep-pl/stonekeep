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
import {
  acceptances,
  definitionsOfFunctions,
  definitionsOfObjects,
  digest,
} from './fingerprint.js';
import { INSIDE, startedByReading, type OwnCode } from './own-code.js';
import { scopeRefused } from './scope.js';
import type { ScopeFinding, TrustedFunction } from './types.js';
import { relationsOf, wayTo, weave, type FunctionText, type Node, type Web } from './way.js';

/** How a person accepts a function nobody here can look into: its exact name and the mark of its text. */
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

const functionsOf = async (client: pg.Client): Promise<Fn[]> => {
  const v = await client.query<{ v: string }>("SELECT current_setting('server_version_num') AS v");
  // A body written with BEGIN ATOMIC (PostgreSQL 14) is not in `prosrc`: that is empty then.
  const body =
    Number(v.rows[0]?.v ?? 0) >= 140_000
      ? "coalesce(CASE WHEN p.prosqlbody IS NOT NULL THEN pg_get_function_sqlbody(p.oid) END, p.prosrc, '')"
      : "coalesce(p.prosrc, '')";
  const r = await client.query<Fn>(
    `SELECT p.oid::text AS oid, n.nspname::text AS s, p.proname::text AS n, l.lanname::text AS l,
            ${body} AS body,
            (l.lanname = 'c' AND ${LIBRARY} <> ALL (string_to_array($1, ' ')))::text AS strange
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
      WHERE ${USER('n')} AND NOT ${OF_EXTENSION("'pg_proc'::regclass", 'p.oid')}`,
    [INSIDE],
  );
  return r.rows;
};

interface Described {
  all: ReadonlyMap<Node, FunctionText>;
  /** Every function with its readable text and the names in it, in the order of the catalog. */
  list: { f: Fn; name: string; key: Node; text: string; names: ReadonlySet<string> }[];
}
/** Marks of functions, with everything on the way to them from the tables where a run starts. */
class Marks {
  private web: Promise<Web> | undefined;
  constructor(
    private readonly client: pg.Client,
    private readonly functions: ReadonlyMap<Node, FunctionText>,
    private readonly start: readonly Node[],
  ) {}

  async on(goal: Node): Promise<{ way: [Node, string][]; blind: boolean }> {
    this.web ??= relationsOf(this.client).then((rows) => weave(rows, this.functions));
    const web = await this.web;
    const { nodes, blind } = wayTo(web, this.start, goal);
    return { way: nodes.map((n) => [n, web.get(n)?.text ?? '']), blind };
  }
}
async function describeFunctions(
  client: pg.Client,
  schema: string,
  functions: readonly Fn[],
): Promise<Described> {
  const texts = await definitionsOfFunctions(
    client,
    functions.map((f) => f.oid),
  );
  const all = new Map<Node, FunctionText & { parts: string[]; words: Set<string> }>();
  const list: Described['list'] = [];
  for (const f of functions) {
    const name = f.s === schema ? f.n : `${f.s}.${f.n}`;
    const key: Node = `f ${f.s}.${f.n}`;
    const text = f.l === 'c' || f.l === 'internal' ? '' : readable(f.body);
    const names = new Set(
      [...text.matchAll(/[\p{L}_][\p{L}\p{N}_$]*/gu)].map((m) => m[0].toLowerCase()),
    );
    const inC = f.l === 'c' || f.l === 'internal';
    const hidden = inC || !/^(?:sql|plpgsql)$/.test(f.l) || names.has('execute');
    const here = all.get(key);
    if (here === undefined)
      all.set(key, {
        parts: [texts.get(f.oid) ?? ''],
        words: new Set(names),
        text: f.body,
        blind: hidden,
      });
    else {
      here.parts.push(texts.get(f.oid) ?? '');
      names.forEach((w) => here.words.add(w));
      here.text += `\n${f.body}`;
      here.blind ||= hidden;
    }
    list.push({ f, name, key, text, names });
  }
  return { all, list };
}

/** May these functions run? Only those a person accepted with their text as it is now. */
export class Permission {
  private known: Promise<Described & { marks: Marks }> | undefined;
  constructor(
    private readonly client: pg.Client,
    private readonly schema: string,
    private readonly person: string,
    private readonly accepted: ReadonlySet<string>,
  ) {}

  private read(): Promise<Described & { marks: Marks }> {
    this.known ??= functionsOf(this.client)
      .then((f) => describeFunctions(this.client, this.schema, f))
      .then((d) => ({
        ...d,
        marks: new Marks(this.client, d.all, [`t ${this.schema}.${this.person}`]),
      }));
    return this.known;
  }

  /** Functions of the shop whose names stand in this text, without those that are known already. */
  async namedIn(
    text: string,
    known: readonly (readonly [schema: string, name: string])[],
  ): Promise<[schema: string, name: string][]> {
    const { list } = await this.read();
    const words = new Set(
      [...text.matchAll(/[\p{L}_][\p{L}\p{N}_$]*/gu)].map((m) => m[0].toLowerCase()),
    );
    const out = new Map<string, [string, string]>();
    for (const { f } of list)
      if (words.has(f.n.toLowerCase()) && !known.some(([s, n]) => s === f.s && n === f.n))
        out.set(`${f.s}.${f.n}`, [f.s, f.n]);
    return [...out.values()];
  }

  /** A rule that calls something nobody here knows: a person may accept it with its text. */
  rule(name: string, text: string): { open: boolean; accept: string } {
    const mark = digest([name, text]);
    return {
      open: acceptances(this.accepted).get(name)?.has(mark) !== true,
      accept: `${name}#${mark}`,
    };
  }

  async ask(
    functions: readonly (readonly [schema: string, name: string])[],
  ): Promise<{ functions: string[]; open: string[]; accept: string[] }> {
    const out = { functions: [] as string[], open: [] as string[], accept: [] as string[] };
    if (functions.length === 0) return out;
    const { all, marks } = await this.read();
    const said = acceptances(this.accepted);
    for (const [s, n] of functions) {
      const name = s === this.schema ? n : `${s}.${n}`;
      const key: Node = `f ${s}.${n}`;
      out.functions.push(name);
      // One of an extension that can leave the transaction has no text: nobody accepts it here.
      if (!all.has(key)) {
        out.open.push(name);
        continue;
      }
      const mark = digest((await marks.on(key)).way);
      if (said.get(name)?.has(mark) === true) continue;
      out.open.push(name);
      out.accept.push(`${name}#${mark}`);
    }
    return out;
  }
}

export interface Unseen {
  refused: ScopeFinding[];
  /** Accepted, and the text and the way to it are still what was read. */
  trusted: TrustedFunction[];
}

export async function unseenCode(
  client: pg.Client,
  schema: string,
  /** The table of people: every way starts there. */
  person: string,
  accepted: ReadonlySet<string>,
  /**
   * What the run changes, as `schema.table`, and whether a trigger or rule of it fires: that one may
   * write into any other table. Missing: not known yet, so everything counts.
   */
  run?: { tables: ReadonlySet<string>; fires: boolean },
): Promise<Unseen> {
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
  const functions = await functionsOf(client);
  // A library nobody knows is a way out by itself.
  const strange = functions.filter((f) => f.strange === 'true');
  const ways = [...new Set([...installed.rows.map((r) => r.n), ...strange.map((f) => f.n)])].sort();
  if (ways.length === 0) return { refused: [], trusted: [] };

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

  const said = acceptances(accepted);
  const out: ScopeFinding[] = [];
  const trusted: TrustedFunction[] = [];
  const open = (name: string, mark: string, blind: boolean): void => {
    const before = said.get(name);
    if (before?.has(mark) === true) {
      trusted.push({ function: name, ...(blind ? { blind: true as const } : {}) });
      return;
    }
    out.push({
      table: name,
      cause: 'unseen_function',
      function: name,
      accept: `${name}#${mark}`,
      ...(before !== undefined
        ? { accepted: [...before].some((m) => m !== undefined) ? 'changed' : 'unmarked' }
        : {}),
      ...(blind ? { blind: true as const } : {}),
      outside: ways,
      rows: null,
    });
  };
  const { all, list } = await describeFunctions(client, schema, functions);
  // The tables this run changes are there as well: a row that only a text gave to her may lie elsewhere.
  const marks = new Marks(client, all, [
    `t ${schema}.${person}`,
    ...[...(run?.tables ?? [])].sort().map((t) => `t ${t}`),
  ]);
  const found = new Map<string, Node>();
  for (const { f, name, key, text, names } of list) {
    if (
      f.strange === 'true' ||
      // `plpython3u` may do anything; `plperl` and `plv8` are trusted, but nobody here reads them.
      !/^(?:sql|plpgsql|c|internal)$/.test(f.l) ||
      AWAY.test(text) ||
      copiesOut(f.body) ||
      [...names].some((w) => gate.has(w) || far.has(w)) ||
      buildsText(f.body, far.size > 0)
    )
      found.set(name, key);
  }
  // Operators, casts, defaults, checks, indexes, rules, views, policies, aggregates: the server knows what
  // they call, as long as no function with a body of text stands between, and those were looked at above.
  if (gates.length > 0) {
    // A trigger, a rule, a default, a check, a policy or an index belongs to a table and runs only when a
    // row there changes. Those of an extension on its own table (the jobs of pg_cron) are its business.
    const using = await client.query<{
      n: string;
      at: string | null;
      classid: string;
      objid: string;
      fs: string | null;
      fn: string | null;
    }>(
      `SELECT DISTINCT x.n, x.classid, x.objid, x.fs, x.fn, n.nspname || '.' || c.relname AS at FROM (
         SELECT pg_describe_object(d.classid, d.objid, 0) AS n, d.classid::text AS classid, d.objid::text AS objid,
                (SELECT pn.nspname::text FROM pg_proc pp JOIN pg_namespace pn ON pn.oid = pp.pronamespace WHERE d.classid = 'pg_proc'::regclass AND pp.oid = d.objid) AS fs,
                (SELECT pp.proname::text FROM pg_proc pp WHERE d.classid = 'pg_proc'::regclass AND pp.oid = d.objid) AS fn, coalesce(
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
    for (const { fs, fn } of using.rows)
      if (fs !== null && fn !== null)
        found.set(fs === schema ? fn : `${fs}.${fn}`, `f ${fs}.${fn}`);
    const counts = using.rows.filter(
      ({ at, fn }) =>
        fn === null && !(run !== undefined && !run.fires && at !== null && !run.tables.has(at)),
    );
    const defs = await definitionsOfObjects(client, counts);
    // What such a function in C does, no catalog tells; one of an extension goes by its name.
    for (const { n, at, classid, objid } of counts) {
      const way = at === null ? [] : (await marks.on(`t ${at}`)).way;
      open(n, digest([n, defs.get(`${classid} ${objid}`) ?? '', way]), true);
    }
  }
  for (const [name, key] of found) {
    const { way, blind } = await marks.on(key);
    open(name, digest(way), blind);
  }
  return {
    refused: out.sort((a, b) => (a.table < b.table ? -1 : 1)),
    trusted: trusted.sort((a, b) => (a.function < b.function ? -1 : 1)),
  };
}

/**
 * Some functions run when a row is only read. Then even a dry run or a copy would start them, so the look
 * comes before the first read of any table. Where one could leave the transaction the run ends here; the
 * others are named. Where reading starts nothing, the plan is shown with the refusal.
 */
export async function beforeReading(
  client: pg.Client,
  schema: string,
  person: string,
  accepted: ReadonlySet<string>,
): Promise<OwnCode[]> {
  const started = await startedByReading(client, schema);
  if (started.length === 0) return [];
  const { refused } = await unseenCode(client, schema, person, accepted);
  if (refused.length > 0) throw scopeRefused(refused);
  return started;
}
