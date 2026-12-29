---
tytul: Protokół usunięcia danych osobowych: wzór i przykład · Stonekeep
h1: Protokół usunięcia danych osobowych: wzór
opis: Wzór protokołu na jedną stronę: co usunięto, co zostało, kto to sprawdził i co z kopiami zapasowymi. Z wypełnionym przykładem na wymyślonych danych.
okruch: Wzór protokołu usunięcia
opublikowano: 2026-12-28
zmieniono: 2026-12-28
---

**Krótko:** protokół ma pokazać, co usunięto, co zostało i dlaczego, kto to sprawdził i czego nie sprawdzono. Poniższy wzór dotyczy **jednej osoby** i próby na bazie odtworzonej z kopii. Jest do skopiowania i dopasowania do własnej firmy. To przykład układu, a nie wzór prawny: terminy, podstawy i zapisy umowy firma sprawdza sama. Pod pustym formularzem jest ten sam formularz wypełniony, a dalej objaśnienie każdego pola.

**Nie jestem prawnikiem i to nie jest porada prawna.** Źródła czytałem 28.12.2026. W [RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679) nie znalazłem wzoru takiego dokumentu. Art. 5 ust. 2 mówi, że administrator musi być w stanie wykazać przestrzeganie zasad.

## Pusty wzór do skopiowania

:::wzor
*Przykład układu, a nie wzór prawny.*

**Protokół próby usunięcia danych jednej osoby** · Protokół nr [ ]

**Przygotował:** [imię i nazwisko, firma] · **Data:** [ ] · **Aplikacja:** [nazwa, rodzaj bazy] · **Narzędzia:** [nazwy i wersje]

**W skrócie:** [Dwa lub trzy zdania: co zrobiono, na której bazie, z jakim wynikiem.]

**Czego nie sprawdzono:** [Pozostałe kopie zapasowe, pliki, poczta, usługi zewnętrzne, nazwiska w środku tekstów. Proszę skreślić tylko to, co naprawdę sprawdzono.] Protokół opisuje jedną bazę w jednym dniu. Nie jest oceną prawną.

| Pytanie | Wynik |
|---|---|
| Czy kopia zapasowa się odtwarza? | [Tak / nie, data. Czas: ] |
| Której kopii użyto? | [Data kopii. Kto ją przechowuje. Kto widział odtworzoną bazę] |
| Co usunięto? | [Liczba] wierszy w [liczba] tabelach; w [liczba] wierszach usunięto dane osoby albo powiązanie z nią |
| Jak to sprawdzono innym narzędziem? | [Nazwa narzędzia, liczba różnic. Kto przejrzał każdą z nich] |
| Co zostaje i dlaczego? | [Co, ile. Kto potwierdza podstawę] |
| Czy usunięci wcześniej wrócili z kopii? | [Tak / nie / nie sprawdzono. Ile osób sprawdzono i po czym ich szukano] |
| Co z tymi kopiami? | [Znikną do: . Odpowiada: ] |
| Kto zdecydował? | [Plan: . Zgoda: , data, godzina] |
| Co stało się z odtworzoną bazą i zrzutami? | [Usunięto je: data, godzina. Potwierdza: ] |

**Ustalenia potwierdza:** [rola po stronie firmy] · **Próbę prowadził:** [ ]
:::

**Odpowiedź dla klienta proszę napisać osobno, nie w protokole.** Wystarczy skrót z datą, z tym, co zostało, i z tym, czego nie sprawdzono. Przykład jest niżej, pod wypełnionym wzorem.

## Ten sam wzór, wypełniony

