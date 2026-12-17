// The recovery journal and the runner: crashes at every point, leases, approvals, damaged files.
// Executors here are fakes. They show what Stonekeep does with an answer, not how a provider answers.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '../src/engine/index.js';
import { CommitUnknownError, StonekeepError } from '../src/index.js';
import {
  CODES,
  EffectError,
  FileIdentityVault,
  MAX_APPROVAL_MS,
  IdentityError,
  ProtectedIdentity,
  RecoveryError,
  RecoveryJournal,
  ReviewError,
  approvedRefs,
  databaseExecutor,
  newOperationId,
  orderSteps,
  planHash,
  reconcile,
  releaseLeaseByPerson,
  replaceIdentity,
  runOperation,
  settleByPerson,
  type DatabaseEngine,
  type IdentityContext,
  type IdentityRef,
  type OperationPlan,
  type PersonDecision,
  type PlanApproval,
  type PlanStep,
  type ProbeResult,
  type RepeatPolicy,
  type StepExecutor,
} from '../src/recovery/index.js';
import { CONNECTOR_YAML, loadFixture, sql, startHarness } from './integration/harness.js';

const root = mkdtempSync(join(tmpdir(), 'stonekeep-recovery-'));
const open: RecoveryJournal[] = [];
const children: ChildProcess[] = [];
afterAll(() => {
  for (const c of children) c.kill('SIGKILL');
  for (const j of open) j.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const T0 = Date.parse('2031-03-01T10:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const SCOPE = { client: 'acme', project: 'shop' };
const SECRET_VALUE = 'cus_SyntheticCanary01';
const ACCOUNT = 'acct-synthetic';
const account = (): Promise<string> => Promise.resolve(ACCOUNT);

class Clock {
  ms = T0;
  now = (): Date => new Date(this.ms);
}

/** Like the real vault: an identity can only be read for the operation it was stored for. */
class FakeVault {
  readonly entries = new Map<string, { values: ProtectedIdentity; context: IdentityContext }>();
  failure: IdentityError | undefined;
  put(context: string, ttlMs = 24 * HOUR, customerId = SECRET_VALUE): IdentityRef {
    const id = randomBytes(16).toString('hex');
    this.entries.set(id, {
      values: new ProtectedIdentity({ customerId, subject: customerId }),
      context: { ...SCOPE, operationId: context },
    });
    return { id, expiresAt: iso(T0 + ttlMs) };
  }
  async get(ref: IdentityRef, context: IdentityContext): Promise<ProtectedIdentity> {
    if (this.failure) throw this.failure;
    const e = this.entries.get(ref.id);
    if (!e) throw new IdentityError('not_found', 'gone');
    if (
      JSON.stringify(e.context) !== JSON.stringify({ ...SCOPE, operationId: context.operationId })
    )
      throw new IdentityError('wrong_context', 'other operation');
    return Promise.resolve(e.values);
  }
  async delete(ref: IdentityRef): Promise<void> {
    this.entries.delete(ref.id);
    return Promise.resolve();
  }
  async marks(identity: ProtectedIdentity, fields: readonly string[]): Promise<string[]> {
    const hash = (v: unknown): string =>
      createHmac('sha256', 'synthetic').update(JSON.stringify(v)).digest('hex');
    const entries = Object.entries(identity.reveal()).filter(([f]) => fields.includes(f));
    return Promise.resolve(entries.map((e) => hash(e)));
  }
}

class FakeStep implements StepExecutor {
  calls = 0;
  probes = 0;
  next: (() => void | Promise<void>)[] = [];
  answer: ProbeResult | Error = 'unknown';
  leadsTo = ACCOUNT;
  seen: (string | undefined)[] = [];
  account = (): Promise<string> => Promise.resolve(this.leadsTo);
  async execute(identity: Readonly<Record<string, string>>): Promise<void> {
    this.seen.push(identity.customerId);
    this.calls += 1;
    await this.next.shift()?.();
  }
  async probe(): Promise<ProbeResult> {
    this.probes += 1;
    if (this.answer instanceof Error) throw this.answer;
    return Promise.resolve(this.answer);
  }
}

const step = (id: string, repeat: RepeatPolicy, after: string[] = []): PlanStep => ({
  id,
  kind: id === 'postgres' ? 'database' : 'external',
  after,
  repeat,
  account: ACCOUNT,
});
const makePlan = (steps: PlanStep[], extra: Partial<OperationPlan> = {}): OperationPlan => ({
  version: 1,
  ...SCOPE,
  mode: 'delete',
  configHash: 'cfg-1',
  steps,
  ...extra,
});
const approve = (
  plan: OperationPlan,
  operationId: string,
  refs: Readonly<Record<string, IdentityRef>>,
  from = T0,
  ttlMs = HOUR,
): PlanApproval => ({
  operationId,
  identityRefs: approvedRefs(refs),
  planHash: planHash(plan),
  approvedBy: 'IOD',
  approvedAt: iso(from),
  expiresAt: iso(from + ttlMs),
});

let files = 0;
const newPath = (): string => join(root, `journal-${(files += 1)}.db`);

/** One operation with a journal on disk, a vault and an executor per step. */
function setup(steps: PlanStep[], path = newPath()) {
  const clock = new Clock();
  const openJournal = (): RecoveryJournal => {
    const j = RecoveryJournal.open(path, { ...SCOPE, now: clock.now, busyTimeoutMs: 200 });
    open.push(j);
    return j;
  };
  const plan = makePlan(steps);
  const operationId = newOperationId();
  const vault = new FakeVault();
  const refs = Object.fromEntries(steps.map((s) => [s.id, vault.put(operationId)]));
  const executors = Object.fromEntries(steps.map((s) => [s.id, new FakeStep()]));
  const exec = (id: string): FakeStep => {
    const e = executors[id];
    if (!e) throw new Error(`no step ${id}`);
    return e;
  };
  const env = {
    path,
    clock,
    plan,
    operationId,
    vault,
    refs,
    executors,
    exec,
    journal: openJournal(),
    openJournal,
    approval: approve(plan, operationId, refs),
    run: (extra: Partial<Parameters<typeof runOperation>[0]> = {}) =>
      runOperation({
        journal: env.journal,
        plan: env.plan,
        approval: env.approval,
        executors,
        identities: { vault },
        personFields: ['subject', 'customerId'],
        ...extra,
      }),
    start: () => env.run({ identities: { vault, refs } }),
    ask: (extra: Partial<Parameters<typeof reconcile>[0]> = {}) =>
      reconcile({
        journal: env.journal,
        operationId,
        plan: env.plan,
        executors,
        identities: { vault },
        ...extra,
      }),
    settle: (id: string, outcome: PersonDecision['outcome']) =>
      settleByPerson({
        journal: env.journal,
        operationId,
        step: id,
        outcome,
        by: 'IOD',
        evidence: 'TICKET-1',
      }),
    replace: (id: string, ref: IdentityRef) =>
      replaceIdentity({
        journal: env.journal,
        operationId,
        step: id,
        ref,
        by: 'IOD',
        evidence: 'TICKET-2',
      }),
    states: () => env.journal.operation(operationId).steps.map((s) => `${s.step}:${s.state}`),
    trail: (id: string) =>
      env.journal
        .history(operationId)
        .flatMap(({ body: b }) =>
          b.type === 'step' && b.step === id ? [`${b.state}${b.code ? `/${b.code}` : ''}`] : [],
        ),
  };
  return env;
}

/** The journal stops accepting writes after `n` more: what a killed process leaves behind. */
function dieAfterWrites(journal: RecoveryJournal, n: number): RecoveryJournal {
  let left = n;
  return new Proxy(journal, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      const writes = ['start', 'acquireLease', 'renewLease', 'releaseLease', 'recordStep'];
      return (...args: unknown[]): unknown => {
        if (writes.includes(String(key)) && (left -= 1) < 0) throw new Error('process is dead');
        return Reflect.apply(value, target, args);
      };
    },
  });
}

async function reasonOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
  } catch (error) {
    return error instanceof RecoveryError ? error.reason : String(error);
  }
  return 'no error';
}

