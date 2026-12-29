# Ankieta bezpieczeństwa dostawcy

Klient: Hurtownia Bałtyk Sp. z o.o. (przykład)  
Stan na dzień: 2026-12-17  
Przygotowano programem Stonekeep 0.10.0

## Jak czytać ten dokument

- **Ustalenia narzędzia** to fakty, które Stonekeep odczytał z projektu: co znalazł, w jakim pliku, kiedy i w jakim zakresie. Narzędzie niczego nie ocenia.
- **Decyzja człowieka** to status i odpowiedź ustawione przez osobę w podanej roli. Tylko osoba może uznać odpowiedź za potwierdzoną, a tylko wtedy, gdy ma ważny dowód.
- Dowód ma datę ważności. Po jej upływie odpowiedź wraca do statusu „wymaga przeglądu”.

## Podsumowanie

| Status | Liczba pytań |
| --- | ---: |
| potwierdzone | 3 |
| częściowo | 2 |
| brak dowodu | 9 |
| wymaga przeglądu | 6 |
| bez oceny | 0 |

Razem pytań: 20.

## Luki

| Pytanie | Status | Powód |
| --- | --- | --- |
| 3 | częściowo | odpowiedź częściowa, ocena osoby w roli „inspektor ochrony danych” |
| 4 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych”: Rejestr czynności jest w przygotowaniu. |
| 5 | wymaga przeglądu | osoba w roli „inspektor ochrony danych” zdecydowała, że wymaga przeglądu: Zakres pól do przeglądu po uzupełnieniu celów. |
| 6 | wymaga przeglądu | osoba w roli „inspektor ochrony danych” zdecydowała, że wymaga przeglądu: Okresy w regułach są przykładowe i nie zostały potwierdzone. |
| 7 | wymaga przeglądu | dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie; dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie |
| 8 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |
| 9 | wymaga przeglądu | dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie |
| 10 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych”: Umowy powierzenia do zebrania. |
| 11 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |
| 12 | częściowo | odpowiedź częściowa, ocena osoby w roli „inspektor ochrony danych” |
| 13 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych”: Logowanie wieloskładnikowe zaplanowane na trzeci kwartał. |
| 14 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |
| 16 | wymaga przeglądu | dowód E-007 wygasł 2026-09-30; trzeba sprawdzić go ponownie |
| 17 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |
| 18 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |
| 19 | wymaga przeglądu | dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie; dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie |
| 20 | brak dowodu | brak dowodu, ocena osoby w roli „inspektor ochrony danych” |

## Pytania i odpowiedzi

### 1. Jakie kategorie danych osobowych przetwarzacie w ramach współpracy z nami i w swoich systemach?

Sekcja: Przetwarzanie danych

**Ustalenia narzędzia (fakty)**

- E-008 (narzędzie): Mapa danych wymienia 8 pól z danymi osobowymi w 4 tabelach (kategorie: contact: 3; government_id: 1; identity: 2; location: 2). Zapisano nazwy pól, bez wartości.
  - źródło: stonekeep-datamap.json; ustalono: 2026-12-17; wersja: mapa danych v1; rola: właściciel mapy danych
  - zakres sprawdzenia: Nazwy pól wykryte w schematach kodu (SQL, Prisma, TypeORM, JSON Schema, OpenAPI). Nie obejmuje plików, logów, kopii zapasowych, poczty ani systemów zewnętrznych.
  - ważny do: 2027-06-15
  - ograniczenie: Heurystyczne rozpoznanie po nazwach pól; osoba odpowiedzialna sprawdza listę.
  - plik w pakiecie: dowody/E-008-stonekeep-datamap.json

**Decyzja człowieka**

- Status: potwierdzone
- Rola odpowiedzialna: właściciel mapy danych
- Data decyzji: 2026-12-17
- Odpowiedź: Dane identyfikacyjne i kontaktowe klientów sklepu, adresy dostawy oraz dane nabywców na fakturach. Lista pól jest w mapie danych.

