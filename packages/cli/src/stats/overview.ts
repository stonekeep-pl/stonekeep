/**
 * The first screen of the page: one panel that answers at a glance, each cell a way to its section below.
 * It shows no number of its own. Every figure here stands again in its section with what it counts and
 * where it comes from; a source the program has not read is said to be missing and is never a zero.
 */
import {
  isMissing,
  mattersOf,
  type ChangeRecord,
  type DataState,
  type HistoryFacts,
  type Missing,
  type PeriodStats,
  type Point,
  type Standing,
  type StandingItem,
  type WaitingGroup,
} from './model.js';

import { miniBars, sparkLine } from './chart.js';
import { cmd, esc, nb, span } from './html.js';
import { dayPl, form, inTablesPl, lab, ofCheckedPl } from './words.js';
import type {
  AuditStats,
  DeclaredRecipients,
  DpiaStats,
  RequestStats,
  SurveyStats,
} from './sources.js';

export interface PanelData {
  /** The view the panel stands in: its sections are `<view>-s1` and so on. */
  view: string;
  asOf: string;
  waiting: Missing | WaitingGroup[];
  today: Missing | DataState;
  periods: readonly PeriodStats[];
  records: readonly ChangeRecord[];
  /** The first day of the history that was judged again. */
  from?: string | undefined;
  points: readonly Point[];
  /** The code of today by the rules of today, for each project in the view. */
  standings: readonly { project?: string | undefined; standing: Missing | Standing }[];
  /** Files of code read in the code of today, summed; 0: the recipients are those written in decisions. */
  codeFiles?: number | undefined;
  /** The history of each project in the view, with its name where the view holds several. */
  histories: readonly { project?: string | undefined; history: Missing | HistoryFacts }[];
  recipients:
    Missing | readonly { name: string; fields: number; newIn: readonly PeriodStats['key'][] }[];
  /** What the record of processing names: said beside the recipients, and alone where no code was read. */
  declared: Missing | DeclaredRecipients;
  requests: Missing | RequestStats;
  dpia: Missing | DpiaStats;
  audit: Missing | AuditStats;
  survey: Missing | SurveyStats;
  /** Projects that have no data of a kind and so are in no sum of it. Empty for one project. */
  left: { waiting: string[]; changes: string[]; data: string[]; recipients: string[] };
}

const SHORT_KIND: Readonly<Record<WaitingGroup['kind'], [string, string, string]>> = {
  'against-rules': [
    'miejsce w kodzie wbrew zakazowi albo regule',
    'miejsca w kodzie wbrew zakazowi albo regule',
    'miejsc w kodzie wbrew zakazowi albo regule',
  ],
  'review-overdue': [
    'decyzja po terminie przeglądu',
    'decyzje po terminie przeglądu',
    'decyzji po terminie przeglądu',
  ],
  'exception-ended': ['wyjątek po terminie', 'wyjątki po terminie', 'wyjątków po terminie'],
  'exception-leftover': [
    'wyjątek po terminie do usunięcia z zasad',
    'wyjątki po terminie do usunięcia z zasad',
    'wyjątków po terminie do usunięcia z zasad',
  ],
  unmapped: ['pole poza mapą danych', 'pola poza mapą danych', 'pól poza mapą danych'],
  undecided: ['pole bez celu albo osoby', 'pola bez celu albo osoby', 'pól bez celu albo osoby'],
  question: [
    'kolumna do sprawdzenia, czy to dane osobowe',
    'kolumny do sprawdzenia, czy to dane osobowe',
    'kolumn do sprawdzenia, czy to dane osobowe',
  ],
  'unread-schema': [
    'plik schematu nieodczytany',
    'pliki schematu nieodczytane',
    'plików schematu nieodczytanych',
  ],
  'review-soon': [
    'przegląd decyzji wkrótce',
    'przeglądy decyzji wkrótce',
    'przeglądów decyzji wkrótce',
  ],
  'exception-soon': [
    'wyjątek kończy się wkrótce',
    'wyjątki kończą się wkrótce',
    'wyjątków kończy się wkrótce',
  ],
  'request-overdue': [
    'wniosek osoby po terminie',
    'wnioski osób po terminie',
    'wniosków osób po terminie',
  ],
  'request-soon': [
    'wniosek z terminem w 7 dni',
    'wnioski z terminem w 7 dni',
    'wniosków z terminem w 7 dni',
  ],
  'finding-overdue': [
    'działanie po audycie po terminie',
    'działania po audycie po terminie',
    'działań po audycie po terminie',
  ],
  'measure-overdue': [
    'środek z oceny skutków po terminie',
    'środki z oceny skutków po terminie',
    'środków z oceny skutków po terminie',
  ],
  'dpia-stale': [
    'odpowiedź w ocenie skutków nieaktualna',
    'odpowiedzi w ocenie skutków nieaktualne',
    'odpowiedzi w ocenie skutków nieaktualnych',
  ],
  'audit-stale': [
    'odpowiedź w audycie do przejrzenia',
    'odpowiedzi w audycie do przejrzenia',
    'odpowiedzi w audycie do przejrzenia',
  ],
  'history-cut': ['historia zmian ucięta', 'historie zmian ucięte', 'historii zmian uciętych'],
  'file-unread': ['plik nieodczytany', 'pliki nieodczytane', 'plików nieodczytanych'],
};

