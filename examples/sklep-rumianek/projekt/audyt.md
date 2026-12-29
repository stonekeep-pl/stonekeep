# Audyt ochrony danych osobowych

Administrator: Sklep medyczny Rumianek sp. z o.o. (przykład). Stan na dzień 2026-12-27.

**Przegląd zakończony 2026-12-27, niespełnione: 1, działania w toku: 2.** To własny przegląd firmy, nie certyfikat i nie poświadczenie zgodności z przepisami. Każdy punkt ma odpowiedź, która dotyczy obecnego stanu projektu. Zakończenie: właściciel sklepu, 2026-12-27. To nie jest stwierdzenie, że firma spełnia wymagania: wyniki punktów są niżej.

> Stonekeep nie certyfikuje i nie poświadcza zgodności z przepisami. Ten raport zapisuje, co ludzie odpowiedzieli na punkty kontrolne i na jakich faktach z projektu. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny, dowody i ustalenia wpisali ludzie w pliku stonekeep.audyt.yaml. Program nie sprawdza, czy wskazany dowód istnieje ani czy ocena jest słuszna. To nie jest porada prawna.

## W skrócie

- **Co jest otwarte:** punkty bez odpowiedzi: 0; odpowiedzi do ponownego przejrzenia: 0; działania naprawcze w toku: 2, po terminie: 0
- **Po terminie:** żadne działanie
- **Punkty z wynikiem „niespełnione”:**
  - Czy z każdym podmiotem przetwarzającym macie umowę powierzenia z elementami z art. 28 ust. 3, zawartą na piśmie albo elektronicznie? (umowy-powierzenia)
- **Punkty z wynikiem „częściowo”:**
  - Czy tam, gdzie podstawą jest zgoda, umiecie wykazać, że osoba jej udzieliła, i czy zgodę można wycofać równie łatwo, jak się jej udziela? (zgoda)
- **Działania naprawcze:** ustaleń 3, z tego przyjęte jako wykonane 1; najbliższy termin 2027-03-15
- **Odpowiedzi wbrew faktom z projektu:** program nie widzi faktu, który przeczy którejś odpowiedzi; sprawdza tylko to, co jest w plikach projektu
- **Punkty kontrolne:** 59, w tym własnych 1; nie dotyczy 16, bez odpowiedzi 0. Wynik „nie dotyczy” z jednej odpowiedzi o zakresie (rola-przetwarzajacego) ma 8 z nich
- **Kto audytował i kiedy:** IOD, właściciel sklepu; odpowiedzi z dni od 2026-12-22 do 2026-12-27; zakończenie: właściciel sklepu, 2026-12-27
- **Podział ról:** Oceny punktów: IOD, właściciel sklepu. Ustalenia: IOD. Przyjęcie wykonanych działań: IOD. Zakończenie audytu: właściciel sklepu.
- **Porównanie z poprzednim zakończeniem:** z dnia 2026-12-22: lepiej 1, gorzej 0, nowe 0, zmiana zakresu 0, bez zmian 50
- **Tabele z danymi osobowymi poza rejestrem:** wśród tabel, w których program rozpoznał dane osobowe, nie ma żadnej poza rejestrem. Sprawdzono tylko tabele rozpoznane przez program
  - Wśród tabel połączonych kluczem obcym z danymi osobowymi nie ma takiej, którą mapa danych pomija
- **Drogi danych w kodzie:** nie sprawdzono: nie podano raportu dróg danych (opcja --drogi). Program nie wie, dokąd kod wysyła dane, i żadna odpowiedź się na tym nie opiera
- **Czego program nie sprawdził:** możliwe drogi danych w kodzie; rejestr podmiotu przetwarzającego; dane wysyłane z kodu do usług sztucznej inteligencji; reguły przechowywania
- **Następny audyt:** do 2027-12-22

## Ustalenia i działania naprawcze

Kolejność: najpierw działania po terminie, potem według wagi, którą podał człowiek.

| Punkt | Waga | Co stwierdzono | Działanie naprawcze | Odpowiada | Termin | Stan |
| --- | --- | --- | --- | --- | --- | --- |
| Czy z każdym podmiotem przetwarzającym macie umowę powierzenia z elementami z art. 28 ust. 3, zawartą na piśmie albo elektronicznie? (`umowy-powierzenia-1`) | duża | Dostawca hostingu przetwarza dane sklepu, a nie ma go wśród odbiorców w rejestrze i nie ma z nim umowy powierzenia. *(IOD, 2026-12-22)* | Zawrzeć umowę powierzenia z dostawcą hostingu i dopisać go do rejestru czynności. | właściciel sklepu | 2027-03-15 | w toku |
| Czy tam, gdzie podstawą jest zgoda, umiecie wykazać, że osoba jej udzieliła, i czy zgodę można wycofać równie łatwo, jak się jej udziela? (`zgoda-1`) | średnia | Sklep zapisuje dzień zgody na newsletter, ale nie zapisuje, którą wersję treści zgody osoba widziała. *(IOD, 2026-12-22)* | Dodać do zapisu zgody identyfikator wersji treści. | programista | 2027-06-30 | w toku |
| Czy macie spisane zasady ochrony danych w zakresie proporcjonalnym do tego, co przetwarzacie, i czy są one przeglądane? (`polityki-1`) | mała | Dokument zasad nie ma dnia ostatniego przeglądu ani osoby, która go przegląda. *(IOD, 2026-12-22)* | Przejrzeć dokument, dopisać dzień przeglądu i rolę odpowiedzialną za następny. | kierownik sklepu | 2027-01-31 | przyjęte jako wykonane: Dokument zasad w wersji z 24 grudnia 2026 r. ma dzień przeglądu i wskazuje kierownika sklepu. *(przyjęcie: IOD, 2026-12-27)* |

