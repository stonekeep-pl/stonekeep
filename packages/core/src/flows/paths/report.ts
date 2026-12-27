/**
 * The result of `stonekeep flows`, version 2. Other parts build on this shape (policies in a pull
 * request, reports), so within version 2 fields are only added. Described in packages/docs/flows.md.
 *
 * A finding is a possible path in the code. It is never a statement that a transfer happened.
 * No literal, URL, source line or environment value is kept: only names from the code, places and
 * fixed codes.
 */
import type { FlowConfigWarning } from '../types.js';
import type { PathSinkKind } from './apis.js';
import type { FieldBasis, StepKind, TransformKind } from './values.js';

export type { PathSinkKind } from './apis.js';
export type { FieldBasis, StepKind, TransformKind } from './values.js';

export interface PathLocation {
  file: string;
  line: number;
  column: number;
}

export type RecipientKind =
  /** A log of this application, whoever reads it. */
  | 'application_log'
  | 'ai_service'
  | 'analytics'
  | 'external_service'
  | 'own_service'
  | 'own_storage'
  | 'file'
  /** The address has a name in the code, but the configuration does not say who it is. */
  | 'unnamed'
  /** The address is computed or written out in the code. */
  | 'unknown';

export interface PathRecipient {
  name: string;
  /** For `constant_name`: the host, when the code itself gives the constant its value. */
  host?: string | undefined;
  /** `TEST ? 'https://a.example' : 'https://b.example'`: every host outside that the name can stand for. */
  hosts?: readonly string[] | undefined;
  /** The other addresses of the same call, when the code picks one of several: each can get the data. */
  others?: readonly PathRecipient[] | undefined;
  /** A constant of the configuration that leads to this known service now. */
  constant?: string | undefined;
  /** The name in the configuration that does not count here: see `hostsBefore` of `analysePaths`. */
  declared?: string | undefined;
  kind: RecipientKind;
  /** How the recipient is known. A URL is never guessed at and never shown. */
  basis:
    | 'configuration'
    | 'sdk'
    | 'known_endpoint'
    | 'constant_name'
    | 'api'
    /** The host is written in the code, inside a page or a text. */
    | 'written_address'
    /** A package that is on no list: only its name is known. */
    | 'package'
    /** A way out that the language brings along; the code does not say who is at its end. */
    | 'exit'
    | 'none';
}

export type PathCertainty =
  /** Every step was followed in the code. */
  | 'followed'
  /** Something in between could not be judged; `limits` says what. */
  | 'uncertain'
  /** The origin of the object or its fields are not known from the code: a person has to look. */
  | 'needs_review';

export const PATH_LIMITS = [
  'opaque_call',
  'whole_object',
  'unknown_fields',
  'origin_guessed',
  'dynamic_target',
  /** It was kept in several objects on its way, so it may be another value by now. */
  'many_objects',
  /** The way is so long that its middle is not in `path`. */
  'long_way',
] as const;
export type PathLimit = (typeof PATH_LIMITS)[number];

export interface PathFinding {
  /**
   * Identity of the path: organisation, project, entity, field, kind of sink, API and recipient.
   * No file, line or function name, so moving and renaming code does not change it, and the same
   * field in another project has another id.
   */
  id: string;
  /** `id` and the transformations. Another `variant` with the same `id`: masking came or went. */
  variant: string;
  /** In `uncalled` of the report: every place of it is in a function that nothing in the project calls. */
  uncalled?: true | undefined;
  /** Ids and variants this path had when they still followed the data map: decisions may name them. */
  former?: { id: string; variant: string }[] | undefined;
  kind: 'possible_path';
  source: {
    organization: string;
    project: string;
    entity: string;
    /** The model or the type as the code names it: the key for `flows.models`. */
    model?: string | undefined;
    /** `*`: the fields are not known from the code. */
    field: string;
    /**
     * Ids of all fields of the data map that `entity` and `field` can mean, as the map writes them. For
     * `*` every field of every such table. Empty when the map has none.
     */
    fieldIds: string[];
    /** The ids belong to more than one table, and the code does not say which one it is. */
    severalTables?: true | undefined;
    category: string;
    /** A column of the schema that nobody has assessed: what is in it is not known. */
    unassessed?: true | undefined;
    basis: FieldBasis;
    /** Rule that recognised the name, or the rule of the data map entry. */
    rule?: string | undefined;
    origin: string;
    schemaFile?: string | undefined;
    location: PathLocation;
  };
  /** From the read to the sink, oldest first. One example when there are several ways. */
  path: { step: StepKind; name?: string | undefined; location: PathLocation }[];
  /** Deletion is not here: a deleted field has no path. */
  transformations: { kind: TransformKind; via: string; location: PathLocation }[];
  sink: {
    kind: PathSinkKind;
    api: string;
    recipient: PathRecipient;
    /** Name of the function the call is in. */
    function: string;
    location: PathLocation;
  };
  /** Further places where the same field reaches the same recipient, with the same transformations. */
  alsoAt: PathLocation[];
  certainty: PathCertainty;
  limits: PathLimit[];
  /** Command that shows this finding again. */
  reproduce: string;
  /** Whether `--popraw` can prepare an edit. */
  fixable: boolean;
  /** The time was up before that was known. */
  fixUnchecked?: true | undefined;
}

