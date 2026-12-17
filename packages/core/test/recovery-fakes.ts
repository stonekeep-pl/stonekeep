/* eslint-disable @typescript-eslint/require-await -- the fakes implement async interfaces without awaiting */
/**
 * Fakes for the recovery tests. They model the failure modes of a real SaaS provider and of a local
 * database step. A mock never proves how a real provider behaves: it only shows that the recovery
 * logic does the right thing when a provider behaves like this.
 */
import { EffectError, type ProbeResult, type StepExecutor } from '../src/recovery/types.js';

/** Account mark that the fakes report and the plans of the tests expect. */
export const ACCOUNT = 'acct-synthetic';

export type Failure =
  /** Connection refused: nothing reached the provider. */
  | 'refused'
  /** The provider acted, the answer was lost (client timeout). */
  | 'timeout_after_effect'
  /** The provider answered 5xx and did not act. */
  | '5xx_no_effect'
  /** The provider answered 5xx but had acted. */
  | '5xx_with_effect'
  /** Never answers within the lease; the effect happens after the caller gave up. */
  | 'hang'
  /** Rate limited: the provider says explicitly that nothing was done. */
  | 'rate_limit'
  /** Expired credential: a person has to renew it. */
  | 'auth_expired';

export type ProbeFailure = 'unavailable' | 'wrong_project';

export interface ProviderCall {
  kind: 'execute' | 'probe';
  /** Fingerprint of the identity, never the value. */
  who: string;
  /** Whether the call changed the state of the provider. */
  hadEffect: boolean;
  outcome: string;
}

export interface MockProviderOptions {
  /** Failure per execute call (by index, 0 based); missing means success. */
  schedule?: readonly (Failure | undefined)[];
  /** Failure per probe call; missing means a truthful answer. */
  probeSchedule?: readonly (ProbeFailure | undefined)[];
  /** Whether the provider offers a probe at all. */
  withProbe?: boolean;
  /** Called while an execute is in flight (used to interleave workers). */
  onExecute?: () => void | Promise<void>;
}

/** Resolves when `release()` is called; used to hold an execute "hanging past the lease". */
export function gate(): { wait: Promise<void>; release: () => void } {
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  return { wait, release };
}

export class MockProvider implements StepExecutor {
  /** True while the person's data exists at the provider. */
  present: boolean;
  /** Number of erase calls that actually removed something. */
  effectiveErases = 0;
  /** Number of execute calls that reached the provider (all but refused connections). */
  get eraseCalls(): number {
    return this.log.filter((c) => c.kind === 'execute' && c.outcome !== 'refused').length;
  }
  readonly log: ProviderCall[] = [];
  account = (): Promise<string> => Promise.resolve(ACCOUNT);
  /** Held execute calls waiting for `releaseHung()`. */
  private hung: { gate: ReturnType<typeof gate> }[] = [];
  probe?: (identity: Readonly<Record<string, string>>) => Promise<ProbeResult>;

  constructor(
    private readonly options: MockProviderOptions = {},
    initiallyPresent = true,
  ) {
    this.present = initiallyPresent;
    if (options.withProbe !== false) {
      this.probe = (identity) => this.doProbe(identity);
    }
  }

  private erase(): boolean {
    if (!this.present) return false;
    this.present = false;
    this.effectiveErases += 1;
    return true;
  }

  async execute(identity: Readonly<Record<string, string>>): Promise<void> {
    const index = this.log.filter((c) => c.kind === 'execute').length;
    const who = fingerprint(identity);
    const failure = this.options.schedule?.[index];
    await this.options.onExecute?.();
    const record = (hadEffect: boolean, outcome: string): void => {
      this.log.push({ kind: 'execute', who, hadEffect, outcome });
    };
    switch (failure) {
      case undefined: {
        const effect = this.erase();
        record(effect, 'ok');
        return;
      }
      case 'refused':
        record(false, 'refused');
        // A refused connection is certain: the request never left.
        throw new EffectError('none', 'connection_refused');
      case 'timeout_after_effect': {
        const effect = this.erase();
        record(effect, 'timeout');
        // A bare error, not an EffectError: the caller cannot know what happened.
        throw new Error('ETIMEDOUT');
      }
      case '5xx_no_effect':
        record(false, '5xx');
        throw new Error('HTTP 503');
      case '5xx_with_effect': {
        const effect = this.erase();
        record(effect, '5xx');
        throw new Error('HTTP 502');
      }
      case 'rate_limit':
        record(false, 'rate_limit');
        throw new EffectError('none', 'rate_limited');
      case 'auth_expired':
        record(false, 'auth_expired');
        throw new EffectError('none', 'auth_expired');
      case 'hang': {
        const g = gate();
        this.hung.push({ gate: g });
        await g.wait;
        // The provider finishes the work after the caller has given up.
        const effect = this.erase();
        record(effect, 'late');
        return;
      }
    }
  }

