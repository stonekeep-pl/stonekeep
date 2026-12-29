/**
 * The one engine behind every service that is described by data (`schema.ts`).
 *
 * It gives a described service what the hand-written plugins give: an address never decides whose a
 * record is (`whose`), a lost answer of a write is told as lost (`HttpClient`), no redirect is followed and
 * no other host is asked, nothing of a person stands in an error, a log or a report, and "nothing found"
 * is never called "not there".
 *
 * Erasing is refused unless the caller says that this service was checked on a real account. Until then
 * a real run reads, says what it found and gives the manual step; the write path exists and is run only
 * against stand-ins.
 */
import { domainToASCII, domainToUnicode } from 'node:url';
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import type { OperationSupport, PluginCapabilities } from '../capabilities.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, HttpError, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  askWhose,
  basisOf,
  decidedPl,
  emailForms,
  fullName,
  httpOptions,
  idList,
  LETTERS_PL,
  FORMS_PL,
  notConclusive,
  open,
  restOf,
  without,
  saysError,
  whose,
  whyPl,
  type Candidate,
  type Whose,
} from '../plugins/shared.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type ProviderCopy,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import { oneLineDeep, settingForm, type ServiceDefinition } from './schema.js';

export interface DefinedOptions {
  /** `user`: a file of the user. Nobody but the user has read it, and every text says so. */
  origin: 'builtin' | 'user';
  /**
   * `refused` until the service was checked on a real account. `stand_in`: for tests that run the
   * write path against a local stand-in. No setting of a project can choose it.
   */
  erase: 'refused' | 'stand_in';
}

const MAX_PAGES = 500;
const MAX_ROWS = 50_000;
/** The field of the question "which record is hers", the same for every described service. */
const HERS = 'recordIds';
const NOT_HERS = 'notRecordIds';

export const OWN_PL =
  'To własna definicja usługi, dopisana przez użytkownika. Nikt poza nim jej nie sprawdził: ani z dokumentacją dostawcy, ani na prawdziwym koncie.';
export const NOT_PROVEN_PL =
  'Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The field of an answer, or undefined. Only own fields: `constructor` is no field of an answer. */
export function fieldAt(value: unknown, path: string | undefined): unknown {
  let now = value;
  for (const key of path === undefined ? [] : path.split('.')) {
    if (!isObject(now) || !Object.hasOwn(now, key)) return undefined;
    now = now[key];
  }
  return now;
}

const idOf = (v: unknown): string | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v)
    ? String(v)
    : typeof v === 'string' && /^[A-Za-z0-9_.:@-]{1,128}$/.test(v)
      ? v
      : undefined;

/**
 * A phone as digits with the country: `+48 600 100 200`, `0048600100200` and `600100200` are one number.
 * Nine digits are taken for a Polish number. Empty when there are fewer than seven digits.
 */
export function phoneDigits(v: unknown): string {
  const raw = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  let digits = raw.replace(/\D/g, '');
  if (raw.trim().startsWith('00') || digits.startsWith('00')) digits = digits.replace(/^00/, '');
  if (digits.length < 7) return '';
  return digits.length === 9 ? `48${digits}` : digits;
}
/** Nine digits and no country: the number was read as a Polish one. A miss has to say so. */
export const readAsPolish = (v: unknown): boolean => {
  const raw = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  return !raw.startsWith('+') && !raw.startsWith('00') && raw.replace(/\D/g, '').length === 9;
};

/**
 * One form of an address for comparing: composed letters (NFC), small letters, and the domain in
 * its ASCII form. `Zoë@Bücher.example` typed with a combining mark and `zoë@xn--bcher-kva.example`
 * are the same address.
 */
export function addressForm(v: string): string {
  const text = v.trim().normalize('NFC').toLowerCase();
  const at = text.lastIndexOf('@');
  if (at < 0) return text;
  const domain = text.slice(at + 1);
  const ascii = domainToASCII(domain);
  return `${text.slice(0, at)}@${ascii === '' ? domain : ascii}`;
}

/** The spellings of an address a service is asked for: as given and composed, each with both domains. */
function addressForms(email: string | null | undefined): string[] {
  const given = email?.trim() ?? '';
  if (!given.includes('@')) return [];
  const forms = [given, given.normalize('NFC')].flatMap((one) => {
    const at = one.lastIndexOf('@');
    const local = one.slice(0, at);
    const domain = one.slice(at + 1).toLowerCase();
    const ascii = domainToASCII(domain);
    const unicode = domainToUnicode(domain);
    return [
      one,
      ...(ascii === '' ? [] : [`${local}@${ascii}`]),
      ...(unicode === '' ? [] : [`${local}@${unicode}`]),
    ];
  });
  return emailForms(...forms);
}

const PHONE_FORMS = {
  plus: (d: string): string => `+${d}`,
  digits: (d: string): string => d,
  national: (d: string): string => (d.length === 11 && d.startsWith('48') ? d.slice(2) : d),
} as const;

/**
 * The address with `rel="next"` in a `Link` header. Undefined: no next page. Null: the header names a
 * next page in a form that is not understood, so the list is not known to be whole.
 */
export function nextLink(header: string | undefined): string | null | undefined {
  if (header === undefined || header.trim() === '') return undefined;
  if (header.length > 8000) return null;
  let found: string | undefined;
  for (const part of header.split(/,(?=\s*<)/)) {
    const m = /^\s*<([^<>\s]*)>((?:\s*;\s*[A-Za-z*]+(?:=(?:"[^"]*"|[^;,\s"]*))?)*)\s*$/.exec(part);
    if (!m) return null;
    const rel = /;\s*rel=(?:"([^"]*)"|([^;,\s]*))/i.exec(m[2] ?? '');
    const rels = (rel?.[1] ?? rel?.[2] ?? '').toLowerCase().split(/\s+/);
    if (!rels.includes('next')) continue;
    if (found !== undefined || (m[1] ?? '') === '') return null;
    found = m[1];
  }
  return found;
}

