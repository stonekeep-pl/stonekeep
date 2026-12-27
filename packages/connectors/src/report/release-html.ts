/**
 * The page of a release report. The same rules as the other pages: inline CSS, no scripts, no
 * requests, every value escaped, black on white so that it prints as it looks.
 */
import { UNDETERMINED, unreadCount } from '@stonekeep/core';
import { CSS, issuerOf, list, or, section, shape } from './client-html.js';
import { cssString, dayPl, esc } from './escape.js';
import { ANSWERS, type Answer, type ReleaseEntry, type ReleaseReport } from './release.js';

const ASK: Record<Answer, string> = {
  purpose: 'Po co',
  owner: 'Kto odpowiada',
  recipients: 'Kto dostaje',
  retention: 'Jak długo',
  noticeReview: 'Tekst dla osób, których dane dotyczą (polityka prywatności)',
};

const STATE: Record<
  ReleaseReport['state'],
  { look: string; shape: string; word: string; lead: string }
> = {
  incomplete: {
    look: 'to_complete',
    shape: 'tri',
    word: 'Raport jest niepełny',
    lead: 'Części zmian nie udało się sprawdzić. Na tej podstawie nie można uznać wersji za sprawdzoną.',
  },
  stopped: {
    look: 'to_complete',
    shape: 'tri',
    word: 'Wersja zatrzymana',
    // the reason comes from `stoppedBy`: a report without it accuses nobody
    lead: 'Trzeba poprawić zmianę albo zapisać decyzję.',
  },
  to_decide: {
    look: 'to_complete',
    shape: 'tri',
    word: 'Czeka na decyzje',
    lead: 'Na część pytań nikt jeszcze nie odpowiedział.',
  },
  settled: {
    look: 'closed',
    shape: 'sq2',
    word: 'Decyzje są zapisane',
    lead: 'Każda zmiana, którą widać w sprawdzonej części, ma odpowiedź.',
  },
  no_change: {
    look: 'closed',
    shape: 'sq2',
    word: 'Nie widać zmian',
    lead: 'W sprawdzonej części projektu dane osobowe są takie same jak w poprzedniej wersji.',
  },
};

/** "1 pytanie czeka", "3 pytania czekają", "5 pytań czeka": the verb follows the number as Polish does. */
function questionsWait(n: number): string {
  const last = n % 10;
  const teen = n % 100 >= 12 && n % 100 <= 14;
  if (n === 1) return '1 pytanie czeka';
  return last >= 2 && last <= 4 && !teen ? `${n} pytania czekają` : `${n} pytań czeka`;
}

/** What the places, tables and files are, in words that need no explanation. */
const UNSEEN = 'Dane, tabele i pliki, których nikt jeszcze nie przejrzał';

function whyStopped({ stoppedBy: by }: ReleaseReport): string {
  if (by === undefined) return '';
  const reasons = by.reasons.join('; ');
  if (by.rule)
    return `Zmiana łamie zasady uzgodnione z klientem. ${reasons === '' ? '' : `Poza tym: ${reasons}. `}`;
  return reasons === ''
    ? ''
    : `Zatrzymał ją program, a nie zasada uzgodniona z klientem: ${reasons}. `;
}

/** One count for the top of the page and for the terminal. "0" beside a list of two older ones was a contradiction. */
const unseen = ({ notChecked: { new: fresh, old = 0 } }: ReleaseReport): string =>
  `${UNSEEN}: ${fresh + old}${old > 0 ? ` (nowe: ${fresh}, z poprzedniej wersji: ${old})` : ''}`;

