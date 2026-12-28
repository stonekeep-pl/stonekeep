/**
 * Which rows go into the copy for one person (art. 15). Three things are kept apart: rows of somebody
 * else, which nobody has to be asked about; rows of hers that also say something about others, which
 * the controller decides about; and rows that may be hers and nobody looked at, which leave the copy
 * incomplete.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { contactsOf } from './own-values.js';
import { buildScopes, isOwner, pointsAt, type Scope } from './graph.js';
import { herKeys, holdsKey, keysFor } from './her-keys.js';
import { isClearKey, keyName, personKeys } from './key-names.js';
import { hangingRows } from './hanging.js';
import { widen } from './links.js';
import { andBelow, listsToName, rowsOfOthers } from './others.js';
import { nobodyBelow, nowhere } from './places.js';
import { hisOwn, nobodysOwn } from './walls.js';
import { askOwnership } from './ownership.js';
import type { PiiColumn } from './pii.js';
import type { Looked, ToLook } from './looking.js';
import { planRows, type RowId, type RowIds } from './row-plan.js';
import { q } from './sql.js';
import type {
  CopyDecision,
  Decision,
  DeleteOptions,
  DeleteResult,
  ExportResult,
  UncoveredTable,
} from './types.js';
import { keysWithoutLink, rowsSharedByValue } from './unclear-rows.js';

type Rows = Map<string, Set<RowId>>;
const add = (to: Rows, table: string, rows: Iterable<RowId>): void => {
  const list = to.get(table) ?? new Set<RowId>();
  to.set(table, list);
  for (const r of rows) list.add(r);
};

export interface CopyPlan {
  ids: RowIds;
  scopes: ReadonlyMap<string, Scope>;
  /** Her rows in the tables a key leads to. */
  own: ReadonlyMap<string, ReadonlySet<RowId>>;
  decisions: (Decision | CopyDecision)[];
  uncovered: UncoveredTable[];
  /** Rows of the scopes that are not in the copy. */
  skip: ReadonlyMap<string, ReadonlySet<RowId>>;
  /** Rows outside the scopes that a person called hers. */
  extra: ReadonlyMap<string, ReadonlySet<RowId>>;
  alsoOthers: NonNullable<ExportResult['alsoOthers']>;
  leftOut: NonNullable<ExportResult['leftOut']>;
  notFound: NonNullable<DeleteResult['notFound']>;
  looked: NonNullable<DeleteResult['looked']>;
  shopWide: NonNullable<DeleteResult['shopWide']>;
  byChance: NonNullable<DeleteResult['byChance']>;
  lists: string[];
  empty: string[];
  judged: NonNullable<DeleteResult['judged']>;
  /** What her own row says about how to reach her: `contactsOf`. */
  her: { cleared: boolean; lacks: ('email' | 'phone')[] };
}

