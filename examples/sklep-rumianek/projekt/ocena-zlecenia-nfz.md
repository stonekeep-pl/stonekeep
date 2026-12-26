# Ocena skutków dla ochrony danych: Realizacja zleceń na wyroby medyczne z refundacją

Czynność przetwarzania: `zlecenia-nfz`. Administrator: Sklep medyczny Rumianek sp. z o.o. (przykład). Inspektor ochrony danych: Inspektor ochrony danych (przykład). Stan na dzień 2026-12-21.

**Ocena zakończona warunkowo: jeden środek ma zacząć działać do 2027-03-31.** Na każde wymagane pytanie odpowiedział człowiek. Ryzyko ma dwie wartości: dziś, ze środkami, które działają, i po wdrożeniu środków w toku. Podsumowanie i pytanie o art. 36 dotyczą stanu na dziś.

> To projekt dokumentu dla człowieka. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny i decyzje wpisali ludzie w pliku stonekeep.dpia.yaml. Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.

## W skrócie

- **Jakie dane:** Dane identyfikacyjne (imię, nazwisko, login); Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty); Dane dotyczące zdrowia (art. 9 RODO)
- **Czyje:** pacjenci; osoby odbierające wyrób w imieniu pacjenta
- **Kto je dostaje:** Narodowy Fundusz Zdrowia; Dostawca hostingu (podmiot przetwarzający, przykład); Dostawca platformy sklepu (podmiot przetwarzający, przykład)
- **Ryzyka dla osób:** 7: ocenione 7, nie występuje 0, bez oceny 0
- **Dziś obie wartości co najmniej 3:** żadne ryzyko
- **Dziś waga 4 (skutek nieodwracalny):** Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii
- **Środki w toku:** 1, jeszcze nie działają; najbliższy termin 2027-03-31
- **Co jest otwarte:** nic
- **Kto oceniał:** kierownik sklepu; doradzał inspektor ochrony danych (IOD)
- **Kto zdecydował i kiedy:** właściciel sklepu, 2026-12-21 (warunkowo, do 2027-03-31)
- **Następny przegląd:** do 2027-12-21

## Otwarte pytania

Żadne wymagane pytanie nie czeka na odpowiedź.

## Ryzyka w skrócie

Prawdopodobieństwo / waga skutku dla osoby, każde w skali od 1 do 4, tak jak wybrał je człowiek. Gdy środek jeszcze nie działa, są dwie wartości: na dziś i po wdrożeniu. Skala i szczegóły są w punkcie 4.

| Ryzyko | Przed środkami | Po środkach | Środki | Kto ocenił |
| --- | --- | --- | --- | --- |
| Dane zobaczy albo dostanie ktoś nieuprawniony | 3 / 3 | 2 / 3 | logowanie dwuetapowe do panelu; dostęp do zleceń tylko dla dwóch osób | kierownik sklepu, 2026-12-21 |
| Dane zostaną zmienione bez uprawnienia albo przez pomyłkę | 2 / 2 | 2 / 1 | historia zmian zlecenia: błąd widać i można go cofnąć | kierownik sklepu, 2026-12-21 |
| Dane zostaną utracone albo nie będzie do nich dostępu | 2 / 3 | 2 / 1 | codzienna szyfrowana kopia zapasowa, odtwarzana próbnie co kwartał | kierownik sklepu, 2026-12-21 |
| Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii | 2 / 4 | 1 / 4 **waga 4** | rozpoznanie widoczne tylko w widoku zlecenia, nie na liście | kierownik sklepu, 2026-12-21 |
| Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego | 3 / 3 | dziś 2 / 3; po wdrożeniu 1 / 3 | PESEL zamaskowany w panelu poza chwilą rozliczenia; szyfrowanie kolumny z numerem PESEL (w toku: do 2027-03-31, odpowiada: programista) | kierownik sklepu, 2026-12-21 |
| Dane wrażliwe poza kontrolą administratora, u odbiorcy | 2 / 3 | 1 / 3 | umowy powierzenia z dostawcą hostingu i z dostawcą platformy; NFZ dostaje tylko dane wymagane do rozliczenia | kierownik sklepu, 2026-12-21 |
| Osoba odbierająca wyrób dowiaduje się o rozpoznaniu pacjenta | 2 / 3 | 1 / 3 | na dokumencie wydania nie ma rozpoznania ani numeru PESEL | kierownik sklepu, 2026-12-21 |

