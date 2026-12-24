# Informacja o przetwarzaniu danych a mapa danych

`stonekeep przejrzystosc` (alias `stonekeep transparency`) łączy zdania informacji o przetwarzaniu
danych (art. 13 i 14 RODO, zwykle „polityka prywatności") z polami mapy danych. Pokazuje, gdzie
informacja mówi co innego niż reguły przechowywania, polityka pól i rejestr czynności. Pilnuje też, żeby
zmiana okresu przechowywania albo odbiorcy otwierała ponowny przegląd, nawet gdy schemat bazy się nie
zmienił.

Polecenie czyta pliki w repozytorium i zapisuje jeden plik, `stonekeep.transparency.json`. Niczego nie
wysyła, nie łączy się z siecią i nie zbiera danych o użyciu. Nie ocenia, czy informacja jest zgodna
z prawem. To nie jest porada prawna.

## Zasady

- **Stonekeep tylko proponuje.** Powiązanie zdania z polem powstaje z odwołania, które napisał autor
  informacji: `` `orders.adres_dostawy` `` w tekście albo komentarz `<!-- stonekeep: orders.adres_dostawy -->`.
  Nazwa pola nigdy nie służy do zgadywania celu, podstawy prawnej ani odbiorcy. Jeśli w informacji nie ma
  odwołań, nie powstaje żadna propozycja i polecenie mówi to wprost.
- **Potwierdza człowiek.** Każda decyzja wymaga roli osoby: `--role IOD`. To rola (IOD, właściciel sklepu),
  nie nazwisko i nie adres e-mail.
- **„Nie ustalono" jest dozwolone.** Taka odpowiedź zostaje w kolejce rozbieżności jako sprawa otwarta.
- **Historia decyzji.** Każda zmiana dopisuje wpis: kto (rola), kiedy, co i poprzednia wartość. Zmiana
  wcześniejszej decyzji wymaga `--zmien --reason "..."`, a stara wartość zostaje w historii.
- **Błąd nie jest zielonym wynikiem.** Brak pliku, pusty plik, nieznane pole, sprzeczne decyzje i uszkodzony
  plik stanu kończą się komunikatem po polsku i kodem `2`.

## Format informacji

Markdown (`.md`), HTML (`.html`) albo zwykły tekst (`.txt`). Zdanie to punkt listy albo akapit. Sekcja
wynika z nagłówka:

| Nagłówek zawiera                       | Zdania w sekcji dotyczą |
| -------------------------------------- | ----------------------- |
| „cel", „cele"                          | celu przetwarzania      |
| „podstawa"                             | podstawy prawnej        |
| „odbiorcy", „komu"                     | odbiorców               |
| „okres", „przechowywanie", „jak długo" | okresu przechowywania   |

Stonekeep odczytuje z zdania okresy (`5 lat`, `12 miesięcy`, `400 dni`) i nazwy odbiorców (po przecinku,
średniku albo „oraz"; w punkcie listy część przed myślnikiem). Zdania, z których nie da się nic odczytać,
trafiają do kolejki jako „do sprawdzenia ręcznie". Czytnik HTML usuwa znaczniki ze statycznej strony. Nie
uruchamia skryptów i nie jest przeglądarką.

## Przebieg pracy

```bash
# 1. wczytaj wersję informacji; Stonekeep proponuje powiązania z odwołań autora
stonekeep przejrzystosc import informacja-2026-03.md --release 2026-03 --role IOD

# 2. zobacz propozycje i zdecyduj
stonekeep przejrzystosc powiazania
stonekeep przejrzystosc potwierdz L-78643c6a --role IOD
stonekeep przejrzystosc odrzuc L-480d0e44 --role IOD --uwaga "to zdanie dotyczy innego pola"
stonekeep przejrzystosc nie-ustalono L-70ce5576 --role "właściciel sklepu" --uwaga "pytamy prawnika"
stonekeep przejrzystosc powiaz 2026-03 s-899d3850 users.telefon --role IOD   # powiązanie dodane ręcznie

# 3. kolejka rozbieżności (kod 1, gdy coś jest otwarte)
stonekeep przejrzystosc rozbieznosci

# 4. nowa wersja informacji: porównanie i ponowny przegląd
stonekeep przejrzystosc import informacja-2026-09.md --release 2026-09 --role IOD
stonekeep przejrzystosc porownaj 2026-03 2026-09
stonekeep przejrzystosc potwierdz --przeniesione --release 2026-09 --role IOD  # zdania bez zmian
stonekeep przejrzystosc przeglad newsletter.email --role IOD --uwaga "sprawdzone z regułą NL-MARKETING"

# 5. propozycje zmian informacji po polsku (Markdown) i zaległe zadania
stonekeep przejrzystosc eksport --out zmiany-informacji.md
stonekeep przejrzystosc zalegle

# 6. historia decyzji
stonekeep przejrzystosc historia
```

Polecenie uruchom w folderze projektu. Wspólne opcje: `--datamap <plik>`, `--stan <plik>`, `--polityka <plik>`,
`--rejestr <plik>`, `--reguly <plik>`, `--date RRRR-MM-DD`, `--json`. Domyślnie polecenie czyta
`stonekeep-datamap.json`, `stonekeep.policy.yaml`, `stonekeep.ropa.yaml` oraz `stonekeep.retention.yaml`
(albo `retencja/reguly.yaml`), jeśli istnieją. Plik wskazany opcją, którego nie ma, jest błędem.

## Co porównuje kolejka rozbieżności

Kolejka dotyczy ostatnio wczytanej wersji (albo `--release`) i **potwierdzonych** powiązań:

| Pozycja                                     | Znaczenie                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| okres w informacji różni się od reguł       | zdanie o okresie podaje inną wartość niż reguły przechowywania obejmujące to pole          |
| informacja podaje okres, reguły go nie mają | żadna reguła nie obejmuje pola                                                             |
| odbiorcy różnią się                         | odbiorca z polityki (`recipients`) lub rejestru jest pominięty w informacji albo odwrotnie |
| ponowny przegląd pola                       | zmienił się okres lub odbiorca (patrz niżej)                                               |
| powiązanie czeka na potwierdzenie           | propozycja bez decyzji człowieka                                                           |
| „nie ustalono"                              | sprawa otwarta                                                                             |
| pole bez opisu                              | w mapie jest pole, o którym informacja nie ma potwierdzonego zdania                        |
| powiązanie ze znikniętym polem              | pola nie ma już w mapie danych                                                             |

Pusta kolejka znaczy tylko tyle, że potwierdzone zdania zgadzają się z plikami projektu. Nie znaczy, że
informacja jest kompletna ani zgodna z prawem.

## Zmiana okresu albo odbiorcy otwiera ponowny przegląd

Przy pierwszym potwierdzeniu powiązania pola Stonekeep zapisuje w `stonekeep.transparency.json` stan
odniesienia pola: okresy z reguł przechowywania i odbiorców z polityki oraz rejestru. Potem ponowny
przegląd pola otwiera się, gdy:

1. zmieni się okres w regule przechowywania (np. `ZAM-ROZLICZENIE` z 3 na 6 lat) albo reguła zostanie
   zastąpiona;
2. zmienią się odbiorcy pola w polityce lub rejestrze;
3. nowa wersja informacji zmieni okres albo odbiorców w zdaniu, które było powiązane z polem, albo doda
   zdanie o odbiorcach lub okresie z odwołaniem do takiego pola.

Schemat bazy i mapa danych nie muszą się zmienić. Przegląd zamyka człowiek:
`stonekeep przejrzystosc przeglad <pole> --role <rola>`. Obecny stan reguł i odbiorców staje się wtedy nowym
stanem odniesienia.

## Zaległe zadania

`stonekeep przejrzystosc zalegle` wypisuje to, czego termin minął: `reviewBy` w polityce, wygasłe wyjątki
(`expiresOn`), `reviewBy` reguł przechowywania i przeglądy z terminem (`--due`). Zadanie z terminem
w dniu dzisiejszym nie jest jeszcze zaległe. Dla testów i raportów wstecz `--date` ustawia dzień.
Kod wyjścia `1`, gdy coś jest po terminie. Sprawdzane są tylko terminy zapisane w plikach projektu.

## Po przywróceniu kopii zapasowej

```bash
stonekeep przejrzystosc po-przywroceniu --kopia 2026-12-10 --role IOD --due 2026-12-20
```

Przywrócona kopia mogła przywrócić dane, które po jej wykonaniu usunięto na wniosek osoby albo po upływie
okresu przechowywania. Polecenie otwiera ponowny przegląd wszystkich pól (albo wskazanych: `--pola a,b`),
zapisuje to w historii i przypomina kolejne kroki. Stonekeep **nie wie**, które osoby usunięto po dacie
kopii. Trzeba to ustalić z dziennika wniosków. Wznowienie usuwania opisuje [wznowienie.md](wznowienie.md),
a okresy oblicza od nowa `stonekeep retention plan`.

## Ograniczenia

- Powiązania powstają tylko z odwołań autora informacji. Informacja bez odwołań wymaga ręcznych
  powiązań (`powiaz`).
- Czytnik wyodrębnia okresy zapisane liczbą i jednostką (`5 lat`) oraz nazwy odbiorców z listy lub z
  wyliczenia. Zdania opisowe („do czasu wygaśnięcia roszczeń") trafiają do kolejki jako nieodczytane.
- Porównanie odbiorców jest tekstowe: nazwa zawiera drugą nazwę (`PayU` i `PayU S.A.`). Różne nazwy tego
  samego podmiotu wymagają ujednolicenia.
- Nowe zdanie bez odwołań do pól nie otwiera przeglądu żadnego pola.
- Cele i podstawy prawne są zapisywane i pokazywane, ale nie porównuje się ich automatycznie z niczym.
- Kopia zapasowa: polecenie otwiera przegląd, ale nie czyta dziennika wznowienia ani nie sprawdza, kto
  został usunięty.

Przykład z danymi wymyślonymi: `examples/sklep-wisla/przejrzystosc/`.
