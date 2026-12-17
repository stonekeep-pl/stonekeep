// Local stand-ins for PayU and Przelewy24 for the "Sklep Wisla" demo. SIMULATION.
//
// These stubs show how STONEKEEP behaves (what its connectors send, what they count, what they
// delete). They do not show how PayU or Przelewy24 behave: the answers are invented from the
// connectors' own expectations and from the public documentation as read on 2026-12-15, and no
// real provider was contacted. Wrong credentials, error codes and edge cases are guesses.
//
// Listens on 127.0.0.1 only, on random ports. Plain Node, no dependencies.
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { URL, URLSearchParams } from 'node:url';

// Invented values for the demo only. They open nothing anywhere.
export const DEMO_PAYU_CLIENT_ID = '000001';
export const DEMO_PAYU_CLIENT_SECRET = 'demo-payu-secret-not-real';
export const DEMO_P24_POS_ID = '345678';
export const DEMO_P24_API_KEY = 'demo-p24-key-not-real';

/** Environment for `env:` secret references in the connector config (names are a contract with it). */
export const STUB_ENV = Object.freeze({
  PAYU_CLIENT_ID: DEMO_PAYU_CLIENT_ID,
  PAYU_CLIENT_SECRET: DEMO_PAYU_CLIENT_SECRET,
  P24_API_KEY: DEMO_P24_API_KEY,
});

/** Invented customers. `number` is what `calls` records instead of an e-mail or an id. */
export const DEMO_CUSTOMERS = Object.freeze([
  { number: 1, email: 'teodozja.krzemieniecka@example.test', extCustomerId: '1' },
  { number: 2, email: 'wiktoria.pietruszka@example.test', extCustomerId: '2' },
]);

const INITIAL_TOKENS = { 1: ['DEMO-TOK-1A', 'DEMO-TOK-1B'], 2: ['DEMO-TOK-2A'] };
const HEADERS = { 'x-symulacja': '1' };

function send(res, status, body) {
  const headers = { ...HEADERS };
  let payload;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  res.writeHead(status, headers);
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function basicMatches(header, user, password) {
  const expected = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  return header === expected;
}

/**
 * @returns {Promise<{payuUrl: string, p24Url: string, calls: Array<{service: string, method: string, path: string, customer: number | null, unexpected?: true}>, tokens: (name: 'klient1' | 'klient2') => string[], stop: () => Promise<void>}>}
 */
export async function startStubs() {
  const calls = [];
  const tokens = new Map(Object.entries(INITIAL_TOKENS).map(([k, v]) => [Number(k), [...v]]));
  // access token -> customer number (0 = client credentials, no customer)
  const sessions = new Map();
  let sessionSeq = 0;
  const record = (service, method, path, customer = null, unexpected = false) =>
    calls.push({ service, method, path, customer, ...(unexpected ? { unexpected: true } : {}) });

  const payu = createServer(async (req, res) => {
    const method = req.method ?? '';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    try {
      if (method === 'POST' && path === '/pl/standard/user/oauth/authorize') {
        const form = new URLSearchParams(await readBody(req));
        if (
          form.get('client_id') !== DEMO_PAYU_CLIENT_ID ||
          form.get('client_secret') !== DEMO_PAYU_CLIENT_SECRET
        ) {
          record('payu', method, path);
          return send(res, 401, { error: 'invalid_client' });
        }
        let customer = 0;
        if (form.get('grant_type') === 'trusted_merchant') {
          const found = DEMO_CUSTOMERS.find(
            (c) => c.email === form.get('email') && c.extCustomerId === form.get('ext_customer_id'),
          );
          if (!found) {
            record('payu', method, path);
            return send(res, 400, { error: 'invalid_grant' });
          }
          customer = found.number;
        } else if (form.get('grant_type') !== 'client_credentials') {
          record('payu', method, path);
          return send(res, 400, { error: 'unsupported_grant_type' });
        }
        const access = `demo-session-${++sessionSeq}`;
        sessions.set(access, customer);
        record('payu', method, path, customer || null);
        return send(res, 200, {
          access_token: access,
          token_type: 'bearer',
          expires_in: 43199,
          grant_type: form.get('grant_type'),
        });
      }

      const auth = String(req.headers.authorization ?? '');
      const customer = sessions.get(auth.replace(/^Bearer /, '')) ?? 0;

      if (method === 'GET' && path === '/api/v2_1/paymethods') {
        record('payu', method, path, customer || null);
        if (!customer) return send(res, 401, { status: { statusCode: 'UNAUTHORIZED' } });
        return send(res, 200, {
          status: { statusCode: 'SUCCESS' },
          cardTokens: tokens.get(customer).map((value) => ({ value })),
          blikTokens: [],
        });
      }

      const del = /^\/api\/v2_1\/tokens\/([^/]+)$/.exec(path);
      if (method === 'DELETE' && del) {
        record('payu', method, '/api/v2_1/tokens/{token}', customer || null);
        if (!customer) return send(res, 401, { status: { statusCode: 'UNAUTHORIZED' } });
        const token = decodeURIComponent(del[1]);
        const own = tokens.get(customer);
        // A token of another customer is as "not found" as an unknown one.
        if (!own.includes(token)) return send(res, 404, { status: { statusCode: 'NOT_FOUND' } });
        tokens.set(
          customer,
          own.filter((t) => t !== token),
        );
        return send(res, 204);
      }
    } catch {
      return send(res, 400, { error: 'bad_request' });
    }
    record('payu', method, path.slice(0, 200), null, true);
    return send(res, 501, { error: 'not_implemented_in_simulation' });
  });

  const p24 = createServer((req, res) => {
    const method = req.method ?? '';
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    // The real API has no customer object and no erase call, so nothing else exists here.
    if (method === 'GET' && path === '/api/v1/testAccess') {
      record('p24', method, path);
      if (!basicMatches(req.headers.authorization, DEMO_P24_POS_ID, DEMO_P24_API_KEY))
        return send(res, 401, { error: 'unauthorized' });
      return send(res, 200, { data: true });
    }
    record('p24', method, path.slice(0, 200), null, true);
    return send(res, 501, { error: 'not_implemented_in_simulation' });
  });

  const servers = [payu, p24];
  const listen = (s) =>
    new Promise((resolve, reject) => {
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => resolve(s.address().port));
    });
  try {
    const [payuPort, p24Port] = await Promise.all(servers.map(listen));
    return {
      payuUrl: `http://127.0.0.1:${payuPort}`,
      p24Url: `http://127.0.0.1:${p24Port}`,
      calls,
      /** Tokens left for 'klient1' or 'klient2'. */
      tokens: (name) => [...(tokens.get(Number(/^klient([12])$/.exec(name)?.[1])) ?? [])],
      stop: () =>
        Promise.all(
          servers.map(
            (s) =>
              new Promise((resolve) => {
                if (!s.listening) return resolve();
                s.close(() => resolve());
                s.closeAllConnections();
              }),
          ),
        ).then(() => undefined),
    };
  } catch (e) {
    servers.forEach((s) => s.close());
    throw e;
  }
}
