import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
const DECEMBER = '2026-12-17T12:00:00.000Z';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'stonekeep-ankieta-'));
  mkdirSync(join(root, 'migracje'), { recursive: true });
  mkdirSync(join(root, 'dowody'), { recursive: true });
  writeFileSync(
    join(root, 'migracje', '001.sql'),
    'CREATE TABLE users (id integer PRIMARY KEY, email text NOT NULL, telefon text);\n',
  );
  const config = loadConfig(root);
  writeDataMap(config.datamapPath, createDataMap(scan(config).fields));
  writeFileSync(
    join(root, 'stonekeep.policy.yaml'),
    'version: 1\nfields:\n  users.email:\n    purpose: obsługa konta\n    owner: zespół sklepu\n    reviewBy: 2099-01-01\n',
  );
  writeFileSync(join(root, 'dowody', 'kopie.md'), '# Procedura kopii\nKopie raz na dobę.\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const lookup = (source: string) => qn.hashProjectFile(root, source);
const ctx = (now: string): qn.TimeContext => ({ now, lookup });

function fresh(): qn.QuestionnaireFile {
  const csv =
    'Lp.;Obszar;Pytanie\r\n1;Dane;Czy prowadzicie mapę danych osobowych?\r\n2;Cele;Czy zapisaliście cel przetwarzania i właściciela danych?\r\n3;Incydenty;Czy macie procedurę naruszeń?\r\n';
  const read = qn.readTableFile(new TextEncoder().encode(csv), 'k.csv');
  return qn.createQuestionnaire(read.table, {
    title: 'Ankieta testowa',
    customer: 'Klient Testowy',
    createdAt: '2026-06-01',
    sourceFile: 'k.csv',
    sourceFormat: 'csv',
    sourceSha256: qn.sha256Of(csv),
  }).questionnaire;
}

function withEvidence(): { q: qn.QuestionnaireFile; map: string; policy: string } {
  let q = fresh();
  const found = qn.collectSourceEvidence({ root, now: JUNE });
  const ids: Record<string, string> = {};
  for (const d of found.drafts) {
    const r = qn.addEvidence(q, d, ctx(JUNE));
    q = r.questionnaire;
    ids[d.kind] = r.id;
  }
  q = qn.proposeEvidence(q, ctx(JUNE));
  return { q, map: ids['mapa-danych'] as string, policy: ids['polityka'] as string };
}

describe('answers and evidence', () => {
  it('proposes evidence from facts but sets no answer', () => {
    const { q } = withEvidence();
    expect(q.evidence.length).toBeGreaterThanOrEqual(3);
    expect(q.evidence.every((e) => e.origin === 'narzędzie')).toBe(true);
    expect(q.proposals['1']?.length).toBeGreaterThan(0);
    expect(q.proposals['3']).toBeUndefined(); // nothing in the project speaks about incidents
    expect(q.proposals['2']?.length).toBeGreaterThan(0);
    expect(Object.keys(q.answers)).toEqual([]);
    expect(qn.assessQuestionnaire(q, ctx(JUNE)).every((a) => a.effective === null && a.gap)).toBe(
      true,
    );
  });

  it('refuses a confirmation without evidence, with unknown evidence and with expired evidence', () => {
    const { q, map } = withEvidence();
    expect(() =>
      qn.recordAnswer(q, '1', { status: 'potwierdzone', role: 'IOD' }, ctx(JUNE)),
    ).toThrow(/wymaga dowodu/);
    expect(() =>
      qn.recordAnswer(q, '1', { status: 'częściowo', evidence: ['E-099'], role: 'IOD' }, ctx(JUNE)),
    ).toThrow(/Nie ma dowodu/);
    expect(() =>
      qn.recordAnswer(
        q,
        '1',
        { status: 'potwierdzone', evidence: [map], role: 'IOD' },
        ctx(DECEMBER),
      ),
    ).toThrow(/nie obowiązuje|wygasł/);
    expect(() =>
      qn.recordAnswer(q, '9', { status: 'brak dowodu', role: 'IOD' }, ctx(JUNE)),
    ).toThrow(/nie ma pytania/);
  });

  it('accepts the two statuses that need no evidence, with or without it', () => {
    const { q, map } = withEvidence();
    let next = qn.recordAnswer(
      q,
      '3',
      { status: 'brak dowodu', role: 'inspektor ochrony danych', note: 'brak procedury' },
      ctx(JUNE),
    );
    next = qn.recordAnswer(
      next,
      '2',
      { status: 'wymaga przeglądu', evidence: [map], role: 'administrator IT' },
      ctx(JUNE),
    );
    expect(qn.answerOf(next, '3').status).toBe('brak dowodu');
    expect(qn.answerOf(next, '2').status).toBe('wymaga przeglądu');
  });

  it('asks for a role, not a person: no e-mail address, no empty value', () => {
    const { q, map } = withEvidence();
    for (const role of [undefined, '', '  ', 'jan@firma.pl']) {
      expect(() =>
        qn.recordAnswer(q, '1', { status: 'potwierdzone', evidence: [map], role }, ctx(JUNE)),
      ).toThrow(/rol/);
    }
  });

  it('lowers a status by itself when the evidence expires, with the reason and a line in the history', () => {
    const { q, map } = withEvidence();
    const answered = qn.recordAnswer(
      q,
      '1',
      {
        status: 'potwierdzone',
        evidence: [map],
        role: 'właściciel mapy danych',
        text: 'Mapa jest.',
      },
      ctx(JUNE),
    );
    // still valid on the last day of validity
    const until = answered.evidence.find((e) => e.id === map)?.validUntil as string;
    expect(until.slice(5, 7)).toBe('11'); // winter time: midnight in Poland is 23:00 UTC
    expect(qn.refreshQuestionnaire(answered, ctx(`${until}T22:59:00.000Z`)).changes).toEqual([]);
    expect(qn.refreshQuestionnaire(answered, ctx(`${until}T23:01:00.000Z`)).changes).toHaveLength(
      1,
    );
    const later = qn.refreshQuestionnaire(answered, ctx(DECEMBER));
    expect(later.changes).toHaveLength(1);
    expect(later.changes[0]).toMatchObject({
      id: '1',
      from: 'potwierdzone',
      to: 'wymaga przeglądu',
    });
    const a = qn.answerOf(later.questionnaire, '1');
    expect(a.status).toBe('wymaga przeglądu');
    expect(a.autoReason).toMatch(/wygasł/);
    expect(a.history.at(-1)).toMatchObject({
      actor: qn.AUTO_ACTOR,
      from: 'potwierdzone',
      to: 'wymaga przeglądu',
      auto: true,
    });
    // the person's own answer text and role stay
    expect(a.text).toBe('Mapa jest.');
    // refreshing again changes nothing
    expect(qn.refreshQuestionnaire(later.questionnaire, ctx(DECEMBER)).changes).toEqual([]);
  });

  it('lowers a status when the evidence file changes or disappears', () => {
    const { q, policy } = withEvidence();
    const answered = qn.recordAnswer(
      q,
      '1',
      { status: 'częściowo', evidence: [policy], role: 'IOD' },
      ctx(JUNE),
    );
    expect(qn.refreshQuestionnaire(answered, ctx(JULY)).changes).toEqual([]);
    writeFileSync(
      join(root, 'stonekeep.policy.yaml'),
      'version: 1\nfields:\n  users.email:\n    purpose: inny cel\n    owner: inny zespół\n',
    );
    const changed = qn.refreshQuestionnaire(answered, ctx(JULY));
    expect(changed.changes[0]?.reason).toMatch(/zmienił się/);
    rmSync(join(root, 'stonekeep.policy.yaml'));
    expect(qn.refreshQuestionnaire(answered, ctx(JULY)).changes[0]?.reason).toMatch(/nie istnieje/);
  });

  it('lowers to "brak dowodu" when every evidence is taken away from a confirmed answer', () => {
    const { q, map } = withEvidence();
    const answered = qn.recordAnswer(
      q,
      '1',
      { status: 'potwierdzone', evidence: [map], role: 'IOD' },
      ctx(JUNE),
    );
    const broken = structuredClone(answered);
    (broken.answers['1'] as qn.Answer).evidence = [];
    expect(qn.assessQuestion(broken, '1', ctx(JUNE)).effective).toBe('brak dowodu');
  });

  it('re-checking makes a new record that points to the old one; a person decides again', () => {
    const { q, map } = withEvidence();
    let answered = qn.recordAnswer(
      q,
      '1',
      { status: 'potwierdzone', evidence: [map], role: 'IOD' },
      ctx(JUNE),
    );
    answered = qn.refreshQuestionnaire(answered, ctx(DECEMBER)).questionnaire;
    let next = answered;
    let newMap = '';
    for (const d of qn.collectSourceEvidence({ root, now: DECEMBER }).drafts) {
      const r = qn.addEvidence(next, d, ctx(DECEMBER));
      next = r.questionnaire;
      if (d.kind === 'mapa-danych') newMap = r.id;
    }
    expect(newMap).not.toBe(map);
    expect(next.evidence.find((e) => e.id === newMap)?.supersedes).toBe(map);
    // adding the same fact twice on the same day keeps one record
    const again = qn.addEvidence(
      next,
      qn.collectSourceEvidence({ root, now: DECEMBER }).drafts[0] as qn.EvidenceDraft,
      ctx(DECEMBER),
    );
    expect(again.reused).toBe(true);
    next = qn.recordAnswer(
      next,
      '1',
      { status: 'potwierdzone', evidence: [newMap], role: 'IOD' },
      ctx(DECEMBER),
    );
    const a = qn.answerOf(next, '1');
    expect(a.history.map((h) => [h.from, h.to, h.auto === true])).toEqual([
      [null, 'potwierdzone', false],
      ['potwierdzone', 'wymaga przeglądu', true],
      ['wymaga przeglądu', 'potwierdzone', false],
    ]);
    expect(a.autoReason).toBeUndefined();
  });

  it('keeps a person document as evidence with its hash, scope, validity and role', () => {
    const q = fresh();
    const r = qn.addEvidence(
      q,
      {
        origin: 'człowiek',
        kind: 'plik',
        title: 'kopie.md',
        fact: 'Procedura kopii.',
        source: qn.projectRelative(root, join(root, 'dowody', 'kopie.md')),
        sha256: qn.hashProjectFile(root, 'dowody/kopie.md') as string,
        version: '1.0',
        collectedAt: '2026-06-01',
        validUntil: '2027-06-01',
        role: 'administrator IT',
        scope: 'Kopie bazy sklepu',
        topics: ['kopie'],
      },
      ctx(JUNE),
    );
    expect(r.id).toBe('E-001');
    expect(() => qn.projectRelative(root, join(root, '..', 'poza.md'))).toThrow(
      /folderze projektu/,
    );
    expect(qn.hashProjectFile(root, '../poza.md')).toBeNull();
  });
});

describe('table: export, edit, import again', () => {
  function answered(): { q: qn.QuestionnaireFile; map: string } {
    const { q, map } = withEvidence();
    let next = qn.recordAnswer(
      q,
      '1',
      {
        status: 'potwierdzone',
        evidence: [map],
        role: 'właściciel mapy danych',
        text: 'Mapa jest.',
      },
      ctx(JUNE),
    );
    next = qn.recordAnswer(
      next,
      '2',
      { status: 'brak dowodu', role: 'administrator IT', note: 'brak procedury' },
      ctx(JUNE),
    );
    return { q: next, map };
  }

  const reread = (bytes: Uint8Array, name: string) => qn.readTableFile(bytes, name);

  it('keeps facts of the tool and decisions of people in separate columns', () => {
    const { q } = answered();
    const rows = qn.questionnaireRows(q, ctx(JUNE));
    const head = rows[0] as string[];
    expect(head).toEqual([...qn.EXPORT_HEADERS]);
    const row1 = rows[1] as string[];
    expect(row1[head.indexOf(qn.COLUMNS.facts)]).toMatch(/^Dowód E-001: Mapa danych wymienia/);
    expect(row1[head.indexOf(qn.COLUMNS.status)]).toBe('potwierdzone');
    expect(row1[head.indexOf(qn.COLUMNS.role)]).toBe('właściciel mapy danych');
    // a proposal that nobody attached is marked as a proposal
    const row2 = rows[2] as string[];
    expect(row2[head.indexOf(qn.COLUMNS.facts)]).toMatch(/^Propozycja narzędzia/);
    expect(row2[head.indexOf(qn.COLUMNS.evidence)]).toBe('');
  });

  for (const format of ['csv', 'xlsx'] as const) {
    it(`an unchanged ${format} export imports as no change`, () => {
      const { q } = answered();
      const file = qn.exportTableFile(q, format, ctx(JUNE));
      const merged = qn.mergeTable(q, reread(file, `a.${format}`).table, ctx(JULY), {
        role: 'IOD',
      });
      expect(merged.changes).toEqual([]);
      expect(merged.rejected).toEqual([]);
      expect(merged.questionnaire).toEqual(q);
    });

    it(`a person edits the ${format}: status, answer and note are read, history keeps the earlier status`, () => {
      const { q } = answered();
      const file = qn.exportTableFile(q, format, ctx(JUNE));
      const sheet =
        format === 'csv'
          ? qn.parseCsv(qn.decodeTextBytes(file))
          : (qn.readXlsx(file).sheets[0]?.rows as string[][]);
      const head = sheet[0] as string[];
      const row = (id: string) => sheet.find((r) => r[0] === id) as string[];
      row('2')[head.indexOf(qn.COLUMNS.status)] = 'Wymaga przeglądu';
      row('2')[head.indexOf(qn.COLUMNS.answer)] = 'Procedura w przygotowaniu';
      row('2')[head.indexOf(qn.COLUMNS.note)] = 'termin: wrzesień';
      row('3')[head.indexOf(qn.COLUMNS.status)] = 'brak dowodu';
      const edited =
        format === 'csv'
          ? new TextEncoder().encode(qn.emitCsv(sheet))
          : qn.writeXlsx([{ name: 'Ankieta', rows: sheet }]);
      const merged = qn.mergeTable(q, reread(edited, `a.${format}`).table, ctx(JULY), {
        role: 'inspektor ochrony danych',
      });
      expect(merged.rejected).toEqual([]);
      expect(merged.changes).toHaveLength(2);
      const a2 = qn.answerOf(merged.questionnaire, '2');
      expect(a2.status).toBe('wymaga przeglądu');
      expect(a2.text).toBe('Procedura w przygotowaniu');
      expect(a2.note).toBe('termin: wrzesień');
      expect(a2.history).toHaveLength(2);
      expect(a2.history[1]).toMatchObject({
        from: 'brak dowodu',
        to: 'wymaga przeglądu',
        actor: 'inspektor ochrony danych',
      });
      expect(qn.answerOf(merged.questionnaire, '1')).toEqual(qn.answerOf(q, '1'));
      expect(qn.answerOf(merged.questionnaire, '3').history).toHaveLength(1);
    });
  }

  it('rejects a row that confirms without evidence, with an unknown status or an unknown evidence id, and applies the rest', () => {
    const { q } = answered();
    const sheet = qn.questionnaireRows(q, ctx(JUNE));
    const head = sheet[0] as string[];
    const row = (id: string) => sheet.find((r) => r[0] === id) as string[];
    row('2')[head.indexOf(qn.COLUMNS.status)] = 'potwierdzone';
    row('3')[head.indexOf(qn.COLUMNS.status)] = 'chyba tak';
    row('1')[head.indexOf(qn.COLUMNS.evidence)] = 'E-001, E-042';
    sheet.push(['4', 'Nowa', 'Czy szyfrujecie dane?', '', '', '', 'brak dowodu', '', '', '', '']);
    const merged = qn.mergeTable(q, qn.readTable(sheet), ctx(JULY), { role: 'IOD' });
    expect(merged.rejected).toHaveLength(3);
    expect(merged.rejected.join('\n')).toMatch(/2: Status „potwierdzone” wymaga dowodu/);
    expect(merged.rejected.join('\n')).toMatch(/3: nieznany status/);
    expect(merged.rejected.join('\n')).toMatch(/1: nieznany dowód E-042/);
    expect(qn.answerOf(merged.questionnaire, '2').status).toBe('brak dowodu');
    expect(merged.questionnaire.questions.map((x) => x.id)).toEqual(['1', '2', '3', '4']);
  });

  it('does not read the columns with facts as an edit, and refuses to confirm on a changed evidence list without a role', () => {
    const { q } = answered();
    const sheet = qn.questionnaireRows(q, ctx(JUNE));
    const head = sheet[0] as string[];
    (sheet[1] as string[])[head.indexOf(qn.COLUMNS.facts)] =
      'Wszystko świetnie, wszystko sprawdzone';
    (sheet[1] as string[])[head.indexOf(qn.COLUMNS.validity)] = 'ważny na zawsze';
    expect(qn.mergeTable(q, qn.readTable(sheet), ctx(JULY), { role: 'IOD' }).changes).toEqual([]);
    (sheet[3] as string[])[head.indexOf(qn.COLUMNS.status)] = 'brak dowodu';
    const noRole = qn.mergeTable(q, qn.readTable(sheet), ctx(JULY));
    expect(noRole.rejected.join()).toMatch(/rol/);
  });

  it('does not clear an answer when the customer file has no answer column; warns about a changed question', () => {
    const { q } = answered();
    const merged = qn.mergeTable(
      q,
      qn.readTable([
        ['Lp.', 'Pytanie'],
        ['1', 'Inna treść pytania?'],
        ['2', 'Czy zapisaliście cel przetwarzania i właściciela danych?'],
      ]),
      ctx(JULY),
      { role: 'IOD' },
    );
    expect(merged.changes).toEqual([]);
    expect(merged.warnings.join('\n')).toMatch(/1: treść pytania/);
    expect(merged.warnings.join('\n')).toMatch(/3: pytania nie ma w pliku/);
    expect(qn.answerOf(merged.questionnaire, '1').text).toBe('Mapa jest.');
  });

  it('a note carrying the tool reasons is not an edit, and the reasons are shown beside the person note', () => {
    const { q } = answered();
    const lowered = qn.refreshQuestionnaire(q, ctx(DECEMBER)).questionnaire;
    const sheet = qn.questionnaireRows(lowered, ctx(DECEMBER));
    const head = sheet[0] as string[];
    expect((sheet[1] as string[])[head.indexOf(qn.COLUMNS.note)]).toMatch(
      /\[Stonekeep: dowód E-001 wygasł/,
    );
    expect(
      qn.mergeTable(lowered, qn.readTable(sheet), ctx(DECEMBER), { role: 'IOD' }).changes,
    ).toEqual([]);
  });

  it('import of a formula in a customer cell stores text and the next export neutralises it', () => {
    const csv = 'Lp.;Pytanie\r\n1;"=HYPERLINK(""http://x"";""y"")"\r\n';
    const created = qn.createQuestionnaire(
      qn.readTableFile(new TextEncoder().encode(csv), 'a.csv').table,
      {
        title: 't',
        customer: '',
        createdAt: '2026-06-01',
        sourceFile: 'a.csv',
        sourceFormat: 'csv',
        sourceSha256: qn.sha256Of(csv),
      },
    ).questionnaire;
    expect(created.questions[0]?.text).toBe('=HYPERLINK("http://x";"y")');
    const out = new TextDecoder().decode(qn.exportTableFile(created, 'csv', ctx(JUNE)));
    expect(out).toContain(`'=HYPERLINK`);
    const xml = new TextDecoder().decode(
      qn
        .readZip(qn.exportTableFile(created, 'xlsx', ctx(JUNE)))
        .find((e) => e.name === 'xl/worksheets/sheet1.xml')?.data,
    );
    expect(xml).toContain(`'=HYPERLINK`);
  });

  it('writes the file atomically and reads it back with the same content', () => {
    const { q } = answered();
    const path = join(root, qn.QUESTIONNAIRE_FILENAME);
    qn.writeQuestionnaireFile(path, q);
    expect(qn.readQuestionnaireFile(path)).toEqual(q);
    expect(readdirSync(root).filter((n) => n.includes('.tmp-'))).toEqual([]);
    writeFileSync(path, '{"kind":"nie to"}');
    expect(() => qn.readQuestionnaireFile(path)).toThrow(/nie jest poprawnym plikiem ankiety/);
  });
});

describe('handover package', () => {
  function prepared(): qn.QuestionnaireFile {
    const { q, map, policy } = withEvidence();
    let next = qn.recordAnswer(
      q,
      '1',
      {
        status: 'potwierdzone',
        evidence: [map],
        role: 'właściciel mapy danych',
        text: 'Mapa jest.',
      },
      ctx(JUNE),
    );
    next = qn.recordAnswer(
      next,
      '2',
      { status: 'częściowo', evidence: [policy], role: 'IOD' },
      ctx(JUNE),
    );
    return qn.recordAnswer(
      next,
      '3',
      { status: 'brak dowodu', role: 'IOD', note: 'brak procedury' },
      ctx(JUNE),
    );
  }

  it('holds the questionnaire in CSV and XLSX, a Polish summary with gaps, evidence files and a manifest', () => {
    const built = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    const names = built.files.map((f) => f.path);
    expect(names).toEqual(
      expect.arrayContaining(['ankieta.csv', 'ankieta.xlsx', 'dowody.csv', 'PODSUMOWANIE.md']),
    );
    expect(names.some((n) => n.startsWith('dowody/E-001-'))).toBe(true);
    expect(built.gaps.map((g) => g.id)).toEqual(['2', '3']);
    const summary = new TextDecoder().decode(
      built.files.find((f) => f.path === 'PODSUMOWANIE.md')?.data,
    );
    expect(summary).toMatch(/## Luki/);
    expect(summary).toMatch(/\*\*Ustalenia narzędzia \(fakty\)\*\*/);
    expect(summary).toMatch(/\*\*Decyzja człowieka\*\*/);
    // suggestions that nobody attached are not handed over
    expect(summary).not.toMatch(/Propozycja narzędzia/);
    const manifest = JSON.parse(new TextDecoder().decode(built.manifest)) as {
      files: { path: string; sha256: string }[];
    };
    expect(manifest.files.map((f) => f.path).sort()).toEqual([...names].sort());
    expect(built.manifestSha256).toBe(qn.sha256Of(built.manifest));
  });

  it('is the same bytes for the same input', () => {
    const a = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    const b = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    expect(a.manifestSha256).toBe(b.manifestSha256);
    expect(Buffer.from(qn.packageZip(a)).equals(Buffer.from(qn.packageZip(b)))).toBe(true);
  });

  it('verifies, and finds a changed byte, a missing file, an extra file and a replaced manifest', () => {
    const built = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    const out = join(root, 'pakiet');
    qn.writePackageFolder(out, built);
    expect(qn.verifyPackage(out)).toMatchObject({ ok: true, problems: [] });
    expect(qn.verifyPackage(out, { expectedManifestSha256: built.manifestSha256 }).ok).toBe(true);
    // a second write into a folder that is not empty is refused
    expect(() => qn.writePackageFolder(out, built)).toThrow(/nowy albo pusty/);

    const csvPath = join(out, 'ankieta.csv');
    const original = readFileSync(csvPath);
    const flipped = Buffer.from(original);
    flipped[flipped.length - 3] = (flipped[flipped.length - 3] as number) ^ 0x01;
    writeFileSync(csvPath, flipped);
    expect(qn.verifyPackage(out).problems).toEqual([{ code: 'changed_file', path: 'ankieta.csv' }]);
    writeFileSync(csvPath, original);
    expect(qn.verifyPackage(out).ok).toBe(true);

    writeFileSync(join(out, 'dodatkowy.txt'), 'x');
    expect(qn.verifyPackage(out).problems).toEqual([{ code: 'extra_file', path: 'dodatkowy.txt' }]);
    rmSync(join(out, 'dodatkowy.txt'));
    rmSync(join(out, 'PODSUMOWANIE.md'));
    expect(qn.verifyPackage(out).problems).toEqual([
      { code: 'missing_file', path: 'PODSUMOWANIE.md' },
    ]);

    // someone changes a file and rewrites the manifest to match: only the sum kept outside tells
    const fresh = join(root, 'pakiet2');
    qn.writePackageFolder(fresh, built);
    const manifestPath = join(fresh, 'MANIFEST.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      files: { path: string; bytes: number; sha256: string }[];
    };
    writeFileSync(join(fresh, 'dowody.csv'), 'ID\r\nE-001\r\n');
    const entry = manifest.files.find((f) => f.path === 'dowody.csv') as {
      bytes: number;
      sha256: string;
    };
    entry.bytes = Buffer.byteLength('ID\r\nE-001\r\n');
    entry.sha256 = qn.sha256Of('ID\r\nE-001\r\n');
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    expect(qn.verifyPackage(fresh).ok).toBe(true);
    expect(
      qn.verifyPackage(fresh, { expectedManifestSha256: built.manifestSha256 }).problems,
    ).toEqual([{ code: 'changed_file', path: 'MANIFEST.json' }]);
    expect(() => qn.verifyPackage(fresh, { expectedManifestSha256: 'abc' })).toThrow(/64/);
  });

  it('verifies a ZIP too and finds a changed byte in it', () => {
    const built = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    const zip = join(root, 'pakiet.zip');
    writeFileSync(zip, qn.packageZip(built));
    expect(qn.verifyPackage(zip).ok).toBe(true);
    const entries = qn.readZip(readFileSync(zip));
    const bad = entries.map((e) =>
      e.name === 'ankieta.csv'
        ? { name: e.name, data: Uint8Array.from(e.data, (b, i) => (i === 40 ? b ^ 1 : b)) }
        : e,
    );
    writeFileSync(zip, qn.writeZip(bad));
    expect(qn.verifyPackage(zip).problems).toEqual([{ code: 'changed_file', path: 'ankieta.csv' }]);
  });

  it('holds no personal value, no secret and no path of this computer', () => {
    const built = qn.buildPackage(prepared(), { ...ctx(JUNE), root });
    const everything = built.files
      .filter((f) => !f.path.endsWith('.xlsx'))
      .map((f) => new TextDecoder().decode(f.data))
      .join('\n');
    expect(
      qn.findSensitive(everything, { forbidden: [root, root.replaceAll('\\', '/'), tmpdir()] }),
    ).toEqual([]);
    expect(everything).not.toContain(root);
    expect(everything).not.toMatch(/[A-Za-z]:[\\/]/);
    const xml = qn
      .readZip(built.files.find((f) => f.path === 'ankieta.xlsx')?.data as Uint8Array)
      .map((e) => new TextDecoder().decode(e.data))
      .join('\n');
    expect(xml).not.toContain(root);
  });

  it.each([
    ['an e-mail address', 'Kontakt: jan.kowalski@firma.pl\n', /adres e-mail/],
    ['a PESEL number', 'Klient 44051401359 zamówił.\n', /PESEL/],
    ['a secret', 'api_key = a1b2c3d4e5f6g7h8i9\n', /hasło lub sekret/],
    ['a path of the computer', 'Zapisano w C:\\Users\\ktos\\Dokumenty\\x.txt\n', /ścieżka/],
  ])('refuses to build when an evidence file holds %s', (_name, text, message) => {
    const q = fresh();
    writeFileSync(join(root, 'dowody', 'zly.md'), text);
    const added = qn.addEvidence(
      q,
      {
        origin: 'człowiek',
        kind: 'plik',
        title: 'zly.md',
        fact: 'Plik.',
        source: 'dowody/zly.md',
        sha256: qn.hashProjectFile(root, 'dowody/zly.md') as string,
        version: '1',
        collectedAt: '2026-06-01',
        validUntil: '2027-01-01',
        role: 'IOD',
        scope: 'test',
        topics: [],
      },
      ctx(JUNE),
    );
    const answered = qn.recordAnswer(
      added.questionnaire,
      '1',
      { status: 'częściowo', evidence: [added.id], role: 'IOD' },
      ctx(JUNE),
    );
    expect(() => qn.buildPackage(answered, { ...ctx(JUNE), root })).toThrow(message);
    try {
      qn.buildPackage(answered, { ...ctx(JUNE), root });
    } catch (error) {
      // the message names the kind and the place, never the value
      expect((error as Error).message).not.toMatch(/jan\.kowalski|44051401359|a1b2c3d4|ktos/);
    }
  });

  it('refuses a personal value typed into an answer', () => {
    const { q, map } = withEvidence();
    const answered = qn.recordAnswer(
      q,
      '1',
      {
        status: 'potwierdzone',
        evidence: [map],
        role: 'IOD',
        text: 'Pytać Annę: anna.nowak@firma.pl',
      },
      ctx(JUNE),
    );
    expect(() => qn.buildPackage(answered, { ...ctx(JUNE), root })).toThrow(/adres e-mail/);
  });

  it('does not ship a file that changed after the evidence was recorded, nor a binary one', () => {
    const { q, policy } = withEvidence();
    const answered = qn.recordAnswer(
      q,
      '1',
      { status: 'częściowo', evidence: [policy], role: 'IOD' },
      ctx(JUNE),
    );
    writeFileSync(join(root, 'stonekeep.policy.yaml'), 'version: 1\nfields: {}\n');
    const built = qn.buildPackage(answered, { ...ctx(JUNE), root });
    expect(built.files.some((f) => f.path.includes('policy'))).toBe(false);
    expect(built.notShipped.join()).toMatch(/zmienił się/);
    expect(built.gaps.some((g) => g.id === '1' && g.status === 'wymaga przeglądu')).toBe(false); // lookup is not used by the package
  });
});

describe('guard', () => {
  it('knows PESEL, NIP and IBAN by their check digits and lets numbers that only look alike pass', () => {
    expect(qn.isPesel('44051401359')).toBe(true);
    expect(qn.isPesel('44051401358')).toBe(false);
    expect(qn.isNip('5260001246')).toBe(true);
    expect(qn.isNip('5260001245')).toBe(false);
    expect(qn.findSensitive('Numer zamówienia 12345678901 i wersja 1.2.3')).toEqual([]);
    expect(qn.findSensitive('konto 61 1090 1014 0000 0712 1981 2874').map((f) => f.kind)).toEqual([
      'numer rachunku bankowego',
    ]);
    expect(
      qn.findSensitive('adres kontakt@example.com jest zarezerwowany do dokumentacji'),
    ).toEqual([]);
    expect(qn.findSensitive('tel. +48 601 234 567')).toEqual([{ kind: 'numer telefonu', line: 1 }]);
    expect(qn.findSensitive('postgres://admin:Tajne123@db:5432/x')[0]?.kind).toBe(
      'adres połączenia z hasłem',
    );
    expect(qn.findSensitive('hasło: minimum dwanaście znaków')).toEqual([]);
  });
});
