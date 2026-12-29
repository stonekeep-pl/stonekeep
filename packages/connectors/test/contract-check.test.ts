/**
 * The contract check, against stand-ins only. This shows that the check keeps its own rules (no key,
 * no call; a production address, no call; no secret in what it says; its record removed). It says
 * nothing about any real provider: nobody has run it there.
 */
import { createHash } from 'node:crypto';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ASSUMPTIONS } from '../src/assumptions.js';
import {
  CONTRACT_CHECKS,
  contractExitCode,
  contractSummaryPl,
  runContractCheck,
  type ContractResult,
} from '../src/contract-check.js';
import { ALL_CASES as DEFINED_CASES, type Case } from './defined-cases.js';
import { FakeAuth0, FakeStripe, testHttp, type FakeCustomer } from './fakes.js';
import {
  FA,
  FA_TOKEN,
  FakeFakturownia,
  FakeGetresponse,
  GR,
  GR_HOST,
  GR_KEY,
  json,
  type Card,
} from './polish-fakes.js';

const server = setupServer();
let calls: string[] = [];
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  server.events.on('request:start', ({ request }) => {
    calls.push(`${request.method} ${new URL(request.url).host}`);
  });
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  calls = [];
  server.resetHandlers();
});

const TAG = 'abc123def456';
const options = { http: testHttp(), tag: () => TAG, now: () => new Date('2026-12-26T10:00:00Z') };
const P = 'STONEKEEP_CONTRACT_';
const resultOf = (r: ContractResult, id: string) => r.assumptions.find((a) => a.id === id)?.result;
const seen = (r: ContractResult): string[] =>
  r.assumptions.filter((a) => a.result === 'seen').map((a) => a.id);
/** Nothing that was given as a key, and no address of the invented person, may be in the result. */
const silent = (r: ContractResult, secrets: string[]): void => {
  const text = JSON.stringify(r) + contractSummaryPl(r);
  for (const s of [...secrets, TAG, '@', 'contract-abc']) expect(text).not.toContain(s);
};

describe('without keys', () => {
  it.each(CONTRACT_CHECKS.map((c) => c.provider))(
    '%s: nothing is called, and that is not a pass',
    async (provider) => {
      const r = await runContractCheck(provider, {}, options);
      expect(r).toMatchObject({ provider, checked: false, host: null, date: '2026-12-26' });
      expect(r.reasonPl).toContain('brak zmiennych środowiskowych');
      expect(r.assumptions.map((a) => a.id)).toEqual(ASSUMPTIONS[provider]?.map((a) => a.id));
      expect(new Set(r.assumptions.map((a) => a.result))).toEqual(new Set(['not_checked']));
      expect(contractExitCode(r)).toBe(2);
      expect(contractSummaryPl(r)).toContain('NICZEGO NIE SPRAWDZONO. To nie jest wynik pozytywny');
      expect(calls).toEqual([]);
    },
  );

  it('there is a check for every built-in integration, and each says which account it needs', () => {
    expect(CONTRACT_CHECKS.map((c) => c.provider).sort()).toEqual(Object.keys(ASSUMPTIONS).sort());
    for (const c of CONTRACT_CHECKS) {
      expect(c.accountPl.length).toBeGreaterThan(40);
      expect(c.accountPl).not.toContain('—');
      for (const name of c.env) expect(name.startsWith(P)).toBe(true);
    }
  });

  it('no text says that a service has no sandbox when its documentation shows one', () => {
    const of = (provider: string): string =>
      CONTRACT_CHECKS.find((c) => c.provider === provider)?.accountPl ?? '';
    // InPost: sandbox-api-shipx-pl.easypack24.net, read 2026-12-27. The connector does not call it.
    expect(of('inpost')).toContain('InPost ma sandbox pod innym adresem');
    expect(of('inpost')).toContain('token z sandboksu tu nie zadziała');
    for (const d of DEFINED_CASES) expect(of(d.id)).not.toContain('nie ma sandboksu');
    // where to find the key, as the provider's own pages say it
    expect(of('fakturownia')).toContain('Ustawienia, Ustawienia konta, Integracja');
    expect(of('baselinker')).toContain('Konto i inne, Moje konto, API');
    expect(of('przelewy24')).toContain('„Moje dane”');
    expect(of('payu')).toContain('client_id i client_secret');
  });

  it('an unknown provider is nothing checked', async () => {
    expect(contractExitCode(await runContractCheck('nobody', {}, options))).toBe(2);
  });
});

