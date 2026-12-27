/**
 * A check of the assumptions in `assumptions.ts` against a real test account of a provider. The
 * owner runs it by hand (`scripts/contract-check.mjs <provider>`); nothing in the program calls it.
 *
 * Rules it keeps:
 * - keys come from environment variables only, and are never printed or written;
 * - the address is fixed here. Where the provider has a sandbox, only the sandbox is called; where
 *   it has none, the account has to be marked as a test account in a way this code can see;
 * - it works on a record that it made itself, with invented data, and removes it afterwards;
 * - the result holds ids of assumptions, three words and status numbers. No body of an answer;
 * - without keys, or on an address that is not a test one, nothing is called, and the result says
 *   that nothing was checked. That is not a pass.
 *
 * It was run against the stand-ins of the tests, and on 2026-12-27 against two real accounts: its
 * PayU part against the public sandbox point of sale that PayU's documentation gives to anybody,
 * and the parts of Fakturownia about clients and about invoices (proformas only) against a trial
 * account of the owner. Every other provider is not known until somebody runs it there.
 */
import { createHash, randomBytes } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import { ASSUMPTIONS } from './assumptions.js';
import { OPERATIONS, supportOf, type Operation, type PluginCapabilities } from './capabilities.js';
import { baselinkerCapabilities } from './capabilities/baselinker.js';
import { fakturowniaCapabilities } from './capabilities/fakturownia.js';
import { payuCapabilities } from './capabilities/payu.js';
import { assessRequest } from './coverage.js';
import {
  BUILTIN_DEFINITIONS,
  SERVICE_MODULES,
  fieldAt,
  type ServiceDefinition,
} from './defined/index.js';
import { HttpClient, HttpError, type HttpClientOptions, type HttpRequest } from './http.js';
import { TEST_LABEL } from './connector-runs.js';
import { createSaasConnectors } from './index.js';
import type {
  ProviderBlock,
  ProviderCopy,
  SaasConnector,
  SaasOutcome,
  SubjectIdentity,
} from './types.js';

export type Seen = 'seen' | 'differs' | 'not_checked';

export interface ContractResult {
  version: 1;
  provider: string;
  /** The day of the run, YYYY-MM-DD. */
  date: string;
  /** False: nothing was called, or the first call already failed. Never a pass. */
  checked: boolean;
  /** Why nothing was checked, in Polish. */
  reasonPl?: string;
  /** The host that was called. Never a path, a key or an account name. */
  host: string | null;
  /** Whether the record made by this run is gone again. Null: no record was made. */
  cleanedUp: boolean | null;
  /** `readAs`: whether the documentation behind it was seen in its literal text or in a summary. */
  assumptions: { id: string; result: Seen; note?: string; readAs?: 'raw' | 'summary' }[];
  /** What the run saw or did beside the assumptions, in Polish. Fixed sentences, numbers of status. */
  remarksPl?: string[];
  /**
   * Every record of this run, or of an earlier one that broke off, that may still be at the provider,
   * and where to find it there.
   */
  leftPl?: string[];
  /**
   * What the program's own connector did on that account, operation by operation. Only when that
   * part was asked for and started. The other fields are about calls the check sent itself.
   */
  connector?: ConnectorSeen[];
  /** Every answer of the connector in the part with the program itself, in the order of the calls. */
  connectorSaid?: ConnectorSaid[];
  /** Shapes of the answers that the check got to the requests the connector also sends. */
  answers?: AnswerShape[];
}

/**
 * What the connector answered to one call of its public interface, as it stands: names of
 * resources, states, numbers and the requests it sent. Never a value of a record.
 */
export interface ConnectorSaid {
  /** Which invented person, by her letter. */
  step: string;
  call: 'precheck' | 'export' | 'erase' | 'erase (na próbę)';
  /** `METHOD /path/{template}` of every request the connector sent in this call. */
  sent: string[];
  error?: string;
  /** Codes of the questions it would ask a person. */
  questions?: string[];
  /** Records in the copy, by resource. */
  records?: Record<string, number>;
  undecided?: number;
  status?: string;
  steps?: { action: string; resource: string; count: number }[];
  coverage?: {
    resource: string;
    state: string;
    reason: string;
    cause?: string;
    count: number | null;
  }[];
}

/** The shape of one answer of the service to a request of the check itself. Never a value. */
export interface AnswerShape {
  step: string;
  /** The path and the names of the parameters, without their values. */
  request: string;
  status: number;
  kind: 'array' | 'object' | 'other' | 'none';
  rows?: number;
  /** Names of the fields of the first row, or of the object. */
  keys?: string[];
  /** Type of each field of the first row: string, number, boolean, null, array, object. */
  types?: Record<string, string>;
  /** Is the invented record among the rows, and does it carry the values it was made with? */
  ours?: { present: boolean; number?: string; email?: string };
}

export interface ConnectorSeen {
  resource: string;
  operation: Operation;
  result: Seen;
  /**
   * `record`: the connector worked on a record that was there. `nothing`: there was none, and the
   * connector said so. Only the first shows that an operation does what it is for.
   */
  on: 'record' | 'nothing';
  note?: string;
}

export interface ContractCheckInfo {
  provider: string;
  /** Names of the environment variables it reads. */
  env: readonly string[];
  /** Which test account the owner needs, in Polish. */
  accountPl: string;
  /** Variables that switch on a further part of the check. Without them that part is not run. */
  optional?: readonly { env: string; pl: string }[];
}

export interface ContractOptions {
  /** Tests only: fast retries and no waiting. */
  http?: Partial<HttpClientOptions>;
  /**
   * Tests only, and only for a provider without a sandbox (its stand-in lives on an invented host).
   * The command has no way to set it.
   */
  standInBaseUrl?: string;
  now?: () => Date;
  /** Twelve characters for the invented record. */
  tag?: () => string;
}

type Env = Readonly<Record<string, string | undefined>>;

const PREFIX = 'STONEKEEP_CONTRACT_';
/** The name by which a list, an audience or an account says that it exists for this check. */
export const TEST_MARK = 'stonekeep-contract';

/** Nothing was called. */
class Refused extends Error {}

/** What an answer was, without what it said. */
interface Answer {
  status: number;
  body: unknown;
}

class Run {
  readonly marks = new Map<string, { result: Seen; note?: string }>();
  cleanedUp: boolean | null = null;
  called = false;
  readonly remarks: string[] = [];
  readonly left: string[] = [];
  /** By `resource.operation`. Null: the part with the program's own connector was not started. */
  ops: Map<string, ConnectorSeen> | null = null;
  readonly said: ConnectorSaid[] = [];
  readonly shapes: AnswerShape[] = [];

  /**
   * What the connector did. A difference is never covered by a later agreement, and an operation
   * that was seen on a record stays so when it later meets nothing.
   */
  did(
    declared: PluginCapabilities,
    resource: string,
    operation: Operation,
    ok: boolean,
    on: ConnectorSeen['on'],
    note?: string,
  ): void {
    if (!supportOf(declared, resource, operation).implemented)
      throw new Error(`${this.provider} does not implement ${resource}.${operation}`);
    this.ops ??= new Map();
    const key = `${resource}.${operation}`;
    const before = this.ops.get(key);
    if (before?.result === 'differs') return;
    if (ok && before !== undefined && !(before.on === 'nothing' && on === 'record')) return;
    const result = ok ? 'seen' : 'differs';
    this.ops.set(key, { resource, operation, result, on, ...(note ? { note } : {}) });
  }

  constructor(
    readonly provider: string,
    private readonly options: ContractOptions,
    readonly tag: string,
  ) {}

  /** A difference is never covered by a later agreement. */
  mark(id: string, ok: boolean, note?: string): void {
    if (!ASSUMPTIONS[this.provider]?.some((a) => a.id === id))
      throw new Error(`unknown assumption ${this.provider}.${id}`);
    const before = this.marks.get(id);
    if (before?.result === 'differs') return;
    this.marks.set(id, { result: ok ? 'seen' : 'differs', ...(note ? { note } : {}) });
  }

  client(baseUrl: string, auth: () => Record<string, string>): Caller {
    const http = new HttpClient({
      connector: `contract-${this.provider}`,
      baseUrl,
      auth: () => Promise.resolve(auth()),
      timeoutMs: 20_000,
      ...this.options.http,
    });
    return async (req) => {
      this.called = true;
      try {
        const r = await http.request({
          allowStatus: [400, 401, 403, 404, 405, 409, 410, 422],
          // An answer is judged here, by its status and shape.
          proves: () => true,
          ...req,
        });
        return { status: r.status, body: r.body };
      } catch (error) {
        // Only the number leaves: the text of an error can quote the answer.
        if (error instanceof HttpError) return { status: error.status ?? 0, body: undefined };
        throw error;
      }
    };
  }
}
type Caller = (req: HttpRequest) => Promise<Answer>;
/** Asked after a part that may have left something behind. */
const isClean = (run: Run): boolean => run.cleanedUp === true;

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const empty = (v: unknown): boolean => v === undefined || v === null || v === '';
const http = (a: Answer): string => (a.status === 0 ? 'brak odpowiedzi' : `HTTP ${a.status}`);
const md5 = (s: string): string => createHash('md5').update(s).digest('hex');

function need(env: Env, names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const missing = names.filter((n) => (env[n] ?? '').trim() === '');
  if (missing.length > 0) throw new Refused(`brak zmiennych środowiskowych: ${missing.join(', ')}`);
  for (const n of names) out[n.slice(PREFIX.length)] = (env[n] ?? '').trim();
  return out;
}

/** An address that no mail server answers for, unless the owner gives a domain of their own. */
function inventedEmail(env: Env, tag: string): string {
  const domain = (env[`${PREFIX}EMAIL_DOMAIN`] ?? '').trim().toLowerCase();
  if (domain !== '' && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain))
    throw new Refused(`${PREFIX}EMAIL_DOMAIN nie jest nazwą domeny`);
  return `contract-${tag}@${domain === '' ? 'stonekeep-contract.invalid' : domain}`;
}

interface Check extends ContractCheckInfo {
  run(run: Run, env: Env, options: ContractOptions): Promise<string>;
}

/** A further part of a check: asked for with `yes`, and with nothing else. */
function asked(env: Env, name: string): boolean {
  const value = (env[name] ?? '').trim();
  if (value !== '' && value !== 'yes')
    throw new Refused(`${name} ma mieć wartość yes albo nie być ustawiona`);
  return value === 'yes';
}

// --------------------------------------------- the program's own connector

/**
 * The connector of the program itself, made the way `delete` and `export` make it: from an entry of
 * the configuration, through `createSaasConnectors`, with the rule about foreign hosts in force. The
 * key is handed over under the name of a variable and never stands in the entry. Whether the account
 * is a test one was decided before, by the check that calls this.
 */
interface Own {
  connector: SaasConnector;
  /** Every request the connector sent, as `METHOD /path/{template}`. */
  calls: string[];
}

async function ownConnector(
  run: Run,
  entry: Record<string, unknown>,
  secrets: Record<string, string>,
  options: ContractOptions,
): Promise<Own> {
  const calls: string[] = [];
  const { retry, sleep, random, timeoutMs } = options.http ?? {};
  const [connector] = await createSaasConnectors([entry], secrets, {
    logger: (event) => {
      run.called = true;
      calls.push(`${event.method} ${event.path}`);
    },
    http: {
      ...(retry === undefined ? {} : { retry }),
      ...(sleep === undefined ? {} : { sleep }),
      ...(random === undefined ? {} : { random }),
      timeoutMs: timeoutMs ?? 20_000,
    },
  });
  if (connector === undefined) throw new Error('no connector');
  return { connector, calls };
}

const NOT_CONFIGURED_PL =
  'program nie przyjął konfiguracji własnego łącznika, więc części z samym programem nie wykonano';

interface Sent<T> {
  value: T | undefined;
  sent: string[];
  error?: string;
}

const SAFE_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,40}$/;
const typeOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

/** How a field of a row stands to the value the record was made with. The value itself never leaves. */
function against(row: Record<string, unknown>, field: string, made: string): string {
  if (!(field in row)) return 'brak pola';
  const v = row[field];
  if (v === null) return 'null';
  if (typeof v === 'string')
    return v === made
      ? 'tekst, taki sam'
      : v.trim().toLowerCase() === made.trim().toLowerCase()
        ? 'tekst, inna wielkość liter albo odstępy'
        : v === ''
          ? 'tekst pusty'
          : 'tekst, inny';
  return typeof v === 'number' && String(v) === made ? 'liczba, ta sama' : typeOf(v);
}

