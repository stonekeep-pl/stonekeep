/**
 * The page of `stonekeep statystyki`: one file that opens without a network. Inline CSS, no script, no
 * request; the two filters are radio buttons that CSS reads. Every value is escaped, and the model has no
 * field for text that a person typed.
 *
 * The order is the reader's: what needs somebody now, what the program stopped, what is known about the
 * data. A number stands with what it counts and where it comes from; a missing source is said to be
 * missing and never drawn as a zero.
 */
import { dataCategoryLabel } from '@stonekeep/core';
import {
  categoryShort,
  isMissing,
  undecidedNext,
  mattersOf,
  NO_CODE,
  type ChangeRecord,
  type DataState,
  type Fate,
  type HistoryFacts,
  type ItemRecord,
  type Missing,
  type MissingReason,
  type PeriodStats,
  type ProjectStats,
  type Statistics,
  type Tally,
  type Target,
  type WaitingGroup,
} from './model.js';
import { barsChart, trendChart, CHART_CSS, CHART_DEFS } from './chart.js';
import { cmd, esc, nb, span } from './html.js';
import {
  asideOf,
  overview,
  PANEL_CSS,
  standingLine,
  unseenOf,
  type PanelData,
} from './overview.js';
import {
  counted,
  dayPl,
  fieldsPl,
  form,
  inTablesPl,
  lab,
  LABELS,
  ofCheckedPl,
  type Label,
} from './words.js';

/** In the head of every page of this command: only such a file is ever replaced. */
export const GENERATOR = 'stonekeep statystyki';

export { esc };

const TARGET_PL: Readonly<Record<Target, string>> = {
  ai: 'usługa AI',
  log: 'dziennik aplikacji',
  analytics: 'analityka',
  external: 'inna firma',
  own: 'własny system',
  storage: 'pliki i magazyn danych',
  export: 'eksport',
  unknown: 'odbiorca nieustalony',
  none: 'samo pole, bez odbiorcy',
};
const FATE_PL: Readonly<Record<Fate, { word: string; shape: string; text: string }>> = {
  open: {
    word: 'nadal w kodzie',
    shape: 'tri',
    text: 'Nadal w kodzie, bez zapisanej decyzji.',
  },
  removed: {
    word: 'usunięte',
    shape: 'circ',
    text: 'Usunięte z kodu albo ze schematu.',
  },
  accepted: {
    word: 'dozwolone pisemną decyzją',
    shape: 'sq',
    text: 'Dozwolone: w plikach projektu jest zapisana decyzja.',
  },
  mapped: {
    word: 'wpisane do mapy danych',
    shape: 'circ',
    text: 'Pole jest już w mapie danych.',
  },
  untracked: {
    word: 'bez dalszego śladu',
    shape: 'dash',
    text: 'Program nie umie odczytać z plików, co stało się potem z taką zmianą.',
  },
};

/**
 * The reason that the gaps of several projects share; where they differ, the program could not judge. A page
 * drawn from a file of an older version has gaps without a reason: they read as before.
 */
const together = (items: readonly unknown[]): MissingReason => {
  const reasons = new Set(items.flatMap((i) => (isMissing(i) ? [i.reason] : [])));
  const [only] = reasons;
  return reasons.size === 1 && only !== undefined ? only : 'not-evaluated';
};

function missing(m: Missing): string {
  // a file that nobody has to keep is no gap that hides something: said as a choice, with the same reason
  return `<p class="brak"><b>${m.reason === 'not-kept' ? 'Nie prowadzicie tego w programie.' : 'Brak danych.'}</b> ${esc(m.why.charAt(0).toUpperCase() + m.why.slice(1))}.${
    m.command === undefined ? '' : ` Dane da:<span class="cmdl">${cmd(m.command)}</span>`
  }</p>`;
}

/** A row of the ledger: the number, what it counts, and what it was before. */
function row(n: number | string, label: string, more = '', cls = ''): string {
  return `<tr${cls ? ` class="${cls}"` : ''}><td class="n">${esc(n)}</td><th scope="row">${label}</th><td class="more">${more}</td></tr>`;
}
const ledger = (rows: string, caption: string): string =>
  `<table class="ksiega"><caption>${esc(caption)}</caption><tbody>${rows}</tbody></table>`;

/** A counted row: the number, its label in the form of that number, and what follows the label. */
interface Counted {
  n: number;
  label: Label;
  tail?: string;
  cls?: string;
  /** A zero that is good news and that a person looks for: it stays a row. */
  keep?: boolean;
}
const count = (n: number, label: Label, more: Omit<Counted, 'n' | 'label'> = {}): Counted => ({
  n,
  label,
  ...more,
});
/**
 * Rows that say something, and under them one line with everything that is zero. No number is left
 * out: a zero is named in that line. A row given as text (`5 z 13`) always stays.
 */
function counts(rows: readonly (Counted | string)[], caption: string): string {
  const zeros = rows.filter((r): r is Counted => typeof r !== 'string' && r.n === 0 && !r.keep);
  const shown = rows
    .filter((r) => typeof r === 'string' || !zeros.includes(r))
    .map((r) =>
      typeof r === 'string'
        ? r
        : row(r.n, `${esc(lab(r.n, r.label))}${r.tail ?? ''}`, '', r.n > 0 ? (r.cls ?? '') : ''),
    );
  return `${shown.length > 0 ? ledger(shown.join(''), caption) : ''}${
    zeros.length > 0
      ? `<p class="zera"><b>Zero:</b> ${zeros.map((z) => esc(LABELS[z.label][2])).join('; ')}.</p>`
      : ''
  }`;
}

function chip(fate: Fate): string {
  const f = FATE_PL[fate];
  return `<span class="los ${fate}"><span class="sh ${f.shape}" aria-hidden="true"></span>${esc(f.word)}</span>`;
}

/** A long list shows its first five; the rest is one click away and is printed whole. */
function folded(items: readonly string[], tag: 'ol' | 'ul', cls: string, shown = 5): string {
  const open = `<${tag}${cls ? ` class="${cls}"` : ''}>`;
  if (items.length <= shown + 1) return `${open}${items.join('')}</${tag}>`;
  const rest = items.slice(shown);
  return `${open}${items.slice(0, shown).join('')}</${tag}><details class="wiecej"><summary>Pokaż ${lab(rest.length, 'remaining')} ${rest.length}</summary>${open}${rest.join('')}</${tag}></details>`;
}

// --- 1. what needs somebody now -----------------------------------------------------------------------

/** Above the things to do: which stopped changes the list cannot hold, and why. */
function outsideNote(h: Missing | HistoryFacts, project?: string): string {
  const who = project === undefined ? '' : ` (${esc(project)})`;
  if (isMissing(h))
    return `<p class="uciete"><b>Bez historii zmian${who}.</b> ${esc(h.why.charAt(0).toUpperCase() + h.why.slice(1))}. Sprawy poniżej pochodzą z plików projektu na dziś.</p>`;
  const u = unseenOf(h);
  return u === undefined
    ? ''
    : `<p class="uciete"><b>Historia zmian jest niepełna${who}.</b> ${u.html} Zmian zatrzymanych wcześniej nie ma w liczbach zmian na tej stronie. To, co stoi w dzisiejszym kodzie wbrew zakazowi albo regule, program ocenia w całym kodzie, niezależnie od historii.${
        u.command === undefined
          ? ''
          : ` Pełną historię da:<span class="cmdl">${cmd(u.command)}</span>`
      }</p>`;
}

function waitingSection(
  w: Missing | WaitingGroup[],
  project?: (g: WaitingGroup, i: number) => string,
): string {
  if (isMissing(w)) return missing(w);
  const now = w.filter((g) => g.level === 'now');
  const soon = w.filter((g) => g.level === 'soon');
  const group = (g: WaitingGroup): string => {
    const item = (i: WaitingGroup['items'][number], n: number): string =>
      `<li>${project ? `<span class="proj">${esc(project(g, n))}</span> ` : ''}<span class="co">${esc(i.text)}</span>${
        i.due !== undefined ? ` <span class="kiedy">termin: ${nb(i.due)}</span>` : ''
      }${i.since !== undefined ? ` <span class="kiedy">od ${nb(i.since)}</span>` : ''}${
        i.owner !== undefined ? ` <span class="kto">odpowiada: ${esc(i.owner)}</span>` : ''
      }${i.command !== undefined ? ` <span class="cmdl">${cmd(i.command)}</span>` : ''}</li>`;
    const special = g.special ?? [];
    const matters = mattersOf(g);
    // the things that one person settles in one go, said before the list of every one of them
    const inOneGo =
      matters.length === g.items.length
        ? ''
        : `<p class="razem"><b>${
            matters.length === 1
              ? 'Do załatwienia za jednym razem'
              : `Do załatwienia w ${matters.length} podejściach`
          }:</b> ${matters.map((m) => esc(m.text)).join('; ')}.</p>`;
    return `<div class="sprawa ${g.kind}${g.level === 'now' ? ' teraz' : ''}">
<h3><span class="ile">${g.items.length}</span> ${esc(g.title)}${esc(asideOf(g, false))}</h3>
${inOneGo}${
      special.length === 0
        ? ''
        : `<p class="art9"><b>${counted(special.length, 'pole', 'pola', 'pól')} szczególnej kategorii (art. 9)</b>, poza polami z celem w rejestrze czynności: ${special.map((t) => esc(t)).join('; ')}.</p>`
    }${folded(g.items.map(item), 'ul', '')}
<p class="krok"><b>Następny krok:</b> ${esc(g.next)} ${cmd(g.command)}</p>
</div>`;
  };
  if (w.length === 0)
    return '<p class="spokoj"><span class="sh ok" aria-hidden="true"></span>W plikach projektu nic nie czeka dziś na człowieka: każde pole ma cel i osobę odpowiedzialną, żaden termin nie minął.</p>';
  return `${
    now.length === 0
      ? '<p class="spokoj"><span class="sh ok" aria-hidden="true"></span>Nic nie jest po terminie i nic nie czeka na decyzję.</p>'
      : now.map(group).join('')
  }${soon.length > 0 ? `<h3 class="pod">Wkrótce</h3>${soon.map(group).join('')}` : ''}`;
}

