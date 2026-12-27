# Ankiety klientów i dostawców: dowody, luki i pakiet do przekazania

Klient firmowy wysyła dostawcy ankietę bezpieczeństwa: kilkadziesiąt pytań o dane osobowe, kopie zapasowe,
podwykonawców i incydenty. Odpowiedzi trzeba oprzeć na czymś, co da się pokazać. `stonekeep ankieta`
pomaga wczytać taki arkusz, dopisać do pytań dowody z projektu, pilnować terminów ich ważności i przekazać
klientowi paczkę, którą może sprawdzić bez internetu.

Podział jest stały i widać go w każdym pliku:

- **Ustalenia narzędzia** to fakty: co Stonekeep znalazł, w którym pliku, kiedy, w jakiej wersji i w jakim
  zakresie. Narzędzie niczego nie ocenia.
- **Decyzja człowieka** to status, odpowiedź i rola osoby, która ją podjęła. Tylko człowiek ustawia status.

Przykład z danymi wymyślonymi: [`examples/ankieta-dostawcy`](../../examples/ankieta-dostawcy/README.md).

## Statusy

| Status             | Znaczenie                                              | Czy wymaga dowodu            |
| ------------------ | ------------------------------------------------------ | ---------------------------- |
| `potwierdzone`     | pytanie jest w pełni pokryte dowodem, który obowiązuje | tak, co najmniej jeden ważny |
| `częściowo`        | dowód pokrywa część wymagania                          | tak, co najmniej jeden ważny |
| `brak dowodu`      | nie ma czego pokazać                                   | nie                          |
| `wymaga przeglądu` | ktoś musi to sprawdzić albo dowód przestał obowiązywać | nie                          |

Odpowiedź bez dowodu może mieć najwyżej `brak dowodu` albo `wymaga przeglądu`. Polecenie, które próbuje ustawić
`potwierdzone` albo `częściowo` bez ważnego dowodu, kończy się błędem. To samo dotyczy wiersza wczytanego z arkusza:
zostaje odrzucony, a reszta pliku jest przyjęta.

Pytanie, którego nikt jeszcze nie ocenił, jest w podsumowaniu liczone jako `bez oceny` i jako luka.

## Dowód

Dowód ma pola, o które prosi klient:

| Pole     | Znaczenie                                                                        |
| -------- | -------------------------------------------------------------------------------- |
| źródło   | plik w projekcie (ścieżka względna) albo ustalenie bez pliku, np. wynik kontroli |
| data     | kiedy dowód ustalono                                                             |
| wersja   | wersja dokumentu albo etykieta, np. „protokół 2026-06”                           |
| rola     | rola odpowiedzialna za dowód, nigdy imię i nazwisko                              |
| ważny do | ostatni dzień, w którym można na nim polegać                                     |
| zakres   | czego dotyczyło sprawdzenie i czego nie obejmowało                               |
| SHA-256  | suma pliku w chwili zapisania dowodu                                             |

Dowody ustalone przez narzędzie pochodzą z tego, co Stonekeep już robi:

| Dowód                   | Skąd                                              | Do jakich pytań                 |
| ----------------------- | ------------------------------------------------- | ------------------------------- |
| mapa danych osobowych   | `stonekeep-datamap.json`                          | dane, cele, aktualność          |
| kontrola kodu           | wynik `stonekeep check` w dniu uruchomienia       | aktualność mapy                 |
| cele i właściciele pól  | `stonekeep.policy.yaml` (`stonekeep policy`)      | cele, dostęp                    |
| reguły przechowywania   | `retencja/reguly.yaml` (`stonekeep retention`)    | okresy, usuwanie                |
| ustawienia usuwania     | `stonekeep.connector.yaml`                        | podprocesorzy, usuwanie         |
| odbiorcy według kodu    | analiza kodu, gdy projekt ma sekcję `flows`       | komu program przekazuje dane    |
| dziennik według kodu    | analiza kodu, gdy projekt ma sekcję `flows`       | co trafia do dziennika          |
| rejestr czynności       | `stonekeep.ropa.yaml` (`stonekeep ropa`)          | dane, odbiorcy, środki          |
| dokumenty z `dokumenty` | `rodo/` (procedura naruszeń, rejestr naruszeń...) | incydenty, wnioski, powierzenie |