describe('an address or a key that is not a test one: nothing is called', () => {
  const live = ['sk', 'live', '51StonekeepNotARealKey000000'].join('_');
  it.each<[string, Record<string, string>, string]>([
    ['stripe', { [`${P}STRIPE_KEY`]: live }, 'nie jest kluczem testowym'],
    [
      'auth0',
      {
        [`${P}AUTH0_DOMAIN`]: 'shop.eu.auth0.com',
        [`${P}AUTH0_CLIENT_ID`]: 'id',
        [`${P}AUTH0_CLIENT_SECRET`]: 'secret-value-1',
      },
      'nie jest dzierżawą testową',
    ],
    [
      'auth0',
      {
        [`${P}AUTH0_DOMAIN`]: 'login.shop-test.example',
        [`${P}AUTH0_CLIENT_ID`]: 'id',
        [`${P}AUTH0_CLIENT_SECRET`]: 'secret-value-1',
      },
      'nie jest dzierżawą testową',
    ],
    [
      'fakturownia',
      { [`${P}FAKTUROWNIA_DOMAIN`]: 'sklep', [`${P}FAKTUROWNIA_TOKEN`]: 'secret-value-1' },
      'nie jest kontem testowym',
    ],
    [
      'fakturownia',
      {
        [`${P}FAKTUROWNIA_DOMAIN`]: 'test.evil.example/x',
        [`${P}FAKTUROWNIA_TOKEN`]: 'secret-value-1',
      },
      'nie jest kontem testowym',
    ],
    [
      'mailchimp',
      { [`${P}MAILCHIMP_KEY`]: 'not-a-key', [`${P}MAILCHIMP_AUDIENCE`]: 'abc' },
      'nieznany format',
    ],
  ])('%s', async (provider, env, why) => {
    const r = await runContractCheck(provider, env, options);
    expect(r.checked).toBe(false);
    expect(r.reasonPl).toContain(why);
    expect(r.reasonPl).toContain('Niczego nie wywołano');
    expect(contractExitCode(r)).toBe(2);
    expect(calls).toEqual([]);
    silent(
      r,
      Object.values(env).filter((v) => v.length > 8),
    );
  });
});

