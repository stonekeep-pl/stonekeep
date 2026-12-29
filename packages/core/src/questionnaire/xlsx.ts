import { StonekeepError } from '../errors.js';
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, neutralizeCell, restoreCell } from './csv.js';
import { readZip, writeZip, type ZipEntry } from './zip.js';

/** What this reader accepts. Everything else is refused with a sentence, never skipped quietly. */
const MAX_CELLS = 400_000;
const MAX_SHARED_STRINGS = 200_000;
const MAX_WARNINGS = 10;

export interface Sheet {
  name: string;
  rows: string[][];
}

export interface XlsxContent {
  sheets: Sheet[];
  /** Things that were not used, in Polish: formulas, hidden sheets. */
  warnings: string[];
}

const refuse = (why: string): never => {
  throw new StonekeepError('CONFIG', `Plik XLSX został odrzucony: ${why}.`);
};

// ---------------------------------------------------------------------------------------------
// XML helpers. No XML parser: a DOCTYPE or an ENTITY is refused, so nothing can expand.

const ENTITY = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|lt|gt|amp|quot|apos);/g;

function decodeXml(text: string): string {
  return text.replace(ENTITY, (_all, body: string) => {
    switch (body) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const code = body.startsWith('#x')
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : '';
      }
    }
  });
}

function xmlText(entry: ZipEntry | undefined, what: string): string {
  if (entry === undefined) return refuse(`brakuje części ${what}`);
  const text = new TextDecoder('utf-8').decode(entry.data);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return refuse('plik zawiera deklarację DOCTYPE lub ENTITY');
  return text;
}

interface Tag {
  attrs: Record<string, string>;
  inner: string;
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of source.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    attrs[m[1] as string] = decodeXml((m[2] ?? m[3]) as string);
  return attrs;
}

/** Every `<name ...>...</name>` or `<name .../>` in the text, not nested in itself. */
function* tags(xml: string, name: string): Generator<Tag> {
  const open = `<${name}`;
  let at = 0;
  for (;;) {
    const start = xml.indexOf(open, at);
    if (start < 0) return;
    const after = xml[start + open.length];
    if (
      after !== ' ' &&
      after !== '>' &&
      after !== '/' &&
      after !== '\n' &&
      after !== '\r' &&
      after !== '\t'
    ) {
      at = start + open.length;
      continue;
    }
    let end = start + open.length;
    let quote = '';
    for (; end < xml.length; end += 1) {
      const ch = xml[end] as string;
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (end >= xml.length) return;
    const head = xml.slice(start + open.length, end);
    const selfClosing = head.endsWith('/');
    const attrs = parseAttrs(selfClosing ? head.slice(0, -1) : head);
    if (selfClosing) {
      yield { attrs, inner: '' };
      at = end + 1;
      continue;
    }
    const close = xml.indexOf(`</${name}>`, end + 1);
    if (close < 0) return;
    yield { attrs, inner: xml.slice(end + 1, close) };
    at = close + name.length + 3;
  }
}

/** The text of every `<t>` in a string item, without phonetic runs. */
function textOf(inner: string): string {
  const clean = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const t of tags(clean, 't')) out += decodeXml(t.inner);
  return out;
}

