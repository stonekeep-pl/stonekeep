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
  prawdopodobieństwo i wagę, środki, zalecenia inspektora, decyzję. Każda odpowiedź ma rolę
  (`--role "kierownik sklepu"`) i dzień. To rola, nie nazwisko i nie adres e-mail: plik trafia do
  repozytorium.
- **Ocenia i decyduje administrator, inspektor doradza.** Zobacz „Kto co robi” niżej.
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
twoja rola, a potem prowadzi po kolei: pytania wstępnej oceny, decyzja, opis, ryzyka, pytanie o inne
ryzyka, inspektor, stanowisko wobec jego zaleceń, art. 36, zakończenie i dzień następnego przeglądu. Po zmianie w projekcie pokazuje, co się zmieniło, i pyta, czy
dotychczasowa odpowiedź nadal jest prawdziwa.

- Każda odpowiedź jest zapisywana od razu. `k` kończy na dziś, `p` pomija pytanie, Ctrl+C niczego nie
  traci. Następne uruchomienie wraca do miejsca, w którym skończyłeś.
- Sam Enter nigdy nie odpowiada na pytanie, które wymaga oceny albo stwierdza fakt: polecenie pyta jeszcze
  raz. Dotyczy to także pytania „Czy ten środek już działa? [tak/nie]”. Enter kończy tylko listę środków
  albo wybór, który niczego nie ocenia.
- Przy ryzyku najpierw wpisujesz środki, potem wartości. Prawdopodobieństwo i wagę podajesz w jednym
  wierszu, na przykład `3 4`.
- Pytania są podzielone na części: czy ocena jest potrzebna; opis, niezbędność i prawa osób; ryzyka;
  inspektor, stanowisko i art. 36; zakończenie. Polecenie pokazuje listę części z liczbą otwartych punktów
  i przybliżoną liczbą pytań, a ty wybierasz jedną. Po każdej części mówi, co zostało, i pyta, którą
  wziąć teraz; `k` kończy na dziś. Żadnej odpowiedzi nie wpisuje za ciebie i żadnej nie przenosi
  z innej czynności.
- Czyste przejście przykładu to 65 pytań i 8 wyborów części: 13 wstępnej oceny, 9 o decyzji i opisie,
  36 o sześciu ryzykach z jednym środkiem każde, reszta o inspektorze, art. 36 i zakończeniu. Projekt
  z usługą AI, decyzjami z art. 22 i jedenastoma ryzykami to około 110 pytań: tyle, ile ocen wymaga od
  człowieka, ale w pięciu częściach, z których każdą można zrobić innego dnia.
- Gdy rejestr nie mówi jeszcze, która rola decyduje w imieniu administratora, polecenie pyta o to raz
  i zapisuje odpowiedź w rejestrze (zobacz „Kto co robi”).
- Przed pytaniem o art. 36 polecenie wypisuje wartości na dziś i oznacza te, które oznaczy dokument:
  obie wartości co najmniej 3 oraz wagę 4. Oznaczenie niczego nie rozstrzyga.
- W roli inspektora polecenie pyta tylko o zalecenia. W innej roli nie prosi o ich wpisanie.
- W potoku i w CI nie ma kogo pytać: `stonekeep dpia` drukuje stan każdej czynności i następne polecenie.

```bash
stonekeep dpia
```

Polecenia niżej robią to samo krok po kroku i nadają się do skryptów.

