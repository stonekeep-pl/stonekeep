/**
 * Expected retention decisions for `fixtures/retention/`, against the contract in
 * `src/retention/types.ts`. Expectations come from the requirements and that contract, not from
 * `plan.ts`; where plan.ts disagrees, the case is the reference and the difference is a defect
 * to report (or a contract gap to close). Synthetic identifiers and dates only.
 *
 * How a harness should compare (the cases are partial on purpose):
 *  - `decisions` lists columns by `recordId` + `ColumnRef`. A column that is not listed is not
 *    asserted. `explanations` must be contained in the decision's explanations. `until`, `basis`
 *    (as a set), `holds`, `missing` and `restrictUse` are compared when present.
 *  - `execution.refusals` is compared as a set, but only over `CHECKED_REFUSALS`: refusals that
 *    follow from the policy, the confirmation, the review date, the validity and the engine check.
 *    `decisions_open` is not asserted (it depends on which rows the engine would touch).
 *  - `engineSupport` follows the injected engine check: `not_needed` when nothing is erased.
 *
 * Assumptions where the text is silent (also repeated in the report):
 *  - an unlisted hold is unknown (contract); `closed` blocks through `closedOn` inclusive;
 *  - an unknown date makes the whole record `unknown`: columns of the rule with the missing date
 *    get `start_date_unknown`, the others `record_has_unknown_fact`;
 *  - a correction does not move the original's period. Keeping only the `keepForLinkedDocument`
 *    columns (number, issued_on) is NOT claimed to be enough: the other mandatory columns of the
 *    original get `person_decides` + `document_becomes_partial`;
 *  - `restrictUse: ['marketing']` is expected on an invoice record whose facts carry a known
 *    `marketing_objection`. The contract does not say where that comes from: contract gap if not;
 *  - `not_occurred` on a required start event gives `keep_until` with `until: null` and
 *    `period_not_started`.
 * All periods and sources in the fixtures are FICTITIOUS.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type {
  ColumnRef,
  ExecutionRefusal,
  HoldKind,
  IsoDate,
  MissingFact,
  PlanInputChange,
  PlanMode,
  PolicyIssueCode,
  RetentionEngineProblem,
  RetentionExplanation,
  RetentionFacts,
  RetentionOutcome,
  RetentionPolicy,
} from '../src/retention/types.js';

const dir = fileURLToPath(new URL('../../../fixtures/retention/', import.meta.url));
const json = (name: string): unknown => JSON.parse(readFileSync(dir + name, 'utf8'));

export interface RetentionSchema {
  tables: Record<string, string[]>;
  links: { from: string; to: string; mandatory: boolean }[];
}

export const POLICY = (): RetentionPolicy => json('rules.example.json') as RetentionPolicy;
export const FACTS = (): Record<string, RetentionFacts> =>
  (json('facts.json') as { records: Record<string, RetentionFacts> }).records;
export const SCHEMA = (): RetentionSchema => json('schema.json') as RetentionSchema;
export const RULES_YAML_PATH = dir + 'rules.example.yaml';
export const ART17_EXPECTED_PATH = dir + 'odpowiedz-art17.expected.md';

export const CHECKED_REFUSALS: readonly ExecutionRefusal[] = [
  'policy_invalid',
  'plan_must_be_recalculated',
  'rule_review_overdue',
  'rule_not_confirmed',
  'engine_unsupported',
  'engine_not_checked',
];

export interface ColumnExpectation {
  recordId: string;
  column: ColumnRef;
  outcome: RetentionOutcome;
  explanations?: RetentionExplanation[];
  /** `keep_until` only; `null` when the period has not started. */
  until?: IsoDate | null;
  /** `keep_until` only: ids of the valid rules, as a set. */
  basis?: string[];
  holds?: HoldKind[];
  missing?: MissingFact[];
  restrictUse?: 'marketing'[];
}

export type EngineInput =
  | { state: 'supported' }
  | { state: 'not_checked' }
  | { state: 'unsupported'; problems: [RetentionEngineProblem, ...RetentionEngineProblem[]] };

