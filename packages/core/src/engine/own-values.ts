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
import { herKeyColumns, herKeys } from './her-keys.js';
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

/**
 * The text is made small by the server, in the way of its locale, and her value here. `İ` becomes `i` or an
 * `i` with a dot over it, `I` a Turkish `ı`, `Σ` one of two letters, and with the locale C no letter beyond
 * ASCII changes at all. So a letter stands for all its forms, and nobody has to know the locale.
 */
const FORMS = ['i\u0131\u0130', '\u03c3\u03c2\u03a3', '\u00df\u1e9e'];
/**
 * How the forms of a letter may stand in a pattern of this database. `\u017b` means a code of the encoding of the
 * database and not of Unicode: in LATIN2 it is no letter at all, and a code below 256 is another letter there. A
 * letter the encoding lacks cannot stand in its texts, and sent as it is it ends the statement with an error. So
 * outside UTF-8 a form is written as it is where the encoding has it, and left out where it has not.
 */
export interface Letters {
  write: (letter: string) => string | undefined;
  /**
   * ICU makes `I` small as a Turkish `ı`, and where the encoding has no `ı` it writes 0x1A instead (tr-TR in
   * LATIN2 or WIN1250): `IZA.KILIC` becomes `\x1aza.k\x1al\x1ac`. So that sign is one more form of `i` there.
   */
  substitute: boolean;
}
export const UNICODE: Letters = {
  write: (letter) =>
    letter <= '\u007f' ? letter : `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`,
  substitute: false,
};
/** The names PostgreSQL gives the encodings with one byte for each sign, as the decoders of Node know them. */
const ONE_BYTE: Readonly<Record<string, string>> = {
  LATIN1: 'windows-1252',
  LATIN2: 'iso-8859-2',
  LATIN3: 'iso-8859-3',
  LATIN4: 'iso-8859-4',
  LATIN5: 'windows-1254',
  LATIN6: 'iso-8859-10',
  LATIN7: 'iso-8859-13',
  LATIN8: 'iso-8859-14',
  LATIN9: 'iso-8859-15',
  LATIN10: 'iso-8859-16',
  ISO_8859_5: 'iso-8859-5',
  ISO_8859_6: 'iso-8859-6',
  ISO_8859_7: 'iso-8859-7',
  ISO_8859_8: 'iso-8859-8',
  KOI8R: 'koi8-r',
  KOI8U: 'koi8-u',
  WIN866: 'ibm866',
  WIN874: 'windows-874',
  ...Object.fromEntries(
    [0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => [`WIN125${String(n)}`, `windows-125${String(n)}`]),
  ),
};
/**
 * For `SHOW server_encoding`. SQL_ASCII keeps the bytes the program sends, so every form goes as it is; an encoding
 * not known here gets only her own letters.
 */
export function lettersOf(encoding: string): Letters {
  const name = encoding.toUpperCase();
  if (name === 'UTF8') return UNICODE;
  if (name === 'SQL_ASCII') return { write: (letter) => letter, substitute: true };
  const label = ONE_BYTE[name];
  if (label === undefined)
    return { write: (letter) => (letter <= '\u007f' ? letter : undefined), substitute: true };
  const has = new Set(new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i)));
  return { write: (letter) => (has.has(letter) ? letter : undefined), substitute: true };
}
const letterOf = (letter: string, letters: Letters): string => {
  const same = FORMS.find((f) => f.includes(letter));
  const forms = same
    ? same.split('')
    : letter > '\u007f'
      ? [letter.toUpperCase(), letter.toLowerCase()].filter((x) => x.length === 1)
      : [];
  const others = [...new Set(forms)].flatMap((x) => {
    const written = x === letter ? undefined : letters.write(x);
    return written === undefined ? [] : [written];
  });
  if (same?.startsWith('i') === true && letters.substitute) others.push('\\x1a');
  if (others.length === 0) return letter;
  return `(?:${[letter, ...others].join('|')})${same?.startsWith('i') === true ? '\\u0307?' : ''}`;
};
/** Small letters; the dot that JavaScript leaves over the `i` of `İ` is a part of that letter. */
const small = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/i\u0307/g, 'i');
const escaped = (text: string, letters: Letters): string =>
  text.replace(/[^]/gu, (c) => (/[\p{L}\p{N}]/u.test(c) ? letterOf(c, letters) : `\\${c}`));