describe('plan', () => {
  const plan = makePlan([step('postgres', 'reconcile_first'), step('stripe', 'repeat_is_safe')]);

  it('hashes the content, not the order of keys, and every change counts', () => {
    const shuffled = Object.fromEntries(Object.entries(plan).reverse()) as unknown as OperationPlan;
    expect(planHash(shuffled)).toBe(planHash(plan));
    const variants = [
      { ...plan, mode: 'anonymize' as const },
      { ...plan, configHash: 'cfg-2' },
      { ...plan, client: 'other' },
      { ...plan, steps: [...plan.steps].reverse() },
      { ...plan, steps: [step('postgres', 'repeat_is_safe'), step('stripe', 'repeat_is_safe')] },
    ].map(planHash);
    expect(new Set([planHash(plan), ...variants]).size).toBe(6);
  });

  it('orders steps and refuses circular, unknown and repeated ones', () => {
    const ids = (s: PlanStep[]): string[] => orderSteps(s).map((x) => x.id);
    const safe = 'repeat_is_safe';
    expect(ids([step('c', safe, ['b']), step('b', safe, ['a']), step('a', safe)])).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(() => ids([step('a', safe, ['b']), step('b', safe, ['a'])])).toThrow(/each other/);
    expect(() => ids([step('a', safe, ['x'])])).toThrow(/not in the plan/);
    expect(() => ids([step('a', safe), step('a', safe)])).toThrow(/same id/);
  });

  it('refuses unknown fields and does not repeat a rejected value', () => {
    const bad = { ...plan, client: 'jan.synthetic@example.invalid' };
    expect(() => planHash(bad)).toThrow(/check client/);
    expect(() => planHash(bad)).not.toThrow(/example/);
    expect(() => planHash({ ...plan, subject: '1' } as OperationPlan)).toThrow(RecoveryError);
  });
});

describe('a run without trouble', () => {
  it('respects `after`, finishes, and deletes the stored identities', async () => {
    const e = setup([
      step('stripe', 'repeat_is_safe', ['postgres']),
      step('postgres', 'reconcile_first'),
    ]);
    const order: string[] = [];
    e.exec('stripe').next = [() => void order.push('stripe')];
    e.exec('postgres').next = [() => void order.push('postgres')];
    const r = await e.start();
    expect(r.status).toBe('complete');
    expect(order).toEqual(['postgres', 'stripe']);
    expect(e.trail('postgres')).toEqual(['running', 'succeeded']);
    expect(e.vault.entries.size).toBe(0);
    expect(e.journal.operation(e.operationId).lease).toBeUndefined();
  });

  it('has the intent on disk, visible to another connection, before the effect', async () => {
    const e = setup([step('stripe', 'person_decides')]);
    const second = e.openJournal();
    let seen: string | undefined;
    e.exec('stripe').next = [
      () => {
        seen = second.operation(e.operationId).steps[0]?.state;
      },
    ];
    await e.start();
    expect(seen).toBe('running');
  });

  it('never runs a succeeded step again, also after the approval expired', async () => {
    const e = setup([step('stripe', 'repeat_is_safe')]);
    await e.start();
    e.clock.ms += 2 * HOUR;
    expect((await e.run()).status).toBe('complete');
    expect(e.exec('stripe').calls).toBe(1);
  });

  it('keeps identifiers and provider text out of the file', async () => {
    const e = setup([step('a', 'person_decides'), step('b', 'person_decides')]);
    e.exec('a').next = [() => Promise.reject(new Error(`no such customer ${SECRET_VALUE}`))];
    e.exec('b').next = [
      () => Promise.reject(new EffectError('none', 'jan.synthetic@example.invalid was not found')),
    ];
    await e.start();
    expect(e.trail('b')).toEqual(['running', 'failed_no_effect/other']);
    const raw = readFileSync(e.path).toString('latin1');
    expect(raw).not.toContain(SECRET_VALUE);
    expect(raw).not.toContain('example.invalid');
  });

  it('leaves dependent steps alone but carries on with the others', async () => {
    const e = setup([
      step('postgres', 'reconcile_first'),
      step('stripe', 'repeat_is_safe', ['postgres']),
      step('auth0', 'repeat_is_safe'),
    ]);
    e.exec('postgres').next = [() => Promise.reject(new EffectError('none', 'lock_timeout'))];
    const r = await e.start();
    expect(r.status).toBe('incomplete');
    expect(e.states()).toEqual(['postgres:failed_no_effect', 'stripe:pending', 'auth0:succeeded']);
    expect((await e.run()).status).toBe('complete');
    expect(e.exec('auth0').calls).toBe(1);
  });
});

describe('crash at each point', () => {
  // Writes of a one-step run: start, lease, running | effect | succeeded, release.
  const cases = [
    { writes: 0, effects: 0, state: 'none' },
    { writes: 1, effects: 0, state: 'pending' },
    { writes: 2, effects: 0, state: 'pending' },
    { writes: 3, effects: 1, state: 'unknown' },
    { writes: 4, effects: 1, state: 'succeeded' },
  ];
  it.each(cases)(
    'after $writes journal writes: $effects effect(s), then $state',
    async ({ writes, effects, state }) => {
      const e = setup([step('stripe', 'reconcile_first')]);
      const s = e.exec('stripe');
      const dead = dieAfterWrites(e.journal, writes);
      await e
        .run({ journal: dead, identities: { vault: e.vault, refs: e.refs } })
        .catch(() => undefined);
      expect(s.calls).toBe(effects);

      e.clock.ms += 2 * 60_000; // the lease of the dead worker ends
      const after = e.openJournal();
      if (state === 'none') expect(after.operations()).toEqual([]);
      else expect(after.operation(e.operationId).steps[0]?.state).toBe(state);

      s.answer = 'absent';
      const r = await e.run({ journal: after, identities: { vault: e.vault, refs: e.refs } });
      expect(r.status).toBe('complete');
      expect(s.calls).toBe(1); // never twice, at any point
      expect(s.probes).toBe(state === 'unknown' ? 1 : 0);
      expect(after.verify().entries).toBe(after.history().length);
    },
  );

  it('shows a step as unknown as soon as the lease of its worker has ended', async () => {
    const e = setup([step('stripe', 'person_decides')]);
    await e
      .run({
        journal: dieAfterWrites(e.journal, 3),
        identities: { vault: e.vault, refs: e.refs },
      })
      .catch(() => undefined);
    expect(e.states()).toEqual(['stripe:running']);
    e.clock.ms += 60_000;
    expect(e.states()).toEqual(['stripe:unknown']);
  });
});

