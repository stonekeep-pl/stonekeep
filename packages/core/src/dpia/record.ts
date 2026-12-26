/**
 * Writing down what a person said. Each function returns the assessment with one more answer, stamped
 * with the role, the day and the facts of the project of that day. None of them judges the answer.
 */
import { StonekeepError } from '../errors.js';
import { dayProblemPl, newestDay, sameRole } from '../stamps.js';
import { SCREENING_QUESTIONS, screen, type ScreeningAnswer } from './criteria.js';
import { snapshotOf, type ActivityFacts } from './facts.js';
import {
  REVIEW_TOPICS,
  factsRefFor,
  measurePlanned,
  measureText,
  omit,
  type Assessment,
  type DpoResponse,
  type ReviewTopic,
  type RiskLevel,
  type StoredMeasure,
  type StoredRisk,
} from './file.js';
import {
  QUESTIONS,
  REVIEW_QUESTIONS,
  DPO_DECIDES,
  cannotDecide,
  checkProse,
  sealConsultation,
  sealDecision,
  sealDpo,
  sealNeed,
  sealResponse,
  type ActivityStatus,
} from './assess.js';
import { riskRule } from './risks.js';

export interface Who {
  by: string;
  on: string;
}

const refuse = (message: string): never => {
  throw new StonekeepError('CONFIG', message);
};

/**
 * A decision is the controller's: it is taken by the role the record names for it and by no other. The
 * role of the officer, however it is spelled, and the role that gave the advice are refused.
 */
function controllerOnly(
  facts: Pick<ActivityFacts, 'decisionRole'>,
  a: Assessment,
  who: Who,
  what: string,
): void {
  const why = cannotDecide(facts, a, who.by);
  if (why !== undefined) refuse(`${what} zapisuje administrator: ${why}.`);
}

/** No decision is older than what it decides about. */
function notBefore(who: Who, covered: readonly (string | undefined)[], what: string): void {
  const newest = newestDay(covered);
  if (newest !== undefined && newest > who.on)
    refuse(
      `${what}: ${dayProblemPl('before-covered', who.on, newest)}. Decyzja nie może być starsza niż to, czego dotyczy.`,
    );
}

const answerDays = (a: Assessment): string[] =>
  [
    ...Object.values(a.answers),
    ...Object.values(a.risks),
    ...(a.otherRisks !== undefined ? [a.otherRisks] : []),
  ].map((x) => x.on);

/** An answer given or confirmed after a review no longer waits for the look that review asked for. */
function settled(a: Assessment, key: string): Assessment {
  if (a.review?.open.includes(key) !== true) return a;
  return { ...a, review: { ...a.review, open: a.review.open.filter((k) => k !== key) } };
}

/** `pozostale`: every question nobody has answered and the facts do not answer. */
export function answerScreening(
  a: Assessment,
  facts: ActivityFacts,
  question: string,
  answer: ScreeningAnswer,
  who: Who,
  note?: string,
): { assessment: Assessment; answered: string[] } {
  const known = SCREENING_QUESTIONS.map((q) => q.id);
  const ids =
    question === 'pozostale'
      ? screen(facts, a.screening.answers)
          .questions.filter(
            (q) => q.state === 'brak' && !Object.hasOwn(a.screening.answers, q.question.id),
          )
          .map((q) => q.question.id)
      : known.includes(question)
        ? [question]
        : refuse(
            `Nie ma kryterium „${question}”. Lista: stonekeep dpia wstepna ${facts.id}. Znane: ${known.join(', ')}, pozostale.`,
          );
  const answers = { ...a.screening.answers };
  for (const id of ids)
    answers[id] = {
      answer,
      ...who,
      ...(note !== undefined ? { note: checkProse(note, 'uwaga (--uwaga)') } : {}),
    };
  return { assessment: { ...a, screening: { ...a.screening, answers } }, answered: ids };
}

export function decideNeed(
  a: Assessment,
  facts: ActivityFacts,
  answer: 'tak' | 'nie',
  reason: string | undefined,
  who: Who,
): Assessment {
  controllerOnly(facts, a, who, 'Decyzję, czy przeprowadzić ocenę,');
  notBefore(
    who,
    Object.values(a.screening.answers).map((x) => x.on),
    'Decyzja, czy przeprowadzić ocenę',
  );
  const result = screen(facts, a.screening.answers);
  const decision = {
    answer,
    reason: checkProse(reason, 'uzasadnienie decyzji (--reason)'),
    ...who,
    indicated: result.indicated,
  };
  return {
    ...settled(a, 'potrzeba'),
    screening: { ...a.screening, decision: { ...decision, covers: sealNeed(decision) } },
  };
}

