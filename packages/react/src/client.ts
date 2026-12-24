/**
 * Transport for the generic consent endpoint.
 *
 *   GET  {endpoint}  -> { purposes: { [id]: { granted, since } }, policyVersion? }
 *   POST {endpoint}  <- { purpose, action: 'granted' | 'withdrawn', policyVersion?, source }
 *
 * The subject is never put in the URL or body: the backend identifies the
 * caller from its session (cookie / Authorization header). A logged-out visitor
 * (`anonymousId`) gets a random id, sent as a header, but only with the first
 * consent: until then there is nothing to prove, so nothing that recognises the
 * visitor is stored or sent. A refusal is kept in the browser alone.
 */

export interface PurposeConsent {
  granted: boolean;
  since?: string;
  /** Version this decision was made under. Without it the one of the whole answer counts. */
  policyVersion?: string;
}

export interface ConsentState {
  purposes: Record<string, PurposeConsent>;
  policyVersion?: string;
}

export interface ConsentClientOptions {
  endpoint: string;
  /** Extra headers, e.g. `{ authorization: 'Bearer …' }`. */
  headers?: Record<string, string> | (() => Record<string, string>);
  /** Send cookies (default `same-origin`). */
  credentials?: RequestCredentials;
  /**
   * For logged-out visitors: recognise them by a random id in localStorage, made when they first
   * consent to something. Leave it off for a visitor the backend knows by a session.
   */
  anonymousId?: boolean;
  /** Storage key for the anonymous id. */
  storageKey?: string;
  fetch?: typeof fetch;
}

export const ANONYMOUS_ID_HEADER = 'x-stonekeep-consent-id';
const DEFAULT_STORAGE_KEY = 'stonekeep.consentId';

export class ConsentRequestError extends Error {
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'ConsentRequestError';
    this.status = status;
  }
}

function randomId(): string {
  const c: Crypto | undefined = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Only what `randomId` makes: a short or made-up id would be shared by several visitors. */
const VISITOR_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{32})$/;