// --- 2. what the program stopped ----------------------------------------------------------------------

const delta = (now: number, before: number | undefined): string =>
  before === undefined ? '' : `poprzednio: ${before}`;

function tallyRows(t: Tally, previous: Tally | undefined): string {
  return [
    row(t.checked, lab(t.checked, 'changesChecked'), delta(t.checked, previous?.checked)),
    row(t.stopped, lab(t.stopped, 'stopped'), delta(t.stopped, previous?.stopped), 'stop'),
    row(t.asked, lab(t.asked, 'changesAsked'), delta(t.asked, previous?.asked), 'ask'),
    row(t.clean, lab(t.clean, 'changesClean'), delta(t.clean, previous?.clean), 'ok'),
    ...(t.incomplete > 0 || (previous?.incomplete ?? 0) > 0
      ? [
          row(
            t.incomplete,
            lab(t.incomplete, 'incomplete'),
            delta(t.incomplete, previous?.incomplete),
          ),
        ]
      : []),
  ].join('');
}

function thing(i: ItemRecord, r: ChangeRecord, project?: string): string {
  const by =
    i.fate === 'accepted' && i.acceptedBy !== undefined
      ? `Dozwolone pisemną decyzją: wyjątek do ${nb(i.acceptedBy.until)}, odpowiada ${esc(i.acceptedBy.owner)}.`
      : esc(FATE_PL[i.fate].text) +
        (i.fateOn !== undefined ? ` Widać to od wersji z dnia ${nb(i.fateOn)}.` : '');
  return `<li class="rzecz ${i.fate}">
<p class="gdzie">${project ? `<span class="proj">${esc(project)}</span> ` : ''}${nb(r.date)} <span class="wersja">wersja ${esc(r.commit)}</span> ${chip(i.fate)}</p>
<p class="co"><b>${esc(i.title)}:</b> ${esc(i.subject)}</p>
<p class="czemu">Powód: ${esc(i.rule)}. ${by}</p>
</li>`;
}

interface Scope {
  records: { r: ChangeRecord; project?: string }[];
  period: PeriodStats;
  program: string;
  /** What the judged history does not hold, said before any number of it. */
  cut: string;
}

function stoppedSection(s: Scope): string {
  const { period: p } = s;
  if (isMissing(p.changes)) return missing(p.changes);
  const c = p.changes;
  const inside = s.records.filter((x) => x.r.date >= p.from && x.r.date <= p.to);
  const of = (d: ItemRecord['decision']) =>
    inside.flatMap((x) =>
      x.r.items.filter((i) => i.decision === d).map((i) => thing(i, x.r, x.project)),
    );
  const blocked = of('block').reverse();
  const asked = of('review').reverse();
  const askedIn = inside.filter((x) => x.r.items.some((i) => i.decision === 'review')).length;
  const lead =
    c.checked === 0
      ? 'W tym okresie w historii nie ma żadnej zmiany.'
      : c.stopped === 0
        ? `Program nie zatrzymał żadnej ${ofCheckedPl(c.checked)}.`
        : `Program zatrzymał <b>${c.stopped}</b> ${ofCheckedPl(c.checked)}.`;
  const split = (
    title: string,
    counts: Partial<Record<string, number>>,
    label: (k: string) => string,
  ) => {
    const rows = Object.entries(counts).sort(([, a], [, b]) => (b ?? 0) - (a ?? 0));
    return rows.length === 0
      ? ''
      : `<div><h4>${esc(title)}</h4><ul class="podzial">${rows.map(([k, n]) => `<li><span class="n">${n}</span> ${esc(label(k))}</li>`).join('')}</ul></div>`;
  };
  const fates = (['open', 'accepted', 'mapped', 'removed', 'untracked'] as const)
    .filter((f) => c.fates[f] > 0)
    .map((f) => `<li><span class="n">${c.fates[f]}</span> ${chip(f)}</li>`)
    .join('');
  return `${s.cut}<p class="lead">${lead}</p>
${ledger(tallyRows(c, c.previous), p.from === p.to ? `Zmiany w dniu ${dayPl(p.from)}` : `Zmiany w okresie ${dayPl(p.from)} – ${dayPl(p.to)}`)}
${
  c.previous !== undefined
    ? `<p class="zrodlo">„Poprzednio” to okres tej samej długości tuż przed tym: ${span(c.previous.from, c.previous.to)}.</p>`
    : p.key === 'all'
      ? ''
      : '<p class="zrodlo">Bez porównania z poprzednim okresem: policzona historia tak daleko nie sięga.</p>'
}
${
  blocked.length === 0
    ? ''
    : `<h3 class="pod">Co zostało zatrzymane (${counted(c.stoppedThings, 'rzecz', 'rzeczy', 'rzeczy')})</h3>
<div class="trzy">${split('Jakie dane', c.byCategory, categoryShort)}${split('Dokąd miały trafić', c.byTarget, (k) => TARGET_PL[k as Target])}${split('Która zasada', c.byRule, (k) => k)}<div><h4>Co stało się potem</h4><ul class="podzial">${fates}</ul></div></div>
${folded(blocked, 'ol', 'rzeczy')}`
}
${
  asked.length === 0
    ? ''
    : `<details class="pytania"><summary>Pytania do człowieka w tym okresie: ${counted(c.askedThings, 'rzecz', 'rzeczy', 'rzeczy')} w ${counted(askedIn, 'zmianie', 'zmianach', 'zmianach')}</summary><p class="zrodlo">Liczba wyżej („do decyzji człowieka”) liczy zmiany, a ta lista rzeczy: jedna zmiana może mieć kilka pytań, a zmiana zatrzymana, która ma także pytania, jest liczona jako zatrzymana. Program pyta i niczego nie rozstrzyga. Czy ktoś przejrzał zmianę, widać tylko wtedy, gdy odpowiedź trafiła do plików projektu.</p>${folded(asked, 'ol', 'rzeczy')}</details>`
}`;
}

function replayNote(p: ProjectStats, program: string): string {
  const h = p.history;
  if (isMissing(h)) return '';
  const cut =
    h.cut === 'time'
      ? ` Zabrakło czasu: policzono ${h.replayed} z ${h.changesInWindow} zmian, od najnowszej. Dłuższy czas: --limit-czasu.`
      : h.cut === 'count'
        ? ` Policzono ${h.replayed} najnowszych zmian z ${h.changesInWindow}. Więcej: --zmiany.`
        : '';
  return `<p class="zrodlo"><b>Skąd te liczby:</b> lokalna historia git, główna linia, ${span(h.from, h.to)}; zmian: ${h.replayed}.${cut} <b>Program przeszedł tę historię dziś i ocenił każdą dawną zmianę tak, jak ocenia nowe</b> (wersja programu ${esc(program)}), według zasad, które projekt miał w dniu zmiany. To nie jest zapis tego, co ktoś zobaczył wtedy. Zmiana zatrzymana i poprawiona przed scaleniem nie zostawia w historii śladu.${
    h.failed > 0
      ? ` Wersji, których nie udało się odczytać: ${h.failed}; pominięto je i nie zgadywano wyniku.`
      : ''
  }${
    h.shallowCut
      ? ' Repozytorium jest płytką kopią (git clone --depth) i kończy się w policzonych miesiącach, więc starszych zmian tu nie ma. Pełną historię pobiera git fetch --unshallow.'
      : h.shallow
        ? ' Repozytorium jest płytką kopią (git clone --depth), ale sięga dalej niż policzone miesiące.'
        : ''
  }${h.ms !== undefined ? ` Czas liczenia: ${(h.ms / 1000).toFixed(1)} s.` : ''}</p>`;
}

function collectedNote(p: ProjectStats): string {
  const c = p.collected;
  if (isMissing(c))
    return `<div class="zapisane"><h3 class="pod">Wyniki zapisane wtedy, gdy zmiany powstawały</h3>${missing(c)}</div>`;
  return `<div class="zapisane"><h3 class="pod">Wyniki zapisane wtedy, gdy zmiany powstawały</h3>
${ledger(tallyRows(c.tally, undefined), 'Zapisane wyniki stonekeep pr')}
<p class="zrodlo"><b>Skąd te liczby:</b> pliki z wynikami stonekeep pr w folderze projektu, razem ${c.files}${
    c.from !== undefined && c.to !== undefined ? `, ${span(c.from, c.to)}` : ''
  }. To osobne liczenie: nie sumuje się z policzonym wstecz.${c.undated > 0 ? ` Plików bez daty w nazwie: ${c.undated}.` : ''}${
    c.leftOut > 0
      ? ` Pominięto ${c.leftOut} ${lab(c.leftOut, 'files')}, których ten program nie umie odczytać; ich nazwy wypisano w terminalu.`
      : ''
  }</p></div>`;
}

