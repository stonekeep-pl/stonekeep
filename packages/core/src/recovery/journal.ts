import { randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  rmSync,
  writeFileSync,
  type Stats,
} from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { canonicalJson, sha256Hex } from '../consent/canonical.js';
import {
  RecoveryError,
  approvalProblem,
  approvalSchema,
  approvedRefs,
  assertApproval,
  codeSchema,
  evidenceSchema,
  identityRefSchema,
  operationIdSchema,
  orderSteps,
  own,
  parseApproval,
  parseIdentityRefs,
  parseInput,
  planHash,
  planSchema,
  roleSchema,
  scopeNameSchema,
  validatePlan,
} from './plan.js';
import {
  EFFECT_CODES,
  MAX_APPROVAL_MS,
  STEP_STATES,
  type IdentityRef,
  type Lease,
  type OperationPlan,
  type PlanApproval,
  type PlanStep,
  type StepRecord,
  type StepState,
} from './types.js';

/*
 * The journal of deletions: a local SQLite file with append-only entries. The current state is
 * always computed from the entries, so the two cannot disagree.
 *
 * What it holds: random ids, hashes, step names, states, short codes, roles and references to
 * evidence. No secrets and no identifiers; those stay in the identity vault. While an operation is
 * unfinished, `journal_people` also holds keyed hashes of its identifiers, outside the history, so
 * that a second operation for the same person can be refused. They are deleted when it finishes.
 *
 * What it gives: intent is on disk before an effect starts, one worker at a time, and no worker
 * writes after it lost its lease. What it does not give: exactly-once. Between an effect in an
 * external system and the entry about it a crash is always possible, and a worker that was paused
 * after recording its intent can still send its request after another worker took over. The fence
 * protects this file, not the provider.
 *
 * The hash chain finds damage and careless edits. It is not signed: whoever may write the file can
 * also recompute it. An older copy of the file is valid too and knows nothing of what was done
 * since; nothing here can notice that. Workers must run on one machine, with the file on a local disk.
 */

const FORMAT = 'stonekeep-recovery-journal';
const FORMAT_VERSION = '1';
const GENESIS = '0'.repeat(64);
export const DEFAULT_LEASE_MS = 60_000;
/** Time servers correct a clock by seconds. Further back, no lease or deadline can be judged. */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

const SCHEMA = `
CREATE TABLE journal_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE journal_entries (
  seq          INTEGER PRIMARY KEY CHECK (seq >= 1),
  operation_id TEXT NOT NULL,
  at           TEXT NOT NULL,
  clock        TEXT,
  body         TEXT NOT NULL,
  prev_hash    TEXT NOT NULL,
  hash         TEXT NOT NULL UNIQUE
);
CREATE INDEX journal_entries_operation ON journal_entries (operation_id, seq);
CREATE TABLE journal_head (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  seq   INTEGER NOT NULL,
  hash  TEXT NOT NULL,
  clock TEXT NOT NULL
);
CREATE TABLE journal_people (
  mark         TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL
);
CREATE TRIGGER journal_meta_no_update BEFORE UPDATE ON journal_meta
BEGIN SELECT RAISE(ABORT, 'recovery journal scope is fixed'); END;
CREATE TRIGGER journal_meta_no_delete BEFORE DELETE ON journal_meta
BEGIN SELECT RAISE(ABORT, 'recovery journal scope is fixed'); END;
CREATE TRIGGER journal_entries_no_update BEFORE UPDATE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'recovery journal is append-only'); END;
CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON journal_entries
BEGIN SELECT RAISE(ABORT, 'recovery journal is append-only'); END;
CREATE TRIGGER journal_head_no_delete BEFORE DELETE ON journal_head
BEGIN SELECT RAISE(ABORT, 'recovery journal is append-only'); END;
`;

/** Who or what a step entry comes from. */
export const STEP_BASES = [
  /** The worker that runs the step. */
  'run',
  /** A step was `running` and its worker is gone. */
  'recovery',
  /** A read-only question to the provider. */
  'probe',
  /** A person's decision. */
  'person',
  /** A new reference to the identity was supplied. */
  'identity',
  /** Taken over from the operation that this one replaces. */
  'older_plan',
] as const;
export type StepBasis = (typeof STEP_BASES)[number];

/** Codes the journal gives a meaning to. */
export const CODES = {
  noOutcome: 'no_outcome',
  personAllowsRepeat: 'person_allows_repeat',
  olderSucceeded: 'older_plan_succeeded',
  olderUnknown: 'older_plan_unknown',
  olderReview: 'older_plan_needs_review',
} as const;

const STEP_CODES: ReadonlySet<string> = new Set([
  ...EFFECT_CODES,
  ...Object.values(CODES),
  'person_decides',
  ...['absent', 'present', 'unknown', 'unavailable', 'failed'].map((c) => `probe_${c}`),
  ...['missing', 'incomplete', 'expired', 'wrong_context', 'unreadable', 'unsupported_version'].map(
    (c) => `identity_${c}`,
  ),
]);
/** A closed list, so that no text from outside reaches the file. */
const stepCode = (code: string): string => (STEP_CODES.has(code) ? code : 'other');

const markSchema = z.string().regex(/^[0-9a-f]{64}$/);
const instant = z.string().datetime();
const fence = z.number().int().min(0);
const storedIdentitySchema = z
  .object({ ref: identityRefSchema, operationId: operationIdSchema })
  .strict();

const bodySchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('operation_created'),
      plan: planSchema,
      planHash: z.string(),
      identities: z.record(storedIdentitySchema),
      supersedes: operationIdSchema.optional(),
    })
    .strict(),
  z.object({ type: z.literal('approved'), approval: approvalSchema }).strict(),
  z
    .object({ type: z.literal('lease_acquired'), holder: z.string(), fence, expiresAt: instant })
    .strict(),
  z.object({ type: z.literal('lease_renewed'), fence, expiresAt: instant }).strict(),
  z
    .object({
      type: z.literal('lease_released'),
      fence,
      /** Set when a person released it because of a wrong clock. Time may go back here. */
      by: roleSchema.optional(),
      evidence: evidenceSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('step'),
      step: z.string(),
      state: z.enum(STEP_STATES),
      basis: z.enum(STEP_BASES),
      /** 0 for entries written when the operation was created. */
      fence,
      code: codeSchema.optional(),
      by: roleSchema.optional(),
      evidence: evidenceSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('identity_replaced'),
      step: z.string(),
      ref: identityRefSchema,
      fence,
      by: roleSchema,
      evidence: evidenceSchema,
    })
    .strict(),
  z.object({ type: z.literal('superseded'), by: operationIdSchema }).strict(),
]);
export type JournalBody = z.infer<typeof bodySchema>;

