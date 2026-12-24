/**
 * The way from the tables of a plan to a function that a person accepted. `audyt(t)` may be harmless while its
 * one caller passes a name, and send an address away once the caller passes an address. So the mark of an
 * accepted function covers everything one walks through on the way to it: triggers, rules, defaults, checks
 * of columns and of domains, generated columns, indexes, policies, the text of every function between, and
 * the tables and views these functions read or write. What is not on the way says nothing.
 *
 * The start is the structure and not the rows of one person: the people, every table their keys lead to, and
 * tables where reading alone starts something. Otherwise the line of one case would not fit the next one.
 *
 * Edges come from two places. What the server keeps as an expression it also keeps in `pg_depend`. The text
 * of a function it does not read, so there a name in the text is an edge, whatever it means: too many edges
 * ask once too often, too few would stay silent. A body written with BEGIN ATOMIC is kept like an expression,
 * so its edges are exact. An operator of the shop in a text is an edge to the function behind it.
 */
import type pg from 'pg';
import { inFull } from './fingerprint.js';

/** `t` a relation, `f` a function (all with that name), `d` a domain, each with its full name. */
export type Node = string;
export interface Step {
  /** What has to be the same for the acceptance to hold. Names and texts, no object ids. */
  text: string;
  next: ReadonlySet<Node>;
  /** Reading a row is enough to start something. */
  onRead: boolean;
  /** Runs a text that nobody can read ahead, or code in C. */
  blind: boolean;
}
export type Web = ReadonlyMap<Node, Step>;
export interface FunctionText {
  parts: readonly string[];
  words: ReadonlySet<string>;
  /** The bodies as they are: signs of operators stand together only there. */
  text: string;
  blind: boolean;
}

const USER = (n: string): string =>
  `${n}.nspname <> 'information_schema' AND ${n}.nspname !~ '^pg_'`;
const OF_EXTENSION = (oid: string): string =>
  `EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = ${oid} AND e.deptype = 'e')`;

/** What runs by itself when a row of a relation is written or read, with its text. */
const PARTS = `
  SELECT 'pg_trigger'::regclass AS classid, g.oid AS objid, g.tgrelid AS rel, false AS on_read, concat_ws(' ', g.tgenabled::text, pg_get_triggerdef(g.oid)) AS d
    FROM pg_trigger g WHERE NOT g.tgisinternal
  UNION ALL SELECT 'pg_rewrite'::regclass, r.oid, r.ev_class, false, concat_ws(' ', r.ev_enabled::text, pg_get_ruledef(r.oid)) FROM pg_rewrite r
  UNION ALL SELECT 'pg_attrdef'::regclass, a.oid, a.adrelid, x.attgenerated::text = 'v', concat_ws(' ', x.attname, x.attgenerated::text, pg_get_expr(a.adbin, a.adrelid))
    FROM pg_attrdef a JOIN pg_attribute x ON x.attrelid = a.adrelid AND x.attnum = a.adnum
  UNION ALL SELECT 'pg_constraint'::regclass, k.oid, k.conrelid, false, concat_ws(' ', k.conname, pg_get_constraintdef(k.oid))
    FROM pg_constraint k WHERE k.conrelid <> 0 AND k.contype IN ('c', 'x')
  UNION ALL SELECT 'pg_policy'::regclass, p.oid, p.polrelid, true, concat_ws(' ', p.polname, p.polcmd::text, pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) FROM pg_policy p
  UNION ALL SELECT 'pg_class'::regclass, i.indexrelid, i.indrelid, false, pg_get_indexdef(i.indexrelid)
    FROM pg_index i WHERE i.indexprs IS NOT NULL OR i.indpred IS NOT NULL`;

// The argument is an expression of the query around it, so every name in here is one that no query uses.
const REL = (oid: string): string =>
  `(SELECT 't ' || rel_n.nspname || '.' || rel_c.relname FROM pg_class rel_c JOIN pg_namespace rel_n ON rel_n.oid = rel_c.relnamespace WHERE rel_c.oid = ${oid} AND ${USER('rel_n')})`;
const FN = (oid: string): string =>
  `(SELECT 'f ' || fn_n.nspname || '.' || fn_p.proname FROM pg_proc fn_p JOIN pg_namespace fn_n ON fn_n.oid = fn_p.pronamespace WHERE fn_p.oid = ${oid} AND ${USER('fn_n')})`;
const DOMAIN = (oid: string): string =>
  `(SELECT 'd ' || dom_n.nspname || '.' || dom_t.typname FROM pg_type dom_t JOIN pg_namespace dom_n ON dom_n.oid = dom_t.typnamespace WHERE dom_t.oid = ${oid} AND dom_t.typtype = 'd' AND ${USER('dom_n')})`;
