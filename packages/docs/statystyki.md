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

| Opcja                  | Znaczenie                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `-o, --out <plik>`     | plik strony; polecenie zastępuje tylko stronę, którą samo zapisało                           |
| `--json`               | wypisuje liczby jako JSON zamiast zapisywać stronę                                           |
| `--zapisz json=<plik>` | zapisuje JSON obok strony                                                                    |
| `--miesiace <n>`       | ile miesięcy historii czytać (domyślnie 12, najwyżej 36)                                     |
| `--zmiany <n>`         | oceń na nowo tylko tyle najnowszych zmian w projekcie (domyślnie każdą z czytanych miesięcy) |
| `--limit-czasu <s>`    | ile sekund wolno liczyć historię, razem dla wszystkich projektów (domyślnie 600)             |
| `--wnioski <folder>`   | folder w projekcie z raportami wniosków osób i plikami spraw (domyślnie `stonekeep-wnioski`) |
| `--przeglady <folder>` | folder w projekcie z zapisanymi wynikami `stonekeep pr` (domyślnie `stonekeep-przeglady`)    |

Filtr projektu i okresu (30 dni, 90 dni, cały policzony okres) działa bez skryptów i z klawiatury.
Strona drukuje się na A4 w tym widoku, który jest wybrany.

## Pierwszy ekran

Strona zaczyna się od panelu, który mieści się na jednym ekranie komputera i na dwóch ekranach
telefonu. Każde pole panelu prowadzi do swojej części niżej:

- **Do zrobienia teraz**: ile spraw czeka na człowieka i trzy najpilniejsze rodzaje.
- **Co program zatrzymał**: ile zmian zatrzymał z ilu sprawdzonych, ile było z pytaniem i ile bez uwag,
  ze słupkami według miesięcy.
- **Co wiemy o danych**: ile jest pól z danymi osobowymi, ile z nich to szczególne kategorie (art. 9),
  ile jest poza mapą danych, ile nie ma celu albo osoby odpowiedzialnej.
- **Odbiorcy**: ilu ich jest i ilu przybyło w wybranym okresie.
- **Wnioski osób**: ile wniosków jest otwartych, ile po terminie, ile dni do najbliższego terminu,
  ile wierszy usunięto i zachowano.
- **Ryzyko i audyt**: ryzyka z oceny skutków dziś i po środkach, działania po audycie, odpowiedzi
  w ankiecie z dowodem.

Zero stoi na pierwszym ekranie tylko wtedy, gdy program zajrzał wszędzie. Gdy czegoś nie widział, mówi
to samo pole, a nie przypis:

- historia jest ucięta (płytka kopia, `--zmiany` albo limit czasu): pole „Co program zatrzymał” mówi
  „Niepełne”, od którego dnia są policzone zmiany i jakie polecenie da resztę; porównania z poprzednim
  okresem wtedy nie ma;
- folder nie jest repozytorium git: liczba spraw do zrobienia mówi, że nie ma w niej zmian zatrzymanych
  przez program;
- pliku sprawy nie udało się odczytać: jest to sprawa do zrobienia, a zero wniosków po terminie mówi
  „bez 1 nieodczytanego pliku”;
- program nie przeczytał żadnego pliku kodu: „Odbiorcy” to „brak danych”, a obok stoi liczba odbiorców
  wpisanych w rejestrze czynności;
- ocena skutków nie opisuje żadnego ryzyka albo ma nieaktualne odpowiedzi: mówi to wiersz z liczbą ryzyk.

