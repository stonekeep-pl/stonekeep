import { CommitUnknownError, StonekeepError } from '../errors.js';
import type { DeleteMode, DeleteResult } from '../engine/types.js';
import { IdentityError, type IdentityVault, type ProtectedIdentity } from './identity.js';
import {
  CODES,
  DEFAULT_LEASE_MS,
  isFinal,
  type OperationState,
  type RecoveryJournal,
  type StartInput,
  type StoredIdentity,
} from './journal.js';
import {
  RecoveryError,
  orderSteps,
  own,
  planHash,
  validatePlan,
  type RecoveryReason,
} from './plan.js';
import {
  EffectError,
  effectCode,
  type IdentityRef,
  type Lease,
  type OperationPlan,
  type PlanStep,
  type ProbeResult,
  type StepExecutor,
  type StepRecord,
  type StepState,
} from './types.js';

/*
 * Running and resuming an operation. Not exactly-once, and no code here can make it so: the effect
 * happens in another system, and the process can die between that and the journal entry. What is
 * guaranteed is that such a step is reported as `unknown` and then follows its repeat policy.
 *
 * An outcome that a run lost itself stays `unknown` until the next run or `reconcile`. Asking the
 * provider at once could meet a request that is still being carried out.
 */

/** The executor saw a result that only a person can judge, e.g. rows that a trigger kept. */
export class ReviewError extends EffectError {
  constructor(code: string) {
    super('unknown', code);
    this.name = 'ReviewError';
  }
}

export type Executors = Readonly<Record<string, StepExecutor>>;

export interface IdentityAccess {
  vault: Pick<IdentityVault, 'get' | 'delete' | 'marks'>;
  /** One reference per step id. Not needed when an operation is continued. */
  refs?: Readonly<Record<string, IdentityRef>>;
  /**
   * Identity fields each step needs. Its executor gets only these. Without an entry it gets every
   * field of the identity stored for the step.
   */
  fields?: Readonly<Record<string, readonly string[]>>;
}

interface WorkerOptions {
  journal: RecoveryJournal;
  executors: Executors;
  identities: IdentityAccess;
  /** Random by default. Must not name a person or a computer. */
  holder?: string;
  /** Renewed while a step runs. After a crash the operation is blocked for at most this long. */
  leaseMs?: number;
  /** Replaces the journal's clock. */
  now?: () => Date;
}

export interface RunOptions extends WorkerOptions, Omit<StartInput, 'refs'> {
  /**
   * Identity fields that belong to one person only, in any step: the subject key, e-mail, ids given
   * by providers. They are compared with other unfinished operations. A field that people share,
   * such as a region, must not be here. Each identity needs at least one of them.
   */
  personFields: readonly string[];
}

export interface ReconcileOptions extends WorkerOptions {
  operationId: string;
  /**
   * Built from the configuration the executors use now, never copied from the journal: the two are
   * compared, so that a changed configuration does not answer for the approved one.
   */
  plan: OperationPlan;
  /** Only this step. Default: every step that a probe can settle. */
  step?: string;
}

export interface RunResult {
  operationId: string;
  planHash: string;
  /**
   * complete: every step succeeded. needs_review: a person has to decide about a step. incomplete:
   * run again. cancelled: a person gave up steps that were never attempted; other steps may have
   * succeeded. `complete` describes the steps of the plan only, not whether the person's request
   * has been answered.
   */
  status: 'complete' | 'needs_review' | 'incomplete' | 'cancelled';
  steps: StepRecord[];
  /** Why the run stopped before it tried every step. */
  stopped?: string;
  supersedes?: string;
  /** Stored identities that could not be deleted after completion. Their deadline still applies. */
  identitiesLeft?: number;
}

function result(op: OperationState, stopped?: string): RunResult {
  const policy = new Map(op.plan.steps.map((s) => [s.id, s.repeat]));
  const review = op.steps.some(
    (s) =>
      s.state === 'needs_review' ||
      (s.state === 'unknown' &&
        policy.get(s.step) === 'person_decides' &&
        s.code !== CODES.personAllowsRepeat),
  );
  return {
    operationId: op.operationId,
    planHash: op.planHash,
    status: op.steps.every((s) => s.state === 'succeeded')
      ? 'complete'
      : op.steps.every((s) => isFinal(s.state))
        ? 'cancelled'
        : review
          ? 'needs_review'
          : 'incomplete',
    steps: op.steps,
    ...(stopped !== undefined ? { stopped } : {}),
    ...(op.supersedes !== undefined ? { supersedes: op.supersedes } : {}),
  };
}

