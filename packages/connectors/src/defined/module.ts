/**
 * Everything about one described service in one file: the description, what it takes for granted, what
 * the contract check can show, and how a project that uses the service is recognised.
 */
import type { Verdict } from '../assumptions.js';
import type { ServiceDefinitionInput } from './schema.js';

export type AssumptionRow = [
  id: string,
  verdict: Verdict,
  source: string,
  text: string,
  note?: string,
];

/** How `init` sees that a project uses the service. Names only: no value of a variable is read. */
export interface ServiceSigns {
  npm?: readonly string[];
  composer?: readonly string[];
  /** Host names as they stand in code or configuration, e.g. `api.brevo.com`. */
  hosts?: readonly string[];
  /** Names of environment variables that such a project usually has. */
  env?: readonly string[];
}

export interface ServiceModule {
  definition: ServiceDefinitionInput;
  /** The day the pages in `assumptions` were read, YYYY-MM-DD. */
  readOn: string;
  /** At least six rows; `not_documented` needs the note that says what keeps a wrong guess harmless. */
  assumptions: readonly AssumptionRow[];
  /** Ids of `assumptions` whose claim was seen in the literal text of the page or specification. */
  raw: readonly string[];
  /**
   * Ids of assumptions that the reading contract check can show: `key` when the key check answers,
   * `account` when the account call names an id, `nothing` when a search for nobody ends as documented.
   */
  marks: { key: readonly string[]; account: readonly string[]; nothing: readonly string[] };
  signs: ServiceSigns;
}
