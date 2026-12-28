// The parts that every page beside the home page shares: head, header, footer. The style is wspolne.css, the same file that the
// home page uses. The header and the footer are the ones of index.html, word for word (podstrony.test.mjs compares them); only
// their links lead back to the home page.
import { readFileSync } from 'node:fs';

export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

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

/** What the shared picture shows, in the words of the home page. */
const ALT = /property="og:image:alt"\s+content="([^"]*)"/.exec(wytnij('<head>', '</head>'))[1];

/** What every page says about itself besides its title: icons, the picture of a shared link, the colour of the bar. */
export const znaki = (sciezka) => `<meta name="theme-color" content="#24231f" />
    <meta property="og:type" content="website" />
    <meta property="og:locale" content="pl_PL" />
    <meta property="og:site_name" content="Stonekeep" />
    <!--if:siteUrl--><link rel="canonical" href="{{siteUrl}}/${sciezka}" />
    <meta property="og:url" content="{{siteUrl}}/${sciezka}" />
    <meta property="og:image" content="{{siteUrl}}/og-baza.png" /><!--/if:siteUrl-->
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${ALT}" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="znak.svg" type="image/svg+xml" />
    <link rel="icon" href="znak-192.png" type="image/png" sizes="192x192" />
    <link rel="apple-touch-icon" href="znak-180.png" />
    <link rel="manifest" href="znak.webmanifest" />`;

export const glowa = ({ tytul, opis, sciezka, ogOpis }) => `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(tytul)}</title>
<meta name="description" content="${esc(opis)}">
<meta property="og:title" content="${esc(tytul)}">
<meta property="og:description" content="${esc(ogOpis ?? opis)}">
    ${znaki(sciezka)}
`;
