# Teksty strony stonekeep.pl (zadanie 17, rola 1)

Teksty są gotowe do wklejenia do `packages/site/index.html`. Numery linii dotyczą pliku sprzed zmian.
Każdy blok ma status z kontraktu (`.git/stonekeep-master/site17.md`):

- `now`: działa w 0.9.0 (918be36, `@stonekeep/cli@0.9.0`). Dowód podany przy bloku.
- `next`: tylko w drzewie roboczym. Wolno wyłącznie w bloku z `<span class="soon">w następnej wersji</span>`, owiniętym w `<!--if:release.pending-->`, nigdy w wezwaniu „uruchom”.
- `console`: konsola (komercyjna), nie ma jej w tym repozytorium.
- `human`: robi człowiek. `out`: poza zakresem.

Wszystko, co dotyczy usług zewnętrznych, jest sprawdzone na atrapach API, nie na prawdziwych kontach dostawców. Tekst to mówi tam, gdzie ma to znaczenie.

## 0. Co zmieniamy w całości

Usunięte obietnice (każda z powodem):

| Było                                                                                                                    | Powód                                                                                                                                             | Jest                                                                           |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| „zatwierdzenie drugą parą oczu”, „Zatwierdza druga osoba”, „Zasada czterech oczu” (:245, :379, :569, :739, :1009, :964) | konsola porównuje klucze API, nie ludzi; w CLI `delete --apply` uruchamia jedna osoba                                                             | „konsola (komercyjna) odrzuca zatwierdzenie kluczem, którym utworzono wniosek” |
| Przelewy24 i dzienniki Auth0 wśród automatycznych usunięć (:252, :963)                                                  | P24 nie usuwa niczego, 0.9.0 sprawdza dostęp i zgłasza krok ręczny; Auth0 usuwa profil, nie logi i sesje                                          | tabela `modes`, wiersze P24 i Auth0                                            |
| „Faktury zostają, bo wymaga tego prawo” (:403)                                                                          | to reguła sklepu zapisana w konfiguracji, decyduje człowiek                                                                                       | „Faktury: decyzja człowieka”                                                   |
| „Wiadomość do klienta” wysyłana po usunięciu (:411)                                                                     | nie ma wysyłki w 0.9.0                                                                                                                            | usunięte                                                                       |
| „Projekt zgłoszenia do UODO gotowe” po 9 minutach, „Zawiadomienie osób w toku” (:465-469)                               | pomija ocenę ryzyka i decyzję człowieka; generatora zawiadomienia osób nie ma                                                                     | „Projekt do sprawdzenia”, „Decyzja człowieka”                                  |
| „Zegar rusza w chwili alarmu” (:448: 72 godz. od 09:12 = od alarmu)                                                     | termin biegnie od stwierdzenia naruszenia (art. 33 ust. 1)                                                                                        | w osi czasu osobny krok „Stwierdzono naruszenie”                               |
| „Na każde pytanie urzędu lub klienta masz dowód” (:265)                                                                 | nie do spełnienia                                                                                                                                 | „Co możesz pokazać”                                                            |
| „Skan i kontrola nie wykonują żadnych połączeń” bez dopowiedzenia, „Wszystko działa lokalnie”                           | `npx` pobiera pakiet z rejestru npm; `delete`/`breach`/`export` łączą się z bazą i usługami; `setup` bez `--offline` wysyła metadane do Anthropic | blok „Co dokąd wychodzi” (pkt 9)                                               |
| „w jednej transakcji, którą każdy błąd wycofuje” (:556, :738, :1008)                                                    | to dotyczy tylko PostgreSQL; wywołań do Stripe, Auth0 itd. nie cofniesz                                                                           | „Cofa się tylko baza”                                                          |
| „72 godziny na zgłoszenie wycieku”, „pilnuje 72 godzin po wycieku”, „Zostało do zgłoszenia”                             | termin dotyczy zgłoszenia, gdy jest wymagane, od stwierdzenia                                                                                     | pkt 3                                                                          |
| Zawiadomienie osób jako funkcja (:429)                                                                                  | brak w kodzie                                                                                                                                     | usunięte                                                                       |
| „Pulpit RODO”, „Moja firma”, „Dziennik audytu” jako część „platformy”                                                   | to konsola                                                                                                                                        | oznaczone „konsola (komercyjna)”                                               |
| „komentarze przy linii” w GitHub Action (:885)                                                                          | action daje adnotacje workflow i SARIF (po osobnym kroku)                                                                                         | „adnotacje w pull requestach”                                                  |
| „Wymaga drugiej osoby” w cenniku (:964)                                                                                 | j.w.                                                                                                                                              | zmienione                                                                      |
| „Skaner... niczego nigdzie nie wysyła” (:836)                                                                           | j.w.                                                                                                                                              | „Skan nie wysyła danych z projektu”                                            |

Linki do GitHub docs: tylko pliki istniejące w 918be36 (`not-covered.md`, `szybki-start.md`, `connectors.md`, `breach.md`, `ai.md`, `roadmap.md`). `integracje.md`, `zamowienia.md`, `flows.md`, `wznowienie.md` nie istnieją w 0.9.0: nie linkować poza blokiem `release.pending`.

## 1. Metadane

### 1.1 `<title>` (:7)

- Status: `now`.
- Było: `Stonekeep: RODO dla małych zespołów i programistów`
- Jest: `Stonekeep – zmiany w danych osobowych po każdym wdrożeniu`

### 1.2 `meta[name=description]` (:8-11)

- Status: `now`. Dowód: `stonekeep check` (`packages/cli/src/index.ts`, `printCheck`), `stonekeep dokumenty`.
- Było: „...skanuje kod..., obsługuje wnioski klientów, pilnuje 72 godzin po wycieku...”
- Jest: `Stonekeep porównuje schematy w kodzie z mapą danych osobowych i zatrzymuje build, gdy pojawi się nowe pole. Skan działa lokalnie, bez konta. Dokumenty RODO po polsku.`

### 1.3 Open Graph (:19-33)

- Status: `now`.
- `og:title`: `Stonekeep – zmiany w danych osobowych po każdym wdrożeniu`
- `og:description`: `Zobacz, co zmieniło się w danych klientów po ostatnim wdrożeniu. Skan lokalny, bez konta i telemetrii. Start: npx @stonekeep/cli init`
- `og:image:alt`: `Stonekeep: wynik polecenia check, nowe pole z danymi osobowymi zatrzymuje build.`
- Uwaga: `og.png` trzeba odświeżyć, jeśli pokazuje stare hasło (`render.mjs`, poza moim plikiem).
- `render.mjs:66` („pomaga zgłosić wyciek do UODO w 72 godziny”): zamienić na `liczy termin 72 godzin od stwierdzenia naruszenia`.

## 2. Pierwszy ekran

### 2.1 Pill (:101)

- Było: `Privacy engineering · open core`
- Jest: `Open source · Apache-2.0 · skan lokalny`

### 2.2 `h1` (:102)

- Status: `now` (obietnica opiera się na `stonekeep check`).
- Było: `Ochrona danych osobowych <em>jako kod.</em>`
- Jest: `Zobacz, co zmieniło się w danych klientów <em>po ostatnim wdrożeniu</em>`

