# Ocena skutków dla ochrony danych: Realizacja zleceń na wyroby medyczne z refundacją

Czynność przetwarzania: `zlecenia-nfz`. Administrator: Sklep medyczny Rumianek sp. z o.o. (przykład). Inspektor ochrony danych: Inspektor ochrony danych (przykład). Stan na dzień 2026-12-21.

**Ocena zakończona.** Na każde wymagane pytanie odpowiedział człowiek, a odpowiedzi dotyczą obecnego stanu projektu.

> To projekt dokumentu dla człowieka. Fakty pochodzą z plików projektu i z heurystycznego rozpoznania nazw pól; oceny i decyzje wpisali ludzie w pliku stonekeep.dpia.yaml. Stonekeep nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza zgodności z RODO.

## Otwarte pytania

Żadne wymagane pytanie nie czeka na odpowiedź.

## 1. Czy ocena skutków jest potrzebna

Wstępna ocena: **wskazuje na potrzebę oceny skutków** (spełnione kryteria: 1 z wykazu Prezesa UODO i 2 z wytycznych WP 248; co do zasady dwa wystarczają). To wskazanie, a nie rozstrzygnięcie prawne.

Decyzja człowieka, czy przeprowadzić ocenę: **tak** *(właściciel sklepu, 2026-12-21)*. Uzasadnienie: Dane o zdrowiu pacjentów, czyli osób wymagających szczególnej opieki: dwa kryteria z wytycznych WP 248.

| Pytanie | Odpowiedź | Skąd |
| --- | --- | --- |
| Czy oceniacie lub punktujecie osoby, w tym przez profilowanie albo przewidywanie ich zachowania? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy system sam podejmuje decyzje, które wywołują wobec osoby skutki prawne, finansowe albo podobnie istotne? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy systematycznie obserwujecie, monitorujecie albo kontrolujecie osoby? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy systematycznie i na dużą skalę monitorujecie miejsca dostępne publicznie? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy przetwarzacie dane szczególnych kategorii (np. o zdrowiu) albo dane o wyrokach skazujących i czynach zabronionych? | tak | z projektu: mapa danych ma pola kategorii „zdrowie” albo „szczególne kategorie”: zlecenia_nfz.rozpoznanie_choroby |
| Czy przetwarzacie dane biometryczne wyłącznie po to, żeby zidentyfikować osobę albo kontrolować dostęp? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy przetwarzacie dane genetyczne? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy przetwarzanie jest prowadzone na dużą skalę (liczba osób, zakres danych, czas przechowywania, zasięg geograficzny)? | nie | odpowiedź: nie (IOD, 2026-12-21), uwaga: około 400 zleceń rocznie, jeden sklep |
| Czy porównujecie, łączycie albo wyciągacie wnioski z danych pozyskanych z różnych źródeł? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy dane dotyczą osób wymagających szczególnej opieki, np. dzieci, pacjentów, osób starszych albo pracowników? | tak | odpowiedź: tak (IOD, 2026-12-21), uwaga: pacjenci, w tym osoby starsze |
| Czy dane dotyczą osób, których ocena i świadczone im usługi zależą od podmiotu, który ma wobec nich uprawnienia nadzorcze albo ocenne? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy stosujecie rozwiązania technologiczne albo organizacyjne w nowy, innowacyjny sposób? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy od wyniku przetwarzania zależy, czy osoba może skorzystać z prawa, usługi albo umowy? | nie | odpowiedź: nie (IOD, 2026-12-21) |
| Czy przetwarzacie dane lokalizacyjne, np. położenie z GPS albo z sieci? | nie | odpowiedź: nie (IOD, 2026-12-21) |

