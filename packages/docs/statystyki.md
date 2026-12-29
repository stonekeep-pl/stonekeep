# Statystyki pracy

`stonekeep statystyki` zapisuje jedną stronę z liczbami: co wymaga reakcji teraz, co program zatrzymał,
co wiadomo o danych i dokąd mogą wychodzić. Strona jest jednym plikiem HTML. Otwiera się bez internetu,
nie ma w niej skryptów i niczego nie pobiera.

Liczby istnieją od pierwszego dnia, bo program nie zbiera ich w trakcie pracy. Liczy je z tego, co projekt
już ma: z plików na dysku i z lokalnej historii git. To polecenie niczego nie wysyła i nie zapisuje
w repozytorium. Te same liczby można wysłać agencji osobnym poleceniem, `stonekeep panel wyslij`, ale dopiero
po połączeniu projektu z panelem i po Twoim „tak”: [Połączenie z panelem agencji](panel-polaczenie.md).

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

- **Do zrobienia teraz**: ile spraw czeka na człowieka i trzy najpilniejsze rodzaje. Sprawa to to, co
  jedna osoba załatwia za jednym razem (patrz „Sprawy, a nie pozycje” niżej).
- **Co program zatrzymał**: ile zmian zatrzymał z ilu sprawdzonych, ile było do decyzji człowieka i ile
  bez uwag, ze słupkami według miesięcy.
- **Co wiemy o danych**: ile jest pól z danymi osobowymi, ile z nich to szczególne kategorie (art. 9),
  ile jest poza mapą danych, ile nie ma celu albo osoby odpowiedzialnej.
- **Odbiorcy**: ilu ich jest i ilu przybyło w wybranym okresie.
- **Wnioski osób**: ile wniosków jest otwartych, ile po terminie, ile dni po terminie ma najstarszy
  z nich i ile dni zostało do najbliższego terminu, który jeszcze nie minął, ile wierszy usunięto
  i zachowano.
- **Ryzyko i audyt**: ryzyka z oceny skutków dziś i po środkach, działania po audycie, ile pytań
  ankiety ma odpowiedź.

Zero stoi na pierwszym ekranie tylko wtedy, gdy program zajrzał wszędzie. Gdy czegoś nie widział, mówi
to samo pole, a nie przypis:

- historia jest ucięta (płytka kopia, `--zmiany` albo limit czasu): pole „Co program zatrzymał” mówi
  „Niepełne”, od którego dnia są policzone zmiany i jakie polecenie da resztę; porównania z poprzednim
  okresem wtedy nie ma;
- folder nie jest repozytorium git: liczba spraw do zrobienia mówi, że nie ma w niej rzeczy, które
  stoją w kodzie wbrew zakazowi albo regule, bo programu nie ma z czym porównać plików;
- pliku nie udało się odczytać (odpowiedzi, zasady klienta, rejestr czynności, ocena skutków, audyt,
  ankieta, plik sprawy, raport przebiegu): każdy taki plik jest sprawą do zrobienia z nazwą, powodem
  i poleceniem, a liczby, które z niego pochodzą, to „brak danych, bo ...”; zero wniosków po terminie
  mówi „bez 1 nieodczytanego pliku”, tak samo na pierwszym ekranie i w części o wnioskach;
- program nie przeczytał żadnego pliku kodu: bez odbiorców w decyzjach „Odbiorcy” to „brak danych”,
  a obok stoi liczba odbiorców wpisanych w rejestrze czynności; z odbiorcami w decyzjach pole mówi
  „odbiorcy wpisani w decyzjach; kodu program nie czytał”, a nie „mogą dostać dane”; liczba spraw do
  zrobienia mówi wtedy, że nie ma w niej miejsc w kodzie wbrew zakazowi albo regule; „Dziś w kodzie
  bez decyzji” to wtedy „brak danych, bo program nie przeczytał tu żadnego pliku kodu”, nigdy zero,
  a w JSON `standing` projektu ma `missing: true` i powód (`why`), bez listy i bez liczby; gdy poza
  tym nic nie czeka, pole „Do zrobienia teraz” mówi „nie wiadomo”, a nie zero;
- ocena skutków ma odpowiedzi nieaktualne po zmianie w projekcie: dużą liczbą jest liczba odpowiedzi
  do ponownej oceny, a liczba ryzyk z oceną 3 lub 4 stoi za nią jako „według dawnych odpowiedzi”;
  gdy są ryzyka bez oceny, dużą liczbą jest ich liczba; gdy ocena nie opisuje żadnego ryzyka, liczby
  nie ma;
