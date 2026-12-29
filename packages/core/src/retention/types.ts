/**
 * Contract of the local retention plan for `invoice`, `order` and `marketing_profile`.
 *
 * The plan only calculates. It never talks to KSeF or to an accounting service, and it says nothing
 * about the copies kept there (see `OtherCopy`). The reasoning, the sources and the field tables
 * are in docs/stonekeep/retention-fields.md.
 *
 * No period is built in as law: every period comes from a rule file owned by the customer, with a
 * source, an owner and a review date. A value nobody confirmed is marked `example`.
 *
 * Rules the planner must follow:
 *  1. Columns are always listed. A whole table, an empty list or `*` is an invalid policy.
 *  2. Each basis keeps only its own columns. When one basis ends and another is valid, only the
 *     columns of the valid one stay.
 *  3. A column of a listed table that no rule covers is `person_decides`, never erased silently.
 *  4. An unknown date or flag makes the whole record `unknown`, not only the rule's columns.
 *  5. The last day of a period still keeps; the next day does not. Dates are Polish calendar days.
 *  6. Outcomes win in the order of `RETENTION_OUTCOMES`.
 *  7. A plan is valid for one policy, one set of facts, one database schema and config, and one day
 *     (see `PlanValidity`).
 *  8. Every open or unknown hold blocks, unless the rule says with a reason that it does not matter.
 *  9. No rule on a table is left out silently. Facts name every group a record belongs to; a rule of
 *     a group they neither name nor exclude with a reason leaves the record to a person.
 * 10. An invoice and its corrections are one family. None of them may be erased, not even in part,
 *     unless all of them may be and the duty to store ended for each in the same, stated way.
 * 11. An objection or a withdrawn consent in any record ends marketing for the whole person.
 *
 * Facts, decisions and issues carry identifiers, dates, flags and codes only, never data values.
 */
/**
 * Why the engine cannot keep a document whole. They stand here and not beside the check, because that file
 * names types of `pg`, and this one is read through the main entry, which needs no other package.
 */
export type EngineSupportCode =
  | 'mandatory_data_in_subject_table'
  | 'mandatory_link_cut'
  | 'mandatory_column_anonymized'
  | 'mandatory_table_deleted'
  | 'cascade_would_delete'
  | 'not_null_link'
  | 'delete_would_fail'
  | 'unknown_reference';

export interface EngineSupportProblem {
  code: EngineSupportCode;
  table: string;
  column?: string;
  /** Polish, for the data owner. Identifiers only, no data values. */
  explanation: string;
}

/** Calendar day, `YYYY-MM-DD`, in Europe/Warsaw. */
export type IsoDate = string;
/** `table.column`. */
export type ColumnRef = `${string}.${string}`;

export const RECORD_GROUPS = ['invoice', 'order', 'marketing_profile'] as const;
export type RecordGroup = (typeof RECORD_GROUPS)[number];

// ---------------------------------------------------------------------------
// Rules (the customer's policy file)

export const START_EVENTS = [
  'invoice_issued',
  /**
   * Any day of the year in which the latest payment deadline fell, of every tax the document
   * supports (income tax is usually due after VAT). Not the invoice date. Only with
   * `end_of_calendar_year`.
   */
  'tax_year_end_of_payment_deadline',
  /** Last day of the accounting year the document belongs to (it need not be 31 December). */
  'accounting_year_end',
  'invoice_paid',
  'correction_issued',
  'refund_paid',
  'order_placed',
  'goods_delivered',
  'contract_performed',
  /** The day a claim could first be demanded (wymagalność), set by a person. */
  'claim_due',
  'claim_closed',
  'proceedings_closed',
  'consent_withdrawn',
  'marketing_objection',
  'last_activity',
] as const;
export type StartEvent = (typeof START_EVENTS)[number];

export interface StartEventSource {
  event: StartEvent;
  /** Column holding the date. It may be in another table than the scope. */
  column: ColumnRef;
  /**
   * `true`: without this date the period cannot be calculated. `false`: the event may never happen
   * (a refund), so `not_occurred` is ignored. `unknown` blocks in both cases.
   */
  required: boolean;
}

export interface RetentionStart {
  /** With several events the period runs from the latest known one. */
  pick: 'latest';
  events: readonly [StartEventSource, ...StartEventSource[]];
}

export const PERIOD_UNITS = ['years', 'months', 'days'] as const;
export const PERIOD_ENDS = ['exact', 'end_of_calendar_year'] as const;