### 2.3 `p.lede` (:103-107)

- Było: „...wykonuje wnioski RODO w bazie oraz połączonych usługach. Działa na Twojej infrastrukturze, więc żadne dane nie trafiają do nas.”
- Jest: `Stonekeep porównuje schematy w kodzie z mapą danych, którą trzymasz w repozytorium. Nowe pole z danymi osobowymi, którego nie ma w mapie, zatrzymuje build. Skan czyta nazwy pól i typy, nie wartości, i nie wysyła nic poza Twój komputer.`
- Uwaga dla koordynatora: w 0.9.0 „po ostatnim wdrożeniu” znaczy „względem mapy zatwierdzonej w repozytorium”. Porównanie z gałęzią bazową (`check --base`) jest `next`.

### 2.4 Przyciski (:108-111)

- Główny. Status: `now`. Było: `Uruchom za darmo` → `#start`. Jest: `Uruchom skan na swoim projekcie` → `#start`.
- Drugi. Status: `next` (strony `przyklad/` powstają z następną wersją). Było: `Zamów demo` → `#demo`. Jest: `Zobacz raport dla klienta` → `przyklad/`, z `<span class="soon">w następnej wersji</span>` obok przycisku (przycisk zostaje, bo to strona statyczna, a nie polecenie do uruchomienia). Jeśli `przyklad/` nie wejdzie do wydania: `Zamów demo` → `#demo`.
- Polecenie w `.cmd-hero`: bez zmian, `npx @stonekeep/cli init`. Przy pierwszym użyciu `npx` pobiera pakiet z rejestru npm.

### 2.5 `p.hero-note` (:116)

- Było: `Bez konta i bez serwera. Apache-2.0. Wymaga Node.js 20+.`
- Jest: `Bez konta i bez serwera. Wymaga Node.js 20 lub nowszego. Pierwsze uruchomienie pobiera pakiet z rejestru npm.`

### 2.6 `p.hero-proof` (nowy, pod przyciskami)

- Status: `now`. Dowód: `packages/cli/src/index.ts` `runCheck`, `printCheck`.
- Jest: `Co dokładnie porównujemy: pola w schematach (migracje SQL, Prisma, TypeORM, JSON Schema, OpenAPI) z plikiem stonekeep-datamap.json. Bez wpisu w mapie build kończy się kodem 1.`

### 2.7 Rysunek `figure.hero-shot` (:119-155)

- Status: `now`. Format odczytany ze źródła 0.9.0 (`printCheck`, `fieldRows`, `HELP`); nie uruchamiałem 0.9.0, bo w katalogu roboczym nie ma jej zbudowanych zależności bez instalacji. Ścieżka pliku i numer linii są przykładowe, reguła `date-of-birth` i kategoria `demographic` pochodzą z `packages/core/rules/default-rules.json` w 918be36.
- `aria-label`: `Przykład: wynik polecenia stonekeep check`
- `.shot-title`: `stonekeep check` · `.shot-tag`: `przykład`
- Zawartość (wstawić w `pre.code`, usunąć blok `.found`):

```
FAIL  Stonekeep check: 1 unmapped personal data field
  demographic  users.birth_date  db/migrations/014_profile.sql:7  (date-of-birth, 0.95)

To resolve, either:
  - run `stonekeep scan` and commit the updated stonekeep-datamap.json (reviewers then see the new PII in the diff), or
  - add an entry under "overrides" in stonekeep.config.json (set "category", or "ignore": true if it is not personal data).
```

- Pod rysunkiem (`p.shot-foot`): `Kod wyjścia 1. Komunikaty polecenia są po angielsku. Poprawiasz mapę albo zaznaczasz, że pole nie zawiera danych osobowych.`
- Bez „Znalezione dane osobowe 5” (tamten układ nie jest wynikiem `check`).

## 2a. Rozdział pierwszy (zastępuje 2.1 do 2.7, teksty zatwierdzone 2026-12-16)

Jedno słowo w całym rozdziale: mapa, wyjaśnione raz („w mapie, czyli w spisie danych osobowych”). Status przy każdym zdaniu, dowód w `site-claims.csv` i `site-claims-dowod-0.9.0.txt`.

- S130, `now`: Stonekeep czyta kod sklepu i pokazuje pola, których brakuje w mapie, czyli w spisie danych osobowych.
- S131, `now`: W kodzie przybyło jedno pole. W mapie nie przybyło nic.
- S132, `now`: Stonekeep czyta nazwy, nie dane.
- S133, `now`: Wie, że w kodzie jest kolumna „telefon”. Numerów nie widzi, bo kontrola nie łączy się ze sklepem ani z bazą.
- S134, `now`: To pole na numer PESEL. Stonekeep znalazł je w kodzie po nazwie. Jeśli włączysz kontrolę przed wydaniem, nowa wersja sklepu poczeka, aż ktoś wpisze je do mapy albo usunie.
- S135, `now`: Klient pyta o swoje dane. Są w czterech miejscach. (znacznik: Symulacja)
- S136, `now`: Program obsłuży tylko te usługi, które sam podłączysz.
- S137, `now`: Program kopiuje profil klienta i fakturę. Dane od dostawcy zbiera człowiek: pyta PayU i Przelewy24. (znacznik: Symulacja na atrapach usług)
- S138, `now`: Program usuwa profil z bazy sklepu i karty zapisane w PayU. Człowiek pisze do Przelewy24 i decyduje o fakturze, zamówieniach i BLIK-u.
- S139, `now`: Zostaje raport. Czyta go człowiek. Program poznaje pola po nazwach, więc wynik ktoś musi przejrzeć.
- S140, `next`: Wersja 0.9.0 pokazuje wynik w terminalu, czyli w oknie poleceń. Raport na jednej stronie będzie w następnej wersji.
- S141, `now`: Wiersze raportu: numer PESEL (brak w mapie), adres e-mail, imię i nazwisko, adres dostawy (w mapie)
- S142, `now`: Nowe pole bez wpisu w mapie nie przejdzie kontroli. (końcowy kadr, „Skaner i kontrola w CI”, opisy strony w meta i w JSON-LD)
- S143, `now`: Przeczytaj cały raport z tego przykładu. Albo sprawdź swój sklep: jedno polecenie pokaże pola, które wyglądają na dane osobowe, i niczego nie zmieni w projekcie.

Bez twierdzeń (nagłówki i przyciski): Gdzie trafiają dane? · Brak w mapie · Co zrobi program, a co człowiek? · Dostęp · Usunięcie · Pomiń animację · Zobacz przykładowy raport · Sprawdź swój projekt · Co dalej?

Opisy w nagłówku strony (zastępują 1.2 i opis z 1.3):

- `description`: `Stonekeep porównuje schematy w kodzie z mapą danych osobowych. Nowe pole bez wpisu w mapie nie przejdzie kontroli. Skan działa lokalnie, bez konta. Szkice dokumentów RODO po polsku.`
- `og:description`: `Nowe pole bez wpisu w mapie nie przejdzie kontroli. Skan lokalny, bez konta i telemetrii. Start: npx @stonekeep/cli init`
- `og:image:alt`: `Stonekeep: napis „Gdzie trafiają dane?”, obok kamień z otworem i jego cień na jasnej ścianie.`
- JSON-LD, opis programu (`render.mjs`, `test/inwentarz.json`): `Otwarte narzędzie wiersza poleceń: porównuje schematy w kodzie z mapą danych osobowych. Nowe pole bez wpisu w mapie nie przejdzie kontroli. Usuwa i eksportuje dane jednej osoby w PostgreSQL i przygotowuje szkice dokumentów RODO po polsku.`

