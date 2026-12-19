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
