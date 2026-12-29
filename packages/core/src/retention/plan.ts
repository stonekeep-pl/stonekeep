import { createHash } from 'node:crypto';
import { addDays, addMonths } from '../dsar/calendar.js';
import type { Catalog } from '../engine/catalog.js';
import type { ConnectorConfig } from '../engine/config.js';
import { StonekeepError } from '../errors.js';
import {
  engineEffect,
  groupsOf,
  incompleteTables,
  nonEmpty,
  planEngineSupport,
  tableOf,
  unexplainedColumns,
  unique,
} from './plan-support.js';
import { checkRetentionPolicy, columnOf, isIsoDate } from './rules-file.js';
import {
  HOLD_KINDS,
  RETENTION_OUTCOMES,
  type BasisResult,
  type ColumnRef,
  type ExecutionRefusal,
  type FactDate,
  type HoldKind,
  type IsoDate,
  type MissingFact,
  type OtherCopy,
  type PlanExecution,
  type PlanInputChange,
  type PlanInputs,
  type PlanMode,
  type PlanValidity,
  type RecordGroup,
  type PolicyIssue,
  type RetentionDecision,
  type RetentionEngineSupport,
  type RetentionExplanation,
  type RetentionFacts,
  type RetentionOutcome,
  type RetentionPlan,
  type RetentionPolicy,
  type RetentionRule,
  type StartEvent,
  type StartEventSource,
} from './types.js';

/**
 * Calculates the retention plan described in `types.ts`. Pure: no clock, no database, no network,
 * and nothing is carried out. The caller passes the day, the facts and, if it has them, the
 * database catalog and the connector config.
 */

export interface RetentionPlanInput {
  policy: RetentionPolicy;
  /** Records of one person. An objection in one of them restricts the others too. */
  facts: readonly RetentionFacts[];
  /** Calendar day in Poland. */
  day: IsoDate;
  mode: PlanMode;
  /**
   * Rows of this person per table, counted in the database just before. Execution is forbidden when
   * a table the engine would change is missing here or has another number of rows than the facts.
   */
  rowCounts?: Readonly<Record<string, number>>;
  /** Without the catalog columns are not compared, without the config execution stays forbidden. */
  database?: { catalog: Catalog; config?: ConnectorConfig };
}

// ---------------------------------------------------------------------------
// Inputs and validity

/** JSON with sorted keys, so the same content always has the same digest. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}
const digest = (value: unknown): string =>
  createHash('sha256').update(canonical(value)).digest('hex');

/** Digest of the rules. The version is left out, so a change of only the number is told apart. */
export const policyDigest = (policy: RetentionPolicy): string =>
  digest({ ...policy, policyVersion: undefined });

/** Independent of the order in which the database lists tables, columns and keys. */
function schemaDigest(catalog: Catalog): string {
  const sorted = (list: readonly unknown[]): string[] => list.map(canonical).sort();
  return digest({
    schema: catalog.schema,
    tables: sorted([...catalog.tables.values()].map((t) => ({ ...t, columns: sorted(t.columns) }))),
    foreignKeys: sorted(catalog.foreignKeys),
  });
}

/** Call it again with everything read afresh right before a plan is used. */
export function planInputs(input: Omit<RetentionPlanInput, 'mode'>): PlanInputs {
  const { policy, facts, rowCounts, database, day } = input;
  return {
    policyVersion: policy.policyVersion,
    policyDigest: policyDigest(policy),
    factsDigest: digest(facts),
    rowCountsDigest: digest(rowCounts ?? {}),
    schemaDigest: database ? schemaDigest(database.catalog) : null,
    configDigest: database?.config ? digest(database.config) : null,
    calculatedFor: day,
  };
}

export function planValidity(made: PlanInputs, current: PlanInputs): PlanValidity {
  const changes: PlanInputChange[] = [];
  if (made.policyVersion !== current.policyVersion) changes.push('policy_version');
  if (made.policyDigest !== current.policyDigest) changes.push('policy_content');
  if (made.factsDigest !== current.factsDigest) changes.push('facts');
  if (made.rowCountsDigest !== current.rowCountsDigest) changes.push('row_counts');
  if (made.schemaDigest !== current.schemaDigest) changes.push('schema');
  if (made.configDigest !== current.configDigest) changes.push('config');
  if (made.calculatedFor !== current.calculatedFor) changes.push('day');
  const changed = nonEmpty(changes);
  return changed ? { state: 'recalculate', changed } : { state: 'current' };
}

const CHANGE_PL: Record<PlanInputChange, string> = {
  policy_version: 'wersja polityki',
  policy_content: 'treść reguł',
  facts: 'fakty o rekordach',
  row_counts: 'liczba wierszy w bazie',
  schema: 'schemat bazy',
  config: 'konfiguracja silnika',
  day: 'dzień obliczenia',
};

