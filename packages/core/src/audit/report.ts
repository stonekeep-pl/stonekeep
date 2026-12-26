/**
 * The report of an audit as a model, and its Markdown. The order is the reader's: one screen that says
 * what is open, what is late and who audited; then the findings; then every control point as an annex.
 *
 * The report gives no score and no share of anything, and it never says that the firm complies. It says
 * what people answered, on which facts, and what is still to do.
 */
import { roleKey } from '../stamps.js';
import { AREAS, KIND_PL, type AreaId, type ControlKind } from './controls.js';
import type { Evidence, EvidenceEntry } from './evidence.js';
import { RESULT_PL, SEVERITY_PL, type Result, type Severity } from './file.js';
import {
  byUrgency,
  lateWords,
  type AuditState,
  type AuditStatus,
  type FindingState,
  type ItemState,
} from './assess.js';

export const AUDIT_DISCLAIMER =
  'Stonekeep nie certyfikuje i nie poświadcza zgodności z przepisami. Ten raport zapisuje, co ludzie odpowiedzieli na punkty kontrolne i na jakich faktach z projektu. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny, dowody i ustalenia wpisali ludzie w pliku stonekeep.audyt.yaml. Program nie sprawdza, czy wskazany dowód istnieje ani czy ocena jest słuszna. To nie jest porada prawna.';

export const AUDIT_SOURCES: readonly string[] = [
  'Rozporządzenie (UE) 2016/679 (RODO), tekst polski z Dz. Urz. UE L 119 z 4.5.2016. Każdy punkt kontrolny podaje przepis, z którego pochodzi.',
  'Ustawa z dnia 10 maja 2018 r. o ochronie danych osobowych (tekst jednolity: Dz. U. z 2019 r. poz. 1781), art. 10 i 11 (punkt o danych kontaktowych inspektora).',
  'Ustawa z dnia 12 lipca 2024 r. Prawo komunikacji elektronicznej (Dz. U. z 2024 r. poz. 1221), art. 398 do 400.',
  'Ustawa z dnia 26 czerwca 1974 r. Kodeks pracy (tekst jednolity: Dz. U. z 2025 r. poz. 277), art. 22(1) do 22(1b), 22(2) i 22(3). Zapis 22(1) oznacza artykuł 22 z indeksem 1.',
  'Punkty oznaczone jako dobra praktyka nie są obowiązkiem z przepisu. Punkty własne dodała firma; program ich nie sprawdzał.',
  'Lista punktów jest wyborem dla małej firmy, która prowadzi sklep internetowy albo tworzy oprogramowanie. Z przepisów polskich obejmuje tylko wymienione wyżej; zmian ogłoszonych po tych tekstach nie sprawdzano.',
];

export const FINGERPRINT_NOTE =
  'Zakończenie ma w pliku odcisk odpowiedzi, ustaleń, roli i dnia zakończenia oraz dnia następnego audytu. Odcisk nie jest podpisem: pokazuje, że plik zmieniono obok programu, a nie kto to zrobił. Kto i kiedy pisał, mówi historia repozytorium.';

/** Said beside the state in every report: a finished review of one's own is no certificate. */
export const OWN_REVIEW_NOTE =
  'To własny przegląd firmy, nie certyfikat i nie poświadczenie zgodności z przepisami.';

export interface ReportLine {
  label: string;
  value: string;
  /** Things the line names one by one, below its value. */
  items?: string[];
}

export interface ReportFinding {
  id: string;
  control: string;
  question: string;
  area: string;
  severity: Severity;
  severityWord: string;
  text: string;
  action: string;
  owner: string;
  due: string;
  by: string;
  on: string;
  state: FindingState;
  stateWord: string;
  postponed: number;
  done: { evidence: string; by: string; on: string } | undefined;
  selfAccepted: boolean;
}

export interface ReportFacts {
  key: string;
  label: string;
  source: string;
  known: boolean;
  /** The file is there and could not be read. */
  unreadable: boolean;
  missing: string | undefined;
  entries: EvidenceEntry[];
  /** Entries that were left out of the report. */
  more: number;
  /** `i jeszcze 4, w tym dane szczególnych kategorii: …`; empty when nothing was left out. */
  moreText: string;
}

