# Sklep Rumianek: ocena skutków, która wie, kiedy jest nieaktualna

**To przykład.** Sklep, spółka i zlecenia są zmyślone, w plikach nie ma danych żadnej osoby. Odpowiedzi
w ocenie pokazują, jak działa `stonekeep dpia`, a nie jak należy ocenić prawdziwy sklep medyczny.

Sklep internetowy sprzedaje wyroby medyczne i realizuje zlecenia z refundacją NFZ. W bazie ma tabelę
`zlecenia_nfz` z numerem PESEL i rozpoznaniem choroby pacjenta. Rejestr czynności ma trzy czynności:
`zamowienia`, `zlecenia-nfz` i `newsletter`.

| Plik                                     | Co to jest                                             |
| ---------------------------------------- | ------------------------------------------------------ |
| `projekt/migracje/001_start.sql`         | schemat bazy                                           |
| `projekt/stonekeep-datamap.json`         | mapa danych, zapisana przez `stonekeep scan`           |
| `projekt/stonekeep.ropa.yaml`            | rejestr czynności, napisany przez człowieka            |
| `projekt/stonekeep.dpia.yaml`            | odpowiedzi ludzi, zapisane poleceniami z kroków 1 do 4 |
| `projekt/ocena-zlecenia-nfz.md`, `.html` | dokument oceny                                         |
| `zmiana/002_orzeczenie.sql`              | zmiana w kodzie: dwie nowe kolumny                     |
| `po-zmianie.txt`                         | co po tej zmianie mówi `stonekeep dpia sprawdz`        |
| `projekt/stonekeep.audyt.yaml`           | audyt: wyniki punktów i ustalenia (krok 6)             |
| `projekt/audyt.md`, `.html`              | raport z audytu                                        |
| `po-zmianie-audyt.txt`                   | co po tej zmianie mówi `stonekeep audyt sprawdz`       |

Pliki w repozytorium są już po krokach 1 do 4. Żeby przejść je samodzielnie, skopiuj folder `projekt`
w inne miejsce, usuń z kopii `stonekeep.dpia.yaml` i uruchamiaj polecenia w tej kopii. Test
`packages/cli/test/dpia-example.test.ts` robi dokładnie to i porównuje wynik z plikami przykładu.

Na terminalu wystarczy samo `stonekeep dpia`: polecenie prowadzi przez te same pytania po kolei
i zapisuje każdą odpowiedź. Kroki niżej są tym samym w postaci poleceń, które można wkleić do skryptu.

Trzy role, każda robi swoje. **Kierownik sklepu** odpowiada na pytania i ocenia ryzyko. **Właściciel
sklepu** podejmuje decyzje administratora: czy ocenę przeprowadzić, co z zaleceniami inspektora, czy
pozostaje wysokie ryzyko, czy ocenę zakończyć. **Inspektor ochrony danych (IOD)** tylko doradza
(art. 35 ust. 2 i art. 39 ust. 1 lit. c RODO). Decyzji w roli inspektora program nie zapisze, a zaleceń
inspektora nie przyjmie od roli, która decydowała.

## 1. Czy ocena jest potrzebna

```bash
stonekeep scan
stonekeep dpia wstepna
stonekeep dpia wstepna zlecenia-nfz
```

Na jedno pytanie program odpowiada sam: mapa danych ma pole `zlecenia_nfz.rozpoznanie_choroby` kategorii
„zdrowie". Reszta czeka na człowieka, więc wynik to „brak odpowiedzi".