/**
 * `600 700 800 wew. 12`, `ext. 12`, `w. 12`, `x12`, `#12`: the number of a desk behind the phone. Two desks are two
 * phones: Bartek at 15 is not Anna at 12, and a phone without a desk is neither. A `w` without its dot is a word
 * (`w 5 minut`). The same texts are patterns of PostgreSQL and of JavaScript, for small letters. What is left has
 * to be a number people call, at least one of a town; otherwise nothing is cut.
 */
const MARK = '(?:wew[^0-9]*|ext[^0-9]*|w\\.[^0-9a-z]*|x[^0-9a-z]*|#[^0-9a-z]*)';
const DESK = `([0-9])[^0-9a-z]*${MARK}([0-9]{1,6})[^0-9]*$`;
/** Only the number of the desk, as the first group. */
const DESK_ONLY = `[0-9][^0-9a-z]*${MARK}([0-9]{1,6})[^0-9]*$`;
/** Between the phone and the mark of a desk, also as programs write a space. */
const BEFORE_DESK = '(?:[^0-9a-z]|%20|%a0|%c2%a0|&nbsp;|&#160;|&#xa0;|\\\\+u00a0)*';
const digitsIn = (value: string): string => value.replace(/\D/g, '');
const deskOf = (value: string): { phone: string; desk?: string } => {
  const found = new RegExp(DESK, 'i').exec(value);
  if (found === null) return { phone: value };
  const phone = value.slice(0, found.index) + (found[1] ?? '');
  return digitsIn(phone).length >= 7 ? { phone, desk: String(Number(found[2])) } : { phone: value };
};
const withoutDesk = (value: string): string => deskOf(value).phone;
const mailbox = (v: string, letters: Letters): string =>
  v
    .split('@')
    .map((part) =>
      part
        .split('+')
        .map((p) => escaped(p, letters))
        .join(PLUS),
    )
    .join(AT);
const apart = (digits: string): string => digits.split('').join(GAP);
/** Digits alone: not a piece of a longer number. */
const digitsOf = (digits: string, prefix = '', after = '(?:$|[^0-9])'): string =>
  `(?:^|[^0-9]|${ESCAPE})${prefix}${apart(digits)}${after}`;
/** Words before a phone: `tel.`, `kom.`, `komórka`, `gsm`, `phone`, `mobile`, `fax`, `sms`, `kontakt`, `oddzwonić`. */
const PHONE_WORD =
  '(?:tel|kom|gsm|phone|mobile|fax|sms|kontakt|oddzwo)[^0-9 \\t\\r\\n]*[^0-9a-z]{0,4}';
/**
 * A phone of 7 or 8 digits, the number of a town without its prefix: in free text only where the text says it
 * is a phone, or where its digits are written in groups. Seven digits in a row are an order number in any large
 * table (`zamówienie nr 2223344`).
 */
const shortPhone = (digits: string, desk: string | undefined): string =>
  `(?:^|[^0-9]|${ESCAPE})(?:${PHONE_WORD}${apart(digits)}|(?!${digits}(?:$|[^0-9]))${apart(digits)})${deskAfter(desk)}`;
/** After her phone: her desk, or no desk at all. */
const deskAfter = (desk: string | undefined): string =>
  desk === undefined
    ? `(?!${BEFORE_DESK}${MARK}[0-9])(?:$|[^0-9])`
    : `${BEFORE_DESK}${MARK}0*${desk}(?:$|[^0-9])`;

/** A pattern of PostgreSQL for one value, matched against the text in small letters. */
export function patternOf(
  kind: 'mail' | 'phone' | 'number' | 'text',
  value: string,
  /** How the database writes a letter; Unicode where it is not said. */
  letters: Letters = UNICODE,
  /** A column that holds phones: a short phone needs no sign there that it is one. */
  inPhones = false,
): string | undefined {
  const { phone, desk } = deskOf(value);
  const v = small(kind === 'phone' ? phone : value);
  if (kind === 'mail')
    // Not `hanna@x.pl` for `anna@x.pl`, nor `anna@x.pl.example`; a full stop may end the sentence.
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
      ? `(?:^|[^a-z0-9._%+-]|${ESCAPE})${mailbox(v, letters)}(?:$|[^a-z0-9.-]|\\.(?:$|[^a-z0-9]))`
      : undefined;
  const digits = v.replace(/\D/g, '');
  if (kind === 'phone') {
    // Too short for a phone of today: as it stands, the number of a town without its prefix.
    if (digits.length < 9) {
      if (digits.length < 7) return undefined;
      return inPhones ? digitsOf(digits, '', deskAfter(desk)) : shortPhone(digits, desk);
    }
    // A prefix is marked as one, or it is the Polish one or that of her own record. Any other digits in
    // front make it another number.
    const own = digits.slice(0, -9).replace(/^0+/, '');
    const bare = [...new Set(['48', ...(own === '' ? [] : [own])])].join('|');
    return digitsOf(
      digits.slice(-9),
      `(?:(?:(?:${PLUS}|00)${GAP}[0-9]{1,3}|${bare})${GAP})?`,
      deskAfter(desk),
    );
  }
  if (/^[\d\s.()/-]+$/.test(v)) return digits.length >= 7 ? digitsOf(digits) : undefined;
  // `cus_9f3a`, a uuid, `AB123456`: long, and no word of a language.
  return v.length >= 6 && /\d/.test(v)
    ? `(?:^|[^a-z0-9_])${escaped(v, letters)}(?:$|[^a-z0-9_])`
    : undefined;
}

