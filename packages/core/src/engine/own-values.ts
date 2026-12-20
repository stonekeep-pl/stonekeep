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
import { personKeys } from './key-names.js';
import { isOwner } from './graph.js';
import type { RowId, RowIds } from './row-plan.js';
import { inTime, limited } from './short-reads.js';
import { asText, q, qt } from './sql.js';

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

/** A pattern of PostgreSQL for one value, matched against the text in small letters. */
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

/**
 * A cheap look before the long pattern, for `LIKE`. It is true wherever the pattern matches: between the
 * parts of an address and between the digits of a number anything may stand, but the parts and the digits
 * themselves are always there, in this order. So it only spares rows where the pattern has no chance.
 * Whoever changes `patternOf` changes this too; the test makes its texts out of the pattern itself.
 */
export function likeOf(kind: 'mail' | 'phone' | 'number' | 'text', value: string): string {
  const v = value.trim().toLowerCase();
  const digits = v.replace(/\D/g, '');
  const parts =
    kind === 'mail'
      ? v.split(/[@+]/)
      : kind === 'phone'
        ? digits.slice(-9).split('')
        : /^[\d\s.()/-]+$/.test(v)
          ? digits.split('')
          : kind === 'number'
            ? // Compared without its separators as well, and a Greek letter may get another small form then.
              // Leaving such letters out only lets more rows through.
              v.replace(/[^\u0020-\u007e]/g, '').split('')
            : [v];
  return `%${parts
    .filter((p) => p !== '')
    .map((p) => p.replace(/[\\%_]/g, '\\$&'))
    .join('%')}%`;
}

/** All values that point at her alone, as one question to a text. */
export interface Hers {
  pattern: string;
  like: string[];
}

/**
 * The condition for a text of PostgreSQL; its two values are added to `params` once. `CASE` and not `AND`:
 * the server sorts the parts of an `AND` by what it thinks they cost, and it takes the long pattern for as
 * cheap as any other comparison.
 */
export function holdsHers(hers: Hers, params: unknown[]): (column: string) => string {
  params.push(hers.like, hers.pattern);
  const [like, pattern] = [params.length - 1, params.length];
  return (column) => {
    const text = `lower(${asText(column)})`;
    return `CASE WHEN ${text} LIKE ANY ($${like}::text[]) THEN ${text} ~ $${pattern}::text ELSE false END`;
  };
}

/** So many different addresses and phones of her orders are looked for. What is left is said. */
export const MOST = 20;

export interface HerValues {
  /** One pattern for all her values, or undefined when nothing identifies her alone. */
  pattern: Hers | undefined;
  /** Columns of her rows with more values than were looked for. */
  left: { table: string; column: string; more: number }[];
  /** Values in her rows that several other people have too: the shop's own. Not looked for. */
  shared: { table: string; column: string; values: number }[];
  /**
   * The time ended before it was known what points at her alone. `pattern` then holds the e-mail, phones and
   * numbers of her own row, unchecked: no table is searched with it, but a row that stays is still watched.
   */
  late: boolean;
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
  patterns: Map<string, string>;
  left: HerValues['left'];
  shared: HerValues['shared'];
}> {
  const { table: person, key } = config.subject;
  const same = (kind: 'mail' | 'phone', x: string): string =>
    kind === 'mail'
      ? `lower(btrim(${asText(x)}))`
      : `right(regexp_replace(${asText(x)}, '\\D', '', 'g'), 9)`;
  /** The same, but the costly part only for texts that can hold one of the numbers in `$param`. */
  const near = (kind: 'mail' | 'phone', x: string, param: number): string =>
    kind === 'mail'
      ? same(kind, x)
      : `CASE WHEN ${asText(x)} LIKE ANY ($${param}::text[]) THEN ${same(kind, x)} END`;
  const isText = (udtName: string): boolean => /^(?:text|varchar|bpchar|citext)$/.test(udtName);
  const textsOf = (table: string): string[] =>
    (catalog.tables.get(table)?.columns ?? []).filter((c) => isText(c.udtName)).map((c) => c.name);
  const known = new Set<string>();
  /** Her own address and phone come first and do not count. */
  let counted = 0;
  const patterns = new Map<string, string>();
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
        `SELECT DISTINCT btrim(${asText(q(column))}) AS v FROM ${at} WHERE ${ids.among(table, rows, params)} AND length(btrim(${asText(q(column))})) BETWEEN 6 AND 254 ORDER BY 1`,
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
        const digits = kind === 'phone' ? [these.map((v) => likeOf(kind, v))] : [];
        // Somebody else in the table of people has it.
        const people = await client.query<{ v: string }>(
          `SELECT DISTINCT x.v FROM ${qt(catalog.schema, person)} o
             CROSS JOIN LATERAL (VALUES ${
               textsOf(person)
                 .map((c) => `(${near(kind, `o.${q(c)}`, 3)})`)
                 .join(', ') || `(${near(kind, "''", 3)})`
             }) x (v)
            WHERE o.${q(key)} IS DISTINCT FROM $1 AND x.v = ANY ($2::text[])`,
          [subject, these, ...digits],
        );
        for (const { v } of people.rows) fresh.delete(v);
        const rest = these.filter((n) => fresh.has(n));
        // Two other people have rows with it: the address of the shop, of a parcel locker, of a company.
        const [owner] = owners;
        if (owner === undefined || rest.length === 0) continue;
        const keys = owner.columns.map((c) => q(c)).join(', ');
        const others: unknown[] = [rest, ...digits];
        const mine = ids.among(table, rows, others);
        const many = await client.query<{ v: string }>(
          `SELECT ${same(kind, q(column))} AS v FROM ${at}
            WHERE ${near(kind, q(column), 2)} = ANY ($1::text[]) AND NOT ${mine}
            GROUP BY 1 HAVING count(DISTINCT (${keys})) >= 2`,
          others,
        );
        for (const { v } of many.rows) {
          fresh.delete(v);
          shop++;
        }
      }
      for (const [n, { kind, value }] of fresh) {
        const pattern = patternOf(kind, value);
        if (pattern === undefined) continue;
        if (table !== person && counted >= MOST) {
          more++;
          continue;
        }
        if (table !== person) counted++;
        known.add(n);
        patterns.set(pattern, likeOf(kind, value));
      }
      if (more > 0) left.push({ table, column, more });
      if (shop > 0) shared.push({ table, column, values: shop });
    }
  }
  return { patterns, left, shared };
}

