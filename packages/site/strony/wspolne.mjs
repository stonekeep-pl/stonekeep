// Wspólne elementy dwóch lekkich stron (raport-przykladowy.html, sprawdz-projekt.html): CSS, nagłówek, stopka.
// Bez sceny, bez zewnętrznych zasobów poza lokalnymi czcionkami. Tekst: język polski, szablon render.mjs.
import { readFileSync } from 'node:fs';

export const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

export const css = `
@font-face{font-family:Jost;font-display:swap;font-weight:100 900;src:url(fonts/jost-latin-ext-wght-normal.woff2) format('woff2-variations');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+2020,U+20A0-20AB,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:Jost;font-display:swap;font-weight:100 900;src:url(fonts/jost-latin-wght-normal.woff2) format('woff2-variations');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215}
:root{--papier:#ece8df;--kreda:#f5f2ea;--tusz:#111517;--grafit:#1b2124;--blada:#4b4e46;--limonka:#c8f560;--rdza:#9c2b1a;--m:clamp(1.25rem,3.333vw,6rem);--hh:3.5rem;--mono:ui-monospace,'Cascadia Mono','SF Mono',Menlo,Consolas,monospace}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--papier);color:var(--tusz);font-size:clamp(17px,15.6px + .16vw,21px);-webkit-text-size-adjust:100%;scroll-padding-top:5rem}
body{font-family:Jost,'Century Gothic',sans-serif;font-size:1.0625rem;line-height:1.55;background:linear-gradient(180deg,var(--kreda),var(--papier) 32rem)}
a{color:inherit;text-underline-offset:.25em;text-decoration-thickness:1px}a:hover{text-decoration-thickness:2px}
ul,ol{list-style:none}
code,pre{font-family:var(--mono)}code{font-size:max(17px,.9em)}
:focus-visible{outline:3px solid var(--tusz);outline-offset:3px;border-radius:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip{position:absolute;left:.5rem;top:-4rem;background:var(--tusz);color:var(--kreda);padding:.6rem 1rem;z-index:20}.skip:focus{top:.5rem}
.rama{width:min(100% - 2*var(--m),84rem);margin-inline:auto}
/* nagłówek: znak, dwie drogi, menu */
.glowa{display:flex;align-items:center;justify-content:space-between;gap:1rem;height:var(--hh);padding-inline:var(--m);position:sticky;top:0;z-index:30;background:var(--papier);color:var(--tusz)}
.znak{font-weight:600;font-size:1.18rem;letter-spacing:-.01em;text-decoration:none}
.drogi{display:flex;align-items:center;gap:1.6rem;margin-left:auto}
.drogi a{text-decoration:none;font-size:1.0625rem;padding:.5rem 0;border-bottom:1px solid transparent}.drogi a:hover,.drogi a[aria-current]{border-bottom-color:var(--tusz)}
.menu{position:relative}.menu summary{cursor:pointer;list-style:none;font-weight:500;padding:.5rem 0;min-height:2.75rem;display:flex;align-items:center}.menu summary::-webkit-details-marker{display:none}
.menu nav{position:absolute;right:0;top:100%;background:var(--kreda);padding:1rem 1.6rem;min-width:14rem;box-shadow:0 18px 40px -20px #1115178c}
.menu li a{display:block;padding:.45rem 0;text-decoration:none}.menu li a:hover{text-decoration:underline}
@media (max-width:40em){.drogi a{display:none}.drogi{gap:0}}
/* pierwszy ekran */
.hero{padding:clamp(1.5rem,4vw,4.5rem) 0 clamp(2rem,4vw,4rem)}
.kicker{font-size:max(17px,.82rem);letter-spacing:0;color:var(--blada);font-weight:500}
h1,h2,h3{font-weight:500;letter-spacing:-.018em;line-height:1.06;text-wrap:balance}
h1{font-size:clamp(2.1rem,1rem + 4.2vw,4.8rem);margin:.5rem 0 1rem}
h2{font-size:clamp(1.6rem,1rem + 1.6vw,2.7rem);margin-bottom:1rem}
h3{font-size:1.25rem;line-height:1.25;letter-spacing:-.005em}
.lead{font-size:1.2rem;max-width:34rem}
.p{max-width:36rem}.p+.p{margin-top:.8rem}
.mala{font-size:max(17px,.95rem);color:var(--blada)}
.przycisk{display:inline-flex;align-items:center;justify-content:center;min-height:3.2rem;padding:0 1.6rem;background:var(--tusz);color:var(--papier);text-decoration:none;border:0;border-radius:0;font:500 1.0625rem Jost,sans-serif;cursor:pointer}
.przycisk:hover{background:#2a3134}
/* the press, the same as on the first page: a step down and darker, never lime */
.przycisk:active{background:#000}:is(summary,.menu a):active{opacity:.68}a:active{text-decoration-thickness:3px}
@media (prefers-reduced-motion:no-preference){:is(.przycisk,summary):active{translate:0 2px}}
.przycisk.wybrany{background:var(--limonka);color:var(--tusz)}.przycisk.wybrany:hover{background:#d6ff7a}
/* płyta: dwie drogi klienta jako dwie połowy jednego kamienia (ta sama co w przekroj.css) */
.plyta{--pol-l:polygon(0 0,calc(100% - 4.7px) 0%,calc(100% - 5.9px) 12.8%,calc(100% - 10.7px) 26.9%,calc(100% - 10.2px) 31.4%,calc(100% - 13px) 37.2%,calc(100% - 15.3px) 56.5%,calc(100% - 11.5px) 64.8%,calc(100% - 12.5px) 71.1%,calc(100% - 8.8px) 79.3%,calc(100% - 10.2px) 85.5%,calc(100% - 9.8px) 100%,0 100%);--pol-p:polygon(15.9px 0%,14.4px 12.8%,9.3px 26.9%,9.7px 31.4%,6.7px 37.2%,4.1px 56.5%,7.7px 64.8%,6.5px 71.1%,10.1px 79.3%,8.5px 85.5%,8.6px 100%,100% 100%,100% 0);--pol-g:polygon(0 0,100% 0,100% calc(100% - 9.8px),93.1% calc(100% - 9.2px),85.5% calc(100% - 10.2px),79.3% calc(100% - 8.7px),71.1% calc(100% - 12.5px),64.8% calc(100% - 11.5px),56.5% calc(100% - 15.2px),51.7% calc(100% - 13.8px),37.2% calc(100% - 13px),31.4% calc(100% - 10.2px),26.9% calc(100% - 10.6px),20% calc(100% - 7.6px),12.8% calc(100% - 5.8px),9.3% calc(100% - 6.3px),2.8% calc(100% - 4.7px),0% calc(100% - 4.6px));--pol-d:polygon(0% 15.8px,2.8% 15.6px,9.3% 13.9px,12.8% 14.3px,20% 12.4px,26.9% 9.2px,31.4% 9.6px,37.2% 6.7px,51.7% 5.6px,56.5% 4px,64.8% 7.6px,71.1% 6.5px,79.3% 10.1px,85.5% 8.5px,93.1% 9.3px,100% 8.6px,100% 100%,0 100%);--kamien-plyty:var(--tusz);position:relative;isolation:isolate;display:grid;grid-template-columns:1fr 1fr;width:max-content;max-width:100%}
.plyta>*{position:relative;display:grid;place-items:center;min-height:56px;padding:0 1.5em;color:var(--papier);font:500 1.0625rem/1.1 Jost,sans-serif;text-decoration:none;white-space:nowrap}
.plyta>*::before{content:'';position:absolute;z-index:-1;inset:0 -8px 0 0;background:var(--kamien-plyty);clip-path:var(--pol-l);transition:translate .4s cubic-bezier(.16,.9,.24,1)}
.plyta>*+*::before{inset:0 0 0 -8px;clip-path:var(--pol-p)}
.plyta::before{content:'';position:absolute;z-index:-2;inset:1px calc(50% - 15px);background:var(--limonka);opacity:0;transition:opacity .3s}
.plyta:has(>:hover)::before,.plyta:has(>:focus-visible)::before,.kamien .plyta::before{opacity:1}
.plyta>:is(:hover,:focus-visible)::before{translate:-3px 0}.plyta>*+:is(:hover,:focus-visible)::before{translate:3px 0}
.kamien .plyta{--kamien-plyty:var(--papier)}.kamien .plyta>*{color:var(--tusz)}
@media (max-width:40em){.plyta{grid-template-columns:1fr;width:auto}.plyta::before{inset:calc(50% - 15px) 1px}.plyta>*::before{inset:0 0 -8px;clip-path:var(--pol-g)}.plyta>*+*::before{inset:-8px 0 0;clip-path:var(--pol-d)}.plyta>:is(:hover,:focus-visible)::before{translate:0 -2px}.plyta>*+:is(:hover,:focus-visible)::before{translate:0 2px}}
@media (forced-colors:active){.plyta>*{border:1px solid}}
.link{font-weight:500}
p,li,td{text-wrap:pretty}.kicker{text-wrap:balance}
.sekcja{padding:clamp(2.2rem,4vw,4.5rem) 0}
/* kamień: ciemna płaszczyzna zamiast karty */
.kamien{background:var(--grafit);color:var(--kreda);padding:clamp(2.5rem,6vw,6rem) 0;position:relative;overflow:hidden}
.kamien .mala{color:#c9c9bf}
.kamien :focus-visible{outline-color:var(--kreda)}
.kamien::before{content:'';position:absolute;inset:0;background:linear-gradient(115deg,transparent 55%,#ffffff0d 55.2%,transparent 70%);pointer-events:none}
.stopka{padding:2.5rem var(--m) 3rem;color:var(--blada);font-size:max(17px,.95rem)}
.stopka nav{display:flex;flex-wrap:wrap;gap:.4rem 1.6rem;margin-bottom:.8rem}
/* a finger: every link outside a sentence is 44 px high, and a link inside one is easier to hit without moving the lines */
@media (pointer:coarse),(max-width:63.99em){:is(.znak,.stopka nav a,.linki a){display:inline-flex;align-items:center;min-height:2.75rem}.menu li a{min-height:2.75rem}.stopka nav{row-gap:0}.linki{row-gap:0!important}:is(p,li) a:not(.przycisk){padding-block:.68rem}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
`;

