# dol/ATRYBUTY.md: umowa między HTML, CSS i skryptem dolnej strony

Właściciel: Product Experience Designer. Wersja 1. Zmiany tylko przez dopisanie, nie przez zmianę znaczenia.

Zasada: **HTML jest źródłem** (cały tekst i wszystkie stany czytelne bez JS). Skrypt `dol/dol.js` **tylko ustawia atrybuty `data-*`** (i `open`/`hidden` tam, gdzie wymienione). Niczego nie przenosi, nie tworzy, nie rysuje. CSS czyta atrybuty. Skrypt ładuje się późno (`<script type="module" src="dol/dol.js">` na końcu body). Bez niego nic nie jest ukryte.

Treści z danych (ścieżka pola, osiem spraw, artefakty naruszenia, przepływy granicy, polecenia z wyjściami, ślady) to gotowe fragmenty HTML w `dol/dane/fragmenty/` (generuje je `node dol/dane/buduj-fragmenty.mjs` z `dol/dane/*.json`). Wstawiasz je w `index.html` znacznikiem `<!--dol:NAZWA-->`; `render.mjs` zamienia go na zawartość pliku `NAZWA.html` (trzy linie kodu, patrz na końcu). Możesz też przepisać znaczniki po swojemu, jeśli zachowasz atrybuty z tabeli A. Wyjścia poleceń nie wolno przepisywać ręcznie: są dosłownym zapisem uruchomień 0.9.0.

## 0. Globalnie: stan na `<html>`

| Atrybut | Wartości | Znaczenie |
|---|---|---|
| `data-dol` | `gotowe` | skrypt zadziałał. Dopiero od tego momentu CSS może ukrywać (`[data-js-tylko]`, `[data-aktywny=nie]`) |
| `data-pole` | `users.pesel` `users.email` `users.full_name` `orders.delivery_address` | wybrane pole (domyślnie `users.pesel`) |
| `data-etap` | `znajdz` `wykonaj` `slad` | wybrany czasownik |
| `data-sprawa` | `nowe-pole` `baza` `stripe` `payu` `przelewy24` `mailchimp-auth0` `faktury` `naruszenie` | wybrana sprawa |
| `data-zdarzenie` | `alarm` `stwierdzone` `zakres` `szkic` `decyzja` | zdarzenie na osi naruszenia |
| `data-operacja` | `skan` `instalacja` `baza` `ai` `ai-offline` | operacja przy granicy |
| `data-polecenie` | `init` `porady` `check` `scan-dry` `scan` `dokumenty` `ropa` `delete-plan` `export` `breach` | wybrane polecenie |
| `data-wlasny` | lista kluczy po spacji, np. `pole etap` | które z powyższych wybrał sam odwiedzający. Reszta to podpowiedź z powiązań (nie zostawia śladu) |
| `data-slady` | lista par po spacji, np. `pole:users.email etap:wykonaj` | ślady wyborów odwiedzającego, w kolejności. Puste = brak atrybutu |
| `data-wyslano` | `tak` | formularz potwierdzony przez serwer (tylko `res.ok`) |
| `data-ruch` | `ogranicz` | ustawiane, gdy `prefers-reduced-motion: reduce`. CSS i tak ma własny `@media` |

Zdarzenie `stonekeep:stan` na `document` przy każdej zmianie: `detail = { klucz, wartosc, zrodlo: 'uzytkownik'|'powiazanie'|'serwer', stan }`. Nasłuchuje je silnik sceny (płótno zegara słonecznego w „Gdy dojdzie do naruszenia”, światło pierwszego ekranu itp.). Stan jest tylko w zmiennej tego widoku: bez localStorage, ciasteczek i sieci.

## A. Znaczniki, które musi mieć HTML (wejście)

