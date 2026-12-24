import { StonekeepError } from '../errors.js';
import type {
  AccessMode,
  CopyReason,
  CopyState,
  ManualCard,
  OrderPlan,
  OrderRef,
  OrderStop,
  OrderSystem,
  OrderWarning,
  PlanCopy,
  ReadOrder,
  ReadOutcome,
  Recheck,
  SystemScope,
} from './types.js';

/**
 * Plan (and, once readings exist, reconcile) the copies of ONE order across the shop, Base.com and
 * Allegro. Pure: no I/O, no clock, no writes. Rules (see fixtures/orders and test/order-cases.ts):
 *  - a copy is tied to the request only by an exact id or an explicit link; e-mail, masked e-mail
 *    and buyer id never link;
 *  - `people` is null unless the request carries a confirmation; copies are never summed into people;
 *  - not found, unavailable history and manual cards are not proof that no copy exists;
 *  - a seller account outside the configured scope stops the run and its data is dropped.
 */
export const SYSTEMS: readonly OrderSystem[] = ['shop', 'base', 'allegro'];

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAX_ORDERS_PER_READING = 100;
const ORDER_KEYS = new Set([
  'ref',
  'sellerAccountId',
  'status',
  'createdAt',
  'emailMasked',
  'emailKey',
  'buyerId',
  'technical',
  'linkedTo',
  'splitFrom',
  'mergedFrom',
  'shipmentId',
  'relatedRefs',
  'updatedAt',
  'revision',
]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Own property only: a hostile `__proto__` or `constructor` key is never followed. */
const get = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : undefined);
const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= 256 ? v : undefined;
const isSystem = (v: unknown): v is OrderSystem => v === 'shop' || v === 'base' || v === 'allegro';
const validId = (v: unknown): v is string => typeof v === 'string' && ID_PATTERN.test(v);
const keyOf = (system: OrderSystem, account: string, ref: string): string =>
  `${system}\u0000${account}\u0000${ref}`;

interface Parsed {
  order: ReadOrder;
  extraFields: boolean;
  badLinks: boolean;
}

function parseRef(v: unknown): OrderRef | undefined {
  if (!isObj(v)) return undefined;
  const system = get(v, 'system');
  const ref = get(v, 'ref');
  if (!isSystem(system) || !validId(ref)) return undefined;
  const accountId = str(get(v, 'accountId'));
  return accountId === undefined ? { system, ref } : { system, ref, accountId };
}

function parseRefs(v: unknown): { refs: OrderRef[]; bad: boolean } {
  if (v === undefined) return { refs: [], bad: false };
  if (!Array.isArray(v) || v.length > 50) return { refs: [], bad: true };
  const refs: OrderRef[] = [];
  let bad = false;
  for (const item of v) {
    const r = parseRef(item);
    if (r) refs.push(r);
    else bad = true;
  }
  return { refs, bad };
}

/** undefined = the order is unusable (invalid id or seller). */
function parseOrder(raw: unknown): Parsed | undefined {
  if (!isObj(raw)) return undefined;
  const ref = get(raw, 'ref');
  const seller = str(get(raw, 'sellerAccountId'));
  if (!validId(ref) || seller === undefined) return undefined;
  const extraFields = Object.keys(raw).some((k) => !ORDER_KEYS.has(k));
  const linked = parseRefs(get(raw, 'linkedTo'));
  const merged = parseRefs(get(raw, 'mergedFrom'));
  const related = parseRefs(get(raw, 'relatedRefs'));
  const split = get(raw, 'splitFrom');
  const splitFrom = split === undefined ? undefined : parseRef(split);
  const order: ReadOrder = { ref, sellerAccountId: seller };
  const status = str(get(raw, 'status'));
  if (status !== undefined) order.status = status;
  const updatedAt = str(get(raw, 'updatedAt'));
  if (updatedAt !== undefined) order.updatedAt = updatedAt;
  const revision = str(get(raw, 'revision'));
  if (revision !== undefined) order.revision = revision;
  const emailKey = str(get(raw, 'emailKey'));
  if (emailKey !== undefined) order.emailKey = emailKey;
  const buyerId = str(get(raw, 'buyerId'));
  if (buyerId !== undefined) order.buyerId = buyerId;
  const shipmentId = str(get(raw, 'shipmentId'));
  if (shipmentId !== undefined) order.shipmentId = shipmentId;
  if (get(raw, 'emailMasked') === true) order.emailMasked = true;
  if (get(raw, 'technical') === true) order.technical = true;
  if (linked.refs.length > 0) order.linkedTo = linked.refs;
  if (merged.refs.length > 0) order.mergedFrom = merged.refs;
  if (related.refs.length > 0) order.relatedRefs = related.refs;
  if (splitFrom) order.splitFrom = splitFrom;
  return {
    order,
    extraFields,
    badLinks: linked.bad || merged.bad || related.bad || (split !== undefined && !splitFrom),
  };
}

