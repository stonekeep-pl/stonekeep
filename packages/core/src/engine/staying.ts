/**
 * Rows that stay. The plan cuts a link in the order of somebody else, or clears her columns in a row
 * that is kept; a trigger of the shop may take that for an occasion to rewrite the amount as well. So
 * everything the plan does not change in such a row is compared, inside the transaction, before COMMIT.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import type { RowId, RowIds } from './row-plan.js';
import type { Surroundings } from './scope.js';
import { sqlOf } from './dialect.js';
import type { Hers } from './own-values.js';
import { q, qt } from './sql.js';
import type { PlannedStep } from './statements.js';
import type { ScopeFinding } from './types.js';

/** Written at every change: `updated_at`, `data_modyfikacji`. Only a time is: a text may hold anything. */
const isLastChanged = (column: string): boolean =>
  /(?:^|_)(?:updated|modified|changed|last_update|edited|zmodyfikowano|modyfikacji|zmiany|zmieniono|aktualizacji|zaktualizowano|lock_version|row_version)(?:_|$)/.test(
    normalizeName(column),
  );

const add = <K, V>(map: Map<K, Set<V>>, key: K, values: Iterable<V>): void => {
  const set = map.get(key) ?? new Set<V>();
  for (const v of values) set.add(v);
  map.set(key, set);
};

/** Columns that get the new value of their parent from the database (ON UPDATE CASCADE). */
function followers(around: Surroundings, steps: readonly PlannedStep[]): Map<string, Set<string>> {
  const rewritten = new Map<string, Set<string>>();
  for (const s of steps) if (s.action !== 'delete') add(rewritten, s.table, s.columns);
  const out = new Map<string, Set<string>>();
  for (let grown = true; grown;) {
    grown = false;
    for (const fk of around.foreignKeys) {
      if (fk.onUpdate === 'a' || fk.onUpdate === 'r') continue;
      if (!fk.refColumns.some((c) => rewritten.get(fk.parent)?.has(c) === true)) continue;
      if (fk.columns.every((c) => out.get(fk.child)?.has(c) === true)) continue;
      add(out, fk.child, fk.columns);
      add(rewritten, fk.child, fk.columns);
      grown = true;
    }
  }
  return out;
}

/** How a person accepts a column that a trigger fills from others, `derived-column:klienci.szukaj`. */
export const DERIVED_PREFIX = 'derived-column:';

/** `table.column`; the acceptance has a reason, a role and dates like all others. */
export function acceptedColumns(config: ConnectorConfig, today: string): ReadonlySet<string> {
  return new Set(
    config.retentionApprovals
      .filter(
        (a) =>
          a.connector === 'postgres' &&
          a.resource.startsWith(DERIVED_PREFIX) &&
          a.approvedOn <= today &&
          (a.reviewBy === undefined || a.reviewBy >= today),
      )
      .map((a) => a.resource.slice(DERIVED_PREFIX.length)),
  );
}

export interface Changed {
  /** What nobody planned and nobody accepted, or an accepted column that still holds her value. */
  refused: ScopeFinding[];
  /** Columns a trigger filled, accepted by name. */
  accepted: ScopeFinding[];
}
type Look = () => Promise<ScopeFinding[]>;
/** Written by this transaction. Its savepoints have numbers of their own, which are still open. */
const OURS = `(CASE WHEN age(xmin) <= 0 THEN coalesce(txid_status(txid_current() - age(xmin)), '') = 'in progress' ELSE false END)`;
/** Words worth looking for: a number or two letters are in every text. */
const words = (value: string | null): string[] =>
  value === null
    ? []
    : [value.trim().toLowerCase()].filter((v) => v.length >= 3 && !/^[\d\s.,:+-]*$/.test(v));

