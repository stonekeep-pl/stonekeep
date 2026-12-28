/**
 * The program does what its sentence says. Her thread was called hers, and below it stood a post with her phone that
 * the same plan called a row of somebody else: "tych wierszy nie usuwam". It was deleted all the same, also after the
 * offered answer `leave`, and the report said that it had stayed.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-below-'));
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
/** The plan, that plan carried out, and the state of the request by its report. */
async function whole(...places: string[]) {
  const args = ['delete', '--subject', '1', ...places.flatMap((p) => ['--place', p])];
  const plan = await run(...args);
  const [code = 'none'] = /plan1-[\w-]+/.exec(plan.out) ?? [];
  const report = `raport-${++seq}.json`;
  const done = await run(...args, '--apply', '--plan', code, '-o', join(dir, report));
  return { plan, done, status: await run('request-status', report) };
}
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r['id']);
/** Thread 1 has a post without a word about her, thread 2 the post with her phone and a file below it. */
const THREADS = (rule: string): string =>
  `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(80), telefon varchar(40)); INSERT INTO klienci VALUES (1, 'anna@example.test', '600 100 200'), (2, 'jan@example.test', NULL);
   CREATE TABLE watki (id int PRIMARY KEY, email varchar(80)); INSERT INTO watki VALUES (1, 'anna@example.test'), (2, 'anna@example.test');
   CREATE TABLE wpisy (id int PRIMARY KEY, watek_id int NOT NULL, telefon varchar(40), FOREIGN KEY (watek_id) REFERENCES watki (id)${rule}); INSERT INTO wpisy VALUES (1, 1, NULL), (2, 2, '600 100 200');
   CREATE TABLE pliki (id int PRIMARY KEY, wpis_id int NOT NULL, nazwa varchar(40), FOREIGN KEY (wpis_id) REFERENCES wpisy (id)${rule}); INSERT INTO pliki VALUES (1, 1, 'a'), (2, 2, 'b');`;
const rows = async (): Promise<unknown[][]> => [
  await ids('watki'),
  await ids('wpisy'),
  await ids('pliki'),
];

describe.each(['', ' ON DELETE CASCADE'])('a post below her thread%s', (rule) => {
  beforeEach(async () => {
    await sql(url, THREADS(rule));
  });

  it('the question says before any answer what goes with the thread and what stays', async () => {
    const { plan } = await whole();
    expect(plan.out).toMatch(
      /watki: .*Od nich zależą 2 wiersze w innych tabelach \(pliki: 1 wiersz, wpisy: 1 wiersz\)/,
    );
    expect(plan.out).toMatch(
      /one zostają, cokolwiek odpowiesz, a z nimi wiersze, na które wskazują/,
    );
    expect(plan.out).toMatch(/wpisy: 1 wiersz należy do innych osób.*Tych wierszy nie usuwam/);
    expect(await rows()).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
  });

  it.each([
    ['no answer about the post', ['watki.email=hers']],
    ['the offered `leave`', ['watki.email=hers', 'wpisy.telefon=leave']],
    ['hers about both', ['watki.email=hers', 'wpisy.telefon=hers']],
    ['not hers about the post', ['watki.email=hers', 'wpisy.telefon=not-hers']],
  ])('%s: the post stays with its file, and so does the thread it needs', async (name, places) => {
    const { plan, done, status } = await whole(...places);
    expect(await rows()).toEqual([[2], [2], [2]]);
    for (const { out } of [plan, done]) {
      for (const table of ['watki', 'wpisy', 'pliki'])
        expect(out).toMatch(new RegExp(`usuń +${table} +1 wiersz`));
      expect(out).not.toMatch(/usuń +(?:watki|wpisy|pliki) +2/);
      // The thread that stays is named, with the reason, and no answer is offered that would change nothing.
      expect(out).not.toContain('--place "watki.email=hers"');
      expect(out).toMatch(/watki(?: \(email\))?: 1 wiersz bez zmian mimo odpowiedzi „to jej dane”/);
    }
    expect(done.out).toContain('Wniosku nie można jeszcze zamknąć');
    expect(status.code).toBe(4);
    expect(status.out).toMatch(/watki +wynik nieznany +1/);
    // Both are named as left: the post as an open place, or as the place somebody decided to leave.
    expect(status.out).toMatch(
      name.includes('leave')
        ? /zostały w cudzym zapisie, bo tak ktoś odpowiedział: wpisy \(telefon\): 1 wiersz/
        : /wpisy +wynik nieznany +1/,
    );
  });
});

it('where the only post stays, no line of the plan deletes anything of the two tables', async () => {
  await sql(
    url,
    `${THREADS('')} DELETE FROM pliki WHERE id = 1; DELETE FROM wpisy WHERE id = 1; DELETE FROM watki WHERE id = 1;`,
  );
  const { plan, done } = await whole('watki.email=hers', 'wpisy.telefon=leave');
  expect([plan.code, done.code]).toEqual([0, 0]);
  for (const { out } of [plan, done]) expect(out).not.toMatch(/usuń +(?:watki|wpisy|pliki)/);
  expect(await ids('klienci')).toEqual([2]);
  expect(await rows()).toEqual([[2], [2], [2]]);
});
