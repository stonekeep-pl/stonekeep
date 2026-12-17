// A page of the site around a file of the example that has to stay byte for byte as the program wrote it (przyklad/raport, sums in
// manifest.json). The file itself is shown, in a frame of the same origin; nothing in it is changed. The frame gets the height of its
// document from one short script; without JavaScript it has the measured height of the document. On paper only the document is left.
import { esc, glowa, naglowek, stopka, styl } from './wspolne.mjs';

/** New words of these two pages: only labels of navigation and one line of explanation (listed for the owner). */
export const STRONY = {
  'raport-dla-klienta.html': {
    tytul: 'Pełny raport dla klienta',
    plik: 'raport-dla-klienta.html',
    // height of the document in px at the width of the frame: table, stacked rows, narrow phone, paper
    h: [1450, 2125, 2775, 1010],
    skala: [1.36, 1.36], // its type is 9.5 pt: shown 1.36 times larger it has 17 px; wide, phone
    brzeg: [44, 22], // its own grey margin on the screen, px: beside the page, above and below it
  },
  'zalacznik-techniczny.html': {
    tytul: 'Załącznik techniczny',
    plik: 'zalacznik-techniczny.html',
    h: [2000, 2700, 3700, 2100],
    skala: [1.22, 1], // 14 px
    brzeg: [0, 0],
  },
};

const SKRYPT = String.raw`(function () {
  var f = document.getElementById('oryginal'), a = f.parentNode;
  function doc() { try { var d = f.contentDocument; return d && d.body && d.body.childElementCount ? d : null; } catch (e) { return null; } }
  function m() { var d = doc(); if (!d) return; a.style.setProperty('--h', '0'); a.style.setProperty('--h', String(Math.ceil(Math.max(d.documentElement.offsetHeight, d.body.scrollHeight)) + 1)); }
  f.addEventListener('load', m); addEventListener('resize', m);
  if (window.ResizeObserver) new ResizeObserver(m).observe(a);
  m();
  // paper: a frame cannot break between the rows of a table, so for the print the document stands on the page itself, with its own style
  addEventListener('beforeprint', function () {
    var d = doc(); if (!d || document.getElementById('druk')) return;
    var o = document.createElement('div'), r = o.attachShadow({ mode: 'open' }), s = document.createElement('style'), b = document.createElement('div');
    o.id = 'druk'; b.className = 'cialo';
    s.textContent = [].map.call(d.querySelectorAll('style'), function (x) { return x.textContent; }).join('\n').replace(/\bhtml\{/g, ':host{').replace(/\bbody\{/g, '.cialo{');
    b.innerHTML = d.body.innerHTML; r.append(s, b); a.after(o); a.classList.add('na-papierze');
  });
  addEventListener('afterprint', function () { var o = document.getElementById('druk'); if (o) o.remove(); a.classList.remove('na-papierze'); });
})();`;

export function oryginal(strona, client) {
  const { tytul, plik, h, skala, brzeg } = STRONY[strona];
  const src = `przyklad/raport/${plik}`;
  return `${glowa({
    tytul: `${tytul}: ${client}`,
    opis: `Przykład do nauki: wymyślony sklep ${client}, atrapy usług.`,
    sciezka: strona,
  })}<meta name="robots" content="noindex">
${styl('oryginal')}
    <link rel="stylesheet" href="plyta.css" />
    <script src="skrypty/plyta-vt.js" blocking="render"></script>
    <script type="module" src="skrypty/plyta.js"></script>
  </head>
<body>
${naglowek()}
<main id="tresc">
  <div class="sprawa"><i class="bok-l" aria-hidden="true"></i>
  <section class="hero" aria-labelledby="o-h">
    <p class="kicker">Przykład do nauki: wymyślony sklep, atrapy usług</p>
    <h1 id="o-h">${esc(tytul)}</h1>
    <p class="plyta">
      <a href="raport-przykladowy.html" data-cta="oryginal-powrot">Wróć do przykładu</a>
      <a href="sprawdz-projekt.html" data-cta="oryginal-sprawdz">Sprawdź swój projekt</a>
    </p>
    <p class="mala">To osobny plik. Jego sumę SHA-256 zapisano w <a href="przyklad/raport/manifest.json">manifeście</a>, więc można go sprawdzić niezależnie od tej strony.</p>
    <p class="linki"><a href="${src}">Otwórz oryginał</a><a href="${src}" download>Pobierz oryginał</a></p>
  </section>
  <section class="dokument" aria-label="${esc(tytul)}: oryginał">
    <i class="blok" aria-hidden="true"><i></i><i></i></i>
    <div class="arkusz" style="--h1:${h[0]};--h2:${h[1]};--h3:${h[2]};--h4:${h[3]};--s1:${skala[0]};--s2:${skala[1]};--c:${brzeg[0]}px;--g:${brzeg[1]}px"><iframe src="${src}" title="${esc(tytul)}: oryginał" id="oryginal"></iframe></div>
  </section>
  </div>
</main>
${stopka()}
<script>${SKRYPT}</script>
</body>
</html>
`;
}