Do reszty (kopie zapasowe, szyfrowanie, logowanie wieloskładnikowe) narzędzie nie ma skąd wziąć faktu. Dowód
dodaje wtedy człowiek poleceniem `ankieta dowod` i wskazuje plik, rolę, zakres i termin ważności.

Dowód ustalony przez narzędzie ma domyślnie 180 dni. Jeśli plik ma wcześniejszą datę przeglądu (np. `reviewBy`
w polityce), obowiązuje ona. Plik `stonekeep.connector.yaml` jest opisany i zahaszowany, ale nie trafia do pakietu.
To ustalenie nie dowodzi, że lista podprocesorów jest pełna ani że umowy powierzenia są podpisane, i tak jest
zapisane w polu „ograniczenie”.

## Przebieg pracy

```bash
stonekeep ankieta import kwestionariusz.xlsx --client "Hurtownia Bałtyk"   # tworzy stonekeep.ankieta.json
stonekeep ankieta zaproponuj                                                  # fakty z projektu i propozycje do pytań
stonekeep ankieta dowod rodo/procedura-kopii.md --role "administrator IT" \
  --valid-until 2027-06-30 --scope "Kopie bazy sklepu" --revision 1.0
stonekeep ankieta odpowiedz 15 --status potwierdzone --evidence E-006 --role "administrator IT" \
  --answer "Kopie bazy wykonywane są raz na dobę."
stonekeep ankieta status                                                      # luki i powody
stonekeep ankieta eksport --format xlsx -o ankieta.xlsx                       # do uzupełnienia w arkuszu
stonekeep ankieta pakiet -o pakiet-dla-klienta --zip                          # pakiet z manifestem SHA-256
stonekeep ankieta weryfikuj pakiet-dla-klienta
```

Plik `stonekeep.ankieta.json` leży w katalogu projektu i trafia do repozytorium. Zapisuje się go w jednym kroku:
przerwane polecenie zostawia stary plik albo nowy, nigdy połowę. Folder projektu to folder tego pliku.

`zaproponuj` zapisuje ustalenia i pokazuje, na które pytania odpowiadają, z powodem („pytanie dotyczy: komu program
przekazuje dane”). Samo wspólne słowo nie wystarcza: pytanie o drugi składnik logowania nie dostaje listy celów. Gdy
program nie ma ustalenia, milczy i podaje, ilu pytań to dotyczy. Przeczytaj je sam: reguły pomijają też część pytań,
na które ustalenie jest ([pomiar](../core/eval/ankieta/README.md)). To propozycje. Nie wchodzą do odpowiedzi, dopóki
człowiek nie poda ich w `--evidence`.

Niewypełniony wzór nie jest dowodem. Rejestr, polityka albo dokument, w którym zostało `TODO` lub `[UZUPEŁNIJ`, trafia
do uwag, a nie do ustaleń. Reguły przechowywania, których nikt nie potwierdził, są zapisane, ale nie są proponowane.

Rola (`--role`) jest wymagana przy każdej decyzji. Podaj rolę (np. „inspektor ochrony danych”), nie nazwisko.
Polecenie odrzuca wartość z adresem e-mail.

## Termin ważności i ponowne sprawdzenie

Przy każdym uruchomieniu polecenia (`status`, `odpowiedz`, `eksport`, `pakiet`, `import`) narzędzie sprawdza dowody
dołączone do odpowiedzi. Status `potwierdzone` albo `częściowo` spada do `wymaga przeglądu`, gdy:

1. dowód wygasł (dzień po `ważny do`),
2. plik dowodu zmienił się od chwili zapisania (inna suma SHA-256),
3. pliku dowodu już nie ma.

Narzędzie zapisuje powód i wiersz w historii, w którym wykonawcą jest `stonekeep (automat)`. Odpowiedź i rola zostają.
Przy ponownym sprawdzeniu `zaproponuj` zapisuje nowy dowód ze wskazaniem poprzedniego, a człowiek podejmuje decyzję
od nowa (`odpowiedz` z nowym numerem dowodu). Dowodu, który nie obowiązuje, nie da się dołączyć do `potwierdzone`
ani `częściowo`.

Datę uruchomienia można podać w `--date RRRR-MM-DD`, np. żeby sprawdzić, co wygaśnie za miesiąc.

## Arkusz: wczytanie, poprawki i ponowne wczytanie

`import` przyjmuje CSV (RFC 4180, UTF-8 z BOM lub bez, UTF-16 z Excela, Windows-1250 jako ostatnia deska
ratunku, separator `;`, `,` albo tabulator wykrywany z pierwszego wiersza) oraz XLSX. Kolumny są rozpoznawane po
nagłówkach: `Lp.` lub `ID`, `Sekcja` lub `Obszar`, `Pytanie`, a przy ponownym wczytaniu także `Status`, `Odpowiedź`,
`Dowody (ID)`, `Rola odpowiedzialna`, `Uwagi`.

Pierwsze wczytanie tworzy ankietę. Kolumny odpowiedzi w pliku klienta nie są przejmowane: odpowiedź bez dowodu
ustawia człowiek poleceniem `odpowiedz`.

Eksport zawiera dwie grupy kolumn:

| Kolumny                                                              | Kto jest ich właścicielem               |
| -------------------------------------------------------------------- | --------------------------------------- |
| `Ustalenia narzędzia (fakty)`, `Ważność dowodów`                     | narzędzie, przy imporcie nie są czytane |
| `Dowody (ID)`, `Status`, `Odpowiedź`, `Rola odpowiedzialna`, `Uwagi` | człowiek                                |
| `Wersja wiersza`                                                     | narzędzie, nie edytuj (patrz niżej)     |

Po edycji wystarczy wczytać plik jeszcze raz (`ankieta import plik --role "inspektor ochrony danych"`). Poprawką
jest komórka różna od zapisanej. Każda zmiana trafia do historii z poprzednim statusem i rolą osoby, która ją
zrobiła. Pusty status nie zmienia niczego. Wiersz z nieznanym statusem, nieznanym dowodem albo `potwierdzone` bez
ważnego dowodu jest odrzucony z powodem, a polecenie kończy się kodem 1. Reszta pliku jest przyjęta. Treść pytania
z pliku nie nadpisuje zapisanej, to ostrzeżenie.

#### Stary arkusz nie cofnie nowszej decyzji

Każdy wiersz eksportu ma w kolumnie `Wersja wiersza` krótki odcisk zapisanej odpowiedzi (status, odpowiedź,
dowody, rola, uwagi), np. `w3fa9c1…`. Zaczyna się od litery, żeby arkusz zostawił go jako tekst. Przy imporcie:

- wiersz, którego w arkuszu nie zmieniono, nie zmienia niczego i niczego nie zgłasza, nawet gdy zapisana decyzja jest
  od eksportu nowsza;
- wiersz zmieniony w arkuszu jest przyjęty, jeśli zapisana odpowiedź nie zmieniła się od eksportu. Dwie osoby mogą
  więc edytować różne wiersze tego samego eksportu i wczytać oba pliki;
- wiersz zmieniony w arkuszu, a w ankiecie zmieniony też po eksporcie (np. przez drugą osobę), jest odrzucony.
  Komunikat nazywa obie strony (status, odpowiedź, dowody, rola, uwagi), zapisana decyzja zostaje, reszta pliku jest
  przyjęta, a polecenie kończy się kodem 1;