/** Relations, functions (also behind an operator) and domains that the stored form of an object names. */
const USED = (classid: string, objid: string): string =>
  `(SELECT json_agg(DISTINCT named.n) FROM pg_depend used_d CROSS JOIN LATERAL (SELECT CASE used_d.refclassid
       WHEN 'pg_class'::regclass THEN ${REL('used_d.refobjid')} WHEN 'pg_proc'::regclass THEN ${FN('used_d.refobjid')} WHEN 'pg_type'::regclass THEN ${DOMAIN('used_d.refobjid')}
       WHEN 'pg_operator'::regclass THEN (SELECT min(${FN('used_o.refobjid')}) FROM pg_depend used_o WHERE used_o.classid = 'pg_operator'::regclass AND used_o.objid = used_d.refobjid AND used_o.refclassid = 'pg_proc'::regclass) END AS n) named
     WHERE used_d.classid = ${classid} AND used_d.objid = ${objid} AND named.n IS NOT NULL)`;
const COLUMNS = `pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped`;

interface Row {
  /** `body`: what a function kept as an expression names. `sign`: an operator of the shop. */
  kind: 'part' | 'rel' | 'domain' | 'body' | 'sign';
  at: Node;
  d: string | null;
  next: string | null;
  r: string;
}

/** Relations and domains of the database. Tables of an extension are its own business, as everywhere. */
export async function relationsOf(client: pg.Client): Promise<Row[]> {
  const r = await inFull(client, () =>
    client.query<Row>(
      `SELECT 'part' AS kind, ${REL('x.rel')} AS at, x.d, ${USED('x.classid', 'x.objid')}::text AS next, x.on_read::text AS r
         FROM (${PARTS}) x WHERE ${REL('x.rel')} IS NOT NULL AND NOT ${OF_EXTENSION('x.rel')}
       UNION ALL
       SELECT 'rel', ${REL('c.oid')},
              c.relkind::text || ' ' || coalesce((SELECT string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' ORDER BY a.attname) FROM ${COLUMNS}), ''),
              (SELECT json_agg(DISTINCT x.n) FROM (
                 SELECT ${DOMAIN('a.atttypid')} AS n FROM ${COLUMNS}
                 UNION ALL SELECT ${DOMAIN('(SELECT t.typelem FROM pg_type t WHERE t.oid = a.atttypid)')} FROM ${COLUMNS}
                 -- A deletion follows the keys that point here, and reaches partitions and heirs.
                 UNION ALL SELECT ${REL('k.conrelid')} FROM pg_constraint k WHERE k.confrelid = c.oid AND k.contype = 'f'
                 UNION ALL SELECT ${REL('i.inhrelid')} FROM pg_inherits i WHERE i.inhparent = c.oid
                 UNION ALL SELECT ${REL('i.inhparent')} FROM pg_inherits i WHERE i.inhrelid = c.oid) x WHERE x.n IS NOT NULL)::text,
              'false'
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND ${USER('n')} AND NOT ${OF_EXTENSION('c.oid')}
       UNION ALL
       SELECT 'domain', ${DOMAIN('t.oid')},
              concat_ws(' ', format_type(t.typbasetype, t.typtypmod), t.typdefault, (SELECT string_agg(k.conname || ' ' || pg_get_constraintdef(k.oid), ', ' ORDER BY k.conname) FROM pg_constraint k WHERE k.contypid = t.oid)),
              (SELECT json_agg(DISTINCT y.n) FROM (
                 SELECT ${DOMAIN('t.typbasetype')} AS n
                 UNION ALL SELECT u.v FROM pg_constraint k CROSS JOIN LATERAL json_array_elements_text(${USED("'pg_constraint'::regclass", 'k.oid')}) u(v) WHERE k.contypid = t.oid
                 UNION ALL SELECT u.v FROM json_array_elements_text(${USED("'pg_type'::regclass", 't.oid')}) u(v)) y WHERE y.n IS NOT NULL)::text,
              'false'
         FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typtype = 'd' AND ${USER('n')}
       UNION ALL
       SELECT 'body', ${FN('p.oid')}, NULL, ${USED("'pg_proc'::regclass", 'p.oid')}::text, 'false'
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USER('n')}
       UNION ALL
       SELECT 'sign', regexp_replace(split_part(o.objid::regoperator::text, '(', 1), '^.*\\.', ''), NULL, json_build_array(${FN('o.refobjid')})::text, 'false'
         FROM pg_depend o WHERE o.classid = 'pg_operator'::regclass AND o.refclassid = 'pg_proc'::regclass AND ${FN('o.refobjid')} IS NOT NULL`,
    ),
  );
  return r.rows;
}

