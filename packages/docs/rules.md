# Classification rules

The built-in rules are in
[`packages/core/rules/default-rules.json`](../core/rules/default-rules.json). A rules file looks
like this:

```json
{
  "version": 1,
  "ignore": ["^(is|has)_", "_(verified|count)$"],
  "typeAdjustments": { "boolean": -0.5 },
  "rules": [
    {
      "id": "email",
      "category": "contact",
      "description": "Email addresses.",
      "match": [
        { "pattern": "^(.*_)?e_?mail(_address)?$", "confidence": 0.95 },
        { "pattern": "(^|_)e_?mail(_|$)", "confidence": 0.8 }
      ],
      "exclude": [],
      "formats": ["email"],
      "formatConfidence": 0.98,
      "typeAdjustments": {}
    }
  ]
}
```

The expressions of a project are matched by Stonekeep itself, in a limited number of steps for each name, so that
no expression can make a scan hang. Classes, groups, repetitions and looking ahead or behind work as in
JavaScript. A back reference (`\1`, `\k<name>`) is refused, an expression has at most 2000 characters, and of
several matches at one place the longest counts.

Besides regular expressions, a match can ask for words in any order. See [Words](#words).

| Field              | Meaning                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `ignore`           | Patterns. A name that matches one is never classified by name (it can still match by `format`)   |
| `typeAdjustments`  | Score change per coarse type: `string`, `number`, `boolean`, `date`, `json`, `binary`, `unknown` |
| `rules[].match`    | Regexes tested against the **normalized** name. The highest matching confidence is used          |
| `rules[].exclude`  | A name that matches one of these is skipped for this rule                                        |
| `rules[].formats`  | JSON Schema / OpenAPI `format` values that trigger the rule                                      |
| `rules[].category` | Any lowercase snake_case string. You can define your own categories                              |
| `entityHints`      | Optional. Uses the table or model name to settle ambiguous names. See below                      |

Normalization lowercases the name and converts it to snake_case:

- `phoneNumber` becomes `phone_number`
- `IPAddress` becomes `ip_address`
- `user-email` becomes `user_email`

## Entity hints

Some names say nothing on their own: `name`, `city`, `country`, `age`, `weight`. The table or
model they sit in settles it. `users.name` is a person's name, `products.name` is not.

```json
"entityHints": {
  "person": ["(^|_)(users?|customers?|klienci)$"],
  "nonPerson": ["(^|_)(products?|categor(y|ies))$"],
  "personBoost": 0.2,
  "nonPersonPenalty": 0.15,
  "ambiguousBelow": 0.7
}
```

- The patterns are tested against the normalized entity name. Anchor them at the end, because the
  head noun comes last: `user_roles` are roles, not users.
- Only a match whose confidence is below `ambiguousBelow` moves. A clear name such as `email` or
  `pesel` is reported in any table, and so is a field with a declared `format`.
- In a person entity the match gains `personBoost`; in a non-person entity it loses
  `nonPersonPenalty`; in any other entity it stays as it is.
- A rule can use this on purpose: a pattern with confidence `0.4` is reported only inside a person
  entity (`0.4 + 0.2`), which is how `users.country` is found while `shipments.country` is not.

A rules file without `entityHints` classifies by field name alone.

## Words

The built-in rules read a name as words with meanings. The section `words.forms` maps a concept to its
spellings; `stem~` also takes the Polish endings:

```json
"words": {
  "forms": { "number": "nr num no numer~", "phone": "phone tel telefon~" },
  "person": { "pl": "klient~ pacjent~", "en": "customer customers" }
},
"rules": [
  { "id": "phone", "category": "contact", "match": [{ "words": ["phone"], "confidence": 0.92 }] }
]
```

So `nrTelKlienta`, `telefon_nr`, `PHONENUMBER` and `numertelefonu` need one rule. A cut word is taken when
it can be only one known word, and one letter may be missing or swapped in a long word.

| Field of a match | Meaning                                                                         |
| ---------------- | ------------------------------------------------------------------------------- |
| `words`          | Every entry needs a word of its own. `a\|b` means either concept                |
| `alone`          | No other meaningful word may stand in the name                                  |
| `head`           | The word is what the column is, not what it belongs to: `lekarz_prowadzacy`     |
| `not`            | Concepts that give the name another meaning (`dowod` with `zakup` is a receipt) |
| `type`, `table`  | Only for this coarse type, or only when the table name holds this concept       |
| `near`           | Only when another column of the same table holds this concept                   |

The other words of the name count too. `never` and `neverAfter` list words that make a field say something
_about_ the data (`email_count`). With `doubts` a rule is dropped when the name also speaks of a `thing`, a
`company`, something `technical` or a `reference`; `tableDoubts` does the same for the table. `catalog`,
`about` and `dictionary` describe tables. `freeText` and `system` decide what `scan` asks you to look at.

### Nothing is passed over in silence

One finding, one question or one key to a person makes a table **a table about people**. Then every column of it is
found, asked about ("look yourself"), or only keeps the row in order. The last is decided by what the column does, not
by its word:

- a key: declared with `PRIMARY KEY` or `REFERENCES`, by a Prisma relation, or a number named like one;
- the dates of the row (`created_at`), a version or sort counter, a plain flag of the program (`is_active`).

A `hash` is a question, because it may be one of an e-mail or a PESEL. So is a key that says it is the number of an
account, or the number of the person the row is about (`klienci.nr`).

A room, a position, a scan or a badge number is a question there.

**Part of the record.** A column whose name _and_ type say how much, how many, when or of which kind (`kwota`, `ilosc`,
`data_wizyty`, `invoice_no`, `priority varchar(10)`) is stated once for the table and not asked about one by one. It is data of
that person like the rest of the row, for a copy and for a deletion. Not stated but asked about: a text that can hold a
sentence, a name that nobody knows, a bare `data` in a table of people, and everything about a life, health, beliefs, status
in a country or money of a person. A table that is itself about health, beliefs or pay has no such columns.

**An amount** is financial data only when its name or its table says pay, debt, balance or income (`saldo`, `wyplaty.kwota`).
Otherwise it is part of the record. Where a row is a person (`pracownicy.kwota`) it is a question, because it may be pay.

What leads to an order belongs to the person who ordered, also two keys away: the lines, the payment, the return. Keys are
followed by their declaration, and by their name where nothing is declared.

Any other table is **not assessed**. That is no answer: `scan` and `check` count such tables and print the line that
settles one, `"czujniki.{odczyt,prog}": { "ignore": true }`. A new column brings the table back. Tables of goods and lists
of codes are left out by their structure: every column is a price, an amount or a label, **and** there is a sign that it
is such a list: another table refers to it, or it has a price or a unit. An invitation with a name and a code has no such
sign, and the lines of an order belong to the person who ordered; both are not assessed.

What was left out is named, in one line each: lists of things, tables of keys, columns that keep the rows in order. In
the JSON it is `passedOver`.

A column that you settled with `ignore` comes back when its type lets in more than it did: a number that became a text,
a text that became JSON. The map keeps the type (`settled`); a map without it asks nothing. `stonekeep scan` writes the new
type down, and the change of the map stands in the pull request.

**One line settles one table.** Under the questions of a table `scan` and `check` print the line to paste into `overrides`:
`"wizyty.{kolor,licznik}": { "ignore": true, "note": "powód: " }`. It names the columns, so it settles only those: a column
that comes later is asked about again, and nothing that was found changes. A column whose name or type speaks for personal
data is never in such a line; for it the line with a `category` is offered, and the codes that `category` takes are
printed once below, with their Polish names. The screen shows twelve tables; `--pytania`
shows all of them, each with its line, so one run is enough for the whole list. A line that was pasted with the empty reason
holds, and `scan` and `check` count it until somebody writes into `note` why the columns are not personal and who decided so.
No command writes a decision by itself.

- `decisionsLeft` in the JSON counts tables, because one decision settles a table.
- `module` lists first words that name a part of the program: `klub_zawodnicy` are people, not a club.
- The telephone or the IP address of a department, a warehouse or a device is a question: it may be the number of one
  employee.
- `mask`, `delete` and `breach` do **not** use this list. They read a question as "yes", so they ask only where
  something speaks for personal data.

## Built-in categories

`contact`, `identity`, `government_id`, `financial`, `location`, `online_identifier`, `demographic`,
`special_category`, `health`, `credential`, `other` (personal data without a category of its own, such as
appraisals, penalties or attendance). Reports and documents call the last one "Other personal data", in
Polish „Inne dane o osobie”.

## Languages

The `eu-*` rules match common German (`vorname`, `geburtsdatum`, `straße`, `steuer_id`), French
(`prenom`, `date_de_naissance`, `mot_de_passe`), Spanish (`apellidos`, `fecha_de_nacimiento`,
`dni`) and Italian (`cognome`, `codice_fiscale`, `indirizzo`) field names.

Besides English, the `cee-*` rules match Polish (`pesel`, `nr_dowodu`, `imie`, `nazwisko`,
`adres_zamieszkania`), Romanian (`cnp`, `serie_buletin`, `prenume`, `domiciliu`) and Hungarian
(`adoazonosito_jel`, `taj_szam`, `vezeteknev`, `lakcim`) field names, plus national IDs from
Czechia and Slovakia (`rodne_cislo`), Bulgaria (`egn`), Croatia (`oib`), Slovenia (`emso`) and the
Baltics. Names are folded to ASCII before matching, so `imię`, `születési_dátum`, `reședință` and
`straße` match too.

## Measuring detection

[`packages/core/test/detection-corpus.json`](../core/test/detection-corpus.json) holds labelled
field names: what must be found, in which category, and what must not be reported. The test suite
fails on any miss, wrong category or false alarm. When you find a field the scanner got wrong in a
real schema, add it there first, then change the rules.

[`packages/core/eval`](../core/eval/README.md) also measures names that only the table, the neighbours or a
comment make clear, per language and category. It measures Polish field names on a larger synthetic
corpus in all five formats, with a held-out part that was not used to tune the rules.

## Customising

There are three ways to customise classification in `stonekeep.config.json`:

- **Add or replace individual rules.** Use `extraRules`. A rule with an existing `id` replaces the
  built-in rule. Where your rule is clear (confidence 0.8 or more after the type adjustment), it wins over
  the built-in rules; a weaker one competes with them by confidence.
- **Replace the whole rule set.** Set `"rulesFile": "path/to/rules.json"`.
- **Decide individual fields.** Use `overrides`, for example
  `{ "users.handle": { "ignore": true, "note": "..." } }`. When two schemas have the table, write the full
  id, e.g. `auth.users.handle`: a short one that fits several fields decides about none of them. One decision
  may name several columns of a table: `wizyty.{wywiad,uwagi}`. A column added later is asked about again.

Notes in overrides are committed to your repository and appear in code review, so don't put
personal data in them.
