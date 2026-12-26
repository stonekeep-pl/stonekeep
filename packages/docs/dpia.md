# Ocena skutków dla ochrony danych i analiza ryzyka

`stonekeep dpia` pomaga odpowiedzieć na trzy pytania o każdą czynność z rejestru czynności
przetwarzania: czy ocena skutków dla ochrony danych (art. 35 RODO, „DPIA") jest potrzebna, jakie ryzyko
grozi osobom i co z nim zrobiono, a po każdej zmianie w projekcie: która część oceny jest starsza niż
projekt.

Polecenie czyta pliki w repozytorium i zapisuje jeden plik, `stonekeep.dpia.yaml`. Niczego nie wysyła, nie
łączy się z siecią i nie zbiera danych o użyciu. Nie ocenia, czy odpowiedzi są słuszne, i nie stwierdza
zgodności z RODO. Dokument, który drukuje, jest projektem dla człowieka. To nie jest porada prawna.

## Zasady

- **Fakty bierze z projektu.** Pola i tabele z mapy danych (`stonekeep-datamap.json`), cele, podstawy,
  odbiorców, przekazania, okresy i zabezpieczenia z rejestru czynności (`stonekeep.ropa.yaml`), odbiorców
  pojedynczych pól z polityki pól (`stonekeep.policy.yaml`). Każdy fakt ma źródło: plik i wiersz albo
  nazwę pliku rejestru. Faktów nie wpisuje się ręcznie do oceny.
- **Ocenia człowiek.** Program pyta tylko o to, czego z projektu nie widać: opis i skalę, niezbędność,
  prawdopodobieństwo i wagę, środki, zalecenia inspektora, decyzję. Każda odpowiedź ma rolę (`--role IOD`)
  i dzień. To rola, nie nazwisko i nie adres e-mail: plik trafia do repozytorium.
- **Żadnego automatycznego wyniku.** Wstępna ocena mówi „wskazuje na potrzebę", „nie wskazuje" albo „brak
  odpowiedzi". Ryzyka program proponuje z faktów, ale poziomu nie wylicza i niczego nie mnoży.
- **Wie, kiedy jest nieaktualna.** Każda odpowiedź pamięta stan faktów, na którym ją podano. Po zmianie
  danych albo odbiorców `stonekeep dpia sprawdz` wymienia odpowiedzi do ponownego przejrzenia razem
  z przyczyną. Pozostałe zostają aktualne.
- **„Zakończona" tylko wtedy, gdy nic nie brakuje.** `stonekeep dpia zakoncz` odmawia z kodem `4`, dopóki
  brakuje wymaganej odpowiedzi albo któraś jest starsza niż projekt. Dokument nie wydrukuje „Ocena
  zakończona", nawet gdy ktoś dopisze decyzję do pliku ręcznie.

## Kolejność pracy

Potrzebne są mapa danych (`stonekeep scan`) i rejestr czynności (`stonekeep ropa --init`).

**Najprościej: samo `stonekeep dpia`.** Na terminalu polecenie pyta, o którą czynność chodzi i jaka jest
twoja rola, a potem prowadzi po kolei: pytania wstępnej oceny, decyzja, opis, ryzyka, inspektor, art. 36,
zakończenie i dzień następnego przeglądu. Po zmianie w projekcie pokazuje, co się zmieniło, i pyta, czy
dotychczasowa odpowiedź nadal jest prawdziwa.

- Każda odpowiedź jest zapisywana od razu. `k` kończy na dziś, `p` pomija pytanie, Ctrl+C niczego nie
  traci. Następne uruchomienie wraca do miejsca, w którym skończyłeś.
- Sam Enter nigdy nie odpowiada na pytanie, które wymaga oceny: polecenie pyta jeszcze raz. Enter kończy
  tylko listę środków albo wybór, który niczego nie ocenia.
- W potoku i w CI nie ma kogo pytać: `stonekeep dpia` drukuje stan każdej czynności i następne polecenie.

```bash
stonekeep dpia
```

Polecenia niżej robią to samo krok po kroku i nadają się do skryptów.

```bash
# 1. Czy ocena jest potrzebna
stonekeep dpia wstepna
stonekeep dpia wstepna zlecenia-nfz
stonekeep dpia kryterium zlecenia-nfz duza-skala nie --role IOD --uwaga "około 400 zleceń rocznie"
stonekeep dpia kryterium zlecenia-nfz pozostale nie --role IOD
stonekeep dpia potrzeba zlecenia-nfz tak --role "właściciel sklepu" --reason "dane o zdrowiu pacjentów"

# 2. Czego program nie wie
stonekeep dpia pytania zlecenia-nfz
stonekeep dpia odpowiedz zlecenia-nfz niezbednosc "PESEL i rozpoznanie są wymagane do rozliczenia refundacji." --role IOD

# 3. Ryzyko dla osób
stonekeep dpia ryzyka zlecenia-nfz
stonekeep dpia ryzyko zlecenia-nfz zdrowie --prawdopodobienstwo 2 --waga 4 --srodek "rozpoznanie tylko w widoku zlecenia" --po-prawdopodobienstwo 1 --po-waga 4 --role IOD
stonekeep dpia ryzyko zlecenia-nfz dane-wrazliwe-u-odbiorcy --nie-dotyczy --reason "jedynym odbiorcą jest NFZ" --role IOD
stonekeep dpia ryzyko zlecenia-nfz --dodaj "Pomylenie pacjentów" --skutek "Wyrób dostaje inna osoba" --prawdopodobienstwo 2 --waga 3 --po-prawdopodobienstwo 2 --po-waga 3 --role IOD

# 4. Inspektor, art. 36, decyzja, dokument
stonekeep dpia iod zlecenia-nfz "Bez zastrzeżeń." --role IOD
stonekeep dpia konsultacje zlecenia-nfz nie --role "właściciel sklepu" --reason "po środkach nie zostaje wysokie ryzyko"
stonekeep dpia zakoncz zlecenia-nfz --role "właściciel sklepu"
stonekeep dpia przeglad zlecenia-nfz --do 2027-12-21 --role IOD
stonekeep dpia dokument zlecenia-nfz --format html -o ocena-zlecenia-nfz.html

# 5. W CI, po każdej zmianie
stonekeep dpia sprawdz
```

Gotowy przykład z plikami: [`examples/sklep-rumianek`](../../examples/sklep-rumianek/README.md).

## Czy ocena jest potrzebna

Program zadaje 14 pytań i z odpowiedzi składa 24 kryteria z trzech źródeł: trzy przypadki z art. 35 ust. 3
RODO, dwanaście kryteriów z wykazu Prezesa UODO i dziewięć z wytycznych WP 248 rev.01.

Na jedno pytanie umie odpowiedzieć sam: czy czynność obejmuje dane szczególnych kategorii. Odpowiada „tak",
gdy mapa danych ma w tej czynności pole kategorii „zdrowie" albo „szczególne kategorie", i pokazuje które.
„Nie" z mapy nie wynika nigdy: mapa nie widzi treści pól ani danych o wyrokach. Jeśli człowiek odpowie
„nie", a mapa ma takie pole, liczy się mapa, a program pokazuje sprzeczność. Na pozostałe pytania (skala,
profilowanie, monitorowanie, osoby wymagające opieki, nowe rozwiązania i inne) odpowiada człowiek.

