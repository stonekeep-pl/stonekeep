# Plan przechowywania danych

`stonekeep retention plan` oblicza, które kolumny faktury, zamówienia i profilu marketingowego trzeba
zachować, które można usunąć, a o których musi zdecydować człowiek.

Polecenie czyta dwa pliki i wypisuje wynik. Niczego nie usuwa, nie łączy się z bazą, z KSeF ani
z programem do faktur. To nie jest porada prawna ani podatkowa.

```bash
stonekeep retention plan --rules reguly.yaml --facts fakty.yaml            # przegląd okresowy
stonekeep retention plan --rules reguly.yaml --facts fakty.yaml --request  # żądanie usunięcia (art. 17 RODO)
stonekeep retention plan --rules reguly.yaml --facts fakty.yaml --json
```

Kod wyjścia: `0`, gdy plan obliczono, `2`, gdy reguły są niekompletne albo pliku nie da się odczytać.

## Plik z regułami

Reguły należą do Ciebie. Stonekeep nie ma wbudowanych okresów i żadnego nie podpowiada. Poniższe
wartości są **wymyślone**, a `status: example` blokuje wykonanie planu, dopóki ktoś ich nie potwierdzi.

```yaml
version: 1
policyVersion: 2026.1-przyklad
rules:
  - id: FAKTURA-PODATKI
    group: invoice # invoice, order albo marketing_profile
    kind: obligation
    purpose: Przechowywanie dokumentu księgowego
    scope:
      table: invoices
      columns: [number, issued_on, buyer_name, buyer_address, amount] # zawsze wymienione
    appliesWhen:
      - { flag: invoice_in_ksef, is: false }
    start:
      pick: latest
      events:
        - event: tax_year_end_of_payment_deadline
          column: invoices.tax_due_on
          required: true
    period: { years: 99, endsAt: end_of_calendar_year } # przykład, nie przepis
    requiredLinks: [invoices.correction_of]
    source:
      title: Uzupełnij nazwę aktu i artykuł
      url: https://example.invalid/uzupelnij
      version: Uzupełnij wersję tekstu
      readOn: 2026-12-15
    confirmation: { status: example }
    reviewBy: 2027-06-30
    owner: główna księgowa # rola, nie nazwisko
noRuleNeeded:
  - { table: invoices, columns: [id], why: klucz techniczny }
```

Po sprawdzeniu wartości osoba odpowiedzialna wpisuje:
`confirmation: { status: confirmed, by: główna księgowa, on: 2026-12-15 }`.

Plik jest sprawdzany ściśle. Brak źródła, jego wersji, właściciela, daty przeglądu albo listy kolumn
oznacza odmowę. Tak samo nieznana nazwa pola i `*` zamiast kolumn.

| `kind`       | Znaczenie                                                       | Żądanie usunięcia    |
| ------------ | --------------------------------------------------------------- | -------------------- |
| `obligation` | Przepis wymaga tych kolumn bez zmian do końca okresu            | zachowuje dane       |
| `defense`    | Kolumny potrzebne do ustalenia, dochodzenia lub obrony roszczeń | zachowuje dane       |
| `contract`   | Kolumny potrzebne do wykonania umowy                            | decyduje człowiek    |
| `maximum`    | Tylko najdłuższy dopuszczalny czas, np. dla marketingu          | nie zachowuje danych |

**`noRuleNeeded` to zgoda na usunięcie.** Wpisujesz tam kolumny, które nie potrzebują reguły, np. klucze
techniczne. Jeśli wpiszesz wszystkie kolumny tabeli, plan nie porównuje liczby jej wierszy i o niej nie ostrzega,
a `stonekeep delete` **usunie wszystkie wiersze tej osoby** w tej tabeli. Nie wpisuj tak tabel z danymi, które mogą
być potrzebne.

**`dataHeldIn`: dane dokumentu w innej tabeli.** Gdy faktura nie ma własnej kopii nazwy nabywcy, a dane są tylko
w `customers`, dopisz do reguły `dataHeldIn: [{ table: customers, columns: [full_name, address] }]`.
Plan zablokuje wtedy wykonanie, jeśli usunięcie osoby skasowałoby albo zmieniło te kolumny. Działa dla
`obligation`, `defense` i `contract`. Plan sam nie wykryje takiej zależności.

**`priority`: dwie reguły `maximum` na tę samą kolumnę.** W jednej grupie działa tylko reguła z wyższą liczbą,
np. krótszy okres dla adresu e-mail. Równe liczby przy różnych okresach to sprzeczność i odmowa. Między grupami
`priority` nic nie rozstrzyga: kolumna zostaje, dopóki choć jedna grupa ma ważną regułę, do najpóźniejszej daty.
Reguł `obligation`, `defense` i `contract` nie da się tak uchylić.

