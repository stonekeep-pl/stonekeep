# Audyt ochrony danych

`stonekeep audyt` prowadzi audyt ochrony danych w małej firmie, która ma sklep internetowy albo tworzy
oprogramowanie dla innych. Audyt to lista 58 punktów kontrolnych z RODO i z trzech polskich ustaw; firma może dopisać własne. Przy każdym program pokazuje, co widać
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
- **Program sprawdza tylko to, co rozpoznał.** Tabela, w której skaner nie znalazł danych osobowych, nie
  trafia do mapy danych. Jeśli łączy się kluczem obcym z tabelą z danymi osobowymi (także przez inną taką
  tabelę), program wymienia ją jako „nie rozpoznano, sprawdź” i raport mówi wprost, że sprawdzono tylko
  tabele rozpoznane. Pole rozpoznane niepewnie (pewność poniżej 0,8) to pytanie „czy to dane osoby?”, nie
  stwierdzenie: nazwa stanowiska w ofercie pracy nie jest faktem o danych osobowych.
- **Odpowiedź wbrew faktowi zostaje, ale jest nazwana.** Gdy ktoś odpowie „spełnione”, choć program widzi
  czynność bez decyzji o ocenie skutków, tabelę poza rejestrem albo rejestr bez inspektora, albo „nie
  dotyczy”, choć rzecz jest w projekcie, polecenie zapisuje odpowiedź i ostrzega. Raport powtarza to
  w skrócie jako „Odpowiedzi wbrew faktom z projektu”. Program niczego nie zmienia: człowiek może wiedzieć
  więcej niż pliki.
- **Wynik podaje człowiek, z rolą i dniem.** Spełnione, częściowo, niespełnione, nie dotyczy
  (z uzasadnieniem). Bez odpowiedzi punkt ma stan „brak odpowiedzi”. Rola to rola (`--role IOD`), nie
  nazwisko i nie adres e-mail: plik trafia do repozytorium.
- **Osobne role.** Wynik punktu, ustalenie i przyjęcie wykonanego działania mają każde swoją rolę i dzień.
  Program nie zabrania jednej osobie zrobić wszystkiego, bo w małej firmie bywa jedna. Raport mówi wtedy
  wprost: „Wszystko zapisała jedna rola. Nikt inny tego nie sprawdził”. Mówi też, gdy wykonanie przyjęła
  ta sama rola, która działanie wykonywała.
- **Inspektor nie ocenia własnej pozycji.** Trzy punkty dotyczą inspektora ochrony danych (wyznaczenie,
  kontakt razem z zawiadomieniem Prezesa UODO i danymi na stronie, pozycja). Gdy odpowiada na nie rola
  inspektora, program ostrzega, a raport wymienia te punkty z odwołaniem do art. 38 ust. 6 RODO, który
  każe zapewnić, by zadania inspektora nie powodowały konfliktu interesów. Program tego nie zabrania.
  Rolę inspektora czyta tak samo jak `stonekeep dpia`, z jednego wspólnego miejsca: `IOD`, `I.O.D.`,
  `IODO`, `DPO`, `inspektor ochrony danych`, `inspektor danych osobowych`, `Data Protection Officer`
  w dowolnej pisowni i odmianie. Liczą się tylko formy jednoznaczne: „inspektor BHP” albo „kierownik
  i inspektor BHP” to nie inspektor ochrony danych i raport niczego o nim nie twierdzi. Samo słowo
  „inspektor” program przyjmuje z ostrzeżeniem, że nie wie, o którego inspektora chodzi.
- **Kończy ta rola, która decyduje w imieniu administratora.** Rejestr czynności nazywa ją w polu
  `controller.decisionRole` (zapisuje je `stonekeep dpia decyduje "<rola>"`); audyt używa tego samego
  wpisu i nie ma własnego. `zakoncz` odmawia innej roli, także inspektorowi, który doradza i monitoruje
  (art. 39 ust. 1), a nie decyduje. Gdy rejestr jest, a roli nie nazywa, nikt nie zakończy audytu, dopóki
  jej nie nazwie. Zakończenie zapisane przez inną rolę, niż dziś nazywa rejestr, przestaje się liczyć.
- **Daty muszą być możliwe.** Wpis z dniem późniejszym niż dzień polecenia program zgłasza przy każdym
  sprawdzeniu, a odpowiedź z takim dniem czeka na potwierdzenie. Zakończenie nie może być starsze niż
  najnowsza odpowiedź, przyjęcie wykonania ani zmiana terminu starsze niż ich ustalenie: polecenia tego
  nie zapisują, a w pliku poprawionym ręcznie `sprawdz` to pokazuje. `--date` (dla przykładu i testów)
  podlega tej samej zasadzie; dzień późniejszy niż zegar komputera polecenie zapisuje z ostrzeżeniem, tak
  samo jak `stonekeep dpia`.
- **Tekst ma coś mówić.** Dowód, uzasadnienie, ustalenie i działanie mają co najmniej 10 znaków: jedna
  litera nie jest dowodem. Adres e-mail jest odrzucany, nazwa skrzynki bez domeny („rodo@”) przechodzi.
