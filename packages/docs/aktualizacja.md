# Aktualizacja z 0.9.0

Strona dla projektów, w których działa już Stonekeep 0.9.0. Wszystkie zmiany są w [CHANGELOG](../../CHANGELOG.md).

## Dlaczego warto się nie ociągać

W 0.9.0 i wcześniejszych wersjach `delete --apply` potrafił usunąć także dane innych osób, a `export` mógł je dołączyć do kopii ([GHSA-xcqr-f4x9-fp5q](https://github.com/stonekeep-pl/stonekeep/security/advisories/GHSA-xcqr-f4x9-fp5q)). Zależało to od powiązań w bazie, np. od drugiego klucza do tabeli osób albo od klucza osoby, który nie jest unikalny. Dopóki nie zaktualizujesz, nie uruchamiaj tych dwóch poleceń na danych, które są Ci potrzebne. Polecenia `scan`, `check`, `init`, `porady`, `dokumenty` i `ropa` czytają tylko pliki projektu i ten błąd ich nie dotyczy.

Wersja 0.10.0 wykonuje dokładnie ten plan, który ktoś obejrzał. O wiersz, co do którego nie ma pewności, czyj jest, pyta i bez odpowiedzi go nie rusza.

## Zanim zaktualizujesz

1. Sprawdź, czy npm ma już nową wersję: `npm view @stonekeep/cli version`. Dopóki odpowiada `0.9.0`, polecenia z tej strony nie pobiorą nowej.
2. Zatwierdź w repozytorium pliki Stonekeep: `stonekeep-datamap.json`, `stonekeep.config.json`, `stonekeep.connector.yaml`, `stonekeep.ropa.yaml` i pliki CI. Dzięki temu zobaczysz każdą zmianę i łatwo wrócisz.
3. Sprawdź plik CI. Jeśli jest w nim `npx --yes @stonekeep/cli check` bez numeru wersji, CI weźmie nową wersję w dniu jej wydania. Wpisz w nim `@stonekeep/cli@0.9.0`, dopóki nie skończysz.
4. Jeśli masz rejestr zgód (`consent:` w `stonekeep.connector.yaml`), zrób kopię jego pliku.
5. Zaktualizujcie całym zespołem naraz. Wersja 0.9.0 odrzuca ustawienia z kluczami, których nie zna, i mapę danych w wersji 2.

## Dwa kroki

W poleceniach podawaj numer wersji. Samo `npx @stonekeep/cli` może uruchomić starą kopię, którą npm ma już na dysku.

Najpierw zobacz, co powie CI. To polecenie niczego nie zapisuje:

```bash
npx @stonekeep/cli@0.10.0 check
```

Kod 1 nie musi oznaczać zmiany w Twoim kodzie. Nowe reguły znajdują pola, które 0.9.0 pomijała, np. `saldo`, `darowizna`, `wywiad` albo dane nabywcy na fakturze.

Potem zapisz nową mapę danych:

```bash
npx @stonekeep/cli@0.10.0 scan
```

Przejrzyj różnicę w repozytorium i zatwierdź mapę. Po tym `check` kończy się kodem 0.

Zwykle mapa zostaje w wersji 1 i wersja 0.9.0 nadal ją czyta. Wersję 2 dostaje wtedy, gdy projekt używa czegoś, czego wersja 1 nie zapisze: nazwy projektu lub organizacji w ustawieniach, pola rozstrzygniętego przez `"ignore": true`, dwóch schematów bazy albo kilku źródeł. `scan` mówi o tym jednym zdaniem i zostawia starą mapę w pliku `stonekeep-mapa-kopia.json`. Zatwierdź wtedy oba pliki.

Polecenia `delete`, `export`, `discover`, `mask`, `breach` i `evidence` potrzebują teraz dodatkowych pakietów. Gdy ich brakuje, polecenie niczego nie zmienia i podaje gotowe polecenie instalacji. Szczegóły: [Instalacja](instalacja.md).

## Plik CI

Plik z `init` w wersji 0.9.0 ma wiersz `npx --yes @stonekeep/cli check`. Wystarczy dopisać w nim wersję:

```yaml
- run: npx --yes @stonekeep/cli@0.10.0 check
```

Nowy plik, także z oceną zmian w pull requeście (`pr`), zapisze `init`. Usuń stary plik `.github/workflows/stonekeep.yml` i uruchom:

```bash
npx @stonekeep/cli@0.10.0 init --ci github
```

Pliki, które już istnieją, zostają bez zmian. Powstaje nowy plik CI i lista `stonekeep-files.json`. Zatwierdź oba. Z `--force` polecenie zapisałoby od nowa także mapę danych i szablon rejestru, a obok każdego pliku, z którego coś by znikło, zostawiłoby kopię `.kopia-1`.

## O co zapyta

- **`scan` i `check`** pokazują pola, których nazwa niczego nie rozstrzyga, i tabele, których nikt nie ocenił. Odpowiedź wpisujesz w `overrides` w `stonekeep.config.json`. Te pytania nie blokują CI.
- **`delete` bez `--apply`** pokazuje plan i pytania o wiersze, co do których nie ma pewności, czyje są. Pierwsza odpowiedź jest zawsze bezpieczna: wiersz zostaje, znika z niego najwyżej wskazanie na tę osobę. W terminalu odpowiadasz od razu, a program pyta, zanim zapisze odpowiedzi w `stonekeep.connector.yaml`. Poza terminalem wypisuje gotowe wiersze do tego pliku i niczego w nim nie zmienia.
- **Usunięcie ma dwa kroki.** Najpierw próba, potem `--apply --plan` z kodem, który wypisała próba. W skrypcie weźmiesz go z `plan.code` z `--json`. Skrypt musi też podać, co zmienia: `--database <nazwa bazy>` i `--services <usługi>` albo `--only-database`. W terminalu program o to pyta.
- **Raport usunięcia z 0.9.0** jest czytany, ale nie zamknie sprawy: `request-status` kończy się kodem 4 i mówi, że raport ma starszy format. Jeśli sprawa jest otwarta, sprawdź systemy jeszcze raz.
- **Plan z 0.9.0** (wynik `delete --json`) nie jest kodem planu. `--apply --plan` z takim plikiem niczego nie zmienia.

## Skrypty i CI

- `scan` i `check` mówią po polsku. Angielski włącza `--lang en` albo `"language": "en"` w `stonekeep.config.json`. Wersja 0.9.0 nie zna tego klucza i odrzuci plik.
- Skrypt, który czyta tekst `check`, zgubi liczbę pól. Czytaj `--format json` (`ok`, `unmapped`) albo kod wyjścia.
- `delete --apply` bez `--plan` kończy się kodem 2. Próba z pytaniami bez odpowiedzi kończy się kodem 5.
- `scan`, który nie odczytał wszystkich plików schematu, kończy się kodem 4 (np. plik, którego nie da się przeczytać, projekt większy niż 25 MB albo pięć minut pracy). Wersja 0.9.0 kończyła się kodem 0. Mapa i tak powstaje, a pominięte pliki są wymienione. Skrypt, który przerywa przy każdym kodzie innym niż 0, zatrzyma się tutaj. Czytaj `"complete"` z `--json` albo dodaj `--allow-incomplete`, jeśli niepełna mapa wystarczy. Pliki CI z `init` i GitHub Action uruchamiają `check`, którego kody się nie zmieniły. Projekt, którego schematy odczytano w całości, kończy się kodem 0 jak dotąd.
- Mapa zapisana przez taki niepełny skan ma pole `"incomplete": true`. Zachowuje pola poprzedniej mapy, których skan tym razem nie potwierdził, a `ropa`, `porady`, `dokumenty`, `policy --init`, `pr`, `wydanie` i `report` piszą, że jest niepełna. Wersja 0.9.0 odrzuca taką mapę kodem 2, tak jak mapę w wersji 2. Pełny skan zapisuje mapę bez tego pola.
- Projekt w TypeScript, który importuje `@stonekeep/core/engine`, `/retention`, `/recovery` albo `/consent` i kompiluje z `"skipLibCheck": false`, potrzebuje typów pakietów, z których te wejścia korzystają: `/engine`, `/retention` i `/recovery` potrzebują `@types/pg`, `/engine` także `mysql2` (ma typy w sobie), a `/consent` potrzebuje `@types/better-sqlite3`. Bez nich kompilator zgłasza TS2307. W 0.9.0 dotyczyło to `/engine` i `/consent`, bez `mysql2`. Główne wejście `@stonekeep/core` i `/scan` ich nie potrzebują.

## Co nowego łączy się z siecią

Wersja 0.9.0 nie ma poleceń `stonekeep panel`. Wersja 0.10.0 ma `panel plik` i `panel odpowiedzi <plik>`, które niczego nie wysyłają, oraz połączenie z panelem agencji: `panel polacz`, `wyslij`, `stan`, `odpowiedzi --pobierz`, `automat` i `rozlacz`. Sama aktualizacja niczego nie włącza: dopóki nikt nie połączy projektu poleceniem `stonekeep panel polacz`, program niczego do żadnego panelu nie wysyła. `scan`, `check`, `pr`, `statystyki` i `panel plik` nie łączą się z siecią także w połączonym projekcie. Opis: [Połączenie z panelem agencji](panel-polaczenie.md).

## Jak wrócić

- **Mapa danych:** przywróć ją z repozytorium. Jeśli `scan` zapisał wersję 2, to samo zrobi `npx @stonekeep/cli@0.10.0 migracja --undo`, dopóki nikt nie zmienił nowej mapy. Mapę w wersji 1 wersja 0.9.0 czyta także bez tego: pola, których nie zna, wypisuje jako ostrzeżenie, a `check` kończy się kodem 0.
- **Ustawienia:** przywróć `stonekeep.connector.yaml` i `stonekeep.config.json` z repozytorium. Wersja 0.9.0 odrzuca klucze, których nie zna, np. `language`, `project`, `owner` albo `unrelatedTables`.
- **Rejestr zgód:** samo czytanie go nie zmienia. Pierwszy nowy wpis dodaje kolumny, a obok zostaje kopia z dopiskiem `.kopia-0.9.0`. Wersja 0.9.0 sprawdzi też zmieniony rejestr, chyba że są w nim wpisy z `eventId`, których nie zna.
- **Baner zgód (`@stonekeep/react`):** Twój serwer musi odpowiadać na `POST` nowym stanem albo kodem `204`. Inna odpowiedź, np. `{ "ok": true }`, nie potwierdza zapisu i odwiedzający zobaczy błąd. Na `GET` bez identyfikatora odpowiedz `{ "purposes": {} }`. Baner ma teraz rolę `region`, a nie `dialog`. Szczegóły: [consent.md](consent.md).
- **CI:** przywróć plik albo wpisz w nim `@stonekeep/cli@0.9.0`.
- **Połączenie z panelem:** przed powrotem zakończ je poleceniem `stonekeep panel rozlacz` w wersji 0.10.0. Wersja 0.9.0 nie zna tego polecenia, więc później zostaje odwołanie połączenia na stronie projektu w panelu i ręczne usunięcie folderu `stonekeep/panel` z profilu.
- **Nowe pliki:** `stonekeep-files.json`, `stonekeep-mapa-kopia.json` i kopie `.kopia-1` możesz usunąć. Wersja 0.9.0 ich nie czyta.

Po powrocie nie uruchamiaj `delete --apply` ani `export` w wersji 0.9.0 na danych, które są Ci potrzebne.
