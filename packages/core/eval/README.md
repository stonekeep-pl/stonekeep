# Detection evaluation for Polish field names

One command measures how well the rules recognise personal data by field name:

```bash
pnpm --filter @stonekeep/core run build
node packages/core/eval/run.mjs              # tables; add --json <file>, --part tune|heldout
```

It renders `corpus.pl.json` into SQL, Prisma, TypeORM, JSON Schema and OpenAPI files, scans each
project with the public API and compares the result with the labels.

**These are synthetic metrics, not real-world accuracy.** The corpus was written by hand from
language and meaning (587 cases, 122 families, mostly Polish, with English, German and Romanian
controls). It says nothing about how often such names occur in real schemas.

**This corpus is too friendly.** Its names were known to the author of the rules, and its tables carry
telling names. Read the independent exam below first.

## Independent exam (2026-12-16)

Another author wrote a second set of synthetic projects (SQL, Prisma, TypeORM, JSON Schema, OpenAPI and
two forms that are not read) with abbreviations, typing errors, two languages in one name, misleading
tables and everyday words. One part (99 families) was open to the author of the rules. The other (141
families, harder) stayed closed: the author got only totals per category, three times.

| Closed part, 514 personal fields       | Precision | Recall | Found or "look yourself" |
| -------------------------------------- | --------- | ------ | ------------------------ |
| Before (the rules of 2026-12-15)       | 0.817     | 0.339  | no such list             |
| Words with roles, help of the table    | 0.938     | 0.621  | not measured             |
| Wider vocabulary, parsers, third state | 0.949     | 0.691  | 0.881                    |
| Names of people by role, dictionaries  | 0.949     | 0.728  | 0.889                    |

This counts a field as found whatever its category; with the right category the last row is 0.906 and
0.695. 57 of the 514 fields were neither found nor listed.

- **Names that are clear by themselves** were right in 99 of 100 reports. Names that need their context are
  the weak side: precision 0.70 and recall 0.46 in the second run.
- **The list to look at** held a truly personal field in 83 of 100 entries and stayed short: median 0, nine
  projects in ten had 4 entries or fewer, the longest had 8.
- **Weakest:** money of a person, health in everyday words, device and account identifiers, and facts about
  work and life.
- **Limits.** The exam is synthetic, small and written by one author, and the last steps were chosen after
  seeing totals of earlier runs. It is **not** an accuracy for real projects; nobody has measured that.
  On the open part, which the author of the rules had read, the same rules reach 0.946 recall: that gap is
  what knowing the names is worth.
- Social accounts (`github_login`, `instagram_url`) are `identity` here and `online_identifier` in the
  exam. That counts as a wrong category and was left as it is, because maps of users hold the old one.

## Names in their table (2026-12-19)

`nr` next to `ulica` is a house number, `nazwa` in `magazyny` is not a person. `context/` holds whole tables
with labels, Polish and English: `dev.json` was used to change the rules, `control.json` was not.

```bash
pnpm --filter @stonekeep/core run build
node packages/core/eval/context/run.mjs      # --part <name>, --errors, --json <file>
```

| Dev     | Before: P / R | After: P / R  |
| ------- | ------------- | ------------- |
| all     | 0.832 / 0.752 | 0.946 / 0.984 |
| Polish  | 0.855 / 0.740 | 0.949 / 0.979 |
| English | 0.767 / 0.793 | 0.935 / 1.000 |

| **Control** | Before: P / R | After: P / R  |
| ----------- | ------------- | ------------- |
| all         | 0.859 / 0.813 | 0.894 / 0.840 |
| Polish      | 0.884 / 0.808 | 0.915 / 0.827 |
| English     | 0.809 / 0.826 | 0.851 / 0.870 |

| Control, by category | Before: P / R | After: P / R  |
| -------------------- | ------------- | ------------- |
| `contact`            | 0.923 / 0.750 | 0.929 / 0.813 |
| `credential`         | 0.750 / 0.750 | 0.750 / 0.750 |
| `demographic`        | 1.000 / 0.923 | 1.000 / 0.923 |
| `financial`          | 0.750 / 0.692 | 0.750 / 0.692 |
| `government_id`      | 1.000 / 0.800 | 1.000 / 0.800 |
| `health`             | 0.773 / 0.773 | 0.944 / 0.773 |
| `identity`           | 0.857 / 0.818 | 0.884 / 0.864 |
| `location`           | 0.778 / 0.933 | 0.778 / 0.933 |
| `online_identifier`  | 1.000 / 0.900 | 1.000 / 0.900 |
| `special_category`   | 1.000 / 0.750 | 1.000 / 0.875 |

A wrong category counts as a false positive and a false negative. The gap between dev and control is what
knowing the names is worth: read the control numbers.

- The control set was written first and frozen by a checksum in `context.test.ts`, before the rules were read.
  But **one author wrote both sets and the rules**, and saw the totals per category of the first control run
  before the rules changed. It is not a blind test.
- Weakest in the control set: money in Polish (`financial`), addresses in English (too many found), and
  `credential` in English, where there is one field only. Most categories have fewer than 20 fields, so one
  field moves their numbers by several points.
- Known and left on purpose: phone and e-mail of a branch or a warehouse are still reported as contact data,
  because such a number often belongs to one employee.
- The tax number and the bank account of a business partner moved from findings to questions.

## A blind set, and what it changed (2026-12-19)

Another author wrote 131 tables (1093 columns) without seeing the rules. Measured once, the rules found only
62% of the personal columns and asked about another 13%: **one in four passed without a word**. The dev and
control sets above had described the habits of their author.

Since then the set is development data (`context/dev-2.json`). A third of its tables, chosen by a hash of the
table name before anybody read it, is kept aside: `--part dev-2-held` prints totals and never a miss.

