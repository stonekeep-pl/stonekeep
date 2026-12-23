/**
 * Does an expression of the database only compute? A list of what is forbidden would never be complete:
 * `query_to_xml('SELECT f()')` is built in and runs whatever the text says, and the next version of PostgreSQL
 * brings new ones. So this is a list of what is known to compute, and everything else is not.
 *
 * The server keeps an expression as a tree, with the object ids of every function, operator and type in it.
 * `pg_depend` is of no use here: it does not name what belongs to the server itself. A kind of node that is
 * not on the list counts as unknown as well.
 */
import type pg from 'pg';

const words = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

/** Built-in functions that take values and return a value, and do nothing else. */
const FUNCTIONS = words(`
  length char_length character_length octet_length bit_length lower upper initcap btrim ltrim rtrim left right substr substring
  position strpos replace translate reverse repeat lpad rpad split_part starts_with ascii chr md5
  regexp_match regexp_replace regexp_like regexp_count regexp_instr regexp_substr similar_to_escape similar_escape like_escape
  textlike textnlike texticlike texticnlike bpcharlike bpcharnlike
  abs ceil ceiling floor round trunc mod div sign power sqrt exp ln log num_nonnulls num_nulls
  date_part extract date_trunc age make_date to_date to_timestamp isfinite now statement_timestamp
  array_length cardinality array_ndims array_upper array_lower
  json_typeof jsonb_typeof json_array_length jsonb_array_length jsonb_extract_path jsonb_extract_path_text json_extract_path json_extract_path_text
  host family masklen network
  text varchar bpchar int2 int4 int8 numeric float4 float8 bool date timestamp timestamptz time interval
  count sum min max avg bool_and bool_or array_agg string_agg unnest
  current_setting current_database current_schema pg_has_role inet_client_addr
`);
/** Signs of built-in operators that compare, count, join or look into a value. */
const SIGNS = words(`
  = <> < > <= >= + - * / % ^ | & # ~ !~ ~* !~* ~~ !~~ ~~* !~~* ~<~ ~>~ ~<=~ ~>=~ || @> <@ && -> ->> #> #>> ? ?| ?& << >> <<= >>=
`);
/** Kinds of nodes in an expression that hold values, columns and the functions and operators above. */
const NODES = words(`
  VAR CONST FUNCEXPR OPEXPR DISTINCTEXPR NULLIFEXPR SCALARARRAYOPEXPR BOOLEXPR RELABELTYPE COERCEVIAIO ARRAYCOERCEEXPR
  CASE CASEEXPR CASEWHEN WHEN CASETESTEXPR ARRAY ARRAYEXPR COALESCE COALESCEEXPR MINMAX MINMAXEXPR NULLTEST BOOLEANTEST
  SUBSCRIPTINGREF ARRAYREF COERCETODOMAINVALUE SQLVALUEFUNCTION COLLATEEXPR
`);
/** Extensions whose functions do the same as the ones above, for a type of their own. */
const EXTENSIONS = ['citext'];
const FIRST_OF_THE_SHOP = 16_384;

const idsOf = (tree: string, fields: string): string[] => [
  ...new Set(
    [...tree.matchAll(new RegExp(`:(?:${fields}) (\\d+)`, 'g'))]
      .map((m) => m[1] ?? '0')
      .filter((x) => x !== '0'),
  ),
];

export interface Judged {
  /** What is not known to compute only: functions, signs, types or kinds of nodes, for a person to read. */
  unknown: string[];
  /** Of these, functions of the shop that the expression names itself, as `[schema, name]`. */
  own: [schema: string, name: string][];
}

/**
 * `nodes`: also the kinds of nodes have to be known. Not for a policy, which may hold a whole query: there
 * only what that query calls is told.
 */
