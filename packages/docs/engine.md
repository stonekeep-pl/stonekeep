# Data engine (Stage 2)

The engine is exported from `@stonekeep/core/engine`. It's a separate entry point, so `stonekeep scan`
never loads database drivers. It needs two packages that npm does not install with Stonekeep:
`npm install pg@8 @faker-js/faker@10`. The engine implements this connector interface:

```ts
interface Connector {
  discover(options?: { dryRun?: boolean }): Promise<DiscoveryResult>;
  export(subject: string, options?: { dryRun?: boolean; outFile?: string }): Promise<ExportResult>;
  delete(
    subject: string,
    mode: 'delete' | 'anonymize',
    options?: { dryRun?: boolean },
  ): Promise<DeleteResult>;
}
```

`delete` defaults to `dryRun: true`, and so does `runMask`. When `dryRun` is on, they count rows
inside a read-only transaction and write nothing.

## Connector config: `stonekeep.connector.yaml`

`connector` is `postgres`, `mysql`, `mariadb` or `sqlite`. Everything below is about PostgreSQL; what is
different on MySQL and MariaDB, and which versions may be changed at all, is in [mysql.md](mysql.md) (PL). An
SQLite file is read, copied, planned for and, on Linux and Windows, changed: [sqlite.md](sqlite.md). MongoDB has a command and
a config of its own and was checked on one real server, MongoDB 8.3.18: [mongodb.md](mongodb.md). All databases in one table,
with how each was checked: [bazy.md](bazy.md) (PL).

