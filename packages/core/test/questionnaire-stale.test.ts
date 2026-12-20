import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDataMap,
  loadConfig,
  scan,
  writeDataMap,
  questionnaire as qn,
} from '../src/index.js';

const JUNE = '2026-06-01T12:00:00.000Z';
const JULY = '2026-07-01T12:00:00.000Z';
const AUGUST = '2026-08-03T12:00:00.000Z';
const DECEMBER = '2026-12-17T12:00:00.000Z';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-stale-'));
  mkdirSync(join(root, 'migracje'), { recursive: true });
  writeFileSync(
    join(root, 'migracje', '001.sql'),
    'CREATE TABLE users (id integer PRIMARY KEY, email text NOT NULL);\n',
  );
  const config = loadConfig(root);
  writeDataMap(config.datamapPath, createDataMap(scan(config).fields));
  writeFileSync(
    join(root, 'stonekeep.policy.yaml'),
    'version: 1\nfields:\n  users.email:\n    purpose: obsługa konta\n    owner: zespół sklepu\n    reviewBy: 2099-01-01\n',
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const lookup = (source: string) => qn.hashProjectFile(root, source);
const ctx = (now: string): qn.TimeContext => ({ now, lookup });

/** Three questions, one answered with evidence, one with a note, one open. */
function base(): { q: qn.QuestionnaireFile; map: string } {
  const csv =
    'Lp.;Obszar;Pytanie\r\n1;Dane;Czy prowadzicie mapę danych osobowych?\r\n2;Cele;Czy zapisaliście cel przetwarzania?\r\n3;Incydenty;Czy macie procedurę naruszeń?\r\n';
  const read = qn.readTableFile(new TextEncoder().encode(csv), 'k.csv');
  let q = qn.createQuestionnaire(read.table, {
    title: 'Ankieta testowa',
    customer: 'Klient Testowy',
    createdAt: '2026-06-01',
    sourceFile: 'k.csv',
    sourceFormat: 'csv',
    sourceSha256: qn.sha256Of(csv),
  }).questionnaire;
  const found = qn.collectSourceEvidence({ root, now: JUNE });
  let map = '';
  for (const d of found.drafts) {
    const r = qn.addEvidence(q, d, ctx(JUNE));
    q = r.questionnaire;
    if (d.kind === 'mapa-danych') map = r.id;
  }
  q = qn.recordAnswer(
    q,
    '1',
    { status: 'potwierdzone', evidence: [map], role: 'właściciel mapy danych', text: 'Mapa jest.' },
    ctx(JUNE),
  );
  q = qn.recordAnswer(
    q,
    '2',
    { status: 'brak dowodu', role: 'administrator IT', note: 'brak procedury' },
    ctx(JUNE),
  );
  return { q, map };
}

type Grid = string[][];
const exportGrid = (q: qn.QuestionnaireFile, format: 'csv' | 'xlsx', now = JUNE): Grid => {
  const file = qn.exportTableFile(q, format, ctx(now));
  return format === 'csv'
    ? qn.parseCsv(qn.decodeTextBytes(file))
    : (qn.readXlsx(file).sheets[0]?.rows as Grid).map((r) => [...r]);
};
const copy = (g: Grid): Grid => g.map((r) => [...r]);
const col = (g: Grid, name: string): number => (g[0] as string[]).indexOf(name);
const rowOf = (g: Grid, id: string): string[] => g.find((r) => r[0] === id) as string[];
const set = (g: Grid, id: string, name: string, value: string): void => {
  rowOf(g, id)[col(g, name)] = value;
};
function importGrid(
  q: qn.QuestionnaireFile,
  g: Grid,
  format: 'csv' | 'xlsx',
  now: string,
  overrideNewer = false,
): qn.MergeResult {
  const bytes =
    format === 'csv'
      ? new TextEncoder().encode(qn.emitCsv(g))
      : qn.writeXlsx([{ name: 'Ankieta', rows: g }]);
  const read = qn.readTableFile(bytes, `a.${format}`);
  return qn.mergeTable(q, read.table, ctx(now), {
    role: 'inspektor ochrony danych',
    overrideNewer,
  });
}
const by = (
  q: qn.QuestionnaireFile,
  id: string,
  role: string,
  input: qn.AnswerInput,
  now: string,
) => qn.recordAnswer(q, id, { ...input, role }, ctx(now));

describe('the export carries a version of each row', () => {
  it('has the column, as text that starts with a letter, and it follows the stored answer', () => {
    const { q } = base();
    const g = exportGrid(q, 'csv');
    const v = (id: string) => rowOf(g, id)[col(g, qn.COLUMNS.version)] as string;
    expect(qn.COLUMNS.version).toBe('Wersja wiersza');
    expect(v('1')).toMatch(/^w[0-9a-f]{30}$/);
    expect(v('1')).not.toBe(v('2'));
    const changed = by(q, '2', 'IOD', { note: 'inna uwaga' }, JULY);
    expect(rowOf(exportGrid(changed, 'csv'), '2')[col(g, qn.COLUMNS.version)]).not.toBe(v('2'));
    // the same stored answer gives the same value
    expect(exportGrid(q, 'csv')).toEqual(g);
  });
});

for (const format of ['csv', 'xlsx'] as const) {
  describe(`stale sheet (${format})`, () => {
    it('rejects an edited row when the stored decision changed after the export, and names both', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const newer = by(q, '2', 'inspektor ochrony danych', { note: 'sprawdzone w lipcu' }, JULY);
      const mine = copy(sheet);
      set(mine, '2', qn.COLUMNS.status, 'wymaga przeglądu');
      set(mine, '3', qn.COLUMNS.status, 'brak dowodu');
      const merged = importGrid(newer, mine, format, AUGUST);
      expect(merged.rejected).toHaveLength(1);
      const msg = merged.rejected[0] as string;
      expect(msg).toContain('2:');
      expect(msg).toMatch(/uwagi „sprawdzone w lipcu”/);
      expect(msg).toMatch(/status „wymaga przeglądu”/);
      expect(msg).toContain('--nadpisz-nowsze');
      // the stored decision stays, the other row is applied
      expect(qn.answerOf(merged.questionnaire, '2')).toEqual(qn.answerOf(newer, '2'));
      expect(qn.answerOf(merged.questionnaire, '3').status).toBe('brak dowodu');
      expect(merged.changes).toHaveLength(1);
    });

    it('leaves an unedited row alone when the stored decision is newer, with no complaint', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const newer = by(q, '2', 'inspektor ochrony danych', { note: 'sprawdzone w lipcu' }, JULY);
      const merged = importGrid(newer, sheet, format, AUGUST);
      expect(merged.rejected).toEqual([]);
      expect(merged.changes).toEqual([]);
      expect(merged.questionnaire).toEqual(newer);
    });

    it('accepts two people who edit different rows of the same export', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const anna = copy(sheet);
      set(anna, '2', qn.COLUMNS.answer, 'Cel opisany w polityce.');
      const jan = copy(sheet);
      set(jan, '3', qn.COLUMNS.status, 'wymaga przeglądu');
      set(jan, '3', qn.COLUMNS.note, 'czekamy na dział prawny');
      const first = importGrid(q, anna, format, JULY);
      expect(first.rejected).toEqual([]);
      const second = importGrid(first.questionnaire, jan, format, AUGUST);
      expect(second.rejected).toEqual([]);
      expect(qn.answerOf(second.questionnaire, '2').text).toBe('Cel opisany w polityce.');
      expect(qn.answerOf(second.questionnaire, '3').status).toBe('wymaga przeglądu');
      // and the old sheet of Anna, imported once more, changes nothing and complains about nothing
      const again = importGrid(second.questionnaire, anna, format, AUGUST);
      expect(again.rejected).toEqual([]);
    });

    it('rejects the second of two people who edit the same row, and keeps the first decision', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const anna = copy(sheet);
      set(anna, '3', qn.COLUMNS.status, 'wymaga przeglądu');
      set(anna, '3', qn.COLUMNS.note, 'Anna: do sprawdzenia');
      const jan = copy(sheet);
      set(jan, '3', qn.COLUMNS.status, 'brak dowodu');
      set(jan, '3', qn.COLUMNS.note, 'Jan: nie mamy');
      const first = importGrid(q, anna, format, JULY);
      expect(first.rejected).toEqual([]);
      const second = importGrid(first.questionnaire, jan, format, AUGUST);
      expect(second.rejected).toHaveLength(1);
      expect(second.changes).toEqual([]);
      const a3 = qn.answerOf(second.questionnaire, '3');
      expect(a3.status).toBe('wymaga przeglądu');
      expect(a3.note).toBe('Anna: do sprawdzenia');
    });

    it('--nadpisz-nowsze takes the sheet anyway and records that in the history', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const newer = by(q, '2', 'inspektor ochrony danych', { note: 'sprawdzone w lipcu' }, JULY);
      const mine = copy(sheet);
      set(mine, '2', qn.COLUMNS.status, 'wymaga przeglądu');
      const merged = importGrid(newer, mine, format, AUGUST, true);
      expect(merged.rejected).toEqual([]);
      const a2 = qn.answerOf(merged.questionnaire, '2');
      expect(a2.status).toBe('wymaga przeglądu');
      const last = a2.history[a2.history.length - 1];
      expect(last?.note).toContain('--nadpisz-nowsze');
      expect(last?.note).toContain('uwagi');
      expect(merged.changes[0]).toContain('nadpisano nowszą decyzję');
    });

    it('rejects a row with a damaged version, and --nadpisz-nowsze takes it', () => {
      const { q } = base();
      const mine = exportGrid(q, format);
      set(mine, '3', qn.COLUMNS.version, 'w12zz');
      set(mine, '3', qn.COLUMNS.status, 'brak dowodu');
      const merged = importGrid(q, mine, format, JULY);
      expect(merged.rejected).toHaveLength(1);
      expect(merged.rejected[0]).toMatch(/uszkodzona „Wersja wiersza”/);
      expect(qn.answerOf(merged.questionnaire, '3').status).toBeNull();
      const forced = importGrid(q, mine, format, JULY, true);
      expect(forced.rejected).toEqual([]);
      expect(qn.answerOf(forced.questionnaire, '3').status).toBe('brak dowodu');
      const a3 = qn.answerOf(forced.questionnaire, '3');
      expect(a3.history[a3.history.length - 1]?.note).toContain('--nadpisz-nowsze');
    });

    it('works without the column, as before, with one warning', () => {
      const { q } = base();
      const sheet = exportGrid(q, format);
      const at = col(sheet, qn.COLUMNS.version);
      const bare = sheet.map((r) => r.filter((_, i) => i !== at));
      set(bare, '3', qn.COLUMNS.status, 'brak dowodu');
      set(bare, '2', qn.COLUMNS.answer, 'Cel jest.');
      const merged = importGrid(q, bare, format, JULY);
      expect(merged.rejected).toEqual([]);
      expect(merged.changes).toHaveLength(2);
      const warned = merged.warnings.filter((w) => w.includes('Wersja wiersza'));
      expect(warned).toHaveLength(1);
      // with the column there is no such warning
      expect(importGrid(q, sheet, format, JULY).warnings).toEqual([]);
    });

    it('does not treat a lowering of the status by expired evidence as a newer decision', () => {
      const { q } = base();
      const sheet = exportGrid(q, format, JUNE); // question 1 is "potwierdzone" here
      expect(rowOf(sheet, '1')[col(sheet, qn.COLUMNS.status)]).toBe('potwierdzone');
      const lowered = qn.refreshQuestionnaire(q, ctx(DECEMBER)).questionnaire;
      expect(qn.answerOf(lowered, '1').status).toBe('wymaga przeglądu');
      // an unedited sheet: nothing happens
      const quiet = importGrid(lowered, sheet, format, DECEMBER);
      expect(quiet.rejected).toEqual([]);
      expect(quiet.changes).toEqual([]);
      // an edit of the note in that row is applied, the lowered status stays
      const mine = copy(sheet);
      set(mine, '1', qn.COLUMNS.note, 'czeka na nową wersję mapy');
      const merged = importGrid(lowered, mine, format, DECEMBER);
      expect(merged.rejected).toEqual([]);
      const a1 = qn.answerOf(merged.questionnaire, '1');
      expect(a1.note).toBe('czeka na nową wersję mapy');
      expect(a1.status).toBe('wymaga przeglądu');
    });
  });
}