Działanie przyjęte jako wykonane nie zmienia wyniku punktu: punkt ocenia się ponownie (`stonekeep audyt ocen`).

## Porównanie z poprzednim zakończeniem

Porównanie samych wyników z zakończeniem z dnia 2026-12-22 (zakończenie: właściciel sklepu). Treści dawnych odpowiedzi program nie przechowuje; są w historii repozytorium.

**Lepiej:**

- Czy macie spisane zasady ochrony danych w zakresie proporcjonalnym do tego, co przetwarzacie, i czy są one przeglądane? (polityki): z „częściowo” na „spełnione”

Bez zmiany wyniku: 50.

## Czego program nie sprawdził

„Nie sprawdzono” znaczy, że program nie miał pliku, z którego bierze fakty, a „nie odczytano”, że plik jest, ale program nie umiał go przeczytać. Żadne z nich nie znaczy „nic nie znaleziono”.

- Możliwe drogi danych w kodzie: nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`)
- Rejestr podmiotu przetwarzającego: nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`
- Dane wysyłane z kodu do usług sztucznej inteligencji: nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`)
- Reguły przechowywania: nie podano pliku reguł przechowywania (opcja --reguly <plik>, ten sam plik co dla `stonekeep retention plan --rules`)

## Załącznik 1: wszystkie punkty kontrolne

### Podstawy prawne i zasady przetwarzania

**`podstawa-prawna`** Czy każda czynność przetwarzania ma wskazaną podstawę prawną?

- Źródło: art. 6 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Rejestr czynności: każda z trzech czynności ma podstawę; przegląd rejestru z grudnia 2026 r.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`ograniczenie-celu`** Czy danych zebranych w jednym celu nie używacie w innym celu bez sprawdzenia, czy nowy cel jest zgodny z pierwotnym?

- Źródło: art. 5 ust. 1 lit. b i art. 6 ust. 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Przegląd z grudnia 2026 r.: dane z zamówień i zleceń służą tylko realizacji i rozliczeniu; newsletter trafia wyłącznie na adresy z osobną zgodą. Notatka w folderze „RODO”.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`zgoda`** Czy tam, gdzie podstawą jest zgoda, umiecie wykazać, że osoba jej udzieliła, i czy zgodę można wycofać równie łatwo, jak się jej udziela?

- Źródło: art. 7 ust. 1 i 3 RODO (obowiązek z RODO)
- Wynik: **częściowo** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Formularz newslettera zapisuje dzień zgody, a link do wypisania jest w stopce każdej wiadomości.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3
- Ustalenia: `zgoda-1`

**`zgoda-oddzielona`** Czy prośba o zgodę jest wyraźnie oddzielona od regulaminu i innych oświadczeń i czy od zgody nie uzależniacie usługi, do której dane nie są niezbędne?

- Źródło: art. 7 ust. 2 i 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Formularz zamówienia: zgoda na newsletter to osobne pole, niezaznaczone z góry; zamówienie przechodzi bez niej. Zrzuty formularzy z grudnia 2026 r. w folderze „RODO”.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`zgoda-dziecka`** Czy tam, gdzie usługę internetową oferujecie bezpośrednio dziecku na podstawie zgody, zgodę za dziecko poniżej 16 lat wyraża albo aprobuje rodzic lub opiekun i czy staracie się to sprawdzić?

- Źródło: art. 8 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(IOD, 2026-12-22)*
- Uzasadnienie: Sklep sprzedaje wyroby medyczne dorosłym: regulamin wymaga pełnoletności, a newsletter nie jest kierowany do dzieci.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`dane-szczegolne`** Czy dla danych szczególnych kategorii (na przykład o zdrowiu) wskazano wyjątek z art. 9 ust. 2, który pozwala je przetwarzać?

- Źródło: art. 9 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Rejestr czynności, czynność zlecenia-nfz: wyjątek z art. 9 ust. 2 lit. h; podstawą są przepisy o refundacji wyrobów medycznych.
- Fakty z projektu: Pola z danymi szczególnych kategorii: 1; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`minimalizacja`** Czy zbieracie tylko te dane, które są niezbędne do celów, w których je przetwarzacie?

- Źródło: art. 5 ust. 1 lit. c RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Przegląd pól z mapy danych z grudnia 2026 r.: notatka w folderze „RODO”, każda grupa pól ma opisany cel.
- Fakty z projektu: Pola z danymi osobowymi: 11

**`polityki`** Czy macie spisane zasady ochrony danych w zakresie proporcjonalnym do tego, co przetwarzacie, i czy są one przeglądane?

- Źródło: art. 24 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-27)*
- Dowód wskazany przez człowieka: Dokument „Zasady ochrony danych w sklepie” w wersji z 24 grudnia 2026 r.: dostęp, uprawnienia, naruszenia, żądania osób, dzień przeglądu i rola odpowiedzialna.
- Fakty z projektu: Kategorie danych w czynnościach: 8
- Ustalenia: `polityki-1`

### Obowiązki informacyjne (art. 12 do 14)

**`klauzula`** Czy osoba dostaje podczas zbierania danych pełną informację: kto jest administratorem, cele i podstawy, odbiorcy, przekazania do państw trzecich, okres przechowywania i swoje prawa, prostym językiem?

- Źródło: art. 13 ust. 1 i 2, art. 12 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Klauzule przy rejestracji, zamówieniu, zleceniu NFZ i newsletterze porównane z rejestrem 22 grudnia 2026 r.; treść w repozytorium sklepu, folder „teksty”.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3; Odbiorcy danych: 5; Przekazania do państw trzecich w rejestrze: program nic nie znalazł w stonekeep.ropa.yaml; Okresy przechowywania w rejestrze: 3; Inspektor ochrony danych w rejestrze: 1

**`klauzula-inne-zrodlo`** Czy osoby, których dane dostajecie od kogoś innego, są informowane w rozsądnym terminie, najpóźniej w ciągu miesiąca albo przy pierwszym kontakcie?

- Źródło: art. 14 ust. 1 do 3 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Dane osoby odbierającej wyrób podaje pacjent; informacja dla tej osoby jest na potwierdzeniu odbioru. Wzór w folderze „RODO”.

**`sprzeciw-marketing`** Czy osoba dowiaduje się najpóźniej przy pierwszym kontakcie, że może sprzeciwić się marketingowi bezpośredniemu, i czy po sprzeciwie marketing ustaje?

- Źródło: art. 21 ust. 2 do 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Pierwsza wiadomość newslettera zawiera osobny akapit o sprzeciwie; sprzeciw trafia na listę wykluczeń tego samego dnia. Zrzut wiadomości w folderze „RODO”.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

### Rejestr czynności przetwarzania (art. 30)

**`rejestr-czynnosci`** Czy prowadzicie rejestr czynności przetwarzania ze wszystkimi elementami z art. 30 ust. 1 i czy jest on aktualny?

- Źródło: art. 30 ust. 1, 3 i 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Plik stonekeep.ropa.yaml bez pozycji TODO; wydruk z grudnia 2026 r. w folderze „RODO”.
- Fakty z projektu: Czynności w rejestrze: 3; Cele i podstawy prawne w rejestrze: 3; Odbiorcy danych: 5; Przekazania do państw trzecich w rejestrze: program nic nie znalazł w stonekeep.ropa.yaml; Okresy przechowywania w rejestrze: 3; Środki bezpieczeństwa w rejestrze: 2; Otwarte pozycje rejestru: program nic nie znalazł w stonekeep.ropa.yaml; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`rejestr-pokrycie`** Czy każda tabela z danymi osobowymi, którą widać w projekcie, jest przypisana do czynności z rejestru?

- Źródło: pomaga wykazać art. 30 ust. 1 lit. c RODO (dobra praktyka, nie obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Każda z czterech tabel z mapy danych ma czynność w rejestrze; sprawdzono na liście z tego punktu.
- Fakty z projektu: Tabele z danymi osobowymi: 4; Tabele powiązane z danymi osobowymi, w których program danych nie rozpoznał: program nic nie znalazł w schematy projektu; Otwarte pozycje rejestru: program nic nie znalazł w stonekeep.ropa.yaml

### Dostawcy jako podmioty przetwarzające, współadministratorzy i upoważnienia (art. 26, 28 i 29)

**`wybor-przetwarzajacych`** Czy przed powierzeniem danych sprawdzacie, że dostawca daje wystarczające gwarancje ochrony danych?

- Źródło: art. 28 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Dla firmy kurierskiej i operatora płatności: ankiety dostawców z listopada 2026 r. w folderze „Dostawcy”.
- Fakty z projektu: Odbiorcy danych: 5; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`umowy-powierzenia`** Czy z każdym podmiotem przetwarzającym macie umowę powierzenia z elementami z art. 28 ust. 3, zawartą na piśmie albo elektronicznie?

- Źródło: art. 28 ust. 3 i 9 RODO (obowiązek z RODO)
- Wynik: **niespełnione** *(IOD, 2026-12-22)*
- Fakty z projektu: Odbiorcy danych: 5; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))
- Ustalenia: `umowy-powierzenia-1`

**`wspoladministratorzy`** Czy tam, gdzie cele i sposoby przetwarzania ustalacie wspólnie z inną firmą, macie z nią uzgodnienia o podziale obowiązków i czy osoby znają ich zasadniczą treść?

- Źródło: art. 26 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(IOD, 2026-12-22)*
- Uzasadnienie: Sklep sam ustala cele i sposoby przetwarzania; nie prowadzi wspólnych akcji z partnerami ani strony w serwisie społecznościowym.
- Fakty z projektu: Odbiorcy danych: 5

**`polecenie-administratora`** Czy osoby, które mają dostęp do danych (pracownicy, współpracownicy), przetwarzają je wyłącznie na polecenie administratora?

- Źródło: art. 29 i art. 32 ust. 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Lista pięciu ról z dostępem do panelu, upoważnienia podpisane przy zatrudnieniu; przegląd uprawnień co pół roku, ostatni w październiku 2026 r.

### Firma jako podmiot przetwarzający dane klientów (art. 28 i art. 30 ust. 2)

**`rola-przetwarzajacego`** Czy firma przetwarza dane osobowe w imieniu innych administratorów (na przykład utrzymuje albo hostuje systemy klientów, ma do nich dostęp serwisowy) i czy wiadomo, dla których?

- Źródło: pomaga ustalić, czy firmy dotyczą art. 28 ust. 2 do 4 i 10 oraz art. 30 ust. 2 RODO (dobra praktyka, nie obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`rejestr-przetwarzajacego`** Czy jako podmiot przetwarzający prowadzicie rejestr kategorii czynności wykonywanych w imieniu każdego administratora?

- Źródło: art. 30 ust. 2 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`polecenia-klienta`** Czy dane klientów przetwarzacie wyłącznie na ich udokumentowane polecenie, także gdy dane mają trafić poza Europejski Obszar Gospodarczy, i czy umiecie pokazać, skąd wynika każda operacja na tych danych?

- Źródło: art. 28 ust. 3 lit. a i ust. 10 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`tajemnica-osob`** Czy każda osoba, która u was ma dostęp do danych klientów, zobowiązała się do zachowania tajemnicy albo podlega ustawowemu obowiązkowi jej zachowania?

- Źródło: art. 28 ust. 3 lit. b RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`audyt-klienta`** Czy umiecie pokazać klientowi, że spełniacie obowiązki podmiotu przetwarzającego, i umożliwić mu audyt, a gdy jego polecenie waszym zdaniem narusza przepisy, czy mu o tym mówicie?

- Źródło: art. 28 ust. 3 lit. h i akapit drugi RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`pomoc-klientowi`** Czy umiecie pomóc klientowi, gdy osoba zażąda od niego swoich danych albo ich usunięcia, i gdy klient musi zgłosić naruszenie albo przeprowadzić ocenę skutków?

- Źródło: art. 28 ust. 3 lit. e i f RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`zwrot-lub-usuniecie`** Czy po zakończeniu usługi usuwacie albo zwracacie klientowi wszystkie jego dane, razem z kopiami, i macie na to dowód?

- Źródło: art. 28 ust. 3 lit. g RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`dalsze-powierzenie`** Czy jako podmiot przetwarzający korzystacie z dalszych podwykonawców tylko za uprzednią pisemną zgodą administratora i nakładacie na nich te same obowiązki ochrony danych?

- Źródło: art. 28 ust. 2 i 4 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

**`dostep-do-systemow-klientow`** Czy dostęp waszych ludzi do systemów i baz klientów jest imienny, ograniczony do potrzebnych osób, zapisywany i odbierany po zakończeniu pracy?

- Źródło: pomaga przy art. 28 ust. 3 lit. b i c oraz art. 32 ust. 1 i 4 RODO (dobra praktyka, nie obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22; z odpowiedzi na punkt `rola-przetwarzajacego`, która dotyczy całego obszaru)*
- Uzasadnienie: Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz.
- Fakty z projektu: Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

### Żądania osób (art. 12, 15 do 22)

**`zadania-termin`** Czy na żądanie osoby odpowiadacie bez zbędnej zwłoki, najpóźniej w ciągu miesiąca, a gdy termin przedłużacie (najwyżej o dwa miesiące), czy informujecie o tym osobę w pierwszym miesiącu i podajecie przyczynę?

- Źródło: art. 12 ust. 2 do 4 i 6 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Rejestr żądań w arkuszu „Żądania osób”: dwa żądania w 2026 r., odpowiedzi po 9 i po 14 dniach. Wzory odpowiedzi w folderze „RODO”.

**`dostep-kopia`** Czy umiecie znaleźć wszystkie dane jednej osoby i wydać jej kopię razem z informacjami z art. 15 ust. 1?

- Źródło: art. 15 ust. 1 i 3 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Próba na koncie testowym z listopada 2026 r.: dane zebrane z czterech tabel w 20 minut; wynik sprawdził kierownik sklepu.
- Fakty z projektu: Tabele z danymi osobowymi: 4; Tabele powiązane z danymi osobowymi, w których program danych nie rozpoznał: program nic nie znalazł w schematy projektu

**`sprostowanie-usuniecie`** Czy umiecie sprostować, usunąć albo ograniczyć przetwarzanie danych jednej osoby i wiecie, których danych usunąć jeszcze nie wolno?

- Źródło: art. 16, art. 17 ust. 1 i 3 oraz art. 18 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Procedura usunięcia konta z listą danych, które zostają do końca okresu z rejestru; próba na koncie testowym z listopada 2026 r.
- Fakty z projektu: Tabele z danymi osobowymi: 4; Tabele powiązane z danymi osobowymi, w których program danych nie rozpoznał: program nic nie znalazł w schematy projektu; Okresy przechowywania w rejestrze: 3

**`powiadomienie-odbiorcow`** Czy po sprostowaniu, usunięciu albo ograniczeniu przetwarzania informujecie o tym odbiorców, którym dane ujawniono?

- Źródło: art. 19 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Procedura usunięcia: wiadomość do firmy kurierskiej i operatora płatności według wzoru; NFZ dostaje korektę zlecenia w swoim systemie.
- Fakty z projektu: Odbiorcy danych: 5

**`przenoszenie`** Czy umiecie wydać osobie jej dane w ustrukturyzowanym, powszechnie używanym formacie nadającym się do odczytu maszynowego?

- Źródło: art. 20 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Eksport konta klienta do pliku JSON z panelu; przykładowy plik z konta testowego w folderze „RODO”.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`sprzeciw`** Czy osoba może wnieść sprzeciw wobec przetwarzania opartego na prawnie uzasadnionym interesie albo zadaniu publicznym i czy wtedy przestajecie przetwarzać jej dane albo umiecie wykazać, dlaczego wolno wam dalej?

- Źródło: art. 21 ust. 1 i 4 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(IOD, 2026-12-22)*
- Uzasadnienie: Żadna czynność w rejestrze nie opiera się na prawnie uzasadnionym interesie ani na zadaniu publicznym; sprzeciw wobec marketingu ma osobny punkt.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`decyzje-automatyczne`** Czy ustalono, czy firma podejmuje decyzje oparte wyłącznie na zautomatyzowanym przetwarzaniu, które wywołują wobec osoby skutki prawne albo podobnie istotnie na nią wpływają, a jeśli tak: czy każda opiera się na wyjątku z art. 22 ust. 2 i czy osoba może uzyskać interwencję człowieka?

- Źródło: art. 22 ust. 1 do 4 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(IOD, 2026-12-22)*
- Uzasadnienie: Sklep nie podejmuje decyzji bez udziału człowieka: zamówienia i zlecenia zatwierdza pracownik.
- Fakty z projektu: Dane wysyłane z kodu do usług sztucznej inteligencji: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

### Okresy przechowywania

**`okresy`** Czy dla każdej czynności ustalono, jak długo dane są przechowywane, i dlaczego tak długo?

- Źródło: art. 5 ust. 1 lit. e RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Rejestr czynności: okres i jego powód przy każdej czynności (przepisy o rachunkowości, rozliczenie refundacji, wycofanie zgody).
- Fakty z projektu: Okresy przechowywania w rejestrze: 3; Reguły przechowywania: nie sprawdzono (nie podano pliku reguł przechowywania (opcja --reguly <plik>, ten sam plik co dla `stonekeep retention plan --rules`))

**`usuwanie-po-okresie`** Czy po upływie okresu dane są faktycznie usuwane albo anonimizowane, także w kopiach zapasowych i u dostawców?

- Źródło: art. 5 ust. 1 lit. e i art. 17 ust. 1 lit. a RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Zadanie cykliczne usuwa zamówienia i zlecenia po okresie z rejestru; ostatnie wykonanie 2 stycznia 2026 r., zapis w dzienniku zadań. Kopie zapasowe rotują co 30 dni.
- Fakty z projektu: Okresy przechowywania w rejestrze: 3; Reguły przechowywania: nie sprawdzono (nie podano pliku reguł przechowywania (opcja --reguly <plik>, ten sam plik co dla `stonekeep retention plan --rules`))

### Bezpieczeństwo przetwarzania (art. 32)

**`srodki-bezpieczenstwa`** Czy środki bezpieczeństwa dobrano do ryzyka: do rodzaju danych, ich ilości i tego, co grozi osobom przy utracie albo ujawnieniu?

- Źródło: art. 32 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Opis środków w rejestrze i w dokumencie zasad; dla zleceń NFZ osobne środki opisane w ocenie skutków.
- Fakty z projektu: Środki bezpieczeństwa w rejestrze: 2; Kategorie danych w czynnościach: 8; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`testowanie-srodkow`** Czy regularnie sprawdzacie, że środki bezpieczeństwa działają?

- Źródło: art. 32 ust. 1 lit. d RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Przegląd uprawnień z października 2026 r. i skan podatności sklepu z listopada 2026 r.; raporty w folderze „Bezpieczeństwo”.
- Fakty z projektu: Środki bezpieczeństwa w rejestrze: 2

**`odtwarzanie`** Czy umiecie szybko przywrócić dostęp do danych po awarii i czy to sprawdzono?

- Źródło: art. 32 ust. 1 lit. c RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Próba odtworzenia bazy z kopii zapasowej z 14 listopada 2026 r.: 40 minut, wykonał programista, odtworzono całą bazę na serwerze testowym.

**`szkolenia`** Czy zadbaliście o to, żeby osoby z dostępem do danych wiedziały, jak z nimi postępować i komu zgłosić incydent?

- Źródło: art. 32 ust. 4 i art. 24 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Lista pięciu osób z dniem wprowadzenia; instrukcja „Co robić przy incydencie” wisi w biurze.

**`dane-produkcyjne-w-testach`** Czy w środowiskach testowych i na komputerach programistów nie ma kopii prawdziwych danych osób, a jeśli są, czy są zanonimizowane albo chronione tak jak produkcja?

- Źródło: pomaga przy art. 5 ust. 1 lit. b, c i f, art. 25 ust. 1 i art. 32 ust. 1 RODO (dobra praktyka, nie obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Środowisko testowe działa na danych zmyślonych z generatora; przegląd komputerów zespołu z listopada 2026 r. nie znalazł zrzutów bazy. Notatka w folderze „Bezpieczeństwo”.
- Fakty z projektu: Pola z danymi osobowymi: 11

### Naruszenia ochrony danych (art. 33 i 34)

**`zgloszenie-naruszenia`** Czy wiecie, kto i jak zgłasza naruszenie Prezesowi UODO w ciągu 72 godzin od jego stwierdzenia i kto ocenia, czy zgłoszenie jest potrzebne?

- Źródło: art. 33 ust. 1 i 3 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Procedura naruszeń z rolami i wzorem zgłoszenia w folderze „RODO”; próba z września 2026 r.

**`rejestr-naruszen`** Czy dokumentujecie wszystkie naruszenia, także te, których nie zgłoszono organowi: okoliczności, skutki i podjęte działania?

- Źródło: art. 33 ust. 5 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Rejestr naruszeń w folderze „RODO”: jedno zdarzenie w 2026 r. (przesyłka do złego adresata), z oceną ryzyka i powodem niezgłoszenia.

**`zawiadomienie-osob`** Czy wiecie, kiedy i jak zawiadomić osoby, których dotyczy naruszenie z wysokim ryzykiem dla ich praw lub wolności?

- Źródło: art. 34 ust. 1 do 3 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Wzór zawiadomienia i kryteria wysokiego ryzyka w procedurze naruszeń; kanał: e-mail z adresu sklepu.
- Fakty z projektu: Kategorie danych w czynnościach: 8

**`naruszenie-u-przetwarzajacego`** Czy naruszenie stwierdzone u podmiotu przetwarzającego trafia do administratora bez zbędnej zwłoki: od waszych dostawców do was, a od was do waszych klientów, gdy to wy przetwarzacie ich dane?

- Źródło: art. 33 ust. 2 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Umowy z firmą kurierską i operatorem płatności: zgłoszenie do sklepu w 24 godziny, kontakt po obu stronach.
- Fakty z projektu: Odbiorcy danych: 5; Rejestr podmiotu przetwarzającego: nie sprawdzono (nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`)