/** Whether a saved plan may still be used. Any change of what it was made from needs a new plan. */
export function executionNow(plan: RetentionPlan, current: PlanInputs): PlanExecution {
  const validity = planValidity(plan.inputs, current);
  if (validity.state === 'current') return plan.execution;
  const before = plan.execution.allowed ? undefined : plan.execution;
  return {
    allowed: false,
    refusals: ['plan_must_be_recalculated', ...(before?.refusals ?? [])],
    explanations: [
      `Plan trzeba obliczyć ponownie, zmieniło się: ${validity.changed.map((c) => CHANGE_PL[c]).join(', ')}.`,
      ...(before?.explanations ?? []),
    ],
  };
}

// ---------------------------------------------------------------------------
// One rule for one record

interface Evaluated {
  rule: RetentionRule;
  result: BasisResult;
  missing: MissingFact[];
  /** Why the rule ended, when it did. */
  endedBy?: 'period' | 'event' | 'request';
  eventInFuture: boolean;
  /** The limitation period changed and nobody entered the new end. */
  limitationOpen?: boolean;
  /** The facts do not say whether the record belongs to the group of this rule. */
  groupOpen?: boolean;
  /** The person withdrew, but the rule does not name an event that ends it. */
  withdrawalOpen?: boolean;
}

/** Objections and withdrawn consents from all records of the person. */
interface Withdrawal {
  /** Earliest day, `undefined` when there is none. */
  since: IsoDate | undefined;
  doubts: MissingFact[];
}
const WITHDRAWALS = ['marketing_objection', 'consent_withdrawn'] as const;

function withdrawalOf(facts: readonly RetentionFacts[], day: IsoDate): Withdrawal {
  const out: Withdrawal = { since: undefined, doubts: [] };
  for (const { table, recordId, dates } of facts) {
    for (const event of WITHDRAWALS) {
      const fact = dates[event];
      if (!fact || fact.state === 'not_occurred') continue;
      // A wrong or future date is not a reason to go on with marketing.
      if (fact.state === 'unknown' || !isIsoDate(fact.date) || fact.date > day) {
        out.doubts.push({ fact: 'withdrawal', event, table, recordId });
      } else if (out.since === undefined || fact.date < out.since) out.since = fact.date;
    }
  }
  return out;
}

/** Rules an objection or a withdrawn consent speaks about. Other maximums run on. */
const endsOnWithdrawal = (rule: RetentionRule): boolean =>
  rule.kind === 'maximum' &&
  (rule.group === 'marketing_profile' ||
    rule.consentBased === true ||
    (rule.endsEarlyOn ?? []).some((s) => WITHDRAWALS.some((w) => w === s.event)));

type Membership = 'named' | 'excluded' | 'open';

/** Every rule on the table gets an answer, so none disappears. */
function membership(rule: RetentionRule, facts: RetentionFacts): Membership {
  if (groupsOf(facts).includes(rule.group)) return 'named';
  return facts.groupsNotApplicable?.some((g) => g.group === rule.group) ? 'excluded' : 'open';
}

const appliesTo = (rule: RetentionRule, hold: HoldKind): boolean =>
  !rule.holdsNotApplicable?.some((h) => h.hold === hold);

function readDate(facts: RetentionFacts, source: StartEventSource): FactDate {
  const fact = facts.dates[source.event];
  if (!fact) return { state: 'unknown', why: 'missing' };
  if (fact.state === 'known' && !isIsoDate(fact.date)) {
    return { state: 'unknown', why: 'not_a_date' };
  }
  return fact;
}

/** Dates that normally lie ahead, so a later day is no sign of a mistake. */
const PLANNED: readonly StartEvent[] = ['tax_year_end_of_payment_deadline', 'accounting_year_end'];

/** Last day of a period, inclusive. */
export function periodEnd(start: IsoDate, period: RetentionRule['period']): IsoDate {
  const end =
    period.days !== undefined
      ? addDays(start, period.days)
      : addMonths(start, period.months ?? period.years * 12);
  return period.endsAt === 'exact' ? end : `${end.slice(0, 4)}-12-31`;
}

