/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- bodies seen by a stand-in are looked at freely */
/**
 * What is special to the services of the second group: a key exchanged for a token (Zendesk), a
 * search body with lists inside (HubSpot), fixed headers and a cursor inside an address (Klaviyo),
 * a host chosen from a fixed list and paging inside a member of the body (Intercom).
 */
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { MODULE_ASSUMPTIONS, SERVICE_MODULES, definedPlugin } from '../src/defined/index.js';
import { defaultSecretResolver } from '../src/index.js';
import { hubspotCase } from './defined-cases/hubspot.js';
import { intercomCase } from './defined-cases/intercom.js';
import { KLAVIYO_REVISION, klaviyoCase } from './defined-cases/klaviyo.js';
import { FakeZendesk, zendeskCase } from './defined-cases/zendesk.js';
import { definitionOf, entryOf } from './defined-cases.js';
import { ALICE, person } from './defined-fakes.js';
import { connect, of, run, server, useServer, writes } from './defined-suite.js';
import { testHttp } from './fakes.js';

useServer();
const HER = { email: ALICE, name: 'Alice Liddell' };
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => person(String(200 + i), ALICE, 'Alice', 'Liddell'));

describe('zendesk: the key is exchanged for a token', () => {
  it('asks for one token with the documented fields and uses it for every call', async () => {
    const fake = new FakeZendesk();
    const { c, seen } = await connect(zendeskCase, fake);
    const copy = await c.export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(fake.asked).toEqual([
      {
        grant_type: 'client_credentials',
        client_id: zendeskCase.env['KEY'],
        scope: 'users:read account_settings:read',
      },
    ]);
    expect(seen.filter((s) => s.path === '/oauth/tokens')).toHaveLength(1);
    expect(writes(seen)).toEqual([]);
  });

  it('the documented answer 201 is taken; the token is in no log line', async () => {
    const fake = new FakeZendesk();
    const { c, events } = await connect(zendeskCase, fake);
    await c.export?.(HER);
    expect(fake.issued).toHaveLength(1);
    const log = JSON.stringify(events);
    expect(log).toContain('/oauth/tokens');
    expect(log).not.toContain(fake.issued[0]);
    expect(log).not.toContain(zendeskCase.env['SECRET']);
  });

  it('a token that the service no longer takes is asked for again, once', async () => {
    const fake = new FakeZendesk();
    const { c, seen } = await connect(zendeskCase, fake);
    await c.export?.(HER);
    fake.expire();
    const copy = await c.export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(seen.filter((s) => s.path === '/oauth/tokens')).toHaveLength(2);
    // A second refusal in the same run is not answered with a third token.
    fake.expire();
    const error: unknown = await c.export?.(HER).catch((e: unknown) => e);
    expect(String(error)).toContain('401');
    expect(seen.filter((s) => s.path === '/oauth/tokens')).toHaveLength(2);
  });

  it('a wrong secret ends as an error without the secret, and nothing is searched', async () => {
    const fake = new FakeZendesk();
    const plugin = definedPlugin(definitionOf(zendeskCase), {
      origin: 'builtin',
      erase: 'refused',
    });
    const { seen } = await connect(zendeskCase, fake);
    const wrong = { KEY: zendeskCase.env['KEY'] ?? '', SECRET: 'not-the-secret-0000' };
    const c = await plugin.create(plugin.configSchema.parse(entryOf(zendeskCase)), {
      secrets: defaultSecretResolver(wrong),
      http: testHttp(),
    });
    const error: unknown = await run(c, HER).catch((e: unknown) => e);
    expect(String(error)).toContain('401');
    expect(String(error)).not.toContain('not-the-secret-0000');
    expect(seen.filter((s) => s.path.startsWith('/api/'))).toEqual([]);
  });

  it.each([
    ['200 without a token', HttpResponse.json({ scope: 'users:read' }, { status: 200 })],
    [
      'a token that is no plain text',
      HttpResponse.json({ access_token: 'a b\nc' }, { status: 201 }),
    ],
    ['a page of HTML', new HttpResponse('<html>login</html>', { status: 200 })],
  ])('%s from the token call ends as "nie wiadomo", never as a search', async (_, answer) => {
    const fake = new FakeZendesk();
    const { c, seen } = await connect(zendeskCase, fake);
    server.use(http.post(`${fake.host}/oauth/tokens`, () => answer.clone()));
    const error: unknown = await run(c, HER).catch((e: unknown) => e);
    expect(String(error)).toMatch(/nie wiadomo, sprawdź ręcznie|failed with/);
    expect(seen.filter((s) => s.path.startsWith('/api/'))).toEqual([]);
  });

  it('an address that would change the query is not sent', async () => {
    const fake = new FakeZendesk();
    const { c, seen } = await connect(zendeskCase, fake);
    const error: unknown = await run(c, { email: 'a"b c@wonderland-mail.net' }).catch(
      (e: unknown) => e,
    );
    expect(String(error)).toContain('sprawdź ręcznie');
    expect(seen.filter((s) => s.path === '/api/v2/users/search')).toEqual([]);
    expect(writes(seen)).toEqual([]);
  });

  it('after the soft deletion against the stand-in the report still names the second step', async () => {
    const fake = new FakeZendesk();
    const { c } = await connect(zendeskCase, fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(fake.deleted).toEqual(['101']);
    expect(of(out, 'deleted_user')).toMatchObject([{ state: 'unknown' }]);
  });
});

describe('hubspot: a search body with lists inside', () => {
  it('sends the documented filter and pages by the cursor in the body', async () => {
    const bodies: any[] = [];
    const fake = hubspotCase.make();
    fake.people = many(150);
    const { c } = await connect(hubspotCase, fake);
    server.use(
      http.post(`${fake.host}/crm/v3/objects/contacts/search`, async ({ request }) => {
        bodies.push(await request.clone().json());
      }),
    );
    const out = await run(c, HER, true);
    expect(of(out, 'contact')).toMatchObject([{ count: 150 }]);
    expect(bodies[0]).toEqual({
      filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: ALICE }] }],
      properties: ['email', 'firstname', 'lastname', 'phone', 'mobilephone'],
      limit: 100,
    });
    expect(bodies[1]).toMatchObject({ limit: 100, after: '100' });
    expect(bodies).toHaveLength(2);
  });

  it('as shipped the ordinary deletion is not sent, and the bin is a manual step', async () => {
    const fake = hubspotCase.make();
    const { c, seen } = await connect(hubspotCase, fake);
    const out = await run(c, HER);
    expect(writes(seen)).toEqual([]);
    expect(of(out, 'contact')).toMatchObject([{ state: 'manual_required' }]);
    expect(of(out, 'recycling_bin')).toMatchObject([{ state: 'unknown' }]);
  });
});