/** The pieces of a text whose letters look the same in every locale; between them anything may stand. */
const certain = (text: string): string[] => text.split(/[^\u0020-\u007e]|i/);

/**
 * A cheap look before the long pattern, for `LIKE`. It is true wherever the pattern matches: between the
 * parts of an address and between the digits of a number anything may stand, but the parts and the digits
 * themselves are always there, in this order. So it only spares rows where the pattern has no chance.
 * Whoever changes `patternOf` changes this too; the test makes its texts out of the pattern itself.
 */
export function likeOf(kind: 'mail' | 'phone' | 'number' | 'text', value: string): string {
  const { phone, desk = '' } = deskOf(value);
  const v = small(kind === 'phone' ? phone : value);
  const digits = v.replace(/\D/g, '');
  const parts =
    kind === 'mail'
      ? v.split(/[@+]/).flatMap(certain)
      : kind === 'phone'
        ? (digits.slice(-9) + desk).split('')
        : /^[\d\s.()/-]+$/.test(v)
          ? digits.split('')
          : kind === 'number'
            ? // Compared without its separators as well.
              certain(v).join('').split('')
            : certain(v);
  return `%${parts
    .filter((p) => p !== '')
    .map((p) => p.replace(/[\\%_]/g, '\\$&'))
    .join('%')}%`;
}

/** All values that point at her alone, as one question to a text. */
export interface Hers {
  pattern: string;
  like: string[];
  /**
   * The same without the values that are only digits and as short as a phone, for a column of whole numbers:
   * an order number, an amount, an article number has such digits by chance in a large table.
   */
  inNumbers?: Hers;
  /** Without any value that is only digits, for the key of a row and a column that names a row elsewhere. */
  inKeys?: Hers;
  /** For a column of phones, of contacts or of people: a short phone without a sign that it is one. */
  inPhones?: Hers;
  /** Each value by itself, for MySQL and MariaDB, which need them apart (`mysql-sql.ts`). */
  each?: readonly HerValue[];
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
  return { pattern, bare: bareOf(kind, value), core: coreOf(kind, value) };
}

/**
 * Letters and digits that stand in the text as they are wherever the pattern fits: no `i`, which has other forms
 * in other locales, and nothing beyond ASCII. Empty: nothing does, as between the digits of a phone.
 */
export function coreOf(kind: 'mail' | 'phone' | 'number' | 'text', value: string): string {
  const v = small(value);
  // Between digits people write anything. Letters are the same in an address, in HTML and in JSON.
  const runs = kind === 'phone' || /^[\d\s.()/-]+$/.test(v) ? [] : (v.match(/[a-hj-z0-9]+/g) ?? []);
  return runs.reduce((a, b) => (b.length > a.length ? b : a), '');
}

/** Wherever the pattern of a value fits, its bare form is in the text without `SIGNS`. */
export const bareOf = (kind: 'mail' | 'phone' | 'number' | 'text', value: string): string =>
  kind === 'phone'
    ? digitsIn(deskOf(value).phone).slice(-9)
    : Array.from(value.trim().toLowerCase())
        .filter((c) => !SIGNS.includes(c))
        .join('');

