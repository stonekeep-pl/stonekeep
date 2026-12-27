/**
 * Shared types of the data-map review: what changed between two local versions of a project's map
 * and policy, and which question the owner has to answer. Identifiers only, never data values.
 *
 * Stonekeep asks. It never decides that a purpose or a legal basis is right.
 */
import type { DataMap, DataMapField, Location } from './types.js';

/** Decision record for one personal-data field. Every part is optional: old projects have none. */
export interface FieldPolicy {
  /** Why the field is kept, in the owner's words. */
  purpose?: string | undefined;
  /** Role or team that answers for the field, e.g. `zespół zamówień`. Not a person's name. */
  owner?: string | undefined;
  /** Category the owner agreed to. Differs from the detected one only on purpose. */
  category?: string | undefined;
  /** ISO date (YYYY-MM-DD) after which the decision must be looked at again. */
  reviewBy?: string | undefined;
  /** Systems or companies that receive the field, e.g. `kurier`, `stripe`. */
  recipients?: readonly string[] | undefined;
  /** Activity id in `stonekeep.ropa.yaml`. */
  activity?: string | undefined;
  /** How long the field is kept, in the owner's words. */
  retention?: string | undefined;
  /** Does the information given to people have to be reviewed because of this field? */
  noticeReview?: NoticeReview | undefined;
}

/** An honest answer that decides nothing: the question stays open. */
export const UNDETERMINED = 'nie ustalono';
export const NOTICE_REVIEW = ['tak', 'nie', UNDETERMINED] as const;
export type NoticeReview = (typeof NOTICE_REVIEW)[number];

