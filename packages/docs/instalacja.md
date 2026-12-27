# Instalacja Stonekeep (PL)

Stonekeep składa się z dwóch części:

1. **Skaner kodu** (`@stonekeep/cli`): darmowy (Apache-2.0), działa na laptopie programisty, nie wymaga serwera ani bazy.
2. **Serwer z konsolą** (`@stonekeep/server`): panel w przeglądarce do wniosków klientów (dostęp, usunięcie, eksport), naruszeń, porad i dokumentów. To część płatna (plany „Zespół” i „Software house”, licencja komercyjna). Pakiet i dostęp do instalacji dostajesz razem z licencją.

Wymagany jest Node.js 20.19, 22.13 lub nowszy z parzystym numerem głównym (20, 22, 24…).

## 1. Skaner: pięć minut, bez serwera

```bash
npx @stonekeep/cli init
```

> **Windows, PowerShell:** wpisz `npx.cmd` zamiast `npx`. Samo `npx` kończy się tam często błędem
> „npx.ps1 cannot be loaded”. Nie musisz zmieniać ustawień systemu.

Za pierwszym razem npm pyta „Ok to proceed? (y)” i pobiera pakiet z rejestru npm (około 8 MB na dysku, w wersji 0.9.0 około 46 MB).

Skan projektu, plik z mapą danych osobowych, szablon rejestru czynności (art. 30 RODO) i workflow CI. Najpierw możesz zobaczyć wynik bez zapisywania czegokolwiek: `npx @stonekeep/cli scan --dry-run`. Porady i dokumenty:

```bash
npx @stonekeep/cli porady
npx @stonekeep/cli dokumenty
```

### Kilka projektów w jednym repozytorium

Uruchom `init` osobno dla każdego projektu, np. `npx @stonekeep/cli init apps/panel`. Każdy dostaje swoją mapę i swoją kontrolę w CI. Nie skanuj ich razem z głównego folderu. Mapa ma jeden wpis na tabelę i pole, więc gdy dwa projekty mają tabelę `users`, zatwierdzenie `users.pesel` w jednym obejmie też drugi. To samo dotyczy tabel o tej samej nazwie w dwóch schematach jednej bazy, np. `auth.users` i `app.users`. Stonekeep wypisuje wtedy ostrzeżenie z nazwami plików, ale kontroli nie zatrzymuje.

### Drugi klient agencji

Od wersji 0.10.0.

```bash
npx @stonekeep/cli init --from ../klient-a/stonekeep.config.json
```

Przechodzą reguły rozpoznawania i lista reguł blokujących. Decyzje o polach, notatki, wykluczone foldery, opisy i reguły, które mogą nazywać klienta A, zostają u niego. Każde pole klienta B czeka na własną decyzję. Program wypisuje, co przeszło i ile zostało. Nazwy reguł przejrzyj sam: program rozpoznaje klienta A po nazwie folderu, pakietu, repozytorium i administratora, a krótkich lub innych nazw nie pozna.

### Raport dla klienta o zmianie w danych

Od wersji 0.10.0.

```bash
npx @stonekeep/cli report create --client "Gabinet Wisła" --base main -o raport
```

Raport mówi, jakie dane doszły (z plikiem i linią), co zniknęło, kto za nie odpowiada i od kiedy, co czeka na decyzję i czego nie sprawdzono. Osobno, dla całego projektu, wymienia pola nierozpoznane i miejsca nieodczytane: ich liczba stoi w nagłówku, ale nie są decyzją do podjęcia. Raport porównuje spis pól i decyzje, **nie kod**: gdy telefon, który był w bazie od dawna, zaczyna trafiać do nowej firmy, spis się nie zmienia i raport mówi tylko tyle. Nowych odbiorców, dziennik i maskowanie sprawdza `stonekeep pr --base main` (jedna zmiana) albo `stonekeep wydanie` (cała wersja), gdy projekt ma sekcję `flows`. Nie potrzebuje numeru sprawy. Odpowiedzi klienta zapisz w `stonekeep.policy.yaml` (`stonekeep policy --init` tworzy plik) i przygotuj raport jeszcze raz. Datę decyzji program bierze z historii Git, nazwiska autora nie podaje. `stonekeep report verify raport` sprawdza, czy ktoś nie zmienił plików.

