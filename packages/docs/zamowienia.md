# Kopie jednego zamówienia: sklep, Base.com, Allegro

`stonekeep zamowienia` pomaga ustalić, gdzie mogą leżeć kopie **jednego** zamówienia o podanym
numerze (np. gdy klient prosi o dostęp do danych lub usunięcie). Działa lokalnie, bez telemetrii,
**niczego nie zapisuje** i nie czyta zamówień hurtem. Wynik zawiera numery, stany i liczby, nigdy
imion, adresów, telefonów ani e-maili.

```bash
npx @stonekeep/cli zamowienia plan wejscie.json          # plan i uzgodnienie kopii
npx @stonekeep/cli zamowienia plan wejscie.json --json
npx @stonekeep/cli zamowienia karta 1001 --role "obsługa klienta"   # karta ręczna dla Base.com
```

Kod wyjścia 1 oznacza **stop** (obce konto sprzedawcy albo niepoprawny numer).

## Co z tego wynika

Każdy wiersz planu ma jeden z tych stanów:

| Stan                               | Co oznacza                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------- |
| znaleziono                         | dokładny numer na wskazanym koncie, powiązany z żądaniem                   |
| nie znaleziono                     | system odpowiedział, że takiego numeru nie ma                              |
| wymaga sprawdzenia przez człowieka | powiązanie jest niejednoznaczne albo odczyty są sprzeczne                  |
| do sprawdzenia                     | systemu nie odczytano, np. ma tylko kartę ręczną lub nie podano jego konta |

- **Konto jest częścią numeru.** Numer 1001 na dwóch kontach sklepu to dwa różne zamówienia. Każde konto ma
  własny wiersz, więc niedostępne konto nie chowa się za „znaleziono” innego.
- **Odwołanie bez konta** („sklep, 1001”) liczy się tylko wtedy, gdy system ma jedno zadeklarowane konto,
  a konto z żądania zostało odczytane. W innych przypadkach rozstrzyga człowiek.
- **Sprzeczne odczyty niczego nie dowodzą.** Jeśli to samo zamówienie wygląda różnie w dwóch odczytach i nie
  wiadomo, który jest nowszy, człowiek sprawdza wszystkie zamówienia z nim powiązane. Stonekeep nie zgaduje.
- **Liczba zamówień** jest dokładna albo jej nie ma. Połączone zamówienia nie są liczone podwójnie. Przy nieznanym
  koncie jest „co najmniej”, a przy sprzecznych odczytach „nie da się policzyć” (w JSON `distinctOrders: null`).
- **Żaden system nie znika z planu**, także ten, którego nie udało się odczytać.
- **Kopię łączy z zamówieniem tylko dokładny numer albo jawne powiązanie** (np. numer sklepu zapisany
  w Base). Zgodny adres e-mail, nawet zamaskowany, oraz ten sam identyfikator kupującego **nie łączą**
  zamówień. Adres `@allegromail.pl` koduje parę sprzedawca-kupujący i transakcję; Allegro zapowiada, że będzie
  unikalny dla zamówienia i oferty (zapowiedź na 2026 r., nie potwierdzony fakt), więc nie jest
  stałym identyfikatorem osoby.
- **Liczba osób to „nie ustalono”**, dopóki odpowiedzialna rola nie potwierdzi jej w żądaniu
  (`confirmation`). Kopie i zamówienia nigdy nie są sumowane do osób.
- **Brak wyniku nie dowodzi braku kopii.** Dotyczy to „nie znaleziono”, niedostępnej historii (lista
  zamówień Allegro obejmuje 12 miesięcy, dziennik zdarzeń 60 dni) i karty ręcznej.
- Zamówienie połączone przez kupującego w Allegro dostaje **nowy numer**, a poprzednie znikają
  z listy: zapisany wcześniej numer może przestać się odnajdywać.
- Zamówienia ze wspólną wysyłką, scalone lub podzielone są tylko wskazywane. Narzędzie nie czyta
  ich z własnej inicjatywy.
- Konto sprzedawcy spoza konfiguracji zatrzymuje przebieg i nic z tego zamówienia nie jest pokazywane.
- Prośba o zapis (`writes: true`) jest ignorowana i zgłaszana. Pole `writes` w wyniku to zawsze 0.

## Wejście

Plik JSON z sekcjami `request` (numer, system i konto źródłowe), `scope` (nasze konta i tryb dostępu
dla `shop`, `base`, `allegro`: `local`, `adapter`, `manual`, `none`), `manualCards`, `readings`
(odczyty z systemów) i opcjonalnie `recheck`. Przykłady, bez danych osobowych, są w `fixtures/orders/`.
Nieznane pola w odczytach są odrzucane i zgłaszane (`response-fields-ignored`).

