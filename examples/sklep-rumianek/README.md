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

## 1. Czy ocena jest potrzebna

```bash
stonekeep scan
stonekeep dpia wstepna
stonekeep dpia wstepna zlecenia-nfz
```

Na jedno pytanie program odpowiada sam: mapa danych ma pole `zlecenia_nfz.rozpoznanie_choroby` kategorii
„zdrowie". Reszta czeka na człowieka, więc wynik to „brak odpowiedzi".

```bash
stonekeep dpia kryterium zlecenia-nfz duza-skala nie --role IOD --uwaga "około 400 zleceń rocznie, jeden sklep"
stonekeep dpia kryterium zlecenia-nfz osoby-wymagajace-ochrony tak --role IOD --uwaga "pacjenci, w tym osoby starsze"
stonekeep dpia kryterium zlecenia-nfz pozostale nie --role IOD
stonekeep dpia potrzeba zlecenia-nfz tak --role "właściciel sklepu" --reason "Dane o zdrowiu pacjentów, czyli osób wymagających szczególnej opieki: dwa kryteria z wytycznych WP 248."

stonekeep dpia kryterium zamowienia pozostale nie --role IOD
stonekeep dpia potrzeba zamowienia nie --role "właściciel sklepu" --reason "Zwykła sprzedaż wysyłkowa, żadne kryterium nie jest spełnione."
stonekeep dpia kryterium newsletter pozostale nie --role IOD
stonekeep dpia potrzeba newsletter nie --role "właściciel sklepu" --reason "Sam adres e-mail, za zgodą; żadne kryterium nie jest spełnione."
```

## 2. Czego program nie wie

```bash
stonekeep dpia pytania zlecenia-nfz
stonekeep dpia odpowiedz zlecenia-nfz opis "Pacjent albo osoba przez niego upoważniona podaje numer zlecenia i PESEL. Sklep pobiera zlecenie z systemu NFZ, wydaje wyrób i rozlicza refundację. Dostęp mają dwie osoby z obsługi zleceń." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz skala "Około 400 zleceń rocznie, klienci z jednego województwa. Pacjent nie ma wpływu na zakres danych: określa go wzór zlecenia." --role "kierownik sklepu"
stonekeep dpia odpowiedz zlecenia-nfz niezbednosc "PESEL, rozpoznanie i numer zlecenia są wymagane do rozliczenia refundacji. Nie zbieramy niczego poza treścią zlecenia." --role IOD
stonekeep dpia odpowiedz zlecenia-nfz prawa "Klauzula informacyjna jest przy formularzu zlecenia. Wnioski osób obsługuje kierownik sklepu; usunięcie przed upływem 5 lat nie jest możliwe z powodu obowiązku rozliczeniowego." --role IOD
stonekeep dpia odpowiedz zlecenia-nfz opinie-osob "Nie pytano pacjentów: zakres danych wynika z przepisów o refundacji i sklep nie może go zmienić." --role IOD
```

## 3. Ryzyko dla osób

```bash
stonekeep dpia ryzyka zlecenia-nfz
stonekeep dpia ryzyko zlecenia-nfz nieuprawniony-dostep --prawdopodobienstwo 3 --waga 3 --srodek "logowanie dwuetapowe do panelu" --srodek "dostęp do zleceń tylko dla dwóch osób" --po-prawdopodobienstwo 2 --po-waga 3 --role IOD
stonekeep dpia ryzyko zlecenia-nfz niepozadana-zmiana --prawdopodobienstwo 2 --waga 2 --srodek "historia zmian zlecenia" --po-prawdopodobienstwo 1 --po-waga 2 --role IOD
stonekeep dpia ryzyko zlecenia-nfz utrata-danych --prawdopodobienstwo 2 --waga 2 --srodek "codzienna szyfrowana kopia zapasowa" --po-prawdopodobienstwo 1 --po-waga 2 --role IOD
stonekeep dpia ryzyko zlecenia-nfz zdrowie --prawdopodobienstwo 2 --waga 4 --srodek "rozpoznanie widoczne tylko w widoku zlecenia, nie na liście" --po-prawdopodobienstwo 1 --po-waga 4 --role IOD
stonekeep dpia ryzyko zlecenia-nfz tozsamosc --prawdopodobienstwo 2 --waga 3 --srodek "PESEL zamaskowany w panelu poza chwilą rozliczenia" --srodek "szyfrowanie kolumny z numerem PESEL" --termin 2027-03-31 --odpowiada programista --po-prawdopodobienstwo 1 --po-waga 3 --role IOD
stonekeep dpia ryzyko zlecenia-nfz dane-wrazliwe-u-odbiorcy --nie-dotyczy --reason "Jedynym odbiorcą jest NFZ, który i tak wystawił zlecenie i ma te dane." --role IOD
```

## 4. Inspektor, art. 36, decyzja, dokument

```bash
stonekeep dpia iod zlecenia-nfz "Bez zastrzeżeń. Zalecam przegląd uprawnień do zleceń co pół roku." --role IOD
stonekeep dpia konsultacje zlecenia-nfz nie --role "właściciel sklepu" --reason "Po zastosowaniu środków żadne ryzyko nie ma jednocześnie istotnego prawdopodobieństwa i istotnej wagi."
stonekeep dpia zakoncz zlecenia-nfz --role "właściciel sklepu"
stonekeep dpia przeglad zlecenia-nfz --do 2027-12-21 --role IOD
stonekeep dpia przeglad zamowienia --do 2027-12-21 --role IOD
stonekeep dpia przeglad newsletter --do 2027-12-21 --role IOD
stonekeep dpia dokument zlecenia-nfz -o ocena-zlecenia-nfz.md
stonekeep dpia dokument zlecenia-nfz -o ocena-zlecenia-nfz.html
stonekeep dpia sprawdz
```