```bash
# 0. Raz: która rola decyduje w imieniu administratora (zapis w stonekeep.ropa.yaml)
stonekeep dpia decyduje "właściciel sklepu"

# 1. Czy ocena jest potrzebna
stonekeep dpia wstepna
stonekeep dpia wstepna zlecenia-nfz
stonekeep dpia kryterium zlecenia-nfz duza-skala nie --role "kierownik sklepu" --uwaga "około 400 zleceń rocznie"
stonekeep dpia kryterium zlecenia-nfz pozostale nie --role "kierownik sklepu"
stonekeep dpia potrzeba zlecenia-nfz tak --role "właściciel sklepu" --reason "dane o zdrowiu pacjentów"

# 2. Czego program nie wie
stonekeep dpia pytania zlecenia-nfz
stonekeep dpia odpowiedz zlecenia-nfz niezbednosc "PESEL i rozpoznanie są wymagane do rozliczenia refundacji." --role "kierownik sklepu"

# 3. Ryzyko dla osób
stonekeep dpia ryzyka zlecenia-nfz
stonekeep dpia ryzyko zlecenia-nfz zdrowie --prawdopodobienstwo <1-4> --waga <1-4> --srodek "rozpoznanie tylko w widoku zlecenia" --po-prawdopodobienstwo <1-4> --po-waga <1-4> --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz bez-okresu --nie-dotyczy --reason "okres wynika z przepisów o refundacji" --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz --dodaj "Pomylenie pacjentów" --skutek "Wyrób dostaje inna osoba" --prawdopodobienstwo <1-4> --waga <1-4> --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz --innych-nie-ma --role "kierownik sklepu"

# 4. Inspektor, stanowisko administratora, art. 36, decyzja, dokument
stonekeep dpia iod zlecenia-nfz "Zalecam przegląd uprawnień co pół roku." --role IOD
stonekeep dpia stanowisko zlecenia-nfz czesciowo --role "właściciel sklepu" --reason "zalecenie 1 przyjmujemy, zalecenia 2 nie, bo ..."
stonekeep dpia konsultacje zlecenia-nfz nie --role "właściciel sklepu" --reason "po środkach nie zostaje wysokie ryzyko, bo ..."
stonekeep dpia zakoncz zlecenia-nfz --role "właściciel sklepu"
stonekeep dpia przeglad zlecenia-nfz --do 2027-12-21 --role "właściciel sklepu"
stonekeep dpia dokument zlecenia-nfz --format html -o ocena-zlecenia-nfz.html

# 5. W CI, po każdej zmianie
stonekeep dpia sprawdz
```

W miejscach `<1-4>` wpisujesz własną ocenę. Program nie podaje gotowych liczb, żeby nikt ich nie przepisał
jako odpowiedzi.

Gotowy przykład z plikami: [`examples/sklep-rumianek`](../../examples/sklep-rumianek/README.md).

## Kto co robi

Ocenę przeprowadza administrator (art. 35 ust. 1 RODO) i przy tym „konsultuje się z inspektorem ochrony
danych, jeżeli został on wyznaczony” (ust. 2). Inspektor udziela zaleceń co do oceny i monitoruje jej
wykonanie (art. 39 ust. 1 lit. c), a jego inne zadania nie mogą powodować konfliktu interesów (art. 38
ust. 6). Inspektor, który sam ocenił ryzyko i sam zdecydował, opiniowałby własną pracę. Program pilnuje
więc dwóch rzeczy:

- **Decyduje jedna rola, zapisana w rejestrze.** `stonekeep dpia decyduje "<rola>"` zapisuje ją raz
  w `stonekeep.ropa.yaml` (`controller.decisionRole`); komentarze i układ pliku zostają. `potrzeba`,
  `stanowisko`, `konsultacje`, `zakoncz` i ich potwierdzenie w każdej innej roli kończą się kodem `2`.
  Rejestr bez tego wpisu: polecenia decyzji odmawiają i mówią, jak go dodać, a prowadzenie
  (`stonekeep dpia`) pyta o niego na początku. Po zmianie roli w rejestrze decyzje zapisane w poprzedniej
  wymagają potwierdzenia.
- **Rola inspektora nie podejmuje decyzji, jakkolwiek ją zapisano.** Role porównuje się po literach:
  bez kropek, spacji, wielkości liter i znaków diakrytycznych, ze znakami pełnej szerokości sprowadzonymi
  do zwykłych (NFKD). `I.O.D.`, `I O D` i `ＩＯＤ` to ta sama rola co `IOD`. Za inspektora program uznaje:
  rolę, która wydała zalecenia (`iod`); skróty IOD, IODO, DPO, ABI, DSB i DPD, także jako jedno ze słów
  roli („IOD spółki”); pełne nazwy po polsku, angielsku i niemiecku („inspektor ochrony danych”,
  „inspektor danych osobowych”, „Data Protection Officer”, „Datenschutzbeauftragter”), także w odmianie.
  Liczą się tylko formy jednoznaczne: „inspektor BHP” albo „kierownik i inspektor BHP” to ktoś inny
  i może decydować. Samo słowo „inspektor” program przyjmuje z ostrzeżeniem, że nie wie, o którego
  inspektora chodzi. Roli inspektora ochrony danych nie da się zapisać w rejestrze jako decydującej.
  W drugą stronę: zaleceń inspektora program nie przyjmie od roli, która decyduje.
- **„Nie wyznaczono inspektora” tylko wtedy, gdy rejestr go nie wymienia.** Gdy rejestr ma wpis `dpo:`,
  `stonekeep dpia iod <czynność> --brak-iod` kończy się kodem `2`, prowadzenie o to nie pyta, a taki wpis
  dopisany ręcznie do pliku `sprawdz` oznacza jako nieaktualny.
