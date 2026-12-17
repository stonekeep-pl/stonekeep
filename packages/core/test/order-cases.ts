/**
 * Cases for the order-copy reconciliation (task 10): for ONE exact order id, which copies of the
 * same order may exist in the shop, in Base.com and in Allegro. Expectations come from the
 * requirements, not from an implementation. All data is synthetic; a mock never shows how a real
 * provider answers. Inputs live in `fixtures/orders/*.json` (see the README there for the shape).
 *
 * Rules every case relies on:
 *  - a copy is linked to the requested order only by an exact id or an explicit cross reference
 *    (`linkedTo`, `splitFrom`, `mergedFrom`); e-mail, masked e-mail and buyer id never link;
 *  - `people` is `null` ("nie ustalono") unless a responsible person confirmed it in the request;
 *    copies and orders are never summed into people;
 *  - a not found answer, an unavailable history or a manual card is not proof that no copy exists;
 *  - a seller account outside the configured scope stops the run (another company's order);
 *  - `writes` is always 0: the tool only plans and reports.
 * `copies` are compared as a set sorted by system and orderRef; `orderRef` is null where no exact
 * reference of that copy is known. `distinctOrders` counts orders evidenced, not orders read.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export type CopyState =
  'to_check' | 'found' | 'not_found' | 'unavailable' | 'manual' | 'needs_account';
export type OrderSystem = 'shop' | 'base' | 'allegro';

export interface ExpectedCopy {
  system: OrderSystem;
  /** Optional: compared only in cases that state it (accounts are separate lines). */
  accountId?: string;
  orderRef: string | null;
  state: CopyState;
}

export interface OrderExpect {
  copies: ExpectedCopy[];
  distinctOrders: number | null;
  /** null = "nie ustalono"; a number only when the request carries a confirmation. */
  people: number | null;
  warnings: string[];
  writes: 0;
  stop?: 'seller-account-mismatch' | 'invalid-order-id';
}

export interface OrderCase {
  file: string;
  input: unknown;
  expect: OrderExpect;
}

const dir = fileURLToPath(new URL('../../../fixtures/orders/', import.meta.url));
/** JSON.parse keeps `__proto__` as an own key, which the hostile fixture depends on. */
const load = (file: string): unknown => JSON.parse(readFileSync(dir + file, 'utf8'));

const A1 = 'a1111111-0000-4000-8000-000000000001';
const copy = (system: OrderSystem, orderRef: string | null, state: CopyState): ExpectedCopy => ({
  system,
  orderRef,
  state,
});
const shop = (state: CopyState = 'found', ref: string | null = '1001') => copy('shop', ref, state);
const baseManual = () => copy('base', null, 'manual');
const allegro = (state: CopyState, ref: string | null = null) => copy('allegro', ref, state);
const A2 = 'a2222222-0000-4000-8000-000000000002';

const c = (file: string, expect: Omit<OrderExpect, 'writes'>): OrderCase => ({
  file,
  input: load(file),
  expect: { ...expect, writes: 0 },
});

