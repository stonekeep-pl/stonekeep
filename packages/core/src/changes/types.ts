/**
 * What a pull request changes about personal data, and what the client's rules say about it.
 *
 * One shape for both origins: a field or a declared recipient read from the schema files, and a path
 * that the code analysis found. Identifiers, locations and fixed codes only. Nothing here says that
 * data was sent: a path in the code is possible, not observed.
 */
import type { Location } from '../types.js';
import type { UnreadFile } from './unread.js';

/** Where a value goes. `external`: another company. `unknown`: the code does not say. */
export const SINKS = [
  'log',
  'own',
  'external',
  'analytics',
  'storage',
  'export',
  'unknown',
] as const;
export type Sink = (typeof SINKS)[number];

/** From the weakest to the strongest. `unclear`: something may hide the value, nobody can tell. */
export const PROTECTIONS = ['none', 'unclear', 'masked', 'hashed', 'removed'] as const;
export type Protection = (typeof PROTECTIONS)[number];

/** Whose decisions apply. Two clients never share an observation, also when the tables are alike. */
export interface Scope {
  organization?: string | undefined;
  project: string;
}

/** One place where a field is handed over. */
export interface Place extends Location {
  protection: Protection;
  /** Every step was followed. False: a function or a key on the way could not be read. */
  certain: boolean;
  /** In a function that nothing in the project calls. Then `certain` is false. */
  uncalled?: true | undefined;
  /** Written down by a person and not found in the code. */
  isDeclared?: true | undefined;
  /** The step of a scenario of automation (n8n, Make) that hands the field over, by its name. */
  step?: string | undefined;
}

/** One field that goes to one recipient, wherever that happens. */
export interface Transfer {
  /** Organisation, project, field, sink and recipient. Without the place: moving code keeps it. */
  id: string;
  origin: 'schema' | 'code';
  scope: Scope;
  /** `users.phone`, or `users.*` for a whole object. */
  fieldId: string;
  /** Ids of all fields it can be, this one too: several tables fit and the code does not say which. */
  maybe?: readonly string[] | undefined;
  /** Type or model in the code. */
  model?: string | undefined;
  /** The value has no type in the code; only its name says which field it is. */
  likely?: true | undefined;
  /** `likely`, and the name says the same grave category without any table: which table it is changes nothing. */
  graveByName?: true | undefined;
  /** A column of the schema that nobody has assessed. */
  unassessed?: true | undefined;
  /** The object has no type in the code: its name says what it is. */
  untyped?: true | undefined;
  category?: string | undefined;
  sink: Sink;
  /** Name from the configuration or the policy. Missing: a log, or nobody knows. */
  recipient?: string | undefined;
  /** Constants that hold the address of `recipient`, which is a host then. Rules may name them. */
  aliases?: readonly string[] | undefined;
  /** The recipient is a host, written in the code. */
  isHost?: true | undefined;
  /** The recipient is only a name from the code: whose address it holds, nobody has said. */
  isName?: true | undefined;
  /** The constant that holds the address of `recipient`. */
  inCode?: string | undefined;
  /** The analysis itself knows this service as one that runs a model. */
  ai?: true | undefined;
  places: readonly Place[];
}