### 2. Czy prowadzicie aktualną mapę (inwentarz) pól z danymi osobowymi w systemach? Kiedy ostatnio ją sprawdzono?

Sekcja: Przetwarzanie danych

**Ustalenia narzędzia (fakty)**

- E-008 (narzędzie): Mapa danych wymienia 8 pól z danymi osobowymi w 4 tabelach (kategorie: contact: 3; government_id: 1; identity: 2; location: 2). Zapisano nazwy pól, bez wartości.
  - źródło: stonekeep-datamap.json; ustalono: 2026-12-17; wersja: mapa danych v1; rola: właściciel mapy danych
  - zakres sprawdzenia: Nazwy pól wykryte w schematach kodu (SQL, Prisma, TypeORM, JSON Schema, OpenAPI). Nie obejmuje plików, logów, kopii zapasowych, poczty ani systemów zewnętrznych.
  - ważny do: 2027-06-15
  - ograniczenie: Heurystyczne rozpoznanie po nazwach pól; osoba odpowiedzialna sprawdza listę.
  - plik w pakiecie: dowody/E-008-stonekeep-datamap.json
- E-009 (narzędzie): Kontrola `stonekeep check`: w kodzie wykryto 8 pól z danymi osobowymi; bez wpisu w mapie: 0; wpisów, których już nie ma w kodzie: 0; plików schematu przeczytano: 2.
  - źródło: ustalone w dniu kontroli, bez pliku; ustalono: 2026-12-17; wersja: stonekeep 0.10.0; rola: zespół techniczny
  - zakres sprawdzenia: Schematy w folderze projektu w dniu kontroli. Nie obejmuje danych w działającej bazie ani zmian po tej dacie.
  - ważny do: 2027-06-15

**Decyzja człowieka**

- Status: potwierdzone
- Rola odpowiedzialna: właściciel mapy danych
- Data decyzji: 2026-12-17
- Odpowiedź: Mapa jest sprawdzana poleceniem kontroli przy każdej zmianie schematu.

### 3. Czy dla każdego pola z danymi osobowymi zapisano cel przetwarzania i osobę odpowiedzialną?

Sekcja: Przetwarzanie danych

**Ustalenia narzędzia (fakty)**

- E-010 (narzędzie): Plik stonekeep.policy.yaml zapisuje cel i właściciela dla 6 z 8 pól mapy. Właściciele: zespół księgowości, zespół marketingu, zespół sklepu, zespół zamówień. Bez zapisanego celu lub właściciela: invoices.nabywca_nazwa, invoices.nabywca_nip.
  - źródło: stonekeep.policy.yaml; ustalono: 2026-12-17; wersja: polityka v1; rola: inspektor ochrony danych
  - zakres sprawdzenia: Cele i właściciele zapisani przez ludzi; narzędzie sprawdziło tylko kompletność wpisów względem mapy.
  - ważny do: 2027-06-15
  - ograniczenie: Część pól nie ma zapisanego celu lub właściciela.
  - plik w pakiecie: dowody/E-010-stonekeep.policy.yaml

**Decyzja człowieka**

- Status: częściowo
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-12-17
- Odpowiedź: Cel i właściciel są zapisane dla 6 z 8 pól; dwa pola na fakturach czekają na uzupełnienie.

### 4. Czy prowadzicie rejestr czynności przetwarzania (art. 30 RODO)?

Sekcja: Przetwarzanie danych

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak
- Uwagi: Rejestr czynności jest w przygotowaniu.

### 5. Czy przetwarzacie dane wyłącznie w zakresie niezbędnym do celu (minimalizacja danych)?

Sekcja: Przetwarzanie danych

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: Zakres pól ustalamy przy przeglądzie celów.
- Uwagi: Zakres pól do przeglądu po uzupełnieniu celów.
- Powód statusu „wymaga przeglądu”: osoba w roli „inspektor ochrony danych” zdecydowała, że wymaga przeglądu: Zakres pól do przeglądu po uzupełnieniu celów.

