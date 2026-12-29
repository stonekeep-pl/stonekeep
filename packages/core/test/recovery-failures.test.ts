/* eslint-disable @typescript-eslint/require-await -- the fakes implement async interfaces without awaiting */
/**
 * Failure schedules for resumable deletion, written from the requirements and not from the
 * implementation. The providers are mocks: they show how the recovery logic reacts to a provider
 * that behaves like this, not how a real provider behaves.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ProtectedIdentity,
  SealedIdentityVault,
  type SealedEntryStore,
} from '../src/recovery/identity.js';
import { RecoveryJournal, newOperationId } from '../src/recovery/journal.js';
import { approvedRefs, planHash } from '../src/recovery/plan.js';
import {
  reconcile,
  replaceIdentity,
  runOperation,
  settleByPerson,
} from '../src/recovery/resume.js';
import type {
  OperationPlan,
  PlanApproval,
  RepeatPolicy,
  StepExecutor,
} from '../src/recovery/types.js';
import {
  ACCOUNT,
  CANARY,
  CANARY_IDENTITY,
  FakeClock,
  MockDatabaseStep,
  MockProvider,
  gate,
  type Failure,
  type ProbeFailure,
} from './recovery-fakes.js';

const LEASE_MS = 60_000;
const PERSON_FIELDS = ['email', 'pesel'];
const HOUR = 3_600_000;
const dirs: string[] = [];
const journals: RecoveryJournal[] = [];
afterEach(() => {
  // Windows cannot remove a file that is still open.
  for (const j of journals.splice(0))
    try {
      j.close();
    } catch {
      // already closed
    }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

class MemoryStore implements SealedEntryStore {
  readonly files = new Map<string, Uint8Array>();
  async write(name: string, data: Uint8Array): Promise<void> {
    this.files.set(name, new Uint8Array(data));
  }
  async read(name: string): Promise<Uint8Array | undefined> {
    return this.files.get(name);
  }
  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }
  async list(): Promise<string[]> {
    return [...this.files.keys()];
  }
}

interface Policies {
  postgres?: RepeatPolicy;
  stripe?: RepeatPolicy;
}

interface Env {
  dir: string;
  path: string;
  clock: FakeClock;
  store: MemoryStore;
  vault: SealedIdentityVault;
  plan: OperationPlan;
  approval: PlanApproval;
  operationId: string;
  refs: Record<string, { id: string; expiresAt: string }>;
  journal: RecoveryJournal;
  open(): RecoveryJournal;
}

const CLIENT = 'acme';
const PROJECT = 'shop';

function makePlan(policies: Policies, configHash = 'cfg-1', project = PROJECT): OperationPlan {
  return {
    version: 1,
    client: CLIENT,
    project,
    mode: 'delete',
    configHash,
    steps: [
      {
        id: 'postgres',
        kind: 'database',
        after: [],
        repeat: policies.postgres ?? 'reconcile_first',
        account: ACCOUNT,
      },
      {
        id: 'stripe',
        kind: 'external',
        after: ['postgres'],
        repeat: policies.stripe ?? 'person_decides',
        account: ACCOUNT,
      },
    ],
  };
}

function approvalFor(
  plan: OperationPlan,
  clock: FakeClock,
  operationId: string,
  refs: Env['refs'],
  hours = 24,
): PlanApproval {
  return {
    operationId,
    identityRefs: approvedRefs(refs),
    planHash: planHash(plan),
    approvedBy: 'IOD',
    approvedAt: clock.iso(),
    expiresAt: new Date(clock.now().getTime() + hours * HOUR).toISOString(),
  };
}

async function makeEnv(
  policies: Policies = {},
  options: {
    ttlMs?: number;
    clock?: FakeClock;
    vault?: SealedIdentityVault;
    store?: MemoryStore;
    memory?: boolean;
  } = {},
): Promise<Env> {
  const dir = mkdtempSync(join(tmpdir(), 'sk-recovery-'));
  dirs.push(dir);
  const path = options.memory ? ':memory:' : join(dir, 'journal.sqlite');
  const clock = options.clock ?? new FakeClock();
  const store = options.store ?? new MemoryStore();
  const vault =
    options.vault ??
    new SealedIdentityVault({
      store,
      env: { STONEKEEP_IDENTITY_SECRET: CANARY.secret },
      now: clock.now,
    });
  const plan = makePlan(policies);
  const operationId = newOperationId();
  const refs: Env['refs'] = {};
  for (const step of plan.steps) {
    refs[step.id] = await vault.put(new ProtectedIdentity(CANARY_IDENTITY), {
      ttlMs: options.ttlMs ?? 6 * HOUR,
      context: { operationId, client: CLIENT, project: PROJECT },
    });
  }
  const open = (): RecoveryJournal => {
    const j = RecoveryJournal.open(path, { client: CLIENT, project: PROJECT, now: clock.now });
    journals.push(j);
    return j;
  };
  return {
    dir,
    path,
    clock,
    store,
    vault,
    plan,
    approval: approvalFor(plan, clock, operationId, refs),
    operationId,
    refs,
    journal: open(),
    open,
  };
}

type Executors = Record<string, StepExecutor>;

function run(env: Env, executors: Executors, extra: { journal?: RecoveryJournal } = {}) {
  return runOperation({
    personFields: PERSON_FIELDS,
    journal: extra.journal ?? env.journal,
    plan: env.plan,
    approval: env.approval,
    executors,
    identities: { vault: env.vault, refs: env.refs },
    leaseMs: LEASE_MS,
    now: env.clock.now,
  });
}

function state(env: Env, step: string, journal = env.journal): string | undefined {
  return journal.operation(env.operationId).steps.find((s) => s.step === step)?.state;
}

function stepEntries(env: Env, journal = env.journal) {
  return journal
    .history(env.operationId)
    .flatMap((e) => (e.body.type === 'step' ? [{ ...e.body, seq: e.seq }] : []));
}

/** Effect calls after which the provider may have acted. A refusal or rate limit certainly did not. */
const mayHaveActed = (p: MockProvider): number =>
  p.log.filter(
    (c) => c.kind === 'execute' && !['refused', 'rate_limit', 'auth_expired'].includes(c.outcome),
  ).length;

