/**
 * One data subject request from receipt to closure: what was asked, what was done, by which role,
 * when, why, and where the proof is.
 *
 * The case is a list of events. State is always derived from them, so nothing can be changed
 * without a trace. These rules follow from the law and are enforced here:
 *  - the deadline runs from receipt; asking about identity does not move it;
 *  - an extension counts only with reasons and only when the person was told in time;
 *  - a suspension is a person's decision on record, shown next to the deadline without it;
 *  - what was approved is carried out or recorded as not carried out, what was not approved cannot
 *    be, and no case closes without an answer to the person (`allowedOutcomes` in `rights.ts`);
 *  - a decision can be looked at again only while nothing was carried out or handed over on it.
 *
 * The case shows that a proof was named, not that the proof is true: that stays with the person.
 * Texts must not hold personal data: a case refers to proof, it does not copy it.
 */
import { z } from 'zod';
import { StonekeepError } from '../errors.js';
import { LEGAL_SOURCES, art, formatArticle } from '../legal.js';
import { formatZodError } from '../rules.js';
import {
  DSAR_TIME_ZONE,
  addDays,
  dateInZone,
  daysUntil,
  nextWorkingDay,
  responseDeadline,
  type ResponseDeadline,
} from './calendar.js';
import {
  NOT_CARRIED_OUT_CAUSES,
  RIGHT_IDS,
  RIGHT_STEP_IDS,
  RIGHT_WORK,
  allowedOutcomes,
  endsByWithdrawal,
  orderRequestedRights,
  stepsResting,
  type NotCarriedOutCause,
  type RightId,
  type RightResult,
  type RightStep,
  type RightStepId,
  type RightWarning,
  type StepOutcome,
} from './rights.js';

// ---------------------------------------------------------------------------
// Personal data in texts

/** Also `name@host` and `name(at)domain`. */
const EMAIL = /(?<![\p{L}\d._+-])[\p{L}\d._+-]+(?:@|\s*[([]\s*at\s*[)\]]\s*)[\p{L}\d-]+/iu;
/** What people put between the digits of one number. `\s` covers no-break and thin spaces. */
const GAP = '[\\s().+/\\-\u2010-\u2015]{0,3}';
/** Nine digits or more: phone, PESEL, NIP, account, card. */
const LONG_NUMBER = new RegExp(`(?:\\d${GAP}){9}`);
/** Nothing that could be the rest of a longer number may follow. */
const END = `(?!${GAP}\\d)(?!\\p{L})`;
const DAY = '(?:0[1-9]|[12]\\d|3[01])';
const MONTH = '(?:0[1-9]|1[0-2])';
const CLOCK = '\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d{1,3})?)?';
/** Long, but not about a person. Removed before the digits are counted. */
const HARMLESS: readonly RegExp[] = [
  // UUID, e.g. the id of a report.
  /(?<![\p{L}\d-])[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?![\p{L}\d-])/giu,
  // 2026-03-10, 2026-03-10T10:30:00+01:00, 10.03.2026 10:30
  new RegExp(
    `(?<!\\d)(?:19|20)\\d{2}-${MONTH}-${DAY}(?!\\d)(?:[T ]${CLOCK}(?:Z|[+-]\\d{2}:\\d{2})?)?`,
    'gu',
  ),
  new RegExp(`(?<!\\d)${DAY}\\.${MONTH}\\.(?:19|20)\\d{2}(?!\\d)(?: ${CLOCK})?`, 'gu'),
  // A whole SHA-256, or a shortened hash with a letter in it. Digits alone may be a PESEL.
  /(?<!\p{L})sha-?256[: ]+[0-9a-f]{64}(?![\p{L}\d])/giu,
  /(?<!\p{L})(?:sha-?\d*|md5|commit)[: ]+(?=\d*[a-f])[0-9a-f]{7,64}(?![\p{L}\d])/giu,
  // The digits in the name of the algorithm do not belong to the number after it.
  /(?<!\p{L})sha-?(?:1|256|384|512)(?!\d)/giu,
  // A register number with a year: DSR-2026-00014, FV/2026/03/000123.
  new RegExp(
    `(?<![\\p{L}\\d])(?!(?:TEL|PESEL|NIP|REGON|IBAN)[-/])\\p{Lu}{2,6}[-/]20\\d{2}(?:[-/]\\d{1,6}){1,2}${END}`,
    'gu',
  ),
  // An unbroken number right after a word that says what it counts. Eleven digits never pass.
  new RegExp(
    `(?<!\\p{L})(?:zamówieni|zgłoszeni|zleceni|transakcj|faktur|spraw|order|ticket)\\p{L}*(?: nr\\.?| numer)? ?[:#]? ?\\d{1,10}${END}`,
    'giu',
  ),
];