Pod tabelą cen, nad nazwiskiem i adresem: `W sprawie ceny napisz do:`

Dwie drogi klienta stoją razem jako jedna płyta przełamana linią pęknięcia kamienia: pierwszy ekran, akt 7 (komputer), końcowy kadr, koniec przykładowego raportu (Pełny raport dla klienta · Sprawdź swój projekt), początek strony „Sprawdź swój projekt” (Zlecam to programiście · Robię to sam). Obok płyty nie ma innych odnośników; „Zobacz, jak to działa” i „Umów demo” są w nagłówku i w menu.

## 3. Trzy terminy (:158-180)

- `h2.sr`: `Terminy i kary w RODO` (bez zmian)
- Status: `now` (treść prawna, nie funkcja). Źródło: RODO art. 33 ust. 1, art. 12 ust. 3, art. 83 ust. 4 i 5, tekst na eur-lex.europa.eu. Treść do ponownego sprawdzenia przez człowieka odpowiedzialnego prawnie (`docs/stonekeep/breach-law.md`).
- Karta 1:
  - Było: `72 godziny` „na zgłoszenie wycieku do Prezesa UODO, licząc od jego stwierdzenia.”
  - Jest: `72 godziny` `Tyle masz na zgłoszenie naruszenia do UODO, jeśli zgłoszenie jest wymagane: bez zbędnej zwłoki i w miarę możliwości w 72 godziny od stwierdzenia naruszenia. Nie zgłaszasz, gdy ryzyko dla osób jest mało prawdopodobne.` · `art. 33 ust. 1 RODO`
- Karta 2:
  - Było: `1 miesiąc` „na odpowiedź osobie, która pyta...”
  - Jest: `1 miesiąc` `Tyle masz na odpowiedź osobie, która żąda dostępu do danych albo ich usunięcia, liczone od otrzymania żądania. W razie potrzeby można go przedłużyć, a osobę trzeba o tym poinformować.` · `art. 12 ust. 3 RODO`
- Karta 3 (bez straszenia, górne granice):
  - Było: `20 mln €` „albo 4% rocznego obrotu: górna granica kary za naruszenie praw osób.”
  - Jest: `20 mln €` `Górna granica kary za naruszenie praw osób: 20 mln € albo 4% rocznego obrotu, zależnie od tego, która kwota jest wyższa. Za brak wymaganego zgłoszenia naruszenia: 10 mln € albo 2%. Wysokość kary ustala UODO w każdej sprawie osobno.` · `art. 83 ust. 4 i 5 RODO`

## 4. Platforma (:184-297)

### 4.1 Nagłówek

- Było: `Jedna platforma. <em>Trzy warstwy kontroli.</em>`
- Jest: `Dziewięć narzędzi <em>w trzech grupach</em>`
- `p.sec-lede`, było :190-194. Jest: `Mapa danych leży w repozytorium, a każda zmiana przechodzi przez kontrolę. Przy narzędziach podajemy artykuł RODO, którego obowiązek pomagają wypełnić. Etykieta „konsola (komercyjna)” oznacza narzędzia spoza otwartego repozytorium.`

### 4.2 Grupa 1: `Znajdź` (było `Wykryj`)

`pillar-lede`: `Wiesz, jakie dane osobowe są w kodzie.`

1. Skaner i kontrola w CI. Status `now`. Dowód: `stonekeep scan`, `stonekeep check`, `packages/core/test/scanner.test.ts`.
   `Czyta migracje SQL, Prisma, TypeORM, JSON Schema i OpenAPI. Nowe pole z danymi osobowymi bez wpisu w mapie zatrzymuje build. Pola o neutralnych nazwach (notes, data, uwagi) pomija, bo klasyfikacja jest heurystyczna.`
2. Rejestr czynności `art. 30`. Było `Moja firma`. Status `now` (szablon) i `console` (kreator). Dowód: `stonekeep ropa --init`, `ropa`, `packages/core/test/ropa.test.ts`.
   `Polecenie ropa --init tworzy szablon z polami z mapy. Cele, podstawy prawne i okresy przechowywania wpisujesz Ty, a ropa składa z tego rejestr po polsku z listą luk. Kreator pytań jest w konsoli (komercyjnej).`
3. Porady `art. 24`. Było `Pulpit RODO` (konsola). Status `now`. Dowód: `stonekeep porady`.
   `Lista porad dla Twojego projektu z odwołaniem do artykułów RODO. To podpowiedzi, a nie ocena prawna.` Pulpit z wskaźnikiem postępu zostaje w cenniku jako element konsoli.

### 4.3 Grupa 2: `Wykonaj z kontrolą` (było `Wykonaj`)

`pillar-lede`: `Wnioski i naruszenia mają powtarzalny przebieg. Decyzje zostają po Twojej stronie.`

4. Wnioski osób `art. 12–22`. Status `now`, zatwierdzenie `console`. Dowód: `stonekeep export`, `delete` (domyślnie plan), `packages/cli/test/engine-cli.int.test.ts`.
   `Eksport, usunięcie i maskowanie danych osoby w PostgreSQL. Polecenie najpierw pokazuje plan, zmiany robi dopiero z flagą --apply. Zatwierdzenie przez inną osobę to funkcja konsoli (komercyjnej), która odrzuca zatwierdzenie tym samym kluczem, którym utworzono wniosek.`
5. Połączone usługi `art. 17`. Status `now`, tylko atrapy. Dowód: `packages/connectors/src/plugins/*.ts`, nagłówki wtyczek.
   `PostgreSQL: usunięcie lub maskowanie. Stripe: czyści imię, e-mail, telefon, adresy i metadane, ale klient zostaje w Stripe. PayU: usuwa zapisane karty. Mailchimp: usuwa subskrybenta. Auth0: usuwa profil. Przelewy24: sprawdza dostęp i przypomina o kroku ręcznym. Sprawdzone na atrapach API, nie na prawdziwych kontach.`
6. Naruszenia `art. 33–34`. Status `now`. Dowód: `stonekeep breach`, `packages/core/src/breach.ts`, `docs/breach.md`.
   `Liczy rekordy i osoby w wskazanych tabelach i przygotowuje projekt zgłoszenia z polami do uzupełnienia. Czy zgłaszać do UODO i czy zawiadomić osoby, decydujesz Ty.`

### 4.4 Grupa 3: `Zostaw ślad` (było `Udowodnij`)

`pillar-lede`: `Możesz pokazać, co zrobiono i kiedy.`

7. Dokumenty po polsku `m.in. art. 13`. Status `now`. Dowód: `stonekeep dokumenty`.
   `Projekty klauzuli informacyjnej, procedur, pism i list kontrolnych, uzupełnione danymi z mapy i rejestru. Przejrzyj je z prawnikiem lub inspektorem ochrony danych.`
