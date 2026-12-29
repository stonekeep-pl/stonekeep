---
tytul: Usuwanie danych z kopii zapasowych: dlaczego osoba wraca
h1: Co z danymi usuniętej osoby w kopiach zapasowych?
opis: Usunięta osoba wraca po odtworzeniu kopii. Co pisze UODO, co EROD, jak prowadzić listę usunięć i dlaczego sam numer użytkownika na niej nie wystarczy.
og: Usunięta osoba wraca z kopii zapasowej
okruch: Kopie zapasowe
opublikowano: 2026-12-28
zmieniono: 2026-12-28
---

**Krótko:** kopia zrobiona przed usunięciem nadal zawiera dane tej osoby, więc po odtworzeniu bazy osoba wraca. UODO w [odpowiedzi opisanej w swoim biuletynie](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/) napisał, że przy uzasadnionym żądaniu dane trzeba usunąć także z kopii. Czy wystarczy poczekać, aż kopie wygasną, jest sporne. Od strony technicznej pomagają trzy rzeczy: ustalony sposób i termin czyszczenia kopii, lista usunięć przechowywana poza bazą i ponowne usunięcie po każdym odtworzeniu, zanim ktokolwiek zacznie pracować na tej bazie.

**Nie jestem prawnikiem i to nie jest porada prawna.** Piszę, co mówią źródła, które czytałem 28.12.2026. Miejsca, w których urzędy nie mówią tego samego, zaznaczam.

## Dlaczego usunięta osoba wraca?

Bo kopia jest zdjęciem bazy z jednej chwili i nie wie, co stało się później. Sprawdziłem to na małej, wymyślonej bazie firmy szkoleniowej w PostgreSQL. Kolejność była taka:

1. Nocna kopia. W bazie są Ewa (1), Marta (2) i Piotr (3).
2. Marta prosi o usunięcie. Znika 6 wierszy w 4 tabelach, a z jej faktury znika e-mail.
3. Rejestruje się Adam, dostaje numer 4 i wkrótce też prosi o usunięcie.
4. Awaria. Odtwarzamy nocną kopię.

```text
 id |     imie      
----+---------------
  1 | Ewa Klon
  2 | Marta Wierzba
  3 | Piotr Jesion
(3 rows)
```

Marta wróciła razem ze wszystkimi wierszami, a jej e-mail znów jest na fakturze. Baza nie zgłosiła błędu, bo z jej punktu widzenia wszystko się zgadza.

![Niedziela: kopia z Ewą, Martą i Piotrem. Poniedziałek: Marta usunięta. Wtorek: awaria, baza wraca z niedzielnej kopii i Marta znów w niej jest.](schemat-kopia-szeroki.svg)

**Czy tak jest przy każdym rodzaju kopii?** Nie. Jeśli mają Państwo kopię bazową i ciągłe archiwum dziennika WAL, PostgreSQL odtwarza kolejne zmiany po kopii. Przy odtworzeniu do samego końca powtórzy więc też usunięcie. Osoba wróci, gdy wybiorą Państwo punkt w czasie **sprzed** usunięcia, na przykład żeby cofnąć czyjąś pomyłkę. To mój wniosek z dokumentacji, tej wersji nie uruchamiałem.

## Co mówi UODO o danych osobowych w kopiach zapasowych? {#co-mowi-uodo}

W [biuletynie z 28 listopada 2025 r.](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/) UODO opisał odpowiedź udzieloną inspektorowi ochrony danych. W skrócie:

- kopia zapasowa to przechowywanie, a więc przetwarzanie danych i obowiązują w niej te same zasady,
- jeśli żądanie jest zasadne i nie ma wyjątku z art. 17 ust. 3 RODO, dane trzeba usunąć bez zbędnej zwłoki również z kopii,
- to, że z kopii nie da się wyjąć jednego rekordu albo że to długo trwa, nie jest na liście wyjątków.

Artykuł przywołuje też wskazówkę Ministerstwa Cyfryzacji: przywrócić kopię, usunąć z niej rekord i zrobić nową kopię, już bez niego. Biuletyn zastrzega, że nie każdy jego tekst jest oficjalnym stanowiskiem urzędu. Ten relacjonuje odpowiedź samego urzędu.

## Co mówią inni?

Europejska Rada Ochrony Danych (EROD) w [raporcie z 10 lutego 2026 r.](https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf), punkt 4.2.6, ujmuje to ostrożniej. Według raportu zmienianie kopii nie zawsze jest wskazane, bo ma ona chronić dane po awarii. Wtedy firma powinna mieć procedurę, która pamięta żądania usunięcia i wykonuje je na odtworzonym systemie, na ile to możliwe. Raport zaleca też sprawdzać usunięcie i umieć je wykazać. Połowa urzędów biorących udział w badaniu miała zastrzeżenia do tego, jak firmy radzą sobie z kopiami. To raport z kontroli, a nie wytyczne.

