/**
 * Prepares a fix: edits the texts in memory, analyses the project again with them and compares
 * everything that arrives anywhere, fields that are not personal included. A fix is offered only when
 * this path is gone and nothing else changed: the courier who shares a helper with the log still has to
 * get the phone number, and the AI service still has to get the number of the order.
 * Writing to disk is a separate decision of the caller.
 */
import {
  analysePathsWithSites,
  type AnalysePathsOptions,
  type PathAnalysis,
  type Reach,
} from './analyse.js';
import { applyEdits, unifiedDiff, type Edit } from './fix.js';
import type { PathFinding, PathLocation, PathReport } from './report.js';
import type { Obstacle, UsedBy } from './rules.js';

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
  /** Functions that are changed and that other places call too. */
  usedBy: UsedBy[];
  /** Why there is no fix. */
  refused?:
    | {
        /** `no_edit`: not a log or an AI request, or the place cannot be cut by a small edit. */
        why: 'no_edit' | 'unsafe' | 'changes_others' | 'still_there';
        /** `unsafe`: what stands in the way of the edit that comes closest. */
        obstacles: Obstacle[];
        /** `changes_others`: what the edit that comes closest would change besides the path. */
        others: Reach[];
      }
    | undefined;
}

type Why = NonNullable<PathFix['refused']>['why'];

export async function prepareFix(options: AnalysePathsOptions, id: string): Promise<PathFix> {
  const target = (
    await analysePathsWithSites({ ...options, fixesFor: [id] })
  ).report.findings.filter((f) => f.id === id);
  const none = (why: Why, more: { others?: Reach[]; obstacles?: Obstacle[] } = {}): PathFix => ({
    id,
    target,
    files: new Map<string, string>(),
    before: new Map<string, string>(),
    diff: '',
    shared: [],
    usedBy: [],
    refused: { why, others: more.others ?? [], obstacles: more.obstacles ?? [] },
  });
  if (target.length === 0) return none('no_edit');
  const start = await analysePathsWithSites({ ...options, everyField: true, fixesFor: [] });
  const blocked = inTheWay(start, id);
  if (blocked === 'no_edit') return none('no_edit');
  if (blocked.length > 0) return none('unsafe', { obstacles: blocked });
  let least: Reach[] | undefined;
  const tried = new Set<string>();
  for (let rank = 0, tries = 0; rank < 12 && tries < MAX_TRIES; rank++) {
    const done = await attempt(options, start, id, rank, tried);
    if (done === 'no_more') break;
    if (done === 'known') continue;
    tries++;
    const { overlay, shared, usedBy, now } = done;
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
        usedBy: [...usedBy.values()],
      };
    }
    if (isRead && others.length > 0 && (!least || others.length < least.length)) least = others;
  }
  return least ? none('changes_others', { others: least }) : none('still_there');
}

/** Why no edit is safe: for the first place without one, what the closest edit runs into. */
function inTheWay(a: PathAnalysis, id: string): Obstacle[] | 'no_edit' {
  for (const s of a.sites.values()) {
    if (s.id !== id) continue;
    for (const raw of s.raws) {
      const all = a.rules.candidates(raw).map((e) => a.rules.obstacles(e, raw, id));
      const [closest] = all.sort((x, y) => x.length - y.length);
      if (!closest) return 'no_edit';
      if (closest.length > 0) return closest;
    }
  }
  return [];
}

interface Attempt {
  overlay: Map<string, string>;
  shared: PathLocation[];
  usedBy: Map<string, UsedBy>;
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
  const usedBy = new Map<string, UsedBy>();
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
    for (const e of edits) {
      if (e.shared) shared.push(placeOf(now.texts.get(e.file) ?? '', e));
      const by = now.rules.usedBy(e);
      if (by) usedBy.set(by.name, by);
    }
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
    now = await analysePathsWithSites({
      ...options,
      overlay,
      everyField: true,
      fixesFor: [],
    });
  }
  return { overlay, shared, usedBy, now };
}

/** One safe edit for each place of the path; a place without one stays, and then there is no fix. */
function editsFor(a: PathAnalysis, id: string, rank: number): { edits: Edit[]; more: boolean } {
  const out = new Map<string, Edit>();
  let more = false;
  for (const s of a.sites.values()) {
    if (s.id !== id) continue;
    for (const raw of s.raws) {
      const list = a.rules.safe(raw, id);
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
