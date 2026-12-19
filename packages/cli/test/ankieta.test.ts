import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { questionnaire as qn } from '@stonekeep/core';
import { main, type Io } from '../src/index.js';

const EXAMPLE = resolve(__dirname, '../../../examples/ankieta-dostawcy');

interface Demo {
  runScenario(options: { main: typeof main; qn: typeof qn; out: string }): Promise<{
    root: string;
    work: string;
    package: string;
    steps: { args: string[]; code: number; text: string; date: string }[];
  }>;
}

let demo: Demo;
beforeAll(async () => {
  demo = (await import(/* @vite-ignore */ pathToFileURL(join(EXAMPLE, 'demo.mjs')).href)) as Demo;
});

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

const dirs: string[] = [];
const temp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'stonekeep-ankieta-cli-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function sk(cwd: string, args: string[]): Promise<{ code: number; out: string }> {
  let out = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd, env: {} };
  const code = await main(args, io);
  return { code, out };
}

function files(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p, `${prefix}${n}/`) : [`${prefix}${n}`];
  });
}

describe('stonekeep ankieta: the supplier story', () => {
  it('runs from import to a verified package, keeping the rules on the way', async () => {
    const out = join(temp(), 'wynik');
    const r = await demo.runScenario({ main, qn, out });

    // a confirmation without evidence was refused, an edited row without evidence was rejected
    expect(
      r.steps.find(
        (s) =>
          s.args.join(' ') === 'odpowiedz 4 --status potwierdzone --role inspektor ochrony danych',
      )?.code,
    ).toBe(2);
    const reimport = r.steps.find(
      (s) => s.args[0] === 'import' && s.args[1] === 'ankieta/ankieta-do-uzupelnienia.csv',
    );
    expect(reimport?.code).toBe(1);
    expect(reimport?.text).toMatch(/ODRZUCONO {2}8: Status „potwierdzone” wymaga dowodu/);
    expect(reimport?.text).toMatch(/zmiana {2}13: bez oceny → brak dowodu/);

    // in December the tool lowered what had expired
    const december = r.steps.find((s) => s.date === '2026-12-17' && s.args[0] === 'status');
    expect(december?.text).toMatch(
      /16: potwierdzone → wymaga przeglądu \(dowód E-007 wygasł 2026-09-30/,
    );
    expect(december?.text).toMatch(
      /1: potwierdzone → wymaga przeglądu \(dowód E-001 wygasł 2026-11-28/,
    );

    // the history of a decision keeps the earlier status and the tool's own line
    const q = qn.readQuestionnaireFile(join(r.work, 'stonekeep.ankieta.json'));
    const history = qn
      .answerOf(q, '1')
      .history.map((h) => `${h.from ?? '-'}>${h.to ?? '-'}${h.auto === true ? ' (automat)' : ''}`);
    expect(history).toEqual([
      '->potwierdzone',
      'potwierdzone>wymaga przeglądu (automat)',
      'wymaga przeglądu>potwierdzone',
    ]);

    // the package verifies, and so does its zip
    expect((await sk(r.work, ['ankieta', 'weryfikuj', '../pakiet'])).code).toBe(0);
    expect((await sk(r.work, ['ankieta', 'weryfikuj', '../pakiet.zip'])).code).toBe(0);
    const summary = readFileSync(join(r.package, 'PODSUMOWANIE.md'), 'utf8');
    expect(summary).toMatch(/\| brak dowodu \| 9 \|/);
    expect(summary).toMatch(/16 \| wymaga przeglądu \| dowód E-007 wygasł 2026-09-30/);
  });

  it('the committed example package is what the story produces today', async () => {
    const out = join(temp(), 'wynik');
    const r = await demo.runScenario({ main, qn, out });
    const committed = join(EXAMPLE, 'wynik', 'pakiet');
    expect(existsSync(committed)).toBe(true);
    expect(files(committed).sort()).toEqual(files(r.package).sort());
    for (const f of files(committed)) {
      const now = readFileSync(join(r.package, f), 'utf8');
      const before = readFileSync(join(committed, f), 'utf8');
      const at = now.split('\n').findIndex((line, i) => line !== before.split('\n')[i]);
      expect(
        at < 0 ? '' : `${f} line ${at + 1}: ${now.split('\n')[at]} <> ${before.split('\n')[at]}`,
      ).toBe('');
    }
    expect((await sk(committed, ['ankieta', 'weryfikuj', '.'])).code).toBe(0);
  });

  it('a changed byte in the delivered package is found by `weryfikuj`, folder and zip', async () => {
    const r = await demo.runScenario({ main, qn, out: join(temp(), 'wynik') });
    const file = join(r.package, 'ankieta.csv');
    const bytes = readFileSync(file);
    writeFileSync(
      file,
      Buffer.concat([
        bytes.subarray(0, 100),
        Buffer.from([(bytes[100] ?? 0) ^ 1]),
        bytes.subarray(101),
      ]),
    );
    const folder = await sk(r.work, ['ankieta', 'weryfikuj', '../pakiet']);
    expect(folder.code).toBe(1);
    expect(folder.out).toMatch(/ankieta\.csv: plik się zmienił/);

    const zipPath = join(r.root, 'pakiet.zip');
    const entries = qn.readZip(readFileSync(zipPath));
    writeFileSync(
      zipPath,
      qn.writeZip(
        entries.map((e) =>
          e.name === 'PODSUMOWANIE.md'
            ? { name: e.name, data: Uint8Array.from(e.data, (b, i) => (i === 7 ? b ^ 1 : b)) }
            : e,
        ),
      ),
    );
    const zip = await sk(r.work, ['ankieta', 'weryfikuj', '../pakiet.zip']);
    expect(zip.code).toBe(1);
    expect(zip.out).toMatch(/PODSUMOWANIE\.md: plik się zmienił/);
  });

  it('the package holds no value of personal data, secret or path of this computer', async () => {
    const r = await demo.runScenario({ main, qn, out: join(temp(), 'wynik') });
    for (const f of files(r.package).filter((n) => !n.endsWith('.xlsx'))) {
      const text = readFileSync(join(r.package, f), 'utf8');
      expect(
        qn.findSensitive(text, {
          forbidden: [r.root, r.root.replaceAll('\\', '/'), tmpdir(), process.cwd()],
        }),
        f,
      ).toEqual([]);
    }
    const xlsx = qn
      .readZip(readFileSync(join(r.package, 'ankieta.xlsx')))
      .map((e) => new TextDecoder().decode(e.data))
      .join('\n');
    expect(qn.findSensitive(xlsx, { forbidden: [r.root, tmpdir()] })).toEqual([]);
    // the project holds example values of customers; none of them is in the package
    const values = JSON.parse(
      readFileSync(resolve(EXAMPLE, '../sklep-wisla/projekt/dane/wartosci.json'), 'utf8'),
    ) as unknown;
    const everything = files(r.package)
      .filter((n) => !n.endsWith('.xlsx'))
      .map((n) => readFileSync(join(r.package, n), 'utf8'))
      .join('\n');
    for (const v of JSON.stringify(values).match(/[\w.+-]+@[\w.-]+\.\w+/g) ?? [])
      expect(everything).not.toContain(v);
  });
});

describe('stonekeep ankieta: edit and import again', () => {
  async function started(): Promise<string> {
    const dir = temp();
    writeFileSync(
      join(dir, 'k.csv'),
      '\ufeffLp.;Obszar;Pytanie\r\n1;Dane;Czy macie mapę danych?\r\n2;Kopie;Czy robicie kopie zapasowe?\r\n',
    );
    expect(
      (await sk(dir, ['ankieta', 'import', 'k.csv', '--client', 'Klient', '--date', '2026-06-01']))
        .code,
    ).toBe(0);
    return dir;
  }

  it('XLSX: export, edit the sheet, import it back; the history keeps the earlier status', async () => {
    const dir = await started();
    expect(
      (
        await sk(dir, [
          'ankieta',
          'odpowiedz',
          '2',
          '--status',
          'brak dowodu',
          '--role',
          'administrator IT',
          '--date',
          '2026-06-01',
        ])
      ).code,
    ).toBe(0);
    expect(
      (
        await sk(dir, [
          'ankieta',
          'eksport',
          '--format',
          'xlsx',
          '-o',
          'a.xlsx',
          '--date',
          '2026-06-01',
        ])
      ).code,
    ).toBe(0);
    const read = qn.readXlsx(readFileSync(join(dir, 'a.xlsx')));
    expect(read.sheets.map((s) => s.name)).toEqual(['Ankieta', 'Dowody']);
    const rows = must(read.sheets[0]).rows;
    const head = must(rows[0]);
    const second = must(rows.find((r) => r[0] === '2'));
    second[head.indexOf('Status')] = 'wymaga przeglądu';
    second[head.indexOf('Odpowiedź')] = 'Sprawdzimy po urlopie';
    writeFileSync(join(dir, 'b.xlsx'), qn.writeXlsx([{ name: 'Ankieta', rows }]));
    const back = await sk(dir, [
      'ankieta',
      'import',
      'b.xlsx',
      '--role',
      'inspektor ochrony danych',
      '--date',
      '2026-06-02',
    ]);
    expect(back.code).toBe(0);
    expect(back.out).toMatch(/zmian 1/);
    const q = qn.readQuestionnaireFile(join(dir, 'stonekeep.ankieta.json'));
    const a = qn.answerOf(q, '2');
    expect(a.status).toBe('wymaga przeglądu');
    expect(a.text).toBe('Sprawdzimy po urlopie');
    expect(a.history.map((h) => [h.from, h.to, h.actor])).toEqual([
      [null, 'brak dowodu', 'administrator IT'],
      ['brak dowodu', 'wymaga przeglądu', 'inspektor ochrony danych'],
    ]);
  });

  it('a stale sheet does not undo a newer decision (exit 1); --nadpisz-nowsze takes it', async () => {
    const dir = await started();
    const day = ['--date', '2026-06-01'];
    expect(
      (await sk(dir, ['ankieta', 'eksport', '--format', 'xlsx', '-o', 'a.xlsx', ...day])).code,
    ).toBe(0);
    // someone decides on the question after the export
    expect(
      (
        await sk(dir, [
          'ankieta',
          'odpowiedz',
          '2',
          '--status',
          'brak dowodu',
          '--role',
          'administrator IT',
          '--note',
          'decyzja po eksporcie',
          '--date',
          '2026-06-02',
        ])
      ).code,
    ).toBe(0);
    const rows = must(qn.readXlsx(readFileSync(join(dir, 'a.xlsx'))).sheets[0]).rows;
    const head = must(rows[0]);
    must(rows.find((r) => r[0] === '2'))[head.indexOf('Status')] = 'wymaga przeglądu';
    writeFileSync(join(dir, 'b.xlsx'), qn.writeXlsx([{ name: 'Ankieta', rows }]));
    const args = ['ankieta', 'import', 'b.xlsx', '--role', 'inspektor ochrony danych'];
    const refused = await sk(dir, [...args, '--date', '2026-06-03']);
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/ODRZUCONO {2}2: arkusz jest starszy niż zapisana decyzja/);
    expect(refused.out).toContain('uwagi „decyzja po eksporcie”');
    const kept = qn.answerOf(qn.readQuestionnaireFile(join(dir, 'stonekeep.ankieta.json')), '2');
    expect(kept.status).toBe('brak dowodu');
    const forced = await sk(dir, [...args, '--nadpisz-nowsze', '--date', '2026-06-03']);
    expect(forced.code).toBe(0);
    const taken = qn.answerOf(qn.readQuestionnaireFile(join(dir, 'stonekeep.ankieta.json')), '2');
    expect(taken.status).toBe('wymaga przeglądu');
    expect(must(taken.history[taken.history.length - 1]).note).toContain('--nadpisz-nowsze');
  });

  it('an import that changes something needs a role', async () => {
    const dir = await started();
    expect(
      (await sk(dir, ['ankieta', 'eksport', '-o', 'a.csv', '--date', '2026-06-01'])).code,
    ).toBe(0);
    const grid = qn.parseCsv(readFileSync(join(dir, 'a.csv'), 'utf8'));
    must(grid[1])[must(grid[0]).indexOf('Status')] = 'brak dowodu';
    writeFileSync(join(dir, 'a.csv'), qn.emitCsv(grid));
    const r = await sk(dir, ['ankieta', 'import', 'a.csv', '--date', '2026-06-02']);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/rol/);
    expect(
      qn.answerOf(qn.readQuestionnaireFile(join(dir, 'stonekeep.ankieta.json')), '1').status,
    ).toBeNull();
  });

  it('refuses files with macros, a formula-only status and a wrong format, with a sentence', async () => {
    const dir = await started();
    writeFileSync(join(dir, 'm.xlsm'), 'x');
    expect((await sk(dir, ['ankieta', 'import', 'm.xlsm'])).out).toMatch(/makrami/);
    const withMacro = zipSync({
      '[Content_Types].xml': new TextEncoder().encode('<Types/>'),
      'xl/vbaProject.bin': new Uint8Array([1, 2, 3]),
    });
    writeFileSync(join(dir, 'm.xlsx'), withMacro);
    const r = await sk(dir, ['ankieta', 'import', 'm.xlsx']);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/makra/);
    writeFileSync(join(dir, 'a.pdf'), '%PDF');
    expect((await sk(dir, ['ankieta', 'import', 'a.pdf'])).out).toMatch(/\.csv i \.xlsx/);
  });

  it('`status --strict` fails while there are gaps; `--json` lists them', async () => {
    const dir = await started();
    const r = await sk(dir, ['ankieta', 'status', '--strict', '--date', '2026-06-01']);
    expect(r.code).toBe(1);
    const j = await sk(dir, ['ankieta', 'status', '--json', '--date', '2026-06-01']);
    const parsed = JSON.parse(j.out) as { total: number; gaps: number };
    expect(parsed).toMatchObject({ total: 2, gaps: 2 });
  });

  it('shows the usage without a subcommand and refuses an unknown one', async () => {
    const dir = temp();
    const none = await sk(dir, ['ankieta']);
    expect(none.code).toBe(2);
    expect(none.out).toMatch(/stonekeep ankieta import/);
    expect((await sk(dir, ['ankieta', 'xyz'])).code).toBe(2);
    expect((await sk(dir, ['questionnaire', 'status'])).out).toMatch(/Nie ma pliku ankiety/);
  });
});