## 1. Czy ocena skutków jest potrzebna

Wstępna ocena: **wskazuje na potrzebę oceny skutków** (spełnione różne kryteria: 2 (wykaz Prezesa UODO i wytyczne WP 248 liczone razem, odpowiadające sobie raz); co do zasady dwa wystarczają). To wskazanie, a nie rozstrzygnięcie prawne.

Spełnione kryteria:

- Przetwarzanie szczególnych kategorii danych osobowych i dotyczących wyroków skazujących i czynów zabronionych (wykaz Prezesa UODO (M.P. 2019 poz. 666), 4)
- Dane wrażliwe lub dane o wysoce osobistym charakterze (wytyczne WP 248 rev.01, 4)
- Dane osób wymagających szczególnej opieki (wytyczne WP 248 rev.01, 7)

Decyzja człowieka, czy przeprowadzić ocenę: **tak** *(właściciel sklepu, 2026-12-21)*. Uzasadnienie: Dane o zdrowiu i osoby wymagające szczególnej opieki: dwa różne kryteria. Oceny nie robi za nas inspektor; przeprowadza ją kierownik sklepu, decyduję ja.

Wszystkie pytania i kryteria są na końcu dokumentu („Załącznik: pytania i kryteria wstępnej oceny”).

## 2. Opis przetwarzania (art. 35 ust. 7 lit. a RODO)

### Fakty z projektu

| Co | Wartość | Źródło |
| --- | --- | --- |
| Cele przetwarzania | realizacja zlecenia na wyrób medyczny i rozliczenie refundacji z NFZ | stonekeep.ropa.yaml |
| Podstawa prawna | art. 6 ust. 1 lit. c (obowiązek prawny) | stonekeep.ropa.yaml |
| Przesłanka dla danych szczególnych kategorii | art. 9 ust. 2 lit. h (profilaktyka zdrowotna, diagnoza, opieka zdrowotna); warunek z ust. 3: tajemnica zawodowa | stonekeep.ropa.yaml |
| Kategorie osób | pacjenci; osoby odbierające wyrób w imieniu pacjenta | stonekeep.ropa.yaml |
| Kategorie danych | Dane identyfikacyjne (imię, nazwisko, login); Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty); Dane dotyczące zdrowia (art. 9 RODO) | stonekeep-datamap.json |
| Tabele | zlecenia_nfz | stonekeep-datamap.json |
| Odbiorcy | Narodowy Fundusz Zdrowia; Dostawca hostingu (podmiot przetwarzający, przykład); Dostawca platformy sklepu (podmiot przetwarzający, przykład) | stonekeep.ropa.yaml, stonekeep.policy.yaml |
| Przekazania poza EOG | brak | stonekeep.ropa.yaml |
| Okres przechowywania | 5 lat od końca roku, w którym zrealizowano zlecenie (przykład) | stonekeep.ropa.yaml |
| Możliwe drogi danych w kodzie | nie sprawdzono: nie podano raportu `stonekeep flows` | raport stonekeep flows |

Pola według kategorii (plik i wiersz schematu):

- Dane identyfikacyjne (imię, nazwisko, login): `zlecenia_nfz.imie_nazwisko_pacjenta (migracje/001_start.sql:25)`
- Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty): `zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)`
- Dane dotyczące zdrowia (art. 9 RODO): `zlecenia_nfz.rozpoznanie_choroby (migracje/001_start.sql:26)`

### Odpowiedzi ludzi

### Opis przetwarzania

*Opisz własnymi słowami, jak przebiega przetwarzanie: skąd dane przychodzą, co się z nimi dzieje, kto ma do nich dostęp i kiedy są usuwane.* (art. 35 ust. 7 lit. a RODO)

