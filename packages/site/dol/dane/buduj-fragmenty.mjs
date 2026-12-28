// Składa fragmenty HTML dolnej strony z dane/*.json (dane z nagrania wersji 0.9.0, nagraj.mjs w scratchpad/V3/produkt).
// Użycie: node dol/dane/buduj-fragmenty.mjs   (z katalogu strona/)  -> dol/dane/fragmenty/*.html, INDEKS.md, ../powiazania.js
// Atrybuty: dol/ATRYBUTY.md. Wyjść poleceń nie przepisujemy: idą dosłownie z terminal.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TU = dirname(fileURLToPath(import.meta.url));
const OUT = join(TU, 'fragmenty');
mkdirSync(OUT, { recursive: true });
const D = (n) => JSON.parse(readFileSync(join(TU, n), 'utf8'));
const nagranie = D('nagranie.json'), terminal = D('terminal.json'), sciezka = D('sciezka-pola.json'), ktoCo = D('kto-co.json'),
  naruszenie = D('naruszenie.json'), granica = D('granica.json'), formularz = D('formularz.json');

const e = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const kropka = (x) => (/[.!?…:)]$/.test(x) ? x : x + '.');
const bezDowodu = (x) => kropka(String(x).replace(/:? ?w zapisie straży[^.]*\.?/i, '').replace(/\s+$/, ''));
const li = (arr) => `<ul>${arr.map((x) => `<li>${e(bezDowodu(x))}</li>`).join('')}</ul>`;
const POLA = sciezka.pola.map((p) => p.id);
const wyjsciaNazwy = new Map();
const zapisz = (nazwa, tresc) => { wyjsciaNazwy.set(nazwa, tresc.length); writeFileSync(join(OUT, nazwa + '.html'), tresc + '\n'); };

const pole = (t) => POLA.find((p) => t.includes(p));
function pre(lines, aria) {
  return `<pre tabindex="0" aria-label="${e(aria)}"><code>${lines.map((l, i) => { const p = pole(l.t); return `<span class="l${l.s === 'err' ? ' err' : ''}" data-l="${i}"${p ? ` data-pole="${p}"` : ''}>${e(l.t)}</span>`; }).join('\n')}</code></pre>`;
}
const wybor = (klucz, legenda, opcje) =>
  `<fieldset data-js-tylko hidden data-wybor="${klucz}"><legend>${e(legenda)}</legend>${opcje.map(([v, t, s], i) => `<label data-opcja="${klucz}:${v}"><input type="radio" name="${klucz}" value="${e(v)}"${i === 0 ? ' checked' : ''}${Object.entries(s ?? {}).map(([a, b]) => ` data-s-${a}="${e(b)}"`).join('')}><span>${e(t).replace(/ ([aiouwz]) /gi, ' $1&nbsp;')}</span><i data-slad="${klucz}:${v}" aria-hidden="true"></i></label>`).join('\n')}</fieldset>`;

// ---------- sciezka ----------
// Co robi: jedna linia na etap, tylko to, co zmienia decyzję odwiedzającego. Pełna ścieżka pola zostaje w danych (sciezka-pola.json).
function sciezkaPola(p) {
  const z = p.etapy.znajdz, w = p.etapy.wykonaj, s = p.etapy.slad;
  const linia = z.wyjscia.flatMap((x) => x.linie).find((l) => l.includes(p.id) && !l.includes('  migrations/') === false) ?? z.wyjscia.flatMap((x) => x.linie).find((l) => l.includes(p.id));
  return `<div class="sciezka" data-panel="pole:${p.id}" data-pole="${p.id}">
<div class="pasmo" data-panel="etap:znajdz"><pre tabindex="0" aria-label="Wyjście polecenia"><code><span class="l" data-pole="${p.id}">${e(linia.trim())}</span></code></pre></div>
<div class="pasmo" data-panel="etap:wykonaj"><p>${e(w.zostaje[0])}</p></div>
<div class="pasmo" data-panel="etap:slad"><p>${e(s.zostaje[1])}</p></div>
</div>`;
}
zapisz('sciezka-wybor', wybor('pole', 'Które pole pokazać', POLA.map((id) => [id, id])) + '\n' + wybor('etap', 'Który krok pokazać', [['znajdz', 'Znajdź'], ['wykonaj', 'Wykonaj'], ['slad', 'Zostaw ślad']]));
zapisz('sciezka', sciezka.pola.map(sciezkaPola).join('\n'));

