// jak-podlaczyc.html: how to connect the program, step by step. The text stands in strony/podlacz/dzis.md in the notation of the guides
// (poradnik.mjs), cut into the sections of the site by two lines of its own:
//   === id class | Heading     a section; what follows stands on the left, under the heading
//   >>>                        from here on the right
// A command gets a button that copies it. The version in the text is written by hand: each way was tried with exactly that one.
import { readFileSync } from 'node:fs';
import { esc, glowa, naglowek, okruchy, stopka, styl } from './wspolne.mjs';
import { naHtml } from './poradnik.mjs';

export const PODLACZ = 'jak-podlaczyc.html';
const LINK = `{{siteUrl}}/${PODLACZ}#dla-szefa`;

/** A line of the scan on a phone: the field first, its file and line under it, as on sprawdz-projekt.html. In a wide window nothing changes. */
const wyniki = (html) =>
  html.replace(
    /^( {2}\S+)( +)(\S+)( +)(\S+:\d+)( +)(\([^)]*\))(\n|$)/gm,
    (_, rodzaj, o1, pole, o2, plik, o3, regula, koniec) =>
      `${rodzaj} <span class="o">${o1.slice(1)}</span>${pole}<span class="o">${o2}</span><span class="pl">${plik}${o3}<span class="nb">${regula}</span>${koniec}</span>`,
  );

/** A flag or a file name never breaks at its hyphen. */
const slowa = (kod) =>
  kod.replace(/\S+/g, (s) => (/-/.test(s) && s.length < 34 ? `<span class="nb">${esc(s)}</span>` : esc(s)));

export function podlacz() {
  const [lead, ...reszta] = readFileSync(new URL('./podlacz/dzis.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n').split(/^=== /m);
  let nr = 0;
  const polecenie = (kod) => {
    nr += 1;
    return `<div class="polecenie"><code id="p${nr}">${slowa(kod)}</code><button type="button" class="przycisk" data-kopiuj="#p${nr}" hidden>Kopiuj</button></div>`;
  };
  const sekcje = reszta.map((s) => {
    const [linia, ...tresc] = s.split('\n');
    const [, id, klasa = '', tytul] = /^([\w-]+)(?: ([\w-]+))?(?: \| (.+))?$/.exec(linia) ?? [];
    if (!id) throw new Error(`podlacz: a section of another shape: ${linia}`);
    const [lewo, prawo] = tresc.join('\n').split(/^>>>$/m);
    return { id, klasa, tytul, lewo, prawo };
  });
  const [pierwszy, ...dalej] = sekcje;
  const czesc = ({ id, klasa, tytul, lewo, prawo }) => {
    const obok = wyniki(naHtml(prawo, { polecenie }).html);
    const zdanie = naHtml(lewo.replace('@link', '')).html;
    // the part for whoever decides is sent as a link of its own
    const link = lewo.includes('@link')
      ? `<p>Ten fragment ma własny adres, można go wysłać:</p>\n<div class="polecenie waskie"><code id="link">${LINK}</code><button type="button" class="przycisk" data-kopiuj="#link" hidden>Kopiuj adres</button></div>`
      : '';
    return `<section class="czesc ${klasa}" id="${id}" aria-labelledby="${id}-h">
    <div class="zdanie${klasa ? '' : ' boczna'}"><h2 id="${id}-h">${esc(tytul)}</h2>
${zdanie}${link}</div>
    <div class="obok">
${obok}
    </div>
  </section>`;
  };
  const przod = naHtml(pierwszy.lewo, { polecenie }).html;
  return `${glowa({
    tytul: 'Jak podłączyć Stonekeep do projektu, krok po kroku',
    opis: 'Pierwsze polecenie niczego nie zapisuje i nie łączy się z bazą. Co się zmienia w projekcie, co wychodzi z komputera i jak się wycofać, z dowodami.',
    sciezka: PODLACZ,
  })}${styl('podlacz')}
</head>
<body>
${naglowek()}
<main id="tresc">
  <div class="czesc otwarcie">
    <div class="zdanie boczna">
      ${okruchy('Jak podłączyć')}
      <h1>Jak podłączyć Stonekeep</h1>
      <p class="lead">${esc(lead.trim())}</p>
      <p class="przyciski">
        <a class="przycisk glowny" href="#zobaczyc">Pierwsze polecenie</a>
        <a class="przycisk" href="#dla-szefa">Dla osoby, która decyduje</a>
      </p>
      <!--if:contactEmail--><p class="mala">Coś nie działa? Proszę napisać, w którym miejscu: <a href="mailto:{{contactEmail}}">{{contactEmail}}</a></p><!--/if:contactEmail-->
    </div>
    <div>
${przod}
    </div>
  </div>
  ${dalej.map(czesc).join('\n  ')}
</main>
${stopka()}
<p class="sr" id="glos" role="status" aria-live="polite"></p>
<script type="module" src="skrypty/kopiuj.js"></script>
</body>
</html>
`;
}
