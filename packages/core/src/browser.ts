/**
 * The scan for a web page: the same `scan` and `check` as in the CLI, on files that a person picked.
 *
 * Entry point of a bundle only (`packages/site/podglad/buduj.mjs`), not an export of the package: the
 * bundler replaces `node:fs` by a disk in memory, which `fill` sets. Run in Node it would look at the
 * real disk. Nothing here knows about the page, so a difference from the CLI can only come from the
 * files that were handed over.
 */
import { check } from './check.js';
import { loadConfig } from './config.js';
import { createDataMap, readDataMap, serializeDataMap, settledTypes } from './datamap.js';
import { ambiguousText } from './identity.js';
import { scan } from './scanner.js';
import type {
  DataMapField,
  FieldToCheck,
  NotChecked,
  PassedOver,
  Reason,
  TableToAssess,
} from './types.js';

export { DEFAULT_EXCLUDED_DIRS } from './files.js';
export { MAX_FILE_BYTES } from './scanner.js';

export interface PickedFile {
  /** POSIX path relative to the folder that was picked. */
  path: string;
  bytes: Uint8Array;
}

export interface Analysis {
  fields: DataMapField[];
  /** Why each of them was found, by id. */
  reasons: Record<string, Reason>;
  /** Fields nobody can judge by their name: a person has to look. */
  toCheck: FieldToCheck[];
  /** Tables in which nothing speaks of people and nobody has said so. */
  notAssessed: TableToAssess[];
  /** Tables and columns passed over by their structure. */
  passedOver: PassedOver[];
  /** Places that were seen and not read. */
  notChecked: NotChecked[];
  /** All the other fields. The scan asks nothing about them, which does not make them harmless. */
  others: string[];
  filesScanned: number;
  schemaFieldCount: number;
  /** No table and no model was found. Not the same as "no personal data". */
  nothingRead: boolean;
  /** Schema files that could not be read (English, as the CLI prints them). */
  incomplete: string[];
  /** English, as the CLI prints them, except the ones about an unclear old name: those are Polish. */
  warnings: string[];
  /** Compared with the `stonekeep-datamap.json` among the files. Missing: there was none. */
  changes?: {
    added: DataMapField[];
    gone: DataMapField[];
    recategorised: { id: string; before: string; after: string }[];
  };
  /** The result as a data map file. */
  dataMap: string;
}

const ROOT = '/projekt';

export function analyse(
  fill: (root: string, files: readonly PickedFile[]) => void,
  files: readonly PickedFile[],
): Analysis {
  fill(ROOT, files);
  const config = loadConfig(ROOT);
  const result = scan(config);
  const known = new Set([...result.fields, ...result.toCheck].map((f) => f.id));
  const saved = files.some((f) => `${ROOT}/${f.path}` === config.datamapPath.replace(/\\/g, '/'));
  const compared = saved ? check(config, readDataMap(config.datamapPath)) : undefined;
  return {
    fields: result.fields,
    reasons: result.reasons,
    toCheck: (compared ?? result).toCheck,
    notAssessed: result.notAssessed,
    passedOver: result.passedOver,
    notChecked: result.notChecked,
    others: [...new Set(result.identities.map((f) => f.id))].filter((id) => !known.has(id)),
    filesScanned: result.filesScanned,
    schemaFieldCount: result.schemaFieldCount,
    nothingRead: result.schemaFieldCount === 0,
    incomplete: result.incomplete,
    warnings: [...result.warnings, ...(compared ?? result).ambiguous.map(ambiguousText)],
    ...(compared
      ? {
          changes: {
            added: compared.unmapped,
            gone: compared.stale,
            recategorised: compared.changed.map((c) => ({
              id: c.id,
              before: c.mapped,
              after: c.detected,
            })),
          },
        }
      : {}),
    dataMap: serializeDataMap(createDataMap(result.fields, config, settledTypes(result.settled))),
  };
}
