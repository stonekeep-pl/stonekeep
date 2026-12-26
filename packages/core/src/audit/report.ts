/**
 * The report of an audit as a model, and its Markdown. The order is the reader's: one screen that says
 * what is open, what is late and who audited; then the findings; then every control point as an annex.
 *
 * The report gives no score and no share of anything, and it never says that the firm complies. It says
 * what people answered, on which facts, and what is still to do.
 */
import { AREAS, CONTROLS, KIND_PL, type ControlKind } from './controls.js';
import type { Evidence, EvidenceEntry } from './evidence.js';
import { RESULT_PL, type Result } from './file.js';
import type { AuditState, AuditStatus, FindingState, ItemState } from './assess.js';

export const AUDIT_DISCLAIMER =
  'Stonekeep nie certyfikuje i nie poświadcza zgodności z przepisami. Ten raport zapisuje, co ludzie odpowiedzieli na punkty kontrolne i na jakich faktach z projektu. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny, dowody i ustalenia wpisali ludzie w pliku stonekeep.audyt.yaml. Program nie sprawdza, czy wskazany dowód istnieje ani czy ocena jest słuszna. To nie jest porada prawna.';

export const AUDIT_SOURCES: readonly string[] = [
  'Rozporządzenie (UE) 2016/679 (RODO), tekst polski z Dz. Urz. UE L 119 z 4.5.2016. Każdy punkt kontrolny podaje przepis, z którego pochodzi.',
  'Punkty oznaczone jako dobra praktyka nie są obowiązkiem z rozporządzenia.',
  'Lista punktów jest wyborem dla małej firmy, która prowadzi sklep internetowy albo tworzy oprogramowanie. Nie obejmuje przepisów innych niż RODO.',
];

export const FINGERPRINT_NOTE =
  'Zakończenie audytu ma w pliku odcisk odpowiedzi i ustaleń. Odcisk nie jest podpisem: pokazuje, że plik zmieniono obok programu, a nie kto to zrobił. Kto i kiedy pisał, mówi historia repozytorium.';

export interface ReportLine {
  label: string;
  value: string;
}

export interface ReportFinding {
  id: string;
  control: string;
  question: string;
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
  missing: string | undefined;
  entries: EvidenceEntry[];
  /** Entries that were left out of the report. */
  more: number;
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
}

export interface AuditReport {
  title: string;
  controller: string | undefined;
  asOf: string;
  state: AuditState;
  stateWord: string;
  stateLead: string;
  summary: ReportLine[];
  /** Who assessed, who wrote findings, who accepted actions; said openly when it is one role. */
  roles: string;
  findings: ReportFinding[];
  outdated: { id: string; question: string; state: ItemState; why: string[] }[];
  unanswered: { id: string; question: string }[];
  unchecked: { label: string; missing: string }[];
  areas: { title: string; controls: ReportControl[] }[];
  facts: ReportFacts[];
}

const FINDING_WORD: Readonly<Record<FindingState, string>> = {
  otwarte: 'w toku',
  'po-terminie': 'po terminie',
  wykonane: 'przyjęte jako wykonane',
};

const STATE_WORD: Readonly<Record<AuditState, string>> = {
  nierozpoczety: 'Nie rozpoczęto',
  roboczy: 'Wersja robocza',
  'do-przejrzenia': 'Do ponownego przejrzenia',
  zakonczony: 'Audyt zakończony',
};

const FACT_LIMIT = 60;
const uniq = (values: readonly string[]): string[] => [...new Set(values)];

/** `nie sprawdzono` is not `nic nie znaleziono`: the first means the program had no file to look at. */
export function factsWord(e: Evidence): string {
  if (!e.known) return `${e.label}: nie sprawdzono (${e.missing ?? 'brak pliku'})`;
  if (e.entries.length === 0) return `${e.label}: program nic nie znalazł w ${e.source}`;
  return `${e.label}: ${e.entries.length}`;
}

