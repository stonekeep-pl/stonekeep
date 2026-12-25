/** The ids and numbers the person is called by, to compare with columns that have no foreign key. */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import { isDeed, PERSON_WORDS } from './key-names.js';
import { sqlOf } from './dialect.js';
import { q, qt } from './sql.js';

export interface HerKey {
  /** Column of the table of people. */
  column: string;
  value: string;
  type: string;
  /**
   * Somebody else in the table of people has the same value in this column, so alone it names nobody:
   * `nr = 5` in two shops. With the other columns of a unique key of that table it does (`sklep_id` beside
   * `nr`); they are here with her values. Empty: no unique key says more.
   */
  shared?: { column: string; value: string }[];
  /** The key of the request or of the table: any column that names a person may hold it. */
  own?: true;
  /**
   * A column whose name is not known as a second number of hers (`xyz_id`): never compared like one, only
   * asked about apart where another table has the same value under the name of a person (`otherKeys`).
   */
  weak?: true;
}

/** What a column names beside the person: `firma` for `firma_id`, `crm` for `id_crm`; nothing for `id`. */
const thingOf = (column: string): string | undefined => {
  const n = normalizeName(column);
  return /^(.+)_id$/.exec(n)?.[1] ?? /^id_(.+)$/.exec(n)?.[1];
};
/** Columns that are compared with the same columns of other tables: numbers, ids, or ids of one thing. */
const groupOf = (column: string, own: boolean): string =>
  called(column) === 'number' ? 'number' : own ? '' : `id ${thingOf(column) ?? ''}`.trim();

/** `klient_id` holds an id, `klient_nr` and `nr_klienta` a number people are called by: not the same values. */
const called = (column: string): 'number' | 'id' =>
  /(?:^|_)(?:nr|no|numer|number|num|kod|code)$|^(?:nr|numer|kod|symbol|identyfikator)_/.test(
    normalizeName(column),
  )
    ? 'number'
    : 'id';

const FORM_END = 'id|uid|uuid|guid|nr|no|numer|number|num|kod|code|ref|reference|login|username';
const FORM_START = 'id|nr|numer|kod|symbol|identyfikator';
const ENDS = new RegExp(`^(.+)_(${FORM_END})$`);
const STARTS = new RegExp(`^(${FORM_START})_(.+)$`);
const FORM = new RegExp(`^(?:${FORM_END}|${FORM_START})$`);
const BARE = new RegExp(`^(?:${FORM_END}|handle|barcode|symbol|identyfikator)$`);
const NO_NUMBER = /^(?:id|uid|uuid|guid|login|username|ref|reference)$/;
/** Words for the person herself, also as Polish writes them after `nr_`: `klienta`, `konta`. */
const HERSELF = new RegExp(`^(?:${PERSON_WORDS}|konta|kontrahent|debtor|dluznik)(?:s|a|u|ow)?$`);
/**
 * Words under which the same person has a number somewhere else: `external_id`, `stary_id`, `crm_id`,
 * `stripe_customer_id`, `nr_karty`.
 */
const ALIAS = new RegExp(
  '^(?:external|ext|legacy|old|stare?|stary|stalego|dawn[aey]|poprzedni[ae]?|previous|prev|orig|original|remote|zewnetrzn[aey]|zewn|import|importu|imported|migration|migracji|sync|public|global|internal|wewnetrzn[aey]|w|' +
    'crm|erp|sap|system|sys|api|app|sso|oauth|ldap|auth|card|kart[ay]|loyalty|lojalnosciow[aey]|member|membership|czlonkowski|legitymacji|ewidencyjny|umowy|umowa|abonenta|accounting|kreskowy|ref|profile|profil|' +
    'stripe|auth0|mailchimp|payu|przelewy24|p24|paypal|braintree|adyen|tpay|hubspot|salesforce|sf|pipedrive|intercom|zendesk|freshdesk|sendgrid|klaviyo|getresponse|mailerlite|freshmail|brevo|firebase|cognito|okta|clerk|keycloak|supabase|shopify|baselinker|fakturownia|wfirma|ifirma|infakt|inpost|furgonetka|' +
    'allegro|ebay|amazon|subiekt|symfonia|optima|enova|comarch|sage|xero|quickbooks|navision|idosell|shoper|presta|prestashop|woo|woocommerce|wp|wordpress|magento|facebook|fb|google|apple|microsoft|github)$',
);
/** Another person: `opiekun_id = 3` in her row is her carer, and customer 3 is somebody else. */
const RELATION =
  /^(?:parent|nadrzedn\w*|referrer|referred|polecajac\w*|payer|platnik|manager|opiekun\w*|handlow\w*|rep|salesperson|sales|przedstawiciel\w*|sprzedawc\w*|affiliate|aff|partner|reseller|default|last|sp)$/;
