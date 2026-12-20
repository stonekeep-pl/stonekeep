import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { questionnaire as qn } from '../src/index.js';

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('CSV (RFC 4180)', () => {
  it('reads quotes, doubled quotes, line breaks inside a cell and Polish letters', () => {
    const text =
      'ID;Pytanie\r\n1;"Czy są ""kopie""; zapasowe?\nDruga linia"\r\n2;Zażółć gęślą jaźń\r\n';
    expect(qn.parseCsv(text)).toEqual([
      ['ID', 'Pytanie'],
      ['1', 'Czy są "kopie"; zapasowe?\nDruga linia'],
      ['2', 'Zażółć gęślą jaźń'],
    ]);
  });

  it('detects a semicolon, a comma and a tab, and honours a sep= line', () => {
    expect(qn.detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(qn.detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(qn.detectDelimiter('a\tb\tc')).toBe('\t');
    expect(qn.detectDelimiter('"a;b;c",d,e\n')).toBe(',');
    expect(qn.parseCsv('sep=,\r\na,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('strips a UTF-8 byte order mark and reads UTF-16 and Windows-1250 files', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('Pytanie;Ł\n')]);
    expect(qn.parseCsv(qn.decodeTextBytes(bom))).toEqual([['Pytanie', 'Ł']]);
    const utf16 = new Uint8Array([
      0xff,
      0xfe,
      ...new Uint8Array(
        new Uint16Array(Array.from({ length: 12 }, (_, n) => 'Pytanie;Żółć'.charCodeAt(n))).buffer,
      ),
    ]);
    expect(qn.decodeTextBytes(utf16)).toBe('Pytanie;Żółć');
    // "Zażółć" in Windows-1250: a byte sequence that is not valid UTF-8
    const cp1250 = new Uint8Array([0x5a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6]);
    expect(qn.decodeTextBytes(cp1250)).toBe('Zażółć');
  });

  it('refuses a file with an open quote and a file with too many columns', () => {
    expect(() => qn.parseCsv('a;"b\nc')).toThrow(/cudzysłów/);
    expect(() => qn.parseCsv(Array.from({ length: 101 }, (_, i) => i).join(';'))).toThrow(/kolumn/);
  });

  it('never evaluates a cell: a formula stays text', () => {
    const rows = qn.parseCsv('ID;Pytanie\n1;"=HYPERLINK(""http://x"";""y"")"\n2;=1+1\n');
    expect(rows[1]?.[1]).toBe('=HYPERLINK("http://x";"y")');
    expect(rows[2]?.[1]).toBe('=1+1');
  });

  it.each(['=1+1', '+48 600', '-2+3', '@SUM(A1)', '\tx', '\rx', ' =1+1'])(
    'neutralises a cell that starts like a formula on export: %j',
    (cell) => {
      const csv = qn.emitCsv([['A'], [cell]]);
      const written = csv.split('\r\n')[1] as string;
      expect(written.replace(/^"|"$/g, '').startsWith("'")).toBe(true);
      // and an unchanged cell comes back unchanged
      expect(qn.parseCsv(csv)[1]?.[0]).toBe(cell);
    },
  );

  it('leaves ordinary text alone', () => {
    expect(qn.neutralizeCell('Q-001')).toBe('Q-001');
    expect(qn.neutralizeCell('tekst z = w środku')).toBe('tekst z = w środku');
  });

  it('round-trips awkward text', () => {
    const rows = [
      ['ID', 'Tekst'],
      ['1', 'średnik; cudzysłów " przecinek, nowa\nlinia i  spacje '],
      ['2', ''],
    ];
    expect(qn.parseCsv(qn.emitCsv(rows))).toEqual([rows[0], rows[1], ['2', '']]);
  });
});

function sheetXml(rows: string): string {
  return `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
}

function workbook(
  parts: Record<string, string>,
  extra: Record<string, Uint8Array> = {},
): Uint8Array {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': bytes(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    ),
    'xl/workbook.xml': bytes(
      '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ankieta" sheetId="1" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': bytes(
      '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, bytes(v)])),
    ...extra,
  };
  return zipSync(files);
}

describe('XLSX', () => {
  it('writes and reads back text cells, Polish letters, line breaks and apostrophes', () => {
    const rows = [
      ['ID', 'Pytanie', 'Status'],
      ['1', 'Zażółć gęślą jaźń & <b>"x"</b>\nnowa linia', 'potwierdzone'],
      ['2', '=1+1', ''],
      ['3', '  spacje  ', 'brak dowodu'],
    ];
    const file = qn.writeXlsx([
      { name: 'Ankieta', rows, list: { column: 2, values: qn.ANSWER_STATUSES } },
    ]);
    const read = qn.readXlsx(file);
    expect(read.sheets[0]?.name).toBe('Ankieta');
    expect(read.sheets[0]?.rows).toEqual(rows.map((r) => (r[2] === '' ? r.slice(0, 2) : r)));
    expect(read.warnings).toEqual([]);
  });

  it('writes the same bytes for the same input', () => {
    const rows = [['A'], ['b']];
    expect(
      Buffer.from(qn.writeXlsx([{ name: 'S', rows }])).equals(
        Buffer.from(qn.writeXlsx([{ name: 'S', rows }])),
      ),
    ).toBe(true);
  });

  it('neutralises a formula-like text in the file it writes (inline string, with an apostrophe)', () => {
    const file = qn.writeXlsx([{ name: 'S', rows: [['H'], ['=cmd|calc'], ['@x']] }]);
    const xml = new TextDecoder().decode(
      qn.readZip(file).find((e) => e.name === 'xl/worksheets/sheet1.xml')?.data,
    );
    expect(xml).toContain("'=cmd|calc");
    expect(xml).not.toContain('<f>');
    expect(xml).toContain('t="inlineStr"');
  });

  it('reads a shared string and ignores a formula, using only the saved value', () => {
    const file = workbook({
      'xl/sharedStrings.xml':
        '<sst><si><t>Pytanie</t></si><si><r><t>Czy </t></r><r><t>kopie?</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': sheetXml(
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Odpowiedź</t></is></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" t="str"><f>HYPERLINK("http://evil","x")</f><v>zapisana wartość</v></c></row>' +
          '<row r="3"><c r="A3"><f>1+1</f></c></row>',
      ),
    });
    const read = qn.readXlsx(file);
    expect(read.sheets[0]?.rows).toEqual([
      ['Pytanie', 'Odpowiedź'],
      ['Czy kopie?', 'zapisana wartość'],
    ]);
    expect(JSON.stringify(read)).not.toContain('HYPERLINK');
    expect(read.warnings.join(' ')).toMatch(/formuł/);
    expect(read.warnings.join(' ')).toMatch(/B2/);
  });

  it('refuses macros, a DOCTYPE with entities, old .xls and encrypted files', () => {
    expect(() =>
      qn.readXlsx(
        workbook({ 'xl/worksheets/sheet1.xml': sheetXml('') }, { 'xl/vbaProject.bin': bytes('x') }),
      ),
    ).toThrow(/makra/);
    expect(() =>
      qn.readXlsx(
        workbook({
          '[Content_Types].xml':
            '<Types><Override ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>',
          'xl/worksheets/sheet1.xml': sheetXml(''),
        }),
      ),
    ).toThrow(/makra/);
    const lol =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&b;</t></is></c></row></sheetData></worksheet>';
    expect(() => qn.readXlsx(workbook({ 'xl/worksheets/sheet1.xml': lol }))).toThrow(/DOCTYPE/);
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);
    expect(() => qn.readXlsx(ole)).toThrow(/zaszyfrowany/);
    expect(() => qn.readTableFile(bytes('x'), 'ankieta.xlsm')).toThrow(/makr/);
    expect(() => qn.readTableFile(bytes('x'), 'ankieta.xls')).toThrow(/xls/);
  });

  it('does not expand numeric entities into control characters and decodes the predefined ones', () => {
    const file = workbook({
      'xl/worksheets/sheet1.xml': sheetXml(
        '<row r="1"><c r="A1" t="inlineStr"><is><t>a &amp; b &lt;c&gt; &#x105; &#0;&#1114112;</t></is></c></row>',
      ),
    });
    expect(qn.readXlsx(file).sheets[0]?.rows[0]?.[0]).toBe('a & b <c> ą ');
  });

  it('refuses a sheet that is far too large: a distant row, many columns, too many cells', () => {
    const far = workbook({
      'xl/worksheets/sheet1.xml': sheetXml(
        '<row r="1048576"><c r="A1048576" t="inlineStr"><is><t>x</t></is></c></row>',
      ),
    });
    expect(() => qn.readXlsx(far)).toThrow(/za duży/);
    const wide = workbook({
      'xl/worksheets/sheet1.xml': sheetXml(
        '<row r="1"><c r="ZZ1" t="inlineStr"><is><t>x</t></is></c></row>',
      ),
    });
    expect(() => qn.readXlsx(wide)).toThrow(/kolumn/);
    let many = '';
    for (let r = 1; r <= 5000; r += 1) {
      many += `<row r="${r}">`;
      for (let c = 0; c < 90; c += 1)
        many += `<c r="${String.fromCharCode(65 + (c % 26))}${r}"><v>1</v></c>`;
      many += '</row>';
    }
    expect(() => qn.readXlsx(workbook({ 'xl/worksheets/sheet1.xml': sheetXml(many) }))).toThrow(
      /komórek|za dużo/,
    );
  });

  it('refuses a zip bomb before it fills memory', () => {
    const bomb = workbook(
      { 'xl/worksheets/sheet1.xml': sheetXml('') },
      { 'xl/big.bin': new Uint8Array(60 * 1024 * 1024) },
    );
    expect(() => qn.readXlsx(bomb)).toThrow(/rozmiaru|kompresji/);
  });

  it('refuses an archive whose header lies about the size', () => {
    const real = new Uint8Array(3 * 1024 * 1024).fill(65);
    const packed = deflateRawSync(real);
    const name = bytes('xl/workbook.xml');
    // a hand-made archive with a stored size of 100 bytes for 3 MiB of data
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(100, 22);
    local.writeUInt16LE(name.length, 26);
    Buffer.from(name).copy(local, 30);
    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(100, 24);
    central.writeUInt16LE(name.length, 28);
    Buffer.from(name).copy(central, 46);
    const dirAt = local.length + packed.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length, 12);
    eocd.writeUInt32LE(dirAt, 16);
    const zip = Buffer.concat([local, packed, central, eocd]);
    expect(() => qn.readZip(zip)).toThrow(/rozpakowuje się do zadeklarowanego|rozmiar/);
  });

  it('refuses unsafe names and duplicate entries in an archive', () => {
    expect(() => qn.readZip(zipSync({ '../evil.txt': bytes('x') }))).toThrow(/nazwa/);
    expect(qn.isSafeEntryName('C:/x')).toBe(false);
    expect(qn.isSafeEntryName('/etc/passwd')).toBe(false);
    expect(qn.isSafeEntryName('dowody/E-001-a.json')).toBe(true);
  });

  it('skips a hidden sheet with a warning and reads the next one', () => {
    const file = zipSync({
      '[Content_Types].xml': bytes('<Types></Types>'),
      'xl/workbook.xml': bytes(
        '<workbook xmlns:r="x"><sheets><sheet name="Ukryty" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Jawny" sheetId="2" r:id="rId2"/></sheets></workbook>',
      ),
      'xl/_rels/workbook.xml.rels': bytes(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
      'xl/worksheets/sheet1.xml': bytes(
        sheetXml('<row r="1"><c r="A1" t="inlineStr"><is><t>tajne</t></is></c></row>'),
      ),
      'xl/worksheets/sheet2.xml': bytes(
        sheetXml('<row r="1"><c r="A1" t="inlineStr"><is><t>jawne</t></is></c></row>'),
      ),
    });
    const read = qn.readXlsx(file);
    expect(read.sheets.map((s) => s.name)).toEqual(['Jawny']);
    expect(read.warnings.join(' ')).toMatch(/ukryty/i);
  });
});

it('a day is the day in Poland: after midnight there it is not yesterday', () => {
  expect(qn.dayOf('2026-12-31T23:30:00.000Z')).toBe('2027-01-01');
  expect(qn.dayOf('2026-07-01T22:30:00.000Z')).toBe('2026-07-02');
  expect(qn.dayOf('2026-06-01T12:00:00.000Z')).toBe('2026-06-01');
});

describe('the same sheet everywhere', () => {
  const home = process.env.TZ;
  afterEach(() => {
    if (home === undefined) delete process.env.TZ;
    else process.env.TZ = home;
  });

  it('a package made in another time zone has the same bytes, so its checksums can be compared', () => {
    const made = ['Europe/Warsaw', 'UTC', 'America/New_York', 'Asia/Tokyo'].map((zone) => {
      process.env.TZ = zone;
      const offset = new Date(2020, 0, 1).getTimezoneOffset();
      return {
        offset,
        hex: Buffer.from(qn.writeZip([{ name: 'a.xml', data: bytes('a') }])).toString('hex'),
      };
    });
    // the zones are really different here, or the test shows nothing
    expect(new Set(made.map((m) => m.offset)).size).toBe(4);
    expect(new Set(made.map((m) => m.hex)).size).toBe(1);
  });
});