export interface CoverageItem {
  /** Fixed code, see COVERAGE_TEXT in render.ts. */
  code: string;
  count: number;
  /** The first places, at most 20. */
  at: PathLocation[];
  /** How many places are not in `at`. */
  more?: number | undefined;
}

export interface PathCoverage {
  /** `py` is there only when the project has Python: a report of a project without it stays as it was. */
  files: { ts: number; js: number; php: number; py?: number | undefined };
  /** The project has no schema, so fields are known by their names and by the API of the shop. */
  dataMap?: 'none' | undefined;
  /**
   * Shops and frameworks the code is written for and that are not in it: a plugin analysed alone. Their
   * orders, customers and functions are known by name; their own code was not read.
   */
  knownLibraries?: string[] | undefined;
  /** Not read: syntax error, too large, generated, unreadable, out of time. */
  unread: {
    file: string;
    /** `link`: a symbolic link to a place outside the project, which is not followed. */
    reason: 'syntax' | 'too_large' | 'generated' | 'unreadable' | 'time' | 'too_deep' | 'link';
  }[];
  /** Source files in languages that are not analysed, by extension. */
  unsupported: { extension: string; files: number }[];
  /** Places where the provable chain ends. */
  gaps: CoverageItem[];
}

export interface PathComparison {
  base: string;
  /** Ids that the base does not have. */
  new: string[];
  /** Same field and recipient, but the value is no longer masked, hashed or encrypted the same way. */
  changed: { id: string; before: TransformKind[][]; after: TransformKind[][] }[];
  removed: PathFinding[];
  unchanged: string[];
  /** More places of a known path. */
  morePlaces: string[];
  /** The base had unread files, so "new" may be too long. */
  baseIncomplete: boolean;
}

export interface PathReport {
  version: 2;
  kind: 'possible_paths';
  scope: {
    organization: string;
    project: string;
    projectFrom: 'configuration' | 'package' | 'folder';
  };
  findings: PathFinding[];
  /**
   * Ways of fields that nobody has assessed, see `askApart`. They say nothing about personal data yet, so
   * they are no findings: no decision accepts them, no fix takes them away, and they stop no build.
   */
  questions?: PathFinding[] | undefined;
  /**
   * Ways that begin in a function nothing in the project calls: one that is neither exported nor named, or
   * a private method that its class never names. The code is there and the program does not come to it, so
   * they are no findings and are never dropped either.
   */
  uncalled?: PathFinding[] | undefined;
  coverage: PathCoverage;
  comparison?: PathComparison | undefined;
  decisions?:
    | {
        accepted: { id: string; variant: string; owner: string; until: string }[];
        /** Decisions that do not count, and why. */
        ignored: {
          id: string;
          /** `other_fields`: made for other fields of the data map than the path can mean now. */
          why:
            | 'other_scope'
            | 'expired'
            | 'no_such_path'
            | 'model_renamed'
            | 'other_variant'
            | 'other_fields';
        }[];
      }
    | undefined;
  warnings?: FlowConfigWarning[] | undefined;
}