### Ocena skutków dla ochrony danych (art. 35)

**`dpia-potrzeba`** Czy dla każdej czynności sprawdzono, czy wymaga oceny skutków dla ochrony danych, i zapisano decyzję z uzasadnieniem?

- Źródło: art. 35 ust. 1, 3 i 4 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Plik stonekeep.dpia.yaml: wstępna ocena i decyzja właściciela sklepu dla każdej z trzech czynności.
- Fakty z projektu: Oceny skutków dla ochrony danych: 3; Pola z danymi szczególnych kategorii: 1

**`dpia-wykonanie`** Czy tam, gdzie ocena skutków jest wymagana, została przeprowadzona z elementami z art. 35 ust. 7 i jest przeglądana, gdy zmienia się ryzyko?

- Źródło: art. 35 ust. 2, 7 i 11 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Ocena skutków dla czynności zlecenia-nfz zakończona 21 grudnia 2026 r.; dokument ocena-zlecenia-nfz.html.
- Fakty z projektu: Oceny skutków dla ochrony danych: 3

**`konsultacje-uprzednie`** Czy tam, gdzie ocena skutków wskazała wysokie ryzyko, którego nie obniżają zastosowane środki, przed rozpoczęciem przetwarzania skonsultowaliście się z Prezesem UODO?

