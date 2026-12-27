/**
 * What `stonekeep statystyki` reads beside the schema and the history: the reports of requests of
 * persons, the impact assessment, the audit, the survey and the record of processing.
 *
 * Each file is read by the reader of its own module, so a new format of a file needs no change here: a
 * file that reader refuses is named on the terminal and left out, never guessed. Nothing a person typed
 * goes into the result: no number of a case, no name of a file, no text of a reason; only counts, days,
 * names of tables and of kinds of systems.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  audit,
  dateInZone,
  daysUntil,
  dpia,
  parseCase,
  parseJsonText,
  POLICY_FILENAME,
  printable,
  questionnaire,
  readDataMap,
  readOwnBytes,
  readPolicy,
  readRopaFile,
  ROPA_FILENAME,
  viewCase,
} from '@stonekeep/core';
import { createDefaultRegistry, judgeRun } from '@stonekeep/connectors';
import { auditStatusOf } from '../audyt-command.js';
import type { Missing } from './model.js';

export interface RequestStats {
  /** Files read as a case or as the report of a run. */
  files: number;
  leftOut: number;
  cases:
    | Missing
    | {
        total: number;
        open: number;
        closed: number;
        /** Open and past the day that counts. */
        overdue: number;
        closedLate: number;
        /** The open ones by their day, nearest first: the day and whole days left. No number of a case. */
        due: { on: string; daysLeft: number }[];
        /** Days from receipt to the closing entry, of the closed ones. */
        daysToClose?: { median: number; longest: number } | undefined;
      };
  runs:
    | Missing
    | {
        real: number;
        dry: number;
        /** Runs that ended on purpose before changing anything, by the reason of the program. */
        stoppedDry: number;
        stoppedReal: number;
        stoppedWhy: Record<string, number>;
        /** Rows as the reports of real runs give them. */
        rows: { deleted: number; anonymised: number; detached: number; kept: number };
        /** Tables with kept rows: the reports give a reason for each, and its text stays in the report. */
        keptTables: number;
        tables: number;
        /** Real runs that left something for a person to do in a system, and how many such things. */
        manualRuns: number;
        manualSteps: number;
        /** Kinds of systems the real runs reached, with the number of runs. */
        systems: Record<string, number>;
        /** Real runs after which the request can be closed, as the report itself judges. */
        closable: number;
        from?: string | undefined;
        to?: string | undefined;
      };
}

const none = (why: string, command?: string): Missing => ({ missing: true, why, command });

const median = (sorted: readonly number[]): number => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
};

const STOPPED_PL: Readonly<Record<string, string>> = {
  subject_not_found: 'nie znaleziono osoby',
  subject_not_unique: 'znaleziono więcej niż jedną osobę',
  identity_mismatch: 'dane osoby nie zgadzały się',
  scope_refused: 'zakres był szerszy niż dozwolony',
  unplanned_change: 'zmiana spoza planu',
  changes_not_counted: 'nie dało się policzyć zmian',
  plan_changed: 'plan zmienił się od próby',
  retention_forbids: 'obowiązek przechowywania',
  account_changed: 'konto zmieniło się od próby',
};
const stoppedPl = (reason: string): string => STOPPED_PL[reason] ?? 'inna przyczyna';

interface Rec {
  [key: string]: unknown;
}
const rec = (v: unknown): Rec | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : undefined;
const list = (v: unknown): Rec[] =>
  Array.isArray(v) ? v.flatMap((x) => (rec(x) === undefined ? [] : [x as Rec])) : [];

/** The JSON files of a folder and of its folders, a few levels deep. Links are not followed. */
function jsonFiles(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number): void => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      if (out.length >= 5000) return;
      const path = join(dir, e.name);
      if (e.isDirectory() && depth < 4) walk(path, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.json')) out.push(path);
    }
  };
  walk(folder, 0);
  return out;
}

