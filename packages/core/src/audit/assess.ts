/**
 * The state of an audit today: which control points have an answer, which answers are older than the
 * project, which corrective actions are late. Nothing here judges an answer and nothing is counted into
 * a score. An audit is finished only when a person closed it and nothing is missing or out of date.
 */
import { dayProblem, dayProblemPl, newestDay, sameRole } from '../stamps.js';
import { isOfficerRole, type Control } from './controls.js';
import { coversOf, sortedEntries } from './covers.js';
import { UNKNOWN_STATE, diffState, type Evidence, type ProjectEvidence } from './evidence.js';
import {
  RESULT_PL,
  SEVERITIES,
  controlsOf,
  findingNo,
  type AuditFile,
  type Result,
  type StoredAnswer,
  type StoredFinding,
} from './file.js';

export type ItemState = 'ok' | 'brak' | 'nieaktualne' | 'do-potwierdzenia';

export const ITEM_STATE_PL: Readonly<Record<ItemState, string>> = {
  ok: 'aktualne',
  brak: 'brak odpowiedzi',
  nieaktualne: 'do ponownego przejrzenia',
  'do-potwierdzenia': 'do potwierdzenia',
};

export type FindingState = 'otwarte' | 'po-terminie' | 'wykonane';

export interface FindingStatus {
  id: string;
  finding: StoredFinding;
  state: FindingState;
  /** The role that carried the action out also accepted it as done. */
  selfAccepted: boolean;
}

export interface ControlStatus {
  control: Control;
  /** What the program shows for this point, in the order of the catalogue. */
  evidence: Evidence[];
  answer: StoredAnswer | undefined;
  state: ItemState;
  /** For `nieaktualne` and `do-potwierdzenia`: what changed. */
  why: string[];
  /** What the reader should know that makes nothing older. */
  notes: string[];
  findings: FindingStatus[];
  /** The result says something is wrong and no finding says what is done about it. */
  needsFinding: boolean;
  /** The point is about the data protection officer and the officer answered it. */
  officerJudgesSelf: boolean;
  /** Facts of the project that speak against the answer. The answer stays: a person decides. */
  against: string[];
  /**
   * The point has no answer of its own: the first point of its area was answered "nie dotyczy", and
   * that answers this one too. The name of that point.
   */
  inherited?: string | undefined;
}

/** What changed against the results of the last closing on an earlier state. Results only, no texts. */
export interface Comparison {
  base: { by: string; on: string };
  better: { control: Control; before: Result; now: Result }[];
  worse: { control: Control; before: Result; now: Result }[];
  /** The point had no result then: a new point, or one nobody had answered. */
  fresh: { control: Control; now: Result }[];
  /** To or from "nie dotyczy": neither better nor worse. */
  scope: { control: Control; before: Result; now: Result }[];
  same: number;
}

export type AuditState = 'nierozpoczety' | 'roboczy' | 'do-przejrzenia' | 'zakonczony';

export interface AuditStatus {
  today: string;
  state: AuditState;
  controls: ControlStatus[];
  findings: FindingStatus[];
  closed: { by: string; on: string } | undefined;
  /** A closing is in the file, but the answers or findings are not the ones it was given on. */
  closedOutdated: boolean;
  /** Days of entries that cannot be: after the day of the command, or an acceptance before its finding. */
  dateProblems: string[];
  /** Why the closing itself cannot stand: its day, or a role that does not decide for the controller. */
  closedWhy: string[];
  reviewUntil: string | undefined;
  reviewPassed: boolean;
  /** Kinds of facts the program could not look at, for want of a file. Not the same as "nothing found". */
  unchecked: Evidence[];
  /** Why the audit cannot be closed now. Empty: it can. */
  blockers: string[];
  comparison: Comparison | undefined;
}

/** The days a closing rests on: of every answer, finding and point of the firm. */
export const coveredDays = (file: AuditFile): string[] => [
  ...Object.values(file.controls).map((a) => a.on),
  ...Object.values(file.findings).map((f) => f.on),
  ...Object.values(file.own).map((o) => o.on),
];

/** What in the file carries a day that cannot be, seen from the day of the command. */
export function dateProblems(file: AuditFile, today: string): string[] {
  const out: string[] = [];
  const late = (what: string, day: string): void => {
    if (dayProblem(day, today) !== undefined)
      out.push(`${what}: ${dayProblemPl('after-today', day, today)}`);
  };
  for (const [id, f] of Object.entries(file.findings)) {
    late(`ustalenie ${id}`, f.on);
    for (const p of f.postponed) {
      late(`zmiana terminu ustalenia ${id}`, p.on);
      if (p.on < f.on)
        out.push(
          `zmiana terminu ustalenia ${id} ma datę ${p.on}, wcześniejszą niż samo ustalenie (${f.on})`,
        );
    }
    if (f.done !== undefined) {
      late(`przyjęcie wykonania ustalenia ${id}`, f.done.on);
      if (f.done.on < f.on)
        out.push(
          `przyjęcie wykonania ustalenia ${id} ma datę ${f.done.on}, wcześniejszą niż samo ustalenie (${f.on})`,
        );
    }
  }
  for (const [id, o] of Object.entries(file.own)) late(`punkt własny ${id}`, o.on);
  if (file.review !== undefined) late('dzień następnego audytu (wpis)', file.review.on);
  return out;
}