function outcomeOf(error: unknown): { state: StepState; code: string } {
  // `effectCode` once more: the field can be overwritten, and the text of a provider gets into it.
  if (error instanceof ReviewError) return { state: 'needs_review', code: effectCode(error.code) };
  if (error instanceof EffectError)
    return {
      state: error.effect === 'none' ? 'failed_no_effect' : 'unknown',
      code: effectCode(error.code),
    };
  // Anything else proves nothing about the effect. Its message may quote data, so it is dropped.
  return { state: 'unknown', code: CODES.noOutcome };
}

/** The setup is wrong: no step is to blame, so none is marked; the run stops. */
class SetupProblem extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

type Identity = Readonly<Record<string, string>>;

/** One worker with its lease. Every write goes through the journal, which checks the fence. */
class Worker {
  readonly journal: RecoveryJournal;
  private readonly options: WorkerOptions;
  private readonly ttlMs: number;
  private lease: Lease;

  constructor(journal: RecoveryJournal, options: WorkerOptions, operationId: string) {
    this.journal = journal;
    this.options = options;
    this.ttlMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.lease = journal.acquireLease(operationId, {
      ttlMs: this.ttlMs,
      ...(options.holder !== undefined ? { holder: options.holder } : {}),
    });
  }

  get operationId(): string {
    return this.lease.operationId;
  }

  operation(): OperationState {
    return this.journal.operation(this.operationId);
  }

  record(step: string, state: StepState, basis: 'run' | 'probe', code?: string): void {
    this.journal.recordStep(this.lease, {
      step,
      state,
      basis,
      ...(code !== undefined ? { code } : {}),
    });
  }

  release(): void {
    try {
      this.journal.releaseLease(this.lease);
    } catch (error) {
      // Lost or unwritable: it ends by itself, and the first error must not be replaced.
      if (!(error instanceof RecoveryError)) throw error;
    }
  }

  /** Keep the lease while waiting for another system. */
  async whileHeld<T>(fn: () => Promise<T>): Promise<T> {
    const timer = setInterval(
      () => {
        try {
          this.lease = this.journal.renewLease(this.lease, this.ttlMs);
        } catch {
          // The next write finds out whether the lease is still ours.
        }
      },
      Math.max(1, Math.floor(this.ttlMs / 3)),
    );
    timer.unref();
    try {
      return await fn();
    } finally {
      clearInterval(timer);
    }
  }

  /** What the vault holds for a step, or the code that explains why a person is needed. */
  private async stored(step: string): Promise<{ stored: ProtectedIdentity } | { code: string }> {
    const entry = own(this.operation().identities, step);
    if (!entry) return { code: 'identity_missing' };
    if (!(this.journal.now().getTime() < Date.parse(entry.ref.expiresAt)))
      return { code: 'identity_expired' };
    try {
      const { vault } = this.options.identities;
      const { operationId } = entry;
      const { client, project } = this.journal;
      return {
        stored: await this.whileHeld(() => vault.get(entry.ref, { operationId, client, project })),
      };
    } catch (error) {
      const reason = error instanceof IdentityError ? error.reason : undefined;
      switch (reason) {
        case 'not_found':
          return { code: 'identity_missing' };
        case 'expired':
        case 'wrong_context':
        case 'unreadable':
        case 'unsupported_version':
          return { code: `identity_${reason}` };
        default:
          // A missing secret, a wrong clock or a broken disk: fix it and run again.
          throw new SetupProblem(`identity_${reason ?? 'vault_failed'}`);
      }
    }
  }

