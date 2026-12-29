/**
 * The numbers of `stonekeep statystyki`, counted from what a project already has on the disk: its files of
 * today and its local git history. Nothing is collected while people work and nothing is sent.
 *
 * Three rules hold for every number. A source that is missing is said to be missing, with the command that
 * would give it, and is never a zero. A number counted now from old commits says so: it is what this
 * version of the program says about them, not what somebody saw then. And nothing here is text that a
 * person typed: no purpose, no reason, no commit message, no name of a file of the project. Identifiers of
 * the schema, names of recipients from the settings, roles and days only.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  CHANGE_POLICY_FILENAME,
  POLICY_FILENAME,
  SPECIAL_CATEGORIES,
  VERSION,
  addDays,
  changeSubject,
  changeTitle,
  check,
  dataCategoryLabel,
  dateInZone,
  daysUntil,
  decisionDates,
  git,
  gitFailed,
  isUndetermined,
  loadConfig,
  openPastTree,
  parseChangePolicy,
  parseJsonText,
  pathInRepository,
  printable,
  readDataMap,
  readOwnBytes,
  readPolicy,
  type ChangeItem,
  type ChangePolicy,
  type ChangeReview,
  type CheckResult,
  type DataMap,
  type DataPolicy,
} from '@stonekeep/core';
import { compareRevisions } from '../changes.js';
import { nameOfProject } from '../project-name.js';
import { dayPl, form } from './words.js';
import {
  auditOf,
  brokenFile,
  causeOf,
  declaredOf,
  dpiaOf,
  requestsOf,
  sameName,
  surveyOf,
  type AuditStats,
  type DeclaredRecipients,
  type DpiaStats,
  type RequestStats,
  type SpecialGap,
  type SurveyStats,
} from './sources.js';

/** A source that is not there. `command`: what would give the numbers. */
export interface Missing {
  missing: true;
  /**
   * Why the number is not there, as one of five words that a program can act on. In the code a gap without
   * it cannot be written; a file of an older version of the program may lack it.
   */
  reason: MissingReason;
  /** The one file the gap is about: its name, never a path. */
  file?: string | undefined;
  why: string;
  command?: string | undefined;
  /**
   * The source is there and cannot be read: the file, the cause in the words of its reader, and the command
   * that says where the fault is. Such a file is a thing to do, not only a number that is missing.
   */
  unread?: UnreadFile | undefined;
}
/**
 * - `not-kept`: the project has no such file and nothing obliges it to (assessment, audit, record, survey);
 * - `not-given`: the source is absent, and the program needs it to say anything (the map, the decisions,
 *   the folder of requests, saved results of `stonekeep pr`);
 * - `unreadable`: the file is there and its reader refused it;
 * - `not-evaluated`: the program could not judge (no git, decisions with errors, no code read);
 * - `cut`: a limit of time or of count left it out.
 */
export type MissingReason = 'not-kept' | 'not-given' | 'unreadable' | 'not-evaluated' | 'cut';
export interface UnreadFile {
  file: string;
  cause: string;
  command?: string | undefined;
}
export const isMissing = (x: unknown): x is Missing =>
  typeof x === 'object' && x !== null && (x as { missing?: unknown }).missing === true;

/** What is known about the data at one moment. Counts of fields, never a field's content. */
export interface DataState {
  /** Fields with personal data that the schema has: those of the map that still exist and those outside it. */
  fields: number;
  inMap: number;
  outsideMap: number;
  byCategory: Record<string, number>;
  /** Fields of the special categories (Art. 9 GDPR), as the map names them. */
  special: number;
  /** Tables that hold at least one such field. */
  tables: number;
  tablesRead: number;
  columnsRead: number;
  /** Columns whose name does not say whether they are about a person. */
  questions: number;
  tablesNotAssessed: number;
  /** Of the fields in the map: with an answer in stonekeep.policy.yaml. */
  withPurpose: number;
  withOwner: number;
  withRetention: number;
  /** With a purpose and an owner. */
  decided: number;
  /** Schema files that could not be read: the counts above may lack their fields. */
  unreadSchemaFiles: number;
}

export interface Point {
  date: string;
  commit: string;
  tags: string[];
  state: DataState;
}

export type Outcome = 'stopped' | 'asked' | 'clean' | 'incomplete';
/** Where a field goes, in the classes the program knows. */
export type Target =
  'ai' | 'log' | 'analytics' | 'external' | 'own' | 'storage' | 'export' | 'unknown' | 'none';
/** What became of a thing that was stopped or asked about, as the files of today say. */
export type Fate = 'removed' | 'accepted' | 'mapped' | 'open' | 'untracked';

export interface ItemRecord {
  decision: 'block' | 'review';
  kind: string;
  /** The title of the kind, in the words of `stonekeep pr`. */
  title: string;
  /** The field and where it goes, in the words of `stonekeep pr`. */
  subject: string;
  fieldId: string;
  category?: string | undefined;
  target: Target;
  recipient?: string | undefined;
  /** Which rule decided, in words. */
  rule: string;
  fate: Fate;
  /** The day of the version in which that was first seen. */
  fateOn?: string | undefined;
  /** For `accepted` by an exception: who answers and until when. */
  acceptedBy?: { owner: string; until: string } | undefined;
}

export interface ChangeRecord {
  commit: string;
  /** The version it was compared with: `stonekeep pr --base <this>` shows what came since. */
  base: string;
  date: string;
  tags: string[];
  outcome: Outcome;
  items: ItemRecord[];
  /** Changes that were only shown. */
  shown: number;
  /** New columns whose name does not settle what they hold. */
  newQuestions: number;
}

export interface Tally {
  checked: number;
  clean: number;
  asked: number;
  stopped: number;
  incomplete: number;
}

export interface PeriodStats {
  key: '30' | '90' | 'all';
  label: string;
  from: string;
  to: string;
  changes:
    | Missing
    | (Tally & {
        /** The period of the same length before this one, when the history reaches it. */
        previous?: (Tally & { from: string; to: string }) | undefined;
        stoppedThings: number;
        askedThings: number;
        fates: Record<Fate, number>;
        byCategory: Record<string, number>;
        byTarget: Partial<Record<Target, number>>;
        byRule: Record<string, number>;
      });
  /** The fields at the start of the period, where a point of the history says it. */
  dataBefore?: { date: string; fields: number; decided: number; special: number } | undefined;
  /** Decisions written into stonekeep.policy.yaml in the period, from `git blame`. */
  answers: Missing | { written: number };
}

/** A thing in the code of today that the rules of today would stop, and that no decision covers. */
export interface StandingItem {
  subject: string;
  fieldId: string;
  recipient?: string | undefined;
  target: Target;
  category?: string | undefined;
  rule: string;
  /** A ban of the client, or grave data that go to an outside recipient without a decision. */
  why: 'ban' | 'grave';
  /**
   * How its day is known. `change`: a judged change brought it, on `since`. `start`: it is in the first
   * version of the repository (`since` is that day). `older`: it was there before the counted months.
   * `cut`: the judged history is not whole, so nobody knows. `uncommitted`: in the files, in no version yet.
   */
  age: 'change' | 'start' | 'older' | 'cut' | 'uncommitted';
  since?: string | undefined;
  /**
   * There was an exception for it and it is over, so it is no decision any more: the day it ended and who
   * answered for it. `fieldGone`: the exception names a field that the code no longer has (renamed, perhaps),
   * so it covers nothing.
   */
  exception?:
    | {
        field?: string | undefined;
        endedOn?: string | undefined;
        owner?: string | undefined;
        fieldGone?: true | undefined;
      }
    | undefined;
}
export interface Standing {
  items: StandingItem[];
  /** False: something of the code or the rules could not be read, so the list may be short. */
  complete: boolean;
  /** Files of code that were read. 0: no way through the code could be seen at all. */
  codeFiles: number;
}

export interface WaitingGroup {
  kind:
    | 'against-rules'
    | 'review-overdue'
    | 'exception-ended'
    | 'unmapped'
    | 'undecided'
    | 'question'
    | 'unread-schema'
    | 'review-soon'
    | 'exception-soon'
    | 'request-overdue'
    | 'request-soon'
    | 'finding-overdue'
    | 'measure-overdue'
    | 'dpia-stale'
    | 'audit-stale'
    | 'history-cut'
    | 'file-unread'
    | 'exception-leftover';
  level: 'now' | 'soon';
  title: string;
  /** Of fields without a purpose in the answers: how many have one in the record of processing. */
  purposeInRecord?: number | undefined;
  /**
   * Of them, fields of a special category (Art. 9) that the record covers without naming the field and a
   * condition of Art. 9(2): one sentence each. Never counted in `purposeInRecord`.
   */
  special?: string[] | undefined;
  /** One line per thing: an identifier with what is missing, a day, a role. */
  items: {
    text: string;
    owner?: string | undefined;
    due?: string | undefined;
    since?: string | undefined;
    /** Where each thing has its own command, as each unread file has. */
    command?: string | undefined;
    /** The day an exception for this thing ended. */
    ended?: string | undefined;
    /** What makes it wait, where things of one cause are settled in one go: see `matters`. */
    cause?: string | undefined;
  }[];
  /**
   * The same things as `items`, as a person meets them: what one person settles in one go is one matter,
   * with the number of items it holds. Twelve answers that one change made stale are one matter of size 12.
   */
  matters?: { text: string; size: number }[] | undefined;
  /** What to do, as a sentence; `command` is what to type. */
  next: string;
  command?: string | undefined;
}

