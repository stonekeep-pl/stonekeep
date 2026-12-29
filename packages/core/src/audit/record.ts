/**
 * Writing down what a person said. Each function returns the audit with one more entry, stamped with the
 * role and the day. None of them judges the answer; they refuse only what would contradict the file
 * itself, such as "fulfilled" beside a corrective action that is not done.
 */
import { checkProse as checkDpiaProse } from '../dpia/index.js';
import { StonekeepError } from '../errors.js';
import { dayProblemPl, isOfficerRole, newestDay, sameRole } from '../stamps.js';
import { CONTROLS, OWN_PREFIX, type Control } from './controls.js';
import { UNKNOWN_STATE, stateId, stateOf, type ProjectEvidence } from './evidence.js';
import {
  MAILBOX_NAME,
  RESULTS,
  RESULT_PL,
  SEVERITIES,
  SEVERITY_PL,
  controlIn,
  findingNo,
  type Severity,
  type AuditFile,
  type Result,
  type StoredAnswer,
} from './file.js';
import { closingHolds, coveredDays, resultsOf, type AuditStatus } from './assess.js';
import { coversOf } from './covers.js';

export interface Who {
  by: string;
  on: string;
}

const refuse = (message: string): never => {
  throw new StonekeepError('CONFIG', message);
};

/** The shortest text that can say where something is and what it shows. */
export const SHORTEST_TEXT = 10;

/**
 * A text of a person for the file, by the rules of `stonekeep dpia` and two of this command: a name of
 * an inbox such as "rodo@" is no address and passes, and one letter is no evidence and no reason.
 */
export function checkProse(value: string | undefined, what: string): string {
  const text = (value ?? '').trim();
  // "@" that no domain follows names a mailbox, not a person
  checkDpiaProse(text.replace(MAILBOX_NAME, ' '), what);
  if (text.length < SHORTEST_TEXT)
    refuse(
      `${what}: „${text}” to za mało, żeby ktoś inny wiedział, o co chodzi. Napisz pełnym zdaniem, co najmniej ${SHORTEST_TEXT} znaków.`,
    );
  return text;
}