| Znacznik | Gdzie | Co skrypt z nim robi |
|---|---|---|
| `[data-js-tylko]` + `hidden` | element ze sterowaniem potrzebnym tylko z JS (np. `fieldset` z radiami) | zdejmuje `hidden` |
| `[data-wybor="KLUCZ"]` | kontener grupy radiowej; w środku `input[type=radio][name=KLUCZ]` (KLUCZ: `pole` `etap` `sprawa` `zdarzenie` `operacja` `polecenie`) | czyta wybór, ustawia stan; Home/End skaczą na pierwszy/ostatni; strzałki robi przeglądarka (radia). Fokus nie jest przenoszony poza ten ruch |
| `[data-opcja="KLUCZ:WARTOŚĆ"]` | `label` albo wpis osi/notch, jeden na opcję, w kolejności grupy | `data-pozycja` = `przed` `wybrany` `po` względem wybranej opcji |
| `[data-panel="KLUCZ:WARTOŚĆ"]` | dowolny panel (pole, etap, sprawa, zdarzenie, operacja, polecenie) | `data-aktywny` = `tak` / `nie`. **CSS musi ukrywać `[data-dol=gotowe] [data-aktywny=nie]` tam, gdzie to ma być jeden panel naraz; pasma czasowników (`etap:*`) mogą zostać widoczne i tylko się rozszerzać** |
| `data-s-NAZWA="x"` na radiu | np. `data-s-zasieg="gleboki"`, `data-s-godzina="10:05"` | kopiuje wartość wybranego radia na kontener `[data-wybor]` jako `data-NAZWA` (np. `data-zasieg`). Dzięki temu CSS zna głębokość lampy lub godzinę zegara bez znajomości sprawy |
| `[data-pole="ID"]` | każdy element (linia kodu, wiersz raportu, wyjście), który mówi o polu | `data-swiec` = `tak` / `nie` gdy ID = wybrane pole |
| `[data-klin="NAZWA"]` | kontener wierszy otwieranych klinem (`raport`, `faq`) | `data-klin-otwarty` = indeks otwartego wiersza lub `-` |
| `[data-klin-rzad]` | `details` w kontenerze klina (opcjonalnie z `data-pole`, wtedy otwarcie wybiera pole i odwrotnie) | patrz B.2 |
| `[data-copy]` + `[data-copy-src]` | istniejące przyciski kopiowania (obsługuje je `main.js`) | tylko `data-skopiowano="tak"` na 1,8 s |
| `[data-dol-live]` | jedna cicha strefa `role=status aria-live=polite` | jedyny komunikat czytany: „Skopiowano: …”, „Zgłoszenie wysłane” i, od 24.12.2026, „Pokazano: NAZWA OPCJI” po wyborze odwiedzającego, który podmienił panel (inne panele tego klucza są schowane). Nigdy przy wczytaniu strony ani przy podpowiedzi z powiązań |
| `[data-objasnienie="i"]` + `[data-l="i"]` | objaśnienie linii i linia w tym samym `[data-scenariusz]` | `data-podswietl="tak"` na linii, gdy objaśnienie ma fokus lub kursor |
| `[data-slad="KLUCZ:WARTOŚĆ"]` | znak śladu: rysa w wgłębieniu, kreska przy wyborze | `data-slad-stan="tak"`, gdy odwiedzający wybrał tę parę |
| `[data-dol-slady]` + `hidden` | opis śladów dla czytnika (lista par) | zdejmuje `hidden` przy pierwszym śladzie |
| `[data-dol-formularz]` | otoczka formularza i jego ekranu „wysłano” (zwykle `section#demo`) | atrybuty z tabeli B.6 |
| `label[data-zakres="ID"]` w `#scopeChips` | `wnioski` `wycieki` `dokumenty` `rejestr` `uslugi` `zgody` | `data-pasuje="tak"` (podpowiedź: tylko podświetla, nigdy nie zaznacza) |
| `[data-dol-plotno]` | miejsce zegara słonecznego w „Gdy dojdzie do naruszenia” | nic (znacznik dla silnika sceny). Bez sceny stoją klatki |

Formularz zostaje taki jak dziś: `#demoForm`, `#f-name` `#f-email` `#f-company` `input[name=size]` `#scopeChips` `#f-msg` `#f-consent`, `#formDone`, `#formDoneTitle`. Skrypt formularza nie wysyła niczego i nie zmienia walidacji (robi to `main.js`).

## B. Atrybuty ustawiane przez skrypt (wyjście, tu czyta CSS)

### B.1 Grupa wyboru (`[data-wybor]`)
`data-wartosc` (wybrana wartość), `data-indeks` (0..n-1), `data-wlasny="tak"` (wybrał odwiedzający), `data-ostatni-indeks` (n-1, do CSS bez `:nth`), plus skopiowane `data-s-*`.
Opcje `[data-opcja]`: `data-pozycja`. Panele `[data-panel]`: `data-aktywny`.
Pary powiązane (podpowiedź, bez śladu): pole → sprawa → operacja; etap → polecenie; sprawa `naruszenie` → zdarzenie `stwierdzone`. Odwiedzający zawsze ma pierwszeństwo: jeśli wybrał sam, podpowiedź tego klucza nie nadpisuje.

### B.2 Klin (raport, FAQ)
Na `[data-klin-rzad]`: `data-klin-stan` = `zamkniety` → `otwiera` → `otwarty` → `zamyka` → `zamkniety`. Fazy: `otwiera` trwa jedną klatkę (CSS animuje przejście `otwiera→otwarty`, 620 ms), `zamyka` trwa do końca przejścia (maks. 650 ms), potem natywne `open` jest zdejmowane. Z `prefers-reduced-motion` fazy pośrednie są pomijane.
Na pozostałych wierszach otwartego kontenera: `data-klin-ustepuje="tak"` („inne wiersze ustępują”). Na kontenerze: `data-klin-otwarty`. Jednocześnie otwarty jest jeden wiersz. Strzałki góra/dół, Home, End przenoszą fokus między `summary` w grupie.