- audyt nie ma otwartych działań, ale nie każdy punkt ma aktualną odpowiedź: wiersz mówi „9 z 22
  punktów audytu z aktualną odpowiedzią”, a nie „0 działań”;
- ankieta: wiersz zaczyna się od tego, ile pytań ma odpowiedź („1 z 20 pytań ankiety z odpowiedzią”),
  a dopiero potem mówi, ile odpowiedzi jest potwierdzonych;
- w wybranym okresie historia nie ma żadnej zmiany: pole „Co program zatrzymał” mówi „nie było zmian”,
  a nie „0 zatrzymanych z 0”; gdy kodu program nie czytał, zero zatrzymanych zmian ma dopisek
  „oceniono tylko schemat i zasady”;
- żadnego pola nie ma jeszcze w mapie danych: wiersz o celu i osobie odpowiedzialnej to „brak danych”,
  a nie zero pól bez celu.

### Sprawy, a nie pozycje

Dwanaście odpowiedzi oceny skutków, które jedna zmiana w projekcie zrobiła nieaktualnymi, to nie
dwanaście spraw: jedna osoba przegląda je za jednym razem. Dlatego duża liczba w „Do zrobienia teraz”
liczy sprawy, a obok w nawiasie stoi liczba pozycji na liście. Jedną sprawą są:

- odpowiedzi oceny skutków do ponownej oceny (wszystkie razem), tak samo odpowiedzi audytu;
- pola, których cel jest już w rejestrze czynności i trzeba go tylko przepisać;
- pola z danymi wrażliwymi (art. 9), których rejestr czynności jeszcze nie opisuje;
- pozostałe pola bez celu albo osoby odpowiedzialnej, osobno dla każdej tabeli;
- pola poza mapą danych (jedno uzupełnienie mapy);
- kolumny i tabele do sprawdzenia, czy to dane osobowe.

Każda inna pozycja jest własną sprawą: wniosek osoby, decyzja po terminie, miejsce w kodzie wbrew
zakazowi, plik, którego nie udało się odczytać. Pełna lista pozycji zostaje w części „Co wymaga reakcji
teraz”; grupa, w której spraw jest mniej niż pozycji, zaczyna się od zdania „Do załatwienia za jednym
razem”. W JSON każda grupa w `waiting` ma jak dotąd `items` i dodatkowo `matters`: listę spraw z opisem
i rozmiarem (`size`), a pozycja może mieć `cause` (z jakiego powodu czeka) i `ended` (dzień końca
wyjątku).

Panel nie ma własnych liczb. Każda stoi jeszcze raz w swojej części, z tym, co liczy i skąd pochodzi.
„Zmiany do decyzji człowieka” liczą zmiany, a lista pytań niżej liczy rzeczy: jedna zmiana może mieć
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

### Ocenione dziś, a nie zapisane wtedy

Program nie przechowuje wyników `stonekeep pr`. Dlatego czyta główną linię historii (pierwszego rodzica
każdej wersji) i każdą zmianę ocenia jeszcze raz: obecną wersją programu, według zasad zapisanych w tamtej
wersji i według jej daty. Strona mówi o tym przy liczbach: „Program przeszedł tę historię dziś i ocenił
każdą dawną zmianę tak, jak ocenia nowe. To nie jest zapis tego, co ktoś zobaczył wtedy”.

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

### Dzisiejszy kod wbrew zakazowi albo regule to osobna liczba

Historia mówi, co program zatrzymał jako zmianę. Nie mówi, co stało w kodzie, zanim historia się
zaczęła: sklep, który wgrał cały kod pierwszym commitem, nie ma żadnej zmiany do zatrzymania, a jego kod
może od pierwszego dnia wysyłać telefon klienta do usługi AI wbrew zakazowi. Dlatego strona liczy
osobno dwie rzeczy:

- **zatrzymane jako zmiana**: z historii, w wybranym okresie;
- **w dzisiejszym kodzie, bez zapisanej decyzji**: cały dzisiejszy kod (pliki w folderze, porównane
  z najnowszą wersją) oceniony według dzisiejszych zasad. Strona mówi, czyja to zasada: **zakaz
  z zasad projektu** (zapisał go klient w `stonekeep.change-policy.yaml`) albo **wbudowana reguła
  programu** dla danych o dużej wadze, które wychodzą do zewnętrznego odbiorcy, a nikt o tym nie
  zdecydował: nie ma wyjątku w `stonekeep.change-policy.yaml` ani odbiorcy przy polu
  w `stonekeep.policy.yaml`.

