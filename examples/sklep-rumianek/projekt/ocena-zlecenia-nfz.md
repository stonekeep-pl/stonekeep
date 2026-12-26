# Ocena skutków dla ochrony danych: Realizacja zleceń na wyroby medyczne z refundacją

Czynność przetwarzania: `zlecenia-nfz`. Administrator: Sklep medyczny Rumianek sp. z o.o. (przykład). Inspektor ochrony danych: Inspektor ochrony danych (przykład). Stan na dzień 2026-12-21.

**Ocena zakończona.** Na każde wymagane pytanie odpowiedział człowiek, a odpowiedzi dotyczą obecnego stanu projektu.

> To projekt dokumentu dla człowieka. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny i decyzje wpisali ludzie w pliku stonekeep.dpia.yaml. Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.

## W skrócie

- **Jakie dane:** Dane identyfikacyjne (imię, nazwisko, login); Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty); Dane dotyczące zdrowia (art. 9 RODO)
- **Czyje:** pacjenci; osoby odbierające wyrób w imieniu pacjenta
- **Kto je dostaje:** Narodowy Fundusz Zdrowia
- **Ryzyka dla osób:** 6: ocenione 5, nie występuje 1, bez oceny 0
- **Po środkach wskazują na wysokie ryzyko:** żadne
- **Środki w toku:** 1, najbliższy termin 2027-03-31
- **Co jest otwarte:** nic
- **Kto zdecydował i kiedy:** właściciel sklepu, 2026-12-21
- **Następny przegląd:** do 2027-12-21

## Otwarte pytania

Żadne wymagane pytanie nie czeka na odpowiedź.

## Ryzyka w skrócie

Prawdopodobieństwo / waga skutku dla osoby, każde w skali od 1 do 4, tak jak wybrał je człowiek. Skala i szczegóły są w punkcie 4.

| Ryzyko | Przed środkami | Po środkach | Środki | Kto ocenił |
| --- | --- | --- | --- | --- |
| Dane zobaczy albo dostanie ktoś nieuprawniony | 3 / 3 | 2 / 3 | logowanie dwuetapowe do panelu; dostęp do zleceń tylko dla dwóch osób | IOD, 2026-12-21 |
| Dane zostaną zmienione bez uprawnienia albo przez pomyłkę | 2 / 2 | 1 / 2 | historia zmian zlecenia | IOD, 2026-12-21 |
| Dane zostaną utracone albo nie będzie do nich dostępu | 2 / 2 | 1 / 2 | codzienna szyfrowana kopia zapasowa | IOD, 2026-12-21 |
| Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii | 2 / 4 | 1 / 4 | rozpoznanie widoczne tylko w widoku zlecenia, nie na liście | IOD, 2026-12-21 |
| Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego | 2 / 3 | 1 / 3 | PESEL zamaskowany w panelu poza chwilą rozliczenia; szyfrowanie kolumny z numerem PESEL (w toku: do 2027-03-31, odpowiada: programista) | IOD, 2026-12-21 |
| Dane wrażliwe poza kontrolą administratora, u odbiorcy | nie występuje |  |  | IOD, 2026-12-21 |

## 1. Czy ocena skutków jest potrzebna

Wstępna ocena: **wskazuje na potrzebę oceny skutków** (spełnione kryteria: 1 z wykazu Prezesa UODO i 2 z wytycznych WP 248; co do zasady dwa wystarczają). To wskazanie, a nie rozstrzygnięcie prawne.

Spełnione kryteria:

- Przetwarzanie szczególnych kategorii danych osobowych i dotyczących wyroków skazujących i czynów zabronionych (wykaz Prezesa UODO (M.P. 2019 poz. 666), 4)
- Dane wrażliwe lub dane o wysoce osobistym charakterze (wytyczne WP 248 rev.01, 4)
- Dane osób wymagających szczególnej opieki (wytyczne WP 248 rev.01, 7)

Decyzja człowieka, czy przeprowadzić ocenę: **tak** *(właściciel sklepu, 2026-12-21)*. Uzasadnienie: Dane o zdrowiu pacjentów, czyli osób wymagających szczególnej opieki: dwa kryteria z wytycznych WP 248.

Wszystkie pytania i kryteria są na końcu dokumentu („Załącznik: pytania i kryteria wstępnej oceny”).

## 2. Opis przetwarzania (art. 35 ust. 7 lit. a RODO)

### Fakty z projektu

| Co | Wartość | Źródło |
| --- | --- | --- |
| Cele przetwarzania | realizacja zlecenia na wyrób medyczny i rozliczenie refundacji z NFZ | stonekeep.ropa.yaml |
| Podstawa prawna | art. 6 ust. 1 lit. c (obowiązek prawny) | stonekeep.ropa.yaml |
| Kategorie osób | pacjenci; osoby odbierające wyrób w imieniu pacjenta | stonekeep.ropa.yaml |
| Kategorie danych | Dane identyfikacyjne (imię, nazwisko, login); Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty); Dane dotyczące zdrowia (art. 9 RODO) | stonekeep-datamap.json |
| Tabele | zlecenia_nfz | stonekeep-datamap.json |
| Odbiorcy | Narodowy Fundusz Zdrowia | stonekeep.ropa.yaml, stonekeep.policy.yaml |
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