interface ParsedReading {
  system: OrderSystem;
  accountId: string;
  outcome: ReadOutcome;
  reason?: string;
  eventId?: string;
  orders: Parsed[];
  /** The body could not be used at all. */
  invalid: boolean;
}

function parseReading(raw: unknown): ParsedReading | undefined {
  if (!isObj(raw)) return undefined;
  const system = get(raw, 'system');
  const accountId = str(get(raw, 'accountId'));
  const outcome = get(raw, 'outcome');
  if (!isSystem(system) || accountId === undefined) return undefined;
  if (outcome !== 'found' && outcome !== 'not_found' && outcome !== 'unavailable') return undefined;
  const list = get(raw, 'orders');
  const items = Array.isArray(list) ? list : [];
  let invalid = list !== undefined && !Array.isArray(list);
  if (items.length > MAX_ORDERS_PER_READING) invalid = true;
  const orders: Parsed[] = [];
  if (!invalid) {
    for (const item of items) {
      const p = parseOrder(item);
      if (p) orders.push(p);
      else invalid = true;
    }
  }
  const reading: ParsedReading = {
    system,
    accountId,
    outcome,
    orders: invalid ? [] : orders,
    invalid,
  };
  const reason = str(get(raw, 'reason'));
  if (reason !== undefined) reading.reason = reason;
  const eventId = str(get(raw, 'eventId'));
  if (eventId !== undefined) reading.eventId = eventId;
  return reading;
}

function parseScope(raw: unknown): Map<OrderSystem, SystemScope> {
  const out = new Map<OrderSystem, SystemScope>();
  if (!isObj(raw)) return out;
  for (const system of SYSTEMS) {
    const s = get(raw, system);
    if (!isObj(s)) continue;
    const accounts = get(s, 'accounts');
    const access = get(s, 'access');
    const ok: AccessMode[] = ['local', 'adapter', 'manual', 'none'];
    out.set(system, {
      accounts: Array.isArray(accounts)
        ? accounts.filter((a): a is string => typeof a === 'string')
        : [],
      access: ok.includes(access as AccessMode) ? (access as AccessMode) : 'none',
    });
  }
  return out;
}

function parseCards(raw: unknown): ManualCard[] {
  if (!Array.isArray(raw)) return [];
  const cards: ManualCard[] = [];
  for (const c of raw) {
    if (!isObj(c) || !isSystem(get(c, 'system'))) continue;
    const card: ManualCard = { system: get(c, 'system') as OrderSystem };
    const source = str(get(c, 'source'));
    const role = str(get(c, 'role'));
    const at = str(get(c, 'at'));
    const accountId = str(get(c, 'accountId'));
    if (accountId !== undefined) card.accountId = accountId;
    if (source !== undefined) card.source = source;
    if (role !== undefined) card.role = role;
    if (at !== undefined) card.at = at;
    cards.push(card);
  }
  return cards;
}

function parseRechecks(raw: unknown): Recheck[] {
  if (!Array.isArray(raw)) return [];
  const out: Recheck[] = [];
  for (const r of raw) {
    if (!isObj(r)) continue;
    const system = get(r, 'system');
    const ref = get(r, 'ref');
    const status = str(get(r, 'status'));
    const at = str(get(r, 'at'));
    const accountId = str(get(r, 'accountId'));
    if (isSystem(system) && validId(ref) && status !== undefined && at !== undefined)
      out.push({ system, ref, status, at, ...(accountId !== undefined ? { accountId } : {}) });
  }
  return out;
}

const STATE_RANK: Record<CopyState, number> = {
  needs_account: 6,
  found: 5,
  manual: 4,
  unavailable: 3,
  not_found: 2,
  to_check: 1,
};