```bash
stonekeep dpia kryterium zlecenia-nfz duza-skala nie --role "kierownik sklepu" --uwaga "około 400 zleceń rocznie, jeden sklep"
stonekeep dpia kryterium zlecenia-nfz osoby-wymagajace-ochrony tak --role "kierownik sklepu" --uwaga "pacjenci, w tym osoby starsze"
stonekeep dpia kryterium zlecenia-nfz pozostale nie --role "kierownik sklepu"
stonekeep dpia potrzeba zlecenia-nfz tak --role "właściciel sklepu" --reason "Dane o zdrowiu i osoby wymagające szczególnej opieki: dwa różne kryteria. Oceny nie robi za nas inspektor; przeprowadza ją kierownik sklepu, decyduję ja."
stonekeep dpia kryterium zamowienia pozostale nie --role "kierownik sklepu"
stonekeep dpia potrzeba zamowienia nie --role "właściciel sklepu" --reason "Zwykła sprzedaż wysyłkowa, żadne kryterium nie jest spełnione."
stonekeep dpia kryterium newsletter pozostale nie --role "kierownik sklepu"
stonekeep dpia potrzeba newsletter nie --role "właściciel sklepu" --reason "Sam adres e-mail, za zgodą; żadne kryterium nie jest spełnione."
```

## 2. Czego program nie wie

```bash
stonekeep dpia pytania zlecenia-nfz
stonekeep dpia odpowiedz zlecenia-nfz opis "Dane pochodzą z dwóch źródeł: numer zlecenia i PESEL podaje pacjent albo osoba, którą upoważnił, a treść zlecenia (w tym rozpoznanie) sklep pobiera z systemu NFZ. Zlecenie wystawia osoba uprawniona, np. lekarz; NFZ je potwierdza i rozlicza refundację. Sklep wydaje wyrób i przekazuje NFZ dane o realizacji. Baza działa u dostawcy hostingu, panel zleceń jest częścią platformy sklepu; obaj dostawcy przetwarzają dane na podstawie umów powierzenia. Dostęp do zleceń mają dwie osoby z obsługi. Dane są usuwane po 5 latach od końca roku realizacji." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz skala "Około 400 zleceń rocznie, klienci z jednego województwa. Pacjent nie ma wpływu na zakres danych: określa go wzór zlecenia." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz tajemnica "Zlecenia obsługują dwie osoby, które podpisały zobowiązanie do zachowania poufności. Przepisu, z którego wynikałaby ich tajemnica zawodowa, nie umiem wskazać. Pytanie do inspektora: czy lit. h jest tu właściwą przesłanką." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz drogi "Raportu stonekeep flows jeszcze nie ma. Programista przejrzał kod 14 grudnia 2026 r.: dane zlecenia nie trafiają do logów ani do wiadomości e-mail; wiadomość do pacjenta zawiera tylko numer zamówienia. Poza bazą dane idą wyłącznie do systemu NFZ." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz niezbednosc "PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia, a okres 5 lat wynika z rozliczeń z NFZ." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz prawa "Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz opinie-osob "Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić." --role "kierownik sklepu"
```

## 3. Ryzyko dla osób

```bash
stonekeep dpia ryzyka zlecenia-nfz
stonekeep dpia ryzyko zlecenia-nfz nieuprawniony-dostep --prawdopodobienstwo 3 --waga 3 --srodek "logowanie dwuetapowe do panelu" --srodek "dostęp do zleceń tylko dla dwóch osób" --po-prawdopodobienstwo 2 --po-waga 3 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz niepozadana-zmiana --prawdopodobienstwo 2 --waga 2 --srodek "historia zmian zlecenia: błąd widać i można go cofnąć" --po-prawdopodobienstwo 2 --po-waga 1 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz utrata-danych --prawdopodobienstwo 2 --waga 3 --srodek "codzienna szyfrowana kopia zapasowa, odtwarzana próbnie co kwartał" --po-prawdopodobienstwo 2 --po-waga 1 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz zdrowie --prawdopodobienstwo 2 --waga 4 --srodek "rozpoznanie widoczne tylko w widoku zlecenia, nie na liście" --po-prawdopodobienstwo 1 --po-waga 4 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --prawdopodobienstwo 3 --waga 3 --srodek "PESEL zamaskowany w panelu poza chwilą rozliczenia" --srodek "szyfrowanie kolumny z numerem PESEL" --termin 2027-03-31 --odpowiada programista --dzis-prawdopodobienstwo 2 --dzis-waga 3 --po-prawdopodobienstwo 1 --po-waga 3 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz dane-wrazliwe-u-odbiorcy --prawdopodobienstwo 2 --waga 3 --srodek "umowy powierzenia z dostawcą hostingu i z dostawcą platformy" --srodek "NFZ dostaje tylko dane wymagane do rozliczenia" --po-prawdopodobienstwo 1 --po-waga 3 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz --dodaj "Osoba odbierająca wyrób dowiaduje się o rozpoznaniu pacjenta" --skutek "Ktoś z rodziny albo sąsiad poznaje chorobę pacjenta wbrew jego woli." --prawdopodobienstwo 2 --waga 3 --srodek "na dokumencie wydania nie ma rozpoznania ani numeru PESEL" --po-prawdopodobienstwo 1 --po-waga 3 --role "kierownik sklepu"
stonekeep dpia ryzyko zlecenia-nfz --innych-nie-ma --role "kierownik sklepu"
```