export interface CollectedReviews {
  files: number;
  /** Files that are no result of `stonekeep pr` of a version this program knows. Named on the terminal. */
  leftOut: number;
  undated: number;
  tally: Tally;
  from?: string | undefined;
  to?: string | undefined;
  stoppedThings: number;
}

export interface HistoryFacts {
  /** Commits of the main line in the window, with a parent or not. */
  commits: number;
  from: string;
  to: string;
  /** Changes judged again, and how many of the window that is. */
  replayed: number;
  changesInWindow: number;
  /** Versions that could not be read or compared. */
  failed: number;
  shallow: boolean;
  /**
   * The copy of the repository ends inside the counted months: older changes of them are not on this disk.
   * A shallow copy that reaches behind the window is not cut.
   */
  shallowCut: boolean;
  /** The limit of changes or the time ended before the history did. */
  cut: 'none' | 'count' | 'time';
  /** How long the history took. Left out where the result has to be the same on every run. */
  ms?: number | undefined;
  /** Files changed and not committed: `today` sees them, the history does not. */
  dirty: boolean;
}

export interface ProjectStats {
  id: string;
  name: string;
  /** The state of the files on the disk. */
  today: Missing | DataState;
  history: Missing | HistoryFacts;
  points: Point[];
  /** Past changes judged now by this version of the program. Never mixed with `collected`. */
  replayed: ChangeRecord[];
  /** Results that `stonekeep pr` wrote when the changes were made, when a folder keeps them. */
  collected: Missing | CollectedReviews;
  waiting: Missing | WaitingGroup[];
  /**
   * What stands in the code of today against the rules of today, whenever it came: also what the first
   * version already held and what is older than the counted months. Apart from `replayed`, which is what was
   * stopped as a change; a thing that is in both is one thing here.
   */
  standing: Missing | Standing;
  /** Files of code that the program read in the code of today. 0: recipients come from decisions only. */
  codeFiles?: number | undefined;
  /** Files that are there and cannot be read: each is a thing to do. */
  unreadable: UnreadFile[];
  /** Who can get which fields in the code of today. */
  recipients:
    | Missing
    | {
        name: string;
        fields: number;
        /** The first day of the present run of getting data. Absent: it got them before the first judged change. */
        since?: string | undefined;
        /** It got data before, lost them all, and gets them again: the day of the version that took them away. */
        earlierUntil?: string | undefined;
        /** Periods at whose start it got no personal data: there it is new, a return included. */
        newIn: PeriodStats['key'][];
        /** The record of processing names it. Absent where there is no record or for the log. */
        inRecord?: boolean | undefined;
      }[];
  periods: PeriodStats[];
  /** Requests of persons, from the reports and case files in a folder of the project. */
  requests: Missing | RequestStats;
  /** Recipients the record of processing names: what was declared, beside what the code does. */
  declared: Missing | DeclaredRecipients;
  dpia: Missing | DpiaStats;
  audit: Missing | AuditStats;
  survey: Missing | SurveyStats;
  notes: string[];
}

export interface Statistics {
  version: 1;
  kind: 'stonekeep-statistics';
  program: string;
  asOf: string;
  windowMonths: number;
  /** `changes`: the limit somebody set, or null for every change of the counted months. */
  limits: { changes: number | null; seconds: number };
  projects: ProjectStats[];
}

export interface CollectOptions {
  today: string;
  windowMonths: number;
  /** The newest changes to judge again. Absent: every change of the counted months. */
  maxChanges?: number | undefined;
  /** A line now and then while the history is judged, for a person who waits. Never into the result. */
  progress?: ((line: string) => void) | undefined;
  /** How often, in milliseconds. Default: every five seconds, so a short run says nothing. */
  progressEveryMs?: number | undefined;
  /** When the work has to end, as `Date.now()`. */
  deadline: number;
  /** Ask git every question anew: for the test that the answers kept in memory are the same. */
  plainGit?: boolean | undefined;
  /** Write how long it took into the result. */
  timed: boolean;
  reviewsFolder: string;
  /** The folder in the project with reports of requests and case files. */
  requestsFolder: string;
  /** Names of input files that were left out go here, never into the result. */
  warn: (line: string) => void;
}

const HIDDEN_ROLE = 'osoba wpisana w zasadach (nie pokazano)';
/**
 * A role as the rules name it. The files ask for a role, and somebody may have typed a person: a text with
 * an address, a long number or two capitalised words in a row is not shown.
 */
export function roleShown(text: string | undefined): string | undefined {
  const t = printable(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t === '') return undefined;
  if (/@|\d{5,}/.test(t) || /\p{Lu}[\p{Ll}]+[\s-]+\p{Lu}[\p{Ll}]+/u.test(t) || t.length > 60)
    return HIDDEN_ROLE;
  return t;
}

const TAG_SHOWN = /^(?:v|wydanie-)?\d[\w.-]{0,18}$/i;
const id = (text: string): string => printable(text).slice(0, 120);
const answered = (text: string | undefined): boolean =>
  text !== undefined && text.trim() !== '' && !isUndetermined(text);

export function dataState(
  checked: CheckResult,
  map: DataMap,
  policy: DataPolicy | undefined,
): DataState {
  const stale = new Set(checked.stale.map((f) => f.id));
  const mapped = map.fields.filter((f) => !stale.has(f.id));
  const all = [...mapped, ...checked.unmapped];
  const byCategory: Record<string, number> = {};
  for (const f of all) byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  const decision = (fieldId: string) => policy?.fields[fieldId];
  const count = (has: (fieldId: string) => boolean): number =>
    mapped.filter((f) => has(f.id)).length;
  return {
    fields: all.length,
    inMap: mapped.length,
    outsideMap: checked.unmapped.length,
    byCategory: Object.fromEntries(Object.entries(byCategory).sort(([a], [b]) => (a < b ? -1 : 1))),
    special: all.filter((f) => SPECIAL_CATEGORIES.has(f.category)).length,
    tables: new Set(all.map((f) => f.id.slice(0, f.id.length - f.field.length - 1))).size,
    tablesRead: new Set(
      checked.identities.map((f) => f.id.slice(0, f.id.length - f.field.length - 1)),
    ).size,
    columnsRead: checked.identities.length,
    questions: checked.toCheck.length,
    tablesNotAssessed: checked.notAssessed.length,
    withPurpose: count((f) => answered(decision(f)?.purpose)),
    withOwner: count((f) => answered(decision(f)?.owner)),
    withRetention: count((f) => answered(decision(f)?.retention)),
    decided: count((f) => answered(decision(f)?.purpose) && answered(decision(f)?.owner)),
    unreadSchemaFiles: checked.incomplete.length,
  };
}

interface DiskState {
  checked: CheckResult;
  map: DataMap;
  policy: DataPolicy | undefined;
}

/** The files of one folder, read as `stonekeep check` reads them. Throws what that command would say. */
/** A file of the project that its reader refused: which one, so that the page can name it. */
class FileFault extends Error {
  constructor(
    readonly file: string,
    readonly inner: unknown,
  ) {
    super(inner instanceof Error ? inner.message : String(inner));
  }
}
function reading<T>(file: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new FileFault(file, error);
  }
}

function readFolder(root: string): DiskState | Missing {
  const config = reading('stonekeep.config.json', () => loadConfig(root));
  if (!existsSync(config.datamapPath))
    return {
      missing: true,
      reason: 'not-given',
      file: basename(config.datamapPath),
      why: 'projekt nie ma mapy danych',
      command: 'stonekeep scan',
    };
  const map = reading(basename(config.datamapPath), () => readDataMap(config.datamapPath));
  const checked = check(config, map, { allowIncomplete: true });
  const policyFile = join(config.root, POLICY_FILENAME);
  const policy = existsSync(policyFile)
    ? reading(POLICY_FILENAME, () => readPolicy(policyFile))
    : undefined;
  return { checked, map, policy };
}

const TARGET_OF = (i: ChangeItem): Target =>
  i.ai
    ? 'ai'
    : i.sink === undefined
      ? 'none'
      : i.sink === 'log' || i.sink === 'analytics' || i.sink === 'external' || i.sink === 'own'
        ? i.sink
        : i.sink === 'storage' || i.sink === 'export'
          ? i.sink
          : 'unknown';

/** Which rule gave the decision, in words. Ids of rules are the client's own labels. */
function ruleWords(i: ChangeItem): string {
  const v = i.accepted.because === i.because ? i.accepted : i.proposed;
  if (i.kind === 'unmapped-field') return 'pole poza mapą danych';
  if (v.grave === true && i.decision === 'block')
    return 'dane tej wagi nie idą do nowego odbiorcy bez zapisanej decyzji';
  if (i.because.startsWith('stonekeep.policy.yaml:'))
    return `reguła „${id(i.because.slice(i.because.indexOf(':') + 1))}” w ${POLICY_FILENAME}`;
  if (i.because === i.kind) return `zasada dla: ${changeTitle(i.kind).toLowerCase()}`;
  return `zakaz klienta „${id(i.because)}”`;
}