// ---------- kto-co ----------
// zasięg lampy: z poziomu „Program robi sam” w tabeli strony: baza = plan, eksport, usunięcie i wyczyszczenie danych (głęboko);
// Przelewy24 = tylko sprawdzenie dostępu (płytko); reszta pośrodku.
const ZASIEG = { baza: '4', 'nowe-pole': '3', stripe: '3', 'mailchimp-auth0': '3', payu: '2', faktury: '2', naruszenie: '2', przelewy24: '1' };
const poz = Object.fromEntries(ktoCo.poziomy.map((p) => [p.id, p.nazwa]));
zapisz('kto-co-wybor', wybor('sprawa', 'Sprawa', ktoCo.sprawy.map((s) => [s.id, s.nazwa, { zasieg: ZASIEG[s.id] }])));
zapisz('kto-co', ktoCo.sprawy.map((s) => `<article class="sprawa" data-panel="sprawa:${s.id}" data-zasieg="${ZASIEG[s.id]}"><h3>${e(s.nazwa)}</h3>
<ol class="poziomy">${['auto', 'czlowiek', 'poza'].map((k) => `<li class="m-${k}" data-poziom="${k}"><b>${e(poz[k])}</b> ${e(s.poziomy[k])}</li>`).join('')}</ol>${s.uwaga ? `<p class="uwaga"><b>Uwaga.</b> ${e(s.uwaga)}</p>` : ''}</article>`).join('\n'));

