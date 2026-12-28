# Stonekeep

**Somebody asks you to delete their data. Where is it, what may go, what has to stay, and how do you show it afterwards?**

Stonekeep is an open source command line tool for teams that have their own application and a PostgreSQL database.
It reads the schema in your code and lists the fields that look like personal data. For one person it then prepares a
plan of the deletion. A person approves the plan, and only that plan is carried out. You can check the result without
us, with `pg_dump` and `diff`.

Try it in the folder of your project. This only reads files:

```bash
npx @stonekeep/cli scan --dry-run --lang en
```

What it prints for a small invented shop (first lines):

```text
Stonekeep scan: 3 files, 12 schema fields, 5 personal data fields
  location     orders.shipping_address  migrations/001_init.sql:18  (postal-address, 0.85)
                 its name says "shipping address"
  demographic  users.date_of_birth      migrations/002_contact_details.sql:3  (date-of-birth, 0.95)
                 its name says "date of birth"
  identity     users.display_name       migrations/002_contact_details.sql:6  (person-name, 0.80)
                 its name says "display name", and the table is about people
  contact      users.email              migrations/001_init.sql:4  (email, 0.95)
                 its name says "email"
  contact      users.phone              migrations/001_init.sql:5  (phone, 0.92)
                 its name says "phone"
Probable: 5. Recognised by name, type or format. Nobody has confirmed them yet.
```

After that it names the fields it is not sure about and asks you. The scan stays on your computer: once `npx` has
downloaded the program it opens no network connection, and with `--dry-run` it writes nothing. No account, no telemetry.
Stonekeep does not find every field, does not clean backups and is not legal advice:
[what it does not do](packages/docs/not-covered.md).