export async function judge(
  client: pg.Client,
  trees: readonly string[],
  nodes = true,
): Promise<Judged> {
  const tree = trees.join(' ');
  // The function behind an operator is judged with its sign, not by a name of its own such as `texteq`.
  const functions = idsOf(tree, 'funcid|aggfnoid|winfnoid');
  const operators = idsOf(tree, 'opno');
  const types = idsOf(
    tree,
    'vartype|consttype|paramtype|funcresulttype|opresulttype|resulttype|typeId|array_typeid|element_typeid|coalescetype|minmaxtype|casetype',
  );
  // The argument belongs to the query around it, so the names in here are used nowhere else.
  const ext = (classid: string, oid: string): string =>
    `EXISTS (SELECT 1 FROM pg_depend ext_d JOIN pg_extension ext_x ON ext_x.oid = ext_d.refobjid WHERE ext_d.classid = '${classid}'::regclass AND ext_d.objid = ${oid} AND ext_d.deptype = 'e' AND ext_x.extname = ANY ($4::text[]))`;
  const r = await client.query<{ k: string; id: string; s: string | null; n: string; ok: string }>(
    `SELECT 'f' AS k, p.oid::text AS id, n.nspname::text AS s, p.proname::text AS n, ${ext('pg_proc', 'p.oid')}::text AS ok
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.oid = ANY ($1::oid[])
     UNION ALL
     SELECT 'o', x.o::text, NULL, x.o::regoperator::text, ${ext('pg_operator', 'x.o')}::text FROM unnest($2::oid[]) x(o)
     UNION ALL
     -- An enumeration holds words only. Any other type that is not the server's brings code of its own.
     -- A domain does so only where a value is turned into it: then its checks run.
     SELECT 't', t.oid::text, NULL, format_type(t.oid, NULL),
            (t.oid < ${FIRST_OF_THE_SHOP} OR t.typtype = 'e' OR ${ext('pg_type', 't.oid')}
             OR EXISTS (SELECT 1 FROM pg_type el WHERE el.oid = t.typelem AND (el.typtype = 'e' OR ${ext('pg_type', 'el.oid')}))
             OR (t.typtype = 'd' AND NOT $5::boolean))::text
       FROM pg_type t WHERE t.oid = ANY ($3::oid[])
     UNION ALL
     -- The function behind an operator of the shop.
     SELECT 'f', p.oid::text, n.nspname::text, p.proname::text, 'false'
       FROM pg_depend d JOIN pg_proc p ON p.oid = d.refobjid JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE d.classid = 'pg_operator'::regclass AND d.objid = ANY ($2::oid[]) AND d.refclassid = 'pg_proc'::regclass AND NOT ${ext('pg_proc', 'p.oid')}`,
    [
      `{${functions.join(',')}}`,
      `{${operators.join(',')}}`,
      `{${types.join(',')}}`,
      EXTENSIONS,
      tree.includes('{COERCETODOMAIN '),
    ],
  );
  const unknown = new Set<string>();
  const own = new Map<string, [string, string]>();
  const seen = new Set<string>();
  for (const x of r.rows) {
    seen.add(`${x.k} ${x.id}`);
    if (x.ok === 'true') continue;
    const builtIn = Number(x.id) < FIRST_OF_THE_SHOP;
    if (x.k === 'f') {
      if (builtIn && FUNCTIONS.has(x.n)) continue;
      unknown.add(builtIn ? x.n : `${x.s ?? ''}.${x.n}`);
      if (!builtIn && x.s !== null) own.set(`${x.s}.${x.n}`, [x.s, x.n]);
    } else if (x.k === 'o') {
      const sign = x.n.replace(/\(.*$/s, '').replace(/^.*\./, '');
      if (!(builtIn && SIGNS.has(sign))) unknown.add(sign);
    } else unknown.add(x.n);
  }
  // An id that names nothing any more: the expression was read while somebody changed it.
  for (const [k, ids] of [
    ['f', functions],
    ['o', operators],
    ['t', types],
  ] as const)
    for (const id of ids) if (!seen.has(`${k} ${id}`)) unknown.add(`${k} ${id}`);
  if (nodes)
    for (const [, kind = ''] of tree.matchAll(/\{([A-Z_]+)/g))
      if (!NODES.has(kind)) unknown.add(kind.toLowerCase());
  return { unknown: [...unknown].sort(), own: [...own.values()] };
}
