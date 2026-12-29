/**
 * Contract of the local WooCommerce report (version 1).
 *
 * The shop creates the report about one request and a person imports the file into Stonekeep. It
 * says where data was found and how much, never what it is. Left out on purpose, because each can
 * lead to a person: e-mail (also hashed, a guess can be checked), WordPress user id, order numbers,
 * order dates and amounts, payment gateway, city or country, note text, shop name and address.
 *
 * The file is still about somebody once it is attached to a request: keep it with the case.
 * Sources for every rule: research/woocommerce/woocommerce-data.md.
 */
import { z } from 'zod';

export const WOO_REPORT_KIND = 'stonekeep-woo-report';
export const WOO_REPORT_VERSION = 1;

/** Every report lists every group once, so a missing group cannot pass for "nothing found". */
export const WOO_GROUPS = [
  /** WordPress account of the person: 0 or 1. */
  'account',
  /** `shop_order` records in any status, each counted once, also when two storages hold it. */
  'orders',
  /** `shop_order_refund` records. They carry no customer, only a parent order. */
  'refunds',
  /** Orders with a delivery address. The recipient may be somebody else. */
  'shipping',
  /** Order notes: comments of type `order_note`. Free text. */
  'notes',
  /** Saved payment tokens. They exist only for accounts. */
  'tokens',
  /** Download permissions. */
  'downloads',
  /** Live session rows. A guest's row has a random key. */
  'sessions',
  /** Rows of `wc_customer_lookup`: an account and a guest with one e-mail can have one each. */
  'analytics',
  /** Data of extensions Stonekeep does not know. Never counted. */
  'unknown_extension',
] as const;
export type WooGroupId = (typeof WOO_GROUPS)[number];

/** How the records of a group were tied to the person. */
export const WOO_MATCHES = [
  /** By the account an administrator confirmed. */
  'account_id',
  /** By the e-mail given in the request. Proves the address, not the person. */
  'email',
  /** Both searches, each record once. */
  'account_id_or_email',
  /** Through the orders already found (refunds, delivery, notes). */
  'parent_order',
  /** Not searched. */
  'none',
] as const;
export type WooMatch = (typeof WOO_MATCHES)[number];

/** The links each group's table allows, besides `none`. */
export const WOO_GROUP_MATCHES = {
  account: ['account_id', 'email'],
  orders: ['account_id', 'email', 'account_id_or_email'],
  refunds: ['parent_order'],
  shipping: ['parent_order'],
  notes: ['parent_order'],
  tokens: ['account_id'],
  downloads: ['account_id', 'email', 'account_id_or_email', 'parent_order'],
  sessions: ['account_id'],
  analytics: ['account_id', 'email', 'account_id_or_email'],
  unknown_extension: [],
} as const satisfies Record<WooGroupId, readonly WooMatch[]>;

/** Groups found through orders: whatever the order search missed is missing here too. */
const ORDER_BASED = ['orders', 'refunds', 'shipping', 'notes'] as const;

/**
 * Why a number is missing or cannot be trusted, and the groups each reason may be attached to.
 * `report` marks reasons that concern the whole report.
 */
