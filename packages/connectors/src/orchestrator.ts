import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { CommitUnknownError, StonekeepError, dateInZone, looksPersonal } from '@stonekeep/core';
import type {
  Decision,
  DeleteMode,
  DeleteOptions,
  DeleteResult,
  ErasureCheck,
  PendingErasure,
  PlanFacts,
  RetentionInput,
  RetentionVerdict,
  ScopeFinding,
  UnsupportedReason,
} from '@stonekeep/core/engine';
import {
  RESERVED_CONNECTOR_NAMES,
  assessRequest,
  type RequestAssessment,
  type ResourceCoverage,
  type RetentionApproval,
} from './coverage.js';
import { HttpError, type WriteOutcome } from './http.js';
import type { PostErasureStep } from './ledger-step.js';
import { comparePlan, makePlan, type AccountState, type PlanRecord } from './plan.js';
import type { RetainedRecords, SaasConnector, SaasStep, SubjectIdentity } from './types.js';

/** What the orchestrator needs from the database side (PostgresConnector satisfies it). */
export interface DatabaseConnector {
  lookupSubject(
    subject: string,
    columns: readonly string[],
  ): Promise<Record<string, string | null> | null>;
  delete(subject: string, mode: DeleteMode, options: DeleteOptions): Promise<DeleteResult>;
  /** Needed to finish an erasure that an earlier run could not record. */
  checkErasure?(subject: string, transactionId: string): Promise<ErasureCheck>;
  /** Keyed code for a later run, used when no post-erasure step makes one. */
  finishCode?(subject: string, context: string): string | undefined;
  /** The key as the database writes it, so that one person has one form everywhere. */
  canonicalKey?(subject: string): Promise<string>;
  /** Does this text hold a value of the person, such as her name or address? */
  mentionsPerson?(subject: string, text: string): Promise<boolean>;
  /** Columns whose value another person has too. */
  sharedWithOthers?(
    subject: string,
    values: readonly { column: string; value: string }[],
  ): Promise<string[]>;
}

export type ConnectorStatus = 'succeeded' | 'skipped' | 'failed';

export interface ConnectorError {
  message: string;
  status?: number;
  code?: string;
  attempts?: number;
  /**
   * For a failed write: `unknown` when it may have been carried out, so it must not be repeated
   * before somebody looked; `not_done` when the provider refused it.
   */
  outcome?: WriteOutcome;
}

/** Why a run stopped on purpose before it changed anything that lasts. */
export interface StoppedRun {
  reason:
    | 'subject_not_found'
    | 'subject_not_unique'
    | 'identity_mismatch'
    | 'scope_refused'
    | 'unplanned_change'
    | 'changes_not_counted'
    | 'plan_changed'
    | 'retention_forbids'
    | 'account_changed'
    /** A person has to say first whose rows these are, or whether documents may go. */
    | 'decision_needed'
    /** The clocks of this computer and of the database are days apart. */
    | 'clock_differs'
    /** Another person in the database has the same id at a provider, or the same e-mail. */
    | 'identity_shared'
    /** A provider cannot be changed as things are, e.g. because a subscription is running. */
    | 'provider_not_ready';
  /** Tables outside the plan, or those a retention rule still needs. */
  tables?: string[];
  /** For `decision_needed`: the questions. The answers go into the connector config. */
  decisions?: Decision[];
  messagePl: string;
}

export interface ConnectorReport {
  connector: string;
  type: string;
  status: ConnectorStatus;
  durationMs: number;
  /** Postgres plan/result (identifiers and counts only). */
  database?: DeleteResult;
  steps?: SaasStep[];
  retained?: RetainedRecords[];
  note?: string;
  error?: ConnectorError;
  /** Typed outcome per resource. Missing in reports written by 0.9.0 and older. */
  coverage?: ResourceCoverage[];
}

/** Coverage of a connector that never ran. */
const notStarted = (): ResourceCoverage[] => [
  { resource: '*', state: 'planned', reason: 'not_started', count: null },
];

export interface DeletionReport {
  /** Random id of this run. Manual confirmations refer to it. */
  id: string;
  operation: 'delete';
  mode: DeleteMode;
  dryRun: boolean;
  /**
   * Technical status only. completed: nothing failed · partial: some connectors failed · failed:
   * everything failed or aborted. `completed` does NOT mean the request was fulfilled: see `request`.
   */
  status: 'completed' | 'partial' | 'failed';
  /**
   * Set when the run stopped before executing anything, or rolled everything back (`scope`).
   * 0.9.0 knew only `credentials`.
   */
  abortedAt?:
    | 'credentials'
    | 'subject'
    | 'identity'
    | 'scope'
    | 'plan'
    | 'retention'
    | 'account'
    | 'decision'
    | 'provider';
  /** Set with every `abortedAt` except `credentials`. */
  stopped?: StoppedRun;
  /** The plan of this run. Its code binds a real run to the dry run a person saw. */
  plan?: PlanRecord;
  /** What the retention rules said. `override`: the reason of the person who ran against them. */
  retention?: RetentionVerdict & { override?: { reason: string } };
  /** Every system this run meant to handle. A saved report without one of them is not complete. */
  planned: string[];
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  connectors: ConnectorReport[];
  /** Operator guidance. Never contains personal data. */
  hints: string[];
  /** Whether the person's request can be closed. Always set by `runDeletion`. */
  request: RequestAssessment;
}

export type OrchestratorEvent =
  /** `commit`: right before COMMIT. `providers`: the database change is made. */
  | {
      type: 'phase';
      phase: 'credentials' | 'identity' | 'execute' | 'commit' | 'providers' | 'done';
    }
  | { type: 'provider'; connector: string; state: 'started' | 'finished' }
  | { type: 'connector'; connector: string; status: ConnectorStatus; durationMs: number };

/** For the screen of the person who runs it, never for a report or a log file. */
export interface ShownAccount {
  connector: string;
  state: AccountState | 'changed';
  id?: string;
  name?: string;
}