Termin podatkowy liczy się od końca roku, w którym minął termin **płatności podatku**, a nie od daty
faktury. Jeśli dokument potwierdza kilka podatków, wpisz najpóźniejszy termin. Dlatego zdarzenie
`tax_year_end_of_payment_deadline` działa tylko z `endsAt: end_of_calendar_year`.

## Plik z faktami

Jeden plik opisuje rekordy jednej osoby. Zawiera daty, stany i identyfikatory techniczne. Nie wpisuj
imion, adresów ani NIP. Identyfikator rekordu może mieć tylko litery, cyfry, `-` i `_`.

```yaml
version: 1
records:
  - recordId: faktura-1001
    group: invoice
    table: invoices
    dates:
      tax_year_end_of_payment_deadline: { state: known, date: 2027-01-25 }
    holds:
      dispute: { state: none }
      claim: { state: closed, closedOn: 2026-11-30 }
      proceedings: { state: none }
      limitation_changed: { state: none }
      restriction_requested: { state: none }
    flags:
      invoice_in_ksef: no
    linkedDocuments: [] # sprawdzono, nie ma korekt
rowCounts: { invoices: 1, marketing_profiles: 0 }
```

Data ma jeden z trzech stanów: `known`, `not_occurred` (na pewno się nie wydarzyło) albo `unknown`.
Pusta kolumna w bazie nie dowodzi, że zdarzenia nie było. Czego nie wpiszesz, plan traktuje jako nieznane.

- `holds`: **każda** otwarta lub nieznana sprawa wstrzymuje usunięcie. Jeśli dla danej reguły nie ma
  znaczenia, wpisz w regule `holdsNotApplicable: [{ hold: claim, why: powód }]`.
- `limitation_changed`: gdy przedawnienie było zawieszone lub przerwane, obliczona data jest błędna. Po
  zakończeniu sprawy wpisz nowy koniec dla każdej reguły:
  `{ state: closed, closedOn: 2026-11-30, periodEnds: { FAKTURA-PODATKI: 2033-12-31 } }`. Bez tego decyduje
  człowiek.
- `linkedDocuments`: korekty tej faktury i faktura, którą koryguje. Pusta lista znaczy „sprawdzono, nie ma”.
  Bez listy plan nie pozwoli usunąć faktury. Każde powiązanie podaje tabelę i identyfikator, bo korekty mogą być
  w osobnej tabeli z tymi samymi numerami. Obie faktury muszą wskazywać siebie nawzajem:
  - faktura: `linkedDocuments: [{ table: corrections, recordId: "7", relation: corrected_by }]`
  - korekta: `linkedDocuments: [{ table: invoices, recordId: "3", relation: corrects }]`

  Decyduje człowiek, gdy faktura wskazuje samą siebie albo dokument, którego nie ma w faktach, gdy powiązanie
  jest tylko z jednej strony albo gdy baza łączy dwie tabele faktur kluczem obcym, a fakty tego nie podają.

- `rowCounts`: ile wierszy tej osoby jest w każdej tabeli, którą zmieni usunięcie osoby, także kaskadą. Nie
  podawaj tabel wpisanych w całości do `noRuleNeeded`, bo plan ich nie sprawdza. Policz wiersze tuż przed użyciem
  planu.
- `groups`: jeden wiersz może służyć kilku celom, np. konto w `users` do zamówień i do marketingu. Wpisz wtedy
  `groups: [order, marketing_profile]` zamiast `group`. Działają reguły wszystkich wymienionych grup i wygrywa
  najsurowsza. Jeśli tabela ma reguły grupy, której nie wymienisz, decyduje człowiek. Gdy ta grupa na pewno nie
  dotyczy rekordu, wpisz `groupsNotApplicable: [{ group: marketing_profile, why: powód }]`.
- Sprzeciw wobec marketingu albo wycofana zgoda w dowolnym rekordzie kończy marketing dla całej osoby. Nie
  zmienia to innych reguł `maximum`, chyba że mają `consentBased: true` albo takie zdarzenie w `endsEarlyOn`.

## Wyniki

| Wynik                             | Kiedy                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `wstrzymane`                      | Trwa spór, roszczenie lub postępowanie albo nie wiadomo, czy trwa             |
| `brak informacji, nic nie usuwaj` | Brakuje daty lub informacji. Dotyczy całego rekordu, nie tylko jednej kolumny |
| `zachowaj do …`                   | Działa co najmniej jedna podstawa. Ostatni dzień jeszcze się liczy            |
| `decyzja człowieka`               | Żadna reguła nie obejmuje kolumny albo reguły nie rozstrzygają                |
| `można usunąć`                    | Wszystkie podstawy wygasły                                                    |