  /** The fields that the executor of a step may see. */
  async identity(step: string): Promise<{ identity: Identity } | { code: string }> {
    const found = await this.stored(step);
    if ('code' in found) return found;
    const { stored } = found;
    const wanted = own(this.options.identities.fields ?? {}, step) ?? stored.fields;
    if (wanted.some((f) => !stored.fields.includes(f))) return { code: 'identity_incomplete' };
    return { identity: stored.reveal([...wanted]) };
  }

  /** Refuse to go on while another operation for the same person has an open outcome. */
  async claimPerson(fields: readonly string[]): Promise<void> {
    const { vault } = this.options.identities;
    const marks: string[] = [];
    for (const s of this.operation().steps) {
      if (isFinal(s.state)) continue;
      const found = await this.stored(s.step);
      if ('code' in found) continue;
      const personal = await vault.marks(found.stored, fields, this.journal);
      if (personal.length === 0) throw new SetupProblem('person_field_missing');
      for (const one of personal) marks.push(one);
    }
    this.journal.claimPerson(this.lease, marks);
  }

  /** Stop before a question or an effect in an account other than the approved one. */
  private async assertAccount(step: string): Promise<void> {
    const expected = this.operation().plan.steps.find((s) => s.id === step)?.account;
    const executor = own(this.options.executors, step);
    let reported: unknown;
    try {
      // `account` can be missing in an executor written in JavaScript; that also throws.
      reported = await this.whileHeld(async () => executor?.account());
    } catch {
      reported = undefined;
    }
    if (typeof reported !== 'string' || reported === '')
      throw new SetupProblem('account_not_confirmed');
    if (reported !== expected) throw new SetupProblem('account_mismatch');
  }

  async probe(step: string, identity: Identity): Promise<{ answer: ProbeResult; code: string }> {
    const executor = own(this.options.executors, step);
    if (!executor?.probe) return { answer: 'unknown', code: 'probe_unavailable' };
    await this.assertAccount(step);
    try {
      const answer: unknown = await this.whileHeld(async () => executor.probe?.(identity));
      if (answer === 'absent' || answer === 'present') return { answer, code: `probe_${answer}` };
      return { answer: 'unknown', code: 'probe_unknown' };
    } catch {
      return { answer: 'unknown', code: 'probe_failed' };
    }
  }

  async execute(step: string, identity: Identity): Promise<void> {
    const executor = own(this.options.executors, step);
    if (!executor) throw missingExecutor(step);
    await this.assertAccount(step);
    // On disk before the request leaves. If this throws, nothing is executed.
    this.record(step, 'running', 'run');
    const outcome = await this.whileHeld(() => executor.execute(identity)).then(
      () => ({ state: 'succeeded' as const, code: undefined }),
      outcomeOf,
    );
    // If this throws, the step stays `running` and the next worker finds it as `unknown`.
    this.record(step, outcome.state, 'run', outcome.code);
  }
}

const missingExecutor = (step: string): StonekeepError =>
  new StonekeepError('CONFIG', `No executor for step "${step}"`);

const journalFor = (options: WorkerOptions): RecoveryJournal =>
  options.now ? options.journal.withClock(options.now) : options.journal;

/**
 * Start an approved operation, or continue it after a crash. Steps run one after another in the
 * order of `after`; a step whose predecessor has not succeeded is left alone, other steps go on.
 *
 * Throws `RecoveryError` when nothing may be run (approval, scope, lease, another open operation
 * for the same person) and when the lease was lost on the way. Failures of steps are in the result, not thrown.
 */
export async function runOperation(options: RunOptions): Promise<RunResult> {
  const journal = journalFor(options);
  const { operationId } = startOperation(journal, options);
  const before = journal.operation(operationId);
  if (before.steps.every((s) => isFinal(s.state))) return finish(journal, before, options);

  const worker = new Worker(journal, options, operationId);
  let stopped: string | undefined;
  try {
    await worker.claimPerson(options.personFields);
    for (const step of orderSteps(before.plan.steps)) await runStep(worker, step);
  } catch (error) {
    stopped = stopCode(error);
    if (stopped === undefined) throw error;
  } finally {
    worker.release();
  }
  return finish(journal, journal.operation(operationId), options, stopped);
}