/** The shape of an answer: status, kind, number of rows, names and types of fields. */
function shapeOf(
  step: string,
  request: string,
  a: Answer,
  ours?: { id: number; number: string; email: string },
): AnswerShape {
  const rows = Array.isArray(a.body) ? (a.body as unknown[]) : undefined;
  const first = rows === undefined ? a.body : rows[0];
  const fields =
    typeof first === 'object' && first !== null && !Array.isArray(first)
      ? Object.entries(first).slice(0, 120)
      : undefined;
  const name = (k: string): string => (SAFE_NAME.test(k) ? k : 'pole o nietypowej nazwie');
  const mine = rows?.map(obj).find((r) => r.id === ours?.id);
  return {
    step,
    request,
    status: a.status,
    kind:
      rows !== undefined
        ? 'array'
        : a.body === undefined
          ? 'none'
          : typeof a.body === 'object' && a.body !== null
            ? 'object'
            : 'other',
    ...(rows !== undefined ? { rows: rows.length } : {}),
    ...(fields !== undefined
      ? {
          keys: fields.map(([k]) => name(k)).sort(),
          types: Object.fromEntries(fields.map(([k, v]) => [name(k), typeOf(v)])),
        }
      : {}),
    ...(ours !== undefined && rows !== undefined
      ? {
          ours:
            mine === undefined
              ? { present: false }
              : {
                  present: true,
                  number: against(mine, 'external_id', ours.number),
                  email: against(mine, 'email', ours.email),
                },
        }
      : {}),
  };
}

/** What a call of the connector returned, without any value of a record. */
function saidOf(value: unknown): Partial<ConnectorSaid> {
  if (Array.isArray(value)) return { questions: value.map((b) => str(obj(b).code) ?? '?') };
  const v = obj(value);
  if (Array.isArray(v.records)) {
    const records: Record<string, number> = {};
    for (const r of v.records) {
      const resource = str(obj(r).resource) ?? '?';
      records[resource] = (records[resource] ?? 0) + 1;
    }
    return { records, ...(typeof v.undecided === 'number' ? { undecided: v.undecided } : {}) };
  }
  if (typeof v.status === 'string') {
    const o = value as SaasOutcome;
    return {
      status: o.status,
      steps: o.steps.map((s) => ({ action: s.action, resource: s.resource, count: s.count })),
      coverage: (o.coverage ?? []).map((c) => ({
        ...{ resource: c.resource, state: c.state, reason: c.reason },
        ...(c.cause !== undefined ? { cause: c.cause } : {}),
        count: c.count,
      })),
    };
  }
  return {};
}

/** One answer of the connector in plain words: what it said, never what was expected. */
function saidPl(s: ConnectorSaid): string {
  const what =
    s.error ??
    (s.questions !== undefined
      ? `pytań do człowieka: ${s.questions.length}${s.questions.length > 0 ? ` (${s.questions.join(', ')})` : ''}`
      : s.records !== undefined
        ? `w kopii: ${
            Object.entries(s.records)
              .map(([r, n]) => `${r} ${n}`)
              .join(', ') || 'nic'
          }, nierozstrzygnięte: ${s.undecided ?? 0}`
        : (s.coverage ?? [])
            .filter((c) => c.reason !== 'not_covered')
            .map(
              (c) =>
                `${c.resource} ${c.state}${c.cause !== undefined ? `/${c.cause}` : `/${c.reason}`} ${c.count ?? '?'}`,
            )
            .join(', '));
  return `${s.step}, ${s.call}: ${what}; zapytania programu: ${sentPl(s.sent)}`;
}

/** One call of the connector's public interface, with what it sent. An error leaves as a number or a code. */
async function during<T>(
  own: Own,
  action: () => Promise<T>,
  /** Where to write down what the connector answered. */
  about?: { run: Run; step: string; call: ConnectorSaid['call'] },
): Promise<Sent<T>> {
  const from = own.calls.length;
  const note = (sent: string[], value: unknown, error?: string): void => {
    about?.run.said.push({
      ...{ step: about.step, call: about.call, sent },
      ...(error !== undefined ? { error } : saidOf(value)),
    });
  };
  try {
    const value = await action();
    note(own.calls.slice(from), value);
    return { value, sent: own.calls.slice(from) };
  } catch (error) {
    const pl =
      error instanceof HttpError
        ? `program przerwał: ${error.status === undefined ? 'brak odpowiedzi' : `HTTP ${error.status}`}`
        : error instanceof StonekeepError
          ? `program przerwał: ${error.code}`
          : 'program przerwał: nieoczekiwany błąd';
    note(own.calls.slice(from), undefined, pl);
    return { value: undefined, sent: own.calls.slice(from), error: pl };
  }
}

const writes = (sent: readonly string[]): string[] => sent.filter((c) => !c.startsWith('GET '));
/** `GET 7, DELETE 1` */
function sentPl(sent: readonly string[]): string {
  const by = new Map<string, number>();
  for (const c of sent) {
    const method = c.split(' ')[0] ?? '';
    by.set(method, (by.get(method) ?? 0) + 1);
  }
  return by.size === 0 ? 'bez zapytań' : [...by].map(([m, n]) => `${m} ${n}`).join(', ');
}
const rowsOf = (o: SaasOutcome | undefined, resource: string) =>
  (o?.coverage ?? []).filter((x) => x.resource === resource);
/** The outcome says exactly one thing about this kind of record. */
function one(
  o: SaasOutcome | undefined,
  resource: string,
  state: string,
  count: number | null,
): boolean {
  const rows = rowsOf(o, resource);
  return rows.length === 1 && rows[0]?.state === state && rows[0].count === count;
}
/** The outcome says of this kind of record only that the search could not tell. */
const notSure = (o: SaasOutcome | undefined, resource: string): boolean =>
  one(o, resource, 'unknown', null) && rowsOf(o, resource)[0]?.reason === 'search_not_conclusive';
const stepOf = (o: SaasOutcome | undefined, action: string, resource: string): number | undefined =>
  o?.steps.find((s) => s.action === action && s.resource === resource)?.count;

/**
 * Does this kind of record keep the request open after this connector, with these standing approvals?
 * The program's own judgement of a report is asked, the one `delete` prints.
 */
function keepsOpen(
  c: SaasConnector,
  outcome: SaasOutcome | undefined,
  resource: string,
  approved: readonly string[],
): boolean | undefined {
  if (outcome === undefined) return undefined;
  const approvals = approved.map((resource) => ({
    connector: c.name,
    resource,
    reference: TEST_MARK,
    approvedBy: 'sprawdzenie',
    approvedOn: '2026-01-01',
  }));
  const connector = {
    connector: c.name,
    type: c.type,
    status: outcome.status,
    ...(outcome.coverage ? { coverage: outcome.coverage } : {}),
  };
  const said = assessRequest({ dryRun: false, connectors: [connector] }, { approvals });
  return said.decision === 'open' && said.nextActions.some((a) => a.resource === resource);
}

// ------------------------------------------------------------------ Stripe

const stripe: Check = {
  provider: 'stripe',
  env: [`${PREFIX}STRIPE_KEY`],
  accountPl:
    'Konto Stripe w trybie testowym (sandbox) i jego klucz testowy: sk_test_… albo ograniczony rk_test_… z prawem zapisu klientów. Klucz produkcyjny jest odrzucany.',
  async run(run, env) {
    const { STRIPE_KEY: key = '' } = need(env, this.env);
    if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key))
      throw new Refused('klucz Stripe nie jest kluczem testowym (sk_test_… albo rk_test_…)');
    const base = 'https://api.stripe.com';
    const call = run.client(base, () => ({ authorization: `Bearer ${key}` }));
    const email = inventedEmail(env, run.tag);
    const made: string[] = [];
    try {
      for (let i = 0; i < 2; i++) {
        const c = await call({
          method: 'POST',
          path: '/v1/customers',
          idempotent: false,
          form: {
            email,
            name: 'Contract Check',
            phone: '+48 000 000 000',
            description: TEST_MARK,
            'metadata[stonekeep_contract]': run.tag,
          },
        });
        const id = str(obj(c.body).id);
        run.mark('auth', c.status === 200 && id !== undefined, http(c));
        if (id === undefined) return base;
        made.push(id);
        if (obj(c.body).livemode !== false) {
          run.mark('livemode', false);
          return base;
        }
        run.mark('livemode', true);
      }
      const [first = ''] = made;

      const page = await call({ method: 'GET', path: '/v1/customers', query: { email, limit: 1 } });
      const rows = obj(page.body).data;
      const one = Array.isArray(rows) ? str(obj(rows[0]).id) : undefined;
      run.mark('customers_by_email', one !== undefined && made.includes(one), http(page));
      run.mark('paging', obj(page.body).has_more === true && Array.isArray(rows));
      if (one !== undefined) {
        const next = await call({
          method: 'GET',
          path: '/v1/customers',
          query: { email, limit: 1, starting_after: one },
        });
        const data = obj(next.body).data;
        const other = Array.isArray(data) ? str(obj(data[0]).id) : undefined;
        run.mark('paging', other !== undefined && other !== one && made.includes(other));
      }
      const loud = await call({
        method: 'GET',
        path: '/v1/customers',
        query: { email: email.toUpperCase(), limit: 1 },
      });
      const loudRows = obj(loud.body).data;
      run.mark('customers_by_email', Array.isArray(loudRows) && loudRows.length === 0);

      const cleared = await call({
        method: 'POST',
        path: '/v1/customers/{id}',
        params: { id: first },
        idempotent: false,
        form: { name: '', phone: '', description: '', 'metadata[stonekeep_contract]': '' },
      });
      const after = obj(cleared.body);
      run.mark('update_returns_customer', cleared.status === 200 && after.id === first);
      run.mark(
        'empty_unsets',
        cleared.status === 200 && ['name', 'phone', 'description'].every((f) => empty(after[f])),
        http(cleared),
      );
      run.mark('metadata_unset', !('stonekeep_contract' in obj(after.metadata)));

      const account = await call({ method: 'GET', path: '/v1/account' });
      run.mark(
        'own_account',
        account.status === 200 && /^acct_/.test(str(obj(account.body).id) ?? ''),
        http(account),
      );

      const nobody = await call({
        method: 'GET',
        path: '/v1/customers/{id}',
        params: { id: `cus_${TEST_MARK.replace('-', '')}none` },
      });
      run.mark(
        'missing_is_404',
        nobody.status === 404 && obj(obj(nobody.body).error).code === 'resource_missing',
        http(nobody),
      );
    } finally {
      // The record is ours: an invented customer in test mode. The connector itself never does this.
      let gone = made.length > 0;
      for (const id of made) {
        const d = await call({ method: 'DELETE', path: '/v1/customers/{id}', params: { id } });
        const ok = d.status === 200 && obj(d.body).deleted === true;
        run.mark('delete_customer', ok, http(d));
        if (!ok) gone = false;
        else {
          const read = await call({ method: 'GET', path: '/v1/customers/{id}', params: { id } });
          run.mark('customer_by_id', obj(read.body).deleted === true, http(read));
        }
      }
      if (made.length > 0) run.cleanedUp = gone;
    }
    return base;
  },
};

// ------------------------------------------------------------------- Auth0

const auth0: Check = {
  provider: 'auth0',
  env: [`${PREFIX}AUTH0_DOMAIN`, `${PREFIX}AUTH0_CLIENT_ID`, `${PREFIX}AUTH0_CLIENT_SECRET`],
  accountPl:
    'Osobna dzierżawa (tenant) Auth0 do testów, na adresie *.auth0.com, z nazwą zawierającą dev, test, staging albo sandbox. Aplikacja M2M z prawami read:users, create:users i delete:users oraz połączenie bazodanowe (domyślnie Username-Password-Authentication, inne w STONEKEEP_CONTRACT_AUTH0_CONNECTION). Auth0 nie ma osobnego adresu testowego.',
  async run(run, env) {
    const v = need(env, this.env);
    const domain = (v.AUTH0_DOMAIN ?? '').toLowerCase();
    const tenant = /^([a-z0-9-]+)(\.[a-z]{2})?\.auth0\.com$/.exec(domain)?.[1];
    if (tenant === undefined || !TEST_LABEL.test(tenant))
      throw new Refused(
        'adres Auth0 nie jest dzierżawą testową: potrzebna nazwa *.auth0.com zawierająca dev, test, staging albo sandbox',
      );
    const base = `https://${domain}`;
    let token = '';
    const call = run.client(base, () => (token ? { authorization: `Bearer ${token}` } : {}));
    const t = await call({
      method: 'POST',
      path: '/oauth/token',
      noAuth: true,
      idempotent: false,
      json: {
        grant_type: 'client_credentials',
        client_id: v.AUTH0_CLIENT_ID,
        client_secret: v.AUTH0_CLIENT_SECRET,
        audience: `${base}/api/v2/`,
      },
    });
    token = str(obj(t.body).access_token) ?? '';
    run.mark('token', t.status === 200 && token !== '', http(t));
    if (token === '') return base;
    run.mark('token_is_jwt', token.split('.').length === 3);

    const email = inventedEmail(env, run.tag);
    const created = await call({
      method: 'POST',
      path: '/api/v2/users',
      idempotent: false,
      json: {
        email,
        connection:
          (env[`${PREFIX}AUTH0_CONNECTION`] ?? '').trim() || 'Username-Password-Authentication',
        // Thrown away with the user. Nobody ever logs in with it.
        password: `${randomBytes(18).toString('base64url')}aA1!`,
        email_verified: false,
        verify_email: false,
      },
    });
    const id = str(obj(created.body).user_id);
    if (id === undefined) return base;
    run.cleanedUp = false;
    try {
      const found = await call({ method: 'GET', path: '/api/v2/users-by-email', query: { email } });
      run.mark(
        'users_by_email',
        Array.isArray(found.body) && found.body.some((u) => obj(u).user_id === id),
        http(found),
      );
      const read = await call({ method: 'GET', path: '/api/v2/users/{id}', params: { id } });
      run.mark('user_by_id', read.status === 200 && obj(read.body).user_id === id, http(read));
      const list = await call({
        method: 'GET',
        path: '/api/v2/users',
        query: { per_page: 1, include_totals: 'false' },
      });
      run.mark('users_list', Array.isArray(list.body) && list.body.length <= 1, http(list));
    } finally {
      const d = await call({ method: 'DELETE', path: '/api/v2/users/{id}', params: { id } });
      run.mark('delete_user', d.status === 204, http(d));
      const gone = await call({ method: 'GET', path: '/api/v2/users/{id}', params: { id } });
      run.cleanedUp = gone.status === 404;
      run.mark('user_by_id', gone.status === 404, http(gone));
      run.mark('missing_user_code', obj(gone.body).errorCode === 'inexistent_user', http(gone));
      const again = await call({ method: 'DELETE', path: '/api/v2/users/{id}', params: { id } });
      run.mark('delete_missing_user', again.status === 404, http(again));
    }
    return base;
  },
};

