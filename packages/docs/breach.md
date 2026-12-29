# Breach response (72-hour notice)

After a personal data breach (a leak, but also loss or alteration of data), the controller notifies
the competent authority (UODO in Poland, ANSPDCP in Romania, NAIH in Hungary) without undue delay
and, where feasible, within 72 hours of becoming aware of it, unless a risk to people is unlikely
(GDPR Art. 33). When the breach is likely to result in a high risk, the people are informed too
(Art. 34). Every breach is documented, whether notified or not (Art. 33(5)). The first questions are always the same: _which data, how many people, how
many records?_ Stonekeep answers them from the database in seconds.

Name the affected tables. Stonekeep then:

1. **counts records** in each table;
2. **counts distinct data subjects** by following foreign keys (including soft references declared
   in `stonekeep.connector.yaml`) from every affected row to the subject table, deduplicated across
   tables. Rows with no known person (tables that don't link to the subject table, and rows whose
   link is empty or dangling) are reported separately, so the number of people becomes a range. The report also names tables where no personal data columns were
   detected, because the number of people may then be too low;
3. **lists the categories of personal data** from the datamap, rules and connector config;
4. **gives a risk signal** from the data categories: _high_ when national IDs, financial, health,
   special-category or authentication data are involved, _elevated_ for other personal data, and
   _unknown_ when no personal data columns were detected. It is a prompt for a person, not an
   assessment: the schema doesn't show who received the data or whether it was encrypted;
5. **drafts the Art. 33(3) notification** in English or Polish: (a) nature of the breach with
   approximate numbers, (b) contact point, (c) likely consequences per category, (d) suggested
   measures, with TODOs to fill in.

It reads counts in one read-only `REPEATABLE READ` snapshot. Reports contain table and column
names and numbers only: no data values and no subject keys.

## CLI

```bash
stonekeep breach --tables users,addresses --tables login_events \
  --aware 2026-11-08T10:30 --lang pl -o naruszenie.md
stonekeep breach --tables orders --json        # machine-readable impact
```

The command reads the database, so it needs the packages `pg@8` and `@faker-js/faker@10`; `breach-card`
below does not.

`--aware` is the moment the controller became aware of the breach (_stwierdzenie naruszenia_): with
reasonable certainty, a security incident affected personal data. It is not the time of the event or
of the alert. Times without an offset are Polish local time; a time that the clock change repeats or
skips is refused. Reports show Europe/Warsaw with its offset, and UTC. Without `--aware` the 72 hours
are not calculated: Stonekeep doesn't assume the current time. `--discovered` still works as the
older name and prints a warning. A date without a time is no longer accepted.

### JSON compatibility

| Field          | Change                                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| `awareAt`      | New: when the controller became aware, or `null`                               |
| `discoveredAt` | Kept, always equal to `awareAt`; it can now be `null`                          |
| `notifyBy`     | Still `awareAt` + 72 hours, if notification is required; `null` without a time |
| `risk`         | `"low"` is now `"unknown"`; `"high"` and `"elevated"` are unchanged            |
| `subjects`     | `unlinkedRows` and `max` now include rows whose link leads to no person        |
| `tables[]`     | New optional `orphanRows`: those rows per table                                |

The DPO and controller contacts for section (b) come from `stonekeep.ropa.yaml` next to the
connector config, if it exists (see [ROPA](ropa.md)), or from `--ropa <file>`.

## Decision card

`stonekeep breach-card` keeps the facts, the open questions and the decision in one local JSON file
and prints it in Polish. It needs no database and sends nothing.

```bash
stonekeep breach-card --template -o wpis.yaml              # commented form to fill in
stonekeep breach-card --card karta.json --entry wpis.yaml  # first entry creates the card
stonekeep breach-card --card karta.json --entry nowe.yaml -o karta.md   # later facts or a decision
stonekeep breach-card --card karta.json --json             # card and assessment
```

- Two separate assessments: notifying the authority (Art. 33) and informing people (Art. 34), each
  with reasons for and against and the facts still missing. An unknown fact or a
  contradiction never leads to "probably not required". Data categories never lead to "notify" by
  themselves; with PESEL, financial, health or similar data they can only stop "probably not required"
  for informing people, so that a person decides. Only the listed category codes are accepted; map a
  category of your own rules to one of them, or to `configured` (other), which a person must check.
- The decision is written by a person (function, time, reasons) and may differ from the suggestion.
  When facts change later, the card asks for another look. Entering the old decision again doesn't
  clear that, and a decision older than the current one is refused: a new decision needs a time after the change and reasons of its own.
- Art. 34(3)(b) counts only with a recorded measure that fits the breach: a restored backup doesn't
  take published data back, and new keys or revoked access don't take back a readable copy. `other` is recorded but can't be judged, so a person decides.
- The card is only appended to. Each change keeps the old and new value, who made it and why. Moving
  the start of the 72 hours needs `--confirm-deadline-change`, and so does changing or removing
  the time of the notification. A card edited outside its history is
  refused. This catches mistakes, not deliberate forgery: the file is not signed.
- For a processor the 72 hours don't run; the card tells them to inform each controller. It accepts
  only a decision passed on by the controller, marked `relayedFromController: true`.
- `--out` can't point at the card or the entry file, also under another spelling or link, and is
  checked before the card is saved. Running the same entry again adds nothing.
- Write functions, not names, and no data of the people affected. Free text isn't checked.

## API and console

- `GET /incidents/tables`: tables with their personal data columns.
- `POST /incidents/assess` `{ "tables": [...], "discoveredAt": "...", "language": "pl" }` returns
  `{ impact, markdown }`.

Both require the `incidents:assess` scope, which the approver and admin roles have. The console's
**Incidents** page shows the table picker, a live countdown to the 72-hour deadline, the impact
summary and the draft (copy or download as Markdown).

## Limits

- Whole tables only. Breaches limited to a time window or a subset of rows aren't supported yet.
- Counts show the rows present now: after deletion, count from a backup.
- Processors notify the controller, not the authority. For cross-border processing check the lead
  authority.
- Free-text columns (`notes`, `body`) can hold personal data that schema names don't reveal.
- The risk signal is a starting point. The controller assesses risk and decides on notification.
