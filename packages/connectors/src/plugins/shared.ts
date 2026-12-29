import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpError, type HttpClientOptions } from '../http.js';
import type {
  PluginContext,
  ProviderBlock,
  RecordBasis,
  RecordHistory,
  SubjectIdentity,
} from '../types.js';

/** What a test or the caller may change in the HTTP client of a plugin. */
export const httpOptions = ({ logger, http }: PluginContext): Partial<HttpClientOptions> => ({
  ...(logger ? { logger } : {}),
  ...http,
});

/** Only a read, and the same read ends the same way: neither "run again" nor "the answer is lost" fits. */
export class EndlessListError extends StonekeepError {}

/**
 * Every row of a list that ends with a page that is not full. When a full page brings nothing new,
 * the provider ignores the page number: the list is not known to be complete, so it is refused. It is
 * refused too when it does not end: one person has no 50 000 records, and the memory is not endless.
 */
const MAX_PAGES = 500;
const MAX_ROWS = 50_000;
export async function allPages<T extends object>(
  perPage: number,
  read: (page: number) => Promise<unknown>,
  idOf: (row: Partial<T>) => unknown,
  unexpected: () => Error,
): Promise<Map<string, Partial<T>>> {
  const rows = new Map<string, Partial<T>>();
  for (let page = 1; ; page++) {
    const list = await read(page);
    if (!Array.isArray(list)) throw unexpected();
    const before = rows.size;
    for (const row of list as (Partial<T> | null)[]) {
      const id = row === null ? undefined : idOf(row);
      if (row === null || !(typeof id === 'number' || (typeof id === 'string' && id !== '')))
        throw unexpected();
      rows.set(String(id), row);
    }
    if (list.length < perPage) return rows;
    if (rows.size === before) throw unexpected();
    if (page >= MAX_PAGES || rows.size >= MAX_ROWS)
      throw new EndlessListError(
        'IO',
        `The list at the provider does not end: stopped after ${page} pages and ${rows.size} entries. Nothing was changed there ` +
          '(lista u dostawcy nie ma końca, więc nie wiadomo, czy jest pełna; niczego tam nie zmieniono)',
      );
  }
}

/**
 * A 200 that carries an error beside its data is not the documented answer: an empty list in it does
 * not say "nothing there". True for a member `error` or `errors` that holds something, for
 * `success: false`, and for a `status` that is a word for a failure.
 */
export function saysError(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  const holds = (v: unknown): boolean =>
    v !== undefined &&
    v !== null &&
    v !== false &&
    v !== '' &&
    !(Array.isArray(v) && v.length === 0) &&
    !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
  return (
    holds(b['error']) ||
    holds(b['errors']) ||
    b['success'] === false ||
    (typeof b['status'] === 'string' && /^(error|fail(ed|ure)?)$/i.test(b['status']))
  );
}

/**
 * Spellings under which a provider with a case-sensitive search may hold this address. They are
 * only searched for: whether two spellings are one person is never decided here.
 */
export function emailForms(...emails: readonly (string | null | undefined)[]): string[] {
  const forms = emails.flatMap((e) => {
    const address = e?.trim() ?? '';
    return address.includes('@') ? [address, address.toLowerCase()] : [];
  });
  return [...new Set(forms)];
}

/** What was searched for, see `emailForms`. Stripe and Auth0 compare letters; others do not say. */
export const FORMS_PL = 'szukano adresu tylko tak, jak jest zapisany w sklepie, i małymi literami';
/** Nothing about an address when only a number was looked up. */
export const formsPl = (email: string | undefined): string =>
  email === undefined || email === '' ? '' : `; ${FORMS_PL}`;
/** For services whose documentation does not say how they compare an address (read 2026-12-20). */
export const LETTERS_PL = `${FORMS_PL}, a dokumentacja dostawcy nie mówi, czy wielkość liter ma znaczenie`;

/** Nothing more was found by the address, and the address may stand there in other letters. */
export const notConclusive = (resource: string): ResourceCoverage => ({
  ...{ resource, state: 'unknown', reason: 'search_not_conclusive', count: null },
});

/** Ids a person typed into one field, separated by commas or spaces. */
export const idList = (value: string | undefined): string[] =>
  (value ?? '').split(/[\s,]+/).filter((id) => id !== '');

