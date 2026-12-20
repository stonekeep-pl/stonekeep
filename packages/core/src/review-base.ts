/**
 * Loads the two versions that `reviewChanges` compares: the working tree, and a base that is either
 * a directory or a git commit. A commit is read with `git ls-tree` and `git show` only: nothing is
 * checked out, fetched or written.
 *
 * "The file was not there yet" and "this version cannot be read" are different answers. The first is
 * a project that starts with Stonekeep (`baseMapFound: false`). The second is an error: a review
 * against an empty base would look complete and say nothing true.
 *
 * A damaged file in the base is a third case. Nobody can correct an old commit, and an error would
 * stop the very pull request that repairs the file, so it becomes a warning and a finding.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  configSchema,
  type ResolvedConfig,
} from './config.js';
import { createDataMap, parseDataMap } from './datamap.js';
import { CONNECTOR_CONFIG_FILENAME } from './engine/config.js';
import { StonekeepError, errorMessage } from './errors.js';
import { fieldFinder, identityKey, matchMap } from './identity.js';
import { parseJsonText } from './json-text.js';
import { normalizeName } from './normalize.js';
import { POLICY_FILENAME, parsePolicy, policyFieldLines } from './policy.js';
import { DEFAULT_EXCLUDED_DIRS, listFiles } from './files.js';
import { parsePrisma } from './parsers/prisma.js';
import { parseSchemaDocument } from './parsers/schema.js';
import { parseSql } from './parsers/sql.js';
import { parseTypeOrm } from './parsers/typeorm.js';
import {
  printable,
  type HiddenField,
  type ReviewNote,
  type ReviewSnapshot,
  type ScanSetting,
} from './review-types.js';
import { ROPA_FILENAME } from './ropa.js';
import {
  compileRuleSet,
  formatZodError,
  loadDefaultRules,
  parseRulesFile,
  ruleSchema,
} from './rules.js';
import {
  MAX_FILE_BYTES,
  classifyFields,
  collectSchemaFields,
  decodeSource,
  scan,
} from './scanner.js';
import { compareStrings } from './text.js';
import { parseYamlText } from './yaml-text.js';
import type { DataMap, DataMapField, SchemaField } from './types.js';

/**
 * Pass a path only when the user named it. Relative paths start at the project directory of the
 * version that is read. The default data map path comes from `stonekeep.config.json` of the same
 * version, so a pull request that moves the map is still compared with the old place.
 */
export interface SnapshotPaths {
  datamapPath?: string | undefined;
  policyPath?: string | undefined;
  ropaPath?: string | undefined;
  connectorPath?: string | undefined;
  configPath?: string | undefined;
}

/** The part of the configuration that decides what a scan finds. */
type ScanRules = Pick<ResolvedConfig, 'minConfidence' | 'exclude' | 'overrides' | 'ruleSet'>;

export type BaseSource = SnapshotPaths &
  (
    | {
        /** Project directory in the working tree. It may be a subdirectory of the repository. */
        root: string;
        /** Branch, tag or commit, e.g. `origin/main`. */
        ref: string;
        /** The base branch today. Its policy is read to say which of its rules are newer. */
        tip?: string | undefined;
      }
    | { dir: string }
  );

export interface BaseSnapshot extends ReviewSnapshot {
  /** False when that version had no data map: the map is empty and every field looks new. */
  baseMapFound: boolean;
  /** Full commit id, when the base was read from git. */
  commit?: string | undefined;
  /** Project directory inside the repository with `/`, empty for the top. Git only. */
  repositoryPath?: string | undefined;
  /** Rules that `tip` blocks and this version does not. */
  newerRules?: readonly string[] | undefined;
  scanRules: ScanRules;
  /** Text of a project file in this version, or undefined when there is none. */
  readFile(path: string): string | undefined;
  /** Project files of this version that contain the `stonekeep-ignore` marker. */
  markedFiles(): string[];
}

/** What the head is compared with, to find the fields that its settings hide. */
export interface ReviewAgainst {
  base: BaseSnapshot;
  config: ResolvedConfig;
}

/** One version of the project files. */
interface Version {
  /** The file, or undefined when this version does not have it. */
  bytes(path: string): Buffer | undefined;
  /** How error messages name the file. */
  label(path: string): string;
  /** Project files that contain the text, as paths relative to the project. */
  containing(text: string): string[];
  /** Absolute path of a file that is not in the repository, so it has no versions. */
  outside(path: string): string | undefined;
}

/** Load the current version. The data map and every path given explicitly must exist. */
export function loadSnapshot(
  rootDir: string,
  paths: SnapshotPaths = {},
  against?: ReviewAgainst,
): ReviewSnapshot {
  const version = directoryVersion(rootDir);
  for (const path of [paths.policyPath, paths.ropaPath, paths.connectorPath, paths.configPath]) {
    // A mistyped path must not switch off the rules.
    if (path !== undefined && !version.bytes(path)) {
      throw new StonekeepError('CONFIG', `File not found: ${version.label(path)}`);
    }
  }
  const { mapFound, mapPath, snapshot } = readSnapshot(version, paths);
  if (!mapFound) {
    throw new StonekeepError(
      'DATAMAP',
      `Datamap not found: ${version.label(mapPath)}\nRun \`stonekeep scan\` and commit the generated file first.`,
    );
  }
  refuseRepeatedIds(snapshot.map, version.label(mapPath));
  const files = snapshot.files && {
    ...snapshot.files,
    config: shownPath(resolve(rootDir), snapshot.files.config, against?.base.repositoryPath),
  };

  const notes: ReviewNote[] = [];
  const scanned = against && scan(against.config);
  const found = scanned?.fields ?? [];
  const { entryOf } = matchMap(snapshot.map, scanned?.identities ?? []);
  // Wider than `check`, which is content with a field that only has an override.
  const unlisted = found.filter((f) => !entryOf.has(identityKey(f))).map((f) => f.id);
  if (unlisted.length > 0) notes.push({ code: 'map-outdated', items: unlisted });
  const nextToMap = join(dirname(version.label(mapPath)), POLICY_FILENAME);
  if (!snapshot.policy && nextToMap !== version.label(POLICY_FILENAME) && existsSync(nextToMap)) {
    notes.push({ code: 'policy-misplaced', items: [toPosix(relative(rootDir, nextToMap))] });
  }
  const newer = (against?.base.newerRules ?? []).filter(
    (rule) => !snapshot.policy?.blocking.some((r) => r === rule),
  );
  if (newer.length > 0) notes.push({ code: 'rules-newer', items: newer });
  return {
    ...snapshot,
    files,
    ...(against && { hidden: hiddenFields(version, snapshot, found, against) }),
    ...(notes.length > 0 && { notes }),
  };
}

