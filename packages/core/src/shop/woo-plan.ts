/**
 * Plan for one erasure request in one WooCommerce shop, made from the local report.
 *
 * The plan sorts what was found; it changes nothing and never closes the request. Every section
 * gets the most cautious decision any fact calls for. A `null`, an e-mail without an account or a
 * report older than the request always goes to a person. One plan covers one report: two shops get
 * two plans, because equal numbers or addresses do not prove the same customer.
 */
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { StonekeepError } from '../errors.js';
import {
  WOO_FAILED_SEARCH,
  WOO_KNOWN_ERASERS,
  WOO_KNOWN_EXPORTERS,
  WOO_NEVER_CHECKED,
  wooReportProblems,
  wooReportSchema,
  type WooGroupId,
  type WooLimit,
  type WooReport,
  type WooReportGroup,
} from './woo-report-schema.js';

export const WOO_SECTIONS = [
  'account',
  'orders',
  'refunds',
  'shipping',
  'notes',
  'unknown_extensions',
  'restricted_records',
] as const;
export type WooSectionId = (typeof WOO_SECTIONS)[number];
/** Found by the report, but outside the seven sections. Judged by the same rules. */
export type WooAdditionalId = Extract<
  WooGroupId,
  'tokens' | 'downloads' | 'sessions' | 'analytics'
>;

/** From the least to the most cautious. */
export const WOO_DECISIONS = [
  'nothing_found',
  'erase_candidate',
  'retain_candidate',
  'not_covered',
  'person_decides',
] as const;
export type WooDecision = (typeof WOO_DECISIONS)[number];

export const WOO_PLAN_REASONS = [
  // The whole report.
  'identity_not_confirmed',
  'request_date_missing',
  'report_predates_request',
  'request_not_linked',
  // Whose records these are.
  'matched_by_account_id',
  'linked_to_matched_orders',
  'account_not_confirmed',
  'account_exists_not_confirmed',
  'account_shared_in_network',
  'zero_result_email_only',
  'email_only_match',
  'shared_email_possible',
  'shared_email_not_checked',
  'old_email_possible',
  'guest_orders_email_only',
  // What the numbers are worth.
  'measured_zero',
  'count_not_measured',
  'count_has_limits',
  'storage_unknown',
  'second_copy_unknown',
  'refund_without_order',
  'records_without_order',
  'follows_orders_decision',
  // What speaks against erasure.
  'closed_orders_retention',
  'partially_restricted_orders',
  'claims_period_running',
  'claims_period_not_set',
  'claims_period_differs',
  'open_orders',
  'open_orders_not_checked',
  'extension_order_types',
  'extension_names_omitted',
  'trashed_orders',
  'unknown_order_status',
  'no_restriction_found',
  'third_party_risk',
  // Extensions.
  'extension_exporter_available',
  'extension_without_exporter',
  'extension_data_not_countable',
] as const;
export type WooPlanReason = (typeof WOO_PLAN_REASONS)[number];

/**
 * Same words as `ResourceCoverage` in @stonekeep/connectors (core cannot import it). Only states
 * that keep a request open: nothing was erased, so nothing here may count as settled.
 */
export interface WooPlanCoverage {
  resource: string;
  state: 'manual_required' | 'unknown';
  reason: 'no_erase_api' | 'search_not_conclusive' | 'not_measured' | 'not_covered';
  count: number | null;
}

export interface WooPlanSection<Id extends string = WooSectionId> {
  id: Id;
  decision: WooDecision;
  /** The main reason; `otherReasons` holds the rest, so nothing is hidden behind the first one. */
  reason: WooPlanReason;
  otherReasons: WooPlanReason[];
  count: number | null;
  limits: WooLimit[];
  coverage: WooPlanCoverage;
}

