import { createHash, randomUUID } from 'node:crypto';
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { stripeCapabilities } from '../capabilities/stripe.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SaasStep,
  type SubjectIdentity,
} from '../types.js';
import {
  ALL_HERS,
  askWhose,
  basisOf,
  decidedPl,
  emailForms,
  formsPl,
  idList,
  open,
  restOf,
  TEST_DATA,
  unlessForbidden,
  whoseOf,
  whyPl,
  type Whose,
  beyond,
  everyPlace,
  without,
  withoutRecord,
} from './shared.js';

/**
 * Stripe connector (https://docs.stripe.com/api).
 *
 * Erasure = anonymize the Customer object and detach stored payment
 * methods and tax IDs. The Customer is NOT deleted and invoices are never
 * modified: finalized invoices are immutable accounting records that must be
 * retained for tax purposes (they keep their own snapshot of the billing
 * details, which is the legally required part).
 *
 * The e-mail filter is case-sensitive (https://docs.stripe.com/api/customers/list) and guest
 * payments have no Customer object (https://docs.stripe.com/payments/checkout/guest-customers),
 * both checked 2026-12-15. So a search by e-mail never proves that everything was found; a search
 * by customer id finds that customer only. Checkout makes a new customer per purchase, so more of
 * them with the same e-mail are looked for, named and left alone: the address may be shared.
 *
 * Subscriptions, charges and PaymentIntents are read by customer and never changed
 * (https://docs.stripe.com/api/subscriptions/list, https://docs.stripe.com/api/charges/list, checked
 * 2026-12-17). An active subscription stops the run before the database: otherwise Stripe would go on
 * charging somebody the shop can no longer identify.
 */
export const stripeConfigSchema = z
  .object({
    type: z.literal('stripe'),
    ...baseEntrySchema,
    /** Secret reference for a secret key (sk_) or restricted key (rk_). */
    apiKey: secretRefSchema,
    identity: z
      .object({
        customerId: identityColumnSchema.optional(),
        email: identityColumnSchema.optional(),
        ...personColumns,
      })
      .strict()
      .refine(
        (i) => i.customerId !== undefined || i.email !== undefined,
        'map at least one of customerId or email',
      ),
    /** Live-mode keys are refused unless explicitly allowed. */
    allowLiveMode: z.boolean().default(false),
    /** Pin the API version (Stripe-Version header). */
    apiVersion: z.string().optional(),
    detachPaymentMethods: z.boolean().default(true),
    deleteTaxIds: z.boolean().default(true),
    apiBase: z.string().url().default('https://api.stripe.com'),
  })
  .strict();

export type StripeConfig = z.output<typeof stripeConfigSchema>;

const KEY_FORMAT = /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/;
const RETENTION_REASON =
  'faktur się nie zmienia: są zachowywane jako dokumenty księgowe; to decyzja osoby odpowiedzialnej';
const MAX_PAGES = 100;

interface StripeObject {
  id: string;
  deleted?: boolean;
  metadata?: Record<string, string>;
  email?: string | null;
  livemode?: boolean;
  /** Of a subscription. */
  status?: string;
  /** Of a charge. */
  payment_intent?: unknown;
}
/** `customer` of a row: the id, also when the object is expanded. */
const customerOf = (row: StripeObject): unknown => {
  const c = (row as { customer?: unknown }).customer;
  return typeof c === 'object' && c !== null ? (c as { id?: unknown }).id : c;
};

interface StripeList {
  data: StripeObject[];
  has_more: boolean;
}

/** What one look at Stripe says about the person. */
interface Found {
  /** The customers to erase. */
  targets: StripeObject[];
  deletedInStripe: boolean;
  /** More customers with the same e-mail. `null`: there was no address to look for. */
  others: number | null;
  /** With her address, and a person said earlier that they are somebody else's. */
  decided: number;
  /** Customers with the e-mail that may be somebody else's. Then `targets` is empty. */
  undecided: number;
  why?: Whose['why'];
  kinds?: Whose['kinds'];
  missing?: Whose['missing'];
}

/** What a result says about the records that hang on a customer. */
const OF_A_CUSTOMER = [
  ...['other_customer', 'payment_method', 'tax_id', 'invoice'],
  ...['subscription', 'payment', 'legacy_source'],
] as const;

