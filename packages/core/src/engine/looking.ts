/**
 * The search for her values in rows no key gives to her, before the transaction that deletes or copies.
 *
 * The run is rehearsed once, read-only, up to the point where it has to look. Then every table is read in
 * a short transaction of its own, so nobody waits longer than one query takes. The run takes the result
 * over only when it stands at the same point with the same rows; otherwise it looks again by itself.
 *
 * What can slip in between: a row written after its table was read. That cannot close a request wrongly.
 * The same row could come a moment after COMMIT, and no search sees that one either; a request is about
 * what was there when it was looked for. What IS decided from the search is read again inside: rows a
 * person called hers are deleted only if her value is still in them, and changed tables stop the run.
 */
import { FREE_TEXT, normalizeName } from '../normalize.js';
import type pg from 'pg';
import { accountFor, type LookedAt } from './account.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { searchElsewhere } from './elsewhere.js';
import { objectPlaces } from './object-places.js';
import type { PiiColumn } from './pii.js';
import { lookInPlaces, type Places } from './places.js';
import type { RowId, RowIds } from './row-plan.js';
import type { Surroundings } from './scope.js';
import { withinTime } from './short-reads.js';
import { qt } from './sql.js';
import type { DeleteOptions, UncoveredTable } from './types.js';
import { settledUnrelated } from './unclear-rows.js';
import { guessedColumns, type Guesses } from './unnamed.js';

type Rows = ReadonlyMap<string, ReadonlySet<RowId>>;

export interface ToLook {
  catalog: Catalog;
  config: ConnectorConfig;
  /** The config for the places: a copy does not care what is kept in a deletion. */
  forPlaces: ConnectorConfig;
  around: Surroundings;
  ids: RowIds;
  subject: string;
  byTable: ReadonlyMap<string, readonly PiiColumn[]>;
  /** What the plan already says about tables it does not reach. */
  uncovered: readonly UncoveredTable[];
  /** The same for other schemas, by the names of their columns. */
  elsewhere: readonly UncoveredTable[];
  answers: NonNullable<DeleteOptions['places']>;
  /** Her rows in the tables of the plan. */
  own: Rows;
  /** Rows whose owner is clear, also in tables where none is hers. */
  known: Rows;
  forCopy: boolean;
  /** `table column` of the links that this run empties itself. */
  cut?: ReadonlySet<string>;
}

export interface Looked {
  places: Places;
  elsewhere: UncoveredTable[];
  guesses: Guesses;
  looked: LookedAt[];
  /** Tables without a row: nothing is asked about them, and they are named. */
  empty: string[];
  /** Tables with a column of texts and without a row: nobody has to read them for her name. */
  vacant: string[];
  /** When the first table was about to be read. Rows written later are not in here. */
  at: string;
  /** What is left of `searchTimeoutMs`, in ms: a second look of the same run gets no more than that. */
  left: number;
}

/** Thrown by a rehearsal at the point where it would have to look. */
export class Rehearsed extends Error {
  constructor(readonly what: ToLook) {
    super('rehearsed');
  }
}

const placesOf = (
  client: pg.Client,
  w: ToLook,
  guesses: Guesses,
  end: number,
  only?: ReadonlySet<string>,
): Promise<Places> =>
  lookInPlaces(
    client,
    w.catalog,
    w.forPlaces,
    w.uncovered,
    [...w.byTable.values()].flat(),
    w.subject,
    w.answers,
    w.known,
    guesses,
    only,
    end,
  );

/** Places that only ask a person to look. Where rows were found, there is more to say. */
const ONLY_LOOK = new Set<UncoveredTable['reason']>([
  'not_linked',
  'looks_linked',
  'free_form',
  'not_searched',
]);

/**
 * Those of these tables in which there is no row at all. The server has to say so to a role that would see
 * every row: not with row level security, without the full right to read, for a table that only divides its
 * rows among others, or when the look itself did not end.
 */
