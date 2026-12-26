# Audyt ochrony danych

`stonekeep audyt` prowadzi audyt ochrony danych w małej firmie, która ma sklep internetowy albo tworzy
oprogramowanie dla innych. Audyt to lista 48 punktów kontrolnych z RODO i z trzech polskich ustaw; firma może dopisać własne. Przy każdym program pokazuje, co widać
w projekcie, a wynik podaje człowiek. Gdy projekt się zmieni, program mówi, które odpowiedzi są starsze
niż projekt.

Polecenie czyta pliki w repozytorium i zapisuje jeden plik, `stonekeep.audyt.yaml`. Niczego nie wysyła,
nie łączy się z siecią i nie zbiera danych o użyciu. **Program nie certyfikuje i nie poświadcza zgodności
z przepisami.** Nie daje punktacji ani procentów, nie sprawdza, czy wskazany dowód istnieje, i nie ocenia,
czy odpowiedź jest słuszna. To nie jest porada prawna.

## Zasady

- **Fakt to nie odpowiedź.** Program pokazuje fakty z plikiem i wierszem: pola z mapy danych, czynności,
  podstawy, odbiorców, przekazania, okresy i środki z rejestru, stan ocen skutków, rejestr podmiotu
  przetwarzającego. Żaden fakt nie odpowiada sam na punkt. Pełny rejestr bez pozycji „TODO” to fakt; czy
  rejestr jest prawdziwy, ocenia człowiek.
- **„Nie sprawdzono” to nie „nic nie znaleziono”.** Gdy pliku nie ma, program pisze, że nie sprawdził,
  i mówi, czego brakuje. Gdy plik jest, a niczego w nim nie ma, pisze, że nic nie znalazł. Raport wymienia
  to, czego program nie sprawdził, na pierwszym ekranie. Tabelę z danymi osobowymi, której nie ma w żadnej
  czynności rejestru, raport też pokazuje tam.
- **Wynik podaje człowiek, z rolą i dniem.** Spełnione, częściowo, niespełnione, nie dotyczy
  (z uzasadnieniem). Bez odpowiedzi punkt ma stan „brak odpowiedzi”. Rola to rola (`--role IOD`), nie
  nazwisko i nie adres e-mail: plik trafia do repozytorium.
- **Osobne role.** Wynik punktu, ustalenie i przyjęcie wykonanego działania mają każde swoją rolę i dzień.
  Program nie zabrania jednej osobie zrobić wszystkiego, bo w małej firmie bywa jedna. Raport mówi wtedy
  wprost: „Wszystko zapisała jedna rola. Nikt inny tego nie sprawdził”. Mówi też, gdy wykonanie przyjęła
  ta sama rola, która działanie wykonywała.
- **Inspektor nie ocenia własnej pozycji.** Pięć punktów dotyczy inspektora ochrony danych (wyznaczenie,
  kontakt, pozycja, zawiadomienie Prezesa UODO, dane na stronie). Gdy odpowiada na nie rola inspektora
  (`IOD`, `inspektor ochrony danych`, `DPO`), program ostrzega, a raport wymienia te punkty z odwołaniem
  do art. 38 ust. 6 RODO, który każe zapewnić, by zadania inspektora nie powodowały konfliktu interesów.
  Program tego nie zabrania; rozpoznaje inspektora po słowach roli, więc inna nazwa roli mu umknie.
- **Odpowiedź wie, kiedy jest nieaktualna.** Każda odpowiedź pamięta stan faktów swojego punktu. Nowy
  odbiorca w rejestrze zestarzeje odpowiedzi o umowach powierzenia i o klauzuli, a odpowiedzi o okresach
  przechowywania nie ruszy.
- **„Zakończony” tylko wtedy, gdy nic nie brakuje.** `stonekeep audyt zakoncz` odmawia z kodem `4`, dopóki
  brakuje odpowiedzi, któraś jest starsza niż projekt albo punkt z wynikiem „częściowo” lub „niespełnione”
  nie ma ustalenia z działaniem naprawczym. Raport nie napisze „Audyt zakończony”, nawet gdy ktoś dopisze
  zakończenie do pliku ręcznie.
- **Działanie w toku nie poprawia wyniku.** Dopóki nikt nie przyjął działania jako wykonanego, punktu nie
  da się ocenić jako „spełnione” ani „nie dotyczy”. Przyjęcie działania też nie zmienia wyniku samo: punkt
  ocenia się ponownie.

