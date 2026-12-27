/**
 * "Nobody found" may be said only for the exact documented form of an empty result. Any other
 * answer (a 404 of a proxy, a row that cannot be read, an error inside a 200, a total that does not
 * agree with what was read) ends as "nie wiadomo, sprawdź ręcznie".
 */
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ALL_CASES, type Case } from './defined-cases.js';
import { FakeHubspot, hubspotCase } from './defined-cases/hubspot.js';
import { FakeIdosell, idosellCase } from './defined-cases/idosell.js';
import { FakeInpost, inpostCase } from './defined-cases/inpost.js';
import { FakeSendgrid, sendgridCase } from './defined-cases/sendgrid.js';
import {
  FakeShopify,
  SHOPIFY_SEARCH,
  shopifyCase,
  shopifyCustomer,
} from './defined-cases/shopify.js';
import { ALICE, FakeBrevo, FakeMailerlite, person } from './defined-fakes.js';
import { addressForm, readAsPolish } from '../src/defined/connector.js';
import { FakeSmsapi, smsapiCase } from './defined-cases/smsapi.js';
import { connect, of, run, server, useServer } from './defined-suite.js';

useServer();
const HER = { email: ALICE, name: 'Alice Liddell' };
const NOBODY = { email: 'nobody@wonderland-mail.net', name: 'No Body' };
const UNKNOWN = /nie wiadomo, sprawdź ręcznie/;
const byId = (id: string): Case => {
  const c = ALL_CASES.find((x) => x.id === id);
  if (!c) throw new Error(id);
  return c;
};
const html = (status: number): Response =>
  new HttpResponse('<html><body><h1>404 Not Found</h1><hr>nginx</body></html>', {
    status,
    headers: { 'content-type': 'text/html' },
  });

describe('a 404 on a search is "nobody" only in the documented form', () => {
  const brevo = byId('brevo');
  const mailerlite = byId('mailerlite');

  it('brevo: the documented body says nobody; a page of a proxy or another JSON does not', async () => {
    const fake = new FakeBrevo();
    const { c } = await connect(brevo, fake);
    expect(of(await run(c, NOBODY, true), 'contact')).toMatchObject([
      { reason: 'search_not_conclusive', count: null },
    ]);
    for (const answer of [
      () => html(404),
      () => new HttpResponse(null, { status: 404 }),
      () => HttpResponse.json({ error: 'no such route' }, { status: 404 }),
      () => HttpResponse.json(['message'], { status: 404 }),
      () => HttpResponse.json({ message: '' }, { status: 404 }),
    ]) {
      server.use(http.get(`${fake.host}/v3/contacts/:id`, answer));
      await expect(run(c, NOBODY, true)).rejects.toThrow(UNKNOWN);
      await expect(c.export?.(NOBODY)).rejects.toThrow(UNKNOWN);
    }
  });

  it('mailerlite: the documentation shows no body for its 404, so a 404 never says nobody', async () => {
    const fake = new FakeMailerlite();
    const { c } = await connect(mailerlite, fake);
    // a deletion never called such a search conclusive
    expect(of(await run(c, NOBODY, true), 'subscriber')).toMatchObject([
      { state: 'unknown', reason: 'search_not_conclusive', count: null },
    ]);
    // a copy would read as "no data of this person": it is refused instead
    await expect(c.export?.(NOBODY)).rejects.toThrow(UNKNOWN);
    await expect(c.export?.(NOBODY)).rejects.toThrow(/404/);
    server.use(http.get(`${fake.host}/api/subscribers/:id`, () => html(404)));
    await expect(c.export?.(NOBODY)).rejects.toThrow(UNKNOWN);
    // the person who is there is still found
    server.resetHandlers(...fake.handlers());
    expect(of(await run(c, HER, true), 'subscriber')).toMatchObject([{ count: 1 }]);
  });

  it('sendgrid: the documented error body says nobody; a page of a proxy does not', async () => {
    const fake = new FakeSendgrid();
    const { c } = await connect(sendgridCase, fake);
    expect(of(await run(c, NOBODY, true), 'contact')).toMatchObject([
      { reason: 'search_not_conclusive', count: null },
    ]);
    for (const answer of [
      () => html(404),
      () => HttpResponse.json({ message: 'Not Found' }, { status: 404 }),
      () => HttpResponse.json({ errors: [] }, { status: 404 }),
    ]) {
      server.use(http.post(`${fake.host}/v3/marketing/contacts/search/emails`, answer));
      await expect(run(c, NOBODY, true)).rejects.toThrow(UNKNOWN);
    }
  });
});

