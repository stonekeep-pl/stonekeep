# Co zmiana w kodzie robi z danymi osobowymi

`stonekeep pr --base origin/main` porównuje dwie wersje projektu zapisane w lokalnym repozytorium git.
Pokazuje nowe pola z danymi osobowymi, nowych odbiorców, przekazania do usług AI, zdjęte maskowanie
i zmienione okresy przechowywania. Każdą zmianę ocenia według zasad, które ustalił klient.

Polecenie niczego nie wysyła i nie zmienia projektu. Pliki TypeScript z wersji bazowej zapisuje na czas
pracy w folderze tymczasowym i potem go usuwa.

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

Bez tego pliku nic nie blokuje: zmiany są pokazane, a ważniejsze wymagają przeglądu. Reguły z `blocking`
w [`stonekeep.policy.yaml`](decyzje.md) działają jak dotąd.

| Decyzja             | Skutek                                                                   |
| ------------------- | ------------------------------------------------------------------------ |
| `pokaż`             | informacja                                                               |
| `wymagaj przeglądu` | pytanie do osoby; kod wyjścia 0, chyba że podasz `--przeglad-zatrzymuje` |
| `zablokuj`          | kod wyjścia 1                                                            |

| Rodzaj zmiany                                                 | Znaczenie                                                | Bez wpisu           |
| ------------------------------------------------------------- | -------------------------------------------------------- | ------------------- |
| `new-field`                                                   | nowe pole, nikt nie zapisał celu i osoby odpowiedzialnej | `wymagaj przeglądu` |
| `new-field-decided`                                           | nowe pole z zapisaną decyzją                             | `pokaż`             |
| `new-recipient`                                               | nowy odbiorca pola                                       | `wymagaj przeglądu` |
| `new-ai-transfer`                                             | odbiorca z listy `aiRecipients`                          | `wymagaj przeglądu` |
| `new-path`                                                    | dziennik albo adres, którego kod nie nazywa              | `wymagaj przeglądu` |
| `new-place`                                                   | znany odbiorca, kolejne miejsce w kodzie                 | `pokaż`             |
| `masking-removed`                                             | wartość była zakryta, teraz idzie cała                   | `wymagaj przeglądu` |
| `retention-changed`                                           | inny okres przechowywania                                | `wymagaj przeglądu` |
| `decision-changed`                                            | zmieniona wcześniejsza odpowiedź                         | `wymagaj przeglądu` |
| `meaning-changed`                                             | ta sama nazwa, inny rodzaj danych                        | `wymagaj przeglądu` |
| `renamed`                                                     | jedno pole zniknęło, podobne doszło                      | `wymagaj przeglądu` |
| `control-changed`                                             | zmienione zasady, wyjątki lub pominięcia                 | `wymagaj przeglądu` |
| `moved`, `field-removed`, `recipient-removed`, `path-removed` | przeniesienie albo mniej danych                          | `pokaż`             |

Zakaz (`prohibitions`) blokuje, gdy całą drogę widać w kodzie. Jeśli jej części nie da się odczytać, zmiana
wymaga przeglądu. Zakaz bez `sinks` i `recipients` dotyczy samego istnienia pola.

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

## GitHub Actions

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  dane-osobowe:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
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

| Kod | Znaczenie                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------- |
| 0   | nic nie blokuje; zmiana może wymagać przeglądu                                                       |
| 1   | coś blokuje albo porównanie jest niepełne: nieodczytany schemat, uszkodzone zasady na gałęzi bazowej |
| 2   | polecenia nie dało się wykonać, np. błędny plik zasad albo nieznana wersja bazowa                    |

Polecenia `check`, `diff` i `report` mają te same kody co dotąd.

## Raport wydania dla klienta

```bash
stonekeep wydanie --base v1.4.0 --client "Sklep Wisła" --version 1.5.0 -o raport --technical raport-dla-programistow
```

Raport jest krótki i po polsku: wersje, zmiany, odpowiedzi, otwarte pytania i następny krok. Nie ma w nim ścieżek,
identyfikatorów wersji ani wartości danych. Szczegóły z plikami i wierszami są w osobnym folderze, pod tymi samymi numerami.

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

## Czego kontrola nie widzi

- Kodu bez sekcji [`flows`](flows.md) w konfiguracji, innych języków niż TypeScript i wartości przekazanej między funkcjami.
- Czy funkcja maskująca naprawdę coś zakrywa.
- Ustawień na serwerze, baz danych i umów.

Takie miejsca są na liście „Nie sprawdzono”, jeśli program je zauważy. Pomiar na zmyślonych zmianach, razem z listą
pominiętych: [packages/cli/eval/pr](../cli/eval/pr/README.md).