### 6. Jakie okresy przechowywania danych stosujecie i na jakiej podstawie?

Sekcja: Przechowywanie i usuwanie

**Ustalenia narzędzia (fakty)**

- E-004 (narzędzie): Plan przechowywania ma 3 reguły: potwierdzonych przez osobę 0, przykładowych (niepotwierdzonych) 3.
  - źródło: retencja/reguly.yaml; ustalono: 2026-06-01; wersja: reguły przechowywania; rola: inspektor ochrony danych
  - zakres sprawdzenia: Reguły zapisane w pliku. Narzędzie nie ocenia, czy okresy są zgodne z prawem; potwierdza je osoba po sprawdzeniu źródła.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Nie wszystkie reguły są potwierdzone przez osobę. Przykładowe okresy nie są dowodem.
  - plik w pakiecie: dowody/E-004-reguly.yaml

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak
- Uwagi: Okresy w regułach są przykładowe i nie zostały potwierdzone.
- Powód statusu „wymaga przeglądu”: osoba w roli „inspektor ochrony danych” zdecydowała, że wymaga przeglądu: Okresy w regułach są przykładowe i nie zostały potwierdzone.

### 7. Czy okresy przechowywania są wdrożone technicznie (plan usuwania lub anonimizacji)?

Sekcja: Przechowywanie i usuwanie

**Ustalenia narzędzia (fakty)**

- E-004 (narzędzie): Plan przechowywania ma 3 reguły: potwierdzonych przez osobę 0, przykładowych (niepotwierdzonych) 3.
  - źródło: retencja/reguly.yaml; ustalono: 2026-06-01; wersja: reguły przechowywania; rola: inspektor ochrony danych
  - zakres sprawdzenia: Reguły zapisane w pliku. Narzędzie nie ocenia, czy okresy są zgodne z prawem; potwierdza je osoba po sprawdzeniu źródła.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Nie wszystkie reguły są potwierdzone przez osobę. Przykładowe okresy nie są dowodem.
  - plik w pakiecie: dowody/E-004-reguly.yaml
- E-005 (narzędzie): Konfiguracja usuwania obejmuje bazę (postgres) oraz 2 systemy zewnętrzne: payu, przelewy24. Tabele z zapisanym powodem zatrzymania: orders, invoices. Zatwierdzeń przechowywania: 2.
  - źródło: stonekeep.connector.yaml; ustalono: 2026-06-01; wersja: konfiguracja konektorów; rola: zespół techniczny
  - zakres sprawdzenia: Systemy, do których Stonekeep może wysłać żądanie usunięcia. To nie jest pełny wykaz podmiotów przetwarzających ani umów powierzenia.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Lista nie dowodzi, że wszyscy podprocesorzy są ujęci, ani że umowy powierzenia są podpisane.

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: Plan usuwania istnieje i działa w środowisku testowym; okresy czekają na potwierdzenie.
- Powód statusu „wymaga przeglądu”: dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie; dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie

### 8. Czy po upływie okresu dane są usuwane lub anonimizowane i czy to dokumentujecie?

Sekcja: Przechowywanie i usuwanie

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

### 9. Z jakich podmiotów przetwarzających (podprocesorów) korzystacie przy danych osobowych?

Sekcja: Podmioty przetwarzające

**Ustalenia narzędzia (fakty)**

- E-005 (narzędzie): Konfiguracja usuwania obejmuje bazę (postgres) oraz 2 systemy zewnętrzne: payu, przelewy24. Tabele z zapisanym powodem zatrzymania: orders, invoices. Zatwierdzeń przechowywania: 2.
  - źródło: stonekeep.connector.yaml; ustalono: 2026-06-01; wersja: konfiguracja konektorów; rola: zespół techniczny
  - zakres sprawdzenia: Systemy, do których Stonekeep może wysłać żądanie usunięcia. To nie jest pełny wykaz podmiotów przetwarzających ani umów powierzenia.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Lista nie dowodzi, że wszyscy podprocesorzy są ujęci, ani że umowy powierzenia są podpisane.

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: Płatności obsługują PayU i Przelewy24. Pełny wykaz podmiotów przetwarzających nie jest jeszcze zebrany.
- Powód statusu „wymaga przeglądu”: dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie

### 10. Czy macie podpisane umowy powierzenia ze wszystkimi podmiotami przetwarzającymi?

Sekcja: Podmioty przetwarzające

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak
- Uwagi: Umowy powierzenia do zebrania.

### 11. Czy dane są przekazywane poza Europejski Obszar Gospodarczy?

Sekcja: Podmioty przetwarzające

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

### 12. Kto ma dostęp do danych osobowych i jak ograniczacie uprawnienia do niezbędnych?

Sekcja: Kontrola dostępu

**Ustalenia narzędzia (fakty)**

- E-010 (narzędzie): Plik stonekeep.policy.yaml zapisuje cel i właściciela dla 6 z 8 pól mapy. Właściciele: zespół księgowości, zespół marketingu, zespół sklepu, zespół zamówień. Bez zapisanego celu lub właściciela: invoices.nabywca_nazwa, invoices.nabywca_nip.
  - źródło: stonekeep.policy.yaml; ustalono: 2026-12-17; wersja: polityka v1; rola: inspektor ochrony danych
  - zakres sprawdzenia: Cele i właściciele zapisani przez ludzi; narzędzie sprawdziło tylko kompletność wpisów względem mapy.
  - ważny do: 2027-06-15
  - ograniczenie: Część pól nie ma zapisanego celu lub właściciela.
  - plik w pakiecie: dowody/E-010-stonekeep.policy.yaml

**Decyzja człowieka**

- Status: częściowo
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-12-17
- Odpowiedź: Właściciele pól są zapisani; wykazu kont z uprawnieniami jeszcze nie ma.

### 13. Czy logowanie do systemów z danymi wymaga uwierzytelniania wieloskładnikowego?

Sekcja: Kontrola dostępu

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak
- Uwagi: Logowanie wieloskładnikowe zaplanowane na trzeci kwartał.

### 14. Czy osoby z dostępem mają upoważnienia do przetwarzania danych?

Sekcja: Kontrola dostępu

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

### 15. Czy wykonujecie kopie zapasowe baz z danymi osobowymi i jak często?

Sekcja: Kopie zapasowe

**Ustalenia narzędzia (fakty)**

- E-006 (człowiek): Procedura opisuje dobowe kopie szyfrowane i przechowywanie 30 dni.
  - źródło: ankieta/dowody/procedura-kopii-zapasowych.md; ustalono: 2026-06-01; wersja: 1.0; rola: administrator IT
  - zakres sprawdzenia: Opis wykonywania kopii zapasowych bazy sklepu
  - ważny do: 2027-06-30
  - plik w pakiecie: dowody/E-006-procedura-kopii-zapasowych.md

**Decyzja człowieka**

- Status: potwierdzone
- Rola odpowiedzialna: administrator IT
- Data decyzji: 2026-06-01
- Odpowiedź: Kopie bazy sklepu wykonywane są raz na dobę.

### 16. Czy odtwarzanie danych z kopii zapasowej było sprawdzane w ciągu ostatnich 12 miesięcy?

Sekcja: Kopie zapasowe

**Ustalenia narzędzia (fakty)**

- E-007 (człowiek): Protokół z próby odtworzenia z kopii zapasowej.
  - źródło: ankieta/dowody/protokol-odtworzenia-z-kopii.md; ustalono: 2026-06-01; wersja: protokół 2026-06; rola: administrator IT
  - zakres sprawdzenia: Próba odtworzenia bazy sklepu z kopii w środowisku testowym
  - ważny do: 2026-09-30 (NIE OBOWIĄZUJE: dowód E-007 wygasł 2026-09-30; trzeba sprawdzić go ponownie)
  - plik w pakiecie: dowody/E-007-protokol-odtworzenia-z-kopii.md

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: administrator IT
- Data decyzji: 2026-06-01
- Odpowiedź: Odtworzenie sprawdzono w czerwcu 2026 na środowisku testowym.
- Powód statusu „wymaga przeglądu”: dowód E-007 wygasł 2026-09-30; trzeba sprawdzić go ponownie

