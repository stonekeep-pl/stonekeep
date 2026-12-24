import { parseDocument } from 'yaml';
import { z } from 'zod';
import { StonekeepError } from './errors.js';
import { looksPersonal } from './dsar/case.js';
import { parseYamlText } from './yaml-text.js';

const entry = z.record(z.unknown());
const schema = z
  .object({
    version: z.literal(1),
    retentionApprovals: z.array(entry).default([]),
    confirmations: z.array(entry).default([]),
    tasks: z.array(entry).default([]),
    requests: z.array(entry).default([]),
    extensions: z.array(entry).default([]),
  })
  .strict();

/** Decisions of people about one request. The entries are checked where they are used. */
export interface RequestDecisions {
  retentionApprovals: Record<string, unknown>[];
  confirmations: Record<string, unknown>[];
  /** Who does a manual step and until when. */
  tasks: Record<string, unknown>[];
  /** The day on which the request of a report arrived. One for each report. */
  requests: Record<string, unknown>[];
  /** Why the period was extended, and when the person was told. */
  extensions: Record<string, unknown>[];
}

/** What the entries of each list may say. Anything else is a typo or a remark, and nobody reads it. */
const FIELDS: Readonly<Record<keyof RequestDecisions, readonly string[]>> = {
  retentionApprovals: [
    ...['connector', 'resource', 'reference', 'approvedBy', 'approvedOn', 'reviewBy'],
  ],
  confirmations: [...['report', 'connector', 'resource', 'confirmedBy', 'confirmedOn', 'evidence']],
  tasks: ['report', 'connector', 'resource', 'assignedTo', 'assignedOn', 'dueOn'],
  requests: ['report', 'receivedOn'],
  extensions: ['report', 'personToldOn', 'reason'],
};

/** Fields of the file that count for nothing, as `confirmations[0].evidance`. Never their values. */
export const unknownDecisionFields = (decisions: RequestDecisions): string[] =>
  (Object.keys(FIELDS) as (keyof RequestDecisions)[]).flatMap((list) =>
    decisions[list].flatMap((e, i) =>
      Object.keys(e)
        .filter((key) => !FIELDS[list].includes(key))
        .map(
          (key) =>
            `${list}[${i}].${/^[\p{L}\p{N}_-]{1,40}$/u.test(key) && !looksPersonal(key) ? key : '(pominięto)'}`,
        ),
    ),
  );

/** The decisions file with more entries. Comments and the entries that are there stay. */
export function withRequestDecisions(
  yamlText: string | undefined,
  list: 'tasks' | 'confirmations' | 'requests' | 'extensions',
  entries: readonly Readonly<Record<string, unknown>>[],
): string {
  if (yamlText !== undefined) parseRequestDecisions(yamlText);
  const doc = parseDocument(yamlText ?? 'version: 1\n', { schema: 'core' });
  const present = doc.get(list) as { items?: unknown[] } | null | undefined;
  if (present?.items?.length) for (const e of entries) doc.addIn([list], e);
  else doc.set(list, doc.createNode(entries));
  return doc.toString({ lineWidth: 0 });
}

/** Read the YAML file given to `stonekeep request-status --decisions`. */
export function parseRequestDecisions(yamlText: string): RequestDecisions {
  let raw: unknown;
  try {
    raw = parseYamlText(yamlText, { schema: 'core' }); // dates stay text
  } catch {
    throw new StonekeepError('CONFIG', 'The decisions file is not valid YAML');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      'The decisions file needs `version: 1` and the lists `retentionApprovals`, `confirmations`, `tasks`, `requests` and `extensions`',
    );
  }
  return parsed.data;
}

const names = z.record(z.string().trim().min(1).max(200));
const labelsSchema = z
  .object({
    version: z.literal(1),
    project: z.string().min(1).optional(),
    tables: names.default({}),
    /** `users.pesel`: how the field is called in the report of a release. */
    fields: names.optional(),
    systems: names.default({}),
    resources: z.record(names).default({}),
  })
  .strict();

/** Plain names for the client report: what `users` or `postgres` is called in the business. */
export type ReportLabelsFile = Omit<z.output<typeof labelsSchema>, 'version'>;

/** Read the YAML file given to `stonekeep report create --labels`. */
export function parseReportLabels(yamlText: string): ReportLabelsFile {
  let raw: unknown;
  try {
    raw = parseYamlText(yamlText, { schema: 'core' });
  } catch {
    throw new StonekeepError('CONFIG', 'The labels file is not valid YAML');
  }
  const parsed = labelsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      'The labels file needs `version: 1` and may hold `project`, `tables`, `fields`, `systems` and `resources`',
    );
  }
  const { project, tables, fields, systems, resources } = parsed.data;
  return {
    ...(project !== undefined ? { project } : {}),
    ...(fields !== undefined ? { fields } : {}),
    tables,
    systems,
    resources,
  };
}