/** Load the version to compare with. Missing files are normal there, an unreadable version is not. */
export function loadBaseSnapshot(source: BaseSource): BaseSnapshot {
  if ('dir' in source) return readBase(directoryVersion(source.dir, 'inside'), source);

  const repo = openCommit(source.root, source.ref);
  const inProject = (path: string | undefined): string | undefined =>
    path !== undefined && isAbsolute(path) ? relative(resolve(source.root), path) : path;
  const paths: SnapshotPaths = {
    datamapPath: inProject(source.datamapPath),
    policyPath: inProject(source.policyPath),
    ropaPath: inProject(source.ropaPath),
    connectorPath: inProject(source.connectorPath),
    configPath: inProject(source.configPath),
  };
  const found = locateBaseMap(repo, source.root, paths);
  const matched = readBase(found.version, { ...paths, datamapPath: found.mapPath }, found.notes);
  const base: BaseSnapshot = {
    ...withRulesOf(repo, found.policies ?? [], matched),
    ...(found.unmatched && { unmatched: toPosix(found.mapPath) }),
  };
  const newerRules = source.tip === undefined ? [] : rulesAddedSince(base, repo, source.tip, paths);
  return {
    ...base,
    commit: repo.commit,
    repositoryPath: toPosix(relative(repo.repository, repo.root)),
    ...(newerRules.length > 0 && { newerRules }),
  };
}

function readBase(
  version: Version,
  paths: SnapshotPaths,
  found: readonly ReviewNote[] = [],
): BaseSnapshot {
  const unreadable: string[] = [];
  const { mapFound, snapshot, scanRules } = readSnapshot(version, paths, unreadable);
  const notes = [...found];
  if (unreadable.length > 0) notes.push({ code: 'base-unreadable', items: unreadable });
  return {
    ...snapshot,
    baseMapFound: mapFound,
    scanRules,
    // a damaged schema file in the base only means that its markers are not known
    readFile: (path) => readFile(version, path, (text) => text, []),
    markedFiles: () => version.containing(MARKER),
    ...(unreadable.length > 0 && { unreadable }),
    ...(notes.length > 0 && { notes }),
  };
}

/**
 * Where the base keeps the map. A pull request that moves the map or the whole project must not
 * look like a project without a history: that would also lose the policy it has to follow. Only a
 * map whose old place is empty now counts as moved, because in a repository with several projects
 * the other maps belong to the others.
 *
 * When that does not give one answer, the project is `unmatched` and the rules of all policies in the
 * base apply: an old map that was left behind looks exactly like another project. With one moved map
 * they apply too, because the map that is gone can be somebody else's. A policy that was already accepted in
 * this directory settles it, so a new project starts with a pull request that adds its policy.
 */
function locateBaseMap(
  repo: Commit,
  rootDir: string,
  paths: SnapshotPaths,
): {
  version: Version;
  mapPath: string;
  notes: ReviewNote[];
  policies?: string[];
  unmatched?: boolean;
} {
  const version = repo.at(repo.root);
  const configured = readSettings(version, paths.configPath, []).datamap;
  const mapPath = paths.datamapPath ?? configured;
  if (paths.datamapPath !== undefined && version.outside(mapPath) !== undefined) {
    // A person keeps the map next to the repository. It has no earlier version there, and the map of
    // today would hide what is new, so the base counts as one without a map.
    const bytes = (path: string): Buffer | undefined =>
      path === mapPath ? undefined : version.bytes(path);
    return { version: { ...version, bytes }, mapPath, notes: [] };
  }
  if (version.bytes(mapPath)) return { version, mapPath, notes: [] };

  if (!existsSync(resolve(repo.root, configured)) && version.bytes(configured)) {
    const notes: ReviewNote[] = [{ code: 'base-map-moved', items: [toPosix(configured)] }];
    return { version, mapPath: configured, notes };
  }

  const current = readSettings(directoryVersion(rootDir), paths.configPath, []).datamap;
  const names = [...new Set([mapPath, current, DEFAULT_DATAMAP_FILENAME].map(toPosix))];
  const skipped = new Set(DEFAULT_EXCLUDED_DIRS);
  const own = repo.files().filter((file) => !file.split('/').some((part) => skipped.has(part)));
  const maps = own.flatMap((file) => {
    const name = names.find((n) => file === n || file.endsWith(`/${n}`));
    return name === undefined ? [] : [{ file, name }];
  });
  const gone = maps.filter(({ file }) => !existsSync(join(repo.repository, file)));
  const policies = own.filter((file) => posix.basename(file) === POLICY_FILENAME);
  const [moved] = gone;
  if (gone.length === 1 && moved) {
    const project = join(repo.repository, moved.file.slice(0, -moved.name.length));
    return {
      version: repo.at(project),
      mapPath: moved.name,
      notes: [{ code: 'base-map-moved', items: [moved.file] }],
      policies: policies.filter(
        (file) => file !== toPosix(relative(repo.repository, join(project, POLICY_FILENAME))),
      ),
    };
  }
  const others = [...maps.map((m) => m.file), ...policies].sort(compareStrings);
  if (others.length === 0 || version.bytes(paths.policyPath ?? POLICY_FILENAME)) {
    return { version, mapPath, notes: [] };
  }
  return {
    version,
    mapPath,
    notes: [{ code: 'base-map-elsewhere', items: others }],
    policies,
    unmatched: true,
  };
}