/** A kind of thing: `kraj_id = 2` in her row is her country, and 2 is no number of hers. */
const THING =
  /^(?:kraj\w*|country|cntry|jezyk\w*|language|lang|locale|walut[ay]|currency|region|wojewodztwo|province|state|stan|status|typ|type|grup[ay]|group|grp|cg|kategori[ai]|category|sklep|shop|store|website|oddzial|branch|plec|gender|strefa|zone|podatek|tax|tryb|mode|zrodl[oa]|source|kanal\w*|channel|tier|poziom\w*|level|segment|plan|risk|company|firm[ay]?|comp|organization|organisation|org|tenant|workspace|team|department|dzial|warehouse|magazyn\w*|price|pricelist|cennik\w*|pl|cenow\w*|class|klasa|address|adres\w*|addr|billing|shipping|bill|ship|stage|pipeline|lead|campaign|kampani[ai]|payment|method|form[ay]|platnosci|sposob|dostawy|cart|koszyk|order|zamowieni[ae]|avatar|image|zdjeci[ae]|lojalnosci|pozyskania|rozliczeniowy|list)$/;
/** A number, but of her house, her phone or a rebate: it says nothing about who she is. */
const NOT_HER =
  /^(?:domu|lokalu|mieszkania|house|flat|street|ulicy|building|budynku|apartment|phone|telefon\w*|tel|fax|faks\w*|mobile|komork\w*|pocztow\w*|postal|zip|post|reset|sms|pin|otp|token|security|cvv|verification|weryfikacyjn\w*|activation|aktywacyjn\w*|invite|zaproszeni\w*|promo|promocyjn\w*|discount|rabat\w*|coupon|kupon\w*|voucher|bon\w*)$/;

/**
 * An e-mail or a phone, by a word of the name. The search by value owns these: it finds them in every
 * column and inside a text. Unique among the people as they are, they are no number she is called by.
 */
const CONTACT = /^(?:e?mails?|telefon\w*|tel|phones?|mobile|komork\w*|gsm|msisdn|fax|faks)$/;
export const isContact = (column: string): boolean =>
  normalizeName(column)
    .split('_')
    .some((w) => CONTACT.test(w));

/** A column name as the form of a number (`_id`, `nr_`) and the words that say whose or of what. */
function parts(column: string): { words: string[]; number: boolean } | undefined {
  const n = normalizeName(column);
  if (BARE.test(n)) return { words: [], number: !NO_NUMBER.test(n) };
  const end = ENDS.exec(n);
  if (end) return { words: (end[1] ?? '').split('_'), number: !NO_NUMBER.test(end[2] ?? '') };
  const start = STARTS.exec(n);
  return start ? { words: (start[2] ?? '').split('_'), number: start[1] !== 'id' } : undefined;
}

/**
 * Is a column of the table of people a second number she is called by? `strong`: the name says so
 * (`nr_klienta`, `external_id`, `stripe_customer_id`), or the table allows the value once. `none`: the
 * name says that it is something else, a kind of thing or another person (`firma_id`, `kraj_id`,
 * `opiekun_id`), with or without a table or a foreign key behind it. `weak`: no list knows the name.
 * Nothing that is safe depends on this: it only decides what is asked (see `keysFor`, `otherKeys`).
 */
