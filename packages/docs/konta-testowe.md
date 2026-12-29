# Konta testowe: PayU, Przelewy24, Fakturownia, BaseLinker

Ta strona jest dla osoby, która nie programuje. Prowadzi krok po kroku: jakie konto testowe otworzyć, gdzie znaleźć klucz, jakie jedno polecenie uruchomić i jak potem po sobie posprzątać.

Po co to wszystko: integracje Stonekeep powstały na podstawie dokumentacji dostawców i były testowane na atrapach. Sprawdzenie na koncie testowym pokazuje, czy prawdziwa usługa odpowiada tak, jak zakłada program.

## Zasady bezpieczeństwa

- Używaj tylko kont testowych. Nigdy nie wpisuj klucza z konta, na którym pracuje prawdziwy sklep. Program odrzuca adresy i konta, które nie wyglądają na testowe, ale nie każdą pomyłkę da się wykryć.
- Klucz wpisujesz w oknie terminala, gdy program o niego zapyta. Znaki nie są wtedy widoczne i to jest zamierzone.
- Program trzyma klucz tylko w pamięci, do końca sprawdzenia. Nie zapisuje go w pliku, nie pokazuje na ekranie i nie przekazuje innym programom.
- Nie wklejaj klucza do polecenia, do czatu ani do pliku.
- Po wklejeniu klucza wyczyść schowek systemu Windows: naciśnij klawisze Windows + V i wybierz „Wyczyść wszystko”.
- Program niczego nie zamyka i niczego nie unieważnia u dostawcy. Konto testowe i klucz usuwasz sam, w panelu usługi. Kroki są przy każdej usłudze niżej.

## Jak uruchomić sprawdzenie

1. Otwórz PowerShell w folderze projektu Stonekeep.
2. Wpisz polecenie podane przy usłudze, na przykład:

   ```
   node packages/connectors/scripts/sprawdz-konta.mjs payu
   ```

3. Przeczytaj, czego program potrzebuje, i wpisz to, o co pyta. Klucz możesz wkleić prawym przyciskiem myszy albo klawiszami Ctrl + V, a potem nacisnąć Enter.
4. Po kilku sekundach zobaczysz wynik po polsku: co potwierdzono, co wygląda inaczej, niż zakłada program, i co zostało niesprawdzone.

Jeśli pojawi się komunikat, że brakuje pliku w folderze `dist`, uruchom najpierw `pnpm --filter @stonekeep/connectors build` i powtórz polecenie.

Sprawdzenie możesz przerwać w każdej chwili klawiszami Ctrl + C. Jeśli przerwiesz przed końcem pytań, program niczego nie wywoła.

Wynik trafia też do pliku `stonekeep-contract-<usługa>.json` w folderze, w którym uruchomiono polecenie. W pliku nie ma klucza ani treści odpowiedzi usługi, są tylko nazwy założeń i słowa „zgodne”, „inaczej”, „niesprawdzone”. Ten plik możesz bezpiecznie przekazać dalej.

## PayU

**Stan na 27 grudnia 2026:** to sprawdzenie zostało już wykonane na publicznym punkcie testowym PayU, razem z częścią, w której działa sam program. Nie musisz otwierać konta, żeby je powtórzyć.

**Co otworzyć.** Stronę dokumentacji PayU o sandboksie: <https://developers.payu.com/europe/docs/testing/sandbox/>. W części o publicznym punkcie płatności (Public POS) PayU podaje dane testowe dla każdego, bez rejestracji. Weź wiersz dla złotego (PLN).

**Co mieć pod ręką.** Dwie wartości z tej strony: „OAuth protocol: client_id” i „OAuth protocol: client_secret”. Nie „Second key (MD5)”.

**Polecenie.**

```
node packages/connectors/scripts/sprawdz-konta.mjs payu
```

**Czas.** Około 2 minut.

