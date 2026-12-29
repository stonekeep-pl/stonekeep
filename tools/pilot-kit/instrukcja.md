# Stonekeep {{version}}: zestaw pilotażowy

To wersja do wypróbowania, a nie ta, którą można pobrać z npm. Zrobiono ją z kodu o oznaczeniu `{{commit}}` z dnia {{date}}.
Jej numer to {{version}}; podaj go, gdy o coś pytasz.

Nie potrzebujesz npm ani internetu. Potrzebujesz Node.js 20.19, 22.13, 24 albo nowszego (`node --version`).

## Czego jeszcze nie robić

- **Nie usuwaj tym danych i nie wykonuj tym wniosku osoby.** Wersja pilotażowa tylko czyta projekt i pokazuje plan.
  Polecenia, które zmieniłyby bazę albo zapisały kopię danych osoby (`delete --apply`, `mask --apply`, `export -o`),
  odmówią. Jak dojść do planu, mówi rozdział 4.
- **Nie zaczynaj sam od prawdziwych danych klientów.** Do pierwszej próby weź projekt bez połączenia z bazą produkcyjną.

## 1. Sprawdź, co dostałeś

Zanim rozpakujesz plik ZIP, policz jego sumę i porównaj z tą, którą dostałeś osobno (umowa, telefon, inny e-mail):

- Windows (PowerShell): `Get-FileHash {{name}}.zip`
- Linux: `sha256sum {{name}}.zip`
- macOS: `shasum -a 256 {{name}}.zip`

Inna suma: nie rozpakowuj i napisz do nas.

Rozpakowanie w systemie Linux: `unzip {{name}}.zip`. Gdy nie ma tego polecenia: `python3 -m zipfile -e {{name}}.zip .`
(z kropką na końcu).

## 2. Zainstaluj

W rozpakowanym folderze `{{name}}`:

```
node instaluj.mjs
```

Program sprawdzi podpis i każdy plik, pokaże odcisk klucza i się zatrzyma. Porównaj odcisk z tym, który dostałeś osobno.
Jeśli jest ten sam, uruchom polecenie, które wypisał, czyli `node instaluj.mjs --fingerprint "…"`.

Stonekeep trafi do folderu `stonekeep` obok zestawu. Inny folder: `node instaluj.mjs C:\narzedzia\stonekeep --fingerprint "…"`.
Nic nie jest zapisywane poza tym folderem. Przerwana instalacja niczego w nim nie zostawia: uruchom ją jeszcze raz. Zmieniony, brakujący lub dodatkowy plik zatrzymuje instalację.

## 3. Pierwszy raport

Co dzieje się z kodem i danymi: program czyta pliki projektu na tym komputerze, niczego nie wysyła i zapisuje tylko te pliki,
które wymieni. Nie czyta wartości z bazy, dopóki sam nie podasz jej adresu.

Przejdź do folderu projektu (repozytorium git). Zamiast `stonekeep` wpisz ścieżkę, którą podał instalator: folderu
programu nie ma na liście PATH, więc samo `stonekeep` nie zadziała. Polecenia, które program sam wypisuje, mają już całą
ścieżkę i można je wkleić. Ścieżkę ze spacją program wypisuje w Windows jako `& "C:\…\stonekeep.cmd"`, bo tak działa
w PowerShell; w starym wierszu polecenia (cmd.exe) wpisz ją bez `& `.

```
stonekeep init
stonekeep wydanie --base v1.4.0 --client "Nazwa klienta" -o raport
```

- `init` czyta schemat bazy (SQL, Prisma, TypeORM, JSON Schema, OpenAPI) i zapisuje mapę danych osobowych.
- `wydanie` pokazuje, **co się zmieniło** w danych osobowych między wersją z `--base` a stanem obecnym. Nie pokazuje
  wszystkiego, co jest w projekcie. Raport dla klienta to `raport/raport-wydania.html`. Przeczytaj go, zanim go wyślesz.