/**
 * Catches an e-mail address and a number of nine digits or more, also when the digits are split.
 *
 * A safety net, not a guarantee. It does not see names, postal addresses, dates of birth, ID card
 * numbers or shorter numbers, and a phone number written right after "zamówienie" passes as an
 * order number. A number without a word that explains it may be refused although it is harmless.
 */
export function looksPersonal(text: string): boolean {
  // Full-width digits become ASCII; invisible characters cannot split a number.
  const plain = text.normalize('NFKC').replace(/[\p{Cf}\p{Mn}]/gu, '');
  return (
    EMAIL.test(plain) || LONG_NUMBER.test(HARMLESS.reduce((s, re) => s.replace(re, ' x '), plain))
  );
}

// ---------------------------------------------------------------------------
// Entries

const note = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/[\p{L}\d]/u, 'must contain a letter or a digit')
  .refine((s) => !looksPersonal(s), {
    message: 'must not contain an e-mail address or a long number; refer to the proof instead',
  });
/** Two words are the least that can say why. Whether the reason is good stays with a person. */
const explains = (reason: string): boolean => (reason.match(/\p{L}{3,}/gu) ?? []).length >= 2;
const instant = z.string().refine(
  (s) => {
    try {
      dateInZone(s);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'must be an existing date and time with an offset' },
);
const calendarDate = z.string().refine(
  (s) => {
    try {
      return addDays(s, 0) === s;
    } catch {
      return false;
    }
  },
  { message: 'must be a date, YYYY-MM-DD' },
);

const common = {
  /** When this entry was made. */
  at: instant,
  /** Role that made it, e.g. `osoba upoważniona`. Not a person's name. */
  by: note,
  reason: note,
  /** Where the proof is, e.g. `zgłoszenie 2026/14`. */
  evidence: note.optional(),
};

/** The answer of the system that carried out an erasure (`RequestAssessment` of the connectors). */
const closureSchema = z.object({
  /** `DeletionReport.id`: ties the entry to one run. */
  reportId: z.string().uuid(),
  decision: z.enum(['closable', 'open', 'simulation']),
  canConfirm: z.boolean(),
});

const eventSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('received'),
      ...common,
      receivedAt: instant,
      rights: z.array(z.enum(RIGHT_IDS)).min(1),
      recipientListRequested: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      type: z.literal('step_settled'),
      ...common,
      step: z.enum(RIGHT_STEP_IDS),
      outcome: z.enum(['done', 'refused', 'not_needed', 'not_carried_out']),
      /** When it happened. Without it, the time of the entry. An earlier time stays visible. */
      performedAt: instant.optional(),
      /** Only for `not_carried_out`, and then required. */
      cause: z.enum(NOT_CARRIED_OUT_CAUSES).optional(),
      /** Only for `not_carried_out`, and then required: did it change anything all the same? */
      partly: z.boolean().optional(),
      /** Required to settle `erase` as done. */
      closure: closureSchema.optional(),
      /** Only for `answer_person`: when the answer left. Without it, the time of the entry. */
      sentAt: instant.optional(),
      /** Only for `answer_person`, see `statesRemedies` of the interim answer. */
      statesRemedies: z.literal(true).optional(),
    })
    .strict(),
  /** Tried, but not finished: a partial run, a provider that did not answer. */
  z
    .object({
      type: z.literal('step_attempted'),
      ...common,
      step: z.enum(RIGHT_STEP_IDS),
      performedAt: instant.optional(),
      closure: closureSchema.optional(),
    })
    .strict(),
  /**
   * A letter sent while some work waits for somebody else. It neither meets nor moves the deadline:
   * whether it counts under Art. 12(3) is for a lawyer, see `InterimAnswer`.
   */
  z
    .object({
      type: z.literal('interim_answer'),
      ...common,
      sentAt: instant,
      /** The date given to the person for the final answer. Not an extension of the period. */
      promised: calendarDate,
      waitingFor: note,
      /** Rights whose result the letter states. They must have ended. */
      resultsGiven: z.array(z.enum(RIGHT_IDS)).default([]),
      /**
       * The letter says what was refused or not done and why, and names the complaint to the
       * authority and the court (Art. 12(4)). Required when there is something like that.
       */
      statesRemedies: z.literal(true).optional(),
    })
    .strict(),
  /** The person takes back the whole request or some of the rights. What was done stays on record. */
  z
    .object({
      type: z.literal('request_withdrawn'),
      ...common,
      rights: z.array(z.enum(RIGHT_IDS)).min(1),
      withdrawnAt: instant,
    })
    .strict(),
  /** A decision is looked at again, with every step that rests on it. The deadline stays. */
  z.object({ type: z.literal('step_reopened'), ...common, step: z.enum(RIGHT_STEP_IDS) }).strict(),
  z
    .object({
      type: z.literal('identity_question'),
      ...common,
      /** What exactly is in doubt (Art. 12(6) needs reasonable doubts). */
      doubt: note,
      requested: note,
      whyNotLess: note,
      askedAt: instant,
    })
    .strict(),
  z
    .object({
      type: z.literal('extended'),
      ...common,
      personToldAt: instant,
      /** The new date given to the person. */
      promisedUntil: calendarDate,
    })
    .strict(),
  z
    .object({
      type: z.literal('suspension_decided'),
      ...common,
      askedAt: instant,
      /** When sufficient information arrived. */
      answeredAt: instant,
    })
    .strict(),
  z.object({ type: z.literal('closed'), ...common }).strict(),
]);

