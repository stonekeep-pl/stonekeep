/**
 * Transport for the generic consent endpoint.
 *
 *   GET  {endpoint}  -> { purposes: { [id]: { granted, since } }, policyVersion? }
 *                       (`since` names the decision: the same text while the same one stands)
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
 * A grant as the backend itself described it. Two answers that show the same `since` show the same
 * grant; a later `since` is a later grant. Both are moments of the backend's clock, so the clock of
 * the browser, which may be wrong by hours, decides nothing.
 */
interface Grant {
  since?: string;
  policyVersion?: string;
}

/** Stands in the list where an id would: the backend knows this visitor by its own session. */
const SESSION = 'session';
/** So many withdrawals of visitors known by a session wait at most; the oldest goes first. */
const SESSION_NOTES = 16;

/**
 * The last word of the visitor on one purpose under one id, and whether the backend has confirmed
 * it. All tabs share this list, so a late answer can be compared with a newer choice, and a no that
 * did not arrive is sent again from the next page. Kept only while the id is.
 *
 * For a visitor known by a session only a no that did not arrive is kept, without anything that says
 * who it was: the grant it takes back tells whether the backend is showing that grant again.
 */
interface Choice {
  id: string;
  purpose: string;
  granted: boolean;
  /** When the visitor decided, by the clock of this browser. For the backend, never compared here. */
  at: string;
  /** The order of the choices of all tabs: never smaller than an earlier one. */
  seq: number;
  source: string;
  policyVersion?: string;
  confirmed: boolean;
  /** Of a yes: since when it stands, as the backend said when it confirmed it. */
  since?: string;
  /** Of a no: the grant it takes back. Without it nobody knows which one, and in doubt the no stands. */
  revokes?: Grant;
  /**
   * Of a no that knows no grant: the backend answered that the consent still stands. Whether a newer
   * yes or a wrong clock of this browser made it so, nobody can tell, so it is not sent again and
   * the visitor is asked.
   */
  passedOver?: true;
}

/** Errors of a withdrawal that the backend answered with the consent still standing. */
const keptTheGrant = new WeakSet<Error>();

/**
 * Stands in the list after it could not be read: a no may have been lost with it. Nothing is granted
 * for a purpose until the visitor has chosen again, and `decided` names those.
 */
interface Doubt {
  doubt: true;
  decided: string[];
}

interface Stored {
  choices: Choice[];
  doubt?: Doubt;
}

const optionalString = (v: unknown): v is string | undefined =>
  v === undefined || typeof v === 'string';

const isGrant = (g: unknown): g is Grant => {
  if (typeof g !== 'object' || g === null) return false;
  const x = g as Record<string, unknown>;
  return optionalString(x.since) && optionalString(x.policyVersion);
};

const isChoice = (c: unknown): c is Choice => {
  if (typeof c !== 'object' || c === null) return false;
  const x = c as Record<string, unknown>;
  return (
    typeof x.id === 'string' &&
    (x.id === SESSION || VISITOR_ID.test(x.id)) &&
    typeof x.purpose === 'string' &&
    typeof x.granted === 'boolean' &&
    typeof x.at === 'string' &&
    !Number.isNaN(Date.parse(x.at)) &&
    Number.isSafeInteger(x.seq) &&
    typeof x.source === 'string' &&
    typeof x.confirmed === 'boolean' &&
    optionalString(x.policyVersion) &&
    optionalString(x.since) &&
    (x.revokes === undefined || isGrant(x.revokes)) &&
    (x.passedOver === undefined || x.passedOver === true)
  );
};

const isDoubt = (d: unknown): d is Doubt => {
  if (typeof d !== 'object' || d === null) return false;
  const x = d as Record<string, unknown>;
  return (
    x.doubt === true && Array.isArray(x.decided) && x.decided.every((p) => typeof p === 'string')
  );
};

/**
 * What the text in the storage says. Anything that is not a list of choices as this file writes
 * them, a single item included, is damage: what cannot be read may have been a no.
 */