export interface RetentionCase {
  name: string;
  mode: PlanMode;
  today: IsoDate;
  /** Record ids from `facts.json`. */
  records: string[];
  mutatePolicy?: (policy: RetentionPolicy) => RetentionPolicy;
  mutateFacts?: (facts: Record<string, RetentionFacts>) => Record<string, RetentionFacts>;
  /** The engine check handed to the planner. Default: supported. */
  engine?: EngineInput;
  /** The plan is checked again for execution after these changes. */
  then?: {
    mutatePolicy?: (policy: RetentionPolicy) => RetentionPolicy;
    mutateFacts?: (facts: Record<string, RetentionFacts>) => Record<string, RetentionFacts>;
    today?: IsoDate;
  };
  expected: {
    status: 'calculated' | 'refused';
    /** Contained in the issues of a refused plan. */
    issues?: { code: PolicyIssueCode; ruleId?: string; column?: string }[];
    decisions?: ColumnExpectation[];
    engineSupport?: 'supported' | 'unsupported' | 'not_checked' | 'not_needed';
    refusals: ExecutionRefusal[];
    /** Must match one of the Polish explanations of the execution refusal. */
    explanation?: RegExp;
    /** Plan validity when checked after `then`. */
    changed?: PlanInputChange[];
    otherCopies?: { table: string; recordId: string; place: string; exists: string }[];
  };
}

// Builders ---------------------------------------------------------------------------------

interface Extra {
  explanations?: RetentionExplanation[];
  until?: IsoDate | null;
  basis?: string[];
  holds?: HoldKind[];
  missing?: MissingFact[];
  restrictUse?: 'marketing'[];
}

const col = (
  recordId: string,
  table: string,
  names: readonly string[],
  outcome: RetentionOutcome,
  extra: Extra = {},
): ColumnExpectation[] =>
  names.map((n) => ({ recordId, column: `${table}.${n}`, outcome, ...extra }));

const ACC_ONLY = ['issued_on', 'buyer_address', 'correction_of'];
const BOTH = ['number', 'paid_on', 'amount', 'buyer_name'];
const CLAIM_ONLY = ['buyer_email', 'refund_on'];
const INV_ALL = [...ACC_ONLY, ...BOTH, ...CLAIM_ONLY];
const ORD = ['ordered_on', 'delivered_on', 'delivery_address', 'customer_email', 'status'];
const MKT = [
  'email',
  'interests',
  'segment',
  'consent_marketing',
  'last_activity_on',
  'objection_on',
];

const ACC = 'RET-INV-ACC';
const CLAIM = 'RET-INV-CLAIM';
const ORDER = 'RET-ORD-CLAIM';
const MARKETING = 'RET-MKT-PROFILE';

const inv = (id: string, names: readonly string[], o: RetentionOutcome, e: Extra = {}) =>
  col(id, 'invoices', names, o, e);
const ord = (id: string, names: readonly string[], o: RetentionOutcome, e: Extra = {}) =>
  col(id, 'orders', names, o, e);
const mkt = (id: string, names: readonly string[], o: RetentionOutcome, e: Extra = {}) =>
  col(id, 'marketing_profiles', names, o, e);

const within = (until: IsoDate, basis: string[]): Extra => ({
  explanations: ['within_period'],
  until,
  basis,
});
const ended: Extra = { explanations: ['all_periods_ended'] };

/** `inv-normal` (issued 2025-03-10, paid 2025-04-02): ACC to 2029-12-31, CLAIM to 2032-12-31. */
const invNormalKept = (id = 'inv-normal', restrictUse?: 'marketing'[]): ColumnExpectation[] =>
  [
    ...inv(id, ACC_ONLY, 'keep_until', within('2029-12-31', [ACC])),
    ...inv(id, BOTH, 'keep_until', within('2032-12-31', [ACC, CLAIM])),
    ...inv(id, CLAIM_ONLY, 'keep_until', within('2032-12-31', [CLAIM])),
  ].map((c) => (restrictUse ? { ...c, restrictUse } : c));

/** Mutable view of a rule, so a case can break it in ways the types forbid. */
type Loose = Record<string, unknown>;
const loose = (policy: RetentionPolicy): { rules: Loose[] } =>
  structuredClone(policy) as unknown as { rules: Loose[] };

const mutateRule =
  (id: string, f: (r: Loose) => void) =>
  (policy: RetentionPolicy): RetentionPolicy => {
    const next = loose(policy);
    const rule = next.rules.find((r) => r.id === id);
    if (!rule) throw new Error(`fixture rule ${id} missing`);
    f(rule);
    return next as unknown as RetentionPolicy;
  };

const factsOf =
  (f: (facts: Record<string, RetentionFacts>) => void) =>
  (facts: Record<string, RetentionFacts>): Record<string, RetentionFacts> => {
    const next = structuredClone(facts);
    f(next);
    return next;
  };