Dane pochodzą z dwóch źródeł: numer zlecenia i PESEL podaje pacjent albo osoba, którą upoważnił, a treść zlecenia (w tym rozpoznanie) sklep pobiera z systemu NFZ. Zlecenie wystawia osoba uprawniona, np. lekarz; NFZ je potwierdza i rozlicza refundację. Sklep wydaje wyrób i przekazuje NFZ dane o realizacji. Baza działa u dostawcy hostingu, panel zleceń jest częścią platformy sklepu; obaj dostawcy przetwarzają dane na podstawie umów powierzenia. Dostęp do zleceń mają dwie osoby z obsługi. Dane są usuwane po 5 latach od końca roku realizacji. *(kierownik sklepu, 2026-12-21)*

### Skala i kontekst

*Ilu osób dotyczy przetwarzanie, kim one są wobec administratora, jak długo trwa przetwarzanie i na jakim obszarze?* (art. 35 ust. 1 i motyw 90 RODO (charakter, zakres, kontekst))

Około 400 zleceń rocznie, klienci z jednego województwa. Pacjent nie ma wpływu na zakres danych: określa go wzór zlecenia. *(kierownik sklepu, 2026-12-21)*

### Tajemnica zawodowa

*Rejestr podaje przesłankę z art. 9 ust. 2 lit. h. Kto przetwarza te dane albo na czyją odpowiedzialność i z jakiego przepisu wynika jego obowiązek zachowania tajemnicy?* (art. 9 ust. 2 lit. h i ust. 3 RODO)

Zlecenia obsługują dwie osoby, które podpisały zobowiązanie do zachowania poufności. Przepisu, z którego wynikałaby ich tajemnica zawodowa, nie umiem wskazać. Pytanie do inspektora: czy lit. h jest tu właściwą przesłanką. *(kierownik sklepu, 2026-12-21)*

### Drogi danych w kodzie, których program nie sprawdził

*Program nie ma pełnego raportu dróg danych w kodzie. Dokąd kod wysyła te dane poza bazę (logi, e-mail, usługi zewnętrzne, AI) i skąd to wiadomo: kto to sprawdził i jak?* (art. 35 ust. 7 lit. a RODO)

Raportu stonekeep flows jeszcze nie ma. Programista przejrzał kod 14 grudnia 2026 r.: dane zlecenia nie trafiają do logów ani do wiadomości e-mail; wiadomość do pacjenta zawiera tylko numer zamówienia. Poza bazą dane idą wyłącznie do systemu NFZ. *(kierownik sklepu, 2026-12-21)*

## 3. Niezbędność i proporcjonalność (art. 35 ust. 7 lit. b RODO)

### Niezbędność i proporcjonalność

*Czy każda z tych danych jest potrzebna do celu? Czego nie dałoby się osiągnąć mniejszą ilością danych, krótszym przechowywaniem albo bez przekazywania ich dalej?* (art. 35 ust. 7 lit. b RODO)

PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia, a okres 5 lat wynika z rozliczeń z NFZ. *(kierownik sklepu, 2026-12-21)*

### Prawa osób

*Jak osoby dowiadują się o przetwarzaniu i jak realizujecie ich prawa: dostęp, sprostowanie, usunięcie, sprzeciw?* (art. 35 ust. 7 lit. b RODO; WP 248 rev.01, załącznik 2: środki służące prawom osób; art. 12 do 22 RODO)

Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego. *(kierownik sklepu, 2026-12-21)*

## 4. Ryzyko naruszenia praw lub wolności osób (art. 35 ust. 7 lit. c RODO)

Skala ma cztery stopnie. Prawdopodobieństwo i wagę wybiera człowiek, osobno przed zastosowaniem środków i po nim. Program niczego nie mnoży i nie wylicza „poziomu ryzyka”: pokazuje obie wartości i to, kto je podał.