| Part, version          | Right category: P / R | Personal at all: P / R | Found or asked | Asked in vain, per 100 columns |
| ---------------------- | --------------------- | ---------------------- | -------------- | ------------------------------ |
| dev-2-open, before     | 0.832 / 0.528         | 0.935 / 0.593          | 0.728          | 4.9                            |
| dev-2-open, now        | 0.902 / 0.828         | 0.974 / 0.893          | 1.000          | 6.0                            |
| **dev-2-held**, before | 0.763 / 0.632         | 0.845 / 0.701          | 0.803          | 5.1                            |
| **dev-2-held**, now    | 0.786 / 0.692         | 0.883 / 0.778          | 0.974          | 10.0                           |

| Category            | dev-2-open: P / R | dev-2-held: P / R | Fields held |
| ------------------- | ----------------- | ----------------- | ----------- |
| `contact`           | 0.952 / 0.833     | 0.889 / 0.615     | 13          |
| `credential`        | 1.000 / 1.000     | 1.000 / 1.000     | 8           |
| `demographic`       | 0.769 / 1.000     | 0.571 / 0.800     | 5           |
| `financial`         | 0.913 / 0.808     | 0.688 / 0.846     | 13          |
| `government_id`     | 0.909 / 1.000     | 0.750 / 0.857     | 7           |
| `health`            | 0.935 / 0.860     | 1.000 / 0.556     | 9           |
| `identity`          | 0.911 / 0.878     | 0.720 / 0.857     | 21          |
| `location`          | 0.952 / 0.870     | 0.571 / 1.000     | 4           |
| `online_identifier` | 0.857 / 0.857     | 1.000 / 0.857     | 7           |
| `other`             | 0.882 / 0.455     | 0.667 / 0.133     | 15          |
| `special_category`  | 0.773 / 0.895     | 1.000 / 0.600     | 15          |

| Language | dev-2-open: found or asked, recall | dev-2-held: found or asked, recall |
| -------- | ---------------------------------- | ---------------------------------- |
| Polish   | 1.000, 0.907                       | 0.971, 0.800                       |
| English  | 1.000, 0.865                       | 0.979, 0.745                       |

- **What changed.** In a table about people, or with a key that leads to one, a column is found, asked about, or
  harmless for a stated reason. See "Nothing is passed over in silence" in `packages/docs/rules.md`.
- **Read the held row.** The gap to the open part is what knowing the names is worth. Its totals were looked at
  about eight times during the work, so it is no longer quite blind either.
- Part of the wrong categories is a difference of taxonomy: job titles are `demographic` here and `other`
  there, criminal records `special_category` here and `other` there, social accounts `identity` and `contact`.
- On the schemas in `fixtures/` and `examples/` (129 columns) the number of questions went from 6 to 3.
- `control.json` was measured again with the same rules: found or asked 0.973, personal at all
  0.918 / 0.893, right category 0.877 / 0.853.

## Results of the first corpus (2026-12-15)

Since 2026-12-16 all parts of this corpus are close to the top (P 0.978, R 0.978), which mostly shows that
it no longer tells good rules from better ones. What is left: login names and the place of birth, where
this corpus and [`detection-corpus.json`](../test/detection-corpus.json) want different categories.

All five formats give the same numbers and lose no field: the parsers read every name, and the rest
is decided by the rules.

| Part                                   | Before: P / R / F1    | After: P / R / F1     |
| -------------------------------------- | --------------------- | --------------------- |
| tune (used to change the rules)        | 0.904 / 0.765 / 0.829 | 0.985 / 0.995 / 0.990 |
| **held out (families never tuned on)** | 0.953 / 0.765 / 0.849 | 0.954 / 0.779 / 0.858 |
| English                                | 1.000 / 0.982 / 0.991 | 1.000 / 0.982 / 0.991 |
| German                                 | 1.000 / 0.806 / 0.893 | 1.000 / 0.935 / 0.967 |
| Romanian                               | 1.000 / 0.800 / 0.889 | 1.000 / 0.867 / 0.929 |

Read the held-out row. The gain on `tune` comes from words added to the rules and does not carry
over to concepts the rules have never seen: roughly one personal field in five with an unfamiliar
Polish name is still missed. Use `extraRules` for your own vocabulary and review the datamap.

What changed:

1. **Missed terms.** Polish and German words for special categories, credentials, student numbers,
   coordinates, plus inflected forms of words the rules already knew. A boolean such as
   `czlonek_zwiazku_zawodowego` is no longer discounted: the yes/no is the sensitive fact.
2. **False alarms.** A personal word that only describes a thing: `model_telefonu`,
   `adres_magazynu`, `szablon_email`, `imie_pliku`. Only exact pairs are excluded. A general ending such as
   `_marka` would also drop `imie_marka`, where it is the genitive of the name Marek.

## Method

- Families (all spellings of one concept) go either to `tune` or to `heldout`, by a hash fixed
  before the first measurement (`stonekeep-pl-v1`). Labels were written without looking at the rules.
- `ambiguous` names (`uwagi`, `data`, `opis`) are counted apart and are not errors. A field the
  parser loses is a parse loss, not a classification error.
- PESEL is labelled `government_id`. It is not an Art. 9 special category by itself.
- A wrong category counts as a false positive and a false negative.

## Limits

- The first run printed the most frequent error families of both parts together, so some held-out
  family names were seen before the rules changed. No rule was added for them on purpose, but this
  split is not a blind test. A new one needs new families.
- Some labels are debatable. A company's `nip` is labelled "not personal", yet the scanner keeps
  reporting it: contractors are often sole traders, and a silent miss is worse than one question.
- Add real misses to [`detection-corpus.json`](../test/detection-corpus.json), which must stay at
  zero errors.
