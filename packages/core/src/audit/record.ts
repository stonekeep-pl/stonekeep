/**
 * Writing down what a person said. Each function returns the audit with one more entry, stamped with the
 * role and the day. None of them judges the answer; they refuse only what would contradict the file
 * itself, such as "fulfilled" beside a corrective action that is not done.
 */
import { checkProse } from '../dpia/index.js';
import { StonekeepError } from '../errors.js';
import { controlById, type Control } from './controls.js';
import { UNKNOWN_STATE, stateId, stateOf, type ProjectEvidence } from './evidence.js';
import {
  RESULTS,
  RESULT_PL,
  findingNo,
  type AuditFile,
  type Result,
  type StoredAnswer,
} from './file.js';
import { closingHolds, coversOf, type AuditStatus } from './assess.js';

export interface Who {
  by: string;
  on: string;
}

const refuse = (message: string): never => {
  throw new StonekeepError('CONFIG', message);
};

function known(id: string): Control {
  return (
    controlById(id) ??
    refuse(`Nie ma punktu kontrolnego „${id}”. Lista punktów: stonekeep audyt punkty.`)
  );
}

/** The states of the facts of this point today, to be kept beside the answer. */
function seenNow(
  file: AuditFile,
  control: Control,
  evidence: ProjectEvidence,
): { seen: StoredAnswer['seen']; states: AuditFile['states'] } {
  const seen: StoredAnswer['seen'] = {};
  const states = { ...file.states };
  for (const key of control.facts) {
    const state = stateOf(evidence[key]);
    if (state === undefined) seen[key] = UNKNOWN_STATE;
    else {
      const id = stateId(state);
      seen[key] = id;
      states[id] = state;
    }
  }
  return { seen, states };
}

/**
 * A finding that was accepted or moved does not undo a closing that held until then: the closing is
 * carried to the new content. A change made beside the program is not carried and shows.
 */
function carryClosing(before: AuditFile, after: AuditFile): AuditFile {
  if (before.closed === undefined || !closingHolds(before)) return after;
  return { ...after, closed: { ...before.closed, covers: coversOf(after) } };
}

export interface AnswerInput {
  result: string | undefined;
  evidence?: string | undefined;
  note?: string | undefined;
}

export function answerControl(
  file: AuditFile,
  evidence: ProjectEvidence,
  controlId: string,
  input: AnswerInput,
  who: Who,
): AuditFile {
  const control = known(controlId);
  const result = (RESULTS as readonly string[]).includes(input.result ?? '')
    ? (input.result as Result)
    : refuse(`Wynik punktu: wpisz ${RESULTS.join(', ')}.`);
  const open = Object.entries(file.findings).filter(
    ([, f]) => f.control === control.id && f.done === undefined,
  );
  if ((result === 'spelnione' || result === 'nie-dotyczy') && open.length > 0)
    refuse(
      `Punkt „${control.id}” ma działanie naprawcze, którego nikt nie przyjął jako wykonane (${open.map(([id]) => id).join(', ')}). Działanie w toku nie poprawia wyniku: najpierw \`stonekeep audyt wykonano <ustalenie> --dowod "…" --role <rola>\`, potem ocena.`,
    );
  const proof =
    result === 'spelnione' || result === 'czesciowo'
      ? checkProse(input.evidence, 'dowód (--dowod): gdzie jest i co pokazuje')
      : input.evidence !== undefined
        ? checkProse(input.evidence, 'dowód (--dowod)')
        : undefined;
  const note =
    result === 'nie-dotyczy'
      ? checkProse(input.note, 'uzasadnienie, dlaczego punkt nie dotyczy firmy (--reason)')
      : input.note !== undefined
        ? checkProse(input.note, 'uwaga (--uwaga)')
        : undefined;
  const { seen, states } = seenNow(file, control, evidence);
  return {
    ...file,
    states,
    controls: {
      ...file.controls,
      [control.id]: {
        result,
        ...(proof !== undefined ? { evidence: proof } : {}),
        ...(note !== undefined ? { note } : {}),
        ...who,
        seen,
      },
    },
  };
}

/** The answer stays as it was; the person says it still holds for the project of today. */
export function confirmControl(
  file: AuditFile,
  evidence: ProjectEvidence,
  controlId: string,
  who: Who,
): AuditFile {
  const control = known(controlId);
  const answer = Object.hasOwn(file.controls, control.id) ? file.controls[control.id] : undefined;
  if (answer === undefined)
    return refuse(
      `Punkt „${control.id}” nie ma jeszcze odpowiedzi, więc nie ma czego potwierdzać: stonekeep audyt ocen ${control.id} …`,
    );
  if (answer.result === 'nie-dotyczy')
    refuse(
      `Punkt „${control.id}” ma wynik „nie dotyczy”. Takiej odpowiedzi nie potwierdza się razem z innymi: po zmianie w projekcie trzeba ją podać od nowa z uzasadnieniem: stonekeep audyt ocen ${control.id} nie-dotyczy --reason "…" --role <rola>`,
    );
  const { seen, states } = seenNow(file, control, evidence);
  return {
    ...file,
    states,
    controls: { ...file.controls, [control.id]: { ...answer, ...who, seen } },
  };
}