In Polish: [stonekeep.pl](https://stonekeep.pl/) and the [quick start](packages/docs/szybki-start.md).

> [!WARNING]
> **0.9.0 and earlier: do not run `stonekeep delete --apply` or `stonekeep export` on data you need.**
> With common schemas they can delete or export rows of other people
> ([GHSA-xcqr-f4x9-fp5q](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)).
> `scan`, `check` and `init` only read files and are not affected. 0.10.0 is the fix:
> [what changes for a project on 0.9.0](CHANGELOG.md), [how to update, in Polish](packages/docs/aktualizacja.md).

What's included:

| Stage | Capability                                                                                                                                                                                                                                                                                                                                                                                                                                       | Docs                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| 1     | **Scanner and CI check.** Find PII fields in SQL, Prisma, TypeORM, Laravel migrations, Doctrine entities, Drizzle, Django, SQLAlchemy and JSON/OpenAPI schemas, and block unmapped PII in pull requests                                                                                                                                                                                                                                          | below                                        |
| 2     | **Data engine.** Export, delete or anonymize one person's data by a reviewed plan, honouring retention rules. Built for PostgreSQL; also MySQL, MariaDB and SQLite, and MongoDB for finding and copying ([how each was checked](packages/docs/bazy.md), in Polish). For PostgreSQL also: mask production into staging                                                                                                                            | [engine.md](packages/docs/engine.md)         |
| 3     | **Services beside the database.** Stripe, Auth0, PayU, Mailchimp, GetResponse and Fakturownia: finds the person's record and deletes what the service allows. 17 more, such as HubSpot, Shopify, WooCommerce and BaseLinker: finds and copies, deletes nothing. Most were never proven on a real customer account ([state of each](packages/docs/integracje.md), in Polish). The database goes first; a service is called only when it succeeded | [connectors.md](packages/docs/connectors.md) |
| 4     | **Consent.** A tamper-evident SQLite consent ledger, verifiable evidence exports and an erasure hook, plus a React SDK (`useConsent`, `<ConsentBanner>`)                                                                                                                                                                                                                                                                                         | [consent.md](packages/docs/consent.md)       |
| 5     | **HTTP API** (commercial, not in this repository). Fastify with OpenAPI 3.1, a job queue, approval-gated deletions, scoped argon2 API keys, rate limits, an audit log and signed webhooks. Includes a Dockerfile and docker-compose                                                                                                                                                                                                              | [server.md](packages/docs/server.md)         |
| 6     | **Console** (commercial, not in this repository). A web UI for DPOs and support staff: request queue, impact review, approve/reject with a typed confirmation, and a consent viewer                                                                                                                                                                                                                                                              | [ui.md](packages/docs/ui.md)                 |
| 7     | **AI setup assistant and MCP server.** `stonekeep setup` drafts the connector config from schema metadata behind a privacy guardrail; the MCP server gives coding agents read-only tools; plus `SKILL.md`                                                                                                                                                                                                                                        | [ai.md](packages/docs/ai.md)                 |

Built for the Polish market: small teams and solo developers who carry RODO duties without a
privacy department. The console opens in Polish, documents (Art. 30 record, Art. 33 breach draft for
UODO) come in Polish, and field-name rules recognise Polish names such as `pesel`, `nip`, `imie` and
`nazwisko`. See the [roadmap](packages/docs/roadmap.md) and [what Stonekeep does not
do](packages/docs/not-covered.md).

To set it up in a project, run `npx @stonekeep/cli init`: [quick start](#quick-start). No account, no server, no
telemetry.

**Licensing (open core).** The CLI and its libraries (`@stonekeep/cli`, `core`, `connectors`, `ai`,
`mcp`, `react`) are free under Apache-2.0 and published on npm. The HTTP API with the console
(`packages/server`, `packages/ui`) is a commercial product under the Stonekeep Commercial License and is not part of
this repository. What can be ordered today, and what not yet, is on [stonekeep.pl](https://stonekeep.pl/).

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR, CCPA or any other law.

- **Local by default, no telemetry.** `scan` and `check` read schema definitions, never read data
  values and open no network connection. String literals in SQL migrations are masked before parsing,
  so seed data is never picked up. A command reaches the network only when that is what it is for: the
  engine commands connect to the databases and services named in your connector config, the AI
  commands to the model provider you chose, and `stonekeep panel wyslij` sends files to an agency
  panel after you connected the project yourself (`stonekeep panel polacz`) and said yes to each
  send. See [panel-polaczenie.md](packages/docs/panel-polaczenie.md). The output of the engine
  commands contains identifiers and counts, never data values or the subject's key.
- **Destructive actions are dry runs by default.** `delete` and `mask` change nothing unless you pass
  `--apply`.
- **Rules are config, not code.** Classification uses regex and heuristic rules defined in
  [`packages/core/rules/default-rules.json`](packages/core/rules/default-rules.json). You can extend
  or replace them per repository.

## Supported sources

| Source                        | Files                                                                               | Notes                                                                                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQL migrations                | `**/*.sql`                                                                          | Replays `CREATE TABLE`, `ALTER TABLE ADD/DROP/RENAME/CHANGE`, `DROP TABLE` in natural file order; also T-SQL scripts of SQL Server, SQLite dumps, Snowflake and BigQuery DDL |
| Prisma                        | `**/*.prisma`                                                                       | Models, `@map`; composite types (MongoDB) under the field of the model, `Klient.adres.ulica`; relation fields are skipped                                                    |
| TypeORM                       | `**/*.ts` containing `@Entity(`                                                     | `@Column` family decorators, `name` and `type` options                                                                                                                       |
| Laravel migrations            | `**/*.php` with `Schema::` calls                                                    | Replays `up()`: `Schema::create/table/rename/drop`, Blueprint columns, keys, `DB::statement` SQL                                                                             |
| Doctrine ORM                  | `**/*.php` mapped with `Doctrine\ORM\Mapping`                                       | Entities with attributes, annotations or XML mappings (`*.orm.xml`): `Column`, `Table`, `ManyToOne`, `Embedded`, mapped parents and traits; migrations with `addSql`         |
| Drizzle                       | `**/*.ts` that import `drizzle-orm/*-core`                                          | `pgTable`, `mysqlTable`, `sqliteTable`, `singlestoreTable`, `pgSchema().table`: columns with types, keys, references, shared columns spread into tables                      |
| Django                        | `**/*.py` with `models.Model` or `migrations.*`                                     | Models with `db_table`, `db_column`, abstract parents and foreign keys; migrations replayed per app in the order of their names                                              |
| SQLAlchemy, SQLModel, Alembic | `**/*.py` with `__tablename__`, `Column(`, `mapped_column(`, `table=True` or `op.*` | Classes with `Column` or `Mapped` (2.0), Flask-SQLAlchemy, `Table(…)`, SQLModel tables; Alembic `upgrade()` in the order of `down_revision`                                  |
| JSON Schema                   | `**/*.json`, `**/*.y{a,}ml`                                                         | `properties`, `$defs`/`definitions`, nested objects and arrays, `format`                                                                                                     |
| OpenAPI / Swagger             | `**/*.json`, `**/*.y{a,}ml`                                                         | `components.schemas` (v3) and `definitions` (v2)                                                                                                                             |
| dbt                           | `**/*.y{a,}ml` with `models:` or `sources:`                                         | Columns that a properties file describes, of models, sources, seeds and snapshots, with `data_type` and descriptions                                                         |
| Mongoose                      | `.js`/`.ts` in schema folders naming mongoose                                       | Nested objects, arrays, sub-schemas, `ref`, `timestamps`, the model name; what the text does not fix is named                                                                |
| MongoDB validators            | scripts, `.mongodb` playgrounds, JSON                                               | `$jsonSchema` of `createCollection` and `collMod`, with `bsonType`                                                                                                           |

The readers of T-SQL, SQLite dumps, Snowflake, BigQuery, dbt, Mongoose, MongoDB validators and Prisma models for
MongoDB were measured on two sets of invented files each, never on a real project or server. Which database the
program can also connect to, and how each was checked, is in one table:
[packages/docs/bazy.md](packages/docs/bazy.md) (PL).

Laravel migrations are read as the SQL they stand for and replayed in one history with the `.sql` files
of the project, so renames and removed columns are followed. The PHP is never run. What a migration does
not fix in its own text is listed under "not checked" with file and line: a name made at run time, a macro,
a method of a trait, SQL put together from variables, a removal under a condition. `down()` is not read.
With a schema dump of Laravel (`database/schema/*-schema.sql`) the dump comes first and the migrations it
names are not run again, as Laravel does it. Any other SQL file beside the migrations follows the rule for
two SQL files: each column once in the data map, and a question only where the definitions differ.

Entities of Doctrine ORM (Symfony, Sylius) are read from their attributes (`#[ORM\Column]`), annotations
(`@ORM\Column`) and XML mappings (`*.orm.xml`): an entity with its properties, the table and column names the mapping says, types, comments
and relations, with the columns of mapped parents, traits and embedded classes. Doctrine migrations
(`addSql`) are replayed like SQL. Where the SQL of the same project (its migrations, a dump) has a column
that a property maps, the field of the SQL stays and the property is not listed beside it; the entities
add what the SQL does not know, and are the whole schema of a project without SQL. A parent, a trait or an embedded class from a package, a mapping in YAML or
PHP code, an XML mapping with a DOCTYPE, and documents of MongoDB ODM are listed under "not checked".

Schemas written in Python are read as text, with a parser of our own: no Python is run and none has to be
installed. A table is listed under the name the database has (`sklep_klient` for the model `Klient` of the
Django app `sklep`, or what `db_table` and `__tablename__` say) and a column under the name of its attribute.
A table that a model defines is taken from the model; migrations of Django and Alembic give the tables no
model was read for. `RunSQL`, `RunPython`, `op.execute` and a name made at run time are listed under "not
checked"; the columns of a parent model from a package are missing. See
[not-covered.md](packages/docs/not-covered.md).

Tables of Drizzle are read from the text of the schema files: a table under the name the database has, a
column under its key in the code, with the name of the column beside it. Where the SQL migrations Drizzle wrote lie in the same project, the fields of the SQL
stay and the schema adds what they lack. A table name made at run time, a name changed by `pgTableCreator`,
columns from a variable or a package, and views are listed under "not checked".

## Quick start

One command sets up a project (Polish output by default; add `--lang en` for English):

```bash
npx @stonekeep/cli init        # scan, write datamap + config + ROPA template + CI workflow, print next steps
git add . && git commit -m "Add Stonekeep"
```

`init` never overwrites existing files (use `--force`), detects GitHub or GitLab, and finds the
repository root when the project lives in a subfolder. The step-by-step version:

```bash
pnpm add -D @stonekeep/cli        # or run from this repo: node packages/cli/bin/stonekeep.js
npx @stonekeep/cli scan                # writes stonekeep-datamap.json
git add stonekeep-datamap.json && git commit -m "Add Stonekeep datamap"
npx @stonekeep/cli check               # exit 0 when every detected PII field is mapped
```

To take Stonekeep out again, run `npx @stonekeep/cli odlacz` (from 0.10.0 on). It removes the files that `init` created and
nobody changed, and asks first ([usuwanie.md](packages/docs/usuwanie.md)).

Then, for a team without a legal department:

```bash
npx @stonekeep/cli porady      # project-specific RODO advice with article references (--lang en for English)
npx @stonekeep/cli dokumenty   # Polish document pack in ./rodo: information clause, procedures, letters, checklists
```

Polish quick start: [szybki-start.md](packages/docs/szybki-start.md). Advice, templates and legal
sources: [prawo.md](packages/docs/prawo.md).

### `stonekeep scan [path]`

Scans `path` (default `.`) and writes `stonekeep-datamap.json`:

```json
{
  "version": 1,
  "fields": [
    {
      "id": "users.email",
      "entity": "users",
      "field": "email",
      "category": "contact",
      "rule": "email",
      "confidence": 0.95,
      "source": "sql",
      "location": { "file": "migrations/001_init.sql", "line": 4 }
    }
  ]
}
```

The output is deterministic: it's sorted and contains no timestamps, so a diff only shows real
changes. Options:

- `--datamap <file>`, `--out <file>`: write the datamap somewhere else. A map next to the project has to be named
  here, and by `--datamap` in the other commands: the files of a project may only name files in its own folder.
- `--config <file>`: use a different config file.
- `--dry-run`: don't write anything.
- `--json`: print machine-readable output.
- `--lang pl|en`: language of the output (default: `language` in `stonekeep.config.json`, otherwise `pl`).

The result keeps four things apart:

| State                 | Meaning                                                                             |
| --------------------- | ----------------------------------------------------------------------------------- |
| Probable              | Recognised by name, type or format, with the reason. Nobody has confirmed it yet    |
| Confirmed by a person | You set its `category` under `overrides`                                            |
| Look yourself         | Free text, or a name that does not settle it, in a table about people. Never blocks |
| Not checked           | A place Stonekeep saw and could not read, such as a Rails schema. Never blocks      |

A field that is in none of these lists was not recognised. That is no proof that it holds no personal
data. In JSON: `fields`, `reasons`, `toCheck` and `notChecked`.

### `stonekeep check [path]`

Re-scans the code and compares it with the committed datamap.

| Situation                                                            | Result                           |
| -------------------------------------------------------------------- | -------------------------------- |
| PII field in code, missing from the datamap **and** config overrides | **exit 1** (blocks the PR)       |
| Datamap entry no longer in code / category changed                   | warning (exit 1 with `--strict`) |
| Everything mapped                                                    | exit 0                           |
| Missing datamap, invalid config, bad flags                           | exit 2                           |

Options:

- `--datamap <file>`: compare against a different datamap.
- `--format text|json|github`: choose the output format. The default is `github` when
  `GITHUB_ACTIONS=true`, which adds inline PR annotations, and `text` otherwise.
- `--strict`: also fail on stale entries and category changes.
- `--allow-incomplete`: pass even when some schema files could not be read or parsed. By default
  `check` fails in that case, because a check that skipped part of the schema cannot say that all
  personal data is mapped. The files are listed either way. It also fails when the schemas have more than
  25 MB together or reading takes more than two minutes: the rest is listed and not read.
- `--lang pl|en`: language of the output (default: `language` in `stonekeep.config.json`, otherwise `pl`).

## CI/CD integration

The datamap is a reviewed, committed artifact. When a pull request adds a column such as
`passport_number`, `stonekeep check` fails until the author takes one of two actions:

1. **Map it.** Run `stonekeep scan` and commit the updated `stonekeep-datamap.json`. The new PII then
   appears in the PR diff, where a privacy or security owner can review it.
2. **Override it.** Add an entry to `stonekeep.config.json`: either a `category`, or `"ignore": true`
   if it isn't personal data.

Make the review step mandatory by adding the datamap and config to `CODEOWNERS`:

```text
# .github/CODEOWNERS
stonekeep-datamap.json  @your-org/privacy
stonekeep.config.json   @your-org/privacy
```

### GitHub Action and Code Scanning

[Stonekeep PII check](https://github.com/marketplace/actions/stonekeep-pii-check) runs the check in a
pull request, adds inline annotations on the line that introduced unmapped personal data and writes
`stonekeep.sarif` for GitHub Code Scanning.

```yaml
# .github/workflows/stonekeep.yml
name: Stonekeep
on: [pull_request]
permissions:
  contents: read
  security-events: write # only for the SARIF upload
jobs:
  pii-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1
        with:
          persist-credentials: false
      - uses: stonekeep-pl/stonekeep@v0
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: stonekeep.sarif
```

| Input              | Default  | Meaning                                                                                            |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------- |
| `path`             | `.`      | Directory to scan                                                                                  |
| `strict`           | `false`  | Also fail on stale datamap entries and category changes                                            |
| `allow-incomplete` | `false`  | Pass even when some schema files could not be read                                                 |
| `sarif`            | `true`   | Write `stonekeep.sarif` for Code Scanning                                                          |
| `version`          | `0.10.0` | `@stonekeep/cli` version to run; each release of the action names its own. `latest` if you want it |
| `base`             | empty    | Git ref to compare the map with (needs 0.10.0 or later; `fetch-depth: 0`)                          |
| `cli`              | empty    | Path of an installed `stonekeep` to run instead of npx (to try a build before it is published)     |

The action runs locally on the runner and reads schema definitions only, never data values. It runs `check`,
which needs none of the extra packages of the database commands.

Use `stonekeep check --format sarif` directly in other CI systems. To suppress one field, put a
`stonekeep-ignore` comment on its line or the line above.
For a project in a subfolder of the repository (`path: apps/sklep`), annotations and SARIF name files from the top
of the repository, as GitHub reads them.

### GitHub Actions

```yaml
# .github/workflows/stonekeep.yml
name: Stonekeep
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  pii-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1
        with:
          persist-credentials: false # the next steps need no token
          fetch-depth: 0 # pr compares with the target branch
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
        with:
          node-version: 22
      - run: npx --yes @stonekeep/cli check
      - if: github.event_name == 'pull_request'
        run: npx --yes -p @stonekeep/cli -p typescript@5.9.3 stonekeep pr --base "origin/$GITHUB_BASE_REF" --format github
```

`stonekeep init` writes this file with the version of Stonekeep and the default branch of your repository in it, so that
the whole team uses the same one. The
last step is new in 0.10.0: it shows what the change does to personal data, and it stops the change only when
`stonekeep.change-policy.yaml` says so.

On GitHub Actions, unmapped fields show up as inline `::error` annotations on the migration or schema
line that introduced them. To block merges, mark the `pii-check` job as a **required status check**
in your branch protection rules for `main`.

### GitLab CI

```yaml
stonekeep:
  image: node:20
  script:
    - npx --yes @stonekeep/cli check --format text
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

### Pre-commit / local

```bash
npx @stonekeep/cli check || echo "Run 'npx @stonekeep/cli scan' and commit stonekeep-datamap.json"
```

For other tools, use `--format json` to get a machine-readable report. Any non-zero exit code should
fail the pipeline.

## Configuration: `stonekeep.config.json`

This file is optional and lives at the scan root.

```json
{
  "datamap": "stonekeep-datamap.json",
  "minConfidence": 0.5,
  "exclude": ["legacy/**", "**/*.test.ts"],
  "extraRules": [
    {
      "id": "loyalty-card",
      "category": "financial",
      "match": [{ "pattern": "(^|_)loyalty_card(_number)?$", "confidence": 0.9 }]
    }
  ],
  "overrides": {
    "Contact.name": { "category": "identity", "note": "Contact person name" },
    "Customer.plan": { "ignore": true, "note": "Subscription tier, not personal data" }
  }
}
```

| Key             | Meaning                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------- |
| `datamap`       | Datamap path, relative to the scan root and inside of it                                     |
| `minConfidence` | Fields that score below this aren't reported (default `0.5`)                                 |
| `language`      | Language of `scan` and `check`: `pl` (default) or `en`. `--lang` overrides it                |
| `exclude`       | Gitignore-style globs to skip. `node_modules`, `dist`, `.git` and similar are always skipped |
| `rulesFile`     | **Replace** the built-in rules with your own rules file of this project                      |
| `extraRules`    | Add rules. A rule with the same `id` as a built-in rule replaces it                          |
| `overrides`     | Per-field decisions keyed by datamap id (`Entity.field`). An override counts as "mapped"     |

Rules are matched against the normalized field name, so `phoneNumber`, `PhoneNumber` and
`phone_number` all become `phone_number`. See [packages/docs/rules.md](packages/docs/rules.md) for
the rule format.

## Data engine (Stage 2)

The engine works on one **subject**: a row in your users table, plus every row that belongs to it
through foreign keys. It's configured with `stonekeep.connector.yaml`, which is validated against a
zod schema:

```yaml
version: 1
connector: postgres
connection:
  # The URL is read from this env var, never stored in config. Use the account of the owner of the
  # database, without administrator rights.
  urlEnv: STONEKEEP_DATABASE_URL
subject: { table: users, key: id }
tables:
  support_tickets:
    foreignKeys: # relations the database doesn't enforce
      - { column: requester_id, references: users.id }
    owner: requester_id # a ticket belongs to whoever asked; `user_id` would need no word
  invoices:
    retain: # keep these rows, detached from the person
      reason: Invoices must be kept for 10 years (tax law)
      reference: null # never another row of `users`: every row there is somebody
      anonymize: [billing_email]
mask:
  columns: { support_tickets.body: token }
```

| Command                                         | What it does                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `stonekeep discover`                            | Lists tables, foreign keys, PII columns and each table's role for the subject  |
| `stonekeep export --subject-env ID --out x.zip` | Writes a ZIP of `data/<table>.json` + `.csv`, `manifest.json` and `SHA256SUMS` |
| `stonekeep delete --subject-env ID [--apply]`   | Deletes the subject's rows children-first. Retained tables are detached first  |
| `stonekeep delete --mode anonymize ...`         | Replaces PII in place and keeps rows and keys                                  |
| `stonekeep mask [--apply] [--truncate]`         | Copies production to staging with names, emails, IPs and other PII replaced    |

From 0.10.0 on these commands need two packages that a scan does not download:
`npx -p @stonekeep/cli -p pg@8 -p @faker-js/faker@10 stonekeep discover`, or `npm install --save-dev pg@8
@faker-js/faker@10` in a project.

Every operation runs in a single transaction, and any error rolls it back. `delete` is idempotent: a
second run affects 0 rows. Before COMMIT the database's own count of deleted, changed and added rows must
equal the plan. Where it is not clear whose a row is (an order also points at the employee who packed it),
or a table looks like invoices, the plan stops and asks once; the answer is kept in the config. Database errors are reported by SQLSTATE and constraint name only,
because the raw Postgres message and detail fields can include data values.

Masking uses deterministic fake data. Faker is seeded with HMAC-SHA256 of a secret
(`STONEKEEP_MASK_SECRET`) and the original value. The same input always produces the same fake, so
foreign keys and joins on PII columns, such as an email column referenced by another table, still
match. Primary keys, identity values and non-PII data are copied unchanged, and sequences are reset
on the target.

[packages/docs/engine.md](packages/docs/engine.md) covers the full configuration, how subject rows
are found, retention semantics and safety checks.

## Repository layout

```text
packages/core        Scanner, classifier, datamap, check (`@stonekeep/core`);
                     data engine: export, delete, mask (`@stonekeep/core/engine`);
                     consent ledger (`@stonekeep/core/consent`)
packages/connectors  SaaS plugin registry (Stripe, Auth0, PayU, Przelewy24, Mailchimp, GetResponse, Fakturownia), resilient HTTP, deletion orchestrator
packages/cli         `stonekeep` command-line interface
packages/react       Consent SDK for React apps
packages/ai          Setup assistant, privacy guardrail, prompt evaluation
packages/mcp         MCP server for AI coding agents (`stonekeep-mcp`)
packages/docs        Documentation
fixtures/            Fixture repos used by the tests (incl. postgres-shop for the engine)
```

## Development

Requires Node 20.19+, 22.13+ or 24+ and pnpm 10.

```bash
pnpm install
pnpm test        # vitest (runs against source; no build needed)
pnpm lint
pnpm typecheck
pnpm build
pnpm eval:ai     # setup-assistant prompt evaluation (offline baseline)
```

The engine integration tests (`*.int.test.ts`) run against real Postgres. They pick the first
backend that's available:

1. **`STONEKEEP_TEST_DATABASE_URL`**: an existing server, using an admin URL. The tests create
   throwaway databases on it.
2. **Testcontainers**: `postgres:16-alpine`. This needs Docker or another compatible container
   runtime.
3. **PGlite**: Postgres compiled to WASM, used when no container runtime is found. CI sets
   `STONEKEEP_TEST_REQUIRE_DOCKER=1`, so CI always uses testcontainers.

Contributor rules, including no `any`, no personal data in logs, dry-run by default for destructive
actions, and tests for every feature, are in
[.github/copilot-instructions.md](.github/copilot-instructions.md).
