/**
 * The same address is never proof by itself. A second run once deleted the contact of somebody else,
 * because it was the only one left with the address. Nothing here may pass because a search was lucky.
 */
import { createHmac } from 'node:crypto';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSaasConnectors, type SaasConnector, type SaasOutcome } from '../src/index.js';
import { historyOf, withAnswers, type KnownRecord } from '../src/records.js';
import { askWhose, whose, type Candidate } from '../src/plugins/shared.js';
import { testHttp } from './fakes.js';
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
} from './polish-fakes.js';

const PASSWORD = 'database-password';
const keyed =
  (password = PASSWORD) =>
  (subject: string, context: string): string | undefined =>
    password === ''
      ? undefined
      : createHmac('sha256', password)
          .update(JSON.stringify([subject, context]))
          .digest('hex')
          .slice(0, 32);
const history = (
  known: readonly KnownRecord[],
  o: { subject?: string; password?: string; system?: string | undefined } = {},
) => historyOf(known, 'system' in o ? o.system : 'acct', o.subject ?? '1', keyed(o.password));
const HER = { name: 'Alice Liddell', phone: '+48 600 100 200' };
const record = (id: string, name: string | null, phone?: string): Candidate => ({
  id,
  name: [name],
  ...(phone === undefined ? {} : { phones: [phone] }),
});
const nobody = { hers: [], others: [] };

describe('whose is a record with her address', () => {
  it.each<[string, Candidate, object]>([
    ['the same name', record('a', 'Alice Liddell'), HER],
    [
      'turned round, without marks and in capitals',
      record('a', 'LIDDELL ALICE'),
      { name: 'Alice Liddéll' },
    ],
    ['with a second name', record('a', 'Alice Pleasance Liddell'), HER],
    ['the same phone, no name', record('a', null, '600-100-200'), HER],
    ['one word that is all the shop knows', record('a', 'Alice'), { name: 'Alice' }],
  ])('hers without a question: %s', (_, c, person) => {
    expect(whose([c], person, nobody)).toMatchObject({ hers: ['a'], undecided: 0 });
  });

  it.each<[string, Candidate, object, string]>([
    ['another first name', record('a', 'Henry Liddell'), HER, 'name_differs'],
    ['another name with her phone', record('a', 'Henry Liddell', '600100200'), HER, 'name_differs'],
    ['no name', record('a', null), HER, 'nothing_to_compare'],
    ['an empty name', record('a', '  '), HER, 'nothing_to_compare'],
    ['only the first name', record('a', 'Alice'), HER, 'nothing_to_compare'],
    ['only the surname', record('a', 'Liddell'), HER, 'nothing_to_compare'],
    ['another phone', record('a', null, '600100201'), HER, 'nothing_to_compare'],
    ['the shop does not know her name', record('a', 'Alice Liddell'), {}, 'person_unknown'],
  ])('a person is asked: %s', (_, c, person, why) => {
    const found = whose([c], person, nobody);
    expect(found).toMatchObject({ hers: [], undecided: 1, why });
    const [block] = askWhose(found, {
      ...{ service: 'S', record: 'wpis', look: 'x', connector: 'mail', field: 'contactIds' },
    });
    expect(block?.code).toBe('owner_not_confirmed');
    expect(block?.messagePl).toContain('mail.contactIds=');
    expect(block?.messagePl).toContain('mail.notContactIds=');
    expect(block?.messagePl).not.toMatch(/liddell|600/i);
  });

  it('one that fits beside one that does not: nobody guesses', () => {
    const both = [record('a', 'Alice Liddell'), record('b', 'Henry Liddell')];
    expect(whose(both, HER, nobody)).toMatchObject({ hers: [], undecided: 2, why: 'several' });
    expect(whose(both, HER, { hers: ['a'], others: [] })).toMatchObject({ hers: ['a'], others: 1 });
    // "Not hers" about one says nothing about the other.
    expect(whose(both, HER, { hers: [], others: ['b'] })).toMatchObject({
      ...{ hers: [], undecided: 1, decided: 1, why: 'earlier' },
    });
  });
});

