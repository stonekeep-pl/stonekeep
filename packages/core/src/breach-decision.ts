/**
 * Decision card for a personal data breach (GDPR Art. 33 and 34).
 *
 * The card records facts, what is still unknown and who decided what. It only
 * suggests: the decision is a separate record made by a person. An unknown fact
 * never leads to `probably_not`, and data categories are signals to check, not
 * a verdict.
 *
 * Pure and text-free: every code has a key in `BREACH_LABEL_KEYS`, so a renderer
 * can map all of them. Times are instants (ISO 8601 with an offset), never local
 * wall-clock values. Free-text fields must not hold names or data values.
 */
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { StonekeepError, errorMessage } from './errors.js';
import { RODO_FACTS, art, type ArticleRef } from './legal.js';
import { parseYamlText } from './yaml-text.js';

// ---------------------------------------------------------------------------
// Codes

const ANSWERS = ['yes', 'no', 'unknown'] as const;
const PARTIAL_ANSWERS = ['yes', 'partly', 'no', 'unknown'] as const;
const ROLES = ['controller', 'processor'] as const;
const RECIPIENTS = [
  /** Established that nobody obtained the data. */
  'nobody',
  'trusted',
  'known_not_trusted',
  /** Someone has the data, but it is not known who (theft, loss in public). */
  'unidentified',
  'public',
  /** Not known whether anyone has the data. */
  'unknown',
] as const;
/** Kinds of damage named in recital 85, plus health and safety. */
const HARMS = [
  'loss_of_control',
  'limitation_of_rights',
  'discrimination',
  'identity_theft_or_fraud',
  'financial_loss',
  'pseudonymisation_reversed',
  'reputation_damage',
  'professional_secrecy_lost',
  'health_or_safety',
  'other_disadvantage',
] as const;
const SEVERITIES = ['limited', 'serious', 'unknown'] as const;
const MEASURES = [
  'access_revoked',
  'credentials_reset',
  'keys_rotated',
  'vulnerability_closed',
  'device_wiped',
  'data_recovered',
  'deletion_confirmed',
  'backup_restored',
  'publication_removed',
  'people_warned',
  'other',
] as const;
const SUGGESTIONS = ['notify', 'probably_not', 'needs_decision'] as const;
const REASONS_FOR = [
  'not_encrypted',
  'partly_encrypted',
  'key_compromised',
  'non_public_data_included',
  'data_published',
  'recipient_not_trusted',
  'recipient_unidentified',
  'data_not_restored',
  'data_partly_restored',
  'effects_not_reversible',
  'vulnerable_people',
  'harm_possible',
  'harm_serious',
  /** Judged `limited`, although this kind of harm is often serious. */
  'limited_harm_to_confirm',
  'category_often_high_risk',
  'category_not_classified',
  'measures_not_sufficient',
] as const;
const REASONS_AGAINST = [
  'data_unreadable',
  'data_already_public',
  'recipient_trusted',
  'data_restored',
  'effects_reversible',
  'no_harm_identified',
  'harm_limited',
  'high_risk_removed',
] as const;
/** Why a decision may not rest on the recorded facts. */
const REVIEW_REASONS = [
  'facts_changed',
  /** Entered together with the facts but dated before the entry: the order is not known. */
  'facts_entered_with_decision',
] as const;
const LIMITS = [
  'breach_not_established',
  'controller_decides',
  'facts_conflict',
  'facts_missing',
] as const;
const SUBJECTS = ['authority', 'people'] as const;
/** `notify_preliminary`: notify the authority now, complete the information later (Art. 33(4)). */
const OUTCOMES = ['notify', 'notify_preliminary', 'do_not_notify'] as const;
const DEADLINE_STATES = [
  'not_running',
  'running',
  'passed',
  'notified_in_time',
  'notified_late',
] as const;
const NO_DEADLINE_REASONS = ['awareness_not_set', 'role_is_processor'] as const;
const EXCEPTIONS = [
  'a_data_unreadable',
  'b_high_risk_removed',
  'c_disproportionate_effort',
] as const;
const EXCEPTION_STATES = ['applies', 'does_not_apply', 'unknown'] as const;
const COMMUNICATION_FORMS = ['individual', 'public_communication'] as const;
const AUTHORITIES = ['uodo', 'to_be_confirmed'] as const;
const AUTHORITY_REASONS = [
  'polish_establishment_only',
  'establishment_unknown',
  'not_established_in_poland',
  'cross_border',
  'cross_border_unknown',
] as const;
const DUTIES = [
  'document_breach',
  'phased_information_possible',
  'give_reasons_for_delay',
  'inform_controller_without_undue_delay',
] as const;
const ISSUES = [
  'awareness_not_recorded',
  'awareness_after_establishment',
  'awareness_after_processor_report',
  'awareness_before_detection',
  'establishment_before_detection',
  'event_after_detection',
  'notified_before_awareness',
  'time_in_future',
  'no_breach_type',
  /** No possible harm listed, yet its severity is `serious`. */
  'harm_facts_conflict',
  /** Confidentiality breached, yet nobody obtained the data. */
  'recipients_conflict',
] as const;

export type BreachAnswer = (typeof ANSWERS)[number];
export type BreachRole = (typeof ROLES)[number];
export type BreachHarm = (typeof HARMS)[number];
export type BreachSuggestion = (typeof SUGGESTIONS)[number];
export type BreachReasonFor = (typeof REASONS_FOR)[number];
export type BreachReasonAgainst = (typeof REASONS_AGAINST)[number];
export type BreachReviewReason = (typeof REVIEW_REASONS)[number];
export type BreachSuggestionLimit = (typeof LIMITS)[number];
export type BreachDecisionSubject = (typeof SUBJECTS)[number];
export type BreachDecisionOutcome = (typeof OUTCOMES)[number];
export type BreachDeadlineState = (typeof DEADLINE_STATES)[number];
export type BreachException = (typeof EXCEPTIONS)[number];
export type BreachExceptionState = (typeof EXCEPTION_STATES)[number];
export type BreachDutyCode = (typeof DUTIES)[number];
export type BreachIssue = (typeof ISSUES)[number];

// ---------------------------------------------------------------------------
// Facts

