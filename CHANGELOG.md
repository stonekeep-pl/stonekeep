# Changelog

## 0.10.0 (2026-12-27)

### In short, for a project on 0.9.0

**What is dangerous in 0.9.0.** `stonekeep delete --apply` and `stonekeep export` of 0.9.0 and earlier can reach rows of
other people ([GHSA-xcqr-f4x9-fp5q](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)):

- a `subject.key` that is not unique deleted every person with that value;
- every foreign key to a person counted as ownership: deleting an employee deleted the orders she had packed, and a key
  inside the table of people with `ON DELETE CASCADE` deleted other people;
- lines of a retained invoice were deleted when they also pointed at an order;
- `ON DELETE CASCADE` deleted rows in another schema and in tables with `exclude: true`, and no plan named them;
- two people with one Stripe customer: erasing one erased both;
- an `export` held rows of other people.

Do not run these two commands of 0.9.0 on data you need. `scan`, `check`, `init`, `porady`, `dokumenty` and `ropa` only
read files of the project and are not affected. This version is the fix. Whether npm serves it already is what
`npm view @stonekeep/cli version` says; a command without a version (`npx @stonekeep/cli`) can also start an older copy
that npm has on the disk, so name the version: `npx @stonekeep/cli@0.10.0`.

**What changes for you.** The details are in the two sections that follow.

1. `delete --apply` needs the plan a person saw: a dry run first, then `--apply --plan <code>`. Without `--plan` nothing
   is changed (exit code 2). A row that is not certainly hers is a question; a dry run with open questions ends with 5.
2. A plan and a deletion report of 0.9.0 are read, and neither is accepted: `--apply --plan` with the old plan changes
   nothing, and `request-status` does not close a request over the old report (exit code 4).
3. `check` can be red on code nobody changed, because more fields are recognised. Run `scan`, look at the difference and
   commit the map. A CI file of 0.9.0 without a version meets this on the day of the release.
4. `delete`, `export`, `discover`, `mask`, `breach` and `evidence` need packages that no longer come along (`pg`,
   `@faker-js/faker`, `better-sqlite3`). A command that lacks one changes nothing and prints the line to install it.