8. Rejestr zgód `art. 7 ust. 1`. Status `now`. Dowód: `packages/core/src/consent/ledger.ts`, `stonekeep evidence`, `packages/core/test/consent.test.ts`.
   `Lokalny dziennik zgód w łańcuchu skrótów. Eksport dla jednej osoby da się zweryfikować bez dostępu do bazy. Identyfikator osoby jest zapisany jako pseudonim.`
9. Dziennik audytu `art. 5 ust. 2`. Status `console`.
   `Konsola (komercyjna) zapisuje wywołania API w łańcuchu skrótów i pozwala sprawdzić jego spójność.`

### 4.5 `who-for` (:288-295)

- Było: `Dla ludzi, którzy robią produkt, nie compliance`
- Jest: `Dla zespołów bez działu prawnego` z listą: `Jednoosobowy sklep` · `Studio z kilkoma programistami` · `Produkt SaaS`

## 5. Trzy sytuacje (:300-484)

- `h2`: było `Trzy sytuacje. <em>Na każdą jest gotowy przebieg.</em>` Jest: `Trzy sytuacje <em>z życia małego zespołu</em>`
- `sec-lede`: `Ekrany to przykłady z fikcyjnymi danymi.`

### 5.1 Sytuacja 1, nowe pole w kodzie (:312-367)

- Status `now`. Dowód jak w 2.7.
- `h3`: `Programista dodaje kolumnę z datą urodzenia.`
- Tekst: `Check porównuje schematy z mapą danych. Pole bez wpisu zatrzymuje build, więc nowa dana osobowa nie wchodzi na produkcję niezauważona.`
- `ul.ticks`: `Każde pole dostaje kategorię` · `Dane szczególnych kategorii są oznaczone osobno` · `Pole o neutralnej nazwie może zostać pominięte, dlatego mapę przeglądasz`
- Tabela `.map`: bez zmian. Stopka `shot-foot-bad`: `Build zatrzymany. Nowa kolumna z danymi osobowymi nie ma wpisu w mapie.`

### 5.2 Sytuacja 2, wniosek o usunięcie (:369-416)

- Status: plan i usunięcie w PostgreSQL `now`, pozostałe `human`.
- `flow-n`: było `Wniosek klienta`. Jest: `Wniosek osoby`
- `h3`: `Klient prosi o usunięcie danych.`
- Tekst: `Polecenie delete pokazuje plan: co zniknie z bazy i co zrobią połączone usługi. Zmiany wykona dopiero z flagą --apply. Kopię zapasową robisz przed.`
- `ul.ticks`: `Plan przed wykonaniem` · `Baza zmienia się w jednej transakcji i cofa się razem. Wywołań do usług zewnętrznych nie cofniesz` · `Kroków, których Stonekeep nie wykona, pilnujesz sam`
- Rysunek (`req`): zostaje, z poprawkami:
  - tytuł `Wniosek DSR-2026-014`, tag `przykład`;
  - `Plan usunięcia`: PostgreSQL `7 tabel · 31 pól`, Stripe `1 klient (dane wyczyszczone)`, Mailchimp `1 subskrybent`, PayU `2 zapisane karty`; `small`: zamiast „Faktury zostają, bo wymaga tego prawo”: `Faktury: decyzja człowieka, zgodnie z zasadami Twojego sklepu.`
  - `li.now`: było „Zatwierdzenie… Druga osoba potwierdza numerem wniosku.” Jest: `Decyzja` `Sprawdzasz plan i uruchamiasz polecenie z --apply.`
  - ostatni krok: było „Wiadomość do klienta i wpis w rejestrze.” Jest: `Wykonanie` `Raport z wyniku każdego kroku. Odpowiedź do osoby piszesz sam.`

### 5.3 Sytuacja 3, naruszenie (:418-481)

- Status: `now` (liczby, projekt, termin) i `console` (tarcza z odliczaniem).
- `h3`: było `Gdy dojdzie do wycieku, liczy się czas.` Jest: `Dochodzi do naruszenia ochrony danych.`
- Tekst: `Termin biegnie od stwierdzenia naruszenia. Jeśli zgłoszenie jest wymagane, składasz je bez zbędnej zwłoki, w miarę możliwości w 72 godziny. Stonekeep liczy rekordy i osoby w wskazanych tabelach i przygotowuje projekt do uzupełnienia.`
- `ul.ticks`: `Liczba rekordów i osób w wskazanych tabelach` · `Projekt zgłoszenia do organu nadzorczego` · `Decyzję o zgłoszeniu i o zawiadomieniu osób podejmujesz Ty`
- Rysunek: `shot-title`: `Naruszenie · art. 33 RODO`, tag `przykład, widok konsoli`.
  - `inc-label`: było `Zostało do zgłoszenia w UODO`. Jest: `Do upływu 72 godzin`
  - `inc-deadline`: było `Termin: 72 godz. od 09:12`. Jest: `72 godz. od stwierdzenia (10:05)`
  - `inc-time`: `71:42:00` zostaje (animowana tarcza to konsola; w CLI jest data końca terminu).
  - `ol.feed`:
    - `09:12` `Alarm` `Nietypowy eksport z tabeli users`
    - `10:05` `Stwierdzono` `Zespół uznaje, że doszło do naruszenia`
    - `10:12` `Zakres` `3 tabele, 12 480 rekordów (wszystkie w tych tabelach)`
    - `10:15` `Dane` `e-mail, telefon, PESEL`
    - `10:30` `Projekt` `Zgłoszenie do sprawdzenia i uzupełnienia`
    - `10:31` `Decyzja` `Człowiek ocenia ryzyko: zgłoszenie (art. 33) i zawiadomienie osób (art. 34)`
  - `inc-foot`: `Krok 5 z 6` · `Decyzja człowieka` (zmienić liczbę `<i>` w `inc-steps` na 6, pięć z klasą `on`).
- Uwaga: wynik `stonekeep breach` w 0.9.0 zawiera zdania „Wysokie ryzyko… Należy zgłosić” i `risk: low` bez kolumn (`docs/stonekeep/breach-law.md` §7). Dopóki to nie jest poprawione w kodzie, strona nie obiecuje oceny ryzyka.

## 6. Bezpieczeństwo (:487-611)