// -------------------------------------------------------------------- PayU

const PAYU_CONNECTOR = `${PREFIX}PAYU_CONNECTOR`;

const payu: Check = {
  provider: 'payu',
  env: [`${PREFIX}PAYU_CLIENT_ID`, `${PREFIX}PAYU_CLIENT_SECRET`],
  optional: [
    {
      env: PAYU_CONNECTOR,
      pl: 'wartość yes uruchamia w sandboksie sam program: jego łącznik loguje się i czyta listę zapisanych kart wymyślonego klienta, raz na próbę i raz naprawdę. Klient nie ma kart, więc niczego nie usuwa; usunięcie prawdziwej karty zostaje niesprawdzone',
    },
  ],
  accountPl:
    'Punkt płatności (POS) w sandboksie PayU, secure.snd.payu.com: własny (do rejestracji w sandboksie wystarczy adres e-mail) albo publiczny punkt testowy, którego dane PayU podaje w dokumentacji. Potrzebne są client_id i client_secret z zakładki punktu płatności, nie drugi klucz (MD5). Innego adresu sprawdzenie nie wywoła. Zapisanej karty nie da się utworzyć bez przeglądarki, więc usunięcie prawdziwego tokenu zostaje niesprawdzone.',
  async run(run, env, options) {
    const v = need(env, this.env);
    const withConnector = asked(env, PAYU_CONNECTOR);
    const base = 'https://secure.snd.payu.com';
    let token = '';
    const call = run.client(base, () => (token ? { authorization: `Bearer ${token}` } : {}));
    const login = { client_id: v.PAYU_CLIENT_ID ?? '', client_secret: v.PAYU_CLIENT_SECRET ?? '' };
    const path = '/pl/standard/user/oauth/authorize';
    const shop = await call({
      method: 'POST',
      path,
      noAuth: true,
      idempotent: false,
      form: { grant_type: 'client_credentials', ...login },
    });
    const ok = shop.status === 200 && str(obj(shop.body).access_token) !== undefined;
    run.mark('token', ok, http(shop));
    run.mark('hosts', ok);
    if (!ok) return base;

    // A customer whom PayU cannot know: invented a moment ago. The sandbox gives her a token all the
    // same (seen 2026-12-27), so the token says nothing about which spelling of the field was read:
    // `customer_field` stays unchecked.
    const customer = `${TEST_MARK}-${run.tag}`;
    const person = await call({
      method: 'POST',
      path,
      noAuth: true,
      idempotent: false,
      form: {
        grant_type: 'trusted_merchant',
        ...login,
        email: inventedEmail(env, run.tag),
        ext_customer_id: customer,
        extCustomerId: customer,
      },
    });
    token = str(obj(person.body).access_token) ?? '';
    run.mark('unknown_customer', person.status === 200 && token !== '', http(person));
    if (token === '') return base;

    const methods = await call({
      method: 'GET',
      path: '/api/v2_1/paymethods',
      headers: { 'cache-control': 'no-cache' },
    });
    const body = obj(methods.body);
    run.mark(
      'paymethods',
      Array.isArray(body.cardTokens) && body.cardTokens.length === 0,
      http(methods),
    );
    // Nobody saved a BLIK token for an invented customer: the list is left out, or it is empty.
    run.mark(
      'blik_tokens',
      Array.isArray(body.cardTokens) &&
        (!('blikTokens' in body) ||
          (Array.isArray(body.blikTokens) && body.blikTokens.length === 0)),
      'blikTokens' in body ? 'lista jest w odpowiedzi' : 'listy nie ma w odpowiedzi',
    );
    const none = await call({
      method: 'DELETE',
      path: '/api/v2_1/tokens/{token}',
      params: { token: `TOKC_${run.tag.toUpperCase()}` },
    });
    run.mark(
      'not_found',
      none.status === 403 && str(obj(obj(none.body).status).statusCode) !== undefined,
      http(none),
    );
    if (withConnector) {
      // The program's own connector, for the customer invented above, who has no card.
      let own: Own;
      try {
        own = await ownConnector(
          run,
          {
            type: 'payu',
            clientId: `env:${PREFIX}PAYU_CLIENT_ID`,
            clientSecret: `env:${PREFIX}PAYU_CLIENT_SECRET`,
            identity: { email: { column: 'email' }, extCustomerId: { column: 'id' } },
          },
          {
            [`${PREFIX}PAYU_CLIENT_ID`]: login.client_id,
            [`${PREFIX}PAYU_CLIENT_SECRET`]: login.client_secret,
          },
          options,
        );
      } catch {
        run.remarks.push(NOT_CONFIGURED_PL);
        return base;
      }
      run.ops = new Map();
      const plugin = own.connector;
      const identity = { email: inventedEmail(env, run.tag), extCustomerId: customer };
      const reads = (s: Sent<unknown>): boolean =>
        s.sent.length > 0 &&
        s.sent.every((c) => c === `POST ${path}` || c === 'GET /api/v2_1/paymethods');
      const nothing = (o: SaasOutcome | undefined): boolean =>
        one(o, 'card_token', 'no_match', 0) && one(o, 'blik_token', 'no_match', 0);
      const account = await during(own, async () => {
        await plugin.verifyCredentials();
        return await plugin.account?.();
      });
      const plan = await during(own, () => plugin.erase(identity, 'delete', { dryRun: true }));
      let agrees =
        account.value?.id.startsWith('sandbox/') === true && nothing(plan.value) && reads(plan);
      let note = account.error ?? plan.error ?? `na próbę: ${sentPl(plan.sent)}`;
      // A real run deletes what it lists, so it is made only when the trial listed nothing.
      if (agrees) {
        const real = await during(own, () => plugin.erase(identity, 'delete', { dryRun: false }));
        agrees = nothing(real.value) && reads(real);
        note =
          real.error ??
          `na próbę i naprawdę: lista pusta, niczego nie usunięto (${sentPl([...plan.sent, ...real.sent])})`;
      }
      run.did(payuCapabilities, 'card_token', 'search', agrees, 'nothing', note);
      run.did(payuCapabilities, 'blik_token', 'search', agrees, 'nothing');
    }
    return base;
  },
};

// -------------------------------------------------------------- Przelewy24

const przelewy24: Check = {
  provider: 'przelewy24',
  env: [`${PREFIX}P24_POS_ID`, `${PREFIX}P24_REPORT_KEY`],
  accountPl:
    'Konto w sandboksie Przelewy24, sandbox.przelewy24.pl: numer punktu (posId) i klucz do raportów z panelu sandboksu. Według pomocy Przelewy24 najpierw trzeba się zarejestrować i zaakceptować umowę; potem w panelu transakcyjnym, w zakładce „Moje dane”, wybiera się konto w sandboksie, a dane logowania przychodzą osobnym e-mailem. Innego adresu sprawdzenie nie wywoła. Sprawdza tylko logowanie, bo łącznik niczego więcej nie wysyła.',
  async run(run, env) {
    const v = need(env, this.env);
    if (!/^\d+$/.test(v.P24_POS_ID ?? '')) throw new Refused('posId Przelewy24 to liczba');
    const base = 'https://sandbox.przelewy24.pl';
    const basic = Buffer.from(`${v.P24_POS_ID}:${v.P24_REPORT_KEY}`).toString('base64');
    const call = run.client(base, () => ({ authorization: `Basic ${basic}` }));
    const a = await call({ method: 'GET', path: '/api/v1/testAccess' });
    const ok = a.status === 200 && obj(a.body).data === true;
    for (const id of ['hosts', 'auth', 'test_access']) run.mark(id, ok, http(a));
    return base;
  },
};

// --------------------------------------------------------------- Mailchimp

const mailchimp: Check = {
  provider: 'mailchimp',
  env: [`${PREFIX}MAILCHIMP_KEY`, `${PREFIX}MAILCHIMP_AUDIENCE`],
  accountPl: `Mailchimp nie ma sandboksu. Potrzebne jest osobne konto testowe z pustą listą odbiorców (audience), której nazwa zaczyna się od „${TEST_MARK}”, oraz klucz API tego konta. Na innej liście sprawdzenie niczego nie zapisze.`,
  async run(run, env, options) {
    const v = need(env, this.env);
    const dc = /^[0-9a-f]{20,40}(?:-([a-z]{2}\d{1,2}))?$/.exec(v.MAILCHIMP_KEY ?? '');
    if (!dc) throw new Refused('klucz Mailchimp ma nieznany format');
    const base =
      options.standInBaseUrl ??
      (dc[1] === undefined ? 'https://api.mailchimp.com' : `https://${dc[1]}.api.mailchimp.com`);
    const basic = Buffer.from(`stonekeep:${v.MAILCHIMP_KEY}`).toString('base64');
    const call = run.client(base, () => ({ authorization: `Basic ${basic}` }));
    const list = v.MAILCHIMP_AUDIENCE ?? '';

    const ping = await call({ method: 'GET', path: '/3.0/ping' });
    run.mark('ping', ping.status === 200, http(ping));
    run.mark('auth', ping.status === 200);
    run.mark(
      'host',
      ping.status === 200,
      dc[1] === undefined ? 'adres z dokumentacji' : 'adres centrum danych',
    );
    if (ping.status !== 200) return base;
    const root = await call({
      method: 'GET',
      path: '/3.0/',
      query: { fields: 'account_id,account_name' },
    });
    run.mark('root', str(obj(root.body).account_id) !== undefined, http(root));

    const audience = await call({
      method: 'GET',
      path: '/3.0/lists/{list}',
      params: { list },
      query: { fields: 'id,name,stats.member_count' },
    });
    const a = obj(audience.body);
    run.mark('list', audience.status === 200 && a.id === list, http(audience));
    // Nothing is written to a list that does not say that it is ours and empty.
    if (!(str(a.name) ?? '').startsWith(TEST_MARK) || obj(a.stats).member_count !== 0) return base;

    const email = inventedEmail(env, run.tag);
    const member = { list, hash: md5(email) };
    const created = await call({
      method: 'POST',
      path: '/3.0/lists/{list}/members',
      params: { list },
      idempotent: false,
      // Unsubscribed from the start: no message is ever sent to it.
      json: {
        email_address: email,
        status: 'unsubscribed',
        merge_fields: { FNAME: 'Contract', LNAME: 'Check' },
      },
    });
    if (created.status !== 200) return base;
    run.cleanedUp = false;
    try {
      const read = await call({
        method: 'GET',
        path: '/3.0/lists/{list}/members/{hash}',
        params: member,
      });
      run.mark('member', read.status === 200 && str(obj(read.body).id) !== undefined, http(read));
      run.mark('name_fields', obj(obj(read.body).merge_fields).FNAME === 'Contract');
      const nobody = await call({
        method: 'GET',
        path: '/3.0/lists/{list}/members/{hash}',
        params: { list, hash: md5(`nobody-${email}`) },
      });
      run.mark('not_found', nobody.status === 404, http(nobody));
      run.mark('errors', str(obj(nobody.body).title) !== undefined);
    } finally {
      const d = await call({
        method: 'POST',
        path: '/3.0/lists/{list}/members/{hash}/actions/delete-permanent',
        params: member,
        idempotent: false,
      });
      run.mark('delete_permanent', d.status === 204, http(d));
      const gone = await call({
        method: 'GET',
        path: '/3.0/lists/{list}/members/{hash}',
        params: member,
      });
      run.cleanedUp = gone.status === 404;
      run.mark('delete_permanent', gone.status === 404, http(gone));
    }
    return base;
  },
};

// ------------------------------------------------------------- GetResponse

