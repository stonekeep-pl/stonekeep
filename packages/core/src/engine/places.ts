/**
 * Tables that hold an e-mail, a phone or something like the key of a person, but no link to her. Her
 * values are looked for there, so that a person is asked only where they really are.
 */
import type pg from 'pg';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import { pointsAt } from './graph.js';
import { valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf, type Dialect } from './dialect.js';
import {
  herKeyColumns,
  herKeys,
  holdsKey,
  isContact,
  keysFor,
  onlyByKey,
  otherKeys,
  saysNumbering,
} from './her-keys.js';
import {
  namesOtherTable,
  namesOwnRow,
  namesPerson,
  namesSomebody,
  personKeys,
} from './key-names.js';
import { isPersonKind, otherKinds } from './kinds.js';
import { at as tableAt, impliedKeys, widen } from './links.js';
import { andBelow, holdsPeople, rowsOfOthers, typedIn, type RowsOfOthers } from './others.js';
import { likeOf, named, same } from './own-values.js';
import { recordKind } from './ownership.js';
import type { PiiColumn } from './pii.js';
import { ROW, RowIds, type RowId } from './row-plan.js';
import { inTime, limited } from './short-reads.js';
import { q, qt } from './sql.js';
import type { PlannedStep } from './statements.js';
import {
  isOwnNumber,
  isVersionNote,
  isVersions,
  keysWithoutLink,
  settledUnrelated,
} from './unclear-rows.js';
import { noGuesses, type Guesses } from './unnamed.js';
import { hisByGuess, hisOwn, nobodysOwn } from './walls.js';
import type { DeleteOptions, DeleteResult, UncoveredTable } from './types.js';

/** The rows behind a named place, for whoever has to look into them. Never in a result. */
export const rowsOfPlace = new WeakMap<UncoveredTable, readonly RowId[]>();
/** A place that is named, with its rows. */
const withRows = (place: UncoveredTable, rows: Iterable<RowId>): UncoveredTable => {
  rowsOfPlace.set(place, [...new Set(rows)]);
  return place;
};
/** Rows that a person called not hers, by the judged or open place. Nothing of the run touches them. */
const untouched = new WeakMap<object, readonly RowId[]>();
const notHers = (
  table: string,
  column: string,
  rows: readonly RowId[],
): NonNullable<DeleteResult['judged']>[number] => {
  const one = { table, columns: [column], rows: rows.length };
  untouched.set(one, rows);
  return one;
};
export function notHersIn({ judged, open }: Places): Map<string, Set<RowId>> {
  const out = new Map<string, Set<RowId>>();
  for (const one of [...judged, ...open]) {
    const rows = untouched.get(one);
    if (rows !== undefined) noted(out, one.table, rows);
  }
  return out;
}

/** Rows of a judged place that stay because a person left them where they are (`leave`). */
const leftThere = new WeakMap<object, readonly RowId[]>();
/** For a place: the rows below it that would go with it, by table. */
const goAlong = new WeakMap<UncoveredTable, ReadonlyMap<string, readonly RowId[]>>();
/**
 * Every row about which the plan says that it stays: rows of others, of two people, of nobody, rows somebody left or
 * called not hers, and rows that still wait for an answer. A row above them that was called hers takes none of them.
 */
export function staysIn({ judged, open }: Places, waiting = true): Map<string, Set<RowId>> {
  const out = new Map<string, Set<RowId>>();
  for (const one of judged) noted(out, one.table, untouched.get(one) ?? leftThere.get(one) ?? []);
  for (const one of open)
    if (waiting || one.theirs || one.sharedKey || one.people || one.nobody || one.kinds?.length)
      noted(out, one.table, rowsOfPlace.get(one) ?? []);
  return out;
}
/** The question about a row above says how many rows below go with it, so rows that stay are no part of that count. */
export async function countBelow(
  client: pg.Client,
  catalog: Catalog,
  ids: RowIds,
  places: Places,
): Promise<void> {
  const asked = places.open.filter((u) => goAlong.has(u));
  if (asked.length === 0) return;
  const stays = await andBelow(client, catalog, ids, undefined, staysIn(places, false));
  for (const u of asked) {
    const below: { table: string; rows: number }[] = [];
    const usedBy = new Map((u.usedBy ?? []).map((x) => [x.table, { ...x }]));
    for (const [table, rows] of goAlong.get(u) ?? []) {
      const kept = rows.filter((r) => stays.get(table)?.has(r) === true).length;
      if (rows.length > kept) below.push({ table, rows: rows.length - kept });
      if (kept > 0)
        usedBy.set(table, {
          ...usedBy.get(table),
          table,
          rows: (usedBy.get(table)?.rows ?? 0) + kept,
        });
    }
    delete u.below;
    if (below.length > 0) u.below = below;
    if (usedBy.size > 0)
      u.usedBy = [...usedBy.values()].sort((a, b) => (a.table < b.table ? -1 : 1));
    goAlong.delete(u);
  }
}

export interface HersHere {
  table: string;
  rows: RowId[];
}
export interface Places {
  /** Still not settled: the request stays open. */
  open: UncoveredTable[];
  hers: HersHere[];
  notFound: NonNullable<DeleteResult['notFound']>;
  judged: NonNullable<DeleteResult['judged']>;
  /** Rows of nobody below hers that a question of `open` is about: nothing else asks about them. */
  asked?: Map<string, Set<RowId>>;
}

/**
 * Rows that a question about a value in them names already, and those of them that wait for an answer.
 * One row is in one question of a run: no other kind of question counts or asks about it again.
 */
export interface Named {
  all: Map<string, Set<RowId>>;
  open: Map<string, Set<RowId>>;
}
const noted = (to: Map<string, Set<RowId>>, table: string, rows: Iterable<RowId>): void => {
  to.set(table, new Set([...(to.get(table) ?? []), ...rows]));
};

/** Compared the way people write them: letter case and spaces do not count, nor does `+48`. */
const sameAs = (sql: Dialect) => ({
  email: (x: string) => same('mail', x, sql),
  phone: (x: string) => same('phone', x, sql),
  key: (x: string) => sql.trim(sql.asText(x)),
});
type Kind = keyof ReturnType<typeof sameAs> | 'guess';

/**
 * Which of these rows does a key give to somebody else? Her phone in the note of an order says nothing
 * about whose order it is; the key does, also over other tables and without being declared. Where a key of
 * the row itself says that it is hers (`byKey`, her comment under his post), only a second person in the
 * row or a row of somebody else below it counts. Where that key is called like the person herself (`clear`:
 * `klient_id`, not `autor_id`), rows of others below do not count either: a category with her number is hers,
 * whoever uses it, and what happens to their rows is said where somebody decides about it. `typed`: rows with nothing more than an entry of a list
 * that somebody else typed in, such as a country. They are no rows of his, and the question names the key.
 */
