# Synthetic pull requests for `stonekeep pr`

How often does the check stop a change that is fine, and how often does it let a bad one through?

```bash
pnpm build
pnpm eval:pr                     # all parts; about twenty minutes
pnpm eval:pr --part dev --json result.json
```

The runner makes a real git repository of an invented shop (`project.mjs`), commits each change on top of it
and runs the built command. Every rule that brings data somewhere new is set to `zablokuj`, because
with mild rules "no false blocks" would mean nothing.

- **100 safe changes:** columns and tables without personal data, fields with a written decision, comments,
  formatting, moved files, renamed code, dependencies, tests, refactoring, indexes, less data, more masking.
  A false block is an exit code other than 0.
- **40 violations.** Found means: stopped, for the expected field and the expected reason. Stopping for
  something else counts as missed.
- The **dev** part was open while the rules were written. The **heldout** part has other families, and the
  rules are not changed to fit it.

The exit code is 1 when a safe change was stopped. Missed violations are printed and do not fail the run.

**This is not an accuracy for real projects.** One author wrote the rules, the shop and both parts. The set
says that the rules do what they claim on these changes and shows known gaps.

## Results (2026-12-19)

| Part    | Safe | False blocks | Review asked | Violations | Missed |
| ------- | ---- | ------------ | ------------ | ---------- | ------ |
| dev     | 60   | 0            | 0            | 24         | 1      |
| heldout | 40   | 0            | 5            | 16         | 4      |

The held-out part ran once, after the rules were committed (`d403807`), and nothing was changed afterwards.
Before that, one label of the dev part was corrected: a whole object may be reported by its only personal
field. The held-out labels use the same rule.

Missed:

- **Dev:** a phone returned by a helper function in another file. The change was stopped, but for the whole
  object and not for the phone, so it counts as missed.
- **Held-out:** a masking function that no longer hides anything; JavaScript; Python; `fetch` instead of the
  HTTP client named in the settings. The check stays green for these four and says only in general that other
  languages and calls between functions were not read.

Review asked for a safe change: renamed columns (3), and edits of the files with answers or rules (2).

## Second question: is green silent when the program could not look?

Four of the held-out violations above passed with a green result that did not name the file. Since then
`stonekeep pr` names every changed file that it did not read and asks about network calls that the settings
do not describe. The first held-out part is known now, so it only guards against regressions: the new
version gives the same numbers on both old parts. Of its four misses, the JavaScript and the Python file are
now named, `fetch` is a question to a person, and the masking function is still silent.

A second held-out part (`--part heldout2`, `cases-heldout-2.mjs`) has other families. It was committed before
the code (`efff590`) and ran once after it (`a10669e`, 2026-12-19). Both new rules are set to `wymagaj przeglądu`.

|                                      | Cases | Result |
| ------------------------------------ | ----- | ------ |
| Safe changes, false blocks           | 40    | 0      |
| Safe changes that now ask for review | 40    | 8      |
| Violations stopped                   | 22    | 1      |
| Violations where a person is asked   | 22    | 19     |
| Violations missed                    | 22    | 2      |

- **Asking is not detecting.** In the 19 cases the program says "nobody read this file" or "where does this
  connection go?". It does not know that personal data leaves there.
- The 8 questions about safe changes: 6 files in JavaScript, PHP, Python, shell and Vue, and 2 calls without
  personal data. With the default rules the 6 files are only shown, and the 2 calls still ask.
- Missed: `curl` started through `child_process`, and an automation scenario written in JSON.
- The same author wrote the cases and the code, and knew both while working.

## With the analysis between functions

`pr` uses the analysis of `stonekeep flows` version 2 since `35ade00`: between functions and files, in TypeScript,
JavaScript and PHP. "Now" was measured on 2026-12-20 on `b46fee4`, all
parts in one run. "Before" is the first
measurement of each part, from the sections above:

|                             | Cases | Before | Now |
| --------------------------- | ----- | ------ | --- |
| Held-out 1, false blocks    | 40    | 0      | 0   |
| Held-out 1, stopped         | 16    | 12     | 15  |
| Held-out 1, missed          | 16    | 4      | 1   |
| Held-out 2, false blocks    | 40    | 0      | 0   |
| Held-out 2, asks for review | 40    | 8      | 5   |
| Held-out 2, stopped         | 22    | 1      | 11  |
| Held-out 2, person is asked | 22    | 19     | 10  |
| Held-out 2, missed          | 22    | 2      | 1   |