export const WOO_LIMITS = {
  // The search could not run.
  not_permitted: WOO_GROUPS,
  query_failed: WOO_GROUPS,
  /** Table or function missing in this version or configuration. */
  not_available: WOO_GROUPS,
  /** Stopped at a safety limit; a partial number is not reported. */
  too_many_records: WOO_GROUPS,

  // Who the records belong to.
  account_not_confirmed: [
    'account',
    'tokens',
    'downloads',
    'sessions',
    'analytics',
    ...ORDER_BASED,
  ],
  /** Only orders of the account were searched; orders without an account were not. */
  guest_orders_not_checked: ['downloads', ...ORDER_BASED],
  /** The account was used with other addresses; guest orders under them were not searched. */
  old_email_possible: ['downloads', 'analytics', ...ORDER_BASED],
  /** Several people may use the address. A person has to decide. */
  shared_email_possible: ['downloads', 'analytics', ...ORDER_BASED],

  // What the number does not cover.
  /** The usual WooCommerce query leaves the trash out. */
  trashed_orders_not_checked: ORDER_BASED,
  /** Notes were counted, not read. */
  note_text_not_read: ['notes'],
  /** The payment provider keeps its own copy, which deleting a token here may not remove. */
  tokens_at_provider_not_checked: ['tokens'],
  /** Download log rows hold an IP address and were not counted. */
  download_log_not_counted: ['downloads'],
  /** Guest sessions have a random key; finding one would mean reading all of them. */
  guest_sessions_not_attributable: ['sessions'],
  /** Analytics are filled in the background and can lag behind orders. */
  analytics_may_lag: ['analytics'],
  /** Always present: an extension may keep data without registering anything. */
  extension_data_not_countable: ['unknown_extension'],

  // The whole report.
  other_sites_not_checked: ['report'],
  /** The non-authoritative order storage may hold data the counts do not show. */
  second_copy_not_checked: ['report'],
  /** After anonymisation an order has no account and no real e-mail, so it belongs to nobody. */
  anonymised_orders_not_attributable: ['report'],
  /** Orders left in a status that no active plugin registers any more are not found. */
  unregistered_statuses_not_checked: ['report'],
  stock_notifications_not_counted: ['report'],
  /** Saved shopping lists of an account, since WooCommerce 11. */
  shopper_lists_not_counted: ['report'],
  coupon_usage_not_counted: ['report'],
  reviews_not_counted: ['report'],
  logs_not_checked: ['report'],
  backups_not_checked: ['report'],
  /** Couriers, payment, invoicing and mailing systems that received the data. */
  recipients_not_checked: ['report'],
} as const satisfies Record<string, readonly (WooGroupId | 'report')[]>;
export type WooLimit = keyof typeof WOO_LIMITS;

/** The search did not finish, so a number next to one of these is not a number. */
export const WOO_FAILED_SEARCH: readonly WooLimit[] = [
  'not_permitted',
  'query_failed',
  'not_available',
  'too_many_records',
];

/** No report of this version looks here. The plan adds them when the file leaves them out. */
export const WOO_NEVER_CHECKED: readonly WooLimit[] = [
  'unregistered_statuses_not_checked',
  'stock_notifications_not_counted',
  'shopper_lists_not_counted',
  'coupon_usage_not_counted',
  'reviews_not_counted',
  'logs_not_checked',
  'backups_not_checked',
  'recipients_not_checked',
];

const limit = z.enum(Object.keys(WOO_LIMITS) as [WooLimit, ...WooLimit[]]);
const limitFits = (code: WooLimit, place: WooGroupId | 'report'): boolean =>
  (WOO_LIMITS[code] as readonly string[]).includes(place);

/**
 * Privacy tools registered by WordPress 7.2 and WooCommerce 11.3.2. The shop plugin reports the
 * rest; the importer should compare again, because either list can be older than the shop.
 */
export const WOO_KNOWN_EXPORTERS: readonly string[] = [
  'wordpress-user',
  'wordpress-comments',
  'wordpress-media',
  'woocommerce-customer-data',
  'woocommerce-customer-orders',
  'woocommerce-customer-downloads',
  'woocommerce-customer-tokens',
  'woocommerce-shopper-lists',
];
export const WOO_KNOWN_ERASERS: readonly string[] = [
  'wordpress-comments',
  'woocommerce-customer-data',
  'woocommerce-customer-orders',
  'woocommerce-customer-downloads',
  'woocommerce-customer-tokens',
  'woocommerce-customer-stock-notifications',
  'woocommerce-shopper-lists',
];

/** Groups whose records can describe somebody other than the customer. */
const THIRD_PARTY_GROUPS: readonly WooGroupId[] = [
  'refunds',
  'shipping',
  'notes',
  'unknown_extension',
];

const count = z.number().int().nonnegative().max(10_000_000);
/** Version 4 only: version 1 contains the machine's network address. */
const randomId = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    'not_random_uuid',
  );
