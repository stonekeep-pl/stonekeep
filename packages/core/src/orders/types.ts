/**
 * Order-copy reconciliation for ONE exact order id (task 10). The tool plans and reports; it never
 * writes (`writes` is always 0) and never reads more than the requested id. Shapes here carry
 * identifiers, states and counts only, never names, addresses, phones or e-mails.
 */
export type OrderSystem = 'shop' | 'base' | 'allegro';
/** needs_account: a reference without an account that cannot be proven; a person must choose. */
export type CopyState =
  'to_check' | 'found' | 'not_found' | 'unavailable' | 'manual' | 'needs_account';
export type AccessMode = 'local' | 'adapter' | 'manual' | 'none';
export type ReadOutcome = 'found' | 'not_found' | 'unavailable';

export type OrderStop = 'seller-account-mismatch' | 'invalid-order-id';

export type OrderWarning =
  | 'manual-card'
  | 'manual-card-incomplete'
  | 'absence-not-proof'
  | 'history-unavailable'
  | 'duplicate-event'
  | 'status-changed'
  | 'merged-order'
  | 'split-order'
  | 'shared-shipment'
  | 'related-order-not-read'
  | 'unlinked-order-ignored'
  | 'masked-email-no-link'
  | 'email-not-identity'
  | 'order-number-not-unique'
  | 'order-id-normalised'
  | 'order-id-leading-zeros'
  | 'response-fields-ignored'
  | 'response-invalid'
  | 'write-request-ignored'
  | 'order-version-newest'
  | 'order-readings-differ';

export interface OrderRef {
  system: OrderSystem;
  ref: string;
  /**
   * Seller account of that order. Without it a reference is proven only when the system declares
   * exactly one account (and, for the request's own number, that account was read); otherwise
   * the row is `needs_account`.
   */
  accountId?: string;
}

export interface OrderRequest {
  /** Raw id as typed; surrounding whitespace is trimmed, nothing else is changed. */
  orderId: string;
  sourceSystem: OrderSystem;
  sourceAccountId: string;
  now: string;
  /** Anything but false is ignored and reported; the tool does not write. */
  writes?: boolean;
  /** Only a responsible role can establish how many people the copies belong to. */
  confirmation?: { people: number; by: string; at: string };
}

export interface SystemScope {
  /** Our seller accounts in that system; anything else is another company's data. */
  accounts: string[];
  access: AccessMode;
}

export interface ManualCard {
  system: OrderSystem;
  /** Seller account the card covers; required when the system has several accounts. */
  accountId?: string;
  /** Where the check was made (a screen, a panel, a report). */
  source?: string;
  /** Responsible role that made it. A card without a role is incomplete. */
  role?: string;
  at?: string;
}

/** A copy as read: minimal, no personal values. `emailKey` is an opaque comparison key. */
export interface ReadOrder {
  ref: string;
  sellerAccountId: string;
  status?: string;
  createdAt?: string;
  /** Version date, when the provider gives one: the newest reading of an order wins. */
  updatedAt?: string;
  revision?: string;
  emailMasked?: boolean;
  emailKey?: string;
  buyerId?: string;
  technical?: boolean;
  linkedTo?: OrderRef[];
  splitFrom?: OrderRef;
  mergedFrom?: OrderRef[];
  shipmentId?: string;
  relatedRefs?: OrderRef[];
}

export interface Reading {
  system: OrderSystem;
  accountId: string;
  at: string;
  outcome: ReadOutcome;
  reason?: string;
  /** Dedupe key of the source event (Allegro: event type plus occurredAt). */
  eventId?: string;
  orders: ReadOrder[];
}

export interface Recheck {
  system: OrderSystem;
  ref: string;
  accountId?: string;
  status: string;
  at: string;
}

export interface PlanInput {
  request: OrderRequest;
  scope: Partial<Record<OrderSystem, SystemScope>>;
  manualCards?: ManualCard[];
  readings?: Reading[];
  recheck?: Recheck[];
}

export type CopyReason =
  'no-account-declared' | 'account-not-proven' | 'source-not-found' | 'readings-differ';

export interface PlanCopy {
  system: OrderSystem;
  /** Seller account the copy lives in; absent for a manual card. */
  accountId?: string;
  /** Exact reference of that copy, null when none is known. */
  orderRef: string | null;
  state: CopyState;
  /** Why the line is not proven: no account declared, account not proven, or a contradiction. */
  reason?: CopyReason;
}

export interface OrderPlan {
  /** Normalised id; null when the request id is not usable. */
  orderId: string | null;
  copies: PlanCopy[];
  /** Orders evidenced, not orders read. Never a count of people. */
  /** null when readings of an order tied to the request contradict: nothing is counted. */
  distinctOrders: number | null;
  /** Why distinctOrders is null. */
  distinctOrdersReason?: 'readings-differ';
  /** True when some reference had no known account: distinctOrders is then a lower bound. */
  distinctOrdersAtLeast?: true;
  /** null = "nie ustalono"; a number only from a confirmation by a responsible role. */
  people: number | null;
  warnings: OrderWarning[];
  writes: 0;
  stop?: OrderStop;
}