**Własne konto w sandboksie (opcjonalnie).** Według tej samej strony do rejestracji wystarczy adres e-mail: <https://secure.snd.payu.com/cp/register>. Po kliknięciu linku z e-maila ustawiasz hasło i logujesz się do panelu sandboksu. Klucze punktu płatności są w panelu pod: Moje sklepy, Twój sklep, Punkty płatności, nazwa punktu, Klucze konfiguracji. Tej ścieżki nie udało się dziś potwierdzić w dokumentacji, więc nazwy zakładek mogą się nieco różnić.

**Pytanie o sam program.** Program zapyta, czy uruchomić w sandboksie także sam Stonekeep. Po odpowiedzi `tak` Stonekeep sam się zaloguje i przeczyta listę kart wymyślonego klienta, raz na próbę i raz naprawdę. Lista jest pusta, więc niczego nie usunie.

**Czego to sprawdzenie nie pokaże.** Usunięcia prawdziwego tokenu zapisanej karty. Do tego trzeba najpierw zapłacić kartą testową w przeglądarce i zapisać ją, a tego program nie robi.

**Sprzątanie.** Publiczny punkt testowy jest wspólny dla wszystkich i nie ma w nim niczego do zamknięcia. Dokumentacja PayU nie opisuje, jak usunąć własne konto w sandboksie ani jak wymienić jego klucze. Jeśli założysz własne konto i zechcesz je usunąć, napisz do pomocy PayU.

## Fakturownia

**Stan na 27 grudnia 2026:** na koncie próbnym sprawdzono klientów i faktury. Zgodnych było osiemnaście założeń, żadne się nie różniło, a wszystko, co program dodał, zostało usunięte. Faktury były fakturami proforma; zwykłej faktury VAT, wysyłki e-mailem i KSeF nie sprawdzano. **Nie zamykaj jeszcze tego konta.** Dotąd zapytania wysyłało sprawdzenie, a nie sam Stonekeep. Potrzebne jest jeszcze jedno uruchomienie, w którym na tym koncie działa sam program. Konto próbne działa 30 dni.

**Trzecie uruchomienie: sam program (wykonane 27 grudnia 2026, wynik negatywny).** Program nie znalazł wymyślonych klientów, którzy byli na koncie, więc niczego nie usunął ani nie wyczyścił. Wszystko, co dodało sprawdzenie, zostało usunięte. Przyczyna nie jest jeszcze znana, bo tamto uruchomienie nie zapisało, co odpowiedziała usługa.

**Czwarte uruchomienie: to samo polecenie jeszcze raz.** Program jest poprawiony, a sprawdzenie zapisuje teraz kształt odpowiedzi usługi (status, liczbę wierszy, nazwy pól, bez wartości) i każdą odpowiedź programu. Uruchom to samo polecenie z nową nazwą pliku, `--out fakturownia-lacznik-2.json`, i odpowiedz tak samo jak poprzednio. Nie zamykaj konta przed tym uruchomieniem.

**Jak wyglądało trzecie uruchomienie.**

```
node packages/connectors/scripts/sprawdz-konta.mjs fakturownia --out fakturownia-lacznik.json
```

Odpowiedzi na pytania, po kolei:

1. Nazwa konta: ta sama co poprzednio, na przykład `stonekeep-test`.
2. Kod autoryzacyjny API: wklej go i naciśnij Enter. Wpisywanych znaków nie widać.
3. „Czy sprawdzić też faktury?”: `nie`. Ta część jest już sprawdzona.
4. „Czy uruchomić na tym koncie także sam program?”: `tak`.

