import type { LookedAt } from './account.js';
import type { OwnCode } from './own-code.js';
import type { FieldToCheck } from '../types.js';
import type { RetentionInput } from './plan-facts.js';

/**
 * Public engine types. Every result and event type here is designed to carry
 * identifiers and counts only — never data values or the subject key.
 */

export type DeleteMode = 'delete' | 'anonymize';

export interface OperationOptions {
  /**
   * Plan and count without changing anything. Defaults to `true` for
   * destructive operations (delete, mask) and `false` for export/discover.
   */
  dryRun?: boolean;
}

/** What is known right before COMMIT, when the answer can still get lost. */
export interface PendingErasure {
  /** The subject was there when the transaction started to delete. */
  subjectFound: boolean;
  /** No step left a row behind. */
  complete: boolean;
  /** Names this transaction on this server. Missing when the server does not tell. */
  transaction?: { server: string; id: string };
  /** Instead of `transaction`, for a server that forgets it: good only once COMMIT was confirmed. */
  afterCommit?: { server: string; id: string };
}

/**
 * Stands in a finish code for the number of a transaction when the server cannot be asked about it
 * later (MySQL, MariaDB). Such a code is made only after the server confirmed COMMIT.
 */
export const CONFIRMED_BY_RUN = '0';

/** Digests and counts a plan depends on. See `plan-facts.ts`. */
export interface PlanFacts {
  /** Which server and database. */
  database: string;
  /** Tables, columns, keys, triggers with their bodies, rights, in every schema that matters. */
  schema: string;
  /** The parsed connector config without timeouts and masking. */
  config: string;
  /** Which columns count as personal data, from the map, the rules and the config. */
  rules: string;
  /** Rows of the person by table and action. */
  rows: Record<string, number>;
  /** Which rows these are: a digest of their primary keys. */
  keys?: string;
  /** What the retention rules said. Missing when no rules were given. */
  retention?: string;
  /** Places this look had no time for. Not part of the code: it only explains a difference. */
  late?: string[];
}

/** What the retention rules say about one run. Identifiers, dates and codes only. */
export interface RetentionVerdict {
  allowed: boolean;
  /** Polish sentences from the retention plan. */
  reasons: string[];
  /** Rules that still need rows this run would change. `until`: last day, or not known. */
  keeps: { table: string; rule: string; until: string | null }[];
  /** A person decided to run all the same. */
  overridden?: true;
}

export interface DeleteOptions extends OperationOptions {
  /**
   * Real run only: called inside the transaction, with the person locked, before the first change.
   * Returns what differs from the plan a person saw; anything stops the run (`plan_changed`).
   */
  confirm?: (facts: PlanFacts) => readonly string[];
  /** Retention rules of the customer. A rule that still needs the rows stops the run. */
  retention?: RetentionInput;
  /**
   * What a person said about places without a link, for this one request only: `hers` deletes the
   * rows with her value, `not_hers` leaves them. Rows that a key gives to somebody else (`theirs`) stay
   * with `hers` too; only `leave` settles them. Anything not named keeps the request open.
   * An answer counts for the rows its question named and for no others: `leave` for rows of other people,
   * `not_hers` with `shared` for rows with a number that two people have (`sharedKey`), an answer with
   * `side` for rows with another number of hers than the column is compared with, `hers` and `not_hers`
   * for the rest. Two answers about the same rows that contradict each other are none.
   */
  places?: readonly PlaceAnswer[];
  beforeCommit?: (pending: PendingErasure) => void;
}

export interface PlaceAnswer {
  table: string;
  column: string;
  answer: 'hers' | 'not_hers' | 'leave';
  /** About the rows with a number of hers that another person has too, and only about them. */
  shared?: true;
  /** About the rows of `UncoveredTable.side`, and only about them. */
  side?: true;
  /**
   * With `side`: the column of hers the rows matched through. Without it the answer counts only where the
   * column has one such question; where it has several, it is no answer and the question says so (`short`).
   */
  from?: string;
}

/** What the database itself says about an earlier deletion. */
export interface ErasureCheck {
  server: string | undefined;
  subjectFound: boolean;
  /** `unknown`: the server no longer knows this transaction, or never did. */
  transaction: 'committed' | 'aborted' | 'in progress' | 'unknown';
  /** Not the server says so, but the run that made the code: see `CONFIRMED_BY_RUN`. */
  byRun?: true;
}

export interface ExportOptions extends OperationOptions {
  /** Where to write the ZIP (required unless dryRun). */
  outFile?: string;
  /** Clock override (tests). */
  now?: Date;
  /** What a person said for this one request about rows without a link. */
  places?: DeleteOptions['places'];
  /**
   * Tables where a person was asked whose the rows are and did not know. The file is made without the
   * rows and is not complete. Nothing is decided by it, neither for the next copy nor for a deletion.
   */
  unsure?: readonly string[];
  /**
   * The dry run of this same connector that a person saw. When other rows would go into the file now,
   * or another warning belongs to them, there is no file (`plan_changed`).
   */
  confirmed?: ExportResult;
}