function startOperation(journal: RecoveryJournal, options: RunOptions): { operationId: string } {
  // Found before anything is written, not after half of the plan has been carried out.
  for (const s of orderSteps(options.plan.steps))
    if (!own(options.executors, s.id)) throw missingExecutor(s.id);
  return journal.start({
    plan: options.plan,
    approval: options.approval,
    ...(options.identities.refs ? { refs: options.identities.refs } : {}),
    ...(options.supersedes !== undefined ? { supersedes: options.supersedes } : {}),
  });
}

const STOPPING: ReadonlySet<RecoveryReason> = new Set(['approval_expired', 'approval_void']);

/** Problems that end the run in order, with the steps done so far in the result. */
function stopCode(error: unknown): string | undefined {
  if (error instanceof SetupProblem) return error.code;
  if (error instanceof RecoveryError && STOPPING.has(error.reason)) return error.reason;
  return undefined;
}

async function runStep(worker: Worker, step: PlanStep): Promise<void> {
  const op = worker.operation();
  const state = (id: string): StepRecord | undefined => op.steps.find((s) => s.step === id);
  const current = state(step.id);
  if (!current || isFinal(current.state) || current.state === 'needs_review') return;
  if (step.after.some((a) => state(a)?.state !== 'succeeded')) return;

  const unclear = current.state === 'unknown' && current.code !== CODES.personAllowsRepeat;
  if (unclear && step.repeat === 'person_decides') {
    worker.record(step.id, 'needs_review', 'run', 'person_decides');
    return;
  }
  const found = await worker.identity(step.id);
  if ('code' in found) {
    worker.record(step.id, 'needs_review', 'run', found.code);
    return;
  }
  if (unclear && step.repeat === 'reconcile_first') {
    if (!worker.journal.mayProbe(worker.operationId, step.id)) {
      worker.record(step.id, 'needs_review', 'run', 'person_decides');
      return;
    }
    const { answer, code } = await worker.probe(step.id, found.identity);
    worker.record(step.id, stateAfterProbe(answer, 'needs_review'), 'probe', code);
    if (answer !== 'present') return;
  } else if (current.state !== 'unknown' && step.kind === 'database') {
    // Asked before the first attempt, because afterwards a mistyped key and a deleted row look the
    // same. Providers are not asked: a person may have no account there.
    const { answer } = await worker.probe(step.id, found.identity);
    if (answer === 'absent') {
      worker.record(step.id, 'needs_review', 'run', 'subject_not_found');
      return;
    }
  }
  await worker.execute(step.id, found.identity);
}

const stateAfterProbe = (answer: ProbeResult, otherwise: StepState): StepState =>
  answer === 'absent' ? 'succeeded' : answer === 'present' ? 'failed_no_effect' : otherwise;

/**
 * Ask the providers about steps with an unknown outcome and record the answers. Repeats nothing,
 * so an expired approval is enough, but it must cover the current identities. Also settles steps
 * that wait for a person, unless the executor itself asked for one.
 *
 * Throws `plan_changed` when the current plan is not the approved one. `stopped` in the result
 * tells that an executor leads to another account; its steps stay as they were.
 */
export async function reconcile(options: ReconcileOptions): Promise<RunResult> {
  const journal = journalFor(options);
  const plan = validatePlan(options.plan);
  if (planHash(plan) !== journal.operation(options.operationId).planHash)
    throw new RecoveryError(
      'plan_changed',
      'The current configuration gives another plan than the approved one; its answers do not count',
    );
  journal.assertIdentitiesApproved(options.operationId);
  if (options.step !== undefined && !plan.steps.some((s) => s.id === options.step))
    throw new RecoveryError('invalid_input', 'The plan has no step with this id');
  const worker = new Worker(journal, options, options.operationId);
  let stopped: string | undefined;
  try {
    for (const step of orderSteps(plan.steps)) {
      if (options.step !== undefined && options.step !== step.id) continue;
      if (!journal.mayProbe(options.operationId, step.id)) continue;
      await reconcileStep(worker, step);
    }
  } catch (error) {
    stopped = stopCode(error);
    if (stopped === undefined) throw error;
  } finally {
    worker.release();
  }
  return finish(journal, journal.operation(options.operationId), options, stopped);
}

