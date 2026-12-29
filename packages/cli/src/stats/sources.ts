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
  buildRopa,
  dateInZone,
  daysUntil,
  dpia,
  looksPersonal,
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
  SPECIAL_CATEGORIES,
  viewCase,
  type DataMap,
} from '@stonekeep/core';
import { createDefaultRegistry, createProjectRegistry, judgeRun } from '@stonekeep/connectors';
import { auditStatusOf } from '../audyt-command.js';
import { mapProblemPl } from '../parser-pl.js';
import type { Missing, MissingReason, UnreadFile } from './model.js';

export interface RequestStats {
  /** Files read as a case or as the report of a run. */
  files: number;
  leftOut: number;
  /**
   * Files that are a case by their shape and could not be read even for their days: such a request is in
   * no number here, open and overdue included. Named on the terminal with the cause.
   */
  casesUnread: number;
  /**
   * Cases counted from their days although the commands of cases refuse the file: a text in it holds an
   * address or a long number. They are in `cases`.
   */
  casesRefused: number;
  /** Every file of the folder that was left out, a case or not, each with its cause: things to do. */
  unreadFiles: UnreadFile[];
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

const none = (reason: MissingReason, why: string, command?: string, file?: string): Missing => ({
  missing: true,
  reason,
  ...(file !== undefined && { file }),
  why,
  command,
});

/** A name of a file as the page may show it: one that looks like a person stays on the terminal. */
export const shownFile = (name: string): string =>
  looksPersonal(name) || /\p{Lu}\p{Ll}+[\s_.-]+\p{Lu}\p{Ll}+/u.test(name)
    ? 'plik, którego nazwę program wypisał tylko w terminalu'
    : printable(name).slice(0, 120);

/**
 * Why a file was refused, in the words of its reader: the first lines of the message, without the folder of
 * the project and without anything that looks like data of a person.
 */
export function causeOf(error: unknown, root = ''): string {
  // the readers speak English; the page is Polish, as the terminal is
  let text = error instanceof Error ? mapProblemPl(error.message) : '';
  for (const path of new Set([root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')]))
    if (path !== '') text = text.split(path).join('.');
  const lines = text
    .split('\n')
    .map((l) => printable(l).trim())
    .filter((l) => l !== '');
  let said = lines
    .slice(0, 2)
    .join(' ')
    .replace(/\.[\\/](?=[\w.-]+\.(?:ya?ml|json)\b)/g, '')
    .replace(/^Cannot parse (?:datamap )?/, 'Nie można odczytać ')
    .replace(/not valid (YAML|JSON)/g, 'to nie jest poprawny $1')
    .replace(/\(line (\d+)\)/g, '(wiersz $1)');
  // the name of the file stands before the cause already
  said = said.replace(/^Nie można odczytać [\w./-]+: /, '');
  if (said.length > 220) {
    const sentence = said.lastIndexOf('. ', 220);
    said =
      sentence > 40
        ? said.slice(0, sentence + 1)
        : `${said.slice(0, said.lastIndexOf(' ', 220))} …`;
  }
  return said === '' || looksPersonal(said) ? 'powód program wypisał w terminalu' : said;
}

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

const LEFT_OUT_TEXT = 'tekst pominięty przez statystyki';

/**
 * The same case with every text that looks like data of a person replaced, and the names of the keys where
 * that was done. A case is refused for such a text; its days are still its days.
 */
function withoutPersonalTexts(json: Rec): { copy: Rec; keys: string[] } {
  const keys = new Set<string>();
  const walk = (v: unknown, key: string): unknown => {
    if (typeof v === 'string')
      return key !== 'at' && !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(v) && looksPersonal(v)
        ? (keys.add(key), LEFT_OUT_TEXT)
        : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    const r = rec(v);
    return r === undefined
      ? v
      : Object.fromEntries(Object.entries(r).map(([k, x]) => [k, walk(x, k)]));
  };
  const copy = walk({ ...json, id: undefined }, '') as Rec;
  const id = json['id'];
  copy['id'] = typeof id === 'string' && looksPersonal(id) ? (keys.add('id'), 'sprawa') : id;
  return { copy, keys: [...keys].filter((k) => /^[A-Za-z]{1,30}$/.test(k)).sort() };
}

/** Why a case was refused, in the words of the reader of cases; never a value from the file. */
function refusal(error: unknown): string {
  const lines = (error instanceof Error ? error.message : '')
    .split('\n')
    .map((l) => printable(l).trim())
    .filter((l) => l !== '' && !looksPersonal(l));
  const [head = '', ...rest] = lines;
  return [head.replace(/:$/, ''), ...rest.slice(0, 2)].join('; ').slice(0, 300);
}

export function requestsOf(
  root: string,
  folder: string,
  shown: string,
  today: string,
  warn: (line: string) => void,
): Missing | RequestStats {
  const how = `stonekeep delete --dry-run -o ${shown}/<data>-raport.json`;
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory())
    return none(
      'not-given',
      `w projekcie nie ma folderu ${shown} z raportami wniosków, więc nie wiadomo, ile ich było`,
      how,
    );
  const views: { view: ReturnType<typeof viewCase>; closedOn?: string | undefined }[] = [];
  const runs: Rec[] = [];
  let leftOut = 0;
  let casesUnread = 0;
  let casesRefused = 0;
  const unreadFiles: UnreadFile[] = [];
  const unread = (name: string, cause: string, command?: string): void => {
    unreadFiles.push({ file: `${shown}/${shownFile(name)}`, cause, ...(command && { command }) });
  };
  // a run may name a service that the project describes itself: without its description the report looks broken
  let registry;
  try {
    registry = createProjectRegistry(root);
  } catch (error) {
    registry = createDefaultRegistry();
    const cause =
      'opis własnej usługi jest odrzucony, więc raport przebiegu z tą usługą może tu wyglądać na niezgodny sam ze sobą';
    warn(`stonekeep.uslugi: ${cause}. ${refusal(error)}`);
    unreadFiles.push({ file: 'stonekeep.uslugi', cause });
  }
  const capabilities = registry.listCapabilities();
  const add = (parsed: ReturnType<typeof parseCase>): void => {
    const closing = parsed.events.find((e) => e.type === 'closed');
    views.push({
      view: viewCase(parsed, today),
      closedOn: closing === undefined ? undefined : dateInZone(closing.at),
    });
  };
  for (const path of jsonFiles(folder)) {
    const name = printable(path.slice(folder.length + 1).replace(/\\/g, '/'));
    let json: Rec | undefined;
    try {
      if (statSync(path).size > 16 * 1024 * 1024) throw new Error('too large');
      json = rec(parseJsonText(readOwnBytes(path).toString('utf8')));
    } catch {
      leftOut++;
      warn(`pominięto ${name}: pliku nie da się odczytać jako JSON`);
      unread(
        name,
        'pliku nie da się odczytać jako JSON; może to być plik sprawy albo raport przebiegu',
      );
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
        unread(
          name,
          'raport przebiegu jest w starszym albo nieznanym formacie albo nie zgadza się sam ze sobą',
          'stonekeep request-status <raport.json>',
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
        add(parseCase(json));
      } catch (error) {
        // a text with a phone number makes the file refused; the request and its days are still there
        const { copy, keys } = withoutPersonalTexts(json);
        try {
          if (keys.length === 0) throw error;
          add(parseCase(copy));
          casesRefused++;
          warn(
            `${name}: plik sprawy ma w polu ${keys.map((k) => `„${k}”`).join(', ')} adres e-mail albo długi numer (na przykład telefon), więc polecenia spraw go odrzucą, dopóki tekst nie będzie odwołaniem do dowodu. Wniosek policzono z dat wpisów`,
          );
        } catch (second) {
          casesUnread++;
          const cause =
            refusal(keys.length === 0 ? error : second) ||
            'plik jest uszkodzony albo w wersji, której program nie zna';
          warn(
            `nie odczytano pliku sprawy ${name}, więc tego wniosku nie ma w żadnej liczbie: ${cause}`,
          );
          unread(
            name,
            `plik sprawy nieodczytany, więc tego wniosku nie ma w żadnej liczbie, także wśród otwartych i po terminie: ${cause}`,
            'stonekeep report create --case-file <sprawa.json>',
          );
        }
      }
    }
    // every other file (an assessment, a manifest, a file for the panel) is no source of these numbers
  }
  if (views.length === 0 && runs.length === 0 && leftOut === 0 && casesUnread === 0)
    return none('not-given', `w folderze ${shown} nie ma raportu przebiegu ani pliku sprawy`, how);

  let cases: RequestStats['cases'];
  if (views.length === 0)
    cases =
      casesUnread > 0
        ? none(
            'unreadable',
            'żadnego pliku sprawy z folderu nie udało się odczytać, więc nie wiadomo, ile wniosków jest otwartych i ile po terminie; powód każdego wypisano w terminalu',
          )
        : none(
            'not-given',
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
    ran = none(
      'not-given',
      'w folderze nie ma raportów przebiegów usuwania, które program umie odczytać',
      how,
    );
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
  return {
    files: views.length + runs.length,
    leftOut,
    casesUnread,
    casesRefused,
    unreadFiles,
    cases,
    runs: ran,
  };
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
/** What the record says beyond its numbers, for the other sources of one project. */
export interface RecordFacts extends DeclaredRecipients {
  names: Set<string>;
  /** Fields of the map that an activity with a purpose in words covers. */
  withPurpose: Set<string>;
  /**
   * Fields of a special category (Art. 9) that an activity covers without both naming the field and giving
   * a condition of Art. 9(2). They are not in `withPurpose`: a purpose alone does not carry such a field.
   */
  special: Map<string, SpecialGap>;
}
export interface SpecialGap {
  /** The name of the activity, or its id where the name looks like a person. */
  activity: string;
  namesField: boolean;
  hasCondition: boolean;
}

const missingFile = (file: string, command: string): Missing =>
  none('not-kept', `w projekcie nie ma pliku ${file}`, command, file);
/** A file that is there and that its reader refuses: missing numbers, and a thing to do with the cause. */
export function brokenFile(
  file: string,
  warn: (line: string) => void,
  error: unknown,
  command: string,
  root = '',
): Missing {
  const cause = causeOf(error, root);
  warn(
    `pominięto ${file}: ${printable(error instanceof Error ? (error.message.split('\n')[0] ?? '') : '')}`,
  );
  return {
    missing: true,
    reason: 'unreadable',
    // the name only: a file of a folder is said with its folder in `why`, never with the path of the project
    file: file.split(/[\\/]/).pop() ?? file,
    why: `plik ${file} jest w projekcie, ale nie daje się odczytać (${cause})`,
    command,
    unread: { file, cause, command },
  };
}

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
      'not-evaluated',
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
    return brokenFile(dpia.DPIA_FILENAME, warn, error, 'stonekeep dpia sprawdz', root);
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
    return brokenFile(audit.AUDIT_FILENAME, warn, error, 'stonekeep audyt sprawdz', root);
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
    return brokenFile(
      questionnaire.QUESTIONNAIRE_FILENAME,
      warn,
      error,
      'stonekeep ankieta status',
      root,
    );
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
  map: DataMap | undefined,
  warn: (line: string) => void,
): Missing | RecordFacts {
  const path = join(root, ROPA_FILENAME);
  if (!existsSync(path)) return missingFile(ROPA_FILENAME, 'stonekeep ropa');
  try {
    const ropa = readRopaFile(path);
    const all = ropa.activities.flatMap((a) => a.recipients);
    const toFill = all.filter((r) => /^\s*TODO\b/i.test(r)).length;
    const names = new Set(all.filter((r) => !/^\s*TODO\b/i.test(r)).map(sameName));
    names.delete('');
    const withPurpose = new Set<string>();
    const special = new Map<string, SpecialGap>();
    if (map !== undefined)
      try {
        const written = new Map(ropa.activities.map((a) => [a.id, a]));
        for (const a of buildRopa(ropa, map, { asOf: '2000-01-01' }).activities) {
          if (!a.purposes.some((p) => !/^\s*TODO\b/i.test(p))) continue;
          const namesField = new Set(written.get(a.id)?.fields ?? []);
          const hasCondition = a.specialCategoryConditions.length > 0;
          for (const c of a.dataCategories)
            for (const f of c.fields) {
              if (!SPECIAL_CATEGORIES.has(c.category)) withPurpose.add(f);
              else if (namesField.has(f) && hasCondition) {
                withPurpose.add(f);
                special.delete(f);
              } else if (!withPurpose.has(f) && !special.has(f))
                special.set(f, {
                  activity: shownFile(a.name) === printable(a.name).slice(0, 120) ? a.name : a.id,
                  namesField: namesField.has(f),
                  hasCondition,
                });
            }
        }
      } catch {
        // the record does not fit the map: then no field is said to have its purpose there
      }
    return {
      names,
      withPurpose,
      special,
      named: names.size,
      activities: ropa.activities.length,
      toFill,
      transfers: ropa.activities.reduce((n, a) => n + a.transfers.length, 0),
    };
  } catch (error) {
    return brokenFile(ROPA_FILENAME, warn, error, 'stonekeep ropa', root);
  }
}
