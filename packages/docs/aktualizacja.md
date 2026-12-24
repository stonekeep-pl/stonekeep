# Aktualizacja z 0.9.0

Strona dla projektów, w których działa już Stonekeep 0.9.0. Wszystkie zmiany są w [CHANGELOG](../../CHANGELOG.md).

## Dlaczego warto się nie ociągać

W 0.9.0 i wcześniejszych wersjach `delete --apply` potrafił usunąć także dane innych osób, a `export` mógł je dołączyć do kopii. Zależało to od powiązań w bazie. Nowa wersja pyta o każdy taki wiersz i bez odpowiedzi go nie rusza.

## Zanim zaktualizujesz

1. Zatwierdź w repozytorium pliki Stonekeep: `stonekeep-datamap.json`, `stonekeep.config.json`, `stonekeep.connector.yaml`, `stonekeep.ropa.yaml` i pliki CI. Dzięki temu zobaczysz każdą zmianę i łatwo wrócisz.
2. Sprawdź plik CI. Jeśli jest w nim `npx --yes @stonekeep/cli` bez numeru wersji, CI weźmie nową wersję w dniu jej wydania. Wpisz w nim `@stonekeep/cli@0.9.0`, dopóki nie skończysz.
3. Zaktualizujcie całym zespołem naraz. Wersja 0.9.0 nie przeczyta mapy danych ani ustawień, które zapisze nowa.

## Dwa kroki

Najpierw zobacz, co powie CI. To polecenie niczego nie zapisuje:

```bash
npx @stonekeep/cli check
```

Kod 1 nie musi oznaczać zmiany w Twoim kodzie. Nowe reguły znajdują pola, które 0.9.0 pomijała, np. `saldo`, `darowizna` albo `wywiad`.

Potem zapisz nową mapę danych:

```bash
npx @stonekeep/cli scan
```

Stara mapa zostaje w pliku `stonekeep-mapa-kopia.json`. Przejrzyj różnicę w repozytorium i zatwierdź oba pliki.

Polecenia `delete`, `export`, `discover`, `breach` i `evidence` potrzebują teraz dodatkowych pakietów. Program sam poda polecenie, które je zainstaluje. Szczegóły: [Instalacja](instalacja.md).

## O co zapyta

- **`scan` i `check`** pokazują pola, których nazwa niczego nie rozstrzyga, i tabele, których nikt nie ocenił. Odpowiedź wpisujesz w `overrides`. Pytania nie blokują CI.
- **`delete` bez `--apply`** pyta o wiersze, które dotyczą też innych osób. Enter jest bezpieczny: wiersz zostaje, znika z niego najwyżej wskazanie na tę osobę. Odpowiedzi trafiają do `stonekeep.connector.yaml`.
- **Usunięcie ma dwa kroki.** Najpierw próba, potem `--apply --plan` z kodem, który wypisała próba. W skrypcie weźmiesz go z `plan.code` z `--json`.
- **Raport usunięcia z 0.9.0** jest czytany, ale nie zamknie sprawy. Jeśli sprawa jest otwarta, sprawdź systemy jeszcze raz.

## Skrypty i CI

- `scan` i `check` mówią po polsku. Angielski włącza `--lang en` albo `"language": "en"` w `stonekeep.config.json`. Wersja 0.9.0 nie zna tego klucza i odrzuci plik.
- Skrypt, który czyta tekst `check`, zgubi liczbę pól. Czytaj `--format json` (`ok`, `unmapped`) albo kod wyjścia.
- `delete --apply` bez `--plan` kończy się kodem 2. Próba z pytaniami bez odpowiedzi kończy się kodem 5.
- `scan`, który nie odczytał wszystkich plików schematu, kończy się kodem 4 (np. plik, którego nie da się przeczytać, projekt większy niż 25 MB albo pięć minut pracy). Wersja 0.9.0 kończyła się kodem 0. Mapa i tak powstaje, a pominięte pliki są wymienione. Skrypt, który przerywa przy każdym kodzie innym niż 0, zatrzyma się tutaj. Czytaj `"complete"` z `--json` albo dodaj `--allow-incomplete`, jeśli niepełna mapa wystarczy. Pliki CI z `init` i GitHub Action uruchamiają `check`, którego kody się nie zmieniły. Projekt, którego schematy odczytano w całości, kończy się kodem 0 jak dotąd.
- Mapa zapisana przez taki niepełny skan ma pole `"incomplete": true`. Zachowuje pola poprzedniej mapy, których skan tym razem nie potwierdził, a `ropa`, `porady`, `dokumenty`, `policy --init`, `pr`, `wydanie` i `report` piszą, że jest niepełna. Wersja 0.9.0 odrzuca taką mapę kodem 2, tak jak mapę w wersji 2. Pełny skan zapisuje mapę bez tego pola.

## Jak wrócić

- **Mapa danych:** `npx @stonekeep/cli migracja --undo` albo wersja z repozytorium, a potem `scan` w 0.9.0.
- **Ustawienia:** przywróć `stonekeep.connector.yaml` i `stonekeep.config.json` z repozytorium. Wersja 0.9.0 odrzuca klucze `owner` i `language`.
- **Rejestr zgód:** samo czytanie go nie zmienia. Pierwszy nowy wpis dodaje kolumny, a obok zostaje kopia z dopiskiem `.kopia-0.9.0`. Wersja 0.9.0 sprawdzi też zmieniony rejestr, chyba że są w nim wpisy z `eventId`, których nie zna.
- **Baner zgód (`@stonekeep/react`):** Twój serwer musi odpowiadać na `POST` nowym stanem albo kodem `204`. Inna odpowiedź, np. `{ "ok": true }`, nie potwierdza zapisu i odwiedzający zobaczy błąd. Na `GET` bez identyfikatora odpowiedz `{ "purposes": {} }`. Baner ma teraz rolę `region`, a nie `dialog`. Szczegóły: [consent.md](consent.md).
- **CI:** przywróć plik albo wpisz w nim `@stonekeep/cli@0.9.0`.
