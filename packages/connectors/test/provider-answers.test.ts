/**
 * What a provider answers, and what may be concluded from it. The servers are local stand-ins written
 * from the public documentation: they show how our code reacts, not how a provider behaves.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assessRequest,
  groupNextActions,
  createSaasConnectors,
  describeError,
  describeNextActionPl,
  type RequestAssessment,
  type SaasConnector,
  type SubjectIdentity,
} from '../src/index.js';

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
  headers: http.IncomingHttpHeaders;
}
type Reply = { status: number; body?: unknown; raw?: string; location?: string } | undefined;

const servers: http.Server[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const s of servers.splice(0)) s.close();
});

async function serve(answer: (c: Call) => Reply): Promise<{ base: string; calls: Call[] }> {
  const calls: Call[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const call = {
        method: req.method ?? '',
        path: decodeURIComponent(url.pathname),
        query: url.searchParams,
        body,
        headers: req.headers,
      };
      calls.push(call);
      const r = answer(call) ?? { status: 404, body: {} };
      res.writeHead(r.status, {
        'content-type': r.raw !== undefined ? 'text/html' : 'application/json',
        ...(r.location !== undefined ? { location: r.location } : {}),
      });
      res.end(r.raw ?? (r.body === undefined ? '' : JSON.stringify(r.body)));
    });
  });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls };
}

/** Auth0 and Mailchimp have no `apiBase`: their https hosts lead to the local server. */
const reroute = (base: string): void => {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (u: string, o?: RequestInit) =>
    real(u.replace(/^https:\/\/[^/]+/, base), o),
  );
};

const quick = { http: { sleep: () => Promise.resolve(), retry: { maxAttempts: 3 } } };
async function connect(
  entry: Record<string, unknown>,
  env: Record<string, string>,
): Promise<SaasConnector> {
  const [c] = await createSaasConnectors([entry], env, quick);
  if (!c) throw new Error('no connector');
  return c;
}

/** What the request looks like after this connector alone, with the usual standing approvals. */
/** What the shop decided once about data that stays. */
const KEPT = ['invoice', 'payment', 'payment_method', 'subscription', 'order'];
/**
 * Places where data of hers can stay and the program cannot look. Every result names them, and
 * each needs a decision of the shop (or a person who looked) before a request can be closed.
 */
const BEYOND = [
  'guest_payment',
  'legacy_source',
  ...['log', 'session', 'organization_member'],
  ...['archived_contact', 'campaign_report', 'ecommerce_customer'],
];

async function judge(
  c: SaasConnector,
  identity: SubjectIdentity,
  /** The standing decisions of the shop. Leave places out to see what they keep open. */
  approved: readonly string[] = [...KEPT, ...BEYOND],
): Promise<{ request: RequestAssessment; error?: ReturnType<typeof describeError> }> {
  const approvals = approved.map((resource) => ({
    connector: c.name,
    resource,
    reference: 'ROPA-7',
    approvedBy: 'właściciel sklepu',
    approvedOn: '2026-01-01',
  }));
  const base = { connector: c.name, type: c.type };
  try {
    const { status, coverage } = await c.erase(identity, 'delete', { dryRun: false });
    const connector = { ...base, status, ...(coverage ? { coverage } : {}) };
    return {
      request: assessRequest({ dryRun: false, connectors: [connector] }, { approvals }),
    };
  } catch (e) {
    const error = describeError(e);
    const connector = { ...base, status: 'failed' as const, error };
    return { request: assessRequest({ dryRun: false, connectors: [connector] }), error };
  }
}
const stateOf = (r: RequestAssessment, resource: string) =>
  r.resources.filter((x) => x.resource === resource);

// ------------------------------------------------------------------ Stripe

interface Customer {
  id: string;
  email: string | null;
  name?: string | null;
  livemode?: boolean;
  [field: string]: unknown;
}
const LIVE = 'sk_live_abcdefghij1234';
const TEST = 'sk_test_abcdefghij1234';

async function stripe(
  o: {
    customers?: Customer[];
    lists?: Record<string, Record<string, unknown>[]>;
    /** Cards, bank accounts and sources saved the older way. */
    sources?: { id: string; object: string; customer: string }[];
    key?: string;
    over?: (c: Call) => Reply;
  } = {},
) {
  const live = (o.key ?? LIVE) === LIVE;
  const customers = o.customers ?? [{ id: 'cus_1', email: 'anna@x.pl', name: 'Anna' }];
  const cards = [{ id: 'pm_1', customer: 'cus_1' as string | null }];
  const list = (data: unknown[]): Reply => ({
    status: 200,
    body: { object: 'list', data, has_more: false },
  });
  const shown = (c: Customer) => ({ livemode: live, ...c });
  const server = await serve((c) => {
    const special = o.over?.(c);
    if (special) return special;
    if (c.path === '/v1/customers') {
      const email = c.query.get('email');
      return list(customers.filter((x) => email === null || x.email === email).map(shown));
    }
    const listed = /^\/v1\/(subscriptions|charges|payment_intents|invoices)$/.exec(c.path)?.[1];
    if (listed !== undefined)
      return list((o.lists?.[listed] ?? []).filter((x) => x.customer === c.query.get('customer')));
    const detached = /^\/v1\/payment_methods\/(\w+)\/detach$/.exec(c.path)?.[1];
    if (detached !== undefined) {
      const card = cards.find((x) => x.id === detached);
      if (card) card.customer = null;
      return { status: 200, body: card };
    }
    const [, id, below] = /^\/v1\/customers\/(\w+)(?:\/(\w+))?$/.exec(c.path) ?? [];
    if (below === 'payment_methods') return list(cards.filter((x) => x.customer === id));
    if (below === 'tax_ids') return list([]);
    if (below === 'sources') return list((o.sources ?? []).filter((x) => x.customer === id));
    const customer = customers.find((x) => x.id === id);
    if (!customer) return { status: 404, body: { error: { code: 'resource_missing' } } };
    if (c.method === 'POST')
      for (const f of ['name', 'email', 'phone', 'description', 'address', 'shipping'])
        customer[f] = null;
    return { status: 200, body: shown(customer) };
  });
  const connector = await connect(
    {
      type: 'stripe',
      apiKey: 'env:SK',
      apiBase: server.base,
      allowLiveMode: true,
      identity: { customerId: { column: 'sc' }, email: { column: 'email' } },
    },
    { SK: o.key ?? LIVE },
  );
  return {
    connector,
    customers,
    cards,
    calls: server.calls,
    writes: () => server.calls.filter((c) => c.method !== 'GET').map((c) => c.path),
  };
}
const ANNA = { customerId: 'cus_1', email: 'anna@x.pl' };