// --- 3. what is known about the data ------------------------------------------------------------------

function dataSection(
  today: Missing | DataState,
  period: PeriodStats | undefined,
  chart: string,
): string {
  if (isMissing(today)) return missing(today);
  const t = today;
  const b = period?.dataBefore;
  const was = (n: number | undefined): string =>
    b === undefined || n === undefined ? '' : `${nb(b.date)}: ${n}`;
  const lead = `W schemacie ${form(t.fields, 'jest', 'są', 'jest')} <b>${fieldsPl(t.fields)}</b> z danymi osobowymi ${inTablesPl(t.tables)}.`;
  const max = Math.max(1, ...Object.values(t.byCategory));
  const categories = Object.entries(t.byCategory)
    .sort(([, a], [, b2]) => b2 - a)
    .map(
      ([k, n]) =>
        `<tr><th scope="row">${esc(dataCategoryLabel('pl', k))}</th><td class="pasek"><span style="width:${((n / max) * 100).toFixed(1)}%"></span></td><td class="n">${n}</td></tr>`,
    )
    .join('');
  const answers =
    period === undefined || isMissing(period.answers)
      ? ''
      : `<p class="zrodlo">Decyzje zapisane albo zmienione w tym okresie: ${period.answers.written} (z historii pliku stonekeep.policy.yaml).</p>`;
  return `<p class="lead">${lead}</p>
${ledger(
  [
    row(t.fields, lab(t.fields, 'fields'), was(b?.fields)),
    row(t.inMap, lab(t.inMap, 'inMap')),
    row(t.outsideMap, lab(t.outsideMap, 'outsideMap'), '', t.outsideMap > 0 ? 'stop' : ''),
    row(t.special, lab(t.special, 'special'), was(b?.special)),
    row(
      `${t.decided} z ${t.inMap}`,
      'z celem i osobą odpowiedzialną',
      b === undefined ? '' : `${nb(b.date)}: ${b.decided}`,
    ),
    row(`${t.withRetention} z ${t.inMap}`, 'z okresem przechowywania w stonekeep.policy.yaml'),
    row(t.questions + t.tablesNotAssessed, lab(t.questions + t.tablesNotAssessed, 'openNames')),
  ].join(''),
  'Pola z danymi osobowymi dziś',
)}
<p class="zrodlo"><b>Skąd te liczby:</b> pliki schematu, stonekeep-datamap.json i stonekeep.policy.yaml w folderze projektu, tak jak są dziś na dysku. Przeczytano kolumn: ${t.columnsRead}, tabel: ${t.tablesRead}.${
    t.unreadSchemaFiles > 0
      ? ` <b>Plików schematu, których nie odczytano: ${t.unreadSchemaFiles}; liczby mogą być za małe.</b>`
      : ''
  } Program rozpoznaje pola po nazwach i typach. Nie czyta zawartości bazy.</p>
${answers}
<h3 class="pod">Kategorie danych</h3>
<table class="kat"><caption>Pola według kategorii, dziś</caption><tbody>${categories}</tbody></table>
${chart}`;
}

// --- the page -----------------------------------------------------------------------------------------