### B.3 Kopiowanie
`[data-copy]`: `data-skopiowano="tak"` na 1,8 s. Zero animacji do obejrzenia: schowek jest ustawiany w tym samym kliknięciu.

### B.4 Formularz (na `[data-dol-formularz]`)
Wyłącznie wartości logiczne (nigdy treść ani długość): `data-p-imie` `data-p-email` (poprawny format) `data-p-firma` `data-p-zespol` (inny niż „Tylko ja”) `data-p-wiadomosc` `data-p-zgoda` = `tak`/`nie`; `data-p-zakres-ID` dla każdego z sześciu punktów; **cztery komory**: `data-komora-1` = imię, `-2` = e-mail, `-3` = którakolwiek z: firma, zespół, zakres, wiadomość, `-4` = zgoda; wartości `tak`/`nie`; `data-komory` = liczba zapalonych 0..4.
`data-wyslano="tak"` (też na `<html>`): tylko po potwierdzeniu serwera (`#formDoneTitle` = „Dziękujemy. Zgłoszenie dotarło.” albo zdarzenie `stonekeep:wyslano`). **Nie** wyzwalają: pułapka (honeypot), `mailto`, błąd sieci, nieudana walidacja.

### B.5 Ślady
`[data-slad]`: `data-slad-stan="tak"`. `html[data-slady]`: lista par.

### B.6 Wyjścia poleceń
`[data-pole]`: `data-swiec`. `[data-l]`: `data-podswietl`. Liczba prób połączenia z nagrania stoi jako tekst w HTML (`.siec`), skrypt jej nie liczy.

## C. Czego CSS nie może zakładać
- Nie zakładaj, że `data-dol` istnieje: bez niego wszystko jest widoczne i kompletne.
- Panele `[data-aktywny=nie]` wolno ukryć tylko pod `html[data-dol=gotowe]`.
- Brak przesunięć układu: skrypt nie zmienia wysokości niczego. Zamykanie klina i rozszerzanie pasma robi CSS na stałych wymiarach.
- Skrypt niczego nie animuje. Ruch tylko z CSS, z `@media (prefers-reduced-motion: reduce)`.

## D. Wstawianie fragmentów w `render.mjs` (propozycja, 3 linie)
```js
import { readFileSync, existsSync } from 'node:fs'; // już jest
html = html.replace(/<!--dol:([\w-]+)-->/g, (_, n) =>
  readFileSync(join(root, 'dol', 'dane', 'fragmenty', n + '.html'), 'utf8'));
```
Nazwy: `sciezka` `kto-co` `naruszenie-alarm` … `naruszenie-decyzja` (artefakty), `granica-skan` … `granica-ai-offline` (przepływy), `polecenia-trzy` `polecenia-pomocnicze` `polecenia-baza` `projekt`, `slady`, `komory`. Lista z opisem: `dol/dane/fragmenty/INDEKS.md`.

## E. Dane i stan
`dol/stan.js` (pamięć), `dol/powiazania.js` (powiązania, generowane), `dol/dane/*.json` (źródło prawdy: z nagrania 0.9.0). Budżet skryptu dolnej strony: 22 KB gzip razem (test `test/dol.test.mjs` pilnuje).


## Dopisek v1.1 (po KADRY.md)
- `data-zasieg` na `[data-wybor=sprawa]`: `1`..`4` (wysokość lampy: 4 baza; 3 nowe-pole, stripe, mailchimp-auth0; 2 payu, faktury, naruszenie; 1 przelewy24) - zamiast gleboki/sredni/plytki.
- `data-granica` na `[data-wybor=operacja]`: `zamknieta` | `wyjscie` | `wejscie` | `oba` (skan i ai-offline zamknieta; instalacja wejscie; ai wyjscie; baza oba).
- `data-po-godzinach` na `[data-wybor=zdarzenie]`: pełne godziny od potwierdzenia (alarm, stwierdzone, zakres, szkic = 0; decyzja = 1). Kadr zastępczy tarczy = `floor(h/12)`; to objaśnienie, nie licznik.
- Obrazy ładuje CSS/obraz: skrypt niczego nie ładuje. Do lazy-load kolejnych stanów służy `data-slady` (pierwszy wybór) - odczyt z html.

## Dopisek v1.2 (formularz i sterowanie, 16.12)
- „Trzy polecenia”: `[data-wybor=polecenie]` to `ol.kroki`, radio stoi w nazwie kroku; klik w dowolne miejsce `[data-krok-polecenie]` (poza linkiem i przyciskiem) wybiera krok. Stan początkowy: `init` (krok 1).
- Błąd formularza stoi pod swoim polem (`#e-name`, `#e-email`, `#e-consent`), pole ma `aria-invalid`; `#formMsg` mówi to samo czytnikowi i pokazuje tylko komunikaty bez pola.
- Naruszenie: światło po ścianie prowadzi CSS z `data-wartosc` grupy; przy `data-zegar="zywy"` znika.