const SHORT_CATEGORY: Readonly<Record<string, string>> = {
  contact: 'dane kontaktowe',
  identity: 'dane identyfikacyjne',
  location: 'dane adresowe',
  government_id: 'numery i dokumenty',
  health: 'dane o zdrowiu',
  financial: 'dane finansowe',
  credential: 'dane logowania',
  demographic: 'dane demograficzne',
  special_category: 'szczególne kategorie',
  other: 'inne dane o osobie',
};
/** A category in two words, for lists. Its full name with examples stands once, in the table of categories. */
export const categoryShort = (category: string): string =>
  SHORT_CATEGORY[category] ??
  dataCategoryLabel('pl', category)
    .replace(/\s*\(.*$/, '')
    .toLowerCase();

/** The words of `stonekeep pr` for a thing, with the short name of its category. */
function shortSubject(i: ChangeItem): string {
  const words = changeSubject(i);
  return i.category === undefined
    ? words
    : words.replace(` (${dataCategoryLabel('pl', i.category)})`, ` (${categoryShort(i.category)})`);
}

function recordOf(commit: Commit, review: ChangeReview): ChangeRecord {
  const judged = review.items.filter((i) => i.decision !== 'show');
  return {
    commit: commit.id.slice(0, 10),
    base: (commit.parent ?? '').slice(0, 10),
    date: commit.date,
    tags: commit.tags,
    outcome:
      review.decision === 'block'
        ? 'stopped'
        : !review.complete
          ? 'incomplete'
          : review.decision === 'review'
            ? 'asked'
            : 'clean',
    items: judged.map((i) => ({
      decision: i.decision === 'block' ? 'block' : 'review',
      kind: i.kind,
      title: changeTitle(i.kind),
      subject: shortSubject(i),
      fieldId: id(i.fieldId),
      ...(i.category !== undefined && !i.unassessed && { category: i.category }),
      target: TARGET_OF(i),
      ...(i.recipient !== undefined && { recipient: id(i.recipient) }),
      rule: ruleWords(i),
      fate: 'untracked',
    })),
    shown: review.items.length - judged.length,
    newQuestions: review.unchecked.filter(
      (u) => u.isNew && (u.kind === 'field' || u.kind === 'table'),
    ).length,
  };
}

interface Commit {
  id: string;
  parent?: string | undefined;
  date: string;
  tags: string[];
}

const text = (out: Buffer): string => out.toString('utf8');

/** The main line of the history inside the window, newest first. */
function listCommits(
  root: string,
  since: string,
  max: number,
):
  | { commits: Commit[]; shallow: boolean; shallowCut: boolean; more: boolean; dirty: boolean }
  | Missing {
  if (pathInRepository(root) === undefined)
    return {
      missing: true,
      reason: 'not-evaluated',
      why: 'folder nie jest repozytorium git, więc nie ma historii do policzenia',
      command: 'git init',
    };
  const log = git(root, [
    'log',
    '--first-parent',
    `--format=%H%x1f%P%x1f%cI%x1f%D`,
    '-n',
    String(max + 1),
    `--since=${since}T00:00:00`,
    'HEAD',
    '--',
    '.',
  ]);
  if (gitFailed(log))
    return {
      missing: true,
      reason: 'not-evaluated',
      why: /does not have any commits|bad revision|unknown revision/.test(log.stderr)
        ? 'repozytorium nie ma jeszcze żadnej zapisanej wersji (commita)'
        : 'git nie odczytał historii tego repozytorium',
      command: 'git log',
    };
  const commits: Commit[] = [];
  for (const row of text(log).split('\n')) {
    const [hash = '', parents = '', when = '', refs = ''] = row.split('\x1f');
    if (!/^[0-9a-f]{40,64}$/.test(hash)) continue;
    let date: string;
    try {
      date = dateInZone(new Date(when).toISOString());
    } catch {
      continue;
    }
    const parent = parents.split(' ')[0];
    commits.push({
      id: hash,
      ...(parent ? { parent } : {}),
      date,
      tags: refs
        .split(', ')
        .filter((r) => r.startsWith('tag: '))
        .map((r) => r.slice(5))
        .filter((t) => TAG_SHOWN.test(t)),
    });
  }
  if (commits.length === 0)
    return {
      missing: true,
      // the months that are counted are a limit: an older history is there and was left out
      reason: 'cut',
      why: `w ostatnich miesiącach nie ma w historii żadnej wersji tego folderu (od ${since})`,
    };
  const shallow = git(root, ['rev-parse', '--is-shallow-repository']);
  const status = git(root, ['status', '--porcelain', '--', '.']);
  const isShallow = !gitFailed(shallow) && text(shallow).trim() === 'true';
  // the commits where the copy ends: git shows them without a parent, as if the history began there
  const ends = new Set<string>();
  if (isShallow) {
    const file = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'shallow']);
    try {
      if (!gitFailed(file))
        for (const line of readFileSync(text(file).trim(), 'utf8').split('\n'))
          ends.add(line.trim());
    } catch {
      // without the list every commit without a parent counts as such an end
    }
  }
  return {
    commits: commits.slice(0, max),
    more: commits.length > max,
    shallow: isShallow,
    shallowCut:
      isShallow &&
      commits.some((c) => c.parent === undefined && (ends.size === 0 || ends.has(c.id))),
    dirty: !gitFailed(status) && text(status).trim() !== '',
  };
}

/** What one judged version held, as far as the fate of an earlier thing needs it. */
interface Snap {
  date: string;
  /** Recipient ('' is the log) -> fields it can get. */
  receives: Map<string, Set<string>>;
  fields: Set<string>;
  unmapped: Set<string>;
  decided: Set<string>;
}

function snapOf(date: string, review: ChangeReview, state: DiskState): Snap {
  const stale = new Set(state.checked.stale.map((f) => f.id));
  const mapped = state.map.fields.filter((f) => !stale.has(f.id)).map((f) => f.id);
  const unmapped = state.checked.unmapped.map((f) => id(f.id));
  return {
    date,
    receives: new Map(
      review.receives.map((r) => [
        r.recipient === null ? '' : id(r.recipient),
        new Set(r.fields.map(id)),
      ]),
    ),
    fields: new Set([...mapped.map(id), ...unmapped]),
    unmapped: new Set(unmapped),
    decided: new Set(
      mapped
        .filter((f) => {
          const d = state.policy?.fields[f];
          return answered(d?.purpose) && answered(d?.owner);
        })
        .map(id),
    ),
  };
}

const sameThing = (
  a: { fieldId: string; recipient?: string | undefined },
  b: ChangeItem,
): boolean =>
  a.fieldId === id(b.fieldId) &&
  (a.recipient ?? '') === (b.recipient === undefined ? '' : id(b.recipient));

const LEAVES = /^(?:new-recipient|new-ai-transfer|new-path|new-place|masking-removed)$/;

/**
 * What became of the things of past changes, read from the versions after each of them and from the rules
 * of today. `records` and `snaps` are in the same order, oldest first.
 */
function settleFates(
  records: ChangeRecord[],
  snaps: readonly Snap[],
  /** What breaks a rule in the newest code, or undefined where nobody could tell. */
  problems: readonly ChangeItem[] | undefined,
  policy: DataPolicy | undefined,
  rules: ChangePolicy | undefined,
  today: string,
): void {
  records.forEach((record, k) => {
    const later = snaps.slice(k + 1);
    for (const item of record.items) {
      if (item.target !== 'none') {
        if (!LEAVES.test(item.kind)) continue;
        const gone = later.find(
          (s) => s.receives.get(item.recipient ?? '')?.has(item.fieldId) !== true,
        );
        if (gone !== undefined) {
          item.fate = 'removed';
          item.fateOn = gone.date;
        } else if (problems === undefined) continue;
        else if (problems.some((p) => sameThing(item, p))) item.fate = 'open';
        else if (item.decision === 'block') {
          item.fate = 'accepted';
          const e = rules?.exceptions.find(
            (x) =>
              id(x.field) === item.fieldId &&
              (x.recipient === undefined || id(x.recipient) === item.recipient) &&
              x.expiresOn >= today,
          );
          const owner = roleShown(e?.owner);
          if (e !== undefined && owner !== undefined)
            item.acceptedBy = { owner, until: e.expiresOn };
        } else if (decidedRecipient(policy, item)) item.fate = 'accepted';
        continue;
      }
      if (item.kind !== 'new-field' && item.kind !== 'unmapped-field') continue;
      item.fate = 'open';
      for (const s of later) {
        if (!s.fields.has(item.fieldId)) item.fate = 'removed';
        else if (item.kind === 'unmapped-field' && !s.unmapped.has(item.fieldId))
          item.fate = 'mapped';
        else if (item.kind === 'new-field' && s.decided.has(item.fieldId)) item.fate = 'accepted';
        else continue;
        item.fateOn = s.date;
        break;
      }
    }
  });
}

/** The answers name this recipient for this field: somebody wrote that it may get it. */
function decidedRecipient(policy: DataPolicy | undefined, item: ItemRecord): boolean {
  const d = Object.entries(policy?.fields ?? {}).find(([k]) => id(k) === item.fieldId)?.[1];
  return (d?.recipients ?? []).some((r) => id(r) === item.recipient);
}