## Kolejność pracy

**Najprościej: samo `stonekeep audyt`.** Na terminalu polecenie pyta o rolę i o obszar (jeden z trzynastu,
czternastu z punktami własnymi, albo wszystkie po kolei), a potem prowadzi przez punkty: pytanie, przepis, co jest dowodem, fakty
z projektu, wynik, dowód. Przy wyniku „częściowo” albo „niespełnione” pyta jeszcze o ustalenie, jego wagę,
działanie, rolę odpowiedzialną i termin.

- Na początku polecenie mówi, ile pytań czeka. Punkt to dwa pytania (wynik i dowód albo uzasadnienie),
  ustalenie to pięć. Cały audyt bez ustaleń to 48 punktów, czyli 96 pytań, i dwa na koniec: o zakończenie
  i o dzień następnego audytu. Razem 98; każdy punkt własny dodaje dwa. Jeden obszar ma od dwóch do
  sześciu punktów, czyli od czterech do dwunastu pytań, i tak warto audyt dzielić: obszar na jedno
  posiedzenie.
- Każda odpowiedź jest zapisywana od razu. `k` kończy na dziś, `p` pomija punkt, Ctrl+C niczego nie traci.
  Następne uruchomienie pokazuje tylko to, co zostało.
- Sam Enter nie odpowiada na nic, co jest oceną albo faktem: ani na wynik, ani na termin, ani na pytanie,
  czy działanie wykonano, ani na wagę ustalenia. Pytania tak/nie nie mają odpowiedzi domyślnej. Enter wybiera tylko „wszystkie
  obszary po kolei”.
- W potoku i w CI nie ma kogo pytać: `stonekeep audyt` drukuje stan i następne polecenie.

Polecenia niżej robią to samo krok po kroku i nadają się do skryptów.

```bash
# 1. Co jest do sprawdzenia i co widać w projekcie
stonekeep audyt punkty
stonekeep audyt punkty powierzenie
stonekeep audyt punkt umowy-powierzenia

# 2. Wynik punktu
stonekeep audyt ocen podstawa-prawna spelnione --dowod "Rejestr czynności, przegląd z grudnia 2026 r." --role IOD
stonekeep audyt ocen decyzje-automatyczne nie-dotyczy --reason "Zamówienia zatwierdza pracownik." --role IOD
stonekeep audyt ocen umowy-powierzenia niespelnione --role IOD

# 3. Ustalenie z działaniem naprawczym
stonekeep audyt ustalenie umowy-powierzenia "Z dostawcą hostingu nie ma umowy powierzenia." --waga duza --dzialanie "Zawrzeć umowę i dopisać dostawcę do rejestru." --odpowiada "właściciel sklepu" --termin 2027-01-31 --role IOD
stonekeep audyt termin umowy-powierzenia-1 2027-03-15 --reason "Dostawca odesłał umowę z poprawkami." --role IOD
stonekeep audyt wykonano umowy-powierzenia-1 --dowod "Umowa z 10 marca 2027 r., folder Umowy." --role IOD
stonekeep audyt ocen umowy-powierzenia spelnione --dowod "Umowy z trzema dostawcami, folder Umowy." --role IOD

# 4. Punkt własny firmy
stonekeep audyt wlasny kopie-papierowe "Czy papierowe kopie zamówień są w zamkniętej szafie?" --dlaczego "Wymaga tego umowa z klientem." --zrodlo "umowa z klientem, załącznik o bezpieczeństwie" --role IOD
stonekeep audyt ocen wlasny-kopie-papierowe spelnione --dowod "Szafa w biurze, klucz u kierownika." --role IOD

# 5. Zakończenie, następny audyt, raport
stonekeep audyt zakoncz --role "właściciel sklepu"
stonekeep audyt przeglad --do 2027-12-22 --role "właściciel sklepu"
stonekeep audyt raport -o audyt.html

# 6. W CI, po każdej zmianie
stonekeep audyt sprawdz
```

Gotowy przykład z plikami: [`examples/sklep-rumianek`](../../examples/sklep-rumianek/README.md).

## Punkty kontrolne

