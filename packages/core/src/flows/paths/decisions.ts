/**
 * Decisions of people about paths: "the courier has to have the phone number, agreed with X until Y".
 * A decision belongs to one organisation and one project. The same field in the same file of another
 * shop stays open, even when the file with decisions is copied there.
 */
import { z } from 'zod';
import { StonekeepError } from '../../errors.js';
import { formatZodError } from '../../rules.js';
import { digest } from './ids.js';
import type { PathFinding, PathReport } from './report.js';

export const DECISIONS_FILENAME = 'stonekeep-flows-decisions.json';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), {
    message: 'not a date',
  });
const decisionSchema = z
  .object({
    organization: z.string().min(1).max(120),
    project: z.string().min(1).max(120),
    id: z.string().regex(/^[0-9a-f]{16}$/),
    /** Covers only the value in this form: agreed when masked is not agreed when plain. */
    variant: z.string().regex(/^[0-9a-f]{16}$/),
    /** Fields of the data map it was made for. Decisions made before 2026-12-20 have none. */
    fieldIds: z.array(z.string().min(1)).optional(),
    /** `src/a.ts:12:3`, where the path ended: a renamed model gives it another id at the same place. */
    place: z.string().min(1).max(500).optional(),
    /** For people who read the file: names from the code only. */
    about: z.string().max(300),
    owner: z.string().min(1).max(120),
    reason: z.string().min(5).max(500),
    decidedOn: day,
    until: day,
  })
  .strict();
const fileSchema = z.object({ version: z.literal(1), decisions: z.array(decisionSchema) }).strict();

export type PathDecision = z.output<typeof decisionSchema>;
export type PathDecisions = z.output<typeof fileSchema>;

export function parseDecisions(json: unknown, source: string): PathDecisions {
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success)
    throw new StonekeepError('CONFIG', `Invalid ${source}:\n${formatZodError(parsed.error)}`);
  return parsed.data;
}

const placeOf = ({ sink }: PathFinding): string =>
  `${sink.location.file}:${sink.location.line}:${sink.location.column}`;

/**
 * The path that this decision was about, when only the model has got another name: the same field goes
 * to the same recipient at the same place and in the same form.
 */
function renamed(d: PathDecision, report: PathReport): PathFinding | undefined {
  if (d.place === undefined) return undefined;
  const [what = '', to] = d.about.split(' -> ');
  const same = report.findings.filter((f) => {
    const forms = [...new Set(f.transformations.map((t) => t.kind))].sort();
    return (
      placeOf(f) === d.place &&
      pathTitle(f).split(' -> ')[1] === to &&
      f.source.field.toLowerCase() === what.slice(what.lastIndexOf('.') + 1).toLowerCase() &&
      digest([d.id, ...forms]) === d.variant
    );
  });
  return same.length === 1 ? same[0] : undefined;
}

export function pathTitle(f: PathFinding): string {
  return `${f.source.entity}.${f.source.field} -> ${f.sink.kind}:${f.sink.recipient.name}`;
}

/** A new decision. The scope has to be written in the configuration: a folder name is too weak. */
export function decide(
  report: PathReport,
  id: string,
  by: { owner: string; reason: string; until: string; today: string },
): PathDecision[] {
  const { organization, project, projectFrom } = report.scope;
  if (projectFrom !== 'configuration' || organization === '-')
    throw new StonekeepError(
      'CONFIG',
      'a decision needs "flows.organization" and "flows.project" in stonekeep.config.json, so that it does not count for another shop',
    );
  const found = report.findings.filter((f) => f.id === id);
  if (found.length === 0)
    throw new StonekeepError('CONFIG', `there is no path ${id} in this project`);
  if (by.until <= by.today)
    throw new StonekeepError('CONFIG', 'the last day of a decision must be in the future');
  return found.map((f) => {
    const parsed = decisionSchema.safeParse({
      organization,
      project,
      id,
      variant: f.variant,
      fieldIds: f.source.fieldIds,
      place: placeOf(f),
      about: pathTitle(f).slice(0, 300),
      owner: by.owner,
      reason: by.reason,
      decidedOn: by.today,
      until: by.until,
    });
    if (!parsed.success)
      throw new StonekeepError('CONFIG', `Invalid decision:\n${formatZodError(parsed.error)}`);
    return parsed.data;
  });
}

