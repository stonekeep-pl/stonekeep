/**
 * What each connector takes for granted about its provider, and what the provider's public
 * documentation said about it on the day it was read. Nothing here was seen on a real account, but
 * for the rows that say so: those of PayU on its public sandbox, and those of Fakturownia on a
 * trial account (clients and proformas; no VAT invoice, no KSeF, no e-mail), all on 2026-12-27. The
 * contract check (`contract-check.ts`) is what
 * can show the rest, and its result is a file, not this list.
 *
 * `confirmed`: the page says so. `contradicted`: the page says otherwise; `repair` names what was
 * changed. `not_documented`: the pages that were read do not say; `guard` names what keeps a wrong
 * guess from ending as "done". `not_readable`: the page could not be read on that day.
 */
export type Verdict = 'confirmed' | 'contradicted' | 'not_documented' | 'not_readable';

export interface Assumption {
  /** Stable within a provider. The contract check refers to it. */
  id: string;
  text: string;
  verdict: Verdict;
  /** The page that was read, or tried. */
  source: string;
  readOn: string;
  /**
   * How the page was read, where that is known: `raw` when the literal text of the page or of the
   * provider's published specification was seen, `summary` when only a summarising reader was used.
   */
  seenIn?: 'raw' | 'summary';
  /** For `contradicted`: what was changed. Otherwise: what the code does when the guess is wrong. */
  note?: string;
}

import { DEFINED_ASSUMPTIONS } from './defined/assumptions.js';
import { MODULE_ASSUMPTIONS } from './defined/index.js';

export const ASSUMPTIONS_READ_ON = '2026-12-26';

const ST = 'https://docs.stripe.com';
const A0 = 'https://auth0.com/docs';
const PU = 'https://developers.payu.com/europe';
const P24 = 'https://developers.przelewy24.pl/index.php?en';
const MC = 'https://mailchimp.com/developer/marketing';
const GR = 'https://apireference.getresponse.com/open-api.json';
const BL = 'https://api.baselinker.com/index.php';
const FA = 'https://github.com/fakturownia/API/blob/master/README.md';

type Row = [id: string, verdict: Verdict, source: string, text: string, note?: string];
const rows = (list: Row[]): Assumption[] =>
  list.map(([id, verdict, source, text, note]) => ({
    ...{ id, text, verdict, source, readOn: ASSUMPTIONS_READ_ON },
    ...(note !== undefined ? { note } : {}),
  }));

