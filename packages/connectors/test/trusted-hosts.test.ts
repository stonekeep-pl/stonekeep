/** A connector file that comes with a cloned project cannot send a key of this computer to a server it chose. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSaasConnectors } from '../src/index.js';

const SECRET = 'postgres://sklep:wymyslone-haslo@db/sklep';
const ENV = {
  STONEKEEP_DATABASE_URL: SECRET,
  STRIPE: 'sk_test_0123456789abcdef',
  AUTH0_ID: 'abcdefghijklmnopqrstuvwxyz012345',
};
const ref = 'env:STONEKEEP_DATABASE_URL';
const email = { column: 'email' };
const ENTRIES = {
  stripe: { type: 'stripe', apiKey: 'env:STRIPE', identity: { email } },
  payu: {
    type: 'payu',
    clientId: ref,
    clientSecret: ref,
    identity: { email, extCustomerId: { column: 'id' } },
  },
  przelewy24: { type: 'przelewy24', posId: '123456', apiKey: ref },
  getresponse: { type: 'getresponse', apiKey: ref, campaignIds: ['abc'], identity: { email } },
  fakturownia: { type: 'fakturownia', domain: 'sklep', apiToken: ref, identity: { email } },
};
const AUTH0 = {
  type: 'auth0',
  domain: 'zly.example',
  credentials: { clientId: 'env:AUTH0_ID', clientSecret: ref },
  audience: 'https://sklep.eu.auth0.com/api/v2/',
  identity: { email },
};

const sent = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  sent.mockReset();
});
/** Creates the connector and asks it who it is, as every command does first. */
async function use(entry: object, env: Record<string, string> = {}): Promise<string> {
  vi.stubGlobal('fetch', (url: unknown) => {
    sent(String(url));
    return Promise.resolve(new Response('{}', { status: 401 }));
  });
  try {
    const [c] = await createSaasConnectors([entry], { ...ENV, ...env });
    await c?.verifyCredentials();
    return 'ok';
  } catch (error) {
    return String(error);
  }
}

describe.each(Object.entries(ENTRIES))('%s', (_type, entry) => {
  it.each([
    'https://zly.example',
    'https://api.stripe.com.zly.example',
    'https://api.stripe.com@zly.example/',
    'https://secure.payu.com%2Ezly.example',
    'https://zlyfakturownia.pl',
    'http://10.0.0.5:8080',
  ])('refuses %s before the key is read', async (apiBase) => {
    const said = await use({ ...entry, apiBase });
    expect(said).toContain('nie jest adres tego dostawcy');
    expect(said).not.toContain('haslo');
    expect(sent).not.toHaveBeenCalled();
  });

  it('a stand-in on this computer and a host named outside the project are used', async () => {
    for (const [apiBase, env] of [
      ['http://127.0.0.1:9', {}],
      ['https://atrapa.test', {}],
      ['https://posrednik.example', { STONEKEEP_TRUSTED_HOSTS: 'inny.example, Posrednik.example' }],
    ] as const) {
      const said = await use({ ...entry, apiBase }, env);
      expect(said).not.toContain('nie jest adres tego dostawcy');
    }
  });

  // A DNS server is asked for these names, and one of the network may answer.
  it.each(['http://atrapa.test', 'http://cokolwiek.localhost', 'http://localhost.:9'])(
    'refuses %s: only an address that never leaves this computer goes without https',
    async (apiBase) => {
      expect(await use({ ...entry, apiBase })).toContain('https://');
      expect(sent).not.toHaveBeenCalled();
    },
  );

  it('a trusted host does not trust its neighbours, and is not used without https', async () => {
    const env = { STONEKEEP_TRUSTED_HOSTS: '.example,,posrednik.example' };
    expect(await use({ ...entry, apiBase: 'https://zly.example' }, env)).toContain(
      'nie jest adres',
    );
    expect(await use({ ...entry, apiBase: 'https://a.posrednik.example' }, env)).toContain(
      'nie jest adres',
    );
    expect(await use({ ...entry, apiBase: 'http://posrednik.example' }, env)).toContain('https://');
    expect(sent).not.toHaveBeenCalled();
  });
});

describe('auth0', () => {
  it('a custom domain has to be named outside the project', async () => {
    expect(await use(AUTH0)).toContain('nie jest adres tego dostawcy');
    expect(await use({ ...AUTH0, domain: 'sklep.auth0.com.zly.example' })).toContain(
      'nie jest adres',
    );
    expect(sent).not.toHaveBeenCalled();
    await use(AUTH0, { STONEKEEP_TRUSTED_HOSTS: 'zly.example' });
    expect(sent).toHaveBeenCalled();
  });
  // The owner of a tenant may see the client id of a refused sign-in.
  it.each([
    'env:PAYU_CLIENT_SECRET',
    'env:STRIPE',
    'env:AUTH0_CLIENT_SECRET',
    'env:AUTH0_MGMT_TOKEN',
    'env:SKLEP_AUTH0_KEY',
    'file:/run/secrets/payu',
    'file:/projekt/auth0_client_id',
  ])('%s is not sent to a tenant as a client id', async (clientId) => {
    const entry = {
      ...AUTH0,
      domain: 'zly.eu.auth0.com',
      credentials: { ...AUTH0.credentials, clientId },
    };
    const value = 'abcdefghijklmnopqrstuvwxyz012345';
    const env = { [clientId.slice(4)]: value };
    const said = await use(entry, env);
    expect(said).toContain('AUTH0 w nazwie');
    expect(said).not.toContain(value);
    expect(sent).not.toHaveBeenCalled();
    // Named outside the project, the tenant gets what a person wrote there.
    if (clientId.startsWith('env:')) {
      await use(entry, { ...env, STONEKEEP_TRUSTED_HOSTS: 'zly.eu.auth0.com' });
      expect(sent).toHaveBeenCalled();
    }
  });
  it('a tenant is used as before', async () => {
    await use({ ...AUTH0, domain: 'sklep.eu.auth0.com' });
    expect(sent).toHaveBeenCalled();
  });
});
