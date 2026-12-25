import { StonekeepError } from '../errors.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { isClearKey, keyName, personKeys } from './key-names.js';
import { q, qList, qTuple, qt } from './sql.js';
import { hisOwn, nobodysOwn } from './walls.js';

const MAX_DEPTH = 16;

export interface Scope {
  table: string;
  /** SQL boolean expression selecting the subject's rows. Uses `$1` for the subject key. */
  predicate: string;
  /** Foreign keys (this table -> an in-scope parent) that put this table in scope. */
  via: ForeignKeyInfo[];
  depth: number;
}

export interface ScopeOptions {
  /** Do not expand through retained tables (their rows are kept, so their children are too). */
  stopAtRetained: boolean;
  /** Follow every key, whoever a row belongs to: a breach concerns all people a row leads to. */
  everyKey?: boolean;
  /** Leave out rows that a value two people have (an e-mail) gives to both: nobody can say whose. */
  onlyHers?: boolean;
  /**
   * Table and column of a key: a person said that the rows below hers over it that name nobody are hers.
   * They are hers by the row above again, with everything the plan does for such rows.
   */
  nobodyHers?: ReadonlyMap<string, ReadonlySet<string>>;
}

/**
 * Does this key make a row the person's? The config decides (`owner`, names of whole keys). Without a
 * decision only the one key into the table of people whose name says clearly "the person", or, in a
 * table without any key to people, the keys to tables above it.
 */
export function isOwner(catalog: Catalog, config: ConnectorConfig, fk: ForeignKeyInfo): boolean {
  const owner = config.tables[fk.table]?.owner;
  if (owner !== undefined) return owner.includes(keyName(fk));
  const people = personKeys(catalog, config.subject.table, fk.table);
  if (people.length === 0) return true;
  const clear = people.filter((k) => isClearKey(k, config.subject.table));
  return clear.length === 1 && clear[0] !== undefined && keyName(clear[0]) === keyName(fk);
}

/** `(a, b) IN (SELECT x, y FROM parent WHERE …)`: the rows that point at these parents. */
export const pointsAt = (schema: string, fk: ForeignKeyInfo, parent: string): string =>
  `${qTuple(fk.columns)} IN (SELECT ${qList(fk.refColumns)} FROM ${qt(schema, fk.refTable)} WHERE ${parent})`;

/**
 * Find every table that holds rows belonging to the subject by walking
 * foreign keys outward from the subject table, and build a predicate per table.
 */