export const ASSUMPTIONS: Readonly<Record<string, readonly Assumption[]>> = {
  ...DEFINED_ASSUMPTIONS,
  ...MODULE_ASSUMPTIONS,
  stripe: rows([
    [
      'auth',
      'confirmed',
      `${ST}/api/authentication`,
      'https://api.stripe.com, the key as a Bearer token',
    ],
    [
      'key_prefixes',
      'confirmed',
      `${ST}/keys/restricted-api-keys`,
      'Keys start with sk_ or rk_, then test_ or live_',
    ],
    [
      'version_header',
      'confirmed',
      `${ST}/api/versioning`,
      'The Stripe-Version header pins the API version of a request',
    ],
    [
      'customers_by_email',
      'confirmed',
      `${ST}/api/customers/list`,
      'GET /v1/customers?email= is an exact, case-sensitive filter',
    ],
    [
      'paging',
      'confirmed',
      `${ST}/api/pagination`,
      'Lists: limit up to 100, starting_after, has_more, data',
    ],
    [
      'customer_by_id',
      'confirmed',
      `${ST}/api/customers/retrieve`,
      'GET /v1/customers/{id}; a deleted customer comes with deleted: true',
    ],
    [
      'missing_is_404',
      'confirmed',
      `${ST}/error-codes`,
      'An unknown id answers 404 with the code resource_missing',
      'The status and the code are on two pages; any other 404 stops the run',
    ],
    [
      'other_mode_message',
      'not_documented',
      `${ST}/error-codes`,
      'The error text names an object that exists in the other mode',
      'It can only stop a run, never allow one',
    ],
    [
      'own_account',
      'not_documented',
      `${ST}/api/accounts/retrieve`,
      'GET /v1/account without an id returns the account of the key',
      'Without it the account stays unconfirmed and nothing closes a request by itself',
    ],
    [
      'livemode',
      'confirmed',
      `${ST}/api/customers/object`,
      'Every customer says in livemode which mode it belongs to',
    ],
    [
      'update_returns_customer',
      'confirmed',
      `${ST}/api/customers/update`,
      'POST /v1/customers/{id} answers with the customer as it is afterwards',
    ],
    [
      'empty_unsets',
      'not_documented',
      `${ST}/api/customers/update`,
      'An empty value unsets name, email, phone, description, address, shipping and preferred_locales',
      'The answer has to show the fields empty, or the change counts as unknown',
    ],
    [
      'metadata_unset',
      'confirmed',
      `${ST}/api/customers/update`,
      'An empty value unsets one key of metadata',
    ],
    [
      'name_fields',
      'contradicted',
      `${ST}/api/customers/object`,
      'name is the only field with her name',
      'individual_name and business_name exist too; they are emptied when filled, and an answer that still shows one is no proof',
    ],
    [
      'idempotency',
      'confirmed',
      `${ST}/api/idempotent_requests`,
      'POST accepts Idempotency-Key; the stored answer is replayed for 24 hours, errors included',
    ],
    [
      'payment_methods',
      'confirmed',
      `${ST}/api/payment_methods/customer_list`,
      'GET /v1/customers/{id}/payment_methods lists every type',
    ],
    [
      'detach',
      'confirmed',
      `${ST}/api/payment_methods/detach`,
      'Detaching answers with customer: null, cannot be undone, and no call deletes a payment method',
    ],
    [
      'tax_ids',
      'confirmed',
      `${ST}/api/customer_tax_ids/delete`,
      'Tax ids are listed per customer; a deletion answers { id, deleted: true }',
    ],
    [
      'invoices',
      'confirmed',
      `${ST}/api/invoices/object`,
      'Invoices are listed by customer; a finalized one keeps its own copy of her data and cannot be deleted',
    ],
    [
      'subscriptions',
      'confirmed',
      `${ST}/api/subscriptions/list`,
      'status=all lists every subscription; canceled and incomplete_expired are final',
    ],
    [
      'payments',
      'confirmed',
      `${ST}/api/charges/list`,
      'PaymentIntents and charges are listed by customer; a charge names its PaymentIntent',
    ],
    [
      'errors',
      'confirmed',
      `${ST}/api/errors`,
      '401 bad key, 403 no permission, 429 too many requests; error.type and error.code',
    ],
    [
      'rate_limit',
      'confirmed',
      `${ST}/rate-limits`,
      'A 429 is to be retried with a growing, random wait; no Retry-After is promised',
    ],
    [
      'guests',
      'confirmed',
      `${ST}/payments/checkout/guest-customers`,
      'A payment of a guest makes no customer object',
    ],
    [
      'delete_customer',
      'confirmed',
      `${ST}/api/customers/delete`,
      'DELETE of a customer is final and cancels subscriptions; the connector never calls it',
    ],
    [
      'redaction',
      'confirmed',
      `${ST}/privacy/redaction`,
      'Stripe has its own tool for final redaction (preview, access on request); guests only through its support',
      'Not used; named as a manual step',
    ],
  ]),
  auth0: rows([
    [
      'token',
      'confirmed',
      `${A0}/api/authentication`,
      'POST /oauth/token with JSON and client_credentials answers access_token and expires_in',
    ],
    [
      'audience',
      'contradicted',
      `${A0}/customize/custom-domains/configure-features-to-use-custom-domains`,
      'The audience is https://<configured domain>/api/v2/',
      'With a custom domain the audience is still the address of the tenant: such a config is refused until audience is given',
    ],
    [
      'calls_on_custom_domain',
      'confirmed',
      `${A0}/customize/custom-domains/configure-features-to-use-custom-domains`,
      'A token asked on a custom domain is used on that domain',
    ],
    [
      'token_is_jwt',
      'confirmed',
      `${A0}/secure/tokens/access-tokens/management-api-access-tokens/get-management-api-access-tokens-for-production`,
      'A Management API token is a signed JWT',
    ],
    [
      'user_by_id',
      'confirmed',
      `${A0}/api/management/v2/users/get-users-by-id`,
      'GET /api/v2/users/{id} needs read:users, answers user_id, email and the names, and 404 for nobody',
    ],
    [
      'missing_user_code',
      'not_documented',
      `${A0}/api/management/v2/users/get-users-by-id`,
      'That 404 carries errorCode inexistent_user',
      'A 404 without this code stops the run',
    ],
    [
      'users_by_email',
      'confirmed',
      `${A0}/api/management/v2/users-by-email/get-users-by-email`,
      'GET /api/v2/users-by-email answers an array; the address is compared with its letters as they are',
    ],
    [
      'users_by_email_complete',
      'not_documented',
      `${A0}/api/management/v2/users-by-email/get-users-by-email`,
      'That array is never cut or paged',
      'A search by e-mail never closes a request by itself',
    ],
    [
      'users_list',
      'confirmed',
      `${A0}/api/management/v2/users/get-users`,
      'GET /api/v2/users?per_page=1&include_totals=false answers an array',
    ],
    [
      'delete_user',
      'confirmed',
      `${A0}/api/management/v2/users/delete-users-by-id`,
      'DELETE /api/v2/users/{id} needs delete:users, answers 204 and cannot be undone',
    ],
    [
      'delete_missing_user',
      'not_documented',
      `${A0}/api/management/v2/users/delete-users-by-id`,
      'A deletion of a user who is not there answers 404',
      'A 404 to a deletion is never counted as done',
    ],
    [
      'delete_reach',
      'not_documented',
      `${A0}/manage-users/user-accounts/delete-users`,
      'The deletion also ends sessions, tokens and memberships',
      'Declared as not checked; the report says so',
    ],
    [
      'error_body',
      'not_documented',
      `${A0}/api/management/v2/users/get-users-by-id`,
      'Errors are JSON with statusCode, error, message and errorCode',
      'Only a short code is ever taken from an error',
    ],
    [
      'error_statuses',
      'confirmed',
      `${A0}/api/management/v2/users/delete-users-by-id`,
      '401 invalid token, 403 missing scope, 429 too many requests',
    ],
    [
      'rate_headers',
      'confirmed',
      `${A0}/troubleshoot/customer-support/operational-policies/rate-limit-policy`,
      'A 429 comes with X-RateLimit-Reset',
    ],
    [
      'rate_reset_unit',
      'not_documented',
      `${A0}/troubleshoot/customer-support/operational-policies/rate-limit-policy`,
      'X-RateLimit-Reset is a time in epoch seconds',
      'A wait longer than the limit ends the request instead',
    ],
    [
      'logs',
      'confirmed',
      `${A0}/deploy-monitor/logs/log-data-retention`,
      'Logs can only be read; they are kept 1 to 30 days, by plan',
    ],
    [
      'no_sandbox',
      'confirmed',
      `${A0}/get-started/auth0-overview/create-tenants/set-up-multiple-environments`,
      'There is no sandbox host: tests need a tenant of their own',
    ],
    [
      'gdpr_page',
      'not_readable',
      `${A0}/secure/data-privacy-and-compliance/gdpr/gdpr-right-to-be-forgotten`,
      'Auth0 describes what the erasure of a user covers',
      'The page answered 404; the overview says only that the profile and its metadata are removed',
    ],
  ]),
  payu: rows([
    [
      'hosts',
      'confirmed',
      `${PU}/docs/payment-flows/auth-and-order/`,
      'Production is secure.payu.com, the sandbox secure.snd.payu.com',
    ],
    [
      'token',
      'confirmed',
      `${PU}/docs/payment-flows/auth-and-order/`,
      'POST /pl/standard/user/oauth/authorize, form encoded, answers access_token',
    ],
    [
      'customer_field',
      'contradicted',
      `${PU}/docs/payment-flows/auth-and-order/`,
      'The token for a customer is asked with ext_customer_id',
      'The example spells it extCustomerId, another page ext_customer_id: both are sent',
    ],
    [
      'unknown_customer',
      'not_documented',
      `${PU}/api/`,
      'A token is given also for a customer PayU does not know, and her list of cards is empty',
      'Seen on the public sandbox on 2026-12-27; the pages do not say it. Declared as a limit: an empty list is no proof for another number of the customer',
    ],
    [
      'paymethods',
      'confirmed',
      `${PU}/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/`,
      'GET /api/v2_1/paymethods answers cardTokens, an empty array when there are none',
    ],
    [
      'blik_tokens',
      'confirmed',
      `${PU}/api/`,
      'The same answer has blikTokens when the customer has BLIK tokens, and leaves it out when she has none',
      'The example of the reference shows it; the public sandbox left it out on 2026-12-27. Left out beside the list of cards it is read as none; anything else in its place is unknown',
    ],
    ['delete_token', 'confirmed', `${PU}/api/`, 'DELETE /api/v2_1/tokens/{token} answers 204'],
    [
      'not_found',
      'not_documented',
      `${PU}/api/`,
      'The deletion of a token that the customer does not hold answers 403 with status.statusCode, not 404',
      'Seen on the public sandbox on 2026-12-27 with an invented token; the pages name neither. A 403 stops the run and a 404 is never counted as done or as nothing',
    ],
    [
      'blik_not_deletable',
      'confirmed',
      `${PU}/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/`,
      'A BLIK token cannot be deleted through the API; the buyer can do it in the bank',
    ],
    [
      'errors',
      'confirmed',
      `${PU}/docs/payment-flows/auth-and-order/`,
      'Errors carry status.statusCode; 401 for a wrong login',
    ],
    [
      'oauth_error_body',
      'not_documented',
      `${PU}/api/`,
      'A refused token request answers { error }',
      'Only a short code is ever taken from an error',
    ],
    [
      'rate_limit',
      'not_documented',
      `${PU}/docs/testing/sandbox/`,
      'Production limits requests with 429',
      'A 429 is retried with a growing wait, then the run fails',
    ],
    [
      'orders',
      'confirmed',
      `${PU}/api/`,
      'An order is read by its id only, and nothing erases the data of its buyer',
    ],
    [
      'cache_header',
      'confirmed',
      `${PU}/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/`,
      'The examples send Cache-Control: no-cache',
    ],
    [
      'auth_page',
      'not_readable',
      `${PU}/docs/get-started/integration-overview/authentication/`,
      'The pages on authentication and on status codes say the same',
      'Both answered 403',
    ],
    [
      'privacy_route',
      'confirmed',
      'https://poland.payu.com/privacy-portal/privacy-statement/',
      'PayU takes requests about personal data through its privacy form',
    ],
  ]),
  przelewy24: rows([
    [
      'hosts',
      'confirmed',
      P24,
      'Production is secure.przelewy24.pl, the sandbox sandbox.przelewy24.pl',
      'Read in a browser, because a script builds the page',
    ],
    ['auth', 'confirmed', P24, 'Basic authentication with posId and the key for reports'],
    ['test_access', 'confirmed', P24, 'GET /api/v1/testAccess checks the login'],
    [
      'no_erasure',
      'confirmed',
      P24,
      'No documented method deletes or anonymises anything',
      'The page lists 19 methods and says that it covers the most common ones. The connector erases nothing: a manual step, and the request stays open',
    ],
    [
      'no_search_by_person',
      'confirmed',
      P24,
      'No documented method finds the payments of a person',
      'A payment is read by its sessionId; a list by dates (at most 31 days at once) has to be switched on by the operator',
    ],
    [
      'blik_aliases',
      'confirmed',
      P24,
      'BLIK aliases can be looked up by e-mail and no documented method removes them',
    ],
    [
      'errors_limits',
      'not_documented',
      P24,
      'Limits of requests',
      'The codes of errors are described, a limit of requests is not',
    ],
    [
      'privacy_route',
      'confirmed',
      'https://www.przelewy24.pl/obowiazek-informacyjny-rodo-akceptanci',
      'Requests about personal data go to the data protection officer of the operator',
    ],
    [
      'retention',
      'confirmed',
      'https://www.przelewy24.pl/obowiazek-informacyjny-rodo-akceptanci',
      'The operator keeps data of transactions for years by law, so an erasure can be refused',
    ],
  ]),
  mailchimp: rows([
    [
      'host',
      'contradicted',
      `${MC}/docs/fundamentals/`,
      'The API lives at https://<data centre of the key>.api.mailchimp.com',
      'The documentation gives https://api.mailchimp.com/3.0/: a key without a data centre now goes there; a key with one keeps its address',
    ],
    [
      'auth',
      'confirmed',
      `${MC}/api-concepts/authentication`,
      'Basic authentication with any user name and the key as the password',
    ],
    ['ping', 'confirmed', `${MC}/api/ping/`, 'GET /3.0/ping checks the key and names no account'],
    [
      'root',
      'confirmed',
      `${MC}/api/root/`,
      'GET /3.0/ answers account_id and account_name; fields narrows the answer',
    ],
    [
      'member',
      'confirmed',
      `${MC}/api/list-members/get-member-info/`,
      'A member is addressed by the MD5 of the lower-case address and answers id and merge_fields',
    ],
    [
      'name_fields',
      'not_documented',
      `${MC}/api/list-members/get-member-info/`,
      'Her name is in the merge fields FNAME and LNAME',
      'Without a name a person is asked',
    ],
    [
      'not_found',
      'not_documented',
      `${MC}/docs/errors/`,
      'A 404 for a member means that the address is not on that list',
      'Only the general meaning of 404 is documented, so the list itself is read as well',
    ],
    [
      'archived',
      'not_documented',
      `${MC}/api/list-members/get-member-info/`,
      'The lookup also finds an archived contact',
      'Declared as a limit: archived contacts have to be checked in the panel',
    ],
    [
      'lists',
      'confirmed',
      `${MC}/api/lists/list`,
      'GET /3.0/lists: count up to 1000, offset, total_items',
    ],
    [
      'list',
      'confirmed',
      `${MC}/api/lists/get-lists-info/`,
      'GET /3.0/lists/{id} answers the list',
    ],
    [
      'delete_permanent',
      'confirmed',
      `${MC}/api/list-members/delete-list-member/`,
      'The permanent deletion answers 204, removes her personal data and blocks a new import',
    ],
    [
      'archive',
      'confirmed',
      `${MC}/api/list-members/archive-list-member/`,
      'DELETE of a member only archives; the connector never calls it',
    ],
    [
      'errors',
      'confirmed',
      `${MC}/docs/errors/`,
      'Errors are JSON with type, title, status and detail',
    ],
    [
      'forbidden',
      'confirmed',
      `${MC}/api-concepts/rate-limits-and-timeouts/`,
      'A 403 is a missing right, or a limit, and may have no JSON',
      'Either way the lists count as not read',
    ],
    [
      'limits',
      'confirmed',
      `${MC}/api-concepts/rate-limits-and-timeouts/`,
      'Ten connections at once, then 429; no Retry-After is promised',
    ],
    [
      'no_scopes',
      'confirmed',
      `${MC}/api-concepts/authentication/api-keys`,
      'A key has the whole access of its user',
    ],
    [
      'per_audience',
      'confirmed',
      'https://mailchimp.com/help/delete-contacts/',
      'A person is deleted audience by audience',
    ],
    [
      'no_sandbox',
      'not_documented',
      `${MC}/api-concepts/authentication`,
      'There is no test host',
      'The contract check wants an audience made for it',
    ],
    [
      'shop_customers',
      'confirmed',
      `${MC}/api/e-commerce/customers/delete-store-customer`,
      'Customers of a connected shop are deleted by another call; the connector does not look at them',
    ],
  ]),
  getresponse: rows([
    [
      'auth',
      'confirmed',
      'https://apidocs.getresponse.com/v3/authentication',
      'https://api.getresponse.com/v3 with X-Auth-Token: api-key <key>',
    ],
    [
      'account',
      'not_documented',
      GR,
      'GET /v3/accounts answers accountId',
      'Not in the part that was read; without it the account stays unconfirmed',
    ],
    [
      'search_all_lists',
      'contradicted',
      GR,
      'GET /v3/contacts searches the whole account, and additionalFlags=exactMatch makes it exact',
      'The group of contacts has a search inside one list only: each configured list is searched, and the other lists are a manual step',
    ],
    [
      'search_in_list',
      'confirmed',
      GR,
      'GET /v3/campaigns/{id}/contacts takes query[email], fields, perPage and page',
    ],
    [
      'address_compare',
      'not_documented',
      GR,
      'The search compares the whole address',
      'Every row is compared here, in lower case',
    ],
    [
      'contact_rows',
      'not_readable',
      GR,
      'The answer is an array of contacts with contactId, email, name and campaign',
      'The description has 2.5 million characters and its schemas were not reached; another shape stops the run',
    ],
    ['paging', 'confirmed', GR, 'perPage up to 1000; the pages are numbered'],
    [
      'list_by_id',
      'confirmed',
      GR,
      'GET /v3/campaigns/{id} answers 404 with the code 1013 for a list that is not there',
    ],
    [
      'contact_by_id',
      'confirmed',
      GR,
      'GET /v3/contacts/{id} knows active contacts only and answers 404 with the code 1013',
    ],
    ['delete_contact', 'confirmed', GR, 'DELETE /v3/contacts/{id} answers 204'],
    ['error_body', 'confirmed', GR, 'Errors are JSON with httpStatus, code and message'],
    [
      'bad_key_status',
      'contradicted',
      'https://apidocs.getresponse.com/v3/errors',
      'A wrong key answers 401 with the code 1014',
      'The page of errors says 403, the description 401: the stand-in is tested with both',
    ],
    [
      'rate_headers',
      'confirmed',
      'https://apidocs.getresponse.com/v3/limits',
      '30 000 calls in ten minutes and 80 a second; X-RateLimit-Reset says when to go on',
    ],
    [
      'rate_reset_format',
      'not_documented',
      'https://apidocs.getresponse.com/v3/limits',
      'X-RateLimit-Reset reads like "432 seconds"',
      'A header that cannot be read means a growing wait',
    ],
    [
      'restorable',
      'confirmed',
      'https://www.getresponse.com/help/how-do-i-remove-a-list-of-contacts.html',
      'A removed contact can be restored for 60 days',
    ],
    [
      'inactive_not_in_api',
      'not_documented',
      GR,
      'No call shows or purges removed contacts',
      'A manual step in every report',
    ],
    [
      'gdpr_pages',
      'not_readable',
      'https://www.getresponse.com/help/how-do-i-get-my-account-ready-for-gdpr.html',
      'GetResponse describes how to handle a request for erasure',
      'The page answered 404',
    ],
    [
      'contact_identity',
      'confirmed',
      'https://apidocs.getresponse.com/v3/errors',
      'A contact is one address on one list',
    ],
    [
      'no_sandbox',
      'not_documented',
      'https://apidocs.getresponse.com/v3/quick-start',
      'There is no test host',
      'The contract check wants a list made for it',
    ],
  ]),
  fakturownia: rows([
    ['host', 'confirmed', FA, 'Every account has its own address, https://<name>.fakturownia.pl'],
    ['auth', 'confirmed', FA, 'The token goes into the header Authorization: Bearer'],
    ['paging', 'confirmed', FA, 'per_page up to 100; page starts at 1'],
    ['client_search', 'confirmed', FA, 'GET /clients.json takes external_id or email'],
    [
      'address_compare',
      'not_documented',
      FA,
      'The search by e-mail compares the whole address',
      'Seen on a trial account on 2026-12-27: a part of the address found nothing. Every card is compared here all the same',
    ],
    ['client_calls', 'confirmed', FA, 'GET, PUT with { client } and DELETE on /clients/{id}.json'],
    [
      'delete_answer',
      'not_documented',
      FA,
      'What a deletion answers, and what it does to a client with invoices',
      'Seen on a trial account on 2026-12-27: 200 for a client without invoices, and a client with a proforma was deleted too, its proforma stayed. A card with invoices is never deleted here, and the card is read again afterwards',
    ],
    [
      'missing_client',
      'not_documented',
      FA,
      'A card that is not there answers 404',
      'Seen on a trial account on 2026-12-27 after a deletion. A deletion counts only when the search does not find the card either',
    ],
    [
      'client_fields',
      'confirmed',
      FA,
      'The contact fields of a card: email, phone, mobile_phone, fax, www, note, person, delivery_address, bank, bank_account',
    ],
    [
      'invoices_of_client',
      'confirmed',
      FA,
      'GET /invoices.json takes client_id, period=all and include_positions',
    ],
    [
      'invoice_rows',
      'not_documented',
      FA,
      'An invoice in a list says client_id, number and the data of the buyer',
      'Seen on a trial account on 2026-12-27 for proformas. A row without the asked client_id stops the run',
    ],
    ['no_search_by_buyer', 'confirmed', FA, 'No filter finds invoices by the address of the buyer'],
    ['categories', 'confirmed', FA, 'GET /categories.json lists categories, which hold nobody'],
    ['validation_error', 'confirmed', FA, 'A refused change answers 422 with code: error'],
    [
      'other_errors',
      'not_documented',
      FA,
      '401, 404, 429 and limits of requests',
      'Seen on a trial account on 2026-12-27: 401 for a wrong token, 404 for an invoice that is gone; 429 and limits were not. Every unknown answer stops the run',
    ],
    [
      'invoice_calls',
      'confirmed',
      FA,
      'Calls that delete or cancel an invoice exist; the connector has none of them',
    ],
    [
      'invoice_after_anonymise',
      'not_documented',
      FA,
      'Emptying the contact fields of a card changes nothing on its invoices, and the buyer stays on them',
      'Seen on a trial account on 2026-12-27 for one proforma. The invoices are compared before and after, and they are reported as kept',
    ],
    [
      'invoice_after_client_delete',
      'not_documented',
      FA,
      'An invoice keeps the data of the buyer when its client is deleted, or the deletion is refused',
      'Seen on a trial account on 2026-12-27 for one proforma: the client was deleted and the proforma stayed with the buyer on it; the list by the number of the deleted client was then no list. A card with invoices is never deleted here; invoices without a card are named as out of reach in every report',
    ],
    [
      'no_sandbox',
      'not_documented',
      FA,
      'There is no test host',
      'The contract check wants an account without invoices',
    ],
    [
      'gdpr_help',
      'not_readable',
      'https://pomoc.fakturownia.pl/',
      'The help describes a function for erasing the data of a client',
      'The search of the help did not answer the question',
    ],
  ]),
  baselinker: rows([
    [
      'address',
      'confirmed',
      BL,
      'One address for everything: POST https://api.baselinker.com/connector.php with the form fields method and parameters (JSON)',
    ],
    [
      'token_header',
      'confirmed',
      BL,
      'The token goes into the header X-BLToken; a token in the body is deprecated',
    ],
    [
      'token_reach',
      'not_documented',
      BL,
      'A token can be limited to reading or to chosen methods',
      'No page says so, so the token is taken to open everything: the connector sends three reading methods and a test fails on any other',
    ],
    [
      'account',
      'not_documented',
      BL,
      'A method says whose account the token belongs to',
      'There is none in the index: the account stays unconfirmed',
    ],
    [
      'no_sandbox',
      'not_documented',
      BL,
      'There is no test address',
      'The contract check only reads, and only an address made for it',
    ],
    ['limit', 'confirmed', BL, '100 requests a minute'],
    [
      'over_limit',
      'not_documented',
      BL,
      'What the API answers above the limit',
      'Any refusal stops the run and is shown with its code',
    ],
    [
      'answer',
      'confirmed',
      BL,
      'Every answer has status SUCCESS or ERROR; an error has error_code and error_message',
    ],
    [
      'error_codes',
      'not_documented',
      BL,
      'The codes for a wrong token, an unknown method and too many requests',
      'No code is read as a meaning: every error stops the run',
    ],
    [
      'sources',
      'confirmed',
      `${BL}?method=getOrderSources`,
      "getOrderSources takes nothing and returns sources: shops and accounts, nobody's order",
    ],
    [
      'by_email',
      'confirmed',
      `${BL}?method=getOrdersByEmail`,
      'getOrdersByEmail takes email and returns orders with order_id',
    ],
    [
      'by_email_reach',
      'not_documented',
      `${BL}?method=getOrdersByEmail`,
      'It returns every order: unconfirmed and archived ones too, however many',
      'Nothing found is never "nothing there", and the orders it may miss are a manual step',
    ],
    [
      'address_compare',
      'not_documented',
      `${BL}?method=getOrders`,
      'filter_email and getOrdersByEmail compare the whole address, whatever the letters',
      'The address is searched as written and in small letters, and every order is compared here',
    ],
    [
      'orders',
      'confirmed',
      `${BL}?method=getOrders`,
      'getOrders takes filter_email, order_id, date_confirmed_from and get_unconfirmed_orders, and returns at most 100 orders',
    ],
    [
      'paging',
      'confirmed',
      `${BL}?method=getOrders`,
      'After a full page the next one starts at the last date_confirmed plus one second',
    ],
    [
      'paging_same_second',
      'not_documented',
      `${BL}?method=getOrders`,
      'A full page never ends inside one second',
      'A full page from one second stops the run',
    ],
    [
      'one_order',
      'not_documented',
      `${BL}?method=getOrders`,
      'order_id returns that order whatever its state',
      'An answer without exactly that order stops the run',
    ],
    [
      'order_fields',
      'confirmed',
      `${BL}?method=getOrders`,
      'An order holds email, phone, user_login, delivery_fullname, invoice_fullname and the addresses',
    ],
    [
      'delete_orders',
      'confirmed',
      `${BL}?method=deleteOrders`,
      'deleteOrders takes order_ids and returns deleted_order_ids; the connector never calls it',
    ],
    [
      'delete_effect',
      'not_documented',
      `${BL}?method=deleteOrders`,
      'Deleting an order is final and removes its invoice, receipt and shipment',
      'Nothing is deleted: a manual step, and the request stays open',
    ],
    [
      'overwrite',
      'confirmed',
      `${BL}?method=setOrderFields`,
      'setOrderFields overwrites single personal fields of an order (email, phone, names, addresses, comments); only the fields sent are changed',
      'A possible later step: emptying her data in an order that has to stay. Not built: that an empty value empties a field is said for custom fields only',
    ],
    [
      'invoices',
      'confirmed',
      `${BL}?method=getInvoices`,
      'An invoice is found by order_id and holds the name and address of the buyer; the index has no method that deletes one',
      'Not read by the connector: a manual step',
    ],
    [
      'returns',
      'confirmed',
      `${BL}?method=getOrderReturns`,
      'A return is found by order_id and holds contact data and a bank account; no method deletes a return',
      'Not read by the connector: a manual step',
    ],
    [
      'crm',
      'not_readable',
      `${BL}?method=getCrmClients`,
      'The CRM client methods and what they hold',
      'Their pages were not read; named in the manual step',
    ],
  ]),
};

export interface AssumptionCount {
  confirmed: number;
  contradicted: number;
  not_documented: number;
  not_readable: number;
  readOn: string;
}

/** Undefined for a plugin without a list, such as one from outside this repository. */
export function countAssumptions(type: string): AssumptionCount | undefined {
  const list = ASSUMPTIONS[type];
  if (!list || list.length === 0) return undefined;
  const count = (v: Verdict): number => list.filter((a) => a.verdict === v).length;
  return {
    confirmed: count('confirmed'),
    contradicted: count('contradicted'),
    not_documented: count('not_documented'),
    not_readable: count('not_readable'),
    readOn: list.map((a) => a.readOn).sort()[0] ?? ASSUMPTIONS_READ_ON,
  };
}
