# MySQL i MariaDB

`discover`, `export` i `delete` działają z MySQL i MariaDB tak samo jak z PostgreSQL: ten sam plan, te
same pytania, te same kody wyjścia. O tym, czyje są wiersze, decyduje ten sam kod. Tu jest tylko to, co
na tych serwerach jest inne. `mask` i `breach` działają tylko z PostgreSQL.

## Gdzie wolno zmieniać dane

Podgląd i kopia danych działają na każdej wersji. `delete --apply` działa **tylko** na wersjach, na których
przeszły testy:

| Serwer  | Wersja  | System     |
| ------- | ------- | ---------- |
| MySQL   | 8.4.7   | Windows 64 |
| MariaDB | 11.4.14 | Windows 64 |

Na każdej innej (także Linux, Percona, Amazon RDS i Aurora, klaster Galera) program pokazuje plan, mówi, że
wersji nie sprawdzono, i niczego nie zmienia. Inna wersja może inaczej liczyć, blokować i usuwać kaskadowo.
Nową wersję dopisuje się do listy `TESTED_SERVERS` dopiero wtedy, gdy przejdą na niej te same testy.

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
| wyzwalacz, którego program nie rozumie do końca                | plik, tabela bez transakcji, nieznana funkcja: można zatwierdzić nazwę  |
| tabela bez klucza głównego i bez unikalnego indeksu            | nie da się wskazać dokładnie tych wierszy                               |
| tabela `WITH SYSTEM VERSIONING` (MariaDB)                      | po usunięciu dane zostają w historii tabeli                             |
| dwa wiersze, które wskazują się nawzajem i nie mogą przestać   | serwer sprawdza klucze po każdym wierszu, a nie na końcu jak PostgreSQL |

## Na co uważać

- **Porównywanie tekstów.** Dla serwera `was@x.pl`, `WAS@x.pl` i `wąs@x.pl` mogą być równe. Program porównuje
  litera po literze. Klucz, który jest tylko podobny, nie znajduje nikogo. Dwa klucze, które serwer uważa za
  równe, zatrzymują pracę. Wiersze z adresem, który różni się tylko zapisem, są wymienione i zostają.
- **Długie teksty.** Adresu, telefonu i numerów tej osoby program szuka także w środku dłuższych tekstów, np. w
  `_billing_address_index` WooCommerce. MySQL nie radzi sobie ze wzorcem w bardzo długim tekście, dlatego powyżej
  2000 znaków liczy się sama wartość: może pojawić się jedno pytanie za dużo, ale nic nie ginie. Gdy zabraknie czasu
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
  jest pełna (kod 4), a program podaje polecenie GRANT, którego brakuje.
- **Kilka baz na jednym serwerze.** Każda baza, którą konto widzi, jest traktowana jak osobny schemat i trafia do
  listy miejsc do sprawdzenia. Dlatego konto powinno widzieć tylko jedną.
- **Tabele z innego serwera** (FEDERATED, CONNECT, Spider). Program ich nie czyta, bo pobrałby przez sieć
  całą tabelę, i nic w nich nie zmienia, bo takich zmian nie da się cofnąć. Wymienia je jako tabele z innego serwera.
  Sprawdź je tam, gdzie są.
- **Dzienniki serwera.** Gdy włączony jest `general_log` albo `slow_query_log`, serwer zapisuje zapytania razem z
  szukanymi wartościami, np. z e-mailem tej osoby. Plan o tym uprzedza. Wyłącz dziennik na czas pracy albo go potem usuń.
- **Wyzwalacze.** Program czyta ich treść do końca: tabele, widoki i funkcje, do których sięgają. Jeśli czegoś nie
  rozumie albo nie da się tego cofnąć (plik, tabela MyISAM, nieznana funkcja), odmawia i podaje nazwę. Osoba odpowiedzialna
  może ją zatwierdzić: `trigger-function:<nazwa>`. Funkcję musi przy tym widzieć konto programu (prawo EXECUTE), inaczej
  nikt by nie zauważył, że ją później zmieniono. Zapis do zwykłej tabeli InnoDB, np. dziennika zmian, zatwierdza się przez
  `trigger-table:<tabela>`; dotyczy to tylko dopisywania wierszy.
- **Zdarzenia (EVENT)** działają osobno i w swoim czasie. Plan je wymienia, jeśli konto ma prawo EVENT.
- **Czego nie widać:** replik, kopii zapasowych i dziennika binarnego.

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

Czy każde zabezpieczenie ma test, który go pilnuje, sprawdza drugie polecenie. Wyłącza je po kolei, tylko w pamięci:

```bash
export STONEKEEP_TEST_MYSQL_URL=mysql://root:…@127.0.0.1:3307/
export STONEKEEP_TEST_MARIADB_URL=mysql://root:…@127.0.0.1:3306/
node tools/mysql-proof/guards.mjs
```
