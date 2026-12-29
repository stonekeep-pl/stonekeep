// The history of the case (przyklad/index.html) comes from the demo as a page of its own. At build time it gets the head, the header,
// the footer and the sheet of its neighbours: the story of a step on the left, its command and the answer on the right. Its words, ids
// and order stay; „01” becomes „1.”. The file in the source is not touched.
import { naglowek, okruchy, stopka, styl, znaki } from './wspolne.mjs';

const wyzej = (s) =>
  s.replace(/(href|src)="(?!https?:|mailto:|#|\.\.\/|\{\{)(\.\/)?/g, '$1="../');

export function ubierz(story, { uwaga }) {
  /** What stands between two marks; a story of another shape stops the build. */
  const miedzy = (od, po, w = story) => {
    const a = w.indexOf(od);
    const b = a < 0 ? -1 : w.indexOf(po, a + od.length);
    if (b < 0) throw new Error(`przyklad/index.html does not look like the page of the demo (${od})`);
    return w.slice(a + od.length, b);
  };
  const tytul = miedzy('<title>', '</title>');
  const sym = miedzy('<p>', '</p>', miedzy('<div class="sym"', '</div>'));
  const gora = miedzy('<header class="top">', '</header>');
  const tresc = miedzy('<main>', '</main>');
  const stopkaPrzykladu = miedzy('<p>', '</p>', miedzy('<footer', '</footer>'));
  const [, historia, pomiary, niezrobione, raport] =
    /<h2 id="historia">([\s\S]*?)<h2 id="pomiary">([\s\S]*?)<h2 id="niezrobione">([\s\S]*?)<h2 id="raport">([\s\S]*)$/.exec(tresc) ?? [];
  if (!raport) throw new Error('przyklad/index.html: the four parts of the story were not found');

  const czesc = (id, cialo, klasa = '') => {
    const [, h, reszta] = /^([\s\S]*?)<\/h2>([\s\S]*)$/.exec(cialo);
    return `<div class="czesc${klasa}">\n    <div class="zdanie"><h2 id="${id}">${h}</h2></div>\n    <div class="obok">${reszta}</div>\n  </div>`;
  };
  const kroki = historia
    .replace(/<div class="nr" aria-hidden="true">0?(\d+)<\/div>/g, '<div class="nr" aria-hidden="true">$1.</div>')
    // a flag of a command never breaks after its hyphens
    .replace(/(<pre class="cmd"><code>)([^<]*)(<\/code>)/g, (_, a, b, c) => a + b.replace(/(^|\s)(-[\w-]+)/g, '$1<span class="nb">$2</span>') + c);

  const s = `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="robots" content="noindex" />
<meta name="referrer" content="no-referrer" />
<title>${tytul}</title>
<meta property="og:title" content="${tytul}" />
    ${wyzej(znaki('przyklad/index.html'))}
    ${wyzej(styl('historia'))}
</head>
<body>
${wyzej(naglowek())}
<main id="tresc">
  <div class="czesc otwarcie">
    <div class="zdanie boczna">
      ${wyzej(okruchy(miedzy('<p class="kicker">', '</p>', gora), ['raport-przykladowy.html', 'Przykładowy raport']))}
      <h1>${miedzy('<h1>', '</h1>', gora)}</h1>
      <p>${miedzy('<p class="lead">', '</p>', gora)}</p>
      <nav class="skroty"${miedzy('<nav class="nav"', '</nav>', gora)}</nav>
      <p class="mala">To przykład wygenerowany przez program.${uwaga}</p>
    </div>
    <div class="obok">
      <div class="gdzie" role="note" aria-label="Oznaczenie symulacji">${sym.replace('</b>', '</b> ')}</div>
      <h2 id="historia">${kroki}
    </div>
  </div>
  ${czesc('pomiary', pomiary).replace('<table>', '<table class="t">')}
  ${czesc('niezrobione', niezrobione, ' szara').replace('<ol class="zad">', '<ol class="spis">')}
  ${czesc('raport', raport)
    .replace('href="raport/raport-dla-klienta.html"', 'class="przycisk" href="../raport-dla-klienta.html"')
    .replace('href="raport/zalacznik-techniczny.html"', 'class="przycisk" href="../zalacznik-techniczny.html"')
    .replace('<p class="zrodla">', '<p class="przyciski">')}
  <p class="czesc koniec"><span class="mala">${stopkaPrzykladu}</span></p>
</main>
${wyzej(stopka())}
</body>
</html>
`;
  for (const znak of ['SYMULACJA', 'class="spis"', 'class="przycisk" href="../raport-dla-klienta.html"', 'class="przycisk" href="../zalacznik-techniczny.html"', 'id="krok-raport"', 'class="t"'])
    if (!s.includes(znak)) throw new Error(`przyklad/index.html does not look like the page of the demo (${znak})`);
  return s;
}
