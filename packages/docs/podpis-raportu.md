# Podpis raportu

Raport zmiany (`stonekeep report create`) można podpisać lokalnie. Podpis pozwala klientowi sprawdzić
bez internetu i bez Gita, że raport przygotował właściciel klucza i że od podpisania nic w nim nie
zmieniono. Stonekeep używa Ed25519 z biblioteki Node.js, bez dodatkowych pakietów.

## Co potwierdza podpis, a czego nie

Podpis potwierdza dwie rzeczy:

- **Pochodzenie.** Raport podpisał ktoś, kto ma klucz prywatny pasujący do klucza publicznego, który
  klient zna z innego źródła.
- **Integralność.** Każdy plik w folderze ma tę samą wielkość i tę samą sumę SHA-256, co w chwili
  podpisania. Nikt nie dodał ani nie usunął pliku.

Podpis **nie** dowodzi, że:

- wnioski raportu są prawdziwe poza zakresem sprawdzenia. Manifest zapisuje, co odczytano, a czego nie:
  pliki nieobsługiwane, błędy odczytu, miejsca nieodczytane. Wnioski dotyczą tylko tego zakresu;
- raport jest zgodny z RODO ani z innym prawem, i nie zastępuje porady prawnej;
- dostawca usunął dane albo że opisany stan systemów jest prawdziwy;
- klucz nie wyciekł. Kto go zdobędzie, podpisze dowolny raport.

Podpis jest tyle wart, ile zaufanie do klucza publicznego. Jeśli klient dostaje klucz razem z raportem
tym samym kanałem, ktoś, kto podmieni raport, podmieni też klucz. Dlatego odcisk klucza podaj innym
kanałem: na spotkaniu, przez telefon, w umowie.

## 1. Utwórz klucz (raz)

```bash
stonekeep report keygen -o ~/klucze/stonekeep-podpis
```

Powstają dwa pliki: `stonekeep-podpis` (klucz prywatny, tajny) i `stonekeep-podpis.pub` (klucz
publiczny, można go przekazać). Polecenie wypisuje też **odcisk klucza**: SHA-256 klucza publicznego,
w szesnastu grupach po cztery znaki, tak żeby dało się go przeczytać na głos.

- Polecenie wymaga ścieżki `-o`. Nie ma domyślnego miejsca w projekcie.
- Odmawia zapisu klucza w drzewie roboczym Gita (grozi przypadkowym zatwierdzeniem klucza). `--force`
  pozwala na to świadomie, a program przypomina wtedy o `.gitignore`.
- Nie nadpisuje istniejących plików.
- Na systemach Unix plik dostaje uprawnienia `600`. Na Windows program nie ustawia uprawnień tylko dla
  właściciela: trzymaj klucz w folderze swojego profilu, nie w folderze współdzielonym ani w
  synchronizowanym z chmurą.
- Klucz można zaszyfrować hasłem: `--passphrase-env STONEKEEP_HASLO_KLUCZA`. Hasło program czyta ze
  zmiennej środowiskowej, nigdy z wiersza poleceń, i nigdy go nie wypisuje.

## 2. Gdzie trzymać klucz prywatny

- Poza projektem, poza folderem raportu i poza repozytorium.
- W menedżerze haseł albo na zaszyfrowanym dysku. Zrób kopię zapasową: bez klucza nie podpiszesz
  następnych raportów tym samym odciskiem.
- Nie wysyłaj go klientowi, nie wklejaj do zgłoszeń ani czatów. Program odmawia podpisania, jeśli plik
  klucza leży w folderze raportu.
- Gdy klucz mógł wyciec, utwórz nowy, poinformuj klientów nowym odciskiem innym kanałem i przestań
  używać starego. Raportów podpisanych starym kluczem nie da się już uznać za wiarygodne.

## 3. Podpisz raport

Od razu przy tworzeniu raportu:

```bash
stonekeep report create --client "Gabinet Wisła" --base origin/main -o raport --key ~/klucze/stonekeep-podpis
```

Przy tej drodze manifest zapisuje identyfikatory rewizji (commit bazowy i końcowy), wersję reguł, zakres
sprawdzenia i sumy plików. Klucz jest sprawdzany przed zapisaniem raportu: jeśli go nie da się odczytać,
raport nie powstaje.

Albo osobno, na gotowym folderze:

```bash
stonekeep report sign raport --key ~/klucze/stonekeep-podpis
```