export interface JournalEntry {
  seq: number;
  operationId: string;
  /** Never earlier than the entry before, unless a person corrected the clock with this entry. */
  at: string;
  /** What the clock said, when it was behind `at`. */
  clock?: string;
  prevHash: string;
  hash: string;
  body: JournalBody;
}

/** A reference and the operation under which the vault stored it. */
export interface StoredIdentity {
  ref: IdentityRef;
  operationId: string;
}

export interface OperationState {
  operationId: string;
  plan: OperationPlan;
  planHash: string;
  createdAt: string;
  /** The latest approval. May have expired since. */
  approval: PlanApproval;
  identities: Readonly<Record<string, StoredIdentity>>;
  /** In an order that respects `after`. `running` without a live lease is shown as `unknown`. */
  steps: StepRecord[];
  /** Set while a worker holds the operation. */
  lease?: Lease;
  supersedes?: string;
  /** Set when a changed plan replaced this operation. It can be read but not run. */
  supersededBy?: string;
}

interface StepFold extends StepRecord {
  /** The last state other than `needs_review`: what is known about the effect itself. */
  before: StepState;
  beforeCode?: string;
  /**
   * The executor asked for a person about this identity: rows were kept, or the key was not found.
   * No later "absent" may close the step, because the same question already misled once.
   */
  reviewed: boolean;
}

/** A lease and the time of the entry that gave or renewed it. */
interface HeldLease extends Lease {
  since: string;
}

interface Fold {
  id: string;
  plan: OperationPlan;
  planHash: string;
  createdAt: string;
  approvals: PlanApproval[];
  identities: Record<string, StoredIdentity>;
  /** Every reference the operation ever had, also replaced ones. */
  refIds: Set<string>;
  steps: Map<string, StepFold>;
  lease?: HeldLease;
  fence: number;
  /** Approvals from before a person corrected the clock do not count. */
  approvedAfter?: string;
  supersedes?: string;
  supersededBy?: string;
}

export interface StartInput {
  plan: OperationPlan;
  /**
   * Names the operation: a fresh id from `newOperationId()` to start one, or an existing one to
   * continue it. The id comes first, because the vault binds stored identities to it and the
   * approver approves it.
   */
  approval: PlanApproval;
  /** References per step id. The journal never sees what they point to. */
  refs?: Readonly<Record<string, IdentityRef>>;
  /** The operation whose plan was changed and that this one replaces. */
  supersedes?: string;
}

export interface StepChange {
  step: string;
  state: StepState;
  basis: 'run' | 'probe' | 'person';
  code?: string;
  /** Role and reference; required for a person's decision. */
  by?: string;
  evidence?: string;
}

export interface JournalOptions {
  /** A journal belongs to one client and one project; opening it for another one fails. */
  client: string;
  project: string;
  now?: () => Date;
  /**
   * Create the file when it is missing (default). Pass false when resuming: a new, empty journal
   * would know nothing about what was already done.
   */
  create?: boolean;
  /** Longest validity of an approval. Can only be shorter than `MAX_APPROVAL_MS`, the default. */
  maxApprovalMs?: number;
  /** How long to wait for another process that is writing. */
  busyTimeoutMs?: number;
}

interface Scope {
  client: string;
  project: string;
}

export const newOperationId = (): string => randomUUID();

const refIds = (stored: Readonly<Record<string, StoredIdentity>>): Record<string, string> =>
  Object.fromEntries(Object.entries(stored).map(([step, v]) => [step, v.ref.id]));