export function requestsOf(
  folder: string,
  shown: string,
  today: string,
  warn: (line: string) => void,
): Missing | RequestStats {
  const how = `stonekeep delete --dry-run -o ${shown}/<data>-raport.json`;
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory())
    return none(
      `w projekcie nie ma folderu ${shown} z raportami wniosków, więc nie wiadomo, ile ich było`,
      how,
    );
  const capabilities = createDefaultRegistry().listCapabilities();
  const views: { view: ReturnType<typeof viewCase>; closedOn?: string | undefined }[] = [];
  const runs: Rec[] = [];
  let leftOut = 0;
  for (const path of jsonFiles(folder)) {
    const name = printable(path.slice(folder.length + 1).replace(/\\/g, '/'));
    let json: Rec | undefined;
    try {
      if (statSync(path).size > 16 * 1024 * 1024) throw new Error('too large');
      json = rec(parseJsonText(readOwnBytes(path).toString('utf8')));
    } catch {
      leftOut++;
      warn(`pominięto ${name}: pliku nie da się odczytać jako JSON`);
      continue;
    }
    if (json === undefined) continue;
    if (json['operation'] === 'delete' && Array.isArray(json['connectors'])) {
      let problems: unknown;
      try {
        problems = judgeRun(json as never, { savedFile: true, capabilities, today }).problems;
      } catch {
        problems = [{}];
      }
      if (Array.isArray(problems) && problems.length > 0) {
        leftOut++;
        warn(
          `pominięto ${name}: raport przebiegu jest w starszym albo nieznanym formacie albo nie zgadza się sam ze sobą (stonekeep request-status powie, co dokładnie)`,
        );
        continue;
      }
      runs.push(json);
    } else if (
      json['version'] === 1 &&
      Array.isArray(json['events']) &&
      typeof json['id'] === 'string' &&
      json['kind'] === undefined
    ) {
      try {
        const parsed = parseCase(json);
        const closing = parsed.events.find((e) => e.type === 'closed');
        views.push({
          view: viewCase(parsed, today),
          closedOn: closing === undefined ? undefined : dateInZone(closing.at),
        });
      } catch {
        leftOut++;
        warn(
          `pominięto ${name}: plik sprawy jest uszkodzony albo w wersji, której program nie zna`,
        );
      }
    }
    // every other file (an assessment, a manifest, a file for the panel) is no source of these numbers
  }
  if (views.length === 0 && runs.length === 0 && leftOut === 0)
    return none(`w folderze ${shown} nie ma raportu przebiegu ani pliku sprawy`, how);

  let cases: RequestStats['cases'];
  if (views.length === 0)
    cases = none(
      'w folderze nie ma plików spraw, więc nie wiadomo, ile wniosków jest otwartych, ile po terminie i ile dni trwały',
      'stonekeep report create --case-file <sprawa.json>',
    );
  else {
    const open = views.filter((v) => !v.view.closed);
    const days = views
      .flatMap((v) =>
        v.view.closed && v.closedOn !== undefined
          ? [daysUntil(v.view.deadline.receivedOn, v.closedOn)]
          : [],
      )
      .sort((a, b) => a - b);
    cases = {
      total: views.length,
      open: open.length,
      closed: views.length - open.length,
      overdue: open.filter((v) => v.view.overdue).length,
      closedLate: views.filter((v) => v.view.closedLate).length,
      due: open
        .map((v) => ({ on: v.view.dueDate, daysLeft: v.view.daysLeft }))
        .sort((a, b) => (a.on < b.on ? -1 : 1)),
      ...(days.length > 0 && {
        daysToClose: { median: median(days), longest: days.at(-1) ?? 0 },
      }),
    };
  }

  let ran: RequestStats['runs'];
  if (runs.length === 0)
    ran = none('w folderze nie ma raportów przebiegów usuwania, które program umie odczytać', how);
  else {
    const real = runs.filter((r) => r['dryRun'] !== true);
    const dry = runs.filter((r) => r['dryRun'] === true);
    const stopped = runs.filter((r) => rec(r['stopped']) !== undefined);
    const stoppedWhy: Record<string, number> = {};
    for (const r of stopped) {
      const reason = rec(r['stopped'])?.['reason'];
      const why = stoppedPl(typeof reason === 'string' ? reason : '');
      stoppedWhy[why] = (stoppedWhy[why] ?? 0) + 1;
    }
    const rows = { deleted: 0, anonymised: 0, detached: 0, kept: 0 };
    const tables = new Set<string>();
    const keptTables = new Set<string>();
    const systems: Record<string, number> = {};
    let manualRuns = 0;
    let manualSteps = 0;
    let closable = 0;
    for (const r of real) {
      for (const c of list(r['connectors'])) {
        if (c['status'] === 'skipped') continue;
        const type = typeof c['type'] === 'string' ? printable(c['type']).slice(0, 40) : 'inny';
        systems[type] = (systems[type] ?? 0) + 1;
        for (const s of list(rec(c['database'])?.['steps'])) {
          const n = typeof s['rows'] === 'number' && Number.isFinite(s['rows']) ? s['rows'] : 0;
          const table = typeof s['table'] === 'string' ? s['table'] : '';
          if (n > 0 && table !== '') tables.add(table);
          if (s['action'] === 'delete') rows.deleted += n;
          else if (s['action'] === 'anonymize') rows.anonymised += n;
          else if (s['action'] === 'detach') rows.detached += n;
          else if (s['action'] === 'retain') {
            rows.kept += n;
            if (n > 0 && table !== '') keptTables.add(table);
          }
        }
      }
      const request = rec(r['request']);
      const manual = list(request?.['resources']).filter(
        (x) => x['state'] === 'manual_required',
      ).length;
      if (manual > 0) manualRuns++;
      manualSteps += manual;
      if (request?.['decision'] === 'closable') closable++;
    }
    const days = runs
      .flatMap((r) => {
        try {
          return typeof r['finishedAt'] === 'string' ? [dateInZone(r['finishedAt'])] : [];
        } catch {
          return [];
        }
      })
      .sort();
    ran = {
      real: real.length,
      dry: dry.length,
      stoppedDry: stopped.filter((r) => r['dryRun'] === true).length,
      stoppedReal: stopped.filter((r) => r['dryRun'] !== true).length,
      stoppedWhy,
      rows,
      keptTables: keptTables.size,
      tables: tables.size,
      manualRuns,
      manualSteps,
      systems,
      closable,
      from: days[0],
      to: days.at(-1),
    };
  }
  return { files: views.length + runs.length, leftOut, cases, runs: ran };
}