const calculated = (
  decisions: ColumnExpectation[],
  o: {
    refusals?: ExecutionRefusal[];
    engineSupport?: 'supported' | 'unsupported' | 'not_checked' | 'not_needed';
    explanation?: RegExp;
    changed?: PlanInputChange[];
    otherCopies?: { table: string; recordId: string; place: string; exists: string }[];
  } = {},
): RetentionCase['expected'] => ({
  status: 'calculated',
  decisions,
  engineSupport:
    o.engineSupport ??
    (decisions.some((d) => d.outcome === 'may_erase') ? 'supported' : 'not_needed'),
  refusals: o.refusals ?? [],
  ...(o.explanation ? { explanation: o.explanation } : {}),
  ...(o.changed ? { changed: o.changed } : {}),
  ...(o.otherCopies ? { otherCopies: o.otherCopies } : {}),
});

const refused = (
  issues: { code: PolicyIssueCode; ruleId?: string; column?: string }[],
): RetentionCase['expected'] => ({ status: 'refused', issues, refusals: ['policy_invalid'] });

const T = '2026-06-15';

export const CASES: RetentionCase[] = [
  // --- normal flow -----------------------------------------------------------------------
  {
    // Invoice inside both periods stays. The marketing profile has no other basis and its
    // maximum ended (2024-01-10 + 400 days = 2025-02-13): may be erased. Copies in KSeF are
    // listed for a person, the plan decides nothing there.
    name: 'normal invoice within its period, expired marketing profile may be erased',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal', 'mkt-expired'],
    expected: calculated([...invNormalKept(), ...mkt('mkt-expired', MKT, 'may_erase', ended)], {
      otherCopies: [{ table: 'invoices', recordId: 'inv-normal', place: 'ksef', exists: 'yes' }],
    }),
  },
  {
    // Art. 17 request: the profile is still inside its maximum (to 2027-04-05) but a `maximum`
    // rule never keeps data against a request. The invoice keeps its obligation.
    name: 'erasure request: marketing may be erased early, invoice kept',
    mode: 'erasure_request',
    today: T,
    records: ['inv-normal', 'mkt-active'],
    expected: calculated([
      ...invNormalKept(),
      ...mkt('mkt-active', MKT, 'may_erase', { explanations: ['request_without_other_basis'] }),
    ]),
  },
  {
    // Objection (2026-06-10) ends the marketing rule early. The invoice must stay, but its
    // columns may no longer serve marketing.
    name: 'objection to marketing while the invoice must be kept',
    mode: 'scheduled',
    today: T,
    records: ['inv-objection', 'mkt-objection'],
    expected: calculated([
      ...invNormalKept('inv-objection', ['marketing']),
      ...mkt('mkt-objection', MKT, 'may_erase', { explanations: ['ended_early_by_event'] }),
    ]),
  },
  {
    // A column that no rule covers is never erased silently.
    name: 'column without any rule is left to a person',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    expected: calculated([
      ...invNormalKept(),
      ...inv('inv-normal', ['id'], 'person_decides', { explanations: ['no_rule_for_column'] }),
    ]),
  },

  // --- corrections, refunds ---------------------------------------------------------------
  {
    // Original issued 2018-05-05 (ACC ended 2022-12-31, CLAIM ended 2025-12-31). The correction
    // issued in 2024 counts from ITS OWN date (ACC to 2028-12-31, CLAIM to 2031-12-31) and does
    // not move the original's period. number and issued_on stay as long as any rule keeps the
    // correction. That is
    // not claimed to be enough for the original: its other mandatory columns are for a person.
    name: 'correction in a later year: original keeps linked columns, the rest is for a person',
    mode: 'scheduled',
    today: T,
    records: ['inv-corr-original', 'inv-corr-doc'],
    expected: calculated([
      ...inv('inv-corr-original', ['number', 'issued_on'], 'keep_until', {
        explanations: ['needed_by_linked_document'],
        until: '2031-12-31',
      }),
      ...inv('inv-corr-original', ['buyer_name', 'buyer_address', 'amount'], 'person_decides', {
        explanations: ['document_becomes_partial'],
      }),
      ...inv('inv-corr-doc', ACC_ONLY, 'keep_until', within('2028-12-31', [ACC])),
      ...inv('inv-corr-doc', BOTH, 'keep_until', within('2031-12-31', [ACC, CLAIM])),
      ...inv('inv-corr-doc', CLAIM_ONLY, 'keep_until', within('2031-12-31', [CLAIM])),
    ]),
  },
  {
    // Refund paid 2025-02-01 is a later start for the claim rule (pick: latest): CLAIM ends
    // 2032-12-31. ACC (issued 2018) ended 2022-12-31: its own columns may be erased, shared
    // ones stay only under the claim basis.
    name: 'refund moves the claim start; accounting-only columns may be erased',
    mode: 'scheduled',
    today: T,
    records: ['inv-refund'],
    expected: calculated([
      ...inv('inv-refund', BOTH, 'keep_until', {
        explanations: ['other_basis_still_valid'],
        until: '2032-12-31',
        basis: [CLAIM],
      }),
      ...inv('inv-refund', CLAIM_ONLY, 'keep_until', within('2032-12-31', [CLAIM])),
      ...inv('inv-refund', ACC_ONLY, 'may_erase', ended),
    ]),
  },
  {
    // Control for the refund case: without the refund CLAIM ended 2025-12-31.
    name: 'same invoice without a refund may be erased',
    mode: 'scheduled',
    today: T,
    records: ['inv-no-refund'],
    expected: calculated(inv('inv-no-refund', INV_ALL, 'may_erase', ended)),
  },

  // --- holds ------------------------------------------------------------------------------
  {
    // Both periods ended in 2019 and 2022, an open claim freezes everything in scope.
    name: 'open claim blocks an expired invoice',
    mode: 'scheduled',
    today: T,
    records: ['inv-claim-open'],
    expected: calculated(
      inv('inv-claim-open', INV_ALL, 'blocked', {
        explanations: ['hold_open'],
        holds: ['claim'],
      }),
    ),
  },
  {
    // Closed 2026-06-14, today 2026-06-15: no block, expired data may be erased.
    name: 'claim closed yesterday no longer blocks',
    mode: 'scheduled',
    today: T,
    records: ['inv-claim-closed-yesterday'],
    expected: calculated(inv('inv-claim-closed-yesterday', INV_ALL, 'may_erase', ended)),
  },
  {
    // closedOn is inclusive (contract): still blocked on the closing day.
    name: 'claim closed today still blocks',
    mode: 'scheduled',
    today: T,
    records: ['inv-claim-closed-today'],
    expected: calculated(
      inv('inv-claim-closed-today', INV_ALL, 'blocked', {
        explanations: ['hold_open'],
        holds: ['claim'],
      }),
    ),
  },
  {
    name: 'dispute flag unknown is treated as blocked',
    mode: 'scheduled',
    today: T,
    records: ['inv-dispute-unknown'],
    expected: calculated(
      inv('inv-dispute-unknown', INV_ALL, 'blocked', {
        explanations: ['hold_unknown'],
        holds: ['dispute'],
      }),
    ),
  },
  {
    // The `dispute` hold is not listed at all in the facts: unknown, so blocked.
    name: 'dispute flag absent is treated as blocked',
    mode: 'scheduled',
    today: T,
    records: ['inv-dispute-absent'],
    expected: calculated(
      inv('inv-dispute-absent', INV_ALL, 'blocked', {
        explanations: ['hold_unknown'],
        holds: ['dispute'],
      }),
    ),
  },

  // --- two bases --------------------------------------------------------------------------
  {
    // Issued 2020-03-01, paid 2020-04-01. ACC ended 2024-12-31, CLAIM runs to 2027-12-31: only
    // the columns the claim rule needs stay.
    name: 'first basis expired, second valid: only its columns remain',
    mode: 'scheduled',
    today: T,
    records: ['inv-first-expired'],
    expected: calculated([
      ...inv('inv-first-expired', BOTH, 'keep_until', {
        explanations: ['other_basis_still_valid'],
        until: '2027-12-31',
        basis: [CLAIM],
      }),
      ...inv('inv-first-expired', CLAIM_ONLY, 'keep_until', within('2027-12-31', [CLAIM])),
      ...inv('inv-first-expired', ACC_ONLY, 'may_erase', ended),
    ]),
  },
  {
    name: 'both bases expired: everything in scope may be erased',
    mode: 'scheduled',
    today: T,
    records: ['inv-both-expired'],
    expected: calculated(inv('inv-both-expired', INV_ALL, 'may_erase', ended)),
  },

  // --- unknown and future dates -----------------------------------------------------------
  {
    // ACC (2015) is long over, but the claim start is unknown: nothing in the record may be
    // erased. Columns of the claim rule name the missing date, the others say the record has one.
    name: 'unknown payment date: nothing in the whole record is erased',
    mode: 'scheduled',
    today: T,
    records: ['inv-paid-unknown'],
    expected: calculated([
      ...inv('inv-paid-unknown', [...BOTH, ...CLAIM_ONLY], 'unknown', {
        explanations: ['start_date_unknown'],
        missing: [{ fact: 'date', event: 'invoice_paid', column: 'invoices.paid_on' }],
      }),
      ...inv('inv-paid-unknown', ACC_ONLY, 'unknown', {
        explanations: ['record_has_unknown_fact'],
      }),
    ]),
  },
  {
    name: 'unparsable payment date counts as unknown',
    mode: 'scheduled',
    today: T,
    records: ['inv-paid-garbage'],
    expected: calculated([
      ...inv('inv-paid-garbage', [...BOTH, ...CLAIM_ONLY], 'unknown', {
        explanations: ['start_date_unknown'],
      }),
      ...inv('inv-paid-garbage', ACC_ONLY, 'unknown', {
        explanations: ['record_has_unknown_fact'],
      }),
    ]),
  },
  {
    // Payment date 2027-02-01 is after today: kept and flagged. ACC to 2030-12-31, CLAIM to
    // 2034-12-31 (the event day still counts as the start).
    name: 'future payment date keeps everything and is flagged',
    mode: 'scheduled',
    today: T,
    records: ['inv-paid-future'],
    expected: calculated([
      ...inv('inv-paid-future', ACC_ONLY, 'keep_until', within('2030-12-31', [ACC])),
      ...inv('inv-paid-future', BOTH, 'keep_until', {
        explanations: ['event_in_future'],
        until: '2034-12-31',
        basis: [ACC, CLAIM],
      }),
      ...inv('inv-paid-future', CLAIM_ONLY, 'keep_until', {
        explanations: ['event_in_future'],
        until: '2034-12-31',
        basis: [CLAIM],
      }),
    ]),
  },
  {
    // Contract not performed yet: the period has not started, no end date, nothing erased.
    name: 'delivery not happened: period not started',
    mode: 'scheduled',
    today: T,
    records: ['ord-not-delivered'],
    expected: calculated(
      ord('ord-not-delivered', ORD, 'keep_until', {
        explanations: ['period_not_started'],
        until: null,
      }),
    ),
  },
  {
    // A flag the rule depends on is not in the facts: unknown, and the record is frozen.
    name: 'unknown flag in appliesWhen freezes the record',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(ACC, (r) => {
      r.appliesWhen = [{ flag: 'buyer_is_consumer', is: false }];
    }),
    expected: calculated([
      ...inv('inv-normal', [...ACC_ONLY, ...BOTH], 'unknown', {
        explanations: ['flag_unknown'],
        missing: [{ fact: 'flag', flag: 'buyer_is_consumer' }],
      }),
      ...inv('inv-normal', CLAIM_ONLY, 'unknown', { explanations: ['record_has_unknown_fact'] }),
    ]),
  },

  // --- boundaries -------------------------------------------------------------------------
  {
    // Issued 2022-12-31: ACC ends 2026-12-31 (31 Dec of the year of the exact end). Last day keeps.
    name: 'calendar-year end: last day 2026-12-31 still keeps',
    mode: 'scheduled',
    today: '2026-12-31',
    records: ['inv-cal-2022'],
    expected: calculated([
      ...inv('inv-cal-2022', ACC_ONLY, 'keep_until', within('2026-12-31', [ACC])),
      ...inv('inv-cal-2022', BOTH, 'keep_until', within('2029-12-31', [ACC, CLAIM])),
      ...inv('inv-cal-2022', CLAIM_ONLY, 'keep_until', within('2029-12-31', [CLAIM])),
    ]),
  },
  {
    name: 'calendar-year end: 2027-01-01 releases accounting-only columns',
    mode: 'scheduled',
    today: '2027-01-01',
    records: ['inv-cal-2022'],
    expected: calculated([
      ...inv('inv-cal-2022', ACC_ONLY, 'may_erase', ended),
      ...inv('inv-cal-2022', BOTH, 'keep_until', {
        explanations: ['other_basis_still_valid'],
        until: '2029-12-31',
        basis: [CLAIM],
      }),
      ...inv('inv-cal-2022', CLAIM_ONLY, 'keep_until', within('2029-12-31', [CLAIM])),
    ]),
  },
  {
    // Issued 2023-01-01: exact end 2027-01-01, so the calendar-year end is 2027-12-31.
    name: 'calendar-year end: issued 2023-01-01 runs to 2027-12-31',
    mode: 'scheduled',
    today: '2027-01-01',
    records: ['inv-cal-2023'],
    expected: calculated([
      ...inv('inv-cal-2023', ACC_ONLY, 'keep_until', within('2027-12-31', [ACC])),
      ...inv('inv-cal-2023', BOTH, 'keep_until', within('2030-12-31', [ACC, CLAIM])),
      ...inv('inv-cal-2023', CLAIM_ONLY, 'keep_until', within('2030-12-31', [CLAIM])),
    ]),
  },
  {
    // Delivered 2024-06-15 + 30 months = 2026-12-15 exactly.
    name: 'exact last day of a month-based period still keeps',
    mode: 'scheduled',
    today: '2026-12-15',
    records: ['ord-last-day'],
    expected: calculated(ord('ord-last-day', ORD, 'keep_until', within('2026-12-15', [ORDER]))),
  },
  {
    name: 'the day after the last day may be erased',
    mode: 'scheduled',
    today: '2026-12-16',
    records: ['ord-last-day'],
    expected: calculated(ord('ord-last-day', ORD, 'may_erase', ended)),
  },
  {
    // 2023-08-31 + 30 months: February 2026 has no 31st, so the last day of the month.
    name: 'month-end truncation: last day 2026-02-28 keeps',
    mode: 'scheduled',
    today: '2026-02-28',
    records: ['ord-month-end'],
    expected: calculated(ord('ord-month-end', ORD, 'keep_until', within('2026-02-28', [ORDER]))),
  },
  {
    name: 'month-end truncation: 2026-03-01 may be erased',
    mode: 'scheduled',
    today: '2026-03-01',
    records: ['ord-month-end'],
    expected: calculated(ord('ord-month-end', ORD, 'may_erase', ended)),
  },
  {
    // Leap-day start: 2024-02-29 + 30 months = 2026-08-29 (the day exists).
    name: 'leap-day start: last day 2026-08-29 keeps',
    mode: 'scheduled',
    today: '2026-08-29',
    records: ['ord-leap-day'],
    expected: calculated(ord('ord-leap-day', ORD, 'keep_until', within('2026-08-29', [ORDER]))),
  },
  {
    name: 'leap-day start: 2026-08-30 may be erased',
    mode: 'scheduled',
    today: '2026-08-30',
    records: ['ord-leap-day'],
    expected: calculated(ord('ord-leap-day', ORD, 'may_erase', ended)),
  },
  {
    // 2023-03-01 + 400 days crosses 2024-02-29: 2024-04-04 (365 days a year would give 04-05).
    name: 'day-based period across a leap day: last day 2024-04-04 keeps',
    mode: 'scheduled',
    today: '2024-04-04',
    records: ['mkt-leap-span'],
    expected: calculated(
      mkt('mkt-leap-span', MKT, 'keep_until', within('2024-04-04', [MARKETING])),
    ),
  },
  {
    name: 'day-based period across a leap day: 2024-04-05 may be erased',
    mode: 'scheduled',
    today: '2024-04-05',
    records: ['mkt-leap-span'],
    expected: calculated(mkt('mkt-leap-span', MKT, 'may_erase', ended)),
  },

  // --- plan validity (plan versus execution) ----------------------------------------------
  {
    name: 'nothing changed between plan and execution: plan is current',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    then: {},
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), { changed: [] }),
  },
  {
    name: 'policy version changed between plan and execution',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    then: { mutatePolicy: (p) => ({ ...p, policyVersion: 'example-2026.2' }) },
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      refusals: ['plan_must_be_recalculated'],
      changed: ['policy_version'],
    }),
  },
  {
    // The customer edited a period but forgot to bump policyVersion: the digest catches it.
    name: 'policy content changed under the same version',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    then: {
      mutatePolicy: mutateRule(MARKETING, (r) => (r.period = { days: 30, endsAt: 'exact' })),
    },
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      refusals: ['plan_must_be_recalculated'],
      changed: ['policy_content'],
    }),
  },
  {
    // Facts edited after the plan (a payment date moved): the plan no longer describes the record.
    name: 'facts changed between plan and execution',
    mode: 'scheduled',
    today: T,
    records: ['inv-both-expired'],
    then: {
      mutateFacts: factsOf((f) => {
        const r = f['inv-both-expired'];
        if (r) r.dates.invoice_paid = { state: 'known', date: '2026-05-01' };
      }),
    },
    expected: calculated(inv('inv-both-expired', INV_ALL, 'may_erase', ended), {
      refusals: ['plan_must_be_recalculated'],
      changed: ['facts'],
    }),
  },
  {
    // Another invoice is put under the same plan: the record id differs, so the facts differ.
    name: 'record swapped between plan and execution',
    mode: 'scheduled',
    today: T,
    records: ['inv-both-expired'],
    then: {
      mutateFacts: factsOf((f) => {
        const normal = f['inv-normal'];
        const swapped = f['inv-both-expired'];
        if (normal && swapped) f['inv-both-expired'] = { ...normal, recordId: 'inv-both-expired' };
      }),
    },
    expected: calculated(inv('inv-both-expired', INV_ALL, 'may_erase', ended), {
      refusals: ['plan_must_be_recalculated'],
      changed: ['facts'],
    }),
  },
  {
    name: 'execution on another day than the plan',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    then: { today: '2026-06-16' },
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      refusals: ['plan_must_be_recalculated'],
      changed: ['day'],
    }),
  },

  // --- rule status ------------------------------------------------------------------------
  {
    // reviewBy 2026-06-14 is before today: calculated, execution forbidden.
    name: 'rule past its reviewBy: calculated, execution forbidden',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    mutatePolicy: mutateRule(MARKETING, (r) => (r.reviewBy = '2026-06-14')),
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      refusals: ['rule_review_overdue'],
    }),
  },
  {
    name: 'reviewBy equal to today is not overdue',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    mutatePolicy: mutateRule(MARKETING, (r) => (r.reviewBy = T)),
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended)),
  },
  {
    // `example` values may be calculated and shown, never executed.
    name: 'rule with example confirmation: calculated, execution forbidden',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    mutatePolicy: mutateRule(MARKETING, (r) => (r.confirmation = { status: 'example' })),
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      refusals: ['rule_not_confirmed'],
    }),
  },

  // --- invalid policy: the whole plan is refused ------------------------------------------
  {
    name: 'rule without a source is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(ACC, (r) => delete r.source),
    expected: refused([{ code: 'rule_source_incomplete', ruleId: ACC }]),
  },
  {
    name: 'rule whose source has no version is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(ACC, (r) => (r.source = { ...(r.source as object), version: '' })),
    expected: refused([{ code: 'rule_source_incomplete', ruleId: ACC }]),
  },
  {
    name: 'rule without an owner is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => (r.owner = '  ')),
    expected: refused([{ code: 'rule_owner_missing', ruleId: CLAIM }]),
  },
  {
    name: 'reviewBy that is not a calendar day is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => (r.reviewBy = '2027-02-30')),
    expected: refused([{ code: 'rule_review_date_invalid', ruleId: CLAIM }]),
  },
  {
    name: 'negative period is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => (r.period = { years: -1, endsAt: 'exact' })),
    expected: refused([{ code: 'rule_period_invalid', ruleId: CLAIM }]),
  },
  {
    name: 'duplicate rule id is invalid',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: (p) => {
      const next = loose(p);
      const first = next.rules[0];
      next.rules.push(structuredClone(first ?? {}));
      return next as unknown as RetentionPolicy;
    },
    expected: refused([{ code: 'rule_id_duplicate', ruleId: ACC }]),
  },
  {
    // Two `maximum` rules on one column with equal priority and different periods.
    name: 'two maximum rules contradicting each other on one column',
    mode: 'scheduled',
    today: T,
    records: ['mkt-active'],
    mutatePolicy: (p) => shortMarketingRule(p, 1, 1),
    expected: refused([{ code: 'rules_conflict', column: 'marketing_profiles.email' }]),
  },
  {
    // The higher priority number applies to the shared column: email ends 2026-09-17
    // (2026-03-01 + 200 days), the other columns keep the 400 days to 2027-04-05.
    name: 'higher priority resolves two maximum rules on one column',
    mode: 'scheduled',
    today: T,
    records: ['mkt-active'],
    mutatePolicy: (p) => shortMarketingRule(p, 1, 2),
    expected: calculated([
      ...mkt('mkt-active', ['email'], 'keep_until', { until: '2026-09-17' }),
      ...mkt(
        'mkt-active',
        MKT.filter((c) => c !== 'email'),
        'keep_until',
        { until: '2027-04-05' },
      ),
    ]),
  },
  {
    name: 'scope naming a column that does not exist',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) =>
      (r.scope as { columns: string[] }).columns.push('buyer_phone'),
    ),
    expected: refused([
      { code: 'scope_column_unknown', ruleId: CLAIM, column: 'invoices.buyer_phone' },
    ]),
  },
  {
    name: 'scope naming a table that does not exist',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(
      CLAIM,
      (r) => (r.scope = { table: 'invoice_archive', columns: ['number'] }),
    ),
    expected: refused([{ code: 'scope_table_unknown', ruleId: CLAIM }]),
  },
  {
    name: 'whole-table scope without columns is refused',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(
      CLAIM,
      (r) => ((r as Record<string, unknown>).scope = { table: 'invoices' }),
    ),
    expected: refused([{ code: 'scope_whole_table', ruleId: CLAIM }]),
  },
  {
    name: 'empty column list is a whole-table scope',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(
      CLAIM,
      (r) => ((r as Record<string, unknown>).scope = { table: 'invoices', columns: [] }),
    ),
    expected: refused([{ code: 'scope_whole_table', ruleId: CLAIM }]),
  },
  {
    name: 'wildcard column is a whole-table scope',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => (r.scope = { table: 'invoices', columns: ['*'] })),
    expected: refused([{ code: 'scope_whole_table', ruleId: CLAIM }]),
  },
  {
    name: 'start event column that does not exist',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => {
      const [event] = (r.start as { events: { column: string }[] }).events;
      if (event) event.column = 'invoices.paid_at';
    }),
    expected: refused([
      { code: 'event_column_unknown', ruleId: CLAIM, column: 'invoices.paid_at' },
    ]),
  },
  {
    name: 'required link that does not exist',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(ACC, (r) => (r.requiredLinks = ['invoices.order_id'])),
    expected: refused([
      { code: 'required_link_unknown', ruleId: ACC, column: 'invoices.order_id' },
    ]),
  },
  {
    name: 'endsEarlyOn on a rule that keeps data is a kind mismatch',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(CLAIM, (r) => {
      r.endsEarlyOn = [
        { event: 'marketing_objection', column: 'invoices.refund_on', required: false },
      ];
    }),
    expected: refused([{ code: 'rule_kind_mismatch', ruleId: CLAIM }]),
  },
  {
    // The payment-deadline year only makes sense with end_of_calendar_year.
    name: 'tax-year start with an exact end is a start/period mismatch',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    mutatePolicy: mutateRule(ACC, (r) => {
      r.start = {
        pick: 'latest',
        events: [
          {
            event: 'tax_year_end_of_payment_deadline',
            column: 'invoices.issued_on',
            required: true,
          },
        ],
      };
      r.period = { years: 4, endsAt: 'exact' };
    }),
    expected: refused([{ code: 'rule_start_period_mismatch', ruleId: ACC }]),
  },

  // --- engine limits ----------------------------------------------------------------------
  {
    // Erasing the marketing profile while the invoice must keep invoices.customer_id: an engine
    // that would cut that link must not execute. The plan itself stays valid and readable.
    // The check result is injected: a mock proves nothing about a real engine.
    name: 'engine cannot keep the mandatory link: execution forbidden with an explanation',
    mode: 'erasure_request',
    today: T,
    records: ['inv-normal', 'mkt-active'],
    engine: {
      state: 'unsupported',
      problems: [
        {
          code: 'mandatory_link_cut',
          table: 'invoices',
          column: 'customer_id',
          explanation:
            'Silnik nadpisałby kolumnę invoices.customer_id, którą faktura musi zachować.',
        },
      ],
    },
    expected: calculated(
      [
        ...invNormalKept(),
        ...mkt('mkt-active', MKT, 'may_erase', { explanations: ['request_without_other_basis'] }),
      ],
      {
        engineSupport: 'unsupported',
        refusals: ['engine_unsupported'],
        explanation: /invoices\.customer_id/,
      },
    ),
  },
  {
    name: 'engine that can keep the link executes the same plan',
    mode: 'erasure_request',
    today: T,
    records: ['inv-normal', 'mkt-active'],
    engine: { state: 'supported' },
    expected: calculated([
      ...invNormalKept(),
      ...mkt('mkt-active', MKT, 'may_erase', { explanations: ['request_without_other_basis'] }),
    ]),
  },
  {
    name: 'engine not checked while something is to be erased',
    mode: 'scheduled',
    today: T,
    records: ['mkt-expired'],
    engine: { state: 'not_checked' },
    expected: calculated(mkt('mkt-expired', MKT, 'may_erase', ended), {
      engineSupport: 'not_checked',
      refusals: ['engine_not_checked'],
    }),
  },
  {
    // Nothing is erased, so the engine check is not needed.
    name: 'engine not checked but nothing is erased: not needed',
    mode: 'scheduled',
    today: T,
    records: ['inv-normal'],
    engine: { state: 'not_checked' },
    expected: calculated(invNormalKept(), { engineSupport: 'not_needed' }),
  },
];

function shortMarketingRule(
  policy: RetentionPolicy,
  basePriority: number,
  shortPriority: number,
): RetentionPolicy {
  const next = loose(policy);
  const base = next.rules.find((r) => r.id === MARKETING);
  if (!base) throw new Error('fixture rule missing');
  base.priority = basePriority;
  next.rules.push({
    ...structuredClone(base),
    id: 'RET-MKT-SHORT',
    scope: { table: 'marketing_profiles', columns: ['email'] },
    period: { days: 200, endsAt: 'exact' },
    priority: shortPriority,
  });
  return next as unknown as RetentionPolicy;
}
