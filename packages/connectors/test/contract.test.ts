/**
 * Runs the plugin contract suite for the five built-in plugins and for the template.
 *
 * Every fake here is written from the provider's documentation and from the plugin's own
 * assumptions. A fake is not the provider: a pass means the plugin handles these answers as the
 * contract requires, not that the real provider answers this way.
 */
import { createHash } from 'node:crypto';
import { http, HttpResponse, type RequestHandler } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  ConnectorRegistry,
  auth0Plugin,
  mailchimpPlugin,
  payuPlugin,
  przelewy24Plugin,
  stripePlugin,
} from '../src/index.js';
import { examplePlugin } from '../templates/example-plugin.js';
import {
  LEAK_MARKER,
  describePluginContract,
  faultBody,
  on,
  type ContractFake,
  type FaultRule,
} from './contract.js';
import { FakeAuth0, FakeStripe } from './fakes.js';

const json = (body: unknown, status = 200): Response =>
  HttpResponse.json(body as Record<string, unknown>, { status });

// ------------------------------------------------------------------ Stripe

const stripeKey = new FakeStripe().validKey;
const stripeEntry = {
  type: 'stripe',
  apiKey: 'env:STRIPE_API_KEY',
  identity: { customerId: { column: 'stripe_customer_id' }, email: { column: 'email' } },
};
const stripeFake = (prepare?: (s: FakeStripe) => void): ContractFake => {
  const s = new FakeStripe().seed();
  prepare?.(s);
  return {
    handlers: s.handlers(),
    snapshot: () => JSON.stringify([[...s.customers], s.paymentMethods, s.taxIds, s.invoices]),
    held: () => ({
      customer: [...s.customers.values()]
        .filter((c) => c.email !== null || c.name !== null)
        .map((c) => c.id),
      payment_method: s.paymentMethods.filter((p) => p.customer !== null).map((p) => p.id),
      tax_id: s.taxIds.map((t) => t.id),
    }),
  };
};
const endless = (match: (path: string) => boolean, item: string): FaultRule => ({
  match: (r) => r.method === 'GET' && match(r.path),
  respond: { status: 200, body: { object: 'list', data: [{ id: item }], has_more: true } },
});