function evaluate(
  rule: RetentionRule,
  facts: RetentionFacts,
  day: IsoDate,
  mode: PlanMode,
  withdrawal: Withdrawal,
): Evaluated {
  const done = (
    result: Omit<BasisResult, 'ruleId' | 'kind'>,
    extra: Partial<Evaluated> = {},
  ): Evaluated => ({
    rule,
    result: { ruleId: rule.id, kind: rule.kind, ...result },
    missing: [],
    eventInFuture: false,
    ...extra,
  });

  const member = membership(rule, facts);
  if (member === 'excluded') return done({ state: 'not_applicable' });
  if (member === 'open') return done({ state: 'unknown' }, { groupOpen: true });

  const unknownFlags: MissingFact[] = [];
  for (const { flag, is } of rule.appliesWhen ?? []) {
    const answer = facts.flags[flag] ?? 'unknown';
    if (answer === 'unknown') unknownFlags.push({ fact: 'flag', flag });
    else if ((answer === 'yes') !== is) return done({ state: 'not_applicable' });
  }

  // A maximum never keeps data against a request or an objection, so its own dates do not matter.
  const earlyUnknown: MissingFact[] = [];
  if (rule.kind === 'maximum') {
    if (mode === 'erasure_request') return done({ state: 'ended' }, { endedBy: 'request' });
    const endings = rule.endsEarlyOn ?? [];
    const covered = endings.some((s) => WITHDRAWALS.some((w) => w === s.event));
    if (withdrawal.since !== undefined && covered) {
      return done({ state: 'ended', until: withdrawal.since }, { endedBy: 'event' });
    }
    for (const source of endings) {
      const fact = readDate(facts, source);
      if (fact.state === 'known' && fact.date <= day) {
        return done({ state: 'ended', until: fact.date }, { endedBy: 'event' });
      }
      // A day in the future is a wrong date, not a reason to go on.
      if (fact.state !== 'not_occurred') {
        earlyUnknown.push({ fact: 'date', event: source.event, column: source.column });
      }
    }
    if (endsOnWithdrawal(rule)) for (const one of withdrawal.doubts) earlyUnknown.push(one);
  }

  const missing: MissingFact[] = [];
  let notStarted = false;
  let latest: { event: StartEventSource['event']; date: IsoDate } | undefined;
  for (const source of rule.start.events) {
    const fact = readDate(facts, source);
    if (fact.state === 'unknown') {
      missing.push({ fact: 'date', event: source.event, column: source.column });
    } else if (fact.state === 'not_occurred') {
      if (source.required) notStarted = true;
    } else if (!latest || fact.date > latest.date) {
      latest = { event: source.event, date: fact.date };
    }
  }
  if (missing.length === 0 && !notStarted && latest) {
    let until = periodEnd(latest.date, rule.period);
    const limitation = facts.holds.limitation_changed;
    if (
      rule.kind !== 'maximum' &&
      limitation?.state === 'closed' &&
      appliesTo(rule, 'limitation_changed')
    ) {
      const corrected = limitation.periodEnds?.[rule.id];
      if (!isIsoDate(corrected)) {
        return done(
          { state: 'unknown', startedBy: latest },
          { missing: unknownFlags, limitationOpen: true },
        );
      }
      if (corrected > until) until = corrected;
    }
    // A period that is over ends the basis whatever the open flags say.
    if (day > until) {
      return done({ state: 'ended', startedBy: latest, until }, { endedBy: 'period' });
    }
    const open = [...unknownFlags, ...earlyUnknown];
    return done(
      { state: open.length > 0 ? 'unknown' : 'valid', startedBy: latest, until },
      {
        missing: open,
        eventInFuture: latest.date > day && !PLANNED.includes(latest.event),
        withdrawalOpen: endsOnWithdrawal(rule) && withdrawal.since !== undefined,
      },
    );
  }
  const open = [...missing, ...unknownFlags, ...earlyUnknown];
  return done(
    { state: open.length > 0 ? 'unknown' : 'not_started' },
    {
      missing: open,
      withdrawalOpen: endsOnWithdrawal(rule) && withdrawal.since !== undefined,
    },
  );
}

// ---------------------------------------------------------------------------
// One record

interface Holds {
  kinds: HoldKind[];
  open: boolean;
  unknown: boolean;
}

function activeHolds(rules: readonly RetentionRule[], facts: RetentionFacts, day: IsoDate): Holds {
  const out: Holds = { kinds: [], open: false, unknown: false };
  for (const kind of HOLD_KINDS) {
    if (!rules.some((r) => appliesTo(r, kind))) continue;
    const fact = facts.holds[kind] ?? { state: 'unknown' };
    if (fact.state === 'none') continue;
    if (fact.state === 'closed' && isIsoDate(fact.closedOn)) {
      if (day > fact.closedOn) continue;
      out.open = true;
    } else if (fact.state === 'open') {
      out.open = true;
    } else {
      out.unknown = true;
    }
    out.kinds.push(kind);
  }
  return out;
}