describe('what a person said stays', () => {
  const both = [record('a', 'Alice Liddell'), record('b', 'Alice Liddell')];
  const first = (password?: string): KnownRecord[] => {
    const h = history([], password === undefined ? {} : { password });
    whose(both, HER, { hers: ['a'], others: [] }, h);
    return withAnswers([], h.notes());
  };

  it('the record that was not named is not hers later, also when it is the only one and fits', () => {
    const known = first();
    expect(known).toHaveLength(1);
    const later = whose([record('b', 'Alice Liddell')], HER, nobody, history(known));
    expect(later).toEqual({ hers: [], others: 0, decided: 1, undecided: 0 });
    // without the list the same record would have been taken for hers
    expect(whose([record('b', 'Alice Liddell')], HER, nobody).hers).toEqual(['b']);
  });

  it('holds neither the id nor anything else of a person, and differs for two people', () => {
    const text = JSON.stringify(first());
    expect(text).not.toMatch(/"(?:a|b|1)"|alice|liddell/i);
    const other = history(first(), { subject: '2' });
    expect([other.readable, other.isOther('b')]).toEqual([true, false]);
  });

  it('there once was another candidate, and nobody answered: the one that is left is asked about', () => {
    const h = history([]);
    whose([record('a', 'Alice Liddell'), record('b', 'Henry Liddell')], HER, nobody, h);
    const known = withAnswers([], h.notes());
    expect(known.map((k) => k.answer)).toEqual(['open', 'open']);
    const left = whose([record('a', 'Alice Liddell')], HER, nobody, history(known));
    expect(left).toMatchObject({ hers: [], undecided: 1, why: 'earlier' });
  });

  it.each([
    ['another password', { password: 'changed' }],
    ['no password at all', { password: '' }],
    ['an account that the service does not name', { system: undefined }],
  ])('answers that nobody can read: every record is asked about (%s)', (_, o) => {
    const now = history(first(), o);
    expect(now.readable).toBe(false);
    expect(whose([record('c', 'Alice Liddell')], HER, nobody, now)).toMatchObject({
      ...{ hers: [], undecided: 1, why: 'unreadable' },
    });
  });

  it('answers made without a key cannot be read by anybody, so the next run asks', () => {
    const known = first('');
    expect(known).toMatchObject([{ record: null, key: null }]);
    expect(history(known).readable).toBe(false);
  });

  it("a mistyped number never marks her own record as somebody else's", () => {
    const h = history([]);
    const slip = whose(both, HER, { hers: ['aa'], others: [] }, h);
    expect(slip).toMatchObject({ hers: [], others: 2 });
    const known = withAnswers([], h.notes());
    expect(known.map((k) => k.answer)).toEqual(['open', 'open']);
    // one right and one wrong number: what was not named stays a question too
    const half = history([]);
    whose(both, HER, { hers: ['a', 'bb'], others: [] }, half);
    expect(withAnswers([], half.notes()).map((k) => k.answer)).toEqual(['open']);
    // an explicit "not hers" counts all the same
    const said = history([]);
    whose(both, HER, { hers: ['aa'], others: ['b'] }, said);
    expect(withAnswers([], said.notes()).map((k) => k.answer)).toEqual(['open', 'other']);
  });

  it('a person may take it back by naming the record; being seen again does not', () => {
    const known = first();
    const seen = history(known);
    seen.saw('b', 'open');
    expect(withAnswers(known, seen.notes())).toEqual(known);
    const named = history(known);
    expect(
      whose([record('b', 'Alice Liddell')], HER, { hers: ['b'], others: [] }, named).hers,
    ).toEqual(['b']);
    expect(withAnswers(known, named.notes())).toEqual([]);
  });
});

