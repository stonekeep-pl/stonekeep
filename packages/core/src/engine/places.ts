/**
 * Tables that hold an e-mail, a phone or something like the key of a person, but no link to her. Her
 * values are looked for there, so that a person is asked only where they really are.
 */
import type pg from 'pg';
import type { Catalog } from './catalog.js';
import { valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { herKeys, keysFor } from './her-keys.js';
import { namesSomebody, personKeys } from './key-names.js';
import { otherKinds } from './kinds.js';
import { uniqueColumns, widen } from './links.js';
import { andBelow, holdsPeople, rowsOfOthers } from './others.js';
import { likeOf, named, same } from './own-values.js';
import { recordKind } from './ownership.js';
import type { PiiColumn } from './pii.js';
import { RowIds, type RowId } from './row-plan.js';
import { inTime, limited } from './short-reads.js';
import { asText, q, qt } from './sql.js';
import type { PlannedStep } from './statements.js';
import { noGuesses, type Guesses } from './unnamed.js';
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
const SAME = {
  email: (x: string) => same('mail', x),
  phone: (x: string) => same('phone', x),
  key: (x: string) => `btrim(${asText(x)})`,
} as const;
type Kind = keyof typeof SAME | 'guess';

/**
 * Which of these rows does a key give to somebody else? Her phone in the note of an order says nothing
 * about whose order it is; the key does, also over other tables and without being declared. Where a key of
 * the row itself says that it is hers (`byKey`, her comment under his post), only a second person in the
 * row or a row of somebody else below it counts.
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
): Promise<ReadonlySet<RowId>> {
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
  const found = await rowsOfOthers(
    client,
    wide,
    { ...config, tables },
    ids,
    mine,
    subject,
    (t) => holdsPeople(wide, config, t, rules),
    new Map(),
    new Map([[table, hits]]),
  );
  const out = new Set<RowId>();
  for (const list of [found.shared, found.follow, found.mentions])
    for (const row of list.get(table)?.keys() ?? [])
      if (hits.has(row) && !byKey.has(row)) out.add(row);
  for (const row of byKey)
    if (found.names.get(table)?.has(row) === true || found.holds.get(table)?.has(row) === true)
      out.add(row);
  return out;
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
  const client = limited(connection, end, config.connection.statementTimeoutMs);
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
    // A number the table of people allows only once (`nr_klienta int UNIQUE`) is compared like her key.
    const info = catalog.tables.get(person);
    for (const column of (await uniqueColumns(client, schema)).get(person) ?? []) {
      if (info?.primaryKey.includes(column) === true || known.some((k) => k.column === column))
        continue;
      const r = await client.query<{ v: string | null }>(
        `SELECT DISTINCT btrim(${asText(q(column))}) AS v FROM ${qt(schema, person)} WHERE ${q(key)} = $1`,
        [subject],
      );
      const type = info?.columns.find((c) => c.name === column)?.udtName ?? 'text';
      for (const { v } of r.rows)
        if (v !== null && v !== '') known.push({ column, value: v, type });
    }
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
                (SELECT count(*) FROM ${qt(schema, person)} o WHERE ${SAME[kind](`o.${q(column)}`)} = ${SAME[kind](`p.${q(column)}`)} AND o.${q(key)} IS DISTINCT FROM p.${q(key)})::text AS n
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
    const found: { column: string; rows: RowId[] }[] = [];
    /** Columns where a longer text, or another value of hers, says more than the address alone. */
    const wider = new Set<string>();
    for (const { column, kind } of look) {
      const params: unknown[] = [];
      let where: string;
      if (kind === 'guess') where = guesses.match(table, column, params, riddles.includes(column));
      else {
        params.push(
          kind === 'key'
            ? keysFor(known, column).map((h) => h.value)
            : values.filter((v) => v.kind === kind).map((v) => v.value),
        );
        where = `${SAME[kind](q(column))} = ANY ($1::text[])`;
        if (kind === 'phone') {
          // The costly comparison only where the digits are there at all.
          params.push(values.filter((v) => v.kind === kind).map((v) => likeOf(kind, v.value)));
          where = `CASE WHEN lower(${asText(q(column))}) LIKE ANY ($2::text[]) THEN ${where} ELSE false END`;
        }
      }
      const r = await client.query<{ k: string }>(
        `SELECT ${ids.id(table)} AS k FROM ${qt(schema, table)} WHERE ${where}`,
        params,
      );
      const hits = new Set(r.rows.map((x) => x.k));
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
      if (rows.length > 0) found.push({ column, rows });
    }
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
      (keys.includes(c) ? keysFor(known, c) : known).some(
        (h) => h.type === typeOf(c) && h.column === key,
      );
    const theirs =
      table === person
        ? new Set<RowId>()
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
          );
    const answerOf = (column: string) =>
      answers.find((a) => a.table === table && a.column === column)?.answer;
    if (theirs.size > 0) {
      const stay: { column: string; rows: RowId[] }[] = [];
      for (const f of found) {
        // A column that could be a link asks for that link. Then the plan knows these rows, and asks
        // about every one that also concerns somebody else.
        if (kinds.has(f.column) || (fits(f.column) && answerOf(f.column) === undefined)) continue;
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
      const below = [...under]
        .map(([t, rows]) => ({
          table: t,
          rows: [...rows].filter(
            (r) => !(t === table && these.has(r)) && own.get(t)?.has(r) !== true,
          ).length,
        }))
        .filter((b) => b.rows > 0)
        .sort((a, b) => (a.table < b.table ? -1 : 1));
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
        rows: these.size,
        ...(left.length > 1
          ? { hits: left.map((l) => ({ column: l.column, rows: l.rows.length })) }
          : {}),
        ...(below.length > 0 ? { below } : {}),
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
    out.open.push(...(done?.open ?? []));
    out.hers.push(...(done?.hers ?? []));
    out.notFound.push(...(done?.notFound ?? []));
    out.judged.push(...(done?.judged ?? []));
  }
  return out;
}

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
): Promise<{ go: HersHere[]; held: HersHere[] }> {
  const all = new Map<string, Set<RowId>>();
  const held: HersHere[] = [];
  const planned = new Map([...going].map(([t, list]) => [t, new Set(list)]));
  for (const place of hers) {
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
    const stays = ({ table, rows }: HersHere): boolean =>
      rows.length > 0 &&
      (table === config.subject.table ||
        config.tables[table]?.retain !== undefined ||
        config.tables[table]?.exclude === true ||
        rows.some((r) => own.get(table)?.has(r) === true));
    if (extra.some(stays)) {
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