Przykład sformułowań, a nie wzór prawny. Liczby pochodzą z prawdziwej próby na małej bazie wymyślonej firmy szkoleniowej. *Pochyłe* wartości, czyli role, terminy i godziny, są wymyślone. Przykład z załącznikami jest [na stronie „Test krok po kroku”](proba-krok-po-kroku.html#protokol).

:::wzor
**Protokół próby usunięcia danych jednej osoby** · Protokół nr *0/PRZYKŁAD* · **PRZYKŁAD, dane wymyślone**

**Przygotował:** *Jan Kowalski, Wykonawca Przykładowy* · **Data:** 28.12.2026 · **Aplikacja:** zapisy na szkolenia, PostgreSQL · **Narzędzia:** psql i pg_dump 18.7, awk, sort, diff 3.10

**W skrócie:** Dane jednej osoby usunięto próbnie z bazy odtworzonej z kopii. Bazy produkcyjnej nie zmieniano. Porównanie zrzutów przed i po nie wykazało utraty danych innych osób. Zostaje faktura oraz imię tej osoby w komentarzu innego użytkownika.

**Czego nie sprawdzono:** Czy z kopii wróciły osoby usunięte wcześniej. Pozostałych kopii zapasowych, plików, poczty i usług zewnętrznych. Protokół opisuje jedną bazę w jednym dniu. Nie jest oceną prawną.

| Pytanie | Wynik |
|---|---|
| Czy kopia zapasowa się odtwarza? | Tak, 28.12.2026. Czas: poniżej sekundy (15 wierszy w 5 tabelach) |
| Której kopii użyto? | Kopia z 28.12.2026. Przechowuje ją: *administrator systemów*. Odtworzoną bazę widzieli: *administrator systemów, programista* |
| Co usunięto? | 6 wierszy w 4 tabelach; w 2 wierszach usunięto dane osoby albo powiązanie z nią |
| Jak to sprawdzono innym narzędziem? | Porównano dwa zrzuty z pg_dump: 8 różnic. Każdą przejrzał: *administrator systemów* |
| Co zostaje i dlaczego? | 1 faktura z nazwiskiem, bez e-maila; podstawę potwierdza: *główna księgowa*. 1 komentarz innej osoby z imieniem usuniętej; decyzja do: *04.01.2027* |
| Czy usunięci wcześniej wrócili z kopii? | Nie sprawdzono. Firma nie ma jeszcze listy usunięć |
| Co z tymi kopiami? | Znikną do: *27.01.2027*. Odpowiada: *administrator systemów* |
| Kto zdecydował? | Plan: *programista*. Zgoda: *dyrektor techniczny, 28.12.2026, 11:20* |
| Co stało się z odtworzoną bazą i zrzutami? | Usunięto je: *28.12.2026, 15:30*. Potwierdza: *administrator systemów* |

**Ustalenia potwierdza:** *dyrektor techniczny* · **Próbę prowadził:** *Jan Kowalski*
:::

**Co po takiej próbie mogą Państwo napisać klientowi:** „Dnia 28.12.2026 na bazie odtworzonej z kopii zapasowej usunęliśmy próbnie dane jednej osoby. Bazy produkcyjnej nie zmienialiśmy. Została faktura z jej nazwiskiem i jeden komentarz innej osoby, w którym pada jej imię. Porównanie bazy przed i po nie wykazało utraty danych innych osób. Nie sprawdziliśmy jeszcze, czy z kopii wróciły osoby usunięte wcześniej. Próba dotyczyła jednej bazy i nie objęła pozostałych kopii, plików, poczty ani usług zewnętrznych.”

Całą próbę, polecenie po poleceniu, można powtórzyć według tekstu [Jak usunąć dane jednej osoby z PostgreSQL i sprawdzić, że zniknęły?](usuwanie-danych-postgresql.html)

## Skąd wziąć każdą wartość i co się dzieje, gdy się ją zgadnie?

**Numer protokołu.** Kolejny numer albo numer zgłoszenia. Nazwiska usuniętej osoby nie wpisujemy: protokół krąży dłużej i szerzej niż baza, więc dane wróciłyby tylnymi drzwiami.

**Narzędzia.** Wynik `pg_dump --version` i podobnych poleceń. Bez wersji nikt nie powtórzy próby w tych samych warunkach.

**W skrócie.** Piszemy na końcu, z gotowej tabeli. To samo dotyczy zdania dla klienta. Słowa „próbnie” i „z bazy odtworzonej z kopii” muszą zostać. Bez nich klient przeczyta, że usunięto dane z produkcji.

**Czego nie sprawdzono.** Najważniejsze pole. Jeśli jest puste, protokół obiecuje więcej, niż wiadomo, i pierwszy znaleziony plik z nazwiskiem podważy całość.

**Czas odtworzenia.** Mierzymy go, na przykład poleceniem `time`. Wartość „około godziny” wpisana z pamięci przestaje być prawdą, gdy baza urośnie. W przykładzie jest ułamek sekundy, bo baza ma 15 wierszy. O Państwa bazie nic to nie mówi.

**Data kopii.** Z nazwy pliku lub systemu kopii, nie z harmonogramu. Harmonogram mówi, kiedy kopia miała powstać.

**Co usunięto.** Z porównania zrzutów, a nie z komunikatów `DELETE`. W przykładzie komunikaty mówiły o 4 wierszach, a zniknęło 6, bo dwa skasowała sama baza przez kaskadę. Kto przepisałby komunikat, podałby klientowi złą liczbę.

**Liczba różnic.** Powinna równać się sumie wierszy usuniętych i zmienionych. Tu 6 i 2 daje 8. Jeśli się nie zgadza, coś zmieniło się poza planem. Proszę to najpierw wyjaśnić, a protokół podpisać później.

**Kto przejrzał różnice.** Ktoś inny niż osoba, która usuwała. Wpisujemy rolę, nie nazwisko.

**Co zostaje.** Z listy spisanej przed usunięciem i z szukania po usunięciu. W przykładzie słowo „marta” było w 5 wierszach przed i w 2 po. Drugim trafieniem był komentarz innego użytkownika, którego nikt nie przewidział. Podstawę dla faktury wskazuje księgowość albo prawnik, nie programista.

**Czy wrócili usunięci wcześniej.** Szukamy po numerach z listy usunięć. Jeśli listy nie ma, uczciwy wpis brzmi „nie sprawdzono”. Zgadnięte „nie” to najłatwiejsze do obalenia zdanie w całym dokumencie. [Jak prowadzić taką listę](kopie-zapasowe-usuwanie-danych.html)

**Co z kopiami.** Data zniknięcia ostatniej kopii z tą osobą, wzięta z ustawień, a nie z polityki. Czy samo czekanie na ten dzień wystarczy, jest sporne. UODO w [odpowiedzi opisanej w swoim biuletynie](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/) mówi o usunięciu także z kopii. Oba stanowiska opisuję w [tekście o danych w kopiach zapasowych](kopie-zapasowe-usuwanie-danych.html).

**Kto zdecydował.** Chodzi o zatwierdzenie planu w firmie. Powinno mieć godzinę wcześniejszą niż usunięcie. Wpisane później nie pokazuje, że ktoś przeczytał plan na czas.

**Co stało się z bazą i zrzutami.** Wpisujemy po fakcie, z godziną. Zrzuty zawierają dane wszystkich klientów, więc zapomniany plik jest większym kłopotem niż ten, od którego się zaczęło.

## Czy ten wzór nadaje się na koniec umowy powierzenia? {#czy-ten-wzor-nadaje-sie-na}

Nie wprost. To dwie różne sytuacje, które RODO opisuje w różnych miejscach:

| | Jedna osoba | Koniec umowy |
|---|---|---|
| Skąd się bierze | Żądanie osoby, art. 17 RODO | Koniec usług, art. 28 ust. 3 lit. g RODO i umowa |
| Co znika | Dane jednej osoby, inne zostają | Według przepisu wszelkie dane osobowe i ich istniejące kopie, chyba że prawo nakazuje je przechowywać |
| Kto decyduje | Przepis nakłada obowiązek na administratora | Według przepisu administrator wybiera: usunięcie albo zwrot |
| Co najtrudniej wykazać | Że nie ucierpiały inne osoby | Że nic nie zostało, także w kopiach i u podwykonawców |

Co powinien zawierać dokument na koniec umowy, proszę sprawdzić w umowie i zapytać prawnika. Na taką rozmowę warto przynieść: numer umowy, informację, czy dane zwrócono i w jakiej postaci, listę systemów, listę podwykonawców i dzień, w którym znika ostatnia kopia. To moja lista, a nie lista z przepisu.

## Co zapisać po usunięciu w bazie produkcyjnej? {#a-po-prawdziwym-usunieciu-w-produkcji}

To osobny krok i osobny zapis. Większość pól pozostaje ta sama, ale w skrócie trzeba napisać, że zmieniono bazę produkcyjną, a zamiast porównania zrzutów podać to, co naprawdę sprawdzono. Na produkcji inni w tym czasie zapisują, więc takie porównanie pokazałoby też ich zmiany.

---

**Źródła** (przeczytane 28.12.2026): [RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679), art. 5 ust. 2, art. 17, art. 28 ust. 3 lit. g · [Biuletyn UODO, 28.11.2025](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/) · własna próba, PostgreSQL 18.7

*Prowadzę [Stonekeep](./), otwarty program do usuwania danych jednej osoby z bazy. Do wypełnienia tego wzoru nie jest potrzebny. Do wydania wersji 0.10.0 proszę nie używać go do usuwania ani eksportu: w wersji 0.9.0 mogą objąć dane innych osób. [Na stronie „Test krok po kroku”](proba-krok-po-kroku.html#protokol) jest ten sam protokół dla innej wymyślonej firmy.*