/**
 * Instead of numbers: every record that has her full name and nothing against it. No other one, so that the
 * word never does more than the question said. The rest needs a number beside it.
 */
export const ALL_HERS = 'wszystkie';

/** A record that a search by the address brought. */
export interface Candidate {
  id: string;
  /** What the record says her name is. Each entry is a whole name: first name and surname together. */
  name: readonly unknown[];
  phones?: readonly unknown[];
}

export interface Whose {
  hers: string[];
  /** Why those are hers. */
  by?: RecordBasis | undefined;
  /** Other records with the address, about which nobody has decided. */
  others: number;
  /** Records about which a person said earlier that they are somebody else's. */
  decided: number;
  /** Nobody knows whose these are. Then `hers` is empty. */
  undecided: number;
  why?: keyof typeof WHY_PL | undefined;
  /** Of the undecided ones: with her full name, without any name, with something that contradicts. */
  kinds?: { fitting: number; nameless: number; against: number } | undefined;
  /** Numbers that a person typed beside the word, and that no record has. */
  missing?: number | undefined;
  /** Named by its number, although its name is another one than in the shop. */
  differing?: readonly string[] | undefined;
}

const WHY_PL = {
  several: 'pasuje ich kilka',
  nameless: 'jest ich kilka i nie każdy ma jej imię i nazwisko',
  number_unknown: 'podanego numeru nie ma wśród znalezionych wpisów',
  not_covered: `słowo ${ALL_HERS} obejmuje tylko wpisy z jej imieniem i nazwiskiem, a są też inne`,
  same: 'jest ich kilka i żaden nie przeczy, że to ona, ale jeden adres mogą mieć dwie osoby o tym samym nazwisku',
  name_differs:
    'imię i nazwisko nie są w nim takie same jak w bazie sklepu (inne, niepełne albo dwóch osób)',
  phone_differs: 'jest w nim inny telefon niż w bazie sklepu',
  one_word:
    'w bazie sklepu jest tylko jedno słowo imienia, a samo imię niczego nie dowodzi: wskaż w identity.name kolumnę z imieniem i nazwiskiem albo dwie kolumny w identity.firstName i identity.lastName',
  nothing_to_compare:
    'nie ma w nim imienia i nazwiska do porównania, a adres i telefon może dzielić cała rodzina',
  person_unknown:
    'program nie zna imienia i nazwiska tej osoby: dopisz w konfiguracji łącznika kolumnę identity.name albo dwie: identity.firstName i identity.lastName',
  earlier: 'wcześniej pod tym adresem był jeszcze inny wpis',
  unreadable:
    'zapisanych wcześniej odpowiedzi nie da się odczytać, np. po zmianie hasła bazy, więc mógł już ktoś powiedzieć, że to inna osoba. Sama odpowiedź „nie jej” tu nie wystarczy: podaj numer jej wpisu, to działa zawsze',
  moved:
    'wcześniejsze odpowiedzi o tej osobie zapisano dla innego konta tej usługi, więc tutaj nie obowiązują',
} as const;

/** A name that a service keeps in two fields. */
export const fullName = (first: unknown, last: unknown): string =>
  [first, last].filter((v) => typeof v === 'string' && v.trim() !== '').join(' ');

/** Nothing else is taken away from a name. `Pan` alone is a surname too, so two words have to be left. */
const TITLES = new Set(['pan', 'pani', 'mr', 'mrs', 'ms', 'dr', 'inz']);
const INVISIBLE = /[\p{Cf}\p{Cc}\u115f\u1160\u2800\u3164\uffa0]/gu;
const asRead = (v: unknown): string =>
  typeof v === 'string'
    ? v
        .replace(/[\t\n\r]/g, ' ')
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .replace(INVISIBLE, '')
        .replace(/[łŁ]/g, 'l')
        .toLowerCase()
        .trim()
    : '';
const wordsOf = (text: string): string[] => text.match(/\p{L}+/gu) ?? [];

/**
 * The words of a name, sorted. Undefined: there is none, or the field holds the address in another form,
 * as services fill it in when nobody typed a name. `odd`: something that no name of one person has
 * ("&", "/", digits), so it may be the record of two.
 */