| Obszar (`punkty <obszar>`)                                           | Punkty            | Przepisy                                                                                                                                           |
| -------------------------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `podstawy`: podstawy prawne i zasady                                 | 6                 | art. 5 ust. 1 lit. c, art. 6 ust. 1, art. 7, art. 8, art. 9, art. 24                                                                               |
| `informacja`: obowiązki informacyjne                                 | 3                 | art. 12 ust. 1, art. 13, art. 14, art. 21 ust. 2 do 4                                                                                              |
| `rejestr`: rejestr czynności                                         | 3                 | art. 30 ust. 1 do 4                                                                                                                                |
| `powierzenie`: podmioty przetwarzające, współadministratorzy i umowy | 5                 | art. 26 ust. 1 i 2, art. 28 ust. 1 do 4 i 9, art. 29, art. 32 ust. 4                                                                               |
| `zadania`: żądania osób                                              | 6                 | art. 12 ust. 2 do 4 i 6, art. 15 do 20, art. 22                                                                                                    |
| `retencja`: okresy przechowywania                                    | 2                 | art. 5 ust. 1 lit. e, art. 17 ust. 1 lit. a                                                                                                        |
| `bezpieczenstwo`: bezpieczeństwo przetwarzania                       | 4                 | art. 32 ust. 1, 2 i 4, art. 39 ust. 1 lit. b                                                                                                       |
| `naruszenia`: naruszenia ochrony danych                              | 4                 | art. 33 ust. 1 do 3 i 5, art. 34                                                                                                                   |
| `dpia`: ocena skutków                                                | 2                 | art. 35 ust. 1 do 4, 7 i 11                                                                                                                        |
| `iod`: inspektor ochrony danych                                      | 3                 | art. 37 ust. 1 i 7, art. 38 ust. 1 do 3 i 6                                                                                                        |
| `przekazania`: państwa trzecie i przedstawiciel w Unii               | 2                 | art. 27 ust. 1 i 2, art. 44, art. 45 ust. 1, art. 46, art. 49                                                                                      |
| `projektowanie`: ochrona w fazie projektowania i domyślna            | 2                 | art. 25 ust. 1 i 2                                                                                                                                 |
| `polskie`: przepisy polskie                                          | 6                 | ustawa o ochronie danych osobowych art. 10 i 11; Prawo komunikacji elektronicznej art. 398 do 400; Kodeks pracy art. 22(1) do 22(1b), 22(2), 22(3) |
| `wlasne`: punkty własne firmy                                        | ile dopisze firma | źródło podaje firma                                                                                                                                |

Każdy punkt ma pytanie, powód, przepis i opis tego, co jest dowodem: `stonekeep audyt punkt <punkt>`.

Dwa punkty są **dobrą praktyką, nie obowiązkiem z RODO**, i tak są oznaczone w każdym miejscu:
`rejestr-pokrycie` (każda tabela z danymi osobowymi ma czynność w rejestrze) i `szkolenia`. Rozporządzenie
nie nakazuje administratorowi szkoleń wprost; wymienia je w art. 39 ust. 1 lit. b wśród działań, które
monitoruje inspektor.

Warunki z przepisów są w pytaniach i powodach zapisane tak, jak w rozporządzeniu. Polityki ochrony danych
są wymagane, „jeżeli jest to proporcjonalne” (art. 24 ust. 2). Terminy usunięcia i opis środków są
w rejestrze, „jeżeli jest to możliwe” (art. 30 ust. 1 lit. f i g). Zgłoszenie naruszenia następuje „w miarę
możliwości” w 72 godziny (art. 33 ust. 1). Inspektora poza przypadkami z art. 37 ust. 1 wyznaczyć można,
nie trzeba. Formy upoważnienia dla osób z dostępem do danych rozporządzenie nie narzuca.

### Przepisy polskie

Sześć punktów pochodzi z polskich ustaw i jest oznaczonych „obowiązek z ustawy polskiej”:

