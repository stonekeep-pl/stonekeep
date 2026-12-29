/**
 * Expected plan decisions for the fixtures in `fixtures/woocommerce/`, written against the report
 * contract `src/shop/woo-report-schema.ts`. Expectations come from the requirements of the read-only
 * WooCommerce pilot, not from an implementation. Synthetic data only.
 *
 * Requirements used:
 *  - the pilot reads a local JSON report and builds a plan for ONE confirmed request; it never
 *    erases anything, so `closable` is always false (a person closes the request);
 *  - when in doubt a person decides; a candidate is only a candidate;
 *  - a fixture proves nothing about how a real shop, WooCommerce version or plugin behaves.
 *
 * Rules behind the expectations (each case repeats the one that applies):
 *  R1 a section is `erase_candidate` only when it was measured, tied to the confirmed account (or,
 *     for refunds/shipping/notes, to orders that are themselves clear), has no third-party risk and
 *     no restriction. The account is a candidate only when the orders are `erase_candidate` or
 *     `nothing_found` and nothing else needs it. Until review 09 it was judged apart from the orders,
 *     which proposed closing an account with a running order, claim or subscription;
 *  R2 an e-mail match alone is not proof of ownership (guest orders, shared address, changed
 *     address, e-mail-only basis) -> `person_decides`;
 *  R3 zero is `nothing_found` only when measured and found by more than the e-mail; zero from an
 *     e-mail-only search is not proof of absence -> `person_decides`;
 *  R4 count null / measured=false -> `person_decides`, never read as zero; a count that carries
 *     limits (trash not checked) may be incomplete -> `person_decides`;
 *  R5 refunds, shipping, notes and restrictions hang on orders: when orders are `person_decides` or
 *     `not_covered`, a zero in them follows that decision (a zero under unclear orders proves nothing).
 *     A non-zero shipping/notes/refunds group carries third-party risk by contract -> `person_decides`;
 *  R6 closed orders usually carry an accounting duty (invoices): `retain_candidate`, but only when
 *     the administrator set a claims period and no closed order is inside it. Open orders, orders in
 *     the claims period, unknown extension statuses, a missing claims period, or a mix of erasable
 *     and retained orders -> `person_decides` (erasure and retention conflict). The report carries
 *     no invoice data, so this is a presumption for a person to confirm;
 *  R7 what the report could not read (unknown storage; unknown extension data, never countable;
 *     extension with eraser/order types but no exporter) -> `not_covered`, never reported as empty;
 *  R8 the schema is strict: any invalid, foreign or hostile input is rejected with nothing planned
 *     and nothing echoed. Unknown fields are rejected, not ignored: a stranger's e-mail in an extra
 *     field must not even reach the plan's memory.
 * Severity when records in one section differ: person_decides > not_covered > retain_candidate
 * > erase_candidate > nothing_found.
 * Reason precedence on `orders` when several apply: report_predates_request, storage_unknown,
 * count_not_measured, e-mail-only (email_only_match / zero_result_email_only), shared_email_possible,
 * old_email_possible, guest_orders_email_only, second_copy_unknown, count_has_limits, then the R6 reasons.
 *
 * Scope: the plan sections below are the seven the pilot must show. The groups tokens, downloads,
 * sessions and analytics are not asserted here. The report has no request date; the importer compares
 * `createdAt` with the request date it knows (REQUEST_RECEIVED_AT). The e-mail itself is never in the
 * report, so "same e-mail in two shops" is two reports with different `shopId`.
 */

export const REQUEST_RECEIVED_AT = '2026-03-09T09:00:00Z';

export type SectionId =
  | 'account'
  | 'orders'
  | 'refunds'
  | 'shipping'
  | 'notes'
  | 'unknown_extensions'
  | 'restricted_records';

export type WooDecision =
  'erase_candidate' | 'retain_candidate' | 'person_decides' | 'not_covered' | 'nothing_found';