/**
 * Exactly one unit. `exact`: event + period; a day that does not exist becomes the last day of that
 * month. `end_of_calendar_year`: 31 December of the year in which the exact end falls.
 */
export type RetentionPeriod = { endsAt: (typeof PERIOD_ENDS)[number] } & (
  | { years: number; months?: never; days?: never }
  | { months: number; years?: never; days?: never }
  | { days: number; years?: never; months?: never }
);

export const RULE_KINDS = [
  /** The law requires the columns, unchanged, until the end of the period. Survives a request. */
  'obligation',
  /** Needed to establish, pursue or defend a claim. Survives a request while it is valid. */
  'defense',
  /** Needed to perform the contract. A request during the contract is for a person to decide. */
  'contract',
  /** Only the longest allowed time (consent, marketing). Never keeps data against a request. */
  'maximum',
] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export interface RetentionScope {
  table: string;
  /** Explicit column names. `*` and an empty list are invalid. */
  columns: readonly [string, ...string[]];
}

export interface RetentionSource {
  /** Act and article, or the internal document. */
  title: string;
  url: string;
  /** Version of the text that was read, e.g. the consolidated text and its later changes. */
  version: string;
  readOn: IsoDate;
}

/** Until a person confirms a rule it may be calculated and shown, but not executed. */
export type RuleConfirmation =
  | { status: 'example' }
  /** `by` is a role, e.g. `główna księgowa`, not a person's name. */
  | { status: 'confirmed'; by: string; on: IsoDate };

export const HOLD_KINDS = [
  /** Open disagreement, complaint or return. */
  'dispute',
  /** A claim that was made, by or against the controller. */
  'claim',
  /** Court, tax, criminal or supervisory proceedings, or an inspection. */
  'proceedings',
  /** The limitation period of the tax or claim was suspended or restarted: the dates are wrong. */
  'limitation_changed',
  /** The person asked to restrict the data instead of erasing it (Art. 18 GDPR). */
  'restriction_requested',
] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];

export const FACT_FLAGS = [
  /**
   * Accepted by KSeF and given a number. While KSeF stores it, Polish VAT law does not ask the
   * seller for a separate copy, so a local obligation may depend on this flag.
   */
  'invoice_in_ksef',
  /** The buyer is a consumer: other claim periods, and KSeF is optional. */
  'buyer_is_consumer',
  /** The controller keeps books under the Accounting Act (ustawa o rachunkowości). */
  'statutory_books',
] as const;
export type FactFlag = (typeof FACT_FLAGS)[number];

export interface RetentionRule {
  id: string;
  group: RecordGroup;
  kind: RuleKind;
  /** Why the columns are kept, in Polish, for the plan and the reply. No personal data. */
  purpose: string;
  scope: RetentionScope;
  /** All conditions must hold. An unknown flag makes the outcome `unknown`. */
  appliesWhen?: readonly { flag: FactFlag; is: boolean }[];
  start: RetentionStart;
  period: RetentionPeriod;
  /** `maximum` only: from the day of any of these events the rule no longer keeps anything. */
  endsEarlyOn?: readonly StartEventSource[];
  /**
   * `maximum` only: the basis is consent, so a withdrawal ends it. Rules of `marketing_profile` and
   * rules whose `endsEarlyOn` names a withdrawal are treated this way without it.
   */
  consentBased?: boolean;
  /** Every hold freezes the columns of this rule, except those listed here with a reason. */
  holdsNotApplicable?: readonly { hold: HoldKind; why: string }[];
  /**
   * Foreign keys that must keep their value while this rule is valid, e.g. `invoices.order_id`.
   * The engine's `retain` overwrites keys to deleted rows, so execution is checked against these.
   */
  requiredLinks?: readonly ColumnRef[];
  /**
   * Content of the document kept in another table, e.g. the buyer's name in `customers`. It must
   * survive together with the document. Not for `maximum`.
   */
  dataHeldIn?: readonly { table: string; columns: readonly [string, ...string[]] }[];
  /**
   * Columns that stay for as long as any rule keeps a linked invoice (its correction or original).
   * The other columns are then for a person. The linked document counts its own period.
   */
  keepForLinkedDocument?: readonly string[];
  /**
   * Only between `maximum` rules of one group on the same column: the higher number applies. Equal
   * numbers with different periods are a `rules_conflict`. Between groups it decides nothing: a
   * column stays while any group still has a valid rule for it, until the latest end.
   */
  priority?: number;
  source: RetentionSource;
  confirmation: RuleConfirmation;
  /** After this day the plan is still calculated, but must not be executed. */
  reviewBy: IsoDate;
  /** Responsible role, not a person's name. */
  owner: string;
}