- **Odpowiedź wie, kiedy jest nieaktualna.** Każda odpowiedź pamięta stan faktów swojego punktu. Nowy
  odbiorca w rejestrze zestarzeje odpowiedzi o umowach powierzenia i o klauzuli, a odpowiedzi o okresach
  przechowywania nie ruszy.
- **„Zakończony” tylko wtedy, gdy nic nie brakuje.** `stonekeep audyt zakoncz` odmawia z kodem `4`, dopóki
  brakuje odpowiedzi, któraś jest starsza niż projekt albo punkt z wynikiem „częściowo” lub „niespełnione”
  nie ma ustalenia z działaniem naprawczym. Raport nie napisze „Przegląd zakończony”, nawet gdy ktoś
  dopisze zakończenie do pliku ręcznie albo zmieni w nim rolę, dzień lub dzień następnego audytu.
- **Zakończenie to nie certyfikat.** Nagłówek raportu brzmi „Przegląd zakończony 27 grudnia 2026,
  niespełnione: 1, działania w toku: 2”, bez ramki i bez znaku. Liczbę punktów niespełnionych widać więc
  od razu: przegląd można zakończyć także z piętnastoma. Zaraz pod nagłówkiem stoi zdanie: „To własny przegląd firmy, nie
  certyfikat i nie poświadczenie zgodności z przepisami”.
- **Działanie w toku nie poprawia wyniku.** Dopóki nikt nie przyjął działania jako wykonanego, punktu nie
  da się ocenić jako „spełnione” ani „nie dotyczy”. Przyjęcie działania też nie zmienia wyniku samo: punkt
  ocenia się ponownie.

## Kolejność pracy

**Najprościej: samo `stonekeep audyt`.** Na terminalu polecenie pyta o rolę i o obszar (jeden z czternastu,
piętnastu z punktami własnymi, albo wszystkie po kolei), a potem prowadzi przez punkty: pytanie, przepis, co jest dowodem, fakty
z projektu, wynik, dowód. Przy wyniku „częściowo” albo „niespełnione” pyta jeszcze o ustalenie, jego wagę,
działanie, rolę odpowiedzialną i termin.

- Na początku polecenie mówi, ile pytań czeka, i nie zaniża. Punkt to dwa pytania (wynik i dowód albo
  uzasadnienie), a każdy punkt z wynikiem „częściowo” albo „niespełnione” to pięć pytań więcej (co
  stwierdzono, waga, działanie, kto odpowiada, termin). Cały audyt bez ustaleń to 58 punktów, czyli 116
  pytań, i dwa na koniec: o zakończenie i o dzień następnego audytu. Razem 118; gdyby co czwarty punkt
  wymagał ustalenia, około 193. Polecenie podaje obie liczby. Każdy punkt własny dodaje dwa pytania.
- Firma, która nie przetwarza danych dla innych, nie odpowiada na dziewięć punktów obszaru
  `przetwarzajacy` po kolei. Pierwszy punkt obszaru (`rola-przetwarzajacego`) pyta o zakres; odpowiedź
  „nie dotyczy” z uzasadnieniem daje ten sam wynik pozostałym ośmiu punktom i polecenie już o nie nie
  pyta. Dla sklepu to 50 punktów i 102 pytania. W pliku jest jedna odpowiedź; raport przy każdym z ośmiu
  mówi, skąd ma wynik. Punkt, który ma własną odpowiedź albo ustalenie, zachowuje je.
- Każda odpowiedź jest zapisywana od razu, a krok z kilkoma pytaniami (ustalenie) po ostatnim z nich.
  `k` kończy na dziś, `p` pomija punkt. Po Ctrl+C, `k` albo `p` w środku kroku polecenie wypisuje
  dokładnie to, co wpisano i czego nie zapisało, żeby dało się to wkleić następnym razem. Następne
  uruchomienie pokazuje tylko to, co zostało.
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

