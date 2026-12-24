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

## Blind sets, and what they changed (2026-12-19 and 20)

Two other authors wrote tables without seeing the rules. Each set was measured once and then became development
data (`dev-2`, `dev-3`). A third of each, chosen by a hash of the table name before anybody read it, is kept aside:
`--part dev-3-held` prints totals and never a miss.

| Blind measurement                       | Found or asked | Found: P / R  |
| --------------------------------------- | -------------- | ------------- |
| dev-2, rules of 2026-12-19 (866d1d7)    | 0.749          | 0.904 / 0.624 |
| dev-3, the same rules                   | 0.725          | 0.836 / 0.534 |
| dev-3, after the first repair (ef942bd) | 0.897          | 0.825 / 0.609 |

The first repair extended the vocabulary and stayed silent about one column in ten. The second changed the
principle: in a table about people every column is found, asked about, or only keeps the row in order, and any
other table waits for one decision. See "Nothing is passed over in silence" in `packages/docs/rules.md`.

Now, on all sets (two goals that are never added up: what the program **finds** by itself, and what stays **silent**):

| Part       | Tables | Found: P / R  | Right category: P / R | Reaches a person, by column | Silent | Decisions | of them in vain |
| ---------- | ------ | ------------- | --------------------- | --------------------------- | ------ | --------- | --------------- |
| dev        | 34     | 0.961 / 0.992 | 0.953 / 0.984         | 1.000                       | 0.000  | 31        | 6               |
| dev-2-open | 92     | 0.974 / 0.890 | 0.902 / 0.824         | 0.997                       | 0.000  | 90        | 19              |
| dev-2-held | 39     | 0.885 / 0.786 | 0.788 / 0.701         | 0.991                       | 0.000  | 38        | 10              |
| dev-3-open | 93     | 0.884 / 0.736 | 0.769 / 0.640         | 0.994                       | 0.000  | 93        | 12              |
| dev-3-held | 55     | 0.845 / 0.618 | 0.730 / 0.534         | 0.958                       | 0.000  | 55        | 3               |
| control    | 41     | 0.918 / 0.893 | 0.877 / 0.853         | 0.993                       | 0.000  | 39        | 7               |

| Part       | Polish: found P / R, silent | English: found P / R, silent |
| ---------- | --------------------------- | ---------------------------- |
| dev        | 0.960 / 0.990, 0.000        | 0.967 / 1.000, 0.000         |
| dev-2-open | 0.972 / 0.902, 0.000        | 0.976 / 0.865, 0.000         |
| dev-2-held | 0.851 / 0.814, 0.000        | 0.946 / 0.745, 0.000         |
| dev-3-open | 0.889 / 0.724, 0.000        | 0.876 / 0.759, 0.000         |
| dev-3-held | 0.827 / 0.635, 0.000        | 0.914 / 0.561, 0.000         |
| control    | 0.940 / 0.904, 0.000        | 0.870 / 0.870, 0.000         |

- **Silent** is a personal column that nobody hears about, not even through its table.
- **Decisions** is the work: one line settles the questions of a table, or a table nobody has assessed. These sets
  hold hardly any table without people, so nearly every table needs one. In `fixtures/` and `examples/` it is
  18 decisions for 28 tables.
- **Finding does not generalise as well.** The last batch of word families raised recall on the open part of dev-3 from
  0.607 to 0.736 and on the held part only from 0.605 to 0.618. The goal of 0.90 for precision is
  missed on both held parts.
- The totals of the held parts were looked at during the work (dev-2-held about twelve times, dev-3-held five times).
- Part of the wrong categories is a difference of taxonomy: job titles are `demographic` here and `other` there,
  criminal records `special_category` here and `other` there, social accounts `identity` and `contact`.

## The sealed set, opened once (2026-12-20, commit 30f8ac7)

Another author wrote 171 tables of 24 imaginary organisations without knowledge of the tool and labelled them twice: 1,164
columns, 413 of them personal, in 110 tables. The set was sealed, and the measure was fixed before it was opened. **These are the
numbers that count**, not those of the sets above, which were read while the rules changed.

