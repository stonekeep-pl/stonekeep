---
tytul: Protokół testu odtworzenia kopii zapasowej: wzór · Stonekeep
h1: Protokół testu odtworzenia kopii zapasowej: wzór
opis: Krótki wzór: która kopia, kto ją odtworzył, ile to trwało, czy liczby się zgadzają i co stało się z odtworzoną bazą. Przykład dla PostgreSQL.
okruch: Test odtworzenia kopii
opublikowano: 2026-12-28
zmieniono: 2026-12-28
---

**Krótko:** protokół ma odpowiedzieć na pięć pytań: którą kopię odtworzono, ile to trwało, do jakiej chwili sięgają dane, czy zawartość się zgadza i co stało się potem z odtworzoną bazą. Sam komunikat „kopia wykonana” nie odpowiada na żadne z nich. Niżej jest pusty wzór, ten sam wzór wypełniony po prawdziwym teście i objaśnienie pól.

Regularne testowanie zabezpieczeń i zdolność do szybkiego przywrócenia danych po awarii wymienia RODO wśród środków, które stosuje się odpowiednio do ryzyka (art. 32 ust. 1 lit. c i d). Wzoru protokołu w RODO nie znalazłem. **Nie jestem prawnikiem i to nie jest porada prawna.** To przykład układu, a nie wzór prawny. Źródła czytałem 28.12.2026.

## Pusty wzór do skopiowania

:::wzor
**Protokół testu odtworzenia kopii zapasowej** · Protokół nr [ ]

**Przygotował:** [imię i nazwisko, firma] · **Data testu:** [ ] · **Aplikacja:** [nazwa, rodzaj bazy] · **Narzędzia:** [nazwy i wersje]

**W skrócie:** [Dwa lub trzy zdania: czy kopia się odtworzyła, w jakim czasie, co się nie zgadzało.]

**Czego nie sprawdzono:** [Na przykład: działania aplikacji na odtworzonej bazie, plików użytkowników, pozostałych kopii, odtworzenia na nowym serwerze.] Protokół opisuje jedną kopię w jednym dniu.

| Pytanie | Wynik |
|---|---|
| Której kopii użyto? | [Data i godzina kopii, rodzaj, rozmiar. Kto ją przechowuje] |
| Gdzie ją odtworzono? | [Osobny serwer lub baza. Czy aplikacja była odłączona. Kto widział dane] |
| Ile to trwało? | [Pobranie kopii: . Odtworzenie: . Sprawdzenie: . Razem: ] |
| Ile może trwać? | [Dopuszczalny czas. Kto go ustalił] |
| Do jakiej chwili sięgają dane? | [Najnowszy wpis w odtworzonej bazie. Czego brakuje w stosunku do produkcji] |
| Ile danych wolno stracić? | [Dopuszczalny okres. Kto go ustalił] |
| Czy odtworzenie skończyło się bez błędu? | [Tak / nie, kod zakończenia] |
| Czy zawartość się zgadza? | [Liczba tabel i wierszy. Z czym je porównano. Kto to zrobił] |
| Czy usunięci wcześniej wrócili z kopii? | [Tak / nie / nie sprawdzono] |
| Co poszło nie tak? | [Co, kto poprawi, do kiedy] |
| Co stało się z odtworzoną bazą i plikami? | [Usunięto je: data, godzina. Potwierdza: ] |
| Kiedy następny test? | [Data. Odpowiada: ] |

**Test prowadził:** [rola] · **Wynik potwierdza:** [inna osoba, rola]
:::

## Ten sam wzór, wypełniony

Czasy i liczby pochodzą z prawdziwego testu na wymyślonej bazie. *Pochyłe* wartości, czyli role, terminy i dopuszczalne wartości, są wymyślone. Wymyślone są też godziny wpisów w bazie.

:::wzor
**Protokół testu odtworzenia kopii zapasowej** · Protokół nr *0/PRZYKŁAD* · **PRZYKŁAD, dane wymyślone**

**Przygotował:** *Jan Kowalski, Firma Przykładowa* · **Data testu:** 28.12.2026 · **Aplikacja:** zapisy na szkolenia, PostgreSQL · **Narzędzia:** pg_dump i pg_restore 18.7

**W skrócie:** Kopia odtworzyła się bez błędu w 5 sekund. Zawartość odtworzonej bazy jest taka sama jak zawartość kopii. Próba z celowo urwanym plikiem pokazała, że sam spis treści kopii nie wykrywa takiego uszkodzenia.