describe('a row that came back but cannot be read', () => {
  it.each([
    ['a masked address', 'a*****@w*************.net'],
    ['no address', null],
    ['an empty address', ''],
  ])('shopify, %s: not skipped, the reason is said', async (_n, email) => {
    const fake = new FakeShopify();
    const { c } = await connect(shopifyCase, fake);
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () =>
        HttpResponse.json({ customers: [{ ...shopifyCustomer('101'), email }] }),
      ),
    );
    await expect(run(c, HER, true)).rejects.toThrow(UNKNOWN);
    await expect(run(c, HER, true)).rejects.toThrow(/nie da się odczytać/);
    await expect(c.export?.(HER)).rejects.toThrow(UNKNOWN);
  });

  it('a renamed field is the same case', async () => {
    const fake = new FakeShopify();
    const { c } = await connect(shopifyCase, fake);
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () => {
        const { email, ...rest } = shopifyCustomer('101');
        return HttpResponse.json({ customers: [{ ...rest, email_address: email }] });
      }),
    );
    await expect(run(c, HER, true)).rejects.toThrow(/nie da się odczytać/);
  });

  it('a row with a readable address of somebody else is still only skipped', async () => {
    const fake = new FakeShopify();
    const { c } = await connect(shopifyCase, fake);
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () =>
        HttpResponse.json({
          customers: [{ ...shopifyCustomer('101'), email: 'alice.other@wonderland-mail.net' }],
        }),
      ),
    );
    expect(of(await run(c, HER, true), 'customer')).toMatchObject([
      { reason: 'search_not_conclusive', count: null },
    ]);
  });
});

describe('sendgrid: what stands under the address in a 200', () => {
  const search = (fake: FakeSendgrid, result: unknown): void => {
    server.use(
      http.post(`${fake.host}/v3/marketing/contacts/search/emails`, () =>
        HttpResponse.json({ result }),
      ),
    );
  };
  it.each([
    ['another error', { [ALICE]: { error: 'internal error, try again' } }],
    ['an error object', { [ALICE]: { error: { message: 'rate limited' } } }],
    ['an empty object', { [ALICE]: {} }],
    ['no entry for the address asked', {}],
    [
      'an entry for another address only',
      { 'bob@wonderland-mail.net': { error: 'contact not found' } },
    ],
  ])('%s is not "not found"', async (_n, result) => {
    const fake = new FakeSendgrid();
    const { c } = await connect(sendgridCase, fake);
    search(fake, result);
    await expect(run(c, HER, true)).rejects.toThrow(UNKNOWN);
  });

  it('the documented "contact not found" is', async () => {
    const fake = new FakeSendgrid();
    const { c } = await connect(sendgridCase, fake);
    search(fake, { [ALICE]: { error: 'contact not found' } });
    expect(of(await run(c, HER, true), 'contact')).toMatchObject([
      { reason: 'search_not_conclusive', count: null },
    ]);
  });
});