export function secondNumber(
  column: string,
  once = false,
  tables: readonly string[] = [],
): 'strong' | 'weak' | 'none' {
  const n = normalizeName(column);
  const read = parts(column);
  if (read === undefined) return once ? 'strong' : 'none';
  const { words, number } = read;
  if (words.length === 0)
    return once || !/^(?:handle|barcode|symbol|identyfikator|ref|reference|uid)$/.test(n)
      ? 'strong'
      : 'weak';
  const stem = words.join('_');
  if (tables.some((t) => [stem, `${stem}s`, `${stem}es`].includes(normalizeName(t)))) return 'none';
  const thing = (w: string): boolean =>
    (THING.test(w) && !(number && words.length === 1 && /^(?:tax|podatek)$/.test(w))) ||
    (!number && w === 'membership');
  const rest = words.filter((w) => !HERSELF.test(w));
  if (rest.length === 0) return 'strong';
  if (rest.some((w) => ALIAS.test(w)) && !words.some(thing)) return 'strong';
  if (words.some((w) => RELATION.test(w) || NOT_HER.test(w))) return 'none';
  if (words.some(thing)) {
    const [first = '', last = ''] = [words[0], words.at(-1)];
    const mixed = words.some((w) => HERSELF.test(w));
    // `customer_group_id`, `grupa_klienta_id`; not `source_customer_id`.
    if (!mixed || thing(last) || (thing(first) && HERSELF.test(last) && /(?:a|u|ow)$/.test(last)))
      return 'none';
  }
  return once ? 'strong' : 'weak';
}

/**
 * What the rows of the table of people say about a column: `once`, every value is there once among enough
 * people, so it numbers them; `repeats`, people share values as a rule, so it numbers something else (a
 * class, a group, a city); `few`, too few values to say, or a repeat here and there. Placeholders are no
 * values.
 */
export type Numbering = 'once' | 'repeats' | 'few';
/** Filled values with no repeat among them that are enough to say that a column numbers people. */
export const ENOUGH = 20;
/** Rows of the table of people that are read for it: a repeat shows early, and no shop waits for it. */
const SAMPLE = 5000;
/** Types a number of a person is kept in: not a date, an amount with a fraction, yes or no, or a document. */
const KEY_TYPE = /^(?:int[248]|numeric|oid|text|varchar|bpchar|citext|uuid)$/;
/**
 * Sharing is the rule, not the exception, where fewer than nine values in ten are different: two customers
 * entered twice, or a family on one card, stay far above that; a class, a group or a city far below.
 */
const SHARED = 0.9;
/** What stands for "no value": only zeros, dashes, dots, question marks or x, and a few words. */
const EMPTY_CHARS = ' 0-.?xX';
const EMPTY_WORDS = ['brak', 'n/a', 'na', 'nd', 'null', 'none', 'nil'];
export const isPlaceholder = (value: string): boolean =>
  /^[ 0\-.?xX]*$/.test(value) || EMPTY_WORDS.includes(value.trim().toLowerCase());
const read = new WeakMap<object, Map<string, Numbering>>();
const reading = new WeakMap<object, Promise<Map<string, Numbering>>>();

/**
 * Reads once for a run, in one statement, how the columns of the table of people are filled. The names of
 * columns are only a hint (`secondNumber`); where the rows say more, `herKeyColumns` goes by the rows.
 */
