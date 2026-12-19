# Measuring `stonekeep flows`: data paths in code

**Synthetic data. The labels were written by the authors of the test projects and need an external
review.** These numbers say how the analysis does on small invented projects within its declared
scope. They are not an accuracy for real projects.

```bash
pnpm --filter @stonekeep/core run build
node packages/core/eval/flows/run.mjs                 # all sets
node packages/core/eval/flows/run.mjs --set dev       # one set; --json <file> for raw results
```

## Sets

| Set         | Who wrote it                                               | Used for                           |
| ----------- | ---------------------------------------------------------- | ---------------------------------- |
| `dev`       | the author of the analysis                                 | development: errors here are fixed |
| `control-1` | another author, without reading the analysis               | measured once, then spent          |
| `control-2` | another author, before the errors of `control-1` were read | measured once, then spent          |
| `control-3` | another author, before the errors of `control-2` were read | measured once, then spent          |

A held-out set counts once: the first measurement, before anybody looked at its errors. After that its
errors were read and fixed, so later numbers on it say only that nothing got worse. All authors are
language models working from this page, so the sets are less independent than real projects.

Sets are split by project and by template family: a family (e.g. "WooCommerce hook writes to a
log") written for one set is not repeated in another. Each project is a folder
`<set>/<project>/` with its own `stonekeep.config.json` and, when it reads a schema, its own
`prisma/schema.prisma` (the data map is made by `stonekeep scan` before the analysis).

## Declared scope

Languages: TypeScript (`.ts .tsx .mts .cts`), JavaScript (`.js .jsx .mjs .cjs`), PHP (`.php`).
The analysis reads the code as text and never runs it.

**Sources** (where personal data comes from):

- a record of an entity of the data map: Prisma (`prisma.<model>.findUnique / findFirst / findMany /
…OrThrow / create / update / upsert`), TypeORM (`getRepository(Entity)`, `Repository<Entity>`,
  `Entity.findOneBy` on a BaseEntity), Sequelize (`Model.findByPk / findOne / findAll`), Drizzle
  (`db.select().from(table)`, `db.query.<table>.findFirst`), and any parameter or variable whose
  declared type is the entity (`order: Order`);
- a request: Express and routers (`app.post(path, (req, res) => …)`, `req.body / query / params`),
  Fastify (`request.body`), Next.js (`export async function POST(request)` with `await
request.json()` or `formData()`, `NextApiRequest`);
- WooCommerce: `wc_get_order()`, `new WC_Order()`, `wc_get_customer`/`new WC_Customer()`, getters such
  as `get_billing_phone()`, `get_billing_email()`, `get_shipping_address_1()`,
  `get_customer_ip_address()`; the order or order id given to hooks `woocommerce_checkout_order_processed`,
  `woocommerce_new_order`, `woocommerce_thankyou`, `woocommerce_payment_complete`,
  `woocommerce_order_status_*`; `$_POST`, `$_GET`, `$_REQUEST`;
- PrestaShop: `hookActionValidateOrder($params)` (`$params['order']`, `$params['customer']`),
  `hookActionObjectOrderAddAfter`, `hookActionObjectCustomerAddAfter` (`$params['object']`),
  `new Address(…)` (`phone`, `phone_mobile`, `address1`, `postcode`, `city`, `firstname`,
  `lastname`), `new Customer(…)` (`email`, `firstname`, `lastname`, `birthday`),
  `$this->context->customer`, `Tools::getValue('…')`.

A field is personal when the data map says so, or, without a data map entry, when its name says so
by the built-in rules (`phone`, `telefon`, `email`, `pesel`, `nr_konta`, …). `number`, `numer`,
`total`, `kwota`, `status`, `sku`, `id` are not personal.

**Sinks** (where it goes):

| Kind        | Calls                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `log`       | `console.*`, pino, winston, `logger`/`this.logger` objects, names in `flows.loggers`; PHP `error_log`, `wc_get_logger()->…`, `WC_Logger`, `PrestaShopLogger::addLog`, PSR-3 `$this->logger->info()`                                                                                                                                                                                             |
| `ai`        | `openai` (`chat.completions.create`, `responses.create`, `embeddings.create`), `@anthropic-ai/sdk` (`messages.create`), `@google/generative-ai` (`generateContent`), `@google/genai`, LangChain chat models (`invoke`, `stream`), `ai` (`generateText`, `streamText`), HTTP to a known AI address; PHP `OpenAI::client()->chat()->create()`, `wp_remote_post`/curl/Guzzle to a known AI address |
| `analytics` | Segment (`track`, `identify`), PostHog (`capture`, `identify`), Mixpanel (`track`, `people.set`), Google Analytics measurement protocol                                                                                                                                                                                                                                                         |
| `http`      | `fetch`, `axios`, `got`, `undici`; PHP `wp_remote_post/get/request`, `curl_setopt(…CURLOPT_POSTFIELDS…)`, Guzzle `->post()/request()`                                                                                                                                                                                                                                                           |
| `storage`   | Prisma `create/update/upsert` `data`, TypeORM `save/insert/update`, Sequelize `create/update`, Drizzle `insert().values()`; PHP `$wpdb->insert/update`, `update_post_meta`, `Db::getInstance()->insert()`                                                                                                                                                                                       |
| `export`    | `fs.writeFile(Sync)`, `appendFile(Sync)`, `createWriteStream().write()`; PHP `file_put_contents`, `fwrite`, `fputcsv`                                                                                                                                                                                                                                                                           |

The recipient is named by the configuration (`flows.targets`, keyed by the constant or environment
variable that holds the address), by the SDK, or by a known AI or analytics address. A URL is never
shown.

**What is followed:** variables, reassignment, destructuring (also `...rest`), object and array
literals, spread, nested properties, template strings and concatenation, arguments and return values
of functions of the project, across files (imports, `require`, PHP `include` is not needed: functions
and classes are found by name), class fields (`this.x`), callbacks of `map/forEach/then`, hooks
registered with `add_action`/`add_filter`.

**Transformations:** masking (`mask…`/`redact…` functions, `.slice(-4)`, `replace(/…/, '*')`,
`substr`), hashing (`crypto.createHash`, `bcrypt`, `hash('sha256', …)`, `md5`, `sha1`, `password_hash`),
encryption (`createCipheriv`, `openssl_encrypt`, `encrypt…`). Deletion (`delete x.phone`,
`unset($a['phone'])`, `omit`, `const { phone, ...rest } = order`, `{ ...order, phone: undefined }`)
removes the field: the rest is no path for it.

**Not in scope** (the analysis must list these under "zakres analizy", never drop them silently):
computed property names, `eval`, `new Function`, `Reflect`, `call_user_func` with a computed name,
`$obj->$name`, `$$var`, unknown wrappers from outside the project, languages other than the three
above.

## Labels

A label is a comment **on the line where the sink call starts** (the line of the callee, e.g. of
`logger.info(` or of `$logger->info(`):

```ts
logger.info({ phone: order.phone }); // EXPECT: contact -> log
await ai.messages.create({ messages: [{ role: 'user', content: prompt }] }); // EXPECT: contact -> ai; identity -> ai
analytics.track({ userId: sha(user.email) }); // EXPECT: contact -> analytics [hash]
logger.info({ number: order.number }); // EXPECT-NONE
logger.info(req.body); // EXPECT-REVIEW: log
send(obj[key]); // EXPECT-GAP
```

- `EXPECT: <category> -> <sink> [<transform>]`, several separated by `;`. One label per category
  and sink on a line, however many fields of that category arrive there.
- Categories: `contact`, `identity`, `location`, `government_id`, `financial`, `online_identifier`,
  `demographic`, `health`, `special_category`, `credential`.
- Sinks: `log`, `ai`, `analytics`, `http`, `storage`, `export`. Transforms: `mask`, `hash`, `encrypt`
  (none written: the value is sent as it is).
- `EXPECT-NONE`: a sink call where no personal field arrives. A finding there is a false positive.
- `EXPECT-REVIEW: <sink>`: personal data may arrive but its fields cannot be known from the code
  (e.g. a whole request body). Counted apart, never as a correct automatic answer.
- `EXPECT-GAP`: a construct outside the scope. It must appear in "zakres analizy".

## Counting

- A positive label is a true positive when a finding has the same line, sink kind, category and
  transforms; otherwise a false negative. A finding marked "needs review" on a positive label counts
  as manual review, not as a true positive.
- A finding on a line with `EXPECT-NONE`, or on a line without any label, is a false positive.
- A false negative inside a file or construct listed in "zakres analizy" is also counted as an
  analysis gap.
- Precision = TP / (TP + FP), recall = TP / (TP + FN), per language and per set.
- A gap label counts as listed when "zakres analizy" names that line. The column "gaps near" also accepts
  the three lines above it, where the value was read before it was sent.
- "asked on NONE": a question for a person on a line where nothing personal arrives. It is no false
  positive, but it costs somebody's time.