/** The path of the decision, by the id it has now or by one it had. */
function isAbout(d: PathDecision, f: PathFinding | undefined): boolean {
  return f?.id === d.id || f?.former?.some((x) => x.id === d.id) === true;
}

/** Nobody has agreed to a field that the decision does not name. */
function covers(d: PathDecision, f: PathFinding | undefined): boolean {
  if (d.fieldIds === undefined) return f?.source.severalTables !== true;
  const agreed = new Set(d.fieldIds);
  return f?.source.fieldIds.every((id) => agreed.has(id)) === true;
}

export interface MovedDecision {
  /** Fields or id as they are written now. */
  id: string;
  state: 'moved' | 'ambiguous';
  to?: string;
  candidates?: string[];
}

/**
 * Decisions with the names and ids of today. `find` gives the ids of the fields that a name fits. What
 * fits several fields stays as it is and decides about nothing: only a person knows what was meant.
 */
export function moveDecisions(
  file: PathDecisions,
  report: PathReport,
  find: (name: string) => readonly string[],
): { items: MovedDecision[]; decisions: PathDecisions } {
  const items: MovedDecision[] = [];
  const known = new Map<string, PathFinding>();
  for (const f of report.findings) for (const x of f.former ?? []) known.set(x.variant, f);
  for (const f of report.findings) known.set(f.variant, f);
  const { organization, project } = report.scope;
  const decisions = file.decisions.map((d): PathDecision => {
    if (d.organization !== organization || d.project !== project) return d;
    const old = d.fieldIds?.join(', ') ?? d.about;
    const fits = (d.fieldIds ?? []).map((id) => [...find(id)]);
    const open = fits.filter((ids) => ids.length > 1).flat();
    const f = known.get(d.variant);
    const now = f ?? renamed(d, report);
    if (open.length > 0 || (!f && now?.source.severalTables === true)) {
      items.push({
        id: old,
        state: 'ambiguous',
        candidates: open.length > 0 ? open : (now?.source.fieldIds ?? []),
      });
      return d;
    }
    const names = d.fieldIds?.map((id, i) => fits[i]?.[0] ?? id);
    const next: PathDecision = {
      ...d,
      ...(names && { fieldIds: names }),
      ...(now && { id: now.id, variant: now.variant }),
      ...(now && !f && { fieldIds: now.source.fieldIds, about: pathTitle(now).slice(0, 300) }),
    };
    const fields = next.fieldIds?.join(', ') ?? next.about;
    if (fields !== old) items.push({ id: old, state: 'moved', to: fields });
    else if (next.id !== d.id) items.push({ id: d.id, state: 'moved', to: next.id });
    else return d;
    return next;
  });
  return { items, decisions: { ...file, decisions } };
}

/** Adds `decisions` to the report. Findings stay in it: an accepted path is still a path. */
export function applyDecisions(
  report: PathReport,
  decisions: readonly PathDecision[],
  today: string,
): void {
  const { organization, project } = report.scope;
  const out: NonNullable<PathReport['decisions']> = { accepted: [], ignored: [] };
  const variants = new Map<string, PathFinding>();
  const ids = new Set<string>();
  // the earlier ids first, so that a present one always wins
  for (const f of report.findings)
    for (const x of f.former ?? []) {
      variants.set(x.variant, f);
      ids.add(x.id);
    }
  for (const f of report.findings) {
    variants.set(f.variant, f);
    ids.add(f.id);
  }
  for (const d of decisions) {
    if (d.organization !== organization || d.project !== project)
      out.ignored.push({ id: d.id, why: 'other_scope' });
    else if (d.until < today) out.ignored.push({ id: d.id, why: 'expired' });
    else if (!ids.has(d.id))
      out.ignored.push({ id: d.id, why: renamed(d, report) ? 'model_renamed' : 'no_such_path' });
    else if (!isAbout(d, variants.get(d.variant)))
      out.ignored.push({ id: d.id, why: 'other_variant' });
    else if (!covers(d, variants.get(d.variant)))
      out.ignored.push({ id: d.id, why: 'other_fields' });
    else {
      const f = variants.get(d.variant);
      const { id, variant } = f ?? d;
      out.accepted.push({ id, variant, owner: d.owner, until: d.until });
    }
  }
  report.decisions = out;
}

/** Findings without a decision that counts. */
export function openFindings(report: PathReport): PathFinding[] {
  const accepted = new Set((report.decisions?.accepted ?? []).map((a) => a.variant));
  return report.findings.filter((f) => !accepted.has(f.variant));
}
