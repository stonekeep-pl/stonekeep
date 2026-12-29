// The page of „Ten sam schemat, nowy odbiorca”. A pure function: results in, HTML out. No script, no
// request, no web font, so the saved copy opens from a disk. What the program said is printed whole.
import { esc } from '../widok.mjs';

// What the story calls each state. Every number, name and judgement comes from the results.
const NAZWY = {
  bylo: ['Było', 'Kod wysyła telefon klienta tylko do kuriera.'],
  ryzyko: ['Ryzyko', 'Ktoś dodał asystenta AI i wysyła mu ten sam telefon.'],
  poprawka: ['Poprawione', 'W kodzie nie widać już, żeby telefon trafiał do asystenta.'],
};
const STAN = { stopped: 'Wersja zatrzymana', no_change: 'Nie widać zmian' };
const polska = (dzien) =>
  new Intl.DateTimeFormat('pl-PL', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${dzien}T12:00:00Z`),
  );

/** One line per recipient: known, new in this state, or gone since the state before. */
function drogi(stan, poprzedni = []) {
  const wiersz = (kto, klasa, opis) =>
    `<li class="${klasa}"><span class="linia" aria-hidden="true"></span><b>${esc(kto)}</b><small>${opis}</small></li>`;
  return `<div class="drogi"><p class="pole"><code>users.telefon</code></p><ul>${[
    ...stan.dokad.map((k) =>
      poprzedni.length > 0 && !poprzedni.includes(k)
        ? wiersz(k, 'nowy', 'nowy odbiorca, usługa AI')
        : wiersz(k, 'znany', 'dostarcza paczki'),
    ),
    ...poprzedni
      .filter((k) => !stan.dokad.includes(k))
      .map((k) => wiersz(k, 'bylo', 'nie widać już')),
  ].join('')}</ul></div>`;
}

const kod = (diff) =>
  `<pre class="kod" tabindex="0" aria-label="Zmiana w kodzie">${diff
    .map((l) => `<span class="${l[0] === '+' ? 'plus' : 'minus'}">${esc(l)}</span>`)
    .join('')}</pre>`;

function raport(r) {
  if (!r) return '<p class="cicho">Przed zmianą nie ma czego raportować. To punkt odniesienia.</p>';
  const tresc = r.entries
    .map(
      (e) =>
        `<p><b>${esc(e.what)}:</b> ${esc(e.about)} → ${esc(e.to)}.</p><p>${esc(e.question)}</p>`,
    )
    .join('');
  const wycofane = (r.since?.gone ?? [])
    .map((g) => `<p><b>Nie widać już zmiany:</b> ${esc(g)}.</p>`)
    .join('');
  return `<p class="stan">${esc(STAN[r.state] ?? r.state)}</p>${tresc}${wycofane}<p><a href="${esc(r.plik)}">Cały raport dla klienta</a></p>`;
}

/** The whole output, as it was. The line that stopped the change has a bar, so it is seen from afar. */
const wyjscie = (tekst) =>
  tekst
    .split('\n')
    .map((l) => (/^\s*\[zablokuj\]/.test(l) ? `<strong class="powod">${esc(l)}</strong>` : esc(l)))
    .join('\n');

const CSS = `
:root{--papier:#f2ede2;--tusz:#171410;--cichy:#5c5446;--linia:#c9bfa9;--alarm:#b3240c;--ok:#1f5c3d}
*{box-sizing:border-box}
body{margin:0;background:var(--papier);color:var(--tusz);font:16px/1.42 "Segoe UI",system-ui,sans-serif}
code,pre{font-family:"Cascadia Mono",Consolas,"DejaVu Sans Mono",monospace}
header{display:grid;grid-template-columns:1fr auto;gap:8px 48px;align-items:end;padding:20px 36px 16px}
h1{margin:0;font:700 clamp(34px,3.6vw,68px)/.94 Georgia,"Noto Serif",serif;letter-spacing:-.035em}
h1 em{font-style:italic;font-weight:400;color:var(--alarm)}
.znak{margin:0;max-width:34ch;font-size:14px;border-left:4px solid var(--tusz);padding-left:12px}
.zapis{border-color:var(--alarm)}
main{display:grid;grid-template-columns:1fr 1.22fr 1fr;border-top:2px solid var(--tusz)}
section{min-width:0;padding:20px 26px 26px 36px;border-right:1px solid var(--linia)}
section:last-child{border:0}
#ryzyko{background:var(--tusz);color:#f7f2e6}
#ryzyko .cichy,#ryzyko small,#ryzyko .cicho{color:#cfc5b0}
#ryzyko a{color:#ffd9b8}
h2{margin:0;font:400 clamp(30px,2.9vw,54px)/1 Georgia,"Noto Serif",serif;letter-spacing:-.03em}
.zdanie{margin:6px 0 14px;font-size:18px}
h3{margin:14px 0 6px;font-size:13px;font-weight:600;color:var(--cichy)}
#ryzyko h3{color:#cfc5b0}
.drogi{display:grid;grid-template-columns:auto 1fr;align-items:stretch;min-height:92px}
.pole{margin:0;display:grid;place-items:center;background:var(--tusz);color:var(--papier);padding:0 12px}
#ryzyko .pole{background:#f7f2e6;color:var(--tusz)}
.drogi ul{list-style:none;margin:0;padding:0;display:grid;align-content:space-evenly;border-left:3px solid currentColor}
.drogi li{display:grid;grid-template-columns:minmax(28px,64px) auto 1fr;gap:10px;align-items:center}
.linia{height:3px;background:currentColor}
.nowy b{color:#ff9d80}.nowy .linia{height:7px;background:repeating-linear-gradient(90deg,#ff7a55 0 10px,transparent 10px 15px)}
.bylo b{text-decoration:line-through;color:var(--cichy)}.bylo .linia{background:none}
small{font-size:13px;color:var(--cichy)}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;line-height:1.42}
.kod span{display:block}.plus{border-left:4px solid currentColor;padding-left:8px}.minus{opacity:.72;border-left:4px dotted currentColor;padding-left:8px}
.powod{display:inline-block;font-size:15px;line-height:1.4;border-left:8px solid #ff7a55;padding:4px 0 4px 12px;margin:4px 0;background:#2c2620}
.baza{margin:8px 0 0;font-weight:600}
.wynik{border-top:1px solid currentColor;padding-top:8px}
.kodw{display:inline-block;margin-left:8px;padding:1px 10px;font-size:15px;font-weight:700;color:#fff;background:var(--ok)}
#ryzyko .kodw{background:var(--alarm)}
.raport p{margin:0 0 6px}.stan{font:700 21px/1.2 Georgia,"Noto Serif",serif}
a{color:inherit}a:focus-visible,pre:focus-visible{outline:3px solid var(--alarm);outline-offset:2px}
#ryzyko :focus-visible{outline-color:#ffd9b8}
footer{border-top:2px solid var(--tusz);padding:14px 36px 24px;font-size:14px;display:grid;grid-template-columns:1fr 1fr;gap:6px 48px}
footer p{margin:0}
@media(max-width:1100px){main{grid-template-columns:1fr}section{padding:20px;border-right:0;border-bottom:1px solid var(--linia)}header,footer{grid-template-columns:1fr;padding-left:20px;padding-right:20px}}
@media print{#ryzyko{background:none;color:inherit}}`;

export function strona({ dzien, zapis, stany }) {
  const sekcja = (s, i) => {
    const [nazwa, zdanie] = NAZWY[s.id];
    return `<section id="${s.id}" aria-labelledby="h-${s.id}">
<h2 id="h-${s.id}">${nazwa}</h2><p class="zdanie">${zdanie}</p>
${drogi(s, stany[i - 1]?.dokad)}
${s.diff ? `<h3>Co zmienił programista</h3>${kod(s.diff)}<p class="baza">Baza i mapa danych: bez zmian.</p>` : ''}
<h3>Co widzi klient</h3><div class="raport">${raport(s.raport)}</div>
<h3>Co odpowiada program <span class="kodw">kod ${s.kod}</span></h3>
<pre class="wynik" tabindex="0" aria-label="Wyjście polecenia">$ ${esc(s.polecenie)}
${wyjscie(s.tekst)}</pre>
</section>`;
  };
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Ten sam schemat, nowy odbiorca</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1>Ten sam schemat, <em>nowy odbiorca.</em></h1>
<p class="znak${zapis ? ' zapis' : ''}"><b>${zapis ? `ZAPIS z dnia ${polska(dzien)}.` : `Przygotowano ${polska(dzien)} na tym komputerze.`}</b> Sklep, kurier i asystent są zmyśleni. Wyniki poleceń są prawdziwe.</p>
</header>
<main>
${stany.map(sekcja).join('\n')}
</main>
<footer>
<p><b>Czego to nie dowodzi.</b> Program czyta kod bez uruchamiania: TypeScript, JavaScript, PHP i Python, także gdy dane przechodzą między funkcjami i plikami. Nie czyta innych języków, np. Pythona, ani automatyzacji zapisanej w JSON. Nie wie, co robi pakiet, którego nie zna, i czy dane naprawdę wysłano.</p>
<p>Zakaz wysyłania kontaktów do usług AI ustalił klient. Program go pilnuje, ale nie ocenia zgodności z prawem.</p>
</footer>
</body>
</html>
`;
}
