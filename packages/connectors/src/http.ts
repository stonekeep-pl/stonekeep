/**
 * Minimal resilient HTTP client for SaaS APIs.
 *
 * - Retries HTTP 429 with exponential backoff + full jitter, honouring
 *   `Retry-After` (seconds or HTTP date) and `X-RateLimit-Reset` (epoch seconds).
 * - Retries 5xx / network errors and cut answers only for idempotent requests.
 * - Says whether a failed write may have been carried out (`HttpError.outcome`).
 * - Logs path *templates* (`/v1/customers/{id}`), never concrete ids, query
 *   strings, headers or bodies.
 * - Errors carry status and a vendor error code only, never response text,
 *   which can echo personal data.
 * - Never follows a redirect: it would carry the key, or the data of a person, to another host.
 * - Stops reading an answer that is larger than any real one (`MAX_ANSWER_BYTES`).
 * - A 2xx answer to a write counts only when it proves the change (`HttpRequest.proves`).
 */

export interface RetryPolicy {
  /** Total attempts including the first one. */
  maxAttempts: number;
  baseDelayMs: number;
  /** Longest single wait. A server asking for longer makes the request fail. */
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 5, baseDelayMs: 500, maxDelayMs: 30_000 };

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface HttpRequest {
  method: HttpMethod;
  /** Path template; `{name}` placeholders are filled from `params` (URL-encoded). */
  path: string;
  params?: Record<string, string>;
  query?: Record<string, string | number | undefined>;
  /** application/x-www-form-urlencoded body (Stripe style). */
  form?: Record<string, string>;
  json?: unknown;
  headers?: Record<string, string>;
  /** Safe to retry on 5xx/network errors. Defaults to true for GET and DELETE. */
  idempotent?: boolean;
  /** Statuses returned to the caller instead of thrown (e.g. 404). */
  allowStatus?: readonly number[];
  /** Skip the auth hook (used for the OAuth token request itself). */
  noAuth?: boolean;
  /**
   * This request only reads, although it is not a GET: the provider has one address and one method
   * for everything. It is then treated as a read: repeated like one, and a failure says nothing
   * about a change. Never set it for a call that can change anything.
   */
  readsOnly?: boolean;
  /**
   * For a write: whether this 2xx answer is the one the provider documents for a change that was
   * made. Anything else, such as a login page or an error in a 200, ends as `outcome: unknown`.
   * Without it only an answer with no body, or a JSON object without an error, is accepted.
   */
  proves?: (answer: { status: number; body: unknown }) => boolean;
}

export interface HttpResponse<T> {
  status: number;
  body: T;
  attempts: number;
  /** The `Link` header of the answer, for a provider that pages with it. Never logged. */
  link?: string;
}

export interface HttpEvent {
  type: 'http';
  connector: string;
  method: HttpMethod;
  /** Template only, e.g. `/api/v2/users/{id}`. */
  path: string;
  status: number | 'network-error';
  attempt: number;
  retryInMs?: number;
}

export type HttpLogger = (event: HttpEvent) => void;

/**
 * What is known about a write that failed. `unknown`: it may have been carried out, because the
 * answer was lost, cut or a server error. `not_done`: the server refused the only attempt.
 */
export type WriteOutcome = 'unknown' | 'not_done';

export class HttpError extends Error {
  /** Missing for reads: they change nothing. */
  readonly outcome: WriteOutcome | undefined;
  readonly connector: string;
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly attempts: number;
  readonly operation: string;

  constructor(opts: {
    connector: string;
    operation: string;
    status?: number;
    code?: string;
    attempts: number;
    reason?: string;
    outcome?: WriteOutcome | undefined;
  }) {
    const what =
      opts.status !== undefined ? `HTTP ${opts.status}` : (opts.reason ?? 'network error');
    super(
      `${opts.connector}: ${opts.operation} failed with ${what}${opts.code ? ` (${opts.code})` : ''}` +
        (opts.attempts > 1 ? ` after ${opts.attempts} attempts` : ''),
    );
    this.name = 'HttpError';
    this.connector = opts.connector;
    this.status = opts.status;
    this.code = opts.code;
    this.attempts = opts.attempts;
    this.outcome = opts.outcome;
    this.operation = opts.operation;
  }
}