| Punkt                           | Przepis                                                                    | O co pyta                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `iod-zawiadomienie-uodo`        | art. 10 ust. 1, 4 i 6 ustawy z 10 maja 2018 r. o ochronie danych osobowych | zawiadomienie Prezesa UODO o wyznaczeniu inspektora w 14 dni, tak samo o zmianie danych i odwołaniu                 |
| `iod-dane-na-stronie`           | art. 11 tej ustawy                                                         | imię, nazwisko i e-mail lub telefon inspektora na stronie firmy, niezwłocznie po wyznaczeniu                        |
| `marketing-zgoda`               | art. 398 ust. 1 i 2, art. 400 Prawa komunikacji elektronicznej             | uprzednia zgoda na informację handlową i marketing bezpośredni e-mailem, SMS-em, telefonem                          |
| `cookies`                       | art. 399 ust. 1 do 3, art. 400 Prawa komunikacji elektronicznej            | informacja i zgoda, zanim strona zapisze coś, co nie jest konieczne do żądanej usługi                               |
| `dane-kandydatow-i-pracownikow` | art. 22(1) § 1 do 4, art. 22(1a), art. 22(1b) Kodeksu pracy                | tylko dane z listy Kodeksu, inne za zgodą, której brak niczym nie grozi                                             |
| `monitoring-pracownikow`        | art. 22(2) § 1, 3 i 6 do 9, art. 22(3) Kodeksu pracy                       | cele i zakres monitoringu w regulaminie albo obwieszczeniu, informacja 2 tygodnie wcześniej, nagrania do 3 miesięcy |

Zapis `22(1)` oznacza artykuł 22 z indeksem górnym 1. Do tego trzy punkty z RODO, które często są „nie
dotyczy”, ale trzeba to powiedzieć świadomie: `zgoda-dziecka` (art. 8: zgoda dziecka poniżej 16 lat przy
usługach oferowanych bezpośrednio dzieciom; polska ustawa w tekście jednolitym z 2019 r. nie obniża tego
wieku), `wspoladministratorzy` (art. 26) i `przedstawiciel-w-unii` (art. 27).

Czego w tym obszarze **nie ma**, bo nie przeczytaliśmy przepisu w urzędowym tekście: okresów
przechowywania akt pracowniczych i dokumentów księgowych, zakładowego funduszu świadczeń socjalnych,
zgłoszeń sygnalistów, definicji informacji handlowej z ustawy o świadczeniu usług drogą elektroniczną,
praw konsumenta i przepisów branżowych (na przykład o dokumentacji medycznej). Kto tego potrzebuje,
dopisuje punkt własny.

### Punkty własne

`stonekeep audyt wlasny <nazwa> "<pytanie?>" --dlaczego "…" --zrodlo "…" --role <rola>` dodaje punkt firmy:
wymóg z umowy z klientem, z normy, z przepisu branżowego albo z decyzji zarządu. Punkt dostaje nazwę
`wlasny-<nazwa>` i w każdym miejscu oznaczenie „punkt własny firmy, nie z listy programu”. Obowiązują go
te same zasady: wynik z rolą i dniem, dowód, ustalenie przy złym wyniku, audytu nie da się zakończyć bez
odpowiedzi. Program nie ma do niego faktów z projektu i nie sprawdzał jego źródła. Punkt bez odpowiedzi
i bez ustalenia zdejmuje `stonekeep audyt wlasny <nazwa> --usun --role <rola>`; punkt z odpowiedzią
zostaje w audycie. Punkt dodany po zakończeniu sprawia, że audyt nie jest już zakończony.

Punkt, który firmy nie dotyczy (na przykład rejestr podmiotu przetwarzającego w sklepie, który nie
przetwarza danych dla innych), dostaje wynik `nie-dotyczy` z uzasadnieniem. Program podpowiada, kiedy
punkt zwykle nie dotyczy, ale nie rozstrzyga tego sam.

## Fakty z projektu

| Fakt                                         | Skąd                                                   | Kiedy „nie sprawdzono” |
| -------------------------------------------- | ------------------------------------------------------ | ---------------------- |
| pola i tabele z danymi osobowymi             | `stonekeep-datamap.json`, plik i wiersz schematu       | nie ma mapy danych     |
| pola z danymi szczególnych kategorii         | mapa danych i wyjątek z art. 9 ust. 2 w rejestrze      | nie ma mapy danych     |
| czynności, cele i podstawy, kategorie danych | `stonekeep.ropa.yaml`, wiersz czynności                | nie ma rejestru        |
| odbiorcy danych                              | rejestr i `stonekeep.policy.yaml`                      | nie ma rejestru        |
| przekazania, okresy, środki, inspektor       | rejestr                                                | nie ma rejestru        |
| otwarte pozycje rejestru                     | rejestr porównany z mapą: „TODO”, tabele bez czynności | nie ma rejestru        |
| stan ocen skutków                            | `stonekeep.dpia.yaml` ([dpia.md](dpia.md))             | nie ma rejestru        |
| rejestr podmiotu przetwarzającego            | `stonekeep.ropa-processor.yaml`                        | nie ma tego pliku      |
| reguły przechowywania                        | plik podany przez `--reguly`                           | nie podano opcji       |
| możliwe drogi danych w kodzie                | raport `stonekeep flows` podany przez `--drogi`        | nie podano opcji       |

