# Decyzje o polach: po co są dane i kto je dostaje

Mapa danych mówi, **jakie** dane osobowe ma projekt. Nie mówi, **po co**. Programista może dodać
`users.numer_pesel`, uruchomić `stonekeep scan` i kontrola przejdzie, choć nikt nie odpowiedział na
pytanie, do czego jest ten numer.

Opcjonalny plik `stonekeep.policy.yaml` przechowuje odpowiedzi ludzi. Leży w katalogu projektu i
trafia do repozytorium razem z mapą. `stonekeep scan` nigdy go nie zmienia.

## Początek

```bash
stonekeep policy --init      # tworzy plik z listą pól, bez żadnej decyzji
```

```yaml
version: 1
blocking: [] # na początku same pytania
fields:
  users.email:
    purpose: obsługa konta i zamówień
    owner: zespół sklepu # rola lub zespół, nie nazwisko
    reviewBy: 2027-06-30
  orders.address:
    purpose: dostawa zamówienia
    owner: zespół zamówień
    recipients: [kurier]
    activity: zamowienia # identyfikator z stonekeep.ropa.yaml
exceptions: []
```

Podstawy prawnej tu nie ma celowo. Należy do czynności przetwarzania i jest w `stonekeep.ropa.yaml`.
Stonekeep jej nie podpowiada.

## Pytania w pull requeście

```bash
stonekeep check --base origin/main                      # pytania w terminalu
stonekeep check --base origin/main --format markdown    # podsumowanie dla osoby zatwierdzającej
```

Porównanie działa lokalnie, na plikach z gita. Stonekeep pyta, gdy:

- pojawiło się nowe pole z danymi osobowymi i nie ma celu ani właściciela,
- dane dostaje nowy odbiorca, także nowy łącznik lub inny adres usługi,
- pole o tej samej nazwie zmieniło znaczenie,
- jedno pole zniknęło, a podobne się pojawiło (być może to zmiana nazwy),
- ktoś zmienił ustawienia, reguły, wyjątki albo ukrył pole przez `stonekeep-ignore`,
- minął termin przeglądu lub wyjątku.

Osoba zatwierdzająca widzi nazwę pola, plik i linię. Nie potrzebuje dostępu do bazy ani do danych
klientów. Odpowiedzią jest wpis w `stonekeep.policy.yaml` w tym samym pull requeście albo usunięcie
pola. Decyzję potwierdza zwykłe zatwierdzenie pull requestu.

## Blokowanie

Pytanie zatrzymuje kontrolę dopiero wtedy, gdy zespół przyjmie regułę:

```yaml
blocking: [decision-missing, recipient-added]
```

Reguła przyjęta na głównej gałęzi działa także w pull requeście, który próbuje ją usunąć. Wyjątek
dodany w tym samym pull requeście zacznie działać dopiero po scaleniu.

W GitHub Actions ustaw wejście `base` w akcji Stonekeep i pobierz historię (`fetch-depth: 0`). Akcja
nie potrzebuje prawa zapisu i nie dodaje komentarzy; wynik trafia do podsumowania zadania i do SARIF.

## Ograniczenia

- Bez `--base` nic się nie zmienia: `stonekeep check` działa jak dotąd.
- Dwie tabele o tej samej nazwie w różnych katalogach mają w mapie jeden identyfikator. Nowa tabela
  `customers` w drugim module nie wywoła pytania, jeśli w pierwszym jest już taka z tymi samymi polami.
- Gdy w repozytorium działa już blokowanie, nowy projekt w osobnym katalogu też zostanie zatrzymany.
  Najpierw dodaj jego `stonekeep.policy.yaml` w osobnym pull requeście.
- Zmiana klucza API przy tym samym adresie usługi nie jest widoczna.
- Stonekeep sprawdza, czy decyzja jest zapisana, a nie czy jest słuszna.
