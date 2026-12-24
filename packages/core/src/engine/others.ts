/**
 * Which of her rows also concern somebody else? A row is followed through every filled key, up to the
 * rows it points at and down to the rows that point at it, until a person is met. The name of a key
 * does not matter here: a key nobody understands may lead to a person, so it counts as one.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { herKeys, holdsKey, keysFor, onlyDigits } from './her-keys.js';
import { isDeed, keyName, namesPerson, namesRole, namesSomebody, personKeys } from './key-names.js';
import { at as tableAt, impliedKeys, plainNames } from './links.js';
import { EVIDENCE, LABEL, type PiiColumn } from './pii.js';
import { nobodysOwn, otherExists } from './walls.js';
import { ROW, type RowId, type RowIds } from './row-plan.js';
import { asText, MATCHES, NE, q } from './sql.js';
import { keysWithoutLink, settledUnrelated } from './unclear-rows.js';
import type { Unsigned } from './unnamed.js';

const PEOPLE =
  /(?:^|_)(?:users?|uzytkownicy|uzytkownik|klien(?:t|ci)|clients?|customers?|buyers?|kupujacy|lekarz(?:e)?|doctors?|pacjen(?:t|ci)|patients?|pracowni(?:k|cy)|employees?|staff|workers?|personel|czlon(?:ek|kowie)|members?|osob(?:a|y)|people|persons?|kursan(?:t|ci)|uczniowie|uczen|students?|studen(?:t|ci)|subskrybenci|subscribers?|abonenci|opiekunowie|opiekun|kierow(?:ca|cy)|drivers?|nauczyciel(?:e)?|teachers?|autor(?:zy)?|authors?|kontakty|contacts?|goscie|guests?|leads?|konta|accounts?|profiles?|profile|rodzice|parents|dzieci|children|handlowcy|sprzedawcy|agents?|agenci)$/;
/** Told by the scanner: a name or a state number, and nothing above that says whose it is. */
const IDENTITY = /(?:^|-)(?:person-name|government-id|date-of-birth)$/;
/** Places where many people work under one founder. */
export const ORGANISATION =
  /(?:^|_)(?:workspaces?|tenants?|organi[sz]ations?|organizacj[ae]|compan(?:y|ies)|firm[ay]|shops?|stores?|sklepy?|teams?|zespol(?:y)?|agenc(?:y|ies)|agencj[ae]|clinics?|klinik[ai]|schools?|szkol[ay]|spolk[ai])$/;

/** Employees of the business. Whom they served is no part of their own data. */
const STAFF =
  /(?:^|_)(?:pracowni(?:k|cy)|employees?|staff|workers?|personel|personnel|kurier(?:zy)?|couriers?|kierow(?:ca|cy)|drivers?|handlowcy|sprzedawcy|konsultan(?:t|ci)|consultants?)$/;

/**
 * A table of the employees, apart from the people of the request: called so, no key from it to the
 * table of people, and the request is not about an employee. A row that also names the employee who
 * handled it (`zamowienia.pracownik_id`) is still the row of the customer. Anything else stays a
 * second table of people, whose rows are somebody else's.
 */
export function isStaff(catalog: Catalog, config: ConnectorConfig, table: string): boolean {
  const person = config.subject.table;
  return (
    table !== person &&
    STAFF.test(normalizeName(table)) &&
    !STAFF.test(normalizeName(person)) &&
    !ORGANISATION.test(normalizeName(person)) &&
    !catalog.foreignKeys.some((fk) => fk.table === table && fk.refTable === person)
  );
}

type Rules = ReadonlyMap<string, readonly PiiColumn[]>;

/** What makes a person of a row that has a name: a way to reach or to recognise somebody. */
const BESIDE =
  /(?:^|-)(?:email|phone|contact|postal-address|address|username|credential|person-number|financial)$/;
const CARRIER = /^(?:carriers?|przewozni(?:k|cy))$/;
/** Names of people that are also names of lists: departments to write to, sets of rights, ledgers. */
const ALSO_LISTS = /(?:^|_)(?:kontakty|contacts?|konta|accounts?|profiles?|profile)$/;

