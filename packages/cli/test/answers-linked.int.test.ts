/**
 * An answer "nothing of these people here" that another answer of the same round contradicts: a key
 * leads from her rows to the table. It is refused when it is saved, in Polish and with the key, not
 * later by every plan (seed 1041515845 of the random generator, NAPRAWA-6 point 4).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main, type Io } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-linked-'));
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
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text);
     CREATE TABLE projekty (id int PRIMARY KEY, opis text, autor_id int REFERENCES klienci (id));
     CREATE TABLE wpisy (id int UNIQUE, opis text, projekty_id int NOT NULL REFERENCES projekty (id));
     INSERT INTO klienci VALUES (1, 'Anna', 'a@x.pl'), (2, 'Bartek', 'b@x.pl');
     INSERT INTO projekty VALUES (1, 'jej', 1), (2, 'jego', 2);
     INSERT INTO wpisy VALUES (1, 'jej', 1), (2, 'jego', 2);`,
  );
});

async function run(answers: string[]) {
  let stdout = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: () => undefined,
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q: string) => {
      asked.push(q);
      return Promise.resolve(answers.shift() ?? 'nie');
    },
  };
  return { code: await main(['delete', '--subject-env', 'KTO'], io), stdout, asked };
}

const REFUSED =
  'Klucz wpisy.projekty_id prowadzi do wierszy tej osoby w tabeli projekty, więc jej wiersze wejdą do planu razem z wierszami projekty.';

it('both answers in one round: the contradicted one is not saved, the plan takes her rows', async () => {
  const r = await run(['2', '2']);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain('wpisy: nie zapisuję odpowiedzi „nie ma tu danych tych osób”.');
  expect(r.stdout).toContain(REFUSED);
  const saved = readFileSync(file, 'utf8');
  expect(saved).toContain('projekty');
  expect(saved).not.toContain('unrelatedTables');
  expect(r.stdout).toMatch(/usuń +wpisy +1 wiersz/);
  expect(r.stdout).not.toContain('nie można jej uznać');
});

it('an earlier answer that a new one contradicts is taken back, with the reason', async () => {
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}unrelatedTables: { wpisy: { reason: 'sprawdzone', columns: [id, opis, projekty_id] } }\n`,
  );
  const r = await run(['2']);
  expect(r.asked).toHaveLength(1);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain('wpisy: usuwam wcześniejszą odpowiedź „nie ma tu danych tych osób”.');
  expect(r.stdout).toContain(REFUSED);
  expect(readFileSync(file, 'utf8')).not.toContain('unrelatedTables');
  expect(r.stdout).toMatch(/usuń +wpisy +1 wiersz/);
});

it('an answer that no other contradicts is saved as before', async () => {
  const r = await run(['1', '2']);
  expect(r.stdout).not.toContain('nie zapisuję odpowiedzi');
  expect(readFileSync(file, 'utf8')).toContain('unrelatedTables');
  expect(r.stdout).toContain('uznane za niezwiązane z tymi osobami: wpisy');
});

it('a question about a shared row names the rows below it, and the warning counts them', async () => {
  writeFileSync(file, `${readFileSync(file, 'utf8')}tables: { projekty: { owner: [autor_id] } }\n`);
  await sql(
    url,
    `ALTER TABLE projekty ADD COLUMN polecony_id int REFERENCES klienci (id);
     UPDATE projekty SET polecony_id = 2 WHERE id = 1;`,
  );
  const r = await run(['2']);
  expect(r.stdout).toContain(
    'projekty: 1 wiersz tej osoby dotyczy też innych osób (polecony_id). Od nich zależy 1 wiersz w innych tabelach (wpisy: 1 wiersz).',
  );
  expect(r.stdout).toContain('Razem z nimi mogą zniknąć wiersze pod nimi: wpisy: 1 wiersz');
  expect(r.stdout).toMatch(
    /UWAGA: 2 wiersze z usuwanych dotyczy też innych osób: projekty 1, wpisy 1\./,
  );
});
