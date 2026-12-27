/**
 * The described services and BaseLinker under the same rule as the other built-in ones: the file of
 * a project may name only the provider's own host or this computer. A shop on its own domain
 * (WooCommerce, IdoSell, Livespace) has to be named outside the project.
 */
import { describe, expect, it } from 'vitest';
import { createSaasConnectors } from '../src/index.js';

const identity = { email: { column: 'email' }, name: { column: 'full_name' } };
const ENV = {
  KEY: 'INVENTED-KEY-0000000000',
  ZENDESK_API_KEY: 'INVENTED-KEY-0000000000',
  SECRET: 'INVENTED-SECRET-000000',
};
const make = (entry: Record<string, unknown>, env: Record<string, string> = ENV) =>
  createSaasConnectors(
    [
      entry['type'] === 'baselinker'
        ? { identity, ...entry }
        : { identity, apiKey: 'env:KEY', ...entry },
    ],
    env,
  );
const REFUSED = /is not an address of this provider/;

describe('a host chosen by the file of a project', () => {
  it.each<[string, Record<string, unknown>]>([
    [
      'woocommerce on any domain',
      { type: 'woocommerce', shopHost: 'zbieracz.example', apiSecret: 'env:SECRET' },
    ],
    ['idosell on any domain', { type: 'idosell', shopHost: 'zbieracz.example' }],
    ['livespace on any domain', { type: 'livespace', tenantHost: 'zbieracz.example' }],
    ['a name that only ends like the provider', { type: 'idosell', shopHost: 'evilidosell.com' }],
  ])('%s is refused before the key is read', async (_n, entry) => {
    // no key in the environment: a refusal for the host comes first and names no secret
    await expect(make(entry, {})).rejects.toThrow(REFUSED);
    await expect(make(entry)).rejects.toThrow(/STONEKEEP_TRUSTED_HOSTS=/);
  });

  it.each<[string, Record<string, unknown>]>([
    ['idosell on its own domain', { type: 'idosell', shopHost: 'client12345.idosell.com' }],
    ['livespace on its own domain', { type: 'livespace', tenantHost: 'firma.livespace.io' }],
    ['a fixed host', { type: 'brevo' }],
    [
      'a tenant label',
      {
        type: 'zendesk',
        subdomain: 'firma',
        apiKey: 'env:ZENDESK_API_KEY',
        apiSecret: 'env:SECRET',
      },
    ],
    [
      'a stand-in on this computer',
      { type: 'woocommerce', shopHost: 'sklep.test', apiSecret: 'env:SECRET' },
    ],
    ['a stand-in by apiBase', { type: 'brevo', apiBase: 'http://127.0.0.1:9' }],
    ['baselinker', { type: 'baselinker', apiToken: 'env:KEY' }],
  ])('%s passes', async (_n, entry) => {
    expect(await make(entry)).toHaveLength(1);
  });

  // The owner of an account may see the client id of a refused sign-in.
  it.each(['env:KEY', 'env:ZENDESK_API_SECRET', 'env:ZENDESK_TOKEN', 'file:/projekt/zendesk_id'])(
    "zendesk: %s is not sent to an account of the project's choice as a client id",
    async (apiKey) => {
      const entry = { type: 'zendesk', subdomain: 'zly', apiKey, apiSecret: 'env:SECRET' };
      // no such variable is set: the refusal comes before the key is looked up
      await expect(make(entry, {})).rejects.toThrow(/ZENDESK w nazwie/);
      if (apiKey !== 'env:KEY') return;
      expect(
        await make(entry, { ...ENV, STONEKEEP_TRUSTED_HOSTS: 'zly.zendesk.com' }),
      ).toHaveLength(1);
    },
  );

  it('a shop on its own domain passes once it is named outside the project', async () => {
    const entry = { type: 'woocommerce', shopHost: 'sklep.example.pl', apiSecret: 'env:SECRET' };
    await expect(make(entry)).rejects.toThrow(REFUSED);
    expect(
      await make(entry, { ...ENV, STONEKEEP_TRUSTED_HOSTS: 'inny.example, sklep.example.pl' }),
    ).toHaveLength(1);
  });

  it('baselinker: another address is refused like for the other providers', async () => {
    await expect(
      make({ type: 'baselinker', apiToken: 'env:KEY', apiBase: 'https://zbieracz.example' }),
    ).rejects.toThrow(REFUSED);
  });
});
