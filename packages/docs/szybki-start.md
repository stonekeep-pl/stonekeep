# Szybki start

Stonekeep pomaga małym zespołom i programistom, którzy sami odpowiadają za RODO: znajduje dane
osobowe w kodzie, pilnuje ich w pull requestach i przygotowuje dokumenty po polsku. Działa lokalnie,
bez konta i bez telemetrii.

## 1. Konfiguracja w jednej komendzie

W katalogu projektu (tam, gdzie są migracje SQL, schemat Prisma, encje TypeORM albo OpenAPI):

```bash
npx @stonekeep/cli init
```

> **Windows, PowerShell:** wpisz `npx.cmd` zamiast `npx`. Samo `npx` kończy się tam często błędem
> „npx.ps1 cannot be loaded”. Nie musisz zmieniać ustawień systemu.

Stonekeep:

- skanuje schematy i zapisuje mapę danych `stonekeep-datamap.json`, czyli listę pól z danymi
  osobowymi (rozpoznaje m.in. `pesel`, `nip`, `imie`, `nazwisko`, `nr_dowodu`, `nr_rachunku`);
- tworzy `stonekeep.config.json`, w którym poprawisz błędne wyniki;
- tworzy szablon rejestru czynności przetwarzania `stonekeep.ropa.yaml`;
- dodaje workflow GitHub Actions (albo pokazuje zadanie dla GitLab CI). Od następnej wersji po 0.9.0 plik podaje jedną
  wersję Stonekeep dla całego zespołu i poza mapą ocenia każdy pull request poleceniem [`pr`](zmiany.md). Bez zasad
  klienta `pr` tylko pokazuje zmiany. Pliku utworzonego przez starszą wersję `init` nie zmienia, ale mówi, czego w nim brakuje;
- od następnej wersji po 0.9.0: zapisuje listę utworzonych plików `stonekeep-files.json`, z której korzysta
  [`odlacz`](usuwanie.md), gdy zechcesz usunąć Stonekeep;
- od następnej wersji po 0.9.0: osobno wypisuje pola, których nazwa nie rozstrzyga, co w nich jest
  („Sprawdź sam”, np. `uwagi`), i miejsca, których nie umie odczytać. To pytania do człowieka: nie
  trafiają do mapy i nie blokują kontroli;
- wypisuje, co zrobić dalej: `scan`, `check`, `flows`, `pr` i `wydanie`, gotowymi poleceniami dla tego projektu. Podaje
  też nazwę, jaką projekt będzie miał w raporcie, i skąd ją wziął.

Istniejące pliki nie są nadpisywane. `--dry-run` pokazuje, co zostałoby zapisane, `--force`
nadpisuje pliki i wypisuje każdy usunięty wiersz. Gdy w repozytorium jest kilka projektów, uruchom
`init` dla każdego osobno, np. `init apps/panel`.

## 2. Przegląd mapy danych

Otwórz `stonekeep-datamap.json` i sprawdź wyniki. Jeśli pole nie zawiera danych osobowych, dodaj
w `stonekeep.config.json`:

```json
{ "overrides": { "users.handle": { "ignore": true, "note": "nazwa wyświetlana, bez danych" } } }
```

albo komentarz `-- stonekeep-ignore` w linii z kolumną. Jedna decyzja może dotyczyć kilku kolumn tabeli, np.
`"wizyty.{wywiad,uwagi}"`; `scan` podaje gotowy wpis dla każdej tabeli, która czeka na decyzję. Są wśród nich tabele
„nieocenione”: nic w nich nie wskazuje na ludzi, ale ktoś musi to raz potwierdzić. Zatwierdź pliki w repozytorium. Od teraz CI
pokaże czerwoną kontrolę w pull requeście, który dodaje nowe dane osobowe bez wpisu w mapie. Żeby
blokowała scalenie, ustaw ją w GitHub jako wymaganą (Settings, Rules, required status checks).

### Dwa schematy lub kilka baz w jednym projekcie

Od następnej wersji po 0.9.0 `auth.users.email` i `app.users.email` to dwa pola, każde z własną decyzją.
Gdy kilka aplikacji w jednym repozytorium ma tabele o tych samych nazwach, nazwij ich bazy:

```json
{ "sources": { "panel": ["apps/panel/**"], "sklep": ["apps/sklep/**"] } }
```

Pola nazywają się wtedy `panel/users.email` i `sklep/users.email`. Mapa z wersji 0.9.0 działa dalej. Stara
nazwa, która pasuje do kilku pól, nie działa dla żadnego z nich, a `stonekeep check` mówi, o które chodzi.
Nazwy w mapie, konfiguracji, polityce i rejestrze uzupełnia jedno polecenie:

```bash
stonekeep migracja           # podgląd, niczego nie zapisuje
stonekeep migracja --apply   # zapisuje, stare pliki trafiają do stonekeep-mapa-kopia.json
stonekeep migracja --undo    # przywraca stare pliki
```

## 3. Rejestr czynności przetwarzania (art. 30 RODO)

Uzupełnij `stonekeep.ropa.yaml`: cele, podstawy prawne, kategorie osób i okresy przechowywania.
Kategorie danych Stonekeep bierze z mapy danych. Potem:

```bash
npx @stonekeep/cli ropa -o rejestr.md
```

Dostajesz rejestr po polsku z listą rozbieżności, np. tabel z danymi osobowymi, których nie obejmuje
żadna czynność, i wartości, które wciąż mają `TODO`.

## 4. Gdy dojdzie do naruszenia (art. 33 RODO)

Zgłoś naruszenie bez zbędnej zwłoki, w miarę możliwości w ciągu 72 godzin od jego stwierdzenia, chyba
że ryzyko dla osób jest mało prawdopodobne. Weekendy i święta nie wydłużają terminu. Wskaż tabele,
których dotyczy incydent, i godzinę stwierdzenia naruszenia (`--aware`, czas w Polsce):

```bash
npx -p @stonekeep/cli -p pg@8 -p @faker-js/faker@10 stonekeep breach --tables klienci,adresy --aware 2026-11-08T10:30 --lang pl -o naruszenie.md
```

To polecenie czyta bazę, dlatego potrzebuje [dwóch dodatkowych pakietów](instalacja.md#polecenia-które-potrzebują-dodatkowych-pakietów).

Stonekeep policzy rekordy i osoby (bez duplikatów między tabelami) i przygotuje projekt zgłoszenia.
To samo jest dostępne w konsoli na stronie „Incydenty”.

Fakty, niewiadome i decyzję zapiszesz w karcie decyzji. Karta osobno podpowiada, co sprawdzić przed
zgłoszeniem do organu (art. 33) i zawiadomieniem osób (art. 34), ale decyduje administrator. Niczego
nie wysyła:

```bash
npx @stonekeep/cli breach-card --template -o wpis.yaml               # formularz do wypełnienia
npx @stonekeep/cli breach-card --card karta.json --entry wpis.yaml   # zapis i wydruk karty
```

## 5. Porady i dokumenty

```bash
npx @stonekeep/cli porady       # co poprawić, z odwołaniami do RODO
npx @stonekeep/cli dokumenty    # wzory: klauzula informacyjna, procedury, pisma, upoważnienie
```

Szczegóły: [Porady, dokumenty i źródła prawa](prawo.md).

## Ważne

Klasyfikacja jest heurystyczna i wymaga przeglądu. Stonekeep pomaga wypełniać obowiązki RODO, ale nie
gwarantuje zgodności z prawem i nie zastępuje porady prawnej ani inspektora ochrony danych.
