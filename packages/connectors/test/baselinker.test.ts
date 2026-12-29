/**
 * BaseLinker: finds orders and copies data, erases nothing. The stand-in is written from the public
 * documentation (read 2026-12-26); its error codes are invented, because the documentation names none.
 * It shows how our code reacts, not how BaseLinker behaves.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contractExitCode, runContractCheck } from '../src/contract-check.js';
import {
  BASELINKER_READ_METHODS,
  assessRequest,
  createSaasConnectors,
  describeError,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';
import { testHttp } from './fakes.js';

const BL = 'https://baselinker.test';
const TOKEN = '1000001-1000002-STONEKEEPFAKETOKEN0000000000';
const ALICE = 'alice.liddell@wonderland-mail.net';
type Order = Record<string, unknown> & { order_id: number; email: string };

const order = (order_id: number, more: Partial<Order> = {}): Order => ({
  order_id,
  shop_order_id: order_id + 5000,
  order_source: 'shop',
  date_add: 1_700_000_000 + order_id,
  date_confirmed: 1_700_000_100 + order_id,
  confirmed: true,
  user_login: 'alice_l',
  email: ALICE,
  phone: '+48 000 000 111',
  user_comments: 'please ring twice',
  admin_comments: 'INTERNAL-NOTE',
  delivery_fullname: 'Alice Liddell',
  delivery_address: '7 Rabbit Hole Lane',
  delivery_city: 'Oxford',
  invoice_fullname: 'Alice Liddell',
  invoice_nip: '',
  extra_field_1: 'INTERNAL-FIELD',
  products: [{ name: 'Tea set', sku: 'TS-1', quantity: 1, price_brutto: 120, storage_id: 9 }],
  ...more,
});

class FakeBaselinker {
  orders: Order[] = [
    order(1),
    order(2, { email: 'bob@wonderland-mail.net', delivery_fullname: 'Bob' }),
  ];
  /** Every method name that arrived, in order. */
  methods: string[] = [];
  calls: { method: string; parameters: Record<string, unknown> }[] = [];
  /** Orders that only the search by address names. */
  hiddenFromPages = new Set<number>();
  /** A search that also brings other people. */
  wide = false;

  handler() {
    return http.post(`${BL}/connector.php`, async ({ request }) => {
      const form = new URLSearchParams(await request.text());
      const method = form.get('method') ?? '';
      const parameters = JSON.parse(form.get('parameters') ?? '{}') as Record<string, unknown>;
      this.methods.push(method);
      this.calls.push({ method, parameters });
      if (request.headers.get('x-bltoken') !== TOKEN)
        return HttpResponse.json({
          status: 'ERROR',
          error_code: 'ERROR_FAKE_TOKEN',
          error_message: `no such token ${request.headers.get('x-bltoken') ?? ''}`,
        });
      const fits = (o: Order, email: unknown): boolean => this.wide || o.email === email;
      if (method === 'getOrderSources')
        return HttpResponse.json({ status: 'SUCCESS', sources: { shop: { 1: 'Sklep' } } });
      if (method === 'getOrdersByEmail')
        return HttpResponse.json({
          status: 'SUCCESS',
          orders: this.orders
            .filter((o) => fits(o, parameters.email))
            .map(({ order_id, date_add }) => ({ order_id, order_status_id: 1, date_add })),
        });
      if (method === 'getOrders') {
        const from = Number(parameters.date_confirmed_from ?? 0);
        const rows =
          parameters.order_id !== undefined
            ? this.orders.filter((o) => o.order_id === parameters.order_id)
            : this.orders
                .filter(
                  (o) =>
                    fits(o, parameters.filter_email) &&
                    !this.hiddenFromPages.has(o.order_id) &&
                    Number(o.date_confirmed) >= from,
                )
                .sort((a, b) => Number(a.date_confirmed) - Number(b.date_confirmed));
        return HttpResponse.json({ status: 'SUCCESS', orders: rows.slice(0, 100) });
      }
      // Anything else would be a change. The stand-in refuses it, and the suite fails on the name.
      return HttpResponse.json({ status: 'ERROR', error_code: 'ERROR_FAKE_METHOD' });
    });
  }
}

