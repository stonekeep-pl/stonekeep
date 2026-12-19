import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { StonekeepError } from './errors.js';

const entry = z.record(z.unknown());
const schema = z
  .object({
    version: z.literal(1),
    retentionApprovals: z.array(entry).default([]),
    confirmations: z.array(entry).default([]),
  })
  .strict();

/** Decisions of people about one request. The entries are checked where they are used. */
export interface RequestDecisions {
  retentionApprovals: Record<string, unknown>[];
  confirmations: Record<string, unknown>[];
}

/** Read the YAML file given to `stonekeep request-status --decisions`. */
export function parseRequestDecisions(yamlText: string): RequestDecisions {
  let raw: unknown;
  try {
    raw = parseYaml(yamlText, { schema: 'core' }); // dates stay text
  } catch {
    throw new StonekeepError('CONFIG', 'The decisions file is not valid YAML');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new StonekeepError(
      'CONFIG',
      'The decisions file needs `version: 1` and the lists `retentionApprovals` and `confirmations`',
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
    raw = parseYaml(yamlText, { schema: 'core' });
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
