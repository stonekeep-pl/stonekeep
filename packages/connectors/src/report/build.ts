/**
 * Builds the two report models from what the project already has: the deletion report, the case, the
 * map review, the plugin declarations and the names the owner gave to the data.
 *
 * Pure: no files, no clock, no network. The outcome is never taken from the files as it stands
 * there: the deletion report is assessed again and the case is replayed. Whatever is missing, old or
 * not understood leaves the report at `to_complete`.
 */
import {
  NOT_CARRIED_OUT_PL,
  RIGHTS,
  RIGHT_IDS,
  PILOT,
  RIGHT_RESULT_PL,
  StonekeepError,
  dateInZone,
  looksPersonal,
  parseCase,
  viewCase,
  type CaseStep,
  type CaseView,
  type DsarCase,
  type DsarEvent,
  type ReviewResult,
  type ReviewRule,
} from '@stonekeep/core';
import type { PluginCapabilities } from '../capabilities.js';
import { documentationReadPl } from '../capability-table.js';
import {
  OTHER_SYSTEM,
  PILOT_ENDS_PL,
  type AssessableConnector,
  type AssessableReport,
  confirmedPl,
  type ConnectorCoverage,
  type ManualConfirmation,
  type NextActionCode,
  type RequestAssessment,
  type RetentionApproval,
  searchTime,
} from '../coverage.js';
import { commitLabel, type ReportContext } from './context.js';
import { judgeRun, pair, recordedApprovals, savedResources } from './judge.js';
import {
  REPORT_VERSION,
  type ClientItem,
  type ClientReport,
  type TechnicalAppendix,
} from './types.js';

/**
 * Plain Polish names, written by the project. A name that repeats the technical one or looks like an
 * identifier does not count as a name. One that looks like personal data or a secret is refused.
 */
export interface ReportLabels {
  /** Project the names were written for. */
  project?: string | undefined;
  /** Database table, or entity of the data map, e.g. `{ users: 'Konta klientów' }`. */
  tables?: Readonly<Record<string, string>> | undefined;
  /** Connector name, e.g. `{ postgres: 'sklep' }`. Default: the name declared by the plugin. */
  systems?: Readonly<Record<string, string>> | undefined;
  /** Connector name -> kind of record, for a plugin that declares no names. */
  resources?: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined;
}

export interface ReportInput {
  /** Name of the business, as typed. */
  client: string;
  /** Who makes the report: firm, role, contact. */
  issuer?: string | undefined;
  project: string;
  caseNumber: string;
  /** YYYY-MM-DD in the controller's time zone. */
  today: string;
  /** Made from invented data. Marks the report as a simulation even after a real run. */
  demonstration?: boolean | undefined;
  labels?: ReportLabels | undefined;
  context: Omit<ReportContext, 'dirty'> & { dirty?: boolean | undefined };
  /** The run this report is about, when it is known from elsewhere. */
  runId?: string | undefined;
  /**
   * JSON of `stonekeep delete`. `project` and `caseNumber`: where the file came from, when known.
   * The formats do not name their project, so without them the origin is listed as not checked.
   */
  deletion?:
    | {
        project?: string | undefined;
        caseNumber?: string | undefined;
        report: AssessableReport;
        /** The unchanged file of `stonekeep delete`: then a part that was cut out of it is noticed. */
        savedFile?: boolean | undefined;
        /** SHA-256 of that file. */
        sha256?: string | undefined;
      }
    | undefined;
  /** Added to the approvals already recorded in the deletion report. */
  approvals?: readonly RetentionApproval[] | undefined;
  confirmations?: readonly ManualConfirmation[] | undefined;
  dsar?: { project?: string | undefined; case: DsarCase } | undefined;
  review?: { project?: string | undefined; result: ReviewResult } | undefined;
  /**
   * Entities of the data map. A report that did not keep its own summary is checked against them,
   * so that a table removed from it is missed. Compared loosely: `User` is found as `users`.
   */
  mapTables?: readonly string[] | undefined;
  /** `ConnectorRegistry.listCapabilities()`. */
  capabilities?:
    readonly { type: string; capabilities: PluginCapabilities | undefined }[] | undefined;
}

export interface BuiltReports {
  client: ClientReport;
  technical: TechnicalAppendix;
}

const ROLE = {
  controller: 'administrator danych',
  handler: 'osoba prowadząca sprawę',
  engineer: 'osoba techniczna',
} as const;

type Task = readonly [owner: string, text: string];
const WRONG_FILE =
  'Dołącz oryginalny plik z wykonania: w tym brakuje części albo zapisała go inna wersja programu';

export function buildReports(given: ReportInput): BuiltReports {
  // Both lists come from a file. What is not an entry at all decides nothing.
  const entries = <T>(list: readonly T[] | undefined): T[] =>
    (list ?? []).filter((x: T | null) => typeof x === 'object' && x !== null);
  const input: ReportInput = {
    ...given,
    approvals: entries(given.approvals),
    confirmations: entries(given.confirmations),
  };
  checkHeader(input);
  checkTexts(input);
  checkOrigins(input);
  const { project, caseNumber, today } = input;
  const report = input.deletion?.report;
  const runId = runIdOf(report);
  const assessment = report
    ? judgeRun(report, { ...input, savedFile: input.deletion?.savedFile })
    : undefined;
  const resources = assessment?.resources ?? [];
  const dsar = input.dsar ? parseCase(input.dsar.case) : undefined;
  const view = dsar ? viewCase(dsar, today) : undefined;
  const erasure = dsar && view ? currentErasure(dsar, view) : undefined;
  if (runId !== null)
    sameOrigin('The erasure recorded in the case', erasure?.closure?.reportId, runId);
  const simulation = input.demonstration === true || report?.dryRun === true;

  // Everything that names data comes first: the tasks below ask for the names that are missing.
  const names = createNames(input, resources);
  const tied = isRunOfCase(runId, dsar, erasure);
  const erasureRequested = !view || view.steps.some((x) => x.id === 'erase');
  // The case ended without the erasure. What the run left undone is then a result, not a task.
  const erase = view?.steps.find((x) => x.id === 'erase');
  const givenUp =
    tied && erase?.tried === true && erase.outcome === 'not_carried_out' && erase.cause
      ? NOT_CARRIED_OUT_PL[erase.cause]
      : undefined;
  // The case says that nothing changed. A change in the run then contradicts it.
  const untouched = givenUp !== undefined && erase?.partly !== true;
  const failures = new Map(
    (report?.connectors ?? []).flatMap((c: AssessableConnector | null) => {
      const failure = failureOf(c);
      return c && failure ? [[c.connector, failure] as const] : [];
    }),
  );
  const items = resources.map((r) =>
    toItem(r, names, { tied, givenUp, untouched, failure: failures.get(r.connector) }),
  );
  // What the case says about the erasure holds only as far as the run and the decisions do.
  const vouched = simulation || (tied && assessment?.canConfirm === true);
  const doubt: Doubt | undefined =
    vouched || erase?.outcome !== 'done'
      ? undefined
      : !report
        ? 'no_run'
        : tied
          ? 'contradicted'
          : 'other_run';
  const changes = toChanges(input.review?.result, input.context.policy !== null, names);
  const questions = changes.filter((c) => c.question !== null).length;
  const noSystems = !erasureRequested && !report;
  const scope = toScope(input, resources, names, { tied, noSystems });

  const due = view && view.answeredOn === undefined ? answerBy(view, today) : null;
  const tasks: Task[] = [
    ...(assessment?.nextActions ?? []).flatMap((a): Task[] => {
      const [owner, text] = ACTION[a.code];
      if (a.code === 'apply_plan') return [[owner, PILOT ? PILOT_ENDS_PL : text]];
      // The file itself is wrong, not one system of it.
      if (a.cause === 'report_inconsistent' && a.connector === undefined)
        return [[ROLE.engineer, WRONG_FILE]];
      // Nobody should act on the results of a run that may be about somebody else.
      if (!tied) return [];
      const about = resources.filter(
        (r) => r.connector === a.connector && r.resource === (a.resource ?? '*'),
      );
      if (givenUp !== undefined && about.some(isUndone)) return [];
      if (about.some(isAccount))
        return [
          [
            ROLE.engineer,
            `Sprawdź, czy klucz należy do konta firmy, i zaakceptuj konto raz: ${names.system(a.connector ?? '')}`,
          ],
        ];
      const at = names.resource(a.connector ?? '', a.resource ?? '*');
      if (a.cause === 'answer_lost')
        return [
          [
            ROLE.handler,
            `Najpierw sprawdź w panelu usługi, czy dane tej osoby jeszcze tam są, i zapisz wynik: ${at.system}`,
          ],
        ];
      if (a.resource !== undefined && about.some((r) => r.reason === 'no_report'))
        return [
          [
            ROLE.engineer,
            `Powtórz wykonanie, bo raport nic nie mówi o tym kroku: ${at.short} (${at.system})`,
          ],
        ];
      return [[owner, `${text}: ${at.short} (${at.system})`]];
    }),
    ...(report
      ? runTasks(input, report, resources, names, {
          tied,
          erasure,
          givenUp: givenUp !== undefined,
          untouched,
        })
      : noSystems || neverRan(erase)
        ? []
        : [[ROLE.engineer, 'Dołącz raport z wykonania wniosku w systemach'] as const]),
    ...caseTasks(view, report, assessment),
    ...(questions > 0
      ? [[ROLE.controller, `Rozstrzygnij pytania przy zmianach w danych (${questions})`] as const]
      : []),
    ...names.missing.map((m): Task => [
      ROLE.engineer,
      `Nadaj nazwę zrozumiałą dla klienta: ${m.short}`,
    ]),
    ...(names.hidden()
      ? [[ROLE.handler, 'Popraw zapis roli lub dowodu: bez nazw technicznych'] as const]
      : []),
  ];

  const settled =
    (assessment?.canConfirm === true ||
      givenUp !== undefined ||
      noSystems ||
      (!report && neverRan(erase))) &&
    view?.openSteps.length === 0 &&
    view.answeredOn !== undefined &&
    items.every((i) => i.status !== 'to_complete');
  if (simulation && !assessment?.nextActions.some((a) => a.code === 'apply_plan'))
    tasks.unshift([
      ROLE.engineer,
      'Wykonaj wniosek naprawdę: ten raport pochodzi z próby lub pokazu',
    ]);
  // An open report without a task would leave the owner with nothing to do about it.
  else if (!settled && tasks.length === 0)
    tasks.push([ROLE.handler, 'Ustal, czego brakuje, żeby zamknąć wniosek']);
  const openTasks = unique(tasks.map(([owner, text]) => ({ text, owner, due: due?.on ?? null })));
  const closedAs = view?.result === 'carried_out' ? 'closed' : 'closed_unfulfilled';

  const client: ClientReport = {
    version: REPORT_VERSION,
    kind: 'client',
    simulation,
    title: input.review ? 'Raport zmian i realizacji wniosku' : 'Raport realizacji wniosku',
    client: input.client.trim(),
    ...issuedBy(input.issuer),
    project,
    caseNumber,
    createdOn: today,
    state: simulation ? 'simulation' : openTasks.length === 0 ? closedAs : 'to_complete',
    results: toResults(view, simulation, doubt),
    interim: view?.interim
      ? {
          text: view.interim.textPl,
          promised: view.interim.promised,
          promisePassed: view.interim.promisePassed,
        }
      : null,
    openCount: openTasks.length,
    changesCompared: input.review !== undefined,
    changes,
    erasureRequested,
    items: unique(items),
    decisions: unique(
      resources.flatMap((r) => {
        if (!r.approval || !tied || goesWith(r) !== undefined) return [];
        const { label, system } = names.resource(r.connector, r.resource);
        return [
          {
            what: `${label} (${system})`,
            by: names.text(r.approval.approvedBy, HIDDEN_ROLE),
            on: r.approval.approvedOn,
          },
        ];
      }),
    ),
    scope,
    openTasks,
    roles: [
      { role: ROLE.controller, task: 'Właściciel firmy: decyduje, co zostaje.' },
      { role: ROLE.handler, task: 'Pilnuje terminu i zbiera dowody.' },
      { role: ROLE.engineer, task: 'Uruchamia narzędzie i usuwa przyczyny błędów.' },
    ],
    nextDate: due ?? nextReview(tied ? resources : [], today),
  };
  return { client, technical: toTechnical(input, view, runId, resources, simulation, names) };
}