/** What a value is, for the columns it may stand in. */
export type Weight = 'text' | 'long' | 'short';
/** A phone, or a number that is only digits and not longer than one: by chance in any column of numbers. */
export const weightOf = (kind: Kind | 'text', value: string): Weight => {
  if (kind === 'mail') return 'text';
  if (kind === 'phone') return 'short';
  const v = small(value);
  if (!/^[\d\s.()/-]+$/.test(v)) return 'text';
  // Her number of a customer, a tax number: no number of a row by chance, once it is that long.
  return digitsIn(v).length < 7 ? 'short' : 'long';
};
/** The patterns of her values, each with its cheap look and its weight. */
/** `bare` and `core`: what MySQL and MariaDB need beside the pattern (`HerValue`). */
export type Patterns = Map<
  string,
  { like: string; weight: Weight; inPhones?: string; bare: string; core: string }
>;
/** One question for all these patterns, with the smaller ones for numbers and keys. */
export function hersOf(patterns: Patterns): Hers | undefined {
  const of = (keep: (w: Weight) => boolean, phones = false): Hers | undefined => {
    const these = [...patterns].filter(([, e]) => keep(e.weight));
    return these.length > 0
      ? {
          pattern: these.map(([p, e]) => (phones ? (e.inPhones ?? p) : p)).join('|'),
          like: [...new Set(these.map(([, e]) => e.like))],
          each: these.map(([p, e]) => ({
            pattern: phones ? (e.inPhones ?? p) : p,
            bare: e.bare,
            core: e.core,
          })),
        }
      : undefined;
  };
  const all = of(() => true);
  if (all === undefined) return undefined;
  const inNumbers = of((w) => w !== 'short');
  const inKeys = of((w) => w === 'text');
  const inPhones = [...patterns.values()].some((e) => e.inPhones !== undefined)
    ? of(() => true, true)
    : undefined;
  return {
    ...all,
    ...(inNumbers ? { inNumbers } : {}),
    ...(inKeys ? { inKeys } : {}),
    ...(inPhones ? { inPhones } : {}),
  };
}
/** A column called like a phone or a contact holds one, whatever its type: `kom`, `nr_kom`, `msisdn`, `kontakt`. */
const PHONE_COLUMN =
  /(?:^|_)(?:telefon\w*|tel|phone\w*|mobile|komorka|komorkowy|gsm|kom|msisdn|sms|kontakt\w*|contact\w*)(?:_|$)/;
export const isPhoneName = (column: string): boolean => PHONE_COLUMN.test(normalizeName(column));
/**
 * What may be looked for in a column: everything in a text and in a column of phones, contacts or people; in a
 * column of whole numbers nothing that is only digits and as short as a phone; in a key nothing that is only digits.
 */
export const hersIn = (hers: Hers, where: 'text' | 'phone' | 'number' | 'key'): Hers | undefined =>
  where === 'text'
    ? hers
    : where === 'phone'
      ? (hers.inPhones ?? hers)
      : where === 'number'
        ? hers.inNumbers
        : hers.inKeys;
/** Her phone as a whole number may stand in a column of numbers: `600700800`, `48600700800`. */
export const phoneNumbersOf = (value: string): string[] => {
  const digits = digitsIn(deskOf(value).phone).replace(/^0+/, '');
  const last = digits.slice(-9);
  return [...new Set([digits, last, ...(last.length === 9 ? [`48${last}`] : [])])].filter(
    (d) => d.length >= 7,
  );
};
/** Types whose values are whole numbers or amounts, also as arrays. */
export const isNumberType = (udtName: string): boolean =>
  /^_?(?:int[248]|numeric|float[48]|money|oid)$/.test(udtName);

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
  /**
   * E-mails and phones of rows that only belong to her: her address book, a parcel to a friend. They may be
   * somebody else's, so they never make a row hers. Where they stand is named, and a person looks.
   */
  maybe: Hers | undefined;
  /** Values of her own row that somebody else of the table of people has too, and where they stand there. */
  common: { hers: Hers; at: readonly { column: string; kind: Kind; is: string }[] } | undefined;
  /** `pattern` and `maybe`: what a trigger may not write into a row that stays. */
  watched: Hers | undefined;
  /** Columns of her rows with more values than were looked for. */
  left: { table: string; column: string; more: number }[];
  /** The shop's own addresses found in her rows (`shared` without `own`): e-mails, and the end of phones. */
  shop: ReadonlySet<string>;
  /**
   * Values in her rows that several other people have too: the shop's own. Not looked for. `own`: a value of her
   * own row that another person has too.
   */
  shared: { table: string; column: string; values: number; own?: true; grouped?: true }[];
  /** Her phones as whole numbers, for columns of numbers: there they may stand by chance, so they are only asked. */
  phones: string[];
  /** Her numbers of fewer than 7 digits that nobody else has (`nr_klienta 123456`): compared, not looked for. */
  numbers: string[];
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
  const phone = withoutDesk(value);
  const digits = digitsIn(phone);
  return IS_PHONE.test(phone) && digits.length >= 9 && digits.length <= 15 ? 'phone' : undefined;
};
/** The same value in two spellings is one value. Always made by the server, on both sides of a comparison. */
export const same = (kind: Kind, x: string, sql?: Dialect): string => {
  if (sql?.other)
    return kind === 'mail'
      ? `lower(${sql.trim(sql.asText(x))})`
      : kind === 'phone'
        ? sql.other.phoneOf(sql.asText(x), DESK, DESK_ONLY)
        : sql.bareNumber(sql.asText(x));
  const digits = (text: string): string => `regexp_replace(${text}, '\\D', '', 'g')`;
  const small = `lower(${asText(x)})`;
  const phone = digits(`regexp_replace(${small}, '${DESK}', '\\1')`);
  const desk = `regexp_replace(substring(${small} from '${DESK_ONLY}'), '^0+(?=[0-9])', '')`;
  return kind === 'mail'
    ? `lower(btrim(${asText(x)}))`
    : kind === 'phone'
      ? `CASE WHEN length(${phone}) >= 7 THEN right(${phone}, 9) || coalesce('w' || ${desk}, '') ELSE right(${digits(asText(x))}, 9) END`
      : `lower(regexp_replace(${asText(x)}, '[ .()/-]', '', 'g'))`;
};