export type WooReason =
  | 'matched_by_account_id'
  | 'closed_orders_retention'
  | 'measured_zero'
  | 'no_restriction_found'
  | 'third_party_risk'
  | 'zero_result_email_only'
  | 'email_only_match'
  | 'guest_orders_email_only'
  | 'shared_email_possible'
  | 'old_email_possible'
  | 'second_copy_unknown'
  | 'storage_unknown'
  | 'extension_data_not_countable'
  | 'extension_exporter_available'
  | 'extension_without_exporter'
  | 'claims_period_running'
  | 'claims_period_not_set'
  | 'open_orders'
  | 'unknown_order_status'
  | 'partially_restricted_orders'
  | 'refund_without_order'
  | 'count_not_measured'
  | 'count_has_limits'
  | 'follows_orders_decision'
  | 'report_predates_request'
  | 'request_not_linked'
  | 'open_orders_not_checked'
  | 'extension_order_types';

/** `invalid_json`: not JSON at all. `schema_invalid`: parsed, but wooReportSchema rejects it. */
export type WooRejectCode = 'invalid_json' | 'schema_invalid';

export interface SectionExpect {
  id: SectionId;
  decision: WooDecision;
  reason: WooReason;
}

export type WooExpect =
  | { closable: false; sections: SectionExpect[] }
  | { closable: false; rejected: WooRejectCode; schemaProblem?: string | undefined };

export interface WooCase {
  file: string;
  expect: WooExpect;
  /** Value strings that must never appear anywhere in the plan or the diagnostics. */
  mustNotAppear?: string[];
  /** The plan must not touch Object.prototype (hostile keys). */
  noPollution?: boolean;
  /** Plans for these files must stay separate: different shop, never merged. */
  neverMergedWith?: string;
  /** Report-level limits the plan must carry through to the person. */
  reportLimits?: string[];
  /** `requestRef` is null: a person must link the file to the request before the plan is used. */
  requestLinked?: false;
}

type Row = [SectionId, WooDecision, WooReason];
const plan = (rows: Row[]): WooExpect => ({
  closable: false,
  sections: rows.map(([id, decision, reason]) => ({ id, decision, reason })),
});
const rejected = (code: WooRejectCode, schemaProblem?: string): WooExpect => ({
  closable: false,
  rejected: code,
  schemaProblem,
});

/** Baseline: confirmed account, two closed orders outside the claims period, deliveries and notes. */
const clean = (): Row[] => [
  ['account', 'person_decides', 'follows_orders_decision'], // R1: the closed orders have to stay
  ['orders', 'retain_candidate', 'closed_orders_retention'], // R6: closed, claims period set and empty
  ['refunds', 'nothing_found', 'measured_zero'], // R3: measured zero by parent order
  ['shipping', 'person_decides', 'third_party_risk'], // R5: the recipient may be somebody else
  ['notes', 'person_decides', 'third_party_risk'], // R5: free text, counted not read
  ['unknown_extensions', 'not_covered', 'extension_data_not_countable'], // R7: never countable
  ['restricted_records', 'retain_candidate', 'closed_orders_retention'], // R6
];

const clean_with = (...over: Row[]): Row[] =>
  // A later, more specific row refines an earlier shared one.
  clean().map((r) => over.findLast((o) => o[0] === r[0]) ?? r);

/** Zero refunds and restrictions under orders that are person_decides follow them (R5). */
const under_unclear_orders = (orders: WooReason): Row[] => [
  ['orders', 'person_decides', orders],
  ['refunds', 'person_decides', 'follows_orders_decision'],
  ['restricted_records', 'person_decides', 'follows_orders_decision'],
];

/** Nothing to erase: no orders or only drafts, no deliveries, no notes. */
const empty_orders = (): Row[] => [
  ['account', 'erase_candidate', 'matched_by_account_id'], // R1: no order needs the account
  ['orders', 'nothing_found', 'measured_zero'],
  ['shipping', 'nothing_found', 'measured_zero'],
  ['notes', 'nothing_found', 'measured_zero'],
  ['restricted_records', 'nothing_found', 'no_restriction_found'],
];