Przy osobnym podpisie program zna tylko to, co zapisano w samym folderze: commit końcowy z raportu
zmiany i liczby miejsc nieodczytanych. Rewizja bazowa i liczba odczytanych plików zostają puste i
manifest mówi o tym w uwagach. Do pełnego zapisu zakresu użyj `--key` przy `report create`.

Do folderu dochodzą dwa pliki: `podpis-manifest.json` (manifest) i `podpis-manifest.sig` (podpis).
Obejmują one wszystkie pozostałe pliki folderu, także `manifest.json`. Folderu już podpisanego nie da się
podpisać ponownie: przygotuj raport jeszcze raz.

## 4. Jak klient sprawdza

Klient potrzebuje folderu raportu i klucza publicznego (albo samego odcisku, który dostał innym kanałem):

```bash
stonekeep report verify raport --public-key stonekeep-podpis.pub
stonekeep report verify raport --fingerprint "A1B2 C3D4 ... (szesnaście grup)"
stonekeep report verify raport --fingerprint "A1B2 ..." --client "Sklep Wisła" --case DSR-2026-014
```

Najpierw program mówi, który to raport: klient, projekt, rodzaj, sprawa albo wydanie i czas podpisania
(polski). **Prawidłowy podpis mają też raport innego klienta i starszy raport tej samej sprawy.** Dlatego
przeczytaj te wiersze albo podaj `--client`, `--case` lub `--release` (wersja z raportu wydania). Gdy w
folderze leży inny raport, program napisze, czym się różni, i zakończy się kodem 16.

Sprawdzenie działa bez internetu i bez Gita. Kod wyjścia `0` oznacza, że wszystkie pliki zgadzają się z
manifestem, a podpis jest prawidłowy i pochodzi od zaufanego klucza. Każdy inny wynik oznacza, że
raportu nie wolno uznać za sprawdzony:

| Kod | Znaczenie                                                                                           |
| --- | --------------------------------------------------------------------------------------------------- |
| 10  | plik zmieniono po podpisaniu                                                                        |
| 11  | brakuje pliku, który wymienia manifest                                                              |
| 12  | w folderze jest plik albo folder spoza manifestu                                                    |
| 13  | manifest nie pasuje do podpisu (zmieniono go albo podpis jest od innego manifestu)                  |
| 14  | podpisał inny klucz niż zaufany                                                                     |
| 15  | brak podpisu albo uszkodzony plik podpisu lub manifestu, ścieżka wychodząca poza folder, dowiązanie |
| 16  | podpis i pliki są prawidłowe, ale to raport innego klienta, innej sprawy albo innego wydania        |
| 2   | błąd użycia: np. nie da się odczytać klucza, odcisk ma złą długość                                  |

Gdy problemów jest kilka, kod wyjścia odpowiada najpoważniejszemu: 15, 14, 13, 10, 11, 12. Wszystkie
problemy są wypisane na ekranie. `stonekeep report verify raport` bez klucza
sprawdza tylko zgodność plików z `manifest.json`. Gdy w folderze jest podpis, mówi, że go nie sprawdzono.
Gdy podasz `--manifest-sha256` i suma jest inna, to inny raport albo zmieniony (kod 1).

Odcisk na ekranie klient porównuje z odciskiem otrzymanym innym kanałem. Ta kontrola ma sens tylko wtedy,
gdy odcisk lub plik `.pub` pochodzi spoza paczki z raportem.

## Co jest w manifeście

Manifest to kanoniczny JSON (klucze posortowane, UTF-8, końce linii LF) z polami: wersja formatu, wersja
programu, wersja reguł i suma SHA-256 pliku reguł (wbudowanych albo własnych), czas utworzenia (UTC),
identyfikatory rewizji bazowej i końcowej, nazwa projektu (bez ścieżek z Twojego komputera), zakres
sprawdzenia (liczba odczytanych plików, plików nieobsługiwanych, błędów odczytu, miejsc nieodczytanych i
pól do sprawdzenia ręcznie, uwagi) oraz lista plików z względną ścieżką, wielkością i sumą SHA-256.
Podpis obejmuje dokładnie bajty tego pliku. Ścieżki muszą być względne i nie mogą wychodzić poza folder.

## Dla programistów

Moduł `@stonekeep/core/signing` można użyć do innych paczek (np. pakietu przekazania):
`generateSigningKeyPair`, `writeKeyPair`, `signFolder(dir, { privateKey, meta })`,
`verifySignedFolder(dir, { publicKey | fingerprint })`, `canonicalJson`. Szczegóły są w komentarzach
nagłówkowych plików w `packages/core/src/signing/`.