async function rowsOfAnother(
  client: pg.Client,
  wide: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  subject: string,
  pii: readonly PiiColumn[],
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  table: string,
  hits: ReadonlySet<RowId>,
  byKey: ReadonlySet<RowId>,
  clear: ReadonlySet<RowId>,
): Promise<{
  theirs: ReadonlySet<RowId>;
  used: ReadonlySet<RowId>;
  typed: { rows: ReadonlySet<RowId>; keys: string[] };
}> {
  const { table: person, key } = config.subject;
  const rules = new Map<string, PiiColumn[]>();
  for (const p of pii) rules.set(p.table, [...(rules.get(p.table) ?? []), p]);
  const her = await client.query<{ k: string }>(
    `SELECT ${ids.id(person)} AS k FROM ${qt(wide.schema, person)} WHERE ${q(key)} = $1`,
    [subject],
  );
  const mine = new Map(own);
  mine.set(person, new Set(her.rows.map((x) => x.k)));
  mine.set(table, new Set([...(own.get(table) ?? []), ...hits]));
  // What was decided about rows that are hers AND somebody else's says nothing about these.
  const tables = Object.fromEntries(
    Object.entries(config.tables).map(([t, x]) => [
      t,
      { ...x, sharedRows: undefined, ...(t === table ? { retain: undefined } : {}) },
    ]),
  );
  const find = (typists: boolean): Promise<RowsOfOthers> =>
    rowsOfOthers(
      client,
      wide,
      { ...config, tables },
      ids,
      mine,
      subject,
      (t) => holdsPeople(wide, config, t, rules),
      new Map(),
      new Map([[table, hits]]),
      typists,
    );
  // A row whose own column of a customer names nobody is nobody's below a row of another person as it is
  // below a row of hers: who made a category owns no order in it. A person says whose it is.
  const nobody = nobodysOwn(wide, config, table);
  const params: unknown[] = [subject];
  const unowned =
    nobody === undefined || hits.size === 0
      ? new Set<RowId>()
      : await ids.matching(
          client,
          table,
          `${ids.among(table, [...hits], params)} AND ${nobody.sql}`,
          params,
        );
  const judge = (found: RowsOfOthers): Set<RowId> => {
    const out = new Set<RowId>();
    // Not where the row itself names somebody else, and not where a row of somebody else points at it.
    const free = (row: RowId): boolean =>
      unowned.has(row) &&
      found.names.get(table)?.has(row) !== true &&
      found.holds.get(table)?.has(row) !== true;
    for (const list of [found.shared, found.follow, found.mentions])
      for (const row of list.get(table)?.keys() ?? [])
        if (hits.has(row) && !byKey.has(row) && !free(row)) out.add(row);
    for (const row of byKey)
      if (
        found.names.get(table)?.has(row) === true ||
        (found.holds.get(table)?.has(row) === true && !clear.has(row))
      )
        out.add(row);
    return out;
  };
  const first = await find(false);
  const theirs = judge(first);
  /** Rows that rows of somebody else point at: a list of languages, and she only added entries to it. */
  const used = new Set([...theirs].filter((r) => first.holds.get(table)?.has(r) === true));
  const keys: string[] = [];
  for (let next = [table], seen = new Set(next); next.length > 0;) {
    for (const t of next)
      for (const { name } of wide.tables.get(t)?.columns ?? [])
        if (typedIn(wide, config, mine, t, name)) keys.push(`${t}.${name}`);
    next = [
      ...new Set(wide.foreignKeys.filter((k) => next.includes(k.table)).map((k) => k.refTable)),
    ].filter((t) => t !== person && !seen.has(t));
    seen = new Set([...seen, ...next]);
  }
  const all = keys.length > 0 && theirs.size < hits.size ? judge(await find(true)) : theirs;
  return { theirs, used, typed: { rows: new Set([...all].filter((r) => !theirs.has(r))), keys } };
}

export const nowhere = (): Places => ({ open: [], hers: [], notFound: [], judged: [] });

/**
 * What a person said about one kind of rows of a column: the rows of other people in it (`theirs`), the
 * rows with a number of two people (`shared`), or the rest. Each kind has a question of its own, and the
 * answer to one says nothing about the others. Answers that contradict each other are none.
 */
function saidOf(
  answers: NonNullable<DeleteOptions['places']>,
  table: string,
  column: string,
  about: 'theirs' | 'shared' | 'side' | 'rest',
): 'hers' | 'not_hers' | 'leave' | undefined {
  const all = answers.filter((a) => a.table === table && a.column === column);
  if (about === 'theirs') return all.some((a) => a.answer === 'leave') ? 'leave' : undefined;
  const kind = (a: (typeof all)[number]): typeof about =>
    a.shared === true ? 'shared' : a.side === true ? 'side' : 'rest';
  const said = new Set(
    all.filter((a) => a.answer !== 'leave' && kind(a) === about).map((a) => a.answer),
  );
  return said.size === 1 ? [...said][0] : undefined;
}

/**
 * Of these rows, taken as hers for a moment, those that concern somebody else: a key of their own names
 * him, declared or not and whatever it is called (`autor_id`, `od_id`), or they also hang below a row of
 * his. The same look the plan takes at her own rows (`rowsOfOthers`), so that an answer "hers" about a
 * place can take no more than the plan could.
 */
async function concernOthers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  subject: string,
  pii: readonly PiiColumn[],
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  /** Rows above them that are taken as hers too. */
  above: ReadonlyMap<string, ReadonlySet<RowId>>,
  rows: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<Map<string, Set<RowId>>> {
  const out = new Map<string, Set<RowId>>();
  if (![...rows.values()].some((l) => l.size > 0)) return out;
  const { table: person, key } = config.subject;
  const rules = new Map<string, PiiColumn[]>();
  for (const p of pii) rules.set(p.table, [...(rules.get(p.table) ?? []), p]);
  const her = await client.query<{ k: string }>(
    `SELECT ${ids.id(person)} AS k FROM ${qt(catalog.schema, person)} WHERE ${q(key)} = $1`,
    [subject],
  );
  const mine = new Map(own);
  mine.set(person, new Set(her.rows.map((x) => x.k)));
  for (const list of [above, rows])
    for (const [t, l] of list) mine.set(t, new Set([...(mine.get(t) ?? []), ...l]));
  // What was decided about rows that are hers AND somebody else's says nothing about these.
  const tables = Object.fromEntries(
    Object.entries(config.tables).map(([t, x]) => [t, { ...x, sharedRows: undefined }]),
  );
  const found = await rowsOfOthers(
    client,
    catalog,
    { ...config, tables },
    ids,
    mine,
    subject,
    (t) => holdsPeople(catalog, config, t, rules),
    new Map(),
    rows,
  );
  for (const list of [found.shared, found.follow, found.mentions, found.his, found.names])
    for (const [t, l] of list)
      for (const r of l.keys())
        if (rows.get(t)?.has(r) === true) out.set(t, (out.get(t) ?? new Set<RowId>()).add(r));
  return out;
}

/**
 * Rows that point at rows of hers and whose own column of a customer names nobody: a guest order in a
 * category she made, an order without a customer at her address. Nobody's until a person says whose; the
 * answer is given for the column that points at her row.
 */
export async function nobodyBelow(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  answers: NonNullable<DeleteOptions['places']>,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  out: Places,
  limitedTo: ReadonlySet<string> | undefined,
  /** Rows that a question about a value in them names: they get no second question here. */
  spoken?: Named,
): Promise<void> {
  const person = config.subject.table;
  const sql = sqlOf(catalog);
  let ids: RowIds | undefined;
  // Read once: every table and every level below asks for the same links.
  const links = [...catalog.foreignKeys, ...impliedKeys(catalog, config)];
  // What a person called hers has rows of nobody below it too, and so on down: asked level by level.
  const hers = new Map([...own].map(([t, rows]) => [t, new Set(rows)]));
  const done = new Set<string>();
  const level = async (): Promise<boolean> => {
    let grown = false;
    for (const table of [...catalog.tables.keys()].sort()) {
      const settings = config.tables[table];
      if (table === person || limitedTo?.has(table) === false) continue;
      if (settings?.exclude === true || settings?.owner !== undefined) continue;
      // Also over a link that only the config knows, and over a column that points at her row by its name
      // alone: "delete them with her rows" is an answer about these rows, not about a key.
      const above = links.filter(
        (fk) =>
          fk.table === table &&
          fk.refTable !== person &&
          fk.refTable !== table &&
          (hers.get(fk.refTable)?.size ?? 0) > 0,
      );
      if (above.length === 0) continue;
      const nobody = nobodysOwn(catalog, config, table);
      if (nobody === undefined) continue;
      ids ??= await RowIds.read(client, catalog);
      for (const fk of above) {
        const column = fk.columns.at(-1) ?? '';
        const said = saidOf(answers, table, column, 'rest');
        const taken = said === 'hers' && settings?.retain === undefined;
        // Only "hers" adds rows to look below, so everything else is found once, at the end.
        if (!taken && done.has(`${table} ${column} ${fk.refTable}`)) continue;
        const params: unknown[] = [subject];
        const parents = ids.among(fk.refTable, [...(hers.get(fk.refTable) ?? [])], params);
        const found = await ids.matching(
          client,
          table,
          `coalesce(${pointsAt(catalog.schema, fk, parents)}, false) AND ${nobody.sql}`,
          params,
        );
        const free = [...found].filter((r) => hers.get(table)?.has(r) !== true);
        const rows = free.filter((r) => spoken?.all.get(table)?.has(r) !== true);
        // Asked about already, by the value in them: nothing else asks about these rows.
        const waiting = free.filter((r) => spoken?.open.get(table)?.has(r) === true);
        if (waiting.length > 0) noted((out.asked ??= new Map()), table, waiting);
        if (rows.length === 0) continue;
        if (taken) {
          out.hers.push({ table, rows });
          hers.set(table, new Set([...(hers.get(table) ?? []), ...rows]));
          grown = true;
          continue;
        }
        if (!last) continue;
        done.add(`${table} ${column} ${fk.refTable}`);
        if (said === 'not_hers' || saidOf(answers, table, column, 'theirs') === 'leave')
          out.judged.push(
            said === 'not_hers'
              ? notHers(table, column, rows)
              : { table, columns: [column], rows: rows.length },
          );
        else {
          // An answer about the copy given for another column of these rows (their text) decided them
          // once. It must not stop deciding in silence.
          const savedCopy = (settings?.copyRows ?? [])
            .map((c) => c.column)
            .filter((c) => !nobody.columns.includes(c));
          out.asked ??= new Map();
          out.asked.set(table, new Set([...(out.asked.get(table) ?? []), ...rows]));
          // A row that names no customer but holds the address or the phone of ANOTHER one is most
          // likely his: the question has to say so before anybody calls these rows hers.
          const { table: person, key } = config.subject;
          const contacts = (t: string): string[] =>
            (catalog.tables.get(t)?.columns ?? [])
              .filter(
                (c) => isContact(c.name) && /^(?:text|varchar|bpchar|citext)$/.test(c.udtName),
              )
              .map((c) => c.name);
          const [theirs, here] = [contacts(person), contacts(table)];
          let contactOfOther = 0;
          if (theirs.length > 0 && here.length > 0) {
            const values: unknown[] = [subject];
            const among = ids.among(table, rows, values);
            const at = qt(catalog.schema, table);
            const same = here.flatMap((c) =>
              theirs.map((o) =>
                sql.inSelect(`lower(${sql.trim(sql.asText(`${at}.${q(c)}`))})`, [
                  {
                    value: `lower(${sql.trim(sql.asText(`o.${q(o)}`))})`,
                    from: `${qt(catalog.schema, person)} o WHERE NOT (o.${q(key)} = $1)`,
                  },
                ]),
              ),
            );
            // A count comes back as text from some drivers.
            const r = await client.query<{ n: number | string }>(
              `SELECT ${sql.toInt('count(*)')} AS n FROM ${at} WHERE ${among} AND (${same.join(' OR ')})`,
              values,
            );
            contactOfOther = Number(r.rows[0]?.n ?? 0);
          }
          const one: UncoveredTable = {
            table,
            reason: 'looks_linked',
            columns: [column],
            rows: rows.length,
            nobody: {
              parent: fk.refTable,
              columns: nobody.columns,
              ...(savedCopy.length > 0 ? { savedCopy } : {}),
              ...(contactOfOther > 0 ? { contactOfOther } : {}),
            },
          };
          rowsOfPlace.set(one, rows);
          out.open.push(one);
        }
      }
    }
    return grown;
  };
  let last = false;
  while (await level());
  last = true;
  await level();
}