/** `id_tax` where there is a table `ps_tax`: the key of a list, and no number of the state. */
function isKeyOfTable(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): boolean {
  const type = catalog.tables.get(table)?.columns.find((c) => c.name === column)?.udtName ?? '';
  const name = normalizeName(column);
  const what = /^(.+)_id$/.exec(name)?.[1] ?? /^id_(.+)$/.exec(name)?.[1];
  const plain = plainNames(catalog, config.subject.table);
  return (
    what !== undefined &&
    /^int[248]$/.test(type) &&
    [...catalog.tables.keys()].some((t) => ['', 's', 'es'].some((x) => plain(t) === `${what}${x}`))
  );
}

/**
 * Is this another table of people? Its name says so, or its columns do. A lone `name` says nothing: every
 * list has one. It counts when the name of the table is a role, when something beside it belongs to a
 * person, or when a key to it is called like somebody (`opiekun_id`). A person who wrote into the config
 * that a table holds nobody is believed over its columns, but not over a name such as `agents`.
 */
export function holdsPeople(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  rules: Rules,
): boolean {
  if (table === config.subject.table) return true;
  const name = normalizeName(table);
  const settled = settledUnrelated(config, table, catalog.tables.get(table)?.columns ?? []);
  if (PEOPLE.test(name)) return !(settled && ALSO_LISTS.test(name));
  const found = (rules.get(table) ?? []).filter((p) => p.question === undefined);
  const role = found.some((p) => p.role === true) || namesRole(table);
  if ((settled && !role) || catalog.foreignKeys.some((fk) => fk.table === table)) return false;
  if (
    (rules.get(table) ?? []).some(
      (p) =>
        EVIDENCE.test(p.rule) &&
        !LABEL.test(normalizeName(p.column)) &&
        !isKeyOfTable(catalog, config, table, p.column),
    )
  )
    return true;
  const named = found.filter(
    (p) => IDENTITY.test(p.rule) && !isKeyOfTable(catalog, config, table, p.column),
  );
  return (
    // Somebody wrote into the config or the data map that this column says who it is.
    found.some((p) => p.rule === 'override' && p.category === 'identity') ||
    named.some((p) => !LABEL.test(normalizeName(p.column))) ||
    (named.length > 0 &&
      (role ||
        // Every order has a carrier, and a carrier has a phone.
        (!CARRIER.test(plainNames(catalog, config.subject.table)(table)) &&
          found.some((p) => BESIDE.test(p.rule))) ||
        catalog.foreignKeys.some(
          (fk) =>
            fk.refTable === table && fk.columns.some((c) => namesSomebody(c, config.subject.table)),
        )))
  );
}

/**
 * Has a table anything to do with people: something personal in it, or a key that leads to somebody over
 * any number of tables, declared or not? Employees count here.
 */
export function touchingPeople(
  catalog: Catalog,
  config: ConnectorConfig,
  rules: Rules,
): (table: string) => boolean {
  let keys: ForeignKeyInfo[] | undefined;
  const leads = (table: string, seen: Set<string>): boolean => {
    if (seen.has(table)) return false;
    seen.add(table);
    keys ??= [...catalog.foreignKeys, ...impliedKeys(catalog, config)];
    return (
      holdsPeople(catalog, config, table, rules) ||
      keysWithoutLink(catalog, config, table).length > 0 ||
      keys.some((fk) => fk.table === table && leads(fk.refTable, seen))
    );
  };
  return (table) =>
    (rules.get(table) ?? []).some(
      (p) =>
        !LABEL.test(normalizeName(p.column)) &&
        p.question === undefined &&
        !isKeyOfTable(catalog, config, table, p.column),
    ) || leads(table, new Set());
}

/**
 * A list that rows of other tables use, with nothing personal in it but a word the rules also know from
 * people: the `name` of a zone. A table nobody points at may be a guest book, so it is none. Nobody is
 * asked about such a list, but it is said (`lists`): no list of words knows every table of people.
 */