describe('Stripe stand-in', () => {
  let stripe: FakeStripe;
  /** What the stand-in lacks for this check: making and deleting a customer. */
  const more = (leaves = false) => {
    const deleted = new Set<string>();
    let n = 0;
    return [
      http.post(`${FakeStripe.BASE}/v1/customers`, async ({ request }) => {
        if (request.headers.get('authorization') !== `Bearer ${stripe.validKey}`)
          return json({ error: { type: 'invalid_request_error' } }, 401);
        const f = new URLSearchParams(await request.text());
        const id = `cus_Made${++n}`;
        const c: FakeCustomer = {
          ...{ id, object: 'customer', email: f.get('email'), name: f.get('name') },
          ...{ phone: f.get('phone'), description: f.get('description') },
          ...{ address: null, shipping: null, preferred_locales: [] },
          metadata: { stonekeep_contract: f.get('metadata[stonekeep_contract]') ?? '' },
        };
        stripe.customers.set(id, c);
        return json({ ...c, livemode: false });
      }),
      http.delete(`${FakeStripe.BASE}/v1/customers/:id`, ({ params }) => {
        const id = String(params.id);
        if (leaves) return json({ error: { type: 'api_error' } }, 400);
        stripe.customers.delete(id);
        deleted.add(id);
        return json({ id, object: 'customer', deleted: true });
      }),
      http.get(`${FakeStripe.BASE}/v1/customers/:id`, ({ params }) =>
        deleted.has(String(params.id))
          ? json({ id: params.id, object: 'customer', deleted: true })
          : undefined,
      ),
    ];
  };
  beforeEach(() => {
    stripe = new FakeStripe().seed();
    server.use(...stripe.handlers());
  });
  const env = () => ({ [`${P}STRIPE_KEY`]: stripe.validKey });

  it('makes two invented customers, sees what it assumed, and removes them again', async () => {
    server.use(...more());
    const before = [...stripe.customers.keys()];
    const r = await runContractCheck('stripe', env(), options);
    expect(r).toMatchObject({ checked: true, host: 'api.stripe.com', cleanedUp: true });
    expect(seen(r).sort()).toEqual(
      [
        ...['auth', 'customer_by_id', 'customers_by_email', 'delete_customer', 'empty_unsets'],
        ...['livemode', 'metadata_unset', 'missing_is_404', 'own_account', 'paging'],
        'update_returns_customer',
      ].sort(),
    );
    expect(contractExitCode(r)).toBe(0);
    expect([...stripe.customers.keys()]).toEqual(before);
    expect(new Set(calls)).toEqual(
      new Set(['POST api.stripe.com', 'GET api.stripe.com', 'DELETE api.stripe.com']),
    );
    silent(r, [stripe.validKey]);
  });

  it('a provider that keeps a field after an empty value: that assumption differs', async () => {
    server.use(...more());
    server.use(
      http.post(`${FakeStripe.BASE}/v1/customers/:id`, ({ params }) =>
        json({ id: params.id, name: 'Contract Check', phone: null, metadata: {} }),
      ),
    );
    const r = await runContractCheck('stripe', env(), options);
    expect(resultOf(r, 'empty_unsets')).toBe('differs');
    expect(contractExitCode(r)).toBe(1);
    expect(contractSummaryPl(r)).toContain('INACZEJ  empty_unsets (HTTP 200)');
  });

  it('a record that could not be removed is said, and the run does not pass', async () => {
    server.use(...more(true));
    const r = await runContractCheck('stripe', env(), options);
    expect(r.cleanedUp).toBe(false);
    expect(contractExitCode(r)).toBe(1);
    expect(contractSummaryPl(r)).toContain('rekord testowy mógł zostać');
  });

  it('a wrong key: nothing was seen, so nothing was checked', async () => {
    server.use(...more());
    const wrong = `${stripe.validKey}x`;
    const r = await runContractCheck('stripe', { [`${P}STRIPE_KEY`]: wrong }, options);
    expect(r.checked).toBe(false);
    expect(resultOf(r, 'auth')).toBe('differs');
    expect(contractExitCode(r)).toBe(1);
    silent(r, [wrong]);
  });
});

describe('Auth0 stand-in', () => {
  it('makes one user in a test tenant, reads and deletes it', async () => {
    const auth0 = new FakeAuth0().seed();
    server.use(
      http.post(`${FakeAuth0.BASE}/api/v2/users`, async ({ request }) => {
        const body = (await request.json()) as { email: string };
        const user_id = 'auth0|made1';
        auth0.users.set(user_id, { user_id, email: body.email });
        return json({ user_id, email: body.email }, 201);
      }),
      ...auth0.handlers(),
    );
    const env = {
      [`${P}AUTH0_DOMAIN`]: FakeAuth0.DOMAIN,
      [`${P}AUTH0_CLIENT_ID`]: auth0.clientId,
      [`${P}AUTH0_CLIENT_SECRET`]: auth0.clientSecret,
    };
    const r = await runContractCheck('auth0', env, options);
    expect(r).toMatchObject({ checked: true, host: FakeAuth0.DOMAIN, cleanedUp: true });
    expect(seen(r).sort()).toEqual(
      [
        ...['delete_missing_user', 'delete_user', 'missing_user_code', 'token', 'user_by_id'],
        ...['users_by_email', 'users_list'],
      ].sort(),
    );
    // the stand-in's token is no JWT, and the check notices
    expect(resultOf(r, 'token_is_jwt')).toBe('differs');
    expect(auth0.users.size).toBe(3);
    silent(r, [auth0.clientSecret, auth0.clientId]);
  });
});

