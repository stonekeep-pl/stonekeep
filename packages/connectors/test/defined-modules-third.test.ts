/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- bodies seen by a stand-in are looked at freely */
/**
 * What is special to Shopify and SendGrid: a next page named in the `Link` header (taken only when it
 * leads to the same host and path), and an answer that is an object keyed by the address.
 */
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { nextLink } from '../src/defined/connector.js';
import { serviceDefinitionSchema } from '../src/defined/index.js';
import { FakeSendgrid, sendgridCase } from './defined-cases/sendgrid.js';
import {
  FakeShopify,
  SHOPIFY_SEARCH,
  shopifyCase,
  shopifyCustomer,
} from './defined-cases/shopify.js';
import { ALICE, person } from './defined-fakes.js';
import { connect, of, run, server, useServer, writes } from './defined-suite.js';

useServer();
const HER = { email: ALICE, name: 'Alice Liddell' };
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => person(String(200 + i), ALICE, 'Alice', 'Liddell'));

describe('the Link header', () => {
  it.each([
    [
      '<https://a.test/x?page_info=abc&limit=2>; rel="next"',
      'https://a.test/x?page_info=abc&limit=2',
    ],
    ['<https://a.test/x?page_info=abc>; rel=next', 'https://a.test/x?page_info=abc'],
    [
      '<https://a.test/x?page_info=p>; rel="previous", <https://a.test/x?page_info=n>; rel="next"',
      'https://a.test/x?page_info=n',
    ],
    ['</x?page_info=abc>; rel="next"; title="more"', '/x?page_info=abc'],
  ])('%s names the next page', (header, address) => {
    expect(nextLink(header)).toBe(address);
  });

  it.each([[undefined], [''], ['<https://a.test/x?page_info=p>; rel="previous"']])(
    '%s: there is no next page',
    (header) => {
      expect(nextLink(header)).toBeUndefined();
    },
  );

  it.each([
    ['https://a.test/x?page_info=abc; rel="next"'],
    ['<>; rel="next"'],
    ['<https://a.test/x?a=1>; rel="next", <https://a.test/x?a=2>; rel="next"'],
    ['<https://a.test/x> rel="next"'],
    [`<https://a.test/${'x'.repeat(9000)}>; rel="next"`],
  ])('%s is not understood, so the list is not known to be whole', (header) => {
    expect(nextLink(header)).toBeNull();
  });
});

