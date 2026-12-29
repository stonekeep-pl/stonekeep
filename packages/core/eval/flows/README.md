# Measuring `stonekeep flows`: data paths in code

**Synthetic data. The labels were written by the authors of the test projects and need an external
review.** These numbers say how the analysis does on small invented projects within its declared
scope. They are not an accuracy for real projects.

```bash
pnpm --filter @stonekeep/core run build
node packages/core/eval/flows/run.mjs                 # all sets
node packages/core/eval/flows/run.mjs --set dev       # one set; --json <file> for raw results
```

`node packages/core/eval/flows/fixes.mjs` prepares a fix for every log and AI path of the same projects and
ends with 1 when a fix changes another path, gives code that cannot be parsed, takes away more than the
field, or is refused although the path was marked as fixable. It writes nothing. `pieces.mjs` compares the
text before and after without asking the analysis: each piece that is gone has to be one value.

## Sets

| Set            | Who wrote it                                                                           | Used for                                     |
| -------------- | -------------------------------------------------------------------------------------- | -------------------------------------------- |
| `dev`          | the author of the analysis                                                             | development: errors here are fixed           |
| `control-1`    | another author, without reading the analysis                                           | measured once, then spent                    |
| `control-2`    | another author, before the errors of `control-1` were read                             | measured once, then spent                    |
| `control-3`    | another author, before the errors of `control-2` were read                             | measured once, then spent                    |
| `py-dev`       | an author who did not read the analysis; its errors were open while Python was written | development of Python: errors here are fixed |
| `py-control-1` | another author, before the Python front end existed                                    | measured once, then spent                    |

A held-out set counts once: the first measurement, before anybody looked at its errors. After that its
errors were read and fixed, so later numbers on it say only that nothing got worse. All authors are
language models working from this page, so the sets are less independent than real projects.