/** An address or a number that changes nothing in an expression around it. */
const PLAIN_VALUE = /^[A-Za-z0-9._%+@-]{1,254}$/;

/** An address as a service stores it: one `@`, no blanks, no mask. */
const READABLE_ADDRESS = /^[^\s@*]+@[^\s@*]+$/;
/** A number with at least five digits and no mask. */
const READABLE_PHONE = /^[^*xX]*(?:\d[^*xX]*){5,}$/;

/**
 * Where a stand-in may live: loopback, and names under `.test`, which nobody can register (RFC 6761). A DNS
 * server is still asked for those, and one of the network may answer, so they need https.
 */
const isStandIn = (url: URL): boolean =>
  ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  (url.protocol === 'https:' && url.hostname.endsWith('.test'));

function entrySchema(d: ServiceDefinition) {
  const settings = Object.fromEntries(
    Object.entries(d.settings).map(([name, s]) => [
      name,
      z
        .string()
        .regex(
          settingForm(s.form),
          `has to be ${s.form === 'id' ? 'an id' : 'a host name in small letters, without https:// and without a path'}`,
        )
        .refine((v) => s.oneOf === undefined || s.oneOf.includes(v), {
          message: `has to be one of: ${(s.oneOf ?? []).join(', ')}`,
        }),
    ]),
  );
  return z
    .object({
      type: z.literal(d.id),
      ...baseEntrySchema,
      apiKey: secretRefSchema,
      ...((d.auth.kind === 'basic' && d.auth.second) || d.auth.kind === 'token'
        ? { apiSecret: secretRefSchema }
        : {}),
      ...settings,
      identity:
        d.record.find.by === 'phone'
          ? z.object({ ...personColumns, phone: identityColumnSchema }).strict()
          : z.object({ email: identityColumnSchema, ...personColumns }).strict(),
      apiBase: z.string().url().optional(),
    })
    .strict()
    .superRefine((entry, ctx) => {
      const base = (entry as { apiBase?: string }).apiBase;
      if (base === undefined) return;
      const url = new URL(base);
      const named = url.protocol === 'https:' && url.hostname === hostOf(d, entry);
      const plain = url.pathname === '/' && url.search === '' && url.username === '';
      if (!plain || !(named || isStandIn(url)))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['apiBase'],
          message:
            'only the host of this service over https, or a stand-in on this computer, or under .test over https ' +
            '(tylko adres tej usługi przez https albo atrapa na tym komputerze)',
        });
    });
}

/** The host an entry of this service leads to. */
export const definedHost = (d: ServiceDefinition, entry: Record<string, unknown>): string =>
  hostOf(d, entry);

const hostOf = (d: ServiceDefinition, entry: Json): string =>
  d.host.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = entry[name];
    return typeof v === 'string' ? v : '';
  });

interface Found extends Whose {
  targets: string[];
}

class DefinedConnector implements SaasConnector {
  readonly type: string;
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  private readonly base: string;
  private readonly settings: Record<string, string>;

