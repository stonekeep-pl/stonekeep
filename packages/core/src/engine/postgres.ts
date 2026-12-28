import { resolve } from 'node:path';
import type pg from 'pg';
import { NOTHING_FOREIGN, letTriggersReachThem } from './parts.js';
import { dateInZone } from '../dsar/calendar.js';
import { summarizeBreach, type BreachImpact, type BreachTableImpact } from '../breach.js';
import { CommitUnknownError, StonekeepError } from '../errors.js';
import { normalizeName } from '../normalize.js';
import { loadOptional } from '../optional.js';
import { ANSWER_MARGIN_MS, commit, tolerateConnectionLoss } from './commit.js';

import { ROW_ALIAS, SUBJECT_ALIAS, subjectRowsSql } from './breach.js';
import { planCopy, type CopyPlan } from './copy.js';
import { acceptedColumns, watchRowsThatStay } from './staying.js';
import { hangingRows } from './hanging.js';
import { buildExportZip, sha256Hex, writeFileAtomic, type ExportTable } from './bundle.js';
import { applyConfig, introspect, type Catalog, type TableInfo } from './catalog.js';
import { emptyTable, type ConnectorConfig } from './config.js';
import { sqlOf, type Dialect } from './dialect.js';
import { hisByGuess } from './walls.js';
import { herKeys, holdsKey, keysFor } from './her-keys.js';
import { buildScopes, childrenFirst, pointsAt, type Scope, isOwner } from './graph.js';
import { personKeys } from './key-names.js';
import { withoutUnclearKeys } from './kinds.js';
import { andBelow, holdsPeople, listsToName, usedLists } from './others.js';
import { askOwnership, outgrownAnswers, askRetention } from './ownership.js';
import { passwordMark } from './password-key.js';
import {
  emptyStep,
  notHersIn,
  placeInto,
  placeSteps,
  rowsOfPlace,
  withAbove,
  withBelow,
  type HersHere,
  type PlaceCut,
} from './places.js';
import { herContacts, withOthersIn, type Contacts } from './foreign-contacts.js';
import {
  goingRows,
  holdsLink,
  planRows,
  type RowId,
  type RowIds,
  type RowPlan,
  type StayReason,
} from './row-plan.js';
import { buildStatements, type PlannedStep, type Statements } from './statements.js';
import { isMissing, schemaChanged, schemaMark, schemaText } from './schema-mark.js';
import { largeObjectsOf, onlyHersGone, type LargeObjects } from './large-objects.js';
import { objectColumns } from './object-places.js';
import type { LookedAt } from './account.js';
import { contactsOf } from './own-values.js';
import { Rehearsed, lookEverywhere, takeOver, type Looked, type ToLook } from './looking.js';
import { shortly } from './short-reads.js';
import { publications, replicationSlots } from './replication.js';
import { readSystemChanges, type LargeChanges } from './unseen.js';
import {
  acceptedFunctions,
  beforeReading,
  Permission,
  unseenCode,
  type Unseen,
} from './ways-out.js';
import type { OwnCode } from './own-code.js';
import { unsupported } from './unsupported.js';
import {
  isOwnNumber,
  idsElsewhere,
  keysWithoutLink,
  looseKeys,
  otherSchemas,
  rowsSharedByValue,
  currentStatements,
  settledUnrelated,
} from './unclear-rows.js';
import { planFacts, retentionFindings, retentionVerdict } from './plan-facts.js';
import {
  EngineStop,
  acceptedTriggerTables,
  analyseScope,
  unreadKeys,
  assertChangesCounted,
  assertOnlyPlanned,
  assertSameDay,
  copyChanged,
  decisionNeeded,
  planChanged,
  readCounters,
  readSurroundings,
  retentionForbids,
  recordChanged,
  scopeRefused,
  onePerson,
  rowsStayed,
  type Done,
  subjectNotFound,
  type Surroundings,
} from './scope.js';
import { isLink, resolvePiiColumns, stayingIn, type PiiColumn, type PiiContext } from './pii.js';
import { settlePlaceholders, type Choices } from './settle.js';
import {
  exportTypes,
  isDatabaseError,
  plainType,
  q,
  qList,
  qt,
  qTuple,
  rawTypes,
  sanitizeDbError,
} from './sql.js';
import type {
  Connector,
  Decision,
  DeleteMode,
  DeleteOptions,
  DeleteResult,
  ErasureCheck,
  DatabaseTarget,
  DiscoveryResult,
  EngineLogger,
  ExportOptions,
  ExportResult,
  OperationOptions,
  PlanFacts,
  RetentionVerdict,
  QuestionColumn,
  ScopeFinding,
  SkippedColumn,
  StayingColumn,
  StepReport,
  UncoveredTable,
  UntriedValue,
  Statement,
} from './types.js';
import { CONFIRMED_BY_RUN } from './types.js';

export type Types = typeof rawTypes | typeof exportTypes;

/** What a deletion would do, for the question whether it can run here at all. */
export interface Gate {
  catalog: Catalog;
  config: ConnectorConfig;
  around: Surroundings;
  mode: DeleteMode;
  /** Tables with rows of the plan. */
  changing: ReadonlySet<string>;
}

export interface PostgresConnectorOptions {
  config: ConnectorConfig;
  /** Connection URL. Read it from the environment; never log it. */
  url: string;
  pii: PiiContext;
  logger?: EngineLogger;
}

/**
 * Types that cannot hold personal text, as reported by `udt_name`. A linked table with nothing else
 * has nothing to anonymize. Every other type counts as possible text, arrays (`_text`) included.
 */
const NO_TEXT =
  /^(int2|int4|int8|numeric|money|float4|float8|bool|uuid|timestamp|timestamptz|time|timetz|interval)$/;

const EXPORT_FETCH = 1000;
const READ_ONLY = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';

/** What looks at the structure only and reads no row of any table. */
const CATALOG_ONLY: ReadonlySet<string> = new Set(['subject key', 'discover', 'unrelated tables']);

const countOf = async (
  client: pg.Client,
  query: { sql: string; params: unknown[] },
): Promise<number> =>
  Number((await client.query<{ n: string }>(query.sql, query.params)).rows[0]?.n ?? 0);

/** Columns of a table that can hold a sentence about somebody, without keys. */
const textColumns = (catalog: Catalog, table: string): string[] =>
  (catalog.tables.get(table)?.columns ?? [])
    .filter((c) => !NO_TEXT.test(c.udtName) && !isLink(catalog, table, c.name))
    .map((c) => c.name);

const notSearched = (t: LookedAt): LookedAt => ({
  ...t,
  columns: t.columns.map((c) => (c.state === 'searched' ? { ...c, state: 'open' as const } : c)),
});

/** What the config puts aside for good, by the name of the table. */
const putAsideOf = (config: ConnectorConfig): NonNullable<DeleteResult['putAside']> =>
  Object.entries(config.tables)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([table, t]) => [
      ...(t.owner?.length === 0 ? [{ table, by: 'owner' as const }] : []),
      ...t.notPerson.map((n) => ({
        table,
        by: 'notPerson' as const,
        column: n.column,
        reason: n.reason,
      })),
    ]);

/** Rules for what says who somebody is. */
const WHO = /(?:^|-)(?:person-name|government-id|person-number)$/;
/**
 * Records that a rule keeps, still linked to the person after this anonymization, and her name about to go.
 * Whoever has written one of these columns under `keep` or `anonymize` has thought about it.
 */
function recordPerson(
  catalog: Catalog,
  config: ConnectorConfig,
  rows: RowPlan,
  steps: readonly PlannedStep[],
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
): Decision[] {
  const { table: person } = config.subject;
  const step = steps.find((s) => s.table === person && s.action === 'anonymize');
  if (step === undefined || step.rows.length === 0) return [];
  const who = (pii.get(person) ?? []).filter((p) => WHO.test(p.rule)).map((p) => p.column);
  const columns = step.columns.filter((c) => who.includes(c));
  const settings = config.tables[person];
  if (columns.length === 0 || settings?.keep.some((k) => who.includes(k.column)) === true)
    return [];
  if (settings?.anonymize.some((c) => who.includes(c)) === true) return [];
  const cut = new Set(rows.cuts.map((c) => c.fk));
  const leads = (table: string, seen: readonly string[]): boolean =>
    catalog.foreignKeys.some(
      (fk) =>
        fk.table === table &&
        !cut.has(fk) &&
        isOwner(catalog, config, fk) &&
        (fk.refTable === person ||
          (!seen.includes(fk.refTable) &&
            (rows.own.get(fk.refTable)?.size ?? 0) > 0 &&
            leads(fk.refTable, [...seen, table]))),
    );
  const records = [...rows.own]
    .filter(([t, list]) => t !== person && list.size > 0 && config.tables[t]?.retain !== undefined)
    .map(([t]) => t)
    .filter((t) => leads(t, []))
    .sort();
  return records.length === 0
    ? []
    : [{ kind: 'record_person', table: person, columns, records, rows: step.rows.length }];
}

interface Guarded {
  hers: HersHere[];
  /** What stays although somebody called it hers. */
  open: UncoveredTable[];
  known?: Contacts;
  shop: Contacts;
}
/**
 * One guard for every answer: a row that also holds the e-mail or the phone of somebody else is not deleted as
 * hers. Before an answer the place says how many such rows it has.
 */
async function guardOthers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  places: { hers: readonly HersHere[]; open: UncoveredTable[] },
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
  shop: Contacts,
): Promise<Guarded> {
  const asked = places.open.filter(
    (u) => rowsOfPlace.has(u) && !u.theirs && !u.people && !u.sharedKey && !u.kinds?.length,
  );
  if (asked.length + places.hers.length === 0) return { hers: [], open: [], shop };
  const known = await herContacts(client, catalog, config, ids, own, subject);
  const look = (table: string, rows: readonly RowId[]): Promise<Set<RowId>> =>
    withOthersIn(client, catalog, config, ids, table, rows, subject, known, shop);
  for (const u of asked) {
    const n = (await look(u.table, rowsOfPlace.get(u) ?? [])).size;
    if (n > 0) u.withOthers = n;
  }
  const said = new Map<string, Set<RowId>>();
  for (const { table, rows } of places.hers)
    said.set(table, new Set([...(said.get(table) ?? []), ...rows]));
  const out: Guarded = { hers: [], open: [], known, shop };
  for (const [table, rows] of said) {
    const stay = await look(table, [...rows]);
    const go = [...rows].filter((r) => !stay.has(r));
    if (go.length > 0) out.hers.push({ table, rows: go });
    if (stay.size > 0)
      out.open.push({
        table,
        reason: 'not_searched',
        why: 'others_too',
        rows: stay.size,
        of: rows.size,
      });
  }
  return out;
}
/** The same for the rows that would go with them, and then for the rows those need. */
async function guardBelow(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  mine: { go: HersHere[]; cuts: PlaceCut[] },
  guarded: Guarded,
  /** Rows a person called not hers: they stay, and with them what they hang below. */
  notHers: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
): Promise<void> {
  const direct = new Map(guarded.hers.map((h) => [h.table, new Set(h.rows)]));
  const start = new Map<string, Set<RowId>>();
  for (const { table, rows } of mine.go) {
    const lower = rows.filter((r) => direct.get(table)?.has(r) !== true);
    if (lower.length === 0 || guarded.known === undefined) continue;
    const stay = await withOthersIn(
      ...([client, catalog, config, ids, table, lower, subject] as const),
      ...([guarded.known, guarded.shop] as const),
    );
    if (stay.size > 0) start.set(table, stay);
  }
  const said = new Map<string, Set<RowId>>();
  for (const { table, rows } of mine.go) {
    const these = rows.filter((r) => notHers.get(table)?.has(r));
    if (these.length > 0) said.set(table, new Set(these));
  }
  if (start.size + said.size === 0) return;
  const all = new Map(mine.go.map((g) => [g.table, new Set(g.rows)]));
  const first = new Map(start);
  for (const [table, rows] of said)
    first.set(table, new Set([...(first.get(table) ?? []), ...rows]));
  const held = await withAbove(client, catalog, ids, first, all);
  const rest = mine.go.map(({ table, rows }) => ({
    table,
    rows: rows.filter((r) => held.get(table)?.has(r) !== true),
  }));
  mine.go.splice(0, mine.go.length, ...rest.filter((g) => g.rows.length > 0));
  mine.cuts.splice(
    0,
    mine.cuts.length,
    ...mine.cuts
      .map((c) => ({ ...c, rows: c.rows.filter((r) => held.get(c.table)?.has(r) !== true) }))
      .filter((c) => c.rows.length > 0),
  );
  for (const [table, rows] of held) {
    const with_ = start.get(table)?.size ?? 0;
    if (with_ > 0)
      guarded.open.push({
        table,
        reason: 'not_searched',
        why: 'others_too',
        rows: with_,
        of: all.get(table)?.size ?? with_,
      });
    // What a person called not hers is said among the judged places.
    const above = [...rows].filter(
      (r) => start.get(table)?.has(r) !== true && said.get(table)?.has(r) !== true,
    ).length;
    if (above > 0)
      guarded.open.push({
        table,
        reason: 'looks_linked',
        rows: above,
        heldBelow: true,
      });
  }
}