describe('Stripe: the other places of one person', () => {
  it('honest use: one customer, nothing else, the request can be closed', async () => {
    const s = await stripe();
    expect(await s.connector.precheck?.(ANNA)).toEqual([]);
    const { request } = await judge(s.connector, ANNA);
    expect(request.decision).toBe('closable');
    expect(s.customers[0]).toMatchObject({ name: null, email: null });
    expect(s.cards[0]?.customer).toBeNull();
  });

  const OLD = [
    { id: 'card_1', object: 'card', customer: 'cus_1' },
    { id: 'ba_1', object: 'bank_account', customer: 'cus_1' },
  ];
  /** Approved once by the shop: everything that a standing approval can settle. */
  const ONCE = [...KEPT, 'guest_payment'];

  it('no card or bank account saved the older way: the list was read, nothing is asked of a person', async () => {
    const s = await stripe();
    const { request } = await judge(s.connector, ANNA, ONCE);
    expect(s.calls.filter((c) => c.path === '/v1/customers/cus_1/sources')).toHaveLength(1);
    expect(stateOf(request, 'legacy_source')).toMatchObject([{ state: 'no_match', count: 0 }]);
    expect(request.decision).toBe('closable');
  });

  it('a card and a bank account saved the older way: a step for a person with the number, and no approval closes it', async () => {
    const s = await stripe({ sources: OLD });
    for (const approved of [ONCE, [...ONCE, 'legacy_source']]) {
      const { request } = await judge(s.connector, ANNA, approved);
      expect(stateOf(request, 'legacy_source')).toMatchObject([
        { state: 'manual_required', reason: 'erase_not_proven', count: 2 },
      ]);
      expect(request.decision).toBe('open');
      expect(request.nextActions).toMatchObject([
        { code: 'do_manual_step', resource: 'legacy_source' },
      ]);
    }
    // Only read: nothing of the list was removed.
    expect(s.calls.filter((c) => c.method !== 'GET' && c.path.includes('/sources'))).toEqual([]);
  });

  it('a key that may not read that list: the place stays one that nobody looked into', async () => {
    const s = await stripe({
      over: (c) =>
        c.path.endsWith('/sources')
          ? { status: 403, body: { error: { type: 'invalid_request_error' } } }
          : undefined,
    });
    const { request } = await judge(s.connector, ANNA, ONCE);
    expect(stateOf(request, 'legacy_source')).toMatchObject([
      { state: 'unknown', reason: 'not_covered', cause: 'out_of_reach', count: null },
    ]);
    expect(request.decision).toBe('open');
    expect(request.nextActions.map((a) => a.resource)).toEqual(['legacy_source']);
  });

  it.each([
    ['is not a list', { object: 'customer', id: 'cus_1' }],
    [
      'holds a row of somebody else',
      { object: 'list', has_more: false, data: [{ id: 'card_9', customer: 'cus_9' }] },
    ],
  ])(
    'an answer for that list that %s stops the run before anything is changed',
    async (_n, body) => {
      const s = await stripe({
        over: (c) => (c.path.endsWith('/sources') ? { status: 200, body } : undefined),
      });
      await expect(s.connector.erase(ANNA, 'delete', { dryRun: false })).rejects.toThrow(
        /unexpected response/,
      );
      expect(s.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    },
  );

  it('more of them than the program reads: a step for a person, without a number', async () => {
    const s = await stripe({
      over: (c) =>
        c.path.endsWith('/sources')
          ? {
              status: 200,
              body: { object: 'list', has_more: true, data: [{ id: 'card_x', customer: 'cus_1' }] },
            }
          : undefined,
    });
    const { request } = await judge(s.connector, ANNA, ONCE);
    expect(stateOf(request, 'legacy_source')).toMatchObject([
      { state: 'manual_required', count: null },
    ]);
  });

  it('nobody with that number: nothing hangs on a customer who is not there, and it is said', async () => {
    const s = await stripe({ customers: [] });
    const { request } = await judge(s.connector, { customerId: 'cus_9' });
    for (const r of [
      'payment_method',
      'tax_id',
      'invoice',
      'subscription',
      'payment',
      'legacy_source',
    ])
      expect(stateOf(request, r), r).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it.each([
    ['the config maps the e-mail too', ANNA],
    ['only the id is known: the address comes from Stripe itself', { customerId: 'cus_1' }],
  ])('a second customer with the same e-mail is named and left alone: %s', async (_n, identity) => {
    const second = { id: 'cus_OLD', email: 'anna@x.pl', name: 'Anna Nowak' };
    const s = await stripe({ customers: [{ id: 'cus_1', email: 'anna@x.pl' }, second] });
    const { request } = await judge(s.connector, identity);
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'other_customer')).toMatchObject([
      { state: 'unknown', cause: 'other_records', count: 1 },
    ]);
    expect(second.name).toBe('Anna Nowak');
    expect(request.nextActions.map((a) => describeNextActionPl(a)).join(' ')).toContain(
      'inne wpisy z adresem e-mail',
    );
  });

  it('an address in other letters is found as well', async () => {
    const s = await stripe({
      customers: [
        { id: 'cus_1', email: 'Anna@x.pl' },
        { id: 'cus_OLD', email: 'anna@x.pl' },
      ],
    });
    const { request } = await judge(s.connector, { ...ANNA, email: 'Anna@x.pl' });
    expect(stateOf(request, 'other_customer')).toMatchObject([{ count: 1 }]);
  });

  it('several customers for one e-mail and no id: asks, changes nobody', async () => {
    const two = () => [
      { id: 'cus_1', email: 'anna@x.pl', name: 'Anna' },
      { id: 'cus_2', email: 'anna@x.pl', name: 'Adam' },
      { id: 'cus_3', email: 'ewa@x.pl', name: 'Ewa' },
    ];
    const s = await stripe({ customers: two() });
    const email = { email: 'anna@x.pl' };
    const [block] = (await s.connector.precheck?.(email)) ?? [];
    expect(block).toMatchObject({ code: 'several_records' });
    expect(block?.messagePl).toContain('otherCustomerIds');
    expect(JSON.stringify(block)).not.toMatch(/anna@|cus_/);
    const { request } = await judge(s.connector, email);
    expect(request.decision).toBe('open');
    expect(s.writes()).toEqual([]);

    // The other direction: a person says whose they are, and the run does all of it.
    const both = await stripe({ customers: two() });
    const named = { ...email, otherCustomerIds: 'cus_1, cus_2' };
    expect(await both.connector.precheck?.(named)).toEqual([]);
    await judge(both.connector, named);
    expect(both.customers.map((c) => c.name)).toEqual([null, null, 'Ewa']);
    // Somebody else cannot be reached this way.
    const wrong = await judge(both.connector, { ...ANNA, otherCustomerIds: 'cus_3' });
    expect(wrong.error).toMatchObject({ code: 'SAFETY' });
    expect(both.customers[2]?.name).toBe('Ewa');
  });

  it('an active subscription stops the run before the database, and is named', async () => {
    const s = await stripe({
      lists: {
        subscriptions: [
          { id: 'sub_1', customer: 'cus_1', status: 'active' },
          { id: 'sub_2', customer: 'cus_1', status: 'a status from next year' },
          { id: 'sub_0', customer: 'cus_1', status: 'canceled' },
          { id: 'sub_9', customer: 'cus_9', status: 'active' },
        ],
      },
    });
    const blocks = await s.connector.precheck?.(ANNA);
    expect(blocks).toMatchObject([{ code: 'active_subscription' }]);
    expect(blocks?.[0]?.messagePl).toContain('(2)');
    expect(s.writes()).toEqual([]);
    const { request } = await judge(s.connector, ANNA);
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'subscription')).toMatchObject([
      { state: 'unknown', cause: 'active_subscription', count: 2 },
      { state: 'retained', count: 1 },
    ]);
  });

  it('an ended subscription and payments are counted and kept, and do not stop anything', async () => {
    const s = await stripe({
      lists: {
        subscriptions: [{ id: 'sub_0', customer: 'cus_1', status: 'canceled' }],
        payment_intents: [{ id: 'pi_1', customer: 'cus_1' }],
        charges: [
          { id: 'ch_1', customer: 'cus_1', payment_intent: 'pi_1' },
          { id: 'ch_2', customer: 'cus_1', payment_intent: null },
        ],
      },
    });
    expect(await s.connector.precheck?.(ANNA)).toEqual([]);
    const { request } = await judge(s.connector, ANNA);
    expect(stateOf(request, 'payment')).toMatchObject([{ state: 'retained', count: 2 }]);
    expect(request.decision).toBe('closable');
  });

  it('a key that may not read subscriptions and payments leaves them open', async () => {
    const s = await stripe({
      over: (c) =>
        /subscriptions|charges/.test(c.path)
          ? { status: 403, body: { error: { type: 'invalid_request_error' } } }
          : undefined,
    });
    const { request } = await judge(s.connector, ANNA);
    expect(request.decision).toBe('open');
    for (const resource of ['subscription', 'payment'])
      expect(stateOf(request, resource)).toMatchObject([{ cause: 'provider_no_access' }]);
  });

  it('payments of guests are out of reach: open until somebody answers for them', async () => {
    const s = await stripe();
    const { coverage } = await s.connector.erase(ANNA, 'delete', { dryRun: true });
    expect(coverage).toContainEqual({
      resource: 'guest_payment',
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'out_of_reach',
    });
  });
});

