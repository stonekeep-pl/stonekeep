# SQLite

`discover`, `export` and `delete` work on an SQLite file through the same engine as PostgreSQL, MySQL and
MariaDB: the same plan, the same questions, the same plan code, the same report and exit codes. The code
that decides whose a row is, is the same code. This page says what is different in a file.

**`delete --apply` changes the file only where that was checked:** on Linux and on Windows, through the
SQLite of Node.js 22.13 or later (`node:sqlite`) or through the package `better-sqlite3`. On every other
system, macOS included, a real deletion or anonymization is refused before the file is opened, and the plan
and the copy go on working. The write path, its proofs and its limits are described
[below](#the-write-path-and-its-proof). `mask` and `breach` work with PostgreSQL only. The server for AI
tools (MCP) has no tool that carries out a deletion, on any database.

## What works

| Command                           | On an SQLite file                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `stonekeep discover`              | Tables, keys, roles of tables, columns with personal data                                                                                              |
| `stonekeep export --dry-run`      | The plan of a copy: rows per table, and what is not in it and why                                                                                      |
| `stonekeep export`                | The copy of one person's data (ZIP with JSON, CSV and a SHA-256 manifest)                                                                              |
| `stonekeep delete` (no `--apply`) | The whole plan of a deletion or anonymization, questions and retained rows                                                                             |
| `stonekeep delete --apply`        | Deletion or anonymization in one transaction, by the plan code of the dry run. Linux and Windows only; elsewhere **refused** before the file is opened |
| `stonekeep mask`, `breach`        | **Refused**: written for PostgreSQL only                                                                                                               |
| The server for AI tools (MCP)     | Its dry run goes through the same engine; no test of its own ran it on SQLite                                                                          |

```yaml
# stonekeep.connector.yaml
version: 1
connector: sqlite
subject:
  table: klienci
  key: id
```

The variable of `connection.urlEnv` (`STONEKEEP_DATABASE_URL` by default) holds the **path of the file**
or a `file:` URL without options. A relative path is read from the folder in which the command runs.
`connection.schema` is left out: a file has one database, `main`.

- A file that is not there is an error. The program never creates one.
- `:memory:`, an empty address and a `file:` URL with `?mode=…` or `?immutable=…` are refused: how the
  file is opened is decided by the program, not by the address.
- The file is opened **read-only**, and `PRAGMA query_only = ON` is set and read back, for every command
  but `delete --apply`. A test compares every byte and the modification time of the file before and after
  `discover`, both plans, a copy and the erasure check, also with a `-wal` file beside it that holds rows
  nobody has checkpointed. (`-shm`, the shared memory of the readers of a WAL, is made by SQLite for
  every reader and holds no data.)

`stonekeep init` says one paragraph about SQLite where it sees a file that begins like an SQLite file
(`*.sqlite`, `*.sqlite3`, `*.db` in the project folder, `data`, `db`, `database`, `prisma`, `storage`,
`var`), one of the packages `better-sqlite3`, `sqlite3`, `sqlite`, `@libsql/client`, `expo-sqlite`,
`provider = "sqlite"` of Prisma or `dialect: 'sqlite'` of Drizzle. It reads names and the first 16 bytes
of such a file, nothing else. For every other project its output is as it was.

## Which SQLite

Nothing is installed for SQLite where Node.js has the module `node:sqlite` (22.13 and later). On an
older Node.js the optional package `better-sqlite3` is used, the one the consent ledger already uses.
With neither, the program says:

> „Do czytania pliku SQLite potrzebny jest moduł SQLite. To Node.js (v20.11.0) nie ma go w sobie, a
> pakietu better-sqlite3 nie ma w projekcie. Niczego nie odczytano. Co zrobić: uruchom Stonekeep w Node.js
> 22.13 lub nowszym (ma SQLite w sobie) albo zainstaluj pakiet: npm install --save-dev better-sqlite3@12,
> potem uruchom to samo polecenie jeszcze raz.”

Node.js 22 may print its own warning that `node:sqlite` is experimental. The program does not hide it.

## How it was checked

Every test of the SQLite connector runs twice, once on each driver:

| Driver                   | SQLite | Where                       |
| ------------------------ | ------ | --------------------------- |
| `node:sqlite`            | 3.54.1 | Node.js 26.15.0, Windows 64 |
| `better-sqlite3` 12.11.1 | 3.53.2 | Node.js 26.15.0, Windows 64 |

That is one computer and one system. Linux and macOS, older versions of SQLite, files on a network
drive and files encrypted by SQLCipher or SEE were not run. An encrypted file is refused with „Plik ze
zmiennej … nie jest bazą SQLite albo jest zaszyfrowany”.

"The same as PostgreSQL" is measured: `sqlite-parity.int.test.ts` builds the same shop
(`fixtures/postgres-shop`) and a small clinic in PostgreSQL (PGlite) and in an SQLite file and asserts
that the plan of a deletion, of an anonymization and of a copy is equal on both, for every person:
tables, rows, what stays and why, the questions. The clinic is made of the cases in which a careless
deletion takes somebody else's row: two people with one e-mail, phone and address, a visit that belongs
to two patients, a table without any key, free text that names a person, a phone kept as a number.

Two honest differences are left out of that comparison, and named in the test: a column of type `inet`
in PostgreSQL is a text in SQLite and is searched as one, and a text primary key of a table with rowids
may hold NULL in SQLite (its own old rule).

## What is different in a file

**Equal is not the same.** `=` of SQLite calls `BOGNA` equal to `Bogna` in a column with
`COLLATE NOCASE`, and the number 7 equal to the texts `7`, `07` and `7.0` in a column of numbers. The
engine finds a person and her rows sign by sign, as on MySQL: a key that is only similar names nobody,
and two rows that SQLite calls equal to the key stop the run. `lower()` of SQLite knows the letters of
ASCII only; the statements of the engine use a function of their own that knows `Ż` and `ż`.

**Types.** SQLite keeps what it is given: outside a `STRICT` table a column of numbers can hold a text.
A column counts as a number, a truth value or a date only when its declared type says so. Every other
column, also one without a type and `ANY` of a `STRICT` table, is searched as text. In a copy a value
is what the file holds: a number is a number, bytes are `\x…`.

**Tables.** `WITHOUT ROWID` tables, composite keys, generated columns (never written to), partial and
expression indexes are read. A view stores nothing and is not a table of the plan.
A virtual table (FTS5, R-Tree) and the tables SQLite keeps behind it are read like tables, so her name in
the text of a full-text index is found and named, and the index itself, which is bytes, is named as a
place nobody here can search. None of them is ever changed.

**Identity of a row.** A table with a primary key or a `UNIQUE NOT NULL` key is addressed by it. A table
without one is addressed by its `rowid`, which is good inside one transaction and not after a `VACUUM`:
the engine treats such a row as one without a lasting identity, as it does a row without a key on the
servers.

**Foreign keys.** SQLite enforces them only in a connection that asks for it, and most programs do not.
So the file can hold rows that point at nobody. A row of a deleted client with her e-mail in it is
found by its value, named with the number of rows, and keeps the request open; no key leads to it and it
is never planned. A deletion over a key that names columns which are not unique in
the parent is refused: with the keys on, SQLite itself refuses every change of such a table.

**Other files.** A database that the application attaches with `ATTACH` is seen only by the connection
that attached it, and a backup beside the file holds her rows as well. The program reads the one file
of the address. When other SQLite files lie in the same folder (found by their first bytes, never
opened), a copy says that it is not complete, a plan names them, and `discover` warns:

> „inne pliki: w folderze tego pliku jest jeszcze jeden plik SQLite. Program czyta tylko plik z adresu.
> Jeśli to kopie zapasowe albo bazy, które aplikacja dołącza poleceniem ATTACH, dane tej osoby mogą w nich
> być. Sprawdź je osobno: każdy taki plik można wskazać w adresie i uruchomić polecenie jeszcze raz.”

A file in another folder that the application attaches is not seen at all. Say it to whoever closes the
request.

**Functions that run in this process.** SQLite has no regular expressions, no SHA-256 and no `lower()`
for letters outside ASCII. The engine defines seven functions on its own connection: `sk_lower`,
`sk_upper`, `sk_regexp`, `sk_re_replace`, `sk_re_substr`, `sk_sha256`, `sk_hexint`. They are JavaScript
of the Stonekeep process, they see the values of the rows the engine compares, and nothing leaves the
process. The functions of SQLite itself are not replaced, so an index of the file on `lower(email)` is
read with the function that wrote it. `PRAGMA trusted_schema = OFF` is set: a view, a trigger or a
`CHECK` of the file cannot call them. The patterns are those of the engine, read by the regular
expressions of JavaScript: `\s` and case folding can differ from PostgreSQL for rare characters.

## What is not carried over

| Part                                                                                    | On SQLite                                                                     |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `delete --apply`, anonymization with `--apply`                                          | Refused (see below)                                                           |
| `mask`, `breach`                                                                        | Refused: PostgreSQL only                                                      |
| Time limit of a statement (`statementTimeoutMs`, `searchTimeoutMs`)                     | SQLite has none. `lockTimeoutMs` is the time it waits for a busy file         |
| Asking later what became of a transaction                                               | A file does not remember one. As on MySQL, only the run that saw COMMIT knows |
| Accepting a table that a trigger writes into (`trigger-table:` in `retentionApprovals`) | Not read for SQLite: every row a trigger adds ends the run with a rollback    |
| Rights, row level security, replication, publications                                   | A file has none of them. Who may read the file is decided by the system       |
| Large objects                                                                           | Bytes lie in the row and go with it                                           |
| Encrypted files (SQLCipher, SEE)                                                        | Not read                                                                      |

The sentences:

> „Zmianę pliku SQLite sprawdzono tylko w systemach Linux i Windows, a to jest macOS. Tutaj jej nie
> sprawdzono, więc usuwanie i anonimizacja z --apply są w tym systemie wyłączone. Pliku nie otwarto i niczego
> nie zmieniono. Działają plan (to samo polecenie bez --apply) i kopia danych osoby (stonekeep export).”

> „Do zmiany pliku SQLite potrzebny jest SQLite z Node.js 22.13 lub nowszego albo pakiet better-sqlite3, a to
> Node.js 22.12.0 nie ma żadnego z nich. Pliku nie otwarto i niczego nie zmieniono. Co zrobić: uruchom
> Stonekeep w Node.js 22.13 lub nowszym albo zainstaluj pakiet: npm install --save-dev better-sqlite3@12.
> Działają plan (to samo polecenie bez --apply) i kopia danych osoby (stonekeep export).”

> „`stonekeep mask` nie działa z plikiem SQLite, tylko z bazą PostgreSQL. Niczego nie odczytano ani nie
> zmieniono. Z plikiem SQLite działają: discover, export i delete (usunięcie albo anonimizacja).”

## A real run, and what is left to do after it

`stonekeep delete --subject-env … --apply --plan <code>` runs as on PostgreSQL: the plan code of the dry
run is required and compared, a file that changed since the plan stops the run, the report goes to `-o`,
the journal of the run names an interrupted one, `--require-closable` ends with 4 while the request is
open. The pilot kit refuses every real run, on SQLite as on the others. Make a copy of the file before a
real run: a deletion cannot be taken back.

**The bytes stay in the file.** After a real run that changed rows the program prints (with `--json` on
stderr):

> „Zostało do zrobienia: program usunął lub wyczyścił wiersze, ale ich bajtów z pliku nie wymazał. Stare
> wartości leżą jeszcze w wolnych stronach pliku i w pliku WAL (secure_delete jest wyłączone) i da się je
> odczytać narzędziem do odzyskiwania danych. Gdy żaden inny program nie ma pliku otwartego, wykonaj w
> programie sqlite3 dwa polecenia: VACUUM; a potem PRAGMA wal_checkpoint(TRUNCATE); Stonekeep nie robi tego
> sam, bo oba przepisują plik, z którego korzysta aplikacja. Ocena wniosku tego nie obejmuje, tak samo jak
> nie obejmuje kopii zapasowych pliku: w nich dane tej osoby też zostają, dopóki kopie nie wygasną.”

The program never runs `VACUUM` or a checkpoint itself. Whether the request can be closed is judged as
on every database and does not wait for these two commands: the bytes are a fact about the medium, as a
backup is, and the closing text says so. A test shows that the two commands do remove a value of hers from
the bytes of the file and of its WAL, and that it is still there before them.

## The write path and its proof

The write path is open to one caller: `stonekeep delete --apply`, on a system where it was checked. The
command line refuses elsewhere before it reads the config. The engine refuses on its own, before the file is
opened, and a second time where a connection for writing would be made. There are two switches, both
JavaScript symbols in `packages/core/src/engine/sqlite.ts` that the package does not export:

- `RELEASED` is passed by the factory (`createPostgresConnector`) only when the caller says that it is
  about to run for real. With it the engine asks `sqliteWritesHere()`: the system has to be `linux` or
  `win32`, and the driver `node:sqlite` of Node.js 22.13 or later, or `better-sqlite3`. Anything else is
  refused with the sentence above. The MCP server never asks for it.
- `PROOF` is for the proofs alone, so that they can run on any system. Only the tests import it.

No flag, environment variable or config key reaches either: a test tries `true`, `1`, strings, another
symbol with the same description and four variables.

What the write path does, and the test that shows it (each on both drivers):

| Claim                                                                              | Shown by                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What was planned is exactly what changed, as on PostgreSQL                         | The shop: per table rows before and after, rows of other people unchanged sign by sign, the same report and the same number of rows left as PGlite after the same run                                                                                                                                                                                                                                                                                             |
| One transaction, `BEGIN IMMEDIATE`                                                 | In WAL mode another process cannot insert between the plan inside the run and COMMIT                                                                                                                                                                                                                                                                                                                                                                              |
| A failure in the middle leaves the data as it was                                  | A trigger that aborts on the last table of the plan                                                                                                                                                                                                                                                                                                                                                                                                               |
| A failing COMMIT is a failure, is said, and leaves no lock                         | A reader in another process, in journal mode, makes COMMIT end with `SQLITE_BUSY`; the same run goes through afterwards                                                                                                                                                                                                                                                                                                                                           |
| Triggers: seen before, counted after                                               | Six triggers: copy her row to an archive, put her row back, delete rows of other people, rewrite a row of another person without changing any count, `RAISE(ABORT)`, a chain. The plan names the trigger; the real run is rolled back. `total_changes()` and the number of rows of every table are compared with the plan before COMMIT                                                                                                                           |
| Text of a trigger's `RAISE` never reaches the output                               | Error messages keep the code of SQLite and drop its text                                                                                                                                                                                                                                                                                                                                                                                                          |
| WAL: readers are not disturbed                                                     | A reader in another process keeps its snapshot through our COMMIT                                                                                                                                                                                                                                                                                                                                                                                                 |
| `WITHOUT ROWID`, key of two columns                                                | Her rows go, the same goods of another client stay                                                                                                                                                                                                                                                                                                                                                                                                                |
| `foreign_keys` is ON in our connection, set and read back                          | A value that a key repeats elsewhere (`ON UPDATE CASCADE`) changes there too                                                                                                                                                                                                                                                                                                                                                                                      |
| No new orphan                                                                      | `foreign_key_check` counts the same before and after                                                                                                                                                                                                                                                                                                                                                                                                              |
| Generated columns are never written; indexes stay sound                            | `integrity_check` after an anonymization                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `CHECK` and `UNIQUE` on new values                                                 | Values pass, or the column is left out before anything is written and named as staying                                                                                                                                                                                                                                                                                                                                                                            |
| A table SQLite cannot check, a virtual table, a file whose SQL names our functions | Refused before the first change                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A key whose parent column is `COLLATE NOCASE` or `RTRIM`                           | SQLite follows a key by the collation of the parent column: under `Bogna` the order `BOGNA` goes with a cascade too. Such rows are counted with SQLite's own comparison, for her rows only, and the plan refuses with `collation_key` and their number until a person has written the value the same way. NOCASE folds ASCII letters only (`żaneta` is not under `Żaneta`), RTRIM only spaces at the end. A collation of the application: refused with the reason |
| A trigger that writes into a virtual table (a full-text index kept in step)        | The plan refuses with `sqlite_trigger_virtual` in both modes, and the real run changes nothing; a trigger that only has the name inside a longer one is not refused for it                                                                                                                                                                                                                                                                                        |
| Another writer, held off in another process                                        | `SQLITE_BUSY` after `lockTimeoutMs`, nothing changed                                                                                                                                                                                                                                                                                                                                                                                                              |
| A row added between the plan a person saw and the real run                         | `plan_changed`, rolled back                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Eight deliberate breaks of the code were run against these tests, and each made at least one of them
fail: a check of changes that accepts everything, `BEGIN DEFERRED`, `foreign_keys` left off, a switch
that any true value opens, a loose match of the key, a comparison without `COLLATE BINARY`, a file
opened for writing in a read run, a failed COMMIT taken for success.

### What the write path does not do

- **No physical erasure.** A deleted row stays in the bytes of the file, in free pages and in the WAL,
  until a checkpoint and `VACUUM`. `PRAGMA secure_delete` is off in both drivers as they are built
  (checked: `0`), and the program does not turn it on, run `VACUUM` or checkpoint: all three rewrite a
  file that other programs have open. A test pins this: after a committed deletion in WAL mode the
  e-mail is still found in the bytes, and is gone after `wal_checkpoint(TRUNCATE)` and `VACUUM`. The result
  of a real run says what is left to do ([above](#a-real-run-and-what-is-left-to-do-after-it)), and every
  plan says so before (with `--json` on stderr):

  > „Uwaga: usunięcie wiersza z pliku SQLite nie wymazuje jego bajtów. Zostają w wolnych stronach pliku i w
  > pliku WAL, dopóki ktoś nie wykona VACUUM i punktu kontrolnego (secure_delete jest wyłączone). Program tego
  > nie robi: po prawdziwym przebiegu trzeba to wykonać osobno, a wynik przebiegu poda oba polecenia.”

- **A key that compares loosely is a stop, not a question the program can take an answer to.** Rows that
  only the collation of the parent column gives to her (`collation_key`) are named with their number and
  their column, in delete and in anonymize mode, whatever the action of the key. There is no entry of the
  config that says "these are hers" or "these are not". The way out, in steps (the example: `klienci.login
TEXT UNIQUE COLLATE NOCASE`, `zamowienia.login REFERENCES klienci (login)`, her login `Bogna`):
  1. Look at the rows the plan counted, in `sqlite3`:
     `SELECT z.rowid, z.login FROM zamowienia z JOIN klienci k ON z.login = k.login COLLATE NOCASE WHERE k.id = 7 AND CAST(z.login AS TEXT) <> CAST(k.login AS TEXT) COLLATE BINARY;`
  2. Decide whose they are. SQLite itself already treats them as hers: that is what the key says.
  3. If they are hers, write the value the same way:
     `UPDATE zamowienia SET login = 'Bogna' WHERE login = 'BOGNA' COLLATE BINARY;`
     If they belong to somebody else, give them the login of that person.
  4. Or change the column so that it cannot happen again: rebuild the parent table without
     `COLLATE NOCASE` (SQLite has no `ALTER COLUMN`; it is the twelve steps of "Making Other Kinds Of
     Table Schema Changes" in the documentation of SQLite), after making the values equal as in step 3.
  5. Make a copy of the file before either change, and plan again: `stonekeep delete --subject-env …`.
     The branch for a collation that this program does not know inside the gate
     (`sqlite_collation`) is not reached by any test: with such a file SQLite fails earlier, on the first
     comparison, and the run ends with the sentence about a collation of the application.
- **A full-text table that the shop keeps in step by triggers: no deletion and no anonymization there.** A
  trigger of a table of the plan that writes into a virtual table (FTS5 and the like) lets the module of that
  table change rows in tables of its own. No count here follows them, so every such run would end with a
  rollback. The plan says so already, as a refusal (`sqlite_trigger_virtual`), and does not only name the
  trigger; the real run is refused before the first change. Her text stays in that index until the
  application removes it. The trigger is recognised by the name of a virtual table, or of a table behind
  one, in its body after `BEGIN`, read as tokens: a comment and a text in `'…'` name nothing (a log line
  with the word in it is not a writer of the index), and a name counts in every quoting SQLite takes
  (`"x"`, `[x]`, `` `x` ``, and `'x'` where SQLite expects a name). Only a trigger that the run really
  fires counts: a deletion fires no `UPDATE` trigger, and a table whose rows are only updated (emptied
  links and anonymized rows included) fires no `DELETE` trigger. `UPDATE OF columns` counts as every
  `UPDATE` of that table: the gate does not compare the columns, so such a shop is still refused where
  one of its rows is updated. A step between is followed too: a view whose `INSTEAD OF` trigger
  writes into the index, or a table whose own trigger does (two tests). What is not followed: a name that
  the text of no trigger holds, for example a table reached only by the action of a foreign key that then
  fires such a trigger. That run still ends with the rollback at the end, and the plan does not say so.
- **A WAL file in a folder where this user cannot write cannot be planned.** To read a file in WAL mode
  SQLite needs the `-shm` file beside it and makes it when it is missing. Where it may not, even a
  read-only connection fails (`SQLITE_READONLY` or `SQLITE_CANTOPEN`), and so do `discover`, the plan and
  the copy. The program says so and changes nothing; it works from an account that may write in the folder,
  or on a copy of the file together with its `-wal`. Not tested here: Windows has no such folder for a test.
- `recursive_triggers` is OFF in our connection, the default of SQLite. An application that turns it on
  would see a trigger chain go further than we do. Either way a change outside the plan ends with a
  rollback.
- The deletion over `CASCADE` and `SET NULL` keys does not depend on the keys being on: the engine
  deletes the rows of every table itself. Only a value that a key repeats (`ON UPDATE CASCADE`) depends
  on it.
- Backups and copies of the file are not touched. Nobody here knows them.
- **Another writer is held off in another process, and only there.** A lock of SQLite belongs to the
  process on Linux and macOS (POSIX locks). Two connections of ONE process are safe only when the same SQLite
  library opened both. A program that opens the file through two libraries at once, for example
  `node:sqlite` and `better-sqlite3`, has two copies of SQLite that do not see each other's locks: one can
  write while the other is in a transaction, and closing one drops the locks of the other. Stonekeep opens a
  file through one library per run, and no program should load Stonekeep and write to the same file through
  another library in the same process. The proofs therefore keep every other connection in a child process;
  the earlier ones opened it in the process of the test, and with `better-sqlite3` four of them failed on
  Linux for that reason and no other.
- These proofs were written and run on Windows, on local disks. An independent review ran them on Linux,
  on both drivers, before and after the repair above, with attacks of its own. Nobody ran them on macOS or
  on any other system, which is why a real run is refused there. File locking on network drives is
  known to be unreliable for SQLite itself.

## Tests

| File                                                            | What                                                                                                                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/test/sqlite-sql.test.ts`                         | Values as SQL, rewritten statements, patterns, addresses, errors                                                                                                       |
| `packages/core/test/integration/sqlite-read.int.test.ts`        | Read-only proof, refusals, what SQLite has and a server has not                                                                                                        |
| `packages/core/test/integration/sqlite-parity.int.test.ts`      | The same plans as PostgreSQL                                                                                                                                           |
| `packages/core/test/integration/sqlite-shop.int.test.ts`        | The shop: roles and the plan                                                                                                                                           |
| `packages/core/test/integration/sqlite-write-proof.int.test.ts` | The write path behind the refusal                                                                                                                                      |
| `packages/cli/test/sqlite-cli.int.test.ts`                      | The commands, the Polish sentences, `init`                                                                                                                             |
| `packages/cli/test/sqlite-apply.int.test.ts`                    | `delete --apply` through the command line: delete, anonymize, plan codes, a changed file, another writer, a read-only file, the refusal on other systems, a killed run |