function readList(raw: string): { stored: Stored; damaged: boolean } {
  const lost = (choices: Choice[] = []) => ({
    stored: { choices, doubt: { doubt: true as const, decided: [] } },
    damaged: true,
  });
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return lost();
  }
  if (!Array.isArray(list)) return lost();
  const choices = list.filter(isChoice);
  const marks = list.filter(isDoubt);
  if (choices.length + marks.length !== list.length || marks.length > 1) return lost(choices);
  const [doubt] = marks;
  return { stored: { choices, ...(doubt !== undefined ? { doubt } : {}) }, damaged: false };
}

/** How the grant that the backend shows now relates to the one a no took back. */
function compare(taken: Grant | undefined, now: Grant): 'same' | 'later' | 'earlier' | 'unknown' {
  if (taken?.since === undefined || now.since === undefined) return 'unknown';
  const versionsDiffer =
    taken.policyVersion !== undefined &&
    now.policyVersion !== undefined &&
    taken.policyVersion !== now.policyVersion;
  if (taken.since === now.since) return versionsDiffer ? 'unknown' : 'same';
  const a = Date.parse(taken.since);
  const b = Date.parse(now.since);
  if (Number.isNaN(a) || Number.isNaN(b)) return 'unknown';
  if (a === b) return versionsDiffer ? 'unknown' : 'same';
  return b > a ? 'later' : 'earlier';
}

/**
 * The moment a choice is sent with. A no came after the grant it takes back, whatever the clock of
 * the browser showed, so it is never sent as earlier: a backend that orders by the moment would
 * pass it over, and the consent would stay in force there.
 */
function momentOf(c: Choice): { at: string; seq: number } {
  const since = c.granted || c.revokes?.since === undefined ? NaN : Date.parse(c.revokes.since);
  const at =
    Date.parse(c.at) > since || Number.isNaN(since) ? c.at : new Date(since + 1).toISOString();
  return { at, seq: c.seq };
}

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

/** The decisions of an answer, with nothing in them that is not what the protocol names. */
function decisionsOf(state: ConsentState): Map<string, PurposeConsent> {
  const out = new Map<string, PurposeConsent>();
  const whole: unknown = state.policyVersion;
  for (const purpose of Object.keys(state.purposes)) {
    const granted = decisionOf(state, purpose);
    if (granted === undefined) continue;
    const { since, policyVersion } = state.purposes[purpose] as unknown as Record<string, unknown>;
    const version = typeof policyVersion === 'string' ? policyVersion : whole;
    out.set(purpose, {
      granted,
      ...(typeof since === 'string' ? { since } : {}),
      ...(typeof version === 'string' ? { policyVersion: version } : {}),
    });
  }
  return out;
}

const grantOf = (shown: PurposeConsent | undefined): Grant | undefined =>
  shown?.granted === true
    ? {
        ...(shown.since !== undefined ? { since: shown.since } : {}),
        ...(shown.policyVersion !== undefined ? { policyVersion: shown.policyVersion } : {}),
      }
    : undefined;

/**
 * What a no of a visitor known by a session means for the answer of the backend: `send` when it shows
 * the grant that was taken back, `hold` when nobody can tell whose grant it shows, `no` when it shows
 * another one, which is a newer yes or another person.
 */