Panel nie ma własnych liczb. Każda stoi jeszcze raz w swojej części, z tym, co liczy i skąd pochodzi.
„Zmiany z pytaniem do człowieka” liczą zmiany, a lista pytań niżej liczy rzeczy: jedna zmiana może mieć
kilka pytań.
Porównanie z poprzednim okresem jest zapisane słowami i znakiem ("o 2 więcej niż w poprzednich
90 dniach"), bez koloru, bo więcej zatrzymanych zmian nie znaczy ani lepiej, ani gorzej.

Długie listy pokazują pięć pierwszych pozycji. Resztę otwiera "Pokaż pozostałe". W listach kategoria
danych ma krótką nazwę ("dane kontaktowe"), a pełna nazwa z przykładami stoi raz, w tabeli kategorii.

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

Kto chce wiedzieć, co program powiedział naprawdę, zapisuje wyniki w chwili sprawdzenia, na przykład w CI
(strona podaje to polecenie z bazą, która istnieje w repozytorium projektu: główną gałęzią zdalnego
repozytorium, a gdy go nie ma, poprzednią wersją):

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
- **nadal w kodzie**: droga została i nadal łamie zasadę; to trafia na początek strony. Strona podaje,
  z wersją z którego dnia to porównała, a gdy historia jest ucięta, także od którego dnia są zmiany;
- **bez dalszego śladu**: dla pozostałych rodzajów zmian (na przykład zmiany zasad albo okresu
  przechowywania) pliki nie mówią, czy ktoś je przejrzał, więc program tego nie zgaduje.

## Wnioski osób

Program czyta folder `stonekeep-wnioski` w projekcie (inny: `--wnioski`), razem z podfolderami:

- **raporty `stonekeep delete`** (zapisane przez `-o`): ile było przebiegów i prób, ile program
  zatrzymał, zanim cokolwiek zmienił, ile wierszy usunięto, zanonimizowano, odłączono i zachowano,
  ile kroków zostało do wykonania ręcznie, do jakich systemów doszły przebiegi;
- **pliki spraw** (te, które bierze `stonekeep report create --case-file`): ile wniosków jest
  otwartych, zamkniętych, po terminie, ile dni trwały (mediana i najdłuższa) i terminy otwartych.

Plik sprawy, który polecenia spraw odrzucają, bo w opisie ktoś wpisał adres e-mail albo długi numer
(na przykład telefon), nie znika z liczb: wniosek jest policzony z dat wpisów, także jako otwarty i po
terminie, a terminal mówi, w którym polu jest taki tekst. Plik sprawy, którego nie da się odczytać nawet
tak, jest sprawą do zrobienia („plik sprawy nieodczytany”), a terminal podaje jego nazwę i powód.

Wiersze są policzone tak, jak podają je raporty prawdziwych przebiegów. Jeden wniosek może mieć kilka
przebiegów, więc liczba przebiegów nie jest liczbą wniosków. Bez plików spraw terminów nie ma i strona
mówi "brak danych". Raport w starszym formacie, raport, który nie zgadza się sam ze sobą, i uszkodzony
plik są pomijane: ich nazwy trafiają do terminala, a strona podaje tylko ich liczbę. Eksportów danych
program nie otwiera, bo zawierają dane osób. Na stronie nie ma numerów spraw, nazw plików ani tekstu
powodów.

## Odbiorcy, ocena skutków, audyt, ankieta

- **Odbiorcy**: obok odbiorców z kodu strona pokazuje, czy rejestr czynności (`stonekeep.ropa.yaml`)
  ma odbiorcę o tej nazwie. Nazw z rejestru nie pokazuje, bo wpisuje je człowiek. Nowy w okresie jest
  odbiorca, który na początku okresu nie dostawał żadnych danych osobowych, a na końcu je dostaje, także
  taki, który wraca: tabela mówi wtedy „ponownie od 9 grudnia 2026, wcześniej do 24 lipca 2026”. Gdy
  program nie przeczytał w projekcie żadnego pliku kodu (TypeScript, JavaScript, PHP z sekcją `flows`
  w ustawieniach), odbiorców nie liczy: to „brak danych”, a nie zero.
- **Pola bez celu**: gdy pole nie ma celu w `stonekeep.policy.yaml`, ale należy do czynności z celem
  w rejestrze czynności, strona mówi „w tym 13 z celem w rejestrze czynności”, a następnym krokiem jest
  przeniesienie tego celu, nie wymyślanie go od nowa. Samego celu strona nie pokazuje.
- **Ocena skutków** (`stonekeep.dpia.yaml`): ryzyka, w których prawdopodobieństwo i waga mają co
  najmniej 3 z 4, przed środkami, dziś i po zaplanowanych środkach; środki do wdrożenia z terminem
  i rolą; odpowiedzi nieaktualne. Liczy to moduł `stonekeep dpia`, więc wynik jest taki sam jak
  w `stonekeep dpia sprawdz`.
- **Audyt** (`stonekeep.audyt.yaml`): punkty z aktualną odpowiedzią, odpowiedzi do ponownego
  przejrzenia po zmianie w projekcie, do potwierdzenia i bez odpowiedzi, tak jak podaje je
  `stonekeep audyt sprawdz` tego samego dnia; działania otwarte, po terminie i przyjęte jako
  wykonane. Odpowiedzi do ponownego przejrzenia stoją też w „Co wymaga reakcji teraz”, z nazwą punktu
  z listy programu. Punkt, który firma dopisała sama, jest tam „punktem własnym firmy”, bo jego nazwę
  wpisał człowiek.
- **Ankieta** (`stonekeep.ankieta.json`): odpowiedzi z dowodem, z dowodem na część, bez dowodu,
  i osobno pytania bez oceny, tak jak podaje je `stonekeep ankieta status`. Odpowiedzi z dowodem są
  liczone z ocenionych odpowiedzi, a nie ze wszystkich pytań.

Każdy z tych plików czyta jego własny moduł. Plik w nowszej wersji, niż program zna, jest pomijany
z powodem w terminalu.

## Zera w jednym wierszu

W sekcjach o wnioskach, odbiorcach, ryzyku i audycie wiersz ma liczbę większą od zera. Wszystko, co
wynosi zero, strona wymienia w jednym wierszu pod spodem („Zero: spraw zamkniętych; prób bez zmian”).
Żadna liczba nie znika: zero jest nazwane. Trzy zera zostają wierszami, bo to ich człowiek szuka:
wnioski po terminie odpowiedzi, środki z oceny skutków po terminie i działania po audycie po terminie.

## Brak danych to nie zero

Gdy źródła nie ma, strona pisze „Brak danych”, podaje powód i polecenie, które da dane. Tak jest, gdy
projekt nie ma mapy danych, folder nie jest repozytorium git, program nie przeczytał żadnego pliku kodu
albo plik jest uszkodzony. Projekt bez danych nie wchodzi do sumy wszystkich projektów, a strona
wymienia go z nazwy.

Płytka kopia repozytorium (`git clone --depth`) ma część historii, więc liczby są, ale niepełne. Gdy
kopia kończy się w czytanych miesiącach, strona mówi to w polu „Co program zatrzymał” i w sprawach do
zrobienia, podaje dzień, od którego są zmiany, i polecenie `git fetch --unshallow`. Kopia, która sięga
dalej niż czytane miesiące, niczego nie ucina.

Wersji z historii, której program nie umie odczytać, nie zgaduje: liczy ją jako nieodczytaną. Plik
z wynikiem `stonekeep pr` w nieznanej wersji albo uszkodzony jest pominięty; jego nazwę program wypisuje
w terminalu, a na stronie jest tylko liczba takich plików.

## Czas i ograniczenia

Program ocenia każdą zmianę z czytanych miesięcy, od najnowszej wstecz, najwyżej 2000 w projekcie.
Ocena jednej zmiany trwa na laptopie od 0,15 s (sam schemat) do 0,6 s (projekt z kodem, którego drogi
program śledzi), więc 300 zmian to od niecałej minuty do około trzech minut; co pięć sekund program
wypisuje na stderr, ile zmian już ocenił. Kończy wcześniej, gdy minie limit czasu albo gdy `--zmiany`
podaje mniejszą liczbę. Strona mówi wtedy na pierwszym ekranie, ile zmian oceniono, z ilu i od którego
dnia. Program nie pomija zmian, które nie dotykają schematu ani kodu: wynik takiej zmiany zależy od
całej wersji (na przykład od pliku schematu, którego nie da się odczytać), więc pominięcie mogłoby dać
inną liczbę. Limit czasu dzieli się między projekty, żeby pierwszy nie zabrał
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

Raporty wniosku, plik sprawy, rejestr czynności i ankieta Sklepu Wisła leżą w
`examples/statystyki/z-przebiegu`. Zostawił je prawdziwy przebieg `examples/sklep-wisla/przebieg.mjs`
(trzy przebiegi usuwania jednego wniosku), nikt ich nie pisał ręcznie. Przebieg używa zegara komputera,
więc te pliki są w repozytorium, a nie powstają przy każdym teście. Ocena skutków i audyt pochodzą
z `examples/sklep-rumianek`.

```bash
pnpm build
node examples/statystyki/historia.mjs strona
```