  /** Lets hanging calls finish (their effect happens now). */
  releaseHung(): void {
    for (const h of this.hung) h.gate.release();
    this.hung = [];
  }

  get hungCount(): number {
    return this.hung.length;
  }

  private async doProbe(identity: Readonly<Record<string, string>>): Promise<ProbeResult> {
    const index = this.log.filter((c) => c.kind === 'probe').length;
    const who = fingerprint(identity);
    const failure = this.options.probeSchedule?.[index];
    if (failure === 'unavailable') {
      this.log.push({ kind: 'probe', who, hadEffect: false, outcome: 'unavailable' });
      return 'unknown';
    }
    if (failure === 'wrong_project') {
      // Answers about another project: "absent" is a lie for this one. The recovery code must not
      // take it for a truthful answer when the project does not match, which the fake signals by
      // throwing, as a real client checking the project id would.
      this.log.push({ kind: 'probe', who, hadEffect: false, outcome: 'wrong_project' });
      throw new Error('probe: project mismatch');
    }
    const result: ProbeResult = this.present ? 'present' : 'absent';
    this.log.push({ kind: 'probe', who, hadEffect: false, outcome: result });
    return result;
  }
}

/** Short stable tag of an identity so the log can tell calls apart without holding values. */
function fingerprint(identity: Readonly<Record<string, string>>): string {
  return `n${Object.keys(identity).length}`;
}

export interface MockDatabaseOptions {
  /** Crash (throw a simulated process death) right after COMMIT, before the journal is written. */
  crashAfterCommit?: boolean;
  /** Fail before COMMIT: nothing changed. */
  failBeforeCommit?: boolean;
  /** Runs at the moment of the simulated death (e.g. closes the journal so nothing more is written). */
  onCrash?: () => void;
}

export class SimulatedCrash extends Error {
  constructor() {
    super('simulated process death');
    this.name = 'SimulatedCrash';
  }
}

/**
 * A local database step. The deletion is one transaction, so after COMMIT the rows are gone for good.
 * `crashAfterCommit` makes the step die in the window between COMMIT and the journal write.
 */
export class MockDatabaseStep implements StepExecutor {
  rows = 1;
  account = (): Promise<string> => Promise.resolve(ACCOUNT);
  committedDeletes = 0;
  executeCalls = 0;
  private crashNext: boolean;
  private failNext: boolean;
  private readonly onCrash: (() => void) | undefined;
  probe?: (identity: Readonly<Record<string, string>>) => Promise<ProbeResult>;

  constructor(options: MockDatabaseOptions = {}, withProbe = true) {
    this.crashNext = options.crashAfterCommit === true;
    this.failNext = options.failBeforeCommit === true;
    this.onCrash = options.onCrash;
    if (withProbe) this.probe = async () => (this.rows > 0 ? 'present' : 'absent');
  }

  async execute(): Promise<void> {
    this.executeCalls += 1;
    if (this.failNext) {
      this.failNext = false;
      throw new EffectError('none', 'rolled_back');
    }
    if (this.rows > 0) {
      this.rows = 0;
      this.committedDeletes += 1;
    }
    if (this.crashNext) {
      this.crashNext = false;
      this.onCrash?.();
      throw new SimulatedCrash();
    }
  }
}

/** Deterministic clock the tests move by hand. */
export class FakeClock {
  constructor(private ms = Date.parse('2030-01-01T00:00:00.000Z')) {}
  now = (): Date => new Date(this.ms);
  iso = (): string => new Date(this.ms).toISOString();
  advance(ms: number): void {
    this.ms += ms;
  }
}

/** Canary values: they must never appear in a journal file, an error or a history entry. */
export const CANARY = {
  email: 'canary.person.7f3a@example.invalid',
  pesel: '44051401359',
  phone: '+48600700800',
  secret: 'sk_test_CANARY_9c1d2e3f_0123456789abcdef',
} as const;

export const CANARY_IDENTITY: Readonly<Record<string, string>> = {
  email: CANARY.email,
  pesel: CANARY.pesel,
  phone: CANARY.phone,
};