function onFacts(a: Assessment, facts: ActivityFacts, today: string) {
  return factsRefFor(a, snapshotOf(facts), today);
}

export function answerQuestion(
  a: Assessment,
  facts: ActivityFacts,
  question: string,
  text: string | undefined,
  who: Who,
): Assessment {
  const q = QUESTIONS.find((x) => x.id === question);
  if (q === undefined)
    return refuse(
      `Nie ma pytania „${question}”. Pytania: ${QUESTIONS.map((x) => x.id).join(', ')}.`,
    );
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  return {
    ...settled(a, q.id),
    facts: snapshots,
    answers: {
      ...a.answers,
      [q.id]: { text: checkProse(text, `odpowiedź na pytanie „${q.title}”`), ...who, facts: ref },
    },
  };
}

export interface RiskInput {
  title?: string | undefined;
  harm?: string | undefined;
  likelihood?: RiskLevel | undefined;
  severity?: RiskLevel | undefined;
  measures?: StoredMeasure[] | undefined;
  residualLikelihood?: RiskLevel | undefined;
  residualSeverity?: RiskLevel | undefined;
  /** Today, while a measure is not in place yet. */
  nowLikelihood?: RiskLevel | undefined;
  nowSeverity?: RiskLevel | undefined;
  notApplicable?: string | undefined;
}

/** A measure is a sentence a reader can check: a number alone names nothing. */
function measureName(value: string): string {
  const text = checkProse(value, 'środek (--srodek)', 400).replace(/\s+/g, ' ');
  if (!/\p{L}{3}/u.test(text))
    return refuse(
      `„${text}” nie nazywa środka. Opisz go słowami, np. „szyfrowanie kopii zapasowych”.`,
    );
  return text;
}

/** A new id for a risk a person adds: `wlasne-1`. */
export const ownRiskId = (a: Assessment): string => {
  for (let n = 1; ; n += 1) if (!Object.hasOwn(a.risks, `wlasne-${n}`)) return `wlasne-${n}`;
};

