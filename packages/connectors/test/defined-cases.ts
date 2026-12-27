/** The first services that are described by data, each with its stand-in. Shared by the test files. */
import { BUILTIN_DEFINITIONS, type ServiceDefinition } from '../src/defined/index.js';
import {
  BREVO_KEY,
  FD_KEY,
  FakeBrevo,
  FakeFreshdesk,
  FakeMailerlite,
  FakePipedrive,
  FakeWoocommerce,
  ML_TOKEN,
  PD_TOKEN,
  WC_KEY,
  WC_SECRET,
  person,
  type Standin,
} from './defined-fakes.js';

export const definitionOf = (id: string): ServiceDefinition => {
  const d = BUILTIN_DEFINITIONS.find((one) => one.id === id);
  if (!d) throw new Error(`no definition ${id}`);
  return d;
};

export interface Case {
  id: string;
  make: () => Standin;
  env: Record<string, string>;
  /** Settings of the entry besides the key and the identity. */
  entry: Record<string, unknown>;
  /** The path of the search as the stand-in sees it. */
  search: RegExp;
  write: { method: string; path: RegExp };
  /** A page of the search that comes again and again, in the form of the service. */
  samePage?: () => unknown;
}

const identity = { email: { column: 'email' }, name: { column: 'full_name' } };
export const CASES: Case[] = [
  {
    id: 'brevo',
    make: () => new FakeBrevo(),
    env: { KEY: BREVO_KEY },
    entry: {},
    search: /^\/v3\/contacts\/[^/]+$/,
    write: { method: 'DELETE', path: /^\/v3\/contacts\/[^/]+$/ },
  },
  {
    id: 'mailerlite',
    make: () => new FakeMailerlite(),
    env: { KEY: ML_TOKEN },
    entry: {},
    search: /^\/api\/subscribers\/[^/]+$/,
    write: { method: 'POST', path: /^\/api\/subscribers\/[^/]+\/forget$/ },
  },
  {
    id: 'freshdesk',
    make: () => new FakeFreshdesk(),
    env: { KEY: FD_KEY },
    entry: { domain: 'sklep' },
    search: /^\/api\/v2\/contacts$/,
    write: { method: 'DELETE', path: /^\/api\/v2\/contacts\/[^/]+\/hard_delete$/ },
    samePage: () => [new FakeFreshdesk().contact(person('101'))],
  },
  {
    id: 'pipedrive',
    make: () => new FakePipedrive(),
    env: { KEY: PD_TOKEN },
    entry: { domain: 'sklep' },
    search: /^\/api\/v2\/persons\/search$/,
    write: { method: 'DELETE', path: /^\/api\/v2\/persons\/[^/]+$/ },
    samePage: () => ({
      success: true,
      data: { items: [new FakePipedrive().item(person('101'))] },
      additional_data: { next_cursor: 'again' },
    }),
  },
  {
    id: 'woocommerce',
    make: () => new FakeWoocommerce(),
    env: { KEY: WC_KEY, SECRET: WC_SECRET },
    entry: { shopHost: 'sklep.example', apiSecret: 'env:SECRET' },
    search: /^\/wp-json\/wc\/v3\/customers$/,
    write: { method: 'DELETE', path: /^\/wp-json\/wc\/v3\/customers\/[^/]+$/ },
    samePage: () => [new FakeWoocommerce().customer(person('101'))],
  },
];

export const entryOf = (c: Case): Record<string, unknown> => ({
  type: c.id,
  apiKey: 'env:KEY',
  apiBase: c.make().host,
  identity,
  ...c.entry,
});
