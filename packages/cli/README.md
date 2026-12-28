# @stonekeep/cli

Find personal data fields in your code, keep a reviewed data map, and block unmapped PII in CI.
Polish output by default (`--lang en` for English).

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

Engine commands work on one person's data in Postgres and the connected SaaS services:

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

Part of [Stonekeep](https://www.npmjs.com/package/@stonekeep/cli), RODO tooling for small teams in Poland. Licence: Apache-2.0.
