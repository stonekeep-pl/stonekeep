import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpError, type HttpClientOptions } from '../http.js';
import type { PluginContext, ProviderBlock, RecordHistory, SubjectIdentity } from '../types.js';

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

/** Ids a person typed into one field, separated by commas or spaces. */
export const idList = (value: string | undefined): string[] =>
  (value ?? '').split(/[\s,]+/).filter((id) => id !== '');

/** A record that a search by the address brought. */
export interface Candidate {
  id: string;
  /** The name in the record, in as many fields as it has. */
  name: readonly unknown[];
  phones?: readonly unknown[];
}

export interface Whose {
  hers: string[];
  /** Other records with the address, about which nobody has decided. */
  others: number;
  /** Records about which a person said earlier that they are somebody else's. */
  decided: number;
  /** Nobody knows whose these are. Then `hers` is empty. */
  undecided: number;
  why?: keyof typeof WHY_PL | undefined;
}

const WHY_PL = {
  several: 'pasuje ich kilka',
  name_differs: 'jest w nim inne imię lub nazwisko niż w bazie sklepu',
  nothing_to_compare: 'nie ma w nim imienia, nazwiska ani telefonu, które dałoby się porównać',
  person_unknown:
    'program nie zna imienia ani telefonu tej osoby: dopisz kolumnę identity.name albo identity.phone w konfiguracji łącznika',
  earlier: 'wcześniej pod tym adresem był jeszcze inny wpis',
  unreadable:
    'zapisanych wcześniej odpowiedzi nie da się odczytać, np. po zmianie hasła bazy, więc mógł już ktoś powiedzieć, że to inna osoba',
} as const;

const wordsIn = (values: readonly unknown[]): Set<string> =>
  new Set(
    values
      .filter((v) => typeof v === 'string')
      .join(' ')
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[łŁ]/g, 'l')
      .toLowerCase()
      .match(/\p{L}+/gu) ?? [],
  );
const lastDigits = (v: unknown): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\D/g, '').slice(-9) : '';

/**
 * Does the record say the same as the shop? Both names in full, or the first name and the surname of one
 * inside the other. A first name alone is too little, and another name outweighs the same phone.
 */
function fits(c: Candidate, person: SubjectIdentity): true | 'name_differs' | 'nothing_to_compare' {
  const [a, b] = [wordsIn(c.name), wordsIn([person['name']])];
  const common = [...a].filter((w) => b.has(w)).length;
  if (
    common > 0 &&
    (common === Math.max(a.size, b.size) || (common > 1 && common === Math.min(a.size, b.size)))
  )
    return true;
  if (a.size > 0 && b.size > 0 && common < Math.min(a.size, b.size)) return 'name_differs';
  const phone = lastDigits(person['phone']);
  if (phone.length === 9 && (c.phones ?? []).some((p) => lastDigits(p) === phone)) return true;
  return 'nothing_to_compare';
}

/**
 * Whose are the records that the search by the address brought? The address never decides by itself: a
 * mailbox is shared, inherited and mistyped, and what is deleted here is gone for somebody else.
 *
 * A record is hers when a person named it in this case (`named`), or when all of them say the same about
 * her as the shop does and there never was another candidate. Otherwise a person is asked. What a person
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
  if (said.hers.length > 0) {
    const hers = candidates.filter((c) => said.hers.includes(c.id)).map((c) => c.id);
    const rest = candidates.filter((c) => !hers.includes(c.id));
    for (const id of hers) known?.saw(id, 'hers');
    // A number that is not there may be a slip of the pen. Then "the others are not hers" was never said,
    // and her own record must not be marked as somebody else's for good.
    const sure = said.hers.every((id) => hers.includes(id));
    for (const c of rest) known?.saw(c.id, sure || said.others.includes(c.id) ? 'other' : 'open');
    const decided = rest.filter((c) => isDecided(c) || said.others.includes(c.id)).length;
    return { ...none, hers, others: rest.length - decided, decided };
  }
  for (const c of candidates) if (said.others.includes(c.id)) known?.saw(c.id, 'other');
  const rest = candidates.filter((c) => !isDecided(c) && !said.others.includes(c.id));
  const decided = candidates.length - rest.length;
  if (rest.length === 0) return { ...none, decided };
  const ask = (why: keyof typeof WHY_PL): Whose => {
    for (const c of rest) known?.saw(c.id, 'open');
    return { ...none, decided, undecided: rest.length, why };
  };
  const answers = rest.map((c) => fits(c, person));
  if (!answers.every((a) => a === true))
    return ask(
      rest.length > 1
        ? 'several'
        : !person['name'] && !person['phone']
          ? 'person_unknown'
          : answers.includes('name_differs')
            ? 'name_differs'
            : 'nothing_to_compare',
    );
  if (known?.readable === false) return ask('unreadable');
  if (decided > 0 || known?.hadOtherThan(rest.map((c) => c.id)) === true) return ask('earlier');
  return { ...none, hers: rest.map((c) => c.id) };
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
  if (at.said || !at.linked) return whose(candidates, person, at, known);
  const rest = candidates.filter((c) => !at.hers.includes(c.id));
  for (const c of rest) known?.saw(c.id, at.others.includes(c.id) ? 'other' : 'open');
  const decided = rest.filter(
    (c) => at.others.includes(c.id) || known?.isOther(c.id) === true,
  ).length;
  return { hers: [], others: rest.length - decided, decided, undecided: 0 };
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
  },
): ProviderBlock[] {
  if (found.undecided === 0) return [];
  const { field, not = `not${field.charAt(0).toUpperCase()}${field.slice(1)}` } = at;
  return [
    {
      code: found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
      messagePl:
        `${at.service}: nie wiadomo, czy ${at.record} z adresem e-mail tej osoby należy do niej (wpisów: ${found.undecided}), bo ${WHY_PL[found.why ?? 'several']}. ` +
        'Ten sam adres może mieć ktoś inny, więc niczego nie zmieniono. ' +
        `Sprawdź to w panelu (${at.look}). Wpis tej osoby wskaż numerem: --saas-identity-env ${at.connector}.${field}=NAZWA_ZMIENNEJ. ` +
        `Gdy należy do kogoś innego albo nie wiadomo do kogo: ${at.connector}.${not}=NAZWA_ZMIENNEJ. Kilka numerów oddziel przecinkiem. Stonekeep zapamięta tę odpowiedź.`,
    },
  ];
}

/** What is open about the records that were not touched. */
export function restOf(
  resource: string,
  found: Pick<Whose, 'others' | 'decided'>,
  dryRun: boolean,
): ResourceCoverage[] {
  if (found.others + found.decided === 0) return [coverageOfFound(resource, 0, dryRun)];
  return [
    ...(found.others > 0 ? [open(resource, 'other_records', found.others)] : []),
    ...(found.decided > 0 ? [open(resource, 'decided_other', found.decided)] : []),
  ];
}

/**
 * For the note of a report: the plan names what somebody decided earlier. The number stands away from the
 * word "osoba": "osoby: 1" would read like the number of a customer, and the file would be refused.
 */
export const decidedPl = (n: number): string =>
  n === 0
    ? ''
    : `; nie ruszono wpisów (${n}), o których wcześniej zdecydowano, że należą do innej osoby`;

/** Something about this resource is open, and `cause` tells the person what to do. */
export const open = (
  resource: string,
  cause: NonNullable<ResourceCoverage['cause']>,
  count: number | null = null,
): ResourceCoverage => ({ resource, state: 'unknown', reason: 'not_measured', count, cause });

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
