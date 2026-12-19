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

/** From here on the questions about one table share a row and one decision. */
const GROUPED = 3;

/** The first questions, those of a table together when there are many of them. */
function byTable(toCheck: readonly FieldToCheck[]): FieldToCheck[][] {
  const tables = new Map<string, FieldToCheck[]>();
  for (const f of toCheck) tables.set(tableOf(f), [...(tables.get(tableOf(f)) ?? []), f]);
  let left = SHOWN;
  return [...tables.values()].flatMap((all) => {
    const shown = all.slice(0, left);
    left -= shown.length;
    return shown.length >= GROUPED ? [shown] : shown.map((f) => [f]);
  });
}

/** `auth.users` of `auth.users.email`. */
const tableOf = (f: FieldToCheck): string =>
  f.id.endsWith(`.${f.field}`) ? f.id.slice(0, -f.field.length - 1) : f.entity;

function questions(fields: readonly FieldToCheck[], lang: Lang): string {
  const t = TEXT[lang];
  const [first] = fields;
  if (!first) return '';
  const hint = (f: FieldToCheck): string =>
    f.category !== undefined ? t.maybe(t.category(f.category)) : '';
  if (fields.length === 1)
    return `  ${printable(first.id)}  ${at(first.location)}  ${t.why[first.why]}${hint(first)}\n`;
  const name = printable(tableOf(first));
  const row = (why: FieldToCheck['why']): string => {
    const some = fields.filter((f) => f.why === why);
    const names = some.map((f) => printable(f.field) + hint(f)).join(', ');
    return some.length > 0 ? `    ${names}: ${t.why[why]}\n` : '';
  };
  return (
    `  ${name}  ${at(first.location)}  ${t.questions(fields.length)}\n` +
    (['unclear', 'free_text', 'unrecognised'] as const).map(row).join('') +
    `    ${t.oneDecision} "${name}.{${fields.map((f) => printable(f.field)).join(',')}}": { "ignore": true }\n`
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
      byTable(toCheck)
        .map((fields) => questions(fields, lang))
        .join('') +
      (toCheck.length > SHOWN ? `${t.more(toCheck.length - SHOWN)}\n` : '') +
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