export interface WooPlan {
  version: 1;
  kind: 'stonekeep-woo-plan';
  shopId: string;
  reportId: string;
  requestRef: string | null;
  /** False: nothing proves that the file belongs to this request. A person has to link them. */
  requestLinked: boolean;
  reportCreatedAt: string;
  /** Constant: a person closes the request, a plan cannot. */
  closable: false;
  /** Constant: the shop plugin was written from source code and never run in a real shop. */
  pluginTestedOnLiveShop: false;
  sections: WooPlanSection[];
  additional: WooPlanSection<WooAdditionalId>[];
  /** What the report did not look at at all. */
  notChecked: WooLimit[];
  /** Names made only of known technical words. The rest are in `omittedNames`. */
  unrecognised: WooReport['unrecognised'];
  /** Where the shop says the retention duty comes from. Quoted, not checked. */
  retentionBasis: string | null;
}

/** Facts about the confirmed request, given by the operator. Never an e-mail or a name. */
export interface WooRequest {
  /** ISO instant with an offset, or a date; a date counts as the end of that day. */
  receivedAt: string | null;
  /** The random id given to the plugin. `null`: the operator has not stated it. */
  requestRef: string | null;
  /** A person checked who asks. */
  identityConfirmed: boolean;
}

// ---------------------------------------------------------------------------
// Shop rules. They can make a plan more cautious or name a basis, never loosen a decision.

/** Reference to a document, not a place for personal data. */
const reference = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((s) => !s.includes('@') && !/(?:\d[ ./()-]*){9,}/.test(s), 'looks_like_personal_data');
const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'not_a_uuid');

const rulesSchema = z
  .object({
    version: z.literal(1),
    /** The same id the plugin gets. Rules of one shop are never applied to another. */
    shopId: uuid,
    /** Period in which the shop expects claims or returns; also given to the plugin. */
    claimsPeriodMonths: z.number().int().min(1).max(240),
    /** Where the shop documents why closed orders are kept, and the role that approved it. */
    orderRetention: z.object({ basis: reference, approvedBy: reference }).strict().optional(),
  })
  .strict();
export type WooShopRules = z.output<typeof rulesSchema>;

export function parseWooShopRules(text: string): WooShopRules {
  let value: unknown;
  try {
    // `parse` would print warnings, and they quote the whole line. So do the error messages.
    const doc = parseDocument(text, { logLevel: 'silent' });
    if (doc.errors.length + doc.warnings.length > 0) throw new Error('refused');
    value = doc.toJS();
  } catch {
    throw new StonekeepError('CONFIG', 'The shop rules are not valid YAML');
  }
  const parsed = rulesSchema.safeParse(value);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Invalid shop rules:\n${wooReportProblems(parsed.error).join('\n')}`,
    );
  return parsed.data;
}

/** Reads a report file. Errors name fields and codes, never content. */
export function parseWooReport(text: string): WooReport {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new StonekeepError('CONFIG', 'The shop report is not valid JSON');
  }
  const parsed = wooReportSchema.safeParse(value);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Invalid shop report:\n${wooReportProblems(parsed.error).join('\n')}`,
    );
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Decisions

type Finding = readonly [WooDecision, WooPlanReason];
interface Judged {
  decision: WooDecision;
  reasons: WooPlanReason[];
}

const weight = (d: WooDecision): number => WOO_DECISIONS.indexOf(d);

/** The most cautious finding wins; among equals the first one is the main reason. */
function mostCautious(findings: readonly Finding[]): Judged {
  const sorted = [...findings].sort((a, b) => weight(b[0]) - weight(a[0]));
  const first = sorted[0];
  // No rule matched: that is a gap in the rules, not a permission.
  if (first === undefined) return { decision: 'person_decides', reasons: ['count_has_limits'] };
  return { decision: first[0], reasons: [...new Set(sorted.map((f) => f[1]))] };
}