Pacjent albo osoba przez niego upoważniona podaje numer zlecenia i PESEL. Sklep pobiera zlecenie z systemu NFZ, wydaje wyrób i rozlicza refundację. Dostęp mają dwie osoby z obsługi zleceń. *(kierownik sklepu, 2026-12-21)*

### Skala i kontekst

*Ilu osób dotyczy przetwarzanie, kim one są wobec administratora, jak długo trwa przetwarzanie i na jakim obszarze?* (art. 35 ust. 1 i motyw 90 RODO (charakter, zakres, kontekst))

Około 400 zleceń rocznie, klienci z jednego województwa. Pacjent nie ma wpływu na zakres danych: określa go wzór zlecenia. *(kierownik sklepu, 2026-12-21)*

## 3. Niezbędność i proporcjonalność (art. 35 ust. 7 lit. b RODO)

### Niezbędność i proporcjonalność

*Czy każda z tych danych jest potrzebna do celu? Czego nie dałoby się osiągnąć mniejszą ilością danych, krótszym przechowywaniem albo bez przekazywania ich dalej?* (art. 35 ust. 7 lit. b RODO)

PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia. *(IOD, 2026-12-21)*

## 4. Ryzyko naruszenia praw lub wolności osób (art. 35 ust. 7 lit. c RODO)

Skala ma cztery stopnie. Prawdopodobieństwo i wagę wybiera człowiek, osobno przed zastosowaniem środków i po nim. Program niczego nie mnoży i nie wylicza „poziomu ryzyka”: pokazuje obie wartości i to, kto je podał.

| Stopień | Prawdopodobieństwo | Waga skutku dla osoby |
| --- | --- | --- |
| 1 | znikome: nie widać, jak miałoby do tego dojść | znikoma: osoba odczuje co najwyżej drobną niedogodność |
| 2 | ograniczone: mogłoby się zdarzyć, ale wymaga zbiegu okoliczności albo dużego wysiłku | ograniczona: osoba będzie miała kłopot, który pokona bez większych trudności |
| 3 | istotne: może się zdarzyć przy zwykłym błędzie albo znanym sposobie ataku | istotna: poważne skutki, które osoba pokona z dużym trudem (np. strata pieniędzy, dyskryminacja, pogorszenie zdrowia) |
| 4 | wysokie: zdarzy się prędzej czy później, jeśli nic się nie zmieni | maksymalna: skutki nieodwracalne albo takie, których osoba może nie pokonać |

Oznaczenie „wskazuje na wysokie ryzyko szczątkowe” to umowa tego dokumentu, nie rozstrzygnięcie: dostaje je ryzyko, które po zastosowaniu środków ma prawdopodobieństwo i wagę co najmniej 3. O tym, czy ryzyko jest wysokie w rozumieniu art. 36 RODO, decyduje człowiek.

### Dane zobaczy albo dostanie ktoś nieuprawniony

Co może spotkać osobę: Osoba traci kontrolę nad tym, kto wie o niej to, co jest w tych danych.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(IOD, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 3 (istotne), waga 3 (istotna)
- środki: logowanie dwuetapowe do panelu; dostęp do zleceń tylko dla dwóch osób
- po zastosowaniu środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)

### Dane zostaną zmienione bez uprawnienia albo przez pomyłkę

