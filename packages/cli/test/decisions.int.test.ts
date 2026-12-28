/** The questions about somebody's database: in a script as lines to paste, in a terminal asked once. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeletionReport } from '@stonekeep/connectors';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-decisions-'));
const file = join(dir, 'stonekeep.connector.yaml');
const BASE =
  '# my shop\nversion: 1\nconnector: postgres\nsubject: { table: klienci, key: id } # people\n';
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
/**
 * A table with a PESEL that nobody links to. On MySQL and MariaDB a schema is a database, which the engine does not
 * read: there the same table stands in her database, so that every case of this file runs there too.
 */
const OSOBY = process.env.STONEKEEP_TEST_ENGINE === undefined ? 'crm.osoby' : 'osoby_crm';
beforeEach(async () => {
  url = await harness.newDatabase();
  writeFileSync(file, BASE);
  for (const name of ['raport.json', 'proba.json', 'kopia.zip'])
    rmSync(join(dir, name), { force: true });
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text);
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), obsluguje_id int REFERENCES klienci (id));
     CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), numer text);
     CREATE TABLE koszyk (id int PRIMARY KEY, klient_id int, produkt text);
     ${OSOBY === 'crm.osoby' ? 'CREATE SCHEMA crm; ' : ''}CREATE TABLE ${OSOBY} (id int, pesel text); INSERT INTO ${OSOBY} VALUES (7, '0');
     INSERT INTO klienci VALUES (1, 'a@example.test'), (2, 'b@example.test');
     INSERT INTO zamowienia VALUES (10, 1, NULL), (20, 2, 1);
     INSERT INTO faktury VALUES (100, 1, 'FV/1'); INSERT INTO koszyk VALUES (7, 1, 'x'), (8, 2, 'y');`,
  );
});

async function run(argv: string[], answers?: string[], say?: (question: string) => string) {
  let stdout = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: () => undefined,
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ...(say
      ? { ask: (q: string) => Promise.resolve(q.startsWith('Zapisać je?') ? 'tak' : say(q)) }
      : {}),
    ...(answers
      ? {
          ask: (q: string) => {
            if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
            asked.push(q);
            // with nothing left to type: Enter at a question with numbers, "nie" at the last one
            const last = q.startsWith('Numer odpowiedzi') ? '' : 'nie';
            return Promise.resolve(answers.shift() ?? last);
          },
        }
      : {}),
  };
  const code = await main(argv, io);
  expect(notCarriedOut(argv, code, stdout)).toBeUndefined();
  return { code, stdout, asked };
}
const DELETE = ['delete', '--subject-env', 'KTO'];

const count = async (table: string, where = 'true'): Promise<number> =>
  (await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]?.n ??
  -1;

it('a script gets all questions at once, with lines that work, and exit code 5', async () => {
  const r = await run(DELETE);
  expect(r.code).toBe(5);
  expect(r.stdout).not.toContain('plan1-');
  for (const line of [
    'zostaw wiersze, usuń jej ślad: tables: { zamowienia: { owner: [klient_id] } }',
    'tables: { zamowienia: { owner: [klient_id, obsluguje_id] } }   (1 z nich dotyczy też innych osób)',
    "zachowaj: tables: { faktury: { retain: { reason: 'Dokumenty księgowe' } } }",
    'to jej dane: tables: { koszyk: { owner: klient_id, foreignKeys: [{ column: klient_id, references: klienci.id }] } }',
    // A name with a dot is quoted, one without is not.
    `unrelatedTables: { ${OSOBY.includes('.') ? `'${OSOBY}'` : OSOBY}: { reason: 'dlaczego', on: 'RRRR-MM-DD', by: 'rola', columns: [id, pesel] } }`,
  ])
    expect(r.stdout).toContain(line);
  expect((await run([...DELETE, '--json'])).code).toBe(5);

  writeFileSync(
    file,
    `${BASE}tables:
  zamowienia: { owner: [klient_id] }
  faktury: { retain: { reason: 'Dokumenty księgowe' } }
  koszyk: { owner: klient_id, foreignKeys: [{ column: klient_id, references: klienci.id }] }