- Źródło: art. 36 ust. 1 i 3 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22)*
- Uzasadnienie: Jedyna ocena skutków (zlecenia-nfz) nie wskazała wysokiego ryzyka, które zostaje po zastosowaniu środków; odpowiedź jest zapisana w pliku ocen.
- Fakty z projektu: Oceny skutków dla ochrony danych: 3

### Inspektor ochrony danych (art. 37 do 39)

**`iod-wyznaczenie`** Czy sprawdzono, czy firma musi wyznaczyć inspektora ochrony danych, i zapisano wynik z uzasadnieniem?

- Źródło: art. 37 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(właściciel sklepu, 2026-12-22)*
- Dowód wskazany przez człowieka: Notatka z analizy art. 37 ust. 1 z marca 2026 r.; inspektor wyznaczony dobrowolnie, dokument wyznaczenia w folderze „RODO”.
- Fakty z projektu: Inspektor ochrony danych w rejestrze: 1; Pola z danymi szczególnych kategorii: 1

**`iod-kontakt`** Czy imię, nazwisko i adres e-mail lub numer telefonu inspektora są na waszej stronie internetowej i czy o wyznaczeniu, każdej zmianie tych danych i odwołaniu zawiadamiacie Prezesa UODO w ciągu 14 dni?

- Źródło: art. 10 ust. 1, 4 i 6 oraz art. 11 ustawy z 10 maja 2018 r. o ochronie danych osobowych i art. 37 ust. 7 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(właściciel sklepu, 2026-12-22)*
- Dowód wskazany przez człowieka: Strona „Ochrona danych” podaje imię, nazwisko i adres e-mail inspektora od dnia wyznaczenia; potwierdzenie zawiadomienia Prezesa UODO z marca 2026 r., złożonego 9 dni po wyznaczeniu, jest w folderze „RODO”.
- Fakty z projektu: Inspektor ochrony danych w rejestrze: 1