describe('unknown outcome', () => {
  const lost = (): Promise<void> => Promise.reject(new Error('socket hang up'));

  it('repeat_is_safe: repeats on the next run, not in the same one', async () => {
    const e = setup([step('stripe', 'repeat_is_safe')]);
    e.exec('stripe').next = [lost];
    expect((await e.start()).steps[0]).toMatchObject({ state: 'unknown', code: 'no_outcome' });
    expect(e.exec('stripe').calls).toBe(1);
    const r = await e.run();
    expect(r.steps[0]).toMatchObject({ state: 'succeeded', attempts: 2 });
    expect(e.exec('stripe').probes).toBe(0);
  });

  it.each([
    { answer: 'absent' as const, calls: 1, end: 'succeeded', code: 'probe_absent' },
    { answer: 'present' as const, calls: 2, end: 'succeeded', code: undefined },
    { answer: 'unknown' as const, calls: 1, end: 'needs_review', code: 'probe_unknown' },
    { answer: new Error('503'), calls: 1, end: 'needs_review', code: 'probe_failed' },
  ])('reconcile_first: probe $answer -> $end', async ({ answer, calls, end, code }) => {
    const e = setup([step('stripe', 'reconcile_first')]);
    const s = e.exec('stripe');
    s.next = [lost];
    await e.start();
    s.answer = answer;
    const r = await e.run();
    expect(r.steps[0]?.state).toBe(end);
    expect(r.steps[0]?.code).toBe(code);
    expect(s.calls).toBe(calls);
    if (answer === 'present')
      expect(e.trail('stripe')).toEqual([
        'running',
        'unknown/no_outcome',
        'failed_no_effect/probe_present',
        'running',
        'succeeded',
      ]);
  });

  it('reconcile_first without a probe goes to a person', async () => {
    const e = setup([step('stripe', 'reconcile_first')]);
    const executors = {
      stripe: {
        account,
        execute: async (): Promise<void> => {
          e.exec('stripe').calls += 1;
          await lost();
        },
      },
    };
    await e.run({ executors, identities: { vault: e.vault, refs: e.refs } });
    const r = await e.run({ executors });
    expect(r.steps[0]).toMatchObject({ state: 'needs_review', code: 'probe_unavailable' });
    expect((await e.run({ executors })).status).toBe('needs_review');
    expect(e.exec('stripe').calls).toBe(1);
  });

  it('person_decides: never asks the provider or repeats on its own', async () => {
    const e = setup([step('stripe', 'person_decides')]);
    const s = e.exec('stripe');
    s.next = [lost];
    expect((await e.start()).status).toBe('needs_review');
    expect((await e.run()).steps[0]?.code).toBe('person_decides');
    expect([s.calls, s.probes]).toEqual([1, 0]);

    s.answer = 'present';
    const r = await e.ask();
    expect(r.steps[0]).toMatchObject({ state: 'needs_review', code: 'probe_present' });
    await e.run();
    expect(s.calls).toBe(1);
  });

  it('a person settles a step; earlier entries stay', async () => {
    const e = setup([step('a', 'person_decides'), step('b', 'person_decides')]);
    e.exec('a').next = [lost];
    e.exec('b').next = [lost];
    await e.start();
    await e.run();
    const before = e.journal.history();
    const decide = { journal: e.journal, operationId: e.operationId, by: 'IOD' };
    settleByPerson({ ...decide, step: 'a', outcome: 'succeeded', evidence: 'TICKET-12' });
    const r = settleByPerson({ ...decide, step: 'b', outcome: 'repeat', evidence: 'TICKET-13' });
    expect(r.status).toBe('incomplete');
    expect(e.exec('b').calls).toBe(1); // a decision alone runs nothing
    expect((await e.run()).status).toBe('complete');
    expect([e.exec('a').calls, e.exec('b').calls]).toEqual([1, 2]);

    const after = e.journal.history();
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.map((x) => x.body)).toContainEqual(
      expect.objectContaining({ step: 'a', state: 'succeeded', by: 'IOD', evidence: 'TICKET-12' }),
    );
    expect(
      await reasonOf(() =>
        settleByPerson({ ...decide, step: 'a', outcome: 'failed_no_effect', evidence: 'T-1' }),
      ),
    ).toBe('transition_refused');
  });

  it('refuses a decision without a role and a reference', async () => {
    const e = setup([step('a', 'person_decides')]);
    e.exec('a').next = [lost];
    await e.start();
    const base = {
      journal: e.journal,
      operationId: e.operationId,
      step: 'a',
      outcome: 'succeeded' as const,
    };
    for (const [by, evidence] of [
      ['IOD', ''],
      ['', 'TICKET-1'],
      ['IOD', 'jan@example.invalid'],
      ['IOD', '44051401359'],
    ] as const)
      expect(await reasonOf(() => settleByPerson({ ...base, by, evidence }))).toBe('invalid_input');
    expect(e.states()).toEqual(['a:unknown']);
  });

  it('an executor can neither allow its own repeat nor be overruled by a probe', async () => {
    const e = setup([step('a', 'reconcile_first'), step('b', 'person_decides')]);
    e.exec('a').next = [() => Promise.reject(new ReviewError('rows_remain'))];
    e.exec('b').next = [() => Promise.reject(new EffectError('unknown', CODES.personAllowsRepeat))];
    e.exec('a').answer = 'absent';
    await e.start();
    expect(e.trail('b').at(-1)).toBe('unknown/other');
    const r = await e.ask({ step: 'a' });
    expect(r.steps[0]).toMatchObject({ state: 'needs_review', code: 'rows_remain' });
    expect(e.exec('a').probes).toBe(0);
  });
});

