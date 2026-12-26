/**
 * The page of an audit report, for the screen and for printing. The same rules as the other report
 * pages: inline CSS, no scripts, no requests, every value escaped. The model comes from `@stonekeep/core`
 * (`audit.buildAuditReport`); this file only lays it out.
 *
 * The order is the reader's: the state, one screen of summary, the findings, what has to be looked at
 * again, and only then every control point and the facts as annexes.
 */
import type { audit } from '@stonekeep/core';
import { CSS, list, or, section, shape } from './client-html.js';
import { cssString, dayPl, esc } from './escape.js';

type Report = audit.AuditReport;

/** Texts that the Markdown report prints too, passed in so that both say the same. */
export interface AuditPageTexts {
  disclaimer: string;
  sources: readonly string[];
  fingerprint: string;
  marks: Readonly<Record<Report['outdated'][number]['state'], string>>;
}


/** A day that does not break between its parts. */
const nb = (iso: string | undefined): string => dayPl(iso).replace(/ /g, '&nbsp;');

/**
 * A text the program made: a command between backticks is set as code, and a day is written as
 * everywhere else on the page. `esc` has turned the backticks into entities by then.
 */
const code = (text: string): string =>
  esc(text)
    .replace(/&#96;(.+?)&#96;/g, '<span class="kod">$1</span>')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => nb(day));

const EXTRA = `.kod{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:9pt}
h3{font:700 10.5pt/1.2 Georgia,"Times New Roman","Noto Serif",serif;margin:3mm 0 1mm;break-after:avoid}
section{margin:0 0 4mm}h2{margin-bottom:1.4mm}p{margin-bottom:1.6mm}
.sum{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.4fr);gap:0;margin:0 0 2mm;border-top:1pt solid #161616}
.sum dt,.sum dd{display:block;margin:0;padding:1mm 1.8mm 1mm 0;border-bottom:.5pt solid #777}.sum dt{font-weight:600}
.sum dt::after,.sum dd::after{content:none}
.nb{white-space:nowrap}
.id{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:8pt;color:#333;white-space:nowrap}
.sum dd ul{margin:.6mm 0 0;padding-left:4.4mm}.sum dd li{margin:0 0 .5mm}
.hi{font-weight:700;border-bottom:1.4pt solid #161616;white-space:nowrap}
.draft{border:1pt solid #161616;padding:1.4mm 2.6mm;margin:0 0 3mm}
.fin{margin:0 0 3mm;padding:0 0 2mm;border-bottom:1pt solid #161616}.fin .w{font:700 13pt/1.25 Georgia,"Times New Roman","Noto Serif",serif;margin:0 0 1mm}.fin p{margin:0 0 1mm}
.own{font-weight:600}
.cp{border-left:.8pt solid #161616;padding:.4mm 0 .4mm 2.6mm;margin:0 0 3mm;break-inside:avoid}
.cp.bad{border-left:3pt solid #161616}.cp.open{border-left:3pt double #161616}
.cp h4{font:600 10pt/1.3 "Segoe UI",system-ui,sans-serif;margin:0 0 .8mm}
.cp .src{color:#333;margin:0 0 .8mm}
.cp dl{margin:0}.cp dt{font-weight:600}
.fl{padding:0;list-style:none}.fl li{margin:0 0 .5mm}.fl .w{color:#333;font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:8.5pt}
@media screen{body{font-size:15px;line-height:1.5}.page{max-width:940px}.page p,.page li,.page dt,.page dd,.meta,.proof,.state p{font-size:15px}.page h1{font-size:27px}.page h2{font-size:19px;margin:0 0 10px;padding-top:8px}h3{font-size:17px;margin:22px 0 8px}.cp h4{font-size:15.5px;margin-bottom:4px}.page section{margin-bottom:30px}.page p{margin-bottom:10px}li{margin-bottom:4px}.badge{font-size:14px}.kod{font-size:14px}.id{font-size:12.5px}.fl .w{font-size:13px}.state{padding:12px 16px;margin-bottom:16px}.state .w{font-size:22px}.fin{margin-bottom:18px;padding-bottom:10px}.fin .w{font-size:22px;margin-bottom:6px}.fin p{font-size:15px;margin-bottom:6px}.draft{padding:10px 14px;margin-bottom:22px}.sum dt,.sum dd{padding:7px 10px 7px 0}.sum{margin-bottom:14px}.cp{padding:2px 0 2px 14px;margin-bottom:18px}}
@media screen and (max-width:760px){.page{padding:18px 16px 40px;margin:0;max-width:none}.state{flex-wrap:wrap}.state .w{max-width:none}
.sum{grid-template-columns:1fr}.sum dt{border-bottom:0;padding-bottom:0}.sum dd{padding-top:2px}}`;

const who = (by: string | undefined, on: string | undefined): string =>
  by === undefined ? '' : ` <span class="proof">(${esc(by)}, ${nb(on)})</span>`;

export function renderAuditHtml(r: Report, texts: AuditPageTexts): string {
  // A finished review gets no frame and no mark: a framed "finished" reads as a certificate. Only a state
  // that asks for work is boxed, and so is a finished review with an action past its deadline.
  const head =
    r.state === 'zakonczony' && !r.alert
      ? `<div class="fin" role="group" aria-label="Stan przeglądu"><p class="w">${code(r.stateWord)}</p><p class="own">${esc(r.ownReview)}</p><p>${code(r.stateLead)}</p></div>`
      : `<div class="state to_complete" role="group" aria-label="Stan przeglądu">${shape('tri')}<span class="w">${code(r.stateWord)}</span><p><span class="own">${esc(r.ownReview)}</span> ${code(r.stateLead)}</p></div>`;
  const summary = `<dl class="sum">${r.summary
    .map(
      (l) =>
        `<dt>${esc(l.label)}</dt><dd>${code(l.value)}${
          l.items !== undefined && l.items.length > 0
            ? `<ul>${l.items.map((i) => `<li>${code(i)}</li>`).join('')}</ul>`
            : ''
        }</dd>`,
    )
    .join('')}</dl>`;
  const comparison =
    r.comparison === undefined
      ? ''
      : `<p>Porównanie samych wyników z zakończeniem z dnia ${code(r.comparison.base)}. Treści dawnych odpowiedzi program nie przechowuje; są w historii repozytorium.</p>${r.comparison.groups
          .map(
            (g) =>
              `<h3>${esc(g.title)}</h3><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`,
          )
          .join('')}<p>Bez zmiany wyniku: ${r.comparison.same}.</p>`;

  const findings =
    r.findings.length === 0
      ? '<p class="nil">Nie zapisano żadnego ustalenia.</p>'
      : r.findings
          .map(
            (f) =>
              `<div class="cp${f.state === 'po-terminie' ? ' bad' : ''}"><h4>${esc(f.question)} <span class="id">${esc(f.id)}</span></h4><dl>${[
                `<dt>Stan</dt><dd>${
                  (f.state === 'po-terminie'
                    ? '<span class="hi">po terminie</span>'
                    : `<b>${esc(f.stateWord)}</b>`) +
                  (f.done !== undefined
                    ? `: ${esc(f.done.evidence)} <span class="proof">(przyjęcie: ${esc(f.done.by)}, ${nb(f.done.on)}${f.selfAccepted ? '; ta sama rola, która wykonywała' : ''})</span>`
                    : '')
                }</dd>`,
                `<dt>Waga</dt><dd>${f.severity === 'duza' ? `<b>${esc(f.severityWord)}</b>` : esc(f.severityWord)}</dd>`,
                `<dt>Co stwierdzono</dt><dd>${esc(f.text)}${who(f.by, f.on)}</dd>`,
                `<dt>Działanie naprawcze</dt><dd>${esc(f.action)}</dd>`,
                `<dt>Odpowiada i termin</dt><dd>${esc(f.owner)}, do ${nb(f.due)}${f.postponed > 0 ? ` (termin przesunięty ${f.postponed} ${f.postponed === 1 ? 'raz' : 'razy'})` : ''}</dd>`,
              ].join('')}</dl></div>`,
          )
          .join('') +
        '<p>Kolejność: najpierw działania po terminie, potem według wagi, którą podał człowiek. Działanie przyjęte jako wykonane nie zmienia wyniku punktu: punkt ocenia się ponownie.</p>';

  const outdated = r.outdated
    .map(
      (o) =>
        `<li><b>${esc(o.question)}</b> <span class="id">${esc(o.id)}</span><ul>${o.why.map((w) => `<li>${code(w)}</li>`).join('')}</ul></li>`,
    )
    .join('');

  const control = (c: Report['areas'][number]['controls'][number]): string => {
    const bad = c.result === 'niespelnione' || c.result === 'czesciowo';
    const mark =
      c.state === 'ok'
        ? ''
        : ` <span class="badge to_complete">${esc(texts.marks[c.state])}</span>`;
    const rows = [
      `<dt>Wynik</dt><dd><b>${c.state === 'brak' ? '' : esc(c.resultWord)}</b>${mark}${who(c.by, c.on)}${
        c.inherited !== undefined
          ? ` <span class="proof">z odpowiedzi na punkt <span class="kod">${esc(c.inherited)}</span>, która dotyczy całego obszaru</span>`
          : ''
      }</dd>`,
      c.evidence !== undefined
        ? `<dt>Dowód wskazany przez człowieka</dt><dd>${esc(c.evidence)}</dd>`
        : '',
      c.note !== undefined
        ? `<dt>${c.result === 'nie-dotyczy' ? 'Uzasadnienie' : 'Uwaga'}</dt><dd>${esc(c.note)}</dd>`
        : '',
      c.facts.length > 0 ? `<dt>Fakty z projektu</dt><dd>${c.facts.map(code).join('; ')}</dd>` : '',
      c.findings.length > 0
        ? `<dt>Ustalenia</dt><dd>${c.findings.map((f) => `<span class="kod">${esc(f)}</span>`).join(', ')}</dd>`
        : '',
      c.needsFinding
        ? '<dt>Uwaga</dt><dd><b>Brakuje ustalenia i działania naprawczego.</b></dd>'
        : '',
      ...c.against.map((n) => `<dt>Fakt wbrew odpowiedzi</dt><dd><b>${code(n)}</b></dd>`),
      ...c.notes.map((n) => `<dt>Uwaga programu</dt><dd>${code(n)}</dd>`),
    ].join('');
    return `<div class="cp${c.state !== 'ok' ? ' open' : bad ? ' bad' : ''}"><h4>${esc(c.question)}</h4><p class="src"><span class="kod">${esc(c.id)}</span> · ${esc(c.legal)} · ${esc(c.kindWord)}</p><dl>${rows}</dl></div>`;
  };

  const annex = r.areas
    .map((a) => `<h3>${esc(a.title)}</h3>${a.controls.map(control).join('')}`)
    .join('');

  const facts = r.facts
    .map(
      (f) =>
        `<h3>${esc(f.label)}</h3>${
          !f.known
            ? `<p><b>${f.unreadable ? 'Nie odczytano' : 'Nie sprawdzono'}:</b> ${code(f.missing ?? '')}.</p>`
            : f.entries.length === 0
              ? `<p class="nil">Program nic nie znalazł w ${esc(f.source)}.</p>`
              : `<ul class="fl">${f.entries
                  .map(
                    (e) =>
                      `<li>${esc(e.text)}${e.where !== undefined ? ` <span class="w">[${esc(e.where)}]</span>` : ''}</li>`,
                  )
                  .join('')}${f.more > 0 ? `<li>${esc(f.moreText)}</li>` : ''}</ul>`
        }`,
    )
    .join('');

  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(r.title)}</title>
<style>${CSS}${EXTRA}@page{@top-left{content:"${cssString(r.title)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#222}@bottom-left{content:"${cssString(r.controller ?? '')}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#333}}</style>
</head>
<body>
<main class="page">
<header>
<h1>${esc(r.title)}</h1>
<p class="meta"><span><b>Administrator:</b> ${or(r.controller, 'nie wskazano w rejestrze')}</span><span><b>Stan na dzień:</b> ${dayPl(r.asOf)}</span></p>
</header>
${head}
<p class="draft">${esc(texts.disclaimer)}</p>
${section('s-sum', 'W skrócie', summary)}
${section('s-find', `Ustalenia i działania naprawcze${r.findings.length > 0 ? ` (${r.findings.length})` : ''}`, findings)}
${comparison !== '' ? section('s-cmp', 'Porównanie z poprzednim zakończeniem', comparison) : ''}
${r.outdated.length > 0 ? section('s-old', `Do ponownego przejrzenia (${r.outdated.length})`, `<ul>${outdated}</ul>`) : ''}
${r.unanswered.length > 0 ? section('s-open', `Punkty bez odpowiedzi (${r.unanswered.length})`, `<ul>${r.unanswered.map((u) => `<li>${esc(u.question)} <span class="id">${esc(u.id)}</span></li>`).join('')}</ul>`) : ''}
${r.unchecked.length > 0 ? section('s-unch', 'Czego program nie sprawdził', `<p>„Nie sprawdzono” znaczy, że program nie miał pliku, z którego bierze fakty, a „nie odczytano”, że plik jest, ale program nie umiał go przeczytać. Żadne z nich nie znaczy „nic nie znaleziono”.</p><ul>${r.unchecked.map((u) => `<li><b>${esc(u.label)}:</b> ${code(u.missing)}</li>`).join('')}</ul>`) : ''}
${section('s-all', 'Załącznik 1: wszystkie punkty kontrolne', annex)}
${section('s-facts', 'Załącznik 2: fakty z projektu', `<p>Fakty pokazuje program, z plikiem i wierszem. Żaden fakt nie odpowiada sam na punkt kontrolny: ocenę daje człowiek.</p>${facts}`)}
${section('s-src', 'Źródła i zastrzeżenia', list([...texts.sources, texts.fingerprint], ''))}
</main>
</body>
</html>
`;
}