  constructor(
    private readonly d: ServiceDefinition,
    private readonly options: DefinedOptions,
    entry: Json,
    secrets: { key: string; second?: string },
    ctx: PluginContext,
  ) {
    this.type = d.id;
    this.name = typeof entry['name'] === 'string' ? entry['name'] : d.id;
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      entry['identity'] as Record<string, { column: string }>,
    ));
    // A phone that leads to the record is more than something to compare.
    if (d.record.find.by === 'phone' && this.compareColumns['phone'] !== undefined)
      this.identityColumns = { ...this.identityColumns, phone: this.compareColumns['phone'] };
    this.settings = Object.fromEntries(
      Object.keys(d.settings).map((name) => [name, String(entry[name])]),
    );
    const auth = d.auth;
    const basic = (user: string, password: string): string =>
      `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
    let token: string | undefined;
    /** The token of this run. Asked for once, and once more when the service refuses it. */
    const bearer = async (): Promise<Record<string, string>> => {
      if (auth.kind !== 'token') return {};
      if (token === undefined) {
        const both = { [auth.names.id]: secrets.key, [auth.names.secret]: secrets.second ?? '' };
        const r = await this.http.request({
          method: 'POST',
          path: auth.path,
          params: this.params(auth.path),
          noAuth: true,
          // It changes nothing at the service, and a second token does no harm.
          readsOnly: true,
          headers: {
            accept: 'application/json',
            ...(auth.send === 'basic'
              ? { authorization: basic(secrets.key, secrets.second ?? '') }
              : {}),
          },
          ...(auth.send === 'json'
            ? { json: { ...auth.fields, ...both } }
            : { form: { ...auth.fields, ...(auth.send === 'form' ? both : {}) } }),
        });
        const got = fieldAt(r.body, auth.tokenAt);
        if (typeof got !== 'string' || !/^[\x21-\x7e]{8,4096}$/.test(got))
          throw this.unexpected('POST', auth.path);
        token = got;
      }
      return { authorization: `Bearer ${token}` };
    };
    const header: Record<string, string> =
      auth.kind === 'header'
        ? { [auth.header.toLowerCase()]: auth.format.replace('{secret}', secrets.key) }
        : auth.kind === 'basic'
          ? { authorization: basic(secrets.key, secrets.second ?? auth.password ?? '') }
          : {};
    let renewed = false;
    this.base =
      typeof entry['apiBase'] === 'string' ? entry['apiBase'] : `https://${hostOf(d, entry)}`;
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: this.base,
      auth: async () => ({
        ...header,
        ...(await bearer()),
        ...d.headers,
        accept: d.accept ?? 'application/json',
      }),
      ...(auth.kind === 'token'
        ? {
            onUnauthorized: () => {
              const again = !renewed;
              renewed = true;
              token = undefined;
              return Promise.resolve(again);
            },
          }
        : {}),
      errorCode: (body) => {
        const code = fieldAt(body, 'code');
        return safeCode(typeof code === 'number' ? String(code) : code);
      },
      ...httpOptions(ctx),
    });
    if (d.account !== undefined) this.account = () => this.askAccount();
  }

  /** `whyPl` names what was looked for and not found, in the words of the description. */
  private unexpected(method: string, path: string, whyPl?: string): StonekeepError {
    return new StonekeepError(
      'IO',
      `${this.name}: ${method} ${path} returned an unexpected response (odpowiedź usługi ma inny kształt niż w dokumentacji${whyPl === undefined ? '' : `, ${whyPl}`}: nie wiadomo, sprawdź ręcznie)`,
    );
  }

  /** The settings a path names, and the value or the id when it names them. */
  private params(path: string, more: Record<string, string> = {}): Record<string, string> {
    const all = { ...this.settings, ...more };
    return Object.fromEntries(
      [...path.matchAll(/\{(\w+)\}/g)].map(([, name = '']) => [name, all[name] ?? '']),
    );
  }

  private query(
    query: Readonly<Record<string, string | number>>,
    value?: string,
  ): Record<string, string | number> {
    return Object.fromEntries(
      Object.entries(query).map(([k, v]) => [
        k,
        typeof v === 'string' && value !== undefined ? this.inside(v, value) : v,
      ]),
    );
  }

  /**
   * The value in a parameter. Where the parameter is an expression around it, e.g. `email:{value}`
   * or `equals(email,"{value}")`, a value with a quote, a space or a bracket could change what is
   * asked. Such a value is not sent: the search ends as "not known", for a person to do by hand.
   */
  private inside(template: string, value: string): string {
    if (template !== '{value}' && template.includes('{value}') && !PLAIN_VALUE.test(value))
      throw new StonekeepError(
        'IO',
        `${this.name}: the value searched for has a character that the search expression of this service cannot carry safely (nie wiadomo, sprawdź ręcznie w panelu usługi)`,
      );
    return template.replaceAll('{value}', value);
  }

  /** The JSON body of a search that the service takes by POST. Sent as a read: it changes nothing. */
  private bodyOf(
    value: string,
    more: Record<string, string | number> = {},
  ): { json?: unknown; readsOnly?: boolean } {
    const { body } = this.d.record.find;
    if (body === undefined) return {};
    const put = (v: unknown): unknown =>
      typeof v === 'string'
        ? v.replaceAll('{value}', value)
        : Array.isArray(v)
          ? v.map(put)
          : typeof v === 'object' && v !== null
            ? Object.fromEntries(Object.entries(v).map(([k, one]) => [k, put(one)]))
            : v;
    const { pagingAt } = this.d.record.find;
    const filled = put(body) as Record<string, unknown>;
    const json =
      pagingAt === undefined
        ? { ...filled, ...more }
        : {
            ...filled,
            [pagingAt]: { ...(isObject(filled[pagingAt]) ? filled[pagingAt] : {}), ...more },
          };
    return { json, readsOnly: true };
  }

  /** The documented answer that stands for "nothing found" in a service that sends no empty list. */
  private nothing(body: unknown): boolean {
    const n = this.d.record.find.nothing;
    if (n === undefined) return false;
    const code = fieldAt(body, n.at);
    return (
      (typeof code === 'string' || typeof code === 'number') && String(code) === String(n.code)
    );
  }

  async verifyCredentials(): Promise<void> {
    const { path, query } = this.d.check;
    let r: { body: unknown };
    try {
      r = await this.http.request({ method: 'GET', path, params: this.params(path), query });
    } catch (e) {
      // Say which call failed: a newcomer reads "wrong key" into every failure of the first call.
      if (e instanceof HttpError && e.status !== undefined) {
        const hint =
          e.status === 404
            ? ' Usługa nie zna takiego adresu, więc klucz nie został oceniony: popraw check.path w opisie albo adres usługi we wpisie'
            : e.status === 401 || e.status === 403
              ? ' Usługa odrzuciła klucz albo jego uprawnienia'
              : '';
        e.message += ` (sprawdzenie danych dostępowych się nie udało: GET ${path} odpowiedziało ${e.status}.${hint})`;
      }
      throw e;
    }
    // A login page answers 200 as well.
    if (!isObject(r.body) && !Array.isArray(r.body))
      throw this.unexpected(
        'GET',
        path,
        'bo sprawdzenie danych dostępowych (check.path) nie dostało odpowiedzi w JSON',
      );
  }

  private async askAccount(): Promise<ProviderAccount> {
    const a = this.d.account;
    if (a === undefined) throw new StonekeepError('IO', `${this.name}: no account call`);
    const r = await this.http.request({
      method: 'GET',
      path: a.path,
      params: this.params(a.path),
      query: a.query,
    });
    const id = idOf(fieldAt(r.body, a.idAt));
    if (id === undefined) throw this.unexpected('GET', a.path);
    const name = fieldAt(r.body, a.nameAt);
    return {
      id,
      ...(a.nameAt !== undefined && typeof name === 'string' && name !== '' ? { name } : {}),
    };
  }

  /** Present only when the documentation names a call for it. */
  account?: () => Promise<ProviderAccount>;

  private isNotThere(
    expect: { codeAt?: string | undefined; code?: string | number | undefined },
    status: number,
    body: unknown,
  ): boolean {
    if (status !== 404) return false;
    return expect.codeAt === undefined || fieldAt(body, expect.codeAt) === expect.code;
  }

  /**
   * A 404 of the search says "nobody" only in the documented form. A proxy, a retired version and a
   * wrong path answer 404 as well, so without a documented body no 404 says it.
   */
  private nobodyThere(body: unknown): boolean {
    const expect = this.d.record.find.notFound;
    if (expect === undefined) return false;
    if (expect.codeAt === undefined && expect.keyAt === undefined) {
      // The documentation shows no body for this 404, so it cannot be told from any other 404.
      // A deletion reports such a search as not conclusive anyway; a copy must not pass as empty.
      this.loose404 = true;
      return true;
    }
    if (!isObject(body)) return false;
    if (expect.codeAt !== undefined) return fieldAt(body, expect.codeAt) === expect.code;
    const key = fieldAt(body, expect.keyAt);
    const item = expect.itemKey;
    if (item !== undefined)
      return (
        Array.isArray(key) &&
        key.length > 0 &&
        key.every((e) => isObject(e) && typeof e[item] === 'string' && e[item] !== '')
      );
    return (typeof key === 'string' && key !== '') || (Array.isArray(key) && key.length > 0);
  }

  private absent(body: unknown, at: string): boolean {
    const v = fieldAt(body, at);
    return v === undefined || v === null;
  }

  /** A 200 that carries an error beside its rows: an empty list in it is not "nobody". */
  private errorInside(path: string): StonekeepError {
    return new StonekeepError(
      'IO',
      `${this.name}: ${this.d.record.find.method} ${path} answered 200 with an error inside ` +
        '(odpowiedź 200 zawiera błąd obok listy, więc pusta lista nie znaczy „nie znaleziono”: nie wiadomo, sprawdź ręcznie w panelu usługi)',
    );
  }

  /** The last search met a 404 that the documentation does not describe. */
  private loose404 = false;

  /** For a miss: a number given without a country was searched for as a Polish one. */
  private readAsPl(identity: SubjectIdentity, lead = '; '): string {
    return this.d.record.find.by === 'phone' && readAsPolish(identity.phone)
      ? `${lead}numer podano bez prefiksu kraju, więc szukano go jako polskiego (+48); numer z innego kraju trzeba podać z prefiksem`
      : '';
  }

  private unknown404(path: string): StonekeepError {
    return new StonekeepError(
      'IO',
      `${this.name}: ${this.d.record.find.method} ${path} answered 404 without the body the documentation shows for "nobody found" ` +
        '(usługa odpowiedziała 404, ale nie w postaci, którą dokumentacja podaje dla „nie znaleziono”: ' +
        'tak samo odpowiada zły adres wywołania albo pośrednik, więc nie wiadomo, sprawdź ręcznie w panelu usługi)',
    );
  }

  private unreadableRow(path: string): StonekeepError {
    const what = this.d.record.find.by === 'phone' ? 'numeru telefonu' : 'adresu e-mail';
    return new StonekeepError(
      'IO',
      `${this.name}: ${this.d.record.find.method} ${path} returned a record without a readable value to compare ` +
        `(usługa zwróciła wpis, w którym nie da się odczytać ${what}: pole jest puste, zamaskowane albo nazywa się inaczej niż w dokumentacji. ` +
        'Nie wiadomo, czyj to wpis: nie wiadomo, sprawdź ręcznie w panelu usługi)',
    );
  }

  /** Every record that one spelling of the address brings. */
  private async rowsFor(value: string): Promise<unknown[]> {
    const f = this.d.record.find;
    const params = this.params(f.path, { value });
    if (f.result === 'one') {
      const r = await this.http.request({
        method: f.method,
        path: f.path,
        params,
        query: this.query(f.query, value),
        ...this.bodyOf(value),
        allowStatus: [404],
      });
      if (r.status === 404) {
        if (this.nobodyThere(r.body)) return [];
        throw this.unknown404(f.path);
      }
      const one = fieldAt(r.body, f.at);
      if (!isObject(one)) throw this.unexpected('GET', f.path);
      return [one];
    }
    return this.listFor(value);
  }

  /** The records in one answer of a list search. Throws for any shape the description does not name. */
  private recordsIn(r: { status: number; body: unknown }, value: string): unknown[] {
    const f = this.d.record.find;
    if (r.status === 404) {
      if (this.nobodyThere(r.body)) {
        this.total ??= 0;
        return [];
      }
      throw this.unknown404(f.path);
    }
    // An error that the service sends inside a 200 is not an empty result.
    if (f.fault !== undefined) {
      const mark = fieldAt(r.body, f.fault.at);
      if (
        (typeof mark === 'string' || typeof mark === 'number') &&
        String(mark) === String(f.fault.code)
      )
        throw this.unexpected('GET', f.path);
    }
    const nothing = this.nothing(r.body);
    // The marks of an error that many services share. The documented "nothing found" may itself
    // stand in such a member (a code at `errors.faultCode`), so it is looked at first.
    if (!nothing && saysError(r.body)) throw this.errorInside(f.path);
    if (
      f.totalAt !== undefined &&
      !(f.totalOptional && !nothing && this.absent(r.body, f.totalAt))
    ) {
      // The documented answer for "nothing found" carries no total.
      // The page after the last one is that answer too; the total of the pages before it stands.
      const total = nothing ? (this.total ?? 0) : fieldAt(r.body, f.totalAt);
      if (typeof total !== 'number' || !Number.isInteger(total) || total < 0)
        throw this.unexpected('GET', f.path);
      // Two pages of one search that name two totals: the list moved while it was read.
      if (this.total !== undefined && this.total !== total) throw this.unexpected('GET', f.path);
      this.total = total;
    }
    const at = nothing ? [] : fieldAt(r.body, f.rowsAt);
    let list: unknown[];
    if (f.rowsKeyed) {
      if (!isObject(at)) throw this.unexpected('GET', f.path);
      // Keyed by the address asked for: an answer that does not speak about it says nothing.
      const asked = addressForm(value);
      if (!Object.keys(at).some((k) => addressForm(k) === asked))
        throw this.unexpected('GET', f.path);
      // A value without the record says "not found" for its key only in the documented words.
      list = Object.values(at).filter((v) => {
        if (!isObject(v)) throw this.unexpected('GET', f.path);
        if (fieldAt(v, f.rowAt) !== undefined) return true;
        const said = f.rowNothing === undefined ? undefined : fieldAt(v, f.rowNothing.at);
        if (
          f.rowNothing === undefined ||
          (typeof said !== 'string' && typeof said !== 'number') ||
          String(said) !== String(f.rowNothing.code)
        )
          throw this.unexpected('GET', f.path);
        return false;
      });
    } else {
      if (!Array.isArray(at))
        throw this.unexpected(
          'GET',
          f.path,
          f.rowsAt === undefined
            ? 'bo odpowiedź wyszukiwania nie jest listą'
            : `bo w odpowiedzi wyszukiwania pod „${f.rowsAt}” (rowsAt) nie ma listy`,
        );
      list = at;
    }
    return list.map((row) => {
      const record = fieldAt(row, f.rowAt);
      if (!isObject(record) || idOf(fieldAt(record, f.fields.id)) === undefined)
        throw this.unexpected(
          'GET',
          f.path,
          `bo wpis z wyszukiwania nie ma identyfikatora pod „${f.fields.id}” (fields.id)`,
        );
      return record;
    });
  }

  /**
   * The parameters of the next page, from an address the service gave. The address is never
   * followed: it has to lead to this host and this path, and only its parameters are used.
   */
  private nextParams(
    address: unknown,
    path: string,
    params: Record<string, string>,
  ): URLSearchParams {
    if (typeof address !== 'string' || address.length > 4000) throw this.unexpected('GET', path);
    const filled = path.replace(/\{(\w+)\}/g, (_, name: string) =>
      encodeURIComponent(params[name] ?? ''),
    );
    let next: URL;
    let own: URL;
    try {
      own = new URL(filled, this.base);
      next = new URL(address, own);
    } catch {
      throw this.unexpected('GET', path);
    }
    if (
      next.origin !== own.origin ||
      next.pathname !== own.pathname ||
      next.username !== '' ||
      next.password !== ''
    )
      throw this.unexpected('GET', path);
    return next.searchParams;
  }

  /** The number of all matches that the last answer of the search named, where one is documented. */
  private total: number | undefined;

  private totalSeen(): number | undefined {
    return this.total;
  }

  /** Every row of the search, and only when the documented total agrees with what was read. */
  private async listFor(value: string): Promise<unknown[]> {
    const f = this.d.record.find;
    this.total = undefined;
    const rows = await this.pagesFor(value);
    // read through a call: the pages set it while they were read
    const total = this.totalSeen();
    if (
      f.totalAt !== undefined &&
      !(f.totalOptional && total === undefined) &&
      total !== rows.length
    )
      throw this.unexpected('GET', f.path);
    return rows;
  }

  private async pagesFor(value: string): Promise<unknown[]> {
    const f = this.d.record.find;
    const query = f.query;
    const params = this.params(f.path, { value });
    const allow = f.notFound === undefined ? {} : { allowStatus: [404] };
    const rows: unknown[] = [];
    const seen = new Set<string>();
    const take = (records: unknown[]): number => {
      const before = seen.size;
      for (const record of records) {
        const id = idOf(fieldAt(record, f.fields.id)) ?? '';
        if (!seen.has(id)) rows.push(record);
        seen.add(id);
      }
      return seen.size - before;
    };
    const paging = f.paging;
    if (paging === undefined) {
      // The documentation says the answer holds every match.
      const r = await this.http.request({
        method: f.method,
        path: f.path,
        params,
        query: this.query(query, value),
        ...this.bodyOf(value),
        ...allow,
      });
      if (!f.complete) throw this.unexpected('GET', f.path);
      take(this.recordsIn(r, value));
      return rows;
    }
    let cursor: string | undefined;
    /** For `link`: the whole query of the next request. */
    let given: Record<string, string> | undefined;
    for (let page = 0; ; page++) {
      const where =
        paging.kind === 'page'
          ? { [paging.param]: paging.first + page }
          : paging.kind === 'offset'
            ? { [paging.param]: rows.length }
            : paging.kind === 'cursor' && cursor !== undefined
              ? { [paging.param]: cursor }
              : {};
      const place = { [paging.sizeParam]: paging.size, ...where };
      const r = await this.http.request({
        method: f.method,
        path: f.path,
        params,
        query: given ?? {
          ...this.query(query, value),
          ...(f.pagingIn === 'query' ? place : {}),
        },
        ...this.bodyOf(value, f.pagingIn === 'body' ? place : {}),
        ...allow,
      });
      const records = this.recordsIn(r, value);
      const fresh = take(records);
      if (paging.kind === 'link') {
        const address = nextLink(r.link);
        if (address === undefined) return rows;
        if (address === null) throw this.unexpected('GET', f.path);
        const token = this.nextParams(address, f.path, params).get(paging.param);
        // The same cursor again, or a page that brings nothing new: the list is not known to be whole.
        if (
          token === null ||
          token === '' ||
          token.length > 2000 ||
          token === cursor ||
          fresh === 0
        )
          throw this.unexpected('GET', f.path);
        cursor = token;
        // Such a service takes the cursor and the size alone on the pages after the first.
        given = { [paging.param]: token, [paging.sizeParam]: String(paging.size) };
      } else if (paging.kind === 'cursor') {
        let next = fieldAt(r.body, paging.nextAt);
        if (next === undefined || next === null || next === '') return rows;
        if (paging.nextParam !== undefined) {
          // The service gives the address of the next page. Only its cursor is taken: the address
          // itself is never followed, so no answer can send the program to another host.
          if (typeof next !== 'string' || next.length > 4000) throw this.unexpected('GET', f.path);
          try {
            next = new URL(next, 'https://next.invalid').searchParams.get(paging.nextParam);
          } catch {
            throw this.unexpected('GET', f.path);
          }
          if (next === null || next === '') throw this.unexpected('GET', f.path);
        }
        const token =
          idOf(next) ?? (typeof next === 'string' && next.length <= 2000 ? next : undefined);
        // The same cursor again, or a page that brings nothing new: the list is not known to be whole.
        if (token === undefined || token === cursor || fresh === 0)
          throw this.unexpected('GET', f.path);
        cursor = token;
      } else {
        // A service may give fewer rows than asked for, so only an empty page ends the list.
        if (records.length === 0) return rows;
        if (fresh === 0) throw this.unexpected('GET', f.path);
      }
      if (page + 1 >= MAX_PAGES || rows.length >= MAX_ROWS)
        throw new StonekeepError(
          'IO',
          `${this.name}: the list at the provider does not end: stopped after ${page + 1} pages. Nothing was changed there ` +
            '(lista u dostawcy nie ma końca, więc nie wiadomo, czy jest pełna; niczego tam nie zmieniono)',
        );
    }
  }

  private texts(record: unknown, paths: readonly string[]): string[] {
    const inner = this.d.record.find.fields.valueIn;
    return paths.flatMap((path) => {
      const v = fieldAt(record, path);
      return (Array.isArray(v) ? (v as unknown[]) : [v])
        .map((one) => (isObject(one) ? fieldAt(one, inner) : one))
        .filter((one): one is string => typeof one === 'string' && one !== '');
    });
  }

  private async find(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const f = this.d.record.find;
    const phone = f.by === 'phone';
    const wanted = phone ? phoneDigits(identity.phone) : addressForm(identity.email ?? '');
    const forms = phone
      ? wanted === ''
        ? []
        : [...new Set(f.phoneForms.map((form) => PHONE_FORMS[form](wanted)))]
      : addressForms(identity.email);
    const records = new Map<string, Candidate>();
    this.loose404 = false;
    for (const form of forms) {
      for (const record of await this.rowsFor(form)) {
        const id = idOf(fieldAt(record, f.fields.id));
        if (id === undefined) throw this.unexpected('GET', f.path);
        const values = this.texts(record, f.fields.value);
        // A row without a value that can be compared is not "somebody else": nobody knows whose it is.
        if (!values.some((v) => (phone ? READABLE_PHONE.test(v) : READABLE_ADDRESS.test(v.trim()))))
          throw this.unreadableRow(f.path);
        const has = values.some((v) =>
          phone ? phoneDigits(v) === wanted : addressForm(v) === wanted,
        );
        // The answer to "the record with this address" has another address: not what was asked.
        if (!has && f.result === 'one') throw this.unexpected('GET', f.path);
        // A search may bring more than was asked for. Only the rows with her address are candidates.
        if (!has) continue;
        if (isObject(record)) this.rows.set(id, record);
        records.set(id, {
          id,
          name: f.fields.name.map((n) =>
            typeof n === 'string'
              ? fieldAt(record, n)
              : fullName(fieldAt(record, n[0]), fieldAt(record, n[1])) || undefined,
          ),
          phones: this.texts(record, f.fields.phones),
        });
      }
    }
    const said = { hers: idList(identity[HERS]), others: idList(identity[NOT_HERS]) };
    const found = whose([...records.values()], identity, said, known);
    const targets = found.hers;
    // `picks` says "this record would be changed". A service that is only read changes none.
    if (this.options.erase === 'stand_in' && this.d.record.erase !== undefined)
      for (const id of targets) known?.picks(id, basisOf(found, id), this.d.record.erase.fate);
    return { ...found, targets };
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    if (!this.key(identity)) return [];
    return askWhose(await this.find(identity, known), {
      service: this.d.labelPl,
      record: this.d.record.recordPl,
      look: this.d.record.lookPl,
      connector: this.name,
      field: HERS,
      not: NOT_HERS,
      ...(this.d.record.find.by === 'phone' ? { by: 'phone' as const } : {}),
    });
  }

  /** The record, or undefined when the service gives the documented answer for "not there". */
  /** The rows of the last search, for a service whose documentation shows no read of one record. */
  private readonly rows = new Map<string, Json>();

  private async read(id: string): Promise<Json | undefined> {
    const r = this.d.record.read;
    if (r === undefined) return this.rows.get(id);
    const answer = await this.http.request({
      method: 'GET',
      path: r.path,
      params: this.params(r.path, { id }),
      query: r.query,
      allowStatus: [404],
    });
    if (this.isNotThere(r.notFound, answer.status, answer.body)) return undefined;
    const record = fieldAt(answer.body, r.at);
    if (answer.status === 200 && isObject(record) && idOf(fieldAt(record, r.idAt)) === id)
      return record;
    throw this.unexpected('GET', r.path);
  }

  async export(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy> {
    const { resource, missingPl, recordPl } = this.d.record;
    const found: Found = this.key(identity)
      ? await this.find(identity, known)
      : { hers: [], targets: [], others: 0, decided: 0, undecided: 0 };
    // An empty copy after a 404 that may mean anything would read as "this person has no data here".
    if (this.loose404 && found.targets.length === 0 && found.undecided === 0)
      throw this.unknown404(this.d.record.find.path);
    const records: ProviderCopy['records'] = [];
    for (const id of found.targets) {
      const data = await this.read(id);
      if (!data) throw this.unexpected('GET', this.d.record.read?.path ?? this.d.record.find.path);
      records.push({ resource, data });
    }
    return {
      records,
      undecided: found.undecided,
      missingPl: [
        // only for a miss: a found record shows that the number was read as the service holds it
        ...(records.length === 0 && this.readAsPl(identity) !== ''
          ? [
              this.readAsPl(identity, '').replace(
                /^numer/,
                'wpisy pod numerem z innym prefiksem kraju: numer',
              ),
            ]
          : []),
        ...missingPl,
        ...this.d.staying.flatMap((s) => (s.missingPl === undefined ? [] : [s.missingPl])),
        ...(found.others > 0
          ? [
              `inne wpisy (${recordPl}) z tym samym adresem albo numerem, których nie wskazano: ${found.others}`,
            ]
          : []),
        ...(this.options.origin === 'user' ? [OWN_PL] : []),
      ],
    };
  }

  private lettersPl(): string {
    if (this.d.record.find.by === 'phone')
      return 'szukano numeru telefonu w zapisach podanych w opisie usługi; numer zapisany inaczej mógł zostać pominięty';
    return this.d.lettersDocumented ? FORMS_PL : LETTERS_PL;
  }

  /** What leads to her record here: the address, or the phone. Empty when the shop has none. */
  private key(identity: SubjectIdentity): string {
    return this.d.record.find.by === 'phone'
      ? phoneDigits(identity.phone)
      : (identity.email?.trim() ?? '');
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    const { resource } = this.d.record;
    const how = this.d.record.erase;
    const own = this.options.origin === 'user' ? `; ${OWN_PL}` : '';
    const staying: ResourceCoverage[] = this.d.staying.map((s) => ({
      resource: s.resource,
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'out_of_reach',
    }));
    const retained = this.d.staying.map((s) => ({
      resource: s.resource,
      count: 0,
      countKnown: false,
      reason: s.reasonPl,
    }));
    if (!this.key(identity))
      return {
        status: 'skipped',
        steps: [],
        retained,
        coverage: [
          ...[resource, `other_${resource}`].map(without('no_identifier', dryRun)),
          ...staying,
        ],
        note: `${this.d.record.find.by === 'phone' ? 'brak numeru telefonu tej osoby' : 'brak adresu e-mail tej osoby'}${own}`,
      };
    const found = await this.find(identity, known);
    const { targets, undecided } = found;
    const write = this.options.erase === 'stand_in' ? how : undefined;
    const writes = write !== undefined;
    let confirmed = targets.length;
    let stillThere = 0;
    for (const id of dryRun ? [] : targets) {
      if (write === undefined) break;
      // The read that will say "gone" afterwards has to see the record first. Otherwise its 404 could
      // be the answer of a wrong path and prove nothing.
      if (write.readBack && (await this.read(id)) === undefined)
        throw this.unexpected('GET', this.d.record.read?.path ?? write.path);
      const r = await this.http.request({
        method: write.method,
        path: write.path,
        params: this.params(write.path, { id }),
        query: Object.fromEntries(
          Object.entries(write.query).map(([k, q]) => [
            k,
            typeof q === 'string' ? q.replaceAll('{id}', id) : q,
          ]),
        ),
        ...(write.readBack ? { allowStatus: [404] } : {}),
        proves: ({ status }) => write.success.includes(status),
      });
      if (!write.readBack) continue;
      // A 404 can be the answer to a repeated call whose first answer was lost. Reading back tells.
      const gone = (await this.read(id)) === undefined;
      if (!gone) stillThere++;
      if (!gone || r.status === 404) confirmed--;
    }
    const coverage: ResourceCoverage[] = [];
    if (undecided > 0)
      coverage.push(
        open(resource, undecided > 1 ? 'several_records' : 'owner_not_confirmed', undecided),
      );
    else {
      if (targets.length === 0) coverage.push(notConclusive(resource));
      else if (!writes)
        coverage.push({
          resource,
          state: 'manual_required',
          reason: how === undefined ? 'no_erase_api' : 'erase_not_proven',
          count: targets.length,
        });
      else if (confirmed > 0 || stillThere === 0)
        coverage.push(coverageOfFound(resource, confirmed, dryRun));
      if (stillThere > 0) coverage.push(open(resource, 'still_there', stillThere));
      if (targets.length > 0 || found.others + found.decided > 0)
        for (const one of restOf(`other_${resource}`, found, dryRun || !writes, false))
          coverage.push(one);
    }
    // Other records are an open question only beside one that was found; the row of the record
    // itself says how sure the search was.
    if (!coverage.some((c) => c.resource === `other_${resource}`))
      coverage.push(
        undecided > 0
          ? open(`other_${resource}`, undecided > 1 ? 'several_records' : 'owner_not_confirmed')
          : notConclusive(`other_${resource}`),
      );
    coverage.push(...staying);
    const note =
      undecided > 0
        ? `nie wiadomo, czy znaleziony wpis należy do tej osoby${whyPl(found)}; niczego nie zmieniono${decidedPl(found.decided)}`
        : targets.length === 0
          ? `nie znaleziono tej osoby w usłudze ${this.d.labelPl}; ${this.lettersPl()}${this.readAsPl(identity)}${decidedPl(found.decided)}`
          : !writes
            ? `znaleziono wpis tej osoby i niczego nie zmieniono. ${how === undefined ? 'Dokumentacja usługi nie opisuje usuwania przez API.' : NOT_PROVEN_PL} Krok ręczny jest w instrukcji${decidedPl(found.decided)}`
            : found.decided > 0
              ? `zmieniono tylko wpis tej osoby${decidedPl(found.decided)}`
              : '';
    return {
      status: 'succeeded',
      steps:
        write !== undefined
          ? [
              { action: write.fate, resource, count: targets.length },
              ...(dryRun || !write.readBack
                ? []
                : [{ action: 'confirm', resource, count: confirmed }]),
            ]
          : [],
      retained,
      coverage,
      ...(note + own === '' ? {} : { note: `${note}${note === '' ? own.slice(2) : own}` }),
    };
  }
}

