import { StonekeepError } from '../errors.js';
import type { OrderRef, Reading } from './types.js';

/**
 * Exact-id read of ONE Allegro order (OpenAPI spec read 2026-12-15, version latest). The order
 * response has no seller field, so the seller is established first from the token's user: one
 * `GET /me` (scope `allegro:api:profile:read`), of which only `id` is kept, compared with the
 * expected seller; a mismatch or any other shape stops before the order is read. Then exactly one
 * `GET /order/checkout-forms/{id}` (scope `allegro:api:orders:read`).
 *
 * Deliberately small: one method, one path, no list, no event journal, no write. The transport is
 * injected, so nothing here opens a connection on its own. Everything personal in the response
 * (names, addresses, phones, e-mail) is dropped at once; only identifiers, status and flags leave.
 * Tested only against a fake API: a mock never shows how the real one answers.
 */
export const ALLEGRO_ORDERS_READ_SCOPE = 'allegro:api:orders:read';
export const ALLEGRO_PROFILE_READ_SCOPE = 'allegro:api:profile:read';
export const ALLEGRO_ADAPTER_NOTE_PL = 'sprawdzone tylko na atrapie API';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const TOKEN = /^[A-Z][A-Z0-9_]{0,39}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_LINE_ITEMS = 200;
const MASK_DOMAIN = '@allegromail.pl';

export interface AllegroTransportResponse {
  status: number;
  json(): Promise<unknown>;
  /** Final URL and redirect flag, as `fetch` reports them; checked when present. */
  url?: string;
  redirected?: boolean;
}
/** Shaped like `fetch`, so `fetch` itself fits; tests pass a fake. Only GET is ever requested. */
export type AllegroTransport = (
  url: string,
  init: {
    method: 'GET';
    headers: Record<string, string>;
    /** Never follow a redirect: the token must not leave the official host. */
    redirect: 'error';
    signal: AbortSignal;
  },
) => Promise<AllegroTransportResponse>;

/** A credential reference: the value is only available through `reveal()` and is never logged. */
export interface AllegroTokenRef {
  readonly ref: string;
  reveal(): string;
}

export interface AllegroReadOptions {
  /** Off unless set to true. */
  enabled?: boolean;
  /** Seller account whose orders we may read; anything else is another company's data. */
  expectedSellerId: string;
  token: AllegroTokenRef;
  transport: AllegroTransport;
  /** Official hosts only: https://api.allegro.pl or the sandbox. */
  baseUrl?: string;
  /** Per request, default 10 s. */
  timeoutMs?: number;
}

/** The hosts the API documentation names (production and sandbox). */
export const ALLEGRO_HOSTS: readonly string[] = [
  'https://api.allegro.pl',
  'https://api.allegro.pl.allegrosandbox.pl',
];

export type AllegroReadResult =
  | { outcome: 'disabled'; note: string }
  | { outcome: 'invalid_id'; note: string }
  | { outcome: 'found'; note: string; order: AllegroOrderMinimum }
  | { outcome: 'seller_mismatch'; note: string; sellerId: string }
  | {
      outcome:
        | 'not_found'
        | 'unauthorized'
        | 'forbidden'
        | 'rate_limited'
        | 'server_error'
        | 'unexpected_status'
        | 'transport_error'
        | 'timeout'
        | 'redirected'
        | 'seller_unverified'
        | 'unknown_shape';
      note: string;
      httpStatus?: number;
    };

/** All that leaves the adapter: identifiers, a status token and flags. No personal values. */
export interface AllegroOrderMinimum {
  id: string;
  sellerId: string;
  status: string;
  revision?: string;
  paymentId?: string;
  lineItemIds: string[];
  guest: boolean;
  emailMasked: boolean;
  invoiceRequired: boolean;
}

export interface AllegroOrderReader {
  readonly enabled: boolean;
  readOrder(id: string): Promise<AllegroReadResult>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const idOf = (v: unknown): string | undefined =>
  typeof v === 'string' && SAFE_ID.test(v) ? v : undefined;

/** Pull the minimum out of a response; undefined for any shape we do not recognise. */
function extract(body: unknown, id: string, sellerId: string): AllegroOrderMinimum | undefined {
  if (!isObj(body)) return undefined;
  const got = idOf(own(body, 'id'));
  const status = own(body, 'status');
  if (got !== id || typeof status !== 'string' || !TOKEN.test(status)) return undefined;
  const items = own(body, 'lineItems');
  if (!Array.isArray(items) || items.length > MAX_LINE_ITEMS) return undefined;
  const lineItemIds: string[] = [];
  for (const item of items) {
    const li = isObj(item) ? idOf(own(item, 'id')) : undefined;
    if (li === undefined) return undefined;
    lineItemIds.push(li);
  }
  const buyer = own(body, 'buyer');
  if (!isObj(buyer)) return undefined;
  const email = own(buyer, 'email');
  const payment = own(body, 'payment');
  const invoice = own(body, 'invoice');
  const out: AllegroOrderMinimum = {
    id: got,
    sellerId,
    status,
    lineItemIds,
    // Read the flag only, never keep the address.
    guest: own(buyer, 'guest') === true,
    emailMasked: typeof email === 'string' && email.toLowerCase().endsWith(MASK_DOMAIN),
    invoiceRequired: isObj(invoice) && own(invoice, 'required') === true,
  };
  const paymentId = isObj(payment) ? idOf(own(payment, 'id')) : undefined;
  if (paymentId !== undefined) out.paymentId = paymentId;
  const revision = own(body, 'revision');
  if (typeof revision === 'string' && SAFE_ID.test(revision)) out.revision = revision;
  return out;
}

const result = (
  outcome: Exclude<
    AllegroReadResult['outcome'],
    'found' | 'seller_mismatch' | 'disabled' | 'invalid_id'
  >,
  httpStatus?: number,
): AllegroReadResult => ({
  outcome,
  note: ALLEGRO_ADAPTER_NOTE_PL,
  ...(httpStatus !== undefined ? { httpStatus } : {}),
});

/** A loop, not `/\/+$/`: that is quadratic on a long run of slashes followed by anything else. */
export function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}