Wyjątek, którego termin minął, nie jest decyzją. Droga, którą obejmował, znów stoi wbrew zakazowi
i liczy się tutaj jako jedna pozycja z oboma faktami: co to za droga i od kiedy wyjątek nie działa
(„wyjątek od tej zasady skończył się 1 grudnia 2026”), z osobą, która za wyjątek odpowiadała. Nie ma
obok drugiej pozycji „wyjątek po terminie”. Wyjątek ważny do dziś jeszcze działa. Wyjątek po terminie
dla drogi, której w dzisiejszym kodzie już nie ma (albo dla innego odbiorcy niż ten w kodzie), niczego
nie obejmuje: to osobna grupa „Wyjątki po terminie, które dziś niczego nie dotyczą”, z jednym krokiem,
czyli usunięciem wyjątku z zasad. Gdy wyjątek wskazuje pole, którego w kodzie nie ma (na przykład po
zmianie nazwy), droga liczy się jak każda inna wbrew zakazowi, a pozycja mówi, że wyjątek niczego nie
obejmuje.

Ta sama rzecz nie jest liczona dwa razy. Jeśli przyniosła ją zmiana z policzonej historii, jest jedną
pozycją z dniem tej zmiany. Gdy dnia nie widać w historii, strona mówi, dlaczego: „od początku
historii” (jest już w pierwszej wersji repozytorium), „starsze niż policzony okres”, „sprzed
policzonych zmian; historia jest niepełna” albo „w plikach, jeszcze w żadnej wersji”. Ta liczba nie
zależy od `--zmiany`, płytkiej kopii ani limitu czasu. Polecenie przy liście to `stonekeep pr --base`
z wersją sprzed najstarszej z tych zmian albo `stonekeep pr --base HEAD`, które złamane zakazy wymienia
pod „Było już wcześniej”.

### Co stało się z zatrzymaną zmianą

Dla pola poza mapą, nowego pola i nowej drogi do odbiorcy program sprawdza późniejsze wersje:

- **usunięte**: w późniejszej wersji tej drogi albo tego pola już nie ma; strona podaje dzień tej wersji;
- **dozwolone pisemną decyzją**: droga została, a w zasadach jest wyjątek dla tego pola i tego odbiorcy (strona
  podaje rolę i termin) albo pole dostało cel i osobę odpowiedzialną;
- **wpisane do mapy danych**: pole poza mapą jest już w mapie;
- **nadal w kodzie**: droga została i nadal łamie zasadę w plikach projektu na dziś; to trafia na
  początek strony, razem z tym, co stoi w kodzie wbrew zakazowi albo regule od dawna (patrz wyżej);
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
tak, jest sprawą do zrobienia („plik nieodczytany”) z powodem i poleceniem; jego nazwę strona podaje
tylko wtedy, gdy nie wygląda na dane osoby, a terminal zawsze.

Wiersze są policzone tak, jak podają je raporty prawdziwych przebiegów. Jeden wniosek może mieć kilka
przebiegów, więc liczba przebiegów nie jest liczbą wniosków. Bez plików spraw terminów nie ma i strona
mówi "brak danych". Raport w starszym formacie, raport, który nie zgadza się sam ze sobą, i uszkodzony
plik są pomijane w liczbach i trafiają na listę spraw do zrobienia, każdy z powodem. Eksportów danych
program nie otwiera, bo zawierają dane osób. Na stronie nie ma numerów spraw ani tekstu powodów
wpisanych przez człowieka. Termin, który minął, strona podaje jako liczbę dni po terminie, a obok
najbliższy termin, który jeszcze nie minął. Stan jednego raportu pokazuje
`stonekeep request-status <raport.json>`.

## Odbiorcy, ocena skutków, audyt, ankieta

- **Odbiorcy**: obok odbiorców z kodu strona pokazuje, czy rejestr czynności (`stonekeep.ropa.yaml`)
  ma odbiorcę o tej nazwie. Nazw z rejestru nie pokazuje, bo wpisuje je człowiek. Nowy w okresie jest
  odbiorca, który na początku okresu nie dostawał żadnych danych osobowych, a na końcu je dostaje, także
  taki, który wraca: tabela mówi wtedy „ponownie od 9 grudnia 2026, wcześniej do 24 lipca 2026”. Gdy
  program nie przeczytał w projekcie żadnego pliku kodu (TypeScript, JavaScript, PHP z sekcją `flows`
  w ustawieniach; Pythona i innych języków nie czyta), odbiorców z kodu nie zna. Jeśli odbiorcy są
  wpisani w decyzjach, strona pokazuje ich jako „wpisanych w decyzjach” i mówi, że kodu nie czytała;
  jeśli nie ma i tych, to „brak danych”, a nie zero. Gdy kod przeczytała, podaje liczbę plików.
