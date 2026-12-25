/**
 * Every link that can say whose a row is. A declared key to another table of the same schema is only the
 * plain case: a thread may be a row of the same table, live in another schema, or be named by a column
 * that nobody declared as a key. This view is for questions about other people only. What the plan
 * deletes still goes by declared keys.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import { introspect, type Catalog, type ForeignKeyInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf, type OtherServer } from './dialect.js';
import { givesWay, namesSomebody } from './key-names.js';
import { q, qt } from './sql.js';

/** `wątek` and `wątki`, `przesyłka` and `przesyłki`, `category` and `categories`: one root. */
const root = (word: string): string => {
  // `adres` and `adresy`, `address` and `addresses`: an `s` may be the plural or the word itself, so both
  // ends go as long as enough is left to tell `kasa` from `kosa`.
  let w = word;
  for (;;) {
    const bare = w.replace(/[aeiouy]+$/, '');
    const next = bare !== w ? bare : w.replace(/s$/, '');
    if (next === w || next.length < 3) break;
    w = next;
  }
  return w.replace(/e([^aeiouy])$/, '$1');
};
/** A row above in the same table. */
const ABOVE = /^(?:parent|rodzic|nadrzedn\w*|reply_to|in_reply_to|odpowiedz_na|root)$/;
/** The same without `_id`: `post_parent` in `wp_posts`. */
const ABOVE_BARE = /^(?:(\w+)_)?(?:parent|rodzic)$/;
/** What the row there is for: `id_address_delivery`, `id_address_invoice`. */
const ROLE =
  /_(?:delivery|shipping|invoice|billing|payment|return|dostaw[ay]?|wysylk[ai]?|faktur[ay]?|platnosc[i]?|zwrot[u]?)$/;
/** Which one of them: `parent_order_id`, `pierwotne_zamowienie_id`. */
const WHICH = /^(?:parent|original|source|pierwotn\w*|nadrzedn\w*|zrodlow\w*)_/;
/** "Seen up to here", not a link: `id_last_order` of an employee. */
const UP_TO = /(?:^|_)(?:last|latest|ostatni\w*|next|nastepn\w*)(?:_|$)/;

/** `zamówienie_id`, `id_zamówienia`, `orderId`: the key. `zamówienie_nr`: the number people write. */
function nameOfKey(column: string): { words: string; kind: 'id' | 'number' } | undefined {
  const n = normalizeName(column);
  const id = /^(.+)_(?:id|uuid|key|fk)$/.exec(n)?.[1] ?? /^(?:id|uuid|fk)_(.+)$/.exec(n)?.[1];
  if (id !== undefined) return { words: id, kind: 'id' };
  const number =
    /^(.+)_(?:nr|no|num|numer|number)$/.exec(n)?.[1] ??
    /^(?:nr|no|numer|number)_(.+)$/.exec(n)?.[1];
  return number === undefined ? undefined : { words: number, kind: 'number' };
}
/** The last word by its root, the words before it as they are. */
const phrase = (words: string): string => {
  const list = words.split('_');
  return [...list.slice(0, -1), root(list.at(-1) ?? '')].join('_');
};
const [POSTS, ORDER] = [phrase('posts'), phrase('order')];
const NUMBER = /^(?:nr|no|num|numer|number)$/;
/** Codes that mean one thing wherever they are written, as long as they are unique there. */
const CODE = /^(?:sku|ean|isbn|gtin|uuid|guid)$/;

const family = (udtName: string): string =>
  /^int[248]$/.test(udtName)
    ? 'int'
    : /^(?:text|varchar|bpchar|citext)$/.test(udtName)
      ? 'text'
      : udtName;

/** Columns of one schema that are unique by themselves, the primary key included. */
export async function uniqueColumns(
  client: pg.Client,
  schema: string,
  other?: OtherServer,
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const read = async (): Promise<{ t: string; c: string }[]> =>
    (
      await client.query<{ t: string; c: string }>(
        `SELECT t.relname AS t, a.attname AS c
       FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
      WHERE n.nspname = $1 AND i.indisunique AND i.indnkeyatts = 1 AND i.indexprs IS NULL AND i.indpred IS NULL`,
        [schema],
      )
    ).rows;
  const out = new Map<string, Set<string>>();
  for (const { t, c } of await (other ? other.unique(client, schema) : read()))
    out.set(t, (out.get(t) ?? new Set<string>()).add(c));
  return out;
}

const PLAIN = new WeakMap<Catalog['tables'], Map<string, (table: string) => string>>();
/**
 * Names of tables without the word of the program: when nearly all tables begin with `wp_` or `ps_`, it
 * names the program and not the table. `user_taxes` in such a database keeps its first word, and so it does
 * where most tables are called `user_...`: a word for a person says whose the rows are.
 */
