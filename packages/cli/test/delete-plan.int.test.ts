/** A real deletion does what a person saw, in the account that person accepted, and leaves a trace. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import nodeModule from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../core/src/engine/index.js';
import { EXIT_STOPPED } from '../src/engine-commands.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const base =
  readFileSync(CONNECTOR_YAML, 'utf8')
    .replace(
      'datamap: stonekeep-datamap.json',
      `datamap: ${JSON.stringify(join(FIXTURE_DIR, 'stonekeep-datamap.json'))}`,
    )
    // A run in a process of its own has only this file to learn the kind of server from.
    .replace(
      /^connector: postgres$/m,
      `connector: ${process.env.STONEKEEP_TEST_ENGINE ?? 'postgres'}`,
    ) +
  `\nretentionApprovals:\n  - { connector: postgres, resource: invoices, reference: 'ROPA: faktury', approvedBy: właściciel sklepu, approvedOn: '2026-01-01' }\n`;
const KEY = `sk_test_${'a'.repeat(24)}`;
let harness: PgHarness;
let url: string;
let dir: string;
let stripe: { base: string; writes: string[]; onWrite?: (() => void) | undefined };
let server: http.Server;

beforeAll(async () => {
  harness = await startHarness();
  server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '', 'http://x').pathname;
    if (req.method !== 'GET') {
      stripe.writes.push(path);
      if (stripe.onWrite) {
        stripe.onWrite();
        return; // no answer: the process is being killed
      }
    }
    const list = { object: 'list', data: [], has_more: false };
    const body =
      path === '/v1/account'
        ? { id: 'acct_Sklep', settings: { dashboard: { display_name: 'Jan Nowak Handel' } } }
        : path.startsWith('/v1/customers/cus_') &&
            !/\/(payment_methods|tax_ids|sources)$/.test(path)
          ? {
              // The customer after the update, as Stripe documents it.
              id: path.split('/').pop(),
              metadata: {},
              ...Object.fromEntries(
                ['name', 'email', 'phone', 'description', 'address', 'shipping'].map((f) => [
                  f,
                  null,
                ]),
              ),
            }
          : list;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
}, 60_000);
afterAll(async () => {
  server.close();
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-plan-'));
  stripe = { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, writes: [] };
  return () => {
    rmSync(dir, { recursive: true, force: true });
  };
});

const withStripe = (): string =>
  `saas:\n  - type: stripe\n    apiKey: env:STRIPE_KEY\n    apiBase: ${stripe.base}\n    identity: { customerId: { column: stripe_customer_id } }\n`;
const save = (extra = ''): string => {
  const file = join(dir, 'stonekeep.connector.yaml');
  writeFileSync(file, base + extra);
  return file;
};
const env = (): Record<string, string> => ({
  STONEKEEP_DATABASE_URL: url,
  STRIPE_KEY: KEY,
  KLIENT: '1',
  STONEKEEP_LEDGER_SECRET: 'synthetic-ledger-secret-0123456789',
});
async function run(argv: string[], answers?: string[], first?: (q: string) => Promise<unknown>) {
  let stdout = '';
  let stderr = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: env(),
    ...(answers
      ? {
          ask: async (q: string) => {
            await first?.(q);
            if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
            asked.push(q);
            return Promise.resolve(answers.shift() ?? '');
          },
        }
      : {}),
  };
  return { code: await main(argv, io), stdout, stderr, asked };
}
const DELETE = ['delete', '--subject-env', 'KLIENT'];
const people = async (): Promise<number> =>
  (await sql(url, 'SELECT 1 FROM users WHERE id = 1')).length;
const planCode = (text: string): string =>
  /plan1-[0-9a-z]+-[0-9a-f]+-[0-9a-f]+/.exec(text)?.[0] ?? '';
const notes = (): string[] => readdirSync(dir).filter((f) => f.startsWith('.stonekeep-run-'));

describe('outside a terminal', () => {
  it('--apply without a plan changes nothing and says what to do', async () => {
    save();
    const r = await run([...DELETE, '--apply']);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('podaj jego kod w --plan');
    expect(r.stderr).toContain('uruchom to samo polecenie bez --apply');
    expect(await people()).toBe(1);
    expect(notes()).toEqual([]);
  });

  it('the code of the dry run, or the file it wrote, lets exactly that plan through', async () => {
    save();
    const dry = await run([...DELETE, '-o', 'plan.json']);
    expect(dry.code).toBe(0);
    const code = planCode(dry.stdout);
    expect(dry.stdout).toContain(`--apply --plan ${code}`);
    const r = await run([...DELETE, '--apply', '--plan', 'plan.json', '-o', 'wynik.json']);
    expect(r.code).toBe(0);
    expect(await people()).toBe(0);
    expect(
      (
        JSON.parse(readFileSync(join(dir, 'wynik.json'), 'utf8')) as { plan: { code: string } }
      ).plan.code.split('-')[2],
    ).toBe(code.split('-')[2]);
  });

  it('a script can take the code from --json', async () => {
    save();
    const { plan } = JSON.parse((await run([...DELETE, '--json'])).stdout) as {
      plan: { code: string };
    };
    expect((await run([...DELETE, '--apply', '--plan', plan.code])).code).toBe(0);
  });

  it.each(['with', 'without'])(
    'the first deletion with a consent ledger that does not exist yet (%s a database password)',
    async (password) => {
      save('consent: { ledger: zgody.db }\n');
      const before = process.env.PGPASSWORD;
      if (password === 'without') {
        const open = new URL(url);
        // a real server still wants the password: it moves to PGPASSWORD, as a user would do it
        if (open.password) process.env.PGPASSWORD = decodeURIComponent(open.password);
        open.password = '';
        url = open.href;
      }
      try {
        const dry = await run(DELETE);
        expect(existsSync(join(dir, 'zgody.db'))).toBe(false);
        const r = await run([...DELETE, '--apply', '--plan', planCode(dry.stdout)]);
        expect(r.stdout).not.toContain('Zatrzymano');
        expect(r.code).toBe(0);
        expect(await people()).toBe(0);
      } finally {
        if (before === undefined) delete process.env.PGPASSWORD;
        else process.env.PGPASSWORD = before;
      }
    },
  );

  it('what changed in between stops it with exit 5 and is listed', async () => {
    save();
    const file = 'plan.json';
    await run([...DELETE, '-o', file]);
    await sql(url, 'INSERT INTO orders (user_id, total_cents) VALUES (1, 5)');
    const r = await run([...DELETE, '--apply', '--plan', file]);
    expect(r.code).toBe(EXIT_STOPPED);
    expect(r.stdout).toMatch(/^ZATRZYMANO/);
    expect(r.stdout).toContain('orders delete: 2 -> 3');
    expect(await people()).toBe(1);
  });

  it.each([
    [
      'another schema',
      'archiwum.stare',
      'CREATE SCHEMA archiwum; CREATE TABLE archiwum.stare (id int, email text)',
      'INSERT INTO archiwum.stare SELECT 1, email FROM users WHERE id = 1',
    ],
    [
      'a log',
      'dziennik',
      "CREATE TABLE dziennik (id int, linia text); INSERT INTO dziennik VALUES (1, 'x')",
      "INSERT INTO dziennik SELECT 2, 'mail do ' || email FROM users WHERE id = 1",
    ],
  ])(
    'her data came into a place the plan did not name: %s. The code stops, and the next plan names the place',
    async (_name, place, before, after) => {
      save();
      await sql(url, before);
      const old = await run(DELETE);
      expect(old.code).toBe(0);
      await sql(url, after);
      const apply = [...DELETE, '--apply', '--require-closable', '--plan'];
      const r = await run([...apply, planCode(old.stdout)]);
      expect(r.code).toBe(EXIT_STOPPED);
      expect(r.stdout + r.stderr).toContain('miejsca, w których są jej dane');
      expect(await people()).toBe(1);

      // The next plan names it. More rows there say nothing new, and the case stays open.
      const next = await run(DELETE);
      expect(next.stdout).toContain(place);
      await sql(url, after);
      const done = await run([...apply, planCode(next.stdout)]);
      expect(done.stdout).toContain(place);
      expect(done.code).toBe(4);
      expect(await people()).toBe(0);
    },
  );

  it('--plan that is neither a code nor a plan file, or without --apply, is refused', async () => {
    save();
    writeFileSync(join(dir, 'x.json'), '{}');
    for (const argv of [
      ['--apply', '--plan', 'x.json'],
      ['--apply', '--plan', 'nie-ma'],
      ['--plan', 'plan1-a-b-c'],
    ])
      expect((await run([...DELETE, ...argv])).code).toBe(2);
    expect(await people()).toBe(1);
  });
});

describe('in a terminal', () => {
  it('data that comes while the question waits stops it, and nobody is told to use a code', async () => {
    save();
    await sql(url, 'CREATE TABLE dziennik (id int, linia text)');
    const r = await run([...DELETE, '--apply'], ['tak'], (q) =>
      q.startsWith('Wykonać')
        ? sql(url, "INSERT INTO dziennik SELECT 2, 'mail do ' || email FROM users WHERE id = 1")
        : Promise.resolve(),
    );
    expect(r.code).toBe(EXIT_STOPPED);
    const said = r.stdout + r.stderr;
    expect(said).toContain('to samo polecenie jeszcze raz i obejrzyj nowy plan');
    expect(said).not.toContain('użyj jego kodu');
    expect(await people()).toBe(1);
  });

  it('--apply shows the plan and asks; "tak" does it', async () => {
    save();
    const r = await run([...DELETE, '--apply'], ['tak']);
    expect(r.asked).toHaveLength(1);
    expect(r.stdout.indexOf('PRÓBA')).toBeLessThan(r.stdout.indexOf('Gotowe:'));
    expect(r.code).toBe(0);
    expect(await people()).toBe(0);
  });

  it.each(['nie', '', 'takie coś', 'n'])('the answer "%s" changes nothing', async (answer) => {
    save();
    const r = await run([...DELETE, '--apply'], [answer]);
    expect(r.code).toBe(EXIT_STOPPED);
    expect(r.stdout).toContain('Niczego nie zmieniono');
    expect(await people()).toBe(1);
  });

  it('--json needs --plan also in a terminal, because a question would spoil the JSON', async () => {
    save();
    expect((await run([...DELETE, '--apply', '--json'], ['tak'])).code).toBe(2);
    expect(await people()).toBe(1);
  });
});

describe('the account of a provider', () => {
  it('is asked for once in a terminal, then remembered without the name of the owner', async () => {
    save(withStripe());
    const r = await run([...DELETE, '--apply'], ['tak', 'tak']);
    expect(r.asked[0]).toContain('"Jan Nowak Handel" acct_Sklep/test');
    expect(r.code).toBe(0);
    const file = readFileSync(join(dir, 'stonekeep.accounts.json'), 'utf8');
    expect(JSON.parse(file)).toMatchObject({ accounts: { stripe: { id: 'acct_Sklep/test' } } });
    expect(file).not.toContain('Nowak');

    url = await harness.newDatabase();
    await loadFixture(url);
    const again = await run([...DELETE, '--apply'], ['tak']);
    expect(again.asked).toHaveLength(1);
  });

  it('"nie" stops before anything is changed', async () => {
    save(withStripe());
    const r = await run([...DELETE, '--apply'], ['nie']);
    expect(r.code).toBe(EXIT_STOPPED);
    expect([await people(), stripe.writes]).toEqual([1, []]);
    expect(existsSync(join(dir, 'stonekeep.accounts.json'))).toBe(false);
  });

  it('outside a terminal the id is printed, not the name, with the flag to accept it', async () => {
    save(withStripe());
    const dry = await run(DELETE);
    expect(dry.stdout).toContain('--accept-account stripe=acct_Sklep/test');
    expect(dry.stdout + dry.stderr).not.toContain('Nowak');
    const ok = await run([...DELETE, '--accept-account', 'stripe=acct_Sklep/test']);
    expect(ok.stdout).toContain('zaakceptowane wcześniej');
    expect(existsSync(join(dir, 'stonekeep.accounts.json'))).toBe(true);
  });

  it('a wrong id is not remembered, and an unknown connector is an error', async () => {
    save(withStripe());
    const r = await run([...DELETE, '--accept-account', 'stripe=acct_Inny/test']);
    expect(r.code).toBe(EXIT_STOPPED);
    expect(existsSync(join(dir, 'stonekeep.accounts.json'))).toBe(false);
    expect((await run([...DELETE, '--accept-account', 'strpe=x'])).code).toBe(2);
  });

  it('a damaged accounts file stops, it is not taken for "nothing accepted"', async () => {
    save(withStripe());
    writeFileSync(join(dir, 'stonekeep.accounts.json'), '{"version":1,"accounts":{"stripe":5}}');
    const r = await run(DELETE);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('stonekeep.accounts.json is damaged');
  });
});

describe('retention rules in the config', () => {
  const rules = `version: 1
policyVersion: '1'
rules:
  - id: ZAMOWIENIA
    group: order
    kind: defense
    purpose: obrona przed roszczeniami
    scope: { table: orders, columns: [total_cents] }
    start: { pick: latest, events: [{ event: order_placed, column: orders.placed_at, required: true }] }
    period: { years: 50, endsAt: exact }
    source: { title: x, url: 'https://example.test', version: '1', readOn: '2026-01-01' }
    confirmation: { status: confirmed, by: IOD, 'on': '2026-01-01' }
    reviewBy: '2099-01-01'
    owner: IOD
`;
  it('forbid the deletion by name; an override is per run and stays in the report', async () => {
    save('retention: { rules: reguly.yaml }\n');
    writeFileSync(join(dir, 'reguly.yaml'), rules);
    const dry = await run(DELETE);
    expect(dry.code).toBe(EXIT_STOPPED);
    expect(dry.stdout).toContain('orders (reguła ZAMOWIENIA)');
    expect(dry.stdout).toContain('--override-retention');

    const reason = 'Decyzja administratora, sprawa RODO-2026-014';
    const over = [...DELETE, '--override-retention', reason];
    const code = planCode((await run(over)).stdout);
    // The code of a run with an override does not open a run without it.
    expect((await run([...DELETE, '--apply', '--plan', code])).code).toBe(EXIT_STOPPED);
    expect(await people()).toBe(1);
    expect((await run([...over, '--apply', '--plan', code, '-o', 'w.json'])).code).toBe(0);
    expect(readFileSync(join(dir, 'w.json'), 'utf8')).toContain(reason);
  });

  it('a rules file that is missing or damaged stops the run', async () => {
    save('retention: { rules: reguly.yaml }\n');
    expect((await run(DELETE)).code).toBe(2);
    writeFileSync(join(dir, 'reguly.yaml'), 'rules: []');
    expect((await run(DELETE)).code).toBe(2);
  });
});

describe('a run that was killed', () => {
  const child = (args: string[]): Promise<{ signal: string | null; stderr: string }> =>
    new Promise((done) => {
      const p = spawn(
        process.execPath,
        [
          '--import',
          LOADER,
          '--input-type=module',
          '-e',
          `const { main } = await import(${JSON.stringify(ENTRY)}); process.exitCode = await main(${JSON.stringify(args)});`,
        ],
        { cwd: dir, env: { ...process.env, ...env() } },
      );
      let stderr = '';
      p.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      stripe.onWrite = () => p.kill('SIGKILL');
      p.on('exit', (_c, signal) => {
        stripe.onWrite = undefined;
        done({ signal, stderr });
      });
    });
  // The sources, as vitest sees them, in a process that can really be killed.
  const LOADER = new URL('./sources-loader.mjs', import.meta.url).href;
  const ENTRY = new URL('../src/index.ts', import.meta.url).href;

  // Reported as skipped, not as passed, where the sources cannot run in a process of their own.
  it.skipIf(!('registerHooks' in nodeModule))(
    'leaves no report, and the next run explains how far it got',
    async () => {
      save(withStripe());
      const dry = await run([...DELETE, '--accept-account', 'stripe=acct_Sklep/test']);
      const killed = await child([
        ...DELETE,
        '--apply',
        '--plan',
        planCode(dry.stdout),
        ...['--database', databaseIn(url), '--services', 'stripe'],
        '-o',
        'raport.json',
      ]);
      expect(killed.stderr).toContain('--finish-earlier-erasure');
      expect(killed.signal).toBe('SIGKILL');
      expect(await people()).toBe(0);
      expect(existsSync(join(dir, 'raport.json'))).toBe(false);
      expect(notes()).toHaveLength(1);
      const note = readFileSync(join(dir, notes()[0] ?? ''), 'utf8');
      for (const value of ['alice', 'cus_Alice', KEY]) expect(note).not.toContain(value);

      // Whoever opens the file beside the missing report is told what it is.
      const status = await run(['request-status', 'raport.json.part']);
      expect(status.code).toBe(2);
      expect(status.stderr).toContain('nie jest raportem');

      const next = await run(DELETE);
      expect(next.code).toBe(EXIT_STOPPED); // the person is gone
      expect(next.stderr).toContain('Poprzednie usuwanie zostało przerwane');
      expect(next.stderr).toContain('TEJ SAMEJ osoby');
      expect(next.stderr).toContain('w trakcie, wynik nieznany: stripe');
      const code = /--finish-earlier-erasure (\S+)/.exec(next.stderr)?.[1] ?? '';

      // The way out of it: the code, the typed id, and a plan for that.
      const finish = [
        ...DELETE,
        '--finish-earlier-erasure',
        code,
        '--saas-identity',
        'stripe.customerId=cus_Alice00000001',
      ];
      const plan = planCode((await run(finish)).stdout);
      const done = await run([...finish, '--apply', '--plan', plan, '-o', 'raport.json']);
      expect(done.code).toBe(0);
      expect(stripe.writes.length).toBeGreaterThan(1);
      expect(notes()).toEqual([]); // settled for this person
      expect(existsSync(join(dir, 'raport.json.part'))).toBe(false);
    },
    60_000,
  );

  it('a note is compared only when its key is the same, and otherwise says so', async () => {
    save();
    const file = join(dir, '.stonekeep-run-0a0b0c0d.json');
    const marks = async (): Promise<Record<string, string>> => {
      const { config } = parseConnectorConfig(
        readFileSync(join(dir, 'stonekeep.connector.yaml'), 'utf8'),
        CONNECTOR_YAML,
      );
      const { pii } = loadEngineContext(CONNECTOR_YAML);
      const engine = new PostgresConnector({ config, url, pii });
      const subject = await engine.canonicalKey('1');
      // As the command line does it: on MySQL and MariaDB nothing else asks the server who it is.
      await engine.identify();
      return {
        person: engine.finishCode(subject, 'run-note') ?? '',
        key: engine.finishCode('', 'run-note key') ?? '',
      };
    };
    const mine = await marks();
    const told = async (change: Record<string, string | undefined>): Promise<string> => {
      writeFileSync(
        file,
        JSON.stringify({
          kind: 'stonekeep-run',
          version: 1,
          id: '0a0b0c0d',
          startedAt: '2026-12-20T08:00:00.000Z',
          pid: 999999999,
          host: 'x',
          mode: 'delete',
          phase: 'started',
          providers: {},
          ...mine,
          ...change,
        }),
      );
      return (await run(DELETE)).stderr;
    };
    expect(await told({})).toContain('dotyczyło TEJ SAMEJ osoby');
    expect(await told({ person: 'f'.repeat(32) })).toContain('dotyczyło innej osoby');
    // Of an earlier version, and of another password: nobody may read "another person" there.
    for (const key of [undefined, 'f'.repeat(32)]) {
      const text = await told({ key, person: 'f'.repeat(32) });
      expect(text).toContain('nie da się porównać');
      expect(text).not.toContain('innej osoby');
    }
    rmSync(file, { force: true });
  });

  it('a run that ends leaves no note, whatever its result', async () => {
    save();
    await run([...DELETE, '--apply'], ['tak']);
    await run([...DELETE, '--apply'], ['tak']); // nobody any more
    expect(readdirSync(dir).filter((f) => f !== 'stonekeep.connector.yaml')).toEqual([]);
  });

  it('a note of another person or a damaged one is no obstacle', async () => {
    save();
    writeFileSync(
      join(dir, '.stonekeep-run-00000000.json'),
      '{"kind":"stonekeep-run","evil":"\u001b[2J"}',
    );
    const r = await run(DELETE);
    expect(r.code).toBe(0);
    expect(r.stderr).not.toContain('\u001b[2J');
  });
});