export type DsarEvent = z.output<typeof eventSchema>;
export type DsarEventInput = z.input<typeof eventSchema>;

export interface DsarCase {
  version: 1;
  /** Case number. Not derived from the person. */
  id: string;
  /** Polish holidays and Polish time belong together, so no other zone is accepted. */
  timeZone: typeof DSAR_TIME_ZONE;
  events: readonly DsarEvent[];
}

const fail = (message: string): never => {
  throw new StonekeepError('SAFETY', message);
};

function parseEvent(input: unknown): DsarEvent {
  const parsed = eventSchema.safeParse(input);
  if (!parsed.success) {
    throw new StonekeepError('CONFIG', `Invalid case entry:\n${formatZodError(parsed.error)}`);
  }
  return parsed.data;
}

type Received = Extract<DsarEvent, { type: 'received' }>;
const receivedOf = (c: DsarCase): Received => {
  const first = c.events[0];
  return first?.type === 'received' ? first : fail('The first entry of a case must be its receipt');
};

export type StepStatus = 'settled' | 'attempted' | 'ready' | 'waiting';

export interface CaseStep extends RightStep {
  status: StepStatus;
  outcome?: StepOutcome;
  /** Why it was not carried out, and whether it changed something all the same. */
  cause?: NotCarriedOutCause;
  partly?: boolean;
  /** When it happened and when it was recorded. */
  performedAt?: string;
  recordedAt?: string;
  /** There was a real attempt, not only a simulation. */
  tried: boolean;
  /** What may still be recorded for this step, given the decisions so far. */
  allowed: readonly StepOutcome[];
  /** Unsettled steps this one waits for. */
  waitsFor: RightStepId[];
}

/** A later date that applies only if the recorded suspension is accepted. */
export interface SuspendedDeadline {
  date: string;
  days: number;
  /** Guidelines of the EDPB allow it under conditions; the Regulation itself does not mention it. */
  contested: true;
}

/** An interim answer, shown beside the deadline and never instead of it. */
export interface InterimAnswer {
  /** Day of the first one. */
  sentOn: string;
  /** Sent on or before `dueDate`. Says nothing about whether it counts. */
  beforeDueDate: boolean;
  /** Latest date given to the person for the final answer, and whether it passed without one. */
  promised: string;
  promisePassed: boolean;
  /** A lawyer decides whether it counts. The code never does. */
  contested: true;
  textPl: string;
  sourceUrl: string;
}

/** The first letter that stated the result of a right. */
export interface RightAnswer {
  result: RightResult;
  answeredOn: string;
  /** On or before `dueDate`. */
  inTime: boolean;
}

export interface CaseView {
  id: string;
  /** Closed with every step settled and the answer sent. */
  closed: boolean;
  steps: CaseStep[];
  warnings: readonly RightWarning[];
  /** Counted from receipt, with the extension when one was recorded in time: the latest date. */
  deadline: ResponseDeadline;
  extended: boolean;
  /** The date given to the person with an extension. */
  promisedUntil?: string;
  /** The date that counts: `promisedUntil`, otherwise `deadline.deadline`. */
  dueDate: string;
  suspended?: SuspendedDeadline;
  /** Rights the person took back. */
  withdrawn: RightId[];
  /** How each requested right ended. */
  results: Partial<Record<RightId, RightResult>>;
  /** The worst of `results`. "Closed" does not mean "carried out". */
  result: RightResult;
  /** The next letter must say what was not done and name the complaint and the court. */
  needsRemedies: boolean;
  /** Day of the final answer, the one that states the result of the whole request. */
  answeredOn?: string;
  interim?: InterimAnswer;
  /** An interim answer was sent and the final one was not. */
  awaitsFinalAnswer: boolean;
  /** Rights whose result the person already knows. A right answered in time shows it here. */
  rightAnswers: Partial<Record<RightId, RightAnswer>>;
  /** Day of the last work on the rights, once none of it is open. */
  completedOn?: string;
  /** Steps and answers recorded on a later day than they happened. */
  recordedLater: RightStepId[];
  /** Whole days to `dueDate`. */
  daysLeft: number;
  /**
   * Not closed, and the final answer is missing or went out after `dueDate`, whatever was suspended
   * or said in an interim answer.
   */
  overdue: boolean;
  /** Closed, but the final answer went out after `dueDate`. */
  closedLate: boolean;
  /** Why the case cannot be closed yet. */
  openSteps: RightStepId[];
}