const support = (
  api: OperationSupport['api'],
  implemented: boolean,
  verified: OperationSupport['verified'],
  notePl?: string,
  stepsPl?: string[],
): OperationSupport => ({
  api,
  implemented,
  verified: implemented ? verified : 'none',
  ...(notePl === undefined ? {} : { notePl }),
  ...(stepsPl === undefined ? {} : { stepsPl }),
});

/** What the table of capabilities says about a described service. Made from the description alone. */
export function capabilitiesOf(d: ServiceDefinition, options: DefinedOptions): PluginCapabilities {
  // A stand-in of our own for a built-in service. A file of the user: nothing that we know of.
  const checked = options.origin === 'builtin' ? 'mock' : 'none';
  const { record } = d;
  const writes = options.erase === 'stand_in' && record.erase !== undefined;
  return {
    version: 1,
    labelPl: options.origin === 'user' ? `${d.labelPl} (definicja własna)` : d.labelPl,
    resources: [
      {
        resource: record.resource,
        labelPl: record.labelPl,
        operations: {
          search: support(
            'documented',
            true,
            checked,
            d.record.find.by === 'phone'
              ? 'Po numerze telefonu. Numery porównuje Stonekeep po cyfrach. Sam numer nie rozstrzyga, czyj jest wpis: Stonekeep się zatrzymuje i pyta.'
              : 'Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta.',
          ),
          export: support('documented', true, checked),
          erase: support(
            record.erase === undefined ? 'not_documented' : 'documented',
            writes,
            checked,
            record.erase === undefined
              ? 'Dokumentacja nie opisuje usuwania przez API.'
              : `${writes ? '' : `${NOT_PROVEN_PL} `}Według dokumentacji: ${record.erase.meansPl}`,
          ),
          ...(writes && record.erase?.readBack === true
            ? {
                confirm: support(
                  'documented',
                  true,
                  checked,
                  'Po zmianie wpis jest czytany jeszcze raz i musi go już nie być.',
                ),
              }
            : {}),
          ...(writes
            ? {}
            : {
                manual: support(
                  record.erase === undefined ? 'not_documented' : 'documented',
                  true,
                  checked,
                  'Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.',
                  record.manualPl,
                ),
              }),
        },
      },
      {
        resource: `other_${record.resource}`,
        labelPl: `Inne wpisy z tym samym ${d.record.find.by === 'phone' ? 'numerem' : 'adresem'} (${record.recordPl})`,
        operations: {
          search: support(
            'documented',
            true,
            checked,
            'Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka.',
          ),
        },
      },
      ...d.staying.map((s) => ({
        resource: s.resource,
        labelPl: s.labelPl,
        operations: {
          manual: support('not_documented', true, checked, s.reasonPl, s.stepsPl),
        },
      })),
    ],
    matching: [
      {
        field: d.record.find.by,
        trust: 'probable',
        notePl:
          d.record.find.by === 'phone'
            ? 'Sam numer telefonu nie dowodzi, czyj to wpis: jeden numer ma często cała rodzina albo firma. Musi się zgadzać też pełne imię z nazwiskiem i nic nie może przeczyć. Inaczej rozstrzyga człowiek.'
            : 'Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
      },
    ],
    permissions: d.permissionsPl,
    dryRun: 'reads_only',
    docs: d.docs,
    limitsPl: [
      ...(options.origin === 'user' ? [OWN_PL] : []),
      options.origin === 'user'
        ? 'Nie sprawdzono na żadnym koncie.'
        : 'Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.',
      ...(writes ? [] : [NOT_PROVEN_PL]),
      ...(d.lettersDocumented
        ? []
        : [
            'Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.',
          ]),
      ...(d.account === undefined
        ? [
            'Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.',
          ]
        : []),
      ...d.limitsPl,
    ],
    gdprRole: 'to_be_assessed',
  };
}

/** A plugin made from a description. The description has passed `parseServiceDefinition`. */
export function definedPlugin(
  given: ServiceDefinition,
  options: DefinedOptions = { origin: 'builtin', erase: 'refused' },
): SaasPlugin<Json> {
  // The texts of somebody's own description are printed in a terminal: whatever the check let
  // through, no character of them moves the cursor or starts a line.
  const definition = options.origin === 'user' ? oneLineDeep(given) : given;
  return {
    type: definition.id,
    description:
      options.origin === 'user'
        ? `${definition.descriptionEn} (the user's own definition, unproven)`
        : `${definition.descriptionEn} (finds and copies; erasing is refused until checked on a real account)`,
    configSchema: entrySchema(definition),
    capabilities: capabilitiesOf(definition, options),
    async create(config, ctx) {
      const key = await ctx.secrets.resolve(String(config['apiKey']));
      const second =
        typeof config['apiSecret'] === 'string'
          ? (await ctx.secrets.resolve(config['apiSecret'])).reveal()
          : undefined;
      return new DefinedConnector(
        definition,
        options,
        config,
        { key: key.reveal(), ...(second === undefined ? {} : { second }) },
        ctx,
      );
    },
  };
}
