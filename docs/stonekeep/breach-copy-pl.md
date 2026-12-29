# Teksty po polsku: naruszenia ochrony danych (zadanie 13, rola 4)

Status źródeł (stan na 2026-12-15, po uzgodnieniu z rolą 1):

- RODO art. 33 i 34, tekst polski z Dz.Urz. L 119 z 4.5.2016 (EUR-Lex, CELEX 32016R0679): odczytano w przeglądarce 2026-12-15. Numery ustępów i liter w tym pliku, w raporcie i w karcie decyzji porównano z zapisanym wyciągiem z tego tekstu: zgadzają się. To nie jest wersja skonsolidowana.
- Art. 4 pkt 12 i motyw 85: wyciąg ich nie obejmuje; podajemy je za `docs/stonekeep/breach-law.md`.
- UODO https://uodo.gov.pl/pl/138/4596 („Nie każde naruszenie ochrony danych wymaga zgłoszenia do Prezesa UODO”, 5.10.2026): odczytano w przeglądarce 2026-12-15. Korzysta z niego pytanie o dane już publiczne (np. w CEIDG).
- Formularz zgłoszenia UODO (DOCX): nie przeanalizowano. Kanał zgłoszeń trzeba sprawdzić przed publikacją.
- `docs/stonekeep/breach-law.md` (rola 1): terminy uzgodniono. Termin art. 33 ust. 1 to „stwierdzenie naruszenia”. Teksty nadal powinien zatwierdzić polski prawnik.

Karta decyzji istnieje w programie (`stonekeep breach-card`, `packages/core/src/breach-card-pl.ts`). Przy różnicach w brzmieniu obowiązuje tekst z programu; sekcja 1 opisuje założenia.

Zasada przewodnia: Stonekeep nie rozstrzyga, czy doszło do naruszenia ani czy trzeba zgłosić. Wylicza termin, porządkuje fakty i przygotowuje projekt. Decyzję podejmuje wskazana osoba i zapisuje ją z uzasadnieniem. Niczego nie wysyła do UODO.

---

## 1. Karta decyzji po incydencie (do wydruku)

Każde pole ma odpowiedzi: **tak / nie / nie wiadomo**, a przy wyborze "nie wiadomo" pole "Dlaczego i kiedy sprawdzimy". Podpowiedzi programu są warunkowe, a ostateczna ocena należy do człowieka.

### Nagłówek

- Tytuł: **Karta decyzji po incydencie**
- Podtytuł: Dokument roboczy. Podpowiada, co sprawdzić. Nie zastępuje oceny osoby odpowiedzialnej.
- Pola: Numer incydentu / Nazwa organizacji / Osoba wypełniająca / Data i godzina wypełnienia

### A. Oś czasu

Uwaga nad tabelą: "Zdarzenie" i "naruszenie" to nie to samo. Zdarzenie to coś, co zauważono. Naruszenie jest stwierdzone dopiero wtedy, gdy jest wystarczająca pewność, że doszło do niego i że dotyczy danych osobowych.

| Etykieta                                           | Podpowiedź pod polem                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Zdarzenie (kiedy się zaczęło)                      | Data i godzina, jeśli znane. Jeśli nie, wpisz "nie wiadomo" i dlaczego.                                                                     |
| Wykrycie zdarzenia                                 | Kiedy ktoś (osoba lub system) zauważył coś niepokojącego. To jeszcze nie musi być naruszenie.                                               |
| Stwierdzenie naruszenia (przez administratora)     | Kiedy administrator uznał, z wystarczającą pewnością, że doszło do naruszenia ochrony danych osobowych. Od tej chwili liczy się 72 godziny. |
| Otrzymanie informacji od podmiotu przetwarzającego | Tylko jeśli naruszenie wystąpiło u podmiotu przetwarzającego. Jeśli administrator stwierdził naruszenie później, trzeba wyjaśnić różnicę.   |

Pole: **Z czego wynika data stwierdzenia?** (np. potwierdzenie z logów, informacja od dostawcy). Pole: **Co jeszcze sprawdzano, zanim uznano zdarzenie za naruszenie?**