// ---------- naruszenie ----------
// pełne godziny od potwierdzenia naruszenia (10:05): kadr zastępczy tarczy = floor(h/12); to wyjaśnienie, nie licznik
const PO = { alarm: 0, stwierdzone: 0, zakres: 0, szkic: 0, decyzja: 1 };
zapisz('naruszenie-wybor', wybor('zdarzenie', 'Zdarzenie', naruszenie.zdarzenia.map((z) => [z.id, `${z.czas} ${z.id}`, { godzina: z.czas, 'po-godzinach': String(PO[z.id]) }])));
// Prawa kolumna: jedna prosta polska linia ze szkicu zgłoszenia (zgloszenie-uodo.md z nagrania), bez markdownu, angielskiego i dat ISO.
// Brak takiej linii (stwierdzone: termin jest tylko jako data ISO; decyzja: to szablon rejestru, nie szkic): bez kolumny.
const szkicMd = nagranie.zgloszenie;
const bezMd = (s) => s.replace(/\*\*/g, '').replace(/^[-#\s]+/, '').trim();
const wiersz = (prefiks) => bezMd(szkicMd.split('\n').find((l) => bezMd(l).startsWith(prefiks)));
export const LINIE_SZKICU = {
  zakres: [wiersz('Przybliżona liczba osób, których dane dotyczą')],
  szkic: [bezMd(szkicMd.split('\n').find((l) => l.startsWith('**Wysokie ryzyko.**'))).split('. ').slice(0, 2).join('. ').replace(/\.?$/, '.')],
};
for (const z of naruszenie.zdarzenia) {
  const l = LINIE_SZKICU[z.id];
  zapisz('naruszenie-' + z.id, l ? `<div class="artefakt" data-zdarzenie-artefakt="${z.id}" data-godzina="${z.czas}"><p class="plik">Ze szkicu zgłoszenia</p><p class="art">${e(l.join(' '))}</p></div>` : '');
}

// ---------- granica ----------
const GRANICA = { skan: 'zamknieta', 'ai-offline': 'zamknieta', instalacja: 'wejscie', ai: 'wyjscie', baza: 'oba' };
const KIER = { out: 'Wychodzi', in: 'Przychodzi' };
zapisz('granica-wybor', wybor('operacja', 'Operacja', granica.operacje.map((o) => [o.id, o.nazwa, { przeplywy: String(o.przeplywy.length), granica: GRANICA[o.id] }])));
for (const o of granica.operacje) {
  zapisz('granica-' + o.id, o.przeplywy.length ? `<ul class="wstegi" data-przeplywy="${o.przeplywy.length}">${o.przeplywy.map((p) => `<li data-wstega data-kierunek="${p.kierunek}"><b>${KIER[p.kierunek]}</b> <span class="dane">${e(p.dane)}</span> <span class="cel">${e(p.cel)}</span></li>`).join('')}</ul>` : '');
}
zapisz('granica-lokalnie', '');

// ---------- polecenia ----------
function scen(p, sc) {
  const k = (p.kody.find((x) => x.kod === sc.kod) ?? { znaczenie: '' }).znaczenie;
  return `<section class="scenariusz" data-scenariusz="${e(sc.id)}">
<h4>${e(sc.warunek)}</h4>
${pre(sc.wyjscie, 'Zapis wyjścia: ' + sc.warunek)}
<p class="kod">Kod wyjścia: <b>${sc.kod}</b>${k ? '. ' + e(k) : ''}</p>
<ol class="objasnienia">${sc.objasnienia.map((o) => `<li data-objasnienie="${o.linia}" tabindex="0"><code>${e(sc.wyjscie[o.linia].t.trim())}</code> ${e(o.tekst)}</li>`).join('')}</ol>
<div class="przed-po"><div><p class="pod">Pliki przed</p><ul>${sc.przed.map((f) => `<li>${e(f)}</li>`).join('')}</ul></div>
<div><p class="pod">Pliki po</p><ul>${sc.po.map((f) => { const z = sc.zmiany; return `<li${z.dodane.includes(f) ? ' data-zmiana="nowy"' : z.zmienione.includes(f) ? ' data-zmiana="zmieniony"' : ''}>${e((z.dodane.includes(f) ? '+ ' : z.zmienione.includes(f) ? '~ ' : '') + f)}</li>`; }).join('')}</ul></div></div>
</section>`;
}
// delete i export bez numeru wersji pobrałyby dziś wydanie z błędem: przycisk wraca z następną wersją
const przyciskKopiuj = (p) => {
  const b = ' <button type="button" data-copy>Kopiuj</button>';
  return ['delete-plan', 'export'].includes(p.id) ? `<!--ifnot:release.pending-->${b}<!--/ifnot:release.pending-->` : b;
};
function polecenie(p) {
  return `<article class="polecenie" id="pol-${p.id}" data-panel="polecenie:${p.id}">
<h3>${p.nr ? p.nr + '. ' : ''}${e(p.tytul)}</h3>
<p>${e(p.co)}</p>
<div class="cmd"><code data-copy-src>${e(p.kopiuj)}</code>${przyciskKopiuj(p)}</div>
${p.uwaga ? `<p class="uwaga"><b>Uwaga.</b> ${e(p.uwaga)}</p>` : ''}
<dl class="skutki"><dt>Czyta</dt><dd>${li(p.czyta)}</dd><dt>Zapisuje</dt><dd>${li(p.zapisuje)}</dd><dt>Nigdy</dt><dd>${li(p.nigdy)}</dd>
<dt>Kody wyjścia</dt><dd><ul>${p.kody.map((k) => `<li><b>${k.kod}</b> ${e(k.znaczenie)}</li>`).join('')}</ul></dd></dl>
${p.plikWorkflow ? `<details><summary>Plik .github/workflows/stonekeep.yml, który zapisuje init</summary><pre tabindex="0"><code>${e(p.plikWorkflow)}</code></pre></details>` : ''}
${p.scenariusze.map((s) => scen(p, s)).join('\n')}
</article>`;
}
const trzy = terminal.polecenia.filter((p) => p.grupa === 'trzy'), pom = terminal.polecenia.filter((p) => p.grupa === 'sasiedzi');
zapisz('polecenia-wybor', wybor('polecenie', 'Które polecenie pokazać', [...trzy, ...pom, ...terminal.baza.polecenia].map((p) => [p.id, p.kopiuj.replace('npx @stonekeep/cli ', '')])));
// STRONA GŁÓWNA, „Trzy polecenia”: tylko init, porady, check. Polecenie, Kopiuj i zdanie stoją w index.html (zatwierdzone).
// Stąd tylko dla wybranego: Czyta / Zapisuje / Nigdy w jednej linii, znaczenie kodów wyjścia w jednej linii, dla init co się pojawia,
// i jedno nagranie na płycie z najwyżej czterema objaśnionymi liniami.
const HOME = { init: { sc: 'init', nigdy: [0, 1] }, porady: { sc: 'porady-1', nigdy: [0, 1] }, check: { sc: 'check-fail', nigdy: [1, 3] } };
const domowe = trzy.map((p) => ({ p, sc: p.scenariusze.find((s) => s.id === HOME[p.id].sc) }));
zapisz('polecenia-wybor', wybor('polecenie', 'Które polecenie pokazać', domowe.map(({ p }) => [p.id, p.kopiuj.replace('npx @stonekeep/cli ', '')])));
// Skutki: osobny fragment dla każdego z trzech poleceń, jeden div, dokładnie trzy krótkie linie; stoi pod swoim krokiem.
for (const { p } of domowe) {
  zapisz('polecenia-skutki-' + p.id, `<div class="skutki-polecenia" id="skutki-${p.id}" data-panel="polecenie:${p.id}"><dl class="skutki"><dt>Czyta</dt><dd>${e(p.czyta.map(kropka).join(' '))}</dd><dt>Zapisuje</dt><dd>${e(p.zapisuje.map((x) => x.replace(/ \(tylko gdy[^)]*\)/, '')).join(', '))}</dd><dt>Nigdy</dt><dd>${e(HOME[p.id].nigdy.map((i) => bezDowodu(p.nigdy[i])).join(' '))}</dd></dl></div>`);
}
// Płyta: skrót nagrania, do 15 linii z linią kodu wyjścia, nigdy nie ucięty w środku linii; bez objaśnień (te są w referencji).
// wybrane całe linie nagrania (każda <= 54 znaki, żeby nie zawijała się na płycie 22 px); init i porady po trzy linie, check dwie
const SKROT = { init: [0, 9, 12], porady: [0, 2, 7], check: [0, 1] };
zapisz('polecenia-plyta', domowe.map(({ p, sc }) => `<div class="plyta-polecenie" id="plyta-${p.id}" data-panel="polecenie:${p.id}"><section class="scenariusz" data-scenariusz="${e(sc.id)}">
<p class="skrot">Skrót wyjścia polecenia <code>${e(p.kopiuj.replace('npx @stonekeep/cli ', ''))}</code></p>
${pre(SKROT[p.id].map((i) => sc.wyjscie[i]), 'Skrót wyjścia: ' + p.kopiuj)}
<p class="kod">Kod wyjścia: <b>${sc.kod}</b></p></section></div>`).join('\n'));

// STRONA sprawdz-projekt.html: wszystko pozostałe jako spokojna referencja pod dwiema drogami, otwierana klinem (data-klin-rzad).
const PIERWSZY = { check: 'check-fail' };
const poleceniaWszystkie = [...trzy, ...pom, ...terminal.baza.polecenia].map((p) => PIERWSZY[p.id] ? { ...p, scenariusze: [p.scenariusze.find((s) => s.id === PIERWSZY[p.id]), ...p.scenariusze.filter((s) => s.id !== PIERWSZY[p.id])] } : p);
// Usuwanie i eksport z opublikowanej wersji: ostrzeżenie stoi przed ich wierszami, widoczne bez otwierania czegokolwiek.
const OSTRZEZENIE = `<!--if:release.pending--><p class="gdzie zle" id="nie-uzywac"><b>Poleceń delete i export z wersji {{release.current}} proszę nie używać.</b> Mogą objąć dane innych osób. <a href="https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q" rel="noopener">Opis błędu</a></p><!--/if:release.pending-->`;
zapisz('ref-polecenia', `<div class="ref">${poleceniaWszystkie.map((p) => `${p.id === 'delete-plan' ? OSTRZEZENIE : ''}<details class="ref-polecenie" id="ref-${p.id}" name="ref-polecenia"><summary><code>${e(p.kopiuj.replace('npx @stonekeep/cli ', ''))}</code> <span>${e(p.tytul)}</span></summary><div class="klin-tresc">${polecenie(p).replace(/ data-panel="polecenie:[^"]+"/, '')}</div></details>`).join('\n')}</div>`);
zapisz('ref-live', '<p class="sr" role="status" aria-live="polite" data-dol-live></p>');
zapisz('polecenia-podpis', `<p>${e(terminal.podpis)}</p>`);
zapisz('projekt', `<details class="projekt"><summary>Projekt przykładowy i jak go odtworzyć</summary><p>${e(terminal.projekt.opis)}</p>
${terminal.projekt.pliki.map((f) => `<p><code>${e(f.sciezka)}</code> (${e(f.kiedy)})</p><pre tabindex="0"><code>${e(f.tresc)}</code></pre>`).join('')}
<h3>bash</h3><pre tabindex="0"><code>${e(terminal.projekt.odtworz.bash)}</code></pre><h3>PowerShell</h3><pre tabindex="0"><code>${e(terminal.projekt.odtworz.powershell)}</code></pre></details>`);

// ---------- ślady ----------
zapisz('slady', ''); // ślady to tylko linie w zagłębieniu (html[data-slady] i data-slad-stan na opcjach), bez nagłówka i listy

writeFileSync(join(OUT, 'INDEKS.md'), `# Fragmenty (generowane, nie edytuj)\n\nWstawiasz znacznikiem \`<!--dol:NAZWA-->\`. Atrybuty: ../../ATRYBUTY.md.\n\n${[...wyjsciaNazwy].map(([n, l]) => `- ${n}: ${l} znaków`).join('\n')}\n`);

// powiązania dla skryptu
writeFileSync(join(TU, '..', 'powiazania.js'), `// Generowane przez dane/buduj-fragmenty.mjs z dane/kto-co.json i dane/formularz.json. Nie edytuj ręcznie.\nexport const POWIAZANIA = ${JSON.stringify(ktoCo.powiazania)};\nexport const ZAKRES_Z_SLADOW = ${JSON.stringify(formularz.podpowiedzi.sladDoZakresu)};\n`);
console.log('fragmenty:', wyjsciaNazwy.size);