export function plainNames(catalog: Catalog, person: string): (table: string) => string {
  const known = PLAIN.get(catalog.tables) ?? new Map<string, (table: string) => string>();
  PLAIN.set(catalog.tables, known);
  const before = known.get(person);
  if (before) return before;
  const first = new Map<string, number>();
  for (const t of catalog.tables.values()) {
    const [word = '', more] = normalizeName(t.name).split('_');
    if (more !== undefined) first.set(word, (first.get(word) ?? 0) + 1);
  }
  const program = [...first].find(
    ([word, k]) => k >= 3 && k >= catalog.tables.size * 0.6 && !namesSomebody(`${word}_id`, person),
  )?.[0];
  const plain = (table: string): string => {
    const n = normalizeName(table);
    return program !== undefined && n.startsWith(`${program}_`) ? n.slice(program.length + 1) : n;
  };
  known.set(person, plain);
  return plain;
}

export interface Pointer {
  table: string;
  column: string;
  refTable: string;
  refColumn: string;
  /** Can be compared as they are; otherwise one of them is a text and both are compared as one. */
  sameType: boolean;
  /** Only rows there with this value: the orders among the posts of WordPress. */
  where?: { column: string; value: string };
}

/**
 * Columns whose name points to a table that is there, and whose type can hold its key, that nobody
 * declared. An equal number alone says nothing: a key 1 is in every table. When a name fits several
 * tables only by its last word, all of them are returned.
 */
export function pointers(
  catalog: Catalog,
  config: ConnectorConfig,
  unique: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  /** Leave out columns that may name a person: whose a row is, is asked about them elsewhere. */
  strict = false,
): Pointer[] {
  const person = config.subject.table;
  const tables = [...catalog.tables.values()].filter((t) => t.name !== person);
  const plain = plainNames(catalog, person);
  const called = tables.map((t) => ({ t, p: phrase(plain(t.name)) }));
  // A name is read once for its table, not once for every column it is compared with.
  const phraseOf = new Map(called.map((f) => [f.t.name, f.p]));
  return [...catalog.tables.values()].flatMap((table) =>
    table.columns.flatMap((column): Pointer[] => {
      const n = normalizeName(column.name);
      const named = nameOfKey(column.name);
      // `guest_id` may be a person, and where there is a table of guests it is a key to it.
      const wanted = named === undefined ? undefined : phrase(named.words);
      const exactly = wanted === undefined ? [] : called.filter((f) => f.p === wanted);
      if (
        (namesSomebody(column.name, person) &&
          (exactly.length === 0 || (strict && !givesWay(column.name, person)))) ||
        UP_TO.test(n) ||
        config.tables[table.name]?.notPerson.some((x) => x.column === column.name) === true ||
        catalog.foreignKeys.some(
          (fk) => fk.table === table.name && fk.columns.includes(column.name),
        )
      )
        return [];
      const to = (refTable: string, refColumn: string | undefined): Pointer[] => {
        const type = catalog.tables
          .get(refTable)
          ?.columns.find((c) => c.name === refColumn)?.udtName;
        if (refColumn === undefined || type === undefined) return [];
        if (refTable === table.name && refColumn === column.name) return [];
        const [a, b] = [family(column.udtName), family(type)];
        return a === b || a === 'text' || b === 'text'
          ? [{ table: table.name, column: column.name, refTable, refColumn, sameType: a === b }]
          : [];
      };
      const keyOf = (t: string): string | undefined => {
        const { primaryKey = [] } = catalog.tables.get(t) ?? {};
        return primaryKey.length === 1
          ? primaryKey[0]
          : [...(unique.get(t) ?? [])].find((c) => /^(?:id|uuid)$/.test(normalizeName(c)));
      };
      const above = ABOVE_BARE.exec(n);
      if (
        table.name !== person &&
        ((named && ABOVE.test(named.words)) ||
          (above && (above[1] === undefined || phrase(above[1]) === phraseOf.get(table.name))))
      )
        return to(table.name, keyOf(table.name));
      // The same unique column there: `order_number` in payments and in orders, or a `sku`.
      const same = tables.flatMap((t) =>
        [...(unique.get(t.name) ?? [])]
          .filter(
            (c) =>
              normalizeName(c) === n &&
              t.name !== table.name &&
              !t.primaryKey.includes(c) &&
              (CODE.test(n) || (wanted !== undefined && wanted === phraseOf.get(t.name))),
          )
          .flatMap((c) => to(t.name, c)),
      );
      if (same.length > 0 || !named) return same;
      // The whole name first: `id_order_state` is a state where there is such a table, never an order.
      const fits = (words: string): typeof called => {
        const wanted = phrase(words);
        if (wanted.length < 3) return [];
        const exact = called.filter((f) => f.p === wanted);
        if (exact.length > 0) return exact;
        // `order_id` for `woocommerce_orders`, then `original_order_id` for `orders`.
        const longer = called.filter((f) => f.p.endsWith(`_${wanted}`));
        return longer.length > 0
          ? longer
          : called.filter((f) => f.p.length >= 3 && wanted.endsWith(`_${f.p}`));
      };
      const { words } = named;
      const tried = [words, words.replace(ROLE, ''), words.replace(WHICH, '')].map(fits);
      const whose = tried.find((f) => f.length > 0);
      // A known product, not a guess: WooCommerce kept its orders in `wp_posts` before it had a table.
      const posts = called.find(
        (f) => f.p === POSTS && f.t.columns.some((c) => c.name === 'post_type'),
      );
      if (whose === undefined && posts && wanted === ORDER)
        return to(posts.t.name, keyOf(posts.t.name)).map((p) => ({
          ...p,
          where: { column: 'post_type', value: 'shop_order' },
        }));
      return (whose ?? []).flatMap(({ t }) => {
        const number = [...(unique.get(t.name) ?? [])].find((c) => NUMBER.test(normalizeName(c)));
        return to(t.name, named.kind === 'number' ? (number ?? keyOf(t.name)) : keyOf(t.name));
      });
    }),
  );
}

