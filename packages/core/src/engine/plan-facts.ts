/**
 * What a plan depends on, as digests and counts. A dry run returns these facts, the real run makes
 * them again inside its transaction, and whoever started it compares the two before the first
 * change. No value of the person, no key and no name of a person is in here.
 */
import { createHash, createHmac } from 'node:crypto';
import { canonicalJson } from '../consent/canonical.js';
import { calculateRetentionPlan } from '../retention/plan.js';
import { checkRetentionPolicy, describePolicyIssuePl } from '../retention/rules-file.js';
import type { RetentionFacts, RetentionPolicy } from '../retention/types.js';
import type { Catalog } from './catalog.js';
import type { ConnectorConfig } from './config.js';
import type { PiiColumn } from './pii.js';
import type { Surroundings } from './scope.js';
import type {
  PlanFacts,
  RetentionVerdict,
  ScopeFinding,
  SkippedColumn,
  StayingColumn,
  StepReport,
  UncoveredTable,
} from './types.js';

const digest = (value: unknown): string =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');

/** Objects of the database that decide what a deletion does, in every schema. */
function schemaFacts(catalog: Catalog, around: Surroundings): unknown {
  const sorted = (list: readonly unknown[]): string[] => list.map((x) => canonicalJson(x)).sort();
  return {
    // Partitions come and go by themselves; the table they belong to is what counts.
    tables: sorted(
      [...catalog.tables.values()]
        .filter((t) => around.relations.get(t.name)?.partition !== true)
        .map((t) => ({ ...t, columns: sorted(t.columns) })),
    ),
    rights: sorted(
      [...around.relations.values()]
        .filter((r) => r.schema === catalog.schema && !r.partition)
        .map((r) => [r.name, r.readable, r.rowSecurity, r.columns.length]),
    ),
    foreignKeys: sorted([...catalog.foreignKeys, ...around.foreignKeys]),
    triggers: sorted(around.triggers),
    materialized: sorted(around.materialized),
  };
}

/** Counts by what is done where, e.g. `{ "orders delete": 2 }`. */
export const rowsOf = (steps: readonly Pick<StepReport, 'table' | 'action' | 'rows'>[]) =>
  Object.fromEntries(steps.map((s) => [`${s.table} ${s.action}`, s.rows]));

export function planFacts(input: {
  server: string | undefined;
  /** A mark only somebody with the password of the database can make. Missing without one. */
  secret?: string | undefined;
  /** The key of the person and the primary keys of her rows, by step. */
  subject: string;
  keys: Readonly<Record<string, readonly string[]>>;
  /** What the plan names as open. Where her data was found counts, not in how many rows. */
  uncovered: readonly UncoveredTable[];
  catalog: Catalog;
  around: Surroundings;
  /** The text of all that runs by itself, by names: the same after a dump and a restore. */
  mark: string;
  config: ConnectorConfig;
  pii: readonly PiiColumn[];
  skipped: readonly SkippedColumn[];
  staying: readonly StayingColumn[];
  steps: readonly StepReport[];
  retention: RetentionVerdict | undefined;
}): PlanFacts {
  // Masking and timeouts do not decide what is deleted.
  const config = Object.entries(input.config).filter(([k]) => k !== 'mask' && k !== 'connection');
  const { schema, urlEnv } = input.config.connection;
  const places = input.uncovered
    .filter((u) => (u.rows ?? 0) > 0)
    .map((u) => canonicalJson([u.table, u.reason, [...(u.columns ?? [])].sort()]))
    .sort();
  const late = [
    ...new Set(input.uncovered.filter((u) => u.why === 'time').map((u) => u.table)),
  ].sort();
  const key = input.secret !== undefined ? `${input.secret}|${input.server ?? ''}` : input.server;
  return {
    // A server that does not say who it is gives the same mark as any other such server.
    database: digest(input.server ?? 'unknown'),
    schema: digest([schemaFacts(input.catalog, input.around), input.mark]),
    config: digest({ ...Object.fromEntries(config), schema, urlEnv }),
    // What is known, what is only asked, what cannot be changed and what stays: a person saw it all.
    rules: digest([
      input.pii
        .map((c) => canonicalJson([c.table, c.column, c.category, c.rule, c.question ?? null]))
        .sort(),
      input.skipped.map((c) => canonicalJson([c.table, c.column, c.reason])).sort(),
      input.staying.map((c) => canonicalJson([c.table, c.column, c.cause])).sort(),
      // Without any key the places are at least held here.
      ...(key === undefined ? [places] : []),
    ]),
    rows: rowsOf(input.steps),
    // Keyed with the password, or with what the database says about itself: a plain digest of small
    // numbers could be guessed, and with it whose plan this is.
    ...(key !== undefined
      ? {
          keys: createHmac('sha256', key)
            .update(canonicalJson([input.subject, input.keys, places]))
            .digest('hex'),
        }
      : {}),
    ...(input.retention ? { retention: digest(input.retention) } : {}),
    ...(late.length > 0 ? { late } : {}),
  };
}

