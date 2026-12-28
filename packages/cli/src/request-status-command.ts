import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  PILOT,
  StonekeepError,
  dateInZone,
  errorMessage,
  looksPersonal,
  parseRequestDecisions,
  responseDeadline,
  withRequestDecisions,
  writeFileAtomic,
  type RequestDecisions,
} from '@stonekeep/core';
import {
  confirmedPl,
  describeStatePl,
  beforeClosingPl,
  decisionPl,
  createProjectRegistry,
  describeNextActionPl,
  groupNextActions,
  systemNamePl,
  judgeRun,
  manualRoute,
  type AssessableReport,
  type ManualConfirmation,
  type ManualStep,
  type RequestAssessment,
  type RetentionApproval,
} from '@stonekeep/connectors';
import {
  datesOf,
  isDay,
  isMissed,
  lastDay,
  lastDayForStep,
  missedPl,
  noticeProblem,
  receiptProblem,
  taskProblems,
  unknownFieldsPl,
  type RequestDates,
} from './request-dates.js';
import { copiesPl, searchedAtPl, succeededPl } from './after-run.js';
import { targetPl } from './where.js';
import { readRunNote } from './run-journal.js';
import { MONGO_CHECKED_SHORT, MONGO_OPEN_PL, keptOpen, mongoOpen } from './mongo-open.js';
import type { Io } from './index.js';

const pad = (s: string, n: number): string => s.padEnd(n);

function describeProblemPl(
  p: NonNullable<RequestAssessment['problems']>[number],
  systems: Systems,
): string {
  switch (p.code) {
    case 'system_missing':
      return `brakuje wyniku systemu, który był w planie: ${systemPl(p.connector, systems)}`;
    case 'result_differs':
      return `wynik nie zgadza się z zapisaną oceną: ${systemPl(p.connector, systems)}${p.resource === '*' ? '' : `: ${p.resource}`}`;
    case 'decision_differs':
      return 'zapisana decyzja nie wynika z zapisanych wyników';
    case 'assessment_missing':
      return 'brakuje oceny, którą polecenie delete zawsze zapisuje';
    case 'older_format':
      return 'ma starszy format (0.9.0 lub wcześniejszy), w którym nie widać, czy czegoś brakuje';
    case 'unknown_format':
      return 'raport nie ma budowy, którą zna ta wersja: brakuje części albo zapisała go inna wersja. Wróć do oryginału albo użyj wersji, która go zapisała';
  }
}

/** The database as a person knows it. In the config and in a decision it is called `postgres` on every server. */
export const systemPl = systemNamePl;
/** As a report holds them; a damaged one may hold anything. */
type Systems = readonly unknown[] | undefined;