Jedenaście punktów z listy programu i każdy punkt własny nie mają żadnych faktów z projektu (na przykład próba odtworzenia kopii zapasowej albo
rejestr naruszeń): program mówi to przy punkcie, a ocena opiera się wtedy wyłącznie na dowodzie, który
wskaże człowiek. Takie odpowiedzi nie starzeją się po zmianie w projekcie; starzeją się w dniu następnego
audytu.

## Kiedy odpowiedź jest nieaktualna

`stonekeep audyt sprawdz` porównuje fakty, na których podano każdą odpowiedź, z faktami z dzisiaj
i wymienia, co doszło i czego już nie ma.

| Zmiana                                                     | Co trzeba przejrzeć                                                                                                                    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| nowa kolumna z danymi osobowymi                            | minimalizacja, ochrona w fazie projektowania i domyślna                                                                                |
| nowa tabela z danymi osobowymi                             | to samo oraz dostęp i kopia, sprostowanie i usunięcie, pokrycie rejestru                                                               |
| nowa kategoria danych w czynności                          | zasady, środki bezpieczeństwa, zawiadamianie osób                                                                                      |
| nowe pole z danymi o zdrowiu                               | dane szczególne, potrzeba oceny skutków, wyznaczenie inspektora                                                                        |
| nowy albo usunięty odbiorca                                | klauzula, rejestr, wybór dostawców, umowy powierzenia, powiadamianie odbiorców, naruszenie u dostawcy, przekazania, faza projektowania |
| zmiana okresu w rejestrze                                  | klauzula, rejestr, okresy, usuwanie po okresie, sprostowanie i usunięcie                                                               |
| ocena skutków przestała być aktualna albo minął jej termin | oba punkty o ocenie skutków                                                                                                            |
| pojawił się albo zniknął plik, z którego są fakty          | punkty, które z niego korzystają                                                                                                       |
| minął dzień następnego audytu                              | każda odpowiedź sprzed tego dnia                                                                                                       |

Odpowiedź, która nadal jest prawdziwa, potwierdza `stonekeep audyt potwierdz <punkt>... --role …`. Wyniku
„nie dotyczy” potwierdzić się nie da: po zmianie faktów podaje się go od nowa, z uzasadnieniem. Gdy
polecenie odmówi dla jednego punktu, nie zapisuje żadnego.

Fakty z opcji (`--drogi`, `--reguly`) nie starzeją odpowiedzi, gdy raz je podano, a raz nie: program
pisze wtedy, że ich nie porównał.

Kody wyjścia `sprawdz`:

| Kod | Znaczenie                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `0` | audyt zakończony, każda odpowiedź dotyczy obecnego stanu projektu, żadne działanie nie jest po terminie                                      |
| `1` | odpowiedź jest starsza niż projekt, działanie naprawcze jest po terminie, minął dzień następnego audytu albo zakończenie nie pasuje do pliku |
| `2` | błąd użycia albo plik odpowiedzi, którego nie da się odczytać                                                                                |
| `4` | nic się nie zestarzało, ale audyt nie jest zakończony (z `--tylko-zmiany` ten przypadek daje `0`)                                            |

## Ustalenia i działania naprawcze

Ustalenie należy do punktu i ma: co stwierdzono, wagę, działanie naprawcze, rolę, która je wykonuje,
termin i rolę, która ustalenie zapisała. Wagę podaje człowiek słowem: `duza`, `srednia` albo `mala`.
Program jej nie zgaduje i nie ma wartości domyślnej; nie jest liczbą i nie wchodzi do żadnego rachunku.
Służy kolejności: raport i `sprawdz` pokazują najpierw działania po terminie, potem według wagi, potem
według terminu. `stonekeep audyt termin` przesuwa termin i zostawia w pliku poprzedni
dzień z powodem; raport pokazuje, ile razy termin przesunięto. `stonekeep audyt wykonano` zapisuje, kto
przyjął działanie jako wykonane i na jakim dowodzie.

