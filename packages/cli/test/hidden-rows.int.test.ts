/**
 * Row level security hides rows from an account without an error: the table reads as empty. An account that
 * may only read, as in a first look at a database, got "nie ma tu tej osoby" and a copy called complete, while
 * her address was there. What such an account cannot know must not be said.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { asRole, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-hidden-'));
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
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text);
     INSERT INTO klienci VALUES (1, 'ola@sklep.test'), (2, 'jan@sklep.test');
     CREATE TABLE newsletter (id int PRIMARY KEY, email text);
     INSERT INTO newsletter VALUES (1, 'ola@sklep.test');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id));
     INSERT INTO zamowienia VALUES (1, 1);`,
  );
  config();
});
const config = (more = ''): void =>
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
  );
const hide = (...tables: string[]): Promise<unknown> =>
  sql(url, tables.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join(' '));

async function run(argv: string[], as: 'reader' | 'owner' = 'reader') {
  let out = '';
  const go = (at: string): Promise<number> =>
    main([...argv, '--subject', '1'], {
      stdout: (t) => (out += t),
      stderr: (t) => (out += t),
      cwd: dir,
      env: { STONEKEEP_DATABASE_URL: at },
    });
  const code =
    as === 'owner'
      ? await go(url)
      : await asRole(
          harness,
          url,
          (role) => `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${role}`,
          go,
        );
  return { code, out };
}
const HIDDEN =
  /UWAGA: baza ukrywa przed tym kontem część wierszy \(row level security\) w tabelach: /;

it('a table nothing links to her: never "nie ma tu tej osoby", and the request stays open', async () => {
  await hide('newsletter');
  const r = await run(['delete', '--require-closable']);
  expect(r.out).toMatch(new RegExp(`${HIDDEN.source}newsletter\\.`));
  expect(r.out).not.toMatch(/newsletter.*nie ma tu tej osoby/);
  expect(r.out).toMatch(/newsletter: ta rola nie widzi wszystkich wierszy/);
  expect(r.out).toMatch(/postgres +newsletter +wynik nieznany/);
  // the owner sees the row, and there is nothing to warn about
  const owner = await run(['delete'], 'owner');
  expect(owner.out).toContain('newsletter: w 1 wierszu jest wartość tej osoby (email).');
  expect(owner.out).not.toMatch(HIDDEN);
});

it('a copy made by such an account is not complete', async () => {
  await hide('newsletter');
  const r = await run(['export', '--dry-run']);
  expect(r.code).toBe(4);
  expect(r.out).toMatch(HIDDEN);
  expect(r.out).toContain('Kopia nie jest pełna');
});

it('a table of the plan with 0 rows: the warning stands before the plan', async () => {
  await hide('zamowienia');
  const { out } = await run(['delete']);
  expect(out).toMatch(/usuń +zamowienia +0 wierszy/);
  expect(out.search(HIDDEN)).toBeGreaterThan(-1);
  expect(out.search(HIDDEN)).toBeLessThan(out.search(/usuń +zamowienia/));
});

it('the table of people: "nobody is there" cannot be said', async () => {
  await hide('klienci');
  for (const argv of [['delete'], ['export', '-o', 'kopia.zip']]) {
    const r = await run(argv);
    expect(r.code).toBe(5);
    expect(r.out).toContain('Nie wiadomo, czy jest osoba o tym kluczu');
    expect(r.out).toContain('BYPASSRLS');
    expect(r.out).not.toContain('Nie ma osoby o tym kluczu');
    expect(r.out).not.toContain('Nie znaleziono osoby');
  }
  expect(existsSync(join(dir, 'kopia.zip'))).toBe(false);
  // without row security the old sentence is true, and stays
  await sql(
    url,
    'ALTER TABLE klienci DISABLE ROW LEVEL SECURITY; DELETE FROM zamowienia; DELETE FROM klienci WHERE id = 1',
  );
  expect((await run(['delete'])).out).toContain('Nie ma osoby o tym kluczu');
});

it('a person who said what the table holds is not asked again', async () => {
  await hide('newsletter');
  config(
    "unrelatedTables: { newsletter: { reason: 'adresy firm', on: '2026-12-28', by: rola, columns: [email, id] } }\n",
  );
  const r = await run(['export', '--dry-run']);
  expect(r.code).toBe(0);
  expect(r.out).not.toMatch(HIDDEN);
});
