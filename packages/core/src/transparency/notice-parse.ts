/**
 * Reads a privacy notice kept as a file in the repository (Markdown, HTML or plain text) and cuts it
 * into statements: one list item or one paragraph each, under the heading it stands in.
 *
 * Nothing here decides what a statement means for the data map. The reader only
 *  - notes which part of the notice the statement is in (purposes, recipients, retention, legal
 *    basis), from the words of the HEADING, never from a field name;
 *  - lifts the periods and the recipient names that are written in the statement;
 *  - collects the field references the AUTHOR wrote: a backticked `users.email` or a comment
 *    `<!-- stonekeep: users.email -->`.
 * Every link between a statement and a field is a proposal that a person has to confirm.
 *
 * The HTML reader is a plain tag stripper for a static page, not a browser: it does not run scripts
 * and does not follow links.
 */
import { createHash } from 'node:crypto';
import { StonekeepError } from '../errors.js';

export const ASPECTS = ['purpose', 'recipients', 'retention', 'legalBasis', 'other'] as const;
export type Aspect = (typeof ASPECTS)[number];

export const NOTICE_FORMATS = ['md', 'html', 'txt'] as const;
export type NoticeFormat = (typeof NOTICE_FORMATS)[number];

export interface NoticeStatement {
  /** Stable while the text and the heading stay the same, also across versions. */
  id: string;
  /** Headings above the statement, e.g. `Odbiorcy danych`. */
  section: string;
  kind: Aspect;
  text: string;
  /** What the author wrote as a field or entity reference. Not yet checked against the map. */
  refs: string[];
  /** Periods as written, normalized to months (`60m`) or days (`30d`). Only in `retention`. */
  periods: string[];
  /** Recipient names as written. Only in `recipients`. */
  recipients: string[];
  /** The statement says that there are no recipients. */
  noRecipients?: boolean | undefined;
}

/** Lower case, no diacritics: the form used to compare words. */
export function fold(text: string): string {
  return text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
}

const MAX_BYTES = 2 * 1024 * 1024;

export function detectFormat(file: string): NoticeFormat | undefined {
  const name = file.toLowerCase();
  if (/\.(md|markdown)$/.test(name)) return 'md';
  if (/\.html?$/.test(name)) return 'html';
  if (/\.txt$/.test(name)) return 'txt';
  return undefined;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** `<!-- stonekeep: a.b, c -->` becomes `{{refs:a.b,c}}`; any other comment disappears. */
function keepReferenceComments(text: string): string {
  return text.replace(/<!--([\s\S]*?)-->/g, (_whole, body: string) => {
    const m = /^\s*(?:stonekeep|pola)\s*:\s*([\s\S]*?)\s*$/i.exec(body);
    return m?.[1] !== undefined ? ` {{refs:${m[1].replace(/\s+/g, '')}}} ` : ' ';
  });
}

function htmlToMarkdown(html: string): string {
  const noScript = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head\s*>/gi, ' ');
  const marked = keepReferenceComments(noScript)
    .replace(
      /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi,
      (_w, n: string, body: string) => `\n\n${'#'.repeat(Number(n))} ${body}\n\n`,
    )
    .replace(
      /<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi,
      (_w, body: string) => `\`${body.replace(/<[^>]*>/g, '')}\``,
    )
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(li|ul|ol)\s*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|table|tr|blockquote)\b[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(marked);
}

const SHORT_HEADING = 80;

/** Plain text has no marks, so a heading is a short numbered, upper-case or colon-ended line. */
function textToMarkdown(text: string): string {
  const blocks = text.split(/\n[ \t]*\n/);
  const out: string[] = [];
  blocks.forEach((raw, i) => {
    const block = raw.replace(/^\n+|\s+$/g, '');
    if (block === '') return;
    const one = !block.includes('\n') && block.length <= SHORT_HEADING;
    const letters = block.replace(/[^\p{L}]/gu, '');
    const upper = letters.length >= 4 && letters === letters.toUpperCase();
    const numbered = /^\d+(?:\.\d+)*[.)]?\s+\S/.test(block) && !/[.;,!?]$/.test(block);
    const colon = /:$/.test(block) && i < blocks.length - 1;
    if (one && !/^[-*•]/.test(block) && (upper || numbered || colon)) {
      out.push(`## ${block.replace(/:$/, '').replace(/^\d+(?:\.\d+)*[.)]?\s+/, '')}`);
    } else {
      out.push(block.replace(/^([ \t]*)•/gm, '$1-'));
    }
  });
  return out.join('\n\n');
}