async function emptyOf(
  client: pg.Client,
  w: ToLook,
  tables: Iterable<string>,
  /** The moment the whole search of this run ends. */
  end: number,
  /** Inside the transaction of the run: a row written and not yet committed is waited for. */
  wait = false,
): Promise<string[]> {
  const { statementTimeoutMs } = w.config.connection;
  const out: string[] = [];
  for (const table of new Set(tables)) {
    const rel = w.around.relations.get(table);
    if (
      rel?.schema !== w.catalog.schema ||
      !rel.readable ||
      rel.rowSecurity ||
      rel.partition ||
      rel.root !== undefined ||
      rel.heirs.length > 0
    )
      continue;
    const at = qt(rel.schema, rel.name);
    const { other } = sqlOf(w.catalog);
    const look = (lock: boolean) =>
      withinTime(client, sqlOf(w.catalog), end, statementTimeoutMs, async (reader) => {
        if (!lock) return reader.query(`SELECT 1 FROM ${at} LIMIT 1`);
        if (other) return { rowCount: (await other.emptyHere(reader, at)) ? 0 : 1 };
        // SHARE waits for every writer of the table; a read alone would not see what it wrote. The lock
        // is given back at once: nobody who writes there waits for the rest of this run.
        await reader.query('SAVEPOINT stonekeep_wait');
        await reader.query(`LOCK TABLE ${at} IN SHARE MODE`);
        const found = await reader.query(`SELECT 1 FROM ${at} LIMIT 1`);
        await reader.query('ROLLBACK TO SAVEPOINT stonekeep_wait');
        await reader.query('RELEASE SAVEPOINT stonekeep_wait');
        return found;
      });
    // A plan and a copy read in a transaction that may not lock so (25006), and a role may lack the right
    // to (42501): they read what is committed.
    const row = await look(wait).catch((error: unknown) => {
      if (['25006', '42501'].includes((error as { code?: string }).code ?? '')) return look(false);
      throw error;
    });
    if (row?.rowCount === 0) out.push(table);
  }
  return out.sort();
}

/** Tables that were not read for lack of time. */
const lateOf = (open: readonly UncoveredTable[]): Set<string> =>
  new Set(open.filter((u) => u.reason === 'not_searched' && u.why === 'time').map((u) => u.table));

/**
 * Nobody can say "there is nothing of hers here" about a table that was not read for lack of time. So nothing
 * else is asked about it, unless rows of hers were found there.
 */
function onlyTime(open: readonly UncoveredTable[]): UncoveredTable[] {
  const late = lateOf(open);
  return open.filter(
    (u) => !late.has(u.table) || u.reason === 'not_searched' || u.rows !== undefined,
  );
}

/** A table whose columns were read before the time ended, but not the rows found there, was not searched. */
function withoutLate(looked: readonly LookedAt[], open: readonly UncoveredTable[]): LookedAt[] {
  const late = new Set(open.filter((u) => u.why === 'time').map((u) => u.table));
  return looked.map((t) =>
    late.has(t.table)
      ? {
          ...t,
          columns: t.columns.map((c) =>
            c.state === 'searched' ? { ...c, state: 'open' as const } : c,
          ),
        }
      : t,
  );
}

/** Tables outside the plan with rows that this role may not see; those of the plan are named by the plan. */
const blindTables = (w: ToLook): string[] =>
  [...w.around.relations].flatMap(([table, rel]) => {
    const info = w.catalog.tables.get(table);
    return rel.rowSecurity &&
      rel.schema === w.catalog.schema &&
      !rel.partition &&
      !rel.extension &&
      info !== undefined &&
      !w.own.has(table) &&
      table !== w.config.subject.table &&
      w.config.tables[table]?.exclude !== true &&
      !settledUnrelated(w.config, table, info.columns)
      ? [table]
      : [];
  });