export function assessRisk(
  a: Assessment,
  facts: ActivityFacts,
  id: string,
  input: RiskInput,
  who: Who,
): Assessment {
  const before = Object.hasOwn(a.risks, id) ? a.risks[id] : undefined;
  const own = riskRule(id) === undefined;
  if (own && before === undefined && input.title === undefined)
    return refuse(
      `Nie ma ryzyka „${id}”. Lista: stonekeep dpia ryzyka ${facts.id}. Własne ryzyko dodaje --dodaj "nazwa".`,
    );
  const title = own ? (input.title ?? before?.title) : undefined;
  const harm = own ? (input.harm ?? before?.harm) : undefined;
  let risk: StoredRisk;
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  if (input.notApplicable !== undefined) {
    if (own)
      return refuse(
        `Własne ryzyko, które nie występuje, usuwa się z powodem: stonekeep dpia ryzyko ${facts.id} ${id} --usun --reason "…" --role <rola>`,
      );
    risk = {
      measures: [],
      notApplicable: checkProse(input.notApplicable, 'powód (--reason)'),
      ...who,
      facts: ref,
    };
  } else {
    const likelihood = input.likelihood ?? before?.likelihood;
    const severity = input.severity ?? before?.severity;
    if (likelihood === undefined || severity === undefined)
      return refuse(
        'Podaj prawdopodobieństwo i wagę przed zastosowaniem środków: --prawdopodobienstwo <1-4> --waga <1-4>. Skalę pokazuje: stonekeep dpia ryzyka.',
      );
    const measures = (input.measures ?? before?.measures ?? []).map((m): StoredMeasure => {
      const text = measureName(measureText(m));
      if (!measurePlanned(m)) return text;
      if (m.due < who.on)
        return refuse(
          `Termin środka „${text}” (${m.due}) już minął. Podaj dzień, który nadejdzie.`,
        );
      return { text, owner: m.owner, due: m.due };
    });
    const planned = measures.some(measurePlanned);
    const working = measures.some((m) => !measurePlanned(m));
    const residualLikelihood = input.residualLikelihood ?? before?.residualLikelihood;
    const residualSeverity = input.residualSeverity ?? before?.residualSeverity;
    if (residualLikelihood === undefined || residualSeverity === undefined)
      return refuse(
        'Podaj ocenę po zastosowaniu środków: --po-prawdopodobienstwo <1-4> --po-waga <1-4>. Bez środków jest taka sama jak przed.',
      );
    if (
      measures.length === 0 &&
      (residualLikelihood !== likelihood || residualSeverity !== severity)
    )
      return refuse(
        'Ocena po środkach różni się od oceny przed nimi, a nie podano żadnego środka. Dodaj --srodek "…" albo podaj te same wartości.',
      );
    if (residualLikelihood > likelihood || residualSeverity > severity)
      return refuse('Po zastosowaniu środków ryzyko nie może być wyższe niż przed nimi.');
    // a measure that does not work yet lowers nothing today: the two states are said apart
    let now: { nowLikelihood: RiskLevel; nowSeverity: RiskLevel } | undefined;
    if (planned) {
      const nowLikelihood = input.nowLikelihood ?? (working ? undefined : likelihood);
      const nowSeverity = input.nowSeverity ?? (working ? undefined : severity);
      if (nowLikelihood === undefined || nowSeverity === undefined)
        return refuse(
          'Jeden ze środków jeszcze nie działa (--termin). Podaj też ocenę na dziś, ze środkami, które już działają: --dzis-prawdopodobienstwo <1-4> --dzis-waga <1-4>.',
        );
      if (!working && (nowLikelihood !== likelihood || nowSeverity !== severity))
        return refuse(
          'Żaden środek jeszcze nie działa, więc ocena na dziś jest taka sama jak przed środkami.',
        );
      if (nowLikelihood > likelihood || nowSeverity > severity)
        return refuse('Ocena na dziś nie może być wyższa niż przed środkami.');
      if (nowLikelihood < residualLikelihood || nowSeverity < residualSeverity)
        return refuse(
          'Ocena na dziś nie może być niższa niż ocena po wdrożeniu wszystkich środków.',
        );
      now = { nowLikelihood, nowSeverity };
    } else if (input.nowLikelihood !== undefined || input.nowSeverity !== undefined)
      return refuse(
        'Ocenę na dziś (--dzis-…) podaje się tylko wtedy, gdy któryś środek jeszcze nie działa (--termin).',
      );
    risk = {
      ...(title !== undefined ? { title: checkProse(title, 'nazwa ryzyka', 200) } : {}),
      ...(harm !== undefined ? { harm: checkProse(harm, 'skutek dla osoby (--skutek)') } : {}),
      likelihood,
      severity,
      measures,
      residualLikelihood,
      residualSeverity,
      ...now,
      ...who,
      facts: ref,
    };
  }
  return { ...a, facts: snapshots, risks: { ...a.risks, [id]: risk } };
}

/** "There are no other risks to people here": said by a person, on the facts of that day. */
export function noOtherRisks(a: Assessment, facts: ActivityFacts, who: Who): Assessment {
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  return { ...a, facts: snapshots, otherRisks: { ...who, facts: ref } };
}

export function setDpo(
  a: Assessment,
  facts: Pick<ActivityFacts, 'decisionRole' | 'dpoNamed'>,
  input: { opinion?: string | undefined; none?: boolean },
  who: Who,
): Assessment {
  if ((input.opinion !== undefined) === (input.none === true))
    return refuse('Podaj zalecenia inspektora jako tekst albo --brak-iod, jedno z dwóch.');
  if (input.none === true && facts.dpoNamed)
    return refuse(
      'Rejestr czynności wymienia inspektora ochrony danych (dpo), więc nie można zapisać, że go nie wyznaczono. Zapisz jego zalecenia albo popraw rejestr.',
    );
  notBefore(who, answerDays(a), 'Konsultacja z inspektorem');
  if (input.none !== true) {
    if (facts.decisionRole !== undefined && sameRole(facts.decisionRole, who.by))
      return refuse(
        `Rola „${who.by}” decyduje w imieniu administratora (stonekeep.ropa.yaml), więc nie może wydać zaleceń inspektora: ${DPO_DECIDES}.`,
      );
    const decided = [
      a.screening.decision !== undefined
        ? ['decyzję, czy przeprowadzić ocenę', a.screening.decision.by]
        : [],
      a.priorConsultation !== undefined ? ['odpowiedź o art. 36', a.priorConsultation.by] : [],
      a.decision !== undefined ? ['decyzję o zakończeniu', a.decision.by] : [],
    ].filter(([, by]) => by !== undefined && sameRole(by, who.by));
    if (decided.length > 0)
      return refuse(
        `Rola „${who.by}” zapisała w tej ocenie ${decided.map(([what]) => what).join(' i ')}, więc nie może wydać zaleceń inspektora: ${DPO_DECIDES}.`,
      );
  }
  const entry =
    input.none === true
      ? { none: true as const, ...who }
      : { opinion: checkProse(input.opinion, 'zalecenia inspektora'), ...who };
  return { ...a, dpo: { ...entry, covers: sealDpo(a, entry) } };
}