- **The judge has changed.** The second part was written when a file in JavaScript or PHP could only be named, so it
  expects a question about the file. Now the way of the data itself is often found there. Such a stop counts when it is
  in this very file and for the field that really leaves, which is written in the case now (`field`). The run prints
  these apart, 10 in the second part and 3 in the first. By the old judge the second part would have 1 stopped.
- **One field was added after the result was known:** `sendBeacon` sends a parameter called `kto`, which is no field of
  the schema. Without it the case would count as missed.
- Both parts are known by now. They guard against regressions and measure nothing new.
- The first version of this step was worse in one place: three PHP files counted as read, nothing in them was
  understood, and nobody was told. A value that goes to a log or a recipient in a changed file and that the analysis
  cannot follow is asked about or named since then.
- Still missed: Python (the file is named), `curl` started through `child_process`, and an automation scenario in JSON.
- On `a934890`, the version before it, held-out 2 had 9 stopped and 11 asked, and everything else was the same. The one
  that moved is the client of an AI service: the call was asked about, now the address that goes there is stopped.
- On `99a9e33` held-out 2 had 10 stopped, 10 asked and 2 missed. The one that moved is curl started from the code. The
  list of ways out was written when this case was known, so it is no independent proof for that list.

## Named silences and our own cases (2026-12-26)

Two more parts, both open: their misses were read and the general causes repaired.

- `--part luki` (`cases-luki.mjs`): the silences that `flows.md` named. The address of a WebSocket,
  `Object.assign(process.env, …)` and `$_SERVER` in PHP, `.env` files, the range 100.64.0.0/10, a free text of a
  person in a log. 16 safe changes, 15 violations.
- `--part wlasne` (`cases-wlasne.mjs`): small changes in the way shops and SaaS products are written (Express, NestJS,
  Next.js, Laravel, WooCommerce, PrestaShop, queue workers, axios instances, `fetch` wrappers, SDKs of mail, SMS and
  AI). 25 safe changes, 25 violations. 21 + 21 were written before the first run. 4 + 4 were added after trying 28
  more shapes on the engine alone, for the four that were silent or named the wrong recipient.

Every expectation was written before the program ran on the case. One was changed afterwards, and not to fit a miss:
"Express / całe body rejestracji w dzienniku" expected a named place, and the program stops that change for the whole
body, which is the stronger answer.

| Part   | Commit    | Safe | False blocks | Review asked | Sent to look | Violations | Stopped | Asked | Missed |
| ------ | --------- | ---- | ------------ | ------------ | ------------ | ---------- | ------- | ----- | ------ |
| luki   | `9c60118` | 16   | 2            | 1            | 0            | 15         | 1       | 0     | 14     |
| luki   | this one  | 16   | 0            | 1            | 0            | 15         | 11      | 4     | 0      |
| wlasne | `9c60118` | 25   | 0            | 1            | 1            | 25         | 19      | 0     | 6      |
| wlasne | this one  | 25   | 0            | 1            | 1            | 25         | 24      | 1     | 0      |

- "Asked" in these parts also counts a violation whose file the report names under "Nie ustalono, co trafia do
  dziennika albo odbiorcy" (`expect.named`). The four free texts in a log and the form of Contact Form 7 are answered
  this way: the program cannot say what a person typed, so it names the place.
- "Sent to look" is a safe change with exit code 0 and at least one such place. It is the price of the answer above,
  so it is counted. The one in `wlasne` (an e-mail that goes to the same CRM through a shared function) was there on
  `9c60118` as well.
- The two false blocks on `9c60118` were defaults in 100.64.0.0/10, taken for public hosts.
- The three older parts give the same answer as on `9c60118` for every one of their 202 changes: the same items, the
  same decision, the same places. 140 safe changes, 0 false blocks, 10 reviews asked as before, none sent to look.
- A changed `.env` stops the change like any other new recipient under these rules. The line says that the code does
  not show whether the server reads the file.
- Still missed in the older parts: Python (the file is named) and an automation scenario in JSON. `curl` started
  through `child_process` is stopped since `99a9e33`.

## What a newcomer met (2026-12-26)

`--part nowicjusz` (`cases-nowicjusz.mjs`): a shop that asks its database with SQL written in the code (`pg`,
`$wpdb`), in a project **without** `stonekeep.change-policy.yaml`. 4 safe changes, 8 violations, written from the
report of an independent run of the program before the repair. Without rules a new recipient is a question, so
"asked" is the expected answer for six of them. The two that send a tax number to a new recipient have to be stopped.

| Commit    | Safe | False blocks | Review asked | Violations | Stopped | Asked | Missed |
| --------- | ---- | ------------ | ------------ | ---------- | ------- | ----- | ------ |
| `9c60118` | 4    | 0            | 1            | 8          | 0       | 5     | 3      |
| this one  | 4    | 0            | 1            | 8          | 2       | 6     | 0      |

