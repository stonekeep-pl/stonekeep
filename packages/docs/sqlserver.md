# SQL Server: what is read today, and the plan for the engine

**Today Stonekeep does not connect to SQL Server.** No driver is loaded, `connector: sqlserver` does not
exist, and nothing below the first section is written. This page is a plan with the size of the work, so
that nobody takes the reading of T-SQL files for support of the database.

## What works today: T-SQL scripts are read by the scan

`stonekeep scan` reads `.sql` files written for SQL Server, with no server: names in brackets and with a
schema (`[dbo].[Klienci]`), `NVARCHAR(MAX)`, batches divided by `GO`, `IDENTITY`, computed columns,
`ALTER TABLE ... ADD`, constraints `WITH CHECK`, `sp_rename` of tables and columns, and column comments
written with `sp_addextendedproperty` or `sp_updateextendedproperty` under `MS_Description`. An
`sp_rename` that is not understood is named with file and line.

How it was checked: two sets of invented scripts, 37 of 37 fields in the development set and 42 of 42 in
the held-out set, which was run once. No SQL Server ever parsed these scripts. See
[bazy.md](bazy.md) and `packages/core/test/schematy/bazy/README.md`.

Known gap: after `sp_rename` of a table, a foreign key of another table still names the old one.

## The plan for the engine

The engine decides once whose a row is (`PostgresConnector` and its helpers). A server gets a session that
answers like the PostgreSQL driver, a dialect and the reading of its catalog. MySQL with MariaDB and SQLite
were added this way, and their size is the measure:

| Part                                                    | MySQL and MariaDB                 | SQLite                     |
| ------------------------------------------------------- | --------------------------------- | -------------------------- |
| Source (`engine/<server>*.ts`)                          | 2918 lines in 5 files             | 1556 lines in 3 files      |
| Integration tests                                       | about 2200 lines, on real servers | about 1650 lines, on files |
| Methods of the engine replaced                          | 28                                | 26                         |
| Fragments of the dialect (`Dialect` and `OtherServer`)  | 37 and 16                         | 37 and 16                  |
| Engine files that write SQL in the manner of PostgreSQL | 35, rewritten by `render`         | the same                   |

SQL Server is nearer to MySQL than to SQLite in size, and harder than both in three places. The estimate is
**3000 to 3800 lines of source, 2500 lines of tests, three to four weeks of one engineer**, of which the
first stage (reading only) is about a third. It is an estimate: nothing was tried on a server.

### Stages, in order

1. **Driver and session (about 350 lines).** The package `mssql` (over `tedious`) as an optional peer that
   the user installs, loaded like `pg` and `mysql2`. A session that answers like the PostgreSQL client:
   values as text, `$1` rendered as typed parameters, `rowCount` from `@@ROWCOUNT`. Session settings set and
   read back: `XACT_ABORT ON`, `ANSI_NULLS`, `QUOTED_IDENTIFIER`, `LOCK_TIMEOUT`, `NOCOUNT OFF`, the
   database of the address checked after connect. Errors without the text of the server: number and state
   only.
2. **Catalog (about 700 lines).** `sys.tables`, `sys.columns`, `sys.types`, `sys.foreign_keys`,
   `sys.indexes`, `sys.computed_columns`, `sys.identity_columns`, `sys.triggers`, `sys.check_constraints`,
   several schemas in one database, views with `SCHEMABINDING`, synonyms, what the login cannot see
   (`VIEW DEFINITION`).
3. **Dialect (about 600 lines).** The hard part is text: until SQL Server 2025 there is no regular
   expression in T-SQL. The engine compares e-mails, phones and numbers "letter by letter, without the signs
   people put between digits", today with `regexp_replace` or its like. On SQL Server 2017 to 2022 this has
   to be written with `TRANSLATE`, `REPLACE` and a binary collation (`COLLATE Latin1_General_100_BIN2`), as
   `loose` of `mysql-sql.ts` does for MariaDB, and proved equal to PostgreSQL on the same data. Every `=` on
   text follows the collation of the column (case and accents can be equal), so every comparison of the
   engine needs the binary form, as on MySQL. No boolean in a select list, no `FILTER`, `TOP` and
   `OFFSET FETCH` in place of `LIMIT`, `HASHBYTES` for digests, `STRING_AGG`, JSON functions that differ
   between 2016, 2022 and Azure.
4. **Reading commands: discover, find, export, the dry run (about 500 lines, with the parity tests).** The
   same shop and clinic as in the SQLite tests, built on the server, and the same plan asserted as on
   PostgreSQL. This stage can be released alone, with every write refused, as SQLite is now.
5. **What only SQL Server has, each named or refused (about 600 lines).** These decide whether a deletion is
   true:
   - **Temporal tables**: the history table keeps every old version of her row. A deletion that leaves it
     is not a deletion. Named in the plan; changing history needs `SYSTEM_VERSIONING = OFF`, which the
     program should refuse to do itself.
   - **Change Data Capture and Change Tracking**: copies of her values in `cdc.*` tables.
   - **Triggers**: `AFTER` and `INSTEAD OF`, nested and recursive; an `INSTEAD OF DELETE` trigger means the
     row may stay while the statement reports success.
   - **Row-level security**: the login may see only a part of a table, so "no rows" proves nothing.
   - **Always Encrypted and dynamic data masking**: a column the login reads masked or cannot compare.
   - **Memory-optimized tables, ledger tables (cannot be changed by design), FILESTREAM and FileTable,
     full-text indexes, replication and availability groups, linked servers.**
   - **Other databases on the same server** and cross-database keys by convention.
6. **The write path (about 800 lines, with its proofs).** One transaction with `SET XACT_ABORT ON`;
   isolation chosen and proved (with `READ_COMMITTED_SNAPSHOT` a plain read takes no lock, so the rows that
   are compared need `UPDLOCK, HOLDLOCK`); the comparison "what was planned is what changed" with
   `@@ROWCOUNT` per statement and counts per table before COMMIT; cascades and `SET NULL`; identity and
   `rowversion` columns never written; a failing COMMIT and a lost connection (the question "did it
   commit?" as `checkErasure` answers it on PostgreSQL); a concurrent writer and a deadlock victim.
   Physical erasure is not promised: the transaction log, backups, ghost records and the version store keep
   the bytes.
7. **A list of tested servers**, like `TESTED_SERVERS` of MySQL: `--apply` only on versions where the whole
   suite passed, with their settings. At least SQL Server 2019, 2022 and 2025 on Linux containers and
   Azure SQL Database, which differs from the box product in catalog views and rights.

### What is needed that is not here

- A server. SQL Server runs in a Linux container that needs 2 GB of memory; the developer edition is free
  for tests. Nothing was downloaded for this plan.
- A decision on the oldest version. Supporting 2016 and 2017 costs about a quarter more (no `TRANSLATE`
  before 2017, no `STRING_AGG`, other JSON).
- An independent review of the write path before `--apply` is opened, as for SQLite.

### What would be said to a customer until then

„Stonekeep czyta schemat bazy SQL Server z plików projektu i pokazuje w nim dane osobowe. Z samą bazą SQL
Server jeszcze się nie łączy: nie zrobi kopii danych osoby i niczego w niej nie usunie.”