async function reconcileStep(worker: Worker, step: PlanStep): Promise<void> {
  const current = worker.operation().steps.find((s) => s.step === step.id);
  const found = await worker.identity(step.id);
  if ('code' in found) {
    if (current?.state === 'unknown') worker.record(step.id, 'needs_review', 'run', found.code);
    return;
  }
  const { answer, code } = await worker.probe(step.id, found.identity);
  // Where a repeat is harmless, no answer is no reason to involve a person.
  const otherwise =
    step.repeat === 'repeat_is_safe' && current?.state === 'unknown' ? 'unknown' : 'needs_review';
  // "Still there" would lead to a repeat by the next run, and here only a person may decide that.
  const state =
    answer === 'present' && step.repeat === 'person_decides'
      ? 'needs_review'
      : stateAfterProbe(answer, otherwise);
  worker.record(step.id, state, 'probe', code);
}

/** Once everything is done, the stored identifiers have no purpose left. */
async function finish(
  journal: RecoveryJournal,
  op: OperationState,
  options: WorkerOptions,
  stopped?: string,
): Promise<RunResult> {
  const out = result(op, stopped);
  if (!op.steps.every((s) => isFinal(s.state))) return out;
  // Includes references that were replaced on the way.
  const entries = new Map<string, StoredIdentity>();
  for (const { body } of journal.history(op.operationId)) {
    if (body.type === 'operation_created')
      for (const entry of Object.values(body.identities)) entries.set(entry.ref.id, entry);
    if (body.type === 'identity_replaced')
      entries.set(body.ref.id, { ref: body.ref, operationId: op.operationId });
  }
  const { vault } = options.identities;
  const { client, project } = journal;
  let left = 0;
  for (const { ref, operationId } of entries.values()) {
    try {
      // `delete` does not check whose entry it is, `get` does.
      await vault.get(ref, { operationId, client, project });
      await vault.delete(ref);
    } catch (error) {
      const reason = error instanceof IdentityError ? error.reason : undefined;
      if (reason !== 'not_found' && reason !== 'expired' && reason !== 'wrong_context') left += 1;
    }
  }
  return left > 0 ? { ...out, identitiesLeft: left } : out;
}

export interface PersonDecision {
  journal: RecoveryJournal;
  operationId: string;
  step: string;
  /**
   * succeeded: the person checked that the data is gone. failed_no_effect: checked that nothing
   * happened. repeat: not known, but the person accepts that the call is made once more.
   * These two only allow the step; `runOperation` carries it out, with a valid approval.
   * cancelled: the step is given up for good. Only possible when it was never attempted.
   */
  outcome: 'succeeded' | 'failed_no_effect' | 'repeat' | 'cancelled';
  /** Role, e.g. `IOD`. Never a person's name. */
  by: string;
  /** Reference to where the evidence is kept, e.g. a ticket. Never the evidence itself. */
  evidence: string;
  now?: () => Date;
}

/**
 * Record a person's decision. Adds an entry; what was recorded before stays in the history.
 * If this was the last open step, run `reconcile` once to delete the stored identities.
 */
export function settleByPerson(decision: PersonDecision): RunResult {
  const journal = decision.now ? decision.journal.withClock(decision.now) : decision.journal;
  const { operationId, step, by, evidence } = decision;
  const repeat = decision.outcome === 'repeat';
  const lease = journal.acquireLease(operationId);
  try {
    journal.recordStep(lease, {
      step,
      state: decision.outcome === 'repeat' ? 'unknown' : decision.outcome,
      basis: 'person',
      by,
      evidence,
      ...(repeat ? { code: CODES.personAllowsRepeat } : {}),
    });
  } finally {
    journal.releaseLease(lease);
  }
  return result(journal.operation(operationId));
}

export interface IdentityReplacement {
  journal: RecoveryJournal;
  operationId: string;
  step: string;
  /** Stored in the vault under the id of this operation. */
  ref: IdentityRef;
  by: string;
  evidence: string;
  now?: () => Date;
}

/**
 * Give a step a newly stored identity. The operation must then be approved again. Refused while the
 * outcome of an attempt with the old identity is not known: settle that first (`settleByPerson`).
 */