/** Operator summary in Polish, shared by `delete` and `request-status`. */
export function printRequestAssessment(
  r: RequestAssessment,
  io: Io,
  reportId?: string,
  /** See `describeNextActionPl`. */
  places = '',
  /** The database as a person knows it: MySQL or MariaDB (`systemNamePl`). */
  systems?: Systems,
  /** The run stopped because a person has to answer questions first. */
  asked = false,
  /** What only the run that just ended knows. `request-status` reads a report and gives none. */
  run: { dryRun?: boolean; nobody?: boolean; pilot?: boolean } = {},
): void {
  if (reportId !== undefined) io.stdout(`Numer raportu: ${reportId}\n`);
  // The trial version ends with the plan, and nobody has made a request there yet.
  if ((run.pilot ?? PILOT) && run.dryRun === true && !asked && run.nobody !== true) {
    io.stdout('To jest sam plan. Dziś nic więcej nie trzeba robić.\n');
    return;
  }
  io.stdout(`Wniosek: ${decisionPl(r)}\n`);
  for (const line of beforeClosingPl(r.beforeClosing)) io.stdout(`  ${line}\n`);
  // Nobody has this key: no table holds anything of that person, so no table has a state or a duty.
  const resources =
    run.nobody === true ? r.resources.filter((c) => c.resource === '*') : r.resources;
  const actions = groupNextActions(
    run.nobody === true
      ? r.nextActions.filter((a) => a.code === 'check_subject_key')
      : r.nextActions,
  );
  for (const c of resources) {
    const count = c.count === null ? 'nie policzono' : String(c.count);
    const basis = c.approval
      ? `, podstawa: ${c.approval.reference} (${c.approval.approvedBy})`
      : c.confirmation
        ? `, ${confirmedPl(c)}: ${c.confirmation.evidence} (${c.confirmation.confirmedBy}, ${c.confirmation.confirmedOn})`
        : '';
    io.stdout(
      `  ${pad(systemPl(c.connector, systems), 12)} ${pad(c.resource, 20)} ${pad(describeStatePl(c), 26)} ${count}${basis}\n`,
    );
  }
  if (r.problems) {
    const old = r.problems.every((p) => p.code === 'older_format');
    io.stdout(
      `${old ? 'Raportu nie da się sprawdzić' : 'Raport jest niespójny'}, dlatego wniosku nie można na jego podstawie zamknąć:\n`,
    );
    for (const p of r.problems) io.stdout(`  - ${describeProblemPl(p, systems)}\n`);
  }
  for (const a of actions)
    io.stdout(
      `Następny krok: ${
        // the run stopped for questions: starting it again without answers would stop it again
        asked && a.code === 'start_connector'
          ? `Odpowiedz na pytania o tę bazę (${run.dryRun === true ? 'są wypisane wyżej' : 'pokazuje je próba bez --apply'}), potem uruchom polecenie ponownie${a.connector === undefined ? '' : ` (${systemPl(a.connector, systems)})`}`
          : describeNextActionPl(a, undefined, places, systems)
      }\n`,
    );
  // A report made before the program knew a place cannot name it. Say why it is open and how to go on.
  const silent = new Map<string, string[]>();
  for (const c of resources)
    if (c.reason === 'no_report' && c.resource !== '*')
      silent.set(c.connector, [...(silent.get(c.connector) ?? []), c.resource]);
  if (silent.size > 0)
    io.stdout(
      `Raport z wykonania nic nie mówi o tych miejscach: ${[...silent]
        .map(([system, list]) => `${systemPl(system, systems)}: ${list.join(', ')}`)
        .join(
          '; ',
        )}. Tak jest, gdy raport zapisała starsza wersja programu, która ich jeszcze nie znała. Uruchom usuwanie dla tej osoby jeszcze raz obecną wersją albo sprawdź te miejsca ręcznie i zapisz wynik dla tej sprawy (--confirm).\n`,
    );
  io.stdout('Ocena obejmuje tylko bazę i systemy wpisane w konfiguracji.\n');
}

/**
 * Keep the place of the report before anything is deleted: a wrong folder or an existing file must
 * stop the run, not lose its only record at the end. Until the run is over there is only
 * `<file>.part`, so a killed run leaves nothing that looks like a report. `write` falls back to
 * printing the report.
 */
