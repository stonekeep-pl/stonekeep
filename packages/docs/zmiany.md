# Co zmiana w kodzie robi z danymi osobowymi

`stonekeep pr --base origin/main` porównuje dwie wersje projektu zapisane w lokalnym repozytorium git.
Pokazuje nowe pola z danymi osobowymi, nowych odbiorców, przekazania do usług AI, zdjęte maskowanie
i zmienione okresy przechowywania. Każdą zmianę ocenia według zasad, które ustalił klient.

Polecenie niczego nie wysyła i nie zmienia projektu. Pliki z kodem (TypeScript, JavaScript, PHP) z wersji bazowej zapisuje na czas
pracy w folderze tymczasowym i potem go usuwa. Po przerwanym przebiegu sprząta tylko foldery, które sam utworzył
i których proces już nie działa. Folder o innej nazwie zaczynającej się od `stonekeep-`, także po starszej wersji programu,
zostaje: można go usunąć ręcznie.

Wynik to pytania do ludzi. Nowe pole nie dowodzi, że dane są już zbierane. Droga w kodzie nie dowodzi, że
dane wysłano. Stonekeep nie wskazuje podstawy prawnej.

## Zasady klienta

Plik `stonekeep.change-policy.yaml` leży obok `stonekeep.config.json`:

```yaml
version: 1
revision: 2026-12-01 # zmień przy każdej zmianie zasad
organization: sklep-wisla # nie mieszaj zasad różnych klientów
project: sklep-internetowy
setBy: właścicielka sklepu # rola, nie imię i nazwisko
aiRecipients: [Asystent Fala] # nazwy odbiorców, którzy używają modeli AI
decisions:
  new-field: wymagaj przeglądu
  new-recipient: zablokuj
  new-place: pokaż
prohibitions:
  - id: kontakt-nie-do-ai
    categories: [contact]
    sinks: [ai]
    reason: Sklep nie zgodził się na wysyłanie danych klientów do usług AI.
exceptions:
  - rule: kontakt-nie-do-ai
    field: orders.telefon_odbiorcy
    recipient: Asystent Fala
    owner: właścicielka sklepu
    reason: pilotaż na podstawie umowy
    expiresOn: 2027-01-31
```

Bez tego pliku zmiany są pokazane, a ważniejsze wymagają przeglądu. Reguły z `blocking`
w [`stonekeep.policy.yaml`](decyzje.md) działają jak dotąd.