Wiersz informacyjny (wyliczany): "72 godziny od stwierdzenia naruszenia (jeśli zgłoszenie jest wymagane) mijają: [wynik]. Wyliczenie pomocnicze. Moment, od którego biegnie termin, ocenia administrator." Bez daty stwierdzenia: "Termin 72 godzin nie jest liczony. Trwa wstępne ustalanie." Program nie podstawia bieżącej godziny.

### B. Rola organizacji

- Jesteśmy: ( ) administratorem ( ) podmiotem przetwarzającym ( ) nie wiadomo
- Jeśli podmiot przetwarzający: Administrator (nazwa i kontakt) / Kiedy powiadomiono administratora / Czy powiadomiono bez zbędnej zwłoki: tak / nie / nie wiadomo
- Podpowiedź: Podmiot przetwarzający powiadamia administratora, a nie organ nadzorczy. Zgłoszenie do organu należy do administratora (art. 33 ust. 2).

### C. Rodzaj naruszenia (można zaznaczyć kilka)

- [ ] Poufność: dane zobaczył lub dostał ktoś nieuprawniony
- [ ] Integralność: dane zmieniono lub uszkodzono bez uprawnienia
- [ ] Dostępność: dane zniknęły lub chwilowo nie można z nich korzystać
- Pole: Krótki opis, co się stało (bez wpisywania samych danych osobowych)
- Pole: Nie wiadomo jeszcze, który rodzaj. Dlaczego?

### D. Kontekst

| Pytanie                                                                                                                                        | tak | nie | nie wiadomo | Dlaczego / źródło |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --- | --- | ----------- | ----------------- |
| Dane były zaszyfrowane w sposób, który uniemożliwia ich odczyt osobom nieuprawnionym?                                                          |     |     |             |                   |
| Klucz szyfrujący pozostał bezpieczny (nie wyciekł razem z danymi)?                                                                             |     |     |             |                   |
| Wszystkie ujawnione dane były już legalnie publiczne (np. w CEIDG)? Jeśli obok były inne dane: "częściowo".                                    |     |     |             |                   |
| Skutki da się odwrócić (np. dane odzyskano z kopii, dostęp odcięto przed pobraniem)?                                                           |     |     |             |                   |
| Są wśród osób szczególnie narażone (dzieci, pacjenci, osoby w trudnej sytuacji)?                                                               |     |     |             |                   |
| Są dane szczególnych kategorii (art. 9) lub numery PESEL, dokumenty tożsamości, dane finansowe?                                                |     |     |             |                   |
| Możliwe szkody: kradzież tożsamości, strata finansowa, dyskryminacja, szkoda dla reputacji, utrata kontroli nad danymi (zaznacz, które realne) |     |     |             |                   |
| Zastosowano środki ograniczające skutki (zmiana haseł, odcięcie dostępu, prośba o usunięcie danych od odbiorcy)?                               |     |     |             |                   |

Pole: **Czego jeszcze nie wiemy** (lista; każda pozycja: kto sprawdza i do kiedy).

Podpowiedź: Szyfrowanie obniża ryzyko tylko wtedy, gdy dane są faktycznie nieczytelne dla osoby, która je zdobyła. Wyciek klucza razem z danymi to zmienia.

### E. Rekordy a osoby

- Liczba rekordów (przybliżona): ____ ( ) dokładna ( ) szacunek ( ) nie wiadomo
- Liczba osób, których dane dotyczą (przybliżona): ____ ( ) dokładna ( ) szacunek ( ) nie wiadomo
- Podpowiedź: Jedna osoba może mieć wiele rekordów, więc liczba rekordów nie jest liczbą osób. Do zgłoszenia podaje się obie liczby w przybliżeniu (art. 33 ust. 3 lit. a).
- Kategorie osób (np. klienci, pracownicy) i kategorie danych: ______

### F. Ocena A: Zgłoszenie do organu nadzorczego (art. 33)

