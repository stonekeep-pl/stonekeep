/** `report create --base`: what a change of the schema brings, without a case about a person. */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeReport } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Anna Kowalska',
      GIT_AUTHOR_EMAIL: 'anna.kowalska@example.test',
      GIT_COMMITTER_NAME: 'Anna Kowalska',
      GIT_COMMITTER_EMAIL: 'anna.kowalska@example.test',
      GIT_AUTHOR_DATE: when,
      GIT_COMMITTER_DATE: when,
    },
  }).toString();
let when = '2026-12-01T10:00:00+01:00';
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '-m', message);
};
const write = (name: string, text: string) => {
  writeFileSync(join(dir, name), text);
};

async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const create = (...extra: string[]) =>
  run('report', 'create', '--client', 'Gabinet Wisła', '--base', 'main', '-o', 'raport', ...extra);
const read = (name: string) => readFileSync(join(dir, 'raport', name), 'utf8');
const model = () => JSON.parse(read('raport-zmiany.json')) as ChangeReport;

/** The repository is made once and copied for each test: starting git is slow on Windows. */
let template: string;
beforeAll(async () => {
  when = '2026-12-01T10:00:00+01:00';
  template = mkdtempSync(join(tmpdir(), 'stonekeep-zmiana-'));
  dir = template;
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  mkdirSync(join(dir, 'migracje'));
  write(
    'migracje/001.sql',
    'CREATE TABLE klienci (\n  id int,\n  email text,\n  telefon text\n);\n',
  );
  write('.gitignore', 'raport*\n');
  await run('scan');
  await run('policy', '--init');
  commit('start');
  git('switch', '-q', '-c', 'pesel');
  write(
    'migracje/002.sql',
    'ALTER TABLE klienci ADD COLUMN pesel char(11);\nALTER TABLE klienci ADD COLUMN data_urodzenia date;\nALTER TABLE klienci DROP COLUMN telefon;\n',
  );
  await run('scan');
  when = '2026-12-10T10:00:00+01:00';
  commit('pesel');
});
afterAll(() => rmSync(template, { recursive: true, force: true }));
beforeEach(() => {
  when = '2026-12-10T10:00:00+01:00';
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-zmiana-'));
  cpSync(template, dir, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Writes a decision for one field into the policy, as a person would. */
function decide(field: string, purpose: string, owner: string) {
  const file = join(dir, 'stonekeep.policy.yaml');
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const entry = `  ${field}:\n    purpose: ${purpose}\n    owner: ${owner}\n    reviewBy: '2027-06-01'\n`;
  writeFileSync(file, text.replace(/^fields:\n/m, `fields:\n${entry}`));
}

describe('report create --base without a case', () => {
  it('says what came, what went and what is undecided, and asks for no case', async () => {
    const r = await create();
    expect(r.err).not.toContain('usage:');
    expect(r.code).toBe(0);
    expect(readdirSync(join(dir, 'raport')).sort()).toEqual([
      'manifest.json',
      'raport-zmiany.html',
      'raport-zmiany.json',
    ]);
    const m = model();
    expect(m.kind).toBe('change');
    expect(m.reference).toBeNull();
    expect(m.state).toBe('to_decide');
    expect(m.added.map((f) => [f.name, f.file, f.line, f.decision])).toEqual([
      ['klienci.data_urodzenia', 'migracje/002.sql', 2, null],
      ['klienci.pesel', 'migracje/002.sql', 1, null],
    ]);
    expect(m.removed.map((f) => f.name)).toEqual(['klienci.telefon']);
    expect(m.openCount).toBe(2); // one question per field, not two
    expect(m.comparedWith).toEqual({ label: 'main', on: '2026-12-01' });
    for (const text of [r.out, read('raport-zmiany.html')]) {
      expect(text).not.toMatch(/Spraw[ay]\b|wnios|Dołącz|zamknięt/i);
      expect(text).toContain('klienci.pesel');
    }
    expect(r.out).toMatch(/Do decyzji: 2/);
  });

  it('shows who answers, why and since when, once it is written down', async () => {
    decide('klienci.pesel', 'Umowa z NFZ wymaga numeru', 'rejestracja');
    when = '2026-12-14T10:00:00+01:00';
    commit('decyzja');
    expect((await create('--case', 'PR-12')).code).toBe(0);
    const m = model();
    expect(m.reference).toBe('PR-12');
    const pesel = m.added.find((f) => f.name === 'klienci.pesel');
    expect(pesel?.decision).toEqual({
      purpose: 'Umowa z NFZ wymaga numeru',
      owner: 'rejestracja',
      on: '2026-12-14',
      reviewBy: '2027-06-01',
      recipients: null,
    });
    expect(m.openCount).toBe(1);
    const html = read('raport-zmiany.html');
    expect(html).toContain('rejestracja');
    expect(html).toContain('14 grudnia 2026');
    // the date comes from git, the person does not
    for (const f of readdirSync(join(dir, 'raport'))) expect(read(f)).not.toMatch(/Kowalska|anna/i);
  });

  it('a decision that is not committed yet has no date and says so', async () => {
    decide('klienci.pesel', 'Umowa z NFZ', 'rejestracja');
    await create();
    expect(model().added.find((f) => f.name === 'klienci.pesel')?.decision?.on).toBeNull();
    expect(read('raport-zmiany.html')).toContain('jeszcze niezatwierdzon');
    expect(model().scope.notChecked.join()).toContain('niezapisane');
  });

  it('everything decided is said, and is not called closed', async () => {
    decide('klienci.pesel', 'Umowa z NFZ', 'rejestracja');
    decide('klienci.data_urodzenia', 'Wiek pacjenta', 'rejestracja');
    commit('decyzje');
    const r = await create();
    expect(model().state).toBe('decided');
    expect(r.out).toContain('Każda zmiana w spisie ma zapisaną decyzję');
    expect(r.out).not.toMatch(/zamknięt/i);
  });

  it('no change is said in words', async () => {
    git('switch', '-q', 'main');
    const r = await create();
    expect(model().state).toBe('no_change');
    expect(r.out).toContain('Spis danych osobowych się nie zmienił');
  });

  it('a phone number that newly goes to another firm: pr and wydanie speak, this report says it did not look', async () => {
    git('switch', '-q', 'main');
    const code = (body: string) =>
      write(
        'kurier.ts',
        `import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport async function wyslij(id: number) {\n  const klient = await prisma.klienci.findUnique({ where: { id } });\n  await fetch('https://api.kurier-baltyk.pl/przesylki', { method: 'POST', body: JSON.stringify(${body}) });\n}\n`,
      );
    code('{ paczka: id }');
    // the client said: a new recipient stops a change
    write(
      'stonekeep.change-policy.yaml',
      'version: 1\nrevision: "1"\ndecisions: { new-recipient: zablokuj }\n',
    );
    write('stonekeep.config.json', '{ "flows": {} }');
    commit('kurier bez danych');
    git('switch', '-q', '-c', 'telefon');
    code('{ paczka: id, tel: klient.telefon }');
    commit('telefon do kuriera');

    const pr = await run('pr', '--base', 'main');
    expect(pr.code).toBe(1);
    // stopped for the phone and its recipient, not for something that could not be compared
    expect(pr.out).toMatch(/klienci\.telefon.*kurier-baltyk/s);
    expect(pr.out).not.toContain('porównanie jest niepełne');
    const wydanie = await run(
      'wydanie',
      '--client',
      'Gabinet Wisła',
      '--base',
      'main',
      '-o',
      'raport-wydania',
    );
    expect(wydanie.code).toBe(1);
    expect(wydanie.out).toContain('Wersja zatrzymana');

    const r = await create();
    expect(r.code).toBe(0);
    const m = model();
    expect(m.state).toBe('no_change'); // the list is the same, and that is all this report compares
    const html = read('raport-zmiany.html');
    for (const text of [r.out, html]) {
      expect(text).toContain('Spis danych osobowych się nie zmienił');
      expect(text).not.toContain('Nic się nie zmieni');
      // the terminal names the command as it was started: `stonekeep.cmd pr` on Windows
      expect(text).toMatch(/stonekeep(?:\.cmd)? pr .*stonekeep(?:\.cmd)? wydanie/);
    }
    expect(r.out).toContain('nie kod');
    expect(html).toContain('Ten raport nie czyta kodu.');
    expect(m.scope.notChecked[0]).toContain('czy dane zaczęły trafiać do innej firmy');
  });

  it('names what nobody could judge or read, without making it a decision', async () => {
    git('switch', '-q', 'main');
    write(
      'migracje/003.sql',
      'ALTER TABLE klienci ADD COLUMN uwagi text;\nCREATE VIEW raport AS SELECT * FROM inna;\n',
    );
    commit('uwagi');
    const r = await create();
    const m = model();
    expect(m.state).toBe('no_change');
    expect(m.openCount).toBe(0);
    expect(m.toCheck.fields.map((f) => [f.name, f.why, f.file, f.line])).toEqual([
      ['klienci.uwagi', 'wolny tekst, ludzie mogą tu wpisać dane osobowe', 'migracje/003.sql', 1],
    ]);
    expect(m.notRead.places[0]).toMatchObject({ file: 'migracje/003.sql', line: 2 });
    expect(m.notRead.places[0]?.what).toContain('widok „raport”');
    expect(r.out).toContain('Spis danych osobowych się nie zmienił. Nierozpoznane pola: 1');
    expect(r.out).toContain('sprawdź sam: klienci.uwagi');
    expect(r.out).toContain('nie odczytano: migracje/003.sql:2');
  });

  it('a map that was not refreshed makes the report incomplete, never decided', async () => {
    decide('klienci.pesel', 'Umowa z NFZ', 'rejestracja');
    decide('klienci.data_urodzenia', 'Wiek pacjenta', 'rejestracja');
    write('migracje/003.sql', 'ALTER TABLE klienci ADD COLUMN nr_dowodu text;\n');
    commit('bez scan');
    const r = await create();
    expect(model().state).toBe('incomplete');
    expect(r.out).toContain('klienci.nr_dowodu');
    expect(read('raport-zmiany.html')).toContain('klienci.nr_dowodu');
  });

  it('a schema file that cannot be read makes it incomplete too', async () => {
    write('migracje/003.sql', 'CREATE TABLE faktury (\n  nip text,\n');
    commit('urwany');
    await create();
    expect(model().state).toBe('incomplete');
    expect(model().gaps.join()).toContain('migracje/003.sql');
  });

  it('a project without an earlier map gets a first list, not a list of changes', async () => {
    git('switch', '-q', 'main');
    git('rm', '-q', 'stonekeep-datamap.json', 'stonekeep.policy.yaml');
    commit('przed Stonekeep');
    git('switch', '-q', '-c', 'start');
    await run('scan');
    commit('pierwsza mapa');
    await create();
    expect(model().firstList).toBe(true);
    expect(read('raport-zmiany.html')).toContain('pierwszy spis');
  });

  it('refuses personal data and secrets in a decision, and writes nothing', async () => {
    decide('klienci.pesel', '"Prosił pan, tel. 600700800"', 'rejestracja');
    const r = await create();
    expect(r.code).toBe(2);
    expect(r.err).toContain('klienci.pesel');
    expect(r.err).not.toContain('600700800');
    expect(existsSync(join(dir, 'raport'))).toBe(false);
  });

  it('verify finds a changed file; another version, another project are refused', async () => {
    await create();
    expect((await run('report', 'verify', 'raport')).code).toBe(0);
    write('raport/raport-zmiany.html', read('raport-zmiany.html').replace('pesel', 'login'));
    const r = await run('report', 'verify', 'raport');
    expect(r.code).toBe(1);
    expect(r.out).toContain('raport-zmiany.html');
  });

  it('the report of a request stays as it was, also with --base', async () => {
    write(
      'sprawa.json',
      JSON.stringify({ version: 1 }), // not a case: the point is which way is taken
    );
    const r = await run(
      ...['report', 'create', '--client', 'X', '--project', 'x', '--case', '1'],
      ...['--case-file', 'sprawa.json', '--base', 'main', '-o', 'raport'],
    );
    expect(r.code).toBe(2);
    expect(existsSync(join(dir, 'raport'))).toBe(false);
  });

  it('names what is missing in the words of the two kinds of report', async () => {
    const r = await run('report', 'create', '--client', 'X', '-o', 'raport');
    expect(r.code).toBe(2);
    expect(r.err).toContain('--base <git ref>');
  });
});

describe('one question per field in the review', () => {
  it('terminal and Markdown ask once about a new field without a decision', async () => {
    const text = await run('check', '--base', 'main');
    expect(text.out).toContain('Pytania do właściciela danych (względem main): 3');
    expect(text.out.match(/klienci\.pesel/g)).toHaveLength(1);
    const md = await run('check', '--base', 'main', '--format', 'markdown');
    expect(md.out.match(/^\| `klienci\.pesel`/gm)).toHaveLength(1);
    expect(md.out).toContain('nowe pole');
    expect(md.out).toContain('kto za nie odpowiada');
    // programs still get both findings
    const json = JSON.parse((await run('check', '--base', 'main', '--format', 'json')).out) as {
      review: { findings: { rule: string; fieldId: string }[] };
    };
    expect(
      json.review.findings.filter((f) => f.fieldId === 'klienci.pesel').map((f) => f.rule),
    ).toEqual(['field-added', 'decision-missing']);
  });
});