const productVersion = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,3}){1,3}(-[a-z0-9.]{1,20})?$/i, 'bad_version');
/** An identifier written by a programmer. No `@`, spaces or six digits: those may be a person. */
const technicalName = z
  .string()
  .regex(/^(?!(?:.*\d){6})[a-z0-9_][a-z0-9._-]{0,79}$/i, 'not_a_technical_name');
const uniqueNames = z
  .array(technicalName)
  .max(200)
  .refine((a) => new Set(a).size === a.length, 'repeated_name');
const uniqueLimits = z.array(limit).refine((a) => new Set(a).size === a.length, 'repeated_limit');

const groupSchema = z
  .object({
    id: z.enum(WOO_GROUPS),
    /** `null` means "not known" and is never shown as zero. */
    count: count.nullable(),
    /** Repeats what `count` says, so a reader cannot mistake a missing number for zero. */
    measured: z.boolean(),
    /** The strength of the link decides whether a person must confirm it. */
    matchedBy: z.enum(WOO_MATCHES),
    /** Records may describe somebody else: a person reads them before anything is handed over. */
    containsThirdPartyRisk: z.boolean(),
    /** A measured count with limits may be incomplete or include another person. */
    limits: uniqueLimits,
  })
  .strict();

const storageSchema = z
  .object({
    /** `unknown` also covers a shop with its own order storage. */
    mode: z.enum(['hpos', 'legacy', 'both_in_sync', 'unknown']),
    /** The storage WooCommerce reads. Orders are counted there only, never in both. */
    authoritative: z.enum(['hpos', 'legacy']).nullable(),
    /** A stale second copy keeps personal data after the first one is anonymised. */
    secondCopy: z.enum(['absent', 'in_sync', 'may_differ', 'unknown']),
    /** Orders of the whole shop waiting for synchronisation. Says nothing about the person. */
    ordersPendingSync: count.nullable(),
  })
  .strict();

const personSchema = z
  .object({
    /** `account_confirmed`: an administrator checked that the account belongs to the requester. */
    basis: z.enum(['account_confirmed', 'email_only']),
    /** Signals only, e.g. several names on the orders. No signal does not prove one person. */
    sharedEmail: z.enum(['possible', 'no_signal', 'not_checked']),
    /** Orders of the account carry another e-mail. The addresses are not reported. */
    otherEmailsOnAccount: z.boolean().nullable(),
  })
  .strict();

/** Shows which orders need a decision about identity before they enter a plan. */
const orderLinksSchema = z
  .object({
    /** Orders of the confirmed account. */
    account: count.nullable(),
    /** Orders without an account, with the e-mail from the request. */
    guestWithEmail: count.nullable(),
    /** The same e-mail, but the order belongs to an account nobody confirmed. Not in `orders`. */
    otherAccountWithEmail: count.nullable(),
  })
  .strict();

/** Splits `orders` by what may stop a deletion. Counts only: a date or amount could identify. */
const statusesSchema = z
  .object({
    /** pending, processing, on-hold: the contract is still being performed. */
    open: count,
    /** completed, cancelled, refunded, failed. */
    closed: count,
    /** checkout-draft: an unfinished purchase. */
    draft: count,
    /** Statuses added by extensions. Their meaning is not known. */
    other: count,
    trashed: count.nullable(),
    /** `null` when the administrator has not set a period. Stonekeep does not suggest one. */
    claimsPeriod: z
      .object({
        /** Set by the shop, so that the reader sees what was counted. Not legal advice. */
        months: z.number().int().min(1).max(240),
        /** Closed orders whose completion date, or creation date without one, is in the period. */
        count,
      })
      .strict()
      .nullable(),
  })
  .strict();

/**
 * Facts about the shop, not about the person. A name never comes with a count: "this person has
 * records in the clinic booking extension" would already reveal something about health.
 */
const unrecognisedSchema = z
  .object({
    exporters: uniqueNames,
    erasers: uniqueNames,
    /** Order types of extensions, e.g. `shop_subscription`. Not included in `orders`. */
    orderTypes: uniqueNames,
    /** Fields an extension added to the orders or the account of the person. Missing before 0.2.0. */
    fields: uniqueNames.optional(),
    /** Tables of extensions with columns that may hold a person. Missing before 0.2.0. */
    tables: uniqueNames.optional(),
    /** Names left out because they did not look like technical names. */
    omittedNames: count,
  })
  .strict();