describe('Stripe: test key and real data', () => {
  it('a test key never closes a request, and says why', async () => {
    const s = await stripe({ key: TEST });
    expect(await s.connector.precheck?.(ANNA)).toEqual([]); // test data throughout: may run
    const { request } = await judge(s.connector, ANNA);
    expect(request.decision).toBe('open');
    expect(request.nextActions.map((a) => describeNextActionPl(a)).join(' ')).toContain(
      'trybie testowym',
    );
  });

  it('a test key that does not know the customer of the row stops the run', async () => {
    const s = await stripe({ key: TEST, customers: [] });
    expect(await s.connector.precheck?.(ANNA)).toMatchObject([{ code: 'wrong_mode' }]);
    // A live key that does not find the customer: deleted or never there, as before.
    const live = await stripe({ customers: [] });
    expect(await live.connector.precheck?.(ANNA)).toEqual([]);
    expect((await judge(live.connector, ANNA)).request.decision).toBe('closable');
  });

  it.each([
    [TEST, true],
    [LIVE, false],
  ])('%s and a record of the other mode: stops, writes nothing', async (key, livemode) => {
    const s = await stripe({ key, customers: [{ id: 'cus_1', email: 'anna@x.pl', livemode }] });
    expect(await s.connector.precheck?.(ANNA)).toMatchObject([{ code: 'wrong_mode' }]);
    expect((await judge(s.connector, ANNA)).error).toMatchObject({ code: 'SAFETY' });
    expect(s.writes()).toEqual([]);
  });

  it('Stripe says itself that the id is of the other mode', async () => {
    const message = 'No such customer; a similar object exists in test mode, but a live mode key…';
    const s = await stripe({
      over: (c) =>
        c.path === '/v1/customers/cus_1'
          ? { status: 404, body: { error: { code: 'resource_missing', message } } }
          : undefined,
    });
    expect(await s.connector.precheck?.(ANNA)).toMatchObject([{ code: 'wrong_mode' }]);
  });
});