### Gdy instalacja została przerwana

Jeśli po przerwanym pobieraniu `npx` kończy się błędem, usuń niepełną kopię i spróbuj ponownie: `npm cache npx ls` pokaże jej klucz, `npm cache npx rm <klucz>` ją usunie.

### Polecenia, które potrzebują dodatkowych pakietów

Od wersji 0.10.0 pierwsze uruchomienie pobiera tylko to, czego potrzebuje skan. Sterowniki baz i SDK modelu instalujesz dopiero do poleceń, które z nich korzystają. Gdy czegoś brakuje, polecenie niczego nie zmienia, kończy się kodem 2 i podaje gotową komendę.

| Polecenie                                          | Pakiety                                                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `discover`, `export`, `delete`, `mask`, `breach`   | `pg@8 @faker-js/faker@10`                                                                                      |
| `discover`, `export`, `delete` z MySQL lub MariaDB | `mysql2@3 @faker-js/faker@10`                                                                                  |
| `discover`, `export`, `delete` z plikiem SQLite    | `@faker-js/faker@10`; w Node.js starszym niż 22.13 także `better-sqlite3@12`                                   |
| `mongo schema`, `mongo find`, `mongo export`       | `mongodb@8` w Node.js 22.24 lub nowszym, w starszym `mongodb@7`; sprawdzono na jednym serwerze, MongoDB 8.3.18 |
| `delete` z rejestrem zgód (`consent:`)             | `pg@8 @faker-js/faker@10 better-sqlite3@12`                                                                    |
| `evidence export`, `evidence verify-ledger`        | `better-sqlite3@12`                                                                                            |
| `setup` bez `--offline` i bez `--preview`          | `@anthropic-ai/sdk@1`                                                                                          |
| `flows`                                            | `typescript@5`                                                                                                 |
| pozostałe, w tym `init`, `scan`, `check`, `porady` | żadne                                                                                                          |

```bash
# w projekcie, w którym Stonekeep jest zależnością
npm install --save-dev pg@8 @faker-js/faker@10

# przez npx: podaj wszystkie pakiety w jednym poleceniu
npx -p @stonekeep/cli -p pg@8 -p @faker-js/faker@10 stonekeep discover
```

**Przejście z 0.9.0.** Tam te pakiety instalowały się zawsze. Jeśli w CI albo w skrypcie masz `npx @stonekeep/cli delete` lub inne polecenie z tabeli, zmień je na postać z `-p`. Kto używa biblioteki: `@stonekeep/core/engine` wymaga teraz `pg` i `@faker-js/faker` w Twoim `package.json`, a otwarcie rejestru zgód z `@stonekeep/core/consent` wymaga `better-sqlite3` (tak samo prototyp `@stonekeep/core/recovery`). Jeśli projekt ma własną, inną wersję główną któregoś pakietu, użyj postaci z `-p`: Stonekeep nie usuwa danych wersją, której nie testowano.

**TypeScript.** Deklaracje `@stonekeep/core/engine`, `/retention` i `/recovery` używają typów pakietu `pg`, a `/consent` typów `better-sqlite3`. Projekt, który je importuje i kompiluje z `"skipLibCheck": false`, potrzebuje więc `@types/pg` lub `@types/better-sqlite3` w `devDependencies`; bez nich kompilator zgłasza TS2307. Główne wejście `@stonekeep/core` i `@stonekeep/core/scan` ich nie potrzebują.

### Co przychodzi razem z programem

