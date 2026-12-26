/**
 * Writing down what a person said. Each function returns the assessment with one more answer, stamped
 * with the role, the day and the facts of the project of that day. None of them judges the answer.
 */
import { StonekeepError } from '../errors.js';
import { SCREENING_QUESTIONS, screen, type ScreeningAnswer } from './criteria.js';
import { snapshotOf, type ActivityFacts } from './facts.js';
import {
  REVIEW_TOPICS,
  factsRefFor,
  measureText,
  type Assessment,
  type ReviewTopic,
  type RiskLevel,
  type StoredMeasure,
  type StoredRisk,
} from './file.js';
import {
  QUESTIONS,
  REVIEW_QUESTIONS,
  checkProse,
  coversAll,
  coversAnswers,
  type ActivityStatus,
} from './assess.js';
import { riskRule, suggestRisks } from './risks.js';

export interface Who {
  by: string;
  on: string;
}

const refuse = (message: string): never => {
  throw new StonekeepError('CONFIG', message);
};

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
  const result = screen(facts, a.screening.answers);
  return {
    ...settled(a, 'potrzeba'),
    screening: {
      ...a.screening,
      decision: {
        answer,
        reason: checkProse(reason, 'uzasadnienie decyzji (--reason)'),
        ...who,
        indicated: result.indicated,
      },
    },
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
  notApplicable?: string | undefined;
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
  const suggested = suggestRisks(facts).some((s) => s.id === id) || riskRule(id) !== undefined;
  const own = !suggested;
  if (own && before === undefined && input.title === undefined)
    return refuse(
      `Nie ma ryzyka „${id}”. Lista: stonekeep dpia ryzyka ${facts.id}. Własne ryzyko dodaje --dodaj "nazwa".`,
    );
  const title = own ? (input.title ?? before?.title) : undefined;
  const harm = own ? (input.harm ?? before?.harm) : undefined;
  let risk: StoredRisk;
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  if (input.notApplicable !== undefined) {
    if (own) return refuse('Własne ryzyko, które nie występuje, po prostu usuń z pliku.');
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
        'Podaj prawdopodobieństwo i wagę przed zastosowaniem środków: --prawdopodobienstwo 1-4 --waga 1-4. Skalę pokazuje: stonekeep dpia ryzyka.',
      );
    const measures = (input.measures ?? before?.measures ?? []).map((m): StoredMeasure => {
      const text = checkProse(measureText(m), 'środek (--srodek)', 400).replace(/\s+/g, ' ');
      if (typeof m === 'string' || (m.owner === undefined && m.due === undefined)) return text;
      if (m.due !== undefined && m.due < who.on)
        return refuse(
          `Termin środka „${text}” (${m.due}) już minął. Podaj dzień, który nadejdzie.`,
        );
      return {
        text,
        ...(m.owner !== undefined ? { owner: m.owner } : {}),
        ...(m.due !== undefined ? { due: m.due } : {}),
      };
    });
    const residualLikelihood = input.residualLikelihood ?? before?.residualLikelihood;
    const residualSeverity = input.residualSeverity ?? before?.residualSeverity;
    if (residualLikelihood === undefined || residualSeverity === undefined)
      return refuse(
        'Podaj ocenę po zastosowaniu środków: --po-prawdopodobienstwo 1-4 --po-waga 1-4. Bez środków jest taka sama jak przed.',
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
    risk = {
      ...(title !== undefined ? { title: checkProse(title, 'nazwa ryzyka', 200) } : {}),
      ...(harm !== undefined ? { harm: checkProse(harm, 'skutek dla osoby (--skutek)') } : {}),
      likelihood,
      severity,
      measures,
      residualLikelihood,
      residualSeverity,
      ...who,
      facts: ref,
    };
  }
  return { ...a, facts: snapshots, risks: { ...a.risks, [id]: risk } };
}

export function setDpo(
  a: Assessment,
  input: { opinion?: string | undefined; none?: boolean },
  who: Who,
): Assessment {
  if ((input.opinion !== undefined) === (input.none === true))
    return refuse('Podaj zalecenia inspektora jako tekst albo --brak-iod, jedno z dwóch.');
  return {
    ...a,
    dpo: {
      ...(input.none === true
        ? { none: true as const }
        : { opinion: checkProse(input.opinion, 'zalecenia inspektora') }),
      ...who,
      covers: coversAnswers(a),
    },
  };
}

export function setPriorConsultation(
  a: Assessment,
  answer: ScreeningAnswer,
  reason: string | undefined,
  who: Who,
): Assessment {
  return {
    ...a,
    priorConsultation: {
      answer,
      reason: checkProse(reason, 'uzasadnienie (--reason)'),
      ...who,
      covers: coversAnswers(a),
    },
  };
}

/** A planned measure is in place: its deadline and owner leave, the sentence and the assessment stay. */
export function measureDone(a: Assessment, riskId: string, no: number): Assessment {
  const risk = Object.hasOwn(a.risks, riskId) ? a.risks[riskId] : undefined;
  const measure = risk?.measures[no - 1];
  if (risk === undefined || measure === undefined)
    return refuse(`Ryzyko „${riskId}” nie ma środka numer ${no}.`);
  if (typeof measure === 'string')
    return refuse(`Środek numer ${no} nie ma terminu ani osoby: jest zapisany jako działający.`);
  const measures = risk.measures.map((m, i) => (i === no - 1 ? measureText(m) : m));
  return { ...a, risks: { ...a.risks, [riskId]: { ...risk, measures } } };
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
  return { ...a, decision: { ...who, covers: coversAll(a) } };
}

/**
 * "I looked at it again and it still holds": the same answer on the facts of today. The person who
 * confirms answers for it from now on.
 */
export function confirm(a: Assessment, facts: ActivityFacts, key: string, who: Who): Assessment {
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
  if (key === 'iod') {
    const d = a.dpo ?? missing();
    return { ...a, dpo: { ...d, ...who, covers: coversAnswers(a) } };
  }
  if (key === 'konsultacje') {
    const d = a.priorConsultation ?? missing();
    return { ...a, priorConsultation: { ...d, ...who, covers: coversAnswers(a) } };
  }
  const { ref, facts: snapshots } = onFacts(a, facts, who.on);
  if (key.startsWith('ryzyko:')) {
    const id = key.slice('ryzyko:'.length);
    const risk = (Object.hasOwn(a.risks, id) ? a.risks[id] : undefined) ?? missing();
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