// ------------------------------------------------------------------ answers to a write

const ANSWERS: [string, Reply][] = [
  ['an error in a 200', { status: 200, body: { error: { type: 'api_error' } } }],
  ['a page', { status: 200, raw: '<html>Portal</html>' }],
  ['nothing', { status: 200 }],
  ['an empty object', { status: 200, body: {} }],
  ['a redirect to a login page', { status: 302, location: '/login' }],
];
const unknownOutcome = async (c: SaasConnector, identity: SubjectIdentity): Promise<void> => {
  const { request, error } = await judge(c, identity);
  expect(error).toMatchObject({ outcome: 'unknown' });
  expect(request.decision).toBe('open');
  expect(request.resources).toMatchObject([{ state: 'unknown', cause: 'answer_lost' }]);
};

describe('a 2xx answer counts only when it proves the change', () => {
  const login = (c: Call): Reply =>
    c.path === '/login' ? { status: 200, raw: '<html>Zaloguj</html>' } : undefined;

  it.each(ANSWERS)('Stripe customer: %s', async (_n, reply) => {
    const s = await stripe({
      over: (c) =>
        login(c) ?? (c.path === '/v1/customers/cus_1' && c.method === 'POST' ? reply : undefined),
    });
    await unknownOutcome(s.connector, ANNA);
    expect(s.writes().filter((p) => p === '/v1/customers/cus_1')).toHaveLength(1);
    expect(s.calls.map((c) => c.path)).not.toContain('/login');
  });

  it('Stripe customer: the same customer, still with a name', async () => {
    const s = await stripe({
      over: (c) =>
        c.method === 'POST' && c.path === '/v1/customers/cus_1'
          ? { status: 200, body: { id: 'cus_1', email: 'anna@x.pl', name: 'Anna' } }
          : undefined,
    });
    await unknownOutcome(s.connector, ANNA);
  });

  it('Stripe card: the answer says that it is still attached', async () => {
    const s = await stripe({
      over: (c) =>
        c.path.endsWith('/detach')
          ? { status: 200, body: { id: 'pm_1', customer: 'cus_1' } }
          : undefined,
    });
    await unknownOutcome(s.connector, ANNA);
  });

  it.each(ANSWERS)('Mailchimp: %s', async (_n, reply) => {
    await unknownOutcome((await mailchimp({ write: () => reply })).connector, MAIL);
  });
  it.each(ANSWERS)('Auth0: %s', async (_n, reply) => {
    await unknownOutcome((await auth0({ write: () => reply })).connector, { userId: 'auth0|1' });
  });
  it.each([
    ...ANSWERS,
    ['PayU error', { status: 200, body: { status: { statusCode: 'ERROR_INTERNAL' } } }] as const,
  ])('PayU: %s', async (_n, reply) => {
    await unknownOutcome((await payu({ write: () => reply })).connector, CARD);
  });
});

describe('a secret and the data of a person stay with the provider', () => {
  it('a redirect to another host gets nothing', async () => {
    const other = await serve(() => ({
      status: 200,
      body: { id: 'cus_1', access_token: 'x.y.z' },
    }));
    const s = await stripe({
      over: (c) =>
        c.method === 'POST' ? { status: 307, location: other.base + c.path } : undefined,
    });
    await unknownOutcome(s.connector, ANNA);
    const a = await auth0({
      token: () => ({ status: 307, location: `${other.base}/collect` }),
    });
    const { error } = await judge(a.connector, { userId: 'auth0|1' });
    expect(error).toMatchObject({ code: 'redirect_refused', attempts: 1 });
    expect(other.calls).toEqual([]);
  });

  it.each(['cus_1', 'cus_TAJNY1', LIVE, '48600100200'])(
    'an error code that is the id or the key is dropped: %s',
    async (code) => {
      const s = await stripe({
        over: (c) => (c.method === 'POST' ? { status: 400, body: { error: { code } } } : undefined),
      });
      const { error } = await judge(s.connector, ANNA);
      expect(error).not.toHaveProperty('code');
    },
  );

  it('so is a code that repeats what we sent, whatever it looks like', async () => {
    const id = 'samlp.anna.nowak';
    const a = await auth0({
      users: [id],
      write: () => ({ status: 400, body: { errorCode: `unknown:${id}` } }),
    });
    const { error } = await judge(a.connector, { userId: id });
    expect(error?.status).toBe(400);
    expect(JSON.stringify(error)).not.toContain('nowak');
  });

  it('a real error code stays', async () => {
    const s = await stripe({
      over: (c) =>
        c.method === 'POST'
          ? { status: 400, body: { error: { code: 'parameter_unknown' } } }
          : undefined,
    });
    expect((await judge(s.connector, ANNA)).error?.code).toBe('parameter_unknown');
  });
});

// ------------------------------------------------------------------ Mailchimp, Auth0, PayU