[Duński urząd](https://www.datatilsynet.dk/regler-og-vejledning/behandlingssikkerhed/sletning) uważa, że dane trzeba usunąć z kopii, jeśli jest to technicznie możliwe. Jeśli nie jest, firma ma według niego zadbać, by dane zniknęły po odtworzeniu, i może do tego potrzebować dziennika usunięć.

> **Sporne:** czy wystarczy poczekać, aż kopie same wygasną, na przykład po 30 dniach?
>
> **Przeciw:** w opisanej odpowiedzi [UODO](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/) mówi o usunięciu bez zbędnej zwłoki także z kopii i nie uznaje trudności technicznych za wyjątek. O samym czekaniu jako rozwiązaniu nie pisze.
>
> **Za ostrożnością przy zmienianiu kopii:** [EROD](https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf) pisze, że nie zawsze jest to wskazane, a wtedy firma powinna pamiętać żądania i wykonać je po odtworzeniu. Nie pisze jednak, że samo czekanie wystarczy. Zapowiada, że może wydać wskazówki, co przy kopiach znaczy „bez zbędnej zwłoki”.
>
> Rozstrzygnięcia nie znalazłem. O termin i jego uzasadnienie proszę zapytać prawnika albo inspektora ochrony danych i zapisać odpowiedź.

## Jakie są sposoby i jaki mają słaby punkt?

| Sposób | Co daje | Słaby punkt |
|---|---|---|
| Odtworzyć kopię, usunąć osobę, zrobić nową kopię i skasować starą | Danych nie ma też w kopii | Praca przy każdej kopii. Nową kopię trzeba sprawdzić, zanim skasuje się starą |
| Skrócić życie kopii | Dane znikają same po znanym terminie | Do tego dnia nadal są. Krótsza historia to mniejsza szansa na naprawę dawnej pomyłki |
| Lista usunięć i powtórka po odtworzeniu | Osoba nie wraca do działającej bazy | Nie usuwa niczego z samej kopii |

Od strony technicznej drugi i trzeci sposób zwykle najłatwiej wprowadzić od razu. Żaden z nich nie usuwa jednak pojedynczej osoby z kopii, która już istnieje. Który wystarczy w Państwa przypadku, to pytanie do prawnika albo inspektora ochrony danych.

## Co wpisać na listę usunięć?

Jak najmniej, bo lista też dotyczy ludzi. Nazwisko i e-mail nie są potrzebne. Duński urząd podaje przykład wpisu, który mówi tylko, który wiersz której tabeli usunięto. Listę proszę mimo to chronić tak jak inne dane osób: dopóki istnieje kopia, po numerze da się dojść do osoby. Na jakiej podstawie i jak długo ją prowadzić, to pytanie do prawnika albo inspektora ochrony danych.

Lista musi leżeć **poza bazą**. Inaczej cofnie się razem z nią. Wystarczy plik `usunieci.csv`:

```text
tabela,numer,utworzono,usunieto,kopie_do
uzytkownicy,2,2026-02-10 09:00:00+00,2026-12-01,2026-12-31
uzytkownicy,4,2026-12-02 11:00:00+00,2026-12-02,2027-01-01
```

Ostatnia kolumna to dzień, w którym znika ostatnia kopia z tą osobą. Potem wpis nie jest już potrzebny do tego celu. Art. 5 ust. 1 lit. e [RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679) mówi o przechowywaniu danych nie dłużej, niż jest to niezbędne do celu, dlatego datę końca warto wpisać od razu.

## Dlaczego sam numer nie wystarczy?

Po odtworzeniu cofają się też liczniki numerów. W mojej próbie licznik wrócił do 3. Dodałem więc nową osobę, tak jakby aplikacja ruszyła za wcześnie. Nina dostała numer 4, czyli dawny numer Adama. Skrypt, który usuwa „wszystkich z listy” po samym numerze, skasowałby konto Niny.

Dlatego na liście jest też data założenia konta. To zapytanie porównuje jedno i drugie i niczego nie usuwa:

```sql
CREATE TEMP TABLE usunieci (tabela text, numer int, utworzono timestamptz, usunieto date, kopie_do date);
\copy usunieci FROM 'usunieci.csv' WITH (FORMAT csv, HEADER)
SELECT l.numer,
       CASE WHEN u.id IS NULL THEN 'nie ma w bazie'
            WHEN u.utworzono = l.utworzono THEN 'WRÓCIŁ: usunąć ponownie'
            ELSE 'ten numer ma już ktoś inny: nie usuwać' END AS wynik
FROM usunieci l LEFT JOIN uzytkownicy u ON u.id = l.numer
WHERE l.tabela = 'uzytkownicy' ORDER BY l.numer;
```

```text
 numer |                 wynik                  
-------+----------------------------------------
     2 | WRÓCIŁ: usunąć ponownie
     4 | ten numer ma już ktoś inny: nie usuwać
(2 rows)
```

Po ponownym usunięciu Marty przy numerze 2 pojawia się „nie ma w bazie”. Jeśli numery w Państwa bazie są losowe (UUID), ten kłopot praktycznie znika, ale druga cecha na liście nadal chroni przed pomyłką w pliku.

## Co robić po odtworzeniu kopii, krok po kroku?

1. **Nie uruchamiać aplikacji.** Także zadań w tle, wysyłki wiadomości i integracji.
2. **Porównać bazę z listą** zapytaniem jak wyżej. Każdy wynik „ma już ktoś inny” wyjaśnia człowiek.
3. **Usunąć ponownie** te same osoby tym samym sposobem co za pierwszym razem, we wszystkich tabelach, a nie tylko w tabeli użytkowników.
4. **Sprawdzić wynik.** Najpewniej przez porównanie zrzutów przed i po. [Pokazuję to krok po kroku na PostgreSQL](usuwanie-danych-postgresql.html).
5. **Przesunąć liczniki** powyżej najwyższego numeru, jaki wydano przed awarią, jeśli go Państwo znają. Wtedy nikt nie dostanie numeru po kimś innym.
6. **Zrobić nową kopię** i dopiero teraz uruchomić aplikację.
7. **Zapisać**, kto to zrobił, kiedy i ile osób wróciło.

Ta lista kroków to moja propozycja, a nie zalecenie urzędu. Miejsce na zapis z próby na kopii jest we [wzorze protokołu usunięcia danych](protokol-usuniecia-danych.html).

## Co przygotować do odpowiedzi dla osoby, która prosiła o usunięcie?

Gotowego listu tu nie podaję, bo jego treść zależy od umowy, podstaw i terminów w Państwa firmie. Można jednak wcześniej zebrać fakty, o które zapyta osoba pisząca odpowiedź:

- kiedy usunięto dane z bazy,
- co zostało, na przykład faktury, i kto potwierdził podstawę,
- w których kopiach dane jeszcze są i do kiedy,
- czy w systemie pozostaje jakiś ślad, na przykład numer na liście usunięć, i do kiedy.

[RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679) mówi w art. 12 ust. 3, że administrator informuje osobę o podjętych działaniach. W art. 12 ust. 4 wymienia informacje dla osoby, gdy administrator działań nie podejmuje: powody, możliwość wniesienia skargi do organu nadzorczego i środki ochrony prawnej przed sądem.

**Pytania do prawnika albo inspektora ochrony danych:** co z tego wpisać, gdy usunięto tylko część danych? Kto odpowiada osobie: Państwo czy Państwa klient?

## Od czego zacząć jutro?

Od trzech pytań do osoby, która zajmuje się serwerami: ile dni żyje najstarsza kopia, kiedy ostatnio ktoś ją odtworzył i kto sprawdził wtedy, czy nie wrócili usunięci. Jeśli na trzecie nie ma odpowiedzi, dziś wystarczy założyć plik z pięcioma kolumnami.

---

**Źródła** (przeczytane 28.12.2026)

- [Biuletyn UODO, 28.11.2025](https://nowybiuletyn.uodo.gov.pl/usuwanie-danych-z-kopii-zapasowych-systemow-informatycznych/). Wskazówkę Ministerstwa Cyfryzacji („RODO – Informator”, s. 6) podaję za biuletynem.
- [EROD, raport o prawie do usunięcia danych, 10.02.2026](https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf), punkt 4.2.6, po angielsku
- [Datatilsynet, usuwanie danych](https://www.datatilsynet.dk/regler-og-vejledning/behandlingssikkerhed/sletning), po duńsku
- [RODO](https://eur-lex.europa.eu/legal-content/PL/TXT/?uri=CELEX:32016R0679): art. 4 pkt 2, art. 5 ust. 1 lit. e, art. 12 ust. 3 i 4, art. 17 ust. 1 i 3, motyw 26
- PostgreSQL: [ciągła archiwizacja i odtwarzanie do punktu w czasie](https://www.postgresql.org/docs/current/continuous-archiving.html)
- Własne uruchomienie: PostgreSQL 18.7, `pg_dump -Fc` i `pg_restore`, wymyślone osoby

*Prowadzę sam [Stonekeep](./), otwarty program do usuwania danych jednej osoby z bazy. Kopii zapasowych nie czyści i listy usunięć nie prowadzi. Do wydania wersji 0.10.0 proszę nie używać go do usuwania ani eksportu: w wersji 0.9.0 mogą objąć dane innych osób. [Na stronie „Test krok po kroku”](proba-krok-po-kroku.html#kopia) pokazuję podobny przykład: osobę, która wróciła z kopii.*