| Stopień | Prawdopodobieństwo | Waga skutku dla osoby |
| --- | --- | --- |
| 1 | znikome: nie widać, jak miałoby do tego dojść | znikoma: osoba odczuje co najwyżej drobną niedogodność |
| 2 | ograniczone: mogłoby się zdarzyć, ale wymaga zbiegu okoliczności albo dużego wysiłku | ograniczona: osoba będzie miała kłopot, który pokona bez większych trudności |
| 3 | istotne: może się zdarzyć przy zwykłym błędzie albo znanym sposobie ataku | istotna: poważne skutki, które osoba pokona z dużym trudem (np. strata pieniędzy, dyskryminacja, pogorszenie zdrowia) |
| 4 | wysokie: zdarzy się prędzej czy później, jeśli nic się nie zmieni | maksymalna: skutki nieodwracalne albo takie, których osoba może nie pokonać |

Dokument wyróżnia dwie rzeczy, żeby człowiek ich nie przeoczył przy pytaniu o art. 36 RODO: ryzyko, które dziś, ze środkami, które działają, ma prawdopodobieństwo i wagę co najmniej 3, oraz każde ryzyko o wadze 4, także gdy prawdopodobieństwo jest małe, bo skutku nie da się cofnąć. To umowa tego dokumentu, nie rozstrzygnięcie. Środek, który jeszcze nie działa, niczego dziś nie obniża: takie ryzyko ma osobno wartość na dziś i wartość po wdrożeniu.

### Dane zobaczy albo dostanie ktoś nieuprawniony

Co może spotkać osobę: Osoba traci kontrolę nad tym, kto wie o niej to, co jest w tych danych.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 3 (istotne), waga 3 (istotna)
- środki: logowanie dwuetapowe do panelu; dostęp do zleceń tylko dla dwóch osób
- po zastosowaniu środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)

### Dane zostaną zmienione bez uprawnienia albo przez pomyłkę

Co może spotkać osobę: Decyzje wobec osoby zapadają na podstawie nieprawdziwych danych.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 2 (ograniczona)
- środki: historia zmian zlecenia: błąd widać i można go cofnąć
- po zastosowaniu środków: prawdopodobieństwo 2 (ograniczone), waga 1 (znikoma)

### Dane zostaną utracone albo nie będzie do nich dostępu

Co może spotkać osobę: Osoba nie dostanie tego, do czego dane służyły, albo nie wykaże swoich praw.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)
- środki: codzienna szyfrowana kopia zapasowa, odtwarzana próbnie co kwartał
- po zastosowaniu środków: prawdopodobieństwo 2 (ograniczone), waga 1 (znikoma)

### Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii

Co może spotkać osobę: Dyskryminacja, wstyd, utrata pracy albo pogorszenie relacji z bliskimi; tych skutków zwykle nie da się cofnąć.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Dane dotyczące zdrowia (art. 9 RODO): zlecenia_nfz.rozpoznanie_choroby (migracje/001_start.sql:26)

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 4 (maksymalna)
- środki: rozpoznanie widoczne tylko w widoku zlecenia, nie na liście
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 4 (maksymalna). **Waga 4** (patrz punkt 7)

### Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego

Co może spotkać osobę: Kradzież tożsamości: zobowiązanie zaciągnięte na dane osoby, której to nie dotyczy.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty): zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 3 (istotne), waga 3 (istotna)
- środki: PESEL zamaskowany w panelu poza chwilą rozliczenia; szyfrowanie kolumny z numerem PESEL (w toku: do 2027-03-31, odpowiada: programista)
- dziś, ze środkami, które już działają: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)
- po wdrożeniu środków w toku: prawdopodobieństwo 1 (znikome), waga 3 (istotna)

### Dane wrażliwe poza kontrolą administratora, u odbiorcy

Co może spotkać osobę: Osoba nie wie, kto jeszcze ma jej dane, a administrator nie panuje nad tym, co odbiorca z nimi robi.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Dane dotyczące zdrowia (art. 9 RODO): zlecenia_nfz.rozpoznanie_choroby (migracje/001_start.sql:26)
- mapa danych, Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty): zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)
- rejestr czynności, odbiorcy: Narodowy Fundusz Zdrowia, Dostawca hostingu (podmiot przetwarzający, przykład), Dostawca platformy sklepu (podmiot przetwarzający, przykład)

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)
- środki: umowy powierzenia z dostawcą hostingu i z dostawcą platformy; NFZ dostaje tylko dane wymagane do rozliczenia
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 3 (istotna)