describe('shopify: the next page stands in the Link header', () => {
  it('reads every page, and after the first sends the cursor and the size alone', async () => {
    const asked: string[] = [];
    const fake = new FakeShopify();
    fake.people = many(600);
    const { c, seen } = await connect(shopifyCase, fake);
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, ({ request }) => {
        asked.push(new URL(request.url).search);
      }),
    );
    const out = await run(c, HER, true);
    expect(of(out, 'customer')).toMatchObject([{ count: 600 }]);
    expect(asked).toHaveLength(3);
    expect(new URLSearchParams(asked[0]).get('query')).toBe(`email:${ALICE}`);
    expect(new URLSearchParams(asked[0]).get('limit')).toBe('250');
    expect(fake.withCursor).toEqual([['limit'], ['limit']]);
    expect(writes(seen)).toEqual([]);
  });

  it('one page without the header is the whole list', async () => {
    const fake = new FakeShopify();
    const { c, seen } = await connect(shopifyCase, fake);
    const copy = await c.export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(seen.filter((s) => s.path === SHOPIFY_SEARCH)).toHaveLength(1);
  });

  it.each([
    ['another host', `<https://evil.example${SHOPIFY_SEARCH}?page_info=abc&limit=250>; rel="next"`],
    [
      'a host that only starts the same',
      `<https://shopify.test.evil.example${SHOPIFY_SEARCH}?page_info=abc>; rel="next"`,
    ],
    [
      'another path',
      '<https://shopify.test/admin/api/2026-10/orders.json?page_info=abc>; rel="next"',
    ],
    [
      'a path that leaves the prefix',
      `<https://shopify.test${SHOPIFY_SEARCH}/../../../../oauth?page_info=abc>; rel="next"`,
    ],
    ['plain http', `<http://shopify.test${SHOPIFY_SEARCH}?page_info=abc>; rel="next"`],
    [
      'a user in the address',
      `<https://u:p@shopify.test${SHOPIFY_SEARCH}?page_info=abc>; rel="next"`,
    ],
    ['no cursor in it', `<https://shopify.test${SHOPIFY_SEARCH}?limit=250>; rel="next"`],
    ['a broken header', `https://shopify.test${SHOPIFY_SEARCH}?page_info=abc; rel="next"`],
  ])('a next link with %s stops the read as "nie wiadomo"', async (_, link) => {
    const fake = new FakeShopify();
    const { c, seen } = await connect(shopifyCase, fake);
    let calls = 0;
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () => {
        calls++;
        return HttpResponse.json({ customers: [shopifyCustomer('101')] }, { headers: { link } });
      }),
    );
    const error: unknown = await run(c, HER, true).catch((e: unknown) => e);
    expect(String(error)).toContain('nie wiadomo, sprawdź ręcznie');
    expect(calls).toBe(1);
    // Nothing was asked anywhere but at this shop: any other request would have failed the test
    // server, which refuses what no handler knows.
    expect(seen.every((s) => s.path.startsWith('/admin/api/2026-10/'))).toBe(true);
  });

  it('a link that names the same page again and again ends as "nie wiadomo"', async () => {
    const fake = new FakeShopify();
    const { c } = await connect(shopifyCase, fake);
    let calls = 0;
    const link = `<https://shopify.test${SHOPIFY_SEARCH}?page_info=same&limit=250>; rel="next"`;
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () => {
        calls++;
        return HttpResponse.json(
          { customers: [shopifyCustomer(String(100 + calls))] },
          { headers: { link } },
        );
      }),
    );
    const error: unknown = await run(c, HER, true).catch((e: unknown) => e);
    expect(String(error)).toContain('nie wiadomo, sprawdź ręcznie');
    expect(calls).toBe(2);
  });

  it('a search that answers with every customer of the shop takes only hers', async () => {
    const fake = new FakeShopify();
    const { c } = await connect(shopifyCase, fake);
    server.use(
      http.get(`${fake.host}${SHOPIFY_SEARCH}`, () =>
        HttpResponse.json({ customers: fake.people.map((p) => fake.customer(p)) }),
      ),
    );
    const copy = await c.export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(JSON.stringify(copy)).not.toContain('bob@');
  });

  it('there is no erase: with the write path open nothing is written and the step is manual', async () => {
    const fake = new FakeShopify();
    const { c, seen } = await connect(shopifyCase, fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(writes(seen)).toEqual([]);
    expect(of(out, 'customer')).toMatchObject([{ state: 'manual_required' }]);
    expect(of(out, 'order')).toMatchObject([{ state: 'unknown' }]);
    expect(fake.ids()).toEqual(['101', '102']);
  });
});