const INSTANT = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Epoch milliseconds, or null for anything that is not an unambiguous instant. */
function parseInstant(value: string): number | null {
  const date = INSTANT.exec(value)?.[1];
  if (date === undefined) return null;
  // Date.parse may roll 30 February over to March.
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Stored as UTC, so the same moment written with two offsets is not a change. */
const instant = z.string().transform((value, ctx) => {
  const ms = parseInstant(value);
  if (ms !== null) return new Date(ms).toISOString();
  ctx.addIssue({ code: 'custom', message: 'not an ISO 8601 instant with an offset' });
  return z.NEVER;
});
const optionalInstant = instant.nullable().default(null);
const answer = z.enum(ANSWERS).default('unknown');
const text = z.string().trim().min(1);
const setOf = <T extends string>(item: z.ZodType<T>) =>
  z.array(item).transform((items) => [...new Set(items)].sort());

/** Codes of the built-in rules, and `configured` for anything they do not classify. */
export const BREACH_DATA_CATEGORIES = [
  'contact',
  'identity',
  'government_id',
  'financial',
  'location',
  'online_identifier',
  'demographic',
  'special_category',
  'health',
  'credential',
  'configured',
] as const;
type DataCategory = (typeof BREACH_DATA_CATEGORIES)[number];

/** What people type instead of a code, without diacritics. The first match wins. */
const CATEGORY_HINTS: readonly (readonly [RegExp, DataCategory])[] = [
  [/zdrow|medycz|pacjent|chorob|health|medical/, 'health'],
  [/e_?mail|telefon|kontakt|phone/, 'contact'],
  [/adres_ip|cookie|urzadzen|internet/, 'online_identifier'],
  [/pesel|dowod|paszport|(^|_)nip(_|$)|passport/, 'government_id'],
  [/hasl|uwierzyteln|password/, 'credential'],
  [/kart|platn|bank|finans|rachun|iban|wynagrodz|zarob|dochod|card|salary/, 'financial'],
  [/szczegoln|religi|wyznan|polity|seksual|biometr|genetycz|etnicz|rasow/, 'special_category'],
  [/adres|lokaliz|address/, 'location'],
  [/urodz|plec|wiek|obywatel|birth/, 'demographic'],
  [/nazwisk|(^|_)imi(e|ona)|login|tozsamo/, 'identity'],
];

function suggestCategory(typed: string): DataCategory | undefined {
  const plain = typed
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_');
  return (
    BREACH_DATA_CATEGORIES.find((c) => c === plain) ??
    CATEGORY_HINTS.find(([pattern]) => pattern.test(plain))?.[1]
  );
}

/** An unknown code would silently count as harmless, so it is refused with a hint. */
const dataCategory = z.string().transform((typed, ctx): DataCategory => {
  const known = BREACH_DATA_CATEGORIES.find((c) => c === typed.trim());
  if (known !== undefined) return known;
  const hint = suggestCategory(typed);
  ctx.addIssue({
    code: 'custom',
    message: `unknown data category${hint === undefined ? '' : `, did you mean "${hint}"?`}; allowed: ${BREACH_DATA_CATEGORIES.join(', ')} (configured = other)`,
  });
  return z.NEVER;
});

/** People are never derived from table rows: one person can have many records. */
const peopleCount = z
  .object({
    min: z.number().int().nonnegative(),
    max: z.number().int().nonnegative(),
    /** True only for a verified count of unique people. */
    certain: z.boolean(),
  })
  .strict()
  .refine((p) => p.min <= p.max, 'min is greater than max')
  .refine((p) => !p.certain || p.min === p.max, 'a certain count needs min equal to max');

const factsSchema = z
  .object({
    role: z.enum(ROLES),
    /** When the event happened, if known. */
    occurredAt: optionalInstant,
    /** When the incident was first noticed. Does not start the 72 hours. */
    detectedAt: instant,
    /**
     * When it was established that personal data was breached, by whoever did it
     * first (a processor, for example). For a breach the controller established
     * itself this is the same moment as `controllerAwareAt`.
     */
    breachEstablishedAt: optionalInstant,
    /**
     * When the controller established the breach ("stwierdzenie naruszenia",
     * "having become aware"). The only start of the 72 hours.
     */
    controllerAwareAt: optionalInstant,
    /** What the awareness time is based on, e.g. confirmation from the logs. */
    awarenessBasis: text.nullable().default(null),
    /** Notification sent to the supervisory authority. */
    notifiedAt: optionalInstant,
    /** People informed (Art. 34). */
    peopleInformedAt: optionalInstant,
    /** When the processor informed the controller (Art. 33(2)), on either side's card. */
    controllerInformedAt: optionalInstant,
    delayReasons: text.nullable().default(null),

    confidentiality: answer,
    integrity: answer,
    availability: answer,

    /** `yes` only when all affected data was encrypted with a method still considered strong. */
    encrypted: z.enum(PARTIAL_ANSWERS).default('unknown'),
    keyCompromised: answer,
    recipients: z.enum(RECIPIENTS).default('unknown'),
    /**
     * `yes` only when everything disclosed was already lawfully public about the
     * same people (an entrepreneur's CEIDG entry). `partly` when anything else was with it.
     */
    alreadyPublic: z.enum(PARTIAL_ANSWERS).default('unknown'),
    /** Correct, complete data available again. */
    backupRestored: z.enum(PARTIAL_ANSWERS).default('unknown'),
    /** Whether the effects for people can be undone. */
    reversible: answer,
    vulnerablePeople: answer,
    /** Harm that could follow. An empty list means a person checked and found none. */
    possibleHarm: z.union([z.literal('unknown'), setOf(z.enum(HARMS))]).default('unknown'),
    /** The most serious possible harm, as judged by a person. */
    harmSeverity: z.enum(SEVERITIES).default('unknown'),
    /** Recorded only; a measure does not lower the risk by itself. */
    measures: setOf(z.enum(MEASURES)).default([]),
    /** Art. 34(3)(b): later measures make the high risk unlikely. Judged by a person. */
    measuresRemoveHighRisk: answer,
    /** Art. 34(3)(c): informing each person would need disproportionate effort. */
    disproportionateEffort: answer,

    /** Categories from the scan or the datamap. Empty means not identified yet. */
    dataCategories: z
      .array(dataCategory)
      .transform((items) => [...new Set(items)].sort())
      .default([]),
    records: z.number().int().nonnegative().nullable().default(null),
    people: peopleCount.nullable().default(null),

    establishedInPoland: answer,
    crossBorder: answer,
  })
  .strict();

export type BreachFacts = z.output<typeof factsSchema>;
/** Facts as entered; anything left out is stored as unknown. */
export type BreachFactsInput = z.input<typeof factsSchema>;
export type BreachFactKey = keyof BreachFacts;

const factKey = factsSchema.keyof();

/** Facts about what was done later. They do not call an earlier decision into question. */
const FOLLOW_UP_FACTS: ReadonlySet<BreachFactKey> = new Set([
  'notifiedAt',
  'peopleInformedAt',
  'controllerInformedAt',
  'delayReasons',
  'awarenessBasis',
]);

type InstantFactKey =
  | 'occurredAt'
  | 'detectedAt'
  | 'breachEstablishedAt'
  | 'controllerAwareAt'
  | 'notifiedAt'
  | 'peopleInformedAt'
  | 'controllerInformedAt';

/** Facts that hold an instant. */
export const BREACH_INSTANT_FACTS: readonly InstantFactKey[] = [
  'occurredAt',
  'detectedAt',
  'breachEstablishedAt',
  'controllerAwareAt',
  'controllerInformedAt',
  'notifiedAt',
  'peopleInformedAt',
];

// ---------------------------------------------------------------------------
// Card, decisions and history

const decisionSchema = z
  .object({
    outcome: z.enum(OUTCOMES),
    /** Function of the person who decided, not a name. */
    role: text,
    decidedAt: instant,
    justification: text,
    /** On a processor's card: the controller made this decision and passed it on. */
    relayedFromController: z.boolean().default(false),
    /** Card revision that recorded the decision. */
    revision: z.number().int().positive(),
  })
  .strict();

/** A decision made by a person. Stonekeep never fills it in. */
export type BreachDecision = z.output<typeof decisionSchema>;

const metaShape = {
  /** When the entry was made, not when the fact happened. */
  at: instant,
  /** Function of the person who made the entry, not a name. */
  role: text,
  reason: text,
};
const metaSchema = z.object(metaShape);
export type BreachEntryMeta = z.input<typeof metaSchema>;

const entryShape = { revision: z.number().int().positive(), ...metaShape };
const entrySchema = z.discriminatedUnion('kind', [
  z.object({ ...entryShape, kind: z.literal('created'), facts: factsSchema }).strict(),
  z
    .object({
      ...entryShape,
      kind: z.literal('fact'),
      field: factKey,
      oldValue: z.unknown(),
      newValue: z.unknown(),
    })
    .strict(),
  z
    .object({
      ...entryShape,
      kind: z.literal('decision'),
      subject: z.enum(SUBJECTS),
      oldValue: decisionSchema.nullable(),
      newValue: decisionSchema,
    })
    .strict(),
]);

export type BreachHistoryEntry = z.output<typeof entrySchema>;

const cardSchema = z
  .object({
    version: z.literal(1),
    id: text,
    facts: factsSchema,
    decisions: z
      .object({ authority: decisionSchema.nullable(), people: decisionSchema.nullable() })
      .strict(),
    /** Append-only. The first entry holds the facts as first recorded. */
    history: z.array(entrySchema).min(1),
  })
  .strict();

export type BreachCard = z.output<typeof cardSchema>;

export type BreachCardProblem =
  | 'decision_superseded'
  | 'invalid_input'
  | 'deadline_change_not_confirmed'
  | 'entry_out_of_order'
  | 'history_mismatch'
  | 'local_time_unclear';

/** Names fields, never their values. */
export class BreachCardError extends StonekeepError {
  readonly problem: BreachCardProblem;
  readonly fields: readonly string[];

  constructor(problem: BreachCardProblem, fields: readonly string[], detail: string) {
    super('CONFIG', `Breach card: ${detail}${fields.length > 0 ? ` (${fields.join(', ')})` : ''}`);
    this.name = 'BreachCardError';
    this.problem = problem;
    this.fields = fields;
  }
}

/** zod's own messages can quote the rejected value; only those written in this file are shown. */
function validate<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data as z.output<S>;
  const fields = parsed.error.issues.flatMap((i) =>
    i.code === 'unrecognized_keys'
      ? i.keys.map((k) => [...i.path, k].join('.'))
      : [i.path.join('.')],
  );
  const own = parsed.error.issues.flatMap((i) => (i.code === 'custom' ? [i.message] : []));
  throw new BreachCardError(
    'invalid_input',
    [...new Set(fields)],
    ['invalid input', ...new Set(own)].join(': '),
  );
}