const tallyOf = (records: readonly { outcome: Outcome }[]): Tally => ({
  checked: records.length,
  clean: records.filter((r) => r.outcome === 'clean').length,
  asked: records.filter((r) => r.outcome === 'asked').length,
  stopped: records.filter((r) => r.outcome === 'stopped').length,
  incomplete: records.filter((r) => r.outcome === 'incomplete').length,
});

const within = (date: string, from: string, to: string): boolean => date > from && date <= to;

function periodsOf(
  today: string,
  history: Missing | HistoryFacts,
  records: readonly ChangeRecord[],
  points: readonly Point[],
  written: Missing | (string | null)[],
): PeriodStats[] {
  const start = isMissing(history) ? today : addDays(history.from, -1);
  const spans: [PeriodStats['key'], string, string][] = [
    ['30', 'ostatnie 30 dni', addDays(today, -30)],
    ['90', 'ostatnie 90 dni', addDays(today, -90)],
    ['all', 'cały policzony okres', start],
  ];
  return spans.map(([key, label, from]): PeriodStats => {
    const inside = records.filter((r) => within(r.date, from, today));
    const items = inside.flatMap((r) => r.items);
    const blocked = items.filter((i) => i.decision === 'block');
    const days = daysUntil(today, from);
    const before = addDays(from, -days);
    const reaches =
      !isMissing(history) &&
      key !== 'all' &&
      history.from <= addDays(before, 1) &&
      history.cut === 'none' &&
      !history.shallowCut;
    const tallyBy = <K extends string>(of: (i: ItemRecord) => K | undefined): Record<K, number> => {
      const out: Partial<Record<K, number>> = {};
      for (const i of blocked) {
        const k = of(i);
        if (k !== undefined) out[k] = (out[k] ?? 0) + 1;
      }
      return out as Record<K, number>;
    };
    const fates: Record<Fate, number> = {
      removed: 0,
      accepted: 0,
      mapped: 0,
      open: 0,
      untracked: 0,
    };
    for (const i of blocked) fates[i.fate]++;
    const then = [...points].reverse().find((p) => p.date <= from);
    return {
      key,
      label,
      from: addDays(from, 1),
      to: today,
      changes: isMissing(history)
        ? history
        : {
            ...tallyOf(inside),
            ...(reaches && {
              previous: {
                ...tallyOf(records.filter((r) => within(r.date, before, from))),
                from: addDays(before, 1),
                to: from,
              },
            }),
            stoppedThings: blocked.length,
            askedThings: items.length - blocked.length,
            fates,
            byCategory: tallyBy((i) => i.category),
            byTarget: tallyBy((i) => i.target),
            byRule: tallyBy((i) => i.rule),
          },
      ...(then !== undefined &&
        key !== 'all' && {
          dataBefore: {
            date: then.date,
            fields: then.state.fields,
            decided: then.state.decided,
            special: then.state.special,
          },
        }),
      answers: isMissing(written)
        ? written
        : { written: written.filter((d) => d !== null && within(d, from, today)).length },
    };
  });
}

/** What to do with fields without a purpose or an owner, `known` of which have their purpose in the record. */
export const undecidedNext = (known: number, all: number, special = 0): string =>
  (known === 0
    ? `Osoba odpowiedzialna za dane wpisuje cel i właściciela każdego pola w ${POLICY_FILENAME}.`
    : `Cel ${known === all ? 'tych pól' : `${known} z tych pól`} jest już w rejestrze czynności (stonekeep.ropa.yaml) i nie trzeba go wymyślać: osoba odpowiedzialna za dane przenosi go do ${POLICY_FILENAME} i dopisuje, kto za pole odpowiada.${known === all ? '' : ' Przy pozostałych wpisuje cel i właściciela.'}`) +
  (special === 0
    ? ''
    : ' Pola szczególnej kategorii (art. 9) cel czynności nie obejmuje: dopisz takie pole do czynności w stonekeep.ropa.yaml (fields) razem z wyjątkiem z art. 9 ust. 2 (specialCategoryConditions), a potem wpisz jego cel i właściciela.');

const AGE_PL: Readonly<Record<StandingItem['age'], string>> = {
  change: '',
  start: ' (od początku historii)',
  older: ' (starsze niż policzony okres)',
  cut: ' (sprzed policzonych zmian; historia jest niepełna)',
  uncommitted: ' (w plikach, jeszcze w żadnej wersji)',
};

const fieldsPl = (n: number): string => `${n} ${form(n, 'pole', 'pola', 'pól')}`;
const answersPl = (n: number): string => `${n} ${form(n, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')}`;

/**
 * The things of a group as matters: what one person settles in one go is one. Stale answers of one file
 * came from changes of the project and are read again in one sitting; fields whose purpose stands in the
 * record are copied in one sitting; every other thing is its own matter.
 */
export function mattersOf(g: WaitingGroup): { text: string; size: number }[] {
  const n = g.items.length;
  if (n === 0) return [];
  switch (g.kind) {
    case 'dpia-stale':
      return [
        {
          text: `ocena skutków po zmianie w projekcie: ${answersPl(n)} do ponownej oceny`,
          size: n,
        },
      ];
    case 'audit-stale':
      return [{ text: `audyt po zmianie w projekcie: ${answersPl(n)} do przejrzenia`, size: n }];
    case 'unmapped':
      return [{ text: `mapa danych do uzupełnienia: ${fieldsPl(n)}`, size: n }];
    case 'question':
      return [
        {
          text: `do sprawdzenia, czy to dane osobowe: ${n} ${form(n, 'kolumna albo tabela', 'kolumny albo tabele', 'kolumn albo tabel')}`,
          size: n,
        },
      ];
    case 'undecided': {
      const by = new Map<string, number>();
      for (const i of g.items) by.set(i.cause ?? '', (by.get(i.cause ?? '') ?? 0) + 1);
      return [...by].map(([cause, size]) => ({
        text:
          cause === 'record'
            ? `cel do przepisania z rejestru czynności: ${fieldsPl(size)}`
            : cause === 'art9'
              ? `dane wrażliwe (art. 9) do opisania w rejestrze czynności: ${fieldsPl(size)}`
              : cause.startsWith('table:')
                ? `tabela ${cause.slice(6)}: cel i osoba odpowiedzialna do wpisania, ${fieldsPl(size)}`
                : `cel i osoba odpowiedzialna do wpisania: ${fieldsPl(size)}`,
        size,
      }));
    }
    default:
      return g.items.map((i) => ({ text: i.text, size: 1 }));
  }
}

/**
 * The things in the code of today that the rules of today would stop: one group, whatever else of the
 * project can be read. Where the code could not be judged, what the judged history still shows as open.
 */
function againstRules(
  standing: Missing | Standing,
  records: readonly ChangeRecord[],
): WaitingGroup[] {
  const out: WaitingGroup[] = [];
  const open = records.flatMap((r) =>
    r.items.filter((i) => i.decision === 'block' && i.fate === 'open').map((i) => ({ r, i })),
  );
  const against = isMissing(standing)
    ? open.map(({ r, i }) => ({
        text: `${i.subject}: ${i.rule}`,
        since: r.date,
        base: r.base,
        cause: undefined as string | undefined,
        ended: undefined as string | undefined,
        owner: undefined as string | undefined,
      }))
    : standing.items.map((s) => ({
        text: `${s.subject}: ${s.rule}${AGE_PL[s.age]}${
          s.exception?.endedOn === undefined
            ? ''
            : `; wyjątek od tej zasady skończył się ${dayPl(s.exception.endedOn)}`
        }${
          s.exception?.fieldGone
            ? '; wyjątek w zasadach wskazuje pole, którego w kodzie już nie ma, więc niczego nie obejmuje'
            : ''
        }`,
        since: s.age === 'change' ? s.since : undefined,
        // with an exception that is over, the thing is not new against any version: pr names it as it is
        base:
          s.age === 'change' && s.exception === undefined
            ? records.find((r) => r.date === s.since)?.base
            : undefined,
        cause: s.why,
        ended: s.exception?.endedOn,
        owner: s.exception?.owner,
      }));
  if (against.length > 0) {
    const bases = against.map((a) => a.base);
    const anyBan = !isMissing(standing) && standing.items.some((s) => s.why === 'ban');
    out.push({
      kind: 'against-rules',
      level: 'now',
      title:
        'W dzisiejszym kodzie wbrew zakazowi projektu albo wbudowanej regule programu, bez zapisanej decyzji',
      items: against.map(({ text, since, cause, ended, owner }) => ({
        text,
        since,
        ...(cause !== undefined && { cause }),
        ...(ended !== undefined && { ended }),
        ...(owner !== undefined && { owner }),
      })),
      next: `Usuń pole z tego miejsca w kodzie albo zapisz decyzję klienta: wyjątek w ${CHANGE_POLICY_FILENAME} (pole, odbiorca, osoba odpowiedzialna, powód i termin) albo odbiorcę przy polu w ${POLICY_FILENAME}. To stan dzisiejszego kodu według dzisiejszych zasad, także tego, co było w kodzie przed pierwszą policzoną zmianą.${
        bases.every((b) => b !== undefined)
          ? ' Polecenie porównuje dzisiejszy kod z wersją sprzed najstarszej z tych zmian, więc pokazuje każdą z nich.'
          : anyBan
            ? ' Polecenie wymienia złamane zakazy pod „Było już wcześniej”.'
            : ''
      }`,
      // the version before the oldest of them: compared with it, each is still new
      command: bases.every((b) => b !== undefined)
        ? `stonekeep pr --base ${bases[0] ?? 'HEAD'}`
        : anyBan
          ? 'stonekeep pr --base HEAD'
          : undefined,
    });
  }

  return out;
}