export interface RetentionInput {
  policy: RetentionPolicy;
  /** Facts about the records of this person. Without them nobody can say that a rule ended. */
  facts?: readonly RetentionFacts[];
  /** A person decided to run against the rules. The result says so. */
  override?: boolean;
}

/** Do the retention rules allow exactly this run? Also counts what the facts must describe. */
export function retentionVerdict(
  input: RetentionInput,
  now: {
    catalog: Catalog;
    config: ConnectorConfig;
    steps: readonly StepReport[];
    day: string;
  },
): RetentionVerdict {
  const overridden = input.override === true ? { overridden: true as const } : {};
  const rows = new Map<string, number>();
  for (const s of now.steps)
    if (s.action !== 'detach') rows.set(s.table, Math.max(rows.get(s.table) ?? 0, s.rows));
  // The data of a document may live in another table, e.g. the buyer among the customers.
  const touches = (r: RetentionPolicy['rules'][number]): string | undefined =>
    [r.scope.table, ...(r.dataHeldIn ?? []).map((h) => h.table)].find(
      (t) => (rows.get(t) ?? 0) > 0,
    );
  const touched = input.policy.rules.filter((r) => touches(r) !== undefined);
  const waiting = touched.map((r) => ({ table: touches(r) ?? '', rule: r.id, until: null }));
  // A rule with a misspelled table protects nothing, and silence would look like "no rule applies".
  const misfits = checkRetentionPolicy(input.policy, now.catalog).filter((x) =>
    UNKNOWN.has(x.code),
  );
  if (misfits.length > 0) {
    return {
      allowed: false,
      ...overridden,
      reasons: [
        'Reguły przechowywania nie pasują do tej bazy, więc nie wiadomo, co chronią.',
        ...misfits.map(describePolicyIssuePl),
      ],
      keeps: waiting,
    };
  }
  if (touched.length === 0) return { allowed: true, reasons: [], keeps: [] };
  if (input.facts === undefined) {
    return {
      allowed: false,
      ...overridden,
      reasons: [
        'Reguły przechowywania obejmują tabele tej osoby, ale nie podano faktów o jej rekordach.',
      ],
      keeps: waiting,
    };
  }
  const plan = calculateRetentionPlan({
    policy: input.policy,
    facts: input.facts,
    rowCounts: Object.fromEntries(rows),
    day: now.day,
    mode: 'erasure_request',
    database: { catalog: now.catalog, config: now.config },
  });
  if (plan.execution.allowed) return { allowed: true, reasons: [], keeps: [] };
  if (plan.status === 'refused') {
    // The rules do not fit this database. Say where, and which rules are waiting.
    return {
      allowed: false,
      ...overridden,
      reasons: [...plan.execution.explanations, ...plan.issues.map(describePolicyIssuePl)],
      keeps: touched.map((r) => ({ table: r.scope.table, rule: r.id, until: null })),
    };
  }
  const keeps = new Map<string, RetentionVerdict['keeps'][number]>();
  const open = new Set<string>();
  for (const d of plan.decisions) {
    if (d.outcome === 'may_erase') continue;
    const table = d.columns[0].slice(0, d.columns[0].lastIndexOf('.'));
    const bases = d.bases.filter((b) => b.state !== 'ended' && b.state !== 'not_applicable');
    for (const b of bases)
      keeps.set(`${table} ${b.ruleId}`, { table, rule: b.ruleId, until: b.until ?? null });
    if (bases.length === 0) open.add(table);
  }
  // Columns no rule covers: named only when nothing else names the table.
  for (const table of open)
    if (![...keeps.values()].some((k) => k.table === table))
      keeps.set(table, { table, rule: NO_RULE, until: null });
  return {
    allowed: false,
    ...overridden,
    reasons: [...plan.execution.explanations],
    keeps: [...keeps.values()],
  };
}

const NO_RULE = 'brak reguły';
const UNKNOWN: ReadonlySet<string> = new Set([
  'scope_table_unknown',
  'scope_column_unknown',
  'event_column_unknown',
]);

export const retentionFindings = (verdict: RetentionVerdict): ScopeFinding[] =>
  verdict.keeps.map((k) => ({
    table: k.table,
    cause: 'retention',
    rule: k.rule,
    until: k.until,
    rows: null,
  }));
