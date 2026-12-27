/**
 * The whole way with the real command and a database: a contact of somebody else with her address stays,
 * after the folder of the case is gone, the database came back from a backup and the request is a new one.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  loadFixture,
  sql,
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
import { identityHint } from '../src/identity-hint.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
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
    env: {
      ...{ STONEKEEP_DATABASE_URL: url, GR_KEY },
      ...{ HERS: 'cAlice', NOT_HERS: 'cHenry', ALL: 'wszystkie', NO_NAME: 'cNoName' },
    },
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

const PICK_ALL = ['--saas-identity-env', 'getresponse.contactIds=ALL'];
/** What a person looks at, and the code of that plan. */
const plan = async (...more: string[]): Promise<{ text: string; code: string }> => {
  const { stdout } = await run(['delete', '--subject', '1', ...more]);
  return { text: stdout, code: /--plan (plan1-\S+)/.exec(stdout)?.[1] ?? 'none' };
};

it('two records with her full name: one question, and one word answers it', async () => {
  const asked = await run(DELETE);
  expect([asked.code, ids().length]).toEqual([5, 2]);
  expect(asked.stdout).toContain('zamiast numerów słowo wszystkie');
  const { text, code } = await plan(...PICK_ALL);
  expect(text).toContain('dlaczego   2 wpisy do usunięcia: wskazany w tej sprawie');
  // a third one with her name comes after the plan
  gr.contacts.push(contact('cThird', ALICE, 'NEWS', 'Alice Liddell'));
  // The code says which part changed with 12 bits for each, and the marks of her records are keyed anew
  // in every database. Once in 4096 runs the two marks agree in those bits, and then the code cannot say
  // what changed. Which of the two it is, the plan of this moment tells.
  const now = await plan(...PICK_ALL);
  expect(now.code).not.toBe(code);
  const hints = (c: string): string[] => c.slice(c.lastIndexOf('-') + 1).match(/.{3}/g) ?? [];
  const differs = hints(code).map((h, i) => h !== hints(now.code)[i]);
  // database, schema, config, rules, rows, accounts, person, mode: nothing but her records may differ.
  expect(differs.filter((_, i) => i !== 5)).toEqual(Array(7).fill(false));
  const changed = await run([...DELETE, ...PICK_ALL, '--plan', code]);
  expect([changed.code, ids().length]).toEqual([5, 3]);
  expect(changed.stdout).toContain('To nie jest już plan, który był pokazany');
  expect(changed.stdout).toContain(
    differs[5]
      ? 'Różni się: wpisy tej osoby u dostawcy'
      : 'coś innego niż w planie, kod nie mówi co',
  );
  gr.contacts.pop();
  expect((await run([...DELETE, ...PICK_ALL, '--plan', code])).code).toBe(0);
  expect(ids()).toEqual([]);
});

it('a namesake in the place of the record that was shown is not deleted with the old plan', async () => {
  gr.contacts = [contact('cAlice')];
  const { text, code } = await plan();
  expect(text).toContain(
    'dlaczego   1 wpis do usunięcia: wpis z tym adresem, to samo imię i nazwisko',
  );
  expect(text).toContain('może to być ktoś o tym samym imieniu i nazwisku');
  expect(text).toMatch(/contact +1 wpis\n/);
  gr.contacts = [contact('cNamesake')];
  const r = await run([...DELETE, '--plan', code]);
  expect([r.code, ids()]).toEqual([5, ['cNamesake']]);
  expect(r.stdout).toContain('wpisy tej osoby u dostawcy');
});

it('the word covers her full name only: a record without a name stays, and so does the question', async () => {
  gr.contacts = [
    ...[contact('cAlice'), contact('cMum', ALICE, 'PROMO', 'Alice Liddell')],
    contact('cNoName', ALICE, 'NEWS', null),
  ];
  const r = await run([...DELETE, ...PICK_ALL]);
  expect([r.code, ids().length]).toEqual([5, 3]);
  expect(r.stdout).toContain(
    '2 wpisy z jej imieniem i nazwiskiem (odpowiedz: wszystkie), 1 wpis bez nazwiska (wskaż go numerem',
  );
  const rest = ['--saas-identity-env', 'getresponse.notContactIds=NO_NAME'];
  const done = await run([...DELETE, ...PICK_ALL, ...rest]);
  expect([done.code, ids()]).toEqual([0, ['cNoName']]);
  // the word is an answer and no number to compare
  expect(done.stdout).not.toContain('nie dało się porównać z bazą');
});

it('a record named by its number although it has another name: the plan says so', async () => {
  gr.contacts = [contact('cAlice', ALICE, 'NEWS', 'Jan Kowalski')];
  const { text } = await plan('--saas-identity-env', 'getresponse.contactIds=HERS');
  expect(text).toContain('wskazany w tej sprawie numerem, choć nazywa się inaczej');
  expect(text).not.toContain('Kowalski');
});