function waitingOf(
  disk: DiskState,
  rules: ChangePolicy | undefined,
  records: readonly ChangeRecord[],
  today: string,
  /** Fields whose purpose the record of processing gives, and a base for `stonekeep pr` that exists. */
  withPurpose: ReadonlySet<string>,
  base: string | undefined,
  special: ReadonlyMap<string, SpecialGap>,
  standing: Missing | Standing,
): WaitingGroup[] {
  const out: WaitingGroup[] = [];
  const { checked, map, policy } = disk;
  const stale = new Set(checked.stale.map((f) => f.id));
  const mapped = map.fields.filter((f) => !stale.has(f.id));

  const overdue = Object.entries(policy?.fields ?? {})
    .filter(([, d]) => d.reviewBy !== undefined && d.reviewBy < today)
    .sort(([, a], [, b]) => ((a.reviewBy ?? '') < (b.reviewBy ?? '') ? -1 : 1));
  if (overdue.length > 0)
    out.push({
      kind: 'review-overdue',
      level: 'now',
      title: 'Decyzje po terminie przeglądu',
      items: overdue.map(([field, d]) => ({
        text: id(field),
        owner: roleShown(d.owner),
        due: d.reviewBy,
      })),
      next: `Osoba odpowiedzialna czyta decyzję jeszcze raz i wpisuje nowy termin (reviewBy) w ${POLICY_FILENAME}.`,
      command: 'stonekeep check',
    });

  const ended = [
    ...(policy?.exceptions ?? []).map((e) => ({
      field: e.field,
      owner: e.approvedBy,
      on: e.expiresOn,
      file: POLICY_FILENAME,
      way: undefined as string | undefined,
    })),
    ...(rules?.exceptions ?? []).map((e) => ({
      field: e.recipient === undefined ? e.field : `${e.field} → ${e.recipient}`,
      owner: e.owner,
      on: e.expiresOn,
      file: CHANGE_POLICY_FILENAME,
      way: `${id(e.field)}\0${e.recipient === undefined ? '' : id(e.recipient)}`,
    })),
  ].sort((a, b) => (a.on < b.on ? -1 : 1));
  // An exception of the client that is over and whose way still stands in the code is that thing in the
  // code, said there with the day the exception ended: not a second thing to do. One that is over and
  // covers nothing the code does today is only a leftover in the rules.
  const stands = new Set(
    isMissing(standing)
      ? []
      : standing.items.flatMap((s) =>
          s.exception?.field === undefined
            ? []
            : [`${s.exception.field}\0${s.recipient ?? ''}`, `${s.exception.field}\0`],
        ),
  );
  const looked = !isMissing(standing) && standing.complete && standing.codeFiles > 0;
  const over = ended.filter((e) => e.on < today && !(e.way !== undefined && stands.has(e.way)));
  const leftover = over.filter((e) => e.way !== undefined && looked);
  const past = over.filter((e) => !leftover.includes(e));
  if (leftover.length > 0)
    out.push({
      kind: 'exception-leftover',
      level: 'now',
      title: 'Wyjątki po terminie, które dziś niczego nie dotyczą',
      items: leftover.map((e) => ({ text: id(e.field), owner: roleShown(e.owner), due: e.on })),
      next: `W dzisiejszym kodzie nie ma już drogi, której dotyczył taki wyjątek, albo żadna zasada jej nie zatrzymuje. To tylko pozostałość w zasadach: usuń wyjątek z ${CHANGE_POLICY_FILENAME}.`,
    });
  if (past.length > 0)
    out.push({
      kind: 'exception-ended',
      level: 'now',
      title: 'Wyjątki, których termin minął',
      items: past.map((e) => ({ text: id(e.field), owner: roleShown(e.owner), due: e.on })),
      next: 'Zasada znów obowiązuje. Osoba, która przyjęła wyjątek, przedłuża go z nowym terminem albo dane przestają tam trafiać.',
      command: base === undefined ? undefined : `stonekeep pr --base ${base}`,
    });

  if (checked.unmapped.length > 0)
    out.push({
      kind: 'unmapped',
      level: 'now',
      title: 'Pola z danymi osobowymi, których nie ma w mapie danych',
      items: checked.unmapped.map((f) => ({ text: id(f.id) })),
      next: 'Odśwież mapę i dodaj ją do repozytorium razem ze zmianą.',
      command: 'stonekeep scan',
    });

  const undecided = mapped
    .map((f) => {
      const d = policy?.fields[f.id];
      const lacks = [
        ...(answered(d?.purpose) ? [] : ['celu']),
        ...(answered(d?.owner) ? [] : ['osoby odpowiedzialnej']),
      ];
      return { f, d, lacks };
    })
    .filter((x) => x.lacks.length > 0);
  // the purpose of such a field is written down already, only in the other file
  const inRecord = (x: (typeof undecided)[number]): boolean =>
    x.lacks.includes('celu') && withPurpose.has(x.f.id);
  const known = undecided.filter(inRecord).length;
  // Art. 9: the purpose of an activity that covers the table does not carry such a field
  const gapOf = (x: (typeof undecided)[number]): string | undefined => {
    const g = x.lacks.includes('celu') ? special.get(x.f.id) : undefined;
    return g === undefined
      ? undefined
      : `czynność „${id(g.activity)}” ${g.namesField ? 'wymienia to pole' : 'obejmuje tabelę, ale nie wymienia tego pola'}${g.hasCondition ? '' : `${g.namesField ? ', ale' : ' i'} nie podaje wyjątku z art. 9 ust. 2`}`;
  };
  const gaps = undecided.flatMap((x) => {
    const g = gapOf(x);
    return g === undefined ? [] : [`${id(x.f.id)}: ${g}`];
  });
  if (undecided.length > 0)
    out.push({
      kind: 'undecided',
      level: 'now',
      title: 'Pola bez zapisanego celu albo osoby odpowiedzialnej',
      ...(known > 0 && { purposeInRecord: known }),
      ...(gaps.length > 0 && { special: gaps }),
      items: undecided.map((x) => ({
        text: `${id(x.f.id)}: brak ${x.lacks.join(' i ')}${inRecord(x) ? ' (cel jest w rejestrze czynności)' : ''}${gapOf(x) === undefined ? '' : ` (szczególna kategoria, art. 9: ${gapOf(x) ?? ''})`}`,
        cause: inRecord(x)
          ? 'record'
          : gapOf(x) !== undefined
            ? 'art9'
            : `table:${id(x.f.id).split('.')[0] ?? ''}`,
        owner: roleShown(answered(x.d?.owner) ? x.d?.owner : undefined),
        since: records.find((r) =>
          r.items.some((i) => i.kind === 'new-field' && i.fieldId === id(x.f.id)),
        )?.date,
      })),
      next: undecidedNext(known, undecided.length, gaps.length),
      command: policy === undefined ? 'stonekeep policy --init' : undefined,
    });

  const questions = [
    ...checked.toCheck.map((f) => ({ text: `pole ${id(f.id)}` })),
    ...checked.notAssessed.map((t) => ({ text: `tabela ${id(t.table)}` })),
  ];
  if (questions.length > 0)
    out.push({
      kind: 'question',
      level: 'now',
      title: 'Kolumny i tabele, których nazwa nie mówi, czy są o ludziach',
      items: questions,
      next: 'Programista odpowiada na nie tabela po tabeli: polecenie pokazuje gotowy wpis do ustawień.',
      command: 'stonekeep scan --dry-run --pytania',
    });

  if (checked.incomplete.length > 0)
    out.push({
      kind: 'unread-schema',
      level: 'now',
      title: 'Pliki schematu, których nie udało się odczytać',
      items: [{ text: `plików: ${checked.incomplete.length}; liczby pól mogą być za małe` }],
      next: 'Polecenie wymienia te pliki i mówi, dlaczego ich nie odczytało.',
      command: 'stonekeep check',
    });

  const soon = addDays(today, 30);
  const reviews = Object.entries(policy?.fields ?? {})
    .filter(([, d]) => d.reviewBy !== undefined && d.reviewBy >= today && d.reviewBy <= soon)
    .sort(([, a], [, b]) => ((a.reviewBy ?? '') < (b.reviewBy ?? '') ? -1 : 1));
  if (reviews.length > 0)
    out.push({
      kind: 'review-soon',
      level: 'soon',
      title: 'Decyzje do przeglądu w ciągu 30 dni',
      items: reviews.map(([field, d]) => ({
        text: id(field),
        owner: roleShown(d.owner),
        due: d.reviewBy,
      })),
      next: `Termin (reviewBy) jest w ${POLICY_FILENAME}.`,
    });
  const ending = ended.filter((e) => e.on >= today && e.on <= soon);
  if (ending.length > 0)
    out.push({
      kind: 'exception-soon',
      level: 'soon',
      title: 'Wyjątki, które kończą się w ciągu 30 dni',
      items: ending.map((e) => ({ text: id(e.field), owner: roleShown(e.owner), due: e.on })),
      next: 'Po terminie zasada znów obowiązuje.',
    });
  return out;
}