export type StepAction = 'retain' | 'detach' | 'delete' | 'anonymize';

export interface StepReport {
  table: string;
  action: StepAction;
  /** Rows affected (or that would be affected in a dry run). */
  rows: number;
  /** Of `rows` of a kept record: those that lose a link or a value. Missing: all, or none (`columns` is empty). */
  changed?: number;
  /** Columns written by this step (empty for deletes). */
  columns: string[];
  /** Retention reason, for `retain` steps. */
  reason?: string;
  /**
   * Rows that still matched after the change, read back in the same transaction. Above 0 when a
   * trigger, rule or policy of the database kept them (e.g. soft deletion). Not set in dry runs.
   */
  remaining?: number;
}

export interface SkippedColumn {
  table: string;
  column: string;
  reason: string;
  /** The database updates this column together with the parent row (ON UPDATE CASCADE). */
  updatedByParent?: boolean;
}

/** A table the operation did not touch although it may hold the subject's data. Never counted. */
export interface UncoveredTable {
  /** Row level security hides rows of this table from this role, so "nothing found" says nothing. */
  rowsHidden?: true;
  /** `*`: this login may not see the whole database, so nobody can say which tables are missing. */
  table: string;
  /** For `*`: the statement that gives the missing right. */
  grant?: string;
  /**
   * `excluded`: switched off in the config · `not_linked`: has personal-data `columns` but no relation
   * to the subject table · `kept_with_parent`: belongs to a retained table, named in `parent` ·
   * `no_known_fields`: holds the subject's rows, but no column to anonymize is known ·
   * `looks_linked`: no foreign key, but `columns` look like the key of a person ·
   * `other_schema`: another schema, and `columns` look like personal data or such a key ·
   * `free_form`: no link, and `columns` (JSON, XML) can hold anything ·
   * `shared_rows`: rows that also point at somebody else stay, or are not in the copy.
   */
  reason:
    | 'excluded'
    | 'not_linked'
    | 'kept_with_parent'
    | 'no_known_fields'
    | 'looks_linked'
    | 'other_schema'
    | 'free_form'
    | 'shared_rows'
    /**
     * No foreign key, but the name of the column in `columns` points to the table `parent`, and `rows`
     * rows hold the `match` of rows there that go, are cleared or are copied.
     */
    | 'undeclared_link'
    /**
     * Export: rows with her number in `columns`, where the name of the column does not say that the row
     * is hers, and nobody else is named in them.
     */
    | 'only_named'
    /** Export: row level security may hide rows, or this role may not see all columns. */
    | 'not_readable'
    /** Export: her row lives in a table that inherits, with columns the copy does not have. */
    | 'inherited'
    /** A materialized view holds a value of hers until it is refreshed. */
    | 'materialized_view'
    /** Her values were not looked for here, or not all of them: see `why`. */
    | 'not_searched'
    /** Anonymization: rows with a key to the person whose text nobody cleared. */
    | 'linked_text';
  parent?: string;
  columns?: string[];
  /** Rows of the person there, when they were counted. */
  rows?: number;
  /** Column of the table of people that holds the value found there, when the types agree. */
  match?: string;
  /** Of `columns`: those `match` is true for. Missing: for all of them. */
  links?: string[];
  /** Looks like records a law orders to keep. */
  record?: 'accounting' | 'medical';
  /** `columns` hold numbers of several kinds of things, and these columns say of which. */
  kinds?: string[];
  /**
   * Of these rows, how many each kind has. A value that is no name of a thing is left out. `by`: the column of the
   * kind, where the place has several. `person`: the kind is called like the table of people.
   */
  kindRows?: { by?: string; kind: string; rows: number; person?: true }[];
  /** Export: nobody has to look. The rows belong to somebody else, or a decision about them is made. */
  settled?: true;
  /** With several `columns`: how many rows each of them has. `rows` counts every row once. */
  hits?: { column: string; rows: number }[];
  /** Of `columns`: those whose name says nothing about a person; only her value was found there. */
  guess?: string[];
  /**
   * For `not_searched`: out of `time`, a `type` nobody can look into (files, an index of words),
   * `no_rights`, a `foreign` table on another server, a table here with a `foreign_part` (its own rows were
   * not read either), `objects` that no column names, `too_many` values in her rows, `more` of which were
   * not looked for, `shared`: another person of the table of people has the same value, or `unknown`: no
   * rule of this program says anything about the column. With `rows`, where nobody can say from here whose the
   * value is, so that no answer makes the rows hers: `her_rows`, an e-mail or a phone that stands only in a
   * row of hers and may be somebody else's; `same_value`, a value of hers that another person has too, in rows
   * that are not his; `same_name`, her whole name, not in the row of a namesake; `in_list`, her number in
   * a list of numbers of people; `set_aside`, her number in a column that `notPerson` puts aside, in a row where
   * the column beside it says that the number is of a person (`autor_typ`); `others_too`, rows that an answer
   * called hers and that also hold the e-mail or the phone of somebody else: they stay, `of` says out of how many.
   */
  why?:
    | 'time'
    | 'type'
    | 'no_rights'
    | 'too_many'
    | 'foreign'
    | 'foreign_part'
    | 'objects'
    | 'unknown'
    | 'shared'
    | 'her_rows'
    | 'same_value'
    | 'same_name'
    | 'in_list'
    | 'set_aside'
    | 'others_too';
  /** For `foreign`: it reads a file of the server or what a program prints there. */
  file?: true;
  /** For `foreign`: where the table leads, for a statement about it. */
  source?: string;
  more?: number;
  /** For `others_too`: how many rows the answer was about. */
  of?: number;
  /** Of `rows`: those that also hold the e-mail or the phone of somebody else. No answer deletes them. */
  withOthers?: number;
  /** Of `columns`: those with a value that points at her alone, also inside a longer text. */
  values?: string[];
  /**
   * A key, perhaps over other tables, gives these rows to somebody else, and her value only stands in
   * them. They are never deleted or copied as hers.
   */
  theirs?: true;
  /**
   * With `theirs`: columns that could be a key to her and that an answer for one request called hers.
   * Such a row is hers and somebody else's. An answer about a place does not decide that: the plan asks
   * about each such row once the column is declared as a key (`sharedRows`).
   */
  both?: string[];
  /**
   * A table of another schema with a foreign key to a table of the plan or to a table a question is about.
   * The run waits for answers, so nothing has read, counted or refused its rows: it may point at rows of
   * hers, and nothing says that it does.
   */
  unreached?: true;
  /** The rows are other people: her value stands in them, and they are not hers. */
  people?: true;
  /**
   * Of `columns`: those where her value cannot be looked for, because another person of the table of people has
   * it too. Nothing here is offered as hers.
   */
  othersHave?: string[];
  /** The table also has a foreign key to the table of people. */
  keyed?: true;
  /**
   * Some of these rows use an entry of a list that everybody shares, and somebody else typed that entry in:
   * `kraje.created_by`. That makes them nobody's, but a person who answers should know it.
   */
  typedBy?: string[];
  /** Rows of other tables that hang on the rows found here and on nothing of hers. */
  below?: { table: string; rows: number }[];
  /**
   * Rows of other customers that point at the rows found here: his order in a category with her number.
   * They are never deleted or copied with them. `guessed`: columns without a foreign key and without the
   * name of a customer (`autor_id`) whose number of another customer makes them his; `notPerson` for such
   * a column says that it never names one.
   */
  usedBy?: { table: string; rows: number; guessed?: string[] }[];
  /**
   * Rows a person called hers that stay all the same: rows of other people, or records that are kept, hang
   * below them.
   */
  heldBelow?: true;
  /**
   * With `heldBelow`, and for a finding `still_needed`: tables this role may not read that have a foreign
   * key to these rows or to rows below them. Nobody could say which rows they need, so all of them stay.
   */
  unread?: string[];
  /**
   * With `heldBelow`: columns (`table.column`) of rows below them that have no foreign key and are not
   * called like a customer (`autor_id`), with the number of another customer in them. Such a row holds
   * these; a person who knows that the column never names a customer says so (`notPerson`).
   */
  guessed?: string[];
  /** With `heldBelow`: columns with her number that this run empties in such rows. */
  emptied?: string[];
  /**
   * Her number in `columns` is the number of another person too (`nr = 5` in two shops), and nothing in the
   * row says which of them is meant. Such rows are never deleted or copied as hers.
   */
  sharedKey?: true;
  /**
   * With `sharedKey`, why: the name of the column does not say which numbering it holds, and the value is
   * in `hers` of her row and in `his` of the row of another person (her id 2 is his `nr_klienta` 2).
   */
  numbering?: { hers: string[]; his: string[] };
  /**
   * For rows found by a number of hers: the columns of her row that the place was compared with (`from`),
   * and the columns of the table of people in which ANOTHER person has the value of one of these rows
   * (`alsoHis`): it may be his number, and the question has to say so before anybody answers "hers".
   */
  by?: { from: string[]; alsoHis?: string[] };
  /**
   * Columns of `values` whose rows hold, whole, her key or a number of hers, under a name that does not
   * name her (`dziecko_id`): no "data that point only at her", however long the number is.
   */
  unnamed?: string[];
  /**
   * `columns` is compared with one column of hers (`klient_id` with her id). These rows hold the value of
   * another column of her row instead (`from`: her `stary_id`, her `xyz_id`), and no other person has that
   * value where `columns` is compared. Hers or not, only a person can say; asked apart from every other row.
   */
  side?: {
    /** One column of hers: rows that match through another are another question. */
    from: string[];
    /** Columns of the table of people in which ANOTHER person has this value: it may be his number. */
    alsoHis?: string[];
    /** The column has several such questions, so an answer has to name the column of hers. */
    several?: true;
    /** An answer was given without that name. It was not taken. */
    short?: true;
    /** The config says that the column never names a person (`notPerson`). Her other number is in it all the same. */
    never?: true;
  };
  /**
   * These rows point at rows of hers in `parent` through `columns` of the entry, and their own columns of a
   * customer (`nobody.columns`) name nobody: empty, a guest, a customer who is gone. They are not hers until
   * a person says so: neither deleted nor copied. `savedCopy`: columns of an answer about the copy in the
   * config (`copyRows`) that decided such rows before and does not any more; a run says so.
   */
  nobody?: {
    parent: string;
    columns: string[];
    savedCopy?: string[];
    /** Of `rows`: those that hold the exact e-mail or phone of ANOTHER person of the table of people. */
    contactOfOther?: number;
  };
  /** Of `rows`: those that write her number another way, `007`, `7.0` or `+7` for 7. */
  written?: number;
}