- **Pola bez celu**: gdy pole nie ma celu w `stonekeep.policy.yaml`, ale należy do czynności z celem
  w rejestrze czynności, strona mówi „w tym 13 z celem w rejestrze czynności”, a następnym krokiem jest
  przeniesienie tego celu, nie wymyślanie go od nowa. Samego celu strona nie pokazuje.
- **Szczególne kategorie (art. 9)** nigdy nie wchodzą do pól „z celem w rejestrze czynności” tylko
  dlatego, że czynność obejmuje ich tabelę. Takie pole ma własny wiersz, na przykład: „1 pole
  szczególnej kategorii (art. 9): czynność „Realizacja zamówień” obejmuje tabelę, ale nie wymienia tego
  pola i nie podaje wyjątku z art. 9 ust. 2”. Następny krok to dopisanie pola (`fields`) i wyjątku
  (`specialCategoryConditions`) do czynności, a nie przepisanie celu. Pole liczy się dopiero wtedy, gdy
  czynność wymienia je z nazwy i podaje wyjątek.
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
- **Ankieta** (`stonekeep.ankieta.json`): pięć statusów tymi samymi słowami i z tymi samymi liczbami,
  które podaje `stonekeep ankieta status`: potwierdzone, częściowo, brak dowodu, wymaga przeglądu, bez
  oceny. Razem dają liczbę pytań. „Wymaga przeglądu” to także odpowiedź, której dowód się zmienił albo
  wygasł. Na pierwszym ekranie dużą liczbą jest „ile z ilu pytań ma odpowiedź”, bo zero odpowiedzi
  potwierdzonych przy dziewiętnastu pytaniach bez odpowiedzi nie jest wynikiem.

Każdy z tych plików czyta jego własny moduł. Plik uszkodzony albo w nowszej wersji, niż program zna,
jest pomijany w liczbach i staje się sprawą do zrobienia: z nazwą pliku, powodem i poleceniem, które
pokaże miejsce błędu.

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

W JSON (`stonekeep statystyki --json`) każda taka luka jest obiektem z `missing: true`. Oprócz zdania
dla człowieka (`why`) i polecenia (`command`) ma powód, który może odczytać program:

```json
{
  "missing": true,
  "reason": "not-kept",
  "file": "stonekeep.dpia.yaml",
  "why": "w projekcie nie ma pliku stonekeep.dpia.yaml",
  "command": "stonekeep dpia sprawdz"
}
```

| `reason`        | Co znaczy                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `not-kept`      | projekt nie ma takiego pliku i nic go do tego nie zmusza: ocena skutków, audyt, rejestr, ankieta    |
| `not-given`     | źródła nie ma, a program go potrzebuje: mapa danych, plik decyzji, folder wniosków, wyniki `pr`     |
| `unreadable`    | plik jest w projekcie, ale program, który go czyta, odmówił                                         |
| `not-evaluated` | program nie mógł ocenić: brak git, decyzje z błędem, nieprzeczytany kod, ocena skutków bez rejestru |
| `cut`           | ucięło to ograniczenie: w czytanych miesiącach (`--miesiace`) nie ma żadnej wersji                  |

`file` jest tylko wtedy, gdy luka dotyczy jednego pliku, i zawsze jest samą nazwą, bez ścieżki. Wersja
formatu się nie zmieniła: `reason` i `file` są dodatkiem, a plik JSON ze starszej wersji programu może
ich nie mieć. Na stronie luka z powodem `not-kept` nie nazywa się „Brak danych”, tylko „Nie prowadzicie
tego w programie”, z tym samym zdaniem i poleceniem co dotąd; reszta strony jest bez zmian.

Płytka kopia repozytorium (`git clone --depth`) ma część historii, więc liczby są, ale niepełne. Gdy
kopia kończy się w czytanych miesiącach, strona mówi to w polu „Co program zatrzymał” i w sprawach do
zrobienia, podaje dzień, od którego są zmiany, i polecenie `git fetch --unshallow`. Kopia, która sięga
dalej niż czytane miesiące, niczego nie ucina.

Wersji z historii, której program nie umie odczytać, nie zgaduje: liczy ją jako nieodczytaną. Plik
z wynikiem `stonekeep pr` w nieznanej wersji albo uszkodzony jest pominięty; jego nazwę program wypisuje
w terminalu, a na stronie jest tylko liczba takich plików.

`stonekeep pr --zapisz json=stonekeep-przeglady/...` sam zakłada brakujący folder, ale tylko wewnątrz
projektu. Gdy folderu nie ma poza projektem, polecenie mówi to przed porównaniem i niczego nie zakłada.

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