Działanie po terminie widać w `sprawdz` (kod `1`) i w nagłówku raportu: zamiast „Audyt zakończony” stoi
tam „Audyt zakończony, ale 1 działanie naprawcze jest po terminie”, a strona HTML nie ma wtedy spokojnego
znaku zakończenia. Audyt z działaniami w toku pozostaje zakończony: stwierdza stan, a działania mają swoje
terminy.

## Raport

`stonekeep audyt raport` drukuje Markdown, z `-o audyt.html` samodzielną stronę HTML bez skryptów
i odwołań do sieci. Kolejność jest dla czytelnika:

1. stan i zastrzeżenie, że program niczego nie poświadcza;
2. „W skrócie” na jednym ekranie: co jest otwarte (każda liczba osobno, także zero: punkty bez odpowiedzi,
   odpowiedzi do przejrzenia, działania w toku i po terminie), działania po terminie, punkty z wynikiem
   „niespełnione” i „częściowo” wymienione pytaniem, kto audytował i kiedy, podział ról, porównanie
   z poprzednim zakończeniem, tabele poza rejestrem, czego program nie sprawdził, dzień następnego audytu;
3. ustalenia z działaniami: pytanie punktu, stan, waga, co stwierdzono, działanie, kto odpowiada i termin;
4. porównanie z poprzednim zakończeniem, jeśli jest;
5. odpowiedzi do ponownego przejrzenia i punkty bez odpowiedzi, jeśli są;
6. załącznik 1: wszystkie punkty z wynikiem, rolą, dniem i dowodem;
7. załącznik 2: fakty z projektu z plikiem i wierszem.

Raport nie zawiera punktacji, procentu ani oceny ogólnej. Liczby w skrócie mówią, ile punktów ma dany
wynik; nie są miarą zgodności i nie należy ich tak czytać.

## Porównanie z poprzednim zakończeniem

`zakoncz` zapisuje obok zakończenia same wyniki punktów z tego dnia. Gdy audyt zostanie zakończony
ponownie innego dnia, poprzednie zakończenie zostaje w pliku jako `previous`: kto, kiedy i wyniki. Raport
mówi wtedy, które punkty mają wynik lepszy, które gorszy, które są nowe (punkt dopisany później albo
pierwsza odpowiedź) i które zmieniły zakres (z „nie dotyczy” albo na „nie dotyczy”; to ani lepiej, ani
gorzej). Przed nowym zakończeniem porównanie odnosi się do ostatniego zakończenia.

Program przechowuje tylko wyniki jednego wcześniejszego zakończenia. Treści dawnych odpowiedzi, dowody
i starsze audyty są w historii repozytorium. Zakończenie tego samego dnia po raz drugi to ten sam audyt
i niczego nie przesuwa. „Lepiej 1, gorzej 0” to wykaz zmian, nie ocena firmy.

## Plik `stonekeep.audyt.yaml`

Jeden plik na projekt, do przeglądu w git. Program zapisuje go w całości i zawsze w tej samej kolejności,
więc te same odpowiedzi dają ten sam plik. Komentarze dopisane ręcznie nie zostają.

- `own`: punkty własne firmy.
- `controls`: odpowiedzi. `seen` mówi, na jakim stanie faktów podano odpowiedź.
- `findings`: ustalenia, nazwane `<punkt>-<numer>`, z wagą (`severity`).
- `states`: stany faktów. Nazwa stanu to skrót jego treści. Stan zmieniony ręcznie, odpowiedź, która
  wskazuje stan nieobecny w pliku, nieznany punkt albo „spełnione” bez dowodu to błąd (kod `2`), a nie
  pusty audyt.
- `closed`: kto i kiedy zakończył audyt, wyniki punktów z tego dnia (`results`) oraz odcisk wszystkich
  odpowiedzi, ustaleń, punktów własnych i wyników poprzedniego zakończenia, razem z autorem, dniem, wagą,
  terminem i przyjęciem każdego działania. Zmiana w pliku obok programu sprawia, że zakończenie
  przestaje pasować: `sprawdz` kończy się kodem `1`, a raport nie mówi „Audyt zakończony”.

- `previous`: wyniki poprzedniego zakończenia. Gdy bieżące zakończenie już nie pasuje do pliku, jego
  zapisanych wyników nic nie chroni przed poprawką w edytorze: pokazuje ją tylko historia repozytorium.

