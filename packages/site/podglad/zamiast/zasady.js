// Reads the short notation of the rules (podglad/zasady.mjs writes it).
// Words are lowercase. A capital starts each of them and says how many letters it takes from the one before:
// A none, B one, ... `AmailEs` is "mail mails". A list that has capitals of its own starts with a space.
const slowa = (zapis) => {
  if (!/^[A-Z]/.test(zapis)) return zapis.trim();
  let poprzednie = '';
  return (zapis.match(/[A-Z][^A-Z]*/g) ?? [])
    .map((s) => (poprzednie = poprzednie.slice(0, s.charCodeAt(0) - 65) + s.slice(1)))
    .join(' ');
};
export const rozwinSlowa = (x) =>
  typeof x === 'string'
    ? slowa(x)
    : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rozwinSlowa(v)]));

const ZNAKI = { '!': 'not', ':': 'type', '@': 'table' };
export function rozwin(wpis) {
  if (typeof wpis !== 'string') return wpis;
  const i = wpis.lastIndexOf('=');
  const confidence = +wpis.slice(i + 1) / 100;
  const co = wpis.slice(0, i);
  if (co[0] === '/') return { pattern: co.slice(1), confidence };
  const [, w, alone, head, reszta] = /^([^.^!:@]*)(\.?)(\^?)(.*)$/.exec(co);
  const m = { words: w.split(' '), confidence };
  if (alone) m.alone = true;
  if (head) m.head = true;
  for (const [, znak, tekst] of reszta.matchAll(/([!:@])([^!:@]*)/g)) m[ZNAKI[znak]] = tekst;
  return m;
}

export const rozpakuj = ({ words, rules, ...plik }) => ({
  ...plik,
  ...(words ? { words: rozwinSlowa(words) } : {}),
  rules: rules.map((r) => ({
    ...r,
    match: (typeof r.match === 'string' ? r.match.split('\n') : r.match).map(rozwin),
  })),
});
