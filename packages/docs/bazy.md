# Bazy danych: co działa i jak to sprawdzono

Jedna tabela dla wszystkich baz. Kolumna „Jak sprawdzono” mówi, na czym stoi każde zdanie z kolumny
„Co działa”. Gdzie czegoś nie uruchomiono na prawdziwym serwerze, jest to napisane wprost.

Stan po wersji 0.10.0, jeszcze niewydany.

## Silnik: kopia, plan i usuwanie danych jednej osoby

| Baza                | Co działa                                                                                                                                                                                    | Jak sprawdzono                                                                                                                                                                                                                                                                                                                                                                                                        | Czego program odmawia                                                                                                                                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL          | `discover`, `export`, `delete` (plan i `--apply`, usuwanie i anonimizacja), `mask`, `breach`                                                                                                 | Cały zestaw testów na PostgreSQL 14, 15, 16, 17 i 18 oraz na 17 w WebAssembly (PGlite). W tej pracy silnika nie zmieniano; uruchomiono tylko testy na PGlite                                                                                                                                                                                                                                                          | Serwera starszego niż 13 i baz z listy w [engine.md](engine.md)                                                                                                                                                                                                                                            |
| MySQL               | `discover`, `export`, `delete` (plan i `--apply`)                                                                                                                                            | Testy na prawdziwych serwerach z listy w [mysql.md](mysql.md): 8.4.7 (Windows), 8.4.13 i 8.0.46 (Linux, Ubuntu). W tej pracy serwery nie były uruchomione, więc tych testów nie powtórzono                                                                                                                                                                                                                            | `--apply` na każdej wersji spoza listy, `mask`, `breach`                                                                                                                                                                                                                                                   |
| MariaDB             | To samo co MySQL                                                                                                                                                                             | Testy na prawdziwych serwerach z listy w [mysql.md](mysql.md): 11.4.14, 10.11 i 10.6. W tej pracy ich nie powtórzono                                                                                                                                                                                                                                                                                                  | `--apply` na każdej wersji spoza listy, `mask`, `breach`                                                                                                                                                                                                                                                   |
| SQLite              | `discover`, `export` (także `--dry-run`), `delete`: plan i `--apply` (usuwanie i anonimizacja) w systemach Linux i Windows, z kodem planu, raportem i dziennikiem przebiegu jak w PostgreSQL | Prawdziwe pliki, dwa sterowniki: `node:sqlite` (Node 26.15, SQLite 3.54.1) i `better-sqlite3` 12.11.1 (SQLite 3.53.2). Te same plany co PostgreSQL dla tego samego sklepu i przychodni. Dowody zapisu napisano i uruchomiono w Windows, a niezależny przegląd uruchomił je w Linuksie na obu sterownikach, z własnymi atakami. Prawdziwy przebieg przez wiersz poleceń: testy w Windows. Opis: [sqlite.md](sqlite.md) | `delete --apply` w każdym innym systemie (macOS też: tam nikt tego nie sprawdził) i w Node.js starszym niż 22.13 bez `better-sqlite3`. Wymazania bajtów z pliku: po przebiegu trzeba samemu wykonać `VACUUM` i punkt kontrolny. `mask`, `breach`. Pliku zaszyfrowanego, `:memory:`, pliku, którego nie ma  |
| MongoDB             | Osobne polecenie `stonekeep mongo`: kolekcje, nazwy i typy pól z próbki (nigdy wartości), dokumenty jednej osoby, kopia do ZIP                                                               | Jeden prawdziwy serwer: MongoDB 8.3.18, 27.12.2026, ze sterownikami `mongodb` 8.0.0 (Node.js 24.22.3), 7.10.1 i 6.22.0 (Node.js 22.23.5), 34 z 34 sprawdzeń `node tools/mongo-proof/run.mjs` każdy, dane wymyślone. Testy w repozytorium: sterownik 8.0.0 na lokalnej imitacji protokołu, która serwerem nie jest, i atrapa sterownika w pamięci. Opis: [mongodb.md](mongodb.md)                                      | Innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów `mongodb+srv`, usługi Atlas. Usuwania (`stonekeep mongo delete`) i wszystkiego, co zapisuje, w ogóle nie ma, i wniosku osoby nie da się przez tę bazę zamknąć: to decyzja, a nie brak testu |
| SQL Server          | Tylko odczyt schematu z plików (niżej). Silnik nie łączy się z SQL Server                                                                                                                    | Jest plan pracy z jej rozmiarem: [sqlserver.md](sqlserver.md). Żadnego kodu silnika, żadnego serwera                                                                                                                                                                                                                                                                                                                  | `connector: sqlserver` nie istnieje, plik konfiguracji z taką wartością jest błędem                                                                                                                                                                                                                        |
| Snowflake, BigQuery | Tylko odczyt schematu z plików (niżej)                                                                                                                                                       | Jak niżej                                                                                                                                                                                                                                                                                                                                                                                                             | Jak SQL Server                                                                                                                                                                                                                                                                                             |

Na PostgreSQL, MySQL i MariaDB program zachowuje się tak jak w 0.10.0: ten sam wiersz planu, to samo zdanie.
Do plików silnika dopisano tylko nazwę „SQLite” w typach i jeden powód odmowy, którego te serwery nie zwracają.