## 4. Inspektor, art. 36, decyzja, dokument

```bash
stonekeep dpia iod zlecenia-nfz "Zalecam: 1) potwierdzić u prawnika przesłankę z art. 9 ust. 2, bo sklep nie jest podmiotem leczniczym; 2) przegląd uprawnień do zleceń co pół roku; 3) pseudonimizację rozpoznań w bazie." --role IOD
stonekeep dpia stanowisko zlecenia-nfz czesciowo --role "właściciel sklepu" --reason "Zalecenia 1 i 2 przyjmujemy: opinia prawna do 31 stycznia 2027 r., przegląd uprawnień w czerwcu i grudniu. Zalecenia 3 nie przyjmujemy teraz: platforma sklepu nie pozwala trzymać rozpoznań osobno; wrócimy do tego przy przeglądzie oceny."
stonekeep dpia konsultacje zlecenia-nfz nie --role "właściciel sklepu" --reason "Ujawnienie rozpoznania miałoby skutek nieodwracalny (waga 4), ale rozpoznanie widzą dwie osoby i tylko w widoku zlecenia. Do 31 marca 2027 r. PESEL nie jest szyfrowany w bazie; uwzględnia to wartość na dziś. Żadne ryzyko nie ma dziś obu wartości co najmniej 3."
stonekeep dpia zakoncz zlecenia-nfz --role "właściciel sklepu"
stonekeep dpia przeglad zlecenia-nfz --do 2027-12-21 --role "właściciel sklepu"
stonekeep dpia przeglad zamowienia --do 2027-12-21 --role "właściciel sklepu"
stonekeep dpia przeglad newsletter --do 2027-12-21 --role "właściciel sklepu"
stonekeep dpia dokument zlecenia-nfz -o ocena-zlecenia-nfz.md
stonekeep dpia dokument zlecenia-nfz -o ocena-zlecenia-nfz.html
stonekeep dpia sprawdz
```

Jeden środek jeszcze nie działa: szyfrowanie kolumny ma termin 31 marca 2027 r. i rolę „programista”.
Dlatego ryzyko `tozsamosc` ma dwie wartości po środkach, dzisiejszą (2 / 3) i tę po wdrożeniu (1 / 3),
a dokument mówi „Ocena zakończona warunkowo: jeden środek ma zacząć działać do 2027-03-31”. Po terminie
`stonekeep dpia sprawdz` kończy się kodem `1`, dopóki ktoś nie zapisze
`stonekeep dpia ryzyko zlecenia-nfz tozsamosc --wykonano 2 --role programista`. Wtedy właściciel jeszcze
raz potwierdza odpowiedź o art. 36 i zakończenie, bo obie zapadły, gdy środek nie działał.

Właściciel nie przyjął jednego z trzech zaleceń inspektora. Dokument podaje to wprost, razem
z uzasadnieniem.