/**
 * Something a person should decide once. The plan already does the safe thing: the rows stay and only
 * the link to the person is cut. Deleting them is an answer somebody has to choose.
 */
export type Decision = DecisionAbout & { before?: EarlierAnswer };
/** An answer that deleted fewer rows. With many more of them the question is asked again. */
export interface EarlierAnswer {
  rows: number;
  /** Day of the answer. */
  on: string;
  /** What was answered, or why, as written in the config. */
  reason?: string;
}
type DecisionAbout =
  /** These keys lead to the person, but their names do not say whose the rows are. */
  | {
      kind: 'owner';
      table: string;
      keys: {
        /** As written under `tables.<table>.owner`: `user_id`, or `a+b` for a composite key. */
        name: string;
        columns: string[];
        rows: number;
        /** Those of them that also point at another person. */
        others: number;
        /** May not be empty: the link cannot be cut and the row of the person has to stay. */
        required: boolean;
      }[];
      /** Keys of this table that make a row hers without a question. */
      owned: string[];
    }
  /** Her own rows that also point at another person: `tables.<table>.sharedRows`. */
  | {
      kind: 'shared';
      table: string;
      rows: number;
      keys: string[];
      /**
       * Of `rows`: those that hang below a row of hers and where nothing says who wrote them. The
       * others name somebody else, by a key or by a text such as `autor`.
       */
      unsigned?: number;
      /** Rows of other tables below them that the answer "delete" takes too. Missing: none. */
      below?: { table: string; rows: number }[];
      /**
       * Rows of other people that point at them and stay: the answer "delete" changes `columns` in so many
       * of them, to nothing or to the `value` the config gives. Missing: none.
       */
      loses?: { table: string; columns: string[]; rows: number; value: 'empty' | 'placeholder' }[];
      /**
       * So many of them stay also after the answer "delete": rows that stay point at them through `by`
       * (`table.column`), a link that may not be empty. No row of another person is deleted for it; the
       * mode `anonymize` clears her data in such a row. Missing: none.
       * `guessed`: columns (`table.column`) without a foreign key whose number of another customer makes
       * the rows that hold hers his, though their name only may mean a person (`autor_id`).
       */
      held?: {
        rows: number;
        by: string[];
        guessed?: string[];
        /** The row of the person goes all the same, so no later run can clear her data in these rows. */
        personGoes?: true;
      };
    }
  /** Records a law may order to keep: `tables.<table>.retain` or `erase`. */
  | { kind: 'retention'; table: string; record: 'accounting' | 'medical'; rows: number }
  /**
   * An anonymization would clear the address by which these rows were found, and nothing would find them again.
   * First a person says whose they are (`places`).
   */
  | { kind: 'place'; table: string; columns: string[]; rows: number }
  /**
   * An anonymization would clear `columns` of the person while `records`, kept by a rule, still point at her: a
   * medical file would no longer say whose it is. `tables.<person>.keep` or `.anonymize` with one of them answers.
   */
  | { kind: 'record_person'; table: string; columns: string[]; records: string[]; rows: number };

