/**
 * `export --with-providers`: one service that was not read in full makes the whole copy incomplete, like
 * one table. The service is a stand-in on this computer.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-export-providers-'));
const zip = join(dir, 'kopia.zip');
const file = join(dir, 'kopia-uslugi.json');
let harness: PgHarness;
let url: string;
let status = 200;
let contacts: unknown[] = [];
const server = createServer((req, res) => {
  const one = /^\/v3\/contacts\/\w+$/.test(req.url ?? '');
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(one ? contacts[0] : contacts));
});
beforeAll(async () => {
  harness = await startHarness();
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, 60_000);
afterAll(async () => {
  server.close();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const f of [zip, file]) rmSync(f, { force: true });
  status = 200;
  contacts = [];
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE users (id int PRIMARY KEY, email text, full_name text);
     INSERT INTO users VALUES (1, 'anna@example.test', 'Anna Testowa'), (2, 'bartek@example.test', 'Bartek Testowy');`,
  );
  const { port } = server.address() as AddressInfo;
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1
connector: postgres
subject: { table: users, key: id }
saas:
  - { type: getresponse, apiBase: 'http://127.0.0.1:${port}', apiKey: env:KEY, campaignIds: [A], identity: { email: { column: email }, name: { column: full_name } } }
`,
  );
});

async function run(...args: string[]) {
  const io = { stdout: '', stderr: '' };
  const code = await main(['export', '--subject-env', 'KTO', ...args], {
    stdout: (t) => (io.stdout += t),
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1', KEY: 'demo-key-not-real' },
  });
  return { code, ...io };
}
const ALL = ['--with-providers', '-o', 'kopia.zip'];
const saved = () =>
  JSON.parse(readFileSync(file, 'utf8')) as { complete: boolean; providers: { state: string }[] };

it('database and service read in full: a whole copy, exit 0', async () => {
  const r = await run(...ALL);
  expect(r.code).toBe(0);
  expect(saved()).toMatchObject({ complete: true, providers: [{ state: 'nothing_found' }] });
});

it.each([
  ['refused', 401, [], 'failed'],
  ['not clear whose', 200, ['Anna', 'Jan'], 'several_records'],
  ['read, but the connector cannot give everything', 200, ['Anna'], 'copied'],
])('one service %s: the whole copy is incomplete, exit 4', async (_n, answer, names, state) => {
  status = answer;
  contacts = names.map((name, i) => ({
    contactId: `k${i}`,
    email: 'anna@example.test',
    name: `${name} Testowa`,
    campaign: { campaignId: i === 0 ? 'A' : 'B' },
  }));
  const dry = await run('--with-providers', '--dry-run', '--json');
  expect(dry.code).toBe(4);
  expect(JSON.parse(dry.stdout)).toMatchObject({ complete: false, providers: [{ state }] });
  // Counts go to the screen, the data only into the file.
  expect(dry.stdout).not.toContain('Anna');
  expect(existsSync(file)).toBe(false);

  const r = await run(...ALL);
  expect(r.code).toBe(4);
  expect(r.stdout).toContain('Kopia danych z usług nie jest pełna');
  expect(existsSync(zip)).toBe(true);
  expect(saved()).toMatchObject({ complete: false, providers: [{ state }] });
});

it('without the option the services are named and not asked', async () => {
  status = 500;
  const r = await run('-o', 'kopia.zip');
  expect(r.code).toBe(0);
  expect(r.stdout).toContain('Kopia obejmuje tylko bazę');
  expect(existsSync(file)).toBe(false);
});

it('an existing file of the services is not overwritten, and no ZIP is made', async () => {
  writeFileSync(file, 'stara');
  const r = await run(...ALL);
  expect(r.code).toBe(2);
  expect(readFileSync(file, 'utf8')).toBe('stara');
  expect(existsSync(zip)).toBe(false);
});