## Skan: schemat czytany z plików, bez serwera

Skan nie łączy się z żadną bazą. Czyta pliki projektu. Dla każdego rodzaju są dwa zestawy wymyślonych plików:
roboczy, na którym pisano czytniki, i odłożony, napisany przed czytnikami i uruchomiony raz. Liczby to pola
znalezione z oczekiwanych; błędnych pól nie było w żadnym zestawie.

| Rodzaj plików                    | Zestaw roboczy | Zestaw odłożony | Uwagi                                                                             |
| -------------------------------- | -------------- | --------------- | --------------------------------------------------------------------------------- |
| Skrypty T-SQL (SQL Server)       | 37 z 37        | 42 z 42         | Nawiasy, `GO`, `IDENTITY`, `sp_rename`, komentarze `MS_Description`               |
| Zrzuty SQLite (`.dump`)          | 47 z 47        | 55 z 55         | `WITHOUT ROWID`, `STRICT`, tabele fts5                                            |
| DDL Snowflake                    | 38 z 38        | 41 z 41         | W odłożonym jedna zbędna uwaga przy `SET MASKING POLICY`, zostawiona bez poprawki |
| DDL BigQuery                     | 57 z 57        | 38 z 38         | Pola `STRUCT` jako `kolumna.pole`, tablice jako `kolumna[].pole`                  |
| dbt (`schema.yml`)               | 34 z 34        | 41 z 41         | Tylko kolumny opisane w pliku właściwości                                         |
| Mongoose                         | 54 z 54        | 57 z 57         | Rozwinięcia, wtyczki i schematy z innych plików są wskazane z plikiem i wierszem  |
| Walidatory MongoDB `$jsonSchema` | 34 z 34        | 38 z 38         | W skryptach i w plikach JSON                                                      |
| Modele Prisma dla MongoDB        | 31 z 31        | 40 z 40         | Typ złożony jest wypisany pod polem modelu: `Klient.adres.ulica`                  |

Czym te liczby nie są: oba zestawy napisał ten sam autor co czytniki, tego samego dnia. Zestaw odłożony
pokazuje, że czytników nie dopasowano do pojedynczych plików. Nie pokazuje, jak czytają schematy prawdziwych
projektów. Żaden serwer SQL Server, Snowflake ani BigQuery nie sprawdził, czy te skrypty są poprawne. Szczegóły:
[`packages/core/test/schematy/bazy/README.md`](../core/test/schematy/bazy/README.md).

Strona `podglad.html` nie czyta żadnego z nowych rodzajów plików. Czyta je program: `stonekeep scan`.

## Zdania, które program mówi

SQLite, `delete --apply` w systemie, w którym zmiany pliku nikt nie sprawdził:

> „Zmianę pliku SQLite sprawdzono tylko w systemach Linux i Windows, a to jest macOS. Tutaj jej nie
> sprawdzono, więc usuwanie i anonimizacja z --apply są w tym systemie wyłączone. Pliku nie otwarto i niczego
> nie zmieniono. Działają plan (to samo polecenie bez --apply) i kopia danych osoby (stonekeep export).”

SQLite, po prawdziwym przebiegu:

> „Zostało do zrobienia: program usunął lub wyczyścił wiersze, ale ich bajtów z pliku nie wymazał. […] wykonaj
> w programie sqlite3 dwa polecenia: VACUUM; a potem PRAGMA wal_checkpoint(TRUNCATE); […] Ocena wniosku tego
> nie obejmuje, tak samo jak nie obejmuje kopii zapasowych pliku […].”

MongoDB, `stonekeep mongo delete`:

> „Stonekeep nie usuwa jeszcze danych z MongoDB, więc niczego w tej bazie nie zmienił i wniosku osoby nie może
> dla niej zamknąć: dokumenty tej osoby musi usunąć administrator bazy. To decyzja, a nie brak testu: odczyt
> sprawdzono na prawdziwym serwerze, a usuwania z MongoDB program nie ma.”

MongoDB, każde wyjście polecenia:

> „Uwaga: tę część sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18 (27.12.2026), ze sterownikami
> mongodb 8.0.0, 7.10.1 i 6.22.0. Nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów,
> przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas, więc tam pierwszy
> wynik porównaj ręcznie z bazą.”

MongoDB, serwer w innej wersji niż sprawdzona, dodatkowo:

> „Ten serwer podaje wersję 7.0.14, a sprawdzono tylko 8.3.18.”

## Czego brakuje wobec innych narzędzi

- Usuwania w MongoDB i w pliku SQLite.
- Połączenia z SQL Server, Snowflake i BigQuery: jest tylko odczyt ich schematów z plików.
- Oracle, DynamoDB, Redshift, Cassandra i innych baz: nie ma niczego.
- Przebiegu na MongoDB w wersji innej niż 8.3.18, na zestawie replik z kilku węzłów, z przełączeniem po awarii,
  na klastrze z shardingiem, przez adres `mongodb+srv` i w usłudze Atlas. Polecenie do takiego przebiegu jest
  gotowe (`node tools/mongo-proof/run.mjs`, opis w [mongodb.md](mongodb.md)).