unrelatedTables: { '${OSOBY}': { reason: 'dlaczego', columns: [id, pesel] } }\n`,
  );
  const next = await run(DELETE);
  expect(next.code).toBe(0);
  expect(next.stdout).toContain('plan1-');
  expect(next.stdout).not.toContain('ktoś musi to rozstrzygnąć');
});

it.each(['', 'tak', '1', 'nie wiem'])(
  '%j everywhere deletes nothing that is in doubt',
  async (answer) => {
    const r = await run([...DELETE, '--apply'], Array<string>(30).fill(answer));
    expect(r.code).toBe(5);
    expect(await count('zamowienia')).toBe(2);
    // "tak" is no number: nothing was written down. The other answers are kept.
    if (answer === 'tak') expect(readFileSync(file, 'utf8')).toBe(BASE);
    const done = await run([...DELETE, '--apply'], undefined, (q) =>
      q.startsWith('Numer odpowiedzi') ? '' : 'tak',
    );
    expect(done.code).toBe(0);
    expect(await count('zamowienia')).toBe(1); // her own order is clear and goes
    expect(await sql(url, 'SELECT * FROM zamowienia')).toEqual([
      { id: 20, klient_id: 2, obsluguje_id: null },
    ]);
    expect(await count('faktury')).toBe(1);
    expect(await count('koszyk')).toBe(2);
  },
);

it('a terminal asks in the words of a shop, says how many rows, and keeps the answers', async () => {
  // invoices: keep; orders she handled: keep; the basket: hers; the other schema: nothing about her
  const r = await run(DELETE, ['', '', '2', '2']);
  expect(r.code).toBe(0);
  expect(r.asked).toHaveLength(4);
  expect(r.stdout).toContain('faktury (1 wiersz): to wygląda na dokumenty księgowe.');
  expect(r.stdout).toContain('zamowienia: 1 wiersz łączy z tą osobą kolumna obsluguje_id.');
  expect(r.stdout).toContain(
    '  1. Ta osoba jest w nich tylko wpisana: wiersze zostają, znika jej ślad.',
  );
  expect(r.stdout).toContain(
    '  2. To jej własne dane: usuń 1 wiersz. Inne osoby są wpisane w 1 z nich',
  );
  expect(r.stdout).toContain('koszyk: w 1 wierszu kolumna klient_id ma numer tej osoby');
  expect(r.stdout).toContain('plan1-');
  const text = readFileSync(file, 'utf8');
  expect(text).toContain('# my shop');
  expect(text).toContain('# people');

  const again = await run([...DELETE, '--apply', '-o', 'raport.json'], ['tak']);
  expect(again.asked).toEqual([expect.stringContaining('Wykonać dokładnie ten plan?')]);
  expect(again.code).toBe(0);
  expect(await sql(url, 'SELECT id FROM koszyk')).toEqual([{ id: 8 }]);
  const report = JSON.parse(readFileSync(join(dir, 'raport.json'), 'utf8')) as DeletionReport;
  const lines = report.request.resources.map((x) => `${x.resource} ${x.state} ${x.reason}`);
  expect(lines).toContain('faktury retained kept_by_rule');
  expect(lines).toContain('zamowienia executed acknowledged_by_system');
  expect(lines).toContain('link:zamowienia retained link_removed');
});

it('rows of others that go are said before the last question and in the report', async () => {
  writeFileSync(file, `${BASE}tables: { faktury: { erase: test } }\n`);
  // "hers"; the two places later; then the follow-up: delete although others are concerned
  const r = await run([...DELETE, '--apply', '-o', 'raport.json'], ['2', '1', '1', '2', 'tak']);
  expect(r.stdout).toContain('UWAGA: 1 wiersz z usuwanych dotyczy też innych osób: zamowienia 1.');
  expect(r.asked.at(-1)).toContain('Wykonać');
  expect(r.code).toBe(0);
  expect(await count('zamowienia')).toBe(0);
  const report = JSON.parse(readFileSync(join(dir, 'raport.json'), 'utf8')) as DeletionReport;
  expect(report.connectors[0]?.database?.alsoOthers).toEqual([{ table: 'zamowienia', rows: 1 }]);
});

it('a dry run with -o and a question writes the plan after the answers', async () => {
  const r = await run([...DELETE, '-o', 'proba.json'], ['', '', '', '']);
  expect(r.code).toBe(0);
  expect(
    (JSON.parse(readFileSync(join(dir, 'proba.json'), 'utf8')) as DeletionReport).plan?.code,
  ).toMatch(/^plan1-/);
});

it('names with Polish letters and spaces can be answered about', async () => {
  await sql(
    url,
    `CREATE TABLE "zamówienia hurt" (id int PRIMARY KEY, "dodał_id" int REFERENCES klienci (id), opis text);
     INSERT INTO "zamówienia hurt" (id, "dodał_id") VALUES (1, 1);`,
  );
  const r = await run([...DELETE, '--apply'], ['', '', '', '', 'tak']);
  expect(r.code).toBe(0);
  expect(readFileSync(file, 'utf8')).toContain('zamówienia hurt');
  expect(r.stdout).toMatch(
    /zamówienia hurt: 1 wiersz zostaje; znikło w nim tylko powiązanie z osobą z wniosku \(\S+\)\. Treść zostaje w kolumnach: opis\./,
  );
  expect(await sql(url, 'SELECT * FROM "zamówienia hurt"')).toEqual([
    { id: 1, dodał_id: null, opis: null },
  ]);
});

it('her address in a newsletter is asked about in every case, and only where it is', async () => {
  writeFileSync(
    file,
    `${BASE}tables: { zamowienia: { owner: klient_id }, faktury: { erase: test }, koszyk: { exclude: true } }\nunrelatedTables: { ${OSOBY}: { reason: x, columns: [id, pesel] } }\n`,
  );
  await sql(
    url,
    `CREATE TABLE newsletter (id int PRIMARY KEY, email text); INSERT INTO newsletter VALUES (1, 'A@example.test'), (2, 'x@example.test')`,
  );
  const unsure = await run(DELETE, ['']);
  expect(unsure.asked).toHaveLength(1);
  expect(unsure.stdout).toContain('newsletter: w 1 wierszu jest jej adres e-mail (kolumna email).');
  const r = await run([...DELETE, '--apply', '-o', 'raport.json'], ['2', 'tak']);
  expect(r.code).toBe(0);
  // Nobody said whose the row is, so the summary says just that.
  expect(unsure.stdout).toContain('Nikt jeszcze nie rozstrzygnął, czyje to wiersze');
  expect(unsure.stdout).not.toContain('bez powiązania z osobą');
  expect(await sql(url, 'SELECT id FROM newsletter')).toEqual([{ id: 2 }]);
  // nothing about it in the config: the next person is another question
  expect(readFileSync(file, 'utf8')).not.toContain('newsletter');
  expect((await run(['delete', '--subject', '2'], [''])).stdout).toMatch(
    /newsletter \(email\): sprawdzono o \d\d:\d\d:\d\d, nie ma tu tej osoby\./,
  );
});

it('an export asks whose the rows are before it writes a file', async () => {
  const r = await run(['export', '--subject-env', 'KTO', '-o', 'kopia.zip']);
  expect(r.code).toBe(5);
  expect(r.stdout).toContain(
    "to nie jej wiersze: tables: { zamowienia: { copyRows: [{ column: obsluguje_id, action: leave_out, reason: 'dlaczego' }] } }",
  );
  expect(() => readFileSync(join(dir, 'kopia.zip'))).toThrow();
  // Nobody knows whose the orders are: nothing is saved, so the next copy asks again.
  const asked = await run(['export', '--subject-env', 'KTO', '-o', 'kopia.zip'], ['1']);
  expect(asked.code).toBe(4);
  expect(asked.stdout).toContain('Kopia nie jest pełna');
  expect(readFileSync(join(dir, 'kopia.zip')).length).toBeGreaterThan(100);
  const full = await run(['export', '--subject-env', 'KTO', '-o', 'kopia.zip'], ['2', '2', '2']);
  expect(full.code).toBe(0);
});