- `h2`: było `Zaprojektowane tak, <em>żeby nie trzeba było nam ufać.</em>` Jest: `Skan zostaje na Twoim komputerze`
- `sec-lede`: `Stonekeep nie ma własnej chmury z Twoimi danymi. CLI działa na Twoim komputerze lub w Twoim CI. Poniżej rozdzielamy, co zostaje lokalnie, a co łączy się z siecią.`
- Schemat `.arch` (:512-532): `aria-label`: `Schemat: CLI i CI działają w Twojej infrastrukturze, do Stonekeep nie trafiają dane ani telemetria`. Ostatni element: było `Silnik i konsola`/`plan, zatwierdzenie`/`Baza i usługi`. Jest: `Polecenia na bazie`/`plan, --apply` oraz `Baza i usługi`/`PostgreSQL oraz usługi, które skonfigurujesz`. `arch-out`: `0` `danych osobowych, kluczy i telemetrii wysyłanych do Stonekeep.`
- Kafelki `ul.controls` (osiem, zostają):
  1. `CLI` `Tylko schematy` `now`: bez zmian. Dowód: `packages/core/src/text.ts` (maskowanie literałów), `packages/core/test/reliability.test.ts`.
  2. `CLI` było `Zero ruchu sieciowego`. Jest `Skan lokalny`: `Skan i kontrola czytają pliki w projekcie i nie wysyłają ich nigdzie. Nie ma telemetrii ani konta. Pakiet pobiera npm z rejestru, a polecenia na bazie łączą się z bazą i usługami, które sam skonfigurujesz.` `now`.
  3. `CLI` `Domyślnie na sucho`: `Polecenia zmieniające dane pokazują plan. Wykonują się dopiero z flagą --apply. Plan też łączy się z bazą i czyta dane w usługach, które skonfigurowałeś.` `now`. Dowód: `engine-commands.ts`, `engine-cli.int.test.ts`.
  4. `CLI` `Cofa się tylko baza`: `Zmiany w PostgreSQL to jedna transakcja: błąd wycofuje całość. Wywołań do Stripe, PayU, Mailchimp i Auth0 nie da się cofnąć. Jeśli baza się wycofa, a usługa już usunęła dane, raport pokazuje stan częściowy.` `now`. Dowód: `packages/connectors/test/orchestrator.int.test.ts`.
  5. `CLI` `Rejestr zgód odporny na manipulację`: bez zmian. `now`.
  6. `Konsola` było `Zasada czterech oczu`. Jest `Zatwierdzenie w konsoli`: `Usunięcie rusza tylko ze stanu „czeka na zatwierdzenie”. Konsola odrzuca zatwierdzenie kluczem, którym utworzono wniosek (ustawienie można wyłączyć). Porównuje klucze, nie ludzi.` `console`. Dowód: `packages/docs/server.md`.
  7. `Konsola` `Dziennik audytu`: bez zmian. `console`.
  8. `Konsola` `Klucze z zakresami`: bez zmian. `console`.
  9. `Konsola` `Dane osoby poza adresem URL`: bez zmian. `console`.
- Linki (:600-609): `Dokumentacja techniczna` i `Czego Stonekeep nie robi` zostają (`not-covered.md` istnieje w 918be36).

## 7. AI (:614-690)

- `h2`: było `AI, które <em>nie widzi danych.</em>` Jest: `Asystent AI jest opcjonalny`
- `sec-lede`: `Asystent konfiguracji (stonekeep setup) proponuje reguły usuwania i maskowania. Bez flagi --offline wysyła metadane schematu do dostawcy modelu (w 0.9.0: Anthropic). Przed wysyłką zapytanie sprawdza bezpiecznik.`
- `ul.ticks`:
  - `Tylko metadane. Nazwy tabel, kolumn i typów. Bez wartości, treści plików i komentarzy.`
  - `Bezpiecznik. Zapytanie jest sprawdzane pod kątem e-maili, telefonów, numerów kart, IBAN-ów i kluczy API. Zablokowane zapytanie nie wykonuje połączenia. To wzorce, więc nazwisk i adresów bezpiecznik nie wychwyci.`
  - `Decyduje człowiek. Propozycja jest pokazana jako różnica względem pliku i zapisuje się po wpisaniu Y.`
  - `Tryb offline. stonekeep setup --offline używa reguł i nie łączy się z siecią. Jest słabszy niż model.`
  - `Serwer MCP tylko do odczytu.` (bez zmian, `now`)
- `p.small`: było „W trybie online asystent korzysta z modelu Claude firmy Anthropic. Jest opcjonalny...”. Jest: `Nazwy tabel i kolumn mogą zdradzać, jak jest zbudowany Twój system. Jeśli to problem, użyj --offline.`
- Rysunek `guard`: bez zmian. Statusy `now`. Dowód: `packages/ai/src/guard.ts`, `packages/ai/test/guard.test.ts:131`.

## 8. Zaufanie (:693-825)

- `h2`: było `Nie musisz wierzyć na słowo. <em>Możesz sprawdzić.</em>` Jest: `Co możesz sprawdzić sam`
- `sec-lede`: `Każde zdanie poniżej da się zweryfikować w kodzie, w dokumentacji albo w narzędziach przeglądarki.`
- Karty (sześć):
  1. `Kod jest otwarty`: `Skaner, kontrola w CI, generator dokumentów i silnik poleceń są na licencji Apache-2.0. Konsola dla zespołów jest komercyjna i nie jest częścią repozytorium.` `now`. Link bez zmian.
  2. `Skan nie wysyła Twoich danych`: było „Twoje dane nie trafiają do nas... Konsola dla zespołów stoi na Twojej infrastrukturze, nie naszej.” Jest: `Skaner czyta definicje tabel i schematy, nigdy wartości. Do Stonekeep nie trafiają dane, klucze ani telemetria. Połączenia wychodzą tylko do rejestru npm, do bazy i usług, które skonfigurujesz, oraz do dostawcy modelu, jeśli użyjesz asystenta bez --offline.` `now`. Link `Sprawdź: co dokładnie czyta skaner`.
  3. `Nic nie znika przez pomyłkę`: `Polecenia zmieniające dane domyślnie pokazują plan. Usuwają dopiero z flagą --apply. Baza wycofuje się razem, usług zewnętrznych nie da się cofnąć, więc przed --apply zrób kopię.` Link `#faq`.
  4. `Mówimy wprost, czego nie robimy`: bez zmian poza dodaniem: `Przelewy24 i faktury wymagają kroku człowieka.` `now`.
  5. `Ta strona też Cię nie śledzi`: bez zmian.
  6. `Wiesz, z kim rozmawiasz`: bez zmian.

## 9. Co dokąd wychodzi (nowy blok, najlepiej wewnątrz `#start` pod krokami albo w `#bezpieczenstwo` pod `.controls`)

- Status: `now`. Dowód: `docs/stonekeep/claims.csv` C01, C03, C04, C13; `action.yml:47`.
- `h3`: `Co zostaje na komputerze, a co wychodzi`
- Lista (`ul` z czterema pozycjami, każda: `b` + zdanie):
  - `Skan i check.` `Czytają pliki w projekcie. Niczego nie wysyłają.`
  - `Instalacja.` `npx i GitHub Action pobierają pakiet @stonekeep/cli z rejestru npm. Akcja pobiera najnowszą wersję pakietu.`
  - `Asystent AI (opcjonalny).` `Metadane schematu idą do dostawcy modelu, którego użyjesz (w 0.9.0: Anthropic). Flaga --offline wyłącza połączenie.`
  - `Usługi, które skonfigurujesz.` `Plan usunięcia też czyta dane w Stripe i Auth0. Zmiany robi dopiero --apply.`
- Drugi akapit: `Ręcznie: wniosek do Przelewy24, tokeny BLIK w PayU, faktury i metody płatności w Stripe, decyzja o zgłoszeniu naruszenia. Rollback: tylko jedna transakcja PostgreSQL, nigdy wywołania do usług.`

## 10. Start za darmo (:828-935)