| Sealed set, measured once                      | a21f059       | 30f8ac7       |
| ---------------------------------------------- | ------------- | ------------- |
| Found, whatever the category: P / R            | 0.808 / 0.600 | 0.807 / 0.598 |
| Found with the right category: P / R           | not given     | 0.703 / 0.521 |
| **Found or asked by column** (goal 0.95)       | 0.923         | **0.906**     |
| The same, with tables that wait to be assessed | 1.000         | 0.983         |
| Only stated with the record of a person        | no such state | 7 of 413      |
| Called harmless, or silent                     | 0             | 0             |
| Questions: all, median and p90 per table       | 432, 3, 5     | 350, 2, 5     |

- **The goal of 0.95 for "found or asked" is missed**, and precision is far below 0.90: one report in five is wrong.
- **Nothing personal passes without a word.** But fewer questions cost something here that the open sets had not shown. Seven
  personal columns are only stated with the record: dates of a medical examination, of a vaccination and of a sanitary
  certificate under short names, a phone called `…_no`, a date of employment, a level and a school class.
- Changed after it: a date, a flag or a number whose name points to an examination, a vaccination, fitness for work, a sick leave,
  a disability or a pregnancy is a question again, also under a short name, and so is a number that one calls. On `dev-4-open`
  that is 2 questions more (183 for 181), both about a personal column, and none on the other sets. A level and a school class
  are still only stated. This is no new measurement of the goal.
- The set is open from now on. 88 of its tables, chosen by a hash of the table name, are development data (`dev-4-open`), and
  nothing measured on them is blind.

The other 83 tables, with 169 personal columns, stayed closed for one more measurement, before and after the change above
(d6e889d). They come from the same author and the same day, so this is not a blind test in the full sense either.

| Closed half, measured once                     | before        | d6e889d       |
| ---------------------------------------------- | ------------- | ------------- |
| Found, whatever the category: P / R            | 0.800 / 0.544 | 0.800 / 0.544 |
| Found with the right category: P / R           | 0.670 / 0.456 | 0.670 / 0.456 |
| **Found or asked by column** (goal 0.95)       | 0.834         | **0.846**     |
| The same, with tables that wait to be assessed | 0.982         | 0.994         |
| Silent                                         | 0             | 0             |
| Questions                                      | 169           | 171           |

- **The goal is missed by more here.** Found or asked is 0.912 with Polish names and 0.746 with English names: 17 of the 67
  English personal columns stand in tables that wait for one decision as a whole. All of them are named.
- Found wrongly: 23 of 379 columns that are not personal.
- Weakest kinds, by the share that is found: `other` 0.286, location 0.333, special category 0.400, credential 0.400, health
  0.455.
- This half is used up too. The next measurement needs a set by somebody else.

## A second sealed set (2026-12-20, commit 1b5de1c)

130 tables of 24 imaginary organisations with 993 columns, written without contact with the tool. Each half was measured once.

| Found or asked by column (goal 0.95) | Set above     | This set      |
| ------------------------------------ | ------------- | ------------- |
| Whole set                            | 0.906         | not given     |
| Open half                            | not given     | 0.954         |
| Closed half                          | 0.846         | 0.990         |
| Closed half, Polish / English names  | 0.912 / 0.746 | 0.971 / 1.000 |
| Silent                               | 0             | 0             |

- **The goal is met on this set and was missed on the one above. The sets differ in how hard they are.** There is no average of the
  two, and neither number alone says how good the tool is.
- Closed half, found whatever the category: P 0.809, R 0.686. With the right category: P 0.753, R 0.639.
- Only stated with the record of a person, so told but not asked about: 5 columns in the open half and 2 in the closed one.
- **What the number hides: every table asks for a person.** On the five open sets together a person has to look at 371 of 371 tables,
  and 88 of these hold nobody. In this set all 56 tables about things ask for a decision: 32 wait as a whole, 6 are asked about by
  column, and 18 have a field that is reported wrongly. Asking everywhere is a cheap way to miss nothing, and somebody with 80 tables
  stops reading. The next goal is to be quiet where nobody is, not to find more.
- **How far the labels can be trusted.** The author labelled the set twice in one session. After it was frozen, a second labeller,
  who saw neither those labels nor the tool, labelled all 993 columns from a shuffled list: 966 are equal (97.3 %, kappa 0.951). Where
  at least one of the two saw personal data, 326 of 353 are equal (92.4 %). They differ in 20 columns on whether the column is personal
  at all; without these, found or asked is 0.979 (open) and 0.989 (closed). The labels were not changed by it. Both labellers are
  language models of the same family, and no person and no lawyer has checked the labels.