5. `scan` and `check` speak Polish; `--lang en` or `"language": "en"` brings English back. Scripts read `--format json`.
6. 0.9.0 refuses the settings and, in some projects, the map that this version writes: update the whole team together.
7. Node.js 20.19, 22.13, 24 or newer.
8. A consent ledger of 0.9.0 is read as it is. Its first new entry adds columns and leaves `<file>.kopia-0.9.0` beside it.
9. The consent banner of `@stonekeep/react` asks more of your backend (see "The consent banner stores and sends
   nothing" below).
10. Documents made by `dokumenty` and `ropa` of 0.9.0 should be made again.
11. `apiBase` or an Auth0 `domain` outside the provider's own addresses needs `STONEKEEP_TRUSTED_HOSTS` (see "A project
    that somebody else wrote"). So does an Auth0 account whose `clientId` comes from a file or from a variable
    without `AUTH0` in its name.

**What is new.**

- `stonekeep pr --base <ref>` and `stonekeep wydanie --base <ref>`: what a change or a release does to personal data,
  in Polish, for a pull request and for the client. `stonekeep flows` follows personal data through TypeScript,
  JavaScript and PHP code. `stonekeep policy --init` starts the record of purposes, owners and recipients per field.
- `stonekeep report create`, `report sign` and `report verify`: a report for the client, signed, with a manifest.
- `stonekeep request-status`: can the request be closed? With manual steps, a deadline and decisions of a person.
- Connectors for GetResponse and Fakturownia, and `export --with-providers`.
- `stonekeep migracja` and `stonekeep odlacz`: full field names in the map, and a way to take Stonekeep out again.
- The GitHub Action has the inputs `base` and `cli`, and runs the version it belongs to.
- MySQL and MariaDB for `discover`, `export` and `delete`, and `stonekeep shop config` for the database of WooCommerce
  or PrestaShop (see "MySQL and MariaDB" under "New").
- One row is in one question of a run, and no answer about something else takes a row of another customer (see
  "Whose row it is, where a number alone does not say" below).

### Whose phone it is

- **A phone in her address book no longer counts as hers.** An e-mail or a phone in any row that belongs to her was
  taken for a value of hers. With a parcel to a friend, the answer "to jej dane" about another table deleted the rows
  of the friend. Now only her own row, and a row that is she (one for each person by a unique key), say what is hers.
  There, a column called like somebody else (`opiekun_telefon`, `kontakt_awaryjny`, `emergency_contact_phone`) is not.
- **"Searched" means that her value was looked for.** Four places read as searched, with nothing named, although nobody
  had looked: a value of hers that a second person has too, her whole name in a column of names, her number in an array
  of numbers, and her rows in a column that `notPerson` puts aside while the column beside it says it is she. Each is
  now one line with the number of rows, and keeps the request open until a person has looked.
- Where a value from her other rows stands elsewhere, the plan names the place, keeps the request open and offers no
  deletion. `personContact` in the config says that a column of her rows always holds her own address or phone.

### From a trial on ten databases nobody here had seen

- A plan that clears a person whose record is kept by `retain` warns that the record will no longer say whose it is,
  and gives the line with `keep`. The advice after a deletion says it too.
- A trigger is described as what it may do, also to other tables, with the tables its text writes to. Its copy made in
  the same run is no longer reported as "sprawdzono, brak danych".
- A column that is a key and is in `retain.anonymize` as well no longer ends the run with 42601.
- "zmieniono N wierszy" counts only rows that were changed, each once. `totalRows` in the JSON is that number as well.
- Reasons, stops and mistakes in the config are said in Polish in a Polish output.
- What the trial found and this version does not solve is listed in "Known limitations" of `engine.md`.

### From a second trial: somebody in a hurry who believes the program

- **A kept record loses its link only to a row that goes.** With `retain` on receipts, seven receipts of a card shared
  with a husband lost the card, although the card stayed. An anonymization cut such links as well, where nothing went.
- **A number with its kind beside it** (`model_type` and `model_id`, `notifiable_type`, `renter_type`, `author_kind`): the
  plan counts the kinds by name, offers no line that takes them all, and no answer deletes rows of several kinds. A line
  `owner: model_id` written by hand does not either, where one of the kinds is called like the table of people.
- **A place that was named is not forgotten.** `--mode anonymize` with the answer "to jej dane" deletes those rows too.
  Without an answer it stops and says the order. A run after a cleaning says that it could find nothing, and does not
  close the request.
- What the config puts aside (`owner: []`, `notPerson`) stands in every plan and report.
- An anonymization that would clear the name of the person behind a kept record asks first.

### From a third trial

- **No answer deletes a row that also holds somebody else's e-mail or phone.** "To jej dane" about a mail to three people
  deleted it for all three. Such rows are counted in the question, stay, and are named; the rest goes.
- **A key that only the config declares is no proof.** A row under it stays, whatever `sharedRows` says, when it holds the
  address of another customer or another link of it names one. The key of the table itself (`customer_id` of WooCommerce's
  list of customers) is no longer offered as the link to a person.
  `id_customer` and `id_klienta` count as such a key too: a phone in her own address no longer keeps the address.
- **A row answered "not hers" is not touched by anything in that run**: its link was cut until now.
- **A row the plan calls somebody else's stays also below a row called hers**, with the rows it needs. It was deleted there,
  even after the answer `leave`, and the report said that it had stayed.
- **A row that stays keeps what hangs below it**, over any number of tables: a post that is kept for somebody else's address
  lost its files. Only a row with a key of its own to her still goes.
- **The last word is not shorter than the truth.** "Wniosek można zamknąć" stands alone only when no text is left that
  nobody read for her name and no place that stays because somebody said so. Otherwise the lines below the verdict name
  them. The exit code stays 0; the JSON has `request.beforeClosing`.
- Earlier versions of her own card (django-simple-history) are found by her key and no longer called rows of others.
- `sales`, `sprzedaz`, `transactions` and their lines are asked about as documents of
  the books before they are deleted.
- "Usuwanie w bazie się udało: N wierszy" counts changed rows, without the kept ones.

### Grave data to a new recipient stop a change

Without a decision of the client about new recipients, `pr` and `wydanie` stop a
change (exit code 1) in which the code sends a number of the state (PESEL, NIP, a document number), health or another
special category, financial data or a credential to a new recipient. In earlier builds of 0.10.0 this was a question,
and committing the data map turned a stopped change into one that only asked. It stops until the recipient is
written at the field in `stonekeep.policy.yaml` (`recipients`, with purpose and owner; the recipient alone, also with
`nie ustalono`, a sign or `TODO`, is no decision) or an exception with
`rule: new-recipient` is in the rules of the base. A project that has its own decision for `new-recipient` or
`new-ai-transfer` in `stonekeep.change-policy.yaml` keeps it, milder or not. Contact data still only ask, and so does
a way that the code does not show whole, a table guessed from a name, and a service of the company itself.

The purpose and the owner that let such a change pass are printed, with a note when the same change wrote them. An
address in a constant or in a parameter of an own function counts as the recipient that it is; when the code picks one of several addresses, each of them is a
recipient of its own and needs its decision. A category or an
`ignore` for the field written in the same change does not lift the stop. A host that `flows.targets` starts to call a
service of the company is named as a change of the rules. An exception without a real owner and reason is refused.

### Flows read more

- A `SELECT` written in the code is read: tables, columns, `*`, aliases, joins and template strings, in TypeScript,
  JavaScript and PHP (`pg`, `mysql2`, `$wpdb`, PDO, `Db` of PrestaShop, `DB::select`). Its columns are followed
  through `rows`, `rows[0]`, `map` and destructuring and are fields of the table that the query names. `flows` and
  `flows --init` said nothing about such a shop before. A query that cannot be read is said to be unread first, and
  a field taken from its answer is named `pesel (z wyniku zapytania)`.
- The text of a query is also read from a variable (`$sql = …`, `$sql .= …`), a PHP heredoc or nowdoc, `sprintf`,
  `implode`, `join` of written pieces, and through `mysqli_query` and `pg_query`. The whole answer of an unread
  query that goes to a recipient outside is a question about that recipient in `pr`.
- A field that is masked in one file and passed whole in a new one is still judged by `masking-removed`, and no
  longer described as a removed mask: the item says that this is a new place without the mask.
- The host of a WebSocket (also the `ws` packages and `socket.io-client`), `Object.assign(process.env, …)`,
  `$_SERVER['NAME'] = …`, `HttpService` of NestJS, `Mail::to(…)->send(…)`, `WC()->customer`, the address and browser
  of a visitor in `$_SERVER`, a client of an unlisted package that is made with an address.
- A changed `.env` or `.env.production` that puts another outside host behind a variable through which personal data
  leave is a new recipient at the line of that file.
- A free text that a person types (`uwagi`, `komentarz`, `tresc`, `wiadomosc`) and that goes to a log is named as a
  place to look at.
- 100.64.0.0/10 is an inner address. A default in that range blocked a change before.
- `pr` places a column that a later migration adds at that migration, not at the `CREATE TABLE`.

### Answering the questions table by table

The way was there: one pasted line in `overrides` settles the open columns of one table that it names. It was easy to miss.

- `scan --pytania` and `check --pytania` show every table that waits, each with its line. Without the option the screen
  still shows twelve and says how to see the rest.
- Under the questions one sentence says what a pasted line does: only the named columns, a new column comes back, findings
  stay.
- A decision that still has the empty reason of the pasted line (`"note": "powód: "`) holds and is named by `scan` and
  `check` (as a number) until somebody writes why, and who decided. Settings without any `note` are left alone.
- The report of a change (`pr`) points to these lines when three or more new columns are open.
- Every table that waits gets its entry, also one with a single question. Before, a table with one or two questions had
  none. A column whose name or type speaks for personal data gets an entry with `"category"`, never one with `"ignore"`.
- The codes that `"category"` takes are printed once in a run, with their Polish names.
- `"category": "dane kontaktowe"` is refused in Polish in a Polish project: the message names the entry, the codes and the
  nearest one (`contact`). It was an English sentence about snake_case.
- `dokumenty`, `porady`, `ropa` and `raport` point to `scan --pytania` and say that the entry goes into
  stonekeep.config.json.
- No file format changes.

### Before you update from 0.9.0

In Polish, one page: [Aktualizacja z 0.9.0](packages/docs/aktualizacja.md).

- **A CI job written by `init` of 0.9.0 takes this version on the day it is published.** It runs `npx --yes @stonekeep/cli check`
  without a version. The wider rules find fields that 0.9.0 passed over (for example `saldo`, `darowizna`, `wywiad`), so
  `check` can exit 1 on code nobody changed. Run it locally first; then add the fields with `scan`, or pin the version in the
  workflow: `npx --yes @stonekeep/cli@0.10.0 check`. `init --ci github` writes the new workflow once the old file is
  removed; with `--force` it also writes the map and the template of the record again, and what loses lines stays
  beside the file as `.kopia-1`.
- **0.9.0 refuses files that this version has written:** a data map of version 2 or with `"incomplete": true` (written by a
  scan that did not read every schema file), a `stonekeep.config.json` with `language`, `project`, `organization`,
  `sources`, `flows` or `panel`, and a `stonekeep.connector.yaml` with a key that is new, such as `owner`, `sharedRows`
  or `unrelatedTables` (the answers of a dry run in a terminal). A map stays of version 1, which 0.9.0 reads, unless the
  project needs more: a name of the project or the organization, a column settled with `ignore`, two schemas or several
  sources; `scan` then says so and keeps the old map in `stonekeep-mapa-kopia.json`. Every
  command of 0.9.0 that reads them exits 2. Commit the files before you update, and let the whole team update together.
- **An answer about the copy saved for the text of rows without a person (`copyRows` on `tresc` and the like, for
  a comment under her post whose `user_id` is empty) no longer decides them.** Such rows are asked about once, for
  the copy and the deletion alike, with `--place table.column=hers` or `=not-hers`; before the answer they are in no
  copy, and `export` says that the saved answer no longer counts.
- **Scripts that read the text of `check` lose their numbers:** "personal data fields detected" is now "pola z danymi osobowymi: N".
  Read `--format json` (`ok`, `unmapped`) or the exit code.
- **`scan` ends with 4 when it did not read every schema file** (a file it cannot parse, a project over 25 MB, five minutes
  of work). 0.9.0 ended with 0 and wrote the map all the same; the map is still written, and the files are named. A script
  or a job that runs `scan` and stops on any code other than 0 stops there now: read `"complete"` in `--json`, or add
  `--allow-incomplete` where a partial map is enough. The CI files of `init` and the GitHub Action run `check`, whose codes
  stay the same. A project whose schemas are all read ends with 0 as before.

### Breaking or visible changes

- **The libraries have exact versions.** `yaml`, `zod` and `fflate` used to be ranges, so the same version of Stonekeep could
  bring other code from one day to the next. Now one version of Stonekeep is always the same seven packages. The price: a
  security fix of one of the three comes with our next release, not by itself. Whoever cannot wait can force a newer one
  with `overrides` of npm; we have not tried such a set.
  `@stonekeep/mcp` names its three others exactly too: `pg`, `@faker-js/faker` and `@modelcontextprotocol/sdk`. What
  those bring along themselves stays in ranges.
- **The help is Polish and short.** `stonekeep --help` names every command in one line, in groups, and
  `stonekeep <command> --help` (or `stonekeep help <command>`) prints the options of that command only. After an unknown
  option or command one line points to the help instead of the whole text. A script that read the English text of
  `--help` has to be changed; options and exit codes are the same.
- **Whose row it is, where a number alone does not say.** A number two customers share (`nr` under `UNIQUE (sklep_id, nr)`)
  is hers only with the rest of that key; without it such rows are named, never deleted or copied, and keep the request
  open. An order with the key of another customer who exists is his also below a category she made, with a declared key
  or without one: it is no longer offered for deletion as "her row that also concerns others". The question about her
  row that rows of others point at says in how many of their rows a column is emptied. Her number written another way
  (`007`, `7.0`, `+7`) is found and counted. A guest (`0`, `-1`, empty) and a customer who is gone are nobody, not
  another customer. Where his row needs hers through a link that may not be empty, the question says that her row
  stays and names `--mode anonymize`. New in the JSON of a plan: `sharedKey`, `written` and `usedBy` in `uncovered`,
  `loses` and `held` in a decision of the kind `shared`. "Hers" about a place (`--place t.c=hers`) no longer takes the
  rows of another customer that hang below those rows: they stay, the row of hers they need stays, and the request
  stays open. A row below hers whose own column of a customer is empty or names nobody (a guest order in her
  category) is a question of its own (`nobody` in `uncovered`) and is neither deleted nor copied before the answer.
  Rows the program kept itself are no longer reported as rows "the database kept in spite of the operation".
  A row below hers with the number of another customer in a column that only may name a person (`autor_id`) is his
  after every answer; `notPerson` for the column, offered in the dialog, says that it never names a customer. A place
  of more than 500 rows is no longer held as a whole: only the rows that rows of others hang below stay (`heldBelow`).
  The copy asks about a row of nobody also below a row a person put into the copy or called hers, and a guest or a
  customer who is gone behind a link of the config is nobody, as in a column without a link.

- **Reports use the words of their reader:** "Nic nie blokuje, ale N pytań czeka" while questions wait; data no longer
  kept are named; a report about a request with nothing compared is called "Raport realizacji wniosku"; both reports say
  what a signature does and does not show. The advice on offers names art. 398 ust. 1 and 2 of the Polish act.
- **`report verify` says which report lies there:** client, project, kind, case or release and the Polish time, before the
  good news. A signature is just as valid on the report of another client or on an older one. With `--client`, `--case` or
  `--release` a difference is an error with exit code 16. A signature that nobody checked is called unchecked, and another
  `--manifest-sha256` means "another report or a changed one".
- **The report for the client says only what is known:** a decision stands at the table it was made for, and a table that
  stays along with another one says so; the words of a decision are called a reason, not a proof. An error of a service
  is shown with its number and with what is known about the data, also in the appendix. A connection that was checked only against a
  stand-in is called that in the client's report. A case that says "done" for a run that is still open reads "w toku",
  with the contradiction named.
- **A command names a version that knows it.** The CI files of `init`, the commands after `npx` and the hint for a
  missing package named 0.9.0 also for `pr`, `flows` and the other new commands, and the published 0.9.0 does not have
  them: every merge request would have been red for the wrong reason. They now name the version that runs, which has
  them.
- **The GitLab job that `init` prints for copying is printed as it runs on the runner.** On Windows it said `stonekeep.cmd`,
  and after `npx` it held a second `npx`; both broke the job.
- **The day of receipt is shown beside every deadline** in `request-status`, because the deadline comes from it and anybody can change
  it in the decisions file. Fields that the program does not know there are named. A day that has not come is called that.
- **One judgement for a run:** `request-status`, `report create` and `panel plik --typ sprawa` ask the same function. So
  `request-status` also counts a step that the connector has and the run left out, and "brak" is no proof there either.
- **A consent ledger of 0.9.0 is not changed by looking at it.** `evidence verify-ledger` and `evidence export` open it read only
  and change no byte. The columns of this version are added with the first new entry, with a copy of the file beside it
  (`.kopia-0.9.0`) and a sentence that says so. Entries, hashes and the signed head stay as they were.
  `verify-ledger` without a ledger is now an error; it used to make an empty one and call it valid.
- **The consent banner stores and sends nothing that recognises a visitor before a choice.** 0.9.0 made a random id with
  the first request. Now a visitor without an account gets one with the first consent; a refusal stays in the browser, without
  an id and without a request; after everything is withdrawn the id is removed. An id that 0.9.0 made stays until then. An existing backend has to answer a `GET` without
  an id with `{ "purposes": {} }`, and a `POST` with the new state or `204`: **a choice that the backend does not confirm is an
  error that the visitor sees**, and the consent stays in force until the withdrawal has arrived. Two tabs tell each other about a change. New in `@stonekeep/core/consent`: `anonymousSubject`, which keeps the id of a
  visitor from being taken for the key of a customer.
- **The button that changes the choice covers nothing a shop needs.** It can stand in any corner (`settingsButton="bottom-right"`
  and others), and `useConsentSettingsLink()` lets a link of the shop open the settings instead. A person with a real browser
  found all three links of a fixed bottom bar under it.
- **The banner's link and error take the colour of its text** (or `--stonekeep-banner-link`, `--stonekeep-banner-error`). The
  link to the privacy policy kept the browser's blue on a dark banner: 1.56:1.
- **The visitor's last word wins.** Every decision carries the moment of the click and an order shared by the tabs
  (`occurredAt`, `sequence`); pass both to the ledger and an answer that arrives late cannot replace a newer choice. A backend that
  keeps the last arrival instead is not repaired: a late no can end over a newer yes there and stays so. One list in the browser
  (`stonekeep.consentId.choices`) holds the last choice per purpose and whether it is confirmed.
- **Without storage a withdrawal is never lost.** The id lives in the open page, so a withdrawal after a consent of this page
  always goes to the backend; "nothing to withdraw" is concluded only from an answer of the backend. A first consent that the
  backend refused takes its new id away again.
- **A withdrawal counts at once, also on the next pages.** `isGranted()` is `false` from the click on, also when the backend has
  not confirmed it; `consents` keeps the backend's state and `unsaved` lists such withdrawals. The browser keeps the no on its
  way (in `stonekeep.consentId.choices`) until the backend confirms it: the next pages and the other tabs do not use the consent
  and send the withdrawal again once. A newer consent, another id or a later grant at the backend ends it. The settings button
  then says "withdrawal not saved yet" instead of showing the banner on every page; it also stays while the backend cannot be
  reached, so a no can be said then.
- **A grant is recognised by its `since`, never by the clock of the browser.** A real Chromium showed that a clock an hour
  wrong let a consent count after a no, or sent an old no over a newer yes. Now the no remembers the `since` of the grant it takes
  back: the same `since` later means the no stands, a later one means a newer yes. A no that knows its grant is also sent as
  later than it; one that knows none and is passed over by the backend is not sent for ever: the visitor is asked again.
  **Let your backend give `since`**, the same text while the same decision stands; without it a no stands until it is confirmed.
- **A visitor known by a session keeps a no that did not arrive too**, without anything that says who it was. It is sent again
  only when the backend shows the grant it took back, so another person who signs in in the same browser is neither withheld
  nor withdrawn. A backend without `since` cannot tell two people apart: then the purpose is not used until the visitor chooses.
- **A list in the storage that cannot be read grants nothing.** The banner asks again, and each purpose counts from the answer on.
- **A first consent that the backend refused leaves no id**, also when the settings saved a no with it or two were refused at once.
- **The choice can be changed.** After it the banner leaves a button that opens the settings; `<ConsentSettingsButton>` or
  `openSettings()` puts it where the site wants. Without any of them the text no longer promises a change.
- **The banner is a region and no longer calls itself a dialog.** Tests and styles that look for `role="dialog"` have to
  look for `region` or `data-stonekeep-banner`. It takes the focus only when the visitor opens it, and gives it back.
- **All texts of the banner can be changed**, Polish ones are ready (`language="pl"`), and the language is marked.
- **Only `true` and `false` from a consent server are decisions.** `"yes"` used to hide the question.
- **`stonekeep setup` asks before the names of the schema go to the AI service**, and says to whom and how many.
  Without a terminal it sends nothing unless `--send` is given: a script that runs `setup` without `--offline` has to add it.
- **The GitHub Action runs the version of Stonekeep it belongs to** and no longer whatever is newest. `version: latest` still
  does that when you write it.
- **`stonekeep init`** names the default branch of the repository in the GitHub workflow instead of `main`, fixes the versions of
  setup-node and TypeScript, and leaves no token behind after the checkout.
- **Make the documents again if you made them with an earlier version.** A review of every legal statement against the
  sources found sentences that said more than anyone had checked. The information clause no longer says
  "we do not transfer data to third countries" when the record has no transfer (it asks you to check each provider), tells
  of the objection against direct marketing in a paragraph of its own where the data serve marketing, and asks for the
  answer to "do you have to give the data" per basis when there are several. The letter on access asks for named
  recipients and for transfers (Art. 15(1)(c) and (2)); the letter on erasure no longer says that all data were erased
  and carries the reasons, the complaint and the court when a part is kept. Fines, the freelancer's role, the DPIA
  and the periods for special categories are worded as the articles are. The record of processing and the advice say
  that the record is the controller's, not the DPO's, and that an agreement under Art. 28 is needed with whoever
  processes on your behalf, not with every recipient. In `Moja firma` the shop keeps data for claims under a legitimate
  interest, not under the contract, and "E-mail sending" is two answers: a provider in the EEA (no transfer) and one
  outside it. **An answer saved earlier is still read, but it is shown as unknown** and the console asks you to
  choose again. Nothing in a text for customers is a note to the owner any more: every open question is an `[UZUPEŁNIJ: ...]` field.
  The clause names the right to withdraw consent for health data given on explicit consent (Art. 13(2)(c) with
  Art. 9(2)(a)); the note to the owner at the head of the clause is a field to delete. A new advice points to Art. 398
  of the Polish Electronic Communications Law for offers sent by e-mail, SMS or phone, whatever the GDPR basis.
  Run `stonekeep dokumenty --force` and `stonekeep ropa` again and fill the new `[UZUPEŁNIJ: ...]` fields.
- **A record at a service is no longer taken for hers because of the address alone.** Stripe, Auth0, Mailchimp,
  GetResponse and Fakturownia deleted the only record with her e-mail; it could be somebody else's, for example after a
  restored backup. Now only the same full name proves whose it is (`identity.name` in the connector config), and only when nothing
  contradicts, such as another phone (`identity.phone`) or another record with the address; or a person answers with the
  number of the record, or with `wszystkie` for all of them. A name may stand in two columns (`identity.firstName`,
  `identity.lastName`). The dry run says why each record is taken for hers, and the code of the plan covers the records. Without `identity.name` every such record is asked about. Answers "not hers" stay in
  `stonekeep.contacts.json` as marks with a slow key (scrypt) and protect the record in every later case.
- **An answer of a service that was not asked for is never acted on.** Found by an independent attack on local
  stand-ins, before any release. Stripe and Auth0: a record returned for a search by e-mail that carries another address
  (or none) was taken for hers when the full name matched, and was anonymised or deleted; now it is never changed and the
  request stays open. Stripe: a list of invoices, subscriptions or payments with an `error` member, without
  `object: "list"`, or with a row of another customer hid an active subscription; now it stops the run. Mailchimp: any
  404 was read as "not on this audience"; now only Mailchimp's own error document titled "Resource Not Found" is, and a
  page of a proxy or another body is "nie wiadomo, sprawdź ręcznie". PayU and the Mailchimp list of audiences: an empty
  list beside `error`, `errors`, `success: false` or a status other than success is unknown, not "nothing there".
  Fakturownia: after a deletion a card counts as gone only when the list misses it and the 404 is an answer of the API
  in JSON; a page of a proxy, an empty 404 or a 404 to the deletion itself is "nie wiadomo".
- **`stonekeep panel plik` finds the person in more spellings:** names in every case of Polish grammar, invisible
  characters, look-alike letters, a phone with words between its digits, a long number in every field. The company's own
  data are let through only when `stonekeep.config.json` names exactly that value and a reason (`panel.allow`); the
  panel gets the list. The address of GetResponse in our own instruction no longer stops a file. A report that changed
  after the case report, or an assessment that does not follow from the report, is refused.
- **The period for an answer is a rule now, not advice** (art. 12(3)): `request-status --assign-to` keeps one day of
  receipt for a case, refuses one in the future or after the run, and takes more than a month only with `--reason` and
  `--told-on`. After a missed month a day is an internal one, at most 30 days ahead. The same is checked when the file is read.
- **`init --force` loses nothing:** what it replaces stays beside the file as `.kopia-1`, `.kopia-2` and so on.
- **The first day is easier:** a Laravel shop is told `php artisan schema:dump`; a place that cannot be written to is named
  without a stack trace; a category that no rule knows is named and does not count as confirmed; and `init` ends with the
  way to the request of a person (`setup`, `discover`).
- **The template of the record knows no legal basis:** it says `TODO`, the record counts it as open, and the notice for
  people asks for it instead of concluding something.
- **"Not found" at GetResponse and Fakturownia is no "not there":** nobody says how they compare capital letters, so the
  result names the forms that were searched.
- **Every place a connector declares stands in every result**, also when nobody was found or nothing could be searched:
  a request no longer reads as finished about a place nobody looked into. **A request that closed before may stay open
  now.** Fakturownia: an empty answer of the search by the shop's customer number is not taken as proof; on a trial
  account it missed cards that were there. Stripe: cards and bank accounts saved the older way are read and counted, not
  deleted. `request-status` names the places an older report is silent about.
- **Who decides:** the controller, so the client; the IOD advises. `stonekeep panel odpowiedzi` reads answers of the
  role `administrator danych` and shows the opinion of the IOD beside them. The opinion changes no answer. Files of an
  older panel, where the IOD answered, are still read, and the command says so. The examples tell it the same way.
- **Legal texts checked against the sources of 20 December 2026:** invoices in KSeF have their own period (art. 112aa),
  the example counts five years from the end of the year in which the tax was due, what stays in Stripe is no longer
  called anonymised, and `request-status --due` refuses a day later than the three months of art. 12(3).
- **`stonekeep init`** leads once through `scan`, `check`, `flows`, `pr` and `wydanie`, with commands that fit this
  project, and says which name the report will use and where it comes from. It speaks the language of the settings. Its CI files name one version of Stonekeep,
  and judge every pull or merge request with `pr`. A file of an older version keeps working; `init` says what it lacks.
- **`stonekeep flows --init`** writes the section `flows` with the recipients that the code names, as a proposal.
  Without the section, `flows` says so in Polish. `scan` and `check` point to `stonekeep migracja` when the map is old.
- **An early end names the services.** When `export --with-providers` stops before they were asked, or after they were read
  and before a file was written, it says which, also in `--json` (`providersNotAsked`).
- **The dry run of `delete`** names the services that are searched by the address alone, and proposes the lines
  for the name and the phone with the columns of this project, so that fewer records have to be asked about.
- **Reports for a client:** dates read "20 grudnia 2026" everywhere, verdicts and headings are never broken inside a word,
  and a simulation says so beside each result.
- **Fields of two schemas are two fields.** `auth.users.email` and `app.users.email` had one entry and one
  decision. Now the schema (SQL, Prisma, TypeORM), a named data source (`sources` in the config) and the
  owner of the map (`organization`, `project`) are part of the identity. Such a map is written as version 2,
  which 0.9.0 refuses; other projects keep version 1 and their ids. Maps of 0.9.0 are read. An old name
  that fits several fields counts for none of them, and `check` says so in Polish.
- **A deletion plan approved before this version has to be looked at again.** The code of a plan now also holds
  the text of everything that runs by itself in the database, so an old code never fits.
- **A plan is stale once data of the person stands in a place that the plan did not name**, for example in a table of
  another schema that was empty when the plan was made, or in a log. The run stops before the first change and asks for a
  new plan. Before, the place was named only after the deletion. More rows in a place that the plan named change nothing.
  When the run had no time to search some places, the stop says so, names them and `searchTimeoutMs`.
- **`stonekeep migracja`** writes the full names into the map, the config, the policy and the record: a preview
  first, `--apply` with a backup, `--undo`. An unclear name is left open and listed.
- **`pr` and `wydanie` follow personal data between functions and files, in TypeScript, JavaScript and PHP.** Until
  now they read one function of TypeScript at a time, so they missed what `flows` found. More pull requests can
  stop on a ban of the client. A file that time ran out for is a gap now also when the change does not touch it,
  because a path can lead through it. Tests and minified libraries are named as not read.
- **`flows` names more recipients.** 16 companies a Polish shop uses (Stripe, PayU, Przelewy24, SMSAPI, mail and others)
  are known by package or address. A host written in the code is named. A package on no list that gets personal
  data is a question, "nieznany odbiorca: pakiet X"; until now it was only a counted gap. `targets` takes hosts and packages.
- **A ban on one of several tables that the code may mean** gives "nie wiadomo" and exit code 1, with the line of
  `flows.models` that settles it.
- **`stonekeep migracja` carries the decisions about paths** (`stonekeep-flows-decisions.json`), also when a model was
  renamed. The id of a path no longer depends on the data map; decisions under an old id still count.
- **Names are read with the table, the neighbouring columns and a short comment.** Contact data of warehouses
  and devices is reported less often, unclear names in tables about people more often. The tax number of a
  business partner (`kontrahenci.nip`) is now a question instead of a finding.
- **No column of a table about people is passed over in silence.** It is found, asked about, or only keeps the
  row in order (keys, dates of the row, counters, plain flags). **Any other table is "not assessed"** until a person
  has said once that it holds nothing personal. The list is longer; it is grouped per table, and one decision settles
  a table: `"wizyty.{wywiad,uwagi}": { "ignore": true }`. `scan`, `check` and `init` count the tables that wait.
  `mask`, `delete` and `breach` keep the narrow list, because they read a question as "yes". Lists of goods and codes,
  tables of keys and columns that keep the rows in order are named in the output (`passedOver`).
- **Fewer questions.** Amounts, counts, dates and kinds in a table about people are stated once as part of the record and no
  longer asked about one by one; they stay data of that person. An amount is financial data only where the name or the table
  says pay, debt, balance or income, so `donations.amount` leaves the map. Amounts of contributions, deductions and bonuses
  stay questions, and so do gross and net without goods, an order or an invoice. Lines, payments and returns belong to the
  person who ordered, by the names of the keys too. `pr` and `wydanie` name such columns that are new in one line.
- **A column is new in `pr` and `wydanie` when its table did not have it.** The name used to count as old when the same word
  stood anywhere in that file, and a new column in a table that nobody has assessed was not named at all.
- **`scan` and `check` speak Polish** unless the project says `"language": "en"` in `stonekeep.config.json` or the command has
  `--lang en`. JSON and SARIF stay as they were. What the scanner says about a single broken file is still English.
- **One meaning has one name in `przejrzystosc` and `wydanie`:** `--role`, `--reason`, `--due`, `--date`, `--datamap`, `--out`
  and `--release` (the name of the new version). The old names work.
- **An earlier report in the project folder is no change of the project**, so the next report of a release no longer calls a
  committed version a draft. Reports that wait for answers say how these come back into the next one.
- **`porady` and `breach` follow the same order for the language** as `scan` and `check`. `breach` spoke English by default.
  What the parser says about a broken file, and the refusals of `delete`, `mask`, `export`, `breach` and `request-status`, are in
  Polish. JSON and SARIF keep the words of the parser.
- **Without a data map, or with a damaged one, the commands say in Polish what to do.** It is the first thing that somebody new
  can meet. `--lang en` and `language` in the configuration keep the English sentence.
- **An answer goes stale when the column can hold more.** A date that became a text, or a code that became a sentence: `pr` and the
  report of a release say "typ pola zmienił się od odpowiedzi: date → text", show the earlier answer, and a person decides again. A few
  characters more, `int` to `bigint` or a narrower type ask nobody, and neither does more room for a telephone or an e-mail, which
  have their form. JSON, XML or a list where there was a plain value asks, also after `varchar(255)`. Lengths in Prisma
  (`@db.Char(11)`) and TypeORM (`length: 11`), enums and domains of PostgreSQL are read for this; recognition does not change. A
  column that gets a new name and a new type in one change is asked about with its earlier answer.
- **`panel` has the option names of the other commands:** `--type`, `--report`, `--status`, `--person`. The old names work.
- **A linked folder with a schema is named.** `scan` and `check` do not follow a link such as `prisma` that leads outside the
  project, and they say so now.
- **The name of the project in a report** comes from the settings, from `package.json` and only then from the folder. One
  line says which, unless somebody chose it.
- **`pr` and `wydanie` read the TypeScript in Vue, Svelte and Astro components**, on the right lines. The markup is not read:
  a component whose markup changed is named, and one whose script stops being TypeScript in the change stops it.
- **The first comparison is a comparison.** Where the earlier version had no data map, `pr` and `wydanie` read its schema
  instead of calling every field new. Where that cannot be done, the report says that it is a first list.
- **A column settled with `ignore` comes back when its type lets in more**, such as an amount that became a text. The
  map keeps the type, so a project with such decisions gets a map of version 2. Older maps ask nothing. `scan` says so
  once and keeps a copy for `migracja --undo`. **Do not mix this version and 0.9.0 in one team:** 0.9.0 refuses such a
  map, and its `scan` writes one without the types; `check` notices that and says so.
- **The telephone or IP address of a department, a warehouse or a device is now a question**, not a finding. An
  entry in an existing map stays valid.
- **The advice no longer speaks of PESEL for a field that holds only a NIP** or a document number. Each kind
  of number has its own text.
- **SQL columns named `key`, `index`, `period`, `exclude`, `fulltext` or `spatial`** without quotes were
  taken for an index line and left out without a word. They are read now, so a scan can show new fields.
- **The advice on the record of processing (Art. 30) names the adopted change:** once the new Art. 30(5) is
  in force, most companies under 1000 people keep the record only for high-risk processing. The rule of
  today still comes first; the date enters after publication in the Official Journal.
- **`stonekeep delete` and `export` no longer take lists for people.** The address of a customer "concerned other
  people" because it lies in a country, and her cart because it has a language, so every request in a shop such as
  PrestaShop had questions and no copy was made. A lone column `name`, `nazwa`, `title` or `label` does not make a
  table of people any more; the name of a role, a surname, a birth date, or a name beside an e-mail, phone, address or
  login does. `unrelatedTables` counts here too. A small number that equals hers in a column such as
  `currencies.decimals` is named (`byChance`) and no question; so are the lists in which no name was looked for
  (`lists`). A table without a row is named (`empty`) instead of asked about. A row that names another person stays one.
- **No answer about something else deletes, changes or copies a row of another customer.** A row that its own key
  gives to somebody else (`klient_id = 2`, with a key or without one) is never pulled in over a link of the config or
  one the program infers, nor through a list she added an entry to; a copy never holds it. Her pointer to a list
  (`kraj_id`) is no longer taken for a number of hers.
- **Evidence of people in a table outweighs its name.** A birth date, a state number, a name that is no label, an own
  e-mail or phone make a table one of people also when it is called `zespol`, `sklep` or `workspace`. A carrier with
  a phone of its own is a question now.
- **`delete` and `export` ask before they write your answers** into `stonekeep.connector.yaml`. They show the lines and
  keep the file as it was beside it (`stonekeep.connector.yaml.kopia-1`). The dry run wrote them without a word and
  ended with "niczego nie zmieniono"; it speaks of the database now and names the file. **0.9.0 does not read a file
  with such answers** (`owner`, `sharedRows` and others): go back to the copy for it. Ctrl+D at a question ends the
  command with exit code 5 and a sentence, not a stack trace.
- **MCP `dry_run_delete`** without settings uses only the `stonekeep.connector.yaml` in the workspace
  root, with `STONEKEEP_DATABASE_URL` and no SaaS connectors. List other configs in
  `STONEKEEP_MCP_DRY_RUN` (the list replaces the default); `off` disables the tool.
- **`stonekeep breach --json`**: `risk` is `unknown` instead of `low` when no personal-data column was
  found. `discoveredAt` and `notifyBy` are `null` until you give the moment the controller became
  aware of the breach (`--aware`; `--discovered` still works). A date without a time is refused.
- **`stonekeep delete`** names `postgres` and `consent-ledger` are reserved and cannot be used for a
  SaaS connector. `--saas-identity` for a connector that is not configured is an error.
- **`stonekeep delete` could change data nobody named. 0.9.0 has these faults too; upgrade before
  the next deletion:**
  - A `subject.key` that is not unique deleted **every** person with that value. Now exactly one row
    must match, and it is locked. Nobody or several people: the run stops before any change, with the
    headline `ZATRZYMANO` and the new exit code 5, also in a dry run. Until now "nobody" was `COMPLETED`
    with exit code 0.
  - `ON DELETE CASCADE` from another schema deleted rows there, and neither the plan nor the report
    named them. Such a deletion is now refused before it starts.
  - Tables with `exclude: true` lost rows through the same cascade, although the documentation said they
    are never changed. Refused as well; the documentation is corrected.
  - **Every foreign key to a person counted as ownership.** Deleting an employee deleted the orders she had
    packed, deleting an administrator the goods he had added. A key inside the table of people with
    `ON DELETE CASCADE` (`referred_by`) deleted other people. Lines of a retained invoice were deleted when
    they also pointed at an order. Two people with one Stripe customer: erasing one erased both. An
    `export` held other people's rows.
- **A key declared in the config is not followed over numbers of several kinds of people** (`osoba_id` with
  `osoba_typ`). With such a config of 0.9.0, `export` and `delete` for customer 1 took the rows of supplier 1.
  The rows are now left alone and listed. See "One number, several kinds of people" in
  `packages/docs/engine.md`.
- **`export` shows its plan before the file** and leaves out rows that a column without a foreign key gives to
  somebody else, with everything below them.
- **Questions and the warning also count the rows below a shared row.** An answer "nothing of these people
  here" that a key contradicts is not saved, and the reason is shown.
- **"Delete the shared rows" covers only the rows it was asked about.** When a later answer says that more
  rows are the person's own, the earlier answer is taken back and asked again with all of them.
- **A row that only a text gives to somebody else is a question, not a deletion.** A reply in her thread
  signed `autor: Bartek`, or signed by nobody, was deleted with "można zamknąć" and exit code 0. Her number in
  a column such as `dotyczy` was not mentioned. Both now keep the request open and name the column and the
  rows. Settle a column once with `sharedRows` or `notPerson`.
- **`export` exits with 4 when the copy is not complete.** The file is written, and the screen and
  `manifest.json` (`complete`, `missing`) say where rows may be missing. Scripts that expect 0 must decide.
- **`export` asks about rows of the person that also point at somebody else**, once for each column: keep them
  or leave them out (`tables.<table>.copyRows`). Without an answer there is no file (exit code 5). It also
  searches places without a link, takes `--place`, and counts rows below hers with an empty person column.
- **Rows that answer somebody else are a question over every link**, not only over a declared key to another table:
  an answer in the same table (`parent_id`), a thread in another schema, a column such as `watek_id` that nobody
  declared. The answer of one person to another was deleted and the request closed.
- `--mode anonymize` names the rows below shared rows that it clears as well.
- Table and column names with quotes and other signs can be decided about in the config. A table called
  `"sklep.zam"` is no longer taken for the table `zam` of the schema `sklep`.
- `breach` counts people, not keys: two people with one key are two.
- **A copy holds exactly what its plan showed.** The file was read again after the plan, and a row that came in
  between went out without its warning. Now there is no file then (exit code 5), and `manifest.json` names the rows
  that also point at other people.
- **Rows in which a person is only named** (`author_id`, with nobody else in the row) no longer leave a copy that
  calls itself complete. Pressing Enter is no answer: the manifest says where they are, until somebody says whose.
- **"Complete" is said only when no place is left over.** The result lists every relation and column of the database
  with what became of it. Three kinds of places were silent before: her address in JSON was found and then lost, so
  one answer could close the request; a materialized view over a table that is not hers; and the address of an order
  in a column whose name does not say e-mail. Tables on another server and unknown types are named now as well.
- **Rows of other people are never offered for deletion because of a text.** Her phone in the note of somebody else's
  order made the program offer that order as hers, and a yes deleted it. Such rows now always stay and are named. A
  row holding only `1` in a column with texts no longer counts as hers either.
- **The code of a plan goes by names.** A plan approved on one server holds after a dump and a restore; another major
  version of PostgreSQL may give another code, and the refusal says so.
- **A table the search did not reach in time is named for that**, before any other reason, and nothing else is asked
  about it. No ready line is offered any more that would end the search of a column the program can read. An empty
  table of another schema, such as the template of `pg_partman`, holds nothing open.
- **`connection.searchTimeoutMs` is one limit for the whole search of one run.** Every part of the search used to start
  its own, and reading the rows that were found had none, so a run could take several times as long as the config says.
  On a large database more tables may be named as not reached; give the search more time there.
- **The search reads each table fewer times.** A short comparison goes before the long pattern, the table of people is
  read once for everything somebody else may have too. A dry run in the terminal searches once. The
  same places and the same spellings are looked for. The rows that were found are read with several processes of the
  server where it has them.
- **An address is found in the letters of every locale.** `İLKER@…`, `Straße@…` or a Greek address was made small here in
  one way and by the database in another, and then not found even in the identical text. The same holds for databases with
  the locale C, where a large `Ż` stays large.
- **A phone with an extension is the phone.** `600 700 800 wew. 12` was looked for as 070 080 012. What follows `wew.`,
  `w.`, `ext.`, `x` or `#` is left out now, here and in the rows of other people: several customers behind the phone of one
  company no longer count as one person. A number of 7 or 8 digits is looked for as it stands.
- **A short number of hers is no evidence in a column of whole numbers.** A phone of 7 digits found the row of a log
  whose key had the same digits, and "hers" deleted it. A phone, or a number of up to 9 digits, is now looked for in
  texts and in columns called like a phone; a value that is only digits never in the key of a row or in a column that
  names a row elsewhere. A place found by such a number and by her address in a text asks about each column apart.
- **A phone with an extension is that extension.** `22 123 45 67 wew. 15` of Bartek was offered as hers because she has
  `wew. 12`. Now another extension of the same phone is somebody else, and a phone without one is neither; `w.` needs
  its dot, because `w 5 minut` is a word.
- **A database in LATIN2, WIN1250 or SQL_ASCII finds her address in large letters too.** Its `lower()` leaves `Ż` as
  it is, and the other form of a letter was sent as a code of Unicode, which such a database reads as one of its own
  encoding. Now each form is written as the encoding has it, and left out where it has not. With ICU tr-TR such a
  database writes the small `I` as the sign 0x1A, and that counts as an `i` there.
- **A value of her own row that another customer has too is said.** Her phone was not looked for, and the run still
  said that her phone was. Now the report names the column, and a place with such a value says that another customer
  has it, and offers nothing as hers.
- **A table that ran out of time is in one list only.** It could stand among the searched tables as well.
- **Codes are slow to guess against.** The code of a plan, the code to finish an erasure and the note of an interrupted
  run are keyed with scrypt, so none of them helps to try out the password of the database. A note that cannot be
  compared, of an earlier version or after a new password, says so instead of naming another person.
- **An accepted function is asked about again when something else can reach it.** It was accepted while a name was
  passed to it; once a trigger, a view, a default or a check on the way passes an address, the acceptance ends. Bodies
  written with `BEGIN ATOMIC` are read now, and a function behind an operator of your own is followed. Before, such a
  body was not seen at all, also where it writes to a table on another server.
- **A look starts no function of yours that nobody accepted.** A dry run of an anonymization tried its placeholders
  against `CHECK` constraints and domains, and that ran the functions behind them. Now a value is tried only where the
  whole rule is known to compute and nothing else, and the plan says what it did not try. What
  reading alone starts, such as a policy of row level security, is named before the first table is read, and the
  result does not say "nothing was changed" then.
- **Two placeholders are compared with the operator of the unique index.** With `=` alone, an operator of yours could
  answer for a column with a domain type, or where `public` stands first in `search_path`: it ran without a question,
  and its answer decided the plan. Columns that an index only carries along (`INCLUDE`) are not compared any more.
  Where a class of operators that you made would hash or sort the values, the look is left out and the plan says so.
  It also says that an `EXCLUDE` constraint cannot be tried without writing. The look after a write uses the operators
  of the server.
- **The report names who declared a table unrelated**, with the day. The statement ends when the columns change.
- **Nothing of ours reaches a part of a table on another server.** A partition or an inheriting table can be a foreign
  table. A search of the local table went into it: the e-mail of the person was sent to the other server, and after an
  answer about the table a deletion removed rows there, reported like rows of your own. Now the local parts are read one
  by one, the foreign part is named as a place the program cannot search, and no answer about the whole table is taken.
  A server that knows how (PostgreSQL 13 and newer with the updates of August 2024) refuses such tables to us as well.
- **Large objects are named.** A column of type `oid` (or `lo`, a domain over them, an array) holds only the number of a
  file inside the database, so the search passed it without a word and the request could be closed. Such a column is a
  place the program cannot search now, as a `bytea` is, where its numbers lead to objects. Objects that no such column
  names are one place of their own, `pg_catalog.pg_largeobject`. A number that leads to nothing asks nothing.
- **"It stays, because ..." no longer closes a table that the program can never search**: files, an index of words, a
  table on another server. Say once that nobody is in there (`unrelatedTables` or `notSearched`, with `on` and `by`), or
  let a person look for the one case. For a table on another server the statement ends when it leads somewhere else.
- **A confirmation of such a look says how, in a sentence, and belongs to its report.** "x" is refused. The number of a
  report moved into the report of somebody else closes nothing. A report written by an older version has no seal: run
  the dry run and the deletion again for such a place.
- **An approval of a table no longer closes a case in which nobody searched it.** A search without time, a missing right
  and a failure are facts of one run. They have their own next step, and only a person who looked can settle them, for
  one report. The report says then that a person checked and not the program.
- **A function is accepted with its text, not by its name alone.** The refusal prints a line with a mark of the
  definition. When the function, or one it calls by name, is another one later, it is refused again and the refusal
  says so. Where nobody can follow the calls (`EXECUTE`, a library in C), it says that only a date for the next look
  helps.
- **The controller decides, the IOD advises.** Examples and hints about deletion and retention say so.
- **One question about one table**, with the true number of rows for each column. A yes to a column of JSON no longer
  ends in a database error.
- **The search does not hold up the shop.** It runs before the transaction that deletes, table by table. Triggers on
  partitioned tables are allowed. An extension that is merely installed (`pg_cron`) stops nothing.
- **Her e-mail, phone and numbers are looked for in more places**: written as `anna%40example.com` or `&#64;`, in
  other schemas, in an index for searching, and also the contact of a single order. Files and tables without rights
  are named once as not searched, until a person has looked. A street address is not looked for. A number that only
  happens to be hers (`post_id`) is no question any more. A logical replication slot keeps the request open.
- **Functions that can reach another server, a file or a program are looked at, all of them**, where something is
  installed that lets them: an operator, a default or a policy may start them as well as a trigger. Each may be
  accepted by name. A large object goes only with the row that names it, a publication that does not pass on
  deletions keeps the request open, and a column a trigger fills from others can be accepted (`derived-column:`).
- **What a rollback does not bring back is refused**, and every column the plan does not change in a row that stays
  has to be the same before COMMIT: a trigger emptied the order of another customer when his link was cut.
- **Rows that hang on deleted rows through a column nobody declared as a key are named**, for example order items
  without a foreign key. They stayed behind a request that ended as done. They still stay until one answer settles
  the column (`foreignKeys` or `keepRows`); until then the request is open and a copy is not complete.
- **Her own values are looked for inside longer texts and JSON too**, in tables the plan does not cover: e-mail,
  phone in any spelling, state and provider numbers. WooCommerce keeps name, address, e-mail and phone of every
  order in one string, and a request was closed while it stayed. The search has a limit of time and says which
  tables it did not reach.
- **`export` refuses a key that names several people or nobody** (exit code 5), as `delete` does. With a key that
  is not unique, the copy for one person held the data of both.
- **A deletion that removes fewer rows than planned is rolled back.** A trigger that only marks rows as deleted
  left the rows, but links of other people were already cut. Use `--mode anonymize` there.
- **`TRUNCATE`, DDL and large objects changed by a trigger end in a rollback.** Triggers that reach out of the
  database are refused before the start, by the name of the function (`trigger-function:<name>` accepts one).
- A retained table no longer cuts links of other people's records to rows that stay.
- Two tables whose names become the same file name both reach the copy; the copy is planned and read in one
  snapshot.
- **A migration during a run ends with a sentence and exit code 5**, not with a bare SQLSTATE. Nothing is changed.
- An order is no longer somebody else's because an employee from a separate table handled it.
- A `stonekeep.connector.yaml` of another `version` gets one message in English and Polish.
- **The summary lines of `delete`, `export` and `mask` are in Polish** (`ZAKOŃCZONO`, `ZATRZYMANO`, `PRÓBA`),
  also `hints` and `note` in the JSON report. Scripts should read `status` and the exit code, not these words.
- **The plan deletes by itself only what is certain.** One whole key to the person with a clear name, and no
  other person in the row. All other rows stay and lose only the link to her; a link that cannot be empty
  keeps the row it needs, and the request stays open. The plan asks once for each table, in words and with
  the number of rows; Enter and "yes" are always the safe answer. Scripts get exit code 5 and lines for the
  config (`tables.<t>.owner`, `sharedRows`, `retain`, `erase`, `unrelatedTables`). Invoices and medical
  records, told also by their columns, are not deleted without a decision.
- **`delete` supports a written list of databases** and refuses the others with the reason, e.g. staff and
  customers of many companies in one table. See "Which databases" in `packages/docs/engine.md`.
- **`retain.reference` may no longer point at the table of people.** It handed the records to another person.
- **Rows that lost only their link are not "done".** The report names them with the text that stays.
- The e-mail, phone or key of the person is looked for in tables without a link, e.g. a newsletter.
- `--mode anonymize` names the text of rows that point at the person through any key.
- **The plan of `delete` is printed in Polish**, like its questions.
- A clock more than two days from that of the database stops `delete`. `--override-retention` refuses a reason
  that names the person.
- **Exactly the rows of the plan.** Before COMMIT the server's count of deleted, changed and added rows must
  equal the plan in every table, else everything is rolled back. The plan code covers the rows themselves,
  not only their number. Codes made before this version are refused: run the dry run again.
- **More requests stay open**: tables with a column like `user_id` but no foreign key, and tables with
  personal data in other schemas, are listed as not covered until somebody decided about them.
- **Retention rules that name a table or column which does not exist stop the run.** They used to protect
  nothing without a word. A rule is also asked when its data lives in a table of the person (`dataHeldIn`).
- A dry run in which a provider failed gives no plan code. A finish code names the providers of its run.
- **`stonekeep delete --apply` does exactly the plan a person saw.** In a terminal it shows the plan and
  asks. Elsewhere it needs `--plan` with the code the dry run printed (valid for 72 hours) or the file it
  wrote with `-o`; without it nothing is changed and the exit code is 2. **Scripts need two steps now:**
  `code=$(stonekeep delete --subject-env ID --json | jq -r .plan.code)`, then
  `stonekeep delete --subject-env ID --apply --plan "$code"`. Another database, config, structure, map,
  number of rows, person or provider account stops the run before its first change and is named.
- **"No data" at a provider counts only in an account a person accepted once.** The dry run prints the
  account of every key; `--accept-account stripe=acct_…`, or an answer in the terminal, keeps its id in
  `stonekeep.accounts.json`. Until then such a request stays open. A key of another account stops the run.
- **Retention rules stop a deletion.** With `retention: { rules: <file> }` in the connector config,
  `delete` refuses what a rule does not allow yet and names the rule and the table. Facts come from
  `--retention-facts`. `--override-retention "reason"` runs once against the rules and is kept in the report.
- **Exit code 5 covers every deliberate stop of `delete`** (key, plan, account, retention rule, change
  outside the plan). Nothing was changed then; "Zatrzymano" says why.
- **A killed run leaves no empty report.** The report appears only when it is complete. A note next to the
  connector config (`.stonekeep-run-*.json`, no personal data) tells the next run how far the killed one
  got and what to do.
- **Consent ledger**: `record` takes `eventId`, `occurredAt` and `sequence`. An event delivered twice is
  recorded once, a late older one does not undo a newer decision, and neither brings back an erased
  person. **A ledger that holds such entries cannot be verified by 0.9.0** (it reports them as modified).
- **`stonekeep delete` calls providers only after the database succeeded.** They used to run side by side,
  so a provider was erased even when the database refused. A run whose database step fails is now
  `failed` (exit code 2) instead of `partial` (3).
- **A typed external id** (`--saas-identity`, `--saas-identity-env`) that differs from the one in the row
  of the person stops the run. It used to win, and could erase somebody else.
- **Finishing a provider after a partial failure** needs `--finish-earlier-erasure` with the code of that
  run, next to the external id. The code is now also printed without a consent ledger.
- **A change outside the plan is rolled back** before COMMIT, e.g. a trigger that writes a copy into an
  audit table. One table can be accepted by name; see "What a deletion may touch" in
  `packages/docs/engine.md`. Triggers, cleared links from other schemas, materialized views, row level
  security and tables without rights are named and keep the request open.
- **Mailchimp `delete-permanent`** is sent once. It used to be repeated up to five times after a lost
  answer. A lost or cut answer to a write is reported as unknown, not as an error to retry.
- **Other records of the same person at a provider are named**: a second Stripe customer or Auth0 account with
  the same e-mail, Mailchimp audiences that are not in the config, Stripe subscriptions and payments. They are
  not changed, and the request stays open. Payments of guests cannot be looked up, so every Stripe report names
  them. **A Stripe request that closed before may stay open now**: look in the panel, or approve once why your
  shop has none (`retentionApprovals`, resource `guest_payment`).
- **Several records with one e-mail and no id**: `delete` asks whose they are and changes none. It used to change
  all of them. Name them with `--saas-identity-env stripe.otherCustomerIds=VAR` or `auth0.otherUserIds=VAR`.
- **An active Stripe subscription stops `delete --apply`** before the database is touched (exit code 5).
- **A Stripe test key and the PayU sandbox never close a request.** The sandbox is the default for PayU, so a
  forgotten `environment: production` used to look like "no data".
- **A 2xx answer of a provider counts only when it proves the change.** An error in a 200, a web page or an
  empty answer used to be "done" and is now unknown. Redirects are never followed; they could carry the key to
  another host.
- **Consent ledger: one person under several spellings of a UUID is one person**, also in entries an older
  version stored. Keys that differ in letter case, spaces or leading zeros are never joined; `delete` points
  them out. `occurredAt` may be only a day (`2026-12-16`): a withdrawal of that day wins over a consent of the
  same day. A withdrawal also wins over a consent whose own time nobody gave. Dates such as `16.12.2026` are refused.
- **`stonekeep request-status`** does not close a request when the report contradicts itself, e.g. when a
  failed system was cut out (exit code 4). It also says that the file is not protected: whoever can edit
  it can still edit all of it. A report from which the newer parts were removed no longer passes as one of 0.9.0,
  and a real report of 0.9.0 is marked as an older format that cannot be checked.
- **`scan`, `check` and `init` fail with exit code 2 when no schema was read**, e.g. in a project with
  Django models or Liquibase XML. `check` used to print `OK … all mapped (0 files scanned)`. JSON has
  `nothingRead: true` and SARIF has an error result. `--allow-incomplete` does not change that, and an
  existing map is not overwritten with an empty one.
- The terminal, the Markdown summary and GitHub annotations ask one question about a new or removed field.
  JSON and SARIF keep all findings.
- A folder that does not exist ends with a plain message and exit code 2, not with a stack trace.
- **The first run downloads only what a scan needs**: about 8 MB instead of 46, 7 packages instead of 68,
  no install scripts. `pg`, `@faker-js/faker`, `better-sqlite3` and `@anthropic-ai/sdk` no longer come with
  the package. **Who has to add what when upgrading from 0.9.0:**
  - `npx` in a script or CI with `discover`, `export`, `delete`, `mask` or `breach`:
    `npx -p @stonekeep/cli -p pg@8 -p @faker-js/faker@10 stonekeep delete …`. With Stonekeep as a
    dependency of the project: `npm install --save-dev pg@8 @faker-js/faker@10`.
  - A consent ledger (`consent:` with `delete`, `evidence export`, `evidence verify-ledger`): also
    `better-sqlite3@12`. `setup` with a model: `@anthropic-ai/sdk@1`.
  - Code that imports `@stonekeep/core/engine`: `pg` and `@faker-js/faker` in its own `package.json`. Code
    that opens a ledger from `@stonekeep/core/consent`: `better-sqlite3`.
  - A TypeScript project that compiles with `skipLibCheck: false`: `@types/pg` for `@stonekeep/core/engine`,
    `/retention` and `/recovery`, `@types/better-sqlite3` for `/consent`. Their declarations name these types
    (TS2307 without them); 0.9.0 needed the same for `/engine` and `/consent`. The main entry and `/scan` need neither.
  - Nobody else: `init`, `scan`, `check`, `porady`, `dokumenty`, `ropa`, the GitHub Action and
    `@stonekeep/mcp` (it brings `pg` and `@faker-js/faker` itself) need no change.

  A command that lacks a package changes nothing, exits with 2 and prints the exact command. It also
  refuses another major version that the project happens to have, instead of erasing data with it. Table:
  `packages/docs/instalacja.md`.

- **Node.js**: the supported versions are 20.19+, 22.13+ and 24+. On an older one the CLI now prints one
  sentence and exits with 2 instead of starting, so CI on e.g. Node 20.10 or 21 needs a newer Node.
- A Prisma model or TypeORM class without its closing brace is reported as incomplete, so `check`
  fails instead of passing over the fields in it.

### A project that somebody else wrote

- **The .git of a project starts nothing.** `pr`, `wydanie`, `report create` and `init` ran programs that the
  repository's own config names: `core.fsmonitor`, filters, `textconv`, the external diff, extensions of Git LFS, also from
  an included file or from the config of a submodule. Now git never reads the config of the repository: each command gives
  it a git folder of its own in a temporary folder, with HEAD, the refs, a copy of the index and a config of the program.
  Of the repository's config only the keys that say how its files are stored are taken over (`autocrlf`, `eol`,
  `ignorecase`, `filemode`, `symlinks`, sparse checkout, the format and its extensions). Filters of Git LFS do not run, so a
  file kept in LFS is compared as its pointer. Submodules are not looked into. A `.git` file or folder that leads to another
  repository is refused with a sentence, and so is a pipe in place of the index or the config; where no `.git` is found, git
  is not started. Linked work trees and submodules, whose repository points back, work as before.
  A path that a file of the repository writes (the `.git` file, `commondir`, the way back of a linked tree, the work tree of
  a submodule, `objects/info/alternates`) may not lead to another computer: on Windows merely looking there signs in with the
  account of the person. It is refused by its name, unless the project lies on that share itself.
  The objects are those of the project's own `.git`: alternates that lead to another repository (also through
  `http-alternates`), and a link anywhere under `.git/objects` (the folder, `pack`, `info`, one pack or one object), are refused with what to do (`git repack -a -d`, then remove
  the alternates file). Replacements and grafts do not change a commit, no `GIT_` variable of the person reaches git, and
  git gets a `HOME` of its own, so an older git does not read a `.gitconfig` in the project. A split index is read.
  Every git command stops after 10 minutes with a sentence. A stop (Ctrl+C, a signal of a supervisor) ends the program at
  once, never with exit 0; the temporary folders of a stopped run are removed by the next run on the same machine or in
  the same container, and any of ours older than a day, only of the same user and never through a link. A temporary
  folder that disappears during a run is named as such.