/** A calm word is only for a version whose changed files were all read. */
function stateOf(r: ReleaseReport): { look: string; shape: string; word: string; lead: string } {
  const state =
    r.state === 'no_change' && (r.facts.length > 0 || r.firstList === 'list')
      ? {
          ...STATE.no_change,
          word: 'Nic nie czeka na decyzję',
          lead:
            r.facts.length > 0 ? 'Zmiany, które nie wymagają pytania, są wymienione niżej.' : '',
        }
      : r.state === 'stopped'
        ? { ...STATE.stopped, lead: `${whyStopped(r)}${STATE.stopped.lead}` }
        : STATE[r.state];
  const { files, open } = r.notChecked;
  // The exit code stays 0 while questions wait, so the words say that nothing blocks and that something waits.
  // What nobody read is still said, in the same line: "nothing blocks" must not hide it.
  const waiting = r.entries.filter((e) => e.state === 'open').length;
  const notRead = files > 0 || open > 0;
  if (r.state === 'to_decide' && waiting > 0) {
    return {
      ...state,
      word: `Nic nie blokuje, ale ${questionsWait(waiting)}${notRead ? ', a nie wszystko sprawdzono' : ''}`,
      lead: notRead ? 'Poza tym zostało coś niesprawdzone, patrz niżej.' : state.lead,
    };
  }
  const unread = [
    ...(files > 0 ? [`${unreadCount(files)}.`] : []),
    ...(open > 0 ? [`Nie ustalono, jakie dane wychodzą z programu (miejsca: ${open}).`] : []),
  ].join(' ');
  if (unread === '') return state;
  return state.look === 'closed'
    ? {
        look: 'to_complete',
        shape: 'tri',
        word: `${state.word}, ale nie wszystko sprawdzono`,
        lead: `${unread} ${state.lead}`,
      }
    : { ...state, lead: `${state.lead} Poza tym ${unread}` };
}

export function releaseStateWord(r: ReleaseReport): string {
  const open = r.entries.filter((e) => e.state !== 'settled').length;
  const word = stateOf(r).word;
  return (
    word +
    (open > 0 && !word.startsWith('Nic nie blokuje') ? ` (do załatwienia: ${open})` : '') +
    (r.notChecked.new + (r.notChecked.old ?? 0) > 0 ? `. ${unseen(r)}` : '')
  );
}

/** The first report of a client: what it was compared with decides what "new" means in it. */
const FIRST_LIST = {
  schema:
    'Poprzednia wersja nie miała spisu danych, dlatego porównano opisy bazy obu wersji. Nowe jest tylko to, czego w poprzednim opisie nie było.',
  list: 'To pierwszy spis danych, a nie porównanie. Poprzednia wersja nie miała spisu, a jej opisu bazy nie udało się odczytać w całości, więc nie wiadomo, co jest nowe.',
};

const BADGE: Record<ReleaseEntry['state'], { look: string; shape: string; word: string }> = {
  stopped: { look: 'to_complete', shape: 'tri', word: 'Zatrzymane' },
  open: { look: 'not_done', shape: 'half', word: 'Do decyzji' },
  settled: { look: 'done', shape: 'circ', word: 'Ustalone' },
};

function entry(e: ReleaseEntry, twin: string): string {
  const b = BADGE[e.state];
  const { answers } = e;
  const rows = answers
    ? `<dl class="odp">${ANSWERS.map(
        (a) =>
          `<div><dt>${ASK[a]}</dt><dd>${answers[a] === null ? `<b class="brak">${UNDETERMINED}</b>` : esc(answers[a])}</dd></div>`,
      ).join('')}</dl>`
    : '';
  const exception = e.exception
    ? `<p><b>Dopuszczono do ${dayPl(e.exception.until)}.</b> Powód: ${esc(e.exception.reason)}. Odpowiada: ${esc(e.exception.owner)}.</p>`
    : '';
  return `<article class="zm ${e.state}">
<header><span class="nr">${esc(e.no)}</span><h3>${esc(e.what)}: ${esc(e.about)}${e.to ? ` <span class="do">dokąd: ${esc(e.to)}</span>` : ''}</h3><span class="badge ${b.look}">${shape(b.shape)}${b.word}</span></header>
${e.category ? `<p class="rodzaj">${esc(e.category)}</p>` : ''}${rows}${exception}${e.question ? `<p><b>${esc(e.question)}</b></p>` : ''}${twin}
</article>`;
}

