/**
 * Plain words for the result of `scan` and `check`. Four different things must never look alike:
 * found by name (probable), confirmed by a person, not decidable by name (look yourself), and not
 * read at all. "Nothing found" is said only about what was read.
 */
import {
  type ResolvedConfig,
  printable,
  type DataMapField,
  type FieldToCheck,
  type Reason,
  type PassedOver,
  type ScanResult,
  type TableToAssess,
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

/** What the built-in rules call the kinds of personal data. */
export const CATEGORIES = [
  ...['contact', 'credential', 'demographic', 'financial', 'government_id', 'health'],
  ...['identity', 'location', 'online_identifier', 'other', 'special_category'],
];

/** Categories that a person typed and that no rule knows, so nothing in the program follows from them. */
export function unknownCategories(
  config: Pick<ResolvedConfig, 'overrides' | 'ruleSet'>,
): { id: string; category: string }[] {
  const known = new Set([...CATEGORIES, ...config.ruleSet.rules.map((r) => r.category)]);
  return Object.entries(config.overrides).flatMap(([id, { category }]) =>
    category === undefined || known.has(category) ? [] : [{ id, category }],
  );
}

export function unknownCategoryLines(
  config: Pick<ResolvedConfig, 'overrides' | 'ruleSet'>,
  lang: Lang,
): string {
  const list = unknownCategories(config);
  if (list.length === 0) return '';
  const rows = list.map(({ id, category }) =>
    lang === 'pl'
      ? `  ${printable(id)} ma kategorię „${printable(category)}”, której Stonekeep nie zna\n`
      : `  ${printable(id)} has the category "${printable(category)}", which Stonekeep does not know\n`,
  );
  return lang === 'pl'
    ? `Nieznane kategorie w „overrides” (${list.length}). Te pola nie liczą się jako potwierdzone:\n${rows.join('')}Znane: ${CATEGORIES.join(', ')}.\n`
    : `Unknown categories in "overrides" (${list.length}). These fields do not count as confirmed:\n${rows.join('')}Known: ${CATEGORIES.join(', ')}.\n`;
}

/** How many of the findings are only probable and how many a person has confirmed. */
export function stateLines(
  fields: readonly DataMapField[],
  lang: Lang,
  unknown: readonly { category: string }[] = [],
): string {
  const decided = fields.filter(isConfirmed);
  const confirmed = decided.filter((f) => !unknown.some((u) => u.category === f.category)).length;
  const probable = fields.length - decided.length;
  const t = TEXT[lang];
  return (
    (probable > 0 ? `${t.probable(probable)}\n` : '') +
    (confirmed > 0 ? `${t.confirmed(confirmed)}\n` : '')
  );
}

/** From here on the questions about one table share a row. */
const GROUPED = 3;
/** More tables than this are only counted. */
const TABLES = 12;

const decision = (table: string, columns: readonly string[], what: string): string =>
  columns.length === 1
    ? `"${printable(`${table}.${columns[0] ?? ''}`)}": { ${what} }`
    : `"${printable(table)}.{${columns.map(printable).join(',')}}": { ${what} }`;
const ignoring = (t: ScanTexts): string => `"ignore": true, "note": "${t.noteHere}"`;

/**
 * The lines to copy. A question with a reason (a tax number, a contact person, a free text) is offered as
 * personal data and never as something to ignore: a line that is pasted unread would hide it.
 */
function twoWays(table: string, all: readonly FieldToCheck[], t: ScanTexts): string {
  const unknown = all.filter((f) => f.why === 'unrecognised' && f.category === undefined);
  const byCategory = new Map<string, string[]>();
  for (const f of all)
    if (!unknown.includes(f) && f.why !== 'retyped') {
      const category = f.category ?? 'other';
      byCategory.set(category, [...(byCategory.get(category) ?? []), f.field]);
    }
  const personal = [...byCategory].map(
    ([category, columns]) =>
      `    ${t.asPersonal} ${decision(table, columns, `"category": "${category}"`)}\n`,
  );
  const harmless =
    unknown.length > 0
      ? `    ${t.oneDecision} ${decision(
          table,
          unknown.map((f) => f.field),
          ignoring(t),
        )}\n`
      : '';
  return personal.join('') + harmless;
}

/** `auth.users` of `auth.users.email`. */
const tableOf = (f: FieldToCheck): string =>
  f.id.endsWith(`.${f.field}`) ? f.id.slice(0, -f.field.length - 1) : f.entity;

/** A table is settled by one decision, so its questions stand together. */
function byTable(toCheck: readonly FieldToCheck[]): FieldToCheck[][] {
  const tables = new Map<string, FieldToCheck[]>();
  for (const f of toCheck) tables.set(tableOf(f), [...(tables.get(tableOf(f)) ?? []), f]);
  return [...tables.values()];
}

/** How many tables wait for a person: that is the work, not the number of columns. */
export const decisionsLeft = (
  toCheck: readonly FieldToCheck[],
  notAssessed: readonly TableToAssess[],
): number => byTable(toCheck).length + notAssessed.length;

function questions(all: readonly FieldToCheck[], lang: Lang, whole: boolean): string {
  const t = TEXT[lang];
  const hint = (f: FieldToCheck): string =>
    f.category !== undefined ? t.maybe(t.category(f.category)) : '';
  const [first] = all;
  if (!first) return '';
  // one or two questions keep a row each, and the table still gets its entry to paste
  if (all.length < GROUPED)
    return (
      all
        .map((f) => `  ${printable(f.id)}  ${at(f.location)}  ${t.why[f.why]}${hint(f)}\n`)
        .join('') + twoWays(tableOf(first), all, t)
    );
  // what is more likely personal comes first, and is not cut off
  const order = ['retyped', 'unclear', 'free_text', 'unrecognised'] as const;
  const sorted = order.flatMap((why) => all.filter((f) => f.why === why));
  // the line to copy names only what stands above it: nobody settles a column that was not shown
  const shown = whole ? sorted : sorted.slice(0, SHOWN);
  const row = (why: FieldToCheck['why']): string => {
    const some = shown.filter((f) => f.why === why);
    const names = some.map((f) => printable(f.field) + hint(f)).join(', ');
    return some.length > 0 ? `    ${names}: ${t.why[why]}\n` : '';
  };
  return (
    `  ${printable(tableOf(first))}  ${at(first.location)}  ${t.questions(all.length)}\n` +
    order.map(row).join('') +
    (all.length > shown.length ? `  ${t.more(all.length - shown.length)}\n` : '') +
    twoWays(tableOf(first), shown, t)
  );
}

/** What was passed over without a question: the reader sees it and can object. */
function passedLines(passedOver: readonly PassedOver[], lang: Lang): string {
  const t = TEXT[lang];
  const tables = (as: PassedOver['as']): string =>
    passedOver
      .filter((p) => p.as === as)
      .map((p) => printable(p.table))
      .join(', ');
  const order = [
    ...new Set(passedOver.filter((p) => p.as === 'order').flatMap((p) => p.columns)),
  ].map(printable);
  const record = passedOver
    .filter((p) => p.as === 'record')
    .map((p) => `${printable(p.table)} (${p.columns.map(printable).join(', ')})`)
    .join('; ');
  const rest = order.length > SHOWN ? `, ${t.more(order.length - SHOWN).trim()}` : '';
  const lines = [
    tables('things') && t.passedThings(tables('things')),
    tables('keys') && t.passedKeys(tables('keys')),
    record !== '' && t.passedRecord(record),
    order.length > 0 && t.passedOrder(order.slice(0, SHOWN).join(', ') + rest),
  ].filter(Boolean);
  return lines.length > 0 ? `\n${lines.join('\n')}\n` : '';
}

/** An answer that was pasted and never filled in: `"note": "powód: "`. */
const UNFILLED = /^\s*(?:pow[oó]d|reason)\s*:?\s*$/iu;

/**
 * Decisions "no personal data" that still carry the empty reason of the line that was copied. They hold,
 * because the person named the columns; who reads the settings later has to see why, and who said so.
 */
export function unreasonedLines(config: Pick<ResolvedConfig, 'overrides'>, lang: Lang): string {
  // only how many: what a person settled is not listed again among the questions
  const n = Object.values(config.overrides).filter(
    (o) => o.ignore === true && o.note !== undefined && UNFILLED.test(o.note),
  ).length;
  return n === 0 ? '' : `\n${TEXT[lang].noReason(n)}\n`;
}

/**
 * "Look yourself", "not assessed" and "not checked", each only when there is something to say. With `all`
 * no table and no column is left out, so that a person can settle the whole list from one run.
 */
export function openLines(
  {
    toCheck,
    notChecked,
    notAssessed,
    passedOver,
  }: Pick<ScanResult, 'toCheck' | 'notChecked' | 'notAssessed' | 'passedOver'>,
  lang: Lang,
  { all = false }: { all?: boolean } = {},
): string {
  const t = TEXT[lang];
  const most = all ? Infinity : TABLES;
  let out = '';
  if (toCheck.length > 0) {
    const tables = byTable(toCheck);
    out +=
      `\n${t.toCheck(toCheck.length, tables.length)}\n` +
      tables
        .slice(0, most)
        .map((fields) => questions(fields, lang, all))
        .join('') +
      (tables.length > most ? `${t.moreTables(tables.length - most)}\n` : '') +
      `${t.toCheckHow}\n${t.oneLineOneTable}\n`;
  }
  if (notAssessed.length > 0)
    out +=
      `\n${t.notAssessed(notAssessed.length)}\n` +
      notAssessed
        .slice(0, most)
        .map(
          ({ table, columns, location }) =>
            `  ${printable(table)}  ${at(location)}  ${decision(table, columns, ignoring(t))}\n`,
        )
        .join('') +
      (notAssessed.length > most ? `${t.moreTables(notAssessed.length - most)}\n` : '') +
      `${t.notAssessedHow}\n`;
  if (notChecked.length > 0)
    out +=
      `\n${t.notChecked(notChecked.length)}\n` +
      listed(notChecked, (n) => `  ${at(n)}  ${printable(t.what(n))}\n`, lang) +
      `${t.notCheckedHow}\n`;
  // once in a run, where the entries are: the code is what is typed, and nobody knows it by heart
  if (toCheck.length > 0 || notAssessed.length > 0)
    out += `${t.whereItGoes}\n${t.categoryCodes(CATEGORIES.map((code) => [code, t.category(code)]))}\n`;
  return out + passedLines(passedOver, lang);
}

/** The sentences themselves, for the lines that `scan` and `check` put together. */
export const textsOf = (lang: Lang): ScanTexts => TEXT[lang];