export interface DeletionOptions {
  database: DatabaseConnector;
  saas: readonly SaasConnector[];
  subject: string;
  mode: DeleteMode;
  /** Default true. */
  dryRun?: boolean;
  /**
   * Identities supplied explicitly per connector (e.g. when re-running after
   * the database row is gone). Merged over values read from the database.
   */
  identityOverrides?: Readonly<Record<string, SubjectIdentity>>;
  /** Run after a successful database erasure, in order (e.g. the consent ledger hook). */
  postErasure?: readonly PostErasureStep[];
  /**
   * Code from the hints of an earlier run that erased the person but could not record it. The steps
   * after the erasure then run although the database no longer has the subject.
   */
  finishEarlierErasure?: string;
  /** Called with that code right before COMMIT, in case this run dies before it can report. */
  /** What a person said about places without a link, for this request only. */
  places?: DeleteOptions['places'];
  onFinishCode?: (code: string) => void;
  /**
   * The plan a person saw: the code of a dry run, or its whole `plan`. When anything differs, the
   * run stops before its first change. Without it the run does whatever the world gives now.
   */
  expectedPlan?: unknown;
  /** Account id per connector that a person accepted once. Another one stops the run. */
  acceptedAccounts?: Readonly<Record<string, string>>;
  /** Called for every connector, also in a dry run. */
  onAccount?: (account: ShownAccount) => void;
  /** Retention rules of the customer and facts about this person's records. */
  retention?: Pick<RetentionInput, 'policy' | 'facts'>;
  /** Run against the retention rules. The reason goes into the report, so no personal data. */
  overrideRetention?: string;
  /** Approved reasons to keep records. Without one, retained records keep the request open. */
  retentionApprovals?: readonly RetentionApproval[];
  /** Skip the online credential check (not recommended). */
  skipCredentialCheck?: boolean;
  logger?: (event: OrchestratorEvent) => void;
  now?: () => Date;
}

/** Convert any failure into a report-safe shape (no response bodies, no values). */
export function describeError(error: unknown): ConnectorError {
  if (error instanceof HttpError) {
    return {
      message: error.message,
      ...(error.status !== undefined ? { status: error.status } : {}),
      ...(error.code !== undefined ? { code: error.code } : {}),
      attempts: error.attempts,
      ...(error.outcome !== undefined ? { outcome: error.outcome } : {}),
    };
  }
  const reason = stopReason(error);
  if (reason !== undefined) return { message: (error as StonekeepError).message, code: reason };
  if (error instanceof CommitUnknownError)
    return { message: error.message, code: 'commit_outcome_unknown' };
  if (error instanceof StonekeepError) return { message: error.message, code: error.code };
  const name = error instanceof Error ? error.name : typeof error;
  return { message: `Unexpected ${name}` };
}

const ENGINE_STOPS = [
  'subject_not_unique',
  'scope_refused',
  'unplanned_change',
  'changes_not_counted',
  'plan_changed',
  'retention_forbids',
  'decision_needed',
  'clock_differs',
] as const;

/**
 * `EngineStop` of the engine, told by its fields: importing the class would load the database driver
 * for everybody who only reads a report.
 */
function stopReason(error: unknown): (typeof ENGINE_STOPS)[number] | undefined {
  const reason =
    error instanceof StonekeepError ? (error as { reason?: unknown }).reason : undefined;
  return ENGINE_STOPS.find((r) => r === reason);
}

const tablesOf = (findings: unknown): string[] =>
  Array.isArray(findings) ? [...new Set((findings as ScopeFinding[]).map((f) => f.table))] : [];

const NOTHING_PL = 'Niczego nie zmieniono i nie wywołano żadnego dostawcy.';

const REFUSED_PL: Readonly<Partial<Record<ScopeFinding['cause'], string>>> = {
  key_loop: 'dwie tabele wskazują się nawzajem kluczami, które nie mogą być puste',
  inherited_table: 'tabela dziedzicząca po tabeli z planu ma wiersze tej osoby',
  shared_key: 'wiersze łączy z osobą wartość, którą ma też inna osoba, więc nie wiadomo, czyje są',
};
const UNSUPPORTED_PL: Readonly<Record<UnsupportedReason, string>> = {
  organisation:
    'ludzie i firma, do której należą, wskazują się nawzajem (pracownicy i klienci wielu firm w jednej tabeli). Takiej bazy usuwanie jeszcze nie obsługuje, bo z kluczy nie widać, czyje są dane. Możesz wyczyścić dane osoby w jej wierszu: --mode anonymize',
  partition_trigger:
    'tabela podzielona na partycje ma wyzwalacze. Takiej bazy usuwanie jeszcze nie obsługuje, bo nie sprawdzono, czy widać wszystkie skutki',
  server_version: 'serwer PostgreSQL jest starszy niż wersja 13, dla której to napisano',
};
const CASCADE_PL =
  'baza sama usunęłaby też wiersze spoza planu (ON DELETE CASCADE); najpierw przenieś lub zabezpiecz te wiersze albo zmień klucz obcy';

/** One clause for each reason, with its tables. */
function refusalsPl(findings: unknown): string[] {
  if (!Array.isArray(findings)) return [];
  const groups = new Map<string, Set<string>>();
  for (const f of findings as ScopeFinding[]) {
    const why =
      (f.why !== undefined ? UNSUPPORTED_PL[f.why] : undefined) ??
      REFUSED_PL[f.cause] ??
      CASCADE_PL;
    groups.set(why, (groups.get(why) ?? new Set()).add(f.table));
  }
  return [...groups].map(([why, tables]) => `${[...tables].join(', ')}: ${why}.`);
}

interface StopDetails {
  names?: readonly string[];
  /** What differs from the plan, or why the rules forbid the run. */
  why?: readonly string[];
}