**Odcisk nie jest podpisem.** Kto umie policzyć odcisk, umie go podrobić. Odcisk chroni przed pomyłką
i przed cichą poprawką w edytorze, nie przed kimś, kto chce oszukać. Kto i kiedy zmienił plik, pokazuje
historia repozytorium, a podpisany raport robi [`stonekeep report`](podpis-raportu.md).

**Dwie gałęzie.** Odpowiedzi na różne punkty scalają się bez konfliktu, bo leżą w różnych wierszach, a ten
sam stan faktów ma w obu gałęziach tę samą nazwę. Zakończenie zapisane w jednej gałęzi nie obejmuje
odpowiedzi z drugiej: po scaleniu audyt nie jest zakończony, dopóki ktoś nie zakończy go ponownie. Dwie
różne odpowiedzi na ten sam punkt to konflikt w git; plik ze znacznikami konfliktu albo z tym samym
punktem dwa razy program odrzuca z kodem `2` i mówi, co zrobić.

## Źródła prawa i co sprawdzono

Sprawdzone 26 grudnia 2026 r. Program nie pobiera tych stron.

| Źródło                                                                | Co z niego wzięto                                                                                                                                                                                                                                                                                                                                                                                                             | Gdzie czytano                                                                                                                                                         |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RODO, rozporządzenie (UE) 2016/679, tekst polski                      | art. 5, 6 ust. 1, 7 ust. 1 i 3, 8 ust. 1 i 2, 9 ust. 1 i 2, 12 ust. 1 do 6, 13, 14 ust. 1 do 3 i 5, 15 ust. 1 i 3, 16, 17 ust. 1 do 3, 18 ust. 1, 19, 20 ust. 1, 21 ust. 1 do 4, 22 ust. 1 do 3, 24, 25, 26 ust. 1 do 3, 27 ust. 1 do 3, 28 ust. 1 do 4 i 9, 29, 30, 32, 33, 34, 35 ust. 1 do 4, 7, 9 i 11, 36 ust. 1, 37 ust. 1, 2 i 4 do 7, 38 ust. 1 do 6, 39, 44, 45 ust. 1, 46 ust. 1 do 3, 47 ust. 1, 48, 49 ust. 1 i 6 | polski tekst z Dz. Urz. UE L 119 z 4.5.2016 w kopii Urzędu Publikacji UE: `publications.europa.eu/resource/cellar/3e485e15-11bd-11e6-ba9a-01aa75ed71a1.0018.03/DOC_1` |
| Ustawa z 10 maja 2018 r. o ochronie danych osobowych, tekst jednolity | art. 8 do 11a w całości; przeszukano cały tekst pod kątem wieku dziecka                                                                                                                                                                                                                                                                                                                                                       | Dz. U. z 2019 r. poz. 1781: `dziennikustaw.gov.pl/D2019000178101.pdf`                                                                                                 |
| Ustawa z 12 lipca 2024 r. Prawo komunikacji elektronicznej            | art. 398 do 401 w całości                                                                                                                                                                                                                                                                                                                                                                                                     | Dz. U. z 2024 r. poz. 1221: `dziennikustaw.gov.pl/D2024000122101.pdf`                                                                                                 |
| Ustawa z 26 czerwca 1974 r. Kodeks pracy, tekst jednolity             | art. 22(1), 22(1a), 22(1b), 22(2), 22(3) w całości                                                                                                                                                                                                                                                                                                                                                                            | Dz. U. z 2025 r. poz. 277: `dziennikustaw.gov.pl/D2025000027701.pdf`                                                                                                  |

Czego nie sprawdzono albo co jest nasze:

- **Sposób czytania.** Tekst czytano maszynowo, częściami, i pytano o każdy przepis z listy; krótkie cytaty
  w powodach punktów pochodzą z tych odpowiedzi. Nikt nie porównał każdego zdania z wydrukiem Dziennika
  Urzędowego. Przed użyciem w sporze przepis trzeba przeczytać w źródle.
- **eur-lex.europa.eu i isap.sejm.gov.pl** nie dały się odczytać maszynowo; nie próbowano ich ponownie.
  **api.sejm.gov.pl** (ELI) nie odpowiedział 26 grudnia 2026 r.: przekroczony czas połączenia. Sprostowań
  do polskiego tekstu RODO nie porównano.