**`iod-pozycja`** Czy inspektor jest włączany we wszystkie sprawy ochrony danych, ma do tego zasoby, nie dostaje instrukcji co do wykonywania zadań i nie ma konfliktu interesów?

- Źródło: art. 38 ust. 1 do 3 i 6 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(właściciel sklepu, 2026-12-22)*
- Dowód wskazany przez człowieka: Inspektor opiniuje nowych dostawców i zmiany w formularzach, podlega właścicielowi sklepu i nie pełni w sklepie innej funkcji.
- Fakty z projektu: Inspektor ochrony danych w rejestrze: 1

### Państwa trzecie: przekazywanie danych (rozdział V) i przedstawiciel w Unii (art. 27)

**`przekazania`** Czy wiecie, którzy dostawcy przetwarzają dane poza Europejskim Obszarem Gospodarczym, i czy każde takie przekazanie ma podstawę z rozdziału V?

- Źródło: art. 44, art. 45 ust. 1, art. 46 i art. 49 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Ankiety dostawców z listopada 2026 r.: firma kurierska i operator płatności przetwarzają dane w Polsce i w Niemczech; rejestr nie ma przekazań.
- Fakty z projektu: Przekazania do państw trzecich w rejestrze: program nic nie znalazł w stonekeep.ropa.yaml; Odbiorcy danych: 5; Możliwe drogi danych w kodzie: nie sprawdzono (nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`))

**`przedstawiciel-w-unii`** Jeżeli firma nie ma jednostki organizacyjnej w Unii, a oferuje towary lub usługi osobom w Unii albo monitoruje ich zachowanie: czy wyznaczyła na piśmie przedstawiciela w Unii?

- Źródło: art. 27 ust. 1 i 2 RODO (obowiązek z RODO)
- Wynik: **nie dotyczy** *(IOD, 2026-12-22)*
- Uzasadnienie: Spółka ma siedzibę w Polsce.

### Ochrona danych w fazie projektowania i domyślna (art. 25)

**`faza-projektowania`** Czy przy każdej zmianie, która dotyka danych osobowych (nowa kolumna, nowy dostawca, nowa funkcja), ktoś ocenia ją pod kątem ochrony danych, zanim trafi do klientów?

- Źródło: art. 25 ust. 1 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Każda zmiana schematu przechodzi przez stonekeep check w CI; nowe pola opiniuje inspektor. Przykład: zmiana z listopada 2026 r.
- Fakty z projektu: Pola z danymi osobowymi: 11; Odbiorcy danych: 5

**`domyslna-ochrona`** Czy domyślnie przetwarzane są tylko dane niezbędne do danego celu i czy bez działania osoby jej dane nie są udostępniane nieokreślonej liczbie osób?

- Źródło: art. 25 ust. 2 RODO (obowiązek z RODO)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Przegląd formularzy z grudnia 2026 r.: telefon jest nieobowiązkowy, recenzje publikowane są bez nazwiska.
- Fakty z projektu: Pola z danymi osobowymi: 11

### Przepisy polskie: ustawa o ochronie danych, Prawo komunikacji elektronicznej, Kodeks pracy

**`marketing-zgoda`** Czy informację handlową, w tym marketing bezpośredni, wysyłacie e-mailem, SMS-em albo przekazujecie telefonicznie tylko osobom, które wcześniej wyraziły na to zgodę?

- Źródło: art. 398 ust. 1 i 2 oraz art. 400 Prawa komunikacji elektronicznej (obowiązek z ustawy polskiej)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Newsletter trafia tylko na adresy z zapisaną zgodą na informację handlową; sklep nie wysyła ofert SMS-em i nie dzwoni z ofertą.
- Fakty z projektu: Cele i podstawy prawne w rejestrze: 3

**`cookies`** Czy pliki cookie i podobne technologie, które nie są konieczne do usługi żądanej przez użytkownika, zapisujecie i odczytujecie dopiero po poinformowaniu go i po jego zgodzie?

- Źródło: art. 399 ust. 1 do 3 oraz art. 400 Prawa komunikacji elektronicznej (obowiązek z ustawy polskiej)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Przegląd strony z grudnia 2026 r.: przed zgodą zapisują się tylko pliki koszyka i sesji, a statystyka uruchamia się po zgodzie. Zrzuty w folderze „RODO”.

**`dane-kandydatow-i-pracownikow`** Czy od kandydatów do pracy i od pracowników żądacie tylko danych wymienionych w Kodeksie pracy, a inne dane przetwarzacie wyłącznie za zgodą, której brak niczym nie grozi?

- Źródło: art. 22(1) § 1 do 4, art. 22(1a) i art. 22(1b) Kodeksu pracy (obowiązek z ustawy polskiej)
- Wynik: **spełnione** *(właściciel sklepu, 2026-12-22)*
- Dowód wskazany przez człowieka: Formularz rekrutacyjny i kwestionariusz osobowy porównane z Kodeksem pracy w grudniu 2026 r.; zgoda na przyszłe rekrutacje jest osobna i dobrowolna.
- Fakty z projektu: Czynności w rejestrze: 3; Kategorie danych w czynnościach: 8

**`monitoring-pracownikow`** Jeżeli stosujecie monitoring wizyjny, kontrolę służbowej poczty albo inny monitoring pracowników: czy jego cele, zakres i sposób są ustalone w regulaminie pracy albo w obwieszczeniu i czy pracownicy zostali o nim poinformowani?

- Źródło: art. 22(2) § 1, 3 i 6 do 9 oraz art. 22(3) Kodeksu pracy (obowiązek z ustawy polskiej)
- Wynik: **nie dotyczy** *(właściciel sklepu, 2026-12-22)*
- Uzasadnienie: Sklep nie ma kamer i nie kontroluje poczty ani komputerów pracowników.

### Punkty własne firmy

**`wlasny-zlecenia-papierowe`** Czy papierowe zlecenia NFZ leżą w zamkniętej szafie i czy są niszczone po okresie przechowywania?

- Źródło: umowa z oddziałem NFZ (przykład), część o ochronie dokumentacji (punkt własny firmy, nie z listy programu)
- Wynik: **spełnione** *(IOD, 2026-12-22)*
- Dowód wskazany przez człowieka: Szafa w biurze zamykana na klucz, klucz u kierownika sklepu; protokół niszczenia z grudnia 2026 r. w folderze „RODO”.

## Załącznik 2: fakty z projektu

Fakty pokazuje program, z plikiem i wierszem. Żaden fakt nie odpowiada sam na punkt kontrolny: ocenę daje człowiek.

### Cele i podstawy prawne w rejestrze

- zamowienia: realizacja zamówienia i dostawa; podstawa: art. 6 ust. 1 lit. b RODO (wykonanie umowy) [stonekeep.ropa.yaml:17]
- zlecenia-nfz: realizacja zlecenia na wyrób medyczny i rozliczenie refundacji z NFZ; podstawa: art. 6 ust. 1 lit. c RODO (obowiązek prawny) [stonekeep.ropa.yaml:25]
- newsletter: wysyłka newslettera; podstawa: art. 6 ust. 1 lit. a RODO (zgoda) [stonekeep.ropa.yaml:37]

### Możliwe drogi danych w kodzie

Nie sprawdzono: nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`).