interface RecordState {
  facts: RetentionFacts;
  evaluated: Evaluated[];
  holds: (column: string) => Holds;
  /** The result without the linked documents. */
  own: ColumnDecision[];
}

/** What the other documents of the family (original and corrections) mean for this one. */
interface FamilyState {
  /** False for a document without links. */
  linked: boolean;
  /** A dispute is about the sale, not about one paper. */
  holds: HoldKind[];
  /** Latest day another document is kept by any rule, `undefined` when none is. */
  until: IsoDate | null | undefined;
  doubts: MissingFact[];
  /** Links that cannot be right, in any document of the family. */
  problems: RetentionExplanation[];
  /** Every document may be erased on its own. */
  allErasable: boolean;
  /** The duty to store ended for every document, and in the same way. */
  dutyEnded: boolean;
}

const recordKey = (table: string, recordId: string): string => `${table}/${recordId}`;

const keyOf = (d: { table: string; recordId: string }): string => recordKey(d.table, d.recordId);

/** Keys of all documents linked with this one, directly or through others, in any table. */
function familyOf(record: RecordState, all: ReadonlyMap<string, RecordState>): string[] {
  const own = keyOf(record.facts);
  const found = new Set([own]);
  for (const key of found) {
    for (const l of all.get(key)?.facts.linkedDocuments ?? []) found.add(keyOf(l));
    // A wrong link must not hide the document: one side naming it is enough to look at it.
    for (const { facts } of all.values()) {
      if (facts.linkedDocuments?.some((l) => keyOf(l) === key)) found.add(keyOf(facts));
    }
  }
  found.delete(own);
  return [...found];
}

/** What is wrong with the links of one document. */
function linkProblems(
  { facts }: RecordState,
  all: ReadonlyMap<string, RecordState>,
): RetentionExplanation[] {
  const own = keyOf(facts);
  return (facts.linkedDocuments ?? []).flatMap((link): RetentionExplanation[] => {
    if (keyOf(link) === own) return ['link_to_itself'];
    const other = all.get(keyOf(link));
    if (!other) return ['linked_document_missing'];
    if (linksUnknown(other.facts)) return [];
    const answered = other.facts.linkedDocuments?.some(
      (back) =>
        keyOf(back) === own && (back.relation === 'corrects') !== (link.relation === 'corrects'),
    );
    return answered ? [] : ['link_one_sided'];
  });
}

/**
 * Documents that a foreign key between two invoice tables puts in doubt. Every row of the table
 * that holds the key should name a document of the other one. If one does not, or if its rows are
 * not described at all, it can belong to any document there. Values of keys are not read, so a key
 * inside one table proves nothing here.
 */
function schemaConflicts(
  input: RetentionPlanInput,
  all: ReadonlyMap<string, RecordState>,
): Set<string> {
  const out = new Set<string>();
  const invoices = new Set(
    input.policy.rules.filter((r) => r.group === 'invoice').map((r) => r.scope.table),
  );
  const of = (table: string): RetentionFacts[] =>
    [...all.values()].map((r) => r.facts).filter((f) => f.table === table);
  for (const fk of input.database?.catalog.foreignKeys ?? []) {
    const { table: child, refTable: parent } = fk;
    if (child === parent || !invoices.has(child) || !invoices.has(parent)) continue;
    const children = of(child);
    const loose = children.filter((f) => !f.linkedDocuments?.some((l) => l.table === parent));
    const unseen = children.length === 0 && input.rowCounts?.[child] !== 0;
    if (loose.length === 0 && !unseen) continue;
    for (const f of [...loose, ...of(parent)]) out.add(keyOf(f));
  }
  return out;
}

/** How the duty to store ended, `open` when it did not or no rule speaks about it. */
function dutyOf({ evaluated }: RecordState): 'ended' | 'not_applicable' | 'open' {
  const states = evaluated.filter((e) => e.rule.kind === 'obligation').map((e) => e.result.state);
  if (states.length === 0) return 'open';
  if (states.every((s) => s === 'not_applicable')) return 'not_applicable';
  return states.every((s) => s === 'ended' || s === 'not_applicable') ? 'ended' : 'open';
}

const linksUnknown = (facts: RetentionFacts): boolean =>
  groupsOf(facts).includes('invoice') && facts.linkedDocuments === undefined;