function columnIndex(ref: string): number {
  const letters = /^([A-Z]{1,3})/.exec(ref)?.[1];
  if (letters === undefined) return -1;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const columnName = (index: number): string => {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

// ---------------------------------------------------------------------------------------------
// Reader

/** Read the cell values of every visible sheet. Formulas are never run: only the saved value is read. */
export function readXlsx(bytes: Uint8Array): XlsxContent {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  )
    refuse('plik jest zaszyfrowany albo w starym formacie .xls; zapisz go jako zwykły .xlsx');
  const entries = readZip(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  for (const e of entries) {
    if (
      /(^|\/)vbaProject\.bin$/i.test(e.name) ||
      /(^|\/)macrosheets\//i.test(e.name) ||
      /vbaData\.xml$/i.test(e.name)
    )
      refuse('plik zawiera makra (xlsm); zapisz go jako .xlsx bez makr');
  }
  const types = xmlText(byName.get('[Content_Types].xml'), '[Content_Types].xml');
  if (/macroEnabled|vbaProject/i.test(types))
    refuse('plik zawiera makra (xlsm); zapisz go jako .xlsx bez makr');

  const warnings: string[] = [];
  const warn = (text: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(text);
  };

  const workbook = xmlText(byName.get('xl/workbook.xml'), 'xl/workbook.xml');
  const relsXml = xmlText(byName.get('xl/_rels/workbook.xml.rels'), 'xl/_rels/workbook.xml.rels');
  const targets = new Map<string, string>();
  for (const rel of tags(relsXml, 'Relationship')) {
    const id = rel.attrs.Id;
    const target = rel.attrs.Target;
    if (id === undefined || target === undefined) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    targets.set(id, path.replace(/\/\.\//g, '/'));
  }

  const shared: string[] = [];
  const sharedEntry = byName.get('xl/sharedStrings.xml');
  if (sharedEntry !== undefined) {
    const sharedXml = xmlText(sharedEntry, 'xl/sharedStrings.xml');
    for (const si of tags(sharedXml, 'si')) {
      if (shared.length >= MAX_SHARED_STRINGS) refuse('za dużo tekstów w skoroszycie');
      shared.push(textOf(si.inner));
    }
  }

  const sheets: Sheet[] = [];
  let cells = 0;
  let formulas = 0;
  for (const s of tags(workbook, 'sheet')) {
    const name = s.attrs.name ?? 'Arkusz';
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') {
      warn(`Pominięto ukryty arkusz „${name}”.`);
      continue;
    }
    const target = targets.get(s.attrs['r:id'] ?? '');
    const entry = target === undefined ? undefined : byName.get(target);
    if (entry === undefined) refuse(`brakuje arkusza „${name}”`);
    const xml = xmlText(entry, `arkusza ${name}`);
    const grid = new Map<number, Map<number, string>>();
    let nextRow = 0;
    for (const row of tags(xml, 'row')) {
      const declared = row.attrs.r !== undefined ? Number(row.attrs.r) - 1 : nextRow;
      const rowIndex = Number.isInteger(declared) && declared >= 0 ? declared : nextRow;
      nextRow = rowIndex + 1;
      if (rowIndex > MAX_TABLE_ROWS + 1000) refuse('arkusz jest za duży');
      let nextCol = 0;
      for (const c of tags(row.inner, 'c')) {
        cells += 1;
        if (cells > MAX_CELLS) refuse('arkusz ma za dużo komórek');
        const ref = c.attrs.r ?? '';
        const col = ref !== '' ? columnIndex(ref) : nextCol;
        if (col < 0) refuse('uszkodzony adres komórki');
        nextCol = col + 1;
        if (col >= MAX_TABLE_COLUMNS) refuse(`arkusz ma więcej niż ${MAX_TABLE_COLUMNS} kolumn`);
        const hasFormula = /<f[\s>/]/.test(c.inner);
        if (hasFormula) {
          formulas += 1;
          warn(
            `Komórka ${ref || '?'} w arkuszu „${name}” zawiera formułę. Użyto zapisanej wartości; formuły nie są wykonywane.`,
          );
        }
        let value = '';
        const t = c.attrs.t ?? 'n';
        if (t === 's') {
          const idx = Number(/<v>([^<]*)<\/v>/.exec(c.inner)?.[1]);
          value = Number.isInteger(idx) ? (shared[idx] ?? '') : '';
        } else if (t === 'inlineStr') {
          value = textOf(/<is[\s>][\s\S]*<\/is>/.exec(c.inner)?.[0] ?? '');
        } else if (t === 'e') {
          value = '';
        } else {
          value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(c.inner)?.[1] ?? '');
        }
        if (value === '') continue;
        let line = grid.get(rowIndex);
        if (line === undefined) {
          line = new Map();
          grid.set(rowIndex, line);
        }
        line.set(col, restoreCell(value));
      }
    }
    const rows: string[][] = [];
    for (const index of [...grid.keys()].sort((a, b) => a - b)) {
      const line = grid.get(index) as Map<number, string>;
      const width = [...line.keys()].reduce((w, k) => Math.max(w, k + 1), -Infinity);
      const dense = Array.from({ length: width }, (_, i) => line.get(i) ?? '');
      if (dense.some((v) => v.trim() !== '')) rows.push(dense);
      if (rows.length > MAX_TABLE_ROWS) refuse('arkusz ma za dużo wierszy');
    }
    sheets.push({ name, rows });
  }
  if (formulas > MAX_WARNINGS)
    warnings.push(`Razem komórek z formułą: ${formulas}. Żadnej nie wykonano.`);
  if (sheets.length === 0) refuse('skoroszyt nie ma widocznego arkusza');
  return { sheets, warnings };
}

// ---------------------------------------------------------------------------------------------
// Writer

export interface SheetSpec {
  name: string;
  rows: readonly (readonly string[])[];
  /** Column widths in characters. */
  widths?: readonly number[];
  /** A list of allowed values for the cells of one column (zero based), below the header. */
  list?: { column: number; values: readonly string[] };
}

// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

const escapeXml = (text: string): string =>
  text
    .replace(INVALID_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function sheetXml(spec: SheetSpec): string {
  const lastColumn = spec.rows.reduce((w, r) => Math.max(w, r.length), 1);
  const widths = spec.widths ?? [];
  const cols = Array.from({ length: lastColumn }, (_, i) => {
    const w = widths[i] ?? 18;
    return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
  }).join('');
  const rows = spec.rows
    .map((row, r) => {
      const cells = row
        .map((value, c) => {
          if (value === '') return '';
          const style = r === 0 ? 1 : 2;
          // Always an inline string: a cell is text, never a formula, whatever it starts with.
          const text = escapeXml(neutralizeCell(value));
          return `<c r="${columnName(c)}${r + 1}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const validation =
    spec.list === undefined
      ? ''
      : `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${columnName(spec.list.column)}2:${columnName(spec.list.column)}${Math.max(2, spec.rows.length + 200)}"><formula1>"${escapeXml(spec.list.values.join(','))}"</formula1></dataValidation></dataValidations>`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${rows}</sheetData>${validation}</worksheet>`
  );
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE8E4DA"/><bgColor indexed="64"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
  '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs>' +
  '</styleSheet>';

/** Write a workbook of text cells. Same input, same bytes. */
export function writeXlsx(sheets: readonly SheetSpec[]): Uint8Array {
  if (sheets.length === 0)
    throw new StonekeepError('CONFIG', 'Skoroszyt wymaga co najmniej jednego arkusza.');
  const names = sheets.map((s) => s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31));
  const entries: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          sheets
            .map(
              (_s, i) =>
                `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
            )
            .join('') +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
          names
            .map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
            .join('') +
          '</sheets></workbook>',
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          sheets
            .map(
              (_s, i) =>
                `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
            )
            .join('') +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
    },
    { name: 'xl/styles.xml', data: encode(STYLES) },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encode(sheetXml(s)),
    })),
  ];
  return writeZip(entries);
}