/** The part of a count that needs less work than the rest: `, w tym 13 z celem w rejestrze czynności`. */
export const asideOf = (g: WaitingGroup | undefined, withSpecial = true): string =>
  (g?.purposeInRecord === undefined
    ? ''
    : `, w tym ${g.purposeInRecord} z celem w rejestrze czynności`) +
  // Art. 9 never inside the fields that have their purpose in the record
  (g?.special === undefined || !withSpecial
    ? ''
    : `; dane wrażliwe (art. 9), których rejestr czynności jeszcze nie opisuje: ${g.special.length}`);

/** `W dzisiejszym kodzie wbrew zasadom: 3 (ze zmian w policzonej historii: 1, …)`, or why nobody knows. */
export function standingLine(
  standings: readonly { project?: string | undefined; standing: Missing | Standing }[],
  /** A cell has less room: shorter words, and nothing that goes without saying. A caveat is always said. */
  where: 'section' | 'cell' | 'cell-cut' = 'section',
): string {
  const lead =
    where === 'section'
      ? 'W dzisiejszym kodzie, bez zapisanej decyzji'
      : 'Dziś w kodzie bez decyzji';
  const known = standings.flatMap(({ standing }) => (isMissing(standing) ? [] : [standing]));
  const unknown = standings.filter(({ standing }) => isMissing(standing));
  const why = unknown
    .map(({ project, standing }) =>
      esc(`${project === undefined ? '' : `${project}: `}${(standing as Missing).why}`),
    )
    .join('; ');
  if (known.length === 0) return `${lead}: <b>brak danych</b>, bo ${why}.`;
  const items = known.flatMap((s) => s.items);
  const of = (...ages: StandingItem['age'][]): number =>
    items.filter((i) => ages.includes(i.age)).length;
  const parts = (
    [
      ['ze zmian w policzonej historii', of('change')],
      ['od początku historii', of('start')],
      ['starsze niż policzony okres', of('older')],
      ['sprzed policzonych zmian, dzień nieznany', of('cut')],
      ['w plikach, jeszcze w żadnej wersji', of('uncommitted')],
    ] as const
  ).filter(([, n]) => n > 0);
  const mark = items.length > 0 ? '<span class="wz stop" aria-hidden="true"></span>' : '';
  // whose rule: a ban that the project wrote down, or the rule for grave data that the program brings
  const bans = items.filter((i) => i.why === 'ban').length;
  const grave = items.length - bans;
  const over = items.filter((i) => i.exception !== undefined).length;
  const whose =
    items.length === 0
      ? ''
      : where === 'section'
        ? ` Wbrew zakazowi z zasad projektu: ${bans}. Wbrew wbudowanej regule programu dla danych o dużej wadze: ${grave}.${
            over === 0
              ? ''
              : ` W tym po wyjątku, który się skończył albo niczego już nie obejmuje: ${over}.`
          }`
        : grave === 0
          ? ' (zakaz projektu)'
          : bans === 0
            ? ' (reguła programu)'
            : ` (zakaz projektu: ${bans}, reguła programu: ${grave})`;
  const missing = unknown.length === 0 ? '' : ` Brak danych: ${why}.`;
  if (where !== 'section') {
    // one line: the days are in the list and in the section; the first cell says in full where no code was read
    const outside = items.length - of('change');
    return `${mark}${lead}: <b>${items.length}</b>${whose}${
      outside === 0 ? '' : `, w tym spoza policzonych zmian: ${outside}`
    }.${
      known.some((s) => !s.complete)
        ? ' Lista może być niepełna.'
        : where === 'cell-cut'
          ? ' To cały dzisiejszy kod, nie tylko policzone zmiany.'
          : ''
    }${
      // a cell has one line: which project has no number; the first cell and the section say why
      unknown.length > 0 && unknown.every(({ project }) => project !== undefined)
        ? ` Brak danych: ${unknown.map(({ project }) => esc(project ?? '')).join(', ')}.`
        : missing
    }`;
  }
  return `${mark}${lead}: <b>${items.length}</b>${
    parts.length === 0 ? '' : ` (${parts.map(([w, n]) => `${w}: ${n}`).join('; ')})`
  }.${whose}${
    known.some((s) => !s.complete)
      ? ' Części kodu, schematu albo zasad program nie odczytał, więc lista może być niepełna.'
      : ' To cały dzisiejszy kod, nie tylko policzone zmiany.'
  }${missing}`;
}

/**
 * What of the counted months the judged history does not hold, as a sentence, with the command that
 * completes it. Nothing when every change was judged: only then is a zero of stopped changes a zero.
 */
export function unseenOf(
  h: Missing | HistoryFacts,
): { html: string; command?: string | undefined } | undefined {
  if (isMissing(h)) return undefined;
  const from = nb(h.from);
  if (h.cut === 'time')
    return {
      html: `Zabrakło czasu: oceniono ${h.replayed} z ${h.changesInWindow} zmian, tylko od ${from}.`,
      command: 'stonekeep statystyki --limit-czasu 1800',
    };
  if (h.cut === 'count')
    return {
      html:
        h.replayed < h.changesInWindow
          ? `Oceniono ${h.replayed} najnowszych z ${h.changesInWindow} zmian, tylko od ${from}: tyle pozwala --zmiany.`
          : `Oceniono ${h.replayed} najnowszych zmian, tylko od ${from}; w policzonych miesiącach jest ich więcej.`,
    };
  if (h.shallowCut)
    return {
      html: `Historia jest ucięta: to płytka kopia repozytorium i są w niej tylko zmiany od ${from}.`,
      command: 'git fetch --unshallow',
    };
  if (h.failed > 0)
    return {
      html: `Bez ${h.failed} ${form(h.failed, 'wersji, której', 'wersji, których', 'wersji, których')} nie udało się odczytać.`,
    };
  return undefined;
}
/** The same for a panel: one line for each history that is not whole. */
const cutNotes = (d: PanelData): string =>
  d.histories
    .flatMap(({ project, history }) => {
      const u = unseenOf(history);
      return u === undefined
        ? []
        : [
            `<p class="kuciete"><b>Niepełne${project === undefined ? '' : `, ${esc(project)}`}.</b> ${u.html}${
              u.command === undefined ? '' : ` <span class="kcmd">${cmd(u.command)}</span>`
            }</p>`,
          ];
    })
    .join('');