- `h2`: było `Pięć minut. <em>Bez konta i bez serwera.</em>` Jest: `Start bez konta <em>i bez serwera</em>`
- `sec-lede`: było :833-837. Jest: `Skaner, kontrola w CI i dokumenty po polsku są darmowe i open source (Apache-2.0). Skan działa lokalnie i czyta definicje tabel, nie wartości. Pakiet pobierasz z rejestru npm.`
- Krok 1 `Zmapuj dane w projekcie` `now`: bez zmian. Krok 2 `Dostań porady i dokumenty` `now`: `Polecenie porady podaje porady z odwołaniem do artykułów RODO. Polecenie dokumenty zapisuje w katalogu rodo projekty klauzuli informacyjnej, procedur, pism i list kontrolnych.` Krok 3 `Pilnuj w każdym pull requeście` `now`: `Nowa kolumna z danymi osobowymi bez wpisu w mapie zatrzymuje build. Działa w GitHub Actions i GitLab CI.`
- GitHub Action (:880-899), `now`. Było: „komentarze przy linii... Działa na runnerze, czyta tylko schematy.” Jest: `Gotowa akcja z GitHub Marketplace: adnotacje przy linii z nowym polem i raport SARIF w zakładce Security (po kroku upload-sarif, jak niżej). Działa na runnerze GitHub, czyta tylko schematy i pobiera pakiet z rejestru npm.` Kod YAML bez zmian.
- Wiersz linków: bez zmian.
- Blok `next` (`<!--if:release.pending--> … <!--/if:release.pending-->`, z `<span class="soon">w następnej wersji</span>`), pod krokami:
  - `h3`: `Co dojdzie`
  - `Porównanie z gałęzią bazową (check --base), raport dla klienta, status wniosku (request-status) i opis przepływu usuwania. Strony przykładowe „Sklep Wisła” powstały z następną wersją.` Bez poleceń do skopiowania.

## 11. Tabela „Automatycznie / Z udziałem człowieka / Poza zakresem”

Miejsce: nowa sekcja po `#jak` albo wewnątrz `#funkcje`. Id `#zakres`, `h2`: `Kto co robi`. `sec-lede`: `Co Stonekeep robi sam, co zostaje dla człowieka i czego nie obejmuje. Dotyczy wersji 0.9.0. Usługi zewnętrzne sprawdzono na atrapach API, nie na prawdziwych kontach.`

Kolumny: `Automatycznie` (`td.modes-auto`), `Z udziałem człowieka` (`td.modes-human`), `Poza zakresem` (`td.modes-out`). Każde `td` ma `data-label` równe nazwie kolumny.

| Sytuacja (`th[scope=row]`) | Automatycznie                                                                                      | Z udziałem człowieka                                                                   | Poza zakresem                                                  | Status                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------- |
| Nowe pole w kodzie         | `check` porównuje schematy z mapą i zatrzymuje build                                               | Decydujesz, czy to dane osobowe, i zatwierdzasz wpis w mapie                           | Pola o neutralnych nazwach (notes, data), logi i kod aplikacji | `now`: `check`, `core/test/scanner.test.ts`                |
| Rejestr czynności          | Szablon z mapy (`ropa --init`) i rejestr po polsku z listą luk (`ropa`)                            | Cele, podstawy prawne, okresy przechowywania                                           | Ocena, czy rejestr jest zgodny z prawem                        | `now`: `ropa-commands.ts`, `ropa.test.ts`                  |
| Baza PostgreSQL            | Plan, eksport, usunięcie i maskowanie z `--apply`, w jednej transakcji                             | Kopia zapasowa przed `--apply`, tabele z obowiązkiem przechowywania                    | Inne bazy niż PostgreSQL                                       | `now`: `engine-cli.int.test.ts`                            |
| Stripe                     | Czyszczenie imienia, e-maila, telefonu, adresów i metadanych klienta; odłączenie metod płatności   | Faktury i obiekt klienta zostają w Stripe: decyzja, co z nimi zrobić                   | Historia płatności po stronie Stripe                           | `now`: `plugins/stripe.ts`, atrapa                         |
| PayU                       | Usunięcie zapisanych kart (tokeny kartowe)                                                         | Tokeny BLIK i zamówienia                                                               | Zamówienia i płatności w PayU                                  | `now`: `plugins/payu.ts`, atrapa                           |
| Przelewy24                 | Sprawdzenie dostępu do API                                                                         | Wniosek do Przelewy24 wysyłasz Ty; Stonekeep nie zna liczby transakcji                 | Usunięcie transakcji i aliasów BLIK                            | `now`: `plugins/przelewy24.ts` (`erase` zwraca „skipped”)  |
| Mailchimp                  | Trwałe usunięcie subskrybenta z wskazanych list                                                    | Sprawdzenie wyniku (pewność daje dopiero kolejne uruchomienie)                         | Eksport danych i archiwa po stronie Mailchimp                  | `now`: `plugins/mailchimp.ts`, atrapa                      |
| Auth0                      | Usunięcie profilu użytkownika                                                                      | Sesje, dzienniki zdarzeń: sprawdzasz w panelu Auth0                                    | Usunięcie dzienników i sesji                                   | `now`: `plugins/auth0.ts`, atrapa                          |
| Faktury i kopie zapasowe   | nic                                                                                                | Decydujesz, co przechowywać i jak długo; kopie zapasowe czyścisz lub oznaczasz sam     | Obsługa faktur w systemie księgowym, backupy poza bazą         | `human` / `out`: `not-covered.md`                          |
| Wyciek                     | Liczba rekordów i osób w wskazanych tabelach, termin 72 godzin od stwierdzenia, projekt zgłoszenia | Ocena ryzyka, decyzja o zgłoszeniu do UODO i o zawiadomieniu osób, wysłanie zgłoszenia | Wysyłka do UODO, gotowe zawiadomienie osób                     | `now` i `human`: `engine-cli.int.test.ts:125`, `breach.md` |

Komórki wiersza „Faktury i kopie zapasowe” w kolumnie `Automatycznie`: `Nic`. Stopka tabeli: `Konsola (komercyjna) dodaje zatwierdzenie wniosku drugim kluczem i dziennik audytu. Nie ma ich w otwartym CLI.`

Wiersze do usunięcia, gdy zabraknie miejsca (mobilny układ): Mailchimp i Auth0 można połączyć w jeden wiersz „Mailchimp i Auth0”.

## 12. Przykład niezamkniętego wniosku `figure.open-req`

- Miejsce: nowy `figure.shot.open-req` w sekcji `#zakres` pod tabelą albo w `#jak` jako czwarta sytuacja.
- Status: `next` (polecenia `request-status` i `--require-closable` są tylko w drzewie roboczym). Całość w `<!--if:release.pending-->`, z `<span class="soon">w następnej wersji</span>` przy nagłówku. Wariant `ifnot` (po wydaniu) opisać po opublikowaniu, nie wcześniej. Dowód: `packages/cli/src/index.ts` (`request-status`, `--require-closable`, kod wyjścia 4), `packages/cli/src/request-status-command.ts`.
- `h3`: `Wniosek, którego nie da się zamknąć`
- Wstęp: `Usunięcie z bazy się udało. Wniosek nadal jest otwarty, bo Przelewy24 czeka na człowieka.`
- `aria-label`: `Przykład: otwarty wniosek o usunięcie danych`; `shot-title`: `Wniosek DSR-2026-014`; tag: `przykład`.
- `ol.open-steps`:
  - `li.is-done` `PostgreSQL` `Dane osoby usunięte w jednej transakcji.`
  - `li.is-done` `Stripe` `Dane klienta wyczyszczone. Obiekt klienta zostaje w Stripe.`
  - `li.is-done` `Mailchimp` `Subskrybent usunięty.`
  - `li.is-open` `Przelewy24` `Czeka na człowieka. Wniosek do Przelewy24 wysyłasz Ty, bo Stonekeep nie zna liczby transakcji i niczego tam nie usuwa.`
  - `li.is-open` `Faktury` `Czeka na decyzję. Zapisz podstawę przechowywania.`