export function numbering(
  client: Pick<pg.Client, 'query'>,
  catalog: Catalog,
  config: ConnectorConfig,
): Promise<Map<string, Numbering>> {
  const known = reading.get(catalog.tables);
  if (known) return known;
  const { table: person, key } = config.subject;
  const info = catalog.tables.get(person);
  const columns = (info?.columns ?? []).filter(
    (c) =>
      c.name !== key &&
      info?.primaryKey.includes(c.name) !== true &&
      KEY_TYPE.test(c.udtName) &&
      !isContact(c.name) &&
      !catalog.foreignKeys.some((fk) => fk.table === person && fk.columns.includes(c.name)),
  );
  const run = async (): Promise<Map<string, Numbering>> => {
    const out = new Map<string, Numbering>();
    if (columns.length > 0) {
      // A placeholder is no value: `stary_id` 0 for everybody who came later says nothing about the rest.
      const sql = sqlOf(catalog);
      const value = (c: string): string =>
        `CASE WHEN ${sql.trimSet(sql.asText(q(c)), EMPTY_CHARS)} = '' OR lower(${sql.trim(sql.asText(q(c)))}) IN (${EMPTY_WORDS.map((w) => `'${w}'`).join(', ')}) THEN NULL ELSE ${sql.trim(sql.asText(q(c)))} END`;
      const r = await client.query<Record<string, number | string>>(
        `SELECT ${columns
          .map(
            (c, i) =>
              `${sql.toInt(`count(${value(c.name)})`)} AS f${i}, ${sql.toInt(`count(DISTINCT ${value(c.name)})`)} AS d${i}`,
          )
          .join(
            ', ',
          )} FROM (SELECT ${columns.map((c) => q(c.name)).join(', ')} FROM ${qt(catalog.schema, person)} LIMIT ${SAMPLE}) s`,
      );
      const [row = {}] = r.rows;
      columns.forEach((c, i) => {
        const [filled, different] = [Number(row[`f${i}`] ?? 0), Number(row[`d${i}`] ?? 0)];
        out.set(
          c.name,
          different < filled * SHARED
            ? 'repeats'
            : different === filled && filled >= ENOUGH
              ? 'once'
              : 'few',
        );
      });
    }
    read.set(catalog.tables, out);
    return out;
  };
  const promise = run();
  reading.set(catalog.tables, promise);
  return promise;
}