export interface FindingInput {
  text: string | undefined;
  action: string | undefined;
  owner: string;
  due: string;
}

export function addFinding(
  file: AuditFile,
  controlId: string,
  input: FindingInput,
  who: Who,
): { file: AuditFile; id: string } {
  const control = known(controlId);
  if (input.due < who.on)
    refuse(`Termin działania (${input.due}) już minął. Podaj dzień, który dopiero nadejdzie.`);
  const numbers = Object.keys(file.findings)
    .filter((id) => file.findings[id]?.control === control.id)
    .map(findingNo);
  const id = `${control.id}-${Math.max(0, ...numbers) + 1}`;
  return {
    id,
    file: {
      ...file,
      findings: {
        ...file.findings,
        [id]: {
          control: control.id,
          text: checkProse(input.text, 'opis tego, co stwierdzono'),
          action: checkProse(input.action, 'działanie naprawcze (--dzialanie)'),
          owner: input.owner,
          due: input.due,
          ...who,
          postponed: [],
        },
      },
    },
  };
}

function findingOf(file: AuditFile, id: string) {
  const finding = Object.hasOwn(file.findings, id) ? file.findings[id] : undefined;
  return (
    finding ??
    refuse(
      `Nie ma ustalenia „${id}”. Ustalenia: ${Object.keys(file.findings).join(', ') || 'żadnych'}.`,
    )
  );
}

/** A person accepts the action as done and says on what evidence. The result of the point stays. */
export function acceptFinding(
  file: AuditFile,
  id: string,
  evidence: string | undefined,
  who: Who,
): AuditFile {
  const finding = findingOf(file, id);
  if (finding.done !== undefined)
    refuse(
      `Ustalenie „${id}” jest już przyjęte jako wykonane (${finding.done.by}, ${finding.done.on}).`,
    );
  return carryClosing(file, {
    ...file,
    findings: {
      ...file.findings,
      [id]: {
        ...finding,
        done: {
          evidence: checkProse(evidence, 'dowód wykonania (--dowod): co zrobiono i gdzie to widać'),
          ...who,
        },
      },
    },
  });
}

export function postponeFinding(
  file: AuditFile,
  id: string,
  due: string,
  reason: string | undefined,
  who: Who,
): AuditFile {
  const finding = findingOf(file, id);
  if (finding.done !== undefined)
    refuse(`Ustalenie „${id}” jest już przyjęte jako wykonane; terminu się nie zmienia.`);
  if (due <= who.on) refuse(`Nowy termin (${due}) musi być dniem, który dopiero nadejdzie.`);
  if (due === finding.due) refuse(`Ustalenie „${id}” ma już termin ${due}.`);
  return carryClosing(file, {
    ...file,
    findings: {
      ...file.findings,
      [id]: {
        ...finding,
        due,
        postponed: [
          ...finding.postponed,
          {
            from: finding.due,
            reason: checkProse(reason, 'powód zmiany terminu (--reason)'),
            ...who,
          },
        ],
      },
    },
  });
}

/** The audit cannot be closed: the message lists what is missing. */
export class NotClosable extends Error {}

export function closeAudit(file: AuditFile, status: AuditStatus, who: Who): AuditFile {
  if (status.blockers.length > 0)
    throw new NotClosable(
      `Audytu nie można zakończyć. Zostało:\n${status.blockers.map((b) => `  - ${b}`).join('\n')}`,
    );
  // the day that passed belonged to the audit before this one
  const { review, ...rest } = file;
  const kept = status.reviewPassed
    ? rest
    : { ...rest, ...(review !== undefined ? { review } : {}) };
  return { ...kept, closed: { ...who, covers: coversOf(kept) } };
}

export function setReview(
  file: AuditFile,
  status: AuditStatus,
  until: string,
  who: Who,
): AuditFile {
  if (until <= who.on) refuse(`Dzień następnego audytu (${until}) musi dopiero nadejść.`);
  if (status.controls.some((c) => c.state === 'do-potwierdzenia'))
    refuse(
      'Dzień następnego audytu minął, a odpowiedzi sprzed tego dnia czekają na sprawdzenie. Nowy dzień ustawia się po ich potwierdzeniu albo ponownej ocenie i po `stonekeep audyt zakoncz`.',
    );
  return { ...file, review: { until, ...who } };
}

export const resultWord = (result: Result): string => RESULT_PL[result];