| Obszar (`punkty <obszar>`)                                                 | Punkty            | Przepisy                                                                                          |
| -------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------- |
| `podstawy`: podstawy prawne i zasady                                       | 8                 | art. 5 ust. 1 lit. b i c, art. 6 ust. 1 i 4, art. 7 ust. 1 do 4, art. 8, art. 9, art. 24          |
| `informacja`: obowiązki informacyjne                                       | 3                 | art. 12 ust. 1, art. 13, art. 14, art. 21 ust. 2 do 4                                             |
| `rejestr`: rejestr czynności                                               | 2                 | art. 30 ust. 1, 3 i 4                                                                             |
| `powierzenie`: dostawcy jako podmioty przetwarzające, współadministratorzy | 4                 | art. 26 ust. 1 i 2, art. 28 ust. 1, 3 i 9, art. 29, art. 32 ust. 4                                |
| `przetwarzajacy`: firma jako podmiot przetwarzający dane klientów          | 9                 | art. 28 ust. 2 do 4 i 10, art. 28 ust. 3 lit. a, b, e do h, art. 30 ust. 2                        |
| `zadania`: żądania osób                                                    | 7                 | art. 12 ust. 2 do 4 i 6, art. 15 do 20, art. 21 ust. 1 i 4, art. 22 ust. 1 do 4                   |
| `retencja`: okresy przechowywania                                          | 2                 | art. 5 ust. 1 lit. e, art. 17 ust. 1 lit. a                                                       |
| `bezpieczenstwo`: bezpieczeństwo przetwarzania                             | 5                 | art. 32 ust. 1, 2 i 4, art. 24 ust. 1                                                             |
| `naruszenia`: naruszenia ochrony danych                                    | 4                 | art. 33 ust. 1 do 3 i 5, art. 34                                                                  |
| `dpia`: ocena skutków i uprzednie konsultacje                              | 3                 | art. 35 ust. 1 do 4, 7 i 11, art. 36 ust. 1 i 3                                                   |
| `iod`: inspektor ochrony danych                                            | 3                 | art. 37 ust. 1 i 7, art. 38 ust. 1 do 3 i 6; ustawa o ochronie danych osobowych art. 10 i 11      |
| `przekazania`: państwa trzecie i przedstawiciel w Unii                     | 2                 | art. 27 ust. 1 i 2, art. 44, art. 45 ust. 1, art. 46, art. 49                                     |
| `projektowanie`: ochrona w fazie projektowania i domyślna                  | 2                 | art. 25 ust. 1 i 2                                                                                |
| `polskie`: przepisy polskie                                                | 4                 | Prawo komunikacji elektronicznej art. 398 do 400; Kodeks pracy art. 22(1) do 22(1b), 22(2), 22(3) |
| `wlasne`: punkty własne firmy                                              | ile dopisze firma | źródło podaje firma                                                                               |

Każdy punkt ma pytanie, powód, przepis i opis tego, co jest dowodem: `stonekeep audyt punkt <punkt>`.

Cztery punkty są **dobrą praktyką, nie obowiązkiem z RODO**, i tak są oznaczone w każdym miejscu:
`rejestr-pokrycie` (każda tabela z danymi osobowymi ma czynność w rejestrze), `rola-przetwarzajacego`
(pytanie o zakres), `dostep-do-systemow-klientow` (kto i jak wchodzi do systemów klientów) oraz
`dane-produkcyjne-w-testach`. Rozporządzenie nie zakazuje wprost testów na prawdziwych danych i nie
opisuje dostępu serwisowego; oba punkty pomagają przy przepisach, które wymieniają.

`szkolenia` to już nie dobra praktyka. Punkt pyta o to, czego wymaga art. 32 ust. 4: administrator
i podmiot przetwarzający podejmują działania, aby każda osoba działająca z ich upoważnienia, która ma
dostęp do danych, przetwarzała je wyłącznie na ich polecenie; art. 24 ust. 1 każe wdrożyć odpowiednie
środki organizacyjne. Samej formy (kurs, instrukcja, rozmowa) rozporządzenie nie narzuca i punkt to mówi.

Punkty dodane w formacie 2 i ich przepisy:

| Punkt                         | Przepis                                                | O co pyta                                                                                                          |
| ----------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `ograniczenie-celu`           | art. 5 ust. 1 lit. b, art. 6 ust. 4                    | czy danych zebranych w jednym celu nie używa się w innym bez oceny zgodności celów                                 |
| `zgoda-oddzielona`            | art. 7 ust. 2 i 4                                      | czy prośba o zgodę jest oddzielona od regulaminu i czy od zgody nie zależy usługa, do której dane nie są niezbędne |
| `sprzeciw`                    | art. 21 ust. 1 i 4                                     | sprzeciw wobec przetwarzania opartego na prawnie uzasadnionym interesie albo zadaniu publicznym                    |
| `konsultacje-uprzednie`       | art. 36 ust. 1 i 3                                     | konsultacje z Prezesem UODO, gdy ocena skutków wskazała wysokie ryzyko, którego środki nie obniżają                |
| `rola-przetwarzajacego`       | pytanie o zakres (dobra praktyka)                      | czy firma przetwarza dane w imieniu innych i dla kogo                                                              |
| `polecenia-klienta`           | art. 28 ust. 3 lit. a i ust. 10                        | przetwarzanie wyłącznie na udokumentowane polecenie klienta                                                        |
| `tajemnica-osob`              | art. 28 ust. 3 lit. b                                  | zobowiązanie do zachowania tajemnicy każdej osoby z dostępem do danych klientów                                    |
| `audyt-klienta`               | art. 28 ust. 3 lit. h i akapit drugi                   | informacje i audyt dla klienta; informowanie klienta, gdy jego polecenie narusza przepisy                          |
| `pomoc-klientowi`             | art. 28 ust. 3 lit. e i f                              | pomoc klientowi przy żądaniach osób, bezpieczeństwie, naruszeniach i ocenie skutków                                |
| `zwrot-lub-usuniecie`         | art. 28 ust. 3 lit. g                                  | zwrot albo usunięcie danych po zakończeniu usługi, razem z kopiami                                                 |
| `dostep-do-systemow-klientow` | dobra praktyka przy art. 28 ust. 3 lit. b i c, art. 32 | kto ma dostęp do systemów klientów, na jakich kontach i czy zostaje po tym ślad                                    |
| `dane-produkcyjne-w-testach`  | dobra praktyka przy art. 5, 25 i 32                    | czy w środowiskach testowych nie ma kopii prawdziwych danych                                                       |