### Osoba odbierająca wyrób dowiaduje się o rozpoznaniu pacjenta

Co może spotkać osobę: Ktoś z rodziny albo sąsiad poznaje chorobę pacjenta wbrew jego woli.

Dodane przez człowieka.

Ocena człowieka *(kierownik sklepu, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)
- środki: na dokumencie wydania nie ma rozpoznania ani numeru PESEL
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 3 (istotna)

## 5. Środki planowane w celu zaradzenia ryzyku (art. 35 ust. 7 lit. d RODO)

Środki przypisane do ryzyk są w punkcie 4. Środki wspólne z rejestru czynności (fakt, stonekeep.ropa.yaml):

- Szyfrowanie bazy danych i kopii zapasowych
- Dostęp do panelu sklepu po zalogowaniu dwuetapowym

Środki w toku: jeszcze nie działają. Ryzyka, których dotyczą, mają osobno wartość na dziś i wartość po wdrożeniu.

| Środek | Ryzyko | Termin | Odpowiada |
| --- | --- | --- | --- |
| szyfrowanie kolumny z numerem PESEL | Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego | 2027-03-31 | programista |

## 6. Kto brał udział

Ocenę przeprowadza administrator (art. 35 ust. 1 RODO). Na pytania odpowiadały i ryzyka oceniały role: kierownik sklepu. Kto wpisał którą odpowiedź, stoi przy niej.

### Inspektor ochrony danych (art. 35 ust. 2 RODO)

Inspektor doradzał (art. 39 ust. 1 lit. c RODO); nie oceniał ryzyka i nie podejmował decyzji. Zalecenia: Zalecam: 1) potwierdzić u prawnika przesłankę z art. 9 ust. 2, bo sklep nie jest podmiotem leczniczym; 2) przegląd uprawnień do zleceń co pół roku; 3) pseudonimizację rozpoznań w bazie. *(IOD, 2026-12-21)*

Czy administrator przyjmuje zalecenia: **częściowo** *(właściciel sklepu, 2026-12-21)*. Uzasadnienie: Zalecenia 1 i 2 przyjmujemy: opinia prawna do 31 stycznia 2027 r., przegląd uprawnień w czerwcu i grudniu. Zalecenia 3 nie przyjmujemy teraz: platforma sklepu nie pozwala trzymać rozpoznań osobno; wrócimy do tego przy przeglądzie oceny.

### Opinie osób, których dane dotyczą

*Czy zasięgnięto opinii osób, których dane dotyczą, albo ich przedstawicieli? Jeśli nie, dlaczego nie było to stosowne?* (art. 35 ust. 9 RODO)

Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić. *(kierownik sklepu, 2026-12-21)*

## 7. Uprzednie konsultacje z organem nadzorczym (art. 36 ust. 1 RODO)

Czy po zastosowaniu środków pozostaje wysokie ryzyko: **nie** *(właściciel sklepu, 2026-12-21)*. Ujawnienie rozpoznania miałoby skutek nieodwracalny (waga 4), ale rozpoznanie widzą dwie osoby i tylko w widoku zlecenia. Do 31 marca 2027 r. PESEL nie jest szyfrowany w bazie; uwzględnia to wartość na dziś. Żadne ryzyko nie ma dziś obu wartości co najmniej 3.

Oceny ryzyka z punktu 4, które człowiek ma przed oczami przy tym pytaniu (stan na dziś; to zestawienie, nie rozstrzygnięcie):

- waga 4, skutek nieodwracalny, także przy małym prawdopodobieństwie: Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii

## 8. Decyzja i następny przegląd

Ocena zakończona warunkowo *(właściciel sklepu, 2026-12-21)*: środki w toku z punktu 5 mają zacząć działać do 2027-03-31. Do tego dnia obowiązują wartości ryzyka „na dziś”. Po terminie `stonekeep dpia sprawdz` zgłosi każdy środek, którego nikt nie oznaczył jako działający.

Następny przegląd: do 2027-12-21.

