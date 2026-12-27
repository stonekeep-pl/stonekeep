/**
 * A standing approval says something about a table. That a run had no time, no right to read, or failed is a
 * fact of that run, so no approval settles it. A person may say for one case that she looked herself.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-approved-'));
const HER = 'ola@sklep.pl';
/** The day of the run as the program counts it. */
const TODAY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const approve = (...tables: string[]): string =>
  `retentionApprovals:\n${tables.map((t) => `  - { connector: postgres, resource: ${t}, reference: x, approvedBy: właściciel sklepu, approvedOn: '2026-01-01' }\n`).join('')}`;

async function run(args: string[], yaml = ''): Promise<{ code: number; out: string }> {
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
  );
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : ''),
  };
  return { code: await main(args, io), out };
}
const DELETE = ['delete', '--subject-env', 'KTO', '--apply', '--require-closable', '-o'];
const LATE = 'connection: { searchTimeoutMs: 1 }\n';
const shop = (): Promise<unknown> =>
  sql(
    url,
    `DROP TABLE IF EXISTS klienci, dziennik; CREATE TABLE klienci (id int PRIMARY KEY, email text);
     INSERT INTO klienci VALUES (1, '${HER}'), (2, 'jan@sklep.pl');
     CREATE TABLE dziennik (id int PRIMARY KEY, linia text); INSERT INTO dziennik SELECT g, repeat('wpis ', 400) || g FROM generate_series(1, 4000) g;
     UPDATE dziennik SET linia = 'mail do ${HER}' WHERE id = 3999;`,
  );
const decisions = (name: string, report: string, ...tables: string[]): string => {
  writeFileSync(
    join(dir, name),
    `version: 1\nconfirmations:\n${tables.map((t) => `  - { report: '${report}', connector: postgres, resource: ${t}, confirmedBy: właściciel sklepu, confirmedOn: '${TODAY}', evidence: 'szukano w kopii tabeli, sprawa RODO-2026-014' }\n`).join('')}`,
  );
  return name;
};

it('approvals of the tables do not close a case that the search did not get to', async () => {
  await shop();
  const r = await run([...DELETE, 'a.json'], LATE + approve('klienci', 'dziennik'));
  expect(r.code).toBe(4);
  expect(r.out).toContain('Wniosku nie można jeszcze zamknąć');
  // Its own step, with more time first, and what is left once her address is gone.
  const step = r.out
    .split('\n')
    .filter((l) => l.startsWith('Następny krok') && l.includes('dziennik'));
  // Once with the plan and once with the result.
  expect(new Set(step).size).toBe(1);
  expect(step[0]).toContain('searchTimeoutMs');
  expect(step[0]).toMatch(/sprawdź .*ręcznie/i);
  expect(step[0]).not.toContain('zatwierdź, dlaczego');
  expect((await sql(url, `SELECT id FROM dziennik WHERE linia LIKE '%${HER}%'`)).length).toBe(1);
});

it('a person may say for this one case that she looked herself, and the report says it was not the program', async () => {
  await shop();
  expect((await run([...DELETE, 'b.json'], LATE)).code).toBe(4);
  const saved = JSON.parse(readFileSync(join(dir, 'b.json'), 'utf8')) as {
    id: string;
    request: { nextActions: { code: string; resource?: string; cause?: string }[] };
  };
  const late = saved.request.nextActions;
  expect(late.map((a) => a.code)).toEqual(late.map(() => 'check_unsearched'));
  const tables = late.map((a) => a.resource ?? '');
  expect(tables).toContain('dziennik');

  const status = (file: string) => run(['request-status', 'b.json', '--decisions', file]);
  // One of them is not all of them, and a word about another case says nothing about this one.
  if (tables.length > 1)
    expect((await status(decisions('one.yaml', saved.id, tables[0] ?? ''))).code).toBe(4);
  const other = '00000000-0000-4000-8000-000000000000';
  expect((await status(decisions('other.yaml', other, ...tables))).code).toBe(4);
  const done = await status(decisions('all.yaml', saved.id, ...tables));
  expect(done.out).toContain('sprawdzone ręcznie, nie przez program');
  expect(done.out).toContain('właściciel sklepu');
  expect(done.code).toBe(0);
});

it('with enough time the search finds her line itself', async () => {
  await shop();
  const r = await run([...DELETE, 'c.json'], approve('klienci', 'dziennik'));
  expect(r.code).toBe(4);
  expect(r.out).toContain('W tej tabeli jest adres, telefon albo numer tej osoby');
  expect(readdirSync(dir)).toContain('c.json');
});