- Sprawdzenie doda pięciu wymyślonych klientów i dwie wymyślone faktury proforma. Potem Stonekeep sam, tak jak przy prawdziwym żądaniu, wyszuka tych klientów, zrobi kopię ich danych, usunie kartę klienta bez faktur i wyczyści dane kontaktowe na karcie klienta z fakturą.
- Po każdym kroku sprawdzenie samo czyta konto i porównuje, czy stało się to, co program twierdzi.
- Faktur Stonekeep nie zmienia ani nie usuwa. Usuwa je dopiero sprzątanie na końcu sprawdzenia, razem z klientami. Niczego nie wysyła e-mailem i nie wywołuje niczego, co dotyczy KSeF.
- Działa tylko na koncie, na którym nie ma żadnej faktury. Jeśli coś przerwie sprawdzenie, uruchom je jeszcze raz.
- W wyniku zobaczysz część „Sam program na tym koncie”: co zrobił na wymyślonych wpisach, co zrobił inaczej, niż powinien, i czego nie uruchomił. Przekaż plik `fakturownia-lacznik.json` autorom. Dopiero na jego podstawie w dokumentacji może się pojawić, że program sprawdzono na prawdziwym koncie.
- Konto możesz zamknąć, gdy w tym wyniku nie ma żadnej pozycji „inaczej” i żadnej uwagi, że coś zostało.

**Drugie uruchomienie: faktury (wykonane 27 grudnia 2026).** To samo polecenie, a na pytanie „Czy sprawdzić też faktury?” odpowiedź `tak`.

- Program doda dwóch wymyślonych klientów i dwie wymyślone faktury proforma, przeczyta je tak, jak robi to Stonekeep, i wszystko usunie.
- Wybraliśmy proformę, bo według dokumentacji Fakturowni proforma nie jest wysyłana do KSeF. Program niczego nie wysyła e-mailem i nie wywołuje niczego, co dotyczy KSeF. Adresy wymyślonych nabywców są w domenie, która nie istnieje.
- Działa tylko na koncie, na którym nie ma żadnej faktury. Jeśli wystawiłeś na tym koncie fakturę na próbę, usuń ją najpierw w panelu.
- Jeśli coś przerwie sprawdzenie, uruchom je jeszcze raz. Program rozpozna swoje rekordy po nazwie „Contract Check” i je usunie. Gdyby czegoś nie dało się usunąć, wynik poda dokładnie, co zostało i w której zakładce tego szukać.
- Zostaje niesprawdzone: zwykła faktura VAT, wysyłka e-mailem i KSeF.

**Pierwsze uruchomienie, jeśli zaczynasz od zera.** Otwórz <https://fakturownia.pl> i przycisk „Wypróbuj za darmo”. Fakturownia nie ma osobnego środowiska testowego, więc zakładasz nowe, puste konto.

**Warunki według stron Fakturowni.** Okres testowy trwa 30 dni i daje dostęp do wszystkich funkcji. Po jego zakończeniu nic nie jest pobierane automatycznie: można wybrać plan płatny albo darmowy plan Micro, w którym API jest dostępne. Strony, które przeczytaliśmy, nie mówią, czy przy rejestracji trzeba podać kartę albo dane firmy.

**Co kliknąć.**

1. Przy rejestracji wybierz nazwę konta ze słowem `test` po myślniku, na przykład `stonekeep-test`. Adres konta będzie wtedy wyglądał tak: `stonekeep-test.fakturownia.pl`. Bez tego słowa program odmówi sprawdzenia.
2. Nie wystawiaj żadnej faktury. Na koncie z fakturą program tylko sprawdzi logowanie i niczego nie zapisze.
3. Otwórz: Ustawienia, Ustawienia konta, Integracja, Kod autoryzacyjny API. Skopiuj kod.

**Co mieć pod ręką.** Nazwę konta (część adresu przed `.fakturownia.pl`) i kod autoryzacyjny API.

**Polecenie.**

```
node packages/connectors/scripts/sprawdz-konta.mjs fakturownia
```

**Co program zrobi.** Doda jednego wymyślonego klienta o nazwie „Contract Check”, wyszuka go, zmieni, usunie i sprawdzi, że zniknął. Jeśli wynik powie, że rekord testowy mógł zostać, usuń tego klienta ręcznie w zakładce Klienci. Na pytania o faktury i o sam program możesz odpowiedzieć `nie` albo `tak`; po odpowiedzi `tak` program wykona też kroki opisane wyżej.