/** Steps that change data or processing, or tell somebody something. */
const EFFECTS: readonly RightStepId[] = [
  'stop_direct_marketing',
  'stop_consent_processing',
  'hold_contested_processing',
  'restrict',
  'rectify',
  'review_automated_decision',
  'end_contested_processing',
  'erase',
  'deliver_access',
  'deliver_portable_set',
  'notify_recipients',
  'name_recipients',
  'answer_person',
];

/** An attempt may have taken effect in part. Only a simulation is known to change nothing. */
const realAttempt = (e: DsarEvent, step: RightStepId): boolean =>
  e.type === 'step_attempted' && e.step === step && e.closure?.decision !== 'simulation';

const WORK_STEPS: readonly RightStepId[] = Object.values(RIGHT_WORK).flat();

const onDay = (at: string): string => dateInZone(at);

/** When the thing an entry is about took place, as opposed to when it was written down. */
function happenedAt(e: DsarEvent): string {
  if (e.type === 'step_settled') return e.sentAt ?? e.performedAt ?? e.at;
  if (e.type === 'step_attempted') return e.performedAt ?? e.at;
  if (e.type === 'interim_answer') return e.sentAt;
  return e.type === 'request_withdrawn' ? e.withdrawnAt : e.at;
}

/** Days covered by at least one suspension. Overlapping questions do not add up. */
function suspendedDaysOf(events: readonly DsarEvent[]): number {
  const spans = events
    .flatMap((e) =>
      e.type === 'suspension_decided' ? [{ from: onDay(e.askedAt), to: onDay(e.answeredAt) }] : [],
    )
    .sort((a, b) => a.from.localeCompare(b.from));
  let days = 0;
  let counted = '';
  for (const { from, to } of spans) {
    if (to <= counted) continue;
    days += daysUntil(to, from > counted ? from : counted);
    counted = to;
  }
  return days;
}

type Entry = Pick<CaseStep, 'cause' | 'partly' | 'performedAt' | 'recordedAt'> & {
  outcome: StepOutcome;
};

/** From worst to best. An open right comes first, so that nothing looks finished too early. */
const WORST_FIRST: readonly RightResult[] = [
  'open',
  'not_carried_out',
  'partly_carried_out',
  'refused',
  'withdrawn',
  'carried_out',
];

function resultOf(right: RightId, steps: readonly CaseStep[], withdrawn: boolean): RightResult {
  const work = steps.filter((s) => RIGHT_WORK[right].includes(s.id));
  if (work.at(-1)?.outcome === 'done') return 'carried_out';
  if (work.some((s) => s.outcome === undefined)) return 'open';
  if (work.some((s) => s.partly)) return 'partly_carried_out';
  if (work.some((s) => s.outcome === 'not_carried_out' && s.cause !== 'request_withdrawn'))
    return 'not_carried_out';
  return withdrawn ? 'withdrawn' : 'refused';
}