describePluginContract({
  plugin: stripePlugin,
  entry: stripeEntry,
  env: { STRIPE_API_KEY: stripeKey },
  identity: { customerId: 'cus_Alice00000001' },
  fake: () => stripeFake(),
  writes: 'erase',
  evidence: {
    'legacy_source.search': { request: { method: 'GET', path: /\/sources$/ } },
    'legacy_source.manual': { coverage: { state: 'manual_required', resource: 'legacy_source' } },
    'customer.search': [
      { request: { method: 'GET', path: /^\/v1\/customers\/cus_[^/]+$/ } },
      { request: { method: 'GET', path: /^\/v1\/customers$/ } },
    ],
    'customer.erase': { request: { method: 'POST', path: /^\/v1\/customers\/cus_[^/]+$/ } },
    'customer.confirm': {
      request: { method: 'GET', path: /^\/v1\/customers\/cus_[^/]+$/, afterWrite: true },
    },
    'payment_method.search': { request: { method: 'GET', path: /\/payment_methods$/ } },
    'payment_method.restrict': {
      request: { method: 'POST', path: /\/payment_methods\/[^/]+\/detach$/ },
    },
    'tax_id.search': { request: { method: 'GET', path: /\/tax_ids$/ } },
    'tax_id.erase': { request: { method: 'DELETE', path: /\/tax_ids\/[^/]+$/ } },
    'invoice.search': { request: { method: 'GET', path: /^\/v1\/invoices$/ } },
    'other_customer.search': { request: { method: 'GET', path: /^\/v1\/customers$/ } },
    'subscription.search': { request: { method: 'GET', path: /^\/v1\/subscriptions$/ } },
    'payment.search': { request: { method: 'GET', path: /^\/v1\/(charges|payment_intents)$/ } },
    'guest_payment.manual': { coverage: { state: 'unknown', resource: 'guest_payment' } },
  },
  partial: {
    identity: {
      customerId: 'cus_Alice00000001',
      otherCustomerIds: 'cus_Alice00000777',
    },
    fake: () =>
      stripeFake((s) => {
        const a = s.customers.get('cus_Alice00000001');
        if (a) s.customers.set('cus_Alice00000777', { ...a, id: 'cus_Alice00000777' });
      }),
  },
  notApplicable: {
    'notfound.undocumented':
      'every 404 of the Stripe calls is documented (resource_missing, unrecognized_request_url)',
  },
  absent: { identity: { customerId: 'cus_Nobody0000099' }, expect: 'no_match' },
  notFound: {
    wrongPath: {
      identity: { customerId: 'cus_Alice00000001' },
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path.startsWith('/v1/customers/'),
          respond: {
            status: 404,
            body: {
              error: {
                type: 'invalid_request_error',
                code: 'unrecognized_request_url',
                message: LEAK_MARKER,
              },
            },
          },
        },
      ],
    },
  },
  ambiguous: {
    identity: { email: 'alice.liddell@wonderland-mail.net' },
    fake: () =>
      stripeFake((s) => {
        const a = s.customers.get('cus_Alice00000001');
        if (a) s.customers.set('cus_Alice00000777', { ...a, id: 'cus_Alice00000777' });
      }),
  },
  // A card saved the older way: only counted, and a person removes it.
  extraRuns: [
    {
      identity: { customerId: 'cus_Alice00000001' },
      fake: () =>
        stripeFake((s) =>
          s.sources.push({ id: 'card_old_1', object: 'card', customer: 'cus_Alice00000001' }),
        ),
    },
  ],
  incomplete: [
    { name: 'payment_methods', rules: [endless((p) => p.endsWith('/payment_methods'), 'pm_loop')] },
    { name: 'invoices', rules: [endless((p) => p === '/v1/invoices', 'in_loop')] },
    { name: 'subscriptions', rules: [endless((p) => p === '/v1/subscriptions', 'sub_loop')] },
    { name: 'charges', rules: [endless((p) => p === '/v1/charges', 'ch_loop')] },
    { name: 'sources', rules: [endless((p) => p.endsWith('/sources'), 'card_loop')] },
    {
      name: 'customers_by_email',
      identity: { email: 'alice.liddell@wonderland-mail.net' },
      rules: [endless((p) => p === '/v1/customers', 'cus_loop')],
    },
  ],
});

// ------------------------------------------------------------------- Auth0

const auth0Entry = {
  type: 'auth0',
  domain: FakeAuth0.DOMAIN,
  credentials: { clientId: 'env:AUTH0_CLIENT_ID', clientSecret: 'env:AUTH0_CLIENT_SECRET' },
  identity: { userId: { column: 'auth0_user_id' }, email: { column: 'email' } },
};
const auth0Fake = (): ContractFake => {
  const a = new FakeAuth0().seed();
  return {
    handlers: a.handlers(),
    snapshot: () => JSON.stringify([...a.users]),
    held: () => ({ user: [...a.users.keys()] }),
  };
};
const auth0Env = (): Record<string, string> => {
  const a = new FakeAuth0();
  return { AUTH0_CLIENT_ID: a.clientId, AUTH0_CLIENT_SECRET: a.clientSecret };
};