const getresponse: Check = {
  provider: 'getresponse',
  env: [`${PREFIX}GETRESPONSE_KEY`, `${PREFIX}GETRESPONSE_LIST`],
  accountPl: `GetResponse nie ma sandboksu. Potrzebne jest osobne konto testowe z listą, której nazwa zaczyna się od „${TEST_MARK}”, oraz klucz API tego konta. Sprawdzenie tylko czyta: w przeczytanej części opisu API nie ma dodawania kontaktu, więc usuwanie zostaje niesprawdzone.`,
  async run(run, env, options) {
    const v = need(env, this.env);
    const base = options.standInBaseUrl ?? 'https://api.getresponse.com';
    const call = run.client(base, () => ({ 'x-auth-token': `api-key ${v.GETRESPONSE_KEY}` }));
    const list = v.GETRESPONSE_LIST ?? '';
    const one = await call({
      method: 'GET',
      path: '/v3/campaigns/{list}',
      params: { list },
      query: { fields: 'campaignId,name' },
    });
    const ok = one.status === 200 && obj(one.body).campaignId === list;
    run.mark('auth', ok, http(one));
    run.mark('list_by_id', ok);
    if (!ok || !(str(obj(one.body).name) ?? '').startsWith(TEST_MARK)) return base;

    const search = await call({
      method: 'GET',
      path: '/v3/campaigns/{list}/contacts',
      params: { list },
      query: {
        'query[email]': inventedEmail(env, run.tag),
        fields: 'email,name,campaign',
        perPage: 100,
        page: 1,
      },
    });
    run.mark(
      'search_in_list',
      Array.isArray(search.body) && search.body.length === 0,
      http(search),
    );
    const noList = await call({
      method: 'GET',
      path: '/v3/campaigns/{list}',
      params: { list: `none${run.tag}` },
    });
    run.mark('list_by_id', noList.status === 404 && obj(noList.body).code === 1013, http(noList));
    const nobody = await call({
      method: 'GET',
      path: '/v3/contacts/{id}',
      params: { id: `none${run.tag}` },
    });
    run.mark(
      'contact_by_id',
      nobody.status === 404 && obj(nobody.body).code === 1013,
      http(nobody),
    );
    run.mark('error_body', typeof obj(nobody.body).code === 'number');
    const account = await call({
      method: 'GET',
      path: '/v3/accounts',
      query: { fields: 'accountId' },
    });
    run.mark('account', str(obj(account.body).accountId) !== undefined, http(account));
    return base;
  },
};

// ------------------------------------------------------------- Fakturownia

/** The names this check gives to what it makes. A record is ours only when all of it fits. */
const FA_NAME = /^Contract Check ([0-9a-f]{12})( [B-H])?$/;
const FA_INVOICES = `${PREFIX}FAKTUROWNIA_INVOICES`;
const FA_CONNECTOR = `${PREFIX}FAKTUROWNIA_CONNECTOR`;
/** What every copy and every report of the connector says about invoices that no card leads to. */
const FA_NOT_LINKED_PL = 'faktury, których nie łączy z tą osobą karta klienta';
/** The contact fields of a card, with values that belong to nobody. */
const FA_CONTACT: Readonly<Record<string, string>> = {
  phone: '+48 000 000 000',
  mobile_phone: '+48 000 000 001',
  fax: '+48 000 000 002',
  www: 'https://example.test',
  note: TEST_MARK,
  person: 'Contract Check',
  delivery_address: 'ul. Testowa 1, 00-001 Warszawa',
  bank: 'Bank Testowy',
  bank_account: '00 0000 0000 0000 0000 0000 0000',
};
/** What an invoice says about the sale and the buyer, as the connector compares it. */
const faMark = (row: unknown): string =>
  JSON.stringify(
    Object.entries(obj(row))
      .filter(([k]) => /^(number|kind|issue_date|sell_date|price_gross|buyer_\w+)$/.test(k))
      .sort(),
  );

