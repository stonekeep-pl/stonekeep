/**
 * Transport for the generic consent endpoint.
 *
 *   GET  {endpoint}  -> { purposes: { [id]: { granted, since } }, policyVersion? }
 *   POST {endpoint}  <- { purpose, action: 'granted' | 'withdrawn', policyVersion?, source,
 *                         occurredAt, sequence }   (when the visitor decided, and the order of it)
 *                    -> the new state as for GET, or 204. Any other answer is no confirmation.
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
const UNEXPECTED = 'Consent service returned an unexpected response';
/** The state of a person: never from a cache of the browser. */
const cache = 'no-store';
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

/**
 * The last word of the visitor on one purpose under one id, and whether the backend has confirmed
 * it. All tabs share this list, so a late answer can be compared with a newer choice, and a no that
 * did not arrive is sent again from the next page. Kept only while the id is.
 */
interface Choice {
  id: string;
  purpose: string;
  granted: boolean;
  /** When the visitor decided, by the clock of this browser. */
  at: string;
  /** The order of the choices of all tabs: never smaller than an earlier one. */
  seq: number;
  source: string;
  policyVersion?: string;
  confirmed: boolean;
}

/** A grant at the backend counts as newer than a no only by more than this, for clocks that differ. */
const CLOCKS_DIFFER_MS = 5 * 60_000;

const isChoice = (c: unknown): c is Choice => {
  if (typeof c !== 'object' || c === null) return false;
  const x = c as Record<string, unknown>;
  return (
    typeof x.id === 'string' &&
    VISITOR_ID.test(x.id) &&
    typeof x.purpose === 'string' &&
    typeof x.granted === 'boolean' &&
    typeof x.at === 'string' &&
    !Number.isNaN(Date.parse(x.at)) &&
    Number.isSafeInteger(x.seq) &&
    typeof x.source === 'string' &&
    typeof x.confirmed === 'boolean'
  );
};