export function usedLists(
  catalog: Catalog,
  config: ConnectorConfig,
  rules: Rules,
): (table: string) => boolean {
  let keys: ForeignKeyInfo[] | undefined;
  return (table) => {
    const columns = rules.get(table) ?? [];
    if (
      columns.length === 0 ||
      !columns.every(
        (p) =>
          LABEL.test(normalizeName(p.column)) || isKeyOfTable(catalog, config, table, p.column),
      ) ||
      holdsPeople(catalog, config, table, rules)
    )
      return false;
    keys ??= [...catalog.foreignKeys, ...impliedKeys(catalog, config)];
    return keys.some((fk) => fk.refTable === table && fk.table !== table);
  };
}

/** Those lists, for the result: not the ones the plan reaches or the config speaks about. */
export function listsToName(
  catalog: Catalog,
  config: ConnectorConfig,
  rules: Rules,
  reached: { has: (table: string) => boolean },
): string[] {
  const isList = usedLists(catalog, config, rules);
  return [...catalog.tables.values()]
    .filter(
      ({ name, columns }) =>
        !reached.has(name) &&
        config.tables[name]?.exclude !== true &&
        !settledUnrelated(config, name, columns) &&
        keysWithoutLink(catalog, config, name).length === 0 &&
        isList(name),
    )
    .map((t) => t.name)
    .sort();
}

/**
 * Lists of the world, the same for everybody. Who typed an entry in (`created_by`) says nothing about the
 * rows that use it. The word is the whole name: in `user_taxes` the one who typed is the one it is about.
 * Not for categories, states or shops: those may be somebody's own.
 */
const OF_THE_WORLD =
  /^(?:countr(?:y|ies)|kraje?|languages?|jezyki?|currenc(?:y|ies)|walut[ay]|regions?|regiony?|provinces?|wojewodztw[ao]|tax(?:es)?|podat(?:ek|ki))$/;

/** Columns that only say who typed an entry of such a list in. Not where rows of the list are hers. */
export const typedIn = (
  catalog: Catalog,
  config: ConnectorConfig,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  table: string,
  column: string,
): boolean =>
  isDeed(column) &&
  OF_THE_WORLD.test(plainNames(catalog, config.subject.table)(table)) &&
  (own.get(table)?.size ?? 0) === 0;

export interface RowsOfOthers {
  /** Her rows that also concern somebody else, with the key that says so. A person is asked. */
  shared: Map<string, Map<RowId, string>>;
  /** Rows that stay only because such a row of hers stays. Nothing to ask: they follow it. */
  follow: Map<string, Map<RowId, string>>;
  /**
   * Rows below hers that a column called like the key of a person, without a foreign key, gives to
   * somebody else: his comment under her post. No key of her own is in them.
   */
  his: Map<string, Map<RowId, string>>;
  /**
   * Her rows that name somebody else themselves, with every column that does. A key to a thing of
   * somebody else (the post she wrote a comment under) names no person; such a row is in `mentions`.
   */
  names: Map<string, Map<RowId, Set<string>>>;
  /** Her rows that point at somebody else or hang below such a row, whatever was decided. */
  mentions: Map<string, Map<RowId, string>>;
  /** Rows that a row naming somebody else points at, directly or over others: his reply to her comment. */
  holds: Map<string, Set<RowId>>;
}