/**
 * A copy only: rows that a person has to put in or leave out, once for each column:
 * `tables.<table>.copyRows`. Whoever gives out the copy decides; the program gives no legal advice.
 */
export interface CopyDecision {
  kind: 'copy';
  table: string;
  /** As written in the config; `a+b` for a composite key. */
  column: string;
  rows: number;
  /**
   * `names_other`: rows of hers that also name somebody else · `unsigned`: messages below hers, and
   * nothing says who wrote them · `nobody`: rows below hers in which the column of the person is empty.
   */
  why: 'names_other' | 'unsigned' | 'nobody';
  /** Rows of hers below them, which follow the answer. Missing: none. */
  below?: { table: string; rows: number }[];
}

/** A column that is cleared although nobody is sure that it holds personal data. */
export interface QuestionColumn {
  table: string;
  column: string;
  /** `free_text`: people write there what they like · `unclear`: the name may mean it ·
   * `unrecognised`: nothing is known about the field of a table about people. */
  why: FieldToCheck['why'];
}

/** A column that keeps its value in rows of the person. Keys and bookkeeping are not listed. */
export interface StayingColumn {
  table: string;
  column: string;
  /**
   * `not_recognised`: the rules say nothing about it · `kept`: a person decided so in the config ·
   * `ignored`: switched off in the scanner config · `key`: the key of the person, still needed ·
   * `retained`: personal data in a table that is kept on purpose · `not_masked`: personal data in a
   * masked copy for which there is no mask, such as a yes/no value.
   */
  cause: 'not_recognised' | 'kept' | 'ignored' | 'key' | 'retained' | 'not_masked';
  /** Why a person decided to keep it, as written in the config. */
  reason?: string;
}

