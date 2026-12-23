/**
 * She is customer 2 and a currency has 2 decimals. An equal number is only a number when the name of its
 * column says what it counts, the table has nothing to do with people, and the number is small. Then it is
 * named in the result and asks nothing.
 *
 * Every other name stays a question. The other way round was tried first, with a list of words that could
 * be a person, and no such list is ever complete: `polecajacy`, `zamawial`, `patron`, `submitted`.
 */
import { normalizeName } from '../normalize.js';

/** Up to three digits. Four and more are in a table of settings because somebody put them there. */
export const isSmall = (value: string): boolean => /^\d{1,3}$/.test(value);

/** Beside the words that the search knows as a quantity already (`MEASURE` in `unnamed.ts`). */
const COUNTS = new Set(
  (
    'precision precyzja dokladnosc decimal decimals scale skala places digits cyfry cyfr pos ' +
    'minutes thickness grubosc diameter srednica volume objetosc zoom ratio multiplier mnoznik'
  ).split(' '),
);
/** Said beside such a word, and nothing by itself. */
const BESIDE = new Set('display default decimal unit per of after po przecinku'.split(' '));

/** Does the whole name say that the number counts or measures something? One unknown word is a no. */
export function countsThings(column: string): boolean {
  const words = normalizeName(column)
    .split('_')
    .filter((w) => w !== '');
  return words.some((w) => COUNTS.has(w)) && words.every((w) => COUNTS.has(w) || BESIDE.has(w));
}

/**
 * `recyclable`, `is_gift`: yes or no, written as 1 and 0. It counts only in a column that holds nothing
 * else. That alone is not enough: a shop that writes 0 for "nobody" has only 0 and 1 in `polecajacy` too.
 * Nor is the ending: `responsible` and `accountable` are people. So every such word is here by its name.
 */
const YES_NO = new Set(
  (
    'recyclable refundable returnable taxable downloadable shippable sellable saleable customizable ' +
    'editable searchable sortable printable available visible hidden required featured ' +
    'aktywna aktywne widoczny widoczna widoczne domyslny domyslna domyslne wymagany wymagana wymagane'
  ).split(' '),
);
export const isFlag = (column: string): boolean => {
  const name = normalizeName(column);
  return YES_NO.has(name) || /^(?:is|has|can|czy)_/.test(name);
};
