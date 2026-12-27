# Połączenie z panelem agencji

Agencja, która prowadzi sprawy w panelu, potrzebuje od firmy kilku plików: statystyk projektu, pliku
o wydaniu, pakietu ankiety. Do tej pory programista zapisywał plik i ktoś wgrywał go ręcznie. To nadal
działa. Połączenie robi to samo jednym poleceniem.

> **Której wersji to dotyczy.** Poleceń z tej strony nie ma w wersji 0.9.0, którą dziś podaje npm.
> Są w wersji 0.10.0. Którą wersję ma npm, pokaże `npm view @stonekeep/cli version`. Druga strona połączenia,
> czyli panel agencji, też musi je obsługiwać: zapytaj o to agencję.

## Dla właściciela firmy

**Co to jest.** Programista łączy projekt z panelem agencji jeden raz, kodem, który agencja robi w panelu.
Od tej chwili może jednym poleceniem wysłać agencji liczby o projekcie albo plik o wydaniu. Może też
ustawić, żeby robiło to raz w tygodniu Wasze CI.

**Kiedy coś wychodzi.** Tylko wtedy, gdy ktoś u Was wyda polecenie `stonekeep panel wyslij` albo gdy sami
ustawicie to w CI. Żadne inne polecenie programu nie łączy się z panelem. Panel nigdy nie łączy się
z Waszym komputerem i nie może programowi niczego kazać.

**Co wychodzi.** Dokładnie te pliki, które dziś można przenieść ręcznie:

- statystyki: liczby (ile pól z danymi osobowymi, ile zmian zatrzymano, ile spraw czeka), nazwy tabel
  i pól z Waszej bazy, nazwy odbiorców danych wpisane w ustawieniach, role osób odpowiedzialnych,
  daty i skróty wersji z historii git;
- plik o wydaniu i pakiet ankiety, które wcześniej przygotowało polecenie `stonekeep panel plik`.

**Co nie wychodzi.** Kod, wiersze z bazy, dane Waszych klientów, treść commitów, nazwy plików z kodem,
nazwa komputera, nazwa użytkownika i nazwa folderu. Przed każdym wysłaniem program wypisuje, co pójdzie,
i pyta „Wysłać? [t/N]”. Polecenie `stonekeep panel wyslij --pokaz` wypisuje całą treść co do bajta
i niczego nie wysyła.

**Jak to zatrzymać.** Są trzy sposoby i każdy wystarcza:

1. programista wydaje polecenie `stonekeep panel rozlacz`;
2. agencja albo Wy odwołujecie połączenie na stronie projektu w panelu;
3. jeśli wysyła CI, usuwacie plik zadania albo sekret `STONEKEEP_PANEL_POLACZENIE`.

Pliki, które panel dostał wcześniej, zostają w panelu. O ich usunięcie trzeba poprosić agencję.

**Czego połączenie nie zmienia.** Sprawy osoby nadal nie zamknie nic poza plikiem podpisanym kluczem
projektu, którego odcisk ktoś zapisał w panelu. Klucz połączenia mówi panelowi tylko, kto przysłał plik.
Plik sprawy (o wniosku jednej osoby) w ogóle nie idzie przez połączenie: dodaje się go ręcznie w panelu,
przy wniosku, którego dotyczy.

## Dla programisty: pięć minut

Potrzebujesz jednego wiersza z panelu: adres i kod. Agencja kopiuje go ze strony **Połączenie** projektu, razem
z gotową wiadomością do Ciebie. Kod ma 20 znaków, działa raz i przez 24 godziny.

1. W folderze projektu uruchom:

   ```bash
   stonekeep panel polacz
   ```

2. Wklej wiersz z panelu, gdy program o niego zapyta, na przykład `https://panel.example.pl 7K2M9-XQ4TB-8RHW3-NPD5V`.

   Kodu nie podawaj w samym poleceniu: polecenia zostają w historii terminala i na liście procesów, więc program
   takiego nie przyjmie. Adres możesz podać (`stonekeep panel polacz https://panel.example.pl`), wtedy program
   zapyta tylko o kod.

   Jeśli `stonekeep.config.json` nie ma nazwy projektu, program o nią zapyta. Wpisz ją tak, jak agencja nazywa Was
   w panelu: wtedy nikt nie musi jej potwierdzać. Program dopisze ją do `stonekeep.config.json` jako `"project"`.
   Nazwy folderu ani nazwy z `package.json` sam nie wysyła.

