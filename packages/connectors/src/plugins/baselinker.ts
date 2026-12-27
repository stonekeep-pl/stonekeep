import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import { baselinkerCapabilities } from '../capabilities/baselinker.js';
import type { ResourceCoverage } from '../coverage.js';
import { HttpClient, HttpError, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
  type PluginContext,
  type ProviderCopy,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import {
  EndlessListError,
  decidedPl,
  emailForms,
  httpOptions,
  idList,
  LETTERS_PL,
  notConclusive,
  open,
  restOf,
  saysError,
  whose,
  whyPl,
  type Whose,
} from './shared.js';

/**
 * BaseLinker (Base) connector, https://api.baselinker.com/ (read 2026-12-26).
 *
 * This version only READS. It finds the orders with the address of a person and copies her data from
 * them. It erases nothing: the documentation does not say what deleting an order does (to its invoice,
 * its shipment, the copy at a marketplace), so the erasure is a manual step and the request stays open
 * until a person confirms it.
 *
 * The API has one address and one HTTP method for everything; what a call does is in its field
 * `method`. A token opens every method, the writing ones too: the documentation names no token that
 * can only read. So the methods this connector may send are the three in `BASELINKER_READ_METHODS`,
 * `call` takes no other name, and a test fails when the stand-in sees another one.
 *
 * One address can belong to several people, so it never decides alone (`whose`): the name has to fit,
 * or a person names the orders (`orderIds`, and `notOrderIds` for those of somebody else).
 *
 * What is not documented and therefore never read as "nothing there": how the address is compared,
 * whether `getOrdersByEmail` returns unconfirmed or archived orders, how many it returns at most, and
 * what the API answers above its limit of 100 requests a minute.
 */
export const BASELINKER_READ_METHODS = [
  'getOrderSources',
  'getOrdersByEmail',
  'getOrders',
] as const;
type ReadMethod = (typeof BASELINKER_READ_METHODS)[number];

export const baselinkerConfigSchema = z
  .object({
    type: z.literal('baselinker'),
    ...baseEntrySchema,
    /** Opens every method of the account, writing ones included. The connector sends reading ones only. */
    apiToken: secretRefSchema,
    identity: z.object({ email: identityColumnSchema, ...personColumns }).strict(),
    apiBase: z.string().url().optional(),
  })
  .strict();

export type BaselinkerConfig = z.output<typeof baselinkerConfigSchema>;

type Order = Record<string, unknown>;
type Found = Whose & { orders: Map<string, Order> };

/**
 * What stands in the error of a call that the provider answered with "ERROR". A part of the English
 * sentence of HttpError ("... failed with ..."), like "network error"; not a reason why data stays at the service.
 */
const REFUSAL = 'a refusal of the provider';
const PATH = '/connector.php';
/** "A maximum of 100 orders are returned at a time." */
const PAGE = 100;
/** One person has no 5000 orders. */
const MAX_PAGES = 50;
/** Orders read one by one. The API allows 100 requests a minute, and the pages count as well. */
const MAX_SINGLE = 40;

/** What of an order is her data, or says which order it is. Notes of the seller are not copied. */
const COPIED = [
  ...['order_id', 'shop_order_id', 'external_order_id', 'order_source', 'date_add'],
  ...['date_confirmed', 'user_login', 'email', 'phone', 'user_comments', 'currency'],
  ...['payment_method', 'delivery_method', 'delivery_price', 'delivery_fullname'],
  ...['delivery_company', 'delivery_address', 'delivery_postcode', 'delivery_city'],
  ...['delivery_state', 'delivery_country', 'delivery_country_code', 'delivery_point_id'],
  ...['delivery_point_name', 'delivery_point_address', 'delivery_point_postcode'],
  ...['delivery_point_city', 'invoice_fullname', 'invoice_company', 'invoice_nip'],
  ...['invoice_address', 'invoice_postcode', 'invoice_city', 'invoice_state'],
  ...['invoice_country', 'invoice_country_code', 'want_invoice'],
] as const;
const COPIED_OF_PRODUCT = ['name', 'sku', 'ean', 'attributes', 'price_brutto', 'quantity'] as const;

const pick = (from: Order, fields: readonly string[]): Order =>
  Object.fromEntries(fields.flatMap((f) => (f in from ? [[f, from[f]]] : [])));
const filled = (v: unknown): boolean => v !== undefined && v !== null && v !== '';
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

class BaselinkerConnector implements SaasConnector {
  readonly type = 'baselinker';
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;

  constructor(config: BaselinkerConfig, token: string, ctx: PluginContext) {
    this.name = config.name ?? 'baselinker';
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      config.identity,
    ));
    this.http = new HttpClient({
      connector: this.name,
      baseUrl: config.apiBase ?? 'https://api.baselinker.com',
      auth: () => Promise.resolve({ 'x-bltoken': token }),
      errorCode: (body) => safeCode(isObject(body) ? body.error_code : undefined),
      ...httpOptions(ctx),
    });
  }

  private unexpected(method: ReadMethod): StonekeepError {
    return new StonekeepError('IO', `${this.name}: ${method} returned an unexpected response`);
  }

  /** The only way out of this connector. It takes the name of a reading method and no other. */
  private async call(method: ReadMethod, parameters: Record<string, unknown>): Promise<Order> {
    const { body } = await this.http.request({
      method: 'POST',
      path: PATH,
      form: { method, parameters: JSON.stringify(parameters) },
      readsOnly: true,
    });
    if (!isObject(body)) throw this.unexpected(method);
    if (body.status === 'SUCCESS') {
      // "SUCCESS" beside an error is neither: an empty list of orders in it says nothing.
      if (saysError(body) || filled(body.error_code) || filled(body.error_message))
        throw this.unexpected(method);
      return body;
    }
    if (body.status !== 'ERROR') throw this.unexpected(method);
    // The codes are not documented, so none is read as "wrong token" or "too many requests": the
    // run stops and shows the code. The message of the provider can quote what was sent.
    const code = safeCode(body.error_code);
    throw new HttpError({
      connector: this.name,
      operation: method,
      attempts: 1,
      reason: REFUSAL,
      ...(code !== undefined ? { code } : {}),
    });
  }

  /** The sources of orders are shops and accounts: the check of the token reads nobody's order. */
  async verifyCredentials(): Promise<void> {
    const body = await this.call('getOrderSources', {});
    if (!isObject(body.sources)) throw this.unexpected('getOrderSources');
  }

  private ordersOf(body: Order, method: ReadMethod): Order[] {
    const list = body.orders;
    if (!Array.isArray(list)) throw this.unexpected(method);
    for (const o of list as unknown[])
      if (!isObject(o) || typeof o.order_id !== 'number') throw this.unexpected(method);
    return list as Order[];
  }

  /** Every order that carries exactly this address, however it was found. */
  private async read(email: string): Promise<Map<string, Order>> {
    const wanted = email.trim().toLowerCase();
    const full = new Map<string, Order>();
    const listed = new Set<string>();
    for (const form of emailForms(email)) {
      for (const o of this.ordersOf(
        await this.call('getOrdersByEmail', { email: form }),
        'getOrdersByEmail',
      ))
        listed.add(String(o.order_id));
      // Pages by the day of confirmation, as the documentation describes: after a full page, from
      // the last confirmation plus one second.
      let from: number | undefined;
      for (let page = 1; ; page++) {
        const orders = this.ordersOf(
          await this.call('getOrders', {
            filter_email: form,
            get_unconfirmed_orders: true,
            ...(from !== undefined ? { date_confirmed_from: from } : {}),
          }),
          'getOrders',
        );
        for (const o of orders) full.set(String(o.order_id), o);
        if (orders.length < PAGE) break;
        const dates = orders.map((o) => o.date_confirmed);
        if (!dates.every((d): d is number => typeof d === 'number'))
          throw this.unexpected('getOrders');
        const last = Math.max(...dates);
        // A full page from one second: the next page would begin after orders nobody has seen.
        if (page >= MAX_PAGES || dates.every((d) => d === last))
          throw new EndlessListError(
            'IO',
            `${this.name}: the list of orders cannot be read to its end (page ${page}). Nothing was changed there ` +
              '(listy zamówień nie da się przeczytać do końca, więc nie wiadomo, czy jest pełna; niczego tam nie zmieniono)',
          );
        from = last + 1;
      }
    }
    // What the search by address named and the pages did not bring, e.g. an order outside their range.
    const single = [...listed].filter((id) => !full.has(id));
    if (single.length > MAX_SINGLE)
      throw new EndlessListError(
        'IO',
        `${this.name}: ${single.length} orders would have to be read one by one, more than the limit of requests allows. Nothing was changed there ` +
          '(za dużo zamówień do odczytania pojedynczo przy limicie 100 zapytań na minutę; niczego tam nie zmieniono)',
      );
    for (const id of single) {
      const [order, ...more] = this.ordersOf(
        await this.call('getOrders', { order_id: Number(id), get_unconfirmed_orders: true }),
        'getOrders',
      );
      if (!order || more.length > 0 || String(order.order_id) !== id)
        throw this.unexpected('getOrders');
      full.set(id, order);
    }
    const hers = new Map<string, Order>();
    for (const [id, o] of full) {
      if (typeof o.email !== 'string') throw this.unexpected('getOrders');
      if (o.email.trim().toLowerCase() === wanted) hers.set(id, o);
    }
    return hers;
  }

  private async find(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const orders = identity.email ? await this.read(identity.email) : new Map<string, Order>();
    const found = whose(
      [...orders].map(([id, o]) => ({
        id,
        name: [o.delivery_fullname, o.invoice_fullname],
        phones: [o.phone],
      })),
      identity,
      { hers: idList(identity.orderIds), others: idList(identity.notOrderIds) },
      known,
    );
    return { ...found, orders };
  }

  async export(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy> {
    const found = await this.find(identity, known);
    const records = found.hers.map((id) => {
      const order = found.orders.get(id) ?? {};
      const products = Array.isArray(order.products)
        ? (order.products as unknown[]).filter(isObject).map((p) => pick(p, COPIED_OF_PRODUCT))
        : [];
      return { resource: 'order', data: { ...pick(order, COPIED), products } };
    });
    return {
      records,
      undecided: found.undecided,
      missingPl: [
        'zamówienia, których API mogło nie zwrócić: dokumentacja nie mówi, czy wyszukiwanie obejmuje zamówienia niepotwierdzone i archiwalne ani ile wyników zwraca',
        'zwroty, faktury i paragony do tych zamówień oraz karta klienta w CRM BaseLinkera',
        'uwagi sprzedawcy i pola dodatkowe zamówienia (mogą dotyczyć też innych osób, sprawdza je człowiek)',
        'kopie tych zamówień w serwisach sprzedażowych i u przewoźników, do których BaseLinker je przekazał',
        ...(found.others > 0
          ? [`zamówienia z tym adresem, których nie wskazano: ${found.others}`]
          : []),
      ],
    };
  }

  /** Reads and names the manual step. Sends nothing that changes anything, in a real run as in a dry one. */
  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    if (!identity.email) {
      return {
        status: 'skipped',
        steps: [],
        retained: [],
        coverage: [
          {
            resource: 'order',
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
        ],
        note: 'brak adresu e-mail tej osoby',
      };
    }
    const found = await this.find(identity, known);
    const { hers, undecided } = found;
    const coverage: ResourceCoverage[] = [];
    if (undecided > 0)
      coverage.push(
        open('order', undecided > 1 ? 'several_records' : 'owner_not_confirmed', undecided),
      );
    else {
      if (hers.length > 0)
        coverage.push({
          resource: 'order',
          state: 'manual_required',
          reason: 'not_supported_by_api',
          count: hers.length,
        });
      else coverage.push(notConclusive('order'));
      if (hers.length > 0 || found.others + found.decided > 0)
        for (const one of restOf('other_order', found, true, false)) coverage.push(one);
    }
    // Orders the search may not return, and what hangs on an order: nobody has looked.
    for (const resource of ['unlisted_order', 'order_attachment'])
      coverage.push({
        resource,
        state: 'unknown',
        reason: 'not_covered',
        count: null,
        cause: 'out_of_reach',
      });
    return {
      status: 'succeeded',
      steps: [],
      retained:
        hers.length > 0
          ? [
              {
                resource: 'order',
                count: hers.length,
                countKnown: true,
                reason:
                  'zamówienia zostają w BaseLinkerze: Stonekeep niczego tam nie usuwa, bo dokumentacja nie mówi, co usunięcie zamówienia robi z fakturą, przesyłką i kopią w serwisie sprzedażowym',
              },
            ]
          : [],
      coverage,
      note:
        undecided > 0
          ? `nie wiadomo, czy zamówienie z tym adresem należy do tej osoby${whyPl(found)}; wskaż jej zamówienia (orderIds)${decidedPl(found.decided)}`
          : hers.length > 0
            ? `krok ręczny: zamówienia tej osoby w BaseLinkerze (${hers.length}) usuwa albo zostawia człowiek; ich numery są w kopii danych (export --with-providers)${decidedPl(found.decided)}`
            : `nie znaleziono zamówień tej osoby w BaseLinkerze; ${LETTERS_PL}${decidedPl(found.decided)}`,
    };
  }
}

export const baselinkerPlugin: SaasPlugin<BaselinkerConfig> = {
  type: 'baselinker',
  description:
    'BaseLinker (PL): finds the orders with the address of a person and copies her data; erases nothing and names the manual step',
  configSchema: baselinkerConfigSchema,
  capabilities: baselinkerCapabilities,
  async create(config, ctx) {
    const token = await ctx.secrets.resolve(config.apiToken);
    return new BaselinkerConnector(config, token.reveal(), ctx);
  },
};