describe('identity', () => {
  it('missing or expired: needs_review before anything runs; a new reference continues', async () => {
    const e = setup([step('a', 'repeat_is_safe'), step('b', 'repeat_is_safe')]);
    e.refs.a = { ...(e.refs.a ?? e.vault.put(e.operationId)), expiresAt: iso(T0) };
    e.vault.entries.delete(e.refs.b?.id ?? '');
    const r = await e.start();
    expect(r.steps.map((s) => s.code)).toEqual(['identity_expired', 'identity_missing']);
    expect(e.exec('a').calls + e.exec('b').calls).toBe(0);

    const ids = { journal: e.journal, operationId: e.operationId, by: 'IOD', evidence: 'T-9' };
    const refs = { a: e.vault.put(e.operationId), b: e.vault.put(e.operationId) };
    replaceIdentity({ ...ids, step: 'a', ref: refs.a });
    replaceIdentity({ ...ids, step: 'b', ref: refs.b });
    expect(e.states()).toEqual(['a:pending', 'b:pending']);
    // The approver has not seen the new identity.
    expect(await reasonOf(() => e.run())).toBe('approval_void');
    e.approval = approve(e.plan, e.operationId, refs);
    expect((await e.run()).status).toBe('complete');
    expect(e.vault.entries.size).toBe(0);
  });

  it('a vault that does not work stops the run and blames no step', async () => {
    const e = setup([step('a', 'repeat_is_safe'), step('b', 'repeat_is_safe')]);
    e.vault.failure = new IdentityError('bad_secret', 'no secret');
    const r = await e.start();
    expect(r).toMatchObject({ status: 'incomplete', stopped: 'identity_bad_secret' });
    expect(e.states()).toEqual(['a:pending', 'b:pending']);
    e.vault.failure = undefined;
    expect((await e.run()).status).toBe('complete');
  });

  it('an executor gets only the fields named for its step', async () => {
    const e = setup([step('a', 'repeat_is_safe'), step('b', 'repeat_is_safe')]);
    const seen: string[][] = [];
    const see: StepExecutor = {
      account,
      execute: (identity) => Promise.resolve(void seen.push(Object.keys(identity))),
    };
    const fields = { a: ['customerId'], b: ['email'] };
    const r = await e.run({
      executors: { a: see, b: see },
      identities: { vault: e.vault, refs: e.refs, fields },
    });
    expect(seen).toEqual([['customerId']]);
    expect(r.steps[1]).toMatchObject({ state: 'needs_review', code: 'identity_incomplete' });
  });

  it('works with the real file vault, which binds an identity to the operation', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    const vault = new FileIdentityVault({
      directory: join(root, 'vault'),
      env: { STONEKEEP_IDENTITY_SECRET: 'synthetic-secret-for-tests-0123456789' },
      now: e.clock.now,
    });
    const context = { ...SCOPE, operationId: e.operationId };
    const ref = await vault.put(new ProtectedIdentity({ customerId: SECRET_VALUE, subject: '1' }), {
      ttlMs: HOUR,
      context,
    });
    const refs = { a: ref };
    const approval = approve(e.plan, e.operationId, refs);
    const r = await e.run({ approval, identities: { vault, refs } });
    expect(r.status).toBe('complete');
    await expect(vault.get(ref, context)).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('approval and plan change', () => {
  it('refuses an expired, future, too long or foreign approval and runs nothing', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    const other = makePlan([step('a', 'person_decides')]);
    const id = e.operationId;
    for (const [approval, reason] of [
      [approve(e.plan, id, e.refs, T0 - 2 * HOUR), 'approval_expired'],
      [approve(e.plan, id, e.refs, T0 + HOUR), 'approval_not_yet_valid'],
      [approve(e.plan, id, e.refs, T0, MAX_APPROVAL_MS + 1), 'approval_too_long'],
      [approve(other, id, e.refs), 'approval_mismatch'],
      [{ ...e.approval, operationId: 'person-1' }, 'invalid_input'],
    ] as const)
      expect(await reasonOf(() => e.run({ approval }))).toBe(reason);
    expect(e.journal.history()).toEqual([]);
    expect(e.exec('a').calls).toBe(0);
  });

  it('a client can shorten the longest approval, not extend it', async () => {
    const at = (maxApprovalMs: number): RecoveryJournal => {
      const j = RecoveryJournal.open(newPath(), {
        ...SCOPE,
        now: () => new Date(T0),
        maxApprovalMs,
      });
      open.push(j);
      return j;
    };
    const e = setup([step('a', 'repeat_is_safe')]);
    expect(await reasonOf(() => e.run({ journal: at(HOUR - 1) }))).toBe('approval_too_long');
    expect(await reasonOf(() => at(MAX_APPROVAL_MS + 1))).toBe('invalid_input');
  });

  it('expires between two steps: the rest waits for a new approval of the same plan', async () => {
    const e = setup([step('a', 'repeat_is_safe'), step('b', 'repeat_is_safe')]);
    e.approval = approve(e.plan, e.operationId, e.refs, T0, 30_000);
    e.exec('a').next = [() => void (e.clock.ms += 31_000)];
    const r = await e.start();
    expect(r).toMatchObject({ status: 'incomplete', stopped: 'approval_expired' });
    expect(e.states()).toEqual(['a:succeeded', 'b:pending']);
    expect(await reasonOf(() => e.run())).toBe('approval_expired');
    e.approval = approve(e.plan, e.operationId, e.refs, e.clock.ms);
    expect((await e.run()).status).toBe('complete');
    expect([e.exec('a').calls, e.exec('b').calls]).toEqual([1, 1]);
  });

  it('moving the clock back does not revive an approval or a lease', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    e.journal.start(e);
    const lease = e.journal.acquireLease(e.operationId);
    e.clock.ms = T0 + 2 * HOUR;
    expect(await reasonOf(() => e.run())).toBe('approval_expired');
    e.clock.ms = T0 + 1000;
    expect(await reasonOf(() => e.run())).toBe('clock_behind');
    expect(await reasonOf(() => e.journal.releaseLease(lease))).toBe('lease_lost');
    expect(await reasonOf(() => e.journal.acquireLease(e.operationId))).toBe('clock_behind');
    // A few seconds are ordinary; decisions still use the later time.
    e.clock.ms = T0 + 2 * HOUR - 2000;
    e.journal.acquireLease(e.operationId);
    expect(e.journal.history().at(-1)).toMatchObject({
      at: iso(T0 + 2 * HOUR),
      clock: iso(T0 + 2 * HOUR - 2000),
    });
    expect(e.journal.verify().entries).toBe(4);
  });

  it('the same plan for another person is another operation with its own approval', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    await e.start();
    const nextId = newOperationId();
    const refs = { a: e.vault.put(nextId, HOUR, 'cus_SyntheticOther') };
    const identities = { vault: e.vault, refs };
    // The first approval leads to the first operation only, and that one has other references.
    expect(await reasonOf(() => e.run({ identities }))).toBe('identity_changed');
    const r = await e.run({ identities, approval: approve(e.plan, nextId, refs) });
    expect(r).toMatchObject({ status: 'complete', operationId: nextId });
    expect(e.exec('a').calls).toBe(2);
  });

  it('a reference to another person does not fit under an approved operation', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    const refs = { a: e.vault.put(e.operationId) };
    for (const other of [refs, {}])
      expect(await reasonOf(() => e.run({ identities: { vault: e.vault, refs: other } }))).toBe(
        'approval_void',
      );
    expect(e.journal.history()).toEqual([]);
    expect(e.exec('a').calls).toBe(0);
    expect((await e.start()).status).toBe('complete');
  });

  it('does not start a second operation for the same references', async () => {
    const e = setup([step('a', 'person_decides')]);
    e.exec('a').next = [() => Promise.reject(new Error('lost'))];
    await e.start();
    const approval = approve(e.plan, newOperationId(), e.refs);
    const identities = { vault: e.vault, refs: e.refs };
    expect(await reasonOf(() => e.run({ approval, identities }))).toBe('identity_changed');
    expect(e.exec('a').calls).toBe(1);
  });

  it('a changed plan needs its own approval and becomes a new operation', async () => {
    const e = setup([
      step('a', 'reconcile_first'),
      step('b', 'reconcile_first'),
      step('c', 'reconcile_first'),
    ]);
    e.exec('b').next = [() => Promise.reject(new Error('lost'))];
    e.exec('c').next = [() => Promise.reject(new EffectError('none', 'no_permission'))];
    await e.start();
    expect(e.states()).toEqual(['a:succeeded', 'b:unknown', 'c:failed_no_effect']);

    const plan = { ...e.plan, configHash: 'cfg-2' };
    expect(await reasonOf(() => e.run({ plan }))).toBe('approval_mismatch');
    expect(
      await reasonOf(() => e.run({ plan, approval: approve(plan, e.operationId, e.refs) })),
    ).toBe('plan_changed');

    e.exec('a').answer = 'absent';
    const approval = approve(plan, newOperationId(), e.refs);
    const change = { plan, approval, supersedes: e.operationId };
    expect(await reasonOf(() => e.run(change))).toBe('unsettled_step');
    e.settle('b', 'failed_no_effect');
    const r = await e.run(change);
    expect(r).toMatchObject({ status: 'complete', supersedes: e.operationId });
    expect(r.operationId).toBe(approval.operationId);
    // The finished step was checked under the new plan, not repeated and not assumed.
    expect(r.steps.map((s) => s.code)).toEqual(['probe_absent', undefined, undefined]);
    expect([e.exec('a').calls, e.exec('b').calls, e.exec('c').calls]).toEqual([1, 2, 2]);
    expect(await reasonOf(() => e.run())).toBe('operation_superseded');
    expect(e.states()).toEqual(['a:succeeded', 'b:failed_no_effect', 'c:failed_no_effect']);
  });

  it('a review asked for by an executor survives a changed plan', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    e.exec('a').next = [() => Promise.reject(new ReviewError('rows_remain'))];
    e.exec('a').answer = 'absent';
    await e.start();
    // Only a further step is new, so the old one is taken over as it is.
    const plan = { ...e.plan, steps: [...e.plan.steps, step('b', 'repeat_is_safe')] };
    const approval = approve(plan, newOperationId(), e.refs);
    const executors = { ...e.executors, b: new FakeStep() };
    const r = await e.run({ plan, approval, executors, supersedes: e.operationId });
    expect(r.steps[0]).toMatchObject({ state: 'needs_review', code: CODES.olderReview });
    expect(e.journal.mayProbe(r.operationId, 'a')).toBe(false);
  });

  it('does not let a step with an unknown outcome disappear from the new plan', async () => {
    const e = setup([step('a', 'person_decides')]);
    e.exec('a').next = [() => Promise.reject(new Error('lost'))];
    await e.start();
    const plan = makePlan([step('renamed', 'repeat_is_safe')]);
    const change = {
      plan,
      executors: { renamed: new FakeStep() },
      approval: approve(plan, newOperationId(), {}),
      supersedes: e.operationId,
    };
    expect(await reasonOf(() => e.run(change))).toBe('unsettled_step');
    expect(e.journal.operations()).toHaveLength(1);
  });
});

describe('lease and fence', () => {
  it('two connections: one worker, and the late one cannot write', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    const second = e.openJournal();
    const { operationId } = e.journal.start(e);
    const first = e.journal.acquireLease(operationId, { ttlMs: 1000 });
    e.journal.recordStep(first, { step: 'a', state: 'running', basis: 'run' });
    expect(await reasonOf(() => second.acquireLease(operationId))).toBe('lease_held');

    e.clock.ms += 1000;
    // Expired is enough, also when nobody took over yet.
    const done = { step: 'a', state: 'succeeded', basis: 'run' } as const;
    expect(await reasonOf(() => e.journal.recordStep(first, done))).toBe('lease_lost');
    expect(await reasonOf(() => e.journal.renewLease(first))).toBe('lease_lost');

    const next = second.acquireLease(operationId);
    expect(next.fence).toBe(first.fence + 1);
    expect(second.operation(operationId).steps[0]).toMatchObject({
      state: 'unknown',
      code: 'no_outcome',
    });
    const entries = second.history().length;
    for (const forged of [first, { ...first, fence: next.fence }, { ...next, fence: first.fence }])
      expect(await reasonOf(() => e.journal.recordStep(forged, done))).toBe('lease_lost');
    expect(second.history()).toHaveLength(entries);
  });

  it('a worker that hangs past its lease does not overwrite its successor', async () => {
    const e = setup([step('a', 'reconcile_first'), step('b', 'repeat_is_safe')]);
    let wake: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      e.exec('a').next = [
        () => {
          resolve();
          return new Promise<void>((r) => (wake = r));
        },
      ];
    });
    const slow = reasonOf(() => e.start());
    await started;
    e.clock.ms += 61_000;
    e.exec('a').answer = 'absent';
    const r = await e.run({ journal: e.openJournal() });
    expect(r.status).toBe('complete');
    wake();
    expect(await slow).toBe('lease_lost');
    expect(e.exec('b').calls).toBe(1);
    expect(e.trail('a')).toEqual(['running', 'unknown/no_outcome', 'succeeded/probe_absent']);
  });

  it('renews the lease while a step takes longer than it', async () => {
    const e = setup([step('a', 'person_decides')]);
    const renewals = (): number =>
      e.journal.history().filter((h) => h.body.type === 'lease_renewed').length;
    e.exec('a').next = [
      async () => {
        // Three times two thirds of the lease: without renewal it would end on the way.
        for (let i = 0; i < 3; i += 1) {
          const before = renewals();
          e.clock.ms += 200;
          await expect.poll(renewals, { timeout: 30_000 }).toBeGreaterThan(before);
        }
      },
    ];
    const r = await e.run({ leaseMs: 300, identities: { vault: e.vault, refs: e.refs } });
    expect(r.status).toBe('complete');
  });

  it('checks order, approval and policy when it writes, not only in the runner', async () => {
    const e = setup([step('a', 'person_decides'), step('b', 'repeat_is_safe', ['a'])]);
    const { operationId } = e.journal.start(e);
    const lease = e.journal.acquireLease(operationId, { ttlMs: 5 * HOUR });
    const rec = (s: string, state: 'running' | 'succeeded' | 'unknown'): Promise<string> =>
      reasonOf(() => e.journal.recordStep(lease, { step: s, state, basis: 'run' }));
    expect(await rec('b', 'running')).toBe('transition_refused');
    expect(await rec('a', 'succeeded')).toBe('transition_refused');
    expect(await rec('a', 'running')).toBe('no error');
    expect(await rec('a', 'unknown')).toBe('no error');
    expect(await rec('a', 'running')).toBe('transition_refused');
    e.clock.ms += 2 * HOUR;
    const person = { by: 'IOD', evidence: 'T-1', basis: 'person' } as const;
    e.journal.recordStep(lease, { step: 'a', state: 'succeeded', ...person });
    expect(await rec('b', 'running')).toBe('approval_expired');
  });
});