describePluginContract({
  plugin: auth0Plugin,
  entry: auth0Entry,
  env: auth0Env(),
  identity: { userId: 'auth0|alice0001' },
  fake: auth0Fake,
  writes: 'erase',
  evidence: {
    'log.manual': { coverage: { state: 'unknown', resource: 'log' } },
    'session.manual': { coverage: { state: 'unknown', resource: 'session' } },
    'organization_member.manual': {
      coverage: { state: 'unknown', resource: 'organization_member' },
    },
    'user.search': [
      { request: { method: 'GET', path: /^\/api\/v2\/users\/[^/]+$/ } },
      { request: { method: 'GET', path: /^\/api\/v2\/users-by-email$/ } },
    ],
    'user.confirm': {
      request: { method: 'GET', path: /^\/api\/v2\/users\/[^/]+$/, afterWrite: true },
    },
    'user.erase': { request: { method: 'DELETE', path: /^\/api\/v2\/users\/[^/]+$/ } },
    'other_user.search': { request: { method: 'GET', path: /^\/api\/v2\/users-by-email$/ } },
  },
  notFound: {
    // Only a 404 with errorCode inexistent_user means "no such user"; any other 404 is a wrong address.
    wrongPath: {
      identity: { userId: 'auth0|alice0001' },
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path.startsWith('/api/v2/users/'),
          respond: {
            status: 404,
            body: { statusCode: 404, error: 'Not Found', message: LEAK_MARKER },
          },
        },
      ],
    },
  },
  partial: {
    identity: { userId: 'auth0|alice0001', otherUserIds: 'google-oauth2|alice-g' },
    fake: auth0Fake,
  },
  notApplicable: {
    'notfound.undocumented':
      'the Management API documents 404 for a missing user (inexistent_user)',
    'pagination.incomplete': 'the plugin reads users-by-email once and does not page',
  },
  isToken: (r) => r.method === 'POST' && r.path === '/oauth/token',
  absent: { identity: { userId: 'auth0|nobody9999' }, expect: 'no_match' },
  ambiguous: { identity: { email: 'alice.liddell@wonderland-mail.net' }, fake: auth0Fake },
});

// ------------------------------------------------------------------- PayU

const PAYU = 'https://secure.snd.payu.com';
/**
 * Answers in the shape that secure.snd.payu.com gave on 2026-12-27 (public point of sale of PayU's
 * documentation, an invented customer): a token for any customer, `payByLinks` beside the cards, no
 * `blikTokens` when she has none, and 403 for a token that is not hers. What a stored card looks
 * like is taken from the documentation: no real one was seen.
 */
class FakePayu {
  readonly clientId = '300746';
  readonly clientSecret = 'payu-client-secret-0123456789abcdef';
  tokens = new Map<string, string[]>([['ext-alice-1', ['TOKC_AAAA1111', 'TOKC_BBBB2222']]]);
  blik = new Map<string, string[]>();
  /** Stored bank tokens, as older pages of PayU showed them. */
  pex = new Map<string, string[]>();
  /** A list of tokens that no page names. */
  wallet = new Map<string, string[]>();
  private readonly issued = new Map<string, string>();
  private n = 0;

  handlers(): RequestHandler[] {
    const bearer = (request: Request): string | undefined =>
      this.issued.get(request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '');
    return [
      http.post(`${PAYU}/pl/standard/user/oauth/authorize`, async ({ request }) => {
        const f = new URLSearchParams(await request.text());
        if (f.get('client_id') !== this.clientId || f.get('client_secret') !== this.clientSecret)
          return json(
            { error: 'invalid_client', error_description: 'Bad client credentials' },
            401,
          );
        const grant = f.get('grant_type') ?? '';
        const ext = grant === 'trusted_merchant' ? (f.get('ext_customer_id') ?? '') : '';
        const token = `payu-token-${++this.n}`;
        this.issued.set(token, ext);
        return json({
          access_token: token,
          token_type: 'bearer',
          expires_in: 43199,
          grant_type: grant,
        });
      }),
      http.get(`${PAYU}/api/v2_1/paymethods`, ({ request }) => {
        const ext = bearer(request);
        if (ext === undefined) return json({ error: 'invalid_token' }, 401);
        const blik = this.blik.get(ext) ?? [];
        return json({
          cardTokens: (this.tokens.get(ext) ?? []).map((value) => ({
            ...{ value, cardNumberMasked: '411111******1111', status: 'ACTIVE' },
            ...{ cardExpirationYear: '2029', cardExpirationMonth: '12', preferred: false },
          })),
          ...(blik.length > 0 ? { blikTokens: blik.map((value) => ({ value })) } : {}),
          ...(this.pex.has(ext)
            ? { pexTokens: (this.pex.get(ext) ?? []).map((value) => ({ value })) }
            : {}),
          ...(this.wallet.has(ext)
            ? { walletTokens: (this.wallet.get(ext) ?? []).map((value) => ({ value })) }
            : {}),
          payByLinks: [
            { value: 'blik', name: 'BLIK', status: 'ENABLED', minAmount: 1, maxAmount: 4999999 },
            { value: 'c', name: 'Płatność online kartą płatniczą', status: 'ENABLED' },
          ],
          status: { statusCode: 'SUCCESS' },
        });
      }),
      http.delete(`${PAYU}/api/v2_1/tokens/:token`, ({ request, params }) => {
        const ext = bearer(request);
        if (ext === undefined) return json({ error: 'invalid_token' }, 401);
        const list = this.tokens.get(ext) ?? [];
        const token = String(params.token);
        if (!list.includes(token))
          return json(
            {
              status: {
                ...{ statusCode: 'ERROR_VALUE_INVALID', code: '8062' },
                codeLiteral: 'INVALID_AUTH_FOR_THIS_ORDER',
                statusDesc: 'Permission denied for given action',
              },
            },
            403,
          );
        this.tokens.set(
          ext,
          list.filter((t) => t !== token),
        );
        return new HttpResponse(null, { status: 204 });
      }),
    ];
  }
}
const payuFake = (): ContractFake => {
  const p = new FakePayu();
  return {
    handlers: p.handlers(),
    snapshot: () => JSON.stringify([[...p.tokens], [...p.blik]]),
    held: () => ({
      card_token: [...p.tokens].flatMap(([ext, list]) => list.map((t) => `${ext}/${t}`)),
      blik_token: [...p.blik].flatMap(([ext, list]) => list.map((t) => `${ext}/${t}`)),
    }),
  };
};
const payu = new FakePayu();