W razie potrzeby, a przynajmniej gdy zmienia się ryzyko, administrator sprawdza, czy przetwarzanie odbywa się zgodnie z oceną skutków (art. 35 ust. 11 RODO). Zmianę pól, odbiorców, celów i okresów pokazuje `stonekeep dpia sprawdz`. Tego, czy przetwarzanie odbiega od oceny, czy zmieniła się liczba osób, czy tych samych danych używa się inaczej i czy doszedł dostawca, program nie widzi: o to pyta człowieka przegląd.

## Załącznik: pytania i kryteria wstępnej oceny

Wszystkie odpowiedzi ludzi w tej tabeli: kierownik sklepu, 2026-12-21. Odpowiedź z projektu ma źródło w swoim wierszu.

| Pytanie | Odpowiedź | Źródło albo uwaga |
| --- | --- | --- |
| Czy oceniacie lub punktujecie osoby, w tym przez profilowanie albo przewidywanie ich zachowania? | nie |  |
| Czy system sam podejmuje decyzje, które wywołują wobec osoby skutki prawne, finansowe albo podobnie istotne? | nie |  |
| Czy systematycznie obserwujecie, monitorujecie albo kontrolujecie osoby? | nie |  |
| Czy systematycznie i na dużą skalę monitorujecie miejsca dostępne publicznie? | nie |  |
| Czy przetwarzacie dane szczególnych kategorii (np. o zdrowiu) albo dane o wyrokach skazujących i czynach zabronionych? | tak | z projektu: mapa danych ma pola kategorii „zdrowie” albo „szczególne kategorie”: zlecenia_nfz.rozpoznanie_choroby |
| Czy przetwarzacie dane biometryczne wyłącznie po to, żeby zidentyfikować osobę albo kontrolować dostęp? | nie |  |
| Czy przetwarzacie dane genetyczne? | nie |  |
| Czy przetwarzanie jest prowadzone na dużą skalę (liczba osób, zakres danych, czas przechowywania, zasięg geograficzny)? | nie | około 400 zleceń rocznie, jeden sklep |
| Czy porównujecie, łączycie albo wyciągacie wnioski z danych pozyskanych z różnych źródeł? | nie |  |
| Czy dane dotyczą osób wymagających szczególnej opieki, np. dzieci, pacjentów, osób starszych albo pracowników? | tak | pacjenci, w tym osoby starsze |
| Czy dane dotyczą osób, których ocena i świadczone im usługi zależą od podmiotu, który ma wobec nich uprawnienia nadzorcze albo ocenne? | nie | Wskazówka: wykaz Prezesa UODO podaje tu jako przykłady serwisy oferujące pracę, które dopasowują oferty do preferencji pracodawców, i systemy zgłaszania nieprawidłowości, zwłaszcza z danymi pracowników. Pomyśl o pracownikach i o kandydatach w rekrutacji |
| Czy stosujecie rozwiązania technologiczne albo organizacyjne w nowy, innowacyjny sposób? | nie |  |
| Czy od wyniku przetwarzania zależy, czy osoba może skorzystać z prawa, usługi albo umowy? | nie |  |
| Czy przetwarzacie dane lokalizacyjne, np. położenie z GPS albo z sieci? | nie |  |