/** Everything that follows from the events on a given day (`today` is YYYY-MM-DD). */
export function viewCase(c: DsarCase, today: string): CaseView {
  const received = receivedOf(c);
  const plan = orderRequestedRights(received.rights, {
    recipientListRequested: received.recipientListRequested,
  });
  const entries = new Map<RightStepId, Entry>();
  const attempted = new Set<RightStepId>();
  const tried = new Set<RightStepId>();
  const withdrawn = new Set<RightId>();
  let withdrawal: { performedAt: string; recordedAt: string } | undefined;
  let promisedUntil: string | undefined;
  let interimOn: string | undefined;
  let promised = '';
  const given = new Map<RightId, { on: string; withdrawn: boolean }>();
  let closeRecorded = false;
  for (const e of c.events) {
    if (e.type === 'step_settled') {
      entries.set(e.step, {
        outcome: e.outcome,
        performedAt: happenedAt(e),
        recordedAt: e.at,
        ...(e.cause ? { cause: e.cause } : {}),
        ...(e.partly !== undefined ? { partly: e.partly } : {}),
      });
    } else if (e.type === 'step_attempted') {
      attempted.add(e.step);
      if (realAttempt(e, e.step)) tried.add(e.step);
    } else if (e.type === 'step_reopened')
      for (const id of stepsResting(e.step, plan.steps)) {
        entries.delete(id);
        attempted.delete(id);
        tried.delete(id);
      }
    else if (e.type === 'request_withdrawn') {
      for (const id of e.rights) withdrawn.add(id);
      withdrawal = { performedAt: e.withdrawnAt, recordedAt: e.at };
    } else if (e.type === 'interim_answer') {
      const on = onDay(e.sentAt);
      interimOn ??= on;
      promised = e.promised;
      for (const id of e.resultsGiven)
        if (!given.has(id)) given.set(id, { on, withdrawn: withdrawn.has(id) });
    } else if (e.type === 'extended') promisedUntil = e.promisedUntil;
    else if (e.type === 'closed') closeRecorded = true;
  }
  const settled = new Map<RightStepId, StepOutcome>();
  const partly = new Set<RightStepId>();
  for (const [id, s] of entries) {
    settled.set(id, s.outcome);
    if (s.partly) partly.add(id);
  }
  const context = { tried, partly, withdrawn };
  if (withdrawal)
    for (const s of plan.steps)
      if (!settled.has(s.id) && endsByWithdrawal(s, settled, context)) {
        const outcome = 'not_carried_out';
        settled.set(s.id, outcome);
        entries.set(s.id, { outcome, cause: 'request_withdrawn', partly: false, ...withdrawal });
      }

  const steps = plan.steps.map((s): CaseStep => {
    const entry = entries.get(s.id);
    const waitsFor = s.dependsOn.filter((d) => !settled.has(d));
    const status: StepStatus = entry
      ? 'settled'
      : waitsFor.length > 0
        ? 'waiting'
        : attempted.has(s.id)
          ? 'attempted'
          : 'ready';
    const allowed = entry ? [] : allowedOutcomes(s.id, plan.steps, settled, context);
    return { ...s, status, waitsFor, allowed, tried: tried.has(s.id), ...entry };
  });
  const extended = promisedUntil !== undefined;
  const deadline = responseDeadline(received.receivedAt, { extended });
  const dueDate = promisedUntil ?? deadline.deadline;
  const openSteps = steps.filter((s) => s.status !== 'settled').map((s) => s.id);
  const answer = entries.get('answer_person');
  const answeredOn = answer?.performedAt ? onDay(answer.performedAt) : undefined;
  // A case object that skipped `parseCase` may hold a closing entry that was never allowed.
  const closed = closeRecorded && openSteps.length === 0 && answer?.outcome === 'done';
  const late = (answeredOn ?? today) > dueDate;
  const suspendedDays = suspendedDaysOf(c.events);
  const results: Partial<Record<RightId, RightResult>> = {};
  for (const id of RIGHT_IDS)
    if (received.rights.includes(id)) results[id] = resultOf(id, steps, withdrawn.has(id));
  const ended = Object.values(results);
  const rightAnswers: Partial<Record<RightId, RightAnswer>> = {};
  for (const id of RIGHT_IDS) {
    const first = given.get(id);
    const on = first?.on ?? answeredOn;
    if (results[id] === undefined || on === undefined) continue;
    // As the letter stated it: a later withdrawal does not change what the person was told.
    const result = first ? resultOf(id, steps, first.withdrawn) : results[id];
    rightAnswers[id] = { result, answeredOn: on, inTime: on <= dueDate };
  }
  const worked = steps
    .flatMap((s) =>
      WORK_STEPS.includes(s.id) && s.performedAt && (s.outcome === 'done' || s.partly)
        ? [onDay(s.performedAt)]
        : [],
    )
    .sort();
  const completedOn = ended.includes('open') ? undefined : worked.at(-1);
  return {
    id: c.id,
    closed,
    steps,
    warnings: plan.warnings,
    deadline,
    extended,
    ...(promisedUntil !== undefined ? { promisedUntil } : {}),
    dueDate,
    ...(suspendedDays > 0
      ? {
          suspended: {
            date: nextWorkingDay(addDays(promisedUntil ?? deadline.safeDate, suspendedDays)),
            days: suspendedDays,
            contested: true as const,
          },
        }
      : {}),
    withdrawn: [...withdrawn],
    results,
    result: WORST_FIRST.find((x) => ended.includes(x)) ?? 'open',
    needsRemedies: ended.some(
      (x) => x === 'refused' || x === 'not_carried_out' || x === 'partly_carried_out',
    ),
    ...(answeredOn !== undefined ? { answeredOn } : {}),
    ...(interimOn !== undefined
      ? {
          interim: {
            sentOn: interimOn,
            beforeDueDate: interimOn <= dueDate,
            promised,
            promisePassed: (answeredOn ?? today) > promised,
            contested: true as const,
            textPl: `Odpowiedź tymczasowa z ${interimOn}. O tym, czy liczy się ona do terminu z ${formatArticle(art(12, 3), 'pl')}, rozstrzyga prawnik.`,
            sourceUrl: LEGAL_SOURCES.rodo.url,
          },
        }
      : {}),
    awaitsFinalAnswer: interimOn !== undefined && answer === undefined,
    rightAnswers,
    ...(completedOn !== undefined ? { completedOn } : {}),
    recordedLater: steps
      .filter((s) => s.performedAt && s.recordedAt && onDay(s.recordedAt) > onDay(s.performedAt))
      .map((s) => s.id),
    daysLeft: daysUntil(dueDate, today),
    overdue: !closed && late,
    closedLate: closed && late,
    openSteps,
  };
}