Pytanie główne: **Czy jest mało prawdopodobne, by naruszenie skutkowało ryzykiem naruszenia praw lub wolności osób fizycznych?**

- ( ) tak, ryzyko jest mało prawdopodobne ( ) nie ( ) nie wiadomo
- Podpowiedź: "nie wiadomo" nie zwalnia ze zgłoszenia.
- Uzasadnienie (obowiązkowe, także przy "mało prawdopodobne"): ______

Podpowiedź programu (przykłady brzmienia, zależne od odpowiedzi w kartach D i E):

- "Wprowadzone dane wskazują na możliwe ryzyko dla osób. Zgłoszenie do organu wymaga decyzji."
- "Wprowadzone dane (zaszyfrowane, klucz bezpieczny) mogą wskazywać na małe prawdopodobieństwo ryzyka. Wymaga to potwierdzenia i uzasadnienia przez osobę odpowiedzialną."
- "Zbyt mało informacji, by podpowiedzieć. Uzupełnij pola oznaczone 'nie wiadomo'."

Decyzja A: ( ) zgłaszamy ( ) zgłoszenie wstępne, potem uzupełnienia ( ) nie zgłaszamy, bo ryzyko jest mało prawdopodobne ( ) decyzja odroczona do: ____

Podpowiedź: Odroczenie decyzji nie zatrzymuje 72 godzin.

### G. Ocena B: Zawiadomienie osób (art. 34)

Pytanie główne: **Czy naruszenie może powodować wysokie ryzyko naruszenia praw lub wolności osób fizycznych?**

- ( ) tak ( ) nie ( ) nie wiadomo; Uzasadnienie: ______

Wyjątki z art. 34 ust. 3 (zawiadomienie nie jest wymagane, jeśli zachodzi którykolwiek; zaznacz i uzasadnij):

- [ ] a) przed naruszeniem zastosowano środki (np. szyfrowanie), które uniemożliwiają odczyt danych osobom nieuprawnionym. Uzasadnienie: ______
- [ ] b) po naruszeniu zastosowano środki, które eliminują prawdopodobieństwo wysokiego ryzyka. Uzasadnienie: ______
- [ ] c) zawiadomienie wymagałoby niewspółmiernie dużego wysiłku. Wtedy zamiast tego potrzebny jest publiczny komunikat lub podobny równie skuteczny środek. Uzasadnienie i forma komunikatu: ______

Podpowiedź programu:

- "Wskazuje na wysokie ryzyko: [powody z karty D]. Zawiadomienie osób wymaga decyzji."
- "Możliwe zastosowanie wyjątku z art. 34 ust. 3 lit. a. Wymaga potwierdzenia, że szyfrowanie było skuteczne i klucz bezpieczny."
- Przypomnienie: organ nadzorczy może zażądać zawiadomienia osób, jeśli uzna, że ryzyko jest wysokie (art. 34 ust. 4).

Treść zawiadomienia (projekt): prosty język; opis naruszenia, kontakt do osoby w organizacji (np. inspektor ochrony danych), możliwe skutki, zastosowane i proponowane środki oraz co osoba może zrobić sama.

### H. Decyzja i uzasadnienie

- Decyzja w sprawie zgłoszenia do organu: ______
- Decyzja w sprawie zawiadomienia osób: ______
- Uzasadnienie (własnymi słowami, na podstawie powyższych pól): ______
- Decyzję podjął administrator. Osoba, która ją zapisuje: imię i nazwisko ______ funkcja ______ (plik karty przechowuje tylko funkcję)
- Inspektor ochrony danych, jeśli został wyznaczony, doradza; nie decyduje i nie podpisuje zgłoszenia.
- Data i godzina decyzji: ______ Podpis: ______
- Czy zgłoszenie wysłano? ( ) tak, dnia ____ przez (kanał) ____ ( ) nie. Program niczego nie wysyła; wysłanie jest czynnością człowieka.

### I. Wpis do ewidencji naruszeń (zawsze)

