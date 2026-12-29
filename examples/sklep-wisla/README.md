# Sklep Wisła: przykład od zmiany w kodzie do raportu

**To symulacja.** Sklep i klienci są zmyśleni. PayU i Przelewy24 zastępują lokalne atrapy, więc przykład pokazuje,
jak działa Stonekeep, a nie jak odpowiadają prawdziwi dostawcy.

Przykład uruchamia prawdziwe polecenia `stonekeep` i prawdziwy silnik usuwania na bazie PGlite (Postgres w procesie
Node). Nie potrzebuje konta, kluczy, Dockera ani internetu po zainstalowaniu zależności. Potrzebuje programu `git`
w wersji 2.28 lub nowszej.

## Uruchomienie

```bash
pnpm install
pnpm build
node examples/sklep-wisla/demo.mjs --out wynik-wisla
```

Otwórz `wynik-wisla/index.html`. Folder wyniku musi być nowy albo pusty.

## Co zobaczysz

1. Programista dodaje do bazy numer PESEL.
2. `stonekeep check --base main` zatrzymuje zmianę, bo nikt nie zapisał, po co sklep go potrzebuje.
3. Pole znika, kontrola przechodzi.
4. Klient prosi o usunięcie profilu. Plan pokazuje, co się stanie, zanim cokolwiek się zmieni.
5. Plan przechowywania oddziela dane na fakturze od profilu. Okresy w przykładzie są zmyślone.
6. Profil i zapisane karty w PayU znikają. W Przelewy24 trzeba to zrobić ręcznie, więc wniosek zostaje otwarty.
7. Właściciel sklepu dostaje raport z listą zadań do zrobienia.

| Plik wyniku                        | Dla kogo                                      |
| ---------------------------------- | --------------------------------------------- |
| `index.html`                       | właściciel sklepu: cała historia              |
| `raport/raport-dla-klienta.html`   | właściciel sklepu: raport na jedną stronę     |
| `raport/zalacznik-techniczny.html` | programista i inspektor                       |
| `raport/*.json`, `wynik.json`      | dalsze narzędzia, te same dane co na stronach |

Wynik nie zawiera danych osobowych żadnego z dwóch klientów. Drugi klient jest sprawdzany wiersz po wierszu przed
usunięciem i po nim; gdyby coś się zmieniło, przykład skończyłby się błędem bez wyniku. Tak samo kończy się, gdy
którekolwiek zdanie z opowieści nie zgadza się z tym, co naprawdę stało się w bazie i w atrapach.

## Dwa wydania

Wydanie A jest punktem odniesienia. Wydanie B dodaje PESEL, telefon osoby odbierającej paczkę, pole „uwagi”, opinie w bazie,
której Stonekeep nie czyta, i wysyłanie telefonu do asystenta AI. Trzeci stan to poprawka i odpowiedzi osoby odpowiedzialnej.

Jedno polecenie na stan, takie samo w PowerShell i bash, w folderze głównym repozytorium po `pnpm build`:

```bash
node examples/sklep-wisla/wydania.mjs A
node examples/sklep-wisla/wydania.mjs B
node examples/sklep-wisla/wydania.mjs po-decyzji
```

Wynik trafia do `wynik-wydania/<stan>` (inny folder: `--out`). Ponowne uruchomienie zastępuje folder, który zrobił ten skrypt.

- **B:** zakaz klienta zatrzymuje wysyłanie telefonu do AI. PESEL i telefon czekają na odpowiedź, a nazwa pola „uwagi” nie mówi,
  co w nim jest. Wynik wymienia też plik, którego nie odczytano.
- **po-decyzji:** AI i dziennik nie dostają już telefonu, telefon ma zapisany cel, a PESEL z odpowiedzią „nie ustalono” zostaje otwarty.

Raporty dla klienta: [przed decyzją](raporty/przed-decyzja/raport-wydania.html) i [po decyzji](raporty/po-decyzji/raport-wydania.html).
Odświeża je `node examples/sklep-wisla/wydania.mjs raporty`, a test sprawdza, że są dokładnie tym, co daje kod.

## Ten sam schemat, nowy odbiorca (90 sekund)

```bash
node examples/sklep-wisla/odbiorca.mjs --out pokaz
node examples/sklep-wisla/odbiorca.mjs --out pokaz --reset
```

