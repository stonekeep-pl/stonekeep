import { clean, cssString, dayPl, esc } from './escape.js';
import type { ClientItem, ClientReport, ItemStatus } from './types.js';

/* eslint-disable @typescript-eslint/no-unnecessary-condition -- the report may come from a file or another tool: unknown statuses and missing fields must still render */
/**
 * The one-page client report as a self-contained HTML document: inline CSS, no scripts, no
 * external requests, no web fonts. Every value is escaped; the model has no field that could
 * carry a data value, so the page cannot either.
 */

/** A report of changes only where changes were compared; otherwise it is about the request alone. */
const titleOf = (report: ClientReport): string =>
  report.changesCompared ? 'Raport zmian i realizacji wniosku' : 'Raport realizacji wniosku';

const STATE: Record<ClientReport['state'], { word: string; shape: string; lead: string }> = {
  to_complete: {
    word: 'Do uzupełnienia',
    shape: 'tri',
    lead: 'Sprawa nie jest zamknięta: ktoś musi jeszcze coś zrobić lub rozstrzygnąć.',
  },
  closed: {
    word: 'Zamknięte',
    shape: 'sq2',
    lead: 'Każda pozycja jest wykonana, pusta albo zachowana na uzasadnionej podstawie.',
  },
  closed_unfulfilled: {
    word: 'Zamknięte, nie wykonano w całości',
    shape: 'half',
    lead: 'Sprawa jest zakończona, ale nie wszystkie żądania spełniono.',
  },
  simulation: {
    word: 'Symulacja',
    shape: 'dia',
    lead: 'Raport z próby lub pokazu, nie dokument wykonania.',
  },
};

const ITEM: Record<ItemStatus, { word: string; shape: string }> = {
  to_complete: { word: 'Do uzupełnienia', shape: 'tri' },
  not_done: { word: 'Nie wykonano', shape: 'half' },
  kept: { word: 'Zachowane', shape: 'sq' },
  done: { word: 'Wykonane', shape: 'circ' },
};
const NOTHING = 'Nie było danych';
const TRIAL = 'Wykonane w próbie';

/** Under both reports: what the sum shows, and that a typed name is no proof of who wrote it. */
export const SUM_NOTE =
  '<p class="foot"><b>Suma kontrolna.</b> Porównaj sumę SHA-256 manifestu z sumą, którą dostałeś osobno: pliki mogły zostać podmienione razem z manifestem. Suma nie dowodzi, że dostawca usunął dane. Bez podpisu (osobny plik podpis-manifest) nic nie potwierdza, kto raport wystawił. Gdy jest, porównaj jego odcisk z odciskiem podanym Ci osobno.</p>';

/** Whoever gets the page has to know who made it, or that it does not say so. */
export const issuerOf = (r: { issuer?: string | undefined }): string =>
  `<span><b>Przygotował:</b> ${or(r.issuer, 'nie wskazano')}</span>`;

const ORDER: Record<ItemStatus, number> = { to_complete: 0, not_done: 1, kept: 2, done: 3 };

export function shape(kind: string): string {
  return `<span class="sh ${kind}" aria-hidden="true"></span>`;
}

export function or(value: unknown, fallback: string): string {
  const s = clean(value);
  return s ? esc(s) : `<span class="nil">${fallback}</span>`;
}

