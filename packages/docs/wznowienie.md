# Wznowienie przerwanego usuwania

**Status: prototyp: jeden łącznik próbny i baza, niepodłączony do polecenia delete.** Dostępne jest
tylko API `@stonekeep/core/recovery`. Testy używają łącznika próbnego, więc nie pokazują, jak odpowie
Stripe, Auth0 ani żaden inny prawdziwy dostawca.

## Kiedy potrzebny jest dziennik

Usunięcie w bazie to jedna transakcja. Usunięcie u dostawcy to osobne wywołanie, którego nie da się
cofnąć, a odpowiedź może zaginąć, chociaż dostawca już wykonał polecenie. Jeśli w tym czasie baza jest
już wyczyszczona, znika też wiersz z identyfikatorami potrzebnymi do sprawdzenia.

Dziennik przydaje się, gdy dane osoby są w bazie i co najmniej w jednym usługodawcy. Zapisuje zamiar
**przed** każdym krokiem i wynik **po** nim. To lokalny plik SQLite, osobny dla każdego klienta
i projektu. Zawiera losowe numery, stany i kody. Identyfikatory leżą osobno, w zaszyfrowanym
magazynie z terminem ważności. Dopóki operacja trwa, dziennik trzyma też skróty identyfikatorów
z kluczem (pseudonimy), żeby nie zacząć drugiej operacji dla tej samej osoby. Po zakończeniu je usuwa.

## Kolejność działań

1. **Sprawdź, że osoba o tym kluczu istnieje w bazie.** Po awarii literówka w kluczu wygląda tak samo
   jak usunięty wiersz.
2. **Nadaj numer operacji** (`newOperationId`) i zapisz identyfikatory w magazynie (`vault.put`),
   zanim cokolwiek zostanie usunięte.
3. **Zatwierdź plan.** Każdy krok wskazuje konto dostawcy albo bazę (`account`), w których wolno
   działać. Zatwierdzenie (`PlanApproval`) obejmuje numer operacji, skrót planu i numery
   zapisanych identyfikatorów (`approvedRefs`), jest ważne najwyżej 72 godziny i podaje rolę, np.
   właściciel sklepu, nie nazwisko. Zmiana planu wymaga nowej operacji i nowego zatwierdzenia.
4. **Uruchom** `runOperation`.
5. **Po awarii** otwórz ten sam dziennik z opcją `create: false`. Pusty dziennik ani starsza kopia
   nie wiedzą, co już zrobiono, i mogą powtórzyć usunięcie. Poczekaj,
   aż wygaśnie blokada poprzedniego procesu (domyślnie minuta).
6. **Zbuduj plan od nowa z bieżącej konfiguracji.** Nie kopiuj go z dziennika: Stonekeep porównuje oba
   i odmawia, gdy się różnią. Inaczej „brak danych” z konta testowego zamknąłby krok dla produkcji.
7. **Sprawdź u dostawców**: `reconcile` z tym planem tylko pyta, niczego nie usuwa. Jeśli konto jest
   inne albo nie da się go potwierdzić, krok zostaje `unknown`.
8. **Dokończ**: `runOperation` z tym samym planem i ważnym zatwierdzeniem.

| Stan kroku         | Co oznacza                       | Co zrobić                                           |
| ------------------ | -------------------------------- | --------------------------------------------------- |
| `succeeded`        | system potwierdził wykonanie     | nic; krok nie zostanie powtórzony                   |
| `failed_no_effect` | na pewno nic się nie zmieniło    | usuń przyczynę i uruchom ponownie                   |
| `unknown`          | nie wiadomo, czy dane usunięto   | `reconcile`                                         |
| `needs_review`     | potrzebna jest decyzja człowieka | sprawdź w panelu dostawcy i zapisz `settleByPerson` |
| `cancelled`        | człowiek zrezygnował z kroku     | nic; to nie jest wykonanie                          |

Gdy baza zgłosiła, że wiersze zostały (`rows_remain`) albo nie znalazła osoby (`subject_not_found`),
żadna późniejsza automatyczna odpowiedź „brak danych” nie zamknie kroku. Zamyka go udane ponowienie
albo człowiek.

Rezygnację (`cancelled`) można zapisać tylko dla kroku, którego nigdy nie uruchomiono. Krok z próbą
trzeba najpierw wyjaśnić.

Decyzja człowieka wymaga roli i numeru sprawy z dowodem. Wcześniejsze wpisy zostają w historii. Jeśli
była to decyzja o ostatnim kroku, uruchom jeszcze raz `reconcile`: usunie zapisane identyfikatory.

**Wynik `complete` nie zamyka wniosku.** Mówi tylko, że wszystkie kroki planu się powiodły. Nie mówi,
co znaleziono, co zostało i na jakiej podstawie. Wniosek można zamknąć dopiero po ocenie
„Wniosek można zamknąć”.

## Identyfikator bez argumentów wiersza poleceń

