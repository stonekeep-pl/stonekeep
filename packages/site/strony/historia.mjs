// The history of the case (przyklad/index.html) comes from the demo as a page of its own. At build time it gets the material of its
// neighbours: their head, foot and type, the paper between two broken edges, and one joint in the stone for every step. Its words, ids and
// order stay; „01” becomes „1”. The file in the source is not touched.
import { fuga, spoina } from './kamien.mjs';
import { naglowek, stopka, styl } from './wspolne.mjs';

const wyzej = (s) =>
  s
    .replace(/url\((?!data:)/g, 'url(../')
    .replace(/(href|src)="(?!https?:|mailto:|#|\.\.\/|\{\{)(\.\/)?/g, '$1="../');

export function ubierz(story, { uwaga }) {
  let krok = 0;
  const ile = (story.match(/<li class="krok/g) ?? []).length;
  const s = story
    .replace('<head>', '<head>\n<meta name="robots" content="noindex" />')
    .replace(
      /<style>[\s\S]*?<\/style>/,
      () =>
        `${wyzej(styl('historia'))}\n<link rel="stylesheet" href="../plyta.css" />\n<script src="skrypty/plyta-vt.js" blocking="render"></script>\n<script type="module" src="../skrypty/plyta.js"></script>`,
    )
    .replace(/<a class="skip"[\s\S]*?<\/a>\s*/, '')
    .replace('<body>', () => `<body>\n${wyzej(naglowek('historia')).replace('href="#tresc"', 'href="#historia"')}`)
    .replace('<div class="sym"', '<div class="sprawa"><i class="bok-l" aria-hidden="true"></i><i class="bok-p" aria-hidden="true"></i>\n<div class="sym"')
    .replace(/<main([^>]*)>/, `<main$1>\n<p class="uwaga">To przykład wygenerowany przez program.${uwaga}</p>`)
    .replace(/<div class="nr" aria-hidden="true">0?(\d+)<\/div>/g, '<div class="nr" aria-hidden="true">$1</div>')
    // one joint per step; the last one is still open, because the case is
    .replace(/<li class="krok([^"]*)"([^>]*)>/g, (_, k, a) => {
      krok += 1;
      return `<li class="krok${k}${krok === ile ? ' otwarty' : ''}"${a}>${fuga(krok)}`;
    })
    .replace(/(<ol class="zad">)([\s\S]*?)(<\/ol>)/, (_, a, b, c) => a + b.replace(/<li>/g, `<li>${spoina(true)}`) + c)
    // a flag of a command never breaks after its hyphens
    .replace(/(<pre class="cmd"><code>)([^<]*)(<\/code>)/g, (_, a, b, c) => a + b.replace(/(^|\s)(-[\w-]+)/g, '$1<span class="nb">$2</span>') + c)
    // what is left to do lies in the stone
    .replace('<h2 id="niezrobione">', '<div class="w-kamieniu"><i class="blok" aria-hidden="true"><i></i><i></i><i></i><i></i></i><h2 id="niezrobione">')
    .replace('<p class="k2">', '</div>\n<p class="k2">')
    .replace('href="raport/raport-dla-klienta.html"', 'href="../raport-dla-klienta.html"')
    .replace('href="raport/zalacznik-techniczny.html"', 'href="../zalacznik-techniczny.html"')
    .replace(/<p class="zrodla">/, '<p class="zrodla plyta">')
    .replace('</main>', `<p class="dalej"><a href="../raport-przykladowy.html">Wróć do przykładu</a> <a href="../sprawdz-projekt.html">Sprawdź swój projekt</a></p>\n</main>`)
    .replace('</body>', () => `</div>\n${wyzej(stopka())}\n</body>`);
  for (const znak of ['class="bok-p"', 'class="w-kamieniu"', 'zrodla plyta', 'otwarty', 'SYMULACJA'])
    if (!s.includes(znak)) throw new Error(`przyklad/index.html does not look like the page of the demo (${znak})`);
  return s;
}
