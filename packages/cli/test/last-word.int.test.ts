/**
 * "Wniosek można zamknąć" was the last line over a card of another client in which her name stood, and over places
 * that were left because the only answer offered was to leave them. The last word is not shorter than the truth.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-last-'));
let harness: PgHarness;
let url: string;
let seq = 0;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
  );
});
async function run(...argv: string[]) {
  let out = '';
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  return { code, out };
}
const DELETE = ['delete', '--subject', '1'];
/** The plan, that plan carried out, and the status of its report. */
async function whole(...more: string[]) {
  const plan = await run(...DELETE, ...more);
  const [code = 'none'] = /plan1-[\w-]+/.exec(plan.out) ?? [];
  const report = `raport-${++seq}.json`;
  const done = await run(...DELETE, ...more, '--apply', '--plan', code, '-o', join(dir, report));
  return { plan, done, status: await run('request-status', report), report };
}
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, email text);
  INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');`;
const LOOK =
  'Program nie ma już nic do zrobienia. Zanim zamkniesz wniosek, sprawdź jeszcze to, co niżej';

it('stands alone where nothing is left to look at', async () => {
  await sql(url, PEOPLE);
  const { done, status } = await whole();
  for (const r of [done, status]) {
    expect(r.code).toBe(0);
    expect(r.out).toContain('Wniosek: Wniosek można zamknąć\n');
    expect(r.out).not.toContain('Zanim zamkniesz');
  }
});

it('names the texts nobody read for her name, directly under it, and keeps exit code 0', async () => {
  await sql(
    url,
    'CREATE TABLE klienci (id int PRIMARY KEY, email text, notatki text); CREATE TABLE pusta (id int PRIMARY KEY, opis text); ' +
      "INSERT INTO klienci VALUES (1, 'anna@example.test', NULL), (2, 'jan@example.test', 'polecony przez Annę Nowak');",
  );
  const { done, status, report } = await whole();
  for (const r of [done, status]) {
    expect(r.code).toBe(0);
    expect(r.out).toContain(
      `Wniosek: ${LOOK}\n  Zanim zamkniesz, przejrzyj teksty, w których nikt nie szukał imienia ani nazwiska tej osoby: klienci.notatki.\n`,
    );
    expect(r.out).not.toContain('Wniosek można zamknąć');
  }
  const json = JSON.parse((await run('request-status', report, '--json')).out) as {
    decision: string;
    canConfirm: boolean;
    beforeClosing: unknown;
  };
  expect(json).toMatchObject({
    decision: 'closable',
    canConfirm: true,
    beforeClosing: { texts: ['klienci.notatki'], left: [] },
  });
});

it('names every place that stays because somebody said so', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE rekruterzy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), email text);
     INSERT INTO rekruterzy VALUES (5, 2, 'anna@example.test');
     CREATE TABLE newsletter (id int PRIMARY KEY, email text); INSERT INTO newsletter VALUES (1, 'anna@example.test'), (2, 'anna@example.test');`,
  );
  const { done, status } = await whole(
    ...['--place', 'rekruterzy.email=leave', '--place', 'newsletter.email=not-hers'],
  );
  for (const r of [done, status]) {
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Wniosek: ${LOOK}\n`);
    expect(r.out).toContain(
      'Dane tej osoby zostały w cudzym zapisie, bo tak ktoś odpowiedział: rekruterzy (email): 1 wiersz.',
    );
    expect(r.out).toContain(
      'Został zapis, o którym ktoś powiedział, że to nie dane tej osoby: newsletter (email): 2 wiersze.',
    );
  }
});

it('the question says how many rows no answer takes, and the plan names them', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE poczta (id int PRIMARY KEY, do_kogo text);
     INSERT INTO poczta VALUES (1, 'anna@example.test'), (2, 'anna@example.test, obcy@example.test'), (3, 'jan@example.test; anna@example.test');`,
  );
  const { plan, done, status } = await whole('--place', 'poczta.do_kogo=hers');
  expect(plan.out).toMatch(
    /poczta: może cudze: 2 z 3 wierszy zawierają też cudzy adres e-mail albo telefon/,
  );
  expect(done.out).toMatch(/usuń +poczta +1 wiersz/);
  expect(await sql(url, 'SELECT id FROM poczta ORDER BY id')).toEqual([{ id: 2 }, { id: 3 }]);
  expect(status.code).toBe(4);
});

it('the same before any answer', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE poczta (id int PRIMARY KEY, do_kogo text);
     INSERT INTO poczta VALUES (1, 'anna@example.test'), (2, 'anna@example.test, obcy@example.test');`,
  );
  expect((await run(...DELETE)).out).toContain(
    'UWAGA: 1 z 2 wierszy zawiera też cudzy adres e-mail albo telefon. Tych nie usunę, cokolwiek odpowiesz',
  );
});

it('no line that makes rows hers is offered while the address of somebody else is among them', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE poczta (id int PRIMARY KEY, klient_id int, kopia text);
     INSERT INTO poczta VALUES (1, 1, NULL), (2, 1, 'obcy@example.test');`,
  );
  const { out } = await run(...DELETE);
  expect(out).toContain('UWAGA: 1 z 2 wierszy zawiera też cudzy adres');
  expect(out).not.toContain('to jej dane: tables: { poczta');
  expect(out).toContain('--place "poczta.klient_id=hers"');
  await sql(url, 'DELETE FROM poczta WHERE id = 2');
  expect((await run(...DELETE)).out).toContain('to jej dane: tables: { poczta: { owner: klient_id');
});

it('a row that names another customer stays under a key of the config, and the plan says why', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE spis (customer_id int PRIMARY KEY, user_id int, miasto text); INSERT INTO spis VALUES (1, 2, 'x');`,
  );
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    "version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { spis: { owner: customer_id, foreignKeys: [{ column: customer_id, references: klienci.id }], sharedRows: { action: delete, reason: 'x' } } }\n",
  );
  const { plan, status } = await whole();
  expect(plan.out).toContain(
    'spis (user_id): może cudze: 1 z 1 wiersza wskazuje w kolumnie user_id inną osobę',
  );
  expect(await sql(url, 'SELECT customer_id FROM spis')).toEqual([{ customer_id: 1 }]);
  expect(status.code).toBe(4);
});

it('a number given to her after somebody else: how many rows hold his phone', async () => {
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text, stary_nr int); INSERT INTO klienci VALUES (1, 'anna@example.test', '600 100 200', 64);
     CREATE TABLE zlecenia (id int PRIMARY KEY, klient_id int, telefon text); INSERT INTO zlecenia VALUES (1, 64, '700 800 900'), (2, 64, NULL);`,
  );
  const { out } = await run(...DELETE);
  expect(out).toMatch(
    /zlecenia: .*stary_nr.*UWAGA: 1 z 2 wierszy zawiera też cudzy adres e-mail albo telefon/,
  );
});
