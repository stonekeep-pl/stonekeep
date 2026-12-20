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
import { andBelow } from './others.js';
import { recordKind } from './ownership.js';
import type { PiiColumn } from './pii.js';
import { RowIds, type RowId } from './row-plan.js';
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
  email: (x: string) => `lower(btrim(${x}))`,
  phone: (x: string) => `right(regexp_replace(${x}, '\\D', '', 'g'), 9)`,
  key: (x: string) => `btrim(${x})`,
} as const;
type Kind = keyof typeof SAME | 'guess';

export async function lookInPlaces(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  uncovered: readonly UncoveredTable[],
  pii: readonly PiiColumn[],
  subject: string,
  answers: NonNullable<DeleteOptions['places']>,
  /** Her rows in the tables of the plan. They are known already, so only other rows are looked for. */
  own: ReadonlyMap<string, ReadonlySet<RowId>> = new Map(),
  guesses: Guesses = noGuesses,
): Promise<Places> {
  const { schema } = catalog;
  const { table: person, key } = config.subject;
  const out: Places = { open: [], hers: [], notFound: [], judged: [] };
  const isPlace = (u: UncoveredTable): boolean =>
    u.reason === 'looks_linked' || u.reason === 'not_linked';
  const guessed = new Map(guesses.found.map((g) => [g.table, g]));
  const listed: UncoveredTable[] = [
    ...uncovered,
    // A table listed for another reason is open already.
    ...guesses.found
      .filter((g) => !uncovered.some((u) => u.table === g.table))
      .map((g): UncoveredTable => ({
        table: g.table,
        reason: 'looks_linked',
        columns: [...g.numbers, ...g.values],
      })),
    ...guesses.notSearched
      // Out of time: a table listed for another reason is open already.
      .filter((n) => n.why !== 'time' || !uncovered.some((u) => u.table === n.table))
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
  const places = listed.filter(isPlace);
  if (places.length === 0) return { ...out, open: listed };
  const ids = await RowIds.read(client, catalog);
  const isText = (table: string, column: string): boolean => {
    const info = catalog.tables.get(table)?.columns.find((c) => c.name === column);
    return info !== undefined && valueKind(info) === 'text';
  };
  const of = (table: string, rule: string): string[] =>
    pii
      .filter((p) => p.table === table && p.rule === rule && isText(table, p.column))
      .map((p) => p.column);

  const known = await herKeys(client, catalog, config, subject);

  const values: { kind: Kind; value: string }[] = [];
  for (const kind of ['email', 'phone'] as const)
    for (const column of of(person, kind)) {
      const r = await client.query<{ v: string | null; n: string }>(
        `SELECT DISTINCT ${SAME[kind](asText(`p.${q(column)}`))} AS v,
                (SELECT count(*) FROM ${qt(schema, person)} o WHERE ${SAME[kind](asText(`o.${q(column)}`))} = ${SAME[kind](asText(`p.${q(column)}`))} AND o.${q(key)} IS DISTINCT FROM p.${q(key)})::text AS n
           FROM ${qt(schema, person)} p WHERE p.${q(key)} = $1`,
        [subject],
      );
      for (const { v, n } of r.rows)
        // A value of two people says nothing about whose a row is.
        if (v !== null && v.length >= 5 && n === '0') values.push({ kind, value: v });
        else if (v !== null && v !== '') values.push({ kind, value: '' });
    }

  for (const place of listed) {
    if (!places.includes(place)) {
      out.open.push(place);
      continue;
    }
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
      continue;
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
      continue;
    // A shared value cannot be looked for: nobody could say whose the rows are.
    if (
      look.length === 0 ||
      look.some(({ kind }) => values.some((v) => v.kind === kind && v.value === ''))
    ) {
      out.open.push(place);
      continue;
    }
    const found: { column: string; rows: RowId[] }[] = [];
    /** Columns where a longer text, or another value of hers, says more than the address alone. */
    const wider = new Set<string>();
    for (const { column, kind } of look) {
      const params: unknown[] = [];
      let where: string;
      if (kind === 'guess') where = guesses.match(column, params);
      else {
        params.push(
          kind === 'key'
            ? keysFor(known, column).map((h) => h.value)
            : values.filter((v) => v.kind === kind).map((v) => v.value),
        );
        where = `${SAME[kind](asText(q(column)))} = ANY ($1::text[])`;
      }
      const r = await client.query<{ k: string }>(
        `SELECT ${ids.id(table)} AS k FROM ${qt(schema, table)} WHERE ${where}`,
        params,
      );
      const hits = new Set(r.rows.map((x) => x.k));
      if (telling.includes(column)) {
        const more: unknown[] = [];
        const inside = await client.query<{ k: string }>(
          `SELECT ${ids.id(table)} AS k FROM ${qt(schema, table)} WHERE ${guesses.match(column, more)}`,
          more,
        );
        if (kind === 'guess' || inside.rows.some((x) => !hits.has(x.k))) wider.add(column);
        for (const x of inside.rows) hits.add(x.k);
      }
      const rows = [...hits].filter((k) => planned?.has(k) !== true);
      if (rows.length > 0) found.push({ column, rows });
    }
    if (planned && found.length === 0 && personKeys(catalog, person, table).length > 0) continue;
    if (found.length === 0 && blind.length > 0) {
      out.open.push({ ...place, columns: blind });
      continue;
    }
    if (found.length === 0) {
      if (!planned) out.notFound.push({ table, columns: look.map((l) => l.column) });
      continue;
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
    const kept = config.tables[table]?.retain !== undefined;
    const left = found.filter(({ column, rows }) => {
      const said = answers.find((a) => a.table === table && a.column === column)?.answer;
      const answer = said === 'hers' && kinds.has(column) ? undefined : said;
      if (answer === 'hers' && !kept) rows.forEach((r) => mine.add(r));
      if (answer === 'not_hers') out.judged.push({ table, columns: [column], rows: rows.length });
      return answer === undefined || (answer === 'hers' && kept);
    });
    if (mine.size > 0) out.hers.push({ table, rows: [...mine] });
    const record = recordKind(catalog, person, table);
    const [only] = left;
    const type = catalog.tables.get(table)?.columns.find((c) => c.name === only?.column)?.udtName;
    const match =
      only &&
      (keys.includes(only.column) || riddles.includes(only.column) || telling.includes(only.column))
        ? (keys.includes(only.column) ? keysFor(known, only.column) : known).find(
            (h) => h.type === type && h.column === key,
          )?.column
        : undefined;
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
        ...(match !== undefined ? { match } : {}),
        columns: left.map((l) => l.column),
        ...(kinds.size > 0 ? { kinds: [...new Set(kinds.values())] } : {}),
        ...(left.some((l) => riddles.includes(l.column))
          ? { guess: left.map((l) => l.column).filter((c) => riddles.includes(c)) }
          : {}),
        ...(left.some((l) => wider.has(l.column))
          ? { values: left.map((l) => l.column).filter((c) => wider.has(c)) }
          : {}),
        ...(personKeys(catalog, person, table).length > 0 ? { keyed: true as const } : {}),
        rows: these.size,
        ...(below.length > 0 ? { below } : {}),
      });
    }
  }
  return out;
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
