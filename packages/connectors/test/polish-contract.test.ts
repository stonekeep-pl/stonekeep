/** The plugin contract for GetResponse and Fakturownia. Their own rules: polish-services.test.ts. */
import { fakturowniaPlugin, getresponsePlugin } from '../src/index.js';
import {
  LEAK_MARKER,
  describePluginContract,
  type ContractFake,
  type FaultRule,
} from './contract.js';
import {
  ALICE,
  FA_TOKEN,
  FakeFakturownia,
  FakeGetresponse,
  GR_KEY,
  card,
  contact,
  faEntry,
  grEntry,
  invoice,
  type Contact,
} from './polish-fakes.js';

const grFake = (contacts?: Contact[]): ContractFake => {
  const g = new FakeGetresponse();
  if (contacts) g.contacts = contacts;
  return {
    handlers: g.handlers(),
    snapshot: () => JSON.stringify(g.contacts),
    held: () => ({ contact: g.contacts.map((c) => c.contactId) }),
  };
};
const full = (path: string, row: (i: number) => unknown): FaultRule => ({
  match: (r) => r.method === 'GET' && r.path === path,
  respond: { status: 200, body: Array.from({ length: 100 }, (_, i) => row(i)) },
});

describePluginContract({
  plugin: getresponsePlugin,
  entry: grEntry,
  env: { GR_KEY },
  identity: { email: ALICE, name: 'Alice Liddell' },
  fake: () => grFake(),
  writes: 'erase',
  evidence: {
    'contact.search': { request: { method: 'GET', path: /^\/v3\/campaigns\/[^/]+\/contacts$/ } },
    'contact.export': { copy: 'contact' },
    'contact.unsubscribe': { request: { method: 'POST', path: /^\/v3\/contacts/ } },
    'contact.erase': { request: { method: 'DELETE', path: /^\/v3\/contacts\/[^/]+$/ } },
    'contact.confirm': { step: { action: /^confirm$/, resource: 'contact' } },
    'other_contact.search': {
      request: { method: 'GET', path: /^\/v3\/campaigns\/[^/]+\/contacts$/ },
    },
    'other_list.manual': { coverage: { state: 'unknown', resource: 'other_list' } },
    'inactive_contact.manual': { coverage: { state: 'unknown', resource: 'inactive_contact' } },
    'contact_activity.manual': { coverage: { state: 'unknown', resource: 'contact_activity' } },
    'shop_customer.manual': { coverage: { state: 'unknown', resource: 'shop_customer' } },
  },
  // Nobody knows how GetResponse compares letters, so "not found" is no "not there".
  absent: { identity: { email: 'nobody@wonderland-mail.net' }, expect: 'not_executed' },
  ambiguous: {
    identity: { email: ALICE },
    fake: () => grFake([contact('c1'), contact('c2', ALICE, 'PROMO', 'Henry Liddell')]),
  },
  partial: {
    // Two records are a question, so a person has answered it.
    identity: { email: ALICE, name: 'Alice Liddell', contactIds: 'wszystkie' },
    fake: () => grFake([contact('c1'), contact('c2', ALICE, 'PROMO')]),
  },
  incomplete: [
    {
      name: 'contacts',
      rules: [full('/v3/campaigns/NEWS/contacts', (i) => contact(`loop${i}`, ALICE, 'NEWS'))],
    },
  ],
  notFound: {
    wrongPath: {
      rules: [
        {
          match: (r) => r.method === 'GET',
          respond: { status: 404, body: { message: LEAK_MARKER } },
        },
      ],
    },
  },
  notApplicable: { 'notfound.undocumented': 'the API documents 404 with the code 1013' },
});

const faFake = (prepare?: (f: FakeFakturownia) => void): ContractFake => {
  const f = new FakeFakturownia();
  prepare?.(f);
  return {
    handlers: f.handlers(),
    snapshot: () => JSON.stringify([f.cards, f.invoices]),
    held: () => ({
      client_card: f.cards.map((c) => String(c.id)),
      client_contact: f.cards.filter((c) => c.email !== '').map((c) => String(c.id)),
    }),
  };
};
/** One card with invoices and one without, both of this person. */
const twoCards = (f: FakeFakturownia): void => {
  f.cards.push(card(103, { external_id: '' }));
};
const BOTH = { externalId: '1', email: ALICE, clientIds: '101,103' };

describePluginContract({
  plugin: fakturowniaPlugin,
  entry: faEntry,
  env: { FA_TOKEN },
  identity: BOTH,
  fake: () => faFake(twoCards),
  writes: 'erase',
  evidence: {
    'client_card.search': { request: { method: 'GET', path: /^\/clients\.json$/ } },
    'client_card.export': { copy: 'client_card' },
    'client_card.erase': { request: { method: 'DELETE', path: /^\/clients\/\d+\.json$/ } },
    'client_card.confirm': { step: { action: /^confirm$/, resource: 'client_card' } },
    'client_contact.search': { request: { method: 'GET', path: /^\/clients\/\d+\.json$/ } },
    'client_contact.erase': { request: { method: 'PUT', path: /^\/clients\/\d+\.json$/ } },
    'client_contact.confirm': { step: { action: /^confirm$/, resource: 'client_contact' } },
    'other_client.search': { request: { method: 'GET', path: /^\/clients\.json$/ } },
    'invoice.search': { request: { method: 'GET', path: /^\/invoices\.json$/ } },
    'invoice.export': { copy: 'invoice' },
    // Declared as not implemented, so seeing this request would be an error.
    'invoice.erase': { request: { method: 'DELETE', path: /^\/invoices/ } },
    'invoice_not_linked.manual': { coverage: { state: 'unknown', resource: 'invoice_not_linked' } },
    'cost_invoice.manual': { coverage: { state: 'unknown', resource: 'cost_invoice' } },
  },
  // The number of the shop is looked up through a filter of the list of clients. On a real account
  // (2026-12-27) that search missed cards that were there, so an empty answer is no "not there".
  absent: {
    identity: { externalId: '99', email: 'nobody@wonderland-mail.net' },
    expect: 'not_executed',
  },
  ambiguous: {
    identity: { email: ALICE },
    fake: () => faFake(twoCards),
  },
  partial: { identity: BOTH, fake: () => faFake(twoCards) },
  incomplete: [
    { name: 'clients', rules: [full('/clients.json', (i) => card(i))] },
    { name: 'invoices', rules: [full('/invoices.json', (i) => invoice(i, 101))] },
  ],
  notFound: {
    undocumented: {
      rules: [{ match: (r) => r.method === 'GET', respond: { status: 404 } }],
    },
  },
  notApplicable: { 'notfound.wrong_path': 'no 404 is documented: see notfound.undocumented' },
});