const fakturownia: Check = {
  provider: 'fakturownia',
  env: [`${PREFIX}FAKTUROWNIA_DOMAIN`, `${PREFIX}FAKTUROWNIA_TOKEN`],
  optional: [
    {
      env: FA_INVOICES,
      pl: 'wartość yes włącza sprawdzenie faktur: dwóch wymyślonych klientów i dwie wymyślone faktury proforma, które sprawdzenie na końcu usuwa. Proformy Fakturownia nie wysyła do KSeF; sprawdzenie niczego nie wysyła e-mailem i nie wywołuje niczego, co dotyczy KSeF',
    },
    {
      env: FA_CONNECTOR,
      pl: 'wartość yes uruchamia na tym koncie sam program: jego łącznik szuka, kopiuje, usuwa albo czyści karty pięciu wymyślonych klientów, których sprawdzenie samo dodaje, z dwiema wymyślonymi fakturami proforma. Faktur łącznik nie zmienia; na końcu sprawdzenie usuwa wszystko, co dodało. Bez e-maili i bez KSeF',
    },
  ],
  accountPl:
    'Fakturownia nie ma sandboksu; nowe konto ma 30 dni okresu testowego, a potem może zostać na darmowym planie. Potrzebne jest osobne konto testowe bez żadnej faktury, którego nazwa (część adresu przed .fakturownia.pl) zawiera test, dev, staging albo sandbox, oraz token API tego konta: Ustawienia, Ustawienia konta, Integracja, Kod autoryzacyjny API.',
  async run(run, env, options) {
    const v = need(env, this.env);
    const domain = (v.FAKTUROWNIA_DOMAIN ?? '').toLowerCase();
    if (!/^[a-z0-9-]+$/.test(domain) || !TEST_LABEL.test(domain))
      throw new Refused(
        'konto Fakturowni nie jest kontem testowym: jego nazwa musi zawierać test, dev, staging albo sandbox',
      );
    const withInvoices = asked(env, FA_INVOICES);
    const withConnector = asked(env, FA_CONNECTOR);
    const base = options.standInBaseUrl ?? `https://${domain}.fakturownia.pl`;
    const call = run.client(base, () => ({ authorization: `Bearer ${v.FAKTUROWNIA_TOKEN}` }));
    const invoices = await call({
      method: 'GET',
      path: '/invoices.json',
      query: { period: 'all', per_page: 1, page: 1 },
    });
    run.mark('auth', invoices.status === 200 && Array.isArray(invoices.body), http(invoices));
    if (!Array.isArray(invoices.body)) return base;
    const mailDomain = inventedEmail(env, run.tag).split('@')[1] ?? '';

    // ------------------------------------------------ what is ours, and its removal
    const oursClient = (c: unknown): boolean => {
      const m = FA_NAME.exec(str(obj(c).name) ?? '');
      const number = obj(c).external_id;
      return (
        m !== null &&
        new RegExp(`^(${TEST_MARK}-)?${m[1] ?? ''}(-[b-h])?$`).test(
          typeof number === 'string' ? number : '',
        )
      );
    };
    const oursInvoice = (i: unknown): boolean => {
      const row = obj(i);
      return (
        row.kind === 'proforma' &&
        FA_NAME.test(str(row.buyer_name) ?? '') &&
        ((str(row.oid) ?? '').startsWith(TEST_MARK) ||
          (str(row.buyer_email) ?? '').endsWith(`@${mailDomain}`))
      );
    };
    const whole = async (path: '/invoices.json' | '/clients.json'): Promise<unknown[] | null> => {
      const a = await call({
        method: 'GET',
        path,
        query: { ...(path === '/invoices.json' ? { period: 'all' } : {}), per_page: 100, page: 1 },
      });
      // A full page may have a next one: what is there is then not known.
      return Array.isArray(a.body) && a.body.length < 100 ? (a.body as unknown[]) : null;
    };
    /** Deletes one record of ours and reads it again. True when it is gone. */
    const remove = async (kind: 'invoices' | 'clients', id: unknown): Promise<boolean> => {
      const params = { id: String(id) };
      const d = await call({ method: 'DELETE', path: `/${kind}/{id}.json`, params });
      const gone = await call({ method: 'GET', path: `/${kind}/{id}.json`, params });
      if (kind === 'invoices') {
        run.mark(
          'invoice_calls',
          d.status >= 200 && d.status < 300 && gone.status === 404,
          `usunięcie: ${http(d)}; anulowania nie wywołano`,
        );
        if (gone.status === 404) gone404.add(params.id);
      }
      return gone.status === 404;
    };
    /** What this run made, by the number the service gave it, with the name it was given. */
    const made = { invoices: new Map<number, string>(), clients: new Map<number, string>() };
    /** Invoices that answered 404 after their removal. */
    const gone404 = new Set<string>();
    /**
     * Removes every invoice and every client of this check, of this run or of one that broke off.
     * With `strict` it first refuses when anything else looks like a part of the check and is not
     * clearly ours, or when the account holds any other invoice. False: stop, nothing more is made.
     */
    const sweep = async (strict: boolean): Promise<boolean> => {
      const invoiceRows = await whole('/invoices.json');
      const clientRows = await whole('/clients.json');
      const unread = invoiceRows === null || clientRows === null;
      if (unread && !strict)
        run.left.push(
          `nie udało się przeczytać listy faktur albo klientów, więc nie da się wykluczyć, że została faktura proforma (zakładka Przychody) albo klient (zakładka Klienci) o nazwie zaczynającej się od „Contract Check ${run.tag}”`,
        );
      else if (invoiceRows === null || clientRows === null) {
        run.remarks.push(
          'lista faktur albo klientów nie dała się przeczytać w całości (100 pozycji lub więcej, albo inna odpowiedź), więc niczego nie zapisano',
        );
        return false;
      }
      const strangers = (invoiceRows ?? []).filter((i) => !oursInvoice(i)).length;
      const doubtful = (clientRows ?? []).filter(
        (c) => (str(obj(c).name) ?? '').startsWith('Contract Check') && !oursClient(c),
      ).length;
      if (strict && (strangers > 0 || doubtful > 0)) {
        if (strangers > 0)
          run.remarks.push(
            `na koncie są faktury, które nie pochodzą z tego sprawdzenia (${strangers}), więc niczego nie zapisano. Sprawdzenie faktur działa tylko na koncie bez faktur`,
          );
        if (doubtful > 0)
          run.remarks.push(
            `na koncie są klienci o nazwie „Contract Check”, których to sprawdzenie nie rozpoznaje jako swoich (${doubtful}), więc niczego nie zapisano. Obejrzyj ich w zakładce Klienci i usuń ręcznie, jeśli są zbędni`,
          );
        return false;
      }
      // What a list shows as ours, and what this run made and no list shows as ours any more: an
      // invoice whose buyer the service changed, or a list that leaves a kind of document out.
      const mine = {
        invoices: (invoiceRows ?? []).filter(oursInvoice),
        clients: (clientRows ?? []).filter(oursClient),
      };
      for (const kind of ['invoices', 'clients'] as const)
        for (const [id, name] of made[kind]) {
          if (mine[kind].some((r) => obj(r).id === id)) continue;
          const there = await call({
            method: 'GET',
            path: `/${kind}/{id}.json`,
            params: { id: String(id) },
          });
          if (there.status !== 404) mine[kind].push({ id, name, buyer_name: name });
        }
      let clean = !unread;
      for (const i of mine.invoices)
        if (!(await remove('invoices', obj(i).id))) {
          clean = false;
          run.left.push(
            `faktura proforma o identyfikatorze ${String(obj(i).id)}, nabywca „${str(obj(i).buyer_name) ?? ''}” (zakładka Przychody)`,
          );
        }
      for (const c of mine.clients)
        if (!(await remove('clients', obj(c).id))) {
          clean = false;
          run.left.push(
            `klient o identyfikatorze ${String(obj(c).id)}, nazwa „${str(obj(c).name) ?? ''}” (zakładka Klienci)`,
          );
        }
      if (strict && mine.invoices.length + mine.clients.length > 0)
        run.remarks.push(
          `usunięto pozostałości przerwanego wcześniej sprawdzenia: faktury ${mine.invoices.length}, klienci ${mine.clients.length}`,
        );
      // The last removal decides: the one client of the first part is gone by then.
      if (!strict) run.cleanedUp = clean;
      else if (!clean) run.cleanedUp = false;
      return clean;
    };

    if (withInvoices || withConnector) {
      if (!(await sweep(true))) return base;
    } else {
      // Nothing is removed without the parts that make more: this only looks, and says what a run
      // that broke off may have left, so that it does not stay unseen.
      const invoiceRows = invoices.body.length > 0 ? await whole('/invoices.json') : [];
      const clientRows = await whole('/clients.json');
      const old = {
        invoices: (invoiceRows ?? []).filter(oursInvoice),
        clients: (clientRows ?? []).filter(oursClient),
      };
      for (const i of old.invoices)
        run.left.push(
          `faktura proforma o identyfikatorze ${String(obj(i).id)}, nabywca „${str(obj(i).buyer_name) ?? ''}” (zakładka Przychody), z wcześniejszego sprawdzenia`,
        );
      for (const c of old.clients)
        run.left.push(
          `klient o identyfikatorze ${String(obj(c).id)}, nazwa „${str(obj(c).name) ?? ''}” (zakładka Klienci), z wcześniejszego sprawdzenia`,
        );
      if (old.invoices.length + old.clients.length > 0)
        run.remarks.push(
          `na koncie są pozostałości wcześniejszego, przerwanego sprawdzenia (faktury proforma: ${old.invoices.length}, klienci: ${old.clients.length}). To uruchomienie ich nie usuwa. Uruchom sprawdzenie jeszcze raz i na pytanie o faktury odpowiedz tak: program rozpozna je po nazwie „Contract Check” i usunie. Możesz też usunąć je ręcznie w panelu`,
        );
      else if (invoiceRows === null || clientRows === null)
        run.remarks.push(
          'listy faktur albo klientów nie dało się przeczytać w całości, więc nie wiadomo, czy na koncie zostało coś z wcześniejszego sprawdzenia',
        );
      if (invoices.body.length > 0) {
        // An account with an invoice is somebody's bookkeeping: nothing is written there.
        run.remarks.push(
          old.invoices.length > 0 && old.invoices.length === (invoiceRows ?? []).length
            ? 'dopóki te faktury są na koncie, sprawdzenie bez części o fakturach niczego nie zapisuje'
            : 'na koncie są faktury, więc to uruchomienie niczego nie zapisało: bez części o fakturach sprawdzenie zapisuje tylko na koncie bez żadnej faktury',
        );
        return base;
      }
    }

    // ------------------------------------------------ one client without an invoice
    const email = inventedEmail(env, run.tag);
    const created = await call({
      method: 'POST',
      path: '/clients.json',
      idempotent: false,
      json: { client: { name: `Contract Check ${run.tag}`, email, external_id: run.tag } },
    });
    const id = obj(created.body).id;
    if (typeof id !== 'number') return base;
    const params = { id: String(id) };
    run.cleanedUp = false;
    const has = (a: Answer): boolean =>
      Array.isArray(a.body) && a.body.some((c) => obj(c).id === id);
    try {
      const byMail = await call({ method: 'GET', path: '/clients.json', query: { email } });
      run.mark('client_search', has(byMail), http(byMail));
      const byNumber = await call({
        method: 'GET',
        path: '/clients.json',
        query: { external_id: run.tag },
      });
      run.mark('client_search', has(byNumber), http(byNumber));
      const part = await call({
        method: 'GET',
        path: '/clients.json',
        query: { email: email.slice(email.indexOf('@')) },
      });
      run.mark('address_compare', !has(part), 'szukano po części adresu');
      const put = await call({
        method: 'PUT',
        path: '/clients/{id}.json',
        params,
        idempotent: false,
        json: { client: { email: '' } },
      });
      const read = await call({ method: 'GET', path: '/clients/{id}.json', params });
      run.mark(
        'client_calls',
        put.status === 200 && read.status === 200 && empty(obj(read.body).email),
        http(put),
      );
    } finally {
      const d = await call({ method: 'DELETE', path: '/clients/{id}.json', params });
      run.mark('delete_answer', d.status >= 200 && d.status < 300, http(d));
      const gone = await call({ method: 'GET', path: '/clients/{id}.json', params });
      run.cleanedUp = gone.status === 404;
      run.mark('missing_client', gone.status === 404, http(gone));
      if (gone.status !== 404)
        run.left.push(
          `klient o identyfikatorze ${String(id)}, nazwa „Contract Check ${run.tag}” (zakładka Klienci)`,
        );
    }
    if (!(withInvoices || withConnector) || !run.cleanedUp) return base;

    // ------------------------------------------------ two clients, each with one proforma
    // A proforma is the kind that Fakturownia never sends to KSeF (KSeF.md, read 2026-12-27), and no
    // field of the creation sends an e-mail (README, same day). The buyers have addresses under a
    // name that no mail server answers for. No call here sends anything or names KSeF.
    // A stand-in has another address, so it shows nothing about this one.
    if (options.standInBaseUrl === undefined) run.mark('host', true, 'adres konta odpowiada');
    const day = (options.now?.() ?? new Date()).toISOString().slice(0, 10);
    const stop = (pl: string): void => {
      run.remarks.push(`${pl}; dalszych kroków sprawdzenia faktur nie wykonano`);
    };
    const client = async (
      letter: 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H',
      address = inventedEmail(env, `${run.tag}-${letter.toLowerCase()}`),
    ): Promise<{ id: number; name: string; email: string }> => {
      const name = `Contract Check ${run.tag} ${letter}`;
      const answer = await call({
        method: 'POST',
        path: '/clients.json',
        idempotent: false,
        json: {
          client: {
            name,
            email: address,
            external_id: `${TEST_MARK}-${run.tag}-${letter.toLowerCase()}`,
          },
        },
      });
      const number = obj(answer.body).id;
      if (typeof number === 'number') made.clients.set(number, name);
      return { id: typeof number === 'number' ? number : -1, name, email: address };
    };
    const proforma = async (buyer: { id: number; name: string; email: string }): Promise<Answer> =>
      call({
        method: 'POST',
        path: '/invoices.json',
        idempotent: false,
        json: {
          invoice: {
            kind: 'proforma',
            number: null,
            issue_date: day,
            sell_date: day,
            payment_to: day,
            seller_name: 'Stonekeep Contract Check',
            client_id: buyer.id,
            buyer_name: buyer.name,
            buyer_email: buyer.email,
            oid: `${TEST_MARK}-${run.tag}`,
            positions: [
              { name: 'Contract Check (test)', tax: 23, total_price_gross: 1.23, quantity: 1 },
            ],
          },
        },
      });
    /** One proforma for an invented buyer. Null: the service did something else, and `halt` was told what. */
    const issue = async (
      buyer: { id: number; name: string; email: string },
      halt: (pl: string) => void,
    ): Promise<number | null> => {
      const answer = await proforma(buyer);
      const row = obj(answer.body);
      if (typeof row.id !== 'number') {
        halt(`usługa nie przyjęła wymyślonej faktury proforma (${http(answer)})`);
        return null;
      }
      made.invoices.set(row.id, buyer.name);
      if (row.kind !== 'proforma' || row.client_id !== buyer.id) {
        halt('usługa zapisała fakturę jako inny rodzaj dokumentu albo pod innym klientem');
        return null;
      }
      const gov = str(row.gov_status);
      if (
        !empty(row.gov_id) ||
        (gov !== undefined && gov !== 'not_applicable' && gov !== 'not_connected')
      ) {
        halt(
          'UWAGA: usługa podała przy fakturze proforma status KSeF, czego dokumentacja nie zapowiada',
        );
        return null;
      }
      return row.id;
    };
    const listed = async (query: Record<string, string | number>): Promise<unknown[] | null> => {
      const a = await call({
        method: 'GET',
        path: '/invoices.json',
        query: { period: 'all', per_page: 100, page: 1, ...query },
      });
      return Array.isArray(a.body) ? (a.body as unknown[]) : null;
    };
    const ids = (rows: unknown[] | null): string =>
      (rows ?? [{}])
        .map((r) => String(obj(r).id))
        .sort()
        .join();

    const invoicePart = async (): Promise<void> => {
      run.cleanedUp = false;
      let swept = false;
      try {
        const b = await client('B');
        const c = await client('C');
        if (b.id < 0 || c.id < 0) {
          stop('usługa nie przyjęła wymyślonego klienta');
          return;
        }

        // The contact fields which the connector empties on a card that has invoices.
        const filledIn = await call({
          method: 'PUT',
          path: '/clients/{id}.json',
          params: { id: String(b.id) },
          idempotent: false,
          json: { client: FA_CONTACT },
        });
        const card = obj(
          (await call({ method: 'GET', path: '/clients/{id}.json', params: { id: String(b.id) } }))
            .body,
        );
        const lost = Object.keys(FA_CONTACT).filter((f) => card[f] !== FA_CONTACT[f]);
        run.mark(
          'client_fields',
          filledIn.status === 200 && lost.length === 0,
          lost.length > 0 ? `pola inne niż wysłane: ${lost.join(', ')}` : http(filledIn),
        );

        const categories = await call({
          method: 'GET',
          path: '/categories.json',
          query: { per_page: 1, page: 1 },
        });
        run.mark('categories', Array.isArray(categories.body), http(categories));

        const stranger = run.client(base, () => ({
          authorization: `Bearer ${TEST_MARK}-${run.tag}`,
        }));
        const refused = await stranger({
          method: 'GET',
          path: '/categories.json',
          query: { per_page: 1, page: 1 },
        });

        const numbers: number[] = [];
        for (const buyer of [b, c]) {
          const number = await issue(buyer, stop);
          if (number === null) return;
          numbers.push(number);
        }
        const [first = -1, second = -1] = numbers;

        const ofB = await listed({ client_id: b.id, include_positions: 'true' });
        const ofC = await listed({ client_id: c.id });
        const rowB = obj(ofB?.[0]);
        run.mark(
          'invoices_of_client',
          ids(ofB) === String(first) &&
            ids(ofC) === String(second) &&
            Array.isArray(rowB.positions),
          `faktur klienta B: ${ofB?.length ?? '?'}, klienta C: ${ofC?.length ?? '?'}`,
        );
        if (ofB?.length === 0 && ofC?.length === 0)
          run.remarks.push(
            'lista faktur nie pokazała faktur proforma; nie wiadomo, czy tak samo jest ze zwykłą fakturą',
          );
        run.mark(
          'invoice_rows',
          rowB.client_id === b.id &&
            str(rowB.number) !== undefined &&
            rowB.buyer_name === b.name &&
            rowB.buyer_email === b.email,
        );

        const pages = [
          await listed({ per_page: 1, page: 1 }),
          await listed({ per_page: 1, page: 2 }),
          await listed({ per_page: 1, page: 3 }),
        ];
        run.mark(
          'paging',
          pages[0]?.length === 1 &&
            pages[1]?.length === 1 &&
            pages[2]?.length === 0 &&
            ids([...pages[0], ...pages[1]]) === ids([{ id: first }, { id: second }]),
          'dwie strony po jednej fakturze; największej strony (100) nie sprawdzano',
        );

        // A filter that is not there is ignored, and the whole list comes back.
        for (const name of ['buyer_email', 'email']) {
          const byBuyer = await listed({ [name]: c.email });
          run.mark(
            'no_search_by_buyer',
            ids(byBuyer) === ids([{ id: first }, { id: second }]),
            ids(byBuyer) === String(second)
              ? `parametr ${name} wybrał fakturę po adresie nabywcy`
              : `parametr ${name}: faktur w odpowiedzi ${byBuyer?.length ?? '?'}`,
          );
        }

        // A change that has to be refused: a client without a name.
        const nameless = await call({
          method: 'PUT',
          path: '/clients/{id}.json',
          params: { id: String(c.id) },
          idempotent: false,
          json: { client: { name: '' } },
        });
        run.mark(
          'validation_error',
          nameless.status === 422 && obj(nameless.body).code === 'error',
          http(nameless),
        );
        if (nameless.status >= 200 && nameless.status < 300)
          await call({
            method: 'PUT',
            path: '/clients/{id}.json',
            params: { id: String(c.id) },
            idempotent: false,
            json: { client: { name: c.name } },
          });

        // What the connector does to a card that has invoices: the contact fields are emptied.
        const before = faMark(rowB);
        await call({
          method: 'PUT',
          path: '/clients/{id}.json',
          params: { id: String(b.id) },
          idempotent: false,
          json: {
            client: Object.fromEntries(['email', ...Object.keys(FA_CONTACT)].map((f) => [f, ''])),
          },
        });
        const after = await listed({ client_id: b.id });
        const still = obj(after?.[0]);
        run.mark(
          'invoice_after_anonymise',
          ids(after) === String(first) && faMark(still) === before && still.buyer_email === b.email,
          ids(after) !== String(first)
            ? 'faktura zniknęła z listy klienta'
            : still.buyer_email === b.email
              ? 'faktura bez zmian, adres nabywcy został na fakturze'
              : 'dane nabywcy na fakturze zmieniły się',
        );

        // What the connector never does, to know what happens when somebody does it in the panel:
        // the deletion of a client that has an invoice.
        const cParams = { id: String(c.id) };
        const d = await call({ method: 'DELETE', path: '/clients/{id}.json', params: cParams });
        const cardC = await call({ method: 'GET', path: '/clients/{id}.json', params: cParams });
        const orphan = await call({
          method: 'GET',
          path: '/invoices/{id}.json',
          params: { id: String(second) },
        });
        const kept = orphan.status === 200 && obj(orphan.body).buyer_name === c.name;
        run.mark(
          'invoice_after_client_delete',
          kept,
          cardC.status === 404
            ? kept
              ? 'klient usunięty, faktura została z danymi nabywcy'
              : orphan.status === 404
                ? 'klient usunięty, faktura zniknęła razem z nim'
                : 'klient usunięty, dane nabywcy na fakturze zmieniły się'
            : `usługa nie usunęła klienta z fakturą (${http(d)})`,
        );
        if (cardC.status === 404 && kept) {
          // The connector never asks this: it reads the invoices of a card that is there.
          const byOldCard = await call({
            method: 'GET',
            path: '/invoices.json',
            query: { period: 'all', per_page: 100, page: 1, client_id: c.id },
          });
          run.remarks.push(
            `po usunięciu klienta jego faktura została w usłudze z danymi nabywcy; lista faktur po dawnym numerze klienta: ${Array.isArray(byOldCard.body) ? `faktur ${byOldCard.body.length}` : `odpowiedź nie jest listą (${http(byOldCard)})`}. Takiej faktury program nie znajdzie przez kartę klienta i zawsze zgłasza to jako „faktury bez karty tej osoby”`,
          );
        }
        // 404 for an invoice that is gone comes from the removal below.
        gone404.clear();
        swept = true;
        await sweep(false);
        const missing = gone404.size > 0;
        run.mark(
          'other_errors',
          refused.status === 401 && missing,
          `zły token: ${http(refused)}; brak faktury: ${missing ? 'HTTP 404' : 'inna odpowiedź'}; limitów i 429 nie sprawdzano`,
        );
      } finally {
        // Also after a break in the middle: whatever is ours goes, and what stays is named.
        if (!swept) await sweep(false);
      }
    };

    // ------------------------------------------------ the program's own connector
    // Five invented people, made by the check with its own calls. Then the connector of the program
    // does to them what a request would make it do, through the methods `delete` and `export` call.
    // After each step the check reads the account itself: what the connector says is not the proof.
    const connectorPart = async (): Promise<void> => {
      // A note says what was seen. Where the judgement fails, the sentence that describes the
      // expected course would be false, so the note then holds what the connector answered in the
      // calls this judgement is about, and what the check itself read afterwards (`read`).
      let judged = 0;
      let batch: ConnectorSaid[] = [];
      const did = (
        resource: string,
        operation: Operation,
        ok: boolean,
        on: ConnectorSeen['on'],
        note?: string,
        read?: string,
      ): void => {
        if (run.said.length > judged) batch = run.said.slice(judged);
        judged = run.said.length;
        const seen = [
          ...batch.map(saidPl),
          ...(read !== undefined ? [`sprawdzenie odczytało: ${read}`] : []),
        ];
        run.did(
          fakturowniaCapabilities,
          resource,
          operation,
          ok,
          on,
          ok
            ? note
            : seen.length > 0
              ? seen.join(' | ')
              : 'wynik inny, niż powinien; program niczego nie odpowiedział',
        );
      };
      let own: Own;
      try {
        own = await ownConnector(
          run,
          {
            type: 'fakturownia',
            domain,
            apiToken: `env:${PREFIX}FAKTUROWNIA_TOKEN`,
            identity: { externalId: { column: 'id' }, email: { column: 'email' } },
            ...(options.standInBaseUrl === undefined ? {} : { apiBase: options.standInBaseUrl }),
          },
          { [`${PREFIX}FAKTUROWNIA_TOKEN`]: v.FAKTUROWNIA_TOKEN ?? '' },
          options,
        );
      } catch {
        run.remarks.push(NOT_CONFIGURED_PL);
        return;
      }
      run.ops = new Map();
      const plugin = own.connector;
      const halt = (pl: string): void => {
        run.remarks.push(`${pl}; dalszych kroków z samym programem nie wykonano`);
      };
      const raw = (kind: 'clients' | 'invoices', id: number): Promise<Answer> =>
        call({ method: 'GET', path: `/${kind}/{id}.json`, params: { id: String(id) } });
      /** The invented person by her letter; two cards of one address have no number. */
      const letterOf = (who: SubjectIdentity): string =>
        who.externalId === undefined ? 'F i G po adresie' : who.externalId.slice(-1).toUpperCase();
      const ask = (who: SubjectIdentity): Promise<Sent<readonly ProviderBlock[]>> =>
        during(own, async () => (await plugin.precheck?.(who)) ?? [], {
          ...{ run, step: letterOf(who) },
          call: 'precheck',
        });
      const copyOf = (who: SubjectIdentity): Promise<Sent<ProviderCopy>> =>
        during(own, () => plugin.export?.(who) ?? Promise.reject(new Error('no export')), {
          ...{ run, step: letterOf(who) },
          call: 'export',
        });
      const erase = (who: SubjectIdentity, dryRun: boolean): Promise<Sent<SaasOutcome>> =>
        during(own, () => plugin.erase(who, 'delete', { dryRun }), {
          ...{ run, step: letterOf(who) },
          call: dryRun ? 'erase (na próbę)' : 'erase',
        });
      const notLinked = (o: SaasOutcome | undefined): boolean =>
        rowsOf(o, 'invoice_not_linked').some(
          (x) => x.state === 'unknown' && x.reason === 'not_covered',
        );
      const noLink = (row: Record<string, unknown>): boolean =>
        !Object.keys(row).some((k) => /token/i.test(k));

      run.cleanedUp = false;
      let swept = false;
      try {
        const account = await during(own, async () => {
          await plugin.verifyCredentials();
          return await plugin.account?.();
        });
        if (account.value?.id !== `${domain}.fakturownia.pl` || writes(account.sent).length > 0) {
          halt(`program nie potwierdził konta (${account.error ?? 'inna odpowiedź'})`);
          return;
        }
        const d = await client('D');
        const e = await client('E');
        const f = await client('F');
        const g = await client('G', f.email);
        const h = await client('H');
        if ([d, e, f, g, h].some((x) => x.id < 0)) {
          halt('usługa nie przyjęła wymyślonego klienta');
          return;
        }
        const who = (x: { email: string }, letter: string): SubjectIdentity => ({
          externalId: `${TEST_MARK}-${run.tag}-${letter}`,
          email: x.email,
        });
        await call({
          method: 'PUT',
          path: '/clients/{id}.json',
          params: { id: String(e.id) },
          idempotent: false,
          json: { client: FA_CONTACT },
        });
        const billE = await issue(e, halt);
        const billH = billE === null ? null : await issue(h, halt);
        if (billE === null || billH === null) return;
        // H loses her card, as a deletion in the panel would do it. Her proforma stays.
        await call({ method: 'DELETE', path: '/clients/{id}.json', params: { id: String(h.id) } });
        const orphan =
          (await raw('clients', h.id)).status === 404 &&
          obj((await raw('invoices', billH)).body).buyer_name === h.name;

        // ---- D: a card without an invoice. Found by the number of the shop, copied, deleted.
        const idD = who(d, 'd');
        // The requests the connector is about to send, sent by the check itself, and the two the
        // first run of this check found a client with (without paging). Shapes only.
        const oursD = { id: d.id, number: idD.externalId ?? '', email: d.email };
        const paging = { per_page: 100, page: 1 };
        for (const [request, query] of [
          ['GET /clients.json ?external_id', { external_id: oursD.number }],
          [
            'GET /clients.json ?external_id&per_page&page',
            { external_id: oursD.number, ...paging },
          ],
          ['GET /clients.json ?email', { email: d.email }],
          ['GET /clients.json ?email&per_page&page', { email: d.email, ...paging }],
          ['GET /clients.json ?per_page&page', paging],
        ] as const)
          run.shapes.push(
            shapeOf(
              'D',
              request,
              await call({ method: 'GET', path: '/clients.json', query }),
              oursD,
            ),
          );
        run.shapes.push(shapeOf('D', 'GET /clients/{id}.json', await raw('clients', d.id)));
        const askD = await ask(idD);
        const copyD = await copyOf(idD);
        const cardD = obj(copyD.value?.records[0]?.data);
        const foundD =
          askD.value?.length === 0 &&
          copyD.value?.records.length === 1 &&
          copyD.value.records[0]?.resource === 'client_card' &&
          copyD.value.undecided === 0 &&
          cardD.id === d.id;
        did(
          'client_card',
          'export',
          foundD &&
            cardD.email === d.email &&
            cardD.name === d.name &&
            noLink(cardD) &&
            writes([...askD.sent, ...copyD.sent]).length === 0,
          'record',
          askD.error ?? copyD.error ?? `kopia karty, zapytania programu: ${sentPl(copyD.sent)}`,
        );
        const planD = await erase(idD, true);
        const stillD = await raw('clients', d.id);
        did(
          'client_card',
          'search',
          foundD &&
            stepOf(planD.value, 'delete', 'client_card') === 1 &&
            one(planD.value, 'client_card', 'planned', 1) &&
            writes(planD.sent).length === 0 &&
            obj(stillD.body).email === d.email,
          'record',
          planD.error ??
            `karta znaleziona po numerze ze sklepu; na próbę niczego nie zmieniono (${sentPl(planD.sent)})`,
        );
        const doneD = await erase(idD, false);
        const goneD = await raw('clients', d.id);
        did(
          'client_card',
          'erase',
          writes(doneD.sent).join() === 'DELETE /clients/{id}.json' && goneD.status === 404,
          'record',
          doneD.error ??
            `karta bez faktur usunięta (${sentPl(doneD.sent)}); odczyt po usunięciu: ${http(goneD)}`,
          `karta po kroku: ${http(goneD)}`,
        );
        did(
          'client_card',
          'confirm',
          stepOf(doneD.value, 'confirm', 'client_card') === 1 &&
            one(doneD.value, 'client_card', 'executed', 1) &&
            goneD.status === 404,
          'record',
          'program sam przeczytał kartę jeszcze raz i potwierdził usunięcie',
        );
        did(
          'invoice',
          'search',
          one(doneD.value, 'invoice', 'no_match', 0),
          'nothing',
          'karta bez faktur: faktur 0',
        );
        did(
          'invoice_not_linked',
          'manual',
          notLinked(doneD.value) &&
            copyD.value?.missingPl.includes(FA_NOT_LINKED_PL) === true &&
            keepsOpen(plugin, doneD.value, 'invoice_not_linked', []) === true &&
            keepsOpen(plugin, doneD.value, 'invoice_not_linked', ['invoice_not_linked']) === false,
          'nothing',
          'zdanie o fakturach bez karty jest w wyniku i w kopii; bez zatwierdzenia sprawa zostaje otwarta',
        );
        did(
          'cost_invoice',
          'manual',
          rowsOf(doneD.value, 'cost_invoice').some(
            (x) => x.state === 'unknown' && x.reason === 'not_covered',
          ) &&
            keepsOpen(plugin, doneD.value, 'cost_invoice', []) === true &&
            keepsOpen(plugin, doneD.value, 'cost_invoice', ['cost_invoice']) === false,
          'nothing',
          'wydatki i dokumenty magazynowe są w wyniku jako miejsce do sprawdzenia; bez zatwierdzenia sprawa zostaje otwarta',
        );
        const againD = await erase(idD, false);
        did(
          'client_card',
          'erase',
          writes(againD.sent).length === 0 && notSure(againD.value, 'client_card'),
          'record',
          againD.error ??
            'drugie uruchomienie niczego nie zmieniło i nie twierdzi, że karty nie ma: wyszukiwanie po numerze tego nie dowodzi',
        );

        // ---- E: a card with a proforma. Copied with the invoice, emptied, and the invoice stays as it was.
        const idE = who(e, 'e');
        const beforeE = faMark((await raw('invoices', billE)).body);
        const copyE = await copyOf(idE);
        const bill = obj(copyE.value?.records.find((r) => r.resource === 'invoice')?.data);
        did(
          'invoice',
          'export',
          copyE.value?.records.length === 2 &&
            bill.id === billE &&
            bill.kind === 'proforma' &&
            Array.isArray(bill.positions) &&
            noLink(bill) &&
            writes(copyE.sent).length === 0,
          'record',
          copyE.error ?? 'kopia: karta i faktura proforma z pozycjami, bez publicznego linku',
        );
        const planE = await erase(idE, true);
        const stillE = obj((await raw('clients', e.id)).body);
        did(
          'client_contact',
          'search',
          stepOf(planE.value, 'anonymize', 'client_contact') === 1 &&
            stepOf(planE.value, 'delete', 'client_card') === 0 &&
            writes(planE.sent).length === 0 &&
            stillE.phone === FA_CONTACT.phone,
          'record',
          planE.error ?? `na próbę niczego nie zmieniono (${sentPl(planE.sent)})`,
        );
        const doneE = await erase(idE, false);
        const afterE = await raw('clients', e.id);
        const cardE = obj(afterE.body);
        const filledIn = ['email', ...Object.keys(FA_CONTACT)].filter((x) => !empty(cardE[x]));
        const billAfter = await raw('invoices', billE);
        const sameBill =
          billAfter.status === 200 &&
          faMark(billAfter.body) === beforeE &&
          obj(billAfter.body).buyer_email === e.email;
        did(
          'client_contact',
          'erase',
          writes(doneE.sent).join() === 'PUT /clients/{id}.json' &&
            afterE.status === 200 &&
            cardE.name === e.name &&
            filledIn.length === 0,
          'record',
          doneE.error ??
            `dane kontaktowe wyczyszczone (${sentPl(doneE.sent)}); karta z nazwą została`,
          `karta po kroku: ${http(afterE)}, wypełnione pola kontaktowe: ${filledIn.length > 0 ? filledIn.join(', ') : 'żadne'}`,
        );
        did(
          'client_contact',
          'confirm',
          stepOf(doneE.value, 'confirm', 'client_contact') === 1 &&
            one(doneE.value, 'client_contact', 'executed', 1) &&
            one(doneE.value, 'client_card', 'retained', 1) &&
            sameBill,
          'record',
          'program sam przeczytał kartę i potwierdził zmianę; faktura bez zmian',
          sameBill ? 'faktura bez zmian' : 'faktura wygląda inaczej albo jej nie ma',
        );
        did(
          'invoice',
          'search',
          one(doneE.value, 'invoice', 'retained', 1) &&
            doneE.value?.retained.some((r) => r.resource === 'invoice' && r.count === 1) === true &&
            keepsOpen(plugin, doneE.value, 'invoice', ['client_card', 'invoice_not_linked']) ===
              true &&
            keepsOpen(plugin, doneE.value, 'invoice', ['invoice']) === false &&
            sameBill,
          'record',
          'faktura policzona i zostawiona; dopóki nikt nie zatwierdził zostawienia faktur, sprawa zostaje otwarta',
        );

        // ---- F and G: two cards with one address. The address alone decides nothing.
        const byAddress = { email: f.email };
        const askF = await ask(byAddress);
        const copyF = await copyOf(byAddress);
        const doneF = await erase(byAddress, false);
        const both =
          (await raw('clients', f.id)).status === 200 &&
          (await raw('clients', g.id)).status === 200;
        const openF = rowsOf(doneF.value, 'client_card');
        did(
          'client_card',
          'search',
          askF.value?.length === 1 &&
            askF.value[0]?.code === 'several_records' &&
            copyF.value?.records.length === 0 &&
            copyF.value.undecided === 2 &&
            openF.length === 1 &&
            openF[0]?.cause === 'several_records' &&
            openF[0].count === 2 &&
            writes([...askF.sent, ...copyF.sent, ...doneF.sent]).length === 0 &&
            both,
          'record',
          askF.error ??
            copyF.error ??
            doneF.error ??
            'dwie karty z jednym adresem: program zapytał człowieka i niczego nie zmienił',
        );
        // With the number the shop gave to F, her card goes and the other one is only counted.
        const numberF = await erase(who(f, 'f'), false);
        const goneF = await raw('clients', f.id);
        const stayedG = await raw('clients', g.id);
        const others = rowsOf(numberF.value, 'other_client');
        did(
          'other_client',
          'search',
          others.length === 1 &&
            others[0]?.cause === 'other_records' &&
            others[0].count === 1 &&
            writes(numberF.sent).join() === 'DELETE /clients/{id}.json' &&
            goneF.status === 404 &&
            stayedG.status === 200 &&
            obj(stayedG.body).email === f.email,
          'record',
          numberF.error ??
            'po numerze ze sklepu usunięta jedna karta; druga z tym samym adresem policzona i zostawiona',
          `karta F: ${http(goneF)}, karta G: ${http(stayedG)}`,
        );

        // ---- nobody: a number and an address that no card has.
        const idX = who({ email: inventedEmail(env, `${run.tag}-x`) }, 'x');
        const askX = await ask(idX);
        const copyX = await copyOf(idX);
        const doneX = await erase(idX, false);
        did(
          'client_card',
          'search',
          askX.value?.length === 0 &&
            copyX.value?.records.length === 0 &&
            copyX.value.undecided === 0 &&
            // a search of a list that finds nobody is not proof that nobody is there
            notSure(doneX.value, 'client_card') &&
            notLinked(doneX.value) &&
            (doneX.value?.note ?? '').startsWith('nie znaleziono karty') &&
            writes([...askX.sent, ...copyX.sent, ...doneX.sent]).length === 0,
          'nothing',
          askX.error ??
            copyX.error ??
            doneX.error ??
            'nieznana osoba: program nikogo nie znalazł, niczego nie zmienił i nie twierdzi, że jej nie ma',
        );

        // ---- H: a proforma whose card is gone. The connector cannot find it, and has to say so.
        if (orphan) {
          const doneH = await erase(who(h, 'h'), false);
          const billAfterH = await raw('invoices', billH);
          did(
            'invoice_not_linked',
            'manual',
            notLinked(doneH.value) &&
              // no card was found, so nothing is claimed about a card or about invoices under it
              notSure(doneH.value, 'client_card') &&
              notSure(doneH.value, 'invoice') &&
              writes(doneH.sent).length === 0 &&
              keepsOpen(plugin, doneH.value, 'invoice_not_linked', []) === true &&
              obj(billAfterH.body).buyer_name === h.name,
            'record',
            doneH.error ??
              'faktura bez karty stoi z danymi nabywcy; program jej nie znalazł, powiedział o tym i zostawił sprawę otwartą',
          );
        } else
          run.remarks.push(
            'usługa nie zostawiła faktury po usunięciu klienta, więc przypadku faktury bez karty nie sprawdzono',
          );
        swept = true;
        await sweep(false);
      } finally {
        if (!swept) await sweep(false);
      }
    };

    if (withInvoices) await invoicePart();
    if (withConnector && isClean(run)) await connectorPart();
    return base;
  },
};

