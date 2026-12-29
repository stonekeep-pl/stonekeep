/**
 * What the descriptions in `services/` take for granted, and what the documentation said on the day
 * it was read. The same form as `../assumptions.ts`, where these lists are joined to the others.
 */
import type { Assumption, Verdict } from '../assumptions.js';

const READ = '2026-12-27';
type Row = [id: string, verdict: Verdict, source: string, text: string, note?: string];
/**
 * The ids whose claim was seen again on 2026-12-27 in the literal text of the page or of the
 * provider's published specification. Every other row was read through a summarising reader only.
 */
const RAW: Readonly<Record<string, readonly string[]>> = {
  brevo: [
    ...['account', 'find_by_email', 'phone_attribute', 'read_by_id', 'erase_call'],
    'delete_refused',
  ],
  mailerlite: ['check', 'find_by_email', 'delete_keeps', 'forget_call'],
  freshdesk: [
    ...['account', 'find_by_email', 'find_hidden', 'paging', 'read_by_id'],
    ...['hard_delete', 'hard_delete_tickets'],
  ],
  pipedrive: ['auth', 'account', 'search', 'cursor', 'read_by_id', 'delete', 'read_missing'],
  woocommerce: [
    ...['check', 'find_by_email', 'find_role', 'paging', 'read_by_id', 'delete'],
    'delete_status',
  ],
};
const rows = (service: string, list: Row[]): Assumption[] =>
  list.map(([id, verdict, source, text, note]) => ({
    ...{ id, text, verdict, source, readOn: READ },
    seenIn: RAW[service]?.includes(id) === true ? ('raw' as const) : ('summary' as const),
    ...(note !== undefined ? { note } : {}),
  }));

const BR = 'https://developers.brevo.com';
const ML = 'https://developers.mailerlite.com';
const FD = 'https://developers.freshdesk.com/api/';
const PD = 'https://developers.pipedrive.com/docs/api/v1';
const PDG = 'https://pipedrive.readme.io/docs';
const WC = 'https://woocommerce.github.io/woocommerce-rest-api-docs/';

const UNKNOWN_404 =
  'Nothing found is reported as "not found", never as "not there". A 404 without the documented body is unknown; where no body is documented, a copy after a 404 is refused instead of passing as empty';
const NOT_CALLED = 'The write is refused in the program; it runs against the stand-in only';

