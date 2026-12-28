# SaaS connectors and the deletion orchestrator (Stage 3)

`@stonekeep/connectors` extends `stonekeep delete` beyond your own database. A single run erases the
subject in Postgres (the Stage 2 engine) **and** in every configured SaaS tool. All of them run in
parallel and produce one aggregated report.

## Configuration

Add a `saas:` list to `stonekeep.connector.yaml`:

```yaml
saas:
  - type: stripe
    apiKey: env:STRIPE_API_KEY # a reference, never the key itself
    identity:
      customerId: { column: stripe_customer_id } # column on the subject table
      email: { column: email } # fallback lookup
    # allowLiveMode: true          # sk_live_ keys are refused without this

  - type: auth0
    domain: acme.eu.auth0.com
    credentials:
      clientId: env:AUTH0_CLIENT_ID # M2M app with read:users + delete:users
      clientSecret: file:/run/secrets/auth0_client_secret
    # or: credentials: { token: env:AUTH0_MGMT_TOKEN }
    identity:
      userId: { column: auth0_user_id }
      email: { column: email }
```

Each plugin validates its own entry with zod. Unknown keys, unknown types, malformed hostnames,
missing identity mappings and duplicate `name`s are all rejected before any network call. To run two
instances of one plugin, give each a `name`, for example `stripe-eu`.

## Credentials

- Config only ever holds a **secret reference**, `scheme:id`. A literal value such as
  `sk_test_…` is rejected, and the error message doesn't echo it back.
  - `env:NAME` reads an environment variable.
  - `file:/path` reads a mounted secret, such as a Docker or Kubernetes secret or a CSI secret-store
    driver.
  - Other schemes can be added with `SecretResolver.register('vault', provider)`. That's how you
    connect Vault, AWS Secrets Manager or GCP Secret Manager.
- Resolved values are wrapped in `Secret`. `String()`, template literals, `JSON.stringify` and
  `util.inspect` all print `[redacted] (env:NAME)`. The value is only available through
  `reveal()`, which the HTTP layer calls when it builds the auth header.
- **The project cannot choose where a key goes.** The connector file comes with a cloned repository, so an
  entry may name only the provider's own address over `https` (`apiBase`, or the Auth0 `domain` under
  `auth0.com`) or this computer (`127.0.0.1`, `[::1]`, `localhost`). Stand-ins under `*.localhost` and `*.test`
  need `https`: a DNS server is asked for these names, and one of the network may answer. For a custom
  Auth0 domain, a GetResponse MAX address or an own proxy, name the host outside the project:
  `STONEKEEP_TRUSTED_HOSTS=login.example.com,proxy.example.com`. Every other address is refused before a key
  is read and before any request, in a dry run too.
  Which **account** it is, the project still chooses where a provider gives each customer an address of its own
  (`sklep.eu.auth0.com`, `sklep.fakturownia.pl`, IdoSell, Livespace, Zendesk and others), and which variable or file
  holds the key. The key goes to that provider only, never to the owner of the account, but what the provider shows
  them of a refused request we could not check. In somebody else's project read these entries before the first run.
  The owner of an Auth0 account may see the client id of a refused sign-in, so `clientId` comes only from a
  variable with `AUTH0` in its name (`env:AUTH0_CLIENT_ID`), never from one named as a secret, a token or a key.
  With another name, or a file, name the account outside the project: `STONEKEEP_TRUSTED_HOSTS=sklep.eu.auth0.com`.
  The same holds for `apiKey` of Zendesk, which is its client id: `env:ZENDESK_API_KEY`.
- Key formats are checked offline:
  - Stripe keys must be `sk_` or `rk_`, so publishable keys are refused, and live keys need opt-in.
  - Auth0 client ids are checked for shape, and static tokens must be JWT-shaped.
- An online check runs before any destructive step: Stripe `GET /v1/customers?limit=1`, and the
  Auth0 token request followed by `GET /api/v2/users`.

## Resilience

The `HttpClient` handles retries and error hygiene.

**Retries**

