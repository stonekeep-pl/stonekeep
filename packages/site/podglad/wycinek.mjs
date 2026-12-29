// The part of the shared style that this page uses. A selector goes when it needs a class that stands
// neither in the page nor in its script. In doubt it stays: a class is "used" when its name is in the text.

/** Splits at `znak`, but not inside brackets or quotes. */
function podziel(tekst, znak) {
  const out = [];
  let glebokosc = 0;
  let cudzyslow = '';
  let od = 0;
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (cudzyslow) {
      if (c === '\\') i++;
      else if (c === cudzyslow) cudzyslow = '';
    } else if (c === '"' || c === "'") cudzyslow = c;
    else if (c === '(' || c === '[') glebokosc++;
    else if (c === ')' || c === ']') glebokosc--;
    else if (c === znak && glebokosc === 0) {
      out.push(tekst.slice(od, i));
      od = i + 1;
    }
  }
  return [...out, tekst.slice(od)];
}

/** `[head, body]` of every rule; a body without a rule before it (`@import`) does not occur here. */
function reguly(css) {
  const out = [];
  let i = 0;
  while (i < css.length) {
    const otwarcie = css.indexOf('{', i);
    if (otwarcie === -1) break;
    let glebokosc = 1;
    let cudzyslow = '';
    let j = otwarcie + 1;
    for (; j < css.length && glebokosc > 0; j++) {
      const c = css[j];
      if (cudzyslow) {
        if (c === '\\') j++;
        else if (c === cudzyslow) cudzyslow = '';
      } else if (c === '"' || c === "'") cudzyslow = c;
      else if (c === '{') glebokosc++;
      else if (c === '}') glebokosc--;
    }
    out.push([css.slice(i, otwarcie).trim(), css.slice(otwarcie + 1, j - 1)]);
    i = j;
  }
  return out;
}

const KLASA = /\.(-?[a-z_][\w-]*)/gi;
/** The inside of every `:name(...)`, and the selector without them. */
function rozbierz(selektor, nazwa) {
  const wnetrza = [];
  let reszta = selektor;
  for (;;) {
    const od = reszta.indexOf(`:${nazwa}(`);
    if (od === -1) return [reszta, wnetrza];
    let k = od + nazwa.length + 2;
    for (let glebokosc = 1; glebokosc > 0; k++)
      if (reszta[k] === '(') glebokosc++;
      else if (reszta[k] === ')') glebokosc--;
    wnetrza.push(reszta.slice(od + nazwa.length + 2, k - 1));
    reszta = reszta.slice(0, od) + reszta.slice(k);
  }
}
function pasuje(selektor, jest) {
  const [bezNot] = rozbierz(selektor, 'not');
  const [bezIs, jedne] = rozbierz(bezNot, 'is');
  const [czysty, majace] = rozbierz(bezIs, 'has');
  return (
    [...czysty.matchAll(KLASA)].every(([, k]) => jest(k)) &&
    // one fitting alternative is enough
    [...jedne, ...majace].every((x) => podziel(x, ',').some((y) => pasuje(y, jest)))
  );
}

export function wycinek(css, tresc) {
  const jest = (klasa) => new RegExp(`(?<![\\w-])${klasa}(?![\\w-])`).test(tresc);
  return reguly(css)
    .map(([glowa, cialo]) => {
      if (/^@(?:media|supports|layer)\b/.test(glowa)) {
        const srodek = wycinek(cialo, tresc);
        return srodek && `${glowa}{${srodek}}`;
      }
      if (glowa.startsWith('@')) return `${glowa}{${cialo}}`;
      const zostaje = podziel(glowa, ',').filter((s) => pasuje(s, jest));
      return zostaje.length > 0 ? `${zostaje.join(',')}{${cialo}}` : '';
    })
    .join('');
}
