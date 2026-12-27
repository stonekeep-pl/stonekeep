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
- **It does not read every kind of schema.** Django, SQLAlchemy, Rails, Laravel, Doctrine, Hibernate,
  Liquibase, Entity Framework, Drizzle, Mongoose, Sequelize, Knex, MikroORM, GraphQL and Protocol
  Buffers are named as "not checked" and not read. SQL inside functions is named as well.
- **It does not tell apart tables of the same name.** The data map has one entry per table and field. Two
  projects in one repository, or two schemas of one database (`auth.users`, `app.users`), share the
  entry `users.email`: accepting the field for one accepts it for the other. No field is lost, and a
  warning names the files. Scan each project folder on its own; for two schemas there is no way round
  it yet.
- **It does not prove what was sent.** `flows` reads TypeScript, JavaScript and PHP code and shows possible
  paths of personal data to logs, AI services, analytics, HTTP recipients and files. It runs nothing and
  sees no traffic. Names built at run time, unknown functions and SQL written in code are counted under
  "zakres analizy" and not followed; code in other languages is not read. See [flows](flows.md).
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
