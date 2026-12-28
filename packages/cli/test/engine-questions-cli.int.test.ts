/** What a person reads before and after a run about columns nobody is sure of. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeletionReport } from '@stonekeep/connectors';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { needsPlan, planned } from './planned.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-questions-'));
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
    `CREATE TABLE users (id int PRIMARY KEY, email text);
     CREATE TABLE companies (id int PRIMARY KEY, user_id int REFERENCES users (id), name text, nip text, email text);
     INSERT INTO users VALUES (1, 'a@example.test');
     INSERT INTO companies VALUES (1, 1, 'Jan Testowy Handel', '1234563218', 'f@example.test');`,
  );
});

async function run(
  argv: string[],
  tables = '',
): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(await planned(argv, (a) => run(a, tables)), tables);
  const file = join(dir, 'stonekeep.connector.yaml');
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n${tables}`,
  );
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
  };
  return { code: await main([...argv, '--connector', file], io), stdout, stderr };
}
const ANONYMIZE = ['delete', '--subject-env', 'KTO', '--mode', 'anonymize'];
const KEEP = `tables: { companies: { keep: [{ column: nip, reason: 'NIP spółki' }] } }\n`;

it('the dry run lists the questions, what stays and how to keep a column', async () => {
  const { stdout } = await run(ANONYMIZE);
  expect(stdout).toContain('Nie mamy pewności, zostaną wyczyszczone:\n  companies.nip: ');
  expect(stdout).toContain(
    "tables: { companies: { keep: [{ column: nip, reason: 'dlaczego' }] } }",
  );
  expect(stdout).toMatch(/Co zostaje w bazie w tabelach tej osoby.*:\n {2}companies\.name: /);
  expect(stdout).not.toMatch(/Testowy|1234563218/);
});

it('the hint of the dry run is a valid config, and the real run names the kept column', async () => {
  const hint = /tables: \{.*\}/.exec((await run(ANONYMIZE)).stdout)?.[0] ?? '';
  expect((await run(ANONYMIZE, `${hint}\n`)).stdout).not.toContain('Nie mamy pewności');

  const r = await run([...ANONYMIZE, '--apply', '--json'], KEEP);
  const report = JSON.parse(r.stdout) as DeletionReport;
  expect(report.request.decision).toBe('closable');
  expect(report.connectors[0]?.database?.staying).toEqual([
    { table: 'companies', column: 'name', cause: 'not_recognised' },
    { table: 'companies', column: 'nip', cause: 'kept', reason: 'NIP spółki' },
  ]);
  expect(await sql(url, 'SELECT nip, email FROM companies')).toEqual([
    { nip: '1234563218', email: null },
  ]);
});

it('a plan made before the decision does not run after it', async () => {
  const dry = JSON.parse((await run([...ANONYMIZE, '--json'])).stdout) as DeletionReport;
  const code = dry.plan?.code ?? '';
  expect(code).toMatch(/^plan1-/);
  const r = await run([...ANONYMIZE, '--apply', '--plan', code], KEEP);
  expect(r.code).toBe(5);
  expect((await sql(url, 'SELECT email FROM companies'))[0]?.email).toBe('f@example.test');
});

it('a column that cannot be cleared keeps the request open and is named', async () => {
  await sql(
    url,
    `ALTER TABLE companies ADD CONSTRAINT dlugosc CHECK (nip ~ '^[0-9]{10}$' AND nip IS NOT NULL)`,
  );
  const r = await run([...ANONYMIZE, '--apply', '--json']);
  const report = JSON.parse(r.stdout) as DeletionReport;
  expect(report.status).toBe('completed');
  expect(report.request.decision).toBe('open');
  expect(report.request.resources).toContainEqual(
    expect.objectContaining({ resource: 'companies.nip', reason: 'column_not_changeable' }),
  );
  expect((await sql(url, 'SELECT email FROM companies'))[0]?.email).toBeNull();
});