/** What can change, one word per question that somebody has to answer. */
export const CHANGE_KINDS = [
  /** In the code or the schema, not in the committed map. */
  'unmapped-field',
  'new-field',
  /** New, with a purpose and an owner written down. */
  'new-field-decided',
  'new-recipient',
  'new-ai-transfer',
  /**
   * A new way out of the application without a known recipient: a log or a computed address. Also grave data
   * written open to a log in one more place: that the same data was logged before excuses nothing.
   */
  'new-path',
  /** The same field and the same recipient in one more place. */
  'new-place',
  /** A call that reaches the network and that the settings do not describe. Not a claim about data. */
  'unknown-recipient',
  /** This change touched a file that nothing here has read. */
  'unread-file',
  'masking-removed',
  'retention-changed',
  'decision-changed',
  'meaning-changed',
  /** One field went and one like it came. */
  'renamed',
  /** Rules, exceptions, scan settings. No exception covers this. */
  'control-changed',
  /** The exception is over, so the rule applies again. */
  'exception-ended',
  /** Something nobody looked after: an overdue review, an entry about a missing field. */
  'open-question',
  'moved',
  'field-removed',
  'recipient-removed',
  'path-removed',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** Pokaż, wymagaj przeglądu, zablokuj. In this order: the stricter one wins. */
export const DECISIONS = ['show', 'review', 'block'] as const;
export type Decision = (typeof DECISIONS)[number];

export const stricter = (a: Decision, b: Decision): Decision =>
  DECISIONS.indexOf(a) >= DECISIONS.indexOf(b) ? a : b;

/** Kinds that a project can decide about in its file. The others follow from them. */
export const DECIDABLE_KINDS = CHANGE_KINDS.filter(
  (k): k is Exclude<ChangeKind, 'unmapped-field' | 'exception-ended' | 'open-question'> =>
    k !== 'unmapped-field' && k !== 'exception-ended' && k !== 'open-question',
);
export type DecidableKind = (typeof DECIDABLE_KINDS)[number];

/** Nothing blocks until the client says so, but for a new recipient of grave data: see `GRAVE_CATEGORIES`. */
export const DEFAULT_DECISIONS: Readonly<Record<DecidableKind, Decision>> = {
  'new-field': 'review',
  'new-field-decided': 'show',
  'new-recipient': 'review',
  'new-ai-transfer': 'review',
  'new-path': 'review',
  'new-place': 'show',
  'unknown-recipient': 'review',
  'unread-file': 'show',
  'masking-removed': 'review',
  'retention-changed': 'review',
  'decision-changed': 'review',
  'meaning-changed': 'review',
  renamed: 'review',
  'control-changed': 'review',
  moved: 'show',
  'field-removed': 'show',
  'recipient-removed': 'show',
  'path-removed': 'show',
};

/** Set by the client. It always blocks a path that was followed to the end. */
export interface Prohibition {
  id: string;
  /** Any of these categories of the data map. With `fields`: either is enough. */
  categories: readonly string[];
  fields: readonly string[];
  /** Where it must not go. With neither list: the field must not exist. */
  sinks: readonly (Sink | 'ai')[];
  recipients: readonly string[];
  reason: string;
}

/** Accepted by one person for one field and one recipient, until a day. */
export interface ChangeException {
  /** A kind of change or the id of a prohibition. */
  rule: string;
  /** A field id, or `file:<path>` for a rule about files. */
  field: string;
  /** Required for everything that leaves the application. Another recipient is another decision. */
  recipient?: string | undefined;
  /** Role, not a person's name. */
  owner: string;
  reason: string;
  expiresOn: string;
}

/** `stonekeep.change-policy.yaml` */
export interface ChangePolicy {
  version: 1;
  /** Label of this version of the rules, given by the people who agree on them. */
  revision: string;
  organization?: string | undefined;
  project?: string | undefined;
  /** Role that sets the rules. */
  setBy?: string | undefined;
  /** Names of recipients that run an AI model, as they are written in the configuration. */
  aiRecipients: readonly string[];
  decisions: Readonly<Partial<Record<DecidableKind, Decision>>>;
  prohibitions: readonly Prohibition[];
  exceptions: readonly ChangeException[];
}

/** What one version of the rules says about one change. */
export interface Verdict {
  decision: Decision;
  /** Id of a prohibition, a kind of change, or `stonekeep.policy.yaml:<rule>`. */
  because: string;
  exception?: (ChangeException & { state: 'valid' | 'ended' }) | undefined;
  /** Ids of bans that this may break; the code does not say whether it does. */
  mayBreak?: readonly string[] | undefined;
  /** A ban names these fields, and the code does not say whether it is one of them. Not settled. */
  unsettled?: readonly string[] | undefined;
  /** It stops without a word of the client: see `GRAVE_CATEGORIES`. An exception for the recipient lifts it. */
  grave?: true | undefined;
}

/**
 * Data whose way to a new recipient nobody should learn of after the fact: a number of the state, health
 * and the other special categories, money, passwords. Without a decision of the client about new recipients
 * such a change is stopped until somebody answers for this field and this recipient. Contact data only ask.
 */
export const GRAVE_CATEGORIES: ReadonlySet<string> = new Set([
  'government_id',
  'health',
  'special_category',
  'financial',
  'credential',
]);

/** `government_id` (a PESEL, a number of a document), health, money, passwords: grave whatever happens to it. */
export const isGraveCategory = (category: string | undefined): boolean =>
  category !== undefined && GRAVE_CATEGORIES.has(category);

export interface ChangeItem {
  /** Stable across runs: no line number. The same in every output format. */
  id: string;
  kind: ChangeKind;
  origin: 'schema' | 'code' | 'policy' | 'retention';
  /** For the kinds about a file: `file:<path>`. */
  fieldId: string;
  /** See {@link Transfer.maybe}. */
  maybe?: readonly string[] | undefined;
  model?: string | undefined;
  /** Only the name of the value says that it is this field. */
  likely?: true | undefined;
  /** See {@link Transfer.graveByName}. */
  graveByName?: true | undefined;
  /** See {@link Transfer.untyped}. */
  untyped?: true | undefined;
  /** See {@link Transfer.unassessed}. */
  unassessed?: true | undefined;
  category?: string | undefined;
  sink?: Sink | undefined;
  ai?: true | undefined;
  recipient?: string | undefined;
  /** `step`: see {@link Place.step}. */
  location?: (Location & { step?: string | undefined }) | undefined;
  /** Category, recipient, date, field id, protection or a setting. Never free text of people. */
  before?: string | undefined;
  after?: string | undefined;
  /**
   * For `meaning-changed` by the type of the column, with the types in `before` and `after`: the answer that
   * was about the earlier type, in the words of `stonekeep.policy.yaml`. For a new recipient of grave data:
   * the purpose and the owner that let it pass, so that a reviewer sees what was written.
   */
  answer?: string | undefined;
  /** This change wrote the answer, or only added the recipient to an answer that was there. */
  isNewAnswer?: true | 'recipient' | undefined;
  /** False: part of the way could not be read. */
  certain?: boolean | undefined;
  /** Every place of it is in a function that nothing in the project calls: why `certain` is false. */
  uncalled?: true | undefined;
  /** For `unread-file`: why nobody has read it. */
  unread?: Pick<UnreadFile, 'reason' | 'name'> | undefined;
  /** For `unknown-recipient`: what makes the call, e.g. `fetch`. */
  via?: string | undefined;
  /** The recipient is a host, written in the code. */
  isHost?: true | undefined;
  /** The recipient is only a name from the code. A client gets no word of it. */
  isName?: true | undefined;
  /** The constant of the code that holds the address of `recipient`. */
  inCode?: string | undefined;
  /** For `unknown-recipient`: nothing in the code suggests that data of a person goes there. */
  isPlain?: true | undefined;
  /**
   * For `masking-removed`: no mask was taken away. Every place that hides the field is still there, and a
   * new place in another file passes the whole value.
   */
  elsewhere?: true | undefined;
  /** For a new field: why it was taken for personal data, as a sentence. */
  recognised?: string | undefined;
  /** The stricter of the two verdicts below. */
  decision: Decision;
  because: string;
  /** By the rules of the base branch. */
  accepted: Verdict;
  /** By the rules in this pull request. */
  proposed: Verdict;
}

/** Something this comparison says nothing about. */
export interface Unchecked {
  /** For `value`: the lines where something goes out and nobody knows what. */
  lines?: readonly number[] | undefined;
  /** `value`: something goes to a log or a recipient, and the code does not say what. */
  kind: 'file' | 'field' | 'table' | 'code' | 'value';
  /** For `value`: nothing in the code suggests data of a person (a state, a count, the text of an error). */
  isPiece?: true | undefined;
  text: string;
  file?: string | undefined;
  line?: number | undefined;
  /** It came with this change. */
  isNew: boolean;
  /** Only perhaps: the part of the earlier schema that would tell could not be read. */
  unsure?: true | undefined;
}

export interface PolicyRef {
  revision: string;
  sha256: string;
}

export interface ChangeReview {
  version: 1;
  kind: 'change-review';
  /** Nothing blocks and everything that has to be read was read. */
  ok: boolean;
  /** The strictest decision of all items. */
  decision: Decision;
  /** False: something could not be read or compared, see `gaps`. */
  complete: boolean;
  gaps: string[];
  /** `self`: the base is the commit that is checked, so nothing that is committed can be seen as new. */
  comparedWith: {
    label: string;
    commit?: string | undefined;
    self?: boolean | undefined;
    /**
     * The base had no data map. `schema`: its schema was read instead, so "new" is new. `list`: that
     * could not be done in full, so this is the first list and nobody knows what is new in it.
     */
    firstMap?: 'schema' | 'list' | undefined;
  };
  scope: Scope;
  /** What this change brings. */
  items: ChangeItem[];
  /** What was there before. Never blocks; `problems` break a rule of today. */
  history: {
    transfers: number;
    problems: ChangeItem[];
    questions: ChangeItem[];
    /**
     * Ways of grave data to an outside recipient that were there before and that no decision covers: new,
     * each would stop. Never blocks and is not printed; present only when there is one.
     */
    undecidedGrave?: ChangeItem[] | undefined;
  };
  unchecked: Unchecked[];
  /** New columns that complete the record of a person: personal, and not asked about one by one. */
  record?: string[] | undefined;
  /** Files of this change that were not read. Each is an item too, judged by the rules. */
  unread: UnreadFile[];
  /** Places in changed files where something goes out that can be data of a person, and nobody knows. */
  openValues: { file: string; lines: number[] }[];
  /** The same for values that nothing connects with a person. They change no headline. */
  otherOpenValues: { file: string; lines: number[] }[];
  /**
   * Who can get which fields in the new version, new or not (`null`: the log). Where one way ended this
   * says what still goes there.
   */
  receives: {
    recipient: string | null;
    fields: string[];
    /** As in `ChangeItem`. */
    isHost?: true | undefined;
    isName?: true | undefined;
  }[];
  policy: { accepted: PolicyRef | null; proposed: PolicyRef | null; changed: boolean };
  notes: string[];
}
