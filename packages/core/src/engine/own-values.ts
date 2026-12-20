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
import { sqlOf, type Dialect } from './dialect.js';
import { q, qt } from './sql.js';

const MAIL = /(?:^|_)(?:e_?)?mail(?:e|s)?$/;
const PHONE = /(?:^|_)(?:telefon\w*|tel|phone\w*|mobile|komorka|komorkowy|gsm)(?:_|$)/;
const NUMBER_RULE = /(?:^|-)(?:government-id|person-number|tax-number|external-account)$/;
/** Digits people write with spaces, dashes or dots between them. */
const GAP = '[ .()/-]*';

const escaped = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '\\$&');
const apart = (digits: string): string => [...digits].join(GAP);
/** Digits alone: not a piece of a longer number. */
const digitsOf = (digits: string, prefix = ''): string =>
  `(?:^|[^0-9])${prefix}${apart(digits)}(?:$|[^0-9])`;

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
      ? `(?:^|[^a-z0-9._%+-])${escaped(v)}(?:$|[^a-z0-9.-]|\\.(?:$|[^a-z0-9]))`
      : undefined;
  const digits = v.replace(/\D/g, '');
  if (kind === 'phone') {
    if (digits.length < 9) return undefined;
    // A prefix is marked as one, or it is the Polish one or that of her own record. Any other digits in
    // front make it another number.
    const own = digits.slice(0, -9).replace(/^0+/, '');
    const bare = [...new Set(['48', ...(own === '' ? [] : [own])])].join('|');
    return digitsOf(digits.slice(-9), `(?:(?:(?:\\+|00)[0-9]{1,3}|${bare})${GAP})?`);
  }
  if (/^[\d\s.()/-]+$/.test(v)) return digits.length >= 7 ? digitsOf(digits) : undefined;
  // `cus_9f3a`, a uuid, `AB123456`: long, and no word of a language.
  return v.length >= 6 && /\d/.test(v)
    ? `(?:^|[^a-z0-9_])${escaped(v)}(?:$|[^a-z0-9_])`
    : undefined;
}

/** Her values for a search: as one pattern, and bare, in small letters without the signs of `GAP`. */
export interface Hers {
  pattern: string;
  bare: string[];
}

/** Wherever the pattern of a value fits, its bare form is in the text without the signs of `GAP`. */
export const bareOf = (kind: 'mail' | 'phone' | 'number' | 'text', value: string): string =>
  kind === 'phone'
    ? value.replace(/\D/g, '').slice(-9)
    : value
        .trim()
        .toLowerCase()
        .replace(/[ .()/-]/g, '');

/** What to look for, or undefined when nothing identifies her alone. */
export async function herPattern(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
): Promise<Hers | undefined> {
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
  const patterns = new Map<string, string>();
  for (const { name, kind } of look) {
    // Compared as it is looked for: two spellings of one phone are one phone.
    const same = (alias: string): string => {
      const text = sql.text(`${alias}.${q(name)}`);
      if (kind === 'phone') return sql.phone(text);
      return kind === 'number' ? sql.bareNumber(text) : `lower(${sql.trim(text)})`;
    };
    const r = await client.query<{ v: string | null; n: string }>(
      `SELECT ${sql.text(`p.${q(name)}`)} AS v, ${sql.text(`(SELECT count(*) FROM ${at} o WHERE ${sql.same(same('o'), same('p'))})`)} AS n
         FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    const v = r.rows[0]?.v;
    if (v === null || v === undefined || r.rows[0]?.n !== '1') continue;
    const pattern = patternOf(kind, v);
    if (pattern !== undefined) patterns.set(pattern, bareOf(kind, v));
  }
  for (const k of await herKeys(client, catalog, config, subject)) {
    const pattern = patternOf('text', k.value);
    if (pattern !== undefined) patterns.set(pattern, bareOf('text', k.value));
  }
  return patterns.size > 0
    ? { pattern: [...patterns.keys()].join('|'), bare: [...new Set(patterns.values())] }
    : undefined;
}

/** The same query with a limit of its own. Undefined: the time is over, and nothing is known. */
export async function withinTime<T>(
  client: pg.Client,
  sql: Dialect,
  end: number,
  usual: number,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const left = end - Date.now();
  if (left <= 0) return undefined;
  if (sql.other) return sql.other.withinTime(client, Math.min(left, usual), usual, work);
  await client.query('SAVEPOINT stonekeep_search');
  try {
    await client.query(`SET LOCAL statement_timeout = ${Math.max(1, Math.min(left, usual))}`);
    const result = await work();
    await client.query('RELEASE SAVEPOINT stonekeep_search');
    return result;
  } catch (error) {
    // Takes back the limit as well.
    await client.query('ROLLBACK TO SAVEPOINT stonekeep_search');
    if ((error as { code?: string }).code === '57014') return undefined;
    throw error;
  } finally {
    await client.query(`SET LOCAL statement_timeout = ${usual}`).catch(() => undefined);
  }
}
