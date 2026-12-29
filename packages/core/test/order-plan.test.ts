import { readFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ALLEGRO_ADAPTER_NOTE_PL,
  allegroReading,
  baseManualCard,
  createAllegroOrderReader,
  planOrder,
  renderBaseCardPl,
  toManualCard,
  type AllegroTransport,
} from '../src/orders/index.js';
import { withoutTrailingSlashes } from '../src/orders/allegro.js';
import { ORDER_CASES, type ExpectedCopy } from './order-cases.js';

const sortCopies = (copies: readonly ExpectedCopy[]): ExpectedCopy[] =>
  [...copies].sort((a, b) =>
    a.system === b.system
      ? (a.orderRef ?? '').localeCompare(b.orderRef ?? '')
      : a.system.localeCompare(b.system),
  );

describe('planOrder against ORDER_CASES', () => {
  for (const c of ORDER_CASES) {
    it(c.file, () => {
      const plan = planOrder(c.input);
      // accountId is compared only where a case states it; older cases name system, ref and state.
      const project = (
        copies: readonly (ExpectedCopy & { accountId?: string })[],
        accounts = false,
      ) =>
        copies.map((x) => ({
          system: x.system,
          ...(accounts && x.accountId !== undefined ? { accountId: x.accountId } : {}),
          orderRef: x.orderRef,
          state: x.state,
        }));
      const withAccounts = c.expect.copies.some((x) => x.accountId !== undefined);
      expect(sortCopies(project(plan.copies, withAccounts))).toEqual(sortCopies(c.expect.copies));
      expect(plan.distinctOrders).toBe(c.expect.distinctOrders);
      expect(plan.people).toBe(c.expect.people);
      expect([...plan.warnings].sort()).toEqual([...c.expect.warnings].sort());
      expect(plan.writes).toBe(0);
      expect(plan.stop).toBe(c.expect.stop);
    });
  }

  it('an order of another account with the same number does not override or change a copy', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1', 'b2'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const order = (account: string, status: string, linked: boolean) => ({
      system: 'base',
      accountId: account,
      at: 'x',
      outcome: 'found',
      orders: [
        {
          ref: '5001',
          sellerAccountId: account,
          status,
          ...(linked ? { linkedTo: [{ system: 'shop', ref: '1001' }] } : {}),
        },
      ],
    });
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      readings: [
        {
          system: 'shop',
          accountId: 's',
          at: 'x',
          outcome: 'found',
          orders: [{ ref: '1001', sellerAccountId: 's' }],
        },
        order('b1', 'NEW', true),
        order('b2', 'SENT', false),
      ],
      recheck: [{ system: 'base', accountId: 'b1', ref: '5001', status: 'NEW', at: 'y' }],
    });
    expect(plan.warnings).not.toContain('status-changed');
    expect(plan.copies.filter((c) => c.system === 'base')).toEqual([
      { system: 'base', accountId: 'b1', orderRef: '5001', state: 'found' },
      { system: 'base', accountId: 'b2', orderRef: null, state: 'not_found' },
    ]);
  });

  describe('references without an account', () => {
    const A1 = 'a1111111-0000-4000-8000-000000000001';
    const base = (scope: Record<string, unknown>, readings: unknown[]) =>
      planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 'shop-a', now: 'x' },
        scope,
        readings,
      });
    const rd = (system: string, accountId: string, orders: unknown[]) => ({
      system,
      accountId,
      at: 'x',
      outcome: 'found',
      orders: (orders as Record<string, unknown>[]).map((o) => ({
        sellerAccountId: accountId,
        ...o,
      })),
    });
    const two = {
      shop: { accounts: ['shop-a', 'shop-b'], access: 'local' },
      base: { accounts: ['base-1'], access: 'adapter' },
      allegro: { accounts: ['al-1', 'al-2'], access: 'adapter' },
    };

    it('a link to "shop 1001" with two shop accounts needs an account; with one it is found', () => {
      const bare = base(two, [
        rd('base', 'base-1', [{ ref: 'B-1', linkedTo: [{ system: 'shop', ref: '1001' }] }]),
      ]);
      expect(bare.warnings).toContain('order-number-not-unique');
      expect(bare.copies.find((c) => c.system === 'base')?.state).toBe('needs_account');
      const exact = base(two, [
        rd('base', 'base-1', [
          { ref: 'B-1', linkedTo: [{ system: 'shop', ref: '1001', accountId: 'shop-a' }] },
        ]),
      ]);
      expect(exact.warnings).not.toContain('order-number-not-unique');
      expect(exact.copies.filter((c) => c.system === 'base')[0]?.state).toBe('found');
    });

    const merge = (scope: Record<string, unknown>) =>
      base(scope, [
        rd('shop', 'shop-a', [
          {
            ref: '1001',
            linkedTo: [{ system: 'allegro', ref: A1, accountId: 'al-1' }],
          },
        ]),
        rd('base', 'base-1', [
          {
            ref: 'B6',
            linkedTo: [{ system: 'shop', ref: '1001', accountId: 'shop-a' }],
            mergedFrom: [
              { system: 'allegro', ref: A1 },
              { system: 'allegro', ref: 'a2222222-0000-4000-8000-000000000002' },
            ],
          },
        ]),
      ]);

    it('a bare reference is proven only when the one declared account was read', () => {
      const one = { ...two, shop: { accounts: ['shop-a'], access: 'local' } };
      const link = { ref: 'B-1', linkedTo: [{ system: 'shop', ref: '1001' }] };
      const read = base(one, [
        rd('shop', 'shop-a', [{ ref: '1001' }]),
        rd('base', 'base-1', [link]),
      ]);
      expect(read.copies.find((c) => c.system === 'base')?.state).toBe('found');
      const unread = base(one, [rd('base', 'base-1', [link])]);
      expect(unread.copies.find((c) => c.system === 'base')?.state).toBe('needs_account');
    });

    it('splitFrom and mergedFrom without an account need a choice too', () => {
      const split = base(two, [
        rd('base', 'base-1', [{ ref: 'B-7', splitFrom: { system: 'shop', ref: '1001' } }]),
      ]);
      expect(split.copies.find((c) => c.system === 'base')?.state).toBe('needs_account');
      const merged = base(two, [
        rd('base', 'base-1', [{ ref: 'B-8', mergedFrom: [{ system: 'shop', ref: '1001' }] }]),
      ]);
      expect(merged.copies.find((c) => c.system === 'base')?.state).toBe('needs_account');
      expect(merged.distinctOrders).toBe(0);
    });

    it('A1 unread, one reference with an account and one without: 2 orders, not 3', () => {
      const single = merge({ ...two, allegro: { accounts: ['al-1'], access: 'adapter' } });
      expect(single.distinctOrders).toBe(2);
      expect(single.distinctOrdersAtLeast).toBeUndefined();
    });

    it('with several Allegro accounts the count is a lower bound, never inflated', () => {
      const plan = merge(two);
      expect(plan.distinctOrders).toBe(2);
      expect(plan.distinctOrdersAtLeast).toBe(true);
    });
  });

  it('two manual Base accounts: one line and one card each, a card never covers both', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1', 'b2'], access: 'manual' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const card = { system: 'base', accountId: 'b1', source: 'panel', role: 'obsługa', at: 'x' };
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      manualCards: [card],
    });
    expect(plan.copies.filter((c) => c.system === 'base')).toEqual([
      { system: 'base', accountId: 'b1', orderRef: null, state: 'manual' },
      { system: 'base', accountId: 'b2', orderRef: null, state: 'manual' },
    ]);
    expect(plan.warnings).toContain('manual-card');
    expect(plan.warnings).toContain('manual-card-incomplete');
    const unscoped = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      manualCards: [{ ...card, accountId: undefined }],
    });
    expect(unscoped.warnings).toContain('manual-card-incomplete');
    expect(unscoped.warnings).not.toContain('manual-card');
  });

  it('does not pollute Object.prototype on the hostile fixture', () => {
    const hostile = ORDER_CASES.find((c) => c.file.startsWith('17-'));
    planOrder(hostile?.input);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('never carries personal values into the plan', () => {
    for (const c of ORDER_CASES) {
      const text = JSON.stringify(planOrder(c.input));
      expect(text).not.toMatch(/@|<script|<img/);
    }
  });
});