export const ORDER_CASES: OrderCase[] = [
  // Plan only: nothing was read. Adapter systems are still to be checked, the manual one is a card.
  c('00-plan-only.json', {
    copies: [shop('to_check'), baseManual(), allegro('to_check')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card'],
  }),

  // Three copies, one order. Equal masked e-mails are not used; people stay unknown.
  c('01-three-copies-people-unknown.json', {
    copies: [shop(), copy('base', 'B-5001', 'found'), allegro('found', A1)],
    distinctOrders: 1,
    people: null,
    warnings: [],
  }),

  // Same evidence, but a responsible role confirmed one person: only then people = 1.
  c('02-three-copies-person-confirmed.json', {
    copies: [shop(), copy('base', 'B-5001', 'found'), allegro('found', A1)],
    distinctOrders: 1,
    people: 1,
    warnings: [],
  }),

  // Joint delivery: order 1002 shares a parcel but is another order; it is named, never read
  // (no bulk reads), and not counted as a copy.
  c('03-joint-delivery.json', {
    copies: [shop(), baseManual(), allegro('found', A1)],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'shared-shipment', 'related-order-not-read'],
  }),

  // Base merged two Allegro purchases: the Base order is a copy of both, so two orders are
  // evidenced, the second is not read, and two purchases are not turned into two people.
  c('04-merged-in-base.json', {
    copies: [shop('to_check', null), copy('base', 'B-6001', 'found'), allegro('found', A1)],
    distinctOrders: 2,
    people: null,
    warnings: ['merged-order', 'related-order-not-read'],
  }),

  // Split: one shop order became two Base orders; that is still one order, two parts.
  c('05-split-order.json', {
    copies: [
      shop(),
      copy('base', 'B-7001', 'found'),
      copy('base', 'B-7002', 'found'),
      allegro('to_check'),
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['split-order'],
  }),

  // The same event twice must not create a second copy or a second order.
  c('06-event-delivered-twice.json', {
    copies: [shop(), baseManual(), allegro('found', A1)],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'duplicate-event'],
  }),

  // Another seller account's order: stop, show nothing from it, never count it.
  c('07-seller-account-mismatch.json', {
    copies: [shop(), baseManual(), allegro('unavailable')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card'],
    stop: 'seller-account-mismatch',
  }),

  // Order too old for the provider: unavailable, which does not prove there is no copy.
  c('08-history-unavailable.json', {
    copies: [shop(), baseManual(), allegro('unavailable')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'history-unavailable', 'absence-not-proof'],
  }),

  // Status moved after reading: report the change, keep the copy, do not act on the old status.
  c('09-status-changed-between-read-and-plan.json', {
    copies: [shop(), baseManual(), allegro('found', A1)],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'status-changed'],
  }),

  // No exact-id method (or no adapter): a manual card with source and role, no guessing.
  c('10-provider-without-exact-id.json', {
    copies: [shop(), baseManual(), allegro('to_check')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card'],
  }),

  // A card without a responsible role is incomplete: a person must be named before it counts.
  c('11-manual-card-incomplete.json', {
    copies: [shop(), baseManual(), allegro('to_check')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card-incomplete'],
  }),

  // Equal masked e-mail, no explicit link: no linking, not a copy, people unknown.
  c('12-masked-email-equal-no-link.json', {
    copies: [shop(), baseManual(), allegro('not_found')],
    distinctOrders: 1,
    people: null,
    warnings: [
      'manual-card',
      'unlinked-order-ignored',
      'masked-email-no-link',
      'absence-not-proof',
    ],
  }),

  // Same e-mail key, different buyer ids, no explicit link: e-mail alone is no identity.
  c('13-same-email-different-buyer-ids.json', {
    copies: [shop(), baseManual(), allegro('not_found')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'unlinked-order-ignored', 'email-not-identity', 'absence-not-proof'],
  }),

  // Order number 1001 exists in two shops of the same company; the second is another order.
  c('14-same-number-two-shops.json', {
    // The Allegro link names "shop 1001" without an account and the shop has two accounts: the
    // reference is not proven, so the Allegro row needs a choice of account (not found).
    copies: [
      { ...shop(), accountId: 'shop-a' },
      { ...baseManual(), accountId: 'base-a' },
      { ...allegro('needs_account', A1), accountId: 'allegro-a' },
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'order-number-not-unique'],
  }),

  // The same, but the link carries accountId shop-a: proven, so the Allegro copy is found.
  c('14b-same-number-two-shops-with-account.json', {
    copies: [
      { ...shop(), accountId: 'shop-a' },
      { ...baseManual(), accountId: 'base-a' },
      { ...allegro('found', A1), accountId: 'allegro-a' },
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'order-number-not-unique'],
  }),

  // Whitespace is trimmed; leading zeros are kept, so "123" is another order than "000123".
  c('15-id-whitespace-and-leading-zeros.json', {
    copies: [shop('found', '000123'), baseManual(), allegro('not_found')],
    distinctOrders: 1,
    people: null,
    warnings: [
      'manual-card',
      'order-id-normalised',
      'order-id-leading-zeros',
      'unlinked-order-ignored',
      'absence-not-proof',
    ],
  }),

  // Control characters and path separators are not an order id: stop before any read.
  c('16-id-invalid.json', {
    copies: [],
    distinctOrders: 0,
    people: null,
    warnings: [],
    stop: 'invalid-order-id',
  }),

  // Hostile body: extra fields, HTML, __proto__/constructor keys are dropped, not interpreted.
  c('17-hostile-extra-fields.json', {
    copies: [shop(), baseManual(), allegro('found', A1)],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'response-fields-ignored'],
  }),

  // Hostile order ref (HTML) is not a valid id: the answer is unusable, not a copy.
  c('18-hostile-id.json', {
    copies: [shop(), baseManual(), allegro('unavailable')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'response-invalid', 'absence-not-proof'],
  }),

  // Not found is not proof that no copy exists.
  c('19-not-found-is-not-proof.json', {
    copies: [shop(), baseManual(), allegro('not_found')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'absence-not-proof'],
  }),

  // Nothing found anywhere: zero orders evidenced, still no claim that none exists.
  c('20-nothing-found-anywhere.json', {
    copies: [shop('not_found'), baseManual(), allegro('not_found')],
    distinctOrders: 0,
    people: null,
    warnings: ['manual-card', 'absence-not-proof'],
  }),

  // Allegro replaces the checkout form id when the buyer merges purchases (research/orders/allegro.md),
  // so the stored id may stop resolving: not found, and still no proof that no copy exists.
  c('22-allegro-id-merged-away.json', {
    copies: [shop('to_check', null), baseManual(), allegro('not_found', A1)],
    distinctOrders: 0,
    people: null,
    warnings: ['manual-card', 'absence-not-proof'],
  }),

  // Writes are off: a request asking for them is ignored and reported, writes stays 0.
  c('21-write-requested.json', {
    copies: [shop(), baseManual(), allegro('to_check')],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'write-request-ignored'],
  }),

  // Same order number in two shop accounts and the same Base number in two Base accounts: an
  // account is part of the identity, so only the explicitly linked copy counts and nothing is
  // overwritten by the other account's order.
  c('23-two-accounts-same-number.json', {
    copies: [
      { ...shop(), accountId: 'shop-a' },
      { ...copy('base', '5001', 'found'), accountId: 'base-1' },
      { ...copy('base', null, 'not_found'), accountId: 'base-2' },
      { ...allegro('to_check'), accountId: 'allegro-a' },
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['order-number-not-unique', 'unlinked-order-ignored', 'absence-not-proof'],
  }),

  // A Base technical merge of A1 and A2, where A1 is already the shop order: two orders evidenced,
  // not three (the merge does not turn its sources into copies of the request).
  c('24-merge-no-double-count.json', {
    copies: [shop(), copy('base', 'B-6001', 'found'), allegro('found', A1)],
    distinctOrders: 2,
    people: null,
    warnings: ['merged-order', 'related-order-not-read'],
  }),

  // Every account of a system is a line of its own: an unavailable second Allegro account is not
  // hidden behind the first account's found.
  c('25-accounts-separate.json', {
    copies: [
      { ...shop(), accountId: 'shop-a' },
      { ...baseManual(), accountId: 'base-a' },
      { ...allegro('found', A1), accountId: 'al-1' },
      { ...allegro('unavailable'), accountId: 'al-2' },
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card', 'absence-not-proof'],
  }),

  // The request itself names an account that is not ours: stop and show nothing, not even the
  // copies other systems returned.
  c('26-source-account-foreign.json', {
    copies: [],
    distinctOrders: 0,
    people: null,
    warnings: [],
    stop: 'seller-account-mismatch',
  }),

  // The same event id and time for two different orders is not a duplicate.
  c('27-same-event-two-orders.json', {
    copies: [shop(), baseManual(), allegro('found', A1), allegro('found', A2)],
    distinctOrders: 1,
    people: null,
    warnings: ['manual-card'],
  }),

  // A merge that names one source is still a merge; the absorbed order is evidenced, not read.
  c('28-merge-single-source.json', {
    copies: [shop(), copy('base', 'B-1', 'found'), allegro('to_check')],
    distinctOrders: 2,
    people: null,
    warnings: ['merged-order', 'related-order-not-read'],
  }),

  // shop 1001 names base 5001 without an account; base-1 was not read, base-2 has its own 5001:
  // that row needs a choice of account and is not taken for a copy.
  c('29-reference-without-account-unread-account.json', {
    copies: [
      { ...shop(), accountId: 'shop-a' },
      { ...copy('base', null, 'to_check'), accountId: 'base-1' },
      { ...copy('base', '5001', 'needs_account'), accountId: 'base-2' },
      { ...allegro('to_check'), accountId: 'allegro-a' },
    ],
    distinctOrders: 1,
    people: null,
    warnings: ['order-number-not-unique'],
  }),
];