function stoppedRun(
  reason: StoppedRun['reason'],
  { names = [], why = [] }: StopDetails = {},
): StoppedRun {
  const list = names.join(', ');
  const messagePl = {
    subject_not_found: `Nie znaleziono osoby o tym kluczu. ${NOTHING_PL} Sprawdź klucz i to, czy dane usunięto wcześniej.`,
    subject_not_unique: `Pod tym kluczem jest więcej niż jedna osoba. ${NOTHING_PL} Ustaw w subject.key kolumnę z wartością niepowtarzalną.`,
    identity_mismatch: `Podany identyfikator różni się od zapisanego przy tej osobie: ${list}. ${NOTHING_PL} Sprawdź, czy nie należy do kogoś innego.`,
    scope_refused: `${why.length > 0 ? why.join(' ') : `${list}: ${CASCADE_PL}.`} ${NOTHING_PL}`,
    decision_needed: `Ktoś musi najpierw rozstrzygnąć, czyje są wiersze albo czy wolno usunąć dokumenty: ${list}. ${NOTHING_PL} Pytania i gotowe odpowiedzi do konfiguracji pokazuje próba bez --apply.`,
    clock_differs: `Zegar tego komputera i zegar bazy różnią się o więcej niż dwa dni. ${NOTHING_PL} Od dat zależy, co wolno usunąć, więc najpierw ustaw właściwy czas.`,
    identity_shared: `Ten sam identyfikator ma w bazie też inna osoba: ${list}. ${NOTHING_PL} Usunięcie u dostawcy skasowałoby i jej dane. Rozdziel konta u dostawcy albo popraw identyfikator przy tej osobie w bazie.`,
    provider_not_ready: `Dostawca nie jest gotowy. ${NOTHING_PL} ${why.join(' ')}`,
    unplanned_change: `Usuwanie zmieniło też tabele spoza planu, zapewne przez wyzwalacz: ${list}. Wszystko wycofano i nie wywołano żadnego dostawcy. Jeśli ten zapis jest dopuszczalny, osoba odpowiedzialna może go zatwierdzić w retentionApprovals: ${names.map((n) => `connector: postgres, resource: 'trigger-table:${n}'`).join('; ')}. Nie dotyczy to usuwania wierszy w tych tabelach.`,
    plan_changed: `To nie jest już plan, który był pokazany. ${NOTHING_PL} Różni się: ${why.join('; ')}. Uruchom próbę bez --apply, obejrzyj nowy plan i użyj jego kodu.`,
    retention_forbids: `Reguły przechowywania nie pozwalają na to usunięcie${list === '' ? '' : `: ${list}`}. ${NOTHING_PL} ${why.join(' ')} Osoba odpowiedzialna może raz postanowić inaczej: --override-retention "powód i numer sprawy".`,
    account_changed: `Klucz otwiera inne konto dostawcy niż zaakceptowane: ${list}. ${NOTHING_PL} Sprawdź klucz. Jeśli konto zmieniono celowo, zaakceptuj nowe (--accept-account).`,
    changes_not_counted: `Serwer nie liczy zmienionych wierszy (track_counts), więc nie widać zmian spoza planu. Wszystko wycofano i nie wywołano żadnego dostawcy. Włącz track_counts dla tej roli.`,
  }[reason];
  return {
    reason,
    messagePl,
  };
}

const ABORTED_AT = {
  subject_not_found: 'subject',
  subject_not_unique: 'subject',
  identity_mismatch: 'identity',
  scope_refused: 'scope',
  unplanned_change: 'scope',
  changes_not_counted: 'scope',
  plan_changed: 'plan',
  retention_forbids: 'retention',
  account_changed: 'account',
  decision_needed: 'decision',
  clock_differs: 'scope',
  identity_shared: 'identity',
  provider_not_ready: 'provider',
} as const;

const refuse = (reason: string): StonekeepError =>
  new StonekeepError('SAFETY', `${reason} Nothing was changed.`);

/**
 * `<run>.<transaction>.<time>[.<providers>].<mac>`: ties a person to one transaction on one server. It
 * is made before COMMIT and proves nothing by itself; the database is asked what became of the
 * transaction. It names the providers of that run, so that a later one cannot forget any.
 */
function finishCode(
  options: DeletionOptions,
  parts: readonly string[],
  server: string,
): string | undefined {
  const context = JSON.stringify([...parts, server]);
  const step = options.postErasure?.find((s) => s.finishCode);
  const mac = step
    ? step.finishCode?.(options.subject, context)
    : options.database.finishCode?.(options.subject, context);
  return mac !== undefined ? [...parts, mac].join('.') : undefined;
}

/** What to do about a missing record. Never calls a run a proof when the person may still be there. */
function whyNotRecorded(
  code: string | undefined,
  mode: DeleteMode,
  state: { pending: PendingErasure | undefined; repeated: boolean; inUse: boolean },
): string {
  const { pending } = state;
  if (state.inUse)
    return 'The ledger has newer consents for this key. A person has to decide whom they belong to.';
  // This run erased nobody, the one that issued the code did. The code stays valid.
  if (state.repeated)
    return 'When the cause is fixed, run the same command with the same --finish-earlier-erasure code.';
  if (mode !== 'delete' || !pending) return 'Fix the cause and run again.';
  if (!pending.subjectFound)
    return 'The database had no person with this key, so there was no erasure to record. Check the key.';
  if (!pending.complete)
    return 'Some rows of this person were still there before COMMIT. Look the person up before you run again.';
  if (code === undefined)
    return (
      'It cannot be recorded later, because this database does not say how to recognise the deletion. ' +
      'Check that the person is gone and document it outside the ledger.'
    );
  return (
    'Check that the person is gone. A plain re-run would record nothing: when the cause is fixed, run the same command ' +
    `with --finish-earlier-erasure ${code}`
  );
}