// -------------------------------------------------------------- BaseLinker

const BL_CONNECTOR = `${PREFIX}BASELINKER_CONNECTOR`;

const baselinker: Check = {
  provider: 'baselinker',
  env: [`${PREFIX}BASELINKER_TOKEN`, `${PREFIX}BASELINKER_ACCOUNT`],
  optional: [
    {
      env: BL_CONNECTOR,
      pl: 'wartość yes uruchamia na tym koncie sam program: jego łącznik szuka zamówień wymyślonego adresu i robi kopię danych. Wysyła tylko trzy metody odczytu, niczego nie tworzy i nie zmienia',
    },
  ],
  accountPl:
    'BaseLinker (Base.com) nie udostępnia środowisk testowych i żadna metoda nie mówi, czyje jest konto. Potrzebne jest osobne, nowe konto (ma 14 dni bezpłatnego okresu testowego) i jego token API z panelu: Konto i inne, Moje konto, API; że to konto testowe, potwierdzasz sam, wpisując STONEKEEP_CONTRACT_BASELINKER_ACCOUNT=test. Uwaga: token otwiera wszystkie metody konta, także zapisujące. Sprawdzenie wysyła tylko trzy metody odczytu, szuka wymyślonego adresu i niczego nie tworzy ani nie zmienia.',
  async run(run, env, options) {
    const v = need(env, this.env);
    if (v.BASELINKER_ACCOUNT !== 'test')
      throw new Refused(
        `${PREFIX}BASELINKER_ACCOUNT musi mieć wartość test: tak potwierdzasz, że token jest z konta testowego`,
      );
    const withConnector = asked(env, BL_CONNECTOR);
    const base = options.standInBaseUrl ?? 'https://api.baselinker.com';
    const post = run.client(base, () => ({ 'x-bltoken': v.BASELINKER_TOKEN ?? '' }));
    // Reading methods only. The type keeps any other name out of this function.
    const call = (
      method: 'getOrderSources' | 'getOrdersByEmail' | 'getOrders',
      parameters: Record<string, unknown>,
    ): Promise<Answer> =>
      post({
        method: 'POST',
        path: '/connector.php',
        readsOnly: true,
        form: { method, parameters: JSON.stringify(parameters) },
      });
    const ok = (a: Answer): boolean => a.status === 200 && obj(a.body).status === 'SUCCESS';
    const none = (a: Answer): boolean => {
      const orders = obj(a.body).orders;
      return ok(a) && Array.isArray(orders) && orders.length === 0;
    };

    const sources = await call('getOrderSources', {});
    const first = ok(sources) && typeof obj(sources.body).sources === 'object';
    for (const id of ['address', 'token_header', 'sources']) run.mark(id, first, http(sources));
    run.mark('answer', typeof obj(sources.body).status === 'string');
    if (!first) return base;

    // Nobody has this address, so no order of anybody is read.
    const email = inventedEmail(env, run.tag);
    const byEmail = await call('getOrdersByEmail', { email });
    run.mark('by_email', none(byEmail), http(byEmail));
    const orders = await call('getOrders', { filter_email: email, get_unconfirmed_orders: true });
    run.mark('orders', none(orders), http(orders));
    if (withConnector) {
      // The program's own connector, for the same invented address. It has no call that changes anything.
      let own: Own;
      try {
        own = await ownConnector(
          run,
          {
            type: 'baselinker',
            apiToken: `env:${PREFIX}BASELINKER_TOKEN`,
            identity: { email: { column: 'email' } },
            ...(options.standInBaseUrl === undefined ? {} : { apiBase: options.standInBaseUrl }),
          },
          { [`${PREFIX}BASELINKER_TOKEN`]: v.BASELINKER_TOKEN ?? '' },
          options,
        );
      } catch {
        run.remarks.push(NOT_CONFIGURED_PL);
        return base;
      }
      run.ops = new Map();
      const plugin = own.connector;
      const login = await during(own, () => plugin.verifyCredentials());
      const copy = await during(
        own,
        () => plugin.export?.({ email }) ?? Promise.reject(new Error('no export')),
      );
      const look = await during(own, () => plugin.erase({ email }, 'delete', { dryRun: true }));
      const sent = [...login.sent, ...copy.sent, ...look.sent];
      const reads = sent.length > 0 && sent.every((c) => c === 'POST /connector.php');
      const rows = rowsOf(look.value, 'order');
      run.did(
        baselinkerCapabilities,
        'order',
        'search',
        login.error === undefined &&
          reads &&
          rows.length === 1 &&
          rows[0]?.reason === 'search_not_conclusive' &&
          look.value?.steps.length === 0,
        'nothing',
        login.error ??
          look.error ??
          `brak zamówień wymyślonego adresu; zapytań programu: ${sent.length}, tylko odczyt`,
      );
      run.did(
        baselinkerCapabilities,
        'order',
        'export',
        reads && copy.value?.records.length === 0 && copy.value.undecided === 0,
        'nothing',
        copy.error ?? 'kopia bez zamówień',
      );
    }
    return base;
  },
};

