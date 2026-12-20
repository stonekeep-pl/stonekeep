/**
 * Values that point at her and at nobody else: her e-mail, her phone, the numbers the state or another
 * system gave her. They are looked for inside longer texts and JSON as well: WooCommerce writes name,
 * street, e-mail and phone of every order into one string. A first name or a town is never looked for,
 * nor is a value that a second person of the table has too.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { herKeys } from './her-keys.js';
import type { PiiColumn } from './pii.js';
import { sqlOf } from './dialect.js';
import { personKeys } from './key-names.js';
import { isOwner } from './graph.js';
import type { RowId, RowIds } from './row-plan.js';
import { q, qt } from './sql.js';

const MAIL = /(?:^|_)(?:e_?)?mail(?:e|s)?$/;
const PHONE = /(?:^|_)(?:telefon\w*|tel|phone\w*|mobile|komorka|komorkowy|gsm)(?:_|$)/;
const NUMBER_RULE = /(?:^|-)(?:government-id|person-number|tax-number|external-account)$/;
/**
 * The same value as other programs write it: `anna%40x.pl` in an address, `&#64;` in HTML, `\u0040` in
 * JSON. The text is compared in small letters.
 */
const written = (sign: string, hex: string, names: readonly string[]): string =>
  `(?:${[sign, `%${hex}`, `&#0*${String(parseInt(hex, 16))};`, `&#x0*${hex};`, ...names, `\\\\u00${hex}`].join('|')})`;
const AT = written('@', '40', ['&commat;']);
const PLUS = written('\\+', '2b', ['&plus;']);
/** An escape before a value is no letter of it: `%3Danna@x.pl`, `\nanna@x.pl`. */
const ESCAPE = '%[0-9a-f]{2}|\\\\[nrtbf]|\\\\u[0-9a-f]{4}';
/** What people and programs write between digits: spaces of every kind, dashes, dots, brackets. */
const BETWEEN =
  '[ \\t\\r\\n.()/\\u00a0\\u1680\\u2000-\\u200b\\u2010-\\u2015\\u202f\\u205f\\u2060\\u3000\\ufeff-]';
const GAP = `(?:${BETWEEN}|%20|%a0|%c2%a0|&nbsp;|&#160;|&#xa0;|\\\\u00a0)*`;

const escaped = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '\\$&');
const mailbox = (v: string): string =>
  v
    .split('@')
    .map((part) => part.split('+').map(escaped).join(PLUS))
    .join(AT);
const apart = (digits: string): string => digits.split('').join(GAP);
/** Digits alone: not a piece of a longer number. */
const digitsOf = (digits: string, prefix = ''): string =>
  `(?:^|[^0-9]|${ESCAPE})${prefix}${apart(digits)}(?:$|[^0-9])`;

/**
 * A pattern for one value, matched against the text in small letters. PostgreSQL, ICU (MySQL) and PCRE
 * (MariaDB) read it the same way: `own-values.int.test.ts` asks each of them.
 */
export function patternOf(
  kind: 'mail' | 'phone' | 'number' | 'text',
  value: string,
): string | undefined {
  const v = value.trim().toLowerCase();
  if (kind === 'mail')
    // Not `hanna@x.pl` for `anna@x.pl`, nor `anna@x.pl.example`; a full stop may end the sentence.
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
      ? `(?:^|[^a-z0-9._%+-]|${ESCAPE})${mailbox(v)}(?:$|[^a-z0-9.-]|\\.(?:$|[^a-z0-9]))`
      : undefined;
  const digits = v.replace(/\D/g, '');
  if (kind === 'phone') {
    if (digits.length < 9) return undefined;
    // A prefix is marked as one, or it is the Polish one or that of her own record. Any other digits in
    // front make it another number.
    const own = digits.slice(0, -9).replace(/^0+/, '');
    const bare = [...new Set(['48', ...(own === '' ? [] : [own])])].join('|');
    return digitsOf(digits.slice(-9), `(?:(?:(?:${PLUS}|00)${GAP}[0-9]{1,3}|${bare})${GAP})?`);
  }
  if (/^[\d\s.()/-]+$/.test(v)) return digits.length >= 7 ? digitsOf(digits) : undefined;
  // `cus_9f3a`, a uuid, `AB123456`: long, and no word of a language.
  return v.length >= 6 && /\d/.test(v)
    ? `(?:^|[^a-z0-9_])${escaped(v)}(?:$|[^a-z0-9_])`
    : undefined;
}

/** Her values for a search: as one pattern, and each by itself for a server that needs them apart. */
export interface Hers {
  pattern: string;
  each: readonly HerValue[];
}
export interface HerValue {
  pattern: string;
  bare: string;
  /** Letters and digits that stand in the text as they are wherever the pattern fits. Empty: nothing does. */
  core: string;
}

/** Signs that people and programs write between digits, as they are in a text. */
export const SIGNS =
  ' \t\r\n.()/-\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u200b\u2010\u2011\u2012\u2013\u2014\u2015\u202f\u205f\u2060\u3000\ufeff';