describe('review of 2026-12-15: regressions', () => {
  const lost = (): Promise<void> => Promise.reject(new Error('timeout'));

  it('1: an answer about another identity never closes an unknown outcome', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    e.exec('a').next = [lost];
    e.exec('a').answer = 'absent'; // true for the new identity, not for the first one
    await e.start();
    const other = e.vault.put(e.operationId, HOUR, 'cus_SyntheticOther');
    expect(await reasonOf(() => e.replace('a', other))).toBe('unsettled_step');

    // Neither does a new operation that replaces this one.
    const plan = { ...e.plan, configHash: 'cfg-2' };
    const id = newOperationId();
    const refs = { a: e.vault.put(id, HOUR, 'cus_SyntheticOther') };
    const change = {
      plan,
      approval: approve(plan, id, refs),
      supersedes: e.operationId,
      identities: { vault: e.vault, refs },
    };
    expect(await reasonOf(() => e.run(change))).toBe('unsettled_step');
    expect(e.states()).toEqual(['a:unknown']);
    expect(e.exec('a').probes).toBe(0);
  });

  it('1: the same when the old identity has expired: a person settles the old attempt', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    e.exec('a').next = [lost];
    await e.start();
    e.vault.entries.clear();
    expect((await e.run()).steps[0]?.code).toBe('identity_missing');
    const refs = { a: e.vault.put(e.operationId) };
    expect(await reasonOf(() => e.replace('a', refs.a))).toBe('unsettled_step');
    e.settle('a', 'failed_no_effect');
    e.replace('a', refs.a);
    expect(await reasonOf(() => e.ask())).toBe('approval_void');
    e.approval = approve(e.plan, e.operationId, refs);
    expect((await e.run()).status).toBe('complete');
  });

  it('2: another configuration or account does not answer', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    const s = e.exec('a');
    s.next = [lost];
    s.answer = 'absent';
    await e.start();
    const plan = { ...e.plan, configHash: 'cfg-staging' };
    expect(await reasonOf(() => e.ask({ plan }))).toBe('plan_changed');

    s.leadsTo = 'acct-staging';
    const silent = { execute: () => Promise.resolve(), probe: () => Promise.resolve('absent') };
    for (const [executors, stopped] of [
      [e.executors, 'account_mismatch'],
      [{ a: silent as unknown as StepExecutor }, 'account_not_confirmed'],
      [
        { a: { ...silent, account: () => Promise.reject(new Error('401')) } as StepExecutor },
        'account_not_confirmed',
      ],
    ] as const)
      for (const go of [() => e.ask({ executors }), () => e.run({ executors })])
        expect(await go()).toMatchObject({ stopped, steps: [{ state: 'unknown', attempts: 1 }] });
    expect([s.calls, s.probes]).toEqual([1, 0]);

    s.leadsTo = ACCOUNT;
    expect((await e.ask()).status).toBe('complete');
  });

  it('2: nothing is executed in another account either', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    e.exec('a').leadsTo = 'acct-staging';
    expect(await e.start()).toMatchObject({ stopped: 'account_mismatch', status: 'incomplete' });
    expect(e.exec('a').calls).toBe(0);
    expect(e.states()).toEqual(['a:pending']);
  });

  it.each(['rows_remain', 'subject_not_found'])(
    '5: %s, allowed repeat and an "absent" probe do not add up to complete',
    async (code) => {
      const e = setup([step('a', 'reconcile_first')]);
      const s = e.exec('a');
      s.next = [() => Promise.reject(new ReviewError(code)), lost];
      s.answer = 'absent';
      await e.start();
      e.settle('a', 'repeat');
      expect((await e.ask()).status).not.toBe('complete');
      // Also not when the answer of the repeated call is lost.
      await e.run();
      expect(s.calls).toBe(2);
      expect((await e.run()).steps[0]).toMatchObject({ state: 'needs_review' });
      expect((await e.ask()).status).toBe('needs_review');
      // Nor under a changed plan.
      const plan = { ...e.plan, steps: [...e.plan.steps, step('b', 'repeat_is_safe')] };
      const approval = approve(plan, newOperationId(), e.refs);
      const executors = { ...e.executors, b: new FakeStep() };
      const r = await e.run({ plan, approval, executors, supersedes: e.operationId });
      expect(r.status).toBe('needs_review');
      expect(s.probes).toBe(0);
    },
  );

  it('5: a probe does not close a step that never ran', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    e.exec('a').answer = 'absent';
    e.refs.a = { ...(e.refs.a ?? e.vault.put(e.operationId)), expiresAt: iso(T0) };
    await e.start();
    expect((await e.ask()).steps[0]).toMatchObject({ state: 'needs_review', attempts: 0 });
  });

  it('6: a lease from a clock that was a year ahead ends by a decision of a person', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    const YEAR = 365 * 24 * HOUR;
    e.clock.ms += YEAR;
    const early = approve(e.plan, e.operationId, e.refs, e.clock.ms);
    e.journal.start({ plan: e.plan, approval: early, refs: e.refs });
    const lease = e.journal.acquireLease(e.operationId);
    e.journal.recordStep(lease, { step: 'a', state: 'running', basis: 'run' });
    e.clock.ms = T0;
    const running = { step: 'a', state: 'succeeded', basis: 'run' } as const;
    for (const after of [0, HOUR]) {
      e.clock.ms = T0 + after;
      expect(await reasonOf(() => e.ask())).toBe('clock_behind');
      expect(await reasonOf(() => e.settle('a', 'succeeded'))).toBe('clock_behind');
      expect(await reasonOf(() => e.run())).toBe('clock_behind');
      // The lease does not count for its holder either.
      expect(await reasonOf(() => e.journal.recordStep(lease, running))).toBe('lease_lost');
    }
    const decision = { journal: e.journal, operationId: e.operationId, by: 'administrator' };
    expect(await reasonOf(() => releaseLeaseByPerson({ ...decision, evidence: '' }))).toBe(
      'invalid_input',
    );
    releaseLeaseByPerson({ ...decision, evidence: 'TICKET-7' });
    expect(e.journal.history().at(-1)).toMatchObject({
      at: iso(e.clock.ms),
      body: { type: 'lease_released', by: 'administrator', evidence: 'TICKET-7' },
    });
    expect(e.journal.verify().entries).toBe(e.journal.history().length);
    open.push(RecoveryJournal.open(e.path, { ...SCOPE, now: e.clock.now }));

    // Work goes on with the right time, the lost step is unknown, and a new approval is needed.
    expect(e.states()).toEqual(['a:unknown']);
    e.approval = approve(e.plan, e.operationId, e.refs, e.clock.ms - 1000);
    expect(await reasonOf(() => e.run())).toBe('approval_void');
    e.approval = approve(e.plan, e.operationId, e.refs, e.clock.ms);
    e.exec('a').answer = 'absent';
    expect((await e.run()).status).toBe('complete');
    expect(e.exec('a').calls).toBe(0);
    expect(await reasonOf(() => releaseLeaseByPerson({ ...decision, evidence: 'T-8' }))).toBe(
      'transition_refused',
    );
  });

  it('6: a person cannot end an ordinary lease', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    e.journal.start(e);
    e.journal.acquireLease(e.operationId);
    const { journal, operationId } = e;
    expect(
      await reasonOf(() =>
        releaseLeaseByPerson({ journal, operationId, by: 'IOD', evidence: 'T-1' }),
      ),
    ).toBe('transition_refused');
  });

  it('7: a code from an executor is one of a closed list', async () => {
    const e = setup([step('a', 'person_decides')]);
    const values = [SECRET_VALUE, 'user.Jan.Kowalski', 'PESEL44051401359'];
    for (const v of values) {
      const error = new EffectError('none', v);
      expect(error.message).not.toContain(v);
      (error as { code: string }).code = v; // what a plugin in JavaScript could do
      e.exec('a').next = [() => Promise.reject(error)];
      const r = await e.run({ identities: { vault: e.vault, refs: e.refs } });
      expect(r.steps[0]).toMatchObject({ state: 'failed_no_effect', code: 'other' });
    }
    const lease = e.journal.acquireLease(e.operationId);
    e.journal.recordStep(lease, { step: 'a', state: 'running', basis: 'run', code: SECRET_VALUE });
    const raw = readFileSync(e.path).toString('latin1');
    for (const v of values) expect(raw).not.toContain(v);
    e.journal.recordStep(lease, { step: 'a', state: 'unknown', basis: 'run' });
    e.journal.releaseLease(lease);
    const bad = { journal: e.journal, operationId: e.operationId, step: 'a' } as const;
    expect(
      await reasonOf(() =>
        settleByPerson({ ...bad, outcome: 'succeeded', by: 'IOD', evidence: 'PESEL44051401359' }),
      ),
    ).toBe('invalid_input');
  });

  it('9: a reference of another operation is neither taken nor deleted', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    e.exec('a').next = [() => Promise.reject(new EffectError('none', 'rate_limited'))];
    await e.start();
    const id = newOperationId();
    const theirs = { a: e.vault.put(id, 24 * HOUR, 'cus_SyntheticOther') };
    e.journal.start({ plan: e.plan, approval: approve(e.plan, id, theirs), refs: theirs });
    expect(await reasonOf(() => e.replace('a', theirs.a))).toBe('identity_changed');

    // One the journal has not seen yet: only the vault knows whose it is.
    const later = e.vault.put(newOperationId(), 24 * HOUR, 'cus_SyntheticThird');
    e.replace('a', later);
    e.approval = approve(e.plan, e.operationId, { a: later });
    expect((await e.run()).steps[0]).toMatchObject({ code: 'identity_wrong_context' });
    e.settle('a', 'succeeded');
    expect((await e.run()).status).toBe('complete');
    expect(e.exec('a').seen).toEqual([SECRET_VALUE]);
    expect([...e.vault.entries.keys()]).toEqual([theirs.a.id, later.id]);
  });

  it('an unknown outcome is not taken over by a plan that acts elsewhere or otherwise', async () => {
    const e = setup([step('a', 'reconcile_first')]);
    const s = e.exec('a');
    s.next = [lost];
    s.answer = 'absent'; // true for staging
    await e.start();
    const only = step('a', 'reconcile_first');
    const plans: OperationPlan[] = [
      makePlan([{ ...only, account: 'acct-staging' }]),
      makePlan([{ ...only, kind: 'database' }]),
      makePlan([{ ...only, repeat: 'repeat_is_safe' }]),
      makePlan([only], { configHash: 'cfg-2' }),
      makePlan([only], { mode: 'anonymize' }),
    ];
    s.leadsTo = 'acct-staging';
    for (const plan of plans) {
      const approval = approve(plan, newOperationId(), e.refs);
      const change = { plan, approval, supersedes: e.operationId };
      expect(await reasonOf(() => e.run(change))).toBe('unsettled_step');
    }
    expect([s.calls, s.probes]).toEqual([1, 0]);
    expect(e.journal.operations()).toHaveLength(1);

    // Unchanged, next to a new step, it is taken over and asked in its own account.
    s.leadsTo = ACCOUNT;
    const plan = makePlan([only, step('b', 'repeat_is_safe')]);
    const id = newOperationId();
    const refs = { ...e.refs, b: e.vault.put(id) };
    const r = await e.run({
      plan,
      approval: approve(plan, id, refs),
      supersedes: e.operationId,
      executors: { ...e.executors, b: new FakeStep() },
      identities: { vault: e.vault, refs },
    });
    expect(r.status).toBe('complete');
    expect([s.calls, s.probes]).toEqual([1, 1]);
  });

  it('a person can give up steps that were never attempted, and only those', async () => {
    const e = setup([
      step('a', 'person_decides'),
      step('b', 'person_decides', ['a']),
      step('c', 'person_decides'),
    ]);
    e.exec('a').next = [lost];
    e.exec('c').next = [() => Promise.reject(new EffectError('none', 'no_permission'))];
    await e.start();
    expect(await reasonOf(() => e.settle('a', 'cancelled'))).toBe('transition_refused');
    expect(await reasonOf(() => e.settle('c', 'cancelled'))).toBe('transition_refused');
    await e.run(); // `a` now waits for a person; that does not undo the attempt
    expect(await reasonOf(() => e.settle('a', 'cancelled'))).toBe('transition_refused');

    expect(e.settle('b', 'cancelled').status).toBe('needs_review');
    expect(e.journal.history().map((h) => h.body)).toContainEqual(
      expect.objectContaining({ step: 'b', state: 'cancelled', by: 'IOD', evidence: 'TICKET-1' }),
    );
    e.settle('a', 'succeeded');
    const r = await e.run();
    expect(r.status).toBe('cancelled'); // finished, but never "complete"
    expect(e.exec('b').calls).toBe(0);
    expect(e.vault.entries.size).toBe(0);
    expect(await reasonOf(() => e.settle('b', 'succeeded'))).toBe('transition_refused');
  });

  it('a cancelled operation frees the person for a new one', async () => {
    const e = setup([step('a', 'person_decides')]);
    e.exec('a').leadsTo = 'acct-staging';
    await e.start();
    const id = newOperationId();
    const refs = { a: e.vault.put(id) };
    const second = { approval: approve(e.plan, id, refs), identities: { vault: e.vault, refs } };
    expect(await reasonOf(() => e.run(second))).toBe('person_busy');
    expect(e.settle('a', 'cancelled').status).toBe('cancelled');
    e.exec('a').leadsTo = ACCOUNT;
    expect((await e.run(second)).status).toBe('complete');
  });

  it('people who share a field that names nobody do not block each other', async () => {
    const e = setup([step('a', 'person_decides')]);
    const put = (operationId: string, customerId: string): IdentityRef => {
      const ref = e.vault.put(operationId);
      const values = new ProtectedIdentity({ customerId, region: 'PL' });
      e.vault.entries.set(ref.id, { values, context: { ...SCOPE, operationId } });
      return ref;
    };
    const go = (customerId: string, personFields: string[]) => {
      const id = newOperationId();
      const refs = { a: put(id, customerId) };
      const approval = approve(e.plan, id, refs);
      return e.run({ approval, personFields, identities: { vault: e.vault, refs } });
    };
    e.exec('a').next = [lost];
    await go('cus_SyntheticFirst', ['customerId']);
    expect((await go('cus_SyntheticSecond', ['customerId'])).status).toBe('complete');
    expect(await reasonOf(() => go('cus_SyntheticFirst', ['customerId']))).toBe('person_busy');
    // Without a field that names the person nothing can be compared, so nothing runs.
    expect((await go('cus_SyntheticThird', ['email'])).stopped).toBe('person_field_missing');
    expect(e.exec('a').calls).toBe(2);
  });

  it('a second operation for the same person waits until the first one is finished', async () => {
    const e = setup([step('a', 'person_decides')]);
    e.exec('a').next = [lost];
    await e.start();
    const id = newOperationId();
    const refs = { a: e.vault.put(id) };
    const second = { approval: approve(e.plan, id, refs), identities: { vault: e.vault, refs } };
    expect(await reasonOf(() => e.run(second))).toBe('person_busy');
    expect(e.exec('a').calls).toBe(1);
    const marks = (): number => {
      const raw = new Database(e.path, { readonly: true });
      try {
        return raw.prepare('SELECT * FROM journal_people').all().length;
      } finally {
        raw.close();
      }
    };
    expect(marks()).toBe(2);
    e.settle('a', 'succeeded');
    expect(marks()).toBe(0); // no trace of the person once it is finished
    expect((await e.run(second)).status).toBe('complete');
    expect(marks()).toBe(0);
  });

  it('the real vault gives equal marks for equal values of one project only', async () => {
    const vault = new FileIdentityVault({
      directory: join(root, 'marks'),
      env: { STONEKEEP_IDENTITY_SECRET: 'synthetic-secret-for-tests-0123456789' },
    });
    const marks = (v: string, project = 'shop'): Promise<string[]> =>
      vault.marks(new ProtectedIdentity({ customerId: v, region: 'PL' }), ['customerId'], {
        client: 'acme',
        project,
      });
    expect(await marks(SECRET_VALUE)).toHaveLength(1);
    expect(await marks(SECRET_VALUE)).toEqual(await marks(SECRET_VALUE));
    expect((await marks(SECRET_VALUE))[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(await marks(SECRET_VALUE)).not.toEqual(await marks('cus_SyntheticOther'));
    expect(await marks(SECRET_VALUE)).not.toEqual(await marks(SECRET_VALUE, 'blog'));
  });

  it('a damaged journal does not suggest that an older copy is safe', () => {
    const path = newPath();
    writeFileSync(path, '');
    let message = '';
    try {
      RecoveryJournal.open(path, SCOPE);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/older copy .* can repeat a deletion/);
    expect(message).not.toMatch(/restore/);
  });
});