/** The style of one of the two pages: the shared base, the shared stone, its own file; comments stay in the source. */
const plik = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n').trim();
export const styl = (strona) => `<style>${css.replace(/\/\*[\s\S]*?\*\//g, '')}${strona === 'kontakt' ? '' : plik('./kamien.css')}\n${strona === 'sprawdz' ? plik('./ref.css') : ''}${plik(`./${strona}.css`)}\n</style>`;

export const naglowek = (biezaca = '') => `
<a class="skip" href="#tresc">Przejdź do treści</a>
<header class="glowa">
  <a class="znak" href="./">Stonekeep</a>
  <nav class="drogi" aria-label="Dwie drogi">
    <a href="raport-przykladowy.html"${biezaca === 'raport' ? ' aria-current="page"' : ''}>Przykładowy raport</a>
    <a href="sprawdz-projekt.html"${biezaca === 'sprawdz' ? ' aria-current="page"' : ''}>Sprawdź projekt</a>
  </nav>
  <details class="menu" id="menu">
    <summary>Menu</summary>
    <nav aria-label="Sekcje, menu">
      <ul>
        <li><a href="raport-przykladowy.html">Przykładowy raport</a></li>
        <li><a href="sprawdz-projekt.html">Sprawdź swój projekt</a></li>
        <li><a href="./#funkcje">Narzędzia</a></li>
        <li><a href="./#cennik">Cennik</a></li>
        <li><a href="./#faq">FAQ</a></li>
        <!--if:links.github--><li><a href="{{links.github}}" rel="noopener">GitHub</a></li><!--/if:links.github-->
        <li><a href="./#demo">Umów demo</a></li>
      </ul>
    </nav>
  </details>
</header>`;