/** Entry metadata. Entries cannot be dated before the ones already recorded. */
function nextEntry(card: BreachCard, meta: BreachEntryMeta) {
  const entry = validate(metaSchema, meta);
  const last = card.history.at(-1);
  if (last && Date.parse(entry.at) < Date.parse(last.at)) {
    throw new BreachCardError('entry_out_of_order', ['at'], 'entry is older than the last one');
  }
  return { ...entry, revision: (last?.revision ?? 0) + 1 };
}

export function createBreachCard(
  input: { id: string; facts: BreachFactsInput } & BreachEntryMeta,
): BreachCard {
  const { id, facts, ...meta } = validate(
    z.object({ id: text, facts: factsSchema, ...metaShape }),
    input,
  );
  return {
    version: 1,
    id,
    facts,
    decisions: { authority: null, people: null },
    history: [{ ...meta, revision: 1, kind: 'created', facts }],
  };
}

/**
 * Record new or corrected facts. Returns a new card with one history entry per
 * changed field. A change that moves or removes a known awareness time, the
 * deadline or the time of the notification must be confirmed, so a later clarification cannot do it by accident.
 */
export function updateBreachFacts(
  card: BreachCard,
  changes: Partial<BreachFactsInput>,
  meta: BreachEntryMeta & { confirmDeadlineChange?: boolean },
): BreachCard {
  const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
  const before = card.facts;
  const facts = validate(factsSchema, { ...before, ...given });
  const changed = factKey.options.filter((key) => !isDeepStrictEqual(before[key], facts[key]));
  if (changed.length === 0) return card;

  const awarenessMoved = before.controllerAwareAt !== null && changed.includes('controllerAwareAt');
  const deadline = deadlineOf(before).at;
  const deadlineMoved = deadline !== null && deadlineOf(facts).at !== deadline;
  // A removed or moved notification time changes whether the deadline was kept.
  const notificationMoved = before.notifiedAt !== null && changed.includes('notifiedAt');
  if (
    (awarenessMoved || deadlineMoved || notificationMoved) &&
    meta.confirmDeadlineChange !== true
  ) {
    throw new BreachCardError(
      'deadline_change_not_confirmed',
      changed.filter((k) => k === 'controllerAwareAt' || k === 'role' || k === 'notifiedAt'),
      'a change of the awareness time, the 72-hour deadline or the notification time must be confirmed',
    );
  }
  const entry = nextEntry(card, meta);
  return {
    ...card,
    facts,
    history: [
      ...card.history,
      ...changed.map((field) => ({
        ...entry,
        kind: 'fact' as const,
        field,
        oldValue: before[field],
        newValue: facts[field],
      })),
    ],
  };
}

export interface BreachDecisionInput {
  subject: BreachDecisionSubject;
  outcome: BreachDecisionOutcome;
  role: string;
  decidedAt: string;
  justification: string;
  /** Must be true on a processor's card: only the controller decides. */
  relayedFromController?: boolean;
  /** When the decision is entered; defaults to `decidedAt`. */
  at?: string;
}

/**
 * Record a person's decision. It may differ from the suggestion; earlier ones stay
 * in history. Entering the current decision again changes nothing.
 */
export function recordBreachDecision(card: BreachCard, input: BreachDecisionInput): BreachCard {
  const { subject, at, ...given } = input;
  validate(z.object({ subject: z.enum(SUBJECTS) }), { subject });
  // Art. 34 knows no preliminary communication.
  if (subject === 'people' && input.outcome === 'notify_preliminary') {
    throw new BreachCardError('invalid_input', ['outcome'], 'only for the supervisory authority');
  }
  if (card.facts.role === 'processor' && input.relayedFromController !== true) {
    throw new BreachCardError(
      'invalid_input',
      ['relayedFromController'],
      "a processor's card takes only a decision passed on by the controller, marked as such",
    );
  }
  const revision = (card.history.at(-1)?.revision ?? 0) + 1;
  const decision = validate(decisionSchema, { ...given, revision });
  const current = card.decisions[subject];
  if (current !== null && isDeepStrictEqual({ ...current, revision }, decision)) return card;
  // An old entry file used again must not bring back a decision that has been replaced.
  const replaced = card.history.some(
    (e) =>
      e.kind === 'decision' &&
      e.subject === subject &&
      isDeepStrictEqual({ ...e.newValue, revision }, decision),
  );
  const isOlder =
    current !== null && Date.parse(decision.decidedAt) < Date.parse(current.decidedAt);
  if (replaced || isOlder) {
    throw new BreachCardError(
      'decision_superseded',
      ['decidedAt'],
      `a newer decision is already recorded (${subject}); to change it, enter a new decision with its own time`,
    );
  }
  const entry = nextEntry(card, {
    at: at ?? decision.decidedAt,
    role: decision.role,
    reason: decision.justification,
  });
  if (Date.parse(decision.decidedAt) > Date.parse(entry.at)) {
    throw new BreachCardError('entry_out_of_order', ['decidedAt'], 'decision is newer than entry');
  }
  return {
    ...card,
    decisions: { ...card.decisions, [subject]: decision },
    history: [
      ...card.history,
      {
        ...entry,
        kind: 'decision',
        subject,
        oldValue: card.decisions[subject],
        newValue: decision,
      },
    ],
  };
}