// ------------------------------------------------- services described by data

/**
 * Which assumptions the three reads of `definedCheck` can show: the key is taken, the account is
 * named, and a search for an address that nobody has ends in the documented "nothing".
 */
const DEFINED_MARKS: Readonly<
  Record<string, { key: string[]; account: string[]; nothing: string[] }>
> = {
  brevo: { key: ['auth'], account: ['account'], nothing: ['find_404'] },
  mailerlite: { key: ['auth', 'check'], account: [], nothing: [] },
  freshdesk: { key: ['auth'], account: ['account'], nothing: [] },
  pipedrive: { key: ['auth', 'host'], account: ['account'], nothing: [] },
  woocommerce: { key: ['auth', 'host', 'check'], account: [], nothing: [] },
};

/**
 * Services whose documentation shows a sandbox on another address than the one the connector calls.
 * The text says so, because a key of that sandbox does not work here. InPost: read 2026-12-27,
 * https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/451903492/InPost+Integration+FAQ
 */
const SANDBOX_ELSEWHERE_PL: Readonly<Record<string, string>> = {
  inpost:
    ' InPost ma sandbox pod innym adresem (sandbox-api-shipx-pl.easypack24.net, konto w sandbox-manager.paczkomaty.pl), ale łącznik go nie obsługuje, więc token z sandboksu tu nie zadziała.',
};

/**
 * Reads only: these services erase nothing in the program, so the check makes no record either. It
 * asks what the program asks first: the key, the account, and a search for an invented address.
 * The address of the connector is called, never a sandbox, so the owner says that the account is a
 * test one.
 */
