/**
 * Reads two revisions of a project from the local repository and lets `reviewRevisions` judge the
 * difference. Used by `stonekeep pr` and by the report of a release, so both say the same.
 */
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHANGE_POLICY_FILENAME,
  CONFIG_FILENAME,
  DEFAULT_EXCLUDED_DIRS,
  MAX_FILE_BYTES,
  StonekeepError,
  ambiguousText,
  analyseFlows,
  changedFiles,
  changedNetworkCalls,
  check,
  configSchema,
  copyBaseFiles,
  createDataMap,
  dateInZone,
  decodeSource,
  errorMessage,
  globToRegExp,
  isTypeScript,
  kindOfFile,
  loadConfig,
  mergeTransfers,
  parseChangePolicy,
  parseRetentionPolicy,
  policyRef,
  readDataMap,
  readFileAt,
  reviewMessage,
  reviewRevisions,
  transfersFromFlows,
  transfersFromSchema,
  unmergeTransfers,
  type ChangeReview,
  type ChangedFile,
  type CheckResult,
  type DataMap,
  type FlowsConfigInput,
  type LoadedChangePolicy,
  type NetworkCall,
  type ResolvedConfig,
  type RetentionState,
  type Scope,
  type Transfer,
  type Unchecked,
  type UnreadFile,
} from '@stonekeep/core';
import { reviewAgainst, type ReviewWithVersions } from './review-command.js';
import { because, textsOf } from './scan-text.js';

/** Where the rules about keeping data are, the same places as in `stonekeep przejrzystosc`. */
const RETENTION_FILES = ['stonekeep.retention.yaml', 'retencja/reguly.yaml'];

export interface Compared {
  config: ResolvedConfig;
  checked: CheckResult;
  review: ReviewWithVersions;
  changes: ChangeReview;
  proposed?: LoadedChangePolicy | undefined;
}

export interface CompareOptions {
  base: string;
  config?: string | undefined;
  datamap?: string | undefined;
  allowIncomplete?: boolean | undefined;
  /** YYYY-MM-DD. Default: today. */
  today?: string | undefined;
}

/** One line of the reader's own words for an unreadable thing; never text of the file. */
const reason = (error: unknown): string => errorMessage(error).split('\n')[0] ?? '';

function loadRules(text: string | undefined, source: string): LoadedChangePolicy | undefined {
  if (text === undefined) return undefined;
  const policy = parseChangePolicy(text, source);
  return { policy, ref: policyRef(policy, text) };
}