### Pola z danymi szczególnych kategorii

- zlecenia_nfz.rozpoznanie_choroby: Dane dotyczące zdrowia (art. 9 RODO); czynność zlecenia-nfz, wyjątek z art. 9 ust. 2 w rejestrze: art. 9 ust. 2 lit. h RODO (opieka zdrowotna lub socjalna) [migracje/001_start.sql:26]

### Pola z danymi osobowymi

- zlecenia_nfz.rozpoznanie_choroby: Dane dotyczące zdrowia (art. 9 RODO) [migracje/001_start.sql:26]
- klienci.email: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:5]
- klienci.haslo_hash: Dane uwierzytelniające (hasła, kody zabezpieczające) [migracje/001_start.sql:9]
- klienci.imie: Dane identyfikacyjne (imię, nazwisko, login) [migracje/001_start.sql:6]
- klienci.nazwisko: Dane identyfikacyjne (imię, nazwisko, login) [migracje/001_start.sql:7]
- klienci.telefon: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:8]
- newsletter.email: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:32]
- zamowienia.adres_dostawy: Dane adresowe i lokalizacyjne [migracje/001_start.sql:15]
- zamowienia.telefon_kontaktowy: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:16]
- zlecenia_nfz.imie_nazwisko_pacjenta: Dane identyfikacyjne (imię, nazwisko, login) [migracje/001_start.sql:25]
- zlecenia_nfz.pesel_pacjenta: Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty) [migracje/001_start.sql:24]