const server = setupServer();
let bl: FakeBaselinker;
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  bl = new FakeBaselinker();
  server.resetHandlers(bl.handler());
});
// Whatever a test did: no method went out that is not one of the three reading ones.
afterEach(() => {
  expect(
    bl.methods.filter((m) => !['getOrderSources', 'getOrdersByEmail', 'getOrders'].includes(m)),
  ).toEqual([]);
});

const entry = {
  type: 'baselinker',
  apiBase: BL,
  apiToken: 'env:BL_TOKEN',
  identity: { email: { column: 'email' }, name: { column: 'imie_nazwisko' } },
};
const connect = async (
  timeoutMs = 5_000,
  sleeps: number[] = [],
  token = TOKEN,
): Promise<SaasConnector> => {
  const [c] = await createSaasConnectors(
    [entry],
    { BL_TOKEN: token },
    {
      http: { ...testHttp(sleeps), timeoutMs },
    },
  );
  if (!c) throw new Error('no connector');
  return c;
};
const HER = { email: ALICE, name: 'Alice Liddell' };
const erase = async (identity: Record<string, string> = HER, dryRun = false, timeoutMs?: number) =>
  (await connect(timeoutMs)).erase(identity, 'delete', { dryRun });
const of = (o: SaasOutcome, resource: string) =>
  (o.coverage ?? []).filter((c) => c.resource === resource);
const canConfirm = (o: SaasOutcome): boolean =>
  assessRequest({
    dryRun: false,
    connectors: [{ connector: 'baselinker', type: 'baselinker', ...o }],
  }).canConfirm;
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  http.post(`${BL}/connector.php`, async ({ request }) => {
    bl.methods.push(new URLSearchParams(await request.text()).get('method') ?? '');
    return typeof body === 'string'
      ? new HttpResponse(body, { status, headers: { 'content-type': 'text/html', ...headers } })
      : HttpResponse.json(body as Record<string, unknown>, { status, headers });
  });

describe('only reading methods', () => {
  it('the list of methods is three names that read', () => {
    expect([...BASELINKER_READ_METHODS].sort()).toEqual([
      'getOrderSources',
      'getOrders',
      'getOrdersByEmail',
    ]);
    for (const m of BASELINKER_READ_METHODS) expect(m).toMatch(/^get[A-Z]/);
  });

  it('a real run with her orders sends nothing else and changes nothing', async () => {
    bl.orders.push(order(3));
    const before = JSON.stringify(bl.orders);
    const c = await connect();
    await c.verifyCredentials();
    await c.export?.({ ...HER, orderIds: 'wszystkie' });
    await c.erase({ ...HER, orderIds: 'wszystkie' }, 'delete', { dryRun: false });
    await c.erase({ ...HER, orderIds: 'wszystkie' }, 'anonymize', { dryRun: false });
    expect(JSON.stringify(bl.orders)).toBe(before);
    expect(new Set(bl.methods)).toEqual(new Set(BASELINKER_READ_METHODS));
    // every call is a POST to the one documented address, with the token in the documented header
    expect(bl.calls.length).toBe(bl.methods.length);
  });

  it('the check of the token reads the sources of orders, which hold nobody', async () => {
    await (await connect()).verifyCredentials();
    expect(bl.methods).toEqual(['getOrderSources']);
  });

  it('a refused token stops at the start, with the code and without the token', async () => {
    const wrong = `${TOKEN}x`;
    const error: unknown = await (
      await connect(5_000, [], wrong)
    )
      .verifyCredentials()
      .catch((e: unknown) => e);
    expect(describeError(error)).toMatchObject({ code: 'ERROR_FAKE_TOKEN' });
    expect(JSON.stringify(describeError(error)) + String(error)).not.toContain(wrong);
    // a read: its failure says nothing about a change
    expect((error as { outcome?: unknown }).outcome).toBeUndefined();
  });

  it('the config has no switch for erasing, and an unknown key is refused', async () => {
    await expect(
      createSaasConnectors([{ ...entry, erase: true }], { BL_TOKEN: TOKEN }, {}),
    ).rejects.toThrow(/erase/);
    await expect(createSaasConnectors([{ ...entry, apiToken: TOKEN }], {}, {})).rejects.toThrow(
      /literal secrets/,
    );
  });
});