- [ ] Wpisano do ewidencji naruszeń (art. 33 ust. 5)
- Podpowiedź: Wpis robimy zawsze, także gdy nie zgłaszamy organowi ani nie zawiadamiamy osób. Ewidencja obejmuje fakty, skutki i podjęte działania, tak aby organ mógł sprawdzić zgodność z przepisami.
- Pola: numer wpisu / data wpisu / kto wpisał

### J. Uzupełnienia etapami

Jeśli nie da się podać wszystkich informacji od razu, można je przekazywać etapami, bez dalszej zbędnej zwłoki (art. 33 ust. 4).

| Etap               | Data | Co dodano | Kto |
| ------------------ | ---- | --------- | --- |
| Zgłoszenie wstępne |      |           |     |
| Uzupełnienie 1     |      |           |     |
| Uzupełnienie 2     |      |           |     |
| Zamknięcie         |      |           |     |

### K. Przyczyny opóźnienia

- Czy zgłoszenie do organu nastąpiło po upływie 72 godzin od stwierdzenia naruszenia? tak / nie / nie wiadomo
- Jeśli tak, przyczyny opóźnienia (do dołączenia do zgłoszenia, art. 33 ust. 1): ______

### L. Właściwy organ

- Organ nadzorczy w Polsce: Prezes Urzędu Ochrony Danych Osobowych (UODO). Kanał i formularz zgłoszeń: sprawdź na stronie UODO (stan z dnia sprawdzenia: ______).
- Jeśli naruszenie dotyczy osób w kilku państwach UE: [ ] sprawdzić, który organ jest wiodący. Wymaga decyzji osoby odpowiedzialnej.
- Podpowiedź: Przy przetwarzaniu transgranicznym właściwość może być inna niż UODO.

Stopka karty: "Karta jest pomocą w uporządkowaniu faktów. Nie jest poradą prawną. Decyzję podejmuje i uzasadnia administrator."

---

## 2. Teksty strony (`packages/site/index.html`)

Założenia prawdziwości: CLI wylicza termin i tworzy projekt dokumentu. Odliczanie na żywo istnieje tylko w komercyjnej konsoli, której kodu nie ma w repozytorium. Do UODO nic nie jest wysyłane automatycznie.

Uwaga ogólna: słowo "wyciek" w tytułach zostaje jako język potoczny odbiorcy, ale tekst ma odróżniać zdarzenie od stwierdzenia naruszenia.