describe('PayU stand-in', () => {
  const HOST = 'https://secure.snd.payu.com';
  const secret = 'payu-client-secret-0123456789abcdef';
  /**
   * Answers as secure.snd.payu.com did on 2026-12-27 for the public point of sale of PayU's
   * documentation and an invented customer. `over` puts another answer in place of one of them.
   */
  const DENIED = {
    status: {
      statusCode: 'ERROR_VALUE_INVALID',
      code: '8062',
      codeLiteral: 'INVALID_AUTH_FOR_THIS_ORDER',
      statusDesc: 'Permission denied for given action',
    },
  };
  const METHODS = {
    cardTokens: [],
    payByLinks: [
      { value: 'blik', name: 'BLIK', status: 'ENABLED', minAmount: 1, maxAmount: 4999999 },
      { value: 'c', name: 'Płatność online kartą płatniczą', status: 'ENABLED', minAmount: 0 },
    ],
    status: { statusCode: 'SUCCESS' },
  };
  const standIn = (
    over: { person?: Response; methods?: Record<string, unknown>; remove?: Response } = {},
  ) => [
    http.post(`${HOST}/pl/standard/user/oauth/authorize`, async ({ request }) => {
      const f = new URLSearchParams(await request.text());
      const grant = f.get('grant_type') ?? '';
      if (f.get('client_secret') !== secret)
        return json({ error: 'invalid_client', error_description: 'Bad client credentials' }, 401);
      if (grant === 'trusted_merchant' && over.person) return over.person;
      return json({
        access_token: `00000000-0000-4000-8000-${grant.length.toString().padStart(12, '0')}`,
        token_type: 'bearer',
        expires_in: 43199,
        grant_type: grant,
      });
    }),
    http.get(`${HOST}/api/v2_1/paymethods`, () => json(over.methods ?? METHODS)),
    http.delete(`${HOST}/api/v2_1/tokens/:token`, () => over.remove ?? json(DENIED, 403)),
  ];
  const env = { [`${P}PAYU_CLIENT_ID`]: '300746', [`${P}PAYU_CLIENT_SECRET`]: secret };

  it('the answers of the real sandbox: all that can be asked without a card agrees', async () => {
    server.use(...standIn());
    const r = await runContractCheck('payu', env, options);
    expect(r).toMatchObject({ checked: true, host: 'secure.snd.payu.com', cleanedUp: null });
    expect(seen(r).sort()).toEqual(
      ['blik_tokens', 'hosts', 'not_found', 'paymethods', 'token', 'unknown_customer'].sort(),
    );
    expect(r.assumptions.filter((a) => a.result === 'differs')).toEqual([]);
    expect(new Set(calls)).toEqual(
      new Set([
        'POST secure.snd.payu.com',
        'GET secure.snd.payu.com',
        'DELETE secure.snd.payu.com',
      ]),
    );
    // two logins, one list and one deletion of a token that nobody has: no order, no payment
    expect(calls).toHaveLength(4);
    expect(contractExitCode(r)).toBe(0);
    silent(r, [secret]);
  });

  it('what no call of the check can show stays unchecked', async () => {
    server.use(...standIn());
    const r = await runContractCheck('payu', env, options);
    // no card could be saved without a browser, so the deletion itself stays unchecked
    expect(resultOf(r, 'delete_token')).toBe('not_checked');
    // a token is given to anybody, so it does not say which spelling of the field PayU read
    expect(resultOf(r, 'customer_field')).toBe('not_checked');
    expect(resultOf(r, 'blik_not_deletable')).toBe('not_checked');
  });

  it('a wrong secret: the login differs and nothing else is called', async () => {
    server.use(...standIn());
    const wrong = 'payu-wrong-secret-fedcba9876543210';
    const r = await runContractCheck(
      'payu',
      { ...env, [`${P}PAYU_CLIENT_SECRET`]: wrong },
      options,
    );
    expect(r.checked).toBe(false);
    expect(resultOf(r, 'token')).toBe('differs');
    expect(calls).toEqual(['POST secure.snd.payu.com']);
    expect(contractExitCode(r)).toBe(1);
    silent(r, [wrong]);
  });

  it('a sandbox that refuses a customer nobody knows: differs, and nothing more is asked', async () => {
    server.use(...standIn({ person: json({ error: 'access_denied' }, 401) }));
    const r = await runContractCheck('payu', env, options);
    expect(resultOf(r, 'unknown_customer')).toBe('differs');
    expect(seen(r).sort()).toEqual(['hosts', 'token']);
    expect(new Set(calls)).toEqual(new Set(['POST secure.snd.payu.com']));
    expect(contractExitCode(r)).toBe(1);
  });

  it.each([
    ['an empty blikTokens', { ...METHODS, blikTokens: [] }, 'seen'],
    ['a BLIK token of a customer who was invented', { ...METHODS, blikTokens: [{}] }, 'differs'],
    ['blikTokens that is no list', { ...METHODS, blikTokens: null }, 'differs'],
    ['no list of cards', { payByLinks: [], status: { statusCode: 'SUCCESS' } }, 'differs'],
  ])('%s: blik_tokens is %s', async (_n, methods, result) => {
    server.use(...standIn({ methods }));
    expect(resultOf(await runContractCheck('payu', env, options), 'blik_tokens')).toBe(result);
  });

  it.each([
    ['a 404', json({ status: { statusCode: 'DATA_NOT_FOUND' } }, 404)],
    ['a 403 without a status code', json({}, 403)],
    ['a 204, as if a token of nobody had been deleted', new HttpResponse(null, { status: 204 })],
  ])('the deletion of a token nobody has answered with %s: differs', async (_n, remove) => {
    server.use(...standIn({ remove }));
    const r = await runContractCheck('payu', env, options);
    expect(resultOf(r, 'not_found')).toBe('differs');
    expect(contractExitCode(r)).toBe(1);
  });
});

