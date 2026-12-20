// The rules of the scan, packed for the page only. zamiast/zasady.js reads them back, and a test compares the
// two. An entry that the short notation cannot say stays an object, so a new key is never dropped.
import { isDeepStrictEqual } from 'node:util';
import { LITERY, rozpisz, rozwin, zawez } from './zamiast/zasady.js';

/** `email=95`, `name.=70`, `proof!purchase=80`, `/^mail$=60`. */
function krotko(m) {
  const reszta = [
    m.alone ? '.' : '',
    m.head ? '^' : '',
    m.not === undefined ? '' : `!${m.not}`,
    m.type === undefined ? '' : `:${m.type}`,
    m.table === undefined ? '' : `@${m.table}`,
    m.near === undefined ? '' : `&${m.near}`,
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

function skroc(plik) {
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

/** The other direction of `odczytaj`. */
function zapisz(tekst) {
  let i = 0;
  let wynik = '';
  let bity = '';
  const wyslij = (b) => {
    bity += b;
    if (bity.length < (bity[0] === '0' ? 5 : 7)) return;
    wynik += LITERY[parseInt(bity.slice(1), 2) + (bity[0] === '0' ? 0 : 16)];
    bity = '';
  };
  const zakres = [0, 2 ** 32 - 1];
  const bit = () => ((tekst.charCodeAt(i / 7) || 0) >> (6 - (i++ % 7))) & 1;
  rozpisz((p) => zawez(zakres, p, bit, wyslij));
  // a number inside the last range
  for (let n = 31; n >= 0; n--) wyslij((zakres[1] >>> n) & 1);
  while (bity) wyslij(0);
  return wynik;
}

export const spakuj = (plik) =>
  zapisz(
    JSON.stringify(skroc(plik)).replace(
      /[^ -~]/g,
      (z) => `\\u${z.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ),
  );

/** What must come back: no descriptions, and the words of every list sorted. */
export function wzorzec(plik) {
  const czysty = bezOpisow(plik);
  const posortuj = (x) =>
    typeof x === 'string'
      ? [...new Set(x.split(/\s+/).filter(Boolean))].sort().join(' ')
      : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, posortuj(v)]));
  return czysty.words ? { ...czysty, words: posortuj(czysty.words) } : czysty;
}