/** With these limits more records may exist than were counted. */
const INCOMPLETE: readonly WooLimit[] = [
  'guest_orders_not_checked',
  'trashed_orders_not_checked',
  'old_email_possible',
];
/** These do not weaken what was found, but a zero with them proves nothing. */
const ZERO_PROVES_NOTHING: readonly WooLimit[] = [
  ...INCOMPLETE,
  'guest_sessions_not_attributable',
  'download_log_not_counted',
  'tokens_at_provider_not_checked',
  'analytics_may_lag',
];
const hasAny = (g: WooReportGroup, codes: readonly WooLimit[]): boolean =>
  g.limits.some((l) => codes.includes(l));

/** Reasons that concern the whole report: no section may be better than a question to a person. */
function reportFindings(report: WooReport, request: WooRequest): Finding[] {
  const out: Finding[] = [];
  if (!request.identityConfirmed) out.push(['person_decides', 'identity_not_confirmed']);
  if (request.receivedAt === null) out.push(['person_decides', 'request_date_missing']);
  else if (Date.parse(report.createdAt) < requestInstant(request.receivedAt))
    out.push(['person_decides', 'report_predates_request']);
  if (request.requestRef === null || report.requestRef === null)
    out.push(['person_decides', 'request_not_linked']);
  return out;
}

function requestInstant(text: string): number {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  if (
    !dateOnly &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)
  )
    throw new StonekeepError('CONFIG', 'The request date must be YYYY-MM-DD or have an offset');
  // `Date` silently moves 31 February to March.
  const day = new Date(`${text.slice(0, 10)}T00:00:00Z`);
  const instant = Date.parse(dateOnly ? `${text}T23:59:59Z` : text);
  if (
    Number.isNaN(instant) ||
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== text.slice(0, 10)
  )
    throw new StonekeepError('CONFIG', 'The request date does not exist');
  return instant;
}

/** The report says the account is confirmed, and something else in it says it is not. */
function confirmationContradicted(report: WooReport): boolean {
  if (report.person.basis !== 'account_confirmed') return false;
  return report.groups.some(
    (g) =>
      g.limits.includes('account_not_confirmed') || (g.id === 'account' && (g.count ?? 0) === 0),
  );
}

/** Doubts about ownership and completeness, strongest first. */
function doubtsAboutOrders(report: WooReport, g: WooReportGroup): Finding[] {
  const { person, storage } = report;
  const out: WooPlanReason[] = [];
  if (g.matchedBy === 'email')
    out.push(g.count === 0 ? 'zero_result_email_only' : 'email_only_match');
  if (confirmationContradicted(report)) out.push('account_not_confirmed');
  if (person.sharedEmail === 'possible' || g.limits.includes('shared_email_possible'))
    out.push('shared_email_possible');
  // `null` means nobody looked, which is not the same as "no other address".
  const otherEmails = person.basis === 'account_confirmed' && person.otherEmailsOnAccount !== false;
  if (otherEmails || g.limits.includes('old_email_possible')) out.push('old_email_possible');
  if ((report.orderLinks?.guestWithEmail ?? 0) > 0) out.push('guest_orders_email_only');
  if (person.sharedEmail === 'not_checked') out.push('shared_email_not_checked');
  if (
    storage.secondCopy === 'may_differ' ||
    storage.secondCopy === 'unknown' ||
    report.limits.includes('second_copy_not_checked') ||
    (storage.ordersPendingSync ?? 0) > 0
  )
    out.push('second_copy_unknown');
  if (hasAny(g, INCOMPLETE)) out.push('count_has_limits');
  return out.map((reason) => ['person_decides', reason]);
}

/** Reasons to keep orders that need a person, not just a retention rule. */
function conflicts(report: WooReport, rules: WooShopRules | null): Finding[] {
  const s = report.statuses;
  if (s === null) return [];
  const out: WooPlanReason[] = [];
  if ((s.claimsPeriod?.count ?? 0) > 0) out.push('claims_period_running');
  if (s.open > 0) out.push('open_orders');
  if (s.other > 0) out.push('unknown_order_status');
  // The trash hides which status an order had before.
  if ((s.trashed ?? 0) > 0) out.push('trashed_orders');
  if (s.closed > 0 && s.claimsPeriod === null) out.push('claims_period_not_set');
  if (
    rules !== null &&
    s.claimsPeriod !== null &&
    s.claimsPeriod.months !== rules.claimsPeriodMonths
  )
    out.push('claims_period_differs');
  return out.map((reason) => ['person_decides', reason]);
}

