# Synthetic pull requests for `stonekeep pr`

How often does the check stop a change that is fine, and how often does it let a bad one through?

```bash
pnpm build
pnpm eval:pr                     # both parts; some minutes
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

## After `35ade00`

`pr` uses the analysis of `stonekeep flows` version 2 from here on. Two known misses, a value returned from another
function and a file in JavaScript, are stopped. The Python file is still not read and is named. The numbers above are
of earlier versions; only these families were run again on this one.