- **A project cannot send your key to its own server.** `apiBase` of Stripe, PayU, Przelewy24, GetResponse and
  Fakturownia and `domain` of Auth0 stand in `stonekeep.connector.yaml`, which comes with a cloned repository. In 0.9.0
  and in earlier builds of 0.10.0 any address was taken, so such a file could name `env:STONEKEEP_DATABASE_URL` as the
  key and a server of its author as the address, and `delete` sent it there in a dry run already, before any question.
  Now an entry names the provider's own address over https or this computer (`127.0.0.1`, `[::1]`, `localhost`, and
  over https `*.localhost` and `*.test`); another one is refused before the key is read. **What to do:** with a custom Auth0 domain, a
  GetResponse MAX address or a proxy set `STONEKEEP_TRUSTED_HOSTS=login.example.com` in the environment of the person or
  the server that runs the command. The `clientId` of Auth0 is read only from a variable with `AUTH0` in its name
  (`env:AUTH0_CLIENT_ID`), because the owner of the account that the project names may see it.
  Whoever ran 0.9.0 with an `apiBase` they did not write should change that key.
- **Files of a project name only files of that project.** `datamap` and `rulesFile` in `stonekeep.config.json` may
  not lead out of the folder: not by `..`, another drive, a share or a link. `"datamap": "../../x.json"` let `scan`
  write over any file. A map next to the project is named by a person: `stonekeep scan --datamap <file>`, and the
  same option in `check`, `flows`, `pr`, `wydanie`, `ropa`, `porady`, `dokumenty`, `policy`, `migracja` and
  `przejrzystosc`. `pr` and `wydanie` then compare with the schema of the earlier version, because a map outside of
  the repository has no history. Settings given by `--config` from outside may also name files beside them. The
  connector config of `delete` and `export` is written by the owner of the database and may name files anywhere, as
  before. Nothing is written through a link that leads out, and a questionnaire attaches no evidence from outside.