function known(file: AuditFile, id: string): Control {
  return (
    controlIn(file, id) ??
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
  const closed = before.closed;
  return { ...after, closed: { ...closed, covers: coversOf({ ...after, closed }) } };
}

/** An entry about a finding is not older than the finding. */
function notBefore(what: string, who: Who, id: string, on: string): void {
  if (who.on < on)
    refuse(
      `${what} ustalenia „${id}” nie może mieć daty ${who.on}: ustalenie zapisano ${on}. Wpis nie może być starszy niż to, czego dotyczy.`,
    );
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
  const control = known(file, controlId);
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
  const control = known(file, controlId);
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
  /** `duza`, `srednia` or `mala`: a person says it, there is no default. */
  severity: string | undefined;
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
  const control = known(file, controlId);
  if (input.due < who.on)
    refuse(`Termin działania (${input.due}) już minął. Podaj dzień, który dopiero nadejdzie.`);
  const severity = (SEVERITIES as readonly string[]).includes(input.severity ?? '')
    ? (input.severity as Severity)
    : refuse(
        `Waga ustalenia (--waga): wpisz ${SEVERITIES.join(', ')} (${SEVERITIES.map((x) => SEVERITY_PL[x]).join(', ')}). Program jej nie zgaduje.`,
      );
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
          severity,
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
  notBefore('Przyjęcie wykonania', who, id, finding.on);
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
  notBefore('Zmiana terminu', who, id, finding.on);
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

/**
 * `decides`: the role that decides for the controller, from the record of processing (the entry that
 * `stonekeep dpia decyduje` writes). `null`: there is no record to name it. Closing is a decision of the
 * controller, so it is taken in that role and in no other.
 */
export function closeAudit(
  file: AuditFile,
  status: AuditStatus,
  who: Who,
  decides?: string | null,
): AuditFile {
  if (decides === undefined)
    refuse(
      'Rejestr czynności nie mówi jeszcze, która rola decyduje w imieniu administratora, a zakończenie audytu to decyzja administratora. Zapisz to raz: stonekeep dpia decyduje "<rola>"',
    );
  else if (decides !== null && !sameRole(decides, who.by))
    refuse(
      `Audyt zamyka rola, która decyduje w imieniu administratora: „${decides}” (stonekeep.ropa.yaml, controller.decisionRole), a nie „${who.by}”.${isOfficerRole(who.by) ? ' Inspektor ochrony danych doradza i monitoruje (art. 39 ust. 1 lit. b RODO); o zakończeniu decyduje administrator.' : ''}`,
    );
  if (status.blockers.length > 0)
    throw new NotClosable(
      `Audytu nie można zakończyć. Zostało:\n${status.blockers.map((b) => `  - ${b}`).join('\n')}`,
    );
  // a closing is a decision about the answers: it cannot carry a day before the newest of them
  const newest = newestDay(coveredDays(file));
  if (newest !== undefined && who.on < newest)
    refuse(
      `Zakończenie: ${dayProblemPl('before-covered', who.on, newest)}. Audytu nie zamyka się z datą wcześniejszą niż odpowiedzi i ustalenia, które obejmuje.`,
    );
  // the day that passed belonged to the audit before this one
  const { review, ...rest } = file;
  const kept = status.reviewPassed
    ? rest
    : { ...rest, ...(review !== undefined ? { review } : {}) };
  // the closing before this one, when it was given on an earlier day, is what this audit is compared with
  const earlier =
    file.closed !== undefined && file.closed.on < who.on
      ? { by: file.closed.by, on: file.closed.on, results: file.closed.results }
      : file.previous;
  const next = { ...kept, ...(earlier !== undefined ? { previous: earlier } : {}) };
  // one role, one spelling: the closing carries the role as the record of processing writes it
  const signed = { ...who, by: typeof decides === 'string' ? decides : who.by };
  return {
    ...next,
    closed: { ...signed, covers: coversOf({ ...next, closed: signed }), results: resultsOf(next) },
  };
}

export interface OwnInput {
  question: string | undefined;
  why: string | undefined;
  source: string | undefined;
}

const oneLine = (value: string | undefined, what: string, max: number): string => {
  const text = checkDpiaProse(value, what).replace(/\s+/g, ' ');
  if (text.length > max) refuse(`${what}: najwyżej ${max} znaków.`);
  return text;
};

/** A point of the firm's own. From then on it is asked, answered and closed like any other. */
export function addOwnPoint(
  file: AuditFile,
  name: string,
  input: OwnInput,
  who: Who,
): { file: AuditFile; id: string } {
  const slug = name.startsWith(OWN_PREFIX) ? name.slice(OWN_PREFIX.length) : name;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 50)
    refuse(
      'Nazwa punktu własnego: małe litery bez polskich znaków, cyfry i łączniki, najwyżej 50 znaków (np. kopie-papierowe).',
    );
  const id = `${OWN_PREFIX}${slug}`;
  if (Object.hasOwn(file.own, id) || CONTROLS.some((c) => c.id === id))
    refuse(`Punkt „${id}” już jest. Punkty: stonekeep audyt punkty wlasne.`);
  const question = oneLine(input.question, 'pytanie punktu', 400);
  if (!question.endsWith('?')) refuse('Pytanie punktu własnego kończy się znakiem zapytania.');
  return {
    id,
    file: {
      ...file,
      own: {
        ...file.own,
        [id]: {
          question,
          why: checkProse(input.why, 'powód, dla którego firma o to pyta (--dlaczego)'),
          source: oneLine(
            input.source,
            'źródło punktu (--zrodlo): przepis, umowa z klientem, norma albo decyzja firmy',
            300,
          ),
          ...who,
        },
      },
    },
  };
}

/** Only a point nobody answered and no finding names can go: an answered one is part of the audit. */
export function removeOwnPoint(file: AuditFile, id: string): AuditFile {
  if (!Object.hasOwn(file.own, id)) refuse(`Nie ma punktu własnego „${id}”.`);
  if (
    Object.hasOwn(file.controls, id) ||
    Object.values(file.findings).some((f) => f.control === id)
  )
    refuse(
      `Punkt „${id}” ma odpowiedź albo ustalenie, więc należy do audytu i zostaje. Gdy przestał dotyczyć firmy: stonekeep audyt ocen ${id} nie-dotyczy --reason "…" --role <rola>`,
    );
  return { ...file, own: Object.fromEntries(Object.entries(file.own).filter(([k]) => k !== id)) };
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
  // the day of the next audit is part of what a closing covers: set by the program, the closing stays
  return carryClosing(file, { ...file, review: { until, ...who } });
}

export const resultWord = (result: Result): string => RESULT_PL[result];