- The open half, 64 tables, is development data from now on.

### A candidate that stayed out

299 English words for roles, trades, family and parties to a case, and the number or reference of a person as a key (`guest_no`,
`student_ref`), written by the author of the rules from memory. It was measured on this set by somebody else, and the rule for
keeping it had been written before. Found or asked is the same with and without it (0.954 and 0.990). One or two columns move from
asked to found, and it asks 7 more questions about things in the open half (49 for 42). It is in no release.

### Two attempts to be quiet where nobody is (2026-12-20)

On the five open sets 88 of 371 tables hold nobody, and a person has to look at all 371. The goals were written before each measurement:
at least half less work on tables without people, nothing personal lost. **Both attempts missed the first goal and are in no release.**

| Five open sets                                     | Before | 1. Quiet by itself | 2. One answer for a group |
| -------------------------------------------------- | ------ | ------------------ | ------------------------- |
| Tables without people that need a decision         | 88     | 85                 | 83, a group counts as one |
| Tables that a person has to look at                | 371    | 368                | 365                       |
| Personal columns passed over in silence, or signed | 0      | 0                  | 1 of 1,144                |

1. A table is quiet when no column can hold a person (a number, a date, a short code, a known word for a thing) and something in it
   speaks of a thing. Real tables nearly always have one column more: a description, a word nobody knows, a long text.
2. Waiting tables without any hint of a person get one answer together. A free text, a possible name or a delicate word keeps a table
   out of the group, and that is most of them.

- **No group can halve it.** Only 55 of the 88 tables wait. The other 33 are asked about by column or have a field that is found wrongly.
- **Looser rules pay with people.** With unknown long words in the group, about twice as many tables fit in, and so do a rota of bell
  ringers and a list of pupils with extra time in an exam. This was worked out from the lists of columns, not measured.
- Names alone do not prove that a table holds nobody. A third attempt needs another source, not another list of words.

### Fields of things judged by the subject of their table: tried, and left out (2026-12-23)

A medicine on a shelf, the address of a venue or the alarm line of a cold store are taken for data of a person. The attempt: a word
about health, a telephone or an e-mail is doubted in a table whose subject is a thing, as an address and an IP address already are. The
subject comes from the name of the table: places and devices were added to the words for things (venue, location, reader, chamber;
czytnik, chłodnia, komora, lokalizacja). A table whose subject is not clear stays as it was.

| Open sets, before → after | Exact names: precision | False alarms | Questions | Tables to look at |
| ------------------------- | ---------------------- | ------------ | --------- | ----------------- |
| dev                       | 0.953 → 0.953          | 5 → 5        | 71 → 67   | 34 → 34           |
| dev-2-open                | 0.902 → 0.905          | 7 → 6        | 190 → 176 | 92 → 92           |
| dev-3-open                | 0.769 → 0.777          | 32 → 29      | 350 → 346 | 93 → 93           |
| dev-4-open                | 0.723 → 0.726          | 36 → 35      | 183 → 179 | 88 → 88           |
| dev-5-open                | 0.704 → 0.733          | 27 → 22      | 134 → 127 | 64 → 64           |

- **Recall, found or asked and silent are the same on every set.** The eight traps hold: the medicine of a patient, a branch that is
  somebody's home, the IP address in a log of logins, the telephone of a guard, an animal with its owner, a car with its driver, the
  diet of a guest, and a table whose subject is unclear.
- **Not one table less to look at.** A field that is no longer found becomes a question or waits with its table. The tables still
  need a person, so the attempt is in no release: names that are more exact do not pay for a change of the rules alone. Its rules
  and its tests are kept outside the repository.
- Not reached: the place of goods in a table whose name is no known thing (`stock_locations`), the name of a sender in the settings of a
  mailbox, number plates and `lokale` (somebody may live there), on purpose.

### Why a table needs a look although every field in it is sure

Of 928 questions on the five open sets, 603 are about columns that hold nothing personal, and 72 tables about people are kept open by
such questions alone. Only 19 of the 371 tables are looked at because of their findings and nothing else. The look that a shop owner feels
comes from the questions about ordinary columns beside the personal ones, not from what is found.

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
