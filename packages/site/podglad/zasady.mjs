// The rules of the scan in a short notation, for the page only. zamiast/zasady.js reads it back, and a test
// compares the two. An entry that the notation cannot say stays an object, so a new key is never dropped.
import { isDeepStrictEqual } from 'node:util';
import { rozwin } from './zamiast/zasady.js';

/** `email=95`, `name.=70`, `proof!purchase=80`, `/^mail$=60`. */
function krotko(m) {
  const reszta = [
    m.alone ? '.' : '',
    m.head ? '^' : '',
    m.not === undefined ? '' : `!${m.not}`,
    m.type === undefined ? '' : `:${m.type}`,
    m.table === undefined ? '' : `@${m.table}`,
  ].join('');
  const s = `${m.pattern === undefined ? (m.words ?? []).join(' ') + reszta : `/${m.pattern}`}=${Math.round(m.confidence * 100)}`;
  return !s.includes('\n') && isDeepStrictEqual(rozwin(s), m) ? s : m;
}

/** A list of words, sorted: each says how many letters it shares with the one before it. */
function lista(zapis) {
  const slowa = [...new Set(zapis.split(/\s+/).filter(Boolean))].sort();
  if (slowa.some((w) => /[A-Z]/.test(w))) return ` ${slowa.join(' ')}`;
  let p = '';
  return slowa
    .map((w) => {
      let n = 0;
      while (n < 25 && n < p.length && p[n] === w[n]) n++;
      p = w;
      return String.fromCharCode(65 + n) + w.slice(n);
    })
    .join('');
}
const listy = (x) =>
  typeof x === 'string'
    ? lista(x)
    : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, listy(v)]));

const bezOpisow = (x) =>
  JSON.parse(JSON.stringify(x, (klucz, v) => (klucz === 'description' ? undefined : v)));

export function spakuj(plik) {
  const { words, rules, ...reszta } = bezOpisow(plik);
  return {
    ...reszta,
    ...(words ? { words: listy(words) } : {}),
    rules: rules.map((r) => {
      const m = r.match.map(krotko);
      return { ...r, match: m.every((x) => typeof x === 'string') ? m.join('\n') : m };
    }),
  };
}
/** What must come back: no descriptions, and the words of every list sorted. */
export function wzorzec(plik) {
  const czysty = bezOpisow(plik);
  const posortuj = (x) =>
    typeof x === 'string'
      ? [...new Set(x.split(/\s+/).filter(Boolean))].sort().join(' ')
      : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, posortuj(v)]));
  return czysty.words ? { ...czysty, words: posortuj(czysty.words) } : czysty;
}