// ---------------------------------------------------------------------------
// Input checks

const PERSONAL = 'dane osobowe';
const SECRET = 'hasło, klucz albo token';
const SECRET_WORD =
  '(?<!\\p{L})(?:has[łl]\\p{L}{1,3}|passw(?:or)?d|passphrase|pwd|pass|pin|kod(?:y|u)?\\s+dost[eę]pu|tajne|token|secret|sekret|login|klucz|key|api[ _-]?key)';

/**
 * What people type or paste by mistake, beyond the e-mails and long numbers that `looksPersonal`
 * knows. A safety net: names, addresses and a key without a known shape pass.
 */
const SENSITIVE: readonly (readonly [kind: string, pattern: RegExp])[] = [
  [
    PERSONAL,
    new RegExp(
      [
        // anna @ example.test, anna (at) example (dot) test, anna kropka k małpa example
        '[\\p{L}\\d]\\s*(?:@|[([]\\s*(?:at|małpa)\\s*[)\\]])\\s*[\\p{L}\\d-]+\\s*(?:\\.|[([]\\s*(?:dot|kropka)\\s*[)\\]])\\s*\\p{L}{2,}',
        'kropka .*ma[łl]pa|ma[łl]pa .*kropka',
        '[\\p{L}\\d]\\s+ma[łl]pa\\s+[\\p{L}\\d-]+\\s+(?:pl|com|eu|net|org|info|biz|test)(?!\\p{L})',
        '(?<!\\d)\\d{3}[_|]\\d{3}[_|]\\d{3}(?!\\d)',
        // A date of birth, an identity document.
        '(?<!\\p{L})(?:ur\\.|urodz\\p{L}*)\\s*(?:dnia\\s*)?\\d{1,4}[-. /]\\d',
        '(?:dow[oó]d\\p{L}* osobist|paszport|dow\\. ?os)[^\\d]{0,20}[a-z]{2,3}\\s?\\d{6,7}',
        'dow[oó]d\\p{L}*\\s+[a-z]{3}\\s?\\d{6}(?!\\d)',
      ].join('|'),
      'iu',
    ),
  ],
  [
    SECRET,
    new RegExp(
      [
        '(?<![\\p{L}\\d])(?:sk|rk|pk)[-_](?:live|test|proj|ant|svcacct|admin|or)[-_]',
        '(?<![\\p{L}\\d])(?:whsec_|github_pat_|glpat-|xox[abeoprs]-|npm_|AIza|SG\\.)[\\w-]{8,}',
        '(?<![\\p{L}\\d])gh[opsur]_\\w{8,}',
        '(?<![\\p{L}\\d])sk-[\\p{L}\\d]{16,}',
        '(?<![\\p{L}\\d])(?:AKIA|ASIA)[A-Z\\d]{12,}',
        '(?<![\\p{L}\\d])eyJ[\\w-]{5,}\\.[\\w-]+',
        '-----BEGIN ',
        '(?<!\\p{L})(?:bearer|basic)\\s+[\\w.+/=-]{12,}',
        // A value after a word that announces a secret, also a few words later.
        `${SECRET_WORD}(?:\\s+\\p{L}+){0,4}\\s*[:=]\\s*\\S`,
        `${SECRET_WORD}(?:\\s+\\p{L}+){0,4}\\s+(?=[\\p{L}\\d]*\\d)(?=[\\p{L}\\d]*\\p{L})[\\p{L}\\d]{8,}`,
        '(?<!\\p{L})has[łl]o\\s+(?:(?:to|jest|[–—-])\\s+)?\\S*[\\d!@#$%^&*]',
        // `PIN 1234`, `hasło Zima`; but `kod dostępu do bramy` and `hasło zmieniono` say nothing.
        '(?<!\\p{L})(?:has[łl]o|pass|pin|kod\\s+dost[eę]pu|tajne)\\s+\\d',
        '(?<!\\p{L})(?:has[łl]o|pin|kod\\s+dost[eę]pu|tajne)\\s+(?!(?:do|w|we|i|od|dla|na|z|ze|oraz|lub|nie|zmienion\\p{L}*|usunięt\\p{L}*|zresetowan\\p{L}*|wygas\\p{L}*)(?!\\p{L}))\\p{L}',
        // A link that lets in whoever has it: user:password@host, ?token=...
        '\\w://[^\\s/]*:[^\\s/]*@',
        '[?&#;](?:[\\w-]*(?:token|key|secret|sig|signature|password|pass|auth|session|jwt)|code|sid)=',
        // Ids given by a provider.
        '(?<![\\p{L}\\d])(?:cus|pi|pm|ch|seti|acct|auth0)[_|](?=\\w*\\d)\\w{6,}',
      ].join('|'),
      'iu',
    ),
  ],
  [
    'kod programu albo zapytanie do bazy',
    /(?<!\p{L})(?:select\s.+\sfrom\s|insert\s+into\s|update\s+\S+\s+set\s|delete\s+from\s|(?:drop|alter|truncate)\s+table\s)|=>|(?<!\p{L})(?:const|let|var)\s+\w+\s*=|(?<!\p{L})function\s*\w*\(/iu,
  ],
  [
    'ścieżka pliku',
    /(?<![\p{L}\d])[a-z]:[\\/](?!\/)|\\\\[\w.-]+\\|(?<![\p{L}\d:/.])\/(?:home|users|root|tmp|var|etc|usr|mnt|opt|srv)\/|[\w.-]+\/[\w./-]*\.(?:[cm]?[jt]sx?|py|php|rb|java|cs|go|sql|env|prisma)(?![\p{L}\d])/iu,
  ],
];

/** A key without a known prefix: long, and changing between cases and digits inside its words. */
const looksLikeKey = (s: string): boolean =>
  (s.match(/[A-Za-z0-9/+_-]{32,}/g) ?? []).some(
    (token) =>
      !/^[0-9a-f]+$/i.test(token) &&
      (token.match(/(?<=[a-z])[A-Z]|(?<=[A-Za-z])\d|(?<=\d)[A-Za-z]/g) ?? []).length >= 5,
  );

/** `faktura nr 123456789`: said to be a document. Any other nine digits may be a phone number. */
const DOCUMENT_NUMBER =
  /(?<!\p{L})(?:zamówieni|zgłoszeni|zleceni|transakcj|faktur|spraw|order|ticket)\p{L}*\s*(?:nr\.?|numer|#)\s*\d{1,10}(?!\d)/giu;
const NINE_DIGITS = /(?<![\p{L}\d])\d{9}(?!\d)/u;

/** The kind of data that must not be printed, or undefined. The one filter for every typed text. */
export function sensitiveKind(value: string): string | undefined {
  // Invisible characters must not split a key, and full-width letters count as plain ones.
  const plain = value.normalize('NFKC').replace(/[\p{Cf}\p{Mn}]/gu, '');
  if (looksPersonal(value) || NINE_DIGITS.test(plain.replace(DOCUMENT_NUMBER, ' ')))
    return PERSONAL;
  if (looksLikeKey(plain)) return SECRET;
  return SENSITIVE.find(([, pattern]) => pattern.test(plain))?.[0];
}

/** Refuse with the name of the field. The value is never repeated: it would land in a log. */
export function checkText(field: string, value: unknown): void {
  const kind = typeof value === 'string' ? sensitiveKind(value) : undefined;
  if (kind === undefined) return;
  // The example is fixed: the number that was typed is not repeated.
  const hint =
    kind === PERSONAL && NINE_DIGITS.test(String(value))
      ? ' Jeśli to numer dokumentu, napisz „zamówienie nr 123456789” albo „faktura nr 123456789”.'
      : '';
  throw new StonekeepError(
    'CONFIG',
    `${field}: to wygląda na ${kind}. Podaj, gdzie jest dowód, zamiast go przepisywać.${hint} Raport nie powstał`,
  );
}

/** An address and a telephone number: the reader has to reach whoever made the report. */
const CONTACT =
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?:\+\d{2}[ -]?)?(?<!\d)\d{3}[ -]?\d{3}[ -]?\d{3}(?!\d)/g;
/**
 * Firm, role and contact of whoever makes the report. The one text that may hold a contact, because it is typed for
 * the reader to answer to. A PESEL, a key or a password in it is still refused.
 */
export function issuedBy(typed: string | undefined): { issuer?: string } {
  const issuer = (typed ?? '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  if (issuer === '') return {};
  if (issuer.length > 200)
    throw new StonekeepError('CONFIG', 'Kto przygotował raport: najwyżej 200 znaków');
  checkText('Kto przygotował raport', issuer.replace(CONTACT, ' '));
  return { issuer };
}

/** Everything a person wrote that could reach a page. */
function checkTexts(input: ReportInput): void {
  const { labels } = input;
  const names: (readonly [string, Readonly<Record<string, unknown>> | undefined])[] = [
    ['tables', labels?.tables],
    ['systems', labels?.systems],
    ...Object.values(labels?.resources ?? {}).map((r) => ['resources', r] as const),
  ];
  for (const [section, record] of names)
    Object.values(record ?? {}).forEach((value, i) => {
      checkText(`Nazwy, „${section}”, pozycja ${i + 1}`, value);
    });
  const entries = (what: string, list: readonly unknown[], fields: readonly string[]): void => {
    list.forEach((entry, i) => {
      for (const field of fields)
        checkText(
          `${what} ${i + 1}, „${field}”`,
          (entry as Readonly<Record<string, unknown>> | null)?.[field],
        );
    });
  };
  entries('Zgoda', input.approvals ?? [], ['approvedBy', 'reference']);
  entries('Zgoda w raporcie z usunięcia', recordedApprovals(input.deletion?.report), [
    'approvedBy',
    'reference',
  ]);
  entries('Potwierdzenie', input.confirmations ?? [], ['confirmedBy', 'evidence']);
}

/** `snake_case`, `camelCase`, a UUID, a commit or file hash. */
const TECHNICAL =
  /[\p{L}\p{N}]_[\p{L}\p{N}]|(?<![\p{L}\d])[a-z]{3,}(?:[A-Z][a-z]+)+(?!\p{L})|\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-|\b(?=[0-9a-fA-F]*\d)(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{7,}\b/u;

function checkHeader({ client, project, caseNumber, today }: ReportInput): void {
  const fail = (message: string): never => {
    throw new StonekeepError('CONFIG', message);
  };
  for (const [name, value] of Object.entries({ client, project, caseNumber })) {
    if (typeof value !== 'string' || value.trim() === '') fail(`Report: "${name}" is required`);
  }
  checkText('Nazwa klienta', client);
  checkText('Nazwa projektu', project);
  checkText('Numer sprawy', caseNumber);
  const t = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== today)
    fail('Report: "today" must be a date, YYYY-MM-DD');
}

/** One report is about one project, one case and one run. */
function sameOrigin(what: string, found: string | undefined, expected: string): void {
  if (found !== undefined && found !== expected)
    throw new StonekeepError(
      'SAFETY',
      `${what} belongs to another project, case or run. No report was made`,
    );
}

function checkOrigins(input: ReportInput): void {
  const same = sameOrigin;
  same('The deletion report', input.deletion?.project, input.project);
  same('The deletion report', input.deletion?.caseNumber, input.caseNumber);
  same('The case', input.dsar?.project, input.project);
  same('The case', input.dsar?.case.id, input.caseNumber);
  same('The map review', input.review?.project, input.project);
  same('The list of names', input.labels?.project, input.project);

  if (input.review && (input.review.result as { version: unknown }).version !== 1)
    throw new StonekeepError('CONFIG', 'The map review has an unsupported version');
  const report = input.deletion?.report;
  if (!report) return;
  const connectors: unknown = report.connectors;
  const operation = (report as { operation?: unknown }).operation;
  if (
    (operation !== undefined && operation !== 'delete') ||
    !Array.isArray(connectors) ||
    !connectors.every((c: unknown) => {
      const entry = c as { connector?: unknown; type?: unknown } | null;
      return typeof entry?.connector === 'string' && typeof entry.type === 'string';
    })
  )
    throw new StonekeepError('CONFIG', 'The file is not a report of `stonekeep delete --json`');
  const runId = runIdOf(report);
  if (runId === null) return;
  same('The deletion report', runId, input.runId ?? runId);
  for (const c of input.confirmations ?? []) {
    // Entries that are not readable never count; the assessment drops them.
    if (typeof (c as { report: unknown }).report === 'string')
      same('A manual confirmation', c.report, runId);
  }
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** Null for reports of 0.9.0 and older, which have no id. */
function runIdOf(report: AssessableReport | undefined): string | null {
  const id: unknown = report?.id;
  return typeof id === 'string' && UUID.test(id) ? id : null;
}

type Settled = Extract<DsarEvent, { type: 'step_settled' }>;

/** The entry that settles the erasure now. A decision that was reopened left older ones behind. */
function currentErasure(c: DsarCase, view: CaseView): Settled | undefined {
  const step = view.steps.find((s) => s.id === 'erase');
  if (step?.status !== 'settled') return undefined;
  return c.events.findLast(
    (e): e is Settled =>
      e.type === 'step_settled' && e.step === 'erase' && e.at === step.recordedAt,
  );
}

/**
 * Whether the case itself names this run: in the entry that settled the erasure, or else in the last
 * attempt. An earlier attempt was followed by another run, and anything less proves nothing: the run
 * may be about another person.
 */
function isRunOfCase(
  runId: string | null,
  c: DsarCase | undefined,
  erasure: Settled | undefined,
): boolean {
  if (runId === null) return false;
  if (erasure?.closure) return erasure.closure.reportId === runId;
  const last = c?.events.findLast((e) => e.type === 'step_attempted' && e.step === 'erase');
  return last?.type === 'step_attempted' && last.closure?.reportId === runId;
}

// ---------------------------------------------------------------------------
// Names

interface Name {
  /** For use inside a sentence. */
  short: string;
  label: string;
}
interface Names {
  resource(connector: string, resource: string): Name & { system: string };
  system(connector: string): string;
  /** Place of a data-map field. */
  field(fieldId: string): Name;
  recipient(name: string | undefined): string;
  /** Text written by a person, or the fallback when it must not be shown to the client. */
  text(value: string, fallback: string): string;
  /** Whether a fallback was used. */
  hidden(): boolean;
  /** Data without a name, with the identifier for the engineer. */
  missing: { short: string; technical: string }[];
}

const HIDDEN_ROLE = 'rola zapisana w pliku decyzji';
const HIDDEN_PROOF = 'odnośnik zapisany w pliku decyzji';
const WHOLE: Name = { short: 'dane osoby', label: 'Dane osoby w tym systemie' };
const LEDGER: Readonly<Record<string, string>> = {
  consent_entry: 'Zapisy zgód',
  consent_entry_similar_key: 'Zapisy zgód pod podobnym kluczem',
  subject_hmac: 'Zapis potwierdzający usunięcie',
};

const own = <T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined =>
  record && Object.hasOwn(record, key) ? record[key] : undefined;
/** `link:<table>`: rows of the table that stay and no longer point at the person. */
const LINK = 'link:';
const isDatabase = (connector: string, type: string | undefined): boolean =>
  connector === 'postgres' || type === 'postgres';

const unlinkedTable = (resource: string): string =>
  resource.startsWith(LINK) ? resource.slice(LINK.length) : resource;

/** The identifier as a whole word. Case matters: a table `faktury` may be called "Faktury". */
function mentions(value: string, identifier: string): boolean {
  return [identifier, identifier.slice(identifier.lastIndexOf('.') + 1)].some(
    (name) =>
      name !== '' &&
      new RegExp(
        `(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}_])`,
        'u',
      ).test(value),
  );
}

/** A name fit for the client, or undefined. `identifier`: what it must not simply repeat. */
export function plainName(value: unknown, identifier?: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.replace(/\s+/g, ' ').trim();
  if (name === '' || name.length > 200 || sensitiveKind(name) !== undefined || TECHNICAL.test(name))
    return undefined;
  return identifier !== undefined && mentions(name, identifier) ? undefined : name;
}

/** Not data of the person: nobody confirmed whose account the key opens. */
const isAccount = (r: ConnectorCoverage): boolean =>
  r.resource === 'account' && r.cause === 'account_not_confirmed';

/** Declared names explain the provider's term in brackets. The client does not need it. */
export const withoutBrackets = (labelPl: string | undefined): string | undefined => {
  if (labelPl === undefined) return undefined;
  // One pass with indexOf: a pattern of `\s*\(` is quadratic on a long run of spaces or '('.
  let out = '';
  let from = 0;
  for (;;) {
    const open = labelPl.indexOf('(', from);
    const close = open === -1 ? -1 : labelPl.indexOf(')', open);
    if (close === -1) return out + labelPl.slice(from);
    out += labelPl.slice(from, open).trimEnd();
    from = close + 1;
  }
};

function createNames(input: ReportInput, resources: readonly ConnectorCoverage[]): Names {
  const { labels } = input;
  const types = new Map(
    (input.deletion?.report.connectors ?? []).map((c) => [c.connector, c.type]),
  );
  const declared = (type: string | undefined): PluginCapabilities | undefined =>
    input.capabilities?.find((c) => c.type === type)?.capabilities;
  /** For `column_not_changeable` the resource is `<table>.<column>`. */
  const columns = new Set(
    resources
      .filter((r) => r.reason === 'column_not_changeable')
      .map((r) => pair(r.connector, r.resource)),
  );
  const tableOf = (connector: string, resource: string): string =>
    columns.has(pair(connector, resource))
      ? resource.slice(0, resource.lastIndexOf('.'))
      : unlinkedTable(resource);
  const tables = new Set([
    ...Object.keys(labels?.tables ?? {}),
    ...(input.mapTables ?? []),
    ...resources
      .filter(
        (r) =>
          isDatabase(r.connector, types.get(r.connector)) &&
          r.resource !== '*' &&
          !r.resource.startsWith(OTHER_SYSTEM),
      )
      .map((r) => tableOf(r.connector, r.resource)),
  ]);

  const missing: Names['missing'] = [];
  const numbered = new Map<string, Name>();
  const counters = new Map<string, number>();
  /** The same thing keeps its number everywhere in one report. */
  const nameless = (group: string, id: string, technical: string): Name => {
    const known = numbered.get(id);
    if (known) return known;
    const n = (counters.get(group) ?? 0) + 1;
    counters.set(group, n);
    const short = `${group}, pozycja ${n}`;
    const name = { short, label: `${short}: brak nazwy dla klienta` };
    numbered.set(id, name);
    missing.push({ short, technical });
    return name;
  };
  const named = (name: string): Name => ({ short: name, label: name });

  const table = (id: string): Name => {
    const name = plainName(own(labels?.tables, id), id);
    return name ? named(name) : nameless('Dane w bazie', pair('table', id), id);
  };
  /** A name for something other than a table. Pasting the name of a table there is not one. */
  const typed = (value: unknown, id?: string): string | undefined => {
    const name = plainName(value, id);
    return name !== undefined && tables.has(name) ? undefined : name;
  };
  const system = (connector: string): string => {
    const type = types.get(connector);
    const given = typed(own(labels?.systems, connector));
    if (given) return given;
    if (isDatabase(connector, type)) return 'baza danych projektu';
    if (type === 'ledger') return 'rejestr zgód';
    const name = plainName(declared(type)?.labelPl);
    if (!name) return nameless('System zewnętrzny', pair('system', connector), connector).label;
    // Two accounts at one provider must not look like one.
    const alike = [...types].filter(([, t]) => t === type).map(([c]) => c);
    return alike.length > 1 ? `${name} (konto ${alike.indexOf(connector) + 1})` : name;
  };
  const isUnconfirmedAccount = (connector: string): boolean =>
    resources.some((r) => r.connector === connector && isAccount(r));
  const resource = (connector: string, id: string): Name => {
    const type = types.get(connector);
    if (id === '*') return WHOLE;
    // Every provider can have this one, and no plugin declares it.
    if (id === 'account' && isUnconfirmedAccount(connector)) return named('Konto u dostawcy');
    // No table: a number of the person at a system the project does not handle.
    if (isDatabase(connector, type) && id.startsWith(OTHER_SYSTEM))
      return nameless('Dane w innym systemie', pair(connector, id), id.slice(OTHER_SYSTEM.length));
    if (isDatabase(connector, type)) {
      const name = table(tableOf(connector, id));
      if (id.startsWith(LINK))
        return {
          short: `${name.short}, wpisy bez wskazania osoby`,
          label: `${name.label} (wpisy zostają, ale nie wskazują już tej osoby)`,
        };
      if (!columns.has(pair(connector, id))) return name;
      return {
        short: `${name.short}, pole do ręcznej zmiany`,
        label: `${name.label} (pole do ręcznej zmiany)`,
      };
    }
    const name =
      typed(own(own(labels?.resources, connector), id), id) ??
      (type === 'ledger' ? own(LEDGER, id) : undefined) ??
      plainName(withoutBrackets(declared(type)?.resources.find((r) => r.resource === id)?.labelPl));
    if (name) return named(name);
    return nameless('Dane w systemie zewnętrznym', pair(connector, id), `${connector}: ${id}`);
  };

  let hidden = false;
  return {
    system,
    resource: (connector, id) => ({ ...resource(connector, id), system: system(connector) }),
    field(fieldId) {
      // `<entity>.<field>`, where both parts may hold dots, perhaps with a schema or a data
      // source in front. A known table decides first.
      const longest = [...tables].sort((a, b) => b.length - a.length);
      const entity =
        longest.find((t) => fieldId.startsWith(`${t}.`)) ??
        longest.find((t) => fieldId.includes(`.${t}.`) || fieldId.includes(`/${t}.`));
      return table(entity ?? fieldId.split('.')[0] ?? fieldId);
    },
    recipient(name) {
      if (name === undefined) return 'bez nazwy';
      if (types.has(name)) return system(name);
      return (
        typed(own(labels?.systems, name)) ??
        plainName(declared(name)?.labelPl) ??
        plainName(name) ??
        'bez nazwy'
      );
    },
    text(value, fallback) {
      // A word the owner already uses in a name is not a technical one any more.
      const technical = [...tables].some((t) => {
        const name = plainName(own(labels?.tables, t), t);
        return mentions(value, t) && !name?.toLowerCase().includes(t.toLowerCase());
      });
      const shown = technical ? undefined : plainName(value);
      if (shown === undefined) hidden = true;
      return shown ?? fallback;
    },
    hidden: () => hidden,
    missing,
  };
}

// ---------------------------------------------------------------------------
// Client model

/** Left undone by the run itself. Missing decisions and gaps of the report are not among these. */
const isUndone = (r: ConnectorCoverage): boolean =>
  !r.confirmation &&
  !r.approval &&
  (r.state === 'error' ||
    r.state === 'manual_required' ||
    r.state === 'missing_identifier' ||
    r.reason === 'not_started' ||
    r.reason === 'still_present' ||
    r.reason === 'not_measured' ||
    r.reason === 'search_not_conclusive');

/** The table whose decision keeps this one too. Its own decision comes first. */
const goesWith = (r: ConnectorCoverage): string | undefined =>
  r.parent !== undefined && r.approval?.resource !== r.resource ? r.parent : undefined;

/** Also in the list of what was not checked nobody may look for a table that is kept. */
const notCounted = (r: ConnectorCoverage): string =>
  r.count === null ? ' Program nie liczył tu wpisów tej osoby.' : '';

function toItem(
  r: ConnectorCoverage,
  names: Names,
  about: {
    tied: boolean;
    givenUp: string | undefined;
    untouched: boolean;
    failure: Failure | undefined;
  },
): ClientItem {
  const { label, system } = names.resource(r.connector, r.resource);
  const { confirmation, approval } = r;
  const settled = r.state === 'executed' || r.state === 'no_match';
  const unknown = (text: string): ClientItem => ({
    label,
    system,
    status: 'to_complete',
    unknown: true,
    text,
  });
  if (!about.tied) return unknown('Nie wiadomo, czy to wykonanie dotyczy tej sprawy.');
  if (about.untouched && r.state === 'executed')
    return unknown('Sprawa mówi, że niczego nie zmieniono, a raport z wykonania pokazuje zmianę.');
  if (confirmation) {
    return {
      label,
      system,
      status: 'done',
      text:
        r.state === 'manual_required'
          ? 'Wykonano ręcznie i zapisano dowód.'
          : confirmedPl(r) === 'potwierdzono'
            ? 'Sprawdzono ręcznie i zapisano dowód.'
            : 'Sprawdzono ręcznie, nie przez program, i zapisano dowód.',
      confirmation: {
        by: names.text(confirmation.confirmedBy, HIDDEN_ROLE),
        on: confirmation.confirmedOn,
        evidence: names.text(confirmation.evidence, HIDDEN_PROOF),
      },
    };
  }
  const parent = goesWith(r);
  if (parent !== undefined) {
    const { short } = names.resource(r.connector, parent);
    return approval
      ? {
          label,
          system,
          status: 'kept',
          text: `Zostają, bo należą do innych danych, które zostają: ${short}.${notCounted(r)}`,
        }
      : {
          label,
          system,
          status: 'to_complete',
          text: `Należą do innych danych, które zostały: ${short}. Nikt jeszcze nie zatwierdził, na jakiej podstawie.`,
        };
  }
  if (approval) {
    return {
      label,
      system,
      status: 'kept',
      text:
        (r.reason === 'not_covered'
          ? 'Poza wnioskiem, zgodnie z decyzją.'
          : r.reason === 'detached_only'
            ? 'Odłączono od konta osoby. Zapis zostaje u dostawcy zgodnie z decyzją.'
            : r.reason === 'link_removed'
              ? 'Usunięto powiązanie z osobą. Treść wpisów zostaje zgodnie z decyzją.'
              : 'Dane zostają zgodnie z decyzją.') + notCounted(r),
      confirmation: {
        by: names.text(approval.approvedBy, HIDDEN_ROLE),
        on: approval.approvedOn,
        evidence: names.text(approval.reference, HIDDEN_PROOF),
      },
    };
  }
  // Never "done": the rows are still there. Without any text in them there is nothing to decide.
  if (r.reason === 'link_removed' && r.cause !== 'text_stays')
    return {
      label,
      system,
      status: 'kept',
      text: 'Usunięto powiązanie z osobą. Wpisy zostały, program nie znalazł w nich pól z tekstem.',
    };
  if (about.givenUp !== undefined && isUndone(r))
    return {
      label,
      system,
      status: 'not_done',
      text: `Nie wykonano: ${about.givenUp}. Dane mogły pozostać w systemie.`,
    };
  return {
    label,
    system,
    status: settled ? 'done' : 'to_complete',
    ...(r.state === 'unknown' ? { unknown: true as const } : {}),
    ...(r.state === 'no_match' ? { nothing: true as const } : {}),
    text: (r.resource === '*' ? failurePl(about.failure) : undefined) ?? describe(r),
  };
}

/** What a failed call to a service left in the report of the run. */
interface Failure {
  status?: number | undefined;
  code?: string | undefined;
  attempts?: number | undefined;
  /** Missing for a call that only read something. */
  outcome?: 'unknown' | 'not_done' | undefined;
}

/** The report is a file and could hold anything: only numbers, short codes and known words pass. */
function failureOf(c: AssessableConnector | null): Failure | undefined {
  if (c?.status !== 'failed' || typeof c.error !== 'object' || (c.error as unknown) === null)
    return undefined;
  const { status, code, attempts, outcome } = c.error as Record<string, unknown>;
  const whole = (v: unknown, most: number): number | undefined =>
    typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= most ? v : undefined;
  return {
    status: whole(status, 599),
    code:
      typeof code === 'string' && /^[\w.-]{1,60}$/.test(code) && identifier(code) === code
        ? code
        : undefined,
    attempts: whole(attempts, 1000),
    outcome: outcome === 'unknown' || outcome === 'not_done' ? outcome : undefined,
  };
}

/**
 * What is known about the data after the call failed. An error of 500 and more is no refusal: the
 * service may have done the work before it broke.
 */
function failurePl(f: Failure | undefined): string | undefined {
  if (f === undefined) return undefined;
  const { status, outcome } = f;
  const answered = status !== undefined && status >= 200 && status < 300;
  const UNKNOWN = 'nie wiadomo, czy dane tej osoby jeszcze tam są.';
  if (outcome === 'unknown')
    return status === undefined
      ? `Odpowiedź usługi zaginęła. Polecenie mogło zostać wykonane, więc ${UNKNOWN}`
      : answered
        ? `Usługa odpowiedziała, ale jej odpowiedź nie potwierdza zmiany. N${UNKNOWN.slice(1)}`
        : `Usługa odpowiedziała błędem ${status}. Polecenie mogła mimo to wykonać, więc ${UNKNOWN}`;
  if (status === undefined || answered) return undefined;
  if (outcome === 'not_done')
    return `Usługa odmówiła (błąd ${status}). Tego polecenia nie wykonała, więc dane, których dotyczyło, zostały.`;
  return status >= 500
    ? `Usługa odpowiedziała błędem ${status} przy odczycie danych. Nie wiadomo, co tam jest. Sam odczyt niczego nie zmienił.`
    : `Usługa odmówiła odczytu danych (błąd ${status}). Nie wiadomo, co tam jest. Sam odczyt niczego nie zmienił.`;
}

/** For the appendix. */
const failureText = (f: Failure): string =>
  [
    f.status === undefined ? 'bez odpowiedzi HTTP' : `HTTP ${f.status}`,
    ...(f.code !== undefined ? [`kod: ${f.code}`] : []),
    ...(f.attempts !== undefined ? [`prób: ${f.attempts}`] : []),
    ...(f.outcome === 'unknown' ? ['polecenie mogło zostać wykonane'] : []),
    ...(f.outcome === 'not_done' ? ['polecenia nie wykonano'] : []),
  ].join(', ');

function describe(r: ConnectorCoverage): string {
  switch (r.state) {
    case 'executed':
      return 'System przyjął usunięcie lub wyczyszczenie danych.';
    case 'no_match':
      return 'Sprawdzono: nie ma tu danych tej osoby.';
    case 'planned':
      return r.reason === 'dry_run'
        ? 'Zaplanowano w próbie. Niczego jeszcze nie zmieniono.'
        : 'Tych danych jeszcze nie sprawdzono ani nie zmieniono.';
    case 'missing_identifier':
      return 'Brakuje identyfikatora osoby w tym systemie, więc danych nie sprawdzono.';
    case 'manual_required':
      return 'Trzeba to zrobić ręcznie i zapisać dowód.';
    case 'retained':
      if (r.reason === 'link_removed')
        return 'Usunięto powiązanie z osobą, ale treść wpisów została i może o niej mówić. Nikt jej jeszcze nie sprawdził.';
      return r.reason === 'detached_only'
        ? 'Odłączono od konta osoby, ale zapis zostaje u dostawcy. Nikt jeszcze tego nie zatwierdził.'
        : 'Dane zostały. Nikt jeszcze nie zatwierdził, na jakiej podstawie.';
    case 'error':
      return 'Operacja się nie udała. Dane mogły pozostać w systemie.';
    case 'unknown':
      if (isAccount(r))
        return 'Nie potwierdzono, że klucz należy do konta Twojej firmy, więc brak danych niczego nie dowodzi.';
      if (r.cause === 'test_mode')
        return 'Usługa działała w trybie testowym: prawdziwych danych nie sprawdzono.';
      if (r.reason === 'search_not_conclusive')
        return 'Szukano po adresie e-mail w zapisanej postaci. Wpis z adresem zapisanym inaczej mógł zostać.';
      switch (r.reason) {
        case 'subject_not_found':
          return 'Nie znaleziono tej osoby. Nie wiadomo, czy dane usunięto wcześniej, czy wskazano niewłaściwy rekord.';
        case 'still_present':
          return 'Po operacji część danych nadal jest w systemie.';
        case 'not_covered':
          return 'Plan nie obejmował tych danych. Trzeba je sprawdzić.';
        case 'no_report':
          return 'Raport z wykonania nic o tym nie mówi. Nie wiadomo, co się stało z tymi danymi.';
        default:
          return 'Nie wiadomo, co się stało z tymi danymi.';
      }
  }
}

const ACTION: Readonly<Record<NextActionCode, Task>> = {
  apply_plan: [ROLE.engineer, 'Sprawdź plan i wykonaj go naprawdę: ten raport pochodzi z próby'],
  fix_error_and_retry: [ROLE.engineer, 'Usuń przyczynę błędu i powtórz operację'],
  provide_identifier: [ROLE.handler, 'Ustal identyfikator osoby w tym systemie'],
  do_manual_step: [ROLE.handler, 'Wykonaj ręcznie i zapisz dowód'],
  check_with_provider: [ROLE.handler, 'Sprawdź stan danych bezpośrednio w systemie'],
  approve_retention: [ROLE.controller, 'Zdecyduj, czy i na jakiej podstawie dane zostają'],
  check_text: [ROLE.handler, 'Sprawdź treść wpisów, które zostały'],
  check_subject_key: [
    ROLE.handler,
    'Sprawdź, czy wskazano właściwą osobę i czy jej danych nie usunięto wcześniej',
  ],
  check_table: [ROLE.controller, 'Sprawdź dane spoza planu albo zatwierdź, dlaczego zostają'],
  check_unsearched: [
    ROLE.handler,
    'Sprawdź ręcznie miejsca, których program nie przeszukał, i zapisz wynik dla tej sprawy',
  ],
  check_remaining_rows: [ROLE.engineer, 'Wyjaśnij, dlaczego część danych pozostała'],
  start_connector: [ROLE.engineer, 'Uruchom obsługę tych danych'],
};

/** What is wrong with the run as a whole, apart from its single results. */
function runTasks(
  input: ReportInput,
  report: AssessableReport,
  resources: readonly ConnectorCoverage[],
  names: Names,
  about: { tied: boolean; erasure: Settled | undefined; givenUp: boolean; untouched: boolean },
): Task[] {
  const tasks: Task[] = [];
  if (runIdOf(report) === null)
    tasks.push([
      ROLE.engineer,
      'Uruchom sprawdzenie ponownie: raport z wykonania pochodzi ze starszej wersji narzędzia i nie ma numeru',
    ]);
  else if (!about.tied)
    tasks.push([
      ROLE.engineer,
      'Zapisz w sprawie numer tego wykonania albo dołącz właściwy raport: sprawa go nie wskazuje',
    ]);
  if (report.connectors.length === 0)
    tasks.push([
      ROLE.engineer,
      'Uruchom wykonanie ponownie: raport nie wymienia żadnej bazy ani systemu',
    ]);
  // A run that failed is what an erasure given up looks like, and nobody repeats somebody else's run.
  // Nor does anybody repeat it after a person looked at every system that failed.
  const failed = new Set(
    report.connectors.filter((c) => c.status === 'failed').map((c) => c.connector),
  );
  const open = resources.filter((r) => failed.has(r.connector) && !r.confirmation);
  const looked = failed.size > 0 && open.length === 0;
  if (
    about.tied &&
    !about.givenUp &&
    !looked &&
    (report as { status?: unknown }).status !== 'completed'
  )
    tasks.push([
      ROLE.engineer,
      `${open.some((r) => r.cause === 'answer_lost') ? 'Dopiero potem usuń' : 'Usuń'} przyczynę i powtórz wykonanie: nie zakończyło się ono w całości powodzeniem`,
    ]);
  if (!runFitsDates(input, report, about.erasure))
    tasks.push([
      ROLE.handler,
      'Wyjaśnij daty: wykonanie w systemach nie mieści się między przyjęciem wniosku a zapisem o usunięciu',
    ]);
  if (about.untouched && resources.some((r) => r.state === 'executed'))
    tasks.push([
      ROLE.handler,
      'Wyjaśnij rozbieżność: według sprawy niczego nie zmieniono, a raport z wykonania pokazuje zmiany',
    ]);
  const left = tablesLeftOut(input, report, resources).map((t) => names.resource('postgres', t));
  if (left.length > 0)
    tasks.push([
      ROLE.engineer,
      `Powtórz wykonanie, bo raport nic nie mówi o tych danych: ${left.map((n) => n.short).join(', ')}`,
    ]);
  const known = new Set(resources.map((r) => pair(r.connector, r.resource)));
  if ((input.confirmations ?? []).some((c) => !known.has(pair(c.connector, c.resource))))
    tasks.push([
      ROLE.handler,
      'Wyjaśnij potwierdzenie kroku, którego nie ma w raporcie z wykonania',
    ]);
  if (savedResources(report).some((r) => !known.has(pair(String(r.connector), String(r.resource)))))
    tasks.push([
      ROLE.engineer,
      'Uruchom sprawdzenie ponownie: w raporcie brakuje wyników, które wymienia jego podsumowanie',
    ]);
  return tasks;
}

/**
 * `OrderItem`, `order_items` and `public.order_item` are one table here. Any other schema is part of
 * the name: `archive.users` in the map is not answered by `users` in the report.
 */
function looseName(table: string): string {
  const dot = table.lastIndexOf('.');
  const schema = table.slice(0, Math.max(dot, 0)).toLowerCase();
  const name = table
    .slice(dot + 1)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/(?:ies|y)$/u, 'i')
    .replace(/(?<=\p{L}{2})[es]+$/u, '');
  return pair(schema === 'public' ? '' : schema, name);
}

/**
 * Tables that the report should speak of and does not: those of its own database part, and those of
 * the data map when the run did not keep its summary, which would otherwise show the gap.
 */
function tablesLeftOut(
  input: ReportInput,
  report: AssessableReport,
  resources: readonly ConnectorCoverage[],
): string[] {
  const databases = report.connectors.filter((c) => isDatabase(c.connector, c.type));
  const found = resources.filter((r) => databases.some((c) => c.connector === r.connector));
  // One line about the whole database: the reason is there, and single tables are not listed.
  if (found.some((r) => r.resource === '*')) return [];
  const own = databases.flatMap((c) => {
    const { steps, uncovered } = (c.database ?? {}) as {
      steps?: unknown;
      uncovered?: unknown;
    };
    return [steps, uncovered].flatMap((list) =>
      (Array.isArray(list) ? (list as unknown[]) : []).flatMap((x) => {
        const table = (x as { table?: unknown } | null)?.table;
        return typeof table === 'string' ? [table] : [];
      }),
    );
  });
  const mapped = savedResources(report).length > 0 ? [] : (input.mapTables ?? []);
  const named = new Set(
    found.map((r) =>
      looseName(
        r.reason === 'column_not_changeable'
          ? r.resource.slice(0, r.resource.lastIndexOf('.'))
          : unlinkedTable(r.resource),
      ),
    ),
  );
  return [...new Set([...own, ...mapped])].filter((t) => !named.has(looseName(t)));
}

function runFitsDates(
  { dsar, today }: ReportInput,
  report: AssessableReport,
  erasure: Settled | undefined,
): boolean {
  const started = Date.parse(report.startedAt ?? '');
  if (Number.isNaN(started)) return false;
  const ranOn = dateInZone(new Date(started).toISOString());
  const received = dsar?.case.events.find((e) => e.type === 'received');
  return (
    ranOn <= today &&
    (!received || dateInZone(received.receivedAt) <= ranOn) &&
    (!erasure || dateInZone(erasure.at) >= ranOn)
  );
}

/** The case ended the erasure without touching any system: refused, withdrawn or held back. */
const neverRan = (erase: CaseStep | undefined): boolean =>
  erase?.outcome !== undefined && erase.outcome !== 'done' && !erase.tried;

/** What the case still needs, and whether it agrees with the run about the erasure. */
function caseTasks(
  view: CaseView | undefined,
  report: AssessableReport | undefined,
  assessment: RequestAssessment | undefined,
): Task[] {
  if (!view)
    return [[ROLE.handler, 'Dołącz sprawę z rejestru wniosków: bez niej nie widać, co zostało']];
  const tasks = view.steps
    .filter((s) => s.status !== 'settled')
    .map((s): Task => [
      s.actor === 'person' ? ROLE.handler : ROLE.engineer,
      `Sprawa: ${s.labelPl}`,
    ]);
  const erase = view.steps.find((s) => s.id === 'erase');
  if (report && (!erase || neverRan(erase)))
    tasks.push([
      ROLE.handler,
      'Wyjaśnij rozbieżność: w systemach uruchomiono usuwanie, a sprawa go nie przewiduje',
    ]);
  else if (erase?.outcome === 'not_carried_out' && assessment?.canConfirm)
    tasks.push([
      ROLE.handler,
      'Wyjaśnij rozbieżność: według sprawy danych nie usunięto, a raport z wykonania nie pokazuje braków',
    ]);
  return tasks;
}

/** Why the word of the case about the erasure is not enough: nobody vouches for it, or the run denies it. */
type Doubt = 'no_run' | 'other_run' | 'contradicted';
const DOUBT_PL: Readonly<Record<Doubt, string>> = {
  no_run: 'tak mówi sprawa; raportu z wykonania nie dołączono, więc tego nie sprawdzono',
  other_run:
    'tak mówi sprawa; nie wiadomo, czy dołączony raport z wykonania jej dotyczy, więc tego nie sprawdzono',
  contradicted: 'sprawa mówi, że wykonano, ale raport z wykonania i decyzje tego nie potwierdzają',
};

/** One line per requested right. "Closed" says nothing about whether it was carried out. */
function toResults(
  view: CaseView | undefined,
  simulation: boolean,
  doubt: Doubt | undefined,
): ClientReport['results'] {
  return RIGHT_IDS.flatMap((id) => {
    const said = view?.results[id];
    if (!view || said === undefined) return [];
    const doubted =
      said === 'carried_out' && view.steps.some((s) => s.id === 'erase' && s.rights.includes(id))
        ? doubt
        : undefined;
    const result = doubted === 'contradicted' ? 'open' : said;
    const missed = result === 'not_carried_out' || result === 'partly_carried_out';
    const causes = view.steps.flatMap((s) =>
      missed && s.cause && s.cause !== 'request_withdrawn' && s.rights.includes(id)
        ? [NOT_CARRIED_OUT_PL[s.cause]]
        : [],
    );
    return [
      {
        right: withoutBrackets(RIGHTS[id].labelPl) ?? id,
        // Beside "wykonano" nobody may have to look for the word that it was a show.
        result: `${simulation && result !== 'open' ? 'w symulacji ' : ''}${RIGHT_RESULT_PL[result]}`,
        fulfilled: result === 'carried_out' && doubted === undefined,
        reason:
          doubted !== undefined
            ? DOUBT_PL[doubted]
            : causes.length > 0
              ? [...new Set(causes)].join(', ')
              : null,
      },
    ];
  });
}

/** The date for the answer. An extension counts with the date the person was given. */
function answerBy(view: CaseView, today: string): NonNullable<ClientReport['nextDate']> {
  const { dueDate, promisedUntil, deadline } = view;
  if (view.overdue)
    return {
      on: dueDate,
      meaning:
        'Termin odpowiedzi osobie już minął i prawo nie daje więcej czasu. Trzeba odpowiedzieć bez zbędnej zwłoki.',
    };
  if (promisedUntil !== undefined)
    return { on: dueDate, meaning: 'Przedłużony termin odpowiedzi, który podano osobie.' };
  if (deadline.recommendedDate < today)
    return { on: dueDate, meaning: 'Ostatni dzień na odpowiedź osobie.' };
  return {
    on: deadline.recommendedDate,
    meaning: `Zalecany dzień odpowiedzi osobie. Ostatni dzień terminu: ${dueDate}.`,
  };
}

function nextReview(
  resources: readonly ConnectorCoverage[],
  today: string,
): ClientReport['nextDate'] {
  const on = resources
    .flatMap((r) => (r.approval?.reviewBy !== undefined ? [r.approval.reviewBy] : []))
    .filter((d) => d >= today)
    .sort()[0];
  return on === undefined
    ? null
    : { on, meaning: 'Do tego dnia trzeba ponownie sprawdzić decyzję o zachowaniu danych.' };
}

/** `{p}`: name of the place, `{r}`: recipient. */
const CHANGE: Readonly<Record<ReviewRule, readonly [text: string, question: string]>> = {
  'field-added': ['Nowe dane osobowe: {p}', 'Do czego są potrzebne?'],
  'decision-missing': [
    'Brak zapisanego celu lub osoby odpowiedzialnej: {p}',
    'Po co są te dane i kto za nie odpowiada?',
  ],
  'meaning-changed': ['Zmienił się rodzaj danych: {p}', 'Czy ta zmiana jest zamierzona?'],
  'decision-changed': ['Zmieniono wcześniejszą decyzję: {p}', 'Kto ją zmienił i dlaczego?'],
  'policy-changed': [
    'Zmieniono zasady kontroli danych w projekcie',
    'Kto zatwierdził tę zmianę i z jakiego powodu?',
  ],
  'recipient-added': [
    'Nowy odbiorca danych ({r}): {p}',
    'Czy ma dostawać te dane i na jakiej umowie?',
  ],
  'recipient-removed': [
    'Odbiorca nie dostaje już danych ({r}): {p}',
    'Co z danymi, które już u niego są?',
  ],
  'possible-rename': [
    'Dane mogły zmienić nazwę lub miejsce: {p}',
    'Czy to te same dane co wcześniej?',
  ],
  'field-removed': [
    'Dane usunięto z projektu: {p}',
    'Co się stało z tym, co zapisano do tej pory?',
  ],
  'review-overdue': ['Minął termin sprawdzenia decyzji: {p}', 'Czy decyzja nadal obowiązuje?'],
  'exception-expired': ['Skończył się uzgodniony wyjątek: {p}', 'Przedłużyć go czy usunąć?'],
  'policy-dangling': [
    'Zasady projektu mówią o danych, których nie ma w spisie',
    'Usunąć ten zapis czy go poprawić?',
  ],
};

/**
 * One line per kind of change and place: the owner does not decide column by column. With a policy,
 * a new field without a `decision-missing` finding already has its purpose and owner on record.
 */
function toChanges(
  review: ReviewResult | undefined,
  hasPolicy: boolean,
  names: Names,
): ClientReport['changes'] {
  const findings = review?.findings ?? [];
  const undecided = new Set(
    findings.filter((f) => f.rule === 'decision-missing').map((f) => f.fieldId),
  );
  const lines = new Map<string, string | null>();
  for (const f of findings) {
    const [phrase, question] = own(CHANGE, f.rule) ?? [
      'Nierozpoznana zmiana w spisie danych',
      'Co się zmieniło?',
    ];
    const text = phrase.replace(/\{[pr]\}/g, (slot) =>
      slot === '{p}' ? names.field(f.fieldId).short : names.recipient(f.after ?? f.before),
    );
    const decided = f.rule === 'field-added' && hasPolicy && !undecided.has(f.fieldId);
    // One undecided field keeps the question of the whole line.
    lines.set(text, (decided ? null : question) ?? lines.get(text) ?? null);
  }
  return [...lines].map(([text, question]) => ({ text, question }));
}

function toScope(
  input: ReportInput,
  all: readonly ConnectorCoverage[],
  names: Names,
  about: { tied: boolean; noSystems: boolean },
): ClientReport['scope'] {
  const checked: string[] = [];
  const notChecked: string[] = [];
  const line = (connector: string, what: ReadonlySet<string>): string[] =>
    what.size > 0 ? [`${names.system(connector)}: ${[...what].join(', ')}`] : [];
  const types = new Map(
    (input.deletion?.report.connectors ?? []).map((c) => [c.connector, c.type]),
  );
  const standIn: string[] = [];
  for (const [connector, type] of types) {
    const resources = all.filter((r) => r.connector === connector);
    const yes = new Set<string>();
    const no = new Set<string>();
    for (const r of resources) {
      // Without a number or a person's answer nobody looked, whatever the state is called.
      const looked = about.tied && (r.confirmation !== undefined || r.count !== null);
      // Kept by a decision: its own line says that nobody counted.
      if (!looked && about.tied && r.approval) continue;
      (looked ? yes : no).add(names.resource(connector, r.resource).short);
    }
    // What the plugin knows about but did not report. A connector that failed is one line already.
    if (resources.some((r) => r.resource !== '*')) {
      const declared = input.capabilities?.find((c) => c.type === type)?.capabilities;
      for (const d of declared?.resources ?? [])
        if (!resources.some((r) => r.resource === d.resource))
          no.add(names.resource(connector, d.resource).short);
    }
    for (const one of line(connector, yes)) checked.push(one);
    for (const one of line(connector, no)) notChecked.push(one);
    const external = !isDatabase(connector, type) && type !== 'ledger';
    if (about.tied && external && resources.some((r) => r.state === 'executed'))
      notChecked.push(`${names.system(connector)}: po zmianie nie odczytano danych ponownie`);
    const against = weakestCheck(input.capabilities?.find((c) => c.type === type)?.capabilities);
    if (
      about.tied &&
      external &&
      (against === 'none' || against === 'mock') &&
      resources.some((r) => !r.confirmation && (r.state === 'executed' || r.state === 'no_match'))
    )
      standIn.push(names.system(connector));
  }
  if (standIn.length > 0)
    notChecked.push(
      `${standIn.join(', ')}: połączenie programu z tą usługą sprawdzono dotąd najwyżej na atrapie, czyli programie, który ją udaje, nie na prawdziwym koncie. Zajrzyj do panelu usługi i sprawdź, czy wynik z tego raportu się zgadza`,
    );
  // After an anonymization some columns of the person's rows keep their value. Numbers only: names of
  // columns belong to the technical side, and the reason in the config is free text. Tables that are
  // kept on purpose have their own lines already.
  for (const c of input.deletion?.report.connectors ?? []) {
    const at =
      input.deletion?.report.dryRun === false ? searchTime(c.database?.searchedAt) : undefined;
    if (at !== undefined && about.tied)
      notChecked.push(
        `${names.system(c.connector)}: zapisy późniejsze niż szukanie danych tej osoby (${at.day}, ${at.time}, przed zmianą)`,
      );
    const staying = c.database?.staying ?? [];
    const unknown = staying.filter((s) => s.cause === 'not_recognised').length;
    const kept = staying.filter((s) => s.cause !== 'not_recognised' && s.cause !== 'retained');
    if (unknown > 0)
      notChecked.push(
        `${names.system(c.connector)}: pola nierozpoznane, których program nie zmienia: ${unknown}. Zapytaj, czy są w nich dane tej osoby`,
      );
    if (kept.length > 0)
      notChecked.push(
        `${names.system(c.connector)}: pola pozostawione bez zmian (decyzja w ustawieniach albo potrzebny klucz): ${kept.length}`,
      );
  }
  (input.review ? checked : notChecked).push('Zmiany w spisie danych od poprzedniej wersji');
  if (about.noSystems) return { checked, notChecked };
  if (!input.deletion) notChecked.push('Dane osoby w bazie i w podłączonych systemach');
  notChecked.push('Miejsca niepodłączone, np. poczta, arkusze, kopie zapasowe i papier');
  return { checked, notChecked };
}

/** Equal lines say nothing more, and their number would only count someone's records. */
function unique<T>(list: readonly T[]): T[] {
  return [...new Map(list.map((x) => [JSON.stringify(x), x])).values()];
}

// ---------------------------------------------------------------------------
// Technical appendix

const CHECKED_AGAINST = {
  none: 'nie sprawdzono',
  mock: 'lokalna atrapa (mock), nie prawdziwy dostawca',
  sandbox: 'środowisko testowe dostawcy',
  production: 'środowisko produkcyjne dostawcy',
} as const;

/** The weakest check among the operations the plugin carries out. */
function weakestCheck(c: PluginCapabilities | undefined): keyof typeof CHECKED_AGAINST | undefined {
  const used = (c?.resources ?? []).flatMap((r) =>
    Object.values(r.operations).flatMap((o) => (o.implemented ? [o.verified] : [])),
  );
  return (['none', 'mock', 'sandbox', 'production'] as const).find((v) => used.includes(v));
}
/** Against what the connection was checked, for the technical appendix of a report. */
export function checkedAgainst(c: PluginCapabilities | undefined): string {
  const weakest = weakestCheck(c);
  if (!weakest) return 'brak deklaracji';
  // The day the provider's documentation was read stands beside it, so "mock" is not the whole story.
  const read = documentationReadPl(c);
  const real = weakest === 'none' || weakest === 'mock';
  return (
    CHECKED_AGAINST[weakest] +
    (read !== null ? `; dokumentacja dostawcy czytana ${read}` : '') +
    (c?.connectorRan !== undefined
      ? `; sam program działał ${c.connectorRan
          .map((s) => `${s.on} ${s.wherePl} (${s.scopePl})`)
          .join(' oraz ')}`
      : real
        ? '; na prawdziwym koncie dotąd nie sprawdzono'
        : '')
  );
}

/** A random part such as the one in an external customer id. */
const looksRandom = (s: string): boolean =>
  s.split(/[^\p{L}\p{N}]+/u).some((part) => part.length >= 8 && /(?:\d\p{L}+){2}/u.test(part));

/**
 * Identifiers come from files. A value of a person, a path, a key or an external id in their place
 * is left out. The shape is all there is to go by, so a short or plain-looking value still passes.
 */
const identifier = (s: string): string =>
  s.length > 200 || /[\\/\p{C}]/u.test(s) || sensitiveKind(s) !== undefined || looksRandom(s)
    ? '(pominięto)'
    : s;

function toTechnical(
  input: ReportInput,
  view: CaseView | undefined,
  runId: string | null,
  resources: readonly ConnectorCoverage[],
  simulation: boolean,
  names: Names,
): TechnicalAppendix {
  const { context } = input;
  const unnamed = [
    ...(input.deletion && input.deletion.project === undefined ? ['raport z usunięcia'] : []),
    ...(input.dsar && input.dsar.project === undefined ? ['sprawa'] : []),
    ...(input.review && input.review.project === undefined ? ['przegląd mapy danych'] : []),
  ];
  return {
    version: REPORT_VERSION,
    kind: 'technical',
    simulation,
    project: input.project,
    caseNumber: input.caseNumber,
    runId,
    ...(input.deletion?.sha256 !== undefined ? { deletionSha256: input.deletion.sha256 } : {}),
    tool: { name: context.tool.name, version: context.tool.version },
    commit: commitLabel({ commit: context.commit, dirty: context.dirty === true }),
    dataMap: context.dataMap,
    policy: context.policy,
    connectors: (input.deletion?.report.connectors ?? []).map((c) => {
      const failure = failureOf(c);
      return {
        name: identifier(c.connector),
        type: identifier(c.type),
        ...(c.database?.server !== undefined ? { server: c.database.server } : {}),
        checkedAgainst: checkedAgainst(
          input.capabilities?.find((x) => x.type === c.type)?.capabilities,
        ),
        ...(failure ? { error: failureText(failure) } : {}),
      };
    }),
    resources: resources.map((r) => ({
      connector: identifier(r.connector),
      resource: identifier(r.resource),
      state: r.state,
      reason: r.reason,
      count: r.count,
    })),
    interim: view?.interim
      ? {
          sentOn: view.interim.sentOn,
          promised: view.interim.promised,
          sourceUrl: view.interim.sourceUrl,
        }
      : null,
    changesCompared: input.review !== undefined,
    reviewFindings: (input.review?.result.findings ?? []).map((f) => ({
      rule: f.rule,
      fieldId: identifier(f.fieldId),
      blocking: f.blocking,
    })),
    howToVerify: [
      'stonekeep report verify <folder raportu>',
      ...(input.deletion
        ? ['stonekeep request-status <raport z usunięcia> --decisions <plik decyzji>']
        : []),
      ...names.missing.map(
        (m) => `Brak nazwy dla klienta: „${m.short}” to ${identifier(m.technical)}`,
      ),
      ...(unnamed.length > 0
        ? [`Pliki bez nazwy projektu, zgodności nie sprawdzono: ${unnamed.join(', ')}`]
        : []),
    ],
  };
}
