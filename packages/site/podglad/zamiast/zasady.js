// Reads the rules that podglad/zasady.mjs packs for the page, in two steps:
// 1. `rozpisz` gives back the text. It guesses every next bit from the letters before it, and only what the
//    guess did not know is stored. It takes 15% less than gzip.
// 2. The text is JSON in a short notation.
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

const ZNAKI = { '!': 'not', ':': 'type', '@': 'table', '&': 'near' };
export function rozwin(wpis) {
  if (typeof wpis !== 'string') return wpis;
  const i = wpis.lastIndexOf('=');
  const confidence = +wpis.slice(i + 1) / 100;
  const co = wpis.slice(0, i);
  if (co[0] === '/') return { pattern: co.slice(1), confidence };
  const [, w, alone, head, reszta] = /^([^.^!:@&]*)(\.?)(\^?)(.*)$/.exec(co);
  const m = { words: w.split(' '), confidence };
  if (alone) m.alone = true;
  if (head) m.head = true;
  for (const [, znak, tekst] of reszta.matchAll(/([!:@&])([^!:@&]*)/g)) m[ZNAKI[znak]] = tekst;
  return m;
}

const KTX = 7;
/**
 * Builds the text bit by bit: `wybierz(p)` gets the chance of a 1 and says which bit it is. The page asks
 * the packed string, the packer asks the original text, so both always guess alike. Only + - * / and the
 * square root are used: those are exact, so every browser gets the same numbers.
 */
export function rozpisz(wybierz) {
  const ocena = new Float32Array(1 << 22); // -1 (always 0) to 1 (always 1), for each context
  const ile = new Uint8Array(1 << 22);
  const waga = new Float64Array(KTX * 256).fill(0.2);
  const klucz = new Int32Array(KTX);
  const gdzie = new Int32Array(KTX);
  const glos = new Float64Array(KTX);
  const dawne = new Int32Array(KTX - 2); // the last letters, the newest first
  const tekst = [];
  let slowo = 0;
  let przed = 0;
  let nazwa = 0;
  for (;;) {
    // the last 0 to 4 letters, and the word so far
    for (let i = 0, k = 0; i < KTX - 2; i++) {
      klucz[i] = k ^ Math.imul(i, 0x9e3779b);
      k = Math.imul(k + dawne[i] + 1, 0x2c9277b5) + i;
    }
    klucz[KTX - 2] = slowo + dawne[0];
    klucz[KTX - 1] = Math.imul(nazwa + dawne[0], 0x1c9277b5); // under which name of the JSON
    let znak = 1;
    while (znak < 128) {
      const rzad = (znak + (slowo ? 128 : 0)) * KTX;
      let s = 0;
      for (let i = 0; i < KTX; i++) {
        const k = Math.imul(klucz[i] ^ Math.imul(znak, 0x9e3779b1), 0x5bd1e995);
        const q = ocena[(gdzie[i] = (k ^ (k >>> 15)) >>> 10)];
        s += waga[rzad + i] * (glos[i] = q / Math.sqrt(1.0001 - q * q));
      }
      const p = Math.min(0.9998, Math.max(0.0002, 0.5 + s / (2 * Math.sqrt(1 + s * s))));
      const bit = wybierz(p);
      for (let i = 0; i < KTX; i++) {
        const g = gdzie[i];
        waga[rzad + i] += (bit - p) * 0.006 * glos[i];
        ocena[g] += (bit * 2 - 1 - ocena[g]) / (ile[g] + 1.25);
        if (ile[g] < 120) ile[g]++;
      }
      znak = znak * 2 + bit;
    }
    znak -= 128;
    if (!znak) return tekst.join('');
    tekst.push(String.fromCharCode(znak));
    if (slowo) przed = slowo;
    if (znak === 58 && dawne[0] === 34) nazwa = przed;
    dawne.copyWithin(1, 0);
    dawne[0] = znak;
    slowo = znak > 96 && znak < 123 ? (Math.imul(slowo + znak, 0x2c9277b5) | 0) || 1 : 0;
  }
}

/** Splits a range of numbers by the chance `p`; the packer and the reader follow the same halves. */
export function zawez(zakres, p, wybierz, wyslij) {
  const srodek = zakres[0] + Math.floor((zakres[1] - zakres[0]) * p);
  const bit = wybierz(srodek);
  if (bit) zakres[1] = srodek;
  else zakres[0] = srodek + 1;
  for (; zakres[0] >>> 31 === zakres[1] >>> 31; zakres[1]++) {
    wyslij(zakres[0] >>> 31);
    zakres[0] = (zakres[0] * 2) % 2 ** 32;
    zakres[1] = (zakres[1] * 2) % 2 ** 32;
  }
  return bit;
}

/**
 * The letters of the packed text: the first 16 hold 0 and four bits, the other 64 hold 1 and six bits. They
 * are the frequent letters of the code around it, so gzip can use one table for both.
 */
export const LITERY =
  'etn,arios(=:dl.)pcmuh}y0f-1gkw>|;]?2zx{b+[/35j469v!*78_N%FCEDBOAqSP#IZW^TLRGUKMX';

function odczytaj(zapis) {
  let i = 0;
  let zostalo = 0;
  let n = 0;
  const bit = () => {
    if (!zostalo) {
      n = LITERY.indexOf(zapis[i++] ?? 'e');
      zostalo = n < 16 ? 5 : 7;
      if (n > 15) n += 48;
    }
    return (n >> --zostalo) & 1;
  };
  let x = 0;
  for (let n = 0; n < 32; n++) x = x * 2 + bit();
  const zakres = [0, 2 ** 32 - 1];
  return rozpisz((p) =>
    zawez(
      zakres,
      p,
      (srodek) => +(x <= srodek),
      () => (x = ((x * 2) % 2 ** 32) + bit()),
    ),
  );
}

let znane;
let tekst;
/** One worker reads many projects with the same rules. */
export function rozpakuj(zapis) {
  if (zapis !== znane) tekst = odczytaj((znane = zapis));
  const { words, rules, ...plik } = JSON.parse(tekst);
  return {
    ...plik,
    ...(words ? { words: rozwinSlowa(words) } : {}),
    rules: rules.map((r) => ({
      ...r,
      match: (typeof r.match === 'string' ? r.match.split('\n') : r.match).map(rozwin),
    })),
  };
}