describePluginContract({
  plugin: payuPlugin,
  entry: {
    type: 'payu',
    clientId: 'env:PAYU_CLIENT_ID',
    clientSecret: 'env:PAYU_CLIENT_SECRET',
    identity: { email: { column: 'email' }, extCustomerId: { column: 'payu_ext_id' } },
  },
  env: { PAYU_CLIENT_ID: payu.clientId, PAYU_CLIENT_SECRET: payu.clientSecret },
  identity: { email: 'alice.liddell@wonderland-mail.net', extCustomerId: 'ext-alice-1' },
  fake: payuFake,
  writes: 'erase',
  evidence: {
    'card_token.search': { request: { method: 'GET', path: /^\/api\/v2_1\/paymethods$/ } },
    'card_token.confirm': {
      request: { method: 'GET', path: /^\/api\/v2_1\/paymethods$/, afterWrite: true },
    },
    'card_token.erase': { request: { method: 'DELETE', path: /^\/api\/v2_1\/tokens\/[^/]+$/ } },
    'blik_token.search': { request: { method: 'GET', path: /^\/api\/v2_1\/paymethods$/ } },
    'blik_token.manual': { coverage: { state: 'manual_required', resource: 'blik_token' } },
    'pex_token.search': { request: { method: 'GET', path: /^\/api\/v2_1\/paymethods$/ } },
    'pex_token.manual': { coverage: { state: 'manual_required', resource: 'pex_token' } },
    'other_token.search': { coverage: { state: 'unknown', resource: 'other_token' } },
  },
  partial: {
    identity: { email: 'alice.liddell@wonderland-mail.net', extCustomerId: 'ext-alice-1' },
    fake: payuFake,
  },
  extraRuns: [
    {
      identity: { email: 'alice.liddell@wonderland-mail.net', extCustomerId: 'ext-alice-1' },
      fake: () => {
        const p = new FakePayu();
        p.blik.set('ext-alice-1', ['TOKB_CCCC3333']);
        p.pex.set('ext-alice-1', ['TOKE_DDDD4444']);
        p.wallet.set('ext-alice-1', ['TOKW_EEEE5555']);
        return {
          handlers: p.handlers(),
          snapshot: () => JSON.stringify([[...p.tokens], [...p.blik]]),
          held: () => ({
            card_token: [...p.tokens].flatMap(([ext, l]) => l.map((t) => `${ext}/${t}`)),
            blik_token: [...p.blik].flatMap(([ext, l]) => l.map((t) => `${ext}/${t}`)),
          }),
        };
      },
    },
  ],
  notApplicable: {
    'notfound.wrong_path': 'PayU documents no 404 at all: see notfound.undocumented',
    'ambiguity.several_matches':
      'e-mail and extCustomerId are both required; the token request is per customer',
    'pagination.incomplete': 'the payment-method list is one response, not paged',
  },
  isToken: (r) => r.method === 'POST' && r.path === '/pl/standard/user/oauth/authorize',
  absent: {
    identity: { email: 'nobody@wonderland-mail.net', extCustomerId: 'ext-nobody-9' },
    expect: 'no_match',
  },
  notFound: {
    undocumented: {
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path === '/api/v2_1/paymethods',
          respond: { status: 404, body: { error: 'not_found', message: LEAK_MARKER } },
        },
      ],
    },
  },
});