- **429** is always retried. The wait is `Retry-After` (in seconds or as an HTTP date), then Auth0's
  `X-RateLimit-Reset` (epoch seconds), and otherwise exponential backoff with full jitter:
  `random(0, min(maxDelay, base × 2^(attempt−1)))`. If a server asks for a longer wait than
  `maxDelayMs`, the request fails instead of hanging.
- **5xx, network errors and cut answers** are retried only for GET, DELETE, the token requests of
  Auth0 and PayU, and Stripe POSTs. Stripe POSTs carry an `Idempotency-Key`, so a retry **within one
  run** isn't applied twice. The key is random per run: it does not protect a second run.
- **Mailchimp's `delete-permanent`** is irreversible and its repetition is not documented, so it is
  sent once.
- **A lost answer is not a failure and not a success.** A write that ended in a 5xx, a network error
  or a cut answer has `error.outcome: unknown`. The request stays open, and the next step is to look at
  the provider, not to repeat the call. A person can then confirm the result in the decisions file.
- **A 2xx answer counts only when it proves the change**, as the provider documents it: Stripe returns the
  customer with empty fields, the card attached to nobody and the tax id with `deleted: true`; Mailchimp,
  Auth0 and PayU answer 204. An error inside a 200, a web page or an empty answer is `outcome: unknown`.
- **A redirect is never followed** (`redirect: 'error'`). It would carry the key or the data of the person
  to another host. A redirected write is `unknown`, and nothing is repeated.
- Defaults: 5 attempts, 500 ms base delay, 30 s maximum delay.

**What errors and logs contain**

- Errors carry the HTTP status plus a vendor machine code, such as Stripe's `code`/`type` or Auth0's
  `errorCode`. The code only gets through if it matches `^[A-Za-z0-9_.:-]{1,64}$`, whatever the
  plugin extracted. A code that repeats something we sent, or looks like an id or a key, is dropped.
- Response bodies, ids and query strings are never logged or reported, because vendor messages often
  echo emails. Logs record path templates such as `/v1/customers/{id}`.

## Other places of the same person

One id leads to one record. The same person often has more, so each connector looks for them:

| Provider    | Looked for                                                                                                                                                   | Cannot be looked for                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stripe      | other customers with the same e-mail, subscriptions, payments, invoices, saved cards and tax ids, cards and bank accounts saved the older way (counted only) | payments of guests (no customer object)                                                                                                                    |
| Auth0       | other accounts with the same e-mail, e.g. a Google login                                                                                                     | an account without an e-mail; logs, sessions and memberships in organizations                                                                              |
| Mailchimp   | the same address in audiences that are not in the config                                                                                                     | archived contacts, reports of campaigns, shop data                                                                                                         |
| GetResponse | other contacts with the same address on the configured lists                                                                                                 | lists that are not in the config (the documented search works inside one list); contacts removed in the last 60 days; the activity of a contact, shop data |
| Fakturownia | other client cards with the same e-mail                                                                                                                      | invoices without a card of this person; expenses (cost invoices)                                                                                           |

**Every declared place stands in every result.** A connector names each resource of its declaration in a
dry run, in a real run, for an unknown person and without an identifier; a contract test over all
connectors holds this. A place the program cannot look into (the right column) is reported as
`unknown / not_covered` with the cause `out_of_reach` and the steps for a person, and the request stays
open until somebody has looked or the shop approved it once in `retentionApprovals`. "Nothing there" is
said only after a reading call whose empty answer proves it: a search that may have missed her is
`search_not_conclusive`. Stripe's list of cards and bank accounts saved the older way
(`GET /v1/customers/{id}/sources`) is read: empty is "nothing", otherwise a manual step with the number.
`request-status` prints next steps that read the same for several places of one system as one line.

- **Other records are named and left alone.** The address may be shared, so the request stays open until a
  person has looked. Records that belong to the same person can be included in the run:
  `--saas-identity-env stripe.otherCustomerIds=VAR` or `auth0.otherUserIds=VAR`, several separated by commas.
  Each of them must have the e-mail of this person. A Mailchimp audience is added to `listIds`.