Co może spotkać osobę: Decyzje wobec osoby zapadają na podstawie nieprawdziwych danych.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(IOD, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 2 (ograniczona)
- środki: historia zmian zlecenia
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 2 (ograniczona)

### Dane zostaną utracone albo nie będzie do nich dostępu

Co może spotkać osobę: Osoba nie dostanie tego, do czego dane służyły, albo nie wykaże swoich praw.

Zaproponowane przez program dla każdej oceny (nieuprawniony dostęp, niepożądana zmiana, utrata danych: WP 248 rev.01, załącznik 2).

Ocena człowieka *(IOD, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 2 (ograniczona)
- środki: codzienna szyfrowana kopia zapasowa
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 2 (ograniczona)

### Ujawnienie informacji o zdrowiu albo innych danych szczególnych kategorii

Co może spotkać osobę: Dyskryminacja, wstyd, utrata pracy albo pogorszenie relacji z bliskimi; tych skutków zwykle nie da się cofnąć.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Dane dotyczące zdrowia (art. 9 RODO): zlecenia_nfz.rozpoznanie_choroby (migracje/001_start.sql:26)

Ocena człowieka *(IOD, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 4 (maksymalna)
- środki: rozpoznanie widoczne tylko w widoku zlecenia, nie na liście
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 4 (maksymalna)

### Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego

Co może spotkać osobę: Kradzież tożsamości: zobowiązanie zaciągnięte na dane osoby, której to nie dotyczy.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty): zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)

Ocena człowieka *(IOD, 2026-12-21)*:

- przed zastosowaniem środków: prawdopodobieństwo 2 (ograniczone), waga 3 (istotna)
- środki: PESEL zamaskowany w panelu poza chwilą rozliczenia; szyfrowanie kolumny z numerem PESEL (w toku: do 2027-03-31, odpowiada: programista)
- po zastosowaniu środków: prawdopodobieństwo 1 (znikome), waga 3 (istotna)

### Dane wrażliwe poza kontrolą administratora, u odbiorcy

Co może spotkać osobę: Osoba nie wie, kto jeszcze ma jej dane, a administrator nie panuje nad tym, co odbiorca z nimi robi.

Zaproponowane przez program na podstawie faktów:

- mapa danych, Dane dotyczące zdrowia (art. 9 RODO): zlecenia_nfz.rozpoznanie_choroby (migracje/001_start.sql:26)
- mapa danych, Numery identyfikacyjne i dokumentów (PESEL, NIP, dowód osobisty): zlecenia_nfz.pesel_pacjenta (migracje/001_start.sql:24)
- rejestr czynności, odbiorcy: Narodowy Fundusz Zdrowia

Ocena człowieka: nie występuje. Jedynym odbiorcą jest NFZ, który i tak wystawił zlecenie i ma te dane. *(IOD, 2026-12-21)*

## 5. Środki planowane w celu zaradzenia ryzyku (art. 35 ust. 7 lit. d RODO)

Środki przypisane do ryzyk są w punkcie 4. Środki wspólne z rejestru czynności (fakt, stonekeep.ropa.yaml):

- Szyfrowanie bazy danych i kopii zapasowych
- Dostęp do panelu sklepu po zalogowaniu dwuetapowym

Środki w toku: jeszcze nie działają, a ocena po środkach już je uwzględnia.

| Środek | Ryzyko | Termin | Odpowiada |
| --- | --- | --- | --- |
| szyfrowanie kolumny z numerem PESEL | Użycie numeru identyfikacyjnego (np. PESEL, numer dokumentu) przez kogoś innego | 2027-03-31 | programista |

### Prawa osób

*Jak osoby dowiadują się o przetwarzaniu i jak realizujecie ich prawa: dostęp, sprostowanie, usunięcie, sprzeciw?* (art. 35 ust. 7 lit. d RODO, art. 12 do 22 RODO)

Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego. *(IOD, 2026-12-21)*

## 6. Kto brał udział

### Inspektor ochrony danych (art. 35 ust. 2 RODO)

Bez zastrzeżeń. Zalecam przegląd uprawnień do zleceń co pół roku. *(IOD, 2026-12-21)*

### Opinie osób, których dane dotyczą

*Czy zasięgnięto opinii osób, których dane dotyczą, albo ich przedstawicieli? Jeśli nie, dlaczego nie było to stosowne?* (art. 35 ust. 9 RODO)

Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić. *(IOD, 2026-12-21)*

## 7. Uprzednie konsultacje z organem nadzorczym (art. 36 ust. 1 RODO)

Żadne ocenione ryzyko nie ma po zastosowaniu środków obu wartości co najmniej 3.

Czy pozostaje wysokie ryzyko: **nie** *(właściciel sklepu, 2026-12-21)*. Po zastosowaniu środków żadne ryzyko nie ma jednocześnie istotnego prawdopodobieństwa i istotnej wagi.

## 8. Decyzja i następny przegląd

Ocena zakończona *(właściciel sklepu, 2026-12-21)*.

Następny przegląd: do 2027-12-21.

Ocenę trzeba przejrzeć, gdy zmienia się ryzyko (art. 35 ust. 11 RODO). Zmianę pól, odbiorców, celów i okresów pokazuje `stonekeep dpia sprawdz`. Zmiany liczby osób, nowego użycia tych samych danych i nowego dostawcy program nie widzi: o to pyta człowieka przegląd.

## Załącznik: pytania i kryteria wstępnej oceny

Wszystkie odpowiedzi ludzi w tej tabeli: IOD, 2026-12-21. Odpowiedź z projektu ma źródło w swoim wierszu.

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
| Czy dane dotyczą osób, których ocena i świadczone im usługi zależą od podmiotu, który ma wobec nich uprawnienia nadzorcze albo ocenne? | nie |  |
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

- Rozporządzenie (UE) 2016/679 (RODO), art. 35 i 36, tekst polski z Dz. Urz. UE L 119 z 4.5.2016.
- Komunikat Prezesa UODO z 17 czerwca 2019 r. w sprawie wykazu rodzajów operacji przetwarzania wymagających oceny skutków (M.P. 2019 poz. 666).
- Wytyczne Grupy Roboczej Art. 29 dotyczące oceny skutków dla ochrony danych, WP 248 rev.01 z 4 października 2017 r., zatwierdzone przez EROD 25 maja 2018 r.