const shape = z
  .object({
    /** Stops another JSON file from being imported by mistake. */
    kind: z.literal(WOO_REPORT_KIND),
    version: z.literal(WOO_REPORT_VERSION),
    /** The shop only read data to make this report. WordPress erasers were not called. */
    read_only: z.literal(true),
    /** Random, new for each report. Detects a second import of one file. */
    reportId: randomId,
    /** Random, made once per shop and kept in its rules file, so the plugin stores nothing. */
    shopId: randomId,
    /** Random id issued by Stonekeep for the request. `null`: a person must link the file. */
    requestRef: randomId.nullable(),
    /** UTC. Counts get old; the importer decides when a new report is needed. */
    createdAt: z.string().datetime({ message: 'not_utc_instant' }),
    /** Queries and registered tools differ between versions. */
    versions: z
      .object({ plugin: productVersion, woocommerce: productVersion, wordpress: productVersion })
      .strict(),
    /** In a network accounts are shared, orders are not. A report covers one site. */
    multisite: z.boolean(),
    storage: storageSchema,
    person: personSchema,
    groups: z.array(groupSchema).length(WOO_GROUPS.length),
    /** `null` when orders were not measured. */
    orderLinks: orderLinksSchema.nullable(),
    statuses: statusesSchema.nullable(),
    unrecognised: unrecognisedSchema,
    limits: uniqueLimits,
  })
  .strict();

type Shape = z.output<typeof shape>;
/** Messages are fixed codes: they may be printed, so they never repeat a value from the file. */
type Fail = (path: (string | number)[], code: string) => void;

function checkGroups(r: Shape, fail: Fail): void {
  const seen = new Set<WooGroupId>();
  const ordersMeasured = r.groups.some((g) => g.id === 'orders' && g.measured);
  r.groups.forEach((g, i) => {
    const at = (key: string): (string | number)[] => ['groups', i, key];
    if (seen.has(g.id)) fail(at('id'), 'repeated_group');
    seen.add(g.id);
    if (g.measured !== (g.count !== null)) fail(at('count'), 'measured_and_count_disagree');
    if (g.measured === (g.matchedBy === 'none'))
      fail(at('matchedBy'), 'measured_and_match_disagree');
    else if (g.measured && !(WOO_GROUP_MATCHES[g.id] as readonly WooMatch[]).includes(g.matchedBy))
      fail(at('matchedBy'), 'match_does_not_fit_group');
    if (g.matchedBy === 'parent_order' && !ordersMeasured)
      fail(at('matchedBy'), 'parent_orders_not_measured');
    if (!g.measured && g.limits.length === 0) fail(at('limits'), 'missing_reason');
    if (g.measured && g.limits.some((l) => WOO_FAILED_SEARCH.includes(l)))
      fail(at('limits'), 'measured_but_search_failed');
    if (g.limits.includes('shared_email_possible') && r.person.sharedEmail === 'no_signal')
      fail(at('limits'), 'shared_email_disagrees');
    for (const code of g.limits)
      if (!limitFits(code, g.id)) fail(at('limits'), 'limit_does_not_fit_group');
    if (g.count !== 0 && THIRD_PARTY_GROUPS.includes(g.id) && !g.containsThirdPartyRisk)
      fail(at('containsThirdPartyRisk'), 'third_party_risk_expected');
    if (g.id === 'account' && (g.count ?? 0) > 1) fail(at('count'), 'one_account_at_most');
    if (g.id === 'unknown_extension') {
      if (g.measured) fail(at('measured'), 'extension_data_cannot_be_counted');
      if (!g.limits.includes('extension_data_not_countable')) fail(at('limits'), 'missing_reason');
    }
    if (
      r.person.basis === 'email_only' &&
      (g.matchedBy === 'account_id' || g.matchedBy === 'account_id_or_email')
    )
      fail(at('matchedBy'), 'account_not_confirmed');
  });
}