/** Does the controller follow the advice of the officer? A "no" needs the reason (WP 248 rev.01). */
export function respondToDpo(
  a: Assessment,
  facts: Pick<ActivityFacts, 'decisionRole'>,
  answer: DpoResponse,
  reason: string | undefined,
  who: Who,
): Assessment {
  const dpo = a.dpo;
  if (dpo?.opinion === undefined)
    return refuse(
      'Nie ma jeszcze zaleceń inspektora: stonekeep dpia iod <czynność> "…" --role IOD.',
    );
  controllerOnly(facts, a, who, 'Stanowisko wobec zaleceń inspektora');
  notBefore(who, [dpo.on], 'Stanowisko wobec zaleceń inspektora');
  if (answer !== 'tak' && (reason ?? '').trim() === '')
    return refuse(
      answer === 'nie'
        ? 'Gdy administrator nie przyjmuje zaleceń, zapisuje dlaczego: --reason "…".'
        : 'Gdy administrator przyjmuje zalecenia częściowo, zapisuje, które przyjmuje, których nie i dlaczego: --reason "…".',
    );
  const response = {
    answer,
    ...(reason !== undefined && reason.trim() !== ''
      ? { reason: checkProse(reason, 'uzasadnienie (--reason)') }
      : {}),
    ...who,
  };
  return { ...a, dpo: { ...dpo, response: { ...response, covers: sealResponse(dpo, response) } } };
}

export function setPriorConsultation(
  a: Assessment,
  facts: Pick<ActivityFacts, 'decisionRole'>,
  answer: ScreeningAnswer,
  reason: string | undefined,
  who: Who,
): Assessment {
  controllerOnly(facts, a, who, 'Odpowiedź, czy pozostaje wysokie ryzyko (art. 36),');
  notBefore(who, answerDays(a), 'Odpowiedź o art. 36');
  const entry = { answer, reason: checkProse(reason, 'uzasadnienie (--reason)'), ...who };
  return { ...a, priorConsultation: { ...entry, covers: sealConsultation(a, entry) } };
}

/**
 * A planned measure is in place: its deadline and owner leave, the sentence stays. While another one is
 * still planned, the person says what the risk is today; with the last one, today is "after the measures".
 */
export function measureDone(
  a: Assessment,
  riskId: string,
  no: number,
  now?: { likelihood: RiskLevel; severity: RiskLevel },
): Assessment {
  const risk = Object.hasOwn(a.risks, riskId) ? a.risks[riskId] : undefined;
  const measure = risk?.measures[no - 1];
  if (risk === undefined || measure === undefined)
    return refuse(`Ryzyko „${riskId}” nie ma środka numer ${no}.`);
  if (!measurePlanned(measure))
    return refuse(`Środek numer ${no} nie ma terminu ani osoby: jest zapisany jako działający.`);
  const measures = risk.measures.map((m, i) => (i === no - 1 ? measureText(m) : m));
  const rest = omit(risk, 'nowLikelihood', 'nowSeverity');
  if (!measures.some(measurePlanned)) {
    if (now !== undefined)
      return refuse('To był ostatni środek w toku: oceną na dziś jest odtąd ocena po środkach.');
    return { ...a, risks: { ...a.risks, [riskId]: { ...rest, measures } } };
  }
  if (now === undefined)
    return refuse(
      'Inny środek tego ryzyka nadal nie działa. Podaj ocenę na dziś: --dzis-prawdopodobienstwo <1-4> --dzis-waga <1-4>.',
    );
  if (
    now.likelihood > (risk.likelihood ?? 4) ||
    now.severity > (risk.severity ?? 4) ||
    now.likelihood < (risk.residualLikelihood ?? 1) ||
    now.severity < (risk.residualSeverity ?? 1)
  )
    return refuse('Ocena na dziś leży między oceną przed środkami a oceną po wszystkich środkach.');
  return {
    ...a,
    risks: {
      ...a.risks,
      [riskId]: { ...rest, measures, nowLikelihood: now.likelihood, nowSeverity: now.severity },
    },
  };
}

