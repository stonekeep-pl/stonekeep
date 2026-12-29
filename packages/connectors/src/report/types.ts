/**
 * "Raport zmian i realizacji wniosku": one page for the owner of the business and a separate
 * technical appendix for the engineer. Both are rendered from these models and nothing else.
 *
 * The client model has no field for a table name, an internal id, a commit, a value or a personal
 * identifier. What cannot be expressed here cannot leak into the page.
 */
export const REPORT_VERSION = 1;

/** Shown as words, never by colour alone. */
export type ItemStatus =
  /** Done and acknowledged, or checked and not there. */
  | 'done'
  /** Kept, with an approved basis. */
  | 'kept'
  /** Not done, and the case ended without it, e.g. the provider refused. Never a success. */
  | 'not_done'
  /** Somebody still has to do, decide or find out something. */
  | 'to_complete';

export interface ClientItem {
  /** Plain Polish name of a kind of data, e.g. `Zapisane karty`. From labels, never a table name. */
  label: string;
  /** Where, in words the client knows: `sklep`, `PayU`. */
  system: string;
  status: ItemStatus;
  /** With `done`: the system was checked and held nothing of this person, so nothing had to be done. */
  nothing?: true | undefined;
  /** With `to_complete`: nobody knows what happened here, e.g. the run left this step out. */
  unknown?: true | undefined;
  /** One sentence: what happened or what is missing. */
  text: string;
  /** Who confirmed or approved it (role) and where the proof is. Required for a manual step. */
  confirmation?: { by: string; on: string; evidence: string } | undefined;
}

export interface ClientReport {
  version: typeof REPORT_VERSION;
  kind: 'client';
  /** True when the report was made from a dry run or a demonstration. Printed on every page. */
  simulation: boolean;
  title: string;
  /** Name of the business as the user typed it. */
  client: string;
  /** Who made the report: firm, role, contact, as typed. Missing: the page says that nobody is named. */
  issuer?: string | undefined;
  project: string;
  caseNumber: string;
  createdOn: string;
  /**
   * Overall state in words. `closed`: every right was carried out. `closed_unfulfilled`: the case
   * ended lawfully, but something was refused, withdrawn or not carried out; it must never be shown
   * as done. Both mean `openCount === 0`; any other report names at least one task and who does it.
   */
  state: 'closed' | 'closed_unfulfilled' | 'to_complete' | 'simulation';
  /** How each requested right ended, from the case. Empty without a case. */
  results: {
    /** e.g. `Prawo do usunięcia danych`. */
    right: string;
    /** e.g. `wykonano częściowo`. */
    result: string;
    /** True only when the right was carried out in full. */
    fulfilled: boolean;
    /** Why it was not carried out, e.g. `dostawca odmówił wykonania`. */
    reason: string | null;
  }[];
  /**
   * An interim answer to the person. Shown beside the deadline: it never counts as the answer, and
   * the text says that a lawyer decides what it is worth.
   */
  interim: { text: string; promised: string; promisePassed: boolean } | null;
  /** Always `openTasks.length`. For the banner: the number of things somebody still has to do. */
  openCount: number;
  /**
   * Whether the data map was compared with an earlier version. When false, `changes` is empty
   * because nobody looked: the page must not say that nothing changed.
   */
  changesCompared: boolean;
  /**
   * What changed in the data the project keeps since the last report (from the map review).
   * `question`: still to be decided, and covered by one of the `openTasks`. Null when answered.
   */
  changes: { text: string; question: string | null }[];
  /**
   * False when the case asks for rights other than erasure, e.g. only for access. Without `items`
   * the page then says so instead of listing systems. True without a case: nobody can tell.
   */
  erasureRequested: boolean;
  items: ClientItem[];
  decisions: { what: string; by: string; on: string }[];
  /** What was looked at, and what was not. */
  scope: { checked: string[]; notChecked: string[] };
  openTasks: { text: string; owner: string; due: string | null }[];
  roles: { role: string; task: string }[];
  /** Next date that matters, with its meaning. */
  nextDate: { on: string; meaning: string } | null;
}