describe('Przelewy24 stand-in', () => {
  const key = 'p24-reports-key-0123456789abcdef';
  const env = { [`${P}P24_POS_ID`]: '123456', [`${P}P24_REPORT_KEY`]: key };
  it('checks the login on the sandbox and nothing else', async () => {
    server.use(
      http.get('https://sandbox.przelewy24.pl/api/v1/testAccess', ({ request }) =>
        request.headers.get('authorization') ===
        `Basic ${Buffer.from(`123456:${key}`).toString('base64')}`
          ? json({ data: true, error: '' })
          : json({ error: 'Incorrect authorization' }, 401),
      ),
    );
    const r = await runContractCheck('przelewy24', env, options);
    expect(r).toMatchObject({ checked: true, host: 'sandbox.przelewy24.pl', cleanedUp: null });
    expect(seen(r).sort()).toEqual(['auth', 'hosts', 'test_access']);
    expect(resultOf(r, 'no_erasure')).toBe('not_checked');
    expect(calls).toEqual(['GET sandbox.przelewy24.pl']);
    silent(r, [key]);
    const bad = await runContractCheck(
      'przelewy24',
      { ...env, [`${P}P24_REPORT_KEY`]: 'x' },
      options,
    );
    expect(bad.checked).toBe(false);
    expect(contractExitCode(bad)).toBe(1);
  });
});

describe('Mailchimp stand-in', () => {
  const key = ['0123456789abcdef0123456789abcdef', 'us21'].join('-');
  const MC = 'https://us21.api.mailchimp.com';
  const LIST = 'abc123def4';
  const md5 = (s: string): string => createHash('md5').update(s).digest('hex');
  const env = { [`${P}MAILCHIMP_KEY`]: key, [`${P}MAILCHIMP_AUDIENCE`]: LIST };
  const standIn = (name: string, count: number) => {
    const members = new Set<string>();
    const none = (): Response => json({ title: 'Resource Not Found', status: 404 }, 404);
    return {
      members,
      handlers: [
        http.get(`${MC}/3.0/ping`, () => json({ health_status: 'ok' })),
        http.get(`${MC}/3.0/`, () => json({ account_id: 'acc1', account_name: 'Shop' })),
        http.get(`${MC}/3.0/lists/:list`, ({ params }) =>
          params.list === LIST ? json({ id: LIST, name, stats: { member_count: count } }) : none(),
        ),
        http.post(`${MC}/3.0/lists/:list/members`, async ({ request }) => {
          const body = (await request.json()) as { email_address: string; status: string };
          if (body.status !== 'unsubscribed') return json({ title: 'no' }, 400);
          members.add(md5(body.email_address.toLowerCase()));
          return json({ id: md5(body.email_address.toLowerCase()) });
        }),
        http.get(`${MC}/3.0/lists/:list/members/:hash`, ({ params }) =>
          members.has(String(params.hash))
            ? json({ id: params.hash, merge_fields: { FNAME: 'Contract', LNAME: 'Check' } })
            : none(),
        ),
        http.post(`${MC}/3.0/lists/:list/members/:hash/actions/delete-permanent`, ({ params }) =>
          members.delete(String(params.hash)) ? new HttpResponse(null, { status: 204 }) : none(),
        ),
      ],
    };
  };

  it('writes only to an empty audience that carries the mark, and leaves it empty', async () => {
    const mc = standIn('stonekeep-contract test', 0);
    server.use(...mc.handlers);
    const r = await runContractCheck('mailchimp', env, options);
    expect(r).toMatchObject({ checked: true, host: 'us21.api.mailchimp.com', cleanedUp: true });
    expect(seen(r).sort()).toEqual(
      [
        ...['auth', 'delete_permanent', 'errors', 'host', 'list', 'member', 'name_fields'],
        ...['not_found', 'ping', 'root'],
      ].sort(),
    );
    expect(mc.members.size).toBe(0);
    silent(r, [key]);
  });

  it.each([
    ['Newsletter', 0],
    ['stonekeep-contract test', 3],
  ])('an audience named "%s" with %i members is only read', async (name, count) => {
    const mc = standIn(name, count);
    server.use(...mc.handlers);
    const r = await runContractCheck('mailchimp', env, options);
    expect(r.cleanedUp).toBeNull();
    expect(resultOf(r, 'delete_permanent')).toBe('not_checked');
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
  });
});