Dwa punkty zmieniły treść. `zadania-termin` mówi teraz o terminie tak, jak art. 12 ust. 3: bez zbędnej
zwłoki, najpóźniej w ciągu miesiąca od otrzymania żądania, z możliwością przedłużenia o kolejne dwa
miesiące z uwagi na skomplikowany charakter żądania lub liczbę żądań, o czym osobę informuje się w ciągu
miesiąca z podaniem przyczyn. `decyzje-automatyczne` pyta najpierw, czy takie decyzje w ogóle zapadają,
a potem, na którym wyjątku z art. 22 ust. 2 się opierają: niezbędność do umowy (lit. a), przepis prawa
(lit. b) albo wyraźna zgoda (lit. c). Prawnie uzasadniony interes wyjątkiem nie jest i punkt to mówi.

Warunki z przepisów są w pytaniach i powodach zapisane tak, jak w rozporządzeniu. Polityki ochrony danych
są wymagane, „jeżeli jest to proporcjonalne” (art. 24 ust. 2). Terminy usunięcia i opis środków są
w rejestrze, „jeżeli jest to możliwe” (art. 30 ust. 1 lit. f i g). Zgłoszenie naruszenia następuje „w miarę
możliwości” w 72 godziny (art. 33 ust. 1). Inspektora poza przypadkami z art. 37 ust. 1 wyznaczyć można,
nie trzeba. Formy upoważnienia dla osób z dostępem do danych rozporządzenie nie narzuca.

### Przepisy polskie

Cztery punkty obszaru `polskie` pochodzą z polskich ustaw i są oznaczone „obowiązek z ustawy polskiej”.
Piąty przepis polski jest w obszarze `iod`: punkt `iod-kontakt` łączy art. 37 ust. 7 RODO z art. 10 i 11
polskiej ustawy (w formacie 1 były to trzy osobne punkty, które pytały o to samo).

| Punkt                           | Przepis                                                                                                      | O co pyta                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `iod-kontakt` (obszar `iod`)    | art. 37 ust. 7 RODO; art. 10 ust. 1, 4 i 6 oraz art. 11 ustawy z 10 maja 2018 r. o ochronie danych osobowych | dane inspektora na stronie firmy i zawiadomienie Prezesa UODO w 14 dni o wyznaczeniu, zmianie danych i odwołaniu    |
| `marketing-zgoda`               | art. 398 ust. 1 i 2, art. 400 Prawa komunikacji elektronicznej                                               | uprzednia zgoda na informację handlową i marketing bezpośredni e-mailem, SMS-em, telefonem                          |
| `cookies`                       | art. 399 ust. 1 do 3, art. 400 Prawa komunikacji elektronicznej                                              | informacja i zgoda, zanim strona zapisze coś, co nie jest konieczne do żądanej usługi                               |
| `dane-kandydatow-i-pracownikow` | art. 22(1) § 1 do 4, art. 22(1a), art. 22(1b) Kodeksu pracy                                                  | tylko dane z listy Kodeksu, inne za zgodą, której brak niczym nie grozi                                             |
| `monitoring-pracownikow`        | art. 22(2) § 1, 3 i 6 do 9, art. 22(3) Kodeksu pracy                                                         | cele i zakres monitoringu w regulaminie albo obwieszczeniu, informacja 2 tygodnie wcześniej, nagrania do 3 miesięcy |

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

Punkt, który firmy nie dotyczy (na przykład zgoda dziecka w sklepie dla dorosłych), dostaje wynik
`nie-dotyczy` z uzasadnieniem. Program podpowiada, kiedy punkt zwykle nie dotyczy, ale nie rozstrzyga
tego sam. Wyjątkiem jest obszar `przetwarzajacy`: tam jedna odpowiedź o zakresie obejmuje cały obszar.

## Fakty z projektu