/**
 * Columns the owner decided need no rule: technical keys and tables the engine may delete freely.
 * Without an entry here a column no rule covers is `person_decides`. Keys need one too: a primary
 * key can be an e-mail.
 */
export interface NoRuleNeeded {
  table: string;
  columns: readonly [string, ...string[]];
  why: string;
}

export interface RetentionPolicy {
  version: 1;
  /** Set by the customer, e.g. `2026.1`. */
  policyVersion: string;
  rules: readonly [RetentionRule, ...RetentionRule[]];
  noRuleNeeded?: readonly NoRuleNeeded[];
}

// ---------------------------------------------------------------------------
// Facts

export type FactDate =
  | { state: 'known'; date: IsoDate }
  /** Established that it has not happened. An empty column does not prove this by itself. */
  | { state: 'not_occurred' }
  | { state: 'unknown'; why: 'missing' | 'empty' | 'not_a_date' };

export type FactAnswer = 'yes' | 'no' | 'unknown';

export type HoldFact =
  | { state: 'none' }
  | { state: 'open' }
  /** Still blocks on the closing day. */
  | {
      state: 'closed';
      closedOn: IsoDate;
      /**
       * Only for `limitation_changed`: the new last day per rule id, entered by a person. After a
       * suspension or a restart the calculated end is wrong, so without it a person decides.
       */
      periodEnds?: Readonly<Record<string, IsoDate>>;
    }
  | { state: 'unknown' };

/**
 * Both documents must name each other: `corrected_by` or `refunded_by` on one side, `corrects` on
 * the other. Corrections may be in another table, where ids can repeat, so the table is required.
 */
export interface LinkedDocument {
  table: string;
  recordId: string;
  relation: 'corrected_by' | 'corrects' | 'refunded_by';
}

export const COPY_PLACES = ['ksef', 'accounting_service', 'backup', 'other'] as const;

/** A copy outside the local database. The plan lists it for a person and decides nothing there. */
export interface OtherCopy {
  place: (typeof COPY_PLACES)[number];
  exists: FactAnswer;
}

/**
 * A row can serve several purposes, e.g. `users` for orders and marketing. The rules of all named
 * groups apply and the strictest result wins. `group` is short for `groups` with one entry.
 */
export type RecordGroups =
  | { group: RecordGroup; groups?: never }
  | { groups: readonly [RecordGroup, ...RecordGroup[]]; group?: never };

export type RetentionFacts = RecordGroups & {
  /** Internal record id. Never an e-mail, a tax id or a name. */
  recordId: string;
  /** Groups with rules on this table that a person checked and that do not concern this row. */
  groupsNotApplicable?: readonly { group: RecordGroup; why: string }[];
  table: string;
  /** An event that is not listed counts as `unknown` (`missing`). */
  dates: Partial<Record<StartEvent, FactDate>>;
  /** A hold that is not listed counts as `unknown`. */
  holds: Partial<Record<HoldKind, HoldFact>>;
  /** A flag that is not listed counts as `unknown`. */
  flags: Partial<Record<FactFlag, FactAnswer>>;
  /** Corrections of this document and the document it corrects. `[]` means: checked, none. */
  linkedDocuments?: readonly LinkedDocument[];
  otherCopies?: readonly OtherCopy[];
};

// ---------------------------------------------------------------------------
// Decisions

/** In order of precedence: the first one that applies to a column wins. */
export const RETENTION_OUTCOMES = [
  'blocked',
  'unknown',
  'keep_until',
  'person_decides',
  'may_erase',
] as const;
export type RetentionOutcome = (typeof RETENTION_OUTCOMES)[number];

