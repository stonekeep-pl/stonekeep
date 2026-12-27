/**
 * The same address is never proof by itself. A second run once deleted the contact of somebody else,
 * because it was the only one left with the address. Nothing here may pass because a search was lucky.
 */
import { createHash, createHmac } from 'node:crypto';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSaasConnectors, type SaasConnector, type SaasOutcome } from '../src/index.js';
import { historyOf, withAnswers, type KnownRecord } from '../src/records.js';
import { askWhose, basisOf, whose, whyPl, type Candidate } from '../src/plugins/shared.js';
import { FakeAuth0, FakeStripe, testHttp } from './fakes.js';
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
  json,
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
) =>
  historyOf(
    known,
    { connector: 'S', system: 'system' in o ? o.system : 'acct' },
    o.subject ?? '1',
    keyed(o.password),
  );
const HER = { name: 'Alice Liddell', phone: '+48 600 100 200' };
const record = (id: string, name: string | null, phone?: string): Candidate => ({
  id,
  name: [name],
  ...(phone === undefined ? {} : { phones: [phone] }),
});
const nobody = { hers: [], others: [] };

describe('whose is a record with her address', () => {
  const at = { email: ALICE };
  it.each<[string, Candidate, object]>([
    ['the same name', record('a', 'Alice Liddell'), HER],
    [
      'turned round, in capitals, without marks, with a comma',
      record('a', 'LIDDELL, ALICE'),
      { name: 'Alicé  Liddell' },
    ],
    [
      'a hyphen or a space',
      record('a', 'Alice Liddell Hargreaves'),
      { name: 'Alice Liddell-Hargreaves' },
    ],
    ['a title on one side', record('a', 'Pani dr Alice Liddell'), HER],
    ['an invisible sign', record('a', 'Alice\u200b Liddell'), HER],
    ['name and phone', record('a', 'Alice Liddell', '0048600100200'), HER],
  ])('hers without a question: %s', (_, c, person) => {
    expect(whose([c], person, nobody)).toMatchObject({ hers: ['a'], undecided: 0 });
  });

  const ONE = { name: 'Alice', email: ALICE };
  it.each<[string, Candidate, object, string]>([
    ['another first name', record('a', 'Henry Liddell'), HER, 'name_differs'],
    ['another name with her phone', record('a', 'Henry Liddell', '600100200'), HER, 'name_differs'],
    ['two people', record('a', 'Alice i Bob Liddell'), HER, 'name_differs'],
    ['two people with a sign', record('a', 'Alice & Liddell'), HER, 'name_differs'],
    ['a number behind the name', record('a', 'Alice Liddell 2'), HER, 'name_differs'],
    ['one word more', record('a', 'Alice Pleasance Liddell'), HER, 'name_differs'],
    ['only the first name', record('a', 'Alice'), HER, 'name_differs'],
    ['only the surname, with her phone', record('a', 'Liddell', '600100200'), HER, 'name_differs'],
    [
      'a name in a field, another in the next',
      { id: 'a', name: ['Alice Liddell', 'Henry Liddell'] },
      HER,
      'name_differs',
    ],
    [
      'the same name, another phone',
      record('a', 'Alice Liddell', '600100201'),
      HER,
      'phone_differs',
    ],
    ['no name, another phone', record('a', null, '600100201'), HER, 'phone_differs'],
    ['no name', record('a', null), HER, 'nothing_to_compare'],
    [
      'no name, the phone of the household',
      record('a', null, '600-100-200'),
      HER,
      'nothing_to_compare',
    ],
    [
      'the address as the name, the same phone',
      record('a', ALICE, '600 100 200'),
      { ...HER, ...at },
      'nothing_to_compare',
    ],
    [
      'the shop knows only her phone, and it is the same',
      record('a', 'Henry Liddell', '600100200'),
      { phone: HER.phone },
      'person_unknown',
    ],
    ['an empty name', record('a', '  '), HER, 'nothing_to_compare'],
    ['the address as the name', record('a', ALICE), { ...HER, ...at }, 'nothing_to_compare'],
    [
      'a part of the address as the name',
      record('a', 'alice.liddell'),
      { ...HER, ...at },
      'nothing_to_compare',
    ],
    ['a phone of three digits', record('a', null, '200'), HER, 'nothing_to_compare'],
    ['the shop does not know her', record('a', 'Alice Liddell'), {}, 'person_unknown'],
    [
      'the shop has the address as her name',
      record('a', ALICE),
      { name: ALICE, ...at },
      'person_unknown',
    ],
    ['the shop knows a first name', record('a', 'Alice Liddell'), ONE, 'one_word'],
    ['the same first name', record('a', 'Alice'), ONE, 'one_word'],
    ['a title and a first name', record('a', 'Pani Anna'), { name: 'Pani Anna' }, 'one_word'],
    ['another first name than the shop knows', record('a', 'Henry'), ONE, 'name_differs'],
  ])('a person is asked: %s', (_, c, person, why) => {
    const found = whose([c], person, nobody);
    expect(found).toMatchObject({ hers: [], undecided: 1, why });
    const [block] = askWhose(found, {
      ...{ service: 'S', record: 'wpis', look: 'x', connector: 'mail', field: 'contactIds' },
    });
    expect(block?.code).toBe('owner_not_confirmed');
    expect(block?.messagePl).toContain('mail.contactIds=');
    expect(block?.messagePl).toContain('mail.notContactIds=');
    expect(block?.messagePl).not.toMatch(/liddell|alice|600/i);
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

describe('pairs of two different people', () => {
  /** The same numbers on every computer; a failure names its own number. */
  const random = (seed: number) => {
    let x = seed * 2_654_435_761 + 1;
    return (n: number): number => {
      x = Math.imul(x ^ (x >>> 15), 2_246_822_519) ^ Math.imul(x ^ (x >>> 13), 3_266_489_917);
      return (x >>> 0) % n;
    };
  };
  const FIRST = ['Anna', 'Ewa', 'Jan', 'Adam', 'Maria', 'Paweł', 'Łucja', 'Zoë'];
  const LAST = ['Nowak', 'Kowalska', 'Kowalski', 'Zielińska', 'Wróbel', 'Anna', 'Maria', 'Adam'];
  const PHONES = ['600100200', '+48 600 100 201', '22 600 10 02', '', '0048 601 200 300'];
  const MAILS = ['dom@example.test', 'anna.nowak@example.test', 'kowalscy@example.test'];

  it('are never taken for one without a question', () => {
    let twins = 0;
    let hers = 0;
    for (let seed = 1; seed <= 150_000; seed++) {
      const r = random(seed);
      const pick = <T>(list: readonly T[]): T => list[r(list.length)] as T;
      const she = { first: pick(FIRST), last: pick(LAST), phone: pick(PHONES) };
      const other = { first: pick(FIRST), last: pick(LAST), phone: pick(PHONES) };
      if (r(3) === 0) other.last = she.last;
      if (r(3) === 0) other.phone = she.phone;
      // Known from how the pair is made, not from the rule: two people whom their names tell apart.
      const apart = [she.first, she.last].sort().join() !== [other.first, other.last].sort().join();
      const email = pick(MAILS);
      const both = `${she.first} i ${other.first} ${she.last}`;
      const name = [
        `${other.first} ${other.last}`,
        `${other.last} ${other.first}`.toUpperCase(),
        `Pan ${other.first} ${other.last}`,
        both,
        `${she.first} ${she.last} / ${other.first} ${other.last}`,
        `${she.first} ${she.last}, ${other.first} ${other.last}`,
        she.last,
        email,
        email.split('@')[0],
        '',
        null,
      ][r(11)] as string | null;
      const person = {
        email,
        ...(r(6) === 0 ? {} : { name: r(8) === 0 ? she.first : `${she.first} ${she.last}` }),
        ...(r(3) === 0 ? {} : { phone: she.phone }),
      };
      const found = whose([{ id: 'x', name: [name], phones: [other.phone] }], person, nobody);
      if (found.hers.length === 0) continue;
      hers++;
      const digits = (p: string | undefined): string => (p ?? '').replace(/\D/g, '').slice(-9);
      const samePhone = digits(person.phone) !== '' && digits(person.phone) === digits(other.phone);
      const phoneKnown = digits(person.phone) !== '' && digits(other.phone) !== '';
      const names = (name ?? '').replace(/^Pan /, '').toLowerCase().split(' ').sort().join();
      const equal =
        person.name !== undefined &&
        person.name.includes(' ') &&
        names === person.name.toLowerCase().split(' ').sort().join();
      const note = JSON.stringify({ seed, person, name, phone: other.phone });
      // Nothing that is known on both sides may contradict …
      expect([note, phoneKnown && !samePhone]).toEqual([note, false]);
      // … and nothing but an equal name proves.
      expect([note, equal]).toEqual([note, true]);
      if (equal && apart && name !== both) twins++;
    }
    expect(hers).toBeGreaterThan(1_000);
    expect(twins).toBe(0);
  });
});

describe('more than one record', () => {
  const twins = [record('a', 'Alice Liddell'), record('b', 'Alice Liddell')];
  const all = { hers: ['wszystkie'], others: [] };

  it('is a question, also when each of them fits', () => {
    const found = whose(twins, HER, nobody);
    expect(found).toMatchObject({ hers: [], undecided: 2, why: 'same' });
  });
  it('one word answers for all of them, when nothing contradicts', () => {
    expect(whose(twins, HER, all)).toMatchObject({ hers: ['a', 'b'], by: 'named' });
  });
  it.each<[string, Candidate, object]>([
    ['another name', record('b', 'Henry Liddell'), { against: 1 }],
    ['another phone', record('b', 'Alice Liddell', '600100299'), { against: 1 }],
    ['a first name only', record('b', 'Alice'), { against: 1 }],
    ['no name', record('b', null), { nameless: 1 }],
    ['no name, with her phone', record('b', null, '600100200'), { nameless: 1 }],
    ['the address as the name', record('b', ALICE), { nameless: 1 }],
  ])('that word never covers %s: only its number settles it', (_, other, kinds) => {
    const her = { ...HER, email: ALICE };
    const both = [record('a', 'Alice Liddell'), other];
    expect(whose(both, her, all)).toMatchObject({
      ...{ hers: [], undecided: 2, why: 'not_covered' },
      kinds: { fitting: 1, ...kinds },
    });
    expect(whose([other], her, all).hers).toEqual([]);
    const withNumber = { hers: ['wszystkie', 'b'], others: [] };
    expect(whose(both, her, withNumber).hers).toEqual(['a', 'b']);
    // a slip of the pen settles nothing, and it is said
    const slip = whose(both, her, { hers: ['wszystkie', 'bb'], others: [] });
    expect(slip).toMatchObject({ hers: [], why: 'number_unknown', missing: 1 });
    expect(whose(both, her, { hers: ['wszystkie'], others: ['b'] })).toMatchObject({
      ...{ hers: ['a'], decided: 1, undecided: 0 },
    });
  });
  it('a number that nobody has stops the word also when it would cover the rest', () => {
    const at = { service: 'S', record: 'wpis', look: 'x', connector: 'mail', field: 'contactIds' };
    const found = whose(twins, HER, { hers: ['wszystkie', 'k999'], others: [] });
    expect(found).toMatchObject({ hers: [], undecided: 2, missing: 1 });
    const text = askWhose(found, at)[0]?.messagePl ?? '';
    expect(text).toContain('Numerów, których nie ma żaden wpis z tym adresem: 1.');
    expect(text).not.toContain('k999');
  });
  it('a record without a name is not called one with the same name', () => {
    const found = whose([...twins, record('c', null)], HER, nobody);
    expect(found.why).toBe('nameless');
    expect(whyPl(found)).toContain('nie każdy ma jej imię i nazwisko');
  });
  it('a record named by its number although it has another name: the plan says so', () => {
    const jan = record('j', 'Jan Kowalski');
    const found = whose([jan, ...twins], HER, { hers: ['j', 'a'], others: [] });
    expect([basisOf(found, 'j'), basisOf(found, 'a')]).toEqual(['named_differs', 'named']);
  });
  it('the question counts the kinds apart', () => {
    const found = whose([...twins, record('c', null), record('d', 'Henry Liddell')], HER, nobody);
    const at = { service: 'S', record: 'wpis', look: 'x', connector: 'mail', field: 'contactIds' };
    const text = askWhose(found, at)[0]?.messagePl ?? '';
    expect(text).toContain(
      '2 wpisy z jej imieniem i nazwiskiem (odpowiedz: wszystkie), 1 wpis bez nazwiska (wskaż go numerem albo odpowiedz, że nie jest jej), 1 wpis z innym',
    );
    const nameless = whose([record('c', null), record('e', null)], HER, nobody);
    expect(askWhose(nameless, at)[0]?.messagePl).not.toContain('wszystkie');
  });
  it('that word never reaches a record about which somebody said "not hers"', () => {
    const h = history([]);
    whose(twins, HER, { hers: [], others: ['b'] }, h);
    const later = whose(twins, HER, all, history(withAnswers([], h.notes())));
    expect(later).toMatchObject({ hers: ['a'], decided: 1 });
  });
  it('that word is not enough when earlier answers cannot be read', () => {
    const h = history([]);
    whose(twins, HER, { hers: [], others: ['b'] }, h);
    const changed = history(withAnswers([], h.notes()), { password: 'changed' });
    expect(whose(twins, HER, all, changed)).toMatchObject({ hers: [], why: 'unreadable' });
    // the number of her record is the way out, and it always works
    expect(whose(twins, HER, { hers: ['a'], others: [] }, changed).hers).toEqual(['a']);
  });
});

describe('a name in two columns', () => {
  it('counts like one', () => {
    const person = { firstName: 'Alice', lastName: 'Liddell' };
    expect(whose([record('a', 'Liddell Alice')], person, nobody).hers).toEqual(['a']);
    expect(whose([record('a', 'Henry Liddell')], person, nobody).why).toBe('name_differs');
    expect(whose([record('a', 'Alice')], { firstName: 'Alice' }, nobody).why).toBe('one_word');
  });
});

describe('what the plan holds about records', () => {
  it('marks and reasons, never a number; after the check nothing else may be changed', () => {
    const h = history([]);
    h.picks('cAlice', 'name_only', 'delete');
    h.picks('cTwin', 'name_only', 'delete');
    expect(h.picked()).toEqual([{ basis: 'name_only', does: 'delete', count: 2 }]);
    expect(h.planned()).toHaveLength(2);
    expect(JSON.stringify([h.planned(), h.picked()])).not.toMatch(/cAlice|cTwin/);
    h.settle();
    h.picks('cAlice', 'name_only', 'delete');
    expect(() => h.picks('cNew', 'name_only', 'delete')).toThrow('Uruchom nową próbę');
    expect(() => h.picks('cAlice', 'name_only', 'anonymize')).toThrow('Uruchom nową próbę');
    expect(h.picked()).toEqual([{ basis: 'name_only', does: 'delete', count: 2 }]);
  });
  it('nothing is keyed before it is needed: the key is slow on purpose', () => {
    let asked = 0;
    const h = historyOf([], { connector: 'S', system: 'acct' }, '1', () => String(++asked));
    whose([], HER, nobody, h);
    whose([record('a', 'Alice Liddell')], HER, nobody, h);
    expect([h.readable, h.moved, asked]).toEqual([true, false, 0]);
  });
});

describe('what a person said stays', () => {
  it('answers for another account of the service do not count, and that is said', () => {
    const known = first();
    const now = history(known, { system: 'acct2' });
    expect(now.readable).toBe(true);
    expect(whose([record('a', 'Alice Liddell')], HER, nobody, now)).toMatchObject({
      ...{ hers: [], undecided: 1, why: 'moved' },
    });
    // somebody else of the same shop has nothing to do with it
    expect(history(known, { system: 'acct2', subject: '2' }).moved).toBe(false);
    // a new answer for this account ends it
    const said = history(known, { system: 'acct2' });
    whose(both, HER, { hers: [], others: ['b'] }, said);
    const later = withAnswers(known, said.notes());
    expect(history(later, { system: 'acct2' }).moved).toBe(false);
  });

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
  const SECRETS = {
    GR_KEY,
    FA_TOKEN,
    STRIPE: new FakeStripe().validKey,
    AUTH0_ID: new FakeAuth0().clientId,
    AUTH0_SECRET: new FakeAuth0().clientSecret,
    MC: `${'0123456789abcdef'.repeat(2)}-us21`,
  };
  const server = setupServer();
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  afterAll(() => server.close());
  const connect = async (entry: Record<string, unknown>): Promise<SaasConnector> => {
    const [c] = await createSaasConnectors([entry], SECRETS, { http: testHttp() });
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

  it('Stripe and Auth0 compare letters: when nobody is found they say which forms were searched', async () => {
    const stripe = new FakeStripe().seed();
    const auth0 = new FakeAuth0().seed();
    server.use(...stripe.handlers(), ...auth0.handlers());
    const identity = { email: { column: 'email' } };
    const credentials = { clientId: 'env:AUTH0_ID', clientSecret: 'env:AUTH0_SECRET' };
    for (const entry of [
      { type: 'stripe', apiKey: 'env:STRIPE', identity },
      { type: 'auth0', domain: FakeAuth0.DOMAIN, credentials, identity },
    ]) {
      const c = await connect(entry);
      const out = await c.erase({ email: 'Nikt@example.test' }, 'delete', { dryRun: true });
      expect([c.type, out.note]).toEqual([c.type, expect.stringContaining('małymi literami')]);
      expect((out.coverage ?? []).map((x) => x.reason)).toContain('search_not_conclusive');
    }
  });

  it('Auth0: two ways to sign in are one question; the one without a name needs its number', async () => {
    const auth0 = new FakeAuth0().seed();
    Object.assign(auth0.users.get('google-oauth2|alice-g') ?? {}, { name: 'Alice Liddell' });
    Object.assign(auth0.users.get('auth0|alice0001') ?? {}, { name: ALICE });
    server.use(...auth0.handlers());
    const c = await connect({
      type: 'auth0',
      domain: FakeAuth0.DOMAIN,
      credentials: { clientId: 'env:AUTH0_ID', clientSecret: 'env:AUTH0_SECRET' },
      identity: {
        email: { column: 'email' },
        firstName: { column: 'f' },
        lastName: { column: 'l' },
      },
    });
    const her = { email: ALICE, firstName: 'Alice', lastName: 'Liddell' };
    const [block] = (await c.precheck?.(her)) ?? [];
    expect(block?.messagePl).toContain('auth0.otherUserIds zamiast numerów słowo wszystkie');
    await c.erase({ ...her, otherUserIds: 'wszystkie' }, 'delete', apply);
    expect(auth0.users.size).toBe(3);
    await c.erase({ ...her, otherUserIds: 'wszystkie,auth0|alice0001' }, 'delete', apply);
    expect([...auth0.users.keys()]).toEqual(['auth0|bob0002']);
  });

  it.each(['GetResponse', 'Fakturownia'])(
    '%s: a record that comes between the check and the deletion stops this service',
    async (service) => {
      const isGr = service === 'GetResponse';
      gr.contacts = [contact('cAlice')];
      fa.cards = [card(101, { external_id: '' })];
      const c = await connect(
        isGr ? grEntry : { ...faEntry, identity: { email: { column: 'email' } } },
      );
      const her = { email: ALICE, name: 'Alice Liddell' };
      const known = history([]);
      expect(await c.precheck?.(her, known)).toEqual([]);
      known.settle();
      // hers is gone, and a namesake has her address now
      gr.contacts = [contact('cNew')];
      fa.cards = [card(109, { external_id: '' })];
      await expect(c.erase(her, 'delete', { ...apply, known })).rejects.toThrow(
        'u tego dostawcy niczego nie zmieniono',
      );
      expect([gr.contacts.length, fa.cards.length, fa.writes]).toEqual([1, 1, []]);
    },
  );

  describe.each([
    ['a joint name', 'Alice i Bob Liddell'],
    ['the address as the name', ALICE],
  ])('%s', (_n, name) => {
    const her = { email: ALICE, name: 'Alice Liddell' };
    const FIELD: Record<string, string> = {
      ...{ getresponse: 'contactIds', fakturownia: 'clientIds', mailchimp: 'listIds' },
      ...{ stripe: 'otherCustomerIds', auth0: 'otherUserIds' },
    };
    const asked = async (entry: Record<string, unknown>, left: () => unknown): Promise<void> => {
      const c = await connect(entry);
      const before = JSON.stringify(left());
      expect(await c.precheck?.(her)).toMatchObject([{ code: 'owner_not_confirmed' }]);
      const look = await c.erase(her, 'delete', { dryRun: true });
      expect(look.note).toContain('nie wiadomo');
      const out = await c.erase(her, 'delete', apply);
      expect((out.coverage ?? []).map((x) => x.cause)).toContain('owner_not_confirmed');
      expect((out.coverage ?? []).map((x) => x.state)).not.toContain('executed');
      expect(JSON.stringify(left())).toBe(before);
      // the word answers for records with her full name, and this is none
      const field = FIELD[c.type] ?? '';
      expect(await c.precheck?.({ ...her, [field]: 'wszystkie' })).toHaveLength(1);
      await c.erase({ ...her, [field]: 'wszystkie' }, 'delete', apply);
      expect(JSON.stringify(left())).toBe(before);
    };
    it('GetResponse asks', async () => {
      gr.contacts = [contact('cOther', ALICE, 'NEWS', name)];
      await asked(grEntry, () => gr.contacts);
    });
    it('Fakturownia asks', async () => {
      fa.cards = [card(101, { name })];
      await asked(faEntry, () => fa.cards);
    });
    it('Stripe asks', async () => {
      const stripe = new FakeStripe().seed();
      const alice = stripe.customers.get('cus_Alice00000001');
      if (alice) alice.name = name;
      server.use(...stripe.handlers());
      await asked(
        { type: 'stripe', apiKey: 'env:STRIPE', identity: { email: { column: 'email' } } },
        () => [...stripe.customers],
      );
    });
    it('Auth0 asks', async () => {
      const auth0 = new FakeAuth0().seed();
      auth0.users.delete('google-oauth2|alice-g');
      Object.assign(auth0.users.get('auth0|alice0001') ?? {}, { name });
      server.use(...auth0.handlers());
      await asked(
        {
          type: 'auth0',
          domain: FakeAuth0.DOMAIN,
          credentials: { clientId: 'env:AUTH0_ID', clientSecret: 'env:AUTH0_SECRET' },
          identity: { email: { column: 'email' } },
        },
        () => [...auth0.users],
      );
    });
    it('Mailchimp asks', async () => {
      const members = new Set([createHash('md5').update(ALICE).digest('hex')]);
      const MC = 'https://us21.api.mailchimp.com/3.0/lists';
      server.use(
        http.get(`${MC}/:list/members/:hash`, ({ params }) =>
          members.has(String(params.hash))
            ? json({ id: params.hash, merge_fields: { FNAME: name, LNAME: '' } })
            : json({}, 404),
        ),
        http.get(`${MC}/:list`, ({ params }) => json({ id: params.list })),
        http.get(MC, () => json({ lists: [{ id: 'a1b2c3d4e5' }], total_items: 1 })),
        http.post(`${MC}/:list/members/:hash/actions/delete-permanent`, ({ params }) => {
          members.delete(String(params.hash));
          return new HttpResponse(null, { status: 204 });
        }),
      );
      await asked(
        {
          type: 'mailchimp',
          apiKey: 'env:MC',
          listIds: ['a1b2c3d4e5'],
          identity: { email: { column: 'email' } },
        },
        () => [...members],
      );
    });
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