function projectView(p: ProjectStats, program: string, asOf: string): string {
  const periodViews = (make: (period: PeriodStats) => string): string =>
    p.periods
      .map((period) => `<div class="ov" data-o="${period.key}">${make(period)}</div>`)
      .join('');
  const months = !isMissing(p.history) ? barsChart(p.replayed, p.history.from, asOf) : '';
  const trend = trendChart(p.points, asOf);
  const recipients = isMissing(p.recipients)
    ? missing(p.recipients) +
      (p.recipients.why === NO_CODE
        ? '<p class="zrodlo">Program czyta kod TypeScript, JavaScript, PHP i Python, gdy projekt ma sekcję flows w stonekeep.config.json. Tu takiego kodu nie ma albo tej sekcji brakuje. To, co wpisano w rejestrze czynności, jest niżej; to deklaracja, a nie to, co robi kod.</p>'
        : '')
    : p.recipients.length === 0
      ? '<p>W dzisiejszym kodzie program nie znalazł drogi, którą pole z danymi osobowymi trafia do odbiorcy. Czyta TypeScript, JavaScript, PHP i Python; innych języków ani kodu bibliotek nie.</p>'
      : `${
          p.codeFiles === 0
            ? '<p class="uciete"><b>Kodu program nie czytał.</b> Projekt nie ma kodu w języku, który program czyta (TypeScript, JavaScript, PHP), albo nie ma sekcji flows w stonekeep.config.json. Odbiorcy poniżej są więc tylko wpisani w decyzjach: tak ktoś zapisał, a dokąd dane wychodzą w kodzie, nie wiadomo.</p>'
            : ''
        }<table class="lista"><caption>${p.codeFiles === 0 ? 'Odbiorcy wpisani w decyzjach' : 'Kto może dostać dane w dzisiejszym kodzie'}</caption><thead><tr><th scope="col">Odbiorca</th><th scope="col">Pól</th><th scope="col">Od kiedy, w policzonej historii</th><th scope="col">W rejestrze czynności</th></tr></thead><tbody>${p.recipients
          .map(
            (r) =>
              `<tr><th scope="row">${esc(r.name)}</th><td class="n">${r.fields}</td><td>${
                r.since === undefined
                  ? 'przed pierwszą policzoną zmianą'
                  : r.earlierUntil === undefined
                    ? nb(r.since)
                    : `ponownie od ${nb(r.since)}, wcześniej do ${nb(r.earlierUntil)}`
              }</td><td>${r.inRecord === undefined ? '<span class="nil">nie dotyczy albo brak rejestru</span>' : r.inRecord ? 'jest' : '<b>nie ma</b>'}</td></tr>`,
          )
          .join('')}</tbody></table><p class="zrodlo"><b>Skąd te liczby:</b> ${
          p.codeFiles === 0
            ? 'odbiorcy wpisani w decyzjach, w plikach projektu na dziś; plików kodu przeczytanych: 0.'
            : `drogi w kodzie i odbiorcy wpisani w decyzjach, w plikach projektu na dziś; plików kodu przeczytanych: ${p.codeFiles ?? 0} (TypeScript, JavaScript, PHP i Python, innych języków program nie czyta). Droga w kodzie nie dowodzi, że dane wysłano.`
        } „Ponownie” znaczy, że odbiorca dostawał dane, w jednej z wersji przestał dostawać jakiekolwiek, a potem znów je dostaje; taki odbiorca jest liczony jako nowy w okresie, na którego początku nic nie dostawał.</p>`;
  const panel: PanelData = {
    view: p.id,
    asOf,
    waiting: p.waiting,
    today: p.today,
    periods: p.periods,
    records: p.replayed,
    from: isMissing(p.history) ? undefined : p.history.from,
    points: p.points,
    standings: [{ standing: p.standing }],
    codeFiles: p.codeFiles,
    histories: [{ history: p.history }],
    recipients: p.recipients,
    declared: p.declared,
    requests: p.requests,
    dpia: p.dpia,
    audit: p.audit,
    survey: p.survey,
    left: { waiting: [], changes: [], data: [], recipients: [] },
  };
  return `${overview(panel)}
${sections(p.id, [
  [
    'Co wymaga reakcji teraz',
    'Stan plików projektu na dziś.',
    outsideNote(p.history) + waitingSection(p.waiting),
  ],
  [
    'Co program zatrzymał',
    'Zmiany w kodzie i w schemacie, ocenione według zasad klienta.',
    `<p class="stoi"><b>Dziś.</b> ${standingLine([{ standing: p.standing }])} Lista jest w części „Co wymaga reakcji teraz”. Poniżej: co program zatrzymał jako zmianę, w policzonej historii.</p>
${periodViews((period) => stoppedSection({ records: p.replayed.map((r) => ({ r })), period, program, cut: outsideNote(p.history) }))}
${months}
${replayNote(p, program)}
${collectedNote(p)}`,
  ],
  [
    'Co wiemy o danych',
    'Pola z danymi osobowymi, mapa i decyzje.',
    `${periodViews((period) => dataSection(p.today, period, ''))}${trend}`,
  ],
  [
    'Wnioski osób',
    'Terminy spraw i to, co zrobiły przebiegi usuwania.',
    requestsSection(p.requests),
  ],
  ['Odbiorcy', 'Dokąd dane mogą wychodzić z aplikacji.', recipients + declaredNote(p)],
  ['Ryzyko i audyt', 'Ocena skutków, audyt i ankieta.', riskSection(p)],
])}
${p.notes.length > 0 ? `<ul class="uwagi">${p.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`;
}

/** The six sections of a view, in the order of the reader's questions; a cell of the panel leads to each. */
function sections(view: string, parts: readonly (readonly [string, string, string])[]): string {
  return parts
    .map(([title, sub, body], i) => {
      const id = `${view}-s${i + 1}`;
      return `<section id="${id}" aria-labelledby="${id}-h"><div class="bok"><span class="nr" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><h2 id="${id}-h">${esc(title)}</h2><p>${esc(sub)}</p></div><div class="tresc">${body}</div></section>`;
    })
    .join('\n');
}

// --- 4. requests of persons ---------------------------------------------------------------------------

function requestsSection(r: ProjectStats['requests']): string {
  if (isMissing(r)) return missing(r);
  const c = r.cases;
  const runs = r.runs;
  const cases = isMissing(c)
    ? missing(c)
    : `<p class="lead">${
        c.open === 0
          ? `Żaden wniosek nie jest otwarty${r.casesUnread + r.leftOut > 0 ? `, nie licząc ${counted(r.casesUnread + r.leftOut, 'nieodczytanego pliku', 'nieodczytanych plików', 'nieodczytanych plików')}` : ''}.`
          : `${form(c.open, 'Otwarty jest', 'Otwarte są', 'Otwartych jest')} <b>${counted(c.open, 'wniosek', 'wnioski', 'wniosków')}</b>${c.overdue > 0 ? `, z tego <b>${c.overdue} po terminie</b>` : ''}.`
      }</p>
${counts(
  [
    count(c.total, 'casesInFiles'),
    count(r.casesRefused, 'casesRefused', { cls: 'ask' }),
    // every file of the folder that was left out: the first screen counts the same ones
    count(r.casesUnread + r.leftOut, 'filesUnread', { cls: 'stop' }),
    count(c.open, 'casesOpen'),
    count(c.overdue, 'casesOverdue', { cls: 'stop', keep: true }),
    count(c.closed, 'casesClosed'),
    count(c.closedLate, 'casesClosedLate'),
    ...(c.daysToClose === undefined
      ? []
      : [
          count(c.daysToClose.median, 'daysMedian', { keep: true }),
          count(c.daysToClose.longest, 'daysLongest', { keep: true }),
        ]),
  ],
  'Sprawy z wniosków osób',
)}
${
  c.due.length === 0
    ? ''
    : `<h3 class="pod">Terminy otwartych spraw</h3>${folded(
        c.due.map(
          (d) =>
            `<li><span class="kiedy">termin: ${nb(d.on)}</span> ${d.daysLeft < 0 ? `<b>${counted(-d.daysLeft, 'dzień', 'dni', 'dni')} po terminie</b>` : `zostało ${counted(d.daysLeft, 'dzień', 'dni', 'dni')}`}</li>`,
        ),
        'ul',
        'terminy',
      )}<p class="zrodlo">Numerów spraw tu nie ma: są w plikach spraw.</p>`
}`;
  const ran = isMissing(runs)
    ? missing(runs)
    : `${counts(
        [
          count(runs.real, 'runsReal'),
          count(runs.dry, 'runsDry'),
          count(runs.stoppedDry, 'stoppedDry'),
          count(runs.stoppedReal, 'stoppedReal'),
          count(runs.rows.deleted, 'rowsDeleted'),
          count(runs.rows.anonymised, 'rowsAnonymised'),
          count(runs.rows.detached, 'rowsDetached'),
          count(runs.rows.kept, 'rowsKept', {
            tail: ` ${inTablesPl(runs.keptTables)}; powód każdej tabeli jest w raporcie przebiegu`,
          }),
          count(runs.manualSteps, 'manualSteps', {
            tail: `, w ${counted(runs.manualRuns, 'przebiegu', 'przebiegach', 'przebiegach')}`,
            cls: 'ask',
          }),
          count(runs.closable, 'closable'),
        ],
        'Przebiegi usuwania',
      )}
<div class="trzy">${
        Object.keys(runs.stoppedWhy).length === 0
          ? ''
          : `<div><h4>Dlaczego program się zatrzymał</h4><ul class="podzial">${Object.entries(
              runs.stoppedWhy,
            )
              .sort(([, a], [, b]) => b - a)
              .map(([k, n]) => `<li><span class="n">${n}</span> ${esc(k)}</li>`)
              .join('')}</ul></div>`
      }<div><h4>Systemy, do których doszły przebiegi</h4><ul class="podzial">${Object.entries(
        runs.systems,
      )
        .sort(([, a], [, b]) => b - a)
        .map(([k, n]) => `<li><span class="n">${n}</span> ${esc(k)}</li>`)
        .join('')}</ul></div></div>
<p class="zrodlo"><b>Skąd te liczby:</b> raporty stonekeep delete w folderze projektu${
        runs.from !== undefined && runs.to !== undefined ? `, ${span(runs.from, runs.to)}` : ''
      }. Wiersze są policzone tak, jak podają je raporty prawdziwych przebiegów; próby (dry run) do nich nie wchodzą. Jeden wniosek może mieć kilka przebiegów, więc przebiegów nie należy czytać jako wniosków. Eksportów danych program tu nie liczy, bo ich pliki zawierają dane osób i nie są otwierane.</p>`;
  return `${cases}<h3 class="pod">Co zrobiły przebiegi usuwania</h3>${ran}${
    r.leftOut > 0
      ? `<p class="zrodlo">Pominięto ${r.leftOut} ${lab(r.leftOut, 'files')}, których program nie umie odczytać; każdy jest na liście „Co wymaga reakcji teraz”, z powodem.</p>`
      : ''
  }`;
}

// --- 5 and 6: the record, the assessment, the audit, the survey ------------------------------------------

function declaredNote(p: ProjectStats): string {
  const d = p.declared;
  if (isMissing(d)) return `<h3 class="pod">Odbiorcy w rejestrze czynności</h3>${missing(d)}`;
  const absent = isMissing(p.recipients)
    ? []
    : p.recipients.filter((r) => r.inRecord === false).map((r) => r.name);
  return `<h3 class="pod">Odbiorcy w rejestrze czynności</h3>
${counts(
  [
    count(d.named, 'recipientsNamed', {
      tail: `, w ${counted(d.activities, 'czynności', 'czynnościach', 'czynnościach')}`,
    }),
    count(d.transfers, 'transfers'),
    count(d.toFill, 'toFill', { cls: 'ask' }),
    count(absent.length, 'recipientsAbsent', { cls: 'ask' }),
  ],
  'Rejestr czynności',
)}
${absent.length > 0 ? `<p>W kodzie, a nie w rejestrze: ${absent.map(esc).join(', ')}. Dopisz ich do czynności w stonekeep.ropa.yaml albo sprawdź, czy to ten sam podmiot pod inną nazwą. ${cmd('stonekeep ropa')}</p>` : ''}
<p class="zrodlo"><b>Skąd te liczby:</b> stonekeep.ropa.yaml, tak jak jest dziś. Nazw z rejestru strona nie pokazuje, bo wpisuje je człowiek; porównanie z kodem idzie po nazwie, bez formy prawnej i wielkości liter.</p>`;
}

function riskSection(p: ProjectStats): string {
  const d = p.dpia;
  const a = p.audit;
  const q = p.survey;
  const dpiaPart = isMissing(d)
    ? missing(d)
    : `${counts(
        [
          row(`${d.assessed} z ${d.activities}`, 'czynności z rozpoczętą oceną skutków'),
          // without a described risk a zero of high risks says nothing, and with stale answers it may be old
          ...(d.risks.described === 0
            ? [row('\u2013', 'ocena nie opisuje jeszcze żadnego ryzyka, więc nie ma czego liczyć')]
            : [
                count(d.risks.described, 'risksDescribed'),
                count(d.risks.highBefore, 'risksHighBefore'),
                count(d.risks.highToday, 'risksHighToday', {
                  cls: 'stop',
                  ...(d.stale > 0 && {
                    keep: true,
                    tail: `; ${counted(d.stale, 'odpowiedź oceny jest nieaktualna', 'odpowiedzi oceny są nieaktualne', 'odpowiedzi oceny jest nieaktualnych')}, więc ta liczba może nie odpowiadać projektowi`,
                  }),
                }),
                count(d.risks.highAfter, 'risksHighAfter'),
                count(d.risks.notAssessed, 'risksNotAssessed'),
              ]),
          count(d.measuresOpen, 'measures'),
          count(d.measuresOverdue, 'measuresLate', { cls: 'stop', keep: true }),
          count(d.stale, 'stale', { cls: 'ask' }),
          count(d.toConfirm, 'toConfirm'),
          count(d.reviewPassed, 'reviewPassed'),
        ],
        'Ocena skutków dla ochrony danych',
      )}
${
  d.measures.length === 0
    ? ''
    : `<h4>Środki do wdrożenia</h4>${folded(
        d.measures.map(
          (m) =>
            `<li><span class="kiedy">termin: ${nb(m.due)}</span>${m.overdue ? ' <b>po terminie</b>' : ''} <span class="kto">odpowiada: ${esc(m.owner)}</span></li>`,
        ),
        'ul',
        'terminy',
      )}`
}
<p class="zrodlo"><b>Skąd te liczby:</b> stonekeep.dpia.yaml z rejestrem czynności i mapą danych, policzone tak jak w ${cmd('stonekeep dpia sprawdz')}. Skale mają cztery stopnie; strona nie nadaje ryzyku własnej nazwy poziomu.</p>`;
  const auditPart = isMissing(a)
    ? missing(a)
    : `${counts(
        [
          ...(a.answers === undefined
            ? []
            : [
                row(
                  `${a.answers.current} z ${a.answers.points}`,
                  'punktów audytu z aktualną odpowiedzią',
                ),
                count(a.answers.stale, 'auditStale', { cls: 'ask' }),
                count(a.answers.toConfirm, 'auditToConfirm'),
                count(a.answers.unanswered, 'auditUnanswered'),
              ]),
          count(a.findings.open, 'actionsOpen'),
          count(a.findings.overdue, 'actionsLate', { cls: 'stop', keep: true }),
          count(a.findings.done, 'actionsDone'),
          ...Object.entries(a.bySeverity)
            .filter(([, n]) => n > 0)
            .map(([k, n]) =>
              count(n, 'notDone', {
                tail: ` o wadze: ${esc({ duza: 'duża', srednia: 'średnia', mala: 'mała' }[k] ?? 'nieznana')}`,
              }),
            ),
        ],
        'Audyt',
      )}
<p class="zrodlo"><b>Skąd te liczby:</b> stonekeep.audyt.yaml${a.answers === undefined ? '; odpowiedzi nie udało się porównać z plikami projektu, więc policzono tylko działania' : ', porównany z plikami projektu na dziś'}. Szczegóły, punkty przejęte z innych odpowiedzi i dowody pokazuje ${cmd('stonekeep audyt sprawdz')}</p>`;
  const surveyPart = isMissing(q)
    ? missing(q)
    : `<p>Pytań w ankiecie: <b>${q.questions}</b>. Każde ma jeden z pięciu statusów, tych samych, które wypisuje stonekeep ankieta status; „wymaga przeglądu” to także odpowiedź, której dowód się zmienił albo wygasł.</p>${counts(
        [
          count(q.questions, 'questions'),
          count(q.withEvidence, 'withEvidence', { cls: 'ok' }),
          count(q.partial, 'partial', { cls: 'ask' }),
          count(q.withoutEvidence, 'withoutEvidence', { cls: 'stop' }),
          count(q.needsReview, 'needsReview'),
          count(q.unanswered, 'unanswered'),
        ],
        'Ankieta',
      )}
<p class="zrodlo"><b>Skąd te liczby:</b> stonekeep.ankieta.json, z dowodami sprawdzonymi w plikach projektu na dziś. ${cmd('stonekeep ankieta status')}</p>`;
  return `<h3 class="pod pierwszy">Ocena skutków (DPIA)</h3>${dpiaPart}<h3 class="pod">Audyt</h3>${auditPart}<h3 class="pod">Ankieta od klienta</h3>${surveyPart}`;
}

const sumTally = (a: Tally, b: Tally): Tally => ({
  checked: a.checked + b.checked,
  clean: a.clean + b.clean,
  asked: a.asked + b.asked,
  stopped: a.stopped + b.stopped,
  incomplete: a.incomplete + b.incomplete,
});
const mergeCounts = <K extends string>(
  a: Partial<Record<K, number>>,
  b: Partial<Record<K, number>>,
) => {
  const out = { ...a } as Record<string, number>;
  for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) + (n as number);
  return out as Record<K, number>;
};

/** Numbers add up, lists join, records go key by key: the sum of what several projects have. */
function addUp<T>(a: T, b: T): T {
  if (typeof a === 'number' && typeof b === 'number') return (a + b) as T;
  if (Array.isArray(a) && Array.isArray(b)) return [...(a as unknown[]), ...(b as unknown[])] as T;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
    for (const [k, v] of Object.entries(b as Record<string, unknown>))
      out[k] = k in out && out[k] !== undefined ? addUp(out[k], v) : v;
    return out as T;
  }
  return a;
}
const totalOf = <T extends object>(items: readonly (Missing | T)[], why: string): Missing | T => {
  const known = items.filter((i): i is T => !isMissing(i));
  return known.length === 0
    ? { missing: true, reason: together(items), why }
    : known.slice(1).reduce((sum, i) => addUp(sum, i), known[0] as T);
};

const SEE_PROJECT = ' Polecenie dla każdego projektu jest w jego widoku.';

/** All projects on one view: sums of what each project has, and the name of each project that has none. */
function allView(s: Statistics): string {
  const ps = s.projects;
  const without = (has: (p: ProjectStats) => boolean, what: string): string => {
    const names = ps.filter((p) => !has(p)).map((p) => p.name);
    return names.length === 0
      ? ''
      : `<p class="brak"><b>Brak danych</b> ${esc(what)} w: ${names.map(esc).join(', ')}. Te projekty nie wchodzą do sum; powód jest w widoku projektu.</p>`;
  };
  // 1
  const groups = new Map<string, { g: WaitingGroup; owners: string[] }>();
  for (const p of ps)
    if (!isMissing(p.waiting))
      for (const g of p.waiting) {
        const key = g.kind;
        const known = groups.get(key);
        if (known === undefined)
          groups.set(key, { g: { ...g, items: [...g.items] }, owners: g.items.map(() => p.name) });
        else {
          known.g.items.push(...g.items);
          if (g.kind === 'undecided') {
            const inRecord = (known.g.purposeInRecord ?? 0) + (g.purposeInRecord ?? 0);
            if (inRecord > 0) known.g.purposeInRecord = inRecord;
            const special = [...(known.g.special ?? []), ...(g.special ?? [])];
            if (special.length > 0) known.g.special = special;
            known.g.next = undecidedNext(inRecord, known.g.items.length, special.length);
          }
          // a command with a version of one project is no command for the other
          if (known.g.command !== g.command) {
            known.g.command = undefined;
            if (!known.g.next.endsWith(SEE_PROJECT)) known.g.next += SEE_PROJECT;
          }
          known.owners.push(...g.items.map(() => p.name));
        }
      }
  const owners = new Map([...groups.values()].map((x) => [x.g, x.owners]));
  const waiting =
    ps.map((p) => outsideNote(p.history, p.name)).join('') +
    waitingByProject(ps) +
    (ps.some((p) => !isMissing(p.waiting))
      ? waitingSection([...owners.keys()], (g, i) => owners.get(g)?.[i] ?? '')
      : '') +
    without((p) => !isMissing(p.waiting), 'o sprawach do załatwienia');

  // 2
  const summed: PeriodStats[] = (ps[0]?.periods ?? []).map((first, k) => {
    let total: PeriodStats['changes'] | undefined;
    for (const p of ps) {
      const c = p.periods[k]?.changes;
      if (c === undefined || isMissing(c)) continue;
      if (total === undefined || isMissing(total)) {
        total = { ...c, previous: c.previous };
        continue;
      }
      const previous =
        total.previous !== undefined && c.previous !== undefined
          ? { ...sumTally(total.previous, c.previous), from: c.previous.from, to: c.previous.to }
          : undefined;
      total = {
        ...sumTally(total, c),
        previous,
        stoppedThings: total.stoppedThings + c.stoppedThings,
        askedThings: total.askedThings + c.askedThings,
        fates: mergeCounts(total.fates, c.fates),
        byCategory: mergeCounts(total.byCategory, c.byCategory),
        byTarget: mergeCounts(total.byTarget, c.byTarget),
        byRule: mergeCounts(total.byRule, c.byRule),
      };
    }
    const from = ps.map((p) => p.periods[k]?.from ?? first.from).sort()[0];
    const before = ps.map((p) => (isMissing(p.today) ? null : p.periods[k]?.dataBefore));
    const dataBefore = before.every((b) => b !== undefined)
      ? before.reduce<PeriodStats['dataBefore']>(
          (sum, b) =>
            b === null
              ? sum
              : sum === undefined
                ? { ...b }
                : {
                    date: b.date < sum.date ? b.date : sum.date,
                    fields: sum.fields + b.fields,
                    decided: sum.decided + b.decided,
                    special: sum.special + b.special,
                  },
          undefined,
        )
      : undefined;
    return {
      ...first,
      from: from ?? first.from,
      changes: total ?? {
        missing: true,
        reason: together(ps.map((p) => p.history)),
        why: 'żaden projekt nie ma historii git',
      },
      dataBefore,
    };
  });
  const stopped = summed
    .map((period, k) => {
      const first = period;
      const perProject = `<table class="lista"><caption>Projekty w tym okresie</caption><thead><tr><th scope="col">Projekt</th><th scope="col">Sprawdzone</th><th scope="col">Zatrzymane</th><th scope="col">Z pytaniem</th><th scope="col">Bez uwag</th></tr></thead><tbody>${ps
        .map((p) => {
          const c = p.periods[k]?.changes;
          return c === undefined || isMissing(c)
            ? `<tr><th scope="row">${esc(p.name)}</th><td colspan="4" class="nil">brak danych</td></tr>`
            : `<tr><th scope="row">${esc(p.name)}</th><td class="n">${c.checked}</td><td class="n">${c.stopped}</td><td class="n">${c.asked}</td><td class="n">${c.clean}</td></tr>`;
        })
        .join('')}</tbody></table>`;
      return `<div class="ov" data-o="${first.key}">${stoppedSection({
        records: ps
          .flatMap((p) => p.replayed.map((r) => ({ r, project: p.name })))
          .sort((a, b) => (a.r.date < b.r.date ? -1 : 1)),
        period,
        program: s.program,
        cut: ps.map((p) => outsideNote(p.history, p.name)).join(''),
      })}${perProject}</div>`;
    })
    .join('');

  // 3
  const data = `<table class="lista"><caption>Pola z danymi osobowymi dziś, według projektu</caption><thead><tr><th scope="col">Projekt</th><th scope="col">Pola</th><th scope="col">Poza mapą</th><th scope="col">Art. 9</th><th scope="col">Z celem i osobą</th><th scope="col">Do sprawdzenia, czy to dane osobowe</th></tr></thead><tbody>${ps
    .map((p) =>
      isMissing(p.today)
        ? `<tr><th scope="row">${esc(p.name)}</th><td colspan="5" class="nil">brak danych</td></tr>`
        : `<tr><th scope="row">${esc(p.name)}</th><td class="n">${p.today.fields}</td><td class="n">${p.today.outsideMap}</td><td class="n">${p.today.special}</td><td class="n">${p.today.decided} z ${p.today.inMap}</td><td class="n">${p.today.questions + p.today.tablesNotAssessed}</td></tr>`,
    )
    .join('')}</tbody></table>`;
  const known = ps.flatMap((p) => (isMissing(p.today) ? [] : [p.today]));
  const fields = known.reduce((n, t) => n + t.fields, 0);
  const sumState = known.reduce<DataState | undefined>((sum, t) => {
    if (sum === undefined) return { ...t, byCategory: { ...t.byCategory } };
    const out = { ...sum } as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(t))
      if (typeof value === 'number') out[key] = ((out[key] as number | undefined) ?? 0) + value;
    out.byCategory = mergeCounts(sum.byCategory, t.byCategory);
    return out as unknown as DataState;
  }, undefined);
  const names = (lacks: (p: ProjectStats) => boolean): string[] =>
    ps.filter(lacks).map((p) => p.name);
  const everyone = ps.flatMap((p) =>
    isMissing(p.recipients)
      ? []
      : p.recipients.map((r) => ({ ...r, name: `${r.name} (${p.name})` })),
  );
  const recipients = `<table class="lista"><caption>Odbiorcy według projektu</caption><thead><tr><th scope="col">Projekt</th><th scope="col">Odbiorców</th><th scope="col">Kto</th></tr></thead><tbody>${ps
    .map((p) =>
      isMissing(p.recipients)
        ? `<tr><th scope="row">${esc(p.name)}</th><td colspan="2" class="nil">brak danych</td></tr>`
        : `<tr><th scope="row">${esc(p.name)}</th><td class="n">${p.recipients.length}</td><td>${p.recipients.map((r) => esc(r.name)).join(', ')}</td></tr>`,
    )
    .join(
      '',
    )}</tbody></table><p class="zrodlo"><b>Skąd te liczby:</b> drogi w kodzie i odbiorcy wpisani w decyzjach, w najnowszej wersji każdego projektu. Ten sam dostawca w dwóch projektach jest liczony dwa razy: to dwa przekazania. Droga w kodzie nie dowodzi, że dane wysłano.</p>`;
  const starts = ps.flatMap((p) => (isMissing(p.history) ? [] : [p.history.from])).sort();
  const withRequests = ps.flatMap((p) => (isMissing(p.requests) ? [] : [p.requests]));
  const sumCases = totalOf(
    withRequests.map((r) => r.cases),
    'żaden projekt nie ma plików spraw',
  );
  const allRequests: ProjectStats['requests'] =
    withRequests.length === 0
      ? {
          missing: true,
          reason: together(ps.map((p) => p.requests)),
          why: 'żaden projekt nie ma folderu z raportami wniosków',
        }
      : {
          files: withRequests.reduce((n, r) => n + r.files, 0),
          leftOut: withRequests.reduce((n, r) => n + r.leftOut, 0),
          casesUnread: withRequests.reduce((n, r) => n + r.casesUnread, 0),
          casesRefused: withRequests.reduce((n, r) => n + r.casesRefused, 0),
          unreadFiles: withRequests.flatMap((r) => r.unreadFiles),
          // a median of medians is no median: the days of closing stay in the view of each project
          cases: isMissing(sumCases)
            ? sumCases
            : {
                ...sumCases,
                daysToClose: undefined,
                due: [...sumCases.due].sort((x, y) => (x.on < y.on ? -1 : 1)),
              },
          runs: totalOf(
            withRequests.map((r) => r.runs),
            'żaden projekt nie ma raportów przebiegów',
          ),
        };
  const cellOf = (value: Missing | number | string): string =>
    typeof value === 'object'
      ? '<td class="nil">brak danych</td>'
      : `<td class="n">${esc(value)}</td>`;
  const tableOf = (
    caption: string,
    heads: readonly string[],
    cells: (p: ProjectStats) => (Missing | number | string)[],
  ): string =>
    `<table class="lista"><caption>${esc(caption)}</caption><thead><tr><th scope="col">Projekt</th>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${ps
      .map((p) => `<tr><th scope="row">${esc(p.name)}</th>${cells(p).map(cellOf).join('')}</tr>`)
      .join('')}</tbody></table>`;
  const gap: Missing = { missing: true, reason: 'not-given', why: '' };
  const requestsTable = `${tableOf(
    'Wnioski osób według projektu',
    [
      'Otwarte',
      'Po terminie',
      'Zamknięte',
      'Przebiegi usuwania',
      'Zatrzymane przed zmianą',
      'Kroki ręczne',
    ],
    (p) => {
      const r = p.requests;
      if (isMissing(r)) return [gap, gap, gap, gap, gap, gap];
      const c = r.cases;
      const u = r.runs;
      return [
        isMissing(c) ? gap : c.open,
        isMissing(c) ? gap : c.overdue,
        isMissing(c) ? gap : c.closed,
        isMissing(u) ? gap : u.real,
        isMissing(u) ? gap : u.stoppedDry + u.stoppedReal,
        isMissing(u) ? gap : u.manualSteps,
      ];
    },
  )}<p class="zrodlo"><b>Skąd te liczby:</b> pliki spraw i raporty stonekeep delete w folderze każdego projektu. Wiersze, terminy i powody zatrzymania są w widoku projektu.</p>`;
  const riskTable = `${tableOf(
    'Ryzyko i audyt według projektu',
    [
      'Ryzyka 3 lub 4 w obu skalach dziś',
      'Po środkach',
      'Środki po terminie',
      'Działania po audycie otwarte',
      'Po terminie',
      'Ankieta: z dowodem',
      'Ankieta: pytania bez oceny',
    ],
    (p) => [
      isMissing(p.dpia) ? gap : p.dpia.risks.highToday,
      isMissing(p.dpia) ? gap : p.dpia.risks.highAfter,
      isMissing(p.dpia) ? gap : p.dpia.measuresOverdue,
      isMissing(p.audit) ? gap : p.audit.findings.open + p.audit.findings.overdue,
      isMissing(p.audit) ? gap : p.audit.findings.overdue,
      isMissing(p.survey)
        ? gap
        : `${p.survey.withEvidence} z ${p.survey.questions - p.survey.unanswered} ocenionych`,
      isMissing(p.survey) ? gap : `${p.survey.unanswered} z ${p.survey.questions}`,
    ],
  )}<p class="zrodlo"><b>Skąd te liczby:</b> stonekeep.dpia.yaml, stonekeep.audyt.yaml i stonekeep.ankieta.json każdego projektu, na dziś. „Brak danych” znaczy, że projekt nie ma takiego pliku; polecenie, które go zakłada, jest w widoku projektu.</p>`;
  const panel: PanelData = {
    view: 'all',
    asOf: s.asOf,
    waiting: ps.some((p) => !isMissing(p.waiting))
      ? [...owners.keys()]
      : {
          missing: true,
          reason: together(ps.map((p) => p.waiting)),
          why: 'żaden projekt nie ma plików, z których da się to odczytać',
        },
    today: sumState ?? {
      missing: true,
      reason: together(ps.map((p) => p.today)),
      why: 'żaden projekt nie ma schematu, który program umie odczytać',
    },
    periods: summed,
    records: ps.flatMap((p) => p.replayed),
    from: starts[0],
    points: [],
    standings: ps.map((p) => ({ project: p.name, standing: p.standing })),
    // the sum says "written in decisions" only when no project had its code read
    codeFiles: ps.reduce((n, p) => n + (p.codeFiles ?? 0), 0),
    histories: ps.map((p) => ({ project: p.name, history: p.history })),
    recipients: ps.some((p) => !isMissing(p.recipients))
      ? everyone
      : {
          missing: true,
          reason: together(ps.map((p) => p.recipients)),
          why: 'w żadnym projekcie program nie przeczytał kodu z historii git',
        },
    declared: totalOf(
      ps.map((p) => p.declared),
      'żaden projekt nie ma rejestru czynności',
    ),
    requests: allRequests,
    dpia: totalOf(
      ps.map((p) => p.dpia),
      'żaden projekt nie ma pliku stonekeep.dpia.yaml',
    ),
    audit: totalOf(
      ps.map((p) => p.audit),
      'żaden projekt nie ma pliku stonekeep.audyt.yaml',
    ),
    survey: totalOf(
      ps.map((p) => p.survey),
      'żaden projekt nie ma pliku stonekeep.ankieta.json',
    ),
    left: {
      waiting: names((p) => isMissing(p.waiting)),
      changes: names((p) => isMissing(p.history)),
      data: names((p) => isMissing(p.today)),
      recipients: names((p) => isMissing(p.recipients)),
    },
  };
  return `${overview(panel)}
${sections('all', [
  ['Co wymaga reakcji teraz', 'Wszystkie projekty, stan plików na dziś.', waiting],
  [
    'Co program zatrzymał',
    'Zmiany w kodzie i w schemacie, ocenione według zasad każdego klienta.',
    `<p class="stoi"><b>Dziś.</b> ${standingLine(ps.map((p) => ({ project: p.name, standing: p.standing })))} Lista jest w części „Co wymaga reakcji teraz”. Poniżej: co program zatrzymał jako zmianę, w policzonej historii.</p>${stopped}<p class="zrodlo"><b>Skąd te liczby:</b> lokalna historia git każdego projektu. <b>Program przeszedł te historie dziś i ocenił każdą dawną zmianę tak, jak ocenia nowe</b> (wersja programu ${esc(s.program)}); to nie jest zapis z tamtych dni; zakres i ograniczenia każdej historii są w widoku projektu.</p>${without((p) => !isMissing(p.history), 'o historii zmian')}`,
  ],
  [
    'Co wiemy o danych',
    'Pola z danymi osobowymi, mapa i decyzje.',
    `<p class="lead">W ${counted(known.length, 'projekcie', 'projektach', 'projektach')} ${form(fields, 'jest', 'są', 'jest')} razem <b>${fieldsPl(fields)}</b> z danymi osobowymi.</p>${data}<p class="zrodlo"><b>Skąd te liczby:</b> pliki schematu, mapa danych i decyzje w folderze każdego projektu, tak jak są dziś na dysku. Trend i kategorie są w widoku projektu.</p>`,
  ],
  ['Wnioski osób', 'Terminy spraw i to, co zrobiły przebiegi usuwania.', requestsTable],
  ['Odbiorcy', 'Dokąd dane mogą wychodzić z aplikacji.', recipients],
  ['Ryzyko i audyt', 'Ocena skutków, audyt i ankieta.', riskTable],
])}`;
}

function waitingByProject(ps: readonly ProjectStats[]): string {
  const count = (p: ProjectStats, kinds: readonly WaitingGroup['kind'][]): string =>
    isMissing(p.waiting)
      ? '<td class="nil">brak danych</td>'
      : `<td class="n">${p.waiting.filter((g) => kinds.includes(g.kind)).reduce((n, g) => n + g.items.length, 0)}</td>`;
  return `<table class="lista"><caption>Sprawy na dziś, według projektu</caption><thead><tr><th scope="col">Projekt</th><th scope="col">W kodzie wbrew zakazowi albo regule</th><th scope="col">Pliki nieodczytane</th><th scope="col">Decyzje po terminie</th><th scope="col">Bez decyzji</th><th scope="col">Do sprawdzenia, czy to dane osobowe</th></tr></thead><tbody>${ps
    .map(
      (p) =>
        `<tr><th scope="row">${esc(p.name)}</th>${count(p, ['against-rules'])}${count(p, ['file-unread'])}${count(p, ['review-overdue', 'exception-ended'])}${count(p, ['undecided', 'unmapped'])}${count(p, ['question', 'unread-schema'])}</tr>`,
    )
    .join('')}</tbody></table>`;
}

const CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;print-color-adjust:exact;-webkit-print-color-adjust:exact}
body{margin:0;background:#f5f2ea;color:#111517;font:16px/1.5 "Segoe UI","Helvetica Neue",Arial,"Noto Sans","DejaVu Sans",sans-serif;overflow-wrap:break-word}
.f{position:absolute;width:1px;height:1px;opacity:0;margin:0;pointer-events:none}
.top,main,footer{max-width:1384px;margin:0 auto;padding:0 28px}
.top{padding-top:22px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:0 40px;align-items:end}
.marka,.filtry{grid-column:1/-1}
section,.uwagi{max-width:1120px}
.marka{font:600 12px/1 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.16em;text-transform:uppercase;margin:0 0 12px;display:flex;gap:10px;align-items:center}
.marka::before{content:"";width:10px;height:10px;background:#111517;display:inline-block}
h1{font:700 30px/1.08 Georgia,"Times New Roman","Noto Serif","DejaVu Serif",serif;letter-spacing:-.02em;margin:0 0 14px}
.meta{margin:0 0 14px;color:#4b4e46;max-width:70ch;font-size:14px}
.filtry{display:flex;flex-wrap:wrap;gap:8px 34px;padding:10px 0;border-top:1px solid #1115173d}
.grupa{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.grupa>span{font:600 12px/1 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:#4b4e46;margin-right:6px}
.grupa label{display:inline-block;padding:4px 11px;border:1px solid #111517;cursor:pointer;font-size:15px;line-height:1.3;background:transparent;user-select:none}
.grupa label:hover{background:#ece8df}
.pv,.ov{display:none}
section{display:grid;grid-template-columns:230px minmax(0,1fr);gap:0 44px;padding:34px 0 30px;border-bottom:1px solid #1115173d}
.bok{position:relative}
.nr{font:600 12px/1 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.12em;color:#4b4e46;display:block;margin:6px 0 10px}
h2{font:700 25px/1.12 Georgia,"Times New Roman","Noto Serif",serif;letter-spacing:-.01em;margin:0 0 8px}
.bok p{margin:0;color:#4b4e46;font-size:14.5px}
h3{font:700 18px/1.25 Georgia,"Times New Roman","Noto Serif",serif;margin:0 0 6px}
h3.pod{margin:30px 0 10px;padding-top:12px;border-top:1px solid #1115173d}
h3.pod.pierwszy{margin-top:0;border-top:0;padding-top:0}
.terminy{list-style:none;margin:0 0 8px;padding:0;max-width:640px}
.terminy li{padding:4px 0;border-bottom:1px solid #11151724;font-size:14.5px}
.terminy .kiedy{margin-left:0}
h4{font:600 12px/1.2 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.1em;text-transform:uppercase;color:#4b4e46;margin:0 0 6px}
p{margin:0 0 10px}
.lead{font:400 27px/1.22 Georgia,"Times New Roman","Noto Serif",serif;letter-spacing:-.01em;margin:0 0 18px;max-width:30ch}
.lead b{font-weight:700}
code,.cmd{font:14px/1.4 Consolas,"Liberation Mono",Menlo,monospace}
.cmd{display:inline-block;max-width:100%;overflow-x:auto;vertical-align:bottom;background:#111517;color:#f5f2ea;padding:2px 7px}
.cmd span{white-space:nowrap}
.cmdl{display:block;margin-top:6px}
.zera{font-size:14.5px;line-height:1.5;color:#4b4e46;max-width:640px;margin:2px 0 10px}
.zera b{color:#111517;font-weight:600}
details.wiecej{margin:0 0 12px;max-width:80ch}
details.wiecej summary{font:600 14px/1.3 "Segoe UI",Arial,sans-serif;border-top:0}
section{scroll-margin-top:8px}
.zrodlo{font-size:13.5px;line-height:1.5;color:#4b4e46;max-width:78ch;margin-top:10px}
.zrodlo b{color:#111517;font-weight:600}
.brak{border:1px dashed #111517;padding:12px 14px;max-width:78ch;background:repeating-linear-gradient(135deg,transparent 0 7px,#1115170f 7px 8px)}
.uciete{border-left:4px double #9c2b1a;padding:6px 0 6px 14px;margin:0 0 16px;max-width:78ch}
.spokoj{font-size:17px;display:flex;gap:10px;align-items:baseline;max-width:60ch}
.sh{display:inline-block;flex:none;margin-right:6px;vertical-align:-1px}
.sh.ok{width:12px;height:12px;background:#c8f560;border:1.5px solid #111517;border-radius:50%}
.sh.tri{width:12px;height:11px;background:#9c2b1a;clip-path:polygon(50% 0,100% 100%,0 100%)}
.sh.circ{width:11px;height:11px;border:1.5px solid #111517;border-radius:50%}
.sh.sq{width:10px;height:10px;border:1.5px solid #111517;background:linear-gradient(#111517,#111517) center/45% 45% no-repeat}
.sh.dash{width:12px;height:0;border-top:1.5px dashed #111517;vertical-align:4px}
table{border-collapse:collapse}
caption{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.ksiega{width:100%;max-width:640px;margin:0 0 6px}
.ksiega td,.ksiega th{padding:7px 0;border-bottom:1px solid #1115173d;vertical-align:baseline;text-align:left;font-weight:400}
.ksiega tr:first-child td,.ksiega tr:first-child th{border-top:2px solid #111517}
.ksiega .n{font:700 25px/1 Georgia,"Times New Roman","Noto Serif",serif;width:1%;white-space:nowrap;padding-right:18px;font-variant-numeric:tabular-nums}
.ksiega .more{text-align:right;color:#4b4e46;font-size:13.5px;white-space:nowrap;padding-left:12px}
.ksiega tr.stop th::before,.ksiega tr.ask th::before,.ksiega tr.ok th::before{content:"";display:inline-block;width:11px;height:11px;margin-right:8px;vertical-align:-1px}
.ksiega tr.stop th::before{background:#9c2b1a}
.ksiega tr.ask th::before{background:repeating-linear-gradient(135deg,#2a6fb3 0 2px,#f5f2ea 2px 4px);outline:1px solid #2a6fb3;outline-offset:-1px}
.ksiega tr.ok th::before{background:radial-gradient(#f5f2ea 1.2px,#6a8f1f 1.4px) 0 0/4px 4px}
.sprawa{border-left:2px solid #111517;padding:2px 0 2px 16px;margin:0 0 22px;max-width:80ch}
.sprawa.teraz{border-left-width:6px}
.sprawa.against-rules,.sprawa.file-unread{border-left-color:#9c2b1a}
.stoi{margin:0 0 14px;max-width:80ch}
.art9{margin:0 0 10px;padding:6px 10px;border:1px solid currentColor;max-width:80ch}
.sprawa h3{margin-bottom:6px}
.razem{margin:0 0 8px;font-size:14.5px}
.razem{margin:0 0 8px;font-size:14.5px}
.sprawa .ile{display:inline-block;min-width:1.5em;font-size:24px;line-height:1}
.sprawa ul{list-style:none;margin:0 0 8px;padding:0}
.sprawa li{padding:3px 0;border-bottom:1px solid #11151724}
.co{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:14px}
.rzecz .co{font-family:inherit;font-size:16px;margin:0 0 3px}
.kiedy,.kto{color:#4b4e46;font-size:13.5px;white-space:nowrap;margin-left:6px}
.kto{white-space:normal}
.proj{font:600 11.5px/1 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;border:1px solid #111517;padding:2px 5px;margin-right:4px;white-space:nowrap}
.krok{font-size:14.5px;margin:0}
.reszta{color:#4b4e46;font-style:italic}
.trzy{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:16px 26px;margin:0 0 18px}
.podzial{list-style:none;margin:0;padding:0;font-size:14.5px}
.podzial li{padding:3px 0;border-bottom:1px solid #11151724;display:flex;gap:8px;align-items:baseline}
.podzial .n{font:700 16px/1 Georgia,serif;min-width:1.4em}
.rzeczy{list-style:none;margin:0;padding:0;max-width:80ch}
.rzecz{padding:12px 0 10px 16px;border-left:2px solid #111517;margin:0 0 12px}
.rzecz.open{border-left:6px solid #9c2b1a}
.rzecz.accepted{border-left:4px double #111517}
.rzecz p{margin:0}
.gdzie{font-size:13.5px;color:#4b4e46;margin-bottom:4px !important;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}
.wersja{font-family:Consolas,"Liberation Mono",Menlo,monospace;font-size:12.5px}
.czemu{font-size:14.5px;color:#2b2f2c}
.los{display:inline-flex;align-items:center;border:1px solid #111517;padding:1px 8px 1px 6px;font-size:13px;line-height:1.35;color:#111517;white-space:nowrap}
.los.open{background:#111517;color:#f5f2ea;border-color:#111517}
.los.open .sh.tri{background:#f5f2ea}
.los.accepted{border-style:double;border-width:3px}
.los.untracked{border-style:dashed}
details.pytania{margin:22px 0 0;max-width:80ch}
summary{cursor:pointer;font:700 17px/1.3 Georgia,serif;padding:8px 0;border-top:1px solid #1115173d;border-bottom:1px solid #1115173d}
details[open] summary{margin-bottom:10px}
.kat{width:100%;max-width:640px}
.kat th{font-weight:400;text-align:left;padding:5px 12px 5px 0;width:46%;border-bottom:1px solid #11151724;font-size:14.5px}
.kat td{padding:5px 0;border-bottom:1px solid #11151724}
.kat .n{text-align:right;font:700 16px/1 Georgia,serif;width:2.2em}
.pasek span{display:block;height:10px;background:#111517;min-width:2px}
.lista{width:100%;max-width:760px;margin:6px 0 8px;font-size:14.5px}
.lista th,.lista td{text-align:left;padding:6px 14px 6px 0;border-bottom:1px solid #11151724;font-weight:400;vertical-align:top}
.lista thead th{font:600 11.5px/1.25 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.08em;text-transform:uppercase;color:#4b4e46;border-bottom:1px solid #111517;vertical-align:bottom}
.lista td.n{font:700 16px/1.2 Georgia,serif}
.nil{color:#4b4e46;font-style:italic}
.zapisane{margin-top:8px}
.uwagi{font-size:14px;color:#4b4e46}
footer{padding-top:22px;padding-bottom:60px;font-size:13.5px;color:#4b4e46}
footer p{max-width:86ch}
.tylko-m{display:none}
a{color:inherit}
:focus-visible{outline:3px solid #2a6fb3;outline-offset:2px}
@media (max-width:820px){
.top,main,footer{padding-left:14px;padding-right:14px}
.top{display:block;padding-top:16px}
h1{font-size:25px;margin-bottom:8px}.meta{font-size:13px;margin-bottom:10px}.meta2{display:none}.tylko-m{display:block !important}
.grupa label{font-size:14px;padding:3px 9px}
section{display:block;padding:26px 0 22px}
.bok{margin-bottom:14px}
.lead{font-size:22px}
.ksiega .n{font-size:21px}
.ksiega .more{white-space:normal;font-size:12.5px}
.lista{font-size:13.5px;display:block;overflow-x:auto}.lista th,.lista td{padding-right:8px}
.kat th{width:52%}
}
@media print{
@page{size:A4;margin:14mm 13mm}
body{background:#fff;font-size:10pt}
.top,main,footer{max-width:none;padding:0}
.top{padding-top:0}
h1{font-size:22pt}.lead{font-size:14pt}h2{font-size:14pt}
section{grid-template-columns:42mm minmax(0,1fr);gap:0 8mm;padding:6mm 0 5mm}
.grupa label{display:none;border:0;padding:0}
.sprawa,.rzecz,.ksiega tr,.wykres{break-inside:avoid}
h2,h3{break-after:avoid}
details.pytania>*{display:block}
.cmd{background:#fff;color:#111517;border:1px solid #111517}
}
${CHART_CSS}${PANEL_CSS}`;

/** The rules of the two filters: a checked radio button shows its view and marks its label. */
function filterCss(projects: readonly string[], periods: readonly string[]): string {
  const rules: string[] = [];
  for (const p of projects) {
    rules.push(`#f-${p}:checked~main .pv[data-p="${p}"]{display:block}`);
    rules.push(`#f-${p}:checked~.top label[for="f-${p}"]`);
  }
  for (const o of periods) {
    rules.push(`#f-o${o}:checked~main .ov[data-o="${o}"]{display:block}`);
    rules.push(`#f-o${o}:checked~.top label[for="f-o${o}"]`);
  }
  const marks = rules.filter((r) => !r.endsWith('}'));
  const focus = [...projects.map((p) => `f-${p}`), ...periods.map((o) => `f-o${o}`)]
    .map((i) => `#${i}:focus-visible~.top label[for="${i}"]`)
    .join(',');
  return `${rules.filter((r) => r.endsWith('}')).join('')}${marks.join(',')}{background:#111517;color:#f5f2ea}${focus}{outline:3px solid #2a6fb3;outline-offset:2px}@media print{${marks.join(',')}{display:inline-block;background:none;color:#111517;font-weight:600}}`;
}

export function renderStatisticsHtml(s: Statistics): string {
  const many = s.projects.length > 1;
  // without any history every period says the same: a filter of periods would choose between equal pages
  const timed = s.projects.some((p) => !isMissing(p.history));
  const views = [
    ...(many ? [{ id: 'all', name: 'Wszystkie', body: allView(s) }] : []),
    ...s.projects.map((p) => ({ id: p.id, name: p.name, body: projectView(p, s.program, s.asOf) })),
  ];
  const periods = s.projects[0]?.periods ?? [];
  const startAt = periods.some((p) => p.key === '90') ? '90' : periods[0]?.key;
  const radio = (name: string, id: string, label: string, checked: boolean): string =>
    `<input class="f" type="radio" name="${name}" id="f-${id}" aria-label="${esc(label)}"${checked ? ' checked' : ''}>`;
  const title = many
    ? 'Statystyki pracy: wszystkie projekty'
    : `Statystyki pracy: ${views[0]?.name ?? ''}`;
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="${GENERATOR}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>${CSS}${filterCss(
    views.map((v) => v.id),
    periods.map((p) => p.key),
  )}</style>
</head>
<body>
${CHART_DEFS}
${views.map((v, i) => radio('projekt', v.id, `Projekt: ${v.name}`, i === 0)).join('')}
${periods.map((p) => radio('okres', `o${p.key}`, `Okres: ${p.label}`, p.key === startAt)).join('')}
<header class="top">
<p class="marka">Stonekeep · statystyki pracy</p>
<h1>Co program zatrzymał i co czeka na ludzi</h1>
<p class="meta">Stan na ${nb(s.asOf)}.<span class="meta2"> Liczby pochodzą z plików ${many ? 'projektów' : 'projektu'} i z lokalnej historii git z ostatnich ${counted(s.windowMonths, 'miesiąca', 'miesięcy', 'miesięcy')}. Program niczego nie zbierał w trakcie pracy i niczego nie wysłał.</span></p>
${
  many || timed
    ? `<div class="filtry">${
        many
          ? `<div class="grupa"><span>Projekt</span>${views.map((v) => `<label for="f-${v.id}">${esc(v.name)}</label>`).join('')}</div>`
          : ''
      }${
        timed
          ? `<div class="grupa"><span>Okres</span>${periods.map((p) => `<label for="f-o${p.key}">${esc(p.label)}</label>`).join('')}</div>`
          : ''
      }</div>`
    : ''
}
</header>
<main>
${views.map((v) => `<article class="pv" data-p="${v.id}"${many ? ` aria-label="${esc(v.name)}"` : ''}>${v.body}</article>`).join('\n')}
</main>
<footer>
<p class="tylko-m">Liczby pochodzą z plików ${many ? 'projektów' : 'projektu'} i z lokalnej historii git z ostatnich ${counted(s.windowMonths, 'miesiąca', 'miesięcy', 'miesięcy')}. Program niczego nie zbierał w trakcie pracy i niczego nie wysłał.</p>
<p>Strona powstała z polecenia stonekeep statystyki, wersja ${esc(s.program)}. Pokazuje, co program odczytał z plików, i niczego nie ocenia: nie mówi, czy przetwarzanie jest zgodne z prawem, i nie zastępuje przeglądu przez człowieka. Nowe pole w schemacie nie dowodzi, że dane są zbierane, a droga w kodzie nie dowodzi, że dane wysłano.</p>
<p>Na stronie są nazwy tabel i pól, nazwy odbiorców z ustawień i role osób odpowiedzialnych. Nie ma na niej celów, uzasadnień, opisów zmian, nazw plików projektu ani żadnych wartości z bazy. Przeczytaj ją, zanim ją komuś wyślesz.</p>
</footer>
</body>
</html>
`;
}