describe('finding and copying', () => {
  it('one order with her name: it is in the copy, without notes of the seller', async () => {
    const copy = await (await connect()).export?.(HER);
    expect(copy?.undecided).toBe(0);
    expect(copy?.records).toHaveLength(1);
    expect(copy?.records[0]).toMatchObject({
      resource: 'order',
      data: {
        order_id: 1,
        email: ALICE,
        delivery_fullname: 'Alice Liddell',
        products: [{ name: 'Tea set', sku: 'TS-1', quantity: 1, price_brutto: 120 }],
      },
    });
    const text = JSON.stringify(copy);
    expect(text).not.toMatch(/INTERNAL|storage_id|Bob/);
    expect(copy?.missingPl.join(' ')).toMatch(/archiwalne.*zwroty, faktury.*uwagi sprzedawcy/s);
  });

  it('the erasure is a manual step with the number of her orders, and the request stays open', async () => {
    for (const dryRun of [true, false]) {
      const out = await erase(HER, dryRun);
      expect(of(out, 'order')).toEqual([
        { resource: 'order', state: 'manual_required', reason: 'not_supported_by_api', count: 1 },
      ]);
      expect(out.steps).toEqual([]);
      expect(out.retained).toMatchObject([{ resource: 'order', count: 1, countKnown: true }]);
      expect(out.note).toContain('krok ręczny');
      // no number of an order and nothing of her in what a report shows
      expect(JSON.stringify(out)).not.toMatch(/alice|Liddell|5001|"1"/i);
      expect(canConfirm(out)).toBe(false);
      for (const r of ['unlisted_order', 'order_attachment'])
        expect(of(out, r)).toMatchObject([{ state: 'unknown', cause: 'out_of_reach' }]);
    }
  });

  it('several orders under one address: a person says which are hers', async () => {
    bl.orders.push(order(3), order(4));
    const asked = await erase();
    expect(of(asked, 'order')).toMatchObject([
      { state: 'unknown', cause: 'several_records', count: 3 },
    ]);
    expect((await (await connect()).export?.(HER))?.records).toEqual([]);
    const all = await erase({ ...HER, orderIds: 'wszystkie' });
    expect(of(all, 'order')).toMatchObject([{ state: 'manual_required', count: 3 }]);
    const two = await erase({ ...HER, orderIds: '1,3' });
    expect(of(two, 'order')).toMatchObject([{ state: 'manual_required', count: 2 }]);
    expect(of(two, 'other_order')).toMatchObject([{ cause: 'other_records', count: 1 }]);
  });

  it('another name under her address is not taken for her', async () => {
    bl.orders = [
      order(7, { delivery_fullname: 'Henry Liddell', invoice_fullname: 'Henry Liddell' }),
    ];
    const out = await erase();
    expect(of(out, 'order')).toMatchObject([{ state: 'unknown', cause: 'owner_not_confirmed' }]);
    expect((await (await connect()).export?.(HER))?.records).toEqual([]);
    const said = await erase({ ...HER, notOrderIds: '7' });
    expect(of(said, 'order')).toMatchObject([
      { state: 'unknown', reason: 'search_not_conclusive' },
    ]);
  });

  it('nothing found is "not known": nobody says how the address is compared or what the search covers', async () => {
    bl.orders = [order(9, { email: ALICE.toUpperCase() })];
    const out = await erase();
    expect(of(out, 'order')).toMatchObject([{ state: 'unknown', reason: 'search_not_conclusive' }]);
    expect(out.note).toContain('nie znaleziono');
    expect(canConfirm(out)).toBe(false);
    // the address was asked as written and in small letters
    const asked = bl.calls
      .filter((c) => c.method === 'getOrdersByEmail')
      .map((c) => c.parameters.email);
    expect(asked).toEqual([ALICE]);
  });

  it('a search that brings other people does not reach them', async () => {
    bl.wide = true;
    const copy = await (await connect()).export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(JSON.stringify(copy)).not.toContain('bob@');
  });

  it('without an address nothing is asked', async () => {
    const out = await erase({ name: 'Alice Liddell' });
    expect(out.status).toBe('skipped');
    expect(of(out, 'order')).toMatchObject([{ state: 'missing_identifier' }]);
    expect(bl.methods).toEqual([]);
  });
});

