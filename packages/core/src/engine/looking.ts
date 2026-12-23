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
import type pg from 'pg';
import { accountFor, type LookedAt } from './account.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { searchElsewhere } from './elsewhere.js';
import type { PiiColumn } from './pii.js';
import { lookInPlaces, type Places } from './places.js';
import type { RowId, RowIds } from './row-plan.js';
import type { Surroundings } from './scope.js';
import type { DeleteOptions, UncoveredTable } from './types.js';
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
}

export interface Looked {
  places: Places;
  elsewhere: UncoveredTable[];
  guesses: Guesses;
  looked: LookedAt[];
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

/**
 * Nobody can say "there is nothing of hers here" about a table that was not read for lack of time. So nothing
 * else is asked about it, unless rows of hers were found there.
 */
function onlyTime(open: readonly UncoveredTable[]): UncoveredTable[] {
  const late = new Set(
    open.filter((u) => u.reason === 'not_searched' && u.why === 'time').map((u) => u.table),
  );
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

export async function lookEverywhere(
  client: pg.Client,
  given: ToLook,
  /** One moment for all tables, of every schema: whatever is not read by then is named. */
  end: number = Date.now() + given.config.connection.searchTimeoutMs,
): Promise<Looked> {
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
  places.open = onlyTime(places.open);
  const searched = new Map<string, ReadonlySet<string>>([...guesses.searched, ...far.searched]);
  const left = Math.max(0, end - Date.now());
  const all = await accountFor(client, w, searched, [...places.open, ...far.open]);
  return {
    guesses,
    places,
    elsewhere: [...far.open, ...all.left],
    looked: withoutLate(all.looked, places.open),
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
  if (before === undefined) return lookEverywhere(client, w);
  const end = Date.now() + before.result.left;
  if (point(before.what) !== point(w)) return lookEverywhere(client, w, end);
  const certain = new Set(w.answers.filter((a) => a.answer === 'hers').map((a) => a.table));
  if (certain.size === 0) return before.result;
  const { guesses, places } = before.result;
  const now = await placesOf(client, w, { ...guesses, checked: new Map() }, end, certain);
  const others = <T extends { table: string }>(list: readonly T[]): T[] =>
    list.filter((x) => !certain.has(x.table));
  const open = [...others(places.open), ...onlyTime(now.open)];
  return {
    ...before.result,
    looked: withoutLate(before.result.looked, open),
    places: {
      open,
      hers: now.hers,
      notFound: [...others(places.notFound), ...now.notFound],
      judged: [...others(places.judged), ...now.judged],
    },
  };
}
