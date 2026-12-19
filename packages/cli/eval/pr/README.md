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