export async function rowsOfOthers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
  isPeople: (table: string) => boolean,
  /** Rows that only a text gives to somebody else. See `signedByOthers`. */
  signed: ReadonlyMap<string, ReadonlyMap<RowId, Unsigned>> = new Map(),
  /** Ask only about these rows; `own` then says what else is hers on the way. */
  start: ReadonlyMap<string, ReadonlySet<RowId>> = own,
  /** Whoever typed a country in counts too: to tell a person over which key somebody stands there. */
  typists = false,
  /**
   * For the plan of a deletion: rows below hers whose own column of a customer names nobody (empty, a
   * guest) count as rows of somebody, so that her row above them is asked about and their link is not
   * emptied in silence. Not in the tables named here: a person said that such rows there are hers.
   */
  nobodyIsSomebody?: ReadonlySet<string>,
): Promise<RowsOfOthers> {
  const passed = (t: string, c: string): boolean => !typists && typedIn(catalog, config, own, t, c);
  const foreignKeys = catalog.foreignKeys.filter((fk) => !passed(fk.table, keyName(fk)));
  const where = (table: string): string => tableAt(catalog, table);
  const person = config.subject.table;
  const active = (t: string): boolean =>
    t !== person && own.has(t) && config.tables[t]?.retain === undefined;
  const isOwn = (t: string, r: RowId): boolean => own.get(t)?.has(r) === true;
  const decided = (t: string): boolean => config.tables[t]?.sharedRows?.action === 'delete';

  const known = await herKeys(client, catalog, config, subject);
  const staff = (t: string): boolean => isStaff(catalog, config, t);
  const withKey = (t: string): boolean => personKeys(catalog, person, t).length > 0;
  /** Columns called like the key of a person that nobody declared as one. */
  const loose = new Map(
    [...catalog.tables.keys()]
      .filter((t) => t !== person && config.tables[t]?.exclude !== true)
      .map((t) => [
        t,
        keysWithoutLink(catalog, config, t).filter(
          (c) =>
            !/(?:mail|email)$/.test(normalizeName(c)) &&
            !passed(t, c) &&
            // Nothing to compare with: another key of the same table already says whose the row is.
            (keysFor(known, c).length > 0 || !withKey(t)),
        ),
      ]),
  );
  const above = new Map<string, boolean>();
  /** Can a row of this table lead to a person at all? */
  const leads = (
    table: string,
    without?: ForeignKeyInfo,
    path: readonly string[] = [],
  ): boolean => {
    const before = without === undefined ? above.get(table) : undefined;
    if (before !== undefined) return before;
    const found =
      (loose.get(table) ?? []).length > 0 ||
      foreignKeys.some(
        (fk) =>
          fk.table === table &&
          fk !== without &&
          fk.refTable !== table &&
          !path.includes(fk.refTable) &&
          !staff(fk.refTable) &&
          (isPeople(fk.refTable) || leads(fk.refTable, undefined, [...path, table])),
      );
    if (without === undefined && path.length === 0) above.set(table, found);
    return found;
  };
  /** Can the rows that point at a table through this key belong to somebody else? */
  const matters = (fk: ForeignKeyInfo, path: readonly string[] = []): boolean =>
    isPeople(fk.table) ||
    leads(fk.table, fk) ||
    foreignKeys.some(
      (down) =>
        down.refTable === fk.table &&
        down.table !== fk.table &&
        !path.includes(down.table) &&
        matters(down, [...path, fk.table]),
    );

  const at = (table: string, row: RowId): string => `${table}\u0000${row}`;
  const tableOf = (node: string): string => node.slice(0, node.indexOf('\u0000'));
  const rowOf = (node: string): RowId => node.slice(node.indexOf('\u0000') + 1);
  const mine = (node: string): boolean => isOwn(tableOf(node), rowOf(node));
  /** child → parent, once for each key. */
  const links: { child: string; parent: string; fk: ForeignKeyInfo }[] = [];
  /** Rows that point at another person themselves. */
  const marks = new Map<string, string>();
  /** The same with every column, and the rows a column without a foreign key gives to another. */
  const says = new Map<string, Set<string>>();
  const his = new Map<string, string>();
  const mark = (node: string, column: string): void => {
    if (!marks.has(node)) marks.set(node, column);
    says.set(node, (says.get(node) ?? new Set<string>()).add(column));
  };
  /** Her rows that a person or an organisation stands behind from below. */
  const pointedAt = new Map<string, string>();

  const filled = (fk: ForeignKeyInfo): string =>
    fk.columns.map((c) => `c.${q(c)} IS NOT NULL`).join(' AND ');
  const pairs = async (
    fk: ForeignKeyInfo,
    side: 'c' | 'p',
    rows: ReadonlySet<RowId>,
  ): Promise<{ c: RowId; p: RowId }[]> => {
    const params: unknown[] = [];
    const inside = `${ids.id(side === 'c' ? fk.table : fk.refTable)} AS ${ROW}, *`;
    const some = `(SELECT ${inside} FROM ${where(side === 'c' ? fk.table : fk.refTable)} WHERE ${ids.among(side === 'c' ? fk.table : fk.refTable, rows, params)})`;
    const other = side === 'c' ? fk.refTable : fk.table;
    const all = `(SELECT ${ids.id(other)} AS ${ROW}, * FROM ${where(other)})`;
    const r = await client.query<{ c: string; p: string }>(
      `SELECT c.${ROW} AS c, p.${ROW} AS p FROM ${side === 'c' ? some : all} c JOIN ${side === 'p' ? some : all} p
         ON ${fk.columns.map((c, i) => `c.${q(c)} = p.${q(fk.refColumns[i] ?? '')}`).join(' AND ')}`,
      params,
    );
    return r.rows;
  };

  const seenUp = new Set<string>();
  const seenDown = new Set<string>();
  const fresh = (seen: Set<string>, table: string, rows: Iterable<RowId>): Set<RowId> => {
    const out = new Set<RowId>();
    for (const r of rows)
      if (!seen.has(at(table, r))) {
        seen.add(at(table, r));
        out.add(r);
      }
    return out;
  };
  const up = async (table: string, all: Iterable<RowId>): Promise<void> => {
    const rows = fresh(seenUp, table, all);
    if (rows.size === 0 || !leads(table)) return;
    for (const column of loose.get(table) ?? []) {
      const params: unknown[] = [subject];
      const among = ids.among(table, rows, params);
      // In a column that names a customer, only a customer who exists is somebody: not a guest (`0`), not
      // one who is gone. Such a row is nobody's, and a person is asked whose it is (`nobodyBelow`).
      const exists = otherExists(catalog, config, table, column);
      // A number she shares with somebody else is hers only with the rest of the unique key.
      const { hers } = holdsKey(catalog, table, column, keysFor(known, column), params, 'hers');
      const value = `btrim(${asText(q(column))})`;
      const r = await client.query<{ k: string }>(
        `SELECT ${ids.id(table)} AS k FROM ${where(table)} WHERE ${among} AND ${value} ${NE} ''${onlyDigits(catalog, config, table, column) ? ` AND ${value} ${MATCHES} '^[0-9]+$'` : ''} AND NOT coalesce(${hers}, false)${exists === undefined ? ' AND $1::text IS NOT NULL' : ` AND ${exists}`}`,
        params,
      );
      for (const { k } of r.rows) {
        mark(at(table, k), column);
        if (namesPerson(column, person) && !withKey(table)) his.set(at(table, k), column);
      }
    }
    if (
      nobodyIsSomebody !== undefined &&
      !nobodyIsSomebody.has(table) &&
      config.tables[table]?.owner === undefined
    ) {
      const nobody = nobodysOwn(catalog, config, table);
      const others = [...rows].filter((r) => !isOwn(table, r));
      if (nobody !== undefined && others.length > 0) {
        const params: unknown[] = [subject];
        const among = ids.among(table, others, params);
        const r = await client.query<{ k: string }>(
          `SELECT ${ids.id(table)} AS k FROM ${where(table)} WHERE ${among} AND ${nobody.sql}`,
          params,
        );
        for (const { k } of r.rows) mark(at(table, k), nobody.columns[0] ?? '');
      }
    }
    // Every filled key counts, also one the config calls no ownership: "not hers" is not "nobody's".
    for (const fk of foreignKeys) {
      // A reply to a ticket in the same table; people who point at each other are no rows of hers.
      if (fk.table !== table || (fk.refTable === table && table === person)) continue;
      if (staff(fk.refTable) || (!isPeople(fk.refTable) && !leads(fk.refTable))) continue;
      if (fk.refTable === person) {
        // A link that only the config knows promises nothing: a guest (`0`) and a customer who is gone
        // are nobody there too, as in a column without any link.
        const gone =
          fk.source === 'database'
            ? ''
            : ` AND EXISTS (SELECT 1 FROM ${where(person)} o WHERE ${fk.columns.map((c, i) => `c.${q(c)} = o.${q(fk.refColumns[i] ?? '')}`).join(' AND ')})`;
        const params: unknown[] = [subject];
        const among = ids.among(table, rows, params);
        const r = await client.query<{ k: string }>(
          `SELECT c.${ROW} AS k FROM (SELECT ${ids.id(table)} AS ${ROW}, * FROM ${where(table)} WHERE ${among}) c
            WHERE ${filled(fk)} AND NOT EXISTS (SELECT 1 FROM ${where(person)} p WHERE p.${q(config.subject.key)} = $1
              AND ${fk.columns.map((c, i) => `c.${q(c)} = p.${q(fk.refColumns[i] ?? '')}`).join(' AND ')})${gone}`,
          params,
        );
        for (const { k } of r.rows) mark(at(table, k), keyName(fk));
        continue;
      }
      const found = await pairs(fk, 'c', rows);
      const next = new Set<RowId>();
      for (const { c, p } of found) {
        if (isPeople(fk.refTable) && !isOwn(fk.refTable, p)) {
          mark(at(table, c), keyName(fk));
          continue;
        }
        links.push({ child: at(table, c), parent: at(fk.refTable, p), fk });
        next.add(p);
      }
      await up(fk.refTable, next);
    }
  };
  const down = async (table: string, all: Iterable<RowId>): Promise<void> => {
    const rows = fresh(seenDown, table, all);
    if (rows.size === 0) return;
    for (const fk of foreignKeys) {
      if (fk.refTable !== table || (fk.table === table && table === person)) continue;
      const firm = ORGANISATION.test(normalizeName(table));
      if (!matters(fk) && !firm) continue;
      const keptOnPurpose = config.tables[fk.table]?.retain !== undefined;
      const found = await pairs(fk, 'p', rows);
      const next = new Set<RowId>();
      for (const { c, p } of found) {
        // A kept record of hers only loses its link.
        if (keptOnPurpose && isOwn(fk.table, c)) continue;
        const name = `${fk.table}.${keyName(fk)}`;
        if (firm || (isPeople(fk.table) && !isOwn(fk.table, c))) {
          if (!pointedAt.has(at(table, p))) pointedAt.set(at(table, p), name);
          if (isPeople(fk.table)) continue;
        }
        if (isPeople(fk.table) && fk.table === person) continue;
        links.push({ child: at(fk.table, c), parent: at(table, p), fk });
        next.add(c);
      }
      await up(fk.table, next);
      await down(fk.table, next);
    }
  };
  for (const [table, list] of signed)
    for (const [row, { column }] of list) mark(at(table, row), column);
  for (const [table, rows] of start) {
    if (!active(table)) continue;
    await up(table, rows);
    await down(table, rows);
  }

  const children = new Map<string, typeof links>();
  const parents = new Map<string, typeof links>();
  for (const l of links) {
    const below = children.get(l.parent) ?? [];
    below.push(l);
    children.set(l.parent, below);
    const over = parents.get(l.child) ?? [];
    over.push(l);
    parents.set(l.child, over);
  }
  const out: RowsOfOthers = {
    shared: new Map(),
    follow: new Map(),
    his: new Map(),
    names: new Map(),
    mentions: new Map(),
    holds: new Map(),
  };
  const note = (to: Map<string, Map<RowId, string>>, node: string, name: string): void => {
    if (!mine(node) || !active(tableOf(node))) return;
    const list = to.get(tableOf(node)) ?? new Map<RowId, string>();
    to.set(tableOf(node), list);
    if (!list.has(rowOf(node))) list.set(rowOf(node), name);
  };
  const under = new Set(pointedAt.keys());
  for (let front = [...marks.keys(), ...under]; front.length > 0;) {
    const next = front
      .flatMap((node) => (parents.get(node) ?? []).map((l) => l.parent))
      .filter((node) => !under.has(node));
    next.forEach((node) => under.add(node));
    front = [...new Set(next)];
  }
  for (const node of under) {
    const list = out.holds.get(tableOf(node)) ?? new Set<RowId>();
    out.holds.set(tableOf(node), list.add(rowOf(node)));
  }
  const closed = (node: string): boolean => mine(node) && decided(tableOf(node));
  for (const [node, name] of his) note(out.his, node, name);

  // Down the keys: what hangs below a row of somebody else is somebody else's too.
  const touched = new Set(marks.keys());
  for (const [node, name] of marks) {
    note(out.shared, node, name);
    note(out.mentions, node, name);
  }
  let open = [...touched].filter((n) => !closed(n));
  while (open.length > 0) {
    const next: string[] = [];
    for (const node of open)
      for (const { child, fk } of children.get(node) ?? []) {
        if (touched.has(child)) continue;
        touched.add(child);
        note(out.mentions, child, keyName(fk));
        const follows = mine(node) && active(tableOf(node));
        note(follows ? out.follow : out.shared, child, keyName(fk));
        if (!closed(child)) next.push(child);
      }
    open = next;
  }
  for (const [node, columns] of says) {
    if (!mine(node) || !active(tableOf(node))) continue;
    const list = out.names.get(tableOf(node)) ?? new Map<RowId, Set<string>>();
    out.names.set(tableOf(node), list.set(rowOf(node), columns));
  }
  // Up the keys: what somebody else's row points at.
  for (const [node, name] of pointedAt) note(out.shared, node, name);
  const held = new Set([...touched, ...pointedAt.keys()]);
  open = [...held].filter((n) => !closed(n));
  while (open.length > 0) {
    const next: string[] = [];
    for (const node of open)
      for (const { parent, fk } of parents.get(node) ?? []) {
        if (held.has(parent)) continue;
        held.add(parent);
        const follows = mine(node) && active(tableOf(node));
        note(follows ? out.follow : out.shared, parent, `${fk.table}.${keyName(fk)}`);
        if (!closed(parent)) next.push(parent);
      }
    open = next;
  }
  return out;
}