/** Something around the plan that a person has to know. Identifiers and counts only. */
export interface ScopeFinding {
  /** `schema.table`, or only `table` in the schema of the config. */
  table: string;
  cause: ScopeCause;
  /** Name of the trigger or rule, for `trigger` and, where there is one, for `rows_stayed`. */
  trigger?: string;
  /**
   * For `unseen_function`: the function runs text put together at run time, and these can reach outside
   * the transaction: extensions, foreign servers, languages, COPY to a program.
   */
  outside?: string[];
  /** Name of the function, for `unseen_function`. */
  function?: string;
  /** What a person writes to accept it: the name with the mark of its definition. */
  accept?: string;
  /** It was accepted before: in another form (`changed`), or by its name alone (`unmarked`). */
  accepted?: 'changed' | 'unmarked';
  /** It runs code that no name in its text gives away: a later change of that is not noticed. */
  blind?: true;
  /** MySQL and MariaDB: this login may start it and not read it, so nobody here has seen what it does. */
  bodyUnread?: true;
  /** For `no_proof`: GRANT lines that match this database and do not give the right, as the server shows them. */
  grants?: string[];
  /**
   * `one`: the server takes the most specific line, and these are it (MySQL without a role). `each`: how the
   * server adds lines up is not known here, so every matching line was asked, and these lack the right.
   */
  grantsBy?: 'one' | 'each';
  /**
   * `server_untested`: this server as a person names it, the tested ones, and the setting that differs where the
   * version is a tested one.
   */
  untested?: {
    server: string;
    tested: string;
    setting?: { name: string; here: string | null; proven: string | null };
  };
  /**
   * For `still_needed`: columns (`table.column`) without a foreign key whose number of another customer
   * makes the rows that need hers his, though their name only may mean a person (`autor_id`). `notPerson`
   * for such a column says that it never names a customer.
   */
  guessed?: string[];
  /** For `still_needed`: tables this role may not read that have a foreign key to these rows. */
  unread?: string[];
  /** Id of the rule and its last day, for `retention`. */
  rule?: string;
  until?: string | null;
  /** Rows of the person there. `null`: not counted, never "none". */
  rows: number | null;
  /** The columns in question. For `link_cleared`: text that stays in the rows. */
  columns?: string[];
  /** For `unplanned_change`: no line in `retentionApprovals` lets this through, e.g. rows that were deleted. */
  noAccept?: true;
  /** For `unplanned_change` in rows that stay and for `derived_column`: of `rows`, those of other people. */
  others?: number;
  /** For `no_replica_identity` and `publication_keeps`. */
  publication?: string;
  /** For `replication_slot`: who writes the stream, and whether somebody reads it now. */
  plugin?: string;
  active?: boolean;
  /** For `trigger`: it wakes another program (NOTIFY), and what that does is not seen here. */
  notifies?: true;
  /** For `trigger`: tables its text writes to, as far as the text names them. */
  writes?: string[];
  /** The accepted column still holds a value of hers after the run. */
  holds?: true;
  /** Another transaction wrote the row (`other`), or nobody can tell it from a trigger (`either`). */
  by?: 'other' | 'either';
  /** For `not_supported`. */
  why?: UnsupportedReason;
}
/** What a deletion does not support. See "Which databases" in `packages/docs/engine.md`. */
export type UnsupportedReason =
  /** People and the organisation they belong to point at each other: staff and customers in one table. */
  | 'organisation'
  /** The server is older than the oldest version this was written for. */
  | 'server_version'
  /** MySQL and MariaDB: not exactly a version and system this was tested on. */
  | 'server_untested'
  /** MariaDB and MySQL in a Galera cluster, whatever the version. */
  | 'cluster'
  /** MySQL and MariaDB: an accepted function whose text nobody here may read was changed a moment ago. */
  | 'just_changed'
  /** MySQL and MariaDB: this login cannot prove what a run changes, or may not see everything. */
  | 'no_proof'
  /** MySQL and MariaDB: a table without transactions (MyISAM) would change. */
  | 'no_transactions'
  /** MySQL and MariaDB: rows of a table without a key cannot be told apart. */
  | 'no_row_key'
  /** The database of WordPress or PrestaShop, which keep data outside of it too. */
  | 'platform'
  /** MariaDB: the table keeps its deleted rows (`WITH SYSTEM VERSIONING`). */
  | 'versioned'
  /**
   * MySQL and MariaDB: a trigger writes into a view, a table without transactions or something this login does
   * not see. Nobody can tell what happens there, and accepting the trigger does not change that.
   */
  | 'beyond'
  /** SQLite: a virtual table or a table behind one, a table whose rows cannot be told apart, or a broken key. */
  | 'sqlite_table'
  /** SQLite: a foreign key compares by a collation this program does not know (not BINARY, NOCASE or RTRIM). */
  | 'sqlite_collation'
  /**
   * SQLite: a trigger of a table of the plan writes into a virtual table, as a shop does that keeps a full-text
   * index in step by triggers. The module changes rows in tables of its own that no count follows, so every
   * such run would end with a rollback.
   */
  | 'sqlite_trigger_virtual';