// --- impact assessment, audit, survey ---------------------------------------------------------------

export interface DpiaStats {
  /** Activities of the record, and those with an assessment begun. */
  activities: number;
  assessed: number;
  risks: {
    described: number;
    notAssessed: number;
    /** Likelihood and severity both at 3 or 4: before any measure, today, and after the planned ones. */
    highBefore: number;
    highToday: number;
    highAfter: number;
  };
  /** Answers that the files have outgrown, and answers a person has to confirm. */
  stale: number;
  /** Which ones: the activity and the key that `stonekeep dpia potwierdz` takes. No text of an answer. */
  staleKeys: string[];
  toConfirm: number;
  measuresOpen: number;
  measuresOverdue: number;
  /** The measures that are not in place, nearest day first, each with its role. No text of a measure. */
  measures: { due: string; owner: string; overdue: boolean }[];
  reviewPassed: number;
}

export interface AuditStats {
  /**
   * The points of the audit as `stonekeep audyt sprawdz` states them today. Missing when the files the
   * audit is compared with cannot be read: then only the actions are counted.
   */
  answers?:
    | {
        points: number;
        current: number;
        /** The project changed after the answer: the ids of those points of the program, no text of anyone. */
        stale: number;
        staleIds: string[];
        toConfirm: number;
        unanswered: number;
      }
    | undefined;
  findings: { open: number; overdue: number; done: number };
  /** Of those not done: by weight. */
  bySeverity: Record<string, number>;
  /** The overdue ones, oldest day first, each with its role and weight. No text of a finding. */
  late: { due: string; owner: string; severity: string }[];
}

export interface SurveyStats {
  questions: number;
  withEvidence: number;
  partial: number;
  withoutEvidence: number;
  needsReview: number;
  unanswered: number;
}

export interface DeclaredRecipients {
  /**
   * Recipients named in the record of processing, without the entries still to be filled in. Only their
   * number: a name in the record is typed by a person and can be the name of one.
   */
  named: number;
  activities: number;
  toFill: number;
  transfers: number;
}

