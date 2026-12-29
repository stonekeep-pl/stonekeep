/**
 * Request coverage: did the run actually fulfil the person's request?
 *
 * The technical status of a deletion run (`completed` / `partial` / `failed`) only says whether a
 * connector threw. It says nothing about work that was skipped, left to a human or never measured.
 * This module answers the second question from typed facts. It never parses `note` texts.
 *
 * Everything here carries identifiers and counts only, never personal data.
 */
import { createHash } from 'node:crypto';
import { FREE_TEXT, PILOT, dateInZone, instantInTimeZone, normalizeName } from '@stonekeep/core';
import type { DeleteResult } from '@stonekeep/core/engine';
import { z } from 'zod';

export const COVERAGE_STATES = [
  /** The change was sent and the system accepted it. It is not read back afterwards. */
  'executed',
  /** Would be done, or was not started. Nothing has happened yet. */
  'planned',
  /** A conclusive search found nothing to act on. */
  'no_match',
  /** The result cannot be stated: the search was not conclusive or nothing was measured. */
  'unknown',
  /** The connector could not look the person up because an identifier is missing. */
  'missing_identifier',
  /** A person has to do something outside Stonekeep. */
  'manual_required',
  /** Kept on purpose. Closes only with an approved basis. */
  'retained',
  /** The operation failed. */
  'error',
] as const;
export type CoverageState = (typeof COVERAGE_STATES)[number];

export const COVERAGE_REASONS = [
  /** The system answered the write with success. Nothing was read back. */
  'acknowledged_by_system',
  'dry_run',
  'not_started',
  'not_found_by_exact_id',
  'search_not_conclusive',
  'not_measured',
  'no_report',
  /** The report or the plugin said something this version does not understand. */
  'invalid_report',
  /** No row with this subject key: erased earlier, never there, or a mistyped key. */
  'subject_not_found',
  /** Rows were still there when read back after the change. */
  'still_present',
  /** Personal data outside the plan: an excluded table or one without a link to the subject. */
  'not_covered',
  'identifier_not_available',
  'no_erase_api',
  'not_supported_by_api',
  /** The provider documents the erasure, and this program has never run it on a real account, so it does not. */
  'erase_not_proven',
  'column_not_changeable',
  /** The row of the person holds her number at a system that no connector of the config handles. */
  'no_connector',
  'kept_by_rule',
  /** Only unlinked from the person's account; the provider keeps the record itself. */
  'detached_only',
  /**
   * Rows of the database that stay and no longer point at the person (resource `link:<table>`). With
   * the cause `text_stays` somebody has to look at what is written there, once for the table.
   */
  'link_removed',
  /** Belongs to a retained table (`parent`) and was left as it is. */
  'kept_with_parent',
  'operation_failed',
] as const;
export type CoverageReason = (typeof COVERAGE_REASONS)[number];

/** More about `not_covered` and `not_measured`, so that a person knows what to check. */
export const COVERAGE_CAUSES = [
  /** The answer to an irreversible call was lost or cut. */
  'answer_lost',
  /** The provider took the command, and reading back still shows the record. */
  'still_there',
  /** One record has her address and nothing else says that it is hers. */
  'owner_not_confirmed',
  /** A person said earlier that the record with her address is somebody else's. */
  'decided_other',
  /** Nobody confirmed that the key belongs to the right account of the provider. */
  'account_not_confirmed',
  /** The key opens test data, so the real records were never looked at. */
  'test_mode',
  /** The provider holds more records that may be this person's. They were not changed. */
  'other_records',
  /** Several records fit and nothing says which one it is. None was changed. */
  'several_records',
  /** Without an e-mail address nobody could look for more records of this person. */
  'others_not_searched',
  /** The provider has no way to look such records up. */
  'out_of_reach',
  'active_subscription',
  /** The key may not read these records. */
  'provider_no_access',
  /** The consent ledger has entries under a key that differs only in its spelling. */
  'similar_key',
  'link_cleared',
  'text_stays',
  'value_found',
  'linked_text',
  'shared_rows',
  /** Her number at another system: nobody was asked there, and after the run nobody knows the number. */
  'other_system',
  /** A person said that this run changes the database only. */
  'left_out',
  'still_needed',
  'record_needs',
  'large_object',
  'linked_outside',
  'trigger',
  'trigger_table',
  'derived_column',
  'trigger_notifies',
  'publication_keeps',
  'replication_slot',
  'replication_slots_hidden',
  'materialized_view',
  'row_security',
  'no_rights',
  /** The search had no time left for this table. */
  'not_reached',
  /** The run stopped before its first change: another plan than the one shown, and a search without time. */
  'time_over',
  /** The program should have searched here and did not. */
  'search_failed',
  /** Too many different addresses in her rows: some were not looked for. */
  'too_many_values',
  /** A value of her own row that another person has too: not looked for elsewhere. */
  'shared_value',
  /** A value stands here that may be hers or somebody else's. Nobody can tell from the data. */
  'maybe_hers',
  /** Her own row was cleared by an earlier run, so this one could find nothing of hers anywhere else. */
  'cleared_before',
  /** A table of the plan, or the people themselves, where something was left out. */
  'plan_table',
  /** Files, an index of words, a table on another server: the program can never look there. */
  'cannot_look',
  /** The saved report contradicts itself. No confirmation can settle that. */
  'report_inconsistent',
  /** The saved report holds nothing that would allow to check it. No confirmation settles that. */
  'older_format',
] as const;
export type CoverageCause = (typeof COVERAGE_CAUSES)[number];

/**
 * May a standing approval (`retentionApprovals`) settle this? Only what is a property of the table, the
 * trigger or the shop, and so the same for the next person. Her own address in a row, a search without
 * time, a missing right and a failure are facts of one run: a decision from January says nothing about them,
 * and only a person who looked can settle them, for that one report. Every cause has to say what it is.
 */
const STANDING: Readonly<Record<CoverageCause, boolean>> = {
  answer_lost: false,
  // Each is about the record of one person at a service.
  still_there: false,
  owner_not_confirmed: false,
  decided_other: false,
  account_not_confirmed: false,
  test_mode: false,
  other_records: false,
  several_records: false,
  others_not_searched: false,
  out_of_reach: true,
  active_subscription: false,
  provider_no_access: false,
  similar_key: false,
  link_cleared: true,
  text_stays: true,
  value_found: false,
  linked_text: true,
  shared_rows: true,
  other_system: false,
  left_out: false,
  still_needed: true,
  record_needs: true,
  large_object: true,
  linked_outside: true,
  trigger: true,
  trigger_table: true,
  derived_column: true,
  trigger_notifies: true,
  publication_keeps: true,
  replication_slot: true,
  replication_slots_hidden: false,
  materialized_view: true,
  row_security: false,
  no_rights: false,
  not_reached: false,
  time_over: false,
  search_failed: false,
  too_many_values: false,
  shared_value: false,
  maybe_hers: false,
  cleared_before: false,
  plan_table: false,
  cannot_look: false,
  report_inconsistent: false,
  older_format: false,
};
/** Nobody looked, or not everywhere: a step of its own. */
const UNSEARCHED: ReadonlySet<CoverageCause | undefined> = new Set<CoverageCause | undefined>([
  'not_reached',
  'search_failed',
  'too_many_values',
  'shared_value',
  'no_rights',
  'row_security',
  'replication_slots_hidden',
  'plan_table',
  'cannot_look',
]);

/** What happened to one kind of record in one system. */
export interface ResourceCoverage {
  /** e.g. `card_token`, `transaction`, or a table name for the database. */
  resource: string;
  state: CoverageState;
  reason: CoverageReason;
  /** Number of records. `null` means "not counted"; it is never reported as 0. */
  count: number | null;
  /** For `kept_with_parent`: the retained table this one belongs to. */
  parent?: string | undefined;
  /** Missing in older reports. */
  cause?: CoverageCause | undefined;
}

/**
 * What each state may be based on. Any other combination is contradictory, so it is not trusted.
 * `counted`: the state claims a measurement, so the number must be there.
 */