function rolesSentence(status: AuditStatus): string {
  const answers = uniq(status.controls.flatMap((c) => (c.answer ? [c.answer.by] : [])));
  const wrote = uniq(status.findings.map((f) => f.finding.by));
  const accepted = uniq(
    status.findings.flatMap((f) => (f.finding.done ? [f.finding.done.by] : [])),
  );
  const closing = status.closed?.by;
  const all = uniq([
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
  if (closing !== undefined && answers.length === 1 && answers[0] === closing)
    parts.push('Audyt zakończyła rola, która sama oceniła wszystkie punkty.');
  return parts.join(' ');
}

export function buildAuditReport(status: AuditStatus, controller: string | undefined): AuditReport {
  const byId = new Map(CONTROLS.map((c) => [c.id, c]));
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
  const who = uniq(answered.map((c) => c.answer?.by ?? ''));
  const audited =
    answered.length === 0
      ? 'nikt jeszcze nie odpowiedział na żaden punkt'
      : `${who.join(', ')}; odpowiedzi z ${days[0] === days[days.length - 1] ? `dnia ${days[0] ?? ''}` : `dni od ${days[0] ?? ''} do ${days[days.length - 1] ?? ''}`}` +
        (status.closed !== undefined
          ? `; zakończenie: ${status.closed.by}, ${status.closed.on}${status.closedOutdated ? ' (do potwierdzenia)' : ''}`
          : '; audytu nikt nie zakończył');

  const tables = status.controls.flatMap((c) => c.evidence).find((e) => e.key === 'tabele');
  const outside =
    tables === undefined || !tables.known
      ? `nie sprawdzono (${tables?.missing ?? 'brak mapy danych'})`
      : (() => {
          const names = tables.entries
            .filter((e) => e.text.endsWith('bez czynności w rejestrze'))
            .map((e) => e.text.slice(0, e.text.indexOf(':')));
          return names.length === 0
            ? 'program nie znalazł żadnej'
            : `${names.length}: ${names.join(', ')}`;
        })();

  const openParts = [
    missing.length > 0 ? `punkty bez odpowiedzi: ${missing.length}` : '',
    old.length > 0 ? `odpowiedzi do ponownego przejrzenia: ${old.length}` : '',
    bare.length > 0 ? `punkty bez ustalenia i działania: ${bare.length}` : '',
    status.closedOutdated ? 'zakończenie do potwierdzenia' : '',
  ].filter(Boolean);

  const lead: Record<AuditState, string> = {
    nierozpoczety: 'Nikt nie odpowiedział jeszcze na żaden punkt kontrolny.',
    roboczy: `Audyt nie jest zakończony. ${
      status.blockers.length > 0
        ? 'Brakuje odpowiedzi albo ustaleń.'
        : 'Każdy punkt ma aktualną odpowiedź; brakuje decyzji o zakończeniu (stonekeep audyt zakoncz).'
    }`,
    'do-przejrzenia':
      old.length > 0
        ? 'Projekt zmienił się po odpowiedziach albo minął dzień następnego audytu. Wymienione niżej odpowiedzi trzeba przejrzeć jeszcze raz; do tego czasu audyt nie jest zakończony.'
        : 'Po zakończeniu audytu zmieniono odpowiedzi albo ustalenia. Zakończenie wymaga potwierdzenia; do tego czasu audyt nie jest zakończony.',
    zakonczony:
      `Każdy punkt ma odpowiedź, która dotyczy obecnego stanu projektu. Zakończenie: ${status.closed?.by ?? ''}, ${status.closed?.on ?? ''}.` +
      (late.length > 0 ? ` Działania naprawcze po terminie: ${late.length}.` : '') +
      ' To nie jest stwierdzenie, że firma spełnia wymagania: wyniki punktów są niżej.',
  };

  const summary: ReportLine[] = [
    { label: 'Co jest otwarte', value: openParts.length > 0 ? openParts.join('; ') : 'nic' },
    {
      label: 'Działania naprawcze',
      value:
        status.findings.length === 0
          ? 'nie zapisano żadnego ustalenia'
          : `w toku ${open.length - late.length}, po terminie ${late.length}, przyjęte jako wykonane ${done.length}` +
            (next !== undefined ? `; najbliższy termin ${next.finding.due}` : ''),
    },
    {
      label: 'Po terminie',
      value:
        late.length === 0
          ? 'żadne'
          : late
              .map((f) => `${f.id} (termin ${f.finding.due}, odpowiada: ${f.finding.owner})`)
              .join('; '),
    },
    {
      label: 'Punkty kontrolne',
      value: `${status.controls.length}; niespełnione ${count('niespelnione')}, częściowo ${count('czesciowo')}, nie dotyczy ${count('nie-dotyczy')}, bez odpowiedzi ${missing.length}`,
    },
    { label: 'Kto audytował i kiedy', value: audited },
    { label: 'Podział ról', value: rolesSentence(status) },
    { label: 'Tabele z danymi osobowymi poza rejestrem', value: outside },
    {
      label: 'Czego program nie sprawdził',
      value:
        status.unchecked.length === 0
          ? 'miał wszystkie pliki, z których bierze fakty'
          : status.unchecked.map((e) => e.label.toLowerCase()).join('; '),
    },
    {
      label: 'Następny audyt',
      value:
        status.reviewUntil === undefined
          ? 'nie ustawiono dnia (stonekeep audyt przeglad --do <data>)'
          : `do ${status.reviewUntil}${status.reviewPassed ? ', termin minął' : ''}`,
    },
  ];

  const rank: Record<FindingState, number> = { 'po-terminie': 0, otwarte: 1, wykonane: 2 };
  const findings = [...status.findings]
    .sort((x, y) => rank[x.state] - rank[y.state] || x.finding.due.localeCompare(y.finding.due))
    .map((f): ReportFinding => ({
      id: f.id,
      control: f.finding.control,
      question: byId.get(f.finding.control)?.question ?? '',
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
    }));

  const usedKeys = new Map<string, Evidence>();
  for (const c of status.controls) for (const e of c.evidence) usedKeys.set(e.key, e);

  return {
    title: 'Audyt ochrony danych osobowych',
    controller,
    asOf: status.today,
    state: status.state,
    stateWord: STATE_WORD[status.state],
    stateLead: lead[status.state],
    summary,
    roles: rolesSentence(status),
    findings,
    outdated: old.map((c) => ({
      id: c.control.id,
      question: c.control.question,
      state: c.state,
      why: c.why,
    })),
    unanswered: missing.map((c) => ({ id: c.control.id, question: c.control.question })),
    unchecked: status.unchecked.map((e) => ({ label: e.label, missing: e.missing ?? '' })),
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
        })),
    })),
    facts: [...usedKeys.values()].map((e) => ({
      key: e.key,
      label: e.label,
      source: e.source,
      known: e.known,
      missing: e.missing,
      entries: e.entries.slice(0, FACT_LIMIT),
      more: Math.max(0, e.entries.length - FACT_LIMIT),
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
  p(`**${r.stateWord}.** ${r.stateLead}`);
  p(`> ${AUDIT_DISCLAIMER}`);

  p('## W skrócie');
  p(...r.summary.map((l) => `- **${l.label}:** ${l.value}`));

  p('## Ustalenia i działania naprawcze');
  if (r.findings.length === 0) p('Nie zapisano żadnego ustalenia.');
  else {
    p(
      '| Ustalenie | Co stwierdzono | Działanie naprawcze | Odpowiada | Termin | Stan |',
      '| --- | --- | --- | --- | --- | --- |',
      ...r.findings.map(
        (f) =>
          `| \`${f.id}\` | ${cell(f.text)} *(${cell(f.by)}, ${f.on})* | ${cell(f.action)} | ${cell(f.owner)} | ${f.due}${f.postponed > 0 ? ` (przesunięty ${f.postponed} ${f.postponed === 1 ? 'raz' : 'razy'})` : ''} | ${f.state === 'po-terminie' ? '**PO TERMINIE**' : f.stateWord}${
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
      '„Nie sprawdzono” znaczy, że program nie miał pliku, z którego bierze fakty. To nie to samo, co „nic nie znaleziono”.',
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
        `- Wynik: **${c.resultWord}**${mark !== '' && c.state !== 'brak' ? ` **[${mark}]**` : ''}${c.by !== undefined ? ` *(${c.by}, ${c.on ?? ''})*` : ''}`,
        ...(c.evidence !== undefined ? [`- Dowód wskazany przez człowieka: ${c.evidence}`] : []),
        ...(c.note !== undefined
          ? [`- ${c.result === 'nie-dotyczy' ? 'Uzasadnienie' : 'Uwaga'}: ${c.note}`]
          : []),
        ...(c.facts.length > 0 ? [`- Fakty z projektu: ${c.facts.join('; ')}`] : []),
        ...(c.findings.length > 0
          ? [`- Ustalenia: ${c.findings.map((f) => `\`${f}\``).join(', ')}`]
          : []),
        ...(c.needsFinding ? ['- **Brakuje ustalenia i działania naprawczego.**'] : []),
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
    if (!f.known) p(`Nie sprawdzono: ${f.missing ?? ''}.`);
    else if (f.entries.length === 0) p(`Program nic nie znalazł w ${f.source}.`);
    else
      p(
        ...f.entries.map((e) => `- ${e.text}${e.where !== undefined ? ` [${e.where}]` : ''}`),
        ...(f.more > 0 ? [`- i jeszcze ${f.more}`] : []),
      );
  }

  p('## Źródła i zastrzeżenia');
  p(...AUDIT_SOURCES.map((s) => `- ${s}`), `- ${FINGERPRINT_NOTE}`);
  return `${out.join('\n').trimEnd()}\n`;
}