- **Rada, której administrator nie przyjmuje w całości, jest w dokumencie.** Po zaleceniach inspektora
  administrator odpowiada `stonekeep dpia stanowisko <czynność> tak|czesciowo|nie`; „czesciowo” i „nie”
  wymagają uzasadnienia (`--reason`): które zalecenia przyjmuje, których nie i dlaczego. Bez tej
  odpowiedzi oceny nie da się zakończyć. Nowe zalecenia pytają o stanowisko od nowa.
- **Daty wpisów.** Żaden wpis nie może mieć dnia późniejszego niż dzień polecenia, a decyzja dnia
  wcześniejszego niż najnowsza odpowiedź, której dotyczy (zalecenia inspektora: niż odpowiedzi i oceny
  ryzyka; stanowisko: niż zalecenia; zakończenie: niż wszystko pod nim). Polecenie odmawia zapisu
  z kodem `2`, a taki dzień wpisany ręcznie `sprawdz` oznacza z kodem `1`. `--date` ustawia dzień
  polecenia w przykładach i testach i podlega tej samej regule: gdy podany dzień jeszcze nie nadszedł,
  polecenie mówi to na stderr, a wpis z takim dniem każde późniejsze `sprawdz` bez `--date` oznaczy.

Reguły ról i dat są w jednym pliku, `packages/core/src/stamps.ts` (w API: `stamps`), żeby inne polecenia,
które zapisują wpisy ludzi (`audyt`), odpowiadały tak samo.

Dokument podaje, które role odpowiadały i oceniały, kto doradzał i kto zdecydował. Gdy rola inspektora
wpisała też odpowiedź albo ocenę ryzyka, program tego nie blokuje (w małej firmie inspektor często pomaga
pisać), ale `sprawdz` i dokument mówią to wprost i przypominają art. 38 ust. 6: uwaga stoi w części
„W skrócie”, a zdanie o inspektorze w punkcie 6 mówi wtedy, co wpisał, zamiast „nie oceniał ryzyka”.