Gdy jedna podstawa wygasła, a inna trwa, zostają tylko kolumny tej drugiej. To już nie jest pełna
faktura, a plan o tym ostrzega.

**Faktura z korektą.** Faktura pierwotna i wszystkie jej korekty są traktowane razem, choć każda ma własny
okres. Plan pozwala usunąć którąkolwiek z nich tylko wtedy, gdy wolno usunąć wszystkie i dla każdej wiadomo,
dlaczego skończył się obowiązek przechowywania. Dopóki jakakolwiek reguła zachowuje jedną z nich albo trwa
spór o jedną z nich, pozostałe też nie są usuwane:

- kolumny z listy `keepForLinkedDocument` zostają do końca tego okresu,
- o pozostałych decyduje człowiek. Jeśli ma zostać cała faktura, wpisz na listę wszystkie kolumny reguły.

Gdy jedna z tych faktur jest w KSeF, a inna nie, zawsze decyduje człowiek. Czy wystarczy zachować mniej,
zapytaj doradcę podatkowego.

## Kiedy plan blokuje wykonanie

- reguła ma wartości przykładowe albo minął termin jej przeglądu,
- nie sprawdzono schematu bazy i konfiguracji silnika,
- silnik zmieniłby coś, co plan zachowuje, np. nadpisałby powiązanie faktury,
- wiersze jednej tabeli mają różne wyniki: silnik nie usunie jednej faktury, zostawiając drugą,
- są nierozstrzygnięte zakresy w wierszach, których dotknie silnik albo kaskada w bazie (`ON DELETE CASCADE`),
- liczba wierszy osoby w bazie (`rowCounts`) nie zgadza się z faktami albo jej nie podano: silnik usuwa
  wszystkie wiersze osoby, także te spoza planu,
- nie ma niczego do usunięcia.

Polecenie działa na dwóch plikach i nie czyta bazy, dlatego plan z czymkolwiek do usunięcia zawsze kończy
się tu zakazem wykonania. Pełne porównanie z bazą i konfiguracją jest dostępne w bibliotece
(`calculateRetentionPlan` z `@stonekeep/core/retention`, pole `database`). `stonekeep delete` nie czyta tego planu: usuwa według
`stonekeep.connector.yaml`.

Plan jest ważny dla jednej wersji reguł, jednego zestawu faktów i liczby wierszy, jednego schematu bazy,
jednej konfiguracji i jednego dnia. Po każdej zmianie oblicz go od nowa. Zmianę treści reguł widać także wtedy, gdy ktoś zapomniał podnieść `policyVersion`.

## Czego plan nie wie

- **KSeF i program do faktur.** Plan wymienia te kopie do sprawdzenia, ale ich nie zmienia. Faktury
  z KSeF sprzedawca nie może usunąć.
- **Czy fakty dotyczą właściwej osoby.** Porównuje liczbę wierszy, ale nie sprawdza, czy identyfikatory
  i daty są prawdziwe.
- **Pominięta korekta w tej samej tabeli.** Plan nie czyta wartości kluczy. Jeśli obie faktury mają pustą
  listę `linkedDocuments`, plan nie zauważy, że jedna koryguje drugą. Polecenie wypisuje takie faktury jako
  „według podanych faktów bez korekt”.
- **Faktury z kluczem do własnej korekty.** Jeśli to faktura pierwotna przechowuje identyfikator korekty, plan
  nie odróżni braku korekty od pominiętej. Takie faktury zawsze ocenia człowiek.
- **Wyzwalacze, widoki i powiązania, których nie ma w bazie ani w konfiguracji.**
- **Zawieszenie lub przerwanie przedawnienia.** Zaznacz je w `limitation_changed`, system ich nie wykryje.
- **Poprawność podstawy prawnej.** Sprawdza, że reguła ma źródło i właściciela, a nie że mają rację.

## Odpowiedź dla osoby

Funkcja `renderErasureReplyPl` z `@stonekeep/core` tworzy szkic odpowiedzi na żądanie usunięcia. Podstawy
zostają w nim jako `[PODSTAWA DO POTWIERDZENIA: …]`, a usunięcie trzeba potwierdzić ręcznie, bo plan
niczego nie usuwa. Data z reguły przykładowej nie trafia do szkicu. Szkic uzupełnia i wysyła osoba odpowiedzialna.