export function buildScopes(
  catalog: Catalog,
  config: ConnectorConfig,
  options: ScopeOptions,
): Map<string, Scope> {
  const { schema } = catalog;
  const excluded = new Set(
    Object.entries(config.tables)
      .filter(([, t]) => t.exclude)
      .map(([n]) => n),
  );
  const retained = new Set(
    Object.entries(config.tables)
      .filter(([, t]) => t.retain)
      .map(([n]) => n),
  );
  const follow = catalog.foreignKeys.filter(
    (fk) => options.everyKey === true || isOwner(catalog, config, fk),
  );
  const scopes = new Map<string, Scope>();
  scopes.set(config.subject.table, {
    table: config.subject.table,
    predicate: `${q(config.subject.key)} = $1`,
    via: [],
    depth: 0,
  });

  let frontier = new Set([config.subject.table]);
  for (let depth = 1; frontier.size > 0 && depth <= MAX_DEPTH; depth++) {
    const expandable = (parent: string): boolean =>
      scopes.has(parent) && !(options.stopAtRetained && retained.has(parent));
    const candidates = new Set<string>();
    for (const fk of follow) {
      if (
        frontier.has(fk.refTable) &&
        expandable(fk.refTable) &&
        !scopes.has(fk.table) &&
        !excluded.has(fk.table)
      ) {
        candidates.add(fk.table);
      }
    }
    for (const table of candidates) {
      const via = follow.filter((fk) => fk.table === table && frontier.has(fk.refTable));
      scopes.set(table, { table, predicate: 'false', via, depth });
    }
    frontier = candidates;
  }

  // A second key may lead to a table found later (an invoice of the person and of her order). It
  // counts too, unless that table is itself found through this one.
  const above = (table: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(table)) return seen;
    seen.add(table);
    for (const fk of scopes.get(table)?.via ?? []) above(fk.refTable, seen);
    return seen;
  };
  for (const scope of scopes.values())
    for (const fk of follow)
      if (
        scope.depth > 0 &&
        fk.table === scope.table &&
        !scope.via.includes(fk) &&
        scopes.has(fk.refTable) &&
        !(options.stopAtRetained && retained.has(fk.refTable)) &&
        !above(fk.refTable).has(scope.table)
      )
        scope.via.push(fk);

  const done = new Set([config.subject.table]);
  const predicate = (table: string): string => {
    const scope = scopes.get(table);
    if (!scope) return 'false';
    if (!done.has(table)) {
      const keys = scope.via.map((fk) => pointsAt(schema, fk, predicate(fk.refTable)));
      scope.predicate = keys.length === 1 ? (keys[0] ?? 'false') : `(${keys.join(' OR ')})`;
      // A row that its own key gives to another customer is his, however it was reached: see `walls.ts`.
      // Reached over her own clear key it cannot be such a row. Where a person wrote `owner` for the
      // table, a declared key named there decides, and only links of the config are held.
      const person = config.subject.table;
      const decided = config.tables[table]?.owner !== undefined;
      const held = scope.via.some((fk) =>
        decided ? fk.source !== 'database' : !(fk.refTable === person && isClearKey(fk, person)),
      );
      const walled = options.everyKey !== true && held;
      // What its own column gives to nobody (empty, a guest) is not hers by the row above it either: a
      // person is asked (`nobodyBelow`). Where a person wrote `owner`, that key decides.
      const said = options.nobodyHers?.get(table);
      const answered = scope.via
        .filter((fk) => said?.has(fk.columns.at(-1) ?? '') === true)
        .map((fk) => pointsAt(schema, fk, predicate(fk.refTable)));
      const nobodys = walled && !decided ? nobodysOwn(catalog, config, table)?.sql : undefined;
      const nobody =
        nobodys !== undefined && answered.length > 0
          ? `(${nobodys} AND NOT coalesce((${answered.join(' OR ')}), false))`
          : nobodys;
      const other = walled ? hisOwn(catalog, config, table) : undefined;
      const his = other !== undefined && nobody !== undefined ? `(${other} OR ${nobody})` : other;
      if (his !== undefined) {
        const declared = scope.via
          .filter((fk) => decided && fk.source === 'database')
          .map((fk) => pointsAt(schema, fk, predicate(fk.refTable)));
        scope.predicate = `(${scope.predicate} AND NOT (${his}${declared.length > 0 ? ` AND NOT coalesce((${declared.join(' OR ')}), false)` : ''}))`;
      }
      if (options.onlyHers === true) {
        const others = scope.via.flatMap((fk) => {
          const hers = predicate(fk.refTable);
          return fk.source === 'config'
            ? [`coalesce(${pointsAt(schema, fk, `NOT coalesce((${hers}), false)`)}, false)`]
            : [];
        });
        if (others.length > 0)
          scope.predicate = `(${scope.predicate} AND NOT (${others.join(' OR ')}))`;
      }
      done.add(table);
    }
    return scope.predicate;
  };
  for (const table of scopes.keys()) predicate(table);
  return scopes;
}

/**
 * Order tables so that every table comes before the tables it references
 * (children first). Self-references are ignored. Tables in a cycle are
 * appended deepest-first.
 */
export function childrenFirst(
  tables: readonly string[],
  foreignKeys: readonly ForeignKeyInfo[],
  depthOf: (t: string) => number = () => 0,
): string[] {
  const set = new Set(tables);
  const edges = foreignKeys.filter(
    (fk) => set.has(fk.table) && set.has(fk.refTable) && fk.table !== fk.refTable,
  );
  const remaining = new Set(tables);
  const order: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((t) => !edges.some((fk) => fk.refTable === t && remaining.has(fk.table)))
      .sort((a, b) => depthOf(b) - depthOf(a) || (a < b ? -1 : a > b ? 1 : 0));
    const next = ready.length > 0 ? ready : [...remaining].sort((a, b) => depthOf(b) - depthOf(a));
    const pick = next[0];
    if (pick === undefined) break;
    order.push(pick);
    remaining.delete(pick);
  }
  return order;
}

/** Order tables so parents come before children (for inserts). Throws on non-self cycles. */
export function parentsFirst(
  tables: readonly string[],
  foreignKeys: readonly ForeignKeyInfo[],
): string[] {
  const set = new Set(tables);
  const edges = foreignKeys.filter(
    (fk) => set.has(fk.table) && set.has(fk.refTable) && fk.table !== fk.refTable,
  );
  const remaining = new Set(tables);
  const order: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((t) => !edges.some((fk) => fk.table === t && remaining.has(fk.refTable)))
      .sort();
    if (ready.length === 0) {
      throw new StonekeepError(
        'CONFIG',
        `Foreign keys form a cycle between tables: ${[...remaining].sort().join(', ')}. ` +
          'Only self-referencing tables are supported for masking.',
      );
    }
    for (const t of ready) {
      order.push(t);
      remaining.delete(t);
    }
  }
  return order;
}
