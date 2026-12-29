/**
 * The last guard before a row goes that no key of the database gives to her, only an answer or a line of the
 * config: does it hold the e-mail or the phone of somebody else? One mail went to her and to two other people, and
 * "to jej dane" deleted it for all three. Told by form, in texts, arrays and JSON alike; the values never leave
 * this file, only the rows do.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';
import { canHoldValue, isFile } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { sqlOf } from './dialect.js';
import { isOwner } from './graph.js';
import { isClearKey, keyName, namesPerson, personKeys } from './key-names.js';
import { isNumberType, isPersonRow, isPhoneName, namesOtherPerson } from './own-values.js';
import type { RowId, RowIds } from './row-plan.js';
import { q, qt } from './sql.js';
import { isOwnNumber } from './unclear-rows.js';

/** E-mails in small letters, phones as their last nine digits. */
export type Contacts = ReadonlySet<string>;

const MAIL = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
/** A sign that a number is a phone: a prefix, groups of three, the groups of a town, or a word before it. */
const PHONES = [
  /(?<![\p{L}\p{N}.+-])(?:\+|00)[1-9]\d{0,2}[ ().-]*\d(?:[ ().-]?\d){7,11}(?![\p{L}\p{N}]|[-.]\d)/gu,
  /(?<![\p{L}\p{N}]|\d[ .-])\d{3}([ .-])\d{3}\1\d{3}(?![\p{L}\p{N}]|[ .-]\d)/gu,
  /(?<![\p{L}\p{N}]|\d[ .-])\(?0?\d{2}\)?[ -]\d{3}[ -]\d{2}[ -]\d{2}(?![\p{L}\p{N}]|[ .-]\d)/gu,
  /(?:tel|kom|gsm|phone|mobile|fax|sms|kontakt|oddzwo)\p{L}*[^\p{L}\p{N}]{0,4}\d{9}(?!\d)/giu,
];
/** Four numbers of a computer, a day and a tax number look like groups of digits too. */
const NO_PHONE =
  /^\d{1,3}(?:\.\d{1,3}){3}$|^\d{4}-\d{2}-\d{2}|^\d{3}-(?:\d{3}-\d{2}-\d{2}|\d{2}-\d{2}-\d{3})$/;