- `p.open-req-foot`: `Wniosek pozostaje otwarty. Z flagą --require-closable polecenie kończy się kodem 4, więc CI nie uzna go za załatwiony. Termin odpowiedzi osobie: jeden miesiąc od żądania (art. 12 ust. 3 RODO).`
- Dopisek pod figurą: `Atrapa API, nie prawdziwy dostawca. Przykład na danych fikcyjnych.`

## 13. Cennik (:938-972)

- `h2`: było `Płacisz za wygodę, <em>nie za prawo do zgodności.</em>` Jest: `Cennik`
- Plan `Open source`, `0 zł` `na zawsze`:
  - `Skaner kodu i mapa danych osobowych`
  - `Kontrola w CI, adnotacje w pull requestach, SARIF`
  - `Porady i dokumenty po polsku`
  - `Eksport, usunięcie i maskowanie danych osoby w PostgreSQL`
  - `Połączenia ze Stripe, PayU, Przelewy24, Mailchimp i Auth0 (przelewy24: krok ręczny)`
  - `Rejestr czynności (art. 30) i projekt zgłoszenia naruszenia (art. 33)`
  - `Licencja Apache-2.0, bez telemetrii`
  - Przycisk: `Uruchom skan` → `#start`.
- Plan `Dla zespołów`, `Wycena` `po krótkiej rozmowie` (`console`):
  - `Konsola i API na Twojej infrastrukturze (licencja komercyjna)`
  - `Pulpit RODO i kreator rejestru czynności`
  - `Zatwierdzanie wniosków innym kluczem niż ten, który je utworzył`
  - `Dziennik audytu i rejestr zgód z eksportem dowodu`
  - `Pomoc przy konfiguracji połączeń i pierwszym wniosku`
  - Przycisk: `Zamów demo` → `#demo`.
- Uwaga: „Pomoc przy pierwszym wniosku lub incydencie” jest obietnicą usługi. Usunąć, jeśli właściciel nie może jej dotrzymać.

## 14. FAQ (:975-1055), wszystkie pytania

1. `Czy Stonekeep gwarantuje zgodność z RODO?` (`now`)
   `Nie. Stonekeep pomaga wypełniać obowiązki: znajduje dane osobowe w schematach, liczy rekordy przy naruszeniu, przygotowuje projekty dokumentów. Klasyfikacja pól jest heurystyczna i wymaga przeglądu. Narzędzie nie zastępuje porady prawnej ani inspektora ochrony danych.`
2. `Czy moje dane trafiają do Stonekeep?` (`now`)
   `Nie. Skan czyta definicje tabel i schematy, nigdy wartości, i nic nie wysyła. Nie ma telemetrii. Połączenia wychodzą tylko tam, gdzie je skonfigurujesz: do rejestru npm przy instalacji, do bazy i usług przy poleceniach na danych, do dostawcy modelu przy asystencie bez --offline.`
3. `Czy Stonekeep może coś usunąć przez pomyłkę?` (`now`)
   `Polecenia zmieniające dane pokazują plan. Wykonują się dopiero z flagą --apply. Zmiany w PostgreSQL to jedna transakcja i błąd cofa całość. Wywołań do Stripe, PayU, Mailchimp i Auth0 nie cofniesz. Zrób kopię zapasową przed --apply.`
4. `Jakie technologie obsługuje?` (`now`)
   `Skaner: migracje SQL, Prisma, TypeORM, JSON Schema i OpenAPI. Eksport, usunięcie i maskowanie: PostgreSQL. Usługi: Stripe, PayU, Przelewy24, Mailchimp i Auth0, każda w innym zakresie (tabela „Kto co robi”). Rozpoznaje też polskie nazwy pól, takie jak pesel, nip, imie i nazwisko.`
5. `Co z danymi, które trzeba przechowywać, na przykład fakturami?` (`now` + `human`)
   `W konfiguracji zaznaczasz tabele z obowiązkiem przechowywania. Przy usuwaniu takie wiersze zostają, odłączone od osoby, a wskazane pola są anonimizowane (art. 17 ust. 3 RODO). To Ty decydujesz, które dane musisz zachować i jak długo. Faktury w Stripe Stonekeep nie zmienia.`
6. `Co z Przelewy24 i PayU?` (nowe, `now`)
   `Przelewy24 nie udostępnia usuwania transakcji, więc Stonekeep sprawdza dostęp i zgłasza krok ręczny: wniosek wysyłasz sam. W PayU usuwa zapisane karty. Tokenów BLIK i zamówień nie rusza. Oba połączenia sprawdzono na atrapach API.`
7. `Czy to zastępuje inspektora ochrony danych (IOD)?` (`now`)
   `Nie. Jeśli masz IOD, dostaje aktualną mapę danych i projekty dokumentów. Jeśli nie musisz go mieć, dostajesz podpowiedzi, ale decyzje prawne zostają po Twojej stronie.`
8. `Czy mogę cofnąć usunięcie?` (nowe, `now`)
   `Baza: jeśli któryś krok w transakcji się nie uda, nic się nie zmienia. Po udanym zatwierdzeniu odzyskasz dane tylko z własnej kopii zapasowej. Usługi zewnętrzne: nie cofniesz.`
9. `Ile to kosztuje?` (`now`)
   `Skaner, kontrola w CI, porady, dokumenty i polecenia na bazie są darmowe i open source. Konsola, połączenia skonfigurowane za Ciebie i wsparcie dla zespołu mają wycenę po krótkiej rozmowie.`

Uwaga: JSON-LD (`<!--jsonld-->`, `render.mjs`) musi powtarzać pytania i odpowiedzi 1:1. Zmiana treści FAQ wymaga zmiany generatora.

## 15. Zamówienie demo (:1058-1169)

Bez zmian w formularzu, zgodzie i endpoincie. Zmienić tylko: `sec-lede` było „20 minut rozmowy o Twoim projekcie. Skanujemy repozytorium na żywo i zostawiamy listę porad.” Jest: `20 minut rozmowy o Twoim projekcie. Uruchamiamy skan i zostawiamy listę porad.` Formularza nie wysyłać w testach.

## 16. Stopka (:1172-1204)

- `foot-note`: było „Stonekeep pomaga wypełniać obowiązki RODO, ale nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej. Bez plików cookie. © 2026”.
- Jest: `Stonekeep pomaga wypełniać obowiązki RODO. Nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej. Strona nie używa plików cookie. © 2026`