function checkOrders(r: Shape, fail: Fail): void {
  const orders = r.groups.find((g) => g.id === 'orders');
  if (orders === undefined) return;
  const { orderLinks: links, statuses: s } = r;
  if ((links !== null) !== orders.measured) fail(['orderLinks'], 'orders_and_links_disagree');
  if ((s !== null) !== orders.measured) fail(['statuses'], 'orders_and_statuses_disagree');
  if (orders.count === null) return;
  if (links !== null) {
    if ((links.account ?? 0) + (links.guestWithEmail ?? 0) !== orders.count)
      fail(['orderLinks'], 'sum_differs_from_orders');
    if ((links.account !== null) !== (r.person.basis === 'account_confirmed'))
      fail(['orderLinks', 'account'], 'account_not_confirmed');
    const expected: WooMatch =
      links.account === null
        ? 'email'
        : links.guestWithEmail === null
          ? 'account_id'
          : 'account_id_or_email';
    if (orders.matchedBy !== expected) fail(['orderLinks'], 'links_and_match_disagree');
    if (links.guestWithEmail === null && !orders.limits.includes('guest_orders_not_checked'))
      fail(['orderLinks', 'guestWithEmail'], 'missing_reason');
    if ((links.otherAccountWithEmail ?? 0) > 0 && r.person.sharedEmail !== 'possible')
      fail(['person', 'sharedEmail'], 'shared_email_expected');
  }
  if (s !== null) {
    if (s.open + s.closed + s.draft + s.other + (s.trashed ?? 0) !== orders.count)
      fail(['statuses'], 'sum_differs_from_orders');
    if (s.trashed === null && !orders.limits.includes('trashed_orders_not_checked'))
      fail(['statuses', 'trashed'], 'missing_reason');
    if (s.claimsPeriod !== null && s.claimsPeriod.count > s.closed)
      fail(['statuses', 'claimsPeriod', 'count'], 'more_than_closed_orders');
  }
}

function checkStorage(r: Shape, fail: Fail): void {
  const { mode, authoritative, secondCopy, ordersPendingSync } = r.storage;
  if (mode === 'unknown' ? authoritative !== null : authoritative === null)
    fail(['storage', 'authoritative'], 'mode_and_authoritative_disagree');
  if ((mode === 'hpos' || mode === 'legacy') && authoritative !== mode)
    fail(['storage', 'authoritative'], 'mode_and_authoritative_disagree');
  if ((mode === 'both_in_sync') !== (secondCopy === 'in_sync'))
    fail(['storage', 'secondCopy'], 'mode_and_copy_disagree');
  if (mode === 'both_in_sync' && ordersPendingSync !== 0)
    fail(['storage', 'ordersPendingSync'], 'not_in_sync');
  if (
    (secondCopy === 'may_differ' || secondCopy === 'unknown') &&
    !r.limits.includes('second_copy_not_checked')
  )
    fail(['limits'], 'missing_reason');
}

export const wooReportSchema = shape.superRefine((r, ctx) => {
  const fail: Fail = (path, message) => ctx.addIssue({ code: 'custom', path, message });
  checkGroups(r, fail);
  checkOrders(r, fail);
  checkStorage(r, fail);
  for (const code of r.limits)
    if (!limitFits(code, 'report')) fail(['limits'], 'limit_does_not_fit_report');
  if (r.multisite && !r.limits.includes('other_sites_not_checked'))
    fail(['limits'], 'missing_reason');
});

export type WooReport = z.output<typeof wooReportSchema>;
export type WooReportGroup = WooReport['groups'][number];
export type WooStorage = WooReport['storage'];
export type WooOrderLinks = NonNullable<WooReport['orderLinks']>;
export type WooOrderStatuses = NonNullable<WooReport['statuses']>;
export type WooUnrecognised = WooReport['unrecognised'];

/**
 * Validation problems that are safe to print. Standard zod messages repeat rejected values and key
 * names, and in a damaged or foreign file these can be personal data.
 */
export function wooReportProblems(error: z.ZodError): string[] {
  return error.issues.map((i) => {
    const code = i.code === 'custom' || i.code === 'invalid_string' ? i.message : i.code;
    return `${i.path.join('.') || 'report'}: ${code}`;
  });
}
