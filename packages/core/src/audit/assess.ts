/**
 * The state of an audit today: which control points have an answer, which answers are older than the
 * project, which corrective actions are late. Nothing here judges an answer and nothing is counted into
 * a score. An audit is finished only when a person closed it and nothing is missing or out of date.
 */
import { createHash } from 'node:crypto';
import { compareStrings } from '../text.js';
import { CONTROLS, type Control } from './controls.js';
import { UNKNOWN_STATE, diffState, type Evidence, type ProjectEvidence } from './evidence.js';
import {
  RESULT_PL,
  findingNo,
  type AuditFile,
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
  reviewUntil: string | undefined;
  reviewPassed: boolean;
  /** Kinds of facts the program could not look at, for want of a file. Not the same as "nothing found". */
  unchecked: Evidence[];
  /** Why the audit cannot be closed now. Empty: it can. */
  blockers: string[];
}

const hash12 = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);

const sortedEntries = <T>(record: Readonly<Record<string, T>>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => compareStrings(a, b));

/**
 * What a closing was given on: every answer and every finding with its author, day, deadline and state.
 * It is a fingerprint and no signature: it shows a change made beside the program, not who made it.
 */
export const coversOf = (file: AuditFile): string =>
  hash12([
    sortedEntries(file.controls).map(([id, a]) => [
      id,
      a.result,
      a.evidence ?? null,
      a.note ?? null,
      a.by,
      a.on,
      sortedEntries(a.seen),
    ]),
    sortedEntries(file.findings).map(([id, f]) => [
      id,
      f.control,
      f.text,
      f.action,
      f.owner,
      f.due,
      f.by,
      f.on,
      f.postponed.map((p) => [p.from, p.reason, p.by, p.on]),
      f.done === undefined ? null : [f.done.evidence, f.done.by, f.done.on],
    ]),
  ]);

export const closingHolds = (file: AuditFile): boolean =>
  file.closed !== undefined && file.closed.covers === coversOf(file);

export function findingStatuses(file: AuditFile, today: string): FindingStatus[] {
  const order = new Map(CONTROLS.map((c, i) => [c.id, i]));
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
      selfAccepted: finding.done !== undefined && finding.done.by === finding.owner,
    }));
}

const several = (ids: readonly string[], limit = 5): string =>
  ids.slice(0, limit).join(', ') + (ids.length > limit ? ` i jeszcze ${ids.length - limit}` : '');

export function assessAudit(
  file: AuditFile,
  evidence: ProjectEvidence,
  today: string,
): AuditStatus {
  const findings = findingStatuses(file, today);
  const reviewUntil = file.review?.until;
  const reviewPassed = reviewUntil !== undefined && reviewUntil < today;

  const controls = CONTROLS.map((control): ControlStatus => {
    const shown = control.facts.map((key) => evidence[key]);
    const answer = Object.hasOwn(file.controls, control.id) ? file.controls[control.id] : undefined;
    const own = findings.filter((f) => f.finding.control === control.id);
    if (answer === undefined)
      return {
        control,
        evidence: shown,
        answer,
        state: 'brak',
        why: [],
        notes: [],
        findings: own,
        needsFinding: false,
      };
    const why: string[] = [];
    const notes: string[] = [];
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
    return {
      control,
      evidence: shown,
      answer,
      state,
      why,
      notes,
      findings: own,
      needsFinding: wrong && own.length === 0,
    };
  });

  const missing = controls.filter((c) => c.state === 'brak').map((c) => c.control.id);
  const old = controls.filter((c) => c.state === 'nieaktualne').map((c) => c.control.id);
  const again = controls.filter((c) => c.state === 'do-potwierdzenia').map((c) => c.control.id);
  const bare = controls.filter((c) => c.needsFinding).map((c) => c.control.id);
  const blockers: string[] = [];
  if (missing.length > 0)
    blockers.push(`punkty bez odpowiedzi (${missing.length}): ${several(missing)}`);
  if (old.length > 0)
    blockers.push(
      `odpowiedzi starsze niż projekt (${old.length}): ${several(old)}; szczegóły: stonekeep audyt sprawdz`,
    );
  if (again.length > 0)
    blockers.push(
      `odpowiedzi sprzed dnia następnego audytu, do potwierdzenia (${again.length}): ${several(again)}`,
    );
  if (bare.length > 0)
    blockers.push(
      `punkty z wynikiem „częściowo” albo „niespełnione” bez ustalenia i działania naprawczego (${bare.length}): ${several(bare)}`,
    );

  const closedOutdated = file.closed !== undefined && !closingHolds(file);
  const started = Object.keys(file.controls).length > 0 || findings.length > 0;
  const state: AuditState = !started
    ? 'nierozpoczety'
    : old.length > 0 || again.length > 0 || closedOutdated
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
    reviewUntil,
    reviewPassed,
    unchecked,
    blockers,
  };
}

export const AUDIT_STATE_PL: Readonly<Record<AuditState, string>> = {
  nierozpoczety: 'nie rozpoczęto',
  roboczy: 'wersja robocza: czegoś brakuje',
  'do-przejrzenia': 'do ponownego przejrzenia',
  zakonczony: 'zakończony, aktualny',
};