/** Results of `stonekeep pr --format json` that a folder keeps, by the day in the name of each file. */
function collectedOf(
  folder: string,
  command: string | undefined,
  warn: (line: string) => void,
): Missing | CollectedReviews {
  const none: Missing = {
    missing: true,
    reason: 'not-given',
    why: `projekt nie zapisuje wyników stonekeep pr, więc nie wiadomo, co program powiedział wtedy, gdy zmiany powstawały${
      command === undefined
        ? '; stonekeep pr porównuje dwie wersje z historii git, a ten folder nie ma jeszcze dwóch wersji'
        : ''
    }`,
    command,
  };
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return none;
  const names = readdirSync(folder)
    .filter((n) => n.toLowerCase().endsWith('.json'))
    .sort();
  if (names.length === 0) return none;
  const seen: { outcome: Outcome; date?: string | undefined; blocked: number }[] = [];
  let leftOut = 0;
  for (const name of names) {
    let review: Partial<ChangeReview>;
    try {
      review = parseJsonText(
        readOwnBytes(join(folder, name)).toString('utf8'),
      ) as Partial<ChangeReview>;
    } catch {
      review = {};
    }
    if (
      review.kind !== 'change-review' ||
      review.version !== 1 ||
      !Array.isArray(review.items) ||
      typeof review.complete !== 'boolean'
    ) {
      leftOut++;
      warn(
        `pominięto ${printable(name)}: to nie jest wynik „stonekeep pr --format json” w wersji, którą ten program zna, albo plik jest uszkodzony`,
      );
      continue;
    }
    const day = /^(\d{4}-\d{2}-\d{2})(?!\d)/.exec(name)?.[1];
    seen.push({
      outcome:
        review.decision === 'block'
          ? 'stopped'
          : !review.complete
            ? 'incomplete'
            : review.decision === 'review'
              ? 'asked'
              : 'clean',
      date: day,
      blocked: review.items.filter((i) => (i as Partial<ChangeItem>).decision === 'block').length,
    });
  }
  const dated = seen.flatMap((s) => (s.date === undefined ? [] : [s.date])).sort();
  return {
    files: seen.length,
    leftOut,
    undated: seen.length - dated.length,
    tally: tallyOf(seen),
    from: dated[0],
    to: dated.at(-1),
    stoppedThings: seen.reduce((n, s) => n + s.blocked, 0),
  };
}

const slugOf = (index: number): string => `p${index + 1}`;
/** Why a project with a history has no recipients to show: a zero would say that nothing leaves. */
export const NO_CODE_STANDING =
  'program nie przeczytał tu żadnego pliku kodu (nie ma kodu w języku, który czyta, ani sekcji flows)';
export const NO_CODE =
  'program nie przeczytał tu żadnego pliku kodu, więc nie wie, dokąd dane wychodzą';

/** Everything about one project. Never throws for a broken file: it names what is missing. */
/** What the reports, the assessment and the audit leave for a person, each with its day and role. */
function waitingOfSources(
  history: Missing | HistoryFacts,
  requests: Missing | RequestStats,
  assessment: Missing | DpiaStats,
  findings: Missing | AuditStats,
): WaitingGroup[] {
  const out: WaitingGroup[] = [];
  // first: while the history is cut, a zero of stopped changes below says nothing about the older ones
  if (!isMissing(history) && (history.shallowCut || history.cut === 'time'))
    out.push({
      kind: 'history-cut',
      level: 'now',
      title: 'Historia zmian jest ucięta: starsze zmiany nie zostały sprawdzone',
      items: [
        history.cut === 'time'
          ? {
              text: `zabrakło czasu, oceniono ${history.replayed} z ${history.changesInWindow} zmian; zatrzymanych wcześniej nie ma w liczbach`,
              since: history.from,
            }
          : {
              text: 'płytka kopia repozytorium (git clone --depth): zmian sprzed tego dnia nie ma na dysku, więc zatrzymanych wcześniej nie ma w liczbach',
              since: history.from,
            },
      ],
      next:
        history.cut === 'time'
          ? 'Uruchom statystyki z dłuższym czasem.'
          : 'Pobierz pełną historię i uruchom statystyki jeszcze raz.',
      command:
        history.cut === 'time'
          ? 'stonekeep statystyki --limit-czasu 1800'
          : 'git fetch --unshallow',
    });
  if (!isMissing(requests) && !isMissing(requests.cases)) {
    const late = requests.cases.due.filter((d) => d.daysLeft < 0);
    const soon = requests.cases.due.filter((d) => d.daysLeft >= 0 && d.daysLeft <= 7);
    if (late.length > 0)
      out.push({
        kind: 'request-overdue',
        level: 'now',
        title: 'Wnioski osób po terminie odpowiedzi',
        items: late.map((d) => ({ text: 'wniosek bez ostatecznej odpowiedzi', due: d.on })),
        next: 'Osoba prowadząca sprawę wysyła odpowiedź i zapisuje ją w pliku sprawy. Polecenie pokazuje, co w raporcie przebiegu jest jeszcze otwarte.',
        command: 'stonekeep request-status <raport.json>',
      });
    if (soon.length > 0)
      out.push({
        kind: 'request-soon',
        level: 'soon',
        title: 'Wnioski osób z terminem w ciągu 7 dni',
        items: soon.map((d) => ({ text: 'wniosek otwarty', due: d.on })),
        next: 'Termin jest w pliku sprawy.',
        command: 'stonekeep request-status <raport.json>',
      });
  }
  if (!isMissing(findings) && findings.late.length > 0)
    out.push({
      kind: 'finding-overdue',
      level: 'now',
      title: 'Działania po audycie po terminie',
      items: findings.late.map((f) => ({
        text: `działanie naprawcze, waga: ${SEVERITY_PL[f.severity] ?? 'nieznana'}`,
        due: f.due,
        owner: f.owner,
      })),
      next: 'Osoba odpowiedzialna wykonuje działanie, a ktoś inny przyjmuje je na podstawie dowodu; albo termin zostaje zmieniony z powodem.',
      command: 'stonekeep audyt sprawdz',
    });
  if (!isMissing(findings) && findings.answers !== undefined && findings.answers.stale > 0)
    out.push({
      kind: 'audit-stale',
      level: 'now',
      title: 'Odpowiedzi w audycie do ponownego przejrzenia po zmianie w projekcie',
      items: findings.answers.staleIds.map((id) => ({ text: id })),
      next: 'Polecenie pokazuje przy każdym punkcie, co się zmieniło; nowa ocena: stonekeep audyt ocen <punkt>, a gdy odpowiedź nadal jest prawdziwa: stonekeep audyt potwierdz <punkt> --role <rola>.',
      command: 'stonekeep audyt sprawdz',
    });
  if (!isMissing(assessment)) {
    const late = assessment.measures.filter((m) => m.overdue);
    if (late.length > 0)
      out.push({
        kind: 'measure-overdue',
        level: 'now',
        title: 'Środki z oceny skutków po terminie',
        items: late.map((m) => ({
          text: 'środek ograniczający ryzyko',
          due: m.due,
          owner: m.owner,
        })),
        next: 'Osoba odpowiedzialna wdraża środek albo zapisuje nowy termin. Do tego czasu ryzyko jest takie jak dziś, a nie takie jak po środkach.',
        command: 'stonekeep dpia sprawdz',
      });
    if (assessment.stale > 0)
      out.push({
        kind: 'dpia-stale',
        level: 'now',
        title: 'Odpowiedzi w ocenie skutków, które pliki projektu wyprzedziły',
        items: assessment.staleKeys.map((key) => ({ text: key })),
        next: 'Polecenie pokazuje, co się zmieniło przy każdej z nich; osoba, która ją pisała, potwierdza ją albo pisze od nowa.',
        command: 'stonekeep dpia sprawdz',
      });
  }
  return out;
}
const SEVERITY_PL: Readonly<Record<string, string>> = {
  duza: 'duża',
  srednia: 'średnia',
  mala: 'mała',
};

const shownRole = (text: string): string => roleShown(text) ?? 'nie wpisano';