/** Why the closing in the file cannot stand as it is dated, or nothing. */
export function closingDayProblem(file: AuditFile, today: string): string | undefined {
  if (file.closed === undefined) return undefined;
  const newest = newestDay(coveredDays(file));
  const problem = dayProblem(file.closed.on, today, newest === undefined ? [] : [newest]);
  return problem === undefined
    ? undefined
    : `zakończenie: ${dayProblemPl(problem, file.closed.on, problem === 'after-today' ? today : (newest ?? ''))}`;
}

/** The results of every answered point, as a closing keeps them. */
export const resultsOf = (file: AuditFile): Record<string, Result> =>
  Object.fromEntries(Object.entries(file.controls).map(([id, a]) => [id, a.result]));

export const closingHolds = (file: AuditFile): boolean =>
  file.closed !== undefined &&
  file.closed.covers === coversOf(file) &&
  JSON.stringify(sortedEntries(file.closed.results)) ===
    JSON.stringify(sortedEntries(resultsOf(file)));

const RANK: Readonly<Record<Result, number>> = {
  spelnione: 3,
  czesciowo: 2,
  niespelnione: 1,
  'nie-dotyczy': 0,
};

const quoted = (values: readonly string[], limit = 3): string =>
  values
    .slice(0, limit)
    .map((v) => `„${v}”`)
    .join(', ') + (values.length > limit ? ` i jeszcze ${values.length - limit}` : '');

/**
 * Facts that speak against the answer. A fact answers no point, so nothing is changed and nothing is
 * refused: the person who answers is told, and so is the reader of the report.
 */
function factsAgainst(control: Control, result: Result, evidence: ProjectEvidence): string[] {
  const out: string[] = [];
  if (result === 'spelnione' || result === 'czesciowo')
    for (const spec of control.against ?? []) {
      const [key, sort] = spec.split(':') as [keyof ProjectEvidence, string | undefined];
      const e = evidence[key];
      const open = e.entries.filter(
        (x) =>
          x.gap !== undefined &&
          (sort === undefined || x.gap === sort) &&
          // "partly" admits that something is open, but not that the thing is not there at all
          (result === 'spelnione' || x.none === true),
      );
      if (open.length > 0)
        out.push(
          `wynik „${RESULT_PL[result]}”, a fakty z projektu (${e.label.toLowerCase()}) pokazują: ${quoted(open.map((x) => x.text))}`,
        );
    }
  if (result === 'nie-dotyczy')
    for (const spec of control.present ?? []) {
      const [key, mark] = spec.split(':') as [keyof ProjectEvidence, string | undefined];
      const e = evidence[key];
      const there = e.entries.filter(
        (x) => x.none !== true && (mark === undefined || x.mark === mark),
      );
      if (there.length > 0)
        out.push(
          `wynik „nie dotyczy”, a fakty z projektu (${e.label.toLowerCase()}) pokazują: ${quoted(there.map((x) => x.text))}`,
        );
    }
  return out;
}

function compare(file: AuditFile, controls: readonly ControlStatus[]): Comparison | undefined {
  // a closing that holds is today's audit: it is compared with the one before it
  const base = closingHolds(file) ? file.previous : (file.closed ?? file.previous);
  if (base === undefined) return undefined;
  const out: Comparison = {
    base: { by: base.by, on: base.on },
    better: [],
    worse: [],
    fresh: [],
    scope: [],
    same: 0,
  };
  for (const { control, answer, inherited } of controls) {
    // an answer taken from the first point of the area is counted there, once
    if (answer === undefined || inherited !== undefined) continue;
    const before = Object.hasOwn(base.results, control.id) ? base.results[control.id] : undefined;
    const now = answer.result;
    if (before === undefined) out.fresh.push({ control, now });
    else if (before === now) out.same += 1;
    else if (before === 'nie-dotyczy' || now === 'nie-dotyczy')
      out.scope.push({ control, before, now });
    else (RANK[now] > RANK[before] ? out.better : out.worse).push({ control, before, now });
  }
  return out;
}

