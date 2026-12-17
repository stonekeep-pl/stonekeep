// Strona próbna do testów skryptu dolnej strony: prawdziwe fragmenty z dol/dane/fragmenty, prawdziwy main.js, minimalny CSS umowy.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const F = (n) => readFileSync(join(SITE, 'dol', 'dane', 'fragmenty', n + '.html'), 'utf8');
const rzad = (pole, otw) => `<details data-klin-rzad data-pole="${pole}" ${otw ? 'open' : ''}><summary>${pole}</summary><div class="klin-tresc"><p>Wnętrze wiersza ${pole}.</p></div></details>`;
const faq = (i) => `<details data-klin-rzad ${i === 0 ? 'open' : ''}><summary>Pytanie ${i}</summary><div class="klin-tresc"><p>Odpowiedź ${i}.</p></div></details>`;
const POLA = ['users.pesel', 'users.email', 'users.full_name', 'orders.delivery_address'];
const ZD = ['alarm', 'stwierdzone', 'zakres', 'szkic', 'decyzja'];
const OP = ['skan', 'instalacja', 'baza', 'ai', 'ai-offline'];

export function probkaRef() {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>ref</title><style>[hidden]{display:none!important}</style></head><body><nav id="nav"><button id="navToggle" type="button">Menu</button><div id="navLinks"></div></nav><form id="demoForm" hidden><input id="f-name"><input id="f-email"><input id="f-consent" type="checkbox"><p id="formMsg"></p><button id="demoSubmit" type="submit">x</button></form><div id="formDone" hidden><i id="formDoneTitle"></i><i id="formDoneText"></i></div><main>${F('ref-live')}${F('ref-polecenia')}${F('projekt')}</main><script>window.STONEKEEP_SITE={}</script><script src="main.js"></script><script type="module" src="dol/dol.js"></script></body></html>`;
}

export function probka({ bezDol = false } = {}) {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>próbka dolnej strony</title>
<style>
[hidden]{display:none!important}
html[data-dol=gotowe] [data-aktywny=nie]:not([data-panel^="etap:"]){display:none}
html[data-dol=gotowe] [data-dol-slady] [data-slad-stan=nie]{display:none}
.sr{position:absolute;left:-9999px}pre{overflow:auto}.l[data-swiec=tak]{background:#cf0;color:#000}[data-podswietl=tak]{outline:2px solid #080}
[data-klin-stan=zamyka] .klin-tresc,[data-klin-stan=otwiera] .klin-tresc{opacity:.5}
body{font:16px system-ui;max-width:60rem;margin:auto;padding:1rem}</style></head><body>
<nav id="nav"><button id="navToggle" type="button">Menu</button><div id="navLinks"></div></nav>
<main>
<section id="raport" data-klin="raport"><h2>Raport</h2>${POLA.map((p, i) => rzad(p, i === 0)).join('')}</section>
<section id="funkcje"><h2>Co robi Stonekeep</h2>${F('sciezka-wybor')}${F('sciezka')}</section>
<section id="zakres"><h2>Kto co robi</h2>${F('kto-co-wybor')}${F('kto-co')}</section>
<section id="naruszenie" data-dol-plotno><h2>Gdy dojdzie do naruszenia</h2>${F('naruszenie-wybor')}${ZD.map((z) => `<div data-panel="zdarzenie:${z}">${F('naruszenie-' + z)}</div>`).join('')}</section>
<section id="bezpieczenstwo"><h2>Co zostaje u Ciebie</h2>${F('granica-lokalnie')}${F('granica-wybor')}${OP.map((o) => `<div data-panel="operacja:${o}">${F('granica-' + o)}</div>`).join('')}</section>
<section id="start"><h2>Trzy polecenia, bez konta</h2>${F('polecenia-podpis')}${F('projekt')}${F('polecenia-wybor')}${['init', 'porady', 'check'].map((c) => `<div class="wiersz" data-krok-polecenie="${c}"><code data-copy-src>npx @stonekeep/cli ${c}</code><button type="button" data-copy>Kopiuj</button></div>`).join('')}<div class="plyta">${F('polecenia-plyta')}</div><div class="skutki-wszystkie">${F('polecenia-skutki-init')}${F('polecenia-skutki-porady')}${F('polecenia-skutki-check')}</div></section>
<section id="faq" data-klin="faq"><h2>FAQ</h2>${[0, 1, 2].map(faq).join('')}</section>
<section id="demo" data-dol-formularz><h2>Demo</h2>
<form id="demoForm" novalidate>
<p><label for="f-name">Imię</label><input id="f-name" name="name"></p>
<p><label for="f-email">E-mail</label><input id="f-email" name="email" type="email"></p>
<div class="hp" aria-hidden="true"><input id="f-hp" name="website" tabindex="-1" autocomplete="off"></div>
<p><label for="f-company">Firma</label><input id="f-company" name="company"></p>
<fieldset><legend>Zespół</legend><label><input type="radio" name="size" value="Tylko ja" checked>Tylko ja</label><label><input type="radio" name="size" value="2–5 osób">2–5</label></fieldset>
<details class="wiecej"><summary>Zakres i wiadomość</summary><div id="scopeChips">${['wnioski:Wnioski osób', 'wycieki:Wycieki', 'dokumenty:Dokumenty', 'rejestr:Rejestr czynności', 'uslugi:Usługi zewnętrzne', 'zgody:Zgody'].map((x) => { const [v, t] = x.split(':'); return `<label data-zakres="${v}"><input type="checkbox" value="${v}"><span>${t}</span></label>`; }).join('')}</div><textarea id="f-msg"></textarea></details>
<p><label><input id="f-consent" type="checkbox"> Zgoda</label></p><button type="submit" id="demoSubmit">Umów demo</button><p id="formMsg" role="status"></p></form>
<div id="formDone" hidden tabindex="-1"><h3 id="formDoneTitle"></h3><p id="formDoneText"></p></div></section>
<ul data-dol-slady-miejsce></ul>
<p class="sr" role="status" aria-live="polite" data-dol-live></p>
</main>
<script>window.STONEKEEP_SITE={demoEndpoint:'https://formularz.invalid/zgloszenie',contactEmail:'kontakt@example.test'}</script>
<script src="main.js"></script>
${bezDol ? '' : '<script type="module" src="dol/dol.js"></script>'}
</body></html>`;
}