- **Several records and no id:** the run asks and changes nobody. 0.9.0 changed all of them.
- **An active subscription stops a real run** before the database is touched. Otherwise Stripe would go on
  charging somebody the shop can no longer identify. End the subscription in Stripe, then run again.
- **Guest payments** are an open task in every Stripe report. A shop without guest checkout can approve it once:
  `retentionApprovals: [{ connector: stripe, resource: guest_payment, … }]`.
- A restricted Stripe key needs read rights for Subscriptions, Charges and PaymentIntents too. Without them these
  records are unknown and the request stays open.

**Test data.** A Stripe test key (`sk_test_`, `rk_test_`) and the PayU sandbox never saw the real customers, so
such a request is never closable by itself. A real run stops when the key and the records are of different
modes: a customer with the other `livemode`, or a customer id from your database that the test data does not
have. For PayU set `environment: production`; the sandbox is the default.

## What each connector does

| Connector | Erasure                                                                                                                                                                                                                                                   | Retained                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Stripe    | Blanks `name`, `email`, `phone`, `description`, `address`, `shipping`, `preferred_locales` and every `metadata` key (`POST /v1/customers/{id}` with empty strings). Detaches payment methods and deletes tax IDs. The Customer object is **not** deleted. | Invoices are never modified. They're counted and reported as retained for tax |
| Auth0     | `DELETE /api/v2/users/{id}` for the mapped user id, or for the only account returned by `GET /api/v2/users-by-email`. Only the code `inexistent_user` counts as "no such user"; a 404 to the DELETE is reported as unknown                                | –                                                                             |

Both connectors can be run again: what is already gone is not found the second time. That is no
guarantee against a lost answer, so compare the report with the provider when a run failed. A dry run
changes nothing, but it signs in (Auth0 and PayU need a POST for the token) and looks the person up
with the mapped identifiers.

## Orchestration

### The plan a person saw

A dry run prints a code such as `plan1-hgx2k-…`. `--apply --plan <code>` does exactly that plan: inside the
transaction, with the person locked and before the first change, Stonekeep makes the plan again and
compares. Any difference stops the run with exit code 5 and is named:

- the database or server, its structure, keys, triggers (with their bodies) and rights,
- the connector config, the data map and the rules, the decision of the retention rules,
- the rows of the person by table and action,
- the places outside of the plan where her data was found: a new one counts, more rows in one that was named do not,
- the provider accounts, the records there that would be changed and what happens to them, the person and the ids used
  at the providers, the mode and the options.

`--plan report.json`, the file the dry run wrote with `-o`, also names the table and the numbers. The code
is valid for 72 hours. It holds no personal data. It binds a run to a plan; it is **not a signature** and
does not prove who saw it. Without a database password and without a consent ledger the code does not
cover the person, and the dry run says so.

In a terminal `--apply` without `--plan` shows the plan and asks. A script takes two steps:

```bash
code=$(stonekeep delete --subject-env ID --json | jq -r .plan.code)
stonekeep delete --subject-env ID --apply --plan "$code" --database sklep --services stripe,payu
```

This is still a plan nobody looked at. Put a person between the two lines when you can.

**Which database, and which services.** The plan, the output, the report (`target`) and `request-status` name the
database, the server, the port and the user, never the password. A real run needs two words, before anything is
changed:

- the **name of the database**, as the server gives it. In a terminal the program asks for it, also with `--plan`, and
  "tak" is no name. A script says `--database <name>`. Another name ends with exit code 2 and the address that was
  really used.
- the **services** under `saas`, when there are any: the plan lists each with "środowisko testowe" (Stripe, PayU and
  Przelewy24 tell) or "PRAWDZIWE KONTO"; for the others nothing shows it, so take them for real. In a terminal it is a
  question of its own; a script says `--services stripe,payu`, exactly those of the config.

`--only-database` leaves the services out, in the dry run and in the real run. Their keys are not read and nobody asks
them anything. **Use it on a restored copy: the copy is a copy, Stripe is not.** The report names them as left out and the
request stays open. The code for `--finish-earlier-erasure` covers them, so a later run can finish there. A consent
ledger in the config is a file of the project and is written all the same: use a config without `consent:` on a copy.