export type Kind = 'mail' | 'phone' | 'number';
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
      ? same(kind, q(column), sql)
      : `CASE WHEN lower(${asText(q(column))}) LIKE ANY ($2::text[]) THEN ${same(kind, q(column))} END`,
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
  /** The row is the person, or the config says that the column holds her own address. */
  her: boolean;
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
 * A column of her own row whose name says another person: her carer, whom to call in an emergency, who sent her.
 * `telefon_kontaktowy`, `kontakt` and `contact_phone` are hers. A name nobody can guess stays hers as well.
 */
const OTHER_PERSON = new RegExp(
  `(?:^|_)(?:${[
    'opiekun\\w*|guardian|carer|caregiver|rodzic\\w*|parents?|matk\\w*|matczyn\\w*|mama|mamy|mother|mom|mum|ojciec|ojca|tata|taty|father|dad',
    'malzon\\w*|maz|meza|zona|zony|spouse|husband|wife|partner\\w*|dziec\\w*|syn|syna|corka|corki|child|children|son|daughter|brat|brata|siostra|siostry|sibling|brother|sister',
    'awaryjn\\w*|emergency|ice|naglym|naglego|naglych|wypadk\\w*|next_of_kin|kin|krewn\\w*|blisk(?:i|a|iej|iego)|relative|sasiad\\w*|neighbou?r',
    'polecajac\\w*|polecil\\w*|polecenia|refer(?:rer|red|ral|ee|ence|ences)|zapraszajac\\w*|zaprosil\\w*|invite[dr]|inviter',
    'osob[ay]_kontaktow\\w*|osob[ay]_do_kontaktu|osoba_upowazniona|upowaznion\\w*|contact_person|pelnomocnik\\w*|przedstawiciel\\w*|reprezentant\\w*|representative|proxy|attorney',
    'przelozon\\w*|kierownik\\w*|szef\\w*|manager|supervisor|boss|handlow\\w*|sprzedawc\\w*|doradc\\w*|advisor|adviser|agent\\w*|salesperson|lekarz\\w*|doctor|physician|trener\\w*|coach|nauczyciel\\w*|wychowawc\\w*|teacher',
    'platnik\\w*|payer|nadawc\\w*|sender|odbiorc\\w*|recipient|receiver|beneficjent\\w*|beneficiary|swiad(?:ek|ka)|witness|zastepc\\w*',
  ].join('|')})(?:_|$)`,
);
export const namesOtherPerson = (column: string): boolean =>
  OTHER_PERSON.test(normalizeName(column));

/**
 * Is a row of this table the person herself: one row for each person, by the key that says whose it is
 * (`profile.klient_id` with a unique index)? A row that only belongs to her says nothing about her: the phones
 * in her address book are those of other people. Once they counted as hers, and the answer "hers" about a
 * table with such a phone deleted the rows of somebody else.
 */
export const isPersonRow = (catalog: Catalog, table: string, owner: readonly string[]): boolean => {
  const info = catalog.tables.get(table);
  return [info?.primaryKey ?? [], ...(info?.unique ?? [])].some(
    (key) => key.length > 0 && key.every((c) => owner.includes(c)),
  );
};