const ALLOWED: Readonly<
  Record<CoverageState, { reasons: readonly CoverageReason[]; counted?: boolean }>
> = {
  executed: { reasons: ['acknowledged_by_system'], counted: true },
  planned: { reasons: ['dry_run', 'not_started'] },
  no_match: { reasons: ['not_found_by_exact_id'], counted: true },
  unknown: {
    reasons: [
      'search_not_conclusive',
      'not_measured',
      'no_report',
      'invalid_report',
      'subject_not_found',
      'still_present',
      'not_covered',
    ],
  },
  missing_identifier: { reasons: ['identifier_not_available'] },
  manual_required: {
    reasons: [
      'no_erase_api',
      'not_supported_by_api',
      'erase_not_proven',
      'column_not_changeable',
      'no_connector',
    ],
  },
  retained: { reasons: ['kept_by_rule', 'kept_with_parent', 'detached_only', 'link_removed'] },
  error: { reasons: ['operation_failed'] },
};

const coverageSchema = z
  .object({
    resource: z.string().min(1),
    state: z.enum(COVERAGE_STATES),
    reason: z.enum(COVERAGE_REASONS),
    count: z.number().int().nonnegative().nullable(),
    parent: z.string().min(1).optional(),
    // A cause this version does not know is dropped; the state stays.
    cause: z.enum(COVERAGE_CAUSES).optional().catch(undefined),
  })
  .refine((r) => {
    const rule = ALLOWED[r.state];
    if (!rule.reasons.includes(r.reason)) return false;
    if (rule.counted === true && r.count === null) return false;
    return r.state !== 'no_match' || r.count === 0;
  });

const invalid = (resource = '*'): ResourceCoverage => ({
  resource,
  state: 'unknown',
  reason: 'invalid_report',
  count: null,
});

/** Reports come from files and plugins: whatever is not understood counts as unknown. */
function readCoverage(value: unknown): ResourceCoverage[] {
  if (!Array.isArray(value)) return [invalid()];
  return value.map((entry: unknown) => {
    const parsed = coverageSchema.safeParse(entry);
    if (parsed.success) return parsed.data;
    const name = (entry as { resource?: unknown } | null | undefined)?.resource;
    return invalid(typeof name === 'string' && name !== '' ? name : '*');
  });
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d);
  });
const text = z.string().refine((s) => s.trim() !== '');
const approvalSchema = z.object({
  connector: text,
  resource: text,
  reference: text,
  approvedBy: text,
  approvedOn: isoDate,
  reviewBy: isoDate.optional(),
});
/**
 * How somebody looked where the program could not: a sentence, so that the next person understands it. "x" or
 * "ok" says nothing. Other confirmations name a case or a ticket, and that is enough for them.
 */
const tellsHow = (evidence: string): boolean => {
  const t = evidence.trim();
  return t.length >= 20 && t.split(/\s+/).length >= 3;
};
const confirmationSchema = z.object({
  report: text,
  connector: text,
  resource: text,
  confirmedBy: text,
  confirmedOn: isoDate,
  evidence: text,
});

/**
 * A human decision that keeping some records is justified, or that a table outside the plan is not
 * part of such requests. Stonekeep does not choose or judge the legal basis; it only checks that a
 * named role approved one for exactly these records (or for the table they belong to).
 */
export interface RetentionApproval {
  connector: string;
  resource: string;
  /** Where the basis is documented, e.g. `ROPA: faktury` or a policy id. No personal data. */
  reference: string;
  /** Role that approved it, e.g. `właściciel sklepu`: the controller decides, the IOD advises. Not a person's name. */
  approvedBy: string;
  /** ISO date (YYYY-MM-DD). */
  approvedOn: string;
  /** ISO date after which the decision must be looked at again. */
  reviewBy?: string | undefined;
}

/**
 * A person checked or did something outside Stonekeep for this one request, e.g. the provider
 * answered that the transactions were anonymised. It belongs to a single request, so it is passed
 * to `assessRequest` and never read from shared configuration.
 */
export interface ManualConfirmation {
  connector: string;
  resource: string;
  /** `id` of the report it belongs to. A confirmation never counts for another request. */
  report: string;
  /** Role that confirms it, e.g. `osoba techniczna`. Not a person's name. */
  confirmedBy: string;
  /** ISO date (YYYY-MM-DD), not before the day of the run. */
  confirmedOn: string;
  /** Where the proof is kept, e.g. a case or ticket number. No personal data. */
  evidence: string;
}

/**
 * What a person may settle by hand. An error or a step that never ran needs a new run, and
 * retention needs an approved basis, so neither can be confirmed away.
 */
export const CONFIRMABLE: ReadonlySet<CoverageState> = new Set([
  'manual_required',
  'unknown',
  'missing_identifier',
]);

export const NEXT_ACTIONS = [
  'apply_plan',
  'fix_error_and_retry',
  'provide_identifier',
  'do_manual_step',
  'check_with_provider',
  'approve_retention',
  'check_text',
  'check_subject_key',
  'check_table',
  /** Nobody searched there in this run. No approval of the table settles it. */
  'check_unsearched',
  'check_remaining_rows',
  'start_connector',
] as const;
export type NextActionCode = (typeof NEXT_ACTIONS)[number];

export interface NextAction {
  code: NextActionCode;
  connector?: string;
  resource?: string;
  cause?: CoverageCause;
  /** For `check_text`: how many rows. For `approve_retention` only 0: this run kept none. */
  count?: number;
  /**
   * The plan deletes the row of the person (`goes`), or the run did (`gone`): the same command will not
   * find her again, so it is not advised as something to do afterwards.
   */
  person?: 'goes' | 'gone';
}

export interface ConnectorCoverage extends ResourceCoverage {
  connector: string;
  /** For `retained` and `not_covered`: the matching, still valid approval. */
  approval?: RetentionApproval;
  /** A person settled this resource by hand. The state stays as the system reported it. */
  confirmation?: ManualConfirmation;
}

export interface RequestAssessment {
  version: 1;
  /**
   * `closable`: every resource is settled. `open`: something is missing, unknown or not approved.
   * `simulation`: a dry run, which never proves that anything was done.
   */
  decision: 'closable' | 'open' | 'simulation';
  /** True only for `closable`. Callers must not issue a final confirmation otherwise. */
  canConfirm: boolean;
  resources: ConnectorCoverage[];
  nextActions: NextAction[];
  /** Why a saved report cannot be believed. Only set when there is something. */
  problems?: ReportProblem[];
  /**
   * What the program cannot say, so a person looks before the request is closed: texts in which nobody looked for
   * a name, and places where data stay because somebody said so. `decision` and the exit code do not wait for it.
   */
  beforeClosing?: BeforeClosing;
}

export interface BeforeClosing {
  /** `table.column` of texts that were searched for her address and phone, never for her name. */
  texts: string[];
  /** `leave`: her data stand in the row of somebody else. `not_hers`: a person said that they are not hers. */
  left: { table: string; columns: string[]; rows: number; because: 'leave' | 'not_hers' }[];
}

/** The same for every text of a result, also of one read from a file. */
export function textsNotRead(database: unknown): string[] {
  const seen = z
    .object({
      looked: z.array(
        z.object({
          table: z.string(),
          columns: z.array(z.object({ name: z.string(), state: z.string() })),
        }),
      ),
      vacant: z.array(z.string()).optional(),
    })
    .safeParse(database);
  if (!seen.success) return [];
  const { looked, vacant = [] } = seen.data;
  return looked
    .filter((t) => !vacant.includes(t.table))
    .flatMap((t) =>
      t.columns
        .filter((c) => c.state === 'searched' && FREE_TEXT.test(normalizeName(c.name)))
        .map((c) => `${t.table}.${c.name}`),
    );
}
function beforeClosing(database: unknown): BeforeClosing | undefined {
  const judged = z
    .object({
      subjectFound: z.literal(true),
      judged: z
        .array(
          z.object({
            table: z.string(),
            columns: z.array(z.string()),
            rows: z.number(),
            theirs: z.boolean().optional(),
          }),
        )
        .optional(),
    })
    .safeParse(database);
  if (!judged.success) return undefined;
  const texts = textsNotRead(database);
  const left = (judged.data.judged ?? []).map(({ table, columns, rows, theirs }) => ({
    table,
    columns,
    rows,
    because: theirs === true ? ('leave' as const) : ('not_hers' as const),
  }));
  return texts.length + left.length > 0 ? { texts, left } : undefined;
}