function applies(note: Choice, shown: PurposeConsent | undefined): 'send' | 'hold' | 'no' {
  const now = grantOf(shown);
  if (now === undefined) return 'no';
  const relation = compare(note.revokes, now);
  return relation === 'same' ? 'send' : relation === 'unknown' ? 'hold' : 'no';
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
   * Purposes whose withdrawal is on its way and kept by the client for the next pages: given in this
   * browser and not confirmed yet, also on an earlier page. They are not granted, whatever the backend
   * says, until it confirms.
   */
  withdrawing?(): readonly string[];
  /**
   * Purposes whose last word in this browser is a no, confirmed or not, as the client keeps it now.
   * A page that still shows such a consent has not read the backend since that no.
   */
  refused?(): readonly string[];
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
  let here: Stored = { choices: [] };
  /** The id when the browser lets nothing be stored. Without it a withdrawal could not follow a consent. */
  let idHere: string | undefined;
  /** What the storage keeps for all tabs and the next pages; `undefined` when it keeps nothing. */
  const stored = (): Stored | undefined => {
    let raw: string | null;
    try {
      raw = globalThis.localStorage.getItem(choicesKey);
    } catch {
      return undefined;
    }
    if (raw === null) return undefined;
    const { stored: list, damaged } = readList(raw);
    if (!damaged) return list;
    // Written down as a doubt at once: the next write of one choice must not look like a whole list.
    try {
      globalThis.localStorage.setItem(
        choicesKey,
        JSON.stringify([...list.choices, ...(list.doubt !== undefined ? [list.doubt] : [])]),
      );
      return list;
    } catch {
      // It cannot be repaired, so the doubt and the choices live in this page.
      if (here.doubt === undefined && list.doubt !== undefined)
        here = { choices: [...here.choices, ...list.choices], doubt: list.doubt };
      return undefined;
    }
  };
  const read = (): Stored => stored() ?? here;
  const write = (next: Stored): void => {
    here = { choices: [] };
    const items: unknown[] = [...next.choices, ...(next.doubt !== undefined ? [next.doubt] : [])];
    try {
      if (items.length === 0) globalThis.localStorage.removeItem(choicesKey);
      else globalThis.localStorage.setItem(choicesKey, JSON.stringify(items));
    } catch {
      here = next;
    }
  };
  const readChoices = (): Choice[] => read().choices;
  const writeChoices = (list: readonly Choice[]): void => {
    const { doubt } = read();
    write({ choices: [...list], ...(doubt !== undefined ? { doubt } : {}) });
  };
  const choiceOf = (id: string, purpose: string): Choice | undefined =>
    readChoices().find((c) => c.id === id && c.purpose === purpose);
  /** A visitor with an id has one last word per purpose; a session may be that of several people. */
  const same = (a: Choice, b: Choice): boolean =>
    a.id === b.id &&
    a.purpose === b.purpose &&
    (a.id !== SESSION || a.revokes?.since === b.revokes?.since);
  const putChoices = (changed: readonly Choice[]): void => {
    const list = [...readChoices().filter((c) => !changed.some((n) => same(c, n))), ...changed];
    const notes = list.filter((c) => c.id === SESSION).sort((a, b) => b.seq - a.seq);
    const tooOld = new Set(notes.slice(SESSION_NOTES));
    writeChoices(tooOld.size === 0 ? list : list.filter((c) => !tooOld.has(c)));
  };
  const dropChoices = (match: (c: Choice) => boolean): void => {
    const list = readChoices();
    if (list.some(match)) writeChoices(list.filter((c) => !match(c)));
  };
  /** The visitor has chosen again for this purpose: a doubt about the list is over for it. */
  const decide = (purpose: string): void => {
    const now = read();
    if (now.doubt === undefined || now.doubt.decided.includes(purpose)) return;
    write({
      choices: now.choices,
      doubt: { doubt: true, decided: [...now.doubt.decided, purpose] },
    });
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
  /** Ids that this page made for a first consent which the backend has not confirmed yet. */
  const madeHere = new Set<string>();
  /** What the backend confirmed to this page, per id. Newer than any answer that comes late. */
  const confirmed = new Map<string, Map<string, PurposeConsent>>();
  /** What the backend said last to this page, per id or for the session: the grants a no takes back. */
  const shown = new Map<string, Map<string, PurposeConsent>>();
  /** Another tab changed something, and this page has not read the backend since. */
  let stale = false;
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
  const idForConsent = (): string => {
    const there = currentId();
    if (there !== undefined) return there;
    const made = anonymousVisitorId(idKey) ?? (idHere = randomId());
    madeHere.add(made);
    return made;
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
    if (state === undefined || decisionOf(state, purpose) !== granted) {
      const error = new ConsentRequestError('Consent service did not confirm the decision', status);
      if (!granted && state !== undefined && decisionOf(state, purpose) === true)
        keptTheGrant.add(error);
      throw error;
    }
    if (id !== undefined) {
      const known = confirmed.get(id) ?? new Map<string, PurposeConsent>();
      known.set(purpose, {
        granted,
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      });
      confirmed.set(id, known);
    }
    // The newest word of the backend about this purpose: a grant with its own `since`, when it gives one.
    const said = shown.get(id ?? SESSION) ?? new Map<string, PurposeConsent>();
    said.set(purpose, decisionsOf(state).get(purpose) ?? { granted });
    shown.set(id ?? SESSION, said);
    return state;
  };
  const metaOf = (c: Choice) => ({
    source: c.source,
    ...(c.policyVersion !== undefined ? { policyVersion: c.policyVersion } : {}),
  });
  /** Sends a choice of the list as it was made, and notes when the backend confirms it. */
  const sendChoice = async (c: Choice): Promise<ConsentState> => {
    let state: ConsentState;
    try {
      state = await send(c.id, c.purpose, c.granted, metaOf(c), momentOf(c));
    } catch (error) {
      const mine = choiceOf(c.id, c.purpose);
      if (
        error instanceof Error &&
        keptTheGrant.has(error) &&
        c.revokes?.since === undefined &&
        mine?.seq === c.seq
      )
        putChoices([{ ...mine, passedOver: true }]);
      throw error;
    }
    const now = choiceOf(c.id, c.purpose);
    if (now?.seq === c.seq) {
      const since = c.granted ? decisionsOf(state).get(c.purpose)?.since : undefined;
      putChoices([{ ...now, confirmed: true, ...(since !== undefined ? { since } : {}) }]);
    }
    if (c.granted) madeHere.delete(c.id);
    return state;
  };

  /**
   * The grant that a no said now takes back. A yes of this browser, also of another tab, is in the
   * list with the `since` of its confirmation; otherwise it is what the backend showed to this page.
   * `undefined` when nobody knows: then the no stands in doubt.
   */
  const takenBack = (id: string, purpose: string): Grant | undefined => {
    const seen = stale ? undefined : grantOf(shown.get(id)?.get(purpose));
    const last = id === SESSION ? undefined : choiceOf(id, purpose);
    if (last === undefined || (!last.granted && last.confirmed)) return seen;
    // An earlier no that knew no grant: the visitor says it again to what the backend shows now.
    if (!last.granted && last.revokes === undefined) return seen;
    const mine: Grant | undefined = !last.granted
      ? last.revokes
      : last.since !== undefined
        ? {
            since: last.since,
            ...(last.policyVersion !== undefined ? { policyVersion: last.policyVersion } : {}),
          }
        : undefined;
    if (mine === undefined) return undefined;
    return seen !== undefined && compare(mine, seen) === 'later' ? seen : mine;
  };

  /**
   * The last words of the visitor for this id, after an answer of the backend. A no stands, is not
   * granted and is sent again once per page, unless the backend shows it, or shows a later grant than
   * the one the no took back. That is read from the `since` of the two grants, both of the backend's
   * clock. A grant without a time, or an older one, is in doubt, and then the no stands. A yes only
   * waits to be seen. Choices of another id go; the notes of a session stay for that session.
   */
  const settle = async (id: string, purposes: Record<string, PurposeConsent>): Promise<void> => {
    const all = readChoices();
    const said = decisionsOf({ purposes });
    const kept: Choice[] = [];
    for (const c of all) {
      if (c.id === SESSION) {
        kept.push(c);
        continue;
      }
      if (c.id !== id) continue; // another id: it says nothing about this one
      const now = said.get(c.purpose);
      if (c.granted) {
        kept.push(now?.granted === true && !c.confirmed ? { ...c, confirmed: true } : c);
        continue;
      }
      if (now === undefined)
        kept.push(c); // an absence proves nothing
      else if (!now.granted) kept.push({ ...c, confirmed: true });
      // given again later, on another way: the no is over
      else if (compare(c.revokes, grantOf(now) ?? {}) !== 'later')
        kept.push({ ...c, confirmed: false });
    }
    if (JSON.stringify(kept) !== JSON.stringify(all)) writeChoices(kept);
    await Promise.all(
      kept
        .filter((c) => c.id === id && !c.granted && !c.confirmed && c.passedOver !== true)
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
    // A no that the backend passed over: the consent it shows is neither used nor taken for an answer.
    for (const c of readChoices())
      if (c.id === id && !c.granted && !c.confirmed && c.passedOver === true)
        if (decisionOf({ purposes }, c.purpose) === true)
          Reflect.deleteProperty(purposes, c.purpose);
  };

  /** The notes of a session that mean something for what the backend shows now. */
  const notesFor = (purpose?: string): { note: Choice; what: 'send' | 'hold' }[] =>
    readChoices().flatMap((note) => {
      if (note.id !== SESSION || (purpose !== undefined && note.purpose !== purpose)) return [];
      const what = applies(note, shown.get(SESSION)?.get(note.purpose));
      return what === 'no' ? [] : [{ note, what }];
    });
  const isNote = (a: Choice) => (b: Choice) =>
    b.id === SESSION && b.purpose === a.purpose && b.seq === a.seq;

  /**
   * The answer for a visitor the backend knows by a session. A no that did not arrive is sent again,
   * once per page, when the backend shows the very grant it took back: then it is the same person, or
   * at least the same consent. Another grant is left alone, and so is one that cannot be told apart:
   * that one is only not used here (see `withdrawing`).
   */
  const sessionState = async (body: ConsentState, before: number): Promise<ConsentState> => {
    shown.set(SESSION, decisionsOf(body));
    if (before === elsewhere) stale = false;
    const purposes = { ...body.purposes };
    await Promise.all(
      notesFor()
        .filter(({ what }) => what === 'send')
        .map(async ({ note }) => {
          const once = `${note.id} ${note.purpose} ${note.seq}`;
          if (resent.has(once)) return;
          resent.add(once);
          if (!readChoices().some(isNote(note))) return; // another tab has sent it
          try {
            await send(undefined, note.purpose, false, metaOf(note), momentOf(note));
            dropChoices(isNote(note));
            purposes[note.purpose] = {
              granted: false,
              ...(note.policyVersion !== undefined ? { policyVersion: note.policyVersion } : {}),
            };
          } catch {
            // it stays on its way; the settings say so
          }
        }),
    );
    return { ...body, purposes };
  };

  /** A decision of a visitor the backend knows by a session, or may know: nobody has asked it yet. */
  const recordBySession = async (
    purpose: string,
    granted: boolean,
    meta: { policyVersion?: string; source: string },
    order: { at: string; seq: number },
  ): Promise<ConsentState> => {
    // Every no that holds here for this purpose gives way to the new word.
    const held = notesFor(purpose).map(({ note }) => note);
    if (granted) {
      const state = await send(undefined, purpose, true, meta, order);
      dropChoices((c) => held.some((note) => isNote(note)(c)));
      decide(purpose);
      signal();
      return state;
    }
    const revokes = takenBack(SESSION, purpose);
    const mine: Choice = {
      id: SESSION,
      purpose,
      granted: false,
      ...order,
      source: meta.source,
      ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      confirmed: false,
      ...(revokes !== undefined ? { revokes } : {}),
    };
    // Kept before the request: the next page does not use the consent when the answer does not come.
    dropChoices((c) => held.some((note) => isNote(note)(c)));
    putChoices([mine]);
    decide(purpose);
    signal();
    const state = await send(undefined, purpose, false, meta, momentOf(mine));
    dropChoices(isNote(mine));
    signal();
    return state;
  };

  /** While the list is in doubt, a grant counts only for a purpose the visitor has chosen again. */
  const inDoubt = (state: ConsentState): ConsentState => {
    const { doubt } = read();
    if (doubt === undefined) return state;
    return {
      ...state,
      purposes: Object.fromEntries(
        Object.entries(state.purposes).filter(
          ([purpose]) => doubt.decided.includes(purpose) || decisionOf(state, purpose) !== true,
        ),
      ),
    };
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
    const kept = currentId();
    return [...new Set([...(kept !== undefined ? [kept] : []), ...carriers])];
  };

  return {
    async load() {
      const before = elsewhere;
      if (!anonymous) {
        const { body } = await request({ method: 'GET', headers: headers(undefined), cache });
        if (!isState(body)) throw new ConsentRequestError(UNEXPECTED);
        return inDoubt(await sessionState(body, before));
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
      if (knownBySession) return inDoubt(await sessionState(body, before));
      // An answer that names no consent proves nothing: it can be older than the consent. So the id
      // stays, also one that 0.9.0 made before any choice.
      if (id !== undefined) {
        carriers.add(id);
        shown.set(id, decisionsOf(body));
      }
      if (before === elsewhere) stale = false;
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
      return inDoubt({ ...body, purposes });
    },

    refused() {
      if (!anonymous || knownBySession === true)
        return [...new Set(notesFor().map(({ note }) => note.purpose))];
      const id = currentId();
      return id === undefined
        ? []
        : readChoices()
            .filter((c) => c.id === id && !c.granted)
            .map((c) => c.purpose);
    },

    withdrawing() {
      // Only what the storage really keeps: a no that lives in this page alone is the page's to hold.
      const kept = stored()?.choices;
      if (kept === undefined) return [];
      if (!anonymous || knownBySession === true)
        return [...new Set(notesFor().map(({ note }) => note.purpose))];
      const id = currentId();
      return id === undefined
        ? []
        : kept.filter((c) => c.id === id && !c.granted && !c.confirmed).map((c) => c.purpose);
    },

    async record(purpose, action, meta) {
      const granted = action === 'granted';
      const at = new Date().toISOString();
      const seq = nextSeq();
      if (!anonymous || knownBySession === true)
        return recordBySession(purpose, granted, meta, { at, seq });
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
        if (ids.length === 0) {
          // Nobody to withdraw for: the backend said that it knows no consent of this visitor, and no
          // id was ever used here. `saved` keeps the no.
          if (knownBySession === false) {
            decide(purpose);
            return stateOf(purpose, false);
          }
          // Not asked yet: it may know the visitor by a session.
          return recordBySession(purpose, false, meta, { at, seq });
        }
        // Kept before the request: the next page sends it again when the answer does not come.
        const mine = ids.map((id): Choice => {
          const revokes = takenBack(id, purpose);
          return { ...choice(id), ...(revokes !== undefined ? { revokes } : {}) };
        });
        putChoices(mine);
        decide(purpose);
        signal();
        const [state] = await Promise.all(
          mine.map(async (c) => {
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

      const id = idForConsent();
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
        // The backend answered and kept nothing. An id that this page made for a first consent goes
        // again when no consent stands or may stand under it: one that was confirmed, is on its way,
        // or got no answer. A no under such an id takes nothing back and goes with it.
        const answered = error instanceof ConsentRequestError && error.status !== undefined;
        // Without an answer the backend may have the consent, whatever it says to a later one.
        if (!answered) madeHere.delete(id);
        if (answered && madeHere.has(id)) {
          dropChoices((c) => c.id === id && c.purpose === purpose && c.seq === mine.seq);
          if (!readChoices().some((c) => c.id === id && c.granted)) {
            dropChoices((c) => c.id === id);
            carriers.delete(id);
            confirmed.delete(id);
            shown.delete(id);
            madeHere.delete(id);
            removeId(id);
          }
        }
        throw error;
      }
      await afterAnswer(mine);
      decide(purpose);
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
      const all = Object.entries(consents);
      // The visitor has answered for every purpose again: the doubt about the list is over.
      const { choices, doubt } = read();
      if (doubt !== undefined && all.every(([p]) => doubt.decided.includes(p))) write({ choices });
      if (!anonymous || knownBySession !== false) return;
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
      const kept = currentId();
      if (kept !== undefined && !ids.includes(kept)) return; // made by another tab just now
      const noted = writeRefusal(refusalKey, {
        purposes: refused,
        since: new Date().toISOString().slice(0, 10),
        ...(meta.policyVersion !== undefined ? { policyVersion: meta.policyVersion } : {}),
      });
      if (!noted) return;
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
        stale = true;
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
