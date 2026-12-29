# What Stonekeep does NOT do

Stonekeep helps you find, map and govern personal data. It is a tool for the people responsible for
compliance, not a replacement for them.

- **It does not guarantee compliance** with GDPR, national implementing acts (for example in Poland,
  Romania or Hungary), CCPA or any other law. Classification is heuristic and needs human review.
- **It does not give legal advice.** Fines, deadlines and legal bases quoted anywhere must be
  checked against the official text of the law or with your DPO.
- **It does not read data values.** `scan` and `check` read schema definitions only. Nobody can tell from
  the name what free text holds, so `notes` or `uwagi` in a table about people are listed under "look
  yourself" and not as found.
- **It does not find every field.** In an independent synthetic exam it missed more than one personal
  field in four, and about one in nine was neither found nor listed under "look yourself". Single words
  that need their context, money, health in everyday words and device identifiers are the weakest. How
  it does on real projects is not measured. See
  [`packages/core/eval/README.md`](../core/eval/README.md).
- **It does not read every kind of schema.** Rails, Hibernate,
  Liquibase, Entity Framework, Sequelize, Knex, MikroORM, GraphQL, Protocol
  Buffers and NestJS classes with `@Schema()` are named as "not checked" and not read. SQL inside functions is
  named as well.
- **The newer readers were checked on invented files only.** T-SQL scripts of SQL Server, SQLite dumps, Snowflake
  and BigQuery DDL (fields of a STRUCT as `column.field`), dbt properties files, Mongoose schemas in files that
  name `mongoose` themselves, MongoDB `$jsonSchema` validators and composite types of Prisma are read. Each kind has
  a development set and a held-out set of invented files; no real project and no server took part. Not read: a
  Mongoose schema put together from other files, from plugins or from variables (named with file and line), `.js`
  files outside schema folders, columns of dbt that no properties file describes. The page `podglad.html` reads
  none of these kinds. Numbers: [bazy.md](bazy.md) (PL).
- **It changes an SQLite file only on Linux and Windows, and it deletes nothing in MongoDB.** On SQLite
  `delete --apply` was checked on those two systems and is refused on every other, macOS included; it does not
  erase the bytes of deleted rows from the file, which takes `VACUUM` and a checkpoint that a person runs
  ([sqlite.md](sqlite.md)). `stonekeep mongo` reads collections, field names and one person's
  documents through the driver the user installs. It was **checked on one real server, MongoDB 8.3.18**
  (2026-12-27, drivers 8.0.0, 7.10.1 and 6.22.0), and not on other server versions, a replica set of several
  members, failover, sharding, `mongodb+srv` or Atlas. It has no deletion, and nothing for sharded clusters,
  change streams, GridFS, field-level encryption or collations. No request can be closed through it, which is
  a decision and not a missing test ([mongodb.md](mongodb.md)).
- **It does not connect to SQL Server, Snowflake or BigQuery.** Only their schema files are read. The plan for
  SQL Server and its size: [sqlserver.md](sqlserver.md). Oracle, DynamoDB, Redshift and others: nothing.
- **It does not run a migration to see what it does.** Laravel migrations are read as text. A table or
  column whose name is made at run time (a prefix from the configuration, a loop over names), a macro
  or a package method on the Blueprint, a method that comes from a trait or a parent class, SQL put
  together from variables, and a removal under a condition are named under "not checked" with file and
  line, and the columns behind them are missing from the map. `down()` is not read. Another connection
  (`Schema::connection`) and a table prefix are not told apart. `constrained()` without a table gets the
  English plural that Laravel would take, and `foreignIdFor` without a column the name Laravel would
  take; the model is not read, and the second is said.
- **It reads schemas written in Python as text, and only what the file itself says.** Models of Django,
  classes of SQLAlchemy (with `Column`, with `Mapped`, through Flask-SQLAlchemy, `Table(…)` of Core), tables
  of SQLModel and the migrations of Django and Alembic are read with a parser of our own; no Python is run.
  A table that a model defines is taken from the model and its migrations are not replayed; migrations
  give the tables no model was read for. Named under "not checked" and not read: `RunSQL`, `RunPython` and
  `SeparateDatabaseAndState` of Django, `op.execute` of Alembic, an Alembic change whose table or column is
  not written as a text, a model or a table whose name is made at run time, a migration whose operations
  are not in the list `operations` or the function `upgrade`, a statement the parser did not understand.
  Not read and not named: the columns of a parent model that comes from a package (`AbstractUser`: its
  `email` and names are missing from the table), the table Django makes for a `ManyToManyField`, an app
  label other than the name of the folder (`Meta.app_label`, `AppConfig.label`), `AlterField` (the type
  stays as first written), column names from a `naming_convention`, imperative mapping
  (`map_imperatively`), and two heads of Alembic (`down_revision` is followed, a merge is not understood).
  A field class of your own is listed as a text when its name ends in `Field`; under another name it is
  not listed. The database commands treat these fields as they treat those of Doctrine, below.