/** What kind of statements a heading announces. */
export function headingKinds(heading: string): Aspect | 'purpose+basis' {
  const h = fold(heading);
  if (/odbiorc|komu\b|przekazuj/.test(h)) return 'recipients';
  if (/okres|przechowy|jak dlugo|retencj/.test(h)) return 'retention';
  const purpose = /\bcel\b|\bcele\b|\bcelach\b|\bcelu\b/.test(h);
  const basis = /podstaw/.test(h);
  if (purpose && basis) return 'purpose+basis';
  if (basis) return 'legalBasis';
  if (purpose) return 'purpose';
  return 'other';
}

const BASIS_WORDS = /podstaw|art\.?\s*6|zgod|prawnie uzasadnion|obowiazek prawny|wykonanie umowy/;

function refineKind(kind: Aspect | 'purpose+basis', text: string): Aspect {
  if (kind !== 'purpose+basis') return kind;
  return BASIS_WORDS.test(fold(text)) ? 'legalBasis' : 'purpose';
}

const UNITS: ReadonlyArray<[RegExp, 'm' | 'd', number]> = [
  [/^(lat|lata|rok|roku)$/, 'm', 12],
  [/^(miesiac|miesiace|miesiecy|miesiaca)$/, 'm', 1],
  [/^(dni|dzien|dnia)$/, 'd', 1],
];

/** `5 lat` -> `60m`, `30 dni` -> `30d`. Only a number directly before the unit counts. */
export function extractPeriods(text: string): string[] {
  const found = new Set<string>();
  for (const m of fold(text).matchAll(
    /(\d{1,3})\s*(lat|lata|rok|roku|miesiac\w*|miesiecy|dni|dzien|dnia)\b/g,
  )) {
    const [, n, word] = m;
    if (n === undefined || word === undefined) continue;
    const unit = UNITS.find(([re]) => re.test(word));
    if (unit === undefined) continue;
    found.add(`${Number(n) * unit[2]}${unit[1]}`);
  }
  return [...found].sort();
}

/** `60m` -> `5 lat`, `36m` -> `3 lata`, `18m` -> `18 miesięcy`, `30d` -> `30 dni`. */
export function periodPl(norm: string): string {
  const m = /^(\d+)([md])$/.exec(norm);
  if (m?.[1] === undefined) return norm;
  const n = Number(m[1]);
  const plural = (one: string, few: string, many: string): string =>
    n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
  if (m[2] === 'd') return `${n} ${plural('dzień', 'dni', 'dni')}`;
  if (n % 12 === 0) {
    const y = n / 12;
    return `${y} ${y === 1 ? 'rok' : y % 10 >= 2 && y % 10 <= 4 && (y % 100 < 12 || y % 100 > 14) ? 'lata' : 'lat'}`;
  }
  return `${n} ${plural('miesiąc', 'miesiące', 'miesięcy')}`;
}

const NO_RECIPIENTS =
  /nie przekazujemy|brak odbiorcow|nie ma odbiorcow|nie udostepniamy|nie ujawniamy|nie trafiaja|nie sa przekazywane|nie sa udostepniane/;

/** Names after the colon (or the whole item) split at `,` `;` and `oraz`. Sentences are skipped. */
export function extractRecipients(text: string, isItem: boolean): string[] {
  const body = text.includes(':') ? text.slice(text.indexOf(':') + 1) : text;
  const parts = body
    .split(isItem ? /;|\s+oraz\s+/ : /,|;|\s+oraz\s+/)
    .map((p) =>
      p
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+[–—-]\s+.*$/, '')
        .replace(/[.:]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((p) => p !== '' && p.length <= 60 && p.split(' ').length <= 6);
  return [...new Set(parts)];
}

/** The same recipient in two spellings: one name holds the other (`PayU` and `PayU S.A.`). */
export function sameRecipient(a: string, b: string): boolean {
  const x = fold(a)
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
  const y = fold(b)
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
  return x !== '' && y !== '' && (x === y || x.includes(y) || y.includes(x));
}

const REF = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)?$/;