const MAIL = { email: 'Anna@x.pl', name: 'Anna Nowak' };
const HASH = createHash('md5').update('anna@x.pl').digest('hex');
async function mailchimp(
  o: {
    members?: string[];
    write?: () => Reply;
    lists?: (c: Call) => Reply;
    over?: (c: Call) => Reply;
  } = {},
) {
  const members = new Set(o.members ?? ['a1b2c3d4e5']);
  /** The error document of the errors page, with the title that page gives for 404. */
  const gone: Reply = {
    status: 404,
    body: {
      type: 'https://mailchimp.com/developer/marketing/docs/errors/',
      title: 'Resource Not Found',
      status: 404,
      detail: 'The requested resource could not be found.',
      instance: '00000000-0000-4000-8000-000000000000',
    },
  };
  const all = ['a1b2c3d4e5', 'f6f7f8f9f0', '0011223344'];
  const server = await serve((c) => {
    const special = o.over?.(c);
    if (special) return special;
    if (c.path === '/3.0/lists') {
      const from = Number(c.query.get('offset'));
      // Two per page, although more were asked for.
      return (
        o.lists?.(c) ?? {
          status: 200,
          body: { lists: all.slice(from, from + 2).map((id) => ({ id })), total_items: 3 },
        }
      );
    }
    const [, list = '', hash, action] =
      /^\/3\.0\/lists\/(\w+)(?:\/members\/(\w+)(\/actions\/delete-permanent)?)?$/.exec(c.path) ??
      [];
    if (hash === undefined) return all.includes(list) ? { status: 200, body: { id: list } } : gone;
    if (hash !== HASH || !members.has(list)) return gone;
    const merge_fields = { FNAME: 'Anna', LNAME: 'Nowak' };
    if (action === undefined)
      return { status: 200, body: { id: hash, status: 'subscribed', merge_fields } };
    if (o.write) return o.write();
    members.delete(list);
    return { status: 204 };
  });
  reroute(server.base);
  const connector = await connect(
    {
      type: 'mailchimp',
      apiKey: 'env:MC',
      listIds: ['a1b2c3d4e5'],
      identity: { email: { column: 'email' } },
    },
    { MC: `${'0123456789abcdef'.repeat(2)}-us21` },
  );
  return { connector, members, calls: server.calls };
}

describe('Mailchimp: audiences that are not in the config', () => {
  it('honest use: the person is in none of them', async () => {
    const m = await mailchimp();
    const { request } = await judge(m.connector, MAIL);
    expect(request.decision).toBe('closable');
    expect(m.members.size).toBe(0);
  });

  it('what only the panel shows is named every time and keeps the request open', async () => {
    const { request } = await judge((await mailchimp()).connector, MAIL, KEPT);
    expect(request.decision).toBe('open');
    const places = ['archived_contact', 'campaign_report', 'ecommerce_customer'];
    for (const r of places)
      expect(stateOf(request, r), r).toMatchObject([
        { state: 'unknown', reason: 'not_covered', cause: 'out_of_reach' },
      ]);
    expect(request.nextActions.map((a) => a.resource)).toEqual(places);
    // a person reads one line for the three
    expect(groupNextActions(request.nextActions).map((a) => a.resource)).toEqual([
      places.join(', '),
    ]);
  });

  it('the person is still in one on the second page: named, not changed', async () => {
    const m = await mailchimp({ members: ['a1b2c3d4e5', '0011223344'] });
    const { request } = await judge(m.connector, MAIL);
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'other_audience')).toMatchObject([
      { cause: 'other_records', count: 1 },
    ]);
    expect([...m.members]).toEqual(['0011223344']);
  });

  it.each<[string, Reply]>([
    ['no right', { status: 403, body: {} }],
    ['a list that never fills up', { status: 200, body: { lists: [], total_items: 9 } }],
    ['another shape', { status: 200, body: { ok: true } }],
  ])('the audiences cannot be read (%s): open', async (_n, reply) => {
    const { request } = await judge((await mailchimp({ lists: () => reply })).connector, MAIL);
    expect(request.decision).toBe('open');
  });
});

async function auth0(
  o: {
    write?: () => Reply;
    token?: () => Reply;
    users?: string[];
    byEmail?: (email: string | null) => unknown[];
  } = {},
) {
  const users = new Set(o.users ?? ['auth0|1']);
  const server = await serve((c) => {
    if (c.path === '/oauth/token')
      return o.token?.() ?? { status: 200, body: { access_token: 'x.y.z', expires_in: 86_400 } };
    if (c.path === '/api/v2/users-by-email')
      return {
        status: 200,
        body:
          o.byEmail?.(c.query.get('email')) ??
          (c.query.get('email') === 'anna@x.pl'
            ? [...users].map((user_id) => ({ user_id, email: 'anna@x.pl' }))
            : []),
      };
    const id = c.path.replace('/api/v2/users/', '');
    if (!users.has(id)) return { status: 404, body: { errorCode: 'inexistent_user' } };
    if (c.method !== 'DELETE') return { status: 200, body: { user_id: id, email: 'anna@x.pl' } };
    if (o.write) return o.write();
    users.delete(id);
    return { status: 204 };
  });
  reroute(server.base);
  const connector = await connect(
    {
      type: 'auth0',
      domain: 'sklep.eu.auth0.com',
      credentials: { clientId: 'env:AUTH0_ID', clientSecret: 'env:SECRET' },
      identity: { userId: { column: 'a0' }, email: { column: 'email' } },
    },
    { AUTH0_ID: 'abcdefghijklmnop1234', SECRET: 'synthetic-secret' },
  );
  return { connector, users };
}