### Kategorie danych w czynnościach

- zamowienia: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:5]
- zamowienia: Dane uwierzytelniające (hasła, kody zabezpieczające) [migracje/001_start.sql:9]
- zamowienia: Dane identyfikacyjne (imię, nazwisko, login) [migracje/001_start.sql:6]
- zamowienia: Dane adresowe i lokalizacyjne [migracje/001_start.sql:15]
- zlecenia-nfz: Dane identyfikacyjne (imię, nazwisko, login) [migracje/001_start.sql:25]
- zlecenia-nfz: Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty) [migracje/001_start.sql:24]
- zlecenia-nfz: Dane dotyczące zdrowia (art. 9 RODO) [migracje/001_start.sql:26]
- newsletter: Dane kontaktowe (e-mail, telefon) [migracje/001_start.sql:32]

### Odbiorcy danych

- zamowienia: Firma kurierska [stonekeep.ropa.yaml:17]
- zamowienia: Operator płatności [stonekeep.ropa.yaml:17]
- zlecenia-nfz: Narodowy Fundusz Zdrowia [stonekeep.ropa.yaml:25]
- zlecenia-nfz: Dostawca hostingu (podmiot przetwarzający, przykład) [stonekeep.ropa.yaml:25]
- zlecenia-nfz: Dostawca platformy sklepu (podmiot przetwarzający, przykład) [stonekeep.ropa.yaml:25]