## Allegro: odczyt jednego zamówienia

Adapter (`createAllegroOrderReader`) jest **domyślnie wyłączony** i oznaczony
„sprawdzone tylko na atrapie API”: wywołania testowano wyłącznie na atrapie, a atrapa nie pokazuje,
jak odpowiada prawdziwe API.

- Zakresy OAuth (potwierdzone w specyfikacji OpenAPI Allegro, odczyt 15.12.2026): `allegro:api:profile:read`
  dla `GET /me` i `allegro:api:orders:read` dla `GET /order/checkout-forms/{id}`.
- Odpowiedź zamówienia **nie zawiera pola sprzedawcy**, więc najpierw jest jedno `GET /me`: z odpowiedzi
  zostaje wyłącznie `id`, które porównujemy z oczekiwanym sprzedawcą. Inny sprzedawca, brak użytkownika
  w tokenie (403) albo nieznany kształt odpowiedzi zatrzymują przebieg **przed** odczytem zamówienia.
- Potem dokładnie jedno `GET /order/checkout-forms/{id}`. Dokładnie dwie ścieżki w kodzie; brak listy,
  dziennika zdarzeń i operacji zapisu (test czyta kod źródłowy).
- Transport i token (referencja do sekretu) są wstrzykiwane; wartość tokenu nie trafia do wyników ani
  komunikatów błędów. Numer musi być UUID, inaczej nie wysyłamy żadnego żądania.
- Z odpowiedzi zostają: numer, status, numery pozycji i płatności, znaczniki (gość, zamaskowany
  e-mail, faktura). Imiona, adresy, telefony i e-maile są odrzucane od razu.
- Odrębne wyniki: 401, 403, 404, 429, 5xx, nieoczekiwany status, nieznany kształt, obcy sprzedawca.
  Specyfikacja opisuje dla tego zasobu 200, 400, 401, 404, 406 i 422; 403 i 429 nie są opisane,
  ale obsługujemy je zachowawczo.
- Zakres `allegro:api:orders:read` jest szerszy niż jeden odczyt: pozwala odczytać też listę zamówień
  i dziennik zdarzeń. Ograniczenie do jednego zamówienia zapewnia kod adaptera, nie uprawnienie.
- Przy 404 sprawdź, czy kupujący nie połączył zakupów: wtedy zamówienie dostaje **nowy numer**,
  a stary przestaje się odnajdywać.
- Żądania nie podążają za przekierowaniami (token nie opuszcza oficjalnego hosta), mają limit czasu,
  a adres bazowy może być tylko oficjalnym hostem API (produkcja lub piaskownica).
- Zamówienie cudzego sprzedawcy może wyglądać jak 404: „nie znaleziono” to nie dowód, że kopii nie ma.

## Base.com: karta ręczna

Dla Base.com używamy karty (`zamowienia karta`), bo nie udowodniono, że token można ograniczyć do
odczytu (`getOrders` z `order_id` istnieje, ale zakres uprawnień tokenu nie jest opisany w dokumentacji).
Karta wskazuje źródło, odpowiedzialną rolę, co sprawdzić i gdzie. Karta bez roli jest niepełna.
Sprawdzenie archiwum jest krokiem obowiązkowym. Według polskiej pomocy Base
(<https://base.com/pl-PL/pomoc/wiedza/archiwum-zamowien/>) zamówienia starsze niż 3 miesiące
(w listopadzie i grudniu: 2) trafiają do archiwum automatycznie, usuwana jest historia zamówienia
(wiadomości i karta transakcji), a wyszukiwanie wymaga pełnej frazy: imienia i nazwiska, pełnego
e-maila, telefonu lub loginu. Numeru zamówienia artykuł nie wymienia. Że archiwum jest osobną bazą
z osobną wyszukiwarką, mówi FAQ Base (<https://base.com/pl-PL/pomoc/faq/zamowienia/>). Numer sklepu
(`shop_order_id`), numer zewnętrzny (`external_order_id`: według strony API „order number in the store” lub numer transakcji eBay, a filtr
`filter_external_order_id` podaje przykład „Allegro transaction number”) i numer w Base to różne pola.

Przy kilku kontach Base potrzebna jest osobna karta na każde konto (pole `accountId` karty; w CLI:
`zamowienia karta <numer> <konto> --role <rola>`).

Metod `deleteOrders` i `setOrderFields` nie używamy; skutki usunięcia w Base nie są udokumentowane.

## Granice

To pomoc w uporządkowaniu sprawy, nie ocena prawna. Czy i co usunąć lub zachować (np. faktury),
decyduje odpowiedzialna osoba. Allegro może być odrębnym administratorem danych; dokumentacja
techniczna tego nie rozstrzyga. Szczegóły i źródła: `research/order-flows.md`.