export type ScopeCause =
  /** ON DELETE CASCADE into a table the plan does not name. Refused. */
  | 'cascade_outside_plan'
  /** The same into a table with `exclude: true`. Refused. */
  | 'cascade_into_excluded'
  /** Another schema holds rows that need a row of the plan. Refused. */
  | 'needed_outside'
  /** A trigger calls a function whose effects nobody can see here; `function` names it. Refused. */
  | 'unseen_function'
  /** A large object that her rows name is named by a row that stays as well. Refused. */
  | 'large_object_shared'
  /** The table publishes deletions without saying which row it was: the server would refuse. */
  | 'no_replica_identity'
  /** Rows of the plan that were still there before COMMIT. Rolled back. */
  | 'rows_stayed'
  /** Changed although the plan does not name it, found before COMMIT. Rolled back. */
  | 'unplanned_change'
  /** A retention rule of the customer still needs these rows. Refused. */
  | 'retention'
  /** Two tables point at each other through keys that may not be empty. Refused. */
  | 'key_loop'
  /** This kind of database is not supported for a deletion; `why` says what. Refused. */
  | 'not_supported'
  /** Rows of the person stay because other rows need them; `columns` are the keys that do. */
  | 'still_needed'
  /** The same, and the rows that need them are records kept on purpose (invoices, medical files). */
  | 'record_needs'
  /** A table that inherits from a planned one holds rows of the person. Refused. */
  | 'inherited_table'
  /** Rows are found by a value (an e-mail) that another person has too. Refused. */
  | 'shared_key'
  /**
   * SQLite: rows that a foreign key gives to her rows only by the collation of the parent column (`COLLATE
   * NOCASE` or `RTRIM`): `BOGNA` under `Bogna`. The database itself would delete or change them with her row,
   * and the plan, which compares sign by sign, does not count them. Refused until a person has looked.
   */
  | 'collation_key'
  /** Rows whose value differs from the person's only by letter case or spaces. Not touched. */
  | 'similar_key'
  /** ON DELETE SET NULL or SET DEFAULT: the link is cleared, everything else in the row stays. */
  | 'link_cleared'
  /** Linked to the person from outside the plan; the rows stay. */
  | 'linked_outside'
  /** A trigger or rule runs; it may copy data to places nobody can see from here. */
  | 'trigger'
  /** A trigger wrote into this table and a person accepted that by name. */
  | 'trigger_table'
  /** A publication without `delete` (or `update`): subscribers keep the rows as they are. */
  | 'publication_keeps'
  /** A logical replication slot: whoever reads it still gets the deleted rows with their old values. */
  | 'replication_slot'
  /** This role may not see whether there are such slots. */
  | 'replication_slots_hidden'
  /** A trigger filled this column from others, and a person accepted exactly this column. */
  | 'derived_column'
  /** Rows to be deleted point at large objects (`oid`), which stay in the database. */
  | 'large_object'
  /** Holds a copy of a changed table until it is refreshed. */
  | 'materialized_view'
  /** Row level security may hide rows of the person from this role. */
  | 'row_security'
  /** This role may not see the table, or some of its columns. */
  | 'no_rights';

/** Something about the server a person should know beside a plan or a copy. Refuses nothing. */
export interface RunNote {
  /**
   * `event`: runs by itself, and may copy or bring back rows · `sequence`: a trigger takes a number, which
   * no rollback gives back · `general_log`, `slow_log`: the server writes questions down, with her values ·
   * `binary_log`: old values stay in it until it expires, and replicas read it ·
   * `events_unseen`: the server runs events, and those of databases this login does not see are not checked.
   */
  kind: 'event' | 'sequence' | 'general_log' | 'slow_log' | 'binary_log' | 'events_unseen';
  name?: string;
}

/** A person said of a table, or of one column the program cannot search, that nobody is in there. */
export interface Statement {
  table: string;
  column?: string;
  reason: string;
  on?: string;
  by?: string;
}

/** A function that can leave the transaction, accepted by a person, with its text as she read it. */
export interface TrustedFunction {
  function: string;
  /** What it starts, or what is passed to it, cannot be followed by name. Only a date helps. */
  blind?: true;
}

