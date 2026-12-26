# Record of processing activities (ROPA)

`stonekeep ropa` writes the record that GDPR Art. 30(1) requires from a controller, in English or
Polish (_Rejestr czynności przetwarzania_). It combines two inputs:

- **`stonekeep.ropa.yaml`**: the processing activities, written and owned by the controller (purposes, legal
  basis, data subjects, recipients, transfers, retention, security measures).
- **`stonekeep-datamap.json`**: the personal data fields found by `stonekeep scan`. Stonekeep derives
  the categories of personal data for each activity from it and lists the underlying fields in an
  appendix.

Who must keep the record is about to change. Today the exemption of Art. 30(5) rarely covers an
application. A new Art. 30(5) was signed on 16 December 2026 (procedure 2025/0130(COD), text PE-CONS
49/26) and awaits publication. From the 20th day after publication, organisations employing fewer than
1000 people keep the record only for processing likely to result in a high risk (Art. 35) and where
Art. 37(1)(b) or (c) requires a DPO.

Stonekeep also lists open points: PII tables that no activity covers, entity names that don't
match the datamap, special-category or health data without an Art. 9(2) condition, and activities
without security measures.

**Transfers.** Art. 30(1)(e) asks the record for "the documentation of suitable safeguards" only "in the
case of transfers referred to in the second subparagraph of Article 49(1)". So only a transfer marked
`art49Second: true` without `safeguard` is an open point (and counts for `--strict`). For any other
transfer, naming the ground in `safeguard` (an adequacy decision, Art. 45; standard contractual clauses,
Art. 46) is advice: the command says it as "wskazówka" / "advice", the document lists it under its own
heading, and `--strict` does not count it. The transfer itself still needs a ground of Chapter V; the
record simply is not where the law asks for it. Read in the Polish text of OJ L 119 on 26 December 2026.

> The record is a draft for the controller to review, with the help of a DPO where there is one. Data categories come from heuristic classification
> of schema names. Stonekeep does not decide purposes or legal bases, and the record does not by
> itself demonstrate compliance.

## Quick start

```bash
npx @stonekeep/cli scan                    # writes stonekeep-datamap.json
npx @stonekeep/cli ropa --init --lang pl   # writes stonekeep.ropa.yaml with every PII entity in one TODO activity
# edit stonekeep.ropa.yaml: split the TODO activity into real ones, one per purpose
npx @stonekeep/cli ropa -o rejestr.md      # Markdown in the file's language
npx @stonekeep/cli ropa --lang en --format json -o ropa.json
```

Run `stonekeep ropa --strict` in CI to fail when a new PII table appears that no activity covers.
Commit `stonekeep.ropa.yaml` and add it to `CODEOWNERS` next to the datamap, so the controller reviews
changes.

## File format

```yaml
version: 1
language: pl # en | pl
controller:
  name: 'Sklep Przykład sp. z o.o.'
  address: 'ul. Prosta 1, 00-001 Warszawa'
  contact: 'kontakt@przyklad.pl'
  # decisionRole: 'zarząd'   # the role that decides for the controller; read by `stonekeep dpia`
  # representative: { name: ..., contact: ... }   # Art. 27, controllers outside the EU
  # jointControllers: [{ name: ..., contact: ... }]
dpo: { name: 'Jan Kowalski', contact: 'iod@przyklad.pl' }
securityMeasures: # Art. 32 measures shared by all activities
  - 'Szyfrowanie danych w spoczynku i w tranzycie'
activities:
  - id: konta-klientow
    name: 'Prowadzenie kont klientów'
    purposes: ['Rejestracja i obsługa konta']
    legalBasis: [contract] # Art. 6(1)
    specialCategoryConditions: [] # Art. 9(2), required for special-category or health data
    dataSubjects: ['Klienci sklepu']
    entities: [User] # datamap entities: tables, models, schemas
    fields: [Profile.phone] # single datamap fields, optional
    extraDataCategories: [] # data not visible in schemas, e.g. paper forms
    recipients: ['Dostawca hostingu (podmiot przetwarzający)']
    transfers: [{ country: USA, safeguard: 'Standardowe klauzule umowne 2021/914' }]
    retention: 'Do usunięcia konta, następnie 6 lat'
    # securityMeasures: [...]  # replaces the shared list for this activity
```