/** Every column of the place holds her key, which an anonymization leaves. Unsure is no. */
const foundByKey = (u: UncoveredTable, key: string): boolean =>
  (u.values?.length ?? 0) === 0 &&
  u.by?.from.some((c) => c !== key) !== true &&
  (u.columns ?? []).every(
    (c) => (u.match === key && u.links?.includes(c) !== false) || u.guess?.includes(c) === true,
  );

/**
 * Places found by a value that this anonymization clears, and nobody has said whose the rows are. Her key stays,
 * so what was found by the key alone can be found again.
 */
const lostPlaces = (
  open: readonly UncoveredTable[],
  steps: readonly { table: string; action: string; rows: readonly unknown[] }[],
  person: string,
  key: string,
): Decision[] =>
  steps.some((s) => s.table === person && s.action === 'anonymize' && s.rows.length > 0)
    ? open.flatMap((u): Decision[] =>
        (u.reason === 'looks_linked' || u.reason === 'not_linked') &&
        (u.rows ?? 0) > 0 &&
        // Held by rows of others, or with several kinds of things: the report names it, and no answer helps.
        !u.heldBelow &&
        !u.kinds?.length &&
        // Nobody can say whose it is, or it is the row of another person: no honest answer, so nothing waits for one.
        !u.sharedKey &&
        !u.people &&
        // Below a row of hers: her key leads there, before and after.
        u.nobody === undefined &&
        !foundByKey(u, key)
          ? [{ kind: 'place', table: u.table, columns: [...(u.columns ?? [])], rows: u.rows ?? 0 }]
          : [],
      )
    : [];

/** Rows that were changed or deleted, each once. A record that stays as it was is in its step and not in here. */
const changedRows = (
  steps: readonly Pick<PlannedStep, 'table' | 'sql' | 'rows' | 'written'>[],
): number => {
  const rows = new Map<string, Set<RowId>>();
  for (const s of steps)
    if (s.sql !== undefined)
      rows.set(s.table, new Set([...(rows.get(s.table) ?? []), ...(s.written ?? s.rows)]));
  return [...rows.values()].reduce((n, r) => n + r.size, 0);
};

type Loses = NonNullable<Extract<Decision, { kind: 'shared' }>['loses']>;
type Held = NonNullable<Extract<Decision, { kind: 'shared' }>['held']>;

/** The rows that hold hers, with the columns that make them his only by a guess about their name. */
function heldBy(catalog: Catalog, config: ConnectorConfig, rows: number, keys: string[]): Held {
  const by = [...new Set(keys)].sort();
  const guessed = by.flatMap((b) => {
    const t = b.slice(0, b.lastIndexOf('.'));
    return hisByGuess(catalog, config, t).map((c) => `${t}.${c}`);
  });
  return { rows, by, ...(guessed.length > 0 ? { guessed } : {}) };
}

/**
 * Rows of other tables that hang below the shared rows of each asked table and go only if those are
 * deleted. Counted as if every one of these questions were answered "delete", because answers work
 * together: the rows a question names are at most what its answer can take.
 */