| #   | Miejsce (path:line)        | Stary tekst                                                                                                          | Nowy tekst                                                                                                                                                                                 | Prawdziwe, gdy                                                                                                                                          |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | packages/site/index.html:9 | "...pilnuje 72 godzin po wycieku i przygotowuje dokumenty po polsku."                                                | "...liczy termin po naruszeniu i przygotowuje dokumenty po polsku." (krótszy)                                                                                                              | CLI zawiera wyliczenie terminu z daty podanej przez użytkownika.                                                                                        |
| 2   | :21                        | "Skan kodu, wnioski osób, wycieki w 72 godziny i dokumenty po polsku."                                               | "Skan kodu, wnioski osób, termin po naruszeniu i dokumenty po polsku." (równa długość)                                                                                                     | j.w.                                                                                                                                                    |
| 3   | :31                        | "Skan kodu, wnioski, wycieki, dokumenty."                                                                            | bez zmian                                                                                                                                                                                  | Brak twierdzeń o czasie ani wysyłce.                                                                                                                    |
| 4   | :156-157                   | "72 godziny" / "na zgłoszenie wycieku do Prezesa UODO, licząc od jego stwierdzenia."                                 | "72 godziny" / "na zgłoszenie naruszenia do UODO od jego stwierdzenia, chyba że ryzyko dla osób jest mało prawdopodobne."                                                                  | Opis odpowiada art. 33 ust. 1: termin dotyczy naruszenia, które nie jest mało prawdopodobne, by skutkowało ryzykiem.                                    |
| 5   | :237-238                   | "Wycieki" / "Zakres, kategorie, liczba osób i projekt zgłoszenia do UODO w kilka minut."                             | "Naruszenia" / "Zakres, kategorie, liczba osób i projekt zgłoszenia do UODO."                                                                                                              | CLI tworzy projekt. Słowo "w kilka minut" usunięte, bo czas zależy od wprowadzonych danych. Nagłówek można zostawić jako "Wycieki", jeśli układ wymaga. |
| 6   | :400                       | "3 Wyciek"                                                                                                           | "3 Naruszenie" (lub bez zmian "Wyciek")                                                                                                                                                    | Etykieta kroku.                                                                                                                                         |
| 7   | :401                       | "Gdy dojdzie do wycieku, liczy się czas."                                                                            | "Gdy dojdzie do incydentu, liczy się czas."                                                                                                                                                | Zdarzenie nie zawsze jest naruszeniem.                                                                                                                  |
| 8   | :403-404                   | "Zegar rusza w chwili, gdy stwierdzisz naruszenie. Masz 72 godziny, a Stonekeep przygotowuje to, co trzeba zgłosić." | "Termin biegnie od stwierdzenia naruszenia: zgłoszenie, jeśli jest wymagane, składasz bez zbędnej zwłoki, w miarę możliwości w 72 godziny. Stonekeep liczy termin i przygotowuje projekt." | Użytkownik wpisuje datę. Nie jest to licznik na żywo i nie jest to pewność, że zgłoszenie jest wymagane.                                                |
| 9   | :407-409 (lista)           | "Zakres, kategorie danych i liczba osób" / "Projekt zgłoszenia do UODO" / "Zawiadomienie osób, których to dotyczy"   | "Zakres, kategorie danych i liczba osób" / "Projekt zgłoszenia do UODO" / "Karta decyzji: zgłoszenie i zawiadomienie osób oceniane osobno"                                                 | Program nie tworzy pisma do osób, więc nie wolno go obiecywać. Karta (`stonekeep breach-card`) istnieje.                                                |
| 10  | :420                       | "Zostało do zgłoszenia w UODO"                                                                                       | "Przykład: termin do zgłoszenia"                                                                                                                                                           | Makieta. Odliczanie na żywo istnieje tylko w konsoli komercyjnej; podpis "przykład" ma stać przy samym liczniku, nie tylko w pasku okna.                |
| 11  | :423                       | "Termin: 72 godz. od 09:12"                                                                                          | "72 godz. od stwierdzenia (10:05)"                                                                                                                                                         | Makieta: 09:12 to zdarzenie, więc termin trzeba liczyć od osobnego kroku "Stwierdzono naruszenie" (np. 10:05).                                          |
| 12  | :427-428                   | "Alarm" / "Nietypowy eksport z tabeli users"                                                                         | "Zdarzenie" / "Nietypowy eksport z tabeli users"                                                                                                                                           | Etykieta "Alarm" sugeruje już stwierdzone naruszenie.                                                                                                   |
| 13  | :440                       | "Zgłoszenie do UODO gotowe (art. 33 ust. 3)"                                                                         | "Projekt zgłoszenia gotowy do przeglądu (art. 33 ust. 3)"                                                                                                                                  | Projekt, nie wysłane.                                                                                                                                   |
| 14  | :444                       | "Zawiadomienie osób w toku (art. 34)"                                                                                | "Zawiadomienie osób: do oceny (art. 34)"                                                                                                                                                   | Nie sugeruje, że zawiadomienie jest obowiązkowe ani rozpoczęte.                                                                                         |
| 15  | :897                       | "Rejestr czynności (art. 30) i projekt zgłoszenia wycieku (art. 33)"                                                 | "Rejestr czynności (art. 30) i projekt zgłoszenia naruszenia (art. 33)"                                                                                                                    | Projekt dokumentu.                                                                                                                                      |

FAQ: w przeszukanych liniach strony słowa "naruszeni/UODO/termin/godzin" w sekcji FAQ nie wystąpiły. Zmian nie proponuję. Wiersz 931 ("wnioski i wycieki, przygotowuje dokumenty") jest ogólny i może zostać.
Wiersz 1063 (checkbox "Wycieki" w formularzu): bez zmian.