/** A day as people write it. What is no date stays as it was given. */
function day(value: unknown, fallback = 'brak daty'): string {
  const text = clean(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? dayPl(text) : or(text, fallback);
}

export function list(values: readonly string[], empty: string): string {
  const rows = values.map(clean).filter(Boolean);
  if (rows.length === 0) return `<p class="nil">${empty}</p>`;
  return `<ul>${rows.map((v) => `<li>${esc(v)}</li>`).join('')}</ul>`;
}

function itemRow(item: ClientItem, sim: boolean): string {
  const st = ITEM[item.status] ?? ITEM.to_complete;
  const key = ITEM[item.status] ? item.status : 'to_complete';
  // Of a trial nothing may read as done, and where nothing was found nothing was done.
  const word = key !== 'done' ? st.word : item.nothing ? NOTHING : sim ? TRIAL : st.word;
  // Words of a decision say why something stays. They prove nothing.
  const [who, what] = key === 'kept' ? ['Decyzja:', 'Uzasadnienie:'] : ['Potwierdza:', 'Dowód:'];
  const proof = item.confirmation
    ? ` <p class="proof"><span>${who}</span> ${or(item.confirmation.by, 'brak roli')}, ${day(item.confirmation.on)}. <span>${what}</span> ${or(item.confirmation.evidence, 'nie wskazano')}</p>`
    : '';
  // Still a thing to complete, but the reader must not take it for a step somebody planned.
  const unknown =
    key === 'to_complete' && item.unknown ? '<b>Nie wiadomo, czy to wykonano.</b> ' : '';
  return `<tr class="it ${key}">
<th scope="row"><b>${or(item.label, 'bez nazwy')}</b><small>${or(item.system, 'system nie wskazany')}</small></th>
<td class="stc"><span class="badge ${key}">${shape(st.shape)}${word}</span></td>
<td>${unknown}${or(item.text, 'brak opisu')}${proof}</td>
</tr>`;
}

export function section(id: string, heading: string, body: string, cls = ''): string {
  return `<section class="${cls}" aria-labelledby="${id}"><h2 id="${id}">${heading}</h2>${body}</section>`;
}

export const CSS = `
@page{size:A4;margin:14mm 12mm 12mm;@bottom-right{content:"Strona " counter(page) " z " counter(pages);font:9.5pt "Segoe UI",system-ui,sans-serif;color:#333}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;print-color-adjust:exact;-webkit-print-color-adjust:exact}
body{margin:0;background:#fff;color:#161616;font:9.5pt/1.25 "Segoe UI","Helvetica Neue",Arial,"Noto Sans","DejaVu Sans",sans-serif;overflow-wrap:break-word;hyphens:auto}
code,.kod{overflow-wrap:anywhere}
h1,h2,h3,dt,thead th,.w,.badge{hyphens:manual}
.page{max-width:182mm;margin:0 auto;padding:10mm 0}
h1,h2{font-family:Georgia,"Times New Roman","Noto Serif","DejaVu Serif",serif;font-weight:700;margin:0;break-after:avoid}
h1{font-size:16pt;line-height:1.15;letter-spacing:-.01em}
h2{font-size:11pt;margin:0 0 .6mm;padding-top:.6mm;border-top:1.4pt solid #161616;text-transform:none}
section{margin:0 0 1.2mm}
p{margin:0 0 1.2mm}
ul{margin:0;padding:0 0 0 4.2mm}li{margin:0 0 .4mm}
.nil{color:#444;font-style:italic}
.meta{display:flex;flex-wrap:wrap;align-items:baseline;gap:.2mm 5mm;margin:.6mm 0 1.8mm;font-size:9.5pt;color:#222}
.sim{border:1.6pt solid #161616;padding:.1mm 1.8mm;font-weight:700;letter-spacing:.08em;text-transform:uppercase;background:#fff}
.meta span b{font-weight:600;color:#161616}
.state{display:flex;gap:3.2mm;align-items:center;padding:1.6mm 3mm;margin:0 0 2.2mm;break-inside:avoid}
.state .w{font:700 15pt/1.1 Georgia,"Times New Roman","Noto Serif",serif;flex:none;max-width:44%;min-width:min-content}
.state p{min-width:0;margin:0;font-size:9.5pt}.state .tl{display:block;margin-top:.6mm;font-weight:600}
.state.to_complete{background:#161616;color:#fff;border:2.5pt solid #161616}
.state.closed{border:3pt double #161616}
.state.closed_unfulfilled{border:2.5pt solid #161616;background:#f1f1f1}
.state.simulation{border:2pt dashed #161616;background:repeating-linear-gradient(135deg,#fff 0 2mm,#eee 2mm 2.4mm)}
.state .sh{width:6.5mm;height:6.5mm;flex:none}
.state.to_complete .sh.tri{background:#fff}
.sh{display:inline-block;vertical-align:-.3mm;margin-right:1.4mm;flex:none}
.sh.tri{width:3mm;height:2.7mm;background:#161616;clip-path:polygon(50% 0,100% 100%,0 100%)}
.sh.circ{width:2.6mm;height:2.6mm;border:.9pt solid #161616;border-radius:50%}
.sh.sq{width:2.5mm;height:2.5mm;border:.9pt solid #161616;background:linear-gradient(#161616,#161616) center/45% 45% no-repeat}
.sh.sq2{width:6.5mm;height:6.5mm;border:2pt solid #161616;box-shadow:inset 0 0 0 1.2pt #fff,inset 0 0 0 2.4pt #161616}
.sh.half{width:2.6mm;height:2.6mm;border:.9pt solid #161616;background:linear-gradient(135deg,#161616 50%,#fff 50%)}
.state .sh.half{width:6.5mm;height:6.5mm;border-width:2pt}
.sh.dia{width:6.5mm;height:6.5mm;border:2pt dashed #161616;transform:rotate(45deg) scale(.75)}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9.5pt}
thead{display:table-header-group}
th,td{text-align:left;vertical-align:top;padding:.45mm 1.5mm;border-bottom:.5pt solid #777}
thead th{font:600 9.5pt "Segoe UI",system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;border-bottom:1pt solid #161616;padding-top:.6mm;color:#222}
tr{break-inside:avoid;page-break-inside:avoid}
tbody th{font-weight:400}
tbody th b{font-weight:600}tbody th small::before{content:" · "}
tbody th small{display:inline;color:#333;font-size:9.5pt}
.it.to_complete{background:#f1f1f1}
.it.to_complete>:first-child{border-left:4pt solid #161616}
.it.not_done>:first-child{border-left:2.5pt solid #161616}
.it.kept>:first-child{border-left:3pt double #161616}
.it.done>:first-child{border-left:.8pt solid #161616}
.stc{white-space:nowrap}
.badge{display:inline-block;padding:0 1.4mm 0 1mm;font-size:9.5pt;line-height:1.15;font-weight:600;border:1pt solid #161616;white-space:nowrap}
.badge.to_complete{background:#161616;color:#fff;border-width:1.6pt}
.badge.to_complete .sh.tri{background:#fff}
.badge.not_done{border-width:1.6pt}
.badge.kept{border-style:dashed;border-width:1.3pt}
.proof{display:inline;margin:0;font-size:9.5pt;color:#222}.proof span{font-weight:600}
.cols{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:0 6mm}
.cols h3{font:600 9.5pt "Segoe UI",system-ui,sans-serif;margin:0 0 .8mm;letter-spacing:.03em;break-after:avoid}
.cols>div{break-inside:avoid}.cols ul{padding:0;list-style:none}.cols li{display:inline;margin:0}.cols li+li::before{content:"; "}
.dec{padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:0 6mm}.dec li{margin:0}.dec b{font-weight:600}
.two{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:0 6mm;align-items:start}
.two>section{break-inside:avoid}
.next{border:1pt solid #161616;padding:1.2mm 2mm;margin:0}
.next b{font-family:Georgia,serif;font-size:11pt}
.foot{margin:1.2mm 0 0;padding-top:1.2mm;border-top:.6pt solid #161616;font-size:9.5pt;color:#222;break-inside:avoid}
dl{margin:0}dt{font-weight:600;display:inline}dt::after{content:": ";font-weight:400}dd{display:inline;margin:0}dd::after{content:"";display:block;margin-bottom:.6mm}
.q{font-size:9.5pt;color:#222}.q::before{content:" "}
@media print{.page{max-width:none;padding:0}}
col.c1{width:30%}col.c2{width:18.5%}
@media screen{.badge{white-space:normal;max-width:100%}.stc{white-space:normal}col.c1{width:27%}col.c2{width:27%}}
@media screen and (max-width:760px){table,thead,tbody,tr,th,td,colgroup{display:block;width:auto}thead{position:absolute;left:-9999px}tr{padding:1.2mm 0}th,td{border:0}td.stc{padding-top:0}.state{flex-wrap:wrap}.state .w{flex:1 1 0;max-width:none}.state p{flex:1 1 100%}.two,.cols{grid-template-columns:minmax(0,1fr)}}
@media screen{body{background:#e9e9e9}.page{background:#fff;padding:12mm 14mm;margin:6mm auto;box-shadow:0 0 0 .5pt #999}}
`;

export function renderClientReportHtml(report: ClientReport): string {
  const sim = report.simulation || report.state === 'simulation';
  const title = titleOf(report);
  const st = STATE[report.state] ?? STATE.to_complete;
  const stateKey = STATE[report.state] ? report.state : 'to_complete';
  const items = report.items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => (ORDER[a.it.status] ?? 0) - (ORDER[b.it.status] ?? 0) || a.i - b.i)
    .map((x) => x.it);
  const n = (s: ItemStatus) => report.items.filter((i) => i.status === s).length;
  const none = report.items.filter((i) => i.status === 'done' && i.nothing).length;

  const changes =
    report.changes.length === 0
      ? report.changesCompared
        ? '<p class="nil">Od poprzedniego raportu nie zapisano zmian w danych projektu.</p>'
        : '<p class="nil">Nie porównywano z poprzednim raportem, więc nie wiadomo, co się zmieniło.</p>'
      : `<ul>${report.changes
          .map(
            (c) =>
              `<li>${or(c.text, 'brak opisu')}${c.question ? `<span class="q">Do rozstrzygnięcia: ${esc(c.question)}</span>` : ''}</li>`,
          )
          .join('')}</ul>`;

  const itemsBody =
    items.length === 0
      ? '<p class="nil">Raport nie zawiera pozycji danych.</p>'
      : `<table aria-labelledby="s-items"><colgroup><col class="c1"><col class="c2"><col></colgroup><thead><tr><th scope="col">Rodzaj danych i miejsce</th><th scope="col">Stan</th><th scope="col">Co zrobiono lub czego brakuje</th></tr></thead><tbody>${items.map((i) => itemRow(i, sim)).join('')}</tbody></table>`;

  const decisions =
    report.decisions.length === 0
      ? '<p class="nil">Brak decyzji o zachowaniu danych zapisanych w tym raporcie.</p>'
      : `<ul class="dec">${report.decisions
          .map(
            (d) =>
              `<li><b>${or(d.what, 'brak opisu')}</b>: ${or(d.by, 'nie wskazano')}, ${day(d.on)}</li>`,
          )
          .join('')}</ul>`;

  const open =
    report.openTasks.length === 0
      ? '<p class="nil">Nic nie czeka na wykonanie.</p>'
      : `<table aria-labelledby="s-open"><colgroup><col style="width:62%"><col style="width:24%"><col></colgroup><thead><tr><th scope="col">Zadanie</th><th scope="col">Kto</th><th scope="col">Do kiedy</th></tr></thead><tbody>${report.openTasks
          .map(
            (t) =>
              `<tr><th scope="row">${or(t.text, 'brak opisu')}</th><td>${or(t.owner, 'nie wskazano')}</td><td>${day(t.due, 'bez terminu')}</td></tr>`,
          )
          .join('')}</tbody></table>`;

  const roles =
    report.roles.length === 0
      ? '<p class="nil">Nie zapisano ról.</p>'
      : `<dl>${report.roles.map((r) => `<dt>${or(r.role, 'rola')}</dt><dd>${or(r.task, 'brak opisu zadania')}</dd>`).join('')}</dl>`;

  const next = report.nextDate
    ? `<p class="next"><b>${day(report.nextDate.on)}</b><br>${or(report.nextDate.meaning, 'bez opisu')}</p>`
    : '<p class="nil">Nie wyznaczono kolejnej daty.</p>';

  const interim = report.interim
    ? `<p class="interim">${or(report.interim.text, 'Wysłano odpowiedź tymczasową.')}${report.interim.promisePassed ? ` <b>Termin obiecany osobie (${day(report.interim.promised)}) nie został dotrzymany.</b>` : ` Obiecany termin odpowiedzi końcowej: ${day(report.interim.promised)}.`}</p>`
    : '';

  const scope = `<div class="cols"><div><h3>Sprawdzone</h3>${list(report.scope.checked, 'Raport nie wymienia sprawdzonego zakresu.')}</div><div><h3>Niesprawdzone</h3>${list(report.scope.notChecked, 'Raport nie wymienia zakresu pominiętego. To nie znaczy, że wszystko sprawdzono.')}</div></div>`;

  const simBox = sim
    ? '@top-right{content:"SYMULACJA, nie dokument wykonania";font:700 9.5pt "Segoe UI",system-ui,sans-serif;letter-spacing:.08em;color:#161616;border-bottom:3pt double #161616;vertical-align:bottom;padding-bottom:1.6mm}'
    : '';
  const noSystems = !report.erasureRequested && items.length === 0;
  // Without systems there is nothing to count, and no item to be done or kept.
  const lead = noSystems && stateKey === 'closed' ? 'Wszystkie żądania spełniono.' : st.lead;
  const tally = `Otwarte zadania: ${report.openCount}.${noSystems ? '' : ` Pozycje: ${report.items.length}; do uzupełnienia: ${n('to_complete')}, ${n('not_done') > 0 ? `niewykonane: ${n('not_done')}, ` : ''}zachowane: ${n('kept')}, ${(sim ? TRIAL : ITEM.done.word).toLowerCase()}: ${n('done') - none}, ${NOTHING.toLowerCase()}: ${none}.`}`;

  const results = report.results
    .map(
      (r) =>
        `${or(r.right, 'żądanie')}: <b>${or(r.result, 'brak wyniku')}</b>${r.reason ? ` (${esc(r.reason)})` : ''}`,
    )
    .join('; ');

  const systems = noSystems
    ? section(
        's-items',
        'Dane w systemach',
        '<p>Usunięcie danych nie było częścią tego wniosku, więc raport nie opisuje danych w systemach.</p>',
      )
    : `${section('s-items', 'Co zrobiono i co zostaje', itemsBody)}
${section('s-decisions', 'Dane, które zostają, i czyja to decyzja', decisions)}
${section('s-scope', 'Zakres sprawdzenia', scope)}`;

  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${title}</title>
<style>${CSS}@page{@top-left{content:"${title} · sprawa ${cssString(report.caseNumber)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#222;vertical-align:bottom;padding-bottom:1.6mm;border-bottom:.6pt solid #161616}${simBox}@bottom-left{content:"${cssString(report.client)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#333}}</style>
</head>
<body>
<main class="page">
<header>
<h1>${title}</h1>
<p class="meta"><span><b>Klient:</b> ${or(report.client, 'nie wskazano')}</span><span><b>Projekt:</b> ${or(report.project, 'nie wskazano')}</span><span><b>Sprawa:</b> ${or(report.caseNumber, 'bez numeru')}</span><span><b>Data raportu:</b> ${day(report.createdOn)}</span>${issuerOf(report)}${sim && report.state !== 'simulation' ? '<span class="sim">Symulacja, nie dokument wykonania</span>' : ''}</p>
</header>
<div class="state ${stateKey}" role="group" aria-label="Stan sprawy">${shape(st.shape)}<span class="w">${st.word}</span><p>${lead}${results ? ` ${results}.` : ''}<span class="tl">${tally}</span></p></div>
${section('s-open', `Co jest jeszcze otwarte${report.openCount ? ` (${report.openCount})` : ''}`, interim + open)}
${section('s-changes', 'Co się zmieniło', changes)}
${systems}
<div class="two">${section('s-roles', 'Role', roles)}${section('s-next', 'Następna data', next)}</div>
${SUM_NOTE}
</main>
</body>
</html>
`;
}
