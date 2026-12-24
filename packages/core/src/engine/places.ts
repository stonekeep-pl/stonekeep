/**
 * Tables that hold an e-mail, a phone or something like the key of a person, but no link to her. Her
 * values are looked for there, so that a person is asked only where they really are.
 */
import type pg from 'pg';
import type { Catalog } from './catalog.js';
import { valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf, type Dialect } from './dialect.js';
import { herKeys, holdsKey, keysFor } from './her-keys.js';
import { namesPerson, namesSomebody, personKeys } from './key-names.js';
import { otherKinds } from './kinds.js';
import { widen } from './links.js';
import { andBelow, holdsPeople, rowsOfOthers, typedIn, type RowsOfOthers } from './others.js';
import { likeOf, named, same } from './own-values.js';
import { recordKind } from './ownership.js';
import type { PiiColumn } from './pii.js';
import { RowIds, type RowId } from './row-plan.js';
import { inTime, limited } from './short-reads.js';
import { q, qt } from './sql.js';
import type { PlannedStep } from './statements.js';
import { noGuesses, type Guesses } from './unnamed.js';
import { hisOwn } from './walls.js';
import type { DeleteMode, DeleteOptions, DeleteResult, UncoveredTable } from './types.js';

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
}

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
  const judge = (found: RowsOfOthers): Set<RowId> => {
    const out = new Set<RowId>();
    for (const list of [found.shared, found.follow, found.mentions])
      for (const row of list.get(table)?.keys() ?? [])
        if (hits.has(row) && !byKey.has(row)) out.add(row);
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

const nowhere = (): Places => ({ open: [], hers: [], notFound: [], judged: [] });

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
  const listed: UncoveredTable[] = [
    // Columns that can hold anything (JSON): where her value was found, that is said instead.
    ...uncovered.filter((u) => u.reason !== 'free_form' || !guessed.has(u.table)),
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
        columns: n.columns?.filter((c) => guessed.get(n.table)?.values.includes(c) !== true),
      }))
      .filter((n) => n.columns === undefined || n.columns.length > 0)
      .map(({ columns, ...n }): UncoveredTable => ({
        ...n,
        reason: 'not_searched',
        ...(columns ? { columns } : {}),
      })),
  ];
  const places = listed.filter((u) => isPlace(u) && limitedTo?.has(u.table) !== false);
  if (places.length === 0)
    return { ...out, open: listed.filter((u) => limitedTo?.has(u.table) !== false) };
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
  const lookAt = async (place: UncoveredTable, out: Places): Promise<void> => {
    const { table } = place;
    const planned = own.get(table);
    const keys = (catalog.tables.get(table)?.columns ?? [])
      .map((c) => c.name)
      .filter(
        (c) =>
          (namesSomebody(c, person) ||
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
    /** A column with the name of a key that nothing could be compared with. */
    const blind = keys.filter((c) => keysFor(known, c).length === 0);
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
    let found: { column: string; rows: RowId[]; twice: RowId[]; alike: number }[] = [];
    /** Columns where a longer text, or another value of hers, says more than the address alone. */
    const wider = new Set<string>();
    for (const { column, kind } of look) {
      const params: unknown[] = [];
      let where: string;
      /** For a key: is it also the number of somebody else, or her number written another way? */
      let marks = '';
      if (kind === 'guess') where = guesses.match(table, column, params, riddles.includes(column));
      else if (kind === 'key') {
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
    const answerOf = (column: string) =>
      answers.find((a) => a.table === table && a.column === column)?.answer;
    // Her number and another person's too: nobody can say whose such a row is. It is named, and it is hers
    // in no case; a person can only say that none of them is.
    const unsure = found.filter((f) => f.twice.length > 0);
    for (const { column, twice } of unsure)
      if (answerOf(column) === 'not_hers')
        out.judged.push({ table, columns: [column], rows: twice.length });
      else
        out.open.push({
          table,
          reason: 'looks_linked',
          sharedKey: true,
          columns: [column],
          rows: twice.length,
        });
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
      const kind = keys.includes(column)
        ? await otherKinds(client, catalog, table, column, person)
        : undefined;
      if (kind !== undefined) kinds.set(column, kind);
    }
    // A link fits only a column that holds nothing but her number, in the type of that number.
    const typeOf = (column: string): string | undefined =>
      catalog.tables.get(table)?.columns.find((c) => c.name === column)?.udtName;
    const fits = (c: string): boolean =>
      (keys.includes(c) || riddles.includes(c)) &&
      // A link would pass over every row that writes her number another way.
      !found.some((f) => f.column === c && f.alike > 0) &&
      (keys.includes(c) ? keysFor(known, c) : known).some(
        (h) => h.type === typeOf(c) && h.column === key,
      );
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
      const stay: { column: string; rows: RowId[] }[] = [];
      for (const f of found) {
        // A column that could be a link asks for that link. Then the plan knows these rows, and asks
        // about every one that also concerns somebody else.
        // Not where rows of others point at the rows: who added an entry to a list owns no list.
        const link = fits(f.column) && !f.rows.some((r) => used.has(r));
        if (kinds.has(f.column) || (link && answerOf(f.column) === undefined)) continue;
        const these = f.rows.filter((x) => theirs.has(x));
        if (these.length === 0) continue;
        f.rows = f.rows.filter((x) => !theirs.has(x));
        if (answerOf(f.column) === 'leave')
          out.judged.push({ table, columns: [f.column], rows: these.length, theirs: true });
        else stay.push({ column: f.column, rows: these });
      }
      if (stay.length > 0)
        out.open.push({
          table,
          reason: 'looks_linked',
          theirs: true,
          columns: stay.map((x) => x.column),
          values: stay.map((x) => x.column),
          rows: new Set(stay.flatMap((x) => x.rows)).size,
          ...(stay.length > 1
            ? { hits: stay.map((x) => ({ column: x.column, rows: x.rows.length })) }
            : {}),
        });
    }
    const kept = config.tables[table]?.retain !== undefined;
    let left = found.filter(({ column, rows }) => {
      const said = answerOf(column);
      if (rows.length === 0) return false;
      // A row of another person is hers in no case, whatever is written in it.
      const answer = said === 'hers' && (kinds.has(column) || table === person) ? undefined : said;
      if (answer === 'hers' && !kept) rows.forEach((r) => mine.add(r));
      return answer === undefined || answer === 'leave' || (answer === 'hers' && kept);
    });
    if (mine.size > 0) out.hers.push({ table, rows: [...mine] });
    for (const { column, rows } of found) {
      if (answerOf(column) !== 'not_hers') continue;
      const stay = rows.filter((x) => !mine.has(x));
      if (stay.length > 0) out.judged.push({ table, columns: [column], rows: stay.length });
    }
    // One yes decides for the whole row, also where another column of it was left open.
    for (const l of left) if (!kept) l.rows = l.rows.filter((x) => !mine.has(x));
    left = left.filter((l) => l.rows.length > 0);
    const record = recordKind(catalog, person, table);
    const links = left.map((l) => l.column).filter(fits);
    if (left.length > 0) {
      const these = new Set(left.flatMap((l) => l.rows));
      // Whatever is said about these rows is said about the rows that hang on them, so they are named.
      const under = await andBelow(client, catalog, ids, undefined, new Map([[table, these]]));
      // Rows of other customers among them stay whatever is answered, so they are named apart.
      const usedBy: { table: string; rows: number }[] = [];
      const below: { table: string; rows: number }[] = [];
      for (const [t, list] of [...under].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const rows = [...list].filter(
          (r) => !(t === table && these.has(r)) && own.get(t)?.has(r) !== true,
        );
        const condition = hisOwn(catalog, config, t);
        const params: unknown[] = [subject];
        const his =
          condition === undefined || rows.length === 0
            ? 0
            : (
                await ids.matching(
                  client,
                  t,
                  `${ids.among(t, rows, params)} AND ${condition}`,
                  params,
                )
              ).size;
        if (his > 0) usedBy.push({ table: t, rows: his });
        if (rows.length > his) below.push({ table: t, rows: rows.length - his });
      }
      const written = left.reduce((n, l) => n + l.alike, 0);
      out.open.push({
        ...place,
        ...(record !== undefined ? { record } : {}),
        ...(links.length > 0 ? { match: key } : {}),
        // Said when it is not true for all of them.
        ...(links.length > 0 && links.length < left.length ? { links } : {}),
        columns: left.map((l) => l.column),
        ...(kinds.size > 0 ? { kinds: [...new Set(kinds.values())] } : {}),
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
      });
    }
  };
  for (const place of listed) {
    if (limitedTo?.has(place.table) === false) continue;
    if (!places.includes(place)) {
      out.open.push(place);
      continue;
    }
    const here = nowhere();
    const done = await inTime(async () => {
      await lookAt(place, here);
      return here;
    });
    if (done === undefined) outOfTime(place.table);
    for (const one of done?.open ?? []) out.open.push(one);
    for (const one of done?.hers ?? []) out.hers.push(one);
    for (const one of done?.notFound ?? []) out.notFound.push(one);
    for (const one of done?.judged ?? []) out.judged.push(one);
  }
  return out;
}

/** So many rows of one place are looked at one by one for a row of another customer below them. */
const ONE_BY_ONE = 500;

/**
 * The rows a person called hers with everything that hangs below them, children first: the database would
 * refuse the one without the other. Nobody else has a key in any of them (`rowsOfAnother`). Where a record
 * that is kept hangs below, nothing of that place goes.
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
): Promise<{ go: HersHere[]; held: HersHere[] }> {
  const all = new Map<string, Set<RowId>>();
  const held: HersHere[] = [];
  const planned = new Map([...going].map(([t, list]) => [t, new Set(list)]));
  /** The rows with everything below them, and whether a row of another customer is among them. */
  const below = async (place: HersHere): Promise<{ extra: HersHere[]; his: boolean }> => {
    const under = await andBelow(
      client,
      catalog,
      ids,
      undefined,
      new Map([[place.table, new Set(place.rows)]]),
    );
    const extra = [...under].map(([table, rows]): HersHere => ({
      table,
      rows: [...rows].filter((r) => planned.get(table)?.has(r) !== true),
    }));
    for (const { table, rows } of [place, ...extra]) {
      const condition = hisOwn(catalog, config, table);
      if (condition === undefined || rows.length === 0) continue;
      const params: unknown[] = [subject];
      const among = ids.among(table, rows, params);
      if ((await ids.matching(client, table, `${among} AND ${condition}`, params)).size > 0)
        return { extra, his: true };
    }
    return { extra, his: false };
  };
  // A row that its own key gives to another customer holds the rows it hangs below: a yes was not about
  // him. The other rows of the place go. Where they are too many to look at one by one, the whole place
  // is held.
  const places: HersHere[] = [];
  for (const place of hers) {
    if (place.rows.length < 2 || place.rows.length > ONE_BY_ONE || !(await below(place)).his) {
      places.push(place);
      continue;
    }
    const free: RowId[] = [];
    const stuck: RowId[] = [];
    for (const row of place.rows)
      ((await below({ table: place.table, rows: [row] })).his ? stuck : free).push(row);
    if (free.length > 0) places.push({ table: place.table, rows: free });
    if (stuck.length > 0) places.push({ table: place.table, rows: stuck });
  }
  for (const place of places) {
    const { extra, his } = await below(place);
    const stays = ({ table, rows }: HersHere): boolean =>
      rows.length > 0 &&
      (table === config.subject.table ||
        config.tables[table]?.retain !== undefined ||
        config.tables[table]?.exclude === true ||
        rows.some((r) => own.get(table)?.has(r) === true));
    if (his || extra.some(stays)) {
      held.push(place);
      continue;
    }
    for (const { table, rows } of extra) {
      const list = all.get(table) ?? new Set<RowId>();
      all.set(table, list);
      rows.forEach((r) => list.add(r));
    }
  }
  const go: HersHere[] = [];
  const left = new Set([...all].filter(([, rows]) => rows.size > 0).map(([t]) => t));
  while (left.size > 0) {
    const free =
      [...left].find(
        (t) =>
          !catalog.foreignKeys.some(
            (fk) => fk.refTable === t && fk.table !== t && left.has(fk.table),
          ),
      ) ?? [...left][0];
    if (free === undefined) break;
    left.delete(free);
    go.push({ table: free, rows: [...(all.get(free) ?? [])] });
  }
  return { go, held };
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

/** Rows a person called hers. An anonymization leaves them open: nobody planned their columns. */
export function placeSteps(
  ids: RowIds,
  mode: DeleteMode,
  hers: readonly HersHere[],
): PlannedStep[] {
  if (mode !== 'delete') return [];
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