export interface ReportControl {
  id: string;
  kind: ControlKind;
  kindWord: string;
  legal: string;
  question: string;
  why: string;
  expected: string;
  result: Result | undefined;
  resultWord: string;
  state: ItemState;
  by: string | undefined;
  on: string | undefined;
  evidence: string | undefined;
  note: string | undefined;
  /** `Odbiorcy danych: 3`, `Reguły przechowywania: nie sprawdzono`. */
  facts: string[];
  findings: string[];
  needsFinding: boolean;
  notes: string[];
  /** Facts of the project that speak against the answer. */
  against: string[];
  /** The point whose "nie dotyczy" answers this one too. */
  inherited: string | undefined;
}

export interface AuditReport {
  title: string;
  controller: string | undefined;
  asOf: string;
  state: AuditState;
  stateWord: string;
  /** The audit is finished and still something is late: the headline is no calm one. */
  alert: boolean;
  stateLead: string;
  /** One sentence beside the state: whose review this is. */
  ownReview: string;
  summary: ReportLine[];
  /** Against the results of the last closing on an earlier day. */
  comparison:
    { base: string; groups: { title: string; items: string[] }[]; same: number } | undefined;
  /** Who assessed, who wrote findings, who accepted actions; said openly when it is one role. */
  roles: string;
  findings: ReportFinding[];
  outdated: { id: string; question: string; state: ItemState; why: string[] }[];
  unanswered: { id: string; question: string }[];
  unchecked: { label: string; missing: string; unreadable: boolean }[];
  areas: { title: string; controls: ReportControl[] }[];
  facts: ReportFacts[];
}

const FINDING_WORD: Readonly<Record<FindingState, string>> = {
  otwarte: 'w toku',
  'po-terminie': 'po terminie',
  wykonane: 'przyjęte jako wykonane',
};

const STATE_WORD: Readonly<Record<Exclude<AuditState, 'zakonczony'>, string>> = {
  nierozpoczety: 'Nie rozpoczęto',
  roboczy: 'Wersja robocza',
  'do-przejrzenia': 'Do ponownego przejrzenia',
};

/** `1 działanie w toku`, `3 działania w toku`, `5 działań w toku`. */
export function openWords(count: number): string {
  const few = count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14);
  return count === 0
    ? 'bez działań w toku'
    : `${count} ${count === 1 ? 'działanie' : few ? 'działania' : 'działań'} w toku`;
}

/**
 * The headline of a finished review: the day and what is still being done. No "audit passed" and no
 * mark that could be taken for a seal.
 */
export function finishedWord(on: string, open: number, late: number): string {
  return late > 0
    ? `Przegląd zakończony ${on}, ale ${lateWords(late)}${open > 0 ? `, a ${openWords(open)}` : ''}`
    : `Przegląd zakończony ${on}, ${openWords(open)}`;
}