/** Returns when the erasure was made. Without proof a wrong key would become a false record. */
async function checkFinishCode(options: DeletionOptions, code: string): Promise<Date> {
  const [, run, transaction, time, systems] =
    /^([0-9a-f-]{36})\.(\d{1,19})\.(\d{13})(?:\.([a-z][a-z0-9_,-]*))?\.[0-9a-f]{32}$/.exec(code) ??
    [];
  const check =
    run !== undefined && transaction !== undefined
      ? await options.database.checkErasure?.(options.subject, transaction)
      : undefined;
  const expected =
    run !== undefined &&
    transaction !== undefined &&
    time !== undefined &&
    check?.server !== undefined
      ? finishCode(
          options,
          [run, transaction, time, ...(systems !== undefined ? [systems] : [])],
          check.server,
        )
      : undefined;
  if (
    check === undefined ||
    expected?.length !== code.length ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(code))
  ) {
    throw refuse('This code was not issued for this subject and this database.');
  }
  if (check.subjectFound) {
    throw refuse('This subject is in the database, so there is no earlier erasure to record.');
  }
  const forgotten = (systems?.split(',') ?? []).filter(
    (name) => !options.saas.some((c) => c.name === name),
  );
  if (forgotten.length > 0)
    throw refuse(
      `The run that issued this code also covered: ${forgotten.join(', ')}. Put it back into the config, otherwise nobody will learn what happened there.`,
    );
  switch (check.transaction) {
    case 'committed':
      return new Date(Number(time));
    case 'aborted':
      throw refuse('The database rolled that deletion back, so there is no erasure to record.');
    case 'in progress':
      throw refuse('The database has not finished that deletion yet. Try again later.');
    default:
      throw refuse('The database no longer knows what became of that deletion.');
  }
}

/** Says nothing to somebody who does not know the account, and lets two runs be compared. */
const markOf = (type: string, id: string): string =>
  createHash('sha256')
    .update(JSON.stringify([type, id]))
    .digest('hex')
    .slice(0, 16);

/** A code only the holder of the ledger secret or of the database password can make. */
const keyed = (options: DeletionOptions, context: string): string | undefined =>
  options.postErasure?.find((s) => s.finishCode)?.finishCode?.(options.subject, context) ??
  options.database.finishCode?.(options.subject, context);

/** "Found", "kept" and above all "not there" say something only about the right account. */
function withAccount(coverage: readonly ResourceCoverage[], accepted: boolean): ResourceCoverage[] {
  const claims = coverage.some((c) => ['executed', 'no_match', 'planned'].includes(c.state));
  if (accepted || !claims) return [...coverage];
  return [
    ...coverage,
    {
      resource: 'account',
      state: 'unknown',
      reason: 'not_measured',
      count: null,
      cause: 'account_not_confirmed',
    },
  ];
}

const forbidden = (verdict: RetentionVerdict | undefined): StoppedRun =>
  stoppedRun('retention_forbids', {
    names: (verdict?.keeps ?? []).map(
      (k) => `${k.table} (reguła ${k.rule}${k.until === null ? '' : `, do ${k.until}`})`,
    ),
    why: verdict?.reasons ?? [],
  });

/** The findings of the engine's refusal, as a verdict. */
function verdictOf(error: unknown): RetentionVerdict | undefined {
  if (stopReason(error) !== 'retention_forbids') return undefined;
  const findings = (error as { findings?: readonly ScopeFinding[] }).findings ?? [];
  return {
    allowed: false,
    reasons: [],
    keeps: findings.map((f) => ({ table: f.table, rule: f.rule ?? '?', until: f.until ?? null })),
  };
}

/** Letters of an e-mail address do not distinguish people; everything else has to be equal. */
const sameIdentity = (field: string, known: string, typed: string): boolean =>
  known === typed ||
  (/email/i.test(field) && known.trim().toLowerCase() === typed.trim().toLowerCase());

/** Values written by `anonymizeExpression` in core. */
const PLACEHOLDER = /^anon_[0-9a-f]+(@anonymized\.invalid)?$/;

async function timed<T>(
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T; ms: number } | { ok: false; error: unknown; ms: number }> {
  const start = performance.now();
  try {
    const value = await fn();
    return { ok: true, value, ms: Math.round(performance.now() - start) };
  } catch (error) {
    return { ok: false, error, ms: Math.round(performance.now() - start) };
  }
}

/** completed: nothing failed · failed: something failed and nothing succeeded · partial: a mix. */
function overallStatus(reports: readonly ConnectorReport[]): DeletionReport['status'] {
  const failed = reports.some((r) => r.status === 'failed');
  if (!failed) return 'completed';
  return reports.some((r) => r.status === 'succeeded') ? 'partial' : 'failed';
}

/**
 * Erase a subject everywhere: first the Postgres database (Stage 2 engine), then all configured
 * SaaS connectors in parallel, aggregated into one report.
 *
 * 1. Credentials of every SaaS connector are verified first; any failure
 *    aborts the run before anything is changed.
 * 2. External identities (e.g. Stripe customer id) are read from the subject
 *    row *before* it is deleted. They stay in memory and are never reported.
 * 3. The database goes first. It can still refuse or roll back; a provider cannot.
 * 4. Only after its success the providers run, side by side; one failing does not stop the others.
 *
 * Nobody under the key, several people, a typed id that differs from the one in the row, or a
 * change outside the plan stop the run before any provider is called (`stopped`).
 */