const BEFORE: Readonly<Record<string, string>> = {
  '30': 'w poprzednich 30 dniach',
  '90': 'w poprzednich 90 dniach',
};

/** `o 2 więcej niż w poprzednich 90 dniach`, with its sign in front. Words and a sign, no colour: more is not worse. */
export function compared(now: number, before: number, than: string): string {
  const d = now - before;
  const sign = d === 0 ? '=' : d > 0 ? `+${d}` : `\u2212${-d}`;
  const words =
    d === 0 ? `tyle samo co ${than}` : `o ${Math.abs(d)} ${d > 0 ? 'więcej' : 'mniej'} niż ${than}`;
  return `<span class="znak" aria-hidden="true">${sign}</span> ${esc(words)}`;
}

function cell(cls: string, href: string, title: string, body: string): string {
  return `<div class="k ${cls}"><h3 class="kt"><a href="#${href}">${esc(title)}</a></h3>${body}</div>`;
}
const none = (m: Missing): string =>
  `<p class="kbrak"><b>brak danych</b></p><p class="kpod">${esc(m.why)}</p>${
    m.command === undefined ? '' : `<p class="kcmd">${cmd(m.command)}</p>`
  }`;
const leftOut = (names: readonly string[]): string =>
  names.length === 0
    ? ''
    : `<p class="kbez">Bez ${names.length === 1 ? 'projektu' : 'projektów'}: ${names.map(esc).join(', ')} (brak danych).</p>`;
const perPeriod = (periods: readonly PeriodStats[], make: (p: PeriodStats) => string): string =>
  periods.map((p) => `<div class="ov" data-o="${p.key}">${make(p)}</div>`).join('');

/** Whose rule the code of today stands against: a ban of the project, or the rule the program brings. */
function againstWords(g: WaitingGroup): string {
  const n = g.items.length;
  const bans = g.items.filter((i) => i.cause === 'ban').length;
  const grave = g.items.filter((i) => i.cause === 'grave').length;
  const place = form(n, 'miejsce w kodzie', 'miejsca w kodzie', 'miejsc w kodzie');
  if (bans === n) return `${place} ${form(n, 'łamie', 'łamią', 'łamie')} zakaz z zasad projektu`;
  if (grave === n)
    return `${place} ${form(n, 'wysyła', 'wysyłają', 'wysyła')} dane o dużej wadze na zewnątrz bez decyzji (wbudowana reguła programu)`;
  if (bans + grave === n)
    return `${place} bez decyzji: wbrew zakazowi z zasad projektu ${bans}, wbrew wbudowanej regule programu ${grave}`;
  return `${place} wbrew zakazowi albo regule, bez decyzji`;
}