/** Nothing is charged any more under these. Every other status, also an unknown one, is active. */
const ENDED: readonly unknown[] = ['canceled', 'incomplete_expired'];

/**
 * Stripe says this in the text of `resource_missing` when the id belongs to the other mode. The
 * sentence is not part of the documented API, so it can only stop a run, never allow one.
 */
const OTHER_MODE = /similar object exists in (live|test) mode/i;

/** Fields that are unset by the update. Stripe answers with the customer as it is afterwards. */
const CLEARED = ['name', 'email', 'phone', 'description', 'address', 'shipping'] as const;
/**
 * Two more fields with her name (https://docs.stripe.com/api/customers/object, read 2026-12-26). An
 * account on an older API version does not know them and would refuse the whole update, so they are
 * sent only when the customer that was read has them filled.
 */
const NEWER_NAMES = ['individual_name', 'business_name'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function stripeErrorCode(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  const err = body.error;
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as { code?: unknown; type?: unknown };
  return safeCode(e.code) ?? safeCode(e.type);
}

/**
 * Retries inside one run share a key, so Stripe applies the write once. `run` is random per run:
 * Stripe replays the stored answer of a key for a day, even an error, and a later run must really
 * write instead of receiving yesterday's answer.
 */
function idempotencyKey(run: string, ...parts: string[]): string {
  return `stonekeep-${createHash('sha256')
    .update([run, ...parts].join('\u0000'))
    .digest('hex')
    .slice(0, 40)}`;
}

const wrongModePl = (mode: string): string =>
  mode === 'test'
    ? 'Klucz Stripe jest testowy (sk_test), a klient zapisany przy tej osobie nie istnieje w danych testowych. ' +
      'Prawdziwe dane tej osoby w Stripe zostałyby nietknięte. ' +
      'Wpisz klucz produkcyjny (sk_live) i allowLiveMode: true w konfiguracji, a potem zrób próbę od nowa.'
    : 'Klucz Stripe i dane klienta są z różnych trybów (testowy i produkcyjny). ' +
      'To, co klucz pokazuje, nie dotyczy tej osoby, więc niczego nie zmieniono. ' +
      'Sprawdź, czy klucz i baza są z tego samego środowiska.';

class WrongMode extends StonekeepError {
  readonly messagePl = wrongModePl('mixed');
  constructor(connector: string) {
    super(
      'SAFETY',
      `${connector}: the key and the records are not of the same mode (test and live)`,
    );
  }
}

class StripeConnector implements SaasConnector {
  readonly type = 'stripe';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  private readonly config: StripeConfig;
  private readonly keyMode: string;
  readonly environment: 'live' | 'test';

  constructor(config: StripeConfig, apiKey: string, ctx: PluginContext) {
    this.config = config;
    this.name = config.name ?? 'stripe';
    this.environment = apiKey.includes('_live_') ? 'live' : 'test';
    this.keyMode = this.environment;
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
    const headers: Record<string, string> = { authorization: `Bearer ${apiKey}` };
    if (config.apiVersion) headers['stripe-version'] = config.apiVersion;
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase,
      auth: () => Promise.resolve(headers),
      errorCode: stripeErrorCode,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
      ...(ctx.http?.retry ? { retry: ctx.http.retry } : {}),
      ...(ctx.http?.sleep ? { sleep: ctx.http.sleep } : {}),
      ...(ctx.http?.random ? { random: ctx.http.random } : {}),
      ...(ctx.http?.timeoutMs !== undefined ? { timeoutMs: ctx.http.timeoutMs } : {}),
    });
  }

  async verifyCredentials(): Promise<void> {
    await this.http.request({ method: 'GET', path: '/v1/customers', query: { limit: 1 } });
  }

  /** Test data and live data can be behind one account id, so the mode of the key is part of it. */
  async account(): Promise<ProviderAccount> {
    const { body } = await this.http.request<
      | {
          id?: unknown;
          settings?: { dashboard?: { display_name?: unknown } | null } | null;
          business_profile?: { name?: unknown } | null;
        }
      | undefined
    >({ method: 'GET', path: '/v1/account' });
    const id = body?.id;
    if (typeof id !== 'string' || !/^acct_[A-Za-z0-9]{1,64}$/.test(id))
      throw new StonekeepError('IO', `${this.name}: GET /v1/account returned no account`);
    const name = [body?.settings?.dashboard?.display_name, body?.business_profile?.name].find(
      (n): n is string => typeof n === 'string' && n !== '',
    );
    return { id: `${id}/${this.keyMode}`, ...(name !== undefined ? { name } : {}) };
  }

  private unexpected(path: string): StonekeepError {
    return new StonekeepError(
      'IO',
      `${this.name}: GET ${path} returned an unexpected response (odpowiedź ma inny kształt niż w dokumentacji albo mówi o kimś innym: nie wiadomo, sprawdź ręcznie)`,
    );
  }

  /** `complete` is false when Stripe has more records than were read. */
  private async listPages(
    path: string,
    params: Record<string, string>,
    query: Record<string, string>,
  ): Promise<{ items: StripeObject[]; complete: boolean }> {
    /** The customer whose rows were asked for. */
    const owner =
      query['customer'] ?? (path.startsWith('/v1/customers/{id}/') ? params['id'] : undefined);
    const out: StripeObject[] = [];
    let startingAfter: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await this.http.request<Partial<StripeList> | undefined>({
        method: 'GET',
        path,
        params,
        query: { ...query, limit: 100, starting_after: startingAfter },
      });
      const body = r.body as
        (Partial<StripeList> & { object?: unknown; error?: unknown }) | undefined;
      // The documented list and nothing else: an answer that also carries `error` is not an empty list.
      if (
        body?.object !== 'list' ||
        'error' in body ||
        !Array.isArray(body.data) ||
        typeof body.has_more !== 'boolean'
      )
        throw this.unexpected(path);
      for (const one of body.data) {
        // A list asked for one customer that holds a row of another one says nothing about her.
        if (owner !== undefined && customerOf(one) !== owner) throw this.unexpected(path);
        out.push(one);
      }
      if (!body.has_more) return { items: out, complete: true };
      const last = body.data.at(-1);
      if (last === undefined) break;
      startingAfter = last.id;
    }
    return { items: out, complete: false };
  }

  /** Every record, or an error: acting on a part of the list would look like a finished job. */
  private async listAll(
    path: string,
    params: Record<string, string>,
    query: Record<string, string>,
  ): Promise<StripeObject[]> {
    const { items, complete } = await this.listPages(path, params, query);
    if (!complete)
      throw new StonekeepError(
        'IO',
        `${this.name}: GET ${path} returned an incomplete list (${items.length} records read)`,
      );
    return items;
  }

  /** The records are of the other mode than the key: whatever was found is not about this shop. */
  private checkMode(objects: readonly StripeObject[]): void {
    const live = this.keyMode === 'live';
    if (objects.some((o) => typeof o.livemode === 'boolean' && o.livemode !== live))
      throw new WrongMode(this.name);
  }

  private async getCustomer(id: string): Promise<StripeObject | undefined> {
    const r = await this.http.request<StripeObject | undefined>({
      method: 'GET',
      path: '/v1/customers/{id}',
      params: { id },
      allowStatus: [404],
    });
    if (r.status === 404 && stripeErrorCode(r.body) === 'resource_missing') {
      const error = (r.body as { error?: { message?: unknown } } | undefined)?.error;
      if (typeof error?.message === 'string' && OTHER_MODE.test(error.message))
        throw new WrongMode(this.name);
      return undefined;
    }
    // Only `resource_missing` means "no such customer"; a wrong address or API version also answers
    // 404. A 200 that is not this customer proves nothing either. Stop before any write.
    if (r.status === 404 || r.body?.id !== id)
      throw new StonekeepError(
        'IO',
        `${this.name}: GET /v1/customers/{id} returned an unexpected response`,
      );
    this.checkMode([r.body]);
    return r.body;
  }

  private async findCustomers(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const own = identity.customerId ? await this.getCustomer(identity.customerId) : undefined;
    const forms = emailForms(identity.email, own?.email);
    const byEmail = new Map<string, StripeObject>();
    const asked = new Set(forms.map((f) => f.toLowerCase()));
    for (const email of forms)
      for (const c of await this.listAll('/v1/customers', {}, { email })) {
        // The search is by the exact address. A customer with another address, or with none, was
        // not asked for: her name on it proves nothing, and it must never be changed.
        const address = (c as { email?: unknown }).email;
        if (typeof address !== 'string' || !asked.has(address.trim().toLowerCase()))
          throw this.unexpected('/v1/customers');
        if (c.deleted !== true) byEmail.set(c.id, c);
      }
    this.checkMode([...byEmail.values()]);

    const targets = new Map<string, StripeObject>();
    if (own && own.deleted !== true) targets.set(own.id, own);
    // A person said that these are the same person too. They must be among what was found, so that
    // a mistyped id cannot reach somebody else.
    const named = idList(identity.otherCustomerIds);
    for (const id of named.filter((n) => n !== ALL_HERS)) {
      const c = byEmail.get(id);
      if (!c && !targets.has(id))
        throw new StonekeepError(
          'SAFETY',
          `${this.name}: an id in otherCustomerIds is not a customer with the e-mail of this person`,
        );
      if (c) targets.set(id, c);
    }
    const found = whoseOf(
      [...byEmail].map(([id, c]) => {
        const { name, phone } = c as { name?: unknown; phone?: unknown };
        return { id, name: [name], phones: [phone] };
      }),
      identity,
      {
        linked: identity.customerId !== undefined,
        hers: [...targets.keys(), ...named.filter((n) => n === ALL_HERS)],
        others: idList(identity.notCustomerIds),
        said: named.length > 0,
      },
      known,
    );
    for (const id of found.hers) {
      const c = byEmail.get(id);
      if (c) targets.set(id, c);
    }
    for (const id of targets.keys())
      known?.picks(id, id === identity.customerId ? 'linked' : basisOf(found, id), 'anonymize');
    return {
      targets: [...targets.values()],
      deletedInStripe: own?.deleted === true,
      others: forms.length === 0 ? null : found.others,
      decided: found.decided,
      undecided: found.undecided,
      why: found.why,
      kinds: found.kinds,
      missing: found.missing,
    };
  }

  /** Subscriptions of one customer; undefined when the key may not read them. */
  private async subscriptions(
    customer: string,
  ): Promise<{ active: number; ended: number; complete: boolean } | undefined> {
    const list = await unlessForbidden(
      this.listPages('/v1/subscriptions', {}, { customer, status: 'all' }),
    );
    if (!list) return undefined;
    const ended = list.items.filter((x) => ENDED.includes(x.status)).length;
    return { active: list.items.length - ended, ended, complete: list.complete };
  }

  /**
   * Cards, bank accounts and sources saved the older way: the list that the customer object calls
   * `sources` (a documented list with `has_more` and its own `url`) and that Stripe's migration page
   * names as `GET /v1/customers/{id}/sources`. Undefined when the key may not read it.
   */
  private legacySources(
    customer: string,
  ): Promise<{ items: StripeObject[]; complete: boolean } | undefined> {
    return unlessForbidden(this.listPages('/v1/customers/{id}/sources', { id: customer }, {}));
  }

  /** Payments of one customer. A charge made by a PaymentIntent is the same payment. */
  private async payments(
    customer: string,
  ): Promise<{ count: number; complete: boolean } | undefined> {
    const intents = await unlessForbidden(this.listPages('/v1/payment_intents', {}, { customer }));
    const charges = await unlessForbidden(this.listPages('/v1/charges', {}, { customer }));
    if (!intents || !charges) return undefined;
    const alone = charges.items.filter(
      (c) => c.payment_intent === null || c.payment_intent === undefined,
    );
    return {
      count: intents.items.length + alone.length,
      complete: intents.complete && charges.complete,
    };
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    if (!identity.customerId && !identity.email) return [];
    let found: Found;
    try {
      found = await this.findCustomers(identity, known);
    } catch (error) {
      if (error instanceof WrongMode) return [{ code: 'wrong_mode', messagePl: error.messagePl }];
      throw error;
    }
    if (found.undecided > 0)
      return askWhose(
        { ...found, hers: [], others: 0 },
        {
          service: 'Stripe',
          record: 'klient',
          look: 'szukaj po adresie e-mail',
          connector: this.name,
          field: 'otherCustomerIds',
          not: 'notCustomerIds',
        },
      );
    // The row says that this customer exists. The test data does not have it.
    if (
      this.keyMode === 'test' &&
      identity.customerId &&
      found.targets.length === 0 &&
      !found.deletedInStripe
    )
      return [{ code: 'wrong_mode', messagePl: wrongModePl('test') }];
    let active = 0;
    for (const c of found.targets) active += (await this.subscriptions(c.id))?.active ?? 0;
    return active === 0
      ? []
      : [
          {
            code: 'active_subscription',
            messagePl:
              `Ta osoba ma w Stripe aktywne subskrypcje (${active}). ` +
              'Po usunięciu danych Stripe dalej pobierałby opłaty, a Ty nie wiedziałbyś już, od kogo. ' +
              'Zakończ subskrypcje w panelu Stripe (od razu, nie na koniec okresu), a potem uruchom usuwanie ponownie.',
          },
        ];
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    if (!identity.customerId && !identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          ...['customer', ...OF_A_CUSTOMER].map(without('no_identifier', dryRun)),
          beyond('guest_payment'),
          ...(this.keyMode === 'test' ? [TEST_DATA] : []),
        ],
        note: 'brak identyfikatora tej osoby w Stripe',
      };
    }
    const found = await this.findCustomers(identity, known);
    const { targets: customers, deletedInStripe } = found;
    const coverage: ResourceCoverage[] = [];
    if (found.undecided > 0)
      coverage.push(
        open(
          'customer',
          found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
          found.undecided,
        ),
      );
    else if (customers.length > 0 || identity.customerId)
      coverage.push(coverageOfFound('customer', customers.length, dryRun));
    if (!identity.customerId)
      coverage.push({
        resource: 'customer',
        state: 'unknown',
        reason: 'search_not_conclusive',
        count: null,
      });
    // With several candidates they are named above. Nobody was chosen, so there are no "others".
    if (found.undecided === 0)
      coverage.push(
        ...(found.others === null
          ? [open('other_customer', 'others_not_searched')]
          : restOf('other_customer', { others: found.others, decided: found.decided }, dryRun)),
      );
    coverage.push(beyond('guest_payment'));
    if (this.keyMode === 'test') coverage.push(TEST_DATA);
    // Stripe keeps the history of a deleted customer; its invoices were not looked at.
    if (deletedInStripe)
      coverage.push({ resource: 'invoice', state: 'unknown', reason: 'not_measured', count: null });
    if (customers.length === 0) {
      return {
        status: 'succeeded',
        steps: [],
        retained: [],
        // What hangs on a customer: nothing of it without one, and an open question while nobody
        // knows which customer she is.
        coverage: everyPlace(
          coverage,
          OF_A_CUSTOMER.map(
            found.undecided > 0
              ? without(
                  'undecided',
                  dryRun,
                  found.undecided > 1 ? 'several_records' : 'owner_not_confirmed',
                )
              : withoutRecord(coverage, 'customer', dryRun),
          ),
        ),
        note:
          found.undecided > 0
            ? `nie wiadomo, czy klient Stripe z tym adresem to ta osoba${whyPl(found)}; nikogo nie zmieniono${decidedPl(found.decided)}`
            : `nie ma takiego klienta w Stripe (usunięty wcześniej albo nigdy go nie było)${formsPl(identity.email)}${decidedPl(found.decided)}`,
      };
    }

    // Read everything first, so that an incomplete list stops the run before any write.
    let invoices = 0;
    let invoicesComplete = true;
    const subs = { active: 0, ended: 0, complete: true, readable: true };
    const paid = { count: 0, complete: true, readable: true };
    const old = { count: 0, complete: true, readable: true };
    const plans: { customer: StripeObject; pms: StripeObject[]; taxIds: StripeObject[] }[] = [];
    for (const customer of customers) {
      // Count retained invoices (read-only; invoices are never modified). An incomplete count does
      // not stop the erasure, but it is not reported as a count.
      const inv = await this.listPages('/v1/invoices', {}, { customer: customer.id });
      invoices += inv.items.length;
      invoicesComplete &&= inv.complete;
      const sub = await this.subscriptions(customer.id);
      subs.active += sub?.active ?? 0;
      subs.ended += sub?.ended ?? 0;
      subs.complete &&= sub?.complete ?? true;
      subs.readable &&= sub !== undefined;
      const pay = await this.payments(customer.id);
      paid.count += pay?.count ?? 0;
      paid.complete &&= pay?.complete ?? true;
      paid.readable &&= pay !== undefined;
      const src = await this.legacySources(customer.id);
      old.count += src?.items.length ?? 0;
      old.complete &&= src?.complete ?? true;
      old.readable &&= src !== undefined;
      const params = { id: customer.id };
      plans.push({
        customer,
        pms: this.config.detachPaymentMethods
          ? await this.listAll('/v1/customers/{id}/payment_methods', params, {})
          : [],
        taxIds: this.config.deleteTaxIds
          ? await this.listAll('/v1/customers/{id}/tax_ids', params, {})
          : [],
      });
    }
    const paymentMethods = plans.reduce((n, p) => n + p.pms.length, 0);
    const taxIds = plans.reduce((n, p) => n + p.taxIds.length, 0);

    // A record listed a moment ago that now answers 404 was not removed by us, so it is not
    // reported as done. The next run no longer finds it.
    const run = randomUUID();
    let pmsUnconfirmed = 0;
    let taxIdsUnconfirmed = 0;
    if (!dryRun) {
      for (const { customer, pms, taxIds: ids } of plans) {
        for (const pm of pms) {
          const r = await this.http.request({
            method: 'POST',
            path: '/v1/payment_methods/{id}/detach',
            params: { id: pm.id },
            headers: { 'idempotency-key': idempotencyKey(run, pm.id, 'detach') },
            idempotent: true,
            allowStatus: [404],
            // The payment method as it is now: attached to nobody.
            proves: ({ body }) => isRecord(body) && body.id === pm.id && body.customer === null,
          });
          if (r.status === 404) pmsUnconfirmed++;
        }
        for (const t of ids) {
          const r = await this.http.request({
            method: 'DELETE',
            path: '/v1/customers/{customer}/tax_ids/{id}',
            params: { customer: customer.id, id: t.id },
            allowStatus: [404],
            proves: ({ body }) => isRecord(body) && body.id === t.id && body.deleted === true,
          });
          if (r.status === 404) taxIdsUnconfirmed++;
        }
        // Empty string unsets a field in the Stripe API.
        const form: Record<string, string> = {
          name: '',
          email: '',
          phone: '',
          description: '',
          address: '',
          shipping: '',
          preferred_locales: '',
        };
        const more = NEWER_NAMES.filter((f) => {
          const value = (customer as unknown as Record<string, unknown>)[f];
          return typeof value === 'string' && value !== '';
        });
        for (const f of more) form[f] = '';
        for (const key of Object.keys(customer.metadata ?? {})) form[`metadata[${key}]`] = '';
        form['metadata[stonekeep_anonymized]'] = 'true';
        await this.http.request({
          method: 'POST',
          path: '/v1/customers/{id}',
          params: { id: customer.id },
          form,
          headers: {
            'idempotency-key': idempotencyKey(
              run,
              customer.id,
              'anonymize',
              Object.keys(form).sort().join(','),
            ),
          },
          idempotent: true,
          proves: ({ body }) =>
            isRecord(body) &&
            body.id === customer.id &&
            // A name field that the answer still shows was not emptied, whether we sent it or not.
            [...CLEARED, ...NEWER_NAMES].every(
              (f) => body[f] === undefined || body[f] === null || body[f] === '',
            ) &&
            CLEARED.every((f) => f in body),
        });
      }
    }

    const steps: SaasStep[] = [
      { action: 'anonymize', resource: 'customer', count: customers.length },
    ];
    if (this.config.detachPaymentMethods)
      steps.push({ action: 'detach', resource: 'payment_method', count: paymentMethods });
    if (this.config.deleteTaxIds)
      steps.push({ action: 'delete', resource: 'tax_id', count: taxIds });
    // Switched off in the config: kept on purpose and not counted.
    const kept = (resource: string): ResourceCoverage => ({
      resource,
      state: 'retained',
      reason: 'kept_by_rule',
      count: null,
    });
    const written = (resource: string, count: number, unconfirmed: number): ResourceCoverage[] => [
      ...(count > unconfirmed || unconfirmed === 0
        ? [coverageOfFound(resource, count - unconfirmed, dryRun)]
        : []),
      ...(unconfirmed > 0
        ? [{ resource, state: 'unknown', reason: 'not_measured', count: unconfirmed } as const]
        : []),
    ];
    coverage.push(
      ...(this.config.detachPaymentMethods
        ? written('payment_method', paymentMethods, pmsUnconfirmed).map((c) =>
            // Stripe cannot delete a payment method: detaching keeps it and its billing details.
            c.state === 'executed'
              ? ({ ...c, state: 'retained', reason: 'detached_only' } as const)
              : c,
          )
        : [kept('payment_method')]),
      ...(this.config.deleteTaxIds
        ? written('tax_id', taxIds, taxIdsUnconfirmed)
        : [kept('tax_id')]),
    );
    if (!invoicesComplete)
      coverage.push({ resource: 'invoice', state: 'unknown', reason: 'not_measured', count: null });
    else if (invoices === 0) coverage.push(coverageOfFound('invoice', 0, dryRun));
    else
      coverage.push({
        resource: 'invoice',
        state: 'retained',
        reason: 'kept_by_rule',
        count: invoices,
      });
    /** Read and never changed: history that stays, or what could not be read. */
    const history = (
      resource: string,
      count: number,
      { readable, complete }: { readable: boolean; complete: boolean },
    ): ResourceCoverage =>
      !readable
        ? open(resource, 'provider_no_access')
        : !complete
          ? { resource, state: 'unknown', reason: 'not_measured', count: null }
          : count === 0
            ? coverageOfFound(resource, 0, dryRun)
            : { resource, state: 'retained', reason: 'kept_by_rule', count };
    if (subs.active > 0)
      coverage.push(
        open('subscription', 'active_subscription', subs.complete ? subs.active : null),
      );
    if (subs.active === 0 || subs.ended > 0 || !subs.readable)
      coverage.push(history('subscription', subs.ended, subs));
    coverage.push(history('payment', paid.count, paid));
    // Cards, bank accounts and sources saved the older way stand in a list of their own. It is only
    // read: an empty one is "nothing there", anything else is a step for a person with the number,
    // and a list the key may not read stays a place nobody looked into.
    coverage.push(
      !old.readable
        ? beyond('legacy_source')
        : old.complete && old.count === 0
          ? coverageOfFound('legacy_source', 0, dryRun)
          : {
              resource: 'legacy_source',
              state: 'manual_required',
              reason: 'erase_not_proven',
              count: old.complete ? old.count : null,
            },
    );
    const keptRecords = (resource: string, count: number, reason: string) =>
      count > 0 ? [{ resource, count, reason }] : [];
    return {
      status: 'succeeded',
      steps,
      retained: [
        {
          resource: 'invoice',
          count: invoices,
          ...(invoicesComplete ? {} : { countKnown: false }),
          reason: RETENTION_REASON,
        },
        ...keptRecords('payment', paid.count, 'płatności są tylko liczone i się ich nie zmienia'),
        ...keptRecords(
          'subscription',
          subs.active + subs.ended,
          'subskrypcje są tylko liczone; Stonekeep nie kończy ich za sklep',
        ),
      ],
      coverage,
    };
  }
}

export const stripePlugin: SaasPlugin<StripeConfig> = {
  type: 'stripe',
  description:
    'Stripe: anonymize the customer, detach payment methods and tax IDs, retain invoices',
  configSchema: stripeConfigSchema,
  capabilities: stripeCapabilities,
  async create(config, ctx) {
    const key = await ctx.secrets.resolve(config.apiKey);
    const value = key.reveal();
    if (!KEY_FORMAT.test(value)) {
      throw new StonekeepError(
        'CONFIG',
        `${key.ref} is not a Stripe secret or restricted key (expected sk_… or rk_…)`,
      );
    }
    if (value.includes('_live_') && !config.allowLiveMode) {
      throw new StonekeepError(
        'CONFIG',
        `${key.ref} is a live-mode key; set allowLiveMode: true to use it`,
      );
    }
    return new StripeConnector(config, value, ctx);
  },
};
