import { StonekeepError } from '../errors.js';
import { decodeTextBytes, emitCsv, parseCsv, type Delimiter } from './csv.js';
import { assessQuestionnaire, type TimeContext } from './answers.js';
import { ANSWER_STATUSES, type QuestionnaireFile } from './model.js';
import {
  STATUS_COLUMN,
  evidenceRows,
  questionnaireRows,
  readTable,
  type ReadTable,
} from './table.js';
import { readXlsx, writeXlsx } from './xlsx.js';

export type TableFormat = 'csv' | 'xlsx';

export interface ReadFileResult {
  table: ReadTable;
  format: TableFormat;
  warnings: string[];
}

/** Tell CSV from XLSX by the extension and by the first bytes, and refuse what we do not read. */
export function readTableFile(bytes: Uint8Array, fileName: string): ReadFileResult {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsm') || lower.endsWith('.xlsb') || lower.endsWith('.xltm'))
    throw new StonekeepError(
      'CONFIG',
      'Pliki z makrami (.xlsm, .xlsb) nie są obsługiwane. Zapisz arkusz jako .xlsx bez makr albo jako CSV.',
    );
  if (lower.endsWith('.xls'))
    throw new StonekeepError(
      'CONFIG',
      'Stary format .xls nie jest obsługiwany. Zapisz arkusz jako .xlsx albo CSV.',
    );
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (lower.endsWith('.xlsx') || zip) {
    const content = readXlsx(bytes);
    let lastError: unknown;
    for (const sheet of content.sheets) {
      try {
        return { table: readTable(sheet.rows), format: 'xlsx', warnings: content.warnings };
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new StonekeepError('CONFIG', 'Nie znaleziono arkusza z pytaniami.');
  }
  if (!/\.(csv|txt|tsv)$/.test(lower))
    throw new StonekeepError('CONFIG', 'Obsługiwane pliki to .csv i .xlsx.');
  const text = decodeTextBytes(bytes);
  const delimiter: Delimiter | undefined = lower.endsWith('.tsv') ? '\t' : undefined;
  return { table: readTable(parseCsv(text, delimiter)), format: 'csv', warnings: [] };
}

/** The questionnaire as a file for a spreadsheet. CSV carries the questionnaire; XLSX also the evidence. */
export function exportTableFile(
  q: QuestionnaireFile,
  format: TableFormat,
  ctx: TimeContext,
  options: { delimiter?: Delimiter } = {},
): Uint8Array {
  const rows = questionnaireRows(q, ctx);
  if (format === 'csv')
    return new TextEncoder().encode(
      emitCsv(rows, options.delimiter !== undefined ? { delimiter: options.delimiter } : {}),
    );
  return writeXlsx([
    {
      name: 'Ankieta',
      rows,
      widths: [10, 22, 60, 70, 16, 40, 18, 50, 24, 14, 40],
      list: { column: STATUS_COLUMN, values: ANSWER_STATUSES },
    },
    {
      name: 'Dowody',
      rows: evidenceRows(q),
      widths: [8, 12, 16, 30, 60, 36, 40, 66, 22, 14, 14, 24, 50, 40],
    },
  ]);
}

export interface Summary {
  total: number;
  counts: Record<string, number>;
  gaps: number;
}

export function summarize(q: QuestionnaireFile, ctx: TimeContext): Summary {
  const counts: Record<string, number> = {};
  let gaps = 0;
  for (const a of assessQuestionnaire(q, ctx)) {
    const key = a.effective ?? 'bez oceny';
    counts[key] = (counts[key] ?? 0) + 1;
    if (a.gap) gaps += 1;
  }
  return { total: q.questions.length, counts, gaps };
}