describe('the total the service sends is compared with what was read', () => {
  it('hubspot: fewer rows than the total, an empty page with a total, an error inside a 200', async () => {
    const fake = new FakeHubspot();
    const { c } = await connect(hubspotCase, fake);
    const one = fake.contact(person('101'));
    for (const body of [
      { total: 3, results: [one] },
      { total: 3, results: [] },
      { total: 0, results: [one] },
      { results: [one] },
      { total: '1', results: [one] },
      { status: 'error', message: 'internal', total: 0, results: [] },
    ]) {
      server.use(
        http.post(`${fake.host}/crm/v3/objects/contacts/search`, () => HttpResponse.json(body)),
      );
      await expect(run(c, HER, true), JSON.stringify(body)).rejects.toThrow(UNKNOWN);
    }
    server.use(
      http.post(`${fake.host}/crm/v3/objects/contacts/search`, () =>
        HttpResponse.json({ total: 0, results: [] }),
      ),
    );
    expect(of(await run(c, HER, true), 'contact')).toMatchObject([
      { reason: 'search_not_conclusive', count: null },
    ]);
  });

  it('idosell: resultsNumberAll', async () => {
    const fake = new FakeIdosell();
    const { c } = await connect(idosellCase, fake);
    expect(of(await run(c, HER, true), 'client')).toMatchObject([{ count: 1 }]);
    server.use(
      http.post(`${fake.host}/api/admin/v8/clients/crm/search`, async ({ request }) => {
        const body = (await request.json()) as { params: { resultsPage?: number } };
        const rows = (body.params.resultsPage ?? 0) === 0 ? [person('101')] : [];
        return HttpResponse.json({ ...fake.page(rows, 0, 100), resultsNumberAll: 2 });
      }),
    );
    await expect(run(c, HER, true)).rejects.toThrow(UNKNOWN);
  });

  it('inpost: count', async () => {
    const fake = new FakeInpost();
    const { c } = await connect(inpostCase, fake);
    expect(of(await run(c, HER, true), 'shipment')).toMatchObject([{ count: 1 }]);
    server.use(
      http.get(`${fake.host}/v1/organizations/:org/shipments`, () =>
        HttpResponse.json({ ...fake.page([], 1, 100), count: 4 }),
      ),
    );
    await expect(run(c, HER, true)).rejects.toThrow(UNKNOWN);
  });
});

describe('the same address in another form', () => {
  it.each([
    [
      'composed and decomposed letters',
      'zoe\u0308@wonderland-mail.net',
      'zo\u00eb@wonderland-mail.net',
    ],
    [
      'a domain in letters and in its ASCII form',
      'alice@b\u00fccher.example',
      'alice@xn--bcher-kva.example',
    ],
    ['capital letters', 'Alice@Wonderland-Mail.NET', 'alice@wonderland-mail.net'],
  ])('%s is one address', (_n, a, b) => {
    expect(addressForm(a)).toBe(addressForm(b));
  });

  it('different addresses stay different', () => {
    expect(addressForm('zoe@wonderland-mail.net')).not.toBe(
      addressForm('zo\u00eb@wonderland-mail.net'),
    );
  });

  it.each([
    [
      'typed decomposed, kept composed',
      'zoe\u0308@wonderland-mail.net',
      'zo\u00eb@wonderland-mail.net',
    ],
    ['typed in letters, kept in ASCII', 'alice@b\u00fccher.example', 'alice@xn--bcher-kva.example'],
    ['typed in ASCII, kept in letters', 'alice@xn--bcher-kva.example', 'alice@b\u00fccher.example'],
  ])('hubspot, %s: her record is found', async (_n, typed, kept) => {
    const fake = new FakeHubspot();
    fake.people = [person('101', kept, 'Alice', 'Liddell')];
    const { c } = await connect(hubspotCase, fake);
    expect(
      of(await run(c, { email: typed, name: 'Alice Liddell' }, true), 'contact'),
    ).toMatchObject([{ count: 1 }]);
  });
});

describe('a number of nine digits', () => {
  it('is read as Polish only without a country', () => {
    expect(readAsPolish('600 100 200')).toBe(true);
    expect(readAsPolish(600100200)).toBe(true);
    for (const v of ['+48 600 100 200', '0048600100200', '48600100200', '+420 600100200', ''])
      expect([v, readAsPolish(v)]).toEqual([v, false]);
  });

  it('smsapi: a miss says how the number was read, in the outcome and in the copy', async () => {
    const fake = new FakeSmsapi();
    const { c } = await connect(smsapiCase, fake);
    const out = await run(c, { phone: '700 700 700', name: 'No Body' }, true);
    expect(out.note).toContain('szukano go jako polskiego (+48)');
    const copy = await c.export?.({ phone: '700 700 700', name: 'No Body' });
    expect(copy?.missingPl.join('\n')).toContain('szukano go jako polskiego (+48)');
    // with the country nothing is assumed, so nothing is said
    const full = await run(c, { phone: '+48 700 700 700', name: 'No Body' }, true);
    expect(full.note).not.toContain('polskiego');
    const hers = await c.export?.({ phone: '600 100 200', name: 'Alice Liddell' });
    expect(hers?.missingPl.join('\n')).not.toContain('polskiego');
  });
});
