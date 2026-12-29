/** `ankieta zaproponuj`: a form is no evidence, and what the code shows answers who gets data and what a log holds. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { questionnaire as qn } from '@stonekeep/core';
import { main, type Io } from '../src/index.js';

let dir: string;
const write = (name: string, text: string) => {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
};
async function run(...argv: string[]) {
  let out = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd: dir, env: {} };
  return { code: await main(argv, io), out };
}
const file = () =>
  JSON.parse(readFileSync(join(dir, 'stonekeep.ankieta.json'), 'utf8')) as qn.QuestionnaireFile;
const offered = (id: string) =>
  (file().proposals[id] ?? []).map((e) => file().evidence.find((x) => x.id === e)?.kind).sort();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-ankieta-kod-'));
  write('db/1.sql', 'CREATE TABLE pacjenci (id int, imie text, telefon text, pesel char(11));\n');
  write('stonekeep.config.json', '{ "flows": {} }');
  write(
    'src/wizyty.ts',
    "import { PrismaClient } from '@prisma/client';\nconst prisma = new PrismaClient();\nexport async function wizyta(id: number) {\n  const p = await prisma.pacjenci.findUnique({ where: { id } });\n  console.log(p?.pesel);\n  await fetch('https://api.bramka-sms.pl/wyslij', { method: 'POST', body: JSON.stringify({ tel: p?.telefon }) });\n}\n",
  );
  write(
    'k.csv',
    'Lp.;Obszar;Pytanie\r\n1;Odbiorcy;Komu przekazywane są dane?\r\n2;Logi;Czy numery PESEL są zapisywane w logach?\r\n3;Dostęp do danych;Czy logowanie wymaga drugiego składnika?\r\n4;Rejestr;Czy prowadzą Państwo rejestr czynności przetwarzania?\r\n5;Dane;Jakie dane osobowe pacjentów są w systemie?\r\n',
  );
  await run('scan');
  expect((await run('ankieta', 'import', 'k.csv')).code).toBe(0);
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

it('answers who gets the data and what is in the log from the code, and stays silent elsewhere', async () => {
  const r = await run('ankieta', 'zaproponuj');
  expect(r.code).toBe(0);
  expect(offered('1')).toEqual(['odbiorcy']);
  expect(offered('2')).toEqual(['dziennik']);
  expect(offered('3')).toEqual([]);
  expect(offered('5')).toEqual(['mapa-danych']);
  const fact = (kind: string) => file().evidence.find((e) => e.kind === kind);
  expect(fact('odbiorcy')?.fact).toContain('api.bramka-sms.pl: pacjenci.telefon');
  expect(fact('odbiorcy')?.fact).not.toContain('pesel');
  expect(fact('dziennik')?.fact).toContain('pacjenci.pesel');
  expect(fact('dziennik')?.limitation).toContain('a nie dowód');
  expect(r.out).toContain('Do 2 pytań program nie ma ustalenia');
  // asked again on the same day, nothing is written twice
  const before = file().evidence.length;
  await run('ankieta', 'zaproponuj');
  expect(file().evidence.length).toBe(before);
});

it('a missing questionnaire is named as such, not as a fault of the program', async () => {
  rmSync(join(dir, 'stonekeep.ankieta.json'));
  const r = await run('ankieta', 'zaproponuj');
  expect(r.code).toBe(2);
  expect(r.out).toContain('Nie ma pliku ankiety');
  expect(r.out).not.toContain('Nieoczekiwany');
});

it('a starter file is no evidence: no register, no measure, no recipient from "TODO"', async () => {
  await run('ropa', '--init');
  expect(readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8')).toContain('TODO');
  await run('policy', '--init');
  const r = await run('ankieta', 'zaproponuj');
  expect(file().evidence.map((e) => e.kind)).not.toContain('rejestr');
  expect(file().evidence.map((e) => e.kind)).not.toContain('polityka');
  expect(offered('4')).toEqual([]);
  expect(r.out).toContain('niewypełniony wzór');
  expect(r.out).not.toContain('środek bezpieczeństwa');
});

it('says that nobody read the code where the project has no section flows', async () => {
  write('stonekeep.config.json', '{}');
  const r = await run('ankieta', 'zaproponuj');
  expect(r.code).toBe(0);
  expect(r.out).toContain('Kodu nie czytano');
  expect(offered('1')).toEqual([]);
  expect(offered('2')).toEqual([]);
});