/** Codes only; the renderer holds the Polish text. */
export const RETENTION_EXPLANATIONS = [
  'within_period',
  /** The start event has not happened yet (contract not performed), so there is no end date. */
  'period_not_started',
  'all_periods_ended',
  /** At least one basis ended, the columns stay only under another one. */
  'other_basis_still_valid',
  /** Kept only so that a correction can point at this document. */
  'needed_by_linked_document',
  'ended_early_by_event',
  'request_without_other_basis',
  'hold_open',
  'hold_unknown',
  'start_date_unknown',
  'flag_unknown',
  /** Another rule of the same record has an unknown fact. */
  'record_has_unknown_fact',
  /** The event lies after the calculation day. Kept, and the date needs checking. */
  'event_in_future',
  /** The duty to store a linked invoice has no stated end, or it ended differently (KSeF). */
  'linked_obligation_unclear',
  /** A document of the family names itself as linked. */
  'link_to_itself',
  /** A document of the family names one that the facts do not describe. */
  'linked_document_missing',
  /** One document names the other, but not the other way round, or both claim the same role. */
  'link_one_sided',
  /** The database links two invoice tables, but the facts leave a link out. */
  'links_contradict_schema',
  /** Nobody said whether the invoice has corrections. */
  'linked_documents_unknown',
  /** The limitation period was suspended or restarted and nobody entered the new end. */
  'limitation_end_unknown',
  /** A rule of a group the facts do not mention may concern this record. */
  'group_not_named',
  /** An objection or a withdrawn consent is recorded, but the rule does not say what it ends. */
  'withdrawal_not_covered_by_rule',
  'withdrawal_unknown',
  'no_rule_for_column',
  'no_rule_applies',
  'request_during_contract',
  /** Erasing these columns leaves a row that is no longer the full document. */
  'document_becomes_partial',
  /** The local result does not change what KSeF or the accounting service stores. */
  'other_copies_remain',
] as const;
export type RetentionExplanation = (typeof RETENTION_EXPLANATIONS)[number];

/** How one rule came out for one record. Kept for ended rules too, so a reader can check them. */
export interface BasisResult {
  ruleId: string;
  kind: RuleKind;
  state: 'valid' | 'ended' | 'not_started' | 'not_applicable' | 'held' | 'unknown';
  /** The event the period was counted from. */
  startedBy?: { event: StartEvent; date: IsoDate };
  /** Last day, inclusive. Missing when it cannot be calculated. */
  until?: IsoDate;
}

export type MissingFact =
  | { fact: 'date'; event: StartEvent; column: ColumnRef }
  | { fact: 'flag'; flag: FactFlag }
  /** A linked document (original or correction) has an unknown fact itself. */
  | { fact: 'linked_document'; table: string; recordId: string }
  /** `linkedDocuments` is not given for this invoice. */
  | { fact: 'linked_documents' }
  /** A record of the person has an unclear or future date of an objection or a withdrawn consent. */
  | { fact: 'withdrawal'; event: StartEvent; table: string; recordId: string };

interface DecisionBase {
  recordId: string;
  groups: readonly RecordGroup[];
  /** Groups with rules on this table that the facts neither name nor exclude. */
  unnamedGroups?: readonly RecordGroup[];
  /** Columns that share this decision. Within one record each column is in exactly one decision. */
  columns: readonly [ColumnRef, ...ColumnRef[]];
  explanations: readonly [RetentionExplanation, ...RetentionExplanation[]];
  /** Every rule that covers these columns. Empty when there is none. */
  bases: readonly BasisResult[];
  /** Purposes the kept data may no longer serve, e.g. marketing after an objection. */
  restrictUse?: readonly 'marketing'[];
}

export type RetentionDecision =
  | (DecisionBase & {
      outcome: 'blocked';
      holds: readonly [HoldKind, ...HoldKind[]];
    })
  | (DecisionBase & { outcome: 'unknown'; missing: readonly [MissingFact, ...MissingFact[]] })
  | (DecisionBase & {
      outcome: 'keep_until';
      /** Last day, inclusive, the latest of the valid bases. `null`: the period has not started. */
      until: IsoDate | null;
      /** Ids of the valid rules that need these columns. */
      basis: readonly [string, ...string[]];
    })
  | (DecisionBase & { outcome: 'person_decides' })
  | (DecisionBase & { outcome: 'may_erase' });

// ---------------------------------------------------------------------------
// Can the engine carry it out?

/**
 * Limits that depend on the plan, next to the schema checks of `engine-support.ts`. The engine's
 * `retain` works on a whole table: all rows of the person stay, or all are deleted.
 */
export const PLAN_SUPPORT_CODES = [
  /** Rows of one table have different outcomes, or a row to erase is in a table with `retain`. */
  'mixed_outcomes_in_table',
  /** The engine's config would change or delete a column the plan keeps, or keep one it erases. */
  'config_differs_from_plan',
  /** The type of the column has no safe anonymized value, so the engine would skip it. */
  'column_not_anonymizable',
  /** NOT NULL text gets a random placeholder: a false value in a document that must stay true. */
  'placeholder_in_document',
] as const;
export type PlanSupportCode = (typeof PLAN_SUPPORT_CODES)[number];

export interface PlanSupportProblem {
  code: PlanSupportCode;
  table: string;
  column?: string;
  /** Polish, for the data owner. Identifiers only. */
  explanation: string;
}