| Źródło | Nr | Kryterium | Spełnione |
| --- | --- | --- | --- |
| art. 35 ust. 3 RODO | a | Systematyczna, kompleksowa ocena czynników osobowych oparta na zautomatyzowanym przetwarzaniu, w tym profilowaniu, która jest podstawą decyzji wywołujących skutki prawne albo podobnie znacząco wpływających na osobę (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | nie |
| art. 35 ust. 3 RODO | b | Przetwarzanie na dużą skalę szczególnych kategorii danych osobowych albo danych o wyrokach skazujących i czynach zabronionych | nie |
| art. 35 ust. 3 RODO | c | Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 1 | Ewaluacja lub ocena, w tym profilowanie i przewidywanie (analiza behawioralna) w celach wywołujących negatywne skutki prawne, fizyczne, finansowe lub inne niedogodności dla osób fizycznych (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 2 | Zautomatyzowane podejmowanie decyzji wywołujących skutki prawne, finansowe lub podobne istotne skutki | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 3 | Systematyczne monitorowanie na dużą skalę miejsc dostępnych publicznie wykorzystujące elementy rozpoznawania cech lub właściwości obiektów, które znajdą się w monitorowanej przestrzeni (pytanie jest szersze niż kryterium: przeczytaj je w źródle) | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 4 | Przetwarzanie szczególnych kategorii danych osobowych i dotyczących wyroków skazujących i czynów zabronionych | tak |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 5 | Przetwarzanie danych biometrycznych wyłącznie w celu identyfikacji osoby fizycznej bądź w celu kontroli dostępu | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 6 | Przetwarzanie danych genetycznych | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 7 | Dane przetwarzane na dużą skalę (liczba osób, zakres przetwarzania, okres przechowywania, geograficzny zakres przetwarzania) | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 8 | Przeprowadzanie porównań, ocena lub wnioskowanie na podstawie analizy danych pozyskanych z różnych źródeł | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 9 | Przetwarzanie danych dotyczących osób, których ocena i świadczone im usługi są uzależnione od podmiotów lub osób, które dysponują uprawnieniami nadzorczymi i/lub ocennymi | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 10 | Innowacyjne wykorzystanie lub zastosowanie rozwiązań technologicznych lub organizacyjnych | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 11 | Gdy przetwarzanie samo w sobie uniemożliwia osobom, których dane dotyczą, wykonywanie prawa lub korzystanie z usługi lub umowy | nie |
| wykaz Prezesa UODO (M.P. 2019 poz. 666) | 12 | Przetwarzanie danych lokalizacyjnych | nie |
| wytyczne WP 248 rev.01 | 1 | Ocena lub punktacja, w tym profilowanie i prognozowanie | nie |
| wytyczne WP 248 rev.01 | 2 | Zautomatyzowane podejmowanie decyzji o skutku prawnym lub podobnie istotnym | nie |
| wytyczne WP 248 rev.01 | 3 | Systematyczne monitorowanie | nie |
| wytyczne WP 248 rev.01 | 4 | Dane wrażliwe lub dane o wysoce osobistym charakterze | tak |
| wytyczne WP 248 rev.01 | 5 | Dane przetwarzane na dużą skalę | nie |
| wytyczne WP 248 rev.01 | 6 | Dopasowywanie lub łączenie zbiorów danych | nie |
| wytyczne WP 248 rev.01 | 7 | Dane osób wymagających szczególnej opieki | tak |
| wytyczne WP 248 rev.01 | 8 | Innowacyjne wykorzystanie lub stosowanie nowych rozwiązań technologicznych lub organizacyjnych | nie |
| wytyczne WP 248 rev.01 | 9 | Przetwarzanie, które samo w sobie uniemożliwia osobom skorzystanie z prawa, usługi lub umowy | nie |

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
- środki: PESEL zamaskowany w panelu poza chwilą rozliczenia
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

## 8. Decyzja

Ocena zakończona *(właściciel sklepu, 2026-12-21)*.

Ocenę trzeba przejrzeć, gdy zmienia się ryzyko (art. 35 ust. 11 RODO). `stonekeep dpia sprawdz` pokazuje po każdej zmianie projektu, których odpowiedzi to dotyczy.

## Źródła

- Rozporządzenie (UE) 2016/679 (RODO), art. 35 i 36, tekst polski z Dz. Urz. UE L 119 z 4.5.2016.
- Komunikat Prezesa UODO z 17 czerwca 2019 r. w sprawie wykazu rodzajów operacji przetwarzania wymagających oceny skutków (M.P. 2019 poz. 666).
- Wytyczne Grupy Roboczej Art. 29 dotyczące oceny skutków dla ochrony danych, WP 248 rev.01 z 4 października 2017 r., zatwierdzone przez EROD 25 maja 2018 r.
