/**
 * The whole run with the real Stripe connector against the local FakeStripe: what has to be settled
 * at the provider stops the run while the person is still in the database. PGlite, synthetic data.
 */
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConsentLedger } from '@stonekeep/core/consent';
import { PostgresConnector, loadEngineContext, parseConnectorConfig } from '@stonekeep/core/engine';
import {
  CONNECTOR_YAML,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import {
  consentLedgerStep,
  createSaasConnectors,
  runDeletion,
  type DeletionOptions,
  type DeletionReport,
} from '../src/index.js';
import { FakeStripe, testHttp } from './fakes.js';

const UUID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const ANNA = 'cus_Anna00000001';
const { pii } = loadEngineContext(CONNECTOR_YAML);
const server = setupServer();
let harness: PgHarness;
let url: string;
let stripe: FakeStripe;
let ledger: ConsentLedger;

beforeAll(async () => {
  harness = await startHarness();
  server.listen({ onUnhandledRequest: 'bypass' });
}, 60_000);
afterAll(async () => {
  server.close();
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
  await sql(
    url,
    `CREATE TABLE users (id uuid PRIMARY KEY, email text, stripe_customer_id text);
     INSERT INTO users VALUES ('${UUID}', 'anna@x.pl', '${ANNA}')`,
  );
  stripe = new FakeStripe();
  stripe.validKey = ['sk', 'live', '51StonekeepFakeKey0000000000'].join('_'); // fake, split so secret scanners do not flag it
  customer(ANNA);
  server.resetHandlers(...stripe.handlers());
  ledger = ConsentLedger.open(':memory:', { secret: 'synthetic-ledger-secret-0123456789' });
  ledger.record({ subject: UUID, purpose: 'marketing', action: 'granted' });
});

const customer = (id: string): void => {
  stripe.customers.set(id, {
    id,
    object: 'customer',
    email: 'anna@x.pl',
    name: 'Anna',
    phone: null,
    description: null,
    address: null,
    shipping: null,
    preferred_locales: [],
    metadata: {},
  });
};
const approve = (connector: string, resource: string) => ({
  connector,
  resource,
  reference: 'ROPA',
  approvedBy: 'właściciel sklepu',
  approvedOn: '2026-01-01',
});

async function run(over: Partial<DeletionOptions> = {}): Promise<DeletionReport> {
  const saas = await createSaasConnectors(
    [
      {
        type: 'stripe',
        apiKey: 'env:SK',
        allowLiveMode: true,
        identity: {
          customerId: { column: 'stripe_customer_id' },
          email: { column: 'email' },
        },
      },
    ],
    { SK: stripe.validKey },
    { http: testHttp() },
  );
  const { config } = parseConnectorConfig(
    'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n' +
      'saas: [{ type: stripe, identity: { customerId: { column: stripe_customer_id } } }]\n',
    'stonekeep.connector.yaml',
  );
  return runDeletion({
    database: new PostgresConnector({ config, url, pii }),
    saas,
    subject: UUID,
    mode: 'delete',
    dryRun: false,
    acceptedAccounts: { stripe: 'acct_FakeShop/live' },
    postErasure: [consentLedgerStep(ledger)],
    retentionApprovals: [
      approve('stripe', 'guest_payment'),
      // the shop never saved cards the older way: decided once, like the payments of guests
      approve('stripe', 'legacy_source'),
      approve('consent-ledger', 'subject_hmac'),
    ],
    ...over,
  });
}
const people = async (): Promise<number> => (await sql(url, 'SELECT 1 FROM users')).length;
const writes = (): number => stripe.requests.filter((r) => r.method !== 'GET').length;

describe('before the database is touched', () => {
  it('honest use: everything is erased and the request can be closed', async () => {
    const r = await run();
    expect(r.connectors[0]?.error).toBeUndefined();
    expect(r.request.nextActions).toEqual([]);
    expect(r.request.decision).toBe('closable');
    expect([await people(), stripe.customers.get(ANNA)?.name]).toEqual([0, null]);
    expect(ledger.status(UUID).erased).toBe(true);
  });

  it('an active subscription: stopped, the person and the customer are still there', async () => {
    stripe.subscriptions.push({ id: 'sub_1', customer: ANNA, status: 'active' });
    const dry = await run({ dryRun: true });
    expect(dry.request.resources).toContainEqual(
      expect.objectContaining({ resource: 'subscription', cause: 'active_subscription' }),
    );
    const r = await run();
    expect(r).toMatchObject({ status: 'failed', stopped: { reason: 'provider_not_ready' } });
    expect(r.stopped?.messagePl).toMatch(/subskrypcje.*panelu Stripe/s);
    expect([await people(), writes(), ledger.status(UUID).erased]).toEqual([1, 0, false]);
    // Ended in the panel: now it runs.
    stripe.subscriptions = [{ id: 'sub_1', customer: ANNA, status: 'canceled' }];
    expect((await run()).stopped).toBeUndefined();
    expect(await people()).toBe(0);
  });

  it('the provider cannot be asked: stopped as well', async () => {
    stripe.fail('GET /v1/subscriptions', 503, 99);
    expect((await run()).stopped?.reason).toBe('provider_not_ready');
    expect([await people(), writes()]).toEqual([1, 0]);
  });

  it('several customers and no id in the row: asks, and a named list goes through', async () => {
    await sql(url, 'UPDATE users SET stripe_customer_id = NULL');
    customer('cus_Anna00000002');
    const r = await run();
    expect(r.stopped?.messagePl).toContain('otherCustomerIds');
    expect(JSON.stringify(r)).not.toMatch(/cus_Anna|anna@x/);
    expect([await people(), writes()]).toEqual([1, 0]);
    const named = await run({
      identityOverrides: { stripe: { otherCustomerIds: `${ANNA},cus_Anna00000002` } },
    });
    expect(named.stopped).toBeUndefined();
    expect([...stripe.customers.values()].map((c) => c.name)).toEqual([null, null]);
  });

  it('finishing an earlier run asks as well, and its code stays valid', async () => {
    stripe.fail('POST /v1/customers', 400, 1);
    let code = '';
    const first = await run({ onFinishCode: (c) => (code = c) });
    expect([first.status, await people()]).toEqual(['partial', 0]);
    const finish = {
      finishEarlierErasure: code,
      identityOverrides: { stripe: { customerId: ANNA } },
    };
    stripe.subscriptions.push({ id: 'sub_1', customer: ANNA, status: 'trialing' });
    expect((await run(finish)).stopped?.reason).toBe('provider_not_ready');
    expect(stripe.customers.get(ANNA)?.name).toBe('Anna');
    stripe.subscriptions = [];
    expect((await run(finish)).stopped).toBeUndefined();
    expect(stripe.customers.get(ANNA)?.name).toBeNull();
  });

  it('the key typed in capital letters also ends the consent', async () => {
    const r = await run({ subject: UUID.toUpperCase() });
    expect(r.request.decision).toBe('closable');
    expect(await people()).toBe(0);
    expect(ledger.status(UUID)).toMatchObject({ erased: true, purposes: {} });
  });
});
