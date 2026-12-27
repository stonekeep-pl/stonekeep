/**
 * Four things that readers of 27 December 2026 met in the results of `pr`, `wydanie` and `flows`:
 * a PESEL newly written to a log passed as "nothing needs a decision" where the project logged the same
 * patient before; the gravest line stood ninth; the report for a client spoke of broken rules of the client
 * in a project without any; and one page called the same things both 0 and 2.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeReview } from '@stonekeep/core';
import type { ReleaseReport } from '@stonekeep/connectors';
import { main, type Io } from '../src/index.js';

let dir: string;
let template: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.test',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.test',
    },
  }).toString();
const write = (name: string, text: string) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-q', '-m', message);
};
async function run(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out, err };
}
const pr = async () => {
  const r = await run('pr', '--base', 'main', '--format', 'json');
  return { code: r.code, review: JSON.parse(r.out) as ChangeReview };
};
const text = async () => (await run('pr', '--base', 'main')).out;
const release = async () => {
  const r = await run('wydanie', '--base', 'main', '--client', 'Gabinet Wisła', '-o', 'raport');
  const file = (end: string) => {
    const name = readdirSync(join(dir, 'raport')).find((f) => f.endsWith(end)) ?? '';
    return readFileSync(join(dir, 'raport', name), 'utf8');
  };
  return {
    ...r,
    html: file('.html').replace(/\s+/g, ' '),
    json: JSON.parse(file('raport-wydania.json')) as ReleaseReport,
  };
};

const code = (...lines: string[]) =>
  [
    "import { PrismaClient } from '@prisma/client';",
    'const prisma = new PrismaClient();',
    'export async function wizyta(id: number) {',
    '  const pacjent = await prisma.pacjenci.findUnique({ where: { id } });',
    ...lines.map((l) => `  ${l}`),
    '}',
    '',
  ].join('\n');

beforeAll(async () => {
  template = mkdtempSync(join(tmpdir(), 'stonekeep-dziennik-'));
  dir = template;
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  write(
    'db/1.sql',
    'CREATE TABLE pacjenci (\n  id int,\n  imie text,\n  telefon text,\n  data_urodzenia date,\n  pesel char(11),\n  rozpoznanie text\n);\n',
  );
  write('stonekeep.config.json', '{ "flows": {} }');
  // the mess that is there: the whole patient goes to the log
  write('src/wizyty.ts', code('console.log(pacjent);'));
  await run('scan');
  commit('start');
  git('switch', '-q', '-c', 'zmiana');
});
afterAll(() => rmSync(template, { recursive: true, force: true }));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-dziennik-'));
  cpSync(template, dir, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const asks = (r: ChangeReview) =>
  r.items.filter((i) => i.decision !== 'show').map((i) => `${i.decision} ${i.kind} ${i.fieldId}`);

describe('grave data newly written to a log', () => {
  it('asks in another file, although the same patient was logged before', async () => {
    write('src/recepta.ts', code('console.log(pacjent?.pesel);'));
    commit('recepta');
    const r = await pr();
    expect(r.review.decision).toBe('review');
    expect(asks(r.review)).toEqual(['review new-path pacjenci.pesel']);
    expect(r.review.items[0]?.location).toEqual({ file: 'src/recepta.ts', line: 5 });
    expect(await text()).not.toContain('Nic nie wymaga decyzji');
    const report = await release();
    expect(report.json.state).toBe('to_decide');
    expect(report.json.entries[0]).toMatchObject({ state: 'open' });
    expect(report.json.entries[0]?.about).toContain('pesel');
  });

  it('asks in the same file and names the new line, not the old one', async () => {
    write(
      'src/wizyty.ts',
      code('console.log(pacjent);', 'const x = id + 1;', 'console.log(x, pacjent?.rozpoznanie);'),
    );
    commit('rozpoznanie');
    const r = await pr();
    expect(asks(r.review)).toEqual(['review new-path pacjenci.rozpoznanie']);
    expect(r.review.items[0]?.location).toEqual({ file: 'src/wizyty.ts', line: 7 });

    // the new line stands above the old one, which moved down
    write('src/wizyty.ts', code('console.log(pacjent?.rozpoznanie);', 'console.log(pacjent);'));
    commit('wyżej');
    expect((await pr()).review.items[0]?.location).toEqual({ file: 'src/wizyty.ts', line: 5 });
  });

  it('stays a line without a question for a phone, for a hidden number and for a moved file', async () => {
    write('src/telefon.ts', code('console.log(pacjent?.telefon);'));
    write('src/skrot.ts', code("console.log(pacjent?.pesel.replace(/\\d/g, '*').slice(-2));"));
    commit('telefon');
    expect(asks((await pr()).review)).toEqual([]);
    git('mv', 'src/wizyty.ts', 'src/wizyta.ts');
    commit('przeniesione');
    expect(asks((await pr()).review)).toEqual([]);
  });

  it('is settled by an exception that the client accepted for the log', async () => {
    git('switch', '-q', 'main');
    write(
      'stonekeep.change-policy.yaml',
      "version: 1\nrevision: '1'\nexceptions:\n  - rule: new-path\n    field: pacjenci.pesel\n    recipient: log\n    owner: IOD\n    reason: dziennik zamknięty\n    expiresOn: '2099-01-01'\n",
    );
    commit('zasady');
    git('switch', '-q', 'zmiana');
    git('merge', '-q', 'main');
    write('src/recepta.ts', code('console.log(pacjent?.pesel);'));
    commit('recepta');
    expect(asks((await pr()).review)).toEqual([]);
  });
});

describe('the gravest line stands first', () => {
  it('before fields that only miss in the map, in `pr`; before the date of birth, in `flows`', async () => {
    write(
      'db/2.sql',
      ['adres', 'email', 'imie_matki', 'miasto']
        .map((c) => `ALTER TABLE pacjenci ADD COLUMN ${c} text;\n`)
        .join(''),
    );
    write('src/recepta.ts', code('console.log(pacjent?.pesel);'));
    commit('nowe kolumny bez mapy');
    const { review } = await pr();
    expect(review.items.filter((i) => i.kind === 'unmapped-field').length).toBeGreaterThan(2);
    expect(review.items[0]).toMatchObject({ kind: 'new-path', fieldId: 'pacjenci.pesel' });
    const lines = (await text()).split('\n');
    expect(lines.findIndex((l) => l.includes('pacjenci.pesel'))).toBeLessThan(
      lines.findIndex((l) => l.includes('mapie danych')),
    );
    const flows = (await run('flows')).out;
    expect(flows.indexOf('**pacjenci.pesel**')).toBeLessThan(
      flows.indexOf('**pacjenci.data_urodzenia**'),
    );
    expect(flows.indexOf('**pacjenci.rozpoznanie**')).toBeLessThan(
      flows.indexOf('**pacjenci.data_urodzenia**'),
    );
  });
});

const TO_AI =
  "await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: pacjent?.rozpoznanie }] }) });";

describe('the report for the client says who stopped the version', () => {
  it('and never speaks of broken rules in a project that has none', async () => {
    write('src/ai.ts', code(TO_AI));
    commit('asystent');
    const r = await release();
    expect(r.code).toBe(1);
    expect(r.json.state).toBe('stopped');
    expect(r.html).toContain('Wersja zatrzymana');
    expect(r.html).not.toMatch(/łamie|uzgodnion\w+ z klientem\. Trzeba/);
    expect(r.html).toContain('Zatrzymał ją program, a nie zasada uzgodniona z klientem');
    expect(r.html).toContain('nikt nie zapisał na to decyzji');
  });

  it('says it when a rule of the base stops the version, and not for a rule that came with it', async () => {
    const ban =
      "version: 1\nrevision: '1'\nprohibitions:\n  - id: zdrowie-nie-do-ai\n    categories: [health]\n    sinks: [ai]\n    reason: Klient się nie zgadza.\n";
    write('src/ai.ts', code(TO_AI));
    write('stonekeep.change-policy.yaml', ban);
    commit('asystent i zakaz naraz');
    expect((await release()).html).not.toContain('Zmiana łamie zasady');
    rmSync(join(dir, 'raport'), { recursive: true });

    git('switch', '-q', 'main');
    write('stonekeep.change-policy.yaml', ban);
    commit('zakaz');
    git('switch', '-q', 'zmiana');
    git('merge', '-q', 'main');
    expect((await release()).html).toContain('Zmiana łamie zasady uzgodnione z klientem');
  });
});

describe('one number, one meaning', () => {
  it('fields that nobody has explained are counted at the top, new and old apart', async () => {
    git('switch', '-q', 'main');
    write(
      'db/2.sql',
      'ALTER TABLE pacjenci ADD COLUMN uwagi text;\nALTER TABLE pacjenci ADD COLUMN notatka text;\n',
    );
    await run('scan');
    commit('dwa pola bez oceny');
    git('switch', '-q', '-c', 'nowa');
    write('src/x.ts', 'export const x = 1;\n');
    commit('nic osobowego');
    const r = await release();
    expect(r.html).toContain('nikt jeszcze nie powiedział, co w nich jest: 2');
    expect(r.html).not.toContain('nikt jeszcze nie przejrzał: 0');
    expect(r.html).toContain('nikt jeszcze nie przejrzał: 2 (nowe: 0, z poprzedniej wersji: 2)');
    expect(r.out).toContain('nikt jeszcze nie przejrzał: 2 (nowe: 0, z poprzedniej wersji: 2)');
  });
});
