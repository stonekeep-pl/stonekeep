/**
 * Answers in the form that the providers' documentation gives (read 2026-12-26): errors, a second
 * page, a limit, a server error, silence, nothing found and a body of another shape. None of them
 * may end as "done". The general cases for every plugin are in contract.ts; here are the forms that
 * are special to one provider. Stand-ins only: this shows our code, not the provider.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assessRequest,
  createSaasConnectors,
  describeError,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';
import { testHttp } from './fakes.js';
import {
  ALICE,
  FA,
  FA_TOKEN,
  FakeFakturownia,
  FakeGetresponse,
  GR,
  GR_KEY,
  contact,
  faEntry,
  grEntry,
  json,
} from './polish-fakes.js';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
});

const connect = async (
  entry: unknown,
  env: Record<string, string>,
  timeoutMs = 5_000,
  sleeps: number[] = [],
): Promise<SaasConnector> => {
  const [c] = await createSaasConnectors([entry], env, {
    http: { ...testHttp(sleeps), timeoutMs },
  });
  if (!c) throw new Error('no connector');
  return c;
};
const done = (o: SaasOutcome): string[] =>
  (o.coverage ?? []).filter((c) => c.state === 'executed').map((c) => c.resource);
/** What the request looks like to the person who has to close it. */
const canConfirm = (type: string, o: SaasOutcome): boolean =>
  assessRequest({ dryRun: false, connectors: [{ connector: type, type, ...o }] }).canConfirm;

describe('GetResponse, as its documentation answers', () => {
  let gr: FakeGetresponse;
  beforeEach(() => {
    gr = new FakeGetresponse();
    server.resetHandlers(...gr.handlers());
  });
  const erase = async (timeoutMs?: number, sleeps?: number[]) =>
    (await connect(grEntry, { GR_KEY }, timeoutMs, sleeps)).erase(
      { email: ALICE, name: 'Alice Liddell' },
      'delete',
      { dryRun: false },
    );
  const ids = () => gr.contacts.map((c) => c.contactId);
  const refusal = (httpStatus: number, code: number): Response =>
    json(
      { httpStatus, code, codeDescription: 'x', message: 'x', moreInfo: 'x', context: [] },
      httpStatus,
    );

  // The page of errors gives 403 for the code 1014, the description of the API gives 401.
  it.each([401, 403])(
    'a wrong key answered with %i and the code 1014 changes nothing',
    async (s) => {
      server.use(http.get(`${GR}/*`, () => refusal(s, 1014)));
      const c = await connect(grEntry, { GR_KEY });
      await expect(c.verifyCredentials()).rejects.toMatchObject({ status: s });
      const error: unknown = await erase().catch((e: unknown) => e);
      expect(describeError(error)).toMatchObject({ status: s });
      expect(ids()).toEqual(['cAlice', 'cBob']);
    },
  );

  it('a limit (429, code 1015, seconds in X-RateLimit-Reset) is waited out and the run goes on', async () => {
    let refused = 0;
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, () => {
        if (refused++ > 0) return undefined;
        return json({ httpStatus: 429, code: 1015 }, 429, { 'X-RateLimit-Reset': '2 seconds' });
      }),
    );
    const sleeps: number[] = [];
    const out = await erase(undefined, sleeps);
    expect(sleeps).toEqual([2_000]);
    expect(done(out)).toEqual(['contact']);
    expect(ids()).toEqual(['cBob']);
  });

  it('a limit that does not end: nothing is changed and nothing is done', async () => {
    server.use(http.get(`${GR}/campaigns/:id/contacts`, () => refusal(429, 1015)));
    const error: unknown = await erase().catch((e: unknown) => e);
    expect(describeError(error)).toMatchObject({ status: 429 });
    expect(ids()).toEqual(['cAlice', 'cBob']);
  });

  it('a server error on the deletion: the contact is read again, and what is still there is said', async () => {
    server.use(http.delete(`${GR}/contacts/:id`, () => json({ httpStatus: 500 }, 500)));
    const out = await erase().catch((e: unknown) => e as Error);
    expect(ids()).toEqual(['cAlice', 'cBob']);
    if (!(out instanceof Error)) {
      expect(done(out)).toEqual([]);
      expect(canConfirm('getresponse', out)).toBe(false);
    }
  });

  it('silence: the run ends with an error, not with "nobody found"', async () => {
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, async () => {
        await new Promise((r) => setTimeout(r, 300));
        return json([]);
      }),
    );
    await expect(erase(50)).rejects.toBeInstanceOf(Error);
    expect(ids()).toEqual(['cAlice', 'cBob']);
  });

  it('nothing found is "not known", because nobody says how the address is compared', async () => {
    gr.contacts = [];
    const out = await erase();
    expect(done(out)).toEqual([]);
    expect(out.coverage).toContainEqual(
      expect.objectContaining({
        resource: 'contact',
        state: 'unknown',
        reason: 'search_not_conclusive',
      }),
    );
    expect(canConfirm('getresponse', out)).toBe(false);
  });

  it.each([
    ['an object instead of a list', { contacts: [] }],
    ['a list of something else', [{ id: 1 }]],
    ['a contact without an address', [{ contactId: 'c9', campaign: { campaignId: 'NEWS' } }]],
    ['a page of a login', '<html>Sign in</html>'],
  ])('a body of another shape (%s) stops the run before any change', async (_, body) => {
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, () =>
        typeof body === 'string'
          ? new HttpResponse(body, { headers: { 'content-type': 'text/html' } })
          : json(body),
      ),
    );
    await expect(erase()).rejects.toBeInstanceOf(Error);
    expect(ids()).toEqual(['cAlice', 'cBob']);
  });

  it('a list that answers 200 with another list inside is not the list that was asked for', async () => {
    server.use(http.get(`${GR}/campaigns/:id`, () => json({ campaignId: 'OTHER' })));
    await expect(erase()).rejects.toThrow('unexpected response');
    expect(ids()).toEqual(['cAlice', 'cBob']);
  });

  it('the second page of one list is read before anything is decided', async () => {
    gr.contacts = [
      ...Array.from({ length: 100 }, (_, i) => contact(`x${i}`, `x${i}.${ALICE}`, 'NEWS')),
      contact('cAlice', ALICE, 'NEWS'),
    ];
    const pages: string[] = [];
    server.events.on('request:start', ({ request }) => {
      const u = new URL(request.url);
      if (u.pathname.endsWith('/NEWS/contacts')) pages.push(u.searchParams.get('page') ?? '');
    });
    const out = await erase();
    server.events.removeAllListeners();
    expect(pages.slice(0, 2)).toEqual(['1', '2']);
    expect(done(out)).toEqual(['contact']);
    expect(gr.contacts).toHaveLength(100);
  });
});