## 17. Nierozstrzygnięte

1. Wynik `stonekeep check` 0.9.0 odczytany ze źródła, nie uruchomiony (brak instalacji zależności w katalogu roboczym 0.9.0). Warto jednorazowo uruchomić na przykładowym repozytorium przed publikacją i porównać z 2.7.
2. „po ostatnim wdrożeniu” w 0.9.0 oznacza „względem zatwierdzonej mapy”, bo `--base` jest `next`. Hero-proof to mówi wprost.
3. Teksty prawne w pkt 3 (art. 33 ust. 1, art. 12 ust. 3, art. 83 ust. 4–5) odpowiadają RODO, ale sprawdzenie z eur-lex i decyzję o brzmieniu podejmuje odpowiedzialny człowiek.
4. Czy `przyklad/` pozostaje drugim CTA, jeśli nie wejdzie do wydania: wtedy `Zamów demo`.
5. Wynik `breach` 0.9.0 zawiera kategoryczne zdania o ryzyku (`breach-law.md` §7). Strona nie obiecuje oceny ryzyka, ale kod powinien to naprawić.
6. Zdania „Pomoc przy pierwszym wniosku lub incydencie” i „Skan repozytorium na żywo” to obietnice usługi właściciela, nie funkcji.

## 18. Dolna strona: „Trzy polecenia”, „Co robi”, „Kto co robi”, naruszenie, granica (2026-12-16)

Teksty pochodzą z nagrania wersji 0.9.0 na wymyślonym sklepie (`dol/dane/nagranie.json`) i z zatwierdzonych zdań strony. Status wszystkich: `now`. Pełna lista nowych zdań z dowodem i stroną (home / sprawdz-projekt): `dol/dane/nowe-teksty.csv`.

- **Kto co robi:** osiem spraw, trzy poziomy dosłownie ze zdań tabeli (nagłówki: Automatycznie, Z udziałem człowieka, Poza zakresem). Bez łączników między poziomami i bez odznak dowodu.
- **Trzy polecenia (home):** tylko `init`, `porady`, `check`. Dla wybranego: linie Czyta / Zapisuje / Nigdy, trzy krótkie linie pod każdym krokiem; domyślnie wybrane `check`; skrót nagrania na płycie (do 15 linii, podpis „Skrót wyjścia polecenia …”), bez objaśnień i bez projektu przykładowego (te są na sprawdz-projekt.html).
- **Co robi:** jedna linia na etap dla wybranego pola: wiersz z wyjścia (Znajdź), pierwsze „Zostaje” (Wykonaj: „Przed prawdziwym usunięciem zrób kopię zapasową.” albo o zamówieniu), „W 0.9.0 ślad po usunięciu osoby to tylko wyjście w terminalu. Zapisz je sam.” (Zostaw ślad).
- **Naruszenie:** prawa kolumna „Ze szkicu zgłoszenia” tylko przy dwóch zdarzeniach: „Przybliżona liczba osób, których dane dotyczą: 4160” (zakres) i „Wysokie ryzyko. Naruszenie obejmuje kategorie danych, które zwykle powodują wysokie ryzyko dla osób fizycznych.” (szkic). Dla „stwierdzone” termin jest w szkicu tylko jako data ISO, dla „decyzja” to szablon rejestru: bez kolumny.
- **Co zostaje u Ciebie:** wstęgi (kierunek, dane, cel): instalacja przychodzi z rejestru npm; baza: zapytania SQL do Twojej bazy, dane jednej osoby do Twojego komputera, polecenia usunięcia z `--apply`; asystent AI wychodzi; skan i `--offline` bez wstęg. Bez zdań „Lokalna kontrola…” i „Dowód: zapis straży sieci…”.
- **sprawdz-projekt.html:** referencja: wszystkie polecenia i scenariusze, projekt wymyślony i skrypt odtworzenia. Podpis: „nagranie prawdziwego uruchomienia na wymyślonym projekcie, nie terminal na żywo”.
- **Ślady wyborów:** bez nagłówka i listy; tylko rysy w zagłębieniu (atrybuty `data-slady`, `data-slad-stan`).
- **Przycisk Kopiuj:** jedno polecenie bez numeru wersji; wersja przypięta tylko na `sprawdz-projekt.html`.

## 19. Przegląd czytelności i telefonu (2026-12-23)

Zdania nowe albo przeniesione; dowody w `site-claims.csv` (S156 i dalej). Zdania zatwierdzone wcześniej stoją słowo w słowo.

- **raport-przykladowy.html, pierwszy przykład (nowy na górze):** `Przykładowy raport z kontroli, na wymyślonym projekcie`; `Jedno pole bez wpisu w mapie`, `Tak wygląda porównanie schematu z kodu z mapą danych.` (oba ze strony głównej, sekcja raportu); `Wersja 0.9.0 pokazuje wynik w terminalu, czyli w oknie poleceń.` (S140, bez drugiego zdania). Wiersze i wyjście programu pochodzą z danych sekcji raportu.
- **raport-przykladowy.html, przedział:** `Drugi przykład: wniosek o usunięcie danych`. „w następnej wersji” stoi tylko pod nim.
- **raport-przykladowy.html, tytuł i opis w wyszukiwarce:** `Przykładowy raport: jedno pole bez wpisu w mapie`; `Przykład do nauki na wymyślonym projekcie: kontrola znalazła pole bez wpisu w mapie danych. Drugi przykład: wniosek o usunięcie danych, który czeka na decyzje ludzi.`
- **raport-przykladowy.html, zadania:** `Wszystkie 9 zadań jest w tych czterech wierszach.` (było „9 zadania są”).
- **sprawdz-projekt.html, Zlecam to programiście:** przycisk `Wyślij programiście` (tylko gdy przeglądarka ma systemowe udostępnianie), obok `Kopiuj tekst`; oba nad listem.
- **Menu na telefonie:** na początku `Przykładowy raport` i `Sprawdź swój projekt`, jak na pozostałych stronach; otwarte menu ma napis `Zamknij`.
- **Zobacz Stonekeep na swoim projekcie:** `20 minut rozmowy. Uruchamiamy skan na Twoim repozytorium, u Ciebie na ekranie, i zostawiamy listę porad.` przeniesione spod formularza pod nagłówek.
- **Trzy polecenia, bez konta:** nowe zdanie z odsyłaczem do `sprawdz-projekt.html#sam`, nad pierwszym poleceniem: `Najpierw tylko zobacz wynik: polecenie próbne niczego nie zapisuje w projekcie.` (S158)
- **Raport z kontroli (#raport), pod przyciskiem:** `Do nas nie trafiają dane, klucze ani telemetria.` z odsyłaczem do sekcji „Co zostaje u Ciebie” (zdanie z tamtej sekcji, S159)
- **Raport z kontroli (#raport), czynności:** jeden przycisk `Sprawdź swój projekt` i jeden odsyłacz `Cała historia sprawy`. Zniknęły stąd `Zobacz przykładowy raport` (jest na pierwszym ekranie i w menu), `Wyjście poleceń krok po kroku` i `Dokumentacja` (oba są w #start) oraz ukryty przycisk `Drukuj przykład`, którego nic nie włączało.