const sameInstant = (a: string, b: string): boolean => Date.parse(a) === Date.parse(b);

/** The time of an action lies between the request and the entry, and after what it rests on. */
function checkPerformed(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'step_settled' | 'step_attempted' }>,
  view: CaseView,
  step: CaseStep,
): void {
  if (e.performedAt === undefined) return;
  if (e.step === 'answer_person') fail('Give the time of the answer as "sentAt"');
  const time = Date.parse(e.performedAt);
  if (time > Date.parse(e.at)) fail('"performedAt" cannot be later than the entry');
  if (time < Date.parse(receivedOf(c).receivedAt))
    fail('"performedAt" cannot be older than the request');
  const before = view.steps.find(
    (s) => step.dependsOn.includes(s.id) && s.performedAt && Date.parse(s.performedAt) > time,
  );
  if (before) fail(`"${e.step}" cannot have been done before "${before.id}"`);
  if (
    c.events.some(
      (x) => x.type === 'step_attempted' && x.step === e.step && Date.parse(happenedAt(x)) > time,
    )
  )
    fail('"performedAt" cannot be older than the last attempt');
}

/** A letter to the person reports what came before it, and says so when a right was not met. */
function checkSent(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'step_settled' | 'interim_answer' }>,
  view: CaseView,
): void {
  const sent = Date.parse(happenedAt(e));
  if (sent > Date.parse(e.at)) fail('Record the answer after it was sent');
  if (sent < Date.parse(receivedOf(c).receivedAt))
    fail('The answer cannot be older than the request');
  const reported = ['step_settled', 'step_attempted', 'interim_answer', 'request_withdrawn'];
  if (c.events.some((x) => reported.includes(x.type) && Date.parse(happenedAt(x)) > sent))
    fail('The answer cannot be older than the steps it reports');
  if (view.needsRemedies && e.statesRemedies !== true)
    fail(
      'A right was refused or not carried out in full. The answer must say why and name the complaint and the court (Art. 12(4)); confirm it with "statesRemedies"',
    );
}

const DELIVERIES: readonly RightStepId[] = ['deliver_access', 'deliver_portable_set'];

/** `allowedOutcomes` already asked for an attempt, except for an erasure held back on purpose. */
function causeFits(cause: NotCarriedOutCause, view: CaseView, step: CaseStep): boolean {
  if (cause === 'request_withdrawn') return step.rights.every((id) => view.withdrawn.includes(id));
  if (cause === 'delivery_returned') return DELIVERIES.includes(step.id) || !step.tried;
  return step.tried && !DELIVERIES.includes(step.id);
}

function checkNotCarriedOut(
  e: Extract<DsarEvent, { type: 'step_settled' }>,
  view: CaseView,
  step: CaseStep,
): void {
  const { cause, partly } = e;
  if (cause === undefined) return fail('"not_carried_out" needs a "cause"');
  if (partly === undefined)
    return fail('"not_carried_out" needs "partly": did it change anything all the same?');
  if (partly && (cause === 'no_effect' || !step.tried))
    return fail('Nothing can have changed in part without an attempt that had an effect');
  if (!causeFits(cause, view, step)) fail(`The cause "${cause}" does not fit "${e.step}" here`);
}

function checkSettled(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'step_settled' }>,
  view: CaseView,
  step: CaseStep,
): void {
  if (!step.allowed.includes(e.outcome)) {
    const hint =
      e.outcome === 'not_carried_out' && step.allowed.includes('done')
        ? '. Record the attempt first'
        : '';
    fail(
      `Step "${e.step}" cannot end as "${e.outcome}" after what was decided; possible: ${step.allowed.join(', ')}${hint}`,
    );
  }
  if (e.evidence === undefined) fail(`Step "${e.step}" needs a reference to the proof`);
  if (e.outcome !== 'done' && !explains(e.reason))
    fail(`Step "${e.step}" needs a reason in words for "${e.outcome}"`);
  if (e.outcome === 'not_carried_out') checkNotCarriedOut(e, view, step);
  else if (e.cause !== undefined || e.partly !== undefined)
    fail('"cause" and "partly" belong to "not_carried_out"');
  // "The run finished" is not "the data is gone": only a closable assessment counts.
  if (
    e.step === 'erase' &&
    e.outcome === 'done' &&
    !(e.closure?.canConfirm === true && e.closure.decision === 'closable')
  )
    fail('Erasure is not settled while the assessment of the run is not "closable"');
  if (e.step === 'erase' && (e.outcome === 'done' || e.closure)) {
    const run = c.events.findLast((x) => realAttempt(x, 'erase'));
    // The last recorded run counts. A later one replaces it only when it is recorded too.
    if (run?.type === 'step_attempted' && run.closure?.reportId !== e.closure?.reportId)
      fail('The assessment is about another run than the last attempt. Record that run first');
  }
  checkPerformed(c, e, view, step);
  if (e.step === 'answer_person') checkSent(c, e, view);
  else if (e.sentAt !== undefined || e.statesRemedies !== undefined)
    fail('"sentAt" and "statesRemedies" belong to the answer to the person');
}

