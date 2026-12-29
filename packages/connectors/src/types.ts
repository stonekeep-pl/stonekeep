import type { DeleteMode } from '@stonekeep/core/engine';
import { z } from 'zod';
import type { PluginCapabilities } from './capabilities.js';
import { RESERVED_CONNECTOR_NAMES, type ResourceCoverage } from './coverage.js';
import type { HttpLogger, RetryPolicy } from './http.js';
import type { SecretResolver } from './secrets.js';

/**
 * Identifiers of the subject in an external system, e.g.
 * `{ customerId: 'cus_123', email: 'jane@example.com' }`.
 * These ARE personal data: keep them in memory, never log or report them.
 */
export type SubjectIdentity = Partial<Record<string, string>>;

export interface SaasStep {
  /** e.g. `anonymize`, `delete`, `detach`. */
  action: string;
  /** e.g. `customer`, `user`, `payment_method`. */
  resource: string;
  /** Meaningless when `countKnown` is false. */
  count: number;
  /** False when the records could not be listed. Missing means counted. */
  countKnown?: boolean;
}

export interface RetainedRecords {
  resource: string;
  /** Number of records. Meaningless when `countKnown` is false. */
  count: number;
  /** False when the records were not counted. Missing means counted (reports of 0.9.0 and older). */
  countKnown?: boolean;
  reason: string;
}

export interface SaasOutcome {
  status: 'succeeded' | 'skipped';
  steps: SaasStep[];
  retained: RetainedRecords[];
  /** Why the connector did nothing (for `skipped`) or a note. Never contains personal data. */
  note?: string;
  /**
   * What happened per kind of record. This is what decides whether a request can be closed; without
   * it the outcome counts as unknown. Optional so that plugins written for 0.9.0 keep working.
   */
  coverage?: ResourceCoverage[];
}

/** The person's own data at a provider, for her copy (Art. 15 and 20). This IS personal data. */
export interface ProviderCopy {
  records: { resource: string; data: unknown }[];
  /** Records that fit and may belong to somebody else. Then `records` is empty. */
  undecided: number;
  /** What the provider may still hold and this copy does not, in Polish. */
  missingPl: string[];
}

/** The account a key really leads to, as the provider says. */
export interface ProviderAccount {
  /** Stable id. With test and live data behind one id, the mode belongs to it. */
  id: string;
  /** For the person who runs it. May be a person's name, so it never goes into a report. */
  name?: string;
}

/**
 * Why nothing may be changed yet. Found before the database is touched, because afterwards the
 * person would be gone there and still, for example, be charged by the provider.
 */
export interface ProviderBlock {
  code: 'active_subscription' | 'several_records' | 'owner_not_confirmed' | 'wrong_mode';
  /** What happened, what it means and what to do. Never holds an id or other personal data. */
  messagePl: string;
}

/**
 * Why a record is taken for hers. `linked`: the shop keeps its number. `named`: a person named it in this
 * case, `named_differs`: although it has another name. `name`: same full name and phone. `name_only`: same full name, and no phone to compare.
 */
export type RecordBasis = 'linked' | 'named' | 'named_differs' | 'name' | 'name_only';
/** `anonymize`: the record stays, and her data in it are emptied. */
export type RecordFate = 'delete' | 'anonymize';

/**
 * What is known from earlier about the records of one person at one service. The ids stay in memory: what
 * is kept are keyed marks (see `records.ts`).
 */
export interface RecordHistory {
  /** Somebody said about this record: not hers, or "I do not know". */
  isOther(id: string): boolean;
  /** There was once another candidate for this person than these. */
  hadOtherThan(ids: readonly string[]): boolean;
  /** False when there are answers that nobody can read now, e.g. after a change of the password. */
  readonly readable: boolean;
  /** There are answers about her, given for another account of this service. They do not count here. */
  readonly moved: boolean;
  /** `other`: a person said so in this run. `open`: it was a candidate, and nobody has said anything. */
  saw(id: string, answer: 'hers' | 'other' | 'open'): void;
  /**
   * This record would be changed. Called for each one before the first change, in `precheck` and in
   * `erase`: the plan covers them, and a real run throws here when one was not in it.
   */
  picks(id: string, basis: RecordBasis, does: RecordFate): void;
}