function nowCell(d: PanelData): string {
  const href = `${d.view}-s1`;
  if (isMissing(d.waiting)) return cell('k-teraz', href, 'Do zrobienia teraz', none(d.waiting));
  const now = d.waiting.filter((g) => g.level === 'now');
  const later = d.waiting.filter((g) => g.level === 'soon');
  const soon = later.reduce((n, g) => n + g.items.length, 0);
  const nearest = later
    .flatMap((g) => g.items.map((i) => ({ i, g })))
    .sort((a, b) => ((a.i.due ?? '9') < (b.i.due ?? '9') ? -1 : 1))[0];
  const things = now.reduce((n, g) => n + g.items.length, 0);
  // what one person settles in one go is one matter: twelve answers that one change made stale are one
  const count = now.reduce((n, g) => n + mattersOf(g).length, 0);
  const first = now.slice(0, 4);
  const more = now.length - first.length;
  // What the count cannot hold. The code of today is judged whole, whatever the history holds; only where
  // it could not be judged at all is there something the count does not know.
  const outside = d.standings
    .flatMap(({ project, standing }) => {
      const who = project === undefined ? '' : `${esc(project)}: `;
      if (isMissing(standing))
        return [
          `${who}bez miejsc w kodzie, które łamią zakaz albo regułę: brak danych, bo ${esc(standing.why)}.`,
        ];
      return standing.complete
        ? []
        : [
            `${who}części kodu, schematu albo zasad program nie odczytał, więc miejsc w kodzie wbrew zakazowi albo regule może być więcej.`,
          ];
    })
    .map((text) => `<p class="kuwaga">${text.charAt(0).toUpperCase()}${text.slice(1)}</p>`)
    .join('');
  const body =
    count === 0
      ? outside === ''
        ? `<p class="wielka"><span class="sh ok" aria-hidden="true"></span>0</p><p class="kpod">Nic nie jest po terminie i nic nie czeka dziś na decyzję.</p>`
        : // not a zero: nobody has looked at part of the project
          `<p class="kbrak"><b>nie wiadomo</b></p><p class="kpod">W plikach, które program odczytał, nic nie czeka. Nie odczytał jednak wszystkiego:</p>${outside}`
      : `<div class="kn"><p class="wielka">${count}</p><p class="kpod">${lab(count, 'waiting')} na człowieka${
          things === count ? '' : ` (pozycji na liście: ${things})`
        }, stan plików na ${nb(d.asOf)}</p></div>${outside}
<ol class="pilne">${first
          .map((g, n) => {
            const one = g.items[0];
            const matters = mattersOf(g);
            const cls = n === 3 ? ' class="czwarta"' : '';
            // several things that one person settles in one go: the matter, with its size beside it
            if (matters.length < g.items.length)
              return `<li${cls}><b>${matters.length}</b><span>${
                matters.length === 1
                  ? esc(matters[0]?.text ?? '')
                  : `${esc(form(matters.length, 'sprawa', 'sprawy', 'spraw'))}: ${g.items.length} ${esc(form(g.items.length, ...SHORT_KIND[g.kind]))}`
              }${
                matters.length === 1
                  ? ''
                  : `<small>${esc(
                      matters
                        .slice(0, 2)
                        .map((m) => m.text)
                        .join('; '),
                    )}${matters.length > 2 ? ' i dalsze' : ''}</small>`
              }</span></li>`;
            const label =
              g.kind === 'against-rules'
                ? againstWords(g)
                : form(g.items.length, ...SHORT_KIND[g.kind]);
            return `<li${cls}><b>${g.items.length}</b><span>${esc(label)}${esc(asideOf(g))}${
              one === undefined
                ? ''
                : `<small>${g.items.length > 1 ? 'np. ' : ''}${esc(one.text.split(': ')[0] ?? '')}${
                    one.due !== undefined ? `, termin ${nb(one.due)}` : ''
                  }${one.ended !== undefined ? `, wyjątek skończył się ${nb(one.ended)}` : ''}</small>`
            }</span></li>`;
          })
          .join('')}</ol>${
          more > 0 ? `<p class="kpod">i ${more} ${lab(more, 'otherKinds')}</p>` : ''
        }${now.length >= 4 ? '<p class="kpod m4">i jeszcze jeden rodzaj spraw</p>' : ''}${
          nearest === undefined
            ? ''
            : `<p class="kpod wkrotce"><b>Wkrótce: ${soon}.</b> Najbliżej: ${esc(nearest.i.text.split(': ')[0] ?? '')}${
                nearest.i.due !== undefined ? `, ${nb(nearest.i.due)}` : ''
              }${nearest.i.owner !== undefined ? `, ${esc(nearest.i.owner)}` : ''}.</p>`
        }`;
  return cell(
    'k-teraz',
    href,
    'Do zrobienia teraz',
    `${body}${leftOut(d.left.waiting)}<p class="dalej">Każda sprawa z osobą i następnym krokiem</p>`,
  );
}

function changesCell(d: PanelData): string {
  const href = `${d.view}-s2`;
  const chartOf = (p: PeriodStats): string => {
    const bars = d.from === undefined ? '' : miniBars(d.records, d.from, d.asOf, p.from);
    return bars === ''
      ? ''
      : `<div class="kwykres">${bars}<p class="kpod"><span class="wz stop" aria-hidden="true"></span>zatrzymane, <span class="wz ask" aria-hidden="true"></span>do decyzji człowieka, <span class="wz ok" aria-hidden="true"></span>bez uwag; według miesięcy${
          p.key === 'all' ? '' : ', wybrany okres podkreślony, wcześniejsze miesiące jaśniej'
        }</p></div>`;
  };
  const cut = cutNotes(d);
  const noCode = d.codeFiles === 0;
  const body = perPeriod(d.periods, (p) => {
    if (isMissing(p.changes)) return none(p.changes);
    const c = p.changes;
    const than = BEFORE[p.key];
    const part = (cls: string, n: number, label: string): string =>
      `<li>${cls ? `<span class="wz ${cls}" aria-hidden="true"></span>` : ''}<b>${n}</b><span>${esc(label)}</span></li>`;
    // no change in the period: nothing was there to stop, and a zero of nothing is no result
    const head =
      c.checked === 0
        ? `<p class="kbrak"><b>nie było zmian</b></p><p class="kpod">W tym okresie historia nie ma żadnej zmiany do sprawdzenia, ${span(p.from, p.to)}. Co stoi w kodzie dziś, mówi wiersz niżej.</p>`
        : `<p class="wielka">${c.stopped}</p><p class="kpod">${lab(c.stopped, 'changesStopped')} ${ofCheckedPl(c.checked)}, ${span(p.from, p.to)}${
            // a zero of changes whose code nobody read is a zero of the schema and the rules only
            noCode ? '; oceniono tylko schemat i zasady, bo kodu program nie czytał' : ''
          }</p>`;
    return `<div class="kdwa"><div class="kgl">${head}</div>${chartOf(p)}</div>
${cut}<ul class="trojka">${part('', c.checked, lab(c.checked, 'changesChecked'))}${part('ask', c.asked, lab(c.asked, 'changesAsked'))}${part('ok', c.clean, lab(c.clean, 'changesClean'))}</ul>
<p class="por">${
      c.previous !== undefined && than !== undefined
        ? `Zatrzymanych: ${compared(c.stopped, c.previous.stopped, than)}.<span class="por2"> Sprawdzonych: ${compared(c.checked, c.previous.checked, than)}.</span>`
        : p.key === 'all'
          ? 'Cała policzona historia, bez okresu do porównania.'
          : cut !== ''
            ? 'Bez porównania z wcześniejszym okresem: historia jest niepełna.'
            : 'Bez porównania: policzona historia nie sięga poprzedniego okresu.'
    }</p>${
      c.stoppedThings === 0
        ? ''
        : `<p class="por">Z ${c.stoppedThings} ${lab(c.stoppedThings, 'stoppedThings')}: ${(
            [
              ['open', 'nadal w kodzie'],
              ['removed', 'usunięte'],
              ['accepted', 'dozwolone pisemną decyzją'],
              ['mapped', 'wpisane do mapy danych'],
              ['untracked', 'bez dalszego śladu'],
            ] as const
          )
            .filter(([k]) => c.fates[k] > 0)
            .map(([k, w]) => `<b>${c.fates[k]}</b> ${w}`)
            .join(', ')}.</p>`
    }<p class="por stoi">${standingLine(d.standings, cut === '' ? 'cell' : 'cell-cut')}</p>`;
  });
  return cell(
    'k-zmiany',
    href,
    'Co program zatrzymał',
    `${body}${leftOut(d.left.changes)}<p class="dalej">Program ocenił dziś dawne zmiany z historii git. Lista zatrzymanych rzeczy</p>`,
  );
}

