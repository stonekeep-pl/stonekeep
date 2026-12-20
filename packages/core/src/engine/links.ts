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
import { sqlOf } from './dialect.js';
import { bareName, namesSomebody } from './key-names.js';
import { q, qt } from './sql.js';

/** `wątek` and `wątki`, `przesyłka` and `przesyłki`, `category` and `categories`: one root. */
const root = (word: string): string => {
  const w = word.replace(/s$/, '').replace(/[aeiouy]+$/, '');
  return w.replace(/e([^aeiouy])$/, '$1');
};
/** A row above in the same table. */
const ABOVE = /^(?:parent|rodzic|nadrzedn\w*|reply_to|in_reply_to|odpowiedz_na|root)$/;

/** Columns called like the key of a table that is there, of the same type, that nobody declared. */
export function impliedKeys(catalog: Catalog, config: ConnectorConfig): ForeignKeyInfo[] {
  const person = config.subject.table;
  const targets = [...catalog.tables.values()].flatMap((t) => {
    const [key, second] = t.primaryKey;
    const type = t.columns.find((c) => c.name === key)?.udtName;
    return key === undefined || second !== undefined || type === undefined || t.name === person
      ? []
      : [{ name: t.name, key, type, root: root(normalizeName(t.name)) }];
  });
  return [...catalog.tables.values()].flatMap((table) =>
    table.columns.flatMap((column): ForeignKeyInfo[] => {
      const bare = bareName(column.name);
      if (bare === normalizeName(column.name) || bare.length < 3) return [];
      if (
        namesSomebody(column.name, person) ||
        config.tables[table.name]?.notPerson.some((n) => n.column === column.name) === true ||
        catalog.foreignKeys.some(
          (fk) => fk.table === table.name && fk.columns.includes(column.name),
        )
      )
        return [];
      const fits = targets.filter(
        (t) =>
          t.type === column.udtName &&
          (ABOVE.test(bare) ? t.name === table.name : t.root.length >= 3 && t.root === root(bare)),
      );
      const [to] = fits;
      // Two tables with such a name: the column says nothing certain.
      if (to === undefined || fits.length > 1) return [];
      return [
        {
          name: `implied ${table.name}.${column.name}`,
          table: table.name,
          columns: [column.name],
          refTable: to.name,
          refColumns: [to.key],
          onDelete: 'a',
          onUpdate: 'a',
          source: 'config',
          ...(catalog.sql ? { exact: true as const } : {}),
        },
      ];
    }),
  );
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