function storedVisitorId(storageKey: string): string | undefined {
  try {
    const id = globalThis.localStorage.getItem(storageKey);
    return id !== null && VISITOR_ID.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Get or create the anonymous visitor id. Returns undefined when storage is unavailable.
 * Creating it makes the visitor recognisable, so call this only when consent is being saved.
 */
export function anonymousVisitorId(storageKey = DEFAULT_STORAGE_KEY): string | undefined {
  const existing = storedVisitorId(storageKey);
  if (existing !== undefined) return existing;
  try {
    const id = randomId();
    globalThis.localStorage.setItem(storageKey, id);
    return id;
  } catch {
    return undefined;
  }
}

/** After this time the question is asked again and the note about the refusal is removed. */
const REFUSAL_DAYS = 180;

/** What a refusal leaves in the browser. It is the same for everybody who refused that day. */
interface Refusal {
  purposes: string[];
  /** A day, not a moment. */
  since: string;
  policyVersion?: string;
}

function readRefusal(key: string): Refusal | undefined {
  try {
    const raw = JSON.parse(globalThis.localStorage.getItem(key) ?? 'null') as unknown;
    if (typeof raw !== 'object' || raw === null) return undefined;
    const { purposes, since, policyVersion } = raw as Record<string, unknown>;
    if (!Array.isArray(purposes) || typeof since !== 'string') return undefined;
    const age = Date.now() - Date.parse(since);
    if (!(age < REFUSAL_DAYS * 86_400_000)) {
      globalThis.localStorage.removeItem(key);
      return undefined;
    }
    return {
      purposes: purposes.filter((p) => typeof p === 'string'),
      since,
      ...(typeof policyVersion === 'string' ? { policyVersion } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Whether it was stored. Without storage the refusal holds for this page and is asked for again. */
function writeRefusal(key: string, refusal: Refusal | undefined): boolean {
  try {
    if (refusal === undefined || refusal.purposes.length === 0)
      globalThis.localStorage.removeItem(key);
    else globalThis.localStorage.setItem(key, JSON.stringify(refusal));
    return true;
  } catch {
    return false;
  }
}

function isState(value: unknown): value is ConsentState {
  if (typeof value !== 'object' || value === null) return false;
  const purposes = (value as { purposes?: unknown }).purposes;
  return typeof purposes === 'object' && purposes !== null;
}

/** Only a real boolean is a decision. `"yes"`, `1` or `null` from a server is not. */
export function decisionOf(state: ConsentState, purpose: string): boolean | undefined {
  const granted: unknown = (state.purposes as Record<string, PurposeConsent | null | undefined>)[
    purpose
  ]?.granted;
  return typeof granted === 'boolean' ? granted : undefined;
}

export interface ConsentClient {
  load(): Promise<ConsentState>;
  record(
    purpose: string,
    action: 'granted' | 'withdrawn',
    meta: { policyVersion?: string; source: string },
  ): Promise<ConsentState | undefined>;
  /**
   * Called after a save that leaves nothing granted, with everything that is refused. The client for
   * anonymous visitors then keeps the refusal in the browser and forgets the id.
   */
  nothingGranted?(refused: readonly string[], meta: { policyVersion?: string }): void;
}

export function createConsentClient(options: ConsentClientOptions): ConsentClient {
  const doFetch =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const anonymous = options.anonymousId === true;
  const idKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const refusalKey = `${idKey}.refused`;
  /** Whether the backend knows this visitor without an id, by a session. Undefined: not asked yet. */
  let knownBySession: boolean | undefined;
  const headers = (id: string | undefined): Record<string, string> => {
    const extra =
      typeof options.headers === 'function' ? options.headers() : (options.headers ?? {});
    return {
      accept: 'application/json',
      ...extra,
      ...(id !== undefined ? { [ANONYMOUS_ID_HEADER]: id } : {}),
    };
  };
  const removeId = (): void => {
    try {
      globalThis.localStorage.removeItem(idKey);
    } catch {
      // without storage there is no id
    }
  };
  const request = async (init: RequestInit): Promise<unknown> => {
    let res: Response;
    try {
      res = await doFetch(options.endpoint, {
        credentials: options.credentials ?? 'same-origin',
        ...init,
      });
    } catch {
      throw new ConsentRequestError('Could not reach the consent service');
    }
    if (!res.ok)
      throw new ConsentRequestError(
        `Consent service responded with HTTP ${res.status}`,
        res.status,
      );
    if (res.status === 204) return undefined;
    try {
      return (await res.json()) as unknown;
    } catch {
      return undefined;
    }
  };

  return {
    async load() {
      const id = anonymous ? storedVisitorId(idKey) : undefined;
      const body = await request({ method: 'GET', headers: headers(id) });
      if (!isState(body))
        throw new ConsentRequestError('Consent service returned an unexpected response');
      if (!anonymous) return body;
      const decided = Object.keys(body.purposes).some((p) => decisionOf(body, p) !== undefined);
      knownBySession = id === undefined && decided;
      if (knownBySession) return body;
      // Version 0.9.0 made an id before any choice. Nothing is recorded under it, so it goes.
      if (id !== undefined && !decided) removeId();
      const refusal = readRefusal(refusalKey);
      if (refusal === undefined) return body;
      const { purposes, ...made } = refusal;
      return {
        ...body,
        purposes: {
          ...body.purposes,
          ...Object.fromEntries(purposes.map((p) => [p, { granted: false, ...made }])),
        },
      };
    },
    async record(purpose, action, meta) {
      let id: string | undefined;
      if (anonymous && knownBySession !== true) {
        id = action === 'granted' ? anonymousVisitorId(idKey) : storedVisitorId(idKey);
        // Nobody to withdraw for: this visitor never consented, and `nothingGranted` keeps the no.
        if (id === undefined && action === 'withdrawn' && knownBySession === false)
          return undefined;
      }
      const body = await request({
        method: 'POST',
        headers: { ...headers(id), 'content-type': 'application/json' },
        body: JSON.stringify({
          purpose,
          action,
          source: meta.source,
          ...(meta.policyVersion ? { policyVersion: meta.policyVersion } : {}),
        }),
      });
      if (anonymous && action === 'granted') {
        const refusal = readRefusal(refusalKey);
        if (refusal?.purposes.includes(purpose))
          writeRefusal(refusalKey, {
            ...refusal,
            purposes: refusal.purposes.filter((p) => p !== purpose),
          });
      }
      return isState(body) ? body : undefined;
    },
    nothingGranted(refused, meta) {
      if (!anonymous || knownBySession !== false) return;
      const stored = writeRefusal(refusalKey, {
        purposes: [...refused],
        since: new Date().toISOString().slice(0, 10),
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      });
      if (stored) removeId();
    },
  };
}