- **Polskie ustawy czytano w Dzienniku Ustaw** (pliki PDF z dziennikustaw.gov.pl, tekst wyjęty z pliku
  i przeczytany w całości w miejscach, które cytują punkty). To teksty z dnia ogłoszenia: tekst jednolity
  ustawy o ochronie danych z 2019 r., ustawa Prawo komunikacji elektronicznej z 2024 r. w brzmieniu
  pierwotnym, tekst jednolity Kodeksu pracy z lutego 2025 r. **Zmian ogłoszonych później nie sprawdzano.**
  Przed użyciem trzeba porównać z aktualnym brzmieniem.
- **Wieku zgody dziecka** szukano w tekście jednolitym ustawy o ochronie danych z 2019 r.: nie ma tam
  przepisu, który obniża granicę 16 lat z art. 8 RODO. Innych ustaw pod tym kątem nie przeszukano.
- **Art. 27 ust. 2 RODO** (wyjątki od obowiązku wyznaczenia przedstawiciela) i art. 26 ust. 2 i 3 widzieliśmy
  w źródle we fragmentach; powód punktu streszcza je własnymi słowami.
- **Nie czytano**: ustawy o świadczeniu usług drogą elektroniczną (definicja informacji handlowej, do
  której odsyła art. 398), ustawy o zwalczaniu nieuczciwej konkurencji, przepisów o aktach pracowniczych,
  rachunkowości, sygnalistach, prawach konsumenta ani przepisów branżowych. Punktów z nich nie ma.
- **Wytycznych EROD i decyzji Prezesa UODO nie czytano** dla tego modułu. Pytania nie rozstrzygają sporów
  interpretacyjnych, na przykład kiedy dostawca jest podmiotem przetwarzającym, a kiedy odrębnym
  administratorem.
- **Wybór 48 punktów, podział na obszary, sformułowania pytań i opisy dowodów są nasze.** To nie jest
  urzędowa lista kontrolna ani norma. Punkt może być prostszy niż przepis; przepis ma pierwszeństwo.
- **Dzień następnego audytu** to ustalenie firmy. Rozporządzenie nie podaje okresu; mówi o przeglądach
  środków „w razie potrzeby” (art. 24 ust. 1) i o regularnym testowaniu (art. 32 ust. 1 lit. d).
- **Zmiany w RODO.** Wniosek Komisji z 19 listopada 2025 r. („cyfrowy omnibus”) opisują [prawo.md](prawo.md)
  i [dpia.md](dpia.md). Program opisuje rozporządzenie w brzmieniu z Dz. Urz. UE L 119; stanu tej procedury
  dla tego modułu nie sprawdzano ponownie.

## Ograniczenia

- Fakty są tak dobre jak mapa danych i rejestr. Pola, którego skaner nie rozpoznał, nie ma wśród faktów.
- Program nie widzi dokumentów poza repozytorium: umów, klauzul na stronie, rejestru naruszeń, szkoleń.
  Dowód to zdanie człowieka o tym, gdzie dokument jest. Nikt go tu nie otwiera i nie sprawdza.
- Pytań z listy programu nie da się zmienić ani wyłączyć (punkt, który nie dotyczy firmy, dostaje wynik
  „nie dotyczy” z uzasadnieniem); nie ma profili dla branż ani dla podmiotów publicznych. Punkt własny
  nie ma faktów z projektu.
- Jeden plik to jeden audyt i wyniki jednego wcześniejszego zakończenia. Starsze audyty to historia pliku
  w git; nie ma wykresu zmian w czasie.
- Waga ustalenia to trzy słowa. Nie ma macierzy ryzyka ani opisu metody doboru próby.
- Rolę inspektora program rozpoznaje po słowach (`IOD`, `inspektor ochrony danych`, `DPO`). Rola nazwana
  inaczej nie wywoła ostrzeżenia o ocenie własnej pozycji.
- Faktem o inspektorze jest to, czy rejestr go wymienia, i odcisk tego wpisu. Nazwiska program w raporcie
  nie drukuje.
- Program nikogo nie zawiadamia o terminach: mówi o nich wtedy, gdy ktoś uruchomi `sprawdz`, na przykład
  w CI.
- Ustalenia nie da się usunąć poleceniem. Wpisane omyłkowo zamyka się przez `wykonano` z wyjaśnieniem.
- Raport jest po polsku.
