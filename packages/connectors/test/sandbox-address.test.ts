/** An entry marked as a sandbox cannot reach the production host of the provider by its address. */
import { describe, expect, it } from 'vitest';
import { createSaasConnectors } from '../src/index.js';

const ENV = {
  ID: '300746',
  SECRET: 'payu-client-secret-0123456789abcdef',
  KEY: 'p24-key-0123456789',
};
const PAYU = {
  type: 'payu',
  clientId: 'env:ID',
  clientSecret: 'env:SECRET',
  identity: { email: { column: 'email' }, extCustomerId: { column: 'id' } },
};
const P24 = { type: 'przelewy24', posId: '123456', apiKey: 'env:KEY' };
// Only the config is read here: nothing connects.
const read = (entry: Record<string, unknown>, env = {}) => createSaasConnectors([entry], env);

describe.each([
  ['payu', PAYU, 'secure.payu.com', 'https://secure.snd.payu.com'],
  ['przelewy24', P24, 'secure.przelewy24.pl', 'https://sandbox.przelewy24.pl'],
])('%s', (_name, entry, live, sandbox) => {
  it.each([
    ['marked as a sandbox', { environment: 'sandbox', apiBase: `https://${live}` }],
    ['not marked, so a sandbox', { apiBase: `https://${live}` }],
    ['written another way', { apiBase: `https://${live.toUpperCase()}.:443/api` }],
  ])('refuses the production address, %s, before the key is looked up', async (_n, more) => {
    const error = await read({ ...entry, ...more }).catch((e: unknown) => String(e));
    expect(error).toContain('this is the production address, but the entry is a sandbox');
    expect(error).not.toContain('env:');
  });

  it.each([
    ['production said in words', { environment: 'production', apiBase: `https://${live}` }],
    ['the sandbox of the provider', { apiBase: sandbox }],
    ['a stand-in on this computer', { apiBase: 'http://127.0.0.1:8080' }],
    ['no address', {}],
  ])('accepts %s', async (_n, more) => {
    expect(await read({ ...entry, ...more }, ENV)).toHaveLength(1);
  });
});