export async function lookInPlaces(
  connection: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  uncovered: readonly UncoveredTable[],
  pii: readonly PiiColumn[],
  subject: string,
  answers: NonNullable<DeleteOptions['places']>,
  /** Her rows in the tables of the plan. They are known already, so only other rows are looked for. */
  own: ReadonlyMap<string, ReadonlySet<RowId>> = new Map(),
  guesses: Guesses = noGuesses,
  /** Only these tables, and nothing is said about the others. */
  limitedTo?: ReadonlySet<string>,
  /** The moment the whole search of this run ends. */
  end: number = Date.now() + config.connection.searchTimeoutMs,
): Promise<Places> {
  const sql = sqlOf(catalog);
  const SAME = sameAs(sql);
  const client = limited(connection, sql, end, config.connection.statementTimeoutMs);
  const { schema } = catalog;
  const { table: person, key } = config.subject;
  const out = nowhere();
  const isPlace = (u: UncoveredTable): boolean =>
    u.reason === 'looks_linked' || u.reason === 'not_linked';
  const guessed = new Map(guesses.found.map((g) => [g.table, g]));
  /** Where rows are named that may be hers: this says more than "nobody knows what this table is". */
  const maybe = new Set(
    guesses.notSearched.flatMap((n) => (n.rows === undefined ? [] : [n.table])),
  );
  const listed: UncoveredTable[] = [
    // Columns that can hold anything (JSON): where her value was found, that is said instead.
    ...uncovered.filter((u) =>
      guessed.has(u.table)
        ? u.reason !== 'free_form'
        : !maybe.has(u.table) || (u.reason !== 'free_form' && u.reason !== 'not_linked'),
    ),
    // What was found is never lost, whatever else is said about the table.
    ...guesses.found
      .filter((g) => !uncovered.some((u) => u.table === g.table && isPlace(u)))
      .map((g): UncoveredTable => ({
        table: g.table,
        reason: 'looks_linked',
        columns: [...g.numbers, ...g.values],
      })),
    ...guesses.notSearched
      // What was found in an index for searching is said with the rows.
      .map((n) => ({
        ...n,
        columns: n.columns?.filter(
          (c) => n.rows !== undefined || guessed.get(n.table)?.values.includes(c) !== true,
        ),
      }))
      .filter((n) => n.columns === undefined || n.columns.length > 0)
      .map(({ columns, ...n }): UncoveredTable => ({
        ...n,
        reason: 'not_searched',
        ...(columns ? { columns } : {}),
      })),
  ];
  const places = listed.filter((u) => isPlace(u) && limitedTo?.has(u.table) !== false);
  /**
   * Rows that hold another number of hers than the one their column is compared with (`otherKeys`): her
   * old id in `klient_id`, the value of her `xyz_id` in `customer_ref`. Where another person has that value
   * in the column that is compared, the row is his and nothing is said. Otherwise nobody knows: a question
   * of its own, never in one count or one answer with the rows found by the right number.
   */
  const aside = async (found: Places, spoken: Named): Promise<void> => {
    const known = await herKeys(client, catalog, config, subject);
    if (!known.some((k) => k.own !== true)) return;
    let ids: RowIds | undefined;
    const trimmed = (x: string): string => sql.trim(sql.asText(x));
    for (const [table, info] of [...catalog.tables].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const settings = config.tables[table];
      if (table === person || limitedTo?.has(table) === false || settings?.exclude === true)
        continue;
      if (settledUnrelated(config, table, info.columns)) continue;
      const wall = hisOwn(catalog, config, table);
      for (const { name: column } of info.columns) {
        // "This column never names a person" was said about the rows that held her id. A row with ANOTHER
        // number of hers in it was shown to nobody then: it is asked about all the same, or the request
        // would close over it.
        const never = settings?.notPerson.some((n) => n.column === column) === true;
        if (!guesses.riddle(table, column) && !never) continue;
        if (
          never &&
          catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column))
        )
          continue;
        // A number of hers that another row of the people has too (she was entered twice, or it is his):
        // nobody can say whose such a row is, but it is not passed over. Named, kept, and the request
        // stays open. Only a number the lists of names know: a class or a city is shared by design.
        const compared = new Set(keysFor(known, column).map((k) => k.value));
        const twice = [
          ...new Set(
            known
              .filter(
                (k) =>
                  k.own !== true &&
                  k.weak !== true &&
                  k.shared !== undefined &&
                  !compared.has(k.value),
              )
              .map((k) => k.value),
          ),
        ];
        if (twice.length > 0 && !never) {
          ids ??= await RowIds.read(client, catalog);
          const found2 = await ids.matching(
            client,
            table,
            `${sql.anyOf(trimmed(q(column)), 2)}${wall === undefined ? '' : ` AND NOT coalesce(${wall}, false)`}`,
            [subject, twice],
          );
          const rows = [...found2].filter(
            (k) => own.get(table)?.has(k) !== true && spoken.all.get(table)?.has(k) !== true,
          );
          if (rows.length > 0 && saidOf(answers, table, column, 'shared') === 'not_hers')
            found.judged.push(notHers(table, column, rows));
          else if (rows.length > 0)
            found.open.push(
              withRows(
                {
                  table,
                  reason: 'looks_linked',
                  sharedKey: true,
                  columns: [column],
                  rows: rows.length,
                },
                rows,
              ),
            );
        }
        const others = otherKeys(known, column);
        if (others.length === 0) continue;
        const first = [...new Set(keysFor(known, column).map((k) => k.column))];
        const params: unknown[] = [subject, [...new Set(others.map((k) => k.value))]];
        const his =
          first.length === 0
            ? 'false'
            : `EXISTS (SELECT 1 FROM ${qt(schema, person)} o WHERE NOT (o.${q(key)} = $1) AND (${first
                .map((c) => sql.eq(trimmed(`o.${q(c)}`), trimmed(`c.${q(column)}`)))
                .join(' OR ')}))`;
        // A name that says which numbering it holds settles it: the row is his. Any other name does not.
        const clear = saysNumbering(column);
        // Another column of the row that names a customer says whose it is. Where this column is the only
        // one, "his by the id" is just one of the two readings.
        const alone =
          personKeys(catalog, person, table).length === 0 &&
          keysWithoutLink(catalog, config, table).every((c) => c === column);
        const walled =
          wall === undefined
            ? ''
            : ` AND NOT (coalesce(${wall}, false)${alone && !clear ? ` AND NOT ${his}` : ''})`;
        // In which columns of the people another person has the value of the row: it may be his number.
        const numbers = herKeyColumns(catalog, config).map((c) => c.name);
        const also = numbers
          .map(
            (c, i) =>
              // Not a search of the people for every row: the set is read once, and the server hashes it.
              `, ${sql.yesNo(
                sql.inSelect(trimmed(`c.${q(column)}`), [
                  {
                    value: trimmed(`o.${q(c)}`),
                    from: `${qt(schema, person)} o WHERE NOT (o.${q(key)} = $1)`,
                  },
                ]),
              )} AS a${i}`,
          )
          .join('');
        const r = await client.query<{ k: string; v: string; h: string } & Record<string, string>>(
          `SELECT c.${ROW} AS k, ${trimmed(`c.${q(column)}`)} AS v, ${sql.yesNo(his)} AS h${also}
             FROM (SELECT ${(ids ??= await RowIds.read(client, catalog)).id(table)} AS ${ROW}, ${sql.other ? `${qt(schema, table)}.*` : '*'} FROM ${qt(schema, table)}) c
            WHERE ${sql.anyOf(trimmed(`c.${q(column)}`), 2)}${clear ? ` AND NOT ${his}` : ''}${walled}`,
          params,
        );
        const all = r.rows.filter(
          (x) => own.get(table)?.has(x.k) !== true && spoken.all.get(table)?.has(x.k) !== true,
        );
        const from = (list: typeof all): string[] =>
          [
            ...new Set(
              others.filter((k) => list.some((x) => x.v === k.value)).map((k) => k.column),
            ),
          ].sort();
        const both = never ? [] : all.filter((x) => x.h === 'true');
        if (both.length > 0 && saidOf(answers, table, column, 'shared') === 'not_hers')
          found.judged.push(
            notHers(
              table,
              column,
              both.map((x) => x.k),
            ),
          );
        else if (both.length > 0)
          found.open.push(
            withRows(
              {
                table,
                reason: 'looks_linked',
                sharedKey: true,
                columns: [column],
                rows: both.length,
                numbering: { hers: from(both), his: first },
              },
              both.map((x) => x.k),
            ),
          );
        const rest = all.filter((x) => x.h !== 'true');
        // One question for the rows that match through ONE column of hers: an answer about her old id
        // says nothing about the rows with her id.
        const groups = from(rest)
          .map((name) => {
            const values = new Set(others.filter((k) => k.column === name).map((k) => k.value));
            return { name, values };
          })
          .map(({ name, values }, i, list) => ({
            name,
            rows: rest.filter(
              (x) => values.has(x.v) && !list.slice(0, i).some((g) => g.values.has(x.v)),
            ),
          }))
          .filter((g) => g.rows.length > 0);
        const sides = answers.filter(
          (a) =>
            a.table === table && a.column === column && a.side === true && a.answer !== 'leave',
        );
        const several = groups.length > 1;
        for (const { name, rows } of groups) {
          const fit = new Set(
            sides
              .filter((a) => a.from === name || (a.from === undefined && !several))
              .map((a) => a.answer),
          );
          const said = fit.size === 1 ? [...fit][0] : undefined;
          const list = rows.map((x) => x.k);
          const alsoHis = numbers.filter((_, i) => rows.some((x) => x[`a${i}`] === 'true'));
          if (said === 'hers' && settings?.retain === undefined)
            found.hers.push({ table, rows: list });
          else if (said === 'not_hers') found.judged.push(notHers(table, column, list));
          else {
            const one: UncoveredTable = {
              table,
              reason: 'looks_linked',
              columns: [column],
              rows: list.length,
              side: {
                from: [name],
                ...(alsoHis.length > 0 ? { alsoHis } : {}),
                ...(never ? { never: true as const } : {}),
                ...(several ? { several: true as const } : {}),
                ...(several && sides.some((a) => a.from === undefined)
                  ? { short: true as const }
                  : {}),
              },
            };
            rowsOfPlace.set(one, list);
            found.open.push(one);
          }
        }
      }
    }
  };
  /** With the rows below hers that name nobody; out of time, they are not passed over. */
  const withNobody = async (found: Places, spoken: Named): Promise<Places> => {
    const here = nowhere();
    const done = await inTime(async () => {
      await aside(here, spoken);
      // What a person called hers in this run is above such rows too: her language, and an order
      // without a customer in it.
      const above = new Map([...own].map(([t, rows]) => [t, new Set(rows)]));
      for (const { table, rows } of found.hers)
        above.set(table, new Set([...(above.get(table) ?? []), ...rows]));
      await nobodyBelow(client, catalog, config, subject, answers, above, here, limitedTo, spoken);
      return here;
    });
    if (done === undefined) {
      if (!found.open.some((u) => u.why === 'time'))
        found.open.push({ table: person, reason: 'not_searched', why: 'time' });
      return found;
    }
    for (const one of done.open) {
      // One question for the rows of a column that name two people, whichever way round.
      const same = found.open.findIndex(
        (u) =>
          one.numbering !== undefined &&
          u.numbering !== undefined &&
          u.table === one.table &&
          u.columns?.join() === one.columns?.join(),
      );
      const before = found.open[same];
      if (before?.numbering === undefined || one.numbering === undefined) found.open.push(one);
      else {
        const merged: UncoveredTable = {
          ...before,
          rows: (before.rows ?? 0) + (one.rows ?? 0),
          numbering: {
            hers: [...new Set([...before.numbering.hers, ...one.numbering.hers])],
            his: [...new Set([...before.numbering.his, ...one.numbering.his])],
          },
        };
        withRows(merged, [...(rowsOfPlace.get(before) ?? []), ...(rowsOfPlace.get(one) ?? [])]);
        found.open[same] = merged;
      }
    }
    for (const one of done.hers) found.hers.push(one);
    for (const one of done.judged) found.judged.push(one);
    if (done.asked !== undefined) found.asked = done.asked;
    return found;
  };
  const spoken: Named = { all: new Map(), open: new Map() };
  if (places.length === 0)
    return withNobody(
      { ...out, open: listed.filter((u) => limitedTo?.has(u.table) !== false) },
      spoken,
    );
  /** Rows of hers may be there, or not: nobody knows. Said once for each table. */
  const outOfTime = (table: string): void => {
    if (![...listed, ...out.open].some((u) => u.table === table && u.why === 'time'))
      out.open.push({ table, reason: 'not_searched', why: 'time' });
  };
  const isText = (table: string, column: string): boolean => {
    const info = catalog.tables.get(table)?.columns.find((c) => c.name === column);
    return info !== undefined && valueKind(info) === 'text';
  };
  const of = (table: string, rule: string): string[] =>
    pii
      .filter((p) => p.table === table && p.rule === rule && isText(table, p.column))
      .map((p) => p.column);

  const values: { kind: Kind; value: string }[] = [];
  const begun = await inTime(async () => {
    const wide = await widen(client, catalog, config);
    const [ids, known] = [
      await RowIds.read(client, wide),
      await herKeys(client, catalog, config, subject),
    ];
    for (const kind of ['email', 'phone'] as const)
      for (const column of of(person, kind)) {
        // Asked already, with everything else about the table of people in one read.
        const before = guesses.checked.get(
          named({ column, kind: kind === 'email' ? 'mail' : kind }),
        );
        if (before) {
          for (const { is, shared } of before)
            values.push({ kind, value: !shared && is.length >= 5 ? is : '' });
          continue;
        }
        const r = await client.query<{ v: string | null; n: string }>(
          `SELECT DISTINCT ${SAME[kind](`p.${q(column)}`)} AS v,
                ${sql.text(`(SELECT count(*) FROM ${qt(schema, person)} o WHERE ${sql.same(SAME[kind](`o.${q(column)}`), SAME[kind](`p.${q(column)}`))} AND ${sql.differs(`o.${q(key)}`, `p.${q(key)}`)})`)} AS n
           FROM ${qt(schema, person)} p WHERE p.${q(key)} = $1`,
          [subject],
        );
        for (const { v, n } of r.rows)
          // A value of two people says nothing about whose a row is.
          if (v !== null && v.length >= 5 && n === '0') values.push({ kind, value: v });
          else if (v !== null && v !== '') values.push({ kind, value: '' });
      }
    return { wide, ids, known };
  });
  if (begun === undefined) {
    for (const u of listed)
      if (places.includes(u)) outOfTime(u.table);
      else if (limitedTo?.has(u.table) !== false) out.open.push(u);
    return out;
  }
  const { wide, ids, known } = begun;

  /** Everything that is said about one table. Out of time on the way, none of it counts. */
  const lookAt = async (place: UncoveredTable, out: Places, seen: Named): Promise<void> => {
    const { table } = place;
    const planned = own.get(table);
    const keys = (catalog.tables.get(table)?.columns ?? [])
      .map((c) => c.name)
      .filter(
        (c) =>
          ((namesSomebody(c, person) &&
            !namesOtherTable(catalog, c, person) &&
            !namesOwnRow(catalog, table, c, person) &&
            !isVersionNote(catalog, config, table, c)) ||
            // Versions of the card of a person carry her key under its own name.
            (c === key && isVersions(catalog, config, table)) ||
            catalog.unclear?.some(
              (k) => k.table === table && k.column === c && k.refTable === person,
            ) === true) &&
          !of(table, 'email').includes(c) &&
          config.tables[table]?.notPerson.some((n) => n.column === c) !== true &&
          !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c)),
      );
    // A number of several kinds of things that leads elsewhere than to a person: nothing to compare.
    if (place.kinds !== undefined && place.columns?.some((c) => keys.includes(c)) !== true) {
      out.open.push(place);
      return;
    }
    const look: { column: string; kind: Kind }[] = [
      ...keys.map((column) => ({ column, kind: 'key' as const })),
      ...(planned ? [] : of(table, 'email')).map((column) => ({ column, kind: 'email' as const })),
      ...(planned ? [] : of(table, 'phone')).map((column) => ({ column, kind: 'phone' as const })),
    ].filter(({ kind, column }) =>
      kind === 'key' ? keysFor(known, column).length > 0 : values.some((v) => v.kind === kind),
    );
    const { numbers: riddles = [], values: telling = [] } = guessed.get(table) ?? {};
    look.push(
      ...[...new Set([...riddles, ...telling])]
        .filter((c) => !look.some((l) => l.column === c))
        .map((column) => ({ column, kind: 'guess' as const })),
    );
    /**
     * A column with the name of a key that nothing could be compared with, or nothing of its kind: a
     * number that people write beside people who have only an id. Nothing found there is not "not there".
     */
    const blind = keys.filter((c) => keysFor(known, c).length === 0 || onlyByKey(known, c));
    // A clear key of the same table says whose its rows are.
    if (
      planned &&
      (blind.length === 0 || personKeys(catalog, person, table).length > 0) &&
      look.length === 0
    )
      return;
    // A shared value cannot be looked for: nobody could say whose the rows are.
    const othersHave = look
      .filter(({ kind }) => values.some((v) => v.kind === kind && v.value === ''))
      .map((l) => l.column);
    if (look.length === 0 || othersHave.length > 0) {
      out.open.push(othersHave.length > 0 ? { ...place, othersHave } : place);
      return;
    }
    /**
     * The second numbers of people that a column without a clear name may hold as well as their ids: her
     * id 2 in `customer_ref` is his `nr_klienta` 2 too.
     */
    const hisSecond = (column: string): string[] => {
      const first = new Set(keysFor(known, column).map((k) => k.column));
      return herKeyColumns(catalog, config)
        .map((c) => c.name)
        .filter((c) => !first.has(c));
    };
    let found: { column: string; rows: RowId[]; twice: RowId[]; alike: number }[] = [];
    /** Columns where a longer text, or another value of hers, says more than the address alone. */
    const wider = new Set<string>();
    for (const { column, kind } of look) {
      const params: unknown[] = [];
      let where: string;
      /** For a key: is it also the number of somebody else, or her number written another way? */
      let marks = '';
      if (kind === 'guess') {
        where = guesses.match(table, column, params, riddles.includes(column));
        const second = riddles.includes(column) && !saysNumbering(column) ? hisSecond(column) : [];
        if (second.length > 0) {
          params.push(subject);
          const mine = `${qt(schema, table)}.${q(column)}`;
          marks = `, ${sql.yesNo(
            `EXISTS (SELECT 1 FROM ${qt(schema, person)} o WHERE NOT (o.${q(key)} = $${params.length}) AND (${second
              .map((c) => sql.eq(sql.trim(sql.asText(`o.${q(c)}`)), sql.trim(sql.asText(mine))))
              .join(' OR ')}))`,
          )} AS s`;
        }
      } else if (kind === 'key') {
        const { hers, shared, alike } = holdsKey(
          catalog,
          table,
          column,
          keysFor(known, column),
          params,
        );
        where =
          shared === 'false' && alike === 'false' ? hers : `(${hers} OR ${shared} OR ${alike})`;
        if (where !== hers)
          marks = `, ${sql.yesNo(`coalesce(${shared}, false)`)} AS s, ${sql.yesNo(`coalesce(${alike}, false)`)} AS a`;
      } else {
        params.push(values.filter((v) => v.kind === kind).map((v) => v.value));
        where = sql.anyOf(SAME[kind](q(column)), 1);
        if (kind === 'phone' && !sql.other) {
          // The costly comparison only where the digits are there at all.
          params.push(values.filter((v) => v.kind === kind).map((v) => likeOf(kind, v.value)));
          where = `CASE WHEN lower(${sql.asText(q(column))}) LIKE ANY ($2::text[]) THEN ${where} ELSE false END`;
        }
      }
      const r = await client.query<{ k: string; s?: string; a?: string }>(
        `SELECT ${ids.id(table)} AS k${marks} FROM ${qt(schema, table)} WHERE ${where}`,
        params,
      );
      const hits = new Set(r.rows.map((x) => x.k));
      // A row with ANOTHER number of hers (her uuid in `customer_ref`) is asked about apart, with the name
      // of her column (`aside`): never in one answer with the rows that hold her id. A row that its own
      // column gives to another customer stays here, where it is named as his.
      const apart = kind === 'guess' && riddles.includes(column) ? otherKeys(known, column) : [];
      if (apart.length > 0 && hits.size > 0) {
        const wall = hisOwn(catalog, config, table);
        const values: unknown[] = [subject, [...new Set(apart.map((k) => k.value))]];
        const other = await ids.matching(
          client,
          table,
          `${sql.param(1, 'text')} IS NOT NULL AND ${sql.anyOf(sql.trim(sql.asText(q(column))), 2)}${wall === undefined ? '' : ` AND NOT coalesce(${wall}, false)`}`,
          values,
        );
        for (const row of other) hits.delete(row);
      }
      const twice = new Set(r.rows.filter((x) => x.s === 'true').map((x) => x.k));
      const alike = new Set(r.rows.filter((x) => x.a === 'true').map((x) => x.k));
      if (telling.includes(column) && kind === 'guess') wider.add(column);
      else if (telling.includes(column)) {
        const more: unknown[] = [];
        const inside = await client.query<{ k: string }>(
          `SELECT ${ids.id(table)} AS k FROM ${qt(schema, table)} WHERE ${guesses.match(table, column, more, riddles.includes(column))}`,
          more,
        );
        if (inside.rows.some((x) => !hits.has(x.k))) wider.add(column);
        for (const x of inside.rows) hits.add(x.k);
      }
      const rows = [...hits].filter((k) => planned?.has(k) !== true);
      if (rows.length > 0)
        found.push({
          column,
          rows: rows.filter((k) => !twice.has(k)),
          twice: rows.filter((k) => twice.has(k)),
          alike: rows.filter((k) => alike.has(k)).length,
        });
    }
    noted(
      seen.all,
      table,
      found.flatMap((f) => [...f.rows, ...f.twice]),
    );
    const answerOf = (column: string) => saidOf(answers, table, column, 'rest');
    const answered = (column: string): boolean =>
      answers.some((a) => a.table === table && a.column === column);
    // Her number and another person's too: nobody can say whose such a row is. It is named, and it is hers
    // in no case; a person can only say that none of them is.
    const unsure = found.filter((f) => f.twice.length > 0);
    for (const { column, twice } of unsure)
      if (saidOf(answers, table, column, 'shared') === 'not_hers')
        out.judged.push(notHers(table, column, twice));
      else {
        noted(seen.open, table, twice);
        out.open.push(
          withRows(
            {
              table,
              reason: 'looks_linked',
              sharedKey: true,
              columns: [column],
              rows: twice.length,
              ...(hisSecond(column).length > 0 && riddles.includes(column) && !saysNumbering(column)
                ? {
                    numbering: {
                      hers: [...new Set(keysFor(known, column).map((k) => k.column))],
                      his: hisSecond(column),
                    },
                  }
                : {}),
            },
            twice,
          ),
        );
      }
    found = found.filter((f) => f.rows.length > 0);
    if (unsure.length > 0 && found.length === 0) return;
    if (planned && found.length === 0 && personKeys(catalog, person, table).length > 0) return;
    if (found.length === 0 && blind.length > 0) {
      out.open.push({ ...place, columns: blind });
      return;
    }
    if (found.length === 0) {
      if (!planned) out.notFound.push({ table, columns: look.map((l) => l.column) });
      return;
    }
    const mine = new Set<RowId>();
    // Her number, but perhaps not her: "hers" would be said about the rows of somebody else too.
    const kinds = new Map<string, string>();
    for (const { column } of found) {
      const kind = await otherKinds(client, catalog, table, column, person);
      if (kind !== undefined) kinds.set(column, kind);
    }
    // A link fits only a column that holds nothing but her number, in the type of that number.
    const typeOf = (column: string): string | undefined =>
      catalog.tables.get(table)?.columns.find((c) => c.name === column)?.udtName;
    const fits = (c: string): boolean =>
      (keys.includes(c) || riddles.includes(c)) &&
      !isOwnNumber(catalog, config, table, c) &&
      // A link would pass over every row that writes her number another way.
      !found.some((f) => f.column === c && f.alike > 0) &&
      // And only a column that is compared with the key of the request: `stary_id` is no key to her id.
      keysFor(known, c).some((h) => h.type === typeOf(c) && h.column === key);
    const { theirs, used, typed } =
      table === person
        ? {
            theirs: new Set<RowId>(),
            used: new Set<RowId>(),
            typed: { rows: new Set<RowId>(), keys: [] },
          }
        : await rowsOfAnother(
            client,
            wide,
            config,
            ids,
            subject,
            pii,
            own,
            table,
            new Set(found.flatMap((f) => f.rows)),
            new Set(found.filter((f) => keys.includes(f.column)).flatMap((f) => f.rows)),
            new Set(
              found
                .filter((f) => keys.includes(f.column) && namesPerson(f.column, person))
                .flatMap((f) => f.rows),
            ),
          );
    if (theirs.size > 0) {
      const stay: { column: string; rows: RowId[]; both?: true }[] = [];
      for (const f of found) {
        // A column that could be a link asks for that link. Then the plan knows these rows, and asks
        // about every one that also concerns somebody else.
        // Not where rows of others point at the rows: who added an entry to a list owns no list.
        const link = fits(f.column) && !f.rows.some((r) => used.has(r));
        if (kinds.has(f.column) || (link && !answered(f.column))) continue;
        const these = f.rows.filter((x) => theirs.has(x));
        if (these.length === 0) continue;
        f.rows = f.rows.filter((x) => !theirs.has(x));
        if (saidOf(answers, table, f.column, 'theirs') === 'leave') {
          const one = { table, columns: [f.column], rows: these.length, theirs: true as const };
          leftThere.set(one, these);
          out.judged.push(one);
        } else
          stay.push({
            column: f.column,
            rows: these,
            // The dialog would have declared the link and asked about each such row. Said to the user.
            ...(link && answerOf(f.column) === 'hers' ? { both: true } : {}),
          });
      }
      noted(
        seen.open,
        table,
        stay.flatMap((x) => x.rows),
      );
      if (stay.length > 0) {
        const one: UncoveredTable = {
          table,
          reason: 'looks_linked',
          theirs: true,
          columns: stay.map((x) => x.column),
          values: stay.map((x) => x.column),
          rows: new Set(stay.flatMap((x) => x.rows)).size,
          ...(stay.length > 1
            ? { hits: stay.map((x) => ({ column: x.column, rows: x.rows.length })) }
            : {}),
          ...(stay.some((x) => x.both)
            ? { both: stay.filter((x) => x.both).map((x) => x.column) }
            : {}),
        };
        rowsOfPlace.set(one, [...new Set(stay.flatMap((x) => x.rows))]);
        const said = stay.filter((x) => answerOf(x.column) === 'not_hers');
        if (said.length > 0)
          untouched.set(
            one,
            said.flatMap((x) => x.rows),
          );
        out.open.push(one);
      }
    }
    const kept = config.tables[table]?.retain !== undefined;
    let left = found.filter(({ column, rows }) => {
      const said = answerOf(column);
      if (rows.length === 0) return false;
      // A row of another person is hers in no case, whatever is written in it.
      const answer = said === 'hers' && (kinds.has(column) || table === person) ? undefined : said;
      if (answer === 'hers' && !kept) rows.forEach((r) => mine.add(r));
      return answer === undefined || (answer === 'hers' && kept);
    });
    if (mine.size > 0) out.hers.push({ table, rows: [...mine] });
    for (const { column, rows } of found) {
      if (answerOf(column) !== 'not_hers') continue;
      const stay = rows.filter((x) => !mine.has(x));
      if (stay.length > 0) out.judged.push(notHers(table, column, stay));
    }
    // One yes decides for the whole row, also where another column of it was left open.
    for (const l of left) if (!kept) l.rows = l.rows.filter((x) => !mine.has(x));
    left = left.filter((l) => l.rows.length > 0);
    const record = recordKind(catalog, person, table);
    const links = left.map((l) => l.column).filter((c) => !kinds.has(c) && fits(c));
    if (left.length > 0) {
      const these = new Set(left.flatMap((l) => l.rows));
      noted(seen.open, table, these);
      // Whatever is said about these rows is said about the rows that hang on them, so they are named.
      const under = await andBelow(client, catalog, ids, undefined, new Map([[table, these]]));
      // Rows of other customers among them stay whatever is answered, so they are named apart.
      const usedBy: { table: string; rows: number; guessed?: string[] }[] = [];
      const below: { table: string; rows: number }[] = [];
      const belowRows = new Map<string, readonly RowId[]>();
      const lower = new Map(
        [...under].map(([t, list]) => [
          t,
          new Set(
            [...list].filter((r) => !(t === table && these.has(r)) && own.get(t)?.has(r) !== true),
          ),
        ]),
      );
      const others = await concernOthers(
        client,
        wide,
        config,
        ids,
        subject,
        pii,
        own,
        new Map([[table, these]]),
        lower,
      );
      for (const [t, list] of [...lower].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const rows = [...list];
        const condition = hisOwn(catalog, config, t);
        const params: unknown[] = [subject];
        const walled =
          condition === undefined || rows.length === 0
            ? new Set<RowId>()
            : await ids.matching(
                client,
                t,
                `${ids.among(t, rows, params)} AND ${condition}`,
                params,
              );
        const hers = rows.filter((r) => !walled.has(r) && others.get(t)?.has(r) !== true);
        const his = rows.length - hers.length;
        const guessed = his > 0 ? hisByGuess(catalog, config, t) : [];
        if (his > 0)
          usedBy.push({ table: t, rows: his, ...(guessed.length > 0 ? { guessed } : {}) });
        if (hers.length > 0) {
          below.push({ table: t, rows: hers.length });
          belowRows.set(t, hers);
        }
      }
      const written = left.reduce((n, l) => n + l.alike, 0);
      // Which column of hers these rows were compared with, and whose number the value is as well.
      const numbered = left
        .map((l) => l.column)
        .filter((c) => keys.includes(c) || riddles.includes(c));
      const from = [
        ...new Set(numbered.flatMap((c) => keysFor(known, c).map((k) => k.column))),
      ].sort();
      // A value found as "hers alone" (her long number) may be the key of another person all the same:
      // those columns are asked too, so that no sentence says it points at her only.
      const compared = [
        ...new Set([...numbered, ...left.map((l) => l.column).filter((c) => wider.has(c))]),
      ];
      const alsoHis: string[] = [];
      if (compared.length > 0 && table !== person) {
        const numbers = herKeyColumns(catalog, config).map((c) => c.name);
        const params: unknown[] = [subject];
        const among = ids.among(table, [...these], params);
        const r = await client.query<Record<string, string | null>>(
          `SELECT ${numbers
            .map(
              (n, i) =>
                // The numbers of the other people are read once for a column of theirs and hashed: a search
                // of the people for every found row took 16 s where a million rows were looked through.
                `${sql.yesNo(
                  sql.some(
                    compared
                      .map((c) =>
                        // Without regard to case, as her number with letters is looked for (`holdsKey`).
                        sql.inSelect(`lower(${sql.trim(sql.asText(`c.${q(c)}`))})`, [
                          {
                            value: `lower(${sql.trim(sql.asText(`o.${q(n)}`))})`,
                            from: `${qt(schema, person)} o WHERE NOT (o.${q(key)} = $1)`,
                          },
                        ]),
                      )
                      .join(' OR '),
                  ),
                )} AS a${i}`,
            )
            .join(', ')} FROM ${qt(schema, table)} c WHERE ${among}`,
          params,
        );
        numbers.forEach((n, i) => {
          if (r.rows[0]?.[`a${i}`] === 'true') alsoHis.push(n);
        });
      }
      // Her key or number, whole, in a column found by value whose name does not name her.
      const unnamed: string[] = [];
      const numbers = [...new Set(known.map((k) => k.value).filter((x) => !x.includes('@')))];
      for (const c of left.map((l) => l.column))
        if (wider.has(c) && !riddles.includes(c) && !namesPerson(c, person) && numbers.length > 0) {
          const params: unknown[] = [];
          const among = ids.among(table, [...these], params);
          params.push(numbers);
          const r = await client.query<{ t: string | null }>(
            `SELECT ${sql.yesNo(sql.some(sql.eqAny(sql.trim(sql.asText(q(c))), sql.param(params.length, 'text[]'))))} AS t FROM ${qt(schema, table)} WHERE ${among}`,
            params,
          );
          if (r.rows[0]?.t === 'true') unnamed.push(c);
        }
      const one: UncoveredTable = {
        ...place,
        ...(unnamed.length > 0 ? { unnamed } : {}),
        ...(alsoHis.length > 0 || from.some((c) => c !== key)
          ? { by: { from, ...(alsoHis.length > 0 ? { alsoHis } : {}) } }
          : {}),
        ...(record !== undefined ? { record } : {}),
        ...(links.length > 0 ? { match: key } : {}),
        // Said when it is not true for all of them.
        ...(links.length > 0 && links.length < left.length ? { links } : {}),
        columns: left.map((l) => l.column),
        ...(kinds.size > 0
          ? {
              kinds: [...new Set(kinds.values())],
              ...(await kindRowsOf(
                client,
                catalog,
                ids,
                table,
                left.flatMap((l) => {
                  const kind = kinds.get(l.column);
                  return kind === undefined ? [] : [{ kind, rows: l.rows }];
                }),
                person,
              )),
            }
          : {}),
        ...(left.some((l) => riddles.includes(l.column))
          ? { guess: left.map((l) => l.column).filter((c) => riddles.includes(c)) }
          : {}),
        ...(left.some((l) => wider.has(l.column))
          ? { values: left.map((l) => l.column).filter((c) => wider.has(c)) }
          : {}),
        ...(personKeys(catalog, person, table).length > 0 ? { keyed: true as const } : {}),
        ...(table === person ? { people: true as const } : {}),
        ...([...these].some((r) => typed.rows.has(r)) ? { typedBy: typed.keys } : {}),
        rows: these.size,
        ...(left.length > 1
          ? { hits: left.map((l) => ({ column: l.column, rows: l.rows.length })) }
          : {}),
        ...(below.length > 0 ? { below } : {}),
        ...(usedBy.length > 0 ? { usedBy } : {}),
        ...(written > 0 ? { written } : {}),
      };
      rowsOfPlace.set(one, [...these]);
      if (belowRows.size > 0) goAlong.set(one, belowRows);
      out.open.push(one);
    }
  };
  for (const place of listed) {
    if (limitedTo?.has(place.table) === false) continue;
    if (!places.includes(place)) {
      out.open.push(place);
      continue;
    }
    const here = nowhere();
    const seen: Named = { all: new Map(), open: new Map() };
    const done = await inTime(async () => {
      await lookAt(place, here, seen);
      return here;
    });
    if (done === undefined) outOfTime(place.table);
    else
      for (const to of ['all', 'open'] as const)
        for (const [t, rows] of seen[to]) noted(spoken[to], t, rows);
    for (const one of done?.open ?? []) out.open.push(one);
    for (const one of done?.hers ?? []) out.hers.push(one);
    for (const one of done?.notFound ?? []) out.notFound.push(one);
    for (const one of done?.judged ?? []) out.judged.push(one);
  }
  return withNobody(out, spoken);
}