Co wpisać w `--base` pierwszego dnia: wcześniejszą wersję projektu, czyli poprzedni tag (listę pokazuje `git tag`) albo
starszy commit (`git log --oneline`, np. `HEAD~20`). Nie wpisuj wersji, która jest stanem obecnym, np. tagu wydanego
przed chwilą. Wtedy raport mówi „Porównano wersję z nią samą”, a polecenie kończy się kodem 1: to nie awaria, tylko nie
ma czego porównać. Gdy od wskazanej wersji nic się w danych osobowych nie zmieniło, raport mówi „Nie widać zmian”.

Wszystko, co jest w projekcie teraz, pokazują dwie rzeczy, które już masz: lista pól na ekranie i ten sam spis w pliku
`stonekeep-datamap.json`, który zapisał `init`. Raportu dla klienta o całym stanie obecnym ta wersja nie robi.

```
stonekeep scan --dry-run
```

Gdy klient odpowie, wpisz odpowiedzi do pliku `stonekeep.policy.yaml` w folderze projektu. Plik z listą pól tworzy
`stonekeep policy --init`. Czego klient jeszcze nie wie, zostaw jako `nie ustalono`:

```yaml
fields:
  users.telefon:
    purpose: kontakt w sprawie dostawy
    owner: właścicielka sklepu
    recipients: [kurier]
    retention: rok od zakupu
    noticeReview: tak
```

Potem zrób następny raport i wskaż poprzedni. Nowy pokaże, co już ustalono, a co nadal czeka:

```
stonekeep wydanie --base v1.4.0 --client "Nazwa klienta" --previous raport/raport-wydania.json -o raport-2
```

Potem, przy każdej zmianie: `stonekeep check` (czy mapa jest pełna) i `stonekeep pr --base main` (co zmiana robi z danymi).
Gotowe pliki dla GitHub Actions i GitLab CI są w folderze `ci`.

## 4. Wniosek osoby: sam plan

Gdy ktoś prosi o usunięcie albo o kopię swoich danych, ta wersja pokaże plan: które tabele i ile wierszy objęłoby
usunięcie albo kopia. Na planie próba się kończy. `delete --apply`, `export -o` i `mask --apply` odmawiają, zanim
połączą się z bazą. **Wniosku osoby tym zestawem się nie wykonuje:** plan niczego nie usuwa, nie jest dowodem
i nie zamyka wniosku. Wniosek załatw tak jak dotąd.

Na której bazie:

- **sam:** na bazie testowej ze zmyślonymi danymi;
- **w godzinie umówionej z nami:** na bazie odtworzonej z kopii, na Twoim komputerze z zaszyfrowanym dyskiem, przez konto,
  które może tylko czytać. Bazę usuwasz tego samego dnia. Kroki są na osobnej kartce „Bezpłatna godzina”;
- **nigdy** na bazie produkcyjnej.

Zestaw łączy się z bazą {{engines}}.

1. Plik konektora mówi programowi, w której tabeli są osoby i co do nich należy. Propozycję robi z mapy danych, którą
   zapisało `stonekeep init` (rozdział 3):

   ```
   stonekeep setup --offline
   ```

   Z `--offline` nic nie jest wysyłane. W terminalu program pokaże propozycję i zapyta, czy ją zapisać: odpowiedz
   `tak`. Powstanie `stonekeep.connector.yaml`. Przeczytaj go: tabelę osób i jej klucz (`subject`) program zgaduje
   z nazw. Bez terminala, np. w skrypcie, polecenie tylko pokazuje propozycję, niczego nie zapisuje
   i kończy się kodem 1.

   Sklep WooCommerce albo PrestaShop: zamiast `setup` ustaw najpierw adres bazy (krok 2), a potem wpisz
   `stonekeep shop config`. Polecenie rozpoznaje sklep i wypisuje gotowy plik. Zapisz go jako `stonekeep.connector.yaml`.