/**
 * The e-mail of one order, the second phone of a delivery: in rows that a key gives to her, every text that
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
  const out: Written[] = [];
  const sql = sqlOf(catalog);
  const tables = [...own].sort(([a], [b]) =>
    a === person ? -1 : b === person ? 1 : a < b ? -1 : 1,
  );
  for (const [table, rows] of tables) {
    const [owner] = personKeys(catalog, person, table).filter((fk) => isOwner(catalog, config, fk));
    if (rows.size === 0 || (table !== person && owner === undefined)) continue;
    for (const column of textsOf(catalog, table)) {
      const params: unknown[] = [];
      const text = sql.trim(sql.asText(q(column)));
      const r = await client.query<{ v: string; m: string; p: string }>(
        `SELECT DISTINCT ${text} AS v, ${same('mail', q(column), sql)} AS m, ${same('phone', q(column), sql)} AS p FROM ${qt(catalog.schema, table)} WHERE ${ids.among(table, rows, params)} AND ${sql.chars(text)} BETWEEN 6 AND 254 ORDER BY 1`,
        params,
      );
      const values = new Map<string, { kind: 'mail' | 'phone'; value: string }>();
      for (const { v, m, p } of r.rows) {
        const kind = formOf(v);
        if (kind !== undefined) values.set(kind === 'mail' ? m : p, { kind, value: v });
      }
      const by = table === person ? [] : (owner?.columns ?? []);
      const her =
        config.tables[table]?.personContact.includes(column) === true ||
        (!namesOtherPerson(column) && (table === person || isPersonRow(catalog, table, by)));
      if (values.size > 0) out.push({ table, her, rows, column, by, values });
    }
  }
  return out;
}

/**
 * Those of them that point at her, and apart those that may be somebody else's (`HerValues.maybe`). What
 * somebody else has in the table of people is not hers, and what stands in rows of two other people is the
 * address of the shop, of a parcel locker, of a company.
 */
async function hersAmong(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  written: readonly Written[],
  /** Does somebody else in the table of people have it? */
  taken: (kind: Kind, value: string) => boolean,
  letters: Letters,
): Promise<{
  patterns: Patterns;
  maybe: Patterns;
  shop: Set<string>;
  left: HerValues['left'];
  shared: HerValues['shared'];
}> {
  const { table: person } = config.subject;
  const known = new Set<string>();
  /** Her own address and phone come first and do not count. */
  let counted = 0;
  const patterns: Patterns = new Map();
  const maybe: Patterns = new Map();
  const left: HerValues['left'] = [];
  const shared: HerValues['shared'] = [];
  const shops = new Set<string>();
  // What is certainly hers first: the same value in her address book is hers then, too.
  const groups = [true, false].flatMap((her) =>
    [...new Set(written.filter((w) => w.her === her).map((w) => w.table))].map((table) => ({
      her,
      table,
    })),
  );
  for (const { her, table } of groups) {
    const here = written
      .filter((w) => w.table === table && w.her === her)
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
            sqlOf(catalog),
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
          shops.add(
            kind === 'mail' ? value.trim().toLowerCase() : digitsIn(withoutDesk(value)).slice(-9),
          );
          continue;
        }
        const pattern = patternOf(kind, value, letters);
        const plain = kind === 'phone' ? patternOf(kind, value, letters, true) : undefined;
        if (pattern === undefined) continue;
        if (table !== person && counted >= MOST) {
          more++;
          continue;
        }
        if (table !== person) counted++;
        known.add(n);
        (her ? patterns : maybe).set(pattern, {
          like: likeOf(kind, value),
          weight: weightOf(kind, value),
          bare: bareOf(kind, value),
          core: coreOf(kind, value),
          ...(plain !== undefined && plain !== pattern ? { inPhones: plain } : {}),
        });
      }
      if (more > 0) left.push({ table, column, more });
      if (many > 0) shared.push({ table, column, values: many });
    }
  }
  return { patterns, maybe, shop: shops, left, shared };
}

/**
 * What her own row still says about how to reach her. `cleared`: an earlier run wrote its stand-ins there, or no
 * name, address and phone is left at all, so no search can find anything of hers elsewhere.
 */