it('a wrong "not hers" is taken back with the number of the record', async () => {
  gr.contacts = [contact('cAlice')];
  const wrong = await run([...DELETE, '--saas-identity-env', 'getresponse.notContactIds=HERS']);
  expect([wrong.code, ids()]).toEqual([0, ['cAlice']]);
  expect(wrong.stdout).toContain('pomyłkę cofa podanie numeru wpisu');
  await restore();
  const right = await run([...DELETE, '--saas-identity-env', 'getresponse.contactIds=HERS']);
  expect([right.code, ids()]).toEqual([0, []]);
  expect(JSON.parse(readFileSync(list, 'utf8'))).toMatchObject({ records: [] });
});

it('another account at the service: the earlier answers do not count, and that is said', async () => {
  await run([...DELETE, '--saas-identity-env', 'getresponse.contactIds=HERS']);
  await restore();
  server.use(http.get(`${GR_HOST}/v3/accounts`, () => HttpResponse.json({ accountId: 'Other' })));
  const r = await run(DELETE);
  expect([r.code, ids()]).toEqual([5, ['cHenry']]);
  expect(r.stdout).toContain('zapisano dla innego konta tej usługi');
});

it('the committed list is slow to guess a password against, and nobody makes it cheaper', async () => {
  await run([...DELETE, '--saas-identity-env', 'getresponse.contactIds=HERS']);
  const text = readFileSync(list, 'utf8');
  const file = JSON.parse(text) as { kdf: { N: number; salt: string }; records: unknown[] };
  expect(file.kdf).toMatchObject({ name: 'scrypt', N: 131_072, r: 8, p: 1 });
  expect(file.kdf.salt).toMatch(/^[0-9a-f]{32}$/);
  // another shop with the same password has another salt, so nothing is guessed for two at once
  rmSync(list);
  gr.contacts = [contact('cAlice'), contact('cHenry', ALICE, 'PROMO', 'Alice Liddell')];
  await restore();
  await run([...DELETE, '--saas-identity-env', 'getresponse.contactIds=HERS']);
  expect((JSON.parse(readFileSync(list, 'utf8')) as typeof file).kdf.salt).not.toBe(file.kdf.salt);
  writeFileSync(list, text.replace('131072', '1024'));
  const look = async (): Promise<string> => (await run(['delete', '--subject', '1'])).stderr;
  expect(await look()).toContain('zapisała inna wersja Stonekeep');
  // a newer format is not a damage: Git would bring back the same file
  const newer = text.replace('"version": 2', '"version": 3');
  writeFileSync(list, newer.replace(/"madeBy": "[^"]+"/, '"madeBy": "0.12.1"'));
  expect(await look()).toContain('Użyj wersji 0.12.1 albo nowszej');
  expect(await look()).not.toContain('uszkodzony');
});

it('a deletion that ends early names the service that nobody asked', async () => {
  await sql(
    url,
    `CREATE TABLE zlecenia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), obsluguje_id int REFERENCES users (id));
     INSERT INTO zlecenia VALUES (1, 1, NULL), (2, 2, 1);`,
  );
  const r = await run(['delete', '--subject', '1']);
  expect([r.code, ids().length]).toEqual([5, 2]);
  expect(r.stdout).toMatch(/\[getresponse\][^\n]*\n\s+informacja: nie rozpoczęto/);
});

it('a damaged list stops everything before it starts', async () => {
  writeFileSync(list, '{"version":2,"records":[{"answer":"other"}]}');
  const r = await run(['delete', '--subject', '1']);
  expect([r.code, r.stderr.includes('jest uszkodzony')]).toEqual([2, true]);
  expect(ids()).toHaveLength(2);
});

it('a name that stands twice and differs: the one column counts, and the plan says so', async () => {
  const before = readFileSync(yamlPath, 'utf8');
  gr.contacts = [contact('cAlice')];
  try {
    const one = 'name: { column: full_name }';
    const two = 'firstName: { column: email }, lastName: { column: phone }';
    writeFileSync(yamlPath, before.replace(one, `${one}, ${two}`));
    const look = await run(['delete', '--subject', '1']);
    expect(look.stdout).toContain('Liczy się tylko identity.name');
  } finally {
    writeFileSync(yamlPath, before);
  }
  expect((await run(['delete', '--subject', '1'])).stdout).not.toContain('Liczy się tylko');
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

it('a name in two columns: both lines are proposed, and one part alone is not', () => {
  const hint = (...fields: string[]): string | undefined =>
    identityHint({
      connector: {
        config: {
          subject: { table: 'customers' },
          saas: [{ type: 'stripe', identity: { email: { column: 'email' } } }],
        },
      },
      pii: {
        datamap: {
          fields: fields.map((field) => ({ field, entity: 'customers', rule: 'person-name' })),
        },
      },
    } as unknown as Parameters<typeof identityHint>[0]);
  expect(hint('first_name', 'last_name')).toContain(
    'firstName: { column: first_name }, lastName: { column: last_name }',
  );
  expect(hint('imie')).toContain('albo dwie kolumny (firstName i lastName)');
  expect(hint('imie')).not.toContain('{ column: imie }');
});
