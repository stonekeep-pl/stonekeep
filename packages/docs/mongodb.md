# MongoDB

`stonekeep mongo` reads a MongoDB database: its collections and the names of their fields, the documents
of one person, and a copy of those documents. It only reads. Deletion is refused.

> **Checked on one real server.** On 2026-12-27 the command ran against MongoDB 8.3.18 with the official
> drivers `mongodb` 8.0.0, 7.10.1 and 6.22.0, with invented data: see
> [what was run, and what was not](#what-was-run-and-what-was-not). **Not shown:** other versions of the
> server, a replica set of several members, failover, sharding, `mongodb+srv` addresses, Atlas. Every
> output of the command says both:
>
> „Uwaga: tę część sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18 (27.12.2026), ze sterownikami
> mongodb 8.0.0, 7.10.1 i 6.22.0. Nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów,
> przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas, więc tam pierwszy
> wynik porównaj ręcznie z bazą.”
>
> A server that says another version gets one sentence more: „Ten serwer podaje wersję 7.0.14, a
> sprawdzono tylko 8.3.18.”
>
> In JSON the same stands in the field `checked`, beside `checkedServer: "8.3.18"`, `serverVersion`,
> `driverWrittenFor: [6, 7, 8]` and `driverRunWith: [6, 7, 8]`:
>
> „odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026) ze sterownikami mongodb 8.0.0,
> 7.10.1 i 6.22.0; nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na
> inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas”
>
> On anything from the second list, treat a result as a help for a person who checks it, not as proof, and
> go through [the steps by hand](#by-hand-on-a-copy-of-your-own-database).

## What it is, and what it is not

The manifest of every copy made from MongoDB carries the same `checked` as the JSON above. And where
`stonekeep.mongo.yaml` lies in the folder of the project, no assessment of a request reads as closable:
`stonekeep delete` (also with `--require-closable`, which then ends with 4) and `stonekeep request-status`
say "Wniosku nie można jeszcze zamknąć" and add that the documents in MongoDB are removed by the
administrator and confirmed by a person. **That `mongo delete` refuses and that no request closes because
of MongoDB is a decision, not a missing test:** the reading was checked on a server, and there is no
deletion from MongoDB.

MongoDB stands beside the relational engine, not inside it. `discover`, `export`, `delete` and `mask` know
nothing of it, `stonekeep.connector.yaml` has no entry for it, and nothing in Stonekeep marks a request as
done because of MongoDB. The command has a config of its own, `stonekeep.mongo.yaml`.

| Command                                                   | What it does                                                          |
| --------------------------------------------------------- | --------------------------------------------------------------------- |
| `stonekeep mongo schema` (alias `schemat`)                | Collections, and the names and types of fields from a sample          |
| `stonekeep mongo find --subject-env VAR` (alias `szukaj`) | The documents of one person: collections and counts, and what is open |
| `stonekeep mongo export --subject-env VAR --out file.zip` | A copy of her documents (alias `kopia`); `--dry-run` writes nothing   |
| `stonekeep mongo delete` (alias `usun`)                   | Refuses, exit code 5                                                  |

Options: `--config <file>` (default `stonekeep.mongo.yaml`), `--subject-env <VAR>` or `--subject <key>`,
`--key <field>` (which of `subject.keys` the key is; default the first), `--out`, `--dry-run`, `--json`.
Exit codes: 0 fine, 2 error, 4 the result is not whole or something is open, 5 refused.

## The driver

Stonekeep does not depend on `mongodb` and never downloads it. Install it in the project:

```
npm install mongodb@8
```

Versions 6, 7 and 8 are taken. Any other major version is refused before it is loaded, a newer one too:
nobody has looked at it yet.

| Driver      | Node.js it needs (its own `engines`) | Run against a real server                              |
| ----------- | ------------------------------------ | ------------------------------------------------------ |
| `mongodb@8` | 22.24 or newer                       | 8.0.0 on Node.js 24.22.3; also the tests, on imitation |
| `mongodb@7` | 20.19 or newer                       | 7.10.1 on Node.js 22.23.5                              |
| `mongodb@6` | 16.20.1 or newer                     | 6.22.0 on Node.js 22.23.5                              |

One release of each major ran, against MongoDB 8.3.18; other releases did not. Stonekeep itself runs on
Node.js 20.19, 22.13 and 24 or newer, and the driver 8 does not run on all of them: on Node.js 20, and on 22
before 22.24, install `mongodb@7`. The program reads the Node.js the installed driver asks for and refuses
before it loads it:

„W projekcie jest mongodb 8.0.0, które wymaga Node.js 22.24.0 lub nowszego, a tu działa Node.js 22.13.1.
Niczego nie odczytano. Uruchom Stonekeep na nowszym Node.js albo zainstaluj starszy sterownik: npm install
mongodb@7.”

Without the driver the command reads nothing and names the newest one that runs on the Node.js at hand:

„Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko
polecenie „stonekeep mongo”. Zainstaluj go w projekcie: npm install mongodb@8, potem uruchom to samo
polecenie jeszcze raz. Adapter napisano dla wersji 6, 7 i 8 sterownika (wersja 8 wymaga Node.js 22.24 lub
nowszego).”

## The config

The address is never in the file: the file names the environment variable that holds it. All names below
are invented.

```yaml
version: 1
connection:
  urlEnv: SKLEP_MONGO_URL # the NAME of the variable with mongodb://… or mongodb+srv://…
  database: sklep
  timeoutMs: 30000 # the server ends each operation after this time; see "Time limits"
  readPreference: primaryPreferred
subject:
  collection: klienci # the collection of people
  keys:
    - field: email # the first key is used unless --key names another
    - field: _id
      type: objectId # string (default), objectId or number
collections:
  zamowienia:
    person: # a document is hers when one of these fields holds a value of hers
      - path: klientId # equals her _id (the default)
      - path: kupujacy # an array of ids: entered without any sign
      - path: odbiorca.email
        equals: email # equals the field `email` of her document in `klienci`
    retain:
      reason: Dowody księgowe przechowujemy pięć lat od końca roku podatkowego.
  opinie:
    person:
      - path: autorId
        as: string # this collection keeps her ObjectId as text
references:
  # documents of `pozycje` belong to whoever the order they name belongs to
  - from: { collection: pozycje, path: zamowienieId }
    to: { collection: zamowienia, path: _id }
  # the address a customer names is hers, unless a document of somebody else names it too
  - from: { collection: klienci, path: adresId }
    to: { collection: adresy, path: _id }
    owned: true
notPersonal:
  produkty: Katalog towarów, bez danych osób.
sample: 200 # documents looked at per collection for the names of fields
depth: 4 # references followed in a row
maxDocuments: 10000 # per collection and person
```

`stonekeep mongo schema` also lists the references that the schemas of the project speak of (`ref` of
Mongoose, relations of Prisma), as a proposal: „To propozycja, program niczego z niej nie przyjął”. The
schemas have names of models, the database has names of collections, and a person writes the true ones
into `references`. No search ever uses a reference that is not in the config.

Give Stonekeep a login with the built-in role `read` on this one database. The code has no call that writes
(see below), but a right that the login does not have is the stronger promise.

### Time limits

Every command carries `timeoutMs` as its `maxTimeMS`, so the server ends it after that time: the readings,
the counts, the list of collections, and `ping` and `buildInfo` at the start. A reading that the server ends
so is said („serwer przerwał czytanie po limicie czasu”) and the run goes on. A server that stops answering
altogether is not waited for: the driver gives up `timeoutMs` plus at most five seconds after it asked
(`socketTimeoutMS`), and that too counts as a time limit. Connecting and choosing a server take at most
`timeoutMs`, and never more than fifteen seconds.

## What is read

- **Collections**: `listCollections`. Views, time series and capped collections are named as what they
  are. Collections of the server itself (`system.*`) are named and never opened.
- **Names and types of fields**: up to `sample` documents per collection. A collection that has no more
  documents than that is read whole, a larger one through `$sample`, and the output says which
  („obejrzano wszystkie dokumenty” or „obejrzano 200 dokumentów z około 48000, więc rzadkie pola mogły się
  nie pokazać”). Nested fields are `adres.ulica`, elements of arrays `pozycje[]`, and a field that has
  several types lists them all. Each field has the number of sampled documents it stood in.
- **The judgement of the names** is that of `stonekeep scan` for a column of a table (`judgeTable`, with
  the rules and decisions of `stonekeep.config.json` beside the config): what looks personal, with its
  category, and what a person has to decide.
- **The documents of one person**, for `find` and `export`: by her key in the collection of people, by the
  configured fields in the other collections, and along the configured references to the configured depth.
  A circle of references ends.

## What is never printed

A document cannot be asked for its names alone, so the program reads values. They never leave it, except
into the ZIP of `export`, which is the copy the person asked for:

- No output, JSON, error or exception holds a value of a document, the key of the person, or any part of
  the address. An error of the driver or the server is reduced to the class of the driver, the number of
  the error and its one-word name (`MongoDB MongoServerError, code 13, Unauthorized during …`); its text is
  dropped and the original error is not attached, because such a text can quote a document or the address
  with its password.
- A type is one of a fixed list of words. A document with a field of its own called `_bsontype` is an
  ordinary document, whatever stands in that field.
- **Keys that are data are not printed.** A key that is an e-mail, a number, an id, a token (letters and
  digits by turns), a date, a text with spaces or longer than 64 characters is counted, and what stands
  under it is listed under `*`: „zgody: 2 klucze wyglądają na dane (adres, numer, identyfikator), więc nie są
  wypisane; pola pod nimi stoją pod „*””. The same happens where an object has twenty or more different keys
  that nearly all stand in a document or two.
  **The limit of this:** a value used as a key that looks like an ordinary name, in an object with few
  keys (`{ kowalski: true }`), is printed as a field name. Nothing in such a key says that it is a value.

## What the search never does

Each of these is shown by a test, against the stand-in. The shop of these tests is also read with the
official driver through the imitation of the protocol, and gives the same result to the last count. On the
server, the script checked the shared order, the id kept as text, the other spelling and the collection
that was not searched.

- **A document that also names somebody else is never taken as hers alone.** Two customers on one order,
  her order with another person as the recipient, a line that names an order of hers and one of somebody
  else, an address that two customers name: such a document is counted apart („osobno 1 wspólnych z inną
  osobą”), asked about, left out of the copy (or put in and marked, with `shared: include`), and nothing is
  searched for through it.
- **The same key on several accounts is not one person.** When several documents of the people collection
  have the key, none of them is taken as her, nothing is searched for by their other fields, and `export`
  writes no file: „Kopii nie zapisano: ten klucz ma kilka dokumentów w kolekcji osób, więc nie wiadomo,
  czyje dane trafiłyby do pliku.” Use a key that one person has, for example `--key _id`.
- **A key never matches by accident in another type.** An ObjectId is not the text of its digits, and the
  number 7 is not the text `"7"`. When documents hold her key in another type, they are not taken and not
  passed by in silence: the search counts them and asks. If the collection really keeps the key so, write
  `as:` into the config.
- **Other spelling is asked about.** Texts are compared letter by letter, so `Anna@…` is not `anna@…` and
  `żółw` is not `zolw`. The search also counts the documents that hold her key in small letters, in
  capitals, or with a space before or after it, and asks about them. **It does not see other spellings**
  (mixed case such as `Anna.Kowalska@Example.PL` when the key was typed in small letters, other Unicode
  forms): a collection with such keys needs a look by hand, or a normalised field.
- **"That is all" is not said when it is not.** The result is marked as not whole (`complete: false`,
  exit code 4, „Wynik jest niepełny”) when a collection outside the config has field names that look
  personal or that a person has to decide about (it is named as not searched), when the server ended a
  reading at the time limit, when there were more documents than `maxDocuments`, when references go on
  deeper than `depth`, when a collection of the config is not in the database, or when a key was found in
  another type or spelling. Collections outside the config whose names show nothing are listed by name as
  not searched too.

## The copy

`export` writes the same ZIP as the relational `export`: `data/<collection>.json` and `.csv`,
`manifest.json` with the SHA-256 of every file, and `SHA256SUMS`. A document is a row, the fields at its
top are the columns, a nested value is JSON in its cell, and the types of BSON are kept as in Extended
JSON (`{"$oid": …}`, `{"$date": …}`, `{"$numberDecimal": …}`, `{"$numberLong": …}`, `{"$binary": …}`,
`{"$ref": …, "$id": …}`, `{"$code": …}`, `{"$minKey": 1}`, `{"$maxKey": 1}`). A 64-bit integer is always
`$numberLong`, with every digit, also beyond 2^53. A 32-bit integer and a double are both a plain number:
the driver hands them out as one type, and the copy cannot tell them apart. The
manifest says `complete`, `missing` (collections not searched), `leftOut` (shared documents that are not
in the copy) and `alsoOthers` (shared documents that are, to be read before the copy is given out).
An existing file is never written over. The manifest says how far the adapter was checked (`checked`), with
the version of this server where it is another one, and so does the output of the command.

## What is refused

`stonekeep mongo delete` refuses before it reads the config, loads the driver or opens a connection, with
exit code 5:

„Stonekeep nie usuwa jeszcze danych z MongoDB, więc niczego w tej bazie nie zmienił i wniosku osoby nie
może dla niej zamknąć: dokumenty tej osoby musi usunąć administrator bazy. To decyzja, a nie brak testu:
odczyt sprawdzono na prawdziwym serwerze, a usuwania z MongoDB program nie ma.”

„Co działa: „stonekeep mongo find” pokaże kolekcje i liczby dokumentów tej osoby, a „stonekeep mongo
export” zapisze same dokumenty do pliku, z którym administrator może je odszukać.”

`find` and `export` repeat the first paragraph, and their JSON has `"deletion": "refused"`. A request for
erasure that covers a MongoDB database is closed by a person, after the administrator removed the
documents by hand; `stonekeep request-status` judges nothing in MongoDB and must not be read as covering it.

## The interface, the stand-in and the imitation

`packages/core/src/mongo/driver.ts` holds the only calls of the driver that the code uses, as types of its
own: `new MongoClient(url, options)`, `connect`, `db`, `close`; `listCollections({}, { nameOnly: false,
maxTimeMS }).toArray()`, `collection`, `command` (only `{ ping: 1, maxTimeMS }` and `{ buildInfo: 1,
maxTimeMS }`, with no options beside them); `find(filter, { limit, maxTimeMS })`, `countDocuments`,
`estimatedDocumentCount`, `aggregate` (only one `$sample` stage); cursors as async iterators with `close`;
and `new ObjectId(hex)`. The filters it sends are equality on a dotted path and `$in`. The client is made
with `readPreference`, `serverSelectionTimeoutMS`, `connectTimeoutMS`, `socketTimeoutMS`, `appName:
'stonekeep'`, `retryWrites: false` and `useBigInt64: true`. **There is no call that writes among these
types**, so the code cannot call one, and the tests show that the only methods that reach the driver are
these readings.

There are two things the tests of the repository run against, and neither is a server. What was run on a
server is in [its own section](#the-run-against-a-real-server).

**The stand-in** (`packages/core/test/mongo-standin.ts`) is these calls over documents in memory, with BSON
classes that carry the `_bsontype` mark, equality by type as the manual describes it (ObjectId against
text, numbers of every numeric type by value and 64-bit integers exactly, texts by code points, `null`
against a missing field, arrays as a whole and by element, embedded documents by fields in order), time
limits as error 50, and errors whose made-up texts hold values on purpose. An operator, a stage, an option
or a method the adapter was not written for throws, and a method that writes throws the loudest. It has
tests of its own (`mongo-driver.test.ts`). Most tests use it, and they run everywhere.

**The imitation of the protocol** (`packages/core/test/mongo-wire.ts`) listens on 127.0.0.1 and speaks the
wire protocol of MongoDB as far as the command needs it: the greeting, SCRAM-SHA-256, `ping`, `buildInfo`,
`listCollections`, `find`, `aggregate`, `count`, `getMore`, `killCursors`, and errors. The official driver
connects to it as to a server, so on the driver's side of the socket everything is real: the address is
read by the driver, the commands are built and serialised by the driver with its own `bson`, the documents
come back through its deserialiser, the cursors and the errors are its own. The queries themselves are
answered with the code of the stand-in, so the imitation knows no more about a server than the stand-in
does. Its `buildInfo` says `stonekeepImitation: true`, which no server says.

The tests with the official driver need the package, which is not among the packages of Stonekeep. They run
where a variable names a folder in which it was installed, and are skipped everywhere else, with the
reason in the name of the skipped test:

```bash
npm install --prefix ../mongodb-driver mongodb@8      # outside the repository
pnpm build
STONEKEEP_MONGODB_DRIVER=../mongodb-driver pnpm exec vitest run \
  packages/core/test/mongo-real.test.ts \
  packages/cli/test/mongo-real-command.test.ts \
  packages/cli/test/mongo-proof-tool.test.ts
```

### What the official driver showed

Reading its code and types and running it found these differences from what had been written from the
documentation. All are corrected:

- **A time limit beside a command is dropped without a word.** `db.command({ ping: 1 }, { maxTimeMS })`
  sends no time limit at all: the driver takes `session`, `readPreference` and `timeoutMS` there and ignores
  the rest. The limit now stands in the command. `listCollections` had none and has one.
- **Nothing ended a wait for a server that went silent.** `maxTimeMS` is kept by the server; with a server
  that takes the connection and never answers, the command waited without end. `socketTimeoutMS` is now set.
- **64-bit integers came as two types.** Without `useBigInt64` the driver hands out a plain number where
  one holds the value, and its class `Long` beyond 2^53. The value was never wrong, but a field read as
  `number` in one document and `long` in the next, and the copy could not say that a small one was a 64-bit
  integer. With `useBigInt64` every one is a `bigint` and a `$numberLong` in the copy.
- **Four classes print themselves as "[object Object]".** `Code`, `DBRef`, `MinKey` and `MaxKey` have no
  text of their own, and that is what stood in a copy. Their fields are now written, as Extended JSON
  names them.
- **Nine error classes were not among the names that are repeated** (`MongoMissingDependencyError`,
  `MongoClientClosedError`, `MongoServerClosedError` and others): such an error was reported as "error"
  without its class. Every error class that 8.0.0 exports is now known, and a test compares the list.
- **The driver 8 needs Node.js 22.24.** See [the driver](#the-driver).
- **What had been assumed of the drivers 6 and 7 held in the releases that ran.** With 6.22.0 and 7.10.1 the
  whole script passed on the server, the check of a 64-bit number beyond 2^53 „to the last digit” and of
  the type `long` among them, so `useBigInt64` and every other call are taken by both. The Node.js they need
  is no longer from memory: their own `engines` say 16.20.1 (6.0.0 and 6.22.0) and 20.19.0 (7.0.0 and
  7.10.1). The run itself shows only that both work on Node.js 22.23.5, not where their minimum lies, and
  no older release of either was run.
- **The driver says two things for itself**: a greeting in the old framing (`ismaster`) when it opens a
  connection, and sometimes `endSessions` when it closes, without waiting for the answer. Neither reads or
  writes a document.

What the tests with the official driver show (`mongo-real.test.ts`, `mongo-real-command.test.ts`):

- `schema`, `find` and `export` print, word for word, what they print with the stand-in, and the copy is
  the same in every byte. So do the cases of a key that is an ObjectId, more documents than `maxDocuments`,
  a time limit of the server, and a 64-bit key beyond 2^53 next to its neighbour.
- Everything that arrived at the imitation in all these tests was a greeting, a login, `ping`,
  `buildInfo`, `listCollections`, `find`, `aggregate` (with `$match`, `$group` and `$sample` only),
  `count`, `getMore`, `killCursors` or `endSessions`. That the imitation would see a write is shown too: an
  insert, an update, a delete and a drop sent with the driver itself, past the command, arrive, are written
  down, and are refused to the role `read`.
- Every command carries the time limit of the config. A reading in several batches gets every document
  once, a cursor left early is closed on the other side, and no cursor is left open.
- The login goes through SCRAM-SHA-256 and the password is never among the bytes sent. A wrong password,
  an unknown login, a login without rights, a closed port, a connection closed in the middle and a server
  that goes silent each end with a sentence that names the variable, or the class and number of the error,
  and nothing of the address or of the answer of the server.
- Every BSON type comes through the driver as the type the command names, and into the copy as what it
  was.
- The program's own loader, placed in a project that has the driver, finds it, reads its version and the
  Node.js it needs, and loads it.

What these tests do not show, because the imitation is not a server: whether a server finds the same
documents for the same filter (equality by type, arrays, `null`), what `$sample` returns, how views and time
series answer, when a server really ends a reading at `maxTimeMS`, what a role allows, TLS, and the read
preference on a replica set. Those were looked at on a server once, see
[what was run](#what-was-run-and-what-was-not); the tests of the repository still do not repeat them. The
points where a server may differ from the stand-in are listed at the top of `mongo-standin.ts`: a collection
with a collation of its own compares texts by that collation; `$sample` may use another plan and is random;
documents come in no promised order; `maxTimeMS` counts all batches together and can end a reading in the
middle.

## The run against a real server

### What was run, and what was not

On 2026-12-27 the script below ran on a disposable cloud machine against **MongoDB 8.3.18** (the image
`mongo:8`), started with access control, with invented data:

| Driver           | Node.js | Result          |
| ---------------- | ------- | --------------- |
| `mongodb` 8.0.0  | 24.22.3 | 34 of 34 checks |
| `mongodb` 7.10.1 | 22.23.5 | 34 of 34 checks |
| `mongodb` 6.22.0 | 22.23.5 | 34 of 34 checks |

`ALL 34 CHECKS PASSED on MongoDB 8.3.18 with mongodb 8.0.0, Node.js 24.22.3, 2026-12-27.`

On the same server, beside the script and also with invented data, these held: fields with several types,
`null` against a missing field, an ObjectId kept as text, `$sample`, views, time series, a collection with
a validator, `maxTimeMS` ending a reading of 1.5 million documents („Wynik jest niepełny”), a role without
the right to one collection (the run stops with code 13 and copies nothing), a replica set of one member
with each `readPreference`, TLS with a certificate authority of its own, a document of 16 MB whole in the
copy, and field names with dots and dollars.

**Not shown:** other versions of the server, a replica set of several members, failover, sharding,
`mongodb+srv` addresses, and Atlas. Nor does the record of that day name a collection with a collation of
its own, or any release of a driver other than the three above. The command reads the version of the server
it talks to, and where that is not 8.3.18 it says so in every output: „Ten serwer podaje wersję 7.0.14, a
sprawdzono tylko 8.3.18.”

### One command

`tools/mongo-proof/run.mjs` does the run on a **disposable** server with invented data and says what it
found. It is here for a server or a driver that is not in the list above. Against the imitation of the tests
it goes through all of its 34 checks, says that this is no server, and ends with 3.

```bash
pnpm install && pnpm build
npm install --prefix ../mongodb-driver mongodb@8             # outside the repository
docker run --rm -d -p 127.0.0.1:27017:27017 mongo:8           # or any mongod that holds nothing of value
SERVER_URL=mongodb://127.0.0.1:27017/ STONEKEEP_MONGODB_DRIVER=../mongodb-driver \
  node tools/mongo-proof/run.mjs
```

The script writes, and Stonekeep does not. The script makes a database `stonekeep_proba_<random>` with an
invented shop (a view, a capped collection, a collection larger than the sample, a number beyond 2^53, a
shared order, an id kept as text), makes a login with the role `read` on it, and at the end removes both. It
never touches a database it did not make. Then it runs `schema`, `find` and `export` through the command
with the reading login and checks:

- the version of the server, the list of collections, the kinds (view, capped, `system.profile`), the
  fields and their types, the sample of 200 out of 250;
- the documents of the person against what it wrote, and against counts asked of the server directly;
- the questions: shared, another type, another spelling, not searched;
- the copy: the digests, the types (`$oid`, `$numberLong` to the last digit, `$date`, `$numberDecimal`), her
  card and not the neighbouring one;
- that no output holds a value, the login or the address, and that a wrong password names only the
  variable;
- from the profiler of the server: that the only operations it saw from Stonekeep were readings;
- **that the database is unchanged**: every collection, every document byte for byte, before and after,
  and `dbHash` of the server collection by collection.

An address that is not this computer (`localhost`, `127.0.0.1`, `[::1]`) is refused, and `mongodb+srv://`
always. For a server elsewhere that holds nothing of value, add `--this-is-a-disposable-server`. `--keep`
leaves the database for a look with `mongosh`.

Exit code 0: every check passed, and the script prints one line with the server version, the driver
version, the Node.js and the day. 1: a check failed. 2: it did not start. 3: nothing failed, but something
could not be shown, for example a mongod started without `--auth` does not hold the reading login to its
role. For the full run start the server with access control:

```bash
docker run --rm -d -p 127.0.0.1:27017:27017 -e MONGO_INITDB_ROOT_USERNAME=root \
  -e MONGO_INITDB_ROOT_PASSWORD=<a password made up for this run> mongo:8
SERVER_URL='mongodb://root:<that password>@127.0.0.1:27017/' STONEKEEP_MONGODB_DRIVER=../mongodb-driver \
  node tools/mongo-proof/run.mjs
```

Run it again with `mongodb@7` and `mongodb@6` in two more folders, as was done on 2026-12-27.

### By hand, on a copy of your own database

The script knows only its own shop. For a database of yours, use a copy of it or a test database, a login
with the role `read`, and somebody who can look into the database with `mongosh`.

1. `npm install mongodb@8`, then `stonekeep mongo schema`. It must connect, and the server version it
   prints must be the true one. Then repeat with a wrong password and a wrong host: the error must name the
   variable and nothing of the address.
2. Compare the list of collections with `show collections`, including views and time series.
3. For two collections, compare the fields with `db.<collection>.findOne()` and with a few documents picked
   by hand: nested fields, arrays, fields with several types, and the counts on a small collection.
4. Look through the whole output for a value: an e-mail, a number, a name. There must be none. If the
   database has objects whose keys are data, check that they are counted and not printed.
5. `stonekeep mongo find` for a test person whose documents you know. Compare every count with
   `db.<collection>.countDocuments({ <path>: <her value> })`.
6. Give the test person a document shared with another person, and a document that holds her id as text
   where the collection keeps ObjectIds. Both must come back as questions, not as hers.
7. If a collection has a collation (`db.getCollectionInfos()`), search for a key in another letter case and
   note what happens: the stand-in compares by code points only.
8. Set `timeoutMs: 100` on a large collection and check that the output says „serwer przerwał czytanie po
   limicie czasu” and does not end with an unexplained error.
9. `stonekeep mongo export --dry-run`, then with `--out`. Open the ZIP: the types (`$oid`, `$date`,
   `$numberDecimal`, `$numberLong`) must be those of the documents, and `sha256sum -c SHA256SUMS` must pass.
10. With the profiler on (`db.setProfilingLevel(2)` on the test database), confirm that the session sent
    only `find`, `aggregate`, `count`, `listCollections`, `getMore`, `killCursors`, `ping`, `buildInfo` and
    what the driver says for itself (`hello`, the login, `endSessions`).
11. On a replica set, run 5 once with `readPreference: secondary` and note whether a document written a
    moment before is found.
12. Repeat 1, 5 and 9 with `mongodb@7` and `mongodb@6`.

Write down the server version, the driver version and the day. A server version, a kind of deployment or a
driver that is not in [the list of what was run](#what-was-run-and-what-was-not) is news: tell us, and until
then the sentence of the command stays as it is.

## What is missing

Against connectors such as those of Ethyca (Fides), and not hidden:

- **Deletion, masking and anonymisation.** Nothing is written, ever.
- **Sharded clusters.** Nothing was written for them: `$sample` and counts go through `mongos` as any
  query would, and whether the results hold there is unknown.
- **Change streams and anything that follows writes.** A document written while `find` runs may be missed.
  There is no snapshot: each query sees the database as it is at that moment.
- **GridFS.** Files in `fs.files` and `fs.chunks` are ordinary collections to this command: named, sampled
  by field names, and not read as files.
- **Field-level encryption** (client-side or Queryable Encryption). Encrypted fields come back as binary
  and are named as `binary`; a key stored encrypted is not found.
- **Atlas specifics**: Atlas Search indexes, Data Federation, Online Archive, triggers, the Atlas Admin
  API. Documents in an online archive are not seen.
- **Collations**, as said above, and **keys in other spellings** beyond case and spaces around.
- **Schemas from validators at run time.** `schema` reads samples; the `$jsonSchema` validator of a
  collection is read from files by `stonekeep scan`, not from the server.
- **Several databases in one run**, and identity through other systems (`--saas-identity`).
- **A consent ledger, retention rules and request status.** None of them knows MongoDB.