2. Adres tej bazy program czyta ze zmiennej środowiskowej `STONEKEEP_DATABASE_URL`. W pliku go nie zapisuj.

   - Windows (PowerShell): `$env:STONEKEEP_DATABASE_URL = "postgres://uzytkownik:haslo@127.0.0.1:5432/sklep_test"`
   - Linux i macOS: `export STONEKEEP_DATABASE_URL="postgres://uzytkownik:haslo@127.0.0.1:5432/sklep_test"`

   Baza MySQL albo MariaDB ma adres `mysql://uzytkownik:haslo@127.0.0.1:3306/sklep_test`.

   Zmienna żyje do zamknięcia terminala. Hasło zostaje w jego historii, więc niech to będzie konto bazy testowej.

3. Sprawdź, co program widzi w bazie. To polecenie tylko czyta nazwy tabel i kolumn:

   ```
   stonekeep discover
   ```

4. Znajdź klucz osoby. Klucz to wartość kolumny z `subject` w pliku
   konektora, np. `id` w tabeli `users`. Znajdź go sam w tej bazie, w programie, którym ją przeglądasz:

   ```sql
   SELECT id FROM users WHERE email = 'anna@example.test';
   ```

   Kilka kont z tym samym adresem to kilka kluczy i kilka planów.

   W bazie WooCommerce albo PrestaShop klucz znajdzie program. Wpisz adres do zmiennej, np. `EMAIL`,
   i uruchom `stonekeep shop find --subject-env EMAIL`. W innych bazach program nie szuka osoby po adresie e-mail.

5. Plan usunięcia i plan kopii. Zamiast `1` wpisz klucz osoby:

   ```
   stonekeep delete --subject 1
   stonekeep export --subject 1 --dry-run
   ```

   Wynik mówi, że to PRÓBA i że niczego nie zmieniono. Klucza osoby ani wartości z bazy program nie wypisuje. Opcje obu poleceń: `stonekeep delete --help`.

## 5. Usuń

Najpierw w folderze każdego projektu, w którym było `stonekeep init`:

```
stonekeep odlacz --apply
```

To usuwa pliki, które zapisał `init` i których nikt od tego czasu nie zmienił. Bez `--apply` polecenie pokazuje listę i pyta.
Dopiero potem usuń program, w folderze zestawu:

```
node instaluj.mjs --remove
```

Na koniec usuń folder zestawu i plik ZIP. Raporty, które zrobiłeś, zostają tam, gdzie je zapisałeś.

## Na jakich komputerach to działa

Sprawdzone: Windows 11 (x64) i Linux (x64) z Node.js 20, 22 i 24. Na macOS nikt z nas tego jeszcze nie sprawdził. Zestaw
nie ma części kompilowanych dla jednego systemu, więc powinien działać także tam. Daj nam znać.
Na Node.js starszym niż wymagany instalator zatrzyma się i powie, czego brakuje.

## Czego w zestawie nie ma

- **better-sqlite3** (część kompilowana): bez niego nie działają `stonekeep evidence`, rejestr zgód (w projekcie z
  rejestrem także plan usunięcia) i pokazanie osób do ponownego usunięcia po odtworzeniu kopii. Program powie o tym jednym zdaniem.
- **@anthropic-ai/sdk**: `setup` z pomocą AI wysyłałby nazwy tabel i kolumn na zewnątrz, więc tej części nie ma
  w zestawie. `setup --offline` działa: używa tylko reguł na tym komputerze.
- Serwer MCP i komponenty React.

Zestaw nie łączy się z internetem. Wyjątki to tylko polecenia, które same służą do połączenia z Twoją bazą lub usługą
(`discover`, `breach` i plany `export`, `delete`, `mask`), i robią to dopiero po podaniu jej adresu.

Stonekeep pomaga pilnować danych osobowych. Nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej.

## Co jest w środku

- `SUMY.txt`: suma SHA-256 każdego pliku, do sprawdzenia także bez Stonekeep (`sha256sum -c SUMY.txt`)
- `podpis-manifest.json` i `podpis-manifest.sig`: lista plików i jej podpis (Ed25519)
- `LICENCJE.md`: licencje Stonekeep i bibliotek
- `paczki`: program i biblioteki (liczba plików: {{count}})
