// Tests of the PayU / Przelewy24 stand-ins, with the real connectors from packages/connectors/dist.
// They show how Stonekeep behaves against the stubs, not how the providers behave.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { after, before, describe, it } from 'node:test';
import { createSaasConnectors } from '../../packages/connectors/dist/index.js';
import {
  DEMO_CUSTOMERS,
  DEMO_P24_API_KEY,
  DEMO_P24_POS_ID,
  DEMO_PAYU_CLIENT_SECRET,
  STUB_ENV,
  startStubs,
} from './atrapy.mjs';

const { fetch } = globalThis;
const ENV = STUB_ENV;
const fast = { retry: { maxAttempts: 1 }, timeoutMs: 5000 };

async function connectors(stubs) {
  return createSaasConnectors(
    [
      {
        type: 'payu',
        clientId: 'env:PAYU_CLIENT_ID',
        clientSecret: 'env:PAYU_CLIENT_SECRET',
        identity: { email: { column: 'email' }, extCustomerId: { column: 'ext_id' } },
        apiBase: stubs.payuUrl,
      },
      {
        type: 'przelewy24',
        posId: DEMO_P24_POS_ID,
        apiKey: 'env:P24_API_KEY',
        apiBase: stubs.p24Url,
      },
    ],
    ENV,
    { http: fast },
  );
}
const identity = (c) => ({ email: c.email, extCustomerId: c.extCustomerId });
const [c1, c2] = DEMO_CUSTOMERS;
const cardCount = (outcome) => outcome.steps.find((s) => s.resource === 'card_token').count;

async function listTokens(stubs, who) {
  const [payu] = await connectors(stubs);
  const before = stubs.calls.length;
  const out = await payu.erase(identity(who), 'delete', { dryRun: true });
  stubs.calls.length = before; // listing is not what the test asserts on
  return cardCount(out);
}

