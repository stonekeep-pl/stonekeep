/**
 * What a deletion would touch beyond its own plan: cascades, triggers, copies and tables the role
 * cannot see. The catalog of `introspect` holds one schema and only what the role has rights to, so
 * everything here is read from `pg_catalog`, which shows every object to everybody.
 */
import type pg from 'pg';
import { LOOSE, LOOSE_FIELDS } from './object-places.js';
import { isDivided, isPart, readThrough } from './parts.js';
import { StonekeepError } from '../errors.js';
import { WHOLE, type Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import type { Scope } from './graph.js';
import type { RowId, RowIds } from './row-plan.js';
import { q, qList, qTuple, qt } from './sql.js';
import { farKey } from './links.js';
import { otherChanges, type LargeChanges, type SystemChanges } from './unseen.js';
import type { CopyDecision, Decision, DeleteMode, ScopeFinding, StepAction } from './types.js';

export type EngineStopReason =
  /** Nobody has this key. Only a copy says it like this; a deletion reports it. */
  | 'subject_not_found'
  /** Rows of the plan are still there, e.g. because a trigger only marks them as deleted. */
  | 'rows_stayed'
  /** The key fits more than one row. */
  | 'subject_not_unique'
  /** The database itself would delete rows outside the plan. */
  | 'scope_refused'
  /** The database, the config or the rows differ from the plan a person saw. */
  | 'plan_changed'
  /** Somebody changed the tables while the run was reading them. */
  | 'schema_changed'
  /** A retention rule of the customer still needs rows of this run. */
  | 'retention_forbids'
  /** A person has to say first whose rows these are, or whether documents may go. */
  | 'decision_needed'
  /** The clock of this computer and that of the database are days apart. */
  | 'clock_differs'
  /** Something outside the plan was changed, found before COMMIT. */
  | 'unplanned_change'
  /** The server does not count changed rows, so nobody could notice an unplanned change. */
  | 'changes_not_counted';

/** Only this can be promised: what a trigger did through another connection is not undone. */
const UNDONE = 'The transaction in this database was rolled back.';

/** The engine stopped on purpose. Nothing was changed, or the transaction was rolled back. */
export class EngineStop extends StonekeepError {
  readonly reason: EngineStopReason;
  /** Identifiers and counts only. */
  readonly findings: readonly ScopeFinding[];
  readonly decisions: readonly Decision[];
  /** Accepted functions whose text nobody here could read ran in the rolled back transaction. */
  partly?: readonly string[];
  constructor(
    reason: EngineStopReason,
    message: string,
    findings: readonly ScopeFinding[] = [],
    decisions: readonly Decision[] = [],
  ) {
    super('SAFETY', message);
    this.name = 'EngineStop';
    this.reason = reason;
    this.findings = findings;
    this.decisions = decisions;
  }
}

export const subjectNotUnique = (): EngineStop =>
  new EngineStop(
    'subject_not_unique',
    'More than one person has this key. Nothing was changed. Choose a key column that is unique.',
  );

export const subjectNotFound = (
  /** The table of people, when row level security hides rows of it from this role. */
  hidden?: string,
): EngineStop =>
  new EngineStop(
    'subject_not_found',
    hidden === undefined
      ? 'Nobody has this key. Nothing was written. Check the key, and whether the data were deleted earlier.'
      : `This role finds nobody under this key, and row level security hides rows of "${hidden}" from it, so nobody can say whether the person is there. Nothing was written. Use a role that sees every row.`,
    hidden === undefined ? [] : [{ table: hidden, cause: 'row_security', rows: null }],
  );

/** Rows the plan deletes or changes are as they were. Half a deletion is none. */
export const rowsStayed = (
  left: readonly { table: string; rows: number; columns?: string[] }[],
  /** Triggers and rules that fire on these steps. */
  triggers: readonly { table: string; name: string }[],
): EngineStop => {
  const on = (table: string): string[] =>
    [...new Set(triggers.filter((t) => t.table === table).map((t) => t.name))].sort();
  const names = [...new Set(left.flatMap((l) => on(l.table)))];
  return new EngineStop(
    'rows_stayed',
    `The database kept rows that the plan deletes or changes: ${left.map((l) => `${l.table} (${l.rows}${l.columns?.length ? `; ${l.columns.join(', ')}` : ''})`).join(', ')}. ${names.length > 0 ? `Probably through the trigger ${names.join(', ')}` : 'Probably somebody changed them in the meantime'}. ${UNDONE}`,
    left.map(({ table, rows, columns }) => ({
      table,
      cause: 'rows_stayed',
      rows,
      ...(columns?.length ? { columns } : {}),
      ...(on(table).length > 0 ? { trigger: on(table).join(', ') } : {}),
    })),
  );
};

/** `PRIMARY KEY (id, okres WITHOUT OVERLAPS)`: several rows with one id are one person over several periods. */
async function overPeriods(
  client: pg.Client,
  schema: string,
  { table, key }: { table: string; key: string },
): Promise<boolean> {
  const r = await client.query(
    `SELECT 1 FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relname = $2 AND k.contype IN ('p', 'u') AND cardinality(k.conkey) = 2
        AND to_jsonb(k) ->> 'conperiod' = 'true'
        AND (SELECT attname FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = k.conkey[1]) = $3`,
    [schema, table, key],
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Who is this about? Exactly one person, and the same rule for everything that is done for one person.
 * False: nobody has the key.
 */
export async function onePerson(
  client: pg.Client,
  schema: string,
  subject: { table: string; key: string },
  value: string,
  lock = false,
): Promise<boolean> {
  const found = await client.query(subjectSql(schema, subject.table, subject.key, lock), [value]);
  const n = found.rowCount ?? 0;
  if (n > 1 && !(await overPeriods(client, schema, subject))) throw subjectNotUnique();
  return n > 0;
}

const listTables = (findings: readonly ScopeFinding[]): string =>
  [...new Set(findings.map((f) => f.table))].join(', ');

const REFUSED: Readonly<Partial<Record<ScopeFinding['cause'], string>>> = {
  key_loop: 'two tables point at each other through keys that may not be empty',
  inherited_table: 'a table that inherits from a planned one holds rows of this person',
  shared_key: 'rows are found by a value that another person has too',
  collation_key:
    'a foreign key gives these rows to her rows only by the collation of the parent column (letter case or spaces at the end), so the database itself would delete or change them and the plan does not count them',
  not_supported: 'what is here is not supported for a deletion',
  needed_outside:
    'rows of another schema point at rows of the plan and their link may not be empty',
  unseen_function:
    'something installed here can leave the transaction, and these functions or objects may use it; a person may accept each by name in retentionApprovals as trigger-function:<name>#<mark>',
  large_object_shared:
    'a large object that a row of this person names is named by a row that stays as well, and a trigger runs here',
  no_replica_identity:
    'the table publishes its deletions but has no replica identity, so the server refuses them (REPLICA IDENTITY)',
};
const CASCADE = 'the database would also delete rows outside the plan (ON DELETE CASCADE)';

/** Why the plan is refused, with the tables, one clause for each reason. */
export function refusalText(findings: readonly ScopeFinding[]): string {
  const groups = new Map<string, ScopeFinding[]>();
  for (const f of findings) {
    const why = REFUSED[f.cause] ?? CASCADE;
    groups.set(why, [...(groups.get(why) ?? []), f]);
  }
  return [...groups]
    .map(([why, list]) => {
      const names = [...new Set(list.flatMap((f) => f.function ?? []))];
      return `${why}: ${listTables(list)}${names.length > 0 ? ` (${names.join(', ')})` : ''}`;
    })
    .join('; ');
}

export const scopeRefused = (findings: readonly ScopeFinding[]): EngineStop =>
  new EngineStop(
    'scope_refused',
    `Refused: ${refusalText(findings)}. Nothing was changed. Move or keep those rows first, or change the foreign key.`,
    findings,
  );

export const decisionNeeded = (decisions: readonly (Decision | CopyDecision)[]): EngineStop =>
  new EngineStop(
    'decision_needed',
    `A person has to decide first about: ${[...new Set(decisions.map((d) => d.table))].join(', ')}. ` +
      'Nothing was changed. The dry run lists the questions; the answers go into the connector config.',
    [],
    // Questions about a copy are for the export alone; its dry run lists them.
    decisions.filter((d) => d.kind !== 'copy'),
  );

export const planChanged = (differences: readonly string[]): EngineStop =>
  new EngineStop(
    'plan_changed',
    `The run would not do what the plan says: ${differences.join('; ')}. Nothing was changed.`,
  );

/** Between the plan a person saw and the file, other rows or other warnings. */
export const copyChanged = (tables: readonly string[]): EngineStop =>
  new EngineStop(
    'plan_changed',
    `The copy would not hold what the plan showed: ${tables.join(', ')}. No file was written.`,
    tables.map((table) => ({ table, cause: 'unplanned_change', rows: null })),
  );

export const retentionForbids = (findings: readonly ScopeFinding[]): EngineStop =>
  new EngineStop(
    'retention_forbids',
    `The retention rules do not allow this deletion: ${
      findings.length > 0
        ? findings
            .map((f) => `${f.table} (rule ${f.rule ?? '?'}${f.until ? `, until ${f.until}` : ''})`)
            .join(', ')
        : 'see the retention plan'
    }. Nothing was changed.`,
    findings,
  );

/** `schema.table`, or only `table` in the schema of the config. */
type Key = string;
interface ForeignKey {
  child: Key;
  columns: string[];
  parent: Key;
  refColumns: string[];
  onDelete: string;
  onUpdate: string;
}
export interface Relation {
  schema: string;
  name: string;
  /** Row level security filters what this role sees. */
  rowSecurity: boolean;
  readable: boolean;
  /** Rights are given on the table it belongs to. */
  partition: boolean;
  /** The partitioned table it is or belongs to. */
  root?: Key;
  columns: string[];
  fields: { name: string; type: string }[];
  /** Columns that may not be empty. */
  required: string[];
  /** Tables that inherit from it without being its partitions. */
  heirs: Key[];
  /** Made by an installed extension: its settings. */
  extension: boolean;
}
/** A relation that stores rows and is no table here: the plan never changes it. */
interface Stored {
  schema: string;
  name: string;
  /**
   * `parts`: a partitioned table with a part on another server. It holds no row itself. `heir abroad`: a
   * table with rows of its own and an inheriting one on another server.
   */
  /** `objects`: large objects, for a statement about those that no column names. */
  kind: 'materialized view' | 'foreign table' | 'parts' | 'heir abroad' | 'objects';
  /** Of a foreign table: it reads a file of the server or what a program prints there. */
  file?: true;
  /** Of a foreign table: its server, and a mark of where it leads. See `placeOf`. */
  source?: string;
  readable: boolean;
  /** A view made WITH NO DATA holds nothing and cannot be read. */
  populated: boolean;
  extension: boolean;
  fields: { name: string; type: string }[];
}
interface TriggerInfo {
  table: Key;
  name: string;
  onDelete: boolean;
  onUpdate: boolean;
  /** Wakes another program, which does whatever it does after COMMIT. */
  notifies: boolean;
  /** Tables its text writes to, as far as the text names them. */
  writes?: Key[];
  /** Digest of the definition and, for a trigger, of the function body. */
  definition: string;
}

export interface Surroundings {
  relations: ReadonlyMap<Key, Relation>;
  foreignKeys: readonly ForeignKey[];
  triggers: readonly TriggerInfo[];
  /** Materialized views with the tables they are built from, also through plain views. */
  materialized: readonly { view: Key; table: Key }[];
  /** Materialized views and tables on another server, in every schema. */
  stored: ReadonlyMap<Key, Stored>;
}

/** A row of a partition belongs to the table that the plan names. */
const ROOT = `CASE WHEN c.relispartition THEN (SELECT x.relname FROM pg_class x WHERE x.oid = ${readThrough('c')}) ELSE c.relname END`;
/**
 * The options of a server or a foreign table that say where it leads. The mark of them goes into the config,
 * and that into git, where somebody could try out a weak password against it. So a value counts only where the
 * option is known to name a place; of any other one, such as `password`, `url` or `program`, only its name.
 */
const placeOf = (options: string): string =>
  `(SELECT array_agg(o.told ORDER BY o.told) FROM (
      SELECT CASE WHEN lower(split_part(x, '=', 1)) IN ('host', 'hostaddr', 'port', 'dbname', 'database', 'service', 'servername', 'dbserver', 'address',
                         'schema', 'schema_name', 'table', 'table_name', 'collection', 'filename') AND strpos(x, '@') = 0
                  THEN x ELSE split_part(x, '=', 1) END AS told FROM unnest(${options}) x) o)`;
const OF_EXTENSION =
  "EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = c.oid AND e.deptype = 'e')";
const USER_SCHEMA = (alias: string): string =>
  `${alias}.nspname <> 'information_schema' AND ${alias}.nspname !~ '^pg_'`;

/** Reads identifiers only. Works the same for a role without rights to the tables. */
export async function readSurroundings(client: pg.Client, schema: string): Promise<Surroundings> {
  const literal = new Set(
    (
      await client.query<{ t: string }>(
        "SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND strpos(c.relname, '.') > 0",
        [schema],
      )
    ).rows.map((r) => r.t),
  );
  const key = (s: string, t: string): Key =>
    s === schema ? t : farKey(s, t, (k) => literal.has(k));
  const rows = async <T>(text: string): Promise<T[]> =>
    (await client.query<{ j: string | T }>(text)).rows.map((r) =>
      typeof r.j === 'string' ? (JSON.parse(r.j) as T) : r.j,
    );
  const relations = await rows<{
    s: string;
    t: string;
    rls: boolean;
    r: boolean;
    p: boolean;
    c: { name: string; type: string; full: boolean }[] | null;
    h: { s: string; t: string }[] | null;
    o: string | null;
    x: boolean;
  }>(
    `SELECT json_build_object('s', n.nspname, 't', c.relname, 'rls', row_security_active(c.oid),
              'p', ${isPart('c')}, 'x', ${OF_EXTENSION},
              'o', CASE WHEN c.relkind = 'p' OR c.relispartition THEN (SELECT x.relname FROM pg_class x WHERE x.oid = ${readThrough('c')}) END, 'r', has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(c.oid, 'SELECT'),
              'h', (WITH RECURSIVE down AS (
                      SELECT i.inhrelid AS id FROM pg_inherits i WHERE i.inhparent = c.oid
                      UNION SELECT i.inhrelid FROM pg_inherits i JOIN down ON i.inhparent = down.id)
                    SELECT json_agg(json_build_object('s', hn.nspname, 't', h.relname))
                      FROM down JOIN pg_class h ON h.oid = down.id JOIN pg_namespace hn ON hn.oid = h.relnamespace
                     WHERE NOT h.relispartition),
              'c', (SELECT json_agg(json_build_object('name', a.attname, 'type', y.typname, 'full', a.attnotnull) ORDER BY a.attnum)
                      FROM pg_attribute a JOIN pg_type y ON y.oid = a.atttypid
                     WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)) AS j
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND NOT ${isDivided('c.oid')} AND ${USER_SCHEMA('n')}`,
  );
  const foreignKeys = await rows<{
    s: string;
    t: string;
    c: string[];
    rs: string;
    rt: string;
    rc: string[];
    d: string;
    u: string;
  }>(
    // A partition repeats the keys of its table (conparentid); once is enough.
    `SELECT json_build_object('s', n.nspname, 't', c.relname, 'rs', rn.nspname, 'rt', rc.relname,
              'd', k.confdeltype, 'u', k.confupdtype,
              'c', (SELECT json_agg(a.attname ORDER BY x.ord)
                      FROM unnest(k.conkey) WITH ORDINALITY x(num, ord)
                      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.num
                     WHERE ${WHOLE('k', 'k.conkey', 'x.ord')}),
              'rc', (SELECT json_agg(a.attname ORDER BY x.ord)
                       FROM unnest(k.confkey) WITH ORDINALITY x(num, ord)
                       JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = x.num
                      WHERE ${WHOLE('k', 'k.confkey', 'x.ord')})) AS j
       FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_class rc ON rc.oid = k.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE k.contype = 'f' AND k.conparentid = 0
      ORDER BY n.nspname, c.relname, k.conname`,
  );
  const triggers = await rows<{
    s: string;
    t: string;
    n: string;
    d: boolean;
    u: boolean;
    w: boolean;
    f: string;
    b: string | null;
  }>(
    // tgtype: 8 = DELETE, 16 = UPDATE. Disabled and replica-only triggers do not fire here.
    // The copies on the partitions of a trigger of the whole table have a parent (tgparentid).
    `SELECT json_build_object('s', n.nspname, 't', ${ROOT}, 'n', g.tgname,
              'd', (g.tgtype & 8) <> 0, 'u', (g.tgtype & 16) <> 0,
              'w', p.prosrc ~* '\\m(pg_notify|notify)\\M' OR p.proname = 'triggered_change_notification',
              'f', md5(pg_get_triggerdef(g.oid) || p.prosrc), 'b', p.prosrc) AS j
       FROM pg_trigger g JOIN pg_proc p ON p.oid = g.tgfoid JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE NOT g.tgisinternal AND g.tgenabled IN ('O', 'A') AND (coalesce(to_jsonb(g) ->> 'tgparentid', '0') = '0' OR (c.relispartition AND NOT ${isPart('c')}))
     UNION ALL
     SELECT json_build_object('s', n.nspname, 't', ${ROOT}, 'n', r.rulename,
              'd', r.ev_type = '4', 'u', r.ev_type = '2', 'w', pg_get_ruledef(r.oid) ~* '\\m(pg_notify|notify)\\M', 'f', md5(pg_get_ruledef(r.oid)), 'b', pg_get_ruledef(r.oid)) AS j
       FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND r.ev_enabled IN ('O', 'A')`,
  );
  const materialized = await rows<{ s: string; v: string; ts: string; t: string }>(
    `WITH RECURSIVE uses AS (
       SELECT DISTINCT r.ev_class AS view, d.refobjid AS used
         FROM pg_rewrite r JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid
        WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid <> r.ev_class
     ), deep AS (
       SELECT u.view, u.used FROM uses u JOIN pg_class c ON c.oid = u.view WHERE c.relkind = 'm'
       UNION
       SELECT d.view, u.used FROM deep d JOIN uses u ON u.view = d.used
     )
     SELECT json_build_object('s', n.nspname, 'v', c.relname, 'ts', tn.nspname, 't', t.relname) AS j
       FROM deep JOIN pg_class c ON c.oid = deep.view JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_class t ON t.oid = deep.used JOIN pg_namespace tn ON tn.oid = t.relnamespace
      WHERE t.relkind IN ('r', 'p')`,
  );
  const stored = await rows<{
    s: string;
    t: string;
    k: string;
    r: boolean;
    p: boolean;
    x: boolean;
    o: string | null;
    w: string | null;
    c: { name: string; type: string }[] | null;
  }>(
    `SELECT json_build_object('s', n.nspname, 't', c.relname, 'k', c.relkind, 'p', c.relispopulated,
              'w', (SELECT w.fdwname FROM pg_foreign_table f JOIN pg_foreign_server v ON v.oid = f.ftserver JOIN pg_foreign_data_wrapper w ON w.oid = v.srvfdw WHERE f.ftrelid = c.oid), 'x', ${OF_EXTENSION},
              'o', (SELECT v.srvname || '#' || left(md5(json_build_array(v.srvname, ${placeOf('v.srvoptions')}, ${placeOf('f.ftoptions')})::text), 16) FROM pg_foreign_table f JOIN pg_foreign_server v ON v.oid = f.ftserver WHERE f.ftrelid = c.oid),
              'r', has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(c.oid, 'SELECT'),
              'c', (SELECT json_agg(json_build_object('name', a.attname, 'type', y.typname) ORDER BY a.attnum)
                      FROM pg_attribute a JOIN pg_type y ON y.oid = a.atttypid
                     WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)) AS j
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE (c.relkind IN ('m', 'f') OR (c.relkind IN ('r', 'p') AND ${isDivided('c.oid')})) AND ${USER_SCHEMA('n')}`,
  );
  const known = new Set(relations.map((r) => key(r.s, r.t)));
  /** `UPDATE public.bookings SET …` in the text of a trigger. A name without a schema is looked for beside it. */
  const writesTo = (text: string, schema: string): Key[] => [
    ...new Set(
      [
        ...text.matchAll(
          /\b(?:update(?:\s+only)?|insert\s+into|delete\s+from|merge\s+into)\s+(?:("[^"]+"|[\w$]+)\s*\.\s*)?("[^"]+"|[\w$]+)/gi,
        ),
      ].map(([, s, name = '']) => {
        const plain = (x: string): string => (x.startsWith('"') ? x.slice(1, -1) : x.toLowerCase());
        return key(s === undefined ? schema : plain(s), plain(name));
      }),
    ),
  ];
  return {
    stored: new Map([
      [
        LOOSE,
        {
          schema: 'pg_catalog',
          name: 'pg_largeobject',
          kind: 'objects',
          readable: false,
          populated: true,
          extension: false,
          fields: LOOSE_FIELDS,
        },
      ],
      ...stored.map((m): [Key, Stored] => [
        key(m.s, m.t),
        {
          schema: m.s,
          name: m.t,
          // The rows of an inheriting table show up in the one above, so that one is as closed as they are.
          kind:
            m.k === 'm'
              ? 'materialized view'
              : m.k === 'p'
                ? 'parts'
                : m.k === 'r'
                  ? 'heir abroad'
                  : 'foreign table',
          readable: m.r,
          populated: m.p,
          extension: m.x,
          fields: m.c ?? [],
          ...(m.o !== null ? { source: m.o } : {}),
          ...(m.w === 'file_fdw' ? { file: true as const } : {}),
        },
      ]),
    ]),
    relations: new Map(
      relations.map((r) => [
        key(r.s, r.t),
        {
          schema: r.s,
          name: r.t,
          rowSecurity: r.rls,
          readable: r.r,
          partition: r.p,
          ...(r.o !== null ? { root: key(r.s, r.o) } : {}),
          columns: (r.c ?? []).map((c) => c.name),
          fields: (r.c ?? []).map(({ name, type }) => ({ name, type })),
          required: (r.c ?? []).filter((c) => c.full).map((c) => c.name),
          heirs: (r.h ?? []).map((h) => key(h.s, h.t)),
          extension: r.x,
        },
      ]),
    ),
    foreignKeys: foreignKeys.map((f) => ({
      child: key(f.s, f.t),
      columns: f.c,
      parent: key(f.rs, f.rt),
      refColumns: f.rc,
      onDelete: f.d,
      onUpdate: f.u,
    })),
    triggers: triggers.map((t) => ({
      table: key(t.s, t.t),
      name: t.n,
      onDelete: t.d,
      onUpdate: t.u,
      notifies: t.w,
      writes: writesTo(t.b ?? '', t.s).filter((k) => known.has(k)),
      definition: t.f,
    })),
    materialized: materialized.map((m) => ({ view: key(m.s, m.v), table: key(m.ts, m.t) })),
  };
}

/**
 * Tables this role may not read that have a foreign key to a table of the plan's schema, by that table.
 * The catalog shows such a key to every role, the rows behind it to nobody here: which rows the table
 * needs cannot be known, so every row it may point at has to stay.
 */
export function unreadKeys(around: Surroundings, catalog: Catalog): Map<Key, string[]> {
  const out = new Map<Key, string[]>();
  for (const fk of around.foreignKeys) {
    const child = around.relations.get(fk.child) ?? around.stored.get(fk.child);
    const parent = around.relations.get(fk.parent);
    if (child === undefined || child.readable || fk.child === fk.parent) continue;
    if (parent?.schema !== catalog.schema || !catalog.tables.has(fk.parent)) continue;
    // Rights to single columns: the key itself can be read, and the plan follows it as any other.
    const seen = child.schema === catalog.schema ? catalog.tables.get(fk.child) : undefined;
    if (seen !== undefined && fk.columns.every((c) => seen.columns.some((x) => x.name === c)))
      continue;
    out.set(fk.parent, [...new Set([...(out.get(fk.parent) ?? []), fk.child])].sort());
  }
  return out;
}

/** Rows the database changes by itself although the plan does not name the step. */
export type OwnEffects = ReadonlyMap<Key, number | null>;

export interface ScopePlan {
  refusals: ScopeFinding[];
  sideEffects: ScopeFinding[];
  /** Updates made by foreign keys, by table. `null`: cannot be counted here. */
  effects: OwnEffects;
}

interface PlanView {
  catalog: Catalog;
  config: ConnectorConfig;
  mode: DeleteMode;
  /** Scopes of the plan, which stop at retained tables. */
  scopes: ReadonlyMap<string, Scope>;
  ids: RowIds;
  /** Rows the plan deletes or anonymizes, by table. Retained tables are missing. */
  going: ReadonlyMap<string, readonly RowId[]>;
  steps: readonly { table: string; action: StepAction; columns: readonly string[] }[];
  /** Tables the plan already lists as not covered. */
  uncovered: ReadonlySet<string>;
}

interface Edge {
  fk: ForeignKey;
}

/**
 * Compare the plan with what the database does on its own. Must run before the first change: the
 * rows of the person are found through the person.
 */
export async function analyseScope(
  client: pg.Client,
  view: PlanView,
  around: Surroundings,
): Promise<ScopePlan> {
  const { catalog, config, mode, scopes, ids, going, steps } = view;
  const excluded = (t: Key): boolean => config.tables[t]?.exclude === true;
  const planned = (t: Key): boolean => scopes.has(t);
  const erased = new Set<Key>(mode === 'delete' ? going.keys() : []);
  /** Somebody decided whose the rows are: the other links of this table say nothing. */
  const decided = (t: Key): boolean => config.tables[t]?.owner !== undefined;

  /** Rows behind these keys, or null when this role cannot count them reliably. */
  const countRows = async (child: Key, edges: readonly Edge[]): Promise<number | null> => {
    const rel = around.relations.get(child);
    if (!rel?.readable || rel.rowSecurity) return null;
    const params: unknown[] = [];
    const where = edges.map(({ fk }) => {
      const p = around.relations.get(fk.parent);
      return `${qTuple(fk.columns)} IN (SELECT ${qList(fk.refColumns)} FROM ${qt(p?.schema ?? '', p?.name ?? '')} WHERE ${ids.among(fk.parent, going.get(fk.parent) ?? [], params)})`;
    });
    // A row the plan deletes anyway is gone before the key could do anything.
    const own = erased.has(child) ? ids.among(child, going.get(child) ?? [], params) : undefined;
    const r = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${qt(rel.schema, rel.name)} WHERE (${where.join(' OR ')})${own === undefined ? '' : ` AND NOT coalesce((${own}), false)`}`,
      params,
    );
    return Number(r.rows[0]?.n ?? 0);
  };
  /** Keys into tables of the plan, grouped by the table that holds them. */
  const edgesInto = (wanted: (fk: ForeignKey) => boolean): Map<Key, Edge[]> => {
    const out = new Map<Key, Edge[]>();
    for (const fk of around.foreignKeys) {
      if (!going.has(fk.parent) || !wanted(fk)) continue;
      out.set(fk.child, [...(out.get(fk.child) ?? []), { fk }]);
    }
    return out;
  };
  /** The plan knows this key and cuts every link through it before it deletes the parent. */
  const cutFirst = (fk: ForeignKey): boolean =>
    !excluded(fk.child) &&
    catalog.foreignKeys.some(
      (k) =>
        k.table === fk.child && k.refTable === fk.parent && k.columns.join() === fk.columns.join(),
    );

  const refusals: ScopeFinding[] = [];
  const sideEffects: ScopeFinding[] = [];
  const effects = new Map<Key, number | null>();
  /** Every key changes a row once, so a row with two of them counts twice. */
  const expect = async (table: Key, edges: readonly Edge[]): Promise<void> => {
    for (const edge of edges) {
      const rows = await countRows(table, [edge]);
      const old = effects.get(table);
      effects.set(table, rows === null || old === null ? null : (old ?? 0) + rows);
    }
  };

  // 1. ON DELETE CASCADE into tables nobody planned, then whatever hangs below those.
  const victims = new Set<Key>();
  const cascades = edgesInto((fk) => fk.onDelete === 'c' && erased.has(fk.parent) && !cutFirst(fk));
  const refuse = (table: Key, rows: number | null): void => {
    victims.add(table);
    refusals.push({
      table,
      cause: excluded(table) ? 'cascade_into_excluded' : 'cascade_outside_plan',
      rows,
      // Said with the refusal: nobody could count or look at what the database would delete there.
      ...(around.relations.get(table)?.readable === false ? { unread: [table] } : {}),
    });
  };
  for (const [table, edges] of cascades) {
    const rows = await countRows(table, edges);
    if (rows !== 0) refuse(table, rows);
  }
  for (const victim of victims)
    for (const fk of around.foreignKeys)
      if (
        fk.onDelete === 'c' &&
        fk.parent === victim &&
        !victims.has(fk.child) &&
        !erased.has(fk.child)
      )
        refuse(fk.child, null);

  // Rows of another schema that need a row of the plan: the database would refuse in the middle.
  const filled = (fk: ForeignKey): boolean => {
    const rel = around.relations.get(fk.child);
    return (
      fk.onDelete === 'a' ||
      fk.onDelete === 'r' ||
      rel?.required.some((c) => fk.columns.includes(c)) === true
    );
  };
  const needing = edgesInto(
    (fk) =>
      fk.onDelete !== 'c' &&
      erased.has(fk.parent) &&
      around.relations.get(fk.child)?.schema !== catalog.schema &&
      filled(fk),
  );
  for (const [table, edges] of needing) {
    const rows = await countRows(table, edges);
    if (rows !== null && rows > 0) refusals.push({ table, cause: 'needed_outside', rows });
  }

  // 2. Links the database clears, and linked tables that stay as they are.
  const cleared = edgesInto(
    (fk) => (fk.onDelete === 'n' || fk.onDelete === 'd') && erased.has(fk.parent) && !cutFirst(fk),
  );
  for (const [table, edges] of cleared) {
    await expect(table, edges);
    const rows = await countRows(table, edges);
    if (rows !== 0 && !victims.has(table)) sideEffects.push({ table, cause: 'link_cleared', rows });
  }
  const linked = edgesInto(
    (fk) =>
      !erased.has(fk.parent) && !planned(fk.child) && !cleared.has(fk.child) && !decided(fk.child),
  );
  for (const [table, edges] of linked) {
    if (view.uncovered.has(table) || victims.has(table)) continue;
    const rows = await countRows(table, edges);
    if (rows !== 0) sideEffects.push({ table, cause: 'linked_outside', rows });
  }
  if (mode === 'anonymize') {
    // ON UPDATE CASCADE repeats the new value of the parent there, and again one table further.
    const rewritten = (fk: ForeignKey): boolean =>
      fk.onUpdate !== 'a' &&
      fk.onUpdate !== 'r' &&
      steps.some((s) => s.table === fk.parent && s.columns.some((c) => fk.refColumns.includes(c)));
    for (const [table, edges] of edgesInto(rewritten)) {
      await expect(table, edges);
      for (const { fk } of edges)
        for (const next of around.foreignKeys)
          if (next.parent === table && next.refColumns.some((c) => fk.columns.includes(c)))
            effects.set(next.child, null);
    }
  }

  // 3. Triggers and rules of every table that changes.
  const updated = new Set([
    ...steps.filter((s) => s.action !== 'delete').map((s) => s.table),
    ...effects.keys(),
  ]);
  const said = new Set<string>();
  for (const t of around.triggers)
    if (
      ((t.onDelete && erased.has(t.table)) || (t.onUpdate && updated.has(t.table))) &&
      // One name on several partitions is one trigger to look at.
      said.size < said.add(`${t.table} ${t.name}`).size
    )
      sideEffects.push({
        table: t.table,
        cause: 'trigger',
        trigger: t.name,
        ...(t.notifies ? { notifies: true as const } : {}),
        ...(t.writes?.length ? { writes: t.writes } : {}),
        rows: null,
      });

  // 4. Copies and places this role cannot look into.
  const changing = new Set([...erased, ...updated, ...(mode === 'anonymize' ? scopes.keys() : [])]);
  const views = new Set(
    around.materialized.filter((m) => changing.has(m.table)).map((m) => m.view),
  );
  for (const table of views) sideEffects.push({ table, cause: 'materialized_view', rows: null });
  for (const [table, rel] of around.relations) {
    if (planned(table) && rel.rowSecurity)
      sideEffects.push({ table, cause: 'row_security', rows: null });
    if (rel.schema !== catalog.schema || rel.partition || refusals.some((f) => f.table === table))
      continue;
    const seen = catalog.tables.get(rel.name);
    const hidden = seen ? rel.columns.filter((c) => !seen.columns.some((x) => x.name === c)) : [];
    if (!seen || hidden.length > 0)
      sideEffects.push({
        table,
        cause: 'no_rights',
        rows: null,
        ...(hidden.length > 0 ? { columns: hidden } : {}),
      });
  }
  return { refusals, sideEffects, effects };
}

export const recordChanged = (found: readonly ScopeFinding[]): EngineStop =>
  new EngineStop(
    'unplanned_change',
    `${found
      .map((f) => {
        const where = `${f.table} (${(f.columns ?? []).join(', ')})`;
        const trigger = f.trigger === undefined ? 'a trigger' : `the trigger ${f.trigger}`;
        return f.holds === true
          ? `An accepted column still holds a value of this person: ${where}`
          : f.by === 'other'
            ? `Somebody else changed a row that stays at the same time: ${where}. Run it again`
            : `Something else than the planned columns changed in rows that stay: ${where}, probably through ${trigger}${f.by === 'either' ? ', or somebody changed the row at the same time' : ''}`;
      })
      .join('. ')}. ${UNDONE}`,
    found,
  );

/**
 * Dates decide about retention rules and approvals. A clock that is years ahead would end all of them.
 */
export async function assertSameDay(client: pg.Client): Promise<void> {
  const r = await client.query<{ t: string }>(
    'SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text AS t',
  );
  if (Math.abs(Number(r.rows[0]?.t ?? 0) - Date.now()) > 2 * 86_400_000)
    throw new EngineStop(
      'clock_differs',
      'The clock of this computer and the clock of the database are more than two days apart. Nothing was changed. Set the right time first: dates decide what may be deleted.',
    );
}

const notCounted = (): EngineStop =>
  new EngineStop(
    'changes_not_counted',
    'The server does not count changed rows (track_counts), so a change outside the plan would go ' +
      'unnoticed. Nothing was changed. Switch track_counts on for this role.',
  );

/** Asked before the first change. Only a superuser can switch the counters off. */
export async function assertChangesCounted(client: pg.Client): Promise<void> {
  const r = await client.query<{ v: string }>("SELECT current_setting('track_counts') AS v");
  if (r.rows[0]?.v !== 'on') throw notCounted();
}

interface Counter {
  id: string;
  ins: number;
  upd: number;
  del: number;
}
export type Counters = ReadonlyMap<string, Counter>;

/**
 * Rows changed so far, per table, as the server counts them. The numbers also hold earlier
 * transactions of the same session, so only a difference means something.
 */
export async function readCounters(client: pg.Client): Promise<Counters> {
  const r = await client.query<Record<'id' | 'ins' | 'upd' | 'del', string>>(
    `SELECT relid::text AS id, n_tup_ins::text AS ins, n_tup_upd::text AS upd, n_tup_del::text AS del
       FROM pg_stat_xact_all_tables
      WHERE n_tup_ins + n_tup_upd + n_tup_del > 0
        AND schemaname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')`,
  );
  return new Map(
    r.rows.map((x) => [
      x.id,
      { id: x.id, ins: Number(x.ins), upd: Number(x.upd), del: Number(x.del) },
    ]),
  );
}

/** What the statements of the plan did to one table, and which rows that may have been. */
export interface Done {
  deleted: number;
  updated: number;
  /** Ids of all rows the plan touches here, and how to read an id. */
  rows: ReadonlySet<string>;
  /** Missing: the table has no primary key, so a changed row cannot be recognised. */
  id?: string;
}

/**
 * The last look before COMMIT: the rows that are really gone or changed, in every table of the
 * database, must be exactly those of the plan. Deferred triggers run now, so that their changes
 * count too. Anything else ends in a rollback.
 *
 * The server counts every row a statement, a cascade or a trigger deletes or changes. The plan
 * deletes its own rows and reads back that they are gone; with equal numbers nobody else's are.
 * More updates than planned are fine only when all rows changed and still there are of the plan.
 *
 * TRUNCATE, DDL and large objects are no rows of a table, but the server counts what they change in
 * its own tables: see `otherChanges`. What leaves this database (another server, files, NOTIFY,
 * backups, replicas) is not seen here; functions that do that are refused before the start.
 *
 * `accepts` tells whether a person accepted writes of a trigger into exactly this table.
 */
export async function assertOnlyPlanned(
  client: pg.Client,
  before: Counters,
  plan: {
    schema: string;
    done: ReadonlyMap<Key, Done>;
    effects: OwnEffects;
    relations: Surroundings['relations'];
  },
  accepts: (table: Key) => boolean,
  system: { before: SystemChanges; onlyHers: (changes: LargeChanges) => Promise<boolean> },
): Promise<ScopeFinding[]> {
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  const other = await otherChanges(client, system.before, system.onlyHers);
  if (other.length > 0)
    throw new EngineStop(
      'unplanned_change',
      `The deletion also changed something else than rows, probably through a trigger (TRUNCATE, DDL or large objects): ${other.join(', ')}. ${UNDONE}`,
      other.map((table) => ({ table, cause: 'unplanned_change', rows: null })),
    );
  const changed = [...(await readCounters(client)).values()].flatMap((now) => {
    const old = before.get(now.id);
    const d = {
      id: now.id,
      ins: now.ins - (old?.ins ?? 0),
      upd: now.upd - (old?.upd ?? 0),
      del: now.del - (old?.del ?? 0),
    };
    return d.ins + d.upd + d.del > 0 ? [d] : [];
  });
  if (changed.length === 0) {
    // Our own changes are the control: if they are not counted, nothing else is either.
    if ([...plan.done.values()].every((d) => d.deleted + d.updated === 0)) return [];
    throw notCounted();
  }
  // A row of a partition belongs to the table that the plan names.
  const names = await client.query<{ id: string; s: string; t: string }>(
    `WITH RECURSIVE up AS (
       SELECT x AS id, x AS rel, 0 AS depth FROM unnest($1::oid[]) x
       UNION
       SELECT up.id, i.inhparent, up.depth + 1 FROM up JOIN pg_inherits i ON i.inhrelid = up.rel
     )
     SELECT up.id::text AS id, n.nspname AS s, c.relname AS t
       FROM up JOIN pg_class c ON c.oid = up.rel JOIN pg_namespace n ON n.oid = c.relnamespace
      ORDER BY up.id, up.depth`,
    [`{${changed.map((c) => c.id).join(',')}}`],
  );
  const found = new Map<Key, { ins: number; upd: number; del: number; names: string[] }>();
  for (const c of changed) {
    const keys = names.rows
      .filter((n) => n.id === c.id)
      .map((n) =>
        n.s === plan.schema
          ? n.t
          : farKey(n.s, n.t, (k) => plan.relations.get(k)?.schema === plan.schema),
      );
    // created inside this transaction and already gone: no name
    const table = keys.find((k) => plan.done.has(k) || plan.effects.has(k)) ?? keys[0] ?? '?';
    const sum = found.get(table) ?? { ins: 0, upd: 0, del: 0, names: [] };
    found.set(table, {
      ins: sum.ins + c.ins,
      upd: sum.upd + c.upd,
      del: sum.del + c.del,
      names: [...new Set([...sum.names, ...keys])],
    });
  }
  const unplanned: (ScopeFinding & { seen: string })[] = [];
  const accepted: ScopeFinding[] = [];
  for (const [table, now] of found) {
    const done = plan.done.get(table);
    const effect = plan.effects.get(table);
    // Cutting the link a table is divided by moves the row: the server counts a row gone and a row added
    // instead of one changed. The numbers have to fit exactly, and `staying.ts` compares the content.
    const rel = plan.relations.get(table);
    const missing = rel?.root === table ? (done?.updated ?? 0) + (effect ?? 0) - now.upd : 0;
    const moved = missing > 0 && now.ins === missing ? missing : 0;
    const gone = Math.max(0, now.del - moved - (done?.deleted ?? 0));
    const added = now.ins - moved;
    // Links this role cannot count: the finding about them keeps the request open.
    let more = effect === null ? 0 : now.upd - (done?.updated ?? 0) - (effect ?? 0);
    if (more > 0 && done?.id !== undefined)
      more = Math.min(
        more,
        await strangersChanged(client, qt(plan.schema, table), done.id, done.rows),
      );
    const extra = gone + Math.max(0, more) + added;
    if (extra === 0) continue;
    if (gone === 0 && now.names.some(accepts))
      accepted.push({ table, cause: 'trigger_table', rows: extra });
    else
      unplanned.push({
        table,
        cause: 'unplanned_change',
        rows: extra,
        ...(gone > 0 ? { noAccept: true as const } : {}),
        seen: `${table} (deleted ${now.del}, planned ${done?.deleted ?? 0}; changed ${now.upd}, planned ${(done?.updated ?? 0) + (effect ?? 0)}; added ${now.ins})`,
      });
  }
  if (unplanned.length > 0) {
    throw new EngineStop(
      'unplanned_change',
      `The deletion also changed rows outside the plan, probably through a trigger: ${unplanned.map((u) => u.seen).join(', ')}. ` +
        UNDONE,
      unplanned.map(({ table, cause, rows, noAccept }) => ({
        table,
        cause,
        rows,
        ...(noAccept ? { noAccept } : {}),
      })),
    );
  }
  return accepted;
}

/** Rows changed by this transaction that are still there and that the plan does not touch. */
async function strangersChanged(
  client: pg.Client,
  from: string,
  id: string,
  known: ReadonlySet<string>,
): Promise<number> {
  // Not older than this transaction: its own changes, also those of sub-transactions. A row that
  // somebody else committed meanwhile counts too, which errs on the side of a rollback.
  const r = await client.query<{ k: string }>(
    `SELECT ${id} AS k FROM ${from} WHERE age(xmin) <= 0`,
  );
  return r.rows.filter((x) => !known.has(x.k)).length;
}

/** How a person accepts that a trigger writes into one table: the exact name, no pattern. */
export const TRIGGER_TABLE_PREFIX = 'trigger-table:';

/** The acceptance lives in `retentionApprovals`, so it has a reason, a role and dates. */
export function acceptedTriggerTables(config: ConnectorConfig, today: string): ReadonlySet<Key> {
  return new Set(
    config.retentionApprovals
      .filter(
        (a) =>
          a.connector === 'postgres' &&
          a.resource.startsWith(TRIGGER_TABLE_PREFIX) &&
          a.approvedOn <= today &&
          (a.reviewBy === undefined || a.reviewBy >= today),
      )
      .flatMap((a) => {
        const name = a.resource.slice(TRIGGER_TABLE_PREFIX.length);
        // A table of the own schema goes without it in a plan, and may be written with it in the config.
        const own = `${config.connection.schema}.`;
        return name.startsWith(own) ? [name, name.slice(own.length)] : [name];
      }),
  );
}

/** One row of the person, locked for everybody else until the transaction ends. */
export const subjectSql = (schema: string, table: string, key: string, lock: boolean): string =>
  `SELECT 1 FROM ${qt(schema, table)} WHERE ${q(key)} = $1 LIMIT 2${lock ? ' FOR UPDATE' : ''}`;