`@stonekeep/cli` instaluje siedem pakietów: cztery nasze i trzy biblioteki: `yaml`, `zod` i `fflate`. Od wersji 0.10.0 każdy ma dokładny numer wersji, więc ta sama wersja Stonekeep to zawsze te same pakiety. Program, który usuwa dane ludzi, nie powinien zmieniać się sam.

Ma to cenę: poprawka bezpieczeństwa w jednej z tych bibliotek przychodzi dopiero z naszym wydaniem, a nie sama przy instalacji. Jeśli nie chcesz czekać, npm pozwala wymusić nowszą wersję w `package.json` projektu (`overrides`). Takiego zestawu nie sprawdzaliśmy.

Pakiety, które doinstalowujesz sam (`pg`, `mysql2`, `better-sqlite3`, `@faker-js/faker`), wybierasz i aktualizujesz sam.

### Jak usunąć skaner

Od wersji 0.10.0 `npx @stonekeep/cli odlacz` pokaże pliki utworzone przez `init`, zapyta i usunie te, których nikt nie zmienił. Reszta: [Usunięcie Stonekeep z projektu](usuwanie.md).

## 2. Konsola na własnym serwerze (licencja)

Konsolę instalujesz na swoim serwerze albo na serwerze klienta (plan „Software house”), więc dane osobowe i dostęp do bazy nie opuszczają tej infrastruktury. Po zakupie licencji:

```bash
npm install -g @stonekeep/server
stonekeep-server setup
stonekeep-server start
```

- `setup` pyta o adres bazy PostgreSQL, odczytuje listę tabel, zgaduje, która tabela trzyma klientów, i zapisuje pliki konfiguracji. Adres bazy (z hasłem) trafia tylko do prywatnego pliku `stonekeep.env` (prawa 0600), nigdy do YAML.
- `start` uruchamia konsolę pod `http://127.0.0.1:8080`. Sekrety (podpisy, rejestr zgód) są tworzone automatycznie i trzymane w plikach tylko do odczytu przez właściciela.
- Przy pierwszym wejściu konsola prosi o utworzenie konta administratora (e-mail i hasło, min. 10 znaków).

Konsola działa także **bez bazy danych**: „Moja firma”, porady i dokumenty są dostępne od razu. Wnioski klientów i naruszenia wymagają `stonekeep-server setup`.

### Zespół i tryb jednoosobowy

W **Ustawieniach** administrator dodaje osoby (administrator, osoba zatwierdzająca w imieniu administratora danych, wsparcie). Domyślnie usunięcie danych musi zatwierdzić inna osoba niż ta, która o nie poprosiła. Jeśli prowadzisz firmę sam, włącz **tryb jednoosobowy**; przy każdym zatwierdzeniu Stonekeep poprosi o potwierdzenie, że masz kopię zapasową.

### Zapomniane hasło

```bash
stonekeep-server users reset-password anna@firma.pl
```

## 3. Docker

```bash
docker build -t stonekeep .
docker run -p 8080:8080 -v stonekeep-data:/data \
  -e STONEKEEP_SERVER_SECRET=$(openssl rand -hex 32) \
  -e STONEKEEP_LEDGER_SECRET=$(openssl rand -hex 32) \
  -v ./deploy:/config:ro stonekeep
```

Przykład z bazą demonstracyjną: `docker compose up --build` (patrz `docker-compose.yml`). Obraz nie był uruchamiany w środowisku, w którym powstał ten dokument; sprawdź go na własnym serwerze.

## 4. HTTPS

Konsola słucha na `127.0.0.1`. Udostępnij ją w sieci wyłącznie za reverse proxy z HTTPS (Caddy, nginx, Traefik). Sesje logowania wygasają po 12 godzinach, po 5 błędnych próbach logowanie jest czasowo blokowane.

## Czego Stonekeep nie robi

Szablony dokumentów to wzory, nie porada prawna. Przed użyciem zleć ich przegląd prawnikowi; patrz [not-covered.md](not-covered.md).
