/**
 * A table that was left out for lack of time was not looked at. The plan names it with what to do, and
 * neither the copy nor the deletion may be called complete, also when nothing else is open.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main, type Io } from '../src/index.js';

let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-time-'));
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function run(args: string[], limit: number): Promise<{ code: number; out: string }> {
  // Her address is nowhere else, so without the limit the request can be closed.
  await sql(
    url,
    `DROP TABLE IF EXISTS klienci, dziennik; CREATE TABLE klienci (id int PRIMARY KEY, email text);
     INSERT INTO klienci VALUES (1, 'ola@sklep.pl'), (2, 'jan@sklep.pl');
     CREATE TABLE dziennik (id int PRIMARY KEY, linia text); INSERT INTO dziennik SELECT g, repeat('wpis ', 400) || g FROM generate_series(1, 4000) g;`,
  );
  const file = join(dir, 'stonekeep.connector.yaml');
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\nconnection: { searchTimeoutMs: ${limit} }\n`,
  );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => Promise.resolve(q.includes('Wykona') ? 'tak' : ''),
  };
  const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
  return { code, out };
}
const COPY = ['export', '-o', join(dir, 'kopia.zip')];
const DELETE = ['delete', '--apply', '--require-closable'];
const complete = (): unknown =>
  (
    JSON.parse(
      strFromU8(
        unzipSync(readFileSync(join(dir, 'kopia.zip')))['manifest.json'] ?? new Uint8Array(),
      ),
    ) as { complete?: boolean }
  ).complete;

it('with enough time both are complete', async () => {
  expect((await run(COPY, 60_000)).code).toBe(0);
  expect(complete()).toBe(true);
  expect((await run(DELETE, 60_000)).code).toBe(0);
});

it('a table out of time: the copy is not complete, the request stays open, and the option is named', async () => {
  const copy = await run(COPY, 1);
  expect(copy.code).toBe(4);
  expect(complete()).toBe(false);
  const dry = await run(['delete'], 1);
  // A dry run closes nothing: it ends with 0 and says so.
  expect(dry.code).toBe(0);
  expect(dry.out).toContain('wniosku nie można zamknąć');
  const done = await run(DELETE, 1);
  expect(done.code).toBe(4);
  for (const { out } of [copy, dry, done]) {
    expect(out).toMatch(/dziennik.*zabrakło czasu/);
    expect(out).toContain('searchTimeoutMs');
  }
});