const sameRefs = (
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean => canonicalJson(a) === canonicalJson(b);

const entryHash = (e: Omit<JournalEntry, 'hash' | 'body'>, body: string): string =>
  sha256Hex(
    canonicalJson({
      seq: e.seq,
      operationId: e.operationId,
      at: e.at,
      clock: e.clock ?? null,
      prevHash: e.prevHash,
      body,
    }),
  );

const corrupt = (detail: string): RecoveryError =>
  new RecoveryError(
    'journal_corrupt',
    `The recovery journal is damaged (${detail}). Keep the file. Neither an empty journal nor an ` +
      'older copy knows what was done since, and both can repeat a deletion: check every open step ' +
      'in the system itself before continuing',
  );

/** Turn SQLite and file errors into ours. Their messages can quote paths or values. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RecoveryError) throw error;
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code !== 'string' || !/^(?:SQLITE_[A-Z_]{2,40}|E[A-Z0-9]{2,15})$/.test(code))
      throw error;
    if (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'))
      throw new RecoveryError('journal_busy', 'Another process is writing the recovery journal');
    if (code.startsWith('SQLITE_CORRUPT') || code === 'SQLITE_NOTADB') throw corrupt(code);
    throw new RecoveryError('journal_io', `Cannot use the recovery journal (${code})`);
  }
}

const fileStats = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

function initialise(db: Database.Database, scope: Scope, clock: string): void {
  db.exec(SCHEMA);
  const meta = db.prepare('INSERT INTO journal_meta (key, value) VALUES (?, ?)');
  meta.run('format', FORMAT);
  meta.run('format_version', FORMAT_VERSION);
  meta.run('client', scope.client);
  meta.run('project', scope.project);
  db.prepare('INSERT INTO journal_head (id, seq, hash, clock) VALUES (1, 0, ?, ?)').run(
    GENESIS,
    clock,
  );
}

/**
 * Create the file complete or not at all. A half-made or empty file must never look like a journal
 * without history, also when two processes start together: the first one wins, the other opens it.
 */
function createFile(path: string, scope: Scope, clock: string): void {
  const memory = new Database(':memory:');
  let bytes: Buffer;
  try {
    initialise(memory, scope, clock);
    bytes = memory.serialize();
  } finally {
    memory.close();
  }
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      // Unlike a rename, a link never replaces a file that appeared meanwhile.
      linkSync(temp, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  } finally {
    rmSync(temp, { force: true });
  }
  if (process.platform === 'win32') return; // fsync of a directory fails there with EPERM
  const dir = openSync(dirname(path), 'r');
  try {
    fsyncSync(dir);
  } finally {
    closeSync(dir);
  }
}

interface Moment {
  /** For decisions; see `RecoveryJournal.now`. */
  now: Date;
  /** What the clock of the computer says. */
  raw: Date;
  /** `raw`, when it is behind `now`. */
  clock?: string;
}

type Append = (operationId: string, body: JournalBody) => void;

interface Row {
  seq: number;
  operation_id: string;
  at: string;
  clock: string | null;
  body: string;
  prev_hash: string;
  hash: string;
}

function toEntry(r: Row): JournalEntry {
  const base = {
    seq: r.seq,
    operationId: r.operation_id,
    at: r.at,
    ...(r.clock !== null ? { clock: r.clock } : {}),
    prevHash: r.prev_hash,
  };
  if (entryHash(base, r.body) !== r.hash) throw corrupt(`entry ${r.seq} was changed`);
  let json: unknown;
  try {
    json = JSON.parse(r.body);
  } catch {
    throw corrupt(`entry ${r.seq} is unreadable`);
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) throw corrupt(`entry ${r.seq} has an unknown form`);
  return { ...base, hash: r.hash, body: body.data };
}

function foldCreated(
  e: JournalEntry,
  b: Extract<JournalBody, { type: 'operation_created' }>,
): Fold {
  return {
    id: e.operationId,
    plan: b.plan,
    planHash: b.planHash,
    createdAt: e.at,
    approvals: [],
    identities: { ...b.identities },
    refIds: new Set(Object.values(b.identities).map((i) => i.ref.id)),
    steps: new Map(
      b.plan.steps.map((s) => [
        s.id,
        {
          step: s.id,
          state: 'pending',
          before: 'pending',
          reviewed: false,
          attempts: 0,
          updatedAt: e.at,
        },
      ]),
    ),
    fence: 0,
    ...(b.supersedes !== undefined ? { supersedes: b.supersedes } : {}),
  };
}

/** Current state of every operation, from the entries alone. */
function foldAll(entries: readonly JournalEntry[]): Map<string, Fold> {
  const out = new Map<string, Fold>();
  for (const e of entries) {
    const b = e.body;
    const op = out.get(e.operationId);
    if (b.type === 'operation_created') {
      if (op) throw corrupt(`entry ${e.seq} creates an operation twice`);
      out.set(e.operationId, foldCreated(e, b));
      continue;
    }
    if (!op) throw corrupt(`entry ${e.seq} belongs to no operation`);
    switch (b.type) {
      case 'approved':
        op.approvals.push(b.approval);
        break;
      case 'lease_acquired':
        op.fence = b.fence;
        op.lease = {
          operationId: op.id,
          holder: b.holder,
          fence: b.fence,
          expiresAt: b.expiresAt,
          since: e.at,
        };
        break;
      case 'lease_renewed':
        if (op.lease?.fence === b.fence)
          op.lease = { ...op.lease, expiresAt: b.expiresAt, since: e.at };
        break;
      case 'lease_released':
        if (op.lease?.fence === b.fence) delete op.lease;
        if (b.by !== undefined) op.approvedAfter = e.at;
        break;
      case 'identity_replaced': {
        op.identities[b.step] = { ref: b.ref, operationId: op.id };
        const s = op.steps.get(b.step);
        if (s) s.reviewed = false;
        op.refIds.add(b.ref.id);
        break;
      }
      case 'superseded':
        op.supersededBy = b.by;
        break;
      case 'step': {
        const s = op.steps.get(b.step);
        if (!s) throw corrupt(`entry ${e.seq} names an unknown step`);
        if (b.state === 'needs_review')
          s.reviewed ||=
            s.state === 'running' || b.code === 'subject_not_found' || b.code === CODES.olderReview;
        if (b.state === 'succeeded') s.reviewed = false;
        s.state = b.state;
        s.updatedAt = e.at;
        if (b.state === 'running') s.attempts += 1;
        if (b.code !== undefined) s.code = b.code;
        else delete s.code;
        // The attempt behind it was made under the older plan.
        if (b.code === CODES.olderReview) s.before = 'running';
        if (b.state !== 'needs_review') {
          s.before = b.state;
          if (b.code !== undefined) s.beforeCode = b.code;
          else delete s.beforeCode;
        }
        break;
      }
    }
  }
  return out;
}

/** Which states may follow which, per origin of the entry. Everything else is refused. */
const TRANSITIONS: Record<StepChange['basis'], Partial<Record<StepState, readonly StepState[]>>> = {
  run: {
    pending: ['running', 'needs_review'],
    failed_no_effect: ['running', 'needs_review'],
    unknown: ['running', 'needs_review'],
    running: ['succeeded', 'failed_no_effect', 'unknown', 'needs_review'],
  },
  probe: {
    unknown: ['succeeded', 'failed_no_effect', 'unknown', 'needs_review'],
    needs_review: ['succeeded', 'failed_no_effect', 'needs_review'],
  },
  person: {
    // A person may have removed the data by hand, so `succeeded` is possible from any open state.
    // `cancelled` also needs that the step was never attempted; see `recordStep`.
    pending: ['succeeded', 'cancelled'],
    failed_no_effect: ['succeeded', 'cancelled'],
    unknown: ['succeeded', 'failed_no_effect', 'unknown'],
    needs_review: ['succeeded', 'failed_no_effect', 'unknown', 'cancelled'],
  },
};

export class RecoveryJournal {
  readonly client: string;
  readonly project: string;
  private readonly db: Database.Database;
  private readonly clock: () => Date;
  private readonly maxApprovalMs: number;

  private constructor(
    db: Database.Database,
    options: Scope & Pick<JournalOptions, 'now' | 'maxApprovalMs'>,
  ) {
    this.db = db;
    this.client = options.client;
    this.project = options.project;
    this.clock = options.now ?? (() => new Date());
    this.maxApprovalMs = options.maxApprovalMs ?? MAX_APPROVAL_MS;
    if (!(this.maxApprovalMs > 0 && this.maxApprovalMs <= MAX_APPROVAL_MS))
      throw new RecoveryError('invalid_input', 'maxApprovalMs can only shorten the 72 hours');
  }

  /** Open the journal of one client and project. `:memory:` is for tests only. */
  static open(path: string, options: JournalOptions): RecoveryJournal {
    return RecoveryJournal.openFile(path, options, false);
  }

  /** For reports and dry runs: the file must exist and is never changed. */
  static openReadOnly(path: string, options: Omit<JournalOptions, 'create'>): RecoveryJournal {
    return RecoveryJournal.openFile(path, { ...options, create: false }, true);
  }

  private static openFile(
    path: string,
    options: JournalOptions,
    readonly: boolean,
  ): RecoveryJournal {
    const scope: Scope = {
      client: parseInput(scopeNameSchema, options.client, 'client name'),
      project: parseInput(scopeNameSchema, options.project, 'project name'),
    };
    const clock = (options.now?.() ?? new Date()).toISOString();
    const inMemory = path === ':memory:';
    return guard(() => {
      if (!inMemory) {
        if (!fileStats(path)) {
          if (options.create === false)
            throw new RecoveryError(
              'journal_missing',
              'There is no recovery journal at this path; without it nothing is known about earlier runs',
            );
          createFile(path, scope, clock);
        }
        const stats = fileStats(path);
        if (!stats?.isFile())
          throw new RecoveryError(
            'journal_permissions',
            'The recovery journal is not a plain file',
          );
        // SQLite takes an empty file for a new database. Here it is a journal that lost its content.
        if (stats.size === 0) throw corrupt('the file is empty');
        // Windows has no such bits; there the rights of the directory apply.
        if (process.platform !== 'win32' && (stats.mode & 0o022) !== 0)
          throw new RecoveryError(
            'journal_permissions',
            'Other users can write to the recovery journal; run chmod 600 on it',
          );
      }
      const db = new Database(path, {
        readonly,
        fileMustExist: !inMemory,
        timeout: options.busyTimeoutMs ?? 5000,
      });
      try {
        if (inMemory) initialise(db, scope, clock);
        const journal = new RecoveryJournal(db, {
          ...scope,
          ...(options.now ? { now: options.now } : {}),
          ...(options.maxApprovalMs !== undefined ? { maxApprovalMs: options.maxApprovalMs } : {}),
        });
        journal.check();
        if (!readonly) {
          // One file without -wal next to it, and a commit that survives a power cut: an intent
          // that disappears would allow the effect to be repeated.
          db.pragma('journal_mode = DELETE');
          db.pragma('synchronous = EXTRA');
          // Overwrite the hashes of a finished operation instead of only unlinking them.
          db.pragma('secure_delete = ON');
        }
        return journal;
      } catch (error) {
        db.close();
        throw error;
      }
    });
  }

  /** The same open file with another clock. */
  withClock(now: () => Date): RecoveryJournal {
    const { client, project, maxApprovalMs } = this;
    return new RecoveryJournal(this.db, { client, project, maxApprovalMs, now });
  }

  private check(): void {
    const tables = this.db
      .prepare<[], { n: number }>(
        `SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'
            AND name IN ('journal_meta', 'journal_entries', 'journal_head', 'journal_people')`,
      )
      .get();
    const meta = new Map(
      tables?.n === 4
        ? this.db
            .prepare<[], { key: string; value: string }>('SELECT key, value FROM journal_meta')
            .all()
            .map((r) => [r.key, r.value])
        : [],
    );
    if (meta.get('format') !== FORMAT)
      throw corrupt('the file is a database, but not a recovery journal');
    if (meta.get('format_version') !== FORMAT_VERSION)
      throw new RecoveryError(
        'journal_io',
        'The recovery journal was written by another version of Stonekeep',
      );
    if (meta.get('client') !== this.client || meta.get('project') !== this.project)
      throw new RecoveryError(
        'scope_mismatch',
        'This recovery journal belongs to another client or project; use a separate file for each',
      );
    if (this.db.pragma('quick_check(1)', { simple: true }) !== 'ok')
      throw corrupt('SQLite integrity check failed');
    this.verify();
  }

  /** Check the whole chain, the head and that every entry can be read. Throws when damaged. */
  verify(): { entries: number } {
    return guard(() =>
      this.db.transaction(() => {
        const entries = this.read();
        let prev = GENESIS;
        let at = '';
        entries.forEach((e, i) => {
          const corrected = e.body.type === 'lease_released' && e.body.by !== undefined;
          if (e.seq !== i + 1 || e.prevHash !== prev || (e.at < at && !corrected))
            throw corrupt(`entry ${i + 1} is missing or out of order`);
          prev = e.hash;
          at = e.at;
        });
        const head = this.head();
        if (head.seq !== entries.length || head.hash !== prev)
          throw corrupt('the newest entries are missing');
        foldAll(entries);
        return { entries: entries.length };
      })(),
    );
  }

  private head(): { seq: number; hash: string; clock: string } {
    const head = this.db
      .prepare<[], { seq: number; hash: string; clock: string }>(
        'SELECT seq, hash, clock FROM journal_head WHERE id = 1',
      )
      .get();
    if (!head || Number.isNaN(Date.parse(head.clock))) throw corrupt('the head is missing');
    return head;
  }

  private read(operationId?: string): JournalEntry[] {
    const rows =
      operationId === undefined
        ? this.db.prepare<[], Row>('SELECT * FROM journal_entries ORDER BY seq').all()
        : this.db
            .prepare<[string], Row>(
              'SELECT * FROM journal_entries WHERE operation_id = ? ORDER BY seq',
            )
            .all(operationId);
    return rows.map(toEntry);
  }

  /**
   * Time for all decisions: never earlier than what this file has already seen. Moving the clock
   * back therefore does not revive an expired approval, lease or identity. After a clock was far
   * ahead and has been put right, nothing runs until a person confirms that (`releaseByPerson`).
   */
  now(): Date {
    return guard(() => this.effectiveNow().now);
  }

  private effectiveNow(): Moment {
    const clock = this.clock();
    const seen = new Date(this.head().clock);
    return clock.getTime() >= seen.getTime()
      ? { now: clock, raw: clock }
      : { now: seen, raw: clock, clock: clock.toISOString() };
  }

  private write<T>(
    fn: (now: Date, append: Append, moment: Moment) => T,
    options: { correctClock?: boolean } = {},
  ): T {
    return guard(() =>
      this.db
        .transaction(() => {
          const moment = this.effectiveNow();
          const { now, clock } = options.correctClock
            ? { now: moment.raw, clock: undefined }
            : moment;
          const at = now.toISOString();
          this.db.prepare('UPDATE journal_head SET clock = ? WHERE id = 1').run(at);
          const append = (operationId: string, body: JournalBody): void => {
            const head = this.head();
            const entry = {
              seq: head.seq + 1,
              operationId,
              at,
              ...(clock !== undefined ? { clock } : {}),
              prevHash: head.hash,
            };
            const json = canonicalJson(body);
            const hash = entryHash(entry, json);
            this.db
              .prepare(
                `INSERT INTO journal_entries (seq, operation_id, at, clock, body, prev_hash, hash)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
              )
              .run(entry.seq, operationId, at, clock ?? null, json, head.hash, hash);
            this.db
              .prepare('UPDATE journal_head SET seq = ?, hash = ? WHERE id = 1')
              .run(entry.seq, hash);
          };
          return fn(now, append, moment);
        })
        // Take the write lock first, so that what is read here cannot change before the write.
        .immediate(),
    );
  }

  /** Remember the current time, so that a refusal that writes nothing else still counts. */
  touch(): void {
    this.write(() => undefined);
  }

  // ------------------------------------------------------------------ reading

  /** Every entry, oldest first. Nothing is ever left out or shortened. */
  history(operationId?: string): JournalEntry[] {
    return guard(() => this.read(operationId));
  }

  operations(): OperationState[] {
    return guard(() => {
      const moment = this.effectiveNow();
      return [...foldAll(this.read()).values()].map((f) => publicState(f, moment));
    });
  }

  operation(operationId: string): OperationState {
    return guard(() => publicState(this.load(operationId), this.effectiveNow()));
  }

  private load(operationId: string): Fold {
    const op = foldAll(this.read(operationId)).get(operationId);
    if (!op) throw notFound();
    return op;
  }

  // --------------------------------------------------------------- operations

  /**
   * Start the operation named by the approval, or find it to continue. In one transaction, so two
   * processes that start it together end up with one operation.
   *
   * - Same plan: the operation continues. A new approval of it is recorded.
   * - Changed plan: the old approval is void. A new operation with its own id and approval replaces
   *   the old one (`supersedes`). What the old one did is not trusted under the new plan: its
   *   finished and unclear steps start as `unknown` and follow their repeat policy. An unclear step
   *   can only be taken over unchanged: in another account, or about another person, the answer
   *   "absent" would say nothing about the attempt that was made.
   */
  start(input: StartInput): { operationId: string; created: boolean } {
    const plan = validatePlan(input.plan);
    if (plan.client !== this.client || plan.project !== this.project)
      throw new RecoveryError(
        'scope_mismatch',
        'The plan is for another client or project than this recovery journal',
      );
    const hash = planHash(plan);
    const approval = parseApproval(input.approval);
    const refs = parseIdentityRefs(input.refs ?? {}, plan);
    if (input.supersedes !== undefined)
      parseInput(operationIdSchema, input.supersedes, 'id of the replaced operation');
    this.touch();

    return this.write((now, append, moment) => {
      assertClock(moment);
      const all = foldAll(this.read());
      const id = approval.operationId;
      const existing = all.get(id);
      if (existing) {
        this.continueOperation(existing, { hash, approval, refs, now }, append);
        return { operationId: id, created: false };
      }
      assertApproval(hash, approval, now, this.maxApprovalMs);
      const replaces = replacedOperation(all, input.supersedes, hash, refs);

      const identities: Record<string, StoredIdentity> = {};
      for (const step of plan.steps) {
        const given = own(refs, step.id);
        const old = own(replaces?.identities ?? {}, step.id);
        // The vault binds an identity to the operation it was stored for.
        const owner = Object.values(replaces?.identities ?? {}).find((o) => o.ref.id === given?.id);
        if (given) identities[step.id] = owner ?? { ref: given, operationId: id };
        else if (old) identities[step.id] = old;
      }
      if (!sameRefs(approval.identityRefs, refIds(identities))) throw voidApproval();
      append(id, {
        type: 'operation_created',
        plan: { ...plan, steps: plan.steps.map((s) => ({ ...s, after: [...s.after] })) },
        planHash: hash,
        identities,
        ...(replaces ? { supersedes: replaces.id } : {}),
      });
      append(id, { type: 'approved', approval });
      if (replaces) {
        assertFree(replaces, moment);
        for (const s of carriedSteps(replaces, { plan, identities }))
          append(id, { type: 'step', basis: 'older_plan', fence: 0, ...s });
        append(replaces.id, { type: 'superseded', by: id });
        this.db
          .prepare('UPDATE journal_people SET operation_id = ? WHERE operation_id = ?')
          .run(id, replaces.id);
      }
      return { operationId: id, created: true };
    });
  }

  private continueOperation(
    op: Fold,
    given: {
      hash: string;
      approval: PlanApproval;
      refs: Readonly<Record<string, IdentityRef>>;
      now: Date;
    },
    append: Append,
  ): void {
    const { hash, approval, refs, now } = given;
    assertNotSuperseded(op);
    if (op.planHash !== hash) {
      assertApproval(hash, approval, now, this.maxApprovalMs);
      throw new RecoveryError(
        'plan_changed',
        'This operation was started with another plan; start a new operation that replaces it',
      );
    }
    if (Object.keys(refs).length > 0 && !sameRefs(refIds(op.identities), approvedRefs(refs)))
      throw new RecoveryError(
        'identity_changed',
        'The identity references differ from those of the operation; replace them explicitly',
      );
    // A finished operation runs nothing, so it needs no valid approval.
    if ([...op.steps.values()].every((s) => isFinal(s.state))) return;
    assertApproval(hash, approval, now, this.maxApprovalMs);
    if (!covers(op, approval)) throw voidApproval();
    if (!op.approvals.some((a) => canonicalJson(a) === canonicalJson(approval)))
      append(op.id, { type: 'approved', approval });
  }

  // -------------------------------------------------------------------- lease

  /**
   * Become the only worker of an operation. Refused while another lease is live, and when the clock
   * is far behind a lease or the journal: then nobody can tell whether the other worker is alive.
   * Steps that the last worker left as `running` become `unknown` in the same transaction.
   */
  acquireLease(operationId: string, options: { holder?: string; ttlMs?: number } = {}): Lease {
    const ttlMs = leaseTime(options.ttlMs);
    // Random, because a host or user name can point to a person.
    const holder = parseInput(codeSchema, options.holder ?? `worker-${randomUUID()}`, 'holder');
    return this.write((now, append, moment) => {
      const op = this.load(operationId);
      assertNotSuperseded(op);
      assertFree(op, moment);
      assertClock(moment);
      const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
      const next = op.fence + 1;
      append(operationId, { type: 'lease_acquired', holder, fence: next, expiresAt });
      for (const s of op.steps.values())
        if (s.state === 'running')
          append(operationId, {
            type: 'step',
            step: s.step,
            state: 'unknown',
            basis: 'recovery',
            fence: next,
            code: CODES.noOutcome,
          });
      return { operationId, holder, fence: next, expiresAt };
    });
  }

  /** Fails once the lease has expired, even if nobody else took it. */
  renewLease(lease: Lease, ttlMs?: number): Lease {
    const ttl = leaseTime(ttlMs);
    return this.write((now, append, moment) => {
      assertLease(this.load(lease.operationId), lease, moment);
      const expiresAt = new Date(now.getTime() + ttl).toISOString();
      append(lease.operationId, { type: 'lease_renewed', fence: lease.fence, expiresAt });
      return { ...lease, expiresAt };
    });
  }

  releaseLease(lease: Lease): void {
    this.write((_now, append, moment) => {
      assertLease(this.load(lease.operationId), lease, moment);
      append(lease.operationId, { type: 'lease_released', fence: lease.fence });
    });
  }

  /**
   * A person confirms that the clock was ahead and is right now, and that no worker of this
   * operation is alive. Ends its lease and sets the time of the journal back to the clock. Only for
   * that case: an ordinary lease ends by itself. The operation must be approved again.
   */
  releaseByPerson(operationId: string, decision: { by: string; evidence: string }): void {
    const by = parseInput(roleSchema, decision.by, 'role (by)');
    const evidence = parseInput(evidenceSchema, decision.evidence, 'reference to evidence');
    this.write(
      (_now, append, moment) => {
        const op = this.load(operationId);
        if (!isBehind(moment) && !(op.lease && startsLater(op.lease, moment)))
          throw new RecoveryError(
            'transition_refused',
            'The clock agrees with the journal; a lease ends by itself',
          );
        append(operationId, { type: 'lease_released', fence: op.fence, by, evidence });
      },
      { correctClock: true },
    );
  }

  /**
   * Note whom an operation is about, as keyed hashes from the vault. Refused when another
   * unfinished operation has one of them: the outcome of that one may still be unknown.
   */
  claimPerson(lease: Lease, marks: readonly string[]): void {
    const checked = parseInput(z.array(markSchema), marks, 'marks');
    this.write((_now, _append, moment) => {
      assertLease(this.load(lease.operationId), lease, moment);
      const find = this.db.prepare<[string], { operation_id: string }>(
        'SELECT operation_id FROM journal_people WHERE mark = ?',
      );
      const add = this.db.prepare(
        'INSERT OR IGNORE INTO journal_people (mark, operation_id) VALUES (?, ?)',
      );
      for (const mark of checked) {
        const other = find.get(mark)?.operation_id;
        if (other !== undefined && other !== lease.operationId)
          throw new RecoveryError(
            'person_busy',
            `Operation ${other} for the same person is not finished; finish or replace it first`,
          );
        add.run(mark, lease.operationId);
      }
    });
  }

  // -------------------------------------------------------------------- steps

  /**
   * Record a change of one step. The lease, the order of steps, the approval and the repeat policy
   * are checked here, in the transaction that writes, not only by the caller.
   */
  recordStep(lease: Lease, change: StepChange): void {
    const code = change.code === undefined ? undefined : stepCode(change.code);
    const person =
      change.basis === 'person'
        ? {
            by: parseInput(roleSchema, change.by, 'role (by)'),
            evidence: parseInput(evidenceSchema, change.evidence, 'reference to evidence'),
          }
        : {};
    this.write((now, append, moment) => {
      const op = this.load(lease.operationId);
      assertLease(op, lease, moment);
      const step = op.plan.steps.find((s) => s.id === change.step);
      const current = op.steps.get(change.step);
      if (!step || !current)
        throw new RecoveryError('invalid_input', 'The plan has no step with this id');
      const allowed =
        (TRANSITIONS[change.basis][current.state]?.includes(change.state) ?? false) &&
        (change.basis !== 'probe' || canProbe(current)) &&
        // An attempt has to be accounted for, so giving up is possible only before the first one.
        (change.state !== 'cancelled' || (current.attempts === 0 && !isUnclear(current))) &&
        // The next run would repeat it, which only a person may decide here.
        !(
          change.basis === 'probe' &&
          change.state === 'failed_no_effect' &&
          step.repeat === 'person_decides'
        ) &&
        // Only a person can allow a repeat, and that is all `unknown` from a person means.
        (change.basis === 'person' && change.state === 'unknown') ===
          (code === CODES.personAllowsRepeat);
      if (!allowed) throw refusedTransition(step.id, current.state, change.state);
      if (change.state === 'running') assertMayRun(op, step, current, now, this.maxApprovalMs);
      if (change.basis === 'probe') assertIdentitiesApproved(op);
      append(op.id, {
        type: 'step',
        step: step.id,
        state: change.state,
        basis: change.basis,
        fence: lease.fence,
        ...(code !== undefined ? { code } : {}),
        ...person,
      });
      const open = [...op.steps.values()].some((s) => s !== current && !isFinal(s.state));
      if (isFinal(change.state) && !open)
        this.db.prepare('DELETE FROM journal_people WHERE operation_id = ?').run(op.id);
    });
  }

  /**
   * Point a step to a newly stored identity. A step that waits for a person only because its
   * identity was missing or not found goes back to what was known about it before. The approval did
   * not cover the new identity, so the operation needs a new one before anything runs or is asked.
   *
   * Refused while an attempt with the old identity has no known outcome: an answer about the new
   * one would close it, and the old one would stay at the provider unnoticed.
   */
  replaceIdentity(
    lease: Lease,
    input: { step: string; ref: IdentityRef; by: string; evidence: string },
  ): void {
    const ref = parseInput(identityRefSchema, input.ref, 'identity reference');
    const by = parseInput(roleSchema, input.by, 'role (by)');
    const evidence = parseInput(evidenceSchema, input.evidence, 'reference to evidence');
    this.write((_now, append, moment) => {
      const all = foldAll(this.read());
      const op = all.get(lease.operationId);
      if (!op) throw notFound();
      assertLease(op, lease, moment);
      const s = op.steps.get(input.step);
      if (!s) throw new RecoveryError('invalid_input', 'The plan has no step with this id');
      if (isFinal(s.state) || s.state === 'running')
        throw new RecoveryError(
          'transition_refused',
          'The identity of a running or finished step cannot be replaced',
        );
      if (isUnclear(s))
        throw new RecoveryError(
          'unsettled_step',
          `The outcome of step "${s.step}" with the old identity is not known; a person must settle it first`,
        );
      for (const other of all.values())
        if (other !== op && other.refIds.has(ref.id)) throw foreignRef();
      append(op.id, {
        type: 'identity_replaced',
        step: s.step,
        ref,
        fence: lease.fence,
        by,
        evidence,
      });
      if (
        s.state === 'needs_review' &&
        (s.code?.startsWith('identity_') === true || s.code === 'subject_not_found')
      )
        append(op.id, {
          type: 'step',
          step: s.step,
          state: s.before,
          basis: 'identity',
          fence: lease.fence,
          ...(s.beforeCode !== undefined ? { code: s.beforeCode } : {}),
        });
    });
  }

  /** Whether a probe may still settle a step. See `canProbe`. */
  mayProbe(operationId: string, step: string): boolean {
    const s = guard(() => this.load(operationId)).steps.get(step);
    return s !== undefined && canProbe(s);
  }

  /** Throws unless an approval, even an expired one, covers the current identities. */
  assertIdentitiesApproved(operationId: string): void {
    guard(() => assertIdentitiesApproved(this.load(operationId)));
  }

  close(): void {
    this.db.close();
  }
}

// ------------------------------------------------------------------- helpers

function leaseTime(ttlMs: number = DEFAULT_LEASE_MS): number {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 24 * 3600 * 1000)
    throw new RecoveryError('invalid_input', 'A lease lasts from 1 ms to 24 hours');
  return ttlMs;
}

const notFound = (): RecoveryError =>
  new RecoveryError('operation_not_found', 'The journal has no operation with this id');

const foreignRef = (): RecoveryError =>
  new RecoveryError(
    'identity_changed',
    'These identity references already belong to another operation; continue or replace that one',
  );

const clockBehind = (): RecoveryError =>
  new RecoveryError(
    'clock_behind',
    'The clock is far behind the journal. Correct the clock; if it was ahead before, a person has to release the operation',
  );

const isBehind = (m: Moment): boolean => m.now.getTime() - m.raw.getTime() > CLOCK_TOLERANCE_MS;

/** A lease given by a clock that was ahead. It could last for years, and proves nothing. */
const startsLater = (lease: HeldLease, m: Moment): boolean =>
  Date.parse(lease.since) - m.raw.getTime() > CLOCK_TOLERANCE_MS;

const isLive = (lease: HeldLease | undefined, m: Moment): lease is HeldLease =>
  lease !== undefined && !startsLater(lease, m) && m.now.getTime() < Date.parse(lease.expiresAt);

function assertClock(m: Moment): void {
  if (isBehind(m)) throw clockBehind();
}

function assertFree(op: Fold, m: Moment): void {
  if (op.lease && startsLater(op.lease, m)) throw clockBehind();
  if (isLive(op.lease, m))
    throw new RecoveryError('lease_held', 'Another worker is running this operation');
}

/** Nothing will change the step any more. */
export const isFinal = (state: StepState): boolean =>
  state === 'succeeded' || state === 'cancelled';

/** An attempt was made and nobody knows what it did. */
const isUnclear = (s: StepFold): boolean => s.before === 'unknown' || s.before === 'running';

/**
 * A probe answers for an attempt with an unknown outcome and for nothing else: not for a step that
 * never ran, and not after the executor itself asked for a person.
 */
const canProbe = (s: StepFold): boolean =>
  !s.reviewed && s.before === 'unknown' && (s.state === 'unknown' || s.state === 'needs_review');

function assertNotSuperseded(op: Fold): void {
  if (op.supersededBy !== undefined)
    throw new RecoveryError(
      'operation_superseded',
      'A changed plan replaced this operation; continue the newer one',
    );
}

function assertLease(op: Fold, lease: Lease, m: Moment): void {
  if (op.lease?.fence !== lease.fence || op.lease.holder !== lease.holder || !isLive(op.lease, m))
    throw new RecoveryError(
      'lease_lost',
      'The lease of this worker has ended; nothing was written to the journal',
    );
}

const refusedTransition = (step: string, from: StepState, to: StepState): RecoveryError =>
  new RecoveryError(
    'transition_refused',
    `Step "${step}" cannot go from ${from} to ${to} in this way`,
  );

const voidApproval = (): RecoveryError =>
  new RecoveryError(
    'approval_void',
    'The approval does not cover the current identity references, or is older than a correction of the clock; approve the operation again',
  );

const covers = (op: Fold, a: PlanApproval): boolean =>
  sameRefs(a.identityRefs, refIds(op.identities)) &&
  (op.approvedAfter === undefined || Date.parse(a.approvedAt) >= Date.parse(op.approvedAfter));

/** Also for questions: a wrong identity gives a wrong answer. The time of approval is no matter. */
function assertIdentitiesApproved(op: Fold): void {
  const refs = refIds(op.identities);
  if (!op.approvals.some((a) => sameRefs(a.identityRefs, refs))) throw voidApproval();
}

function assertMayRun(
  op: Fold,
  step: PlanStep,
  current: StepFold,
  now: Date,
  maxApprovalMs: number,
): void {
  if (
    current.state === 'unknown' &&
    step.repeat !== 'repeat_is_safe' &&
    current.code !== CODES.personAllowsRepeat
  )
    throw refusedTransition(step.id, 'unknown', 'running');
  if (step.after.some((a) => op.steps.get(a)?.state !== 'succeeded'))
    throw new RecoveryError(
      'transition_refused',
      `Step "${step.id}" must wait for an earlier step to succeed`,
    );
  const valid = op.approvals.filter((a) => covers(op, a));
  const last = valid.at(-1);
  if (!last) throw voidApproval();
  if (!valid.some((a) => approvalProblem(op.planHash, a, now, maxApprovalMs) === null))
    assertApproval(op.planHash, last, now, maxApprovalMs);
}

/** The operation that a new one replaces. Refuses to start a second one for the same identities. */
function replacedOperation(
  all: ReadonlyMap<string, Fold>,
  supersedes: string | undefined,
  hash: string,
  refs: Readonly<Record<string, IdentityRef>>,
): Fold | undefined {
  const old = supersedes === undefined ? undefined : all.get(supersedes);
  if (supersedes !== undefined && !old)
    throw new RecoveryError('operation_not_found', 'The journal has no operation to replace');
  if (old) assertNotSuperseded(old);
  if (old?.planHash === hash)
    throw new RecoveryError('invalid_input', 'The plan did not change; continue the operation');
  // References are inherited along a chain of replaced operations.
  const chain = new Set<Fold>();
  for (let o = old; o; o = o.supersedes === undefined ? undefined : all.get(o.supersedes))
    chain.add(o);
  const ids = Object.values(refs).map((r) => r.id);
  for (const o of all.values())
    if (!chain.has(o) && ids.some((id) => o.refIds.has(id))) throw foreignRef();
  return old;
}

/**
 * Everything that decides where a step acts, on whom and how. Built from the whole plan and the
 * whole step, so that a field added later is compared too.
 */
function stepFingerprint(op: Pick<Fold, 'plan' | 'identities'>, id: string): string | undefined {
  const { steps, ...plan } = op.plan;
  const step = steps.find((s) => s.id === id);
  return step && sha256Hex(canonicalJson({ plan, step, ref: own(op.identities, id) ?? null }));
}

/** Steps of the replaced operation that cannot start from zero under the new plan. */
function carriedSteps(
  old: Fold,
  next: Pick<Fold, 'plan' | 'identities'>,
): { step: string; state: StepState; code: string }[] {
  const out: { step: string; state: StepState; code: string }[] = [];
  for (const s of old.steps.values()) {
    const done = s.state === 'succeeded';
    const unclear = !done && isUnclear(s);
    if (!done && !unclear) continue;
    if (unclear && stepFingerprint(old, s.step) !== stepFingerprint(next, s.step))
      throw new RecoveryError(
        'unsettled_step',
        `The outcome of step "${s.step}" is not known and the new plan changes where, on whom or how it acts; a person must settle it first`,
      );
    const kept =
      next.plan.steps.some((p) => p.id === s.step) &&
      own(next.identities, s.step)?.ref.id === own(old.identities, s.step)?.ref.id;
    if (!kept) continue;
    // `succeeded` was true for the old configuration. Under the new one (another account, more
    // tables) it is only a good reason to ask before doing anything.
    if (done) out.push({ step: s.step, state: 'unknown', code: CODES.olderSucceeded });
    else if (s.reviewed) out.push({ step: s.step, state: 'needs_review', code: CODES.olderReview });
    else out.push({ step: s.step, state: 'unknown', code: CODES.olderUnknown });
  }
  return out;
}

const publicLease = ({ operationId, holder, fence: n, expiresAt }: HeldLease): Lease => ({
  operationId,
  holder,
  fence: n,
  expiresAt,
});

function publicState(op: Fold, moment: Moment): OperationState {
  const approval = op.approvals.at(-1);
  if (!approval) throw corrupt('an operation has no approval');
  const live = isLive(op.lease, moment);
  return {
    operationId: op.id,
    plan: op.plan,
    planHash: op.planHash,
    createdAt: op.createdAt,
    approval,
    identities: op.identities,
    steps: orderSteps(op.plan.steps).flatMap((p): StepRecord[] => {
      const s = op.steps.get(p.id);
      if (!s) return [];
      const lost = s.state === 'running' && !live;
      const code = lost ? CODES.noOutcome : s.code;
      return [
        {
          step: s.step,
          state: lost ? 'unknown' : s.state,
          attempts: s.attempts,
          updatedAt: s.updatedAt,
          ...(code !== undefined ? { code } : {}),
        },
      ];
    }),
    ...(live && op.lease ? { lease: publicLease(op.lease) } : {}),
    ...(op.supersedes !== undefined ? { supersedes: op.supersedes } : {}),
    ...(op.supersededBy !== undefined ? { supersededBy: op.supersededBy } : {}),
  };
}
