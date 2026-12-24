import { printable } from '@stonekeep/core';
import { connectorConfigSchema } from '@stonekeep/core/connector-config';
import { stringify } from 'yaml';
import type { SchemaMetadata } from './metadata.js';
import type { Proposal } from './proposal.js';

export interface RenderedProposal {
  /** Connector config object (validated). */
  config: Record<string, unknown>;
  yaml: string;
  /** Entries dropped because they reference names absent from the metadata, etc. */
  warnings: string[];
}

const HEADER = `# stonekeep.connector.yaml — proposed by \`stonekeep setup\` from schema metadata only.
# Review every entry: the proposal is a starting point, not legal advice.
`;

const MAX_NOTES = 20;
const MAX_TEXT = 300;

/** Text a model wrote, as one line that a terminal and a YAML comment cannot misread, and not endless. */
function modelText(text: string, max = MAX_TEXT): string {
  const line = printable(text.slice(0, max).replace(/\s+/g, ' '));
  return text.length > max ? `${line}... [cut, ${text.length} characters]` : line;
}

/** `model`: who wrote the notes and reasons. Without it they come from the local rules. */
function renderNotes(
  notes: readonly string[],
  model: string | undefined,
  reasons: boolean,
): string {
  const lines = notes.slice(0, MAX_NOTES).map((n) => `#  - ${modelText(n)}\n`);
  if (notes.length > MAX_NOTES)
    lines.push(`#  - [${notes.length - MAX_NOTES} more notes left out]\n`);
  if (model === undefined) return lines.length > 0 ? `# Review notes:\n${lines.join('')}` : '';
  return (
    (reasons
      ? `# The reasons under "retain" were written by the model ${modelText(model)}. Check each one.\n`
      : '') +
    (lines.length > 0
      ? `# Notes written by the model ${modelText(model)}, not by Stonekeep. They can be wrong:\n${lines.join('')}`
      : '')
  );
}

/**
 * Turn a proposal into a connector config. Unknown entities/columns are
 * dropped (models can hallucinate names). `connection`, `saas`, `consent`
 * and other settings in an existing config are kept as they are — the
 * assistant never touches credentials or connections.
 */
export function renderProposal(
  proposal: Proposal,
  metadata: SchemaMetadata,
  existing?: Record<string, unknown>,
  options: { model?: string } = {},
): RenderedProposal {
  const warnings: string[] = [];
  const cols = new Map(
    metadata.entities.map((e) => [e.name, new Set(e.columns.map((c) => c.name))]),
  );
  const hasTable = (t: string, where: string): boolean => {
    if (cols.has(t)) return true;
    warnings.push(`${where}: unknown table "${modelText(t, 80)}" dropped`);
    return false;
  };
  const hasColumn = (t: string, c: string, where: string): boolean => {
    if (cols.get(t)?.has(c) === true) return true;
    warnings.push(`${where}: unknown column "${t}.${modelText(c, 80)}" dropped`);
    return false;
  };

  const tables: Record<string, Record<string, unknown>> = {};
  const table = (t: string): Record<string, unknown> => (tables[t] ??= {});

  for (const r of proposal.retain) {
    if (!hasTable(r.table, 'retain') || r.table === proposal.subject.table) continue;
    table(r.table).retain = {
      reason: modelText(r.reason),
      reference: null,
      anonymize: [...new Set(r.anonymize)].filter((c) => hasColumn(r.table, c, 'retain.anonymize')),
    };
  }
  const seen = new Set<string>();
  for (const fk of proposal.foreignKeys) {
    const relation = JSON.stringify([fk.table, fk.column, fk.references]);
    if (seen.has(relation)) continue;
    seen.add(relation);
    const [refTable = '', refCol = ''] = fk.references.split('.');
    if (
      !hasTable(fk.table, 'foreignKeys') ||
      !hasColumn(fk.table, fk.column, 'foreignKeys') ||
      !hasTable(refTable, 'foreignKeys.references') ||
      !hasColumn(refTable, refCol, 'foreignKeys.references')
    )
      continue;
    const t = table(fk.table);
    t.foreignKeys = [
      ...((t.foreignKeys as unknown[] | undefined) ?? []),
      { column: fk.column, references: `${refTable}.${refCol}` },
    ];
  }
  for (const ex of proposal.exclude) {
    if (hasTable(ex, 'exclude') && ex !== proposal.subject.table) table(ex).exclude = true;
  }
  const maskColumns: Record<string, string> = {};
  for (const m of proposal.mask) {
    if (m.strategy !== 'keep' && hasTable(m.table, 'mask') && hasColumn(m.table, m.column, 'mask'))
      maskColumns[`${m.table}.${m.column}`] = m.strategy;
  }

  let subject = proposal.subject;
  if (
    !hasTable(subject.table, 'subject') ||
    !hasColumn(subject.table, subject.key, 'subject.key')
  ) {
    subject = { table: modelText(subject.table, 128), key: modelText(subject.key, 128) };
    warnings.push(
      'subject: the proposed subject does not exist in the metadata; fix it before use',
    );
  }

  const base = existing ?? {};
  const existingMask = (base.mask as Record<string, unknown> | undefined) ?? {};
  const config: Record<string, unknown> = {
    version: 1,
    connector: 'postgres',
    ...base,
    subject,
    tables,
    mask: { ...existingMask, columns: maskColumns },
  };
  const valid = connectorConfigSchema.safeParse(config);
  if (!valid.success) {
    for (const i of valid.error.issues) warnings.push(`invalid: ${i.path.join('.')}: ${i.message}`);
  }
  const reasons = Object.values(tables).some((t) => t.retain !== undefined);
  const notes = renderNotes(proposal.notes, options.model, reasons);
  return { config, yaml: `${HEADER}${notes}${stringify(config, { lineWidth: 0 })}`, warnings };
}