- **It reads Doctrine entities from attributes, annotations and XML mappings.** A mapping in YAML, a
  mapping written as PHP code (`loadMetadata`), an XML mapping with a DOCTYPE or an entity of its own,
  overrides of the columns of a parent (`attribute-overrides`) and documents of MongoDB ODM are named
  under "not checked" and not read. So are a parent class, a trait and an embedded class that
  come from a package, which is the usual case in Sylius (`class Customer extends BaseCustomer`):
  their columns are missing from the entity, and appear only if a migration of the
  project creates them. The naming strategy is not read: a column whose name the mapping does not say
  is listed by its property, and the column of an embedded class gets the prefix Doctrine takes by
  default. The join table of a many-to-many relation is not listed. With single table inheritance the
  columns of a child class are listed under the child. Whether a column may be empty is not recorded,
  for no kind of schema.
- **It reads Drizzle from the text of the schema files.** Only files that import `drizzle-orm/*-core`
  themselves are read; a table made with a `pgTable` that comes from another module is named under "not
  checked". So are a table whose name is made at run time, a table whose columns come from a variable or
  a function no read file defines, columns spread from a package, a column given by a variable (it is
  listed under its key) and views. A table made by `pgTableCreator` is listed under the name as written
  and the place is named, because the function changes the real name. A column is listed under its key in the
  code (`fullName`), with the name of the column beside it (`full_name`). The option `casing` of the
  Drizzle configuration is not read: for a column without a name no column name is recorded. Relations
  (`relations()`) and indexes are not columns and are not listed.
- **The commands of the database do not use a field known from a Doctrine entity, a Drizzle table or a
  model written in Python alone.** The same holds for Drizzle and for Django, SQLAlchemy and SQLModel as
  for Doctrine below.
- **The commands of the database do not use a field known from a Doctrine entity alone.** `delete`,
  `anonymize`, `export` and `mask` match the fields of SQL, Prisma and TypeORM to the columns of the
  database. A field that only an entity gives (a project without migrations and without a dump, or a
  column no migration made yet) is not matched: its column is judged by the rules alone, by its name in
  the database, so a column that is personal data only by its comment or by a decision in the map may
  be left out. The commands print a warning that names such fields. Commit the migrations or a schema
  dump and the map gets the columns of the database.
- **It does not tell apart tables of the same name.** The data map has one entry per table and field. Two
  projects in one repository, or two schemas of one database (`auth.users`, `app.users`), share the
  entry `users.email`: accepting the field for one accepts it for the other. No field is lost, and a
  warning names the files. Scan each project folder on its own; for two schemas there is no way round
  it yet.
- **It does not prove what was sent.** `flows` reads TypeScript, JavaScript, PHP and Python code and shows possible
  paths of personal data to logs, AI services, analytics, HTTP recipients and files. It runs nothing and
  sees no traffic. Names built at run time, unknown functions and SQL written in code are counted under
  "zakres analizy" and not followed; code in other languages is not read. See [flows](flows.md). `pr` also reads
  n8n and Make scenarios kept as JSON, shell scripts, CI steps and the addresses that `.env.example`,
  `docker-compose.yml`, a `Dockerfile` or a CI file give to a variable; `flows` does not. The node and module names
  of n8n and Make are known from memory, not from a specification, and no scenario was checked on a real account.
  Scenarios of other tools, Kubernetes files and hosting panels are not read. See
  [zmiany](zmiany.md#dane-które-wychodzą-obok-kodu).
- **It does not assess risk or decide that a DPIA is needed.** `dpia` takes the facts from the project, asks
  people for every judgement and says which answer is older than the project. Its pre-check is an
  indication, not a legal verdict; it knows no list of operations exempt under Art. 35(5), sees no change
  in the number of people or at a supplier, and the scale of four steps is its own convention. The
  document is a draft for a person. See [dpia](dpia.md).
- **It does not audit a firm and certifies nothing.** `audyt` holds a list of 58 control points of its own
  choosing, shows the facts of the project next to each and records what a person answered. It gives no
  score, opens no contract, policy or breach register and does not check that the named evidence exists.
  Of Polish law it knows six points from three acts, read as published in Dziennik Ustaw and not checked
  for later amendments; a point a firm adds itself is not checked at all. See [audyt](audyt.md).
- **It does not fill in the record of a processor** (Art. 30(2)). `ropa przetwarzajacy` prints it from a
  file a person writes and names the parts left open; clients and contracts are not in a schema.
- **It does not delete anything without `--apply`.** Destructive commands are dry runs by default;
  take a backup before applying them.
- **It does not know what a name means in your project.** A column `numer_rachunku` can be the number of
  a bill or of a bank account, so `delete` asks whether the table holds accounting records before it
  removes anything. A needless question is cheaper than a silent deletion.
- **It does not phone home.** There is no telemetry.

## Language coverage

Built-in rules match English field names and common Polish, Romanian, Hungarian, German, French,
Spanish and Italian ones, plus national ID names from Czechia, Slovakia, Bulgaria, Croatia, Slovenia
and the Baltics. Diacritics
are folded first, so `imię` and `imie` match the same rule. Field names in other languages, and
abbreviations specific to your team, need [`extraRules`](rules.md#customising). To correct a wrong
result, use `overrides` in `stonekeep.config.json` or an inline `stonekeep-ignore` comment.
