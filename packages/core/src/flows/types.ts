/**
 * Where a personal-data field goes inside one function of a TypeScript project.
 *
 * A narrow, optional, local reading of the syntax tree: from a property of a known model object to
 * `console`/a logger or to one configured HTTP client. Nothing is executed. A finding is a question
 * for a review, never proof of a leak.
 *
 * No literal, URL, query parameter, payload, source line or environment value is kept anywhere in
 * these types: only identifiers, locations and fixed codes.
 */
import type { Location } from '../types.js';

/** Why an expression is believed to be an object of a mapped entity. */
export type BindingBasis =
  /** A declared type annotation that resolves to the mapped class or interface in this file. */
  | 'type_annotation'
  /** The user listed the type or function in the configuration. */
  | 'configuration';

export interface FlowSource {
  /** Data map id, e.g. `users.email`. */
  fieldId: string;
  category: string;
  basis: BindingBasis;
  /** Where the property is read. */
  location: Location;
}

export type SinkKind = 'console' | 'logger' | 'http';

/** Who can see it. `unknown`: the target is computed at run time. */
export type RecipientCategory =
  /** Process output or a log file of this application. */
  | 'application_log'
  /** The HTTP target is named in the configuration as one's own system. */
  | 'own_service'
  /** The HTTP target is named in the configuration as another company. */
  | 'external_service'
  | 'unknown';

export interface FlowSink {
  kind: SinkKind;
  recipient: RecipientCategory;
  /** Name given in the configuration, e.g. `kurier`. Never taken from a URL in the code. */
  recipientName?: string | undefined;
  location: Location;
}

/** How the value travelled between source and sink, oldest first. Codes only. */
export type FlowStep =
  'alias' | 'destructuring' | 'object_property' | 'spread' | 'template' | 'argument';

export type FlowCertainty =
  /** Every step was followed in the syntax tree. */
  | 'followed'
  /** An opaque call, a dynamic key or target, or a mask that could not be judged lies in between. */
  | 'uncertain';

export const FLOW_LIMITS = [
  'opaque_call',
  'dynamic_target',
  'dynamic_key',
  'whole_object',
  /** The value is in a list, a map or a larger text, and it is not known if this part holds it. */
  'container_element',
  /** The object may have been changed in place after the field was bound, e.g. by `clean(user)`. */
  'changed_in_place',
  'possibly_masked',
  'crosses_function',
] as const;
export type FlowLimit = (typeof FLOW_LIMITS)[number];

export interface FlowFinding {
  source: FlowSource;
  steps: readonly FlowStep[];
  sink: FlowSink;
  certainty: FlowCertainty;
  limits: readonly FlowLimit[];
  /**
   * Functions that got the object before, when `changed_in_place` comes only from such calls.
   * Names from the code, never a key in brackets.
   */
  changedBy?: readonly string[] | undefined;
}

/** `stonekeep.config.json`, section `flows`. Without it the analysis does not run. */
export interface FlowConfig {
  /** Type name -> entity of the data map, when the names differ. */
  models: Readonly<Record<string, string>>;
  /** Names of logger objects besides `console`, e.g. `logger`. */
  loggers: readonly string[];
  /** The one HTTP client: an identifier such as `axios` or `fetch`, and its known targets. */
  http?:
    | {
        client: string;
        /** Identifier or constant that stands for a target -> who it is. */
        targets: Readonly<
          Record<string, { name: string; kind: 'own_service' | 'external_service' }>
        >;
      }
    | undefined;
}

/**
 * `flows.modelModules` and the code do not fit together, so fields of a mapped type may have been
 * missed. Holds names and paths from the configuration and module names of imports, nothing else.
 */
export type FlowConfigWarning =
  /** An entry that no import and no file with this type matches: a typing error, or out of date. */
  | { code: 'module_entry_unused'; type: string; entry: string; suggestions: string[] }
  /** An import of a type of this name that no entry matches. `suggestions`: what to add. */
  | { code: 'import_not_matched'; type: string; location: Location; suggestions: string[] };

export interface FlowAnalysis {
  version: 1;
  findings: FlowFinding[];
  filesAnalysed: number;
  /** Files that could not be parsed, by path. Their flows are unknown, not absent. */
  incomplete: string[];
  /** Present only when there is something to correct; the analysis is then not complete. */
  warnings?: FlowConfigWarning[];
}
