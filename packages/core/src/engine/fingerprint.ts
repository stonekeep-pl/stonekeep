/**
 * What a person accepted when she accepted a function: its definition, and those of the functions it calls
 * by name. `<name>#<16 hex digits>`. A definition that changed since then is refused again.
 *
 * The mark is the same in two databases with the same definition, also after a dump and a restore: names
 * instead of object ids, and no text that the server formats, which may differ between two versions.
 * Where a name is put together at run time (EXECUTE) or the code is a library in C, nobody can follow the
 * calls: then only the date of the next review helps, and that is said (`blind`).
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';

export interface Definition {
  /** `schema.name` */
  key: string;
  /** Everything that decides what it does, for all functions with this name. */
  parts: string[];
  /** Words of the text: names it may call. */
  words: ReadonlySet<string>;
  /** It runs code that no name in the text gives away. */
  blind: boolean;
}

const TYPE = (of: string): string =>
  `(SELECT n.nspname || '.' || t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.oid = ${of})`;

/** One text for each function: all that decides what it does, in names. */
const DEFINITION = (version: number): string => `json_build_array(
    l.lanname, pg_get_userbyid(p.proowner), p.prosecdef, p.prokind, p.provolatile, p.proisstrict, p.proretset,
    (SELECT json_agg(${TYPE('a.t')} ORDER BY a.ord) FROM unnest(p.proargtypes) WITH ORDINALITY a(t, ord)),
    p.proargnames, p.proargmodes, p.pronargdefaults, ${TYPE('p.prorettype')},
    (SELECT json_agg(c ORDER BY c) FROM unnest(p.proconfig) c),
    regexp_replace(coalesce(p.probin, ''), '^.*/', ''), p.prosrc,
    ${version >= 140_000 ? 'CASE WHEN p.prosqlbody IS NOT NULL THEN pg_get_function_sqlbody(p.oid) END' : 'NULL::text'})::text`;

/** What the server writes out in full, whatever `search_path` this connection has. */
async function inFull<T>(client: pg.Client, work: () => Promise<T>): Promise<T> {
  const path = "SELECT set_config('search_path', $1, false) AS p";
  const was = await client.query<{ p: string }>("SELECT current_setting('search_path') AS p");
  await client.query(path, ['pg_catalog']);
  try {
    return await work();
  } finally {
    // After an error inside a transaction this fails as well, and the connection is closed anyway.
    await client.query(path, [was.rows[0]?.p ?? '']).catch(() => undefined);
  }
}

/** The text of every function, by object id. Read only where something can leave the transaction. */
export async function definitionsOfFunctions(
  client: pg.Client,
  oids: readonly string[],
): Promise<Map<string, string>> {
  const v = await client.query<{ v: string }>("SELECT current_setting('server_version_num') AS v");
  const r = await inFull(client, () =>
    client.query<{ oid: string; d: string }>(
      `SELECT p.oid::text AS oid, ${DEFINITION(Number(v.rows[0]?.v ?? 0))} AS d
         FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = ANY ($1::oid[])`,
      [`{${oids.join(',')}}`],
    ),
  );
  return new Map(r.rows.map((x) => [x.oid, x.d]));
}

const ACCEPTED = /^(.*)#([0-9a-f]{16})$/s;

/** `name#mark` of the config, by name. A line without a mark is kept with none, so it can be named. */
export function acceptances(lines: Iterable<string>): Map<string, Set<string | undefined>> {
  const out = new Map<string, Set<string | undefined>>();
  for (const line of lines) {
    const m = ACCEPTED.exec(line);
    const name = m?.[1] ?? line;
    out.set(name, (out.get(name) ?? new Set()).add(m?.[2]));
  }
  return out;
}

/** The mark of one function with everything it calls by name, and whether something stays hidden. */
export function markOf(
  key: string,
  all: ReadonlyMap<string, Definition>,
  /** Functions by their bare name in small letters: a text may leave out the schema. */
  named: ReadonlyMap<string, readonly Definition[]>,
): { mark: string; blind: boolean } {
  const seen = new Map<string, Definition>();
  const follow = (d: Definition | undefined): void => {
    if (d === undefined || seen.has(d.key)) return;
    seen.set(d.key, d);
    for (const word of d.words) for (const next of named.get(word) ?? []) follow(next);
  };
  follow(all.get(key));
  const list = [...seen.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  return {
    mark: digest(list.map((d) => [d.key, [...d.parts].sort()])),
    blind: list.some((d) => d.blind),
  };
}

export const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/**
 * Operators, defaults, checks, indexes, rules, policies and triggers that call such a function directly. The
 * server writes these out, so after a change of its main version a person may be asked once more.
 */
export async function definitionsOfObjects(
  client: pg.Client,
  objects: readonly { classid: string; objid: string }[],
): Promise<Map<string, string>> {
  if (objects.length === 0) return new Map();
  const r = await inFull(client, () =>
    client.query<{ id: string; d: string | null }>(
      `SELECT o.c || ' ' || o.i AS id, CASE o.c::oid::regclass::text
              WHEN 'pg_trigger' THEN pg_get_triggerdef(o.i::oid)
              WHEN 'pg_rewrite' THEN pg_get_ruledef(o.i::oid)
              WHEN 'pg_constraint' THEN pg_get_constraintdef(o.i::oid)
              WHEN 'pg_class' THEN pg_get_indexdef(o.i::oid)
              WHEN 'pg_attrdef' THEN (SELECT pg_get_expr(adbin, adrelid) FROM pg_attrdef WHERE oid = o.i::oid)
              WHEN 'pg_policy' THEN (SELECT concat_ws('|', polcmd, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) FROM pg_policy WHERE oid = o.i::oid)
              ELSE (SELECT string_agg(pg_describe_object(refclassid, refobjid, 0), ',' ORDER BY pg_describe_object(refclassid, refobjid, 0))
                      FROM pg_depend WHERE classid = o.c::oid AND objid = o.i::oid) END AS d
       FROM unnest($1::text[], $2::text[]) AS o(c, i)`,
      [objects.map((o) => o.classid), objects.map((o) => o.objid)],
    ),
  );
  return new Map(r.rows.map((x) => [x.id, x.d ?? '']));
}