describe('klaviyo: fixed headers and a cursor inside an address', () => {
  it('every call carries the revision and the JSON:API accept header', async () => {
    const heads: (string | null)[][] = [];
    const fake = klaviyoCase.make();
    const { c } = await connect(klaviyoCase, fake);
    server.use(
      http.get(`${fake.host}/api/*`, ({ request }) => {
        heads.push([request.headers.get('revision'), request.headers.get('accept')]);
      }),
    );
    const copy = await c.export?.(HER);
    expect(copy?.records).toHaveLength(1);
    expect(heads.length).toBeGreaterThan(0);
    for (const h of heads) expect(h).toEqual([KLAVIYO_REVISION, 'application/vnd.api+json']);
  });

  it('takes only the cursor from the address of the next page and never follows the address', async () => {
    const asked: string[] = [];
    const fake = klaviyoCase.make();
    fake.people = many(150);
    const { c, seen } = await connect(klaviyoCase, fake);
    server.use(
      http.get(`${fake.host}/api/profiles`, ({ request }) => {
        asked.push(new URL(request.url).search);
      }),
    );
    const out = await run(c, HER, true);
    expect(of(out, 'profile')).toMatchObject([{ count: 150 }]);
    expect(new URLSearchParams(asked[0]).get('filter')).toBe(`equals(email,"${ALICE}")`);
    expect(new URLSearchParams(asked[1]).get('page[cursor]')).toBe('100');
    expect(new Set(seen.map((s) => s.path))).toEqual(new Set(['/api/profiles']));
  });

  it.each([
    ['another host', 'https://elsewhere.example/api/profiles?page%5Bcursor%5D='],
    ['an address without a cursor', 'https://klaviyo.test/api/profiles?page%5Bsize%5D=100'],
    ['something that is no address', 42],
  ])('a next link that is %s: no request leaves for it', async (_, next) => {
    const fake = klaviyoCase.make();
    const { c, seen } = await connect(klaviyoCase, fake);
    let calls = 0;
    server.use(
      http.get(`${fake.host}/api/profiles`, () => {
        calls++;
        return calls > 1
          ? HttpResponse.json({ data: [], links: { next: null } })
          : HttpResponse.json({
              data: [(fake as any).profile(person('101'))],
              links: { self: 'x', next, prev: null },
            });
      }),
    );
    const error: unknown = await run(c, HER, true).catch((e: unknown) => e);
    expect(String(error)).toContain('nie wiadomo, sprawdź ręcznie');
    expect(seen.every((s) => s.path === '/api/profiles')).toBe(true);
    expect(calls).toBe(1);
  });

  it('there is no erase in the description: even with the write path open nothing is written', async () => {
    const fake = klaviyoCase.make();
    const { c, seen } = await connect(klaviyoCase, fake, { erase: 'stand_in' });
    const out = await run(c, HER);
    expect(writes(seen)).toEqual([]);
    expect(of(out, 'profile')).toMatchObject([{ state: 'manual_required' }]);
    expect(fake.ids()).toEqual(['101', '102']);
  });

  it('an address with a quote is not put into the filter', async () => {
    const { c, seen } = await connect(klaviyoCase, klaviyoCase.make());
    const error: unknown = await run(c, { email: 'x")or(y@wonderland-mail.net' }).catch(
      (e: unknown) => e,
    );
    expect(String(error)).toContain('sprawdź ręcznie');
    expect(seen.filter((s) => s.path === '/api/profiles')).toEqual([]);
  });
});