const missingFile = (file: string, command: string): Missing =>
  none(`w projekcie nie ma pliku ${file}`, command);
const broken = (file: string, warn: (line: string) => void, error: unknown): Missing => {
  warn(
    `pominięto ${file}: ${printable(error instanceof Error ? (error.message.split('\n')[0] ?? '') : '')}`,
  );
  return none(
    `plik ${file} jest uszkodzony albo w wersji, której ten program nie zna; powód wypisano w terminalu`,
  );
};

export function dpiaOf(
  root: string,
  datamapPath: string,
  today: string,
  role: (text: string) => string,
  warn: (line: string) => void,
): Missing | DpiaStats {
  const path = join(root, dpia.DPIA_FILENAME);
  if (!existsSync(path)) return missingFile(dpia.DPIA_FILENAME, 'stonekeep dpia sprawdz');
  const ropa = join(root, ROPA_FILENAME);
  if (!existsSync(ropa))
    return none(
      `jest ${dpia.DPIA_FILENAME}, ale nie ma rejestru czynności ${ROPA_FILENAME}, bez którego nie da się go ocenić`,
      'stonekeep ropa',
    );
  try {
    const policy = join(root, POLICY_FILENAME);
    const project = dpia.gatherFacts({
      map: readDataMap(datamapPath),
      ropa: readRopaFile(ropa),
      policy: existsSync(policy) ? readPolicy(policy) : undefined,
      paths: undefined,
      links: undefined,
      code: undefined,
    });
    const statuses = dpia.assess(project, dpia.readDpia(path).file, today);
    const stored = statuses.flatMap((s) =>
      s.risks.flatMap((r) =>
        r.stored !== undefined && r.stored.notApplicable === undefined ? [r.stored] : [],
      ),
    );
    const high = (l: 1 | 2 | 3 | 4 | undefined, s: 1 | 2 | 3 | 4 | undefined): boolean =>
      l !== undefined && s !== undefined && dpia.pointsToHighResidual(l, s);
    const measures = statuses
      .flatMap((s) => s.openMeasures)
      .sort((a, b) => (a.due < b.due ? -1 : 1));
    const items = statuses.flatMap((s) => s.items);
    return {
      activities: statuses.length,
      assessed: statuses.filter((s) => s.assessment !== undefined).length,
      risks: {
        described: stored.length,
        notAssessed: stored.filter((r) => r.likelihood === undefined || r.severity === undefined)
          .length,
        highBefore: stored.filter((r) => high(r.likelihood, r.severity)).length,
        highToday: stored.filter((r) => {
          const now = dpia.valuesToday(r);
          return high(now?.likelihood, now?.severity);
        }).length,
        highAfter: stored.filter((r) => high(r.residualLikelihood, r.residualSeverity)).length,
      },
      stale: items.filter((i) => i.state === 'nieaktualne').length,
      staleKeys: statuses.flatMap((s) =>
        s.items
          .filter((i) => i.state === 'nieaktualne')
          .map((i) => printable(`${s.id}: ${i.key}`).slice(0, 120)),
      ),
      toConfirm: items.filter((i) => i.state === 'do-potwierdzenia').length,
      measuresOpen: measures.length,
      measuresOverdue: measures.filter((m) => m.overdue).length,
      measures: measures.map((m) => ({ due: m.due, owner: role(m.owner), overdue: m.overdue })),
      reviewPassed: statuses.filter((s) => s.reviewUntil !== undefined && s.reviewUntil < today)
        .length,
    };
  } catch (error) {
    return broken(dpia.DPIA_FILENAME, warn, error);
  }
}

/** What stands for a point that the firm added to its audit. */
export const OWN_POINT = 'punkt własny firmy';