/** The same as keys, where the column says one thing only: for the question whose a row is. */
export function impliedKeys(catalog: Catalog, config: ConnectorConfig): ForeignKeyInfo[] {
  const all = pointers(catalog, config, undefined, true);
  return all
    .filter(
      (p) =>
        p.sameType &&
        p.where === undefined &&
        all.filter((x) => x.table === p.table && x.column === p.column).length === 1,
    )
    .map((p) => ({
      name: `implied ${p.table}.${p.column}`,
      table: p.table,
      columns: [p.column],
      refTable: p.refTable,
      refColumns: [p.refColumn],
      onDelete: 'a',
      onUpdate: 'a',
      source: 'config',
      ...(catalog.sql ? { exact: true as const } : {}),
    }));
}

/** A key from one schema into another. `c`, `rc`: the columns on both sides, as JSON. */
export type FarKey = Record<'s' | 't' | 'rs' | 'rt' | 'c' | 'rc' | 'n', string>;

const farKeys = async (client: pg.Client): Promise<FarKey[]> =>
  (
    await client.query<FarKey>(
      `SELECT k.conname AS n, n.nspname AS s, c.relname AS t, rn.nspname AS rs, rc.relname AS rt,
            (SELECT json_agg(a.attname ORDER BY x.ord) FROM unnest(k.conkey) WITH ORDINALITY x(num, ord)
               JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = x.num)::text AS c,
            (SELECT json_agg(a.attname ORDER BY x.ord) FROM unnest(k.confkey) WITH ORDINALITY x(num, ord)
               JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = x.num)::text AS rc
       FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_class rc ON rc.oid = k.confrelid JOIN pg_namespace rn ON rn.oid = rc.relnamespace
      WHERE k.contype = 'f' AND k.conparentid = 0 AND n.nspname <> rn.nspname`,
    )
  ).rows;

/** Where a table of this view really is. */
export const at = (catalog: Catalog, table: string): string => {
  const far = catalog.far?.get(table);
  return far === undefined ? qt(catalog.schema, table) : qt(far.schema, far.name);
};

/**
 * The catalog with undeclared links, and with the tables of other schemas that keys lead to or come
 * from, as `schema.table`. Read only when there is such a key.
 */
export async function widen(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
): Promise<Catalog> {
  const { other } = sqlOf(catalog);
  const across = await (other ? other.farKeys(client) : farKeys(client));
  const read = other ? other.introspect : introspect;
  const tables = new Map(catalog.tables);
  const foreignKeys = [...catalog.foreignKeys, ...impliedKeys(catalog, config)];
  const far = new Map<string, { schema: string; name: string }>();
  const key = (s: string, t: string): string =>
    s === catalog.schema ? t : farKey(s, t, (k) => catalog.tables.has(k));
  const seen = new Set([catalog.schema]);
  for (let grown = true; grown;) {
    grown = false;
    for (const fk of across)
      for (const schema of [fk.s, fk.rs]) {
        if (seen.has(schema) || !(seen.has(fk.s) || seen.has(fk.rs))) continue;
        seen.add(schema);
        grown = true;
        const there = await read(client, schema);
        for (const [name, info] of there.tables) {
          tables.set(key(schema, name), { ...info, name: key(schema, name) });
          far.set(key(schema, name), { schema, name });
        }
        for (const k of there.foreignKeys)
          foreignKeys.push({
            ...k,
            table: key(schema, k.table),
            refTable: key(schema, k.refTable),
          });
      }
  }
  for (const fk of across) {
    const [table, refTable] = [key(fk.s, fk.t), key(fk.rs, fk.rt)];
    if (!tables.has(table) || !tables.has(refTable)) continue;
    foreignKeys.push({
      name: fk.n,
      table,
      columns: JSON.parse(fk.c) as string[],
      refTable,
      refColumns: JSON.parse(fk.rc) as string[],
      onDelete: 'a',
      onUpdate: 'a',
      source: 'database',
    });
  }
  return { ...catalog, tables, foreignKeys, ...(far.size > 0 ? { far } : {}) };
}

/** `schema.table`, unless a table of the main schema is literally called so. */
export const farKey = (schema: string, table: string, taken: (key: string) => boolean): string => {
  const plain = `${schema}.${table}`;
  return taken(plain) ? `${q(schema)}.${q(table)}` : plain;
};
