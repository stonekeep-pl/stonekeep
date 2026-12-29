# Order copy fixtures (task 10)

Synthetic, value-free inputs for the reconciliation of ONE order id across the shop, Base.com and
Allegro. Expected results are in `packages/core/test/order-cases.ts` (the reason is in a comment per
case). A mock never shows how a real provider answers: these files test our logic only.

## Input shape

- `request`: `orderId` (raw, may carry whitespace), `sourceSystem`, `sourceAccountId`, `now`,
  `writes` (must stay off), optional `confirmation` (`people`, `by`, `at`) from a responsible role.
- `scope`: per system `accounts` (our seller accounts) and `access`: `local` (shop database),
  `adapter` (exact-id read, planned), `manual` (manual card), `none` (no exact-id method).
- `manualCards`: `system`, `source`, `role`, `at`. A card without `role` is incomplete.
- `readings`: `system`, `accountId`, `at`, `outcome` (`found`, `not_found`, `unavailable`),
  optional `reason`, `eventId`, and `orders`. An order has `ref`, `sellerAccountId`, `status`,
  `createdAt`, flags `emailMasked`, opaque `emailKey`, `buyerId`, and explicit links `linkedTo`,
  `splitFrom`, `mergedFrom`, `shipmentId`, `relatedRefs`. No names, addresses or real e-mails.
- `recheck`: a later status of one copy (status changed between reading and planning).

## Terminology used by the expectations

- states: `to_check` (planned, not read), `found`, `not_found`, `unavailable`, `manual`.
- warnings: `manual-card`, `manual-card-incomplete`, `absence-not-proof`, `history-unavailable`,
  `duplicate-event`, `status-changed`, `merged-order`, `split-order`, `shared-shipment`,
  `related-order-not-read`, `unlinked-order-ignored`, `masked-email-no-link`,
  `email-not-identity`, `order-number-not-unique`, `order-id-normalised`,
  `order-id-leading-zeros`, `response-fields-ignored`, `response-invalid`, `write-request-ignored`.
- stops: `seller-account-mismatch`, `invalid-order-id`.
- `people` is `null` ("nie ustalono") unless the request carries a confirmation.

Case `17` holds real `__proto__` and `constructor` keys: load it with `JSON.parse`, and the code under
test must leave `Object.prototype` untouched.

## Alignment with the research notes

`research/_orders/base.md` and `allegro.md` document an exact-id read for both providers
(Base `getOrders` with `order_id`, Allegro `GET /order/checkout-forms/{id}`). So which one gets the adapter
and which one a manual card is a product decision, not a limit of the API; the fixtures use Allegro as
adapter and Base as card, and case 10 stands for a hypothetical provider with no exact-id method.
`linkedTo` models Base `shop_order_id` / `external_order_id`; `technical` models `is_technical_order`
(Base technical merge); `eventId` stands for the Allegro dedupe key (event type plus `occurredAt`).
Case 22 follows the Allegro note that a merged purchase gets a new checkout form id. Case 08 uses
Allegro; Base archives orders after about 3 months and whether the API reaches them is not documented,
so the same `unavailable` outcome applies there. These are research notes seen through a summarising
tool, not verified against the live pages.