export async function contactsOf(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
): Promise<{ cleared: boolean; lacks: ('email' | 'phone')[] }> {
  const { table, key } = config.subject;
  const rules = new Map((pii.get(table) ?? []).map((p) => [p.column, p.rule]));
  type Said = { name: string; kind: 'email' | 'phone' | 'name' };
  const columns = (catalog.tables.get(table)?.columns ?? []).flatMap(({ name }): Said[] => {
    const n = normalizeName(name);
    const rule = rules.get(name) ?? '';
    if (namesOtherPerson(name) || name === key) return [];
    if (MAIL.test(n) || rule === 'email') return [{ name, kind: 'email' }];
    if (PHONE.test(n) || rule === 'phone') return [{ name, kind: 'phone' }];
    return /(?:^|-)person-name$/.test(rule) ? [{ name, kind: 'name' }] : [];
  });
  if (columns.length === 0) return { cleared: false, lacks: [] };
  const r = await client.query<Record<string, string | null>>(
    `SELECT ${columns.map((c, i) => `${sqlOf(catalog).text(q(c.name))} AS c${i}`).join(', ')} FROM ${qt(catalog.schema, table)} WHERE ${q(key)} = $1`,
    [subject],
  );
  const standIn = (v: string): boolean => /^anon_[0-9a-f]{8,}/.test(v);
  const said = columns.map((c, i) => ({ ...c, v: r.rows[0]?.[`c${i}`]?.trim() ?? '' }));
  const left = said.filter((x) => x.v !== '' && !standIn(x.v));
  return {
    cleared: left.length === 0 || said.some((x) => standIn(x.v)),
    lacks: (['email', 'phone'] as const).filter(
      (kind) => said.some((x) => x.kind === kind) && !left.some((x) => x.kind === kind),
    ),
  };
}