- **An error about a file that cannot be parsed says where, never what.** The parsers quoted the line.
- **Expressions of a project cannot hang a scan.** `^(a+)+$` in `extraRules`, a `rulesFile`, `exclude` or `sources` is
  matched in steps that are counted, not by trying every way. Back references (`\1`) are refused, and an expression
  has at most 2000 characters. Of several matches at one place the longest counts, also for `.*?`.
- **All schemas of a project together have a limit:** 25 MB, and five minutes for the whole scan. What was not read is
  named and the scan is incomplete: `scan` ends with 4 and says `"complete": false` in `--json`, `check` ends with 1,
  unless `--allow-incomplete`. When judging the names runs out of time or past 200 000 columns, whole tables are judged
  in the order of the files and the files of the others are named ("Nie oceniono …"); a column that was not judged
  is in no list, so it never looks harmless. JSON and YAML that can be no schema do not count. Files with many thousand
  tables are read many times faster, and a table of 60 000 columns written on one line is judged about 1.5 times
  faster (measured on a quiet machine).
- **The MCP server reads a file of the project with the limits of the command line:** 25 MB for JSON, 5 MB for YAML, at
  most 300 000 entries in all lists, counted before the file is checked against its schema, and only a regular file. The
  sentence names the limit that was met and what to do (check that it is the right file; scan a larger project in parts),
  in `scan`, `check` and the other commands too.
- **A pipe is never waited for:** `pr`, `wydanie`, `odlacz`, `ankieta status` and `scan` look at a file of the project before
  they open it: the map, the settings, the policy, the rules of a change, a schema or a changed source file that is a pipe
  or a device is refused with a sentence that says so, or named as not read. `pr` waited without end for a map or the
  rules of a change that were a pipe. A schema file that is a pipe, a device or a link to one makes the scan incomplete
  (exit 4, in the command line and through MCP); an ordinary link inside the project stays as it is.
- **A map written by an incomplete scan says so:** `"incomplete": true` (an optional field; a map without it is valid as
  before). Such a scan keeps the fields of the map before it that it could not confirm, so a file that cannot be read
  this time loses no entry; a complete scan writes the map without the mark and drops what is gone. `ropa`, `policy
--init`, `porady`, `dokumenty`, `pr`, `wydanie`, `report` and MCP say it in their result and in the document they
  write. 0.9.0 refuses a map with this field (exit 2, "Invalid datamap"), as it refuses a map of version 2.
- **A command writes no file of the project that the others would refuse.** `scan` of more than about 94 000
  personal fields would write a map over the 25 MB that `check`, `pr` and the others read: it says so at once, writes
  nothing (the map before it stays), suggests scanning the parts of the project with their own settings and map, and
  ends with 4. `policy --init` writes the fields that fit in three quarters of the 3 MB of a policy, so that the
  decisions still fit, names how many it left out in the first line of the file, and ends with 4. The writers and the
  readers use one set of limits.
- **A file that is a schema only by its content and cannot be read is no warning when the map has fields from it:**
  a TypeScript entity, a JSON Schema or an OpenAPI file that is a pipe always makes the scan incomplete (exit 4), and
  one that is too large or no text does so when the earlier map has fields from it, which are then kept. Without
  fields in the map it stays a warning.
- **A changed source that is a pipe or a device** is said as such ("to nie jest zwykły plik (potok albo urządzenie)",
  "Postaw w tym miejscu zwykły plik."; reason `not-regular` in `--format json`), in `pr` and in the client's report of
  `wydanie`, instead of "not a text file". `pr` says "Nie odczytano pliku" for a TypeScript, JSON or YAML file that
  could not be read, and "pliku schematu" only for SQL and Prisma.
- **Words:** a map that is a real link out of the project is said to be a link (a name that only Windows reads as
  another place is not); a pipe in place of the settings, the policy or the rules is said in Polish. The sentence of a
  map that would be too large says what works, with the numbers: parts of about 94 000 fields (25 000 if their policy
  is to hold them all), a settings file per part (`{}` is enough), and the same --config and --datamap for every
  command; `pr` without a map says the same. The way is in docs/szybki-start.md.
- **A map of the largest size that is allowed is checked**: lists of a project's size are no longer spread into the
  arguments of one call, which ended `check` of a valid map of 150 000 entries with a RangeError.
- **The policy of a project has a limit of 3 MB** (people write it; 5 MB took half a minute and 1.25 GB), and the
  sentence says the limit and what to do, in Polish too. `pr` says "nie oceniono wszystkich nazw" of a file whose names
  were read and not all judged, instead of "not read".
- **A map outside of the repository has no earlier version:** `pr` and `wydanie` compare the schemas of both versions
  and say so in a note.
- **Control characters in names are written as `\u001b`** by every command and in the files it makes. Only `scan`,
  `check` and `pr` did that.
- **A reader that closes the pipe** (`stonekeep report verify ... | head`) ends the output without an error, and the exit
  code stays the one of the result. It became 1 with a stack trace.
- **An answer of a service longer than 10 MB is not read to its end** (`answer_too_large`). After a write it is
  unknown whether the change was made, as after a lost answer.

### One request through the shop, the newsletter, the invoices and the payments

- **New connectors `getresponse` and `fakturownia`**, written from the public documentation and checked against
  local mocks only. Both read back what they changed. Several contacts or client cards that fit stop the run
  before the database is touched; `getresponse.contactIds` and `fakturownia.clientIds` name the right one.
- **`fakturownia` never changes, cancels or deletes an invoice.** A client card with invoices stays and loses
  only its contact data; the invoices are compared before and after.
- **`stonekeep export --with-providers`** also copies the person's data from the services that can give it
  (GetResponse, Fakturownia) into `<name>-uslugi.json`, and names the others. One service that was not
  read in full makes the whole copy incomplete: `complete: false` and exit code 4, as for the database.
- **PayU and Przelewy24:** an entry marked as a sandbox, which is the default, is refused when `apiBase` is the
  production address. Say `environment: production` when you mean it.
- **Manual steps have an instruction, a person, a day and a confirmation.** `request-status --assign-to` and
  `--confirm` write them into the decisions file (`tasks`, `confirmations`). A missing confirmation keeps the
  request open. 0.9.0 refuses a decisions file with `tasks`.
- Example: `node examples/sklep-wisla/dostawcy/scenariusz.mjs` takes one request through four services, with
  failures, two resumed runs and a second customer who stays untouched.

### "The run succeeded" is no longer "the request is done"

- The deletion report has `request`: `closable`, `open` or `simulation`, with the state of every
  resource and the next step in Polish. Unknown, manual, unapproved and unmeasured results keep the
  request open. `status`, exit codes 0, 2 and 3 and the existing fields keep their meaning.
- `stonekeep delete --require-closable` exits with 4 while the request cannot be closed.
- `stonekeep delete -o report.json` saves the report; `stonekeep request-status report.json
--decisions decisions.yaml` judges it again after people approved a basis or finished a manual step.
  Entries that change nothing, such as a confirmation of another report, are named in a warning.
- The engine reads rows back after a change (soft deletes and triggers), lists tables it did not
  cover, and says when the subject key matched nobody. A connection lost during COMMIT is reported as
  an unknown outcome, not as a rollback.
- A pooler's or a stopping server's answer to COMMIT counts as an unknown outcome too, and a broken
  connection no longer ends the process without a report.
- `--saas-identity-env` reads an external id from an environment variable. `--finish-earlier-erasure`
  takes the code printed by a run that erased the person but could not record it in the consent ledger.
- Connectors no longer read every 404 as "gone", and an incomplete list stops the run before any write.
- A dry run no longer creates or touches the consent ledger file.

### A real deletion says where it works, and needs it said back

- **Scripts must change:** `delete --apply --plan <code>` without a terminal needs `--database <name>`, and with services
  under `saas` also `--services <names>` or `--only-database`. Without them it ends with exit code 2 before the first
  connection. With the address of another database in the variable the same two commands had changed that one, with
  exit code 0, and nothing on the screen or in the report named it.
- In a terminal the person types the name of the database instead of "tak", also with `--plan`.
- Plan, output, report (`target`) and `request-status` name database, server, port and user, never the password.
- The plan lists the outside services it would change, with test or real account where the key or the address tells, and
  they need a yes of their own. A restored copy with the settings of production erased the customer in the real
  service. `--only-database` leaves them out: no request is sent, no key is read, and the request stays open.

### The proof of a deletion, read by somebody in a hurry

- **A request that closed before may stay open now.** The row of the person held `stripe_customer_id`, the config had
  no Stripe, and the run said so on the screen only: `request-status` still answered "Wniosek można zamknąć" with exit
  code 0, although nobody had deleted her there. Each such column is now a step for a person (`elsewhere:<column>`), in
  the report, in `request-status` and in the report for the client, and a saved report is judged anew. Two ways to
  settle it: put the service into `saas`, or delete her there by hand (or find out that the account is closed) and say
  so for this one report: `request-status raport.json --decisions decyzje.yaml --confirm
"postgres:elsewhere:stripe_customer_id" --role "właściciel sklepu" --evidence "konto zamknięte, sprawa 14"`. An
  approval for every case does not settle it, because each person has an account of her own.