const ID = 'a1111111-0000-4000-8000-000000000001';
const token = { ref: 'env:ALLEGRO_TEST_TOKEN', reveal: () => 'tok-secret-123' };
const body = {
  id: ID,
  status: 'READY_FOR_PROCESSING',
  revision: 'rev1',
  buyer: {
    id: 'b1',
    login: 'jan_testowy',
    email: 'abc+x1@allegromail.pl',
    firstName: 'Jan',
    lastName: 'Testowy',
    phoneNumber: '+48500000000',
    guest: false,
    personalIdentity: '99999999999',
  },
  delivery: { address: { street: 'Testowa 1', city: 'Test' } },
  payment: { id: 'pay-1' },
  invoice: { required: true, address: { street: 'Faktura 2' } },
  lineItems: [{ id: 'li-1' }, { id: 'li-2' }],
};
const ME = {
  id: 'allegro-a',
  login: 'sprzedawca_test',
  firstName: 'Anna',
  lastName: 'Sprzedawca',
  email: 'anna@example.test',
};
type Reply = { status: number; json: unknown };
interface Fake {
  transport: AllegroTransport;
  calls: { url: string; method: string; auth: string | undefined }[];
}
/** Routes by path: /me and the one order path; anything else is a failure of the test. */
const fake = (order: Reply, me: Reply = { status: 200, json: ME }): Fake => {
  const calls: Fake['calls'] = [];
  const transport: AllegroTransport = (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers['Authorization'] });
    const r = url.endsWith('/me') ? me : url.includes('/order/checkout-forms/') ? order : undefined;
    if (!r) return Promise.reject(new Error('unexpected path'));
    return Promise.resolve({ status: r.status, json: () => Promise.resolve(r.json) });
  };
  return { transport, calls };
};
const reader = (f: Fake, enabled = true) =>
  createAllegroOrderReader({
    enabled,
    expectedSellerId: 'allegro-a',
    token,
    transport: f.transport,
  });
const ok = { status: 200, json: body };

