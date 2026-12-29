# @stonekeep/core

The library behind the Stonekeep CLI: schema scanner, rule-based PII classifier, data map and check,
the data engine for PostgreSQL, MySQL, MariaDB and SQLite (export, delete, anonymise; mask for PostgreSQL) and a tamper-evident consent ledger.

```js
import { scan, check } from '@stonekeep/core';
import { loadEngineContext, buildExportZip, runMask } from '@stonekeep/core/engine';
```

The main entry needs no other package. `@stonekeep/core/engine` needs `pg@8` and `@faker-js/faker@10`, and
`@stonekeep/core/consent` needs `better-sqlite3@12` to open a ledger. Up to 0.9.0 they came with this
package; now add them to your own `package.json`.

TypeScript: the declarations of `/engine`, `/retention` and `/recovery` name types of `pg`, those of `/consent`
types of `better-sqlite3`. A project that imports them and compiles with `skipLibCheck: false` needs `@types/pg`
or `@types/better-sqlite3`. The main entry and `/scan` need neither.

Rules are JSON (`rules/default-rules.json`) and recognise English and Polish field names such as
`pesel`, `nip`, `imie` and `nazwisko`. Most people want [`@stonekeep/cli`](https://www.npmjs.com/package/@stonekeep/cli) instead.

> Stonekeep helps you track and manage personal data. Its classification is heuristic and needs human
> review. It does **not** guarantee compliance with GDPR/RODO or any other law, and it is not legal advice.

Part of [Stonekeep](https://stonekeep.pl/), open source on [GitHub](https://github.com/stonekeep-pl/stonekeep). Licence: Apache-2.0.