export const wooCases: WooCase[] = [
  {
    // R1/R6: the baseline. Still only candidates; a person confirms and closes.
    file: '01-registered-customer.json',
    expect: plan(clean()),
  },
  {
    // R1: only unfinished checkout drafts, nothing delivered, no notes: orders are an erase candidate.
    file: '01-registered-drafts-only.json',
    expect: plan(
      clean_with(
        ['account', 'erase_candidate', 'matched_by_account_id'],
        ['orders', 'erase_candidate', 'matched_by_account_id'],
        ['shipping', 'nothing_found', 'measured_zero'],
        ['notes', 'nothing_found', 'measured_zero'],
        ['restricted_records', 'nothing_found', 'no_restriction_found'],
      ),
    ),
  },
  {
    // R2/R3: basis e-mail only, no account. The account lookup by e-mail found nothing (not proof),
    // the orders are guest orders matched by e-mail, so a person decides. Zero refunds follow orders.
    file: '02-guest-orders-only.json',
    expect: plan(
      clean_with(
        ['account', 'person_decides', 'zero_result_email_only'],
        ...under_unclear_orders('email_only_match'),
      ),
    ),
  },
  {
    // R2: one order of the account plus one guest order under the same address. The guest order is
    // matched by e-mail alone, so the whole orders section goes to a person.
    file: '03-registered-and-guest-same-email.json',
    expect: plan(clean_with(...under_unclear_orders('guest_orders_email_only'))),
  },
  {
    // R2: the report signals that several people may use the address (another account carries it).
    // They must not be treated as one person automatically, and the account may be shared as well.
    file: '04-shared-family-email.json',
    expect: plan(
      clean_with(...under_unclear_orders('shared_email_possible'), [
        'account',
        'person_decides',
        'shared_email_possible',
      ]),
    ),
  },
  {
    // R2: the account was used with other addresses; guest orders under them were not searched.
    file: '05-changed-email.json',
    expect: plan(clean_with(...under_unclear_orders('old_email_possible'))),
  },
  {
    // Two shops: each report gets its own plan, never merged (shopId differs; the report has no
    // e-mail to join on, and ids of different shops mean nothing to each other). Baseline.
    file: '06-two-shops-a.json',
    expect: plan(clean()),
    neverMergedWith: '06-two-shops-b.json',
  },
  {
    // Shop B (legacy storage), one order, no deliveries, no notes.
    file: '06-two-shops-b.json',
    expect: plan(
      clean_with(
        ['shipping', 'nothing_found', 'measured_zero'],
        ['notes', 'nothing_found', 'measured_zero'],
      ),
    ),
    neverMergedWith: '06-two-shops-a.json',
  },
  { file: '07-storage-hpos.json', expect: plan(clean()) }, // storage modes the pilot understands read the same
  { file: '07-storage-legacy.json', expect: plan(clean()) },
  { file: '07-storage-both-in-sync.json', expect: plan(clean()) }, // both storages, nothing pending
  {
    // R4: the second storage may differ and was not checked: it may hold data the counts do not show.
    file: '07-storage-second-copy-may-differ.json',
    expect: plan(clean_with(...under_unclear_orders('second_copy_unknown'))),
  },
  {
    // R7: storage unknown means orders and everything hanging on them were not read. Not "empty".
    // The account was found, but nobody knows whether an order still needs it.
    file: '07-storage-unknown.json',
    expect: plan(
      clean_with(
        ['account', 'person_decides', 'open_orders_not_checked'],
        ['orders', 'not_covered', 'storage_unknown'],
        ['refunds', 'not_covered', 'storage_unknown'],
        ['shipping', 'not_covered', 'storage_unknown'],
        ['notes', 'not_covered', 'storage_unknown'],
        ['restricted_records', 'not_covered', 'storage_unknown'],
      ),
    ),
  },
  {
    // An extension with its own exporter: the pilot is read-only and does not run it; a person runs
    // the exporter and judges what it returns.
    file: '08-extension-with-exporter.json',
    expect: plan(
      clean_with(['unknown_extensions', 'person_decides', 'extension_exporter_available']),
    ),
  },
  {
    // R7: extension has an eraser and its own order type but no exporter: nothing can show the data.
    // The type may be a running subscription, so the account is not a candidate either.
    file: '08-extension-without-exporter.json',
    expect: plan(
      clean_with(
        ['account', 'person_decides', 'extension_order_types'],
        ['unknown_extensions', 'not_covered', 'extension_without_exporter'],
      ),
    ),
  },
  {
    // Notes (5, text not read) may mention third parties: a person reads them first. Same as baseline.
    file: '09-notes-third-parties.json',
    expect: plan(clean_with(['notes', 'person_decides', 'third_party_risk'])),
  },
  {
    // R6: two closed orders both inside the claims period: erasure conflicts with a running period.
    file: '10-retention-claims-period-running.json',
    expect: plan(
      clean_with(...under_unclear_orders('claims_period_running'), [
        'restricted_records',
        'person_decides',
        'claims_period_running',
      ]),
    ),
  },
  {
    // R6: an open order means the contract is still being performed.
    file: '10-retention-open-orders.json',
    expect: plan(
      clean_with(
        ...under_unclear_orders('open_orders'),
        ['account', 'person_decides', 'open_orders'],
        ['restricted_records', 'person_decides', 'open_orders'],
      ),
    ),
  },
  {
    // R6: no claims period set by the administrator: Stonekeep does not guess one.
    file: '10-retention-claims-period-not-set.json',
    expect: plan(
      clean_with(...under_unclear_orders('claims_period_not_set'), [
        'restricted_records',
        'person_decides',
        'claims_period_not_set',
      ]),
    ),
  },
  {
    // R6: a status added by an extension has an unknown meaning.
    file: '10-retention-extension-status.json',
    expect: plan(
      clean_with(
        ...under_unclear_orders('unknown_order_status'),
        ['account', 'person_decides', 'unknown_order_status'],
        ['restricted_records', 'person_decides', 'unknown_order_status'],
      ),
    ),
  },
  {
    // R6: one draft (erasable), one closed (retained): the orders section cannot be one decision;
    // the restricted records themselves are a retain candidate.
    file: '10-retention-mixed-draft-and-closed.json',
    expect: plan(
      clean_with(
        ['orders', 'person_decides', 'partially_restricted_orders'],
        ['refunds', 'person_decides', 'follows_orders_decision'],
        ['restricted_records', 'retain_candidate', 'closed_orders_retention'],
      ),
    ),
  },
  {
    // R4: trashed orders were not checked, so the count may be incomplete.
    file: '10-retention-trash-not-checked.json',
    expect: plan(clean_with(...under_unclear_orders('count_has_limits'))),
  },
  {
    // A refund with no order of the person (orders measured: zero). Refunds carry no customer, only
    // a parent order, so ownership cannot be shown. The report schema does not forbid this: see the report to the coordinator.
    file: '11-refund-without-order.json',
    expect: plan(
      clean_with(...empty_orders(), ['refunds', 'person_decides', 'refund_without_order']),
    ),
  },
  {
    // Orders already anonymised belong to nobody and are not counted: nothing left to erase. The
    // report-level limit must reach the person, so zero is not read as "never had orders".
    file: '12-already-anonymised-orders.json',
    expect: plan(clean_with(...empty_orders())),
    reportLimits: ['anonymised_orders_not_attributable'],
  },
  {
    // R3: every lookup was by e-mail only and returned zero. Not proof of absence (other address, typo).
    file: '13-zero-results-email-only.json',
    expect: plan(
      clean_with(
        ['account', 'person_decides', 'zero_result_email_only'],
        ['orders', 'person_decides', 'zero_result_email_only'],
        ['refunds', 'person_decides', 'follows_orders_decision'],
        ['shipping', 'person_decides', 'follows_orders_decision'],
        ['notes', 'person_decides', 'follows_orders_decision'],
        ['restricted_records', 'person_decides', 'follows_orders_decision'],
      ),
    ),
  },
  {
    // R4: orders not measured (query failed); refunds, shipping, notes and restrictions depend on them.
    file: '14-count-null-orders-not-measured.json',
    expect: plan(
      clean_with(
        ['account', 'person_decides', 'open_orders_not_checked'],
        ['orders', 'person_decides', 'count_not_measured'],
        ['refunds', 'person_decides', 'count_not_measured'],
        ['shipping', 'person_decides', 'count_not_measured'],
        ['notes', 'person_decides', 'count_not_measured'],
        ['restricted_records', 'person_decides', 'count_not_measured'],
      ),
    ),
  },
  {
    // R4: only refunds not measured. Null is never read as zero.
    file: '14-count-null-refunds-only.json',
    expect: plan(clean_with(['refunds', 'person_decides', 'count_not_measured'])),
  },
  {
    // The report was created before the request arrived, so it cannot describe the state at that
    // time: every section goes to a person, nothing is a candidate.
    file: '15-report-predates-request.json',
    expect: plan(
      (
        [
          'account',
          'orders',
          'refunds',
          'shipping',
          'notes',
          'unknown_extensions',
          'restricted_records',
        ] as SectionId[]
      ).map((id): Row => [id, 'person_decides', 'report_predates_request']),
    ),
  },
  {
    // requestRef null: nothing ties the file to the request, so a person decides everything. Until
    // review 09 the plan equalled the baseline and only carried a warning.
    file: '16-request-ref-null.json',
    expect: plan(clean().map(([id]): Row => [id, 'person_decides', 'request_not_linked'])),
    requestLinked: false,
  },
  {
    // R8: an unknown field holding a stranger's e-mail makes the report invalid; the address must
    // not appear in the plan, the diagnostics, or be kept.
    file: '20-extra-fields-with-email.json',
    expect: rejected('schema_invalid', 'unrecognized_keys'),
    mustNotAppear: ['stranger.obcy@example.test'],
  },
  { file: '21-negative-counts.json', expect: rejected('schema_invalid', 'too_small') },
  { file: '22-huge-numbers.json', expect: rejected('schema_invalid', 'too_big') }, // 1e20, over the 10 million cap
  { file: '23-wrong-version.json', expect: rejected('schema_invalid', 'invalid_literal') },
  {
    // statuses sum to 7, orders count is 2: the report contradicts itself.
    file: '24-orders-sum-differs.json',
    expect: rejected('schema_invalid', 'sum_differs_from_orders'),
  },
  {
    // A missing group must not pass for "nothing found": all ten are required.
    file: '25-missing-group.json',
    expect: rejected('schema_invalid', 'too_small'),
  },
  { file: '26-wrong-types.json', expect: rejected('schema_invalid', 'invalid_type') },
  {
    // R8: "__proto__" and "constructor.prototype" keys. Rejected; Object.prototype must stay clean.
    file: '27-proto-pollution.json',
    expect: rejected('schema_invalid', 'unrecognized_keys'),
    noPollution: true,
  },
  { file: '28-truncated-json.json', expect: rejected('invalid_json') },
  { file: '29-not-an-object.json', expect: rejected('schema_invalid', 'invalid_type') },
  {
    // The basis is e-mail only, yet groups claim a match by account id: an unconfirmed account
    // must not look confirmed.
    file: '30-email-only-claims-account-match.json',
    expect: rejected('schema_invalid', 'account_not_confirmed'),
  },
  {
    file: '31-measured-without-count.json',
    expect: rejected('schema_invalid', 'measured_and_count_disagree'),
  },
  {
    file: '32-shipping-without-third-party-flag.json',
    expect: rejected('schema_invalid', 'third_party_risk_expected'),
  },
  { file: '33-report-id-not-random.json', expect: rejected('schema_invalid', 'not_random_uuid') }, // uuid v1 leaks a machine address
  {
    // An exporter name that is an e-mail address: not a technical name, rejected without echo.
    file: '34-email-as-technical-name.json',
    expect: rejected('schema_invalid', 'not_a_technical_name'),
    mustNotAppear: ['anna.testowa@example.test'],
  },
  { file: '35-duplicate-group.json', expect: rejected('schema_invalid', 'repeated_group') },
  {
    file: '36-unknown-extension-counted.json',
    expect: rejected('schema_invalid', 'extension_data_cannot_be_counted'),
  },
];