const EXTRA = `
.zm{border:.8pt solid #161616;padding:1.8mm 2.6mm;margin:0 0 2mm;break-inside:avoid}
.zm.stopped{border-width:2.2pt}.zm.settled{border-color:#777}
.zm header{display:flex;align-items:baseline;gap:2.4mm}.zm h3{font:700 11pt/1.2 Georgia,"Times New Roman","Noto Serif",serif;margin:0;flex:1}
.zm .nr{font-weight:600;min-width:6mm}.zm .do{font-weight:400}.zm p{margin:.8mm 0 0}.zm .rodzaj{color:#333}
.odp{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0 3mm;margin:1.2mm 0 0}.odp div{border-top:.5pt solid #777;padding-top:.6mm}
.odp dt{display:block;font-weight:400;color:#333}.odp dt::after{content:none}.odp dd{display:block}.odp dd::after{content:none}
.brak{font-weight:700;border-bottom:1.4pt solid #161616}
.powod{border-top:.5pt solid #777;padding-top:.6mm;color:#222}
.lepiej{border-left:3pt double #161616;padding:0 0 0 3mm}
@media screen{body{font-size:15px;line-height:1.45}.page,.page p,.page li,.page dt,.page dd,.meta,.foot{font-size:15px}.page h1{font-size:27px}.page h2{font-size:19px;margin:0 0 8px;padding-top:8px}.zm h3{font-size:17px}.page section{margin-bottom:22px}.badge{font-size:14px}.state .w{font-size:22px}.zm{padding:12px 14px}}
@media screen and (max-width:760px){.page{padding:18px 16px;margin:0}.odp{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px}.zm header{flex-wrap:wrap}.zm h3{flex:1 1 12em}}
`;

/**
 * One datum may be settled in one list and open in the other (the answers about the datum are there, a new
 * recipient is not). Without the reason it reads as a contradiction, so each of them says why it stands twice.
 */
function twins(all: readonly ReleaseEntry[]): Map<ReleaseEntry, string> {
  const out = new Map<ReleaseEntry, string>();
  for (const e of all) {
    const other = all.filter(
      (x) => x !== e && x.about === e.about && (x.state === 'settled') !== (e.state === 'settled'),
    );
    if (other.length === 0) continue;
    const nos = other.map((x) => x.no).join(', ');
    const what = other.map((x) => x.what).join('; ');
    out.set(
      e,
      e.state === 'settled'
        ? `<p class="powod"><b>Dlaczego dwa razy:</b> ta sama pozycja jest też wśród pytań (${esc(nos)}). Tu odpowiedzi o danych są ustalone; tam czeka osobna sprawa: ${esc(what)}.</p>`
        : `<p class="powod"><b>Dlaczego dwa razy:</b> te same dane są też na liście ustalonych (${esc(nos)}). Tam jest ustalone to, co opisano w odpowiedziach o danych; tu czeka osobna sprawa: ${esc(e.what)}.</p>`,
    );
  }
  return out;
}