export const stopka = () => `
<footer class="stopka">
  <nav aria-label="Stopka">
    <a href="polityka-prywatnosci.html">Polityka prywatności</a>
    <a href="./">Strona główna</a>
    <!--if:links.github--><a href="{{links.github}}" rel="noopener">GitHub</a><!--/if:links.github-->
    <!--if:contactEmail--><a href="mailto:{{contactEmail}}">{{contactEmail}}</a><!--/if:contactEmail-->
  </nav>
  <p>Stonekeep pomaga wypełniać obowiązki RODO, ale nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej. Bez plików cookie.</p>
</footer>
<script>
document.addEventListener('touchstart',function(){},{passive:true});/* iOS shows :active only then */
(function(){var m=document.getElementById('menu');if(!m)return;document.addEventListener('keydown',function(e){if(e.key==='Escape'&&m.open){m.open=false;m.querySelector('summary').focus()}});m.addEventListener('click',function(e){if(e.target.closest('a'))m.open=false})})();
</script>`;

export const glowa = ({ tytul, opis, sciezka, ogOpis }) => `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(tytul)}</title>
<meta name="description" content="${esc(opis)}">
<meta name="theme-color" content="#ece8df">
<!--if:siteUrl--><link rel="canonical" href="{{siteUrl}}/${sciezka}"><!--/if:siteUrl-->
<meta property="og:type" content="website">
<meta property="og:locale" content="pl_PL">
<meta property="og:site_name" content="Stonekeep">
<meta property="og:title" content="${esc(tytul)}">
<meta property="og:description" content="${esc(ogOpis ?? opis)}">
<!--if:siteUrl--><meta property="og:url" content="{{siteUrl}}/${sciezka}"><meta property="og:image" content="{{siteUrl}}/og-przekroj.png"><!--/if:siteUrl-->
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="znak.svg" type="image/svg+xml">
<link rel="icon" href="znak-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="znak-180.png">
<link rel="manifest" href="znak.webmanifest">
<link rel="preload" href="fonts/jost-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
`;
