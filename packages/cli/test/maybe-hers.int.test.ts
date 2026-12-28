/**
 * A phone in her address book may be the phone of a friend. The places where it stands are named, no answer
 * deletes them, and the way on is said in one line: look, correct by hand, confirm with a role and a day.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-maybe-'));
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
  rmSync(join(dir, 'decyzje.yaml'), { force: true });
  config();
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
     INSERT INTO klienci VALUES (1, 'ola@sklep.test', '600100200'), (2, 'jan@sklep.test', '600300400');
     CREATE TABLE ksiazka (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), telefon text);
     INSERT INTO ksiazka VALUES (1, 1, '700800900');
     CREATE TABLE sms (id int PRIMARY KEY, numer_do text);
     INSERT INTO sms VALUES (1, '700800900'), (2, '700 800 900'), (3, '600300400');`,
  );
});
const config = (more = ''): void =>
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
  );
async function run(...argv: string[]) {
  let out = '';
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  return { code, out: out.replace(/\s+/g, ' ') };
}
const DELETE = ['delete', '--subject', '1'];

it('one line for the place, one for the way on, and the confirmation closes the request', async () => {
  const plan = await run(...DELETE);
  expect(plan.out.match(/bez zmian sms/g)).toHaveLength(1);
  expect(plan.out).toContain('sms (numer_do): może cudze: 2 wiersze, w nich adres albo telefon');
  expect(plan.out.match(/Co zrobić z miejscami „może cudze”/g)).toHaveLength(1);
  expect(plan.out).toContain('personContact');
  // no question, so no answer can take these rows
  expect(plan.code).toBe(0);

  const [code = ''] = /plan1-[\w-]+/.exec(plan.out) ?? [];
  const args = ['--apply', '--plan', code, '--require-closable', '-o', join(dir, 'raport.json')];
  const done = await run(...DELETE, ...args);
  expect(done.code).toBe(4);
  expect(await sql(url, 'SELECT id FROM sms ORDER BY id')).toEqual([
    { id: 1 },
    { id: 2 },
    { id: 3 },
  ]);

  const status = ['request-status', 'raport.json', '--decisions', 'decyzje.yaml'];
  expect((await run('request-status', 'raport.json')).code).toBe(4);
  const said = await run(
    ...status,
    ...['--confirm', 'postgres:sms', '--role', 'administrator', '--evidence', 'sprawa DSR-7'],
  );
  expect(said.out).not.toMatch(/błąd/i);
  expect((await run(...status)).code).toBe(0);
  const kept = readFileSync(join(dir, 'decyzje.yaml'), 'utf8');
  expect(kept).toMatch(/confirmedBy: "?administrator/);
  expect(kept).toMatch(/confirmedOn: "?\d{4}-\d{2}-\d{2}/);
});

it('with the line in the config it is her own phone, and there is a question', async () => {
  config('tables: { ksiazka: { personContact: [telefon] } }\n');
  const plan = await run(...DELETE);
  expect(plan.out).not.toContain('może cudze');
  expect(plan.out).toContain('--place "sms.numer_do=hers"');
});

it('a copy leaves them out and says so', async () => {
  const copy = await run('export', '--subject', '1', '-o', 'kopia.zip');
  expect(copy.out).toContain('może cudze: 2 wiersze');
  expect(copy.out).toContain('dołącz dane tej osoby do kopii ręcznie');
  expect(copy.code).toBe(4);
});
