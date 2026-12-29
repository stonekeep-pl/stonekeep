# WooCommerce pilot fixtures

Synthetic reports for the read-only WooCommerce pilot. All names, ids and addresses are invented
(`example.test` addresses, `ord-*`, `cust-*`). They prove nothing about how a real shop, WooCommerce
version or plugin behaves. The expected decision for each file is in
`packages/core/test/woo-cases.ts`, with the reason written next to it.

The files follow `packages/core/src/shop/woo-report-schema.ts` (strict: unknown fields are
rejected, all ten groups required). Every valid file passes `wooReportSchema`; every hostile one is
rejected with the problem named in `woo-cases.ts` (`schemaProblem`). The report holds no e-mail, so
"same e-mail in two shops" is two reports with different `shopId`.

| Files                                    | Case                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `01`                                     | registered customer, nothing restricted                               |
| `02`, `03`                               | guest orders only; registered plus guest under one address            |
| `04`                                     | shared family address, two names (never one person automatically)     |
| `05`                                     | changed address, old address on an order, hint of another address     |
| `06-two-shops-a`, `-b`                   | same address in two shops, plans never merged                         |
| `07-storage-*`                           | HPOS, legacy, HPOS with sync (equal and different counts), unknown   |
| `08-extension-*`                         | extension with its own exporter; extension without any exporter       |
| `09`                                     | order notes mentioning third parties                                  |
| `10-retention-*`                         | invoice duty; open claim / return period; mixed; not measured         |
| `11`, `12`                               | refund without its order; already anonymised orders                   |
| `13`, `14-*`                             | zero results from e-mail only; count null / not measured              |
| `15`                                     | report created before the request                                     |
| `20` to `36`                             | malformed or hostile: extra fields with an address, negative and huge counts, wrong version, count/records mismatch, missing section, wrong types, `__proto__`, truncated JSON, not an object |

`27`, `28` and `29` are raw text on purpose (a `__proto__` key survives `JSON.parse` as an own
property; 28 is invalid JSON). Load them as text, never through a helper that pre-parses.
