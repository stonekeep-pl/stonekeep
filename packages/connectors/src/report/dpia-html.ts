/**
 * The page of a data protection impact assessment, for the screen and for printing. The same rules as
 * the other report pages: inline CSS, no scripts, no requests, every value escaped. The model comes from
 * `@stonekeep/core` (`dpia.buildDocument`); this file only lays it out.
 *
 * The order is the reader's: the state, one screen of summary, what is open, all risks in one table, and
 * only then the parts of Art. 35(7) in full. The lists of the pre-check are an annex.
 */
import type { dpia } from '@stonekeep/core';
import { CSS, list, or, section, shape } from './client-html.js';
import { cssString, dayPl, esc } from './escape.js';

type Doc = dpia.DpiaDocument;
type Signed = dpia.Signed;

/** The texts of the scale and of the disclaimer, passed in so that both pages say the same. */
export interface DpiaPageTexts {
  scaleIntro: string;
  likelihood: Readonly<Record<1 | 2 | 3 | 4, string>>;
  severity: Readonly<Record<1 | 2 | 3 | 4, string>>;
  highNote: string;
  disclaimer: string;
  reviewNote: string;
  annexTitle: string;
  sources: readonly string[];
}

const LOOK: Readonly<Record<Doc['state'], { look: string; shape: string }>> = {
  'przed-decyzja': { look: 'to_complete', shape: 'tri' },
  robocza: { look: 'to_complete', shape: 'tri' },
  'do-przejrzenia': { look: 'to_complete', shape: 'tri' },
  'bez-czynnosci': { look: 'closed_unfulfilled', shape: 'half' },
  niepotrzebna: { look: 'closed_unfulfilled', shape: 'half' },
  zakonczona: { look: 'closed', shape: 'sq2' },
};

const MARK: Readonly<Record<Signed['state'], string>> = {
  ok: '',
  brak: ' <span class="badge to_complete">Brak odpowiedzi</span>',
  nieaktualne: ' <span class="badge to_complete">Do ponownego przejrzenia</span>',
  'do-potwierdzenia': ' <span class="badge not_done">Do potwierdzenia</span>',
};

const stamp = (s: Signed): string =>
  s.by === undefined
    ? ''
    : ` <span class="proof"><span>Odpowiada:</span> ${esc(s.by)}, ${dayPl(s.on)}</span>`;