/** Several phones one behind the other, with nothing but a space between them. */
const RUN = /(?<![\p{L}\p{N}])[+(]?\d[\d ().+-]*\d(?!\p{L})/gu;
const PIECE =
  /(?:(?:\+|00)[1-9]\d{0,2}[ ().-]*\d(?:[ ().-]?\d){8}|\d{3}([ .-])\d{3}\1\d{3}|\(?0?\d{2}\)?[ -]\d{3}[ -]\d{2}[ -]\d{2}|\d{9})(?=$| ) */y;
function inRow(run: string): string[] {
  const out: string[] = [];
  PIECE.lastIndex = 0;
  let at = 0;
  for (let m = PIECE.exec(run); m !== null; m = PIECE.exec(run)) {
    out.push(m[0].trim());
    at = PIECE.lastIndex;
    if (at >= run.length) break;
  }
  return at >= run.length && out.length > 1 ? out : [];
}
const WHOLE_PHONE = /^(?:\+|00)?[\d ().\u00a0/-]{9,22}$/;

/** As other programs write the same signs: `anna%40x.pl`, `&#64;`, `\u0040`. */
const plain = (text: string): string =>
  text
    .replace(/%40|&#0*64;|&#x0*40;|&commat;|\\u0040/gi, '@')
    .replace(/%2b|&#0*43;|&#x0*2b;|&plus;|\\u002b/gi, '+')
    .replace(/%20|&nbsp;|&#160;|\\u00a0|\u00a0/gi, ' ');
const phoneOf = (text: string): string | undefined => {
  const digits = text.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 15 && !NO_PHONE.test(text.trim())
    ? digits.slice(-9)
    : undefined;
};

/** Every e-mail and phone of one value. `phones`: the column or the key is called like one, so digits alone count. */
function contactsIn(text: string, phones: boolean): string[] {
  const t = plain(text);
  const whole = t.trim();
  const out = [...t.matchAll(MAIL)].map(([m]) => m.toLowerCase().replace(/^['.-]+/, ''));
  const said =
    WHOLE_PHONE.test(whole) && phoneOf(whole) !== undefined && (phones || /[^\d]/.test(whole))
      ? [whole]
      : [
          ...PHONES.flatMap((p) => [...t.matchAll(p)].map(([m]) => m)),
          ...[...t.matchAll(RUN)].flatMap(([m]) => inRow(m)),
        ];
  for (const one of said) {
    const phone = phoneOf(one);
    if (phone !== undefined) out.push(phone);
  }
  return out;
}
const inside = (value: unknown, phones: boolean): string[] => {
  if (typeof value === 'string') return contactsIn(value, phones);
  if (typeof value === 'number') return phones ? contactsIn(String(value), true) : [];
  if (Array.isArray(value)) return value.flatMap((v) => inside(v, phones));
  return typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([k, v]) => [
        ...contactsIn(k, false),
        ...inside(v, phones || isPhoneName(k)),
      ])
    : [];
};
/** `{a@x.pl,"Jan, b@x.pl"}` as PostgreSQL writes an array, of any depth. */
const elements = (text: string): string[] =>
  [...text.matchAll(/"((?:[^"\\]|\\.)*)"|([^{},"]+)/g)].map(([, quoted, bare]) =>
    (quoted ?? bare ?? '').replace(/\\(.)/g, '$1'),
  );
/** One cell as the server writes it: JSON is read as JSON, an array by its elements, anything else as a text. */
export function contactsOfCell(text: string, column: string, type: string): string[] {
  const phones =
    isPhoneName(column) ||
    /(?:^|_)(?:numer_do|to_number|adresat|odbiorca|recipient)/.test(normalizeName(column));
  if (/^\s*[[{]/.test(text) && !type.startsWith('_'))
    try {
      return inside(JSON.parse(text), phones);
    } catch {
      // Not JSON after all.
    }
  if (type.startsWith('_')) return elements(text).flatMap((v) => contactsIn(v, phones));
  return contactsIn(text, phones);
}

const readable = (catalog: Catalog, table: string): { name: string; type: string }[] =>
  (catalog.tables.get(table)?.columns ?? []).flatMap(({ name, udtName }) =>
    canHoldValue(udtName) &&
    !isFile(udtName) &&
    udtName !== 'tsvector' &&
    udtName !== 'uuid' &&
    // A whole number is a phone only in a column of phones.
    (!isNumberType(udtName) || isPhoneName(name))
      ? [{ name, type: udtName }]
      : [],
  );

async function cells(
  client: pg.Client,
  catalog: Catalog,
  table: string,
  id: string | undefined,
  where: string,
  params: unknown[],
): Promise<{ row: RowId; found: { column: string; whole: boolean; contact: string }[] }[]> {
  const columns = readable(catalog, table);
  if (columns.length === 0) return [];
  const { text } = sqlOf(catalog);
  const r = await client.query<Record<string, string | null>>(
    `SELECT ${id === undefined ? '' : `${id} AS k, `}${columns.map((c, i) => `${text(q(c.name))} AS c${i}`).join(', ')} FROM ${qt(catalog.schema, table)} WHERE ${where}`,
    params,
  );
  return r.rows.map((row) => ({
    row: row['k'] ?? '',
    found: columns.flatMap(({ name, type }, i) => {
      const cell = row[`c${i}`];
      if (cell === null || cell === undefined || cell === '') return [];
      const these = [...new Set(contactsOfCell(cell, name, type))];
      return these.map((contact) => ({ column: name, whole: these.length === 1, contact }));
    }),
  }));
}

/** Her own: what stands in her row and in rows that are she, but not in a column called like somebody else. */
export async function herContacts(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
): Promise<Contacts> {
  const { table: person, key } = config.subject;
  const out = new Set<string>();
  const add = async (table: string, where: string, params: unknown[]): Promise<void> => {
    for (const { found } of await cells(client, catalog, table, undefined, where, params))
      for (const { column, contact } of found)
        if (
          !namesOtherPerson(column) ||
          config.tables[table]?.personContact.includes(column) === true
        )
          out.add(contact);
  };
  await add(person, `${q(key)} = $1`, [subject]);
  for (const [table, rows] of own) {
    if (table === person || rows.size === 0) continue;
    const owner = personKeys(catalog, person, table).find((fk) => isOwner(catalog, config, fk));
    const contact = config.tables[table]?.personContact ?? [];
    if (!owner || (!isPersonRow(catalog, table, owner.columns) && contact.length === 0)) continue;
    const params: unknown[] = [];
    const where = ids.among(table, rows, params);
    if (isPersonRow(catalog, table, owner.columns)) await add(table, where, params);
    else
      for (const { found } of await cells(client, catalog, table, undefined, where, params))
        for (const f of found) if (contact.includes(f.column)) out.add(f.contact);
  }
  return out;
}

/** Rows read at once; a table of a million rows called hers is read in parts. */
const PART = 500;

/**
 * Those of these rows that hold the e-mail or the phone of somebody else. An address that fills a column of the
 * table is the shop's own, as the sender of every mail; so is one that `shop` names.
 */
export async function withOthersIn(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  table: string,
  rows: readonly RowId[],
  subject: string,
  hers: Contacts,
  shop: Contacts = new Set(),
  /** Only the address of another person of the table of people counts: a line of the config gives her the row. */
  onlyPeople = false,
): Promise<Set<RowId>> {
  const sql = sqlOf(catalog);
  const at = qt(catalog.schema, table);
  const others: { row: RowId; column: string; whole: boolean; contact: string }[] = [];
  for (let i = 0; i < rows.length; i += PART) {
    const params: unknown[] = [];
    const among = ids.among(table, rows.slice(i, i + PART), params);
    for (const { row, found } of await cells(client, catalog, table, ids.id(table), among, params))
      for (const f of found)
        if (!hers.has(f.contact) && !shop.has(f.contact)) others.push({ row, ...f });
  }
  if (onlyPeople && others.length > 0) {
    const people = await ofOthers(
      client,
      catalog,
      config,
      subject,
      others.map((o) => o.contact),
    );
    others.splice(0, others.length, ...others.filter((o) => people.has(o.contact)));
  }
  // An address in four of five rows is the most frequent one in these rows too: one count for a column.
  const often = new Map<string, Map<string, number>>();
  for (const { column, whole, contact } of others)
    if (whole && contact.includes('@')) {
      const n = often.get(column) ?? new Map<string, number>();
      often.set(column, n.set(contact, (n.get(contact) ?? 0) + 1));
    }
  const senders = new Set<string>();
  for (const [column, n] of often) {
    const [contact = ''] = [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? [];
    if (await fills(column, contact)) senders.add(`${column} ${contact}`);
  }
  return new Set(
    others.filter((o) => !(o.whole && senders.has(`${o.column} ${o.contact}`))).map((o) => o.row),
  );

  async function fills(column: string, contact: string): Promise<boolean> {
    const r = await client.query<{ a: string; n: string }>(
      `SELECT count(*)::text AS n, ${sql.countIf(`lower(${sql.trim(sql.asText(q(column)))}) LIKE $1`)} AS a FROM ${at} WHERE ${q(column)} IS NOT NULL`,
      [`%${contact.replace(/[\\%_]/g, '\\$&')}%`],
    );
    const { a, n } = r.rows[0] ?? { a: '0', n: '0' };
    if (Number(n) < 5 || Number(a) * 5 < Number(n) * 4) return false;
    // Never the address of a customer, however many mails he got.
    const { table: person } = config.subject;
    const columns = readable(catalog, person);
    if (columns.length === 0) return true;
    const customer = await client.query(
      `SELECT 1 FROM ${qt(catalog.schema, person)} WHERE ${columns.map((c) => `lower(${sql.trim(sql.asText(q(c.name)))}) = $1`).join(' OR ')} LIMIT 1`,
      [contact],
    );
    if ((customer.rowCount ?? 0) === 0) return true;
    // The shop writes from an account of its own: the rows of several people have it, and no customer does that.
    const keys = personKeys(catalog, person, table).filter((fk) => fk.columns.length === 1);
    for (const fk of keys) {
      const several = await client.query<{ n: string }>(
        `SELECT count(DISTINCT ${q(fk.columns[0] ?? '')}) AS n FROM ${at} WHERE lower(${sql.trim(sql.asText(q(column)))}) LIKE $1`,
        [`%${contact.replace(/[\\%_]/g, '\\$&')}%`],
      );
      if (onlyPeople && Number(several.rows[0]?.n ?? 0) >= 3) return true;
    }
    return false;
  }
}

/** Those of these addresses that another person of the table of people has. */
async function ofOthers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  contacts: readonly string[],
): Promise<Set<string>> {
  const sql = sqlOf(catalog);
  const { table: person, key } = config.subject;
  const out = new Set<string>();
  const all = [...new Set(contacts)];
  for (const { name } of readable(catalog, person)) {
    if (name === key || namesOtherPerson(name)) continue;
    const phones = isPhoneName(name);
    const these = all.filter((c) => c.includes('@') !== phones);
    const text = sql.trim(sql.asText(q(name)));
    const value = phones ? sql.phone(text) : `lower(${text})`;
    for (let i = 0; i < these.length; i += PART) {
      const r = await client.query<{ v: string }>(
        `SELECT DISTINCT ${value} AS v FROM ${qt(catalog.schema, person)} WHERE NOT (${q(key)} = $1) AND ${sql.anyOf(value, 2)}`,
        [subject, these.slice(i, i + PART)],
      );
      for (const { v } of r.rows) out.add(v);
    }
  }
  return out;
}

/** `id_customer` of PrestaShop, `id_klienta`: the word for a number stands before the word for a person. */
const numbersPerson = (column: string, person: string): boolean => {
  const [, word] = /^(?:id|nr)_(\w+)$/.exec(normalizeName(column)) ?? [];
  return (
    word !== undefined && [word, word.replace(/a$/, '')].some((w) => namesPerson(`${w}_id`, person))
  );
};

/**
 * Is this link as good as a key of the database? Declared there, or a line of the config from a column called like
 * the key of a person to that key: a shop on MySQL declares none. A link over an e-mail, or from a column whose name
 * says nothing, is an answer of somebody.
 */
export const isRealKey = (catalog: Catalog, config: ConnectorConfig, fk: ForeignKeyInfo): boolean =>
  fk.source === 'database' ||
  fk.refTable !== config.subject.table ||
  (!isOwnNumber(catalog, config, fk.table, keyName(fk)) &&
    (isClearKey(fk, config.subject.table) ||
      numbersPerson(fk.columns.at(-1) ?? '', config.subject.table)) &&
    fk.refColumns.length === 1 &&
    fk.refColumns[0] === config.subject.key &&
    config.tables[fk.table]?.decided?.owner === undefined);
