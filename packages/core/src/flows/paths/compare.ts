/** What changed between two versions of a project: new recipients, masking that went away, paths gone. */
import { nothingRead } from './analyse.js';
import type { PathComparison, PathFinding, PathReport, TransformKind } from './report.js';

export function comparePaths(
  base: PathReport,
  head: PathReport,
  baseName: string,
  baseIncomplete = base.coverage.unread.length > 0 || nothingRead(base.coverage),
): PathComparison {
  const before = byId(base.findings);
  const now = byId(head.findings);
  const out: PathComparison = {
    base: baseName,
    new: [],
    changed: [],
    removed: [],
    unchanged: [],
    morePlaces: [],
    baseIncomplete,
  };
  for (const [id, findings] of now) {
    const old = before.get(id);
    if (!old) {
      out.new.push(id);
      continue;
    }
    const known = new Set(old.map((f) => f.variant));
    if (findings.some((f) => !known.has(f.variant)))
      out.changed.push({ id, before: transforms(old), after: transforms(findings) });
    else {
      out.unchanged.push(id);
      if (places(findings) > places(old)) out.morePlaces.push(id);
    }
  }
  for (const [id, findings] of before) if (!now.has(id)) out.removed.push(...findings);
  return out;
}

function byId(findings: readonly PathFinding[]): Map<string, PathFinding[]> {
  const out = new Map<string, PathFinding[]>();
  for (const f of findings) {
    const list = out.get(f.id) ?? [];
    list.push(f);
    out.set(f.id, list);
  }
  return out;
}

const places = (findings: readonly PathFinding[]): number =>
  findings.reduce((n, f) => n + 1 + f.alsoAt.length, 0);

const transforms = (findings: readonly PathFinding[]): TransformKind[][] =>
  findings.map((f) => [...new Set(f.transformations.map((t) => t.kind))].sort());