/** Order id as the request carries it. Whitespace is trimmed; leading zeros are kept. */
export function normaliseOrderId(raw: string): { id: string | null; trimmed: boolean } {
  const id = raw.trim();
  return { id: ID_PATTERN.test(id) ? id : null, trimmed: id !== raw };
}

type NeedsReason = Exclude<CopyReason, 'no-account-declared'>;

interface Entry {
  system: OrderSystem;
  account: string;
  key: string;
  p: Parsed;
  o: ReadOrder;
}

const refKey = (r: OrderRef): string => `${r.system}\u0000${r.accountId ?? ''}\u0000${r.ref}`;
const sortedRefs = (refs: readonly OrderRef[] | undefined): OrderRef[] =>
  [...(refs ?? [])].sort((a, b) => refKey(a).localeCompare(refKey(b)));
/** Canonical text of an order: equal orders read twice compare equal whatever the key order. */
const canon = (o: ReadOrder): string =>
  JSON.stringify([
    o.ref,
    o.sellerAccountId,
    o.status,
    o.createdAt,
    o.updatedAt,
    o.revision,
    o.emailMasked === true,
    o.emailKey,
    o.buyerId,
    o.technical === true,
    o.shipmentId,
    o.splitFrom ? refKey(o.splitFrom) : undefined,
    sortedRefs(o.linkedTo).map(refKey),
    sortedRefs(o.mergedFrom).map(refKey),
    sortedRefs(o.relatedRefs).map(refKey),
  ]);
/**
 * Several readings of one order (same system, account and id), whatever their order: identical
 * ones merge; all dated with one newest, the newest wins; otherwise every version stays an option
 * and the plan is evaluated for each combination (nothing is proven unless it holds in all).
 */
function versionOptions(versions: readonly Parsed[]): {
  options: Parsed[];
  how: 'same' | 'newest' | 'differ';
} {
  const first = versions[0] as Parsed;
  const distinct = new Map(versions.map((v) => [canon(v.order), v] as const));
  const flags = (from: readonly Parsed[]): Pick<Parsed, 'extraFields' | 'badLinks'> => ({
    extraFields: from.some((v) => v.extraFields),
    badLinks: from.some((v) => v.badLinks),
  });
  if (distinct.size === 1) return { options: [{ ...first, ...flags(versions) }], how: 'same' };
  const dated = [...distinct.values()].map((v) => ({ v, t: Date.parse(v.order.updatedAt ?? '') }));
  if (dated.every((d) => Number.isFinite(d.t))) {
    const top = dated.reduce((t, d) => Math.max(t, d.t), -Infinity);
    const winners = dated.filter((d) => d.t === top);
    if (winners.length === 1 && winners[0])
      return { options: [{ ...winners[0].v, ...flags(versions) }], how: 'newest' };
  }
  const options = [...distinct.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([, v]) => ({ ...v, ...flags(versions) }));
  return { options, how: 'differ' };
}

const stopPlan = (orderId: string | null, people: number | null, stop: OrderStop): OrderPlan => ({
  orderId,
  copies: [],
  distinctOrders: 0,
  people,
  warnings: [],
  writes: 0,
  stop,
});