/** Adds the blocking rules of other policies. Their decisions about fields are not carried over. */
function withRulesOf(repo: Commit, files: readonly string[], base: BaseSnapshot): BaseSnapshot {
  const top = repo.at(repo.repository);
  const damaged: string[] = [];
  const rules = files.flatMap((file) => readFile(top, file, parsePolicy, damaged)?.blocking ?? []);
  const own = new Set(base.policy?.blocking);
  const adopted = [...new Set(rules)].filter((rule) => !own.has(rule));
  const notes: ReviewNote[] = [
    ...(base.notes ?? []),
    ...(adopted.length > 0 && base.baseMapFound
      ? [{ code: 'base-rules-adopted' as const, items: files }]
      : []),
    ...(damaged.length > 0 ? [{ code: 'base-unreadable' as const, items: damaged }] : []),
  ];
  return {
    ...base,
    ...(adopted.length > 0 && { adoptedBlocking: adopted }),
    ...(notes.length > 0 && { notes }),
  };
}

/**
 * Path of a settings file for reports: relative to the project, and never above the repository. A
 * report must not carry a path of the machine it was made on, and CI could not resolve one anyway.
 */
function shownPath(root: string, path: string, repositoryPath = ''): string {
  const rel = toPosix(isAbsolute(path) ? relative(root, path) : path);
  const top = posix.join('/', 'x', repositoryPath);
  const inside = !isAbsolute(rel) && posix.join(top, rel).startsWith('/x/');
  return inside ? rel : CONFIG_FILENAME;
}

/** A damaged policy on the base branch is not this pull request's problem, so it adds nothing. */
function rulesAddedSince(
  base: ReviewSnapshot,
  repo: Commit,
  tip: string,
  paths: SnapshotPaths,
): string[] {
  const version = openCommit(repo.root, tip).at(repo.root);
  const policy = readFile(version, paths.policyPath ?? POLICY_FILENAME, parsePolicy, []);
  const known = new Set(base.policy?.blocking);
  return (policy?.blocking ?? []).filter((rule) => !known.has(rule));
}

/** Parse one file. With `unreadable` a damaged file is listed there, without it is an error. */
function readFile<T>(
  version: Version,
  path: string,
  parse: (text: string, source: string) => T,
  unreadable?: string[],
): T | undefined {
  try {
    const bytes = version.bytes(path);
    return bytes && parse(decode(bytes, version.label(path)), version.label(path));
  } catch (error) {
    // IO means that the version itself cannot be read: that is never only a warning.
    if (!unreadable || !(error instanceof StonekeepError) || error.code === 'IO') throw error;
    unreadable.push(toPosix(path));
    return undefined;
  }
}

function readSnapshot(
  version: Version,
  paths: SnapshotPaths,
  unreadable?: string[],
): { mapFound: boolean; mapPath: string; snapshot: ReviewSnapshot; scanRules: ScanRules } {
  const settings = readSettings(version, paths.configPath, unreadable);
  const mapPath = paths.datamapPath ?? settings.datamap;
  const mapBytes = version.bytes(mapPath);
  const map =
    readFile(version, mapPath, parseMap, unreadable) ??
    createDataMap(readableEntries(mapBytes?.toString('utf8') ?? ''));

  const policyPath = paths.policyPath ?? POLICY_FILENAME;
  const connectorPath = paths.connectorPath ?? CONNECTOR_CONFIG_FILENAME;
  const policy = readFile(version, policyPath, parsePolicy, unreadable);
  const activities = readFile(version, paths.ropaPath ?? ROPA_FILENAME, activityIds, unreadable);
  const recipients = readFile(
    version,
    connectorPath,
    (text, source) => connectorRecipients(text, source, map),
    unreadable,
  );
  const snapshot: ReviewSnapshot = {
    map,
    ...(policy && { policy }),
    ...(activities && { activities }),
    ...(recipients && { connectorRecipients: recipients }),
    settings: settings.entries,
    files: {
      policy: toPosix(policyPath),
      config: toPosix(paths.configPath ?? CONFIG_FILENAME),
      connector: toPosix(connectorPath),
    },
  };
  return { mapFound: mapBytes !== undefined, mapPath, snapshot, scanRules: settings.rules };
}

// ---------------------------------------------------------------------------
// Data map

function parseMap(text: string, source: string): DataMap {
  return parseDataMap(parseJson(text, 'DATAMAP', source), source);
}

/**
 * Entries of a damaged map that are whole, e.g. around the marks of a merge conflict. What is lost
 * shows up as a new field, so the damage can add a question and never hide one.
 */
function readableEntries(text: string): DataMapField[] {
  const entries = text.match(/\{[^{}]*"location"\s*:\s*\{[^{}]*\}[^{}]*\}/g) ?? [];
  return entries.flatMap((entry) => {
    try {
      return parseDataMap({ version: 2, fields: [JSON.parse(entry)] }, 'entry').fields;
    } catch {
      return [];
    }
  });
}

/** With two entries for one id nobody can say which of them was reviewed. */
function refuseRepeatedIds(map: DataMap, source: string): void {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { id } of map.fields) (seen.has(id) ? repeated : seen).add(id);
  if (repeated.size === 0) return;
  const shown = [...repeated].slice(0, 5).map((id) => `"${printable(id)}"`);
  throw new StonekeepError(
    'DATAMAP',
    `Datamap ${source} lists the same field more than once: ${shown.join(', ')}` +
      `${repeated.size > shown.length ? ` and ${repeated.size - shown.length} more` : ''}.\n` +
      'Run `stonekeep scan` to write it again; it has one entry per field.',
  );
}

// ---------------------------------------------------------------------------
// Settings

interface Settings {
  datamap: string;
  entries: Record<string, ScanSetting>;
  rules: ScanRules;
}

/** Same JSON for the same meaning: sorted keys, and no texts that only people read. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (key === 'description' || key === '$schema' || key === 'note') return undefined;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).sort(([a], [b]) => compareStrings(a, b)),
    );
  });
}

/**
 * A config outside the repository has no earlier version, so both sides read the same file. One that
 * the base does not have yet falls back to the default place, and then to the default values.
 */