| Key                                  | Meaning                                                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `connection.urlEnv`                  | Env var holding the connection URL. Inline URLs are rejected                                                                       |
| `connection.schema`                  | Schema to work in (default `public`)                                                                                               |
| `connection.statementTimeoutMs`      | `SET LOCAL statement_timeout` for every transaction                                                                                |
| `connection.lockTimeoutMs`           | `SET LOCAL lock_timeout` for every transaction                                                                                     |
| `connection.searchTimeoutMs`         | One limit for the whole search of one run, in ms (default `30000`). A table it did not reach is named                              |
| `subject.table`, `subject.key`       | Where a subject lives and the column that identifies it                                                                            |
| `datamap`                            | Path to `stonekeep-datamap.json`, relative to the YAML file                                                                        |
| `useDatabaseForeignKeys`             | Merge foreign keys from `pg_constraint` with configured ones (default `true`)                                                      |
| `tables.<t>.foreignKeys`             | Soft relations: `{ column, references: "parent.column" }`. Composite keys use lists                                                |
| `tables.<t>.retain`                  | `reason`, `reference` (`null`, a literal, or a per-column map; not a person) and `anonymize` (columns)                             |
| `tables.<t>.anonymize`               | Extra PII columns, in addition to the datamap and rules                                                                            |
| `tables.<t>.keep`                    | `{ column, reason }`: stays in an anonymization, by decision of a person                                                           |
| `tables.<t>.owner`                   | Key(s) that make a row the person's; `[]`: none. See [Whose row](#whose-row-it-is)                                                 |
| `tables.<t>.sharedRows`              | `{ action: delete or keep, reason }` for her rows that also point at others                                                        |
| `tables.<t>.placeholder`             | Value for a link that has to be cleared and may not be `NULL`, by column                                                           |
| `tables.<t>.erase`                   | Why a table that looks like accounting or medical records may be deleted                                                           |
| `unrelatedTables`                    | `table` or `schema.table`: `{ reason, columns }`, why it holds nothing about these people. Valid while the table has these columns |
| `tables.<t>.exclude`                 | Left out of the plan. See [What a deletion may touch](#what-a-deletion-may-touch)                                                  |
| `retention.rules`                    | Retention rules file. `delete` then refuses what a rule does not allow yet                                                         |
| `tables.<t>.primaryKey`              | Declares a key for tables that don't have one                                                                                      |
| `mask.sourceUrlEnv` / `targetUrlEnv` | Env vars holding the production and staging URLs                                                                                   |
| `mask.secretEnv`                     | Env var holding the HMAC secret (at least 16 characters). Don't store it on staging                                                |
| `mask.columns`                       | `"table.column": strategy`. Use `keep` to opt a column out of masking                                                              |
| `mask.skipTables`                    | Tables that aren't copied at all                                                                                                   |

Names of tables and columns may hold letters of any language, digits, `_` and spaces, and are always quoted in SQL. Values are always
bound as parameters, never interpolated. The config is checked against the live catalog before
anything runs, and a table or column that doesn't exist is a configuration error.

## Which columns are personal data

Four sources are combined:

1. **The committed datamap.** `Entity.field` is matched to `table.column` by normalized name.
   Prisma's `User` matches the `users` table, for example.
2. **Live re-classification.** Every database column is checked with the same rules `stonekeep scan`
   uses. This is a safety net for columns that never appeared in a schema file the scanner read.
3. **Explicit config.** `tables.<t>.anonymize`, `retain.anonymize` and `mask.columns`.
4. **What the scanner only asks about** ("look yourself": free text, unclear and unknown names). For
   `anonymize` and `mask` a question counts as personal data.

`ignore: true` overrides in `stonekeep.config.json` apply here too.

The dry run lists the questions apart (`questions`), and then every column that **stays** in the tables
of the person without being a key or a technical field (`staying`; for a masked copy `unmasked`). The
rules do not know every name: read that list. Both lists are part of the plan code. If a column in
question may stay, write the decision down; the report then names it as kept:

```yaml
tables:
  companies:
    keep:
      - { column: nip, reason: 'NIP of a limited company, not of a person' }
```

`keep` does not settle a column that is certainly personal data: it stays too, but the request stays
open. For a masked copy use `mask.columns: { companies.nip: keep }`.

## How subject rows are found

The engine starts from `subject.table WHERE key = $1` and walks foreign keys outward
(child → parent). Each reachable table gets a predicate built from nested `IN (SELECT …)`
subqueries. When a table is reachable over several foreign keys, the predicates are combined with
`OR`. Excluded tables are skipped. For `delete`, the walk stops at retained tables, because their
child rows are retained too. `export` includes them.

### Whose row it is

A foreign key says that a row has to do with a person, not that it is hers: an order also points at the
employee who packed it. Without a question the plan deletes a row only when

- one key leads from its table to the table of people, as a whole (a composite key is one key),
- the name of that key says clearly "the person": the name of the table of people or `user`, `customer`,
  `client`, `account`, `member`, `patient`, `klient`, `pacjent` … with `id`,
- the row has nothing to do with another person: it is followed through every filled key, up and down, also
  to a second table of people (staff, customers, doctors) and through keys with unclear names. An order on
  which a colleague wrote a note, or a workspace with other members, is such a shared row.

Rows below such a row (`order_items`) go with it. Everything else **stays**: rows found through another key
(`created_by`, `author_id`, `doctor_id`) keep their content and lose only the link to the person. When that
link may not be empty, the row it needs stays too, also the row of the person, and the request stays open;
`--mode anonymize` then clears her row in place.

A question about a shared row and the last warning (`alsoOthers`) also name the rows below it that would go
with it. A separate table of employees (`pracownicy`, `employees`, `staff` and similar names, without a key
to the customers) does not make the order somebody else's. When the request is about an employee, or the
name is another one, the cautious rule stays.

**A row that its own key gives to another customer is his.** `klient_id = 2` in an order, with a key or without one,
makes the order customer 2's, and no answer about something else pulls it in: not a link of the config written after a
question about other rows, not a link the program infers, not a list she added an entry to, and not a declared key
from a row of hers above it: his order in a category she made is his order, and it is never offered for deletion as a
row of hers that also concerns others. Only where a person wrote `owner` for the table, a declared key named there
decides. No link of the config is cut in such a row; it is named instead. A yes about a place holds the rows of the place
when such a row hangs below it. A copy never holds it, whatever was answered, and says so. Her own pointer to a list
(`kraj_id` in her row) is no number of hers.

The same holds for a column without a foreign key whose name only may mean a person (`autor_id`, `od_id`): the
number of another customer who exists makes a row below hers his, as long as no key of hers is in the row (a
message from her to him stays a question). It is in no plan and no copy after any answer, and the row of hers it
needs stays. Where such a column holds the number of an employee, a person says so about the column
(`notPerson`): the dialog offers it as the last answer, and without a dialog the run prints the line for the
config (`guessed`). A column that says who typed a row in (`created_by`), an e-mail and a column called like
another table (`pracownik_id` beside `pracownicy`) are not read this way.

"Another customer" is a person who exists in the table of people. A guest (`0`, `-1`, an empty text) and a customer
who is gone are nobody: a row with such a key is asked about as before, never left out in silence and never called his.

**A row below hers whose own column of a customer names nobody is asked about.** A guest order in her category
(`klient_id` empty, `0`, or the number of a customer who is gone) points at her row, yet nothing says that it is
hers. It is neither deleted nor copied with her row: it is named with the row above and the column that is empty
(`nobody`), and a person says "hers" or "not hers" about the link (`--place zamowienia.kategoria_id=hers`). After
"not hers", or without an answer, her row above is a row that others point at, with its own question and its
consequence. A row without any column of a customer (an item of her order) stays hers without a question, and so
does every row of a table for which a person wrote `owner`. The rows a person called hers are "above" in the same
way: below a place answered with "hers", and below a row put into the copy with `copyRows: keep`, a row of nobody
is asked about and waits, with what hangs below it, in the copy as in the deletion. A link that only the config
knows promises no customer: a guest and a customer who is gone are nobody behind it too, so an answer about her
e-mail takes the same rows in the dialog and with `--place`.

**An answer has a way on.** The dialog asks about a row of nobody before it asks about her row above it, and puts
the question about the row above off until the next plan: after "hers" the row of nobody is hers by the row above
again, level by level, with everything the plan does for her rows, so the truthful answers close the request and
leave the same rows as the same answers with `--place`. Rows a person called hers that point at each other in a
circle lose a link that may be empty first. A row she called hers that has to stay (a row of another person needs
it) loses her number in the same run when her own row goes and the column may be empty: no later run would find
her. For the same reason a report words its next steps by whether her own row goes: what needs her row is advised
before the plan is carried out, and after it only what a person can do by hand. Answers of a dialog about rows
without a key are kept nowhere, so the line that carries the plan out repeats them (`--apply --plan … --place …`).
An anonymization deletes such rows as well, because it clears the address that found them. Without an answer about a
place that was found by a value it stops (`decisions`, `kind: place`): afterwards no run would find those rows.

**A number that two people have says nothing alone.** `nr = 5` in two shops (`UNIQUE (sklep_id, nr)`) is her number
and his. A row with it is hers only together with the rest of that unique key, when its table has those columns too
(`sklep_id` beside `klient_nr`, or `klient_sklep_id`). Without them, or where they are empty, nobody can say whose
the row is: it is named as such (`sharedKey`), it is never deleted or copied as hers whatever is answered, and the
request stays open until a person says that none of these rows is hers (`--place table.column=shared-not-hers`). The key of
the request itself and a column with a unique index of its own are never such a number. The wall goes by the same
rule: below a row of hers, over a declared key, a row with such a number is hers only by the whole key; his row
(the other shop) and a row nobody can place are not in the plan. A column of the table of people with a unique
index of its own (`nr_klienta int UNIQUE`) is a number of hers like `nr` or `kod`. A column of the table of
people that names something else (`firma_id`, `crm_id`) is compared only with a column that carries that word
too (`klient_crm_id`): `klient_id` holds her id, never the number of her firm. Whether somebody else has a
number is asked across the columns that are compared with the same columns elsewhere (her `nr` 5 and his `kod`
5), and her own key is she whatever else has the same value.

**Her number written another way is found.** `007`, `7.0` and `+7` in a text column against the number 7 are counted
with the rows that hold `7`, the question says how many they are (`written`), and no link is offered for such a
column, because a link would pass over them. `70`, `17` and `7.5` are other numbers.

**A question says what the answer does to rows of other people.** Where her row is one that rows of others point at
(her category, his orders in it), the question about it names the tables, the columns and the number of rows of other
people in which "delete" empties that column or writes the value of the config (`loses`), before the answer. A row
found by her clear key (`klient_id`) is not called a row of other people because their rows point at it; those rows
are named beside it (`usedBy`) and stay whatever is answered.

Where the link of his row may not be empty (`post_id NOT NULL`, with `ON DELETE CASCADE` or without), her row cannot
go: no row of another person is deleted for it and the database is never left to cascade. The question says so
before the answer (`held`: how many of the rows stay whatever is answered, and through which column), "delete" then
takes only what else hangs below, the request stays open, and the next step is named: the same command with
`--mode anonymize` clears her data in the row that stays.

A yes about a place (`--place table.column=hers`) holds the rows below which a row of another customer hangs, and
takes the others, however many rows the place has: the rows that concern others are found once, and one walk up
the links gives the rows they hold (`heldBelow`). A row in another schema below holds too. What hangs below the rows
of a place is judged by the same rule as everything else, in the engine and so for every caller (the dialog, the
command line, a saved answer): his opinion below her order, a comment of his under it and what the database itself
would delete with it (`ON DELETE CASCADE`) are his, they stay, and the row of hers that they need stays with them and
keeps the request open.

**A table this role may not read holds every row it may point at.** The catalog shows the foreign keys of a
table to every role, and its rows only to a role with the right to read. Where such a table, in this schema or in
another, has a key to a table with rows of hers, nobody here can say which of them it needs, or whose rows the
database would delete or empty there by itself. So all her rows of that table stay, in the plan and below a place
a person called hers, with the name of the table (`unread`), and the request stays open; the rest of hers goes.
An empty table holds as well: without the right to read nobody can tell that it is empty. A role that may read
the table lets go what no row needs. The dialog saves no answer about a table that nobody read; a person who
looked there in another way writes `unrelatedTables` by hand, and that line ends the search there but lets no
row go. A table with row level security is not covered by this: the database refuses then (23503), and nothing
is changed. A key
of such a table onto a column that the run empties (her number in a row that stays) is not seen either:
the database refuses with 23503 and nothing is changed. Where the plan deletes her own row, the advice
to run the command with another role is given for the time before the plan; after the run the text
says that her record is gone and the rows have to be checked by hand.

**Rights to single columns are not supported.** A role that may read some columns of a table and not
the whole table (`has_any_column_privilege` without `has_table_privilege`) is no reader of that table
for the plan, and the commands that read rows end with 42501, exit 2, nothing changed. The engine does
not learn to work with such rights: the CLI says beside the error which table it is, where the server
named it plainly, and what to grant (SELECT on the whole table, or no right at all, and then the table
is held and named as above). `ON DELETE CASCADE` from a table this role may not read is refused as
before; the refusal says that the role may not read it, in the line of the plan and in the sentence
that says why the run stopped ("Tej tabeli ta rola nie może czytać").

**Which right is missing is said by what the run was doing.** 42501 at the lock of her row, at a step
that cuts a link or empties columns: UPDATE (`SELECT ... FOR UPDATE` needs it, so a role with SELECT
and DELETE alone gets a plan from the dry run and exit 2 from the real one). At a step that deletes:
DELETE. In a dry run or a copy: SELECT. Anywhere else the hint names no single right and lists what
the commands need (SELECT, UPDATE and DELETE to delete or empty, SELECT to copy). The hint is a guess
from the step, not a reading of the role's rights.

**What a script is told where a dialog would ask.** A row that `--place` called hers and that stays
because a row below it has the number of another customer in a column without a key and without the
name of a customer (`autor_id`) carries those columns (`guessed`), and the output prints the
`notPerson` line for the config. A row with her number that names another customer too is not decided
by `--place`: the entry carries the column (`both`), and the output names the dialog and the config
lines with the key and `sharedRows`. The question about a shared row also counts rows of another
schema whose key the database empties itself (`ON DELETE SET NULL`), where this role can read them.
In a copy, a row that an answer made hers is looked at like a row of the plan: if it points at a row
of another customer, `alsoOthers` names it.

**A list that many share is nobody.** A country, a language, a currency, a state or a tax above her row is no
question, with or without declared keys, and neither is what else hangs on that list: an employee who lives in the
same country says nothing about her address. Evidence in the table itself outweighs every word in its name: a name that is no label (`nazwisko`, `first_name`), a
birth date, a number of the state, an e-mail or a phone of its own make it a table of people, also where the name
made the rules unsure (`zespol`, `sklep`, `workspace`). So a carrier with a phone of its own is asked about. A word
decides only where there is no evidence. A table holds people when

- it is the table of people, or its name is a role of a person (`agents`, `kierowcy`, `visitors`),
- one of its columns can only be about a person: `nazwisko`, `first_name`, `full_name`, a birth date, a number of the
  state, or a column that the config of the scanner or the data map calls `identity` by a decision,
- it has a `name`, `nazwa`, `title` or `label` **and** an e-mail, a phone, an address or a login beside it, or a key
  called like somebody leads to it (`opiekun_id`, `created_by`).

A lone `name` does not: every list has one. `id_tax` where there is a table of taxes is the key of a list and no tax
number. A carrier with a phone is a carrier. A category or a shop with a key to a person stays that person's. A
table in `unrelatedTables` holds nobody, whatever its columns are called, unless its name is a role.

Somebody who typed an entry of a list of the world in (`created_by` in countries, languages, currencies, regions,
taxes) does not stand behind the rows that use it. The word has to be the whole name, apart from a prefix such as
`ps_` that most tables have: `user_taxes` is no such list, also where most tables begin with `user_`. Where a row holds her value and such an entry and nothing
else that says whose it is, the question names the key (`typedBy`).

No list of words knows every table of people. So the lists that rows of other tables use, with a `name` and nothing
else personal in them, are named in one line and in `lists`: her numbers, e-mail and phone were looked for there, a
name was not. A table that nobody points at stays a question (`not_linked`), because it may be a guest book.

The plan says this and asks, once for each table where the person has such rows (so a later request can bring
a question about a table that had none before): in a terminal in words, in a script with lines for the
config and exit code 5. The first answer, and Enter, always mean what the plan does by itself; "tak" is no number and is asked again. Deleting
more is an answer somebody has to choose:

```yaml
tables:
  orders: { owner: [user_id] } # handled_by: the row stays, only that link goes
  articles: { owner: [author_id] } # hers: delete
  visits: { owner: [tenant_id+user_id] } # a composite key, written with +
  messages:
    owner: [from_id, to_id]
    sharedRows: { action: delete, reason: 'both sides were told' } # also rows of somebody else
```

Rows that also point at another person are deleted only with `sharedRows`. The plan then says how many
before the last question, and the report keeps it (`alsoOthers`). A key inside the table of people
(`referred_by`, `manager_id`) is never ownership. An `export` asks its own questions, see below.

A row is followed over every link that can lead to a person: also to a row of the same table (a reply), into
another schema, and over a column called like the key of a table (`watek_id` and a table `watki`) that nobody
declared as one. That view is for questions only. What the plan deletes goes by declared keys.

**Rows that hang on hers without a declared key** (order items whose `order_id` is only a number) are never
deleted without an answer and never left without a word. The name of the column has to point to the table
(`order_id`, `id_zamowienia`, `zamowienie_nr`, a `sku` that is unique there), and the value has to be one of the
keys that go: an equal number under another name says nothing. Table, column and count are named, the request
stays open and a copy is not complete, until one line settles the column:

```yaml
tables:
  order_items: { foreignKeys: [{ column: order_id, references: orders.id }] } # they go, and are copied, with it
  shipping_stats: { keepRows: [{ column: order_id, reason: 'numbers only' }] } # they stay, and are named
```

**Rows that nobody's key signs.** A reply below her thread may have been written by anybody. In a table
without a key to people, a row that is hers only through the row above it is such a shared row when

- a text names somebody else as the author (`autor`, `author_name`, `nick`, `created_by`), or a message
  (`tresc`, `body`, `comment` …) comes with somebody else's name or e-mail, or
- there is a message and nothing says who wrote it (`unsigned` in the question).

A row signed with her e-mail, login, number, or full name is hers, as long as nobody else in the table of
people has the same value. A first name alone proves nothing. Goods, payments and addresses of an order are
not asked about. One answer (`sharedRows`) settles the table.

**Records a law may order to keep** (invoices, medical records; told by the name of the table or by columns
such as `invoice_number`, `kwota_brutto`, `diagnosis`) are not deleted without a decision: `retain`,
`erase: why`, or a retention rule. A retained record is compared before and after: a trigger that changes
its amount ends in a rollback. `reference` and `placeholder` may not point at the table of people, because
every row there is somebody.

**What stays in rows without a link** is named with its text columns (`unlinked`). In the assessment such a
table is `link:<table>`, kept, and somebody has to look at the text once: `retentionApprovals` with
`connector: postgres`, `resource: 'link:<table>'`.

**Answers grow old.** The terminal writes down for how many rows somebody said "delete" (`decided`). When a
later person has more than ten times as many rows, or more than 50, the plan does the safe thing again and
the question comes back with the earlier answer. Lines you write yourself count for any number.

**No answer deletes the row of three people.** A row that no key gives to her and that goes only because somebody said
so (`--place …=hers`, or an `owner` of the config over an e-mail) stays when it also holds the e-mail or the phone of
somebody else, in a text, an array or JSON. The question says beforehand how many such rows there are (`withOthers`); after
the answer they are named (`why: others_too`), the rest goes, and a person takes her data out of them by hand. Not
somebody else's: her own address in any spelling, one the shop uses in the rows of several people, and one that fills a
column in at least four of five rows (the sender of every mail). A line of the config from a column called like the key of
a person to that key (`klient_id`) counts as a key, because databases without declared keys have nothing else. But it is
no proof: under such a line a row stays, whatever `sharedRows` says, when it holds the address of another person of the
table of people or when another link of the row names another customer (not a column such as `dodane_przez`). A present for
somebody who is no customer goes with her row. The key of the table itself (`wc_customer_lookup.customer_id` beside
`user_id`, or any key the database counts) is offered as no link to a person, and while a question counts rows with an
address of somebody else, only `--place …=hers` is offered. A phone
is told by its form: nine digits in a row count only in a column of phones or after a word such as `tel.`.

**What the plan says stays, stays.** A row named as somebody else's, as a row of two people or of nobody, a row somebody
left (`leave`), and a row that still waits for an answer are not deleted below a row that was called hers, nor by a
cascade of the database. The row above stays with them (`heldBelow`).
Everything that hangs below a row that stays stays too, over any number of tables, also where it hangs below a row of hers as
well; so a thread with one kept post stays whole. Only a row with a key of its own to her goes, and the plan names it. The question about the row
above counts only what really goes with it.

**A row answered "not hers" is not touched.** Nothing of that run deletes it, clears it or cuts its link, and what it hangs
below stays with it. Where the database itself has a foreign key from it to her row, her row has to stay too, and the plan
says so (`still_needed`). Only a key of the database to a thing of hers (her category) is emptied when a person decides
that the thing goes: the question about it says so.

**What is put aside is said every time.** Tables with `owner: []` and columns under `notPerson` stand in every plan,
copy and report (`putAside`). Where a link of the config is put aside so and still holds her address, the place is open.

**A row that was cleared finds nothing.** After an anonymization her row has no address, phone or name. A later run
says so (`clearedBefore`), calls no column searched, and does not close the request by itself: the report of the run
that cleared her counts. Where only one of them is missing, it says which (`lacks`).

**A record that would lose its person is a question.** When an anonymization clears the name of the person while rows
under `retain` still point at her, it stops (`kind: record_person`) until one of the columns is under `keep`, or under
`anonymize`, of the table of people.

**One number, several kinds of people.** Next to a column such as `osoba_id` there may be `osoba_typ`
(`owner_type`, `rodzaj_osoby`), because customer 1 and supplier 1 share the number. A key that the config
declares over such a column is not followed while some row names another kind than the table it leads to:
the rows stay out of the copy and out of the deletion, and the place is listed with `kinds`, how many rows each kind
has (`kindRows`), and what to do: delete the rows of the kind that is she by hand, then confirm the place. If the column
means something else, write `owner` for the table yourself next to `foreignKeys`; where one of the kinds is called
like the table of people it means just that, and the line is not followed.

**Places without a link** (`newsletter.email`, `basket.user_id` without a foreign key) are searched for the
e-mail, phone or key of the person: an id column for her ids, a number column such as `customer_no` for her
numbers, whatever column the config uses as the key. With nothing to compare, the place stays open; so does a column of numbers that people write (`user_nr`) beside people who have only an id: it is compared with her id, a row found is asked about, and nothing found is not "not there". Not there: the report says so. There: asked in every case, because one
answer says nothing about the next person (`--place "newsletter.email=hers"` or `=not-hers` in a script).

**A column refers to one column of the table of people, never to all her numbers at once.** `klient_id`, `id_klienta`
and `customer_ref` are compared with the key of the request; `stary_id` with her `stary_id`, `klient_nr` with her `nr`,
`klient_crm_id` with her `crm_id`. His id is her old id in some shop, so a union of her numbers would hand her his
rows. A row that holds the value of ANOTHER column of her row is his where another person has that value in the column
that is compared, and nothing is said. Otherwise it is asked about apart, with the name of her column
(`=side-hers`, `=side-not-hers`), and it is never in one count or one answer with the rows found by the right number.
Which columns of her row are numbers at all goes by their names (`secondNumber`) and by the rows of the table of
people, read once for a run in one statement over at most 5000 of its rows (`numbering`). A name that says something
else (`firma_id`, `kraj_id`, `opiekun_id`, `nr_domu`, `tax_class_id`) is none, whatever a rule for personal data calls
the column: her tax class 2 is no number of hers. A name that no list knows is decided by the rows: where people share
its values as a rule (fewer than nine in ten are different) it numbers something else and is never compared; a repeat
here and there (two customers entered twice) changes nothing, and a placeholder (`0`, `000`, `-`, `brak`, `n/a`) is no
value at all, in the count and as a number of hers; where at least 20 people have a value and no two the same
(`kundennummer`, `numero_cliente`), and hers looks like a number (one word with a digit, no date), a row with it is
asked about apart. With fewer people the name decides.

**A number of hers that another row of the table of people has too is not passed over.** She was entered twice,
and both accounts have `customer_number` 7001: a row with 7001 in a column that is compared with her id
(`customer_ref`) is named apart ("ma numer tej osoby, który ma też inna osoba z tabeli klienci"), nothing of it goes,
and the request stays open until a person says that none of the rows is hers (`=shared-not-hers`). Only for a number
the lists of names know (`secondNumber` strong); a class, a city or a group that people share stays unasked.

**Her key or number under a name that does not name her is never "data that point only at her".** A long id or a
uuid of hers is found by the search of values. Where the rows hold it whole and the column is not called like her
(`dziecko_id`), the question is the plain one with its warning ("to może być numer kogoś lub czegoś innego…"), in the
dialog and in the output of a script; `klient_uuid` keeps the sentence about data that point only at her.

**Her number with letters is compared without regard to case.** `ab12` in `historia.nr_klienta` is her `AB12` written
another way: found, and asked about. Where another customer has the same number but for case, the question warns that
the value is his number too.

**In a column of whole numbers her number is compared without its leading zeros.** Her `nr_klienta` '0012' is 12 in
`historia.nr_klienta int`. Where another customer has the number '12', the question warns that the value is his number
too; it is not the question about a number of two people, because the two texts differ.

**A value that is the key or a number of another person is never said to point only at her.** Her long number
9000000002 found in `notatki.kto` is "hers alone" by the search of values, and the id of another customer as well: the
question then says "ma wartość, która jest numerem tej osoby" with "Uwaga: w tych wierszach jest numer, który ma
inna osoba (kolumna id w tabeli klienci)…", in the dialog and in the output of a script.

**"This column never names a person" settles the rows its question showed.** A row of the same column that holds
ANOTHER number of hers was shown to nobody, so it is asked about all the same, in that run and in every later one, and
the question recalls the answer: "Mówisz, że kolumna customer_ref nigdy nie wskazuje osoby, ale w tych wierszach jest
wartość z kolumny nr_klienta tej osoby, a tych wierszy tamto pytanie nie pokazało." No request closes over such a row.

**A row of nobody that holds the contact of another person says so.** Where a row below hers names no customer but one
of its columns called like an e-mail or a phone holds exactly the value another person of the table of people has in
such a column, the question counts these rows apart and never prints the address: "Uwaga: w tym wierszu jest adres
e-mail albo telefon innej osoby z tabeli osób, więc to może być jej wiersz, a nie osoby z wniosku."

**A question about a number of hers says which column of her row it is and whose number it is as well.** Where the
rows were not compared with the key of the request alone, or where another person has the same value in a column of
numbers of the table of people: "U tej osoby ten numer jest w kolumnie nr_klienta tabeli klienci. Uwaga: w tych
wierszach jest numer, który ma inna osoba (kolumna id w tabeli klienci), więc te wiersze mogą należeć do niej, a nie do
osoby z wniosku." The value itself is not printed, since a report holds no number of the person. A column called like another
table (`user_id` beside `users`, `pracownik_id` beside `pracownicy`) is a key to that table and no place of the person.

**An answer counts for the rows its question named, no more and no less.** One column can have several questions: about
rows of other people with her value in them (`=leave`), about rows with a number that two people have
(`=shared-not-hers`), about rows with another number of hers (`=side-hers`, `=side-not-hers`), and about the rest
(`=hers`, `=not-hers`). Each answer settles its own rows only, in the dialog and
on the command line, in any order; `hers` and `not-hers` given for the same rows are no answer.

**A side question is about rows that match through one column of hers.** Rows with her old id and rows with her
card number are two questions, each with the name of her column, and where another person has the same value in a
column of numbers of the table of people the question says so and names that column ("Uwaga: ta wartość jest też
numerem innej osoby (kolumna id w tabeli klienci)"). Where a value is her number in one column and the number of
another person in the column that is compared, the row is named as a row of two people and no answer makes it hers.
On the command line `--place "t.c=side-hers"` is enough while the column has one side question. Where it has several,
the word carries the column of hers: `--place "t.c=side-hers:stary_id"`, `=side-not-hers:stary_id`. The short form is
then no answer: the request stays open and the dry run prints "Odpowiedź --place "t.c=side-..." nie mówi, o którą
kolumnę tej osoby chodzi, więc jej nie biorę. Podaj ją tak:" with the exact words. A row with another number of hers
in a column that also holds her id (her uuid in `customer_ref`) is in the side question, not in the main one. A column
called like a number of a person (`nr_klienta_txt`) is compared with the key of the request where the table of people
has no such number at all. The questions do not print the value itself: a report holds no number of the person; the
value is the one her row has in the named column.

**One row is in one question of a run.** A row that a question about a value in it names (her e-mail in its note, her
id in `customer_ref`) is in no second question of another kind: not in the one about her other numbers, and not in the
one about rows of nobody below hers. What its one answer says is what happens to it. An e-mail or a phone of the table
of people is no second number of hers, however unique it is: the search by value finds it in every column. A row whose
own column of a customer names nobody is nobody's below a row of another customer as it is below a row of hers (who
made a category owns no order in it), so a person can say that it is hers; a row of a table without such a column (a
line of his order) stays his. After "this column never names a person" the dialog asks nothing more about that column.
The same answers given in the dialog and with `--place` end with the same database, the same copy and the same exit
code; `packages/cli/test/one-row-one-question.int.test.ts` holds that for a table of shops times answers.

**A row that a key gives to somebody else is never deleted or copied as hers**, whatever is written in it and
whatever is answered. Her phone in the note of another customer's order says nothing about whose order it is. The
key counts also when nobody declared it, and over other tables: an item of that order, or the address the order
points at. Such rows are named apart, with two answers: correct them by hand, and the request stays open, or leave
them (`--place "zamowienia.notatka=leave"`), and the report says so. A yes to a row that
belongs to nobody takes the rows below it as well, and the question says how many. Where a kept record hangs
below, nothing of that place goes and the request stays open.

**Nothing is left out in silence.** The result has a list (`looked`) of every relation and every column of the
database, read from the catalog of the server and not from what the search walked through: tables, partitions,
materialized views, tables on another server, views, in every schema. Each column was searched, is a key, cannot
hold such a value (a date, a truth value), was answered in the config, belongs to an extension, or is open. A
column that no rule speaks about is open, so a type nobody here has heard of cannot slip through. Every type is
searched as the text it shows. A materialized view with a value of hers keeps the request open until it is
refreshed. Her value in the row of another customer is named, and that customer is never offered for deletion.

**Columns that do not say what they hold.** `dotyczy`, `ref` or `wystawil` may hold the number of a person.
Her e-mail, phone, uuid, state and provider numbers are looked for in every column without a foreign key,
whatever its name is, also inside a longer text or JSON (`_billing_address_index` of WooCommerce). Only values
that nobody else in the table of people has count, so never a name, a street or a town: **a street address is
not looked for**. Programs write the same value in other ways, and those are found too: `anna%40example.com`,
`&#64;`, `\u0040`, a phone with spaces of any kind.

Only her own row says what is hers, and a row that is she: one for each person by a unique key (`profile.klient_id`).
An e-mail or a phone in a row that only belongs to her, an order or her address book, may be that of a friend. Where
such a value stands in other rows, the place is named with the number of rows (`not_searched`, `why: her_rows`) and
keeps the request open, but no answer makes those rows hers: a person looks, corrects by hand and confirms with
`request-status --confirm`. A column of her own row
that is called like another person (`opiekun_telefon`, `kontakt_awaryjny`, `emergency_contact_phone`, `polecajacy_email`)
is treated the same. **A name that nobody can guess stays hers**: in `telefon2` with the phone of her mother, the
mother's rows are offered as hers. Look at the rows before the answer "to jej dane".

Four more places are named the same way, with the number of rows, and no answer makes them hers. A column is called
`searched` only when all of this was looked for in it:

- `same_value`: a value of her own row that a second person of that table has too, the e-mail of a family. The rows of
  the other person are left out: his own, and those a key gives to him;
- `same_name`: her first and last name together, as the whole value of a column. The rows of a namesake are left out;
  under the order of anybody else the place is named, because he may have bought for her.
  A name inside a longer text is not looked for;
- `in_list`: her number in an array of numbers (`candidate_ids bigint[]`) whose name speaks of people or of no other
  table. An array inside JSON is not compared with her number;
- `set_aside`: her number in a column that `notPerson` puts aside, where a column beside it (`author_kind`) says that
  the number is of a person. So `notPerson` for the numbers of employees does not hide her own messages.

Left out everywhere: her own rows, also those that a key gives to her over any number of tables and that no step reaches,
such as an invoice under an order that a rule keeps.

When a column of her rows always holds her own address, one line says so:

```yaml
tables:
  zamowienia: { personContact: [email_kontaktowy] }
```

Of all these at most 20 different ones are looked for; the result says how many were left. One that two other people
have too is the address of the shop: it is not looked for, and that is said (`shopWide`).
Text in other schemas is searched when this role may read it, and only named: the plan never reaches there.
Nobody can look into files (`bytea`), an index for searching or a table without rights. They are named once, until
a person has said that they hold nobody's data (`notSearched`, or `unrelatedTables` for another schema). The
search comes before the transaction that deletes, table by table, so nobody waits longer than one query takes.
`connection.searchTimeoutMs` (30 s) is one limit for the whole search of one run: finding out which of her values
nobody else has, the tables of every schema, whose the rows found there are, and a second look inside the
transaction when her own rows changed or a person called rows hers (not when a stranger's row came, see
[Known limitations](#known-limitations)). Making the plan is not part of it. A dry run and the
deletion after it are two runs. One query never takes longer than `connection.statementTimeoutMs`. A table the search
did not finish in time is listed as `not_searched` with `why: time`, and for nothing else, and keeps the
request open; if the time ends before her values are known, that is every table. A short number is looked for too, except where the name says that it is something else: an amount, a
state, an order of things, the key of a table that exists (`post_id` where there is `wp_posts`). Where her value is found, the request stays open
and the plan names the column and the rows (`guess`). Nobody else is asked about it.
**An empty table asks nothing.** A table that only its name or its columns speak for, and that has no row, is named
(`empty`, "Puste: ...") and keeps nothing open. The server has to say so to a role that would see every row: not with row
level security, without the full right to read, for a table on another server, for the parent of partitions or of
tables that inherit, or when the look ran out of time. It is asked again inside the transaction of the real run
and of the copy; with a row in it the question is back.

**A number can be chance.** She is customer 2 and a currency has 2 decimals. A whole number of at most three digits
that equals hers is named in one line and in `byChance`, and keeps nothing open, when the name of the column says
that it counts something (`decimals`, `precision`, `scale`) or is a flag (`recyclable`, `is_gift`) in a column that
holds only 0 and 1, and when the table holds nothing personal, no row of hers and no key that leads to a person over
any number of tables. Every name that the program does not know (`polecajacy`, `patron`, `ref`) stays a question.
One line settles a
column for good, for numbers only; her other values are still looked for there. A table marked in
`unrelatedTables` or `exclude` is not searched:

```yaml
tables:
  stock: { notPerson: [{ column: shelf, reason: 'a number of a shelf' }] }
  photos: { notSearched: [{ column: content, reason: 'pictures of goods' }] }
```

Tables nobody can search, such as other schemas, stay open until somebody decided. That decision counts only
while the table has the same columns:

```yaml
unrelatedTables:
  crm.staff: { reason: 'employees of another company', columns: [id, pesel] }
```

Rows found by a value that two people share stop the run. Rows whose value differs only by letter case are
named and keep the request open.

### Which databases

`delete --apply` runs only where this was written for. Elsewhere it refuses with the reason and changes
nothing; the dry run still shows the plan.

| Database                                                                                                                  | `delete`                     | `--mode anonymize` |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------ |
| One table of people, rows with a key to them, records below those rows                                                    | yes                          | yes                |
| Staff and customers in one table                                                                                          | yes, with questions          | yes                |
| Organisations and their people that point at each other (`users.tenant_id`, `tenants.owner_id`), composite keys to people | no, said before any question | yes                |
| Partitioned tables, also with triggers                                                                                    | yes                          | yes                |
| Tables that inherit from a planned one (`INHERITS`) and hold rows of the person                                           | no                           | no                 |
| Two tables that point at each other through keys that may not be empty                                                    | no                           | yes                |
| PostgreSQL older than 13                                                                                                  | no                           | not tested         |

The whole test suite has run on PostgreSQL 14, 15, 16, 17 and 18, and on 17 compiled to WebAssembly. Run
`tools/postgres-proof/run.mjs` against your own server before you trust a deletion there.

## delete, step by step

**Connect as the owner of the database, not as its administrator.** The owner may do all a deletion needs. An
administrator (`postgres`) may also start programs on the server, so any function that puts a text together at
run time could leave the transaction, and the deletion is refused until a person has read each of them.

Everything below happens in one `READ COMMITTED` transaction. First the engine locks the row of the
person (`SELECT … FOR UPDATE`, so the role needs the right to update that table). The key must name
**exactly one row**. Nobody, or more than one person, stops the run before any change, and a dry run
says the same. The CLI then exits with code 5. So does a run during which somebody changed the tables (a
migration): the schema, with the text of everything that runs by itself (functions, operators, defaults, checks,
indexes), is compared before the catalog is read, after the lock, right before the first change and before
COMMIT. A function replaced in the milliseconds between that look and the change is not seen: nothing can lock
it. A second operator waits for the lock and then finds nobody.

1. **Retain.** For each retained table, a single `UPDATE` sets every column that links a row to the
   subject to the configured `reference`, using `CASE`, so links to other people stay intact. The
   same statement anonymizes the listed columns. This runs **first**, so an
   `ON DELETE CASCADE` can't remove retained rows.
2. **Detach.** Rows that stay but reference rows that go have that link set to `NULL` (or to
   `placeholder`), whatever `ON DELETE` says, so no cascade reaches them. Examples are a colleague's
   `manager_id` and the order number in a kept invoice line. A link that may not be empty
   keeps the row it needs, and the request stays open. Rows below a retained row stay with it (`kept_with_parent`).
3. **Delete.** Rows are deleted children-first, and the subject row is deleted last.

A kept record loses the link to the person, and to another row only when that row goes: the receipts of a card that she
shares with her husband keep it. `changed` in the step says how many of the kept rows are written.

In `anonymize` mode, step 3 becomes in-place anonymization of PII columns:

- Nullable columns are set to `NULL`.
- Other columns get typed random placeholders such as `anon_<hex>`, `0.0.0.0` or `1900-01-01`.
  These are random, not deterministic, so the change is irreversible.
- A CHECK constraint, a unique index or a domain may refuse `NULL` or the placeholder. The engine tries
  the new rows in a `SELECT` first, also in a dry run, and takes another value or leaves that one column
  as it is. It is then named under `skipped` and keeps the request open.
- Primary keys, foreign key columns, and columns referenced without `ON UPDATE CASCADE` are left
  alone and listed under `skipped`.

Any database error rolls back the whole transaction. A second `delete` finds nobody and changes
nothing.

## What a look may start

A dry run, a search, a question and a copy only read. Reading can still start functions of your database. The rule:
a function that is neither built in nor part of a harmless extension, and that nobody accepted with its text, is not
started where that can be avoided. Being built in is not enough where we try a value, because some built-in functions
run a query that they get as text. What cannot be avoided is named before the first table is read, and the result
does not say "nothing was changed" then. It says that reading may have started them (`mayRun`), because nobody can tell
from here whether the server did. What a value was tried against is in `ran`.

| What we send                                                                                         | What of yours it could start                                                                                                   | What we do                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A placeholder tried against a `CHECK`, a domain or a unique index (`--mode anonymize`, kept records) | The functions of the `CHECK` and of the domain, and whatever a built-in function runs that gets a text, such as `query_to_xml` | Tried only where every function, operator and type in the rule is on our short list of those that compute and do nothing else: comparing, lengths, parts of texts, regular expressions, numbers, dates, arrays, JSON. Anything else, built in or not, is not tried until somebody accepted it. The plan names the column, the rule, what is unknown in it and the line to write |
| The key of the person, ids of rows                                                                   | The checks of a domain, if the value is turned into it                                                                         | Avoided: the value gets the type under the domain                                                                                                                                                                                                                                                                                                                               |
| Every `SELECT` on a table                                                                            | Policies of row level security, also through a view they read                                                                  | Cannot be avoided. Named first, also a built-in function that is not on that list                                                                                                                                                                                                                                                                                               |
| A column as text, and the copy itself                                                                | A function behind a cast; a generated column that is not stored                                                                | Cannot be avoided. Named first                                                                                                                                                                                                                                                                                                                                                  |
| Comparisons and built-in functions in our statements                                                 | An operator with the same sign, or a function with the same name, where your types fit better                                  | Cannot be excluded. Named first, also when it may not run in the end                                                                                                                                                                                                                                                                                                            |
| Catalog queries                                                                                      | Nothing: the server writes out texts without running them                                                                      |                                                                                                                                                                                                                                                                                                                                                                                 |
| None                                                                                                 | Triggers, rules, defaults, checks in other columns, views, expression indexes                                                  | Not started by reading. We never read a view, and a materialized view only as it is stored                                                                                                                                                                                                                                                                                      |

A rule that was not tried can be accepted as a whole after somebody read it: `trigger-function:rule <table>.<name>#<mark>`
in `retentionApprovals`. The mark stands for the text of the rule, so another text asks again. A function of yours whose
name stands in that text has a line of its own.

Whether a unique index takes two placeholders is asked with the operator of that index and the type under a domain,
never with `=` alone: that could be an operator of yours. A `to_char`, `concat` or `format` prints a value with the
output function of its type, so it is tried only where all types of the rule are built in.

Where something in the database can leave the transaction (`dblink`, a foreign server, a program), reading does not
begin at all while one of the functions that could use it is not accepted.

Open, because neither our code nor the documentation of PostgreSQL settles it: output and comparison functions of a
data type that an unknown library brings. Such a library counts as a way out of the transaction, so the run stops
there until a person accepted it.

## The last word

`request.decision` is `closable`, and the exit code 0, when the program has nothing left to do. What it cannot say stands
beside it in `request.beforeClosing`: `texts`, columns nobody read for her name, and `left`, places that stay because
somebody answered `leave` or `not-hers`. The printed verdict is "Wniosek można zamknąć" only when both are empty.
Otherwise it says that the program is done, and the lines directly below it name what a person looks at first.

## What an approval settles

`retentionApprovals` hold for every case, so they settle only what is the same for every person: that a table is kept,
what a trigger does. They never settle a fact of one run: the
search had no time, no right to read, or failed, or her own value was found in a row. They never settle an unchecked
part of a table of the plan either, and the people themselves are one. Such a place has its own next step
(`check_unsearched`).

A table can have a part on another server: a foreign table that is one of its partitions or inherits from it. A
statement about the whole table would go there too. So the program does not read, copy or change such a table as a
whole. Its partitions in your database are tables of their own in the plan, and the foreign part is a place to say
something about, like any table on another server. A table with a foreign heir is not read either, also not its own rows:
it is named as such a place, and where a key of it with `ON DELETE CASCADE` leads to the person, the deletion is refused.

"It stays, because ..." does not say that nobody is in there. So an approval closes no table that the program can never
search: files (`bytea`, large objects), an index of words, a table on another server. There are two ways. Say it once about the table,
with the day and the role; the report of every case shows it, and it ends when the columns change, or the place a
table on another server leads to. That place is the `source`: the name of the server and a mark of the options that are
known to name a place, such as host, port, database and table. Of any other option only the name is in the mark, never
the value, because it may be a password; so a change of such a value is not noticed:

```yaml
unrelatedTables:
  partner_prices:
    {
      reason: 'prices only',
      on: '2026-12-20',
      by: właściciel sklepu,
      source: 'partner#1f0c5a7be2d94c36',
      columns: [id, price],
    }
tables:
  products:
    {
      notSearched:
        [{ column: photo, reason: 'pictures of goods', on: '2026-12-20', by: właściciel sklepu }],
    }
```

Or a person looks for the one case, as below, and says how in a sentence.

Give the search more time before the deletion. Afterwards her address is gone from the database, and no further run can
look for it. What is left then is a person who looks, for this one report:

```yaml
# sprawa.yaml, for: stonekeep request-status raport.json --decisions sprawa.yaml
version: 1
confirmations:
  - report: 'the id of the report'
    connector: postgres
    resource: dziennik
    confirmedBy: właściciel sklepu # a role, no name
    confirmedOn: '2026-12-20'
    evidence: 'searched in a copy of the table, case RODO-2026-014'
```

The result says then that a person checked the place and not the program.

## What the codes give away

The code of a plan, the code for `--finish-earlier-erasure` and the note of an interrupted run hold keyed marks of the
person. The key is made from the password of the database with scrypt (128 MB and a good part of a second) and what the
server says about itself. Whoever has a code but not the password cannot test whose it is, also with a list of e-mails
or numbers, and trying passwords against a code is slow. Without a password (a local socket, `trust`) the mark in the
plan rests on what the server says about itself, which is no secret: do not hand out plan codes of such a database.

## Retention rules

With `retention: { rules: reguly.yaml }` the engine calculates the retention plan itself, inside the
transaction: with today's date, the live structure and the rows it counted. Give the facts about this
person's records with `--retention-facts fakty.yaml` (the files of `stonekeep retention plan`). A rule that
still needs rows of a table the run would change stops it, names the rule and the table, and exits with
code 5. Rules without facts stop it too. Rules for tables without rows of this person do not matter.

`--override-retention "Decyzja administratora, sprawa RODO-2026-014"` runs once against the rules. The reason is
required and is kept in the report, with the rules that were overridden; write no personal data in it.

## What a deletion may touch

The plan covers one schema. The database can do more on its own, so the engine reads foreign keys,
triggers, rules, materialized views and row level security from `pg_catalog`, in every schema.

**Refused before the start**, also shown in the dry run (`refusals`, exit code 5):

- `ON DELETE CASCADE` into a table of another schema, into a table with `exclude: true`, or into any
  other table outside the plan, when this person has rows there or nobody can count them. Move or keep
  those rows first, or change the foreign key. `exclude` alone never protected them: up to 0.9.0 the
  database deleted them.

- A table that inherits from a planned one (`INHERITS`) and holds rows of this person.
- Rows of another schema that point at rows of the plan with a link that may not be empty.
- Functions that can leave the transaction, where something installed lets them: `dblink`, a foreign data
  wrapper, any extension with code in C that is not known to stay inside, an untrusted language, or a role
  that may start programs (`COPY … TO PROGRAM`; an administrator always may). A rollback does not bring back
  what they did. How they are reached does not matter: a trigger, an operator, a cast, a default, a generated
  column, a check or an index may run them at any change of a row. So every function of the database is looked
  at, and one is refused when it names such a way out or runs a text put together at run time. A constant text
  with only `%I` and `%L` filled in, like the common audit trigger, is an ordinary statement; `%s`, `||` and a
  variable are not. The refusal lists all of them once. A person may accept each by name after reading it:
  `retentionApprovals` with `resource: 'trigger-function:<name>#<mark>'`. The refusal prints the whole line. The
  mark stands for the definition that was read: text, language, arguments, owner, `SECURITY DEFINER`, settings,
  and the functions it calls. It stands for the way to it as well: from the people and every table their keys lead
  to, through triggers, rules, defaults, checks, domains, computed columns, indexes and policies, the functions
  between, and the tables and views they read or write. So it asks again when something else can reach the
  function, and stays quiet when a change lies beside that way. What stands in the data is not part of it. Every
  run names the accepted functions. A changed one is refused again, with the new line. It is the same after a
  dump and a restore. Where a text is put together at run time or the code is a library in C, nobody can follow
  the calls: the refusal says so, and only `reviewBy` helps.
- A large object (a file in the database) that a row of the person names and a row that stays names too, when a
  trigger or rule runs on these tables; without one nothing touches the object, and it stays. No acceptance
  lifts that.
- A table in a publication that publishes deletions but has no replica identity: the server would refuse.

**Rolled back before COMMIT** (exit code 5): fewer rows gone than planned (a trigger that only marks them as
deleted, or a row that changed hands meanwhile), and anything a trigger changed beside rows: `TRUNCATE`, DDL,
large objects. The server counts those in its own tables. Only large objects that rows of the person name, and
no other row, may go, whole; where the role cannot open them, nobody can tell, and it is a rollback. Also: the plan fixes which rows go and which change, by primary
key. The engine runs deferred triggers, asks the server how many rows this transaction deleted, changed
and added in every table (`pg_stat_xact_all_tables`) and compares that with the plan. One row more ends
in a rollback that names the table and both numbers. There is no switch that turns this off. The dry run
stays read-only: it computes cascades and links, but it does not run triggers, it only names them. If a
trigger writes into a table and that is acceptable, a person can say so for that one table, by its exact
name. Rows a trigger **deletes** are never accepted:

```yaml
retentionApprovals:
  - connector: postgres
    resource: 'trigger-table:audit.logged_actions' # schema.table, or only the table in your schema
    reference: 'ROPA: change log, kept 30 days'
    approvedBy: właściciel sklepu
    approvedOn: '2026-12-16'
    reviewBy: '2027-12-16'
```

This allows rows to be added or updated there. It never allows rows to be deleted there.

A trigger that calls `NOTIFY` is named as such. Another program listens, and what it does after COMMIT is not
seen from here and cannot be undone: find out who listens before you approve it.

**A row that stays keeps every column the plan does not change**: the order of somebody else that only loses
its link to her, a kept record, her own row whose personal columns are cleared. A difference ends in a
rollback that names table, columns and trigger. Generated columns, `tsvector` and "last changed" columns may
follow. A column that a trigger fills from others, such as a text for searching, is accepted by name:

```yaml
retentionApprovals:
  - connector: postgres
    resource: 'derived-column:customers.search_text'
    reference: 'filled by the trigger fill_search from name and e-mail'
    approvedBy: właściciel sklepu
    approvedOn: '2026-12-20'
```

It covers rows of other people whose link is cut as well; the stop says how many. After the run her values
are looked for in that column, and one hit ends in a rollback all the same.

**Done, but the request stays open** until a person checks and approves the name in
`retentionApprovals` (`sideEffects`):

| What                                                                         | Name to approve                   |
| ---------------------------------------------------------------------------- | --------------------------------- |
| A trigger or rule on a table that changes. It may copy data or change others | `trigger:<table>.<name>`          |
| A table a trigger wrote into, accepted as above                              | `trigger-table:<table>`           |
| A column a trigger filled, accepted as above                                 | `derived-column:<table>.<column>` |
| A logical replication slot: its reader still gets the deleted rows           | `replication-slot:<name>`         |
| A publication that does not pass on the deletion: subscribers keep the rows  | `publication:<name>.<table>`      |
| A table outside the plan whose link is only cleared (`SET NULL`)             | `<schema.table>`                  |
| A table outside the plan that stays linked to the person                     | `<schema.table>`                  |
| A materialized view over a changed table, until it is refreshed              | `<schema.view>`                   |
| A table with row level security that applies to this role                    | `<table>`                         |
| A table or columns this role has no rights to                                | `<table>`                         |

**What it cannot see:** what an accepted function does elsewhere, what a program does that is woken by `NOTIFY`,
replicas, the archived log and backups. After a restore of a copy made before the deletion she is back: delete her again
before anybody uses the database, because the counter of numbers went back too and a new customer may get hers. The
program keeps no list of such people yet. It also cannot tell that a table without a
foreign key and without personal-data column names (an old JSON change log, for example) already
holds copies from before this run, unless her e-mail, phone or number is in them. Nor does it see a person who is
only mentioned inside a longer text by name or by a street address. A short number in a text column
beside words, and one in a column called like an amount, are not found either. A login or a uuid that some person of
the table of people has is no such word: a column that holds ids, logins and uuids of people is still read for her id. Run as a role that sees every table, and check those places by hand.
The server must count changes (`track_counts`, on by default); otherwise the run is refused.

## export

The plan comes first: what goes in, what is left out and why. Then one of three things happens:

| Exit code | Meaning                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------ |
| 0         | The copy is complete, as far as the config reaches.                                              |
| 4         | The file is there, but rows of the person may be missing. The screen and the manifest say where. |
| 5         | No file: a question is open.                                                                     |

**Rows of hers in which a column also names somebody else**, such as an order with `polecony_id`, are a
question once for each column: keep them or leave them out. A row of hers that only hangs below a row of
somebody else, such as her reply to his ticket, is in the copy without a question; `alsoOthers` and the
manifest name it, to be read before the copy is given out. A copy for one person may harm another (Art. 15(4)), and
without the rows it is narrower. The question names what hangs below them. In the terminal, Enter means
"not yet": no file. That is a decision of the controller; the program gives no legal advice.
Lines below such a row follow it. The same question is asked about rows below hers in which the column of
the person is empty.

```yaml
tables:
  orders:
    { copyRows: [{ column: polecony_id, action: leave_out, reason: 'names the other person' }] }
```

`keep`: the rows are in the copy and `alsoOthers` names them. `leave_out`: the manifest lists them under
`leftOut`, and the person should be told that something was left out. The copy then counts as complete,
because nothing is open any more.

**Rows of somebody else** are never in the copy and do not make it incomplete: a comment with his number
under her post, an order she only packed. They are listed in `uncovered` with `settled`.

**Rows in which she is only named** (`wpisy.autor_id`, with nobody else in the row) are not in the copy, and
the copy is not complete until somebody says whose they are: `copyRows` with `leave_out` (not hers) or
`keep`. Enter is no answer. That such rows stay in a deletion (`owner: []`) says nothing about a copy.

**What the plan showed is what the file holds.** When other rows or other warnings belong to the copy by the
time it is written, there is no file (exit code 5).

**Places without a link** are searched as before a deletion. Found there: the copy is incomplete (code 4)
until somebody says whose the rows are, in the terminal or with `--place`.

The export reads inside a `REPEATABLE READ READ ONLY` transaction, so it's a consistent snapshot.
The ZIP contains:

- `data/<table>.json`: `{ table, columns, rows }`, with lossless types. Booleans, integers and JSON
  are native; other values are Postgres text.
- `data/<table>.csv`: RFC 4180. Cells starting with `= + - @` are prefixed with `'` to block
  spreadsheet formula injection.
- `manifest.json`: generator, timestamp, row counts, `complete`, `missing` and `leftOut`, and the size and
  SHA-256 of every data file.
- `SHA256SUMS`: lists every file, including `manifest.json`. Check it with `sha256sum -c SHA256SUMS`.

The file is written atomically with mode `0600`. The result reports the SHA-256 of the ZIP itself.

## mask (production → staging)

1. **Safety checks.**
   - The secret must be at least 16 characters.
   - The source and target URLs must differ, and so must their server identities (database name,
     port and server start time).
   - The target schema must contain every source table and column.
   - A target that isn't empty is refused unless you pass `--truncate`.
2. **Planning.** Each PII column gets a strategy based on its type and the rule that flagged it, or
   on `mask.columns`. Strategies spread across foreign keys, so both ends of a relation always use
   the same strategy.
3. **Copy.** The source is read as one `REPEATABLE READ READ ONLY` snapshot through a cursor. Rows
   are written into a single target transaction with parents first:
   - Rows are inserted in batches with bound parameters.
   - `OVERRIDING SYSTEM VALUE` keeps identity values.
   - Self-references are filled in afterwards.
   - Sequences are reset at the end.

Strategies: `email` (`first.last.<hash>@example.com`), `phone` (`+1555…`), `first-name`,
`last-name`, `full-name`, `username`, `ip` (`10.x.y.z`, or `fd00::/8` for IPv6), `street`, `city`,
`zip`, `geo`, `date`, `number` (keeps the digit count), `uuid`, `token`, `json-empty`, `null`,
`keep`. Generated values are truncated to the column's length.

Faker is seeded with `HMAC-SHA256(secret, strategy ‖ value)`. Without the secret, a fake value
can't be linked back to the real one. With the secret, masking is repeatable, so two runs produce
identical staging data.

## Known limitations

- **A row written after its table was searched is not found.** The search reads table by table before the transaction
  that deletes. `newsletter` has rows and is read; the shop then writes her address there; the deletion commits. The
  report says "nie ma tu tej osoby" of that table and her address is in it. Only a table that was empty, and one with
  rows a person called hers, is read again inside the transaction. The same row could come a second after COMMIT, and
  no search sees that one either, so the engine does not hold every table for it. What it does: the report has the time
  (`searchedAt`), and `delete`, `request-status` and the client report say it. Stop imports and forms for the run, or
  look for her address once more afterwards; the program cannot, because her row is gone.
- A row that a foreign key gives to the person is hers also when another column WITHOUT a key names another person
  (`darowizny.klient_id` is hers, `darowizny.klient_polecajacy_id` is the customer who recommended her): it is in the
  plan and is deleted without a question about the other person. Declare that key, in the database or in
  `tables.darowizny.foreignKeys`, and the row becomes a question.
- Her number with letters is compared without regard to case as the server lowers it. Under a locale that lowers only
  ASCII letters, `ŁÓ12` is not found as `łó12`.
- With about a million people, a large table of text without a key to them may not be searched within
  `connection.searchTimeoutMs`: whose number each found value also is needs all the people read for every found row,
  because PostgreSQL does not hash a set that does not fit `work_mem`. The run says which table was not searched, and
  the request stays open. With tens of thousands of people such a table takes seconds.
- A column whose name is no regular singular of another table (`dziecko_id` beside `dzieci`, `person_id` beside
  `people`, `child_id`, `gosc_id`, `prac_id`) is not known to point at that table. Where it holds her number, the
  question is the plain one, and it warns: "to może być numer kogoś lub czegoś innego. Zajrzyj do wiersza, zanim
  odpowiesz." No list of words and no look into the other table.
- Her number with letters that is shorter than six characters (`N-70`, `AB12`) is compared whole in a column the lists
  of names compare with her column (`nr_klienta`, `klient_nr`), and only when her column has a known name and nobody
  else has the value. Inside a longer text, or under a name no list knows, it is not looked for.
- Two answers about two columns of one table ("nie jej: zostają" about `autor_id`, then "jej: usuń" about
  `dotyczy_id`): for a row under both, the later answer holds, without a sentence that says so.
- A shared second number under a name the lists do not know (`xyz_id` of two accounts of one customer) is not asked
  about: it cannot be told from a group column cheaply.
- A dialog answer "hers" about a column that becomes a key (`utworzyl_id`) plans her category like any row a key
  gives her: where a row below it stays or goes only by an answer for this request, the category is kept ("wiersze
  tej osoby zostają, bo potrzebują ich inne") and the request stays open, while the same answers with `--place` delete
  it. The dialog is the more cautious of the two, and the next run finishes it.
- Two answers of one dialog that contradict each other about a table ("wiersze zostają" and then "to jej dane: usuń"
  about another column of it) are named ("te dwie odpowiedzi przeczą sobie"), the rows stay and the request stays
  open. Answers given in different runs, or in the config by hand, are not compared.
- A run that waits for answers names every table of another schema with a foreign key to a table of the plan or
  to a table that an open question about a place is about ("może wskazywać wiersze tej osoby. Ten przebieg czeka
  na odpowiedzi i tam nie zajrzał"). It reads no row there, so an empty table and one with rows of other people
  only are named as well; the plan after the answers counts. Tables one key further (a key to such a table) are
  not named.
- The contact of another person in a row of nobody is recognised in columns called like an e-mail or a phone, as the
  same text without regard to case: a phone written another way, or an address inside a longer text, is not.
- "Also the number of another person" is checked in the table of people of the config only. A second table of people
  (`users` beside `klienci`) is not asked, so a question can leave out that the value is a number there too.
- Whether a column of the table of people numbers people is read from at most 5000 of its rows, and with fewer than
  20 filled values the name of the column decides. A second number under a name no list knows is then not compared
  in a small shop, nor where a few of its values repeat; the plan says which numbers were looked for ("Szukano e-maila, telefonu i numerów tej osoby").
- A column of the people that every person has another value in and that is no number (`punkty`) is compared like a
  second number where no list knows its name: one more question apart ("ma tę samą wartość, co u tej osoby kolumna
  punkty"), answered with `=side-not-hers:punkty`.
- A trigger that is accepted for a table (`trigger-table:historia`) may copy her whole old row there in this very run.
  The report no longer says that nothing of hers is there, but it does not look into the added rows: look yourself.
  The tables a trigger writes to are read from its text; a statement put together at run time names none.
- A number of hers inside JSON, or in an array called like another table (`tag_ids`), is not looked for.

From a trial on ten databases the authors had not seen, in the words of a user; not solved in this version:

- The lines of an order that stays only because a kept invoice needs it are deleted: put `retain` on them as well.
- Rows with several kinds of things (`model_type`) are never deleted, not even those of the kind that is she. The plan
  counts the kinds; her rows among them are deleted by hand.
- Her data in somebody else's row (`audit_log.old_data`, a mail to several people) have no answer of their own. "To jej
  dane" deletes the whole row and "to nie jej dane" is untrue. Choose neither: correct the row by hand and confirm it.
- The list of free texts to read ("Przejrzyj sam") goes by the names of columns. `special_requests` is not in it.
- Where her own row has to stay, the plan does not say which column of another table needs it, nor that comments and
  tasks still point at her. `--mode anonymize` shows it.
- `retain` holds for a whole table. Invoices older than the period, or cancelled visits, are deleted in a run of their
  own, with that table as `subject`.
- `erase` under a parent that is kept, and `anonymize` of a table with `owner: []`, do nothing. The plan names the table
  that is put aside, not the line without effect.
- Handing projects over to another person is refused, also when it is meant: do it by hand before the deletion.
- `--place table.column=hers` for a place the plan does not list is not answered with a remark.
- A key from a text column to a number (`activity_log.actor_id` to `users.id`) ends with the error 42883 of the server.
- A column that names a file in a storage (`file_key`) is deleted with its row; the file is not, and nothing says so.
- `setup` writes nothing without a terminal, and prints the proposal only.
- A key to a course, a campaign or a lesson can be taken for one to another person ("dotyczy też innych osób"): more
  questions than needed, and a warning after the run that is not true.
- "Tych wierszy nie da się usunąć" can be said before the next answer makes it possible. The last plan counts.
- The sentence about entries under a similar key speaks of the consent ledger also for another table.
- After a key is added, a plan can still advise to add one, and "to jej dane, usuń" for a table with `retain` keeps and
  clears.
- A cleared person can still count as active in a view of the application: the program writes a stand-in address where
  the column may not be empty, and does not change the state of the account.
- "Ma też inna osoba" does not say which row. It may be an older account of the same person.
- One schema (in MySQL: one database, in SQLite: one file) per config. `mask` and `breach` work only with
  PostgreSQL. What is different on MySQL and MariaDB: [mysql.md](mysql.md) (PL).
- An SQLite file is changed by `delete --apply` on Linux and Windows only, and its bytes are not erased:
  [sqlite.md](sqlite.md). SQL Server, Snowflake and BigQuery are not connected
  to at all; only their schema files are read by the scan ([sqlserver.md](sqlserver.md)).
- On MySQL and MariaDB a table the login has no right to is not shown by the server at all, nor its foreign keys:
  the program cannot name it, also where its rows point at hers. A run without the rights to the whole database is
  refused before the first change (`no_proof`).
- Foreign-key cycles between different tables aren't supported for masking. Self-references are
  supported.
- Rules read names, not contents. Free text is cleared or masked when its name says so (`notes`,
  `uwagi`) and the table is about people; otherwise it is only listed as staying.
- CHECK constraints of the target are not tried before masking: the copy fails and is rolled back, and the
  message names the constraint and the columns that were masked only to be safe.
- An export holds one subject's rows in memory.