### 17. Czy macie procedurę reagowania na naruszenia ochrony danych, w tym zgłoszenie w ciągu 72 godzin?

Sekcja: Incydenty

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

### 18. Czy prowadzicie rejestr naruszeń ochrony danych?

Sekcja: Incydenty

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

### 19. Czy na żądanie potraficie usunąć dane jednej osoby ze wszystkich systemów i jak to dokumentujecie?

Sekcja: Prawa osób

**Ustalenia narzędzia (fakty)**

- E-004 (narzędzie): Plan przechowywania ma 3 reguły: potwierdzonych przez osobę 0, przykładowych (niepotwierdzonych) 3.
  - źródło: retencja/reguly.yaml; ustalono: 2026-06-01; wersja: reguły przechowywania; rola: inspektor ochrony danych
  - zakres sprawdzenia: Reguły zapisane w pliku. Narzędzie nie ocenia, czy okresy są zgodne z prawem; potwierdza je osoba po sprawdzeniu źródła.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Nie wszystkie reguły są potwierdzone przez osobę. Przykładowe okresy nie są dowodem.
  - plik w pakiecie: dowody/E-004-reguly.yaml
- E-005 (narzędzie): Konfiguracja usuwania obejmuje bazę (postgres) oraz 2 systemy zewnętrzne: payu, przelewy24. Tabele z zapisanym powodem zatrzymania: orders, invoices. Zatwierdzeń przechowywania: 2.
  - źródło: stonekeep.connector.yaml; ustalono: 2026-06-01; wersja: konfiguracja konektorów; rola: zespół techniczny
  - zakres sprawdzenia: Systemy, do których Stonekeep może wysłać żądanie usunięcia. To nie jest pełny wykaz podmiotów przetwarzających ani umów powierzenia.
  - ważny do: 2026-11-28 (NIE OBOWIĄZUJE: dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie)
  - ograniczenie: Lista nie dowodzi, że wszyscy podprocesorzy są ujęci, ani że umowy powierzenia są podpisane.

**Decyzja człowieka**

- Status: wymaga przeglądu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: Usunięcie jednej osoby jest zautomatyzowane w bazie i w PayU; krok w Przelewy24 jest ręczny.
- Powód statusu „wymaga przeglądu”: dowód E-004 wygasł 2026-11-28; trzeba sprawdzić go ponownie; dowód E-005 wygasł 2026-11-28; trzeba sprawdzić go ponownie

### 20. Czy dane są szyfrowane w transmisji i w spoczynku?

Sekcja: Szyfrowanie

**Ustalenia narzędzia (fakty)**

- Brak dołączonego dowodu.

**Decyzja człowieka**

- Status: brak dowodu
- Rola odpowiedzialna: inspektor ochrony danych
- Data decyzji: 2026-06-01
- Odpowiedź: brak

## Sprawdzenie integralności pakietu

Plik `MANIFEST.json` zawiera sumę SHA-256 każdego pliku. Sprawdzisz je lokalnie, bez internetu:

```
stonekeep ankieta weryfikuj <folder-lub-plik-zip>
```

Polecenie liczy sumy od nowa i wskazuje plik zmieniony, brakujący lub dodany. Sam manifest można podmienić razem z plikami, dlatego sumę manifestu, którą Stonekeep wypisał przy tworzeniu pakietu, zapisz poza pakietem (`--manifest-sha256`).

## Czego ten pakiet nie dowodzi

- Że odpowiedzi są zgodne z prawem. Stonekeep zbiera fakty i pilnuje terminów, ocenę wykonuje osoba.
- Że coś działa poza tym, co wskazuje dowód i jego zakres.
- Że nic się nie zmieniło po dacie ustalenia.