/**
 * What points at her alone: values of her own row, and of rows that are her. Her own row is found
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
    ({ name: column }): Compared[] => {
      const n = normalizeName(column);
      const rule = rules.get(column) ?? '';
      if (MAIL.test(n) || rule === 'email') return [{ column, kind: 'mail' }];
      if (PHONE.test(n) || rule === 'phone') return [{ column, kind: 'phone' }];
      return NUMBER_RULE.test(rule) ? [{ column, kind: 'number' }] : [];
    },
  );
  // A number that the table of people allows only once (`nr_klienta int UNIQUE`) is a number of hers: the
  // same columns as her keys (`herKeyColumns`), so that no second list says what a number of hers is.
  const info = catalog.tables.get(table);
  for (const { name: column } of herKeyColumns(catalog, config))
    if (
      info?.unique?.some((u) => u.length === 1 && u[0] === column) === true &&
      !info.primaryKey.includes(column) &&
      !look.some((l) => l.column === column)
    )
      look.push({ column, kind: 'number' });
  const row: (Compared & { v: string; s: string })[] = [];
  for (const { column, kind } of look) {
    const r = await connection.query<{ v: string | null; s: string | null }>(
      `SELECT DISTINCT ${sqlOf(catalog).text(q(column))} AS v, ${same(kind, q(column), sqlOf(catalog))} AS s FROM ${at} WHERE ${q(key)} = $1`,
      [subject],
    );
    for (const { v, s } of r.rows)
      if (v !== null && s !== null && s !== '') row.push({ column, kind, v, s });
  }
  const keys = await herKeys(connection, catalog, config, subject);
  // MySQL and MariaDB: the session of the program writes and reads utf8mb4.
  const letters = sqlOf(catalog).other
    ? UNICODE
    : lettersOf(
        (await connection.query<{ server_encoding: string }>('SHOW server_encoding')).rows[0]
          ?.server_encoding ?? 'UTF8',
      );
  const all: Patterns = new Map();
  const add = (kind: Kind | 'text', v: string, to = all): void => {
    const pattern = patternOf(kind, v, letters);
    if (pattern === undefined) return;
    const plain = kind === 'phone' ? patternOf(kind, v, letters, true) : undefined;
    to.set(pattern, {
      like: likeOf(kind, v),
      weight: weightOf(kind, v),
      bare: bareOf(kind, v),
      core: coreOf(kind, v),
      ...(plain !== undefined && plain !== pattern ? { inPhones: plain } : {}),
    });
  };
  const hers = hersOf;
  const client = limited(connection, sqlOf(catalog), end, config.connection.statementTimeoutMs);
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
      sqlOf(catalog),
      at,
      [...columns.values()],
      [...values, ...row.map(({ kind, s }) => ({ kind, is: s }))],
      (params) => {
        params.push(subject);
        return sqlOf(catalog).differs(q(key), `$${params.length}`);
      },
    );
    const patterns: Patterns = new Map();
    const shared = (x: Compared & { s: string }): boolean => others.has(named(x, x.s));
    /** Of her row, and by its name of somebody else: the phone of her mother. */
    const ofOther = ({ column }: Compared): boolean =>
      namesOtherPerson(column) && config.tables[table]?.personContact.includes(column) !== true;
    const certain = row.filter((x) => !ofOther(x));
    for (const x of certain) if (!shared(x)) add(x.kind, x.v, patterns);
    for (const k of keys)
      if (k.shared === undefined && k.weak !== true) add('text', k.value, patterns);
    const more = await hersAmong(
      client,
      catalog,
      config,
      mine.ids,
      written,
      (kind, n) => texts.some((c) => c.kind === kind && others.has(named(c, n))),
      letters,
    );
    for (const [pattern, like] of more.patterns) patterns.set(pattern, like);
    const maybe = more.maybe;
    for (const x of row) if (ofOther(x) && !shared(x)) add(x.kind, x.v, maybe);
    // The same value in a column of her own is hers.
    for (const pattern of patterns.keys()) maybe.delete(pattern);
    const checked = new Map(
      look.map((l) => [
        named(l, ''),
        row.filter((x) => x.column === l.column).map((x) => ({ is: x.s, shared: shared(x) })),
      ]),
    );
    // Not looked for, because it points at nobody alone: said, so that nobody reads that it was.
    // A number of hers under a unique key of several columns is found with the rest of that key
    // (`holdsKey`), and where the rest is missing its rows are named: that is not said a second time here.
    const byKey = new Set(keys.filter((k) => (k.shared?.length ?? 0) > 0).map((k) => k.column));
    const theirs = look.flatMap((l) => {
      if (byKey.has(l.column)) return [];
      const n = certain.filter(
        (x) => x.column === l.column && shared(x) && patternOf(x.kind, x.v) !== undefined,
      ).length;
      return n > 0 ? [{ table, column: l.column, values: n, own: true as const }] : [];
    });
    // Looked for all the same: where the value stands in rows of neither of them, nobody can say whose it is.
    const both = certain.filter((x) => shared(x) && !byKey.has(x.column));
    const twice: Patterns = new Map();
    for (const x of both) add(x.kind, x.v, twice);
    const common = hers(twice);
    // A short phone counts in free text only where it is written as one: said once, so that nobody thinks
    // that seven digits in a row were looked for as hers.
    const grouped = look.flatMap((l) => {
      const short = certain.some(
        (x) =>
          x.column === l.column &&
          x.kind === 'phone' &&
          !shared(x) &&
          [7, 8].includes(digitsIn(deskOf(x.v).phone).length),
      );
      return short ? [{ table, column: l.column, values: 1, grouped: true as const }] : [];
    });
    const phones = [
      ...new Set(
        certain.flatMap((x) => (x.kind === 'phone' && !shared(x) ? phoneNumbersOf(x.v) : [])),
      ),
    ];
    // Her numbers too short for a pattern: compared in columns that name a person. Only from a column
    // that numbers people (`herKeyColumns`): a rule for personal data that reads `tax_class_id` as a tax
    // number does not make her tax class 2 a number of hers, or customer 2 would be asked about as she.
    const numbering = new Set(
      keys.filter((k) => k.own !== true && k.weak !== true).map((k) => k.column),
    );
    const numbers = [
      ...new Set(
        row.flatMap((x) =>
          x.kind === 'number' &&
          numbering.has(x.column) &&
          !shared(x) &&
          /^\d{1,6}$/.test(x.v.trim())
            ? [x.v.trim()]
            : [],
        ),
      ),
    ];
    return {
      pattern: hers(patterns),
      maybe: hers(maybe),
      common: common && {
        hers: common,
        at: both.map((x) => ({ column: x.column, kind: x.kind, is: x.s })),
      },
      watched: hers(new Map([...patterns, ...maybe])),
      left: more.left,
      shop: more.shop,
      shared: [...theirs, ...grouped, ...more.shared],
      checked,
      phones,
      numbers,
      late: false,
    };
  });
  if (alone !== undefined) return alone;
  for (const { kind, v } of row) add(kind, v);
  for (const k of keys) add('text', k.value);
  return {
    pattern: hers(all),
    maybe: undefined,
    common: undefined,
    watched: hers(all),
    left: [],
    shop: new Set(),
    shared: [],
    checked: new Map(),
    phones: [],
    numbers: [],
    late: true,
  };
}
