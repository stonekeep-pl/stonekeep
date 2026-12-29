/**
 * What the comparison with the providers' documentation of 2026-12-26 changed. Each test failed before
 * its repair. The servers are local stand-ins: they show how our code reacts, not how a provider behaves.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSaasConnectors, type SaasConnector } from '../src/index.js';
import { FakeAuth0, FakeStripe, testHttp } from './fakes.js';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const one = async (entry: unknown, env: Record<string, string>): Promise<SaasConnector> => {
  const [connector] = await createSaasConnectors([entry], env, { http: testHttp() });
  if (!connector) throw new Error('no connector');
  return connector;
};

describe('Stripe: the two newer name fields of a customer', () => {
  const entry = {
    type: 'stripe',
    apiKey: 'env:STRIPE_API_KEY',
    identity: { customerId: { column: 'stripe_customer_id' } },
  };

  it('a filled individual_name and business_name are emptied with the rest', async () => {
    const stripe = new FakeStripe().seed();
    const alice = stripe.customers.get('cus_Alice00000001') as unknown as Record<string, unknown>;
    alice.individual_name = 'Alice Liddell';
    alice.business_name = 'Liddell Tea Rooms';
    server.use(...stripe.handlers());
    const connector = await one(entry, { STRIPE_API_KEY: stripe.validKey });
    const outcome = await connector.erase({ customerId: 'cus_Alice00000001' }, 'anonymize', {
      dryRun: false,
    });
    expect(alice.individual_name).toBeNull();
    expect(alice.business_name).toBeNull();
    expect(outcome.coverage).toContainEqual(
      expect.objectContaining({ resource: 'customer', state: 'executed', count: 1 }),
    );
  });

  it('an answer that still shows one of them is not a proof of the change', async () => {
    const stripe = new FakeStripe().seed();
    const alice = stripe.customers.get('cus_Alice00000001') as unknown as Record<string, unknown>;
    alice.individual_name = 'Alice Liddell';
    server.use(
      http.post(`${FakeStripe.BASE}/v1/customers/:id`, () =>
        HttpResponse.json({
          id: 'cus_Alice00000001',
          name: null,
          email: null,
          phone: null,
          description: null,
          address: null,
          shipping: null,
          individual_name: 'Alice Liddell',
        }),
      ),
      ...stripe.handlers(),
    );
    const connector = await one(entry, { STRIPE_API_KEY: stripe.validKey });
    await expect(
      connector.erase({ customerId: 'cus_Alice00000001' }, 'anonymize', { dryRun: false }),
    ).rejects.toMatchObject({ code: 'change_not_proved', outcome: 'unknown' });
  });
});

describe('Auth0: a custom domain', () => {
  const entry = (more: Record<string, unknown> = {}) => ({
    type: 'auth0',
    domain: 'login.sklep-przyklad.pl',
    credentials: { clientId: 'env:AUTH0_CLIENT_ID', clientSecret: 'env:AUTH0_CLIENT_SECRET' },
    identity: { userId: { column: 'auth0_user_id' } },
    ...more,
  });
  const fake = new FakeAuth0();
  const env = {
    AUTH0_CLIENT_ID: fake.clientId,
    AUTH0_CLIENT_SECRET: fake.clientSecret,
    // a domain outside auth0.com is named by the person and not by the project
    STONEKEEP_TRUSTED_HOSTS: 'login.sklep-przyklad.pl',
  };

  it('is refused without the audience of the tenant: the token would be asked for a wrong API', async () => {
    await expect(one(entry(), env)).rejects.toThrow(/audience/);
  });

  it('works with the audience of the tenant, and the token is asked for that audience', async () => {
    let asked: unknown;
    server.use(
      http.post('https://login.sklep-przyklad.pl/oauth/token', async ({ request }) => {
        asked = ((await request.json()) as { audience?: unknown }).audience;
        return HttpResponse.json({ access_token: 'a.b.c', expires_in: 86_400 });
      }),
      http.get('https://login.sklep-przyklad.pl/api/v2/users', () => HttpResponse.json([])),
    );
    const connector = await one(
      entry({ audience: 'https://sklep-przyklad.eu.auth0.com/api/v2/' }),
      env,
    );
    await connector.verifyCredentials();
    expect(asked).toBe('https://sklep-przyklad.eu.auth0.com/api/v2/');
  });
});

describe('PayU: the name of the field with the number of the customer', () => {
  it('the token for a customer is asked with both spellings that the documentation shows', async () => {
    let form = new URLSearchParams();
    server.use(
      http.post('https://secure.snd.payu.com/pl/standard/user/oauth/authorize', async (r) => {
        form = new URLSearchParams(await r.request.text());
        return HttpResponse.json({ access_token: 't', token_type: 'bearer', expires_in: 43_199 });
      }),
      http.get('https://secure.snd.payu.com/api/v2_1/paymethods', () =>
        HttpResponse.json({ status: { statusCode: 'SUCCESS' }, cardTokens: [], blikTokens: [] }),
      ),
    );
    const connector = await one(
      {
        type: 'payu',
        clientId: 'env:PAYU_ID',
        clientSecret: 'env:PAYU_SECRET',
        identity: { email: { column: 'email' }, extCustomerId: { column: 'payu_ext_id' } },
      },
      { PAYU_ID: '300746', PAYU_SECRET: 'payu-client-secret-0123456789abcdef' },
    );
    await connector.erase(
      { email: 'alice.liddell@wonderland-mail.net', extCustomerId: 'ext-alice-1' },
      'delete',
      { dryRun: true },
    );
    expect(form.get('grant_type')).toBe('trusted_merchant');
    expect(form.get('extCustomerId')).toBe('ext-alice-1');
    expect(form.get('ext_customer_id')).toBe('ext-alice-1');
  });
});

describe('Mailchimp: the address of the API', () => {
  const entry = {
    type: 'mailchimp',
    apiKey: 'env:MC_KEY',
    listIds: ['abc123def4'],
    identity: { email: { column: 'email' } },
  };

  it('a key without a data centre goes to the address that the documentation gives', async () => {
    let seen = 0;
    server.use(
      http.get('https://api.mailchimp.com/3.0/ping', () => {
        seen++;
        return HttpResponse.json({ health_status: "Everything's Chimpy!" });
      }),
    );
    const connector = await one(entry, { MC_KEY: '0123456789abcdef0123456789abcdef' });
    await connector.verifyCredentials();
    expect(seen).toBe(1);
  });

  it('a key with a data centre still goes to the address of that data centre', async () => {
    let seen = 0;
    server.use(
      http.get('https://us21.api.mailchimp.com/3.0/ping', () => {
        seen++;
        return HttpResponse.json({ health_status: "Everything's Chimpy!" });
      }),
    );
    const key = ['0123456789abcdef0123456789abcdef', 'us21'].join('-');
    await (await one(entry, { MC_KEY: key })).verifyCredentials();
    expect(seen).toBe(1);
  });

  it('anything else is still not a key', async () => {
    await expect(one(entry, { MC_KEY: 'not-a-key' })).rejects.toThrow(/not a Mailchimp API key/);
  });
});