export function planOrder(input: unknown): OrderPlan {
  if (!isObj(input) || !isObj(get(input, 'request'))) {
    throw new StonekeepError('CONFIG', 'order plan input needs a "request" object');
  }
  const req = get(input, 'request') as Obj;
  const sourceSystem = get(req, 'sourceSystem');
  const sourceAccountId = str(get(req, 'sourceAccountId'));
  const rawId = get(req, 'orderId');
  if (!isSystem(sourceSystem) || sourceAccountId === undefined || typeof rawId !== 'string') {
    throw new StonekeepError(
      'CONFIG',
      'order plan request needs orderId, sourceSystem and sourceAccountId',
    );
  }

  const warnings = new Set<OrderWarning>();
  const scope = parseScope(get(input, 'scope'));
  const confirmation = get(req, 'confirmation');
  let people: number | null = null;
  if (isObj(confirmation)) {
    const n = get(confirmation, 'people');
    if (
      Number.isInteger(n) &&
      (n as number) >= 1 &&
      (n as number) <= 1000 &&
      str(get(confirmation, 'by'))
    )
      people = n as number;
  }
  if (get(req, 'writes') === true) warnings.add('write-request-ignored');

  const norm = normaliseOrderId(rawId);
  if (norm.id === null) return stopPlan(null, people, 'invalid-order-id');
  const orderId = norm.id;
  // Another company's account: show nothing at all, not even copies read from other systems.
  if (!scope.get(sourceSystem)?.accounts.includes(sourceAccountId))
    return stopPlan(orderId, people, 'seller-account-mismatch');
  if (norm.trimmed) warnings.add('order-id-normalised');
  if (/^0\d/.test(orderId)) warnings.add('order-id-leading-zeros');

  let stop: OrderStop | undefined;

  // Readings: validate, drop duplicate events, drop anything outside our seller accounts.
  const rawReadings = get(input, 'readings');
  const readings: ParsedReading[] = [];
  const seenEvents = new Set<string>();
  const mismatched = new Set<OrderSystem>();
  for (const item of Array.isArray(rawReadings) ? rawReadings : []) {
    const r = parseReading(item);
    if (!r) {
      warnings.add('response-invalid');
      continue;
    }
    if (r.eventId !== undefined) {
      // The same event type and time can concern two orders: the order ids belong to the key.
      const refs = r.orders
        .map((p) => canon(p.order))
        .sort()
        .join(',');
      const k = `${r.system}\u0000${r.accountId}\u0000${r.eventId}\u0000${refs}`;
      if (seenEvents.has(k)) {
        warnings.add('duplicate-event');
        continue;
      }
      seenEvents.add(k);
    }
    const accounts = scope.get(r.system)?.accounts ?? [];
    if (
      !accounts.includes(r.accountId) ||
      r.orders.some(
        (o) =>
          !accounts.includes(o.order.sellerAccountId) || o.order.sellerAccountId !== r.accountId,
      )
    ) {
      stop = 'seller-account-mismatch';
      mismatched.add(r.system);
      continue;
    }
    readings.push(r);
  }

  // The same order read more than once is one order: the key is system, account and id, and the
  // result does not depend on the order of the readings.
  const sourceKey = keyOf(sourceSystem, sourceAccountId, orderId);
  const versions = new Map<string, { system: OrderSystem; account: string; list: Parsed[] }>();
  const absentSaid = new Set<string>();
  for (const r of readings) {
    if (r.invalid) continue;
    const sa = `${r.system}\u0000${r.accountId}`;
    if (r.outcome === 'not_found') absentSaid.add(sa);
    if (r.outcome !== 'found') continue;
    for (const p of r.orders) {
      const key = keyOf(r.system, r.accountId, p.order.ref);
      const slot = versions.get(key) ?? { system: r.system, account: r.accountId, list: [] };
      slot.list.push(p);
      versions.set(key, slot);
    }
  }
  interface Group {
    system: OrderSystem;
    account: string;
    key: string;
    /** Every distinct version read; the first one stands for the order in the rows. */
    options: Parsed[];
    conflict: boolean;
  }
  const groups: Group[] = [];
  for (const [key, slot] of [...versions].sort((x, y) => x[0].localeCompare(y[0]))) {
    const vo = versionOptions(slot.list);
    if (vo.how === 'newest') warnings.add('order-version-newest');
    const contradicts = absentSaid.has(`${slot.system}\u0000${slot.account}`);
    const options = vo.options;
    const conflict = vo.how === 'differ' || contradicts;
    if (conflict) warnings.add('order-readings-differ');
    groups.push({ system: slot.system, account: slot.account, key, options, conflict });
  }
  const conflictKeys = new Set(groups.filter((g) => g.conflict).map((g) => g.key));

  const entryOf = (g: Group, p: Parsed): Entry => ({
    system: g.system,
    account: g.account,
    key: g.key,
    p,
    o: p.order,
  });

  const evaluate = (entries: Entry[]) => {
    const byRef = new Map<string, Entry[]>();
    for (const e of entries) {
      const k = `${e.system}\u0000${e.o.ref}`;
      byRef.set(k, [...(byRef.get(k) ?? []), e]);
    }
    const readKeys = new Set(entries.map((e) => e.key));

    let inexact = false;
    const seen = new Set<string>(readKeys);
    // "Read" means an answer we can use: found or not found with a valid body. Unavailable, an error
    // or an invalid body is not a read.
    const sourceReadings = readings.filter(
      (r) =>
        r.system === sourceSystem &&
        r.accountId === sourceAccountId &&
        !r.invalid &&
        (r.outcome === 'found' || r.outcome === 'not_found'),
    );
    const sourceRead = sourceReadings.length > 0;
    /** The source system answered and does not have the requested order. */
    const sourceAbsent = sourceRead && !entries.some((e) => e.key === sourceKey);
    interface Res {
      /** The one order the reference proves. */
      key?: string;
      /** Account of the named order cannot be proven: needs a person's choice. */
      ambiguous?: true;
      /** Key used only for counting when the account is unknown. */
      phantom?: string;
      candidates?: Entry[];
    }
    /**
     * A reference names an order. With an account it is exact. Without one it is proven only when the
     * system declares exactly one account (for the request's own number: and that account was read).
     * Anything else is ambiguous and is reported on the row, not guessed.
     */
    const resolveFull = (r: OrderRef): Res => {
      if (r.accountId !== undefined) {
        const k = keyOf(r.system, r.accountId, r.ref);
        seen.add(k);
        return { key: k };
      }
      const accounts = scope.get(r.system)?.accounts ?? [];
      const own = r.system === sourceSystem && r.ref === orderId;
      const hits = byRef.get(`${r.system}\u0000${r.ref}`) ?? [];
      if (accounts.length === 1 && accounts[0] !== undefined) {
        if (!own) return { key: keyOf(r.system, accounts[0], r.ref) };
        if (sourceRead) return { key: sourceKey };
      } else if (!own && accounts.length === 0 && hits.length === 1) {
        return hits[0] ? { key: hits[0].key } : {};
      }
      warnings.add('order-number-not-unique');
      return {
        ambiguous: true,
        phantom: keyOf(r.system, '?', r.ref),
        candidates: own ? entries.filter((e) => e.key === sourceKey) : hits,
      };
    };
    const resolve = (r: OrderRef): string | undefined => resolveFull(r).key;
    const exactRefs = (o: ReadOrder): OrderRef[] => [
      ...(o.linkedTo ?? []),
      ...(o.splitFrom ? [o.splitFrom] : []),
    ];
    // The request's number under another account (or any key but the request's own) is another order.
    const isTwin = (k: string): boolean => {
      const [sys, acc, ref] = k.split('\u0000');
      return sys === sourceSystem && ref === orderId && acc !== sourceAccountId && acc !== '?';
    };
    const isCollision = (e: Entry): boolean =>
      e.system === sourceSystem && e.o.ref === orderId && e.account !== sourceAccountId;

    // Linking: the exact request first, then proven references, until nothing new is linked.
    // A merge names its sources but does not make them copies of the request.
    const linked = new Set<string>([sourceKey]);
    for (let changed = true; changed;) {
      changed = false;
      for (const e of entries) {
        if (isCollision(e)) continue;
        const forward = [...exactRefs(e.o), ...(e.o.mergedFrom ?? [])].some((r) => {
          const k = resolve(r);
          return k !== undefined && linked.has(k);
        });
        if (!linked.has(e.key) && (e.key === sourceKey || forward)) {
          linked.add(e.key);
          changed = true;
        }
        if (linked.has(e.key)) {
          for (const r of exactRefs(e.o)) {
            const k = resolve(r);
            if (k !== undefined && readKeys.has(k) && !linked.has(k) && !isTwin(k)) {
              linked.add(k);
              changed = true;
            }
          }
        }
      }
    }
    // The source answered "no such order" while another system names it: keep the row, ask a person.
    const needsReason = new Map<string, NeedsReason>();
    if (sourceAbsent) {
      for (const e of entries) {
        if (linked.has(e.key) && e.key !== sourceKey && !isCollision(e)) {
          linked.delete(e.key);
          needsReason.set(e.key, 'source-not-found');
        }
      }
    }
    // References that may name the request's order but whose account is not proven: those rows are
    // "needs an account" (never found, never counted).
    const needsAccount = new Set<string>(needsReason.keys());
    const markNeeds = (key: string): void => {
      needsAccount.add(key);
      if (!needsReason.has(key)) needsReason.set(key, 'account-not-proven');
    };
    const linkedRefs = new Set(
      [...linked].map((k) => {
        const [sys, , ref] = k.split('\u0000');
        return `${sys}\u0000${ref}`;
      }),
    );
    for (const e of entries) {
      if (isCollision(e)) continue;
      const mine = linked.has(e.key);
      for (const r of [...exactRefs(e.o), ...(e.o.mergedFrom ?? [])]) {
        const res = resolveFull(r);
        if (res.ambiguous !== true) continue;
        if (!mine && linkedRefs.has(`${r.system}\u0000${r.ref}`)) markNeeds(e.key);
        if (mine && !(e.o.mergedFrom ?? []).includes(r))
          for (const c of res.candidates ?? []) if (!linked.has(c.key)) markNeeds(c.key);
      }
    }
    const linkedList = entries.filter((e) => linked.has(e.key) && !isCollision(e));

    // Same order, several copies: union by exact references only.
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      while ((parent.get(r) ?? r) !== r) r = parent.get(r) ?? r;
      parent.set(k, r);
      return r;
    };
    const union = (a: string, b: string): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    for (const e of linkedList) {
      for (const r of exactRefs(e.o)) {
        const k = resolve(r);
        if (k !== undefined && !isTwin(k)) union(e.key, k);
      }
    }
    const evidenced = new Set<string>([find(sourceKey)]);

    // Entries not linked: say why e-mail would have tempted a link.
    const linkedEmailKeys = new Map<string, boolean>();
    for (const e of linkedList)
      if (e.o.emailKey !== undefined) linkedEmailKeys.set(e.o.emailKey, e.o.emailMasked === true);
    for (const e of entries) {
      if (isCollision(e)) {
        warnings.add('order-number-not-unique');
        continue;
      }
      if (linked.has(e.key) || needsAccount.has(e.key)) continue;
      warnings.add('unlinked-order-ignored');
      if (e.o.emailKey !== undefined && linkedEmailKeys.has(e.o.emailKey)) {
        warnings.add(
          e.o.emailMasked === true && linkedEmailKeys.get(e.o.emailKey) === true
            ? 'masked-email-no-link'
            : 'email-not-identity',
        );
      }
    }
    for (const e of entries)
      if (e.p.extraFields || e.p.badLinks) warnings.add('response-fields-ignored');
    for (const r of readings) {
      if (r.invalid) {
        warnings.add('response-invalid');
        continue;
      }
      if (r.outcome === 'not_found' && r.orders.length > 0) warnings.add('response-invalid');
      if (r.outcome === 'unavailable' && r.reason === 'history-window')
        warnings.add('history-unavailable');
    }

    // Status moved after the read: report, keep the copy.
    for (const rc of parseRechecks(get(input, 'recheck'))) {
      for (const e of linkedList) {
        if (
          e.system === rc.system &&
          e.o.ref === rc.ref &&
          (rc.accountId === undefined || rc.accountId === e.account) &&
          e.o.status !== undefined &&
          e.o.status !== rc.status
        )
          warnings.add('status-changed');
      }
    }

    // Joint delivery, merges, splits.
    for (const e of linkedList) {
      const o = e.o;
      if (o.relatedRefs && o.shipmentId !== undefined) warnings.add('shared-shipment');
      for (const r of o.relatedRefs ?? []) {
        const k = resolve(r);
        if (k === undefined || !readKeys.has(k)) warnings.add('related-order-not-read');
      }
      if (o.mergedFrom) {
        warnings.add('merged-order');
        for (const r of o.mergedFrom) {
          const res = resolveFull(r);
          const k = res.key ?? res.phantom;
          if (k === undefined) continue;
          evidenced.add(find(k));
          if (res.key === undefined || !readKeys.has(res.key))
            warnings.add('related-order-not-read');
        }
      }
      if (o.splitFrom) warnings.add('split-order');
    }

    // A reference of unknown account may be the same order as a known one: take the lower count and
    // say it is a lower bound.
    const resolved = new Set<string>();
    for (const k of evidenced) {
      const [sys, acc, ref] = k.split('\u0000');
      const twin =
        acc === '?' &&
        [...seen].some((x) => {
          const [s2, a2, r2] = x.split('\u0000');
          return s2 === sys && r2 === ref && a2 !== '?';
        });
      if (twin) inexact = true;
      else {
        resolved.add(k);
        if (acc === '?') inexact = true;
      }
    }
    return {
      linkedList,
      needsAccount,
      needsReason,
      resolvedSize: resolved.size,
      inexact,
    };
  };

  // Every key met anywhere is a node of one graph: the request, every read order in every version,
  // every reference (read or not). Every reference of every version is an edge. A reference without
  // an account joins all keys of that system and number. One union-find, linear in the input.
  const nodeParent = new Map<string, string>();
  const nodeFind = (k: string): string => {
    let r = k;
    for (;;) {
      const up = nodeParent.get(r);
      if (up === undefined || up === r) break;
      r = up;
    }
    // Path compression keeps the whole pass near-linear.
    let c = k;
    while (c !== r) {
      const up = nodeParent.get(c) ?? r;
      nodeParent.set(c, r);
      c = up;
    }
    return r;
  };
  const nodeJoin = (a: string, b: string): void => {
    if (!nodeParent.has(a)) nodeParent.set(a, a);
    if (!nodeParent.has(b)) nodeParent.set(b, b);
    const ra = nodeFind(a);
    const rb = nodeFind(b);
    if (ra !== rb) nodeParent.set(ra, rb);
  };
  nodeJoin(sourceKey, sourceKey);
  const byNumber = new Map<string, string[]>();
  const addNumber = (k: string): void => {
    const [sys, , ref] = k.split('\u0000');
    const id = `${sys}\u0000${ref}`;
    const list = byNumber.get(id);
    if (list) list.push(k);
    else byNumber.set(id, [k]);
  };
  addNumber(sourceKey);
  for (const g of groups) {
    nodeJoin(g.key, g.key);
    addNumber(g.key);
  }
  const edgeRefs = (p: Parsed): OrderRef[] => [
    ...(p.order.linkedTo ?? []),
    ...(p.order.splitFrom ? [p.order.splitFrom] : []),
    ...(p.order.mergedFrom ?? []),
    ...(p.order.relatedRefs ?? []),
  ];
  for (const g of groups)
    for (const p of g.options)
      for (const r of edgeRefs(p))
        if (r.accountId !== undefined) {
          const k = keyOf(r.system, r.accountId, r.ref);
          if (!nodeParent.has(k)) addNumber(k);
          nodeJoin(g.key, k);
        }
  for (const g of groups)
    for (const p of g.options)
      for (const r of edgeRefs(p))
        if (r.accountId === undefined) {
          const id = `${r.system}\u0000${r.ref}`;
          const accounts = scope.get(r.system)?.accounts ?? [];
          const targets = new Set<string>([
            keyOf(r.system, '?', r.ref),
            ...(byNumber.get(id) ?? []),
            ...accounts.map((a) => keyOf(r.system, a, r.ref)),
          ]);
          for (const k of targets) nodeJoin(g.key, k);
        }
  const sourceComp = nodeFind(sourceKey);
  const inSourceComp = (k: string): boolean => nodeParent.has(k) && nodeFind(k) === sourceComp;
  // A contradiction anywhere in the request's component: nothing in it is proven or counted, except
  // the number of the request itself. Components that do not touch the request are not looked at.
  const contradiction = groups.some((g) => g.conflict && inSourceComp(g.key));
  const evalEntries = groups.flatMap((g) => {
    const p = g.options[0];
    if (!p) return [];
    if (g.key === sourceKey) return [entryOf(g, p)];
    if (inSourceComp(g.key) ? contradiction : g.conflict) return [];
    return [entryOf(g, p)];
  });
  const res = evaluate(evalEntries);
  // A contradicting order outside the request's component is left out of the evaluation, but it
  // is still an unlinked order that was read.
  if (groups.some((g) => g.key !== sourceKey && !inSourceComp(g.key) && g.conflict))
    warnings.add('unlinked-order-ignored');
  const entries: Entry[] = groups.flatMap((g) => {
    const p = g.options[0];
    return p ? [entryOf(g, p)] : [];
  });
  const foundKeys = new Set(res.linkedList.map((e) => e.key));
  const needsReason = new Map<string, NeedsReason>(res.needsReason);
  for (const k of res.needsAccount)
    if (!needsReason.has(k)) needsReason.set(k, 'account-not-proven');
  if (contradiction)
    for (const e of entries)
      if (inSourceComp(e.key) && (e.key !== sourceKey || conflictKeys.has(e.key))) {
        needsReason.set(e.key, 'readings-differ');
        foundKeys.delete(e.key);
      }
  const needsAccount = new Set(needsReason.keys());
  const linkedList = entries.filter((e) => foundKeys.has(e.key));
  const inexact = res.inexact;
  const distinctMin = readings.length === 0 || res.linkedList.length > 0 ? res.resolvedSize : 0;

  // Copies: every account of a system is its own line, so one account's answer never hides another's.
  const cards = parseCards(get(input, 'manualCards'));
  const copies: PlanCopy[] = [];
  for (const system of SYSTEMS) {
    const sc = scope.get(system);
    const access = sc?.access ?? 'none';
    if (access === 'manual' || access === 'none') {
      // One line and one card per account: a card for one account never closes another.
      const accounts = sc?.accounts ?? [];
      for (const account of accounts.length > 0 ? accounts : [undefined]) {
        const card = cards.find(
          (c) =>
            c.system === system &&
            (c.accountId === account || (c.accountId === undefined && accounts.length <= 1)),
        );
        warnings.add(
          card?.role !== undefined && card.source !== undefined
            ? 'manual-card'
            : 'manual-card-incomplete',
        );
        copies.push({
          system,
          ...(account !== undefined ? { accountId: account } : {}),
          orderRef: null,
          state: 'manual',
        });
      }
      continue;
    }
    const needs = entries.filter((e) => e.system === system && needsAccount.has(e.key));
    const withLinked = [...linkedList.filter((e) => e.system === system), ...needs].map(
      (e) => e.account,
    );
    const accounts =
      system === sourceSystem
        ? [...new Set([sourceAccountId, ...withLinked])]
        : [...new Set([...(sc?.accounts ?? []), ...withLinked])];
    // A declared system never disappears from the plan: without an account it is one line.
    for (const account of accounts.length > 0 ? accounts : [undefined]) {
      const found = linkedList.filter((e) => e.system === system && e.account === account);
      const unproven = needs.filter((e) => e.account === account);
      for (const e of unproven)
        copies.push({
          system,
          ...(account !== undefined ? { accountId: account } : {}),
          orderRef: e.o.ref,
          state: 'needs_account',
          reason: needsReason.get(e.key) ?? 'account-not-proven',
        });
      if (found.length > 0) {
        for (const e of found)
          copies.push({
            system,
            ...(account !== undefined ? { accountId: account } : {}),
            orderRef: e.o.ref,
            state: 'found',
          });
        continue;
      }
      if (unproven.length > 0) continue;
      let state: CopyState = 'to_check';
      for (const r of readings.filter((x) => x.system === system && x.accountId === account)) {
        const s: CopyState = r.invalid || r.outcome === 'unavailable' ? 'unavailable' : 'not_found';
        if (STATE_RANK[s] > STATE_RANK[state]) state = s;
      }
      const mismatch = mismatched.has(system);
      if (mismatch && STATE_RANK.unavailable > STATE_RANK[state]) state = 'unavailable';
      copies.push({
        system,
        ...(account !== undefined
          ? { accountId: account }
          : { reason: 'no-account-declared' as const }),
        orderRef: system === sourceSystem && account === sourceAccountId ? orderId : null,
        state,
      });
      if (state === 'not_found' || (state === 'unavailable' && !mismatch))
        warnings.add('absence-not-proof');
    }
  }

  const distinctOrders = contradiction ? null : distinctMin;
  copies.sort((a, b) =>
    a.system === b.system
      ? (a.accountId ?? '').localeCompare(b.accountId ?? '') ||
        (a.orderRef ?? '').localeCompare(b.orderRef ?? '') ||
        a.state.localeCompare(b.state)
      : SYSTEMS.indexOf(a.system) - SYSTEMS.indexOf(b.system),
  );
  const plan: OrderPlan = {
    orderId,
    copies,
    distinctOrders,
    people,
    warnings: [...warnings].sort(),
    writes: 0,
  };
  if (contradiction) plan.distinctOrdersReason = 'readings-differ';
  else if (inexact) plan.distinctOrdersAtLeast = true;
  if (stop) plan.stop = stop;
  return plan;
}
