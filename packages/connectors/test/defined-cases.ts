/** The first services that are described by data, each with its stand-in. Shared by the test files. */
import {
  serviceDefinitionSchema,
  type ServiceDefinition,
  type ServiceDefinitionInput,
} from '../src/defined/index.js';
import { brevo } from '../src/defined/services/brevo.js';
import { freshdesk } from '../src/defined/services/freshdesk.js';
import { mailerlite } from '../src/defined/services/mailerlite.js';
import { pipedrive } from '../src/defined/services/pipedrive.js';
import { woocommerce } from '../src/defined/services/woocommerce.js';
import { MODULE_CASES } from './defined-cases/index.js';
import {
  ALICE,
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

/** The description of a case, checked like the program checks it. */
export const definitionOf = (c: Case): ServiceDefinition =>
  serviceDefinitionSchema.parse(c.definition);

export const HER_PHONE = '+48 600 100 200';
/** Her, as the shop knows her: what leads to the record, and her name. */
export const herOf = (c: Case): Record<string, string> =>
  c.definition.record.find.by === 'phone'
    ? { phone: HER_PHONE, name: 'Alice Liddell' }
    : { email: ALICE, name: 'Alice Liddell' };
/** Only what leads to the record: no name to compare. */
export const keyOf = (c: Case): Record<string, string> =>
  c.definition.record.find.by === 'phone' ? { phone: HER_PHONE } : { email: ALICE };
export const nobodyOf = (c: Case): Record<string, string> =>
  c.definition.record.find.by === 'phone'
    ? { phone: '+48 600 999 999' }
    : { email: 'nobody@wonderland-mail.net' };

export interface Case {
  id: string;
  definition: ServiceDefinitionInput;
  make: () => Standin;
  env: Record<string, string>;
  /** Settings of the entry besides the key and the identity. */
  entry: Record<string, unknown>;
  /** The path of the search as the stand-in sees it. */
  search: RegExp;
  /** The path where a key is exchanged for a token: the only POST that is neither a search nor a write. */
  tokenPath?: RegExp;
  /** The service keeps an address once, so its list search answers with one record or none. */
  single?: true;
  /** `POST` for a search that goes as a JSON body. */
  searchMethod?: 'POST';
  write: { method: string; path: RegExp };
  /** A page of the search that comes again and again, in the form of the service. */
  samePage?: () => unknown;
}

export const CASES: Case[] = [
  {
    id: 'brevo',
    definition: brevo,
    make: () => new FakeBrevo(),
    env: { KEY: BREVO_KEY },
    entry: {},
    search: /^\/v3\/contacts\/[^/]+$/,
    write: { method: 'DELETE', path: /^\/v3\/contacts\/[^/]+$/ },
  },
  {
    id: 'mailerlite',
    definition: mailerlite,
    make: () => new FakeMailerlite(),
    env: { KEY: ML_TOKEN },
    entry: {},
    search: /^\/api\/subscribers\/[^/]+$/,
    write: { method: 'POST', path: /^\/api\/subscribers\/[^/]+\/forget$/ },
  },
  {
    id: 'freshdesk',
    definition: freshdesk,
    make: () => new FakeFreshdesk(),
    env: { KEY: FD_KEY },
    entry: { domain: 'sklep' },
    search: /^\/api\/v2\/contacts$/,
    write: { method: 'DELETE', path: /^\/api\/v2\/contacts\/[^/]+\/hard_delete$/ },
    samePage: () => [new FakeFreshdesk().contact(person('101'))],
  },
  {
    id: 'pipedrive',
    definition: pipedrive,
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
    definition: woocommerce,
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
  identity:
    c.definition.record.find.by === 'phone'
      ? { phone: { column: 'phone' }, name: { column: 'full_name' } }
      : { email: { column: 'email' }, name: { column: 'full_name' } },
  ...c.entry,
});

/** Every case: the first five and one per module. */
export const ALL_CASES: readonly Case[] = [...CASES, ...MODULE_CASES];