describe('Fakturownia, as its documentation answers', () => {
  it('a refused change (422 with code: error) is not a change', async () => {
    const fa = new FakeFakturownia();
    server.resetHandlers(
      http.put(`${FA}/clients/:id`, () =>
        json({ code: 'error', message: { email: ['jest nieprawidłowy'] } }, 422),
      ),
      ...fa.handlers(),
    );
    const c = await connect(faEntry, { FA_TOKEN });
    const before = JSON.stringify(fa.cards);
    const out = await c
      .erase({ externalId: '1', email: ALICE }, 'delete', { dryRun: false })
      .catch((e: unknown) => e as Error);
    expect(JSON.stringify(fa.cards)).toBe(before);
    if (out instanceof Error) expect(describeError(out)).toMatchObject({ status: 422 });
    else {
      expect(done(out)).not.toContain('client_contact');
      expect(canConfirm('fakturownia', out)).toBe(false);
    }
  });
});

describe('Mailchimp, as its documentation answers', () => {
  const key = ['0123456789abcdef0123456789abcdef', 'us21'].join('-');
  const MC = 'https://us21.api.mailchimp.com/3.0';
  const entry = {
    type: 'mailchimp',
    apiKey: 'env:MC_KEY',
    listIds: ['abc123def4'],
    identity: { email: { column: 'email' } },
  };

  // "You may receive a 429 or a 403 without a JSON body": such a 403 says nothing about the person.
  it('a 403 without a body is no "she is not there"', async () => {
    server.resetHandlers(
      http.get(`${MC}/ping`, () => json({ health_status: 'ok' })),
      http.get(`${MC}/*`, () => new HttpResponse(null, { status: 403 })),
    );
    const c = await connect(entry, { MC_KEY: key });
    const out = await c
      .erase({ email: ALICE }, 'delete', { dryRun: false })
      .catch((e: unknown) => e as Error);
    if (out instanceof Error) expect(describeError(out)).toMatchObject({ status: 403 });
    else {
      expect(done(out)).toEqual([]);
      expect(canConfirm('mailchimp', out)).toBe(false);
    }
  });

  it('the documented error body for a member that is not there does not confirm an erasure', async () => {
    server.resetHandlers(
      http.get(`${MC}/lists/:list/members/:hash`, () =>
        json(
          { type: 'x', title: 'Resource Not Found', status: 404, detail: 'x', instance: 'x' },
          404,
        ),
      ),
      http.get(`${MC}/lists/:list`, () => json({ id: 'abc123def4' })),
      http.get(`${MC}/lists`, () => json({ lists: [{ id: 'abc123def4' }], total_items: 1 })),
    );
    const c = await connect(entry, { MC_KEY: key });
    const out = await c.erase({ email: ALICE }, 'delete', { dryRun: false });
    expect(done(out)).toEqual([]);
  });
});