function dataCell(d: PanelData): string {
  const href = `${d.view}-s3`;
  if (isMissing(d.today)) return cell('k-dane', href, 'Co wiemy o danych', none(d.today));
  const t = d.today;
  const line = (n: number, label: string): string =>
    `<li><b>${n}</b><span>${esc(label)}</span></li>`;
  const spark = sparkLine(d.points, d.asOf);
  const undecided = isMissing(d.waiting)
    ? undefined
    : d.waiting.find((g) => g.kind === 'undecided');
  // Art. 9 is not inside the fields that have a purpose in the record; the first cell and the list name it
  const aside = asideOf(undecided, false);
  return cell(
    'k-dane',
    href,
    'Co wiemy o danych',
    `<div class="kdwa"><div><p class="wielka">${t.fields}</p><p class="kpod">${form(t.fields, 'pole', 'pola', 'pól')} z danymi osobowymi ${inTablesPl(t.tables)}</p></div>${
      spark === '' ? '' : `<div class="kwykres">${spark}</div>`
    }</div>
<ul class="wiersze">${line(t.special, lab(t.special, 'specialShort'))}${line(t.outsideMap, 'poza mapą danych')}${
      // nothing is in the map yet: then no field waits for a purpose, and that is no good news
      t.inMap === 0 && t.fields > 0
        ? '<li class="nil"><b>\u2013</b><span>cel i osoba odpowiedzialna: brak danych, bo żadnego pola nie ma jeszcze w mapie danych</span></li>'
        : line(t.inMap - t.decided, `bez celu albo osoby odpowiedzialnej${aside}`)
    }${line(t.questions + t.tablesNotAssessed, lab(t.questions + t.tablesNotAssessed, 'openNamesShort'))}</ul>
${perPeriod(d.periods, (p) =>
  p.dataBefore === undefined
    ? '<p class="por">Bez porównania: historia nie ma punktu sprzed tego okresu.</p>'
    : `<p class="por">Pól: ${compared(t.fields, p.dataBefore.fields, dayPlain(p.dataBefore.date))}.</p>`,
)}${leftOut(d.left.data)}<p class="dalej">Kategorie, mapa, decyzje i przebieg w czasie</p>`,
  );
}
const dayPlain = (iso: string): string => nb(iso).replace(/&nbsp;/g, '\u00a0');

function recipientsCell(d: PanelData): string {
  const href = `${d.view}-s5`;
  // no code was read: what the record names is all that is known, and it is no count of recipients
  if (isMissing(d.recipients))
    return cell(
      'k-odb',
      href,
      'Odbiorcy',
      `${none(d.recipients)}${
        isMissing(d.declared)
          ? ''
          : `<p class="kpod">W rejestrze czynności wpisanych odbiorców: <b>${d.declared.named}</b>.</p>`
      }<p class="dalej">Rejestr czynności</p>`,
    );
  const r = d.recipients;
  const names = r.slice(0, 3).map((x) => esc(x.name));
  // no file of code was read: these are the recipients somebody wrote down, not what the code does
  const written = d.codeFiles === 0;
  // no code read and nobody wrote a recipient down: nobody has looked, so there is no number
  if (written && r.length === 0)
    return cell(
      'k-odb',
      href,
      'Odbiorcy',
      `<p class="kbrak"><b>brak danych</b></p><p class="kpod">Kodu program nie czytał (nie ma kodu w języku, który czyta, ani sekcji flows) i w decyzjach nie ma wpisanego odbiorcy, więc nie wiadomo, dokąd dane wychodzą.</p>${leftOut(d.left.recipients)}<p class="dalej">Kto, ile pól i od kiedy</p>`,
    );
  const partly = d.standings.some(({ standing }) => !isMissing(standing) && !standing.complete);
  return cell(
    'k-odb',
    href,
    'Odbiorcy',
    `<div class="kn"><p class="wielka">${r.length}</p><p class="kpod">${
      written
        ? `${lab(r.length, 'recipientsWritten')}; kodu program nie czytał, więc nie wiadomo, dokąd dane wychodzą w kodzie`
        : `${lab(r.length, 'recipientsCan')} w dzisiejszym kodzie${
            partly ? '; części kodu program nie odczytał, więc może ich być więcej' : ''
          }`
    }</p></div>
${names.length > 0 ? `<p class="knazwy">${names.join(', ')}${r.length > names.length ? ` i ${r.length - names.length} więcej` : ''}</p>` : ''}
${perPeriod(d.periods, (p) => {
  if (p.key === 'all') return '';
  const fresh = r.filter((x) => x.newIn.includes(p.key)).length;
  return `<p class="por"><span class="znak" aria-hidden="true">${fresh === 0 ? '=' : `+${fresh}`}</span> ${
    fresh === 0 ? 'żadnego nowego w tym okresie' : `${fresh} ${lab(fresh, 'recipientsNew')}`
  }</p>`;
})}${leftOut(d.left.recipients)}<p class="dalej">Kto, ile pól i od kiedy</p>`,
  );
}