function readSettings(
  version: Version,
  configPath: string | undefined,
  unreadable?: string[],
): Settings {
  const read = <T>(path: string, parse: (text: string, source: string) => T): T | undefined => {
    const external = version.outside(path);
    return external === undefined
      ? readFile(version, path, parse, unreadable)
      : readFile(directoryVersion(dirname(external)), external, parse, unreadable);
  };
  const exists = (path: string): boolean =>
    version.outside(path) !== undefined || version.bytes(path) !== undefined;
  const file = configPath !== undefined && exists(configPath) ? configPath : CONFIG_FILENAME;
  const parse = (text: string, source: string) =>
    pick(configSchema, parseJson(text, 'CONFIG', source), source);
  const config = read(file, parse) ?? configSchema.parse({});

  const named = config.rulesFile;
  // Settings of the repository name a file of this computer: it is no part of that version. Settings
  // that a person named are outside too, and then `loadConfig` has judged what they may name.
  const foreign =
    named !== undefined &&
    version.outside(named) !== undefined &&
    version.outside(file) === undefined;
  if (foreign) unreadable?.push(toPosix(named));
  const rulesPath = foreign ? undefined : named;
  const rulesFile =
    rulesPath === undefined
      ? undefined
      : read(rulesPath, (text, source) =>
          parseRulesFile(parseJson(text, 'CONFIG', source), source),
        );
  let ruleSet;
  try {
    ruleSet = compileRuleSet(rulesFile ?? loadDefaultRules(), config.extraRules);
  } catch (error) {
    if (!unreadable) throw error;
    unreadable.push(toPosix(file));
    ruleSet = compileRuleSet(loadDefaultRules());
  }

  const entries: [string, ScanSetting][] = [
    ['datamap', { digest: posix.normalize(toPosix(config.datamap)) }],
    [
      'minConfidence',
      { digest: String(config.minConfidence), shown: String(config.minConfidence) },
    ],
    ['exclude', { digest: canonical([...new Set(config.exclude)].sort(compareStrings)) }],
    ...(Object.keys(config.sources).length === 0
      ? []
      : [['sources', { digest: canonical(config.sources) }] as [string, ScanSetting]]),
    ...(rulesPath === undefined
      ? []
      : [['rulesFile', { digest: canonical(rulesFile ?? null) }] as [string, ScanSetting]]),
    ...config.extraRules.map((rule, i): [string, ScanSetting] => {
      const parsed = ruleSchema.safeParse(rule);
      return [
        `extraRules.${parsed.success ? parsed.data.id : String(i)}`,
        { digest: canonical(parsed.success ? parsed.data : rule) },
      ];
    }),
    ...Object.entries(config.overrides).map(([id, o]): [string, ScanSetting] => [
      `overrides.${id}`,
      { digest: canonical(o), shown: o.ignore === true ? 'ignore' : o.category },
    ]),
  ];
  return {
    datamap: config.datamap,
    entries: Object.fromEntries(entries),
    rules: {
      minConfidence: config.minConfidence,
      exclude: config.exclude,
      overrides: config.overrides,
      ruleSet,
    },
  };
}

const MARKER = 'stonekeep-ignore';

/** Same marker as in `scanner.ts`: on the line of the field, or alone in a comment above it. */
function hasMarker(text: string | undefined, line: number): boolean {
  const lines = text?.split(/\r?\n/) ?? [];
  return (
    /stonekeep-ignore/.test(lines[line - 1] ?? '') ||
    /^\s*(--|\/\/|#|\/\*|\*).*stonekeep-ignore/.test(lines[line - 2] ?? '')
  );
}

function parseOne(path: string, content: string): SchemaField[] {
  const file = { path, content };
  const lower = path.toLowerCase();
  try {
    if (lower.endsWith('.sql')) return parseSql([file]);
    if (lower.endsWith('.prisma')) return parsePrisma([file]);
    return lower.endsWith('ts') ? parseTypeOrm([file]) : parseSchemaDocument(file);
  } catch {
    return [];
  }
}

/**
 * Scans the current code with the settings of the base and returns what the current settings and
 * markers leave out. A marker that the base already had next to the same field was seen before,
 * also when the file has another name now.
 */
function hiddenFields(
  version: Version,
  head: ReviewSnapshot,
  found: readonly DataMapField[],
  { base, config }: ReviewAgainst,
): HiddenField[] {
  const asBefore: ResolvedConfig = { ...config, ...base.scanRules };
  const before = new Map(Object.entries(base.settings ?? {}));
  const after = new Map(Object.entries(head.settings ?? {}));
  // A new override makes `check` accept a field that the map does not list: that hides it too.
  const find = fieldFinder(found);
  const decided = new Set(
    [...new Set([...before.keys(), ...after.keys()])]
      .filter((key) => key.startsWith('overrides.'))
      .filter((key) => after.get(key)?.digest !== before.get(key)?.digest)
      .flatMap((key) => find(key.slice('overrides.'.length)).map((f) => f.id)),
  );
  const seen = found.filter((f) => !decided.has(f.id));
  const known = new Set([...head.map.fields, ...seen].map((f) => f.id));
  const left = classifyFields(collectSchemaFields(asBefore).fields, asBefore).filter(
    (f) => !known.has(f.id),
  );
  const lazily = (get: (path: string) => string | undefined) => {
    const cache = new Map<string, string | undefined>();
    return (path: string): string | undefined => {
      if (!cache.has(path)) cache.set(path, get(path));
      return cache.get(path);
    };
  };
  const now = lazily((path) => readFile(version, path, (text) => text, []));
  const earlier = lazily((path) => base.readFile(path));
  let markedFiles: string[] | undefined;
  const markedBefore = (): string[] => (markedFiles ??= base.markedFiles());
  return left.flatMap((field): HiddenField[] => {
    const { file, line } = field.location;
    if (!hasMarker(now(file), line)) return [{ field, by: 'settings' }];
    const marked = (path: string, text: string | undefined): boolean =>
      text !== undefined &&
      parseOne(path, text).some(
        (f) =>
          identityKey({ ...f, dataSource: field.dataSource }) === identityKey(field) &&
          hasMarker(text, f.location.line),
      );
    const old =
      marked(file, earlier(file)) ||
      // moved, not copied: the old place must not have it any more
      markedBefore().some((path) => marked(path, earlier(path)) && !marked(path, now(path)));
    return old ? [] : [{ field, by: 'marker' }];
  });
}

// ---------------------------------------------------------------------------
// File contents. Only the parts a review needs are checked, so an unrelated mistake in an old
// commit, which nobody can correct any more, does not stop every review against it.

function parseJson(text: string, code: 'CONFIG' | 'DATAMAP', source: string): unknown {
  try {
    return parseJsonText(text);
  } catch (error) {
    throw new StonekeepError(code, `Cannot parse ${source}: ${errorMessage(error)}`);
  }
}

function pick<T extends z.ZodTypeAny>(schema: T, raw: unknown, source: string): z.output<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError('CONFIG', `Invalid ${source}:\n${formatZodError(parsed.error)}`);
  }
  return parsed.data as z.output<T>;
}