Jeden rodzaj zmiany zatrzymuje się sam, także bez tego pliku: nowy odbiorca danych z kategorii `government_id`
(PESEL, NIP, numer dokumentu), `health`, `special_category`, `financial` albo `credential`. Taka zmiana ma kod wyjścia 1,
dopóki ktoś nie zapisze decyzji o tym polu i tym odbiorcy. Są na to dwa miejsca: odbiorca wpisany przy polu
w [`stonekeep.policy.yaml`](decyzje.md) (`recipients`, razem z celem i osobą odpowiedzialną; sam odbiorca nie wystarczy) albo [wyjątek](#wyjątki)
z `rule: new-recipient` (dla usługi AI: `rule: new-ai-transfer`). Zapisanie mapy danych odpowiada tylko na pytanie o nowe pola, a nie o odbiorcę.
Cel i osoba odpowiedzialna muszą coś mówić: znak „-”, jedna litera, „TODO”, „nie wiem” ani „nie ustalono” to nie decyzja.
Program nie oceni, czy cel jest prawdziwy, dlatego pokazuje go razem z osobą odpowiedzialną i mówi, że decyzję zapisano
w tej samej zmianie. Zmiana kategorii pola albo jego pominięcie (`overrides`, `stonekeep-ignore`) nie znosi zatrzymania w tej samej zmianie,
działa od następnej. O tym, że host dopisano do `flows.targets` jako własną usługę (`own_service`), program mówi osobno.
Kategorię rozpoznaje po nazwie kolumny: numer PESEL w kolumnie `nr_ewidencyjny` nie zostanie uznany za numer dokumentu,
dopóki nie wpiszesz jego kategorii.
Gdy kod wybiera jeden z kilku adresów (`TEST ? 'https://a…' : 'https://b…'`), każdy z nich jest osobnym odbiorcą
i każdy wymaga decyzji.
Stonekeep pyta, a nie zatrzymuje, gdy części drogi w kodzie nie da się odczytać (na przykład adres zna tylko serwer,
bo jest w zmiennej środowiskowej), gdy tabela jest tylko odgadnięta
z nazwy albo gdy odbiorcą jest własna usługa. Jeśli wpiszesz w `decisions` własną decyzję dla `new-recipient`
albo `new-ai-transfer`, obowiązuje ona, także łagodniejsza. Dane kontaktowe (e-mail, telefon, adres) nadal tylko
wymagają przeglądu.

| Decyzja             | Skutek                                                                   |
| ------------------- | ------------------------------------------------------------------------ |
| `pokaż`             | informacja                                                               |
| `wymagaj przeglądu` | pytanie do osoby; kod wyjścia 0, chyba że podasz `--przeglad-zatrzymuje` |
| `zablokuj`          | kod wyjścia 1                                                            |

| Rodzaj zmiany                                                 | Znaczenie                                                                                                                                       | Bez wpisu                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `new-field`                                                   | nowe pole, nikt nie zapisał celu i osoby odpowiedzialnej                                                                                        | `wymagaj przeglądu`                                        |
| `new-field-decided`                                           | nowe pole z zapisaną decyzją                                                                                                                    | `pokaż`                                                    |
| `new-recipient`                                               | nowy odbiorca pola                                                                                                                              | `wymagaj przeglądu`; dla danych z akapitu wyżej `zablokuj` |
| `new-ai-transfer`                                             | odbiorca z listy `aiRecipients`                                                                                                                 | `wymagaj przeglądu`; dla danych z akapitu wyżej `zablokuj` |
| `new-path`                                                    | dziennik albo adres, którego kod nie nazywa; także kolejne miejsce w dzienniku, do którego trafia niezakryty PESEL, zdrowie, finanse albo hasło | `wymagaj przeglądu`                                        |
| `new-place`                                                   | znany odbiorca, kolejne miejsce w kodzie                                                                                                        | `pokaż`                                                    |
| `unknown-recipient`                                           | połączenie z siecią, którego nie opisują ustawienia, albo zapytanie do znanej usługi, o którym nie wiadomo, co zawiera                          | `wymagaj przeglądu`                                        |
| `unread-file`                                                 | zmieniony plik, którego nikt nie odczytał                                                                                                       | `pokaż`                                                    |
| `masking-removed`                                             | wartość była zakryta, teraz idzie cała                                                                                                          | `wymagaj przeglądu`                                        |
| `retention-changed`                                           | inny okres przechowywania                                                                                                                       | `wymagaj przeglądu`                                        |
| `decision-changed`                                            | zmieniona wcześniejsza odpowiedź                                                                                                                | `wymagaj przeglądu`                                        |
| `meaning-changed`                                             | ta sama nazwa, inny rodzaj danych, albo typ, w którym zmieści się więcej niż wtedy, gdy ktoś o polu odpowiedział (`date` → `text`)              | `wymagaj przeglądu`                                        |
| `renamed`                                                     | jedno pole zniknęło, podobne doszło                                                                                                             | `wymagaj przeglądu`                                        |
| `control-changed`                                             | zmienione zasady, wyjątki lub pominięcia                                                                                                        | `wymagaj przeglądu`                                        |
| `moved`, `field-removed`, `recipient-removed`, `path-removed` | przeniesienie albo mniej danych                                                                                                                 | `pokaż`                                                    |

Zapis wiersza do tabeli samego projektu (`Klient.objects.create(…)`, `session.add(…)`, `prisma.klient.create(…)`,
`INSERT` w tekście zapytania) to `new-path`: tabela jest miejscem, a nie odbiorcą. Tak samo jest w TypeScript,
JavaScript i Pythonie. Wartość z zapytania HTTP nie ma swojej tabeli, więc `pr` dopasowuje ją do pola po nazwie. Przy
takim zapisie bierze tylko kolumny tabeli, do której kod zapisuje, a nie kolumny o tej samej nazwie ze wszystkich
tabel. Jeśli mapa danych tej tabeli nie zna, zostają wszystkie dopasowania.

Wynik tekstowy pokazuje najwyżej 200 pozycji, najpierw dane szczególnie wrażliwe, które wychodzą z programu, potem najsurowsze, i podaje, ile ich jest razem. Wszystkie pozycje
są w `--format json` i `--format sarif`.

Gdy przy takim połączeniu (`unknown-recipient`) kod nie wskazuje na dane osób, wynik tylko je pokazuje i nie pyta.
Jeśli chcesz pytania o każde nowe połączenie, wpisz `unknown-recipient: wymagaj przeglądu`.

Zakaz (`prohibitions`) blokuje, gdy całą drogę widać w kodzie. Jeśli jej części nie da się odczytać, zmiana
wymaga przeglądu. Tak samo jest ze ścieżką w funkcji, której nic w projekcie nie wywołuje: także pod zakazem `pr`
tylko pyta, z powodem „nic w projekcie nie wywołuje tej funkcji”, a zatrzyma zmianę, gdy tylko coś zacznie tę funkcję
wywoływać. Zakaz bez `sinks` i `recipients` dotyczy samego istnienia pola.

### Wyjątki

- Wyjątek ma osobę, powód, jedno pole, jednego odbiorcę i datę. Dla dziennika wpisz `recipient: log`.
- Nie przechodzi na innego odbiorcę ani na inne pole.
- Ostatni dzień to `expiresOn`. Od następnego dnia zasada znów działa, także dla kodu już wcielonego.
- Wyjątek można przedłużyć osobną zmianą, która nie zmienia nic innego.

### Zmiana zasad w tym samym pull requeście

Każdą zmianę oceniają dwie wersje zasad: ta z gałęzi bazowej i ta z pull requesta. Liczy się surowsza, a wynik
pokazuje obie. Usunięcie pliku, zakazu lub nazwy odbiorcy AI ani dopisany wyjątek nie wyciszą więc kontroli.
Nowe zasady zaczynają działać po wcieleniu. Z tego samego powodu kod jest sprawdzany także z ustawieniami
`flows` z wersji bazowej.

Zmianę samego pliku zasad zatwierdza człowiek: chroń go przez `CODEOWNERS` albo reguły zatwierdzania.

## Zmienione pliki, których program nie odczytał

Wynik bez zatrzymania dotyczy tylko plików, które program przeczytał. Każdy inny zmieniony plik jest wymieniony z powodem,
a nagłówek mówi na przykład: „Bez zatrzymania, ale 2 zmienione pliki nie zostały sprawdzone”. Powody:

- język, którego Stonekeep nie czyta (np. Java, Ruby, szablony Vue i Twig), albo nieznany rodzaj pliku,
- plik w miejscu pominiętym w ustawieniach (`exclude`) wersji bazowej albo schemat w katalogu, którego program nie czyta
  (np. `dist`, `vendor`),
- test programu albo zminimalizowana biblioteka,
- kod w projekcie bez sekcji `flows` (nie dotyczy projektu bez schematu bazy: tam program czyta kod zawsze).

Inaczej jest z plikiem z kodem, który program miał przeczytać, a nie przeczytał: ma błąd składni, jest za duży, nie jest
zwykłym plikiem (potok albo urządzenie, którego program nigdy nie otwiera), prowadzi
jako dowiązanie do kodu spoza projektu, jest zbyt zagnieżdżony, nie dał się otworzyć albo zabrakło na niego czasu (limit to
30 sekund na wersję). Wtedy porównanie jest niepełne i kod wyjścia to 1, bo w takim pliku może być to, czego zabraniają
zasady. Plik przejrzany ręcznie możesz dopuścić wyjątkiem `unread-file` z terminem. Zmienione pliki są czytane najpierw.
Niezmieniony plik, na który zabrakło czasu, jest tylko wymieniony.

Zmieniony plik z kodem (TypeScript, JavaScript, PHP), który jest w repozytorium, program czyta zawsze: także w `dist`,
`build` lub `vendor`, także z oznaczeniem `@generated` i także plik `.d.ts`, jeśli oprócz deklaracji jest w nim kod.
Wyjątkiem są testy i zminimalizowane biblioteki.

Brakiem jest za to kod, który dopiero ta zmiana wyjmuje spod kontroli: dopisuje znak, który nie jest tekstem, przenosi
plik do pominiętego katalogu, zmienia `.ts` na inną nazwę albo dodaje osobne repozytorium (submodule).

Z komponentów Vue i Svelte `stonekeep pr` czyta `<script lang="ts">`, a z komponentów Astro część między znacznikami `---`
i skrypty. Wyglądu strony nie czyta, choć i tam można wywołać funkcję, więc gdy zmiana go dotyczy, komponent jest na liście.
Komponent ze skryptem w JavaScript jest na niej jako inny język. `stonekeep flows` czyta komponenty tak samo.

Adres innej firmy wpisany w stronę albo w tekst, np. `<img src="https://licznik.example/p?e=…">`, to też przekazanie
danych, jeśli trafia do niego pole osobowe. Program szuka takich adresów w TypeScript, JavaScript, PHP, Blade i Twig, a w szablonie Vue w atrybutach
`:src`, `:href` i `:action`.
Strona, która tylko pokazuje pole, `mailto:`, `tel:` i adres własnego serwisu to nie przekazanie.

Gdy w zmienionym pliku coś trafia do dziennika albo odbiorcy, a z kodu nie wynika, co to jest, program:

- pyta o pole, jeśli wskazuje na nie nazwa (`$user->telefon`),
- pyta o cały obiekt, jeśli jego nazwa pasuje do tabeli (`json_encode($user)`),
- podaje plik i wiersz, a w pierwszej linii liczbę miejsc, jeśli to cały obiekt (`dane`, `body`) albo tekst pisany przez
  człowieka, który wychodzi z programu (`pytanie`),
- w pozostałych przypadkach (identyfikatory, stany, liczby, daty, treść błędu) podaje na końcu jedną liczbę. Pliki i wiersze
  są w wyniku JSON, w polu `otherOpenValues`.

Wyjściem z programu jest też to, co daje sam język: w przeglądarce `WebSocket`, `postMessage`, `location`, formularz albo
obrazek z adresem innej firmy, w Node `http`, `net`, `child_process`, w PHP `file_get_contents` z adresem, `fsockopen`,
`SoapClient`, `exec`. Gdy pole osobowe dostaje funkcja, której program nie zna, pyta o nią z nazwy. Adres względny
(`/api/…`) to własny serwer, nie odbiorca, chyba że projekt ustawia inny adres bazowy.

Wartość bez typu, np. `u: any`, program ocenia według pola o tej samej nazwie i pisze, że to prawdopodobnie ono. To, na co
klient się zgodził, przechodzi. Gdy pole jest objęte zakazem, wynik brzmi „nie wiadomo”, a kod wyjścia to 1.

Plików, które git ignoruje, nie ma w żadnej wersji, więc nie są częścią zmiany. Wynik wymienia je w jednej uwadze. Liczy się
`.gitignore` projektu i `.git/info/exclude`, a nie własne ustawienia osoby (`core.excludesFile`, `~/.config/git/ignore`):
plik ignorowany tylko u niej jest w wyniku nowym plikiem, tak samo jak u każdego, kto sprawdza zmianę.

Na listę nie trafiają pliki, które nie wysyłają danych: obrazy, kroje pisma, nagrania, style, dokumenty (Markdown, AsciiDoc,
tekst, PDF, Word), pliki blokady zależności, deklaracje `.d.ts`, strony HTML bez skryptu i formularza oraz ustawienia i dane
(JSON, YAML, TOML, XML, CSV, `Dockerfile`, `Makefile`, pliki z kropką na początku). Scenariusze n8n i Make, skrypty
powłoki i pliki z adresami program czyta osobno: [Dane, które wychodzą obok kodu](#dane-które-wychodzą-obok-kodu).
Scenariusz innego narzędzia, zapisany w JSON lub YAML, na listę nie trafi i nikt go nie przeczyta. Nie ma na niej usuniętych plików ani tych, które tylko przeniesiono.

Plików spoza katalogu projektu program nie wymienia, bo mogą należeć do innego klienta. Podaje tylko ich liczbę.

### Połączenia, których nie opisują ustawienia

W nowym lub zmienionym kodzie TypeScript i JavaScript program szuka też `fetch`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`,
`http.request`, innych bibliotek HTTP (np. `got`, `undici`) i bibliotek znanych usług (np. `openai`, `stripe`, `nodemailer`).
Pyta wtedy, dokąd idzie połączenie, a przy znanej usłudze, co zawiera zapytanie. Nie twierdzi, że są w nim dane osobowe.
Nie pyta o adresy własnej aplikacji, takie jak `/api/koszyk`, ani o kod, który się nie zmienił. Zmiana samej formy
funkcji (np. na strzałkową albo na metodę) i nowa nazwa jej parametru to nadal ten sam kod.

Wyjątek od tych dwóch zasad podaje `file` zamiast `field`:

```yaml
exceptions:
  - rule: unread-file
    file: web/licznik.js
    owner: zespół sklepu
    reason: przejrzany ręcznie, niczego nie wysyła
    expiresOn: 2027-01-31
  - rule: unknown-recipient
    file: src/kursy.ts
    recipient: kursy.example.com # tak, jak w wyniku
    owner: zespół sklepu
    reason: pobiera kursy walut
    expiresOn: 2027-01-31
```

Połączenia z adresem, którego nie da się nazwać, nie można dopuścić wyjątkiem.

## Dane, które wychodzą obok kodu

Dane osobowe opuszczają firmę nie tylko przez kod aplikacji. `pr` czyta też cztery rodzaje plików, które leżą
w repozytorium obok kodu. Wynik jest taki sam jak dla kodu: pole, odbiorca, plik i wiersz, a dla scenariusza także nazwa
kroku. Obowiązują te same zasady klienta i ta sama reguła o danych szczególnie wrażliwych. Polecenie `stonekeep flows`
tych plików jeszcze nie czyta.

**Scenariusze n8n i Make zapisane w JSON.** Program rozpoznaje plik po treści: eksport n8n ma `nodes` i `connections`,
schemat Make ma `flow` z modułami. Idzie po połączeniach od kroku, który czyta dane (baza, formularz, webhook, sklep),
do kroku, który je wysyła: zapytanie HTTP, poczta, arkusz, czat, CRM, model językowy. Czyta wyrażenia
`{{ $json.email }}`, `$json["email"]`, `$node["Krok"].json.email`, `$('Krok').item.json.email` i w Make `{{1.email}}`.

- Kolumna z zapytania SQL albo z tabeli to pole z mapy danych. Taka droga jest pewna i dla numeru PESEL, NIP czy danych
  o zdrowiu zatrzymuje zmianę.
- Pole z formularza albo webhooka program zna tylko z nazwy. Wtedy pyta i nigdy nie zatrzymuje.
- Krok, którego rodzaju program nie zna, a który dostaje pole osobowe, trafia do pytań pod własną nazwą, np.
  „węzeł n8n fakturki”. Nie jest pomijany.
- Krok wyłączony, zapis do własnej bazy, magazyn danych Make, warunki i węzły `Code` nie są odbiorcami. Za węzłem `Code`
  program nie wie, co zostało z danych, więc o dalsze kroki tylko pyta.
- Adres osoby w polu „do” listu nie jest treścią, którą dostaje ktoś obcy.

Skąd znamy oba formaty: klucze eksportu n8n (`nodes`, `connections`, `parameters`, `type`) pochodzą z kodu n8n
(`packages/workflow/src/interfaces.ts`, czytane 27.12.2026, pakiety `n8n-nodes-base` i `@n8n/n8n-nodes-langchain` 3.8.0,
węzeł HTTP Request w wersji 4), a `{{ $json.… }}` z dokumentacji n8n. Klucze schematu Make (`flow`, `module`, `mapper`,
`parameters`) pochodzą z dokumentacji API Make. Nazwy rodzajów węzłów i modułów, nazwy ich parametrów, pozostałe formy
wyrażeń n8n i trasy routera Make znamy z pamięci, nie ze specyfikacji. Żadnego scenariusza nie sprawdziliśmy na prawdziwym
koncie n8n ani Make.

**Skrypty powłoki i kroki CI.** W plikach `.sh`, `.bash`, `.zsh`, w skryptach z `#!/bin/sh` w pierwszym wierszu oraz
w krokach `run` i `script` plików GitHub Actions, GitLab CI i CircleCI program szuka danych z bazy, które wychodzą na
zewnątrz. Źródłem jest `psql`, `mysql`, `mariadb`, `sqlite3` z zapytaniem albo `pg_dump`, `mysqldump`, `mongoexport`.
Wyjściem jest `curl`, `wget`, `http` (HTTPie), `mail`, `mailx`, `mutt`, `sendmail`, `scp`, `rsync`, `ssh`, `sftp`, `nc`
oraz narzędzia chmury (`aws s3`, `gsutil`, `az`, `rclone`). Program łączy je przez potok, plik, zmienną skryptu,
`$(…)` i dokument w skrypcie (`<<EOF`). Zrzut całej bazy to wszystkie pola z mapy danych, zrzut samego schematu to nic.
O narzędzia chmury i własne hosty tylko pyta. Skryptu program nie uruchamia.

**Polecenia uruchamiane z kodu.** Gdy kod TypeScript, JavaScript albo PHP uruchamia `curl`, `wget` albo HTTPie
(`child_process.exec`, `execFile`, `spawn`, `execa`, `exec`, `shell_exec`, `system`, `passthru`, `proc_open`), odbiorcą
jest host z tego polecenia, a nie nazwa funkcji. Wcześniej program pytał o „child_process.exec”.

**Adres, który podaje plik z ustawieniami.** Kod często zna tylko nazwę zmiennej, np. `process.env.PARTNER_URL`. Gdy
`.env.example` (także `.sample`, `.dist`, `.template`), `docker-compose.yml`, `ENV` albo `ARG` w pliku `Dockerfile`
lub `env` i `variables` w pliku CI podają dla niej adres zewnętrznej firmy, odbiorcą jest ten host i obowiązuje go to
samo, co adres wpisany w kodzie: dane szczególnie wrażliwe zatrzymują zmianę. Zmiana wartości w takim pliku to zmiana
odbiorcy.

- Wartość przykładowa niczego nie dowodzi: `example.com` i inne nazwy zastrzeżone, `localhost`, nazwa usługi
  z `docker-compose`, adres wewnętrzny, `twoja-domena.pl`. Wtedy program pyta o nazwę zmiennej, jak dotąd.
- Plik, który mówi, co działa na serwerze, liczy się tak samo jak `docker-compose`: `.env.production`, `.env.prod`,
  `.env.staging` oraz każdy plik, który `docker-compose` wczytuje przez `env_file`, jakkolwiek się nazywa. Zewnętrzny
  host z takiego pliku zatrzymuje zmianę przy danych szczególnie wrażliwych.
- Plik jednego komputera (`.env`, `.env.local`, `.env.development`) niczego nie przesądza. Gdy ustawia zmienną,
  którą zna tylko wzór `.env.example`, program nadal tylko pyta, bo nie wiadomo, który plik wygra. Tego, co mówi
  `docker-compose`, CI albo plik dla serwera, taki plik nie znosi.
- Zmiana, która usuwa adres z ustawień albo zamienia go na `localhost`, nie robi z odbiorcy nieznanego. Jeśli żaden
  plik nie podaje dla zmiennej innego zewnętrznego hosta, liczy się ten sprzed zmiany.
- Zmienna z samą nazwą hosta (`PARTNER_HOST=api.partner.example`, w kodzie `` `https://${process.env.PARTNER_HOST}/…` ``)
  jest czytana, gdy jej nazwa kończy się na `HOST`, `HOSTNAME`, `DOMAIN` albo `SERVER`.
- Odbiorca, którego ustawienia projektu nazywają dla tej zmiennej, i host, który podaje dla niej plik, to w nowej
  ścieżce jeden wiersz, pod nazwą z ustawień. Gdy ścieżka już była, a zmienia się tylko adres, program pyta o host.
- Z pliku program bierze nazwę zmiennej i nazwę hosta. Nie pokazuje reszty adresu, haseł ani kluczy.
- Sekretu CI (`${{ secrets.X }}`) i wartości złożonej z innych zmiennych program nie zna.

Czego tu nadal nie ma: plików Kubernetes i Helm, ustawień w panelu hostingu, skryptów PowerShell i `.bat`, skryptu,
który dostaje adres albo plik jako argument, poczty i potoków (`pg_dump | curl`) wewnątrz polecenia zapisanego w kodzie,
scenariuszy Zapiera, Pipedream i Power Automate.

## GitHub Actions

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  dane-osobowe:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5 # v4.3.1
        with: { fetch-depth: 0 }
      - run: npm ci
      - run: >
          npx stonekeep pr --base "origin/${{ github.base_ref }}" --format github
          --zapisz markdown=komentarz.md --zapisz sarif=stonekeep.sarif
```

`komentarz.md` to gotowy, krótki komentarz. Stonekeep sam go nie publikuje; możesz dopisać go do podsumowania:
`cat komentarz.md >> "$GITHUB_STEP_SUMMARY"`.

## GitLab CI

```yaml
dane-osobowe:
  image: node:22
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables: { GIT_DEPTH: 0 }
  script:
    - npm ci
    - npx stonekeep pr --base "$CI_MERGE_REQUEST_DIFF_BASE_SHA" --zapisz gitlab=gl-code-quality.json
  artifacts:
    when: always
    reports: { codequality: gl-code-quality.json }
```

Oba formaty mają te same pozycje, decyzje i kod wyjścia. `$CI_MERGE_REQUEST_DIFF_BASE_SHA` wskazuje miejsce, w którym
gałąź się zaczęła. Żeby działały zasady przyjęte później, pobierz gałąź docelową i podaj ją w `--base`:
`git fetch origin "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"`, potem `--base FETCH_HEAD`.

Przykładów CI nie uruchomiono na serwerach GitHuba i GitLaba. Testy sprawdzają treść obu formatów.

## Kody wyjścia

| Kod | Znaczenie                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------- |
| 0   | nic nie blokuje; zmiana może wymagać przeglądu                                                                          |
| 1   | coś blokuje albo porównanie jest niepełne: nieodczytany schemat lub zmieniony plik, uszkodzone zasady na gałęzi bazowej |
| 2   | polecenia nie dało się wykonać, np. błędny plik zasad, nieznana wersja bazowa albo nieoczekiwany błąd                   |

Gdy wersja bazowa i sprawdzana to ten sam zapis w repozytorium, pierwsze zdanie wyniku to mówi, a kod wyjścia to 0. Tak działa
każde uruchomienie na głównej gałęzi po scaleniu: te zmiany sprawdzono już w pull requeście. `stonekeep wydanie` uznaje
taki raport za niepełny i kończy się kodem 1, bo klient wziąłby go za wynik.

Nowe kolumny, które tylko uzupełniają wpis o osobie (kwota, data, liczba, rodzaj), wynik i raport wymieniają w jednym
wierszu: „Nowe kwoty, daty i podobne kolumny w tabelach o ludziach”. Należą do osoby, której dotyczy wiersz. Kodu wyjścia nie
zmieniają.

Nowa jest kolumna, której ta tabela wcześniej nie miała. Po zmianie nazwy tabeli jej kolumny są więc wymienione jako nowe.
Gdy części wcześniejszego schematu nie da się odczytać, wynik mówi „nie wiadomo, czy nowe”.

Polecenia `check`, `diff` i `report` mają te same kody co dotąd.

## Raport wydania dla klienta

```bash
stonekeep wydanie --base v1.4.0 --client "Sklep Wisła" --release 1.5.0 -o raport --technical raport-dla-programistow
```

Raport jest krótki i po polsku: wersje, zmiany, odpowiedzi, otwarte pytania i następny krok. Nie ma w nim ścieżek,
identyfikatorów wersji ani wartości danych. Szczegóły z plikami i wierszami są w osobnym folderze, pod tymi samymi numerami.

Usługa, wtyczka albo front bez własnego schematu bazy nie ma z czego zrobić mapy danych. Program ocenia wtedy sam kod:
dane osobowe rozpoznaje po nazwach, kolumn bazy nie zna i mówi o tym w wyniku. Gdy w projekcie jest plik schematu,
najpierw potrzebne jest `stonekeep scan`. Gdy zmiana usuwa schemat albo mapę, wynik nie jest zielony.

Gdy wcześniejsza wersja nie miała mapy danych, program odczytuje jej schemat i porównuje z nim, więc nowe jest tylko to, czego
wtedy nie było. Gdy tego schematu nie da się odczytać w całości, raport mówi, że to pierwszy spis, a nie porównanie, i niczego
nie nazywa nowym.

Odpowiedzi zapisz w `stonekeep.policy.yaml`:

```yaml
fields:
  users.pesel:
    purpose: nie ustalono
    owner: właścicielka sklepu
    recipients: []
    retention: nie ustalono
    noticeReview: tak # tak, nie albo nie ustalono: czy przejrzeć informację dla osób
```

„nie ustalono” to pełnoprawna odpowiedź: pole zostaje w raporcie jako otwarte. Po decyzjach uruchom polecenie jeszcze raz
z `--previous raport/raport-wydania.json`, a raport powie, co już ustalono. Raport innego klienta, projektu lub z inną
wersją bazową zostanie odrzucony. `--labels` podaje nazwy tabel (`tables`) i pól (`fields`) zrozumiałe dla klienta.

Program nie rozpoznaje imion i nazwisk wpisanych w odpowiedziach. Przeczytaj raport, zanim go wyślesz.

Przykład do uruchomienia: [Sklep Wisła, dwa wydania](../../examples/sklep-wisla/README.md#dwa-wydania).

## Plik dla panelu agencji i odpowiedzi klienta

Agencja, która prowadzi sprawy w panelu, dostaje wyniki plikiem. Polecenia `panel plik` i `panel odpowiedzi <plik>`
niczego nie wysyłają i nie łączą się z siecią, a panel nie zapisuje niczego w repozytorium. Plik przenosisz ręcznie
albo, po jednorazowym połączeniu projektu z panelem, wysyłasz poleceniem `stonekeep panel wyslij <plik>`:
[Połączenie z panelem agencji](panel-polaczenie.md). Plik sprawy zawsze dodaje się ręcznie.

```bash
stonekeep panel plik --type wydanie --project sklep-wisla --folder raport --technical raport-dla-programistow -o do-panelu.json
stonekeep panel odpowiedzi odpowiedzi.json --project sklep-wisla --technical raport-dla-programistow --sha256 <suma z panelu>
```

O celach, odbiorcach i okresach decyduje klient jako administrator danych (art. 4 pkt 7 i art. 24 RODO). W panelu zapisuje
to osoba, którą do tego upoważnił. IOD doradza (art. 39) i może dodać opinię. Drugie polecenie pokazuje te odpowiedzi i
opinię. Opinia niczego sama nie zmienia. Z `--apply` dopisuje dopuszczone pola do `stonekeep.policy.yaml`; komentarze i
wcześniejsze wpisy zostają. Kod 1 oznacza, że coś jest niedopuszczone, nieustalone albo bez odpowiedzi. Zakazu klienta
z `stonekeep.change-policy.yaml` odpowiedź w panelu nie znosi. Plik ze starszego panelu, w którym odpowiadał IOD, też się
otworzy, a polecenie powie, kto według niego odpowiedział.

- `--type sprawa` pakuje raport z usunięcia (`--report`), ocenę sprawy (`--status`) i folder raportu. Wymaga `--person`:
  pliku z danymi osoby, po jednej wartości w wierszu. Plik zostaje na komputerze. Program odmawia, gdy do panelu trafiłby
  adres e-mail, długi numer albo któraś z tych wartości, także zapisana inaczej: w odmianie („pani Krzemienieckiej”), samo
  nazwisko, z `%40`, w base64, bez polskich znaków, z niewidocznym znakiem albo z podobną literą innego alfabetu.
- Danych samej firmy, np. jej NIP, program też nie przepuści, dopóki ich raz nie dopuścisz w `stonekeep.config.json`:
  `"panel": { "allow": { "526-000-12-46": "NIP sklepu" } }`. Dopuszczona jest dokładnie ta wartość, a panel ją pokaże.
  Danych osoby z pliku `--person` nie da się dopuścić.
- Czego program nie znajdzie: innych osób, zdrobnień i przezwisk, liczb zapisanych słowami, numeru z jednej lub dwóch cyfr
  w środku tekstu, krótkiego numeru w polu z pomiarem (np. 833 bajty) i tekstu zakodowanego w base64 dwa razy.
- Program sprawdza też, czy ocena wynika z raportu z usunięcia i czy ten raport nie zmienił się po przygotowaniu raportu
  sprawy. Podpis mówi, kto podpisał pliki, a nie, że nikt nie zmienił ich wcześniej.
- `--type ankieta` pakuje manifest pakietu z odpowiedziami na ankietę.
- `--key` podpisuje plik. Klucz tworzy `stonekeep report keygen -o klucz`, a jego odcisk administrator zapisuje w projekcie.
  Bez podpisu panel pokaże plik o sprawie, ale jej nie zamknie.
- Suma z `--sha256` dowodzi, że odpowiedzi nie zmieniono. Nie dowodzi, kto je przygotował.

## Czego kontrola nie widzi

- Zmiennej zmienionej poza funkcją, która wysyła, i poleceń uruchomionych z kodu innych niż `curl`, `wget` i HTTPie.
- Scenariuszy automatyzacji innych niż n8n i Make, plików Kubernetes i ustawień w panelu hostingu:
  [Dane, które wychodzą obok kodu](#dane-które-wychodzą-obok-kodu).
- Kodu bez sekcji [`flows`](flows.md) w konfiguracji (chyba że projekt nie ma schematu bazy), innych języków niż TypeScript,
  JavaScript, PHP i Python oraz kodu bibliotek.
- Czy funkcja maskująca spoza projektu naprawdę coś zakrywa. Maskowanie napisane w projekcie Stonekeep czyta: numer
  z zakrytą każdą cyfrą nie jest ścieżką, a wartość, z której ucięto najwyżej trzy znaki, idzie jako cała. Zasady są
  w [flows.md](flows.md#co-jest-śledzone).
- Funkcji, których nic w projekcie nie wywołuje, `pr` nie pomija. O nową ścieżkę w takiej funkcji pyta z powodem „nic
  w projekcie nie wywołuje tej funkcji” i nie zatrzymuje zmiany, także gdy ścieżka łamie zakaz. Zatrzyma ją zmiana,
  która zacznie tę funkcję wywoływać.
  Za niewywoływaną `pr` uznaje funkcję tylko wtedy, gdy nic w projekcie nie mogło do niej dotrzeć. Refleksja, nazwa
  wyliczana w trakcie działania, szablon, plik ustawień, dekorator klasy czy cecha PHP wystarczą, żeby ścieżka liczyła
  się jak każda inna i zatrzymała zmianę. Pełna lista jest w [flows.md](flows.md#co-jest-śledzone).
- Włożenie zadania do własnej kolejki (Bull, BullMQ, Agenda, pg-boss, Laravel, Symfony Messenger, Action Scheduler)
  nie jest dla `pr` nowym odbiorcą. Liczy się to, co z zadaniem robi worker. Workera z innego repozytorium `pr` nie
  widzi.
- Zadanie w kolejce i zdarzenie `pr` łączy z kodem, który je odbiera, po nazwie napisanej w kodzie (Bull, BullMQ,
  Agenda, pg-boss, zadania Laravel, Symfony Messenger, Action Scheduler, `EventEmitter`, `@OnEvent`). Gdy nazwa powstaje
  w trakcie działania, `pr` nie wie, który kod odbiera dane, i tej drogi nie pokazuje. Pyta tylko wtedy, gdy tak
  znika z oczu pole objęte zakazem. Miejsce wymienia `flows` w „Zakresie analizy”.
- Gałęzi pod stałą, która w kodzie ma wartość `false`, `pr` nie czyta. Zmiana tej stałej pokazuje ścieżki spod niej
  jako nowe.
- Danych odłożonych do wspólnego obiektu i odczytanych w innym pliku oraz całych wierszy z `$wpdb`. Pełna lista:
  [Gdzie kończy się to, co da się ustalić](flows.md#gdzie-kończy-się-to-co-da-się-ustalić).
- Ustawień na serwerze, baz danych i umów.

Takie miejsca są na liście „Nie sprawdzono”, jeśli program je zauważy. Pomiar na zmyślonych zmianach, razem z listą
pominiętych: [packages/cli/eval/pr](../cli/eval/pr/README.md).

## Nazwy pól w zasadach

Nazwę można wpisać krótko (`users.email`) albo w całości (`auth.users.email`, `panel/users.email`).

- **Zakaz** z krótką nazwą obejmuje każde pole, którego może dotyczyć, także w drugim schemacie.
- **Wyjątek** działa dla jednego pola. Krótka nazwa, która pasuje do kilku pól, nie zwalnia żadnego z nich, a wynik
  to mówi.
- Kod nie podaje schematu tabeli. Gdy dwa schematy mają tę samą tabelę i kolumnę, przekazanie liczy się dla obu pól.
- `stonekeep migracja` wpisuje pełne nazwy także w wyjątkach w `stonekeep.change-policy.yaml`, a z `--labels <plik>`
  również w pliku z nazwami do raportu.
- **Zakazy migracja zostawia z krótką nazwą**, bo tylko taka obejmie też tabelę dodaną później. `--zakazy-pelne`
  zawęża je do dzisiejszych pól.
- Nazwa projektu może stać w `stonekeep.config.json` i w zasadach. Gdy są różne, `pr` o tym mówi: to mogą być zasady
  innego projektu.
