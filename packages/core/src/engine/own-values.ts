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

/** So many different addresses and phones of her orders are looked for. What is left is said. */
export const MOST = 20;

export interface HerValues {
  /** One pattern for all her values, or undefined when nothing identifies her alone. */
  pattern: string | undefined;
  /** Columns of her rows with more values than were looked for. */
  left: { table: string; column: string; more: number }[];
}

/**
 * The e-mail of one order, the second phone of a delivery: in rows that a key gives to her, in columns
 * the rules call an e-mail or a phone. A value that somebody else has in the table of people is not hers.
 */
async function valuesOfHerRows(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
): Promise<{ patterns: string[]; left: HerValues['left'] }> {
  const { table: person, key } = config.subject;
  const same = (kind: 'mail' | 'phone', x: string): string =>
    kind === 'mail' ? `lower(btrim(${x}))` : `right(regexp_replace(${x}, '\\D', '', 'g'), 9)`;
  const kindOf = (rule: string): 'mail' | 'phone' | undefined =>
    rule === 'email' ? 'mail' : rule === 'phone' ? 'phone' : undefined;
  const known = new Set<string>();
  const patterns: string[] = [];
  const left: HerValues['left'] = [];
  const people = (pii.get(person) ?? []).filter((p) => kindOf(p.rule) !== undefined);
  for (const [table, rows] of [...own].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (table === person || rows.size === 0) continue;
    if (!personKeys(catalog, person, table).some((fk) => isOwner(catalog, config, fk))) continue;
    for (const p of pii.get(table) ?? []) {
      const kind = kindOf(p.rule);
      const info = catalog.tables.get(table)?.columns.find((c) => c.name === p.column);
      if (kind === undefined || p.question !== undefined || !info) continue;
      if (!/^(?:text|varchar|bpchar|citext)$/.test(info.udtName)) continue;
      const params: unknown[] = [subject];
      const value = same(kind, asText(`t.${q(p.column)}`));
      const others = people
        .filter((o) => kindOf(o.rule) === kind)
        .map((o) => `${same(kind, asText(`o.${q(o.column)}`))} = x.v`);
      const r = await client.query<{ v: string; mine: string }>(
        `SELECT x.v, EXISTS (SELECT 1 FROM ${qt(catalog.schema, person)} o WHERE o.${q(key)} = $1 AND (${others.join(' OR ') || 'false'}))::text AS mine
           FROM (SELECT DISTINCT ${value} AS v FROM ${qt(catalog.schema, table)} t WHERE ${ids.among(table, rows, params)}) x
          WHERE length(x.v) >= ${kind === 'mail' ? 6 : 9}
            AND NOT EXISTS (SELECT 1 FROM ${qt(catalog.schema, person)} o WHERE o.${q(key)} IS DISTINCT FROM $1 AND (${others.join(' OR ') || 'false'}))
          ORDER BY x.v`,
        params,
      );
      let more = 0;
      for (const { v, mine } of r.rows) {
        // Her own address is in the pattern already.
        if (mine === 'true' || known.has(v)) continue;
        const pattern = patternOf(kind, v);
        if (pattern === undefined) continue;
        if (known.size >= MOST) {
          more++;
          continue;
        }
        known.add(v);
        patterns.push(pattern);
      }
      if (more > 0) left.push({ table, column: p.column, more });
    }
  }
  return { patterns, left };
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
  const patterns = new Set<string>();
  for (const { name, kind } of look) {
    // Compared as it is looked for: two spellings of one phone are one phone.
    const same = (alias: string): string =>
      kind === 'phone'
        ? `right(regexp_replace(${asText(`${alias}.${q(name)}`)}, '\\D', '', 'g'), 9)`
        : kind === 'number'
          ? `lower(regexp_replace(${asText(`${alias}.${q(name)}`)}, '[ .()/-]', '', 'g'))`
          : `lower(btrim(${asText(`${alias}.${q(name)}`)}))`;
    const r = await client.query<{ v: string | null; n: string }>(
      `SELECT DISTINCT p.${q(name)}::text AS v, (SELECT count(*) FROM ${at} o WHERE ${same('o')} = ${same('p')} AND o.${q(key)} IS DISTINCT FROM p.${q(key)})::text AS n
         FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    for (const { v, n } of r.rows) {
      const pattern = v === null || n !== '0' ? undefined : patternOf(kind, v);
      if (pattern !== undefined) patterns.add(pattern);
    }
  }
  for (const k of await herKeys(client, catalog, config, subject)) {
    const pattern = patternOf('text', k.value);
    if (pattern !== undefined) patterns.add(pattern);
  }
  const more = mine
    ? await valuesOfHerRows(client, catalog, config, mine.ids, mine.own, subject, pii)
    : { patterns: [], left: [] };
  for (const pattern of more.patterns) patterns.add(pattern);
  return { pattern: patterns.size > 0 ? [...patterns].join('|') : undefined, left: more.left };
}

/** The same query with a limit of its own. Undefined: the time is over, and nothing is known. */
export async function withinTime<T>(
  client: pg.Client,
  end: number,
  usual: number,
  work: () => Promise<T>,
): Promise<T | undefined> {
  const left = end - Date.now();
  if (left <= 0) return undefined;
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