function readYaml<T extends z.ZodTypeAny>(schema: T, text: string, source: string): z.output<T> {
  let raw: unknown;
  try {
    raw = parseYamlText(text);
  } catch (error) {
    throw new StonekeepError('CONFIG', `Cannot parse ${source}: ${errorMessage(error)}`);
  }
  return pick(schema, raw, source);
}

function activityIds(text: string, source: string): string[] {
  const schema = z.object({ activities: z.array(z.object({ id: z.string() })) });
  return readYaml(schema, text, source)
    .activities.map((a) => a.id)
    .sort(compareStrings);
}

const connectorPartSchema = z.object({
  subject: z.object({ table: z.string() }),
  saas: z
    .array(
      z.object({
        type: z.string(),
        name: z.string().optional(),
        apiBase: z.string().optional(),
        domain: z.string().optional(),
        environment: z.string().optional(),
        identity: z.record(z.object({ column: z.string() })).default({}),
      }),
    )
    .default([]),
});

/**
 * Servers that a connector uses without `apiBase`, as in `packages/connectors/src/plugins`. The
 * first one is the default. Leaving the sandbox means that real data starts to flow.
 */
const KNOWN_HOSTS: Readonly<Record<string, { default: string; production?: string }>> = {
  stripe: { default: 'api.stripe.com' },
  payu: { default: 'secure.snd.payu.com', production: 'secure.payu.com' },
  przelewy24: { default: 'sandbox.przelewy24.pl', production: 'secure.przelewy24.pl' },
};

/** The host only: an address can carry a user name, a password or a key. */
function hostOf(apiBase: string): string {
  try {
    return new URL(apiBase).host || 'invalid address';
  } catch {
    return 'invalid address';
  }
}

/**
 * A connector looks a person up by the columns in `identity`, so the service receives their values.
 * The recipient is the type, the name and the address together: `stripe (stripe-eu) [host]`. The
 * type alone would hide a second account and a copy of the data that goes to somebody else's server.
 */
function connectorRecipients(text: string, source: string, map: DataMap): Record<string, string[]> {
  const { subject, saas } = readYaml(connectorPartSchema, text, source);
  const found = new Map<string, Set<string>>();
  const count = new Map<string, number>();
  for (const { type, name, apiBase, domain, environment, identity } of saas) {
    const known = new Map(Object.entries(KNOWN_HOSTS)).get(type);
    const address =
      apiBase !== undefined
        ? hostOf(apiBase)
        : (domain?.toLowerCase() ?? (environment === 'production' ? known?.production : undefined));
    const host = address === known?.default ? undefined : address;
    const label =
      (name === undefined || name === type ? type : `${type} (${name})`) +
      (host === undefined ? '' : ` [${host}]`);
    const n = (count.get(label) ?? 0) + 1;
    count.set(label, n);
    const recipient = n === 1 ? label : `${label} #${n}`;
    const columns = Object.values(identity);
    // It names no column, and it is still a company that the project sends something to.
    if (columns.length === 0) found.set(`connector:${recipient}`, new Set([recipient]));
    for (const { column } of columns) {
      for (const id of fieldIdsOf(subject.table, column, map)) {
        found.set(id, (found.get(id) ?? new Set()).add(recipient));
      }
    }
  }
  return Object.fromEntries(
    [...found]
      .sort(([a], [b]) => compareStrings(a, b))
      .map(([id, names]) => [id, [...names].sort(compareStrings)]),
  );
}

/**
 * The config names a database column, the map can name an ORM model: `users.email` is `User.email`
 * there. Same matching as in `engine/pii.ts`. A column the map does not know keeps its own name.
 */
function fieldIdsOf(table: string, column: string, map: DataMap): string[] {
  const exact = `${table}.${column}`;
  if (map.fields.some((f) => f.id === exact)) return [exact];
  const t = normalizeName(table);
  const c = normalizeName(column);
  const ids = map.fields
    .filter((f) => {
      const e = normalizeName(f.entity);
      return (
        (f.source === 'sql' || f.source === 'prisma' || f.source === 'typeorm') &&
        (e === t || `${e}s` === t || `${e}es` === t) &&
        normalizeName(f.field) === c
      );
    })
    .map((f) => f.id);
  return ids.length > 0 ? [...new Set(ids)] : [exact];
}

// ---------------------------------------------------------------------------
// Directory

function existingDirectory(path: string): string {
  const abs = resolve(path);
  try {
    // The real path has the letter case and long names that git knows.
    const real = realpathSync.native(abs);
    if (statSync(real).isDirectory()) return real;
  } catch {
    // reported below
  }
  throw new StonekeepError('IO', `Directory not found: ${abs}`);
}

function directoryVersion(dir: string, limit?: 'inside'): Version {
  existingDirectory(dir);
  const root = resolve(dir);
  const locate = (path: string): string => {
    if (limit === 'inside' && isOutside(relative(root, resolve(root, path)))) {
      // It would be the current version of the file, and the review would find no changes.
      throw new StonekeepError(
        'CONFIG',
        `${path} is not inside the base directory ${root}. Give a relative path.`,
      );
    }
    return resolve(root, path);
  };
  return {
    label: locate,
    outside: () => undefined,
    containing: (text) =>
      listFiles(root, [], () => undefined).filter((file) => {
        try {
          return readFileSync(join(root, file)).includes(text);
        } catch {
          return false;
        }
      }),
    bytes(path) {
      const file = locate(path);
      try {
        return readFileSync(file);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
        throw new StonekeepError('IO', `Cannot read ${file}: ${errorMessage(error)}`);
      }
    },
  };
}