export async function runDeletion(given: DeletionOptions): Promise<DeletionReport> {
  // An approval for a database table must never match a record of a SaaS connector.
  const reserved = given.saas.find((c) => RESERVED_CONNECTOR_NAMES.includes(c.name));
  if (reserved) throw new StonekeepError('CONFIG', `Connector name "${reserved.name}" is reserved`);
  // A typo would otherwise leave the connector without the identifier it was meant to get.
  const names = new Set(given.saas.map((c) => c.name));
  const strangers = Object.keys(given.identityOverrides ?? {}).filter((n) => !names.has(n));
  if (strangers.length > 0) {
    throw new StonekeepError(
      'CONFIG',
      `Identity given for unknown connector(s): ${strangers.join(', ')} (configured: ${[...names].join(', ') || 'none'})`,
    );
  }
  const now = given.now ?? (() => new Date());
  const startedAt = now();
  // One spelling of the key in the database, in the ledger and in every code. A database that does
  // not answer says so below, with a report.
  const asked = await Promise.resolve(given.database.canonicalKey?.(given.subject)).catch(
    () => undefined,
  );
  const options: DeletionOptions = { ...given, subject: asked ?? given.subject };
  const id = randomUUID();
  const dryRun = options.dryRun ?? true;
  const log = options.logger ?? (() => undefined);
  const { overrideRetention, retention } = options;
  if (
    overrideRetention !== undefined &&
    (await options.database.mentionsPerson?.(options.subject, overrideRetention).catch(() => false))
  )
    throw new StonekeepError(
      'CONFIG',
      'The reason of --override-retention names the person. It is kept as evidence after the deletion, so write the decision and the case number only',
    );
  if (overrideRetention !== undefined) {
    if (!retention)
      throw new StonekeepError('CONFIG', 'There are no retention rules to override in this run');
    // It is kept as evidence, so it has to say something and must not name a person.
    const says = (overrideRetention.match(/\p{L}{3,}/gu) ?? []).length > 0;
    if (!says || overrideRetention.trim().length < 10 || looksPersonal(overrideRetention))
      throw new StonekeepError(
        'CONFIG',
        'The reason of --override-retention needs at least 10 characters, e.g. the decision and the case number, and no personal data',
      );
  }
  const finish = (
    connectors: ConnectorReport[],
    extra: Partial<DeletionReport> = {},
  ): DeletionReport => {
    const finishedAt = now();
    log({ type: 'phase', phase: 'done' });
    return {
      id,
      operation: 'delete',
      mode: options.mode,
      dryRun,
      status: overallStatus(connectors),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      planned: [
        'postgres',
        ...options.saas.map((c) => c.name),
        ...(options.postErasure ?? []).map((s) => s.name),
      ],
      connectors,
      hints: [],
      request: assessRequest(
        { id, startedAt: startedAt.toISOString(), dryRun, connectors },
        {
          ...(options.retentionApprovals ? { approvals: options.retentionApprovals } : {}),
          today: dateInZone(finishedAt.toISOString()),
        },
      ),
      ...extra,
    };
  };

  /** Steps that did not start because the run stopped or the database refused. */
  const idle = (list: readonly { name: string; type: string }[], note: string): ConnectorReport[] =>
    list.map((c) => ({
      connector: c.name,
      type: c.type,
      status: 'skipped',
      durationMs: 0,
      note,
      coverage: notStarted(),
    }));
  const stop = (
    stopped: StoppedRun,
    hint: string,
    database: Omit<ConnectorReport, 'connector' | 'type'>,
  ): DeletionReport => {
    const note = 'not started: the run stopped, see "stopped"';
    const reports: ConnectorReport[] = [
      { connector: 'postgres', type: 'postgres', ...database },
      ...idle(options.saas, note),
      ...(options.postErasure ?? []).map((s): ConnectorReport =>
        stopped.reason === 'subject_not_found'
          ? {
              connector: s.name,
              type: s.type,
              status: 'skipped',
              durationMs: 0,
              note: 'not run: no subject with this key was found, so there was no erasure to record',
              coverage: [
                { resource: '*', state: 'unknown', reason: 'subject_not_found', count: null },
              ],
            }
          : (idle([s], note)[0] as ConnectorReport),
      ),
    ];
    for (const r of reports)
      log({
        type: 'connector',
        connector: r.connector,
        status: r.status,
        durationMs: r.durationMs,
      });
    return {
      ...finish(reports),
      status: 'failed',
      abortedAt: ABORTED_AT[stopped.reason],
      stopped,
      hints: [hint],
    };
  };

  const earlier =
    options.finishEarlierErasure !== undefined
      ? await checkFinishCode(options, options.finishEarlierErasure)
      : undefined;

  // 1. Credentials.
  if (!options.skipCredentialCheck && options.saas.length > 0) {
    log({ type: 'phase', phase: 'credentials' });
    const checks = await Promise.all(options.saas.map((c) => timed(() => c.verifyCredentials())));
    const failures = checks.flatMap((r, i) => (r.ok ? [] : [{ connector: options.saas[i], r }]));
    if (failures.length > 0) {
      const reports: ConnectorReport[] = [
        {
          connector: 'postgres',
          type: 'postgres',
          status: 'skipped',
          durationMs: 0,
          note: 'not started: SaaS credential check failed',
          coverage: notStarted(),
        },
        ...options.saas.map((c, i): ConnectorReport => {
          const r = checks[i];
          return r && !r.ok
            ? {
                connector: c.name,
                type: c.type,
                status: 'failed',
                durationMs: r.ms,
                error: describeError(r.error),
              }
            : {
                connector: c.name,
                type: c.type,
                status: 'skipped',
                durationMs: r?.ms ?? 0,
                note: 'not started: another connector failed its credential check',
                coverage: notStarted(),
              };
        }),
      ];
      return {
        ...finish(reports),
        status: 'failed',
        abortedAt: 'credentials',
        hints: [
          'Nothing was changed. Fix the credentials of the failed connector(s) and run again.',
        ],
      };
    }
  }

  // 2. Identities (read-only, before the row can disappear).
  log({ type: 'phase', phase: 'identity' });
  const columns = [...new Set(options.saas.flatMap((c) => Object.values(c.identityColumns)))];
  const lookup =
    columns.length > 0
      ? await timed(() => options.database.lookupSubject(options.subject, columns))
      : undefined;
  if (lookup && !lookup.ok && stopReason(lookup.error) === 'subject_not_unique') {
    return stop(stoppedRun('subject_not_unique'), describeError(lookup.error).message, {
      status: 'failed',
      durationMs: lookup.ms,
      error: describeError(lookup.error),
    });
  }
  if (lookup && !lookup.ok) {
    const reports: ConnectorReport[] = [
      {
        connector: 'postgres',
        type: 'postgres',
        status: 'failed',
        durationMs: lookup.ms,
        error: describeError(lookup.error),
      },
      ...options.saas.map((c): ConnectorReport => ({
        connector: c.name,
        type: c.type,
        status: 'skipped',
        durationMs: 0,
        note: 'not started: subject lookup failed',
        coverage: notStarted(),
      })),
    ];
    return { ...finish(reports), hints: ['Nothing was changed.'] };
  }
  const row = lookup?.ok ? lookup.value : null;

  // Whose account does each key open? Asked in a dry run too, so that a person can compare.
  const accounts = await Promise.all(
    options.saas.map(async (c) => {
      const asked = c.account
        ? await timed(() => c.account?.() ?? Promise.reject(new Error()))
        : undefined;
      const account = asked?.ok ? asked.value : undefined;
      const wanted = options.acceptedAccounts?.[c.name];
      const state =
        account === undefined
          ? c.account
            ? 'unreadable'
            : 'not_supported'
          : wanted === undefined
            ? 'not_accepted'
            : wanted === account.id
              ? 'accepted'
              : 'changed';
      options.onAccount?.({ connector: c.name, state, ...account });
      return {
        connector: c.name,
        state,
        mark: account ? markOf(c.type, account.id) : null,
      } as const;
    }),
  );
  const changed = accounts.filter((a) => a.state === 'changed').map((a) => a.connector);
  if (changed.length > 0) {
    return stop(
      stoppedRun('account_changed', { names: changed }),
      `The key opens another account than the accepted one: ${changed.join(', ')}. Nothing was changed and no provider was called.`,
      { status: 'skipped', durationMs: 0, note: 'not started', coverage: notStarted() },
    );
  }
  const differing: string[] = [];
  const notCompared: string[] = [];
  const identities = options.saas.map((c) => {
    const identity: SubjectIdentity = {};
    for (const [field, column] of Object.entries(c.identityColumns)) {
      const value = row?.[column];
      // After an earlier anonymisation the row holds a placeholder. Searching a provider for it
      // would find nothing and look like proof that the person is not there.
      if (value !== null && value !== undefined && value !== '' && !PLACEHOLDER.test(value))
        identity[field] = value;
    }
    for (const [field, typed] of Object.entries(options.identityOverrides?.[c.name] ?? {})) {
      const known = identity[field];
      if (typed === undefined || typed === '') continue;
      if (known === undefined) notCompared.push(`${c.name}.${field}`);
      else if (!sameIdentity(field, known, typed)) differing.push(`${c.name}.${field}`);
      identity[field] = typed;
    }
    return identity;
  });
  if (differing.length > 0) {
    return stop(
      stoppedRun('identity_mismatch', { names: differing }),
      `The typed id differs from the one in the row of this person: ${differing.join(', ')}. ` +
        'Nothing was changed and no provider was called. Check whom the id belongs to.',
      { status: 'skipped', durationMs: 0, note: 'not started', coverage: notStarted() },
    );
  }

  // One account or address of two people: erasing it for one would erase the other.
  // Nobody under the key: the database says so below.
  const used = (row || earlier ? options.saas : []).flatMap((c, i) =>
    Object.entries(c.identityColumns).flatMap(([field, column]) => {
      const value = identities[i]?.[field];
      return value === undefined || value === ''
        ? []
        : [{ name: `${c.name}.${field}`, column, value }];
    }),
  );
  const shared = await timed(
    async () => (await options.database.sharedWithOthers?.(options.subject, used)) ?? [],
  );
  if (!shared.ok) {
    const error = describeError(shared.error);
    const reports: ConnectorReport[] = [
      { connector: 'postgres', type: 'postgres', status: 'failed', durationMs: shared.ms, error },
      ...idle(options.saas, 'not started: could not check whether an id is shared'),
    ];
    return { ...finish(reports), hints: ['Nothing was changed.'] };
  }
  const ofOthers = used.filter((u) => shared.value.includes(u.column)).map((u) => u.name);
  if (ofOthers.length > 0) {
    return stop(
      stoppedRun('identity_shared', { names: ofOthers }),
      `Another person in the database has the same id: ${ofOthers.join(', ')}. Nothing was changed and no provider was called.`,
      { status: 'skipped', durationMs: 0, note: 'not started', coverage: notStarted() },
    );
  }
  // Before the database: what a provider will refuse must not be found out after it.
  if (!dryRun) {
    const ready = await Promise.all(
      options.saas.map((c, i) =>
        timed(async () => (await c.precheck?.(identities[i] ?? {})) ?? []),
      ),
    );
    const problems = ready.flatMap((r, i) => {
      const name = options.saas[i]?.name ?? '?';
      return r.ok
        ? r.value.map((b) => ({ name, text: `${name}: ${b.messagePl}` }))
        : [
            {
              name,
              text: `${name}: nie udało się sprawdzić stanu u dostawcy (${describeError(r.error).message}).`,
            },
          ];
    });
    if (problems.length > 0) {
      const list = [...new Set(problems.map((p) => p.name))];
      return stop(
        stoppedRun('provider_not_ready', { names: list, why: problems.map((p) => p.text) }),
        `A provider is not ready: ${list.join(', ')}. Nothing was changed at any provider or in the database.`,
        { status: 'skipped', durationMs: 0, note: 'not started', coverage: notStarted() },
      );
    }
  }

  // 3. The database, alone.
  log({ type: 'phase', phase: 'execute' });
  /** The plan as the world is now, and what differs from the one a person saw. */
  let plan: PlanRecord | undefined;
  let differences: string[] = [];
  const person = keyed(
    options,
    JSON.stringify([
      'plan',
      options.saas.map((c, i) => [c.name, Object.entries(identities[i] ?? {}).sort()]),
    ]),
  );
  const compare = (facts: PlanFacts | undefined): string[] => {
    const at = now();
    plan = makePlan(
      {
        facts,
        accounts: accounts.map((a) => ({ ...a, state: a.state as AccountState })),
        person,
        mode: [
          options.mode,
          overrideRetention !== undefined,
          options.finishEarlierErasure !== undefined,
        ],
      },
      at,
    );
    differences =
      dryRun || options.expectedPlan === undefined
        ? []
        : comparePlan(options.expectedPlan, plan, at);
    return differences;
  };
  let verdict: RetentionVerdict | undefined;
  let code = options.finishEarlierErasure;
  let pending: PendingErasure | undefined;
  const beforeCommit = (state: PendingErasure): void => {
    pending = state;
    log({ type: 'phase', phase: 'commit' });
    const { subjectFound, complete, transaction } = state;
    // A person who was never there, or is there still, must not get a code.
    if (options.mode !== 'delete' || !subjectFound || !complete || !transaction) return;
    const systems = options.saas.map((c) => c.name).sort();
    code = finishCode(
      options,
      [
        id,
        transaction.id,
        String(now().getTime()),
        ...(systems.length > 0 ? [systems.join(',')] : []),
      ],
      transaction.server,
    );
    if (code !== undefined) options.onFinishCode?.(code);
  };
  const db = await timed(() =>
    options.database.delete(options.subject, options.mode, {
      dryRun,
      confirm: compare,
      ...(options.places ? { places: options.places } : {}),
      ...(retention
        ? {
            retention: {
              ...retention,
              ...(overrideRetention !== undefined ? { override: true } : {}),
            },
          }
        : {}),
      beforeCommit,
    }),
  );
  if (db.ok) verdict = db.value.retention;
  else verdict = verdictOf(db.error);
  if (db.ok && db.value.subjectFound === false && !earlier) {
    return stop(
      stoppedRun('subject_not_found'),
      'No person has this key. Nothing was changed and no provider was called. Check the key. If an earlier run ' +
        'erased this person and a later step failed, run again with the code that run printed (--finish-earlier-erasure).',
      { status: 'skipped', durationMs: db.ms, database: db.value },
    );
  }
  if (db.ok && db.value.decisions !== undefined && db.value.decisions.length > 0) {
    const { decisions } = db.value;
    const tables = [...new Set(decisions.map((d) => d.table))];
    const message = `The real run would refuse: a person has to decide first about ${tables.join(', ')}.`;
    return stop(
      { ...stoppedRun('decision_needed', { names: tables }), tables, decisions },
      message,
      {
        status: 'skipped',
        durationMs: db.ms,
        database: db.value,
        note: 'not started: waiting for a decision',
        coverage: notStarted(),
      },
    );
  }
  const refusals = db.ok ? tablesOf(db.value.refusals) : [];
  if (db.ok && refusals.length > 0) {
    const message = `The real run would refuse: ${[...new Set(db.value.refusals?.map((f) => `${f.table} (${f.cause})`))].join(', ')}.`;
    return stop(
      {
        ...stoppedRun('scope_refused', { names: refusals, why: refusalsPl(db.value.refusals) }),
        tables: refusals,
      },
      message,
      {
        status: 'failed',
        durationMs: db.ms,
        database: db.value,
        error: { message, code: 'scope_refused' },
      },
    );
  }
  const engineStop = db.ok ? undefined : stopReason(db.error);
  if (!db.ok && engineStop !== undefined) {
    const error = describeError(db.error);
    const { findings, decisions } = db.error as {
      findings?: unknown;
      decisions?: readonly Decision[];
    };
    const tables =
      engineStop === 'decision_needed'
        ? [...new Set((decisions ?? []).map((d) => d.table))]
        : tablesOf(findings);
    const stopped =
      engineStop === 'retention_forbids'
        ? { ...forbidden(verdict), tables }
        : engineStop === 'plan_changed'
          ? stoppedRun(engineStop, { why: differences.length > 0 ? differences : [error.message] })
          : {
              ...stoppedRun(engineStop, {
                names: tables,
                ...(engineStop === 'scope_refused' ? { why: refusalsPl(findings) } : {}),
              }),
              ...(tables.length > 0 ? { tables } : {}),
              ...(engineStop === 'decision_needed' ? { decisions: [...(decisions ?? [])] } : {}),
            };
    return stop(stopped, `${error.message} No provider was called.`, {
      status: 'failed',
      durationMs: db.ms,
      error,
    });
  }

  if (db.ok && verdict && !verdict.allowed && verdict.overridden !== true) {
    const tables = [...new Set(verdict.keeps.map((k) => k.table))];
    const message = `The real run would refuse: the retention rules do not allow it (${tables.join(', ')}).`;
    return stop({ ...forbidden(verdict), tables }, message, {
      status: 'failed',
      durationMs: db.ms,
      database: db.value,
      error: { message, code: 'retention_forbids' },
    });
  }
  if (db.ok && plan === undefined) {
    // A dry run, or a run that finishes an earlier one and changes nothing in the database. With
    // another `DatabaseConnector`, which did not ask, the change is made and can only be recorded.
    const differ = compare(db.value.plan);
    if (differ.length > 0 && db.value.subjectFound === false)
      return stop(
        stoppedRun('plan_changed', { why: differ }),
        'The run would not do what the plan says. Nothing was changed and no provider was called.',
        { status: 'skipped', durationMs: db.ms, database: db.value },
      );
  }

  // 4. Providers. Their changes cannot be undone, so they wait for the database.
  if (db.ok) log({ type: 'phase', phase: 'providers' });
  const callProvider = async (c: SaasConnector, i: number) => {
    log({ type: 'provider', connector: c.name, state: 'started' });
    const r = await timed(() => c.erase(identities[i] ?? {}, options.mode, { dryRun }));
    log({ type: 'provider', connector: c.name, state: 'finished' });
    return r;
  };
  const saas = db.ok ? await Promise.all(options.saas.map(callProvider)) : [];

  const reports: ConnectorReport[] = [
    db.ok
      ? {
          connector: 'postgres',
          type: 'postgres',
          status: 'succeeded',
          durationMs: db.ms,
          database: db.value,
        }
      : {
          connector: 'postgres',
          type: 'postgres',
          status: 'failed',
          durationMs: db.ms,
          error: describeError(db.error),
        },
  ];
  if (!db.ok)
    reports.push(...idle(options.saas, 'not started: the database change did not succeed'));
  options.saas.forEach((c, i) => {
    const r = saas[i];
    if (!r) return;
    reports.push(
      r.ok
        ? {
            connector: c.name,
            type: c.type,
            status: r.value.status,
            durationMs: r.ms,
            steps: r.value.steps,
            retained: r.value.retained,
            ...(r.value.note !== undefined ? { note: r.value.note } : {}),
            ...(r.value.coverage
              ? { coverage: withAccount(r.value.coverage, accounts[i]?.state === 'accepted') }
              : {}),
          }
        : {
            connector: c.name,
            type: c.type,
            status: 'failed',
            durationMs: r.ms,
            error: describeError(r.error),
          },
    );
  });
  // 5. Post-erasure steps (e.g. consent ledger proof) only once the database erasure succeeded.
  const dbSucceeded = reports[0]?.status === 'succeeded';
  // With no such subject the run erased nothing. Recording an erasure would be a false proof.
  const nobody = db.ok && db.value.subjectFound === false;
  const unverified = !dryRun && db.ok && db.value.unverified === true;
  const rowsLeft = !dryRun && db.ok && db.value.steps.some((s) => (s.remaining ?? 0) > 0);
  for (const step of options.postErasure ?? []) {
    if (unverified) {
      reports.push({
        connector: step.name,
        type: step.type,
        status: 'skipped',
        durationMs: 0,
        note: 'not run: the connection broke before the result of the deletion could be checked',
        coverage: notStarted(),
      });
      continue;
    }
    if (rowsLeft) {
      reports.push({
        connector: step.name,
        type: step.type,
        status: 'skipped',
        durationMs: 0,
        note: 'not run: rows of this person are still in the database',
        coverage: notStarted(),
      });
      continue;
    }
    if (nobody && !earlier) {
      reports.push({
        connector: step.name,
        type: step.type,
        status: 'skipped',
        durationMs: 0,
        note: 'not run: no subject with this key was found, so there was no erasure to record',
        coverage: [{ resource: '*', state: 'unknown', reason: 'subject_not_found', count: null }],
      });
      continue;
    }
    if (!dbSucceeded) {
      reports.push({
        connector: step.name,
        type: step.type,
        status: 'skipped',
        durationMs: 0,
        note: 'not run: the database erasure did not succeed',
        coverage: notStarted(),
      });
      continue;
    }
    const r = await timed(() =>
      step.run(options.subject, { dryRun, ...(earlier ? { earlier } : {}) }),
    );
    reports.push(
      r.ok
        ? {
            connector: step.name,
            type: step.type,
            status: r.value.status,
            durationMs: r.ms,
            steps: r.value.steps,
            retained: r.value.retained,
            ...(r.value.note !== undefined ? { note: r.value.note } : {}),
            ...(r.value.coverage ? { coverage: r.value.coverage } : {}),
          }
        : {
            connector: step.name,
            type: step.type,
            status: 'failed',
            durationMs: r.ms,
            error: describeError(r.error),
          },
    );
  }

  for (const r of reports)
    log({ type: 'connector', connector: r.connector, status: r.status, durationMs: r.durationMs });

  const hints: string[] = [];
  const failed = reports.filter((r) => r.status === 'failed').map((r) => r.connector);
  const failedSaas = failed.filter((n) => names.has(n));
  const failedSteps = (options.postErasure ?? [])
    .map((s) => s.name)
    .filter((n) => failed.includes(n));
  const commitUnknown = !db.ok && db.error instanceof CommitUnknownError;
  const lost = reports.filter((r) => r.error?.outcome === 'unknown').map((r) => r.connector);
  if (lost.length > 0) {
    hints.push(
      `Do not repeat ${lost.join(', ')} yet: the answer was lost and the change may have been made. ` +
        'Look at the provider first, then confirm the result in the decisions file of request-status or run again.',
    );
  }
  if (failedSaas.length > 0) {
    hints.push(
      `Re-run to retry ${failedSaas.join(', ')}. An answer may have been lost after the provider acted, ` +
        'so compare the report with the provider before you close the request.',
    );
    if (!dryRun && db.ok) {
      const ids =
        'Pass the external ids through an environment variable ' +
        '(CLI: --saas-identity-env <connector>.<field>=<VARIABLE>, e.g. stripe.customerId=STRIPE_ID)';
      if (options.mode !== 'delete')
        hints.push(`The identifiers of the person are already anonymised in the database. ${ids}.`);
      else
        hints.push(
          'The identifiers of the person are no longer in the database. ' +
            (code !== undefined
              ? `Without the code of this run a later run finds nobody and calls no provider. ${ids} together with --finish-earlier-erasure ${code}`
              : 'This run could not make a code for a later run, so a later run finds nobody and calls no provider. ' +
                `Finish at the provider by hand. If the person is still in the database, run again. ${ids}.`),
        );
    }
  }
  if (notCompared.length > 0)
    hints.push(
      `The typed id ${notCompared.join(', ')} could not be compared with the database: it holds none for this person. Make sure whose it is.`,
    );
  const notRecorded = (options.postErasure ?? []).filter(
    (s) => failedSteps.includes(s.name) || commitUnknown || unverified,
  );
  if (!dryRun && notRecorded.length > 0) {
    hints.push(
      `The erasure is not recorded in: ${notRecorded.map((s) => s.name).join(', ')}. ` +
        whyNotRecorded(code, options.mode, {
          pending,
          repeated: earlier !== undefined,
          inUse: reports.some(
            (r) => failedSteps.includes(r.connector) && r.error?.code === 'SAFETY',
          ),
        }),
    );
  }
  if (rowsLeft) {
    hints.push(
      'Rows of this person are still in the database after the run, because a trigger kept them or other rows need them. ' +
        'The erasure was not recorded. Remove the cause and run again. If the main row of the person is ' +
        'already gone, the rest has to be removed and documented by hand.',
    );
  }
  if (!db.ok) {
    hints.push(
      commitUnknown
        ? 'It is not known whether the database change was made. Check whether the subject still exists before you run again.'
        : 'The database transaction was rolled back; no database rows were changed.',
    );
    if (options.saas.length > 0) {
      hints.push('No provider was called, because the database goes first.');
      if (commitUnknown && code !== undefined)
        hints.push(
          `If the person is gone, finish the providers with --finish-earlier-erasure ${code} and the external ids (--saas-identity-env). ` +
            'If the person is still there, run the same command again.',
        );
    }
  }
  return finish(reports, {
    hints,
    // The plan of a dry run that failed halfway is no plan: a provider did not answer.
    ...(plan && !(dryRun && reports.some((r) => r.status === 'failed')) ? { plan } : {}),
    ...(verdict
      ? {
          retention: {
            ...verdict,
            ...(overrideRetention !== undefined && !verdict.allowed
              ? { override: { reason: overrideRetention.trim() } }
              : {}),
          },
        }
      : {}),
  });
}