**Czas.** Około 10 minut razem z rejestracją (nasz szacunek, nie obietnica dostawcy).

**Sprzątanie.** Dopiero po trzecim uruchomieniu, w którym działa sam program. Otwórz: Ustawienia, Ustawienia konta, Twoje konto. Konto może usunąć tylko właściciel. Fakturownia wysyła e-mail z linkiem potwierdzającym, który działa 2 godziny. Przez 7 dni konto można jeszcze przywrócić, potem jest usuwane na stałe razem z dokumentami. Strony Fakturowni, które przeczytaliśmy, nie opisują osobnego unieważnienia kodu API, dlatego po testach usuń całe konto.

## BaseLinker (Base.com)

**Co otworzyć.** <https://base.com/pl-PL/rejestracja/>. BaseLinker pisze wprost, że nie udostępnia środowisk testowych, i radzi założyć nowe konto z okresem testowym.

**Warunki według stron Base.com.** Nowe konto dostaje automatycznie 14 dni bezpłatnego okresu testowego, bez opłat i zobowiązań. Można założyć drugie konto na te same dane firmy i ten sam NIP, ale z innym adresem e-mail. Strony, które przeczytaliśmy, nie mówią, czy przy rejestracji trzeba podać kartę.

**Co kliknąć.**

1. Załóż nowe konto na adres e-mail, którego nie używasz w BaseLinkerze.
2. Nie podłączaj do niego sklepu, Allegro ani żadnej innej integracji. Konto ma zostać puste.
3. Otwórz: Konto i inne, Moje konto, API. Wygeneruj token i skopiuj go.

**Co mieć pod ręką.** Token API tego nowego konta. Uwaga: token BaseLinkera otwiera całe konto, także zapis. Dlatego nigdy nie używaj tokenu z konta, na którym pracuje sklep.

**Polecenie.**

```
node packages/connectors/scripts/sprawdz-konta.mjs baselinker
```

Program zapyta też, czy to na pewno konto testowe. Wpisz wtedy słowo `test`. BaseLinker nie ma metody, która mówi, czyje jest konto, więc to potwierdzenie należy do Ciebie.

**Co program zrobi.** Trzy odczyty: listę źródeł zamówień i dwa wyszukania wymyślonego adresu e-mail. Niczego nie tworzy i niczego nie zmienia.

**Pytanie o sam program.** Na pytanie „Czy uruchomić na tym koncie także sam program?” odpowiedz `tak`. Wtedy Stonekeep sam wyszuka zamówienia wymyślonego adresu i zrobi kopię danych, tymi samymi trzema metodami odczytu. Na pustym koncie niczego nie znajdzie, więc ten wynik pokaże tylko, że program łączy się z prawdziwą usługą i poprawnie mówi „nie znaleziono”. Dodaj do polecenia `--out baselinker-lacznik.json` i przekaż ten plik autorom.

**Czas.** Około 10 minut razem z rejestracją (nasz szacunek).

**Sprzątanie.** W dziale Moje konto użyj opcji „Usuń konto”. Według pomocy Base.com usuwa ona wszystkie dane i konfigurację konta i nie da się tego cofnąć. Token możesz wcześniej usunąć w tej samej zakładce API, w której go wygenerowałeś. Tego ostatniego kroku nie udało się dziś potwierdzić w dokumentacji.

## Przelewy24

To konto jest najtrudniejsze do zdobycia, a sprawdzenie daje najmniej: potwierdza tylko logowanie, bo program niczego więcej do Przelewy24 nie wysyła. Zostaw je na koniec.