/**
 * Contradictions inside one saved report. Finding none does not prove that nobody changed it:
 * whoever can edit the file can edit all of it.
 */
export type ReportProblem =
  /** The report planned or assessed this system, but has no result for it. */
  | { code: 'system_missing'; connector: string }
  /** The result does not give the assessment that was saved with it. */
  | { code: 'result_differs'; connector: string; resource: string }
  /** The resources agree, the saved verdict does not follow from them. */
  | { code: 'decision_differs' }
  | { code: 'assessment_missing' }
  /** Nothing in it is newer than 0.9.0, which did not save what would be needed to check it. */
  | { code: 'older_format' }
  /** Not the structure this version writes: a part is missing or it is a later version. */
  | { code: 'unknown_format' };

/** The part of a connector report this module reads. Reports written by 0.9.0 and older fit too. */
export interface AssessableConnector {
  connector: string;
  type: string;
  status: 'succeeded' | 'skipped' | 'failed';
  database?: DeleteResult;
  coverage?: readonly ResourceCoverage[];
  error?:
    | {
        outcome?: string | undefined;
        status?: number | undefined;
        code?: string | undefined;
        attempts?: number | undefined;
        outOfTime?: boolean | undefined;
      }
    | undefined;
}

export interface AssessableReport {
  /** Ties the number of the report to its plan, and so to the person. See `sealOf`. */
  seal?: string;
  plan?: { code?: string | undefined } | undefined;
  /** Missing in reports of 0.9.0 and older; those accept no confirmation. */
  id?: string;
  startedAt?: string;
  dryRun: boolean;
  connectors: readonly AssessableConnector[];
  /** The fields below are checked against each other in a report that was saved before. */
  operation?: string;
  finishedAt?: string;
  /** Every system the run meant to handle. */
  planned?: readonly string[];
  request?: unknown;
}

/** Names that mean the database and the consent ledger in every report. */
export const RESERVED_CONNECTOR_NAMES: readonly string[] = ['postgres', 'consent-ledger'];

export interface AssessOptions {
  approvals?: readonly RetentionApproval[];
  confirmations?: readonly ManualConfirmation[];
  /** For approval dates. Defaults to the current date. */
  today?: string;
  /** The report is the unchanged JSON of `stonekeep delete`, which always holds its assessment. */
  savedFile?: boolean;
}

/**
 * Coverage of records found by a conclusive search (an exact id or key): changed, or only planned
 * in a dry run. Do not use it after a search that could have missed something.
 */
export function coverageOfFound(
  resource: string,
  count: number,
  dryRun: boolean,
): ResourceCoverage {
  if (count === 0) return { resource, state: 'no_match', reason: 'not_found_by_exact_id', count };
  return dryRun
    ? { resource, state: 'planned', reason: 'dry_run', count }
    : { resource, state: 'executed', reason: 'acknowledged_by_system', count };
}

/** `elsewhere:<column>`: the column of the people that holds the number at the other system. */
export const OTHER_SYSTEM = 'elsewhere:';

/** Coverage of the database part, derived from its own typed result. */
export function databaseCoverage(result: DeleteResult): ResourceCoverage[] {
  const out: ResourceCoverage[] = [];
  const missing = result.subjectFound === false;
  // A completed earlier run and a mistyped key look the same. A person has to tell them apart. The
  // retained and uncovered tables below stay listed: one answer about the key does not settle them.
  if (missing)
    out.push({
      resource: '*',
      state: 'unknown',
      reason: 'subject_not_found',
      count: null,
      ...(result.peopleHidden ? { cause: 'row_security' as const } : {}),
    });
  // Nothing was looked for, because an earlier run took away what she could be found by.
  if (result.clearedBefore === true)
    out.push({
      resource: '*',
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'cleared_before',
    });
  // 0.9.0 did not record which tables it left alone.
  if (result.uncovered === undefined || result.unverified)
    out.push({ resource: '*', state: 'unknown', reason: 'no_report', count: null });
  const byTable = new Map<string, { rows: number; retained: boolean; remaining: number }>();
  const stays = new Set([
    ...(result.uncovered ?? []).map((u) => u.table),
    ...(result.sideEffects ?? [])
      .filter((f) => f.cause === 'still_needed' || f.cause === 'record_needs')
      .map((f) => f.table),
  ]);
  const only = new Set((result.unlinked ?? []).map((u) => u.table));
  for (const step of result.steps) {
    // Listed below by what stays in these rows. A link that is still there is a failure, see there.
    if (step.action === 'detach' && only.has(step.table) && (step.remaining ?? 0) === 0) continue;
    const entry = byTable.get(step.table) ?? { rows: 0, retained: false, remaining: 0 };
    entry.rows = Math.max(entry.rows, step.rows);
    entry.remaining = Math.max(entry.remaining, step.remaining ?? 0);
    // `detach` only clears a link in somebody else's row, so it is a change, not retention.
    if (step.action === 'retain') entry.retained = true;

    byTable.set(step.table, entry);
  }
  // Rows the program left itself, because rows that stay need them, are said with that cause below. Only
  // what is left beyond them did the database keep (a trigger, a soft delete).
  const kept = new Map<string, number>();
  for (const f of result.sideEffects ?? [])
    if (f.cause === 'still_needed' || f.cause === 'record_needs')
      kept.set(f.table, (kept.get(f.table) ?? 0) + (f.rows ?? 0));
  const written = new Set(
    (result.sideEffects ?? []).filter((f) => f.cause === 'trigger_table').map((f) => f.table),
  );
  for (const [resource, { rows, retained, remaining }] of byTable) {
    const byDatabase = remaining - (kept.get(resource) ?? 0);
    if (remaining > 0 && byDatabase <= 0) continue;
    if (remaining > 0)
      out.push({ resource, state: 'unknown', reason: 'still_present', count: byDatabase });
    // 0 rows of a retained table may also mean that an earlier run already cut the link to the
    // person, so the rule needs an approval either way.
    else if (retained)
      out.push({
        resource,
        state: 'retained',
        reason: 'kept_by_rule',
        count: missing ? null : rows,
      });
    else if (missing) continue;
    // Her rows there stay for a reason that has its own line. "Nothing found" would be false.
    else if (rows === 0 && stays.has(resource)) continue;
    // A trigger wrote there in this very run, and that has a line of its own.
    else if (rows === 0 && written.has(resource)) continue;
    // Reports of 0.9.0 do not say whether the subject existed, so their 0 proves nothing.
    else if (rows === 0 && result.subjectFound === undefined)
      out.push({ resource, state: 'unknown', reason: 'no_report', count: null });
    else out.push(coverageOfFound(resource, rows, result.dryRun));
  }
  for (const { table, rows, columns } of result.unlinked ?? [])
    out.push({
      resource: `link:${table}`,
      ...(result.dryRun
        ? { state: 'planned' as const, reason: 'dry_run' as const }
        : { state: 'retained' as const, reason: 'link_removed' as const }),
      count: rows,
      ...(columns.length > 0 ? { cause: 'text_stays' as const } : {}),
    });
  const planned = new Set(result.steps.map((s) => s.table));
  for (const t of result.uncovered ?? []) {
    const cause = causeOf(t, planned.has(t.table));
    out.push(
      t.reason === 'kept_with_parent'
        ? {
            resource: t.table,
            state: 'retained',
            reason: 'kept_with_parent',
            count: null,
            ...(t.parent !== undefined ? { parent: t.parent } : {}),
          }
        : {
            resource: t.table,
            state: 'unknown',
            reason: 'not_covered',
            count: t.rows ?? null,
            ...(cause !== undefined ? { cause } : {}),
          },
    );
  }
  for (const f of result.sideEffects ?? []) {
    out.push({
      resource:
        f.cause === 'trigger'
          ? `trigger:${f.table}.${f.trigger ?? '?'}`
          : f.cause === 'trigger_table'
            ? `trigger-table:${f.table}`
            : f.cause === 'replication_slot'
              ? `replication-slot:${f.table}`
              : f.cause === 'publication_keeps'
                ? `publication:${f.publication ?? '?'}.${f.table}`
                : f.cause === 'derived_column'
                  ? `derived-column:${f.table}.${(f.columns ?? []).join('+')}`
                  : f.table,
      state: 'unknown',
      reason: 'not_covered',
      count: f.rows,
      ...(f.notifies === true
        ? { cause: 'trigger_notifies' as const }
        : isCause(f.cause)
          ? { cause: f.cause }
          : {}),
    });
  }
  for (const s of result.skipped) {
    if (s.updatedByParent === true) continue;
    out.push({
      resource: `${s.table}.${s.column}`,
      state: 'manual_required',
      reason: 'column_not_changeable',
      count: null,
    });
  }
  // Said on the screen of the run, and the request closed over it all the same: nobody deletes there.
  for (const column of result.elsewhere ?? [])
    out.push({
      resource: `${OTHER_SYSTEM}${column}`,
      state: 'manual_required',
      reason: 'no_connector',
      count: null,
      cause: 'other_system',
    });
  return out;
}

