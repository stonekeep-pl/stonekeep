// The parts that every page beside the home page shares: head, header, footer. The style is wspolne.css, the same file that the
// home page uses. The header and the footer are the ones of index.html, word for word (podstrony.test.mjs compares them); only
// their links lead back to the home page.
import { readFileSync } from 'node:fs';

export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** 2026-12-28 in words. */
const MIESIACE = [
  'stycznia',
  'lutego',
  'marca',
  'kwietnia',
  'maja',
  'czerwca',
  'lipca',
  'sierpnia',
  'września',
  'października',
  'listopada',
  'grudnia',
];
export const data = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MIESIACE[m - 1]} ${y}`;
};

const wytnij = (od, po) => {
  const s = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const i = s.indexOf(od);
  const k = s.indexOf(po, i);
  if (i < 0 || k < 0) throw new Error(`index.html: ${od} ... ${po} not found`);
  return s.slice(i, k + po.length);
};

/** The header of the home page; its links to a section lead there from anywhere. */
export const naglowek = () =>
  `<a class="skip" href="#tresc">Przejdź do treści</a>\n    ${wytnij('<header class="gora"', '</header>').replace(
    /href="#(\w[\w-]*)"/g,
    (_, id) => (id === 'top' ? 'href="./"' : `href="./#${id}"`),
  )}`;
export const stopka = () => wytnij('<footer class="dol">', '</footer>');

/** Where one is: the way back, then this page. `srodek` is a page between, [address, name]. */
export const okruchy = (tu, srodek) =>
  `<p class="okruchy"><a href="./">Strona główna</a> / ${srodek ? `<a href="${srodek[0]}">${srodek[1]}</a> / ` : ''}${tu}</p>`;

const plik = (f) =>
  readFileSync(new URL(f, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
/** The shared sheet as a file, the few rules of the page itself inside it. */
export const styl = (nazwa) =>
  `<link rel="stylesheet" href="wspolne.css" />\n    <style>${plik(`./${nazwa}.css`)}</style>`;

/** The picture of a shared link: its own for the pages that people send, one for all others. File and what it shows. */
const OBRAZY = {
  'sprawdz-projekt.html': [
    'og-sprawdz.png',
    'Tytuł „Sprawdź swój projekt”. Trzy pola, które wyglądają na dane osobowe, z plikiem i linią: users.email, users.full_name, users.pesel.',
  ],
  'usuwanie-danych-postgresql.html': [
    'og-usuwanie.png',
    'Tytuł „Jak usunąć dane osoby z PostgreSQL i to sprawdzić”. Niżej fragment porównania: komentarz usunięty, faktura przed i po, bez numeru osoby.',
  ],
  'kopie-zapasowe-usuwanie-danych.html': [
    'og-kopie.png',
    'Tytuł „Usunięta osoba wraca z kopii zapasowej”. Po usunięciu w bazie są Ewa Klon i Piotr Jesion, po odtworzeniu kopii znów także Marta Wierzba.',
  ],
  'ankieta-klienta-usuwanie-danych.html': [
    'og-ankieta.png',
    'Pytanie „Klient pyta w ankiecie, jak usuwają Państwo dane. Co odpisać?”. Niżej cztery punkty: co znika z bazy, co zostaje i dlaczego, co z kopiami zapasowymi, jak sprawdzono wynik.',
  ],
  'test-odtworzenia-kopii.html': [
    'og-test-kopii.png',
    'Tytuł „Protokół testu odtworzenia kopii zapasowej: wzór”. Trzy pola z przykładu: czas 5,0 s, zgodna zawartość 1 430 000 wierszy, powrotu usuniętych osób nie sprawdzono.',
  ],
};
const OBRAZ = [
  'og-wspolny.png',
  'Tytuł „Co usunięto, co zostało i kto to sprawdził”. Fragment protokołu: 11 wierszy w 6 tabelach, zostaje 1 faktura, różnice sprawdził administrator systemów.',
];

/** What every page says about itself besides its title: icons, the picture of a shared link, the colour of the bar. */
export const znaki = (sciezka, typ = 'website', [obraz, slowa] = OBRAZY[sciezka] ?? OBRAZ) => `<meta name="theme-color" content="#24231f" />
    <meta property="og:type" content="${typ}" />
    <meta property="og:locale" content="pl_PL" />
    <meta property="og:site_name" content="Stonekeep" />
    <!--if:siteUrl--><link rel="canonical" href="{{siteUrl}}/${sciezka}" />
    <meta property="og:url" content="{{siteUrl}}/${sciezka}" />
    <meta property="og:image" content="{{siteUrl}}/${obraz}" /><!--/if:siteUrl-->
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${slowa}" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="znak.svg" type="image/svg+xml" />
    <link rel="icon" href="znak-192.png" type="image/png" sizes="192x192" />
    <link rel="apple-touch-icon" href="znak-180.png" />
    <link rel="manifest" href="znak.webmanifest" />`;

export const glowa = ({ tytul, ogTytul, opis, sciezka, ogOpis, typ }) => `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(tytul)}</title>
<meta name="description" content="${esc(opis)}">
<meta property="og:title" content="${esc(ogTytul ?? tytul)}">
<meta property="og:description" content="${esc(ogOpis ?? opis)}">
    ${znaki(sciezka, typ)}
`;