/** One field of personal data in a `ChangeReport`. */
export interface ChangedField {
  /** `table.column`, as in the code: the question is about this field. */
  name: string;
  /** Kind of data in words, e.g. `Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty)`. */
  what: string;
  /** Plain name of the table, when the project gave one. */
  table: string | null;
  /** Path inside the project and line. For a field that is gone: where it was. */
  file: string;
  line: number;
  /** Null: nobody wrote down a purpose and who answers for it. */
  decision: {
    purpose: string;
    /** Role or team, never a person. */
    owner: string;
    /** Null: not said. Empty: said that nobody receives it. */
    recipients: string[] | null;
    /** Day the decision was committed. Null: not committed yet, or the history does not say. */
    on: string | null;
    reviewBy: string | null;
  } | null;
}

/** What a change of the schema brings. Not about a person's request: there is no case to close. */
export interface ChangeReport {
  version: typeof REPORT_VERSION;
  kind: 'change';
  simulation: boolean;
  title: string;
  client: string;
  /** As in `ClientReport`. */
  issuer?: string | undefined;
  project: string;
  /** Number of the change where the team keeps it, e.g. `PR-12`. */
  reference: string | null;
  createdOn: string;
  comparedWith: { label: string; on: string | null };
  /** The earlier version had no data map: everything is listed, and nothing is known to be new. */
  firstList: boolean;
  /** `incomplete`: something could not be compared (`gaps`). It wins over every other state. */
  state: 'incomplete' | 'to_decide' | 'decided' | 'no_change';
  /** Added fields without a decision, and other changes with a question. */
  openCount: number;
  added: ChangedField[];
  removed: ChangedField[];
  other: { text: string; question: string | null }[];
  gaps: string[];
  /**
   * Fields whose name does not tell what is inside, in the whole project and not only in this change:
   * only the list of findings exists for the earlier version. Never part of `openCount` or `state`.
   * `fields` may be cut, `total` is not.
   */
  toCheck: {
    total: number;
    fields: { name: string; table: string | null; file: string; line: number; why: string }[];
  };
  /** Places that the scanner saw and cannot read. The same rules as above. */
  notRead: { total: number; places: { file: string; line: number | null; what: string }[] };
  scope: { checked: string[]; notChecked: string[] };
  /** Which files were meant. Sums and a commit, never contents. */
  proof: {
    tool: { name: string; version: string };
    commit: string | null;
    dataMap: string | null;
    policy: string | null;
  };
}

/** For engineers of the same project. Identifiers are fine here; values and secrets are not. */
export interface TechnicalAppendix {
  version: typeof REPORT_VERSION;
  kind: 'technical';
  simulation: boolean;
  project: string;
  caseNumber: string;
  /** `id` of the deletion report. */
  runId: string | null;
  /** SHA-256 of the file with the deletion report, so that a later change of it is noticed. */
  deletionSha256?: string;
  tool: { name: string; version: string };
  commit: string | null;
  dataMap: { version: number; sha256: string } | null;
  policy: { version: number; sha256: string } | null;
  /** `server`: the kind of database, when it is not PostgreSQL. */
  connectors: {
    name: string;
    type: string;
    server?: 'mysql' | 'mariadb' | 'sqlite';
    checkedAgainst: string;
    /** Number and code of the error this system ended with, e.g. `HTTP 500, prób: 3`. */
    error?: string;
  }[];
  resources: {
    connector: string;
    resource: string;
    state: string;
    reason: string;
    count: number | null;
  }[];
  /** The source behind the remark about the interim answer in the client report. */
  interim: { sentOn: string; promised: string; sourceUrl: string } | null;
  /** When false, `reviewFindings` is empty because the data map was not compared. */
  changesCompared: boolean;
  reviewFindings: { rule: string; fieldId: string; blocking: boolean }[];
  howToVerify: string[];
}

export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}

/** Ties the files of one report together. Says nothing about who made them. */
export interface ReportManifest {
  version: typeof REPORT_VERSION;
  kind: 'stonekeep-report';
  project: string;
  /** Null for a change report without a number. */
  caseNumber: string | null;
  runId: string | null;
  simulation: boolean;
  files: ManifestFile[];
}

export type VerifyProblem =
  | { code: 'missing_file' | 'changed_file' | 'extra_file' | 'unsafe_path'; path: string }
  | { code: 'unsupported_version' | 'invalid_manifest' | 'mixed_projects' | 'mixed_reports' };

export interface VerifyResult {
  ok: boolean;
  problems: VerifyProblem[];
  /** Always printed with the result: what a matching hash does not prove. */
  limitsPl: readonly string[];
}
