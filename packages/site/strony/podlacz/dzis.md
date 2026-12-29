Zaczyna się od jednego polecenia, które niczego nie zapisuje. Dalej idą Państwo tylko wtedy, gdy wynik się przyda.

=== pierwszy
:::pytanie
## Co to zmieni w moim projekcie?

Pierwsze polecenie: nic. Kontrola zmian: dodaje 4 pliki i nie rusza żadnego, który już jest.

```text
$ git status --short -uall
?? .github/workflows/stonekeep.yml
?? stonekeep-datamap.json
?? stonekeep.config.json
?? stonekeep.ropa.yaml
```
:::

:::pytanie
## Czy dotknie mojej bazy?

Nie. Oba sposoby z tej strony czytają pliki projektu i nie łączą się z żadną bazą. Program nie dostaje adresu bazy ani hasła.
:::

:::pytanie
## Co wyjdzie z mojego komputera?

Kod i dane: nic. `npx` pobiera program z internetu, a potem można zabronić mu sieci i zapisu. Skan i tak działa.

```text
$ npx --node-options="--permission --allow-fs-read=*" @stonekeep/cli@0.9.0 scan --dry-run
Stonekeep scan: 1 files, 43 schema fields, 12 personal data fields
…
Dry run: datamap not written.
```

Zakazu pilnuje Node.js, nie Stonekeep. Sprawdzone w Node.js 26.15. Z zakazem sieci działają też `init` i `check` ze sposobu 2. W starszych wersjach polecenie może się nie uruchomić albo nie blokować sieci.
:::

:::pytanie
## Jak się tego pozbyć?

Po pierwszym poleceniu nie ma czego usuwać. Kontrolę zmian usuwa jedno polecenie git i jedno ustawienie w GitHubie.

```text
$ git rm stonekeep-datamap.json stonekeep.config.json stonekeep.ropa.yaml .github/workflows/stonekeep.yml
```
:::

:::pasek
**Co działa dziś.** W npm jest wersja **0.9.0**. Działają z nią oba sposoby z tej strony.

**Poleceń `delete` i `export` z wersji 0.9.0 proszę nie uruchamiać.** Mogą objąć dane innych osób ([ostrzeżenie GHSA-xcqr-f4x9-fp5q](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)). Poleceń z tej strony ten błąd nie dotyczy.
:::

=== sposoby szara | Dwa sposoby
**Potrzebny jest Node.js** 20.19, 22.13, 24 albo nowszy. Pokaże to `node -v`.

**Windows PowerShell:** zamiast `npx` proszę wpisać `npx.cmd`. W innych terminalach zostaje `npx`.