Jeden środek jeszcze nie działa: szyfrowanie kolumny ma termin 31 marca 2027 r. i rolę „programista”.
Dokument pokazuje go jako środek w toku; po terminie `stonekeep dpia sprawdz` kończy się kodem `1`, dopóki
ktoś nie zapisze `stonekeep dpia ryzyko zlecenia-nfz tozsamosc --wykonano 2 --role IOD`.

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
już była: do przejrzenia są niezbędność i ryzyka tej kategorii. Numer rachunku wnosi nową kategorię: do
przejrzenia są też opis, skala i ryzyka ogólne, a ryzyko `finanse` czeka na pierwszą ocenę. Odpowiedzi
o prawach osób, o opinii pacjentów i ryzyko `tozsamosc` zostają aktualne. Czynności `zamowienia`
i `newsletter` nie są dotknięte. Dokument nie mówi już „Ocena zakończona".

Dalej: nowa odpowiedź (`stonekeep dpia odpowiedz`, `stonekeep dpia ryzyko`) albo, jeśli stara nadal jest
prawdziwa, `stonekeep dpia potwierdz zlecenia-nfz <część> --role <rola>`, potem ponownie `iod`,
`konsultacje` i `zakoncz`.

Opis polecenia i źródeł prawa: [`packages/docs/dpia.md`](../../packages/docs/dpia.md).

## 6. Audyt

Ten sam projekt ma też audyt ochrony danych: 48 punktów kontrolnych z RODO i z polskich ustaw oraz jeden
punkt własny sklepu, przy każdym fakty z projektu i wynik podany przez człowieka. W przykładzie ocenia
inspektor (rola `IOD`). Pięć punktów o samym inspektorze ocenia właściciel sklepu, żeby inspektor nie
oceniał własnej pozycji, i to właściciel kończy audyt. Odpowiedzi są zmyślone tak samo jak firma.

```bash
stonekeep audyt punkty
stonekeep audyt punkt umowy-powierzenia
stonekeep audyt ocen podstawa-prawna spelnione --dowod "Rejestr czynności: każda z trzech czynności ma podstawę; przegląd rejestru z grudnia 2026 r." --role IOD
stonekeep audyt ocen iod-pozycja spelnione --dowod "Inspektor opiniuje nowych dostawców i zmiany w formularzach, podlega właścicielowi sklepu i nie pełni w sklepie innej funkcji." --role "właściciel sklepu"
stonekeep audyt wlasny zlecenia-papierowe "Czy papierowe zlecenia NFZ leżą w zamkniętej szafie i czy są niszczone po okresie przechowywania?" --dlaczego "Umowa z oddziałem funduszu wymaga ochrony dokumentacji papierowej. Program widzi bazę danych, papieru nie." --zrodlo "umowa z oddziałem NFZ (przykład), część o ochronie dokumentacji" --role IOD
stonekeep audyt ocen umowy-powierzenia niespelnione --role IOD
stonekeep audyt ustalenie umowy-powierzenia "Dostawca hostingu przetwarza dane sklepu, a nie ma go wśród odbiorców w rejestrze i nie ma z nim umowy powierzenia." --waga duza --dzialanie "Zawrzeć umowę powierzenia z dostawcą hostingu i dopisać go do rejestru czynności." --odpowiada "właściciel sklepu" --termin 2027-01-31 --role IOD
# ... pozostałe punkty; pełna lista kroków jest w packages/cli/test/audyt-example.test.ts
stonekeep audyt zakoncz --role "właściciel sklepu"
stonekeep audyt przeglad --do 2027-12-22 --role "właściciel sklepu"
# trzy tygodnie później: działanie wykonane, punkt oceniony ponownie, audyt zakończony jeszcze raz
stonekeep audyt wykonano polityki-1 --dowod "Dokument zasad w wersji z 12 stycznia 2027 r. ma dzień przeglądu i wskazuje kierownika sklepu." --role IOD
stonekeep audyt ocen polityki spelnione --dowod "Dokument „Zasady ochrony danych w sklepie” w wersji z 12 stycznia 2027 r.: dostęp, uprawnienia, naruszenia, żądania osób, dzień przeglądu i rola odpowiedzialna." --role IOD
stonekeep audyt zakoncz --role "właściciel sklepu"
stonekeep audyt raport -o audyt.html
```

Raport ([`projekt/audyt.md`](projekt/audyt.md)) zaczyna się od jednego ekranu: co jest otwarte, które
działania są po terminie, które punkty są niespełnione albo spełnione częściowo (pytaniem, nie kodem), kto
audytował i kiedy. Nie ma w nim punktacji ani procentów. Dwa punkty mają wynik inny niż „spełnione”
i działanie z terminem; siedem nie dotyczy sklepu, z uzasadnieniem. Raport porównuje też wyniki
z zakończeniem z 22 grudnia 2026 r.: jeden punkt jest lepiej, reszta bez zmian.

Po zmianie z kroku 5 `stonekeep audyt sprawdz` kończy się kodem `1`: wynik z 5 marca 2027 r. jest
w [`po-zmianie-audyt.txt`](po-zmianie-audyt.txt). Jedenaście odpowiedzi opiera się na faktach, które się
zmieniły (nowe pole o zdrowiu, nowa kategoria danych, ocena skutków do przejrzenia), 38 zostaje aktualnych,
a działanie `umowy-powierzenia-1` jest po terminie. Raport nie mówi już „Audyt zakończony”.

Test `packages/cli/test/audyt-example.test.ts` wykonuje te polecenia i porównuje wynik z plikami przykładu.
Opis polecenia i źródeł prawa: [`packages/docs/audyt.md`](../../packages/docs/audyt.md).