/** Reads the rows as they are now. The answer compares them with what they are by then. */
export async function watchRowsThatStay(
  client: pg.Client,
  input: {
    catalog: Catalog;
    around: Surroundings;
    ids: RowIds;
    steps: readonly PlannedStep[];
    /** Records that are kept, also those the plan does not touch. */
    kept: ReadonlyMap<string, readonly RowId[]>;
    /** Tables whose rows the database changes by itself. */
    effects: Iterable<string>;
    own: ReadonlyMap<string, ReadonlySet<RowId>>;
    /** Columns a person accepted, as `table.column`. */
    accepted: ReadonlySet<string>;
    /** A pattern for her values, read before anything is cleared. */
    hers: Hers | undefined;
  },
): Promise<() => Promise<Changed>> {
  const { catalog, around, ids, steps, kept, accepted, hers } = input;
  const sql = sqlOf(catalog);
  const { other } = sql;
  const gone = new Map<string, Set<RowId>>();
  for (const s of steps) if (s.action === 'delete') add(gone, s.table, s.rows);
  const follow = followers(around, steps);
  /** What the plan changes in each row: not the same in every row of a table. */
  const planned = new Map<string, Map<RowId, Set<string>>>();
  const row = (table: string, id: RowId, columns: Iterable<string>): void => {
    if (gone.get(table)?.has(id) === true) return;
    const rows = planned.get(table) ?? new Map<RowId, Set<string>>();
    planned.set(table, rows);
    add(rows, id, columns);
  };
  for (const s of steps)
    for (const { columns, rows } of s.touches ?? [])
      for (const id of rows) row(s.table, id, columns);
  for (const [table, rows] of kept) for (const id of rows) row(table, id, []);

  const triggers = (table: string): string[] =>
    [
      ...new Set(around.triggers.filter((t) => t.table === table && t.onUpdate).map((t) => t.name)),
    ].sort();
  const finding = (
    table: string,
    rows: number | null,
    columns: Iterable<string>,
  ): ScopeFinding => ({
    table,
    cause: 'unplanned_change',
    rows,
    columns: [...columns].sort(),
    ...(triggers(table).length > 0 ? { trigger: triggers(table).join(', ') } : {}),
  });
  /** The database derives these from the row itself. */
  const typeOf = (table: string, column: string): string =>
    catalog.tables.get(table)?.columns.find((c) => c.name === column)?.udtName ??
    around.relations.get(table)?.fields.find((f) => f.name === column)?.type ??
    '';
  const derived = (table: string, column: string): boolean =>
    catalog.tables.get(table)?.columns.find((c) => c.name === column)?.generated === true ||
    (/^(?:timestamp|timestamptz|date|time|timetz)$/.test(typeOf(table, column)) &&
      isLastChanged(column));
  /** An index for searching follows the text it was made of, but it does not vanish. */
  const shown = (table: string, column: string): string =>
    typeOf(table, column) === 'tsvector'
      ? `(${q(column)} IS NOT NULL)::text`
      : `${q(column)}::text`;

  const print = (table: string, column: string): string =>
    other ? other.print(q(column)) : `coalesce(md5(${shown(table, column)}), '-')`;

  const looks: Look[] = [];
  for (const [table, rows] of planned) {
    const columns = (catalog.tables.get(table)?.columns ?? [])
      .map((c) => c.name)
      .filter((c) => !derived(table, c) && follow.get(table)?.has(c) !== true);
    if (!ids.lasting(table) || columns.length === 0) continue;
    interface Row {
      h: string[];
      ours: boolean;
    }
    const read = async (
      these: Iterable<RowId>,
      lock: '' | 'change' | 'keep',
      into = new Map<RowId, Row>(),
    ): Promise<Map<RowId, Row>> => {
      const params: unknown[] = [];
      const among = ids.among(table, these, params);
      const r = await client.query<{ k: string; h: string; o: string }>(
        `SELECT ${ids.id(table)} AS k, concat_ws(',', ${columns.map((c) => print(table, c)).join(', ')}) AS h, ${other ? "'true'" : `${OURS}::text`} AS o
           FROM ${qt(ids.schema, table)} WHERE ${among}${lock === '' ? '' : (other?.locks ?? { change: ' FOR NO KEY UPDATE', keep: '' })[lock]}`,
        params,
      );
      for (const x of r.rows) into.set(x.k, { h: x.h.split(','), ours: x.o === 'true' });
      return into;
    };
    const ours = [...rows].filter(([, c]) => c.size > 0).map(([id]) => id);
    const rest = [...rows].filter(([, c]) => c.size === 0).map(([id]) => id);
    // The plan changes these anyway. Locked now, so that nobody else can write into them on the way.
    const before = ours.length > 0 ? await read(ours, 'change') : new Map<RowId, Row>();
    if (rest.length > 0) await read(rest, 'keep', before);

    const free = columns.filter((c) => accepted.has(`${table}.${c}`));
    /** What the accepted columns may not hold afterwards: the old text of what is cleared in the row. */
    const old = new Map<RowId, string[]>();
    if (free.length > 0) {
      const cleared = [...new Set([...rows.values()].flatMap((c) => [...c]))];
      const params: unknown[] = [];
      const r = await client.query<{ k: string; v: string }>(
        `SELECT ${ids.id(table)} AS k, ${cleared.length > 0 ? sql.rowId({ columns: cleared.map(q), types: [], lasting: true }, '') : "'[]'"} AS v
           FROM ${qt(ids.schema, table)} WHERE ${ids.among(table, rows.keys(), params)}`,
        params,
      );
      for (const x of r.rows) {
        const values = JSON.parse(x.v) as (string | null)[];
        const here = rows.get(x.k);
        old.set(
          x.k,
          values.flatMap((v, i) => (here?.has(cleared[i] ?? '') === true ? words(v) : [])),
        );
      }
    }
    looks.push(async () => {
      const now = await read(rows.keys(), '');
      const out: ScopeFinding[] = [];
      const changed = {
        trigger: new Map<string, Set<RowId>>(),
        other: new Map<string, Set<RowId>>(),
      };
      for (const [id, was] of before) {
        const planned = rows.get(id);
        const is = now.get(id);
        for (const [i, c] of columns.entries())
          if (planned?.has(c) !== true && is?.h[i] !== was.h[i])
            add(is?.ours === false ? changed.other : changed.trigger, c, [id]);
      }
      const about = (found: ReadonlyMap<string, ReadonlySet<RowId>>, these: readonly string[]) => {
        const all = new Set(these.flatMap((c) => [...(found.get(c) ?? [])]));
        const others = [...all].filter((id) => input.own.get(table)?.has(id) !== true).length;
        return { ...finding(table, all.size, these), others };
      };
      const open = [...changed.trigger.keys()].filter((c) => !free.includes(c));
      if (open.length > 0) out.push(about(changed.trigger, open));
      if (changed.other.size > 0) {
        const found = about(changed.other, [...changed.other.keys()]);
        // Nobody is to look at a trigger for what another program did.
        delete found.trigger;
        out.push({ ...found, by: 'other' });
      }
      for (const c of free) {
        const params: unknown[] = [];
        const among = ids.among(table, rows.keys(), params);
        const holds = hers === undefined ? 'false' : sql.matches(q(c), hers, params);
        const r = await client.query<{ k: string; v: string | null; h: string }>(
          `SELECT ${ids.id(table)} AS k, ${sql.text(q(c))} AS v, ${sql.yesNo(`coalesce(${holds}, false)`)} AS h
             FROM ${qt(ids.schema, table)} WHERE ${among}`,
          params,
        );
        const holding = r.rows.filter(
          (x) =>
            x.h === 'true' ||
            old.get(x.k)?.some((v) => x.v?.toLowerCase().includes(v) === true) === true,
        );
        if (holding.length > 0) out.push({ ...finding(table, holding.length, [c]), holds: true });
        else if (changed.trigger.has(c))
          out.push({ ...about(changed.trigger, [c]), cause: 'derived_column' });
      }
      return out;
    });
  }

  // Rows that cannot be found again (no primary key) or that the database changes by itself: the sum
  // over the table, column by column. Only where something could change them on the way.
  const whole = new Set([...input.effects, ...[...planned.keys()].filter((t) => !ids.lasting(t))]);
  for (const table of whole) {
    const rel = around.relations.get(table);
    // A row that moves to another partition is a new row there, so it is looked at without a trigger too.
    if (!rel?.readable || (triggers(table).length === 0 && rel.root !== table)) continue;
    const free = new Set([
      ...(follow.get(table) ?? []),
      ...[...(planned.get(table)?.values() ?? [])].flatMap((c) => [...c]),
      ...around.foreignKeys
        .filter(
          (fk) =>
            fk.child === table &&
            (fk.onDelete === 'n' || fk.onDelete === 'd') &&
            gone.has(fk.parent),
        )
        .flatMap((fk) => fk.columns),
    ]);
    const columns = rel.columns.filter((c) => !free.has(c) && !derived(table, c));
    if (columns.length === 0) continue;
    const read = async (leaving?: ReadonlySet<RowId>): Promise<Record<string, string | null>> => {
      const params: unknown[] = [];
      const rest =
        leaving && leaving.size > 0 ? ` WHERE NOT (${ids.among(table, leaving, params)})` : '';
      const r = await client.query<Record<string, string | null>>(
        `SELECT ${columns.map((c, i) => `${other ? other.sumOf(other.print(q(c))) : `sum(('x' || left(md5(coalesce('=' || ${shown(table, c)}, '-')), 15))::bit(60)::bigint)::text`} AS c${i}`).join(', ')}
           FROM ${qt(rel.schema, rel.name)}${rest}`,
        params,
      );
      return r.rows[0] ?? {};
    };
    const before = await read(gone.get(table));
    looks.push(async () => {
      const now = await read();
      const other = columns.filter((_, i) => now[`c${i}`] !== before[`c${i}`]);
      // A sum over the table does not say who wrote the row.
      return other.length > 0 ? [{ ...finding(table, null, other), by: 'either' }] : [];
    });
  }
  return async () => {
    const out: ScopeFinding[] = [];
    for (const look of looks) for (const one of await look()) out.push(one);
    const refused = out.filter((f) => f.cause === 'unplanned_change');
    return {
      // The rows say more than the sum over the same table.
      refused: refused.filter(
        (f) => f.by !== 'either' || !refused.some((x) => x.table === f.table && x.by !== 'either'),
      ),
      accepted: out.filter((f) => f.cause === 'derived_column'),
    };
  };
}