function nameIn(v: unknown, address: string): { words: string[]; odd: boolean } | undefined {
  const text = asRead(v);
  const all = wordsOf(text);
  if (all.length === 0) return undefined;
  if (text.includes('@')) return undefined;
  if (/[.\d_]/.test(text) && all.every((w) => address.includes(w))) return undefined;
  return {
    words: all.filter((w) => !TITLES.has(w)).sort(),
    odd: /[^\p{L}\s.,'’-]/u.test(text),
  };
}

/** Seven digits are the least that says whose a phone is. The prefix of a country may be missing. */
const phoneIn = (v: unknown): string => {
  const digits = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '') : '';
  return digits.length < 7 ? '' : digits.slice(-9);
};

/** One column with the whole name, or two. */
const shopName = (person: SubjectIdentity): string | undefined =>
  person['name'] ?? fullName(person['firstName'], person['lastName']);

/** Both are mapped and say different things. `name` counts then, and the person has to know. */
export function namesDisagree(person: SubjectIdentity): boolean {
  const two = fullName(person['firstName'], person['lastName']);
  if (person['name'] === undefined || two === '') return false;
  const words = (text: string): string =>
    wordsOf(asRead(text))
      .filter((w) => !TITLES.has(w))
      .sort()
      .join(' ');
  return words(person['name']) !== words(two);
}

type Word = 'same' | 'differs' | 'missing';

/**
 * Is it the same name? Only with the same words, in any order: one word more is another person or two
 * people, one word less may be anybody of the family.
 */
function nameSays(c: Candidate, person: SubjectIdentity): Word {
  const address = asRead(person['email']);
  const shop = nameIn(shopName(person), address);
  const names = c.name.map((n) => nameIn(n, address)).filter((n) => n !== undefined);
  if (names.length === 0 || shop === undefined || shop.words.length === 0) return 'missing';
  // With one word the shop cannot prove anything, but it can see that the record names somebody else.
  if (shop.words.length === 1)
    return names.every((n) => shop.words.every((w) => n.words.includes(w))) ? 'missing' : 'differs';
  const same = (n: { words: string[]; odd: boolean }): boolean =>
    !n.odd && !shop.odd && n.words.join(' ') === shop.words.join(' ');
  return names.every(same) ? 'same' : 'differs';
}

function phoneSays(c: Candidate, person: SubjectIdentity): Word {
  const shop = phoneIn(person['phone']);
  const phones = (c.phones ?? []).map(phoneIn).filter((p) => p !== '');
  if (shop === '' || phones.length === 0) return 'missing';
  return phones.includes(shop) ? 'same' : 'differs';
}

/**
 * Does the record say the same as the shop? Only the same full name proves it, and only when nothing
 * contradicts: the same name with another phone may be a mother and her daughter. The address and the
 * phone are just what a household shares, so the same phone proves nothing; it can only contradict.
 */
function fits(c: Candidate, person: SubjectIdentity): true | keyof typeof WHY_PL {
  const name = nameSays(c, person);
  if (name === 'differs') return 'name_differs';
  if (phoneSays(c, person) === 'differs') return 'phone_differs';
  if (name === 'same') return true;
  const shop = nameIn(shopName(person), asRead(person['email']))?.words.length ?? 0;
  return shop >= 2 ? 'nothing_to_compare' : shop === 1 ? 'one_word' : 'person_unknown';
}

const contradicts = (says: ReturnType<typeof fits>): boolean =>
  says === 'name_differs' || says === 'phone_differs';

/**
 * Whose are the records that the search by the address brought? The address never decides by itself: a
 * mailbox is shared, inherited and mistyped, and what is deleted here is gone for somebody else.
 *
 * A record is hers when a person named it in this case, or when it is the only one, says the same about her
 * as the shop does (`fits`) and there never was another candidate. Otherwise a person is asked. What a person
 * said is not asked again: such a record is only counted.
 */