/**
 * The review of Art. 35(11): the day of the next one, and what a person says about the three things no
 * file shows. A "yes" sends the answers that rest on it back for another look. While the day set before
 * has not come, the day alone may be moved; once it has passed, the three answers are the review.
 */
export function setReview(
  a: Assessment,
  status: ActivityStatus,
  until: string,
  changes: Readonly<Partial<Record<ReviewTopic, 'tak' | 'nie'>>> | undefined,
  who: Who,
): Assessment {
  if (until <= who.on) return refuse(`Dzień następnego przeglądu (${until}) musi dopiero nadejść.`);
  const given = REVIEW_TOPICS.filter((topic) => changes?.[topic] !== undefined);
  const due = a.review !== undefined && a.review.until < who.on;
  if (given.length === 0 && !due)
    return {
      ...a,
      review: { until, ...who, changes: a.review?.changes ?? {}, open: a.review?.open ?? [] },
    };
  if (given.length < REVIEW_TOPICS.length)
    return refuse(
      `Przegląd pyta o trzy rzeczy, których program nie widzi. Brakuje: ${REVIEW_TOPICS.filter(
        (topic) => !given.includes(topic),
      )
        .map((m) => `--${m} tak|nie`)
        .join(', ')}.`,
    );
  const have = new Set(status.items.map((i) => i.key));
  const started = status.items.some((i) => i.group === 'opis');
  const open = new Set<string>(a.review?.open ?? []);
  for (const q of REVIEW_QUESTIONS)
    if (changes?.[q.id] === 'tak')
      for (const key of started ? q.keys.filter((k) => have.has(k)) : ['potrzeba']) open.add(key);
  return { ...a, review: { until, ...who, changes: { ...changes }, open: [...open].sort() } };
}

/** The open and the outdated parts that stand in the way of closing. */
export const blockers = (status: ActivityStatus): string[] =>
  status.items
    .filter((i) => i.key !== 'decyzja' && i.state !== 'ok')
    .map((i) => `${i.label} (${STATE_PL[i.state]})`);

export const STATE_PL = {
  ok: 'aktualne',
  brak: 'brak odpowiedzi',
  nieaktualne: 'do ponownego przejrzenia',
  'do-potwierdzenia': 'do potwierdzenia',
} as const;

/** Something is still open: the caller ends with the code for "cannot be closed yet". */
export class NotClosable extends Error {}

export function close(a: Assessment, status: ActivityStatus, who: Who): Assessment {
  const open = blockers(status);
  if (open.length > 0)
    throw new NotClosable(
      `Oceny nie można zakończyć. Zostało:\n${open.map((o) => `  - ${o}`).join('\n')}`,
    );
  controllerOnly(
    status.facts ?? { decisionRole: undefined },
    a,
    who,
    'Decyzję o zakończeniu oceny',
  );
  notBefore(
    who,
    [...answerDays(a), a.dpo?.on, a.dpo?.response?.on, a.priorConsultation?.on],
    'Decyzja o zakończeniu oceny',
  );
  const entry = { ...who, risks: Object.keys(a.risks).sort() };
  return { ...a, decision: { ...entry, covers: sealDecision(a, entry) } };
}

/**
 * An own risk leaves the analysis: what it was, why it left and who said so stay in the file and in the
 * document. A risk the program proposes is not removed; it is answered with "does not occur here".
 */
export function removeRisk(
  a: Assessment,
  facts: ActivityFacts,
  id: string,
  reason: string | undefined,
  who: Who,
): Assessment {
  const risk = Object.hasOwn(a.risks, id) ? a.risks[id] : undefined;
  if (riskRule(id) !== undefined)
    return refuse(
      `Ryzyko „${id}” proponuje program z faktów projektu, więc się go nie usuwa. Jeśli tu nie występuje: stonekeep dpia ryzyko ${facts.id} ${id} --nie-dotyczy --reason "…" --role <rola>`,
    );
  if (risk === undefined)
    return refuse(`Nie ma ryzyka „${id}”. Lista: stonekeep dpia ryzyka ${facts.id}.`);
  const risks = omit(a.risks, id);
  return {
    ...a,
    risks,
    removedRisks: [
      ...(a.removedRisks ?? []),
      {
        id,
        title: risk.title ?? id,
        reason: checkProse(reason, 'powód usunięcia ryzyka (--reason)'),
        ...who,
      },
    ],
  };
}

