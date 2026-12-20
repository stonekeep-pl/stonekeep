# WooCommerce: plan dla wniosku o usunięcie danych

Wtyczka liczy w sklepie dane jednej osoby. Stonekeep robi z tego plan: co można rozważyć do usunięcia,
co trzeba zachować, a o czym musi zdecydować człowiek. Ani wtyczka, ani Stonekeep niczego nie usuwają.

> **NIEPRZETESTOWANE na żywym sklepie.** Wtyczkę napisano na podstawie kodu WooCommerce 11.3.2
> i WordPress 7.2, bez uruchamiania PHP. Testy w repozytorium sprawdzają plan na przykładowych raportach
> i treść pliku PHP. Nie dowodzą, że liczby z prawdziwego sklepu będą poprawne. Zacznij od kopii sklepu
> i przejdź [listę kontrolną](#lista-kontrolna-na-kopii-sklepu).

## Co już masz w WordPressie

| Czynność                                                          | WordPress z WooCommerce                    | Stonekeep                               |
| ----------------------------------------------------------------- | ------------------------------------------ | --------------------------------------- |
| Przyjęcie wniosku i potwierdzenie go e-mailem                     | tak                                        | nie, korzystasz z WordPressa            |
| Eksport danych do pliku ZIP                                       | tak                                        | nie, korzystasz z WordPressa            |
| Usunięcie lub anonimizacja                                        | tak; dane w zamówieniach domyślnie zostają | nie, robisz to w WordPressie po decyzji |
| Podgląd przed usunięciem                                          | nie                                        | tak, same liczby                        |
| Osobno konto, zamówienia gościa i cudze konto z tym samym adresem | nie                                        | tak                                     |
| Konflikt usunięcia z zachowaniem danych                           | nie                                        | tak, decyzję podejmuje człowiek         |
| Lista tego, czego nie sprawdzono                                  | nie                                        | tak                                     |

## Czego potrzebujesz

- dostępu do serwera sklepu i WP-CLI,
- WordPressa 6.5 lub nowszego, PHP 7.4 lub nowszego i włączonego WooCommerce,
- Stonekeep na swoim komputerze.

Bez WP-CLI wtyczka nic nie zrobi. Celowo nie ma strony w panelu ani adresu w sieci.

## Instalacja

1. Skopiuj katalog `integrations/woocommerce/stonekeep-report` do `wp-content/plugins/` w sklepie.
2. Włącz wtyczkę: `wp plugin activate stonekeep-report`.
3. Sprawdź, czy komenda jest dostępna: `wp help stonekeep raport`.

WordPress zapisze, że wtyczka jest włączona. Sama wtyczka nie tworzy ustawień, tabel, plików ani zadań.

## Reguły sklepu

Utwórz jeden plik dla każdego sklepu. Nowy identyfikator wypisze `node -p "crypto.randomUUID()"`.

```yaml
# reguly-sklepu.yaml
version: 1
shopId: 3f0c2b0e-6d0a-4c53-9d57-0b7d5c1e8a11 # przykład, wstaw własny
claimsPeriodMonths: 24 # przykład, okres ustala osoba odpowiedzialna w sklepie
orderRetention:
  basis: 'ROPA: dokumenty sprzedaży' # gdzie opisano podstawę
  approvedBy: właściciel sklepu # rola, nie nazwisko
```

Reguły mogą tylko dodać ostrożności albo wskazać podstawę. Nigdy nie łagodzą decyzji. Stonekeep nie
podpowiada okresów i nie ocenia podstawy prawnej.

## Raport i plan

1. Potwierdź, kto składa wniosek. Sam adres e-mail nie wystarcza.
2. Przygotuj poza katalogiem strony plik `osoba.txt`. W pierwszym wierszu wpisz adres e-mail. W drugim
   wpisz numer konta (ID użytkownika), ale tylko jeśli konto na pewno należy do tej osoby.
3. Zrób raport. Dla wniosku użyj nowego losowego identyfikatora:

   ```bash
   wp stonekeep raport --shop-id=<uuid sklepu> --request-ref=<uuid wniosku> --claims-months=24 \
     < osoba.txt > raport.json
   ```

   W sieci WordPress (multisite) dodaj `--url=<adres witryny>`. Zrób osobny raport dla każdej witryny.
   Konto jest wspólne dla całej sieci, więc o jego usunięciu zawsze decyduje człowiek.

4. Usuń `osoba.txt`. Przenieś `raport.json` na swój komputer i usuń go z serwera.
5. Zrób plan:

   ```bash
   stonekeep shop plan raport.json --shop-rules reguly-sklepu.yaml \
     --request-date 2026-03-09 --request-ref <uuid wniosku> --identity-confirmed
   ```

   Z opcją `--format json` dostaniesz ten sam plan w postaci dla programu.

Sama data oznacza koniec tego dnia. Jeśli raport powstał w dniu wniosku, podaj też godzinę, na przykład
`2026-03-09T10:15:00+01:00`.

Gdy brakuje daty, numeru wniosku albo potwierdzenia tożsamości, o każdym punkcie decyduje człowiek.
Raport z datą w przyszłości jest odrzucany: sprawdź zegar serwera.

Nie zapisuj pliku `osoba.txt` ani `raport.json` w katalogu dostępnym z internetu.

## Jak czytać plan

| Decyzja                | Znaczenie                                                                        |
| ---------------------- | -------------------------------------------------------------------------------- |
| kandydat do usunięcia  | dane powiązano z potwierdzonym kontem i nie widać przeszkód; człowiek potwierdza |
| kandydat do zachowania | zwykle jest powód, by zachować dane; człowiek potwierdza podstawę                |
| decyduje człowiek      | brakuje pewności: tylko e-mail, wspólny adres, brak liczby, trwa reklamacja      |
| poza zasięgiem raportu | raport tego nie widzi, na przykład danych nieznanego rozszerzenia                |
| nic nie znaleziono     | sprawdzono i liczba rekordów wynosi zero                                         |

Gdy powodów jest kilka, wygrywa najostrożniejszy. Plan nigdy nie zamyka wniosku.

**Dwa sklepy to dwa raporty i dwa plany.** Nie łącz ich, nawet gdy adres e-mail jest ten sam.

**Po usunięciu danych w WordPressie zrób nowy raport.** WooCommerce 11.3.2 może pominąć część zamówień,
gdy osoba ma ich więcej niż 10: [zgłoszenie #70568](https://github.com/woocommerce/woocommerce/issues/70568).

## Czego raport nie obejmuje

- danych rozszerzeń: wypisuje tylko nazwy zgłoszonych narzędzi i typów zamówień. Plan pokazuje nazwy
  złożone ze znanych słów, a resztę tylko liczy, bo nazwa może przypominać nazwisko lub telefon,
- osób z więcej niż 500 zamówieniami: zamiast niepełnej liczby zobaczysz „nie policzono”,
- zamówień gościa złożonych z dawnego adresu: zrób osobny raport dla tego adresu,
- zamówień zanonimizowanych wcześniej i zamówień ze statusem po wyłączonej wtyczce,
- opinii, dzienników, kopii zapasowych, powiadomień o dostępności i e-maili przy kuponach,
- kurierów, operatorów płatności, programów do faktur i newslettera,
- innych witryn w tej samej sieci WordPress.

Uruchomienie WP-CLI ładuje cały WordPress z innymi wtyczkami. Wtyczka Stonekeep niczego nie zapisuje, ale
nie może zagwarantować tego za inne wtyczki. Dlatego najpierw użyj kopii sklepu.

## Lista kontrolna na kopii sklepu

Użyj kopii z danymi testowymi i z wyłączoną wysyłką e-maili. Zapisz wersje WordPressa, WooCommerce i PHP.

Przed raportem:

- [ ] `php -l stonekeep-report.php` i `php -l uninstall.php` nie zgłaszają błędów. Użyj tej samej wersji PHP,
      na której działa sklep.
- [ ] Po włączeniu wtyczki strona i panel działają, a dziennik PHP nie ma nowych wpisów.
- [ ] Masz kopię bazy: `wp db export przed.sql`.

Liczby (porównaj z panelem):

- [ ] Klient z kontem, gość i klient z kontem oraz zamówieniem gościa.
- [ ] Dwa konta z tym samym adresem w zamówieniach: cudze zamówienie nie wchodzi do sumy.
- [ ] Zamówienie w realizacji, zakończone, częściowo zwrócone, w koszu i ze statusem dodanym przez wtyczkę.
- [ ] Zamówienie z notatką, z innym adresem dostawy i z dawnym adresem e-mail.
- [ ] Zapisane płatności: klient z jedną kartą, z dwiema i bez karty.
- [ ] Pliki do pobrania: uprawnienie z konta i uprawnienie z zamówienia gościa.
- [ ] Sesje: koszyk zalogowanego klienta daje 1, a po wygaśnięciu sesji 0.
- [ ] Analityka: wpis konta i osobny wpis gościa z tym samym adresem.
- [ ] Okres reklamacji: zamówienie zakończone dzień przed granicą okresu, w dniu granicy i dzień po niej.
- [ ] Limit: osoba z 500 zamówieniami ma liczby, a z 501 ma `null` i `too_many_records`.
- [ ] Zwroty: dwa zwroty do jednego zamówienia dają 2.
- [ ] Błąd bazy (w kopii zmień nazwę tabeli `woocommerce_payment_tokens`): `null` i `query_failed`, nigdy 0.
- [ ] Inny adres e-mail w danych do faktury na koncie: `otherEmailsOnAccount` ma wartość `true`.
- [ ] Sam adres bez numeru konta, gdy konto istnieje: grupa `account` pokazuje 1 i `account_not_confirmed`.
- [ ] Sieć WordPress: raporty dwóch witryn z `--url` mają różne liczby zamówień.
- [ ] Osoba bez żadnych danych: zera, a nie błąd.
- [ ] HPOS włączony, wyłączony i z synchronizacją: pole `storage` zgadza się z ustawieniami WooCommerce.

Bezpieczeństwo:

- [ ] W `raport.json` nie ma adresu e-mail, nazwiska, numeru zamówienia ani numeru konta.
- [ ] `raport.json` to sam JSON, bez ostrzeżeń PHP. `stonekeep shop plan` go przyjmuje.
- [ ] Po raporcie zrób `wp db export po.sql` i porównaj kopie. Zamówienia, użytkownicy, komentarze
      i ustawienia są bez zmian. Różnice w zadaniach w tle i danych tymczasowych wyjaśnij.
- [ ] Dziennik PHP i dziennik bazy nie zawierają adresu testowej osoby.
- [ ] Czas działania jest do przyjęcia przy liczbie zamówień podobnej do produkcji.

Dopóki któryś punkt nie przechodzi, nie używaj wtyczki w prawdziwym sklepie.

## Pełne usunięcie

1. Wyłącz i usuń wtyczkę: `wp plugin deactivate stonekeep-report`, potem `wp plugin delete stonekeep-report`.
2. Sprawdź, czy zniknął katalog `wp-content/plugins/stonekeep-report`.
3. Sprawdź, czy `wp help stonekeep` zgłasza nieznaną komendę.
4. Usuń z serwera `osoba.txt`, `raport.json` i kopie bazy zrobione do testów.
5. Raporty i plany na swoim komputerze trzymaj ze sprawą albo usuń zgodnie z zasadami firmy.

W bazie nie ma czego sprzątać: wtyczka nie zapisuje ustawień, tabel ani zadań.

Opis tabel, źródła i ograniczenia: [research/woocommerce/woocommerce-data.md](../../research/woocommerce/woocommerce-data.md).
