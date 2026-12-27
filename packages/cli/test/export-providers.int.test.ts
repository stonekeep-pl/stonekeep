/**
 * `export --with-providers`: one service that was not read in full makes the whole copy incomplete, like
 * one table. The service is a stand-in on this computer.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { begins, watching } from '../../core/test/integration/statements.js';
import { main } from '../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-export-providers-'));
const zip = join(dir, 'kopia.zip');
const file = join(dir, 'kopia-uslugi.json');
let harness: PgHarness;
let url: string;
let status = 200;
let contacts: unknown[] = [];
type Contact = { contactId: string; email?: string; campaign: { campaignId: string } };
// Answers in the documented form: a list is an object, and contacts are asked for list by list.
const server = createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0] ?? '';
  const list = /^\/v3\/campaigns\/(\w+)(\/contacts)?$/.exec(path);
  // By its id, and for the described service at the end of this file also by the address.
  const one = /^\/v3\/contacts\/([^/]+)$/.exec(path);
  const asked = one ? decodeURIComponent(one[1] ?? '') : '';
  const all = contacts as Contact[];
  const body =
    status !== 200
      ? { httpStatus: status, code: 1014, message: 'stand-in refusal' }
      : one
        ? all.find((c) => c.contactId === asked || c.email === asked)
        : list?.[2] !== undefined
          ? all.filter((c) => c.campaign.campaignId === list[1])
          : list
            ? { campaignId: list[1], name: `lista ${list[1]}` }
            : undefined;
  res.writeHead(body === undefined ? 404 : status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body ?? { httpStatus: 404, code: 1013, message: 'not found' }));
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
  - { type: getresponse, apiBase: 'http://127.0.0.1:${port}', apiKey: env:KEY, campaignIds: [A, B], identity: { email: { column: email }, name: { column: full_name } } }
`,
  );
});

/** The settings of the user of this computer: outside the project, as an approval has to be. */
const home = mkdtempSync(join(tmpdir(), 'stonekeep-export-home-'));
const ENV = (): Record<string, string> => ({
  STONEKEEP_DATABASE_URL: url,
  KTO: '1',
  KEY: 'demo-key-not-real',
  USLUGA_MOJ_CRM_KEY: 'demo-key-not-real',
  STONEKEEP_CONFIG_DIR: home,
});
/** `answers`: what a person types at the terminal; without it nobody can be asked. */
async function runWith(answers: string[] | undefined, ...args: string[]) {
  const io = { stdout: '', stderr: '', asked: [] as string[] };
  const code = await main(['export', '--subject-env', 'KTO', ...args], {
    stdout: (t) => (io.stdout += t),
    stderr: (t) => (io.stderr += t),
    cwd: dir,
    env: ENV(),
    ...(answers && {
      ask: (q: string) => {
        io.asked.push(q);
        return Promise.resolve(answers.shift() ?? '');
      },
    }),
  });
  return { code, ...io };
}
const run = (...args: string[]) => runWith(undefined, ...args);
const ALL = ['--with-providers', '-o', 'kopia.zip'];
const saved = () =>
  JSON.parse(readFileSync(file, 'utf8')) as { complete: boolean; providers: { state: string }[] };

