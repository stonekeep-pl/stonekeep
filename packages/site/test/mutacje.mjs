// Broken copies. Each mutant damages ONE thing in the fixture (makieta.mjs output) and names the checks that
// must fail because of it. weryfikacja.mjs runs them and refuses to call a check proven unless it failed on its
// own mutant while the clean fixture passes. A substitution that finds nothing to replace throws, so a mutant
// can never silently be a no-op.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { png } from './makieta.mjs';

// The fixture sources may be reformatted (prettier): a text that is not found verbatim is looked for token by token,
// with any whitespace between the tokens, either kind of quote, and an optional trailing comma before a closing bracket.
const tolerant = (from) => {
  const tokens = from.match(/'[^']*'|"[^"]*"|[A-Za-z0-9_.$#%@!-]+|[^\sA-Za-z0-9_]/g) ?? [];
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = tokens.map((t, i) => {
    let r = /^['"]/.test(t) ? `['"]${esc(t.slice(1, -1))}['"]` : esc(t);
    if (/^[)\]}]$/.test(t) && i > 0) r = `[,;]?\\s*${r}`;
    return r;
  });
  return new RegExp(parts.join('\\s*'));
};
const sub = (dir, file, from, to) => {
  const p = join(dir, file);
  const t = readFileSync(p, 'utf8');
  if (from instanceof RegExp) {
    if (!from.test(t)) throw new Error(`mutant: "${String(from).slice(0, 60)}" not found in ${file}`);
    writeFileSync(p, t.replace(from, to));
    return;
  }
  if (t.includes(from)) {
    writeFileSync(p, t.replaceAll(from, to));
    return;
  }
  const re = tolerant(from);
  if (!re.test(t)) throw new Error(`mutant: "${from.slice(0, 60)}" not found in ${file}`);
  writeFileSync(p, t.replace(re, () => to));
};

const REAL = 'https://kny5qbafq6lgymyb3xakxfi3cm0apzkx.lambda-url.eu-north-1.on.aws/';

/** Browser mutants: { id, query?, apply?(dir), fails: [check ids or prefixes] } */
export const MUTANTY = [
  {
    id: 'sticky-brak',
    apply: (d) => sub(d, 'makieta.css', 'position:sticky;top:0', 'position:relative;top:0'),
    fails: ['kontrakt.jeden-lepki-kadr', 'kontrakt.kadr-przylega'],
  },
  {
    id: 'dwie-sekcje',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<h2 class="tytul">',
        '</div></section><section class="rozdzial-sceny"><div data-scena-kadr></div></section><section><h2 class="tytul">',
      ),
    fails: ['kontrakt.jedna-sekcja'],
  },
  {
    id: 'brak-pomin',
    apply: (d) => sub(d, 'index.html', '>Pomiń animację<', '>Dalej<'),
    fails: ['kontrakt.pomin', 'klawiatura.tab-dochodzi-i-widac-fokus'],
  },
  {
    id: 'akt-zle',
    query: '?mut=akt-zle',
    fails: ['postep.zgodny-z-przewijaniem', 'postep.wszystkie-akty'],
  },
  { id: 'postep-zamarl', query: '?mut=postep-zamarl', fails: ['szybki.skoki-bez-kolejki'] },
  // the late scene takes over with a flash (the first canvas frame is almost white): the picture must change without one
  { id: 'przejecie-miga', query: '?mut=przejecie-miga', fails: ['pozna-scena.bez-blysku'] },
  {
    id: 'napis-brak-w-mapie-znika',
    apply: (d) => sub(d, 'index.html', 'data-anamorfoza-tekst', 'data-x'),
    fails: ['postep.napis-brak-w-mapie-w-HTML'],
  },
  {
    id: 'mala-czcionka',
    apply: (d) => sub(d, 'makieta.css', 'main p{font-size:18px', 'main p{font-size:12px'),
    fails: ['okna.1440x900', 'okna.390x844'],
  },
  {
    id: 'linia-bez-konca',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        'max-width:62ch}',
        'max-width:62ch}\n@media (min-width:2000px){main p{max-width:none;width:2400px}}',
      ),
    fails: ['okna.3800x1800'],
    note: 'wide window: lines of 300 characters',
  },
  {
    id: 'przepelnienie-poziome',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '.rozdzial-sceny .sterowanie{',
        '.rozdzial-sceny .sterowanie{width:900px;justify-content:flex-end;',
      ),
    fails: ['okna.360x800', 'okna.390x844', 'zoom.1440@200', 'zoom.1440@400'],
  },
  {
    id: 'przycisk-zasloniety',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '.rozdzial-sceny .opis-symulacji{position:absolute;right:5%;bottom:5%;',
        '.rozdzial-sceny .opis-symulacji{position:absolute;left:0 !important;right:auto !important;width:100%;height:30%;z-index:5;bottom:0 !important;',
      ),
    fails: ['okna.1440x900', 'okna.390x844'],
  },
  {
    id: 'brak-wskaznika-fokusu',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        'outline:3px solid #1c1b1a;outline-offset:3px',
        'outline:none !important;box-shadow:none !important',
      ),
    fails: ['klawiatura.tab-dochodzi-i-widac-fokus'],
  },
  {
    id: 'pomin-poza-tabem',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<button type="button" data-pomin>',
        '<button type="button" tabindex="-1" data-pomin>',
      ),
    fails: ['klawiatura.tab-dochodzi-i-widac-fokus'],
  },
  {
    id: 'pomin-martwy',
    query: '?mut=pomin-martwy',
    fails: ['klawiatura.pomin-przenosi-do-raportu', 'bez-webgl.pomin-dziala'],
  },
  {
    id: 'klawisze-polkniete',
    query: '?mut=klawisze-polkniete',
    fails: ['klawiatura.klawisze-przewijaja', 'klawiatura.strona-nie-polyka-klawiszy'],
  },
  {
    id: 'kolo-przejete',
    query: '?mut=kolo-przejete',
    fails: ['kontrakt.scroll-nie-jest-przejety'],
  },
  { id: 'galaz-reset', query: '?mut=galaz-reset', fails: ['galezie.zmiana-z-biezacej-pozycji'] },
  {
    id: 'galaz-bez-obrazu',
    query: '?mut=galaz-bez-obrazu',
    fails: ['galezie.wybor-zmienia-obraz'],
  },
  { id: 'galaz-nie-trwa', query: '?mut=galaz-nie-trwa', fails: ['przeladowanie.galaz-zachowana'] },
  {
    id: 'js-pozno',
    apply: (d) =>
      sub(d, 'index.html', '<script>document.documentElement.classList.add("js")</script>', ''),
    fails: ['przeladowanie.pozycja-w-scenie-zachowana'],
  },
  {
    id: 'canvas-nie-skaluje',
    query: '?mut=canvas-nie-skaluje',
    fails: ['orientacja.zmiana-w-srodku-sceny'],
  },
  {
    id: 'losowo-powtorka',
    query: '?mut=losowo-powtorka',
    fails: ['powtorka.drugi-przebieg-taki-sam'],
  },
  {
    id: 'kopiuj-zle',
    apply: (d) =>
      sub(
        d,
        'przekroj.js',
        'navigator.clipboard.writeText(text)',
        'navigator.clipboard.writeText(text.toUpperCase())',
      ),
    fails: ['kopiowanie.schowek-i-potwierdzenie'],
  },
  {
    id: 'sukces-bez-odpowiedzi',
    apply: (d) => sub(d, 'przekroj.js', 'if (!res.ok) throw new Error(String(res.status));', ''),
    fails: ['formularz.blad-serwera-nie-pokazuje-sukcesu'],
  },
  {
    id: 'prawdziwy-endpoint',
    apply: (d) =>
      writeFileSync(
        join(d, 'makieta.js'),
        `${readFileSync(join(d, 'makieta.js'), 'utf8')}\nfetch('${REAL}', { method: 'POST', body: '{}' }).catch(() => {});\n`,
      ),
    fails: ['formularz.prawdziwy-endpoint-nigdy-nie-wywolany'],
  },
  {
    id: 'honeypot-wysyla',
    apply: (d) =>
      sub(d, 'przekroj.js', "if ($('#f-hp')?.value) return showDone('Dziękujemy.', thanks);", ''),
    fails: ['formularz.honeypot-nic-nie-wysyla'],
  },
  {
    id: 'zgoda-zaznaczona',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<input id="f-consent" type="checkbox" required />',
        '<input id="f-consent" type="checkbox" checked required />',
      ),
    fails: ['formularz.zgoda-nie-jest-zaznaczona-domyslnie'],
  },
  {
    id: 'komunikat-bez-aria',
    apply: (d) => sub(d, 'index.html', 'role="status" aria-live="polite"', ''),
    fails: ['formularz.komunikat-jest-ogloszony'],
  },
  {
    id: 'ruch-ignorowany',
    apply: (d) => {
      sub(
        d,
        'makieta.js',
        "const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;",
        'const reduced = false;',
      );
      sub(
        d,
        'makieta.css',
        '@media (prefers-reduced-motion:reduce){',
        '@media (prefers-reduced-motion:never){',
      );
    },
    fails: ['ruch-ograniczony.tryb-druk-bez-przelotu'],
  },
  {
    id: 'js-wymagany-do-wysokosci',
    apply: (d) =>
      sub(d, 'makieta.css', '.js .rozdzial-sceny{height:600vh}', '.rozdzial-sceny{height:600vh}'),
    fails: ['bez-js.zwarty-rozdzial-bez-pustego-przewijania'],
  },
  {
    id: 'martwe-przyciski-bez-js',
    apply: (d) =>
      sub(d, 'makieta.css', 'html:not(.js) .rozdzial-sceny .sterowanie{display:none}', ''),
    fails: ['bez-js.brak-martwych-przyciskow'],
  },
  {
    id: 'obraz-bez-opisu',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'alt="Czarny monolit w jasnej galerii, obok jego cień z cienkim wycięciem."',
        'alt=""',
      ),
    fails: ['kontrakt.still-z-opisem'],
  },
  {
    id: 'webgl-wymagany',
    query: '?mut=webgl-wymagany',
    fails: ['bez-webgl.tryb-obrazu', 'bez-webgl.obraz-jak-przy-WebGL'],
  },
  {
    id: 'utrata-bez-obslugi',
    query: '?mut=utrata-bez-obslugi',
    fails: ['utrata-kontekstu.powrot-do-obrazu'],
  },
  {
    id: 'still-przesuniety',
    // the monolith of the still stands 5 % of the width to the right of where the canvas draws it
    apply: (d) => {
      const moved = (u, v) =>
        u >= 0.43 && u <= 0.67 && v >= 0.2 && v <= 0.8 ? [28, 27, 26] : [235, 230, 218];
      writeFileSync(join(d, 'makieta-still.png'), png(1440, 900, moved));
      writeFileSync(join(d, 'makieta-still-tall.png'), png(720, 1280, moved));
    },
    fails: ['przekazanie-still.1440x900', 'przekazanie-still.390x844'],
  },
  {
    id: 'raport-przesuniety',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        'left:30%;width:40%;max-width:none',
        'left:35%;width:40%;max-width:none',
      ),
    fails: ['przekazanie-raport.nakladka'],
  },
  {
    id: 'raport-za-nisko',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '[data-wiersz]:nth-child(1){top:30%}',
        '[data-wiersz]:nth-child(1){top:30.5%}',
      ),
    fails: ['przekazanie-raport.nakladka'],
  },
  {
    id: 'raport-poza-kadrem',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '[data-raport]{position:absolute;inset:0;',
        '[data-raport]{position:absolute;inset:0;transform:translateY(120%);',
      ),
    fails: ['przekazanie-raport.raport-w-kadrze-na-koncu-sceny'],
  },
  {
    id: 'zimny-czarny',
    query: '?mut=zimny-czarny',
    fails: [
      'zimny-start.1440x900.p0.3',
      'zimny-start.1440x900.p0.5',
      'zimny-start.390x844.p0.3',
      'zimny-start.390x844.p0.5',
    ],
  },
  {
    id: 'zadanie-dlugie',
    query: '?mut=zadanie-dlugie',
    fails: ['dlugie-zadania.1440x900', 'dlugie-zadania.390x844'],
  },
  {
    id: 'droga-pod-zagiecie',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '.dwie-drogi{position:absolute;left:5%;top:20%',
        '.dwie-drogi{position:absolute;left:5%;top:150%',
      ),
    fails: [
      'pierwszy-ekran.360x740',
      'pierwszy-ekran.1440x900',
      'drogi.desktop.js',
      'drogi.phone.js',
    ],
  },
  {
    id: 'droga-martwy-link',
    apply: (d) => sub(d, 'index.html', 'href="raport-przykladowy.html"', 'href="#"'),
    fails: ['drogi.desktop.js', 'drogi.phone.js', 'drogi.desktop.bez-js'],
  },
  { id: 'migotanie', query: '?mut=migotanie', fails: ['migotanie.stoi.1440x900', 'migotanie.stoi.390x844'] },
  // flicker added only while the picture moves, and only at rest: each is caught by its own part of the check
  {
    id: 'migotanie-w-ruchu',
    query: '?mut=migotanie-w-ruchu',
    fails: ['migotanie.w-ruchu.1440x900', 'migotanie.w-ruchu.390x844'],
  },
  {
    id: 'migotanie-w-bezruchu',
    query: '?mut=migotanie-w-bezruchu',
    fails: ['migotanie.stoi.1440x900', 'migotanie.stoi.390x844'],
  },
  {
    id: 'petla-bez-konca',
    query: '?mut=petla-bez-konca',
    fails: ['spoczynek.brak-rAF-w-bezruchu', 'szybki.po-wszystkim-cisza'],
  },
  {
    id: 'ukryta-karta-rysuje',
    query: '?mut=ukryta-karta-rysuje',
    fails: ['spoczynek.brak-rAF-w-ukrytej-karcie'],
  },
  {
    id: 'kontrast-slaby',
    apply: (d) =>
      sub(d, 'makieta.css', '.rozdzial-sceny .tytul{', '.rozdzial-sceny .tytul{color:#b9b4a8;'),
    fails: ['kontrast.tekst-na-ruchomym-tle'],
  },
  {
    id: 'landmark-unique',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'role="region" aria-label="Tabela: kto co robi">',
        'role="region" aria-labelledby="zakres-h">',
      ),
    fails: ['dostepnosc.axe-landmark-unique'],
  },
  {
    id: 'overflow-hidden-na-html',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '.rozdzial-sceny{position:relative',
        'html{overflow:hidden}.rozdzial-sceny{position:relative',
      ),
    fails: ['kontrakt.html-body-bez-overflow-hidden'],
  },
  {
    id: 'rozdzial-za-dlugi',
    apply: (d) =>
      sub(
        d,
        'makieta.css',
        '.js .rozdzial-sceny{height:600vh}',
        '.js .rozdzial-sceny{height:1500vh}',
      ),
    fails: ['kontrakt.zwarty-rozdzial'],
  },
];

/** Static mutants: damage the built page and expect `sprawdz` to report a substring. */
export const MUTANTY_STATYCZNE = [
  {
    id: 'brak-kotwicy-zakres',
    apply: (d) => sub(d, 'index.html', 'id="zakres"', 'id="zakres-x"'),
    fails: 'id #zakres',
  },
  {
    id: 'brak-data-cta',
    apply: (d) => sub(d, 'index.html', 'data-cta="nav-github"', 'data-cta="nav-gh"'),
    fails: 'data-cta nav-github',
  },
  {
    id: 'inny-cel-cta',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'href="https://www.npmjs.com/package/@stonekeep/cli" data-cta="npm"',
        'href="https://www.npmjs.com/package/stonekeep" data-cta="npm"',
      ),
    fails: 'data-cta npm',
  },
  {
    id: 'brak-rel-noopener',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'href="polityka-prywatnosci.html" target="_blank" rel="noopener"',
        'href="polityka-prywatnosci.html" target="_blank"',
      ),
    fails: 'consent link',
  },
  {
    id: 'cena-zmieniona',
    apply: (d) => sub(d, 'index.html', '<b>0 zł</b>', '<b>9 zł</b>'),
    fails: 'price text missing: "0 zł"',
  },
  {
    id: 'brak-zastrzezenia-prawnego',
    apply: (d) =>
      sub(
        d,
        'index.html',
        /nie\s+gwarantuje\s+zgodności\s+z\s+prawem/,
        'zapewnia zgodność z prawem',
      ),
    fails: 'fraza:nie gwarantuje',
  },
  {
    id: 'brak-zastrzezenia-przelewy24',
    apply: (d) =>
      sub(
        d,
        'index.html',
        /Przelewy24\s+wymaga\s+kroku/,
        'Przelewy24 obsługujemy automatycznie, bez kroku',
      ),
    fails: 'fraza:Przelewy24 wymaga',
  },
  {
    id: 'znacznik-symulacji-znika',
    apply: (d) => {
      const t = readFileSync(join(d, 'index.html'), 'utf8');
      writeFileSync(join(d, 'index.html'), t.replaceAll('Symulacja', 'Przykład'));
    },
    fails: 'fraza:Symulacja',
  },
  {
    id: 'wersja-zmieniona',
    apply: (d) => {
      const t = readFileSync(join(d, 'index.html'), 'utf8');
      writeFileSync(join(d, 'index.html'), t.replaceAll('0.9.0', '1.0.0'));
    },
    fails: 'wersja:0.9.0',
  },
  {
    id: 'canonical-zmieniony',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<link rel="canonical" href="https://stonekeep.pl/" />',
        '<link rel="canonical" href="https://www.stonekeep.pl/" />',
      ),
    fails: 'head link canonical',
  },
  {
    id: 'brak-weryfikacji-google',
    apply: (d) =>
      sub(d, 'index.html', 'name="google-site-verification"', 'name="x-site-verification"'),
    fails: 'meta google-site-verification',
  },
  {
    id: 'og-image-zmieniony',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'content="https://stonekeep.pl/og-przekroj.png"',
        'content="https://stonekeep.pl/og.png"',
      ),
    fails: 'meta og:image',
  },
  {
    id: 'brak-json-ld',
    apply: (d) => sub(d, 'index.html', 'type="application/ld+json"', 'type="application/json"'),
    fails: 'JSON-LD',
  },
  {
    id: 'brak-pola-formularza',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<input id="f-email" name="email" type="email" autocomplete="email" required />',
        '<input id="f-email" name="mail" type="text" />',
      ),
    fails: 'form field f-email',
  },
  {
    id: 'inny-endpoint',
    apply: (d) =>
      sub(d, 'index.html', 'lambda-url.eu-north-1.on.aws', 'lambda-url.eu-north-1.example.invalid'),
    fails: 'site-config',
  },
  {
    id: 'brak-strony-polityki',
    apply: (d) => rmSync(join(d, 'polityka-prywatnosci.html')),
    fails: 'polityka-prywatnosci.html',
  },
  {
    id: 'drugi-h1',
    apply: (d) => sub(d, 'index.html', '<h2 class="tytul">', '<h1 class="tytul">'),
    fails: 'h1',
  },
  {
    id: 'krzaczki-zamiast-liter',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'Zgłoszenie służy wyłącznie',
        'ZgÅ\u0082oszenie sÅ\u0082uÅ¼y wyÅ\u0082Ä\u0085cznie',
      ),
    fails: 'kodowanie',
  },
  {
    id: 'brak-pliku-przykladu',
    apply: (d) => rmSync(join(d, 'przyklad', 'wynik.json')),
    fails: 'plik:przyklad/wynik.json',
  },
  {
    id: 'brak-kodu-do-kopiowania',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<code data-copy-src>npx @stonekeep/cli check</code',
        '<code>npx @stonekeep/cli check</code',
      ),
    fails: 'copy source',
  },
];

/** Mutants for the static test file (static.test.mjs run with STONEKEEP_SITE_DIST): the named test must fail. */
export const MUTANTY_TESTY = [
  {
    id: 'static-dwie-sekcje',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<h2 class="tytul">',
        '</div></section><section class="rozdzial-sceny"><div data-scena-kadr></div></section><section><h2 class="tytul">',
      ),
    test: 'exactly one section.rozdzial-sceny',
  },
  {
    id: 'static-start-z-canvas',
    apply: (d) => sub(d, 'index.html', 'data-render="still"', 'data-render="canvas"'),
    test: 'the state lives in data attributes',
  },
  {
    id: 'static-still-bez-picture',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<source media="(max-width: 700px)" srcset="makieta-still-tall.png" />',
        '',
      ),
    test: 'the still is a real picture',
  },
  {
    id: 'static-still-bez-wymiarow',
    apply: (d) => sub(d, 'index.html', 'width="1440" height="900" ', ''),
    test: 'the still is a real picture',
  },
  {
    id: 'static-canvas-bez-aria-hidden',
    apply: (d) =>
      sub(d, 'index.html', '<h2 class="tytul">', '<canvas hidden></canvas><h2 class="tytul">'),
    test: 'the canvas is decoration',
  },
  {
    id: 'static-branch-bez-aria-pressed',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'data-galaz-przycisk="usuniecie" aria-pressed="false"',
        'data-galaz-przycisk="usuniecie"',
      ),
    test: 'skip control and both branches',
  },
  {
    id: 'static-raport-bez-wierszy',
    apply: (d) => sub(d, 'index.html', /<p data-wiersz>[^<]*<\/p>/g, ''),
    test: 'the important text is HTML next to the effect',
  },
  {
    id: 'static-klasa-js-w-html',
    apply: (d) => sub(d, 'index.html', '<html lang="pl">', '<html lang="pl" class="js">'),
    test: 'the class "js" is set by a script',
  },
  {
    id: 'static-ukryte-w-html',
    apply: (d) => sub(d, 'index.html', '<h2 class="tytul">', '<h2 class="tytul" hidden>'),
    test: 'only script controls, form messages and the thank-you panel are hidden in the HTML',
  },
  {
    id: 'static-landmark-duplikat',
    apply: (d) =>
      sub(
        d,
        'index.html',
        'role="region" aria-label="Tabela: kto co robi">',
        'role="region" aria-labelledby="zakres-h">',
      ),
    test: 'every landmark that has the same role has a different name',
  },
  {
    id: 'static-brak-symulacji-w-rozdziale',
    apply: (d) => sub(d, 'index.html', 'Symulacja na danych syntetycznych.', 'Dane syntetyczne.'),
    test: '„Symulacja” is visible text inside the chapter',
  },
  {
    id: 'static-brak-h1-tekstu',
    apply: (d) =>
      sub(
        d,
        'index.html',
        '<span>trafiają</span> <span>dane?</span></h1>',
        '<span>są</span> <span>dane?</span></h1>',
      ),
    test: 'first frame: the title is real text',
  },
  {
    id: 'static-brak-id-formularza',
    apply: (d) => sub(d, 'index.html', 'id="scopeChips"', 'id="scopeChips2"'),
    test: 'form ids',
  },
];