Wynik:

| Wynik                | Kiedy                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| wskazuje na potrzebę | spełniony przypadek z art. 35 ust. 3 albo co najmniej dwa kryteria z wykazu UODO albo z WP 248      |
| brak odpowiedzi      | powyższe nie zachodzi, a na któreś pytanie nikt nie odpowiedział (albo odpowiedział „nie-ustalono") |
| nie wskazuje         | na każde pytanie jest odpowiedź i powyższe nie zachodzi                                             |

To wskazanie, a nie rozstrzygnięcie. Oba źródła mówią, że dwa kryteria wystarczają „co do zasady" („in
most cases") i że administrator może uznać ocenę za potrzebną także przy jednym. Dlatego decyzję zapisuje
człowiek, z uzasadnieniem: `stonekeep dpia potrzeba <czynność> tak|nie --role … --reason …`. Decyzja „nie"
wbrew wskazaniu jest możliwa, ale program mówi to głośno. WP 248 zaleca udokumentować powody
nieprzeprowadzenia oceny razem z opinią inspektora; uzasadnienie w pliku temu służy.

Trzy kryteria program odwzorowuje szerzej niż ich treść (art. 35 ust. 3 lit. a, UODO nr 1 i nr 3): pytanie
jest prostsze niż przepis, więc „tak" może paść tam, gdzie kryterium nie jest spełnione. Wynik i dokument
oznaczają je uwagą „przeczytaj je w źródle".

## Pytania do człowieka

| Pytanie       | O co chodzi                                                         | Część dokumentu           |
| ------------- | ------------------------------------------------------------------- | ------------------------- |
| `opis`        | jak przebiega przetwarzanie, kto ma dostęp                          | art. 35 ust. 7 lit. a     |
| `skala`       | ile osób, jak długo, w jakim kontekście                             | art. 35 ust. 7 lit. a     |
| `interes`     | prawnie uzasadniony interes (tylko gdy jest podstawą w rejestrze)   | art. 35 ust. 7 lit. a     |
| `niezbednosc` | czy każda kategoria danych jest potrzebna do celu i przez ten okres | art. 35 ust. 7 lit. b     |
| `prawa`       | jak osoby są informowane i jak realizują swoje prawa                | art. 35 ust. 7 lit. b i d |
| `opinie-osob` | czy zasięgnięto opinii osób albo dlaczego nie (art. 35 ust. 9)      | udział                    |

## Ryzyko dla osób

Ryzyka dotyczą ludzi, nie firmy: co może spotkać osobę, której dane dotyczą. Trzy są zawsze (nieuprawniony
dostęp, niepożądana zmiana, utrata danych; tak je nazywa załącznik 2 do WP 248). Pozostałe program
proponuje z faktów i przy każdym pokazuje, z których:

| Ryzyko                                                     | Kiedy program je proponuje                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| `zdrowie`                                                  | pole kategorii „zdrowie" albo „szczególne kategorie"       |
| `tozsamosc`                                                | numer identyfikacyjny (PESEL, dowód)                       |
| `finanse`                                                  | dane finansowe                                             |
| `konto`                                                    | dane logowania                                             |
| `kontakt`, `adres`                                         | dane kontaktowe, lokalizacja                               |
| `dane-wrazliwe-u-odbiorcy`                                 | dane wrażliwe i co najmniej jeden odbiorca                 |
| `poza-eog`                                                 | przekazanie do państwa trzeciego w rejestrze               |
| `bez-okresu`                                               | brak okresu przechowywania w rejestrze                     |
| `dane-w-logach`, `usluga-ai`, `nieznany-odbiorca-w-kodzie` | tylko z raportem `stonekeep flows` podanym przez `--drogi` |

Własne ryzyko dodaje `--dodaj`. Ryzyko, które nie dotyczy czynności, zamyka `--nie-dotyczy --reason`.

Środek, który jeszcze nie działa, dostaje termin i rolę osoby, która za niego odpowiada. Obie opcje
dotyczą środka podanego tuż przed nimi:

```bash
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --prawdopodobienstwo 2 --waga 3 --srodek "PESEL zamaskowany w panelu" --srodek "szyfrowanie kolumny z numerem PESEL" --termin 2027-03-31 --odpowiada programista --po-prawdopodobienstwo 1 --po-waga 3 --role IOD
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --wykonano 2 --role IOD
```

Dokument i `sprawdz` pokazują środki w toku z terminem. Gdy termin minie, `sprawdz` kończy się kodem `1`,
a ocena przestaje być „zakończona”: ocena po środkach liczyła na środek, którego nie ma. `--wykonano <nr>`
zapisuje, że środek działa; zalecenia inspektora i decyzja nie wymagają wtedy ponownego potwierdzenia.

Skala ma cztery stopnie, osobno dla prawdopodobieństwa i dla wagi skutku, osobno przed środkami i po nich.
Znaczenie stopni jest wypisane w dokumencie. Program sprawdza tylko spójność: obie wartości są wymagane,
wartość po środkach nie może być wyższa niż przed nimi, a bez środków nie może być niższa. Jedna umowa
dokumentu: ryzyko, które po środkach ma prawdopodobieństwo i wagę co najmniej 3, dostaje oznaczenie
„wskazuje na wysokie ryzyko szczątkowe" obok pytania o art. 36. Odpowiedź na to pytanie i tak daje człowiek.

## Kiedy ocena jest nieaktualna

Art. 35 ust. 11 każe dokonać przeglądu „przynajmniej gdy zmienia się ryzyko". `stonekeep dpia sprawdz`
porównuje fakty, na których podano każdą odpowiedź, z faktami z dzisiaj:

| Zmiana w projekcie                            | Co trzeba przejrzeć                                                               |
| --------------------------------------------- | --------------------------------------------------------------------------------- |
| nowa kolumna w kategorii, która już była      | niezbędność i ryzyka tej kategorii                                                |
| nowa kategoria danych                         | opis, skala, niezbędność, trzy ryzyka ogólne; nowe ryzyko czeka na pierwszą ocenę |
| nowy odbiorca albo usunięty odbiorca          | opis, prawa osób, ryzyka ujawnienia                                               |
| nowe przekazanie do państwa trzeciego         | opis, ryzyka ujawnienia i ryzyko `poza-eog`                                       |
| zmiana celu, podstawy albo okresu w rejestrze | odpowiedzi, które się na nich opierają                                            |
| zmienił się zestaw spełnionych kryteriów      | decyzja, czy ocena jest potrzebna                                                 |
| tabela zmieniła nazwę, kolumny te same        | nic; polecenie odnotowuje zmianę nazwy                                            |
| czynności nie ma już w rejestrze              | cała ocena; polecenie mówi, w których czynnościach są teraz jej pola              |

Zalecenia inspektora, odpowiedź o art. 36 i decyzja o zakończeniu dotyczą całości. Gdy którakolwiek
odpowiedź pod nimi się zmieni, wymagają potwierdzenia, ale dopiero po niej.

Odpowiedź, która po zmianie nadal jest prawdziwa, potwierdza `stonekeep dpia potwierdz <czynność> <część>
--role …`. Inną trzeba podać od nowa. Po podziale czynności `stonekeep dpia przenies <stara> <nowa>`
przenosi odpowiedzi do nowej czynności jako wymagające sprawdzenia; opinia inspektora i decyzja nie
przechodzą, bo dotyczyły innej czynności.

### Przegląd, czyli to, czego program nie widzi

Dzień następnego przeglądu ustawia człowiek: `stonekeep dpia przeglad <czynność> --do <data> --role …`.
Dopóki ten dzień nie nadszedł, można go przesunąć. Gdy minie, `sprawdz` kończy się kodem `1`, a przegląd
wymaga trzech odpowiedzi o tym, czego nie pokazuje żaden plik projektu:

| Opcja        | Pytanie                                                            | „tak” odsyła do ponownego przejrzenia |
| ------------ | ------------------------------------------------------------------ | ------------------------------------- |
| `--skala`    | czy zmieniła się liczba osób albo zakres danych                    | `skala`                               |
| `--uzycie`   | czy tych samych danych używa się w nowy sposób albo do nowego celu | `opis`, `niezbednosc`                 |
| `--dostawca` | czy doszedł dostawca albo odbiorca, którego nie ma w rejestrze     | `opis`, `prawa`                       |

```bash
stonekeep dpia przeglad zlecenia-nfz --do 2028-12-21 --skala tak --uzycie nie --dostawca nie --role IOD
```

W czynności, dla której zdecydowano, że oceny się nie przeprowadza, „tak” odsyła do ponownego przejrzenia
samą tę decyzję. Program nie sprawdza, czy odpowiedzi są prawdziwe, i nie przypomina o terminie sam: mówi
o nim wtedy, gdy ktoś uruchomi `sprawdz`, na przykład w CI.

Zmianę nazwy tabeli program rozpoznaje sam, gdy stara tabela zniknęła, a dokładnie jedna nowa ma co
najmniej połowę tych samych kolumn w tych samych kategoriach. Zmianę nazwy kolumny rozpoznaje z wpisu
`renamed` w mapie danych. W innych przypadkach widzi kolumnę usuniętą i dodaną: pyta wtedy o więcej, niż
trzeba, ale niczego nie ukrywa.

Kody wyjścia `sprawdz`:

| Kod | Znaczenie                                                                                          |
| --- | -------------------------------------------------------------------------------------------------- |
| `0` | każda odpowiedź dotyczy obecnego stanu projektu                                                    |
| `1` | odpowiedź jest starsza niż projekt albo czeka na potwierdzenie; minął termin przeglądu albo środka |
| `2` | błąd użycia: brak rejestru, uszkodzony plik odpowiedzi, nieznana czynność                          |
| `4` | nic się nie zestarzało, ale brakuje odpowiedzi (z `--tylko-zmiany` ten przypadek daje `0`)         |

## Dokument

Kolejność jest dla czytelnika, właściciela albo inspektora: stan oceny, „W skrócie” na jednym ekranie (jakie
dane, czyje, ile ryzyk, które po środkach wskazują na wysokie, co jest otwarte, kto zdecydował i kiedy,
następny przegląd), otwarte pytania, jedna tabela wszystkich ryzyk, a dopiero potem części z art. 35 ust. 7.
Punkt 1 pokazuje wynik wstępnej oceny, kryteria, które są spełnione, ze źródłem, i decyzję. Pełne listy
14 pytań i 24 kryteriów są w załączniku na końcu. Strona HTML drukuje się na A4 bez przeciętych wierszy,
a na telefonie każda wartość ma przy sobie nazwę swojej kolumny.

## Plik `stonekeep.dpia.yaml`

Jeden plik na projekt, do przeglądu w git. Dla każdej czynności: odpowiedzi wstępnej oceny, decyzja,
odpowiedzi na pytania, ryzyka, zalecenia inspektora, odpowiedź o art. 36, decyzja o zakończeniu oraz lista
`facts`, czyli stany faktów, na których podano odpowiedzi. Komentarze w pliku zostają przy zapisie. Stanów
`facts` nie poprawia się ręcznie: odpowiedź, która wskazuje stan nieobecny w pliku, jest błędem (kod `2`),
a nie pustą oceną.

## Źródła prawa i co sprawdzono

Sprawdzone 26 grudnia 2026 r. w źródłach pierwotnych. Program nie pobiera tych stron; cytuje tylko to, co
tu opisano.

| Źródło                                                                                                       | Co z niego wzięto                                                                                                                                                                                                      | Gdzie czytano                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RODO, art. 35 ust. 1 do 11, art. 36 ust. 1 do 3, art. 37 ust. 1, art. 39 ust. 1 lit. c                       | części oceny z art. 35 ust. 7 lit. a do d, konsultacja z inspektorem (ust. 2), trzy przypadki z ust. 3, opinia osób (ust. 9), przegląd (ust. 11), uprzednie konsultacje i terminy organu (8 tygodni, przedłużenie o 6) | polski tekst z Dz. Urz. UE L 119 z 4.5.2016 w kopii Urzędu Publikacji UE: `publications.europa.eu/resource/cellar/3e485e15-11bd-11e6-ba9a-01aa75ed71a1.0018.03/DOC_1` |
| Komunikat Prezesa UODO z 17 czerwca 2019 r., M.P. 2019 poz. 666, ogłoszony 8 lipca 2019 r.                   | dwanaście kryteriów (nagłówki dosłownie), zasada „co do zasady przynajmniej dwa", przykłady nie są wyczerpujące; komunikat zastąpił wykaz z 17 sierpnia 2018 r. (M.P. poz. 827)                                        | [monitorpolski.gov.pl/MP/2019/666](https://monitorpolski.gov.pl/MP/2019/666), plik PDF                                                                                |
| Strona UODO o wykazie (z 31 marca 2025 r.)                                                                   | potwierdzenie: 12 kryteriów, zasada dwóch, wykaz uzupełnia WP 248                                                                                                                                                      | [uodo.gov.pl/en/553/1882](https://uodo.gov.pl/en/553/1882)                                                                                                            |
| Wytyczne WP 248 rev.01 Grupy Roboczej Art. 29, przyjęte 4 kwietnia 2017 r., zmienione 4 października 2017 r. | dziewięć kryteriów (s. 9 do 11), „w większości przypadków" dwa, dokumentowanie powodów braku oceny, ocena jako proces ciągły, załącznik 2                                                                              | [ec.europa.eu/newsroom/article29/items/611236](https://ec.europa.eu/newsroom/article29/items/611236), tekst angielski                                                 |
| Zatwierdzenie WP 248 przez EROD 25 maja 2018 r.                                                              | wytyczne nadal obowiązują jako wytyczne EROD                                                                                                                                                                           | [edpb.europa.eu](https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/data-protection-impact-assessments-high-risk-processing_en)                       |

Czego nie udało się sprawdzić albo co jest nasze:

- **eur-lex.europa.eu i isap.sejm.gov.pl** nie dały się odczytać maszynowo (pusta strona, pytanie
  o człowieka). Tekst RODO czytano w kopii Urzędu Publikacji UE, komunikat w Monitorze Polskim. Sprostowań
  do polskiego tekstu RODO nie porównano.
- **Polskie nazwy dziewięciu kryteriów WP 248** to nasz przekład z tekstu angielskiego, nie urzędowy.
- **Pytania wstępnej oceny** to nasze uproszczenie kryteriów. Trzy odwzorowania są szersze niż przepis
  i są tak oznaczone. Przykładów z wykazu UODO (druga i trzecia kolumna) program nie zna.
- **Wykazu operacji niewymagających oceny** (art. 35 ust. 5) program nie zna. Nie sprawdzono, czy Prezes
  UODO taki wykaz ogłosił.
- **Skala ryzyka** (cztery stopnie) i **oznaczenie „wskazuje na wysokie ryzyko szczątkowe"** to umowa
  programu. RODO, wykaz UODO i WP 248 nie podają żadnej skali.

**Zmiany w art. 35.** Wniosek Komisji z 19 listopada 2025 r. („cyfrowy omnibus", COM(2025) 837, procedura
[2025/0360(COD)](<https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2025/0360(COD)>))
proponuje zmiany w przepisach o ocenie skutków, między innymi wspólne unijne wykazy. W dniu sprawdzenia
procedura czekała na decyzję komisji Parlamentu: wniosek nie jest prawem i program go nie stosuje.
Zmiana art. 30 ust. 5, o której mówi [prawo.md](prawo.md), dotyczy rejestru czynności i art. 35 nie
zmienia. Program opisuje wyłącznie art. 35 w brzmieniu z Dz. Urz. UE L 119.

## Ograniczenia

- Fakty są tak dobre jak mapa danych i rejestr. Kategorie pól pochodzą z heurystycznego rozpoznania nazw;
  pole, którego skaner nie rozpoznał, nie trafi do oceny, a zmiana jego treści nie zestarzeje odpowiedzi.
- Program widzi zmianę kolumn, odbiorców, celów i okresów. Nie widzi zmiany liczby osób, nowego sposobu
  użycia tych samych danych ani zmiany u dostawcy: o to pyta człowieka w przeglądzie i zapisuje, co
  usłyszał.
- Drogi danych w kodzie (logi, usługi AI) są faktami tylko wtedy, gdy podasz raport `stonekeep flows`
  przez `--drogi`. Bez raportu program nie zgaduje i pisze, że dróg nie porównał.
- Ocena dotyczy jednej czynności z rejestru. Jednej oceny dla kilku podobnych czynności (art. 35 ust. 1
  zdanie drugie) nie ma.
- Nie ma katalogu zagrożeń ani zasobów, wyceny ryzyka dla firmy ani obiegu akceptacji. O terminach
  przeglądu i środków mówi `sprawdz`; program nikogo nie zawiadamia. Wersje dokumentu to historia pliku w git.
- Dokument jest po polsku.