/** A value that would replace personal data, not tried: the rule starts functions nobody accepted. */
export interface UntriedValue {
  table: string;
  columns: string[];
  /** Name of the CHECK constraint, of the table or of a domain. */
  guard: string;
  functions: string[];
  /** What a person writes to accept them: names with the marks of their texts. */
  accept: string[];
}

/** The database as the server itself names it, and the address the driver connected to. Never a password. */
export interface DatabaseTarget {
  server: 'postgresql' | 'mysql' | 'mariadb' | 'sqlite';
  /** `null` for an SQLite file. */
  host: string | null;
  port: number | null;
  /** For SQLite the name of the file, without its folder. */
  database: string;
  /** The name in the address, where it is another one: a pooler may give a database a name of its own. */
  inAddress?: string;
  user: string | null;
}

export interface DeleteResult {
  notes?: RunNote[];
  /** As in `ExportResult`: the result says nothing about any other database of the server. */
  databases?: string[];
  /** The kind of database server, when it is not PostgreSQL. */
  server?: 'mysql' | 'mariadb' | 'sqlite';
  /**
   * Functions of the shop that this run started: in rules a value was tried against, each accepted before, and
   * on MySQL and MariaDB those whose text nobody here can read (`why: 'hidden'`).
   */
  ran?: OwnCode[];
  /** Named before the first table is read: reading may start them, and nobody can tell from here whether it did. */
  mayRun?: OwnCode[];
  untried?: UntriedValue[];
  /** Accepted functions that can leave the transaction. Named in every run. */
  trusted?: TrustedFunction[];
  /** Dry run only: why the real run will refuse. A real run throws `EngineStop` instead. */
  refusals?: ScopeFinding[];
  /**
   * Dry run only: what a person has to decide first. The steps then assume the proposals, and a real
   * run throws `EngineStop`.
   */
  decisions?: Decision[];
  /** Columns with an id of this person at another system that no connector of the config uses. */
  elsewhere?: string[];
  /** Tables a person declared as having nothing to do with these people (`unrelatedTables`). */
  unrelated?: string[];
  /** The same with what was said, when and by whom. */
  statements?: Statement[];
  /** Rows the plan deletes although they also point at other people, as decided in the config. */
  alsoOthers?: { table: string; rows: number }[];
  /**
   * The row of the person itself is deleted by this plan. No later run finds her then, so whatever is
   * advised about rows that stay has to be done before, or by hand.
   */
  personGoes?: true;
  /** Rows of which only the link to the person is cut. `columns`: text that stays in them. */
  unlinked?: { table: string; rows: number; columns: string[] }[];
  /** Places without a link where the e-mail, phone or key of the person was looked for, in vain. */
  notFound?: { table: string; columns: string[] }[];
  /** Every relation and column of the database, with what became of it. Only identifiers. */
  looked?: LookedAt[];
  /**
   * Values of her rows that were not looked for because other people have them too: the address of the shop, or with
   * `own` a value of her own row that another person of the table of people has as well.
   */
  shopWide?: { table: string; column: string; values: number; own?: true; grouped?: true }[];
  /**
   * What the config puts aside, said in every result: tables whose rows no key makes hers (`owner: []`), and
   * columns that never name a person (`notPerson`).
   */
  putAside?: { table: string; by: 'owner' | 'notPerson'; column?: string; reason?: string }[];
  /**
   * Her own row was cleared by an earlier run: her address, phone and name are gone, so this run could look for
   * nothing. What stands elsewhere is said by the report of that run.
   */
  clearedBefore?: true;
  /** Her own row holds none of these, so nobody looked for one: cleared before, or never written down. */
  lacks?: ('email' | 'phone')[];
  /**
   * Small numbers equal to hers in columns that speak of nobody, in tables that lead to nobody:
   * `currencies.decimals`. They are only numbers, so they keep nothing open.
   */
  byChance?: { table: string; columns: string[] }[];
  /**
   * Lists that rows of other tables use, with a `name` and nothing else that could be personal. Her numbers,
   * e-mail and phone were looked for there, a name was not. Nobody is asked about them.
   */
  lists?: string[];
  /** Tables that only a name spoke for, and that have no row: there is nothing to look at. */
  empty?: string[];
  /** Tables with a column of texts and without a row: nobody has to read them for a name. */
  vacant?: string[];
  /** All columns of the tables under `uncovered`, for a decision about them (`unrelatedTables`). */
  layout?: Record<string, string[]>;
  /**
   * Places a person judged: the rows there stay. `through`: they point to rows of this table that go,
   * and the config says that they stay (`keepRows`). `theirs`: her value stays in rows of somebody else.
   */
  judged?: {
    table: string;
    columns: string[];
    rows: number;
    through?: string;
    theirs?: true;
  }[];
  /** What this run depended on. Missing when nobody had the key. */
  plan?: PlanFacts;
  /** Missing when no rules were given. */
  retention?: RetentionVerdict;
  /** Places that may still hold data of the person. Each keeps the request open. */
  sideEffects?: ScopeFinding[];
  /**
   * When the search for her values began, by the clock of this computer. It comes before the change, and what
   * somebody writes after it is in none of these lists (`looking.ts`). Missing in reports of older versions.
   */
  searchedAt?: string;
  /** Nobody was found, and row level security hides rows of the table of people from this role. */
  peopleHidden?: true;
  /** The change was committed, but the rows could not be counted again afterwards. */
  unverified?: boolean;
  operation: 'delete';
  mode: DeleteMode;
  dryRun: boolean;
  steps: StepReport[];
  totalRows: number;
  /** PII columns that could not be anonymized in place (e.g. primary keys). */
  skipped: SkippedColumn[];
  /**
   * Whether a row with exactly this subject key existed when the operation started. False after a
   * completed earlier run, and also for a mistyped key: 0 rows then prove nothing. Missing in
   * reports of 0.9.0 and older.
   */
  subjectFound?: boolean;
  /** Tables left alone. Missing in reports of 0.9.0 and older. */
  uncovered?: UncoveredTable[];
  /** Anonymize: cleared, or to be cleared, without being sure. Missing when there are none. */
  questions?: QuestionColumn[];
  /** What stays in the rows of this person. Does not keep a request open by itself. */
  staying?: StayingColumn[];
}

