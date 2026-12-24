import { relative, sep } from 'node:path';
import type { ResolvedConfig } from './config.js';
import { refuseForeignMap, reopened } from './datamap.js';
import { identityKey, matchMap, type AmbiguousId, type FieldIdentity } from './identity.js';
import { scan, type ScanLimits } from './scanner.js';
import type {
  DataMap,
  DataMapField,
  FieldToCheck,
  NotChecked,
  Reason,
  PassedOver,
  SettledColumn,
  TableToAssess,
} from './types.js';

export interface CategoryChange {
  id: string;
  mapped: string;
  detected: string;
  field: DataMapField;
}

export interface CheckResult {
  /**
   * True when no unmapped PII was found, every schema source could be read (unless
   * `allowIncomplete`), and, in strict mode, there is no drift.
   */
  ok: boolean;
  /** The map, when a scan that did not read every schema file wrote it: it may lack fields. */
  mapIncomplete?: string | undefined;
  /** PII fields in the code that are neither in the datamap nor in config overrides. Blocking. */
  unmapped: DataMapField[];
  /** Datamap entries that no longer exist in the code. Warning (blocking with `strict`). */
  stale: DataMapField[];
  /** Fields whose detected category differs from the datamap. Warning (blocking with `strict`). */
  changed: CategoryChange[];
  /** Total PII fields detected in the current code. */
  detected: number;
  filesScanned: number;
  /** No schema was read, so nothing was checked. `ok` is false, also with `allowIncomplete`. */
  nothingRead?: true;
  warnings: string[];
  /**
   * Schema sources that could not be read or parsed. Blocking unless `allowIncomplete`: a check
   * that skipped part of the schema cannot say that all personal data is mapped.
   */
  incomplete: string[];
  /** Why each detected field was reported, by its id. */
  reasons: Record<string, Reason>;
  /** Fields a person has to look at (free text, unknown names). Never blocking. */
  toCheck: FieldToCheck[];
  /** Tables nobody has assessed yet. Never blocking, always counted. */
  notAssessed: TableToAssess[];
  /** As in `ScanResult`. */
  passedOver: PassedOver[];
  settled: SettledColumn[];
  /** As in `ScanResult`: every column that was read. */
  identities: FieldIdentity[];
  /** Places that were seen and not read, without a known loss. Never blocking. */
  notChecked: NotChecked[];
  /**
   * Old entries and decisions that fit several fields. Those fields count as unmapped until a
   * person says which one was meant.
   */
  ambiguous: AmbiguousId[];
  /** Entries of the map that fit one field under a shorter name than it has now. They still count. */
  oldNames: number;
}

/** How many entries of `map` have an older, shorter name than the field they stand for. */
export function oldNames(map: DataMap, identities: readonly FieldIdentity[]): number {
  const now = new Map(identities.map((f) => [identityKey(f), f.id]));
  return [...matchMap(map, identities).entryOf].filter(
    ([key, e]) => (now.get(key) ?? e.id) !== e.id,
  ).length;
}

export interface CheckOptions {
  /** Treat stale entries and category changes as failures too. */
  strict?: boolean;
  /** Pass even when some schema sources could not be read. They are still listed. */
  allowIncomplete?: boolean;
  /** See `scan`. */
  limits?: ScanLimits;
}

/** Compare the current code against a committed datamap. */
export function check(
  config: ResolvedConfig,
  datamap: DataMap,
  options: CheckOptions = {},
): CheckResult {
  refuseForeignMap(datamap, config, config.datamapPath);
  const current = scan(config, options.limits, datamap);
  const { entryOf, ambiguous } = matchMap(datamap, current.identities);

  const unmapped = current.fields.filter(
    // a category that a person set counts as mapped
    (f) => !entryOf.has(identityKey(f)) && f.rule !== 'override',
  );
  // An entry whose source could not be read is not known to be gone: do not call it stale.
  const known = new Set(current.fields.map((f) => entryOf.get(identityKey(f))));
  // a question is no reason to call the entry of an earlier decision out of date
  const asked = new Set(current.toCheck.map((f) => f.id));
  const open = new Set(ambiguous.map((a) => a.id));
  const places = new Map([...entryOf].map(([key, entry]) => [entry, key]));
  const keyOfAsked = new Set(
    current.identities.filter((f) => asked.has(f.id)).map((f) => identityKey(f)),
  );
  const stale =
    current.incomplete.length > 0
      ? []
      : datamap.fields.filter(
          (f) => !known.has(f) && !open.has(f.id) && !keyOfAsked.has(places.get(f) ?? ''),
        );
  const changed: CategoryChange[] = [];
  for (const f of current.fields) {
    const mapped = entryOf.get(identityKey(f));
    if (mapped && mapped.category !== f.category) {
      changed.push({ id: f.id, mapped: mapped.category, detected: f.category, field: f });
    }
  }

  const drift = stale.length > 0 || changed.length > 0;
  const partial = current.incomplete.length > 0 && options.allowIncomplete !== true;
  return {
    ok:
      unmapped.length === 0 &&
      !partial &&
      current.nothingRead !== true &&
      !(options.strict === true && drift),
    unmapped,
    stale,
    changed,
    detected: current.fields.length,
    filesScanned: current.filesScanned,
    ...(datamap.incomplete === true && {
      mapIncomplete: relative(config.root, config.datamapPath).split(sep).join('/'),
    }),
    ...(current.nothingRead ? { nothingRead: true } : {}),
    warnings: current.warnings,
    incomplete: current.incomplete,
    reasons: current.reasons,
    toCheck: [...current.toCheck, ...reopened(datamap, current.settled)],
    notAssessed: current.notAssessed,
    passedOver: current.passedOver,
    settled: current.settled,
    identities: current.identities,
    notChecked: current.notChecked,
    ambiguous: [...ambiguous, ...current.ambiguous],
    oldNames: oldNames(datamap, current.identities),
  };
}