// ---------------------------------------------------------------- Przelewy24

const P24 = 'https://sandbox.przelewy24.pl';
const p24Key = 'p24-reports-key-0123456789abcdef';
const p24Fake = (): ContractFake => ({
  handlers: [
    http.get(`${P24}/api/v1/testAccess`, ({ request }) =>
      request.headers.get('authorization') ===
      `Basic ${Buffer.from(`123456:${p24Key}`).toString('base64')}`
        ? json({ data: true, error: '' })
        : json({ error: 'Incorrect authorization' }, 401),
    ),
  ],
  snapshot: () => 'stateless',
  held: () => ({}),
});

describePluginContract({
  plugin: przelewy24Plugin,
  entry: {
    type: 'przelewy24',
    posId: '123456',
    apiKey: 'env:P24_API_KEY',
    identity: { email: { column: 'email' } },
  },
  env: { P24_API_KEY: p24Key },
  identity: { email: 'alice.liddell@wonderland-mail.net' },
  fake: p24Fake,
  writes: 'none',
  evidence: {
    'transaction.manual': { coverage: { state: 'manual_required', resource: 'transaction' } },
    'blik_alias.manual': { coverage: { state: 'manual_required', resource: 'blik_alias' } },
  },
  notApplicable: {
    'notfound.absent': 'the plugin looks nobody up',
    'notfound.absent_dry_run': 'the plugin looks nobody up',
    'notfound.wrong_path': 'the plugin sends only the access test',
    'notfound.undocumented': 'the plugin sends only the access test',
    'ambiguity.several_matches': 'the plugin looks nobody up',
    'pagination.incomplete': 'the plugin reads no list',
    'write_lost.partial': 'the plugin sends no writes',
  },
});

// ----------------------------------------------------------------- Mailchimp

const MC_KEY = ['0123456789abcdef0123456789abcdef', 'us21'].join('-'); // fake, split for secret scanners
const MC = 'https://us21.api.mailchimp.com';
const LIST = 'abc123def4';
const md5 = (s: string): string => createHash('md5').update(s).digest('hex');
const notFoundMc = (): Response =>
  json({ title: 'Resource Not Found', status: 404, detail: LEAK_MARKER }, 404);

const mailchimpFake = (): ContractFake => {
  const members = new Set([md5('alice.liddell@wonderland-mail.net')]);
  const authorized = (r: Request): boolean =>
    r.headers.get('authorization') ===
    `Basic ${Buffer.from(`stonekeep:${MC_KEY}`).toString('base64')}`;
  const denied = (): Response => json({ title: 'API Key Invalid', status: 401 }, 401);
  return {
    handlers: [
      http.get(`${MC}/3.0/ping`, ({ request }) =>
        authorized(request) ? json({ health_status: "Everything's Chimpy!" }) : denied(),
      ),
      http.get(`${MC}/3.0/lists/:list/members/:hash`, ({ request, params }) => {
        if (!authorized(request)) return denied();
        return params.list === LIST && members.has(String(params.hash))
          ? json({
              id: params.hash,
              status: 'subscribed',
              merge_fields: { FNAME: 'Alice', LNAME: 'Liddell' },
            })
          : notFoundMc();
      }),
      http.get(`${MC}/3.0/lists`, ({ request }) =>
        authorized(request) ? json({ lists: [{ id: LIST }], total_items: 1 }) : denied(),
      ),
      http.get(`${MC}/3.0/lists/:list`, ({ request, params }) => {
        if (!authorized(request)) return denied();
        return params.list === LIST ? json({ id: LIST }) : notFoundMc();
      }),
      http.put(`${MC}/3.0/lists/:list/members/:hash`, ({ request, params }) =>
        authorized(request) && members.has(String(params.hash))
          ? json({ id: params.hash, status: 'unsubscribed' })
          : denied(),
      ),
      http.post(
        `${MC}/3.0/lists/:list/members/:hash/actions/delete-permanent`,
        ({ request, params }) => {
          if (!authorized(request)) return denied();
          return params.list === LIST && members.delete(String(params.hash))
            ? new HttpResponse(null, { status: 204 })
            : notFoundMc();
        },
      ),
    ],
    snapshot: () => JSON.stringify([...members]),
    held: () => ({ subscriber: [...members] }),
  };
};