- `--nadpisz-nowsze` przyjmuje arkusz mimo to. Wpis w historii wiersza mówi, że nadpisano nowszą decyzję i co
  w niej zmieniono;
- automatyczne obniżenie statusu po upływie ważności dowodu nie jest „nowszą decyzją człowieka”. Arkusz sprzed
  obniżenia nie jest przez nie odrzucany, a status obniżony przez narzędzie nie zostaje cofnięty;
- uszkodzona wartość w kolumnie (np. `w12zz`) odrzuca wiersz z komunikatem. Spacje, wielkie litery i apostrof na
  początku, które dodaje arkusz, są tolerowane;
- arkusz bez tej kolumny (np. plik klienta) działa jak dotąd: każda komórka różna od zapisanej jest poprawką.
  Dostajesz jedno ostrzeżenie, bo wtedy nie da się sprawdzić, czy decyzja nie jest nowsza.

To kontrola przed pomyłką, nie podpis: odcisk nie chroni przed celową zmianą pliku.

Przy ponownym wczytaniu tekst z tym, co dopisało narzędzie (`[Stonekeep: ...]` w kolumnie `Uwagi`), nie jest
uznany za poprawkę.

### Formuły

- **Import.** Żadna komórka nie jest wykonywana ani obliczana. W CSV `=1+1` zostaje tekstem. W XLSX czytana jest
  tylko zapisana wartość komórki z formułą, razem z ostrzeżeniem; formuły nie uruchamiamy.
- **Eksport.** Komórka zaczynająca się od `=`, `+`, `-`, `@`, tabulatora albo znaku powrotu karetki dostaje
  apostrof na początku, więc Excel pokazuje ją jako tekst. Dotyczy to CSV i XLSX (teksty w XLSX są zapisane
  jako ciągi, nie jako formuły). Apostrof dodany przez narzędzie jest usuwany przy ponownym wczytaniu.

### Co odrzuca czytnik XLSX

Pliki `.xlsm`, `.xlsb`, `.xls` oraz skoroszyty z makrami (`vbaProject.bin`), zaszyfrowane, z deklaracją
DOCTYPE/ENTITY (nic nie jest rozwijane), z niebezpieczną nazwą części (`..`, ścieżka bezwzględna), powtórzoną nazwą
części, z archiwum ZIP64 i wielodyskowym. Limity: plik 10 MB, 500 części, jedna część 20 MB po rozpakowaniu,
razem 50 MB, stopień kompresji do 100:1 powyżej 1 MB, do 20 000 wierszy, 100 kolumn i 400 000 komórek. Rozpakowanie
ma twardy limit wyniku, więc nagłówek, który kłamie o rozmiarze, nie zdziała nic. Ukryte arkusze są pomijane
z ostrzeżeniem.

## Pakiet dla klienta

```bash
stonekeep ankieta pakiet -o pakiet-dla-klienta --zip
```

| Plik                   | Zawartość                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `ankieta.csv`, `.xlsx` | wypełniona ankieta; w XLSX drugi arkusz z dowodami i lista dozwolonych statusów    |
| `dowody.csv`           | wykaz dowodów: źródło, data, wersja, rola, termin, zakres, SHA-256                 |
| `PODSUMOWANIE.md`      | po polsku: stan, luki z powodami, fakty narzędzia osobno od decyzji człowieka      |
| `dowody/`              | pliki dowodów, których można bezpiecznie przekazać (tekstowe, bez zmian od zapisu) |
| `MANIFEST.json`        | SHA-256 i rozmiar każdego pliku                                                    |

Do pakietu trafiają tylko dowody dołączone do odpowiedzi przez człowieka. Propozycje, których nikt nie wybrał,
zostają w projekcie. Dowód poza pakietem jest wymieniony w komunikacie z powodem (plik zmieniony po zapisaniu
dowodu, plik binarny, plik zostaje w projekcie).

### Co nie wychodzi z pakietu

