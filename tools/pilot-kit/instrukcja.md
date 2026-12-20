# Stonekeep {{version}}: zestaw pilotażowy

To wersja do wypróbowania, a nie ta, którą można pobrać z npm. Zrobiono ją z kodu o oznaczeniu `{{commit}}` z dnia {{date}}.
Jej numer to {{version}}; podaj go, gdy o coś pytasz.

Nie potrzebujesz npm ani internetu. Potrzebujesz Node.js 20.19, 22.13, 24 albo nowszego (`node --version`).

## Czego jeszcze nie robić

- **Nie usuwaj tym danych.** Wersja pilotażowa tylko czyta projekt i pokazuje plan. Polecenia, które zmieniłyby bazę albo
  zapisały kopię danych osoby (`delete --apply`, `mask --apply`, `export -o`), odmówią.
- **Nie zaczynaj od prawdziwych danych klientów.** Do pierwszej próby weź projekt bez połączenia z bazą produkcyjną.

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

Przejdź do folderu projektu (repozytorium git). Zamiast `stonekeep` wpisz ścieżkę, którą podał instalator.

```
stonekeep init
stonekeep wydanie --base v1.4.0 --client "Nazwa klienta" -o raport
```

- `init` czyta schemat bazy (SQL, Prisma, TypeORM, JSON Schema, OpenAPI) i zapisuje mapę danych osobowych.
- `wydanie` porównuje projekt z wcześniejszą wersją. Zamiast `v1.4.0` wpisz tag, gałąź albo commit,
  np. `HEAD~20`. Raport dla klienta to `raport/raport-wydania.html`. Przeczytaj go, zanim go wyślesz.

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

## 4. Usuń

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
- **@anthropic-ai/sdk**: polecenia z AI (`setup`) wysyłałyby opis schematu na zewnątrz, więc nie ma ich w zestawie.
- Serwer MCP i komponenty React.

Zestaw nie łączy się z internetem. Wyjątki to tylko polecenia, które same służą do połączenia z Twoją bazą lub usługą
(`discover`, `breach` i plany `export`, `delete`, `mask`), i robią to dopiero po podaniu jej adresu.

Stonekeep pomaga pilnować danych osobowych. Nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej.

## Co jest w środku

- `SUMY.txt`: suma SHA-256 każdego pliku, do sprawdzenia także bez Stonekeep (`sha256sum -c SUMY.txt`)
- `podpis-manifest.json` i `podpis-manifest.sig`: lista plików i jej podpis (Ed25519)
- `LICENCJE.md`: licencje Stonekeep i bibliotek
- `paczki`: program i biblioteki (liczba plików: {{count}})
