/**
 * What a busy person reads and types who believes the program: the words around the four faults of the trial on
 * fourteen firms (`engine-second-trial.int.test.ts` has the rows).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-second-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  config('');
});
const config = (more: string): void =>
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
  );
async function run(argv: string[], ask?: (question: string) => string) {
  let out = '';
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
    ...(ask ? { ask: (q: string) => Promise.resolve(ask(q)) } : {}),
  });
  return { code, out: out.replace(/\s+/g, ' ') };
}
const DELETE = ['delete', '--subject', '1'];
const CLEAN = [...DELETE, '--mode', 'anonymize'];
async function carryOut(argv: string[], report = 'raport.json') {
  const plan = await run(argv);
  const [code = 'none'] = /plan1-[\w-]+/.exec(plan.out) ?? [];
  return run([...argv, '--apply', '--plan', code, '-o', join(dir, report)]);
}
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, nazwisko text, email text);
  INSERT INTO klienci VALUES (1, 'Anna', 'Nowak', 'anna@example.test'), (2, 'Jan', 'Nowak', 'jan@example.test');`;

it('of a kept record the plan says how many rows lose the link', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE karty (nr varchar(20) PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), drugi_klient_id int REFERENCES klienci (id));
     INSERT INTO karty VALUES ('K1', 1, NULL), ('K2', 1, 2);
     CREATE TABLE paragony (id int PRIMARY KEY, nr_karty varchar(20) REFERENCES karty (nr));
     INSERT INTO paragony VALUES (1, 'K1'), (2, 'K1'), (3, 'K2'), (4, 'K2'), (5, 'K2');`,
  );
  config(
    "tables: { karty: { sharedRows: { action: keep, reason: 'i męża' } }, paragony: { retain: { reason: 'Podatki' } } }\n",
  );
  expect((await run(DELETE)).out).toContain(
    'zachowaj paragony 5 wierszy, wyczyść w 2 z nich: nr_karty',
  );
});

it('the kinds are counted by name, and no line takes them all', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE media (id int PRIMARY KEY, model_type text, model_id int);
     INSERT INTO media VALUES (1, 'App\\Models\\Klient', 1), (2, 'App\\Models\\Narzedzie', 1), (3, 'App\\Models\\Narzedzie', 1);`,
  );
  const { out } = await run(DELETE);
  expect(out).toContain('App\\Models\\Klient (1 wiersz), App\\Models\\Narzedzie (2 wiersze)');
  expect(out).not.toMatch(/media\.model_id=hers|owner: model_id/);
  // The line ends with what a person does now.
  expect(out).toContain(
    'Co zrobić: usuń w swojej aplikacji albo ręcznie tylko wiersze rodzaju App\\Models\\Klient, jeśli są tej osoby, a po przebiegu potwierdź to miejsce: stonekeep request-status raport.json --decisions decyzje.yaml --confirm postgres:media --role "rola"',
  );
  expect(out).toContain('--place "media.model_id=not-hers"');
});

const NOTICE = `${PEOPLE} CREATE TABLE powiadomienia (id int PRIMARY KEY, email text);
  INSERT INTO powiadomienia VALUES (1, 'anna@example.test'), (2, 'jan@example.test');`;

it('a cleaning says the order, and a run after it says that it could find nothing', async () => {
  await sql(url, NOTICE);
  const plan = await run(CLEAN);
  expect(plan.code).toBe(5);
  expect(plan.out).toContain(
    'Najpierw rozstrzygnij, czyje są wiersze w: powiadomienia (1 wiersz). Czyszczenie usunie adres i telefon',
  );
  const done = await carryOut([...CLEAN, '--place', 'powiadomienia.email=hers']);
  expect(done.code).toBe(0);
  expect(await sql(url, 'SELECT id FROM powiadomienia')).toEqual([{ id: 2 }]);

  const later = await carryOut(CLEAN, 'drugi.json');
  expect(later.out).toContain('UWAGA: wpis tej osoby jest już wyczyszczony');
  expect(later.out).not.toContain('nie ma tu tej osoby');
  // The second report closes nothing by itself: what stood elsewhere is in the first one.
  const status = ['request-status', 'drugi.json', '--decisions', 'decyzje.yaml'];
  expect((await run(['request-status', 'drugi.json'])).code).toBe(4);
  await run([
    ...status,
    ...[
      '--confirm',
      'postgres:*',
      '--confirm',
      'postgres:powiadomienia',
      '--role',
      'administrator',
      '--evidence',
      'raport.json zamknięty',
    ],
  ]);
  expect((await run(status)).code).toBe(0);
});

it('in a terminal an unanswered place stops the cleaning, and "hers" deletes the row', async () => {
  await sql(url, NOTICE);
  const unsure = await run([...CLEAN, '--apply'], (q) =>
    q.startsWith('Numer odpowiedzi') ? '' : 'tak',
  );
  expect(unsure.code).toBe(5);
  expect(unsure.out).toContain('czyszczenie nie ruszy, dopóki tego nie rozstrzygniesz');
  expect(JSON.stringify(await sql(url, 'SELECT * FROM klienci WHERE id = 1'))).toContain('anna@');
  const sure = await run([...CLEAN, '--apply'], (q) =>
    q.startsWith('Numer odpowiedzi') ? '2' : 'tak',
  );
  expect(sure.out).toContain('To jej dane: usuń 1 wiersz');
  expect(sure.code).toBe(0);
  expect(await sql(url, 'SELECT id FROM powiadomienia')).toEqual([{ id: 2 }]);
});

it('what the config puts aside stands in every plan and in the report', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE platnosci (id int PRIMARY KEY, autor_id int, platnik_email text); INSERT INTO platnosci VALUES (1, 1, 'anna@example.test');`,
  );
  config(
    "tables: { platnosci: { owner: [], foreignKeys: [{ column: platnik_email, references: klienci.email }], notPerson: [{ column: autor_id, reason: 'kasjer' }] } }\n",
  );
  for (const argv of [DELETE, CLEAN]) {
    const { out } = await run(argv);
    expect(out).toContain('odłożone platnosci: według konfiguracji (owner: [])');
    expect(out).toContain(
      'odłożone platnosci.autor_id: według konfiguracji (notPerson) nigdy nie wskazuje osoby: kasjer',
    );
  }
});

it('a medical file that would lose its patient is a question, and the answer stays in the config', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE dokumentacja (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id));
     INSERT INTO dokumentacja VALUES (1, 1);`,
  );
  const rule = "tables: { dokumentacja: { retain: { reason: 'Dokumentacja medyczna' } } }\n";
  config(rule);
  const plan = await run(CLEAN);
  expect(plan.code).toBe(5);
  expect(plan.out).toContain('Po czyszczeniu nie będzie wiadomo, czyje są.');
  expect(plan.out).toContain('zostaw te dane: tables: { klienci: { keep: [{ column: imie');
  expect(plan.out).not.toMatch(/Aby wykonać dokładnie ten plan/);
  // Enter keeps her name; the address goes.
  const done = await run([...CLEAN, '--apply'], (q) =>
    q.startsWith('Numer odpowiedzi') ? '' : 'tak',
  );
  expect(done.code).toBe(0);
  expect(await sql(url, 'SELECT imie, nazwisko, email FROM klienci WHERE id = 1')).toEqual([
    { imie: 'Anna', nazwisko: 'Nowak', email: null },
  ]);
  expect(readFileSync(file, 'utf8')).toMatch(/keep: \[?\s*(?:- )?\{? ?column: imie/);
  // Whoever wants them cleared says so once.
  await sql(url, "UPDATE klienci SET email = 'anna@example.test' WHERE id = 1");
  config(
    "tables: { dokumentacja: { retain: { reason: 'Dokumentacja medyczna' } }, klienci: { anonymize: [imie, nazwisko] } }\n",
  );
  expect((await carryOut(CLEAN, 'nazwisko.json')).code).toBe(0);
  expect(await sql(url, 'SELECT nazwisko FROM klienci WHERE id = 1')).toEqual([{ nazwisko: null }]);
});
