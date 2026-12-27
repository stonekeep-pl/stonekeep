# MongoDB

`stonekeep mongo` reads a MongoDB database: its collections and the names of their fields, the documents
of one person, and a copy of those documents. It only reads. Deletion is refused.

> **Not checked on a real server.** No MongoDB server and no `mongodb` driver were at hand when this was
> written. The code is written against the documentation of the driver in versions 6 and 7, and every test
> runs against a stand-in driver kept in memory. Every output of the command says so:
>
> „Uwaga: tej części nie sprawdzono na prawdziwym serwerze MongoDB. Testy przeszła tylko na atrapie
> sterownika, więc pierwszy wynik porównaj ręcznie z bazą.”
>
> In JSON the same stands in the field `checked` (`"nie sprawdzono na prawdziwym serwerze"`). Until somebody
> has gone through [the first run against a real server](#the-first-run-against-a-real-server), treat a
> result as a help for a person who checks it, not as proof.

## What it is, and what it is not

Two things follow from "not checked" and are kept by the program itself. The manifest of every copy made from
MongoDB carries `"checked": "nie sprawdzono na prawdziwym serwerze"`. And where `stonekeep.mongo.yaml` lies in
the folder of the project, no assessment of a request reads as closable: `stonekeep delete` (also with
`--require-closable`, which then ends with 4) and `stonekeep request-status` say "Wniosku nie można jeszcze
zamknąć" and add that the documents in MongoDB are removed by the administrator and confirmed by a person.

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
npm install mongodb@7
```

Without it the command reads nothing and says:

„Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko
polecenie „stonekeep mongo”. Zainstaluj go w projekcie: npm install mongodb@7, potem uruchom to samo
polecenie jeszcze raz. Adapter napisano dla wersji 6 i 7 sterownika i nie sprawdzono na prawdziwym serwerze.”

Versions 6 and 7 are the ones the code was **written for, not run against**. Any other major version is
refused before it is loaded.

## The config

The address is never in the file: the file names the environment variable that holds it. All names below
are invented.

```yaml
version: 1
connection:
  urlEnv: SKLEP_MONGO_URL # the NAME of the variable with mongodb://… or mongodb+srv://…
  database: sklep
  timeoutMs: 30000 # the server ends each operation after this time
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

Each of these is shown by a test, against the stand-in:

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
JSON (`{"$oid": …}`, `{"$date": …}`, `{"$numberDecimal": …}`, `{"$numberLong": …}`, `{"$binary": …}`). The
manifest says `complete`, `missing` (collections not searched), `leftOut` (shared documents that are not
in the copy) and `alsoOthers` (shared documents that are, to be read before the copy is given out).
An existing file is never written over. The manifest says that the adapter is unchecked (`checked`), and so does the
output of the command.

## What is refused

`stonekeep mongo delete` refuses before it reads the config, loads the driver or opens a connection, with
exit code 5:

„Stonekeep nie usuwa jeszcze danych z MongoDB, więc niczego w tej bazie nie zmienił i wniosku osoby nie
może dla niej zamknąć: dokumenty tej osoby musi usunąć administrator bazy.”

„Co działa: „stonekeep mongo find” pokaże kolekcje i liczby dokumentów tej osoby, a „stonekeep mongo
export” zapisze same dokumenty do pliku, z którym administrator może je odszukać.”

`find` and `export` repeat the first sentence, and their JSON has `"deletion": "refused"`. A request for
erasure that covers a MongoDB database is closed by a person, after the administrator removed the
documents by hand; `stonekeep request-status` knows nothing of MongoDB and must not be read as covering it.

## The interface and the stand-in

`packages/core/src/mongo/driver.ts` holds the only calls of the driver that the code uses, as types of its
own: `new MongoClient(url, options)`, `connect`, `db`, `close`; `listCollections().toArray()`,
`collection`, `command` (only `ping` and `buildInfo`); `find(filter, { limit, maxTimeMS })`,
`countDocuments`, `estimatedDocumentCount`, `aggregate` (only one `$sample` stage); cursors as async
iterators with `close`; and `new ObjectId(hex)`. The filters it sends are equality on a dotted path and
`$in`. **There is no call that writes among these types**, so the code cannot call one, and the tests show
that the only methods that reach the driver are these readings.

`packages/core/test/mongo-standin.ts` is the stand-in: these calls over documents in memory, with BSON
classes that carry the `_bsontype` mark, equality by type as the manual describes it (ObjectId against
text, numbers of every numeric type by value, texts by code points, `null` against a missing field, arrays
as a whole and by element, embedded documents by fields in order), time limits as error 50, and errors
whose made-up texts hold values on purpose. An operator, a stage, an option or a method the adapter was
not written for throws, and a method that writes throws the loudest. It has tests of its own
(`mongo-driver.test.ts`).

Where a real server may differ from it is listed at the top of that file. The main points: a collection
with a collation of its own compares texts by that collation; `$sample` may use another plan and is random;
documents come in no promised order; `estimatedDocumentCount` on a view was not checked; `maxTimeMS` counts
all batches together and can end a reading in the middle; authentication, TLS, replica sets and sharding
are not modelled at all.

## The first run against a real server

Use a copy of the database or a test database, a login with the role `read`, and somebody who can look
into the database with `mongosh`.

1. `npm install mongodb@7`, then `stonekeep mongo schema`. It must connect, and the server version it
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
   `$numberDecimal`) must be those of the documents, and `sha256sum -c SHA256SUMS` must pass.
10. With the profiler on (`db.setProfilingLevel(2)` on the test database), confirm that the session sent
    only `find`, `aggregate`, `count`, `listCollections`, `ping` and `buildInfo`.
11. Repeat 1, 5 and 9 with `mongodb@6`.

Write down the server version, the driver version and the day. Only then may the sentence "not checked on
a real server" be changed, and only for what was checked.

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
