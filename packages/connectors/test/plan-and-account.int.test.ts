/**
 * A real run is bound to the plan a person saw and to the provider account that person accepted.
 * Providers are stand-ins: they show our code, never how a real provider behaves.
 */
import { dateInZone } from '@stonekeep/core';
import { readFileSync } from 'node:fs';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  ACCOUNTS_HANDLED,
  loadFixture,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  assessRequest,
  createSaasConnectors,
  runDeletion,
  type DeletionOptions,
  type DeletionReport,
  type RetentionApproval,
  type SaasConnector,
} from '../src/index.js';

const ctx = loadEngineContext(CONNECTOR_YAML);
const yaml = `${readFileSync(CONNECTOR_YAML, 'utf8')}${ACCOUNTS_HANDLED}`;
const HOUR = 3_600_000;
const server = setupServer();
let harness: PgHarness;
let url: string;
let calls: number;

beforeAll(async () => {
  harness = await startHarness();
  server.listen({ onUnhandledRequest: 'bypass' });
}, 60_000);
afterAll(async () => {
  server.close();
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await loadFixture(url);
  calls = 0;
  server.resetHandlers();
});

const engine = (text = yaml, at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(text, CONNECTOR_YAML).config,
    url: at,
    pii: ctx.pii,
  });
const ACCOUNT = { id: 'acct_Sklep/live', name: 'Jan Nowak Handel' };
const provider = (over: Partial<SaasConnector> = {}): SaasConnector => ({
  name: 'stripe',
  type: 'stripe',
  identityColumns: { customerId: 'stripe_customer_id' },
  verifyCredentials: () => Promise.resolve(),
  account: () => Promise.resolve(ACCOUNT),
  erase: () => {
    calls += 1;
    return Promise.resolve({
      status: 'succeeded',
      steps: [],
      retained: [],
      coverage: [
        { resource: 'customer', state: 'no_match', reason: 'not_found_by_exact_id', count: 0 },
      ],
    });
  },
  ...over,
});
const withoutAccount = (): SaasConnector => {
  const c = { ...provider() };
  delete c.account;
  return c;
};
const approval = (resource: string): RetentionApproval => ({
  connector: 'postgres',
  resource,
  reference: 'ROPA',
  approvedBy: 'właściciel sklepu',
  approvedOn: '2026-01-01',
});
const accepted = { stripe: ACCOUNT.id };
const run = (over: Partial<DeletionOptions> = {}): Promise<DeletionReport> =>
  runDeletion({
    database: engine(),
    saas: [provider()],
    subject: '1',
    mode: 'delete',
    dryRun: false,
    retentionApprovals: [approval('invoices')],
    acceptedAccounts: accepted,
    ...over,
  });
const person = async (): Promise<number> =>
  (await sql(url, 'SELECT 1 FROM users WHERE id = 1')).length;
const dry = async (over: Partial<DeletionOptions> = {}): Promise<DeletionReport> =>
  run({ dryRun: true, ...over });
const codeOf = (r: DeletionReport): string => r.plan?.code ?? '';

describe('the account of the provider', () => {
  it('"no data" counts in the account a person accepted', async () => {
    const r = await run();
    expect(r.request.decision).toBe('closable');
    expect(r.plan?.accounts).toEqual([
      {
        connector: 'stripe',
        state: 'accepted',
        mark: expect.stringMatching(/^[0-9a-f]{16}$/) as string,
      },
    ]);
  });

  it.each<[string, Partial<DeletionOptions>]>([
    ['nobody accepted the account', { acceptedAccounts: {} }],
    [
      'the provider does not say whose key it is',
      { saas: [provider({ account: () => Promise.reject(new Error('403')) })] },
    ],
    ['the connector cannot ask', { saas: [withoutAccount()] }],
  ])('%s: never closable, and the next step says it', async (_name, over) => {
    const r = await run(over);
    expect(r.request.decision).toBe('open');
    expect(r.request.nextActions).toEqual([
      {
        code: 'check_with_provider',
        connector: 'stripe',
        resource: 'account',
        cause: 'account_not_confirmed',
      },
    ]);
    // A person who looked at the account can still settle it for this one request.
    const day = dateInZone(r.finishedAt); // after midnight in Poland UTC is a day behind
    const confirmation = {
      connector: 'stripe',
      resource: 'account',
      report: r.id,
      confirmedBy: 'IOD',
      confirmedOn: day,
      evidence: 'TICKET-1',
    };
    expect(
      assessRequest(r, {
        today: day,
        approvals: [approval('invoices')],
        confirmations: [confirmation],
      }).decision,
    ).toBe('closable');
  });

  it.each([true, false])(
    'another account than the accepted one stops everything (dry run: %s)',
    async (dryRun) => {
      const r = await run({ dryRun, acceptedAccounts: { stripe: 'acct_Inny/live' } });
      expect(r).toMatchObject({
        status: 'failed',
        abortedAt: 'account',
        stopped: { reason: 'account_changed' },
      });
      expect(r.stopped?.messagePl).toContain('stripe');
      expect([calls, await person()]).toEqual([0, 1]);
    },
  );

  it('the name and the id go to the person who runs it, not into the report', async () => {
    const shown: unknown[] = [];
    const r = await dry({ acceptedAccounts: {}, onAccount: (a) => shown.push(a) });
    expect(shown).toEqual([{ connector: 'stripe', state: 'not_accepted', ...ACCOUNT }]);
    for (const secret of ['Nowak', 'acct_Sklep']) expect(JSON.stringify(r)).not.toContain(secret);
  });

  it('a connector that only names a manual step needs no account', async () => {
    const manual = provider({
      name: 'przelewy24',
      erase: () =>
        Promise.resolve({
          status: 'skipped',
          steps: [],
          retained: [],
          coverage: [
            {
              resource: 'transaction',
              state: 'manual_required',
              reason: 'no_erase_api',
              count: null,
            },
          ],
        }),
    });
    const r = await run({ saas: [manual], acceptedAccounts: {} });
    expect(r.request.resources.some((x) => x.resource === 'account')).toBe(false);
  });
});