export interface HttpClientOptions {
  connector: string;
  baseUrl: string;
  /** Returns auth headers; called per attempt so refreshed tokens are used. */
  auth?: () => Promise<Record<string, string>>;
  /** Called once on 401; return true to retry with fresh credentials. */
  onUnauthorized?: () => Promise<boolean>;
  /** Extract a vendor error code from a JSON error body. */
  errorCode?: (body: unknown) => string | undefined;
  retry?: Partial<RetryPolicy>;
  timeoutMs?: number;
  /** Default `MAX_ANSWER_BYTES`. */
  maxAnswerBytes?: number;
  logger?: HttpLogger;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

/**
 * The longest list we ask for has 100 records. A service that sends more than this is broken, or is not
 * the service: without a limit it could fill the memory of the computer that runs the request.
 */
export const MAX_ANSWER_BYTES = 10 * 1024 * 1024;

/** The text of an answer, or undefined as soon as it is longer than the limit. Counted as unpacked. */
async function textWithin(response: Response, limit: number): Promise<string | undefined> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = (await reader.read()) as { done: boolean; value?: Uint8Array };
    if (done) return text + decoder.decode();
    size += value?.byteLength ?? 0;
    if (size > limit) {
      // closes the connection; how that ends says nothing new
      reader.cancel().catch(() => undefined);
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** Only accept short machine codes from vendor bodies, never free text. */
export function safeCode(value: unknown): string | undefined {
  return typeof value === 'string' && SAFE_CODE.test(value) ? value : undefined;
}

/** An id or a key in the shape the providers use, e.g. `cus_N1a2b3`, `sk_live_…`, a long number. */
const LOOKS_LIKE_ID = /\d{5,}|^[a-z]{2,6}_(?:test_|live_)?(?=[A-Za-z0-9]*[A-Z0-9])[A-Za-z0-9]+$/;

/** Everything this request sent that could name somebody or open something. */
function sentValues(req: HttpRequest, headers: Record<string, string>, body?: string): string[] {
  const leaves = (v: unknown): string[] =>
    typeof v === 'object' && v !== null
      ? Object.values(v).flatMap(leaves)
      : typeof v === 'string' || typeof v === 'number'
        ? [String(v)]
        : [];
  return [
    ...leaves(req.params),
    ...leaves(req.query),
    ...leaves(req.form),
    ...leaves(req.json),
    ...Object.entries(headers).flatMap(([name, v]) =>
      ['accept', 'content-type'].includes(name) ? [] : v.split(' '),
    ),
    ...(body !== undefined ? [body] : []),
  ].filter((v) => v.length >= 4);
}

/** A provider can put the id of the person into the field for its error code. */
function harmlessCode(code: string | undefined, sent: readonly string[]): string | undefined {
  if (code === undefined || LOOKS_LIKE_ID.test(code)) return undefined;
  const low = code.toLowerCase();
  return sent.some((v) => low.includes(v.toLowerCase())) ? undefined : code;
}

const isRedirect = (error: unknown): boolean =>
  error instanceof Error &&
  [error.message, error.cause instanceof Error ? error.cause.message : ''].some((m) =>
    /unexpected redirect/i.test(m),
  );

/** For a write whose plugin does not say how success looks. */
const provesByDefault = ({ status, body }: { status: number; body: unknown }): boolean =>
  status === 204 ||
  (typeof body === 'object' && body !== null && !('error' in body) && !('errors' in body));

/** Milliseconds to wait as requested by the server, if any. */
export function retryAfterMs(headers: Headers, now: number): number | undefined {
  const retryAfter = headers.get('retry-after');
  if (retryAfter !== null) {
    if (/^\d+(\.\d+)?$/.test(retryAfter.trim())) return Math.round(Number(retryAfter) * 1000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - now);
  }
  const reset = headers.get('x-ratelimit-reset');
  // GetResponse writes "432 seconds".
  const digits = /^(\d+)(?: seconds?)?$/.exec(reset?.trim() ?? '')?.[1];
  if (digits !== undefined) {
    const n = Number(digits);
    // Epoch seconds (Auth0, GitHub) vs. "seconds from now" (some APIs).
    return n > 1_000_000_000 ? Math.max(0, n * 1000 - now) : n * 1000;
  }
  return undefined;
}

/** Exponential backoff with full jitter: random(0, min(max, base * 2^(attempt-1))). */
export function backoffMs(attempt: number, policy: RetryPolicy, random: () => number): number {
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  return Math.round(random() * ceiling);
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class HttpClient {
  private readonly opts: HttpClientOptions;
  private readonly policy: RetryPolicy;

  constructor(options: HttpClientOptions) {
    this.opts = options;
    this.policy = { ...DEFAULT_RETRY, ...options.retry };
  }

  private url(req: HttpRequest): string {
    const path = req.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const v = req.params?.[name];
      if (v === undefined) throw new Error(`missing path parameter ${name}`);
      return encodeURIComponent(v);
    });
    const url = new URL(path, this.opts.baseUrl);
    for (const [k, v] of Object.entries(req.query ?? {}))
      if (v !== undefined) url.searchParams.set(k, String(v));
    return url.toString();
  }

  async request<T = unknown>(req: HttpRequest): Promise<HttpResponse<T>> {
    const { connector } = this.opts;
    const operation = `${req.method} ${req.path}`;
    const sleep = this.opts.sleep ?? defaultSleep;
    const random = this.opts.random ?? Math.random;
    const now = this.opts.now ?? Date.now;
    const idempotent =
      req.idempotent ?? (req.method === 'GET' || req.method === 'DELETE' || req.readsOnly === true);
    const log = this.opts.logger ?? (() => undefined);
    const limit = this.opts.maxAnswerBytes ?? MAX_ANSWER_BYTES;
    let reauthorized = false;
    const write = req.method !== 'GET' && req.noAuth !== true && req.readsOnly !== true;
    /** Once an attempt may have been carried out, a later refusal proves nothing about it. */
    let mayBeDone = false;

    for (let attempt = 1; ; attempt++) {
      const headers: Record<string, string> = { accept: 'application/json', ...req.headers };
      if (!req.noAuth && this.opts.auth) Object.assign(headers, await this.opts.auth());
      let body: string | undefined;
      if (req.form) {
        headers['content-type'] = 'application/x-www-form-urlencoded';
        body = new URLSearchParams(req.form).toString();
      } else if (req.json !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(req.json);
      }

      let response: Response;
      let text: string;
      try {
        response = await fetch(this.url(req), {
          method: req.method,
          headers,
          ...(body !== undefined ? { body } : {}),
          redirect: 'error',
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 30_000),
        });
        // The answer can also break off here, after the server has acted.
        const read = response.status === 204 ? '' : await textWithin(response, limit);
        if (read === undefined) {
          log({
            type: 'http',
            connector,
            method: req.method,
            path: req.path,
            status: response.status,
            attempt,
          });
          throw new HttpError({
            connector,
            operation,
            attempts: attempt,
            reason: `an answer of more than ${Math.round(limit / 1024 / 1024)} MB, which was not read to its end`,
            code: 'answer_too_large',
            // the server may have made the change before it began to answer
            ...(write ? { outcome: 'unknown' } : {}),
          });
        }
        text = read;
      } catch (error) {
        if (error instanceof HttpError) throw error;
        mayBeDone = write;
        const redirected = isRedirect(error);
        const canRetry = idempotent && !redirected && attempt < this.policy.maxAttempts;
        const wait = canRetry ? backoffMs(attempt, this.policy, random) : undefined;
        log({
          type: 'http',
          connector,
          method: req.method,
          path: req.path,
          status: 'network-error',
          attempt,
          ...(wait !== undefined ? { retryInMs: wait } : {}),
        });
        if (wait === undefined)
          throw new HttpError({
            connector,
            operation,
            attempts: attempt,
            reason: redirected ? 'a redirect, which is never followed' : 'network error',
            ...(redirected ? { code: 'redirect_refused' } : {}),
            ...(write ? { outcome: 'unknown' } : {}),
          });
        await sleep(wait);
        continue;
      }

      const status = response.status;
      if (status >= 500) mayBeDone = write;
      let parsed: unknown = undefined;
      let readable = true;
      if (text.length > 0) {
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          readable = false; // non-JSON bodies are discarded, never surfaced
        }
      }

      const ok = status >= 200 && status < 300;
      if (ok || req.allowStatus?.includes(status)) {
        log({ type: 'http', connector, method: req.method, path: req.path, status, attempt });
        // A login page or an error in a 200 says nothing about the record. Not repeated: a write may
        // have been carried out all the same.
        const understood =
          readable && (!write || (req.proves ?? provesByDefault)({ status, body: parsed }));
        if (ok && !understood)
          throw new HttpError({
            connector,
            operation,
            status,
            attempts: attempt,
            code: write ? 'change_not_proved' : 'answer_not_understood',
            ...(write ? { outcome: 'unknown' } : {}),
          });
        const link = response.headers.get('link');
        return {
          status,
          body: parsed as T,
          attempts: attempt,
          ...(link === null ? {} : { link }),
        };
      }

      if (
        status === 401 &&
        !reauthorized &&
        this.opts.onUnauthorized &&
        (await this.opts.onUnauthorized())
      ) {
        reauthorized = true;
        log({
          type: 'http',
          connector,
          method: req.method,
          path: req.path,
          status,
          attempt,
          retryInMs: 0,
        });
        continue;
      }

      const retryable = status === 429 || (idempotent && status >= 500);
      let wait: number | undefined;
      if (retryable && attempt < this.policy.maxAttempts) {
        const requested = status === 429 ? retryAfterMs(response.headers, now()) : undefined;
        wait = requested ?? backoffMs(attempt, this.policy, random);
        if (wait > this.policy.maxDelayMs) wait = undefined; // server wants longer than we may wait
      }
      log({
        type: 'http',
        connector,
        method: req.method,
        path: req.path,
        status,
        attempt,
        ...(wait !== undefined ? { retryInMs: wait } : {}),
      });
      if (wait === undefined) {
        // Defence in depth: whatever a plugin extracts, only short machine codes pass.
        const code =
          harmlessCode(safeCode(this.opts.errorCode?.(parsed)), sentValues(req, headers, body)) ??
          (status === 429 ? 'rate_limited' : undefined);
        throw new HttpError({
          connector,
          operation,
          status,
          attempts: attempt,
          ...(code !== undefined ? { code } : {}),
          ...(write ? { outcome: mayBeDone ? 'unknown' : 'not_done' } : {}),
        });
      }
      await sleep(wait);
    }
  }
}
