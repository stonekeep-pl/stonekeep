/**
 * Which rows go, which stay and which links are cut, row by row. A foreign key only says that two
 * rows have to do with each other, so the plan is made of rows, not of tables: whoever runs it later
 * names every row by its key.
 */
import { herContacts, isRealKey, withOthersIn, type Contacts } from './foreign-contacts.js';
import type pg from 'pg';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { joined, sqlOf, type Dialect, type Identity } from './dialect.js';
import { isOwner, type Scope } from './graph.js';
import { isDeed, keyName, personKeys } from './key-names.js';
import type { PiiColumn } from './pii.js';
import { signedByOthers, type Unsigned } from './unnamed.js';
import { widen } from './links.js';
import { rowsOfOthers } from './others.js';
import { keysWithoutLink } from './unclear-rows.js';
import { hisOwn } from './walls.js';
import { plainType, q, qt } from './sql.js';

/** Primary key values as a JSON text, or the place of the row in a table without a key. */
export type RowId = string;
export type Rows = ReadonlySet<RowId>;

/** Name for the id of a row in a subquery; no column of anybody is called like that. */
export const ROW = '"stonekeep: row"';

/** SQL about single rows of the tables of one catalog. */
export class RowIds {
  private constructor(
    readonly schema: string,
    private readonly identities: ReadonlyMap<string, Identity>,
    private readonly sql: Dialect,
  ) {}

  static async read(client: pg.Client, catalog: Catalog): Promise<RowIds> {
    const sql = sqlOf(catalog);
    if (sql.other)
      return new RowIds(catalog.schema, await sql.other.identities(client, catalog), sql);
    const schemas = [
      ...new Set([catalog.schema, ...[...(catalog.far?.values() ?? [])].map((f) => f.schema)]),
    ];
    const types = await client.query<{ s: string; t: string; c: string; y: string }>(
      `SELECT n.nspname AS s, t.relname AS t, a.attname AS c, ${plainType('a.atttypid', 'a.atttypmod')} AS y
         FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = ANY ($1::text[]) AND t.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped`,
      [schemas],
    );
    const of = new Map(types.rows.map((r) => [JSON.stringify([r.s, r.t, r.c]), r.y]));
    // A key declared in the config is a promise of a person, not of the database: two rows may have it.
    const unique = await client.query<{ s: string; t: string; c: string }>(
      `SELECT n.nspname AS s, t.relname AS t, a.attname AS c
         FROM pg_constraint k JOIN pg_class t ON t.oid = k.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
         JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (k.conkey)
        WHERE k.contype = 'p' AND n.nspname = ANY ($1::text[])`,
      [schemas],
    );
    const identities = new Map<string, Identity>();
    for (const table of catalog.tables.keys()) {
      const { schema, name } = catalog.far?.get(table) ?? { schema: catalog.schema, name: table };
      const columns = unique.rows.filter((r) => r.s === schema && r.t === name).map((r) => r.c);
      const names = columns.map((c) => of.get(JSON.stringify([schema, name, c])) ?? 'text');
      identities.set(
        table,
        columns.length > 0
          ? { columns: columns.map(q), types: names, lasting: true }
          : { columns: ['tableoid', 'ctid'], types: ['oid', 'tid'], lasting: false },
      );
    }
    return new RowIds(catalog.schema, identities, sql);
  }