describe('what the built-in connectors ask', () => {
  const account = async (entry: Record<string, unknown>, env: Record<string, string>) => {
    const [c] = await createSaasConnectors([entry], env);
    return c?.account?.();
  };
  const stripe = { type: 'stripe', apiKey: 'env:K', identity: { email: { column: 'email' } } };
  const key = (mode: string): string => `sk_${mode}_${'a'.repeat(20)}`;
  const stripeAnswers = (body: object, status = 200): void => {
    server.use(
      http.get('https://api.stripe.com/v1/account', () => HttpResponse.json(body, { status })),
    );
  };

  it('Stripe: the account and the mode of the key, because test data are another world', async () => {
    stripeAnswers({
      id: 'acct_1A',
      email: 'jan@example.test',
      settings: { dashboard: { display_name: 'Sklep Wisła' } },
    });
    expect(await account(stripe, { K: key('test') })).toEqual({
      id: 'acct_1A/test',
      name: 'Sklep Wisła',
    });
    expect(await account({ ...stripe, allowLiveMode: true }, { K: key('live') })).toMatchObject({
      id: 'acct_1A/live',
    });
  });

  it('Stripe: an answer that is no account proves nothing', async () => {
    stripeAnswers({ error: { code: 'x' } }, 403);
    await expect(account(stripe, { K: key('test') })).rejects.toThrow();
    stripeAnswers({ id: 'cus_1' });
    await expect(account(stripe, { K: key('test') })).rejects.toThrow();
  });

  it('Mailchimp: asks for the id and the name only, not for the owner', async () => {
    let asked = '';
    server.use(
      http.get('https://us21.api.mailchimp.com/3.0/', ({ request }) => {
        asked = new URL(request.url).search;
        return HttpResponse.json({ account_id: 'abc123', account_name: 'Sklep Wisła' });
      }),
    );
    const entry = {
      type: 'mailchimp',
      apiKey: 'env:K',
      listIds: ['abc1234567'],
      identity: { email: { column: 'email' } },
    };
    expect(await account(entry, { K: `${'a'.repeat(32)}-us21` })).toEqual({
      id: 'abc123',
      name: 'Sklep Wisła',
    });
    expect(decodeURIComponent(asked)).toBe('?fields=account_id,account_name');
  });

  it('Auth0: the tenant domain, after the tenant answered', async () => {
    const entry = {
      type: 'auth0',
      domain: 'Sklep.eu.auth0.com',
      credentials: { token: 'env:K' },
      identity: { email: { column: 'email' } },
    };
    server.use(http.get('https://sklep.eu.auth0.com/api/v2/users', () => HttpResponse.json([])));
    expect(await account(entry, { K: 'a.b.c' })).toEqual({ id: 'sklep.eu.auth0.com' });
    server.use(
      http.get('https://sklep.eu.auth0.com/api/v2/users', () =>
        HttpResponse.json({}, { status: 401 }),
      ),
    );
    await expect(account(entry, { K: 'a.b.c' })).rejects.toThrow();
  });
});

