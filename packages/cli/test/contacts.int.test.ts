/**
 * The whole way with the real command and a database: a contact of somebody else with her address stays,
 * after the folder of the case is gone, the database came back from a backup and the request is a new one.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  loadFixture,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  ALICE,
  FakeGetresponse,
  GR_HOST,
  GR_KEY,
  contact,
} from '../../connectors/test/polish-fakes.js';
import { main, type Io } from '../src/index.js';
import { RECORDS_FILENAME } from '../src/records-file.js';
import { needsPlan, planned } from './planned.js';

const server = setupServer();
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-contacts-'));
const yamlPath = join(dir, 'stonekeep.connector.yaml');
const list = join(dir, RECORDS_FILENAME);
let harness: PgHarness;
let url: string;
let gr: FakeGetresponse;

beforeAll(async () => {
  harness = await startHarness();
  server.listen({ onUnhandledRequest: 'error' });
  writeFileSync(
    yamlPath,
    readFileSync(CONNECTOR_YAML, 'utf8').replace(
      'datamap: stonekeep-datamap.json',
      `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
    ).concat(`
saas:
  - type: getresponse
    apiBase: ${GR_HOST}
    apiKey: env:GR_KEY
    campaignIds: [NEWS, PROMO]
    identity: { email: { column: email }, name: { column: full_name } }
`),
  );
});
afterAll(async () => {
  server.close();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
/** The backup of the day before: every person is there again. */
const restore = async (): Promise<void> => {
  url = await harness.newDatabase();
  await loadFixture(url);
};
beforeEach(async () => {
  await restore();
  rmSync(list, { force: true });
  gr = new FakeGetresponse();
  gr.contacts = [contact('cAlice'), contact('cHenry', ALICE, 'PROMO', 'Alice Liddell')];
  server.resetHandlers(...gr.handlers());
});

async function run(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  if (needsPlan(argv)) return run(await planned(argv, run));
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, GR_KEY, HERS: 'cAlice', NOT_HERS: 'cHenry' },
  };
  const code = await main([...argv, '--connector', yamlPath], io);
  return { code, stdout, stderr };
}
const DELETE = ['delete', '--subject', '1', '--apply'];
const ids = () => gr.contacts.map((c) => c.contactId);

it('the answer outlives the case and the database', async () => {
  mkdirSync(join(dir, 'sprawa'));
  const first = await run([
    ...[...DELETE, '-o', 'sprawa/raport.json'],
    ...['--saas-identity-env', 'getresponse.contactIds=HERS'],
  ]);
  expect([first.code, ids()]).toEqual([0, ['cHenry']]);
  expect(first.stderr).toContain(`Zatwierdź w repozytorium plik ${RECORDS_FILENAME}`);
  const kept = readFileSync(list, 'utf8');
  expect(kept).not.toMatch(/cHenry|cAlice|alice|liddell/i);

  rmSync(join(dir, 'sprawa'), { recursive: true });
  await restore();
  const again = await run(DELETE);
  expect([again.code, ids()]).toEqual([0, ['cHenry']]);
  expect(again.stdout).toContain('nie ruszono wpisów (1), o których wcześniej zdecydowano');
  expect(readFileSync(list, 'utf8')).toBe(kept);
});

it('a question that nobody answered is remembered too, and a look changes no file', async () => {
  const look = await run(['delete', '--subject', '1']);
  expect([look.code, existsSync(list)]).toEqual([0, false]);
  expect((await run(DELETE)).code).toBe(0); // both say the same as the shop: hers
  expect(ids()).toEqual([]);

  await restore();
  gr.contacts = [contact('cAlice'), contact('cHenry', ALICE, 'PROMO', 'Henry Liddell')];
  const asked = await run(DELETE);
  expect([asked.code, ids().length]).toEqual([5, 2]);
  expect(asked.stdout + asked.stderr).toContain('getresponse.notContactIds=');
  // Somebody tidies up at the service. What is left fits, and still nobody has said whose it was.
  gr.contacts = [contact('cAlice')];
  const left = await run(DELETE);
  expect([left.code, ids()]).toEqual([5, ['cAlice']]);
  const said = await run([...DELETE, '--saas-identity-env', 'getresponse.contactIds=HERS']);
  expect([said.code, ids()]).toEqual([0, []]);
});

it.each([
  ['the address as the name', ALICE],
  ['two people', 'Alice i Bob Liddell'],
])('one contact with her address and %s: the run asks, and the contact stays', async (_, name) => {
  gr.contacts = [contact('cOther', ALICE, 'NEWS', name)];
  const look = await run(['delete', '--subject', '1']);
  expect(look.stdout).toContain('nie wiadomo, czy kontakt z tym adresem należy do tej osoby');
  const real = await run(DELETE);
  expect([real.code, ids()]).toEqual([5, ['cOther']]);
});

it('a damaged list stops everything before it starts', async () => {
  writeFileSync(list, '{"version":1,"records":[{"answer":"other"}]}');
  const r = await run(['delete', '--subject', '1']);
  expect([r.code, r.stderr.includes('jest uszkodzony')]).toEqual([2, true]);
  expect(ids()).toHaveLength(2);
});

it('a config that knows only the address: the dry run proposes the two lines, with the reason', async () => {
  const before = readFileSync(yamlPath, 'utf8');
  try {
    const line = 'identity: { email: { column: email }, name: { column: full_name } }';
    expect(before).toContain(line);
    writeFileSync(yamlPath, before.replace(line, 'identity: { email: { column: email } }'));
    const look = await run(['delete', '--subject', '1']);
    expect(look.stdout).toContain(
      'w sekcji identity: name: { column: full_name }, phone: { column: phone }',
    );
    expect(look.stdout).toContain('Sam adres e-mail nie dowodzi, czyj to wpis');
    // and it is true: the real run asks
    expect((await run(DELETE)).code).toBe(5);
    expect(ids()).toHaveLength(2);
  } finally {
    writeFileSync(yamlPath, before);
  }
  expect((await run(['delete', '--subject', '1'])).stdout).not.toContain('w sekcji identity');
});