---

## 3. Zakazane sformułowania

| Nie pisz                                               | Dlaczego                                                        | Pisz zamiast                                                                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Masz 72 godziny na zgłoszenie wycieku."               | Brakuje początku terminu, wyjątku i "bez zbędnej zwłoki".       | "Zgłoś naruszenie bez zbędnej zwłoki, w miarę możliwości w ciągu 72 godzin od jego stwierdzenia, chyba że ryzyko dla osób jest mało prawdopodobne." |
| "Zegar rusza w chwili wycieku / alarmu."               | Wykrycie zdarzenia to nie stwierdzenie naruszenia.              | "Termin biegnie od stwierdzenia naruszenia."                                                                                                        |
| "Odliczanie na żywo / licznik 72 godzin w programie."  | Liczy tylko konsola komercyjna. CLI wylicza termin jednorazowo. | "Stonekeep wylicza termin z podanej daty."                                                                                                          |
| "Stonekeep zgłosi wyciek do UODO." / "Wysyła do UODO." | Nic nie jest wysyłane automatycznie.                            | "Stonekeep przygotowuje projekt. Zgłoszenie wysyła człowiek."                                                                                       |
| "Należy zgłosić, bo są dane osobowe / PESEL."          | Kategoria danych sama nie przesądza o zgłoszeniu.               | "Rodzaj danych wskazuje na możliwe ryzyko. Zgłoszenie wymaga decyzji."                                                                              |
| "Szyfrowanie zwalnia ze zgłoszenia."                   | Zależy od skuteczności szyfrowania i bezpieczeństwa klucza.     | "Skuteczne szyfrowanie z bezpiecznym kluczem może obniżać ryzyko. Wymaga to potwierdzenia."                                                         |
| "Zawiadom osoby" (bez warunku).                        | Art. 34 wymaga wysokiego ryzyka i przewiduje wyjątki.           | "Zawiadomienie osób wymaga decyzji: sprawdź ocenę B i wyjątki z art. 34 ust. 3."                                                                    |
| "Jesteś zgodny z RODO." / "Spełnia wymogi."            | Narzędzie nie ocenia zgodności.                                 | "Przygotowuje dokumenty, które pomagają spełnić wymóg."                                                                                             |
| "Wyciek" na opisie samego zdarzenia przed oceną.       | Zakłada wynik oceny.                                            | "Incydent" lub "podejrzenie naruszenia", dopóki nie stwierdzono.                                                                                    |
| "Rekordy = osoby" ("12 480 osób" z liczby rekordów).   | Jedna osoba może mieć wiele rekordów.                           | "12 480 rekordów, liczba osób do ustalenia."                                                                                                        |
| "Nie musisz nic robić, jeśli nie zgłaszasz."           | Ewidencję prowadzi się zawsze.                                  | "Każde naruszenie wpisz do ewidencji, także gdy nie zgłaszasz."                                                                                     |
| "Gwarantujemy / w kilka minut / bez prawnika."         | Obietnice, których narzędzie nie może spełnić.                  | "Przyspiesza przygotowanie projektu. Decyzję podejmuje odpowiedzialna osoba."                                                                       |
| "Brak ryzyka."                                         | Ocena ryzyka jest oceną, nie faktem.                            | "Ryzyko mało prawdopodobne, zdaniem osoby oceniającej, z uzasadnieniem."                                                                            |
| "Podmiot przetwarzający zgłasza do UODO."              | Zgłasza administratorowi.                                       | "Podmiot przetwarzający powiadamia administratora bez zbędnej zwłoki."                                                                              |

---

## 4. Co zostało do sprawdzenia przez człowieka

- Polski prawnik: zatwierdzenie tekstów raportu i karty oraz pytania z końca `docs/stonekeep/breach-law.md`.
- Strona i formularz zgłoszenia UODO: aktualny kanał i data sprawdzenia w sekcji L.
- Strona internetowa (sekcja 2): teksty są propozycją; wdraża je osoba odpowiedzialna za `packages/site`.
