import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { CommitUnknownError, StonekeepError, dateInZone, looksPersonal } from '@stonekeep/core';
import type {
  Decision,
  DeleteMode,
  DeleteOptions,
  DatabaseTarget,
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
  MORE_TIME,
  RESERVED_CONNECTOR_NAMES,
  assessRequest,
  type RequestAssessment,
  type ResourceCoverage,
  type RetentionApproval,
  sealOf,
} from './coverage.js';
import { HttpError, type WriteOutcome } from './http.js';
import type { PostErasureStep } from './ledger-step.js';
import { asAgreed, comparePlan, makePlan, type AccountState, type PlanRecord } from './plan.js';
import { ALL_HERS, EndlessListError, idList, namesDisagree } from './plugins/shared.js';
import { historyOf, type KnownRecord, type PickedRecords, type RecordAnswer } from './records.js';
import type { RetainedRecords, SaasConnector, SaasStep, SubjectIdentity } from './types.js';

/** What the orchestrator needs from the database side (PostgresConnector satisfies it). */
export interface DatabaseConnector {
  /** MySQL or MariaDB; nothing for PostgreSQL. Names the database in every text, also when it fails. */
  readonly server?: 'mysql' | 'mariadb' | 'sqlite' | undefined;
  /** Which database this is. Known after `identify`; missing when it did not answer. */
  readonly target?: DatabaseTarget | undefined;
  lookupSubject(
    subject: string,
    columns: readonly string[],
  ): Promise<Record<string, string | null> | null>;
  delete(subject: string, mode: DeleteMode, options: DeleteOptions): Promise<DeleteResult>;
  /** Needed to finish an erasure that an earlier run could not record. */
  checkErasure?(subject: string, transactionId: string): Promise<ErasureCheck>;
  /** Functions of the database that reading alone may start. */
  ownCode?(): readonly { function: string }[];
  /** Asked once before `finishCode`, whose key depends on the server. Never fails. */
  identify?(): Promise<void>;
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
  /** The run stopped because the search had no time left. */
  outOfTime?: true;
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
    /** Somebody changed the tables of the database while the run was reading them. */
    | 'schema_changed'
    /** Rows of the plan were still there at the end, e.g. after a trigger that only marks them. */
    | 'rows_stayed'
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
  /** Of an outside service: does its key open real data? Missing where nothing tells. */
  environment?: 'live' | 'test';
  /** Postgres plan/result (identifiers and counts only). */
  database?: DeleteResult;
  /** For the database: MySQL or MariaDB, also when there is no result. */
  server?: 'mysql' | 'mariadb' | 'sqlite';
  steps?: SaasStep[];
  /** Why records at the service were taken for hers, and what happens to them. */
  records?: PickedRecords[];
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
  /** Ties the id to the plan and so to the person. See `sealOf`. */
  seal?: string;
  operation: 'delete';
  mode: DeleteMode;
  dryRun: boolean;
  /** Which database this was. Missing when it did not answer. */
  target?: DatabaseTarget;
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
  /** Services of the config that a person left out of this run. Nobody asks them, and the request stays open. */
  leftOut?: readonly { name: string; type: string }[];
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
  /** That plan was on the screen a moment ago, in the same command: nobody has a code to type. */
  planShownHere?: boolean;
  /** Account id per connector that a person accepted once. Another one stops the run. */
  acceptedAccounts?: Readonly<Record<string, string>>;
  /**
   * What people said earlier about records at the services, and where to keep what this run adds. `save`
   * is called in a real run only, before anything is changed: when it throws, nothing is.
   */
  records?: {
    known: readonly KnownRecord[];
    /** Makes the marks in that list. Default: the key of the database. */
    keyed?: (subject: string, context: string) => string | undefined;
    save?: (added: readonly RecordAnswer[]) => void;
  };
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
const ENDLESS_LIST = 'list_without_end';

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
  if (error instanceof EndlessListError) return { message: error.message, code: ENDLESS_LIST };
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
  'schema_changed',
  'rows_stayed',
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

const PEOPLE_HIDDEN_PL =
  'Nie wiadomo, czy jest osoba o tym kluczu: baza ukrywa przed tym kontem część wierszy tabeli osób (row level security). Uruchom to samo polecenie kontem, które widzi wszystkie wiersze.';
const NOTHING_PL = 'Niczego nie zmieniono i nie wywołano żadnego dostawcy.';
/** The same where reading alone may have started functions of the shop: nobody here can tell. */
const truly = (message: string, ran: readonly { function: string }[]): string =>
  ran.length === 0
    ? message
    : message.replace(
        NOTHING_PL,
        `Program niczego w bazie nie zmienił i nie wywołał żadnego dostawcy. Samo czytanie mogło jednak uruchomić funkcje tej bazy: ${[...new Set(ran.map((c) => c.function))].join(', ')}. Czy coś zrobiły poza nią, tego program nie widzi.`,
      );

const REFUSED_PL: Readonly<Partial<Record<ScopeFinding['cause'], string>>> = {
  key_loop: 'dwie tabele wskazują się nawzajem kluczami, które nie mogą być puste',
  inherited_table: 'tabela dziedzicząca po tabeli z planu ma wiersze tej osoby',
  shared_key: 'wiersze łączy z osobą wartość, którą ma też inna osoba, więc nie wiadomo, czyje są',
  collation_key:
    'klucz obcy łączy te wiersze z wierszem osoby tylko dlatego, że kolumna nadrzędna nie rozróżnia wielkości liter albo spacji na końcu (COLLATE NOCASE lub RTRIM), a wartość jest w nich zapisana inaczej niż u niej. SQLite sam by je usunął albo zmienił razem z jej wierszem, a plan ich nie liczy. Sprawdź, czyje są, i zapisz w nich tę wartość dokładnie tak jak w wierszu osoby albo je przepnij, potem zrób plan jeszcze raz',
  needed_outside:
    'wiersze w innym schemacie wskazują wiersze z planu kluczem, który nie może być pusty; najpierw rozstrzygnij, co z nimi',
  large_object_shared:
    'duży obiekt (plik w bazie), który wskazuje wiersz tej osoby, wskazuje też wiersz, który zostaje, a działa tu wyzwalacz, który może go usunąć. Nadaj tym wierszom osobne obiekty',
  no_replica_identity:
    'tabela jest publikowana (replikacja logiczna) razem z usuwaniem, ale nie ma REPLICA IDENTITY, więc serwer odmówi usunięcia. Ustaw ją: ALTER TABLE ... REPLICA IDENTITY',
};
const UNSUPPORTED_PL: Readonly<Record<UnsupportedReason, string>> = {
  organisation:
    'ludzie i firma, do której należą, wskazują się nawzajem (pracownicy i klienci wielu firm w jednej tabeli). Takiej bazy usuwanie jeszcze nie obsługuje, bo z kluczy nie widać, czyje są dane. Możesz wyczyścić dane osoby w jej wierszu: --mode anonymize',
  server_version: 'serwer PostgreSQL jest starszy niż wersja 13, dla której to napisano',
  server_untested:
    'na tej wersji serwera usuwania nie sprawdzono. Zmiany działają tylko na dokładnie sprawdzonych wersjach i z ich ustawieniami. Podgląd i kopia danych działają',
  cluster:
    'to klaster Galera. Zmiany zatwierdza kilka serwerów naraz, a tego nie sprawdzono. Podgląd i kopia danych działają',
  just_changed:
    'funkcję, którą uruchamia wyzwalacz, zmieniono przed chwilą, a to konto nie widzi jej treści. Zrób plan jeszcze raz za kilka sekund',
  no_proof:
    'to konto bazy nie pozwala sprawdzić, co naprawdę zmieniono, albo nie widzi całej bazy. Potrzebuje praw SELECT, UPDATE, DELETE i TRIGGER do tej bazy oraz PROCESS (GRANT PROCESS ON *.*)',
  no_transactions:
    'tabela nie ma transakcji (np. MyISAM), więc po błędzie nie dałoby się cofnąć zmian. Administrator może ją zmienić na InnoDB',
  platform:
    'to baza WordPressa lub PrestaShop. Te programy trzymają dane także w plikach, pamięci podręcznej i drugim magazynie zamówień, więc zapis wprost do bazy mógłby uszkodzić sklep. Usuń dane narzędziem sklepu, a potem porównaj wynik: stonekeep export --dry-run',
  no_row_key: 'tabela nie ma klucza, więc nie da się wskazać dokładnie tych wierszy',
  versioned: 'tabela zachowuje usunięte wiersze (WITH SYSTEM VERSIONING), więc dane by zostały',
  beyond:
    'wyzwalacz zapisuje do widoku, do tabeli bez transakcji albo do miejsca, którego to konto nie widzi. Co dzieje się dalej, tego program nie sprawdzi, a wycofanie tego nie cofnie, więc zatwierdzenie wyzwalacza tu nie pomaga. Zmień wyzwalacz albo wyłącz go na czas usuwania',
  sqlite_table:
    'tej tabeli pliku SQLite program nie zmieni: to tabela wirtualna albo jej tabela pomocnicza, tabela bez klucza i bez rowid albo tabela z kluczem obcym, którego SQLite nie umie sprawdzić',
  sqlite_trigger_virtual:
    'wyzwalacz tej tabeli zapisuje do tabeli wirtualnej, na przykład do indeksu pełnotekstowego (FTS), który aplikacja sama utrzymuje wyzwalaczami. Tego, co moduł takiej tabeli zmienia we własnych tabelach, program nie policzy, więc każda zmiana skończyłaby się wycofaniem. Tych wierszy program tu nie zmieni: usuń je narzędziem aplikacji',
  sqlite_collation:
    'klucz obcy tej tabeli porównuje teksty według reguły (COLLATE), której program nie zna, więc nie policzy, których wierszy SQLite sam by dosięgnął. Zna BINARY, NOCASE i RTRIM',
};
const CASCADE_PL =
  'baza sama usunęłaby też wiersze spoza planu (ON DELETE CASCADE); najpierw przenieś lub zabezpiecz te wiersze albo zmień klucz obcy';

/** What can leave the transaction, in words, with the name to look for in the database. */
export function wayPl(name: string): string {
  const what = name.startsWith('COPY TO PROGRAM')
    ? 'polecenie COPY TO PROGRAM, które uruchamia program na serwerze bazy, a to konto ma do niego prawo'
    : name === 'file_fdw'
      ? 'rozszerzenie file_fdw, które czyta pliki serwera i uruchamia programy'
      : name.endsWith('_fdw')
        ? `rozszerzenie ${name}, które daje dostęp do tabel na innym serwerze`
        : name === 'dblink'
          ? 'rozszerzenie dblink, które wysyła zapytania do innej bazy'
          : /^(?:http|pg_net|pgsql-http)$/.test(name)
            ? `rozszerzenie ${name}, które wysyła zapytania do internetu`
            : /^(?:pl\w+u|plpython\w*)$/.test(name)
              ? `język ${name}, w którym funkcja może zrobić wszystko, co może serwer`
              : `${name} (rozszerzenie, język albo sterownik innego serwera)`;
  return name.endsWith('(SECURITY DEFINER)')
    ? 'funkcja z prawami administratora (SECURITY DEFINER), która może uruchomić program na serwerze bazy (COPY TO PROGRAM)'
    : what;
}

/** All functions once, and one block that accepts them after a person has read them. */
function unseenPl(found: readonly ScopeFinding[]): string {
  const names = found.map((f) => f.function ?? f.table);
  const ways = [...new Set(found.flatMap((f) => f.outside ?? []))];
  const of = (state: ScopeFinding['accepted']): string[] =>
    found.filter((f) => f.accepted === state).map((f) => f.function ?? f.table);
  const [changed, unmarked] = [of('changed'), of('unmarked')];
  const blind = found.filter((f) => f.blind && !f.bodyUnread).map((f) => f.function ?? f.table);
  const unread = found.filter((f) => f.bodyUnread).map((f) => f.function ?? f.table);
  // PostgreSQL gives every finding its line; a finding without one is beyond what a person can accept.
  const open = found.filter((f) => f.accept !== undefined || f.outside !== undefined);
  const fixed = found.filter((f) => !open.includes(f)).map((f) => f.function ?? f.table);
  return (
    `W tej bazie jest coś, co sięga poza transakcję${ways.length > 0 ? `: ${ways.map(wayPl).join('; ')}` : ''}. Wycofanie zmian w bazie tego nie cofnie. ` +
    `Mogą z tego korzystać: ${names.join(', ')}. ` +
    (changed.length > 0
      ? `${changed.length === 1 ? 'Zmieniona' : 'Zmienione'} od akceptacji: ${changed.join(', ')}. Przeczytaj ${changed.length === 1 ? 'ją' : 'je'} jeszcze raz. `
      : '') +
    (unmarked.length > 0
      ? `Bez znacznika treści w konfiguracji: ${unmarked.join(', ')}. Wpis z samą nazwą nie wystarcza, bo nie mówi, co wtedy przeczytano. `
      : '') +
    `Wyzwalacz, reguła, wartość domyślna albo indeks może je uruchomić przy każdej zmianie wiersza. ` +
    // MySQL and MariaDB: what this login does not see has no mark, so no line would ever be enough.
    (fixed.length > 0
      ? `Tego nie da się zatwierdzić, bo to konto bazy nie widzi ${fixed.length === 1 ? 'jego treści' : 'ich treści'}: ${fixed.join(', ')}. Daj mu prawo do treści albo zmień wyzwalacz. `
      : '') +
    (unread.length > 0
      ? `Program nie widzi treści: ${unread.join(', ')}. To konto bazy może ${unread.length === 1 ? 'ją uruchomić, ale nie przeczytać' : 'je uruchomić, ale nie przeczytać'}, więc nikt tu nie sprawdził, co ${unread.length === 1 ? 'robi' : 'robią'}. Przeczytaj ${unread.length === 1 ? 'ją' : 'je'} kontem, które widzi treść, zanim ${unread.length === 1 ? 'ją zatwierdzisz' : 'je zatwierdzisz'}. `
      : '') +
    (open.length === 0
      ? ''
      : // Only where the account is the one reason: no dblink, and no function with the rights of an administrator.
        (ways.length > 0 && ways.every((w) => w === 'COPY TO PROGRAM')
          ? `Najprościej: połącz się kontem właściciela bazy bez uprawnień administratora. Wtedy ${names.length === 1 ? 'ta funkcja nie może' : 'te funkcje nie mogą'} wyjść poza transakcję i nie trzeba ${names.length === 1 ? 'jej' : 'ich'} zatwierdzać. Albo: osoba`
          : 'Osoba') +
        ` odpowiedzialna może je przeczytać i zatwierdzić po nazwie. Zostaw tylko to, co przeczytała: retentionApprovals: [${open
          .map((f) => f.accept ?? f.function ?? f.table)
          .map(
            (n) =>
              `{ connector: postgres, resource: '${`trigger-function:${n}`.replaceAll("'", "''")}', reference: 'dlaczego', approvedBy: 'właściciel sklepu', approvedOn: 'RRRR-MM-DD' }`,
          )
          .join(', ')}].`) +
    (blind.length > 0
      ? ` Co uruchamia ${blind.join(', ')} albo co tam trafia, tego nazwy w treści nie pokazują (EXECUTE, biblioteka w C albo język, którego kodu program nie czyta, np. plperlu), więc późniejszej zmiany program nie zauważy. Dopisz reviewBy z datą następnego sprawdzenia.`
      : '')
  );
}

/** One clause for each reason, with its tables. */
export function refusalsPl(findings: unknown): string[] {
  if (!Array.isArray(findings)) return [];
  const groups = new Map<string, Set<string>>();
  const blind = new Set<string>();
  const unseen = (findings as ScopeFinding[]).filter((f) => f.cause === 'unseen_function');
  for (const f of findings as ScopeFinding[]) {
    if (f.cause === 'unseen_function') continue;
    const why =
      (f.untested !== undefined ? untestedPl(f.untested) : undefined) ??
      (f.why !== undefined ? UNSUPPORTED_PL[f.why] : undefined) ??
      REFUSED_PL[f.cause] ??
      CASCADE_PL;
    // Nobody could count or look at what the database would delete there: said with the table.
    if (f.cause === 'cascade_outside_plan' && f.unread?.length) blind.add(f.table);
    groups.set(
      why,
      (groups.get(why) ?? new Set()).add(
        f.publication === undefined ? f.table : `${f.table} (publikacja ${f.publication})`,
      ),
    );
  }
  const unreadPl = (tables: ReadonlySet<string>): string => {
    const these = [...tables].filter((t) => blind.has(t));
    if (these.length === 0) return '';
    const which =
      tables.size === 1
        ? 'Tej tabeli'
        : these.length === 1
          ? `Tabeli ${these[0] ?? ''}`
          : `Tabel ${these.join(', ')}`;
    return ` ${which} ta rola nie może czytać, więc nie wiadomo, ile to wierszy i czyje: uruchom polecenie rolą, która może ${these.length === 1 ? 'ją' : 'je'} czytać.`;
  };
  // 4. The lines that take a right away, so that the owner knows what to change.
  const grants = [...new Set((findings as ScopeFinding[]).flatMap((f) => f.grants ?? []))];
  const each = (findings as ScopeFinding[]).some((f) => f.grantsBy === 'each');
  return [
    ...[...groups].map(([why, tables]) => `${[...tables].join(', ')}: ${why}.${unreadPl(tables)}`),
    ...(grants.length > 0
      ? [
          each
            ? `Do tej bazy pasuje kilka wierszy GRANT, a program nie umie rozróżnić, jak serwer łączy z nich prawa. Sprawdził więc każdy z osobna i ${grants.length === 1 ? 'ten nie daje' : 'te nie dają'} tego prawa: ${grants.join('; ')}. Daj potrzebne prawa w jednym wierszu dla tej bazy albo popraw ${grants.length === 1 ? 'ten' : 'te'}.`
            : grants.some(isPattern)
              ? `Serwer bierze pod uwagę ${grants.length === 1 ? 'ten wiersz' : 'te wiersze'}, choć ${grants.length === 1 ? 'pasuje' : 'pasują'} też do innych baz, i ${grants.length === 1 ? 'nie daje' : 'nie dają'} tego prawa: ${grants.join('; ')}. Popraw ${grants.length === 1 ? 'go' : 'je'} albo usuń.`
              : `Serwer bierze prawa w tej bazie z ${grants.length === 1 ? 'tego wiersza' : 'tych wierszy'} GRANT, a ${grants.length === 1 ? 'nie ma w nim' : 'nie ma w nich'} tego prawa: ${grants.join('; ')}. Dopisz je tam.`,
        ]
      : []),
    ...(unseen.length > 0 ? [unseenPl(unseen)] : []),
  ];
}

/**
 * Why this server is not a tested one, from the list of the engine: another version, or a tested version with
 * a setting other than the proven one. A finding of an older version has no details and gets the general text.
 */
function untestedPl(u: NonNullable<ScopeFinding['untested']>): string {
  const value = (v: string | null): string =>
    v === null ? 'brak (serwer go nie ma)' : v === '' ? 'puste' : v;
  return u.setting === undefined
    ? `ten serwer (${u.server}) nie jest wersją, na której sprawdzono usuwanie. Sprawdzone: ${u.tested}. Podgląd i kopia danych działają`
    : `ta wersja serwera (${u.server}) jest sprawdzona, ale z innym ustawieniem: ${u.setting.name} jest tu ${value(u.setting.here)}, a sprawdzono przy ${value(u.setting.proven)}. To ustawienie decyduje o tym, co program czyta i zmienia, więc zmiany działają tylko przy sprawdzonej wartości. Podgląd i kopia danych działają`;
}

/** A line of GRANT whose database is a pattern: `_` or `%` without a backslash in front. */
const isPattern = (line: string): boolean =>
  /(?<!\\)[_%]/.test(/ ON [`"]((?:[^`"]|``|"")+)[`"]\.\* TO /.exec(line)?.[1] ?? '');

/** The line that accepts columns a trigger fills from others. */
const derivedLine = (columns: readonly string[]): string =>
  `retentionApprovals: [${columns.map((c) => `{ connector: postgres, resource: '${`derived-column:${c}`.replaceAll("'", "''")}', reference: 'dlaczego', approvedBy: 'właściciel sklepu', approvedOn: 'RRRR-MM-DD' }`).join(', ')}]`;

/** A row that stays changed beyond the plan: what, probably why, and what a person can do. */
function changedPl(f: ScopeFinding): string[] {
  if (f.columns === undefined) return [];
  const where = `tabela ${f.table}, ${f.columns.length === 1 ? 'kolumna' : 'kolumny'} ${f.columns.join(', ')}`;
  if (f.holds === true)
    return [
      `Zatwierdzona kolumna po tym przebiegu nadal zawiera dane tej osoby: ${where}. Wyzwalacz nie wylicza jej z wyczyszczonych danych, więc popraw go.`,
    ];
  if (f.by === 'other')
    return [
      `Ktoś zmienił w tym samym czasie wiersz, który zostaje: ${where}. Uruchom jeszcze raz.`,
    ];
  const trigger = f.trigger === undefined ? 'wyzwalacz' : `wyzwalacz ${f.trigger}`;
  const rows =
    f.rows === null ? '' : `, wierszy: ${f.rows}, w tym wierszy innych osób: ${f.others ?? 0}`;
  return [
    `W wierszach, które zostają, zmieniło się coś, czego plan nie zmienia: ${where}${rows}. Zapewne robi to ${trigger}${f.by === 'either' ? ' albo ktoś zmienił ten wiersz w tym samym czasie; uruchom jeszcze raz' : ''}. ` +
      `Jeśli wyzwalacz tylko wylicza tę kolumnę z innych, osoba odpowiedzialna może to zatwierdzić${(f.others ?? 0) > 0 ? ' (dotyczy to też wierszy innych osób)' : ''}: ${derivedLine(f.columns.map((c) => `${f.table}.${c}`))}. W przeciwnym razie wyłącz go na czas usuwania.`,
  ];
}

/**
 * The alarm. The warning goes first: whoever reads in a hurry must not take the line that accepts a trigger
 * for the repair, and must not get that line at all where it would change nothing.
 */
function outsidePl(names: readonly string[], writes: readonly string[], undone: string): string {
  const never = names.filter((n) => !writes.includes(n));
  return [
    `UWAGA: razem z danymi tej osoby zmieniłyby się wiersze spoza planu: ${names.join(', ')}. Mogą należeć do innych osób. Zapewne robi to wyzwalacz w bazie. ${undone} i nie wywołano żadnego dostawcy.`,
    'Najpierw ktoś musi przeczytać treść tego wyzwalacza i powiedzieć, co on robi.',
    ...(never.length > 0
      ? [
          `Tego nie da się zatwierdzić (${never.join(', ')}): popraw wyzwalacz albo wyłącz go na czas usuwania, potem zrób nowy plan.`,
        ]
      : []),
    ...(writes.length > 0
      ? [
          `Zatwierdzenie niczego nie naprawia, tylko pozwala na taki zapis przy każdym następnym usunięciu. Jest dla tabel, w których ma on zostać, np. dla dziennika zmian, i tylko po sprawdzeniu, czy nie trafia tam kopia danych tej osoby. Wtedy osoba odpowiedzialna wpisuje w retentionApprovals: ${writes.map((n) => `connector: postgres, resource: 'trigger-table:${n}'`).join('; ')}. Kasowania wierszy w tych tabelach to nie obejmuje.`,
        ]
      : []),
  ].join(' ');
}

interface StopDetails {
  names?: readonly string[];
  /** What differs from the plan, or why the rules forbid the run. */
  why?: readonly string[];
  /** Columns, as `table.column`, that a person may accept as filled by a trigger. */
  accept?: readonly string[];
  /** Accepted functions with a hidden text that ran: what they wrote elsewhere stays. */
  partly?: readonly string[];
  /** Places this run had no time to search. */
  late?: readonly string[];
  /** For `unplanned_change`: tables where a person may accept what a trigger wrote. */
  writes?: readonly string[];
  /** See `planShownHere`. */
  here?: boolean;
}

function stoppedRun(
  reason: StoppedRun['reason'],
  {
    names = [],
    why = [],
    accept = [],
    partly = [],
    late = [],
    writes = [],
    here = false,
  }: StopDetails = {},
): StoppedRun {
  const list = names.join(', ');
  // Only where everything that ran is known. A function with a hidden text may have written past the rollback.
  const undone =
    partly.length === 0
      ? 'Zmiany w tej bazie wycofano'
      : `Zmiany w tabelach z transakcjami wycofano, ale zatwierdzone funkcje ${partly.join(', ')} mają treść, której program nie widzi: to, co zapisały gdzie indziej, mogło zostać`;
  const messagePl = {
    subject_not_found:
      why.length > 0
        ? `${why.join(' ')} ${NOTHING_PL}`
        : `Nie znaleziono osoby o tym kluczu. ${NOTHING_PL} Sprawdź klucz i to, czy dane usunięto wcześniej. Jeśli wcześniejszy przebieg usunął tę osobę, a późniejszy krok się nie udał, powtórz polecenie z kodem, który wtedy wypisano (--finish-earlier-erasure).`,
    subject_not_unique: `Pod tym kluczem jest więcej niż jedna osoba. ${NOTHING_PL} Ustaw w subject.key kolumnę z wartością niepowtarzalną.`,
    identity_mismatch: `Podany identyfikator różni się od zapisanego przy tej osobie: ${list}. ${NOTHING_PL} Sprawdź, czy nie należy do kogoś innego.`,
    scope_refused: `${why.length > 0 ? why.join(' ') : `${list}: ${CASCADE_PL}.`} ${NOTHING_PL}`,
    decision_needed: `Ktoś musi najpierw rozstrzygnąć, czyje są wiersze, czy wolno usunąć dokumenty albo co ma zostać we wpisie osoby: ${list}. ${NOTHING_PL} Pytania i gotowe odpowiedzi do konfiguracji pokazuje próba bez --apply.`,
    clock_differs: `Zegar tego komputera i zegar bazy różnią się o więcej niż dwa dni. ${NOTHING_PL} Od dat zależy, co wolno usunąć, więc najpierw ustaw właściwy czas.`,
    schema_changed: `Ktoś zmienił tabele bazy w trakcie tego przebiegu (np. migracja). ${NOTHING_PL} Poczekaj na koniec zmian i zrób nowy plan: uruchom próbę bez --apply.`,
    rows_stayed: `Baza zachowała wiersze, które plan usuwa albo zmienia: ${list}. ${why.length > 0 ? `Zapewne robi to wyzwalacz ${why.join(', ')}.` : 'Zapewne ktoś zmienił je w tym czasie.'} ${undone} i nie wywołano żadnego dostawcy. ${accept.length > 0 ? `Jeśli wyzwalacz tylko wylicza to z innych kolumn, osoba odpowiedzialna może to zatwierdzić: ${derivedLine(accept)}. W przeciwnym razie wyłącz go na czas usuwania.` : why.length > 0 ? 'Wyczyść w nich dane: to samo polecenie z --mode anonymize, albo wyłącz ten wyzwalacz na czas usuwania.' : 'Uruchom próbę bez --apply i obejrzyj nowy plan.'}`,
    identity_shared: `Ten sam identyfikator ma w bazie też inna osoba: ${list}. ${NOTHING_PL} Usunięcie u dostawcy skasowałoby i jej dane. Rozdziel konta u dostawcy albo popraw identyfikator przy tej osobie w bazie.`,
    provider_not_ready: `Dostawca nie jest gotowy. ${NOTHING_PL} ${why.join(' ')}`,
    unplanned_change:
      why.length > 0
        ? `${why.join(' ')} ${undone} i nie wywołano żadnego dostawcy.`
        : outsidePl(names, writes, undone),
    plan_changed: `To nie jest już plan, który był pokazany. ${NOTHING_PL} Różni się: ${why.join('; ')}. ${late.length > 0 ? `W tym przebiegu zabrakło czasu na przeszukanie: ${late.join(', ')}. Dlatego plan może się różnić, choć w bazie nic się nie zmieniło. Daj więcej czasu w konfiguracji łącznika, np. 5 minut: ${MORE_TIME}. Potem uruchom ` : 'Uruchom '}${here ? 'to samo polecenie jeszcze raz i obejrzyj nowy plan' : 'próbę bez --apply, obejrzyj nowy plan i użyj jego kodu'}.`,
    retention_forbids: `Reguły przechowywania nie pozwalają na to usunięcie${list === '' ? '' : `: ${list}`}. ${NOTHING_PL} ${why.join(' ')} Osoba odpowiedzialna może raz postanowić inaczej: --override-retention "powód i numer sprawy".`,
    account_changed: `Klucz otwiera inne konto dostawcy niż zaakceptowane: ${list}. ${NOTHING_PL} Sprawdź klucz. Jeśli konto zmieniono celowo, zaakceptuj nowe (--accept-account).`,
    changes_not_counted: `Serwer nie powiedział, ile wierszy zmieniono, więc nie widać zmian spoza planu. ${undone} i nie wywołano żadnego dostawcy. PostgreSQL: włącz track_counts dla tej roli. MySQL i MariaDB: konto potrzebuje prawa PROCESS, a na bardzo obciążonym serwerze spróbuj później.`,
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
  schema_changed: 'scope',
  rows_stayed: 'scope',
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
    return 'W rejestrze są nowsze zgody dla tego klucza. Człowiek musi rozstrzygnąć, czyje są.';
  // This run erased nobody, the one that issued the code did. The code stays valid.
  if (state.repeated)
    return 'Po usunięciu przyczyny powtórz to samo polecenie z tym samym kodem --finish-earlier-erasure.';
  if (mode !== 'delete' || !pending) return 'Usuń przyczynę i uruchom ponownie.';
  if (!pending.subjectFound)
    return 'W bazie nie było osoby o tym kluczu, więc nie ma usunięcia do zapisania. Sprawdź klucz.';
  if (!pending.complete)
    return 'Przed zatwierdzeniem (COMMIT) część wierszy tej osoby nadal była w bazie. Zanim uruchomisz ponownie, sprawdź, co zostało.';
  if (code === undefined)
    return (
      'Nie da się tego zapisać później, bo ta baza nie pozwala rozpoznać tamtego usunięcia. ' +
      'Sprawdź, czy tej osoby już nie ma, i udokumentuj to poza rejestrem.'
    );
  return (
    'Sprawdź, czy tej osoby już nie ma. Zwykłe powtórzenie niczego nie zapisze: po usunięciu przyczyny powtórz to samo polecenie ' +
    `z --finish-earlier-erasure ${code}`
  );
}

/** For a code of MySQL or MariaDB: as long as the law gives for an answer to the person. */
const FINISH_DAYS = 30;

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
  // Nobody but the code itself witnesses that deletion, so it does not count for ever.
  const days = ((options.now?.() ?? new Date()).getTime() - Number(time)) / 86_400_000;
  if (check.byRun === true && !(days <= FINISH_DAYS))
    throw refuse(
      `This code is older than ${FINISH_DAYS} days. Check at the providers by hand what is left of this person.`,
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
export const markOf = (type: string, id: string): string =>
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

/** Every column that some connector needs of her row. */
export const columnsFor = (
  saas: readonly Pick<SaasConnector, 'identityColumns' | 'compareColumns'>[],
): string[] => [
  ...new Set(saas.flatMap((c) => Object.values({ ...c.compareColumns, ...c.identityColumns }))),
];

/** The ids of this person at one provider, as her row says, and what is only compared with a record. */
export function identityFromRow(
  c: Pick<SaasConnector, 'identityColumns' | 'compareColumns'>,
  row: Readonly<Record<string, string | null>> | null,
): SubjectIdentity {
  const identity: SubjectIdentity = {};
  for (const [field, column] of Object.entries({ ...c.compareColumns, ...c.identityColumns })) {
    const value = row?.[column];
    // After an earlier anonymisation the row holds a placeholder. Searching a provider for it
    // would find nothing and look like proof that the person is not there.
    if (value !== null && value !== undefined && value !== '' && !PLACEHOLDER.test(value))
      identity[field] = value;
  }
  return identity;
}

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

/**
 * completed: nothing failed · failed: something failed and nothing succeeded · partial: a mix. A record
 * that is still there after its deletion is a failure, also when the provider answered politely.
 */
function overallStatus(reports: readonly ConnectorReport[]): DeletionReport['status'] {
  const failed = reports.some(
    (r) => r.status === 'failed' || r.coverage?.some((c) => c.cause === 'still_there'),
  );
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
  const report = await runOnce(given);
  const { target } = given.database;
  if (target !== undefined) report.target = target;
  report.seal = sealOf(report);
  const ran = given.database.ownCode?.() ?? [];
  if (report.stopped) report.stopped.messagePl = truly(report.stopped.messagePl, ran);
  return report;
}

async function runOnce(given: DeletionOptions): Promise<DeletionReport> {
  await given.database.identify?.();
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
  const leftOut = options.leftOut ?? [];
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
    reports: ConnectorReport[],
    extra: Partial<DeletionReport> = {},
  ): DeletionReport => {
    const server = options.database.server;
    const given = [
      ...reports.map((c) => {
        const environment = options.saas.find((s) => s.name === c.connector)?.environment;
        return environment === undefined ? c : { ...c, environment };
      }),
      ...leftOut.map((c): ConnectorReport => ({
        connector: c.name,
        type: c.type,
        status: 'skipped',
        durationMs: 0,
        note: 'pominięto na życzenie: ten przebieg obejmuje tylko bazę (--only-database). Usługi o nic nie pytano',
        coverage: [
          {
            resource: '*',
            // By hand or by a later run: a person can settle it either way.
            state: 'manual_required',
            reason: 'no_connector',
            count: null,
            cause: 'left_out',
          },
        ],
      })),
    ];
    const connectors =
      server === undefined
        ? given
        : given.map((c) =>
            c.connector === 'postgres' && c.server === undefined ? { ...c, server } : c,
          );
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
        ...leftOut.map((c) => c.name),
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
    const note = 'nie rozpoczęto: przebieg został zatrzymany';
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
              note: 'nie uruchomiono: nie ma osoby o tym kluczu, więc nie ma usunięcia do zapisania',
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
          note: 'nie rozpoczęto: sprawdzenie danych dostępowych się nie udało',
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
                note: 'nie rozpoczęto: nie udało się sprawdzenie danych dostępowych innego systemu',
                coverage: notStarted(),
              };
        }),
      ];
      return {
        ...finish(reports),
        status: 'failed',
        abortedAt: 'credentials',
        hints: [
          'Niczego nie zmieniono. Popraw dane dostępowe systemów, których sprawdzenie się nie udało, i uruchom ponownie.',
        ],
      };
    }
  }

  // 2. Identities (read-only, before the row can disappear).
  log({ type: 'phase', phase: 'identity' });
  const columns = columnsFor(options.saas);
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
        note: 'nie rozpoczęto: nie udało się odczytać tej osoby z bazy',
        coverage: notStarted(),
      })),
    ];
    return { ...finish(reports), hints: ['Niczego nie zmieniono.'] };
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
      { status: 'skipped', durationMs: 0, note: 'nie rozpoczęto', coverage: notStarted() },
    );
  }
  const differing: string[] = [];
  const notCompared: string[] = [];
  const identities = options.saas.map((c) => {
    const identity = identityFromRow(c, row);
    for (const [field, typed] of Object.entries(options.identityOverrides?.[c.name] ?? {})) {
      const known = identity[field];
      if (typed === undefined || typed === '') continue;
      // "All of them" and "not hers" are answers: there is nothing in the database to compare them with.
      if (known === undefined) {
        const answer = /^not[A-Z]\w*Ids$/.test(field) || idList(typed).includes(ALL_HERS);
        if (!answer) notCompared.push(`${c.name}.${field}`);
      } else if (!sameIdentity(field, known, typed)) differing.push(`${c.name}.${field}`);
      identity[field] = typed;
    }
    return identity;
  });
  if (differing.length > 0) {
    return stop(
      stoppedRun('identity_mismatch', { names: differing }),
      `The typed id differs from the one in the row of this person: ${differing.join(', ')}. ` +
        'Nothing was changed and no provider was called. Check whom the id belongs to.',
      { status: 'skipped', durationMs: 0, note: 'nie rozpoczęto', coverage: notStarted() },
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
      ...idle(
        options.saas,
        'nie rozpoczęto: nie udało się sprawdzić, czy identyfikator należy też do innej osoby',
      ),
    ];
    return { ...finish(reports), hints: ['Niczego nie zmieniono.'] };
  }
  const ofOthers = used.filter((u) => shared.value.includes(u.column)).map((u) => u.name);
  if (ofOthers.length > 0) {
    return stop(
      stoppedRun('identity_shared', { names: ofOthers }),
      `Another person in the database has the same id: ${ofOthers.join(', ')}. Nothing was changed and no provider was called.`,
      { status: 'skipped', durationMs: 0, note: 'nie rozpoczęto', coverage: notStarted() },
    );
  }
  const byDatabase = (of: string, context: string): string | undefined =>
    options.database.finishCode?.(of, context);
  const histories = options.saas.map((c, i) =>
    historyOf(
      options.records?.known ?? [],
      {
        connector: c.name,
        // Without the account nobody knows which answers belong here.
        system: accounts[i]?.state === 'unreadable' ? undefined : (accounts[i]?.mark ?? c.name),
      },
      options.subject,
      options.records?.keyed ?? byDatabase,
      byDatabase,
    ),
  );
  // Before the database: what a provider will refuse must not be found out after it.
  if (!dryRun) {
    const ready = await Promise.all(
      options.saas.map((c, i) =>
        timed(async () => (await c.precheck?.(identities[i] ?? {}, histories[i])) ?? []),
      ),
    );
    for (const h of histories) h.settle();
    // Also when the run stops here: the answers, and that there was a question, must not be lost.
    const added = histories.flatMap((h) => h.notes());
    if (added.length > 0) options.records?.save?.(added);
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
        { status: 'skipped', durationMs: 0, note: 'nie rozpoczęto', coverage: notStarted() },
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
  let late: readonly string[] = [];
  const compare = (facts: PlanFacts | undefined): string[] => {
    const at = now();
    late = facts?.late ?? [];
    plan = makePlan(
      {
        facts,
        accounts: accounts.map((a) => ({ ...a, state: a.state as AccountState })),
        records: histories.map((h) => h.planned()),
        person,
        mode: [
          options.mode,
          overrideRetention !== undefined,
          options.finishEarlierErasure !== undefined,
          // only where something was left out: every other plan keeps its code
          ...(leftOut.length > 0 ? [['left out', ...leftOut.map((c) => c.name).sort()]] : []),
        ],
      },
      at,
    );
    differences =
      dryRun || options.expectedPlan === undefined
        ? []
        : comparePlan(options.expectedPlan, plan, at);
    if (!dryRun && options.expectedPlan !== undefined && differences.length === 0)
      plan = asAgreed(options.expectedPlan, plan);
    return differences;
  };
  let verdict: RetentionVerdict | undefined;
  let code = options.finishEarlierErasure;
  let pending: PendingErasure | undefined;
  const beforeCommit = (state: PendingErasure): void => {
    pending = state;
    log({ type: 'phase', phase: 'commit' });
    if (state.transaction) issue(state, state.transaction);
  };
  const issue = (state: PendingErasure, transaction: { server: string; id: string }): void => {
    const { subjectFound, complete } = state;
    // A person who was never there, or is there still, must not get a code.
    if (options.mode !== 'delete' || !subjectFound || !complete) return;
    // Also those that were left out: a later run must not forget them.
    const systems = [...options.saas, ...leftOut].map((c) => c.name).sort();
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
  // A server that forgets its transactions: COMMIT was answered, and this run is the only witness.
  if (db.ok && !dryRun && pending?.afterCommit !== undefined && db.value.unverified !== true)
    issue(pending, pending.afterCommit);
  if (db.ok) verdict = db.value.retention;
  else verdict = verdictOf(db.error);
  if (db.ok && db.value.subjectFound === false && !earlier) {
    return stop(
      stoppedRun('subject_not_found', db.value.peopleHidden ? { why: [PEOPLE_HIDDEN_PL] } : {}),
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
        note: 'nie rozpoczęto: czeka na decyzję',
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
    const { findings, decisions, partly } = db.error as {
      findings?: unknown;
      decisions?: readonly Decision[];
      partly?: readonly string[];
    };
    const tables =
      engineStop === 'decision_needed'
        ? [...new Set((decisions ?? []).map((d) => d.table))]
        : tablesOf(findings);
    const stopped =
      engineStop === 'retention_forbids'
        ? { ...forbidden(verdict), tables }
        : engineStop === 'plan_changed'
          ? stoppedRun(engineStop, {
              why: differences.length > 0 ? differences : [error.message],
              late,
              here: options.planShownHere === true,
            })
          : {
              ...stoppedRun(engineStop, {
                names: tables,
                ...(partly === undefined ? {} : { partly }),
                ...(engineStop === 'scope_refused' ? { why: refusalsPl(findings) } : {}),
                ...(engineStop === 'unplanned_change'
                  ? {
                      why: (findings as ScopeFinding[]).flatMap(changedPl),
                      writes: [
                        ...new Set(
                          (findings as ScopeFinding[]).flatMap((f) =>
                            f.noAccept === true || f.rows === null ? [] : [f.table],
                          ),
                        ),
                      ],
                    }
                  : {}),
                ...(engineStop === 'rows_stayed'
                  ? {
                      why: (findings as ScopeFinding[]).flatMap((f) =>
                        f.trigger === undefined
                          ? []
                          : [
                              `${f.trigger} (tabela ${f.table}${f.columns === undefined ? '' : `, ${f.columns.length === 1 ? 'kolumna' : 'kolumny'} ${f.columns.join(', ')}`})`,
                            ],
                      ),
                      accept: (findings as ScopeFinding[]).flatMap((f) =>
                        f.trigger === undefined
                          ? []
                          : (f.columns ?? []).map((c) => `${f.table}.${c}`),
                      ),
                    }
                  : {}),
              }),
              ...(tables.length > 0 ? { tables } : {}),
              ...(engineStop === 'decision_needed' ? { decisions: [...(decisions ?? [])] } : {}),
            };
    return stop(stopped, `${error.message} No provider was called.`, {
      status: 'failed',
      durationMs: db.ms,
      error:
        engineStop === 'plan_changed' && late.length > 0 ? { ...error, outOfTime: true } : error,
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
  if (db.ok && !dryRun && plan === undefined) {
    // A run that finishes an earlier one and changes nothing in the database. With another
    // `DatabaseConnector`, which did not ask, the change is made and can only be recorded.
    const differ = compare(db.value.plan);
    if (differ.length > 0 && db.value.subjectFound === false)
      return stop(
        stoppedRun('plan_changed', {
          why: differ,
          late,
          here: options.planShownHere === true,
        }),
        'The run would not do what the plan says. Nothing was changed and no provider was called.',
        { status: 'skipped', durationMs: db.ms, database: db.value },
      );
  }

  // 4. Providers. Their changes cannot be undone, so they wait for the database.
  if (db.ok) log({ type: 'phase', phase: 'providers' });
  const callProvider = async (c: SaasConnector, i: number) => {
    log({ type: 'provider', connector: c.name, state: 'started' });
    const r = await timed(() =>
      c.erase(identities[i] ?? {}, options.mode, {
        dryRun,
        ...(histories[i] ? { known: histories[i] } : {}),
      }),
    );
    log({ type: 'provider', connector: c.name, state: 'finished' });
    return r;
  };
  const saas = db.ok ? await Promise.all(options.saas.map(callProvider)) : [];
  // The plan also covers which records at the services would be changed, and only now they are known.
  if (db.ok && dryRun) compare(db.value.plan);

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
    for (const one of idle(options.saas, 'nie rozpoczęto: zmiana w bazie się nie udała'))
      reports.push(one);
  options.saas.forEach((c, i) => {
    const r = saas[i];
    if (!r) return;
    // A number that a person typed is no number from the database, whatever the field is called.
    const inRow = Object.keys(identityFromRow(c, row)).some(
      (f) => f !== 'email' && Object.hasOwn(c.identityColumns, f),
    );
    const picked = (histories[i]?.picked() ?? []).map((p) =>
      p.basis === 'linked' && !inRow ? { ...p, basis: 'named' as const } : p,
    );
    reports.push(
      r.ok
        ? {
            connector: c.name,
            type: c.type,
            status: r.value.status,
            durationMs: r.ms,
            steps: r.value.steps,
            ...(picked.length > 0 ? { records: picked } : {}),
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
        note: 'nie uruchomiono: połączenie zerwało się, zanim dało się sprawdzić wynik usunięcia',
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
        note: 'nie uruchomiono: wiersze tej osoby nadal są w bazie',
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
        note: 'nie uruchomiono: nie ma osoby o tym kluczu, więc nie ma usunięcia do zapisania',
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
        note: 'nie uruchomiono: usunięcie w bazie się nie udało',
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
      `Jeszcze nie powtarzaj: ${lost.join(', ')}. Odpowiedź zaginęła, a zmiana mogła zostać wykonana. ` +
        'Najpierw sprawdź u dostawcy, potem potwierdź wynik w pliku decyzji request-status albo uruchom ponownie.',
    );
  }
  const endless = reports.filter((r) => r.error?.code === ENDLESS_LIST).map((r) => r.connector);
  if (endless.length > 0)
    hints.push(
      `Lista u dostawcy nie ma końca: ${endless.join(', ')}. To był tylko odczyt i niczego tam nie zmieniono, więc samo ponowne uruchomienie nie pomoże. ` +
        'Sprawdź w panelu dostawcy, ile jest wpisów tej osoby, i zgłoś to dostawcy. Uruchom ponownie, gdy lista będzie się kończyć.',
    );
  if (failedSaas.length > 0) {
    const again = failedSaas.filter((n) => !endless.includes(n));
    if (again.length > 0)
      hints.push(
        `Uruchom ponownie, żeby powtórzyć: ${again.join(', ')}. Odpowiedź mogła zaginąć już po zmianie u dostawcy, ` +
          'więc przed zamknięciem wniosku porównaj raport ze stanem u dostawcy.',
      );
    if (!dryRun && db.ok) {
      const ids =
        'Identyfikatory zewnętrzne podaj przez zmienną środowiskową ' +
        '(--saas-identity-env <system>.<pole>=<ZMIENNA>, np. stripe.customerId=STRIPE_ID)';
      if (options.mode !== 'delete')
        hints.push(`Identyfikatory tej osoby są już w bazie wyczyszczone. ${ids}.`);
      else
        hints.push(
          'Identyfikatorów tej osoby nie ma już w bazie. ' +
            (code !== undefined
              ? `Bez kodu tego przebiegu następny nikogo nie znajdzie i nie wywoła żadnego dostawcy. ${ids} razem z --finish-earlier-erasure ${code}`
              : 'Ten przebieg nie mógł utworzyć kodu dla następnego, więc następny nikogo nie znajdzie i nie wywoła żadnego dostawcy. ' +
                `Dokończ ręcznie u dostawcy. Jeśli ta osoba nadal jest w bazie, uruchom ponownie. ${ids}.`),
        );
    }
  }
  const twoNames = options.saas.filter((_, i) => namesDisagree(identities[i] ?? {}));
  if (twoNames.length > 0)
    hints.push(
      `Kolumna identity.name mówi przy tej osobie co innego niż identity.firstName i identity.lastName (${twoNames.map((c) => c.name).join(', ')}). Liczy się tylko identity.name. Sprawdź, która nazwa jest prawdziwa, i zostaw w konfiguracji jedną.`,
    );
  if (notCompared.length > 0)
    hints.push(
      `Podanego identyfikatora ${notCompared.join(', ')} nie dało się porównać z bazą: nie ma go przy tej osobie. Upewnij się, czyj jest.`,
    );
  const notRecorded = (options.postErasure ?? []).filter(
    (s) => failedSteps.includes(s.name) || commitUnknown || unverified,
  );
  if (!dryRun && notRecorded.length > 0) {
    hints.push(
      `Usunięcie nie jest zapisane w: ${notRecorded.map((s) => s.name).join(', ')}. ` +
        whyNotRecorded(code, options.mode, {
          pending,
          repeated: earlier !== undefined,
          inUse: reports.some(
            (r) => failedSteps.includes(r.connector) && r.error?.code === 'SAFETY',
          ),
        }),
    );
  }
  if (leftOut.length > 0 && !dryRun && db.ok) {
    const names = leftOut.map((c) => c.name).join(', ');
    hints.push(
      `Usług nie ruszono, bo przebieg miał zmienić tylko bazę: ${names}. Jeśli to była kopia bazy, nic więcej nie rób: usługi są prawdziwe. ` +
        (options.mode === 'delete' && code !== undefined
          ? `Jeśli to baza, z której korzysta sklep, dokończ: to samo polecenie z --finish-earlier-erasure ${code} i identyfikatorami zewnętrznymi (--saas-identity-env), bez --only-database.`
          : 'Jeśli to baza, z której korzysta sklep, dokończ u dostawców ręcznie i zapisz wynik.'),
    );
  }
  if (rowsLeft) {
    hints.push(
      'Wiersze tej osoby nadal są w bazie, bo zatrzymał je wyzwalacz albo potrzebują ich inne wiersze. ' +
        'Usunięcia nie zapisano. Usuń przyczynę i uruchom ponownie. Jeśli głównego wiersza tej osoby już ' +
        'nie ma, resztę trzeba usunąć i udokumentować ręcznie.',
    );
  }
  if (!db.ok) {
    hints.push(
      commitUnknown
        ? 'Nie wiadomo, czy baza zatwierdziła zmianę. Zanim uruchomisz ponownie, sprawdź, czy ta osoba nadal jest w bazie.'
        : 'Baza wycofała transakcję: żaden wiersz nie został zmieniony.',
    );
    // 57014: the server ended a statement. The message of the error names no limit and no way on.
    if (!commitUnknown && /\b57014\b/.test(describeError(db.error).message))
      hints.push(
        'Zabrakło czasu: baza przerwała zapytanie (57014). Zwykle znaczy to, że trwało dłużej niż limit czasu jednego zapytania ' +
          `(connection.statementTimeoutMs, bez wpisu w konfiguracji 60 sekund). Daj więcej czasu w konfiguracji konektora, np. 5 minut: ${MORE_TIME}, i uruchom polecenie ponownie.`,
      );
    if (options.saas.length > 0) {
      hints.push('Nie wywołano żadnego dostawcy, bo baza jest pierwsza.');
      if (commitUnknown && code !== undefined)
        hints.push(
          `Jeśli tej osoby już nie ma, dokończ u dostawców z --finish-earlier-erasure ${code} i identyfikatorami zewnętrznymi (--saas-identity-env). ` +
            'Jeśli nadal jest, powtórz to samo polecenie.',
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