- On `9c60118` `pr` asked about these columns by the name of the variable (`rows.pesel`) and guessed the table.
  `flows` and `flows --init`, which do not ask, said nothing at all: that is in `core/test/flows-paths-sql-rows.test.ts`
  and `cli/test/init-walk.test.ts`, since this set runs `pr` only.
- Later the same day one expectation changed: "cały wynik zapytania do partnera" expected the file to be named as a
  place to look at, and now expects the question about the recipient of the whole unread answer. Numbers are the same.
- The review asked for a safe change is a tax number that goes to the CRM of the company itself: a question on both
  commits, and no stop.

## Data that leave beside the code (2026-12-27)

Two parts about what `pr` did not read at all before: n8n workflows and Make blueprints kept as JSON, shell scripts
and CI steps, `curl` started from the code, and the address that `.env.example`, `docker-compose.yml`, a `Dockerfile`
or a CI file gives to a variable. Their shop (`ukryte.mjs`) has no `stonekeep.change-policy.yaml`, as in `nowicjusz`:
contact data to a new recipient is a question, and a PESEL or a tax number has to be stopped.

- `--part ukryte-heldout` (`cases-ukryte-heldout.mjs`): 34 safe changes, 35 violations. Written and committed
  (`d4eec6a`) before the first line of the readers, with every expectation, and not opened while they were written.
  It ran once, on `43652f4`. After the run the readers were changed in two places that the linter named and that
  change no answer (a loop over the characters of a command, an unused parameter); the part was not run again. The
  file itself was touched three times, never to fit an answer: one edit that produced broken JSON was repaired
  before its commit, the formatter rewrapped two lines before the run, and an unused import was removed after it.
- `--part ukryte` (`cases-ukryte.mjs`): 28 safe changes, 28 violations, other families. Open: the readers were written
  and repaired with these in sight, so the part guards against regressions and measures nothing.

| Part           | Commit    | Safe | False blocks | Review asked | Violations | Stopped | Asked | Missed |
| -------------- | --------- | ---- | ------------ | ------------ | ---------- | ------- | ----- | ------ |
| ukryte         | `43652f4` | 28   | 0            | 4            | 28         | 15      | 13    | 0      |
| ukryte-heldout | `43652f4` | 34   | 0            | 6            | 35         | 16      | 19    | 0      |

- Before the readers every violation of both parts was either silent or a question about `child_process.exec` or about
  the name of a variable. That was probed on a few shapes, not measured on the whole parts, so there is no "before"
  row.
- The six reviews asked for safe held-out changes are the expected answer: a phone to a CRM in the company's network,
  a dump to a backup server in the company's network, and four changes that send a PESEL to a variable for which a
  file gives only an example value (`example.com`, a service of compose, `localhost`, a variable passed on). They are
  questions about the name, and no stop.
- No held-out violation was missed. That is one author's set about one author's readers, written from the same
  knowledge of the two formats, so it says that the readers do what was planned and little about real scenarios:
  the names of n8n node types, of Make modules and of their parameters are from memory, and no scenario was exported
  from a real account.
- The six older parts give the same answer for every one of their 295 changes as a run on the code before these
  readers, made the same night on another branch: the same exit code, items, gaps and questions. 140 safe changes, 0
  false blocks.
- Still missed in the older parts: Python (the file is named), and "scenariusz automatyzacji w JSON" of held-out 2.
  That file is a scenario of no real tool (`{ "kroki": [{ "typ": "http", … }] }`): the readers know n8n and Make by
  their keys and do not guess at other JSON.
- `stonekeep flows` does not read these files. `node packages/core/eval/flows/run.mjs` prints the same text and
  writes the same JSON, byte for byte, with and without the change to the reader of addresses.

## Python is read (2026-12-27)

Three violations of the older parts are written in Python: one in `heldout` (`requests.post` to the assistant with a
phone) and two in `heldout2` (an address sent to a language model, a whole table written to a file). Until now the
file was named as unread and a person was asked; in `heldout` the case counted as missed. With the Python front end
all three are stopped for the way of the data itself. The two cases of `heldout2` got the field that leaves, as its
JavaScript and PHP cases have, so that a stop counts as a stop; they are listed under "stopped, was asked before".
The safe change in Python (`skrypty/data.py`, a date printed) is not stopped.

On the merge with `04b5f52`: 247 safe changes in the eight parts, 0 false blocks. `heldout` 16 of 16 stopped,
`heldout2` 13 stopped, 8 asked, 1 missed (the automation scenario in JSON, as before).
