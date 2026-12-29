import { StonekeepError } from '../errors.js';

/** Limits for a spreadsheet that comes from outside. */
export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_TABLE_ROWS = 20_000;
export const MAX_TABLE_COLUMNS = 100;
export const MAX_CELL_CHARS = 32_000;

export type Delimiter = ';' | ',' | '\t';

/** Cells that a spreadsheet program would run as a formula (OWASP "CSV injection"). */
const DANGEROUS_START = /^(?:[=+\-@\t\r]| +[=+\-@])/;
const ESCAPED_START = /^'(?:[=+\-@\t\r]| +[=+\-@])/;

/**
 * Make a text safe to open in a spreadsheet: a cell that starts with `=`, `+`, `-`, `@`, a tab or
 * a carriage return gets an apostrophe in front, so the program shows it as text.
 */
export function neutralizeCell(text: string): string {
  return DANGEROUS_START.test(text) ? `'${text}` : text;
}

/** Undo `neutralizeCell` for a file we wrote ourselves, so that an unchanged cell stays unchanged. */
export function restoreCell(text: string): string {
  return ESCAPED_START.test(text) ? text.slice(1) : text;
}

/**
 * Decode the bytes of a CSV file: UTF-8 (with or without a byte order mark), UTF-16 with a mark
 * (what Excel calls "Unicode text") or, when the bytes are not valid UTF-8, Windows-1250, the
 * code page of Polish Excel.
 */
export function decodeTextBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const start =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start));
  } catch {
    try {
      return new TextDecoder('windows-1250').decode(bytes.subarray(start));
    } catch {
      throw new StonekeepError(
        'CONFIG',
        'Nie można odczytać kodowania pliku CSV. Zapisz go jako UTF-8.',
      );
    }
  }
}

/** The delimiter that splits the first line (outside quotes) into most cells; `;` when unclear. */
export function detectDelimiter(text: string): Delimiter {
  const counts: Record<Delimiter, number> = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < text.length && i < 64 * 1024; i += 1) {
    const ch = text[i] as string;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      // a first line `sep=;` written by Excel is not data
      if (/^sep=./.test(text)) {
        const marked: string = text.slice(4, 5);
        if (marked === ';' || marked === ',' || marked === '\t') return marked;
      }
      break;
    } else if (!quoted && ch in counts) counts[ch as Delimiter] += 1;
  }
  const ranked = (Object.entries(counts) as [Delimiter, number][]).sort(
    (a, b) => b[1] - a[1] || (a[0] === ';' ? -1 : 1),
  );
  const best = ranked[0];
  return best !== undefined && best[1] > 0 ? best[0] : ';';
}

/**
 * Read a CSV text (RFC 4180: quoted cells, doubled quotes, line breaks inside quotes). Cells are
 * text and nothing else: no cell is ever evaluated. Cells we neutralised on export are restored.
 */
export function parseCsv(text: string, delimiter?: Delimiter): string[][] {
  if (text.length > MAX_CSV_BYTES) throw new StonekeepError('CONFIG', 'Plik CSV jest za duży.');
  let body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (/^sep=.\r?\n/.test(body)) body = body.slice(body.indexOf('\n') + 1);
  const sep = delimiter ?? detectDelimiter(body);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let any = false;

  const endCell = () => {
    if (cell.length > MAX_CELL_CHARS)
      throw new StonekeepError(
        'CONFIG',
        'Plik CSV ma komórkę dłuższą niż dopuszczalne 32 000 znaków.',
      );
    row.push(cell);
    cell = '';
    if (row.length > MAX_TABLE_COLUMNS)
      throw new StonekeepError('CONFIG', `Plik CSV ma więcej niż ${MAX_TABLE_COLUMNS} kolumn.`);
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
    any = false;
    if (rows.length > MAX_TABLE_ROWS)
      throw new StonekeepError('CONFIG', `Plik CSV ma więcej niż ${MAX_TABLE_ROWS} wierszy.`);
  };

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    any = true;
    if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === sep) endCell();
    else if (ch === '\r') {
      if (body[i + 1] === '\n') i += 1;
      endRow();
    } else if (ch === '\n') endRow();
    else cell += ch;
  }
  if (quoted)
    throw new StonekeepError('CONFIG', 'Plik CSV jest uszkodzony: niezamknięty cudzysłów.');
  if (any || cell !== '' || row.length > 0) endRow();
  return rows.map((r) => r.map(restoreCell));
}

function quoteCell(cell: string, delimiter: Delimiter): string {
  const needs =
    cell.includes('"') ||
    cell.includes(delimiter) ||
    cell.includes('\n') ||
    cell.includes('\r') ||
    cell !== cell.trim();
  return needs ? `"${cell.replace(/"/g, '""')}"` : cell;
}

/**
 * Write rows as CSV (RFC 4180, CRLF). Every cell passes `neutralizeCell`. The default delimiter is
 * a semicolon and the text starts with a byte order mark: that is what Polish Excel opens correctly.
 */
export function emitCsv(
  rows: readonly (readonly string[])[],
  options: { delimiter?: Delimiter; bom?: boolean } = {},
): string {
  const delimiter = options.delimiter ?? ';';
  const lines = rows.map((r) =>
    r.map((cell) => quoteCell(neutralizeCell(cell), delimiter)).join(delimiter),
  );
  return `${options.bom === false ? '' : '\ufeff'}${lines.join('\r\n')}\r\n`;
}