function familyState(
  record: RecordState,
  all: ReadonlyMap<string, RecordState>,
  conflicts: ReadonlySet<string>,
): FamilyState {
  const keys = familyOf(record, all);
  const doubts: MissingFact[] = [];
  if (linksUnknown(record.facts)) doubts.push({ fact: 'linked_documents' });
  const holds: HoldKind[] = [];
  const ends: (IsoDate | null)[] = [];
  const members = [record];
  for (const key of keys) {
    const other = all.get(key);
    // A document nobody described is a problem of the link, see `linkProblems`.
    if (!other) continue;
    members.push(other);
    if (linksUnknown(other.facts) || other.own.some((d) => d.outcome === 'unknown')) {
      const { table, recordId } = other.facts;
      doubts.push({ fact: 'linked_document', table, recordId });
    }
    for (const d of other.own) {
      if (d.outcome === 'blocked') for (const one of d.holds ?? []) holds.push(one);
      if (d.outcome === 'keep_until') ends.push(d.until ?? null);
    }
  }
  const duties = new Set(members.map(dutyOf));
  const inKsef = new Set(members.map((m) => m.facts.flags.invoice_in_ksef ?? 'unknown'));
  return {
    linked: keys.length > 0,
    holds: unique(holds),
    until: ends.length > 0 ? latestEnd(ends) : undefined,
    doubts,
    problems: unique([
      ...members.flatMap((m) => linkProblems(m, all)),
      ...(members.some((m) => conflicts.has(keyOf(m.facts)))
        ? (['links_contradict_schema'] as const)
        : []),
    ]),
    allErasable: members.every((m) => m.own.every((d) => d.outcome === 'may_erase')),
    dutyEnded: duties.size === 1 && !duties.has('open') && inKsef.size === 1,
  };
}

/** `null` (no end yet) is later than any date. */
const latestEnd = (ends: readonly (IsoDate | null)[]): IsoDate | null =>
  ends.includes(null)
    ? null
    : (ends
        .map((e) => e ?? '')
        .sort()
        .at(-1) ?? null);

interface ColumnDecision {
  column: string;
  outcome: RetentionOutcome;
  explanations: RetentionExplanation[];
  bases: BasisResult[];
  until?: IsoDate | null;
  basis?: string[];
  holds?: HoldKind[];
  missing?: MissingFact[];
}

const isOpen = (e: Evaluated): boolean =>
  e.result.state === 'valid' || e.result.state === 'not_started';

/** Rules that apply. Within one group the `maximum` with the highest priority replaces the others. */
function effective(covering: readonly Evaluated[]): Evaluated[] {
  const applying = covering.filter((e) => e.result.state !== 'not_applicable');
  return applying.filter(
    ({ rule }) =>
      rule.kind !== 'maximum' ||
      !applying.some(
        (other) =>
          other.rule.kind === 'maximum' &&
          other.rule.group === rule.group &&
          (other.rule.priority ?? 0) > (rule.priority ?? 0),
      ),
  );
}

/** The codes whose condition holds, in the given order. */
const codes = (
  list: readonly (readonly [boolean, RetentionExplanation])[],
): RetentionExplanation[] => list.filter(([when]) => when).map(([, code]) => code);

/** One column under the rules of its own record. */
function decideColumn(
  column: string,
  record: Omit<RecordState, 'own'>,
  mode: PlanMode,
): ColumnDecision {
  const covering = record.evaluated.filter((e) => e.rule.scope.columns.includes(column));
  const holds = record.holds(column);
  const rules = effective(covering);
  const bases = covering.map(({ rule, result }): BasisResult =>
    holds.kinds.some((h) => appliesTo(rule, h)) ? { ...result, state: 'held' } : result,
  );
  const decision = (
    outcome: RetentionOutcome,
    explanations: RetentionExplanation[],
    extra: Partial<ColumnDecision> = {},
  ): ColumnDecision => ({ column, outcome, explanations, bases, ...extra });

  if (covering.length === 0) return decision('person_decides', ['no_rule_for_column']);

  if (holds.kinds.length > 0) {
    const why = codes([
      [holds.open, 'hold_open'],
      [holds.unknown, 'hold_unknown'],
    ]);
    return decision('blocked', why, { holds: holds.kinds });
  }

  const missing = unique(rules.flatMap((e) => e.missing));
  if (missing.length > 0) {
    const why = codes([
      [missing.some((m) => m.fact === 'date'), 'start_date_unknown'],
      [missing.some((m) => m.fact === 'flag'), 'flag_unknown'],
      [missing.some((m) => m.fact === 'withdrawal'), 'withdrawal_unknown'],
    ]);
    return decision('unknown', why, { missing });
  }

  const unsettled = codes([
    [rules.some((e) => e.groupOpen === true), 'group_not_named'],
    [rules.some((e) => e.limitationOpen === true), 'limitation_end_unknown'],
    [rules.some((e) => e.withdrawalOpen === true), 'withdrawal_not_covered_by_rule'],
  ]);
  if (unsettled.length > 0) return decision('person_decides', unsettled);

  // During a contract a request is for a person to judge, so the contract alone does not keep.
  const keeping = rules.filter(
    (e) => isOpen(e) && !(mode === 'erasure_request' && e.rule.kind === 'contract'),
  );
  if (keeping.length > 0) {
    const until = latestEnd(
      keeping.map((e) => (e.result.state === 'valid' ? (e.result.until ?? null) : null)),
    );
    const why = codes([
      [keeping.some((e) => e.result.state === 'valid'), 'within_period'],
      [keeping.some((e) => e.result.state === 'not_started'), 'period_not_started'],
      [keeping.some((e) => e.eventInFuture), 'event_in_future'],
      [rules.some((e) => e.result.state === 'ended'), 'other_basis_still_valid'],
    ]);
    const basis = keeping.map((e) => e.rule.id);
    return decision('keep_until', why, { until, basis });
  }

  const open = codes([
    [rules.length === 0, 'no_rule_applies'],
    [rules.some(isOpen), 'request_during_contract'],
  ]);
  if (open.length > 0) return decision('person_decides', open);

  return decision(
    'may_erase',
    codes([
      [rules.some((e) => e.endedBy === 'event'), 'ended_early_by_event'],
      [rules.some((e) => e.endedBy === 'request'), 'request_without_other_basis'],
      [rules.some((e) => e.endedBy === 'period'), 'all_periods_ended'],
    ]),
  );
}