describe('recovery under failure', () => {
  // 1
  describe('crash after the database COMMIT', () => {
    async function crashed(policy: RepeatPolicy) {
      const env = await makeEnv({ postgres: policy });
      const db = new MockDatabaseStep({
        crashAfterCommit: true,
        onCrash: () => env.journal.close(),
      });
      const stripe = new MockProvider();
      await expect(run(env, { postgres: db, stripe })).rejects.toThrow();
      expect(db.committedDeletes).toBe(1);
      expect(stripe.eraseCalls).toBe(0);
      // The old process is gone; its lease runs out.
      env.clock.advance(LEASE_MS + 1000);
      const reopened = env.open();
      return { env, db, stripe, reopened };
    }

    it('is reconciled with the database, never deleted twice, and the operation continues', async () => {
      const { env, db, stripe, reopened } = await crashed('reconcile_first');
      expect(state(env, 'postgres', reopened)).toBe('unknown');
      const result = await run(env, { postgres: db, stripe }, { journal: reopened });
      expect(db.executeCalls).toBe(1);
      expect(db.committedDeletes).toBe(1);
      expect(stripe.effectiveErases).toBe(1);
      expect(result.status).toBe('complete');
    });

    it('with person_decides the database is not touched again and the later steps wait', async () => {
      const { env, db, stripe, reopened } = await crashed('person_decides');
      const first = await run(env, { postgres: db, stripe }, { journal: reopened });
      expect(db.executeCalls).toBe(1);
      expect(stripe.eraseCalls).toBe(0);
      expect(first.status).toBe('needs_review');
      settleByPerson({
        journal: reopened,
        operationId: env.operationId,
        step: 'postgres',
        outcome: 'succeeded',
        by: 'IOD',
        evidence: 'TICKET-101',
        now: env.clock.now,
      });
      const second = await run(env, { postgres: db, stripe }, { journal: reopened });
      expect(db.executeCalls).toBe(1);
      expect(stripe.effectiveErases).toBe(1);
      expect(second.status).toBe('complete');
    });
  });

  // 2
  describe('lost provider answer', () => {
    it('is not reported as success nor as "nothing happened", and is not repeated (person_decides)', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'] });
      const db = new MockDatabaseStep();
      const first = await run(env, { postgres: db, stripe });
      expect(stripe.effectiveErases).toBe(1);
      const s = first.steps.find((x) => x.step === 'stripe');
      expect(s?.state).not.toBe('succeeded');
      expect(s?.state).not.toBe('failed_no_effect');
      expect(first.status).toBe('needs_review');
      env.clock.advance(LEASE_MS + 1);
      const again = await run(env, { postgres: db, stripe });
      expect(stripe.eraseCalls).toBe(1);
      expect(again.status).toBe('needs_review');
    });

    it('reconcile_first: probe "absent" settles it as succeeded without a second call', async () => {
      const env = await makeEnv({ stripe: 'reconcile_first' });
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'] });
      await run(env, { postgres: new MockDatabaseStep(), stripe });
      const again = await run(env, { postgres: new MockDatabaseStep(), stripe });
      expect(stripe.eraseCalls).toBe(1);
      expect(again.status).toBe('complete');
    });

    it('reconcile_first: probe "present" after a 5xx without effect allows exactly one more call', async () => {
      const env = await makeEnv({ stripe: 'reconcile_first' });
      const stripe = new MockProvider({ schedule: ['5xx_no_effect'] });
      const db = new MockDatabaseStep();
      const first = await run(env, { postgres: db, stripe });
      expect(first.steps.find((x) => x.step === 'stripe')?.state).toBe('unknown');
      const again = await run(env, { postgres: db, stripe });
      expect(stripe.log.filter((c) => c.kind === 'execute')).toHaveLength(2);
      expect(stripe.effectiveErases).toBe(1);
      expect(again.status).toBe('complete');
    });

    it('5xx with effect and reconcile_first does not erase twice', async () => {
      const env = await makeEnv({ stripe: 'reconcile_first' });
      const stripe = new MockProvider({ schedule: ['5xx_with_effect'] });
      const db = new MockDatabaseStep();
      await run(env, { postgres: db, stripe });
      const again = await run(env, { postgres: db, stripe });
      expect(stripe.eraseCalls).toBe(1);
      expect(again.status).toBe('complete');
    });

    it.each<ProbeFailure>(['unavailable', 'wrong_project'])(
      'probe %s: no guess, a person is needed and nothing is repeated',
      async (failure) => {
        const env = await makeEnv({ stripe: 'reconcile_first' });
        const stripe = new MockProvider({
          schedule: ['timeout_after_effect'],
          probeSchedule: [failure],
        });
        const db = new MockDatabaseStep();
        await run(env, { postgres: db, stripe });
        const again = await run(env, { postgres: db, stripe });
        expect(stripe.eraseCalls).toBe(1);
        expect(again.status).toBe('needs_review');
        expect(state(env, 'stripe')).toBe('needs_review');
      },
    );

    it('a provider without a probe cannot be reconciled: a person is needed', async () => {
      const env = await makeEnv({ stripe: 'reconcile_first' });
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'], withProbe: false });
      const db = new MockDatabaseStep();
      await run(env, { postgres: db, stripe });
      const again = await run(env, { postgres: db, stripe });
      expect(stripe.eraseCalls).toBe(1);
      expect(again.status).toBe('needs_review');
    });

    it('repeat_is_safe repeats a lost answer', async () => {
      const env = await makeEnv({ stripe: 'repeat_is_safe' });
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'] });
      const db = new MockDatabaseStep();
      await run(env, { postgres: db, stripe });
      const again = await run(env, { postgres: db, stripe });
      expect(stripe.log.filter((c) => c.kind === 'execute')).toHaveLength(2);
      expect(stripe.effectiveErases).toBe(1);
      expect(again.status).toBe('complete');
    });

    it('connection refused and rate limit are certain: the step may be retried even with person_decides', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const stripe = new MockProvider({ schedule: ['refused', 'rate_limit'] });
      const db = new MockDatabaseStep();
      const first = await run(env, { postgres: db, stripe });
      expect(first.steps.find((x) => x.step === 'stripe')?.state).toBe('failed_no_effect');
      await run(env, { postgres: db, stripe });
      expect(state(env, 'stripe')).toBe('failed_no_effect');
      const third = await run(env, { postgres: db, stripe });
      expect(third.status).toBe('complete');
      expect(stripe.effectiveErases).toBe(1);
    });
  });

  // 3
  describe('expired or missing identity', () => {
    it('stops for a person: no provider call, no guess', async () => {
      const env = await makeEnv({}, { ttlMs: HOUR });
      const stripe = new MockProvider();
      const db = new MockDatabaseStep();
      env.clock.advance(2 * HOUR);
      const result = await run(env, { postgres: db, stripe });
      expect(db.executeCalls).toBe(0);
      expect(stripe.log).toHaveLength(0);
      expect(result.status).toBe('needs_review');
      expect(result.steps.find((s) => s.step === 'postgres')?.state).toBe('needs_review');
      expect(result.steps.every((s) => s.state !== 'succeeded')).toBe(true);
    });

    it('a missing vault entry is the same, and a new identity lets the operation go on', async () => {
      const env = await makeEnv();
      for (const ref of Object.values(env.refs)) await env.vault.delete(ref);
      const stripe = new MockProvider();
      const db = new MockDatabaseStep();
      const blocked = await run(env, { postgres: db, stripe });
      expect(blocked.status).toBe('needs_review');
      expect(db.executeCalls).toBe(0);
      const fresh = await env.vault.put(new ProtectedIdentity(CANARY_IDENTITY), {
        ttlMs: HOUR,
        context: { operationId: env.operationId, client: CLIENT, project: PROJECT },
      });
      const fresh2 = await env.vault.put(new ProtectedIdentity(CANARY_IDENTITY), {
        ttlMs: HOUR,
        context: { operationId: env.operationId, client: CLIENT, project: PROJECT },
      });
      replaceIdentity({
        journal: env.journal,
        operationId: env.operationId,
        step: 'postgres',
        ref: fresh,
        by: 'IOD',
        evidence: 'TICKET-7',
        now: env.clock.now,
      });
      replaceIdentity({
        journal: env.journal,
        operationId: env.operationId,
        step: 'stripe',
        ref: fresh2,
        by: 'IOD',
        evidence: 'TICKET-7',
        now: env.clock.now,
      });
      // Continued by its id: the references are in the journal now. Replacing an identity voids the
      // approval: the old one is refused, a new one is needed.
      const continued = (approval: PlanApproval) =>
        runOperation({
          personFields: PERSON_FIELDS,
          journal: env.journal,
          plan: env.plan,
          approval,
          executors: { postgres: db, stripe },
          identities: { vault: env.vault },
          now: env.clock.now,
        });
      await expect(continued(env.approval)).rejects.toMatchObject({ reason: 'approval_void' });
      expect(db.executeCalls).toBe(0);
      env.clock.advance(1000);
      const done = await continued(
        approvalFor(env.plan, env.clock, env.operationId, { postgres: fresh, stripe: fresh2 }),
      );
      expect(done.status).toBe('complete');
      expect(stripe.effectiveErases).toBe(1);
    });
  });

  // 4
  describe('two workers', () => {
    it('started together: exactly one performs effects', async () => {
      const env = await makeEnv({ stripe: 'repeat_is_safe' });
      const stripe = new MockProvider();
      const db = new MockDatabaseStep();
      const second = env.open();
      const outcomes = await Promise.allSettled([
        run(env, { postgres: db, stripe }),
        run(env, { postgres: db, stripe }, { journal: second }),
      ]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      const rejected = outcomes.find((o) => o.status === 'rejected');
      expect(rejected).toMatchObject({ reason: { reason: 'lease_held' } });
      expect(db.committedDeletes).toBe(1);
      expect(db.executeCalls).toBe(1);
      expect(stripe.eraseCalls).toBe(1);
      second.close();
    });

    it('a worker whose lease expired cannot write or perform the next step', async () => {
      const env = await makeEnv({ postgres: 'person_decides', stripe: 'person_decides' });
      const g = gate();
      const account = (): Promise<string> => Promise.resolve(ACCOUNT);
      const slowDb: StepExecutor = {
        account,
        async execute() {
          await g.wait; // the effect is done, but this worker is paused past its lease
        },
      };
      const stripe = new MockProvider();
      const entered = gate();
      const a = run(env, {
        postgres: {
          account,
          execute: async (id) => {
            entered.release();
            await slowDb.execute(id);
          },
        },
        stripe,
      });
      a.catch(() => undefined);
      await entered.wait;
      env.clock.advance(LEASE_MS + 1000);
      const other = env.open();
      const seqBefore = other.history(env.operationId).length;
      // Another worker takes over: A's running step becomes unknown for it.
      const b = await run(env, { postgres: new MockDatabaseStep(), stripe }, { journal: other });
      expect(b.status).toBe('needs_review');
      const afterB = other.history(env.operationId);
      expect(afterB.length).toBeGreaterThan(seqBefore);
      g.release();
      await expect(a).rejects.toMatchObject({ reason: 'lease_lost' });
      // Nothing from A was written after B took over, and A never reached the next step.
      const afterA = other.history(env.operationId);
      expect(afterA.map((e) => e.hash)).toEqual(afterB.map((e) => e.hash));
      expect(stripe.log).toHaveLength(0);
      other.close();
    });
  });

  // 5
  describe('client or project change', () => {
    it('a journal of one client and project refuses another', async () => {
      const env = await makeEnv();
      await run(env, { postgres: new MockDatabaseStep(), stripe: new MockProvider() });
      env.journal.close();
      expect(() =>
        RecoveryJournal.open(env.path, { client: 'other', project: PROJECT, create: false }),
      ).toThrow();
      expect(() =>
        RecoveryJournal.open(env.path, { client: CLIENT, project: 'other', create: false }),
      ).toThrow();
    });

    it('a plan for another project is refused by the journal', async () => {
      const env = await makeEnv();
      const plan = makePlan({}, 'cfg-1', 'other');
      await expect(
        runOperation({
          personFields: PERSON_FIELDS,
          journal: env.journal,
          plan,
          approval: approvalFor(plan, env.clock, env.operationId, env.refs),
          executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
          identities: { vault: env.vault, refs: env.refs },
          now: env.clock.now,
        }),
      ).rejects.toMatchObject({ reason: 'scope_mismatch' });
    });

    it('an identity stored for another project is not used', async () => {
      const env = await makeEnv();
      const foreign: Env['refs'] = {};
      for (const step of env.plan.steps)
        foreign[step.id] = await env.vault.put(new ProtectedIdentity(CANARY_IDENTITY), {
          ttlMs: HOUR,
          context: { operationId: env.operationId, client: CLIENT, project: 'other' },
        });
      const stripe = new MockProvider();
      const db = new MockDatabaseStep();
      const result = await runOperation({
        personFields: PERSON_FIELDS,
        journal: env.journal,
        plan: env.plan,
        // Approved with these references, so that the vault is what refuses them.
        approval: approvalFor(env.plan, env.clock, env.operationId, foreign),
        executors: { postgres: db, stripe },
        identities: { vault: env.vault, refs: foreign },
        now: env.clock.now,
      });
      expect(result.status).toBe('needs_review');
      expect(db.executeCalls).toBe(0);
      expect(stripe.log).toHaveLength(0);
    });

    it('other references for an operation that already has some are refused', async () => {
      const env = await makeEnv();
      await run(env, {
        postgres: new MockDatabaseStep({ failBeforeCommit: true }),
        stripe: new MockProvider(),
      });
      const other: Env['refs'] = {};
      for (const step of env.plan.steps)
        other[step.id] = await env.vault.put(new ProtectedIdentity(CANARY_IDENTITY), {
          ttlMs: HOUR,
          context: { operationId: env.operationId, client: CLIENT, project: PROJECT },
        });
      await expect(
        runOperation({
          personFields: PERSON_FIELDS,
          journal: env.journal,
          plan: env.plan,
          approval: env.approval,
          executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
          identities: { vault: env.vault, refs: other },
          now: env.clock.now,
        }),
      ).rejects.toMatchObject({ reason: 'identity_changed' });
    });
  });

  // 6
  describe('a successful step is never repeated', () => {
    it('resume after a later failure does not run the finished steps again', async () => {
      const env = await makeEnv({ stripe: 'repeat_is_safe' });
      const db = new MockDatabaseStep();
      const stripe = new MockProvider({ schedule: ['refused'] });
      const first = await run(env, { postgres: db, stripe });
      expect(first.status).toBe('incomplete');
      expect(db.executeCalls).toBe(1);
      const second = await run(env, { postgres: db, stripe });
      expect(second.status).toBe('complete');
      expect(db.executeCalls).toBe(1);
      const third = await run(env, { postgres: db, stripe });
      expect(third.status).toBe('complete');
      expect(db.executeCalls).toBe(1);
      expect(stripe.log.filter((c) => c.kind === 'execute')).toHaveLength(2);
      expect(
        stepEntries(env).filter((e) => e.step === 'postgres' && e.state === 'succeeded'),
      ).toHaveLength(1);
    });
  });

  // 7
  describe('uncertainty with person_decides', () => {
    it('keeps the uncertainty and the decision in the history; nothing is repeated', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const db = new MockDatabaseStep();
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'] });
      await run(env, { postgres: db, stripe });
      await run(env, { postgres: db, stripe });
      const done = settleByPerson({
        journal: env.journal,
        operationId: env.operationId,
        step: 'stripe',
        outcome: 'succeeded',
        by: 'IOD',
        evidence: 'TICKET-202',
        now: env.clock.now,
      });
      expect(done.status).toBe('complete');
      expect(stripe.eraseCalls).toBe(1);
      const entries = stepEntries(env).filter((e) => e.step === 'stripe');
      const unknownAt = entries.findIndex((e) => e.state === 'unknown');
      const personAt = entries.findIndex((e) => e.basis === 'person' && e.state === 'succeeded');
      expect(unknownAt).toBeGreaterThanOrEqual(0);
      expect(personAt).toBeGreaterThan(unknownAt);
      expect(entries[personAt]).toMatchObject({ by: 'IOD', evidence: 'TICKET-202' });
    });

    it('a person who allows a repeat gets exactly one more call, and the history keeps both', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const db = new MockDatabaseStep();
      const stripe = new MockProvider({ schedule: ['5xx_no_effect'] });
      await run(env, { postgres: db, stripe });
      await run(env, { postgres: db, stripe });
      expect(stripe.eraseCalls).toBe(1);
      settleByPerson({
        journal: env.journal,
        operationId: env.operationId,
        step: 'stripe',
        outcome: 'repeat',
        by: 'IOD',
        evidence: 'TICKET-203',
        now: env.clock.now,
      });
      const done = await run(env, { postgres: db, stripe });
      expect(stripe.log.filter((c) => c.kind === 'execute')).toHaveLength(2);
      expect(done.status).toBe('complete');
      const states = stepEntries(env)
        .filter((e) => e.step === 'stripe')
        .map((e) => `${e.basis}:${e.state}`);
      expect(states).toContain('run:unknown');
      expect(states).toContain('person:unknown');
      expect(states.at(-1)).toBe('run:succeeded');
    });

    it('a person cannot be bypassed by reconcile: "present" still needs a decision', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const db = new MockDatabaseStep();
      const stripe = new MockProvider({ schedule: ['5xx_no_effect'] });
      await run(env, { postgres: db, stripe });
      const r = await reconcile({
        journal: env.journal,
        plan: env.plan,
        operationId: env.operationId,
        executors: { postgres: db, stripe },
        identities: { vault: env.vault },
        now: env.clock.now,
      });
      expect(r.status).toBe('needs_review');
      expect(stripe.eraseCalls).toBe(1);
    });
  });

  // 8
  describe('plan changed after approval', () => {
    it('the old approval is refused for the changed plan', async () => {
      const env = await makeEnv();
      const changed = makePlan({}, 'cfg-2');
      const stripe = new MockProvider();
      await expect(
        runOperation({
          personFields: PERSON_FIELDS,
          journal: env.journal,
          plan: changed,
          approval: env.approval,
          executors: { postgres: new MockDatabaseStep(), stripe },
          identities: { vault: env.vault, refs: env.refs },
          now: env.clock.now,
        }),
      ).rejects.toMatchObject({ reason: 'approval_mismatch' });
      expect(stripe.log).toHaveLength(0);
    });

    it('a changed repeat policy is a changed plan', async () => {
      const env = await makeEnv({ stripe: 'person_decides' });
      const looser = makePlan({ stripe: 'repeat_is_safe' });
      await expect(
        runOperation({
          personFields: PERSON_FIELDS,
          journal: env.journal,
          plan: looser,
          approval: env.approval,
          executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
          identities: { vault: env.vault, refs: env.refs },
          now: env.clock.now,
        }),
      ).rejects.toMatchObject({ reason: 'approval_mismatch' });
    });

    it('an expired approval is refused', async () => {
      const env = await makeEnv();
      env.clock.advance(25 * HOUR);
      const db = new MockDatabaseStep();
      await expect(run(env, { postgres: db, stripe: new MockProvider() })).rejects.toMatchObject({
        reason: 'approval_expired',
      });
      expect(db.executeCalls).toBe(0);
    });
  });

  // 10
  describe('no identifier values leak', () => {
    function filesText(dir: string): Buffer[] {
      return readdirSync(dir).map((f) => readFileSync(join(dir, f)));
    }
    const hasCanary = (data: Buffer | string): string[] => {
      const buf = typeof data === 'string' ? Buffer.from(data) : data;
      return Object.values(CANARY).filter((c) => buf.includes(Buffer.from(c)));
    };

    it('not in the journal file, the result, the history or the vault files', async () => {
      const env = await makeEnv({ stripe: 'reconcile_first' });
      const leaky: StepExecutor = {
        account: () => Promise.resolve(ACCOUNT),
        async execute(identity) {
          // A provider error that quotes what it was sent.
          throw new Error(`no such customer ${identity.email ?? ''} ${identity.pesel ?? ''}`);
        },
      };
      const stripe = new MockProvider({ schedule: ['timeout_after_effect'] });
      const r1 = await run(env, { postgres: new MockDatabaseStep(), stripe: leaky });
      env.clock.advance(LEASE_MS + 1);
      const r2 = await run(env, { postgres: new MockDatabaseStep(), stripe });
      settleByPerson({
        journal: env.journal,
        operationId: env.operationId,
        step: 'stripe',
        outcome: 'succeeded',
        by: 'IOD',
        evidence: 'TICKET-9',
        now: env.clock.now,
      });
      env.journal.verify();
      const outputs = JSON.stringify([r1, r2, env.journal.history(), env.journal.operations()]);
      expect(hasCanary(outputs)).toEqual([]);
      for (const f of filesText(env.dir)) expect(hasCanary(f)).toEqual([]);
      for (const f of env.store.files.values()) expect(hasCanary(Buffer.from(f))).toEqual([]);
    });

    it('not in an error about a bad approval, a bad reference or a bad holder', async () => {
      const env = await makeEnv();
      const attempts: (() => Promise<unknown>)[] = [
        () =>
          runOperation({
            personFields: PERSON_FIELDS,
            journal: env.journal,
            plan: env.plan,
            approval: { ...env.approval, approvedBy: CANARY.email },
            executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
            identities: { vault: env.vault, refs: env.refs },
            now: env.clock.now,
          }),
        () =>
          runOperation({
            personFields: PERSON_FIELDS,
            journal: env.journal,
            plan: { ...env.plan, configHash: CANARY.phone },
            approval: env.approval,
            executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
            identities: { vault: env.vault, refs: env.refs },
            now: env.clock.now,
          }),
        () =>
          runOperation({
            personFields: PERSON_FIELDS,
            journal: env.journal,
            plan: env.plan,
            approval: env.approval,
            executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
            identities: {
              vault: env.vault,
              refs: { postgres: { id: CANARY.email, expiresAt: env.approval.expiresAt } },
            },
            now: env.clock.now,
          }),
        () =>
          runOperation({
            personFields: PERSON_FIELDS,
            journal: env.journal,
            plan: env.plan,
            approval: env.approval,
            holder: CANARY.pesel,
            executors: { postgres: new MockDatabaseStep(), stripe: new MockProvider() },
            identities: { vault: env.vault, refs: env.refs },
            now: env.clock.now,
          }),
        async () =>
          settleByPerson({
            journal: env.journal,
            operationId: env.operationId,
            step: 'stripe',
            outcome: 'succeeded',
            by: CANARY.email,
            evidence: CANARY.pesel,
          }),
      ];
      for (const attempt of attempts) {
        const error = await attempt().then(
          () => undefined,
          (e: unknown) => e,
        );
        expect(error, 'must be refused').toBeInstanceOf(Error);
        const text = `${(error as Error).message}\n${(error as Error).stack ?? ''}\n${JSON.stringify(error)}`;
        expect(hasCanary(text)).toEqual([]);
      }
      for (const f of filesText(env.dir)) expect(hasCanary(f)).toEqual([]);
    });
  });
});