/**
 * These rows and every row among `within` that one of them points at, over any number of links: the rows
 * that cannot go while these stay.
 */
export async function withAbove(
  client: pg.Client,
  catalog: Catalog,
  ids: RowIds,
  start: ReadonlyMap<string, ReadonlySet<RowId>>,
  within: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<Map<string, Set<RowId>>> {
  const out = new Map([...start].map(([t, rows]) => [t, new Set(rows)]));
  let frontier = new Map([...out].map(([t, rows]) => [t, new Set(rows)]));
  while (frontier.size > 0) {
    const next = new Map<string, Set<RowId>>();
    for (const [child, rows] of frontier)
      for (const fk of catalog.foreignKeys) {
        const inside = within.get(fk.refTable);
        if (fk.table !== child || rows.size === 0 || inside === undefined || inside.size === 0)
          continue;
        const params: unknown[] = [];
        const among = ids.among(child, rows, params);
        const r = await client.query<{ k: string }>(
          `SELECT ${ids.id(fk.refTable)} AS k FROM ${tableAt(catalog, fk.refTable)}
            WHERE (${fk.refColumns.map(q).join(', ')}) IN
              (SELECT ${fk.columns.map(q).join(', ')} FROM ${tableAt(catalog, child)} WHERE ${among})`,
          params,
        );
        for (const { k } of r.rows) {
          const seen = out.get(fk.refTable) ?? new Set<RowId>();
          out.set(fk.refTable, seen);
          if (!inside.has(k) || seen.has(k)) continue;
          seen.add(k);
          next.set(fk.refTable, (next.get(fk.refTable) ?? new Set<RowId>()).add(k));
        }
      }
    frontier = next;
  }
  return out;
}

/**
 * The rows a person called hers with everything that hangs below them, children first: the database would
 * refuse the one without the other. A row that concerns somebody else (`concernOthers`, `hisOwn`), a row in
 * another schema, a record that is kept: each holds the rows it hangs below, over any number of links, and
 * only those. The other rows of the place go. Every caller comes through here with what a person called
 * hers: the terminal, `--place`, a saved answer.
 */
export async function withBelow(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  hers: readonly HersHere[],
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  /** Rows the plan deletes already. */
  going: ReadonlyMap<string, readonly RowId[]>,
  subject: string,
  pii: readonly PiiColumn[],
  /** Tables this role may not read, by the table they have a foreign key to: `unreadKeys`. */
  unread?: ReadonlyMap<string, readonly string[]>,
  /** See `staysIn`. */
  stays?: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<{
  go: HersHere[];
  held: HersHere[];
  cuts: PlaceCut[];
  /** By table of `held`: the tables nobody could read that hold rows of it. */
  unread: Map<string, string[]>;
  /** By table of `held`: columns (`table.column`) below that hold its rows only by a guess. See `hisByGuess`. */
  guessed: Map<string, string[]>;
}> {
  const held: HersHere[] = [];
  const go: HersHere[] = [];
  const cuts: PlaceCut[] = [];
  const blind = new Map<string, string[]>();
  const guessed = new Map<string, string[]>();
  const byGuess = new Map<string, Set<RowId>>();
  if (!hers.some((h) => h.rows.length > 0)) return { go, held, cuts, unread: blind, guessed };
  const planned = new Map([...going].map(([t, list]) => [t, new Set(list)]));
  // With the tables of other schemas that point at these rows: the database would refuse there too. The
  // links are the ones the plan follows, not those the program only infers.
  const wide = await widen(client, catalog, config);
  const far = (t: string): boolean => wide.far?.has(t) === true;
  const linked: Catalog = {
    ...wide,
    foreignKeys: wide.foreignKeys.filter(
      (fk) => catalog.foreignKeys.includes(fk) || far(fk.table) || far(fk.refTable),
    ),
  };
  const every =
    wide.far === undefined || wide.far.size === 0 ? ids : await RowIds.read(client, linked);
  const said = new Map<string, Set<RowId>>();
  for (const { table, rows } of hers)
    said.set(table, new Set([...(said.get(table) ?? []), ...rows]));
  const under = await andBelow(client, linked, every, undefined, said);
  const lower = new Map(
    [...under].map(([t, list]) => [
      t,
      new Set(
        [...list].filter(
          (r) =>
            said.get(t)?.has(r) !== true &&
            planned.get(t)?.has(r) !== true &&
            own.get(t)?.has(r) !== true,
        ),
      ),
    ]),
  );
  const others = await concernOthers(client, wide, config, every, subject, pii, own, said, lower);
  const holding = new Map<string, Set<RowId>>();
  for (const [table, list] of under) {
    const rows = [...list].filter((r) => planned.get(table)?.has(r) !== true);
    if (rows.length === 0) continue;
    const whole =
      far(table) ||
      unread?.has(table) === true ||
      table === config.subject.table ||
      config.tables[table]?.retain !== undefined ||
      config.tables[table]?.exclude === true;
    const stuck = new Set(
      rows.filter(
        (r) =>
          whole ||
          own.get(table)?.has(r) === true ||
          others.get(table)?.has(r) === true ||
          stays?.get(table)?.has(r) === true,
      ),
    );
    const condition = whole ? undefined : hisOwn(catalog, config, table);
    if (condition !== undefined) {
      const params: unknown[] = [subject];
      const among = every.among(table, rows, params);
      const his = await every.matching(client, table, `${among} AND ${condition}`, params);
      for (const r of his) stuck.add(r);
      if (his.size > 0 && hisByGuess(catalog, config, table).length > 0) byGuess.set(table, his);
    }
    // A row whose own column of a customer names nobody is not hers by the row above it either: it
    // stays until a person has said whose it is (`nobodyBelow` asks), and holds what it hangs below.
    const nobody =
      whole || config.tables[table]?.owner !== undefined
        ? undefined
        : nobodysOwn(catalog, config, table);
    const unsaid = rows.filter((r) => said.get(table)?.has(r) !== true);
    if (nobody !== undefined && unsaid.length > 0) {
      const params: unknown[] = [subject];
      const among = every.among(table, unsaid, params);
      for (const r of await every.matching(client, table, `${among} AND ${nobody.sql}`, params))
        stuck.add(r);
    }
    if (stuck.size > 0) holding.set(table, stuck);
  }
  let kept = await withAbove(client, linked, every, holding, under);
  // What hangs below a row that stays stays with it, also where it hangs below a row of hers too: a post that is
  // somebody else's keeps its file. Not a row that was called hers itself. Each such row holds its other parents.
  for (let grown = true; grown;) {
    grown = false;
    for (const [table, list] of await andBelow(client, linked, every, undefined, kept))
      for (const r of list) {
        if (under.get(table)?.has(r) !== true || planned.get(table)?.has(r) === true) continue;
        if (said.get(table)?.has(r) === true || kept.get(table)?.has(r) === true) continue;
        holding.set(table, (holding.get(table) ?? new Set<RowId>()).add(r));
        grown = true;
      }
    if (grown) kept = await withAbove(client, linked, every, holding, under);
  }
  // Which of them stay only because nobody could read what may need them: said with the rows.
  const unseen = [...holding].filter(([t]) => unread?.has(t) === true);
  const dark =
    unseen.length > 0 ? await withAbove(client, linked, every, new Map(unseen), under) : undefined;
  // And which stay because a column that only may name a customer has the number of another one.
  const dim = byGuess.size > 0 ? await withAbove(client, linked, every, byGuess, under) : undefined;
  const free = new Map<string, Set<RowId>>();
  for (const { table, rows } of hers) {
    const stuck = rows.filter((r) => kept.get(table)?.has(r) === true);
    if (stuck.length > 0) held.push({ table, rows: stuck });
    if (stuck.some((r) => dim?.get(table)?.has(r) === true))
      guessed.set(
        table,
        [...byGuess.keys()]
          .flatMap((t) => hisByGuess(catalog, config, t).map((c) => `${t}.${c}`))
          .sort(),
      );
    if (stuck.some((r) => dark?.get(table)?.has(r) === true))
      blind.set(table, [...new Set(unseen.flatMap(([t]) => unread?.get(t) ?? []))].sort());
    const rest = rows.filter((r) => kept.get(table)?.has(r) !== true);
    if (rest.length > 0) free.set(table, new Set([...(free.get(table) ?? []), ...rest]));
  }
  const all = new Map(
    [...(await andBelow(client, linked, every, undefined, free))].map(([t, rows]) => [
      t,
      new Set([...rows].filter((r) => planned.get(t)?.has(r) !== true)),
    ]),
  );
  const left = new Set([...all].filter(([, rows]) => rows.size > 0).map(([t]) => t));
  const cut = new Set<ForeignKeyInfo>();
  const between = (): ForeignKeyInfo[] =>
    linked.foreignKeys.filter(
      (fk) =>
        !cut.has(fk) && fk.table !== fk.refTable && left.has(fk.table) && left.has(fk.refTable),
    );
  while (left.size > 0) {
    const next = [...left].find((t) => !between().some((fk) => fk.refTable === t));
    if (next !== undefined) {
      left.delete(next);
      go.push({ table: next, rows: [...(all.get(next) ?? [])] });
      continue;
    }
    // The rows point at each other in a circle: a link that may be empty is emptied first, as the plan
    // does for its own rows. Where none may be, the database would refuse, so these rows stay.
    const loose = between().find(
      (fk) =>
        !far(fk.table) &&
        fk.columns.every(
          (c) => catalog.tables.get(fk.table)?.columns.find((x) => x.name === c)?.nullable === true,
        ),
    );
    if (loose === undefined) {
      for (const t of left) held.push({ table: t, rows: [...(all.get(t) ?? [])] });
      break;
    }
    cut.add(loose);
    cuts.push({
      table: loose.table,
      columns: loose.columns,
      rows: [...(all.get(loose.table) ?? [])],
    });
  }
  return { go, held, cuts, unread: blind, guessed };
}

/** A link between rows that go together and point at each other: emptied before they are deleted. */
export interface PlaceCut {
  table: string;
  columns: readonly string[];
  rows: RowId[];
}

/** Empties these columns in these rows: a link, or her number in a row that has to stay. */
export function emptyStep(ids: RowIds, cut: PlaceCut): PlannedStep {
  const params: unknown[] = [];
  const among = ids.among(cut.table, cut.rows, params);
  const at = qt(ids.schema, cut.table);
  return {
    table: cut.table,
    action: 'detach',
    columns: [...cut.columns],
    rows: cut.rows,
    sql: `UPDATE ${at} SET ${cut.columns.map((c) => `${q(c)} = NULL`).join(', ')} WHERE ${among}`,
    params,
    touches: [{ columns: cut.columns, rows: new Set(cut.rows) }],
    check: {
      sql: `SELECT count(*)::text AS n FROM ${at} WHERE ${among} AND (${cut.columns.map((c) => `${q(c)} IS NOT NULL`).join(' OR ')})`,
      params,
    },
  };
}

/** Puts each of these steps after everything that still points at its rows or changes them. */
export function placeInto(
  steps: PlannedStep[],
  places: readonly PlannedStep[],
  catalog: Catalog,
): void {
  let first = 0;
  for (const step of places) {
    const last = steps.findLastIndex(
      (s) =>
        s.table === step.table ||
        catalog.foreignKeys.some((fk) => fk.table === s.table && fk.refTable === step.table),
    );
    const at = Math.max(first, last + 1);
    steps.splice(at, 0, step);
    first = at + 1;
  }
}

/** The kinds of these rows and how many each has: names of things, never a longer text. */
async function kindRowsOf(
  client: pg.Client,
  catalog: Catalog,
  ids: RowIds,
  table: string,
  /** The rows found in each column, with the column that says their kind. */
  found: readonly { kind: string; rows: readonly RowId[] }[],
  person: string,
): Promise<{ kindRows?: NonNullable<UncoveredTable['kindRows']> }> {
  const kindRows: NonNullable<UncoveredTable['kindRows']> = [];
  for (const { kind, rows } of found) {
    const params: unknown[] = [];
    const r = await client.query<{ v: string | null; n: string }>(
      `SELECT ${sqlOf(catalog).text(q(kind))} AS v, count(*)::text AS n FROM ${qt(catalog.schema, table)} WHERE ${ids.among(table, rows, params)} GROUP BY 1`,
      params,
    );
    kindRows.push(
      ...r.rows
        .filter((x) => x.v !== null && /^[\p{L}_][\p{L}\p{N}_\\/.:-]{0,79}$/u.test(x.v))
        .map((x) => ({
          ...(found.length > 1 ? { by: kind } : {}),
          kind: x.v ?? '',
          rows: Number(x.n),
          ...(isPersonKind(x.v ?? '', person) ? { person: true as const } : {}),
        }))
        .sort((a, b) => (a.kind < b.kind ? -1 : 1))
        .slice(0, 12),
    );
  }
  return kindRows.length > 0 ? { kindRows } : {};
}

/**
 * Rows a person called hers. An anonymization deletes them as well: it clears the address that found them, and no
 * later run would.
 */
export function placeSteps(ids: RowIds, hers: readonly HersHere[]): PlannedStep[] {
  return hers.map(({ table, rows }): PlannedStep => {
    const params: unknown[] = [];
    const among = ids.among(table, rows, params);
    const at = qt(ids.schema, table);
    return {
      table,
      action: 'delete',
      columns: [],
      rows,
      sql: `DELETE FROM ${at} WHERE ${among}`,
      params,
      check: { sql: `SELECT count(*)::text AS n FROM ${at} WHERE ${among}`, params },
    };
  });
}