function decode(bytes: Buffer, source: string): string {
  const text = decodeSource(bytes);
  if (text === undefined) {
    throw new StonekeepError('CONFIG', `Cannot read ${source}: not a text file`);
  }
  return text;
}

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function isOutside(rel: string): boolean {
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

// ---------------------------------------------------------------------------
// Git

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** Variables that a git hook sets. They would point git at another repository or directory. */
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
];

export interface GitFailure {
  stderr: string;
}

/** Run git without a shell. Returns the failure, because each step explains it differently. */
export function git(root: string, args: readonly string[], input?: string): Buffer | GitFailure {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...Object.fromEntries(REPOSITORY_VARIABLES.map((name) => [name, undefined])),
    LC_ALL: 'C',
    LANGUAGE: 'C',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    // A partial clone downloads missing files by itself. A review never uses the network.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
  };
  try {
    return execFileSync('git', ['-C', root, '--no-pager', ...args], {
      // Windows looks for the program in the working directory first, and a repository under
      // review could contain its own `git.exe`.
      cwd: dirname(process.execPath),
      env,
      maxBuffer: MAX_OUTPUT_BYTES,
      ...(input !== undefined && { input }),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: Buffer | null };
    if (e.code === 'ENOENT') {
      throw new StonekeepError('IO', 'git was not found. Install git or compare with a directory.');
    }
    if (e.code !== undefined) {
      throw new StonekeepError('IO', `Cannot run git: ${e.code}`);
    }
    return { stderr: e.stderr?.toString('utf8').trim() ?? '' };
  }
}

export function failed(result: Buffer | GitFailure): result is GitFailure {
  return !Buffer.isBuffer(result);
}

function line(output: Buffer): string {
  return output.toString('utf8').replace(/\r?\n$/, '');
}

/**
 * Commit ids, branches, tags and suffixes such as `HEAD~1` pass. Options, ranges (`a..b`), paths
 * (`ref:file`) and exclusions (`^ref`) are not a version.
 */
export function assertRef(ref: string): void {
  const ok = ref !== '' && !/^[-^]|\.\.|[\s\p{Cc}:?*[\\]/u.test(ref);
  if (!ok) {
    throw new StonekeepError(
      'CONFIG',
      `Invalid git ref ${JSON.stringify(ref)}. Give one branch, tag or commit, e.g. origin/main.`,
    );
  }
}

const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Real paths of the project directory and of the top of its repository. */
function openRepository(rootDir: string): { root: string; repository: string } {
  const root = existingDirectory(rootDir);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (failed(top)) throw notARepository(root, top.stderr);
  return { root, repository: existingDirectory(line(top)) };
}

function commitOf(root: string, ref: string): string {
  const resolved = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const commit = failed(resolved) ? '' : line(resolved);
  if (!COMMIT_ID.test(commit)) throw refNotFound(root, ref);
  return commit;
}

/**
 * Commit where the current branch left `ref`. Comparing with it, and not with the tip of `ref`,
 * keeps fields that others added to `ref` in the meantime from looking removed here.
 */
export function resolveMergeBase(rootDir: string, ref: string): string {
  assertRef(ref);
  const { root } = openRepository(rootDir);
  const found = git(root, ['merge-base', commitOf(root, 'HEAD'), commitOf(root, ref)]);
  const commit = failed(found) ? '' : line(found);
  if (COMMIT_ID.test(commit)) return commit;
  throw new StonekeepError(
    'IO',
    isShallow(root)
      ? `This shallow clone does not reach the common history of HEAD and "${ref}".\n${FULL_HISTORY}`
      : `HEAD and "${ref}" have no common history, so there is no version to compare with.\n` +
          'Give the base commit yourself, or compare with a directory that holds the earlier version.',
  );
}

/** One file of the project as it is at `ref`; undefined when that version does not have it. */
export function readFileAt(rootDir: string, ref: string, path: string): string | undefined {
  const repo = openCommit(rootDir, ref);
  return readFile(repo.at(repo.root), path, (text) => text, []);
}

/** One file that differs between a commit and the working tree. */
export interface ChangedFile {
  /** In the project, with `/`. */
  path: string;
  /** Where the same bytes were before: the file was only moved. */
  movedFrom?: string | undefined;
  deleted: boolean;
  /** As git has it: `100644`, `120000` a link, `160000` another repository. */
  mode: string;
  /** The same in the commit; missing for a file that the commit does not have at this path. */
  modeBefore?: string | undefined;
  /** For another repository: the commit it pointed to, and the one it points to now. */
  commits?: { before: string; now: string } | undefined;
}

/**
 * What changed since a commit, with files that are not committed yet. `outside` lists the paths in
 * the repository that are not in this project: they can belong to another client.
 */
export function changedFiles(
  rootDir: string,
  commit: string,
): { inside: ChangedFile[]; outside: string[] } {
  const { root, repository } = openRepository(rootDir);
  if (!COMMIT_ID.test(commit)) throw refNotFound(root, commit);
  const raw = git(repository, [
    'diff',
    '--raw',
    '-z',
    '--no-abbrev',
    '-M100%',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--ignore-submodules=dirty',
    commit,
    '--',
  ]);
  if (failed(raw)) throw unreadable(commit, raw.stderr);
  const added = git(repository, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (failed(added)) throw unreadable(commit, added.stderr);
  const prefix = toPosix(relative(repository, root));
  const inProject = (path: string): string | undefined =>
    prefix === ''
      ? path
      : path.startsWith(`${prefix}/`)
        ? path.slice(prefix.length + 1)
        : undefined;
  const inside: ChangedFile[] = [];
  const outside: string[] = [];
  const note = (path: string, file: Omit<ChangedFile, 'path'>): void => {
    const own = inProject(path);
    if (own === undefined) outside.push(path);
    else inside.push({ path: own, ...file });
  };
  const parts = raw.toString('utf8').split('\0');
  for (let i = 0; i + 1 < parts.length; i++) {
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(parts[i] ?? '');
    if (!m) throw unreadable(commit, 'unknown answer of git diff');
    const [, modeBefore = '', mode = '', before = '', now = '', status = ''] = m;
    const first = parts[++i] ?? '';
    if (status !== 'R' && status !== 'C') {
      note(first, {
        deleted: status === 'D',
        mode,
        ...(status !== 'A' && { modeBefore }),
        ...(mode === '160000' && modeBefore === mode && { commits: { before, now } }),
      });
      continue;
    }
    const to = parts[++i] ?? '';
    // from another project: there its content was new to nobody, here it is
    const from = inProject(first);
    note(to, { deleted: false, mode, ...(from !== undefined && { movedFrom: from }) });
  }
  for (const path of added.toString('utf8').split('\0'))
    if (path !== '') note(path, { deleted: false, mode: '100644' });
  return { inside, outside };
}

/**
 * Files and folders of the project that git ignores, with `/`. They are on this computer only: no
 * commit has them, so they are no part of any change. A folder stands for all that is in it.
 */
export function ignoredPaths(rootDir: string): string[] {
  const { root, repository } = openRepository(rootDir);
  const listed = git(repository, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ]);
  if (failed(listed)) return []; // then they count, which asks more and not less
  const prefix = toPosix(relative(repository, root));
  const inside = prefix === '' ? '' : `${prefix}/`;
  return listed
    .toString('utf8')
    .split('\0')
    .filter((path) => path.startsWith(inside) && path.length > inside.length)
    .map((path) => path.slice(inside.length).replace(/\/$/, ''));
}

/**
 * Copies files of one commit to an empty directory, so that an analysis which needs a directory can
 * read the earlier version. Only blobs are read: nothing is checked out, no filter or hook runs and
 * the repository does not change. Files too large for the analysis of the working tree are left out
 * here too. Returns the project paths that were copied.
 */
export function copyBaseFiles(
  rootDir: string,
  commit: string,
  wanted: (path: string) => boolean,
  target: string,
): string[] {
  const { root, repository } = openRepository(rootDir);
  if (!COMMIT_ID.test(commit)) throw refNotFound(root, commit);
  const prefix = toPosix(relative(repository, root));
  const listed = git(repository, ['ls-tree', '-r', '-z', '-l', '--full-tree', commit]);
  if (failed(listed)) throw unreadable(commit, listed.stderr);
  const files: { path: string; id: string; size: number }[] = [];
  for (const entry of listed.toString('utf8').split('\0')) {
    const m = /^100\d{3} blob ([0-9a-f]{40,64}) +(\d+)\t([\s\S]+)$/.exec(entry);
    if (m?.[1] === undefined || m[3] === undefined) continue;
    const inside =
      prefix === '' ? m[3] : m[3].startsWith(`${prefix}/`) ? m[3].slice(prefix.length + 1) : '';
    if (inside === '' || inside.split('/').includes('..') || !wanted(inside)) continue;
    if (Number(m[2]) <= MAX_FILE_BYTES) files.push({ path: inside, id: m[1], size: Number(m[2]) });
  }
  if (files.length === 0) return [];
  const blobs = git(repository, ['cat-file', '--batch'], files.map((f) => `${f.id}\n`).join(''));
  if (failed(blobs)) throw unreadable(commit, blobs.stderr);
  let at = 0;
  for (const f of files) {
    const header = blobs.subarray(at, blobs.indexOf(10, at)).toString('utf8');
    if (header !== `${f.id} blob ${f.size}`) throw unreadable(commit, header);
    at += header.length + 1;
    const file = join(target, ...f.path.split('/'));
    if (isOutside(relative(target, file))) throw unreadable(commit, 'unsafe path');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, blobs.subarray(at, at + f.size), { flag: 'wx' });
    at += f.size + 1;
  }
  return files.map((f) => f.path);
}

