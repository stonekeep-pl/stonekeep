import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../consent/canonical.js';
import { StonekeepError, type StonekeepErrorCode } from '../errors.js';
import {
  MAX_APPROVAL_MS,
  type IdentityRef,
  type OperationPlan,
  type PlanApproval,
  type PlanStep,
} from './types.js';

/** Machine-readable reason of a refusal. The message is for people; code must look at `reason`. */
export type RecoveryReason =
  | 'invalid_input'
  | 'scope_mismatch'
  | 'approval_mismatch'
  | 'approval_not_yet_valid'
  | 'approval_expired'
  | 'approval_too_long'
  /** The approval is for other identity references, or older than a correction of the clock. */
  | 'approval_void'
  /** The operation was approved with another plan; a changed plan needs a new operation. */
  | 'plan_changed'
  | 'identity_changed'
  /** An earlier attempt of a step has no known outcome; a person has to settle it first. */
  | 'unsettled_step'
  | 'operation_not_found'
  | 'operation_superseded'
  /** Another worker runs this operation now. */
  | 'lease_held'
  /** This worker no longer holds the lease; nothing it reports may be written. */
  | 'lease_lost'
  /** The clock is far behind the journal, so no lease can be judged; a person has to decide. */
  | 'clock_behind'
  /** An unfinished operation in this journal is about the same person. */
  | 'person_busy'
  | 'transition_refused'
  | 'journal_missing'
  | 'journal_corrupt'
  | 'journal_busy'
  | 'journal_io'
  | 'journal_permissions';

const CATEGORY: Partial<Record<RecoveryReason, StonekeepErrorCode>> = {
  invalid_input: 'CONFIG',
  operation_not_found: 'CONFIG',
  journal_missing: 'IO',
  journal_busy: 'IO',
  journal_io: 'IO',
};

export class RecoveryError extends StonekeepError {
  readonly reason: RecoveryReason;
  constructor(reason: RecoveryReason, message: string) {
    super(CATEGORY[reason] ?? 'SAFETY', message);
    this.name = 'RecoveryError';
    this.reason = reason;
  }
}

// Hashes and UUIDs can contain long runs of digits by chance.
const RANDOM = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}/g;

/**
 * A guard against personal data in fields meant for identifiers: no `@`, and no run of 9 or more
 * digits (phone, PESEL, card). It cannot recognise a name; the caller is responsible for passing
 * roles and references only.
 */
const notPersonal = (v: string): boolean =>
  !v.includes('@') && !/\d{9,}/.test(v.replace(RANDOM, '#'));
const token = (pattern: RegExp) => z.string().regex(pattern).refine(notPersonal);

export const scopeNameSchema = token(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
export const codeSchema = token(/^[A-Za-z0-9_.:-]{1,64}$/);
/** A role such as `IOD` or `inspektor ochrony danych`, never a person's name. */
export const roleSchema = token(/^\p{L}[\p{L}\p{N} _./-]{0,63}$/u);
/** Where the evidence is kept, e.g. `TICKET-123` or `sha256:…`. Not the evidence itself. */
export const evidenceSchema = token(/^[A-Za-z0-9][A-Za-z0-9_.:/#-]{0,199}$/);
const instantSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/)
  .refine((v) => !Number.isNaN(Date.parse(v)));
const stepIdSchema = token(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/);
export const operationIdSchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);

const stepSchema = z
  .object({
    id: stepIdSchema,
    kind: z.enum(['database', 'external']),
    after: z.array(stepIdSchema),
    repeat: z.enum(['repeat_is_safe', 'reconcile_first', 'person_decides']),
    // Account numbers can be long, so digits are allowed here.
    account: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
  })
  .strict();

// Strict: a field this version does not know would be missing from what the approver understood.
export const planSchema = z
  .object({
    version: z.literal(1),
    client: scopeNameSchema,
    project: scopeNameSchema,
    mode: z.enum(['delete', 'anonymize']),
    configHash: token(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
    steps: z.array(stepSchema).min(1),
  })
  .strict();

// 128 random bits need at least 22 characters; a shorter id may be a real identifier.
const refIdSchema = token(/^[A-Za-z0-9_-]{22,128}$/);

export const approvalSchema = z
  .object({
    operationId: operationIdSchema,
    identityRefs: z.record(refIdSchema),
    planHash: hashSchema,
    approvedBy: roleSchema,
    approvedAt: instantSchema,
    expiresAt: instantSchema,
  })
  .strict();

export const identityRefSchema = z
  .object({
    id: refIdSchema,
    expiresAt: instantSchema,
  })
  .strict();

/** Step ids are chosen by the caller; `constructor` must not find a built-in property. */
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Parse without echoing the value: a rejected field may hold exactly the data we must not show. */
export function parseInput<T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  value: unknown,
  what: string,
): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const fields = [...new Set(r.error.issues.map((i) => i.path.join('.')).filter((p) => p !== ''))];
  // Paths of a record contain its keys, which come from the caller; show only known-safe ones.
  const shown = fields.filter((f) => /^[A-Za-z0-9_.-]{1,80}$/.test(f) && notPersonal(f));
  throw new RecoveryError(
    'invalid_input',
    `Invalid ${what}${shown.length > 0 ? `: check ${shown.join(', ')}` : ''}`,
  );
}