/** One value with all that a server may need to look for it. Undefined: too short to say anything. */
export function herValue(
  kind: 'mail' | 'phone' | 'number' | 'text',
  value: string,
): HerValue | undefined {
  const pattern = patternOf(kind, value);
  if (pattern === undefined) return undefined;
  const v = value.trim().toLowerCase();
  // Between digits people write anything. Letters are the same in an address, in HTML and in JSON.
  const runs = kind === 'phone' || /^[\d\s.()/-]+$/.test(v) ? [] : (v.match(/[a-z0-9]+/g) ?? []);
  const core = runs.reduce((a, b) => (b.length > a.length ? b : a), '');
  return { pattern, bare: bareOf(kind, value), core };
}

/** Wherever the pattern of a value fits, its bare form is in the text without `SIGNS`. */
export const bareOf = (kind: 'mail' | 'phone' | 'number' | 'text', value: string): string =>
  kind === 'phone'
    ? value.replace(/\D/g, '').slice(-9)
    : Array.from(value.trim().toLowerCase())
        .filter((c) => !SIGNS.includes(c))
        .join('');

/** So many different addresses and phones of her orders are looked for. What is left is said. */
export const MOST = 20;

export interface HerValues {
  /** Undefined when nothing identifies her alone. */
  pattern: Hers | undefined;
  /** Columns of her rows with more values than were looked for. */
  left: { table: string; column: string; more: number }[];
  /** Values in her rows that several other people have too: the shop's own. Not looked for. */
  shared: { table: string; column: string; values: number }[];
}

/** A whole value that is an e-mail, or a phone: nine digits or more, with a prefix and the usual signs. */
const IS_MAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[a-z]{2,}$/i;
const IS_PHONE = /^(?:\+|00)?[\d\s().\u00a0/-]{9,22}$/;
const formOf = (value: string): 'mail' | 'phone' | undefined => {
  if (IS_MAIL.test(value)) return 'mail';
  const digits = value.replace(/\D/g, '');
  return IS_PHONE.test(value) && digits.length >= 9 && digits.length <= 15 ? 'phone' : undefined;
};
/** Compared as it is looked for. */
const normal = (kind: 'mail' | 'phone', value: string): string =>
  kind === 'mail' ? value.toLowerCase() : value.replace(/\D/g, '').slice(-9);

/**
 * The e-mail of one order, the second phone of a delivery: in rows that are certainly hers, every text that
 * is an e-mail or a phone by its form, whatever the column is called (`faktura_email`, `do_wysylki`). What
 * somebody else has in the table of people is not hers, and what stands in rows of several people is the
 * address of the shop or of a warehouse.
 */