describe('GetResponse stand-in', () => {
  it('reads a list that carries the mark, and changes nothing', async () => {
    const gr = new FakeGetresponse();
    gr.lists.add('TEST1');
    server.use(
      http.get(`${GR}/campaigns/TEST1`, () =>
        json({ campaignId: 'TEST1', name: 'stonekeep-contract' }),
      ),
      ...gr.handlers(),
    );
    const env = { [`${P}GETRESPONSE_KEY`]: GR_KEY, [`${P}GETRESPONSE_LIST`]: 'TEST1' };
    const r = await runContractCheck('getresponse', env, { ...options, standInBaseUrl: GR_HOST });
    expect(r).toMatchObject({ checked: true, cleanedUp: null });
    expect(seen(r).sort()).toEqual(
      ['account', 'auth', 'contact_by_id', 'error_body', 'list_by_id', 'search_in_list'].sort(),
    );
    expect(resultOf(r, 'delete_contact')).toBe('not_checked');
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
    silent(r, [GR_KEY]);
    // a list without the mark: only the first call
    calls = [];
    const other = await runContractCheck(
      'getresponse',
      { ...env, [`${P}GETRESPONSE_LIST`]: 'NEWS' },
      { ...options, standInBaseUrl: GR_HOST },
    );
    expect(seen(other).sort()).toEqual(['auth', 'list_by_id']);
    expect(calls).toHaveLength(1);
  });
});

describe('Fakturownia stand-in', () => {
  const env = { [`${P}FAKTUROWNIA_DOMAIN`]: 'sklep-test', [`${P}FAKTUROWNIA_TOKEN`]: FA_TOKEN };
  const withCreate = (fa: FakeFakturownia) =>
    http.post(`${FA}/clients.json`, async ({ request }) => {
      const { client } = (await request.json()) as { client: Record<string, unknown> };
      const made: Card = { ...client, id: 900 };
      fa.cards.push(made);
      return json(made, 201);
    });

  it('an account with an invoice is somebody’s bookkeeping: only read', async () => {
    const fa = new FakeFakturownia();
    fa.ignoresClientFilter = true; // every invoice, as the check asks without a client
    server.use(withCreate(fa), ...fa.handlers());
    const r = await runContractCheck('fakturownia', env, { ...options, standInBaseUrl: FA });
    expect(seen(r)).toEqual(['auth']);
    expect(r.cleanedUp).toBeNull();
    expect(fa.writes).toEqual([]);
    // the login, and a look at both lists for what an earlier check may have left
    expect(calls).toEqual(['GET fakturownia.test', 'GET fakturownia.test', 'GET fakturownia.test']);
    expect(r.remarksPl?.join(' ')).toContain(
      'na koncie są faktury, więc to uruchomienie niczego nie zapisało',
    );
    expect(r.leftPl).toBeUndefined();
  });

  it('an empty test account: one card is made, read, changed and deleted', async () => {
    const fa = new FakeFakturownia();
    fa.invoices = [];
    server.use(withCreate(fa), ...fa.handlers());
    const before = fa.cards.length;
    const r = await runContractCheck('fakturownia', env, { ...options, standInBaseUrl: FA });
    expect(r).toMatchObject({ checked: true, cleanedUp: true });
    expect(seen(r).sort()).toEqual(
      ['auth', 'client_calls', 'client_search', 'delete_answer', 'missing_client'].sort(),
    );
    // the stand-in searches by a part of the address, and the check sees that
    expect(resultOf(r, 'address_compare')).toBe('differs');
    expect(fa.cards).toHaveLength(before);
    silent(r, [FA_TOKEN]);
  });
});