**Warunki według pomocy Przelewy24.** Żeby dostać sandbox, trzeba najpierw zarejestrować się w Przelewy24 i zaakceptować umowę. To zwykła rejestracja sprzedawcy: <https://www.przelewy24.pl/en/help-center/api-technical-support/how-do-i-set-up-the-sandbox-environment>. Nie udało się potwierdzić, jakich dokumentów wymaga rejestracja ani czy wiąże się z opłatą aktywacyjną: strona z cennikiem podaje sprzeczne informacje. Jeśli nie masz konta w Przelewy24, zapytaj ich pomoc przez formularz, czy dadzą dostęp do sandboksu bez umowy.

**Co kliknąć.**

1. Zaloguj się do panelu transakcyjnego: <https://panel.przelewy24.pl>.
2. W zakładce „Moje dane” wybierz konto w sandboksie.
3. Poczekaj na osobny e-mail z danymi logowania do sandboksu.
4. Zaloguj się do panelu sandboksu: <https://sandbox.przelewy24.pl/panel/>.
5. W zakładce „Moje dane” znajdź numer punktu (posId) i „klucz do raportów”. To inne pole niż „klucz CRC”. Dokładnego miejsca tego pola nie udało się dziś potwierdzić, bo strona dokumentacji technicznej Przelewy24 nie dała się odczytać.

**Co mieć pod ręką.** Numer punktu (same cyfry) i klucz do raportów, oba z sandboksu.

**Polecenie.**

```
node packages/connectors/scripts/sprawdz-konta.mjs przelewy24
```

**Czas.** Samo sprawdzenie trwa 2 minuty. Czas oczekiwania na dostęp do sandboksu zależy od Przelewy24.

**Sprzątanie.** Dokumentacja nie opisuje, jak zamknąć konto w sandboksie ani jak wymienić klucz do raportów. Zapytaj o to pomoc Przelewy24.

## Co oznacza wynik

- **Potwierdzono.** Prawdziwa usługa odpowiedziała tak, jak zakłada program.
- **Inaczej, niż zakłada program.** Usługa odpowiedziała inaczej. To nie jest awaria po Twojej stronie. Przekaż plik z wynikiem autorom: trzeba poprawić program.
- **Niesprawdzone.** Tych założeń sprawdzenie nie dotknęło. Nadal opierają się tylko na dokumentacji dostawcy.
- **Niczego nie sprawdzono.** Program niczego nie wywołał albo usługa odrzuciła klucz. To nigdy nie jest wynik pozytywny.
- **Sam program na tym koncie.** Ta część pojawia się po odpowiedzi `tak` na pytanie o sam program. Tu zapytania wysyłał Stonekeep, a sprawdzenie tylko patrzyło, co się stało. „Zrobił na wymyślonych wpisach” znaczy, że był wpis i program zrobił z nim to, co powinien. „Niczego nie znalazł, bo nie było czego szukać” znaczy tylko tyle, że program połączył się z usługą i nie zmyślił wyniku.

## Źródła

Strony dostawców przeczytane 27 grudnia 2026:

- PayU, sandbox: <https://developers.payu.com/europe/docs/testing/sandbox/>
- Fakturownia, cennik: <https://fakturownia.pl/cennik>
- Fakturownia, kontakt i pytania o konto: <https://fakturownia.pl/kontakt>
- Fakturownia, opis API: <https://github.com/fakturownia/API/blob/master/README.md>
- Base.com, rejestracja i okres testowy: <https://base.com/en-EN/help/knowledgebase/registration-and-trial-period/>
- Base.com, abonament: <https://base.com/pl-PL/pomoc/wiedza/abonament/>
- Base.com, rezygnacja: <https://base.com/pl-PL/pomoc/wiedza/rezygnacja/>
- BaseLinker, opis API: <https://api.baselinker.com/>
- Przelewy24, sandbox: <https://www.przelewy24.pl/en/help-center/api-technical-support/how-do-i-set-up-the-sandbox-environment>
- Przelewy24, rozpoczęcie współpracy: <https://www.przelewy24.pl/en/start-cooperation>