export function whose(
  candidates: readonly Candidate[],
  person: SubjectIdentity,
  said: { hers: readonly string[]; others: readonly string[] },
  known?: RecordHistory,
): Whose {
  const none: Whose = { hers: [], others: 0, decided: 0, undecided: 0 };
  const isDecided = (c: Candidate): boolean => known?.isOther(c.id) === true;
  const differing = (ids: readonly string[]): string[] =>
    candidates
      .filter((c) => ids.includes(c.id) && fits(c, person) === 'name_differs')
      .map((c) => c.id);
  const missing = said.hers.filter(
    (id) => id !== ALL_HERS && !candidates.some((c) => c.id === id),
  ).length;
  if (said.hers.includes(ALL_HERS)) {
    const rest = candidates.filter((c) => !isDecided(c) && !said.others.includes(c.id));
    const covered = rest.every((c) => said.hers.includes(c.id) || fits(c, person) === true);
    if (covered && missing === 0 && known?.readable !== false) {
      for (const c of rest) known?.saw(c.id, 'hers');
      for (const id of said.others)
        if (candidates.some((c) => c.id === id)) known?.saw(id, 'other');
      const decided = candidates.length - rest.length;
      const hers = rest.map((c) => c.id);
      return { ...none, hers, by: 'named', differing: differing(hers), decided };
    }
  } else if (said.hers.length > 0) {
    const hers = candidates.filter((c) => said.hers.includes(c.id)).map((c) => c.id);
    const rest = candidates.filter((c) => !hers.includes(c.id));
    for (const id of hers) known?.saw(id, 'hers');
    // A number that is not there may be a slip of the pen. Then "the others are not hers" was never said,
    // and her own record must not be marked as somebody else's for good.
    const sure = said.hers.every((id) => hers.includes(id));
    for (const c of rest) known?.saw(c.id, sure || said.others.includes(c.id) ? 'other' : 'open');
    const decided = rest.filter((c) => isDecided(c) || said.others.includes(c.id)).length;
    return {
      ...{ ...none, hers, by: 'named', differing: differing(hers) },
      ...{ others: rest.length - decided, decided },
    };
  }
  for (const c of candidates) if (said.others.includes(c.id)) known?.saw(c.id, 'other');
  const rest = candidates.filter((c) => !isDecided(c) && !said.others.includes(c.id));
  const decided = candidates.length - rest.length;
  if (rest.length === 0) return { ...none, decided };
  const answers = rest.map((c) => fits(c, person));
  const ask = (why: keyof typeof WHY_PL): Whose => {
    for (const c of rest) known?.saw(c.id, 'open');
    const kinds = {
      fitting: answers.filter((a) => a === true).length,
      nameless: answers.filter((a) => a === 'nothing_to_compare').length,
      against: answers.filter(contradicts).length,
    };
    return { ...none, decided, undecided: rest.length, why, kinds, missing };
  };
  const open = answers.find((a) => a !== true);
  if (known?.readable === false) return ask('unreadable');
  if (known?.moved === true) return ask('moved');
  if (said.hers.includes(ALL_HERS)) return ask(missing > 0 ? 'number_unknown' : 'not_covered');
  if (rest.length > 1)
    return ask(answers.some(contradicts) ? 'several' : open === undefined ? 'same' : 'nameless');
  if (open !== undefined) return ask(open);
  if (decided > 0 || known?.hadOtherThan(rest.map((c) => c.id)) === true) return ask('earlier');
  const compared = rest.every((c) => phoneSays(c, person) === 'same');
  return { ...none, hers: rest.map((c) => c.id), by: compared ? 'name' : 'name_only' };
}

/**
 * `whose` for a service whose id of her the shop may keep itself (`linked`). Then nothing has to be
 * guessed: every other record with the address is only named.
 */
export function whoseOf(
  candidates: readonly Candidate[],
  person: SubjectIdentity,
  at: { linked: boolean; hers: readonly string[]; others: readonly string[]; said: boolean },
  known?: RecordHistory,
): Whose {
  // The caller has checked the numbers. The record that the shop links may have no address at all.
  const there = (id: string): boolean => id === ALL_HERS || candidates.some((c) => c.id === id);
  const hers = at.hers.includes(ALL_HERS) ? at.hers.filter(there) : at.hers;
  if (at.said || !at.linked) return whose(candidates, person, { ...at, hers }, known);
  const rest = candidates.filter((c) => !at.hers.includes(c.id));
  for (const c of rest) known?.saw(c.id, at.others.includes(c.id) ? 'other' : 'open');
  const decided = rest.filter(
    (c) => at.others.includes(c.id) || known?.isOther(c.id) === true,
  ).length;
  return { hers: [], others: rest.length - decided, decided, undecided: 0 };
}

