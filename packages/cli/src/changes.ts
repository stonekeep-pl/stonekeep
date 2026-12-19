/**
 * Reads two revisions of a project from the local repository and lets `reviewRevisions` judge the
 * difference. Used by `stonekeep pr` and by the report of a release, so both say the same.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CHANGE_POLICY_FILENAME,
  CONFIG_FILENAME,
  StonekeepError,
  analyseFlows,
  check,
  configSchema,
  copyBaseFiles,
  createDataMap,
  dateInZone,
  errorMessage,
  loadConfig,
  mergeTransfers,
  parseChangePolicy,
  parseRetentionPolicy,
  policyRef,
  readDataMap,
  readFileAt,
  reviewRevisions,
  transfersFromFlows,
  transfersFromSchema,
  unmergeTransfers,
  type ChangeReview,
  type CheckResult,
  type DataMap,
  type FlowsConfigInput,
  type LoadedChangePolicy,
  type ResolvedConfig,
  type RetentionState,
  type Scope,
  type Transfer,
  type Unchecked,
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
  const code = await codeTransfers(config, base, head.map, scope);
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

const IS_TS = /\.(?:[cm]?ts|tsx)$/i;

interface CodeSettings {
  flows: FlowsConfigInput;
  exclude: string[];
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
): Promise<{ before: Transfer[]; now: Transfer[]; gaps: string[]; unchecked: Unchecked[] }> {
  const none = { before: [], now: [], gaps: [] as string[], unchecked: [] as Unchecked[] };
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
    if (base.commit !== undefined)
      copyBaseFiles(config.root, base.commit, (p) => IS_TS.test(p), temp);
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
    return {
      ...none,
      ...out,
      unchecked: [
        ...[...unread.now].map((file): Unchecked => ({
          kind: 'file',
          text: 'Nie sprawdzono kodu w tym pliku albo typu z konfiguracji',
          file,
          isNew: !unread.before.has(file),
        })),
        {
          kind: 'code',
          text: `Kod: przeczytano ${filesRead} plików TypeScript, po jednej funkcji naraz. Innych języków i przekazań między funkcjami nie sprawdzono.`,
          isNew: false,
        },
      ],
    };
  } catch (error) {
    if (!(error instanceof StonekeepError)) throw error;
    // The project asked for this analysis. Without it nobody may read the result as "nothing new".
    return { ...none, gaps: [`Nie sprawdzono kodu, choć projekt tego wymaga: ${reason(error)}`] };
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