/** Date of a commit as its author had it, YYYY-MM-DD, or null when git does not say. */
export function commitDate(rootDir: string, commit: string): string | null {
  const { root } = openRepository(rootDir);
  const shown = git(root, ['show', '-s', '--format=%as', commit]);
  const date = failed(shown) ? '' : line(shown).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/**
 * When the decision about each field was last written, from `git blame` of the policy file. Null: it
 * is not committed, or the history does not reach it. Names of people are in the same output and are
 * not read: the report says what was decided and when, not which employee typed it.
 */
export function decisionDates(rootDir: string): Map<string, string | null> {
  const { root } = openRepository(rootDir);
  const file = join(root, POLICY_FILENAME);
  if (!existsSync(file)) return new Map();
  const text = readFileSync(file, 'utf8');
  const written = text.split('\n');
  const lines = policyFieldLines(text);
  const none = (): Map<string, null> => new Map([...lines.keys()].map((id) => [id, null]));
  // In a shallow clone every older line belongs to the oldest commit that is there.
  if (isShallow(root)) return none();
  const blamed = git(root, ['blame', '--line-porcelain', '--', file]);
  if (failed(blamed)) return none();
  const dates: (string | null)[] = [null]; // line numbers start at 1
  let time = 0;
  let zone = '+0000';
  let committed = false;
  for (const row of blamed.toString('utf8').split('\n')) {
    const head = /^([0-9a-f]{40,64}) \d+ \d+/.exec(row);
    if (head) committed = !/^0+$/.test(head[1] ?? '');
    else if (row.startsWith('author-time ')) time = Number(row.slice(12));
    else if (row.startsWith('author-tz ')) zone = row.slice(10).trim();
    else if (row.startsWith('\t')) dates.push(committed ? localDate(time, zone) : null);
  }
  return new Map(
    [...lines].map(([id, [from, to]]) => {
      const isRenamed =
        to > from && /#.*\bwcześniej \S+, nazwa zmieniona/.test(written[from - 1] ?? '');
      const own = dates.slice(isRenamed ? from + 1 : from, to + 1);
      const last = own.includes(null) || own.length === 0 ? null : own.sort().at(-1);
      return [id, last ?? null];
    }),
  );
}

/** The data map from before this name left it, or undefined when the history here does not have it. */
export function mapWithName(rootDir: string, mapPath: string, id: string): DataMap | undefined {
  try {
    const { root, repository } = openRepository(rootDir);
    const file = toPosix(relative(root, mapPath));
    const has = (ref: string): DataMap | undefined => {
      const text = readFileAt(root, ref, file);
      const map = text === undefined ? undefined : parseMap(text, file);
      const known =
        map && (map.fields.some((f) => f.id === id) || Object.hasOwn(map.settled ?? {}, id));
      return known ? map : undefined;
    };
    const now = has('HEAD');
    if (now) return now;
    const path = toPosix(relative(repository, mapPath));
    const left = git(repository, ['log', '-1', '--format=%H', `-S"${id}"`, '--', path]);
    const commit = failed(left) ? '' : line(left);
    return COMMIT_ID.test(commit) ? has(`${commit}~1`) : undefined;
  } catch {
    return undefined; // no repository, or a version that cannot be read: nobody can compare
  }
}

/** The calendar day in the author's own zone, like `git log`. */
function localDate(seconds: number, zone: string): string | null {
  const m = /^([+-])(\d{2})(\d{2})$/.exec(zone);
  if (!m || !Number.isFinite(seconds)) return null;
  const shift = (Number(m[2]) * 60 + Number(m[3])) * 60 * (m[1] === '-' ? -1 : 1);
  return new Date((seconds + shift) * 1000).toISOString().slice(0, 10);
}

interface Commit {
  commit: string;
  root: string;
  repository: string;
  /** The project files as they were in this directory. */
  at(directory: string): Version;
  /** Paths of all files in the commit, from the top of the repository. */
  files(): string[];
}

function openCommit(rootDir: string, ref: string): Commit {
  assertRef(ref);
  const { root, repository } = openRepository(rootDir);
  const commit = commitOf(root, ref);
  return {
    commit,
    root,
    repository,
    at: (directory) => commitVersion(root, repository, commit, ref, directory),
    files() {
      const listed = git(root, ['ls-tree', '-r', '--full-tree', '--name-only', '-z', commit]);
      if (failed(listed)) throw unreadable(ref, listed.stderr);
      return listed.toString('utf8').split('\0').filter(Boolean);
    },
  };
}

function commitVersion(
  root: string,
  repository: string,
  commit: string,
  ref: string,
  directory: string,
): Version {
  const fromTop = (path: string): string => {
    const abs = resolve(directory, path);
    return relative(repository, join(realDirectory(dirname(abs)), basename(abs)));
  };
  /** Path from the top of the repository, with `/`, as git stores it. */
  const locate = (path: string): string => {
    const rel = fromTop(path);
    if (isOutside(rel)) {
      throw new StonekeepError(
        'CONFIG',
        `${resolve(directory, path)} is outside the git repository ${repository}`,
      );
    }
    return toPosix(rel);
  };
  const label = (path: string): string => `${ref}:${locate(path)}`;

  const load = (path: string): Buffer | undefined => {
    const file = locate(path);
    // Asked first, because `git show` fails the same way for "no such file" and "cannot read".
    const listed = git(root, ['ls-tree', '--full-tree', '-z', commit, '--', file]);
    if (failed(listed)) throw unreadable(label(path), listed.stderr);
    const entry = listed
      .toString('utf8')
      .split('\0')
      .find((e) => e.slice(e.indexOf('\t') + 1) === file);
    if (entry === undefined || entry === '') return undefined;
    if (!entry.startsWith('100')) {
      throw new StonekeepError('IO', `Cannot read ${label(path)}: not a regular file`);
    }
    const shown = git(root, ['show', '--no-textconv', `${commit}:${file}`]);
    if (failed(shown)) throw unreadable(label(path), shown.stderr);
    return shown;
  };
  // Every read starts git twice, and a commit does not change.
  const cache = new Map<string, Buffer | undefined>();
  const bytes = (path: string): Buffer | undefined => {
    if (!cache.has(path)) cache.set(path, load(path));
    return cache.get(path);
  };
  const outside = (path: string): string | undefined =>
    isOutside(fromTop(path)) ? resolve(directory, path) : undefined;
  const containing = (text: string): string[] => {
    // One process for the whole commit. Nothing found is also a failure for git.
    const found = git(repository, ['grep', '--no-color', '-l', '-z', '-F', '-e', text, commit]);
    if (failed(found)) return [];
    const here = toPosix(relative(repository, realDirectory(directory)));
    const prefix = `${commit}:${here === '' ? '' : `${here}/`}`;
    return found
      .toString('utf8')
      .split('\0')
      .filter((name) => name.startsWith(prefix))
      .map((name) => name.slice(prefix.length));
  };
  return { bytes, label, outside, containing };
}

/** Real path of a directory that may exist only in the other version. */
function realDirectory(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    const parent = dirname(dir);
    return parent === dir ? dir : join(realDirectory(parent), basename(dir));
  }
}