describePluginContract({
  plugin: mailchimpPlugin,
  entry: {
    type: 'mailchimp',
    apiKey: 'env:MAILCHIMP_API_KEY',
    listIds: [LIST],
    identity: { email: { column: 'email' }, name: { column: 'full_name' } },
  },
  env: { MAILCHIMP_API_KEY: MC_KEY },
  identity: { email: 'alice.liddell@wonderland-mail.net', name: 'Alice Liddell' },
  fake: mailchimpFake,
  writes: 'erase',
  evidence: {
    'archived_contact.manual': { coverage: { state: 'unknown', resource: 'archived_contact' } },
    'campaign_report.manual': { coverage: { state: 'unknown', resource: 'campaign_report' } },
    'ecommerce_customer.manual': { coverage: { state: 'unknown', resource: 'ecommerce_customer' } },
    'subscriber.search': { request: { method: 'GET', path: /\/members\/[0-9a-f]{32}$/ } },
    'subscriber.confirm': {
      request: { method: 'GET', path: /\/members\/[0-9a-f]{32}$/, afterWrite: true },
    },
    'other_audience.search': { request: { method: 'GET', path: /^\/3\.0\/lists$/ } },
    'subscriber.unsubscribe': { request: { method: 'PUT', path: /\/members\/[0-9a-f]{32}$/ } },
    'subscriber.erase': {
      request: { method: 'POST', path: /\/members\/[0-9a-f]{32}\/actions\/delete-permanent$/ },
    },
  },
  // One subscriber for an address, and still nobody knows whose the address is.
  ambiguous: {
    identity: { email: 'alice.liddell@wonderland-mail.net', name: 'Henry Liddell' },
    fake: mailchimpFake,
  },
  notApplicable: {
    'notfound.undocumented': 'Mailchimp documents 404 for a missing member or list',
    'write_lost.partial':
      'one audience is configured, so there is one write; two audiences would need a second fixture',
  },
  absent: { identity: { email: 'nobody@wonderland-mail.net' }, expect: 'no_match' },
  incomplete: [
    {
      name: 'audiences',
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path === '/3.0/lists',
          respond: { status: 200, body: { lists: [], total_items: 7 } },
        },
      ],
    },
  ],
  notFound: {
    // Wrong audience id: the member and the audience both answer 404.
    wrongPath: {
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path.startsWith('/3.0/lists/'),
          respond: {
            status: 404,
            body: { title: 'Resource Not Found', status: 404, detail: LEAK_MARKER },
          },
        },
      ],
    },
  },
});

// ------------------------------------------------------------- Template plugin