const bareOf = (node: Node): string => node.slice(node.lastIndexOf('.') + 1).toLowerCase();

/** Puts relations, domains and functions together. */
export function weave(
  rows: readonly Row[],
  functions: ReadonlyMap<Node, FunctionText>,
): Map<Node, Step> {
  const parts = new Map<Node, { text: string[]; next: Set<Node>; onRead: boolean }>();
  const bodies = new Map<Node, Set<Node>>();
  const signs = new Map<string, Set<Node>>();
  for (const r of rows) {
    if (r.kind === 'body' || r.kind === 'sign') {
      const to = r.kind === 'body' ? bodies : signs;
      const list = to.get(r.at) ?? new Set<Node>();
      to.set(r.at, list);
      for (const n of r.next === null ? [] : (JSON.parse(r.next) as Node[])) list.add(n);
      continue;
    }
    const at = parts.get(r.at) ?? { text: [], next: new Set<Node>(), onRead: false };
    parts.set(r.at, at);
    at.text.push(r.d ?? '');
    at.onRead ||= r.r === 'true';
    for (const n of r.next === null ? [] : (JSON.parse(r.next) as Node[]))
      if (n !== r.at) at.next.add(n);
  }
  // A name in the text of a function may be a relation or another function, with or without its schema.
  const named = new Map<string, Node[]>();
  for (const node of [...parts.keys(), ...functions.keys()])
    if (!node.startsWith('d ')) named.set(bareOf(node), [...(named.get(bareOf(node)) ?? []), node]);
  const web = new Map<Node, Step>();
  for (const [node, { text, next, onRead }] of parts)
    web.set(node, { text: text.sort().join('\n'), next, onRead, blind: false });
  for (const [node, f] of functions) {
    const next = new Set(
      [
        ...[...f.words].flatMap((w) => named.get(w) ?? []),
        ...(bodies.get(node) ?? []),
        ...[...signs].flatMap(([sign, to]) => (f.text.includes(sign) ? [...to] : [])),
      ].filter((n) => n !== node),
    );
    web.set(node, { text: [...f.parts].sort().join('\n'), next, onRead: false, blind: f.blind });
  }
  return web;
}

const walk = (web: Web, from: Iterable<Node>, edges: (n: Node) => Iterable<Node>): Set<Node> => {
  const seen = new Set<Node>();
  const open = [...from];
  for (let n = open.pop(); n !== undefined; n = open.pop()) {
    if (seen.has(n) || !web.has(n)) continue;
    seen.add(n);
    for (const one of edges(n)) open.push(one);
  }
  return seen;
};

/**
 * Everything on some way from the start to the goal, with what feeds it and what the goal calls itself.
 * `reached`: something in the structure starts it. `blind`: on the way, or in what it calls, a text is put
 * together at run time or code in C runs, and nobody sees what that starts or passes on.
 */
export function wayTo(
  web: Web,
  start: Iterable<Node>,
  goal: Node,
): { nodes: Node[]; reached: boolean; blind: boolean } {
  const next = (n: Node): Iterable<Node> => web.get(n)?.next ?? [];
  const back = new Map<Node, Node[]>();
  for (const [n, s] of web) for (const to of s.next) back.set(to, [...(back.get(to) ?? []), n]);
  const ahead = walk(
    web,
    [...start, ...[...web].filter(([, s]) => s.onRead).map(([n]) => n)],
    next,
  );
  const behind = walk(web, [goal], (n) => back.get(n) ?? []);
  const way = [...behind].filter((n) => ahead.has(n));
  // What the goal and the functions of the way call: `audyt(clean(x))` passes something else once `clean` is
  // another one. And what all of these read or write: tables, and through views the tables behind them.
  const below = walk(web, [goal, ...way.filter((n) => n.startsWith('f '))], (n) =>
    [...next(n)].filter((x) => x.startsWith('f ')),
  );
  const isView = (n: Node): boolean => /^[vm] /m.test(web.get(n)?.text ?? '');
  const feeds = walk(
    web,
    [...way, ...below]
      .filter((n) => n.startsWith('f '))
      .flatMap((n) => [...next(n)].filter((x) => x.startsWith('t '))),
    (n) => (isView(n) ? next(n) : []),
  );
  const nodes = [...new Set([goal, ...way, ...below, ...feeds])].filter((n) => web.has(n)).sort();
  return {
    nodes,
    reached: ahead.has(goal),
    blind: [...new Set([...way, ...below])].some((n) => web.get(n)?.blind === true),
  };
}