function notARepository(root: string, stderr: string): StonekeepError {
  if (/dubious ownership/.test(stderr)) {
    return new StonekeepError(
      'IO',
      `git refuses to read ${root}: the directory belongs to another user.\n` +
        'In CI, add it to "safe.directory" in the git configuration of this user.',
    );
  }
  if (/not a git repository/.test(stderr)) {
    return new StonekeepError(
      'IO',
      `Not a git repository: ${root}\nRun the review in a clone, or compare with a directory that holds the earlier version.`,
    );
  }
  return new StonekeepError('IO', `git cannot read ${root}: ${firstLine(stderr)}`);
}

const FULL_HISTORY =
  'In GitHub Actions set "fetch-depth: 0" for actions/checkout. Elsewhere run `git fetch --unshallow`.';

function isShallow(root: string): boolean {
  const shallow = git(root, ['rev-parse', '--is-shallow-repository']);
  return !failed(shallow) && line(shallow) === 'true';
}

function refNotFound(root: string, ref: string): StonekeepError {
  return new StonekeepError(
    'IO',
    isShallow(root)
      ? `Git ref "${ref}" is not in this shallow clone, so there is nothing to compare with.\n${FULL_HISTORY}`
      : `Git ref "${ref}" was not found in this repository.\n` +
          'Check the name, or run `git fetch` first. Stonekeep does not download anything itself.',
  );
}

function unreadable(label: string, stderr: string): StonekeepError {
  return new StonekeepError(
    'IO',
    `Cannot read ${label}: ${firstLine(stderr)}\n` +
      'In a partial clone the file may not be downloaded yet: use a full clone.',
  );
}

function firstLine(stderr: string): string {
  return stderr.split(/\r?\n/)[0] || 'git gave no reason';
}