/** Why this place is open. Without a cause it is only a table outside of the plan. */
function causeOf(
  t: NonNullable<DeleteResult['uncovered']>[number],
  planned: boolean,
): CoverageCause | undefined {
  if (t.reason === 'shared_rows' || t.reason === 'linked_text') return t.reason;
  if (t.reason === 'not_searched')
    switch (t.why) {
      case 'time':
      case undefined:
        return 'not_reached';
      case 'no_rights':
        return 'no_rights';
      case 'too_many':
        return 'too_many_values';
      case 'shared':
        return 'shared_value';
      case 'her_rows':
      case 'same_value':
      case 'same_name':
      case 'in_list':
      case 'set_aside':
      case 'others_too':
        return 'maybe_hers';
      case 'unknown':
        return 'search_failed';
      // Files and tables of another server. "It stays, because ..." does not say that nobody is in there;
      // only a statement about the table does (`unrelatedTables`, `notSearched`), or a person who looked.
      case 'type':
      case 'foreign':
      case 'foreign_part':
      case 'objects':
        return planned ? 'plan_table' : 'cannot_look';
    }
  if (t.reason === 'not_readable') return 'row_security';
  // Her own value stands there, wherever it is.
  if ((t.rows ?? 0) > 0 && t.reason !== 'undeclared_link' && t.reason !== 'no_known_fields')
    return 'value_found';
  // What such a table holds is the same for everybody: she may have rows there, and nothing to clear.
  return planned && t.reason !== 'no_known_fields' ? 'plan_table' : undefined;
}

const isCause = (value: string): value is CoverageCause =>
  (COVERAGE_CAUSES as readonly string[]).includes(value);

/** Enough of the shape to derive coverage safely from a report read from a file. */
function isDeleteResult(value: unknown): value is DeleteResult {
  const step = z.object({
    table: z.string(),
    action: z.enum(['retain', 'detach', 'delete', 'anonymize']),
    rows: z.number().int().nonnegative(),
    remaining: z.number().int().nonnegative().optional(),
  });
  return z
    .object({
      dryRun: z.boolean(),
      steps: z.array(step),
      skipped: z.array(z.object({ table: z.string(), column: z.string() })),
      subjectFound: z.boolean().optional(),
      personGoes: z.boolean().optional(),
      unverified: z.boolean().optional(),
      elsewhere: z.array(z.string()).optional(),
      uncovered: z.array(z.object({ table: z.string(), reason: z.string() })).optional(),
      unlinked: z
        .array(
          z.object({
            table: z.string(),
            rows: z.number().int().nonnegative(),
            columns: z.array(z.string()),
          }),
        )
        .optional(),
      sideEffects: z
        .array(
          z.object({
            table: z.string(),
            cause: z.string(),
            trigger: z.string().optional(),
            rows: z.number().int().nonnegative().nullable(),
          }),
        )
        .optional(),
    })
    .safeParse(value).success;
}

function coverageOf(c: AssessableConnector, dryRun: boolean): ResourceCoverage[] {
  if (typeof c !== 'object' || (c as unknown) === null) return [invalid()];
  if (c.status === 'failed')
    return [
      c.error?.outcome === 'unknown'
        ? {
            resource: '*',
            state: 'unknown',
            reason: 'not_measured',
            count: null,
            cause: 'answer_lost',
          }
        : {
            resource: '*',
            state: 'error',
            reason: 'operation_failed',
            count: null,
            ...(c.error?.outOfTime === true ? { cause: 'time_over' as const } : {}),
          },
    ];
  // The type says this cannot happen; a report read from a file may say anything.
  if (!['succeeded', 'skipped'].includes(c.status)) return [invalid()];
  if (c.coverage !== undefined && !(Array.isArray(c.coverage) && c.coverage.length === 0)) {
    // A connector cannot claim that a dry run changed something.
    return readCoverage(c.coverage).map((r) =>
      dryRun && r.state === 'executed' ? { ...r, state: 'planned', reason: 'dry_run' } : r,
    );
  }
  if (c.database) {
    if (!isDeleteResult(c.database)) return [invalid()];
    const fromDatabase = readCoverage(databaseCoverage(c.database));
    if (fromDatabase.length > 0) return fromDatabase;
  }
  // Older reports and plugins that declare nothing: the outcome is not known. Guessing from the
  // step list or the note would turn "we did not look" into "done".
  return [{ resource: '*', state: 'unknown', reason: 'no_report', count: null }];
}