`stonekeep dpia zakoncz` przed którymkolwiek z kroków wyżej kończy się kodem `4` i listą tego, czego
brakuje. `stonekeep dpia sprawdz` po wszystkich krokach kończy się kodem `0`.

## 5. Zmiana w kodzie

Programista dodaje do zleceń stopień niepełnosprawności i numer rachunku do zwrotu nadpłaty:

```bash
cp ../zmiana/002_orzeczenie.sql migracje/
stonekeep scan
stonekeep dpia sprawdz
```

Wynik (kod `1`) jest w [`po-zmianie.txt`](po-zmianie.txt). Nowa kolumna o zdrowiu należy do kategorii, która
już była: do przejrzenia są niezbędność, tajemnica zawodowa i ryzyka tej kategorii. Numer rachunku wnosi
nową kategorię: do przejrzenia są też opis, skala, drogi danych w kodzie, ryzyka ogólne i pytanie o inne
ryzyka, a ryzyko `finanse` czeka na pierwszą ocenę. Odpowiedzi o prawach osób, o opinii pacjentów
i ryzyko `tozsamosc` zostają aktualne. Czynności `zamowienia` i `newsletter` nie są dotknięte. Dokument
nie mówi już „Ocena zakończona”.

Dalej: nowa odpowiedź (`stonekeep dpia odpowiedz`, `stonekeep dpia ryzyko`) albo, jeśli stara nadal jest
prawdziwa, `stonekeep dpia potwierdz zlecenia-nfz <część> --role <rola>`. Potem inspektor potwierdza albo zmienia
zalecenia (`iod`), a właściciel `stanowisko`, `konsultacje` i `zakoncz`. Decyzje zapisuje tylko rola
z rejestru (`controller.decisionRole: właściciel sklepu`); w innym projekcie ustawia ją raz
`stonekeep dpia decyduje "<rola>"`.

Opis polecenia i źródeł prawa: [`packages/docs/dpia.md`](../../packages/docs/dpia.md).

## 6. Audyt

Ten sam projekt ma też audyt ochrony danych: 58 punktów kontrolnych z RODO i z polskich ustaw oraz jeden
punkt własny sklepu, przy każdym fakty z projektu i wynik podany przez człowieka. W przykładzie ocenia
inspektor (rola `IOD`). Trzy punkty o samym inspektorze ocenia właściciel sklepu, żeby inspektor nie
oceniał własnej pozycji. Właściciel odpowiada też raz na pytanie o zakres: sklep nie przetwarza danych
dla innych firm, więc osiem dalszych punktów tego obszaru dostaje wynik „nie dotyczy” bez pytania.
Audyt kończy właściciel, bo to jego rolę rejestr czynności nazywa jako decydującą
(`controller.decisionRole`); inspektorowi polecenie odmawia. Odpowiedzi są zmyślone tak samo jak firma.

