/**
 * A command that a report advises is run word for word and has to do what its sentence says: the
 * answers of a dialog that are kept nowhere are part of it, and nothing is advised that needs her row
 * once that row is gone.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-advised-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

/** A complaint of nobody below an item of nobody below her order: the item stays, and so does her order. */
const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test'),(3,'ewa@sklep.test');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(9,2,90);
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), klient_id int); INSERT INTO pozycje VALUES (1,1,NULL),(9,9,2);
  CREATE TABLE reklamacje (id int PRIMARY KEY, pozycja_id int NOT NULL REFERENCES pozycje (id), klient_id int); INSERT INTO reklamacje VALUES (1,1,NULL);`;
/** Her orders are hers, the item is hers, the complaint nobody knows, the item goes although others need it. */
const ANSWERS = ['2', '2', '1', '2'];
const BASE = ['delete', '--require-closable', '--subject-env', 'KTO', '--connector', file];
const CONFIRM = 'Wykonać dokładnie ten plan?';

const start = async (): Promise<string> => {
  const url = await harness.newDatabase();
  await sql(url, SHOP);
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  return url;
};
const run = async (
  url: string,
  args: readonly string[],
  answers?: string[],
): Promise<{ code: number; out: string }> => {
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ...(answers
      ? {
          ask: (q: string) => {
            if (q.startsWith(CONFIRM)) out += CONFIRM;
            return Promise.resolve(
              /^Zapisać je\?|^Wykonać/.test(q) ? 'tak' : (answers.shift() ?? '1'),
            );
          },
        }
      : {}),
  };
  const code = await main([...BASE, ...args], io);
  expect(out).not.toMatch(/błąd bazy|\[DATABASE\]|Database error|Baza zgłosiła błąd/);
  return { code, out };
};
const words = (line: string | undefined): string[] =>
  (line ?? '').split(' ').map((x) => x.replace(/^"|"$/g, ''));
const placesOf = (args: readonly string[]): string[] =>
  args.filter((_, i) => args[i - 1] === '--place');
const rest = async (url: string): Promise<unknown> => ({
  orders: await sql(url, 'SELECT * FROM zamowienia ORDER BY id'),
  items: await sql(url, 'SELECT * FROM pozycje ORDER BY id'),
  complaints: await sql(url, 'SELECT * FROM reklamacje ORDER BY id'),
  others: await sql(url, 'SELECT * FROM klienci WHERE id <> 1 ORDER BY id'),
});

describe('the step a report advises for rows that stay', () => {
  it('"the same command with --mode anonymize" carries the answers of the dialog and clears her row', async () => {
    const url = await start();
    const dry = await run(url, [], [...ANSWERS]);
    expect(dry.code).toBe(4);
    const plan = words(/powtórz polecenie z: (.+)$/m.exec(dry.out)?.[1]);
    expect(placesOf(plan)).toEqual(['pozycje.zamowienie_id=hers']);
    // The steps of the report. A question of the dialog says it too, to a person who is asked again anyway.
    const advised = [
      ...dry.out.matchAll(
        /^Następny krok: .*to samo polecenie z (--mode anonymize(?: --place "[^"]+")*)/gm,
      ),
    ].map((m) => words(m[1]));
    expect(advised).toHaveLength(2);
    for (const args of advised) expect(placesOf(args)).toEqual(placesOf(plan));
    const before = await rest(url);

    const [args = []] = advised;
    const shown = await run(url, args);
    // 5 would mean that a question of the dialog is open again.
    expect(shown.code).toBe(4);
    const next = words(/powtórz polecenie z: (.+)$/m.exec(shown.out)?.[1]);
    expect(next).toContain('--plan');
    const done = await run(url, [...args, ...next]);
    expect(done.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await sql(url, 'SELECT email FROM klienci WHERE id = 1')).toEqual([{ email: null }]);
    expect(await rest(url)).toEqual(before);
  }, 240_000);

  it('after the run that deleted her row nothing is advised that needs it', async () => {
    const url = await start();
    const r = await run(url, ['--apply'], [...ANSWERS]);
    const [before, after] = r.out.split(CONFIRM);
    expect(after).toBeDefined();
    expect(before).toMatch(/przed wykonaniem planu \(to samo polecenie z --mode anonymize/);
    expect(after).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(await sql(url, 'SELECT id FROM klienci ORDER BY id')).toEqual([{ id: 2 }, { id: 3 }]);
    expect(after).toMatch(/Wpisu tej osoby już nie ma/);
    expect(after).not.toMatch(/--mode anonymize|--place/);
    expect(r.code).toBe(4);
  }, 240_000);
});