const STORAGE_UNKNOWN: Finding = ['not_covered', 'storage_unknown'];

function judgeOrders(report: WooReport, g: WooReportGroup, rules: WooShopRules | null): Judged {
  if (report.storage.mode === 'unknown') return mostCautious([STORAGE_UNKNOWN]);
  if (g.count === null) return mostCautious([['person_decides', 'count_not_measured']]);
  const doubts = doubtsAboutOrders(report, g);
  if (g.count === 0) return mostCautious([...doubts, ['nothing_found', 'measured_zero']]);
  const closed = report.statuses?.closed ?? 0;
  const draft = report.statuses?.draft ?? 0;
  return mostCautious([
    ...doubts,
    ...conflicts(report, rules),
    ...(closed > 0 && draft > 0
      ? [['person_decides', 'partially_restricted_orders'] as const]
      : []),
    // Presumption: a closed order usually has accounting documents. The report cannot see them.
    ...(closed > 0 ? [['retain_candidate', 'closed_orders_retention'] as const] : []),
    ['erase_candidate', 'matched_by_account_id'],
  ]);
}

/** Refunds, delivery data and notes live on orders and cannot be treated better than them. */
function judgeDependent(
  report: WooReport,
  g: WooReportGroup,
  orders: WooReportGroup,
  ordersJudged: Judged,
): Judged {
  if (report.storage.mode === 'unknown') return mostCautious([STORAGE_UNKNOWN]);
  if (g.count === null) return mostCautious([['person_decides', 'count_not_measured']]);
  const unclear = weight(ordersJudged.decision) > weight('retain_candidate');
  if (g.count === 0) {
    // A zero under unclear orders proves nothing.
    if (unclear) return mostCautious([[ordersJudged.decision, 'follows_orders_decision']]);
    if (hasAny(g, INCOMPLETE)) return mostCautious([['person_decides', 'count_has_limits']]);
    return mostCautious([['nothing_found', 'measured_zero']]);
  }
  const findings: Finding[] = [];
  if (orders.count === 0)
    findings.push([
      'person_decides',
      g.id === 'refunds' ? 'refund_without_order' : 'records_without_order',
    ]);
  // A refund reason, a recipient or a note may be about somebody else. Nobody has read them.
  if (g.containsThirdPartyRisk) findings.push(['person_decides', 'third_party_risk']);
  if (weight(ordersJudged.decision) > weight('erase_candidate'))
    findings.push([ordersJudged.decision, 'follows_orders_decision']);
  if (hasAny(g, INCOMPLETE)) findings.push(['person_decides', 'count_has_limits']);
  return mostCautious([...findings, ['erase_candidate', 'linked_to_matched_orders']]);
}

/**
 * Reasons not to touch an account, or anything tied to it, that the account itself does not show.
 * Without order numbers nobody knows whether something is still being delivered. While the orders
 * need a decision or have to stay, so does everything that belongs to the account.
 */
function accountDoubts(report: WooReport, ordersJudged: Judged): Finding[] {
  const { person, statuses, unrecognised } = report;
  const out: WooPlanReason[] = [];
  if (confirmationContradicted(report)) out.push('account_not_confirmed');
  if (person.sharedEmail === 'possible') out.push('shared_email_possible');
  if (person.sharedEmail === 'not_checked') out.push('shared_email_not_checked');
  if (report.multisite || report.limits.includes('other_sites_not_checked'))
    out.push('account_shared_in_network');
  if (statuses === null) out.push('open_orders_not_checked');
  else {
    if (statuses.open > 0) out.push('open_orders');
    if (statuses.other > 0) out.push('unknown_order_status');
  }
  // E.g. `shop_subscription`: a running contract that is not among the counted orders.
  if (unrecognised.orderTypes.length > 0) out.push('extension_order_types');
  // One of the names left out may be such a type.
  if (unrecognised.omittedNames > 0) out.push('extension_names_omitted');
  if (weight(ordersJudged.decision) > weight('erase_candidate'))
    out.push('follows_orders_decision');
  return out.map((reason) => ['person_decides', reason]);
}