const EX = 'https://api.example-mail.test';
const exampleKey = 'example-api-key-0123456789';
const exampleFake = (prepare?: (c: Map<string, string>) => void): ContractFake => {
  const contacts = new Map([['con_1001', 'alice.liddell@wonderland-mail.net']]);
  prepare?.(contacts);
  const authorized = (r: Request): boolean =>
    r.headers.get('authorization') === `Bearer ${exampleKey}`;
  const denied = (): Response =>
    json({ error: { code: 'unauthorized', message: LEAK_MARKER } }, 401);
  return {
    handlers: [
      http.get(`${EX}/v1/me`, ({ request }) =>
        authorized(request) ? json({ ok: true }) : denied(),
      ),
      http.get(`${EX}/v1/contacts/:id`, ({ request, params }) => {
        if (!authorized(request)) return denied();
        const id = String(params.id);
        return contacts.has(id)
          ? json({ id })
          : json({ error: { code: 'contact_not_found', message: LEAK_MARKER } }, 404);
      }),
      http.get(`${EX}/v1/contacts`, ({ request }) => {
        if (!authorized(request)) return denied();
        const email = new URL(request.url).searchParams.get('email');
        const data = [...contacts].filter(([, e]) => e === email).map(([id]) => ({ id }));
        return json({ data, has_more: false });
      }),
      // Unsubscribe keeps the record: it is not an erasure.
      http.post(`${EX}/v1/contacts/:id/unsubscribe`, ({ request, params }) =>
        authorized(request) && contacts.has(String(params.id))
          ? json({ id: params.id, status: 'unsubscribed' })
          : denied(),
      ),
      http.delete(`${EX}/v1/contacts/:id`, ({ request, params }) => {
        if (!authorized(request)) return denied();
        return contacts.delete(String(params.id))
          ? new HttpResponse(null, { status: 204 })
          : json({ error: { code: 'contact_not_found', message: LEAK_MARKER } }, 404);
      }),
    ],
    snapshot: () => JSON.stringify([...contacts]),
    held: () => ({ contact: [...contacts.keys()] }),
  };
};

describePluginContract({
  plugin: examplePlugin,
  entry: {
    type: 'example',
    apiKey: 'env:EXAMPLE_API_KEY',
    identity: { contactId: { column: 'example_id' }, email: { column: 'email' } },
  },
  env: { EXAMPLE_API_KEY: exampleKey },
  identity: { contactId: 'con_1001' },
  fake: () => exampleFake(),
  writes: 'erase',
  evidence: {
    'contact.search': [
      { request: { method: 'GET', path: /^\/v1\/contacts\/[^/]+$/ } },
      { request: { method: 'GET', path: /^\/v1\/contacts$/ } },
    ],
    'contact.confirm': {
      request: { method: 'GET', path: /^\/v1\/contacts\/[^/]+$/, afterWrite: true },
    },
    'contact.unsubscribe': {
      request: { method: 'POST', path: /^\/v1\/contacts\/[^/]+\/unsubscribe$/ },
    },
    'contact.erase': { request: { method: 'DELETE', path: /^\/v1\/contacts\/[^/]+$/ } },
  },
  partial: {
    identity: { email: 'alice.liddell@wonderland-mail.net' },
    fake: () => exampleFake((c) => c.set('con_1002', 'alice.liddell@wonderland-mail.net')),
  },
  notApplicable: {
    'notfound.undocumented': 'the template documents its 404 (contact_not_found)',
  },
  absent: { identity: { contactId: 'con_9999' }, expect: 'no_match' },
  notFound: {
    wrongPath: {
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path.startsWith('/v1/contacts/'),
          respond: {
            status: 404,
            body: { error: { code: 'unknown_route', message: LEAK_MARKER } },
          },
        },
      ],
    },
  },
  ambiguous: {
    identity: { email: 'alice.liddell@wonderland-mail.net' },
    fake: () => exampleFake((c) => c.set('con_1002', 'alice.liddell@wonderland-mail.net')),
  },
  incomplete: [
    {
      name: 'search',
      identity: { email: 'alice.liddell@wonderland-mail.net' },
      rules: [
        {
          match: (r) => r.method === 'GET' && r.path === '/v1/contacts',
          respond: {
            status: 200,
            body: { data: [{ id: 'con_loop' }], has_more: true, next_cursor: 'next' },
          },
        },
      ],
    },
  ],
});

// --------------------------------------------------------- the suite itself

describe('contract suite helpers', () => {
  it('the template registers like any plugin, though it is not part of the default registry', () => {
    const registry = new ConnectorRegistry().register(examplePlugin);
    expect(registry.list().map((p) => p.type)).toEqual(['example']);
  });

  it('the default fault body carries text that must never be repeated', () => {
    expect(JSON.stringify(faultBody())).toContain(LEAK_MARKER);
    expect(on.get({ method: 'GET', path: '/', search: '' })).toBe(true);
  });
});