const line = (n: number | string, label: string): string =>
  `<li><b>${n}</b><span>${esc(label)}</span></li>`;
const lacking = (what: string): string =>
  `<li class="nil"><b>\u2013</b><span>${esc(what)}: brak danych</span></li>`;

/** A file that nobody has to keep is said as a choice, not as a gap. */
const lackingOf = (what: string, m: Missing): string =>
  m.reason === 'not-kept'
    ? `<li class="nil"><b>\u2013</b><span>${esc(what)}: nie prowadzicie w programie</span></li>`
    : lacking(what);

function requestsCell(d: PanelData): string {
  const href = `${d.view}-s4`;
  const r = d.requests;
  if (isMissing(r)) return cell('k-wnioski', href, 'Wnioski osób', none(r));
  const c = r.cases;
  const unread = r.casesUnread + r.leftOut;
  const without =
    unread === 0
      ? ''
      : `, bez ${unread} ${form(unread, 'nieodczytanego pliku', 'nieodczytanych plików', 'nieodczytanych plików')}`;
  const head = isMissing(c)
    ? r.casesUnread > 0
      ? `<p class="kbrak"><b>brak danych</b></p><p class="kpod">${esc(c.why)}</p>`
      : isMissing(r.runs)
        ? ''
        : `<div class="kn"><p class="wielka">${r.runs.real}</p><p class="kpod">${lab(r.runs.real, 'runsReal')} w raportach; terminów nie ma, bo w folderze nie ma plików spraw</p></div>`
    : `<div class="kn"><p class="wielka">${c.open}</p><p class="kpod">${lab(c.open, 'requestsOpen')} z ${c.total} w plikach spraw${without}</p></div>`;
  const rows: string[] = [];
  if (!isMissing(c)) {
    rows.push(line(c.overdue, `po terminie odpowiedzi${without}`));
    if (c.daysToClose !== undefined)
      rows.push(
        line(
          c.daysToClose.median,
          `${lab(c.daysToClose.median, 'daysToClose')}, najdłużej ${c.daysToClose.longest}`,
        ),
      );
    // a term that has passed is days after it, never a negative number of days to it
    const late = c.due.find((x) => x.daysLeft < 0);
    const ahead = c.due.find((x) => x.daysLeft >= 0);
    if (late !== undefined)
      rows.push(line(-late.daysLeft, `${lab(-late.daysLeft, 'daysAfterDue')} (${dayPl(late.on)})`));
    if (ahead !== undefined && (c.daysToClose === undefined || late !== undefined))
      rows.push(line(ahead.daysLeft, `${lab(ahead.daysLeft, 'daysToDue')} (${dayPl(ahead.on)})`));
  }
  if (!isMissing(r.runs)) {
    rows.push(
      line(
        r.runs.rows.deleted + r.runs.rows.anonymised,
        `${lab(r.runs.rows.deleted + r.runs.rows.anonymised, 'rowsGone')}, zachowano: ${r.runs.rows.kept}`,
      ),
    );
    if (r.runs.stoppedDry + r.runs.stoppedReal > 0)
      rows.push(
        line(
          r.runs.stoppedDry + r.runs.stoppedReal,
          lab(r.runs.stoppedDry + r.runs.stoppedReal, 'stoppedReal'),
        ),
      );
  } else rows.push(lacking('przebiegi usuwania'));
  return cell(
    'k-wnioski',
    href,
    'Wnioski osób',
    `${head}<ul class="wiersze">${rows.join('')}</ul><p class="dalej">Terminy, wiersze, kroki ręczne</p>`,
  );
}