/** `Sklep Wisła` in the settings and `sklep-wisla` in the rules are one name. */
const slug = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll('ł', 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const unix = (text: string | undefined): string | undefined => text?.replace(/\r\n/g, '\n');

export async function compareRevisions(root: string, options: CompareOptions): Promise<Compared> {
  const config = loadConfig(root, { configPath: options.config, datamapPath: options.datamap });
  const checked = check(config, readDataMap(config.datamapPath), {
    allowIncomplete: options.allowIncomplete === true,
  });
  const review = reviewAgainst(options.base, config, checked, {
    config: options.config,
    datamap: options.datamap,
  });
  const { base, head } = review;
  const today = options.today ?? dateInZone(new Date().toISOString());
  const gaps: string[] = [];
  const notes: string[] = [];
  const local = (file: string): string | undefined => {
    const path = join(config.root, file);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };

  // --- whose rules ---------------------------------------------------------------------------------
  // The base branch as it is today holds what has been accepted: an older branch does not escape a ban
  // that was agreed after it started. The version where the branch started only says whether this
  // branch edited the file.
  const start = base.readFile(CHANGE_POLICY_FILENAME);
  let tip = start;
  try {
    tip = readFileAt(config.root, options.base, CHANGE_POLICY_FILENAME);
  } catch (error) {
    gaps.push(`Nie odczytano zasad z gałęzi bazowej: ${reason(error)}`);
  }
  const mine = local(CHANGE_POLICY_FILENAME);
  let accepted: LoadedChangePolicy | undefined;
  try {
    accepted = loadRules(tip, `${options.base}:${CHANGE_POLICY_FILENAME}`);
  } catch (error) {
    // Nobody can say what was forbidden there. The change that repairs the file needs a person.
    gaps.push(
      `Zasady na gałęzi bazowej są uszkodzone (${CHANGE_POLICY_FILENAME}), więc nie wiadomo, czego zabraniały`,
    );
    notes.push(reason(error));
  }
  const proposed = unix(mine) === unix(start) ? accepted : loadRules(mine, CHANGE_POLICY_FILENAME);

  const named = proposed?.policy ?? accepted?.policy;
  const scope: Scope = {
    ...(named?.organization !== undefined && { organization: named.organization }),
    // not the name of the folder: it differs between computers, and alerts are matched by these ids
    project: named?.project ?? (review.pathPrefix || 'projekt'),
  };

  for (const a of checked.ambiguous) notes.push(ambiguousText(a));
  for (const [key, what] of [
    ['project', 'projektu'],
    ['organization', 'organizacji'],
  ] as const) {
    const [here, there] = [config[key], named?.[key]];
    if (here !== undefined && there !== undefined && slug(here) !== slug(there))
      notes.push(
        `Dwie różne nazwy ${what}: „${here}” w ${CONFIG_FILENAME} i „${there}” w ${CHANGE_POLICY_FILENAME}. Sprawdź, czy to zasady tego projektu.`,
      );
  }

  // --- what could not be compared --------------------------------------------------------------------
  const say = textsOf('pl');
  if (checked.nothingRead) gaps.push('Nie odczytano żadnego schematu bazy danych');
  if (options.allowIncomplete !== true)
    for (const item of checked.incomplete.slice(0, 20))
      gaps.push(`Nie odczytano pliku schematu: ${item}`);
  for (const n of [...(base.notes ?? [])]) {
    if (n.code === 'base-map-elsewhere')
      gaps.push(
        `Nie wiadomo, z którą mapą w wersji bazowej porównać ten projekt: ${n.items.join(', ')}`,
      );
    if (n.code === 'base-unreadable')
      gaps.push(`W wersji bazowej uszkodzone są pliki: ${n.items.join(', ')}`);
    if (n.code === 'base-name-unclear') notes.push(reviewMessage(n));
  }
  if (!base.baseMapFound && !gaps.some((g) => g.startsWith('Nie wiadomo, z którą')))
    notes.push('Wersja bazowa nie miała mapy danych, więc wszystkie pola są nowe.');
  if (review.result.notes?.some((n) => n.code === 'base-is-head'))
    notes.push(
      'Porównano wersję z nią samą: nie widać zmian, które już zapisano w repozytorium. Podaj wcześniejszą wersję.',
    );

  // --- where the code sends data ---------------------------------------------------------------------
  const unchecked: Unchecked[] = [
    // accepted by whoever runs the check, and still not read
    ...(options.allowIncomplete === true ? checked.incomplete : []).map((item): Unchecked => ({
      kind: 'file',
      text: `Nie odczytano pliku schematu: ${item}`,
      isNew: true,
    })),
    ...checked.notChecked.map((n): Unchecked => ({
      kind: 'file',
      text: say.what(n),
      file: n.file,
      line: n.line,
      isNew: base.readFile(n.file) === undefined,
    })),
    ...checked.toCheck.map((f): Unchecked => ({
      kind: 'field',
      text: `Pole „${f.id}”, którego nazwa nie rozstrzyga: ${say.why[f.why]}`,
      file: f.location.file,
      line: f.location.line,
      isNew: !(base.readFile(f.location.file) ?? '').includes(f.field),
    })),
  ];
  let changed: ChangedFile[] = [];
  if (base.commit !== undefined)
    try {
      const all = changedFiles(config.root, base.commit);
      changed = all.inside;
      const elsewhere = all.outside.filter((p) => kindOfFile(p, () => undefined).kind !== 'quiet');
      if (elsewhere.length > 0)
        unchecked.push({
          kind: 'code',
          text: `Poza katalogiem projektu zmieniono plików z kodem: ${elsewhere.length}. Ta kontrola ich nie czyta.`,
          isNew: false,
        });
    } catch (error) {
      if (!(error instanceof StonekeepError)) throw error;
      gaps.push(`Nie ustalono, które pliki zmieniono: ${reason(error)}`);
    }
  const code = await codeTransfers(config, base, head.map, scope, changed);
  const unread = unreadFiles(
    config,
    changed,
    code,
    new Map(checked.notChecked.filter((n) => n.kind === 'form').map((n) => [n.file, say.what(n)])),
    checked.incomplete,
  );
  gaps.push(...code.gaps);
  unchecked.push(...code.unchecked);

  // --- how long data is kept -------------------------------------------------------------------------
  const retentionOf = (read: (file: string) => string | undefined, which: string) => {
    for (const file of RETENTION_FILES) {
      const text = read(file);
      if (text === undefined) continue;
      const state = retentionState(text, file);
      if (state) return state;
      gaps.push(`Nie odczytano reguł przechowywania (${which}): ${file}`);
      return undefined;
    }
    return undefined;
  };
  const before = retentionOf((f) => base.readFile(f), 'wersja bazowa');
  const now = retentionOf(local, 'ta wersja');

  const changes = reviewRevisions({
    scope,
    comparedWith: { label: options.base, commit: base.commit },
    base: {
      snapshot: base,
      transfers: mergeTransfers(
        unmergeTransfers([...transfersFromSchema(base, scope), ...code.before]),
      ),
      retention: before,
    },
    head: {
      snapshot: head,
      transfers: mergeTransfers(
        unmergeTransfers([...transfersFromSchema(head, scope), ...code.now]),
      ),
      retention: now,
    },
    findings: review.result,
    unmapped: checked.unmapped,
    accepted,
    proposed,
    unchecked,
    unread,
    network: code.network,
    recognised: Object.fromEntries(
      Object.entries(checked.reasons).map(([id, r]) => [id, because(r, 'pl')]),
    ),
    gaps,
    notes,
    today,
  });
  return { config, checked, review, changes, proposed };
}

function retentionState(text: string, file: string): RetentionState | undefined {
  let parsed;
  try {
    parsed = parseRetentionPolicy(text);
  } catch (error) {
    if (error instanceof StonekeepError) return undefined; // the caller says which file
    throw error;
  }
  if (!parsed.ok) return undefined;
  return {
    file,
    rules: Object.fromEntries(
      parsed.policy.rules.map((r) => [
        r.id,
        {
          digest: createHash('sha256')
            .update(
              JSON.stringify([r.kind, r.scope, r.start, r.period, r.endsEarlyOn, r.appliesWhen]),
            )
            .digest('hex'),
          columns: r.scope.columns.map((c) => `${r.scope.table}.${c}`),
        },
      ]),
    ),
  };
}

interface CodeSettings {
  flows: FlowsConfigInput;
  exclude: string[];
}

interface CodeResult {
  before: Transfer[];
  now: Transfer[];
  gaps: string[];
  unchecked: Unchecked[];
  network: NetworkCall[];
  /** Settings of both versions; empty when the project has no section `flows`. */
  settings: CodeSettings[];
  /** Files of this version that the analysis skipped. */
  skipped: ReadonlySet<string>;
  /** Files of this change with syntax errors. */
  broken: ReadonlySet<string>;
}

/**
 * Paths in the code of both versions, found with the settings of both. A pull request that stops
 * following a logger in the configuration would otherwise make its own new path invisible.
 */
async function codeTransfers(
  config: ResolvedConfig,
  base: ReviewWithVersions['base'],
  headMap: DataMap,
  scope: Scope,
  changed: readonly ChangedFile[],
): Promise<CodeResult> {
  const none: CodeResult = {
    before: [],
    now: [],
    gaps: [],
    unchecked: [],
    network: [],
    settings: [],
    skipped: new Set(),
    broken: new Set(),
  };
  const settings: CodeSettings[] = [];
  const baseText = base.readFile(CONFIG_FILENAME);
  if (baseText !== undefined)
    try {
      const raw = configSchema.safeParse(JSON.parse(baseText));
      if (raw.success && raw.data.flows)
        settings.push({ flows: raw.data.flows, exclude: raw.data.exclude });
    } catch {
      // the damaged file of the base is a finding of the older review already
    }
  if (config.flows) settings.push({ flows: config.flows, exclude: config.exclude });
  if (settings.length === 0)
    return {
      ...none,
      unchecked: [
        {
          kind: 'code',
          text: 'Kodu nie sprawdzono: projekt nie ma sekcji flows w stonekeep.config.json. Nie wiadomo, czy dane trafiają do dzienników, usług zewnętrznych lub AI.',
          isNew: false,
        },
      ],
    };
  const different = [...new Map(settings.map((s) => [JSON.stringify(s), s])).values()];
  const map = createDataMap([
    ...new Map([...base.map.fields, ...headMap.fields].map((f) => [f.id, f])).values(),
  ]);
  const temp = mkdtempSync(join(tmpdir(), 'stonekeep-base-'));
  try {
    if (base.commit !== undefined) copyBaseFiles(config.root, base.commit, isTypeScript, temp);
    const out = { before: [] as Transfer[], now: [] as Transfer[] };
    const unread = { before: new Set<string>(), now: new Set<string>() };
    let filesRead = 0;
    for (const { flows, exclude } of different) {
      for (const [side, root] of [
        ['before', temp],
        ['now', config.root],
      ] as const) {
        const a = await analyseFlows({ root, config: flows, map, exclude });
        out[side].push(...transfersFromFlows(a.findings, scope, map));
        for (const f of a.incomplete) unread[side].add(f);
        for (const w of a.warnings ?? [])
          unread[side].add(
            w.code === 'import_not_matched' ? w.location.file : `modelModules: ${w.type}`,
          );
        if (side === 'now') filesRead = Math.max(filesRead, a.filesAnalysed);
      }
    }
    // the bytes of a file that was only moved are in both versions
    const readNow = changed.filter(
      (f) =>
        !f.deleted &&
        isTypeScript(f.path) &&
        f.mode !== '120000' &&
        leftOut(f.path, different) === undefined,
    );
    const textOf = (root: string, path: string): { path: string; text: string }[] => {
      const text = sourceText(join(root, path));
      return text === undefined ? [] : [{ path, text }];
    };
    const network = await changedNetworkCalls(
      changed.flatMap((f) => textOf(temp, f.movedFrom ?? f.path)),
      readNow.flatMap((f) => textOf(config.root, f.path)),
      different.map((s) => s.flows),
      map,
    );
    return {
      ...none,
      ...out,
      network: network.calls,
      settings: different,
      skipped: unread.now,
      broken: new Set(network.unreadable),
      unchecked: [
        ...[...unread.now].map((file): Unchecked => ({
          kind: 'file',
          text: 'Nie sprawdzono kodu w tym pliku albo typu z konfiguracji',
          file,
          isNew: !unread.before.has(file),
        })),
        {
          kind: 'code',
          text: `Kod: przeczytane pliki TypeScript: ${filesRead}, po jednej funkcji naraz. Innych języków i przekazań między funkcjami nie sprawdzono.`,
          isNew: false,
        },
      ],
    };
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    // The project asked for this analysis. Without it nobody may read the result as "nothing new".
    return {
      ...none,
      settings: different,
      gaps: [`Nie sprawdzono kodu, choć projekt tego wymaga: ${reason(error)}`],
    };
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Text of a file, or undefined when it is missing, too large or not a text. */
function sourceText(path: string): string | undefined {
  try {
    return statSync(path).size > MAX_FILE_BYTES ? undefined : decodeSource(readFileSync(path));
  } catch {
    return undefined;
  }
}

/** The beginning is enough to tell a script or a page that runs something. */
function beginning(path: string): string | undefined {
  let file: number | undefined;
  try {
    file = openSync(path, 'r');
    const buffer = Buffer.alloc(64 * 1024);
    return decodeSource(buffer.subarray(0, readSync(file, buffer, 0, buffer.length, 0)));
  } catch {
    return undefined;
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

const NEVER_READ = new Set(DEFAULT_EXCLUDED_DIRS);

/** Left out by a directory that is never read, or by `exclude` in the settings of both versions. */
function leftOut(
  path: string,
  settings: readonly Pick<CodeSettings, 'exclude'>[],
): Pick<UnreadFile, 'reason' | 'name'> | undefined {
  const directory = path
    .split('/')
    .slice(0, -1)
    .find((part) => NEVER_READ.has(part));
  if (directory !== undefined) return { reason: 'directory', name: directory };
  const excluded = settings.every((s) => s.exclude.some((g) => globToRegExp(g).test(path)));
  return settings.length > 0 && excluded ? { reason: 'excluded' } : undefined;
}

/**
 * Files of this change that nothing has read, each with the reason. A green result is about the
 * others only, so this list has to be complete: whatever is not known to be harmless is on it.
 */
function unreadFiles(
  config: ResolvedConfig,
  changed: readonly ChangedFile[],
  code: CodeResult,
  forms: ReadonlyMap<string, string>,
  incomplete: readonly string[],
): UnreadFile[] {
  const why = (path: string, mode: string): Pick<UnreadFile, 'reason' | 'name'> | undefined => {
    const full = join(config.root, path);
    if (mode === '160000') return { reason: 'submodule' };
    const form = forms.get(path);
    if (form !== undefined) return { reason: 'form', name: form };
    const kind = kindOfFile(path, () => beginning(full));
    if (kind.kind === 'quiet') return undefined;
    if (mode === '120000') return { reason: 'link' };
    if (kind.kind === 'code') return { reason: 'language', name: kind.name };
    if (kind.kind === 'unknown') return { reason: 'unknown-type', name: kind.name };
    const out = leftOut(path, kind.kind === 'schema' ? [config] : code.settings);
    if (out) return out;
    if (kind.kind === 'schema')
      return incomplete.some((line) => line.includes(path)) ? notRead(full) : undefined;
    if (code.settings.length === 0) return { reason: 'settings' };
    if (code.broken.has(path)) return { reason: 'syntax' };
    return code.skipped.has(path) ? notRead(full) : undefined;
  };
  return changed
    .filter((f) => !f.deleted)
    .flatMap((f) => {
      const now = why(f.path, f.mode);
      if (now === undefined) return [];
      // only moved, and it was not read before either: this change brings nothing
      if (f.movedFrom !== undefined && why(f.movedFrom, f.mode) !== undefined) return [];
      return [{ file: f.path, ...now }];
    })
    .sort((a, b) => (a.file < b.file ? -1 : 1));
}

/** The analysis only says that it skipped the file. */
function notRead(path: string): Pick<UnreadFile, 'reason'> {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return { reason: 'size' };
  } catch {
    return { reason: 'not-finished' };
  }
  const text = sourceText(path);
  if (text === undefined) return { reason: 'binary' };
  return { reason: /@generated\b/.test(text.slice(0, 4096)) ? 'generated' : 'not-finished' };
}