describe('the file', () => {
  const openAt = (path: string, extra: object = {}): RecoveryJournal => {
    const j = RecoveryJournal.open(path, { ...SCOPE, ...extra });
    open.push(j);
    return j;
  };

  it('belongs to one client and project', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    expect(await reasonOf(() => openAt(e.path, { project: 'blog' }))).toBe('scope_mismatch');
    expect(await reasonOf(() => openAt(e.path, { client: 'other' }))).toBe('scope_mismatch');
    const plan = { ...e.plan, project: 'blog' };
    expect(
      await reasonOf(() => e.run({ plan, approval: approve(plan, e.operationId, e.refs) })),
    ).toBe('scope_mismatch');
  });

  it('is private, complete from the start, and leaves nothing next to it', async () => {
    const dir = join(root, 'alone');
    mkdirSync(dir);
    const path = join(dir, 'journal.db');
    openAt(path).touch();
    expect(readdirSync(dir)).toEqual(['journal.db']);
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await reasonOf(() => openAt(join(dir, 'none.db'), { create: false }))).toBe(
      'journal_missing',
    );
    expect(await reasonOf(() => openAt(dir))).toBe('journal_permissions');
  });

  it('refuses a damaged, shortened, emptied or foreign file instead of starting over', async () => {
    const make = async (): Promise<string> => {
      const e = setup([step('a', 'repeat_is_safe'), step('b', 'repeat_is_safe')]);
      await e.start();
      e.journal.close();
      return e.path;
    };
    const damage: [string, (path: string) => void][] = [
      ['emptied', (p) => truncateSync(p, 0)],
      ['garbage', (p) => writeFileSync(p, randomBytes(8192))],
      ['shortened', (p) => truncateSync(p, statSync(p).size / 2)],
      [
        'foreign',
        (p) => {
          rmSync(p);
          new Database(p).exec('CREATE TABLE consent_meta (key TEXT)').close();
        },
      ],
      [
        'flipped',
        (p) => {
          const bytes = readFileSync(p);
          const at = bytes.indexOf('"state":"succeeded"');
          bytes.write('"state":"suceeeded"', at);
          writeFileSync(p, bytes);
        },
      ],
    ];
    for (const [name, harm] of damage) {
      const path = await make();
      harm(path);
      const size = statSync(path).size;
      expect([name, await reasonOf(() => openAt(path))]).toEqual([name, 'journal_corrupt']);
      expect(statSync(path).size).toBe(size); // evidence is left as it was
    }
  });

  it('is append-only and notices entries changed behind its back', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    await e.start();
    const raw = new Database(e.path);
    expect(() => raw.exec("UPDATE journal_entries SET body = '{}'")).toThrow(/append-only/);
    expect(() => raw.exec('DELETE FROM journal_entries')).toThrow(/append-only/);
    raw.exec('DROP TRIGGER journal_entries_no_delete');
    raw.exec('DELETE FROM journal_entries WHERE seq = (SELECT max(seq) FROM journal_entries)');
    raw.close();
    expect(await reasonOf(() => e.journal.verify())).toBe('journal_corrupt');
    expect(await reasonOf(() => openAt(e.path))).toBe('journal_corrupt');
  });

  it('read-only: full history, no writing', async () => {
    const e = setup([step('a', 'repeat_is_safe')]);
    await e.start();
    const before = readFileSync(e.path);
    const reader = RecoveryJournal.openReadOnly(e.path, SCOPE);
    open.push(reader);
    expect(reader.history()).toEqual(e.journal.history());
    expect(reader.history().map((h) => h.body.type)).toEqual([
      'operation_created',
      'approved',
      'lease_acquired',
      'step',
      'step',
      'lease_released',
    ]);
    expect(await reasonOf(() => reader.touch())).toBe('journal_io');
    expect(readFileSync(e.path).equals(before)).toBe(true);
  });
});

