/* eslint-disable @typescript-eslint/no-unnecessary-condition -- the report may come from a file: a missing part must still render */
/**
 * The page of a change report, in the words of the person who answers for the data. The same rules as
 * the page of a request: inline CSS, no scripts, no requests, every value escaped.
 */
import { CSS, list, or, section, shape } from './client-html.js';
import { cssString, esc } from './escape.js';
import type { ChangeReport, ChangedField } from './types.js';

const MONTHS =
  'stycznia lutego marca kwietnia maja czerwca lipca sierpnia września października listopada grudnia'.split(
    ' ',
  );
/** `2026-12-14` -> `14 grudnia 2026`. Not `Intl`: the page must be the same on every computer. */
export function dayPl(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  const month = MONTHS[Number(m?.[2]) - 1];
  return m && month ? `${Number(m[3])} ${month} ${m[1] ?? ''}` : 'brak daty';
}

const STATE: Record<
  ChangeReport['state'],
  { look: string; shape: string; word: (r: ChangeReport) => string; lead: string }
> = {
  incomplete: {
    look: 'to_complete',
    shape: 'tri',
    word: () => 'Raport jest niepełny',
    lead: 'Nie wszystko udało się porównać. Najpierw trzeba to uzupełnić, potem przygotować raport jeszcze raz.',
  },
  to_decide: {
    look: 'to_complete',
    shape: 'tri',
    word: (r) => `Do decyzji: ${r.openCount}`,
    lead: 'Ktoś musi odpowiedzieć na pytania niżej, zanim ta zmiana zacznie działać.',
  },
  decided: {
    look: 'closed',
    shape: 'sq2',
    word: () => 'Każda zmiana ma zapisaną decyzję',
    lead: 'Sprawdź, czy cele i osoby odpowiedzialne nadal się zgadzają.',
  },
  no_change: {
    look: 'closed',
    shape: 'sq2',
    word: () => 'Nic się nie zmieniło',
    lead: 'Lista danych osobowych jest taka sama jak w poprzedniej wersji.',
  },
};
/** With the number of fields nobody could judge, so that no state is read as "all clear". */
export const changeStateWord = (r: ChangeReport): string =>
  (STATE[r.state] ?? STATE.incomplete).word(r) +
  (r.toCheck.total > 0 ? `. Nierozpoznane pola: ${r.toCheck.total}` : '');

const SHOWN = 40;
const rest = (total: number, shown: number): string =>
  total > shown ? `<p>i jeszcze ${total - shown}. Pełną listę pokaże programista.</p>` : '';

const place = (f: ChangedField): string => `${or(f.file, 'brak pliku')}, wiersz ${esc(f.line)}`;
const what = (f: ChangedField): string =>
  `<b>${or(f.what, 'dane osobowe')}</b><br>${f.table ? `${esc(f.table)}: ` : ''}<span class="kod">${or(f.name, 'bez nazwy')}</span>`;

function answer({ decision: d }: ChangedField): string {
  if (!d) return '<b>Po co są te dane i kto za nie odpowiada?</b>';
  const since = d.on ? `Zapisano ${dayPl(d.on)}.` : 'Decyzja jeszcze niezatwierdzona w projekcie.';
  const to =
    d.recipients === null
      ? ''
      : d.recipients.length === 0
        ? ' Nikt inny ich nie dostaje.'
        : ` Dostają je: ${d.recipients.map(esc).join(', ')}.`;
  return `${or(d.purpose, 'brak celu')}. <b>Odpowiada:</b> ${or(d.owner, 'nie wskazano')}.${to} ${since}${d.reviewBy ? ` Sprawdzić ponownie do ${dayPl(d.reviewBy)}.` : ''}`;
}

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  `<table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows
    .map(
      ([first, ...cells]) =>
        `<tr><th scope="row">${first ?? ''}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`,
    )
    .join('')}</tbody></table>`;

const EXTRA = `.kod{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:9pt}`;