describe('sendgrid: an answer keyed by the address', () => {
  it('finds her contact under the key, whatever the letters of the address asked for', async () => {
    const bodies: any[] = [];
    const fake = new FakeSendgrid();
    const { c, seen } = await connect(sendgridCase, fake);
    server.use(
      http.post(`${fake.host}/v3/marketing/contacts/search/emails`, async ({ request }) => {
        bodies.push(await request.clone().json());
      }),
    );
    const copy = await c.export?.({ email: ALICE.toUpperCase(), name: 'Alice Liddell' });
    expect(copy?.records).toHaveLength(1);
    for (const b of bodies) expect(Object.keys(b)).toEqual(['emails']);
    expect(writes(seen)).toEqual([]);
  });

  it('the documented 404 is "not found", never "not there"', async () => {
    const { c, seen } = await connect(sendgridCase, new FakeSendgrid());
    const out = await run(c, { email: 'nobody@wonderland-mail.net', name: 'No Body' });
    const states = (out.coverage ?? []).map((x) => x.state);
    expect(states).not.toContain('executed');
    expect(states).not.toContain('no_match');
    expect(writes(seen)).toEqual([]);
  });

  it('a contact found by an alternate address is taken', async () => {
    const fake = new FakeSendgrid();
    const { c } = await connect(sendgridCase, fake);
    server.use(
      http.post(`${fake.host}/v3/marketing/contacts/search/emails`, () =>
        HttpResponse.json({
          result: {
            [ALICE]: {
              contact: {
                ...fake.contact(person('101')),
                email: 'other@wonderland-mail.net',
                alternate_emails: [ALICE],
              },
            },
          },
        }),
      ),
    );
    const out = await run(c, HER, true);
    expect(of(out, 'contact')).toMatchObject([{ count: 1 }]);
  });

  it('a value under another key with another address is not hers', async () => {
    const fake = new FakeSendgrid();
    const { c } = await connect(sendgridCase, fake);
    server.use(
      http.post(`${fake.host}/v3/marketing/contacts/search/emails`, () =>
        HttpResponse.json({
          result: {
            [ALICE]: { error: 'contact not found' },
            'bob@wonderland-mail.net': { contact: fake.contact(fake.people[1] ?? person('102')) },
          },
        }),
      ),
    );
    const copy = await c.export?.(HER);
    expect(copy?.records ?? []).toHaveLength(0);
  });

  it.each([
    ['a list in place of the object', { result: [{ contact: { id: '101', email: ALICE } }] }],
    ['a string under the key', { result: { [ALICE]: 'yes' } }],
    ['a contact without an id', { result: { [ALICE]: { contact: { email: ALICE } } } }],
    ['a contact that is a string', { result: { [ALICE]: { contact: 'x' } } }],
    ['no result at all', { contact_count: 1 }],
  ])('%s ends as "nie wiadomo, sprawdź ręcznie"', async (_, body) => {
    const fake = new FakeSendgrid();
    const before = fake.snapshot();
    const { c, seen } = await connect(sendgridCase, fake, { erase: 'stand_in' });
    server.use(
      http.post(`${fake.host}/v3/marketing/contacts/search/emails`, () => HttpResponse.json(body)),
    );
    const error: unknown = await run(c, HER).catch((e: unknown) => e);
    expect(String(error)).toContain('nie wiadomo, sprawdź ręcznie');
    expect(writes(seen)).toEqual([]);
    expect(fake.snapshot()).toBe(before);
  });

  it('against the stand-in the deletion is only "accepted": a job, nothing read back', async () => {
    const fake = new FakeSendgrid();
    const { c, seen } = await connect(sendgridCase, fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(fake.jobs).toEqual(['101']);
    expect(writes(seen)).toHaveLength(1);
    expect(JSON.stringify(out)).not.toContain('"confirm"');
    expect(of(out, 'suppression')).toMatchObject([{ state: 'unknown' }]);
  });
});

describe('the description refuses the new options where they make no sense', () => {
  const base = serviceDefinitionSchema.parse(sendgridCase.definition);
  const shop = serviceDefinitionSchema.parse(shopifyCase.definition);
  const withFind = (d: any, more: object) =>
    serviceDefinitionSchema.safeParse({
      ...d,
      record: { ...d.record, find: { ...d.record.find, ...more } },
    });
  it('keyed rows need the place of the object and of the record', () => {
    expect(withFind(base, {}).success).toBe(true);
    expect(withFind(base, { rowAt: undefined }).success).toBe(false);
    expect(withFind(base, { rowsAt: undefined }).success).toBe(false);
  });
  it('Link paging is for a GET search only', () => {
    expect(withFind(shop, {}).success).toBe(true);
    expect(withFind(shop, { method: 'POST', body: { q: '{value}' } }).success).toBe(false);
    expect(withFind(shop, { pagingIn: 'body' }).success).toBe(false);
  });
});