describe('at the services', () => {
  const server = setupServer();
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterAll(() => server.close());
  const connect = async (entry: Record<string, unknown>): Promise<SaasConnector> => {
    const [c] = await createSaasConnectors([entry], { GR_KEY, FA_TOKEN }, { http: testHttp() });
    if (!c) throw new Error('no connector');
    return c;
  };
  const stateOf = (o: SaasOutcome, resource: string) =>
    (o.coverage ?? []).filter((c) => c.resource === resource);
  let gr: FakeGetresponse;
  let fa: FakeFakturownia;
  beforeEach(() => {
    gr = new FakeGetresponse();
    fa = new FakeFakturownia();
    server.resetHandlers(...gr.handlers(), ...fa.handlers());
  });
  const ids = () => gr.contacts.map((c) => c.contactId);
  const apply = { dryRun: false };

  it('GetResponse: the database is restored, only the contact of somebody else is left, and it stays', async () => {
    gr.contacts = [contact('kA1'), contact('kA2', ALICE, 'PROMO', 'Alice Liddell')];
    const c = await connect(grEntry);
    const identity = { email: ALICE, name: 'Alice Liddell' };
    const one = history([]);
    await c.precheck?.({ ...identity, contactIds: 'kA1' }, one);
    await c.erase({ ...identity, contactIds: 'kA1' }, 'delete', { ...apply, known: one });
    expect(ids()).toEqual(['kA2']);
    const known = withAnswers([], one.notes());

    // a fresh request, nobody names anything, the name fits
    const two = history(known);
    expect(await c.precheck?.(identity, two)).toEqual([]);
    const out = await c.erase(identity, 'delete', { ...apply, known: two });
    expect(ids()).toEqual(['kA2']);
    expect(stateOf(out, 'other_contact')).toMatchObject([
      { state: 'unknown', cause: 'decided_other', count: 1 },
    ]);
    expect(out.note).toContain('nie ruszono wpisów (1), o których wcześniej zdecydowano');
    const copy = await c.export?.(identity, history(known));
    expect(copy?.records).toEqual([]);
  });

  it.each([
    ['another name', 'Henry Liddell'],
    ['no name', null],
  ])(
    'GetResponse: a single contact with %s is asked about, although nobody ever asked',
    async (_, name) => {
      gr.contacts = [contact('kX', ALICE, 'NEWS', name)];
      const c = await connect(grEntry);
      const identity = { email: ALICE, name: 'Alice Liddell' };
      expect(await c.precheck?.(identity)).toMatchObject([{ code: 'owner_not_confirmed' }]);
      const out = await c.erase(identity, 'delete', apply);
      expect(ids()).toEqual(['kX']);
      expect(stateOf(out, 'contact')).toMatchObject([{ cause: 'owner_not_confirmed', count: 1 }]);
      // the answer "not hers" lets the rest of the request go on
      const said = { ...identity, notContactIds: 'kX' };
      expect(await c.precheck?.(said)).toEqual([]);
      await c.erase(said, 'delete', apply);
      expect(ids()).toEqual(['kX']);
    },
  );

  it('Fakturownia: a card found by the address alone is asked about; by the number of the shop it is hers', async () => {
    fa.cards = [card(101, { name: 'Henry Liddell' })];
    const c = await connect(faEntry);
    const byAddress = { email: ALICE, name: 'Alice Liddell' };
    expect(await c.precheck?.(byAddress)).toMatchObject([{ code: 'owner_not_confirmed' }]);
    expect(stateOf(await c.erase(byAddress, 'delete', apply), 'client_card')).toContainEqual(
      expect.objectContaining({ cause: 'owner_not_confirmed' }),
    );
    expect(fa.writes).toEqual([]);
    expect(await c.precheck?.({ ...byAddress, externalId: '1' })).toEqual([]);
    // "Not hers" about the card with her number: kept as well, although the two say different things
    const h = history([]);
    await c.precheck?.({ ...byAddress, externalId: '1', notClientIds: '101' }, h);
    expect(withAnswers([], h.notes())).toMatchObject([{ answer: 'other' }]);
  });

  it('Fakturownia: a card about which somebody said "not hers" stays, also when it has the number', async () => {
    const c = await connect(faEntry);
    const identity = { email: ALICE, name: 'Alice Liddell' };
    const one = history([]);
    await c.precheck?.({ ...identity, notClientIds: '101' }, one);
    const known = withAnswers([], one.notes());
    const out = await c.erase(identity, 'delete', { ...apply, known: history(known) });
    expect(stateOf(out, 'other_client')).toMatchObject([{ cause: 'decided_other' }]);
    const linked = { ...identity, externalId: '1' };
    expect(await c.precheck?.(linked, history(known))).toMatchObject([
      { code: expect.any(String) as string },
    ]);
    await c.erase(linked, 'delete', { ...apply, known: history(known) });
    expect(fa.writes).toEqual([]);
  });
});