export function findingStatuses(file: AuditFile, today: string): FindingStatus[] {
  const order = new Map(controlsOf(file).map((c, i) => [c.id, i]));
  return Object.entries(file.findings)
    .sort(
      ([a, x], [b, y]) =>
        (order.get(x.control) ?? 0) - (order.get(y.control) ?? 0) || findingNo(a) - findingNo(b),
    )
    .map(([id, finding]) => ({
      id,
      finding,
      state:
        finding.done !== undefined ? 'wykonane' : finding.due < today ? 'po-terminie' : 'otwarte',
      selfAccepted: finding.done !== undefined && sameRole(finding.done.by, finding.owner),
    }));
}

const several = (ids: readonly string[], limit = 5): string =>
  ids.slice(0, limit).join(', ') + (ids.length > limit ? ` i jeszcze ${ids.length - limit}` : '');

export function assessAudit(
  file: AuditFile,
  evidence: ProjectEvidence,
  today: string,
  /** The role that decides for the controller, as the record of processing names it. */
  decisionRole?: string,
): AuditStatus {
  const findings = findingStatuses(file, today);
  const reviewUntil = file.review?.until;
  const reviewPassed = reviewUntil !== undefined && reviewUntil < today;

  const all = controlsOf(file);
  const answerOf = (id: string): StoredAnswer | undefined =>
    Object.hasOwn(file.controls, id) ? file.controls[id] : undefined;
  const controls = all.map((control): ControlStatus => {
    const shown = control.facts.map((key) => evidence[key]);
    const answer = answerOf(control.id);
    const own = findings.filter((f) => f.finding.control === control.id);
    if (answer === undefined) {
      const gate =
        control.gate === true
          ? undefined
          : all.find((c) => c.gate === true && c.area === control.area);
      const scope = gate === undefined ? undefined : answerOf(gate.id);
      const empty = {
        control,
        evidence: shown,
        why: [],
        notes: [],
        findings: own,
        needsFinding: false,
        officerJudgesSelf: false,
        against: [],
      };
      // the area is not about this firm: said once, at its first point, by a person with a reason
      if (gate !== undefined && scope?.result === 'nie-dotyczy' && own.length === 0)
        return {
          ...empty,
          answer: {
            result: 'nie-dotyczy',
            ...(scope.note !== undefined ? { note: scope.note } : {}),
            by: scope.by,
            on: scope.on,
            seen: {},
          },
          state: 'ok',
          inherited: gate.id,
        };
      return { ...empty, answer, state: 'brak' };
    }
    const why: string[] = [];
    const notes: string[] = [];
    if (dayProblem(answer.on, today) !== undefined)
      why.push(dayProblemPl('after-today', answer.on, today));
    for (const e of shown) {
      const ref = answer.seen[e.key];
      const before = ref === undefined || ref === UNKNOWN_STATE ? undefined : file.states[ref];
      const diff = diffState(before, e);
      why.push(...diff.changes);
      notes.push(...diff.notes);
    }
    let state: ItemState = why.length > 0 ? 'nieaktualne' : 'ok';
    if (why.length === 0 && reviewUntil !== undefined && reviewPassed && answer.on <= reviewUntil) {
      state = 'do-potwierdzenia';
      why.push(
        `minął dzień następnego audytu (${reviewUntil}); odpowiedź z dnia ${answer.on} trzeba sprawdzić jeszcze raz`,
      );
    }
    const wrong = answer.result === 'czesciowo' || answer.result === 'niespelnione';
    if (wrong && own.length > 0 && own.every((f) => f.state === 'wykonane'))
      notes.push(
        `wszystkie działania naprawcze są przyjęte jako wykonane, a wynik punktu to nadal „${RESULT_PL[answer.result]}”: wykonane działanie nie zmienia wyniku samo, punkt ocenia się ponownie`,
      );
    const officerJudgesSelf = control.aboutOfficer === true && isOfficerRole(answer.by);
    if (officerJudgesSelf)
      notes.push(
        `punkt o inspektorze ochrony danych ocenił sam inspektor (${answer.by}): to ocena własnej pozycji (art. 38 ust. 6 RODO o konflikcie interesów); punkt powinna ocenić inna rola`,
      );
    return {
      control,
      evidence: shown,
      answer,
      state,
      why,
      notes,
      findings: own,
      needsFinding: wrong && own.length === 0,
      officerJudgesSelf,
      against: factsAgainst(control, answer.result, evidence),
    };
  });
  const days = dateProblems(file, today);
  // a closing that no longer fits its answers says so already; its day matters while it still fits
  const closingDay = closingHolds(file) ? closingDayProblem(file, today) : undefined;

  const missing = controls.filter((c) => c.state === 'brak').map((c) => c.control.id);
  const ahead = controls
    .filter((c) => c.answer !== undefined && dayProblem(c.answer.on, today) !== undefined)
    .map((c) => c.control.id);
  const old = controls
    .filter((c) => c.state === 'nieaktualne' && !ahead.includes(c.control.id))
    .map((c) => c.control.id);
  const again = controls.filter((c) => c.state === 'do-potwierdzenia').map((c) => c.control.id);
  const bare = controls.filter((c) => c.needsFinding).map((c) => c.control.id);
  const blockers: string[] = [];
  if (missing.length > 0)
    blockers.push(`punkty bez odpowiedzi (${missing.length}): ${several(missing)}`);
  if (old.length > 0)
    blockers.push(
      `odpowiedzi starsze niż projekt (${old.length}): ${several(old)}; szczegóły: stonekeep audyt sprawdz`,
    );
  if (ahead.length > 0)
    blockers.push(
      `odpowiedzi z datą późniejszą niż dzień polecenia (${ahead.length}): ${several(ahead)}; taką odpowiedź potwierdza się dzisiejszą datą: stonekeep audyt potwierdz <punkt> --role <rola>`,
    );
  if (again.length > 0)
    blockers.push(
      `odpowiedzi sprzed dnia następnego audytu, do potwierdzenia (${again.length}): ${several(again)}`,
    );
  if (bare.length > 0)
    blockers.push(
      `punkty z wynikiem „częściowo” albo „niespełnione” bez ustalenia i działania naprawczego (${bare.length}): ${several(bare)}`,
    );

  if (days.length > 0)
    blockers.push(
      `daty wpisów, które nie mogą być prawdziwe (${days.length}): ${days.slice(0, 3).join('; ')}${days.length > 3 ? ` i jeszcze ${days.length - 3}` : ''}. Takich wpisów polecenia nie zapisują: popraw plik albo przywróć go z repozytorium`,
    );

  const closedWhy = closingDay === undefined ? [] : [closingDay];
  if (
    file.closed !== undefined &&
    decisionRole !== undefined &&
    !sameRole(file.closed.by, decisionRole)
  )
    closedWhy.push(
      `zakończenie zapisała rola „${file.closed.by}”, a w imieniu administratora decyduje „${decisionRole}” (stonekeep.ropa.yaml, controller.decisionRole)`,
    );
  const closedOutdated = file.closed !== undefined && (!closingHolds(file) || closedWhy.length > 0);
  const started = Object.keys(file.controls).length > 0 || findings.length > 0;
  const state: AuditState = !started
    ? 'nierozpoczety'
    : old.length > 0 || again.length > 0 || closedOutdated || days.length > 0
      ? 'do-przejrzenia'
      : file.closed !== undefined && blockers.length === 0
        ? 'zakonczony'
        : 'roboczy';

  const seen = new Set<string>();
  const unchecked: Evidence[] = [];
  for (const c of controls)
    for (const e of c.evidence)
      if (!e.known && !seen.has(e.key)) {
        seen.add(e.key);
        unchecked.push(e);
      }

  return {
    today,
    state,
    controls,
    findings,
    closed: file.closed === undefined ? undefined : { by: file.closed.by, on: file.closed.on },
    closedOutdated,
    dateProblems: days,
    closedWhy,
    reviewUntil,
    reviewPassed,
    unchecked,
    blockers,
    comparison: compare(file, controls),
  };
}