export async function collectProject(
  root: string,
  index: number,
  o: CollectOptions,
): Promise<ProjectStats> {
  const notes: string[] = [];
  let name = `projekt ${index + 1}`;
  let today: Missing | DataState;
  let disk: DiskState | undefined;
  const unreadable: UnreadFile[] = [];
  /** A file that is there and is refused: the numbers from it are missing, and it is a thing to do. */
  const broken = (error: unknown, what: string): Missing =>
    error instanceof FileFault
      ? brokenFile(error.file, o.warn, error.inner, 'stonekeep check', root)
      : brokenFile(what, o.warn, error, 'stonekeep check', root);
  try {
    name = id(nameOfProject(loadConfig(root)).name);
  } catch {
    // the settings cannot be read: said below, where the files of the project are read
  }
  try {
    const read = readFolder(root);
    if (isMissing(read)) today = read;
    else {
      disk = read;
      today = dataState(read.checked, read.map, read.policy);
    }
  } catch (error) {
    today = broken(error, 'pliki schematu projektu');
  }
  if (isMissing(today) && today.unread !== undefined) unreadable.push(today.unread);

  let rules: ChangePolicy | undefined;
  let rulesBroken = false;
  const rulesFile = join(root, CHANGE_POLICY_FILENAME);
  if (existsSync(rulesFile))
    try {
      rules = parseChangePolicy(readOwnBytes(rulesFile).toString('utf8'), CHANGE_POLICY_FILENAME);
    } catch (error) {
      o.warn(
        `${CHANGE_POLICY_FILENAME}: ${error instanceof Error ? (error.message.split('\n')[0] ?? '') : ''}`,
      );
      rulesBroken = true;
      notes.push(
        `Plik ${CHANGE_POLICY_FILENAME} jest uszkodzony, więc pominięto wyjątki i ich terminy. Szczegóły wypisano w terminalu.`,
      );
      unreadable.push({
        file: CHANGE_POLICY_FILENAME,
        cause: `${causeOf(error, root)}; wyjątków i ich terminów nie ma więc na tej stronie`,
        command: 'stonekeep pr --base HEAD',
      });
    }

  // --- the history ---------------------------------------------------------------------------------
  const started = Date.now();
  const since = addDays(o.today, -Math.round(o.windowMonths * 30.44));
  const listed = listCommits(root, since, 2000);
  let history: Missing | HistoryFacts;
  const points: Point[] = [];
  const replayed: ChangeRecord[] = [];
  let newest: { review: ChangeReview; state: DiskState; codeFiles: number } | undefined;
  /** Who got anything in each judged version, oldest first once the walk is over. */
  const snaps: Snap[] = [];
  /** The day of the newest change that brought a way: a field, where it goes and how. */
  const broughtOn = new Map<string, string>();
  const wayKey = (i: ChangeItem): string =>
    `${id(i.fieldId)}\0${i.recipient === undefined ? '' : id(i.recipient)}\0${i.sink ?? ''}`;
  if (isMissing(listed)) history = listed;
  else {
    const { commits } = listed;
    const withParent = commits.filter((c) => c.parent !== undefined);
    const judged = new Set(withParent.slice(0, o.maxChanges).map((c) => c.id));
    // the last version of each month, so that the trend reaches further back than the judged changes
    const monthEnds = new Set<string>();
    const months = new Set<string>();
    for (const c of commits) {
      const month = c.date.slice(0, 7);
      if (!months.has(month)) monthEnds.add(c.id);
      months.add(month);
    }
    // a release is a point too: the newest ones, so that a project of many tags stays within its time
    const tagged = new Set(
      commits
        .filter((c) => c.tags.length > 0)
        .slice(0, 24)
        .map((c) => c.id),
    );
    const wanted = commits.filter(
      (c) => judged.has(c.id) || monthEnds.has(c.id) || tagged.has(c.id),
    );
    let failed = 0;
    let cut: HistoryFacts['cut'] =
      (o.maxChanges !== undefined && withParent.length > o.maxChanges) || listed.more
        ? 'count'
        : 'none';
    let said = Date.now();
    const sub = pathInRepository(root) ?? '';
    const tree = openPastTree(root, { plain: o.plainGit === true });
    if ('stderr' in tree)
      history = {
        missing: true,
        reason: 'not-evaluated',
        why: 'git nie odczytał historii tego repozytorium',
      };
    else {
      let done = 0;
      try {
        // the whole history in a few starts of git; where that fails, git is asked commit by commit
        tree.readAhead(wanted.flatMap((c) => (c.parent === undefined ? [c.id] : [c.id, c.parent])));
        for (const c of wanted) {
          if (o.progress !== undefined && Date.now() - said >= (o.progressEveryMs ?? 5000)) {
            said = Date.now();
            o.progress(`${name}: oceniono ${done} z ${judged.size} zmian z historii`);
          }
          const left = o.deadline - Date.now();
          if (left <= 0) {
            cut = 'time';
            break;
          }
          const shown = tree.show(c.id, left);
          if (shown !== undefined) {
            if (Date.now() >= o.deadline) {
              cut = 'time';
              break;
            }
            failed++;
            continue;
          }
          const folder = sub === '' ? tree.top : join(tree.top, ...sub.split('/'));
          try {
            let state: DiskState | Missing;
            if (judged.has(c.id) && c.parent !== undefined) {
              const compared = await compareRevisions(folder, { base: c.parent, today: c.date });
              state = {
                checked: compared.checked,
                map: compared.review.head.map,
                policy: compared.review.head.policy,
              };
              replayed.push(recordOf(c, compared.changes));
              snaps.push(snapOf(c.date, compared.changes, state));
              // every way a change brought, also one that nothing stopped then: a ban may be younger
              for (const i of compared.changes.items)
                if (LEAVES.test(i.kind)) {
                  const key = wayKey(i);
                  if ((broughtOn.get(key) ?? '') < c.date) broughtOn.set(key, c.date);
                }
              if (c === commits[0])
                newest = { review: compared.changes, state, codeFiles: compared.codeFiles };
              done++;
            } else state = readFolder(folder);
            if (!isMissing(state))
              points.push({
                date: c.date,
                commit: c.id.slice(0, 10),
                tags: c.tags,
                state: dataState(state.checked, state.map, state.policy),
              });
          } catch {
            // that version cannot be read by this program: named as a count, never guessed
            failed++;
          }
        }
      } finally {
        tree.close();
      }
      points.reverse();
      replayed.reverse();
      snaps.reverse();
      history = {
        commits: commits.length,
        from: commits.at(-1)?.date ?? o.today,
        to: commits[0]?.date ?? o.today,
        replayed: done,
        changesInWindow: withParent.length,
        failed,
        shallow: listed.shallow,
        shallowCut: listed.shallowCut,
        cut,
        ...(o.timed && { ms: Date.now() - started }),
        dirty: listed.dirty,
      };
      if (cut !== 'none' && replayed.length > 0) history.from = replayed[0]?.date ?? history.from;
    }
  }
  // --- the code of today by the rules of today -------------------------------------------------------
  // What a change brought is in the history. What the first version already held, or what is older than
  // the counted months, is in no change: only the files of today compared with the newest version show it.
  let current: { review: ChangeReview; codeFiles: number } | undefined = newest;
  let standing: Missing | Standing;
  if (isMissing(listed))
    standing = {
      missing: true,
      reason: listed.reason,
      why: listed.why,
      command: listed.command,
    };
  else {
    let uncommitted = new Set<ChangeItem>();
    let refused = '';
    try {
      const compared = await compareRevisions(root, { base: 'HEAD', today: o.today });
      current = { review: compared.changes, codeFiles: compared.codeFiles };
      uncommitted = new Set(compared.changes.items);
    } catch (error) {
      refused = causeOf(error, root);
      o.warn(`dzisiejszego kodu nie udało się ocenić: ${refused}`);
      // the newest version of the history was judged by rules that could be read then; today's cannot
      current = undefined;
    }
    if (current === undefined)
      standing = {
        missing: true,
        reason: 'not-evaluated',
        why: `dzisiejszego kodu nie udało się ocenić według zasad (${refused})`,
        command: 'stonekeep pr --base HEAD',
      };
    else {
      const h = isMissing(history) ? undefined : history;
      const whole =
        h !== undefined && h.cut === 'none' && !h.shallowCut && h.failed === 0 && !listed.more;
      const first = listed.commits.find((c) => c.parent === undefined);
      const seen = new Set<string>();
      const items: StandingItem[] = [];
      const add = (
        i: ChangeItem,
        why: StandingItem['why'],
        exception?: StandingItem['exception'],
      ): void => {
        const recipient = i.recipient === undefined ? '' : id(i.recipient);
        const key = wayKey(i);
        if (seen.has(key)) return;
        seen.add(key);
        const brought = broughtOn.get(wayKey(i));
        const age: StandingItem['age'] = uncommitted.has(i)
          ? 'uncommitted'
          : brought !== undefined
            ? 'change'
            : !whole
              ? 'cut'
              : first !== undefined
                ? 'start'
                : 'older';
        const since = age === 'change' ? brought : age === 'start' ? first?.date : undefined;
        items.push({
          subject: shortSubject(i),
          fieldId: id(i.fieldId),
          ...(i.recipient !== undefined && { recipient }),
          target: TARGET_OF(i),
          ...(i.category !== undefined && !i.unassessed && { category: i.category }),
          rule:
            why === 'grave'
              ? 'wbudowana reguła programu: dane tej wagi nie wychodzą do zewnętrznego odbiorcy bez zapisanej decyzji'
              : ruleWords(i),
          why,
          age,
          ...(since !== undefined && { since }),
          ...(exception !== undefined && { exception }),
        });
      };
      const { review } = current;
      for (const i of review.history.problems) add(i, 'ban');
      for (const i of review.history.undecidedGrave ?? []) add(i, 'grave');
      // a way that the newest change itself brings and that stops: an ended exception has its own line
      for (const i of review.items) {
        if (i.decision !== 'block') continue;
        const why = [i.accepted, i.proposed].some((v) => v.grave === true) ? 'grave' : 'ban';
        if (LEAVES.test(i.kind)) add(i, why);
        // An exception that is over is no decision: the way stands against the rule again. One thing,
        // with both facts, and not a second thing to do beside it.
        else if (i.kind === 'exception-ended') {
          const over = [i.accepted, i.proposed].find(
            (v) => v.exception?.state === 'ended',
          )?.exception;
          add(
            i,
            why,
            over === undefined
              ? { fieldGone: true }
              : {
                  field: id(over.field),
                  endedOn: over.expiresOn,
                  ...(roleShown(over.owner) !== undefined && { owner: roleShown(over.owner) }),
                },
          );
        }
      }
      // rules that cannot be read are no rules: then no ban was applied, and the list says so
      // No file of code was read: nobody looked at where data goes in the code, so there is no number of
      // things that stand there, not a zero. The list of things to do and the page say why.
      standing =
        current.codeFiles === 0
          ? { missing: true, reason: 'not-evaluated', why: NO_CODE_STANDING }
          : { items, complete: review.complete && !rulesBroken, codeFiles: current.codeFiles };
    }
  }
  settleFates(
    replayed,
    snaps,
    current === undefined
      ? undefined
      : [
          ...current.review.history.problems,
          ...(current.review.history.undecidedGrave ?? []),
          ...current.review.items.filter((i) => i.decision === 'block'),
        ],
    disk?.policy,
    rules,
    o.today,
  );

  let written: Missing | (string | null)[];
  try {
    written =
      disk?.policy === undefined
        ? {
            missing: true,
            reason: 'not-given',
            file: POLICY_FILENAME,
            why: `projekt nie ma pliku ${POLICY_FILENAME}`,
            command: 'stonekeep policy --init',
          }
        : isMissing(history)
          ? history
          : [...decisionDates(root).values()];
  } catch {
    written = {
      missing: true,
      reason: 'not-evaluated',
      why: 'git nie odczytał historii pliku z decyzjami',
    };
  }

  /**
   * Since when a recipient of today gets data without a break. One that the oldest judged version already
   * had is older than the window says; one that lost everything and got it again is new once more.
   */
  const runOf = (
    key: string,
  ): Pick<
    Exclude<ProjectStats['recipients'], Missing>[number],
    'since' | 'earlierUntil' | 'newIn'
  > => {
    const has = snaps.map((s) => (s.receives.get(key)?.size ?? 0) > 0);
    const lastWithout = has.lastIndexOf(false);
    const before = lastWithout <= 0 ? -1 : has.lastIndexOf(true, lastWithout - 1);
    return {
      ...(lastWithout !== -1 && { since: snaps[lastWithout + 1]?.date }),
      ...(before !== -1 && { earlierUntil: snaps[before + 1]?.date }),
      newIn: (['30', '90'] as const).filter((days) => {
        const start = addDays(o.today, -Number(days));
        // the last version before the period; where the judged history begins later, its first one
        const at = Math.max(
          0,
          snaps.findLastIndex((s) => s.date <= start),
        );
        return has[at] === false;
      }),
    };
  };
  // a base that `stonekeep pr` finds in this repository: the main branch of the remote, or the version before
  let base: string | undefined;
  if (!isMissing(listed)) {
    const head = git(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    const named = gitFailed(head) ? '' : text(head).trim();
    const exists = (ref: string): boolean =>
      !gitFailed(git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]));
    base = [named, 'origin/main', 'origin/master', 'HEAD~1'].find(
      (ref) => /^[\w./~-]+$/.test(ref) && exists(ref),
    );
  }
  // who gets what: the code of today, or the newest version where today's could not be judged
  const seen = current ?? newest;
  const standingWhy = isMissing(standing) ? standing.why : undefined;
  const requests = requestsOf(
    root,
    join(root, o.requestsFolder),
    o.requestsFolder,
    o.today,
    o.warn,
  );
  let assessment: Missing | DpiaStats;
  try {
    assessment = dpiaOf(root, loadConfig(root).datamapPath, o.today, shownRole, o.warn);
  } catch (error) {
    assessment = {
      missing: true,
      reason: 'unreadable',
      file: 'stonekeep.config.json',
      why: `ustawień projektu nie da się odczytać (${causeOf(error, root)})`,
      command: 'stonekeep check',
    };
  }
  const findings = auditOf(root, o.today, shownRole, o.warn);
  const record = declaredOf(root, disk?.map, o.warn);
  const survey = surveyOf(root, `${o.today}T12:00:00.000Z`, o.warn);
  for (const source of [assessment, findings, record, survey])
    if (isMissing(source) && source.unread !== undefined) unreadable.push(source.unread);
  if (!isMissing(requests)) unreadable.push(...requests.unreadFiles);
  // every such file makes the list longer: with its name, the cause and the command
  const unreadGroup: WaitingGroup[] =
    unreadable.length === 0
      ? []
      : [
          {
            kind: 'file-unread',
            level: 'now',
            title: 'Pliki, których program nie odczytał: liczb z nich nie ma na tej stronie',
            items: unreadable.map((u) => ({
              text: `${u.file}: ${u.cause}`,
              command: u.command,
            })),
            next: 'Popraw plik; polecenie przy każdym z nich mówi, w którym miejscu jest błąd. Dopóki pliku nie da się odczytać, liczby, które z niego pochodzą, to „brak danych”, a nie zero.',
          },
        ];
  const inRecord = (name: string): boolean | undefined =>
    isMissing(record) ? undefined : record.names.has(sameName(name));
  const fromSources = [
    ...againstRules(standing, replayed),
    ...unreadGroup,
    ...waitingOfSources(history, requests, assessment, findings),
  ];
  const fromFiles: Missing | WaitingGroup[] =
    disk === undefined
      ? (today as Missing)
      : waitingOf(
          disk,
          rules,
          replayed,
          o.today,
          isMissing(record) ? new Set() : record.withPurpose,
          base,
          isMissing(record) ? new Map() : record.special,
          standing,
        );
  const order = (groups: WaitingGroup[]): WaitingGroup[] =>
    [...groups.filter((g) => g.level === 'now'), ...groups.filter((g) => g.level === 'soon')].map(
      (g) => ({ ...g, matters: mattersOf(g) }),
    );
  return {
    id: slugOf(index),
    name,
    today,
    history,
    points,
    replayed,
    collected: collectedOf(
      join(root, o.reviewsFolder),
      base === undefined
        ? undefined
        : `stonekeep pr --base ${base} --zapisz json=${o.reviewsFolder}/<data>-<wersja>.json`,
      o.warn,
    ),
    waiting: isMissing(fromFiles)
      ? fromSources.length > 0
        ? order(fromSources)
        : fromFiles
      : order([...fromSources, ...fromFiles]),
    standing,
    ...(seen !== undefined && { codeFiles: seen.codeFiles }),
    unreadable,
    recipients:
      seen === undefined
        ? {
            missing: true,
            reason: isMissing(history) ? history.reason : 'not-evaluated',
            why: isMissing(history)
              ? history.why
              : (standingWhy ?? 'dzisiejszego kodu nie udało się ocenić'),
            command: isMissing(history)
              ? history.command
              : base === undefined
                ? undefined
                : `stonekeep pr --base ${base}`,
          }
        : seen.codeFiles === 0 && seen.review.receives.length === 0
          ? {
              missing: true,
              reason: 'not-evaluated',
              why: NO_CODE,
            }
          : seen.review.receives.map((r) => ({
              name: r.recipient === null ? 'dziennik aplikacji' : id(r.recipient),
              fields: r.fields.length,
              ...runOf(r.recipient === null ? '' : id(r.recipient)),
              ...(r.recipient !== null &&
                inRecord(r.recipient) !== undefined && { inRecord: inRecord(r.recipient) }),
            })),
    periods: periodsOf(o.today, history, replayed, points, written),
    requests,
    declared: isMissing(record)
      ? record
      : {
          named: record.named,
          activities: record.activities,
          toFill: record.toFill,
          transfers: record.transfers,
        },
    dpia: assessment,
    audit: findings,
    survey,
    notes,
  };
}

export async function collect(
  roots: readonly string[],
  o: Omit<CollectOptions, 'deadline'> & { seconds: number },
): Promise<Statistics> {
  const end = Date.now() + o.seconds * 1000;
  const projects: ProjectStats[] = [];
  for (const [i, root] of roots.entries()) {
    // each project gets its share of the time that is left, so the first cannot use it all
    // whole milliseconds: git takes no half of one as its limit
    const deadline = Math.floor(Date.now() + Math.max(0, end - Date.now()) / (roots.length - i));
    projects.push(await collectProject(root, i, { ...o, deadline }));
  }
  return {
    version: 1,
    kind: 'stonekeep-statistics',
    program: VERSION,
    asOf: o.today,
    windowMonths: o.windowMonths,
    limits: { changes: o.maxChanges ?? null, seconds: o.seconds },
    projects,
  };
}
