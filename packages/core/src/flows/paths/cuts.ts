/**
 * What a written text or pattern does to a value that it cuts or covers. Only this word is kept of the
 * literal, never its text: an address cut to its domain names no person, and a number with every digit
 * covered says nothing, while a mask that leaves most of the value is no mask.
 */
import type { Taint, Val } from './values.js';
import { TEXT } from './values.js';

export type Says =
  /** The text `@`. */
  | 'at'
  /** A pattern for every digit of the text. */
  | 'digits'
  /** A pattern for everything that is no digit: the digits of the text stay, each of them. */
  | 'not_digits'
  /** A pattern for every character of the text. */
  | 'all'
  /** A pattern from the beginning of the text up to its `@`: without it only the domain is left. */
  | 'to_at'
  /** A pattern from the `@` on: what it finds is the domain. */
  | 'at_on'
  /** A pattern for much of the text: every place of it, or a piece without a fixed length. */
  | 'wide'
  /** A pattern for one place of a few characters. */
  | 'narrow';

const ONE_DIGIT = String.raw`(?:\\d|\[0-9\]|\[\\d\]|\[\[:digit:\]\])`;
const ANY = String.raw`(?:\.|\[\\s\\S\]|\[\\S\\s\]|\[\^\]|\\w|\[\\w\\W\])`;
const DIGITS = new RegExp(`^${ONE_DIGIT}\\+?$`);
const NOT_DIGITS = /^(?:\\D|\[\^0-9\]|\[\^\\d\]|\[\^\[:digit:\]\])\+?$/;
const ALL = new RegExp(`^${ANY}\\+?$`);
const WHOLE = new RegExp(String.raw`^\^?${ANY}[+*]\$?$`);
const TO_AT = /^\^?(?:\.[*+]\??|\[\^@\][*+])@$/;
const AT_ON = /^@(?:\(?(?:\.[*+]|\[\^@\][*+]|\[\^@\\s\][*+]|\\S[*+])\)?)\$?$/;
const UNBOUNDED = /(?<!\\)[+*]|\{\d+,\}|\{(?:[4-9]|\d{2,})\}/;

/** `isGlobal`: the pattern is used at every place it fits (`g` in JavaScript, always in `preg_replace`). */
export function patternSays(pattern: string, isGlobal: boolean): Says {
  if (TO_AT.test(pattern)) return 'to_at';
  if (AT_ON.test(pattern)) return 'at_on';
  if (WHOLE.test(pattern)) return 'all';
  if (isGlobal && ALL.test(pattern)) return 'all';
  if (isGlobal && DIGITS.test(pattern)) return 'digits';
  if (NOT_DIGITS.test(pattern)) return 'not_digits';
  return isGlobal || UNBOUNDED.test(pattern) ? 'wide' : 'narrow';
}

/** `/\d/g` as JavaScript writes it. */
export function regexSays(literal: string): Says {
  const end = literal.lastIndexOf('/');
  return patternSays(literal.slice(1, end), literal.slice(end + 1).includes('g'));
}

/** A text of PHP: `@`, or a pattern between its delimiters, which `preg_replace` uses at every place. */
export function phpTextSays(raw: string): Says | undefined {
  if (raw === '@') return 'at';
  const m = /^([/#~|!%@])(.+)\1[a-zA-Z]*$/s.exec(raw);
  return m?.[2] === undefined ? undefined : patternSays(m[2].replaceAll('\\\\', '\\'), true);
}

/** The address of a mailbox: the part before `@` names the person, the domain names a provider. */
export const isEmail = (t: Taint): boolean =>
  t.field.rule === 'email' || /e-?mail|poczt[ay]_?el/i.test(t.field.field);

/** A value that is its digits: with every digit covered nothing of it is left. */
export const isNumber = (t: Taint): boolean =>
  t.field.rule === 'phone' ||
  /pesel|(?:^|_)nip(?:_|$)|regon|iban|nrb|konto|konta|rachun|account|card|kart[ay]|telefon|phone|(?:^|_)tel(?:_|$)|mobile|kom[oó]rk|fax|faks|ssn/i.test(
    t.field.field,
  );

/** The value without the fields that the cut took away; a written text when none is left. */
export function without(v: Val, gone: (t: Taint) => boolean): Val {
  const t = (v.t ?? []).filter((x) => !gone(x));
  if (t.length === (v.t?.length ?? 0)) return v;
  return t.length > 0 ? { ...v, t } : TEXT;
}

/** `email.split('@')`: the piece before the `@` is the person, the piece behind it only the domain. */
export const PIECES = 'pieces';
export const piecesAt = (text: Val): Val => ({
  props: new Map([
    ['0', text],
    ['1', without(text, isEmail)],
  ]),
  says: PIECES,
});