/**
 * Validate a stored card. The history is replayed and must lead to the current
 * facts and decisions, so an edit made outside the history (for example a moved
 * awareness time) is reported. This catches mistakes, not deliberate forgery.
 */
export function parseBreachCard(value: unknown): BreachCard {
  const card = validate(cardSchema, value);
  const [first, ...rest] = card.history;
  if (first?.kind !== 'created' || first.revision !== 1) {
    throw new BreachCardError('history_mismatch', ['history.0'], 'history has no first entry');
  }
  const mismatch = new Set<string>();
  const facts: Record<string, unknown> = { ...first.facts };
  const decisions: BreachCard['decisions'] = { authority: null, people: null };
  let previous: BreachHistoryEntry = first;
  for (const [i, entry] of rest.entries()) {
    const path = `history.${i + 1}`;
    const step = entry.revision - previous.revision;
    if (step < 0 || step > 1 || Date.parse(entry.at) < Date.parse(previous.at)) mismatch.add(path);
    if (entry.kind === 'created') {
      mismatch.add(path);
    } else if (entry.kind === 'fact') {
      if (!isDeepStrictEqual(facts[entry.field], entry.oldValue)) mismatch.add(path);
      facts[entry.field] = entry.newValue;
    } else {
      if (!isDeepStrictEqual(decisions[entry.subject], entry.oldValue)) mismatch.add(path);
      decisions[entry.subject] = entry.newValue;
    }
    previous = entry;
  }
  for (const key of factKey.options) {
    if (!isDeepStrictEqual(facts[key], card.facts[key])) mismatch.add(`facts.${key}`);
  }
  for (const subject of SUBJECTS) {
    if (!isDeepStrictEqual(decisions[subject], card.decisions[subject])) {
      mismatch.add(`decisions.${subject}`);
    }
  }
  if (mismatch.size > 0) {
    throw new BreachCardError('history_mismatch', [...mismatch], 'history does not match the card');
  }
  return card;
}

// ---------------------------------------------------------------------------
// Time

/** Art. 33(1). Elapsed hours: a clock change, a weekend or a holiday does not extend them. */
const DEADLINE_MS = RODO_FACTS.breachNotifyHours * 3_600_000;

export type BreachDeadline =
  | { at: string; noDeadlineReason: null }
  | { at: null; noDeadlineReason: (typeof NO_DEADLINE_REASONS)[number] };

function deadlineOf(facts: BreachFacts): BreachDeadline {
  if (facts.role === 'processor') return { at: null, noDeadlineReason: 'role_is_processor' };
  if (facts.controllerAwareAt === null) return { at: null, noDeadlineReason: 'awareness_not_set' };
  const end = Date.parse(facts.controllerAwareAt) + DEADLINE_MS;
  return { at: new Date(end).toISOString(), noDeadlineReason: null };
}

/** An instant as local time with its offset, e.g. `2026-10-26T09:00:00+01:00`. */
export function instantInTimeZone(value: string | Date, timeZone: string): string {
  const ms = typeof value === 'string' ? parseInstant(value) : value.getTime();
  if (ms === null || Number.isNaN(ms)) {
    throw new BreachCardError('invalid_input', [], 'not an ISO 8601 instant with an offset');
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'longOffset',
  }).formatToParts(ms);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((p) => p.type === type)?.value ?? '';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const time = `${get('hour')}:${get('minute')}:${get('second')}`;
  return `${date}T${time}${get('timeZoneName').replace('GMT', '') || '+00:00'}`;
}

/**
 * Instants matching a wall-clock time typed by a person (`2026-10-25T02:30`).
 * Two results when the clock goes back, none when the hour is skipped: the
 * caller must ask, not guess.
 */
export function localTimeToInstants(local: string, timeZone: string): string[] {
  const base = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? parseInstant(`${local}Z`) : null;
  if (base === null) {
    throw new BreachCardError('invalid_input', [], 'not a local time like 2026-10-25T02:30');
  }
  // The offsets a day before and a day after cover both sides of a clock change.
  const found = [-86_400_000, 86_400_000].flatMap((shift) => {
    const offset = instantInTimeZone(new Date(base + shift), timeZone).slice(19);
    const candidate = new Date(`${local}:00${offset}`);
    return instantInTimeZone(candidate, timeZone).startsWith(local)
      ? [candidate.toISOString()]
      : [];
  });
  return [...new Set(found)].sort();
}

/** Local time with its zone and UTC next to it, e.g. for a printed report. */
export function describeInstant(value: string | Date, timeZone: string): string {
  const utc = `${instantInTimeZone(value, 'UTC').slice(0, 16).replace('T', ' ')} UTC`;
  if (timeZone === 'UTC') return utc;
  const local = instantInTimeZone(value, timeZone);
  return `${local.slice(0, 16).replace('T', ' ')} ${timeZone} (UTC${local.slice(19)}), ${utc}`;
}

/**
 * Instant from text typed by a person: either with an offset, or a local time in
 * `timeZone`. A local time that happened twice or never is refused, not guessed.
 */
export function resolveInstant(value: string, timeZone: string, field: string): string {
  const typed = value.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d{2}:)/, '$1T');
  const ms = parseInstant(typed);
  if (ms !== null) return new Date(ms).toISOString();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(typed) || parseInstant(`${typed}Z`) === null) {
    throw new BreachCardError(
      'invalid_input',
      [field],
      'expected a date and time, e.g. 2026-11-08T10:30 or 2026-11-08T09:30:00Z',
    );
  }
  const [first, second] = localTimeToInstants(typed, timeZone);
  if (first !== undefined && second === undefined) return first;
  throw new BreachCardError(
    'local_time_unclear',
    [field],
    first === undefined
      ? `this local time does not exist in ${timeZone} (clock change)`
      : `this local time happened twice in ${timeZone} (clock change); add the offset, e.g. +01:00`,
  );
}

// ---------------------------------------------------------------------------
// Entry files

const DEFAULT_TIME_ZONE = 'Europe/Warsaw';

