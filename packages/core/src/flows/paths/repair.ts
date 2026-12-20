/**
 * Prepares a fix: edits the texts in memory, analyses the project again with them and compares
 * everything that arrives anywhere, fields that are not personal included. A fix is offered only when
 * this path is gone and nothing else changed: the courier who shares a helper with the log still has to
 * get the phone number, and the AI service still has to get the number of the order.
 * Writing to disk is a separate decision of the caller.
 */
import {
  analysePathsWithSites,
  safeEdits,
  type AnalysePathsOptions,
  type PathAnalysis,
  type Reach,
} from './analyse.js';
import { applyEdits, candidates, unifiedDiff, type Edit } from './fix.js';
import type { PathFinding, PathLocation, PathReport } from './report.js';

const MAX_ROUNDS = 8;
/** Every try is a new analysis of the project. */
const MAX_TRIES = 4;

export interface PathFix {
  id: string;
  /** The path as it is now. Empty: there is no path with this id. */
  target: PathFinding[];
  /** Path of a file → its text after the fix. Empty: there is no safe fix. */
  files: ReadonlyMap<string, string>;
  /** Text of these files before, to see whether they changed since. */
  before: ReadonlyMap<string, string>;
  /** Quotes lines of the project: for the developer's terminal, not for a report. */
  diff: string;
  /** Places outside the log or AI call: other code may use the changed text. */
  shared: PathLocation[];
  /** Why there is no fix. */
  refused?:
    | {
        /** `no_edit`: not a log or an AI request, or the place cannot be cut by a small edit. */
        why: 'no_edit' | 'changes_others' | 'still_there';
        /** What the edits that were tried would have changed besides the path. */
        others: Reach[];
      }
    | undefined;
}

export async function prepareFix(options: AnalysePathsOptions, id: string): Promise<PathFix> {
  const target = (await analysePathsWithSites(options)).report.findings.filter((f) => f.id === id);
  const none = (why: 'no_edit' | 'changes_others' | 'still_there', others: Reach[] = []) => ({
    id,
    target,
    files: new Map<string, string>(),
    before: new Map<string, string>(),
    diff: '',
    shared: [],
    refused: { why, others },
  });
  if (target.length === 0) return none('no_edit');
  const start = await analysePathsWithSites({ ...options, everyField: true });
  let isCut = false;
  const inTheWay = new Map<string, Reach>();
  const tried = new Set<string>();
  for (let rank = 0, tries = 0; rank < 12 && tries < MAX_TRIES; rank++) {
    const done = await attempt(options, start, id, rank, tried);
    if (done === 'no_more') break;
    if (done === 'known') continue;
    tries++;
    const { overlay, shared, now } = done;
    const others = changed(start.reach, now.reach, id);
    const isGone = ![...now.reach.values()].some((r) => r.id === id);
    const isRead = now.report.coverage.unread.length <= start.report.coverage.unread.length;
    if (isGone && isRead && others.length === 0) {
      const before = new Map([...overlay.keys()].map((f) => [f, start.texts.get(f) ?? '']));
      return {
        id,
        target,
        files: overlay,
        before,
        diff: [...overlay].map(([f, t]) => unifiedDiff(f, before.get(f) ?? '', t)).join(''),
        shared,
      };
    }
    isCut = true;
    if (isRead) for (const r of others) inTheWay.set(`${r.id ?? ''}|${r.title}`, r);
  }
  if (inTheWay.size > 0) return none('changes_others', [...inTheWay.values()]);
  return none(isCut ? 'still_there' : 'no_edit');
}

interface Attempt {
  overlay: Map<string, string>;
  shared: PathLocation[];
  now: PathAnalysis;
}

/** Cut the path with the edit of this rank in each place, again until none is left. */
async function attempt(
  options: AnalysePathsOptions,
  start: PathAnalysis,
  id: string,
  rank: number,
  tried: Set<string>,
): Promise<Attempt | 'no_more' | 'known'> {
  const overlay = new Map<string, string>();
  const shared: PathLocation[] = [];
  let now = start;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { edits, more } = editsFor(now, id, rank);
    if (round === 0) {
      if (!more) return 'no_more';
      const key = edits.map((e) => `${e.file}|${e.start}|${e.end}|${e.text}`).join('\n');
      if (edits.length === 0 || tried.has(key)) return 'known';
      tried.add(key);
    }
    if (edits.length === 0) break;
    for (const e of edits) if (e.shared) shared.push(placeOf(now.texts.get(e.file) ?? '', e));
    let isChanged = false;
    for (const file of new Set(edits.map((e) => e.file))) {
      const text = now.texts.get(file);
      if (text === undefined) continue;
      const mine = edits.filter((e) => e.file === file);
      const next = applyEdits(text, mine);
      isChanged ||= next !== text;
      overlay.set(file, next);
    }
    if (!isChanged) break;
    now = await analysePathsWithSites({ ...options, overlay, everyField: true });
  }
  return { overlay, shared, now };
}

/** One edit for each place of the path: safe ones by what the steps say, else the closest one. */
function editsFor(a: PathAnalysis, id: string, rank: number): { edits: Edit[]; more: boolean } {
  const everywhere = [
    ...[...a.sites.values()].flatMap((s) => s.raws.map((raw) => ({ id: s.id, raw }))),
    ...a.escapes.map((raw) => ({ id: undefined, raw })),
  ];
  const out = new Map<string, Edit>();
  let more = false;
  for (const s of a.sites.values()) {
    if (s.id !== id) continue;
    for (const raw of s.raws) {
      const safe = safeEdits(raw, id, everywhere, a.texts);
      // none is safe by the steps: trying them shows what stands in the way
      const list = safe.length > 0 ? safe : candidates(raw, (f) => a.texts.get(f));
      more ||= rank < list.length;
      const e = list[Math.min(rank, list.length - 1)];
      if (e) out.set(`${e.file}|${e.start}|${e.end}`, e);
    }
  }
  return { edits: [...out.values()], more };
}

/** What arrives somewhere else, or no longer arrives, after the edit. */
function changed(
  before: ReadonlyMap<string, Reach>,
  after: ReadonlyMap<string, Reach>,
  id: string,
): Reach[] {
  const out: Reach[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(key);
    const now = after.get(key);
    const r = old ?? now;
    if (!r || r.id === id) continue;
    // the edit may take away the last call of a helper; what it might get from outside is no recipient
    if (r.isAssumed && (old?.places.length ?? 0) < (now?.places.length ?? 0)) continue;
    if (old?.places.length !== now?.places.length) out.push(r);
  }
  return out;
}

function placeOf(text: string, e: Edit): PathLocation {
  const before = text.slice(0, e.start).split('\n');
  return {
    file: e.file,
    line: before.length,
    column: (before[before.length - 1]?.length ?? 0) + 1,
  };
}

export type { PathReport };