export async function lookEverywhere(
  client: pg.Client,
  given: ToLook,
  /** One moment for all tables, of every schema: whatever is not read by then is named. */
  end: number = Date.now() + given.config.connection.searchTimeoutMs,
  /** Inside the transaction of the run. See `emptyOf`. */
  wait = false,
): Promise<Looked> {
  const at = new Date().toISOString();
  // The settings of an extension are no data of the shop; what is found in them is named all the same.
  const w: ToLook = {
    ...given,
    uncovered: given.uncovered.filter(
      (u) =>
        given.around.relations.get(u.table)?.extension !== true ||
        !['not_linked', 'free_form'].includes(u.reason),
    ),
  };
  const guesses = await guessedColumns(
    client,
    w.catalog,
    w.config,
    w.ids,
    w.own,
    w.subject,
    w.byTable,
    end,
    w.cut,
  );
  const places = await placesOf(client, w, guesses, end);
  const far = await searchElsewhere(
    client,
    w.around,
    w.catalog,
    w.config,
    guesses.pattern,
    w.elsewhere,
    new Set([...w.own.keys(), w.config.subject.table]),
    w.forCopy,
    end,
    guesses.late,
  );
  // What may be hers or somebody else's is named there as well.
  for (const [why, hers, names] of [
    ['her_rows', guesses.maybe, undefined],
    ['same_value', guesses.common, undefined],
    ['same_name', undefined, guesses.names.length > 0 ? guesses.names : undefined],
  ] as const) {
    if (hers === undefined && names === undefined) continue;
    const more = await searchElsewhere(
      client,
      w.around,
      w.catalog,
      w.config,
      hers,
      [],
      new Set([...w.own.keys(), w.config.subject.table]),
      w.forCopy,
      end,
      guesses.late,
      guesses.pattern,
      names,
    );
    for (const u of more.open) {
      if (u.why === 'time' && !far.open.some((x) => x.table === u.table && x.why === 'time'))
        far.open.push({ table: u.table, reason: 'not_searched', why: 'time' });
      // Whatever else is open there, the first search has said it.
      if (u.rows === undefined || u.settled) continue;
      const { table, columns = [], rows } = u;
      far.open.push({ table, reason: 'not_searched', why, rows, columns });
      for (const c of columns) far.searched.get(table)?.delete(c);
    }
  }
  places.open = onlyTime(places.open);
  const late = lateOf(places.open);
  const empty = await emptyOf(
    client,
    w,
    places.open
      .filter((u) => ONLY_LOOK.has(u.reason) && u.rows === undefined && !late.has(u.table))
      .map((u) => u.table),
    end,
    wait,
  );
  places.open = places.open.filter((u) => !empty.includes(u.table));
  // Large objects are of PostgreSQL alone; a BLOB of MySQL is in its row and searched there.
  const objects = sqlOf(w.catalog).other
    ? []
    : await objectPlaces(client, w.around, w.config, w.known, end);
  // A statement about the whole place, as for a table on another server.
  const unsaid = objects.filter(
    (u) =>
      !settledUnrelated(
        w.config,
        u.table,
        w.around.stored.get(u.table)?.fields ?? w.around.relations.get(u.table)?.fields ?? [],
      ),
  );
  const searched = new Map<string, ReadonlySet<string>>([
    ...guesses.searched,
    ...far.searched,
    ...empty.map((t) => {
      const columns = w.catalog.tables.get(t)?.columns ?? [];
      return [t, new Set(columns.map((c) => c.name))] as const;
    }),
  ]);
  // A role that row level security keeps rows from reads the table without an error and finds nothing.
  const blind = new Set(blindTables(w));
  places.notFound = places.notFound.filter((p) => !blind.has(p.table));
  // One line for the table: that rows are hidden says more than that nobody knows what it is.
  places.open = places.open.filter(
    (u) => !blind.has(u.table) || u.rows !== undefined || u.reason !== 'not_linked',
  );
  for (const table of blind) places.open.push({ table, reason: 'not_readable', rowsHidden: true });
  const left = Math.max(0, end - Date.now());
  const all = await accountFor(client, w, searched, [...places.open, ...far.open, ...unsaid]);
  const elsewhere = [...far.open, ...unsaid, ...all.left];
  return {
    guesses,
    places,
    elsewhere,
    looked: withoutLate(all.looked, places.open).map((t) =>
      blind.has(t.table)
        ? {
            ...t,
            columns: t.columns.map((c) =>
              c.state === 'searched' ? { ...c, state: 'open' as const } : c,
            ),
          }
        : t,
    ),
    empty,
    vacant: await emptyOf(
      client,
      w,
      [...w.catalog.tables.values()]
        .filter((t) => t.columns.some((c) => FREE_TEXT.test(normalizeName(c.name))))
        .map((t) => t.name),
      end,
    ),
    at,
    left,
  };
}

const rowsOf = (rows: Rows): unknown[] =>
  [...rows]
    .map(([t, list]) => [t, [...list].sort()])
    .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
/** The same tables, the same rows of hers, the same questions: then the same answers hold. */
const point = (w: ToLook): string =>
  JSON.stringify([
    w.uncovered,
    w.elsewhere,
    rowsOf(w.own),
    rowsOf(w.known),
    [...w.catalog.tables.values()].map((t) => [t.name, t.columns.map((c) => [c.name, c.udtName])]),
  ]);

/**
 * Takes an earlier search over, or looks now. Rows a person called hers are always read now. Both looks of a
 * run have one limit together; the plan that is made between them does not count.
 */
export async function takeOver(
  client: pg.Client,
  w: ToLook,
  before: { what: ToLook; result: Looked } | undefined,
): Promise<Looked> {
  if (before === undefined) return lookEverywhere(client, w, undefined, true);
  const end = Date.now() + before.result.left;
  if (point(before.what) !== point(w)) return lookEverywhere(client, w, end, true);
  // No row of hers has changed, but a table without one may have got it since.
  const { empty } = before.result;
  if ((await emptyOf(client, w, empty, end, true)).length < empty.length)
    return lookEverywhere(client, w, end, true);
  const certain = new Set(w.answers.filter((a) => a.answer === 'hers').map((a) => a.table));
  if (certain.size === 0) return before.result;
  const { guesses, places } = before.result;
  const now = await placesOf(client, w, { ...guesses, checked: new Map() }, end, certain);
  const others = <T extends { table: string }>(list: readonly T[]): T[] =>
    list.filter((x) => !certain.has(x.table));
  const open = [
    ...others(places.open),
    ...onlyTime(now.open).filter((u) => !empty.includes(u.table)),
  ];
  return {
    ...before.result,
    looked: withoutLate(before.result.looked, open),
    places: {
      open,
      hers: now.hers,
      notFound: [...others(places.notFound), ...now.notFound],
      judged: [...others(places.judged), ...now.judged],
      asked: new Map([
        ...[...(places.asked ?? [])].filter(([t]) => !certain.has(t)),
        ...(now.asked ?? []),
      ]),
    },
  };
}
