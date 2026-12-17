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