| Fakt                                                 | Skąd                                                         | Kiedy „nie sprawdzono”                       |
| ---------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------- |
| pola i tabele z danymi osobowymi                     | `stonekeep-datamap.json`, plik i wiersz schematu             | nie ma mapy danych                           |
| tabele powiązane, w których danych nie rozpoznano    | schematy projektu (klucze obce) porównane z mapą             | nie odczytano schematów                      |
| pola z danymi szczególnych kategorii                 | mapa danych i wyjątek z art. 9 ust. 2 w rejestrze            | nie ma mapy danych                           |
| czynności, cele i podstawy, kategorie danych         | `stonekeep.ropa.yaml`, wiersz czynności                      | nie ma rejestru                              |
| odbiorcy danych                                      | rejestr i `stonekeep.policy.yaml`                            | nie ma rejestru                              |
| przekazania, okresy, środki, inspektor               | rejestr                                                      | nie ma rejestru                              |
| otwarte pozycje rejestru                             | rejestr porównany z mapą: „TODO”, tabele bez czynności       | nie ma rejestru                              |
| stan ocen skutków                                    | `stonekeep.dpia.yaml` ([dpia.md](dpia.md))                   | nie ma rejestru; pliku nie dało się odczytać |
| rejestr podmiotu przetwarzającego                    | `stonekeep.ropa-processor.yaml`                              | nie ma tego pliku                            |
| reguły przechowywania                                | plik podany przez `--reguly`                                 | nie podano opcji                             |
| dane wysyłane z kodu do usług sztucznej inteligencji | ten sam raport, tylko drogi do odbiorcy rodzaju `ai_service` | nie podano opcji                             |
| możliwe drogi danych w kodzie                        | raport `stonekeep flows` podany przez `--drogi`              | nie podano opcji                             |

Szczegóły, które łatwo przeoczyć:

- **Pole z tekstem swobodnym.** Kolumna bez limitu długości (`TEXT`, JSON, plik), na przykład `cv`, nie
  jest pokazana jako „dane identyfikacyjne (imię, nazwisko, login)”, tylko jako tekst swobodny, w którym
  może być wszystko, także dane szczególnych kategorii. Do tego potrzebny jest odczytany schemat.
- **Skrócona lista.** Pola szczególnych kategorii stoją na liście pierwsze. Gdy raport skraca listę,
  mówi, ile pozycji pominął i które z pominiętych to dane szczególnych kategorii.
- **Plik ocen skutków, którego ta wersja nie umie odczytać** (na przykład nowszy format), nie zatrzymuje
  audytu. Fakt brzmi „nie odczytano” z powodem; program nigdy nie pisze wtedy, że ocen nie ma.
- **Raport dróg danych.** Bez `--drogi` raport mówi w skrócie wprost, że dróg danych w kodzie nie
  sprawdzono. Z raportem program pokazuje też, czego raport nie objął (na przykład `raw_query` z plikiem
  i wierszem), i porównuje odcisk plików, które przeczytało `stonekeep flows` (pole `sources`),
  z dzisiejszym kodem: raport z innego stanu kodu jest nazwany, a raport bez odcisku ma wiek nieznany.
  Odcisk liczy ten sam kod co w `stonekeep dpia`.

Jedenaście punktów z listy programu i każdy punkt własny nie mają żadnych faktów z projektu (na przykład próba odtworzenia kopii zapasowej albo
rejestr naruszeń): program mówi to przy punkcie, a ocena opiera się wtedy wyłącznie na dowodzie, który
wskaże człowiek. Takie odpowiedzi nie starzeją się po zmianie w projekcie; starzeją się w dniu następnego
audytu.

## Kiedy odpowiedź jest nieaktualna

`stonekeep audyt sprawdz` porównuje fakty, na których podano każdą odpowiedź, z faktami z dzisiaj
i wymienia, co doszło i czego już nie ma.

| Zmiana                                                                    | Co trzeba przejrzeć                                                                                                                    |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| nowa kolumna z danymi osobowymi                                           | minimalizacja, ochrona w fazie projektowania i domyślna                                                                                |
| nowa tabela z danymi osobowymi                                            | to samo oraz dostęp i kopia, sprostowanie i usunięcie, pokrycie rejestru                                                               |
| nowa kategoria danych w czynności                                         | zasady, środki bezpieczeństwa, zawiadamianie osób                                                                                      |
| nowe pole z danymi o zdrowiu                                              | dane szczególne, potrzeba oceny skutków, wyznaczenie inspektora                                                                        |
| nowy albo usunięty odbiorca                                               | klauzula, rejestr, wybór dostawców, umowy powierzenia, powiadamianie odbiorców, naruszenie u dostawcy, przekazania, faza projektowania |
| nowa droga danych w kodzie do odbiorcy z zewnątrz (z `--drogi`)           | środki bezpieczeństwa, wybór dostawców, umowy powierzenia, rejestr, przekazania, dane szczególne, ograniczenie celu                    |
| nowa droga danych w kodzie do usługi sztucznej inteligencji (z `--drogi`) | to samo oraz decyzje automatyczne                                                                                                      |
| nowa tabela powiązana z danymi osobowymi, której mapa nie zna             | pokrycie rejestru, dostęp i kopia, sprostowanie i usunięcie                                                                            |
| zmiana okresu w rejestrze                                                 | klauzula, rejestr, okresy, usuwanie po okresie, sprostowanie i usunięcie                                                               |
| ocena skutków przestała być aktualna albo minął jej termin                | oba punkty o ocenie skutków                                                                                                            |
| pojawił się albo zniknął plik, z którego są fakty                         | punkty, które z niego korzystają                                                                                                       |
| minął dzień następnego audytu                                             | każda odpowiedź sprzed tego dnia                                                                                                       |

Odpowiedź, która nadal jest prawdziwa, potwierdza `stonekeep audyt potwierdz <punkt>... --role …`. Wyniku
„nie dotyczy” potwierdzić się nie da: po zmianie faktów podaje się go od nowa, z uzasadnieniem. Gdy
polecenie odmówi dla jednego punktu, nie zapisuje żadnego.