/** For an invoice the two usual outside copies are listed even when nobody mentioned them. */
function copiesOf(facts: RetentionFacts): OtherCopy[] {
  const copies = [...(facts.otherCopies ?? [])];
  const add = (place: OtherCopy['place'], exists: OtherCopy['exists']): void => {
    if (!copies.some((c) => c.place === place)) copies.push({ place, exists });
  };
  if (groupsOf(facts).includes('invoice')) {
    add('ksef', facts.flags.invoice_in_ksef ?? 'unknown');
    add('accounting_service', 'unknown');
  }
  return copies.filter((c) => c.exists !== 'no');
}

/** All columns of one record, before the linked documents are looked at. */
function decideOwn(
  record: Omit<RecordState, 'own'>,
  columns: readonly string[],
  mode: PlanMode,
): ColumnDecision[] {
  const decided = columns.map((c) => decideColumn(c, record, mode));
  // One open fact freezes the whole record. The bases still show the ends that are known.
  const missing = unique([
    ...record.evaluated.flatMap((e) => e.missing),
    ...decided.flatMap((d) => d.missing ?? []),
  ]);
  if (missing.length > 0) {
    return decided.map((d) =>
      d.outcome === 'may_erase' || d.outcome === 'keep_until'
        ? { ...d, outcome: 'unknown', explanations: ['record_has_unknown_fact'], missing }
        : d,
    );
  }
  // A rule of an unnamed group may need more of the row than its own columns, e.g. the link.
  if (record.evaluated.some((e) => e.groupOpen)) {
    return decided.map((d) =>
      d.outcome === 'may_erase'
        ? { ...d, outcome: 'person_decides', explanations: ['group_not_named'] }
        : d,
    );
  }
  return decided;
}

/** The own result of a column after a look at the linked documents. It only gets stricter. */
function withFamily(d: ColumnDecision, record: RecordState, family: FamilyState): ColumnDecision {
  if (family.holds.length > 0) {
    return {
      ...d,
      outcome: 'blocked',
      explanations: unique([
        ...(d.outcome === 'blocked' ? d.explanations : []),
        'needed_by_linked_document',
      ]),
      holds: unique([...(d.holds ?? []), ...family.holds]),
    };
  }
  if (d.outcome !== 'may_erase' && d.outcome !== 'keep_until') return d;

  const listed = record.evaluated
    .filter(
      ({ rule, result }) =>
        result.state !== 'not_applicable' && rule.keepForLinkedDocument?.includes(d.column),
    )
    .map((e) => e.rule.id);
  if (family.until !== undefined && listed.length > 0) {
    const own = d.outcome === 'keep_until' ? [d.until ?? null] : [];
    return {
      ...d,
      outcome: 'keep_until',
      until: latestEnd([...own, family.until]),
      basis: unique([...(d.basis ?? []), ...listed]),
      explanations: [
        ...(d.outcome === 'keep_until' ? d.explanations : []),
        'needed_by_linked_document',
      ],
    };
  }
  if (d.outcome === 'keep_until') return d;

  if (family.problems.length > 0) {
    return { ...d, outcome: 'person_decides', explanations: family.problems };
  }
  if (family.doubts.length > 0) {
    const explanations: RetentionExplanation[] = ['linked_documents_unknown'];
    return { ...d, outcome: 'unknown', explanations, missing: family.doubts };
  }
  if (!family.linked || (family.allErasable && family.dutyEnded)) return d;
  return {
    ...d,
    outcome: 'person_decides',
    explanations: family.allErasable
      ? ['linked_obligation_unclear']
      : ['needed_by_linked_document', 'document_becomes_partial'],
  };
}