Program zna tylko nazwę roli, którą ktoś wpisał. Nie wie, kim ta osoba jest, i nie sprawdza, czy inspektor
został wyznaczony. Zobacz też „Odcisk to nie podpis” niżej.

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
| wskazuje na potrzebę | spełniony przypadek z art. 35 ust. 3 albo co najmniej dwa różne kryteria z wykazu UODO i z WP 248   |
| brak odpowiedzi      | powyższe nie zachodzi, a na któreś pytanie nikt nie odpowiedział (albo odpowiedział „nie-ustalono") |
| nie wskazuje         | na każde pytanie jest odpowiedź i powyższe nie zachodzi                                             |

**Jak program liczy kryteria.** Wykaz UODO i wytyczne WP 248 liczy razem. Kryteria, które w obu źródłach
mówią o tym samym (na przykład ocena i profilowanie: UODO nr 1 i WP 248 nr 1), liczy raz. Jedno kryterium
tylko z wykazu i jedno tylko z wytycznych to dwa. Źródła nie mówią tego wprost: komunikat mówi
o „przynajmniej dwóch z niżej wymienionych kryteriów”, czyli o własnej liście, a wytyczne o dwóch ze swoich
dziewięciu. Komunikat stwierdza jednak, że wykaz wytyczne „uzupełnia i konkretyzuje”, więc liczenie razem
jest ostrożniejszym odczytaniem: częściej wskazuje na potrzebę oceny, nigdy rzadziej. To umowa programu,
nie przepis.

To wskazanie, a nie rozstrzygnięcie. Oba źródła mówią, że dwa kryteria wystarczają „co do zasady" („in
most cases") i że administrator może uznać ocenę za potrzebną także przy jednym. Dlatego decyzję zapisuje
człowiek, z uzasadnieniem: `stonekeep dpia potrzeba <czynność> tak|nie --role … --reason …`. Decyzja „nie"
wbrew wskazaniu jest możliwa, ale program mówi to głośno. WP 248 zaleca udokumentować powody
nieprzeprowadzenia oceny razem z opinią inspektora; uzasadnienie w pliku temu służy.

Trzy kryteria program odwzorowuje szerzej niż ich treść (art. 35 ust. 3 lit. a, UODO nr 1 i nr 3): pytanie
jest prostsze niż przepis, więc „tak" może paść tam, gdzie kryterium nie jest spełnione. Wynik i dokument
oznaczają je uwagą „przeczytaj je w źródle".

## Pytania do człowieka

| Pytanie       | O co chodzi                                                                  | Kiedy                                             |
| ------------- | ---------------------------------------------------------------------------- | ------------------------------------------------- |
| `opis`        | jak przebiega przetwarzanie, skąd są dane, kto ma dostęp                     | zawsze                                            |
| `skala`       | ile osób, jak długo, w jakim kontekście                                      | zawsze                                            |
| `interes`     | prawnie uzasadniony interes                                                  | gdy jest podstawą w rejestrze                     |
| `tajemnica`   | kto przetwarza dane i z czego wynika jego tajemnica zawodowa (art. 9 ust. 3) | gdy rejestr podaje art. 9 ust. 2 lit. h           |
| `art22`       | który wyjątek z art. 22 ust. 2 pozwala na decyzję bez człowieka              | gdy na pytanie o decyzje automatyczne padło „tak” |
| `drogi`       | dokąd kod wysyła dane poza bazę i skąd to wiadomo                            | gdy nie ma pełnego raportu `stonekeep flows`      |
| `niezbednosc` | czy każda kategoria danych jest potrzebna do celu i przez ten okres          | zawsze                                            |
| `prawa`       | jak osoby są informowane i jak realizują swoje prawa                         | zawsze                                            |
| `opinie-osob` | czy zasięgnięto opinii osób albo dlaczego nie (art. 35 ust. 9)               | zawsze                                            |

`prawa` należą w dokumencie do części o niezbędności i proporcjonalności (art. 35 ust. 7 lit. b):
załącznik 2 do WP 248 wymienia tam środki służące prawom osób.

**Przesłanka z art. 9 ust. 2.** Rejestr czynności ma ją w polu `specialCategoryConditions`. Dokument
drukuje ją w faktach obok podstawy prawnej z art. 6. Zmiana przesłanki w rejestrze odsyła `tajemnica` do
ponownej odpowiedzi.

**Art. 22.** Pytanie wymienia trzy wyjątki z ust. 2: umowę, przepis prawa i wyraźną zgodę. Prawnie
uzasadniony interes (art. 6 ust. 1 lit. f) do nich nie należy i pytanie mówi to wprost.

**Drogi danych w kodzie.** Bez raportu `stonekeep flows` (`--drogi`) program nie wie, czy kod wysyła dane
do logów, wiadomości albo usług zewnętrznych. Raport może też być niepełny: pliku nie dało się przeczytać,
język nie jest analizowany, zapytania nie udało się przypisać do tabeli. Program pokazuje wtedy te miejsca
(„Czego raport dróg nie przeczytał”) i w obu przypadkach wymaga odpowiedzi człowieka: co sprawdzono i jak.
Tylko pełny raport zdejmuje to pytanie.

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

Dwa ryzyka wynikają z odpowiedzi wstępnej oceny, nie z plików:

| Ryzyko                  | Kiedy program je proponuje                           |
| ----------------------- | ---------------------------------------------------- |
| `bledna-ocena`          | „tak” na pytanie o ocenę albo profilowanie osób      |
| `decyzja-bez-czlowieka` | „tak” na pytanie o decyzje zautomatyzowane (art. 22) |

Własne ryzyko dodaje `--dodaj`. Ryzyko, które nie dotyczy czynności, zamyka `--nie-dotyczy --reason`.
Lista propozycji nie jest zamknięta, więc analizę kończy pytanie „Czy są inne ryzyka dla osób?”:
odpowiedzią jest własne ryzyko albo `stonekeep dpia ryzyko <czynność> --innych-nie-ma`. Bez niej oceny nie
da się zakończyć.

### Środek, który jeszcze nie działa

Środek w toku ma termin i rolę osoby, która za niego odpowiada. Obie opcje są wymagane i dotyczą środka
podanego tuż przed nimi. Nazwa środka musi być nazwą: same cyfry program odrzuca.

```bash
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --prawdopodobienstwo <1-4> --waga <1-4> --srodek "PESEL zamaskowany w panelu" --srodek "szyfrowanie kolumny z numerem PESEL" --termin 2027-03-31 --odpowiada programista --dzis-prawdopodobienstwo <1-4> --dzis-waga <1-4> --po-prawdopodobienstwo <1-4> --po-waga <1-4> --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --wykonano 2 --role programista
```

Środek, którego jeszcze nie ma, niczego dziś nie zmniejsza. Dlatego ryzyko ma wtedy dwie wartości po
środkach: **dziś**, ze środkami, które już działają (`--dzis-…`), i **po wdrożeniu** wszystkich. Dokument
pokazuje obie, a podsumowanie i wskazania przy art. 36 biorą dzisiejszą. Ocenę można wtedy zakończyć tylko
warunkowo: dokument mówi „Ocena zakończona warunkowo: jeden środek ma zacząć działać do 2027-03-31”,
nigdy samo „Ocena zakończona”.

Gdy termin minie, `sprawdz` kończy się kodem `1`, a ocena przestaje być zakończona. `--wykonano <nr>`
zapisuje, że środek działa; odpowiedź o art. 36 i zakończenie wymagają wtedy potwierdzenia, bo zapadły przy
innym stanie środków. Stan środków jest częścią odcisku tych wpisów: usunięcie terminu i roli ręcznie
w pliku nie zamienia środka w działający, tylko daje kod `1` albo `2`.

### Skala

Skala ma cztery stopnie, osobno dla prawdopodobieństwa i dla wagi skutku. Znaczenie stopni jest wypisane
w dokumencie. Program sprawdza tylko spójność: obie wartości są wymagane, wartość po środkach nie może być
wyższa niż przed nimi, a bez działających środków nie może być niższa.

Dokument wyróżnia przy pytaniu o art. 36 dwie rzeczy, żeby człowiek ich nie przeoczył: ryzyko, które dziś
ma prawdopodobieństwo i wagę co najmniej 3, oraz **każde** ryzyko o wadze 4, także przy małym
prawdopodobieństwie, bo skutek nieodwracalny zasługuje na namysł niezależnie od tego, jak rzadko się
zdarza. To umowa programu, nie próg z przepisu. Lista stoi pod pytaniem, bez zdania, które podpowiadałoby
odpowiedź; odpowiada człowiek.

Ryzyko z odpowiedzią „nie występuje”, którego fakty się zmieniły (na przykład doszedł odbiorca), trzeba
ocenić od nowa. `potwierdz` go nie przyjmie i nie zapisze wtedy niczego z całego polecenia.

## Kiedy ocena jest nieaktualna

Art. 35 ust. 11: „W razie potrzeby, przynajmniej gdy zmienia się ryzyko wynikające z operacji
przetwarzania, administrator dokonuje przeglądu, by stwierdzić, czy przetwarzanie odbywa się zgodnie
z oceną skutków dla ochrony danych”. Przegląd ma więc dwa pytania: czy zmieniło się ryzyko i czy
przetwarzanie nadal wygląda tak, jak opisuje ocena. Na pierwsze program odpowiada w części, którą widać
w plikach: `stonekeep dpia sprawdz` porównuje fakty, na których podano każdą odpowiedź, z faktami
z dzisiaj. O drugie pyta człowieka w przeglądzie (`--odstepstwo`).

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
| zmiana przesłanki z art. 9 ust. 2             | `tajemnica`                                                                       |
| raport dróg zaczął albo przestał być pełny    | `drogi`                                                                           |
| raport dróg jest starszy niż kod              | `drogi`; patrz „Raport dróg i stan kodu” niżej                                    |
| tabela wyjęta z `entities` czynności          | wpis `rejestr:usunieta:<tabela>`; patrz „Co wyszło z oceny” niżej                 |
| tabela z danymi osobowymi poza rejestrem      | patrz „Dane osobowe poza rejestrem” niżej                                         |

Zalecenia inspektora, stanowisko administratora, odpowiedź o art. 36 i decyzja o zakończeniu dotyczą
całości. Gdy którakolwiek odpowiedź pod nimi się zmieni, wymagają potwierdzenia, ale dopiero po niej.
Zalecenia potwierdza rola, która je wydała; pozostałe trzy administrator.

### Raport dróg i stan kodu

`stonekeep flows --format json` dopisuje do raportu pole `sources`: jeden skrót SHA-256 policzony ze
skrótów ścieżek i treści plików kodu, które analiza czyta, oraz ich liczbę. W polu nie ma żadnej ścieżki
ani wiersza kodu. `stonekeep dpia … --drogi raport.json` liczy ten sam skrót dla dzisiejszego kodu:

- skrót się zgadza: raport jest faktem, jak dotąd;
- skrót się różni: raport powstał dla innego stanu kodu. Program mówi to w faktach, a odpowiedź `drogi`
  wraca do ponownego przejrzenia. Wystarczy utworzyć raport od nowa;
- raport nie ma pola `sources` (starsza wersja, raport napisany ręcznie): jego wiek jest nieznany, co
  program traktuje jak brak pewności, nie jak świeży raport.

Pole jest dodatkowe: programy, które czytają raport JSON, nie muszą go znać.

### Co wyszło z oceny

- **Tabela.** Każda odpowiedź pamięta tabele czynności: te z `entities` w rejestrze i te, z których
  pochodzą pola. Gdy tabela zniknie z czynności, a mapa danych nie ma jej pól (więc żadna zmiana pól tego
  nie pokaże), `sprawdz` wypisuje `rejestr:usunieta:<tabela>` i kończy się kodem `1`, dopóki człowiek nie
  zapisze, co się z nią stało: `stonekeep dpia potwierdz <czynność> rejestr:usunieta:<tabela> --reason "…"
--role …`. Powód stoi potem w dokumencie.
- **Własne ryzyko.** Usuwa je `stonekeep dpia ryzyko <czynność> <ryzyko> --usun --reason "…" --role …`.
  Nazwa ryzyka, powód, rola i dzień zostają w pliku i w dokumencie („Co usunięto z oceny”). Ryzyka, które
  proponuje program, nie da się usunąć; odpowiada się na nie `--nie-dotyczy`. Zakończenie zapamiętuje
  listę ryzyk: ryzyko wycięte potem ręcznie z pliku `sprawdz` wymienia z nazwy.

### Dane osobowe poza rejestrem

Ocena obejmuje tabele, które rejestr przypisuje czynności. Nowa tabela z numerem PESEL, której nie ma
w żadnej czynności, nie zmienia więc żadnej odpowiedzi. Żeby nie przeszła niezauważona:

- `stonekeep dpia sprawdz` wymienia każdą tabelę z polami danych osobowych, której nie ma w żadnej
  czynności rejestru, i kończy się kodem `1`. To samo dotyczy tabeli wyjętej z rejestru.
- Stwierdzeniem jest to tylko wtedy, gdy choć jedno pole tabeli skaner rozpoznał wyraźnie (pewność co
  najmniej 0,80) albo kategorię ustawił człowiek. Tabela, w której są wyłącznie pola rozpoznane słabiej
  (na przykład `oferty.stanowisko`: słowo pasuje do danych o zatrudnieniu, ale w tabeli ofert pracy
  nie opisuje żadnej osoby), jest pytaniem do człowieka: `sprawdz` wypisuje ją osobno, ze znakiem `?`
  i z pewnością rozpoznania, i **nie zmienia kodu wyjścia**. W JSON są to `outsideQuestions`.
- Gdy taką tabelę łączy klucz obcy z tabelą ocenionej czynności, ocena tej czynności wraca do ponownego
  przejrzenia i nie jest „zakończona”. Tego wpisu nie da się potwierdzić: tabelę trzeba dopisać do
  czynności w rejestrze (wtedy program pyta o odpowiedzi, których dotyczy) albo do innej czynności.

Klucze obce program czyta ze schematu projektu (migracje, Prisma i inne źródła `stonekeep scan`). Powiązania,
którego w schemacie nie ma, nie widzi.

### Odcisk to nie podpis

Decyzje i zalecenia mają w pliku pole `covers`: skrót treści, których dotyczą, roli i dnia. Zmiana
odpowiedzi, stanu środka, autora (`by:`) albo słów samego wpisu ręcznie w pliku sprawia, że odcisk
przestaje pasować: `sprawdz` kończy się kodem `1` i wpis wymaga potwierdzenia.

Odcisk wykrywa pomyłkę i niedbałą poprawkę. **Nie jest podpisem** i niczego nie dowodzi: kto zna sposób
liczenia, policzy go od nowa. Tego, kto i kiedy naprawdę zapisał odpowiedź, dowodzi historia pliku
w git (autor i data commitu, najlepiej z podpisanymi commitami i przeglądem zmian), a nie pole `by`.

Odpowiedź, która po zmianie nadal jest prawdziwa, potwierdza `stonekeep dpia potwierdz <czynność> <część>
--role …`. Inną trzeba podać od nowa. Po podziale czynności `stonekeep dpia przenies <stara> <nowa>`
przenosi odpowiedzi do nowej czynności jako wymagające sprawdzenia; opinia inspektora i decyzja nie
przechodzą, bo dotyczyły innej czynności.

### Przegląd, czyli to, czego program nie widzi

Dzień następnego przeglądu ustawia człowiek: `stonekeep dpia przeglad <czynność> --do <data> --role …`.
Dopóki ten dzień nie nadszedł, można go przesunąć. Gdy minie, `sprawdz` kończy się kodem `1`, a przegląd
wymaga czterech odpowiedzi o tym, czego nie pokazuje żaden plik projektu:

| Opcja          | Pytanie                                                            | „tak” odsyła do ponownego przejrzenia |
| -------------- | ------------------------------------------------------------------ | ------------------------------------- |
| `--skala`      | czy zmieniła się liczba osób albo zakres danych                    | `skala`                               |
| `--uzycie`     | czy tych samych danych używa się w nowy sposób albo do nowego celu | `opis`, `niezbednosc`                 |
| `--dostawca`   | czy doszedł dostawca albo odbiorca, którego nie ma w rejestrze     | `opis`, `prawa`                       |
| `--odstepstwo` | czy przetwarzanie odbiega od tego, co opisuje ocena                | `opis`, `niezbednosc`                 |

```bash
stonekeep dpia przeglad zlecenia-nfz --do 2028-12-21 --skala tak --uzycie nie --dostawca nie --odstepstwo nie --role "właściciel sklepu"
```

W czynności, dla której zdecydowano, że oceny się nie przeprowadza, „tak” odsyła do ponownego przejrzenia
samą tę decyzję. Program nie sprawdza, czy odpowiedzi są prawdziwe, i nie przypomina o terminie sam: mówi
o nim wtedy, gdy ktoś uruchomi `sprawdz`, na przykład w CI.

Zmianę nazwy tabeli program rozpoznaje sam, gdy stara tabela zniknęła, a dokładnie jedna nowa ma co
najmniej połowę tych samych kolumn w tych samych kategoriach. Zmianę nazwy kolumny rozpoznaje z wpisu
`renamed` w mapie danych. W innych przypadkach widzi kolumnę usuniętą i dodaną: pyta wtedy o więcej, niż
trzeba, ale niczego nie ukrywa.

Kody wyjścia `sprawdz`:

| Kod | Znaczenie                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------- |
| `0` | każda odpowiedź dotyczy obecnego stanu projektu                                                                                 |
| `1` | odpowiedź jest starsza niż projekt albo czeka na potwierdzenie; minął termin przeglądu albo środka; dane osobowe poza rejestrem |
| `2` | błąd użycia: brak rejestru, uszkodzony plik odpowiedzi, nieznana czynność                                                       |
| `4` | nic się nie zestarzało, ale brakuje odpowiedzi (z `--tylko-zmiany` ten przypadek daje `0`)                                      |

## Dokument

Kolejność jest dla czytelnika, właściciela albo inspektora: stan oceny, „W skrócie” na jednym ekranie (jakie
dane, czyje, ile ryzyk, które dziś mają obie wartości co najmniej 3 albo wagę 4, środki w toku, co jest
otwarte, kto oceniał, kto doradzał, kto zdecydował i kiedy, następny przegląd), otwarte pytania, jedna tabela wszystkich ryzyk, a dopiero potem części z art. 35 ust. 7.
Punkt 1 pokazuje wynik wstępnej oceny, kryteria, które są spełnione, ze źródłem, i decyzję. Pełne listy
14 pytań i 24 kryteriów są w załączniku na końcu. Strona HTML drukuje się na A4 bez przeciętych wierszy,
a na telefonie każda wartość ma przy sobie nazwę swojej kolumny.

## Plik `stonekeep.dpia.yaml`

Jeden plik na projekt, do przeglądu w git. Dla każdej czynności: odpowiedzi wstępnej oceny, decyzja,
odpowiedzi na pytania, ryzyka, zalecenia inspektora, stanowisko administratora, odpowiedź o art. 36,
decyzja o zakończeniu oraz lista
`facts`, czyli stany faktów, na których podano odpowiedzi. Komentarze w pliku zostają przy zapisie. Stanów
`facts` nie poprawia się ręcznie: odpowiedź, która wskazuje stan nieobecny w pliku, jest błędem (kod `2`),
a nie pustą oceną.

## Źródła prawa i co sprawdzono

Sprawdzone 26 grudnia 2026 r. w źródłach pierwotnych. Program nie pobiera tych stron; cytuje tylko to, co
tu opisano.

| Źródło                                                                                                              | Co z niego wzięto                                                                                                                                                                                                      | Gdzie czytano                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RODO, art. 35 ust. 1 do 11, art. 36 ust. 1 do 3, art. 37 ust. 1, art. 39 ust. 1 lit. c                              | części oceny z art. 35 ust. 7 lit. a do d, konsultacja z inspektorem (ust. 2), trzy przypadki z ust. 3, opinia osób (ust. 9), przegląd (ust. 11), uprzednie konsultacje i terminy organu (8 tygodni, przedłużenie o 6) |
| RODO, art. 9 ust. 2 lit. h i ust. 3, art. 22 ust. 1 do 4, art. 38 ust. 3 i 6, art. 30 ust. 1 lit. e i ust. 2 lit. c | tajemnica zawodowa jako warunek lit. h; trzy wyjątki z art. 22 ust. 2 (umowa, przepis, wyraźna zgoda); inspektor bez konfliktu interesów; dokumentacja zabezpieczeń tylko dla przekazań z art. 49 ust. 1 akapit drugi  | polski tekst z Dz. Urz. UE L 119 z 4.5.2016 w kopii Urzędu Publikacji UE: `publications.europa.eu/resource/cellar/3e485e15-11bd-11e6-ba9a-01aa75ed71a1.0018.03/DOC_1` |
| Komunikat Prezesa UODO z 17 czerwca 2019 r., M.P. 2019 poz. 666, ogłoszony 8 lipca 2019 r.                          | dwanaście kryteriów (nagłówki dosłownie), zasada „co do zasady przynajmniej dwa", przykłady nie są wyczerpujące; komunikat zastąpił wykaz z 17 sierpnia 2018 r. (M.P. poz. 827)                                        | [monitorpolski.gov.pl/MP/2019/666](https://monitorpolski.gov.pl/MP/2019/666), plik PDF                                                                                |
| Strona UODO o wykazie (z 31 marca 2025 r.)                                                                          | potwierdzenie: 12 kryteriów, zasada dwóch, wykaz uzupełnia WP 248                                                                                                                                                      | [uodo.gov.pl/en/553/1882](https://uodo.gov.pl/en/553/1882)                                                                                                            |
| Wytyczne WP 248 rev.01 Grupy Roboczej Art. 29, przyjęte 4 kwietnia 2017 r., zmienione 4 października 2017 r.        | dziewięć kryteriów (s. 9 do 11), „w większości przypadków" dwa, dokumentowanie powodów braku oceny, ocena jako proces ciągły, załącznik 2                                                                              | [ec.europa.eu/newsroom/article29/items/611236](https://ec.europa.eu/newsroom/article29/items/611236), tekst angielski                                                 |
| Zatwierdzenie WP 248 przez EROD 25 maja 2018 r.                                                                     | wytyczne nadal obowiązują jako wytyczne EROD                                                                                                                                                                           | [edpb.europa.eu](https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/data-protection-impact-assessments-high-risk-processing_en)                       |

Czego nie udało się sprawdzić albo co jest nasze:

- **Art. 35 ust. 3 lit. b po polsku.** Tekst z Dz. Urz. UE L 119 z 4.5.2016, który czytano, mówi o danych
  „dotyczących wyroków skazujących i naruszeń prawa”. Komunikat Prezesa UODO (M.P. 2019 poz. 666,
  kryterium 4) mówi o „wyrokach skazujących i czynach zabronionych”, co odpowiada sprostowaniu polskiego
  tekstu RODO z 2018 r. Samego sprostowania nie udało się otworzyć (strona EUR-Lex zwróciła pustą treść),
  więc program używa słów komunikatu, który czytano, a zgodność ze sprostowaniem jest **niesprawdzona**.
- **Liczenie kryteriów z dwóch źródeł razem** to nasze odczytanie; zobacz „Jak program liczy kryteria”.
- **Wyróżnienie wagi 4** przy art. 36 i **dwie wartości ryzyka** (dziś i po wdrożeniu) to umowa programu.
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
  przez `--drogi`. Bez raportu albo z raportem niepełnym program nie zgaduje: pyta człowieka (`drogi`)
  i zapisuje, co usłyszał. Tej odpowiedzi nie sprawdza.
- Rozdział ról opiera się na nazwie roli, którą ktoś wpisał. Program nie wie, kim jest osoba przy
  klawiaturze; dowodem autorstwa jest historia w git. Rozpoznawanie roli inspektora zna polski, angielski
  i niemiecki; innego języka albo własnej nazwy stanowiska nie rozpozna.
- Dzień wpisu to dzień polecenia (zegar komputera albo `--date`). Program pilnuje kolejności dni
  w pliku, a nie tego, czy zegar mówi prawdę.
- Odcisk kodu w raporcie dróg obejmuje pliki, które czyta analiza dróg. Zmiana w pliku, którego analiza
  nie czyta (szablon, konfiguracja), go nie zmienia.
- Dane poza rejestrem program widzi tylko jako pola, które skaner rozpoznał jako dane osobowe, a powiązanie
  tylko jako klucz obcy w schemacie.
- Ocena dotyczy jednej czynności z rejestru. Jednej oceny dla kilku podobnych czynności (art. 35 ust. 1
  zdanie drugie) nie ma.
- Nie ma katalogu zagrożeń ani zasobów, wyceny ryzyka dla firmy ani obiegu akceptacji. O terminach
  przeglądu i środków mówi `sprawdz`; program nikogo nie zawiadamia. Wersje dokumentu to historia pliku w git.
- Dokument jest po polsku.