export function renderReleaseReportHtml(r: ReleaseReport): string {
  const st = stateOf(r);
  const twin = twins(r.entries);
  const waiting = r.entries.filter((e) => e.state !== 'settled');
  const settled = r.entries.filter((e) => e.state === 'settled');
  const day = (v: { label: string; on: string | null }): string =>
    `${or(v.label, 'bez nazwy')}${v.on ? `, ${dayPl(v.on)}` : ''}`;
  const { since } = r;
  const better =
    since === null
      ? ''
      : section(
          's-since',
          'Co się zmieniło od poprzedniego raportu',
          `<div class="lepiej"><p>Poprzedni raport: ${dayPl(since.on)}.</p>${
            since.settled.length > 0
              ? `<p><b>Ustalono (${since.settled.length})</b></p>${list(since.settled, '')}`
              : ''
          }${
            since.gone.length > 0
              ? `<p><b>Wycofano z tej wersji (${since.gone.length})</b></p>${list(since.gone, '')}`
              : ''
          }${since.settled.length + since.gone.length === 0 ? '<p>Nic nie zostało jeszcze załatwione.</p>' : ''}${
            since.appeared.length > 0
              ? `<p><b>Doszło (${since.appeared.length})</b></p>${list(since.appeared, '')}`
              : ''
          }<p>Nadal czeka: ${since.stillOpen}.</p></div>`,
        );
  const sim = r.simulation ? '<span class="sim">Przykład, dane zmyślone</span>' : '';
  const font = '9.5pt "Segoe UI",system-ui,sans-serif';
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${or(r.title, 'Raport')}: ${esc(r.client)}</title>
<style>${CSS}${EXTRA}@page{@top-left{content:"${cssString(r.title)}";font:${font};color:#222}@bottom-left{content:"${cssString(`${r.client} · wersja ${r.to.label === '' ? 'bez nazwy' : r.to.label} · ${dayPl(r.createdOn)}`)}";font:${font};color:#333}}</style>
</head>
<body>
<main class="page">
<header>
<h1>${or(r.title, 'Raport')}</h1>
<p class="meta"><span><b>Klient:</b> ${or(r.client, 'nie wskazano')}</span><span><b>Projekt:</b> ${or(r.project, 'nie wskazano')}</span><span><b>Nowa wersja:</b> ${day(r.to)}</span><span><b>Porównano z:</b> ${day(r.from)}</span><span><b>Data raportu:</b> ${dayPl(r.createdOn)}</span>${issuerOf(r)}${sim}</p>
</header>
<div class="state ${st.look}" role="group" aria-label="Wynik">${shape(st.shape)}<span class="w">${st.word}</span><p>${st.lead}<span class="tl">Do załatwienia: ${waiting.length}. Ustalone: ${settled.length}. ${unseen(r)}.</span></p></div>
${r.firstList ? `<p>${FIRST_LIST[r.firstList]}</p>\n` : ''}${r.gaps.length > 0 ? section('s-gaps', 'Czego brakuje w tym raporcie', list(r.gaps, '')) : ''}
${section('s-next', 'Co dalej', `<ul>${r.next.map((n) => `<li><b>${esc(n.who)}</b> ${esc(n.what)}.</li>`).join('')}</ul>`)}
${better}
${section('s-open', `Czeka na decyzję (${waiting.length})`, waiting.length > 0 ? waiting.map((e) => entry(e, twin.get(e) ?? '')).join('\n') : `<p class="nil">${r.state === 'incomplete' ? 'Nie wiadomo, bo raport jest niepełny.' : 'W sprawdzonej części nic nie czeka na decyzję.'}</p>`)}
${settled.length > 0 ? section('s-done', `Ustalone (${settled.length})`, settled.map((e) => entry(e, twin.get(e) ?? '')).join('\n')) : ''}
${
  r.facts.length > 0
    ? section(
        's-facts',
        'Inne zmiany',
        list(
          r.facts.map((f) => `${f}.`),
          '',
        ),
      )
    : ''
}
${section('s-scope', 'Czego nie sprawdzono', list(r.notChecked.sentences, 'Raport nie podaje pominiętego zakresu. To nie znaczy, że wszystko sprawdzono.'))}
${section('s-limits', 'Jak to czytać', '<ul><li>Nowe pole w programie nie dowodzi, że dane są już zbierane, ani że ktoś naruszył przepisy.</li><li>Droga danych w kodzie pokazuje, dokąd dane mogą trafić. Nie dowodzi, że je wysłano.</li><li>Raport powtarza odpowiedzi osób i sam niczego nie rozstrzyga. Nie wskazuje podstawy prawnej i nie zastępuje oceny prawnika.</li></ul>')}
${section('s-podpis', 'Czy raport jest podpisany', '<p>Do raportu może być dołączony podpis (plik podpis-manifest w tym samym folderze). Bez niego nic nie potwierdza, kto raport wystawił. Dołączony podpis pokazuje, którym kluczem go podpisano i że nic w nim nie zmieniono po podpisaniu. Czyj to klucz, wiadomo dopiero po porównaniu odcisku. Podpis nie pokazuje, że to najnowszy raport, więc zapytaj, czy nie ma nowszego. Sprawdzenie robi osoba z programem Stonekeep, na Twoją prośbę. Wynik zawiera odcisk klucza, czyli krótki ciąg znaków. Porównaj go z odciskiem, który wystawca podał Ci osobno (telefonem albo w umowie): mają być identyczne co do znaku.</p>')}
<p class="foot">Szczegóły techniczne ma zespół programistów, pod tymi samymi numerami (Z1, Z2…). Samo otwarcie raportu nie jest zgodą.</p>
</main>
</body>
</html>
`;
}