const recordsPl = (n: number): string => {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? 'wpis' : few ? 'wpisy' : 'wpisów'}`;
};

/** What was found, kind by kind: the word answers for the first kind only. */
function kindsPl(kinds: Whose['kinds']): string {
  if (kinds === undefined) return '';
  const { fitting, nameless, against } = kinds;
  const byNumber = (n: number): string =>
    n === 1
      ? 'wskaż go numerem albo odpowiedz, że nie jest jej'
      : 'każdy wskaż numerem albo odpowiedz, że nie jest jej';
  const said = [
    ...(fitting > 0
      ? [`${recordsPl(fitting)} z jej imieniem i nazwiskiem (odpowiedz: ${ALL_HERS})`]
      : []),
    ...(nameless > 0 ? [`${recordsPl(nameless)} bez nazwiska (${byNumber(nameless)})`] : []),
    ...(against > 0
      ? [
          `${recordsPl(against)} z innym albo niepełnym nazwiskiem lub z innym telefonem (${byNumber(against)})`,
        ]
      : []),
  ];
  return said.length === 0 ? '' : `Jest tam: ${said.join(', ')}. `;
}

/** The question for a person, before anything is changed. Never holds an id, a name or an address. */
export function askWhose(
  found: Whose,
  at: {
    service: string;
    record: string;
    look: string;
    connector: string;
    /** Field for the ids that are hers, and for those that are not. */
    field: string;
    not?: string;
    /** What led to the record. Missing: her e-mail address. */
    by?: 'phone';
  },
): ProviderBlock[] {
  if (found.undecided === 0) return [];
  const { field, not = `not${field.charAt(0).toUpperCase()}${field.slice(1)}` } = at;
  return [
    {
      code: found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
      messagePl:
        `${at.service}: nie wiadomo, czy ${at.record} z ${at.by === 'phone' ? 'numerem telefonu' : 'adresem e-mail'} tej osoby należy do niej (wpisów: ${found.undecided}), bo ${WHY_PL[found.why ?? 'several']}. ` +
        ((found.missing ?? 0) > 0
          ? `Numerów, których nie ma żaden wpis z tym ${at.by === 'phone' ? 'telefonem' : 'adresem'}: ${found.missing}. Sprawdź, czy nie ma w nich pomyłki i czy są z tej usługi. `
          : '') +
        (found.undecided > 1 ? kindsPl(found.kinds) : '') +
        (at.by === 'phone'
          ? 'Jeden numer telefonu często ma cała rodzina albo firma, więc niczego nie zmieniono. '
          : 'Ten sam adres może mieć ktoś inny, więc niczego nie zmieniono. ') +
        `Sprawdź to w panelu (${at.look}). Wpis tej osoby wskaż numerem: --saas-identity-env ${at.connector}.${field}=NAZWA_ZMIENNEJ. ` +
        `Gdy należy do kogoś innego albo nie wiadomo do kogo: ${at.connector}.${not}=NAZWA_ZMIENNEJ. Kilka numerów oddziel przecinkiem.${found.undecided > 1 && (found.kinds?.fitting ?? 0) > 0 ? ` Gdy wpisy z jej imieniem i nazwiskiem są jej, możesz wpisać w ${at.connector}.${field} zamiast numerów słowo ${ALL_HERS}. Numer innego jej wpisu dopisz po przecinku.` : ''} Stonekeep zapamięta tę odpowiedź.`,
    },
  ];
}

/** Why this record is taken for hers. The person who approves the plan reads it. */
export const basisOf = (found: Pick<Whose, 'by' | 'differing'>, id: string): RecordBasis =>
  found.differing?.includes(id) === true ? 'named_differs' : (found.by ?? 'named');

/** What is open about the records that were not touched. */
export function restOf(
  resource: string,
  found: Pick<Whose, 'others' | 'decided'>,
  dryRun: boolean,
  /** False when the service may hold the address in letters that were not searched for. */
  conclusive = true,
): ResourceCoverage[] {
  if (found.others + found.decided === 0)
    return [conclusive ? coverageOfFound(resource, 0, dryRun) : notConclusive(resource)];
  return [
    ...(found.others > 0 ? [open(resource, 'other_records', found.others)] : []),
    ...(found.decided > 0 ? [open(resource, 'decided_other', found.decided)] : []),
  ];
}

/** Why nobody knows whose a record is, for the note that the plan shows. */
export const whyPl = (found: Pick<Whose, 'why'>): string =>
  found.why === undefined ? '' : `: ${WHY_PL[found.why]}`;

/**
 * For the note of a report: the plan names what somebody decided earlier. The number stands away from the
 * word "osoba": "osoby: 1" would read like the number of a customer, and the file would be refused.
 */
export const decidedPl = (n: number): string =>
  n === 0
    ? ''
    : `; nie ruszono wpisów (${n}), o których wcześniej zdecydowano, że należą do innej osoby (pomyłkę cofa podanie numeru wpisu jako wpisu tej osoby)`;

/** Something about this resource is open, and `cause` tells the person what to do. */
export const open = (
  resource: string,
  cause: NonNullable<ResourceCoverage['cause']>,
  count: number | null = null,
): ResourceCoverage => ({ resource, state: 'unknown', reason: 'not_measured', count, cause });

/**
 * A place where data of hers can stay and where the program cannot look. It stands in every result,
 * so that a request never reads as finished while nobody has looked there or approved why not.
 */
export const beyond = (resource: string): ResourceCoverage => ({
  resource,
  state: 'unknown',
  reason: 'not_covered',
  count: null,
  cause: 'out_of_reach',
});

/**
 * The row of a place that hangs on her record, when there is no record to look under: no identifier
 * to search by, nobody found (then there is nothing of that kind either), or several records and
 * nobody knows which is hers.
 */
export const without = (
  why: 'no_identifier' | 'nobody' | 'undecided',
  dryRun: boolean,
  cause: 'several_records' | 'owner_not_confirmed' = 'several_records',
): ((resource: string) => ResourceCoverage) =>
  why === 'no_identifier'
    ? (resource) => ({
        ...{ resource, state: 'missing_identifier', reason: 'identifier_not_available' },
        count: null,
      })
    : why === 'undecided'
      ? (resource) => open(resource, cause)
      : (resource) => coverageOfFound(resource, 0, dryRun);

/**
 * For what hangs on the record `main` when no record of hers was found: "nothing" only where the
 * search for the record itself was conclusive. A search that may have missed her says as little
 * about what hangs on her record as about the record.
 */
export function withoutRecord(
  coverage: readonly ResourceCoverage[],
  main: string,
  dryRun: boolean,
): (resource: string) => ResourceCoverage {
  const rows = coverage.filter((c) => c.resource === main);
  const sure = rows.some((c) => c.state === 'no_match') && rows.every((c) => c.state !== 'unknown');
  return sure ? without('nobody', dryRun) : notConclusive;
}

/** `coverage`, and the rows of `rest` for the places it does not name yet. */
export function everyPlace(
  coverage: readonly ResourceCoverage[],
  rest: readonly ResourceCoverage[],
): ResourceCoverage[] {
  const named = new Set(coverage.map((c) => c.resource));
  return [...coverage, ...rest.filter((r) => !named.has(r.resource))];
}

/** The result, or undefined when the key may not read this kind of record. */
export async function unlessForbidden<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return undefined;
    throw error;
  }
}

/** Undefined for an address without a readable host, e.g. `https://secure%2Epayu.com:x`. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/\.$/, '');
  } catch {
    return undefined;
  }
}

/**
 * An entry marked as a sandbox (the default) must not reach real people because of its address. It is
 * refused when the config is read, so before any request and before the key is resolved.
 */
export const sandboxStaysSandbox =
  (hosts: { production: string }) =>
  (c: { environment: string; apiBase?: string | undefined }, ctx: z.RefinementCtx): void => {
    if (c.environment === 'sandbox' && c.apiBase !== undefined && hostOf(c.apiBase) === undefined)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['apiBase'],
        message: 'is not a readable address (adresu nie da się odczytać)',
      });
    else if (
      c.environment === 'sandbox' &&
      c.apiBase !== undefined &&
      hostOf(c.apiBase) === hostOf(hosts.production)
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['apiBase'],
        message:
          'this is the production address, but the entry is a sandbox. Remove apiBase, or set environment: production ' +
          '(adres produkcyjny w konfiguracji oznaczonej jako testowa)',
      });
  };

/** A test key or a sandbox: nothing it finds or misses is about real people. */
export const TEST_DATA: ResourceCoverage = open('live_data', 'test_mode');