describe('stonekeep ankieta pakiet --key: a signed package', () => {
  async function signedPackage(): Promise<{ dir: string; keys: string; other: string }> {
    const dir = temp();
    const keys = join(temp(), 'klucz');
    const other = join(temp(), 'obcy');
    writeFileSync(
      join(dir, 'k.csv'),
      'Lp.;Obszar;Pytanie\r\n1;Dane;Czy macie mapę danych?\r\n2;Kopie;Czy robicie kopie zapasowe?\r\n',
    );
    expect((await sk(dir, ['ankieta', 'import', 'k.csv', '--date', '2026-06-01'])).code).toBe(0);
    expect(
      (
        await sk(dir, [
          'ankieta',
          'odpowiedz',
          '2',
          '--status',
          'brak dowodu',
          '--role',
          'administrator IT',
          '--date',
          '2026-06-01',
        ])
      ).code,
    ).toBe(0);
    expect((await sk(dir, ['report', 'keygen', '-o', keys])).code).toBe(0);
    expect((await sk(dir, ['report', 'keygen', '-o', other])).code).toBe(0);
    const made = await sk(dir, [
      'ankieta',
      'pakiet',
      '-o',
      'pakiet',
      '--zip',
      '--key',
      keys,
      '--date',
      '2026-06-01',
    ]);
    expect(made.code, made.out).toBe(0);
    return { dir, keys, other };
  }

  it('verifies with the right key, in the folder and in the zip', async () => {
    const { dir, keys } = await signedPackage();
    for (const target of ['pakiet', 'pakiet.zip']) {
      const r = await sk(dir, ['ankieta', 'weryfikuj', target, '--public-key', `${keys}.pub`]);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toMatch(/Podpis prawidłowy/);
    }
    // without a trusted key the signature is not judged, and the tool says so
    const hint = await sk(dir, ['ankieta', 'weryfikuj', 'pakiet']);
    expect(hint.code).toBe(0);
    expect(hint.out).toMatch(/Pakiet jest podpisany\. Podaj --public-key/);
  });

  it('a changed file fails the signature (exit 10), also in the zip', async () => {
    const { dir, keys } = await signedPackage();
    const file = join(dir, 'pakiet', 'PODSUMOWANIE.md');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\nDopisek.\n`);
    const r = await sk(dir, ['ankieta', 'weryfikuj', 'pakiet', '--public-key', `${keys}.pub`]);
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/PODSUMOWANIE\.md/);

    const zipPath = join(dir, 'pakiet.zip');
    const entries = qn.readZip(readFileSync(zipPath));
    writeFileSync(
      zipPath,
      qn.writeZip(
        entries.map((e) =>
          e.name === 'ankieta.csv'
            ? { name: e.name, data: Uint8Array.from(e.data, (b, i) => (i === 30 ? b ^ 1 : b)) }
            : e,
        ),
      ),
    );
    const z = await sk(dir, ['ankieta', 'weryfikuj', 'pakiet.zip', '--public-key', `${keys}.pub`]);
    expect(z.code).toBe(10);
  });

  it('a foreign key is refused (exit 14), and a wrong fingerprint too', async () => {
    const { dir, keys, other } = await signedPackage();
    const foreign = await sk(dir, [
      'ankieta',
      'weryfikuj',
      'pakiet',
      '--public-key',
      `${other}.pub`,
    ]);
    expect(foreign.code).toBe(14);
    const fp = /Odcisk[^\n]*\n\s+([^\n]+)\n/.exec(
      (await sk(dir, ['report', 'keygen', '-o', join(temp(), 'trzeci')])).out,
    )?.[1];
    expect(fp).toBeDefined();
    const wrong = await sk(dir, ['ankieta', 'weryfikuj', 'pakiet', '--fingerprint', fp ?? '']);
    expect(wrong.code).toBe(14);
    const right = await sk(dir, ['ankieta', 'weryfikuj', 'pakiet', '--public-key', `${keys}.pub`]);
    expect(right.code).toBe(0);
  });

  it('an unsigned package still works, and a trusted key on it is an error', async () => {
    const { dir, keys } = await signedPackage();
    expect((await sk(dir, ['ankieta', 'pakiet', '-o', 'goly', '--date', '2026-06-01'])).code).toBe(
      0,
    );
    expect((await sk(dir, ['ankieta', 'weryfikuj', 'goly'])).code).toBe(0);
    expect(
      (await sk(dir, ['ankieta', 'weryfikuj', 'goly', '--public-key', `${keys}.pub`])).code,
    ).toBe(1);
  });

  it('a signed zip-only output is signed too, and a key inside the package folder is refused', async () => {
    const { dir, keys } = await signedPackage();
    expect(
      (
        await sk(dir, [
          'ankieta',
          'pakiet',
          '-o',
          'tylko.zip',
          '--key',
          keys,
          '--date',
          '2026-06-01',
        ])
      ).code,
    ).toBe(0);
    expect(
      (await sk(dir, ['ankieta', 'weryfikuj', 'tylko.zip', '--public-key', `${keys}.pub`])).code,
    ).toBe(0);
    const inside = await sk(dir, [
      'ankieta',
      'pakiet',
      '-o',
      dirname(keys),
      '--key',
      keys,
      '--date',
      '2026-06-01',
    ]);
    expect(inside.code).toBe(2);
    expect(inside.out).toMatch(/Klucz prywatny leży w folderze/);
  });
});