export interface SaasConnector {
  /** Instance name (unique per config), e.g. `stripe` or `stripe-eu`. */
  readonly name: string;
  /** Plugin type, e.g. `stripe`. */
  readonly type: string;
  /** Identity field -> subject-table column used to address the subject. */
  readonly identityColumns: Readonly<Record<string, string>>;
  /**
   * Columns with her name and phone. They are only compared with what a record says. Two people may have
   * the same ones, so they never lead to a record.
   */
  readonly compareColumns?: Readonly<Record<string, string>>;
  /**
   * What the key and the address in the config open. Missing: this service gives no sign of it, and a person
   * has to take it for the real account.
   */
  readonly environment?: 'live' | 'test';
  /** Online credential check (cheap, read-only). Throws on failure. */
  verifyCredentials(): Promise<void>;
  /**
   * Read-only. Whose account the credentials open, asked from the provider and not copied from the
   * config. "No data" from somebody else's account looks like a success, so without this, or when
   * it throws, nothing this connector finds or misses closes a request by itself.
   */
  account?(): Promise<ProviderAccount>;
  /**
   * Read-only. What has to be settled before anything is changed; empty when nothing is. Called in
   * a real run right before the database. A dry run shows the same facts through `erase`.
   */
  precheck?(identity: SubjectIdentity, known?: RecordHistory): Promise<readonly ProviderBlock[]>;
  /** Read-only. The records `erase` would look at, in full. Throws when they cannot all be read. */
  export?(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy>;
  /** Erase the subject. Must be idempotent. `dryRun` performs reads only. */
  erase(
    identity: SubjectIdentity,
    mode: DeleteMode,
    options: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome>;
}

export interface PluginContext {
  secrets: SecretResolver;
  logger?: HttpLogger;
  /** Overrides for tests (fast retries, deterministic jitter). */
  http?: {
    retry?: Partial<RetryPolicy>;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
    timeoutMs?: number;
  };
}

export interface SaasPlugin<Config = unknown> {
  type: string;
  description: string;
  configSchema: z.ZodType<Config, z.ZodTypeDef, unknown>;
  /** What the connector can do per resource. Missing means undeclared: treat everything as unknown. */
  capabilities?: PluginCapabilities;
  /** Validate formats and resolve secrets; no network calls. Throws StonekeepError('CONFIG'). */
  create(config: Config, ctx: PluginContext): Promise<SaasConnector>;
}

const ident = z.string().regex(/^[A-Za-z_][A-Za-z0-9_$]*$/, 'must be a column name');

/** `{ column: users.<column> }`: where an identity value lives on the subject row. */
export const identityColumnSchema = z.object({ column: ident }).strict();

/** Her name in the shop: one column with the whole name, or two. */
export const nameColumns = {
  name: identityColumnSchema.optional(),
  firstName: identityColumnSchema.optional(),
  lastName: identityColumnSchema.optional(),
};
/** Her name and phone in the shop, see `compareColumns`. Only the name can prove; the phone can contradict. */
export const personColumns = {
  ...nameColumns,
  phone: identityColumnSchema.optional(),
};

/** The columns of the section `identity`: what leads to a record, and what is only compared. */
export function columnsOf(
  identity: Readonly<Record<string, { column: string } | undefined>>,
): Pick<SaasConnector, 'identityColumns'> & { compareColumns: Readonly<Record<string, string>> } {
  const part = (compared: boolean): Record<string, string> =>
    Object.fromEntries(
      Object.entries(identity).flatMap(([field, ref]) =>
        ref && Object.hasOwn(personColumns, field) === compared ? [[field, ref.column]] : [],
      ),
    );
  return { identityColumns: part(false), compareColumns: part(true) };
}

export const baseEntrySchema = {
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_-]*$/)
    .refine((n) => !RESERVED_CONNECTOR_NAMES.includes(n), 'this name is reserved')
    .optional(),
};
