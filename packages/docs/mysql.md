# MySQL i MariaDB

`discover`, `export` i `delete` działają z MySQL i MariaDB tak samo jak z PostgreSQL: ten sam plan, te
same pytania, te same kody wyjścia. O tym, czyje są wiersze, decyduje ten sam kod. Tu jest tylko to, co
na tych serwerach jest inne. `mask` i `breach` działają tylko z PostgreSQL.

## Gdzie wolno zmieniać dane

Podgląd i kopia danych działają na każdej wersji. `delete --apply` działa **tylko** na wersjach, na których
przeszły testy:

| Serwer  | Wersja   | System       |
| ------- | -------- | ------------ |
| MySQL   | 8.4.7    | Windows 64   |
| MariaDB | 11.4.14  | Windows 64   |
| MySQL   | 8.4.13   | Linux        |
| MySQL   | 8.0.46   | Linux        |
| MySQL   | 8.0.46   | Ubuntu 22.04 |
| MySQL   | 8.0.46   | Ubuntu 24.04 |
| MariaDB | 11.4.14  | Ubuntu 24.04 |
| MariaDB | 10.11.20 | Ubuntu 22.04 |
| MariaDB | 10.6.28  | Ubuntu 22.04 |
| MariaDB | 10.11.14 | Ubuntu 24.04 |

„Linux” to wydanie producenta (MySQL Community Server). Wydania dla Ubuntu 22.04 i 24.04 to pakiety z samego Ubuntu, a MariaDB
także pakiety z mariadb.org. Na Linuksie liczą się też ustawienia serwera, z którymi przeszły testy, np. `sql_mode` i
`lower_case_table_names`. Jeśli są inne, program nazwie pierwsze z nich i niczego nie zmieni.

Na każdym innym serwerze (także Percona, Amazon RDS i Aurora, klaster Galera) program pokazuje plan, mówi, że wersji
nie sprawdzono, i niczego nie zmienia. Inna wersja może inaczej liczyć, blokować i usuwać kaskadowo.
Nową wersję dopisuje się do listy `TESTED_SERVERS` dopiero wtedy, gdy przejdą na niej te same testy.

**MySQL 8.0 i role.** Na MySQL 8.0 nie wystarczą prawa, które login ma tylko przez rolę, jeśli rola dostała je na nazwę
bazy z `\_` albo na wzorzec. Tak nadają je hostingi. Serwer odmawia wtedy loginowi bazy zarówno przy połączeniu, jak
i przy `USE`. Zmierzyliśmy to na 8.0.46; MySQL 8.4 takie prawa uznaje. Program mówi wtedy, co pomaga:

- nadać prawa samemu loginowi, bez roli;
- przejść na MySQL 8.4;
- nadać prawo roli na nazwę bez ukośnika. To też działa, ale wtedy `_` oznacza dowolny znak i prawo obejmuje także
  inne bazy o tak samo zbudowanej nazwie.