/** One entry written by a person: new or corrected facts, decisions, or both. */
const entryFileSchema = z
  .object({
    /** Required for a new card; on an existing card it must match. */
    id: text.optional(),
    /** Function of the person who makes the entry, not a name. */
    role: text,
    reason: text,
    /** Zone for times written without an offset. */
    timeZone: text.default(DEFAULT_TIME_ZONE),
    facts: z.record(z.unknown()).default({}),
    decisions: z
      .array(
        z
          .object({
            subject: z.enum(SUBJECTS),
            outcome: z.enum(OUTCOMES),
            role: text,
            decidedAt: text,
            justification: text,
            relayedFromController: z.boolean().default(false),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export type BreachEntryFile = z.output<typeof entryFileSchema>;

/** Read an entry file (YAML or JSON). Errors name fields or the line, never values. */
export function parseBreachEntryFile(content: string): BreachEntryFile {
  let raw: unknown;
  try {
    raw = parseYamlText(content);
  } catch (error) {
    const line = /line (\d+)/.exec(errorMessage(error))?.[1];
    throw new BreachCardError(
      'invalid_input',
      line === undefined ? [] : [`line ${line}`],
      'the entry file is not valid YAML or JSON',
    );
  }
  const entry = validate(entryFileSchema, raw);
  try {
    instantInTimeZone(new Date(0), entry.timeZone);
  } catch {
    throw new BreachCardError('invalid_input', ['timeZone'], 'unknown time zone');
  }
  return entry;
}

/**
 * Apply an entry file: create the card when `card` is null, otherwise append to
 * it. `at` is when the entry is made.
 */
export function applyBreachEntry(
  card: BreachCard | null,
  entry: BreachEntryFile,
  options: { at: Date; confirmDeadlineChange?: boolean },
): BreachCard {
  const meta = { at: options.at.toISOString(), role: entry.role, reason: entry.reason };
  const facts: Record<string, unknown> = { ...entry.facts };
  for (const key of BREACH_INSTANT_FACTS) {
    const value = facts[key];
    if (typeof value === 'string') {
      facts[key] = resolveInstant(value, entry.timeZone, `facts.${key}`);
    }
  }
  let next: BreachCard;
  if (card === null) {
    if (entry.id === undefined) {
      throw new BreachCardError('invalid_input', ['id'], 'a new card needs an id');
    }
    // createBreachCard validates the facts.
    next = createBreachCard({ ...meta, id: entry.id, facts: facts as BreachFactsInput });
  } else {
    if (entry.id !== undefined && entry.id !== card.id) {
      throw new BreachCardError('invalid_input', ['id'], 'the entry belongs to another card');
    }
    next = updateBreachFacts(card, facts, {
      ...meta,
      confirmDeadlineChange: options.confirmDeadlineChange === true,
    });
  }
  for (const [i, decision] of entry.decisions.entries()) {
    next = recordBreachDecision(next, {
      ...decision,
      decidedAt: resolveInstant(decision.decidedAt, entry.timeZone, `decisions.${i}.decidedAt`),
      at: meta.at,
    });
  }
  return next;
}

// ---------------------------------------------------------------------------
// Assessment

export interface BreachReason<C extends string> {
  code: C;
  /** The recorded fact behind the reason. */
  fact: BreachFactKey;
}

export interface BreachAssessmentPart {
  suggestion: BreachSuggestion;
  reasonsFor: BreachReason<BreachReasonFor>[];
  reasonsAgainst: BreachReason<BreachReasonAgainst>[];
  /** Facts to establish. While any is missing, the suggestion is never `probably_not`. */
  missingFacts: BreachFactKey[];
  /** What the suggestion cannot account for. */
  limits: BreachSuggestionLimit[];
  decision: BreachDecision | null;
  /** Facts changed and nobody has reconsidered the decision since. */
  decisionNeedsReview: boolean;
  reviewReason: BreachReviewReason | null;
}

export interface BreachPeopleAssessment extends BreachAssessmentPart {
  /** Art. 34(3). Points a and b remove the duty; point c only changes its form. */
  exceptions: Record<BreachException, BreachExceptionState>;
  /** How people would be informed, if they are. */
  form: (typeof COMMUNICATION_FORMS)[number];
}

export interface BreachDuty {
  code: BreachDutyCode;
  holder: BreachRole;
  article: ArticleRef;
}

/** Harms worth checking for a data category. */
export interface BreachCategorySignal {
  category: string;
  harmsToCheck: BreachHarm[];
}

export interface BreachAssessment {
  /** The `now` the assessment was made for. */
  assessedAt: string;
  deadline: BreachDeadline & {
    state: BreachDeadlineState;
    /** Negative once the deadline has passed; null when it does not run or a notification was sent. */
    remainingMs: number | null;
    /**
     * A notification sent after 72 hours, or sent now when they have passed, must explain
     * the delay. False once a person has decided, on the current facts, not to notify.
     */
    delayReasonsRequired: boolean;
    delayReasonsMissing: boolean;
  };
  /** Every recorded change of the awareness time. */
  awarenessChanges: BreachHistoryEntry[];
  authority: BreachAssessmentPart;
  people: BreachPeopleAssessment;
  competentAuthority: {
    authority: (typeof AUTHORITIES)[number];
    reason: (typeof AUTHORITY_REASONS)[number];
  };
  duties: BreachDuty[];
  signals: BreachCategorySignal[];
  issues: BreachIssue[];
}

/**
 * Categories that can point to a high risk: a signal for human assessment, never a
 * decision. On a card they can only withhold `probably_not` for informing people.
 */
export const HIGH_RISK_CATEGORIES: ReadonlySet<string> = new Set([
  'special_category',
  'health',
  'government_id',
  'financial',
  'credential',
]);

/** Harms that are often serious, so "limited" needs a person to confirm it. */
const OFTEN_SERIOUS_HARMS: ReadonlySet<BreachHarm> = new Set<BreachHarm>([
  'discrimination',
  'identity_theft_or_fraud',
  'financial_loss',
  'professional_secrecy_lost',
  'health_or_safety',
]);

const CATEGORY_HARMS: ReadonlyMap<string, readonly BreachHarm[]> = new Map([
  ['contact', ['loss_of_control', 'identity_theft_or_fraud']],
  ['identity', ['loss_of_control', 'identity_theft_or_fraud']],
  ['government_id', ['identity_theft_or_fraud', 'financial_loss']],
  ['financial', ['financial_loss', 'identity_theft_or_fraud']],
  ['location', ['loss_of_control', 'health_or_safety']],
  ['online_identifier', ['loss_of_control', 'pseudonymisation_reversed']],
  ['demographic', ['identity_theft_or_fraud', 'discrimination']],
  ['special_category', ['discrimination', 'reputation_damage']],
  ['health', ['discrimination', 'reputation_damage', 'professional_secrecy_lost']],
  ['credential', ['identity_theft_or_fraud', 'loss_of_control']],
]);

/** Whether one kind of breach can reach people: `open` yes, `closed` no, otherwise not settled. */
type RiskPath = 'open' | 'closed' | 'undetermined' | 'not_affected';

const isUnreadable = (f: BreachFacts): boolean =>
  f.encrypted === 'yes' && f.keyCompromised === 'no';

const harmRuledOut = (f: BreachFacts): boolean =>
  f.possibleHarm !== 'unknown' && f.possibleHarm.length === 0 && f.harmSeverity !== 'serious';

const namesOftenSeriousHarm = (f: BreachFacts): boolean =>
  f.possibleHarm !== 'unknown' && f.possibleHarm.some((h) => OFTEN_SERIOUS_HARMS.has(h));

const harmFactsConflict = (f: BreachFacts): boolean =>
  f.possibleHarm.length === 0 && f.harmSeverity === 'serious';

/** If nobody obtained the data, confidentiality was not breached: one of the two is wrong. */
const recipientsConflict = (f: BreachFacts): boolean =>
  f.confidentiality === 'yes' && f.recipients === 'nobody';

function disclosurePath(f: BreachFacts): RiskPath {
  if (f.confidentiality === 'no') return 'not_affected';
  if (f.confidentiality === 'unknown') return 'undetermined';
  if (recipientsConflict(f)) return 'undetermined';
  if (isUnreadable(f)) return 'closed';
  const harmIsMinor = harmRuledOut(f) || f.harmSeverity === 'limited';
  if (f.alreadyPublic === 'yes') {
    // Public data can still hurt in a new context, so a person's view of the harm counts.
    const settled = harmIsMinor && !namesOftenSeriousHarm(f) && f.vulnerablePeople === 'no';
    return settled ? 'closed' : 'undetermined';
  }
  if (f.recipients === 'trusted') {
    const settled = f.reversible === 'yes' && f.vulnerablePeople === 'no' && harmIsMinor;
    return settled ? 'closed' : 'undetermined';
  }
  const readable =
    f.encrypted === 'no' || f.encrypted === 'partly' || (f.encrypted === 'yes' && keyIsOut(f));
  return readable && f.recipients !== 'unknown' && !harmRuledOut(f) ? 'open' : 'undetermined';
}

const keyIsOut = (f: BreachFacts): boolean => f.keyCompromised === 'yes';

/** Loss or alteration of data. Encryption does not help here; having correct data back does. */
function dataLossPath(f: BreachFacts, affected: BreachAnswer): RiskPath {
  if (affected === 'no') return 'not_affected';
  if (affected === 'unknown') return 'undetermined';
  if (harmRuledOut(f)) {
    return f.backupRestored === 'yes' && f.reversible === 'yes' && f.vulnerablePeople === 'no'
      ? 'closed'
      : 'undetermined';
  }
  const lasting =
    f.backupRestored === 'no' || f.backupRestored === 'partly' || f.reversible === 'no';
  const harmNamed = f.possibleHarm !== 'unknown' || f.harmSeverity === 'serious';
  return lasting && harmNamed ? 'open' : 'undetermined';
}

const isEstablished = (f: BreachFacts): boolean =>
  f.breachEstablishedAt !== null || f.controllerAwareAt !== null;

const hasNoBreachType = (f: BreachFacts): boolean =>
  f.confidentiality === 'no' && f.integrity === 'no' && f.availability === 'no';

const mayBeEncrypted = (f: BreachFacts): boolean =>
  f.encrypted === 'yes' || f.encrypted === 'partly';

/** Unknown facts that matter for the kinds of breach recorded. */
function missingFactsOf(f: BreachFacts): BreachFactKey[] {
  const noType = hasNoBreachType(f);
  const disclosed = f.confidentiality === 'yes';
  const dataLost = f.integrity === 'yes' || f.availability === 'yes';
  const noHarm = f.possibleHarm !== 'unknown' && f.possibleHarm.length === 0;
  const checks: [BreachFactKey, boolean][] = [
    ['breachEstablishedAt', !isEstablished(f)],
    ['confidentiality', noType || f.confidentiality === 'unknown'],
    ['integrity', noType || f.integrity === 'unknown'],
    ['availability', noType || f.availability === 'unknown'],
    ['encrypted', disclosed && f.encrypted === 'unknown'],
    ['keyCompromised', disclosed && mayBeEncrypted(f) && f.keyCompromised === 'unknown'],
    ['recipients', disclosed && f.recipients === 'unknown'],
    ['alreadyPublic', disclosed && f.alreadyPublic === 'unknown' && disclosurePath(f) !== 'closed'],
    ['backupRestored', dataLost && f.backupRestored === 'unknown'],
    ['reversible', f.reversible === 'unknown'],
    ['vulnerablePeople', f.vulnerablePeople === 'unknown'],
    ['possibleHarm', f.possibleHarm === 'unknown'],
    ['harmSeverity', !noHarm && f.harmSeverity === 'unknown'],
    ['dataCategories', f.dataCategories.length === 0],
    ['people', f.people === null],
  ];
  return checks.filter(([, missing]) => missing).map(([key]) => key);
}

function reasonsOf(f: BreachFacts): Pick<BreachAssessmentPart, 'reasonsFor' | 'reasonsAgainst'> {
  const disclosed = f.confidentiality === 'yes';
  const dataLost = f.integrity === 'yes' || f.availability === 'yes';
  const noHarm = harmRuledOut(f);
  const harmNamed = f.possibleHarm !== 'unknown' && f.possibleHarm.length > 0;
  const pro: [BreachReasonFor, BreachFactKey, boolean][] = [
    ['not_encrypted', 'encrypted', disclosed && f.encrypted === 'no'],
    ['partly_encrypted', 'encrypted', disclosed && f.encrypted === 'partly'],
    ['key_compromised', 'keyCompromised', disclosed && mayBeEncrypted(f) && keyIsOut(f)],
    ['non_public_data_included', 'alreadyPublic', disclosed && f.alreadyPublic === 'partly'],
    ['data_published', 'recipients', disclosed && f.recipients === 'public'],
    ['recipient_not_trusted', 'recipients', disclosed && f.recipients === 'known_not_trusted'],
    ['recipient_unidentified', 'recipients', disclosed && f.recipients === 'unidentified'],
    ['data_not_restored', 'backupRestored', dataLost && f.backupRestored === 'no'],
    ['data_partly_restored', 'backupRestored', dataLost && f.backupRestored === 'partly'],
    ['effects_not_reversible', 'reversible', f.reversible === 'no'],
    ['vulnerable_people', 'vulnerablePeople', f.vulnerablePeople === 'yes'],
    ['harm_possible', 'possibleHarm', harmNamed],
    ['harm_serious', 'harmSeverity', f.harmSeverity === 'serious'],
  ];
  const contra: [BreachReasonAgainst, BreachFactKey, boolean][] = [
    ['data_unreadable', 'encrypted', disclosed && isUnreadable(f)],
    ['data_already_public', 'alreadyPublic', disclosed && f.alreadyPublic === 'yes'],
    ['recipient_trusted', 'recipients', disclosed && f.recipients === 'trusted'],
    ['data_restored', 'backupRestored', dataLost && f.backupRestored === 'yes'],
    ['effects_reversible', 'reversible', f.reversible === 'yes'],
    ['no_harm_identified', 'possibleHarm', noHarm],
    ['harm_limited', 'harmSeverity', !noHarm && f.harmSeverity === 'limited'],
  ];
  return {
    reasonsFor: pro.filter(([, , holds]) => holds).map(([code, fact]) => ({ code, fact })),
    reasonsAgainst: contra.filter(([, , holds]) => holds).map(([code, fact]) => ({ code, fact })),
  };
}

const exceptionState = (a: BreachAnswer): BreachExceptionState =>
  a === 'yes' ? 'applies' : a === 'no' ? 'does_not_apply' : 'unknown';

/** Art. 34(3)(a) is reported as applying only when it covers the whole breach. */
function unreadableException(f: BreachFacts, dataLoss: readonly RiskPath[]): BreachExceptionState {
  if (
    f.confidentiality === 'no' ||
    f.encrypted === 'no' ||
    f.encrypted === 'partly' ||
    keyIsOut(f) ||
    dataLoss.includes('open')
  ) {
    return 'does_not_apply';
  }
  const settled =
    f.confidentiality === 'yes' && isUnreadable(f) && !dataLoss.includes('undetermined');
  return settled ? 'applies' : 'unknown';
}

/**
 * Art. 34(3)(b) needs a measure that can undo this kind of breach: a restored backup
 * does not take published data back, and new keys or revoked access do not take back
 * a readable copy. Every open path needs one. `other` cannot be judged.
 */
function hasSuitableMeasures(f: BreachFacts, disclosure: RiskPath, dataLoss: RiskPath[]): boolean {
  const any = (...measures: (typeof MEASURES)[number][]): boolean =>
    measures.some((m) => f.measures.includes(m));
  const onlyCredentialsMatter = f.dataCategories.every(
    (c) => c === 'credential' || !(HIGH_RISK_CATEGORIES.has(c) || c === 'configured'),
  );
  const passwordsChanged = any('credentials_reset') && onlyCredentialsMatter;
  const disclosureUndone =
    passwordsChanged ||
    (f.recipients === 'public'
      ? any('publication_removed')
      : any('device_wiped', 'data_recovered', 'deletion_confirmed'));
  return (
    (disclosure !== 'open' || disclosureUndone) &&
    (!dataLoss.includes('open') || any('backup_restored', 'data_recovered'))
  );
}

/**
 * Whether facts changed without the decision being reconsidered. A decision taken
 * before the change, or entered again with the same outcome and reasons, still
 * rests on the old facts. People type minutes, so times are compared by the minute.
 */
function reviewReason(card: BreachCard, subject: BreachDecisionSubject): BreachReviewReason | null {
  const decision = card.decisions[subject];
  if (decision === null) return null;
  const reasoning = (d: BreachDecision): string =>
    `${d.outcome} ${d.justification.replace(/\s+/g, ' ').toLowerCase()}`;
  const basis = card.history.find(
    (e) =>
      e.kind === 'decision' &&
      e.subject === subject &&
      reasoning(e.newValue) === reasoning(decision),
  );
  const basedOn = basis?.revision ?? decision.revision;
  const minute = (at: string): number => Math.floor(Date.parse(at) / 60_000);
  const later = card.history.flatMap((e) =>
    e.kind === 'fact' &&
    !FOLLOW_UP_FACTS.has(e.field) &&
    (e.revision > basedOn || minute(decision.decidedAt) < minute(e.at))
      ? [e]
      : [],
  );
  if (later.length === 0) return null;
  const enteredAt = card.history.find((e) => e.revision === decision.revision)?.at;
  if (later.some((e) => e.revision > basedOn || e.at !== enteredAt)) return 'facts_changed';
  // One entry with facts and a new decision. The facts came first if all of them say when.
  const instants: ReadonlySet<string> = new Set(BREACH_INSTANT_FACTS);
  const allEarlier = later.every(
    (e) =>
      instants.has(e.field) &&
      typeof e.newValue === 'string' &&
      Date.parse(e.newValue) <= Date.parse(decision.decidedAt),
  );
  return allEarlier ? null : 'facts_entered_with_decision';
}

function assessParts(card: BreachCard): {
  authority: BreachAssessmentPart;
  people: BreachPeopleAssessment;
} {
  const f = card.facts;
  const disclosure = disclosurePath(f);
  const dataLoss = [dataLossPath(f, f.integrity), dataLossPath(f, f.availability)];
  const paths = [disclosure, ...dataLoss];
  const open = paths.includes('open');
  const undetermined = paths.includes('undetermined');
  const missing = missingFactsOf(f);
  const conflict = recipientsConflict(f) || harmFactsConflict(f);

  // Without an established breach, or on a processor's card, nothing is suggested either way.
  const blocked: BreachSuggestionLimit[] = [];
  if (!isEstablished(f)) blocked.push('breach_not_established');
  if (f.role === 'processor') blocked.push('controller_decides');

  const part = (
    subject: BreachDecisionSubject,
    suggestion: BreachSuggestion,
    missingFacts: BreachFactKey[],
  ): BreachAssessmentPart => {
    const decision = card.decisions[subject];
    const review = reviewReason(card, subject);
    const incomplete = missingFacts.length > 0;
    const withheld =
      blocked.length > 0 || (suggestion === 'probably_not' && (incomplete || conflict));
    return {
      suggestion: withheld ? 'needs_decision' : suggestion,
      ...reasonsOf(f),
      missingFacts,
      limits: [
        ...blocked,
        ...(conflict ? (['facts_conflict'] as const) : []),
        ...(incomplete ? (['facts_missing'] as const) : []),
      ],
      decision,
      decisionNeedsReview: review !== null,
      reviewReason: review,
    };
  };

  // Art. 33(1): notification is the rule, "unlikely to result in a risk" the exemption.
  const authority = part(
    'authority',
    open ? 'notify' : undetermined ? 'needs_decision' : 'probably_not',
    missing,
  );

  // Art. 34(1) needs a high risk, so the severity of the harm counts as well as the exposure.
  const highRisk = open && f.harmSeverity === 'serious';
  const claimsRemoved = f.measuresRemoveHighRisk === 'yes';
  // The claim needs a measure behind it that fits, and no other part of the breach left open.
  const removed = claimsRemoved && !undetermined && hasSuitableMeasures(f, disclosure, dataLoss);
  const sensitive = f.dataCategories.some((c) => HIGH_RISK_CATEGORIES.has(c));
  const unclassified = f.dataCategories.includes('configured');
  const limitedRisk =
    f.harmSeverity === 'limited' &&
    !namesOftenSeriousHarm(f) &&
    !sensitive &&
    !unclassified &&
    f.vulnerablePeople === 'no' &&
    !(disclosure === 'open' && f.recipients === 'public');
  let suggestion: BreachSuggestion = 'needs_decision';
  if (highRisk) suggestion = removed ? 'probably_not' : claimsRemoved ? suggestion : 'notify';
  else if (!undetermined && (!open || limitedRisk)) suggestion = 'probably_not';

  const people = part('people', suggestion, [
    ...missing,
    ...(highRisk && claimsRemoved && !removed ? (['measures'] as const) : []),
  ]);
  if (highRisk && removed) {
    people.reasonsAgainst.push({ code: 'high_risk_removed', fact: 'measuresRemoveHighRisk' });
  }
  if (highRisk && claimsRemoved && !removed) {
    people.reasonsFor.push({ code: 'measures_not_sufficient', fact: 'measures' });
  }
  if (open && f.harmSeverity === 'limited') {
    if (namesOftenSeriousHarm(f)) {
      people.reasonsFor.push({ code: 'limited_harm_to_confirm', fact: 'possibleHarm' });
    }
    if (sensitive) {
      people.reasonsFor.push({ code: 'category_often_high_risk', fact: 'dataCategories' });
    }
    if (unclassified) {
      people.reasonsFor.push({ code: 'category_not_classified', fact: 'dataCategories' });
    }
  }
  return {
    authority,
    people: {
      ...people,
      exceptions: {
        a_data_unreadable: unreadableException(f, dataLoss),
        b_high_risk_removed:
          claimsRemoved && !removed ? 'unknown' : exceptionState(f.measuresRemoveHighRisk),
        c_disproportionate_effort: exceptionState(f.disproportionateEffort),
      },
      form: f.disproportionateEffort === 'yes' ? 'public_communication' : 'individual',
    },
  };
}

function competentAuthorityOf(f: BreachFacts): BreachAssessment['competentAuthority'] {
  if (f.crossBorder === 'yes') return { authority: 'to_be_confirmed', reason: 'cross_border' };
  if (f.establishedInPoland === 'no') {
    return { authority: 'to_be_confirmed', reason: 'not_established_in_poland' };
  }
  if (f.establishedInPoland === 'unknown') {
    return { authority: 'to_be_confirmed', reason: 'establishment_unknown' };
  }
  if (f.crossBorder === 'unknown') {
    return { authority: 'to_be_confirmed', reason: 'cross_border_unknown' };
  }
  return { authority: 'uodo', reason: 'polish_establishment_only' };
}

function issuesOf(f: BreachFacts, now: number): BreachIssue[] {
  const isBefore = (a: string | null, b: string | null): boolean =>
    a !== null && b !== null && Date.parse(a) < Date.parse(b);
  const aware = f.role === 'controller' ? f.controllerAwareAt : null;
  const times = BREACH_INSTANT_FACTS.map((key) => f[key]);
  // The 72 hours may already be running: a person must state the awareness time.
  const awarenessMissing =
    f.role === 'controller' && aware === null && f.breachEstablishedAt !== null;
  const checks: [BreachIssue, boolean][] = [
    ['awareness_not_recorded', awarenessMissing],
    ['awareness_after_establishment', isBefore(f.breachEstablishedAt, aware)],
    ['awareness_after_processor_report', isBefore(f.controllerInformedAt, aware)],
    ['awareness_before_detection', isBefore(aware, f.detectedAt)],
    ['establishment_before_detection', isBefore(f.breachEstablishedAt, f.detectedAt)],
    ['event_after_detection', isBefore(f.detectedAt, f.occurredAt)],
    ['notified_before_awareness', isBefore(f.notifiedAt, aware)],
    ['time_in_future', times.some((t) => t !== null && Date.parse(t) > now)],
    ['no_breach_type', hasNoBreachType(f)],
    ['harm_facts_conflict', harmFactsConflict(f)],
    ['recipients_conflict', recipientsConflict(f)],
  ];
  return checks.filter(([, found]) => found).map(([issue]) => issue);
}

function assessDeadline(card: BreachCard, now: number): BreachAssessment['deadline'] {
  const f = card.facts;
  const deadline = deadlineOf(f);
  let state: BreachDeadlineState = 'not_running';
  let remainingMs: number | null = null;
  if (deadline.at !== null) {
    const end = Date.parse(deadline.at);
    if (f.notifiedAt !== null) {
      state = Date.parse(f.notifiedAt) > end ? 'notified_late' : 'notified_in_time';
    } else {
      remainingMs = end - now;
      state = remainingMs < 0 ? 'passed' : 'running';
    }
  }
  // A decision not to notify leaves no delay to explain, unless the facts have changed since.
  const notNotifying =
    card.decisions.authority?.outcome === 'do_not_notify' &&
    reviewReason(card, 'authority') === null;
  const delayReasonsRequired = state === 'notified_late' || (state === 'passed' && !notNotifying);
  return {
    ...deadline,
    state,
    remainingMs,
    delayReasonsRequired,
    delayReasonsMissing: delayReasonsRequired && f.delayReasons === null,
  };
}

/** Assess the card as of `now`. Suggestions only; decisions come from `recordBreachDecision`. */
export function assessBreachCard(card: BreachCard, now: Date): BreachAssessment {
  const f = card.facts;
  const nowMs = now.getTime();
  // NaN would compare as "not passed" and hide a missed deadline.
  if (Number.isNaN(nowMs)) throw new BreachCardError('invalid_input', ['now'], 'invalid input');
  const deadline = assessDeadline(card, nowMs);

  const duties: BreachDuty[] = [
    { code: 'document_breach', holder: 'controller', article: art(33, 5) },
    { code: 'phased_information_possible', holder: 'controller', article: art(33, 4) },
  ];
  if (deadline.delayReasonsRequired) {
    duties.push({ code: 'give_reasons_for_delay', holder: 'controller', article: art(33, 1) });
  }
  if (f.role === 'processor') {
    duties.push({
      code: 'inform_controller_without_undue_delay',
      holder: 'processor',
      article: art(33, 2),
    });
  }

  return {
    assessedAt: now.toISOString(),
    deadline,
    awarenessChanges: card.history.filter(
      (e) => e.kind === 'fact' && e.field === 'controllerAwareAt',
    ),
    ...assessParts(card),
    competentAuthority: competentAuthorityOf(f),
    duties,
    signals: f.dataCategories.map((category) => ({
      category,
      harmsToCheck: [...(CATEGORY_HARMS.get(category) ?? [])],
    })),
    issues: issuesOf(f, nowMs),
  };
}

// ---------------------------------------------------------------------------
// Label keys

/** Every code a card or an assessment can contain, by label group. */
export const BREACH_CODES = {
  fact: factKey.options,
  answer: PARTIAL_ANSWERS,
  role: ROLES,
  recipients: RECIPIENTS,
  harm: HARMS,
  severity: SEVERITIES,
  measure: MEASURES,
  suggestion: SUGGESTIONS,
  reasonFor: REASONS_FOR,
  reasonAgainst: REASONS_AGAINST,
  limit: LIMITS,
  review: REVIEW_REASONS,
  subject: SUBJECTS,
  outcome: OUTCOMES,
  deadlineState: DEADLINE_STATES,
  noDeadlineReason: NO_DEADLINE_REASONS,
  exception: EXCEPTIONS,
  exceptionState: EXCEPTION_STATES,
  form: COMMUNICATION_FORMS,
  authority: AUTHORITIES,
  authorityReason: AUTHORITY_REASONS,
  duty: DUTIES,
  issue: ISSUES,
} as const;

type BreachCodes = typeof BREACH_CODES;

/**
 * `group.code`. A renderer typed `Record<BreachLabelKey, string>` does not
 * compile while a label is missing.
 */
export type BreachLabelKey = {
  [G in keyof BreachCodes]: `${G}.${BreachCodes[G][number]}`;
}[keyof BreachCodes];

export const BREACH_LABEL_KEYS: readonly BreachLabelKey[] = Object.entries(BREACH_CODES).flatMap(
  ([group, codes]) => codes.map((code) => `${group}.${code}` as BreachLabelKey),
);