const finallyAnswered = (view: CaseView): boolean =>
  view.steps.some((s) => s.id === 'answer_person' && s.status === 'settled');

/** Only work that was tried and waits may be open: everything else can simply be finished. */
function checkInterim(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'interim_answer' }>,
  view: CaseView,
): void {
  if (finallyAnswered(view)) return fail('The final answer was already sent');
  if (e.evidence === undefined) return fail('An interim answer needs a reference to the letter');
  const open = view.steps.filter(
    (s) => s.status !== 'settled' && s.id !== 'answer_person' && s.id !== 'minimise_case_file',
  );
  const pending = open.filter((s) => s.tried && WORK_STEPS.includes(s.id));
  if (pending.length === 0)
    return fail('No work waits for anybody else. Send the final answer when the steps are settled');
  const behind = new Set(pending.flatMap((s) => [...stepsResting(s.id, view.steps)]));
  const missing = open.filter((s) => !behind.has(s.id) || REOPENABLE.includes(s.id));
  if (missing.length > 0)
    return fail(`Settle first what depends on you: ${missing.map((s) => s.id).join(', ')}`);
  const untold = e.resultsGiven.find((id) => (view.results[id] ?? 'open') === 'open');
  if (untold) return fail(`The right "${untold}" has no result yet`);
  if (e.promised < onDay(e.sentAt)) return fail('The promised date is older than the letter');
  checkSent(c, e, view);
}

function checkWithdrawn(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'request_withdrawn' }>,
  view: CaseView,
): void {
  const received = receivedOf(c);
  if (finallyAnswered(view)) return fail('The final answer was already sent');
  if (e.rights.some((id) => !received.rights.includes(id)))
    return fail('Only a right that was requested can be taken back');
  if (e.rights.some((id) => view.withdrawn.includes(id)))
    return fail('This right was already taken back');
  if (e.evidence === undefined)
    return fail('A withdrawal needs a reference to the message of the person');
  if (Date.parse(e.withdrawnAt) > Date.parse(e.at))
    return fail('Record the withdrawal after it arrived');
  if (Date.parse(e.withdrawnAt) < Date.parse(received.receivedAt))
    return fail('The withdrawal cannot be older than the request');
}

/** Only findings and decisions are looked at again, never the work itself. */
const REOPENABLE: readonly RightStepId[] = [
  'match_person',
  'confirm_identity',
  'clarify_scope',
  'decide_access',
  'decide_portability',
  'decide_restriction',
  'decide_rectification',
  'review_automated_decision',
  'decide_objection',
  'decide_erasure',
];

/**
 * Reopening after an effect would let the case end as if it had never happened, or let a copy be
 * made from data already changed. A correction then needs a further answer or a new case.
 */
function checkReopened(
  c: DsarCase,
  e: Extract<DsarEvent, { type: 'step_reopened' }>,
  view: CaseView,
): void {
  const step = view.steps.find((s) => s.id === e.step);
  if (!step) return fail(`Step "${e.step}" does not belong to this request`);
  if (!REOPENABLE.includes(e.step)) return fail(`Only a decision is reopened, not "${e.step}"`);
  if (step.status !== 'settled') return fail(`Step "${e.step}" is not settled yet`);
  if (e.evidence === undefined) return fail(`Reopening "${e.step}" needs a reference to the proof`);
  if (!explains(e.reason)) return fail(`Reopening "${e.step}" needs a reason in words`);
  if (view.answeredOn !== undefined || view.interim)
    return fail('The person was already answered. Send a further answer or open a new case');
  if (step.rights.every((id) => view.withdrawn.includes(id)))
    return fail('The person took this right back. Open a new case for a new request');
  const resting = stepsResting(e.step, view.steps);
  const effect = view.steps.find(
    (s) =>
      EFFECTS.includes(s.id) &&
      resting.has(s.id) &&
      (s.outcome === 'done' || c.events.some((x) => realAttempt(x, s.id))),
  );
  if (effect)
    return fail(
      `Step "${e.step}" cannot be reopened: "${effect.id}" was already done or attempted. Send a further answer or open a new case`,
    );
}