Sets are split by project and by template family: a family (e.g. "WooCommerce hook writes to a
log") written for one set is not repeated in another. Each project is a folder
`<set>/<project>/` with its own `stonekeep.config.json` and, when it reads a schema, its own
`prisma/schema.prisma` (the data map is made by `stonekeep scan` before the analysis).

## Declared scope

Languages: TypeScript (`.ts .tsx .mts .cts`), JavaScript (`.js .jsx .mjs .cjs`), PHP (`.php`), Python
(`.py`, see [Python](#python) below).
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
`substr`; a number with every digit covered, as in `phone.replace(/\d/g, '*')`, is no path at all: the label of
`control-1/js-cjs-legacy-orders/orders.js:14` was `contact -> log [mask]` until 2026-12-27 and is `EXPECT-NONE`
since), hashing (`crypto.createHash`, `bcrypt`, `hash('sha256', …)`, `md5`, `sha1`, `password_hash`),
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

## Results

First measurement of each held-out set, on the commit named, before its errors were read. Targets:
precision at least 0.95 and recall at least 0.90, per language.

| Set, commit            | Language | Positive | Negative | TP  | FP  | FN  | Precision | Recall    | Gaps listed (near) | Questions found | Share for a person |
| ---------------------- | -------- | -------- | -------- | --- | --- | --- | --------- | --------- | ------------------ | --------------- | ------------------ |
| `control-1`, `1517402` | TS       | 55       | 44       | 55  | 3   | 0   | **0.948** | 1.000     | 1/3                | 0/2             | 0.000              |
|                        | JS       | 29       | 22       | 25  | 2   | 4   | **0.926** | **0.862** | 3/4                | 1/1             | 0.152              |
|                        | PHP      | 67       | 47       | 66  | 2   | 1   | 0.971     | 0.985     | 1/4                | 1/1             | 0.013              |
|                        | all      | 151      | 113      | 146 | 7   | 5   | 0.954     | 0.967     | 5/11               | 2/4             | 0.034              |
| `control-2`, `43580c2` | TS       | 51       | 41       | 46  | 3   | 5   | **0.939** | 0.902     | 3/4 (3/4)          | 3/3             | 0.063              |
|                        | JS       | 63       | 45       | 61  | 6   | 2   | **0.910** | 0.968     | 5/6 (5/6)          | 5/5             | 0.052              |
|                        | PHP      | 54       | 41       | 54  | 5   | 0   | **0.915** | 1.000     | 3/5 (4/5)          | 4/4             | 0.047              |
|                        | all      | 168      | 127      | 161 | 14  | 7   | **0.920** | 0.958     | 11/15 (12/15)      | 12/12           | 0.053              |
| `control-3`, `2a2046c` | TS       | 58       | 42       | 57  | 1   | 1   | 0.983     | 0.983     | 4/5 (4/5)          | 4/4             | 0.090              |
|                        | JS       | 53       | 43       | 53  | 1   | 0   | 0.981     | 1.000     | 5/5 (5/5)          | 5/5             | 0.128              |
|                        | PHP      | 44       | 45       | 44  | 0   | 0   | 1.000     | 1.000     | 5/5 (5/5)          | 5/5             | 0.086              |
|                        | all      | 155      | 130      | 154 | 2   | 1   | 0.987     | 0.994     | 14/15 (14/15)      | 14/14           | 0.103              |

Bold: the target was missed. The targets were met on the third fresh set, after the errors of the first
two had been fixed. Over all three first measurements together: 461 of 474 paths found, 23 false
positives, precision 0.952 and recall 0.973. Each set was measured on a different state of the code, so
that sum describes the road, not one version.

Known errors that stay:

- names the rules read as personal although they are not here: `cardNo` of a library card, `position`
  of a job, `treatment`;
- `request.ulica` typed by the user is reported as an address; the label says it is none;
- a key chosen by a person at run time over known fields is sometimes reported as a certain path of the
  parent object and not as a gap;
- fields of objects kept in a `Map` that is a class field are lost;
- an object without a declared type, sent whole after `...rest`, is not split into its fields.

An independent session measured `4ef1964` with its own set, written before its author read the engine
(114 positives, 74 negatives; the set is not in this repository):

| Language | Precision | Recall |
| -------- | --------- | ------ |
| TS       | **0.800** | 0.930  |
| JS       | 1.000     | 1.000  |
| PHP      | 0.975     | 0.975  |
| all      | **0.909** | 0.965  |

## Python

Python has two sets of its own, both of invented shop projects: Django, Django REST Framework, Flask, FastAPI,
SQLAlchemy, SQLModel and scripts with psycopg. A project keeps its schema where such a project has it, in
`models.py` or in a `.sql` file, and the data map is made by the scan as for the other languages.

```bash
pnpm --filter @stonekeep/core run build
node packages/core/eval/flows/run.mjs --set py-dev --errors
node packages/core/eval/flows/run.mjs --set py-control-1
```

`py-control-1` was committed (`b98519b`) before the front end was written and was not opened while it was
written; of its manifest only the first lines with the names of the project families were seen. It was
measured once. `py-dev` was written by a language model that did not read the analysis and was then used
for development, so its number says only that nothing got worse.

| Set                               | Positive | Negative | TP  | FP  | FN  | Precision | Recall | Gaps listed | Questions found |
| --------------------------------- | -------- | -------- | --- | --- | --- | --------- | ------ | ----------- | --------------- |
| `py-control-1`, first measurement | 80       | 65       | 74  | 0   | 6   | 1.000     | 0.925  | 5/6         | 5/5             |
| `py-control-1`, after two repairs | 80       | 65       | 76  | 0   | 4   | 1.000     | 0.950  | 6/6         | 5/5             |
| `py-dev`                          | 194      | 178      | 190 | 0   | 4   | 1.000     | 0.979  | 14/15       | 8/8             |

The first line is the number to use. What the held-out set found:

- 4 misses are one rule: the address a mail is sent to (`send_mail(…, [klient.email])`, `msg["To"]`) is
  labelled as contact data given to the mail server. The analysis counts the subject and the text of a mail
  and not its recipient, as it does in PHP. This stays, and the label is left as its author wrote it.
- 2 misses were an error, repaired afterwards: an object of a data class with methods of its own lost its
  fields when the function that built it had a parameter typed as a model.
- 1 gap was not listed and is listed now: `setattr(obj, name, value)` with a name chosen at run time and a
  value of a person, on an object that held no data before.

Changes made to `py-dev` after it was written, each a decision about a label and not about the analysis:
a field `numer` beside `ulica` and `miasto` was renamed to `nr_zamowienia` in two projects, because the
scanner reads it there as a house number; one upload to S3 was relabelled from `export` to `http`.

Misses that stay in `py-dev`:

- `sklep_adres.ulica`: the scanner does not take the column of a table named after the shop for personal;
- three parameters without a type that nobody in the project calls with data: the label expects data by
  the name of the parameter (`adres`, `haslo`).

Both sets were written by language models from a description of ordinary shop code. No real Python project
was measured.

**Time.** A generated project of 300 Python files (10 Django apps and their 10 empty `__init__.py`, 15 630 lines that are not empty, 70 paths), every run a new process, on
the laptop named under [Time](#time), with other jobs of the project idle: the scan 0.36 to 0.48 s, the analysis 1.24 to 1.39 s in three runs, 216 MB at most. Under the load of another evaluation the same run took 12 s and 20 s.

## A real large project

WooCommerce 11.3.2 itself: 3205 PHP and 338 JavaScript files, read only and not part of this repository.

**Precision.** On `be49472` all 62 paths that were no question were judged from the source, by one reader,
by a rule fixed beforehand: true means that the named field is personal data and that the value can
really reach the place. 50 were true, **0.81**. Of the 12 false ones 8 are no data of a person (bank details
of the shop itself, keys of the API, the handle of a product) and 4 do not get there.

This is the number to use. Repairs made for those errors came afterwards, and the code they were made on
cannot judge them: `37e252c` had 52 of 62 (0.84). With the rule about boxes of mixed data, and with two
spellings of one model counted once, there are 54 such paths, 44 of them true (0.81). 9 of the other 10 are
no data of a person. One does not get there and is still reported: a row for the table of orders, read by
a key that comes from another table (`DatabaseUtil.php:318`).

Recall is unknown, because nobody has listed what there is to
find, and the 222 questions were not judged.

**Time and memory.** Three runs of `37e252c`, each in a new process and with nothing else running, on the
laptop below: 48.9, 45.0 and 45.4 s (target 60 s), peak 2.2, 2.2 and 2.4 GB (target 2 GB, **missed**). All
files were read.

## Time

```bash
node packages/core/eval/flows/perf.mjs --runs 20 --json result.json
```

Measured on 2026-12-19 on one laptop with no other job of the project running: 12th Gen Intel Core
i5-1235U, 16 GB of memory, Windows 11 Home, Node 26.15.0. The generated project has 400 files and 50 889
lines that are not empty (22 509 TypeScript, 11 616 JavaScript, 16 764 PHP) and 198 known places; every
run had to find all of them. Each run is a new process of the built command. Target: p95 at most 30 s.

| Command                              | Runs | p50   | p95   | Slowest |
| ------------------------------------ | ---- | ----- | ----- | ------- |
| `stonekeep flows`                    | 20   | 5.5 s | 6.3 s | 7.0 s   |
| `stonekeep flows --base <a version>` | 20   | 5.4 s | 8.1 s | 10.6 s  |

The second analysis of a `--base` run is cheaper than the first, because the process is already warm. The
runs are not equally fast: they were slower in the second half of the first series and at the start of
the second, for a reason that was not looked into, so do not compare the two medians with each other. The generated code is
regular; tangled code of the same size takes longer, see the large project above.
