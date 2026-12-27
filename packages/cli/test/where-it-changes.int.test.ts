/**
 * Somebody pointed the program at the wrong database: 13 rows changed, exit code 0, and no plan, screen or
 * report named the database. And a restored copy with the settings of production erases the customer in the
 * real service. So every output says where it works, and a change needs the name of the database and a word
 * for the services, each before anything is touched.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CONNECTOR_YAML,
  FIXTURE_DIR,
  databaseIn,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import { FakeStripe } from '../../connectors/test/fakes.js';
import { main } from '../src/index.js';

const server = setupServer();
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-where-'));
let harness: PgHarness;
let url: string;
let stripe: FakeStripe;
/** Everything that was sent to a service. */
let calls: string[];

beforeAll(async () => {
  harness = await startHarness();
  server.listen({ onUnhandledRequest: 'error' });
  server.events.on('request:start', ({ request }) => {
    if (!request.url.includes('127.0.0.1')) calls.push(`${request.method} ${request.url}`);
  });
});
afterAll(async () => {
  server.close();
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  stripe = new FakeStripe().seed();
  server.resetHandlers(...stripe.handlers());
  calls = [];
  config();
});

const STRIPE = `saas:
  - type: stripe
    apiKey: env:STRIPE_API_KEY
    identity: { customerId: { column: stripe_customer_id } }
`;
function config(extra = ''): void {
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    readFileSync(CONNECTOR_YAML, 'utf8').replace(
      'datamap: stonekeep-datamap.json',
      `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
    ) + `\n${extra}`,
  );
}
const name = (): string => databaseIn(url);
const people = async (): Promise<number> => (await sql(url, 'SELECT id FROM users')).length;
const changes = (): string[] => calls.filter((c) => !c.startsWith('GET '));

interface Result {
  code: number;
  stdout: string;
  stderr: string;
  asked: string[];
}
async function run(argv: string[], answer?: (question: string) => string): Promise<Result> {
  const r: Result = { code: -1, stdout: '', stderr: '', asked: [] };
  r.code = await main(['delete', '--subject', '1', ...argv], {
    stdout: (t) => (r.stdout += t),
    stderr: (t) => (r.stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, STRIPE_API_KEY: stripe.validKey },
    ...(answer
      ? {
          ask: (q: string) => {
            r.asked.push(q);
            return Promise.resolve(answer(q));
          },
        }
      : {}),
  });
  return r;
}
let seq = 0;
async function plan(...more: string[]): Promise<string> {
  const file = `plan-${++seq}.json`;
  expect((await run(['-o', file, ...more])).code).toBe(0);
  return file;
}
const said = (r: Result): string => r.stdout + r.stderr;

describe('the name of the database', () => {
  it('stands in the plan, the output, both files and request-status, without the password', async () => {
    const { hostname, port, username, password } = new URL(url);
    const inAddress = new URL(url).pathname.slice(1);
    const other = inAddress === name() ? '' : `, w adresie nazwana „${inAddress}”`;
    const where = `Baza danych: „${name()}”${other} (PostgreSQL), serwer ${hostname}:${port}, użytkownik ${username}.`;
    const dry = await run(['-o', 'gdzie-plan.json']);
    const done = await run([
      ...['--apply', '--plan', 'gdzie-plan.json', '--database', name()],
      ...['-o', 'gdzie-raport.json'],
    ]);
    expect(done.code).toBe(0);
    let status = '';
    await main(['request-status', 'gdzie-raport.json'], {
      stdout: (t) => (status += t),
      stderr: () => undefined,
      cwd: dir,
      env: {},
    });
    for (const out of [dry.stdout, done.stdout, status]) expect(out).toContain(where);
    for (const file of ['gdzie-plan.json', 'gdzie-raport.json']) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect((JSON.parse(text) as { target: unknown }).target).toEqual({
        server: 'postgresql',
        host: hostname,
        port: Number(port),
        database: name(),
        ...(other === '' ? {} : { inAddress }),
        user: username,
      });
      expect(text).not.toContain(`:${password}@`);
    }
  });

  it('without a terminal and without the option: a clear end before anything is touched', async () => {
    const file = await plan();
    const r = await run(['--apply', '--plan', file]);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Niczego nie zmieniono');
    expect(r.stderr).toContain('--database');
    expect(await people()).toBe(3);
  });

  it('another name than that of the database: nothing is changed, and the real name is said', async () => {
    const file = await plan();
    const r = await run(['--apply', '--plan', file, '--database', 'sklep_kopia']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/Niczego nie zmieniono.*sklep_kopia/s);
    expect(r.stderr).toContain(`„${name()}”`);
    expect(await people()).toBe(3);
  });

  it('in a terminal the person types it, also with --plan; "tak" is no name', async () => {
    const file = await plan();
    for (const argv of [['--apply'], ['--apply', '--plan', file]]) {
      const no = await run(argv, () => 'tak');
      expect(no.code).toBe(5);
      expect(no.stdout).toContain('Niczego nie zmieniono');
      expect(await people()).toBe(3);
      // The question does not hold the name: it stands above, to be read.
      expect(no.asked.at(-1)).toContain('Wpisz nazwę');
      expect(no.asked.at(-1)).not.toContain(name());
      expect(no.stdout).toContain(`Baza danych: „${name()}”`);
    }
    const yes = await run(['--apply', '--plan', file], () => ` ${name()} `);
    expect(yes.code).toBe(0);
    expect(await people()).toBe(2);
  });
});

describe('services outside the database', () => {
  beforeEach(() => config(STRIPE));

  it('the plan lists them with test or live', async () => {
    const dry = await run([]);
    expect(dry.stdout).toMatch(
      /Usługi, które ten przebieg też zmieni:.*\n +stripe: środowisko testowe/,
    );
    stripe.validKey = stripe.validKey.replace('_test_', '_live_');
    config(STRIPE.replace('    identity', '    allowLiveMode: true\n    identity'));
    expect((await run([])).stdout).toContain('stripe: PRAWDZIWE KONTO');
  });

  it('without a terminal they need a word of their own, before the first request to them', async () => {
    const file = await plan();
    calls = [];
    const r = await run(['--apply', '--plan', file, '--database', name()]);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/--services stripe/);
    expect(r.stderr).toContain('--only-database');
    expect(calls).toEqual([]);
    // Another list than that of the settings is no word for them.
    const other = await run([
      ...['--apply', '--plan', file, '--database', name()],
      ...['--services', 'payu'],
    ]);
    expect(other.code).toBe(2);
    expect(calls).toEqual([]);
    expect(await people()).toBe(3);

    const yes = await run([
      ...['--apply', '--plan', file, '--database', name()],
      ...['--services', 'stripe'],
    ]);
    expect(yes.code).toBe(0);
    expect(changes().length).toBeGreaterThan(0);
  });

  it('in a terminal it is a question of its own, and "nie" changes nothing anywhere', async () => {
    const no = await run(['--apply'], (q) =>
      q.includes('usług') ? 'nie' : q.startsWith('Czy konto') ? 'tak' : name(),
    );
    expect(no.code).toBe(5);
    expect(no.stdout).toContain('--only-database');
    expect(changes()).toEqual([]);
    expect(await people()).toBe(3);
    const yes = await run(['--apply'], (q) => (/\[tak\/nie\]/.test(q) ? 'tak' : name()));
    expect(yes.asked.filter((q) => q.includes('usług'))).toHaveLength(1);
    expect(yes.code).toBe(0);
    expect(changes().length).toBeGreaterThan(0);
  });

  it('--only-database: no request at all, not even with a key, and the request stays open', async () => {
    const file = await plan('--only-database');
    const done = await run([
      ...['--apply', '--plan', file, '--database', name(), '--only-database'],
      ...['-o', 'tylko-baza.json', '--require-closable'],
    ]);
    expect(done.code).toBe(4);
    expect(calls).toEqual([]);
    expect(await people()).toBe(2);
    expect(done.stdout).toMatch(/\[stripe\].*pominięto/s);
    expect(done.stdout).not.toContain('Wniosek można zamknąć');
    const report = JSON.parse(readFileSync(join(dir, 'tylko-baza.json'), 'utf8')) as {
      planned: string[];
      connectors: { connector: string; status: string; coverage?: { cause?: string }[] }[];
    };
    expect(report.planned).toContain('stripe');
    expect(report.connectors.find((c) => c.connector === 'stripe')).toMatchObject({
      status: 'skipped',
      coverage: [{ cause: 'left_out' }],
    });
    // Somebody may also delete her there by hand, and says so for this report.
    let status = '';
    await main(
      [
        ...['request-status', 'tylko-baza.json', '--decisions', 'tylko-baza.yaml'],
        ...['--confirm', 'stripe:*', '--role', 'właściciel sklepu', '--evidence', 'RODO-2026-014'],
      ],
      { stdout: (t) => (status += t), stderr: () => undefined, cwd: dir, env: {} },
    );
    expect(status).toContain('stripe:* (potwierdzone');
    // The code for finishing names the service, so a later run can do it and cannot forget it.
    const code = /--finish-earlier-erasure (\S+)/.exec(said(done))?.[1] ?? '';
    const later = await run([
      ...[
        '--finish-earlier-erasure',
        code,
        '--saas-identity',
        'stripe.customerId=cus_Alice00000001',
      ],
      ...['--json'],
    ]);
    const finish = (JSON.parse(later.stdout) as { plan: { code: string } }).plan.code;
    const end = await run([
      ...[
        '--finish-earlier-erasure',
        code,
        '--saas-identity',
        'stripe.customerId=cus_Alice00000001',
      ],
      ...['--apply', '--plan', finish, '--database', name(), '--services', 'stripe'],
    ]);
    expect(end.code).toBe(0);
    expect(stripe.customers.get('cus_Alice00000001')?.email).toBeNull();
  });

  it('a plan with the services is not the plan without them', async () => {
    const file = await plan();
    const r = await run([...['--apply', '--plan', file, '--database', name(), '--only-database']]);
    expect(r.code).toBe(5);
    expect(await people()).toBe(3);
    expect(changes()).toEqual([]);
  });

  it('a config without services asks nothing about them', async () => {
    config();
    const r = await run(['--apply'], () => name());
    expect(r.code).toBe(0);
    expect(r.asked).toHaveLength(1);
  });
});
