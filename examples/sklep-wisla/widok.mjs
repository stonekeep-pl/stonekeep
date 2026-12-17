// Owner-facing story page of the "Sklep Wisla" demo. Pure function: model in, HTML out.
// Every value is escaped; there is no script, no external request, no web font.

// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** @param {unknown} v */
export function esc(v) {
  return String(v ?? '')
    .replace(CONTROL, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Fixed explanations of the story. They describe what the step is for, never a result:
// results come from the model only.
const OPIS = {
  'pr-pesel': {
    p: 'Programista przygotował zmianę w bazie sklepu. Dodaje ona numer PESEL klienta.',
  },
  blokada: {
    w: 1,
    p: 'Stonekeep sprawdza zmianę, zanim trafi do sklepu. Pole z danymi osobowymi bez podanego celu to zasada, którą w tym sklepie ustawiono jako blokującą, więc kontrola kończy się błędem. To zamierzone: zatrzymanie pokazuje, że kontrola działa.',
  },
  poprawka: {
    p: 'Programista wycofuje pole, a kontrola uruchomiona jeszcze raz pokazuje, czy zmiana jest już dopuszczalna.',
  },
  'plan-usuniecia': {
    w: 1,
    p: 'Klient prosi o skasowanie swojego konta. Zanim cokolwiek zniknie, Stonekeep układa plan i rozróżnia trzy rodzaje danych: dane na fakturach, tokeny kart w PayU oraz ręczny krok w Przelewy24, którego program nie wykona sam. Na tym etapie nic nie jest zmieniane.',
  },
  retencja: {
    p: 'Reguły przechowywania sklepu rozstrzygają, które dane zostają, a które można usunąć. Reguły w przykładzie są zmyślone. Decyzję prawną podejmuje osoba odpowiedzialna w sklepie.',
  },
  wykonanie: {
    p: 'Plan zostaje wykonany na lokalnej bazie demonstracyjnej. Zmiany dotyczą tylko jednego klienta.',
  },
  raport: {
    w: 1,
    p: 'Powstaje raport w osobnych plikach. Pokazuje on, co zrobiono, a czego nie. Dopóki lista na końcu strony nie jest pusta, sprawy nie wolno uznać za zamkniętą.',
  },
};

function exitText(id, kod) {
  if (kod === null || kod === undefined || !Number.isInteger(kod)) {
    return 'Kod wyjścia nie został zapisany.';
  }
  if (kod === 0) return 'Kod 0 oznacza: polecenie zakończyło się bez błędu.';
  if (id === 'blokada' || kod === 1) {
    return id === 'blokada'
      ? `Kod ${kod} oznacza: kontrola znalazła problem i zatrzymała zmianę. W tym kroku tak ma być.`
      : `Kod ${kod} oznacza: polecenie zgłosiło błąd lub znalazło problem.`;
  }
  return `Kod ${kod} oznacza: polecenie zakończyło się z błędem (kod inny niż 0).`;
}

function paragraphs(v) {
  if (v === null || v === undefined || v === '') return '';
  const lines = Array.isArray(v) ? v : [v];
  return lines.map((l) => esc(typeof l === 'string' ? l : JSON.stringify(l))).join('\n');
}

function ms(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `${esc(v)} ms` : 'brak pomiaru';
}

function step(k, i) {
  const o = OPIS[k.id] ?? { p: '' };
  const title = esc(k.tytul ?? `Krok ${i + 1}`);
  const hasCmd = typeof k.polecenie === 'string' && k.polecenie !== '';
  const res = paragraphs(k.wynik);
  const q = typeof k.pytanie === 'string' && k.pytanie !== '';
  return `<li class="krok${o.w ? ' wazny' : ''}" id="krok-${esc(k.id ?? i + 1)}">
<div class="nr" aria-hidden="true">${String(i + 1).padStart(2, '0')}</div>
<div class="tresc">
<h3>${title}</h3>
${o.p ? `<p class="opis">${esc(o.p)}</p>` : ''}
${res ? `<p class="wyn"><span class="et">Wynik.</span> ${res}</p>` : '<p class="brak">Brak zapisanego wyniku.</p>'}
<div class="wiersz">
<div class="lewo"><span class="et">Polecenie uruchomione naprawdę</span>${hasCmd ? `<pre class="cmd"><code>${esc(k.polecenie)}</code></pre>` : '<span class="brak">brak zapisanego polecenia</span>'}</div>
<div class="prawo"><span class="et">Kod wyjścia</span><p class="ex"><span class="kod">${esc(k.kod ?? '—')}</span><span>${esc(exitText(k.id, k.kod))}</span></p></div>
</div>
${q ? `<p class="pyt"><span class="et">Pytanie do człowieka</span>${esc(k.pytanie)}</p>` : ''}
</div>
</li>`;
}

const CSS = `
@page{size:A4;margin:20mm 14mm 20mm;@top-left{content:"SYMULACJA";font:700 11pt Arial,sans-serif;letter-spacing:.14em;color:#000;border-bottom:2.5pt solid #000;vertical-align:bottom;padding-bottom:1.5mm}@top-right{content:"Sklep Wisła · akta sprawy";font:9pt Arial,sans-serif;color:#222;vertical-align:bottom;padding-bottom:1.5mm;border-bottom:.6pt solid #000}@bottom-center{content:"SYMULACJA: klienci są wymyśleni, a PayU i Przelewy24 zastąpiono lokalnymi atrapami. Strona " counter(page) " z " counter(pages);font:8.5pt Arial,sans-serif;color:#000;vertical-align:top;padding-top:2mm;width:100%}}
*{box-sizing:border-box}
:root{--ink:#17140f;--soft:#4a4338;--paper:#fbf9f4;--rule:#17140f;--acc:#8c2a0c}
html{-webkit-text-size-adjust:100%;print-color-adjust:exact;-webkit-print-color-adjust:exact}
body{margin:0;background:var(--paper);color:var(--ink);font:1.0625rem/1.55 "Segoe UI","Helvetica Neue",Arial,"Noto Sans","DejaVu Sans",sans-serif;overflow-wrap:anywhere;padding-top:var(--bar,5.2rem)}
.sym{position:fixed;top:0;left:0;right:0;z-index:5;background:var(--ink);color:#fff;border-bottom:4px solid var(--acc)}
.sym p{margin:0 auto;max-width:44rem;padding:.45rem 1.1rem .5rem;font-size:.82rem;line-height:1.35}
.sym b{display:inline-block;margin-right:.6rem;padding:0 .45rem;border:2px solid #fff;font-size:.95rem;letter-spacing:.14em}
main,header.top,footer{max-width:44rem;margin:0 auto;padding:0 1.1rem}
h1,h2,h3{font-family:Georgia,"Times New Roman","Noto Serif","DejaVu Serif",serif;margin:0;break-after:avoid}
header.top{padding-top:2.4rem}
.kicker{margin:0 0 .5rem;font-size:.8rem;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--acc)}
h1{font-size:clamp(2.1rem,8vw,3.6rem);line-height:1.04;letter-spacing:-.02em;font-weight:700}
.lead{margin:1.2rem 0 0;max-width:36rem;font-size:1.15rem;color:var(--soft)}
.nav{margin:1.6rem 0 0;padding:.7rem 0;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);display:flex;flex-wrap:wrap;gap:.4rem 1.6rem;font-size:.95rem}
a{color:var(--acc);text-decoration-thickness:.08em;text-underline-offset:.18em}
a:focus-visible{outline:3px solid var(--ink);outline-offset:2px}
h2{margin:3rem 0 1rem;padding-top:.7rem;border-top:4px solid var(--ink);font-size:1.6rem;line-height:1.2}
ol.os{list-style:none;margin:0;padding:0;position:relative}
.krok{position:relative;display:grid;grid-template-columns:3.4rem 1fr;gap:0 .9rem;padding-bottom:1.5rem}
.krok.wazny{padding-bottom:2.6rem;padding-top:.4rem}
.krok::before{content:"";position:absolute;left:1.55rem;top:2.6rem;bottom:.3rem;width:2px;background:var(--ink)}
.krok:last-child::before{display:none}
.nr{font:700 2.1rem/1 Georgia,"Times New Roman",serif;color:var(--acc);padding-top:.1rem;background:var(--paper);align-self:start;height:2.6rem}
.krok h3{font-size:1.2rem;line-height:1.2;margin:.15rem 0 .35rem}
.wazny h3{font-size:1.75rem;line-height:1.12;margin-bottom:.6rem}
.wazny .nr{font-size:2.2rem;white-space:nowrap}
.opis{margin:0 0 .9rem;color:var(--soft)}
.et{display:block;margin:0 0 .2rem;font-size:.74rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--soft)}
.wyn{margin:.5rem 0 0}.wyn .et{display:inline;margin-right:.3rem}
.wazny .wyn{font-size:1.1rem}
.wiersz{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.4rem 1.2rem;margin-top:.7rem;align-items:start}
.ex{margin:0}
pre{margin:0;padding:.4rem .6rem;font:.88rem/1.45 Consolas,"Cascadia Mono","DejaVu Sans Mono",monospace;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;border-left:4px solid var(--ink)}
pre.cmd{background:#ece7da}
.kod{display:inline-block;min-width:1.8rem;padding:0 .4rem;border:2px solid var(--ink);font-weight:700;text-align:center;}
.ex{display:flex;gap:.6rem;align-items:baseline}
.brak{color:var(--soft);font-style:italic}
.pyt{margin:.8rem 0 0;padding:.1rem 0 .1rem .8rem;border-left:4px solid var(--acc)}
table{border-collapse:collapse;width:100%;font-size:.98rem}
th,td{text-align:left;padding:.45rem .6rem .45rem 0;border-bottom:1px solid #bdb5a3;vertical-align:top}
th{font-weight:600;width:42%}
.nie{padding:1rem 1.1rem;border:3px solid var(--ink);background:#fff}
.nie ul{margin:.4rem 0 0;padding-left:1.2rem}
.nie li{margin:.5rem 0}
.zad{margin:.4rem 0 0;padding-left:1.4rem}.zad li{margin:.5rem 0}.zad .kto{display:block;font-size:.88rem;color:var(--soft)}
.zrodla{margin:1.2rem 0 0;display:flex;flex-wrap:wrap;gap:.3rem 1.6rem}
.k2{margin:1rem 0 0}
footer{padding-top:1.5rem;padding-bottom:3rem;font-size:.88rem;color:var(--soft)}
.skip{position:absolute;left:-999px}.skip:focus{left:1rem;top:5.5rem;background:#fff;padding:.4rem;z-index:9}
@media (max-width:30rem){body{font-size:1rem;--bar:5.6rem}.krok{grid-template-columns:2.4rem 1fr;gap:0 .6rem}.krok::before{left:1.05rem}.nr{font-size:1.5rem}.wiersz{grid-template-columns:1fr}.wazny h3{font-size:1.4rem}.wazny .nr{font-size:1.5rem}.krok h3{font-size:1.2rem}th{width:auto;display:block;border:0;padding-bottom:0}td{display:block}}
@media print{
 body{background:#fff;font-size:10pt;line-height:1.4;padding-top:0}
 .sym{position:static;padding:1.5mm 3mm;border:2pt solid #000;margin:0 0 6mm;background:#fff;color:#000}
 .sym b{border-color:#000}
 .sym p{font-size:8.5pt;max-width:none}
 main,header.top,footer{max-width:none;padding:0}
 header.top{padding-top:0}.nav{display:none}
 h1{font-size:28pt}h2{margin-top:7mm;font-size:15pt}
 .krok{break-inside:avoid;padding-bottom:4mm}
 .wiersz{grid-template-columns:1fr 1fr}
 .krok::before{background:#000}
 pre.cmd{background:#eee}
 a{color:#000}
 .skip{display:none}
}
`;

const STAN_PL = {
  simulation: 'symulacja, sprawa otwarta',
  to_complete: 'do uzupełnienia',
  closed: 'zamknięty',
  closed_unfulfilled: 'zamknięty, nie wykonano w całości',
};

/** @param {Record<string, any>} model */
export function renderStory(model) {
  if (model === null || typeof model !== 'object' || model.symulacja !== true) {
    throw new Error('renderStory: the model must carry symulacja: true');
  }
  if (!Array.isArray(model.kroki)) throw new Error('renderStory: the model has no kroki list');
  const kroki = model.kroki.filter((k) => k !== null && typeof k === 'object');
  const czasy = model.czasy && typeof model.czasy === 'object' ? model.czasy : null;
  const raport = model.raport && typeof model.raport === 'object' ? model.raport : null;
  const k2 = model.klient2 && typeof model.klient2 === 'object' ? model.klient2 : null;
  const tasks = raport && Array.isArray(raport.otwarteZadania) ? raport.otwarteZadania : null;

  const facts = [];
  if (czasy) {
    facts.push(['Do pierwszego wyniku', ms(czasy.pierwszyWynikMs)]);
    facts.push(['Cały przebieg', ms(czasy.razemMs)]);
  }
  if (raport) {
    if (raport.stan !== undefined)
      facts.push(['Stan raportu', esc(STAN_PL[raport.stan] ?? raport.stan)]);
    if (raport.sumaManifestu !== undefined)
      facts.push(['Suma SHA-256 manifestu', `<code>${esc(raport.sumaManifestu)}</code>`]);
  }

  let k2line = '';
  if (k2 && typeof k2.bezZmian === 'boolean') {
    const rows = Array.isArray(k2.wiersze) ? k2.wiersze : null;
    const n = rows
      ? rows.reduce((a, r) => a + (Number.isFinite(r?.wierszy) ? r.wierszy : 0), 0)
      : null;
    const same = rows ? rows.every((r) => r?.przed === r?.po) : k2.bezZmian;
    const checked = rows
      ? `Sprawdzone wiersze: ${esc(n)}, tabele: ${esc(rows.length)} (${rows.map((r) => esc(r?.tabela)).join(', ')}). `
      : '';
    k2line = `<p class="k2"><b>Drugi klient.</b> ${checked}${
      k2.bezZmian && same
        ? 'Odcisk każdej tabeli przed usunięciem i po nim jest taki sam: nic się nie zmieniło.'
        : '<b>UWAGA: dane drugiego klienta różnią się od stanu początkowego.</b>'
    }</p>`;
  }

  const taskList = tasks
    ? tasks.length
      ? `<p>Te zadania są nadal otwarte. Wykona je człowiek, a nie program. Stonekeep niczego tu nie zgaduje i niczego nie oznacza jako wykonane.</p>
<ol class="zad">${tasks.map((t) => `<li>${esc(t?.text)} <span class="kto">Wykonuje: ${esc(t?.owner)}</span></li>`).join('')}</ol>`
      : '<p>Model nie zawiera otwartych zadań.</p>'
    : '<p>Model nie zawiera listy otwartych zadań, więc nie wolno jej uznać za pustą.</p>';

  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="referrer" content="no-referrer">
<title>SYMULACJA: Sklep Wisła, od pola PESEL do kroku, który jeszcze czeka</title>
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#historia">Przejdź do historii</a>
<div class="sym" role="note" aria-label="Oznaczenie symulacji"><p><b>SYMULACJA</b>Klienci są wymyśleni, a PayU i Przelewy24 zastąpiono lokalnymi atrapami. Nic tu nie dotyczy prawdziwych osób ani prawdziwych płatności.</p></div>
<header class="top">
<p class="kicker">Akta sprawy · Sklep Wisła</p>
<h1>Od pola PESEL do kroku, który jeszcze czeka</h1>
<p class="lead">Ta strona opowiada krok po kroku, co się stało w demonstracyjnym sklepie internetowym. Przy każdym kroku widać polecenie, które naprawdę zostało uruchomione, co znaczy jego kod wyjścia i jaki był wynik. Nie trzeba znać prawa ani programowania.</p>
<nav class="nav" aria-label="Skróty"><a href="#historia">Historia</a>${facts.length ? '<a href="#pomiary">Pomiary</a>' : ''}<a href="#niezrobione">Czego nie zrobiono</a><a href="#raport">Raport dla klienta</a></nav>
</header>
<main>
<h2 id="historia">Historia w ${kroki.length} krokach</h2>
<ol class="os">
${kroki.map(step).join('\n')}
</ol>
${
  facts.length
    ? `<h2 id="pomiary">Pomiary i kontrola</h2>
<table><tbody>
${facts.map(([a, b]) => `<tr><th scope="row">${esc(a)}</th><td>${b}</td></tr>`).join('\n')}
</tbody></table>
<p class="brak">Czasy zmierzono w tym jednym uruchomieniu na tym komputerze. To pomiar, nie obietnica.</p>`
    : ''
}
<h2 id="niezrobione">Czego jeszcze nie zrobiono</h2>
<section class="nie" aria-labelledby="niezrobione">
${taskList}
<p>Atrapa nie dowodzi, jak zachowuje się prawdziwy dostawca płatności. Decyzję prawną podejmuje człowiek.</p>
</section>
${k2line}
<h2 id="raport">Raport dla klienta</h2>
<p>Pełny raport leży w osobnych plikach obok tej strony. Załącznika nie wysyła się klientowi końcowemu.</p>
<p class="zrodla"><a href="raport/raport-dla-klienta.html">Raport dla klienta</a><a href="raport/zalacznik-techniczny.html">Załącznik techniczny</a></p>
</main>
<footer role="contentinfo"><p>Strona powstała lokalnie z tego samego modelu, z którego zapisano <code>wynik.json</code>. Nie wysyła żadnych danych i nie ładuje nic z internetu.</p></footer>
</body>
</html>
`;
}