### Whose account is it?

A 404 from somebody else's account looks like "the person is not there". So every key is asked whose it is:

| Provider    | Asked                                            | Account                                  |
| ----------- | ------------------------------------------------ | ---------------------------------------- |
| Stripe      | `GET /v1/account`                                | `acct_…` and the mode (`/test`, `/live`) |
| Mailchimp   | `GET /3.0/?fields=account_id,account_name`       | `account_id`                             |
| Auth0       | the tenant answers on its own domain             | the domain                               |
| PayU        | a login works for one point of sale              | environment and a mark of the POS number |
| Przelewy24  | nothing is searched there, so nothing is claimed | —                                        |
| GetResponse | `GET /v3/accounts?fields=accountId,companyName`  | `accountId`                              |
| Fakturownia | the account answers on its own domain            | `<domain>.fakturownia.pl`                |

Accept each account once: answer in the terminal, or `--accept-account stripe=acct_123/live`. The ids are
kept in `stonekeep.accounts.json` next to the config; commit it. Another account than the accepted one
stops the run. While an account is not accepted, or the provider does not say whose key it is (a
restricted Stripe key may lack that right), the request stays open: "check that this key belongs to your
account". The name of the account is shown in a terminal only, never in a report or a CI log.

### Whose record is it?

The same address is never proof by itself: a mailbox is shared, inherited or mistyped, and what is deleted at a
service is gone for somebody else. Stripe, Auth0, Mailchimp, GetResponse and Fakturownia follow one rule:

> Without a link by number in your database (`customerId`, `userId`, `externalId`) or a number named in this case, only
> the same full name proves whose a record is, and only when nothing contradicts and it is the only record. A phone
> alone never proves, it can only contradict: the address and the phone are exactly what a household shares.

More than one record with the address is a question, also when each has her name, and also when the other one was there
only earlier. The same name means the same
words in any order; capitals, Polish marks and the titles Pan, Pani, Mr, Mrs, Ms, dr and inż. do not count. One word
more or less is another name ("Alice i Bob Liddell"), and an address in the field of the name is no name.

Map the column with the first name and the surname, otherwise every record is asked about. A first name alone proves
nothing. The phone is optional. Both are only compared and never lead to a record:

```yaml
identity:
  email: { column: email }
  name: { column: full_name }
  phone: { column: phone }
```

With two columns write `firstName: { column: first_name }` and `lastName: { column: last_name }` instead of `name`. When both are
set and say different things, `name` counts, and the dry run says so.

How often it asks: in a made-up shop, 9 of 20 deletions asked with `name` or both its parts, and all 20 without. The mix
of records was invented, so your shop will differ.

Otherwise the run stops before any change. Look the record up and answer with its number:
`--saas-identity-env getresponse.contactIds=VAR` for hers, `getresponse.notContactIds=VAR` for somebody else's, also
when you do not know. The fields for the other services: `clientIds` / `notClientIds` (Fakturownia),
`otherCustomerIds` / `notCustomerIds` (Stripe), `otherUserIds` / `notUserIds` (Auth0), `listIds` / `notListIds`
(Mailchimp, the ids of the audiences). When all records that were found are hers, write the word `wszystkie` instead of
the numbers. It covers exactly the records with her full name and nothing against it, and it never reaches a record that
somebody called not hers. A record without a name, with the address as its name, with another or an incomplete name
stays a question: give its number, also beside the word (`wszystkie,12345`), or say that it is not hers. Two ways to
sign in at Auth0 often are of both kinds.

The dry run says for each record why it is taken for hers: the number is in your database, a person named it in this
case, or only the address and the full name fit. In the last case it may be somebody of the same name: look before you
approve. The code of the plan covers these records and what happens to them. A record that appears, changes or takes the
place of another one after the plan stops the run before the first change, and one that comes during the run stops that
service.

How the services compare the letters of an address, as their documentation says (read on 20 December 2026):