export function createAllegroOrderReader(options: AllegroReadOptions): AllegroOrderReader {
  const enabled = options.enabled === true;
  const base = withoutTrailingSlashes(options.baseUrl ?? ALLEGRO_HOSTS[0] ?? '');
  if (!ALLEGRO_HOSTS.includes(base))
    throw new StonekeepError('CONFIG', 'Allegro base URL must be an official API host');
  const timeoutMs =
    options.timeoutMs !== undefined && options.timeoutMs > 0 ? options.timeoutMs : 10_000;
  return {
    enabled,
    async readOrder(id: string): Promise<AllegroReadResult> {
      const note = ALLEGRO_ADAPTER_NOTE_PL;
      if (!enabled) return { outcome: 'disabled', note };
      if (!UUID.test(id)) return { outcome: 'invalid_id', note };
      id = id.toLowerCase();
      // One GET helper: the only request this adapter ever makes.
      const get = async (
        path: string,
      ): Promise<{ failure?: AllegroReadResult; body?: unknown }> => {
        const url = `${base}${path}`;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        // The whole exchange, headers and body, runs under one timer.
        const work = (async (): Promise<{ failure?: AllegroReadResult; body?: unknown }> => {
          let response: AllegroTransportResponse | undefined;
          try {
            response = await options.transport(url, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${options.token.reveal()}`,
                Accept: 'application/vnd.allegro.public.v1+json',
              },
              redirect: 'error',
              signal: controller.signal,
            });
          } catch {
            // The error text may quote the request, which carries the token.
            return { failure: result('transport_error') };
          }
          if (!isObj(response) || typeof response.status !== 'number')
            return { failure: result('transport_error') };
          if (response.redirected === true || (response.url !== undefined && response.url !== url))
            return { failure: result('redirected', response.status) };
          const status = response.status;
          if (status === 404) return { failure: result('not_found', status) };
          if (status === 401) return { failure: result('unauthorized', status) };
          if (status === 403) return { failure: result('forbidden', status) };
          if (status === 429) return { failure: result('rate_limited', status) };
          if (status >= 500 && status <= 599) return { failure: result('server_error', status) };
          if (status !== 200) return { failure: result('unexpected_status', status) };
          try {
            return { body: await response.json() };
          } catch {
            return { failure: result('unknown_shape', status) };
          }
        })();
        const timeout = new Promise<'timeout'>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve('timeout');
          }, timeoutMs);
        });
        try {
          const got = await Promise.race([work, timeout]);
          return got === 'timeout' ? { failure: result('timeout') } : got;
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      };

      // 1. Whose token is this? Keep the id only; the rest of the profile is dropped unread.
      const me = await get('/me');
      // A 404 on /me says nothing about the order: the seller is simply not verified.
      if (me.failure?.outcome === 'not_found') return result('seller_unverified', 404);
      if (me.failure) return me.failure;
      const meBody = me.body;
      const sellerId = isObj(meBody) ? idOf(own(meBody, 'id')) : undefined;
      if (sellerId === undefined) return result('unknown_shape', 200);
      if (sellerId !== options.expectedSellerId)
        return { outcome: 'seller_mismatch', note, sellerId };

      // 2. Exactly one order.
      const res = await get(`/order/checkout-forms/${id}`);
      if (res.failure) return res.failure;
      const order = extract(res.body, id, sellerId);
      if (!order) return result('unknown_shape', 200);
      return { outcome: 'found', note, order };
    },
  };
}

/**
 * Turn a read into a planner reading. Only identifiers and a status token are passed on. Failures
 * become `unavailable` (never `not_found`), except a real 404, which is still no proof of absence.
 */
export function allegroReading(
  read: AllegroReadResult,
  ctx: { accountId: string; at: string; linkedTo?: OrderRef[] },
  requestedId: string,
): Reading {
  const base = { system: 'allegro' as const, accountId: ctx.accountId, at: ctx.at };
  if (read.outcome === 'found') {
    return {
      ...base,
      outcome: 'found',
      orders: [
        {
          ref: read.order.id,
          sellerAccountId: read.order.sellerId,
          status: read.order.status,
          emailMasked: read.order.emailMasked,
          ...(ctx.linkedTo ? { linkedTo: ctx.linkedTo } : {}),
        },
      ],
    };
  }
  if (read.outcome === 'seller_mismatch') {
    return {
      ...base,
      outcome: 'found',
      orders: [{ ref: requestedId, sellerAccountId: read.sellerId }],
    };
  }
  if (read.outcome === 'not_found') return { ...base, outcome: 'not_found', orders: [] };
  return { ...base, outcome: 'unavailable', reason: read.outcome, orders: [] };
}