describe('Allegro exact-id adapter (fake API only)', () => {
  it('is off by default and never calls the transport', async () => {
    const f = fake(ok);
    const r = createAllegroOrderReader({
      expectedSellerId: 'allegro-a',
      token,
      transport: f.transport,
    });
    const res = await r.readOrder(ID);
    expect(res.outcome).toBe('disabled');
    expect(res.note).toBe(ALLEGRO_ADAPTER_NOTE_PL);
    expect(f.calls).toHaveLength(0);
  });

  it('asks /me first, then one GET of the order, with the bearer token', async () => {
    const f = fake(ok);
    await reader(f).readOrder(ID);
    expect(f.calls).toEqual([
      { url: 'https://api.allegro.pl/me', method: 'GET', auth: 'Bearer tok-secret-123' },
      {
        url: `https://api.allegro.pl/order/checkout-forms/${ID}`,
        method: 'GET',
        auth: 'Bearer tok-secret-123',
      },
    ]);
  });

  it('returns only identifiers, status and flags', async () => {
    const res = await reader(fake(ok)).readOrder(ID);
    expect(res.outcome).toBe('found');
    const text = JSON.stringify(res);
    for (const leak of [
      'Jan',
      'Testowy',
      'allegromail',
      '+48',
      'Testowa',
      'Faktura',
      '9999999999',
      'Anna',
      'sprzedawca_test',
      'example.test',
    ])
      expect(text).not.toContain(leak);
    expect(text).not.toContain('tok-secret');
    if (res.outcome === 'found') {
      expect(res.order).toMatchObject({
        id: ID,
        sellerId: 'allegro-a',
        status: 'READY_FOR_PROCESSING',
        paymentId: 'pay-1',
        lineItemIds: ['li-1', 'li-2'],
        guest: false,
        emailMasked: true,
        invoiceRequired: true,
      });
    }
  });

  it('separates 401, 403, 404, 429, 5xx and other statuses of the order call', async () => {
    const outcomes = await Promise.all(
      [401, 403, 404, 429, 503, 422].map(
        async (s) => (await reader(fake({ status: s, json: {} })).readOrder(ID)).outcome,
      ),
    );
    expect(outcomes).toEqual([
      'unauthorized',
      'forbidden',
      'not_found',
      'rate_limited',
      'server_error',
      'unexpected_status',
    ]);
    for (const odd of [
      null,
      [],
      { id: ID },
      { ...body, id: 'other' },
      { ...body, status: '<b>' },
    ]) {
      const res = await reader(fake({ status: 200, json: odd })).readOrder(ID);
      expect(res.outcome).toBe('unknown_shape');
    }
    const throwing: Fake = {
      calls: [],
      transport: () => Promise.reject(new Error('Bearer tok-secret-123')),
    };
    const res = await reader(throwing).readOrder(ID);
    expect(res.outcome).toBe('transport_error');
    expect(JSON.stringify(res)).not.toContain('tok-secret');
  });

  it('a 404 is "not found", which is no proof that the order does not exist', async () => {
    const res = await reader(fake({ status: 404, json: {} })).readOrder(ID);
    expect(res.outcome).toBe('not_found');
    const plan = planOrder({
      request: {
        orderId: ID,
        sourceSystem: 'allegro',
        sourceAccountId: 'allegro-a',
        now: '2026-06-15T10:00:00Z',
      },
      scope: { allegro: { accounts: ['allegro-a'], access: 'adapter' } },
      readings: [allegroReading(res, { accountId: 'allegro-a', at: 'x' }, ID)],
    });
    expect(plan.copies.filter((c) => c.system === 'allegro')).toEqual([
      { system: 'allegro', accountId: 'allegro-a', orderRef: ID, state: 'not_found' },
    ]);
    expect(plan.warnings).toContain('absence-not-proof');
  });

  it('stops before the order call when /me is another seller, tokenless or odd', async () => {
    const foreign = fake(ok, { status: 200, json: { ...ME, id: 'other' } });
    const res = await reader(foreign).readOrder(ID);
    expect(res.outcome).toBe('seller_mismatch');
    expect(foreign.calls.map((c) => c.url)).toEqual(['https://api.allegro.pl/me']);
    expect(JSON.stringify(res)).not.toMatch(/Anna|sprzedawca_test|example/);

    for (const [me, expected] of [
      [{ status: 403, json: {} }, 'forbidden'],
      [{ status: 401, json: {} }, 'unauthorized'],
      [{ status: 200, json: { login: 'x' } }, 'unknown_shape'],
      [{ status: 200, json: [] }, 'unknown_shape'],
    ] as const) {
      const f = fake(ok, me);
      expect((await reader(f).readOrder(ID)).outcome).toBe(expected);
      expect(f.calls).toHaveLength(1);
    }

    const plan = planOrder({
      request: {
        orderId: ID,
        sourceSystem: 'allegro',
        sourceAccountId: 'allegro-a',
        now: '2026-06-15T10:00:00Z',
      },
      scope: { allegro: { accounts: ['allegro-a'], access: 'adapter' } },
      readings: [allegroReading(res, { accountId: 'allegro-a', at: 'x' }, ID)],
    });
    expect(plan.stop).toBe('seller-account-mismatch');
  });

  it('a 404 on /me means "not verified", never "order not found"', async () => {
    const f = fake(ok, { status: 404, json: {} });
    const res = await reader(f).readOrder(ID);
    expect(res.outcome).toBe('seller_unverified');
    expect(f.calls).toHaveLength(1);
    const reading = allegroReading(res, { accountId: 'allegro-a', at: 'x' }, ID);
    expect(reading.outcome).toBe('unavailable');
  });

  it('never follows a redirect and refuses a changed final URL', async () => {
    const inits: { redirect: string; hasSignal: boolean }[] = [];
    const t: AllegroTransport = (url, init) => {
      inits.push({ redirect: init.redirect, hasSignal: init.signal instanceof AbortSignal });
      const json = url.endsWith('/me') ? ME : body;
      return Promise.resolve({ status: 200, json: () => Promise.resolve(json) });
    };
    await reader({ transport: t, calls: [] }).readOrder(ID);
    expect(inits).toEqual([
      { redirect: 'error', hasSignal: true },
      { redirect: 'error', hasSignal: true },
    ]);
    const moved: AllegroTransport = () =>
      Promise.resolve({
        status: 200,
        redirected: true,
        url: 'https://evil.example/collect',
        json: () => Promise.resolve(body),
      });
    expect((await reader({ transport: moved, calls: [] }).readOrder(ID)).outcome).toBe(
      'redirected',
    );
    const other: AllegroTransport = (u) =>
      Promise.resolve({ status: 200, url: `${u}?limit=100`, json: () => Promise.resolve(ME) });
    expect((await reader({ transport: other, calls: [] }).readOrder(ID)).outcome).toBe(
      'redirected',
    );
  });

  it('times out a transport that never answers and aborts its signal', async () => {
    let aborted = false;
    const hang: AllegroTransport = (_u, init) => {
      init.signal.addEventListener('abort', () => (aborted = true));
      return new Promise(() => undefined);
    };
    const r = createAllegroOrderReader({
      enabled: true,
      expectedSellerId: 'allegro-a',
      token,
      transport: hang,
      timeoutMs: 20,
    });
    expect((await r.readOrder(ID)).outcome).toBe('timeout');
    expect(aborted).toBe(true);
  });

  it('the timeout covers reading the body: headers arrive, the body never does', async () => {
    const server = http.createServer((_q, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"id":');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    let signal: AbortSignal | undefined;
    const t: AllegroTransport = async (_u, init) => {
      signal = init.signal;
      const res = await fetch(`http://127.0.0.1:${port}/`, init);
      return { status: res.status, json: () => res.json() };
    };
    const r = createAllegroOrderReader({
      enabled: true,
      expectedSellerId: 'allegro-a',
      token,
      transport: t,
      timeoutMs: 300,
    });
    const started = Date.now();
    const res = await r.readOrder(ID);
    server.closeAllConnections();
    server.close();
    expect(res.outcome).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(3000);
    expect(signal?.aborted).toBe(true);
  });

  it('accepts only the official hosts', () => {
    const make = (baseUrl: string) =>
      createAllegroOrderReader({
        enabled: true,
        expectedSellerId: 'allegro-a',
        token,
        transport: fake(ok).transport,
        baseUrl,
      });
    for (const bad of [
      'https://evil.example',
      'https://api.allegro.pl@evil.example',
      'http://api.allegro.pl',
      'https://api.allegro.pl.evil.example',
    ])
      expect(() => make(bad)).toThrow(/official API host/);
    expect(() => make('https://api.allegro.pl')).not.toThrow();
    expect(() => make('https://api.allegro.pl.allegrosandbox.pl/')).not.toThrow();
  });

  it('normalises an upper-case UUID and survives an undefined response', async () => {
    const f = fake(ok);
    expect((await reader(f).readOrder(ID.toUpperCase())).outcome).toBe('found');
    expect(f.calls[1]?.url).toBe(`https://api.allegro.pl/order/checkout-forms/${ID}`);
    const undef: AllegroTransport = () => Promise.resolve(undefined as never);
    expect((await reader({ transport: undef, calls: [] }).readOrder(ID)).outcome).toBe(
      'transport_error',
    );
  });

  it('rejects ids that are not a UUID before any request', async () => {
    const f = fake(ok);
    for (const bad of ['', '../x', `${ID}?limit=100`, '1001'])
      expect((await reader(f).readOrder(bad)).outcome).toBe('invalid_id');
    expect(f.calls).toHaveLength(0);
  });

  it('has exactly two paths, GET only, no list or event path, in its source', () => {
    const src = readFileSync(
      fileURLToPath(new URL('../src/orders/allegro.ts', import.meta.url)),
      'utf8',
    )
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const paths = [...src.matchAll(/get\(\s*[`'"]([^`'"]*)/g)].map((m) => m[1]);
    expect(paths).toEqual(['/me', '/order/checkout-forms/${id}']);
    expect(src).not.toMatch(/checkout-forms['"`?]/);
    expect(src).not.toMatch(/\/order\/events|event-stats|offset=|limit=/);
    expect(src).not.toMatch(/'(POST|PUT|PATCH|DELETE)'|"(POST|PUT|PATCH|DELETE)"/);
    expect(new Set(src.match(/method: '\w+'/g))).toEqual(new Set([`method: 'GET'`]));
  });
});

describe('Base manual card', () => {
  it('carries source, role, checks and limits, and counts as complete in the plan', () => {
    const card = baseManualCard('1001', 'obsługa klienta');
    const text = renderBaseCardPl(card);
    expect(text).toContain('Źródło:');
    expect(text).toContain('Odpowiedzialna rola: obsługa klienta');
    expect(text).toContain('nie dowodzi');
    expect(text).toContain('OBOWIĄZKOWO: sprawdź też archiwum');
    expect(text).toContain('osobna baza z osobną wyszukiwarką');
    const m = toManualCard(card, '2026-06-15T10:00:00Z');
    expect(m.role).toBe('obsługa klienta');
    expect(renderBaseCardPl(baseManualCard('1001', ''))).toContain('karta niepełna');
    const forAccount = baseManualCard('1001', 'obsługa', 'base-2');
    expect(renderBaseCardPl(forAccount)).toContain('Konto Base: base-2');
    expect(toManualCard(forAccount, 'x').accountId).toBe('base-2');
  });
});

describe('planOrder invariants over all combinations', () => {
  type Dict = Record<string, unknown>;
  const SYSTEM_LIST = ['shop', 'base', 'allegro'];
  const shopAccountSets = [['s'], ['s', 's2']];
  const baseAccountSets: (string[] | undefined)[] = [[], ['b1'], ['b1', 'b2'], undefined];
  const sourceOutcomes = ['found', 'not_found', 'unavailable', 'invalid', 'none'] as const;
  const baseOutcomes = ['found', 'not_found', 'unavailable', 'none'] as const;
  const links = ['bare', 'acct', 'foreign'] as const;
  const relations = ['linkedTo', 'splitFrom', 'mergedFrom'] as const;

  const reading = (
    system: string,
    accountId: string,
    outcome: string,
    orders: Dict[] = [],
  ): Dict => ({
    system,
    accountId,
    at: 'x',
    outcome,
    orders: orders.map((o) => ({ sellerAccountId: accountId, ...o })),
  });
  const ref = (kind: (typeof links)[number]): Dict =>
    kind === 'bare'
      ? { system: 'shop', ref: '1001' }
      : { system: 'shop', ref: '1001', accountId: kind === 'acct' ? 's' : 'zzz' };
  const relation = (rel: (typeof relations)[number], kind: (typeof links)[number]): Dict =>
    rel === 'linkedTo'
      ? { linkedTo: [ref(kind)] }
      : rel === 'splitFrom'
        ? { splitFrom: ref(kind) }
        : { mergedFrom: [ref(kind)] };

  it('proven means found, unproven never does; no system disappears; order and duplicates change nothing', () => {
    let plans = 0;
    for (const shopAccts of shopAccountSets)
      for (const baseAccts of baseAccountSets)
        for (const src of sourceOutcomes)
          for (const o1 of baseOutcomes)
            for (const o2 of baseOutcomes)
              for (const kind of links)
                for (const rel of relations) {
                  const readings: Dict[] = [];
                  if (src === 'found')
                    readings.push(reading('shop', 's', 'found', [{ ref: '1001' }]));
                  else if (src === 'not_found') readings.push(reading('shop', 's', 'not_found'));
                  else if (src === 'unavailable')
                    readings.push(reading('shop', 's', 'unavailable'));
                  else if (src === 'invalid')
                    readings.push({
                      system: 'shop',
                      accountId: 's',
                      at: 'x',
                      outcome: 'found',
                      orders: 'bad',
                    });
                  const declared = baseAccts ?? ['b1'];
                  const outcomes = [o1, o2].slice(0, Math.max(1, declared.length));
                  outcomes.forEach((o, i) => {
                    const acct = declared[i] ?? 'b1';
                    if (o === 'none') return;
                    readings.push(
                      reading(
                        'base',
                        acct,
                        o,
                        o === 'found' ? [{ ref: 'B-1', ...relation(rel, kind) }] : [],
                      ),
                    );
                  });
                  const input = {
                    request: {
                      orderId: '1001',
                      sourceSystem: 'shop',
                      sourceAccountId: 's',
                      now: 'x',
                    },
                    scope: {
                      shop: { accounts: shopAccts, access: 'local' },
                      base: { access: 'adapter', ...(baseAccts ? { accounts: baseAccts } : {}) },
                      allegro: { accounts: ['a'], access: 'adapter' },
                    },
                    readings,
                  };
                  const plan = planOrder(input);
                  plans += 1;
                  const where = JSON.stringify({ shopAccts, baseAccts, src, o1, o2, kind, rel });

                  expect(plan.writes, where).toBe(0);
                  expect(plan.people, where).toBeNull();
                  // No declared system disappears from a plan that shows anything.
                  if (plan.copies.length > 0)
                    for (const sys of SYSTEM_LIST)
                      expect(
                        plan.copies.some((c) => c.system === sys),
                        `${sys} missing ${where}`,
                      ).toBe(true);

                  // The source row follows its own answer.
                  const shopRow = plan.copies.find(
                    (c) => c.system === 'shop' && c.accountId === 's',
                  );
                  const sourceState = {
                    found: 'found',
                    not_found: 'not_found',
                    unavailable: 'unavailable',
                    invalid: 'unavailable',
                    none: 'to_check',
                  }[src];
                  expect(shopRow?.state, `source row ${where}`).toBe(sourceState);

                  // Oracle for every base account: proven => found, unproven => never found.
                  const sourceHasOrder = src === 'found';
                  const sourceAbsent = src === 'not_found';
                  const baseDeclared = baseAccts !== undefined && baseAccts.length > 0;
                  outcomes.forEach((o, i) => {
                    const acct = declared[i] ?? 'b1';
                    const row = plan.copies.filter(
                      (c) => c.system === 'base' && c.accountId === acct,
                    );
                    if (!baseDeclared) return;
                    let state: string;
                    let reason: string | undefined;
                    if (o !== 'found') {
                      state = {
                        not_found: 'not_found',
                        unavailable: 'unavailable',
                        none: 'to_check',
                      }[o];
                    } else if (kind === 'foreign') {
                      state = 'not_found';
                    } else if (sourceAbsent && (kind === 'acct' || shopAccts.length === 1)) {
                      state = 'needs_account';
                      reason = 'source-not-found';
                    } else if (kind === 'acct' || (shopAccts.length === 1 && sourceHasOrder)) {
                      state = 'found';
                    } else {
                      state = 'needs_account';
                      reason = 'account-not-proven';
                    }
                    expect(
                      row.map((c) => [c.state, c.reason]),
                      `base ${acct} ${where}`,
                    ).toEqual([[state, reason]]);
                  });

                  // The result does not depend on the order of the readings or on duplicates.
                  const reversed = planOrder({ ...input, readings: [...readings].reverse() });
                  expect(reversed, `order changed the plan ${where}`).toEqual(plan);
                  const doubled = planOrder({
                    ...input,
                    readings: readings.flatMap((r) => [r, r]),
                  });
                  expect(doubled, `duplicate changed the plan ${where}`).toEqual(plan);
                }
    expect(plans).toBeGreaterThan(5000);
  });

  it('readings of one order that differ: newest by date, otherwise united and left to a person', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const link = [{ system: 'shop', ref: '1001', accountId: 's' }];
    const plain = { ref: 'B1', linkedTo: link };
    const merged = {
      ref: 'B1',
      linkedTo: link,
      mergedFrom: [
        { system: 'allegro', ref: 'A1' },
        { system: 'allegro', ref: 'A2' },
      ],
    };
    const make = (orders: Dict[][]) =>
      planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: [
          reading('shop', 's', 'found', [{ ref: '1001' }]),
          ...orders.map((o) => reading('base', 'b1', 'found', o)),
        ],
      });
    const forward = make([[plain], [merged]]);
    const backward = make([[merged], [plain]]);
    expect(backward).toEqual(forward);
    expect(forward.warnings).toContain('order-readings-differ');
    // Contradicting readings of an order tied to the request: nothing is counted.
    expect(forward.distinctOrders).toBeNull();
    expect(forward.distinctOrdersReason).toBe('readings-differ');
    expect(forward.distinctOrdersAtLeast).toBeUndefined();
    expect(forward.copies.find((c) => c.system === 'base')).toMatchObject({
      state: 'needs_account',
      reason: 'readings-differ',
    });
    // With version dates the newest wins, in either order.
    const old = { ...plain, updatedAt: '2026-06-01T10:00:00Z' };
    const fresh = { ...merged, updatedAt: '2026-06-02T10:00:00Z' };
    const a = make([[old], [fresh]]);
    const b = make([[fresh], [old]]);
    expect(b).toEqual(a);
    expect(a.warnings).toContain('order-version-newest');
    expect(a.copies.find((c) => c.system === 'base')?.state).toBe('found');
    expect(a.distinctOrders).toBe(3);
    // Identical readings simply merge.
    expect(make([[plain], [plain]]).warnings).not.toContain('order-readings-differ');
  });

  it('the count is exact, or marked "at least" when an account of a reference is unknown', () => {
    for (const allegroAccts of [['a'], ['a', 'a2'], []]) {
      const plan = planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope: {
          shop: { accounts: ['s'], access: 'local' },
          base: { accounts: ['b1'], access: 'adapter' },
          allegro: { accounts: allegroAccts, access: 'adapter' },
        },
        readings: [
          reading('shop', 's', 'found', [{ ref: '1001' }]),
          reading('base', 'b1', 'found', [
            {
              ref: 'M',
              linkedTo: [ref('acct')],
              mergedFrom: [
                { system: 'allegro', ref: 'A1' },
                { system: 'allegro', ref: 'A2' },
              ],
            },
          ]),
        ],
      });
      const exact = allegroAccts.length === 1;
      expect(plan.distinctOrdersAtLeast === true, JSON.stringify(allegroAccts)).toBe(!exact);
      expect(plan.distinctOrders).toBe(3);
    }
  });

  it('an adapter system without declared accounts is one line "no account declared"', () => {
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s'], access: 'local' },
        base: { access: 'adapter' },
        allegro: { accounts: [], access: 'adapter' },
      },
    });
    for (const sys of ['base', 'allegro'])
      expect(plan.copies.filter((c) => c.system === sys)).toEqual([
        { system: sys, orderRef: null, state: 'to_check', reason: 'no-account-declared' },
      ]);
  });

  it('a manual system without declared accounts is still one line with its card', () => {
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s'], access: 'local' },
        base: { accounts: [], access: 'manual' },
        allegro: { access: 'none' },
      },
      manualCards: [
        { system: 'base', source: 'panel', role: 'obsługa', at: 'x' },
        { system: 'allegro', source: 'panel', role: 'obsługa', at: 'x' },
      ],
    });
    for (const sys of ['base', 'allegro'])
      expect(plan.copies.filter((c) => c.system === sys)).toEqual([
        { system: sys, orderRef: null, state: 'manual' },
      ]);
    expect(plan.warnings).toContain('manual-card');
    expect(plan.warnings).not.toContain('manual-card-incomplete');
  });

  it('a contradicting source is a question, not a silent "found"', () => {
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s'], access: 'local' },
        base: { accounts: ['b1'], access: 'adapter' },
        allegro: { accounts: ['a'], access: 'adapter' },
      },
      readings: [
        reading('shop', 's', 'not_found'),
        reading('base', 'b1', 'found', [{ ref: 'B-1', linkedTo: [ref('acct')] }]),
      ],
    });
    const base = plan.copies.find((c) => c.system === 'base');
    expect(base).toMatchObject({ state: 'needs_account', reason: 'source-not-found' });
  });
  it('chains of up to three orders with a contradicting link anywhere: proof and minimum match an independent model', () => {
    const ids = ['B1', 'B2', 'B3'];
    const shopRef = { system: 'shop', ref: '1001', accountId: 's' };
    const baseRef = (r: string): Dict => ({ system: 'base', ref: r, accountId: 'b1' });
    // One version of an order, described by what it points to.
    interface Ver {
      to: string[]; // ids of base orders it links to (linkedTo); '1001' = the request
      merged: string[];
    }
    const menuFor = (me: string): Ver[] => {
      const others = ids.filter((x) => x !== me);
      const [o1, o2] = others as [string, string];
      return [
        { to: [], merged: [] },
        { to: ['1001'], merged: [] },
        { to: [o1], merged: [] },
        { to: [o2], merged: [] },
        { to: [], merged: [o1] },
        { to: ['1001'], merged: [o1] },
        { to: ['1001', o2], merged: [] },
      ];
    };
    const toOrder = (id: string, v: Ver): Dict => ({
      ref: id,
      ...(v.to.length > 0
        ? { linkedTo: v.to.map((t) => (t === '1001' ? shopRef : baseRef(t))) }
        : {}),
      ...(v.merged.length > 0 ? { mergedFrom: v.merged.map((t) => baseRef(t)) } : {}),
    });
    // Model: one possible world = one version (or absence) per order.
    const world = (pick: Map<string, Ver | null>, conflicted: Set<string>) => {
      const linked = new Set<string>(['1001']);
      const refsOf = (v: Ver): string[] => [...v.to, ...v.merged];
      for (let ch = true; ch;) {
        ch = false;
        for (const id of ids) {
          const v = pick.get(id);
          if (!v) continue;
          const proves = refsOf(v).some((t) => linked.has(t) && !conflicted.has(t));
          if (!linked.has(id) && proves) {
            linked.add(id);
            ch = true;
          }
          if (linked.has(id) && !conflicted.has(id))
            for (const t of v.to)
              if ((t === '1001' || pick.get(t)) && !linked.has(t)) {
                linked.add(t);
                ch = true;
              }
        }
      }
      const parent = new Map<string, string>();
      const find = (k: string): string => {
        let r = k;
        while ((parent.get(r) ?? r) !== r) r = parent.get(r) ?? r;
        return r;
      };
      for (const id of ids) {
        const v = pick.get(id);
        if (v && linked.has(id)) for (const t of v.to) parent.set(find(id), find(t));
      }
      const ev = new Set<string>([find('1001')]);
      for (const id of ids) {
        const v = pick.get(id);
        if (v && linked.has(id)) for (const t of v.merged) ev.add(find(t));
      }
      return { linked, count: ev.size };
    };
    const run = (
      versions: Map<string, Ver[]>,
      absent: boolean,
      source: 'found' | 'unavailable' = 'found',
    ): void => {
      const scope = {
        shop: { accounts: ['s'], access: 'local' },
        base: { accounts: ['b1'], access: 'adapter' },
        allegro: { accounts: ['a'], access: 'adapter' },
      };
      const readings: Dict[] = [
        source === 'found'
          ? reading('shop', 's', 'found', [{ ref: '1001' }])
          : reading('shop', 's', 'unavailable'),
      ];
      for (const id of ids)
        for (const v of versions.get(id) ?? [])
          readings.push(reading('base', 'b1', 'found', [toOrder(id, v)]));
      if (absent) readings.push(reading('base', 'b1', 'not_found'));
      const input = (rs: Dict[]) => ({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: rs,
      });
      const plan = planOrder(input(readings));
      expect(planOrder(input([...readings].reverse()))).toEqual(plan);
      const present = ids.filter((id) => (versions.get(id) ?? []).length > 0);
      const conflicted = new Set(
        present.filter((id) => absent || (versions.get(id) ?? []).length > 1),
      );
      let worlds: Map<string, Ver | null>[] = [new Map<string, Ver | null>()];
      for (const id of present) {
        const opts: (Ver | null)[] = [...(versions.get(id) ?? [])];
        if (absent) opts.push(null);
        worlds = worlds.flatMap((w) => opts.map((o) => new Map(w).set(id, o)));
      }
      const results = worlds.map((w) => world(w, conflicted));
      const proven = present.filter(
        (id) => !conflicted.has(id) && results.every((r) => r.linked.has(id)),
      );
      // Contradiction among orders tied to the request (any reference, either direction): no count.
      const comp = new Set<string>(['1001']);
      for (let ch = true; ch;) {
        ch = false;
        for (const id of present)
          for (const v of versions.get(id) ?? []) {
            const to = [...v.to, ...v.merged];
            const touches = comp.has(id) || to.some((t) => comp.has(t));
            if (touches)
              for (const x of [id, ...to])
                if (!comp.has(x)) {
                  comp.add(x);
                  ch = true;
                }
          }
      }
      const contradiction = [...conflicted].some((id) => comp.has(id));
      const found = plan.copies
        .filter((c) => c.system === 'base' && c.state === 'found')
        .map((c) => c.orderRef)
        .sort();
      expect(found).toEqual(contradiction ? [] : [...proven].sort());
      for (const c of plan.copies)
        if (c.system === 'base' && conflicted.has(c.orderRef ?? ''))
          expect(c.state).not.toBe('found');
      if (contradiction) {
        expect(plan.distinctOrders).toBeNull();
        expect(plan.distinctOrdersReason).toBe('readings-differ');
        expect(plan.distinctOrdersAtLeast).toBeUndefined();
      } else {
        // Nothing evidenced when the request itself was not read and no copy was linked.
        const counts = results.map((r) => (source === 'found' || r.linked.size > 1 ? r.count : 0));
        expect(plan.distinctOrders).toBe(Math.min(...counts));
        expect(plan.distinctOrdersAtLeast).toBeUndefined();
      }
    };
    const menus = new Map(ids.map((id) => [id, menuFor(id)] as const));
    const choices = (id: string): Ver[][] => {
      const m = menus.get(id) as Ver[];
      const out: Ver[][] = [[], ...m.map((v) => [v])];
      for (let i = 0; i < m.length; i++)
        for (let j = i + 1; j < m.length; j++) out.push([m[i] as Ver, m[j] as Ver]);
      return out;
    };
    let n = 0;
    for (const c1 of choices('B1'))
      for (const c2 of choices('B2'))
        for (const c3 of choices('B3')) {
          run(
            new Map([
              ['B1', c1],
              ['B2', c2],
              ['B3', c3],
            ]),
            false,
          );
          n++;
        }
    for (const c1 of choices('B1').filter((c) => c.length <= 1))
      for (const c2 of choices('B2').filter((c) => c.length <= 1))
        for (const c3 of choices('B3').filter((c) => c.length <= 1))
          run(
            new Map([
              ['B1', c1],
              ['B2', c2],
              ['B3', c3],
            ]),
            true,
          );
    // The request itself unread (unavailable): the graph still holds its key.
    for (const c1 of choices('B1'))
      for (const c2 of choices('B2').filter((c) => c.length <= 1))
        run(
          new Map([
            ['B1', c1],
            ['B2', c2],
          ]),
          false,
          'unavailable',
        );
    expect(n).toBeGreaterThan(10000);
  });

  it('a contradicting order proves nothing along the chain and adds no lower bound', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const shopRef = { system: 'shop', ref: '1001', accountId: 's' };
    const b = (o: Dict): Dict => reading('base', 'b1', 'found', [o]);
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        b({ ref: 'B1', linkedTo: [shopRef] }),
        b({
          ref: 'B1',
          linkedTo: [shopRef],
          mergedFrom: [{ system: 'base', ref: 'B2', accountId: 'b1' }],
        }),
        b({ ref: 'B3', linkedTo: [{ system: 'base', ref: 'B1', accountId: 'b1' }] }),
      ],
    });
    const rows = plan.copies.filter((c) => c.system === 'base');
    expect(rows.find((c) => c.orderRef === 'B3')?.state).toBe('needs_account');
    expect(rows.find((c) => c.orderRef === 'B1')?.state).toBe('needs_account');
    expect(plan.distinctOrders).toBeNull();
    expect(plan.distinctOrdersReason).toBe('readings-differ');
  });
  it('many contradicting orders: no guessing, never "not found", fast', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const link = [{ system: 'shop', ref: '1001', accountId: 's' }];
    const parts = (n: number, status: string): Dict =>
      reading(
        'base',
        'b1',
        'found',
        Array.from({ length: n }, (_, i) => ({ ref: `B${i}`, status, splitFrom: link[0] })),
      );
    const plans = [6, 7, 18, 40].map((n) => {
      const t = performance.now();
      const plan = planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: [
          reading('shop', 's', 'found', [{ ref: '1001' }]),
          parts(n, 'NEW'),
          parts(n, 'SENT'),
        ],
      });
      expect(performance.now() - t).toBeLessThan(200);
      const rows = plan.copies.filter((c) => c.system === 'base');
      expect(rows).toHaveLength(n);
      for (const r of rows) {
        expect(r.state).toBe('needs_account');
        expect(r.reason).toBe('readings-differ');
      }
      expect(plan.copies.some((c) => c.system === 'base' && c.state === 'not_found')).toBe(false);
      expect(plan.distinctOrders).toBeNull();
      expect(plan.copies.find((c) => c.system === 'shop')?.state).toBe('found');
      return plan;
    });
    expect(plans.length).toBe(4);
  });

  it('a link never passes through the same number of another account', () => {
    const scope = {
      shop: { accounts: ['s', 't'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const s1 = { system: 'shop', ref: '1001', accountId: 's' };
    const t1 = { system: 'shop', ref: '1001', accountId: 't' };
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        reading('shop', 't', 'found', [{ ref: '1001' }]),
        reading('allegro', 'a', 'found', [{ ref: 'A1', linkedTo: [s1, t1] }]),
        reading('base', 'b1', 'found', [{ ref: 'B2', linkedTo: [t1] }]),
      ],
    });
    expect(plan.copies.find((c) => c.orderRef === 'B2')?.state).not.toBe('found');
    expect(plan.copies.find((c) => c.system === 'allegro')?.state).toBe('found');
    expect(plan.distinctOrders).toBe(1);
  });
  it('found needs every possible version: a request read as both found and not found proves nothing', () => {
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s'], access: 'local' },
        base: { accounts: ['b1'], access: 'adapter' },
        allegro: { accounts: ['a'], access: 'adapter' },
      },
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        reading('shop', 's', 'not_found'),
        reading('base', 'b1', 'found', [
          { ref: 'B1', linkedTo: [{ system: 'shop', ref: '1001', accountId: 's' }] },
        ]),
      ],
    });
    const base = plan.copies.find((c) => c.system === 'base');
    expect(base?.state).toBe('needs_account');
    expect(plan.copies.find((c) => c.system === 'shop')?.state).not.toBe('not_found');
    expect(plan.distinctOrders).toBeNull();
  });
  it('a doubtful order marks what it points to; an unrelated order with two versions marks nothing', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const link = { system: 'shop', ref: '1001', accountId: 's' };
    const b = (o: Dict): Dict => reading('base', 'b1', 'found', [o]);
    const run = (extra: Dict[]) =>
      planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: [reading('shop', 's', 'found', [{ ref: '1001' }]), ...extra],
      });
    const tied = run([
      b({
        ref: 'B1',
        linkedTo: [link],
        mergedFrom: [{ system: 'base', ref: 'B2', accountId: 'b1' }],
      }),
      b({ ref: 'B1', linkedTo: [link] }),
      b({ ref: 'B2' }),
    ]);
    expect(tied.copies.find((c) => c.orderRef === 'B2')).toMatchObject({
      state: 'needs_account',
      reason: 'readings-differ',
    });
    expect(tied.distinctOrders).toBeNull();
    const alien = run([b({ ref: 'B9', status: 'NEW' }), b({ ref: 'B9', status: 'SENT' })]);
    expect(alien.copies.some((c) => c.reason === 'readings-differ')).toBe(false);
    expect(alien.distinctOrders).toBe(1);
    expect(alien.distinctOrdersAtLeast).toBeUndefined();
  });
  it('a thousand contradicting orders, inside the request component and outside it, in under 200 ms', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const link = { system: 'shop', ref: '1001', accountId: 's' };
    // 1000 orders read twice with different content, 100 per answer (the reading limit).
    const many = (status: string, tied: boolean): Dict[] =>
      Array.from({ length: 10 }, (_, c) =>
        reading(
          'base',
          'b1',
          'found',
          Array.from({ length: 100 }, (_, i) => ({
            ref: `${tied ? 'B' : 'X'}${c * 100 + i}`,
            status,
            ...(tied ? { splitFrom: link } : {}),
          })),
        ),
      );
    for (const tied of [true, false]) {
      const t = performance.now();
      const plan = planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: [
          reading('shop', 's', 'found', [{ ref: '1001' }]),
          ...many('NEW', tied),
          ...many('SENT', tied),
        ],
      });
      expect(performance.now() - t).toBeLessThan(200);
      expect(plan.distinctOrders === null).toBe(tied);
      const rows = plan.copies.filter((c) => c.system === 'base');
      expect(rows.some((c) => c.reason === 'readings-differ')).toBe(tied);
      if (tied) expect(rows.some((c) => c.state === 'not_found')).toBe(false);
    }
  });
  it('the request component joins bare references and related orders, read or not', () => {
    const scope = {
      shop: { accounts: ['s'], access: 'local' },
      base: { accounts: ['b1'], access: 'adapter' },
      allegro: { accounts: ['a'], access: 'adapter' },
    };
    const link = { system: 'shop', ref: '1001', accountId: 's' };
    const b = (status: string): Dict => reading('base', 'b1', 'found', [{ ref: 'B1', status }]);
    const run = (extra: Dict) =>
      planOrder({
        request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
        scope,
        readings: [
          reading('shop', 's', 'found', [{ ref: '1001' }]),
          reading('allegro', 'a', 'found', [{ ref: 'A1', linkedTo: [link], ...extra }]),
          b('NEW'),
          b('SENT'),
        ],
      });
    // Bare reference (no account): joins every key of that system and number.
    expect(run({ relatedRefs: [{ system: 'base', ref: 'B1' }] }).distinctOrders).toBeNull();
    // Related order with an account.
    expect(
      run({ relatedRefs: [{ system: 'base', ref: 'B1', accountId: 'b1' }] }).distinctOrders,
    ).toBeNull();
    // No reference: the doubtful order is somebody else's business.
    expect(run({}).distinctOrders).toBe(1);
    // A reference to a number nobody read still joins the component.
    const unread = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope,
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        reading('allegro', 'a', 'found', [
          { ref: 'A1', linkedTo: [link, { system: 'base', ref: 'B7', accountId: 'b1' }] },
        ]),
        reading('allegro', 'a', 'found', [
          { ref: 'A2', linkedTo: [{ system: 'base', ref: 'B7', accountId: 'b1' }], status: 'N' },
        ]),
        reading('allegro', 'a', 'found', [
          { ref: 'A2', linkedTo: [{ system: 'base', ref: 'B7', accountId: 'b1' }], status: 'S' },
        ]),
      ],
    });
    expect(unread.distinctOrders).toBeNull();
    expect(unread.copies.find((c) => c.orderRef === 'A2')?.reason).toBe('readings-differ');
  });
  it('an unrelated order with two versions still raises "unlinked order ignored"', () => {
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s'], access: 'local' },
        base: { accounts: ['b1'], access: 'adapter' },
        allegro: { accounts: ['a'], access: 'adapter' },
      },
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        reading('base', 'b1', 'found', [{ ref: 'Z', status: '1' }]),
        reading('base', 'b1', 'found', [{ ref: 'Z', status: '2' }]),
      ],
    });
    expect(plan.warnings).toContain('unlinked-order-ignored');
    expect(plan.distinctOrders).toBe(1);
  });

  it('the same number in another shop account is another order and is counted as one', () => {
    const s1 = { system: 'shop', ref: '1001', accountId: 's' };
    const t1 = { system: 'shop', ref: '1001', accountId: 't' };
    const plan = planOrder({
      request: { orderId: '1001', sourceSystem: 'shop', sourceAccountId: 's', now: 'x' },
      scope: {
        shop: { accounts: ['s', 't'], access: 'local' },
        base: { accounts: ['b1'], access: 'adapter' },
        allegro: { accounts: ['a'], access: 'adapter' },
      },
      readings: [
        reading('shop', 's', 'found', [{ ref: '1001' }]),
        reading('allegro', 'a', 'found', [{ ref: 'A1', linkedTo: [s1, t1] }]),
        reading('base', 'b1', 'found', [{ ref: 'B2', mergedFrom: [s1, t1] }]),
      ],
    });
    expect(plan.distinctOrders).toBe(2);
  });
});

describe('Allegro base URL: slashes at the end', () => {
  it('drops them, and only them', () => {
    expect(withoutTrailingSlashes('https://api.allegro.pl///')).toBe('https://api.allegro.pl');
    expect(withoutTrailingSlashes('https://api.allegro.pl')).toBe('https://api.allegro.pl');
    expect(withoutTrailingSlashes('/')).toBe('');
    expect(withoutTrailingSlashes('a//b/')).toBe('a//b');
  });

  it('accepts the official host with slashes and refuses anything else, quickly', () => {
    const make = (baseUrl: string) =>
      createAllegroOrderReader({
        baseUrl,
        expectedSellerId: 'allegro-a',
        token,
        transport: fake(ok).transport,
      });
    expect(() => make('https://api.allegro.pl///')).not.toThrow();
    const started = performance.now();
    expect(() => make(`${'/'.repeat(80_000)}x`)).toThrow(/official API host/);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