export function auditOf(
  root: string,
  today: string,
  role: (text: string) => string,
  warn: (line: string) => void,
): Missing | AuditStats {
  const path = join(root, audit.AUDIT_FILENAME);
  if (!existsSync(path)) return missingFile(audit.AUDIT_FILENAME, 'stonekeep audyt sprawdz');
  try {
    const file = audit.readAudit(path);
    const found = audit.findingStatuses(file, today);
    let answers: AuditStats['answers'];
    try {
      const { controls } = auditStatusOf(root, today);
      const stale = controls.filter((c) => c.state === 'nieaktualne');
      answers = {
        points: controls.length,
        current: controls.filter((c) => c.state === 'ok').length,
        stale: stale.length,
        // the name of a point of the firm is typed by a person: only a point of the program is named
        staleIds: stale.map((c) =>
          audit.controlById(c.control.id) === undefined ? OWN_POINT : c.control.id,
        ),
        toConfirm: controls.filter((c) => c.state === 'do-potwierdzenia').length,
        unanswered: controls.filter((c) => c.state === 'brak').length,
      };
    } catch {
      warn(
        `${audit.AUDIT_FILENAME}: nie udało się porównać odpowiedzi z plikami projektu, więc policzono tylko działania. Szczegóły: stonekeep audyt sprawdz`,
      );
    }
    const waiting = found.filter((f) => f.state !== 'wykonane');
    const late = found
      .filter((f) => f.state === 'po-terminie')
      .sort((a, b) => (a.finding.due < b.finding.due ? -1 : 1));
    const bySeverity: Record<string, number> = {};
    for (const f of waiting)
      bySeverity[f.finding.severity] = (bySeverity[f.finding.severity] ?? 0) + 1;
    return {
      ...(answers && { answers }),
      findings: {
        open: found.filter((f) => f.state === 'otwarte').length,
        overdue: late.length,
        done: found.length - waiting.length,
      },
      bySeverity,
      late: late.map((f) => ({
        due: f.finding.due,
        owner: role(f.finding.owner),
        severity: f.finding.severity,
      })),
    };
  } catch (error) {
    return broken(audit.AUDIT_FILENAME, warn, error);
  }
}

export function surveyOf(
  root: string,
  now: string,
  warn: (line: string) => void,
): Missing | SurveyStats {
  const path = join(root, questionnaire.QUESTIONNAIRE_FILENAME);
  if (!existsSync(path))
    return missingFile(questionnaire.QUESTIONNAIRE_FILENAME, 'stonekeep ankieta import <plik>');
  try {
    const q = questionnaire.readQuestionnaireFile(path);
    const { total, counts } = questionnaire.summarize(q, {
      now,
      lookup: (source: string) => questionnaire.hashProjectFile(root, source),
    });
    return {
      questions: total,
      withEvidence: counts['potwierdzone'] ?? 0,
      partial: counts['częściowo'] ?? 0,
      withoutEvidence: counts['brak dowodu'] ?? 0,
      needsReview: counts['wymaga przeglądu'] ?? 0,
      unanswered: counts['bez oceny'] ?? 0,
    };
  } catch (error) {
    return broken(questionnaire.QUESTIONNAIRE_FILENAME, warn, error);
  }
}

/** `Kurier Bałtyk sp. z o.o.` and `kurier bałtyk` are one name. */
export const sameName = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\b(?:sp\.? ?z ?o\.? ?o\.?|s\.? ?a\.?|sp\.? ?j\.?|sp\.? ?k\.?)(?=\s|$|[,;)])/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export function declaredOf(
  root: string,
  warn: (line: string) => void,
): Missing | (DeclaredRecipients & { names: Set<string> }) {
  const path = join(root, ROPA_FILENAME);
  if (!existsSync(path)) return missingFile(ROPA_FILENAME, 'stonekeep ropa');
  try {
    const ropa = readRopaFile(path);
    const all = ropa.activities.flatMap((a) => a.recipients);
    const toFill = all.filter((r) => /^\s*TODO\b/i.test(r)).length;
    const names = new Set(all.filter((r) => !/^\s*TODO\b/i.test(r)).map(sameName));
    names.delete('');
    return {
      names,
      named: names.size,
      activities: ropa.activities.length,
      toFill,
      transfers: ropa.activities.reduce((n, a) => n + a.transfers.length, 0),
    };
  } catch (error) {
    return broken(ROPA_FILENAME, warn, error);
  }
}