describe('services described by data: the check only reads', () => {
  const P2 = 'STONEKEEP_CONTRACT_';
  const envOf = (c: Case): Record<string, string> => {
    const id = c.id.toUpperCase();
    return {
      [`${P2}${id}_KEY`]: c.env['KEY'] ?? '',
      ...(c.env['SECRET'] === undefined ? {} : { [`${P2}${id}_SECRET`]: c.env['SECRET'] }),
      ...Object.fromEntries(
        Object.entries(c.entry)
          .filter(([k]) => k !== 'apiSecret')
          .map(([k, v]) => [`${P2}${id}_${k.toUpperCase()}`, String(v)]),
      ),
      [`${P2}${id}_ACCOUNT`]: 'test',
    };
  };
  it.each(DEFINED_CASES.map((c) => c.id))(
    '%s: key, account and a search for nobody, no write',
    async (id) => {
      const c = DEFINED_CASES.find((one) => one.id === id);
      if (!c) throw new Error(id);
      const fake = c.make();
      const methods: string[] = [];
      const posts: string[] = [];
      server.resetHandlers(
        http.all('*', ({ request }) => {
          methods.push(request.method);
          if (request.method !== 'GET') posts.push(new URL(request.url).pathname);
        }),
        ...fake.handlers(),
      );
      const before = fake.snapshot();
      const r = await runContractCheck(id, envOf(c), { ...options, standInBaseUrl: fake.host });
      expect(r.checked).toBe(true);
      expect(contractExitCode(r)).toBe(0);
      expect(r.cleanedUp).toBeNull();
      // A search that the service takes by POST is a read too; nothing else may be sent.
      // The exchange of a key for a token is the one other POST, and it goes to the token path only.
      expect(new Set(methods)).toEqual(
        new Set(c.searchMethod === 'POST' || c.tokenPath !== undefined ? ['GET', 'POST'] : ['GET']),
      );
      for (const path of posts)
        expect(
          (c.searchMethod === 'POST' && c.search.test(path)) || c.tokenPath?.test(path) === true,
          path,
        ).toBe(true);
      expect(fake.snapshot()).toBe(before);
      expect(r.assumptions.find((a) => a.id === 'auth')?.result).toBe('seen');
      expect(r.assumptions.some((a) => a.result === 'differs')).toBe(false);
      const text = JSON.stringify(r);
      for (const secret of Object.values(c.env)) expect(text).not.toContain(secret);
      expect(text).not.toContain('@');
    },
  );

  it.each(DEFINED_CASES.map((c) => c.id))(
    '%s: without the word test, or without a key, nothing is called',
    async (id) => {
      const c = DEFINED_CASES.find((one) => one.id === id);
      if (!c) throw new Error(id);
      let calls = 0;
      server.resetHandlers(
        http.all('*', () => {
          calls++;
          return HttpResponse.json({});
        }),
      );
      const env = envOf(c);
      const key = `${P2}${id.toUpperCase()}`;
      for (const bad of [
        { ...env, [`${key}_ACCOUNT`]: 'produkcja' },
        { ...env, [`${key}_KEY`]: '' },
        {},
      ]) {
        const r = await runContractCheck(id, bad, { ...options, standInBaseUrl: c.make().host });
        expect(r.checked).toBe(false);
        expect(contractExitCode(r)).toBe(2);
        expect(r.reasonPl).toContain('Niczego nie wywołano');
      }
      expect(calls).toBe(0);
    },
  );

  it('a wrong key is a difference, not a pass', async () => {
    const c = DEFINED_CASES.find((one) => one.id === 'brevo');
    if (!c) throw new Error('brevo');
    const fake = c.make();
    server.resetHandlers(...fake.handlers());
    const env = { ...envOf(c), [`${P2}BREVO_KEY`]: 'another-key-0000' };
    const r = await runContractCheck('brevo', env, { ...options, standInBaseUrl: fake.host });
    expect(contractExitCode(r)).toBe(1);
    expect(r.assumptions.find((a) => a.id === 'auth')).toMatchObject({
      result: 'differs',
      note: 'HTTP 401',
    });
  });
});
