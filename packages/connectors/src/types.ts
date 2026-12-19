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
  code: 'active_subscription' | 'several_records' | 'wrong_mode';
  /** What happened, what it means and what to do. Never holds an id or other personal data. */
  messagePl: string;
}

export interface SaasConnector {
  /** Instance name (unique per config), e.g. `stripe` or `stripe-eu`. */
  readonly name: string;
  /** Plugin type, e.g. `stripe`. */
  readonly type: string;
  /** Identity field -> subject-table column used to address the subject. */
  readonly identityColumns: Readonly<Record<string, string>>;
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
  precheck?(identity: SubjectIdentity): Promise<readonly ProviderBlock[]>;
  /** Read-only. The records `erase` would look at, in full. Throws when they cannot all be read. */
  export?(identity: SubjectIdentity): Promise<ProviderCopy>;
  /** Erase the subject. Must be idempotent. `dryRun` performs reads only. */
  erase(
    identity: SubjectIdentity,
    mode: DeleteMode,
    options: { dryRun: boolean },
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

export const baseEntrySchema = {
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_-]*$/)
    .refine((n) => !RESERVED_CONNECTOR_NAMES.includes(n), 'this name is reserved')
    .optional(),
};