function judgeAccount(report: WooReport, g: WooReportGroup, ordersJudged: Judged): Judged {
  if (g.count === null)
    return mostCautious([
      [
        'person_decides',
        g.limits.includes('account_not_confirmed') ? 'account_not_confirmed' : 'count_not_measured',
      ],
    ]);
  if (g.matchedBy !== 'account_id')
    return mostCautious([
      ['person_decides', g.count === 0 ? 'zero_result_email_only' : 'account_exists_not_confirmed'],
    ]);
  return mostCautious([
    ...accountDoubts(report, ordersJudged),
    ['erase_candidate', 'matched_by_account_id'],
  ]);
}

function judgeAdditional(report: WooReport, g: WooReportGroup, ordersJudged: Judged): Judged {
  if (g.count === null)
    return mostCautious([
      [
        'person_decides',
        g.limits.includes('account_not_confirmed') ? 'account_not_confirmed' : 'count_not_measured',
      ],
    ]);
  const findings: Finding[] = [];
  if (confirmationContradicted(report) || g.limits.includes('account_not_confirmed'))
    findings.push(['person_decides', 'account_not_confirmed']);
  // Rows saved under another address of the same account were not searched.
  if (g.matchedBy !== 'account_id' && report.person.otherEmailsOnAccount === true)
    findings.push(['person_decides', 'old_email_possible']);
  if (g.count === 0) {
    if (g.matchedBy === 'email') findings.unshift(['person_decides', 'zero_result_email_only']);
    if (hasAny(g, ZERO_PROVES_NOTHING)) findings.push(['person_decides', 'count_has_limits']);
    // As with refunds: a zero under unclear orders proves nothing.
    if (weight(ordersJudged.decision) > weight('retain_candidate'))
      findings.push(['person_decides', 'follows_orders_decision']);
    return mostCautious([...findings, ['nothing_found', 'measured_zero']]);
  }
  if (g.matchedBy === 'parent_order')
    findings.push(['erase_candidate', 'linked_to_matched_orders']);
  else if (g.matchedBy === 'account_id')
    findings.push(['erase_candidate', 'matched_by_account_id']);
  else findings.push(['person_decides', 'email_only_match']);
  for (const one of accountDoubts(report, ordersJudged)) findings.push(one);
  if (hasAny(g, INCOMPLETE)) findings.push(['person_decides', 'count_has_limits']);
  return mostCautious(findings);
}

function judgeExtensions(u: WooReport['unrecognised']): Judged {
  const findings: Finding[] = [];
  if (u.exporters.length > 0) findings.push(['person_decides', 'extension_exporter_available']);
  // An eraser or an order type without an exporter: nothing can show what would be erased.
  const { fields = [], tables = [] } = u;
  if (u.erasers.length + u.orderTypes.length + fields.length + tables.length + u.omittedNames > 0)
    findings.push(['not_covered', 'extension_without_exporter']);
  // Also when the lists are empty: an extension is not obliged to register anything.
  findings.push(['not_covered', 'extension_data_not_countable']);
  return mostCautious(findings);
}