/** `nie ustalono` written in any case, also with a full stop. An empty answer is another thing. */
export function isUndetermined(answer: string | undefined): boolean {
  const flat = (answer ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  return flat === UNDETERMINED || flat === `${UNDETERMINED}.`;
}

/** What people write into a field only to get past the question, letters and digits alone. */
const EMPTY_WORDS =
  /^(?:(.)\1*|to ?do(?: .*)?|fixme(?: .*)?|tb[ad]|n ?[ad]|none|null|unknown|test|brak(?: danych)?|nie (?:wiem|wiadomo|dot(?:yczy)?)|nie ?ustal\S*(?: .*)?|do (?:ustalenia|uzupełnienia|uzupelnienia|wpisania|zrobienia)(?: .*)?)$/;

/** No purpose and no owner: empty, `nie ustalono`, a sign, characters that nobody sees, or `TODO`. */
export function saysNothing(answer: string | undefined): boolean {
  const words = (answer ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return words === '' || EMPTY_WORDS.test(words);
}

export const REVIEW_RULES = [
  /** A personal-data field that the base version did not have. */
  'field-added',
  /** A new field without a purpose or an owner in the policy. */
  'decision-missing',
  /** Same name, other meaning: category, detection rule or kind of source changed. */
  'meaning-changed',
  /** Purpose, owner, activity, agreed category or review date was rewritten. */
  'decision-changed',
  /**
   * The rules of the check changed. `fieldId` is `blocking:<rule>`, `exception:<field>:<rule>`,
   * `config:<setting>` (what the scanner looks at), `unreadable:<file>` (the base version of the
   * file is damaged, so nobody can say what changed in it) or `unmatched:<map>` (the base has maps
   * or policies, and it is not clear which belong to this project). It cannot be excepted.
   */
  'policy-changed',
  'recipient-added',
  'recipient-removed',
  /** One field disappeared and a similar one appeared. Never treated as a rename silently. */
  'possible-rename',
  'field-removed',
  /** `reviewBy` is in the past. */
  'review-overdue',
  /** An exception is past `expiresOn`, so the rule applies again. */
  'exception-expired',
  /** The policy names a field or a ROPA activity that does not exist. */
  'policy-dangling',
] as const;
export type ReviewRule = (typeof REVIEW_RULES)[number];

export interface PolicyException {
  field: string;
  /** An exception cannot hide the end of another one or a change of the rules themselves. */
  rule: Exclude<ReviewRule, 'exception-expired' | 'policy-changed'>;
  reason: string;
  /** Role that accepted it. Not a person's name. */
  approvedBy: string;
  /** ISO date. An exception without an end is not possible. */
  expiresOn: string;
}

/** `stonekeep.policy.yaml`, committed next to the data map and reviewed in the same pull request. */
export interface DataPolicy {
  version: 1;
  /** Rules that fail the check. Empty by default: everything starts as a question. */
  blocking: readonly ReviewRule[];
  fields: Readonly<Record<string, FieldPolicy>>;
  exceptions: readonly PolicyException[];
}

/** A personal-data field that the base settings find in the current code and the new ones do not. */
export interface HiddenField {
  field: DataMapField;
  /** `settings`: stonekeep.config.json or the rules file. `marker`: a new `stonekeep-ignore`. */
  by: 'settings' | 'marker';
}

/** One scan setting. Only equality of `digest` is used; it never leaves the process. */
export interface ScanSetting {
  digest: string;
  /** Value that is safe to show: a category, `ignore` or a number. */
  shown?: string | undefined;
}

/** One version of the committed files. Missing files are normal in older projects. */
export interface ReviewSnapshot {
  map: DataMap;
  policy?: DataPolicy | undefined;
  /**
   * Recipients per field id that follow from the SaaS connectors in the connector config. One that
   * names no field is listed under `connector:<recipient>`.
   */
  connectorRecipients?: Readonly<Record<string, readonly string[]>> | undefined;
  /** Activity ids of `stonekeep.ropa.yaml`, when the file exists. */
  activities?: readonly string[] | undefined;
  /** Scan settings by name, e.g. `exclude` or `overrides.users.email`. Compared when both have it. */
  settings?: Readonly<Record<string, ScanSetting>> | undefined;
  /** Base only, once its names are those of today: which earlier name became which field. */
  renames?: ReadonlyMap<string, DataMapField> | undefined;
  /**
   * Head only: fields of a grave category by the settings of the base, which the settings of this version
   * leave out or give another category. The change does not decide by itself what is grave in it.
   */
  graveBefore?: readonly DataMapField[] | undefined;
  /** Head only: what the change of settings or a marker keeps out of the map. */
  hidden?: readonly HiddenField[] | undefined;
  /**
   * Base only: path of the map that has no counterpart although the base has other maps or
   * policies.
   */
  unmatched?: string | undefined;
  /**
   * Base only: rules that block in other policies of the base. They apply when it is not certain
   * which of those policies this project had.
   */
  adoptedBlocking?: readonly ReviewRule[] | undefined;
  /** Files of this version that exist and could not be read. */
  unreadable?: readonly string[] | undefined;
  /** Where the files are, for findings that are not about one field. Relative to the project. */
  files?: { policy: string; config: string; connector: string } | undefined;
  notes?: readonly ReviewNote[] | undefined;
}

export const REVIEW_NOTES = [
  /** The code has personal-data fields that the committed map does not list. */
  'map-outdated',
  /** The map lists fields that are not in the code any more. */
  'map-stale',
  /** The map gives a field another category than the scanner. */
  'map-category-differs',
  /** Some schema files could not be read. */
  'scan-incomplete',
  /** The map was written by a scan that did not read every schema file, so it may lack fields. */
  'map-incomplete',
  /** A file of the base version is damaged. */
  'base-unreadable',
  /** The base map was found at another path and used. */
  'base-map-moved',
  /** The map lies outside of the repository, so it has no earlier version: the schemas were compared. */
  'base-map-outside',
  /** Rules of other policies in the base apply too, because the project was moved. */
  'base-rules-adopted',
  /** The base has maps or policies elsewhere and none can be matched, so none was compared. */
  'base-map-elsewhere',
  /** Old names of the base map that fit several fields today, so all of those count as new. */
  'base-name-unclear',
  /** A policy file next to the map is not read: its place is the project directory. */
  'policy-misplaced',
  /** The base branch blocks more rules now than where this branch started. */
  'rules-newer',
  /** The version to compare with is the checked version itself, so no change can be seen. */
  'base-is-head',
] as const;

/** Something the reader must know before trusting the list of findings. */
export interface ReviewNote {
  code: (typeof REVIEW_NOTES)[number];
  /** Field ids, rules or paths. */
  items: readonly string[];
}

export interface ReviewFinding {
  rule: ReviewRule;
  fieldId: string;
  /** Fails the check. Only when the accepted policy lists the rule and no exception applies. */
  blocking: boolean;
  /** Where to look. For a removed field: where it was in the base version. */
  location?: Location | undefined;
  /** Category, recipient, date or field id before and after. Never free text from the policy. */
  before?: string | undefined;
  after?: string | undefined;
  /** The field is still in the code; a setting or a marker keeps it out of the map. */
  hiddenBy?: HiddenField['by'] | undefined;
  /** Only from `oneQuestionPerField`: the field without a decision is also new. */
  isNew?: true | undefined;
}

export interface ReviewResult {
  version: 1;
  findings: ReviewFinding[];
  /** False when a finding is blocking. */
  ok: boolean;
  /** Present when there is something to warn about. */
  notes?: readonly ReviewNote[] | undefined;
}

export interface ReviewOptions {
  /** ISO date for overdue and expired checks. */
  today: string;
}

/** Findings that no summary may leave out, most important first. The rest is 4 and more. */
export function reviewPriority(f: ReviewFinding): number {
  if (f.blocking) return 0;
  if (f.rule === 'policy-changed' || f.hiddenBy !== undefined) return 1;
  if (f.rule === 'recipient-added') return 2;
  if (f.rule === 'meaning-changed') return 3;
  return f.rule === 'decision-missing' ? 4 : 5;
}

/**
 * A new field without a decision gives two findings, because a project can block on either rule, and so
 * does a field that is gone while its decision stays in the policy. For a person it is one question.
 * Programs (JSON, SARIF) still get both.
 */
export function oneQuestionPerField(findings: readonly ReviewFinding[]): ReviewFinding[] {
  const of = (rule: ReviewRule) =>
    new Map(findings.filter((f) => f.rule === rule).map((f) => [f.fieldId, f]));
  const added = of('field-added');
  const undecided = of('decision-missing');
  const removed = of('field-removed');
  const dangling = of('policy-dangling');
  return findings
    .filter(
      (f) =>
        !(f.rule === 'field-added' && undecided.has(f.fieldId)) &&
        !(f.rule === 'policy-dangling' && removed.has(f.fieldId)),
    )
    .map((f) => {
      const isNew = f.rule === 'decision-missing' && added.has(f.fieldId);
      const twin =
        f.rule === 'decision-missing'
          ? added.get(f.fieldId)
          : f.rule === 'field-removed'
            ? dangling.get(f.fieldId)
            : undefined;
      if (!twin) return f;
      return {
        ...f,
        blocking: f.blocking || twin.blocking,
        ...(isNew && { isNew: true as const }),
      };
    });
}

/** The order for people. `reviewChanges` keeps the questions about one field together instead. */
export function byReviewPriority(findings: readonly ReviewFinding[]): ReviewFinding[] {
  // sort() is stable, so the order inside one priority stays as it was
  return [...findings].sort((a, b) => reviewPriority(a) - reviewPriority(b));
}

/**
 * Identifiers come from source files. A line break in a quoted column name could start a new line
 * of a CI log, which the runner reads as a command, and an escape sequence or a direction override
 * could rewrite what the reader sees. Ordinary text is returned unchanged.
 */
export function printable(text: string): string {
  return text.replace(UNSEEN, (c) =>
    c === '\n'
      ? '\\n'
      : c === '\r'
        ? '\\r'
        : `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  );
}
const UNSEEN = /[\p{Cc}\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

/**
 * The same for a whole text, whose own line breaks and tabs stay. All that a command prints goes through
 * this, so no place can forget it; a single name on a line still needs `printable`, for its line breaks.
 * JSON means the same afterwards: inside of a string this is how JSON writes these characters.
 */
export const printableText = (text: string): string =>
  text
    .split(/(\r?\n|\t)/)
    .map((part, i) => (i % 2 === 0 ? printable(part) : part))
    .join('');
