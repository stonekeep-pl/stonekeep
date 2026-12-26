/**
 * A person who types `"category": "dane kontaktowe"` knows what she means and not what the code is.
 * The settings are refused then, and the refusal has to say which codes there are and which one she meant.
 */
import { readFileSync } from 'node:fs';
import { printable, type StonekeepError } from '@stonekeep/core/scan';
import { CATEGORIES, textsOf } from './scan-text.js';

/** `Dane kontaktowe` -> `dane kontaktowe`, `Zdrówie` -> `zdrowie`. */
const plain = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('ł', 'l')
    .replaceAll('Ł', 'l')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function distance(a: string, b: string): number {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Words that many names of categories share, so that they point to none. */
const COMMON = new Set(['dane', 'rodo', 'inne', 'osobie', 'kategorie', 'numery', 'kody']);

/** The code that was most likely meant, by its own spelling or by its Polish name. Nothing when none is near. */
export function nearestCategory(typed: string): string | undefined {
  const wanted = plain(typed);
  if (wanted === '') return undefined;
  const name = textsOf('pl').category;
  let best = undefined as { code: string; far: number } | undefined;
  const closer = (code: string, far: number): void => {
    if (far <= Math.max(2, Math.floor(wanted.length / 3)) && (!best || far < best.far))
      best = { code, far };
  };
  const apart = (known: string): number =>
    known === wanted
      ? 0
      : known.startsWith(wanted) || wanted.startsWith(known)
        ? 1
        : distance(wanted, known);
  for (const code of CATEGORIES) {
    const whole = plain(name(code));
    closer(code, apart(plain(code)));
    closer(code, apart(whole));
    // `zdrowie` for "dane o zdrowiu (art. 9 RODO)": one word of the name, a little further than the name
    for (const word of whole.split(' '))
      if (word.length >= 4 && !COMMON.has(word)) closer(code, apart(word) + 1);
  }
  return best?.code;
}

const codes = (): string =>
  CATEGORIES.map((code) => `${code} (${textsOf('pl').category(code)})`).join(', ');

/** What the person typed under this key, read again from her file: the refusal names only the place. */
function typedAt(file: string, key: string): string | undefined {
  try {
    const settings = JSON.parse(readFileSync(file, 'utf8')) as {
      overrides?: Record<string, { category?: unknown }>;
    };
    const typed = settings.overrides?.[key]?.category;
    return typeof typed === 'string' ? typed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The Polish sentence for settings that were refused because of a category, or nothing when they were
 * refused for another reason. One line for each wrong entry.
 */
export function wrongCategoryPl(error: StonekeepError): string | undefined {
  if (error.code !== 'CONFIG') return undefined;
  const [, file = ''] = /^Invalid config (.+):$/m.exec(error.message) ?? [];
  const wrong = [
    ...error.message.matchAll(/^ {2}- overrides\.(.+)\.category: category must be lowercase/gm),
  ].map((m) => m[1] ?? '');
  // another fault stands beside it: the whole message says more than this one would
  const faults = error.message.split('\n').filter((line) => line.startsWith('  - ')).length;
  if (wrong.length === 0 || wrong.length !== faults) return undefined;
  const rows = wrong.map((key) => {
    const typed = typedAt(file, key);
    const near = typed === undefined ? undefined : nearestCategory(typed);
    const meant =
      near === undefined ? '' : ` Najbliższy kod: "${near}" (${textsOf('pl').category(near)}).`;
    return typed === undefined
      ? `  „${printable(key)}”: w „category” nie ma kodu kategorii.`
      : `  „${printable(key)}”: „${printable(typed)}” to nie kod kategorii.${meant}`;
  });
  return (
    `Ustawień ${printable(file)} nie da się odczytać, bo w „category” wpisuje się kod, a nie polską nazwę:\n` +
    `${rows.join('\n')}\n` +
    `Kody: ${codes()}.\n` +
    'Własny kod też jest dozwolony: małe litery bez polskich znaków, cyfry i znak _.'
  );
}