async function belowShared(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  plan: { rows: RowPlan; replan: (other: ConnectorConfig) => Promise<RowPlan> },
  going: ReadonlyMap<string, readonly RowId[]>,
  asked: readonly string[],
  around: Surroundings,
): Promise<Map<string, { below: { table: string; rows: number }[]; loses: Loses; held?: Held }>> {
  const tables = { ...config.tables };
  for (const table of asked)
    tables[table] = {
      ...(config.tables[table] ?? emptyTable()),
      sharedRows: { action: 'delete', reason: 'what if' },
    };
  const then = await plan.replan({ ...config, tables });
  const out = new Map<
    string,
    { below: { table: string; rows: number }[]; loses: Loses; held?: Held }
  >();
  for (const table of asked) {
    const start = plan.rows.shared.get(table) ?? new Map<RowId, string>();
    const under = await andBelow(client, catalog, then.ids, then.own, new Map([[table, start]]));
    // Rows that stay whatever is answered: a row that stays needs them, and its link may not be empty.
    const needed = [...start.keys()].flatMap((r) => {
      const stays = then.stay.get(table)?.get(r);
      return stays?.reason === 'needed' ? [stays] : [];
    });
    // Rows of other people that point at what goes then: they stay and lose that link.
    const loses: Loses = [];
    for (const cut of then.cuts) {
      if (!under.has(cut.fk.refTable)) continue;
      const now = plan.rows.cuts.find(
        (c) => c.fk.table === cut.fk.table && c.fk.name === cut.fk.name,
      )?.rows;
      const rows = [...cut.rows].filter(
        (r) => now?.has(r) !== true && then.own.get(cut.fk.table)?.has(r) !== true,
      ).length;
      if (rows > 0)
        loses.push({
          table: cut.fk.table,
          columns: [...cut.values.keys()],
          rows,
          value: [...cut.values.values()].every((v) => v === null) ? 'empty' : 'placeholder',
        });
    }
    // And rows of another schema, where the plan cuts nothing: the database empties their key itself.
    for (const fk of around.foreignKeys) {
      const child = around.relations.get(fk.child);
      const parent = around.relations.get(fk.parent);
      if (fk.onDelete !== 'n' || !child?.readable || child.rowSecurity) continue;
      if (child.schema === catalog.schema || parent?.schema !== catalog.schema) continue;
      const before = new Set(going.get(fk.parent) ?? []);
      const gone = goingRows(then, fk.parent).filter(
        (r) => under.get(fk.parent)?.has(r) === true && !before.has(r),
      );
      if (gone.length === 0) continue;
      const params: unknown[] = [];
      const among = then.ids.among(fk.parent, gone, params);
      const counted = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${qt(child.schema, child.name)} WHERE ${qTuple(fk.columns)} IN (SELECT ${qList(fk.refColumns)} FROM ${qt(parent.schema, parent.name)} WHERE ${among})`,
        params,
      );
      const rows = Number(counted.rows[0]?.n ?? 0);
      if (rows > 0) loses.push({ table: fk.child, columns: [...fk.columns], rows, value: 'empty' });
    }
    out.set(table, {
      below: [...under]
        .flatMap(([name, list]) => {
          if (name === table) return [];
          const before = new Set(going.get(name) ?? []);
          const n = goingRows(then, name).filter((r) => list.has(r) && !before.has(r)).length;
          return n > 0 ? [{ table: name, rows: n }] : [];
        })
        .sort((a, b) => (a.table < b.table ? -1 : 1)),
      loses: loses.sort((a, b) => (a.table < b.table ? -1 : 1)),
      ...(needed.length > 0
        ? {
            held: heldBy(
              catalog,
              config,
              needed.length,
              needed.map((s) => s.by),
            ),
          }
        : {}),
    });
  }
  return out;
}

/** Places a copy cannot show although a key leads there: the role may not see all, or a child table. */
function hidden(
  around: Surroundings,
  catalog: Catalog,
  scopes: ReadonlyMap<string, Scope>,
): UncoveredTable[] {
  return [...around.relations].flatMap(([table, rel]): UncoveredTable[] => {
    if (rel.schema !== catalog.schema || rel.partition) return [];
    const seen = catalog.tables.get(rel.name);
    const columns = rel.columns.filter((c) => seen?.columns.some((x) => x.name === c) !== true);
    return columns.length > 0 || !seen || (scopes.has(table) && rel.rowSecurity)
      ? [
          {
            table,
            reason: 'not_readable',
            ...(seen && columns.length > 0 ? { columns } : {}),
            ...(rel.rowSecurity ? { rowsHidden: true as const } : {}),
          },
        ]
      : [];
  });
}

/** All columns of a place, for a decision that counts as long as they stay the same. */
const columnsOf = (around: Surroundings, table: string): string[] =>
  [
    ...(around.relations.get(table)?.columns ??
      around.stored.get(table)?.fields.map((f) => f.name) ??
      []),
  ].sort();

/** What people said about tables, and about columns nobody can search, in the order of their names. */
function statementsOf(config: ConnectorConfig): Statement[] {
  const said = (x: { reason: string; on?: string | undefined; by?: string | undefined }) => ({
    reason: x.reason,
    ...(x.on !== undefined ? { on: x.on } : {}),
    ...(x.by !== undefined ? { by: x.by } : {}),
  });
  return [
    ...Object.entries(config.unrelatedTables).map(([table, x]) => ({ table, ...said(x) })),
    ...Object.entries(config.tables).flatMap(([table, t]) =>
      t.notSearched.map((x) => ({ table, column: x.column, ...said(x) })),
    ),
  ].sort((a, b) => (a.table < b.table ? -1 : 1));
}
/** For a question about a table on another server: where it leads. */
const withSource = (u: UncoveredTable, around: Surroundings): UncoveredTable => {
  const far = u.why === 'foreign' ? around.stored.get(u.table) : undefined;
  return {
    ...u,
    ...(far?.source !== undefined ? { source: far.source } : {}),
    ...(far?.file === true ? { file: true } : {}),
  };
};

/** Why a table of `unrelatedTables` cannot be one: the key that leads to it from the person. */
function unrelatedButLinked(
  table: string,
  reachable: ReadonlyMap<string, Scope>,
  config: ConnectorConfig,
): string {
  const [fk] = reachable.get(table)?.via ?? [];
  const key = fk === undefined ? '' : `${table}.${fk.columns.join('+')} -> ${fk.refTable}`;
  return fk === undefined || fk.refTable === config.subject.table
    ? `unrelatedTables.${table}: klucz obcy ${key} łączy tę tabelę z osobą, więc nie można jej uznać za niezwiązaną. Usuń ten wpis albo zdecyduj o kluczu: tables.${table}.owner`
    : `unrelatedTables.${table}: tabela wisi kluczem obcym ${key} pod wierszami tej osoby, więc nie można jej uznać za niezwiązaną. Usuń ten wpis: jej wiersze wejdą do planu jak wiersze tabeli ${fk.refTable}`;
}

/**
 * The engine, and how it talks to PostgreSQL. `MysqlConnector` replaces the protected methods and
 * nothing else, so every decision about rows is made in one place.
 */
export class PostgresConnector implements Connector {
  protected config: ConnectorConfig;
  protected readonly url: string;
  protected readonly sql: Dialect = sqlOf({});
  /** The kind of server behind a report. Absent in the results of PostgreSQL, as it always was. */
  get server(): 'mysql' | 'mariadb' | 'sqlite' | undefined {
    return undefined;
  }
  private readonly pii: PiiContext;
  private readonly log: EngineLogger;

  constructor(options: PostgresConnectorOptions) {
    this.config = options.config;
    this.url = options.url;
    this.pii = options.pii;
    this.log = options.logger ?? (() => undefined);
  }

  /**
   * Tells servers apart by what they say about themselves and by where the driver really connected.
   * An address alone is not enough (tunnels), and neither is the identifier: a copy restored from a
   * snapshot keeps it. Undefined when the server refuses to answer.
   */
  protected serverMark(client: pg.Client): Promise<string | undefined> {
    return this.markOf(
      client,
      `(SELECT system_identifier FROM pg_control_system()),
       (SELECT oid FROM pg_database WHERE datname = current_database())`,
    );
  }

  /**
   * For a plan, which lives for days and not for ever: a server that hides its identifier is told by
   * the moment it was started. After a restart the plan has to be made again.
   */
  protected async planMark(client: pg.Client): Promise<string | undefined> {
    return (
      (await this.serverMark(client)) ??
      (await this.markOf(client, 'pg_postmaster_start_time(), current_database()'))
    );
  }

  private async markOf(client: pg.Client, identity: string): Promise<string | undefined> {
    const { table, key } = this.config.subject;
    const r = await client
      .query<{ mark: string }>(
        `SELECT concat_ws('|', ${identity},
                coalesce(inet_server_addr()::text, 'local'), current_setting('port')) AS mark`,
      )
      .catch(() => undefined);
    const mark = r?.rows[0]?.mark;
    return mark === undefined
      ? undefined
      : JSON.stringify([
          mark,
          client.host,
          client.port,
          client.database,
          this.config.connection.schema,
          table,
          key,
        ]);
  }

  /**
   * Ask the database whether an earlier transaction was committed and whether the subject is gone.
   * Read-only. The server answers for its own transactions only, hence `server` in the result.
   */
  async checkErasure(subject: string, transactionId: string): Promise<ErasureCheck> {
    return this.withClient('erasure check', rawTypes, async (client) => {
      const catalog = await this.catalog(client);
      const server = await this.serverMark(client);
      const status = await client
        .query<{ s: string | null }>('SELECT txid_status($1::bigint) AS s', [transactionId])
        .catch(() => undefined); // "in the future": another server
      const { table, key } = this.config.subject;
      const found = await client.query(
        `SELECT 1 FROM ${qt(catalog.schema, table)} WHERE ${q(key)} = $1 LIMIT 1`,
        [subject],
      );
      const s = status?.rows[0]?.s;
      return {
        server,
        subjectFound: (found.rowCount ?? 0) > 0,
        transaction: s === 'committed' || s === 'aborted' || s === 'in progress' ? s : 'unknown',
      };
    });
  }

  /** Functions of the shop that reading starts, as the last look of this connector found them. */
  private started: readonly OwnCode[] = [];
  /** For whoever is about to say that nothing was changed. */
  ownCode(): readonly OwnCode[] {
    return this.started;
  }

  /** What this server says about itself, for the key of `finishCode`. Asked once. */
  private place: string | undefined;

  private async remember(client: pg.Client): Promise<void> {
    this.where ??= await this.targetOf(client);
    this.place ??= (await this.serverMark(client)) ?? this.address();
  }

  private where: DatabaseTarget | undefined;
  /** Which database this is, for the eyes of a person. Known after `identify()`; missing when it did not answer. */
  get target(): DatabaseTarget | undefined {
    return this.where;
  }
  protected async targetOf(client: pg.Client): Promise<DatabaseTarget> {
    const r = await client.query<{ d: string; u: string }>(
      'SELECT current_database()::text AS d, current_user::text AS u',
    );
    const database = r.rows[0]?.d ?? '';
    const inAddress = client.database;
    return {
      server: 'postgresql',
      host: client.host,
      port: client.port,
      database,
      ...(inAddress !== undefined && inAddress !== database ? { inAddress } : {}),
      user: r.rows[0]?.u ?? null,
    };
  }

  private address(): string {
    const { hostname, port, pathname } = new URL(this.url);
    return JSON.stringify([hostname, port, pathname]);
  }

  /** Before `finishCode`. A server that does not answer is told by its address; the run reports the rest. */
  async identify(): Promise<void> {
    if (this.place !== undefined && this.where !== undefined) return;
    try {
      await this.withClient('subject key', rawTypes, (client) => this.remember(client));
    } catch {
      try {
        this.place ??= this.address();
      } catch {
        this.place ??= '';
      }
    }
  }

  /**
   * Keyed code that ties a subject to one run on one database. The key is made, slowly, from the password
   * of the connection: without it the code says nothing about the person, and trying passwords against a
   * code is expensive. Undefined when there is no password.
   */
  finishCode(subject: string, context: string): string | undefined {
    let password: string;
    try {
      password = new URL(this.url).password;
    } catch {
      return undefined;
    }
    if (password === '') return undefined;
    // A code made with another salt would fit nowhere, and nobody would learn why.
    if (this.place === undefined) throw new Error('identify() has to come before finishCode()');
    return passwordMark(password, this.place, [subject, context]);
  }

  protected async withClient<T>(
    context: string,
    types: Types,
    fn: (client: pg.Client) => Promise<T>,
  ): Promise<T> {
    const { default: driver } = await loadOptional(['pg'], () => import('pg'));
    const client = new driver.Client({
      connectionString: this.url,
      types,
      application_name: 'stonekeep',
      keepAlive: true,
    });
    tolerateConnectionLoss(client);
    try {
      await client.connect();
      if (!CATALOG_ONLY.has(context))
        this.started = await beforeReading(
          client,
          this.config.connection.schema,
          this.config.subject.table,
          acceptedFunctions(this.config, dateInZone(new Date().toISOString())),
        );
      if (this.started.length > 0)
        this.log({
          type: 'own_code',
          operation: context,
          functions: [...new Set(this.started.map((c) => c.function))],
        });
      return await fn(client);
    } catch (error) {
      throw sanitizeDbError(error, context);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  /** Run `fn` in a transaction; roll back on any error. */
  protected async transaction<T>(
    client: pg.Client,
    begin: string,
    fn: () => Promise<T>,
    /** Nothing was changed, so the end must not depend on an answer to COMMIT. */
    unchanged: () => boolean = () => false,
  ): Promise<T> {
    await client.query(begin);
    try {
      await client.query(
        `SET LOCAL statement_timeout = ${this.config.connection.statementTimeoutMs}`,
      );
      await client.query(
        `SET LOCAL lock_timeout = ${this.config.connection.lockTimeoutMs}; ${NOTHING_FOREIGN}`,
      );
      const result = await fn();
      if (unchanged()) await client.query('ROLLBACK').catch(() => undefined);
      else if (begin.includes('READ ONLY')) await client.query('COMMIT');
      else await commit(client, 'the deletion', this.config.connection.statementTimeoutMs);
      return result;
    } catch (error) {
      // After a lost answer the connection is useless and the query would wait for ever.
      if (error instanceof CommitUnknownError) throw error;
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  protected introspect(client: pg.Client): Promise<Catalog> {
    return introspect(client, this.config.connection.schema);
  }
  protected surroundings(client: pg.Client): Promise<Surroundings> {
    return readSurroundings(client, this.config.connection.schema);
  }
  /** The databases a search went through, where a login may not see all of them. */
  protected readonly searchedDatabases?: () => string[];
  /** What this login may not see at all. PostgreSQL shows the names of everything to everybody. */
  protected blind?(client: pg.Client): Promise<UncoveredTable[]>;
  /** A mark of the tables as they are now: see `schema-mark.ts`. */
  protected schemaMark(client: pg.Client): Promise<string> {
    return schemaMark(client, this.config.connection.schema);
  }
  /** Exactly one row has this key, or nobody. With `lock` nobody else can change it. */
  protected onePerson(client: pg.Client, subject: string, lock = false): Promise<boolean> {
    const { connection, subject: person } = this.config;
    return onePerson(client, connection.schema, person, subject, lock);
  }
  /** Text of everything that runs by itself, by names: for a plan that a person accepts. */
  protected schemaText(client: pg.Client): Promise<string> {
    return schemaText(client);
  }
  /** What can do something that no rollback takes back. `tables`: what the run changes, as `schema.table`. */
  protected unseen(
    client: pg.Client,
    run: { firing: readonly ScopeFinding[]; around: Surroundings; tables: ReadonlySet<string> },
    accepted: ReadonlySet<string>,
  ): Promise<Unseen> {
    const { connection, subject } = this.config;
    return unseenCode(client, connection.schema, subject.table, accepted, {
      tables: run.tables,
      fires: run.firing.length > 0,
    });
  }
  /** Copies that the server itself keeps or sends on. */
  protected async copies(
    client: pg.Client,
    deleted: readonly string[],
    changed: readonly string[],
  ): Promise<{ refusals: ScopeFinding[]; sideEffects: ScopeFinding[] }> {
    const { refusals, sideEffects } = await publications(
      client,
      this.config.connection.schema,
      deleted,
      changed,
    );
    return { refusals, sideEffects: [...sideEffects, ...(await replicationSlots(client))] };
  }
  protected largeObjects(
    client: pg.Client,
    around: Surroundings,
    ids: RowIds,
    going: ReadonlyMap<string, readonly RowId[]>,
  ): Promise<LargeObjects> {
    return largeObjectsOf(client, this.config.connection.schema, around, ids, going);
  }
  protected sameDay(client: pg.Client): Promise<void> {
    return assertSameDay(client);
  }
  /** Why a deletion cannot run here, whatever the plan says. */
  protected async gate(client: pg.Client, run: Gate): Promise<ScopeFinding[]> {
    return run.mode === 'delete' ? unsupported(client, run.catalog, run.config) : [];
  }
  /** Asked before the first change: will the server tell what was changed? */
  protected countsChanges(client: pg.Client): Promise<void> {
    return assertChangesCounted(client);
  }
  /** Notes what was changed before, and gives the check that runs after the last change. */
  protected async watch(client: pg.Client): Promise<
    (
      plan: Parameters<typeof assertOnlyPlanned>[2],
      accepts: (table: string) => boolean,
      /** Are the large objects that went only hers? */
      onlyHers: (changes: LargeChanges) => Promise<boolean>,
    ) => Promise<ScopeFinding[]>
  > {
    const counters = await readCounters(client);
    const before = await readSystemChanges(client);
    return (plan, accepts, onlyHers) =>
      assertOnlyPlanned(client, counters, plan, accepts, { before, onlyHers });
  }
  /** The number by which the server can say later whether this transaction was committed. */
  protected async transactionId(client: pg.Client): Promise<string | undefined> {
    return (await client.query<{ id: string }>('SELECT txid_current()::text AS id')).rows[0]?.id;
  }
  /** All rows of one table for a copy, with lossless values. */
  protected async readRows(
    client: pg.Client,
    _table: TableInfo,
    from: string,
    params: unknown[],
  ): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    await client.query(
      `DECLARE stonekeep_export NO SCROLL CURSOR FOR SELECT * FROM ${from}`,
      params,
    );
    for (;;) {
      const batch = await client.query<Record<string, unknown>>(
        `FETCH ${EXPORT_FETCH} FROM stonekeep_export`,
      );
      rows.push(...batch.rows);
      if (batch.rows.length < EXPORT_FETCH) break;
    }
    await client.query('CLOSE stonekeep_export');
    return rows;
  }

  /** Rehearses the run read-only up to the search, and searches outside any long transaction. */
  private async lookFirst(
    client: pg.Client,
    work: () => Promise<unknown>,
  ): Promise<{ what: ToLook; result: Looked } | undefined> {
    // Nothing is written, so it ends with ROLLBACK also when nobody is found.
    const what = await this.transaction(client, READ_ONLY, work, () => true).then(
      () => undefined,
      (error: unknown) => {
        if (error instanceof Rehearsed) return error.what;
        throw error;
      },
    );
    if (what === undefined) return undefined;
    return {
      what,
      result: await lookEverywhere(
        this.sql.other ? client : shortly(client, this.config.connection),
        what,
      ),
    };
  }

  protected async catalog(client: pg.Client): Promise<Catalog> {
    const all = applyConfig(await this.introspect(client), this.config);
    return withoutUnclearKeys(client, all, this.config);
  }

  private piiByTable(catalog: Catalog): { byTable: Map<string, PiiColumn[]>; unmatched: string[] } {
    const res = resolvePiiColumns(catalog, this.config, this.pii, 'anonymize');
    const byTable = new Map<string, PiiColumn[]>();
    for (const c of res.columns) byTable.set(c.table, [...(byTable.get(c.table) ?? []), c]);
    return { byTable, unmatched: res.unmatchedDatamap };
  }

  /**
   * The key as the database writes it: `" 7"` and `7`, or a UUID in capitals, are one person here
   * and must be one person in the consent ledger and in every code. Works without the row. A text
   * that is no key of this type comes back unchanged.
   */
  async canonicalKey(subject: string): Promise<string> {
    const { table, key } = this.config.subject;
    return this.withClient('subject key', rawTypes, async (client) => {
      const type = await client.query<{ t: string }>(
        `SELECT ${plainType('atttypid', 'atttypmod')} AS t FROM pg_attribute
          WHERE attrelid = to_regclass($1) AND attname = $2 AND NOT attisdropped`,
        [qt(this.config.connection.schema, table), key],
      );
      await this.remember(client);
      const name = type.rows[0]?.t;
      if (name === undefined) return subject;
      const r = await client
        .query<{ k: string | null }>(`SELECT ($1::text)::${name}::text AS k`, [subject])
        .catch(() => undefined);
      return r?.rows[0]?.k ?? subject;
    });
  }

  /** Is a word of the person's own row (a name, a street, a number) in this text? */
  async mentionsPerson(subject: string, text: string): Promise<boolean> {
    const { table, key } = this.config.subject;
    return this.withClient('reason check', rawTypes, async (client) => {
      const r = await client.query<Record<string, string | null>>(
        `SELECT * FROM ${qt(this.config.connection.schema, table)} WHERE ${q(key)} = $1 LIMIT 1`,
        [subject],
      );
      const words = (value: string): string[] =>
        normalizeName(value)
          .split('_')
          .filter(
            (w) => w.length >= 4 && !/^(?:true|false|null|aktywny|active|klient|user)$/.test(w),
          );
      const said = new Set(words(text));
      const ofText = r.fields.filter((f) => [25, 1042, 1043, 19, 705].includes(f.dataTypeID));
      return ofText.some((f) => words(r.rows[0]?.[f.name] ?? '').some((w) => said.has(w)));
    });
  }

  /**
   * Which of these values does another person have too? A provider account or an e-mail that two
   * people share must not be erased for one of them. Letter case and spaces around do not count.
   * Returns the columns only.
   */
  async sharedWithOthers(
    subject: string,
    values: readonly { column: string; value: string }[],
  ): Promise<string[]> {
    const { table, key } = this.config.subject;
    if (values.length === 0) return [];
    return this.withClient('shared ids', rawTypes, async (client) => {
      const out: string[] = [];
      for (const { column, value } of values) {
        const r = await client.query(
          `SELECT 1 FROM ${qt(this.config.connection.schema, table)}
            WHERE lower(${this.sql.trim(this.sql.text(q(column)))}) = lower(${this.sql.trim('$2')}) AND ${this.sql.differs(q(key), '$1')} LIMIT 1`,
          [subject, value],
        );
        if ((r.rowCount ?? 0) > 0) out.push(column);
      }
      return out;
    });
  }

  /**
   * Read identifier columns of the subject row (e.g. `stripe_customer_id`)
   * so external systems can be addressed. Read-only. The returned values are
   * personal data: keep them in memory and never log them. Returns `null`
   * when the subject row does not exist (e.g. already deleted).
   */
  async lookupSubject(
    subject: string,
    columns: readonly string[],
  ): Promise<Record<string, string | null> | null> {
    if (columns.length === 0) return {};
    return this.withClient('subject lookup', rawTypes, async (client) => {
      const catalog = await this.catalog(client);
      const table = catalog.tables.get(this.config.subject.table);
      const missing = columns.filter((c) => !table?.columns.some((x) => x.name === c));
      if (missing.length > 0) {
        throw new StonekeepError(
          'CONFIG',
          `SaaS identity column(s) not found on "${this.config.subject.table}": ${missing.join(', ')}`,
        );
      }
      if (!(await this.onePerson(client, subject))) return null;
      const r = await client.query<Record<string, string | null>>(
        `SELECT ${qList(columns)} FROM ${qt(catalog.schema, this.config.subject.table)} WHERE ${q(this.config.subject.key)} = $1 LIMIT 1`,
        [subject],
      );
      return r.rows[0] ?? null;
    });
  }

  // ---------------------------------------------------------------- discover

  async discover(options: OperationOptions = {}): Promise<DiscoveryResult> {
    return this.withClient('discover', rawTypes, async (client) => {
      const catalog = await this.catalog(client);
      const scopes = buildScopes(catalog, this.config, { stopAtRetained: true });
      const { byTable, unmatched } = this.piiByTable(catalog);
      const tables = [...catalog.tables.values()]
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((t) => {
          const cfg = this.config.tables[t.name];
          const role: DiscoveryResult['tables'][number]['role'] =
            t.name === this.config.subject.table
              ? 'subject'
              : cfg?.exclude === true
                ? 'excluded'
                : cfg?.retain && scopes.has(t.name)
                  ? 'retained'
                  : scopes.has(t.name)
                    ? 'subject-data'
                    : 'unrelated';
          return {
            name: t.name,
            primaryKey: t.primaryKey,
            role,
            columns: t.columns.map((c) => {
              const p = byTable.get(t.name)?.find((x) => x.column === c.name);
              return {
                name: c.name,
                type: c.udtName,
                nullable: c.nullable,
                ...(p
                  ? {
                      pii: {
                        category: p.category,
                        rule: p.rule,
                        source: p.source,
                        ...(p.question !== undefined ? { question: p.question } : {}),
                      },
                    }
                  : {}),
              };
            }),
          };
        });
      return {
        operation: 'discover' as const,
        dryRun: options.dryRun ?? false,
        schema: catalog.schema,
        subject: { ...this.config.subject },
        tables,
        foreignKeys: catalog.foreignKeys.map((fk) => ({
          name: fk.name,
          table: fk.table,
          columns: fk.columns,
          refTable: fk.refTable,
          refColumns: fk.refColumns,
          source: fk.source,
        })),
        unmatchedDatamap: unmatched,
      };
    });
  }

  // ------------------------------------------------------------------ breach

  /**
   * Breach impact for whole tables: rows, personal data columns and distinct data
   * subjects (deduplicated across tables through foreign keys to the subject table).
   * Read-only, one REPEATABLE READ snapshot. Returns counts and identifiers only.
   */
  async assessBreach(
    tables: readonly string[],
    options: { discoveredAt?: Date } = {},
  ): Promise<BreachImpact> {
    const wanted = [...new Set(tables)];
    if (wanted.length === 0) throw new StonekeepError('CONFIG', 'name at least one affected table');
    return this.withClient('breach assessment', exportTypes, async (client) => {
      const catalog = await this.catalog(client);
      const unknown = wanted.filter((t) => !catalog.tables.has(t));
      if (unknown.length > 0) {
        throw new StonekeepError(
          'CONFIG',
          `Unknown table(s) in schema "${catalog.schema}": ${unknown.join(', ')}`,
        );
      }
      const scopes = buildScopes(catalog, this.config, { stopAtRetained: false, everyKey: true });
      const { byTable } = this.piiByTable(catalog);
      const subject = this.config.subject;
      const memo = new Map<string, string>();
      return this.transaction(
        client,
        'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
        async () => {
          // `orphanRows`: rows of a linked table that reach no subject (NULL or dangling foreign
          // keys). Their owner is unknown, so summarizeBreach must count them in the upper bound.
          const impacts: (BreachTableImpact & { orphanRows: number })[] = [];
          const linkedSql: string[] = [];
          for (const table of wanted.sort()) {
            const rows = await client.query<{ n: number }>(
              `SELECT count(*)::int AS n FROM ${qt(catalog.schema, table)}`,
            );
            const linked = table === subject.table || (scopes.get(table)?.via.length ?? 0) > 0;
            let subjects: number | null = null;
            let orphanRows = 0;
            if (linked) {
              const sql = subjectRowsSql(catalog, scopes, subject, table, memo);
              linkedSql.push(`SELECT ${q(SUBJECT_ALIAS)} AS s FROM (${sql}) x${linkedSql.length}`);
              const r = await client.query<{ n: number; r: number }>(
                `SELECT count(DISTINCT ${q(SUBJECT_ALIAS)})::int AS n, count(DISTINCT ${q(ROW_ALIAS)}) FILTER (WHERE ${q(SUBJECT_ALIAS)} IS NOT NULL)::int AS r FROM (${sql}) x`,
              );
              subjects = r.rows[0]?.n ?? 0;
              orphanRows = Math.max(0, (rows.rows[0]?.n ?? 0) - (r.rows[0]?.r ?? 0));
            }
            const known = byTable.get(table) ?? [];
            const toCheck = known.filter((c) => c.question !== undefined).map((c) => c.column);
            impacts.push({
              table,
              rows: rows.rows[0]?.n ?? 0,
              linked,
              subjects,
              orphanRows,
              columns: known
                .filter((c) => c.question === undefined)
                .map((c) => ({ column: c.column, category: c.category })),
              ...(toCheck.length > 0 ? { toCheck } : {}),
            });
            this.log({
              type: 'step',
              operation: 'breach',
              table,
              action: 'count',
              rows: rows.rows[0]?.n ?? 0,
              dryRun: true,
            });
          }
          let linkedSubjects = 0;
          if (linkedSql.length > 0) {
            const r = await client.query<{ n: number }>(
              `SELECT count(DISTINCT s)::int AS n FROM (${linkedSql.join(' UNION ')}) u`,
            );
            linkedSubjects = r.rows[0]?.n ?? 0;
          }
          return summarizeBreach({
            subjectTable: subject.table,
            tables: impacts,
            linkedSubjects,
            discoveredAt: options.discoveredAt ?? null,
          });
        },
      );
    });
  }

  // ------------------------------------------------------------------ export

  /** Dry runs of copies, so that the file can be held against what a person saw. Never printed. */
  private readonly shown = new WeakMap<ExportResult, ReadonlyMap<string, string>>();

  async export(subject: string, options: ExportOptions = {}): Promise<ExportResult> {
    const dryRun = options.dryRun ?? false;
    if (!dryRun && options.outFile === undefined) {
      throw new StonekeepError('CONFIG', 'export requires an output file (or dryRun: true)');
    }
    const shown = options.confirmed === undefined ? undefined : this.shown.get(options.confirmed);
    if (options.confirmed !== undefined && shown === undefined)
      throw new StonekeepError('CONFIG', 'confirmed: only a dry run of the same connector counts');
    let plan: CopyPlan | undefined;
    let layout: Record<string, string[]> = {};
    /** What is in the copy, table by table: which rows, not what they say. */
    const inside = new Map<string, string>();
    const tables = await this.withClient('export', exportTypes, async (client) => {
      const { schema } = this.config.connection;
      const mark = await this.schemaMark(client);
      // What goes in and the warnings about it come from the same moment as the rows.
      let before: Awaited<ReturnType<typeof this.lookFirst>>;
      let rehearsing = false;
      const work = async (): Promise<ExportTable[]> => {
        const catalog = await this.catalog(client);
        if (!(await this.onePerson(client, subject)))
          throw subjectNotFound(
            (await this.surroundings(client)).relations.get(this.config.subject.table)
              ?.rowSecurity === true
              ? this.config.subject.table
              : undefined,
          );
        const { byTable } = this.piiByTable(catalog);
        const around = await this.surroundings(client);
        const config = currentStatements(this.config, around);
        const blind = (await this.blind?.(client)) ?? [];
        const copy = await planCopy(
          client,
          catalog,
          config,
          subject,
          byTable,
          (table) => holdsPeople(catalog, config, table, byTable),
          (reachable) => {
            const outside = this.uncovered(catalog, config, reachable, byTable);
            return [
              ...outside,
              ...blind,
              ...hidden(around, catalog, reachable),
              ...looseKeys(catalog, config, reachable, outside),
              // No copy reaches into another schema, so a key from there to her settles nothing.
              ...otherSchemas(around, catalog, config, this.pii, new Set()),
            ];
          },
          options.places ?? [],
          options.unsure ?? [],
          (what) => {
            if (rehearsing) throw new Rehearsed({ ...what, around });
            return takeOver(client, { ...what, around }, before);
          },
          new Map(
            [...around.relations].flatMap(([table, rel]) =>
              rel.schema === schema && rel.heirs.length > 0
                ? [
                    [
                      table,
                      rel.heirs.map((name) => {
                        const heir = around.relations.get(name);
                        return { name, at: qt(heir?.schema ?? schema, heir?.name ?? name) };
                      }),
                    ] as const,
                  ]
                : [],
            ),
          ),
        );
        // Nothing to look for before the questions about her rows are answered.
        if (rehearsing) return [];
        plan = copy;
        if (copy.decisions.length > 0 && !dryRun) throw decisionNeeded(copy.decisions);
        layout = Object.fromEntries(
          copy.uncovered.map((u) => [u.table, columnsOf(around, u.table)]),
        );
        const { ids, scopes: reachable } = copy;
        const outside = [...copy.extra.keys()].filter((t) => !reachable.has(t));
        const scopes = [
          ...[...reachable.values()].sort(
            (a, b) => a.depth - b.depth || (a.table < b.table ? -1 : 1),
          ),
          ...outside.sort().map((table) => ({
            table,
            // never true, and the number of the person keeps its type
            predicate: `${this.sql.text('$1')} IS NULL`,
          })),
        ];
        const out: ExportTable[] = [];
        for (const scope of scopes) {
          const info = catalog.tables.get(scope.table);
          if (!info) continue;
          const params: unknown[] = [subject];
          const left = copy.skip.get(scope.table);
          const more = copy.extra.get(scope.table);
          const from = `${qt(catalog.schema, scope.table)} WHERE ((${scope.predicate})${
            left && left.size > 0 ? ` AND NOT ${ids.among(scope.table, left, params)}` : ''
          })${more && more.size > 0 ? ` OR ${ids.among(scope.table, more, params)}` : ''}`;
          // A row without a lasting key is known by what it says.
          const row = ids.lasting(scope.table)
            ? this.sql.text(ids.id(scope.table))
            : this.sql.other
              ? this.sql.digest(info.columns.map((c) => c.name))
              : `md5(${qt(catalog.schema, scope.table)}.*::text)`;
          const r = await client.query<{ n: string; h: string | null }>(
            `SELECT count(*)::text AS n, ${this.sql.other?.sumOf(this.sql.other.print('k')) ?? `md5(string_agg(k, ',' ORDER BY k COLLATE "C"))`} AS h FROM (SELECT ${row} AS k FROM ${from}) x`,
            params,
          );
          inside.set(scope.table, `${r.rows[0]?.n ?? '0'} ${r.rows[0]?.h ?? ''}`);
          if (dryRun) {
            out.push({
              table: scope.table,
              columns: [],
              rows: new Array<Record<string, unknown>>(Number(r.rows[0]?.n ?? 0)),
            });
          } else {
            const order = info.primaryKey.length > 0 ? ` ORDER BY ${qList(info.primaryKey)}` : '';
            const rows = await this.readRows(client, info, `${from}${order}`, params);
            out.push({ table: scope.table, columns: info.columns.map((c) => c.name), rows });
          }
          this.log({
            type: 'step',
            operation: 'export',
            table: scope.table,
            action: 'export',
            rows: out[out.length - 1]?.rows.length ?? 0,
            dryRun,
          });
        }
        return out;
      };
      const run = async (): Promise<ExportTable[]> => {
        rehearsing = true;
        before = await this.lookFirst(client, work);
        rehearsing = false;
        return this.transaction(client, READ_ONLY, work);
      };
      const out = await run().catch(async (error: unknown) => {
        const same = (await this.schemaMark(client).catch(() => mark)) === mark;
        throw same || error instanceof EngineStop ? error : schemaChanged();
      });
      if ((await this.schemaMark(client)) !== mark) throw schemaChanged();
      return out;
    });

    const report = tables.map((t) => ({ table: t.table, rows: t.rows.length }));
    const { uncovered = [], alsoOthers = [], decisions = [], leftOut = [] } = plan ?? {};
    const { notFound = [], judged = [], looked = [], shopWide = [] } = plan ?? {};
    const { byChance = [], lists = [], empty = [] } = plan ?? {};
    const missing = uncovered.filter((u) => u.settled !== true);
    const her = plan?.her ?? { cleared: false, lacks: [] };
    const complete = decisions.length === 0 && missing.length === 0 && !her.cleared;
    const aside = putAsideOf(this.config);
    const databases = this.searchedDatabases?.() ?? [];
    const result: ExportResult = {
      operation: 'export',
      dryRun,
      tables: report,
      totalRows: report.reduce((n, t) => n + t.rows, 0),
      ...(uncovered.length > 0 ? { uncovered } : {}),
      ...(alsoOthers.length > 0 ? { alsoOthers } : {}),
      complete,
      ...(databases.length > 0 ? { databases } : {}),
      ...(leftOut.length > 0 ? { leftOut } : {}),
      ...(notFound.length > 0 ? { notFound } : {}),
      ...(judged.length > 0 ? { judged } : {}),
      ...(looked.length > 0 ? { looked } : {}),
      ...(shopWide.length > 0 ? { shopWide } : {}),
      ...(aside.length > 0 ? { putAside: aside } : {}),
      ...(her.cleared ? { clearedBefore: true as const } : {}),
      ...(!her.cleared && her.lacks.length > 0 ? { lacks: her.lacks } : {}),
      ...(byChance.length > 0 ? { byChance } : {}),
      ...(lists.length > 0 ? { lists } : {}),
      ...(empty.length > 0 ? { empty } : {}),
      ...(decisions.length > 0 ? { decisions } : {}),
      ...(dryRun && uncovered.length > 0 ? { layout } : {}),
      ...(this.started.length > 0 ? { mayRun: [...this.started] } : {}),
    };
    // A warning belongs to what is in the file, so a changed one counts like a changed row.
    for (const x of [...uncovered, ...alsoOthers, ...leftOut, ...judged, ...notFound])
      inside.set(x.table, `${inside.get(x.table) ?? ''} ${JSON.stringify(x)}`);
    if (dryRun) this.shown.set(result, inside);
    if (shown !== undefined) {
      const other = [...new Set([...shown.keys(), ...inside.keys()])]
        .filter((t) => shown.get(t) !== inside.get(t))
        .sort();
      if (other.length > 0) throw copyChanged(other);
    }
    if (dryRun || options.outFile === undefined) return result;

    const { zip } = buildExportZip(tables, options.now ?? new Date(), {
      complete,
      ...(databases.length > 0 ? { databases } : {}),
      ...(missing.length > 0
        ? {
            missing: missing.map(({ table, rows, columns }) => ({
              table,
              ...(rows !== undefined ? { rows } : {}),
              ...(columns?.length ? { columns } : {}),
            })),
          }
        : {}),
      ...(leftOut.length > 0 ? { leftOut } : {}),
      ...(alsoOthers.length > 0 ? { alsoOthers } : {}),
    });
    const file = resolve(options.outFile);
    writeFileAtomic(file, zip);
    return { ...result, file, sha256: sha256Hex(zip), bytes: zip.byteLength };
  }

  // ------------------------------------------------------------------ delete

  /** Rows, statements and what a person has to know about them. Reads, never changes. */
  private async plan(
    client: pg.Client,
    catalog: Catalog,
    mode: DeleteMode,
    subject: string,
    config: ConnectorConfig,
    /** Tables, with the column, where a person said that the rows below hers that name nobody are hers. */
    saidHers: ReadonlyMap<string, ReadonlySet<string>>,
    /** See `unreadKeys`. */
    unread?: ReadonlyMap<string, readonly string[]>,
    /** See `planRows`. */
    notHers?: ReadonlyMap<string, ReadonlySet<RowId>>,
  ): Promise<{
    rows: RowPlan;
    statements: Statements;
    scopes: ReadonlyMap<string, Scope>;
    pii: PiiColumn[];
    staying: StayingColumn[];
    uncovered: UncoveredTable[];
    untried: UntriedValue[];
    /** Accepted functions that trying a value started. */
    ran: OwnCode[];
    /** The rows under other answers about shared rows, which do not change the keys followed. */
    replan: (other: ConnectorConfig) => Promise<RowPlan>;
  }> {
    const scopes = buildScopes(catalog, config, { stopAtRetained: true, nobodyHers: saidHers });
    const { byTable } = this.piiByTable(catalog);
    const active = [...scopes.values()].filter((s) => !config.tables[s.table]?.retain);
    const order = childrenFirst(
      active.map((s) => s.table),
      catalog.foreignKeys,
      (name) => scopes.get(name)?.depth ?? 0,
    );
    const replan = (other: ConnectorConfig): Promise<RowPlan> =>
      planRows(
        client,
        catalog,
        other,
        scopes,
        subject,
        mode === 'delete',
        order,
        (table) => holdsPeople(catalog, config, table, byTable),
        byTable,
        // Where a rule keeps a record it takes her number out, so an invoice below her order names nobody after the
        // first cleaning. A second one deletes nothing of it and asks nothing.
        new Set([
          ...saidHers.keys(),
          ...(mode === 'anonymize'
            ? Object.keys(config.tables).filter((t) => config.tables[t]?.retain !== undefined)
            : []),
        ]),
        unread,
        notHers,
      );
    const rows = await replan(config);
    const make = (choices: Choices): Statements =>
      buildStatements({
        catalog,
        config,
        mode,
        scopes,
        plan: rows,
        byTable,
        choices,
        order,
        subject,
        derived: acceptedColumns(config, dateInZone(new Date().toISOString())),
      });
    let statements = make(new Map());
    const { choices, untried, ran } = await settlePlaceholders(
      client,
      catalog,
      statements.drafts,
      new Permission(
        client,
        catalog.schema,
        config.subject.table,
        acceptedFunctions(config, dateInZone(new Date().toISOString())),
      ),
    );
    if (choices.size > 0) statements = make(choices);

    const uncovered = this.uncovered(catalog, config, scopes, byTable);
    for (const one of looseKeys(catalog, config, scopes, uncovered)) uncovered.push(one);
    const { steps, skipped } = statements;
    if (mode === 'anonymize') {
      const changed = new Set(steps.map((s) => s.table));
      for (const { table: name } of [...active].sort((a, b) => (a.table < b.table ? -1 : 1))) {
        // A foreign key only repeats a value of its parent, and the parent is judged on its own:
        // it is in the plan, or it holds no data of this person (`products.sku`).
        const mayHoldText = (catalog.tables.get(name)?.columns ?? []).some(
          (c) =>
            !NO_TEXT.test(c.udtName) &&
            !isLink(catalog, name, c.name) &&
            config.tables[name]?.keep.some((k) => k.column === c.name) !== true,
        );
        if (!changed.has(name) && mayHoldText)
          uncovered.push({ table: name, reason: 'no_known_fields' });
      }
      // Rows with any key to her that the plan does not touch: what is written there stays.
      for (const name of catalog.tables.keys()) {
        if (config.tables[name]?.exclude === true || config.tables[name]?.retain) continue;
        const keys = personKeys(catalog, config.subject.table, name);
        const columns = textColumns(catalog, name);
        if (keys.length === 0 || columns.length === 0) continue;
        const linked = await rows.ids.select(
          client,
          name,
          keys
            .map((fk) => pointsAt(catalog.schema, fk, `${q(config.subject.key)} = $1`))
            .join(' OR '),
          subject,
        );
        const own = rows.own.get(name);
        const left = [...linked].filter((r) => own?.has(r) !== true).length;
        if (left > 0) uncovered.push({ table: name, reason: 'linked_text', rows: left, columns });
      }
    }
    const staying = [...scopes.keys()]
      .filter((name) => mode === 'anonymize' || config.tables[name]?.retain !== undefined)
      .flatMap((name) => {
        const info = catalog.tables.get(name);
        if (!info) return [];
        return stayingIn(catalog, config, this.pii, info, {
          known: byTable.get(name) ?? [],
          accounted: new Set([
            ...steps.filter((s) => s.table === name).flatMap((s) => s.columns),
            ...skipped.filter((s) => s.table === name).map((s) => s.column),
          ]),
          keptAs: config.tables[name]?.retain === undefined ? 'key' : 'retained',
        });
      });
    const at = (a: QuestionColumn | StayingColumn): string => `${a.table}.${a.column}`;
    const inOrder = <T extends QuestionColumn | StayingColumn>(list: T[]): T[] =>
      list.sort((a, b) => (at(a) < at(b) ? -1 : 1));
    inOrder(statements.questions);
    return {
      rows,
      statements,
      scopes,
      pii: [...byTable.values()].flat(),
      staying: inOrder(staying),
      uncovered,
      untried,
      ran,
      replan,
    };
  }

  /**
   * Tables of `unrelatedTables` that keys lead to from the person under this config, with the reason
   * in Polish. The same rule as every plan; meant for answers before they are saved.
   */
  async linkedUnrelated(
    config: ConnectorConfig,
  ): Promise<{ table: string; key: string; parent: string }[]> {
    if (Object.keys(config.unrelatedTables).length === 0) return [];
    return this.withClient('unrelated tables', rawTypes, async (client) => {
      const all = applyConfig(await this.introspect(client), config);
      const catalog = await withoutUnclearKeys(client, all, config);
      const reachable = buildScopes(catalog, config, { stopAtRetained: false });
      return Object.keys(config.unrelatedTables)
        .filter((t) => reachable.has(t))
        .sort()
        .map((table) => {
          const [fk] = reachable.get(table)?.via ?? [];
          return { table, key: fk?.columns.join('+') ?? '', parent: fk?.refTable ?? '' };
        });
    });
  }

  /** Tables outside the plan that may still hold the subject's data, with the reason. */
  private uncovered(
    catalog: Catalog,
    config: ConnectorConfig,
    scopes: ReadonlyMap<string, Scope>,
    pii: ReadonlyMap<string, readonly PiiColumn[]>,
  ): UncoveredTable[] {
    const reachable = buildScopes(catalog, config, { stopAtRetained: false });
    const out: UncoveredTable[] = [];
    const isList = usedLists(catalog, config, pii);
    for (const table of [...catalog.tables.keys()].sort()) {
      const settled = settledUnrelated(config, table, catalog.tables.get(table)?.columns ?? []);
      if (config.unrelatedTables[table] && reachable.has(table))
        throw new StonekeepError('CONFIG', unrelatedButLinked(table, reachable, config));
      // A key leads from here to the person: the rows are a question of their own, or decided.
      const asked = personKeys(catalog, config.subject.table, table).length > 0;
      const unclear = (catalog.unclear ?? []).filter((k) => k.table === table);
      if (unclear.length > 0 && !settled && config.tables[table]?.exclude !== true) {
        const more = scopes.has(table) ? [] : keysWithoutLink(catalog, config, table);
        out.push({
          table,
          reason: 'looks_linked',
          columns: [...new Set([...unclear.map((k) => k.column), ...more])],
          kinds: [...new Set(unclear.map((k) => k.kind))],
        });
        continue;
      }
      if (scopes.has(table) || settled) continue;
      if (asked && config.tables[table]?.exclude !== true && !reachable.has(table)) continue;
      // Walk up to the retained table itself: its approval also covers what hangs below it.
      let parent = reachable.get(table)?.via[0]?.refTable;
      while (parent !== undefined && !scopes.has(parent))
        parent = reachable.get(parent)?.via[0]?.refTable;
      const linked = catalog.foreignKeys.some(
        (fk) => fk.table === table && scopes.has(fk.refTable),
      );
      if (parent !== undefined) out.push({ table, reason: 'kept_with_parent', parent });
      else if (config.tables[table]?.exclude === true) {
        if (linked || pii.has(table)) out.push({ table, reason: 'excluded' });
      } else {
        const keys = keysWithoutLink(catalog, config, table);
        const columns = isList(table) ? [] : (pii.get(table) ?? []).map((c) => c.column);
        const free = (catalog.tables.get(table)?.columns ?? [])
          .filter((c) => /^(?:jsonb?|hstore|xml)$/.test(c.udtName))
          .map((c) => c.name);
        if (keys.length > 0) out.push({ table, reason: 'looks_linked', columns: keys });
        else if (columns.length > 0 || config.tables[table]?.retain !== undefined)
          out.push({ table, reason: 'not_linked', ...(columns.length > 0 ? { columns } : {}) });
        else if (free.length > 0) out.push({ table, reason: 'free_form', columns: free });
      }
    }
    return out;
  }

  /**
   * Delete or anonymize everything that belongs to `subject`, honouring
   * retention rules. Dry run by default. Runs in a single transaction and is
   * idempotent: a second run affects 0 rows.
   *
   * The key must name exactly one row, which stays locked until the end. Nobody: no changing
   * statement runs and `subjectFound` is false. Several people, a cascade outside the plan or a
   * change the plan does not explain: `EngineStop`, and nothing is changed.
   */
  async delete(
    subject: string,
    mode: DeleteMode,
    options: DeleteOptions = {},
  ): Promise<DeleteResult> {
    const dryRun = options.dryRun ?? true;
    return this.withClient(mode, rawTypes, async (client) => {
      const begin = dryRun ? READ_ONLY : 'BEGIN ISOLATION LEVEL READ COMMITTED';
      const { table: subjectTable, key: subjectKey } = this.config.subject;
      const { schema } = this.config.connection;
      const sideEffects: ScopeFinding[] = [];
      let refusals: ScopeFinding[] = [];
      let steps: PlannedStep[] = [];
      let skipped: SkippedColumn[] = [];
      let uncovered: UncoveredTable[] = [];
      let questions: QuestionColumn[] = [];
      let staying: StayingColumn[] = [];
      let facts: PlanFacts | undefined;
      let retention: RetentionVerdict | undefined;
      let subjectFound = false as boolean;
      /** Somebody accepted code that may write to another server. */
      let reachesOut = false as boolean;
      // Before BEGIN: a refused query would abort the transaction.
      const server = await this.serverMark(client);
      const place = server ?? (await this.planMark(client));
      this.place ??= server ?? this.address();
      let decisions: Decision[] = [];
      let untried: UntriedValue[] = [];
      const said = statementsOf(this.config);
      let ran: readonly OwnCode[] = [];
      let elsewhere: string[] = [];
      let more: Pick<
        DeleteResult,
        | 'alsoOthers'
        | 'unlinked'
        | 'personGoes'
        | 'notFound'
        | 'judged'
        | 'layout'
        | 'looked'
        | 'searchedAt'
        | 'peopleHidden'
        | 'shopWide'
        | 'byChance'
        | 'lists'
        | 'empty'
        | 'trusted'
      > = {};
      let needed = false;
      let mark = '';
      let before: Awaited<ReturnType<typeof this.lookFirst>>;
      let rehearsing = false;
      const work = async (
        notHers?: ReadonlyMap<string, ReadonlySet<RowId>>,
      ): Promise<StepReport[]> => {
        const out: StepReport[] = [];
        const onlyPlanned = dryRun || rehearsing ? undefined : await this.watch(client);
        const day = dateInZone(new Date().toISOString());
        await this.sameDay(client);
        const catalog = await this.catalog(client);
        let { config } = this;
        // A second operator waits here and then finds nobody.
        subjectFound = await this.onePerson(client, subject, !dryRun && !rehearsing).catch(
          (error: unknown) => {
            throw isDatabaseError(error) && !isMissing(error.code)
              ? sanitizeDbError(error, 'subject lock')
              : error;
          },
        );
        // The catalog was read before this lock. Inside a dry run a change cannot be seen: see below.
        if (!dryRun && (await this.schemaMark(client)) !== mark) throw schemaChanged();
        const saidHers = new Map<string, Set<string>>();
        for (const a of options.places ?? [])
          if (a.answer === 'hers' && a.side !== true)
            saidHers.set(a.table, (saidHers.get(a.table) ?? new Set<string>()).add(a.column));
        const around = await this.surroundings(client);
        const unread = unreadKeys(around, catalog);
        const make = (): ReturnType<typeof this.plan> =>
          this.plan(client, catalog, mode, subject, config, saidHers, unread, notHers);
        let plan = await make();
        const earlier = await outgrownAnswers(client, catalog, config, plan.rows, subject);
        if (earlier.before.size > 0) {
          ({ config } = earlier);
          plan = await make();
        }
        const { rows, scopes } = plan;
        const { ids } = rows;
        ({ uncovered, staying, untried } = plan);
        ({ ran } = plan);
        ({ steps, skipped, questions } = plan.statements);
        if (!subjectFound && around.relations.get(subjectTable)?.rowSecurity === true)
          more = { peopleHidden: true };
        if (!subjectFound)
          return steps.map(({ table, action, columns, reason }): StepReport => ({
            table,
            action,
            rows: 0,
            columns,
            ...(reason !== undefined ? { reason } : {}),
          }));

        config = currentStatements(config, around);
        const going = new Map([...rows.stay.keys()].map((t) => [t, goingRows(rows, t)]));
        // Her rows that stay, each group with the reason.
        for (const [table, list] of rows.stay) {
          const by = (reason: StayReason): string[] =>
            [...list.values()].filter((s) => s.reason === reason).map((s) => s.by);
          const [kept, shared, needs] = [by('kept'), by('shared'), by('needed')];
          if (kept[0] !== undefined)
            uncovered.push({ table, reason: 'kept_with_parent', parent: kept[0] });
          const contact = by('contact');
          const links = [...new Set(contact.filter((c) => c !== ''))].sort();
          for (const columns of links.length > 0 ? [[], links] : [[]]) {
            const n = contact.filter((c) => (c === '') === (columns.length === 0)).length;
            if (n > 0)
              uncovered.push({
                table,
                reason: 'not_searched',
                why: 'others_too',
                rows: n,
                of: rows.own.get(table)?.size ?? n,
                ...(columns.length > 0 ? { columns } : {}),
              });
          }
          if (shared.length > 0)
            uncovered.push({
              table,
              reason: 'shared_rows',
              rows: shared.length,
              columns: [...new Set(shared)].sort(),
            });
          for (const cause of ['record_needs', 'still_needed'] as const) {
            const these = [...list.values()].filter(
              (s) => s.reason === 'needed' && (s.record === true) === (cause === 'record_needs'),
            );
            if (these.length === 0) continue;
            const by = [...new Set(these.filter((s) => !s.unread).map((s) => s.by))].sort();
            const blind = [...new Set(these.filter((s) => s.unread).map((s) => s.by))].sort();
            const { guessed } = heldBy(catalog, config, these.length, by);
            sideEffects.push({
              table,
              cause,
              rows: these.length,
              columns: by,
              ...(cause === 'still_needed' && guessed ? { guessed } : {}),
              ...(blind.length > 0 ? { unread: blind } : {}),
            });
          }
          if (table === subjectTable && needs.length > 0) needed = true;
        }
        const lists = listsToName(catalog, config, this.piiByTable(catalog).byTable, scopes);
        const linked = new Set(
          around.foreignKeys.filter((fk) => scopes.has(fk.parent)).map((fk) => fk.child),
        );
        const what: ToLook = {
          catalog,
          config,
          forPlaces: config,
          around,
          ids,
          subject,
          byTable: this.piiByTable(catalog).byTable,
          uncovered,
          elsewhere: otherSchemas(around, catalog, config, this.pii, linked),
          answers: options.places ?? [],
          forCopy: false,
          own: rows.own,
          cut: new Set(rows.cuts.flatMap(({ fk }) => fk.columns.map((c) => `${fk.table} ${c}`))),
          known: new Map(
            [...catalog.tables.keys()].flatMap((t) =>
              rows.own.has(t) || personKeys(catalog, subjectTable, t).length > 0
                ? [[t, rows.own.get(t) ?? new Set<RowId>()]]
                : [],
            ),
          ),
        };
        if (rehearsing) throw new Rehearsed(what);
        const her = await contactsOf(client, catalog, config, subject, what.byTable);
        const aside = putAsideOf(config);
        const looked = await takeOver(client, what, before);
        const places = { ...looked.places, open: [...looked.places.open] };
        // The plan was made before the places were read. Where it would cut a link in a row that a person called
        // not hers, it is made again without that row, so that every number of it agrees.
        const left = notHersIn(places);
        if (
          notHers === undefined &&
          rows.cuts.some(
            ({ fk, rows: cut }) =>
              holdsLink(config, fk) && [...cut].some((r) => left.get(fk.table)?.has(r)),
          )
        ) {
          sideEffects.length = 0;
          return work(left);
        }
        uncovered = places.open;
        const guarded = await guardOthers(
          client,
          catalog,
          config,
          ids,
          places,
          rows.own,
          subject,
          looked.guesses.shop,
        );
        const mine = await withBelow(
          client,
          catalog,
          config,
          ids,
          guarded.hers,
          rows.own,
          // An anonymization deletes no row of the plan, so every one of them still needs what it points at.
          mode === 'delete' ? going : new Map<string, RowId[]>(),
          subject,
          [...this.piiByTable(catalog).byTable.values()].flat(),
          unread,
        );
        await guardBelow(client, catalog, config, ids, mine, guarded, left, subject);
        for (const one of guarded.open) uncovered.push(one);
        for (const u of uncovered) {
          if (u.rows !== undefined || u.reason !== 'looks_linked') continue;
          const own = u.columns?.filter((c) => isOwnNumber(catalog, config, u.table, c)) ?? [];
          if (own.length > 0) u.links = u.columns?.filter((c) => !own.includes(c)) ?? [];
        }
        // Her number in a row of hers that has to stay. Once her own row is gone no run finds such a row
        // again, so the number goes now, as the link of a row that the plan keeps does.
        const emptied: PlannedStep[] = [];
        if (mode === 'delete' && goingRows(rows, subjectTable).length > 0 && mine.held.length > 0) {
          const known = await herKeys(client, catalog, config, subject);
          for (const { table, rows: list } of mine.held)
            for (const a of what.answers) {
              if (a.table !== table || a.answer !== 'hers' || a.side === true) continue;
              const column = catalog.tables.get(table)?.columns.find((c) => c.name === a.column);
              if (column?.nullable !== true) continue;
              const params: unknown[] = [];
              const among = ids.among(table, list, params);
              const { hers } = holdsKey(
                catalog,
                table,
                a.column,
                keysFor(known, a.column),
                params,
                'hers',
              );
              const these = [
                ...(await ids.matching(
                  client,
                  table,
                  `${among} AND coalesce(${hers}, false)`,
                  params,
                )),
              ];
              if (these.length === 0) continue;
              emptied.push(emptyStep(ids, { table, columns: [a.column], rows: these }));
            }
        }
        for (const { table, rows: list } of mine.held) {
          const gone = emptied.filter((s) => s.table === table).flatMap((s) => s.columns);
          uncovered.push({
            table,
            reason: 'looks_linked',
            rows: list.length,
            columns: what.answers
              .filter((a) => a.table === table && a.answer === 'hers')
              .map((a) => a.column),
            heldBelow: true,
            ...(gone.length > 0 ? { emptied: gone } : {}),
            ...(mine.unread.has(table) ? { unread: mine.unread.get(table) ?? [] } : {}),
            ...(mine.guessed.has(table) ? { guessed: mine.guessed.get(table) ?? [] } : {}),
          });
        }
        const policy = options.retention?.policy;
        decisions = [
          ...(await askOwnership(
            client,
            catalog,
            config,
            rows,
            subject,
            mode === 'delete' ? policy : undefined,
          )),
          ...(mode === 'anonymize'
            ? [
                ...askRetention(
                  catalog,
                  config,
                  { ...rows, stay: new Map() },
                  policy,
                  mine.go.map((p) => ({ table: p.table, rows: p.rows.length })),
                ),
                // Cleared before: there is nothing left to lose, and a stand-in is equal to nobody's value.
                ...(her.cleared
                  ? []
                  : [
                      ...lostPlaces(places.open, steps, subjectTable, subjectKey),
                      ...recordPerson(
                        catalog,
                        config,
                        rows,
                        steps,
                        this.piiByTable(catalog).byTable,
                      ),
                    ]),
              ]
            : []),
          ...(mode === 'delete'
            ? askRetention(catalog, config, rows, policy, [
                ...mine.go.map((p) => ({ table: p.table, rows: p.rows.length })),
                ...places.open.flatMap((p) =>
                  (p.reason === 'looks_linked' || p.reason === 'not_linked') &&
                  p.theirs !== true &&
                  p.sharedKey !== true &&
                  p.rows !== undefined
                    ? [{ table: p.table, rows: p.rows }]
                    : [],
                ),
              ])
            : []),
        ].map((d) => {
          const before = earlier.before.get(`${d.kind} ${d.table}`);
          return before ? { ...d, before } : d;
        });
        const asked = decisions.flatMap((d) => (d.kind === 'shared' ? [d.table] : []));
        if (dryRun && asked.length > 0) {
          const below = await belowShared(client, catalog, config, plan, going, asked, around);
          decisions = decisions.map((d) => {
            const these = d.kind === 'shared' ? below.get(d.table) : undefined;
            return d.kind === 'shared' && these
              ? {
                  ...d,
                  ...(these.below.length > 0 ? { below: these.below } : {}),
                  ...(these.loses.length > 0 ? { loses: these.loses } : {}),
                  ...(these.held
                    ? {
                        held: {
                          ...these.held,
                          ...(mode === 'delete' && goingRows(rows, subjectTable).length > 0
                            ? { personGoes: true as const }
                            : {}),
                        },
                      }
                    : {}),
                }
              : d;
          });
        }
        // The links of a circle are emptied before anything of it is deleted.
        steps.unshift(...mine.cuts.map((c) => emptyStep(ids, c)));
        placeInto(steps, [...emptied, ...placeSteps(ids, mine.go)], catalog);
        const gone = new Map([...going].map(([t, list]) => [t, new Set(list)]));
        for (const p of mine.go)
          gone.set(p.table, new Set([...(gone.get(p.table) ?? []), ...p.rows]));
        const hanging = await hangingRows(
          client,
          catalog,
          config,
          ids,
          gone,
          new Map(
            [...new Set([...rows.own.keys(), ...(places.asked?.keys() ?? [])])].map((t) => [
              t,
              new Set([...(rows.own.get(t) ?? []), ...(places.asked?.get(t) ?? [])]),
            ]),
          ),
        );
        for (const one of hanging.open) uncovered.push(one);
        const judged = [...places.judged, ...hanging.kept];
        for (const one of looked.elsewhere) uncovered.push(withSource(one, around));
        const scope = await analyseScope(
          client,
          {
            catalog,
            config,
            mode,
            scopes,
            ids,
            going,
            steps,
            // What was found in a text of another schema says nothing about rows a key links to her.
            uncovered: new Set(
              uncovered
                .filter((u) => u.reason !== 'other_schema' || u.rows === undefined)
                .map((u) => u.table),
            ),
          },
          around,
        );
        ({ refusals } = scope);
        for (const one of scope.sideEffects) sideEffects.push(one);
        // A view over a table that changes is named there, with the help to refresh it.
        uncovered = uncovered.filter(
          (u) =>
            u.reason !== 'materialized_view' ||
            !scope.sideEffects.some((f) => f.cause === 'materialized_view' && f.table === u.table),
        );
        const whole = (t: string): string => {
          const rel = around.relations.get(t);
          return `${rel?.schema ?? schema}.${rel?.name ?? t}`;
        };
        const touched = [
          ...steps.filter((s) => s.rows.length > 0).map((s) => s.table),
          ...scope.effects.keys(),
        ];
        const unseen = await this.unseen(
          client,
          {
            // A row of a partition changes there, and its table has the same structure.
            tables: new Set(
              [...around.relations.keys()]
                .filter(
                  (t) =>
                    touched.includes(around.relations.get(t)?.root ?? t) || touched.includes(t),
                )
                .map(whole),
            ),
            firing: scope.sideEffects.filter((f) => f.cause === 'trigger'),
            around,
          },
          acceptedFunctions(config, day),
        );
        for (const one of unseen.refused) refusals.push(one);
        reachesOut = unseen.trusted.length > 0;
        const named = (action: (a: StepReport['action']) => boolean): string[] => [
          ...new Set(
            steps.filter((s) => s.rows.length > 0 && action(s.action)).map((s) => s.table),
          ),
        ];
        const published = await this.copies(
          client,
          named((a) => a === 'delete'),
          named((a) => a !== 'delete'),
        );
        for (const one of published.refusals) refusals.push(one);
        sideEffects.push(...published.sideEffects);
        const large = await this.largeObjects(client, around, ids, going);
        // Without a trigger nothing touches the objects: they stay, and the result says so.
        if (scope.sideEffects.some((f) => f.cause === 'trigger'))
          for (const one of large.shared) refusals.push(one);
        for (const fk of rows.stuck)
          refusals.push({
            table: fk.table,
            cause: 'key_loop',
            rows: null,
            columns: [...fk.columns],
          });
        for (const one of await this.gate(client, {
          // Rows of a place are deleted in an anonymization too, so what a deletion does not support holds there.
          ...{ catalog, config, around, mode: mine.go.length > 0 ? 'delete' : mode },
          changing: new Set(steps.filter((s) => s.rows.length > 0).map((s) => s.table)),
        }))
          refusals.push(one);
        // Nobody is asked about a database where the answers would change nothing.
        if (refusals.some((f) => f.cause === 'not_supported')) {
          decisions = [];
          if (!dryRun) throw scopeRefused(refusals);
        }
        // A refusal comes first: whose the rows of a place are changes nothing about it.
        if (refusals.length > 0) decisions = decisions.filter((d) => d.kind !== 'place');
        if (!dryRun && decisions.length > 0) throw decisionNeeded(decisions);
        // A run that waits for an answer keeps her rows, so nothing has looked at what needs them from
        // another schema: that refusal comes only once they go. Such tables are named now, by their key
        // alone: a key to a table of the plan while a decision is open, or to a table that a question
        // about a place is about. Nobody has read their rows, and the text claims nothing about them.
        const openPlaces = new Set(
          uncovered
            .filter(
              (u) =>
                catalog.tables.has(u.table) &&
                (u.rows ?? 0) > 0 &&
                !u.heldBelow &&
                (u.reason === 'looks_linked' || u.reason === 'not_linked'),
            )
            .map((u) => u.table),
        );
        const waits = (parent: string): boolean =>
          openPlaces.has(parent) || (decisions.length > 0 && scopes.has(parent));
        const beyond = new Set(
          around.foreignKeys.filter((fk) => waits(fk.parent)).map((fk) => fk.child),
        );
        if (beyond.size > 0)
          for (const table of [...beyond].sort()) {
            const rel = around.relations.get(table);
            if (rel === undefined || rel.schema === catalog.schema) continue;
            if (uncovered.some((u) => u.table === table)) continue;
            if (refusals.some((f) => f.table === table)) continue;
            const columns = around.foreignKeys
              .filter((fk) => fk.child === table && waits(fk.parent))
              .flatMap((fk) => fk.columns);
            uncovered.push({
              table,
              reason: 'other_schema',
              columns: [...new Set(columns)].sort(),
              unreached: true,
            });
          }
        for (const { fk, rows: n } of rows.dangling)
          sideEffects.push({
            table: fk.table,
            cause: 'linked_outside',
            rows: n,
            columns: [...fk.columns],
          });
        // Rows nobody asked about: they pointed only at something of hers inside the same table.
        for (const { fk, rows: cutRows } of rows.cuts) {
          if (fk.table !== fk.refTable || fk.table === subjectTable) continue;
          if (config.tables[fk.table]?.owner !== undefined) continue;
          const params: unknown[] = [];
          const people = personKeys(catalog, subjectTable, fk.table);
          const nobody = people.map(
            (k) => `NOT (${k.columns.map((c) => `${q(c)} IS NOT NULL`).join(' AND ')})`,
          );
          const n = await ids.count(
            client,
            fk.table,
            [ids.among(fk.table, cutRows, params), ...nobody].join(' AND '),
            params,
          );
          if (n > 0) sideEffects.push({ table: fk.table, cause: 'link_cleared', rows: n });
        }
        // Large objects are of PostgreSQL alone; a BLOB of MySQL is in its row.
        const naming = sqlOf(catalog).other ? [] : await objectColumns(client, around);
        for (const [name, list] of going) {
          const objects = (catalog.tables.get(name)?.columns ?? [])
            .filter(
              (c) =>
                c.udtName === 'oid' ||
                c.udtName === 'lo' ||
                naming.some((x) => x.table === name && x.column === c.name),
            )
            .map((c) => c.name);
          const params: unknown[] = [];
          const among = ids.among(name, list, params);
          if (objects.length > 0) {
            const n = await ids.count(
              client,
              name,
              `${among} AND (${objects.map((c) => `${q(c)} IS NOT NULL`).join(' OR ')})`,
              params,
            );
            if (n > 0)
              sideEffects.push({ table: name, cause: 'large_object', rows: n, columns: objects });
          }
          for (const heir of around.relations.get(name)?.heirs ?? []) {
            const rel = around.relations.get(heir);
            const place = qt(rel?.schema ?? schema, rel?.name ?? heir).replaceAll("'", "''");
            const n = await ids.count(
              client,
              name,
              `${among} AND tableoid = '${place}'::regclass`,
              params,
            );
            if (n > 0) refusals.push({ table: heir, cause: 'inherited_table', rows: n });
          }
        }
        elsewhere = await idsElsewhere(client, catalog, config, subject);
        const sharedValues = await rowsSharedByValue(client, catalog, scopes, config, subject);
        for (const one of sharedValues.shared) refusals.push(one);
        for (const one of sharedValues.similar) sideEffects.push(one);

        const unlinked = new Map<string, Set<RowId>>();
        for (const { fk, rows: cutRows } of rows.cuts) {
          if (config.tables[fk.table]?.retain && rows.own.has(fk.table)) continue;
          const list = unlinked.get(fk.table) ?? new Set<RowId>();
          cutRows.forEach((r) => list.add(r));
          unlinked.set(fk.table, list);
        }
        for (const step of emptied) {
          const list = unlinked.get(step.table) ?? new Set<RowId>();
          step.rows.forEach((r) => list.add(r));
          unlinked.set(step.table, list);
        }
        // Her rows that go although they also concern others, and what hangs below them and goes too.
        // A row decided so loses its protection of the rows below, also where it has to stay itself.
        const decided = new Map(
          [...rows.shared].filter(
            ([table]) => config.tables[table]?.sharedRows?.action === 'delete',
          ),
        );
        const affected = await andBelow(client, catalog, ids, rows.own, decided);
        const also = [...affected]
          .map(([table, list]) => ({
            table,
            rows: (going.get(table) ?? []).filter((r) => list.has(r)).length,
          }))
          .filter((a) => a.rows > 0)
          .sort((a, b) => (a.table < b.table ? -1 : 1));
        more = {
          ...(mode === 'delete' && goingRows(rows, subjectTable).length > 0
            ? { personGoes: true }
            : {}),
          ...(also.length > 0 ? { alsoOthers: also } : {}),
          ...(unlinked.size > 0
            ? {
                unlinked: [...unlinked].map(([table, list]) => ({
                  table,
                  rows: list.size,
                  // Another person's own row: what is written there is about that person.
                  columns: table === subjectTable ? [] : textColumns(catalog, table),
                })),
              }
            : {}),
          // "She is not here" is no answer of a run that had nothing to look for.
          ...(places.notFound.length > 0 && !her.cleared ? { notFound: places.notFound } : {}),
          ...(judged.length > 0 ? { judged } : {}),
          // Her address, phone and name are gone since an earlier run: nothing was looked for, whatever was read.
          looked: her.cleared ? looked.looked.map(notSearched) : looked.looked,
          ...(her.cleared ? { clearedBefore: true as const } : {}),
          ...(!her.cleared && her.lacks.length > 0 ? { lacks: her.lacks } : {}),
          ...(aside.length > 0 ? { putAside: aside } : {}),
          searchedAt: looked.at,
          ...(unseen.trusted.length > 0 ? { trusted: unseen.trusted } : {}),
          ...(looked.guesses.shared.length > 0 ? { shopWide: looked.guesses.shared } : {}),
          ...(looked.guesses.chance.length > 0 ? { byChance: looked.guesses.chance } : {}),
          ...(lists.length > 0 ? { lists } : {}),
          ...(looked.empty.length > 0 ? { empty: looked.empty } : {}),
          ...(looked.vacant.length > 0 ? { vacant: looked.vacant } : {}),
          ...(dryRun && uncovered.length > 0
            ? {
                layout: Object.fromEntries(
                  uncovered.map((u) => [u.table, columnsOf(around, u.table)]),
                ),
              }
            : {}),
        };
        if (!dryRun && refusals.length > 0) throw scopeRefused(refusals);

        const done = new Map<string, Done & { rows: Set<RowId> }>();
        const keys: Record<string, string[]> = {};
        for (const { table, action, columns, rows: list } of steps) {
          const here = done.get(table) ?? {
            deleted: 0,
            updated: 0,
            rows: new Set<RowId>(),
            ...(ids.lasting(table) ? { id: ids.id(table) } : {}),
          };
          done.set(table, here);
          for (const r of list) here.rows.add(r);
          const name = `${table} ${action} ${columns.join()}`;
          if (ids.lasting(table)) keys[name] = [...(keys[name] ?? []), ...list].sort();
        }
        const counted: StepReport[] = steps.map(({ table, action, columns, rows: list }) => ({
          table,
          action,
          columns,
          rows: list.length,
        }));
        if (options.retention)
          retention = retentionVerdict(options.retention, { catalog, config, steps: counted, day });
        facts = planFacts({
          server: place,
          secret: this.finishCode('', 'plan keys'),
          subject,
          keys,
          uncovered,
          catalog,
          around,
          mark: await this.schemaText(client),
          config,
          pii: plan.pii,
          skipped,
          staying,
          steps: counted,
          retention,
        });
        /** Records that are kept, also those the plan does not touch. */
        const records = new Map<string, RowId[]>();
        if (!dryRun) {
          if (retention && !retention.allowed && retention.overridden !== true)
            throw retentionForbids(retentionFindings(retention));
          const differences = options.confirm?.(facts) ?? [];
          if (differences.length > 0) throw planChanged(differences);
          await this.countsChanges(client);
          for (const [table, own] of rows.own) {
            const kept = config.tables[table]?.retain
              ? [...own]
              : [...(rows.stay.get(table) ?? [])].flatMap(([r, s]) =>
                  s.reason === 'kept' ? [r] : [],
                );
            if (kept.length > 0) records.set(table, kept);
          }
        }
        const changedOnTheWay = dryRun
          ? undefined
          : await watchRowsThatStay(client, {
              catalog,
              around,
              ids,
              steps,
              kept: records,
              effects: scope.effects.keys(),
              own: rows.own,
              accepted: acceptedColumns(config, day),
              hers: looked.guesses.watched,
            });

        const firing = around.triggers.filter((t) =>
          steps.some(
            (s) => s.table === t.table && (s.action === 'delete' ? t.onDelete : t.onUpdate),
          ),
        );
        /** Which of the cleared columns a trigger filled again. */
        const stayed = async (
          { table, parts = [] }: (typeof steps)[number],
          n: number,
        ): Promise<{ table: string; rows: number; columns?: string[] }> => {
          const columns: string[] = [];
          for (const { column, check } of parts)
            if ((await countOf(client, check)) > 0) columns.push(column);
          return { table, rows: n, ...(columns.length > 0 ? { columns } : {}) };
        };
        // The last look before the first change: what runs by itself is still what was looked at.
        if (!dryRun && (await this.schemaMark(client)) !== mark) throw schemaChanged();
        if (!dryRun && reachesOut) await letTriggersReachThem(client);
        for (const step of steps) {
          // Of a kept record only the rows that lose a link or a value are written.
          const planned = (step.written ?? step.rows).length;
          let changed = planned;
          let remaining: number | undefined;
          if (!dryRun) {
            try {
              if (step.sql !== undefined && planned > 0)
                changed = (await client.query(step.sql, step.params)).rowCount ?? 0;
              // The row count of a statement says nothing about triggers that undo or skip it.
              remaining =
                planned === 0
                  ? 0
                  : step.check
                    ? await countOf(client, step.check)
                    : Math.max(0, planned - changed);
            } catch (error) {
              throw isDatabaseError(error)
                ? sanitizeDbError(error, `${step.action} on "${step.table}"`)
                : error;
            }
          }
          // Stop here: the next step would fail on a key of the rows that are still there.
          if (remaining !== undefined && remaining > 0)
            throw rowsStayed([await stayed(step, remaining)], firing);
          if (changed > planned)
            throw planChanged([`${step.table} ${step.action}: ${planned} -> ${changed}`]);
          const here = done.get(step.table);
          if (here && step.sql !== undefined)
            here[step.action === 'delete' ? 'deleted' : 'updated'] += changed;
          const report: StepReport = {
            table: step.table,
            action: step.action,
            rows: step.written ? step.rows.length : changed,
            columns: step.columns,
            ...(step.written && step.written.length < step.rows.length
              ? { changed: step.written.length }
              : {}),
          };
          if (step.reason !== undefined) report.reason = step.reason;
          if (remaining !== undefined) report.remaining = remaining;
          // The person herself stays because other rows need her: this is no finished deletion.
          if (!dryRun && needed && step.table === subjectTable && step.action === 'delete')
            report.remaining = 1;
          out.push(report);
          this.log({
            type: 'step',
            operation: mode,
            table: step.table,
            action: step.action,
            rows: changed,
            dryRun,
          });
        }
        if (onlyPlanned) {
          // Deferred triggers run now; then every row of the plan has to be gone or changed.
          if (!this.sql.other) await client.query('SET CONSTRAINTS ALL IMMEDIATE');
          const left: { table: string; rows: number; columns?: string[] }[] = [];
          for (const step of steps) {
            if (!step.check || step.rows.length === 0) continue;
            const still = await countOf(client, step.check);
            if (still > 0) left.push(await stayed(step, still));
          }
          if (left.length > 0) throw rowsStayed(left, firing);
          const accepted = acceptedTriggerTables(config, day);
          sideEffects.push(
            ...(await onlyPlanned(
              { schema, done, effects: scope.effects, relations: around.relations },
              (table) => accepted.has(table),
              (changes) => onlyHersGone(client, large, changes),
            )),
          );
          const onTheWay = await changedOnTheWay?.();
          if (onTheWay && onTheWay.refused.length > 0) throw recordChanged(onTheWay.refused);
          for (const one of onTheWay?.accepted ?? []) sideEffects.push(one);
        }
        // Every table this run touched is locked by now, so the same mark means nothing moved.
        if (!dryRun && (await this.schemaMark(client)) !== mark) throw schemaChanged();
        if (!dryRun && options.beforeCommit) {
          const id = server !== undefined ? await this.transactionId(client) : undefined;
          options.beforeCommit({
            subjectFound,
            complete: out.every((s) => (s.remaining ?? 0) === 0),
            ...(server !== undefined && id !== undefined ? { transaction: { server, id } } : {}),
            ...(server !== undefined && id === undefined
              ? { afterCommit: { server, id: CONFIRMED_BY_RUN } }
              : {}),
          });
        }
        return out;
      };
      mark = await this.schemaMark(client);
      const run = async (): Promise<StepReport[]> => {
        rehearsing = true;
        before = await this.lookFirst(client, work);
        rehearsing = false;
        sideEffects.length = 0;
        needed = false;
        return this.transaction(client, begin, work, () => !dryRun && !subjectFound);
      };
      const reports = await run().catch(async (error: unknown) => {
        const known = error instanceof EngineStop || error instanceof CommitUnknownError;
        if (known || (await this.schemaMark(client).catch(() => mark)) === mark) throw error;
        throw schemaChanged();
      });
      if (dryRun && (await this.schemaMark(client)) !== mark) throw schemaChanged();
      let unverified = false;
      if (!dryRun && subjectFound) {
        // Deferred triggers run inside COMMIT and can bring rows back. Children are found through
        // their parent, so a lower count than before says nothing.
        for (const [i, step] of steps.entries()) {
          const report = reports[i];
          if (!step.check || step.rows.length === 0) continue;
          // The change is committed, so a broken connection here must not look like a failed deletion.
          const query: pg.QueryConfig & { query_timeout: number } = {
            text: step.check.sql,
            values: step.check.params,
            query_timeout: this.config.connection.statementTimeoutMs + ANSWER_MARGIN_MS,
          };
          const after = await client.query<{ n: string }>(query).catch(() => undefined);
          if (!after) {
            unverified = true;
            break;
          }
          if (report)
            report.remaining = Math.max(report.remaining ?? 0, Number(after.rows[0]?.n ?? 0));
        }
      }
      return {
        operation: 'delete' as const,
        ...(this.server !== undefined ? { server: this.server } : {}),
        ...(unverified ? { unverified } : {}),
        mode,
        dryRun,
        steps: reports,
        totalRows: changedRows(steps),
        skipped,
        subjectFound,
        uncovered,
        ...(questions.length > 0 ? { questions } : {}),
        ...(staying.length > 0 ? { staying } : {}),
        ...(facts ? { plan: facts } : {}),
        ...(retention ? { retention } : {}),
        ...(refusals.length > 0 ? { refusals } : {}),
        ...(decisions.length > 0 ? { decisions } : {}),
        ...(elsewhere.length > 0 ? { elsewhere } : {}),
        ...more,
        ...(Object.keys(this.config.unrelatedTables).length > 0
          ? { unrelated: Object.keys(this.config.unrelatedTables).sort() }
          : {}),
        ...(said.length > 0 ? { statements: said } : {}),
        ...(ran.length > 0 ? { ran: [...ran] } : {}),
        ...(this.started.length > 0 ? { mayRun: [...this.started] } : {}),
        ...(untried.length > 0 ? { untried } : {}),
        ...(sideEffects.length > 0 ? { sideEffects } : {}),
      };
    });
  }
}
