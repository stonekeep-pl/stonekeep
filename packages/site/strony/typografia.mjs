// Polish typesetting, for every page at one place: a one-letter word never ends a line, a day stays with its month, "art." with its
// number and the number with "RODO". Only text that is read; commands, recordings and scripts stay letter for letter.
const POMIN = /^(?:script|style|pre|code|textarea|title)$/;
const W_LINII = /^<(?:a|b|i|code|span|strong|em|small|del|ins|u)\b/;
const NB = '\u00a0';
const LITERA = /(?<=^|[\s(„>])([aiouwz])\s+(?=\S)/gi;
const MIESIAC =
  /(?<=(?<!\d)\d{1,2})\s+(?=(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)(?!\p{L}))/gu;
const PRZEPIS = /(?<=(?<!\p{L})(?:art|ust|lit|pkt)\.?)\s+(?=\d|[a-z](?!\p{L}))/gu;
const RODO = /(?<=\d)\s+(?=RODO(?!\p{L}))/gu;

/** Calls `f(text, next tag)` for each piece of text that is read, and puts together what it gives back. */
export function poTekscie(html, f) {
  const cz = html.split(/(<!--[\s\S]*?-->|<[^>]+>)/);
  let pomin = 0;
  for (let i = 0; i < cz.length; i += 1) {
    if (i % 2 === 1) {
      const [, koniec, nazwa] = /^<(\/?)([a-z][\w-]*)/i.exec(cz[i]) ?? [];
      if (nazwa && POMIN.test(nazwa.toLowerCase())) pomin = Math.max(0, pomin + (koniec ? -1 : 1));
    } else if (!pomin && cz[i].trim()) cz[i] = f(cz[i], cz[i + 1] ?? '');
  }
  return cz.join('');
}
export const typografia = (html) =>
  poTekscie(html, (tekst, dalej) => {
    const t = tekst.replace(LITERA, `$1${NB}`).replace(MIESIAC, NB).replace(PRZEPIS, NB).replace(RODO, NB);
    return W_LINII.test(dalej) ? t.replace(/(?<=^|[\s(„>])([aiouwz])\s+$/i, `$1${NB}`) : t;
  });