async function valuesOfHerRows(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
): Promise<{
  patterns: HerValue[];
  left: HerValues['left'];
  shared: HerValues['shared'];
}> {
  const { table: person, key } = config.subject;
  const sql = sqlOf(catalog);
  const same = (kind: 'mail' | 'phone', x: string): string =>
    kind === 'mail' ? `lower(${sql.trim(sql.asText(x))})` : sql.phone(sql.asText(x));
  const isText = (udtName: string): boolean => /^(?:text|varchar|bpchar|citext)$/.test(udtName);
  const textsOf = (table: string): string[] =>
    (catalog.tables.get(table)?.columns ?? []).filter((c) => isText(c.udtName)).map((c) => c.name);
  const known = new Set<string>();
  /** Her own address and phone come first and do not count. */
  let counted = 0;
  const patterns: HerValue[] = [];
  const left: HerValues['left'] = [];
  const shared: HerValues['shared'] = [];
  const tables = [...own].sort(([a], [b]) =>
    a === person ? -1 : b === person ? 1 : a < b ? -1 : 1,
  );
  for (const [table, rows] of tables) {
    const owners = personKeys(catalog, person, table).filter((fk) => isOwner(catalog, config, fk));
    if (rows.size === 0 || (table !== person && owners.length === 0)) continue;
    for (const column of textsOf(table)) {
      const params: unknown[] = [];
      const at = qt(catalog.schema, table);
      const r = await client.query<{ v: string }>(
        `SELECT DISTINCT ${sql.trim(sql.asText(q(column)))} AS v FROM ${at} WHERE ${ids.among(table, rows, params)} AND char_length(${sql.trim(sql.asText(q(column)))}) BETWEEN 6 AND 254 ORDER BY 1`,
        params,
      );
      let more = 0;
      let shop = 0;
      const fresh = new Map<string, { kind: 'mail' | 'phone'; value: string }>();
      for (const { v } of r.rows) {
        const kind = formOf(v);
        if (kind !== undefined && !known.has(normal(kind, v)))
          fresh.set(normal(kind, v), { kind, value: v });
      }
      for (const kind of ['mail', 'phone'] as const) {
        const these = [...fresh].filter(([, f]) => f.kind === kind).map(([n]) => n);
        if (these.length === 0) continue;
        // Somebody else in the table of people has it.
        const texts = textsOf(person).map((c) => same(kind, `o.${q(c)}`));
        const from = qt(catalog.schema, person);
        const people = await client.query<{ v: string }>(
          sql.other
            ? texts
                .map(
                  (x) =>
                    `SELECT ${x} AS v FROM ${from} o WHERE ${sql.differs(`o.${q(key)}`, '$1')} AND ${sql.anyOf(x, 2)}`,
                )
                .join(' UNION ') || 'SELECT NULL AS v FROM DUAL WHERE FALSE'
            : `SELECT DISTINCT x.v FROM ${from} o
             CROSS JOIN LATERAL (VALUES ${texts.map((x) => `(${x})`).join(', ') || "('')"}) x (v)
            WHERE o.${q(key)} IS DISTINCT FROM $1 AND x.v = ANY ($2::text[])`,
          [subject, these],
        );
        for (const { v } of people.rows) fresh.delete(v);
        const rest = these.filter((n) => fresh.has(n));
        // Two other people have rows with it: the address of the shop, of a parcel locker, of a company.
        const [owner] = owners;
        if (owner === undefined || rest.length === 0) continue;
        const keys = sql.together(owner.columns.map(q));
        const others: unknown[] = [rest];
        const mine = ids.among(table, rows, others);
        const many = await client.query<{ v: string }>(
          `SELECT ${same(kind, q(column))} AS v FROM ${at}
            WHERE ${sql.anyOf(same(kind, q(column)), 1)} AND NOT ${mine}
            GROUP BY 1 HAVING count(DISTINCT ${keys}) >= 2`,
          others,
        );
        for (const { v } of many.rows) {
          fresh.delete(v);
          shop++;
        }
      }
      for (const [n, { kind, value }] of fresh) {
        const one = herValue(kind, value);
        if (one === undefined) continue;
        if (table !== person && counted >= MOST) {
          more++;
          continue;
        }
        if (table !== person) counted++;
        known.add(n);
        patterns.push(one);
      }
      if (more > 0) left.push({ table, column, more });
      if (shop > 0) shared.push({ table, column, values: shop });
    }
  }
  return { patterns, left, shared };
}

/** What points at her alone: values of her own row, and of rows that are certainly hers. */
export async function herPattern(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
  /** Her rows in the tables of the plan. */
  mine?: { ids: RowIds; own: ReadonlyMap<string, ReadonlySet<RowId>> },
): Promise<HerValues> {
  const sql = sqlOf(catalog);
  const { table, key } = config.subject;
  const at = qt(catalog.schema, table);
  const rules = new Map((pii.get(table) ?? []).map((p) => [p.column, p.rule]));
  const look = (catalog.tables.get(table)?.columns ?? []).flatMap(
    ({ name }): { name: string; kind: 'mail' | 'phone' | 'number' }[] => {
      const n = normalizeName(name);
      const rule = rules.get(name) ?? '';
      if (MAIL.test(n) || rule === 'email') return [{ name, kind: 'mail' }];
      if (PHONE.test(n) || rule === 'phone') return [{ name, kind: 'phone' }];
      return NUMBER_RULE.test(rule) ? [{ name, kind: 'number' }] : [];
    },
  );
  const patterns = new Map<string, HerValue>();
  for (const { name, kind } of look) {
    // Compared as it is looked for: two spellings of one phone are one phone.
    const same = (alias: string): string => {
      const text = sql.asText(`${alias}.${q(name)}`);
      if (kind === 'phone') return sql.phone(text);
      return kind === 'number' ? sql.bareNumber(text) : `lower(${sql.trim(text)})`;
    };
    const r = await client.query<{ v: string | null; n: string }>(
      `SELECT DISTINCT ${sql.text(`p.${q(name)}`)} AS v, ${sql.text(`(SELECT count(*) FROM ${at} o WHERE ${sql.same(same('o'), same('p'))} AND ${sql.differs(`o.${q(key)}`, `p.${q(key)}`)})`)} AS n
         FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    for (const { v, n } of r.rows) {
      const one = v === null || n !== '0' ? undefined : herValue(kind, v);
      if (one !== undefined) patterns.set(one.pattern, one);
    }
  }
  for (const k of await herKeys(client, catalog, config, subject)) {
    const one = herValue('text', k.value);
    if (one !== undefined) patterns.set(one.pattern, one);
  }
  const more = mine
    ? await valuesOfHerRows(client, catalog, config, mine.ids, mine.own, subject)
    : { patterns: [], left: [], shared: [] };
  for (const one of more.patterns) patterns.set(one.pattern, one);
  return {
    pattern:
      patterns.size > 0
        ? {
            pattern: [...patterns.keys()].join('|'),
            each: [...patterns.values()],
          }
        : undefined,
    left: more.left,
    shared: more.shared,
  };
}