export async function planCopy(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
  isPeople: (table: string) => boolean,
  /** Tables that may hold her data and that no key leads to. */
  uncoveredOf: (scopes: ReadonlyMap<string, Scope>) => UncoveredTable[],
  answers: NonNullable<DeleteOptions['places']>,
  unsure: readonly string[],
  /** Looks for her values in rows no key gives to her. */
  look: (what: Omit<ToLook, 'around'>) => Promise<Looked>,
  /** Tables that inherit from a table here: their rows show up in it without their own columns. */
  heirs: ReadonlyMap<string, readonly { name: string; at: string }[]> = new Map(),
): Promise<CopyPlan> {
  const person = config.subject.table;
  const { schema } = catalog;
  const sql = sqlOf(catalog);
  const scopes = buildScopes(catalog, config, { stopAtRetained: false, onlyHers: true });
  // A copy is no deletion: kept records are hers as much as the rest, and are looked at the same way.
  const asCopy: ConnectorConfig = {
    ...config,
    tables: Object.fromEntries(
      Object.entries(config.tables).map(([t, s]) => [
        t,
        { ...s, retain: undefined, sharedRows: undefined },
      ]),
    ),
  };
  const rows = await planRows(client, catalog, asCopy, scopes, subject, false, [], isPeople, pii);
  const { ids, own } = rows;
  const plan: CopyPlan = {
    ids,
    scopes,
    own,
    decisions: [],
    uncovered: [],
    skip: new Map(),
    extra: new Map(),
    alsoOthers: [],
    leftOut: [],
    notFound: [],
    looked: [],
    shopWide: [],
    byChance: [],
    lists: [],
    empty: [],
    judged: [],
    her: await contactsOf(client, catalog, config, subject, pii),
  };
  // Whose the rows are comes first: every other question is about her rows.
  plan.decisions = (await askOwnership(client, catalog, config, rows, subject)).flatMap((d) => {
    if (d.kind !== 'owner' || unsure.includes(d.table)) return [];
    const open = d.keys.filter(
      (k) => config.tables[d.table]?.copyRows.some((c) => c.column === k.name) !== true,
    );
    return open.length > 0 ? [{ ...d, keys: open }] : [];
  });
  if (plan.decisions.length > 0) return plan;

  // --- rows of hers that say something about others
  const names = new Map([...rows.names].map(([t, list]) => [t, new Map(list)]));
  for (const [table, scope] of scopes) {
    const mine = own.get(table);
    if (scope.via.length < 2 || !mine || mine.size === 0) continue;
    for (const fk of scope.via) {
      // Hers by one key, and the other one leads to a row that is not hers.
      const params: unknown[] = [subject];
      const hers = scopes.get(fk.refTable)?.predicate ?? 'false';
      const where = `${ids.among(table, mine, params)} AND ${fk.columns.map((c) => sql.given(q(c))).join(' AND ')} AND NOT coalesce(${pointsAt(schema, fk, hers)}, false)`;
      const list = names.get(table) ?? new Map<RowId, Set<string>>();
      for (const r of await ids.matching(client, table, where, params))
        list.set(r, new Set([...(list.get(r) ?? []), keyName(fk)]));
      if (list.size > 0) names.set(table, list);
    }
  }
  const said = (table: string, column: string): 'keep' | 'leave_out' | undefined =>
    config.tables[table]?.copyRows.find((c) => c.column === column)?.action;
  const his = await andBelow(client, catalog, ids, own, rows.his);
  const leave: Rows = new Map();
  for (const [table, list] of names)
    for (const [r, columns] of list)
      if (
        his.get(table)?.has(r) !== true &&
        [...columns].some((c) => said(table, c) === 'leave_out')
      )
        add(leave, table, [r]);
  const left = await andBelow(client, catalog, ids, own, leave);
  const isOut = (table: string, r: RowId): boolean =>
    his.get(table)?.has(r) === true || left.get(table)?.has(r) === true;
  const ask = (
    table: string,
    column: string,
    why: CopyDecision['why'],
    these: readonly RowId[],
    under: ReadonlyMap<string, ReadonlySet<RowId>>,
  ): void => {
    const start = new Set(these);
    const below = [...under]
      .map(([t, list]) => ({
        table: t,
        rows: [...list].filter((r) => !isOut(t, r) && !(t === table && start.has(r))).length,
      }))
      .filter((b) => b.rows > 0)
      .sort((a, b) => (a.table < b.table ? -1 : 1));
    plan.decisions.push({
      kind: 'copy',
      table,
      column,
      rows: these.length,
      why,
      ...(below.length > 0 ? { below } : {}),
    });
  };
  for (const [table, list] of [...names].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const open = new Map<string, RowId[]>();
    for (const [r, columns] of list) {
      if (isOut(table, r)) continue;
      for (const c of columns)
        if (said(table, c) === undefined) open.set(c, [...(open.get(c) ?? []), r]);
    }
    const unsigned = new Set(
      [...(rows.signed.get(table)?.values() ?? [])].flatMap((s) => (s.unsigned ? [s.column] : [])),
    );
    for (const [column, these] of [...open].sort(([a], [b]) => (a < b ? -1 : 1)))
      ask(
        table,
        column,
        unsigned.has(column) ? 'unsigned' : 'names_other',
        these,
        await andBelow(client, catalog, ids, own, new Map([[table, new Set(these)]])),
      );
  }
  const skip: Rows = new Map();
  for (const [t, list] of [...his, ...left]) add(skip, t, list);
  plan.skip = skip;

  // --- rows below hers where the column of the person is empty
  const herNumbers = await herKeys(client, catalog, config, subject);
  const value = (c: string): string => sql.trim(sql.text(q(c)));
  const nobodyElse = (table: string, params: unknown[]): string =>
    [
      'true',
      ...personKeys(catalog, person, table)
        .flatMap((fk) => fk.columns)
        .map((c) => sql.nobody(q(c))),
      ...keysWithoutLink(catalog, config, table)
        .filter((c) => !/(?:mail|email)$/.test(normalizeName(c)))
        .map((c) => {
          const { hers } = holdsKey(catalog, table, c, keysFor(herNumbers, c), params, 'hers');
          return `(${sql.noOne(value(c))} OR coalesce(${hers}, false))`;
        }),
    ].join(' AND ');
  const without = (list: ReadonlyMap<string, ReadonlySet<RowId>>): Rows => {
    const out: Rows = new Map();
    for (const [t, l] of list)
      add(
        out,
        t,
        [...l].filter((r) => !isOut(t, r)),
      );
    return out;
  };
  const extra: Rows = new Map();
  const below = await andBelow(client, catalog, ids, undefined, without(own), nobodyElse);
  const unowned: Rows = new Map();
  for (const [table, list] of [...below].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const keys = personKeys(catalog, person, table);
    const key = keys.find((fk) => isClearKey(fk, person)) ?? keys[0];
    if (key === undefined || table === person || config.tables[table]?.exclude === true) continue;
    const these = [...list].filter((r) => own.get(table)?.has(r) !== true);
    if (these.length === 0) continue;
    add(unowned, table, these);
    const column = keyName(key);
    const answer = said(table, column);
    // With what hangs below them and points at nobody else. Rows of hers are in the copy anyway.
    const all = await andBelow(
      client,
      catalog,
      ids,
      undefined,
      new Map([[table, new Set(these)]]),
      nobodyElse,
    );
    const follow: Rows = new Map();
    for (const [t, l] of all)
      add(
        follow,
        t,
        [...l].filter((r) => own.get(t)?.has(r) !== true),
      );
    if (answer === undefined) ask(table, column, 'nobody', these, follow);
    else if (answer === 'leave_out')
      for (const [t, l] of follow) {
        if (l.size > 0)
          plan.leftOut.push({ table: t, rows: l.size, columns: t === table ? [column] : [] });
      }
    else for (const [t, l] of follow) add(extra, t, l);
  }

  // --- rows that no key gives to her
  const uncovered = uncoveredOf(scopes);
  const { places, elsewhere, looked, guesses, empty } = await look({
    catalog,
    config,
    forPlaces: asCopy,
    ids,
    subject,
    byTable: pii,
    uncovered: uncovered.filter((u) => u.reason !== 'other_schema'),
    elsewhere: uncovered.filter((u) => u.reason === 'other_schema'),
    answers,
    forCopy: true,
    own,
    known: new Map(
      [...catalog.tables.keys()].flatMap((t) =>
        own.has(t) || personKeys(catalog, person, t).length > 0
          ? [[t, new Set([...(own.get(t) ?? []), ...(unowned.get(t) ?? [])])]]
          : [],
      ),
    ),
  });
  for (const one of [places.open, elsewhere].flat()) plan.uncovered.push(one);
  plan.looked = looked;
  plan.shopWide = guesses.shared;
  plan.byChance = guesses.chance;
  plan.empty = empty;
  plan.lists = listsToName(catalog, config, pii, scopes);
  // "She is not here" is no answer of a copy that had nothing to look for.
  plan.notFound = plan.her.cleared ? [] : places.notFound;
  plan.judged = places.judged;
  /**
   * What hangs below rows a person called hers, for the copy. A row whose own column of a customer names
   * nobody is not hers by the row above it: it is asked about (`nobody` in `uncovered`), and what hangs
   * below it waits with it, unless it is one of the rows called hers itself (`also`).
   */
  const belowSaid = async (start: Rows, also: Rows): Promise<void> => {
    const under = await andBelow(client, catalog, ids, undefined, start, nobodyElse);
    const asked: Rows = new Map();
    for (const [t, l] of under) {
      const nobody =
        config.tables[t]?.owner === undefined ? nobodysOwn(catalog, config, t) : undefined;
      const rows = [...l].filter(
        (r) => start.get(t)?.has(r) !== true && also.get(t)?.has(r) !== true,
      );
      if (nobody === undefined || rows.length === 0) continue;
      const params: unknown[] = [subject];
      const among = ids.among(t, rows, params);
      add(asked, t, await ids.matching(client, t, `${among} AND ${nobody.sql}`, params));
    }
    const waits = await andBelow(client, catalog, ids, undefined, asked);
    for (const [t, l] of under)
      add(
        extra,
        t,
        [...l].filter((r) => own.get(t)?.has(r) !== true && waits.get(t)?.has(r) !== true),
      );
  };
  const saidHers: Rows = new Map();
  for (const { table, rows } of places.hers) add(saidHers, table, rows);
  for (const place of places.hers)
    await belowSaid(new Map([[place.table, new Set(place.rows)]]), saidHers);

  // --- rows in which she is only named, and nobody else: whose else should they be?
  const onlyNamed: Rows = new Map();
  const askedBelow: Rows = new Map();
  for (const table of catalog.tables.keys()) {
    if (table === person || config.tables[table]?.exclude === true) continue;
    const keys = personKeys(catalog, person, table);
    const isHer = (fk: ForeignKeyInfo): string =>
      pointsAt(schema, fk, `${q(config.subject.key)} = $1`);
    for (const fk of keys.filter((k) => !isOwner(catalog, config, k))) {
      // Another column that only says who did something makes it nobody's either.
      const nobody = keys
        .filter((k) => k !== fk && isOwner(catalog, config, k))
        .map(
          (k) =>
            `(${k.columns.map((c) => `${q(c)} IS NULL`).join(' OR ')} OR coalesce(${isHer(k)}, false))`,
        );
      const rowsHere = await ids.select(
        client,
        table,
        [isHer(fk), ...nobody].join(' AND '),
        subject,
      );
      const these = [...rowsHere].filter(
        (r) =>
          own.get(table)?.has(r) !== true &&
          his.get(table)?.has(r) !== true &&
          unowned.get(table)?.has(r) !== true &&
          extra.get(table)?.has(r) !== true &&
          onlyNamed.get(table)?.has(r) !== true,
      );
      if (these.length === 0) continue;
      const column = keyName(fk);
      const answer = said(table, column);
      if (answer === 'keep') {
        // Rows below them that name nobody are asked about like below any other row of hers.
        const start: Rows = new Map([[table, new Set(these)]]);
        const below = nowhere();
        await nobodyBelow(client, catalog, config, subject, answers, start, below, undefined);
        for (const one of below.open) plan.uncovered.push(one);
        for (const one of below.judged) plan.judged.push(one);
        for (const [t, l] of below.asked ?? []) add(askedBelow, t, l);
        const also: Rows = new Map();
        for (const one of below.hers) add(also, one.table, one.rows);
        await belowSaid(start, also);
        for (const [t, l] of also) await belowSaid(new Map([[t, l]]), also);
        continue;
      }
      add(onlyNamed, table, these);
      const found = { table, columns: [...fk.columns], rows: these.length };
      if (answer === 'leave_out') plan.judged.push(found);
      else plan.uncovered.push({ ...found, reason: 'only_named' });
    }
  }
  // However it came here, a row that its own key gives to another customer is no part of her copy.
  for (const [t, list] of extra) {
    const his = hisOwn(catalog, config, t);
    if (his === undefined || list.size === 0) continue;
    const params: unknown[] = [subject];
    const among = ids.among(t, list, params);
    const theirs = await ids.matching(client, t, `${among} AND ${his}`, params);
    if (theirs.size === 0) continue;
    for (const r of theirs) list.delete(r);
    plan.uncovered.push({ table: t, reason: 'shared_rows', rows: theirs.size, settled: true });
    // And nothing that hangs below it: an item is in no copy that its own order is not in.
    const under = await andBelow(client, catalog, ids, undefined, new Map([[t, theirs]]));
    for (const [below, rows] of under) {
      const there = extra.get(below);
      const gone = [...rows].filter((r) => !(below === t && theirs.has(r)) && there?.delete(r));
      if (gone.length > 0)
        plan.uncovered.push({
          table: below,
          reason: 'shared_rows',
          rows: gone.length,
          settled: true,
        });
    }
  }
  plan.extra = extra;

  // --- rows that hang on rows of the copy through a column nobody declared as a key
  const inside = without(own);
  for (const [t, l] of extra) add(inside, t, l);
  const known = new Map([...own].map(([t, l]) => [t, new Set(l)]));
  for (const [t, l] of places.asked ?? []) add(known, t, l);
  for (const [t, l] of askedBelow) add(known, t, l);
  const hanging = await hangingRows(client, catalog, config, ids, inside, known, nobodyElse);
  for (const one of hanging.open) plan.uncovered.push(one);
  plan.judged = [...plan.judged, ...hanging.kept];

  // --- rows of somebody else, and rows that a shared value gives to several people
  const every = buildScopes(catalog, config, { stopAtRetained: false });
  for (const table of catalog.tables.keys()) {
    if (table === person) continue;
    const wide = every.get(table)?.predicate;
    const direct = personKeys(catalog, person, table).map((fk) =>
      pointsAt(schema, fk, `${q(config.subject.key)} = $1`),
    );
    const outside = (list: Set<RowId>): RowId[] =>
      [...list].filter((r) => own.get(table)?.has(r) !== true);
    const shared =
      wide === undefined ? [] : outside(await ids.select(client, table, wide, subject));
    if (shared.length > 0)
      plan.uncovered.push({ table, reason: 'shared_rows', rows: shared.length });
    const others = new Set(his.get(table));
    if (direct.length > 0)
      for (const r of outside(await ids.select(client, table, direct.join(' OR '), subject)))
        if (
          !shared.includes(r) &&
          extra.get(table)?.has(r) !== true &&
          onlyNamed.get(table)?.has(r) !== true
        )
          others.add(r);
    if (others.size > 0)
      plan.uncovered.push({ table, reason: 'shared_rows', rows: others.size, settled: true });
  }
  const { similar } = await rowsSharedByValue(client, catalog, every, config, subject);
  for (const s of similar)
    plan.uncovered.push({
      table: s.table,
      reason: 'shared_rows',
      rows: s.rows ?? 0,
      columns: s.columns ?? [],
    });

  for (const [table, names] of heirs) {
    if (!own.has(table)) continue;
    for (const heir of names) {
      const params: unknown[] = [];
      const among = ids.among(table, own.get(table) ?? [], params);
      const at = heir.at.replaceAll("'", "''");
      const n = await ids.count(client, table, `${among} AND tableoid = '${at}'::regclass`, params);
      if (n > 0) plan.uncovered.push({ table: heir.name, reason: 'inherited', rows: n });
    }
  }

  // --- what the one who gives it out has to know
  for (const [table, list] of left) {
    const own = names.get(table);
    const columns = [...list].flatMap((r) =>
      [...(own?.get(r) ?? [])].filter((c) => said(table, c) === 'leave_out'),
    );
    plan.leftOut.push({ table, rows: list.size, columns: [...new Set(columns)].sort() });
  }
  plan.leftOut.sort((a, b) => (a.table < b.table ? -1 : 1));
  // A row that an answer made hers gets the look that a row of the plan gets: what else it points at.
  const mentions = new Map([...rows.mentions].map(([t, l]) => [t, new Map(l)]));
  if ([...extra.values()].some((l) => l.size > 0)) {
    const mine: Rows = new Map([...own].map(([t, l]) => [t, new Set(l)]));
    for (const [t, l] of extra) add(mine, t, l);
    // With the links that names imply, as the plan looks at her own rows.
    const found = await rowsOfOthers(
      client,
      await widen(client, catalog, config),
      asCopy,
      ids,
      mine,
      subject,
      isPeople,
      new Map(),
      extra,
    );
    for (const [t, l] of found.mentions)
      for (const [r, column] of l) {
        if (extra.get(t)?.has(r) !== true || mentions.get(t)?.has(r) === true) continue;
        mentions.set(t, (mentions.get(t) ?? new Map<RowId, string>()).set(r, column));
      }
  }
  plan.alsoOthers = [...mentions]
    .map(([table, list]) => {
      const inside = [...list].filter(([r]) => !isOut(table, r));
      return {
        table,
        rows: inside.length,
        columns: [...new Set(inside.map(([, column]) => column))].sort(),
      };
    })
    .filter((a) => a.rows > 0)
    .sort((a, b) => (a.table < b.table ? -1 : 1));
  return plan;
}