/** Escaped, and what Markdown marks as code set as code. */
const code = (text: string): string =>
  esc(text).replace(/`([^`]+)`/g, '<span class="kod">$1</span>');

/** A column: its heading and how much of the width it takes (`t` the text, `w` wide, `m` medium, `s` yes or no). */
type Col = readonly [heading: string, width: 't' | 'w' | 'm' | 'n' | 's'];

/**
 * A table whose first column is the subject of the row. Each cell carries the heading of its column, so
 * that on a narrow screen, where the row becomes a block, no value stands without its label.
 */
const table = (cols: readonly Col[], rows: readonly (readonly string[])[], cls = ''): string =>
  `<table class="${cls}"><colgroup>${cols.map(([, w]) => `<col class="c${w}">`).join('')}</colgroup><thead><tr>${cols
    .map(([h]) => `<th scope="col">${h}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map(
      ([first, ...cells]) =>
        `<tr><th scope="row">${first ?? ''}</th>${cells
          .map(
            (c, i) =>
              `<td${c === '' ? ' class="e"' : ''} data-l="${esc(cols[i + 1]?.[0] ?? '')}">${c}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('')}</tbody></table>`;

/** Lengths for paper in mm and pt, as in the other reports; for the screen in px, as in the release report. */
const EXTRA = `.kod{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:9pt}
h3{font:700 10.5pt/1.2 Georgia,"Times New Roman","Noto Serif",serif;margin:2.6mm 0 .8mm;break-after:avoid}
section{margin:0 0 4mm}h2{margin-bottom:1.4mm}p{margin-bottom:1.6mm}
col.ct{width:auto}col.cw{width:30%}col.cm{width:22%}col.cn{width:16%}col.cs{width:11%}
table{table-layout:auto;margin:0 0 2.4mm}th,td{padding:.9mm 1.8mm}
.sum{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.2fr);gap:0;margin:0 0 2mm;border-top:1pt solid #161616}
.sum dt,.sum dd{margin:0;padding:1mm 1.8mm 1mm 0;border-bottom:.5pt solid #777}.sum dt{font-weight:600}
.fact{border-left:.8pt solid #161616;padding-left:2.6mm;margin:1.6mm 0 3mm}
.judge{border-left:3pt double #161616;padding-left:2.6mm;margin:1.6mm 0 3mm;break-inside:avoid}
.nb{white-space:nowrap}
.risk{border:.8pt solid #161616;padding:1.8mm 2.6mm;margin:0 0 2.6mm;break-inside:avoid}.risk h3{margin-top:0}
.kind{font:600 8.5pt "Segoe UI",system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;color:#333;margin:0 0 .6mm}
.q{font-style:italic;color:#222}
.hi{font-weight:700;border-bottom:1.4pt solid #161616;white-space:nowrap}
.draft{border:1pt solid #161616;padding:1.4mm 2.6mm;margin:0 0 3mm}
@media screen{body{font-size:15px;line-height:1.5}.page{max-width:920px}.page p,.page li,.page dt,.page dd,.meta,table,thead th,.proof,.state p{font-size:15px}.page h1{font-size:27px}.page h2{font-size:19px;margin:0 0 10px;padding-top:8px}h3{font-size:17px;margin:20px 0 6px}.page section{margin-bottom:30px}.page p{margin-bottom:10px}li{margin-bottom:4px}.badge{font-size:14px}.kind{font-size:12.5px;margin-bottom:4px}.kod{font-size:14px}.state{padding:12px 16px;margin-bottom:16px}.state .w{font-size:22px}.draft{padding:10px 14px;margin-bottom:22px}th,td{padding:7px 10px}table{margin-bottom:16px}.sum dt,.sum dd{padding:7px 10px 7px 0}.sum{margin-bottom:14px}.fact,.judge{padding-left:14px;margin:14px 0 18px}.risk{padding:14px 16px;margin-bottom:16px}}
@media screen and (max-width:760px){.page{padding:18px 16px 40px;margin:0;max-width:none}.state{flex-wrap:wrap}.state .w{max-width:none}
.sum{grid-template-columns:1fr}.sum dt{border-bottom:0;padding-bottom:0}.sum dd{padding-top:2px}
table,tbody,tr,tbody th,td{display:block;width:auto}colgroup,thead{display:none}
tr{padding:8px 0;border-bottom:.5pt solid #777}tbody th,td{border:0;padding:2px 0}tbody th{font-weight:600}
td::before{content:attr(data-l) ": ";font-weight:600;color:#333}td.e{display:none}}`;

export function renderDpiaHtml(d: Doc, texts: DpiaPageTexts): string {
  // closed on a condition is not the full square: a measure it counts on does not work yet
  const st =
    d.conditionalUntil !== undefined
      ? { look: 'closed_unfulfilled', shape: 'half' }
      : LOOK[d.state];
  const title = `Ocena skutków dla ochrony danych: ${d.activity.name}`;
  const answer = (id: string): string => {
    const a = d.answers.find((x) => x.id === id);
    if (a === undefined) return '';
    return `<div class="judge"><p class="kind">Odpowiedź człowieka</p><h3>${esc(a.title)}${MARK[a.state]}</h3><p class="q">${esc(a.ask)} (${esc(a.legal)})</p><p>${or(a.text, 'Brak odpowiedzi.')}${stamp(a)}</p></div>`;
  };

  const summary = `<dl class="sum">${d.summaryLines
    .map((l) => `<dt>${esc(l.label)}</dt><dd>${esc(l.value)}</dd>`)
    .join('')}</dl>`;

  const open =
    d.open.length === 0
      ? '<p class="nil">Żadne wymagane pytanie nie czeka na odpowiedź.</p>'
      : list(d.open, '');
  const outdated = d.outdated
    .map(
      (o) =>
        `<li><b>${esc(o.label)}</b><ul>${o.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></li>`,
    )
    .join('');

  const overview =
    d.risks.length === 0
      ? ''
      : section(
          's-all',
          'Ryzyka w skrócie',
          `<p>Prawdopodobieństwo / waga skutku dla osoby, każde w skali od 1 do 4, tak jak wybrał je człowiek. Gdy środek jeszcze nie działa, są dwie wartości: na dziś i po wdrożeniu. Skala i szczegóły są w punkcie 4.</p>${table(
            [
              ['Ryzyko', 't'],
              ['Przed środkami', 's'],
              ['Po środkach', 's'],
              ['Środki', 'w'],
              ['Kto ocenił', 'n'],
            ],
            d.risks.map((r) => [
              esc(r.title) + MARK[r.state],
              r.notApplicable !== undefined ? 'nie występuje' : or(r.beforeShort, 'brak oceny'),
              r.notApplicable !== undefined
                ? ''
                : (r.todayShort !== undefined
                    ? `dziś <span class="nb">${esc(r.todayShort)}</span>; po wdrożeniu <span class="nb">${or(r.afterShort, '')}</span>`
                    : or(r.afterShort, 'brak oceny')) +
                  (r.pointsHigh
                    ? ' <span class="hi">obie ≥ 3</span>'
                    : r.severe
                      ? ' <span class="hi">waga 4</span>'
                      : ''),
              r.measures.map((m) => esc(m.line)).join('; '),
              r.by === undefined ? '' : `${esc(r.by)}, <span class="nb">${dayPl(r.on)}</span>`,
            ]),
          )}`,
        );

  const need = d.screening.decision;
  const met = d.screening.criteria.filter((c) => c.state === 'tak');
  const screening =
    `<p>Wstępna ocena: <b>${esc(d.screening.outcome)}</b>${d.screening.reason ? ` (${esc(d.screening.reason)})` : ''}. To wskazanie, a nie rozstrzygnięcie prawne.</p>` +
    (d.screening.criteria.length === 0
      ? ''
      : met.length === 0
        ? '<p>Spełnione kryteria: żadne.</p>'
        : `<p>Spełnione kryteria:</p><ul>${met
            .map(
              (c) =>
                `<li>${esc(c.title)} <span class="proof">(${esc(c.source)}, ${esc(c.no)})</span>${
                  c.approximate
                    ? ' <i>Pytanie jest szersze niż kryterium: przeczytaj je w źródle.</i>'
                    : ''
                }</li>`,
            )
            .join('')}</ul>`) +
    `<div class="judge"><p class="kind">Decyzja człowieka</p><p>${
      need === undefined
        ? '<b>Brak decyzji</b>, czy przeprowadzić ocenę.'
        : `Czy przeprowadzić ocenę: <b>${esc(need.answer)}</b>${MARK[need.state]}. ${esc(need.reason)}${stamp(need)}`
    }</p></div>` +
    (d.screening.questions.length > 0
      ? `<p>Wszystkie pytania i kryteria są na końcu dokumentu („${esc(texts.annexTitle)}”).</p>`
      : '');

  const annex =
    d.screening.questions.length === 0
      ? ''
      : section(
          's-annex',
          esc(texts.annexTitle),
          (d.screening.answeredBy !== undefined
            ? `<p>Wszystkie odpowiedzi ludzi w tej tabeli: ${esc(d.screening.answeredBy.by)}, ${dayPl(d.screening.answeredBy.on)}. Odpowiedź z projektu ma źródło w swoim wierszu.</p>`
            : '') +
            table(
              [
                ['Pytanie', 't'],
                ['Odpowiedź', 's'],
                ['Źródło albo uwaga', 'm'],
              ],
              d.screening.questions.map((q) => [
                esc(q.text),
                q.state === 'tak' ? '<b>tak</b>' : esc(q.state),
                [esc(q.basis), q.hint !== undefined ? `<i>Wskazówka: ${esc(q.hint)}</i>` : '']
                  .filter(Boolean)
                  .join('<br>'),
              ]),
            ) +
            table(
              [
                ['Kryterium', 't'],
                ['Źródło', 'm'],
                ['Spełnione', 's'],
              ],
              d.screening.criteria.map((c) => [
                esc(c.title) +
                  (c.approximate
                    ? ' <i>(pytanie jest szersze niż kryterium: przeczytaj je w źródle)</i>'
                    : ''),
                `${esc(c.source)}, ${esc(c.no)}`,
                c.state === 'tak' ? '<b>tak</b>' : esc(c.state),
              ]),
            ),
        );

  const facts = `<div class="fact"><p class="kind">Fakty z projektu</p>${table(
    [
      ['Co', 'm'],
      ['Wartość', 't'],
      ['Źródło', 'w'],
    ],
    d.facts.map((f) => [
      esc(f.label),
      f.values.length > 0 ? f.values.map(code).join('; ') : '<span class="nil">brak</span>',
      f.source
        .split(', ')
        .map((x) => `<span class="kod">${esc(x)}</span>`)
        .join(', '),
    ]),
  )}${
    d.fields.length > 0
      ? `<p>Pola według kategorii (plik i wiersz schematu):</p><ul>${d.fields
          .map(
            (c) =>
              `<li>${esc(c.category)}: <span class="kod">${c.fields.map(esc).join(', ')}</span></li>`,
          )
          .join('')}</ul>`
      : ''
  }</div>`;

  const mark = (r: Doc['risks'][number]): string =>
    r.pointsHigh
      ? '. <b>Obie wartości co najmniej 3</b> (patrz punkt 7)'
      : r.severe
        ? '. <b>Waga 4</b> (patrz punkt 7)'
        : '';
  const risks =
    `<p>${esc(texts.scaleIntro)}</p>` +
    table(
      [
        ['Stopień', 's'],
        ['Prawdopodobieństwo', 't'],
        ['Waga skutku dla osoby', 't'],
      ],
      ([1, 2, 3, 4] as const).map((n) => [
        String(n),
        esc(texts.likelihood[n]),
        esc(texts.severity[n]),
      ]),
    ) +
    `<p>${esc(texts.highNote)}</p>` +
    (d.risks.length === 0 ? '<p class="nil">Analizy ryzyka jeszcze nie zaczęto.</p>' : '') +
    d.risks
      .map((r) => {
        const source = r.suggested
          ? r.evidence.length > 0
            ? `<div class="fact"><p class="kind">Zaproponowane przez program na podstawie faktów</p>${list(r.evidence, '')}</div>`
            : '<div class="fact"><p class="kind">Zaproponowane przez program dla każdej oceny</p><p>Nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2.</p></div>'
          : '<p class="kind">Dodane przez człowieka</p>';
        const judged =
          r.notApplicable !== undefined
            ? `<p>Nie występuje. ${esc(r.notApplicable)}${stamp(r)}</p>`
            : r.before === undefined
              ? '<p><b>Brak oceny.</b></p>'
              : `<ul><li>Przed zastosowaniem środków: ${esc(r.before)}</li><li>Środki: ${
                  r.measures.length > 0 ? r.measures.map((m) => esc(m.line)).join('; ') : 'żadnych'
                }</li>${
                  r.today !== undefined
                    ? `<li>Dziś, ze środkami, które już działają: ${esc(r.today)}${mark(r)}</li><li>Po wdrożeniu środków w toku: ${or(r.after, 'brak oceny')}</li>`
                    : `<li>Po zastosowaniu środków: ${or(r.after, 'brak oceny')}${mark(r)}</li>`
                }</ul><p>${stamp(r)}</p>`;
        return `<div class="risk"><h3>${esc(r.title)}${MARK[r.state]}</h3><p>Co może spotkać osobę: ${esc(r.harm)}</p>${source}<div class="judge"><p class="kind">Ocena człowieka</p>${judged}</div></div>`;
      })
      .join('') +
    (d.removed.length === 0
      ? ''
      : `<div class="judge"><p class="kind">Co usunięto z oceny</p><ul>${d.removed
          .map((r) => `<li>${esc(r.what)}. Powód: ${esc(r.reason)}${stamp(r)}</li>`)
          .join('')}</ul></div>`);

  const planned =
    d.summary.openMeasures.length === 0
      ? ''
      : `<p>Środki w toku: jeszcze nie działają. Ryzyka, których dotyczą, mają osobno wartość na dziś i wartość po wdrożeniu.</p>${table(
          [
            ['Środek', 't'],
            ['Ryzyko', 'm'],
            ['Termin', 's'],
            ['Odpowiada', 's'],
          ],
          d.summary.openMeasures.map((m) => [
            esc(m.text),
            esc(m.riskTitle),
            dayPl(m.due) + (m.overdue ? ' <span class="hi">minął</span>' : ''),
            esc(m.owner),
          ]),
        )}`;

  const high = d.risks.filter((r) => r.pointsHigh);
  const severe = d.risks.filter((r) => r.severe && !r.pointsHigh);
  const pc = d.priorConsultation;
  const consultation =
    `<div class="judge"><p class="kind">Odpowiedź człowieka</p><p>Czy po zastosowaniu środków pozostaje wysokie ryzyko: ${
      pc === undefined
        ? '<b>brak odpowiedzi</b>.'
        : `<b>${esc(pc.answer)}</b>${MARK[pc.state]}. ${esc(pc.reason)}${stamp(pc)}`
    }</p></div>` +
    (high.length + severe.length > 0
      ? `<div class="fact"><p class="kind">Oceny ryzyka z punktu 4, stan na dziś</p><p>Zestawienie dla osoby, która odpowiada na to pytanie; niczego nie rozstrzyga.</p><ul>${high
          .map((r) => `<li>Obie wartości co najmniej 3: ${esc(r.title)}</li>`)
          .join('')}${severe
          .map(
            (r) =>
              `<li>Waga 4, skutek nieodwracalny, także przy małym prawdopodobieństwie: ${esc(r.title)}</li>`,
          )
          .join('')}</ul></div>`
      : '') +
    (pc?.answer === 'tak'
      ? '<p><b>Przed rozpoczęciem przetwarzania administrator konsultuje się z Prezesem UODO</b> (art. 36 ust. 1 RODO). Organ ma na pisemne zalecenie do ośmiu tygodni od wpłynięcia wniosku i może ten termin przedłużyć o sześć tygodni (art. 36 ust. 2).</p>'
      : '');

  const who = `<p>${
    d.summary.assessors.length === 0
      ? 'Nikt jeszcze nie odpowiadał na pytania tej oceny.'
      : `Ocenę przeprowadza administrator (art. 35 ust. 1 RODO). Na pytania odpowiadały i ryzyka oceniały role: ${esc(d.summary.assessors.join(', '))}. Kto wpisał którą odpowiedź, stoi przy niej.`
  }</p><div class="judge"><p class="kind">Inspektor ochrony danych (art. 35 ust. 2 RODO)</p><p>${
    d.dpoOpinion === undefined
      ? '<b>Brak zapisu konsultacji.</b>'
      : `${d.dpoOpinion.none ? '' : `${esc(d.dpoLead)} Zalecenia: `}${esc(d.dpoOpinion.text)}${MARK[d.dpoOpinion.state]}${stamp(d.dpoOpinion)}`
  }</p>${
    d.dpoAlsoWrote.length > 0
      ? `<p><b>Uwaga:</b> rola, która wydała zalecenia inspektora, sama wpisała też: ${esc(d.dpoAlsoWrote.join(', '))}. Inspektor nie powinien opiniować własnej pracy (art. 38 ust. 6 RODO: konflikt interesów); te części powinna wpisać albo potwierdzić osoba działająca za administratora.</p>`
      : ''
  }</div>${
    d.dpoOpinion !== undefined && !d.dpoOpinion.none
      ? `<div class="judge"><p class="kind">Stanowisko administratora</p><p>Czy administrator przyjmuje zalecenia: ${
          d.dpoResponse === undefined
            ? '<b>brak odpowiedzi</b>.'
            : `<b>${esc(d.dpoResponse.answer)}</b>${MARK[d.dpoResponse.state]}.${
                d.dpoResponse.reason !== undefined
                  ? ` Uzasadnienie: ${esc(d.dpoResponse.reason)}`
                  : ''
              }${stamp(d.dpoResponse)}`
        }</p></div>`
      : ''
  }`;

  const decision =
    (d.state === 'zakonczona' && d.decision !== undefined
      ? d.conditionalUntil !== undefined
        ? `<p><b>Ocena zakończona warunkowo.</b>${stamp(d.decision)}</p><p>Środki w toku z punktu 5 mają zacząć działać do ${dayPl(d.conditionalUntil)}. Do tego dnia obowiązują wartości ryzyka „na dziś”. Po terminie stonekeep dpia sprawdz zgłosi każdy środek, którego nikt nie oznaczył jako działający.</p>`
        : `<p><b>Ocena zakończona.</b>${stamp(d.decision)}</p>`
      : d.decision !== undefined
        ? `<p>Decyzję o zakończeniu zapisano${stamp(d.decision)}, ale od tego czasu ocena albo projekt się zmieniły. <b>Decyzja wymaga potwierdzenia.</b></p>`
        : '<p><b>Brak decyzji.</b> Ocena nie jest zakończona.</p>') +
    `<p>${
      d.summary.reviewUntil === undefined
        ? 'Dnia następnego przeglądu nie ustawiono.'
        : `Następny przegląd: do ${dayPl(d.summary.reviewUntil)}.${d.summary.reviewPassed ? ' <b>Termin minął.</b>' : ''}`
    }</p><p>${esc(texts.reviewNote)}</p>`;

  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>${CSS}${EXTRA}@page{@top-left{content:"${cssString(title)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#222}@bottom-left{content:"${cssString(d.controller)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#333}}</style>
</head>
<body>
<main class="page">
<header>
<h1>${esc(title)}</h1>
<p class="meta"><span><b>Czynność:</b> <span class="kod">${esc(d.activity.id)}</span></span><span><b>Administrator:</b> ${or(d.controller, 'nie wskazano')}</span><span><b>Inspektor ochrony danych:</b> ${or(d.dpo, 'nie wskazano w rejestrze')}</span><span><b>Stan na dzień:</b> ${dayPl(d.asOf)}</span></p>
</header>
<div class="state ${st.look}" role="group" aria-label="Stan oceny">${shape(st.shape)}<span class="w">${esc(d.stateWord)}</span><p>${esc(d.stateLead)}</p></div>
<p class="draft">${esc(texts.disclaimer)}</p>
${d.movedFrom !== undefined ? `<p>Odpowiedzi przeniesiono z oceny czynności <span class="kod">${esc(d.movedFrom)}</span> po jej podziale. Każda wymaga sprawdzenia dla tej czynności.</p>` : ''}
${section('s-sum', 'W skrócie', summary)}
${section('s-open', `Otwarte pytania${d.open.length > 0 ? ` (${d.open.length})` : ''}`, open)}
${d.outdated.length > 0 ? section('s-old', `Do ponownego przejrzenia (${d.outdated.length})`, `<ul>${outdated}</ul>`) : ''}
${d.notes.length > 0 ? section('s-notes', 'Zmiany, które nie podważają odpowiedzi', list(d.notes, '')) : ''}
${overview}
${section('s-need', '1. Czy ocena skutków jest potrzebna', screening)}
${section('s-desc', '2. Opis przetwarzania (art. 35 ust. 7 lit. a RODO)', facts + answer('opis') + answer('skala') + answer('interes') + answer('tajemnica') + answer('art22') + answer('drogi'))}
${section('s-nec', '3. Niezbędność i proporcjonalność (art. 35 ust. 7 lit. b RODO)', answer('niezbednosc') + answer('prawa'))}
${section('s-risk', '4. Ryzyko naruszenia praw lub wolności osób (art. 35 ust. 7 lit. c RODO)', risks)}
${section('s-meas', '5. Środki planowane w celu zaradzenia ryzyku (art. 35 ust. 7 lit. d RODO)', `<p>Środki przypisane do ryzyk są w punkcie 4.</p><div class="fact"><p class="kind">Fakt z rejestru czynności: środki wspólne</p>${list(d.sharedMeasures, 'Rejestr nie opisuje środków.')}</div>${planned}`)}
${section('s-who', '6. Kto brał udział', who + answer('opinie-osob'))}
${section('s-36', '7. Uprzednie konsultacje z organem nadzorczym (art. 36 ust. 1 RODO)', consultation)}
${section('s-dec', '8. Decyzja i następny przegląd', decision)}
${annex}
${section('s-src', 'Źródła', list(texts.sources, ''))}
</main>
</body>
</html>
`;
}