| Kryterium | Źródło | Spełnione |
| --- | --- | --- |
| Systematyczna, kompleksowa ocena czynników osobowych oparta na zautomatyzowanym przetwarzaniu, w tym profilowaniu, która jest podstawą decyzji wywołujących skutki prawne albo podobnie znacząco wpływających na osobę (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | art. 35 ust. 3 RODO, a | nie |
| Przetwarzanie na dużą skalę szczególnych kategorii danych osobowych albo danych o wyrokach skazujących i czynach zabronionych | art. 35 ust. 3 RODO, b | nie |
| Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie | art. 35 ust. 3 RODO, c | nie |
| Ewaluacja lub ocena, w tym profilowanie i przewidywanie (analiza behawioralna) w celach wywołujących negatywne skutki prawne, fizyczne, finansowe lub inne niedogodności dla osób fizycznych (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | wykaz Prezesa UODO (M.P. 2019 poz. 666), 1 | nie |
| Zautomatyzowane podejmowanie decyzji wywołujących skutki prawne, finansowe lub podobne istotne skutki | wykaz Prezesa UODO (M.P. 2019 poz. 666), 2 | nie |
| Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie wykorzystujące elementy rozpoznawania cech lub właściwości obiektów, które znajdą się w monitorowanej przestrzeni (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | wykaz Prezesa UODO (M.P. 2019 poz. 666), 3 | nie |
| Przetwarzanie szczególnych kategorii danych osobowych i dotyczących wyroków skazujących i czynów zabronionych | wykaz Prezesa UODO (M.P. 2019 poz. 666), 4 | tak |
| Przetwarzanie danych biometrycznych wyłącznie w celu identyfikacji osoby fizycznej bądź w celu kontroli dostępu | wykaz Prezesa UODO (M.P. 2019 poz. 666), 5 | nie |
| Przetwarzanie danych genetycznych | wykaz Prezesa UODO (M.P. 2019 poz. 666), 6 | nie |
| Dane przetwarzane na dużą skalę (liczba osób, zakres przetwarzania, okres przechowywania, geograficzny zakres przetwarzania) | wykaz Prezesa UODO (M.P. 2019 poz. 666), 7 | nie |
| Przeprowadzanie porównań, ocena lub wnioskowanie na podstawie analizy danych pozyskanych z różnych źródeł | wykaz Prezesa UODO (M.P. 2019 poz. 666), 8 | nie |
| Przetwarzanie danych dotyczących osób, których ocena i świadczone im usługi są uzależnione od podmiotów lub osób, które dysponują uprawnieniami nadzorczymi i/lub ocennymi | wykaz Prezesa UODO (M.P. 2019 poz. 666), 9 | nie |
| Innowacyjne wykorzystanie lub zastosowanie rozwiązań technologicznych lub organizacyjnych | wykaz Prezesa UODO (M.P. 2019 poz. 666), 10 | nie |
| Gdy przetwarzanie samo w sobie uniemożliwia osobom, których dane dotyczą, wykonywanie prawa lub korzystanie z usługi lub umowy | wykaz Prezesa UODO (M.P. 2019 poz. 666), 11 | nie |
| Przetwarzanie danych lokalizacyjnych | wykaz Prezesa UODO (M.P. 2019 poz. 666), 12 | nie |
| Ocena lub punktacja, w tym profilowanie i prognozowanie | wytyczne WP 248 rev.01, 1 | nie |
| Zautomatyzowane podejmowanie decyzji o skutku prawnym lub podobnie istotnym | wytyczne WP 248 rev.01, 2 | nie |
| Systematyczne monitorowanie | wytyczne WP 248 rev.01, 3 | nie |
| Dane wrażliwe lub dane o wysoce osobistym charakterze | wytyczne WP 248 rev.01, 4 | tak |
| Dane przetwarzane na dużą skalę | wytyczne WP 248 rev.01, 5 | nie |
| Dopasowywanie lub łączenie zbiorów danych | wytyczne WP 248 rev.01, 6 | nie |
| Dane osób wymagających szczególnej opieki | wytyczne WP 248 rev.01, 7 | tak |
| Innowacyjne wykorzystanie lub stosowanie nowych rozwiązań technologicznych lub organizacyjnych | wytyczne WP 248 rev.01, 8 | nie |
| Przetwarzanie, które samo w sobie uniemożliwia osobom skorzystanie z prawa, usługi lub umowy | wytyczne WP 248 rev.01, 9 | nie |

## Źródła

- Rozporządzenie (UE) 2016/679 (RODO), art. 9, 22, 35, 36, 38 i 39, tekst polski z Dz. Urz. UE L 119 z 4.5.2016.
- Komunikat Prezesa UODO z 17 czerwca 2019 r. w sprawie wykazu rodzajów operacji przetwarzania wymagających oceny skutków (M.P. 2019 poz. 666).
- Wytyczne Grupy Roboczej Art. 29 dotyczące oceny skutków dla ochrony danych, WP 248 rev.01 z 4 października 2017 r., zatwierdzone przez EROD 25 maja 2018 r.