Po około 15 sekundach powstaje `pokaz/pokaz.html`: trzy stany na jednym ekranie. W bazie nie przybywa żadna kolumna.
Programista dodaje tylko plik, który wysyła telefon klienta do asystenta AI. Strona pokazuje zmianę w kodzie, całe wyjście
`stonekeep pr` i słowa raportu dla klienta. Nic nie jest wpisane ręcznie: gdy program odpowie inaczej, strona nie powstanie.

- **0–20 s, Było:** „Kod wysyła telefon klienta do jednego odbiorcy, do kuriera. Tak ustalił sklep.”
- **20–60 s, Ryzyko:** „Ktoś dodał asystenta AI. Baza się nie zmieniła, więc przegląd bazy nic by nie pokazał. Program
  czyta też kod: widzi nowego odbiorcę i zatrzymuje zmianę, bo sklep tego zakazał.”
- **60–90 s, Poprawione:** „Asystent dostaje status zamówienia, bez telefonu. Raport dla klienta mówi, co wycofano.”

Gdy coś się nie uruchamia, otwórz [zapis](odbiorca/zapis/pokaz.html). Działa bez serwera i ma na górze datę.
Nie mów, że program znajdzie każde wysłanie danych. Czyta TypeScript, JavaScript, PHP i Python i śledzi dane między funkcjami i
plikami. Nie czyta innych języków, np. Pythona, ani automatyzacji zapisanej w JSON. O pakiet, którego nie zna, tylko pyta.

## Jeden wniosek w czterech usługach

```bash
node examples/sklep-wisla/dostawcy/scenariusz.mjs --out wynik-dostawcy
```

Ten sam sklep, a obok bazy: GetResponse (newsletter), Fakturownia (faktury), PayU i Przelewy24 (płatności). Wszystkie to
lokalne atrapy na 127.0.0.1. Scenariusz zaczyna od złego klucza i urwanej odpowiedzi, staje przy dwóch kontaktach
z jednym adresem, robi kopię danych, a potem usuwa dane przy awarii Fakturowni. Dwa razy wznawia sprawę, przydziela kroki ręczne
i zamyka ją dopiero po ostatnim potwierdzeniu. Na końcu porównuje drugiego klienta w bazie i w każdej usłudze.

Folder wyniku zawiera `wynik.json`, trzy raporty i `decyzje.yaml`, bez danych osobowych. Trwa około minuty.

## Dwaj klienci, od zmiany schematu do raportu

```bash
pnpm install && pnpm build
node examples/sklep-wisla/przebieg.mjs --out wynik
node examples/sklep-wisla/przebieg.mjs --reset --out wynik
```

Jedno polecenie, około dwóch minut: Sklep Wisła (GitHub Actions) i Księgarnia Fala (GitLab CI), oba z klientem numer 1.

1. Zmiana schematu przechodzi przez pliki CI obu klientów i zostaje zatrzymana.
2. IOD sklepu doradza, właścicielka decyduje, a programista stosuje się do decyzji. W księgarni nikt jeszcze nie odpowiedział, więc jej zmiana czeka.
3. Nowe pole trafia do mapy danych i do informacji dla osób, razem z okresem przechowywania.
4. Ankieta od kontrahenta: odpowiedź bez dowodu jest odrzucona.
5. Wniosek o usunięcie z odmową usługi i wznowieniem (opisany wyżej), potem podpisany raport.
6. Na końcu program szuka w plikach każdego klienta słów, które należą do drugiego.

Najpierw sprawdza wersje Node i gita, bash, zbudowane pakiety, port i wolne miejsce, i wymienia wszystko, czego brakuje.
`--reset` usuwa tylko pliki, które utworzył przebieg. Twoje pliki zostają, także w podfolderach: program je wymienia.

**Maszyny GitHuba i GitLaba nie biorą udziału.** Skrypty z plików CI działają w bashu tego komputera, a `npx` uruchamia
zbudowane tu CLI. Decyzje właścicielki i opinię IOD podaje sam przykład.

## Czego przykład nie dowodzi

- Że PayU, Przelewy24, GetResponse lub Fakturownia odpowiedzą tak samo jak atrapy.
- Że okresy przechowywania są właściwe dla Twojej firmy.
- Że sprawa jest załatwiona: krok w Przelewy24 pozostaje do zrobienia i raport mówi to wprost.

Test: `node --test examples/sklep-wisla/*.test.mjs examples/sklep-wisla/*/*.test.mjs`. Opowieść na 90 sekund: [scenariusz-90s.md](scenariusz-90s.md).