describe('intercom: the host of a region and paging inside the body', () => {
  it('only the three documented hosts are accepted', () => {
    const plugin = definedPlugin(definitionOf(intercomCase), {
      origin: 'builtin',
      erase: 'refused',
    });
    const entry = Object.fromEntries(
      Object.entries(entryOf(intercomCase)).filter(([k]) => k !== 'apiBase'),
    );
    for (const apiHost of ['api.intercom.io', 'api.eu.intercom.io', 'api.au.intercom.io'])
      expect(plugin.configSchema.safeParse({ ...entry, apiHost }).success, apiHost).toBe(true);
    for (const apiHost of ['api.intercom.io.example.com', 'intercom.io', 'api.eu.intercom.io/x'])
      expect(plugin.configSchema.safeParse({ ...entry, apiHost }).success, apiHost).toBe(false);
  });

  it('sends the size and the cursor inside "pagination" and the version header', async () => {
    const bodies: any[] = [];
    const versions: (string | null)[] = [];
    const fake = intercomCase.make();
    fake.people = many(150);
    const { c } = await connect(intercomCase, fake);
    server.use(
      http.post(`${fake.host}/contacts/search`, async ({ request }) => {
        versions.push(request.headers.get('intercom-version'));
        bodies.push(await request.clone().json());
      }),
    );
    const out = await run(c, HER, true);
    expect(of(out, 'contact')).toMatchObject([{ count: 150 }]);
    expect(bodies[0]).toEqual({
      query: { field: 'email', operator: '=', value: ALICE },
      pagination: { per_page: 100 },
    });
    expect(bodies[1]).toMatchObject({ pagination: { per_page: 100, starting_after: '100' } });
    expect(new Set(versions)).toEqual(new Set(['2.14']));
  });

  it('a name that comes HTML-escaped does not turn her record into another person’s', async () => {
    const fake = intercomCase.make();
    fake.people = [person('101', ALICE, 'Alice', "O'Liddell")];
    const { c, seen } = await connect(intercomCase, fake, { erase: 'stand_in' });
    const out = await run(c, { email: ALICE, name: "Alice O'Liddell" });
    // The escaped name does not compare equal, so a person decides. Nothing is written.
    expect(of(out, 'contact')).toMatchObject([{ state: 'unknown' }]);
    expect(writes(seen)).toEqual([]);
  });
});

describe('the modules say how each claim was read', () => {
  it('every raw mark names an assumption of the module, once', () => {
    for (const m of SERVICE_MODULES) {
      const ids = m.assumptions.map((a) => a[0]);
      expect(new Set(ids).size, m.definition.id).toBe(ids.length);
      for (const id of m.raw) expect(ids, `${m.definition.id}: ${id}`).toContain(id);
    }
  });

  it('every assumption of a module carries "raw" or "summary"', () => {
    for (const [type, list] of Object.entries(MODULE_ASSUMPTIONS))
      for (const a of list) expect(['raw', 'summary'], `${type}.${a.id}`).toContain(a.seenIn);
  });
});
