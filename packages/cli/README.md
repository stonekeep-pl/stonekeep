# @stonekeep/cli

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
[what it does not do](https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/not-covered.md).

In Polish: [stonekeep.pl](https://stonekeep.pl/) and the [quick start](https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/szybki-start.md).

> **0.9.0 and earlier: do not run `stonekeep delete --apply` or `stonekeep export` on data you need.** They can reach rows
> of other people ([GHSA-xcqr-f4x9-fp5q](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)).
> 0.10.0 is the fix.

Set it up in a project (Polish output by default; `--lang en` for English):

```bash
npx @stonekeep/cli init        # scan, write datamap + config + ROPA template + CI workflow
npx @stonekeep/cli check       # exit 1 when a new PII field is not mapped
npx @stonekeep/cli porady      # project-specific RODO advice with article references
npx @stonekeep/cli dokumenty   # Polish document pack: information clause, procedures, letters
npx @stonekeep/cli odlacz      # remove what init created and nobody changed; asks first
```

On Windows PowerShell type `npx.cmd` instead of `npx` if it says that `npx.ps1` cannot be loaded.

Reads SQL migrations, Prisma, TypeORM, Laravel migrations, Doctrine entities, Drizzle, models and migrations of Django, SQLAlchemy, SQLModel and Alembic, JSON Schema and OpenAPI. Scanning reads schema definitions only, never
data values, and sends nothing anywhere. There is no telemetry in any command.

Engine commands work on one person's data in the database (PostgreSQL first; also MySQL, MariaDB and SQLite) and in the connected services:

| Command                                         | What it does                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------ |
| `stonekeep discover`                            | Lists tables, foreign keys and PII columns                         |
| `stonekeep export --subject-env ID --out x.zip` | One person's data as JSON + CSV with checksums                     |
| `stonekeep delete --subject-env ID [--apply]`   | Deletes or anonymises one person's data, honouring retention rules |
| `stonekeep request-status report.json`          | Can the request be closed? Judges a saved report again             |
| `stonekeep report create` / `report verify`     | Polish report for the owner and a separate technical appendix      |
| `stonekeep check --base origin/main`            | Questions to the owner about new fields and recipients             |
| `stonekeep mask [--apply]`                      | Copies production to staging with PII replaced                     |
| `stonekeep ropa` / `stonekeep breach`           | Art. 30 record and Art. 33 breach draft for UODO, in Polish        |
| `stonekeep dpia`                                | Is a DPIA needed, risks to people, and what a change made stale    |

`discover`, `export`, `delete`, `mask` and `breach` need two packages that a scan does not:
`npx -p @stonekeep/cli -p pg@8 -p @faker-js/faker@10 stonekeep discover`, or `npm install --save-dev pg@8
@faker-js/faker@10` in a project. The consent ledger needs `better-sqlite3@12`, and `setup` with a model needs
`@anthropic-ai/sdk@1`. A command that lacks a package changes nothing and prints what to install.

Whose rows are these? Where the keys do not say it, `delete` and `export` ask once in a terminal and write
the answer into `stonekeep.connector.yaml`; in a script they stop with exit code 5 and print the lines to
paste. Destructive commands are dry runs unless you pass `--apply`. `delete --apply` does the plan you saw: it asks in a
terminal, and elsewhere needs `--plan` with the code of the dry run. A finished run does not mean a finished
request: some providers need a manual step, and the report says which.

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