function definedCheck(d: ServiceDefinition): Check {
  const id = d.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const settings = Object.keys(d.settings);
  const second = (d.auth.kind === 'basic' && d.auth.second) || d.auth.kind === 'token';
  const name = (part: string): string => `${PREFIX}${id}_${part.toUpperCase()}`;
  return {
    provider: d.id,
    env: [name('key'), ...(second ? [name('secret')] : []), ...settings.map(name), name('account')],
    accountPl: `Sprawdzenie wywołuje zwykły adres usługi ${d.labelPl}, a nie osobny adres testowy.${SANDBOX_ELSEWHERE_PL[d.id] ?? ''} Potrzebne jest osobne konto testowe i jego klucz API; że to konto testowe, potwierdzasz sam, wpisując ${name('account')}=test. Sprawdzenie tylko czyta: klucz, konto i wyszukanie zmyślonego adresu. Niczego nie tworzy i niczego nie usuwa.`,
    async run(run, env, options) {
      const v = need(env, this.env);
      if (v[`${id}_ACCOUNT`] !== 'test')
        throw new Refused(
          `${name('account')} musi mieć wartość test: tak potwierdzasz, że klucz jest z konta testowego`,
        );
      const values = Object.fromEntries(
        settings.map((s) => [s, v[`${id}_${s.toUpperCase()}`] ?? '']),
      );
      for (const [s, value] of Object.entries(values))
        if (!/^[a-z0-9][a-z0-9.-]{0,252}$/.test(value))
          throw new Refused(`${name(s)} nie jest nazwą (małe litery, cyfry, kropki i myślniki)`);
      const host = d.host.replace(/\{(\w+)\}/g, (_, s: string) => values[s] ?? '');
      const base = options.standInBaseUrl ?? `https://${host}`;
      const key = v[`${id}_KEY`] ?? '';
      const auth = d.auth;
      const secret = v[`${id}_SECRET`] ?? '';
      const basic = (user: string, password: string): string =>
        `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
      let header: Record<string, string> =
        auth.kind === 'header'
          ? { [auth.header.toLowerCase()]: auth.format.replace('{secret}', key) }
          : auth.kind === 'basic'
            ? { authorization: basic(key, auth.second ? secret : (auth.password ?? '')) }
            : {};
      const get = run.client(base, () => ({
        ...header,
        ...d.headers,
        accept: d.accept ?? 'application/json',
      }));
      const marks = DEFINED_MARKS[d.id] ??
        SERVICE_MODULES.find((m) => m.definition.id === d.id)?.marks ?? {
          key: [],
          account: [],
          nothing: [],
        };
      const params = (path: string, more: Record<string, string> = {}): Record<string, string> =>
        Object.fromEntries(
          [...path.matchAll(/\{(\w+)\}/g)].map(([, n = '']) => [
            n,
            { ...values, ...more }[n] ?? '',
          ]),
        );

      if (auth.kind === 'token') {
        const both = { [auth.names.id]: key, [auth.names.secret]: secret };
        const t = await get({
          method: 'POST',
          path: auth.path,
          params: params(auth.path),
          noAuth: true,
          readsOnly: true,
          headers: {
            accept: 'application/json',
            ...(auth.send === 'basic' ? { authorization: basic(key, secret) } : {}),
          },
          ...(auth.send === 'json'
            ? { json: { ...auth.fields, ...both } }
            : { form: { ...auth.fields, ...(auth.send === 'form' ? both : {}) } }),
        });
        const token = fieldAt(t.body, auth.tokenAt);
        if (t.status < 200 || t.status > 299 || typeof token !== 'string' || token === '') {
          for (const mark of marks.key) run.mark(mark, false, http(t));
          return base;
        }
        header = { authorization: `Bearer ${token}` };
      }

      const first = await get({
        method: 'GET',
        path: d.check.path,
        params: params(d.check.path),
        query: d.check.query,
      });
      const taken = first.status === 200 && typeof first.body === 'object' && first.body !== null;
      for (const mark of marks.key) run.mark(mark, taken, http(first));
      if (!taken) return base;

      if (d.account !== undefined) {
        const a = await get({
          method: 'GET',
          path: d.account.path,
          params: params(d.account.path),
          query: d.account.query,
        });
        const named = a.status === 200 && !empty(fieldAt(a.body, d.account.idAt));
        for (const mark of marks.account) run.mark(mark, named, http(a));
      }

      // Nobody has this address, so no record of anybody is read.
      const f = d.record.find;
      // No Polish number starts with 0, so nobody has this one either.
      const email =
        f.by === 'phone'
          ? `+48000${(parseInt(run.tag.slice(0, 8), 16) % 1_000_000).toString().padStart(6, '0')}`
          : inventedEmail(env, run.tag);
      const query = Object.fromEntries(
        Object.entries(f.query).map(([k, q]) => [
          k,
          typeof q === 'string' ? q.replaceAll('{value}', email) : q,
        ]),
      );
      const size = f.paging === undefined ? {} : { [f.paging.sizeParam]: f.paging.size };
      const fill = (x: unknown): unknown =>
        typeof x === 'string'
          ? x.replaceAll('{value}', email)
          : Array.isArray(x)
            ? x.map(fill)
            : typeof x === 'object' && x !== null
              ? Object.fromEntries(Object.entries(x).map(([k, one]) => [k, fill(one)]))
              : x;
      const found = await get({
        method: f.method,
        path: f.path,
        params: params(f.path, { value: email }),
        query: f.pagingIn === 'query' ? { ...query, ...size } : query,
        ...(f.body === undefined
          ? {}
          : {
              json:
                f.pagingIn !== 'body'
                  ? fill(f.body)
                  : f.pagingAt === undefined
                    ? { ...(fill(f.body) as Record<string, unknown>), ...size }
                    : {
                        ...(fill(f.body) as Record<string, unknown>),
                        [f.pagingAt]: {
                          ...obj((fill(f.body) as Record<string, unknown>)[f.pagingAt]),
                          ...size,
                        },
                      },
              readsOnly: true,
            }),
      });
      const rows = fieldAt(found.body, f.rowsAt);
      // Where the documentation shows the body of that 404, the real answer has to have it.
      const key404 =
        f.notFound?.keyAt === undefined ? undefined : fieldAt(found.body, f.notFound.keyAt);
      const documented404 =
        found.status === 404 &&
        (f.notFound?.codeAt === undefined ||
          fieldAt(found.body, f.notFound.codeAt) === f.notFound.code) &&
        (f.notFound?.keyAt === undefined ||
          (f.notFound.itemKey === undefined && typeof key404 === 'string' && key404 !== '') ||
          (Array.isArray(key404) &&
            key404.length > 0 &&
            key404.every((e) => {
              const item = f.notFound?.itemKey;
              if (item === undefined) return true;
              const text = fieldAt(e, item);
              return typeof text === 'string' && text !== '';
            })));
      const nothing =
        f.result === 'one'
          ? documented404
          : f.nothing !== undefined
            ? String(fieldAt(found.body, f.nothing.at)) === String(f.nothing.code)
            : (f.notFound !== undefined && documented404) ||
              (found.status === 200 &&
                (f.rowsKeyed
                  ? typeof rows === 'object' &&
                    rows !== null &&
                    !Array.isArray(rows) &&
                    Object.values(rows).every((v) => fieldAt(v, f.rowAt) === undefined)
                  : Array.isArray(rows) && rows.length === 0));
      for (const mark of marks.nothing) run.mark(mark, nothing, http(found));
      // The search itself is an assumption of every one of them.
      const searchId = ASSUMPTIONS[d.id]?.find(
        (a) => a.id === 'find_by_email' || a.id === 'find_by_phone' || a.id === 'search',
      )?.id;
      if (searchId !== undefined && !nothing) run.mark(searchId, false, http(found));
      return base;
    },
  };
}

const CHECKS: readonly Check[] = [
  ...BUILTIN_DEFINITIONS.map(definedCheck),
  baselinker,
  stripe,
  auth0,
  payu,
  przelewy24,
  mailchimp,
  getresponse,
  fakturownia,
];

export const CONTRACT_CHECKS: readonly ContractCheckInfo[] = CHECKS.map(
  ({ provider, env, accountPl, optional }) => ({
    ...{ provider, env, accountPl },
    ...(optional ? { optional } : {}),
  }),
);

/** Never throws for a refusal or a failed call: the result says what happened. */
export async function runContractCheck(
  provider: string,
  env: Env,
  options: ContractOptions = {},
): Promise<ContractResult> {
  const check = CHECKS.find((c) => c.provider === provider);
  const date = (options.now?.() ?? new Date()).toISOString().slice(0, 10);
  const all = (run?: Run): ContractResult['assumptions'] =>
    (ASSUMPTIONS[provider] ?? []).map((a) => ({
      id: a.id,
      ...(run?.marks.get(a.id) ?? { result: 'not_checked' as const }),
      ...(a.seenIn === undefined ? {} : { readAs: a.seenIn }),
    }));
  const nothing = (reasonPl: string): ContractResult => ({
    ...{ version: 1, provider, date, checked: false, reasonPl },
    ...{ host: null, cleanedUp: null, assumptions: all() },
  });
  if (!check) return nothing('nieznany dostawca');
  const run = new Run(provider, options, options.tag?.() ?? randomBytes(6).toString('hex'));
  let base: string;
  try {
    base = await check.run(run, env, options);
  } catch (error) {
    if (error instanceof Refused && !run.called)
      return nothing(`${error.message}. Niczego nie wywołano`);
    // The text of an unknown error may hold what the provider said, so it does not leave.
    return {
      ...nothing('sprawdzenie przerwał nieoczekiwany błąd; część założeń mogła zostać sprawdzona'),
      cleanedUp: run.cleanedUp,
      assumptions: all(run),
      ...beside(run),
    };
  }
  const assumptions = all(run);
  const checked = assumptions.some((a) => a.result === 'seen');
  return {
    version: 1,
    provider,
    date,
    checked,
    ...(checked ? {} : { reasonPl: 'żadna odpowiedź dostawcy nie zgadzała się z założeniami' }),
    host: new URL(base).host,
    cleanedUp: run.cleanedUp,
    assumptions,
    ...beside(run),
  };
}

const DECLARED: Readonly<Record<string, PluginCapabilities>> = {
  fakturownia: fakturowniaCapabilities,
  payu: payuCapabilities,
  baselinker: baselinkerCapabilities,
};

/** Every operation the connector implements: what it was seen to do, and the rest as not checked. */
function everyOperation(run: Run): ConnectorSeen[] {
  return (DECLARED[run.provider]?.resources ?? []).flatMap((r) =>
    OPERATIONS.flatMap((operation): ConnectorSeen[] =>
      r.operations[operation]?.implemented === true
        ? [
            run.ops?.get(`${r.resource}.${operation}`) ?? {
              resource: r.resource,
              operation,
              result: 'not_checked',
              on: 'nothing',
            },
          ]
        : [],
    ),
  );
}

const beside = (
  run: Run,
): Pick<ContractResult, 'remarksPl' | 'leftPl' | 'connector' | 'connectorSaid' | 'answers'> => ({
  ...(run.remarks.length > 0 ? { remarksPl: [...run.remarks] } : {}),
  ...(run.left.length > 0 ? { leftPl: [...run.left] } : {}),
  ...(run.ops === null ? {} : { connector: everyOperation(run) }),
  ...(run.said.length > 0 ? { connectorSaid: [...run.said] } : {}),
  ...(run.shapes.length > 0 ? { answers: [...run.shapes] } : {}),
});

/** 0: something was seen and nothing differs. 1: a difference, also in what the connector did, or a record was left. 2: nothing checked. */
export function contractExitCode(r: ContractResult): 0 | 1 | 2 {
  const differs = (rows: readonly { result: Seen }[] = []): boolean =>
    rows.some((a) => a.result === 'differs');
  const left = r.cleanedUp === false || (r.leftPl ?? []).length > 0;
  if (differs(r.assumptions) || differs(r.connector) || left) return 1;
  return r.checked ? 0 : 2;
}

/** What the command prints. Ids, three words and status numbers. */
export function contractSummaryPl(r: ContractResult): string {
  const count = (s: Seen): number => r.assumptions.filter((a) => a.result === s).length;
  const lines = [
    r.checked
      ? `${r.provider}: sprawdzono na ${r.host ?? '?'} (${r.date})`
      : `${r.provider}: NICZEGO NIE SPRAWDZONO. To nie jest wynik pozytywny. Powód: ${r.reasonPl ?? 'nieznany'}`,
    ...r.assumptions
      .filter((a) => a.result !== 'not_checked')
      .map(
        (a) =>
          `  ${a.result === 'seen' ? 'zgodne ' : 'INACZEJ'}  ${a.id}${a.note ? ` (${a.note})` : ''}`,
      ),
    `  zgodne: ${count('seen')}, inaczej niż zakładano: ${count('differs')}, niesprawdzone: ${count('not_checked')}`,
  ];
  if (r.connector !== undefined) {
    const name = (o: ConnectorSeen): string => `${o.resource}.${o.operation}`;
    lines.push('  sam program (jego łącznik) na tym koncie:');
    for (const o of r.connector.filter((x) => x.result !== 'not_checked'))
      lines.push(
        `    ${o.result === 'differs' ? 'INACZEJ        ' : o.on === 'record' ? 'na wpisie      ' : 'bez wpisu      '}${name(o)}${o.note ? ` (${o.note})` : ''}`,
      );
    const not = r.connector.filter((x) => x.result === 'not_checked').map(name);
    if (not.length > 0) lines.push(`    nieuruchomione: ${not.join(', ')}`);
  }
  if (r.connectorSaid !== undefined) {
    lines.push('  co odpowiedział sam program, wywołanie po wywołaniu:');
    for (const s of r.connectorSaid) lines.push(`    ${saidPl(s)}`);
  }
  if (r.answers !== undefined) {
    lines.push('  kształt odpowiedzi usługi na zapytania sprawdzenia (bez wartości):');
    for (const a of r.answers)
      lines.push(
        `    ${a.step}: ${a.request}: HTTP ${a.status}, ${
          a.kind === 'array'
            ? `lista, wierszy: ${a.rows ?? 0}`
            : a.kind === 'object'
              ? 'obiekt'
              : a.kind === 'none'
                ? 'bez treści'
                : 'inna treść'
        }${
          a.ours === undefined
            ? ''
            : a.ours.present
              ? `; wymyślony wpis jest na liście (external_id: ${a.ours.number ?? '?'}; email: ${a.ours.email ?? '?'})`
              : '; wymyślonego wpisu NIE MA na liście'
        }${a.keys === undefined ? '' : `; pola: ${a.keys.join(', ')}`}`,
      );
  }
  for (const remark of r.remarksPl ?? []) lines.push(`  uwaga: ${remark}`);
  for (const one of r.leftPl ?? []) lines.push(`  MOGŁO ZOSTAĆ U DOSTAWCY: ${one}`);
  if (r.cleanedUp === false)
    lines.push(
      `  UWAGA: rekord testowy mógł zostać u dostawcy. Poszukaj „${TEST_MARK}” w panelu i usuń go ręcznie`,
    );
  return lines.join('\n');
}