const FACT_LIMIT = 60;
const uniq = (values: readonly string[]): string[] => [...new Set(values)];
/** Roles as people typed them, one for each role however it was spelled. */
const uniqRoles = (roles: readonly string[]): string[] => {
  const seen = new Set<string>();
  return roles.filter((role) => {
    const key = roleKey(role) || role;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * `nie sprawdzono` is not `nic nie znaleziono`: the first means the program had no file to look at,
 * and `nie odczytano` that the file is there and could not be read.
 */
export function factsWord(e: Evidence): string {
  if (!e.known)
    return e.unreadable === true
      ? `${e.label}: ${e.missing ?? 'nie odczytano pliku'}`
      : `${e.label}: nie sprawdzono (${e.missing ?? 'brak pliku'})`;
  if (e.entries.length === 0) return `${e.label}: program nic nie znalazł w ${e.source}`;
  return `${e.label}: ${e.entries.length}`;
}

/** What a list cut after `limit` entries leaves out: how many, and the special-category fields by name. */
export function leftOut(entries: readonly EvidenceEntry[], limit: number): string {
  const hidden = entries.slice(limit);
  if (hidden.length === 0) return '';
  const special = hidden.filter((e) => e.special === true).map((e) => e.text.split(':')[0] ?? '');
  return `i jeszcze ${hidden.length}${
    special.length > 0 ? `, w tym dane szczególnych kategorii: ${special.join(', ')}` : ''
  }`;
}

function rolesSentence(status: AuditStatus): string {
  const answers = uniqRoles(status.controls.flatMap((c) => (c.answer ? [c.answer.by] : [])));
  const wrote = uniqRoles(status.findings.map((f) => f.finding.by));
  const accepted = uniqRoles(
    status.findings.flatMap((f) => (f.finding.done ? [f.finding.done.by] : [])),
  );
  const closing = status.closed?.by;
  const all = uniqRoles([
    ...answers,
    ...wrote,
    ...accepted,
    ...(closing !== undefined ? [closing] : []),
  ]);
  if (all.length === 0) return 'Nikt jeszcze niczego nie zapisał.';
  const did = [
    answers.length > 0 ? 'oceny punktów' : '',
    wrote.length > 0 ? 'ustalenia' : '',
    accepted.length > 0 ? 'przyjęcie wykonanych działań' : '',
    closing !== undefined ? 'zakończenie audytu' : '',
  ].filter(Boolean);
  if (all.length === 1)
    return `Wszystko zapisała jedna rola (${all[0] ?? ''}): ${did.join(', ')}. Nikt inny tego nie sprawdził.`;
  const parts = [
    answers.length > 0 ? `Oceny punktów: ${answers.join(', ')}.` : '',
    wrote.length > 0 ? `Ustalenia: ${wrote.join(', ')}.` : '',
    accepted.length > 0 ? `Przyjęcie wykonanych działań: ${accepted.join(', ')}.` : '',
    closing !== undefined ? `Zakończenie audytu: ${closing}.` : '',
  ].filter(Boolean);
  const self = status.findings.filter((f) => f.selfAccepted).map((f) => f.id);
  if (self.length > 0)
    parts.push(`Wykonanie przyjęła ta sama rola, która działanie wykonywała: ${self.join(', ')}.`);
  if (
    closing !== undefined &&
    answers.length === 1 &&
    roleKey(answers[0] ?? '') === roleKey(closing)
  )
    parts.push('Audyt zakończyła rola, która sama oceniła wszystkie punkty.');
  return parts.join(' ');
}

/** The officer answered points about the officer: said in the summary, whoever else took part. */
export function officerSentence(status: AuditStatus): string | undefined {
  const own = status.controls.filter((c) => c.officerJudgesSelf);
  if (own.length === 0) return undefined;
  const roles = uniq(own.map((c) => c.answer?.by ?? ''));
  return `Punkty o inspektorze ochrony danych ocenił sam inspektor (${roles.join(', ')}): ${own.map((c) => c.control.id).join(', ')}. Inspektor ocenia tu własną pozycję, a art. 38 ust. 6 RODO każe zapewnić, by jego zadania nie powodowały konfliktu interesów. Te punkty powinna ocenić inna rola.`;
}

const change = (before: Result, now: Result): string =>
  `z „${RESULT_PL[before]}” na „${RESULT_PL[now]}”`;

export function buildAuditReport(status: AuditStatus, controller: string | undefined): AuditReport {
  const byId = new Map(status.controls.map((c) => [c.control.id, c.control]));
  const areaOf = (id: AreaId): string => AREAS.find((a) => a.id === id)?.title ?? id;
  /** A point for a reader: the question first, the name of the point after it. */
  const named = (id: string): string => `${byId.get(id)?.question ?? id} (${id})`;
  const withResult = (result: Result): string[] =>
    status.controls.filter((c) => c.answer?.result === result).map((c) => named(c.control.id));
  const answered = status.controls.filter((c) => c.answer !== undefined);
  const count = (result: Result): number =>
    answered.filter((c) => c.answer?.result === result).length;
  const missing = status.controls.filter((c) => c.state === 'brak');
  const old = status.controls.filter(
    (c) => c.state === 'nieaktualne' || c.state === 'do-potwierdzenia',
  );
  const bare = status.controls.filter((c) => c.needsFinding);
  const open = status.findings.filter((f) => f.state !== 'wykonane');
  const late = status.findings.filter((f) => f.state === 'po-terminie');
  const done = status.findings.filter((f) => f.state === 'wykonane');
  const next = [...open].sort((x, y) => x.finding.due.localeCompare(y.finding.due))[0];

  const days = answered.map((c) => c.answer?.on ?? '').sort();
  const who = uniqRoles(answered.map((c) => c.answer?.by ?? ''));
  const audited =
    answered.length === 0
      ? 'nikt jeszcze nie odpowiedział na żaden punkt'
      : `${who.join(', ')}; odpowiedzi z ${days[0] === days[days.length - 1] ? `dnia ${days[0] ?? ''}` : `dni od ${days[0] ?? ''} do ${days[days.length - 1] ?? ''}`}` +
        (status.closed !== undefined
          ? `; zakończenie: ${status.closed.by}, ${status.closed.on}${status.closedOutdated ? ' (do potwierdzenia)' : ''}`
          : '; audytu nikt nie zakończył');

  const fact = (key: string): Evidence | undefined =>
    status.controls.flatMap((c) => c.evidence).find((e) => e.key === key);
  const nameOf = (e: EvidenceEntry): string => e.text.slice(0, e.text.indexOf(':'));
  const tables = fact('tabele');
  const strangers = fact('nierozpoznane');
  // only tables in which the scanner recognised personal data were compared with the record: said each time
  const outsideItems: string[] = [];
  let outside: string;
  if (tables === undefined || !tables.known)
    outside = `nie sprawdzono (${tables?.missing ?? 'brak mapy danych'})`;
  else {
    const names = tables.entries.filter((e) => e.gap !== undefined).map(nameOf);
    const doubts = tables.entries
      .filter((e) => e.gap === undefined && e.text.includes('czy to dane osoby?'))
      .map(nameOf);
    outside =
      (names.length === 0
        ? 'wśród tabel, w których program rozpoznał dane osobowe, nie ma żadnej poza rejestrem'
        : `${names.length}: ${names.join(', ')}`) +
      '. Sprawdzono tylko tabele rozpoznane przez program';
    if (doubts.length > 0)
      outsideItems.push(
        `Pytanie, nie stwierdzenie: czy to dane osoby? Program nie rozpoznał pewnie żadnego pola: ${doubts.join(', ')}`,
      );
    if (strangers === undefined || !strangers.known)
      outsideItems.push(
        `Tabel, w których program nie rozpoznał danych osobowych, nie sprawdzono: ${strangers?.missing ?? 'nie odczytano schematów projektu'}`,
      );
    else if (strangers.entries.length > 0)
      outsideItems.push(
        `Nie rozpoznano, sprawdź: ${strangers.entries.map(nameOf).join(', ')}. Te tabele łączą się kluczem obcym z tabelami z danymi osobowymi, a program nie rozpoznał w nich danych`,
      );
    else
      outsideItems.push(
        'Wśród tabel połączonych kluczem obcym z danymi osobowymi nie ma takiej, którą mapa danych pomija',
      );
  }
  const paths = fact('drogi');
  const pathGaps = paths?.entries.filter((e) => e.gap !== undefined) ?? [];
  const pathLine: ReportLine =
    paths === undefined || !paths.known
      ? {
          label: 'Drogi danych w kodzie',
          value:
            'nie sprawdzono: nie podano raportu dróg danych (opcja --drogi). Program nie wie, dokąd kod wysyła dane, i żadna odpowiedź się na tym nie opiera',
        }
      : {
          label: 'Drogi danych w kodzie',
          value: `z raportu ${paths.source}: dróg do odbiorców poza własnym systemem ${paths.entries.length - pathGaps.length}${
            pathGaps.length > 0
              ? `; czego raport nie objął (${pathGaps.length}), tam program o drogach nic nie wie`
              : '; raport nie zgłasza miejsc, których nie przeczytał'
          }`,
          items: pathGaps.map((e) => e.text.replace(/^raport nie objął: /, '')),
        };
  const againstItems = status.controls.flatMap((c) =>
    c.against.map((text) => `${c.control.question} (${c.control.id}): ${text}`),
  );
  const inherited = status.controls.filter((c) => c.inherited !== undefined);

  // every count is said, also a zero: "nothing open" above "two actions in progress" reads as all done
  const openParts = [
    `punkty bez odpowiedzi: ${missing.length}`,
    `odpowiedzi do ponownego przejrzenia: ${old.length}`,
    bare.length > 0 ? `punkty bez ustalenia i działania: ${bare.length}` : '',
    `działania naprawcze w toku: ${open.length - late.length}, po terminie: ${late.length}`,
    status.closedOutdated ? 'zakończenie do potwierdzenia' : '',
    status.dateProblems.length > 0
      ? `daty wpisów do poprawienia: ${status.dateProblems.length}`
      : '',
  ].filter(Boolean);
  const own = status.controls.filter((c) => c.control.kind === 'wlasny').length;
  const officer = officerSentence(status);
  const cmp = status.comparison;
  const comparison: AuditReport['comparison'] =
    cmp === undefined
      ? undefined
      : {
          base: `${cmp.base.on} (zakończenie: ${cmp.base.by})`,
          same: cmp.same,
          groups: [
            {
              title: 'Lepiej',
              items: cmp.better.map((x) => `${named(x.control.id)}: ${change(x.before, x.now)}`),
            },
            {
              title: 'Gorzej',
              items: cmp.worse.map((x) => `${named(x.control.id)}: ${change(x.before, x.now)}`),
            },
            {
              title: 'Nowe punkty albo pierwsza odpowiedź',
              items: cmp.fresh.map((x) => `${named(x.control.id)}: „${RESULT_PL[x.now]}”`),
            },
            {
              title: 'Zmiana zakresu (z „nie dotyczy” albo na „nie dotyczy”)',
              items: cmp.scope.map((x) => `${named(x.control.id)}: ${change(x.before, x.now)}`),
            },
          ].filter((g) => g.items.length > 0),
        };

  const lead: Record<AuditState, string> = {
    nierozpoczety: 'Nikt nie odpowiedział jeszcze na żaden punkt kontrolny.',
    roboczy: `Audyt nie jest zakończony. ${
      status.blockers.length > 0
        ? 'Brakuje odpowiedzi albo ustaleń.'
        : 'Każdy punkt ma aktualną odpowiedź; brakuje decyzji o zakończeniu (stonekeep audyt zakoncz).'
    }`,
    'do-przejrzenia':
      old.length > 0
        ? 'Projekt zmienił się po odpowiedziach, minął dzień następnego audytu albo odpowiedź ma datę z przyszłości. Wymienione niżej odpowiedzi trzeba przejrzeć jeszcze raz; do tego czasu przegląd nie jest zakończony.'
        : status.dateProblems.length > 0
          ? `W pliku są daty, które nie mogą być prawdziwe: ${status.dateProblems.join('; ')}. Do ich poprawienia przegląd nie jest zakończony.`
          : status.closedWhy.length > 0
            ? `Zakończenie zapisane w pliku nie może zostać: ${status.closedWhy.join('; ')}. Wymaga potwierdzenia; do tego czasu przegląd nie jest zakończony.`
            : 'Po zakończeniu zmieniono odpowiedzi, ustalenia, samo zakończenie albo dzień następnego audytu. Zakończenie wymaga potwierdzenia; do tego czasu przegląd nie jest zakończony.',
    zakonczony:
      `Każdy punkt ma odpowiedź, która dotyczy obecnego stanu projektu. Zakończenie: ${status.closed?.by ?? ''}, ${status.closed?.on ?? ''}.` +
      (late.length > 0
        ? ` Po terminie: ${late.map((f) => `${f.id} (termin ${f.finding.due}, odpowiada: ${f.finding.owner})`).join('; ')}.`
        : '') +
      ' To nie jest stwierdzenie, że firma spełnia wymagania: wyniki punktów są niżej.',
  };
  const pending = open.length - late.length;

  const summary: ReportLine[] = [
    { label: 'Co jest otwarte', value: openParts.join('; ') },
    {
      label: 'Po terminie',
      value: late.length === 0 ? 'żadne działanie' : lateWords(late.length),
      items: late.map(
        (f) =>
          `${f.finding.action} Termin ${f.finding.due}, odpowiada: ${f.finding.owner} (${f.id})`,
      ),
    },
    ...(status.dateProblems.length > 0
      ? [
          {
            label: 'Daty wpisów, które nie mogą być prawdziwe',
            value: `${status.dateProblems.length}. Żaden wpis nie ma daty późniejszej niż dzień polecenia, zakończenie nie jest starsze niż odpowiedzi, a przyjęcie wykonania niż ustalenie`,
            items: status.dateProblems,
          },
        ]
      : []),
    {
      label: 'Punkty z wynikiem „niespełnione”',
      value: count('niespelnione') === 0 ? 'żaden' : '',
      items: withResult('niespelnione'),
    },
    {
      label: 'Punkty z wynikiem „częściowo”',
      value: count('czesciowo') === 0 ? 'żaden' : '',
      items: withResult('czesciowo'),
    },
    {
      label: 'Działania naprawcze',
      value:
        status.findings.length === 0
          ? 'nie zapisano żadnego ustalenia'
          : `ustaleń ${status.findings.length}, z tego przyjęte jako wykonane ${done.length}` +
            (next !== undefined ? `; najbliższy termin ${next.finding.due}` : ''),
    },
    {
      label: 'Odpowiedzi wbrew faktom z projektu',
      value:
        againstItems.length === 0
          ? 'program nie widzi faktu, który przeczy którejś odpowiedzi; sprawdza tylko to, co jest w plikach projektu'
          : `${againstItems.length}. Program niczego nie zmienił: odpowiedź należy do człowieka, ale czytelnik powinien to wiedzieć`,
      items: againstItems,
    },
    {
      label: 'Punkty kontrolne',
      value:
        `${status.controls.length}${own > 0 ? `, w tym własnych ${own}` : ''}; nie dotyczy ${count('nie-dotyczy')}, bez odpowiedzi ${missing.length}` +
        (inherited.length > 0
          ? `. Wynik „nie dotyczy” z jednej odpowiedzi o zakresie (${uniq(inherited.map((c) => c.inherited ?? '')).join(', ')}) ma ${inherited.length} z nich`
          : ''),
    },
    { label: 'Kto audytował i kiedy', value: audited },
    {
      label: 'Podział ról',
      value: rolesSentence(status) + (officer !== undefined ? ` ${officer}` : ''),
    },
    {
      label: 'Porównanie z poprzednim zakończeniem',
      value:
        cmp === undefined
          ? 'nie ma wcześniejszego zakończenia, z którym można porównać wyniki'
          : `z dnia ${cmp.base.on}: lepiej ${cmp.better.length}, gorzej ${cmp.worse.length}, nowe ${cmp.fresh.length}, zmiana zakresu ${cmp.scope.length}, bez zmian ${cmp.same}`,
    },
    { label: 'Tabele z danymi osobowymi poza rejestrem', value: outside, items: outsideItems },
    pathLine,
    {
      label: 'Czego program nie sprawdził',
      value:
        status.unchecked.length === 0
          ? 'miał wszystkie pliki, z których bierze fakty'
          : status.unchecked
              .map(
                (e) =>
                  `${e.label.toLowerCase()}${e.unreadable === true ? ' (plik jest, nie dał się odczytać)' : ''}`,
              )
              .join('; '),
    },
    {
      label: 'Następny audyt',
      value:
        status.reviewUntil === undefined
          ? 'nie ustawiono dnia (stonekeep audyt przeglad --do <data>)'
          : `do ${status.reviewUntil}${status.reviewPassed ? ', termin minął' : ''}`,
    },
  ];

  const findings = [...status.findings].sort(byUrgency).map((f): ReportFinding => {
    const control = byId.get(f.finding.control);
    return {
      id: f.id,
      control: f.finding.control,
      question: control?.question ?? f.finding.control,
      area: control !== undefined ? areaOf(control.area) : '',
      severity: f.finding.severity,
      severityWord: SEVERITY_PL[f.finding.severity],
      text: f.finding.text,
      action: f.finding.action,
      owner: f.finding.owner,
      due: f.finding.due,
      by: f.finding.by,
      on: f.finding.on,
      state: f.state,
      stateWord: FINDING_WORD[f.state],
      postponed: f.finding.postponed.length,
      done: f.finding.done,
      selfAccepted: f.selfAccepted,
    };
  });

  const usedKeys = new Map<string, Evidence>();
  for (const c of status.controls) for (const e of c.evidence) usedKeys.set(e.key, e);

  return {
    title: 'Audyt ochrony danych osobowych',
    controller,
    asOf: status.today,
    state: status.state,
    stateWord:
      status.state === 'zakonczony'
        ? finishedWord(status.closed?.on ?? '', pending, late.length)
        : STATE_WORD[status.state],
    alert: status.state === 'zakonczony' && late.length > 0,
    stateLead: lead[status.state],
    ownReview: OWN_REVIEW_NOTE,
    summary,
    comparison,
    roles: rolesSentence(status),
    findings,
    outdated: old.map((c) => ({
      id: c.control.id,
      question: c.control.question,
      state: c.state,
      why: c.why,
    })),
    unanswered: missing.map((c) => ({ id: c.control.id, question: c.control.question })),
    unchecked: status.unchecked.map((e) => ({
      label: e.label,
      missing: e.missing ?? '',
      unreadable: e.unreadable === true,
    })),
    areas: AREAS.map((area) => ({
      title: area.title,
      controls: status.controls
        .filter((c) => c.control.area === area.id)
        .map((c): ReportControl => ({
          id: c.control.id,
          kind: c.control.kind,
          kindWord: KIND_PL[c.control.kind],
          legal: c.control.legal,
          question: c.control.question,
          why: c.control.why,
          expected: c.control.evidence,
          result: c.answer?.result,
          resultWord: c.answer === undefined ? 'brak odpowiedzi' : RESULT_PL[c.answer.result],
          state: c.state,
          by: c.answer?.by,
          on: c.answer?.on,
          evidence: c.answer?.evidence,
          note: c.answer?.note,
          facts: c.evidence.map(factsWord),
          findings: c.findings.map((f) => f.id),
          needsFinding: c.needsFinding,
          notes: c.notes,
          against: c.against,
          inherited: c.inherited,
        })),
    })).filter((area) => area.controls.length > 0),
    facts: [...usedKeys.values()].map((e) => ({
      key: e.key,
      label: e.label,
      source: e.source,
      known: e.known,
      unreadable: e.unreadable === true,
      missing: e.missing,
      entries: e.entries.slice(0, FACT_LIMIT),
      more: Math.max(0, e.entries.length - FACT_LIMIT),
      moreText: leftOut(e.entries, FACT_LIMIT),
    })),
  };
}

export const REPORT_MARK: Readonly<Record<ItemState, string>> = {
  ok: '',
  brak: 'BRAK ODPOWIEDZI',
  nieaktualne: 'DO PONOWNEGO PRZEJRZENIA',
  'do-potwierdzenia': 'DO POTWIERDZENIA',
};

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

export function renderAuditMarkdown(r: AuditReport): string {
  const out: string[] = [];
  const p = (...lines: string[]): void => void out.push(...lines, '');
  p(`# ${r.title}`);
  p(
    `${r.controller !== undefined ? `Administrator: ${r.controller}. ` : ''}Stan na dzień ${r.asOf}.`,
  );
  p(`**${r.stateWord}.** ${r.ownReview} ${r.stateLead}`);
  p(`> ${AUDIT_DISCLAIMER}`);

  p('## W skrócie');
  p(
    ...r.summary.flatMap((l) => [
      `- **${l.label}:**${l.value !== '' ? ` ${l.value}` : ''}`,
      ...(l.items ?? []).map((item) => `  - ${item}`),
    ]),
  );

  p('## Ustalenia i działania naprawcze');
  if (r.findings.length === 0) p('Nie zapisano żadnego ustalenia.');
  else {
    p(
      'Kolejność: najpierw działania po terminie, potem według wagi, którą podał człowiek.',
      '',
      '| Punkt | Waga | Co stwierdzono | Działanie naprawcze | Odpowiada | Termin | Stan |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...r.findings.map(
        (f) =>
          `| ${cell(f.question)} (\`${f.id}\`) | ${f.severityWord} | ${cell(f.text)} *(${cell(f.by)}, ${f.on})* | ${cell(f.action)} | ${cell(f.owner)} | ${f.due}${f.postponed > 0 ? ` (przesunięty ${f.postponed} ${f.postponed === 1 ? 'raz' : 'razy'})` : ''} | ${f.state === 'po-terminie' ? '**PO TERMINIE**' : f.stateWord}${
            f.done !== undefined
              ? `: ${cell(f.done.evidence)} *(przyjęcie: ${cell(f.done.by)}, ${f.done.on}${f.selfAccepted ? '; ta sama rola, która wykonywała' : ''})*`
              : ''
          } |`,
      ),
    );
    p(
      'Działanie przyjęte jako wykonane nie zmienia wyniku punktu: punkt ocenia się ponownie (`stonekeep audyt ocen`).',
    );
  }

  if (r.comparison !== undefined) {
    p('## Porównanie z poprzednim zakończeniem');
    p(
      `Porównanie samych wyników z zakończeniem z dnia ${r.comparison.base}. Treści dawnych odpowiedzi program nie przechowuje; są w historii repozytorium.`,
    );
    for (const g of r.comparison.groups) p(`**${g.title}:**`, '', ...g.items.map((i) => `- ${i}`));
    p(`Bez zmiany wyniku: ${r.comparison.same}.`);
  }

  if (r.outdated.length > 0) {
    p('## Do ponownego przejrzenia');
    for (const o of r.outdated)
      p(`- **\`${o.id}\`** ${o.question}\n${o.why.map((w) => `  - ${w}`).join('\n')}`);
  }
  if (r.unanswered.length > 0) {
    p('## Punkty bez odpowiedzi');
    p(...r.unanswered.map((u) => `- \`${u.id}\`: ${u.question}`));
  }
  if (r.unchecked.length > 0) {
    p('## Czego program nie sprawdził');
    p(
      '„Nie sprawdzono” znaczy, że program nie miał pliku, z którego bierze fakty, a „nie odczytano”, że plik jest, ale program nie umiał go przeczytać. Żadne z nich nie znaczy „nic nie znaleziono”.',
    );
    p(...r.unchecked.map((u) => `- ${u.label}: ${u.missing}`));
  }

  p('## Załącznik 1: wszystkie punkty kontrolne');
  for (const area of r.areas) {
    p(`### ${area.title}`);
    for (const c of area.controls) {
      const mark = REPORT_MARK[c.state];
      p(
        `**\`${c.id}\`** ${c.question}`,
        '',
        `- Źródło: ${c.legal} (${c.kindWord})`,
        `- Wynik: **${c.resultWord}**${mark !== '' && c.state !== 'brak' ? ` **[${mark}]**` : ''}${c.by !== undefined ? ` *(${c.by}, ${c.on ?? ''}${c.inherited !== undefined ? `; z odpowiedzi na punkt \`${c.inherited}\`, która dotyczy całego obszaru` : ''})*` : ''}`,
        ...(c.evidence !== undefined ? [`- Dowód wskazany przez człowieka: ${c.evidence}`] : []),
        ...(c.note !== undefined
          ? [`- ${c.result === 'nie-dotyczy' ? 'Uzasadnienie' : 'Uwaga'}: ${c.note}`]
          : []),
        ...(c.facts.length > 0 ? [`- Fakty z projektu: ${c.facts.join('; ')}`] : []),
        ...(c.findings.length > 0
          ? [`- Ustalenia: ${c.findings.map((f) => `\`${f}\``).join(', ')}`]
          : []),
        ...(c.needsFinding ? ['- **Brakuje ustalenia i działania naprawczego.**'] : []),
        ...c.against.map((n) => `- **Fakt wbrew odpowiedzi:** ${n}`),
        ...c.notes.map((n) => `- Uwaga programu: ${n}`),
      );
    }
  }

  p('## Załącznik 2: fakty z projektu');
  p(
    'Fakty pokazuje program, z plikiem i wierszem. Żaden fakt nie odpowiada sam na punkt kontrolny: ocenę daje człowiek.',
  );
  for (const f of r.facts) {
    p(`### ${f.label}`);
    if (!f.known) p(`${f.unreadable ? 'Nie odczytano' : 'Nie sprawdzono'}: ${f.missing ?? ''}.`);
    else if (f.entries.length === 0) p(`Program nic nie znalazł w ${f.source}.`);
    else
      p(
        ...f.entries.map((e) => `- ${e.text}${e.where !== undefined ? ` [${e.where}]` : ''}`),
        ...(f.more > 0 ? [`- ${f.moreText}`] : []),
      );
  }

  p('## Źródła i zastrzeżenia');
  p(...AUDIT_SOURCES.map((s) => `- ${s}`), `- ${FINGERPRINT_NOTE}`);
  return `${out.join('\n').trimEnd()}\n`;
}
