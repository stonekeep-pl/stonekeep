/** Where a schema definition was found. `file` is a POSIX path relative to the scan root. */
export interface Location {
  file: string;
  line: number;
}

export type SourceKind =
  | 'sql'
  | 'prisma'
  | 'typeorm'
  | 'doctrine'
  | 'drizzle'
  | 'mongoose'
  | 'dbt'
  | 'django'
  | 'sqlalchemy'
  | 'json-schema'
  | 'openapi';

/** Coarse storage type used by classification heuristics. */
export const COARSE_TYPES = [
  'string',
  'number',
  'boolean',
  'date',
  'json',
  'binary',
  'unknown',
] as const;
export type CoarseType = (typeof COARSE_TYPES)[number];

/**
 * A field/column definition extracted from a schema source. Parsers only ever
 * extract identifiers and type names — never data values.
 */
export interface SchemaField {
  /** Table, model, entity class or schema name. */
  entity: string;
  /** Field/column name (dotted path for nested JSON/OpenAPI properties). */
  field: string;
  /** Database schema, when the source names one (`auth.users`). */
  schema?: string | undefined;
  /** Name from `sources` in the config: one of several databases or projects in the repository. */
  dataSource?: string | undefined;
  /** Physical column name when it differs from `field` (Prisma `@map`, TypeORM `name`). */
  columnName?: string;
  /** Physical table name when it differs from `entity` (Prisma `@@map`, TypeORM `@Entity('x')`). */
  tableName?: string;
  /** Database type behind a wider one (Prisma `String @db.Inet`). */
  nativeType?: string;
  /** Declared type as written in the source, e.g. `varchar(255)`, `String`, `string`. */
  rawType?: string;
  /**
   * The whole type, where the source says more than `rawType` and recognition does not read it: a length in
   * Prisma (`Char(11)`) or TypeORM (`varchar(11)`), an enum or a domain of PostgreSQL resolved. For the
   * question whether an answer is older than the type.
   */
  fullType?: string;
  /** JSON Schema / OpenAPI `format`, e.g. `email`. */
  format?: string;
  /** The table a foreign key leads to, as the schema says it. */
  references?: string;
  /** The schema declares it the primary key, alone or with other columns. */
  primaryKey?: true;
  source: SourceKind;
  location: Location;
  /**
   * Comment on the field in the schema. Kept out of `JSON.stringify`, spreads and logs (see
   * `withComment`), because people write examples into comments.
   */
  readonly comment?: string;
}

/**
 * Something in a schema source that was seen and not read. Unlike a file that could not be parsed
 * it does not stop `check`; a person should know it all the same.
 */
export interface NotChecked {
  file: string;
  line?: number;
  /**
   * `form` a tool whose schemas are not read, `later` SQL that a function or a string runs, `view`
   * one whose columns cannot be told, `reference` a schema outside the files, `base` and `type` one
   * that no file defines, `deep` too much nesting, `link` a link to a schema elsewhere; the others are
   * pieces nobody understood.
   */
  kind:
    | 'form'
    | 'later'
    | 'view'
    | 'reference'
    | 'base'
    | 'type'
    | 'deep'
    | 'link'
    | 'statement'
    | 'change'
    | 'line'
    | 'column';
  /** The tool, table, class or type it is about. */
  name?: string;
  /** The same in English words. Never holds text of the file except such names. */
  what: string;
}

/** Attach a comment that only the classifier sees. */
export function withComment(field: SchemaField, comment: string | undefined): SchemaField {
  if (comment !== undefined && comment.trim().length > 0)
    Object.defineProperty(field, 'comment', { value: comment, enumerable: false });
  return field;
}

/** Why a field was classified. Holds words of identifiers only, never a comment or a value. */
export interface Reason {
  by: 'name' | 'format' | 'type' | 'comment' | 'decision';
  /** The words of the name (or the type, or the format) that decided. */
  words: string[];
  /** An ambiguous name was settled by the table name or by the other fields of the table. */
  context?: 'table' | 'fields';
  /** What speaks against it. Such a match is usually a question, not a finding. */
  doubts?: string[];
}