// The sources as plain JavaScript, so that a second, real process can run them on every supported
// Node version without a build.
function compileForNode(): string {
  const out = join(root, 'compiled');
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const require = createRequire(import.meta.url);
  const sources = ['errors', 'consent/canonical'].concat(
    readdirSync(join(src, 'recovery'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => `recovery/${f.slice(0, -3)}`),
  );
  for (const name of sources) {
    const js = ts
      .transpileModule(readFileSync(join(src, `${name}.ts`), 'utf8'), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          verbatimModuleSyntax: true,
        },
      })
      .outputText.replace(
        /from '(better-sqlite3|zod)'/g,
        (_, pkg: string) => `from ${JSON.stringify(pathToFileURL(require.resolve(pkg)).href)}`,
      );
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, `${name}.js`), js);
  }
  writeFileSync(join(out, 'package.json'), '{"type":"module"}');
  writeFileSync(
    join(out, 'worker.js'),
    `import { appendFileSync } from 'node:fs';
import { ProtectedIdentity, RecoveryJournal, runOperation } from './recovery/index.js';
const { path, effects, scope, leaseMs, when, ...start } = JSON.parse(process.argv[2]);
const hang = () => new Promise(() => setInterval(() => {}, 1000));
const journal = RecoveryJournal.open(path, scope);
try {
  const r = await runOperation({
    ...start, journal, leaseMs, personFields: ['customerId'],
    identities: {
      refs: start.refs,
      vault: {
        get: async () => new ProtectedIdentity({ customerId: 'synthetic' }),
        delete: async () => {},
        marks: async () => ['0'.repeat(64)],
      },
    },
    executors: {
      a: {
        account: async () => start.plan.steps[0].account,
        async execute() {
          if (when === 'before') { console.log('ready'); await hang(); }
          appendFileSync(effects, 'x');
          if (when === 'after') { console.log('ready'); await hang(); }
          await new Promise((r) => setTimeout(r, 300));
        },
      },
    },
  });
  console.log(r.status);
} catch (error) {
  console.log(error.reason ?? String(error));
}
journal.close();
`,
  );
  return join(out, 'worker.js');
}