describe('the plan a person saw', () => {
  it('the same world: the real run goes through with the code of the dry run', async () => {
    const seen = await dry();
    expect(codeOf(seen)).toMatch(/^plan1-[0-9a-z]+-[0-9a-f]{32}-[0-9a-f]{24}$/);
    const r = await run({ expectedPlan: codeOf(seen) });
    expect(r.status).toBe('completed');
    expect(codeOf(r)).toBe(codeOf(seen));
    expect([calls, await person()]).toEqual([2, 0]);
  });

  it('a run hours after the approval reports the code that was approved, not one of its own', async () => {
    const seen = await dry({ now: () => new Date(Date.now() - 5 * HOUR) });
    const r = await run({ expectedPlan: codeOf(seen) });
    expect(r.status).toBe('completed');
    expect(r.plan).toMatchObject({
      code: codeOf(seen),
      issuedAt: seen.plan?.issuedAt,
      expiresAt: seen.plan?.expiresAt,
    });
  });

  it('hours after the approval a changed database still stops the run', async () => {
    const seen = await dry({ now: () => new Date(Date.now() - 5 * HOUR) });
    const asked = calls; // the dry run has looked at the provider
    await sql(url, 'INSERT INTO orders (user_id, total_cents) VALUES (1, 5)');
    const r = await run({ expectedPlan: codeOf(seen) });
    expect(r.stopped?.reason).toBe('plan_changed');
    expect([calls - asked, await person()]).toEqual([0, 1]);
  });

  it('a computer two minutes behind the one that made the plan', async () => {
    const seen = await dry();
    const r = await run({
      expectedPlan: codeOf(seen),
      now: () => new Date(Date.now() - 2 * 60_000),
    });
    expect([r.status, codeOf(r)]).toEqual(['completed', codeOf(seen)]);
  });

  const noRetain = yaml.replace(
    / {2}invoices:\n {4}retain:\n[\s\S]*?anonymize: \[billing_email\]\n/,
    '  invoices: { erase: test data }\n  invoice_lines: { erase: test data }\n',
  );
  it.each<[string, () => Promise<Partial<DeletionOptions>>, RegExp]>([
    [
      '`retain` is gone from the config',
      () => Promise.resolve({ database: engine(noRetain) }),
      /konfiguracja/,
    ],
    [
      'a new order came',
      () => sql(url, 'INSERT INTO orders (user_id, total_cents) VALUES (1, 5)').then(() => ({})),
      /wierszy/,
    ],
    [
      'a column was added',
      () => sql(url, 'ALTER TABLE orders ADD note text').then(() => ({})),
      /struktura bazy/,
    ],
    ['another person', () => Promise.resolve({ subject: '2' }), /osoba/],
    [
      'another id of the person at the provider',
      () => sql(url, `UPDATE users SET stripe_customer_id = 'cus_X' WHERE id = 1`).then(() => ({})),
      /osoba/,
    ],
    ['another mode', () => Promise.resolve({ mode: 'anonymize' as const }), /sposób/],
    [
      'another account',
      () =>
        Promise.resolve({
          saas: [provider({ account: () => Promise.resolve({ id: 'acct_B/live' }) })],
          acceptedAccounts: {},
        }),
      /konto/,
    ],
    ['one provider less', () => Promise.resolve({ saas: [] }), /konto|konfiguracja/],
  ])('%s: stops before any change and says so', async (_name, change, says) => {
    const seen = await dry();
    calls = 0;
    const r = await run({ ...(await change()), expectedPlan: codeOf(seen) });
    expect(r).toMatchObject({
      status: 'failed',
      abortedAt: 'plan',
      stopped: { reason: 'plan_changed' },
    });
    expect(r.stopped?.messagePl).toMatch(says);
    expect([calls, await person()]).toEqual([0, 1]);
  });

  it('another database', async () => {
    const seen = await dry();
    const other = await harness.newDatabase();
    await loadFixture(other);
    const r = await run({ database: engine(yaml, other), expectedPlan: codeOf(seen) });
    expect(r.stopped?.messagePl).toContain('inna baza');
    expect((await sql(other, 'SELECT 1 FROM users WHERE id = 1')).length).toBe(1);
  });

  it('the whole plan instead of the code also names the table and the numbers', async () => {
    const seen = await dry();
    await sql(url, 'INSERT INTO orders (user_id, total_cents) VALUES (1, 5)');
    const r = await run({ expectedPlan: JSON.parse(JSON.stringify(seen.plan)) as object });
    expect(r.stopped?.messagePl).toContain('orders delete: 2 -> 3');
  });

  it('a plan is valid for 72 hours, and not from the future', async () => {
    const at = (ms: number) => () => new Date(Date.now() + ms);
    const old = await dry({ now: at(-73 * HOUR) });
    expect((await run({ expectedPlan: codeOf(old) })).stopped?.messagePl).toContain('72');
    const ahead = await dry({ now: at(2 * HOUR) });
    expect((await run({ expectedPlan: codeOf(ahead) })).stopped?.reason).toBe('plan_changed');
    const fresh = await dry({ now: at(-71 * HOUR) });
    expect((await run({ expectedPlan: codeOf(fresh) })).status).toBe('completed');
  });

  it.each(['', 'plan1', 'plan1-zz-00-00', 'plan2-a-b-c', {}, { code: 5 }])(
    '%j is no plan',
    async (plan) => {
      const r = await run({ expectedPlan: plan });
      expect(r.stopped?.reason).toBe('plan_changed');
      expect(await person()).toBe(1);
    },
  );

  it('the code covers the person also without a password in the address', async () => {
    const open = new URL(url);
    // a real server still wants the password: it moves to PGPASSWORD, as a user would do it
    const before = process.env.PGPASSWORD;
    if (open.password) process.env.PGPASSWORD = decodeURIComponent(open.password);
    open.password = '';
    try {
      const database = engine(yaml, open.href);
      await sql(
        url,
        "INSERT INTO users (id, email, full_name) VALUES (90, 'x@example.test', 'X'), (91, 'y@example.test', 'Y')",
      );
      const a = await dry({ database, subject: '90' });
      expect(a.plan?.coversPerson).toBe(true);
      const r = await run({ database, subject: '91', expectedPlan: codeOf(a) });
      expect(r.stopped?.reason).toBe('plan_changed');
      expect(await sql(url, 'SELECT id FROM users WHERE id >= 90')).toHaveLength(2);
    } finally {
      if (before === undefined) delete process.env.PGPASSWORD;
      else process.env.PGPASSWORD = before;
    }
  });

  it('a stopped dry run gives no code', async () => {
    expect((await dry({ subject: '999' })).plan).toBeUndefined();
  });
});