| Service     | Letters                                                                                          | Source                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Stripe      | capital and small letters differ                                                                 | [List all customers](https://docs.stripe.com/api/customers/list)                                 |
| Auth0       | capital and small letters differ; its own accounts are kept in small ones                        | [Get users by email](https://auth0.com/docs/api/management/v2/users-by-email/get-users-by-email) |
| Mailchimp   | the address in small letters leads to the member                                                 | [Methods and parameters](https://mailchimp.com/developer/marketing/docs/methods-parameters/)     |
| GetResponse | nothing found about it (read again on 26 December 2026); Stonekeep compares the addresses itself | [API reference](https://apireference.getresponse.com/)                                           |
| Fakturownia | nothing found about it                                                                           | [README of the API](https://github.com/fakturownia/API)                                          |

Stonekeep searches for the address as the shop has it and in small letters, and says so when nobody is found. At
GetResponse and Fakturownia "not found" therefore never means "not there": the step stays open until a person has looked.

The answers are kept in `stonekeep.contacts.json` next to the config. Commit it: it protects other people also when
the database comes back from a backup.

- **What the file holds:** keyed marks, no id, no address and no name. Whoever reads it sees how many answers there are,
  for which service, on which day, and which of them are about the same person.
- **What protects it:** the key is made from the password of the database with scrypt (128 MB for every guess) and a
  random salt. That makes guessing slow, not impossible. A short or common password stays weak: whoever guesses it can
  test which numbers of persons and records are in the file. Use a long random password, as for the database itself.
- **A wrong "not hers"** is taken back by naming the record as hers, e.g. `getresponse.contactIds=VAR`.
- **After a change of the database password** nobody can read the old answers, and Stonekeep asks about every record
  found by the address. Give the number of her record; that always works, and "not hers" for another one is not enough.
  To start over, delete the file in a commit of its own. Then only the rule above and the plan protect other people.
- **The limit without this file:** when her own record is gone and the only one left belongs to somebody of the same
  name, nothing but this file knows that. Without it that record is taken for hers. The dry run says then that only the
  address and the name fit. That is why the file must not be deleted without a reason.
- **Another account at the service:** earlier answers do not count there. Stonekeep says so and asks again.

### The four phases

`runDeletion()` runs in four phases:

1. **Credentials.** Every SaaS connector is verified in parallel. Any failure stops the whole run
   **before anything changes**. The report has `status: failed` and `abortedAt: credentials`.
2. **Identities.** The mapped columns, such as `stripe_customer_id` and `auth0_user_id`, are read
   from the subject row before it's deleted. The values stay in memory and are never reported. An id
   given with `--saas-identity-env` must be the one in the row; a different one stops the run before any
   change (`abortedAt: identity`). If the row holds none, the id is used and a hint says that it could
   not be compared.
3. **The database, alone.** It can still refuse or roll back, a provider cannot. When it fails, or the
   key names nobody or several people, no provider is called.
4. **Providers**, together with `Promise.all`. One failing doesn't stop the others.

The report's `status` is:

- `completed` when nothing failed.
- `partial` when some connectors failed. The CLI exits with code **3**.
- `failed` when everything failed or the run was aborted. The CLI exits with code 2, or with code **5**
  when it stopped on purpose and changed nothing (`stopped`).

A run that stopped on purpose also has `stopped`, with a `reason`, the tables and a Polish message.

Each connector entry has a status, duration, steps, retained records, a note, and an error (shape
only). `hints` explains what to do next.

**Retrying a partial failure.** Look at the provider first when the report says `outcome: unknown`.
Once the database step succeeded, the subject row and its external ids are gone, and a plain re-run
finds nobody and calls no provider. Use the code of the first run, printed on stderr just before COMMIT
and again in the hints, together with the external ids. Pass them through an environment variable, so
that they stay out of the process list:

```bash
stonekeep delete --subject-env SUBJECT --apply \
  --saas-identity-env stripe.customerId=STRIPE_ID --finish-earlier-erasure <code>
```

Run it without `--apply` first: the code of the plan is needed here too.

**A killed run** leaves no report, only a note next to the connector config
(`.stonekeep-run-*.json`). The next `delete` reads it, says whether the database had committed, which
providers were being called, and prints the code to finish with. The note is removed when a later run for
the same person is completed.

Nothing can check these ids any more, so make sure whose they are. The code is keyed with the secret of
the consent ledger, or with the database password when there is no ledger. A connection without a
password and without a ledger gets no code; then finish the step at the provider by hand.

If only the consent ledger failed, a plain re-run finds nobody and records nothing. The run prints a
code for this case, on stderr just before COMMIT and again in the hints. Run the same command with
`--finish-earlier-erasure <code>`. Stonekeep then asks the database whether that transaction was
committed and whether the person is gone. It records nothing when:

- the code belongs to another person, another server or another database,
- the deletion was rolled back, or the server no longer remembers it,
- the person is in the database, or gave a new consent since.

A server reached under a new address counts as another server. Then check that the person is gone and
document it outside the ledger.

One case the database cannot tell apart: a copy restored from a snapshot, reached through the same
address and port as the original, e.g. through a tunnel. Use a code only on the server that printed it.

If the connection breaks during COMMIT, the report says that the outcome is unknown. Stonekeep does
not guess: look the person up before you run it again. If the person is gone, the same code records
the erasure.

## Writing a plugin

```ts
const hubspotPlugin: SaasPlugin<HubspotConfig> = {
  type: 'hubspot',
  description: 'HubSpot: GDPR-delete the contact',
  configSchema: hubspotConfigSchema, // zod, .strict()
  async create(config, ctx) {
    const token = await ctx.secrets.resolve(config.token); // Secret
    return new HubspotConnector(config, token, ctx); // implements SaasConnector
  },
};
createDefaultRegistry().register(hubspotPlugin);
```

Add `export(identity)` when the provider can give the person's data out; `stonekeep export --with-providers` calls it.
It only reads, returns no record that may belong to somebody else (`undecided`), and names what is missing.
Every resource with an implemented `manual` operation declares `stepsPl`, the instruction for the person who does it.

Add `account()` when the provider can say whose key it is. Without it nothing the connector reports
closes a request by itself. Add `precheck(identity)` when something has to be settled before anything is
changed; it only reads, and a real run stops with the Polish message it returns.

Give every write `proves`, which says how the documented answer to a change looks:
`proves: ({ status }) => status === 204`. Without it any JSON object without an error is accepted.

A `SaasConnector` needs `verifyCredentials()` and an idempotent `erase(identity, mode, { dryRun })`.
Use `HttpClient` so retries and redaction behave the same as the built-in connectors. Set
`idempotent: true` on a POST only when the provider documents that a repeated call does no more harm.

## Tests

`packages/connectors/test` mocks Stripe and Auth0 with MSW, using stateful fakes of the documented
endpoints. It covers:

- 429 retries, including `Retry-After`, `X-RateLimit-Reset`, backoff and give-up.
- Validation of API keys and config.
- Redaction of secrets and PII.
- Running in parallel against the real Postgres engine.
- Partial failures in both directions: Stripe failing while Postgres succeeds, and the reverse.

## Polskie i popularne usługi: PayU, Przelewy24, Mailchimp, GetResponse, Fakturownia

| Typ           | Co robi przy usunięciu                                                                                                                                                                                                                                            | Czego nie rusza                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `payu`        | usuwa zapisane tokeny kart klienta (`DELETE /api/v2_1/tokens/{token}`); potrzebuje e-maila i `extCustomerId`                                                                                                                                                      | zamówienia i płatności (księgowość); tokenów BLIK PayU nie pozwala usunąć przez API                                                    |
| `przelewy24`  | sprawdza dostęp (`/api/v1/testAccess`) i oznacza krok jako ręczny: Przelewy24 nie udostępnia API do usuwania osób                                                                                                                                                 | transakcje (księgowość)                                                                                                                |
| `mailchimp`   | trwale usuwa subskrybenta z wybranych audience (`delete-permanent`)                                                                                                                                                                                               | nic więcej nie jest przechowywane po stronie Stonekeep                                                                                 |
| `getresponse` | usuwa kontakt z wybranych list (`DELETE /contacts/{id}`) i odczytuje wynik; gdy imię się nie zgadza albo pod adresem jest lub był ktoś jeszcze, staje i pyta                                                                                                      | kontaktu na listach spoza konfiguracji (API nie pozwala go tam wyszukać, sprawdza człowiek); kopii, którą GetResponse trzyma do 60 dni |
| `baselinker`  | znajduje zamówienia z adresem e-mail tej osoby i kopiuje z nich jej dane; niczego nie usuwa. Uwaga: token BaseLinkera otwiera całe konto, także metody zapisujące, a dokumentacja nie opisuje tokenu tylko do odczytu. Stonekeep wysyła tylko trzy metody odczytu | zamówień: usuwa je albo zostawia człowiek (faktury, kopie w serwisach sprzedażowych, archiwum); zwrotów, faktur i karty klienta w CRM  |
| `fakturownia` | usuwa kartę klienta bez faktur; z karty z fakturami czyści dane kontaktowe i odczytuje wynik                                                                                                                                                                      | faktur: nigdy ich nie zmienia, nie anuluje i nie usuwa                                                                                 |

Przykład (`stonekeep.connector.yaml`):

```yaml
saas:
  - type: payu
    clientId: env:PAYU_CLIENT_ID
    clientSecret: env:PAYU_CLIENT_SECRET
    environment: sandbox # production po testach
    identity:
      email: { column: email }
      extCustomerId: { column: id }
  - type: przelewy24
    posId: '123456'
    apiKey: env:P24_API_KEY
    environment: sandbox
  - type: mailchimp
    apiKey: env:MAILCHIMP_API_KEY
    listIds: ['a1b2c3d4e5']
    identity:
      email: { column: email }
  - type: getresponse
    apiKey: env:GETRESPONSE_API_KEY
    campaignIds: ['aB3x', 'kL9z'] # listy, na których wolno usuwać
    identity:
      email: { column: email }
      name: { column: full_name } # do porównania; bez tego Stonekeep pyta o każdy kontakt
  - type: fakturownia
    domain: moj-sklep # z adresu moj-sklep.fakturownia.pl
    apiToken: env:FAKTUROWNIA_API_TOKEN
    identity:
      externalId: { column: id } # numer klienta w polu external_id, jeśli sklep go wysyła
      email: { column: email }
```

Gdy Stonekeep nie wie, który wpis należy do osoby, podaj jego numer przez zmienną środowiskową:
`--saas-identity-env getresponse.contactIds=KONTAKT` albo `fakturownia.clientIds=KARTA`. Gdy wpis należy do kogoś
innego albo nie wiadomo do kogo: `getresponse.notContactIds=KONTAKT`. Tę odpowiedź Stonekeep zapamięta w pliku
`stonekeep.contacts.json`; zatwierdź go w repozytorium.

Stan weryfikacji: te pięć wtyczek zostało napisanych na podstawie publicznej dokumentacji dostawców, ale nie były uruchamiane na prawdziwych kontach (brak kluczy). Wyjątek: 27 grudnia 2026 sprawdzono na publicznym sandboksie PayU logowanie, pustą listę kart wymyślonego klienta i odmowę usunięcia cudzego tokenu; usunięcia prawdziwego tokenu karty nie sprawdzono. Tego samego dnia na koncie próbnym Fakturowni sprawdzono założenia dotyczące klientów (wyszukanie, zmiana, usunięcie karty) i faktur, tylko na fakturach proforma (lista faktur klienta, faktura po wyczyszczeniu i po usunięciu karty); zwykłej faktury VAT, KSeF i wysyłki e-mailem nie sprawdzano. W obu przypadkach zapytania wysyłało osobne sprawdzenie, a nie sama wtyczka. Sama wtyczka PayU działała 27 grudnia 2026 w sandboksie tylko tyle, ile da się bez zapisanej karty: zalogowała się i przeczytała pustą listę kart wymyślonego klienta. Najpierw użyj trybu próbnego (`dry run`) i środowiska sandbox. To wtyczki do usług, a nie do baz. Dane w bazie usuwa silnik: działa na PostgreSQL, MySQL, MariaDB i SQLite, a na czym to sprawdzono, mówi strona [Bazy danych](bazy.md).