// GetResponse lets nobody search a whole account for an address, only list by list. So a copy with
// this service is never whole: the lists outside the configuration are named as not looked at.
it('configured lists read and nothing found: the lists outside the configuration keep the copy open, exit 4', async () => {
  const r = await run(...ALL);
  expect(r.code).toBe(4);
  // Was 'nie ma danych tej osoby': a search by one address cannot say that.
  expect(r.stdout).toContain(
    'getresponse: nie znaleziono wpisu tej osoby po podanym identyfikatorze',
  );
  expect(r.stdout).not.toContain('nie ma danych tej osoby');
  expect(r.stdout).toContain('na listach, których nie ma w konfiguracji (campaignIds)');
  expect(r.stdout).toContain('Kopia danych z usług nie jest pełna');
  expect(saved()).toMatchObject({ complete: false, providers: [{ state: 'nothing_found' }] });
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

/** Two people in one order: whose it is, only a person can say. */
const OPEN_QUESTION = `CREATE TABLE zamowienia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), obsluguje_id int REFERENCES users (id));
  INSERT INTO zamowienia VALUES (10, 1, NULL), (20, 2, 1);`;

it('an early end names the services that nobody asked, on the screen and in JSON', async () => {
  await sql(url, OPEN_QUESTION);
  const r = await run(...ALL);
  expect([r.code, existsSync(zip), existsSync(file)]).toEqual([5, false, false]);
  expect(r.stdout + r.stderr).toContain('Nie zapytano usług: getresponse');
  const json = await run(...ALL, '--json');
  expect(json.code).toBe(5);
  expect(JSON.parse(json.stdout)).toMatchObject({ providersNotAsked: ['getresponse'] });
  // without the option nobody expects them
  expect((await run('-o', 'kopia.zip')).stdout).not.toContain('Nie zapytano usług');
});

it('the base changes after the services were read: nobody says that they were not asked', async () => {
  await sql(
    url,
    "CREATE TABLE uwagi (id int PRIMARY KEY, user_id int REFERENCES users (id), tresc text); INSERT INTO uwagi VALUES (1, 1, 'x');",
  );
  let begun = 0;
  // The plan is rehearsed and made (1, 2), then the same for the file (3, 4). The row is written just before
  // the third begins. MySQL and MariaDB: by another connection, because the login of the engine may not write
  // there. PGlite serves one connection at a time, so there the engine's own one writes it, as owner.
  const row = "INSERT INTO uwagi VALUES (2, 1, 'nowa')";
  const r = await watching(
    async (text, send) => {
      if (begins(text) && ++begun === 3)
        await (process.env.STONEKEEP_TEST_ENGINE === undefined ? send(row) : sql(url, row));
    },
    () => run(...ALL),
  );
  expect(begun).toBeGreaterThanOrEqual(3);
  expect([r.code, existsSync(zip), existsSync(file)], r.stderr).toEqual([5, false, false]);
  expect(r.stderr).toContain('Usługi odczytano (getresponse), ale ich danych też nie zapisano');
  expect(r.stdout + r.stderr).not.toContain('Nie zapytano usług');
});

// A service that the project describes itself (stonekeep.uslugi/<id>.json), here in the form of Brevo.
describe('a service described by the project', () => {
  const own = {
    version: 1,
    id: 'moj-crm',
    labelPl: 'Mój CRM',
    descriptionEn: 'The CRM of the agency: the contact with this address',
    host: 'crm.example',
    auth: { kind: 'header', header: 'x-key', format: '{secret}' },
    check: { path: '/v3/account' },
    record: {
      resource: 'contact',
      labelPl: 'Kontakt w CRM',
      recordPl: 'kontakt',
      lookPl: 'Kontakty, Szukaj',
      find: {
        by: 'email',
        path: '/v3/contacts/{value}',
        result: 'one',
        notFound: { status: 404 },
        fields: { id: 'contactId', value: ['email'], name: ['name'] },
      },
      read: { path: '/v3/contacts/{id}', idAt: 'contactId', notFound: { status: 404 } },
      manualPl: ['Usuń kontakt w panelu CRM i zapisz datę.'],
    },
    permissionsPl: ['klucz API'],
    limitsPl: ['Opis napisała agencja.'],
    docs: [{ url: 'https://crm.example/docs', checkedOn: '2026-12-27' }],
  };
  const folder = join(dir, 'stonekeep.uslugi');
  const use = (definition: unknown): void => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'moj-crm.json'), JSON.stringify(definition));
    const { port } = server.address() as AddressInfo;
    writeFileSync(
      join(dir, 'stonekeep.connector.yaml'),
      `version: 1
connector: postgres
subject: { table: users, key: id }
saas:
  - { type: moj-crm, apiBase: 'http://127.0.0.1:${port}', apiKey: env:USLUGA_MOJ_CRM_KEY, identity: { email: { column: email }, name: { column: full_name } } }
`,
    );
  };
  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(join(home, 'zatwierdzone-uslugi.json'), { force: true });
  });

  it('without a terminal it is refused before anything is sent, with the command to approve', async () => {
    use(own);
    contacts = [{ contactId: 'k1', email: 'anna@example.test', name: 'Anna Testowa' }];
    const r = await run(...ALL);
    expect(r.code).toBe(2);
    // on Windows the program writes its own name as stonekeep.cmd
    expect(r.stderr).toMatch(/stonekeep(\.cmd)? uslugi zatwierdz moj-crm/);
    expect(r.stderr).not.toContain('demo-key-not-real');
    expect(existsSync(file)).toBe(false);
  });

  it('a person who says no stops it; the question shows the address and the name of the secret', async () => {
    use(own);
    const r = await runWith(['nie'], ...ALL);
    expect(r.code).toBe(2);
    expect(r.asked).toHaveLength(1);
    expect(r.stderr).toContain('http://127.0.0.1:');
    expect(r.stderr).toContain('env:USLUGA_MOJ_CRM_KEY');
    expect(r.stderr).toContain('adres e-mail osoby');
    expect(r.stderr).not.toContain('demo-key-not-real');
    expect(existsSync(file)).toBe(false);
  });

  it('is read, copied from, and called the user’s own and unproven', async () => {
    use(own);
    contacts = [{ contactId: 'k1', email: 'anna@example.test', name: 'Anna Testowa' }];
    const r = await runWith(['tak'], ...ALL);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('moj-crm');
    expect(r.stdout).toContain('To własna definicja usługi, dopisana przez użytkownika');
    expect(saved()).toMatchObject({ complete: false, providers: [{ state: 'copied' }] });
    // the approval stands: a second run without a terminal is not refused
    for (const f of [zip, file]) rmSync(f, { force: true });
    expect((await run(...ALL)).code).toBe(4);
  });

  it.each([
    ['plain http to another host', { ...own, host: 'http://crm.example' }],
    ['a key that the form does not know', { ...own, eraseProven: true }],
  ])('a refused description stops the command before anything is asked: %s', async (_n, bad) => {
    use(bad);
    const r = await run(...ALL);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('odrzucona');
    expect(existsSync(file)).toBe(false);
  });
});
