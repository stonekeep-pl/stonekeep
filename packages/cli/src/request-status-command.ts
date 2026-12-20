import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  StonekeepError,
  addDays,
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
  DECISION_PL,
  assessRequest,
  createDefaultRegistry,
  describeNextActionPl,
  manualRoute,
  type AssessableReport,
  type ManualConfirmation,
  type ManualStep,
  type RequestAssessment,
  type RetentionApproval,
} from '@stonekeep/connectors';
import { readRunNote } from './run-journal.js';
import type { Io } from './index.js';

const pad = (s: string, n: number): string => s.padEnd(n);

function describeProblemPl(p: NonNullable<RequestAssessment['problems']>[number]): string {
  switch (p.code) {
    case 'system_missing':
      return `brakuje wyniku systemu, który był w planie: ${p.connector}`;
    case 'result_differs':
      return `wynik nie zgadza się z zapisaną oceną: ${p.connector}${p.resource === '*' ? '' : `: ${p.resource}`}`;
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

/** Operator summary in Polish, shared by `delete` and `request-status`. */
export function printRequestAssessment(r: RequestAssessment, io: Io, reportId?: string): void {
  if (reportId !== undefined) io.stdout(`Numer raportu: ${reportId}\n`);
  io.stdout(`Wniosek: ${DECISION_PL[r.decision]}\n`);
  for (const c of r.resources) {
    const count = c.count === null ? 'nie policzono' : String(c.count);
    const basis = c.approval
      ? `, podstawa: ${c.approval.reference} (${c.approval.approvedBy})`
      : c.confirmation
        ? `, ${confirmedPl(c)}: ${c.confirmation.evidence} (${c.confirmation.confirmedBy}, ${c.confirmation.confirmedOn})`
        : '';
    io.stdout(
      `  ${pad(c.connector, 12)} ${pad(c.resource, 20)} ${pad(describeStatePl(c), 26)} ${count}${basis}\n`,
    );
  }
  if (r.problems) {
    const old = r.problems.every((p) => p.code === 'older_format');
    io.stdout(
      `${old ? 'Raportu nie da się sprawdzić' : 'Raport jest niespójny'}, dlatego wniosku nie można na jego podstawie zamknąć:\n`,
    );
    for (const p of r.problems) io.stdout(`  - ${describeProblemPl(p)}\n`);
  }
  for (const a of r.nextActions) io.stdout(`Następny krok: ${describeNextActionPl(a)}\n`);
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
    if (existsSync(file)) throw new Error('it already exists, and a report is never overwritten');
    // Left by a run that was killed: its note next to the connector config tells the rest.
    if (existsSync(part) && !stillWritten(part)) rmSync(part);
    writeFileSync(part, mark, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new StonekeepError(
      'IO',
      `Nothing was changed. Cannot create the report file: ${errorMessage(error)}`,
    );
  }
  return {
    write(report) {
      const text = `${JSON.stringify(report, null, 2)}\n`;
      try {
        if (existsSync(file)) throw new Error('somebody created it in the meantime');
        writeFileAtomic(file, text);
        io.stderr(`Report: ${relative(io.cwd, file) || file}\n`);
      } catch (error) {
        io.stderr(`error: cannot write the report file (${errorMessage(error)}). It follows:\n`);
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
  if (!existsSync(path)) throw new StonekeepError('CONFIG', `${what} not found: ${path}`);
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

function printManualRoute(steps: readonly ManualStep[], io: Io): void {
  if (steps.length === 0) return;
  io.stdout('\nKroki, które robi człowiek:\n');
  for (const s of steps) {
    const who = s.assignedTo === undefined ? '' : `, robi: ${s.assignedTo}, do ${s.dueOn ?? '?'}`;
    io.stdout(`  ${stepName(s)} (${STEP_PL[s.state]}${who})\n`);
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
      `${option} needs a role or a case number, without personal data (podaj rolę albo numer sprawy, bez danych osobowych)`,
    );
  return v;
}

function pick(steps: readonly ManualStep[], names: readonly string[], option: string) {
  return names.map((name) => {
    const found = steps.find((s) => stepName(s) === name && s.state !== 'confirmed');
    if (!found)
      throw new StonekeepError(
        'CONFIG',
        `${option} "${name}" is not an open manual step of this report. Open: ${steps.map(stepName).join(', ') || 'none'}`,
      );
    return found;
  });
}

/** New entries for the decisions file from `--assign-to` or `--confirm`. */
function newEntries(
  flags: StatusFlags,
  steps: readonly ManualStep[],
  report: string,
  today: string,
  io: Io,
): { list: 'tasks' | 'confirmations'; entries: Record<string, string>[] } {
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
    return { list: 'confirmations', entries };
  }
  const assignedTo = plainText(flags.assignTo, '--assign-to');
  if (flags.received === undefined)
    throw new StonekeepError(
      'CONFIG',
      '--assign-to needs --received <YYYY-MM-DD>, the day the request arrived: the month for the answer runs from it',
    );
  addDays(flags.received, 0); // a real day
  const period = responseDeadline(`${flags.received}T12:00:00Z`);
  const dueOn = flags.due === undefined ? period.recommendedDate : addDays(flags.due, 0);
  if (dueOn < today)
    throw new StonekeepError(
      'CONFIG',
      `The day ${dueOn} has passed, so nobody can do it until then. Give --due (Termin minął: podaj nowy w --due.)`,
    );
  if (dueOn > period.deadline) {
    const max = responseDeadline(`${flags.received}T12:00:00Z`, { extended: true }).deadline;
    if (dueOn > max)
      throw new StonekeepError(
        'CONFIG',
        `Niczego nie zapisano. ${dueOn} to za późno: odpowiedź można przedłużyć najwyżej o dwa miesiące, czyli do ${max} (art. 12 ust. 3 RODO). Podaj w --due wcześniejszy dzień. (The law allows two more months at most.)`,
      );
    io.stderr(
      `uwaga: ${dueOn} to więcej niż miesiąc od wpływu wniosku (${period.deadline}). Przedłużenie jest możliwe tylko z uwagi na skomplikowany charakter żądania lub liczbę żądań, najwyżej o dwa miesiące, czyli do ${max}. Osoba musi dostać zawiadomienie z przyczyną w ciągu pierwszego miesiąca (art. 12 ust. 3 RODO).\n`,
    );
  }
  const chosen = flags.step
    ? pick(steps, flags.step, '--step')
    : steps.filter((s) => s.state !== 'confirmed' && s.assignedTo === undefined);
  const taken = chosen.filter((s) => s.assignedTo !== undefined).map(stepName);
  if (taken.length > 0 || chosen.length === 0)
    throw new StonekeepError(
      'CONFIG',
      `Nothing to assign. Change who does it in the decisions file${taken.length > 0 ? `: ${taken.join(', ')}` : ''}`,
    );
  const entries = chosen.map((s) => ({ ...of(s), assignedTo, assignedOn: today, dueOn }));
  return { list: 'tasks', entries };
}

/**
 * `stonekeep request-status <report.json> [--decisions <file.yaml>]`: judge a saved run again after
 * people approved a basis or finished a manual step. Contacts nothing. Only `--assign-to` and
 * `--confirm` write, and only into the decisions file. Exit 0 when the request can be closed, 4 when
 * it cannot, also when the parts of the file contradict each other.
 */
export function runRequestStatus(file: string, flags: StatusFlags, io: Io): number {
  let report: AssessableReport;
  const text = readFile(resolve(io.cwd, file), 'Report');
  if (text.trim() === '' || text.includes('"stonekeep-report-in-progress"') || readRunNote(text))
    throw new StonekeepError(
      'CONFIG',
      'This is not a report: the run that started it was interrupted or is still running. ' +
        'Run `stonekeep delete` for this person without --apply: it explains how far that run got. ' +
        '(Przerwane usuwanie: ten plik nie jest raportem.)',
    );
  try {
    report = JSON.parse(text) as AssessableReport;
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    throw new StonekeepError('CONFIG', 'The report is not a JSON file');
  }
  if (!Array.isArray((report as { connectors?: unknown } | null)?.connectors)) {
    throw new StonekeepError('CONFIG', 'The file is not a report of `stonekeep delete --json`');
  }

  const today = dateInZone(new Date().toISOString());
  const writes = flags.assignTo !== undefined || flags.confirm !== undefined;
  if (flags.assignTo !== undefined && flags.confirm !== undefined)
    throw new StonekeepError('CONFIG', 'Use --assign-to or --confirm, one at a time');
  if (writes && (flags.decisions === undefined || typeof report.id !== 'string'))
    throw new StonekeepError(
      'CONFIG',
      '--assign-to and --confirm need --decisions <file.yaml> and a report with an id',
    );
  const decisionsPath = resolve(io.cwd, flags.decisions ?? '');
  const decisions: RequestDecisions =
    flags.decisions === undefined || (writes && !existsSync(decisionsPath))
      ? { retentionApprovals: [], confirmations: [], tasks: [] }
      : parseRequestDecisions(readFile(decisionsPath, 'Decisions file'));

  // Incomplete or badly dated entries do not count; the assessment checks each of them.
  // Approvals from the connector config are already in the report; they need not be repeated.
  const saved: unknown = (report as { request?: { resources?: unknown } | null }).request
    ?.resources;
  const recorded = (Array.isArray(saved) ? (saved as unknown[]) : []).filter(
    (r): r is RequestAssessment['resources'][number] => typeof r === 'object' && r !== null,
  );
  const fromReport = recorded.flatMap((r) => (r.approval ? [r.approval] : []));
  const approvals = decisions.retentionApprovals as unknown as RetentionApproval[];
  const confirmations = decisions.confirmations as unknown as ManualConfirmation[];
  const assess = (a: RetentionApproval[], c: ManualConfirmation[]): RequestAssessment =>
    assessRequest(report, {
      approvals: [...fromReport, ...a],
      confirmations: c,
      savedFile: true,
    });
  const request = assess(approvals, confirmations);
  const manualSteps = manualRoute(request, {
    reportId: report.id,
    types: Object.fromEntries(
      // The file could hold anything.
      (report.connectors as (AssessableReport['connectors'][number] | null)[]).flatMap((c) =>
        c ? [[c.connector, c.type]] : [],
      ),
    ),
    capabilities: createDefaultRegistry().listCapabilities(),
    tasks: decisions.tasks,
    today,
  });
  if (writes) {
    const { list, entries } = newEntries(flags, manualSteps, report.id ?? '', today, io);
    const before = existsSync(decisionsPath) ? readFileSync(decisionsPath, 'utf8') : undefined;
    writeFileAtomic(decisionsPath, withRequestDecisions(before, list, entries));
    io.stderr(
      `Zapisano w ${relative(io.cwd, decisionsPath) || decisionsPath}: ${entries.map((e) => `${e.connector ?? ''}:${e.resource ?? ''}`).join(', ')}\n`,
    );
    return runRequestStatus(file, { decisions: flags.decisions, json: flags.json }, io);
  }
  // The parts of the file were compared with each other, and that is all that can be said about it.
  if (flags.json)
    io.stdout(
      `${JSON.stringify({ ...request, manualSteps, integrity: 'not_protected' }, null, 2)}\n`,
    );
  else {
    printRequestAssessment(request, io, report.id);
    printManualRoute(manualSteps, io);
    io.stdout(
      'Plik raportu nie jest chroniony przed zmianą: sprawdzono tylko, czy jego części do siebie pasują.\n',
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
  return request.canConfirm ? 0 : 4;
}