// 9
describe('random failure schedules (property)', () => {
  const failure = fc.constantFrom<Failure | undefined>(
    undefined,
    'refused',
    'timeout_after_effect',
    '5xx_no_effect',
    '5xx_with_effect',
    'rate_limit',
    'auth_expired',
  );
  const probeFailure = fc.constantFrom<ProbeFailure | undefined>(
    undefined,
    'unavailable',
    'wrong_project',
  );
  const policy = fc.constantFrom<RepeatPolicy>(
    'repeat_is_safe',
    'reconcile_first',
    'person_decides',
  );
  const step = fc.constantFrom<'run' | 'run_later' | 'reconcile'>('run', 'run_later', 'reconcile');

  it('person_decides acts at most once; no false success; the history only grows', async () => {
    // One clock and one vault for all cases: the vault refuses a clock that goes back.
    const clock = new FakeClock();
    const store = new MemoryStore();
    const vault = new SealedIdentityVault({
      store,
      env: { STONEKEEP_IDENTITY_SECRET: CANARY.secret },
      now: clock.now,
    });
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          stripePolicy: policy,
          dbPolicy: policy,
          schedule: fc.array(failure, { maxLength: 4 }),
          dbCrash: fc.boolean(),
          probes: fc.array(probeFailure, { maxLength: 4 }),
          actions: fc.array(step, { minLength: 1, maxLength: 7 }),
          withProbe: fc.boolean(),
        }),
        async (c) => {
          const env = await makeEnv(
            { stripe: c.stripePolicy, postgres: c.dbPolicy },
            { clock, vault, store, memory: true },
          );
          const stripe = new MockProvider(
            { schedule: c.schedule, probeSchedule: c.probes, withProbe: c.withProbe },
            true,
          );
          const db = new MockDatabaseStep({ crashAfterCommit: c.dbCrash });
          const executors: Executors = { postgres: db, stripe };
          const journal = env.journal;
          let previous: string[] = [];
          let everSucceeded = new Set<string>();
          for (const action of ['run' as const, ...c.actions]) {
            clock.advance(action === 'run' ? 1000 : LEASE_MS + 1000);
            try {
              if (action === 'reconcile')
                await reconcile({
                  journal,
                  plan: env.plan,
                  operationId: env.operationId,
                  executors,
                  identities: { vault },
                  leaseMs: LEASE_MS,
                  now: clock.now,
                });
              else
                await runOperation({
                  personFields: PERSON_FIELDS,
                  journal,
                  plan: env.plan,
                  approval: env.approval,
                  executors,
                  identities: { vault, refs: env.refs },
                  leaseMs: LEASE_MS,
                  now: clock.now,
                });
            } catch (e) {
              // Only refusals of the journal are acceptable; a crash of the code itself is a defect.
              expect((e as { reason?: string }).reason, String(e)).toBeDefined();
            }
            const hashes = journal.history(env.operationId).map((e) => e.hash);
            expect(hashes.length).toBeGreaterThanOrEqual(previous.length);
            expect(hashes.slice(0, previous.length)).toEqual(previous);
            previous = hashes;

            const steps = journal.operation(env.operationId).steps;
            for (const s of steps) {
              if (everSucceeded.has(s.step)) expect(s.state).toBe('succeeded');
              if (s.state === 'succeeded') everSucceeded.add(s.step);
            }
            if (steps.find((s) => s.step === 'stripe')?.state === 'succeeded')
              expect(stripe.present, 'succeeded without the provider having acted').toBe(false);
            if (steps.find((s) => s.step === 'postgres')?.state === 'succeeded')
              expect(db.rows, 'succeeded without the database having acted').toBe(0);
            expect(db.committedDeletes).toBeLessThanOrEqual(1);
            if (c.stripePolicy === 'person_decides')
              expect(
                mayHaveActed(stripe),
                'person_decides repeated an uncertain effect',
              ).toBeLessThanOrEqual(1);
            if (c.dbPolicy === 'person_decides')
              expect(
                db.executeCalls,
                'person_decides repeated the database step',
              ).toBeLessThanOrEqual(c.dbCrash ? 1 : 1 + 0);
          }
          everSucceeded = new Set();
          journal.close();
        },
      ),
      { numRuns: 80 },
    );
  }, 120_000);
});