/** Findings as a reader wants them: late first, then by weight, then by deadline. */
export const byUrgency = (x: FindingStatus, y: FindingStatus): number => {
  const rank: Record<FindingState, number> = { 'po-terminie': 0, otwarte: 1, wykonane: 2 };
  return (
    rank[x.state] - rank[y.state] ||
    SEVERITIES.indexOf(x.finding.severity) - SEVERITIES.indexOf(y.finding.severity) ||
    x.finding.due.localeCompare(y.finding.due)
  );
};

/** `1 działanie naprawcze jest po terminie`, `2 działania naprawcze są po terminie`. */
export function lateWords(count: number): string {
  const few = count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14);
  return count === 1
    ? '1 działanie naprawcze jest po terminie'
    : few
      ? `${count} działania naprawcze są po terminie`
      : `${count} działań naprawczych jest po terminie`;
}

/** The state in words. A finished audit with a late action says so in the same breath. */
export function auditStateText(status: AuditStatus): string {
  const late = status.findings.filter((f) => f.state === 'po-terminie').length;
  return status.state === 'zakonczony' && late > 0
    ? `zakończony, ale ${lateWords(late)}`
    : AUDIT_STATE_PL[status.state];
}

export const AUDIT_STATE_PL: Readonly<Record<AuditState, string>> = {
  nierozpoczety: 'nie rozpoczęto',
  roboczy: 'wersja robocza: czegoś brakuje',
  'do-przejrzenia': 'do ponownego przejrzenia',
  zakonczony: 'zakończony, aktualny',
};
