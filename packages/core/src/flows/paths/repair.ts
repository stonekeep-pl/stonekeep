/**
 * Prepares a fix: edits the texts in memory, analyses the project again with them and says which paths
 * went away. Writing to disk is a separate decision of the caller.
 */
import { analysePathsWithSites, type AnalysePathsOptions } from './analyse.js';
import { applyEdits, editSite, unifiedDiff, type Edit } from './fix.js';
import type { PathFinding, PathLocation, PathReport } from './report.js';

const MAX_ROUNDS = 8;

export interface PathFix {
  id: string;
  /** Path of a file → its text after the fix. Empty: no edit could be prepared. */
  files: ReadonlyMap<string, string>;
  /** Text of these files before, to see whether they changed since. */
  before: ReadonlyMap<string, string>;
  /** Quotes lines of the project: for the developer's terminal, not for a report. */
  diff: string;
  /** Places outside the log or AI call: other code may use the changed text. */
  shared: PathLocation[];
  /** The path is no longer found, and the project can still be read. */
  resolved: boolean;
  /** All paths that went away, and paths that are there only after the edit (should be none). */
  gone: PathFinding[];
  appeared: PathFinding[];
  after: PathReport;
}

export async function prepareFix(options: AnalysePathsOptions, id: string): Promise<PathFix> {
  const start = await analysePathsWithSites(options);
  const overlay = new Map<string, string>();
  const shared: PathLocation[] = [];
  let now = start;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const edits = editsFor(now, id);
    if (edits.length === 0) break;
    for (const e of edits) if (e.shared) shared.push(placeOf(now.texts.get(e.file) ?? '', e));
    let changed = false;
    for (const file of new Set(edits.map((e) => e.file))) {
      const text = now.texts.get(file);
      if (text === undefined) continue;
      const next = applyEdits(
        text,
        edits.filter((e) => e.file === file),
      );
      changed ||= next !== text;
      overlay.set(file, next);
    }
    if (!changed) break;
    now = await analysePathsWithSites({ ...options, overlay });
  }
  const ids = new Set(now.report.findings.map((f) => f.id));
  const old = new Set(start.report.findings.map((f) => f.id));
  const before = new Map([...overlay.keys()].map((f) => [f, start.texts.get(f) ?? '']));
  return {
    id,
    files: overlay,
    before,
    diff: [...overlay].map(([f, text]) => unifiedDiff(f, before.get(f) ?? '', text)).join(''),
    shared,
    resolved:
      overlay.size > 0 &&
      !ids.has(id) &&
      now.report.coverage.unread.length <= start.report.coverage.unread.length,
    gone: start.report.findings.filter((f) => !ids.has(f.id)),
    appeared: now.report.findings.filter((f) => !old.has(f.id)),
    after: now.report,
  };
}

function editsFor(analysis: Awaited<ReturnType<typeof analysePathsWithSites>>, id: string): Edit[] {
  const out = new Map<string, Edit>();
  for (const f of analysis.report.findings) {
    if (f.id !== id) continue;
    for (const raw of analysis.sites.get(f.variant)?.raws ?? []) {
      const e = editSite(raw, (file) => analysis.texts.get(file));
      if (e) out.set(`${e.file}|${e.start}|${e.end}`, e);
    }
  }
  return [...out.values()];
}

function placeOf(text: string, e: Edit): PathLocation {
  const before = text.slice(0, e.start).split('\n');
  return {
    file: e.file,
    line: before.length,
    column: (before[before.length - 1]?.length ?? 0) + 1,
  };
}
