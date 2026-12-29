# Retention fixtures

Fixtures for the retention plan (invoice, order, marketing_profile). All periods, sources and
owners are FICTITIOUS (see `note` in `rules.example.json`); all facts are dates and identifiers,
no personal values. Expectations live in `packages/core/test/retention-cases.ts` (with the reason
for each case in a comment) and were written from the task text, not from an implementation.

| File                            | Purpose                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `schema.json`                   | Fictitious tables, columns and links (one mandatory FK: `invoices.customer_id`). |
| `rules.example.json` / `.yaml`  | Valid policy `example-2026.1`; the YAML must load to the same object.            |
| `facts.json`                    | Records (`RetentionFacts`): dates, holds, linked documents, other copies.          |
| `odpowiedz-art17.expected.md`   | Structure of a Polish reply under Art. 17, with `[PODSTAWA DO POTWIERDZENIA]`.   |

Shapes follow `src/retention/types.ts` (`RetentionPolicy`, `RetentionFacts`). Rule kinds: `obligation` and `defense` keep data while valid; `maximum` only caps storage and never keeps data against an erasure request or objection. Rules are `confirmed` by a fictitious role so that execution can be tested; one case switches a rule to `example`. Invalid policies are built in the test
by mutating `rules.example.json` (`mutate` in a case), not stored as separate files.

Facts conventions: a hold or date that is not listed is unknown (a missing `dispute` blocks; an unknown date freezes the whole record). The comparison rules for the cases are in the header of the test file.

Every hold blocks unless a rule lists it in `holdsNotApplicable`. `linkedDocuments: []` means that
somebody checked and there are no corrections; a missing list erases nothing. The fixture data proves nothing about how a real database or provider behaves.
