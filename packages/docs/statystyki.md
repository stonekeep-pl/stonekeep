# Statystyki pracy

`stonekeep statystyki` zapisuje jedną stronę z liczbami: co wymaga reakcji teraz, co program zatrzymał,
co wiadomo o danych i dokąd mogą wychodzić. Strona jest jednym plikiem HTML. Otwiera się bez internetu,
nie ma w niej skryptów i niczego nie pobiera.

Liczby istnieją od pierwszego dnia, bo program nie zbiera ich w trakcie pracy. Liczy je z tego, co projekt
już ma: z plików na dysku i z lokalnej historii git. Niczego nie wysyła i nie zapisuje w repozytorium.

**Strona nie ocenia zgodności z przepisami.** Nie ma na niej punktacji, procentów ani wyliczeń
zaoszczędzonego czasu. Pokazuje, co program odczytał z plików, i mówi, skąd wziął każdą liczbę.

## Uruchomienie

```bash
stonekeep statystyki                      # ten projekt, wynik: stonekeep-statystyki.html
stonekeep statystyki klient-a klient-b    # kilka projektów na jednej stronie, z filtrem
stonekeep statystyki --json               # te same liczby jako JSON, bez strony
```

| Opcja                  | Znaczenie                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `-o, --out <plik>`     | plik strony; polecenie zastępuje tylko stronę, którą samo zapisało                        |
| `--json`               | wypisuje liczby jako JSON zamiast zapisywać stronę                                        |
| `--zapisz json=<plik>` | zapisuje JSON obok strony                                                                 |
| `--miesiace <n>`       | ile miesięcy historii czytać (domyślnie 12, najwyżej 36)                                  |
| `--zmiany <n>`         | ile najnowszych zmian ocenić na nowo w każdym projekcie (domyślnie 60)                    |
| `--limit-czasu <s>`    | ile sekund wolno liczyć historię, razem dla wszystkich projektów (domyślnie 60)           |
| `--przeglady <folder>` | folder w projekcie z zapisanymi wynikami `stonekeep pr` (domyślnie `stonekeep-przeglady`) |

Filtr projektu i okresu (30 dni, 90 dni, cały policzony okres) działa bez skryptów i z klawiatury.
Strona drukuje się na A4 w tym widoku, który jest wybrany.

## Skąd są liczby

| Część strony            | Źródło                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Co wymaga reakcji teraz | pliki projektu na dysku: schemat, mapa danych, `stonekeep.policy.yaml`, zasady zmian    |
| Co program zatrzymał    | lokalna historia git, oceniona na nowo; osobno zapisane wyniki `stonekeep pr`, jeśli są |
| Co wiemy o danych       | schemat, mapa danych i decyzje dziś; trend z wersji w historii git                      |
| Odbiorcy                | drogi w kodzie i odbiorcy z decyzji w najnowszej wersji z historii                      |

Każda liczba ma pod sobą zdanie „Skąd te liczby”, a wykres ma tabelę z tymi samymi wartościami.

### Policzone wstecz, a nie zapisane wtedy

Program nie przechowuje wyników `stonekeep pr`. Dlatego czyta główną linię historii (pierwszego rodzica
każdej wersji) i każdą zmianę ocenia jeszcze raz: obecną wersją programu, według zasad zapisanych w tamtej
wersji i według jej daty. Strona mówi o tym przy liczbach słowami „policzone wstecz obecną wersją programu”.

To ma dwie granice i strona je podaje:

- Widać tylko to, co trafiło do historii. Zmiana, którą program zatrzymał i którą poprawiono przed
  scaleniem, nie zostawia śladu.
- Nowsza wersja programu może ocenić starą zmianę inaczej niż wersja, która działała wtedy.

Kto chce wiedzieć, co program powiedział naprawdę, zapisuje wyniki w chwili sprawdzenia, na przykład w CI:

```bash
stonekeep pr --base origin/main --zapisz json=stonekeep-przeglady/$(date +%F)-$GITHUB_SHA.json
```

Strona pokazuje je w osobnej tabeli. Te dwa liczenia nigdy się nie sumują. Datę pliku program bierze
z początku jego nazwy (`RRRR-MM-DD`); plik bez daty liczy się do sumy i jest podany jako plik bez daty.

### Co stało się z zatrzymaną zmianą

Dla pola poza mapą, nowego pola i nowej drogi do odbiorcy program sprawdza późniejsze wersje:

- **usunięte**: w późniejszej wersji tej drogi albo tego pola już nie ma; strona podaje dzień tej wersji;
- **przyjęte decyzją**: droga została, a w zasadach jest wyjątek dla tego pola i tego odbiorcy (strona
  podaje rolę i termin) albo pole dostało cel i osobę odpowiedzialną;
- **dopisane do mapy**: pole poza mapą jest już w mapie;
- **nadal w kodzie**: droga została i nadal łamie zasadę; to trafia na początek strony;
- **bez dalszego śladu**: dla pozostałych rodzajów zmian (na przykład zmiany zasad albo okresu
  przechowywania) pliki nie mówią, czy ktoś je przejrzał, więc program tego nie zgaduje.

## Brak danych to nie zero

Gdy źródła nie ma, strona pisze „Brak danych”, podaje powód i polecenie, które da dane. Tak jest, gdy
projekt nie ma mapy danych, folder nie jest repozytorium git, repozytorium jest płytką kopią
(`git clone --depth`) albo plik jest uszkodzony. Projekt bez danych nie wchodzi do sumy wszystkich
projektów, a strona wymienia go z nazwy.

Wersji z historii, której program nie umie odczytać, nie zgaduje: liczy ją jako nieodczytaną. Plik
z wynikiem `stonekeep pr` w nieznanej wersji albo uszkodzony jest pominięty; jego nazwę program wypisuje
w terminalu, a na stronie jest tylko liczba takich plików.

## Czas i ograniczenia

Ocena jednej zmiany uruchamia git kilkadziesiąt razy, więc trwa od ułamka sekundy do kilku sekund.
Program liczy od najnowszej zmiany wstecz i kończy, gdy minie limit czasu albo limit liczby zmian. Strona
mówi wtedy, ile zmian policzono i z ilu. Limit czasu dzieli się między projekty, żeby pierwszy nie zabrał
całego. Do oceny zmian program wypakowuje wersje do folderu tymczasowego i usuwa go po pracy.

## Czego nie ma na stronie

Na stronie i w JSON są nazwy tabel i pól, nazwy odbiorców z ustawień, role osób odpowiedzialnych, daty
i skróty wersji. Nie ma celów, uzasadnień, opisów zmian (commit message), autorów zmian, nazw plików
projektu ani żadnych wartości z bazy danych.

Pliki zasad proszą o rolę, a nie o nazwisko. Jeśli ktoś mimo to wpisał tam coś, co wygląda na osobę
(adres, długi numer, dwa wyrazy wielką literą), strona pokazuje w tym miejscu „osoba wpisana w zasadach
(nie pokazano)”. Tej reguły nie da się zrobić doskonale, a nazwy tabel i odbiorców program pokazuje tak,
jak są w plikach. Przeczytaj stronę, zanim ją komuś wyślesz.

## Przykład

`examples/statystyki/statystyki.html` to strona dla dwóch zmyślonych sklepów. Skrypt
`examples/statystyki/historia.mjs` buduje ich repozytoria: dwadzieścia zmian Sklepu Wisła od czerwca do
grudnia 2026 i krótką historię Sklepu Rumianek. Wyników nikt nie wpisał: ocenił je program, a test
`examples/statystyki/statystyki.test.mjs` sprawdza, że strona powstaje od nowa taka sama.

```bash
pnpm build
node examples/statystyki/historia.mjs strona
```