Wsparcie MySQL 8.0 zakończyło się w kwietniu 2026 r. wraz z wersją 8.0.46
([informacje o wydaniach MySQL 8.0](https://dev.mysql.com/doc/relnotes/mysql/8.0/en/)).

**Optymalizacja `derived_condition_pushdown`.** Od MySQL 8.0.22 program wyłącza ją dla swojego połączenia i sprawdza,
czy została wyłączona. Połączenie, które tego nie zachowa (np. przez pośrednika), program odrzuca i niczego nie czyta.
Zmierzyliśmy to na MySQL 8.4.7 w Windows i na trzech sprawdzonych wydaniach 8.0.46: przy włączonej optymalizacji
warunek poza `UNION ALL` ze wspólnego wyrażenia `WITH` pominął wiersz, który był w tabeli. Telefon, który ma też inna
osoba, uchodził wtedy za jej własny. MariaDB odpowiedziała poprawnie. Ustawienia sesji gubi zwykle pośrednik albo
pula połączeń: wtedy połącz się z serwerem bezpośrednio.

**Tabela, do której login nie ma praw, jest niewidoczna.** MySQL i MariaDB nie pokazują jej w `information_schema`, a
razem z nią jej kluczy obcych. Program jej więc nie widzi i nie nazwie w planie, nawet jeśli jej wiersze wskazują
wiersze tej osoby. Przebieg bez praw do całej bazy program odrzuca, zanim cokolwiek zmieni (`no_proof`), dlatego
nadaj loginowi prawa do całej bazy, a nie do pojedynczych tabel. Gdy login ma prawa tylko do niektórych kolumn
tabeli, MySQL odmawia odczytu całych wierszy i program nazywa tę tabelę. MariaDB pokazuje wtedy tabelę, ale bez jej
kluczy obcych.

**Baza WordPressa i PrestaShop jest tylko do podglądu**, na każdym serwerze. Te programy trzymają dane także
poza bazą (pliki, pamięć podręczna, drugi magazyn zamówień), więc zapis wprost do niej mógłby uszkodzić sklep.
Gotową konfigurację wypisze `stonekeep shop config`. Dalej: [woocommerce.md](woocommerce.md), [prestashop.md](prestashop.md).

## Pierwsze uruchomienie

```bash
npm install --save-dev mysql2@3 @faker-js/faker@10
```

Osobne konto do bazy, z prawami tylko do jednej bazy:

```sql
CREATE USER 'stonekeep'@'127.0.0.1' IDENTIFIED BY '…';
GRANT SELECT, SHOW VIEW, TRIGGER ON `sklep`.* TO 'stonekeep'@'127.0.0.1';         -- podgląd i kopia
GRANT UPDATE, DELETE ON `sklep`.* TO 'stonekeep'@'127.0.0.1';          -- dopiero dla --apply
GRANT PROCESS ON *.* TO 'stonekeep'@'127.0.0.1';                       -- dopiero dla --apply
```

```yaml
# stonekeep.connector.yaml
version: 1
connector: mysql # albo mariadb; to ten sam moduł, serwer sam mówi, czym jest
subject: { table: klienci, key: id }
```

Adres jest w zmiennej `STONEKEEP_DATABASE_URL`: `mysql://stonekeep:hasło@127.0.0.1:3306/sklep`. Nazwa bazy jest
w adresie. Z innego komputera dopisz `?ssl=1`: połączenie jest wtedy szyfrowane, a certyfikat sprawdzany.

### Po co PROCESS

Przed zatwierdzeniem zmian program pyta serwer, ile wierszy ta transakcja naprawdę zmieniła, łącznie z
wyzwalaczami i kaskadami, i porównuje to z planem. Serwer odpowiada tylko kontu z prawem PROCESS. To samo
prawo pokazuje klucze obce z innych baz na tym serwerze. Program monitorujący, który stale odczytuje transakcje, w
tym nie przeszkadza. Bez niego nikt nie zauważyłby usunięcia cudzego
wiersza, więc `--apply` się nie zacznie. Prawo TRIGGER jest potrzebne, bo bez niego serwer nie mówi, że jakieś
wyzwalacze w ogóle są. Na hostingu współdzielonym PROCESS zwykle nie dostaniesz. Zostaje wtedy podgląd i
kopia danych.

## Czego program odmawia

Podgląd mówi o tym od razu, `--apply` kończy się kodem 5 i niczego nie zmienia.

| Co                                                             | Dlaczego                                                                |
| -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| wersja spoza listy, klaster Galera                             | nikt tego nie sprawdził                                                 |
| brak PROCESS albo TRIGGER, klucz obcy z bazy, której nie widać | nie da się udowodnić, co zmieniono                                      |
| tabela MyISAM, Aria, MEMORY itp. w planie                      | nie ma transakcji, więc po błędzie nie da się niczego cofnąć            |
| wyzwalacz, którego program nie rozumie do końca                | plik albo nieznana funkcja: można zatwierdzić nazwę                     |
| wyzwalacz, który zapisuje do widoku, MyISAM albo niewidocznego | nie wiadomo, co dzieje się dalej: zatwierdzić się nie da                |
| tabela bez klucza głównego i bez unikalnego indeksu            | nie da się wskazać dokładnie tych wierszy                               |
| tabela `WITH SYSTEM VERSIONING` (MariaDB)                      | po usunięciu dane zostają w historii tabeli                             |
| dwa wiersze, które wskazują się nawzajem i nie mogą przestać   | serwer sprawdza klucze po każdym wierszu, a nie na końcu jak PostgreSQL |

## Na co uważać

- **Porównywanie tekstów.** Dla serwera `was@x.pl`, `WAS@x.pl` i `wąs@x.pl` mogą być równe. Program porównuje
  litera po literze. Klucz, który jest tylko podobny, nie znajduje nikogo. Dwa klucze, które serwer uważa za
  równe, zatrzymują pracę. Wiersze z adresem, który różni się tylko zapisem, są wymienione i zostają.
- **Długie teksty.** Adresu, telefonu i numerów tej osoby program szuka także w środku dłuższych tekstów, np. w
  `_billing_address_index` WooCommerce. MySQL nie radzi sobie ze wzorcem w bardzo długim tekście, dlatego powyżej
  10 000 znaków liczy się sama wartość: może pojawić się jedno pytanie za dużo, ale nic nie ginie. Gdy zabraknie czasu
  albo serwer przerwie szukanie, tabela jest na liście jako nieprzeszukana.
- **Zmiana tabel w trakcie.** Jeśli ktoś zmieni strukturę tabel podczas pracy programu, program się zatrzyma (kod 5)
  i niczego nie zmieni.
- **Liczby w tekście.** Dla serwera tekst `7 sztuk` równa się liczbie 7. Dla programu nie.
- **Klucze obce, których nie ma.** MyISAM wyrzuca klucz obcy bez słowa, a MySQL 8.4 ignoruje `REFERENCES` dopisane
  przy kolumnie. Program widzi tylko to, co zapisał serwer. Kolumny o nazwach takich jak `klient_id`, które nie
  mają klucza, wymienia i przeszukuje. Powiązanie dopiszesz w `tables.<tabela>.foreignKeys`.
- **Awaria dostawcy po usunięciu z bazy.** Raport podaje kod do `--finish-earlier-erasure`, jak przy PostgreSQL. Jest
  ważny 30 dni, bo serwer nie potwierdzi później tamtego usunięcia.
- **Przerwane połączenie.** Jeśli zerwie się w chwili COMMIT, program mówi „nie wiadomo”. Te serwery nie pamiętają, co
  się stało z transakcją, więc w tym jednym przypadku kodu nie ma: sprawdź, czy tej osoby już nie ma, i dokończ u
  dostawców ręcznie.
- **Za małe prawa.** Serwer nie pokazuje tabel, do których konto nie ma praw. Bez prawa SELECT do całej bazy kopia nie
  jest pełna (kod 4), a program podaje polecenie GRANT, którego brakuje. Kolumnę, której konto nie może odczytać,
  wymienia z nazwy i pracuje dalej bez niej.
- **Kilka baz na jednym serwerze.** Każda baza, którą konto widzi, jest traktowana jak osobny schemat i trafia do
  listy miejsc do sprawdzenia. Dlatego konto powinno widzieć tylko jedną. Wynik i plik `manifest.json` w kopii podają
  nazwy przeszukanych baz (`databases`). O bazie, której konto nie widzi, serwer nie mówi nic, więc „kopia jest pełna”
  dotyczy tylko baz z tej listy.
- **Tabele z innego serwera** (FEDERATED, CONNECT, Spider). Program ich nie czyta, bo pobrałby przez sieć
  całą tabelę, i nic w nich nie zmienia, bo takich zmian nie da się cofnąć. Wymienia je jako tabele z innego serwera.
  Sprawdź je tam, gdzie są.
- **Dzienniki serwera.** Gdy włączony jest `general_log` albo `slow_query_log`, serwer zapisuje zapytania razem z
  szukanymi wartościami, np. z e-mailem tej osoby. Plan o tym uprzedza. Wyłącz dziennik na czas pracy albo go potem usuń.
- **Wyzwalacze.** Program czyta ich treść do końca: tabele, widoki i funkcje, do których sięgają. Jeśli czegoś nie
  rozumie albo nie da się tego cofnąć (plik, nieznana funkcja), odmawia i podaje nazwę. Zapisu do widoku, do tabeli bez
  transakcji (np. MyISAM) albo do miejsca, którego konto nie widzi, nie można zatwierdzić: program nie sprawdzi, co dzieje się
  dalej, a wycofanie tego nie cofnie. Zmień wtedy wyzwalacz. W pozostałych przypadkach osoba odpowiedzialna
  może ją zatwierdzić: wkleja do `retentionApprovals` wiersz z odmowy, `trigger-function:<nazwa>#<16 znaków>`.
  Znaki po `#` to skrót treści tej funkcji i wszystkiego, co ona wywołuje po nazwie. Po każdej zmianie program pyta
  znowu. Taka sama baza odtworzona pod inną nazwą ma te same znaki. Funkcję musi przy tym widzieć konto programu (prawo EXECUTE, albo
  lepiej prawo do jej treści: w MySQL 8 `SHOW_ROUTINE`, w MariaDB `SELECT` na `mysql.proc`), inaczej
  nikt by nie zauważył, że ją później zmieniono. Zapis do zwykłej tabeli InnoDB, np. dziennika zmian, zatwierdza się przez
  `trigger-table:<tabela>`; dotyczy to tylko dopisywania wierszy.
- **Funkcja zmieniona przed chwilą.** Bez prawa do jej treści program poznaje zmianę tylko po czasie, a serwer zapisuje
  go w pełnych sekundach. Dlatego odmawia, gdy zmieniono ją w ostatnich dwóch sekundach. Zrób plan jeszcze raz za chwilę.
- **Zdarzenia (EVENT)** działają osobno i w swoim czasie. Plan je wymienia, jeśli konto ma prawo EVENT.
- **Czego nie widać:** replik, kopii zapasowych i tego, kto czyta dziennik binarny.

## Czego tu nie ma, a jest w PostgreSQL

Silnik jest jeden, a jego testy powstały dla PostgreSQL. Te, które dotyczą rzeczy nieznanych MySQL i MariaDB, są tu
pomijane z podaniem powodu. Tabela mówi, czy to samo zagrożenie ma na tych serwerach inną postać.

| W PostgreSQL                                                     | Czy zagrożenie jest też tutaj                                           | Co robi program                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| rozszerzenia i funkcje, które sięgają poza transakcję (`dblink`) | tak: zapis do pliku, tabela MyISAM, funkcja UDF, `NEXT VALUE FOR`       | czyta wyzwalacze do końca i odmawia z nazwą; sekwencję tylko wymienia                |
| tabele z innego serwera (`postgres_fdw`)                         | tak: FEDERATED, CONNECT, Spider                                         | nie czyta ich i nie zmienia, wymienia jako nieprzeszukane                            |
| wyzwalacz budzi inny program (`NOTIFY`)                          | nie ma `NOTIFY`, ale zdarzenia (EVENT) działają same                    | wymienia zdarzenia, jeśli konto ma prawo EVENT                                       |
| publikacje i sloty replikacji trzymają stare wiersze             | tak: dziennik binarny, repliki i programy, które go czytają             | mówi, że dziennik jest włączony. **Kto go czyta, tego nie widać: sprawdź to osobno** |
| widok zmaterializowany                                           | nie ma; jego rolę pełnią zwykłe tabele odświeżane zdarzeniem            | przeszukuje je jak każdą tabelę                                                      |
| duże obiekty, czyli pliki wskazywane numerem                     | nie ma; pliki leżą w kolumnach BLOB i znikają razem z wierszem          | kolumny BLOB w cudzych wierszach wymienia jako nieprzeszukane                        |
| row level security ukrywa wiersze                                | inaczej: serwer ukrywa tabele i kolumny, do których konto nie ma praw   | kopia nie jest pełna, program podaje brakujące polecenie GRANT                       |
| licznik zmian wyłączony (`track_counts`)                         | tak: bez prawa PROCESS nie widać, ile wierszy zmieniono                 | odmawia, zanim cokolwiek zmieni                                                      |
| wyzwalacz na jednej partycji, tabele dziedziczące                | nie ma                                                                  | nic                                                                                  |
| kolumna z indeksem słów (`tsvector`)                             | nie ma; indeks FULLTEXT nie jest kolumną i zmienia się razem z wierszem | nic                                                                                  |
| jeden numer osoby w kilku okresach (PostgreSQL 18)               | tak, w MariaDB (`WITHOUT OVERLAPS`)                                     | odmawia, bo numer wskazuje kilka wierszy                                             |
| maskowanie kopii bazy i raport naruszenia                        | nie dotyczy                                                             | te polecenia działają tylko z PostgreSQL i mówią o tym                               |

## Testy na własnym serwerze

Tylko dane testowe. Testy tworzą własne bazy `sk_sklepy_…` i konta `sk_s_…` i na końcu je usuwają.

Jedno polecenie uruchamia wszystko na podanym serwerze, a na końcu wypisuje wersję, system i wynik:

```bash
SERVER_URL=mysql://root:…@127.0.0.1:3306/ node tools/mysql-proof/run.mjs
```

Konto musi być administratorem serwera testowego, którego nikt inny nie używa: testy na chwilę zmieniają jego
ustawienia. Kod 0 oznacza, że przeszło wszystko. Wtedy i tylko wtedy polecenie wypisuje wiersz do `TESTED_SERVERS`.
Jeden przebieg dotyczy jednej wersji, jednego wydania i jednego systemu: pakiet z Ubuntu to inny serwer niż obraz
Dockera o tym samym numerze.

Wiersz zapisuje też ustawienia serwera z tego przebiegu: `lower_case_table_names`, `partial_revokes`, `sql_mode`,
`activate_all_roles_on_login`, `mandatory_roles` i `log_bin`. Program porównuje je przy każdym uruchomieniu. Tylko
wtedy, gdy wszystkie są takie same, pakiet Ubuntu lub Debiana z nowszym ostatnim numerem (`8.0.46-0ubuntu0.22.04.7`
zamiast `.6`) liczy się jako sprawdzony. Produkt, wersja, wydanie systemu, autor pakietu i system muszą się
zgadzać co do znaku. Inne ustawienie oznacza zwykłą odmowę.

Czy każde zabezpieczenie ma test, który go pilnuje, sprawdza drugie polecenie. Wyłącza je po kolei, tylko w pamięci:

```bash
export STONEKEEP_TEST_MYSQL_URL=mysql://root:…@127.0.0.1:3307/
export STONEKEEP_TEST_MARIADB_URL=mysql://root:…@127.0.0.1:3306/
node tools/mysql-proof/guards.mjs
```
