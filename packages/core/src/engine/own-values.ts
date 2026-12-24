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
import { sqlOf, type Dialect } from './dialect.js';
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

/**
 * All values that point at her alone, as one question to a text: for PostgreSQL one pattern with its cheap
 * looks, for MySQL and MariaDB each value by itself, because these servers need them apart.
 */
export interface Hers {
  pattern: string;
  like: string[];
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

/** Where the values of a pattern already stand in the list of one statement. */
const placed = new WeakMap<unknown[], Map<Hers, readonly [number, number]>>();

/**
 * The condition for a text of PostgreSQL. Its two values are added to `params` once for each statement,
 * however many columns ask: a pattern sent once per column made one statement longer than the 8 KB that the
 * database of the examples, PGlite, reads at once, and then it never answered. `CASE` and not `AND`: the server
 * sorts the parts of an `AND` by what it thinks they cost, and it takes the long pattern for as cheap as any
 * other comparison.
 */
export function holdsHers(hers: Hers, params: unknown[]): (column: string) => string {
  const here = placed.get(params) ?? new Map<Hers, readonly [number, number]>();
  placed.set(params, here);
  let at = here.get(hers);
  if (at === undefined) {
    params.push(hers.like, hers.pattern);
    at = [params.length - 1, params.length] as const;
    here.set(hers, at);
  }
  const [like, pattern] = at;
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
  /** What stands in her own row, as it is compared, and whether somebody else has it in that column too. */
  checked: ReadonlyMap<string, readonly { is: string; shared: boolean }[]>;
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

/** The same value in two spellings is one value. In the words of each server. */
const same = (sql: Dialect, kind: Kind, x: string): string =>
  kind === 'mail'
    ? `lower(${sql.trim(sql.asText(x))})`
    : kind === 'phone'
      ? sql.phone(sql.asText(x))
      : sql.bareNumber(sql.asText(x));

type Kind = 'mail' | 'phone' | 'number';
interface Compared {
  column: string;
  kind: Kind;
}
export const named = ({ column, kind }: Compared, value = ''): string =>
  JSON.stringify([column, kind, value]);

/**
 * Which of her values stand in which of these columns of other rows? One read of the table, however many
 * values and columns there are. `rest` says which rows count; with `by`, a value counts only where rows of
 * two different owners have it. Only her own values come back, never a row.
 */
async function standsIn(
  client: pg.Client,
  sql: Dialect,
  at: string,
  columns: readonly Compared[],
  values: readonly { kind: Kind; is: string }[],
  rest: (params: unknown[]) => string,
  by: readonly string[] = [],
): Promise<ReadonlySet<string>> {
  if (columns.length === 0 || values.length === 0) return new Set();
  const params: unknown[] = [values.map((v) => v.is)];
  // PostgreSQL: the costly part only for texts that can hold one of the numbers. MySQL and MariaDB have no
  // `LIKE ANY`, and compare every text.
  const cheap = !sql.other && columns.some((c) => c.kind !== 'mail');
  if (cheap)
    params.push(values.flatMap(({ kind, is }) => (kind === 'mail' ? [] : [likeOf(kind, is)])));
  const compared = columns.map(({ column, kind }) =>
    kind === 'mail' || !cheap
      ? same(sql, kind, q(column))
      : `CASE WHEN lower(${asText(q(column))}) LIKE ANY ($2::text[]) THEN ${same(sql, kind, q(column))} END`,
  );
  const owner = by.map((_, i) => `k${i}`);
  const label = (i: number): string => (sql.other ? `'${i}'` : `'${i}'::text`);
  const r = await client.query<{ c: string; v: string }>(
    `WITH near AS (
       SELECT ${[...by.map((c, i) => `${q(c)} AS k${i}`), ...compared.map((x, i) => `${x} AS v${i}`)].join(', ')}
         FROM ${at} WHERE (${compared.map((x) => sql.anyOf(x, 1)).join(' OR ')}) AND ${rest(params)})
     SELECT x.c, x.v FROM (${compared.map((_, i) => `SELECT ${[`${label(i)} AS c`, `v${i} AS v`, ...owner].join(', ')} FROM near`).join(' UNION ALL ')}) x
      WHERE ${sql.anyOf('x.v', 1)} GROUP BY 1, 2${by.length > 0 ? ` HAVING count(DISTINCT ${sql.together(owner.map((k) => `x.${k}`))}) >= 2` : ''}`,
    params,
  );
  return new Set(
    r.rows.flatMap(({ c, v }) => {
      const column = columns[Number(c)];
      return column ? [named(column, v)] : [];
    }),
  );
}

interface Written {
  table: string;
  rows: ReadonlySet<RowId>;
  column: string;
  /** Columns of the key that says whose a row of this table is; none in the table of people. */
  by: readonly string[];
  /** As it is compared, and as it is written. */
  values: ReadonlyMap<string, { kind: 'mail' | 'phone'; value: string }>;
}

const textsOf = (catalog: Catalog, table: string): string[] =>
  (catalog.tables.get(table)?.columns ?? [])
    .filter((c) => /^(?:text|varchar|bpchar|citext)$/.test(c.udtName))
    .map((c) => c.name);

/**
 * The e-mail of one order, the second phone of a delivery: in rows that are certainly hers, every text that
 * is an e-mail or a phone by its form, whatever the column is called (`faktura_email`, `do_wysylki`).
 */
async function writtenInHerRows(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
): Promise<Written[]> {
  const { table: person } = config.subject;
  const sql = sqlOf(catalog);
  const out: Written[] = [];
  const tables = [...own].sort(([a], [b]) =>
    a === person ? -1 : b === person ? 1 : a < b ? -1 : 1,
  );
  for (const [table, rows] of tables) {
    const [owner] = personKeys(catalog, person, table).filter((fk) => isOwner(catalog, config, fk));
    if (rows.size === 0 || (table !== person && owner === undefined)) continue;
    for (const column of textsOf(catalog, table)) {
      const params: unknown[] = [];
      const text = sql.trim(sql.asText(q(column)));
      const r = await client.query<{ v: string }>(
        `SELECT DISTINCT ${text} AS v FROM ${qt(catalog.schema, table)} WHERE ${ids.among(table, rows, params)} AND ${sql.chars(text)} BETWEEN 6 AND 254 ORDER BY 1`,
        params,
      );
      const values = new Map<string, { kind: 'mail' | 'phone'; value: string }>();
      for (const { v } of r.rows) {
        const kind = formOf(v);
        if (kind !== undefined) values.set(normal(kind, v), { kind, value: v });
      }
      const by = table === person ? [] : (owner?.columns ?? []);
      if (values.size > 0) out.push({ table, rows, column, by, values });
    }
  }
  return out;
}

/** A pattern with what each server needs to look for it. */
interface Looked {
  like: string;
  one: HerValue;
}

/**
 * Those of them that point at her. What somebody else has in the table of people is not hers, and what
 * stands in rows of two other people is the address of the shop, of a parcel locker, of a company.
 */
async function hersAmong(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  written: readonly Written[],
  /** Does somebody else in the table of people have it? */
  taken: (kind: Kind, value: string) => boolean,
): Promise<{
  patterns: Map<string, Looked>;
  left: HerValues['left'];
  shared: HerValues['shared'];
}> {
  const { table: person } = config.subject;
  const sql = sqlOf(catalog);
  const known = new Set<string>();
  /** Her own address and phone come first and do not count. */
  let counted = 0;
  const patterns = new Map<string, Looked>();
  const left: HerValues['left'] = [];
  const shared: HerValues['shared'] = [];
  for (const table of new Set(written.map((w) => w.table))) {
    const here = written
      .filter((w) => w.table === table)
      .map((w) => ({
        ...w,
        values: new Map([...w.values].filter(([n, f]) => !known.has(n) && !taken(f.kind, n))),
      }));
    const [{ rows, by } = { rows: new Set<RowId>(), by: [] }] = here;
    const shop =
      table === person
        ? new Set<string>()
        : await standsIn(
            client,
            sql,
            qt(catalog.schema, table),
            here.flatMap(({ column, values }) =>
              [...new Set([...values.values()].map((f) => f.kind))].map((kind) => ({
                column,
                kind,
              })),
            ),
            here.flatMap((w) => [...w.values].map(([is, { kind }]) => ({ kind, is }))),
            (params) => `NOT ${ids.among(table, rows, params)}`,
            by,
          );
    for (const { column, values } of here) {
      let more = 0;
      let many = 0;
      for (const [n, { kind, value }] of values) {
        // Found in a column before this one.
        if (known.has(n)) continue;
        if (shop.has(named({ column, kind }, n))) {
          many++;
          continue;
        }
        const one = herValue(kind, value);
        if (one === undefined) continue;
        if (table !== person && counted >= MOST) {
          more++;
          continue;
        }
        if (table !== person) counted++;
        known.add(n);
        patterns.set(one.pattern, { like: likeOf(kind, value), one });
      }
      if (more > 0) left.push({ table, column, more });
      if (many > 0) shared.push({ table, column, values: many });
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
  const sql = sqlOf(catalog);
  const at = qt(catalog.schema, table);
  const rules = new Map((pii.get(table) ?? []).map((p) => [p.column, p.rule]));
  const look = (catalog.tables.get(table)?.columns ?? []).flatMap(
    ({ name: column }): Compared[] => {
      const n = normalizeName(column);
      const rule = rules.get(column) ?? '';
      if (MAIL.test(n) || rule === 'email') return [{ column, kind: 'mail' }];
      if (PHONE.test(n) || rule === 'phone') return [{ column, kind: 'phone' }];
      return NUMBER_RULE.test(rule) ? [{ column, kind: 'number' }] : [];
    },
  );
  const row: (Compared & { v: string; s: string })[] = [];
  for (const { column, kind } of look) {
    const r = await connection.query<{ v: string | null; s: string | null }>(
      `SELECT DISTINCT ${sql.text(q(column))} AS v, ${same(sql, kind, q(column))} AS s FROM ${at} WHERE ${q(key)} = $1`,
      [subject],
    );
    for (const { v, s } of r.rows)
      if (v !== null && s !== null && s !== '') row.push({ column, kind, v, s });
  }
  const keys = await herKeys(connection, catalog, config, subject);
  const all = new Map<string, Looked>();
  const add = (kind: Kind | 'text', v: string, to = all): void => {
    const one = herValue(kind, v);
    if (one !== undefined) to.set(one.pattern, { like: likeOf(kind, v), one });
  };
  const hers = (patterns: ReadonlyMap<string, Looked>): Hers | undefined =>
    patterns.size > 0
      ? {
          pattern: [...patterns.keys()].join('|'),
          like: [...new Set([...patterns.values()].map((p) => p.like))],
          each: [...patterns.values()].map((p) => p.one),
        }
      : undefined;
  const client = limited(connection, sql, end, config.connection.statementTimeoutMs);
  const alone = await inTime(async () => {
    const written = await writtenInHerRows(client, catalog, config, mine.ids, mine.own);
    const values = written.flatMap((w) => [...w.values].map(([is, { kind }]) => ({ kind, is })));
    const texts = [...new Set(values.map((v) => v.kind))].flatMap((kind) =>
      textsOf(catalog, table).map((column) => ({ column, kind })),
    );
    const columns = new Map(
      [...look.filter((l) => row.some((x) => x.column === l.column)), ...texts].map((c) => [
        named(c, ''),
        c,
      ]),
    );
    // Somebody else has it too: then it points at nobody.
    const others = await standsIn(
      client,
      sql,
      at,
      [...columns.values()],
      [...values, ...row.map(({ kind, s }) => ({ kind, is: s }))],
      (params) => {
        params.push(subject);
        return sql.differs(q(key), `$${params.length}`);
      },
    );
    const patterns = new Map<string, Looked>();
    const shared = (x: Compared & { s: string }): boolean => others.has(named(x, x.s));
    for (const x of row) if (!shared(x)) add(x.kind, x.v, patterns);
    for (const k of keys) add('text', k.value, patterns);
    const more = await hersAmong(client, catalog, config, mine.ids, written, (kind, n) =>
      texts.some((c) => c.kind === kind && others.has(named(c, n))),
    );
    for (const [pattern, looked] of more.patterns) patterns.set(pattern, looked);
    const checked = new Map(
      look.map((l) => [
        named(l, ''),
        row.filter((x) => x.column === l.column).map((x) => ({ is: x.s, shared: shared(x) })),
      ]),
    );
    return { pattern: hers(patterns), left: more.left, shared: more.shared, checked, late: false };
  });
  if (alone !== undefined) return alone;
  for (const { kind, v } of row) add(kind, v);
  for (const k of keys) add('text', k.value);
  return { pattern: hers(all), left: [], shared: [], checked: new Map(), late: true };
}