function decideRecord(
  record: RecordState,
  all: ReadonlyMap<string, RecordState>,
  conflicts: ReadonlySet<string>,
  restricted: boolean,
): RetentionDecision[] {
  const { facts } = record;
  const family = familyState(record, all, conflicts);
  // Copies: the explanations are extended below and the own result is read by other records.
  const decided = record.own
    .map((d) => withFamily(d, record, family))
    .map((d) => ({ ...d, explanations: [...d.explanations] }));
  const unnamed = unique(record.evaluated.filter((e) => e.groupOpen).map((e) => e.rule.group));
  const extra = codes([
    [
      groupsOf(facts).includes('invoice') && decided.some((d) => d.outcome !== 'may_erase'),
      'document_becomes_partial',
    ],
    [copiesOf(facts).length > 0, 'other_copies_remain'],
  ]);

  const groups = new Map<string, ColumnDecision[]>();
  for (const d of decided) {
    if (d.outcome === 'may_erase') for (const one of extra) d.explanations.push(one);
    const key = JSON.stringify({ ...d, column: undefined });
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const order = (d: RetentionDecision): number => RETENTION_OUTCOMES.indexOf(d.outcome);
  return [...groups.values()]
    .map((group) => toDecision(facts, group, restricted, unnamed))
    .sort((a, b) => order(a) - order(b));
}

function toDecision(
  facts: RetentionFacts,
  group: readonly ColumnDecision[],
  restricted: boolean,
  unnamed: readonly RecordGroup[],
): RetentionDecision {
  const first = group[0];
  const columns = nonEmpty(group.map((d): ColumnRef => columnOf(facts.table, d.column)));
  const explanations = nonEmpty(first?.explanations ?? []);
  if (!first || !columns || !explanations) throw new Error('retention decision without a reason');
  const base = {
    recordId: facts.recordId,
    groups: groupsOf(facts),
    ...(unnamed.length > 0 && { unnamedGroups: unnamed }),
    columns,
    explanations,
    bases: first.bases,
    ...(restricted && first.outcome !== 'may_erase' && { restrictUse: ['marketing'] as const }),
  };
  const holds = nonEmpty(first.holds ?? []);
  const missing = nonEmpty(first.missing ?? []);
  const basis = nonEmpty(first.basis ?? []);
  if (first.outcome === 'blocked' && holds) return { ...base, outcome: 'blocked', holds };
  if (first.outcome === 'unknown' && missing) return { ...base, outcome: 'unknown', missing };
  if (first.outcome === 'keep_until' && basis) {
    return { ...base, outcome: 'keep_until', until: first.until ?? null, basis };
  }
  if (first.outcome === 'may_erase') return { ...base, outcome: 'may_erase' };
  return { ...base, outcome: 'person_decides' };
}

// ---------------------------------------------------------------------------
// Plan

function executionOf(
  input: RetentionPlanInput,
  decisions: readonly RetentionDecision[],
  support: RetentionEngineSupport,
): PlanExecution {
  const { policy, facts, day } = input;
  const refusals: ExecutionRefusal[] = [];
  const explanations: string[] = [];
  const refuse = (code: ExecutionRefusal, explanation: string): void => {
    refusals.push(code);
    explanations.push(explanation);
  };
  const used = policy.rules.filter((r) =>
    facts.some((f) => f.table === r.scope.table && membership(r, f) !== 'excluded'),
  );
  const ids = (rules: readonly RetentionRule[]): string => rules.map((r) => r.id).join(', ');

  const overdue = used.filter((r) => r.reviewBy < day);
  if (overdue.length > 0) {
    refuse('rule_review_overdue', `Minął termin przeglądu reguł: ${ids(overdue)}.`);
  }
  const unconfirmed = used.filter((r) => r.confirmation.status !== 'confirmed');
  if (unconfirmed.length > 0) {
    refuse(
      'rule_not_confirmed',
      `Reguły z wartościami przykładowymi, których nikt nie potwierdził: ${ids(unconfirmed)}.`,
    );
  }
  if (support.state === 'not_needed') {
    refuse(
      'nothing_to_erase',
      'Plan nie przewiduje żadnego usunięcia. Nie uruchamiaj usuwania osoby: silnik skasowałby jej wiersz i powiązania.',
    );
  }
  if (support.state === 'not_checked') {
    refuse(
      'engine_not_checked',
      'Nie sprawdzono schematu bazy i konfiguracji, więc nie wiadomo, czy silnik zachowa wymagane dane i powiązania.',
    );
  }
  if (support.state === 'unsupported') {
    const why = support.problems.map((p) => p.explanation).join(' ');
    refuse('engine_unsupported', `Silnik nie wykona tego planu bezpiecznie. ${why}`);
  }
  const effect = engineEffect(input.database);
  const incomplete =
    support.state !== 'not_needed' && effect
      ? nonEmpty(incompleteTables(input, effect))
      : undefined;
  if (incomplete) {
    refuse(
      'records_incomplete',
      `Fakty nie obejmują wszystkich wierszy, które zmieni silnik. ${incomplete.join('; ')}. ` +
        'Silnik działa na wszystkich wierszach osoby, więc wiersz spoza planu zostałby usunięty bez decyzji.',
    );
  }
  const open = decisions.filter(
    (d) =>
      d.outcome !== 'keep_until' &&
      d.outcome !== 'may_erase' &&
      (!effect || effect.affected.has(tableOf(d))),
  );
  if (support.state !== 'not_needed' && open.length > 0) {
    const where = unique(open.map((d) => `${tableOf(d)}/${d.recordId}`)).join(', ');
    refuse(
      'decisions_open',
      `Nierozstrzygnięte zakresy w rekordach: ${where}. Usunięcie osoby zmieniłoby te wiersze.`,
    );
  }
  const list = nonEmpty(refusals);
  return list ? { allowed: false, refusals: list, explanations } : { allowed: true };
}

/** Tables the facts name but no rule of their groups covers. */
function uncoveredFacts(input: RetentionPlanInput): PolicyIssue[] {
  const covered = (f: RetentionFacts): boolean =>
    input.policy.rules.some((r) => r.scope.table === f.table && membership(r, f) === 'named');
  return unique(
    input.facts
      .filter((f) => !covered(f))
      .map((f): PolicyIssue => ({ code: 'table_without_rules', table: f.table })),
  );
}

export function calculateRetentionPlan(input: RetentionPlanInput): RetentionPlan {
  const { policy, facts, day, mode, database } = input;
  if (!isIsoDate(day)) throw new StonekeepError('CONFIG', 'The plan needs a day as YYYY-MM-DD');
  const inputs = planInputs(input);
  const policyIssues = checkRetentionPolicy(policy, database?.catalog);
  const issues = nonEmpty(policyIssues.length > 0 ? policyIssues : uncoveredFacts(input));
  if (issues) {
    return {
      status: 'refused',
      mode,
      inputs,
      issues,
      execution: {
        allowed: false,
        refusals: ['policy_invalid'],
        explanations: ['Reguły są niekompletne albo sprzeczne, dlatego planu nie obliczono.'],
      },
    };
  }

  const withdrawal = withdrawalOf(facts, day);
  const records = new Map<string, RecordState>();
  for (const f of facts) {
    const key = recordKey(f.table, f.recordId);
    if (records.has(key))
      throw new StonekeepError(
        'CONFIG',
        `Two sets of facts describe ${key}; name all groups of a record in \`groups\``,
      );
    const rules = policy.rules.filter((r) => r.scope.table === f.table);
    const info = database?.catalog.tables.get(f.table);
    const columns = new Set([
      ...rules.flatMap((r) => r.scope.columns),
      ...(info ? unexplainedColumns(info, policy) : []),
    ]);
    const record: Omit<RecordState, 'own'> = {
      facts: f,
      evaluated: rules.map((r) => evaluate(r, f, day, mode, withdrawal)),
      // Also for rules that do not apply: a dispute can outlive the duty to store.
      holds: (column) =>
        activeHolds(
          rules.filter((r) => r.scope.columns.includes(column) && membership(r, f) === 'named'),
          f,
          day,
        ),
    };
    records.set(key, { ...record, own: decideOwn(record, [...columns], mode) });
  }

  const objected = withdrawal.since !== undefined || withdrawal.doubts.length > 0;
  const conflicts = schemaConflicts(input, records);
  const decisions = [...records.values()].flatMap((r) =>
    decideRecord(r, records, conflicts, objected),
  );
  const support = planEngineSupport(decisions, input);
  return {
    status: 'calculated',
    mode,
    inputs,
    decisions,
    engineSupport: support,
    execution: executionOf(input, decisions, support),
    otherCopies: facts.flatMap((f) =>
      copiesOf(f).map((c) => ({ ...c, table: f.table, recordId: f.recordId })),
    ),
  };
}