function collectRefs(text: string): { text: string; refs: string[] } {
  const refs: string[] = [];
  let clean = text.replace(/\{\{refs:([^}]*)\}\}/g, (_w, list: string) => {
    for (const r of list.split(',')) if (r !== '' && REF.test(r)) refs.push(r);
    return ' ';
  });
  for (const m of clean.matchAll(/`([^`\n]+)`/g)) {
    const code = m[1]?.trim();
    if (code !== undefined && REF.test(code)) refs.push(code);
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  return { text: clean, refs: [...new Set(refs)] };
}

const statementId = (section: string, text: string): string =>
  `s-${createHash('sha1')
    .update(
      `${fold(section)}\n${fold(text)
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()}`,
    )
    .digest('hex')
    .slice(0, 8)}`;

interface Block {
  heading?: { level: number; text: string };
  text?: string;
  item: boolean;
}

function markdownBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let last: { text: string; item: boolean } | undefined;
  const flush = (): void => {
    if (paragraph.length > 0) blocks.push({ text: paragraph.join(' '), item: false });
    paragraph = [];
    last = undefined;
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (line.trim() === '') {
      flush();
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading?.[1] !== undefined && heading[2] !== undefined) {
      flush();
      blocks.push({ heading: { level: heading[1].length, text: heading[2] }, item: false });
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item?.[1] !== undefined) {
      flush();
      const block: Block = { text: item[1], item: true };
      blocks.push(block);
      last = { text: item[1], item: true };
      continue;
    }
    if (last?.item && /^\s+/.test(raw)) {
      const prev = blocks[blocks.length - 1];
      if (prev?.text !== undefined) prev.text += ` ${line.trim()}`;
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

export function parseNotice(source: string, format: NoticeFormat): NoticeStatement[] {
  const text = source.replace(/^\uFEFF/, '');
  if (text.trim() === '') throw new StonekeepError('CONFIG', 'Plik z informacją jest pusty.');
  if (text.includes('\u0000')) {
    throw new StonekeepError('CONFIG', 'Plik z informacją wygląda na binarny, a nie tekstowy.');
  }
  if (Buffer.byteLength(text) > MAX_BYTES) {
    throw new StonekeepError('CONFIG', 'Plik z informacją jest większy niż 2 MB.');
  }
  const markdown =
    format === 'html'
      ? htmlToMarkdown(text)
      : format === 'txt'
        ? keepReferenceComments(textToMarkdown(text))
        : keepReferenceComments(text);
  const statements: NoticeStatement[] = [];
  const stack: Array<{ level: number; text: string; kind: Aspect | 'purpose+basis' }> = [];
  let pending: string[] = [];
  const seen = new Map<string, number>();
  for (const block of markdownBlocks(markdown)) {
    if (block.heading !== undefined) {
      while ((stack[stack.length - 1]?.level ?? 0) >= block.heading.level) stack.pop();
      const clean = collectRefs(block.heading.text).text;
      stack.push({ level: block.heading.level, text: clean, kind: headingKinds(clean) });
      continue;
    }
    if (block.text === undefined) continue;
    const { text: clean, refs } = collectRefs(block.text);
    if (clean === '') {
      pending = [...pending, ...refs]; // a comment standing alone belongs to the next statement
      continue;
    }
    const section = stack.map((h) => h.text).join(' / ') || '(bez nagłówka)';
    const inherited = [...stack].reverse().find((h) => h.kind !== 'other')?.kind ?? 'other';
    const kind = refineKind(inherited, clean);
    const n = (seen.get(statementId(section, clean)) ?? 0) + 1;
    seen.set(statementId(section, clean), n);
    const base = statementId(section, clean);
    const statement: NoticeStatement = {
      id: n === 1 ? base : `${base}-${n}`,
      section,
      kind,
      text: clean,
      refs: [...new Set([...pending, ...refs])],
      periods: kind === 'retention' ? extractPeriods(clean) : [],
      recipients: [],
    };
    pending = [];
    if (kind === 'recipients') {
      if (NO_RECIPIENTS.test(fold(clean))) statement.noRecipients = true;
      else statement.recipients = extractRecipients(clean, block.item);
    }
    statements.push(statement);
  }
  if (statements.length === 0) {
    throw new StonekeepError('CONFIG', 'W pliku z informacją nie znaleziono żadnego zdania.');
  }
  return statements;
}