describe('a spreadsheet program retypes the version', () => {
  it('keeps working with spaces, capitals and a leading apostrophe', () => {
    const { q } = base();
    const sheet = exportGrid(q, 'csv');
    const newer = by(q, '2', 'IOD', { note: 'sprawdzone w lipcu' }, JULY);
    const v = rowOf(sheet, '2')[col(sheet, qn.COLUMNS.version)] as string;
    for (const retyped of [
      `'${v}`,
      v.toUpperCase(),
      ` ${v.slice(0, 8)} ${v.slice(8)} `,
      `\u2019${v}`,
    ]) {
      const mine = copy(sheet);
      set(mine, '2', qn.COLUMNS.version, retyped);
      set(mine, '2', qn.COLUMNS.status, 'wymaga przeglądu');
      // still recognised as the old version: the stale edit is rejected, not applied
      const merged = importGrid(newer, mine, 'csv', AUGUST);
      expect(merged.rejected, retyped).toHaveLength(1);
      expect(merged.rejected[0]).toContain('starszy niż zapisana');
      // and against an unchanged stored answer it is applied
      const fine = importGrid(q, mine, 'csv', AUGUST);
      expect(fine.rejected, retyped).toEqual([]);
      expect(qn.answerOf(fine.questionnaire, '2').status).toBe('wymaga przeglądu');
    }
  });

  it('is written as text in the xlsx, not as a number or a formula', () => {
    const { q } = base();
    const file = qn.exportTableFile(q, 'xlsx', ctx(JUNE));
    const grid = qn.readXlsx(file).sheets[0]?.rows as string[][];
    for (const row of grid.slice(1))
      expect(row[col(grid, qn.COLUMNS.version)]).toMatch(/^w[0-9a-f]{30}$/);
    const xml = new TextDecoder().decode(
      qn.readZip(file).find((e) => e.name === 'xl/worksheets/sheet1.xml')?.data,
    );
    expect(xml).toMatch(/<c [^>]*t="inlineStr"[^>]*><is><t[^>]*>w[0-9a-f]{30}</);
  });
});