/** Raised for a decision that a newer one of the visitor has replaced: no error for anybody. */
export class ConsentSupersededError extends Error {
  constructor() {
    super('A newer choice of the visitor replaced this one');
    this.name = 'ConsentSupersededError';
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
  /**
   * Resolves with a state that shows the decision once the backend has confirmed it. Anything else,
   * also `undefined` or a state without this decision, counts as not saved.
   */
  record(
    purpose: string,
    action: 'granted' | 'withdrawn',
    meta: { policyVersion?: string; source: string },
  ): Promise<ConsentState | undefined>;
  /**
   * Called after a save that arrived, with every optional purpose. The client for anonymous visitors
   * uses it to forget the id when nothing is granted under it any more.
   */
  saved?(
    consents: Readonly<Record<string, boolean | undefined>>,
    meta: { policyVersion?: string; source: string },
  ): Promise<void>;
  /**
   * Purposes whose withdrawal is on its way: given in this browser and not confirmed yet, also on an
   * earlier page. They are not granted, whatever the backend says, until it confirms.
   */
  withdrawing?(): readonly string[];
  /** Tells when another tab changed something. Returns the function that ends it. */
  onChange?(listener: () => void): () => void;
}

const stateOf = (purpose: string, granted: boolean): ConsentState => ({
  purposes: { [purpose]: { granted } },
});

export function createConsentClient(options: ConsentClientOptions): ConsentClient {
  const doFetch =
    options.fetch ??
    ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const anonymous = options.anonymousId === true;
  const idKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const refusalKey = `${idKey}.refused`;
  const choicesKey = `${idKey}.choices`;
  /** The same list when the browser lets nothing be stored: it holds for this page. */
  let choicesHere: Choice[] = [];
  /** The id when the browser lets nothing be stored. Without it a withdrawal could not follow a consent. */
  let idHere: string | undefined;
  /** What the storage keeps for all tabs and the next pages; `undefined` when it keeps nothing. */
  const storedChoices = (): Choice[] | undefined => {
    try {
      const raw = globalThis.localStorage.getItem(choicesKey);
      if (raw === null) return undefined;
      const list = JSON.parse(raw) as unknown;
      return Array.isArray(list) ? list.filter(isChoice) : [];
    } catch {
      return undefined;
    }
  };
  const readChoices = (): Choice[] => storedChoices() ?? choicesHere;
  const writeChoices = (list: readonly Choice[]): void => {
    choicesHere = [];
    try {
      if (list.length === 0) globalThis.localStorage.removeItem(choicesKey);
      else globalThis.localStorage.setItem(choicesKey, JSON.stringify(list));
    } catch {
      choicesHere = [...list];
    }
  };
  const choiceOf = (id: string, purpose: string): Choice | undefined =>
    readChoices().find((c) => c.id === id && c.purpose === purpose);
  const putChoices = (changed: readonly Choice[]): void => {
    const same = (a: Choice, b: Choice): boolean => a.id === b.id && a.purpose === b.purpose;
    writeChoices([...readChoices().filter((c) => !changed.some((n) => same(c, n))), ...changed]);
  };
  const dropChoices = (match: (c: Choice) => boolean): void => {
    const list = readChoices();
    if (list.some(match)) writeChoices(list.filter((c) => !match(c)));
  };
  /** Later than every choice that any tab has made, also within one millisecond. */
  const nextSeq = (): number => Math.max(Date.now(), ...readChoices().map((c) => c.seq + 1));
  /** Choices of this page that the backend has been asked again for, once per page. */
  const resent = new Set<string>();
  /** Written and removed at once, only to wake the other tabs. Nothing stays in it. */
  const signalKey = `${idKey}.changed`;
  /**
   * Ids under which a consent of this page may stand: read from the storage or used to save one. A withdrawal goes to each of
   * them, also when the id has gone from the storage meanwhile.
   */
  const carriers = new Set<string>();
  /** What the backend confirmed to this page, per id. Newer than any answer that comes late. */
  const confirmed = new Map<string, Map<string, PurposeConsent>>();
  /** Counts what other tabs changed. */
  let elsewhere = 0;
  let listening = 0;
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
  /** The id in the storage, or the one of this page when nothing can be stored. */
  const currentId = (): string | undefined => storedVisitorId(idKey) ?? idHere;
  /** The id for a consent: the one there is, a new one in the storage, or one for this page. */
  const idForConsent = (): { id: string; made: boolean } => {
    const there = currentId();
    if (there !== undefined) return { id: there, made: false };
    const stored = anonymousVisitorId(idKey);
    if (stored !== undefined) return { id: stored, made: true };
    idHere = randomId();
    return { id: idHere, made: true };
  };
  const putId = (id: string): void => {
    try {
      globalThis.localStorage.setItem(idKey, id);
    } catch {
      idHere = id;
    }
  };
  const removeId = (id?: string): void => {
    if (id === undefined || idHere === id) idHere = undefined;
    try {
      if (id === undefined || globalThis.localStorage.getItem(idKey) === id)
        globalThis.localStorage.removeItem(idKey);
    } catch {
      // without storage there is no other id
    }
  };
  const signal = (): void => {
    try {
      globalThis.localStorage.setItem(signalKey, '1');
      globalThis.localStorage.removeItem(signalKey);
    } catch {
      // without storage there is nothing that two tabs share
    }
  };
  const request = async (init: RequestInit): Promise<{ status: number; body: unknown }> => {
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
    try {
      return { status: res.status, body: res.status === 204 ? undefined : await res.json() };
    } catch {
      return { status: res.status, body: undefined };
    }
  };

  /** Sends one decision. Resolves only when the backend says that it has it. */
  const send = async (
    id: string | undefined,
    purpose: string,
    granted: boolean,
    meta: { policyVersion?: string; source: string },
    order: { at: string; seq: number } = { at: new Date().toISOString(), seq: nextSeq() },
  ): Promise<ConsentState> => {
    const { status, body } = await request({
      method: 'POST',
      headers: { ...headers(id), 'content-type': 'application/json' },
      body: JSON.stringify({
        purpose,
        action: granted ? 'granted' : 'withdrawn',
        source: meta.source,
        ...(meta.policyVersion ? { policyVersion: meta.policyVersion } : {}),
        // A backend that orders by them never lets an earlier decision replace a later one.
        occurredAt: order.at,
        sequence: order.seq,
      }),
    });
    const state = isState(body) ? body : status === 204 ? stateOf(purpose, granted) : undefined;
    if (state === undefined || decisionOf(state, purpose) !== granted)
      throw new ConsentRequestError('Consent service did not confirm the decision', status);
    if (id !== undefined) {
      const known = confirmed.get(id) ?? new Map<string, PurposeConsent>();
      known.set(purpose, {
        granted,
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      });
      confirmed.set(id, known);
    }
    return state;
  };
  const metaOf = (c: Choice) => ({
    source: c.source,
    ...(c.policyVersion !== undefined ? { policyVersion: c.policyVersion } : {}),
  });
  /** Sends a choice of the list as it was made, and notes when the backend confirms it. */
  const sendChoice = async (c: Choice): Promise<ConsentState> => {
    const state = await send(c.id, c.purpose, c.granted, metaOf(c), c);
    const now = choiceOf(c.id, c.purpose);
    if (now?.seq === c.seq) putChoices([{ ...now, confirmed: true }]);
    return state;
  };

  /**
   * The last words of the visitor for this id, after an answer of the backend. A no stands, is not
   * granted and is sent again once per page, unless the backend shows it, shows a grant that is
   * clearly newer, or the id is another one. A grant only waits to be seen.
   */
  const settle = async (id: string, purposes: Record<string, PurposeConsent>): Promise<void> => {
    const all = readChoices();
    const kept: Choice[] = [];
    for (const c of all) {
      if (c.id !== id) continue; // another id: it says nothing about this one
      const decision = decisionOf({ purposes }, c.purpose);
      const since = purposes[c.purpose]?.since;
      const newer =
        decision === true &&
        since !== undefined &&
        Date.parse(since) > Date.parse(c.at) + CLOCKS_DIFFER_MS;
      if (c.granted) {
        kept.push(decision === true && !c.confirmed ? { ...c, confirmed: true } : c);
        continue;
      }
      if (newer) continue; // given later on another way: the no is over
      if (decision === false) kept.push({ ...c, confirmed: true });
      // A grant without a time, or within the clocks: in doubt the no stands. An absence proves nothing.
      else kept.push(decision === true ? { ...c, confirmed: false } : c);
    }
    if (JSON.stringify(kept) !== JSON.stringify(all)) writeChoices(kept);
    await Promise.all(
      kept
        .filter((c) => !c.granted && !c.confirmed)
        .map(async (c) => {
          const once = `${c.id} ${c.purpose} ${c.seq}`;
          if (resent.has(once)) return;
          resent.add(once);
          // A choice made meanwhile in another tab is newer: then this one is not sent.
          if (choiceOf(c.id, c.purpose)?.seq !== c.seq) return;
          try {
            await sendChoice(c);
            purposes[c.purpose] = {
              granted: false,
              ...(c.policyVersion !== undefined ? { policyVersion: c.policyVersion } : {}),
            };
          } catch {
            // it stays on its way; the settings say so
          }
        }),
    );
  };

  /**
   * After the answer to `mine`: when another tab has made a newer choice meanwhile, that one is the
   * visitor's last word. The backend may have applied `mine` after it, so the newer one goes again.
   */
  const afterAnswer = async (mine: Choice): Promise<void> => {
    const last = choiceOf(mine.id, mine.purpose);
    if (last === undefined || last.seq === mine.seq) return;
    if (last.seq > mine.seq) {
      await sendChoice(last).catch(() => undefined);
      throw new ConsentSupersededError();
    }
  };

  /** Every id that may hold a consent, the one in the storage first. */
  const idsInUse = (): string[] => {
    const stored = currentId();
    return [...new Set([...(stored !== undefined ? [stored] : []), ...carriers])];
  };

  return {
    async load() {
      if (!anonymous) {
        const { body } = await request({ method: 'GET', headers: headers(undefined), cache });
        if (!isState(body)) throw new ConsentRequestError(UNEXPECTED);
        return body;
      }
      let id = currentId();
      let answer = await request({ method: 'GET', headers: headers(id), cache });
      // Another tab may have made or removed the id meanwhile: then the answer is about nobody here.
      for (let again = 0; again < 2 && currentId() !== id; again++) {
        id = currentId();
        answer = await request({ method: 'GET', headers: headers(id), cache });
      }
      const { body } = answer;
      if (!isState(body)) throw new ConsentRequestError(UNEXPECTED);
      const decisions = Object.keys(body.purposes).map((p) => decisionOf(body, p));
      knownBySession = id === undefined && decisions.some((d) => d !== undefined);
      if (knownBySession) return body;
      // An answer that names no consent proves nothing: it can be older than the consent. So the id
      // stays, also one that 0.9.0 made before any choice.
      if (id !== undefined) carriers.add(id);
      const purposes = { ...body.purposes };
      const refusal = readRefusal(refusalKey);
      if (refusal !== undefined) {
        const { purposes: refused, ...made } = refusal;
        // The note is no withdrawal: a consent that the backend has stays visible.
        for (const p of refused)
          if (decisionOf(body, p) !== true) purposes[p] = { granted: false, ...made };
      }
      if (id !== undefined && listening > 0)
        for (const [p, decision] of confirmed.get(id) ?? []) purposes[p] = decision;
      if (id !== undefined) await settle(id, purposes);
      return { ...body, purposes };
    },

    withdrawing() {
      const id = anonymous ? currentId() : undefined;
      return id === undefined
        ? []
        : (storedChoices() ?? [])
            .filter((c) => c.id === id && !c.granted && !c.confirmed)
            .map((c) => c.purpose);
    },

    async record(purpose, action, meta) {
      const granted = action === 'granted';
      if (!anonymous || knownBySession === true) {
        const state = await send(undefined, purpose, granted, meta);
        signal();
        return state;
      }
      const at = new Date().toISOString();
      const seq = nextSeq();
      const choice = (id: string): Choice => ({
        id,
        purpose,
        granted,
        at,
        seq,
        source: meta.source,
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
        confirmed: false,
      });
      if (!granted) {
        const ids = idsInUse();
        // Nobody to withdraw for: the backend said that it knows no consent of this visitor, and no id
        // was ever used here. `saved` keeps the no.
        if (ids.length === 0 && knownBySession === false) return stateOf(purpose, false);
        // Kept before the request: the next page sends it again when the answer does not come.
        const mine = ids.map(choice);
        putChoices(mine);
        if (mine.length > 0) signal();
        const [state] = await Promise.all(
          ids.length === 0
            ? [send(undefined, purpose, false, meta, { at, seq })]
            : mine.map(async (c) => {
                const answer = await sendChoice(c).catch(async (error: unknown) => {
                  await afterAnswer(c);
                  throw error;
                });
                await afterAnswer(c);
                return answer;
              }),
        );
        signal();
        return state;
      }

      const { id, made } = idForConsent();
      // Before the request: when the answer is lost, the backend may have the consent.
      carriers.add(id);
      confirmed.get(id)?.delete(purpose);
      const mine = choice(id);
      putChoices([mine]);
      signal();
      let state: ConsentState;
      try {
        state = await sendChoice(mine);
      } catch (error) {
        await afterAnswer(mine);
        // The backend answered and kept nothing: an id made for this consent alone goes again.
        const answered = error instanceof ConsentRequestError && error.status !== undefined;
        const alone =
          made &&
          !confirmed.has(id) &&
          readChoices().every((c) => c.id !== id || (c.seq === mine.seq && !c.confirmed));
        if (answered && alone) {
          dropChoices((c) => c.id === id);
          carriers.delete(id);
          removeId(id);
        }
        throw error;
      }
      await afterAnswer(mine);
      // Another tab withdrew everything and removed the id while this consent was on its way.
      if (storedVisitorId(idKey) === undefined && idHere === undefined) putId(id);
      const refusal = readRefusal(refusalKey);
      if (refusal?.purposes.includes(purpose))
        writeRefusal(refusalKey, {
          ...refusal,
          purposes: refusal.purposes.filter((p) => p !== purpose),
        });
      signal();
      return state;
    },

    async saved(consents, meta) {
      if (!anonymous || knownBySession !== false) return;
      const all = Object.entries(consents);
      if (all.some(([, granted]) => granted === true)) return;
      const refused = all.filter(([, granted]) => granted === false).map(([p]) => p);
      const ids = idsInUse();
      if (ids.length > 0) {
        // Something undecided here may be granted there.
        if (refused.length < all.length) return;
        const before = elsewhere;
        try {
          // What this page has only read may be out of date, so each purpose is withdrawn by itself.
          for (const id of ids)
            await Promise.all(
              refused
                .filter((p) => confirmed.get(id)?.get(p)?.granted !== false)
                .map((p) => send(id, p, false, meta)),
            );
        } catch {
          return; // the id stays, and the next withdrawal tries again
        }
        if (before !== elsewhere) return;
      }
      const stored = currentId();
      if (stored !== undefined && !ids.includes(stored)) return; // made by another tab just now
      const kept = writeRefusal(refusalKey, {
        purposes: refused,
        since: new Date().toISOString().slice(0, 10),
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      });
      if (!kept) return;
      dropChoices((c) => ids.includes(c.id));
      removeId();
      carriers.clear();
      confirmed.clear();
      signal();
    },

    onChange(listener) {
      const heard = (e: StorageEvent): void => {
        // `null`: the whole storage was cleared. The end of a signal is no news.
        if (e.key !== null && ![idKey, refusalKey, choicesKey, signalKey].includes(e.key)) return;
        if (e.key === signalKey && e.newValue === null) return;
        elsewhere++;
        confirmed.clear();
        listener();
      };
      globalThis.addEventListener('storage', heard);
      listening++;
      return () => {
        globalThis.removeEventListener('storage', heard);
        listening--;
      };
    },
  };
}