describe('pages, limits and old orders', () => {
  it('more than one page is read by the day of confirmation, as documented', async () => {
    bl.orders = Array.from({ length: 250 }, (_, i) => order(i + 1));
    const out = await erase({ ...HER, orderIds: 'wszystkie' });
    expect(of(out, 'order')).toMatchObject([{ state: 'manual_required', count: 250 }]);
    const pages = bl.calls.filter((c) => c.method === 'getOrders').map((c) => c.parameters);
    expect(pages.map((p) => p.date_confirmed_from)).toEqual([
      undefined,
      1_700_000_100 + 100 + 1,
      1_700_000_100 + 200 + 1,
    ]);
    for (const p of pages) expect(p.get_unconfirmed_orders).toBe(true);
  });

  it('a full page from one second cannot be continued: the run stops and says so', async () => {
    bl.orders = Array.from({ length: 150 }, (_, i) =>
      order(i + 1, { date_confirmed: 1_700_000_500 }),
    );
    const error: unknown = await erase().catch((e: unknown) => e);
    expect(describeError(error)).toMatchObject({ code: 'list_without_end' });
    expect(String(error)).toContain('nie da się przeczytać do końca');
  });

  it('an order that only the search by address names is read by its number', async () => {
    bl.orders = [order(1), order(5, { confirmed: false, date_confirmed: 0 })];
    bl.hiddenFromPages.add(5);
    const out = await erase({ ...HER, orderIds: 'wszystkie' });
    expect(of(out, 'order')).toMatchObject([{ state: 'manual_required', count: 2 }]);
    expect(bl.calls.filter((c) => c.parameters.order_id !== undefined)).toMatchObject([
      { method: 'getOrders', parameters: { order_id: 5, get_unconfirmed_orders: true } },
    ]);
  });

  it('more single orders than the limit of requests allows: refused, not shortened', async () => {
    bl.orders = Array.from({ length: 41 }, (_, i) => order(i + 1));
    for (const o of bl.orders) bl.hiddenFromPages.add(o.order_id);
    const error: unknown = await erase().catch((e: unknown) => e);
    expect(String(error)).toContain('limicie 100 zapytań');
    expect(bl.calls.filter((c) => c.parameters.order_id !== undefined)).toEqual([]);
  });

  it('an order asked by number that does not come back stops the run', async () => {
    bl.hiddenFromPages.add(1);
    server.use(
      http.post(`${BL}/connector.php`, async ({ request }) => {
        const form = new URLSearchParams(await request.clone().text());
        if (!(form.get('parameters') ?? '').includes('order_id')) return undefined;
        bl.methods.push('getOrders');
        return HttpResponse.json({ status: 'SUCCESS', orders: [] });
      }),
    );
    await expect(erase()).rejects.toThrow('unexpected response');
  });
});