export interface ExportTableReport {
  table: string;
  rows: number;
}

export interface ExportResult {
  /** Named before the first table is read: reading may start them, and nobody can tell from here whether it did. */
  mayRun?: OwnCode[];
  operation: 'export';
  notes?: RunNote[];
  dryRun: boolean;
  tables: ExportTableReport[];
  totalRows: number;
  /** Tables that may hold data of the person and are not in the copy. */
  uncovered?: UncoveredTable[];
  /** False: rows that may be hers are not in the copy, or a question is open. */
  complete: boolean;
  /**
   * MySQL and MariaDB: the databases this login could see. `complete` holds for these: a server does not even
   * say that there is another one.
   */
  databases?: string[];
  /** Rows a person decided to leave out. The person who asked should be told. */
  leftOut?: { table: string; rows: number; columns: string[] }[];
  /** Places without a link where her e-mail, phone or key was looked for, in vain. */
  notFound?: NonNullable<DeleteResult['notFound']>;
  /** Places a person judged for this one request: the rows there are not about the person. */
  judged?: NonNullable<DeleteResult['judged']>;
  /** Every relation and column of the database, with what became of it. Only identifiers. */
  looked?: LookedAt[];
  shopWide?: NonNullable<DeleteResult['shopWide']>;
  putAside?: NonNullable<DeleteResult['putAside']>;
  clearedBefore?: true;
  lacks?: NonNullable<DeleteResult['lacks']>;
  byChance?: NonNullable<DeleteResult['byChance']>;
  lists?: string[];
  empty?: string[];
  /** Dry run only: all columns of the tables under `uncovered`. */
  layout?: Record<string, string[]>;
  /** Rows of the copy that also point at other people, with the columns that do. */
  alsoOthers?: { table: string; rows: number; columns: string[] }[];
  /** Dry run only: whose rows these are has to be decided first. A real export throws. */
  decisions?: (Decision | CopyDecision)[];
  /** Absolute path of the written ZIP (not set in dry runs). */
  file?: string;
  /** SHA-256 of the ZIP file. */
  sha256?: string;
  bytes?: number;
}

export interface DiscoveredColumn {
  name: string;
  type: string;
  nullable: boolean;
  pii?: {
    category: string;
    rule: string;
    source: 'datamap' | 'rules' | 'config';
    /** Not certain: a person has to look. */
    question?: FieldToCheck['why'];
  };
}

export interface DiscoveredTable {
  name: string;
  primaryKey: string[];
  columns: DiscoveredColumn[];
  /** How the table relates to the subject. */
  role: 'subject' | 'subject-data' | 'retained' | 'excluded' | 'unrelated';
}

export interface DiscoveredForeignKey {
  name: string;
  table: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  source: 'database' | 'config';
}

export interface DiscoveryResult {
  operation: 'discover';
  dryRun: boolean;
  schema: string;
  subject: { table: string; key: string };
  tables: DiscoveredTable[];
  foreignKeys: DiscoveredForeignKey[];
  /** Datamap entries that matched no database column. */
  unmatchedDatamap: string[];
}

export interface Connector {
  discover(options?: OperationOptions): Promise<DiscoveryResult>;
  export(subject: string, options?: ExportOptions): Promise<ExportResult>;
  delete(subject: string, mode: DeleteMode, options?: DeleteOptions): Promise<DeleteResult>;
}

/** Progress events. By construction they contain identifiers and counts only. */
export type EngineEvent =
  | {
      type: 'step';
      operation: string;
      table: string;
      action: string;
      rows: number;
      dryRun: boolean;
    }
  | { type: 'phase'; operation: string; phase: string }
  /** Reading the tables will start these functions of the shop. Sent before the first table is read. */
  | { type: 'own_code'; operation: string; functions: string[] };

export type EngineLogger = (event: EngineEvent) => void;