export type RetentionEngineProblem = EngineSupportProblem | PlanSupportProblem;

export type RetentionEngineSupport =
  | { state: 'supported' }
  | {
      state: 'unsupported';
      problems: readonly [RetentionEngineProblem, ...RetentionEngineProblem[]];
    }
  /** No database schema was given. Execution is forbidden, the same as `unsupported`. */
  | { state: 'not_checked' }
  /** Nothing is to be erased. */
  | { state: 'not_needed' };

// ---------------------------------------------------------------------------
// Plan

/** Any of these refuses the whole plan: no decisions are returned. */
export const POLICY_ISSUES = [
  'scope_whole_table',
  'scope_table_unknown',
  'scope_column_unknown',
  'event_column_unknown',
  'required_link_unknown',
  'rule_id_duplicate',
  'rule_source_incomplete',
  'rule_owner_missing',
  'rule_review_date_invalid',
  'rule_period_invalid',
  /** `tax_year_end_of_payment_deadline` together with an `exact` end. */
  'rule_start_period_mismatch',
  /** `endsEarlyOn` or `priority` on a rule that keeps data. */
  'rule_kind_mismatch',
  'rules_conflict',
  'policy_version_missing',
  /** Anything else the strict schema refuses, e.g. an unknown key. */
  'rule_malformed',
  /** The facts describe a table that no rule of the groups they name covers. */
  'table_without_rules',
] as const;
export type PolicyIssueCode = (typeof POLICY_ISSUES)[number];

export interface PolicyIssue {
  code: PolicyIssueCode;
  ruleId?: string;
  table?: string;
  column?: string;
  /** Place in the rules file, e.g. `rules.2.period`. Never the value. */
  path?: string;
}

/** The plan is returned, but must not be executed. */
export const EXECUTION_REFUSALS = [
  'policy_invalid',
  /** The policy, the facts or the day changed. See `PlanValidity`. */
  'plan_must_be_recalculated',
  'rule_review_overdue',
  /** An applied rule still holds example values. */
  'rule_not_confirmed',
  'engine_unsupported',
  'engine_not_checked',
  /** Open `unknown`, `person_decides` or `blocked` on a row the engine would touch. */
  'decisions_open',
  /** The facts do not cover every row of the person that the engine would change. */
  'records_incomplete',
  /** There is nothing to carry out; the engine would still delete the person and cut links. */
  'nothing_to_erase',
] as const;
export type ExecutionRefusal = (typeof EXECUTION_REFUSALS)[number];

export type PlanExecution =
  | { allowed: true }
  | {
      allowed: false;
      refusals: readonly [ExecutionRefusal, ...ExecutionRefusal[]];
      /** Polish, one per refusal. Identifiers only. */
      explanations: readonly string[];
    };

/** What the plan was calculated from. A plan is compared with this before it is used. */
export interface PlanInputs {
  policyVersion: string;
  /** SHA-256 of the rules without the version: catches an edit that forgot to change `policyVersion`. */
  policyDigest: string;
  /** SHA-256 of the facts. They hold no data values. */
  factsDigest: string;
  rowCountsDigest: string;
  /** SHA-256 of tables, columns and foreign keys. `null`: no catalog was given. */
  schemaDigest: string | null;
  /** SHA-256 of the connector config. `null`: no config was given. */
  configDigest: string | null;
  calculatedFor: IsoDate;
}

export type PlanValidity =
  | { state: 'current' }
  | {
      state: 'recalculate';
      changed: readonly [PlanInputChange, ...PlanInputChange[]];
    };
export type PlanInputChange =
  'policy_version' | 'policy_content' | 'facts' | 'row_counts' | 'schema' | 'config' | 'day';

export type PlanMode =
  /** Periodic review. */
  | 'scheduled'
  /** A person asked for erasure (Art. 17 GDPR). `maximum` rules no longer keep anything. */
  | 'erasure_request';

export type RetentionPlan =
  | {
      status: 'calculated';
      mode: PlanMode;
      inputs: PlanInputs;
      decisions: readonly RetentionDecision[];
      engineSupport: RetentionEngineSupport;
      execution: PlanExecution;
      /** Copies a person still has to check, by record. */
      otherCopies: readonly (OtherCopy & { table: string; recordId: string })[];
    }
  | {
      status: 'refused';
      mode: PlanMode;
      inputs: PlanInputs;
      issues: readonly [PolicyIssue, ...PolicyIssue[]];
      execution: Extract<PlanExecution, { allowed: false }>;
    };
