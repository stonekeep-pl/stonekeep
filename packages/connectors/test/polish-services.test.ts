/** What is special to GetResponse and Fakturownia. The stand-ins say nothing about the real services. */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assessRequest,
  groupNextActions,
  createSaasConnectors,
  describeError,
  retryAfterMs,
  type SaasConnector,
  type SaasOutcome,
} from '../src/index.js';
import { describeStatePl } from '../src/coverage.js';
import { testHttp } from './fakes.js';
import {
  ALICE,
  FA,
  FA_TOKEN,
  FakeFakturownia,
  FakeGetresponse,
  GR,
  GR_KEY,
  card,
  contact,
  faEntry,
  grEntry,
  invoice,
  json,
} from './polish-fakes.js';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
});

async function connect(entry: Record<string, unknown>, timeoutMs = 5_000): Promise<SaasConnector> {
  const [c] = await createSaasConnectors(
    [entry],
    { GR_KEY, FA_TOKEN },
    { http: { ...testHttp(), timeoutMs } },
  );
  if (!c) throw new Error('no connector');
  return c;
}
const stateOf = (o: SaasOutcome, resource: string) =>
  (o.coverage ?? []).filter((c) => c.resource === resource);

describe('GetResponse', () => {
  let gr: FakeGetresponse;
  beforeEach(() => {
    gr = new FakeGetresponse();
    server.resetHandlers(...gr.handlers());
  });
  /** With her name, as the shop knows it: the address alone is no proof (see records.test.ts). */
  const erase = async (identity: Record<string, string>, timeoutMs?: number) =>
    (await connect(grEntry, timeoutMs)).erase({ name: 'Alice Liddell', ...identity }, 'delete', {
      dryRun: false,
    });
  const ids = () => gr.contacts.map((c) => c.contactId);

  // Changed on 2026-12-26: the documentation has no search over the whole account, so a contact on a
  // list outside the config is not seen any more. Before, this test expected it to be counted.
  it('one name on several lists: asks, and then deletes on every configured list and nowhere else', async () => {
    gr.contacts.push(contact('cPromo', ALICE, 'PROMO'), contact('cOld', ALICE, 'OLD'));
    expect(stateOf(await erase({ email: ALICE }), 'contact')).toMatchObject([
      { state: 'unknown', cause: 'several_records', count: 2 },
    ]);
    expect(ids()).toHaveLength(4);
    const out = await erase({ email: ALICE, contactIds: 'wszystkie' });
    expect(ids()).toEqual(['cBob', 'cOld']);
    expect(stateOf(out, 'contact')).toMatchObject([{ state: 'executed', count: 2 }]);
    // what is on the other lists of the account, nobody has looked at: open until a person answers
    expect(stateOf(out, 'other_list')).toMatchObject([
      { state: 'unknown', reason: 'not_covered', cause: 'out_of_reach', count: null },
    ]);
  });

  it('a list from the config that the account does not have: nothing is concluded from its silence', async () => {
    gr.lists.delete('PROMO');
    const out = await erase({ email: ALICE });
    expect(stateOf(out, 'contact')).toContainEqual(
      expect.objectContaining({ state: 'unknown', reason: 'not_measured', count: null }),
    );
    const connectors = [{ connector: 'getresponse', type: 'getresponse', ...out }];
    expect(assessRequest({ dryRun: false, connectors }).canConfirm).toBe(false);
  });

  it('the key is checked on a list, which holds nobody, and a list of another account is said', async () => {
    const paths: string[] = [];
    server.events.on('request:start', ({ request }) => paths.push(new URL(request.url).pathname));
    await (await connect(grEntry)).verifyCredentials();
    expect(paths).toEqual(['/v3/campaigns/NEWS']);
    server.events.removeAllListeners();
    gr.lists.delete('NEWS');
    await expect((await connect(grEntry)).verifyCredentials()).rejects.toThrow(
      'nie ma takiej listy',
    );
  });

  it('two names under one address: asks before anything is changed, then does what a person said', async () => {
    gr.contacts.push(contact('cHenry', ALICE, 'PROMO', 'Henry Liddell'));
    const c = await connect(grEntry);
    const [block] = (await c.precheck?.({ email: ALICE })) ?? [];
    expect(block?.code).toBe('several_records');
    expect(block?.messagePl).toContain('getresponse.contactIds=');
    expect(JSON.stringify(block)).not.toMatch(/alice|henry|cHenry/i);
    expect(stateOf(await erase({ email: ALICE }), 'contact')).toMatchObject([
      { state: 'unknown', cause: 'several_records', count: 2 },
    ]);
    expect(ids()).toHaveLength(3);

    const named = { email: ALICE, contactIds: 'cAlice' };
    expect(await c.precheck?.(named)).toEqual([]);
    expect(stateOf(await erase(named), 'other_contact')).toMatchObject([{ count: 1 }]);
    expect(ids()).toEqual(['cBob', 'cHenry']);
  });

  it('two contacts on one list are not one person either', async () => {
    gr.contacts.push(contact('cTwin'));
    expect(stateOf(await erase({ email: ALICE }), 'contact')).toMatchObject([
      { cause: 'several_records' },
    ]);
    expect(ids()).toHaveLength(3);
  });

  it('her contact written in other letters is not found, and nobody says that there is none', async () => {
    gr.contacts = [contact('cLoud', ALICE.toUpperCase())];
    const out = await erase({ email: ALICE });
    expect(ids()).toEqual(['cLoud']);
    expect(stateOf(out, 'contact')).toMatchObject([
      { state: 'unknown', reason: 'search_not_conclusive' },
    ]);
    expect(out.note).toContain('małymi literami');
    // also when one was found: another one may be written differently
    gr.contacts = [contact('cAlice'), contact('cLoud', ALICE.toUpperCase())];
    const one = await erase({ email: ALICE });
    expect(stateOf(one, 'contact')).toMatchObject([{ state: 'executed', count: 1 }]);
    expect(stateOf(one, 'other_contact')).toMatchObject([{ reason: 'search_not_conclusive' }]);
  });

  it('an id of somebody else changes nobody', async () => {
    const out = await erase({ email: ALICE, contactIds: 'cBob' });
    expect(ids()).toEqual(['cAlice', 'cBob']);
    expect(stateOf(out, 'other_contact')).toMatchObject([{ cause: 'other_records' }]);
  });

  it('a search that brings other people does not reach them', async () => {
    gr.contacts = [contact('cLonger', `x${ALICE}`)];
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, ({ params }) =>
        json(params.id === 'NEWS' ? gr.contacts : []),
      ),
    );
    expect(stateOf(await erase({ email: ALICE }), 'contact')).toMatchObject([
      { state: 'unknown', reason: 'search_not_conclusive' },
    ]);
    expect(ids()).toEqual(['cLonger']);
  });

  // Changed on 2026-12-26: this test expected `additionalFlags=exactMatch` on a search over the whole
  // account. Neither is in the documentation that could be read, so only documented parameters are sent.
  it('asks each configured list with documented parameters only', async () => {
    const asked: string[] = [];
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, ({ request, params }) => {
        const names = [...new URL(request.url).searchParams.keys()].sort().join(',');
        asked.push(`${String(params.id)}: ${names}`);
        return json([]);
      }),
    );
    await erase({ email: ALICE });
    expect(asked).toEqual([
      'NEWS: fields,page,perPage,query[email]',
      'PROMO: fields,page,perPage,query[email]',
    ]);
  });

  it('a row of another list than the one asked for is not what was asked: nothing is changed', async () => {
    server.use(http.get(`${GR}/campaigns/:id/contacts`, () => json([contact('cX', ALICE, 'OLD')])));
    await expect(erase({ email: ALICE })).rejects.toThrow('unexpected response');
    expect(ids()).toEqual(['cAlice', 'cBob']);
  });

  it('a 404 without the documented code does not confirm a deletion', async () => {
    server.use(http.get(`${GR}/contacts/:id`, () => json({ message: 'no route' }, 404)));
    await expect(erase({ email: ALICE })).rejects.toThrow('unexpected response');
  });

  it('reads every page', async () => {
    gr.contacts = Array.from({ length: 101 }, (_, i) => contact(`c${i}`, ALICE, 'NEWS'));
    const asked = await erase({ email: ALICE });
    expect(stateOf(asked, 'contact')).toMatchObject([{ count: 101 }]);
    const out = await erase({ email: ALICE, contactIds: 'wszystkie' });
    expect(stateOf(out, 'contact')).toMatchObject([{ state: 'executed', count: 101 }]);
  });

  it('a deletion without effect is not a deletion, although the service said 204', async () => {
    server.use(http.delete(`${GR}/contacts/:id`, () => new HttpResponse(null, { status: 204 })));
    const out = await erase({ email: ALICE });
    expect(stateOf(out, 'contact')).toMatchObject([{ state: 'unknown', count: 1 }]);
  });

  it('404 to the deletion, but the contact can still be read: it is still there, and that is said', async () => {
    server.use(http.delete(`${GR}/contacts/:id`, () => json({ code: 1013 }, 404)));
    const [left] = stateOf(await erase({ email: ALICE }), 'contact');
    expect(left).toMatchObject({ state: 'unknown', cause: 'still_there', count: 1 });
    expect(left && describeStatePl(left)).toBe('nadal jest u dostawcy');
  });

  it('a list without an end is refused after a limit, and nothing is deleted', async () => {
    let pages = 0;
    server.use(
      http.get(`${GR}/campaigns/:id/contacts`, () => {
        pages++;
        return json(Array.from({ length: 100 }, (_, i) => contact(`p${pages}x${i}`)));
      }),
    );
    const error: unknown = await erase({ email: ALICE }).catch((e: unknown) => e);
    expect(error).toMatchObject({ message: expect.stringContaining('nie ma końca') as string });
    expect(describeError(error)).toMatchObject({ code: 'list_without_end' });
    expect(pages).toBe(500);
    expect(ids()).toEqual(['cAlice', 'cBob']);
  }, 60_000);

  it('an answer lost after the change: the repeated call is settled by reading back', async () => {
    server.use(
      http.delete(`${GR}/contacts/:id`, async ({ params }) => {
        if (!gr.contacts.some((c) => c.contactId === params.id)) return json({ code: 1013 }, 404);
        gr.contacts = gr.contacts.filter((c) => c.contactId !== params.id);
        await new Promise((r) => setTimeout(r, 400)); // nobody waits that long
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const out = await erase({ email: ALICE }, 100);
    expect(ids()).toEqual(['cBob']);
    expect(stateOf(out, 'contact')).toMatchObject([{ state: 'no_match', count: 0 }]);
  });

  it('the removed contact stays with the provider for a while, and the report says so', async () => {
    const out = await erase({ email: ALICE });
    expect(out.retained[0]?.reason).toContain('60 dni');
    const connectors = [{ connector: 'getresponse', type: 'getresponse', ...out }];
    const { nextActions } = assessRequest({ dryRun: false, connectors });
    expect(nextActions).toContainEqual(
      expect.objectContaining({
        ...{ code: 'check_table', resource: 'inactive_contact', cause: 'out_of_reach' },
      }),
    );
    // and somebody looks whether the address stands there in other letters
    // and on the lists that are not in the config
    // and where only the panel shows her: opens, clicks and consents, and the shop that is connected
    expect(nextActions.map((a) => a.resource).sort()).toEqual([
      'contact_activity',
      'inactive_contact',
      'other_contact',
      'other_list',
      'shop_customer',
    ]);
    // shown to a person, the four places that nobody can search are one line
    const shown = groupNextActions(nextActions);
    expect(shown.map((a) => a.resource).sort()).toEqual([
      'other_contact',
      'other_list, inactive_contact, contact_activity, shop_customer',
    ]);
  });

  it('waits as long as "432 seconds" says, and no longer than allowed', () => {
    const after = (v: string) => retryAfterMs(new Headers({ 'x-ratelimit-reset': v }), 0);
    expect(after('432 seconds')).toBe(432_000);
    expect(after('1 second')).toBe(1_000);
    expect(after('soon')).toBeUndefined();
  });
});

describe('Fakturownia', () => {
  let fa: FakeFakturownia;
  beforeEach(() => {
    fa = new FakeFakturownia();
    server.resetHandlers(...fa.handlers());
  });
  const ONE = { externalId: '1', email: ALICE };
  const erase = async (
    identity: Record<string, string>,
    entry: Record<string, unknown> = faEntry,
  ) => (await connect(entry)).erase(identity, 'delete', { dryRun: false });

  it('a client with invoices: only the contact data goes, card and invoices stay as they were', async () => {
    const before = JSON.stringify(fa.invoices);
    const bob = JSON.stringify(fa.cards[1]);
    const out = await erase(ONE);
    expect(fa.writes).toEqual(['PUT /clients/101.json']);
    expect(fa.cards[0]).toMatchObject({ email: '', phone: '', name: 'Alice Liddell' });
    expect(JSON.stringify(fa.invoices)).toBe(before);
    expect(JSON.stringify(fa.cards[1])).toBe(bob);
    expect(stateOf(out, 'invoice')).toMatchObject([{ state: 'retained', count: 2 }]);
    expect(stateOf(out, 'client_card')).toMatchObject([{ state: 'retained', count: 1 }]);
    expect(stateOf(out, 'client_contact')).toMatchObject([{ state: 'executed', count: 1 }]);
    expect(out.note).toContain('faktur nie zmieniamy ani nie usuwamy');
    expect(out.retained[0]?.reason).toContain('zatwierdza administrator danych');
  });

  it('a client without invoices: the card goes', async () => {
    fa.invoices = [invoice(2, 102)];
    const out = await erase(ONE);
    expect(fa.writes).toEqual(['DELETE /clients/101.json']);
    expect(stateOf(out, 'client_card')).toMatchObject([{ state: 'executed', count: 1 }]);
  });

  it('a repeat finds the card by its number and sends nothing more', async () => {
    await erase(ONE);
    const out = await erase(ONE);
    expect(fa.writes).toHaveLength(1);
    expect(stateOf(out, 'client_contact')).toMatchObject([{ state: 'no_match' }]);
    expect(stateOf(out, 'invoice')).toMatchObject([{ state: 'retained', count: 2 }]);
  });

  it.each([
    ['two cards with the address', [card(101), card(103)], { email: ALICE }],
    ['a card with a second address', [card(101, { email: `${ALICE}, h@x.pl` })], ONE],
    ['the number belongs to another address', [card(101, { email: 'h@x.pl' })], ONE],
  ])('%s: asks and changes nothing', async (_n, cards, identity) => {
    fa.cards = cards;
    const c = await connect(faEntry);
    const [block] = (await c.precheck?.(identity)) ?? [];
    expect(block?.messagePl).toContain('fakturownia.clientIds=');
    expect(block?.messagePl).not.toContain(ALICE);
    expect(stateOf(await erase(identity), 'client_card')).toMatchObject([
      { state: 'unknown', cause: 'several_records' },
    ]);
    expect(fa.writes).toEqual([]);
  });

  it('no card found by the address: only the written forms were searched, and that is said', async () => {
    fa.cards = [];
    const out = await erase({ email: ALICE });
    const states = stateOf(out, 'client_card').map((c) => c.state);
    expect(states.length > 0 && states.every((x) => x === 'unknown')).toBe(true);
    expect(out.note).toContain('małymi literami');
  });

  it('a person names the card; a card of somebody else is refused', async () => {
    fa.cards.push(card(103, { external_id: '' }));
    const out = await erase({ email: ALICE, clientIds: '103' });
    expect(fa.writes).toEqual(['DELETE /clients/103.json']);
    expect(stateOf(out, 'other_client')).toMatchObject([{ count: 1 }]);
    const error = await erase({ email: ALICE, clientIds: '102' }).catch(describeError);
    expect(error).toMatchObject({ code: 'SAFETY' });
    expect(fa.writes).toHaveLength(1);
  });

  it('an address alone does not prove whose card it is, and with her name it stays a guess', async () => {
    expect(stateOf(await erase({ email: ALICE }), 'client_card')).toMatchObject([
      { state: 'unknown', cause: 'owner_not_confirmed' },
    ]);
    expect(fa.writes).toEqual([]);
    const named = await erase({ email: ALICE, name: 'Alice Liddell' });
    expect(stateOf(named, 'client_card')).toContainEqual(
      expect.objectContaining({ state: 'unknown', reason: 'search_not_conclusive' }),
    );
    expect(fa.writes).toEqual(['PUT /clients/101.json']);
  });

  it.each([ONE, { externalId: '1' }, { email: ALICE, name: 'Alice Liddell' }])(
    'a search that answers with everybody reaches only her: %o',
    async (identity) => {
      fa.ignoresSearch = true;
      const out = await erase(identity);
      expect(fa.writes).toEqual(['PUT /clients/101.json']);
      expect(stateOf(out, 'other_client')).toMatchObject([
        { state: 'unknown', reason: 'search_not_conclusive' },
      ]);
      // Her number and nobody's card: not the only card that came back.
      fa.cards = fa.cards.slice(1);
      await erase(identity);
      expect(fa.writes).toHaveLength(1);
    },
  );

  it.each([
    [
      'a page of a proxy',
      () => new HttpResponse('<html>404 Not Found</html>', { status: 404 }),
      200,
    ],
    ['an empty 404', () => new HttpResponse(null, { status: 404 }), 200],
    ['a 404 to the deletion itself', () => json({ code: 'error' }, 404), 404],
  ])(
    'after a deletion %s does not prove that the card is gone',
    async (_n, readBack, deleteStatus) => {
      fa.invoices = [];
      let sent = false;
      server.use(
        http.delete(`${FA}/clients/:id`, () => {
          sent = true;
          return json({ code: deleteStatus === 200 ? 'ok' : 'error' }, deleteStatus);
        }),
        http.get(`${FA}/clients.json`, () => json(sent ? [] : [fa.cards[0]])),
        http.get(`${FA}/clients/:id`, () => (sent ? readBack() : json(fa.cards[0]))),
      );
      const cards = stateOf(await erase(ONE), 'client_card');
      expect(cards).toContainEqual(
        expect.objectContaining({ state: 'unknown', reason: 'not_measured', count: 1 }),
      );
      expect(cards.some((c) => c.state === 'executed')).toBe(false);
    },
  );

  it('the 404 of the API after a deletion, with the search missing the card too, is a deletion', async () => {
    fa.invoices = [];
    const cards = stateOf(await erase(ONE), 'client_card');
    expect(cards).toContainEqual(expect.objectContaining({ state: 'executed', count: 1 }));
    expect(cards.some((c) => c.reason === 'not_measured')).toBe(false);
  });

  it.each([
    ['still found by the search', false],
    ['only hidden from the search', true],
  ])('a card that is there after its deletion is not deleted: %s', async (_n, hidden) => {
    fa.invoices = [];
    let sent = false;
    server.use(
      http.delete(`${FA}/clients/:id`, () => {
        sent = true;
        return json({ code: 'ok' });
      }),
      http.get(`${FA}/clients.json`, () => json(hidden && sent ? [] : [fa.cards[0]])),
      ...(hidden
        ? []
        : [http.get(`${FA}/clients/:id`, () => (sent ? json({}, 404) : json(fa.cards[0])))]),
    );
    expect(stateOf(await erase(ONE), 'client_card')).toMatchObject([
      { state: 'unknown', count: 1 },
    ]);
  });

  it('a list of invoices that is not filtered is not taken for hers', async () => {
    fa.ignoresClientFilter = true;
    await expect(erase(ONE)).rejects.toThrow('unexpected response');
    expect(fa.writes).toEqual([]);
  });

  it('a change that touches an invoice is noticed', async () => {
    fa.onWrite = () => fa.invoices.forEach((i) => (i.buyer_name = ''));
    const out = await erase(ONE);
    expect(stateOf(out, 'invoice')).toMatchObject([{ state: 'unknown' }]);
    expect(out.note).toContain('UWAGA: faktury');
  });

  it('contact data that is still there after the change leaves the request open', async () => {
    server.use(http.put(`${FA}/clients/:id`, () => json({ id: 101 })));
    expect(stateOf(await erase(ONE), 'client_contact')).toMatchObject([
      { state: 'unknown', count: 1 },
    ]);
  });

  it('200 with errors inside, and the contact data is still there: it is said', async () => {
    server.use(http.put(`${FA}/clients/:id`, () => json({ errors: ['nope'] })));
    expect(stateOf(await erase(ONE), 'client_contact')).toMatchObject([
      { state: 'unknown', cause: 'still_there' },
    ]);
  });

  it('409: refused, and nothing is claimed', async () => {
    server.use(http.put(`${FA}/clients/:id`, () => json({ code: 'conflict' }, 409)));
    const error = await erase(ONE).catch(describeError);
    expect(error).toMatchObject({ status: 409, code: 'conflict', outcome: 'not_done' });
  });

  it('an error inside a 200 is not a deletion', async () => {
    fa.invoices = [];
    server.use(http.delete(`${FA}/clients/:id`, () => json({ code: 'error' })));
    const error = await erase(ONE).catch(describeError);
    expect(error).toMatchObject({ code: 'change_not_proved', outcome: 'unknown' });
  });

  it('the copy holds her card and her invoices, without the public links', async () => {
    const copy = await (await connect(faEntry)).export?.(ONE);
    expect(copy?.records.map((r) => r.resource)).toEqual(['client_card', 'invoice', 'invoice']);
    const text = JSON.stringify(copy);
    expect(text).toContain('FV/1');
    expect(text).not.toMatch(/public-link|Bob|FV\/2/);
  });

  it('needs an identifier in the config', async () => {
    await expect(connect({ ...faEntry, identity: {} })).rejects.toThrow('externalId or email');
  });
});

it('why something stays at a service is said in Polish: the owner of the shop reads it', () => {
  const folder = fileURLToPath(new URL('../src/plugins/', import.meta.url));
  const reasons = readdirSync(folder).flatMap((f) =>
    [...readFileSync(folder + f, 'utf8').matchAll(/(?:reason:|REASON =)\s*'([^']* [^']*)'/g)].map(
      (m) => m[1],
    ),
  );
  expect(reasons.length).toBeGreaterThan(5);
  expect(reasons.filter((r) => / (?:the|are|is|and|not|only) /.test(` ${r ?? ''} `))).toEqual([]);
});