export interface Classification {
  category: string;
  /** Id of the rule that matched, or `override` when set in stonekeep.config.json. */
  rule: string;
  /** Heuristic confidence in [0, 1]. */
  confidence: number;
  reason?: Reason;
}

/**
 * A field that is no finding and no "not personal data" either: a person has to look. It is listed
 * apart, is not written to the data map and never blocks `check`.
 */
export interface FieldToCheck {
  id: string;
  entity: string;
  field: string;
  /** `retyped`: settled by a person when the column could hold less. */
  why: 'free_text' | 'unclear' | 'unrecognised' | 'retyped';
  /** What it may be, when the name gives a hint. */
  category?: string;
  source: SourceKind;
  location: Location;
}

/**
 * A table in which nothing speaks of people. That is no answer: somebody has to say once that it holds
 * no personal data, for the columns it has then.
 */
export interface TableToAssess {
  /** As in the ids of its fields: `app.zlecenia`. */
  table: string;
  /** Columns nobody has decided about, without keys and bookkeeping. */
  columns: string[];
  location: Location;
  /** Columns that another statement added (`ALTER TABLE … ADD COLUMN` of a later migration), and where. */
  added?: Record<string, Location> | undefined;
}

/**
 * What a scan passed over on its own, by the structure and not by a decision. It needs no answer; the
 * reader can object. `things`: goods or a list of codes. `order`: columns that only keep the rows in
 * order. `keys`: a table that has no other columns. `record`: in a table about people, columns that say how
 * much, how many, when or of which kind. They are data of that person like the rest of the row, for a copy
 * and for a deletion; they are only not asked about one by one.
 */
export interface PassedOver {
  table: string;
  as: 'things' | 'order' | 'keys' | 'record';
  columns: string[];
}

/** One entry in stonekeep-datamap.json. */
export interface DataMapField extends Omit<Classification, 'reason'> {
  /** Stable identifier: `<entity>.<field>`, with the schema and the data source where needed. */
  id: string;
  entity: string;
  field: string;
  schema?: string | undefined;
  dataSource?: string | undefined;
  source: SourceKind;
  location: Location;
}

export interface DataMap {
  /** 2 when something in it needs more than `<entity>.<field>`; otherwise 1, as in 0.9.0. */
  version: 1 | 2;
  organization?: string | undefined;
  project?: string | undefined;
  fields: DataMapField[];
  /** Columns that a person settled as not personal, with how much they could hold then. */
  settled?: Readonly<Record<string, Openness>> | undefined;
  /** Fields that a person gave the decisions of an earlier name, by their id of today. */
  renamed?: Readonly<Record<string, RenamedField>> | undefined;
  /**
   * Written by a scan that did not read or judge every schema file: fields may be missing, and fields of
   * the map before it that this scan could not confirm were kept. A complete scan writes no such mark.
   */
  incomplete?: true | undefined;
}

export interface RenamedField {
  from: string;
  /** YYYY-MM-DD */
  on: string;
}

/**
 * How much a column can hold. `closed`: a number, a date, a flag, a key or a fixed list. `short`: a text
 * of at most 50 characters, a code rather than a sentence. `text`: whatever somebody types. `any`: JSON,
 * XML, bytes or a list of texts. `address`: an IP or MAC address or a point on a map, which say something
 * about a person by themselves.
 */
export const OPENNESS = ['closed', 'short', 'text', 'any', 'address'] as const;
export type Openness = (typeof OPENNESS)[number];

/** A column that a decision or a marker settled as holding nothing personal. */
export interface SettledColumn extends Omit<FieldToCheck, 'why' | 'category'> {
  schema?: string | undefined;
  dataSource?: string | undefined;
  holds: Openness;
}
