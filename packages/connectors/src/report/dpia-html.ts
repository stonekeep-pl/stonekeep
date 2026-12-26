/**
 * The page of a data protection impact assessment, for printing. The same rules as the other report
 * pages: inline CSS, no scripts, no requests, every value escaped. The model comes from
 * `@stonekeep/core` (`dpia.buildDocument`); this file only lays it out.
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

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  `<table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map(
      ([first, ...cells]) =>
        `<tr><th scope="row">${first ?? ''}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`,
    )
    .join('')}</tbody></table>`;

const EXTRA = `.kod{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:9pt}
h3{font:600 10pt "Segoe UI",system-ui,sans-serif;margin:1.6mm 0 .6mm;break-after:avoid}
.fact{border-left:.8pt solid #161616;padding-left:2.4mm;margin:0 0 1.6mm}
.judge{border-left:3pt double #161616;padding-left:2.4mm;margin:0 0 1.6mm}
.kind{font:600 8.5pt "Segoe UI",system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;color:#333;margin:0 0 .4mm}
.q{font-style:italic;color:#222}
.draft{border:1pt solid #161616;padding:1.2mm 2.4mm;margin:0 0 2.2mm}
.foot{font-size:8.5pt;color:#333;margin-top:2mm}`;

export function renderDpiaHtml(d: Doc, texts: DpiaPageTexts): string {
  const st = LOOK[d.state];
  const title = `Ocena skutków dla ochrony danych: ${d.activity.name}`;
  const answer = (id: string): string => {
    const a = d.answers.find((x) => x.id === id);
    if (a === undefined) return '';
    return `<div class="judge"><p class="kind">Odpowiedź człowieka</p><h3>${esc(a.title)}${MARK[a.state]}</h3><p class="q">${esc(a.ask)} (${esc(a.legal)})</p><p>${or(a.text, 'Brak odpowiedzi.')}${stamp(a)}</p></div>`;
  };
  const facts = `<div class="fact"><p class="kind">Fakty z projektu</p>${table(
    ['Co', 'Wartość', 'Źródło'],
    d.facts.map((f) => [
      esc(f.label),
      f.values.length > 0 ? f.values.map(esc).join('; ') : '<span class="nil">brak</span>',
      `<span class="kod">${esc(f.source)}</span>`,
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

  const need = d.screening.decision;
  const screening =
    `<p>Wstępna ocena: <b>${esc(d.screening.outcome)}</b>${d.screening.reason ? ` (${esc(d.screening.reason)})` : ''}. To wskazanie, a nie rozstrzygnięcie prawne.</p>` +
    `<div class="judge"><p class="kind">Decyzja człowieka</p><p>${
      need === undefined
        ? '<b>Brak decyzji</b>, czy przeprowadzić ocenę.'
        : `Czy przeprowadzić ocenę: <b>${esc(need.answer)}</b>${MARK[need.state]}. ${esc(need.reason)}${stamp(need)}`
    }</p></div>` +
    (d.screening.questions.length > 0
      ? table(
          ['Pytanie', 'Odpowiedź', 'Skąd'],
          d.screening.questions.map((q) => [
            esc(q.text),
            esc(q.state),
            esc(q.basis) + (q.hint !== undefined ? `<br><i>Wskazówka: ${esc(q.hint)}</i>` : ''),
          ]),
        ) +
        table(
          ['Kryterium', 'Źródło', 'Spełnione'],
          d.screening.criteria.map((c) => [
            esc(c.title) +
              (c.approximate
                ? ' <i>(pytanie jest szersze niż kryterium: przeczytaj je w źródle)</i>'
                : ''),
            `${esc(c.source)}, ${esc(c.no)}`,
            esc(c.state),
          ]),
        )
      : '');

  const risks =
    `<p>${esc(texts.scaleIntro)}</p>` +
    table(
      ['Stopień', 'Prawdopodobieństwo', 'Waga skutku dla osoby'],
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
                  r.measures.length > 0 ? r.measures.map(esc).join('; ') : 'żadnych'
                }</li><li>Po zastosowaniu środków: ${or(r.after, 'brak oceny')}${
                  r.pointsHigh ? '. <b>Wskazuje na wysokie ryzyko szczątkowe</b>' : ''
                }</li></ul><p>${stamp(r)}</p>`;
        return `<h3>${esc(r.title)}${MARK[r.state]}</h3><p>Co może spotkać osobę: ${esc(r.harm)}</p>${source}<div class="judge"><p class="kind">Ocena człowieka</p>${judged}</div>`;
      })
      .join('');

  const high = d.risks.filter((r) => r.pointsHigh);
  const pc = d.priorConsultation;
  const consultation =
    `<p>${
      high.length > 0
        ? `Ryzyka, które po zastosowaniu środków wskazują na wysokie ryzyko szczątkowe: ${high.map((r) => esc(r.title)).join('; ')}.`
        : 'Żadne ocenione ryzyko nie ma po zastosowaniu środków obu wartości co najmniej 3.'
    }</p><div class="judge"><p class="kind">Odpowiedź człowieka</p><p>Czy pozostaje wysokie ryzyko: ${
      pc === undefined
        ? '<b>brak odpowiedzi</b>.'
        : `<b>${esc(pc.answer)}</b>${MARK[pc.state]}. ${esc(pc.reason)}${stamp(pc)}`
    }</p></div>` +
    (pc?.answer === 'tak'
      ? '<p><b>Przed rozpoczęciem przetwarzania administrator konsultuje się z Prezesem UODO</b> (art. 36 ust. 1 RODO). Organ ma na pisemne zalecenie do ośmiu tygodni od wpłynięcia wniosku i może ten termin przedłużyć o sześć tygodni (art. 36 ust. 2).</p>'
      : '');

  const decision =
    d.state === 'zakonczona' && d.decision !== undefined
      ? `<p><b>Ocena zakończona.</b>${stamp(d.decision)}</p>`
      : d.decision !== undefined
        ? `<p>Decyzję o zakończeniu zapisano${stamp(d.decision)}, ale od tego czasu ocena albo projekt się zmieniły. <b>Decyzja wymaga potwierdzenia.</b></p>`
        : '<p><b>Brak decyzji.</b> Ocena nie jest zakończona.</p>';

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
${section('s-open', `Otwarte pytania${d.open.length > 0 ? ` (${d.open.length})` : ''}`, open)}
${d.outdated.length > 0 ? section('s-old', `Do ponownego przejrzenia po zmianie w projekcie (${d.outdated.length})`, `<ul>${outdated}</ul>`) : ''}
${d.notes.length > 0 ? section('s-notes', 'Zmiany, które nie podważają odpowiedzi', list(d.notes, '')) : ''}
${section('s-need', '1. Czy ocena skutków jest potrzebna', screening)}
${section('s-desc', '2. Opis przetwarzania (art. 35 ust. 7 lit. a RODO)', facts + answer('opis') + answer('skala') + answer('interes'))}
${section('s-nec', '3. Niezbędność i proporcjonalność (art. 35 ust. 7 lit. b RODO)', answer('niezbednosc'))}
${section('s-risk', '4. Ryzyko naruszenia praw lub wolności osób (art. 35 ust. 7 lit. c RODO)', risks)}
${section('s-meas', '5. Środki planowane w celu zaradzenia ryzyku (art. 35 ust. 7 lit. d RODO)', `<p>Środki przypisane do ryzyk są w punkcie 4.</p><div class="fact"><p class="kind">Fakt z rejestru czynności: środki wspólne</p>${list(d.sharedMeasures, 'Rejestr nie opisuje środków.')}</div>${answer('prawa')}`)}
${section('s-who', '6. Kto brał udział', `<div class="judge"><p class="kind">Inspektor ochrony danych (art. 35 ust. 2 RODO)</p><p>${d.dpoOpinion === undefined ? `<b>Brak zapisu konsultacji.</b>` : `${esc(d.dpoOpinion.text)}${MARK[d.dpoOpinion.state]}${stamp(d.dpoOpinion)}`}</p></div>${answer('opinie-osob')}`)}
${section('s-36', '7. Uprzednie konsultacje z organem nadzorczym (art. 36 ust. 1 RODO)', consultation)}
${section('s-dec', '8. Decyzja', `${decision}<p>Ocenę trzeba przejrzeć, gdy zmienia się ryzyko (art. 35 ust. 11 RODO). Polecenie <span class="kod">stonekeep dpia sprawdz</span> pokazuje po każdej zmianie projektu, których odpowiedzi to dotyczy.</p>`)}
${section('s-src', 'Źródła', list(texts.sources, ''))}
</main>
</body>
</html>
`;
}