describe('Auth0: a second account of the same person', () => {
  it('honest use: one account, and the request can be closed', async () => {
    const a = await auth0();
    const { request } = await judge(a.connector, { userId: 'auth0|1', email: 'anna@x.pl' });
    expect(request.decision).toBe('closable');
    expect(a.users.size).toBe(0);
  });

  it('logs, sessions and memberships are named every time and keep the request open', async () => {
    const a = await auth0();
    const { request } = await judge(a.connector, { userId: 'auth0|1', email: 'anna@x.pl' }, KEPT);
    expect(a.users.size).toBe(0);
    expect(request.decision).toBe('open');
    const places = ['log', 'session', 'organization_member'];
    expect(request.nextActions.map((a) => a.resource)).toEqual(places);
    expect(groupNextActions(request.nextActions)).toEqual([
      {
        code: 'check_table',
        connector: 'auth0',
        resource: places.join(', '),
        cause: 'out_of_reach',
      },
    ]);
  });

  it('an id that Auth0 does not know: no session and no membership, the logs stay a question', async () => {
    const a = await auth0({ users: [] });
    const { request } = await judge(a.connector, { userId: 'auth0|9' }, KEPT);
    for (const r of ['session', 'organization_member'])
      expect(stateOf(request, r), r).toMatchObject([{ state: 'no_match', count: 0 }]);
    // without an address nobody looked for other accounts: that question was there before
    expect(request.nextActions.map((a) => a.resource)).toEqual(['other_user', 'log']);
  });

  it('the Google account is named and left alone', async () => {
    const a = await auth0({ users: ['auth0|1', 'google-oauth2|9'] });
    const { request } = await judge(a.connector, { userId: 'auth0|1' });
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'other_user')).toMatchObject([{ cause: 'other_records', count: 1 }]);
    expect([...a.users]).toEqual(['google-oauth2|9']);
  });

  it('e-mail only and two accounts: asks before the database', async () => {
    const a = await auth0({ users: ['auth0|1', 'google-oauth2|9'] });
    const blocks = await a.connector.precheck?.({ email: 'anna@x.pl' });
    expect(blocks).toMatchObject([{ code: 'several_records' }]);
    await judge(a.connector, { email: 'anna@x.pl' });
    expect(a.users.size).toBe(2);
  });
});

const CARD = { email: 'anna@x.pl', extCustomerId: '1' };
async function payu(
  o: { write?: () => Reply; environment?: string; methods?: Record<string, unknown> } = {},
) {
  const cards = new Set(['TOK_1', 'TOK_2']);
  const server = await serve((c) => {
    if (c.path.endsWith('/authorize')) return { status: 200, body: { access_token: 't' } };
    if (c.path.endsWith('/paymethods'))
      return {
        status: 200,
        body: {
          cardTokens: [...cards].map((value) => ({ value })),
          blikTokens: [],
          status: { statusCode: 'SUCCESS' },
          ...o.methods,
        },
      };
    if (c.method !== 'DELETE') return undefined;
    if (o.write) return o.write();
    cards.delete(c.path.replace('/api/v2_1/tokens/', ''));
    return { status: 204 };
  });
  const connector = await connect(
    {
      type: 'payu',
      clientId: 'env:ID',
      clientSecret: 'env:SECRET',
      environment: o.environment ?? 'production',
      apiBase: server.base,
      identity: { email: { column: 'email' }, extCustomerId: { column: 'id' } },
    },
    { ID: '300746', SECRET: 'synthetic-secret' },
  );
  return { connector, cards };
}

describe('PayU', () => {
  it('honest use: the cards are gone and the request can be closed', async () => {
    const p = await payu();
    expect((await judge(p.connector, CARD)).request.decision).toBe('closable');
    expect(p.cards.size).toBe(0);
  });
  it('the sandbox, which is the default, knows no real cards: open', async () => {
    const { request } = await judge((await payu({ environment: 'sandbox' })).connector, CARD);
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'live_data')).toMatchObject([{ cause: 'test_mode' }]);
  });
});

// ------------------------------------------------------------------ an answer that was not asked for

describe('a row that was not asked for is never changed', () => {
  const HER = { email: 'anna@x.pl', name: 'Anna Nowak' };

  it('Stripe: a customer with another address and her name stays as it is, and the request is open', async () => {
    const other = { id: 'cus_7', email: 'bogna@x.pl', name: 'Anna Nowak' };
    const s = await stripe({
      customers: [other],
      over: (c) =>
        c.path === '/v1/customers'
          ? { status: 200, body: { object: 'list', data: [other], has_more: false } }
          : undefined,
    });
    const { request, error } = await judge(s.connector, HER);
    expect(request.decision).toBe('open');
    expect(error?.message).toContain('nie wiadomo, sprawdź ręcznie');
    expect(s.writes()).toEqual([]);
    expect(other).toMatchObject({ email: 'bogna@x.pl', name: 'Anna Nowak' });
  });

  it('Stripe: a customer with her address, in other letters too, is still found', async () => {
    const hers = { id: 'cus_1', email: 'Anna@X.pl', name: 'Anna Nowak' };
    const s = await stripe({ customers: [hers] });
    const { error } = await judge(s.connector, { email: 'Anna@X.pl', name: 'Anna Nowak' });
    expect(error).toBeUndefined();
    expect(s.writes()).toContain('/v1/customers/cus_1');
    expect(hers.name).toBeNull();
  });

  it('Auth0: an account with another address and her name stays, and the request is open', async () => {
    const a = await auth0({
      users: ['auth0|7'],
      byEmail: () => [{ user_id: 'auth0|7', email: 'bogna@x.pl', name: 'Anna Nowak' }],
    });
    const { request } = await judge(a.connector, HER);
    expect(request.decision).toBe('open');
    expect([...a.users]).toEqual(['auth0|7']);
  });

  it('Auth0: an account without any address in the answer is not hers either', async () => {
    const a = await auth0({ byEmail: () => [{ user_id: 'auth0|1', name: 'Anna Nowak' }] });
    const { request } = await judge(a.connector, HER);
    expect(request.decision).toBe('open');
    expect(a.users.size).toBe(1);
  });
});