/**
 * What points at her alone: values of her own row, and of rows that are certainly hers. Her own row is found
 * by its key; everything after that reads whole tables and has to be done by `end`.
 */
export async function herPattern(
  connection: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
  end: number,
  /** Her rows in the tables of the plan. */
  mine: { ids: RowIds; own: ReadonlyMap<string, ReadonlySet<RowId>> },
): Promise<HerValues> {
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
  // Compared as it is looked for: two spellings of one phone are one phone.
  const same = (kind: 'mail' | 'phone' | 'number', x: string): string =>
    kind === 'phone'
      ? `right(regexp_replace(${asText(x)}, '\\D', '', 'g'), 9)`
      : kind === 'number'
        ? `lower(regexp_replace(${asText(x)}, '[ .()/-]', '', 'g'))`
        : `lower(btrim(${asText(x)}))`;
  const row: { name: string; kind: 'mail' | 'phone' | 'number'; v: string; s: string }[] = [];
  for (const { name, kind } of look) {
    const r = await connection.query<{ v: string | null; s: string | null }>(
      `SELECT DISTINCT p.${q(name)}::text AS v, ${same(kind, `p.${q(name)}`)} AS s FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    for (const { v, s } of r.rows)
      if (v !== null && s !== null && patternOf(kind, v) !== undefined)
        row.push({ name, kind, v, s });
  }
  const keys = await herKeys(connection, catalog, config, subject);
  const all = new Map<string, string>();
  const add = (kind: 'mail' | 'phone' | 'number' | 'text', v: string, to = all): void => {
    const pattern = patternOf(kind, v);
    if (pattern !== undefined) to.set(pattern, likeOf(kind, v));
  };
  const hers = (patterns: ReadonlyMap<string, string>): Hers | undefined =>
    patterns.size > 0
      ? { pattern: [...patterns.keys()].join('|'), like: [...new Set(patterns.values())] }
      : undefined;
  const client = limited(connection, end, config.connection.statementTimeoutMs);
  const alone = await inTime(async () => {
    const patterns = new Map<string, string>();
    for (const { name, kind, v, s } of row) {
      // Somebody else has it too: then it points at nobody. One such row is enough.
      const is =
        kind === 'mail'
          ? `${same(kind, `o.${q(name)}`)} = $2::text`
          : `CASE WHEN lower(${asText(`o.${q(name)}`)}) LIKE $3::text THEN ${same(kind, `o.${q(name)}`)} = $2::text ELSE false END`;
      const other = await client.query(
        `SELECT 1 FROM ${at} o WHERE ${is} AND o.${q(key)} IS DISTINCT FROM $1 LIMIT 1`,
        [subject, s, ...(kind === 'mail' ? [] : [likeOf(kind, s)])],
      );
      if (other.rowCount === 0) add(kind, v, patterns);
    }
    for (const k of keys) add('text', k.value, patterns);
    const more = await valuesOfHerRows(client, catalog, config, mine.ids, mine.own, subject);
    for (const [pattern, like] of more.patterns) patterns.set(pattern, like);
    return { pattern: hers(patterns), left: more.left, shared: more.shared, late: false };
  });
  if (alone !== undefined) return alone;
  for (const { kind, v } of row) add(kind, v);
  for (const k of keys) add('text', k.value);
  return { pattern: hers(all), left: [], shared: [], late: true };
}