/**
 * These rows and the rows of hers that hang below them, through every key. What hangs below a row of
 * somebody else is about that row too.
 */
export async function andBelow(
  client: pg.Client,
  catalog: Catalog,
  ids: RowIds,
  /** Only rows of these; `undefined`: any row. */
  own: ReadonlyMap<string, ReadonlySet<RowId>> | undefined,
  start: ReadonlyMap<string, ReadonlyMap<RowId, unknown> | ReadonlySet<RowId>>,
  /** Without `own`: only rows that meet this condition, and only what hangs below them. */
  only: (table: string, params: unknown[]) => string = () => 'true',
): Promise<Map<string, Set<RowId>>> {
  const out = new Map([...start].map(([t, rows]) => [t, new Set<RowId>(rows.keys())]));
  let frontier = new Map([...out].map(([t, rows]) => [t, new Set(rows)]));
  while (frontier.size > 0) {
    const next = new Map<string, Set<RowId>>();
    for (const [parent, rows] of frontier)
      for (const fk of catalog.foreignKeys) {
        const mine = own?.get(fk.table);
        if (fk.refTable !== parent || rows.size === 0 || (own && (!mine || mine.size === 0)))
          continue;
        if (!catalog.tables.has(fk.table)) continue;
        const params: unknown[] = [];
        const child = mine ? ids.among(fk.table, mine, params) : `(${only(fk.table, params)})`;
        const above = ids.among(parent, rows, params);
        const r = await client.query<{ k: string }>(
          `SELECT ${ids.id(fk.table)} AS k FROM ${tableAt(catalog, fk.table)}
            WHERE ${child} AND (${fk.columns.map(q).join(', ')}) IN
              (SELECT ${fk.refColumns.map(q).join(', ')} FROM ${tableAt(catalog, parent)} WHERE ${above})`,
          params,
        );
        for (const { k } of r.rows) {
          const seen = out.get(fk.table) ?? new Set<RowId>();
          out.set(fk.table, seen);
          if (seen.has(k)) continue;
          seen.add(k);
          const fresh = next.get(fk.table) ?? new Set<RowId>();
          fresh.add(k);
          next.set(fk.table, fresh);
        }
      }
    frontier = next;
  }
  return out;
}