### Przekazania do państw trzecich w rejestrze

Program nic nie znalazł w stonekeep.ropa.yaml.

### Okresy przechowywania w rejestrze

- zamowienia: 5 lat od końca roku, w którym złożono zamówienie (przykład) [stonekeep.ropa.yaml:17]
- zlecenia-nfz: 5 lat od końca roku, w którym zrealizowano zlecenie (przykład) [stonekeep.ropa.yaml:25]
- newsletter: do wycofania zgody (przykład) [stonekeep.ropa.yaml:37]

### Inspektor ochrony danych w rejestrze

- rejestr wymienia inspektora ochrony danych (odcisk wpisu b3369298; zmienia się, gdy zmienią się dane inspektora w rejestrze) [stonekeep.ropa.yaml:10]

### Czynności w rejestrze

- zamowienia: Realizacja zamówień [stonekeep.ropa.yaml:17]
- zlecenia-nfz: Realizacja zleceń na wyroby medyczne z refundacją [stonekeep.ropa.yaml:25]
- newsletter: Newsletter [stonekeep.ropa.yaml:37]

### Środki bezpieczeństwa w rejestrze

- wspólne: Szyfrowanie bazy danych i kopii zapasowych [stonekeep.ropa.yaml:13]
- wspólne: Dostęp do panelu sklepu po zalogowaniu dwuetapowym [stonekeep.ropa.yaml:13]

### Otwarte pozycje rejestru

Program nic nie znalazł w stonekeep.ropa.yaml.

### Tabele z danymi osobowymi

- klienci: czynność zamowienia [migracje/001_start.sql:5]
- newsletter: czynność newsletter [migracje/001_start.sql:32]
- zamowienia: czynność zamowienia [migracje/001_start.sql:15]
- zlecenia_nfz: czynność zlecenia-nfz [migracje/001_start.sql:26]

### Tabele powiązane z danymi osobowymi, w których program danych nie rozpoznał

Program nic nie znalazł w schematy projektu.

### Rejestr podmiotu przetwarzającego

Nie sprawdzono: nie ma rejestru podmiotu przetwarzającego (stonekeep.ropa-processor.yaml); zaczyna go `stonekeep ropa przetwarzajacy --init`.

### Dane wysyłane z kodu do usług sztucznej inteligencji

Nie sprawdzono: nie podano raportu dróg danych (opcja --drogi <plik>, plik z `stonekeep flows --format json`).

### Reguły przechowywania

Nie sprawdzono: nie podano pliku reguł przechowywania (opcja --reguly <plik>, ten sam plik co dla `stonekeep retention plan --rules`).

### Oceny skutków dla ochrony danych

- zamowienia: zdecydowano, że oceny się nie przeprowadza [stonekeep.dpia.yaml:266]
- zlecenia-nfz: ocena zakończona [stonekeep.dpia.yaml:16]
- newsletter: zdecydowano, że oceny się nie przeprowadza [stonekeep.dpia.yaml:338]

## Źródła i zastrzeżenia

- Rozporządzenie (UE) 2016/679 (RODO), tekst polski z Dz. Urz. UE L 119 z 4.5.2016. Każdy punkt kontrolny podaje przepis, z którego pochodzi.
- Ustawa z dnia 10 maja 2018 r. o ochronie danych osobowych (tekst jednolity: Dz. U. z 2019 r. poz. 1781), art. 10 i 11 (punkt o danych kontaktowych inspektora).
- Ustawa z dnia 12 lipca 2024 r. Prawo komunikacji elektronicznej (Dz. U. z 2024 r. poz. 1221), art. 398 do 400.
- Ustawa z dnia 26 czerwca 1974 r. Kodeks pracy (tekst jednolity: Dz. U. z 2025 r. poz. 277), art. 22(1) do 22(1b), 22(2) i 22(3). Zapis 22(1) oznacza artykuł 22 z indeksem 1.
- Punkty oznaczone jako dobra praktyka nie są obowiązkiem z przepisu. Punkty własne dodała firma; program ich nie sprawdzał.
- Lista punktów jest wyborem dla małej firmy, która prowadzi sklep internetowy albo tworzy oprogramowanie. Z przepisów polskich obejmuje tylko wymienione wyżej; zmian ogłoszonych po tych tekstach nie sprawdzano.
- Zakończenie ma w pliku odcisk odpowiedzi, ustaleń, roli i dnia zakończenia oraz dnia następnego audytu. Odcisk nie jest podpisem: pokazuje, że plik zmieniono obok programu, a nie kto to zrobił. Kto i kiedy pisał, mówi historia repozytorium.