function judgeRestricted(
  report: WooReport,
  orders: WooReportGroup,
  rules: WooShopRules | null,
): { judged: Judged; count: number | null } {
  if (report.storage.mode === 'unknown')
    return { judged: mostCautious([STORAGE_UNKNOWN]), count: null };
  if (orders.count === null)
    return { judged: mostCautious([['person_decides', 'count_not_measured']]), count: null };
  const findings: Finding[] = [
    ...conflicts(report, rules),
    ...(doubtsAboutOrders(report, orders).length > 0
      ? [['person_decides', 'follows_orders_decision'] as const]
      : []),
  ];
  const closed = report.statuses?.closed ?? 0;
  const judged = mostCautious([
    ...findings,
    closed > 0
      ? ['retain_candidate', 'closed_orders_retention']
      : ['nothing_found', 'no_restriction_found'],
  ]);
  // With an open conflict nobody knows yet which orders have to stay.
  return { judged, count: findings.length > 0 ? null : closed };
}

// ---------------------------------------------------------------------------
// Plan

function coverageOf(id: string, decision: WooDecision, count: number | null): WooPlanCoverage {
  const resource = `woocommerce.${id}`;
  if (decision === 'erase_candidate' || decision === 'retain_candidate')
    return { resource, state: 'manual_required', reason: 'no_erase_api', count };
  if (decision === 'not_covered')
    return { resource, state: 'unknown', reason: 'not_covered', count };
  return {
    resource,
    state: 'unknown',
    reason: count === null ? 'not_measured' : 'search_not_conclusive',
    count,
  };
}

/** Schema rule repeated for reports that did not come from a file: a failed search has no count. */
function distrustFailedSearches(report: WooReport): WooReport {
  const groups = report.groups.map((g) =>
    g.limits.some((l) => WOO_FAILED_SEARCH.includes(l))
      ? { ...g, count: null, measured: false, matchedBy: 'none' as const }
      : g,
  );
  const ordersKnown = groups.some((g) => g.id === 'orders' && g.count !== null);
  return {
    ...report,
    groups,
    orderLinks: ordersKnown ? report.orderLinks : null,
    statuses: ordersKnown ? report.statuses : null,
  };
}

/**
 * Words an extension name may consist of to be shown. `jan.kowalski` is a valid technical name too,
 * and nothing but a list of known words can tell it from a plugin. Other names are only counted; an
 * administrator sees them in the shop.
 */
const PRINTABLE_WORDS: ReadonlySet<string> = new Set(
  `abandoned account activity address affiliate affiliates analytics booking bookings brevo card cards cart
  checkout contact coupon coupons crm customer customers data deposit deposits dhl download downloads
  dpd email eraser erasers event events export exporter exporters faktury fluentcrm form forms gateway
  gdpr gift gravityforms hubspot inpost invoice invoices jetpack klaviyo license licenses log logs
  loyalty mail mailchimp mailpoet membership memberships newsletter notification notifications order
  orders p24 payment payments paypal payu personal plugin points pre preorder privacy przelewy24 quote
  quotes refund refunds return returns review reviews rewards rodo shipment shipping shop stock stripe
  subscription subscriptions tickets token tokens tpay user users vendor vendors warranty wc
  billing index kurier nip paczki paczkomat telefon wishlist woo woocommerce wordpress wp wpforms`.split(
    /\s+/,
  ),
);
const printable = (name: string): boolean =>
  name
    .toLowerCase()
    .split(/[._-]+/)
    .filter((word) => word !== '')
    .every((word) => PRINTABLE_WORDS.has(word));

/** Clocks of a shop and an office differ a little. */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Builds the plan. Throws when the report belongs to another request or comes from the future, or
 * the rules belong to another shop: that is a mistake, not a doubt.
 */