```bash
stonekeep audyt punkty
stonekeep audyt punkt umowy-powierzenia
stonekeep audyt ocen podstawa-prawna spelnione --dowod "Rejestr czynności: każda z trzech czynności ma podstawę; przegląd rejestru z grudnia 2026 r." --role IOD
stonekeep audyt ocen iod-pozycja spelnione --dowod "Inspektor opiniuje nowych dostawców i zmiany w formularzach, podlega właścicielowi sklepu i nie pełni w sklepie innej funkcji." --role "właściciel sklepu"
stonekeep audyt wlasny zlecenia-papierowe "Czy papierowe zlecenia NFZ leżą w zamkniętej szafie i czy są niszczone po okresie przechowywania?" --dlaczego "Umowa z oddziałem funduszu wymaga ochrony dokumentacji papierowej. Program widzi bazę danych, papieru nie." --zrodlo "umowa z oddziałem NFZ (przykład), część o ochronie dokumentacji" --role IOD
stonekeep audyt ocen rola-przetwarzajacego nie-dotyczy --reason "Sklep przetwarza tylko dane własnych klientów i pacjentów; nie prowadzi systemów innych firm i nie ma dostępu do cudzych baz." --role "właściciel sklepu"
stonekeep audyt ocen umowy-powierzenia niespelnione --role IOD
stonekeep audyt ustalenie umowy-powierzenia "Dostawca hostingu przetwarza dane sklepu, a nie ma go wśród odbiorców w rejestrze i nie ma z nim umowy powierzenia." --waga duza --dzialanie "Zawrzeć umowę powierzenia z dostawcą hostingu i dopisać go do rejestru czynności." --odpowiada "właściciel sklepu" --termin 2027-03-15 --role IOD
# ... pozostałe punkty; pełna lista kroków jest w packages/cli/test/audyt-example.test.ts
stonekeep audyt zakoncz --role "właściciel sklepu"
stonekeep audyt przeglad --do 2027-12-22 --role "właściciel sklepu"
# pięć dni później: działanie wykonane, punkt oceniony ponownie, audyt zakończony jeszcze raz
stonekeep audyt wykonano polityki-1 --dowod "Dokument zasad w wersji z 24 grudnia 2026 r. ma dzień przeglądu i wskazuje kierownika sklepu." --role IOD
stonekeep audyt ocen polityki spelnione --dowod "Dokument „Zasady ochrony danych w sklepie” w wersji z 24 grudnia 2026 r.: dostęp, uprawnienia, naruszenia, żądania osób, dzień przeglądu i rola odpowiedzialna." --role IOD
stonekeep audyt zakoncz --role "właściciel sklepu"
stonekeep audyt raport -o audyt.html
```

Raport ([`projekt/audyt.md`](projekt/audyt.md)) zaczyna się od jednego ekranu: co jest otwarte, które
działania są po terminie, które punkty są niespełnione albo spełnione częściowo (pytaniem, nie kodem), kto
audytował i kiedy. Nagłówek brzmi „Przegląd zakończony 2026-12-27, niespełnione: 1, działania w toku: 2” i zaraz dodaje,
że to własny przegląd firmy, nie certyfikat. Nie ma w nim punktacji ani procentów. Dwa punkty mają wynik
inny niż „spełnione” i działanie z terminem; osiem nie dotyczy sklepu, z uzasadnieniem, a osiem bierze
ten wynik z odpowiedzi o zakresie. Raport mówi też, że dróg danych w kodzie nie sprawdzono, bo nie podano
raportu `stonekeep flows`, i porównuje wyniki z zakończeniem z 22 grudnia 2026 r.: jeden punkt jest
lepiej, reszta bez zmian.

Po zmianie z kroku 5 `stonekeep audyt sprawdz` kończy się kodem `1`: wynik z 20 marca 2027 r. jest
w [`po-zmianie-audyt.txt`](po-zmianie-audyt.txt). Trzynaście odpowiedzi opiera się na faktach, które się
zmieniły (nowe pole o zdrowiu, nowa kategoria danych, ocena skutków do przejrzenia), 46 zostaje aktualnych,
a działanie `umowy-powierzenia-1` jest po terminie. Polecenie mówi też, że odpowiedź „spełnione” na
punkt o wykonaniu oceny skutków stoi teraz wbrew faktowi. Raport nie mówi już „Przegląd zakończony”.

Wpisy przykładu mają daty z grudnia 2026 r., więc `stonekeep audyt sprawdz` w katalogu `projekt` kończy się
kodem `0` także na zegarze komputera, bez `--date`. Od 16 marca 2027 r. pokaże działanie
`umowy-powierzenia-1` jako spóźnione (termin 15 marca 2027 r.), a po 31 marca 2027 r. także środek z oceny
skutków: tak ma być, bo terminy w przykładzie są prawdziwymi dniami. Stan z dnia zakończenia odtwarza
`stonekeep audyt sprawdz --date 2026-12-27`.

Test `packages/cli/test/audyt-example.test.ts` wykonuje te polecenia i porównuje wynik z plikami przykładu.
Opis polecenia i źródeł prawa: [`packages/docs/audyt.md`](../../packages/docs/audyt.md).