function riskCell(d: PanelData): string {
  const rows: string[] = [];
  if (isMissing(d.dpia)) rows.push(lackingOf('ocena skutków', d.dpia));
  else {
    // a zero of an assessment that describes no risk, or that the project has outgrown, is no good news
    // The big sign says what is known. Where answers are stale, that is what is known: the count of grave
    // risks comes from the old answers and stands after it, named as such.
    const k = d.dpia.risks;
    const st = d.dpia.stale;
    const high = `${k.highToday} ${lab(k.highToday, 'risksHighCell')}, po środkach: ${k.highAfter}`;
    rows.push(
      st > 0
        ? line(
            st,
            `${form(st, 'odpowiedź oceny skutków do ponownej oceny', 'odpowiedzi oceny skutków do ponownej oceny', 'odpowiedzi oceny skutków do ponownej oceny')}, bo projekt się zmienił${
              k.described === 0
                ? '; ocena skutków nie opisuje jeszcze żadnego ryzyka'
                : `; według dawnych odpowiedzi: ${high}`
            }`,
          )
        : k.described === 0
          ? '<li class="nil"><b>\u2013</b><span>ocena skutków nie opisuje jeszcze żadnego ryzyka</span></li>'
          : k.notAssessed > 0
            ? line(
                k.notAssessed,
                `${form(k.notAssessed, 'ryzyko bez oceny', 'ryzyka bez oceny', 'ryzyk bez oceny')} z ${k.described} opisanych; wśród ocenionych: ${high}`,
              )
            : line(
                k.highToday,
                `${lab(k.highToday, 'risksHighCell')}, po środkach: ${k.highAfter}`,
              ),
    );
    if (d.dpia.measuresOpen > 0)
      rows.push(
        line(
          d.dpia.measuresOpen,
          `${lab(d.dpia.measuresOpen, 'measures')}, po terminie: ${d.dpia.measuresOverdue}`,
        ),
      );
  }
  if (isMissing(d.audit)) rows.push(lackingOf('audyt', d.audit));
  else {
    const open = d.audit.findings.open + d.audit.findings.overdue;
    const acts = `${lab(open, 'actionsWaiting')}, po terminie: ${d.audit.findings.overdue}`;
    const a = d.audit.answers;
    // no action is open, but points of the audit have no answer of today: the zero would say too much
    rows.push(
      open === 0 && a === undefined
        ? `<li class="nil"><b>\u2013</b><span>audyt: odpowiedzi nie dało się porównać z projektem; działań otwartych: 0</span></li>`
        : open === 0 && a !== undefined && a.current < a.points
          ? line(
              `${a.current} z ${a.points}`,
              `${form(a.points, 'punktu audytu', 'punktów audytu', 'punktów audytu')} z aktualną odpowiedzią; działań otwartych: 0`,
            )
          : line(open, acts),
    );
  }
  if (isMissing(d.survey)) rows.push(lackingOf('ankieta', d.survey));
  else {
    // answers and questions nobody has answered are two things: `ankieta status` calls the latter "bez oceny"
    // the five statuses of `stonekeep ankieta status`, each with its count: together they are every question
    const q = d.survey;
    // how many questions have an answer at all comes first: a zero of confirmed ones beside nineteen
    // questions nobody answered would read as a result
    rows.push(
      line(
        `${q.questions - q.unanswered} z ${q.questions}`,
        `${form(q.questions, 'pytania ankiety', 'pytań ankiety', 'pytań ankiety')} z odpowiedzią; potwierdzone: ${q.withEvidence}; częściowo: ${q.partial}; brak dowodu: ${q.withoutEvidence}; wymaga przeglądu: ${q.needsReview}`,
      ),
    );
  }
  return cell(
    'k-ryzyko',
    `${d.view}-s6`,
    'Ryzyko i audyt',
    `<ul class="wiersze pierwsze">${rows.join('')}</ul><p class="dalej">Ocena skutków, audyt, ankieta</p>`,
  );
}

export function overview(d: PanelData): string {
  return `<div class="panel" role="group" aria-label="Przegląd"><h2 class="ukryty">Przegląd</h2>
${nowCell(d)}
${changesCell(d)}
${dataCell(d)}
${recipientsCell(d)}
${requestsCell(d)}
${riskCell(d)}
</div>`;
}