Fakty z opcji (`--drogi`, `--reguly`) nie starzeją odpowiedzi, gdy raz je podano, a raz nie: program
pisze wtedy, że ich nie porównał.

Kody wyjścia `sprawdz`:

| Kod | Znaczenie                                                                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0` | audyt zakończony, każda odpowiedź dotyczy obecnego stanu projektu, żadne działanie nie jest po terminie                                                                                      |
| `1` | odpowiedź jest starsza niż projekt, działanie naprawcze jest po terminie, minął dzień następnego audytu, wpis ma niemożliwą datę albo zakończenie nie pasuje do pliku lub do roli z rejestru |
| `2` | błąd użycia albo plik odpowiedzi, którego nie da się odczytać                                                                                                                                |
| `4` | nic się nie zestarzało, ale audyt nie jest zakończony (z `--tylko-zmiany` ten przypadek daje `0`)                                                                                            |

## Ustalenia i działania naprawcze

Ustalenie należy do punktu i ma: co stwierdzono, wagę, działanie naprawcze, rolę, która je wykonuje,
termin i rolę, która ustalenie zapisała. Wagę podaje człowiek słowem: `duza`, `srednia` albo `mala`.
Program jej nie zgaduje i nie ma wartości domyślnej; nie jest liczbą i nie wchodzi do żadnego rachunku.
Służy kolejności: raport i `sprawdz` pokazują najpierw działania po terminie, potem według wagi, potem
według terminu. `stonekeep audyt termin` przesuwa termin i zostawia w pliku poprzedni
dzień z powodem; raport pokazuje, ile razy termin przesunięto. `stonekeep audyt wykonano` zapisuje, kto
przyjął działanie jako wykonane i na jakim dowodzie.

Działanie po terminie widać w `sprawdz` (kod `1`) i w nagłówku raportu: zamiast „Przegląd zakończony
27 grudnia 2026, niespełnione: 1, działania w toku: 2” stoi tam „Przegląd zakończony 27 grudnia 2026, ale
1 działanie naprawcze jest po terminie; niespełnione: 1, działania w toku: 1”, a strona HTML pokazuje to jako ostrzeżenie w ramce.
Przegląd z działaniami w toku pozostaje zakończony: stwierdza stan, a działania mają swoje terminy.

## Raport

`stonekeep audyt raport` drukuje Markdown, z `-o audyt.html` samodzielną stronę HTML bez skryptów
i odwołań do sieci. Kolejność jest dla czytelnika:

1. stan i zastrzeżenie, że program niczego nie poświadcza;
2. „W skrócie” na jednym ekranie: co jest otwarte (każda liczba osobno, także zero: punkty bez odpowiedzi,
   odpowiedzi do przejrzenia, działania w toku i po terminie), działania po terminie, punkty z wynikiem
   „niespełnione” i „częściowo” wymienione pytaniem, odpowiedzi wbrew faktom z projektu, daty, które nie
   mogą być prawdziwe, kto audytował i kiedy, podział ról, porównanie z poprzednim zakończeniem, tabele
   poza rejestrem i tabele nierozpoznane, drogi danych w kodzie, czego program nie sprawdził, dzień
   następnego audytu;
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

**Format 2** (`version: 2`). Program nadal czyta pliki formatu 1 i przy każdym odczycie mówi na
standardowym wyjściu błędów, czego nie przeniósł; samo czytanie nie zmienia pliku, a pierwszy zapis daje
format 2. Plik z numerem wyższym niż 2 program odrzuca z kodem `2` i nazywa numer. Dla narzędzi, które
czytają plik same (na przykład panel statystyk):

- klucze i ich znaczenie są takie same jak w formacie 1; doszedł tylko numer wersji;
- w `seen` i `states` mogą wystąpić dwa nowe rodzaje faktów: `nierozpoznane` i (częściej niż dotąd) `drogi`;
- punktów `iod-zawiadomienie-uodo` i `iod-dane-na-stronie` już nie ma: połączono je z `iod-kontakt`.
  Odpowiedzi na te trzy punkty z pliku formatu 1 program nie przenosi (pytanie obejmuje teraz więcej,
  więc odpowiada się na nie od nowa); ustalenia zostają i dostają nazwę `iod-kontakt-<numer>`;
- doszło dwanaście punktów (lista wyżej); w pliku formatu 1 są bez odpowiedzi;
- osiem punktów obszaru `przetwarzajacy` może nie mieć wpisu w `controls`, choć mają wynik: bierze się on
  z odpowiedzi „nie dotyczy” na `rola-przetwarzajacego`. `stonekeep audyt sprawdz --json` podaje wynik
  każdego punktu razem z polem `inherited`;
- odcisk `closed.covers` liczy się inaczej (niżej). Zakończenie z pliku formatu 1, które zgadzało się
  według dawnego wzoru, program przelicza przy odczycie; takie, które się nie zgadzało, zostaje niezgodne.

- `own`: punkty własne firmy.
- `controls`: odpowiedzi. `seen` mówi, na jakim stanie faktów podano odpowiedź.
- `findings`: ustalenia, nazwane `<punkt>-<numer>`, z wagą (`severity`).
- `states`: stany faktów. Nazwa stanu to skrót jego treści. Stan zmieniony ręcznie, odpowiedź, która
  wskazuje stan nieobecny w pliku, nieznany punkt albo „spełnione” bez dowodu to błąd (kod `2`), a nie
  pusty audyt.
- `closed`: kto i kiedy zakończył audyt, wyniki punktów z tego dnia (`results`) oraz odcisk wszystkich
  odpowiedzi, ustaleń, punktów własnych i wyników poprzedniego zakończenia, razem z autorem, dniem, wagą,
  terminem i przyjęciem każdego działania. Od formatu 2 odcisk obejmuje też samo zakończenie (rolę
  i dzień) oraz dzień następnego audytu z jego autorem. Zmiana w pliku obok programu sprawia, że
  zakończenie przestaje pasować: `sprawdz` kończy się kodem `1`, a raport nie mówi „Przegląd zakończony”.
- `review`: dzień następnego audytu, kto go ustalił i kiedy. Ustawiony poleceniem `przeglad` po
  zakończeniu nie unieważnia zakończenia: polecenie przelicza odcisk.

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

Sprawdzone 26 i 27 grudnia 2026 r. Program nie pobiera tych stron.

| Źródło                                                                | Co z niego wzięto                                                                                                                                                                                                                                                                                                                                                                                                                           | Gdzie czytano                                                                                                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RODO, rozporządzenie (UE) 2016/679, tekst polski                      | art. 5, 6 ust. 1 i 4, 7 ust. 1 do 4, 8 ust. 1 i 2, 9 ust. 1 i 2, 12 ust. 1 do 6, 13, 14 ust. 1 do 3 i 5, 15 ust. 1 i 3, 16, 17 ust. 1 do 3, 18 ust. 1, 19, 20 ust. 1, 21 ust. 1 do 4, 22 ust. 1 do 4, 24, 25, 26 ust. 1 do 3, 27 ust. 1 do 3, 28 ust. 1 do 4, 9 i 10, 29, 30, 32, 33, 34, 35 ust. 1 do 4, 7, 9 i 11, 36 ust. 1 do 3, 37 ust. 1, 2 i 4 do 7, 38 ust. 1 do 6, 39, 44, 45 ust. 1, 46 ust. 1 do 3, 47 ust. 1, 48, 49 ust. 1 i 6 | polski tekst z Dz. Urz. UE L 119 z 4.5.2016 w kopii Urzędu Publikacji UE: `publications.europa.eu/resource/cellar/3e485e15-11bd-11e6-ba9a-01aa75ed71a1.0018.03/DOC_1` |
| Ustawa z 10 maja 2018 r. o ochronie danych osobowych, tekst jednolity | art. 8 do 11a w całości; przeszukano cały tekst pod kątem wieku dziecka                                                                                                                                                                                                                                                                                                                                                                     | Dz. U. z 2019 r. poz. 1781: `dziennikustaw.gov.pl/D2019000178101.pdf`                                                                                                 |
| Ustawa z 12 lipca 2024 r. Prawo komunikacji elektronicznej            | art. 398 do 401 w całości                                                                                                                                                                                                                                                                                                                                                                                                                   | Dz. U. z 2024 r. poz. 1221: `dziennikustaw.gov.pl/D2024000122101.pdf`                                                                                                 |
| Ustawa z 26 czerwca 1974 r. Kodeks pracy, tekst jednolity             | art. 22(1), 22(1a), 22(1b), 22(2), 22(3) w całości                                                                                                                                                                                                                                                                                                                                                                                          | Dz. U. z 2025 r. poz. 277: `dziennikustaw.gov.pl/D2025000027701.pdf`                                                                                                  |

Czego nie sprawdzono albo co jest nasze:

- **Sposób czytania.** Tekst czytano maszynowo, częściami, i pytano o każdy przepis z listy; krótkie cytaty
  w powodach punktów pochodzą z tych odpowiedzi. Nikt nie porównał każdego zdania z wydrukiem Dziennika
  Urzędowego. Przed użyciem w sporze przepis trzeba przeczytać w źródle.
- **Co przeczytano dosłownie, a co nie.** Dla punktów dodanych w formacie 2 przeczytano w kopii Urzędu
  Publikacji pełne brzmienie art. 5 ust. 1 lit. b, art. 6 ust. 4, art. 7 ust. 2 i 4, art. 12 ust. 3 i 4,
  art. 21 ust. 1 i 4, art. 22 ust. 1 do 4, art. 24 ust. 1, art. 28 ust. 3 lit. a, b, e, f, g i h z akapitem
  drugim (obowiązek poinformowania administratora o poleceniu, które narusza przepisy, stoi tam, przy
  lit. h, nie przy lit. a), art. 28 ust. 10, art. 32 ust. 4 oraz art. 36 ust. 1 do 3. **Art. 28 ust. 3
  lit. c i d widzieliśmy tylko w streszczeniu**; punkt `dostep-do-systemow-klientow` opisuje lit. c
  własnymi słowami i przed użyciem w sporze trzeba ją przeczytać w źródle.
- **eur-lex.europa.eu i isap.sejm.gov.pl** nie dały się odczytać maszynowo, także 27 grudnia 2026 r.;
  rozporządzenie czytano więc w kopii Urzędu Publikacji, nie w serwisie EUR-Lex.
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
- **Wybór 58 punktów, podział na obszary, sformułowania pytań i opisy dowodów są nasze.** To nie jest
  urzędowa lista kontrolna ani norma. Punkt może być prostszy niż przepis; przepis ma pierwszeństwo.
- **Dzień następnego audytu** to ustalenie firmy. Rozporządzenie nie podaje okresu; mówi o przeglądach
  środków „w razie potrzeby” (art. 24 ust. 1) i o regularnym testowaniu (art. 32 ust. 1 lit. d).
- **Zmiany w RODO.** Wniosek Komisji z 19 listopada 2025 r. („cyfrowy omnibus”) opisują [prawo.md](prawo.md)
  i [dpia.md](dpia.md). Program opisuje rozporządzenie w brzmieniu z Dz. Urz. UE L 119; stanu tej procedury
  dla tego modułu nie sprawdzano ponownie.

## Ograniczenia

- Fakty są tak dobre jak mapa danych i rejestr. Pola, którego skaner nie rozpoznał, nie ma wśród faktów.
  Tabelę, której nie rozpoznał, program wymienia tylko wtedy, gdy klucz obcy łączy ją z tabelą z danymi
  osobowymi i gdy odczytał schemat; tabela bez takiego klucza (na przykład dziennik zdarzeń z adresami
  w polu tekstowym) pozostaje niewidoczna.
- „Odpowiedź wbrew faktowi” obejmuje kilka prostych przypadków (ocena skutków, tabela poza rejestrem,
  otwarte pozycje rejestru, czynność bez podstawy albo okresu, przekazanie bez zabezpieczeń, inspektor,
  dane szczególne, rejestr podmiotu przetwarzającego). Program nie
  rozumie treści dowodu i nie wykryje sprzeczności, której nie ma w plikach.
- Jedna odpowiedź o zakresie zamyka osiem punktów o przetwarzaniu dla innych. Firma, która robi i jedno,
  i drugie, odpowiada na każdy osobno; nie ma podziału na klientów.
- Najkrótszy tekst to 10 znaków. To próg przeciw jednej literze, nie miara jakości dowodu.
- Zakończyć może tylko rola z `controller.decisionRole`. Firma, w której decydują dwie osoby w różnych
  rolach, wpisuje jedną. Rola to słowo: program nie wie, kto siedzi przy klawiaturze.
- Program nie widzi dokumentów poza repozytorium: umów, klauzul na stronie, rejestru naruszeń, szkoleń.
  Dowód to zdanie człowieka o tym, gdzie dokument jest. Nikt go tu nie otwiera i nie sprawdza.
- Pytań z listy programu nie da się zmienić ani wyłączyć (punkt, który nie dotyczy firmy, dostaje wynik
  „nie dotyczy” z uzasadnieniem); nie ma profili dla branż ani dla podmiotów publicznych. Punkt własny
  nie ma faktów z projektu.
- Jeden plik to jeden audyt i wyniki jednego wcześniejszego zakończenia. Starsze audyty to historia pliku
  w git; nie ma wykresu zmian w czasie.
- Waga ustalenia to trzy słowa. Nie ma macierzy ryzyka ani opisu metody doboru próby.
- Rolę inspektora program rozpoznaje po jednoznacznych słowach. Rola nazwana inaczej, na przykład
  „pełnomocnik ds. danych”, nie wywoła ostrzeżenia o ocenie własnej pozycji; samo „inspektor” wywoła
  tylko ostrzeżenie, że rola jest niejasna.
- „Nie dotyczy” wbrew faktom program nazywa przy przekazaniach (przekazanie jest w rejestrze), przy
  zgodzie (czynność opiera się na zgodzie), przy danych szczególnych, inspektorze, roli podmiotu
  przetwarzającego i przy decyzjach automatycznych (kod wysyła dane do usługi AI; to tylko powód, żeby
  sprawdzić, bo wysłanie danych do takiej usługi samo decyzją nie jest).
- Zakończenie zapisuje rolę w pisowni z rejestru czynności, jakkolwiek ją wpisano w poleceniu.
- Faktem o inspektorze jest to, czy rejestr go wymienia, i odcisk tego wpisu. Nazwiska program w raporcie
  nie drukuje.
- Program nikogo nie zawiadamia o terminach: mówi o nich wtedy, gdy ktoś uruchomi `sprawdz`, na przykład
  w CI.
- Ustalenia nie da się usunąć poleceniem. Wpisane omyłkowo zamyka się przez `wykonano` z wyjaśnieniem.
- Raport jest po polsku.