describe('Stripe: a list of invoices, subscriptions or payments in another form', () => {
  const active = { subscriptions: [{ id: 'sub_1', customer: 'cus_1', status: 'active' }] };

  it.each([
    [
      'an error beside an empty list',
      { object: 'list', data: [], has_more: false, error: { type: 'api_error' } },
    ],
    ['a list that does not say that it is one', { data: [], has_more: false }],
  ])('%s hides no active subscription: open, nobody changed', async (_n, body) => {
    const s = await stripe({
      lists: active,
      over: (c) => (c.path === '/v1/subscriptions' ? { status: 200, body } : undefined),
    });
    const { request } = await judge(s.connector, ANNA);
    expect(request.decision).toBe('open');
    expect(s.writes()).toEqual([]);
    expect(s.customers[0]?.name).toBe('Anna');
  });

  it.each(['invoices', 'subscriptions', 'charges', 'payment_intents'])(
    'a row of another customer among her %s: open, nobody changed',
    async (which) => {
      const row = { id: 'x_9', customer: 'cus_OTHER', status: 'canceled' };
      const s = await stripe({
        over: (c) =>
          c.path === `/v1/${which}`
            ? { status: 200, body: { object: 'list', data: [row], has_more: false } }
            : undefined,
      });
      const { request } = await judge(s.connector, ANNA);
      expect(request.decision).toBe('open');
      expect(s.writes()).toEqual([]);
    },
  );
});

describe('Mailchimp: only its own 404 says that she is not on the audience', () => {
  it.each<[string, Reply]>([
    ['a page of a proxy', { status: 404, raw: '<html>Not Found</html>' }],
    ['an empty object', { status: 404, body: {} }],
    ['another message', { status: 404, body: { title: 'Not Found', status: 404 } }],
    ['the title of another error', { status: 404, body: { title: 'Forbidden', status: 403 } }],
  ])('%s: open, and she stays subscribed', async (_n, reply) => {
    const m = await mailchimp({
      over: (c) => (c.method === 'GET' && c.path.includes('/members/') ? reply : undefined),
    });
    const { request } = await judge(m.connector, MAIL);
    expect(request.decision).toBe('open');
    expect([...m.members]).toEqual(['a1b2c3d4e5']);
  });

  it('the documented 404 on every audience: she is on none, the request can be closed', async () => {
    const m = await mailchimp({ members: [] });
    expect((await judge(m.connector, MAIL)).request.decision).toBe('closable');
  });

  it.each([
    ['error', { lists: [], total_items: 0, error: 'backend unavailable' }],
    ['errors', { lists: [], total_items: 0, errors: [{ message: 'x' }] }],
    [
      'an error document',
      { lists: [], total_items: 0, title: 'Internal Server Error', status: 500 },
    ],
  ])('an empty list of audiences beside %s is not "no other audience"', async (_n, body) => {
    const m = await mailchimp({ lists: () => ({ status: 200, body }) });
    expect((await judge(m.connector, MAIL)).request.decision).toBe('open');
  });
});

describe('PayU: a 200 that carries an error is not "no cards"', () => {
  it.each([
    ['error', { cardTokens: [], error: 'INTERNAL' }],
    ['status: "error"', { cardTokens: [], status: 'error' }],
    ['success: false', { cardTokens: [], success: false }],
    ['a status that is not SUCCESS', { cardTokens: [], status: { statusCode: 'BUSINESS_ERROR' } }],
    ['a status without a code', { cardTokens: [], status: {} }],
    ['no status at all', { cardTokens: [], status: undefined }],
  ])('%s: open', async (_n, methods) => {
    const { request } = await judge((await payu({ methods })).connector, CARD);
    expect(request.decision).toBe('open');
  });

  it('the documented answer without cards: the request can be closed', async () => {
    const p = await payu({ methods: { cardTokens: [] } });
    expect((await judge(p.connector, CARD)).request.decision).toBe('closable');
  });
});

/**
 * The shape of what secure.snd.payu.com answered on 2026-12-27 for an invented customer of the public
 * point of sale from PayU's documentation. Values are shortened; nothing of a person was in it.
 */
describe('PayU: the answers of the real sandbox', () => {
  const SANDBOX = {
    cardTokens: [],
    blikTokens: undefined,
    payByLinks: [
      { value: 'blik', name: 'BLIK', status: 'ENABLED', minAmount: 1, maxAmount: 4999999 },
      { value: 'c', name: 'Płatność online kartą płatniczą', status: 'ENABLED', minAmount: 0 },
      { value: 'dp', name: 'Płacę później', status: 'DISABLED', minAmount: 10000 },
    ],
    status: { statusCode: 'SUCCESS' },
  };
  const DENIED = {
    status: 403,
    body: {
      status: {
        statusCode: 'ERROR_VALUE_INVALID',
        code: '8062',
        codeLiteral: 'INVALID_AUTH_FOR_THIS_ORDER',
        statusDesc: 'Permission denied for given action',
      },
    },
  };

  it('no cards and no blikTokens at all: nothing of either kind, the request can be closed', async () => {
    const { request } = await judge((await payu({ methods: SANDBOX })).connector, CARD);
    expect(request.decision).toBe('closable');
    expect(stateOf(request, 'blik_token')).toMatchObject([{ state: 'no_match', count: 0 }]);
    expect(stateOf(request, 'card_token')).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it('cards and no blikTokens: the cards go, and no BLIK token is reported', async () => {
    const p = await payu({
      methods: { blikTokens: undefined, payByLinks: SANDBOX.payByLinks },
    });
    const { request } = await judge(p.connector, CARD);
    expect(p.cards.size).toBe(0);
    expect(request.decision).toBe('closable');
    expect(stateOf(request, 'blik_token')).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it.each([
    ['null', null],
    ['a text', 'none'],
    ['an object', {}],
    ['a number', 0],
  ])('blikTokens that is %s is not "no BLIK tokens": open', async (_n, blikTokens) => {
    const { request } = await judge(
      (await payu({ methods: { ...SANDBOX, blikTokens } })).connector,
      CARD,
    );
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'blik_token')).toMatchObject([{ state: 'unknown' }]);
  });

  it.each([
    ['without the list of cards', { ...SANDBOX, cardTokens: null }],
    ['beside a status that is not SUCCESS', { ...SANDBOX, status: DENIED.body.status }],
    ['beside an error', { ...SANDBOX, error: 'INTERNAL' }],
  ])('no blikTokens %s says nothing about BLIK: open', async (_n, methods) => {
    const { request } = await judge((await payu({ methods })).connector, CARD);
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'blik_token')).toMatchObject([{ state: 'unknown' }]);
  });

  it('the 403 that the sandbox gives for a token that is not hers is a refusal, not a deletion', async () => {
    const p = await payu({ write: () => DENIED });
    const { request, error } = await judge(p.connector, CARD);
    expect(error).toMatchObject({ outcome: 'not_done' });
    expect(request.decision).toBe('open');
    expect(p.cards.size).toBe(2);
  });
});