/** Steps in an order that respects `after`. Throws for unknown, repeated or circular steps. */
export function orderSteps(steps: readonly PlanStep[]): PlanStep[] {
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length)
    throw new RecoveryError('invalid_input', 'Invalid plan: two steps have the same id');
  for (const s of steps)
    for (const a of s.after)
      if (!ids.has(a))
        throw new RecoveryError(
          'invalid_input',
          `Invalid plan: step "${s.id}" waits for a step that is not in the plan`,
        );
  const done = new Set<string>();
  const ordered: PlanStep[] = [];
  while (ordered.length < steps.length) {
    const next = steps.find((s) => !done.has(s.id) && s.after.every((a) => done.has(a)));
    if (!next) throw new RecoveryError('invalid_input', 'Invalid plan: steps wait for each other');
    done.add(next.id);
    ordered.push(next);
  }
  return ordered;
}

export function validatePlan(plan: unknown): OperationPlan {
  const parsed = parseInput(planSchema, plan, 'plan');
  orderSteps(parsed.steps);
  return parsed;
}

/**
 * What an approval is bound to. Covers the whole plan, including the order of steps, so a change
 * that looks harmless also needs a new approval.
 *
 * The plan says nothing about whose data is deleted: two people give the same hash. That is why an
 * operation is never looked up by this hash, and why an approval names its operation.
 */
export function planHash(plan: OperationPlan): string {
  return sha256Hex(canonicalJson({ format: 'stonekeep-operation-plan', plan: validatePlan(plan) }));
}

export type ApprovalProblem =
  'approval_mismatch' | 'approval_not_yet_valid' | 'approval_expired' | 'approval_too_long';

/** Why the approval does not allow this plan at this moment, or null when it does. */
export function approvalProblem(
  hash: string,
  approval: PlanApproval,
  now: Date,
  maxMs: number = MAX_APPROVAL_MS,
): ApprovalProblem | null {
  if (approval.planHash !== hash) return 'approval_mismatch';
  const from = Date.parse(approval.approvedAt);
  const to = Date.parse(approval.expiresAt);
  // Written so that an unreadable date (NaN) is refused, not accepted.
  if (!(from <= now.getTime())) return 'approval_not_yet_valid';
  if (!(now.getTime() < to)) return 'approval_expired';
  if (!(to - from <= Math.min(maxMs, MAX_APPROVAL_MS))) return 'approval_too_long';
  return null;
}

const APPROVAL_MESSAGES: Record<ApprovalProblem, string> = {
  approval_mismatch: 'The approval is for a different plan; the changed plan must be approved',
  approval_not_yet_valid: 'The approval is dated in the future; check the clock',
  approval_expired: 'The approval has expired; the plan must be approved again',
  approval_too_long: 'The approval is valid for longer than allowed; approve with a shorter time',
};

export function assertApproval(
  hash: string,
  approval: PlanApproval,
  now: Date,
  maxMs: number,
): void {
  const problem = approvalProblem(hash, approval, now, maxMs);
  if (problem) throw new RecoveryError(problem, APPROVAL_MESSAGES[problem]);
}

export function parseApproval(approval: unknown): PlanApproval {
  return parseInput(approvalSchema, approval, 'approval');
}

/** What an approval says about identities: the reference id of each step. */
export function approvedRefs(refs: Readonly<Record<string, IdentityRef>>): Record<string, string> {
  return Object.fromEntries(Object.entries(refs).map(([step, ref]) => [step, ref.id]));
}

export function parseIdentityRefs(refs: unknown, plan: OperationPlan): Record<string, IdentityRef> {
  const parsed = parseInput(z.record(identityRefSchema), refs, 'identity references');
  if (Object.keys(parsed).some((id) => !plan.steps.some((s) => s.id === id)))
    throw new RecoveryError(
      'invalid_input',
      'An identity reference names a step that is not in the plan',
    );
  return parsed;
}