  private of(table: string): Identity {
    return (
      this.identities.get(table) ?? {
        columns: ['tableoid', 'ctid'],
        types: ['oid', 'tid'],
        lasting: false,
      }
    );
  }
  /** Do rows of this table keep their id when they change? */
  lasting(table: string): boolean {
    return this.of(table).lasting;
  }
  /** The id of a row as an expression. */
  id(table: string, alias?: string): string {
    const at = alias === undefined ? '' : `${alias}.`;
    return this.sql.rowId(this.of(table), at);
  }
  /** Condition for exactly these rows; adds its values to `params`. */
  among(table: string, rows: Iterable<RowId>, params: unknown[]): string {
    const values = [...rows].map((r) => JSON.parse(r) as string[]);
    return this.sql.among(this.of(table), values, params);
  }
  /** Ids of the rows a condition selects. `$1` is the key of the person. */
  async select(
    client: pg.Client,
    table: string,
    where: string,
    subject: string,
  ): Promise<Set<RowId>> {
    return this.matching(client, table, where, [subject]);
  }
  async matching(
    client: pg.Client,
    table: string,
    where: string,
    params: readonly unknown[],
  ): Promise<Set<RowId>> {
    const r = await client.query<{ k: string }>(
      `SELECT ${this.id(table)} AS k FROM ${qt(this.schema, table)} WHERE ${where}`,
      [...params],
    );
    return new Set(r.rows.map((x) => x.k));
  }
  async count(
    client: pg.Client,
    table: string,
    where: string,
    params: readonly unknown[],
  ): Promise<number> {
    const r = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${qt(this.schema, table)} WHERE ${where}`,
      [...params],
    );
    return Number(r.rows[0]?.n ?? 0);
  }
}

export type StayReason =
  /** Part of a record that is kept, such as the line of an invoice. */
  | 'kept'
  /** Also points at another person. */
  | 'shared'
  /** A row that stays points at it through a key that may not be empty. */
  | 'needed'
  /**
   * Hers only by a line of the config, and somebody else's e-mail or phone is in it (`withOthersIn`), or another
   * link of the row (`by`) names another customer.
   */
  | 'contact';
export interface Stay {
  reason: StayReason;
  /** `kept`: the kept table. `needed`: `table.column` of the key. `shared`: the other key. */
  by: string;
  /** `needed` by a record that is kept on purpose, which may need what is written in this row. */
  record?: true;
  /** `needed`, as far as anybody can tell: `by` is a table this role may not read (`unreadKeys`). */
  unread?: true;
}

/** A link from rows that stay to rows that go. */
export interface Cut {
  fk: ForeignKeyInfo;
  rows: Set<RowId>;
  /** New value by column. */
  values: ReadonlyMap<string, string | number | null>;
}

export interface RowPlan {
  ids: RowIds;
  /** Rows of the person by table, retained tables included. */
  own: ReadonlyMap<string, Set<RowId>>;
  /** Those of them that stay although the table is not retained. */
  stay: ReadonlyMap<string, ReadonlyMap<RowId, Stay>>;
  /** Her rows that also point at somebody else, whatever was decided, by table and key. */
  shared: ReadonlyMap<string, ReadonlyMap<RowId, string>>;
  /** Rows of somebody else below hers, and what each row of hers says about others: `rowsOfOthers`. */
  his: ReadonlyMap<string, ReadonlyMap<RowId, string>>;
  names: ReadonlyMap<string, ReadonlyMap<RowId, ReadonlySet<string>>>;
  /** Her rows that point at somebody else or hang below such a row. See `rowsOfOthers`. */
  mentions: ReadonlyMap<string, ReadonlyMap<RowId, string>>;
  /** Rows that a text gives to somebody else, or that nothing signs. See `signedByOthers`. */
  signed: ReadonlyMap<string, ReadonlyMap<RowId, Unsigned>>;
  cuts: readonly Cut[];
  /** Both rows go, but the one that points is deleted later: its link is cut before. */
  loops: readonly Cut[];
  /** Such a link that may not be empty: the database would refuse. */
  stuck: readonly ForeignKeyInfo[];
  /** Rows that go on holding the key of a row that is gone; only the config knows the relation. */
  dangling: readonly { fk: ForeignKeyInfo; rows: number }[];
}

/**
 * Does a row that a person called not hers keep this link? Not a key of the database to a thing of hers, such as her
 * category: whoever deletes the thing was told that the link of the other row will be empty.
 */
export const holdsLink = (config: ConnectorConfig, fk: ForeignKeyInfo): boolean =>
  fk.source === 'config' || fk.refTable === config.subject.table;

export const goingRows = (plan: RowPlan, table: string): RowId[] => {
  const stay = plan.stay.get(table);
  return [...(plan.own.get(table) ?? [])].filter((r) => stay?.has(r) !== true);
};

const filled = (fk: ForeignKeyInfo, at = ''): string =>
  fk.columns.map((c) => `${at}${q(c)} IS NOT NULL`).join(' AND ');
const nullable = (catalog: Catalog, fk: ForeignKeyInfo): string[] =>
  fk.columns.filter(
    (c) => catalog.tables.get(fk.table)?.columns.find((x) => x.name === c)?.nullable === true,
  );

export async function planRows(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  scopes: ReadonlyMap<string, Scope>,
  subject: string,
  erases: boolean,
  /** Order in which the tables are emptied. */
  order: readonly string[],
  isPeople: (table: string) => boolean,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
  /** See `rowsOfOthers`. A copy changes no row, so it passes nothing. */
  nobodyIsSomebody?: ReadonlySet<string>,
  /** Tables this role may not read, by the table they have a foreign key to: `unreadKeys`. */
  unread?: ReadonlyMap<string, readonly string[]>,
  /** Rows that a person called not hers: nothing in the plan touches them. */
  notHers?: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<RowPlan> {
  const pinned = (fk: ForeignKeyInfo, r: RowId): boolean =>
    notHers?.get(fk.table)?.has(r) === true && holdsLink(config, fk);
  const { schema } = catalog;
  // Whose rows these are is asked over every link, also undeclared ones and those into other schemas.
  const wide = await widen(client, catalog, config);
  const ids = await RowIds.read(client, wide);
  const retained = (t: string): boolean => config.tables[t]?.retain !== undefined;
  const excluded = (t: string): boolean => config.tables[t]?.exclude === true;
  const person = config.subject.table;
  const active = [...scopes.keys()].filter((t) => !retained(t));
  const own = new Map<string, Set<RowId>>();
  for (const { table, predicate } of scopes.values())
    own.set(table, await ids.select(client, table, predicate, subject));
  const ownPredicate = (t: string): string => scopes.get(t)?.predicate ?? 'false';

  /** Rows of a child with the row of the person they point at. */
  const links: { fk: ForeignKeyInfo; pairs: [child: RowId, parent: RowId][] }[] = [];
  for (const fk of catalog.foreignKeys) {
    if (!scopes.has(fk.refTable) || retained(fk.refTable)) continue;
    if (!catalog.tables.has(fk.table) || (own.get(fk.refTable)?.size ?? 0) === 0) continue;
    const wanted = [...new Set(fk.refColumns)].map(q).join(', ');
    const r = await client.query<{ c: string; p: string }>(
      `SELECT ${ids.id(fk.table, 'c')} AS c, p.${ROW} AS p FROM ${qt(schema, fk.table)} c
         JOIN (SELECT ${wanted}, ${ids.id(fk.refTable)} AS ${ROW} FROM ${qt(schema, fk.refTable)} WHERE ${ownPredicate(fk.refTable)}) p
           ON ${joined(fk)}`,
      [subject],
    );
    links.push({ fk, pairs: r.rows.map((x) => [x.c, x.p]) });
  }

  /** Is a row of the child a part of the parent, or does it only mention it? */
  const partOf = (fk: ForeignKeyInfo): boolean =>
    fk.table !== person &&
    (config.tables[fk.table]?.owner !== undefined
      ? isOwner(catalog, config, fk)
      : nullable(catalog, fk).length === 0 || personKeys(catalog, person, fk.table).length === 0);

  const stay = new Map<string, Map<RowId, Stay>>(active.map((t) => [t, new Map()]));
  for (const table of active) {
    if (table === person) continue;
    for (const fk of catalog.foreignKeys) {
      if (fk.table !== table || fk.refTable === table) continue;
      if (retained(fk.refTable) && partOf(fk)) {
        const rows = await ids.select(
          client,
          table,
          `(${ownPredicate(table)}) AND ${filled(fk)}`,
          subject,
        );
        for (const r of rows)
          if (!stay.get(table)?.has(r))
            stay.get(table)?.set(r, { reason: 'kept', by: fk.refTable });
      }
    }
  }
  const signed = await signedByOthers(client, catalog, config, ids, own, subject, pii);
  const { shared, follow, his, names, mentions } = await rowsOfOthers(
    client,
    wide,
    config,
    ids,
    own,
    subject,
    isPeople,
    signed,
    own,
    false,
    nobodyIsSomebody,
  );
  // A link that only the config declares, over which nothing in the database gives her the row. Where the row names
  // another customer, by a link of its own or by his address, no answer of anybody takes it.
  if (erases) {
    const certain = new Set(
      links.flatMap(({ fk, pairs }) =>
        fk.source === 'database' ? pairs.map(([c]) => `${fk.table} ${c}`) : [],
      ),
    );
    let hers: Contacts | undefined;
    for (const table of active) {
      if (table === person) continue;
      const declared = [
        ...new Set(
          links.flatMap(({ fk, pairs }) =>
            fk.table === table && fk.source === 'config' && fk.refTable === person
              ? pairs.map(([c]) => c)
              : [],
          ),
        ),
      ].filter(
        (r) =>
          own.get(table)?.has(r) === true &&
          !certain.has(`${table} ${r}`) &&
          stay.get(table)?.has(r) !== true,
      );
      if (declared.length === 0) continue;
      const linking = new Set([
        ...personKeys(catalog, person, table).map(keyName),
        ...keysWithoutLink(catalog, config, table),
      ]);
      for (const r of declared) {
        // What an employee typed in or handled (`dodane_przez`) is still hers.
        const by = [...(names.get(table)?.get(r) ?? [])].find((c) => linking.has(c) && !isDeed(c));
        if (by !== undefined) stay.get(table)?.set(r, { reason: 'contact', by });
      }
      const rest = declared.filter((r) => stay.get(table)?.has(r) !== true);
      hers ??= await herContacts(client, catalog, config, ids, own, subject);
      const theirs = await withOthersIn(
        ...([client, catalog, config, ids, table, rest, subject, hers, undefined, true] as const),
      );
      for (const r of theirs) stay.get(table)?.set(r, { reason: 'contact', by: '' });
      // Nothing to ask about them: both answers would keep them.
      for (const r of declared)
        if (stay.get(table)?.get(r)?.reason === 'contact') shared.get(table)?.delete(r);
      if (shared.get(table)?.size === 0) shared.delete(table);
    }
  }
  for (const [list, asked] of [
    [shared, true],
    [follow, false],
  ] as const)
    for (const [table, rows] of list)
      for (const [r, by] of rows)
        if (
          (!asked || config.tables[table]?.sharedRows?.action !== 'delete') &&
          !stay.get(table)?.has(r)
        )
          stay.get(table)?.set(r, { reason: 'shared', by });

  // Rows that no real key gives to her, straight or over the rows above them: only somebody's word does.
  if (erases) {
    const real = new Map<string, Set<RowId>>([[person, own.get(person) ?? new Set<RowId>()]]);
    for (let grown = true; grown;) {
      grown = false;
      for (const { fk, pairs } of links)
        if (isRealKey(catalog, config, fk))
          for (const [c, p] of pairs) {
            if (real.get(fk.refTable)?.has(p) !== true || own.get(fk.table)?.has(c) !== true)
              continue;
            if (real.get(fk.table)?.has(c) === true) continue;
            real.set(fk.table, (real.get(fk.table) ?? new Set<RowId>()).add(c));
            grown = true;
          }
    }
    let hers: Contacts | undefined;
    for (const table of active) {
      const said = [...(own.get(table) ?? [])].filter(
        (r) => real.get(table)?.has(r) !== true && stay.get(table)?.has(r) !== true,
      );
      if (table === person || said.length === 0) continue;
      hers ??= await herContacts(client, catalog, config, ids, own, subject);
      for (const r of await withOthersIn(client, catalog, config, ids, table, said, subject, hers))
        stay.get(table)?.set(r, { reason: 'contact', by: '' });
    }
  }

  const goes = (table: string, r: RowId): boolean =>
    erases && own.get(table)?.has(r) === true && stay.get(table)?.has(r) === false;
  /** What a link may be overwritten with, or undefined when it has to stay. */
  const replacement = (fk: ForeignKeyInfo): Map<string, string | number | null> | undefined => {
    const settings = config.tables[fk.table];
    const given = new Map<string, string | number | null>();
    const reference = settings?.retain?.reference ?? null;
    for (const c of fk.columns) {
      const value =
        settings?.placeholder[c] ??
        (reference !== null && typeof reference === 'object' ? reference[c] : reference);
      if (value !== undefined && value !== null) given.set(c, value);
    }
    if (given.size > 0) return given;
    const free = nullable(catalog, fk);
    return free.length > 0 ? new Map(free.map((c) => [c, null])) : undefined;
  };

  // Nobody can say which of her rows a table needs that this role may not read: all of them stay.
  if (erases)
    for (const [table, by] of unread ?? [])
      for (const r of own.get(table) ?? [])
        if (stay.get(table)?.has(r) === false)
          stay.get(table)?.set(r, { reason: 'needed', by: by.join(', '), unread: true });

  // A row that stays keeps its own parts, and the rows it cannot do without.
  for (let changed = true; changed;) {
    changed = false;
    for (const { fk, pairs } of links) {
      // A relation that only the config knows does not stop the database.
      const bound =
        fk.source === 'database' &&
        (excluded(fk.table)
          ? fk.onDelete === 'a' || fk.onDelete === 'r'
          : replacement(fk) === undefined);
      const part = partOf(fk) && isOwner(catalog, config, fk);
      for (const [c, p] of pairs) {
        const above = stay.get(fk.refTable)?.get(p);
        const mine = stay.get(fk.table);
        if (
          part &&
          mine &&
          own.get(fk.table)?.has(c) === true &&
          !mine.has(c) &&
          (above?.reason === 'kept' || above?.reason === 'shared' || above?.reason === 'contact')
        ) {
          mine.set(c, { reason: above.reason, by: above.by });
          changed = true;
        }
        if (
          (bound || (fk.source === 'database' && pinned(fk, c))) &&
          goes(fk.refTable, p) &&
          !goes(fk.table, c)
        ) {
          const who = mine?.get(c);
          const record =
            (retained(fk.table) && own.get(fk.table)?.has(c) === true) ||
            who?.reason === 'kept' ||
            who?.record === true;
          stay.get(fk.refTable)?.set(p, {
            reason: 'needed',
            by: `${fk.table}.${fk.columns.join('+')}`,
            ...(record ? { record } : {}),
          });
          changed = true;
        }
      }
    }
  }

  const cuts: Cut[] = [];
  const loops: Cut[] = [];
  const stuck: ForeignKeyInfo[] = [];
  const dangling: { fk: ForeignKeyInfo; rows: number }[] = [];
  const place = new Map(order.map((t, i) => [t, i]));
  for (const { fk, pairs } of links) {
    if (excluded(fk.table)) continue;
    const values = replacement(fk);
    // Detaching a retained record from the person is its rule, also when her row stays. A link to any other row
    // goes only with that row: seven receipts once lost the card that she and her husband went on using.
    const always =
      retained(fk.table) && scopes.has(fk.table) && fk.refTable === config.subject.table;
    const rows = new Set(
      pairs
        // Somebody else's record in the same table keeps its link to a row that stays, such as a note.
        // A link straight to the person goes: it says that she handled the record.
        .filter(
          ([c, p]) => (always || goes(fk.refTable, p)) && !goes(fk.table, c) && !pinned(fk, c),
        )
        .map(([c]) => c),
    );
    // Only the config knows this link: the row of another customer keeps it, and that is said.
    const his = fk.source === 'database' ? undefined : hisOwn(catalog, config, fk.table);
    if (his !== undefined && rows.size > 0) {
      const params: unknown[] = [subject];
      const among = ids.among(fk.table, rows, params);
      for (const r of await ids.matching(client, fk.table, `${among} AND ${his}`, params))
        rows.delete(r);
    }
    if (values && rows.size > 0) cuts.push({ fk, rows, values });
    if (fk.source === 'config') {
      const gone = new Set(pairs.filter(([, p]) => goes(fk.refTable, p)).map(([c]) => c));
      const left = pairs.filter(
        ([c]) =>
          gone.has(c) &&
          !goes(fk.table, c) &&
          !pinned(fk, c) &&
          // Named already, with the reason.
          stay.get(fk.table)?.get(c)?.reason !== 'contact' &&
          !(values && rows.has(c)),
      ).length;
      if (left > 0) dangling.push({ fk, rows: left });
    }
    // PostgreSQL looks at keys when the statement is over, so rows of one table may go together.
    if (fk.table === fk.refTable && !catalog.sql?.other) continue;
    if ((place.get(fk.table) ?? -1) < (place.get(fk.refTable) ?? -1)) continue;
    const loop = new Set(
      pairs.filter(([c, p]) => goes(fk.refTable, p) && goes(fk.table, c)).map(([c]) => c),
    );
    if (loop.size === 0 || fk.source === 'config') continue;
    if (values) loops.push({ fk, rows: loop, values });
    else stuck.push(fk);
  }
  return { ids, own, stay, shared, his, names, mentions, signed, cuts, loops, stuck, dangling };
}
