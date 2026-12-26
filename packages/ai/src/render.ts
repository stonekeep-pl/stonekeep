import { printable } from '@stonekeep/core';
import { connectorConfigSchema } from '@stonekeep/core/connector-config';
import { stringify } from 'yaml';
import { ACCOUNTING_REASON, OFFLINE_NOTE } from './heuristic.js';
import type { SchemaMetadata } from './metadata.js';
import type { Proposal } from './proposal.js';

export interface RenderedProposal {
  /** Connector config object (validated). */
  config: Record<string, unknown>;
  yaml: string;
  /** Entries dropped because they reference names absent from the metadata, etc. */
  warnings: string[];
}

type FileLang = 'pl' | 'en';

/** The comments of the file, in the language of the project. Names of keys stay as the program reads them. */
const WORDS = {
  en: {
    header: `# stonekeep.connector.yaml — proposed by \`stonekeep setup\` from schema metadata only.
# Review every entry: the proposal is a starting point, not legal advice.
`,
    more: (n: number) => `[${n} more notes left out]`,
    review: '# Review notes:',
    reasons: (model: string) =>
      `# The reasons under "retain" were written by the model ${model}. Check each one.`,
    byModel: (model: string) =>
      `# Notes written by the model ${model}, not by Stonekeep. They can be wrong:`,
    offline: OFFLINE_NOTE,
  },
  pl: {
    header: `# stonekeep.connector.yaml: propozycja polecenia \`stonekeep setup\`, tylko z nazw tabel i kolumn.
# Sprawdź każdy wpis: to punkt wyjścia, a nie porada prawna.
`,
    more: (n: number) => `[pominięto kolejne uwagi: ${n}]`,
    review: '# Uwagi do sprawdzenia:',
    reasons: (model: string) => `# Powody pod "retain" napisał model ${model}. Sprawdź każdy.`,
    byModel: (model: string) =>
      `# Te uwagi napisał model ${model}, a nie Stonekeep. Mogą być błędne:`,
    offline: 'Propozycja z reguł programu, bez sieci: sprawdź każdy wpis przed użyciem.',
  },
} as const;

/** `ACCOUNTING_REASON` for a file in Polish. */
export const ACCOUNTING_REASON_PL =
  'Dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)';

const MAX_NOTES = 20;
const MAX_TEXT = 300;

/** Text a model wrote, as one line that a terminal and a YAML comment cannot misread, and not endless. */
function modelText(text: string, max = MAX_TEXT, lang: FileLang = 'en'): string {
  const line = printable(text.slice(0, max).replace(/\s+/g, ' '));
  return text.length > max ? `${line}... ${cutMark(text.length, lang)}` : line;
}

/** The mark after a text that was cut, with the length it had. */
export const cutMark = (length: number, lang: FileLang): string =>
  lang === 'pl' ? `[ucięto, cały tekst ma znaków: ${length}]` : `[cut, ${length} characters]`;

/** The same mark inside a sentence that was made in English and is said in Polish. */
export const cutMarksPl = (text: string): string =>
  text.replace(/\[cut, (\d+) characters\]/g, (_, length: string) => cutMark(Number(length), 'pl'));

/** `model`: who wrote the notes and reasons. Without it they come from the local rules. */
function renderNotes(
  notes: readonly string[],
  model: string | undefined,
  reasons: boolean,
  lang: FileLang,
): string {
  const w = WORDS[lang];
  // the note of the local rules is a sentence of this program; a note of a model stays as it wrote it
  const lines = notes
    .slice(0, MAX_NOTES)
    .map(
      (n) =>
        `#  - ${model === undefined && n === OFFLINE_NOTE ? w.offline : modelText(n, MAX_TEXT, lang)}\n`,
    );
  if (notes.length > MAX_NOTES) lines.push(`#  - ${w.more(notes.length - MAX_NOTES)}\n`);
  if (model === undefined) return lines.length > 0 ? `${w.review}\n${lines.join('')}` : '';
  return (
    (reasons ? `${w.reasons(modelText(model, MAX_TEXT, lang))}\n` : '') +
    (lines.length > 0 ? `${w.byModel(modelText(model, MAX_TEXT, lang))}\n${lines.join('')}` : '')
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
  options: { model?: string; lang?: FileLang } = {},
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
      // the sentence of the local rules is this program's own; a reason of a model stays as it wrote it
      reason:
        options.lang === 'pl' && r.reason === ACCOUNTING_REASON
          ? ACCOUNTING_REASON_PL
          : modelText(r.reason, MAX_TEXT, options.lang),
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
  const lang = options.lang ?? 'en';
  const notes = renderNotes(proposal.notes, options.model, reasons, lang);
  return {
    config,
    yaml: `${WORDS[lang].header}${notes}${stringify(config, { lineWidth: 0 })}`,
    warnings,
  };
}