export function replaceIdentity(input: IdentityReplacement): RunResult {
  const journal = input.now ? input.journal.withClock(input.now) : input.journal;
  const { operationId, step, ref, by, evidence } = input;
  const lease = journal.acquireLease(operationId);
  try {
    journal.replaceIdentity(lease, { step, ref, by, evidence });
  } finally {
    journal.releaseLease(lease);
  }
  return result(journal.operation(operationId));
}

export interface ClockDecision {
  journal: RecoveryJournal;
  operationId: string;
  by: string;
  evidence: string;
  now?: () => Date;
}

/**
 * After `clock_behind`: a person confirms that the clock was ahead, is right now, and that the old
 * worker is gone. See `RecoveryJournal.releaseByPerson`.
 */
export function releaseLeaseByPerson(decision: ClockDecision): RunResult {
  const journal = decision.now ? decision.journal.withClock(decision.now) : decision.journal;
  const { operationId, by, evidence } = decision;
  journal.releaseByPerson(operationId, { by, evidence });
  return result(journal.operation(operationId));
}

/** The part of the database engine that a deletion step needs. `PostgresConnector` has it. */
export interface DatabaseEngine {
  lookupSubject(
    subject: string,
    columns: readonly string[],
  ): Promise<Record<string, string | null> | null>;
  delete(subject: string, mode: DeleteMode, options: { dryRun: boolean }): Promise<DeleteResult>;
}

/**
 * The database step. The change is one local transaction, so the engine knows the outcome except
 * when the answer to COMMIT is lost (`CommitUnknownError`) or the process dies before the journal
 * entry. Both leave the step `unknown`. Plan it as `reconcile_first` for `delete`:
 *
 * - the subject row is there: nothing was committed, the step can be repeated;
 * - it is gone: something was committed, but that does not prove that every other row went too. A
 *   trigger can keep some, and the engine finds them only through the subject row. `remainingRows`
 *   closes this gap. Without it, or when it counts any, a person decides.
 *
 * For `anonymize` the row is there in both cases and proves nothing. The engine's anonymization can
 * be repeated; plan this step as `repeat_is_safe`.
 */
export function databaseExecutor(options: {
  database: DatabaseEngine;
  mode: DeleteMode;
  /** Key column of the subject table. */
  keyColumn: string;
  /** Identity field with the subject key. */
  field?: string;
  /** Mark of the database, read from the server, e.g. a hash of its system identifier and name. */
  account: () => Promise<string>;
  /**
   * Counts what is left of the subject in all tables of this step, by the key itself and not by a
   * join with the subject row.
   */
  remainingRows?: (subject: string) => Promise<number>;
}): StepExecutor {
  const { database, mode, keyColumn, field = 'subject', account, remainingRows } = options;
  const subjectOf = (identity: Identity): string => {
    const subject = own(identity, field);
    if (subject === undefined || subject === '')
      throw new EffectError('none', 'subject_key_missing');
    return subject;
  };
  return {
    account,
    async execute(identity) {
      const subject = subjectOf(identity);
      const r = await settled(() => database.delete(subject, mode, { dryRun: false }));
      // 0 rows prove nothing: the key may be wrong, or an earlier run was already done.
      if (r.subjectFound !== true) throw new ReviewError('subject_not_found');
      if (r.steps.some((s) => (s.remaining ?? 0) > 0)) throw new ReviewError('rows_remain');
      if (r.unverified) throw new EffectError('unknown', 'commit_unknown');
    },
    async probe(identity) {
      const subject = subjectOf(identity);
      const row = await database.lookupSubject(subject, [keyColumn]);
      if (row !== null) return mode === 'delete' ? 'present' : 'unknown';
      return remainingRows && (await remainingRows(subject)) === 0 ? 'absent' : 'unknown';
    },
  };
}

/** Every error of the engine means a rollback, except the one that says it does not know. */
async function settled<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof CommitUnknownError) throw new EffectError('unknown', 'commit_unknown');
    if (error instanceof StonekeepError) throw new EffectError('none', 'database_not_changed');
    // Not from the engine, so nothing is known about it.
    throw error;
  }
}