describe('real processes', () => {
  let script: string | undefined;
  function worker(input: object): { child: ChildProcess; line: Promise<string> } {
    script ??= compileForNode();
    const child = spawn(process.execPath, [script, JSON.stringify(input)], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    children.push(child);
    const line = once(child.stdout, 'data').then(([d]) => String(d).trim());
    return { child, line };
  }
  function input(when: 'before' | 'after' | 'never', repeat: RepeatPolicy) {
    const path = newPath();
    const effects = `${path}.effects`;
    const plan = makePlan([step('a', repeat)]);
    const now = Date.now();
    const operationId = newOperationId();
    const ref = { id: randomBytes(16).toString('hex'), expiresAt: iso(now + HOUR) };
    const approval = approve(plan, operationId, { a: ref }, now - 1000);
    const start = { plan, approval, refs: { a: ref } };
    const count = (): number => (existsSync(effects) ? readFileSync(effects, 'utf8').length : 0);
    return { ...start, operationId, path, effects, scope: SCOPE, leaseMs: 60_000, when, count };
  }

  it.each([
    { when: 'before' as const, effects: 0, answer: 'present' as const, calls: 1 },
    { when: 'after' as const, effects: 1, answer: 'absent' as const, calls: 0 },
  ])('killed $when the effect: the next process asks first', async (c) => {
    const i = input(c.when, 'reconcile_first');
    const { child, line } = worker(i);
    expect(await line).toBe('ready');
    let ahead = 0;
    const now = (): Date => new Date(Date.now() + ahead);
    const journal = RecoveryJournal.open(i.path, { ...SCOPE, create: false, now });
    open.push(journal);
    expect(await reasonOf(() => journal.acquireLease(i.operationId))).toBe('lease_held');
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    expect(i.count()).toBe(c.effects);

    ahead = 61_000; // instead of waiting for the lease to end
    expect(journal.operation(i.operationId).steps[0]?.state).toBe('unknown');
    const a = new FakeStep();
    a.answer = c.answer;
    const vault = {
      get: () => Promise.resolve(new ProtectedIdentity({ customerId: SECRET_VALUE })),
      delete: () => Promise.resolve(),
      marks: () => Promise.resolve(['0'.repeat(64)]),
    };
    const { plan, approval } = i;
    const r = await runOperation({
      journal,
      plan,
      approval,
      executors: { a },
      identities: { vault },
      personFields: ['customerId'],
    });
    expect(r.status).toBe('complete');
    expect([a.probes, a.calls]).toEqual([1, c.calls]);
  });

  it('several processes started together: one operation, one effect', async () => {
    const i = input('never', 'person_decides');
    const lines = await Promise.all([1, 2, 3, 4].map(() => worker(i).line));
    expect(i.count()).toBe(1);
    // A late starter may find the operation finished; the others are refused.
    expect(lines).toContain('complete');
    expect(lines.filter((l) => l !== 'complete' && l !== 'lease_held')).toEqual([]);
    const journal = RecoveryJournal.openReadOnly(i.path, SCOPE);
    open.push(journal);
    expect(journal.operations()).toHaveLength(1);
  });
});

describe('database step', () => {
  const identity = { subject: '1' };
  const engine = (r: object): DatabaseEngine => ({
    lookupSubject: () => Promise.resolve({ id: '1' }),
    delete: () =>
      r instanceof Error ? Promise.reject(r) : Promise.resolve({ steps: [], ...r } as never),
  });
  const codeOf = async (p: Promise<unknown>): Promise<unknown> =>
    p.then(
      () => 'ok',
      (e: unknown) => (e instanceof EffectError ? `${e.effect}/${e.code}` : e),
    );

  it('does not call 0 rows or kept rows a success', async () => {
    const run = (r: object): Promise<unknown> =>
      codeOf(
        databaseExecutor({ database: engine(r), mode: 'delete', keyColumn: 'id', account }).execute(
          identity,
        ),
      );
    expect(await run({ subjectFound: true })).toBe('ok');
    expect(await run({})).toBe('unknown/subject_not_found');
    expect(await run({ subjectFound: false })).toBe('unknown/subject_not_found');
    expect(await run({ subjectFound: true, steps: [{ remaining: 2 }] })).toBe(
      'unknown/rows_remain',
    );
    expect(await run({ subjectFound: true, unverified: true })).toBe('unknown/commit_unknown');
  });

  it('only a lost answer to COMMIT is unknown; other errors of the engine are a rollback', async () => {
    const run = (error: Error): Promise<unknown> =>
      codeOf(
        databaseExecutor({
          database: engine(error),
          mode: 'delete',
          keyColumn: 'id',
          account,
        }).execute(identity),
      );
    expect(await run(new CommitUnknownError('the deletion'))).toBe('unknown/commit_unknown');
    expect(await run(new StonekeepError('DATABASE', 'lock timeout'))).toBe(
      'none/database_not_changed',
    );
    const foreign = new Error('not from the engine');
    expect(await run(foreign)).toBe(foreign);
  });

  it('a mistyped key goes to a person before anything runs, and no probe closes it', async () => {
    let deletes = 0;
    const database: DatabaseEngine = {
      lookupSubject: () => Promise.resolve(null),
      delete: () => {
        deletes += 1;
        return Promise.reject(new CommitUnknownError('the deletion'));
      },
    };
    const e = setup([step('postgres', 'reconcile_first')]);
    const remainingRows = (): Promise<number> => Promise.resolve(0);
    const executors = {
      postgres: databaseExecutor({
        database,
        mode: 'delete',
        keyColumn: 'id',
        account,
        remainingRows,
      }),
    };
    await e.run({ executors, identities: { vault: e.vault, refs: e.refs } });
    expect(deletes).toBe(0);
    const typo = { state: 'needs_review', code: 'subject_not_found' };
    expect((await e.ask({ executors })).steps[0]).toMatchObject(typo);
    e.settle('postgres', 'repeat');
    expect((await e.ask({ executors })).status).not.toBe('complete');
    // The corrected key is a new identity and needs a new approval.
    expect(await reasonOf(() => e.replace('postgres', e.vault.put(e.operationId)))).toBe(
      'unsettled_step',
    );
    e.settle('postgres', 'failed_no_effect');
    e.replace('postgres', e.vault.put(e.operationId));
    expect(await reasonOf(() => e.run({ executors }))).toBe('approval_void');
  });

  it('Postgres: a crash between COMMIT and the journal is settled by the subject row', async () => {
    const harness = await startHarness();
    try {
      const { pii } = loadEngineContext(CONNECTOR_YAML);
      const { config } = parseConnectorConfig(readFileSync(CONNECTOR_YAML, 'utf8'), CONNECTOR_YAML);
      for (const committed of [false, true]) {
        const url = await harness.newDatabase();
        await loadFixture(url);
        const database = new PostgresConnector({ config, url, pii });
        const rows = async (): Promise<number> =>
          (await sql(url, "SELECT 1 FROM users WHERE id::text = '1'")).length;
        const postgres = databaseExecutor({
          database,
          mode: 'delete',
          keyColumn: 'id',
          account,
          // Tables that hold the key itself; `order_items` can only be left when `orders` is.
          remainingRows: async (subject) =>
            (
              await sql(
                url,
                `SELECT 1 FROM users WHERE id::text = $1
                 UNION ALL SELECT 1 FROM addresses WHERE user_id::text = $1
                 UNION ALL SELECT 1 FROM orders WHERE user_id::text = $1`,
                [subject],
              )
            ).length,
        });
        let executions = 0;
        const counted: StepExecutor = {
          ...postgres,
          execute: (id) => {
            executions += 1;
            return postgres.execute(id);
          },
        };
        const dies: StepExecutor = {
          account,
          execute: async (id) => {
            if (committed) await counted.execute(id);
            throw new Error('process is dead');
          },
        };
        const e = setup([step('postgres', 'reconcile_first')]);
        const ref = e.vault.put(e.operationId, HOUR, '1');
        const refs = { postgres: ref };
        e.approval = approve(e.plan, e.operationId, refs);
        await e
          .run({
            journal: dieAfterWrites(e.journal, 3),
            executors: { postgres: dies },
            identities: { vault: e.vault, refs },
          })
          .catch(() => undefined);
        expect(await rows()).toBe(committed ? 0 : 1);
        e.clock.ms += 61_000;
        const r = await e.run({ executors: { postgres: counted } });
        expect(r.steps[0]).toMatchObject({ state: 'succeeded' });
        expect(executions).toBe(1);
        expect(await rows()).toBe(0);
      }
    } finally {
      await harness.stop();
    }
  }, 240_000);

  it('anonymize: an existing row proves nothing; delete: a missing one only with a count', async () => {
    const database = { ...engine({}), lookupSubject: () => Promise.resolve({ id: '1' }) };
    const probe = (mode: 'delete' | 'anonymize'): Promise<ProbeResult> | undefined =>
      databaseExecutor({ database, mode, keyColumn: 'id', account }).probe?.(identity);
    expect(await probe('delete')).toBe('present');
    expect(await probe('anonymize')).toBe('unknown');
    for (const [remainingRows, answer] of [
      [undefined, 'unknown'],
      [(): Promise<number> => Promise.resolve(1), 'unknown'],
      [(): Promise<number> => Promise.resolve(0), 'absent'],
    ] as const) {
      const gone = { ...database, lookupSubject: () => Promise.resolve(null) };
      const options = { database: gone, mode: 'delete', keyColumn: 'id', account } as const;
      const executor = databaseExecutor({
        ...options,
        ...(remainingRows ? { remainingRows } : {}),
      });
      expect(await executor.probe?.(identity)).toBe(answer);
    }
  });
});