| Key                         | Values                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `legalBasis`                | `consent`, `contract`, `legal_obligation`, `vital_interests`, `public_task`, `legitimate_interests`                                                                                                        |
| `specialCategoryConditions` | `explicit_consent`, `employment_social_security`, `vital_interests`, `non_profit_body`, `made_public`, `legal_claims`, `substantial_public_interest`, `health_care`, `public_health`, `archiving_research` |

## Options

| Option          | Meaning                                                    |
| --------------- | ---------------------------------------------------------- |
| `--init`        | Write a starter `stonekeep.ropa.yaml`; fails if one exists |
| `--ropa <file>` | Activity file (default: `<path>/stonekeep.ropa.yaml`)      |
| `--lang en\|pl` | Output language (default: the file's `language`)           |
| `--format`      | `markdown` (default) or `json`                             |
| `--date`        | "As of" date, `YYYY-MM-DD` (default: today)                |
| `-o, --out`     | Write to a file instead of stdout                          |
| `-d, --datamap` | Datamap path (default: `<path>/stonekeep-datamap.json`)    |
| `--strict`      | Exit 1 when there are open points                          |

Romanian and Hungarian output are planned next (see the [roadmap](roadmap.md)). The risk analysis and
the data protection impact assessment of an activity (Art. 35) are a command of their own, in Polish:
[`stonekeep dpia`](dpia.md).

## The record of a processor (Art. 30(2))

A firm that processes data for its clients, for example a software house, keeps a second record: the
categories of processing carried out on behalf of each controller ("rejestr kategorii czynności
przetwarzania"). Which clients a firm has cannot be read from a schema, so a person writes the file
`stonekeep.ropa-processor.yaml`, and the command prints the record in Polish and names what is left open.

```bash
stonekeep ropa przetwarzajacy --init
stonekeep ropa przetwarzajacy --strict -o rejestr-przetwarzajacego.md
```

```yaml
version: 1
processor:
  name: Pracownia Kodu sp. z o.o.
  contact: ul. Przykładowa 1, Kraków
dpo: { name: Inspektor ochrony danych, contact: skrzynka inspektora }
securityMeasures: [szyfrowanie dysków i kopii zapasowych]
controllers:
  - id: rumianek
    name: Sklep medyczny Rumianek sp. z o.o.
    contact: ul. Zmyślona 2, Wrocław
    processing: [utrzymanie i rozwój sklepu internetowego, hosting bazy danych]
    transfers:
      - { country: USA, safeguard: standardowe klauzule umowne 2021/914 }
```

The record has the four parts of Art. 30(2): (a) the processor, each controller, their representatives
and data protection officers, (b) the categories of processing for each controller, (c) transfers to
third countries with their safeguards, (d) a general description of the security measures of Art. 32(1).
A `TODO` left in the file is an open point: `--strict` ends with 1. Art. 30(2)(c) asks for "the
documentation of suitable safeguards" only "in the case of transfers referred to in the second subparagraph
of Article 49(1)". So a transfer marked `art49Second: true` without `safeguard` is an open point, and any
other transfer without `safeguard` is a note: the record does not need the description, though the transfer
still needs a ground of Chapter V. A missing officer or missing measures are notes too, because the
paragraph asks for them "where applicable" and "where possible". Options: `--projekt`, `--rejestr`, `--format md|json`, `--date`, `-o`.

The content of Art. 30(2) was read on 26 December 2026 in the Polish text of OJ L 119 (copy of the
Publications Office); the reading tool gave points (a) to (d) in its own words, so the headings of the
printed record are ours and not a quotation. The record is not filled from the data map, has no link to
the record of a controller, and is a draft for a person. A folder named `przetwarzajacy` can no longer be
given to `stonekeep ropa` as its path without `./` in front.