/** A value that can be a number of a person: one word with a digit in it, not a name, a sentence or a date. */
export const likeKey = (value: string): boolean =>
  /^[\w.\-/#]{1,64}$/.test(value) &&
  /\d/.test(value) &&
  !/^\d{4}-\d{2}-\d{2}|^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(value);

/**
 * The columns of the table of people that hold a number she is called by, or may hold one (`weak`), and
 * not a pointer to anything. By the name, and by the rows of the table where a run has read them
 * (`numbering`): a column people share values of is no number of a person whatever it is called, and a
 * column that no name list knows is asked about apart where every person has another value.
 */
export function herKeyColumns(
  catalog: Catalog,
  config: ConnectorConfig,
): (ColumnInfo & { weak?: true })[] {
  const { table: person, key } = config.subject;
  const info = catalog.tables.get(person);
  const tables = [...catalog.tables.keys()].filter((t) => t !== person);
  return (info?.columns ?? []).flatMap((c) => {
    const { name } = c;
    if (name === key || info?.primaryKey.includes(name) === true) return [c];
    if (catalog.foreignKeys.some((fk) => fk.table === person && fk.columns.includes(name)))
      return [];
    if (isContact(name)) return [];
    // A number the table of people allows only once (`nr_klienta int UNIQUE`) is a number of hers.
    const once = info?.unique?.some((u) => u.length === 1 && u[0] === name) === true;
    const is = secondNumber(name, once, tables);
    const rows = once ? 'once' : read.get(catalog.tables)?.get(name);
    // Names the lists do not know: the rows decide. Values that repeat number something else.
    if (is === 'weak' && rows === 'repeats') return [];
    if (is === 'none' && rows === 'once' && parts(name) === undefined)
      return [{ ...c, weak: true as const }];
    return is === 'none' ? [] : is === 'weak' ? [{ ...c, weak: true as const }] : [c];
  });
}

/**
 * The other columns of the shortest unique index of the table of people that holds this column with
 * others: `sklep_id` for `nr` under `UNIQUE (sklep_id, nr)`. Empty: no index says more than the number.
 */
export function besideOf(catalog: Catalog, config: ConnectorConfig, column: string): string[] {
  const [beside = []] = (catalog.tables.get(config.subject.table)?.unique ?? [])
    .filter((u) => u.includes(column))
    .map((u) => u.filter((c) => c !== column))
    .sort((x, y) => x.length - y.length);
  return beside;
}

export async function herKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<HerKey[]> {
  const { table: person, key } = config.subject;
  const at = qt(catalog.schema, person);
  const out: HerKey[] = [];
  const sql = sqlOf(catalog);
  await numbering(client, catalog, config);
  const all = herKeyColumns(catalog, config);
  const isOwn = (c: string): boolean =>
    c === key || catalog.tables.get(person)?.primaryKey.includes(c) === true;
  const group = (c: string): string => groupOf(c, isOwn(c)).replace(/^$/, 'id');
  for (const column of all) {
    const { name } = column;
    // The key of the request is she, whatever else is true. Any other number may be somebody else's too:
    // the rows say so, and where the server keeps it from being there twice they never do.
    const beside = name === key ? [] : besideOf(catalog, config, name);
    const same = (alias: string): string => sql.trim(sql.asText(`${alias}.${q(name)}`));
    const twice =
      name === key
        ? 'false'
        : // In any column that is compared with the same columns elsewhere: her `nr` 5 and his `kod` 5.
          `EXISTS (SELECT 1 FROM ${at} o WHERE ${sql.differs(`o.${q(key)}`, `p.${q(key)}`)} AND (${all
            .filter((c) => group(c.name) === group(name))
            .map((c) => sql.eq(sql.trim(sql.asText(`o.${q(c.name)}`)), same('p')))
            .join(' OR ')}))`;
    const r = await client.query<Record<string, string | null>>(
      `SELECT DISTINCT ${sql.text(`p.${q(name)}`)} AS v, ${sql.yesNo(twice)} AS n${beside
        .map((c, i) => `, ${sql.trim(sql.asText(`p.${q(c)}`))} AS b${i}`)
        .join('')}
         FROM ${at} p WHERE p.${q(key)} = $1`,
      [subject],
    );
    for (const row of r.rows) {
      const value = row.v?.trim() ?? '';
      if (value === '') continue;
      // An address, whatever the column is called (`login`): the search by value looks for it.
      if (!isOwn(name) && value.includes('@')) continue;
      // `stary_id` 0, `nr_karty` '-': a placeholder is no number of hers.
      if (!isOwn(name) && isPlaceholder(value)) continue;
      // A name no list knows is a number only where the value looks like one.
      if (column.weak === true && secondNumber(name) === 'none' && !likeKey(value)) continue;
      const parts = beside.map((c, i) => ({ column: c, value: row[`b${i}`] ?? '' }));
      out.push({
        column: name,
        value,
        type: column.udtName,
        ...(isOwn(name) ? { own: true as const } : {}),
        ...(row.n === 'true' ? { shared: parts.some((p) => p.value === '') ? [] : parts } : {}),
        ...(column.weak === true ? { weak: true as const } : {}),
      });
    }
  }
  return out;
}

/**
 * Does the name of a column say which numbering it holds? `klient_id` an id, `nr_klienta` a number; not
 * `customer_ref`, `klient` or `nr_klienta_txt`. Where it does not, a value that is her id and his number, or
 * her number and his id, names two people, and nobody can say which of them is meant.
 */
export function saysNumbering(column: string): boolean {
  const n = normalizeName(column);
  if (/(?:^|_)(?:id|uid|uuid|guid|nr|no|numer|number|num|kod|code)$/.test(n)) return true;
  const start = STARTS.exec(n);
  return (
    start !== null && (start[2] ?? '').split('_').every((w) => HERSELF.test(w) || ALIAS.test(w))
  );
}

/** The words of a column name without the person and without `id`: what kind of number it holds. */
const kindOf = (column: string): string[] =>
  normalizeName(column)
    .split('_')
    .filter((w) => w !== '' && w !== 'id' && !HERSELF.test(w));

/**
 * The ONE column of the table of people that a column called like the key of a person is compared with;
 * nothing: not settled. A column refers to one thing: `stary_id` to her `stary_id` and not to her id,
 * `klient_crm_id` to her `crm_id`, `klient_nr` to her `nr`, and `klient_id` to the key of the request and to
 * no second number of hers. Never to all her numbers at once: his id is her old id in some shop.
 */
export function keysFor<T extends Pick<HerKey, 'column' | 'own'>>(
  hers: readonly T[],
  column: string,
): T[] {
  const here = kindOf(column);
  const number = called(column) === 'number' || parts(column)?.number === true;
  const exact = hers.filter(
    (h) => h.own !== true && normalizeName(h.column) === normalizeName(column),
  );
  if (exact.length > 0) return exact;
  const form = (w: string): boolean => FORM.test(w);
  const second = hers.filter((h) => {
    if (h.own === true) return false;
    const kind = kindOf(h.column);
    const numbered = parts(h.column)?.number === true;
    // `nr` and `kod_klienta` for `klient_nr`: a number of the person, whatever the word for "number".
    if (number && numbered && kind.every(form) && here.every(form)) return true;
    return (
      kind.length > 0 &&
      (!numbered || kind.some((w) => !form(w))) &&
      !numbered === !number &&
      kind.every((w) => here.includes(w))
    );
  });
  if (second.length > 0) return second;
  // A number that people write, and she has a column of such numbers that this one is not: nothing to
  // compare. Where the people have no such number at all, their key is the only number there is.
  if (number && hers.some((h) => h.own !== true && parts(h.column)?.number === true)) return [];
  return hers.filter((h) => h.own === true);
}

/**
 * A column of numbers that people write (`user_nr`), compared with her key only because the people have no
 * column of such numbers. A row found that way is asked about; nothing found says nothing, because there
 * was nothing of its kind to compare.
 */
export const onlyByKey = (
  hers: readonly Pick<HerKey, 'column' | 'own'>[],
  column: string,
): boolean => {
  const compared = keysFor(hers, column);
  return (
    (called(column) === 'number' || parts(column)?.number === true) &&
    compared.length > 0 &&
    compared.every((h) => h.own === true)
  );
};

/**
 * Her other numbers, which `column` is not compared with (`keysFor`). A row with one of them may be hers
 * all the same, so it is asked about apart, with the name of her column, and never in one count or one
 * answer with the rows of `keysFor`.
 */
export function otherKeys(hers: readonly HerKey[], column: string): HerKey[] {
  const first = keysFor(hers, column);
  const taken = new Set(first.map((k) => k.value));
  return hers.filter((h) => h.shared === undefined && !first.includes(h) && !taken.has(h.value));
}

/** In a column of whole numbers 7 is written in one way only. */
const WHOLE = /^(?:int[248]|oid)$/;
/** Her numbers as a column of whole numbers holds them: `0012` is 12 there. */
export const inWhole = (values: readonly string[]): string[] => [
  ...new Set(values.map((v) => (/^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : v))),
];
/** `7` as other programs and people write it: `007`, `7.0`, `+7`. */
function writtenOtherwise(values: readonly string[]): string | undefined {
  const digits = values.filter((v) => /^\d+$/.test(v)).map((v) => v.replace(/^0+(?=\d)/, ''));
  return digits.length > 0 ? `^[+]?0*(?:${[...new Set(digits)].join('|')})(?:[.,]0+)?$` : undefined;
}

/**
 * The column of another table that holds the same as `part` of the table of people beside her number:
 * `sklep_id` beside `klient_nr`, or `klient_sklep_id`.
 */
export function partHere(
  columns: readonly ColumnInfo[],
  column: string,
  her: string,
  part: string,
): string | undefined {
  const [c, h, p] = [normalizeName(column), normalizeName(her), normalizeName(part)];
  const prefix = c.endsWith(h) ? c.slice(0, c.length - h.length) : undefined;
  const names = [p, ...(prefix === undefined || prefix === '' ? [] : [`${prefix}${p}`])];
  return columns.find((x) => x.name !== column && names.includes(normalizeName(x.name)))?.name;
}

export interface KeyMatch {
  /** Her key, and nobody else's. */
  hers: string;
  /** Her number and another person's too, and nothing in the row says which of them is meant. */
  shared: string;
  /** Her number written another way. Hers only if a person says so. */
  alike: string;
}

/**
 * How the rows of a column called like the key of a person compare with `keys` (see `keysFor`), as SQL;
 * adds its values to `params`. A number she shares with somebody else is hers only together with the rest
 * of the unique key, when this table has those columns too. Without them it is nobody's alone.
 */
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
): KeyMatch;
/**
 * Only `hers`, for the question "does this row name somebody else": her number written another way names
 * nobody else, so it counts here. A statement may hold no value it does not use.
 */
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
  only: 'hers',
): Pick<KeyMatch, 'hers'>;
export function holdsKey(
  catalog: Catalog,
  table: string,
  column: string,
  keys: readonly HerKey[],
  params: unknown[],
  only?: 'hers',
): KeyMatch {
  const columns = catalog.tables.get(table)?.columns ?? [];
  const sql = sqlOf(catalog);
  const value = (c: string): string => sql.trim(sql.asText(q(c)));
  const v = value(column);
  const add = (x: unknown, type: string): string => {
    params.push(x);
    return sql.param(params.length, type);
  };
  const all = only === undefined;
  const alone = keys.filter((k) => k.shared === undefined);
  // Her own key says who she is: the same value in another number of hers adds no doubt.
  const sure = new Set(alone.filter((k) => k.own === true).map((k) => k.value));
  const twice = keys.filter((k) => k.shared !== undefined && !sure.has(k.value));
  const whole = WHOLE.test(columns.find((c) => c.name === column)?.udtName ?? '');
  const hers = [
    sql.eqAny(
      v,
      add(whole ? inWhole(alone.map((k) => k.value)) : alone.map((k) => k.value), 'text[]'),
    ),
  ];
  const shared: string[] = [];
  for (const k of twice) {
    const parts = (k.shared ?? []).map((p) => ({
      value: p.value,
      here: partHere(columns, column, k.column, p.column),
    }));
    const whole = parts.flatMap((p) =>
      p.here === undefined ? [] : [{ at: value(p.here), is: p.value }],
    );
    if (whole.length === 0 || whole.length < parts.length) {
      if (all) shared.push(sql.eq(v, add(k.value, 'text')));
      continue;
    }
    const is = sql.eq(v, add(k.value, 'text'));
    hers.push(`(${[is, ...whole.map((p) => sql.eq(p.at, add(p.is, 'text')))].join(' AND ')})`);
    // A part that is not filled in says nothing.
    if (all)
      shared.push(
        `(${is} AND (${whole.map((p) => sql.eq(`coalesce(${p.at}, '')`, "''")).join(' OR ')}))`,
      );
  }
  let alike = 'false';
  const text = !WHOLE.test(columns.find((c) => c.name === column)?.udtName ?? '');
  // `ab12` for her `AB12`: her number written another way, like `007` for her 7.
  const cased = [
    ...new Set(
      alone
        .map((k) => k.value)
        .filter((x) => /\p{L}/u.test(x))
        .map((x) => x.toLowerCase()),
    ),
  ];
  const otherCase = (): string => sql.eqAny(`lower(${v})`, add(cased, 'text[]'));
  if (!all && text) {
    const other = writtenOtherwise(keys.map((k) => k.value));
    if (other !== undefined) hers.push(sql.regex(v, add(other, 'text')));
    if (cased.length > 0) hers.push(otherCase());
  }
  if (all && text) {
    const exact = (): string =>
      sql.eqAny(
        v,
        add(
          keys.map((k) => k.value),
          'text[]',
        ),
      );
    const [mine, both] = [alone, twice].map((list) => writtenOtherwise(list.map((k) => k.value)));
    const ways = [
      ...(mine !== undefined ? [sql.regex(v, add(mine, 'text'))] : []),
      ...(cased.length > 0 ? [otherCase()] : []),
    ];
    if (ways.length > 0) alike = `((${ways.join(' OR ')}) AND NOT ${exact()})`;
    if (both !== undefined) shared.push(`(${sql.regex(v, add(both, 'text'))} AND NOT ${exact()})`);
  }
  return {
    hers: hers.length === 1 ? (hers[0] ?? 'false') : `(${hers.join(' OR ')})`,
    shared: shared.length === 0 ? 'false' : `(${shared.join(' OR ')})`,
    alike,
  };
}

/**
 * `import` in a text column `created_by` is no person where people have numbers: only digits count
 * there. Every other column with the name of a person counts whatever it holds.
 */
export function onlyDigits(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  column: string,
): boolean {
  const isText = (t: string, c: string): boolean => {
    const type = catalog.tables.get(t)?.columns.find((x) => x.name === c)?.udtName ?? '';
    return !/^(?:int[248]|numeric|oid)$/.test(type);
  };
  const { table: person } = config.subject;
  const ids = catalog.tables.get(person)?.primaryKey ?? [];
  return (
    isDeed(column) && isText(table, column) && ids.length > 0 && !ids.some((c) => isText(person, c))
  );
}