export function buildWooPlan(
  source: WooReport,
  request: WooRequest,
  rules: WooShopRules | null,
  now: Date = new Date(),
): WooPlan {
  const report = distrustFailedSearches(source);
  // A wrong clock would make an old report look newer than the request.
  if (Date.parse(report.createdAt) > now.getTime() + CLOCK_SKEW_MS)
    throw new StonekeepError('CONFIG', 'The report has a date in the future; check the shop clock');
  if (
    request.requestRef !== null &&
    report.requestRef !== null &&
    request.requestRef !== report.requestRef
  )
    throw new StonekeepError('CONFIG', 'The report was made for another request');
  if (rules !== null && rules.shopId !== report.shopId)
    throw new StonekeepError('CONFIG', 'The rules belong to another shop; each shop has its own');

  const overall = reportFindings(report, request);
  const group = (id: WooGroupId): WooReportGroup => {
    const g = report.groups.find((x) => x.id === id);
    if (g === undefined) throw new StonekeepError('CONFIG', `Invalid shop report: no group ${id}`);
    return g;
  };
  const section = <Id extends string>(
    id: Id,
    judged: Judged,
    count: number | null,
    limits: readonly WooLimit[],
  ): WooPlanSection<Id> => {
    const blocked = overall.length > 0;
    const decision: WooDecision = blocked ? 'person_decides' : judged.decision;
    const reasons = [...new Set([...overall.map((f) => f[1]), ...judged.reasons])];
    const [reason = 'count_has_limits', ...otherReasons] = reasons;
    return {
      id,
      decision,
      reason,
      otherReasons,
      count,
      limits: [...limits],
      coverage: coverageOf(id, decision, count),
    };
  };

  // Compared again here: the plugin's own list may be older than this version.
  const unrecognised = {
    ...report.unrecognised,
    exporters: report.unrecognised.exporters.filter((n) => !WOO_KNOWN_EXPORTERS.includes(n)),
    erasers: report.unrecognised.erasers.filter((n) => !WOO_KNOWN_ERASERS.includes(n)),
  };
  const shown: WooReport['unrecognised'] = {
    exporters: unrecognised.exporters.filter(printable),
    erasers: unrecognised.erasers.filter(printable),
    orderTypes: unrecognised.orderTypes.filter(printable),
    ...(unrecognised.fields ? { fields: unrecognised.fields.filter(printable) } : {}),
    ...(unrecognised.tables ? { tables: unrecognised.tables.filter(printable) } : {}),
    omittedNames: 0,
  };
  const size = (u: WooReport['unrecognised']): number =>
    u.exporters.length +
    u.erasers.length +
    u.orderTypes.length +
    (u.fields?.length ?? 0) +
    (u.tables?.length ?? 0);
  shown.omittedNames = unrecognised.omittedNames + size(unrecognised) - size(shown);
  const orders = group('orders');
  const ordersJudged = judgeOrders(report, orders, rules);
  const restricted = judgeRestricted(report, orders, rules);
  const simple = (id: 'account' | 'orders' | 'refunds' | 'shipping' | 'notes'): WooPlanSection => {
    const g = group(id);
    const judged =
      id === 'account'
        ? judgeAccount(report, g, ordersJudged)
        : id === 'orders'
          ? ordersJudged
          : judgeDependent(report, g, orders, ordersJudged);
    return section(id, judged, g.count, g.limits);
  };
  return {
    version: 1,
    kind: 'stonekeep-woo-plan',
    shopId: report.shopId,
    reportId: report.reportId,
    requestRef: report.requestRef,
    requestLinked: request.requestRef !== null && report.requestRef !== null,
    reportCreatedAt: report.createdAt,
    closable: false,
    pluginTestedOnLiveShop: false,
    sections: [
      simple('account'),
      simple('orders'),
      simple('refunds'),
      simple('shipping'),
      simple('notes'),
      section(
        'unknown_extensions',
        judgeExtensions(unrecognised),
        null,
        group('unknown_extension').limits,
      ),
      section('restricted_records', restricted.judged, restricted.count, []),
    ],
    additional: (['tokens', 'downloads', 'sessions', 'analytics'] as const).map((id) => {
      const g = group(id);
      return section(id, judgeAdditional(report, g, ordersJudged), g.count, g.limits);
    }),
    notChecked: [...new Set([...report.limits, ...WOO_NEVER_CHECKED])],
    unrecognised: shown,
    retentionBasis:
      rules?.orderRetention === undefined
        ? null
        : `${rules.orderRetention.basis} (${rules.orderRetention.approvedBy})`,
  };
}
