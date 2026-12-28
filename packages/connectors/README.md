# @stonekeep/connectors

Connectors with which Stonekeep looks for one person in the services beside your database. Stripe, Auth0, PayU,
Mailchimp, GetResponse and Fakturownia: finds the record and deletes what the service allows. 17 more, such as HubSpot,
Shopify, WooCommerce and BaseLinker: finds and copies, deletes nothing. Most were never proven on a real customer account:
[state of each](https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/integracje.md) (in Polish).

Secrets are references, never values in the config. HTTP 429 is retried. The database goes first; the connectors run in
parallel only when it succeeded, and everything comes back in one report.

Used by [`@stonekeep/cli`](https://www.npmjs.com/package/@stonekeep/cli) (`stonekeep delete`) and by
the Stonekeep console (commercial).

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
