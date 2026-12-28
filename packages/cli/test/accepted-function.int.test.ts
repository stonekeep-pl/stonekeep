/**
 * The line of a refusal has to work as it is printed: pasted into the config, the run goes through. After a
 * change of the function the refusal says so by name and prints the new line.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { EXIT_STOPPED } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-accepted-'));
const file = join(dir, 'stonekeep.connector.yaml');
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function run(approvals = ''): Promise<{ code: number; out: string }> {
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${approvals}\n`,
  );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : ''),
  };
  const code = await main(['delete', '--apply', '--subject-env', 'KTO', '--connector', file], io);
  return { code, out };
}
const pasted = (out: string): string =>
  (/retentionApprovals: \[.*?\](?=\.)/s.exec(out)?.[0] ?? '').replaceAll(
    'RRRR-MM-DD',
    '2026-01-01',
  );
const body = (text: string): string =>
  `CREATE OR REPLACE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${text}; RETURN OLD; END$$;`;

it('the printed line is the whole answer, until the function is another one', async () => {
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
     CREATE TABLE dziennik (n int); CREATE FOREIGN DATA WRAPPER zdalny;
     ${body("EXECUTE 'SELECT ' || 1")} CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION w();`,
  );
  const first = await run();
  expect(first.code).toBe(EXIT_STOPPED);
  expect(first.out).not.toContain('od akceptacji');
  // Each way out is said in words, not only by its technical name.
  expect(first.out).toContain('uruchamia program na serwerze bazy');
  expect(first.out).toContain('zdalny (rozszerzenie, język albo sterownik innego serwera)');
  // What nobody can follow is said, with what helps: the date of the next look.
  expect(first.out).toContain('reviewBy');
  const line = pasted(first.out);
  expect(line).toMatch(/trigger-function:w#[0-9a-f]{16}/);

  await sql(url, body("EXECUTE 'SELECT ' || 2"));
  const changed = await run(line);
  expect(changed.code).toBe(EXIT_STOPPED);
  expect(changed.out).toContain('Zmieniona od akceptacji: w.');
  const next = pasted(changed.out);
  expect(next).not.toBe(line);

  const unmarked = await run(line.replace(/#[0-9a-f]{16}/, ''));
  expect(unmarked.code).toBe(EXIT_STOPPED);
  expect(unmarked.out).toContain('Bez znacznika treści w konfiguracji: w.');
  expect(pasted(unmarked.out)).toBe(next);
  expect(await sql(url, 'SELECT id FROM klienci ORDER BY id')).toHaveLength(2);

  expect((await run(next)).code).toBe(0);
  expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
});

it('what is only named in advance is printed as a possibility, not as something that happened', async () => {
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
     CREATE TYPE stan AS ENUM ('a'); CREATE FUNCTION na_tekst(s stan) RETURNS text LANGUAGE sql AS $$SELECT 'a'$$; CREATE CAST (stan AS text) WITH FUNCTION na_tekst(stan);`,
  );
  const { out } = await run();
  expect(out).toMatch(/uwaga: samo czytanie tabel może uruchomić funkcje tej bazy: [^.]*na_tekst/);
  expect(out).not.toMatch(/uruchomiono|uruchomiły się|uruchomiło/i);
  expect(out).not.toContain('niczego nie zmieniono');
});