export function reserveRunReport(
  file: string,
  io: Io,
): { write: (report: unknown) => void; discard: () => void } {
  const part = `${file}.part`;
  const mark = `${JSON.stringify({ kind: 'stonekeep-report-in-progress', startedAt: new Date().toISOString(), pid: process.pid })}\n`;
  try {
    if (existsSync(file)) throw new Error('już istnieje, a raportu nigdy nie nadpisujemy');
    // Left by a run that was killed: its note next to the connector config tells the rest.
    if (existsSync(part) && !stillWritten(part)) rmSync(part);
    writeFileSync(part, mark, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new StonekeepError(
      'IO',
      `Niczego nie zmieniono. Nie można utworzyć pliku raportu: ${errorMessage(error)}`,
    );
  }
  return {
    write(report) {
      const text = `${JSON.stringify(report, null, 2)}\n`;
      try {
        if (existsSync(file)) throw new Error('ktoś utworzył go w tym czasie');
        writeFileAtomic(file, text);
        io.stderr(`Raport: ${relative(io.cwd, file) || file}\n`);
      } catch (error) {
        io.stderr(
          `error: nie można zapisać pliku raportu (${errorMessage(error)}). Oto jego treść:\n`,
        );
        io.stdout(text);
      }
      rmSync(part, { force: true });
    },
    discard() {
      rmSync(part, { force: true });
    },
  };
}

function stillWritten(part: string): boolean {
  try {
    const { pid } = JSON.parse(readFileSync(part, 'utf8')) as { pid?: unknown };
    if (typeof pid !== 'number') return false;
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readFile(path: string, what: string): string {
  if (!existsSync(path)) throw new StonekeepError('CONFIG', `Nie ma pliku: ${what}, ${path}`);
  return readFileSync(path, 'utf8');
}

const STEP_PL: Readonly<Record<ManualStep['state'], string>> = {
  unassigned: 'nikt nie jest wyznaczony',
  assigned: 'przydzielone',
  overdue: 'PO TERMINIE',
  confirmed: 'potwierdzone',
};
const stepName = (s: Pick<ManualStep, 'connector' | 'resource'>): string =>
  `${s.connector}:${s.resource}`;

function printManualRoute(
  steps: readonly ManualStep[],
  receivedOn: string | undefined,
  io: Io,
): void {
  if (steps.length === 0) return;
  io.stdout('\nKroki, które robi człowiek:\n');
  // Places of one system with the same instruction, state and person are one step to read. Each is
  // still confirmed under its own name.
  const groups = new Map<string, ManualStep[]>();
  for (const s of steps) {
    const key = JSON.stringify([
      ...[s.connector, s.state, s.instructionPl],
      ...[s.assignedTo ?? null, s.dueOn ?? null],
    ]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  for (const group of groups.values()) {
    const [s] = group;
    if (!s) continue;
    const who = s.assignedTo === undefined ? '' : `, robi: ${s.assignedTo}, do ${s.dueOn ?? '?'}`;
    // The deadline comes from this day, and anybody can change it in the file.
    const from = who === '' || receivedOn === undefined ? '' : `, wniosek wpłynął ${receivedOn}`;
    io.stdout(`  ${group.map(stepName).join(', ')} (${STEP_PL[s.state]}${who})${from}\n`);
    if (s.state !== 'confirmed')
      s.instructionPl.forEach((t, i) => io.stdout(`    ${i + 1}. ${t}\n`));
  }
  const open = steps.filter((s) => s.state !== 'confirmed');
  const [first] = open;
  if (!first) return;
  if (open.some((s) => s.state === 'unassigned'))
    io.stdout(
      'Wyznacz osobę i termin: --decisions decyzje.yaml --assign-to "rola" --received <data wpływu wniosku>\n',
    );
  io.stdout(
    `Po wykonaniu zapisz potwierdzenie: --decisions decyzje.yaml --confirm "${stepName(first)}" --role "rola" --evidence "numer sprawy"\n`,
  );
}

export interface StatusFlags {
  decisions?: string | undefined;
  json: boolean;
  /** Role that gets the manual steps. Writes `tasks` into the decisions file. */
  assignTo?: string | undefined;
  /** Only these steps, `<system>:<resource>`. Default: every step nobody has yet. */
  step?: string[] | undefined;
  /** Day the request arrived: the steps have to be done within its legal period. */
  received?: string | undefined;
  due?: string | undefined;
  /** Why the period is extended, and on which day the person was told. Only together. */
  reason?: string | undefined;
  toldOn?: string | undefined;
  /** Steps that are done. Writes `confirmations` into the decisions file. */
  confirm?: string[] | undefined;
  role?: string | undefined;
  evidence?: string | undefined;
}

/** Roles and case numbers are kept for years, so no name, address or long number goes in. */
function plainText(value: string | undefined, option: string): string {
  const v = value?.trim() ?? '';
  if (v === '' || v.length > 200 || looksPersonal(v))
    throw new StonekeepError(
      'CONFIG',
      `W ${option} podaj rolę albo numer sprawy, bez danych osobowych.`,
    );
  return v;
}

/** A day typed by hand. `addDays` refuses the same, in English. */
function realDay(value: string, option: string): string {
  if (!isDay(value))
    throw new StonekeepError(
      'CONFIG',
      `W ${option} podaj prawdziwy dzień w postaci RRRR-MM-DD. Niczego nie zapisano.`,
    );
  return value;
}

function pick(steps: readonly ManualStep[], names: readonly string[], option: string) {
  return names.map((name) => {
    const found = steps.find((s) => stepName(s) === name && s.state !== 'confirmed');
    if (!found)
      throw new StonekeepError(
        'CONFIG',
        `${option}: „${name}” nie jest otwartym krokiem tego raportu. Otwarte: ${steps.map(stepName).join(', ') || 'nie ma'}`,
      );
    return found;
  });
}

function printDates(
  dates: RequestDates,
  problems: readonly string[],
  steps: readonly ManualStep[],
  today: string,
  io: Io,
): void {
  const { receivedOn, extension } = dates;
  if (receivedOn !== undefined) {
    io.stdout(
      isMissed(dates, today)
        ? `\nWniosek wpłynął ${receivedOn}. ${missedPl(receivedOn)}\n`
        : `\nWniosek wpłynął ${receivedOn}, odpowiedź najpóźniej ${lastDay(receivedOn, extension !== undefined)} (art. 12 ust. 3 RODO)${extension ? `: przedłużono (${extension.reason}), osobę zawiadomiono ${extension.personToldOn}` : ''}.\n`,
    );
  } else if (steps.some((s) => s.dueOn !== undefined))
    io.stdout(
      '\nW pliku decyzji nie ma dnia wpływu wniosku, więc terminów nie da się w pełni sprawdzić. Dopisz: requests: [{ report: <numer raportu>, receivedOn: <dzień> }]\n',
    );
  if (problems.length > 0)
    io.stdout(
      `Terminy, które się nie zgadzają (art. 12 ust. 3 RODO):\n${problems.map((p) => `  ${p}\n`).join('')}`,
    );
}

/** New entries for the decisions file from `--assign-to` or `--confirm`. */
function newEntries(
  flags: StatusFlags,
  steps: readonly ManualStep[],
  report: string,
  at: { today: string; reportDay: string | undefined },
  dates: RequestDates,
): {
  list: 'tasks' | 'confirmations' | 'requests' | 'extensions';
  entries: Record<string, string>[];
}[] {
  const { today } = at;
  const of = (s: ManualStep) => ({ report, connector: s.connector, resource: s.resource });
  if (flags.confirm) {
    const confirmedBy = plainText(flags.role, '--role');
    const evidence = plainText(flags.evidence, '--evidence');
    const entries = pick(steps, flags.confirm, '--confirm').map((s) => ({
      ...of(s),
      confirmedBy,
      confirmedOn: today,
      evidence,
    }));
    return [{ list: 'confirmations', entries }];
  }
  const assignedTo = plainText(flags.assignTo, '--assign-to');
  const refuse = (message: string): never => {
    throw new StonekeepError('CONFIG', `Niczego nie zapisano: ${message}.`);
  };
  if (dates.problems.length > 0)
    refuse(`najpierw popraw plik decyzji, bo ${dates.problems.join('; ')}`);
  if (flags.received !== undefined) realDay(flags.received, '--received');
  const receivedOn = dates.receivedOn ?? flags.received;
  if (receivedOn === undefined)
    throw new StonekeepError(
      'CONFIG',
      'Z --assign-to podaj --received <RRRR-MM-DD>, czyli dzień wpływu wniosku: od niego biegnie miesiąc na odpowiedź.',
    );
  if (flags.received !== undefined && flags.received !== receivedOn)
    refuse(
      `jeden wniosek ma jeden dzień wpływu. Dla tego raportu zapisano już ${receivedOn}, a podano ${flags.received}. Jeśli zapisany dzień jest błędny, popraw go w pliku decyzji (requests)`,
    );
  const notYet = receiptProblem(receivedOn, at);
  if (notYet !== undefined) refuse(notYet);
  // Both or neither: an extension without a reason, or that nobody was told of, is none.
  const asks = flags.reason !== undefined || flags.toldOn !== undefined;
  const HOW = `Dłuższy termin wymaga powodu i zawiadomienia osoby w ciągu pierwszego miesiąca: --reason "dlaczego" --told-on <dzień zawiadomienia>. Przedłużyć można najwyżej o dwa miesiące, czyli do ${lastDay(receivedOn, true)} (art. 12 ust. 3 RODO)`;
  if (asks && (flags.reason === undefined || flags.toldOn === undefined)) refuse(HOW);
  if (asks && dates.extension !== undefined)
    refuse('przedłużenie jest już zapisane w pliku decyzji');
  const added =
    flags.reason !== undefined && flags.toldOn !== undefined
      ? {
          personToldOn: realDay(flags.toldOn, '--told-on'),
          reason: plainText(flags.reason, '--reason'),
        }
      : undefined;
  const untold = added && noticeProblem(added.personToldOn, receivedOn, today);
  if (untold !== undefined) refuse(untold);
  const extension = dates.extension ?? added;
  const now: RequestDates = { receivedOn, ...(extension ? { extension } : {}), problems: [] };
  const last = lastDayForStep(now, today);
  if (isMissed(now, today) && flags.due === undefined)
    refuse(
      `${missedPl(receivedOn)} Podaj w --due dzień, który ustalacie u siebie, najpóźniej ${last}`,
    );
  const dueOn =
    flags.due === undefined
      ? responseDeadline(`${receivedOn}T12:00:00Z`, extension ? { extended: true } : {})
          .recommendedDate
      : realDay(flags.due, '--due');
  if (dueOn < today)
    throw new StonekeepError('CONFIG', `Dzień ${dueOn} już minął. Podaj nowy w --due.`);
  if (dueOn > last)
    refuse(
      isMissed(now, today)
        ? `${dueOn} to za późno. ${missedPl(receivedOn)} Najpóźniejszy dzień to ${last}`
        : extension
          ? `${dueOn} to za późno: odpowiedź można przedłużyć najwyżej o dwa miesiące, czyli do ${last} (art. 12 ust. 3 RODO)`
          : `${dueOn} to więcej niż miesiąc od wpływu wniosku (${last}). ${HOW}`,
    );
  const chosen = flags.step
    ? pick(steps, flags.step, '--step')
    : steps.filter((s) => s.state !== 'confirmed' && s.assignedTo === undefined);
  const taken = chosen.filter((s) => s.assignedTo !== undefined).map(stepName);
  if (taken.length > 0 || chosen.length === 0)
    throw new StonekeepError(
      'CONFIG',
      `Nie ma czego przydzielić. Osobę zmienisz w pliku z decyzjami${taken.length > 0 ? `: ${taken.join(', ')}` : ''}`,
    );
  const entries = chosen.map((s) => ({ ...of(s), assignedTo, assignedOn: today, dueOn }));
  return [
    ...(dates.receivedOn === undefined
      ? [{ list: 'requests' as const, entries: [{ report, receivedOn }] }]
      : []),
    ...(added ? [{ list: 'extensions' as const, entries: [{ report, ...added }] }] : []),
    { list: 'tasks', entries },
  ];
}

/**
 * `stonekeep request-status <report.json> [--decisions <file.yaml>]`: judge a saved run again after
 * people approved a basis or finished a manual step. Contacts nothing. Only `--assign-to` and
 * `--confirm` write, and only into the decisions file. Exit 0 when the request can be closed, 4 when
 * it cannot, also when the parts of the file contradict each other.
 */
export function runRequestStatus(file: string, flags: StatusFlags, io: Io): number {
  let report: AssessableReport;
  const text = readFile(resolve(io.cwd, file), 'raport');
  if (text.trim() === '' || text.includes('"stonekeep-report-in-progress"') || readRunNote(text))
    throw new StonekeepError(
      'CONFIG',
      'Ten plik nie jest raportem: usuwanie, które go zaczęło, przerwano albo jeszcze trwa. ' +
        'Uruchom stonekeep delete dla tej osoby bez --apply: powie, jak daleko doszło.',
    );
  try {
    report = JSON.parse(text) as AssessableReport;
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    throw new StonekeepError('CONFIG', 'Raport nie jest plikiem JSON.');
  }
  if (!Array.isArray((report as { connectors?: unknown } | null)?.connectors)) {
    throw new StonekeepError(
      'CONFIG',
      'To nie jest raport z polecenia stonekeep delete (plik z -o albo wynik --json).',
    );
  }

  const today = dateInZone(new Date().toISOString());
  const { startedAt } = report as { startedAt?: unknown };
  const reportDay =
    typeof startedAt === 'string' && !Number.isNaN(Date.parse(startedAt))
      ? dateInZone(startedAt)
      : undefined;
  const writes = flags.assignTo !== undefined || flags.confirm !== undefined;
  if (flags.assignTo !== undefined && flags.confirm !== undefined)
    throw new StonekeepError('CONFIG', 'Podaj --assign-to albo --confirm, nie oba naraz.');
  if (writes && (flags.decisions === undefined || typeof report.id !== 'string'))
    throw new StonekeepError(
      'CONFIG',
      '--assign-to i --confirm wymagają --decisions <plik.yaml> i raportu, który ma identyfikator.',
    );
  const decisionsPath = resolve(io.cwd, flags.decisions ?? '');
  const decisions: RequestDecisions =
    flags.decisions === undefined || (writes && !existsSync(decisionsPath))
      ? { retentionApprovals: [], confirmations: [], tasks: [], requests: [], extensions: [] }
      : parseRequestDecisions(readFile(decisionsPath, 'Decisions file'));

  io.stderr(unknownFieldsPl(decisions));

  // Incomplete or badly dated entries do not count; the assessment checks each of them.
  // Approvals from the connector config are already in the report; they need not be repeated.
  const approvals = decisions.retentionApprovals as unknown as RetentionApproval[];
  const confirmations = decisions.confirmations as unknown as ManualConfirmation[];
  const capabilities = createProjectRegistry(io.cwd).listCapabilities();
  const assess = (a: RetentionApproval[], c: ManualConfirmation[]): RequestAssessment =>
    judgeRun(report, { approvals: a, confirmations: c, capabilities, savedFile: true });
  const request = assess(approvals, confirmations);
  const manualSteps = manualRoute(request, {
    reportId: report.id,
    types: Object.fromEntries(
      // The file could hold anything.
      (report.connectors as (AssessableReport['connectors'][number] | null)[]).flatMap((c) =>
        c ? [[c.connector, c.type]] : [],
      ),
    ),
    capabilities,
    tasks: decisions.tasks,
    today,
  });
  const dates = datesOf(decisions, report.id, { today, reportDay });
  const dateProblems = [
    ...dates.problems,
    ...taskProblems(
      manualSteps
        .filter((s) => s.state !== 'confirmed')
        .map((s) => ({
          name: stepName(s),
          ...(s.assignedOn !== undefined ? { assignedOn: s.assignedOn } : {}),
          ...(s.dueOn !== undefined ? { dueOn: s.dueOn } : {}),
        })),
      dates,
      today,
    ),
  ];
  if (writes) {
    const all = newEntries(flags, manualSteps, report.id ?? '', { today, reportDay }, dates);
    const entries = all.at(-1)?.entries ?? [];
    let text = existsSync(decisionsPath) ? readFileSync(decisionsPath, 'utf8') : undefined;
    for (const { list, entries: more } of all) text = withRequestDecisions(text, list, more);
    writeFileAtomic(decisionsPath, text ?? '');
    io.stderr(
      `Zapisano w ${relative(io.cwd, decisionsPath) || decisionsPath}: ${entries.map((e) => `${e.connector ?? ''}:${e.resource ?? ''}`).join(', ')}\n`,
    );
    return runRequestStatus(file, { decisions: flags.decisions, json: flags.json }, io);
  }
  // MongoDB beside this project: the report knows nothing of it, so it cannot say that the request is done.
  const mongoHere = mongoOpen(io.cwd);
  // The parts of the file were compared with each other, and that is all that can be said about it.
  if (flags.json)
    io.stdout(
      `${JSON.stringify(
        {
          ...request,
          ...(mongoHere
            ? {
                canConfirm: false,
                decision: 'open',
                mongodb: {
                  covered: false,
                  deletion: 'by_administrator',
                  checked: MONGO_CHECKED_SHORT,
                },
              }
            : {}),
          manualSteps,
          ...(dates.receivedOn !== undefined ? { receivedOn: dates.receivedOn } : {}),
          ...(dates.extension ? { extension: dates.extension } : {}),
          dateProblems,
          integrity: 'not_protected',
        },
        null,
        2,
      )}\n`,
    );
  else {
    const shown = mongoHere ? keptOpen(request) : request;
    const first = succeededPl(report, shown, true);
    if (first !== undefined) io.stdout(`${first}\n`);
    const where = targetPl((report as { target?: unknown }).target);
    if (where !== undefined) io.stdout(`${where}\n`);
    printRequestAssessment(shown, io, report.id, '', report.connectors);
    printManualRoute(manualSteps, dates.receivedOn, io);
    if (manualSteps.length > 0) printDates(dates, dateProblems, manualSteps, today, io);
    if (mongoHere) io.stdout(`${MONGO_OPEN_PL}\n`);
    for (const line of [searchedAtPl(report), copiesPl(report)])
      if (line !== undefined) io.stdout(`${line}\n`);
    io.stdout(
      'Plik raportu nie jest chroniony przed zmianą: sprawdzono tylko, czy jego części do siebie pasują.\n',
    );
    if (flags.decisions !== undefined)
      io.stdout(
        'Plik decyzji też nie jest chroniony przed zmianą: każdy, kto ma do niego dostęp, może wpisać w nim inną osobę, dzień lub dowód.' +
          (dates.receivedOn === undefined
            ? '\n'
            : ` Od dnia wpływu (${dates.receivedOn}) liczy się każdy termin: porównaj go z samym wnioskiem.\n`),
      );
  }
  // A decision counts when the result is different without it. The others are named, so that a
  // confirmation written for another report is not taken for an accepted one.
  const result = JSON.stringify(request);
  const without = <T>(list: T[], i: number): T[] => list.filter((_, j) => j !== i);
  const idle = [
    ...approvals.flatMap((_, i) =>
      JSON.stringify(assess(without(approvals, i), confirmations)) === result
        ? [`retentionApprovals[${i}]`]
        : [],
    ),
    ...confirmations.flatMap((_, i) =>
      JSON.stringify(assess(approvals, without(confirmations, i))) === result
        ? [`confirmations[${i}]`]
        : [],
    ),
    ...decisions.tasks.flatMap((t, i) =>
      manualSteps.some(
        (s) =>
          t.report === report.id &&
          s.assignedTo === t.assignedTo &&
          stepName(s) === `${String(t.connector)}:${String(t.resource)}`,
      )
        ? []
        : [`tasks[${i}]`],
    ),
  ];
  const given = approvals.length + confirmations.length + decisions.tasks.length;
  if (idle.length > 0)
    io.stderr(
      `Uwaga: ${
        idle.length === given
          ? 'żadna decyzja z pliku nie pasuje do raportu'
          : `te wpisy z pliku decyzji nie wpływają na ocenę: ${idle.join(', ')}`
      }. Sprawdź nazwy, role, daty, dowody i numer raportu.\n`,
    );
  return request.canConfirm && !mongoHere ? 0 : 4;
}
