/**
 * Plain words for the result of `scan` and `check`. Four different things must never look alike:
 * found by name (probable), confirmed by a person, not decidable by name (look yourself), and not
 * read at all. "Nothing found" is said only about what was read.
 */
import {
  printable,
  type DataMapField,
  type FieldToCheck,
  type NotChecked,
  type Reason,
} from '@stonekeep/core/scan';
import { EN } from './scan-text-en.js';
import { PL, type ScanTexts } from './scan-text-pl.js';

export type Lang = 'pl' | 'en';
export const isLang = (value: string): value is Lang => value === 'pl' || value === 'en';

/** A list longer than this is cut on the screen; `--json` has all of it. */
const SHOWN = 15;

const TEXT: Record<Lang, ScanTexts> = { en: EN, pl: PL };

const at = (place: { file: string; line?: number }): string =>
  place.line === undefined ? printable(place.file) : `${printable(place.file)}:${place.line}`;

/** Why a field was reported, in one clause. */
export const because = (reason: Reason, lang: Lang): string =>
  printable(TEXT[lang].because(reason));

export const isConfirmed = (field: DataMapField): boolean => field.rule === 'override';

export const categoryName = (code: string, lang: Lang): string => TEXT[lang].category(code);

export function listed<T>(items: readonly T[], row: (item: T) => string, lang: Lang): string {
  const rest = items.length - SHOWN;
  return items.slice(0, SHOWN).map(row).join('') + (rest > 0 ? `${TEXT[lang].more(rest)}\n` : '');
}

/** How many of the findings are only probable and how many a person has confirmed. */
export function stateLines(fields: readonly DataMapField[], lang: Lang): string {
  const confirmed = fields.filter(isConfirmed).length;
  const t = TEXT[lang];
  return (
    (fields.length > confirmed ? `${t.probable(fields.length - confirmed)}\n` : '') +
    (confirmed > 0 ? `${t.confirmed(confirmed)}\n` : '')
  );
}

/** "Look yourself" and "not checked", each only when there is something to say. */
export function openLines(
  toCheck: readonly FieldToCheck[],
  notChecked: readonly NotChecked[],
  lang: Lang,
): string {
  const t = TEXT[lang];
  let out = '';
  if (toCheck.length > 0)
    out +=
      `\n${t.toCheck(toCheck.length)}\n` +
      listed(
        toCheck,
        (f) =>
          `  ${printable(f.id)}  ${at(f.location)}  ${t.why[f.why]}${
            f.category !== undefined ? t.maybe(t.category(f.category)) : ''
          }\n`,
        lang,
      ) +
      `${t.toCheckHow}\n`;
  if (notChecked.length > 0)
    out +=
      `\n${t.notChecked(notChecked.length)}\n` +
      listed(notChecked, (n) => `  ${at(n)}  ${printable(t.what(n))}\n`, lang) +
      `${t.notCheckedHow}\n`;
  return out;
}

/** The sentences themselves, for the lines that `scan` and `check` put together. */
export const textsOf = (lang: Lang): ScanTexts => TEXT[lang];