- The report has the time of the search (`searchedAt`), and `delete`, `request-status` and the client report say that
  rows written after it are not covered. The limit is in [engine.md](packages/docs/engine.md#known-limitations).
- After a real run on PostgreSQL, MySQL and MariaDB the output names backups, the log and replicas, and what to do
  after a restore: delete again before anybody uses the database.
- The first sentence says that the deletion succeeded and what is still open. Exit code 4 is not a failure of the run.
- The alarm about rows outside the plan starts with the warning. The line for `retentionApprovals` comes last, and only
  where it would change anything: not for deleted rows.
- A retained table with 0 rows still needs its approval, and the text says why: an earlier `--mode anonymize` keeps the
  invoice and cuts its link, so the deletion after it counts none.
- The plan says what is cleared in a row that stays ("zachowaj invoices 1 wiersz, wyczyść w nim: billing_email"), and
  that a row which only loses its link is somebody else's. A table with two questions is asked about once.
- **"tak" is no answer to a question with numbers.** It meant answer 1, "the rows stay", so whoever typed "tak" to "to jej
  dane: usuń" got the opposite, and it was kept in the config. A number counts, or an answer typed out; Enter is
  answer 1 because the prompt says so; anything else is asked again, and after five times the command ends with exit
  code 5 and nothing written down.
- **An account that row level security keeps rows from no longer reads "nobody is here".** Such a table reads as empty,
  without an error: the plan said "nie ma tu tej osoby" and a copy was called complete, while her address was there.
  Now the tables are named before the plan, each keeps the request open and the copy incomplete, and for the table
  of people the program says that it cannot know. Only an account that sees every row can.
- The most important limit is a line of its own at the end of the plan: names and street addresses inside texts are not
  looked for, with the columns to read. A reason that `setup` guessed from the name of a table is called a guess.
- `odlacz` names the copies `stonekeep.connector.yaml.kopia-1` and leaves them.
- A question is asked only where the output is a terminal as well. With the output in a file or a pipe
  `delete --apply` waited for an answer to a question nobody saw; now it ends with exit code 2 and says why.

### Connectors compared with the providers' documentation

Every assumption of the seven connectors was compared with the public documentation of the provider on 26 December 2026
(`packages/connectors/src/assumptions.ts`: the page, the day and the verdict). No connector has been run on a real
account so far; `packages/docs/integracje.md` says so in one table, and the technical appendix of a report says it
beside each connector. Six things differed from the documentation:

- **Stripe:** the fields `individual_name` and `business_name` of a customer are emptied with the rest, and an answer
  that still shows one of them is not a proof of the change.
- **Auth0:** a custom domain without `audience` is refused. The audience is always the address of the tenant, so the
  token was asked for an API that does not exist.
- **PayU:** the number of the customer is sent under both spellings that the documentation shows (`extCustomerId` and
  `ext_customer_id`).
- **Mailchimp:** a key without a data centre goes to `api.mailchimp.com`, the address in the documentation. Such a key
  was refused before. A key with a data centre (`-us21`) keeps its address.
- **GetResponse searches list by list.** The documentation has a search inside one list only, and no flag for an exact
  address; the connector asked for a search over the whole account with such a flag. Now it reads each list of
  `campaignIds`, checks that the list exists and compares the addresses itself. **This changes a report:** contacts on
  lists outside `campaignIds` are no longer counted. They are a manual step (`other_list`) in every report, and the
  request stays open until a person has looked or approved it. The key is checked on the first list of `campaignIds`,
  so a list of another account is said at the start. `export --with-providers` names the same lists, so a copy with
  GetResponse is never called whole (exit code 4). A case file for the panel judged by an older version is refused
  until `request-status` has judged it again; the refusal now says so.
- **GetResponse, a wrong key:** the documentation gives both 401 and 403 for it. Both end the run before any change.

Where a provider documents no deletion, the manual step now says whom to ask and what to keep: payments of guests in
Stripe, BLIK tokens in PayU, transactions in Przelewy24 and the other lists in GetResponse.

`node packages/connectors/scripts/contract-check.mjs <provider>` checks the assumptions on a test account of yours
(`--list` names the variables and the account). It reads keys from `STONEKEEP_CONTRACT_*` only, calls a sandbox or an
account marked as a test one, works on a record it made itself and writes `stonekeep-contract-<provider>.json`. Without
keys it checks nothing and ends with 2, which is not a pass. It was tested against stand-ins only.

### Python, more databases and services, DPIA, audit and statistics

In the order of use: the scan reads more schemas, the record of processing has two new forms, the impact assessment
and the audit stand on them, there is a connector for BaseLinker, and one page counts it all. The details are in
[not-covered.md](packages/docs/not-covered.md), [dpia.md](packages/docs/dpia.md) and
[audyt.md](packages/docs/audyt.md); the example of the last two is `examples/sklep-rumianek`.

### Services of a project: approval, exact answers

- **An own service runs only after a person on this computer approved it.** A cloned project could describe a service
  of its own, name any secret of this computer in `stonekeep.connector.yaml` and have it sent, with a person's address,
  to a host it chose, already in a dry run. Now `delete` and `export` refuse such a service until
  `stonekeep uslugi zatwierdz <id>` was answered with a yes in a terminal. The approval lies outside the project, is
  tied to the description file, the entry and the folder, and shows the address, the names of the secrets and the data
  that go there. The secret has to be a variable named `USLUGA_<ID>_...`; `file:` and
  other variables are refused.
- **A shop on its own domain has to be named outside the project** also for the described services: WooCommerce, and
  IdoSell or Livespace outside `idosell.com` and `livespace.io`, need `STONEKEEP_TRUSTED_HOSTS`. BaseLinker joins the
  same rule.
- "Nobody found" is said only for the documented form of an empty answer. A 404 without the documented body, a record
  without a readable address, an error inside a 200 and a total that differs from what was read end as "nie wiadomo,
  sprawdź ręcznie". `export` no longer prints "nie ma danych tej osoby".
- Texts of a description must be one line; addresses are compared composed and with the domain in ASCII; a miss for a
  nine-digit number says that it was read as a Polish one.
- New command `stonekeep uslugi sprawdz <plik>`: the check of a description, with what each field allows.
- **A 200 that carries an error beside an empty list is unknown in every described service**, with or without a
  declared `fault`: a member `error` or `errors` that holds something, `success: false`, and a `status` of `error` or
  `failed`. `uslugi sprawdz` says so for a description without `fault`. BaseLinker refuses `SUCCESS` beside an error.
  Zendesk (`count`), Intercom (`total_count`), SMSAPI (`size`) and Livespace (`extra.totalCount`) compare the number
  of matches with what was read when the service sends it; their documentation shows the number without promising it,
  so its absence concludes nothing. Brevo's 404 says "nobody" only with the code `document_not_found`, SendGrid's only
  as a list of objects with a message; SendGrid documents no code, so a foreign 404 of the same form cannot be told
  apart, and the limits say so.
- The approval of an own service is counted from the very bytes that become the connector (one read of the file). The
  card says that the address is not one of a known provider and that the approval holds for later runs until the
  description, the entry or the folder changes. There is no way to approve in CI.
- `uslugi zatwierdz` and `uslugi sprawdz` answer a mistake of the user with one line and exit code 2, not with
  "unexpected error" and a stack. `export --with-providers` prints the same line about an own, unproven service as
  `delete`.
- The guide for an own service ships a complete stand-in that a test starts as printed. A failed first call says
  „sprawdzenie danych dostępowych się nie udało” with the call and the status; an answer of another form names the
  place of the description that did not fit.

### The check of a change in a project without a schema

- `stonekeep pr` judges the code of a service, plugin or front end that has no schema of its own, by names, with or
  without the section `flows`, and says that it does not know the columns. It used to send to `stonekeep scan`, which
  had nothing to read either. A schema without a map, a named map that is not there and a change that takes the schema
  or the map away still get no green result.

### Python is read: the code and the schemas

- **`flows` and `pr` read Python** with a lexer and a parser of our own: no Python is run and none has to be
  installed, there is no new dependency. Sources: Django ORM, SQLAlchemy, SQLModel, SQL written in the code for
  psycopg, sqlite3 and MySQL drivers, requests of Flask, FastAPI and Django, Django forms and DRF serializers. Sinks:
  `logging`, `print`, structlog, loguru, `requests`, `httpx`, `aiohttp`, `urllib`, OpenAI, Anthropic, Google,
  LangChain, `smtplib` and Django mail, `boto3`, files, ORM writes and `INSERT`/`UPDATE` in a query text. A package
  that is not known gives a question about the recipient, never a stop. A Python file that cannot be read is named as
  unread; a changed Python file is no longer listed as "a language that is not read". `flows --popraw` proposes no
  edit in Python.
- **The scan reads Django, SQLAlchemy, SQLModel and Alembic**: models (`db_table`, `db_column`, abstract parents,
  `Column`, `Mapped`, Flask-SQLAlchemy, `Table(…)`, plain parent classes with columns) and migrations (Django
  operations per app in the order of the file names, Alembic `upgrade()` in the order of `down_revision`). A table
  that a model defines is taken from the model. `RunSQL`, `RunPython`, `op.execute` and a name made at run time
  are listed under "not checked". A project with only `models.py` is no longer told that no schema was read and
  to export it with `manage.py sqlmigrate`. The database commands do not take such fields from the map and say so,
  as for Doctrine.
- **The rules against false alarms hold for Python**: a branch under a constant in capitals that the file sets once,
  a private function (`_name`) that nothing names, the domain of an address, a mask judged by what stays, an own
  service at an inner address. See [flows.md](packages/docs/flows.md#co-jest-śledzone).
- **Measured** on invented shop projects only: a held-out set written before the front end, at first sight 74 of 80
  paths with no false one (precision 1.00, recall 0.93); four of the six misses are the address a mail is sent to,
  which is not counted as data given away in any language. In `pnpm eval:pr` the three changes in Python are now
  stopped; before, the file was only named. What is not read is in
  [not-covered.md](packages/docs/not-covered.md) and [flows.md](packages/docs/flows.md); the numbers are in
  [`packages/core/eval/flows/README.md`](packages/core/eval/flows/README.md#python). The names of PyPI packages were
  written from memory and not compared with the index.
- **Repairs after a sealed set of 30 Python cases** (flows found 16 of 18 with none false, `pr` stopped 17 of 18 and
  2 of 12 safe ones): a DRF serializer or a model form shows the fields of its `class Meta` (`fields`, `exclude`,
  `"__all__"`) and no longer every column of the model; a pydantic model nested in the body of a FastAPI request gives
  its fields, whole or by a part; `put` and `get` of one `queue.Queue`, `asyncio.Queue` or `multiprocessing.Queue`
  are joined across functions and threads; an OpenAI or Anthropic client whose `base_url` is an inner address written
  in the code is an own system, so `pr` asks and does not stop.
- **`pr` no longer multiplies a write to a table by every table with columns of the same name.** A value from a request
  has no table, so its field was guessed by the name in the whole map: `Klient.objects.create(email=…)` in a project
  of 30 models gave 30 items for each column. The guess is now narrowed to the table that the code writes, for Django
  (`create`, `update`, `save`, `bulk_create`), SQLAlchemy `session.add`, `INSERT` in a query text, and equally for
  Prisma and TypeORM, where the same happened. A table that the map does not have keeps every guess. Other ways out
  (a log, another firm) still name every table that has the name. The text format of `pr` shows at most 200 items,
  the strictest first, and says how many there are; JSON and SARIF hold all of them.
- **The lean start grows**: a scan loads six more files (the reader of Python schemas and its parser), because the
  scanner is synchronous. The front end of the code analysis is loaded only for a project that has Python.

### Scan: more schemas are read

- **Laravel migrations**: `Schema::create` and `Schema::table` with column methods, `comment()`, keys, `foreignId`,
  `constrained`, `foreign()->references()->on()`, `dropColumn`, `renameColumn`, `rename`, `drop` and SQL in
  `DB::statement`, replayed in one history with the `.sql` files. The PHP is never run, `down()` is not read. A schema
  dump (`database/schema/*-schema.sql`) comes first and its migrations are not run again; a project without a schema
  is no longer sent to `php artisan schema:dump`.
- **Doctrine ORM** (Symfony, Sylius): attributes, docblock annotations and XML mappings (`*.orm.xml`), with table and
  column names, types, comments, keys, `ManyToOne`/`OneToOne`, and the columns of mapped parents, traits and embedded
  classes; migrations with `addSql` are replayed like SQL. The XML reader is our own and strict: a DOCTYPE or an own
  entity is named and not read, nothing is expanded, no other file is opened.
- **Drizzle ORM**: `pgTable`, `mysqlTable`, `sqliteTable`, `singlestoreTable`, `pgSchema().table`, object and callback
  form, with types, lengths, keys, references and columns spread from a shared object.
- **Every field has its file and line, and what a file does not fix in its own text is named under "not checked",
  never guessed**: names made at run time, macros, traits, SQL built from variables, a removal under a condition; a
  parent, trait or embedded class outside the project (the base classes of Sylius), an unreadable attribute, YAML or
  PHP-code mappings, column overrides, MongoDB ODM; `pgTableCreator`, columns from a variable or a package, views, a
  `pgTable` not imported from `drizzle-orm`.
- **One column, one field.** Where the SQL of the project has a column that an entity or a Drizzle table also
  describes, the field of the SQL stays under its name and the other is not listed beside it. A project without PHP
  and Drizzle gets the same result as before.
- **The data map may hold the sources `doctrine` and `drizzle`**; an older version does not read such a map. `delete`,
  `anonymize`, `export` and `mask` do not take these fields from the map, say so and name them: they go on by the
  fields of the SQL, the rules and the columns of the database.
- An SQL file with a megabyte inside one column definition is read in about a second; it took minutes.
- The page `podglad.html` does not carry these readers: such a file picked there is named as one that the program
  reads (`stonekeep scan`), not as "no table" and not as "nothing found".

### More databases, each with how it was checked

One table for all of them, in Polish: [bazy.md](packages/docs/bazy.md). None of this changes the engine for
PostgreSQL, MySQL and MariaDB.

- **The scan reads more schema files, with no server**: T-SQL scripts of SQL Server (brackets, `GO`, `IDENTITY`,
  `sp_rename`, `MS_Description` comments), SQLite dumps, Snowflake and BigQuery DDL (fields of a `STRUCT` as
  `column.field`), dbt properties files (`schema.yml`), Mongoose schemas, MongoDB `$jsonSchema` validators and the
  composite types of Prisma for MongoDB. Each kind was measured on a development set and on a held-out set of
  invented files that was run once: every expected field was found in both (37 to 57 fields a set), and one needless
  note was left in the held-out Snowflake set. No real project and no server took part. What a Mongoose file does not
  fix in its own text (a spread, a plugin, a schema from another file) is named with file and line.
- **Changed for those who had such files**: a composite type of Prisma is listed under the field of the model
  (`Klient.adres.ulica`), no longer under its own name. Mongoose is read, so it is no longer named as a form that is
  not read; NestJS classes with `@Schema()` still are. The data map may hold the sources `mongoose` and `dbt`; an
  older version does not read such a map. `.js` files are opened only in schema folders. The page `podglad.html`
  reads none of the new kinds.
- **`connector: sqlite`: an SQLite file goes through the same engine.** `discover`, `export` and `delete` (the
  whole plan of a deletion or anonymization, the questions, the rows of other people) work on a file, with
  `node:sqlite` where Node.js has it and the optional `better-sqlite3` otherwise. Every command but `delete --apply`
  opens the file read-only; a test compares its bytes before and after. The plans are the same as on PostgreSQL for
  the same shop and clinic. SQLite 3.53 and 3.54. See [sqlite.md](packages/docs/sqlite.md).
- **`delete --apply` on an SQLite file, on Linux and Windows.** Deletion and anonymization run in one
  transaction, with the plan code, the report and the journal of the run as on PostgreSQL, through `node:sqlite`
  of Node.js 22.13 or later or through `better-sqlite3`. The write path has proof tests (rollback, triggers, WAL,
  `WITHOUT ROWID`, foreign keys that the file's writers do not enforce, generated columns, another writer in
  another process, a killed run) and went through an independent review on Linux. On every other system, macOS
  included, a real run is refused before the file is opened: „Zmianę pliku SQLite sprawdzono tylko w systemach
  Linux i Windows…”. `mask` and `breach` stay refused, and the MCP server has no tool that carries out a deletion.
  - The bytes of deleted rows stay in the file. The plan says so, and the result of a real run says what is left
    to do, with the two commands (`VACUUM;` and `PRAGMA wal_checkpoint(TRUNCATE);`). The program runs neither. The
    assessment of the request does not count it, as it does not count backups, and says so.
  - A foreign key whose parent column is `COLLATE NOCASE` or `RTRIM` reaches rows that differ in letter case or
    in spaces at the end: a plan counts them with SQLite's own comparison and refuses with their number until a
    person has looked. A collation that only the application defines is refused with that reason.
  - A trigger that feeds a virtual table (a full-text index kept in step), directly, through a view with an
    `INSTEAD OF` trigger or through a table between, makes the plan refuse: such a run could only be rolled back.
    Its body is read as tokens, so a comment or a text with the name of the index in it refuses nothing, and only
    a trigger the run really fires counts: an `UPDATE` trigger does not stop a pure deletion.
- **`stonekeep mongo schema|find|export`: MongoDB, checked on one real server.** Through the `mongodb` driver the
  user installs (named in no package.json of Stonekeep and never downloaded; versions 6, 7 and 8): collections,
  names and types of fields from a sample and never a value, the documents of one person by the keys of
  `stonekeep.mongo.yaml`, and a ZIP copy. A document that two people share, a key kept in another type and a
  collection the config does not name are questions, and the result then says that it is not whole.
- **What it was run against:** MongoDB 8.3.18 (image `mongo:8`, access control on) on 2026-12-27, with invented
  data, 34 of 34 checks of `tools/mongo-proof/run.mjs` with each of the drivers 8.0.0 (Node.js 24.22.3), 7.10.1 and
  6.22.0 (Node.js 22.23.5); the database was unchanged afterwards and only readings reached it. Beside the script:
  fields with several types, `null` against a missing field, an ObjectId kept as text, `$sample`, views, time
  series, a validator, `maxTimeMS` ending a reading of 1.5 million documents, a role without one collection (stops
  with code 13 and copies nothing), a replica set of one member with each `readPreference`, TLS with a CA of its
  own, a document of 16 MB whole in the copy, field names with dots and dollars.
- **Not shown:** other versions of the server, a replica set of several members, failover, sharding, `mongodb+srv`
  addresses, Atlas. Every output, the field `checked` of the JSON and the manifest of a copy say what was checked
  and what was not. A server that gives another version than 8.3.18 is told so in every output.
- `stonekeep mongo delete` refuses, and no request can be closed through MongoDB: in a folder with
  `stonekeep.mongo.yaml` neither `delete --require-closable` nor `request-status` says that a request can be
  closed. This is a decision and not a missing test. See [mongodb.md](packages/docs/mongodb.md).
- The driver 8 needs Node.js 22.24: on an older Node.js it is refused before it is loaded, and the sentence about a
  missing package names a driver that runs on the Node.js at hand (`npm install mongodb@8`, or `@7`).
- `tools/mongo-proof/run.mjs`: one command for a run against a real, disposable MongoDB server with invented data;
  it refuses any address but this computer unless told otherwise.
- **SQL Server**: only its T-SQL files are read. The engine does not connect to it; the plan and the size of that
  work are in [sqlserver.md](packages/docs/sqlserver.md). The same holds for Snowflake and BigQuery, without a plan.
- **`stonekeep init`** says one paragraph more where the project shows SQLite or MongoDB, and nothing new elsewhere.

### Record of processing (Art. 30)

- **`stonekeep ropa przetwarzajacy`: the record of a processor (Art. 30(2)), in Polish**, from
  `stonekeep.ropa-processor.yaml` (`--init` gives a start): the four parts of the paragraph for every controller;
  `--strict` ends with 1 while a part is open.
- **A transfer without a named safeguard is advice, no longer an open point.** The record must document safeguards
  only for transfers under the second subparagraph of Art. 49(1): mark them `art49Second: true`, and only then a
  missing `safeguard` is an open point (`--strict`, `advise` high, `dpia`). Any other one is a "wskazówka" under its
  own heading, a medium point of `advise`, and in the new list `advice` of the JSON.
- **`stonekeep flows --format json` says which code it read**: `sources` is one SHA-256 over the hashes of paths and
  contents of the analysed files, and their number; no path, no line.

### `stonekeep dpia`: impact assessment (Art. 35), in Polish

- **Is an assessment needed, the risks to people, the document.** Facts come from the data map, the record and the
  field policy, each with its source; people answer only what the project does not show, with a role and a day, in
  `stonekeep.dpia.yaml`. The pre-check (Art. 35(3), the UODO list M.P. 2019 poz. 666, WP 248 rev.01; equal criteria
  counted once) says "wskazuje na potrzebę", "nie wskazuje" or "brak odpowiedzi", and a person decides. Risks are
  proposed from the facts; likelihood and severity are chosen on four steps, nothing is multiplied. The document
  (Markdown or one HTML file) has the parts of Art. 35(7), opens with a summary and one table of risks, and cannot say
  "zakończona" while an answer is missing (`dpia zakoncz` ends with 4).
- **Without a subcommand it leads a person through**, one part and one question at a time, every answer saved at once;
  `k` or Ctrl+C stops, and Enter never answers a question of judgement. In a pipe or CI it prints the state and the
  next command. The example takes 65 prompts and 8 choices of a part, was about 84.
- **More asked, less typed**: scoring or automated decisions propose two risks and ask for the exception of Art.
  22(2); the condition of Art. 9(2) is printed and (h) asks who is bound by secrecy (Art. 9(3)); criterion 9 of the
  UODO list carries its examples; without a complete `flows` report a person says what was checked in the code; the
  risks end with "Czy są inne ryzyka dla osób?"; a "does not occur" whose facts changed is asked anew; values of 3 and
  3 and every severity of 4 are marked before the Art. 36 question.
- **The controller decides, the officer advises.** `dpia decyduje "<rola>"` writes `controller.decisionRole` into
  `stonekeep.ropa.yaml`; only this role records `potrzeba`, `stanowisko`, `konsultacje` and `zakoncz`. The role of the
  officer (told by its letters, also `I.O.D.`, full-width, `Data Protection Officer`, `Datenschutzbeauftragter`) never
  decides, and who decided cannot give the officer's advice (Art. 35(2), 38(6), 39(1)(c)). "Nie wyznaczono inspektora"
  is refused when the record has `dpo:`. `dpia stanowisko` records whether the advice is followed (`tak`, `czesciowo`,
  `nie`; the last two with a reason), and the document says who assessed.
- **Days.** No entry after the day of the command, no decision before the newest answer it covers: refused on writing
  (2), named by `dpia sprawdz` (1) when written by hand. The rules are `stamps` in the API.
- **A measure that does not work yet lowers nothing today**: two residual values, the summary follows today's, the
  closing is conditional ("Ocena zakończona warunkowo: ... do <day>"). Measures take `--termin` and `--odpowiada`; a
  deadline needs a responsible role.
- **`dpia sprawdz` for CI** ends with 1 for: an answer older than the project (named with the reason; a renamed table
  makes nothing older), a passed review day (`dpia przeglad --do <day>`, Art. 35(11)) or measure deadline, a hand edit
  (fingerprints cover measures and authors; they are no signature), personal data that no activity names, a table
  taken out of an activity (`rejestr:usunieta:<table>`, until `dpia potwierdz … --reason`). A table joined by a
  foreign key to an assessed activity sends that assessment back, and an activity that left the record says where its
  fields are now. A table the scanner only suspects (below 0.80) is a question, not a 1 (`outsideQuestions`). After
  the review day it asks what no file shows (number of people, a new use, a new supplier).
- An own risk is removed with `dpia ryzyko … --usun --reason`; the reason stands in the document, and a risk cut out
  of the file by hand after the closing is named. `dpia --drogi` compares the `sources` of the flows report with
  today's code: an older report sends the answer about the ways in the code back, one without the field is of unknown
  age.

### `stonekeep audyt`: data protection audit, in Polish

- **58 control points, the facts of the project next to the answer of a person.** Thirteen areas of the GDPR for a
  small shop or software house and one of Polish law (the officer told to UODO, act of 10 May 2018 Art. 10 and 11;
  consent for commercial messages and cookies, Prawo komunikacji elektronicznej Art. 398 to 400; candidates and
  monitoring of employees, Kodeks pracy Art. 22(1) to 22(3)). In the area "the firm as a processor" (Art. 28(3) and
  (10), Art. 30(2)) a shop answers one point and the other eight take "nie dotyczy" from it. Four points are good
  practice, not a duty; `audyt wlasny` adds a firm's own points.
- **A fact never answers a point.** The program shows what it sees in the data map, the register, the DPIA file and
  the record of a processor, with file and line, and "nie sprawdzono" where a file is missing. The result (spełnione,
  częściowo, niespełnione, nie dotyczy with a reason) comes from a person with a role and a day, in
  `stonekeep.audyt.yaml` (format 2; format 1 is read, with notes). Below "spełnione" it needs a finding with an
  action, a responsible role, a deadline and a weight in a word (duża, średnia, mała); an action not accepted as done
  keeps the point open.
- **Without a subcommand it leads a person through**, one area at a time if wanted, as `dpia` does.
- **What the program does not see is said**: a table outside the map joined to personal data ("nie rozpoznano,
  sprawdź"), a suspected field (a question), an unlimited text column (free text), a DPIA file it cannot read ("nie
  odczytano"). An answer against a fact of the project is kept, said at once and repeated on the first screen. With
  `--drogi` a new way out of the system makes seven points stale and the gaps of the flows report are listed.
- **`audyt sprawdz` for CI**: 1 for answers whose facts changed, actions past their deadline and a passed day of the
  next audit; 4 when nothing is old but the audit is not finished. "Nie dotyczy" is given again, not confirmed.
- **Who closes, and when.** Only the role in `controller.decisionRole`, in the spelling of the register. Only clear
  forms count as the officer (IOD, IODO, DPO, "inspektor ochrony danych", "inspektor danych osobowych"); "inspektor
  BHP" is somebody else, the bare "inspektor" is taken with a warning, in `dpia` too; the officer answering a point
  about the officer is named with Art. 38(6). Days as in `dpia`; no acceptance before its finding; texts under 10
  characters are refused, the name of an inbox such as "rodo@" passes.
- **A report without a score.** `audyt raport` (Markdown, or HTML with `-o`) opens with one screen: what is open, late
  and unfulfilled, who audited, whether one role did everything, what was not checked. No percentage, no verdict, no
  certificate: "Przegląd zakończony <day>, niespełnione: N, działania w toku: M" stands only while every answer is
  current and the closing fits the file. A closing written by hand or an answer, role or day changed after it is
  shown. The next closing says which points are better, worse, new or changed scope; texts of old answers stay in git.

### A connector for BaseLinker (`type: baselinker`): finds and copies, erases nothing

- It finds the orders with the e-mail of a person (`getOrdersByEmail`, `getOrders`) and puts her data into her copy
  (`export --with-providers`). The address alone does not decide whose an order is: the name has to fit, or a person
  names the orders (`baselinker.orderIds`, `baselinker.notOrderIds`).
- The erasure is a manual step, because the documentation does not say what deleting an order does to its invoice,
  shipment and marketplace copy: the report gives the number of orders and the request stays open until a person
  confirms. Archived and unconfirmed orders, returns, invoices and the CRM card are steps for a person too.
- **Before you enter the token:** it opens every method of the account, the writing ones too; BaseLinker describes no
  token that only reads. The connector sends three reading methods, and a test fails on any other name.
  `contract-check.mjs baselinker` reads with an invented address and changes nothing.

### Shopify and SendGrid

- **Two more described services** (`type: shopify`, `sendgrid`), from the raw text of their documentation and
  published specification read on 2026-12-27, run against stand-ins only. Shopify is found and copied and has no
  erase at all: the erasure of a customer's personal data is a manual step in the shop admin. SendGrid's deletion
  is a later job with no documented status, so it stays refused and is never called "gone".
- **A description can now say** that the next page stands in the `Link` header and that an answer is an object
  keyed by the address. A next link is taken only when it leads to the same host and the same path, and only its
  cursor is used; anything else stops the read as "nie wiadomo, sprawdź ręcznie".
- **Twilio is left out for a reason of ours, stated in the docs:** a message carries no name, so every match
  would be by the phone number alone, which always ends as a question for a person.
- **`stonekeep init --lang en`** also prints the comment after a setting in English.
- **`packages/docs/wlasna-usluga.md`** shows the newer options of a description (token exchange, search body,
  cursor inside an address, `Link` paging, keyed answer, a list of allowed hosts, fixed headers); a test runs
  every fragment through the same check as a whole file.

### Second group of described services: HubSpot, Klaviyo, Zendesk, Intercom

- **Four more services** (`type: hubspot`, `klaviyo`, `zendesk`, `intercom`), each from its public documentation
  and published specification read on 2026-12-27 and run against a stand-in written from it. Erasing is refused
  in all of them; Klaviyo documents no plain deletion of a profile and gets a manual step. No real account so far.
- **Token exchange in use.** Zendesk takes a client id and secret, exchanged for a token (answer 201) that lives
  for one run and is asked for again once when the service refuses it.
- **A description can now say** a search body with lists inside, fixed headers such as an API version, a cursor
  that comes inside the address of the next page (only the cursor is taken, the address is never followed), and a
  setting limited to a fixed list of hosts.
- **A value inside a search expression** (`email:…`, `equals(email,"…")`) is sent only when it cannot change the
  expression; otherwise the search ends as "nie wiadomo, sprawdź ręcznie".
- **SMSAPI corrected from its published specification:** one contact can be read, a deletion answers 204 and is
  read back, the default page is 5 rows, and the trash of contacts is a manual step.
- **Every assumption of a described service says how it was read:** `raw` (the literal page or the provider's
  specification) or `summary`.
- **Not added, with the reason and the manual way in `packages/docs/integracje.md`:** Twilio, Sentry, Mixpanel,
  Amplitude, Firebase Auth, Supabase Auth.
- **Accounting and payments by hand:** one table of steps for a shop that uses inFakt, wFirma, iFirma or Tpay.
- **`stonekeep init --lang en`** names what it saw in English (`variable:`, `address:`).

### Polish services described by data: IdoSell, SMSAPI, InPost ShipX, User.com, Livespace

- **Five more services** (`type: idosell`, `smsapi`, `inpost`, `usercom`, `livespace`), each from its public
  documentation read on 2026-12-27 and run against a stand-in written from it. Erasing is refused in all of them;
  InPost documents no erasure of a receiver at all and gets a manual step. No real account so far.
- **Search by phone.** A service may be found by the phone number (SMSAPI). `+48 600 100 200`, `0048600100200` and
  `600 100 200` are one number; a match by the number alone always ends as a question for a person.
- **A description can now say** a search sent as a JSON body, a list that comes whole, a documented "nothing found"
  code, a token exchange, and that the documentation shows no read of one record.
- **Dropped, with the reason in `packages/docs/integracje.md`:** Shoper, inFakt, Tpay (documentation not readable),
  wFirma, iFirma, SerwerSMS, Allegro, Edrone, SALESmanago, FreshMail (no documented way to find a person, or a
  sign-in a description cannot express).
- **`stonekeep init`** names a described service whose package or variable name it sees, with the entry for
  `stonekeep.connector.yaml`. It proposes and writes nothing.
- **Your own service:** the page `packages/docs/wlasna-usluga.md` with a whole example that a test runs, and
  `node packages/connectors/scripts/check-definition.mjs <file>`, which checks a description without any network
  call and says every error in Polish.

### Services described by data: Brevo, MailerLite, Freshdesk, Pipedrive, WooCommerce find and copy, erase nothing

- **One mechanism.** A service is a checked description (host, sign-in, search by the address, paging, the record,
  the documented erasure, what stays, the pages of the documentation with the day they were read), and one engine
  runs it with the guarantees of the hand-written plugins: an address never decides whose a record is, no redirect is
  followed and no other host is asked, nothing of a person stands in logs or reports, and "not found" is never
  "not there". The eight hand-written plugins are unchanged.
- **Five services** (`type: brevo`, `mailerlite`, `freshdesk`, `pipedrive`, `woocommerce`), each from its public
  documentation read on 2026-12-27 and run against a stand-in written from that documentation. No real account so far.
- **Erasing is refused in all of them.** A real run finds the record, changes nothing, reports `manual_required`
  with the new reason `erase_not_proven` and gives the manual step in Polish; the request stays open until a person
  confirms. The write path exists and is tested against the stand-ins; no setting of a project opens it.
- **Your own service:** `stonekeep.uslugi/<id>.json` beside `stonekeep.connector.yaml`. Checked as a whole before any
  request, https only, only the host it names, no code. Stonekeep calls it the user's own and unproven in the run, the
  table, the report and the copy.
- **Contract check:** `node packages/connectors/scripts/contract-check.mjs <service>` reads only (the key, the
  account, a search for an invented address) and needs `STONEKEEP_CONTRACT_<SERVICE>_ACCOUNT=test`.
- See [integracje.md](packages/docs/integracje.md).

### PayU as its sandbox answers, and a dialog for test accounts

- **PayU was checked against its real sandbox on 27 December 2026**, on the public point of sale of its documentation:
  an invented customer, no order, no card. Six assumptions held after the repairs below, ten were not checked. The
  deletion of a real card token was not seen.
- **A customer without BLIK tokens no longer keeps a request open.** PayU leaves `blikTokens` out when there are none,
  as in the example of its page on stored cards; that was read as "unknown". Left out beside a list of cards it now
  means none; anything else in its place, or an answer without the list of cards, is still unknown.
- PayU gives a token also for a customer it does not know, and refuses the deletion of a token that is not hers with 403. The assumptions, the check and the stand-ins say so.
- **`node packages/connectors/scripts/sprawdz-konta.mjs`**, in Polish, for a person who does not program: asks for the
  service (PayU, Przelewy24, Fakturownia, BaseLinker) and the key, hides the key, keeps it in memory only and runs the
  contract check on a test account. Without a terminal it calls nothing. The steps for each service, and how to close
  the account: [konta-testowe.md](packages/docs/konta-testowe.md).
- **Fakturownia was seen on a real trial account on 27 December 2026**: 18 assumptions held, for clients and for
  invoices, none differed. Proformas only; no VAT invoice, no KSeF, no e-mail. A proforma stays, with the buyer's data,
  after its client is deleted, and the connector says so. The part about invoices is switched on separately and works
  only on a test account without any invoice; what it added it removes, and what could not be removed is listed with
  its place in the panel, also by a later run.
- **The check can run the program's own connector** on a test account (Fakturownia, PayU's sandbox, BaseLinker) and
  reports per operation what it did there. `verified` of an operation rises only from the result file of such a run
  (`scripts/record-connector-run.mjs`), and only for operations done on a record that existed. At PayU the connector
  logged in and read an empty list of stored cards; the deletion of a real card token is still not proved.
- **PayU: every list of tokens in the answer counts.** Stored bank tokens (`pexTokens`) become a manual step; a list
  of tokens that the documentation does not name keeps the request open and is named by its field, never by a value.
  Before, a request could be closed while such a token remained.
- InPost ShipX has a sandbox at an address of its own; the check does not call it, and now says so.

### `stonekeep panel polacz`: a project connected to the agency panel

- **Off until a person turns it on.** An agency gives a code, valid for a day and for one use; `stonekeep panel polacz`
  asks for it (never as an argument, where it would stay in the history), shows the agency and the client, and sends the
  first file only after a second yes. What would be sent can be read before.
- **What goes:** the same signed files that `panel plik` writes: numbers, names of tables and fields, never rows of a
  database. `panel stan` shows the connection, `panel rozlacz` ends it from this side.
- **A key of its own.** Each connection has an Ed25519 key that signs every request and nothing else; it stays on this
  computer. After connecting, the agency compares eight characters of it before it can read answers.
- **For a CI** `panel automat` writes a job with every action named by its commit. It is called a trial: it has not run
  at GitHub or GitLab yet. The panel itself is not part of this repository.
- Tested against the real panel on one computer, and by somebody who did not write it. Not tested: a panel on the
  internet with a certificate, macOS.

### `stonekeep statystyki`: what the program stopped and what waits for people, in Polish

- **One page about one or several projects.** What needs somebody now with the next step, what the program stopped and
  what became of it, what is known about the data, recipients, requests of persons, risk, audit and survey. A filter of
  project and period works without a script. `--json` gives the same numbers. See
  [statystyki.md](packages/docs/statystyki.md); the example is `examples/statystyki`.
- **Nothing is collected while people work.** The numbers come from the files of the project and from its local git
  history. Past changes are judged again by the present version, by the rules of each version and its date, and the page
  says so; results that `stonekeep pr` wrote then are shown apart. A missing source is "brak danych" with the command
  that gives it, never a zero. No score, no percent of compliance, no text that a person typed, no number of a case and
  no name of a file.
- Requests are read from a folder (`--wnioski`, by default `stonekeep-wnioski`): reports of `stonekeep delete` and case
  files. Exports are not opened. The impact assessment, the audit and the survey are read by their own commands.
- The history is read in a few starts of git: 21 changes of the example took 37.6 s before and 8.5 s after, with the
  same result for every change.
- **A zero on the first screen only when the program has looked at everything.** Every change of the counted months is
  judged (`--zmiany` limits it; progress goes to stderr). A history that is cut, by a shallow copy, by `--zmiany` or by
  the time, is said in the cell itself with the day the changes begin and, for a shallow copy, `git fetch --unshallow`;
  there is no comparison with an earlier period then. A case file that is refused for a phone number in a text is
  counted from its days, and one that cannot be read at all is a thing to do. A recipient that lost the data and gets
  them again is new once more ("ponownie od ..., wcześniej do ..."). A project whose code the program has not read has
  "brak danych" for recipients, with the number from the record beside it. The survey says answers and questions
  without one apart, as `stonekeep ankieta status` does. Fields without a purpose say how many have one in the record
  of processing. The command for saving results of `stonekeep pr` names a base that the repository has.
- **What stands in the code of today against the rules is counted apart from what was stopped as a change.** A shop
  that imports its code as its first commit has no change to stop, and its code may send a phone number to an AI
  service against the ban from that day on: the page said "0 zmian zatrzymanych" and listed nothing. Now the code of
  today is judged by the rules of today, whatever the history holds: a broken ban of the client, and grave data that
  go to an outside recipient with no decision. Each is one thing, with the day of the change that brought it or with
  "od początku historii", "starsze niż policzony okres" or "w plikach, jeszcze w żadnej wersji". This count does not
  depend on `--zmiany`, a shallow copy or the time limit.
- **A file that cannot be read makes the list of things to do longer.** Answers, rules of the client, the record, the
  assessment, the audit, the survey, a case file and a report of a run: each is a thing to do with its name, the cause
  and a command, and the numbers that come from it say "brak danych, bo ...". The first screen and the section of
  requests count the same unread files. A name of a file that looks like a person stays on the terminal.
- Recipients that are only written in decisions, in a project whose code was not read (Python, or no section `flows`),
  are "wpisani w decyzjach", and the page says that the code was not read. The survey shows the five statuses of
  `stonekeep ankieta status` with the same counts; an answer that needs review was in none before. A term that has
  passed is "40 dni po terminie", with the nearest term ahead beside it. A field of a special category (Art. 9) is
  never counted as having its purpose in the record unless the activity names the field and a condition of
  Art. 9(2); it has its own line and its own next step. The page prints `stonekeep request-status <raport.json>`.
- **An exception that has ended is no decision.** A way that an ended exception used to cover stands against the ban
  again: it is counted in "Dziś w kodzie bez decyzji" as one thing with both facts (the way, and the day the exception
  ended), not as a second thing "wyjątek po terminie". An exception that ends today still holds. An ended exception
  for a way the code no longer has is a leftover in the rules, in its own group, with one step: remove it.
- **Matters, not items.** "N spraw czeka na człowieka" counts what one person settles in one go: twelve answers of the
  assessment that the project has outgrown are one matter of size 12, fields whose purpose is in the record are one,
  the other undecided fields are one for each table. The number of items stands beside it and the full list stays
  below. In the JSON each group of `waiting` keeps `items` and gains `matters` (`text`, `size`); an item may have
  `cause` and `ended`, a thing of `standing` may have `exception`. Nothing was renamed.
- **A gap says why, for a program too.** Every `{ "missing": true }` object of `stonekeep statystyki --json` has a
  `reason`: `not-kept` (no such file and no duty to keep one: assessment, audit, record, survey), `not-given` (the
  source is absent and needed: map, decisions, folder of requests, saved results of `pr`), `unreadable`,
  `not-evaluated` (no git, decisions with errors, no code read) or `cut` (nothing in the months that are read). Where the
  gap is about one file, `file` is its name, never a path. `why` and `command` are word for word as before and the
  version of the format is the same. On the page a gap of `not-kept` reads "Nie prowadzicie tego w programie"
  instead of "Brak danych".
- **No big zero where nobody looked.** The row of the assessment leads with the answers to assess again when there are
  any, or with the risks that have no assessment; the row of the audit says "9 z 22 punktów audytu z aktualną
  odpowiedzią" when no action is open but points have no answer of today; the survey leads with "1 z 20 pytań ankiety
  z odpowiedzią"; with no field in the map, purpose and owner are "brak danych"; with no code read and nothing else
  waiting, the first cell says "nie wiadomo". With no file of code read (Ruby, Go, no section `flows`), "Dziś w kodzie
  bez decyzji" is "brak danych, bo program nie przeczytał tu żadnego pliku kodu", and `standing` in the JSON is
  `{ missing, why }` with no list and no number; it used to be a zero with "Kodu nie czytano". A period without any
  change says "nie było zmian", not "0 of 0".
- Plainer words on the page: "do decyzji człowieka" (was "z pytaniem do człowieka"), "do sprawdzenia, czy to dane
  osobowe" (was "do rozstrzygnięcia"), "dozwolone pisemną decyzją", "wpisane do mapy danych", "dane wrażliwe (art. 9),
  których rejestr czynności jeszcze nie opisuje". The count of today's code names whose rule it is: a ban from the
  rules of the project, or the built-in rule of the program for grave data. Where code was not read, the page names
  the project. The replay is described as "Program przeszedł tę historię dziś i ocenił każdą dawną zmianę tak, jak
  ocenia nowe".

### Review of changes

- **`stonekeep pr --zapisz` makes the folder of its file.** `--zapisz json=stonekeep-przeglady/2026-12-01.json` ended
  with "Nieoczekiwany błąd programu ... ENOENT" on its first run. A missing folder inside the project is made; outside
  the project nothing is made and the command says so before the comparison. `stonekeep statystyki --out` and
  `--zapisz` follow the same rule.

- **A call named in the same change is one line.** A change that adds a call and writes into `flows.targets` who that is
  was listed twice. Now there is one line under the new name with what the code holds beside it, unless the other line
  is stricter: an outside host that the change calls the company's own service still stops grave data.

### The same PESEL is judged the same with and without a schema

A value without a type whose name alone says a grave category (`klient.pesel`) stopped a change in a project without a
schema and only raised a question where the data map has such a column, because the table was a guess. It stops in both
now. Which table it is still has to be settled for other categories: an e-mail of a guessed table only asks.

### `stonekeep pr` reads what leaves beside the code

Personal data also leave through files that are no application code. `pr` now reads four kinds of them and reports
the same thing as for code: the field, the recipient, the file and line, and for a scenario the name of the step.
`stonekeep flows` does not read them yet. The guide is in
[zmiany.md](packages/docs/zmiany.md#dane-które-wychodzą-obok-kodu).

- **n8n workflows and Make blueprints kept as JSON**, known by their content. The program follows the connections
  from a step that reads (database, form, webhook, shop) to a step that sends (HTTP request, mail, sheet, chat, CRM,
  language model) and reads `{{ $json.email }}`, `$node["…"]`, `$('…')` and `{{1.email}}`. A column of a query is a
  field of the data map and can stop a change; a key of a form is known by its name only and is asked about. A step
  of an unknown kind that is given a personal field is asked about by its name. The keys of both formats are from the
  n8n source (read 2026-12-27, node packages 3.8.0) and the Make API reference; the names of node types, modules and
  their parameters are from memory, and no scenario was checked on a real n8n or Make account.
- **Shell scripts and the `run`/`script` steps of GitHub Actions, GitLab CI and CircleCI**: `psql`, `mysql`,
  `pg_dump`, `mysqldump`, `mongoexport` joined by a pipe, a file, a variable, `$(…)` or a here-document to `curl`,
  `wget`, HTTPie, `mail`, `mutt`, `scp`, `rsync`, `ssh`, `sftp`, `nc`. Cloud tools (`aws s3`, `gsutil`, `rclone`) and
  own hosts are asked about. Nothing is run. The list of unread files now says what is read of a shell script.
- **`curl`, `wget` and HTTPie started from the code**: the recipient is the host of the command, not
  `child_process.exec`, in `exec`, `execFile`, `spawn`, the package `execa` and in PHP `exec`, `shell_exec`, `system`,
  `passthru`, `proc_open`.
- **The address behind a variable**: when `.env.example` (and `.sample`, `.dist`, `.template`), `docker-compose.yml`,
  `ENV`/`ARG` of a `Dockerfile` or `env`/`variables` of a CI file give `PARTNER_URL` the address of an outside
  company, that host is the recipient, and grave data stop the change as for an address written in the code. Before,
  `pr` only asked about the name of the variable. A changed value in such a file is a change of recipient. An example
  value (`example.com`, `localhost`, a service of compose, an inner address, `twoja-domena.pl`) proves nothing, and a
  variable that a server `.env` sets is left to that file. Only the name of the variable and the host are shown,
  never the rest of the address, a password or a key.
- **Visible change**: a project that sends grave data to `process.env.X` and names an outside host for `X` in one of
  these files gets a stop where it had a question. A project with scenarios or scripts in the repository gets new
  questions on the first change that touches them.
- Still not read: Kubernetes and Helm files, hosting panels, PowerShell and `.bat`, a script that is given its
  address or file as an argument, mail and pipes inside a command written in the code, a variable holding a bare host
  without `https://`, scenarios of Zapier, Pipedream and Power Automate.

### Flows: a job and its worker, an event and its listener, a whole row

Three kinds of real paths that an outside reviewer found missing. The rules are in
[flows.md](packages/docs/flows.md#co-jest-śledzone).

- **A queue joins by its name.** What goes in at `queue.add('name', data)` comes out at `job.data` of the worker:
  Bull (`process`, also by job name), BullMQ (`new Worker`), `@nestjs/bull` (`@Processor`, `@Process`,
  `@InjectQueue`), Agenda (`define`), pg-boss (`work`). In PHP `Job::dispatch($a)` of Laravel makes the job, so
  `handle()` sees what it was made of, and `as_enqueue_async_action('hook', [$a])` and the other functions of Action
  Scheduler call the functions of the hook. The HTTP client that Symfony injects (`HttpClientInterface`) is an HTTP
  sink, so a Messenger handler that sends with it is a path.
- **An event joins by its name.** `emitter.emit('name', data)` reaches the functions of `on`, `once` and
  `addListener`, also where the emitter is the base of a class of the project, and the methods with `@OnEvent('name')`
  of NestJS.
- **A queue of the company is a stop on the way, no recipient.** `queue.add(…)` of Bull and BullMQ, `agenda.now(…)`,
  `boss.send(…)` were reported as an unknown recipient "pakiet bullmq"; in PHP `dispatch(new Job(…))`,
  `Queue::push(…)`, `$bus->dispatch(new Message(…))` left a note about an unknown call. They are silent now: the path
  is what the worker does. A hosted queue such as SQS stays a recipient, and so does a queue whose Redis is
  written at the queue as a host of another company (`new Queue('x', 'rediss://kolejka.partner.example:6380')`,
  `{ connection: { host: … } }`). A connection kept in another file or in a variable of the server is not read here,
  and a worker in another repository is not seen.
- **A name that the code computes is a gap, never a guess.** New places in "Zakres analizy": `dynamic_queue` ("nazwa
  kolejki albo zadania powstaje w trakcie działania…") and `dynamic_event`.
- **A whole row of a table without a schema is one question.** `SELECT *` from a table that no schema file describes,
  sent whole to an AI service, analytics or another company, also through a wrapper of the project, was silent. It is
  one entry for a person now: "cały wiersz tabeli X". A table that the schema describes gives its personal columns as
  before, and nothing when it has none. `analysePaths` learns the tables from `unassessed.described`
  (`describedTables(scan)`); without it nothing is asked.

### Flows: covers that cover nothing, pieces that are still the person

- A pattern for everything but digits (`replace(/\D/g, '*')`, `preg_replace('/\D/', '*', …)`) leaves every digit of
  a number: listed without "maskowanie". A written text in place of a pattern (`replace('\\d', '*')`,
  `str_replace('\d', '*', …)`) covers no digit: also without. `substr_replace($k, str_repeat('*', …), 0, -4)` is a
  mask of a part and listed with "maskowanie"; it was listed as the whole value.
- `strtok($email, '@')` is the part with the person; it was an unknown call. What `preg_match($pattern, $text, $m)`
  and `preg_match_all` found is a piece of the text; `$m[0]` was nothing. A pattern that begins at the `@` finds the
  domain.

### Flows: what the code settles, across files

- **A comparison of two constants settles a branch.** `if (TRYB === Tryb.Pelny)` with `const TRYB = Tryb.Cichy`, also
  from another file; members of a TypeScript enum, written texts and numbers. A parameter or a member of an object is
  no constant, so a mode that nothing in the project selects is still read: it may come from a database or a request.
- **A constant copied out of a plain `module.exports`.** `const { WLACZONE } = require('./ustawienia')` with
  `module.exports = { WLACZONE: false }` there, while no line of the project writes a member of that name.
  `ustawienia.WLACZONE` read from the object itself stays open.
- **PHP constants know their namespace.** `const DEBUG` in two namespaces were one name defined twice, so neither
  settled anything: that was why `if (DEBUG)` and `if (\DEBUG)` stayed reported. `DEBUG` in a namespace is the
  constant of that namespace when it has one, `\DEBUG` the global one.
- **A constant inside `&&` and `||` of PHP**, `while (false)`, and code behind `continue` and `break` in the same
  block. `do { … } while (false)` runs once.
- **Fixed: a `case` of a `switch` is never settled by its own value.** Since the first part of this work `case 0:` and
  `case false:` counted as a branch under a false constant and their bodies were not read.

### Flows: fewer false alarms, and nothing real dropped for them

An outside reviewer ran `flows` and `pr` on projects we have not seen and named the kinds of what was reported for
nothing. Each kind has its rule in [flows.md](packages/docs/flows.md#co-jest-śledzone).

- **An own service at an inner address is an own system.** `localhost`, `127.0.0.1`, `::1` and private ranges written
  in the code are `own_service` in the report ("własny system pod adresem wewnętrznym") and no longer a recipient
  without an owner; so is a constant that only ever holds such an address, and `flows --init` proposes `own_service`
  for it. The path stays listed: personal data still move. `pr` asks as before what that system needs the field for.
  An entry in `flows.targets` still wins, also one that an earlier `flows --init` wrote as `external_service`.
- **The domain of an e-mail address is no person.** `email.split('@')[1]`, `const [, d] = email.split('@')`,
  `.pop()`, `slice(indexOf('@') + 1)`, `replace(/^.*@/, '')`, and in PHP `substr(strrchr($e, '@'), 1)`,
  `explode('@', $e)[1]`, `end(explode(…))`, `strstr($e, '@')`. The part before the `@` is reported as before.
- **A mask is judged by what stays.** A number with every digit covered (`replace(/\d/g, '*')`,
  `preg_replace('/\d/', '*', …)`) or a value with every character covered is no path, in `flows` and in `pr`. A mask
  that keeps a part is listed with "maskowanie" as before. One that covers a single character or cuts at most three
  (`slice(1)`) is the whole value and is listed without a mask; before it counted as masked. Removing a full cover is
  a new path for `pr`. The label of one case of the flows evaluation said `[mask]` for a fully covered phone number
  and is `EXPECT-NONE` now (`control-1/js-cjs-legacy-orders/orders.js:14`).
- **Code that never runs is not read.** A branch under a constant with one value in the code: `const X = false` in the
  same file or imported, a member of `Object.freeze({…})` or `{…} as const`, a PHP `const`, `define()` or class
  constant. Never an environment variable, a setting, `let`, a member of a plain object or a constant of the server
  such as `WP_DEBUG`. Changing the constant shows the paths under it as new in `pr`.
- **A function that nothing calls is listed apart.** A function of a module that is neither exported nor named, and a
  private method that its class never names, are in a part of their own ("W funkcjach, których nic w projekcie nie
  wywołuje", `uncalled` in JSON, also in SARIF and the client report). They do not count as findings and cannot be
  accepted. `pr` asks about a new one with the reason "nic w projekcie nie wywołuje tej funkcji" instead of stopping,
  also under a ban, and stops once something calls the function. In use is everything whose name stands anywhere
  else, also in a text (`add_action('init', 'f')`, `[$this, 'm']`, `'Klasa@m'`), every decorated method, lifecycle
  names of frameworks, PHP magic methods, every private method of a file with a computed call (`$this->$x()`,
  `call_user_func`, `__call`, reflection, `this[x]()`), the functions of a plain page script and all PHP functions
  outside classes.
- **An outside host that the repository names stops, however the change hides it.** `.env.production`, `.env.prod`
  and `.env.staging`, and any file that compose loads with `env_file`, say what runs on the server as compose does:
  grave data to their host stop the change. An `.env` of one machine no longer takes away what compose, CI or a file
  for the server says. A change that rewrites the pattern to `localhost` while the code sends keeps the host the
  repository named before. `PARTNER_HOST=api.partner.example` is read when the name of the variable ends in `HOST`,
  `HOSTNAME`, `DOMAIN` or `SERVER`. An example value (`example.com`, `twoja-domena.pl`, an inner address) still only
  asks.
- **`pr` does not report a call that a constant closes.** A new outside address under `if (FLAG)` with a constant
  `false` of the same file or an imported one, a member of `{…} as const` or `Object.freeze({…})`, or after
  `if (!FLAG) return;`, was shown as an unknown recipient though `flows` followed nothing there.
- **A named recipient and its host are one line.** A new path to a recipient that the settings name for a variable
  was listed twice when `.env.example` gave the variable a host in the same change.
- **A function is "not called" only where nothing could reach it.** An outside review reached a private method from
  running code in ways the rule did not see, and `pr` asked where it had to stop. The burden of proof is turned
  round: a private method is in use as soon as its name stands anywhere in the project (code, any text, a template of
  Angular, Vue, Twig or EJS, settings in JSON, YAML or XML, a test), a name is computed on an object that may be of
  its class (`x[name]()`, `Reflect`, `prototype`, `Proxy`; on an untyped object: the rule is off for the project), its
  class has a decorator other than a lone `@Injectable()` of NestJS or Angular, is built on by a function call, or an
  object of it goes to a package, to an untyped parameter or through a cast. In PHP reflection, `Closure::bind`,
  `bindTo` and `->call()` anywhere switch the rule off for the project; a computed call or callable and `__call`
  open the file and, across `use`, the trait and the classes that use it; an attribute or an annotation keeps its
  method. In Python any `getattr`, `dir`, `vars`, `__dict__`, `inspect` or `importlib` in the project switches the
  rule off; a class with a decorator, a metaclass or a base from a package keeps its methods. A code file that could
  not be read leaves nothing "not called". 62 attacks are in `flows-paths-reached.test.ts` and `py-reached.test.ts`.
- **PHP packages called by a class or a function are recipients in `flows` too.** `Segment::track(…)`,
  `Mixpanel::getInstance(…)->track(…)`, `PostHog::capture(…)`, `\Sentry\captureMessage(…)`, `Bugsnag::notifyError(…)`;
  `pr` reported them, `flows` only noted an unknown call. New in the list: Bugsnag, Brevo, Mailjet, and the PHP
  packages of Segment, Mixpanel, PostHog, Mailgun, Postmark and Resend.
- A logger behind `Psr\Log\LoggerInterface` is named `PSR-3` and no longer `wc_get_logger`.

### New

- **MySQL and MariaDB** for `discover`, `export` and `delete` (`connector: mysql` or `mariadb`, package
  `mysql2@3`). Looking and copying work on every version. `delete --apply` works only on the exact versions
  the tests ran on: MySQL 8.4.7 and MariaDB 11.4.14 on Windows, and on Linux MySQL 8.4.13 and 8.0.46, MariaDB
  11.4.14, 10.11.20, 10.11.14 and 10.6.28, there with the settings of the proof; anywhere else it shows the plan and
  refuses.
  It also refuses tables without transactions, triggers that write somewhere, and logins that cannot prove
  what a run changed. See `packages/docs/mysql.md`.
  On MySQL from 8.0.22 the session of the program turns `derived_condition_pushdown` off and checks that it
  stayed off; a connection that does not keep it is refused, with the server named and the way out (a proxy or a
  pool of connections drops settings of a session: connect directly). With it on, MySQL 8.4.7 on Windows and the
  three builds of 8.0.46 that were tested left a row out of a search (a condition outside a `UNION ALL` over a CTE),
  so a phone that another person has too passed for hers. A table that another session holds (`LOCK TABLES`, an
  open transaction) is named in a Polish run on PostgreSQL, MySQL and MariaDB alike: nothing was changed, try
  again later.
- **`stonekeep shop config`** prints a connector config for the database of WooCommerce or PrestaShop, with
  its table prefix and the relations these shops do not declare. Writing straight into such a database is
  always refused: use the tool of the shop.
- **The WooCommerce report plugin 0.2.0** ran on a real local shop in every order storage. It now names the
  fields and tables that extensions added. Still not tested on a live shop.
- **Columns such as `id_customer` or `id_klienta`** without a foreign key are looked at like `customer_id`.
  Until now a table with nothing else to notice was not mentioned. They never decide whose a row is.
- **The report of a run names the plan that was approved.** It used to write a code of its own, with the minute of
  the run, so an approval given more than a minute earlier could not be matched with the report.
- **A record that is still there after its deletion** is called that (`still_there`), and the run no longer ends
  "without technical errors": it counts as partial, exit 3. GetResponse and Fakturownia read back after each change.
- **A list at a provider that never ends** stops the run after 500 pages or 50,000 entries, before anything is
  changed there. Until now it filled the memory.
- **Example `examples/sklep-wisla/przebieg.mjs`**: two clients of one agency, from a change of the schema in the
  GitHub and GitLab files to a closed request and a signed report. The CI scripts run in the local bash; no
  machine of GitHub or GitLab takes part, and the output says so.
- **`stonekeep panel plik` and `stonekeep panel odpowiedzi`**: one file for the agency panel (a case, a release
  or a questionnaire; the reports byte for byte, signed with `--key`) and the decisions of the IOD back from it.
  Nothing is sent. A file that holds an e-mail address, a long number or a value from `--osoba` is refused.
  `--apply` adds the allowed answers to `stonekeep.policy.yaml` and never replaces another decision.
- **`stonekeep pr --base <ref>`** (alias `zmiany`) judges what a change does to personal data: new fields,
  recipients, transfers to AI, removed masking, retention. The client sets the rules in
  `stonekeep.change-policy.yaml`: show, require a review, block. Exceptions need an owner, a reason, one
  recipient and a last day. The rules of the base branch and those in the change both count, so a pull
  request cannot silence the check. Text, Markdown, JSON, SARIF, GitHub and GitLab output.
  It names every changed file that it did not read, with the reason, and the headline of a passing result
  says so. It asks where a new or changed network call goes when the settings do not describe it, and of a service it
  knows by name what the request holds. A function that only became an arrow function or a method asks nothing.
  An address behind a constant is shown by its host when the code gives it, and the report for the client names the
  services and hosts it asks about. The rules
  `unread-file` and `unknown-recipient` decide what follows. A changed TypeScript file that was meant to be
  read and was not (time, size, syntax, nesting, a link out of the project) makes the result incomplete:
  exit code 1, unless an exception of the client names the file. So does code that the change itself puts out of the
  check: a NUL byte, a new name or an excluded place. A changed file that git keeps is read in every folder, with
  `@generated` too, and a `.d.ts` that holds code is read as code. Files that git ignores are no part of a change.
- **`pr` asks again when a name of `flows.targets` gets another address.** The entry counts for a constant while the code
  does not say its host, while the host is the same as before, or when the host has an entry of its own. Otherwise the
  host is asked about, with both names, also when only the file with the constant was changed. So is a new or changed
  default of a variable of the server (`process.env.CRM_URL ?? 'https://…'`), unless it is `localhost` or an inner address, and an address that the code writes to such a variable itself (`process.env.CRM_URL = '…'`,
  `putenv`, `$_ENV`). An address is read from all its pieces and numbers (`'https://api.' + 'partner.example'`, `http://3405803783/`),
  so a partner is no longer called an inner address; a host that is cut off is called unknown. A host in a constant of
  its own (`https://${HOST}`) is shown by its value, and the report for the client has no name from the code. Only
  private, loopback and link-local addresses, `localhost`, names of one word and such as `.internal` or `.lan` are inner
  ones: a public address of numbers is shown as it is, and an inner one is not asked about as a company.
- **A JSON, YAML or TypeScript file over 5 MB is searched for a schema up to 50 MB,** not only in its first 64 KB: tools
  that sort by name write `components` first and `openapi` far below. When the data map has fields from the file, that is
  said, and not that no schema is seen in it.
- **`stonekeep wydanie`** (alias `release`) writes a short Polish report of a release for the client, without
  paths or technical names, and a separate folder for the engineers. `--previous` says what was settled.
- `stonekeep.policy.yaml` takes `retention` and `noticeReview`, and "nie ustalono" as an answer that keeps
  the question open. Version 0.9 refuses these two keys.
- **A pilot kit** (`pnpm kit`): one signed ZIP with which somebody installs and tries Stonekeep without npm and without the
  internet, on every system that Node.js serves. `pnpm test:kit` proves it.
- `check --base` says when a version was compared with itself.
- `init`, the report of a change (`report create --base`) and the page podglad.html show the open questions of
  the scan (`toCheck`) and the places that were not read (`notChecked`) apart from what was found. They block
  nothing.
- `init --from` takes over rules written with `words`, `doubts`, `tableDoubts`, `usual` and `types`.
- The client report says how many columns kept their value after an anonymization.
- `stonekeep odlacz` (alias `detach`) removes the files that `init` created and nobody changed since. It
  shows them and asks; in CI and without a terminal it only shows, unless `--apply` is given. `init` now
  writes the list it uses, `stonekeep-files.json`. See `packages/docs/usuwanie.md`.
- `stonekeep check --base <ref>` asks the owner about new fields, new recipients, changed meaning and
  weakened settings, in text, Markdown, JSON and SARIF. `stonekeep policy --init` starts the record of
  decisions. Without `--base` the output is unchanged. The GitHub Action has the input `base`.
- `stonekeep report create | verify`: a one-page Polish report for the owner, a separate technical
  appendix, and a check that the files have not changed.
- `stonekeep breach-card`: a printable decision card for Art. 33 and 34 with a history of facts.
- `report create --client <name> --base <ref>` makes a report of a change in the schema without a case: what
  came, what went, who answers for it and since when, what is undecided and what was not checked. Two files
  with a manifest, checked by `report verify`.
- **The report of a change says what it compared.** Its heading was "Nic się nie zmieniło" also for a change that `pr`
  and `wydanie` stop because the code starts to send a telephone number to another firm: the list of fields was the same.
  Now it says "Spis danych osobowych się nie zmienił", and under every state that it does not read the code and that
  `stonekeep pr` or `stonekeep wydanie` does, when the project has a `flows` section. The page podglad.html uses the
  same words. A report made by an earlier build opens there with the note that its page looks different.
- **A report for a client no longer accuses the agency.** `wydanie` printed "Zmiana łamie zasady uzgodnione z klientem" for
  every stopped version, also in a project without any rules of a client. It says that now only when a rule that
  the earlier version already had stops the change. Otherwise the page names the program and its reason: grave data to
  a recipient that nobody decided about, data missing in the map, a condition of the team, a rule added in this very
  version. JSON: `stoppedBy`. A ban of the client also goes before the built-in stop in `pr`, where both apply.
- **A PESEL newly written to a log asks, whatever was logged before.** Where a project already logged the whole patient, one
  more line with the PESEL passed as "Nic nie wymaga decyzji". An open number of the state, health and other special
  categories, financial data and passwords in one more place of a log are `new-path` now (`wymagaj przeglądu`), with the
  line that the change wrote. Hidden values, contact data and moved files stay as they were. The exit code of a
  question is still 0. Exceptions for `new-path` with the recipient `log` hold.
- **The gravest line stands first**: in `pr` before fields that only miss in the map, in `flows` before a date of birth.
- **One number, one meaning.** The report of a release said "nobody has reviewed: 0" at the top and listed 2 fields nobody
  has explained. The top counts both: "2 (nowe: 0, z poprzedniej wersji: 2)". JSON: `notChecked.old`.
- **The report of a request counts what was done apart from what was not there.** "Wykonane: 6" held three places without any data
  of the person; they are "Nie było danych" now (`nothing` in the JSON). In a trial the word is "Wykonane w próbie".
- **`--issuer`** for `report create` and `wydanie`: firm, role and contact of whoever made the report, at its top. Without it the
  page says that nobody is named. It may hold an address or a telephone number, and no PESEL, key or password.
- **`ankieta zaproponuj` offers a fact only to a question that asks for it.** A shared word was enough before, so a question about
  the second factor of a login got a list of purposes. On 60 invented questions that nobody had seen, 3 got a wrong
  offer (29 with the earlier rules), 17 only right ones, 10 none although a fact fits, and all 30 that no fact answers
  stayed without one. See [`packages/core/eval/ankieta`](packages/core/eval/ankieta/README.md). Each offer names its reason, and
  the command says how many questions it has nothing for.
- **`ankieta` knows two facts from the code**: who can get which data, and which data a log can hold, in a project with a `flows`
  section. Without one it says that nobody read the code.
- **A form is no evidence.** An untouched `stonekeep.ropa.yaml` was offered as a register with "1 środek bezpieczeństwa", the text
  "TODO: np. szyfrowanie". Registers, policies and documents that are still templates are notes now. A file
  `stonekeep.ankieta.json` with the two new kinds of evidence is not read by an older version.
- `init --from <config>` takes over the detection rules and the blocking rules of another project. Decisions,
  notes, excluded folders and rules that may name the other client stay there.
- `packages/site/podglad.html`: opens a report folder or schema files in the browser, without sending them.
  The same scan as the CLI.
- `tools/postgres-proof`: one command that checks the deletion on a real PostgreSQL with two sessions,
  broken connections and PgBouncer, and lists what stays unproven.
- `stonekeep retention plan`: what may be erased and what stays, from your own rules. Calculates only.
- `stonekeep shop plan`: a plan for one request from a local WooCommerce report. The WordPress plugin
  in `integrations/woocommerce` has **not** been tested in a live shop.
- `stonekeep zamowienia`: copies of one order in the shop, Base and Allegro. Offline.
- `stonekeep flows`: possible paths of personal data through TypeScript, JavaScript and PHP code, across
  functions and files, to logs, AI services, analytics, HTTP recipients, files and the database. With
  `--base <folder|git ref>` it names the paths a new version adds, also when the schema did not change;
  `--fail-on-new` gives exit code 1. `--popraw` shows a fix as a diff and `--zastosuj` writes it, only
  when a new analysis shows that nothing else changes; `--akceptuj` records a decision for one project.
  Works without a data map for a shop plugin that has no schema. A path is what the code may do, not proof that data
  was sent. Needs the optional package `typescript` for TS and JS. The first analysis, inside one
  function, stays as `--engine 1`.
- `stonekeep setup --preview` shows exactly what would be sent to the AI provider; `--alias` hides
  telling names.
- Library only: a data-subject-request case with calendar deadlines and Polish letters, and a prototype
  for resuming a deletion that stopped half way (`@stonekeep/core/recovery`).
- Every connector declares what the provider documents, what Stonekeep does and what it was checked
  against: `packages/docs/integracje.md`. Nothing was checked against a live provider.

### Detection

- **Expect new fields after upgrading.** `check` can fail until you run `stonekeep scan` and review the
  diff of the map. Some old entries disappear: `name` of things, `api_key_id`, `email_template_id`.
- **`mask` and `delete --mode anonymize` read a question as "yes".** Columns the scanner only asks about,
  such as `notes`, the tax number in a table of companies or the address of a warehouse, are masked or
  cleared too. Expect more columns than in 0.9.0 and look at the dry run: it lists them apart. To keep one,
  write `tables.<table>.keep: [{ column, reason }]`, for a masked copy `mask.columns: { table.column: keep }`.
- **What stays is named.** The plan, the report and `mask` list the columns that keep their value in the
  tables of the person (`staying`, `unmasked`). It is part of the plan code. `export` names tables it had
  to leave out (`uncovered`), `breach` the columns to check (`toCheck`), `discover` marks questions.
- `ropa`, `porady` and `dokumenty` are written from the map. They now say on stderr which fields are still
  open and therefore missing from the result.
- A column whose CHECK constraint, unique index or domain refuses a placeholder no longer stops the whole
  anonymization. The rest is cleared, the column is named and the request stays open.
- A rule of your own (`extraRules`) wins over the built-in ones where its confidence is 0.8 or more.
- Names are read as words with meanings instead of fixed phrases: Polish inflection, abbreviations
  (`nr_tel`), two languages in one name, names without a separator, a letter missing in a long word. The
  other words count too: `liczba_telefonow` and `adres_magazynu` are not somebody's data.
- The table helps where a name says too little. Other columns that describe a person raise doubtful
  names; dictionaries, templates, goods and places lower them.
- **Look yourself.** Free text (`uwagi`, `notes`) and unknown names in tables about people are listed
  apart. They are not counted as found, are not written to the map and do not stop `check`. JSON:
  `toCheck`, and `reasons` with the reason for every finding.
- **Not checked.** Django, Rails, Laravel, Hibernate, Liquibase, Drizzle and other schemas that Stonekeep
  does not read are named, also next to a schema that was read. So is SQL that a function runs later.
  JSON: `notChecked`.
- `scan` and `check` take `--lang pl`. Every finding says why it was reported.
- New category `other` for personal data without a category of its own, such as appraisals and penalties.
- Measured by an independent synthetic exam whose closed part the author of the rules never saw: it found
  0.339 of the personal fields before and 0.728 now, with precision 0.817 before and 0.949 now. Found
  and "look yourself" together: 0.889. This says nothing about real projects. The older corpus was too
  friendly. See `packages/core/eval/README.md`.

### Corrected

- **`check --format github` and `--format sarif` point at the right file in a project in a subfolder.** They named
  `prisma/schema.prisma` from the project, but GitHub reads paths from the top of the repository, so the annotations did not
  appear at the line and code scanning could not place the result. Now they say `apps/sklep/prisma/schema.prisma`, as `pr`
  and `check --base` already did. The text form keeps the path from the project.
- **`stonekeep setup` shows what the model wrote instead of obeying it.** Control characters in its notes could clear the
  screen above the question about saving, and nothing limited their length. Now they are written out, shortened, and marked in the
  terminal and in the file as the text of the model.
- **The MCP server marks names and texts of the project as untrusted data** in every answer and in its instructions, and
  a long answer comes in parts (`part`) that say what is missing and notice (`mark`) when the project changed between them. 1 MB of schema used to give an answer of 6 MB. The
  mark lowers the risk that a model obeys a column name; it does not remove it.
- `ropa` and `dokumenty` printed yesterday's date between midnight and 1 or 2 a.m. in Poland.
- A column added by `ALTER TABLE` in a file that sorts before the file that creates the table was lost
  without a warning. With `CREATE TABLE IF NOT EXISTS` the whole table was lost. Both are read now.
- The address of the Polish supervisory authority in generated letters and documents.
- Two projects of one repository with a table of the same name: the second definition no longer replaces
  the first, and a `DROP` or `ALTER` in one project no longer changes the table of the other. Before, a
  column such as `users.pesel` could disappear and `check` said OK. A warning names both files. A
  `stonekeep-ignore` marker in one project no longer hides the field of the other.
- A table created a second time without `DROP TABLE` no longer hides the fields of the first definition,
  and tables of the same name in two schemas or databases of one file (`auth.users` and `app.users`,
  `USE a` and `USE b`) are read apart. The fields of all definitions stay and a warning names the files.
- Columns that were skipped without a word are read: tables after the data rows of a `pg_dump`, tables
  after a MySQL `DELIMITER` block, `RENAME TABLE` and `sp_rename`, every column of a T-SQL `ADD a, b`,
  `INHERITS`, `CREATE TABLE AS`, materialized views, composite types, DDL in `DO` blocks, shared
  OpenAPI parameters and bodies, `allOf`, `$ref` to another file, `anyOf` with `null`, and the columns a
  TypeORM entity takes from its base class (`Customer.email` beside `Person.email`).
- A quote that is never closed, a copy of an unknown table and a `CREATE TABLE` that was not understood
  are reported as `incomplete`, so `check` fails instead of passing with a hole.
- `init` speaks of a check in CI only when a workflow checks this project, quotes folder names, adds a
  workflow per project, completes a workflow cut by a stopped run, and with `--force` prints every line
  it removes.
- Printed commands work as typed after `npx`, also in Windows PowerShell.
- Every TODO of `stonekeep.ropa.yaml` counts as an open point; `ropa --strict` now exits 1 on them.
- The data map and the files of `init`, `ropa` and `dokumenty` are written beside their place and moved,
  so a stopped run leaves no half file.
- Texts about the 72 hours: they run from becoming aware of the breach and only when a notification is
  required. The controller decides, not the data protection officer.

## 0.9.0

### Detection

Measured on a labelled corpus of 327 field names (`packages/core/test/detection-corpus.json`): the
0.8.0 rules got 142 of them wrong, these rules get all of them right. The rules were tuned on this corpus, so that is no measure of new names. The corpus includes the
languages added below, so part of that gap is new coverage.

- **The table name settles ambiguous fields.** `users.name`, `customers.city` and `patients.weight`
  are reported; `products.name`, `warehouses.city` and `products.weight` no longer are. New
  `entityHints` section in the rules file, see `packages/docs/rules.md`.
- **Sensitive names ending in `_status`, `_type` or `_template` are no longer ignored**:
  `blood_type`, `marital_status`, `vaccination_status`, `fingerprint_template`.
- **Names with a prefix or without separators**: `billing_first_name`, `customer_first_name`,
  `FIRSTNAME`, `EMAILADDRESS`, `DATEOFBIRTH`, `STREETADDRESS`, `phone1`, `address1`.
- **New kinds of fields**: card last four digits and expiry, house and apartment numbers,
  city/state/country next to an address, last known location, device identifiers (IMEI, push
  tokens, visitor ids), social network accounts, profile photos, vehicle registration, employment
  and immigration status, criminal records, vaccination and pregnancy, security questions and
  backup codes, generic document numbers inside person tables.
- **Languages**: German, French, Spanish and Italian names, more Polish ones (`miasto`, `nr_domu`,
  `stan_cywilny`, `wyznanie`, `diagnoza`, `grupa_krwi`, `karta_pobytu`, `numer_karty`), and
  letters such as `ß` and `ø` are folded (`straße` matches `strasse`).
- **Fewer false alarms**: `cell` (a spreadsheet cell), `race_condition`, `pin_position`,
  `bind_address`, `host_address`.

After upgrading, run `stonekeep scan` and review the diff of the data map: fields that are newly
found fail `check` until they are mapped, and fields that are no longer reported show up as stale.

### Hardening

Fixes for four CodeQL alerts.

- `normalizeName` and `coarseType` run in linear time. Two regular expressions backtracked
  quadratically on a long run of capitals, underscores or spaces.
- Breach report: a backslash in a table cell is escaped before the `|`, so `\|` in a name cannot
  break out of the cell.
- Site build: file names are fully escaped before they go into a regular expression, and tags are
  stripped from FAQ text repeatedly until none are left.

## 0.8.0

The scanner no longer passes by skipping. Either it reads a schema, or it says that it could not
and `check` fails.

### Upgrading

- **`check` now fails when part of the schema could not be read.** Unreadable files or directories,
  binary or oversized `.sql`/`.prisma` files, a `CREATE TABLE` whose brackets never close, and
  OpenAPI or JSON Schema files with syntax errors are listed under `incomplete` and make `check`
  exit with `1`. Fix the file, add it to `exclude` in `stonekeep.config.json`, or pass
  `--allow-incomplete` (GitHub Action input: `allow-incomplete`).
- **The scanner finds fields it used to miss** (list below). After upgrading, `check` may report
  them as unmapped. Run `stonekeep scan`, review the diff of `stonekeep-datamap.json` and commit it.

### Fields that were missed before

- SQL: column and table names with non-ASCII letters (`imię`, `płeć`, `zamówienia`).
- SQL: every statement after the first one in scripts without semicolons, and T-SQL scripts that
  separate batches with `GO`.
- SQL: `ALTER TABLE ... ADD (a int, b text)`, `CREATE TABLE ... (LIKE other)` and MySQL
  `CREATE TABLE copy LIKE original`.
- SQL: everything after a string literal that ends with a backslash (`DEFAULT 'C:\'`), and after
  quoted identifiers that contain a quote or `--`.
- SQL: files saved as UTF-16 with a byte order mark.
- TypeORM: `@Column` fields of base and embedded classes that have no `@Entity`; `.mts` and `.cts`
  files.
- OpenAPI: inline schemas under `paths` (parameters, request bodies, responses), Swagger 2 body
  parameters and response schemas. Their entity is the operation, e.g. `POST /users.request.email`.
- JSON Schema and OpenAPI in YAML: every document of a multi-document file, and schemas reached
  through anchors and aliases.

### False positives removed

- SQL: DDL inside a function body quoted with a numbered dollar tag (`$fn1$ ... $fn1$`) is no longer
  read as a real table.

### Other

- `scan` and `check` report `incomplete` in text, JSON and GitHub annotation output; the MCP server
  returns it too.
- A directory that cannot be listed no longer aborts the scan: it is reported as incomplete.
- A datamap entry is not called stale while its source file could not be read.
- New tests: 24 reliability cases, including property-based tests that feed the four parsers
  arbitrary input and require that they neither throw nor return malformed fields.