function checkEvent(c: DsarCase, e: DsarEvent): void {
  const last = c.events.at(-1);
  if (last && Date.parse(e.at) < Date.parse(last.at))
    fail('Entries are added in order of time; this one is older than the last entry');
  if (last?.type === 'closed') fail('The case is closed. Open a new case for a new request');
  const view = viewCase(c, onDay(e.at));

  switch (e.type) {
    case 'received':
      return fail('A case has one receipt. Open a new case for another request');
    case 'step_attempted':
    case 'step_settled': {
      const step = view.steps.find((s) => s.id === e.step);
      if (!step) return fail(`Step "${e.step}" does not belong to this request`);
      if (step.status === 'settled') return fail(`Step "${e.step}" is already settled`);
      if (step.waitsFor.length > 0)
        return fail(`Step "${e.step}" waits for: ${step.waitsFor.join(', ')}`);
      if (e.type === 'step_settled') checkSettled(c, e, view, step);
      else {
        if (!step.allowed.includes('done')) fail(`Step "${e.step}" was not approved`);
        checkPerformed(c, e, view, step);
      }
      return;
    }
    case 'step_reopened':
      checkReopened(c, e, view);
      return;
    case 'interim_answer':
      checkInterim(c, e, view);
      return;
    case 'request_withdrawn':
      checkWithdrawn(c, e, view);
      return;
    case 'identity_question':
    case 'suspension_decided':
      if (Date.parse(e.askedAt) < Date.parse(receivedOf(c).receivedAt))
        return fail('The question cannot be older than the request');
      if (e.type === 'identity_question') {
        if (Date.parse(e.askedAt) > Date.parse(e.at))
          return fail('Record the question after it was asked');
        if (onDay(e.askedAt) > view.deadline.deadline)
          return fail('The deadline has passed; a question about identity came too late');
        if (view.steps.some((s) => s.id === 'confirm_identity' && s.status === 'settled'))
          return fail('The identity check is already settled');
      } else {
        const asked = e.askedAt;
        if (!c.events.some((x) => x.type === 'identity_question' && sameInstant(x.askedAt, asked)))
          return fail('Record the question first, with the doubt and what was asked');
        if (Date.parse(e.answeredAt) < Date.parse(e.askedAt))
          return fail('The answer cannot be older than the question');
        if (Date.parse(e.answeredAt) > Date.parse(e.at))
          return fail('A suspension is recorded after the answer arrived');
        if (c.events.some((x) => x.type === 'suspension_decided' && sameInstant(x.askedAt, asked)))
          return fail('This question already has a decision');
      }
      return;
    case 'extended': {
      const latest = responseDeadline(receivedOf(c).receivedAt, { extended: true }).deadline;
      if (view.extended) return fail('The period can be extended only once');
      if (Date.parse(e.personToldAt) > Date.parse(e.at))
        return fail('Record the extension after the person was told');
      if (Date.parse(e.personToldAt) < Date.parse(receivedOf(c).receivedAt))
        return fail('The notice cannot be older than the request');
      if (onDay(e.personToldAt) > view.deadline.deadline)
        return fail('The person must be told about an extension before the first deadline passes');
      if (e.evidence === undefined) return fail('An extension needs a reference to the notice');
      if (!explains(e.reason)) return fail('An extension needs a reason in words');
      if (e.promisedUntil <= view.deadline.deadline)
        return fail('The promised date is within the first deadline; no extension is needed');
      if (e.promisedUntil > latest)
        return fail(`The promised date is later than the law allows (${latest})`);
      return;
    }
    case 'closed':
      if (view.openSteps.length > 0)
        return fail(`The case still has open steps: ${view.openSteps.join(', ')}`);
  }
}

/** Open a case with its receipt. */
export function openCase(
  id: string,
  receipt: Omit<Extract<DsarEventInput, { type: 'received' }>, 'type'>,
): DsarCase {
  const number = note.safeParse(id);
  if (!number.success) {
    throw new StonekeepError('CONFIG', `Invalid case number:\n${formatZodError(number.error)}`);
  }
  const event = parseEvent({ ...receipt, type: 'received' }) as Received;
  if (Date.parse(event.receivedAt) > Date.parse(event.at))
    fail('A request cannot be recorded before it was received');
  return {
    version: 1,
    id: number.data,
    timeZone: DSAR_TIME_ZONE,
    events: [event],
  };
}

/** Add one entry. Returns a new case and leaves the given one unchanged; throws when not allowed. */
export function addCaseEvent(c: DsarCase, input: DsarEventInput): DsarCase {
  const event = parseEvent(input);
  checkEvent(c, event);
  return { ...c, events: [...c.events, event] };
}

/** Read a saved case by replaying it, so an edited file cannot hold a state that was not allowed. */
export function parseCase(json: unknown): DsarCase {
  const parsed = z
    .object({
      version: z.literal(1),
      id: note,
      timeZone: z.literal(DSAR_TIME_ZONE),
      events: z.array(z.unknown()).min(1),
    })
    .strict()
    .safeParse(json);
  if (!parsed.success) {
    throw new StonekeepError('CONFIG', `Invalid case file:\n${formatZodError(parsed.error)}`);
  }
  const [first, ...rest] = parsed.data.events.map(parseEvent);
  if (first?.type !== 'received') return fail('The first entry of a case must be its receipt');
  return rest.reduce((c, e) => addCaseEvent(c, e), openCase(parsed.data.id, first));
}