export const DEFINED_ASSUMPTIONS: Readonly<Record<string, readonly Assumption[]>> = {
  brevo: rows('brevo', [
    [
      'delete_refused',
      'confirmed',
      `${BR}/reference/delete-contact`,
      'DELETE of a contact may also answer 405, for a contact that is a registered e-mail of the account',
      'Erasing stays refused in the program; any answer but the documented success ends as an error',
    ],
    [
      'auth',
      'confirmed',
      `${BR}/docs/api-key-authentication`,
      'https://api.brevo.com/v3 with the header api-key',
    ],
    [
      'account',
      'confirmed',
      `${BR}/reference/get-account`,
      'GET /v3/account proves the key and names organization_id and companyName',
    ],
    [
      'find_by_email',
      'confirmed',
      `${BR}/reference/get-contact-info`,
      'GET /v3/contacts/{email} with identifierType=email_id answers with one contact: id, email, attributes',
    ],
    [
      'find_letters',
      'not_documented',
      `${BR}/reference/get-contact-info`,
      'How the letters of an address are compared',
      'Two spellings are asked for, and the address of the answer is compared here',
    ],
    [
      'find_404',
      'confirmed',
      `${BR}/reference/get-contact-info`,
      'An unknown contact answers 404 with a message',
      UNKNOWN_404,
    ],
    [
      'find_404_code',
      'not_documented',
      `${BR}/reference/get-contact-info`,
      'The code in the body of that 404',
      UNKNOWN_404,
    ],
    [
      'one_per_address',
      'confirmed',
      `${BR}/reference/create-contact`,
      'An address identifies one contact: creating a second one is a conflict',
    ],
    [
      'name_attributes',
      'not_documented',
      `${BR}/reference/get-contact-info`,
      'The names of the attributes with the first and last name: the pages show three different pairs',
      'All three pairs are read; with other names a person is asked',
    ],
    [
      'phone_attribute',
      'confirmed',
      `${BR}/reference/get-contact-info`,
      'The phone is the attribute SMS',
    ],
    [
      'read_by_id',
      'confirmed',
      `${BR}/reference/get-contact-info`,
      'GET /v3/contacts/{id} with identifierType=contact_id answers with the same contact',
    ],
    [
      'erase_call',
      'confirmed',
      `${BR}/reference/delete-contact`,
      'DELETE /v3/contacts/{id} answers 204 without a body, 404 for an unknown contact',
      NOT_CALLED,
    ],
    [
      'erase_meaning',
      'not_documented',
      `${BR}/reference/delete-contact`,
      'Whether the deletion is permanent, and what stays (blocklist, campaign statistics)',
      'A manual step asks the provider; the request stays open until a person confirms',
    ],
    [
      'transactional_logs',
      'confirmed',
      `${BR}/reference/delete-an-smtp-transactional-log`,
      'Logs of transactional mail are deleted by a separate call, by the address of the recipient',
      'Not called: a manual step names it',
    ],
    [
      'errors_401_403',
      'not_documented',
      `${BR}/reference/get-contact-info`,
      'The bodies of 401 and 403',
      'Only the status and a code of a safe form are kept from an error',
    ],
    [
      'limits',
      'confirmed',
      `${BR}/docs/api-limits`,
      'Contacts: 10 requests a second; the account call: 100 an hour; 429 beyond',
    ],
    [
      'retry_after',
      'not_documented',
      `${BR}/docs/limit-headers`,
      'A Retry-After header on 429 (the pages name x-sib-ratelimit-reset)',
      'Without the header the usual growing wait is used',
    ],
  ]),
  mailerlite: rows('mailerlite', [
    [
      'auth',
      'confirmed',
      `${ML}/getting-started`,
      'https://connect.mailerlite.com/api with Authorization: Bearer',
    ],
    [
      'check',
      'confirmed',
      `${ML}/api/subscribers`,
      'GET /api/subscribers?limit=0 answers with the total only',
    ],
    [
      'account',
      'not_documented',
      `${ML}/getting-started`,
      'A call that says whose account a token opens',
      'The account stays unconfirmed, so nothing found or missed closes a request by itself',
    ],
    [
      'find_by_email',
      'confirmed',
      `${ML}/api/subscribers`,
      'GET /api/subscribers/{email} answers with data: id, email, fields.name, fields.last_name, fields.phone',
    ],
    [
      'find_encoding',
      'not_documented',
      `${ML}/api/subscribers`,
      'Whether the address in the path has to be URL-encoded (the example is not)',
      'It is sent encoded; an answer with another address is refused',
    ],
    [
      'find_404_body',
      'not_documented',
      `${ML}/api/subscribers`,
      'The body of the 404 for an unknown subscriber',
      UNKNOWN_404,
    ],
    [
      'one_per_address',
      'confirmed',
      `${ML}/api/subscribers`,
      'Creating a subscriber with a known address updates that subscriber',
    ],
    [
      'delete_keeps',
      'confirmed',
      `${ML}/api/subscribers`,
      'DELETE /api/subscribers/{id} removes the subscriber and keeps all information',
      'Never used: it is no erasure',
    ],
    [
      'forget_call',
      'confirmed',
      `${ML}/api/subscribers`,
      'POST /api/subscribers/{id}/forget answers 200; the data are deleted within 30 days',
      NOT_CALLED,
    ],
    [
      'forget_read_back',
      'not_documented',
      `${ML}/api/subscribers`,
      'What a read of the subscriber shows after forget, and what stays after 30 days',
      'Nothing is read back: the result is "accepted", and a manual step covers the 30 days',
    ],
    [
      'rate_limit',
      'confirmed',
      `${ML}/getting-started`,
      '120 requests a minute; 429 with Retry-After in seconds',
    ],
    [
      'phone_search',
      'not_documented',
      `${ML}/api/subscribers`,
      'A search by phone or by an own number',
      'Only the address is searched for',
    ],
  ]),
  freshdesk: rows('freshdesk', [
    [
      'list_other_emails',
      'not_documented',
      FD,
      'A row of the list of contacts carries other_emails',
      'The sample of the list does not show the field, only the view of one contact does. A row without it is compared by its main address, and the copy is read from the view of the contact.',
    ],
    [
      'auth',
      'confirmed',
      FD,
      'https://{domain}.freshdesk.com/api/v2, Basic with the API key as the user and X as the password',
    ],
    ['account', 'confirmed', FD, 'GET /api/v2/account answers with account_id and account_name'],
    [
      'account_role',
      'not_documented',
      FD,
      'Which role may read the account',
      'A refusal leaves the account unconfirmed',
    ],
    [
      'find_by_email',
      'confirmed',
      FD,
      'GET /api/v2/contacts?email= answers with an array of contacts: id, name, email, other_emails, phone, mobile',
    ],
    [
      'find_exact',
      'not_documented',
      FD,
      'Whether the filter is exact, how it compares letters and whether it covers other_emails',
      'Rows are compared here; nothing found is never "not there"',
    ],
    [
      'find_hidden',
      'confirmed',
      FD,
      'The list shows only contacts that are neither blocked nor deleted',
      'A manual step covers the others',
    ],
    [
      'find_empty',
      'not_documented',
      FD,
      'The answer when nobody is found',
      'Only an empty array is accepted',
    ],
    ['paging', 'confirmed', FD, 'page from 1, per_page up to 100'],
    [
      'read_by_id',
      'confirmed',
      FD,
      'GET /api/v2/contacts/{id} answers with the contact, 404 for an unknown id',
    ],
    [
      'hard_delete',
      'confirmed',
      FD,
      'DELETE /api/v2/contacts/{id}/hard_delete?force=true answers 204 and removes the contact for good',
      NOT_CALLED,
    ],
    [
      'hard_delete_tickets',
      'confirmed',
      FD,
      'The permanent deletion also deletes every ticket of the contact',
      'The manual step says so before anything else',
    ],
    [
      'error_bodies',
      'not_documented',
      FD,
      'The bodies of 401, 403, 404 and 429',
      'Only the status and a code of a safe form are kept',
    ],
    ['rate_limit', 'confirmed', FD, 'A limit per minute by plan; 429 with Retry-After'],
  ]),
  pipedrive: rows('pipedrive', [
    [
      'read_missing',
      'not_documented',
      `${PD}/openapi-v2.yaml`,
      'An unknown person id is answered with 404',
      UNKNOWN_404,
    ],
    [
      'auth',
      'confirmed',
      `${PDG}/core-api-concepts-authentication`,
      'The token in the header x-api-token',
    ],
    [
      'host',
      'confirmed',
      `${PDG}/core-api-concepts-requests`,
      'https://{companydomain}.pipedrive.com/api/v2 and /api/v1',
    ],
    [
      'account',
      'confirmed',
      `${PD}/Users`,
      'GET /api/v1/users/me answers with data.company_id and data.company_name',
    ],
    [
      'search',
      'confirmed',
      `${PD}/Persons`,
      'GET /api/v2/persons/search with term, fields=email and exact_match; rows in data.items[].item with id, name, emails, phones',
    ],
    ['search_letters', 'confirmed', `${PD}/Persons`, 'exact_match is not case sensitive'],
    [
      'search_empty',
      'not_documented',
      `${PD}/Persons`,
      'The answer when nobody is found',
      'Only an empty list is accepted',
    ],
    [
      'search_deleted',
      'not_documented',
      `${PD}/Persons`,
      'Whether the search shows persons marked as deleted, and how soon a new one is found',
      'Nothing found is never "not there"',
    ],
    [
      'cursor',
      'confirmed',
      `${PDG}/core-api-concepts-pagination`,
      'cursor and limit; additional_data.next_cursor is null at the end',
    ],
    ['read_by_id', 'confirmed', `${PD}/Persons`, 'GET /api/v2/persons/{id} answers with data.id'],
    [
      'delete',
      'confirmed',
      `${PD}/Persons`,
      'DELETE /api/v2/persons/{id} answers 200 and marks the person; permanent after 30 days',
      NOT_CALLED,
    ],
    [
      'delete_read_back',
      'not_documented',
      `${PD}/Persons`,
      'What a read shows during those 30 days, and the answer for an unknown person',
      'Nothing is read back: the result is "accepted", and a manual step covers the 30 days',
    ],
    [
      'linked_items',
      'not_documented',
      `${PD}/Persons`,
      'What happens to deals, activities, notes, mail and files of a deleted person',
      'A manual step: a person looks through them',
    ],
    [
      'rate_limit',
      'confirmed',
      `${PDG}/core-api-concepts-rate-limiting`,
      'The search: 10 requests in 2 seconds; 429 beyond',
    ],
    [
      'retry_after',
      'not_documented',
      `${PDG}/core-api-concepts-rate-limiting`,
      'A Retry-After header on 429',
      'Without the header the usual growing wait is used',
    ],
  ]),
  woocommerce: rows('woocommerce', [
    [
      'delete_status',
      'not_documented',
      WC,
      'DELETE of a customer answers 200: the page shows the body and no status',
      NOT_CALLED,
    ],
    ['auth', 'confirmed', WC, 'Over https: Basic with the consumer key and the consumer secret'],
    ['host', 'confirmed', WC, 'https://{shop}/wp-json/wc/v3 on the host of the shop'],
    [
      'check',
      'confirmed',
      WC,
      'GET /wp-json/wc/v3/system_status needs the key and holds no customer',
    ],
    ['shop_id', 'not_documented', WC, 'Any id of the shop', 'The account stays unconfirmed'],
    [
      'find_by_email',
      'confirmed',
      WC,
      'GET /wp-json/wc/v3/customers?email= answers with an array: id, email, first_name, last_name, billing',
    ],
    ['find_role', 'confirmed', WC, 'Without role=all only users with the role customer are listed'],
    [
      'find_exact',
      'not_documented',
      WC,
      'Whether the filter is exact, covers billing.email, and how it compares letters',
      'Rows are compared here; nothing found is never "not there"',
    ],
    ['paging', 'confirmed', WC, 'page and per_page, 10 by default'],
    [
      'paging_max',
      'not_documented',
      WC,
      'The largest per_page',
      'The default of 10 is asked for, and only an empty page ends the list',
    ],
    ['read_by_id', 'confirmed', WC, 'GET /wp-json/wc/v3/customers/{id} answers with the customer'],
    [
      'read_404',
      'not_documented',
      WC,
      'The code of the 404 for an unknown customer (the pages show 404 for other resources)',
      'Before a deletion the same read has to show the record',
    ],
    [
      'delete',
      'confirmed',
      WC,
      'DELETE /wp-json/wc/v3/customers/{id}?force=true deletes for good and answers with the customer',
      NOT_CALLED,
    ],
    [
      'orders_stay',
      'not_documented',
      WC,
      'What happens to the orders of a deleted customer',
      'A manual step: orders keep their own copy of the billing data',
    ],
    [
      'guest_orders',
      'not_documented',
      WC,
      'A search of orders by the billing address, so the orders of a guest',
      'A manual step in the panel of the shop',
    ],
    [
      'anonymise',
      'not_documented',
      WC,
      'Any call that anonymises an order or erases personal data',
      'A manual step',
    ],
    ['limits', 'not_documented', WC, '403, 429 and limits', 'The usual waits of the HTTP client'],
  ]),
};
