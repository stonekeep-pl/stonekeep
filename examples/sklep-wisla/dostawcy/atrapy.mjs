// Local stand-ins for GetResponse and Fakturownia for the "four services, one case" scenario. SIMULATION.
//
// Written from the public documentation as read on 2026-12-26:
//   https://apireference.getresponse.com/ and https://apidocs.getresponse.com/v3/errors
//   (contacts are searched inside one list; the documentation has no search over the whole account)
//   https://github.com/fakturownia/API/blob/master/README.md
// They show how STONEKEEP reacts. No real service was contacted. The README of Fakturownia describes no
// error codes and no answer to a deletion, so those answers are guesses.
//
// Listens on 127.0.0.1 only, on random ports. Plain Node, no dependencies.
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { URL } from 'node:url';

// Invented values. They open nothing anywhere.
export const STUB_ENV = Object.freeze({
  GETRESPONSE_API_KEY: 'demo-getresponse-key-not-real',
  FAKTUROWNIA_API_TOKEN: 'demo-fakturownia-token-not-real',
});

const ANNA = 'teodozja.krzemieniecka@example.test';
const OTHER = 'wiktoria.pietruszka@example.test';

/** The lists of the account. */
const LISTS = ['NEWS', 'PROMO'];
const contact = (contactId, email, name, campaignId) => ({
  contactId,
  email,
  name,
  campaign: { campaignId, name: campaignId.toLowerCase() },
  createdOn: '2026-01-20T10:00:00+0000',
});
const card = (id, external_id, name, email, phone) => ({
  id,
  external_id,
  name,
  email,
  phone,
  street: 'ul. Fikcyjna 13/7',
  post_code: '00-001',
  city: 'Wymyślin',
  note: 'stały klient',
});
const invoice = (id, client_id, buyer_name) => ({
  id,
  client_id,
  kind: 'vat',
  number: `FV/WISLA/2026/000${id}`,
  issue_date: '2026-03-14',
  buyer_name,
  price_gross: '189.90',
  token: `link-do-faktury-${id}`,
});