Nie wpisuj identyfikatora w poleceniu: zostaje w historii powłoki i widać go na liście procesów.
Zmienna w treści polecenia (`--saas-identity stripe.customerId=$ID`) nie pomaga, bo powłoka wstawi jej
wartość. `InteractiveIdentityProvider` pyta w terminalu, nie pokazuje wpisywanych znaków i prosi
o każdą wartość dwa razy:

```ts
const identity = await new InteractiveIdentityProvider().provide(['customerId']);
const ref = await vault.put(identity, {
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  context: { operationId, client, project },
});
```

Sekret magazynu podaje zmienna środowiskowa `STONEKEEP_IDENTITY_SECRET`. Trzymaj go poza katalogiem
magazynu i poza jego kopiami.

Dzisiejsze polecenie `delete` nie korzysta jeszcze z magazynu. Użyj w nim
`--saas-identity-env stripe.customerId=STRIPE_ID`: podajesz **nazwę** zmiennej środowiskowej, a nie
wartość. Samą zmienną ustaw tak, żeby wartość nie trafiła do historii powłoki. Jeśli baza jest już
wyczyszczona, a brakuje tylko wpisu w rejestrze zgód, uruchom `delete` z `--finish-earlier-erasure`
i użyj kodu, który wypisało poprzednie uruchomienie.

## Gdy identyfikator wygasł

Krok przechodzi w `needs_review` z kodem `identity_expired` albo `identity_missing`. Stonekeep niczego
wtedy nie zgaduje i nie pyta dostawcy.

1. Nie szukaj „po nazwisku” i nie wstawiaj podobnej wartości: tak usuwa się dane innej osoby.
2. Znajdź identyfikator w uprawnionym źródle: w samym wniosku, na fakturze, w korespondencji
   z dostawcą. Niech druga osoba sprawdzi, że chodzi o tego samego człowieka.
3. Jeśli krok był już uruchomiony i jego wynik jest nieznany, najpierw sprawdź u dostawcy, co się
   stało ze starym identyfikatorem, i zapisz to przez `settleByPerson`. Wcześniej zamiana jest
   zablokowana: odpowiedź o nowym identyfikatorze zamknęłaby sprawę starego.
4. Zapisz nowy identyfikator w magazynie pod numerem tej samej operacji i wskaż przez
   `replaceIdentity`.
5. Zatwierdź operację od nowa. Stare zatwierdzenie nie obejmuje nowego identyfikatora.
6. Jeśli go nie ma, sprawdź ręcznie u dostawcy. Dopóki nie wiadomo, nie pisz osobie „usunięto”;
   o odpowiedzi decyduje administrator.

## Gdy operacja jest zablokowana

- **`lease_held`**: inny proces pracuje albo padł przed chwilą. Poczekaj minutę.
- **`clock_behind`**: zegar komputera jest daleko za dziennikiem, zwykle po błędnym skoku naprzód. Popraw
  zegar. Gdy masz pewność, że stary proces nie działa, osoba odpowiedzialna zapisuje decyzję przez
  `releaseLeaseByPerson` (rola i numer sprawy), a potem zatwierdza operację od nowa.
- **`person_busy`**: ta sama osoba ma w tym dzienniku niedokończoną operację. Najpierw ją zakończ.
  Porównywane są tylko pola wskazane w `personFields` (klucz osoby, e-mail, identyfikatory
  u dostawców); nie podawaj tam pól wspólnych, np. regionu.
- **`unsettled_step`**: wynik wcześniejszej próby jest nieznany, a nowy plan zmienia konto,
  konfigurację, sposób działania albo identyfikator tego kroku. Najpierw wyjaśnij tę próbę.
- **`journal_corrupt`**: zachowaj plik. Nie zastępuj go po cichu starszą kopią ani pustym plikiem:
  najpierw sprawdź każdy otwarty krok w bazie i u dostawców.

## Czego Stonekeep nie obiecuje

- **Dokładnie jednego wykonania.** Między odpowiedzią dostawcy a zapisem w dzienniku zawsze jest
  chwila, w której proces może paść. Taki krok dostaje stan `unknown`.
- **Cofnięcia zmian u dostawcy** ani zatrzymania żądania, które już do niego wyszło.
- **Że „brak danych” oznacza brak kopii** w archiwach, dziennikach i innych kontach dostawcy.
- **Ochrony przed osobą, która może zmieniać plik dziennika.** Uszkodzenie zostanie wykryte, celowe
  przerobienie całego pliku ani podłożenie starszej kopii nie.
- **Wykrycia każdej drugiej operacji dla tej samej osoby.** Porównujemy dokładne wartości w jednym
  dzienniku; inaczej zapisany e-mail albo osobny plik dziennika nie zostaną rozpoznane.
- **Rozpoznania, czyj to identyfikator.** Pilnujemy, żeby użyto dokładnie tego, który zatwierdzono.
- **Pracy na wielu komputerach naraz.** Dziennik musi leżeć na dysku lokalnym jednej maszyny.
- **Porady prawnej.** Decyzję podejmuje odpowiedzialna osoba po stronie klienta.
