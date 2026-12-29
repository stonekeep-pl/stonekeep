/**
 * Resuming a deletion that stopped half way.
 *
 * The database change is one local transaction. Every SaaS call is a separate external effect that
 * cannot be rolled back, and its answer can be lost after the provider has already acted. So the
 * journal records intent before each effect and the outcome after it. A step without an outcome is
 * `unknown`: it is reconciled with the provider or handed to a person, never blindly repeated.
 *
 * This is not exactly-once delivery. It is: never claim what is not known, never repeat what may
 * have happened unless repeating is declared harmless or the provider confirms nothing happened.
 */

export const STEP_STATES = [
  /** Not started. */
  'pending',
  /** Intent recorded; the effect may or may not have happened. */
  'running',
  /** The system acknowledged the effect. */
  'succeeded',
  /** Failed, and it is certain that nothing was changed. */
  'failed_no_effect',
  /** The outcome is not known (lost answer, crash, expired lease while running). */
  'unknown',
  /** A person has to decide; the reason is in the last entry. */
  'needs_review',
  /** A person gave up a step that was never attempted. Final, and not a success. */
  'cancelled',
] as const;
export type StepState = (typeof STEP_STATES)[number];

/** What a step may do when its outcome is unknown. */
export type RepeatPolicy =
  /** The same call again cannot do more harm (the provider documents idempotency). */
  | 'repeat_is_safe'
  /** Ask the provider first; repeat only when it says the data is still there. */
  | 'reconcile_first'
  /** Never repeat automatically. */
  | 'person_decides';

export interface PlanStep {
  /** Stable within the plan, e.g. `postgres` or `stripe`. */
  id: string;
  kind: 'database' | 'external';
  /** Steps that must have succeeded first. */
  after: readonly string[];
  repeat: RepeatPolicy;
  /**
   * Non-secret mark of the account or database this step is meant for, e.g. a hash of the provider
   * account id. Compared with what the system itself reports (`StepExecutor.account`): the same
   * person is "absent" in every staging account.
   */
  account: string;
}

/** What was approved. Any change of it makes a different plan and voids the approval. */
export interface OperationPlan {
  version: 1;
  /** Client and project the plan belongs to. A journal never mixes two. */
  client: string;
  project: string;
  mode: 'delete' | 'anonymize';
  /**
   * Hash of everything outside `steps` that decides what is deleted and where:
   * - the parsed connector configuration and the policy version;
   * - which secret or URL variable each target uses (`PlanStep.account` covers what is behind it);
   * - the plan of the database step (table, action, columns), which is built from the live schema.
   * Never a hash of a key or of the person's identifier: either could be guessed.
   */
  configHash: string;
  steps: readonly PlanStep[];
}

/**
 * Longest time an approval may be valid: 72 hours. Long enough for a weekend, short enough that the
 * schema and the configuration are still what the approver saw. This is our default, not a legal
 * term; a client can only shorten it. There is no extension, only a new approval.
 */
export const MAX_APPROVAL_MS = 72 * 60 * 60 * 1000;

export interface PlanApproval {
  /**
   * The one operation this approval is for. Two people give the same plan hash, so without it an
   * approval given for one person could be spent on another.
   */
  operationId: string;
  /**
   * `IdentityRef.id` per step, as shown to the approver (`approvedRefs`). Without it, somebody
   * could put a reference to another person under an approved operation. Must be exactly the
   * references of the operation; replacing one voids the approval.
   */
  identityRefs: Readonly<Record<string, string>>;
  /** `planHash(plan)` at the time of approval. */
  planHash: string;
  /** Role, not a person's name. */
  approvedBy: string;
  /** ISO instants. */
  approvedAt: string;
  expiresAt: string;
}

/**
 * Where a step finds the person's identifier in the client's own protected store. The identifier
 * itself is never written to the journal, a log, a report or the command line.
 */
export interface IdentityRef {
  /** Random id of the stored value; says nothing about the person. */
  id: string;
  expiresAt: string;
}

export interface StepRecord {
  step: string;
  state: StepState;
  attempts: number;
  updatedAt: string;
  /** Short machine code, never text from a provider. */
  code?: string;
}

/** Permission of one worker to run one operation. A later holder has a higher `fence`. */
export interface Lease {
  operationId: string;
  holder: string;
  fence: number;
  expiresAt: string;
}

/** Answer of a provider to "is the person's data still there?". */
export type ProbeResult = 'absent' | 'present' | 'unknown';

/** One system that can carry out a step. Identifiers are passed in memory only. */
export interface StepExecutor {
  /**
   * Read-only. Mark of the account that the credentials of this executor really lead to, asked from
   * the system itself and not copied from the configuration or the plan. Checked before every call
   * of `execute` and `probe`; when it is missing, fails or differs, neither is called.
   */
  account(): Promise<string>;
  /** Throws `EffectError` when it knows whether the effect happened; any other error is unknown. */
  execute(identity: Readonly<Record<string, string>>): Promise<void>;
  /** Read-only. Missing when the provider offers no way to check. */
  probe?(identity: Readonly<Record<string, string>>): Promise<ProbeResult>;
}

/**
 * What an executor may say about a failure. A closed list, because a free text ends up in the
 * journal and in reports, and providers quote what they were sent. Anything else becomes `other`.
 */
export const EFFECT_CODES = [
  'auth_expired',
  'auth_failed',
  'commit_unknown',
  'conflict',
  'connection_refused',
  'database_not_changed',
  'invalid_request',
  'lock_timeout',
  'no_permission',
  'not_found',
  'provider_error',
  'rate_limited',
  'rolled_back',
  'rows_remain',
  'subject_key_missing',
  'subject_not_found',
  'timeout',
  'other',
] as const;
export type EffectCode = (typeof EFFECT_CODES)[number];

export const effectCode = (code: unknown): EffectCode =>
  EFFECT_CODES.find((c) => c === code) ?? 'other';

/** Thrown by an executor that is certain about what did not happen. */
export class EffectError extends Error {
  readonly effect: 'none' | 'unknown';
  readonly code: EffectCode;
  constructor(effect: 'none' | 'unknown', code: string) {
    const known = effectCode(code);
    super(`step failed (${known})`);
    this.name = 'EffectError';
    this.effect = effect;
    this.code = known;
  }
}