/** What an assessment says about one resource, without the decisions of people. */
const factOf = (r: Partial<ConnectorCoverage> | null): string =>
  JSON.stringify([
    r?.connector,
    r?.resource,
    r?.state,
    r?.reason,
    r?.count,
    r?.parent ?? null,
    r?.cause ?? null,
  ]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Fields 0.9.0 never wrote. One of them shows that the report had an assessment once. */
const NEWER = {
  report: ['id', 'planned', 'request', 'plan', 'stopped', 'retention'],
  connector: ['coverage'],
  database: ['subjectFound', 'uncovered', 'unverified', 'sideEffects', 'refusals', 'plan'],
} as const;

function newerThan090(report: AssessableReport): boolean {
  const has = (value: unknown, fields: readonly string[]): boolean =>
    isObject(value) && fields.some((f) => value[f] !== undefined);
  return (
    has(report, NEWER.report) ||
    report.connectors.some(
      (c) =>
        has(c, NEWER.connector) ||
        (isObject(c) && has(c.database, NEWER.database)) ||
        (isObject(c) && has(c.error, ['outcome'])),
    )
  );
}

/**
 * What is wrong with the structure of a whole saved file. A report with an assessment has all of
 * its parts; cutting some out must not make it pass as a report of an older version.
 */
function formatProblem(report: AssessableReport): ReportProblem | undefined {
  const { request, planned, operation } = report;
  if (request === undefined)
    return { code: newerThan090(report) ? 'assessment_missing' : 'older_format' };
  const complete =
    isObject(request) &&
    request.version === 1 &&
    Array.isArray(request.resources) &&
    Array.isArray(planned) &&
    typeof report.id === 'string' &&
    operation === 'delete';
  return complete ? undefined : { code: 'unknown_format' };
}

/**
 * A saved report says three times what was done: which systems were planned, what came out, and how
 * that was assessed. Compare them, so that a system or an error that was cut out is noticed. Only
 * what makes a report look better than it was saved is a problem; a later version may find more.
 * A report of 0.9.0 has none of this: as a saved file it is marked as one that cannot be checked.
 */
function problemsOf(
  report: AssessableReport,
  resources: readonly ConnectorCoverage[],
  complete: boolean,
): ReportProblem[] {
  const present = new Set(
    report.connectors.map((c) => (c as { connector?: unknown } | null)?.connector),
  );
  const missing = new Set<string>();
  const need = (name: unknown): void => {
    if (typeof name === 'string' && !present.has(name)) missing.add(name);
  };
  if (Array.isArray(report.planned)) report.planned.forEach(need);

  const { request } = report;
  const result: AssessableReport = { ...report };
  delete result.request;
  delete result.planned;
  delete result.operation;
  const assessment = request as { decision?: unknown; resources?: unknown } | null | undefined;
  const saved: unknown = assessment?.resources;
  const problems: ReportProblem[] = [];
  if (Array.isArray(saved)) {
    const list = saved as (Partial<ConnectorCoverage> | null)[];
    for (const r of list) need(r?.connector);
    const now = new Set(resources.map(factOf));
    const seen = new Set<string>();
    for (const r of list) {
      if (now.has(factOf(r))) continue;
      const connector = typeof r?.connector === 'string' ? r.connector : '?';
      const resource = typeof r?.resource === 'string' ? r.resource : '?';
      const key = JSON.stringify([connector, resource]);
      if (missing.has(connector) || seen.has(key)) continue;
      seen.add(key);
      problems.push({ code: 'result_differs', connector, resource });
    }
    // The verdict of that day, from the approvals the report names and without later decisions.
    const finished = z.string().datetime().safeParse(report.finishedAt);
    const then = assessRequest(result, {
      approvals: list.flatMap((r) => (r?.approval ? [r.approval] : [])),
      ...(finished.success ? { today: dateInZone(finished.data) } : {}),
    });
    if (problems.length === 0 && then.canConfirm && assessment?.decision !== 'closable')
      problems.push({ code: 'decision_differs' });
  } else if (!complete && (request !== undefined || report.planned !== undefined)) {
    problems.push({ code: 'assessment_missing' });
  }
  const format = complete ? formatProblem(report) : undefined;
  if (format) problems.push(format);
  return [
    ...[...missing].map((connector): ReportProblem => ({ code: 'system_missing', connector })),
    ...problems,
  ];
}

/**
 * The number of a report, its time and the code of its plan, which holds a mark of the person, in one value.
 * It notices a number that was moved into another report. It is no signature: whoever changes everything in
 * a file can change this as well.
 */
export const sealOf = (report: Pick<AssessableReport, 'id' | 'startedAt' | 'plan'>): string =>
  createHash('sha256')
    .update(JSON.stringify([report.id, report.startedAt, report.plan?.code ?? null]))
    .digest('hex')
    .slice(0, 32);

/** An approval counts only for the same records, once it was given and until its review date. */
function approvalFor(
  connector: string,
  resource: string,
  approvals: readonly RetentionApproval[],
  today: string,
): RetentionApproval | undefined {
  return approvals.find(
    (a) =>
      approvalSchema.safeParse(a).success &&
      a.connector === connector &&
      a.resource === resource &&
      a.approvedOn <= today &&
      (a.reviewBy === undefined || a.reviewBy >= today),
  );
}

export function nextActionOf(r: ConnectorCoverage): NextActionCode | undefined {
  if (r.confirmation ?? r.approval) return undefined;
  switch (r.state) {
    case 'executed':
    case 'no_match':
      return undefined;
    case 'retained':
      // Rows without any text say nothing about her once the link is gone.
      if (r.reason === 'link_removed') return r.cause === 'text_stays' ? 'check_text' : undefined;
      return 'approve_retention';
    case 'planned':
      return r.reason === 'not_started' ? 'start_connector' : 'apply_plan';
    case 'missing_identifier':
      return 'provide_identifier';
    case 'manual_required':
      return 'do_manual_step';
    case 'unknown':
      return r.reason === 'subject_not_found'
        ? 'check_subject_key'
        : r.reason === 'not_covered'
          ? UNSEARCHED.has(r.cause)
            ? 'check_unsearched'
            : 'check_table'
          : r.reason === 'still_present'
            ? 'check_remaining_rows'
            : 'check_with_provider';
    case 'error':
      return 'fix_error_and_retry';
  }
}

/**
 * Decide whether a request can be closed. Works on new reports and on reports saved by 0.9.0,
 * where everything the old format did not record is `unknown`.
 *
 * Scope: only the connectors in the report. Systems that are not configured are not covered, and
 * the result does not say so for them.
 */
export function assessRequest(
  report: AssessableReport,
  options: AssessOptions = {},
): RequestAssessment {
  const today = options.today ?? dateInZone(new Date().toISOString());
  // Anything but an explicit `false` is not proof that the run was real.
  const real = (report as { dryRun?: unknown }).dryRun === false;
  const started = z.string().datetime().safeParse(report.startedAt);
  // Without a known day of the run no confirmation can be placed after it.
  const ranOn = started.success ? dateInZone(started.data) : '9999-12-31';
  const resources = report.connectors.flatMap((c) =>
    coverageOf(c, !real).map((r): ConnectorCoverage => {
      const approvals = options.approvals ?? [];
      const approval =
        (r.state === 'retained' || r.reason === 'not_covered') &&
        (r.cause === undefined || STANDING[r.cause])
          ? (approvalFor(c.connector, r.resource, approvals, today) ??
            (r.parent === undefined
              ? undefined
              : approvalFor(c.connector, r.parent, approvals, today)))
          : undefined;
      const confirmation = CONFIRMABLE.has(r.state)
        ? options.confirmations?.find(
            (x) =>
              confirmationSchema.safeParse(x).success &&
              x.report === report.id &&
              x.confirmedOn >= ranOn &&
              x.connector === c.connector &&
              x.resource === r.resource &&
              x.confirmedOn <= today &&
              // Nobody searched there, so this is the only look: it has to say how, and to belong to this
              // person. Her number in the report of somebody else breaks the seal of that report.
              (!UNSEARCHED.has(r.cause) ||
                (tellsHow(x.evidence) && report.seal === sealOf(report))),
          )
        : undefined;
      return {
        connector: (c as AssessableConnector | null)?.connector ?? '?',
        ...r,
        ...(approval ? { approval } : {}),
        ...(confirmation ? { confirmation } : {}),
      };
    }),
  );

  const problems = problemsOf(report, resources, options.savedFile === true);

  // No confirmation and no approval removes these.
  const nextActions: NextAction[] = problems.map((p) => ({
    code: 'check_with_provider',
    ...('connector' in p ? { connector: p.connector } : {}),
    ...('resource' in p && p.resource !== '*' ? { resource: p.resource } : {}),
    cause: p.code === 'older_format' ? 'older_format' : 'report_inconsistent',
  }));
  for (const r of resources) {
    const code = nextActionOf(r);
    if (code === undefined) continue;
    // One "apply the plan" is enough; every other action is about one resource.
    if (code === 'apply_plan') {
      if (!nextActions.some((a) => a.code === code)) nextActions.push({ code });
    } else {
      nextActions.push({
        code,
        connector: r.connector,
        ...(r.resource === '*' ? {} : { resource: r.resource }),
        ...(r.cause !== undefined ? { cause: r.cause } : {}),
        ...((code === 'check_text' && r.count !== null) ||
        (code === 'approve_retention' && r.count === 0)
          ? { count: r.count }
          : {}),
        ...(r.cause !== undefined &&
        WITHOUT_HER[r.cause] !== undefined &&
        report.connectors.some((c) => c.connector === r.connector && c.database?.personGoes)
          ? { person: real ? ('gone' as const) : ('goes' as const) }
          : {}),
      });
    }
  }

  const looks = simulatedOf(report)
    ? undefined
    : report.connectors
        .map((c) => beforeClosing((c as AssessableConnector | null)?.database))
        .find((x) => x !== undefined);
  const settled = resources.length > 0 && nextActions.length === 0;
  const simulated = simulatedOf(report);
  const decision = simulated ? 'simulation' : real && settled ? 'closable' : 'open';
  return {
    version: 1,
    decision,
    canConfirm: decision === 'closable',
    resources,
    nextActions,
    ...(problems.length > 0 ? { problems } : {}),
    ...(looks ? { beforeClosing: looks } : {}),
  };
}
const simulatedOf = (report: AssessableReport): boolean =>
  (report as { dryRun?: unknown }).dryRun === true;

// ---------------------------------------------------------------------------
// Polish texts for operators (shared by the CLI and reports)

/** Day and time of the search in Poland. It may come from a file, so anything but an instant is nothing. */
export function searchTime(at: unknown): { day: string; time: string } | undefined {
  if (typeof at !== 'string' || !z.string().datetime().safeParse(at).success) return undefined;
  const local = instantInTimeZone(at, 'Europe/Warsaw');
  return { day: local.slice(0, 10), time: local.slice(11, 19) };
}

export const DECISION_PL: Readonly<Record<RequestAssessment['decision'], string>> = {
  closable: 'Wniosek można zamknąć',
  open: 'Wniosku nie można jeszcze zamknąć',
  simulation: 'Symulacja: nic nie zostało wykonane, wniosku nie można zamknąć',
};

/** The verdict, never shorter than the truth: "can be closed" stands alone only when nothing is left to look at. */
export const decisionPl = (r: Pick<RequestAssessment, 'decision' | 'beforeClosing'>): string =>
  r.decision === 'closable' && r.beforeClosing !== undefined
    ? 'Program nie ma już nic do zrobienia. Zanim zamkniesz wniosek, sprawdź jeszcze to, co niżej'
    : DECISION_PL[r.decision];
const rowsOf = (n: number): string => {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? 'wiersz' : few ? 'wiersze' : 'wierszy'}`;
};
/** The lines under the verdict. Every place by its name; of the texts as many as somebody reads. */
export function beforeClosingPl(b: BeforeClosing | undefined): string[] {
  if (b === undefined) return [];
  const more = b.texts.length - 15;
  return [
    ...(b.texts.length > 0
      ? [
          `Zanim zamkniesz, przejrzyj teksty, w których nikt nie szukał imienia ani nazwiska tej osoby: ${b.texts.slice(0, 15).join(', ')}${more > 0 ? ` i jeszcze ${more} (wszystkie są w raporcie JSON, beforeClosing.texts)` : ''}.`,
        ]
      : []),
    ...b.left.map(({ table, columns, rows, because }) => {
      const where = `${table}${columns.length > 0 ? ` (${columns.join(', ')})` : ''}: ${rowsOf(rows)}`;
      return because === 'leave'
        ? `Dane tej osoby zostały w cudzym zapisie, bo tak ktoś odpowiedział: ${where}. Popraw je ręcznie albo zapisz w sprawie, dlaczego zostają.`
        : `Został zapis, o którym ktoś powiedział, że to nie dane tej osoby: ${where}. Jeśli nikt do niego nie zajrzał, zajrzyj teraz.`;
    }),
  ];
}

export const COVERAGE_STATE_PL: Readonly<Record<CoverageState, string>> = {
  executed: 'wykonano',
  planned: 'zaplanowano',
  no_match: 'sprawdzono, brak danych',
  unknown: 'wynik nieznany',
  missing_identifier: 'brak identyfikatora',
  manual_required: 'do ręcznego wykonania',
  retained: 'zachowano',
  error: 'błąd',
};

/** One case, one report. After the deletion nobody can search again: her address is gone from the database. */
const BY_HAND =
  'Stałe zatwierdzenie tabeli tego nie rozstrzyga. Po usunięciu program nie zna już adresu tej osoby, więc sprawdź to miejsce ręcznie i zapisz wynik dla tej jednej sprawy (request-status raport.json --decisions plik.yaml, w pliku confirmations: kto, kiedy i jak sprawdził)';
/** What to write into the config of the connector when the search ran out of time. */
export const MORE_TIME = 'connection: { searchTimeoutMs: 300000, statementTimeoutMs: 300000 }';
const ACTION_PL: Readonly<Record<NextActionCode, string>> = {
  apply_plan: 'Sprawdź plan i uruchom go z --apply',
  fix_error_and_retry: 'Usuń przyczynę błędu i uruchom ponownie',
  provide_identifier: 'Podaj brakujący identyfikator osoby w tym systemie',
  do_manual_step: 'Wykonaj krok ręcznie i zapisz, kto i kiedy to potwierdził',
  check_with_provider: 'Sprawdź stan bezpośrednio u dostawcy',
  check_text: 'Sprawdź treść wpisów',
  approve_retention: 'Uzyskaj zatwierdzenie podstawy dalszego przechowywania',
  check_subject_key:
    'Nie znaleziono osoby o tym kluczu: sprawdź, czy klucz jest poprawny i czy dane usunięto wcześniej',
  check_remaining_rows:
    'Baza zachowała wiersze mimo operacji (np. wyzwalacz lub miękkie usuwanie): sprawdź je',
  check_table: 'Tabela nie jest objęta planem: sprawdź ją ręcznie albo zatwierdź, dlaczego',
  check_unsearched: `Nikt nie szukał tu danych tej osoby. ${BY_HAND}`,
  start_connector: 'Uruchom ponownie: ten system nie został jeszcze obsłużony',
};

/**
 * A retained table without a row of hers in this run. That is no proof that none is kept: an earlier
 * `--mode anonymize` cuts the link and leaves the invoice, with her name in every column the rule does not
 * clear, and the deletion after it counts 0. So the approval is asked for, and the text says why.
 */
const NONE_KEPT_PL =
  'Ten przebieg nie znalazł tu wierszy tej osoby. Nie znaczy to, że żadnych nie ma: wcześniejsze czyszczenie danych (--mode anonymize) mogło je zachować i odłączyć od niej. Zatwierdź raz podstawę przechowywania tej tabeli w retentionApprovals, wystarczy też dla następnych osób';

/** What exactly a person has to check. Goes before the general text of the action. */
const CAUSE_PL: Readonly<Record<CoverageCause, string>> = {
  answer_lost:
    'Odpowiedź dostawcy zaginęła albo nie potwierdza zmiany, a polecenie mogło zostać wykonane. Nie ponawiaj go: najpierw sprawdź u dostawcy, czy dane jeszcze są, i zapisz wynik',
  still_there:
    'Dane nadal są u dostawcy: przyjął polecenie, ale przy ponownym odczycie wpis wciąż tam jest. Sprawdź go w panelu dostawcy, usuń tam albo uruchom ponownie i zapisz wynik',
  owner_not_confirmed:
    'U dostawcy jest wpis z adresem e-mail tej osoby, ale nic innego nie mówi, że należy do niej. Ten sam adres może mieć ktoś inny, więc wpisu nie ruszono. Sprawdź go w panelu dostawcy i podaj numer: wpisu tej osoby albo wpisu kogoś innego (--saas-identity-env)',
  decided_other:
    'U dostawcy jest kontakt, o którym wcześniej zdecydowano, że należy do innej osoby. Nie ruszono go. Potwierdź, że to nadal prawda, i zapisz wynik',
  account_not_confirmed:
    'Nie potwierdzono, że ten klucz należy do Twojego konta, więc „brak danych” niczego nie dowodzi. Porównaj konto z próby bez --apply z panelem dostawcy i zaakceptuj je raz (--accept-account)',
  test_mode:
    'Klucz dostawcy działa w trybie testowym. Prawdziwych danych tej osoby nikt tam nie sprawdził ani nie usunął. Wpisz klucz produkcyjny i uruchom ponownie; jeśli to tylko ćwiczenie na danych testowych, takiego wniosku nie zamykaj',
  other_records:
    'U dostawcy są jeszcze inne wpisy z adresem e-mail tej osoby. Nie ruszono ich, bo ten sam adres może mieć ktoś inny. Znajdź je w panelu dostawcy po adresie e-mail, sprawdź, czyje są, usuń należące do tej osoby i zapisz wynik',
  several_records:
    'Do adresu e-mail tej osoby pasuje kilka wpisów u dostawcy. Żadnego nie zmieniono, bo nie wiadomo, które należą do niej. Sprawdź je w panelu dostawcy i podaj numer właściwego (--saas-identity-env)',
  others_not_searched:
    'Nie ma adresu e-mail, po którym można szukać. Ta osoba może mieć u dostawcy także inne wpisy. Poszukaj jej w panelu dostawcy i zapisz wynik',
  out_of_reach:
    'Tych danych u dostawcy nie da się wyszukać automatycznie, na przykład płatności bez konta klienta. Mogą dotyczyć tej osoby. Poszukaj jej adresu e-mail w panelu dostawcy i zapisz wynik albo zatwierdź, dlaczego u Ciebie takich danych nie ma',
  active_subscription:
    'Ta osoba ma aktywną subskrypcję. Dostawca dalej pobierałby opłaty, a Ty nie wiedziałbyś już, od kogo. Najpierw zakończ subskrypcję w panelu dostawcy; do tego czasu usuwanie się zatrzyma',
  provider_no_access:
    'Nie udało się odczytać tych danych, najczęściej dlatego, że klucz nie ma do nich prawa. Nie wiadomo, czy coś tam jest. Dodaj kluczowi prawo odczytu i uruchom ponownie albo sprawdź w panelu dostawcy i zapisz wynik',
  similar_key:
    'W rejestrze zgód są wpisy pod kluczem, który różni się tylko zapisem (wielkość liter, spacja, zera na początku). Nie usunięto ich, bo mogą należeć do kogoś innego. Sprawdź, czyje to zgody, i zapisz wynik',
  left_out:
    'Tej usługi nie ruszono: przebieg miał zmienić tylko bazę (--only-database). Dane tej osoby nadal tam są. Dokończ to z kodem --finish-earlier-erasure i numerem tej osoby w usłudze albo usuń je tam ręcznie',
  other_system:
    'Ta osoba ma numer w innym systemie, a żaden łącznik z konfiguracji go nie używa, więc nikt tam nie szukał ani nie usuwał. Usuń tam jej dane ręcznie i zapisz wynik. Jeśli numeru nie ma już w bazie, weź go z kopii danych zrobionej wcześniej albo z wniosku',
  text_stays:
    'Powiązanie usunięto, ale tekst wpisów został i może mówić o tej osobie. Sprawdź go i zapisz to raz dla tabeli w retentionApprovals',
  value_found:
    'W tej tabeli jest adres, telefon albo numer tej osoby. Sprawdź wiersze i uruchom ponownie z odpowiedzią (--place) albo zapisz wynik dla tej sprawy',
  linked_text:
    'Te wiersze wskazują tę osobę, a ich tekstu nikt nie wyczyścił. Przeczytaj go i zapisz wynik',
  shared_rows:
    'Te wiersze dotyczą też innej osoby, więc zostały. Sprawdź je i zapisz wynik albo ustaw sharedRows',
  still_needed:
    'Te wiersze zostały, bo potrzebują ich inne. Wyczyść w nich dane: to samo polecenie z --mode anonymize',
  record_needs:
    'Ten wiersz potrzebują zachowane dokumenty. Zatwierdź to w retentionApprovals, a jeśli dokument nie wymaga tych danych, wyczyść je: to samo polecenie z --mode anonymize. Uwaga: zachowany dokument przestanie wtedy mówić, czyj jest',
  large_object:
    'Zostały duże obiekty (pliki w bazie). Usuń je (lo_unlink, vacuumlo) i zapisz wynik',
  link_cleared:
    'Baza tylko wyczyściła powiązanie w tabeli spoza planu, reszta wiersza została: sprawdź, czy są w niej dane osoby',
  linked_outside:
    'Tabela spoza planu jest powiązana z osobą i została bez zmian: sprawdź, czy są w niej jej dane',
  trigger:
    'Sprawdź, co robi wyzwalacz albo reguła: może kopiować dane poza bazę lub wysyłać powiadomienia. Potem zatwierdź, dlaczego to dopuszczalne',
  trigger_notifies:
    'Wyzwalacz powiadamia inny program (NOTIFY). Co on zrobi po zakończeniu, tego stąd nie widać i nie da się cofnąć: sprawdź, kto nasłuchuje. Potem zatwierdź, dlaczego to dopuszczalne',
  replication_slot:
    'Logiczny slot replikacji oddaje jeszcze usunięte wiersze z ich starymi wartościami temu, kto go czyta. Ustal, kto to jest, usuń dane tej osoby u niego albo usuń nieużywany slot, i zapisz wynik',
  replication_slots_hidden:
    'Ta rola nie widzi slotów replikacji, więc nie wiadomo, czy ktoś jeszcze odbierze usunięte wiersze. Sprawdź to ręcznie jako administrator bazy (pg_replication_slots) i zapisz wynik dla tej jednej sprawy. Stałe zatwierdzenie tego nie rozstrzyga',
  publication_keeps:
    'Publikacja tej tabeli nie przekazuje usunięcia albo zmiany, więc odbiorcy replikacji nadal mają wiersze tej osoby. Usuń je tam i zapisz wynik',
  derived_column:
    'wyzwalacz wyliczył tę kolumnę na nowo, co zatwierdzono w konfiguracji; po przebiegu nie ma w niej danych tej osoby',
  trigger_table:
    'Wyzwalacz zapisał coś w tej tabeli podczas usuwania: sprawdź, czy nie jest to kopia danych osoby',
  materialized_view:
    'Widok zmaterializowany przechowuje kopię danych do czasu odświeżenia: odśwież go i potwierdź',
  row_security: `Zabezpieczenia na poziomie wierszy mogą ukrywać część danych przed tą rolą. Przed usunięciem uruchom próbę rolą, która widzi wszystko. ${BY_HAND}`,
  no_rights: `Rola nie ma praw do tej tabeli albo części jej kolumn, więc nikt tu nie szukał. Przed usunięciem uruchom próbę rolą, która je widzi. ${BY_HAND}`,
  not_reached: `Zabrakło czasu, więc tej tabeli nikt nie przeszukał. Przed usunięciem daj więcej czasu w konfiguracji konektora, np. 5 minut: ${MORE_TIME}. ${BY_HAND}`,
  time_over: `Zabrakło czasu na część szukania, a plan wyszedł inny niż pokazany, więc przebieg zatrzymano, zanim cokolwiek zmienił. Daj więcej czasu w konfiguracji konektora, np. 5 minut: ${MORE_TIME}, i zacznij od nowego planu`,
  search_failed: `Program nie przeszukał tego miejsca, choć powinien. To błąd programu: zgłoś go. ${BY_HAND}`,
  too_many_values: `W wierszach tej osoby jest za dużo różnych adresów i telefonów, więc części z nich nie szukano w innych tabelach. ${BY_HAND}`,
  cannot_look: `Program nie umie tu szukać (pliki, także duże obiekty, indeks wyszukiwania albo tabela, której dane leżą poza tą bazą). Jeśli nigdy nie ma tu danych osób, powiedz to raz o tej tabeli: unrelatedTables albo notSearched, z datą i rolą; gotowy wiersz pokazuje próba. Zatwierdzenie „zostaje, bo …” tego nie mówi. Jeśli dane mogą tu być: ${BY_HAND}`,
  shared_value: `Tę wartość tej osoby ma też inna osoba, więc sama nie mówi, czyj jest wiersz. Miejsca, w których stoi, plan wymienia jako „może cudze”; wierszy tamtej osoby nie wymienia. Sprawdź je ręcznie. ${BY_HAND}`,
  cleared_before:
    'Wpis tej osoby jest już wyczyszczony: nie ma w nim adresu, telefonu ani nazwiska, więc ten przebieg nie mógł jej nigdzie znaleźć. „Nie ma tu tej osoby” niczego tu nie znaczy. O innych miejscach mówi raport z przebiegu, który czyścił: zamknij najpierw jego sprawy, potem zapisz to tutaj (request-status raport.json --decisions decyzje.yaml --confirm "postgres:*")',
  maybe_hers: `Stoi tu adres, telefon, imię i nazwisko albo numer, który może należeć do tej osoby albo do kogoś innego. Przejrzyj te wiersze, dane tej osoby popraw albo usuń w swojej aplikacji i zapisz wynik. ${BY_HAND}`,
  plan_table: `To tabela z planu, a części jej wierszy albo kolumn nikt nie sprawdził. ${BY_HAND}`,
  older_format:
    'Raport ma starszy format (wersja 0.9.0 lub wcześniejsza). Nie da się sprawdzić, czy niczego w nim nie brakuje, więc na jego podstawie wniosku nie można zamknąć. Sprawdź bazę i dostawców od nowa i zapisz wynik',
  report_inconsistent:
    'Raport jest niespójny albo nie da się go sprawdzić, więc nie można mu ufać: wróć do oryginału albo sprawdź systemy od nowa',
};

/** A person looked where the program could not. The word "potwierdzono" alone would hide that. */
export const confirmedPl = (r: Pick<ConnectorCoverage, 'cause'>): string =>
  UNSEARCHED.has(r.cause) ? 'sprawdzone ręcznie, nie przez program' : 'potwierdzono';

/** The state in words. Where only the link is gone, it says what stays. */
export const describeStatePl = (r: Pick<ResourceCoverage, 'state' | 'reason' | 'cause'>): string =>
  r.cause === 'still_there'
    ? 'nadal jest u dostawcy'
    : r.reason !== 'link_removed'
      ? COVERAGE_STATE_PL[r.state]
      : r.cause === 'text_stays'
        ? 'powiązanie usunięte, treść została'
        : 'powiązanie usunięte, wiersz został';

/** The trial version refuses `--apply`, so it must not be told as the next step. */
export const PILOT_ENDS_PL =
  'Obejrzyj plan. Wersja pilotażowa kończy się na nim, a wykona go dopiero pełna wersja';

/** As a report holds them. A damaged one may hold anything here: it is judged elsewhere, not read. */
type Systems = readonly unknown[] | undefined;
interface System {
  connector: string;
  database?: { server?: unknown } | null;
  server?: unknown;
}
const isSystem = (s: unknown): s is System =>
  typeof s === 'object' &&
  s !== null &&
  typeof (s as { connector?: unknown }).connector === 'string';
/**
 * The database as a person knows it: MySQL or MariaDB where the report says so. In the config, in a decision
 * and in every file it stays the id of the connector, `postgres` on every server.
 */
export const systemNamePl = (connector: string, systems: Systems): string => {
  const found = (Array.isArray(systems) ? systems : [])
    .filter(isSystem)
    .find((s) => s.connector === connector);
  const server = found?.server ?? found?.database?.server;
  return server === 'mysql'
    ? 'MySQL'
    : server === 'mariadb'
      ? 'MariaDB'
      : server === 'sqlite'
        ? 'SQLite'
        : connector;
};

/**
 * The same causes when the row of the person goes with the plan (`goes`) or is gone (`gone`): "the same
 * command" finds nobody afterwards.
 */
const WITHOUT_HER: Readonly<
  Partial<Record<CoverageCause, Readonly<Record<'goes' | 'gone', string>>>>
> = {
  other_system: {
    goes: 'Ta osoba ma numer w innym systemie, a żaden łącznik z konfiguracji go nie używa. Zapisz ten numer przed wykonaniem planu, np. robiąc kopię danych (stonekeep export): po nim w bazie już go nie będzie. Potem usuń tam jej dane ręcznie i zapisz wynik',
    gone: 'Ta osoba miała numer w innym systemie, a żaden łącznik z konfiguracji go nie używa, więc nikt tam nie szukał ani nie usuwał. W bazie tego numeru już nie ma: weź go z kopii danych zrobionej przed usunięciem albo z wniosku, usuń tam jej dane ręcznie i zapisz wynik',
  },
  value_found: {
    goes: 'W tej tabeli jest adres, telefon albo numer tej osoby. Sprawdź wiersze i odpowiedz (--place) przed wykonaniem planu: po nim wpisu tej osoby nie będzie i żadne polecenie już jej nie znajdzie. Albo zapisz potem wynik dla tej sprawy',
    gone: 'W tej tabeli jest adres, telefon albo numer tej osoby, a jej wpisu już nie ma, więc żadne polecenie jej nie znajdzie. Sprawdź wiersze ręcznie i zapisz wynik dla tej sprawy',
  },
  still_needed: {
    goes: 'Te wiersze zostaną, bo potrzebują ich inne, a wpis tej osoby zniknie i żadne polecenie już jej nie znajdzie. Jeśli są w nich jej dane, wyczyść je przed wykonaniem planu (to samo polecenie z --mode anonymize) albo po nim sprawdź je ręcznie i zapisz wynik',
    gone: 'Te wiersze zostały, bo potrzebują ich inne. Wpisu tej osoby już nie ma, więc żadne polecenie jej nie znajdzie: sprawdź te wiersze ręcznie i zapisz wynik',
  },
  record_needs: {
    goes: 'Ten wiersz potrzebują zachowane dokumenty. Zatwierdź to w retentionApprovals. Wpis tej osoby zniknie i żadne polecenie już jej nie znajdzie: jeśli dokument nie wymaga tych danych, wyczyść je przed wykonaniem planu (to samo polecenie z --mode anonymize)',
    gone: 'Ten wiersz potrzebują zachowane dokumenty. Zatwierdź to w retentionApprovals. Wpisu tej osoby już nie ma, więc żadne polecenie jej nie znajdzie: jeśli dokument nie wymaga tych danych, wyczyść je ręcznie',
  },
};

/** How the texts above name the command a person runs next. */
const SAME_COMMAND = 'to samo polecenie z --mode anonymize';

/**
 * For showing only: actions that say the same about several places of one system become one line
 * that names the places. A person who reads five times the same sentence stops reading. The
 * assessment keeps one action for each place, because each is approved or confirmed on its own.
 */
export function groupNextActions(actions: readonly NextAction[]): NextAction[] {
  const out: NextAction[] = [];
  const at = new Map<string, number>();
  for (const a of actions) {
    // Only what reads the same for every place: a place nobody can search, records nobody could
    // tell apart, a missing identifier. A line that advises a command stays one for each table.
    const same =
      a.cause === 'out_of_reach' ||
      a.cause === 'several_records' ||
      a.cause === 'owner_not_confirmed' ||
      (a.cause === undefined &&
        (a.code === 'provide_identifier' || a.code === 'check_with_provider'));
    const key =
      !same || a.connector === undefined || a.resource === undefined || a.count !== undefined
        ? undefined
        : JSON.stringify([a.code, a.connector, a.cause ?? null, a.person ?? null]);
    const i = key === undefined ? undefined : at.get(key);
    const first = i === undefined ? undefined : out[i];
    if (i !== undefined && first?.resource !== undefined && a.resource !== undefined)
      out[i] = { ...first, resource: `${first.resource}, ${a.resource}` };
    else {
      if (key !== undefined) at.set(key, out.length);
      out.push(a);
    }
  }
  return out;
}

export function describeNextActionPl(
  a: NextAction,
  pilot: boolean = PILOT,
  /** Answers that are kept nowhere, as arguments: a command that is advised has to repeat them. */
  places = '',
  /** The database as a person knows it: MySQL or MariaDB where the report says so. */
  systems?: Systems,
): string {
  if (pilot && a.code === 'apply_plan') return PILOT_ENDS_PL;
  const where = [
    a.connector === undefined ? undefined : systemNamePl(a.connector, systems),
    a.resource,
  ]
    .filter((x) => x !== undefined)
    .join(': ');
  const none = a.code === 'approve_retention' && a.count === 0;
  const without =
    a.cause !== undefined && a.person !== undefined ? WITHOUT_HER[a.cause] : undefined;
  const text =
    (without !== undefined && a.person !== undefined
      ? without[a.person]
      : a.cause !== undefined
        ? CAUSE_PL[a.cause]
        : none
          ? NONE_KEPT_PL
          : ACTION_PL[a.code]
    ).replace(SAME_COMMAND, `${SAME_COMMAND}${places}`) +
    (a.count !== undefined && !none ? `, wierszy: ${a.count}` : '');
  return where === '' ? text : `${text} (${where})`;
}