// The answer of `paymethods` may hold more lists than the two the connector acts on. A token in a list
// that is not read would stay at PayU while the request closes.
describe('PayU: every list of tokens in the answer counts', () => {
  const WAYS = [{ value: 'blik', name: 'BLIK', status: 'ENABLED' }];
  const answer = (more: Record<string, unknown>) =>
    payu({ methods: { blikTokens: undefined, payByLinks: WAYS, ...more } });

  it('one stored bank token (pexTokens): a manual step, the request stays open, the token is not printed', async () => {
    const p = await answer({
      pexTokens: [{ value: 'TOKE_SECRETVALUE123', accountNumber: '5311...7744', status: 'ACTIVE' }],
    });
    const outcome = await p.connector.erase(CARD, 'delete', { dryRun: false });
    const { request } = await judge(
      (await answer({ pexTokens: [{ value: 'TOKE_SECRETVALUE123' }] })).connector,
      CARD,
    );
    expect(request.decision).toBe('open');
    expect(stateOf(request, 'pex_token')).toMatchObject([
      { state: 'manual_required', reason: 'not_supported_by_api', count: 1 },
    ]);
    expect(outcome.retained).toContainEqual(
      expect.objectContaining({ resource: 'pex_token', count: 1 }),
    );
    expect(outcome.note).toContain('zapisane tokeny bankowe tej osoby (1) usuwa człowiek');
    expect(JSON.stringify(outcome)).not.toContain('TOKE_');
    expect(JSON.stringify(outcome)).not.toContain('5311');
    // her cards went all the same
    expect(p.cards.size).toBe(0);
  });

  it('a list of tokens that no page names: open, named by its field, without a value', async () => {
    const p = await answer({
      walletTokens: [{ value: 'TOKW_SECRET1' }, { value: 'TOKW_SECRET2' }],
    });
    const outcome = await p.connector.erase(CARD, 'delete', { dryRun: false });
    expect(outcome.coverage).toContainEqual({
      ...{ resource: 'other_token', state: 'unknown' },
      ...{ reason: 'not_measured', count: 2 },
    });
    expect(outcome.note).toContain('pole walletTokens, pozycji: 2');
    expect(JSON.stringify(outcome)).not.toContain('TOKW_');
    const { request } = await judge(
      (await answer({ walletTokens: [{ value: 'TOKW_SECRET1' }] })).connector,
      CARD,
    );
    expect(request.decision).toBe('open');
  });

  it('a field of tokens with a name that is no name is not repeated', async () => {
    const p = await answer({ 'anna@example.test tokens': [{ value: 'X' }] });
    const outcome = await p.connector.erase(CARD, 'delete', { dryRun: false });
    expect(outcome.note).toContain('pole o nietypowej nazwie, pozycji: 1');
    expect(JSON.stringify(outcome)).not.toContain('example.test');
  });

  it.each([
    ['pexTokens', 'pex_token'],
    ['walletTokens', 'other_token'],
  ])('%s that is there and empty is nothing: the request can be closed', async (key, resource) => {
    const { request } = await judge((await answer({ [key]: [] })).connector, CARD);
    expect(request.decision).toBe('closable');
    // the answer was read, so the result says "none" instead of leaving the place out
    expect(stateOf(request, resource)).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it.each([
    ['pexTokens', 'pex_token'],
    ['walletTokens', 'other_token'],
  ])(
    '%s that is null is not "none": unknown, and the request stays open',
    async (key, resource) => {
      const { request } = await judge((await answer({ [key]: null })).connector, CARD);
      expect(request.decision).toBe('open');
      expect(stateOf(request, resource)).toMatchObject([{ state: 'unknown', count: null }]);
    },
  );

  it('the ways to pay that the shop offers are not hers: they open nothing', async () => {
    const { request } = await judge((await answer({})).connector, CARD);
    expect(request.decision).toBe('closable');
    expect(stateOf(request, 'other_token')).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it('a trial run counts the same and deletes nothing', async () => {
    const p = await answer({ pexTokens: [{ value: 'TOKE_1' }], walletTokens: [{ value: 'W' }] });
    const outcome = await p.connector.erase(CARD, 'delete', { dryRun: true });
    expect(outcome.coverage?.map((c) => c.resource)).toEqual(
      expect.arrayContaining(['pex_token', 'other_token']),
    );
    expect(p.cards.size).toBe(2);
  });
});