3. Program pokaże agencję i klienta tak, jak nazywa ich panel, obok nazwy Twojego projektu. Zapyta, czy to oni.
   Odpowiedź inna niż „t” od razu kończy połączenie w panelu i niczego nie zostawia na dysku.

4. Program policzy statystyki (to samo co `stonekeep statystyki --json`), wypisze w kilku wierszach, co pójdzie
   i do kogo, i zapyta „Wysłać? [t/N]”. „t” wysyła, „p” pokazuje całą treść co do bajta i pyta jeszcze raz, każda
   inna odpowiedź niczego nie wysyła. Projekt zostaje wtedy połączony, a statystyki wyślesz później.

To wszystko. Agencja widzi liczby na stronie projektu.

Agencja zobaczy połączenie pod nazwą „połączenie z” i dzisiejszą datą. Własną nazwę nadaje `--etykieta "laptop Ani"`.
Program nie przyjmie w niej nazwy komputera ani konta.

### Następne wysłania

```bash
stonekeep panel wyslij                  # statystyki policzone teraz
stonekeep panel wyslij do-panelu.json   # plik z polecenia stonekeep panel plik
stonekeep panel stan
```

Rodzaj pliku program rozpoznaje po treści i za każdym razem pyta. `stan` pokazuje, z kim projekt jest połączony,
co panel już ma i z którego dnia, czy czekają odpowiedzi klienta i co warto zrobić teraz. `--json` daje to samo dla
skryptu.

### Gdzie jest klucz

Przy łączeniu program robi parę kluczy Ed25519. Klucz prywatny zostaje u Ciebie, panel dostaje publiczny.
Klucz i adres panelu leżą w Twoim profilu, poza repozytorium:

- Linux i macOS: `~/.config/stonekeep/panel/` (albo `$XDG_CONFIG_HOME/stonekeep/panel/`), plik z uprawnieniami 600;
- Windows: `%LOCALAPPDATA%\stonekeep\panel\`. Klucz chronią prawa dostępu Twojego profilu. Po połączeniu program
  sprawdza je i ostrzega, gdy klucz mogą odczytać inni użytkownicy komputera. Administrator może zawsze.

Adres panelu program czyta tylko stamtąd albo z sekretu CI. Nie czyta go z żadnego pliku w repozytorium.
Dzięki temu ktoś, kto zmieni repozytorium, nie skieruje wysyłki pod inny adres. Jeśli folder profilu leży
w repozytorium git (niektórzy tak trzymają swoje ustawienia), program odmówi, zanim zużyje kod: klucz mógłby trafić
do historii. Jeśli ktoś zmieni nazwę
projektu w `stonekeep.config.json`, program odmówi wysyłki, dopóki nie połączysz projektu od nowa.

Połączenie jest przypisane do folderu projektu na tym komputerze. Drugi programista łączy się własnym kodem.

### Odpowiedzi klienta

```bash
stonekeep panel odpowiedzi --pobierz --technical raport-dla-programistow
```

Program pobiera plik odpowiedzi, zapisuje go w folderze projektu i wypisuje jego sumę SHA-256. Potem prosi
o sumę, którą pokazuje strona odpowiedzi w panelu, i dopiero z nią uruchamia to samo sprawdzenie, które
dostaje plik przeniesiony ręcznie (`stonekeep panel odpowiedzi <plik> --sha256 …`, opis w [zmiany.md](zmiany.md#plik-dla-panelu-agencji-i-odpowiedzi-klienta)).

Po co ta suma, skoro plik przyszedł prosto z panelu? Program dostaje plik i sumę tą samą drogą. Gdyby ktoś
podmienił plik po drodze albo w panelu, podmieniłby też sumę. Suma odczytana przez człowieka w przeglądarce
to druga, niezależna droga. Dlatego program jej nie zgaduje i nie pomija. W CI podaj ją w `--sha256`.
Bez sumy plik zostaje zapisany, ale polecenie kończy się kodem 2 i mówi, jak go sprawdzić.

Gdy czeka kilka plików odpowiedzi, program je wypisze i poprosi o numer: `stonekeep panel odpowiedzi --pobierz <numer>`.

### CI

```bash
stonekeep panel polacz --dla-ci
stonekeep panel automat --github     # albo --gitlab
```

`--dla-ci` niczego nie zapisuje. Wypisuje jeden raz sekret, który wklejasz do sekretów CI pod nazwą
`STONEKEEP_PANEL_POLACZENIE`. Sekret zawiera adres panelu, numer połączenia i klucz. Kto go ma, może
dodawać pliki do tego jednego projektu i czytać jego odpowiedzi, nic więcej. Polecenie nadal wymaga
terminala, bo pyta o agencję i klienta. Zrób dla CI osobny kod w panelu: jedno połączenie to jeden klucz.

`automat --github` zapisuje `.github/workflows/stonekeep-panel.yml`:

- uruchamia się raz w tygodniu i ręcznie; nie ma zdarzenia `pull_request`, więc nie działa dla zmian z forków;
- pobiera całą historię (`fetch-depth: 0`), bo statystyki liczą z historii;
- ma uprawnienie tylko `contents: read`;
- sekret jest w środowisku jednego kroku, tego, który wysyła. Instalacja pakietów jest w osobnym kroku, bez sekretu
  i bez skryptów instalacyjnych (`--ignore-scripts`);
- pobiera z npm dokładnie tę wersję, która zapisała plik. Dopóki npm jej nie ma, zadanie kończy się błędem
  pobierania, a nie wysyłką.

`automat --gitlab` zapisuje `stonekeep-panel.gitlab-ci.yml` i mówi, co dopisać w `.gitlab-ci.yml`. GitLab daje
zmienną całemu zadaniu, więc ustaw ją jako chronioną i maskowaną. Jeśli plik zadania już istnieje i ktoś go
zmienił, program go nie nadpisze.

W CI polecenie brzmi `stonekeep panel wyslij --tak`. Bez `--tak` i bez terminala program niczego nie wysyła
i kończy się kodem 2.

Dla crona i Harmonogramu zadań Windows program tylko wypisuje gotowy wiersz i niczego nie instaluje:
`stonekeep panel automat --cron`, `stonekeep panel automat --windows`. Zadania plików dla GitHub i GitLab nie
były jeszcze uruchamiane w prawdziwym CI, a wiersza dla Harmonogramu zadań nikt nie instalował w teście:
sprawdź pierwsze uruchomienie sam.

### Koniec połączenia

```bash
stonekeep panel rozlacz
```

Kończy połączenie w panelu i usuwa klucz z komputera. Jeśli panel nie odpowiada, program mówi to wprost,
zostawia klucz i podaje, które połączenie odwołać ręcznie na stronie projektu w panelu. Potem
`stonekeep panel rozlacz --lokalnie` usuwa sam klucz, bez pytania panelu.

Połączenie kończy się też samo, gdy ktoś odwoła je w panelu, gdy projekt trafi do archiwum albo gdy osoba,
która zrobiła kod, straci uprawnienia.

## Kody wyjścia

| Kod | Znaczenie                                                                                   |
| --- | ------------------------------------------------------------------------------------------- |
| 0   | zrobione                                                                                    |
| 1   | panel przeczytał plik i go nie przyjął; przy odpowiedziach: klient czegoś nie dopuścił      |
| 2   | polecenia nie dało się wykonać: brak połączenia, odmowa, błąd sieci, brak zgody na wysłanie |
| 5   | przerwano przy pytaniu (Ctrl+D)                                                             |

Błąd sieci nigdy nie kończy się kodem 0. Gdy połączenie urwie się w trakcie wysyłania, program mówi, że nie
wie, czy panel przyjął plik. Wysłanie można wtedy powtórzyć: panel rozpoznaje ten sam plik po sumie SHA-256
i nie dodaje go drugi raz.

## Co mówią błędy

| Komunikat zaczyna się od                         | Co się stało i co zrobić                                                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| „Kodu nie podaje się w poleceniu”                | Uruchom samo `stonekeep panel polacz` i wklej wiersz, gdy program o niego zapyta.                                                                                       |
| „To nie jest wiersz z panelu”                    | Skopiuj cały wiersz: adres, spacja, kod.                                                                                                                                |
| „Panel nie przyjął kodu”                         | Kod jest błędny, zużyty, starszy niż 24 godziny albo z innego projektu. Nie Wy go użyliście? Powiedz agencji od razu, żeby rozłączyła obce połączenie, i poproś o nowy. |
| „Panel nie zna tego połączenia”                  | Połączenie odwołano albo klucz jest inny. `stonekeep panel rozlacz --lokalnie`, potem połącz od nowa.                                                                   |
| „odrzucił podpis przy łączeniu”                  | Panel ma w ustawieniach inny adres niż ten, z którym się łączysz. Porównaj go z wierszem z panelu; poprawia to osoba prowadząca serwer. Kod nadal działa.               |
| „Agencja nie potwierdziła jeszcze”               | Odpowiedzi klienta czekają, aż ktoś w agencji porówna znak kontrolny połączenia i je potwierdzi. Wysyłać pliki możesz.                                                  |
| „Zegar tego komputera spieszy się / spóźnia się” | Różnica z zegarem panelu przekracza 5 minut. Włącz automatyczne ustawianie czasu.                                                                                       |
| „Panel czeka, aż uprawniona osoba potwierdzi”    | Nazwa projektu jest inna niż w panelu. Ktoś uprawniony potwierdza ją na stronie projektu.                                                                               |
| „Panel przyjął już tyle, ile pozwala”            | Limit panelu. Krótką przerwę program odczeka sam. Przy dłuższej podaje zdanie panelu i najwcześniejszą porę następnej próby.                                            |
| „Panel przeczytał plik i go nie przyjął”         | Odmowa importu, ta sama co przy wgraniu ręcznym. Dalej stoi zdanie panelu.                                                                                              |
| „pliku sprawy nie wysyła się przez połączenie”   | Dodaj plik ręcznie w panelu, na stronie wniosku.                                                                                                                        |
| „nie odpowiedział (ECONNREFUSED, ENOTFOUND, …)”  | Sieć albo adres. Niczego nie uznano za wysłane.                                                                                                                         |
| „Certyfikat panelu nie przeszedł sprawdzenia”    | Patrz niżej: własny urząd certyfikacji.                                                                                                                                 |
| „odpowiedział inaczej, niż przewiduje umowa”     | Odpowiedź panelu nie ma oczekiwanej postaci. Program albo panel jest w starszej wersji.                                                                                 |
| „Panel … odsyła pod inny adres”                  | Przekierowanie. Program za nim nie idzie. Połącz projekt z właściwym adresem.                                                                                           |

Program próbuje ponownie tylko to, czego powtórzenie niczego nie zmienia (wysłanie tego samego pliku, odczyt
stanu, rozłączenie), najwyżej trzy razy. Łączenia kodem nie powtarza, bo kod działa raz.

## Sieć firmowa

Sprawdziliśmy to skryptem `tools/panel-lacze/siec-firmowa.mjs` na Node.js 26.15 w systemie Windows, na
serwerze HTTPS i serwerze proxy uruchomionych na tym samym komputerze. Na innych wersjach Node.js i w innych
systemach tych przypadków nie uruchamialiśmy.

- **Własny urząd certyfikacji.** Bez niego program odmawia połączenia. Podaj plik urzędu w zmiennej
  `NODE_EXTRA_CA_CERTS` i połączenie działa.
- **Wyłączenie sprawdzania certyfikatów.** Nie da się. `NODE_TLS_REJECT_UNAUTHORIZED=0` niczego tu nie zmienia.
- **`HTTPS_PROXY` bez niczego więcej.** Program łączy się z panelem bezpośrednio i nie używa proxy.
- **`HTTPS_PROXY` razem z `NODE_USE_ENV_PROXY=1`.** Połączenie idzie przez proxy (metodą CONNECT), także
  z nazwą i hasłem w adresie proxy. `NO_PROXY` z nazwą panelu wyłącza proxy dla panelu.
- **Hasło proxy.** Żaden komunikat programu go nie powtórzył, także gdy proxy zawiodło.

Program wysyła tylko przez HTTPS. Zwykłe `http` przyjmuje wyłącznie dla adresów tego samego komputera
(`127.0.0.1`, `localhost`), co służy do testów.

## Czego nie sprawdziliśmy

- Połączenia z panelem w internecie. Testy w tym repozytorium używają atrapy panelu na `127.0.0.1`, zrobionej
  według tej samej umowy. Całą drogę z prawdziwym panelem sprawdziliśmy na jednym komputerze, na zmyślonych danych.
- Node.js 20, 22 i 24. Kod używa tylko funkcji, które te wersje mają, ale testy uruchomiliśmy na Node.js 26.
- Linuksa i macOS: testy uruchomiliśmy w systemie Windows.
- Plików zadań w prawdziwym GitHub Actions i GitLab CI.