describe('answers that are not an answer', () => {
  it('a refusal with a code nobody documents (e.g. above the limit) stops the run and shows the code', async () => {
    server.use(answer({ status: 'ERROR', error_code: 'ERROR_FAKE_LIMIT', error_message: ALICE }));
    const error: unknown = await erase().catch((e: unknown) => e);
    expect(describeError(error)).toMatchObject({ code: 'ERROR_FAKE_LIMIT' });
    expect(JSON.stringify(describeError(error)) + String(error)).not.toContain('alice');
  });

  it('a 429 is waited out and a server error is asked again, because every call only reads', async () => {
    let n = 0;
    server.use(
      http.post(`${BL}/connector.php`, () => {
        n++;
        if (n === 1)
          return new HttpResponse(null, { status: 429, headers: { 'retry-after': '3' } });
        if (n === 2) return HttpResponse.json({}, { status: 502 });
        return undefined;
      }),
    );
    const sleeps: number[] = [];
    const out = await (await connect(5_000, sleeps)).erase(HER, 'delete', { dryRun: false });
    expect(sleeps[0]).toBe(3_000);
    expect(sleeps).toHaveLength(2);
    expect(of(out, 'order')).toMatchObject([{ state: 'manual_required', count: 1 }]);
  });

  it('a 401, a server that stays down and silence end with an error', async () => {
    server.use(answer({ status: 'ERROR' }, 401));
    expect(describeError(await erase().catch((e: unknown) => e))).toMatchObject({ status: 401 });
    server.use(answer({}, 503));
    expect(describeError(await erase().catch((e: unknown) => e))).toMatchObject({ status: 503 });
    server.use(
      http.post(`${BL}/connector.php`, async () => {
        await new Promise((r) => setTimeout(r, 300));
        return HttpResponse.json({ status: 'SUCCESS', orders: [] });
      }),
    );
    await expect(erase(HER, false, 50)).rejects.toBeInstanceOf(Error);
  });

  it.each([
    ['no status', { orders: [] }],
    ['another status', { status: 'OK', orders: [] }],
    ['no list', { status: 'SUCCESS' }],
    ['a list of something else', { status: 'SUCCESS', orders: [{ id: 1 }] }],
    ['success beside an error', { status: 'SUCCESS', orders: [], error: 'backend unavailable' }],
    ['success beside an error code', { status: 'SUCCESS', orders: [], error_code: 'ERROR_X' }],
    [
      'success beside an error message',
      { status: 'SUCCESS', orders: [], error_message: 'Internal error' },
    ],
    ['a list instead of an object', []],
    ['a page of a login', '<html>Sign in</html>'],
  ])('a body of another shape (%s) is never "nobody found"', async (_, body) => {
    server.use(answer(body));
    await expect(erase()).rejects.toBeInstanceOf(Error);
  });

  it('an order without an address stops the run', async () => {
    bl.orders = [{ ...order(1), email: undefined as unknown as string }];
    bl.wide = true;
    await expect(erase()).rejects.toThrow('unexpected response');
  });
});

describe('contract check', () => {
  const P = 'STONEKEEP_CONTRACT_BASELINKER_';
  const options = { http: testHttp(), standInBaseUrl: BL, tag: () => 'abc123def456' };

  it('without the word of the owner that the account is a test one, nothing is called', async () => {
    const r = await runContractCheck('baselinker', { [`${P}TOKEN`]: TOKEN }, options);
    expect(r.checked).toBe(false);
    const said = await runContractCheck(
      'baselinker',
      { [`${P}TOKEN`]: TOKEN, [`${P}ACCOUNT`]: 'production' },
      options,
    );
    expect(said.reasonPl).toContain('Niczego nie wywołano');
    expect(contractExitCode(said)).toBe(2);
    expect(bl.methods).toEqual([]);
  });

  it('reads with an invented address only, and says no token', async () => {
    const r = await runContractCheck(
      'baselinker',
      { [`${P}TOKEN`]: TOKEN, [`${P}ACCOUNT`]: 'test' },
      options,
    );
    expect(r).toMatchObject({ checked: true, cleanedUp: null });
    expect(
      r.assumptions
        .filter((a) => a.result === 'seen')
        .map((a) => a.id)
        .sort(),
    ).toEqual(['address', 'answer', 'by_email', 'orders', 'sources', 'token_header']);
    expect(contractExitCode(r)).toBe(0);
    expect(bl.methods).toEqual(['getOrderSources', 'getOrdersByEmail', 'getOrders']);
    expect(JSON.stringify(bl.calls)).not.toContain(ALICE);
    expect(JSON.stringify(r)).not.toContain(TOKEN);
  });
});