export const PANEL_CSS = `
.ukryty{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);margin:0}
.panel{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));border-top:2px solid #111517;border-left:1px solid #111517;margin:0 0 8px}
.k{position:relative;min-width:0;padding:14px 18px 34px;border-right:1px solid #111517;border-bottom:1px solid #111517}
.k:hover{background:#ece8df}
.k-teraz{grid-column:span 4;grid-row:span 2;background:#111517;color:#f5f2ea}
.k-teraz:hover{background:#1d2326}
.k-teraz .cmd{outline:1px solid #f5f2ea99;outline-offset:-1px}
.k-zmiany{grid-column:span 5}
.k-dane{grid-column:span 3}
.k-odb{grid-column:span 2}
.k-wnioski,.k-ryzyko{grid-column:span 3}
.kt{font:600 12px/1.2 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;margin:0 0 10px}
.kt a{text-decoration:none}
.kt a::after{content:"";position:absolute;inset:0}
.kt a:focus-visible{outline:none}
.kt a:focus-visible::after{outline:3px solid #2a6fb3;outline-offset:-3px}
.wielka{font:700 64px/.95 Georgia,"Times New Roman","Noto Serif","DejaVu Serif",serif;letter-spacing:-.03em;margin:0 0 4px;font-variant-numeric:lining-nums}
.k-teraz .wielka{font-size:104px}
.wielka .sh.ok{width:22px;height:22px;margin-right:12px;vertical-align:8px}
.kpod{font-size:13.5px;line-height:1.4;color:#4b4e46;margin:0 0 8px;max-width:44ch}
.k-teraz .kpod,.k-teraz .kbez{color:#cfccc3}
.m4{display:none}
.wkrotce{margin-top:10px}.wkrotce b{color:#f5f2ea;font-weight:600}
.kbez{font-size:12.5px;color:#4b4e46;margin:6px 0 0}
.kuciete,.kuwaga{font-size:13px;line-height:1.4;margin:0 0 8px;padding:5px 0 5px 10px;border-left:4px double #9c2b1a;max-width:60ch}
.kuciete b,.kuwaga b{font-weight:700}
.kuciete .kcmd{display:block;margin-top:4px}
.k-teraz .kuciete,.k-teraz .kuwaga{border-left-color:#f5f2ea;color:#f5f2ea}
.kdwa{display:flex;gap:14px 20px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap}
.kgl{flex:1 1 220px;min-width:0}
.kwykres{flex:0 1 250px;min-width:0}
.kwykres .wz{width:9px;height:9px;margin:0 3px 0 0}
.kwykres .kpod{margin:2px 0 0;font-size:12px}
.pilne{list-style:none;margin:16px 0 10px;padding:0;border-top:1px solid #f5f2ea66}
.pilne li{display:flex;gap:12px;align-items:baseline;padding:6px 0;border-bottom:1px solid #f5f2ea33}
.pilne b{font:700 26px/1 Georgia,"Times New Roman",serif;min-width:1.3em}
.pilne span{font-size:15.5px;line-height:1.3}
.pilne small{display:block;font:12.5px/1.4 Consolas,"Liberation Mono",Menlo,monospace;color:#cfccc3;overflow-wrap:anywhere}
.trojka{list-style:none;margin:8px 0 8px;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid #111517}
.trojka li{padding:8px 10px 6px 0;font-size:13px;line-height:1.3}
.trojka li+li{border-left:1px solid #1115173d;padding-left:10px}
.trojka b{font:700 30px/1 Georgia,"Times New Roman",serif;display:inline-block;margin-right:6px}
.trojka li>span:last-child{display:block;color:#2b2f2c}
.wz{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:1px}
.wz.stop{background:#9c2b1a}
.wz.ask{background:repeating-linear-gradient(135deg,#2a6fb3 0 2px,#f5f2ea 2px 4px);outline:1px solid #2a6fb3;outline-offset:-1px}
.wz.ok{background:radial-gradient(#f5f2ea 1.2px,#6a8f1f 1.4px) 0 0/4px 4px}
.wiersze{list-style:none;margin:6px 0 8px;padding:0;border-top:1px solid #111517}
.wiersze li{display:flex;gap:10px;align-items:baseline;padding:4px 0;border-bottom:1px solid #11151724;font-size:13.5px;line-height:1.3}
.wiersze b{font:700 19px/1 Georgia,"Times New Roman",serif;min-width:1.5em;white-space:nowrap;flex:none}
.wiersze.pierwsze{border-top:0;margin-top:0}
.wiersze li.nil{color:#4b4e46}
.por{font-size:13px;line-height:1.4;margin:0 0 4px;color:#2b2f2c}
.znak{font:600 12px/1 Consolas,"Liberation Mono",Menlo,monospace;border:1px solid currentColor;padding:1px 4px;margin-right:2px;white-space:nowrap}
.knazwy{font:13px/1.4 Consolas,"Liberation Mono",Menlo,monospace;margin:0 0 8px;overflow-wrap:anywhere}
.kbrak{margin:4px 0 6px}
.kbrak b{display:inline-block;font:600 13px/1.2 Consolas,"Liberation Mono",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;border:1px dashed currentColor;padding:5px 8px;background:repeating-linear-gradient(135deg,transparent 0 7px,#1115170f 7px 8px)}
.kcmd{position:relative;z-index:1;margin:0 0 6px}
.kcmd .cmd{font-size:12px}.kcmd .cmd span{white-space:normal;overflow-wrap:anywhere}
.dalej{position:absolute;left:18px;right:18px;bottom:10px;margin:0;font-size:12px;line-height:1.3;color:#4b4e46;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dalej::after{content:" \\2193"}
.k-teraz .dalej{color:#cfccc3}
@media (max-width:1100px){
.k-teraz{grid-column:span 12;grid-row:auto}
.k-zmiany{grid-column:span 7}.k-dane{grid-column:span 5}
.k-odb,.k-wnioski,.k-ryzyko{grid-column:span 4}
}
@media (max-width:820px){
.panel{grid-template-columns:repeat(2,minmax(0,1fr))}
.k{padding:12px 14px 30px}
.k-teraz,.k-zmiany,.k-dane{grid-column:span 2}
.k-odb{grid-column:span 2}
.k-wnioski,.k-ryzyko{grid-column:span 2}
.k-dane .kdwa{flex-wrap:nowrap}.k-dane .kwykres{flex:0 1 190px}
.k-zmiany .kwykres{flex-basis:100%}
.kpod{margin-bottom:6px}
.kn{display:flex;gap:14px;align-items:flex-end}.kn .kpod{margin-bottom:8px}
.por2{display:none}
.k{padding-bottom:28px}.dalej{bottom:8px}
.wielka{font-size:48px}.k-teraz .wielka{font-size:72px}
.pilne{margin-top:10px}.pilne li{padding:6px 0}.pilne li.czwarta{display:none}.m4{display:block}
.dalej{left:14px;right:14px}
}
@media print{
.panel{break-inside:avoid}
.k,.k:hover{background:none;color:#111517;padding:3mm 3mm 8mm}
.k-teraz{border-left:2mm solid #111517}
.wkrotce b{color:#111517}
.k-teraz .kpod,.k-teraz .kbez,.k-teraz .dalej,.pilne small{color:#4b4e46}
.pilne,.pilne li{border-color:#1115173d}
.wielka{font-size:30pt}.k-teraz .wielka{font-size:44pt}
.kt a::after{display:none}
}
`;