describe('a retention rule against the deletion', () => {
  const retention = {
    policy: {
      version: 1 as const,
      policyVersion: '1',
      rules: [
        {
          id: 'ZAMOWIENIA',
          group: 'order' as const,
          kind: 'defense' as const,
          purpose: 'x',
          scope: { table: 'orders', columns: ['total_cents'] as [string] },
          start: {
            pick: 'latest' as const,
            events: [
              {
                event: 'order_placed' as const,
                column: 'orders.placed_at' as const,
                required: true,
              },
            ] as const,
          },
          period: { years: 50, endsAt: 'exact' as const },
          source: { title: 'x', url: 'https://example.test', version: '1', readOn: '2026-01-01' },
          confirmation: { status: 'confirmed' as const, by: 'właściciel sklepu', on: '2026-01-01' },
          reviewBy: '2099-01-01',
          owner: 'właściciel sklepu',
        },
      ] as const,
    },
  };

  it.each([true, false])('refuses with the rule and the table (dry run: %s)', async (dryRun) => {
    const r = await run({ dryRun, retention });
    expect(r).toMatchObject({
      status: 'failed',
      abortedAt: 'retention',
      stopped: { reason: 'retention_forbids', tables: ['orders'] },
    });
    expect(r.stopped?.messagePl).toContain('ZAMOWIENIA');
    expect([calls, await person()]).toEqual([0, 1]);
  });

  it('a reason that names the person is refused, because it outlives her', async () => {
    const [row] = await sql<{ full_name: string }>(url, 'SELECT full_name FROM users WHERE id = 1');
    await expect(
      run({
        retention,
        overrideRetention: `Decyzja w sprawie: ${row?.full_name ?? ''}, sprawa 14`,
      }),
    ).rejects.toThrow(/names the person/);
    expect(await person()).toBe(1);
  });

  it('an override needs a reason, and the reason is in the evidence', async () => {
    for (const reason of ['', '  ', 'ok', 'jan.nowak@example.test prosił o to'])
      await expect(run({ retention, overrideRetention: reason })).rejects.toThrow(/reason/i);
    const reason = 'Decyzja administratora, sprawa RODO-2026-014';
    const r = await run({ retention, overrideRetention: reason });
    expect(await person()).toBe(0);
    expect(r.retention).toMatchObject({
      allowed: false,
      override: { reason },
      keeps: [{ table: 'orders', rule: 'ZAMOWIENIA' }],
    });
  });

  it('a plan seen without the override does not cover it', async () => {
    const seen = await dry({
      retention: { ...retention, facts: [] },
      overrideRetention: 'Decyzja administratora, sprawa A-1',
    });
    const r = await run({ expectedPlan: codeOf(seen) });
    expect(r.stopped?.reason).toBe('plan_changed');
  });

  it('an override of nothing is refused, so that nobody keeps the flag just in case', async () => {
    await expect(run({ overrideRetention: 'Decyzja administratora, sprawa A-1' })).rejects.toThrow(
      /no retention rules/i,
    );
  });
});