export function renderChangeReportHtml(r: ChangeReport): string {
  const st = STATE[r.state] ?? STATE.incomplete;
  const open = r.added.filter((f) => !f.decision);
  const done = r.added.filter((f) => f.decision);
  const questions = r.other.filter((o) => o.question);
  const facts = r.other.filter((o) => !o.question);

  const decide =
    open.length + questions.length === 0
      ? '<p class="nil">Nic nie czeka na odpowiedź.</p>'
      : (open.length > 0
          ? table(
              ['Nowe dane', 'Pytanie', 'Gdzie w projekcie'],
              open.map((f) => [what(f), answer(f), place(f)]),
            )
          : '') +
        (questions.length > 0
          ? `<ul>${questions.map((o) => `<li>${esc(o.text)}. <b>${esc(o.question)}</b></li>`).join('')}</ul>`
          : '');

  const since = `${or(r.comparedWith.label, 'poprzednia wersja')}${r.comparedWith.on ? ` z ${dayPl(r.comparedWith.on)}` : ''}`;
  const changed =
    (r.firstList
      ? '<p>To pierwszy spis danych w tym projekcie, a nie lista zmian. Poprzednia wersja nie miała spisu.</p>'
      : '') +
    (done.length > 0
      ? table(
          ['Nowe dane z decyzją', 'Po co są i kto odpowiada', 'Gdzie w projekcie'],
          done.map((f) => [what(f), answer(f), place(f)]),
        )
      : '') +
    (r.removed.length > 0
      ? `<p><b>Zniknęły z projektu: ${r.removed.length}.</b> To nie znaczy, że usunięto dane zapisane wcześniej: zapytaj, co się z nimi stało.</p>` +
        table(
          ['Dane', 'Gdzie były'],
          r.removed.map((f) => [what(f), place(f)]),
        )
      : '') +
    (facts.length > 0 ? `<ul>${facts.map((o) => `<li>${esc(o.text)}.</li>`).join('')}</ul>` : '');
  const summary = `Nowe dane: ${r.added.length}, zniknęły: ${r.removed.length}, inne zmiany: ${r.other.length}.`;

  const unsure = r.toCheck.fields.slice(0, SHOWN);
  const unread = r.notRead.places.slice(0, SHOWN);
  const lookYourself =
    '<p>Nazwa tych pól nie rozstrzyga, co w nich jest. Lista obejmuje cały projekt, nie tylko tę zmianę, i niczego nie blokuje. Zapytaj programistę, co tam trafia.</p>' +
    table(
      ['Pole', 'Dlaczego pytamy', 'Gdzie w projekcie'],
      unsure.map((f) => [
        `${f.table ? `${esc(f.table)}: ` : ''}<span class="kod">${or(f.name, 'bez nazwy')}</span>`,
        esc(f.why),
        `${or(f.file, 'brak pliku')}, wiersz ${esc(f.line)}`,
      ]),
    ) +
    rest(r.toCheck.total, unsure.length);
  const notRead =
    '<p>Te miejsca program widział, ale nie umie ich odczytać. Mogą tam być dane osobowe.</p>' +
    `<ul>${unread.map((n) => `<li>${or(n.file, 'brak pliku')}${n.line === null ? '' : `, wiersz ${esc(n.line)}`}: ${esc(n.what)}</li>`).join('')}</ul>` +
    rest(r.notRead.total, unread.length);

  const sim = r.simulation
    ? '<span class="sim">Przykład albo próba, nie prawdziwa zmiana</span>'
    : '';
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${or(r.title, 'Raport zmiany')}</title>
<style>${CSS}${EXTRA}@page{@top-left{content:"${cssString(r.title)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#222}@bottom-left{content:"${cssString(r.client)}";font:9.5pt "Segoe UI",system-ui,sans-serif;color:#333}}</style>
</head>
<body>
<main class="page">
<header>
<h1>${or(r.title, 'Raport zmiany')}</h1>
<p class="meta"><span><b>Klient:</b> ${or(r.client, 'nie wskazano')}</span><span><b>Projekt:</b> ${or(r.project, 'nie wskazano')}</span>${r.reference ? `<span><b>Zmiana:</b> ${esc(r.reference)}</span>` : ''}<span><b>Data raportu:</b> ${dayPl(r.createdOn)}</span><span><b>Porównano z wersją:</b> ${since}</span>${sim}</p>
</header>
<div class="state ${st.look}" role="group" aria-label="Wynik">${shape(st.shape)}<span class="w">${changeStateWord(r)}</span><p>${st.lead}<span class="tl">${summary}</span></p></div>
${r.gaps.length > 0 ? section('s-gaps', 'Czego brakuje w tym raporcie', list(r.gaps, '')) : ''}
${section('s-open', `Co wymaga decyzji${r.openCount > 0 ? ` (${r.openCount})` : ''}`, decide)}
${section('s-changes', 'Co się zmieniło', changed || '<p class="nil">Poza pytaniami powyżej nie ma innych zmian.</p>')}
${r.toCheck.total > 0 ? section('s-unsure', `Sprawdź sam (${r.toCheck.total})`, lookYourself) : ''}
${r.notRead.total > 0 ? section('s-unread', `Nie odczytano (${r.notRead.total})`, notRead) : ''}
${section('s-scope', 'Czego nie sprawdzono', list(r.scope.notChecked, 'Raport nie wymienia zakresu pominiętego. To nie znaczy, że wszystko sprawdzono.'))}
${section('s-answer', 'Jak odpowiedzieć', '<p>Odpowiedz osobie, która przysłała ten raport: po co są te dane, kto za nie odpowiada, kto je dostaje. Programista zapisze odpowiedź w projekcie, a następny raport ją pokaże. Samo otwarcie raportu nie jest zgodą.</p>')}
<p class="foot"><b>Dla osoby technicznej.</b> ${esc(r.proof.tool.name)} ${esc(r.proof.tool.version)}. Wersja projektu: <span class="kod">${or(r.proof.commit, 'poza repozytorium')}</span>. Suma spisu: <span class="kod">${or(r.proof.dataMap, 'brak')}</span>. Suma decyzji: <span class="kod">${or(r.proof.policy, 'brak pliku')}</span>.</p>
<p class="foot"><b>Suma kontrolna.</b> Porównaj sumę SHA-256 manifestu z sumą, którą dostałeś osobno: pliki mogły zostać podmienione razem z manifestem. Suma nie wskazuje autora.</p>
</main>
</body>
</html>
`;
}