async function bodyOf(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * A failure in front of a stub: `{ service, method, path (RegExp), times, how }`.
 * how: a status (401, 404, 409, 429, 503), `broken` (cut JSON in a 200) or `silent_after_change` (the
 * change is made, the connection breaks before the answer).
 */
export async function startStubs() {
  const contacts = [
    contact('kA1', ANNA, 'Teodozja Krzemieniecka', 'NEWS'),
    // The same mailbox, another first name: is it one person?
    contact('kA2', ANNA, 'Kazimierz Krzemieniecki', 'PROMO'),
    contact('kB1', OTHER, 'Wiktoria Pietruszka-Lasek', 'NEWS'),
  ];
  const cards = [
    card(501, '1', 'Teodozja Krzemieniecka', ANNA, '+48 000 000 191'),
    card(502, '2', 'Wiktoria Pietruszka-Lasek', OTHER, '+48 000 000 292'),
  ];
  const invoices = [
    invoice(1, 501, 'Teodozja Krzemieniecka'),
    invoice(2, 502, 'Wiktoria Pietruszka-Lasek'),
    invoice(3, 501, 'Teodozja Krzemieniecka'),
  ];
  const calls = [];
  const faults = [];

  const getresponse = (method, path, q) => {
    const error = (status, code) => [status, { httpStatus: status, code, message: 'symulacja' }];
    if (method === 'GET' && path === '/v3/accounts') return [200, { accountId: 'WISLA1' }];
    const list = /^\/v3\/campaigns\/(\w+)(\/contacts)?$/.exec(path);
    if (method === 'GET' && list) {
      const [, campaignId, inside] = list;
      if (!LISTS.includes(campaignId)) return error(404, 1013);
      if (!inside) return [200, { campaignId, name: campaignId.toLowerCase() }];
      const email = q.get('query[email]') ?? '';
      const size = Number(q.get('perPage') ?? 100);
      const from = (Number(q.get('page') ?? 1) - 1) * size;
      return [
        200,
        contacts
          .filter((c) => c.campaign.campaignId === campaignId && c.email.includes(email))
          .slice(from, from + size),
      ];
    }
    const id = /^\/v3\/contacts\/(\w+)$/.exec(path)?.[1];
    const at = contacts.findIndex((c) => c.contactId === id);
    if (id && method === 'GET')
      return at < 0
        ? error(404, 1013)
        : [200, { ...contacts[at], tags: [], customFieldValues: [] }];
    if (id && method === 'DELETE') {
      if (at < 0) return error(404, 1013);
      contacts.splice(at, 1);
      return [204];
    }
    return undefined;
  };

  const fakturownia = (method, path, q, body) => {
    const missing = [404, { code: 'error', message: 'symulacja' }];
    const page = (rows) => {
      const size = Math.min(Number(q.get('per_page') ?? 25), 100);
      const from = (Number(q.get('page') ?? 1) - 1) * size;
      return [200, rows.slice(from, from + size)];
    };
    if (method === 'GET' && path === '/categories.json') return page([{ id: 1, name: 'ogólna' }]);
    if (method === 'GET' && path === '/clients.json')
      return page(
        cards.filter((c) =>
          q.has('external_id')
            ? c.external_id === q.get('external_id')
            : c.email !== '' && c.email.includes(q.get('email') ?? ''),
        ),
      );
    if (method === 'GET' && path === '/invoices.json')
      return page(invoices.filter((i) => i.client_id === Number(q.get('client_id'))));
    const id = Number(/^\/clients\/(\d+)\.json$/.exec(path)?.[1]);
    const at = cards.findIndex((c) => c.id === id);
    if (id && at < 0) return missing;
    if (id && method === 'GET') return [200, cards[at]];
    if (id && method === 'PUT') {
      Object.assign(cards[at], JSON.parse(body).client);
      return [200, cards[at]];
    }
    if (id && method === 'DELETE') {
      cards.splice(at, 1);
      return [200, { code: 'ok' }];
    }
    return undefined;
  };

  const serve = (service, allowed, answer) =>
    createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = req.method ?? '';
      const path = decodeURIComponent(url.pathname);
      const body = await bodyOf(req);
      const send = (status, value, raw) => {
        res.writeHead(status, { 'content-type': 'application/json', 'x-symulacja': '1' });
        res.end(raw ?? (value === undefined ? undefined : JSON.stringify(value)));
      };
      const call = { service, method, path, status: 0 };
      calls.push(call);
      const reply = (status, value, raw) => {
        call.status = status;
        send(status, value, raw);
      };
      if (!allowed(req.headers)) return reply(401, { httpStatus: 401, code: 1014 });
      const fault = faults.find(
        (f) => f.service === service && f.method === method && f.path.test(path) && f.times > 0,
      );
      if (fault) {
        fault.times--;
        fault.used = (fault.used ?? 0) + 1;
        if (typeof fault.how === 'number') return reply(fault.how, { code: 'symulacja' });
        if (fault.how === 'broken') return reply(200, undefined, '[{"id": 501, "ema');
        answer(method, path, url.searchParams, body);
        call.status = -1;
        return req.socket.destroy();
      }
      const known = answer(method, path, url.searchParams, body);
      if (!known) {
        call.unexpected = true;
        return reply(501, { code: 'not_implemented_in_simulation' });
      }
      return reply(...known);
    });

  const servers = [
    serve(
      'getresponse',
      (h) => h['x-auth-token'] === `api-key ${STUB_ENV.GETRESPONSE_API_KEY}`,
      getresponse,
    ),
    serve(
      'fakturownia',
      (h) => h.authorization === `Bearer ${STUB_ENV.FAKTUROWNIA_API_TOKEN}`,
      fakturownia,
    ),
  ];
  const ports = await Promise.all(
    servers.map(
      (s) =>
        new Promise((ok, fail) => {
          s.once('error', fail);
          s.listen(0, '127.0.0.1', () => ok(s.address().port));
        }),
    ),
  );
  return {
    getresponseUrl: `http://127.0.0.1:${ports[0]}`,
    fakturowniaUrl: `http://127.0.0.1:${ports[1]}`,
    contacts,
    cards,
    invoices,
    calls,
    faults,
    /** Requests that could have changed something. */
    writes: () => calls.filter((c) => c.method !== 'GET'),
    stop: () =>
      Promise.all(
        servers.map(
          (s) =>
            new Promise((ok) => {
              s.close(() => ok());
              s.closeAllConnections();
            }),
        ),
      ),
  };
}