**Czego nie sprawdzono:** Działania aplikacji na odtworzonej bazie, odtworzenia na nowym serwerze, plików użytkowników i pozostałych kopii. Protokół opisuje jedną kopię w jednym dniu.

| Pytanie | Wynik |
|---|---|
| Której kopii użyto? | Kopia *nocna* z 28.12.2026, `pg_dump -Fc`, 12,7 MB (baza: 135 MB). Przechowuje ją: *administrator systemów* |
| Gdzie ją odtworzono? | W osobnej, pustej bazie na tym samym serwerze. Aplikacji nie podłączano. Dane widział: *administrator systemów* |
| Ile to trwało? | Pobranie kopii: nie dotyczy, leżała na tym samym komputerze. Odtworzenie: 5,0 s. Sprawdzenie zawartości: 7,5 s |
| Ile może trwać? | *4 godziny, ustalił dyrektor techniczny* |
| Do jakiej chwili sięgają dane? | Najnowsze logowanie w kopii: 28.12.2026, 01:59. W produkcji: 09:59. Brakuje 120 logowań |
| Ile danych wolno stracić? | *Jeden dzień, ustalił dyrektor techniczny* |
| Czy odtworzenie skończyło się bez błędu? | Tak, kod 0, z opcją `--exit-on-error` |
| Czy zawartość się zgadza? | Tak. 5 tabel, 1 430 000 wierszy, wiersz po wierszu z zawartością pliku kopii. Porównał: *programista* |
| Czy usunięci wcześniej wrócili z kopii? | Nie sprawdzono. Firma nie ma jeszcze listy usunięć |
| Co poszło nie tak? | Celowo urwany plik przeszedł sprawdzenie spisu treści (`pg_restore -l`). Czytanie całego pliku po każdej kopii doda: *administrator systemów, do 04.01.2027* |
| Co stało się z odtworzoną bazą i plikami? | Usunięto je: *28.12.2026, 15:30*. Potwierdza: *administrator systemów* |
| Kiedy następny test? | *Marzec 2027. Odpowiada: administrator systemów* |

**Test prowadził:** *administrator systemów* · **Wynik potwierdza:** *dyrektor techniczny*
:::

Pięć sekund to wynik małej bazy na jednym komputerze. O czasie u Państwa nic nie mówi.

## Skąd wziąć każdą wartość i co się dzieje, gdy się ją zgadnie?

**Data i rozmiar kopii.** Z samego pliku, nie z harmonogramu. Harmonogram mówi, kiedy kopia miała powstać. Rozmiar warto porównać z poprzednią: nagły spadek to pierwszy sygnał kłopotu.

**Czego nie sprawdzono.** Wpisujemy każdą rzecz, o którą klient mógłby zapytać, a której test nie objął. Przykładem jest sama aplikacja: baza może być kompletna, a program i tak nie wystartuje, bo brakuje pliku z ustawieniami albo klucza. Puste pole sprawia, że czytelnik uzna to za sprawdzone.

**Gdzie odtworzono.** Zawsze obok produkcji, nigdy na niej. Aplikacja i zadania w tle muszą być odłączone, bo odtworzona baza może zacząć wysyłać wiadomości do prawdziwych ludzi. W przykładzie użyto tego samego serwera, więc test nie mówi, czy poradzimy sobie po jego utracie. Dlatego stoi to w części „Czego nie sprawdzono”.

**Ile to trwało.** Mierzymy każdy etap osobno. Łatwo podać czas samego odtworzenia, a zapomnieć o pobraniu kopii i o sprawdzeniu. W przykładzie sprawdzenie trwało dłużej niż odtworzenie.

```bash
createdb -T template0 -E UTF8 TEST
time pg_restore --exit-on-error -d TEST kopia.dump
```

Bez `--exit-on-error` narzędzie domyślnie idzie dalej mimo błędów i podaje ich liczbę dopiero na końcu. Łatwo to przeoczyć.

**Ile może trwać i ile wolno stracić.** W ankietach te wartości nazywają się RTO i RPO. Ustala je ktoś, kto odpowiada za firmę, i robi to **przed** testem. Dopisane po teście zawsze się zgadzają i niczego nie mówią.

**Do jakiej chwili sięgają dane.** Pytamy odtworzoną bazę o najnowszy wpis w tabeli, w której stale coś przybywa:

```sql
SELECT max(kiedy) FROM logowania;
```

**Czy skończyło się bez błędu.** Kod zakończenia odczytujemy zaraz po poleceniu przez `echo $?`. Zero oznacza, że narzędzie nie zgłosiło błędu, a nie, że dane są kompletne. Od tego jest następne pole.

**Czy zawartość się zgadza.** Tu najłatwiej o fałszywy alarm. Porównanie liczby wierszy z produkcją prawie zawsze pokaże różnicę, bo produkcja poszła dalej. W przykładzie było to 120 logowań. Trzeba porównać odtworzoną bazę z samą kopią. Funkcja `wiersze`, opisana w [tekście o porównywaniu baz](usuwanie-danych-postgresql.html), dopisuje nazwę tabeli do każdego wiersza i sortuje całość:

```bash
pg_restore -a -f - kopia.dump | wiersze /dev/stdin > kopia.txt
pg_dump -a -d TEST | wiersze /dev/stdin > odtworzona.txt
cmp kopia.txt odtworzona.txt && echo zgodne
```

Takie porównanie dowodzi, że odtworzono to, co było w pliku. Nie dowodzi, że w pliku jest wszystko, co powinno. Dlatego ktoś, kto zna aplikację, powinien jeszcze przejrzeć listę tabel i ich liczebność.

**Czy usunięci wcześniej wrócili.** Kopia sprzed usunięcia nadal zawiera te osoby. Jeśli prowadzą Państwo listę usunięć, test to dobra okazja, żeby ją sprawdzić. [Jak sprawdzić, czy usunięte osoby nie wróciły z kopii](kopie-zapasowe-usuwanie-danych.html)

**Co poszło nie tak.** Pole, które najtrudniej wypełnić i które najwięcej daje. Protokół bez żadnej uwagi przy pierwszym teście budzi raczej pytania niż zaufanie.

**Co stało się z bazą i plikami.** Odtworzona baza to pełny zbiór danych klientów, zwykle gorzej chroniony niż produkcja. Wpisujemy godzinę jej usunięcia, a nie zamiar.

**Kto potwierdza.** Ktoś inny niż osoba, która prowadziła test. Klient widzi wtedy, że wynik obejrzały dwie osoby.

## Dlaczego nie wystarczy sprawdzić, że plik kopii istnieje?

Bo plik może być urwany, na przykład gdy w nocy skończyło się miejsce na dysku. Uciąłem kopię w połowie i sprawdziłem ją na trzy sposoby:

| Sprawdzenie | Wynik dla urwanego pliku |
|---|---|
| `pg_restore -l urwana.dump` (spis treści) | Kod 0, na liście wszystkie 5 tabel. **Nie zauważyło błędu** |
| `pg_restore -f /dev/null urwana.dump` (przeczytanie całości) | Błąd: nieoczekiwany koniec pliku, kod 1 |
| Odtworzenie do pustej bazy | Ten sam błąd, kod 1. Dane wróciły tylko w 2 z 5 tabel |

Drugie polecenie nie potrzebuje bazy i można je uruchamiać po każdej kopii. Pełnego testu nie zastępuje: mówi, że plik da się przeczytać, a nie, że da się z niego żyć.

## Jak często to robić?

Przepis mówi o regularnym testowaniu i nie podaje liczby. Rozsądne są moim zdaniem dwie okazje: stały termin, którego naprawdę Państwo dotrzymają, oraz każda duża zmiana, na przykład nowa wersja bazy albo nowy dostawca serwerów. Do ankiety klienta liczy się data ostatniego testu, a nie zapis w polityce.

---

**Źródła** (przeczytane 28.12.2026): [RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679), art. 32 ust. 1 lit. c i d · PostgreSQL: [pg_restore](https://www.postgresql.org/docs/current/app-pgrestore.html), [pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html) · własny test, PostgreSQL 18.7

*Prowadzę [Stonekeep](./), otwarty program do usuwania danych jednej osoby z bazy. Kopii nie robi i nie odtwarza. Do wydania wersji 0.10.0 proszę nie używać go do usuwania ani eksportu: w wersji 0.9.0 mogą objąć dane innych osób. [Protokół próby usunięcia](protokol-usuniecia-danych.html) zaczyna się jednak od tego samego pytania: czy kopia się odtwarza.*