Przykłady pochodzą z wymyślonego sklepu: jeden plik SQL, 9 tabel, 43 pola. Wyniki są prawdziwe. `…` oznacza opuszczone wiersze.
>>>
| | [1. Tylko zobaczyć](#zobaczyc) | [2. Pilnować w pull requestach](#pilnowac) |
|---|---|---|
| **Czas** (szacunek) | około 5 minut | około 20 minut |
| **Polecenia** | 1 | 4 |
| **Co piszą Państwo ręcznie** | nic | numer wersji w jednym wierszu |
| **Nowe pliki w projekcie** | 0 | 4 |

=== zobaczyc | 1. Tylko zobaczyć
około 5 minut · 1 polecenie · 0 nowych plików

[Podobne sprawdzenie w przeglądarce, bez instalacji](podglad.html)
>>>
### Krok 1. Uruchomić w głównym folderze projektu

```bash
npx @stonekeep/cli@0.9.0 scan --dry-run
```

Za pierwszym razem npm zapyta `Ok to proceed? (y)`. Potem pobierze program, który zajmie na dysku 47 MB. Terminal może wtedy przez chwilę milczeć.

**Co widać:**

```text
Stonekeep scan: 1 files, 43 schema fields, 12 personal data fields
  …
  contact            invoices.billing_email   migrations/001_start.sql:47  (email, 0.95)
  identity           invoices.billing_name    migrations/001_start.sql:46  (person-name, 0.80)
  …
  demographic        users.date_of_birth      migrations/001_start.sql:8  (date-of-birth, 0.95)
  …
Dry run: datamap not written.
Note: classification is heuristic and needs human review. …
```

Wersja 0.9.0 pisze tu po angielsku. Znaczy to: przeczytano 1 plik, są w nim 43 pola, a 12 wygląda na dane osobowe. Przy każdym stoi plik i numer wiersza. Liczba w nawiasie to pewność od 0 do 1. „Dry run: datamap not written” znaczy, że niczego nie zapisano.

### Krok 2. Przejrzeć listę

Jedno pytanie do każdego pola: po co je zbieramy?

**Czego na liście może brakować.** Program poznaje pola po nazwach. W wymyślonym sklepie nie wskazał `support_tickets.body`, czyli treści zgłoszeń, choć klienci mogą tam wpisać wszystko. Pomija też nazwy, których nie zna, na przykład `uwagi`, `nabywca` albo `kontuzje`, a to ostatnie to dane o zdrowiu. O pominięciu nie uprzedza. Takie pola trzeba znaleźć samemu.

### Gdy coś pójdzie nie tak

| Co widać | Co zrobić |
|---|---|
| `npx.ps1 cannot be loaded because running scripts is disabled` | Wpisać `npx.cmd` zamiast `npx`. |
| `0 files, 0 schema fields` | Przejść do folderu z migracjami albo schematem i powtórzyć. |
| Nadal `0 files`, a projekt jest w Laravelu | Uruchomić `php artisan schema:dump` na bazie testowej i powtórzyć skan. |
| Nadal `0 files` w innym projekcie z PostgreSQL | Uruchomić `pg_dump --schema-only -f schemat.sql NAZWA_BAZY` na bazie testowej i powtórzyć skan. |

**Te dwa polecenia nie należą do Stonekeep.** Laravel i `pg_dump` same łączą się z bazą i zapisują nowy plik z opisem tabel, bez danych klientów. Po skanie proszę go usunąć, jeśli nie był potrzebny wcześniej. W Laravelu to ważne: gdy plik zostanie w `database/schema`, Laravel uruchomi go jako pierwszy przy zakładaniu pustej bazy.

Wersja 0.9.0 czyta migracje SQL, Prismę, TypeORM, JSON Schema i OpenAPI. Migracji Laravela, Django ani Doctrine nie czyta. W Drizzle czyta pliki `.sql` z migracjami, a samego `schema.ts` nie. Wynik „0” nie znaczy, że danych osobowych nie ma.

### Jak to wyjąć

W projekcie nic nie zostało. Rozpakowaną kopię programu usuwają dwa polecenia (npm 11). Spakowana zostaje w pamięci npm, tak jak każdy pobrany pakiet.

```bash
npm cache npx ls
npm cache npx rm KLUCZ
```

`KLUCZ` to ciąg znaków przed `@stonekeep/cli@0.9.0` na liście z pierwszego polecenia.

=== pilnowac | 2. Pilnować w pull requestach
około 20 minut · 4 polecenia, 1 poprawiony wiersz, 1 ustawienie w GitHubie · 4 nowe pliki

Po co: gdy ktoś doda pole, które program rozpozna jako dane osobowe, kontrola zrobi się czerwona, dopóki to pole nie trafi do spisu. Pola, którego nazwy nie zna, nie zatrzyma.

:::pasek
**Dla kogo.** Dla projektów, w których tabele opisują migracje SQL, Prisma, TypeORM, JSON Schema albo OpenAPI.

**Laravel, Django i Doctrine: dziś tylko sposób 1.** Kontrola nie czyta ich migracji. Pole dodane w takiej migracji przejdzie na zielono, nawet PESEL, dopóki ktoś nie odświeży pliku SQL z opisem tabel.

**Drizzle:** działa, gdy w repozytorium są pliki `.sql` z migracjami. Samego `schema.ts` kontrola nie czyta.
:::
>>>
### Krok 1. Utworzyć cztery pliki

```bash
npx @stonekeep/cli@0.9.0 init --ci github
```

**Co widać:**

```text
Przeskanowane pliki: 1. Pola w schematach: 43, z danymi osobowymi: 12.
…
Pliki:
  + stonekeep-datamap.json  (utworzono)
  + stonekeep.config.json  (utworzono)
  + stonekeep.ropa.yaml  (utworzono)
  + .github/workflows/stonekeep.yml  (utworzono)
```

| Plik | Do czego służy |
|---|---|
| `stonekeep-datamap.json` | spis pól z danymi osobowymi |
| `stonekeep.config.json` | Państwa poprawki do spisu |
| `stonekeep.ropa.yaml` | szkic rejestru czynności, może poczekać |
| `.github/workflows/stonekeep.yml` | kontrola, którą uruchamia GitHub |

Resztę wydruku można pominąć.

### Krok 2. Dopisać numer wersji w pliku kontroli

W ostatnim wierszu `.github/workflows/stonekeep.yml`:

```text
było:   - run: npx --yes @stonekeep/cli check
jest:   - run: npx --yes @stonekeep/cli@0.9.0 check
```

Bez numeru GitHub weźmie nową wersję w dniu jej wydania, a ta rozpoznaje więcej pól. Kontrola mogłaby się zrobić czerwona bez zmiany w Państwa kodzie.

### Krok 3. Wysłać pliki jako pull request

Na osobnej gałęzi, tak jak każdą inną zmianę:

```bash
git add stonekeep-datamap.json stonekeep.config.json stonekeep.ropa.yaml .github/workflows/stonekeep.yml
git commit -m "Stonekeep: spis danych osobowych"
git push -u origin HEAD
```

**Co widać** w kontroli `pii-check`:

```text
OK    Stonekeep check: 12 personal data fields detected, all mapped (1 files scanned)
```

### Krok 4. Ustawić kontrolę jako wymaganą

W GitHubie: **Settings, Rules**, wymagane kontrole (*required status checks*), nazwa `pii-check`. Bez tego czerwona kontrola ostrzega, ale nie blokuje scalenia. W prywatnym repozytorium to ustawienie wymaga płatnego planu GitHuba (Pro, Team albo Enterprise). Na darmowym planie zostaje samo ostrzeżenie.

### Co zobaczy kolega, który doda numer PESEL

```text
FAIL  Stonekeep check: 1 unmapped personal data field
  government_id  users.pesel  migrations/002_pesel.sql:1  (cee-government-id, 0.97)
```

Pole jest potrzebne? Uruchamia u siebie jedno polecenie i dodaje zmieniony `stonekeep-datamap.json` do tego samego pull requesta:

```bash
npx @stonekeep/cli@0.9.0 scan
```

Kontrola wraca do `OK`, a osoba, która ocenia zmianę, widzi nowe pole w spisie.

### Gdy coś pójdzie nie tak

| Co widać | Co zrobić |
|---|---|
| `Nie znaleziono plików schematów` | Przejść do folderu z migracjami i powtórzyć krok 1. |
| `Datamap not found` | Dodać do repozytorium `stonekeep-datamap.json`. |
| Czerwona kontrola przy polu, które nie zawiera danych osobowych | W `stonekeep.config.json` wpisać `"overrides": { "tabela.pole": { "ignore": true, "note": "powód" } }`. |
| Kilka projektów w jednym repozytorium | Uruchomić krok 1 dla każdego, na przykład `init apps/panel`, a w pliku kontroli dopisać wiersz `- run: npx --yes @stonekeep/cli@0.9.0 check apps/sklep` dla drugiego i następnych. Program sam wpisuje tylko pierwszy. |
| Projekt jest w GitLabie | W kroku 1 wpisać `init --ci gitlab`. Program wypisze zadanie do wklejenia w `.gitlab-ci.yml`. Tam też trzeba dopisać `@0.9.0`. |

### Jak to wyjąć

**Najpierw** proszę wyłączyć wymaganą kontrolę w Settings, Rules. Inaczej każdy pull request będzie na nią czekał. **Potem:**

```bash
git rm stonekeep-datamap.json stonekeep.config.json stonekeep.ropa.yaml .github/workflows/stonekeep.yml
git commit -m "Bez Stonekeep"
```

Wszystkie cztery naraz. Gdy zostanie sam plik kontroli, następny pull request będzie czerwony, bo zabraknie spisu. W GitLabie trzeba też usunąć wklejone zadanie.

=== obietnice szara | Czego ta strona nie obiecuje
>>>
Stonekeep pomaga znaleźć dane osobowe w projekcie i pilnować nowych. Może coś pominąć. Nie potwierdza zgodności z RODO i nie zastępuje prawnika ani inspektora ochrony danych.

=== dla-szefa | Dla osoby, która decyduje, a nie programuje
@link
>>>
:::punkt
### O co prosi zespół

Stonekeep to program, który programista uruchamia na swoim komputerze. Pokazuje, w których polach aplikacji są dane osobowe, i pilnuje, żeby nowe takie pole nie weszło bez czyjejś wiedzy.

| | Zobaczyć | Pilnować zmian |
|---|---|---|
| **Co robi zespół** | jedno polecenie | cztery polecenia, jedna poprawka w pliku, jedno ustawienie w GitHubie |
| **Ile to trwa** (szacunek) | około 5 minut | około 20 minut |
| **Co powstaje** | nic | 4 nowe pliki obok kodu |
| **Dla kogo** | każdy projekt, w którym tabele opisuje plik | projekty z migracjami SQL, Prismą, TypeORM, JSON Schema albo OpenAPI; Drizzle, gdy ma pliki `.sql` z migracjami; Laravel, Django i Doctrine jeszcze nie |
:::

:::punkt
### Czego program przy tym nie rusza

- **Bazy, na której pracuje firma.** Program czyta pliki projektu i nie łączy się z żadną bazą.
- **Istniejących plików.** Dodaje nowe obok nich.
- **Danych klientów.** Program nie wysyła ich do mnie ani do nikogo innego. Nie zakładają Państwo żadnego konta.
:::

:::punkt
### Znany błąd, o którym trzeba wiedzieć

Wersja 0.9.0 ma błąd w poleceniach, które usuwają i eksportują dane: mogą objąć dane innych osób ([opis błędu](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)). Zespół tych poleceń nie używa. Zobaczenie pól i pilnowanie zmian z nich nie korzystają. Poprawka będzie w wersji 0.10.0.
:::

:::punkt
### Ile to kosztuje

Program jest bezpłatny, a jego kod jest otwarty (licencja Apache-2.0). Kosztem jest czas zespołu z tabeli i kilka minut przy zmianach, które dodają nowe dane osobowe. Żeby czerwona kontrola blokowała zmianę w prywatnym repozytorium, potrzebny jest płatny plan GitHuba. Bez niego tylko ostrzega. Płatna będzie moja pomoc przy wdrożeniu i panel do prowadzenia spraw. Dziś ich nie sprzedaję, bo firma nie jest jeszcze zarejestrowana.
:::

:::punkt
### Czego proszę nie oczekiwać

Program poznaje dane po nazwach pól, więc może coś pominąć albo wskazać za dużo. Ktoś, kto zna aplikację, musi przejrzeć wynik. Stonekeep nie potwierdza zgodności z RODO i nie zastępuje prawnika ani inspektora ochrony danych.
:::

:::punkt
### Jak się wycofać

Po pierwszym sposobie w projekcie nie ma czego usuwać. Po drugim zespół usuwa 4 pliki jednym poleceniem i wyłącza jedno ustawienie w GitHubie.
:::

:::punkt
### Kto za tym stoi

Autor jest podpisany na dole tej strony, a pytania przyjmuje pod adresem kontakt@stonekeep.pl. Kod jest publiczny, więc gdyby praca nad programem ustała, zespół może dalej używać wersji, którą ma.

Jeśli projekt należy do Państwa klienta, proszę uprzedzić go o czterech nowych plikach.

**O co zapytać zespół po pierwszych pięciu minutach:** które z tych pól nas zaskoczyło i po co je zbieramy?
:::