describe('PayU and P24 stubs with the real connectors', () => {
  let stubs;
  before(async () => {
    stubs = await startStubs();
  });
  after(async () => {
    await stubs.stop();
  });

  it('verifies credentials of both providers', async () => {
    const [payu, p24] = await connectors(stubs);
    await payu.verifyCredentials();
    await p24.verifyCredentials();
  });

  it('rejects wrong credentials', async () => {
    const bad = await createSaasConnectors(
      [
        {
          type: 'przelewy24',
          posId: DEMO_P24_POS_ID,
          apiKey: 'env:P24_API_KEY',
          apiBase: stubs.p24Url,
        },
      ],
      { P24_API_KEY: 'wrong' },
      { http: fast },
    );
    await assert.rejects(bad[0].verifyCredentials(), /401/);
  });

  it('dry run counts tokens and changes nothing', async () => {
    const [payu] = await connectors(stubs);
    const out = await payu.erase(identity(c1), 'delete', { dryRun: true });
    assert.equal(cardCount(out), 2);
    assert.equal(stubs.calls.filter((c) => c.method === 'DELETE').length, 0);
    assert.equal(await listTokens(stubs, c1), 2);
    assert.equal(await listTokens(stubs, c2), 1);
  });

  it('the run deletes exactly the tokens of customer 1', async () => {
    const [payu] = await connectors(stubs);
    stubs.calls.length = 0;
    const out = await payu.erase(identity(c1), 'delete', { dryRun: false });
    assert.equal(cardCount(out), 2);
    const deletes = stubs.calls.filter((c) => c.method === 'DELETE');
    assert.equal(deletes.length, 2);
    assert.ok(deletes.every((c) => c.customer === 1 && c.path === '/api/v2_1/tokens/{token}'));
    assert.equal(stubs.calls.filter((c) => c.customer === 2).length, 0);
    assert.equal(await listTokens(stubs, c1), 0);
    assert.deepEqual(stubs.tokens('klient1'), []);
    assert.equal(stubs.tokens('klient2').length, 1);
  });

  it('the token of customer 2 survives', async () => {
    assert.equal(await listTokens(stubs, c2), 1);
  });

  it('a repeated run finds nothing', async () => {
    const [payu] = await connectors(stubs);
    stubs.calls.length = 0;
    const out = await payu.erase(identity(c1), 'delete', { dryRun: false });
    assert.equal(cardCount(out), 0);
    assert.equal(stubs.calls.filter((c) => c.method === 'DELETE').length, 0);
  });

  it('P24 only answers testAccess and is reported as manual', async () => {
    const [, p24] = await connectors(stubs);
    stubs.calls.length = 0;
    const out = await p24.erase(identity(c1), 'delete', { dryRun: false });
    assert.equal(out.status, 'skipped');
    assert.deepEqual(stubs.calls, []);
    await p24.verifyCredentials();
    assert.deepEqual(
      stubs.calls.map((c) => `${c.service} ${c.method} ${c.path}`),
      ['p24 GET /api/v1/testAccess'],
    );
  });

  it('every response carries x-symulacja, unknown requests get 501 and are recorded', async () => {
    stubs.calls.length = 0;
    const cases = [
      [stubs.payuUrl, 'GET', '/nic'],
      [stubs.payuUrl, 'PUT', '/api/v2_1/paymethods'],
      [stubs.p24Url, 'POST', '/api/v1/transaction/erase'],
      [stubs.p24Url, 'DELETE', '/api/v1/customer/1'],
    ];
    for (const [base, method, path] of cases) {
      const r = await fetch(base + path, { method });
      assert.equal(r.status, 501);
      assert.equal(r.headers.get('x-symulacja'), '1');
    }
    assert.equal(stubs.calls.length, cases.length);
    assert.ok(stubs.calls.every((c) => c.unexpected === true));
    const known = await fetch(stubs.p24Url + '/api/v1/testAccess', {
      headers: {
        authorization: `Basic ${Buffer.from(`${DEMO_P24_POS_ID}:${DEMO_P24_API_KEY}`).toString('base64')}`,
      },
    });
    assert.equal(known.headers.get('x-symulacja'), '1');
  });

  it('calls hold no secret, e-mail or token value', () => {
    const text = JSON.stringify(stubs.calls);
    for (const v of [
      DEMO_PAYU_CLIENT_SECRET,
      DEMO_P24_API_KEY,
      'example.test',
      'DEMO-TOK',
      'Bearer',
    ])
      assert.ok(!text.includes(v), v);
  });

  it('listens on 127.0.0.1 only', async () => {
    for (const url of [stubs.payuUrl, stubs.p24Url]) {
      const { hostname, port } = new URL(url);
      assert.equal(hostname, '127.0.0.1');
      const refused = (host) =>
        new Promise((resolve) => {
          const s = connect({ host, port: Number(port), timeout: 500 });
          s.once('timeout', () => (s.destroy(), resolve(true)));
          s.once('connect', () => (s.destroy(), resolve(false)));
          s.once('error', () => resolve(true));
        });
      assert.ok(await refused('::1'), 'reachable on ::1');
      for (const list of Object.values(networkInterfaces()))
        for (const a of list ?? [])
          if (a.family === 'IPv4' && !a.internal)
            assert.ok(await refused(a.address), `reachable on ${a.address}`);
    }
  });
});

describe('stop', () => {
  it('closes at once, also with a keep-alive connection open', async () => {
    const s = await startStubs();
    const { Agent } = await import('node:http');
    const agent = new Agent({ keepAlive: true });
    await new Promise((resolve, reject) => {
      import('node:http').then(({ get }) =>
        get(s.p24Url + '/nic', { agent }, (r) => (r.resume(), r.on('end', resolve))).on(
          'error',
          reject,
        ),
      );
    });
    const t = Date.now();
    await s.stop();
    assert.ok(Date.now() - t < 1000);
    agent.destroy();
    await assert.rejects(fetch(s.payuUrl + '/nic'));
  });
});

describe('agreement with the shop project', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  it('customers match seed.sql', () => {
    const seed = read('./projekt/dane/seed.sql');
    for (const c of DEMO_CUSTOMERS)
      assert.match(seed, new RegExp(`\\(${c.extCustomerId}, '${c.email}'`));
  });
  it('posId matches stonekeep.connector.yaml', () => {
    assert.match(
      read('./projekt/stonekeep.connector.yaml'),
      new RegExp(`posId: ['"]${DEMO_P24_POS_ID}['"]`),
    );
  });
});