Zanim pakiet powstanie, Stonekeep czyta każdy plik i każdy tekst odpowiedzi i szuka:

- adresów e-mail (poza domenami zarezerwowanymi do dokumentacji, jak `example.com`),
- numerów PESEL, NIP i rachunków bankowych z poprawną cyfrą kontrolną, numerów telefonu z `+48`,
- kluczy, tokenów, haseł z wartością i adresów połączenia z hasłem,
- ścieżek bezwzględnych (`C:\...`, `/home/...`, `/Users/...`) i ścieżki katalogu projektu.

Gdy coś znajdzie, pakiet nie powstaje, a komunikat wskazuje plik, rodzaj znaleziska i numer wiersza, nigdy
wartość. Pliki binarne nie są dołączane, bo nie da się ich w ten sposób sprawdzić. To test wzorców, nie dowód, że
w tekstach nie ma danych osobowych: imię i nazwisko w odpowiedzi tak się nie wykryje. Sprawdź podsumowanie przed
wysyłką.

### Sprawdzenie integralności

```bash
stonekeep ankieta weryfikuj pakiet-dla-klienta           # albo plik .zip
stonekeep ankieta weryfikuj pakiet-dla-klienta --manifest-sha256 <suma z pakiet>
```

Polecenie liczy sumy SHA-256 od nowa, lokalnie, i zgłasza plik zmieniony, brakujący albo nieujęty w manifeście.
Kod wyjścia 1, gdy coś się nie zgadza. Sam manifest ktoś mógłby podmienić razem z plikami, dlatego `pakiet`
wypisuje jego sumę: zapisz ją poza pakietem (w mailu do klienta) i podawaj w `--manifest-sha256`. Bez niej
sprawdzenie wykrywa zmianę pliku, ale nie podmianę całego pakietu.

### Podpis pakietu (opcjonalny)

Sumy w manifeście wykrywają zmianę pliku, ale ktoś mógłby podmienić pliki razem z manifestem. Podpis Ed25519
(ten sam mechanizm co [podpis raportu](podpis-raportu.md), bez sieci i bez dodatkowych pakietów) łączy pakiet
z właścicielem klucza:

```bash
stonekeep report keygen -o ~/klucze/stonekeep-podpis           # raz; odcisk podaj klientowi innym kanałem
stonekeep ankieta pakiet -o pakiet-dla-klienta --zip --key ~/klucze/stonekeep-podpis
stonekeep ankieta weryfikuj pakiet.zip --public-key stonekeep-podpis.pub
stonekeep ankieta weryfikuj pakiet.zip --fingerprint <odcisk>
```

Podpis obejmuje wszystkie pliki pakietu, także `MANIFEST.json`. Zmieniony plik daje kod wyjścia 10, brakujący 11,
dodatkowy 12, zmieniony manifest 13, podpis cudzym kluczem 14, uszkodzony albo brakujący podpis 15. Bez klucza
zaufanego `weryfikuj` sprawdza tylko sumy i mówi, że pakiet jest podpisany. Klucz prywatny w folderze pakietu
jest odrzucany. Bez `--key` pakiet działa jak dotąd, bez podpisu. Podpis potwierdza pochodzenie i niezmienność
plików, a nie prawdziwość odpowiedzi: te są decyzjami ludzi.

## Czego to nie robi

- Nie ocenia, czy odpowiedź jest zgodna z prawem ani czy dowód wystarcza. Robi to człowiek.
- Nie dowodzi, że coś działa w firmie. Mapa danych mówi, co jest w kodzie, a nie jak wygląda produkcja.
- Nie wysyła niczego do klienta. Pakiet powstaje w folderze lub archiwum, które przekazujesz sam.
- Nie wykrywa podmiany pakietu razem z manifestem bez sumy zapisanej poza pakietem.
- Okresy w regułach przechowywania z przykładu nie są potwierdzone i narzędzie pokazuje to w ustaleniu.