/** What became of a table that an answer was given on and that the activity has no more. */
export function explainTable(
  a: Assessment,
  table: string,
  reason: string | undefined,
  who: Who,
): Assessment {
  return {
    ...a,
    removedTables: {
      ...a.removedTables,
      [table]: { reason: checkProse(reason, 'co się stało z tabelą (--reason)'), ...who },
    },
  };
}

/**
 * "I looked at it again and it still holds": the same answer on the facts of today. The person who
 * confirms answers for it from now on.
 */
export function confirm(
  a: Assessment,
  facts: ActivityFacts,
  key: string,
  who: Who,
  reason?: string,
): Assessment {
  const missing = (): never =>
    refuse(`Nie ma czego potwierdzać: „${key}” nie ma jeszcze odpowiedzi.`);
  if (key === 'potrzeba') {
    const d = a.screening.decision ?? missing();
    return decideNeed(a, facts, d.answer, d.reason, who);
  }
  if (key === 'przeglad' || key.startsWith('srodek:')) {
    return refuse(
      key === 'przeglad'
        ? `Przeglądu się nie potwierdza: zapisz nowy, stonekeep dpia przeglad ${facts.id} --do <data> …`
        : `Środka się nie potwierdza: stonekeep dpia ryzyko ${facts.id} <ryzyko> --wykonano <nr> --role <rola>`,
    );
  }
  if (key.startsWith('rejestr:usunieta:'))
    return explainTable(a, key.slice('rejestr:usunieta:'.length), reason, who);
  if (key.startsWith('rejestr:'))
    return refuse('Tego nie potwierdza się tutaj: uzupełnij stonekeep.ropa.yaml albo mapę danych.');
  if (key === 'inne-ryzyka') {
    if (a.otherRisks === undefined) missing();
    return noOtherRisks(a, facts, who);
  }
  if (key === 'iod') {
    const d = a.dpo ?? missing();
    if (d.none === true && facts.dpoNamed)
      return refuse(
        'Rejestr czynności wymienia inspektora ochrony danych (dpo), więc nie można potwierdzić, że go nie wyznaczono. Zapisz jego zalecenia albo popraw rejestr.',
      );
    if (d.opinion !== undefined && !sameRole(d.by, who.by))
      return refuse(
        `Zalecenia wydała rola „${d.by}” i tylko ona może potwierdzić, że nadal obowiązują. Nowe zalecenia: stonekeep dpia iod ${facts.id} "…" --role <rola>`,
      );
    const { response, ...rest } = omit(d, 'covers');
    const entry = { ...rest, ...who };
    return {
      ...a,
      dpo: { ...entry, covers: sealDpo(a, entry), ...(response !== undefined ? { response } : {}) },
    };
  }
  if (key === 'stanowisko') {
    const r = a.dpo?.response ?? missing();
    return respondToDpo(a, facts, r.answer, r.reason, who);
  }
  if (key === 'konsultacje') {
    const d = a.priorConsultation ?? missing();
    return setPriorConsultation(a, facts, d.answer, d.reason, who);
  }
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  if (key.startsWith('ryzyko:')) {
    const id = key.slice('ryzyko:'.length);
    const risk = (Object.hasOwn(a.risks, id) ? a.risks[id] : undefined) ?? missing();
    if (risk.notApplicable !== undefined)
      return refuse(
        `Ryzyko „${id}” ma odpowiedź „nie występuje”, a ta dotyczyła poprzedniego stanu projektu. Tego się nie potwierdza: odpowiedz na nowo, stonekeep dpia ryzyko ${facts.id} ${id} … --role <rola>`,
      );
    return { ...a, facts: snapshots, risks: { ...a.risks, [id]: { ...risk, ...who, facts: ref } } };
  }
  const answer = (Object.hasOwn(a.answers, key) ? a.answers[key] : undefined) ?? missing();
  return {
    ...settled(a, key),
    facts: snapshots,
    answers: { ...a.answers, [key]: { ...answer, ...who, facts: ref } },
  };
}

/**
 * After a split of an activity: its answers under the new activity. Each stays stamped with the facts of
 * the old one, so what differs for the new activity shows up as a part to look at again. The opinion of
 * the officer, the answer about Art. 36 and the closing decision are not carried: they were given for
 * another activity.
 */
export function carryOver(from: Assessment, fromId: string): Assessment {
  return {
    screening: from.screening,
    answers: from.answers,
    risks: from.risks,
    facts: from.facts,
    movedFrom: fromId,
  };
}
