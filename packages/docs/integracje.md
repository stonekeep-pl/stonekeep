# Integracje: co Stonekeep robi w usługach zewnętrznych

Ta strona opisuje, co dokładnie Stonekeep potrafi zrobić w każdej obsługiwanej usłudze (Stripe, Auth0,
PayU, Przelewy24, Mailchimp, GetResponse, Fakturownia). Tabela poniżej jest generowana z deklaracji w kodzie, więc nie obiecuje
więcej, niż kod deklaruje. Nie edytuj jej ręcznie: zmień deklarację i uruchom skrypt
`packages/connectors/scripts/write-capability-table.mjs` (z opcją `--check` sprawdza, czy tabela jest aktualna).

## Jak czytać tabelę

Dla każdego rodzaju danych i każdej operacji tabela podaje jedno z pięciu określeń:

- **Automatycznie**: Stonekeep wykonuje ten krok sam.
- **Ręcznie**: Stonekeep wskazuje krok, a robi go człowiek.
- **API dostawcy na to pozwala, Stonekeep jeszcze nie**: dokumentacja dostawcy opisuje taką możliwość, ale to repozytorium jej nie wywołuje.
- **Dostawca nie opisuje takiej możliwości**: w sprawdzonej dokumentacji nie ma takiej operacji.
- **Nie wiadomo**: nic o tym nie zadeklarowano. To nie znaczy, że się nie da.

Przy kroku automatycznym podajemy też, na czym sprawdzono implementację. Wpis „tylko na atrapie API”
oznacza test na lokalnej atrapie: pokazuje, jak reaguje kod Stonekeep na zaplanowane odpowiedzi, a nie jak
zachowuje się prawdziwy dostawca. Dopiero sprawdzenie na środowisku testowym lub produkcyjnym dostawcy
mówi coś o jego rzeczywistym działaniu.

Wypisanie z wiadomości i usunięcie danych to dwie osobne kolumny. Wypisanie zatrzymuje wysyłkę, ale
rekord osoby zostaje u dostawcy.

## Czego tabela nie rozstrzyga

Stonekeep nie decyduje, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy
to od umowy i konkretnej usługi, a ocena należy do osoby odpowiedzialnej za ochronę danych w Twojej
organizacji. Tabela nie zastępuje też przeglądu umów ani okresów przechowywania, które dostawca stosuje
z własnych obowiązków prawnych.

## Jeden wniosek: sklep, newsletter, faktury, płatności

Wszystkie usługi z `saas:` idą w jednej sprawie: jeden plan, jeden raport, jedna ocena „czy wniosek można zamknąć”.

```bash
stonekeep export --subject-env ID --with-providers -o kopia.zip     # dane z bazy i z usług
stonekeep delete --subject-env ID --json                            # plan, nic się nie zmienia
stonekeep delete --subject-env ID --apply --plan <kod> --database <nazwa> --services stripe,payu -o raport.json
```

`--with-providers` zapisuje obok archiwum plik `kopia-uslugi.json`. Dziś dane oddają łączniki GetResponse,
Fakturownia i BaseLinker oraz wszystkie 16 usług opisanych deklaratywnie (od Brevo po Zendesk w tabeli niżej), a także usługi własne. Przy pozostałych (Stripe, Auth0, Mailchimp, PayU, Przelewy24) polecenie mówi, że trzeba je pobrać z panelu. Gdy nie wiadomo, czyj jest wpis, nie
trafia on do kopii. Jeśli choć jednej usługi nie odczytano w całości, cała kopia jest niepełna: polecenie kończy się kodem 4,
a pole `complete` ma wartość `false`. Tak jest też, gdy czegoś nie umie oddać sam łącznik (np. plików PDF faktur
albo list GetResponse, których nie ma w konfiguracji) albo gdy
w konfiguracji jest PayU lub Przelewy24. Pole `complete` w archiwum ZIP mówi tylko o bazie.

### Gdy jedna usługa zawiedzie

Baza i usługi, które odpowiedziały, są gotowe, polecenie kończy się kodem 3, a raport podaje kod dokończenia.
Powtórz polecenie z `--finish-earlier-erasure <kod>` i identyfikatorami osoby (`--saas-identity-env`). Każdy łącznik
najpierw szuka, więc to, co już zniknęło, nie jest usuwane drugi raz.

### Kroki, które robi człowiek

PayU nie usuwa tokenów BLIK przez API, a Przelewy24 nie ma w API usuwania w ogóle. Takie kroki są w tej samej sprawie:

```bash
stonekeep request-status raport.json                                # co zrobić, krok po kroku
stonekeep request-status raport.json --decisions decyzje.yaml \
  --assign-to "kierownik sklepu" --received 2026-12-10              # kto i do kiedy
stonekeep request-status raport.json --decisions decyzje.yaml \
  --confirm przelewy24:transaction --role "kierownik sklepu" --evidence "zgłoszenie P24/14"
```

- Termin wynika z dnia wpływu wniosku (miesiąc, ostatni dzień roboczy). Dzień wpływu zapisuje się raz dla całej sprawy.
  Inny termin kroku podasz w `--due`.
- Termin dłuższy niż miesiąc wymaga powodu i zawiadomienia osoby w ciągu tego miesiąca, najwyżej o dwa miesiące
  (art. 12 ust. 3 RODO): dodaj `--reason "dlaczego" --told-on 2026-12-28`.
- Gdy miesiąc już minął, niczego nie da się przedłużyć. Odpowiedz bez zbędnej zwłoki. Dzień w `--due` jest wtedy tylko
  ustaleniem wewnętrznym, najwyżej 30 dni naprzód.
- Plik decyzji nie jest chroniony przed zmianą. Program sprawdza te zasady także przy odczycie i wymienia terminy, które
  się nie zgadzają, oraz pola, których nie zna. Każdy termin liczy się od dnia wpływu z tego pliku, dlatego stoi on przy
  każdym terminie: porównaj go z samym wnioskiem.
- `--step system:zasób` przydziela jeden krok innej osobie.
- Wpisuj role i numery spraw, nie nazwiska. Adres e-mail lub długi numer zostanie odrzucony.
- Przydzielenie niczego nie zamyka. Dopóki brakuje choć jednego potwierdzenia, polecenie kończy się kodem 4.
- Potwierdzenie dotyczy jednego raportu. Po kolejnym przebiegu zapisz je dla nowego raportu.

Cały przebieg na zmyślonych danych i lokalnych atrapach: `node examples/sklep-wisla/dostawcy/scenariusz.mjs`.

### Miejsca, do których program nie zagląda

Każdy łącznik wymienia w każdym wyniku wszystkie miejsca ze swojej tabeli: na próbę, naprawdę, dla osoby
nieznanej i wtedy, gdy brakuje identyfikatora. Wniosek nie wygląda więc na zamknięty tylko dlatego, że o jakimś
miejscu nikt nie wspomniał.

- Miejsce, którego program nie umie sprawdzić (np. dziennik zdarzeń Auth0, archiwum i raporty kampanii Mailchimp,
  aktywność kontaktu i dane sklepu w GetResponse, faktury kosztowe w Fakturowni), stoi w raporcie jako „do
  sprawdzenia” razem z krokami dla człowieka. Zamyka je potwierdzenie osoby, która tam zajrzała, albo jedno
  zatwierdzenie w `retentionApprovals`, jeśli sklep z tego miejsca nie korzysta.
- „Nie znaleziono” program mówi tylko po odczycie, którego pusta odpowiedź tego dowodzi. Po wyszukiwaniu, które
  mogło kogoś pominąć, mówi „nie wiadomo”.
- Kroki, które brzmią tak samo dla kilku miejsc jednej usługi, `request-status` pokazuje w jednej linii
  z nazwami tych miejsc. Zatwierdzenie i potwierdzenie nadal dotyczą każdego miejsca osobno.
- Raport z wykonania zapisany starszą wersją nie wymienia nowych miejsc. Program mówi wtedy, że ocena nie
  wynika z raportu, i każe zrobić ją jeszcze raz (`stonekeep request-status raport.json --json`). Nowa ocena
  pokaże te miejsca jako „brak w raporcie”: uruchom dla tej osoby usuwanie jeszcze raz albo sprawdź je ręcznie.

## Dlaczego GetResponse i Fakturownia

Wybór z 19 grudnia 2026, po jednej usłudze na kategorię. Inne dodamy, gdy poprosi o nie klient.

**Newsletter: GetResponse.** Polska spółka z Gdańska. Publikuje pełny opis API w formacie OpenAPI z kodami błędów
i limitami (30 000 zapytań na 10 minut, 80 na sekundę). Szukanie po dokładnym adresie obejmuje wszystkie listy,
a odczyt po usunięciu ma opisaną odpowiedź „nie ma”, więc wynik da się potwierdzić. Słabsza strona: usunięty
kontakt zostaje u GetResponse jeszcze do 60 dni. Następny kandydat to MailerLite: opisuje osobne polecenie
`forget`, które usuwa dane w 30 dni.

**Faktury: Fakturownia.** Ma otwartą dokumentację na GitHubie, z wyszukiwaniem klienta po e-mailu, NIP i numerze ze
sklepu, listą faktur jednego klienta i stronicowaniem. Dokumentacja inFaktu była w dniu wyboru za blokadą
przeciw robotom, a wFirma wymaga osobnych zakresów dostępu. Słabsza strona: nie opisano limitów, kodów błędów ani tego, co usunięcie
karty klienta robi z jego fakturami. Dlatego karty z fakturami nie usuwamy.

### Faktury zostają

Faktury poza KSeF podatnik przechowuje do upływu terminu przedawnienia zobowiązania podatkowego (art. 112 i 112a ustawy
o VAT). Faktury przesłane do KSeF są tam przechowywane przez 10 lat, licząc od końca roku wystawienia, i art. 112 oraz
112a się do nich nie stosuje (art. 112aa; Dz.U. 2026 poz. 1263, odczyt 20.12.2026). Kto prowadzi księgi rachunkowe,
sprawdza też art. 74 ustawy o rachunkowości. Stonekeep żadnej faktury nie zmienia, nie
anuluje i nie usuwa. Pokazuje je, dołącza do kopii danych i porównuje przed zmianą karty i po niej. Z karty klienta
z fakturami znikają tylko dane kontaktowe: e-mail, telefony, strona, notatka, osoba kontaktowa, adres
do korespondencji i rachunek. Jak długo zostaje reszta i na jakiej podstawie, zatwierdza osoba odpowiedzialna w `retentionApprovals`.

## Stan integracji: co program robi i jak to sprawdzono

<!-- generated:integration-state:start -->
Żadnej integracji nie sprawdzono dotąd na prawdziwym koncie dostawcy. „Dokumentacja” znaczy: założenia programu porównano z publiczną dokumentacją dostawcy w podanym dniu. „Atrapa” znaczy: testy rozmawiają z programem, który udaje usługę i odpowiada tak, jak opisuje dokumentacja. Krok ręczny zostawia wniosek otwarty, dopóki człowiek go nie potwierdzi.

| Usługa | Znajduje | Eksportuje | Usuwa | Krok ręczny dla człowieka | Jak to sprawdzono |
| --- | --- | --- | --- | --- | --- |
| Auth0 | Profil użytkownika; Inne konta z tym samym adresem e-mail | Nic | Profil użytkownika (Usuwa profil bez cofnięcia, także w trybie czyszczenia danych (anonymize).) | Dzienniki zdarzeń (logi); Sesje i tokeny odświeżania; Członkostwo w organizacjach | dokumentacja dostawcy: czytana 2026-12-15 do 2026-12-26 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 1, nieopisanych 6, nieodczytanych 1); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| BaseLinker | Zamówienia z adresem e-mail tej osoby; Inne zamówienia z tym samym adresem e-mail | Zamówienia z adresem e-mail tej osoby | Nic | Zamówienia z adresem e-mail tej osoby; Zamówienia, których wyszukiwanie mogło nie zwrócić (archiwalne, niepotwierdzone, bardzo stare); Zwroty, faktury, paragony i karta klienta w CRM | dokumentacja dostawcy: czytana 2026-12-26 (założenia programu: potwierdzonych 13, sprzecznych i poprawionych 0, nieopisanych 10, nieodczytanych 1); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Brevo | Kontakt w Brevo; Inne wpisy z tym samym adresem (kontakt) | Kontakt w Brevo | Nic | Kontakt w Brevo; Logi i treść wiadomości transakcyjnych do tej osoby; Adres na liście zablokowanych i w statystykach kampanii | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 0, nieopisanych 6, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Fakturownia | Karta klienta; Dane kontaktowe na karcie klienta z fakturami; Inne karty z tym samym adresem e-mail; Faktury i inne dokumenty klienta | Karta klienta; Faktury i inne dokumenty klienta | Karta klienta (Tylko gdy klient nie ma żadnej faktury. Dokumentacja nie mówi, co usunięcie karty robi z fakturami, dlatego karta z fakturami zostaje.); Dane kontaktowe na karcie klienta z fakturami (Czyści e-mail, telefony, notatkę, osobę kontaktową, adres do korespondencji i rachunek. Nazwa, adres i NIP zostają.) | Faktury bez karty tej osoby; Wydatki i dokumenty magazynowe | dokumentacja dostawcy: czytana 2026-12-19 do 2026-12-27 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 0, nieopisanych 8, nieodczytanych 1); atrapa (program udający usługę): tak; prawdziwe konto: sam program dotąd nie, a same założenia sprawdzono 2026-12-27 na koncie próbnym Fakturowni (klienci i faktury proforma: wyszukanie, zmiana i usunięcie karty, lista faktur klienta, faktura po wyczyszczeniu i po usunięciu karty, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem) |
| Freshdesk | Kontakt w Freshdesk; Inne wpisy z tym samym adresem (kontakt) | Kontakt w Freshdesk | Nic | Kontakt w Freshdesk; Kontakty zablokowane i wcześniej usunięte (do przywrócenia) | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 9, sprzecznych i poprawionych 0, nieopisanych 5, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| GetResponse | Kontakt na wybranych listach; Inne kontakty z tym samym adresem na listach z konfiguracji | Kontakt na wybranych listach | Kontakt na wybranych listach (Usuwa kontakt z wybranych list. Kopia zostaje na liście nieaktywnych do 60 dni.) | Ten sam adres na listach spoza konfiguracji; Ślad po usuniętych kontaktach (lista nieaktywnych); Otwarcia, kliknięcia i zgody kontaktu; Dane sklepu podłączonego do GetResponse (koszyki, zamówienia) | dokumentacja dostawcy: czytana 2026-12-26 (założenia programu: potwierdzonych 10, sprzecznych i poprawionych 2, nieopisanych 5, nieodczytanych 2); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| HubSpot | Kontakt w HubSpot; Inne wpisy z tym samym adresem (kontakt) | Kontakt w HubSpot | Nic | Kontakt w HubSpot; Kosz HubSpot; Transakcje, zgłoszenia, notatki, wiadomości i połączenia powiązane z kontaktem | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 0, nieopisanych 4, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| IdoSell | Klient sklepu IdoSell; Inne wpisy z tym samym adresem (konto klienta) | Klient sklepu IdoSell | Nic | Klient sklepu IdoSell; Zamówienia i dokumenty sprzedaży; Newsletter e-mail i SMS | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| InPost (ShipX) | Przesyłka InPost z danymi odbiorcy; Inne wpisy z tym samym adresem (przesyłka) | Przesyłka InPost z danymi odbiorcy | Nic | Przesyłka InPost z danymi odbiorcy; Przesyłki, w których jest tylko numer telefonu odbiorcy | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 7, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Intercom | Kontakt w Intercom; Inne wpisy z tym samym adresem (kontakt) | Kontakt w Intercom | Nic | Kontakt w Intercom; Rozmowy i zgłoszenia tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Klaviyo | Profil w Klaviyo; Inne wpisy z tym samym adresem (profil) | Profil w Klaviyo | Nic | Profil w Klaviyo; Zdarzenia tej osoby w Klaviyo | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 9, sprzecznych i poprawionych 0, nieopisanych 4, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Livespace | Osoba w Livespace; Inne wpisy z tym samym adresem (wpis osoby) | Osoba w Livespace | Nic | Osoba w Livespace; Kosz Livespace; Notatki, wiadomości e-mail, połączenia i szanse sprzedaży tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Mailchimp | Subskrybent w wybranych odbiorcach (audience); Inne listy odbiorców | Nic | Subskrybent w wybranych odbiorcach (audience) (Trwałe usunięcie (delete-permanent): kasuje dane osobowe i blokuje ponowny import. Archiwizacja to co innego.) | Zarchiwizowane kontakty; Raporty kampanii; Klienci i zamówienia (e-commerce) | dokumentacja dostawcy: czytana 2026-12-15 do 2026-12-26 (założenia programu: potwierdzonych 14, sprzecznych i poprawionych 1, nieopisanych 4, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| MailerLite | Subskrybent w MailerLite; Inne wpisy z tym samym adresem (subskrybent) | Subskrybent w MailerLite | Nic | Subskrybent w MailerLite; Dane subskrybenta do czasu, aż MailerLite je skasuje (do 30 dni) | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 7, sprzecznych i poprawionych 0, nieopisanych 5, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| PayU | Zapisane karty (tokeny kartowe); Zapisane tokeny BLIK; Zapisane tokeny bankowe (PEX); Inne listy tokenów w odpowiedzi PayU, których dokumentacja nie opisuje | Nic | Zapisane karty (tokeny kartowe) (Usuwa token karty. Odpowiedź 404 nie jest uznawana za potwierdzenie.) | Zapisane tokeny BLIK; Zapisane tokeny bankowe (PEX) | dokumentacja dostawcy: czytana 2026-12-26 do 2026-12-27 (założenia programu: potwierdzonych 10, sprzecznych i poprawionych 1, nieopisanych 4, nieodczytanych 1); atrapa (program udający usługę): tak; prawdziwe konto: sam program działał 2026-12-27 w sandboksie PayU (operacje, które nie miały czego znaleźć: 2, bez zapisanej karty, więc bez usunięcia tokenu), a założenia sprawdzono 2026-12-27 na publicznym sandboksie PayU (logowanie, pusta lista kart wymyślonego klienta i odmowa usunięcia cudzego tokenu, bez usunięcia prawdziwego tokenu karty) |
| Pipedrive | Osoba kontaktowa w Pipedrive; Inne wpisy z tym samym adresem (wpis osoby) | Osoba kontaktowa w Pipedrive | Nic | Osoba kontaktowa w Pipedrive; Szanse sprzedaży, aktywności, notatki, poczta i pliki tej osoby; Wpis osoby do czasu trwałego usunięcia (30 dni) | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 9, sprzecznych i poprawionych 0, nieopisanych 6, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Przelewy24 | Nic | Nic | Nic | Transakcje; Aliasy BLIK | dokumentacja dostawcy: czytana 2026-12-26 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 1, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| SendGrid | Kontakt w SendGrid (Marketing Campaigns); Inne wpisy z tym samym adresem (kontakt) | Kontakt w SendGrid (Marketing Campaigns) | Nic | Kontakt w SendGrid (Marketing Campaigns); Adres na listach wypisanych, odbić, blokad i zgłoszeń spamu; Historia wysłanych wiadomości i zdarzeń tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 11, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Shopify | Klient w Shopify; Inne wpisy z tym samym adresem (klient) | Klient w Shopify | Nic | Klient w Shopify; Zamówienia tej osoby w Shopify | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 10, sprzecznych i poprawionych 0, nieopisanych 5, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| SMSAPI | Kontakt w bazie SMSAPI; Inne wpisy z tym samym numerem (kontakt) | Kontakt w bazie SMSAPI | Nic | Kontakt w bazie SMSAPI; Kosz kontaktów; Historia wiadomości wysłanych na ten numer i raporty; Czarna lista i lista wypisanych | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 5, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Stripe | Klient (obiekt Customer); Inni klienci z tym samym adresem e-mail; Zapisane metody płatności; Numery podatkowe klienta; Faktury; Subskrypcje; Płatności i obciążenia przypisane do klienta; Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources) | Nic | Klient (obiekt Customer) (Stonekeep nie usuwa klienta: czyści imię i nazwę, e-mail, telefon, opis, adresy i metadane. Obiekt klienta zostaje w Stripe.); Numery podatkowe klienta | Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources); Płatności gości (bez obiektu Customer) | dokumentacja dostawcy: czytana 2026-12-15 do 2026-12-27 (założenia programu: potwierdzonych 22, sprzecznych i poprawionych 1, nieopisanych 3, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| User.com | Profil osoby w User.com; Inne wpisy z tym samym adresem (profil osoby) | Profil osoby w User.com | Nic | Profil osoby w User.com; Rozmowy, zgłoszenia, szanse sprzedaży i notatki tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 2, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| WooCommerce | Konto klienta w WooCommerce; Inne wpisy z tym samym adresem (konto klienta) | Konto klienta w WooCommerce | Nic | Konto klienta w WooCommerce; Zamówienia z danymi do faktury i dostawy, także gości; Opinie o produktach podpisane adresem tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 9, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
| Zendesk | Użytkownik w Zendesk; Inne wpisy z tym samym adresem (użytkownik) | Użytkownik w Zendesk | Nic | Użytkownik w Zendesk; Lista usuniętych użytkowników Zendesk; Zgłoszenia i komentarze tej osoby | dokumentacja dostawcy: czytana 2026-12-27 (założenia programu: potwierdzonych 8, sprzecznych i poprawionych 0, nieopisanych 5, nieodczytanych 0); atrapa (program udający usługę): tak; prawdziwe konto: dotąd nie |
<!-- generated:integration-state:end -->

Pełną listę założeń, które program przyjmuje o każdej usłudze, razem ze stroną dokumentacji i wynikiem porównania, zawiera plik `packages/connectors/src/assumptions.ts`. Jak sprawdzić integrację na własnym koncie testowym, opisuje rozdział „Sprawdzenie na koncie testowym” niżej.

## Usługi opisane danymi

**Jak czytać liczby założeń w tabeli.** „Potwierdzonych” znaczy: autor łącznika przeczytał stronę dokumentacji dostawcy w podanym dniu i uznał, że mówi to samo co program. To jedno czytanie, nie próba na prawdziwym koncie. Drugi, niezależny czytelnik porównał dziesięć opisów ze stronami dostawców i nie znalazł różnicy, która psułaby wyszukiwanie, ale dwóch założeń nie potwierdził: postaci adresów e-mail w odpowiedzi Livespace (`email_shape`) i listy pól klienta w odpowiedzi WooCommerce (`find_by_email`). Zostają w liczbie „potwierdzonych” tylko według pierwszego czytania; dopóki nie sprawdzi ich próba na koncie, traktuj je jak nieopisane.

**Adres usługi.** Wpis w pliku projektu może wskazać tylko własny adres dostawcy albo ten komputer. Sklep na własnej domenie (WooCommerce, a także IdoSell i Livespace poza domenami `idosell.com` i `livespace.io`) trzeba wymienić poza projektem, w zmiennej `STONEKEEP_TRUSTED_HOSTS`, na przykład `STONEKEEP_TRUSTED_HOSTS=sklep.example.pl`. Inaczej sklonowany projekt mógłby wysłać klucz tego komputera na cudzy serwer.

**Kiedy pada „nie znaleziono”.** Tylko po odpowiedzi dokładnie w udokumentowanej postaci pustego wyniku, i nigdy nie znaczy to „nie ma”. Odpowiedź 404 bez udokumentowanej treści, wpis bez czytelnego adresu (na przykład zamaskowany), błąd wewnątrz odpowiedzi 200 albo liczba wyników inna niż liczba odczytanych wpisów (HubSpot `total`, IdoSell `resultsNumberAll`, InPost `count`) kończą się jako „nie wiadomo, sprawdź ręcznie”. MailerLite nie dokumentuje treści odpowiedzi 404, więc kopia danych po takiej odpowiedzi nie jest uznawana za pustą. Liczby `size` w SMSAPI, `total_count` w Intercom i `count` w Zendesk dokumentacja nie objaśnia jednoznacznie (czytane 2026-12-27), więc Stonekeep ich nie porównuje.

Brevo, MailerLite, Freshdesk, Pipedrive, WooCommerce, IdoSell, SMSAPI, InPost (ShipX), User.com, Livespace, HubSpot, Klaviyo, Zendesk, Intercom, Shopify i SendGrid.

Osiem integracji (Stripe, Auth0, PayU, Przelewy24, Mailchimp, GetResponse, Fakturownia, BaseLinker) to osobny kod dla każdej usługi. Kolejne usługi Stonekeep obsługuje jednym wspólnym mechanizmem: usługa jest opisem (adres, logowanie, wyszukiwanie po adresie e-mail, stronicowanie, co zostaje i dlaczego, strony dokumentacji z datą odczytu), a resztę robi ten sam silnik co zawsze. Sam adres e-mail nie rozstrzyga, czyj jest wpis. Program nie idzie za przekierowaniem i nie pyta żadnego innego adresu niż ten z opisu. W logach i raportach nie ma danych osoby. „Nie znaleziono” nigdy nie znaczy „nie ma”.

**W tych usługach Stonekeep niczego nie usuwa.** Znajduje wpis osoby, robi jego kopię, w próbie pokazuje, co znalazł, i podaje krok ręczny po polsku. Wniosek zostaje otwarty, dopóki człowiek nie potwierdzi, że krok wykonał. Ścieżka usuwania jest napisana i przetestowana na atrapie, ale zostaje zamknięta, dopóki nikt nie sprawdził jej na prawdziwym koncie testowym danej usługi. Żadne ustawienie projektu jej nie otwiera.

Wpis w `stonekeep.connector.yaml` wygląda tak samo jak dla pozostałych usług:

```yaml
saas:
  - type: brevo
    apiKey: env:BREVO_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
  - type: freshdesk
    domain: sklep # sklep.freshdesk.com
    apiKey: env:FRESHDESK_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
  - type: woocommerce
    shopHost: sklep.example
    apiKey: env:WC_CONSUMER_KEY
    apiSecret: env:WC_CONSUMER_SECRET
    identity: { email: { column: email }, firstName: { column: imie }, lastName: { column: nazwisko } }
```

Gdy program pyta, czyj jest wpis, numer wpisu podajesz tak jak wszędzie: `--saas-identity-env brevo.recordIds=NAZWA_ZMIENNEJ`, a wpis innej osoby w `brevo.notRecordIds`.

### Polskie usługi: IdoSell, SMSAPI, InPost, User.com, Livespace

Opisy powstały z publicznej dokumentacji odczytanej 27.12.2026 i działają na atrapach napisanych z tej dokumentacji. Na prawdziwym koncie nie uruchomił ich jeszcze nikt.

| Usługa | Co Stonekeep znajduje | Po czym szuka | Czego dokumentacja nie mówi albo nie pozwala |
| --- | --- | --- | --- |
| IdoSell | konto klienta sklepu | adres e-mail | Udokumentowane usunięcie to anonimizacja i blokada konta; co zostaje w zamówieniach, dokumentach i newsletterze, nie wiadomo. Newslettera nie da się przeszukać po adresie. |
| SMSAPI | kontakt w bazie kontaktów | numer telefonu | Nie ma wyszukiwania ani usuwania wysłanych wiadomości po numerze. Specyfikacja ma kosz kontaktów z przywracaniem i nie mówi, czy usunięty kontakt do niego trafia. |
| InPost (ShipX) | przesyłki, których odbiorcą jest ta osoba | adres e-mail odbiorcy | Nie ma usuwania danych odbiorcy: da się tylko anulować przesyłkę przed nadaniem. Nie wiadomo, jak długo InPost trzyma dane przesyłek. |
| User.com | profil osoby | adres e-mail | Nie wiadomo, co zostaje po usunięciu profilu; rozmów przez API usunąć się nie da. |
| Livespace | osoba w CRM | adres e-mail | Usunięcie przenosi osobę do kosza, skąd można ją przywrócić. Trwałego usunięcia dokumentacja nie opisuje. API v2 było w wersji beta. |

```yaml
saas:
  - type: idosell
    shopHost: client12345.idosell.com
    apiKey: env:IDOSELL_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
  - type: smsapi
    apiKey: env:SMSAPI_API_KEY
    identity: { phone: { column: phone }, name: { column: full_name } }
  - type: inpost
    organizationId: '7001'
    apiKey: env:INPOST_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
```

**Numer telefonu.** SMSAPI szuka po numerze. Zapisy `+48 600 100 200`, `0048600100200` i `600 100 200` to dla Stonekeep jeden numer. Jeden numer ma jednak często cała rodzina albo firma, więc sam numer nigdy nie rozstrzyga, czyj jest wpis: bez zgodnego imienia i nazwiska program zatrzymuje się i pyta człowieka.

**Faktury i zamówienia.** W żadnej z tych usług Stonekeep nie proponuje usuwania faktur ani dokumentów sprzedaży: zostają na okres wymagany przepisami podatkowymi i rachunkowymi. Karta klienta to osobna sprawa od dokumentu.

### Druga grupa: HubSpot, Klaviyo, Zendesk, Intercom

Opisy powstały z publicznej dokumentacji i opublikowanych specyfikacji odczytanych 27.12.2026 i działają na atrapach napisanych z tej dokumentacji. Na prawdziwym koncie nie uruchomił ich jeszcze nikt.

| Usługa | Co Stonekeep znajduje | Po czym szuka | Czego dokumentacja nie mówi albo nie pozwala |
| --- | --- | --- | --- |
| HubSpot | kontakt w CRM | adres e-mail (główny) | Zwykłe usunięcie przenosi kontakt do kosza na 90 dni. Trwałe usunięcie zgodne z RODO to osobne wywołanie, którego Stonekeep nie wysyła. Nie wiadomo, czy wyszukiwanie obejmuje adresy dodatkowe ani jak wygląda odpowiedź, gdy nikogo nie ma. |
| Klaviyo | profil | adres e-mail | Nie ma zwykłego usunięcia profilu: jest tylko zadanie usunięcia wykonywane później, bez numeru i bez odczytu wyniku. Dlatego opis nie ma usuwania wcale. Porównanie rozróżnia wielkość liter. |
| Zendesk | użytkownik (osoba pisząca do obsługi) | adres e-mail | Usunięcie to dwa kroki, a dopiero drugi (trwałe usunięcie z listy usuniętych) usuwa dane. Zapytanie „email:adres” jest złożone z dwóch stron dokumentacji. Nie wiadomo, co zostaje w zgłoszeniach. |
| Intercom | kontakt (użytkownik albo lead) | adres e-mail | Dokumentacja mówi tylko, że kontakt da się usunąć, nie mówi, co znika i kiedy. Nie pokazuje wyszukiwania po adresie na przykładzie. Trwałe usunięcie na żądanie jest opisane tylko w starych wersjach interfejsu. |

```yaml
saas:
  - type: hubspot
    apiKey: env:HUBSPOT_API_KEY # token aplikacji prywatnej, tylko odczyt kontaktów
    identity: { email: { column: email }, name: { column: full_name } }
  - type: klaviyo
    apiKey: env:KLAVIYO_API_KEY # klucz prywatny pk_…, tylko odczyt
    identity: { email: { column: email }, name: { column: full_name } }
  - type: zendesk
    subdomain: sklep # sklep.zendesk.com
    apiKey: env:ZENDESK_API_KEY # identyfikator klienta OAuth
    apiSecret: env:ZENDESK_API_SECRET # sekret klienta OAuth
    identity: { email: { column: email }, name: { column: full_name } }
  - type: intercom
    apiHost: api.eu.intercom.io # albo api.intercom.io, api.au.intercom.io
    apiKey: env:INTERCOM_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
```

**Token zamiast klucza.** Zendesk nie przyjmuje identyfikatora i sekretu przy każdym wywołaniu: Stonekeep najpierw wymienia je na token, używa go przez jedno uruchomienie i nigdzie go nie zapisuje. Gdy usługa token odrzuci, prosi o nowy jeden raz.

**Adres w wyrażeniu wyszukiwania.** Klaviyo i Zendesk przyjmują adres wewnątrz wyrażenia (`equals(email,"…")`, `email:…`). Adres ze znakiem cudzysłowu, spacją albo nawiasem mógłby zmienić sens takiego wyrażenia, więc Stonekeep go nie wysyła i kończy sprawę jako „nie wiadomo, sprawdź ręcznie”.

**Jak czytaliśmy dokumentację.** Wywołanie wyszukiwania, stronicowanie i pola odpowiedzi każdej usługi opisanej danymi przeczytaliśmy 27.12.2026 w dosłownym tekście strony albo w specyfikacji opublikowanej przez dostawcę. Przy każdym założeniu program zapisuje, czy widzieliśmy je w dosłownym tekście (`raw`), czy tylko w streszczeniu strony (`summary`); widać to w wyniku polecenia sprawdzającego i w `packages/connectors/src/defined/`.

### Shopify i SendGrid

Te dwie usługi wymagały rozszerzenia wspólnego mechanizmu: Shopify podaje następną stronę w nagłówku odpowiedzi, a SendGrid układa odpowiedź pod kluczem, którym jest szukany adres. Opisy powstały z dosłownego tekstu dokumentacji i specyfikacji odczytanych 27.12.2026 i działają tylko na atrapach.

| Usługa | Co Stonekeep znajduje | Po czym szuka | Czego dokumentacja nie mówi albo nie pozwala |
| --- | --- | --- | --- |
| Shopify | klient sklepu | adres e-mail | Klienta z zamówieniami nie da się usunąć przez ten interfejs, a usunięcie danych osobowych zgłasza się w panelu. Dlatego opis nie ma usuwania wcale. Nie wiadomo, czy „email:adres” dopasowuje dokładnie. Interfejs REST jest u Shopify starszym interfejsem. |
| SendGrid | kontakt w Marketing Campaigns | adres e-mail, także dodatkowy | Usunięcie to zadanie wykonywane później, bez udokumentowanego odczytu wyniku. Listy wypisanych i historia wysyłek są osobno. Adresu regionu UE specyfikacja dla kontaktów nie wymienia. |

```yaml
saas:
  - type: shopify
    shop: moj-sklep # moj-sklep.myshopify.com
    apiKey: env:SHOPIFY_API_KEY # token Admin API, tylko odczyt klientów
    identity: { email: { column: email }, name: { column: full_name } }
  - type: sendgrid
    apiKey: env:SENDGRID_API_KEY
    identity: { email: { column: email }, name: { column: full_name } }
```

**Usunięcie danych klienta w Shopify robi człowiek.** W panelu sklepu: Klienci, profil klienta, Więcej działań, usunięcie danych osobowych (Erase personal data). Przez 5 dni żądanie można cofnąć. Shopify zamazuje imię, nazwisko i adres, a profil i historia zamówień zostają. Kopię danych daje w tym samym menu żądanie danych klienta.

**Następna strona tylko pod tym samym adresem.** Odsyłacz do następnej strony Stonekeep przyjmuje tylko wtedy, gdy prowadzi do tego samego adresu i tej samej ścieżki co wyszukiwanie, i bierze z niego sam znacznik strony. Odsyłacz dokądkolwiek indziej kończy odczyt jako „nie wiadomo, sprawdź ręcznie”.

### Usługi sprawdzone i pominięte

Te usługi sprawdziliśmy 27.12.2026 i nie dodaliśmy ich, bo publiczna dokumentacja nie pozwala zrobić tego uczciwie. Lista pokazuje granicę: tu Stonekeep niczego nie znajdzie sam i trzeba działać ręcznie.

| Usługa | Dlaczego pominięta |
| --- | --- |
| Shoper | Strony dokumentacji API pokazują bez logowania tylko ekran logowania. Nie dało się ich przeczytać. |
| inFakt | Dokumentacja API (docs.infakt.pl) odmawia odczytu (odpowiedź 403). Bez niej nie wiadomo nawet, jak szukać klienta po adresie. |
| Tpay | Dokumentacja API odmawia odczytu (odpowiedź 403). Z dostępnych fragmentów nie wynika, by dało się wyszukać transakcje po płatniku. |
| wFirma | Dokumentacja nie mówi, jak przesłać klucze API, nie pokazuje wyszukiwania kontrahenta po adresie ani postaci odpowiedzi i nie opisuje usunięcia kontrahenta, który ma faktury. |
| iFirma | Kontrahenta da się szukać tylko po nazwie, NIP albo identyfikatorze, najwyżej 20 wyników, bez adresu e-mail. Każde wywołanie wymaga podpisu, którego opis usługi nie obsługuje. |
| SerwerSMS | Wyszukiwanie kontaktów przyjmuje jedną frazę bez opisu, w jakich polach szuka; dokumentacja nie opisuje stronicowania ani odczytu kontaktu. |
| Allegro | Zamówienia można czytać tylko po zgodzie sprzedawcy w przeglądarce. Adres kupującego jest zamaskowany (allegromail.pl), więc nie da się szukać po prawdziwym adresie; nie ma też żadnego usuwania. |
| Edrone | Publiczne API tylko przyjmuje zdarzenia i wysyła SMS-y. Nie ma wywołania, które znajduje, czyta albo usuwa klienta. Usuwa się go w panelu (CRM, lista klientów, „Usuń klienta”), a hurtowo przez obsługę edrone. |
| SALESmanago | Klucze idą w treści każdego wywołania razem z wyliczanym skrótem, czego opis usługi nie obsługuje. Dokumentacja nie mówi, co odpowiada usługa, gdy kontaktu nie ma, ani co zostaje po usunięciu. |
| FreshMail | Strony dla programistów nie istnieją albo przekierowują do innej usługi. |
| Twilio | Dokumentacja pozwala znaleźć wiadomości po numerze telefonu, ale wiadomość nie ma imienia ani nazwiska. Każde dopasowanie byłoby więc dopasowaniem po samym numerze, a to u nas zawsze pytanie do człowieka, i to osobno o każdą wiadomość. Taka integracja nie zrobiłaby nic poza liczeniem, więc jej nie dodaliśmy. Ręcznie: w konsoli Twilio, w dzienniku wiadomości, wyszukaj numer jako odbiorcę i jako nadawcę i usuń wiadomości tej osoby; dokumentacja podaje, że treść może zostać w kopiach zapasowych do 30 dni. Sprawdź też dziennik połączeń. |
| Sentry | Po adresie da się znaleźć tylko zgłoszenia błędów, a usunąć tylko całe zgłoszenie, razem ze zdarzeniami innych osób. Ręcznie: wyszukaj `user.email:adres`, oceń każde zgłoszenie i na przyszłość włącz czyszczenie danych osobowych w ustawieniach projektu. |
| Mixpanel | Profil wyszukuje się wyrażeniem w formularzu, a usunięcie zgodne z RODO przyjmuje identyfikatory osoby, nie adres, i wymaga osobnego tokenu, który tworzy człowiek. Ręcznie: znajdź identyfikator osoby w Users i złóż żądanie usunięcia w ustawieniach prywatności projektu. |
| Amplitude | Publiczna dokumentacja pokazuje wyszukanie użytkownika tylko po identyfikatorze, nie po adresie; stron nie udało się przeczytać w dosłownym tekście. Ręcznie: znajdź identyfikator użytkownika w panelu i złóż żądanie usunięcia użytkownika. |
| Firebase Auth | Każde wywołanie wymaga tokenu podpisanego kluczem konta usługi, czego opis usługi nie obsługuje. Ręcznie: w konsoli Firebase, Authentication, wyszukaj adres i usuń konto; dane w bazie i plikach projektu usuń osobno. |
| Supabase Auth | Dokumentacja nie pokazuje wyszukania użytkownika po adresie, tylko przeglądanie całej listy. Ręcznie: w panelu projektu, Authentication, wyszukaj adres i usuń użytkownika; tabele projektu obsługuje Stonekeep przez połączenie z bazą. |

Jeśli korzystasz z jednej z nich, wpisz ją do rejestru czynności jako odbiorcę danych i obsłuż wniosek ręcznie w jej panelu.

### Księgowość i płatności: co zrobić ręcznie

Fakturownia, PayU i Przelewy24 mają integrację (tabela stanu wyżej). inFakt, wFirma, iFirma i Tpay jej nie mają, a to usługi, z których polski sklep naprawdę korzysta. Poniżej kolejność, w jakiej obsłużyć wniosek ręcznie. Faktur nie usuwasz w żadnej z nich: zostają na okres wymagany przepisami (patrz „Faktury zostają”). Karta kontrahenta to osobna sprawa od faktury.

| Usługa | Krok 1: znajdź | Krok 2: kopia dla osoby | Krok 3: co usunąć, a co zostawić | Krok 4: dowód w sprawie |
| --- | --- | --- | --- | --- |
| inFakt | W panelu otwórz listę klientów i wyszukaj osobę po nazwie, NIP albo adresie e-mail. Zapisz, ile kart znalazłeś. | Pobierz dane karty i listę faktur tej osoby (zestawienie albo pliki PDF) i dołącz je do kopii danych. | Faktury zostają. Kartę klienta bez faktur usuń. Na karcie z fakturami zostaw to, co musi być na fakturze, a usuń telefon, dodatkowe adresy i notatki. Wyłącz przypomnienia wysyłane na adres tej osoby. | Zapisz datę, kto to zrobił, które faktury zostały i na jakiej podstawie. Jeśli panel nie pozwala usunąć karty, napisz do obsługi i zachowaj numer zgłoszenia. |
| wFirma | W panelu otwórz kontrahentów i wyszukaj osobę po nazwie, NIP albo adresie e-mail. | Jak wyżej: dane kontrahenta i lista jego faktur. | Jak wyżej. Dokumentacja wFirma nie opisuje usunięcia kontrahenta, który ma faktury, więc sprawdź w panelu, co się wtedy dzieje, zanim cokolwiek usuniesz. | Jak wyżej. |
| iFirma | W panelu otwórz kontrahentów i wyszukaj osobę po nazwie albo NIP. Po adresie e-mail interfejs API nie szuka, więc porównaj adres na karcie. | Jak wyżej. | Jak wyżej. | Jak wyżej. |
| Tpay | W panelu sprzedawcy wyszukaj transakcje po adresie e-mail płatnika i po numerach zamówień tej osoby ze sklepu. | Pobierz listę transakcji tej osoby (data, kwota, numer zamówienia, status) i dołącz ją do kopii danych. | Transakcji sklep nie usuwa. Zapisz podstawę, dla której zostają (rozliczenia, reklamacje, podatki). Jeśli osoba żąda usunięcia danych u operatora płatności, przekaż jej żądanie do Tpay na piśmie. | Zapisz datę, numer zgłoszenia w Tpay i odpowiedź operatora. Sprawa zostaje otwarta do tej odpowiedzi. |

Dla każdej z nich wpisz też krok ręczny do sprawy w Stonekeep, żeby wniosek nie został zamknięty bez niego (`stonekeep request-status`, opis w „Kroki, które robi człowiek”). Nazwy pozycji w panelach podajemy ogólnie: dokumentacji tych usług nie dało się przeczytać w całości, więc nie zgadujemy, jak nazywa się przycisk.

### Własna usługa

Pełny opis z przykładem i poleceniem sprawdzającym: [Dodaj własną usługę](wlasna-usluga.md).


Agencja albo software house może dopisać własną usługę: plik `stonekeep.uslugi/<id>.json` obok `stonekeep.connector.yaml`. Wzorem są opisy w `packages/connectors/src/defined/services/`. Zasady:

- Opis jest sprawdzany w całości, zanim program cokolwiek wywoła. Jeden błąd odrzuca cały plik, a jeden odrzucony plik zatrzymuje polecenie.
- `https` i adres nazwany w opisie; jedyny wyjątek to atrapa na tym komputerze (`apiBase`: `127.0.0.1`, `localhost`, `*.test`). Ścieżki i pola odpowiedzi mają prostą postać; opis nie może zawierać kodu.
- Własna usługa działa dopiero po zatwierdzeniu przez człowieka na tym komputerze: `stonekeep uslugi zatwierdz <id>`. Zgoda leży poza projektem i dotyczy dokładnie tego opisu i tego wpisu; po zmianie Stonekeep pyta ponownie. Bez terminala odmawia i podaje polecenie.
- Sekret własnej usługi to tylko zmienna środowiska o nazwie `USLUGA_<ID>_...`, nigdy adres bazy, inna zmienna ani plik.
- Nazwa (`id`) nie może być nazwą usługi wbudowanej.
- Stonekeep mówi wprost, że to definicja własna i niesprawdzona: w `delete` i `export` przed pracą z usługą, w tabeli możliwości, w raporcie i w kopii danych. W takiej usłudze także niczego nie usuwa.

## Sprawdzenie na koncie testowym

Integracje sprawdzono z dokumentacją i na atrapie. Dwa wyjątki, oba z 27 grudnia 2026 i oba częściowe. W Fakturowni na koncie próbnym sprawdzono założenia dotyczące klientów: zgodnych było sześć, dwanaście zostało niesprawdzonych, w tym wszystkie dotyczące faktur. Sprawdzenie PayU wykonano na prawdziwym sandboksie PayU, na publicznym punkcie testowym z dokumentacji PayU. Zgodnych było sześć założeń (adres, logowanie, token dla nieznanego klienta, pusta lista kart, pominięta lista tokenów BLIK, odmowa usunięcia cudzego tokenu), dziesięć zostało niesprawdzonych, w tym usunięcie prawdziwego tokenu karty. Jeśli masz konto testowe u dostawcy, możesz sprawdzić założenia programu na prawdziwej usłudze. Służy do tego jedno polecenie na dostawcę:

```
pnpm --filter @stonekeep/connectors build
node packages/connectors/scripts/contract-check.mjs stripe
```

Zamiast `stripe` wpisz `auth0`, `payu`, `przelewy24`, `mailchimp`, `getresponse`, `fakturownia`, `baselinker`, `brevo`, `mailerlite`, `freshdesk`, `pipedrive`, `woocommerce`, `idosell`, `smsapi`, `inpost`, `usercom`, `livespace`, `hubspot`, `klaviyo`, `zendesk`, `intercom`, `shopify` albo `sendgrid`. Polecenie z `--list` wypisuje dla każdego dostawcy nazwy zmiennych środowiskowych i to, jakiego konta potrzeba.

Zasady, których to polecenie pilnuje:

- Klucze czyta tylko ze zmiennych środowiskowych `STONEKEEP_CONTRACT_…`. Nie wypisuje ich i nie zapisuje.
- Stripe: tylko klucz testowy. PayU i Przelewy24: tylko adres sandboksu. Auth0 i Fakturownia nie mają sandboksu, więc konto musi mieć w nazwie `test`, `dev`, `staging` albo `sandbox`. Mailchimp i GetResponse też go nie mają, więc lista musi mieć nazwę zaczynającą się od `stonekeep-contract`, a w Mailchimpie musi być pusta.
- Pracuje na rekordzie, który samo utworzyło, z wymyślonymi danymi, i na końcu go usuwa. W PayU, Przelewy24, GetResponse i BaseLinkerze niczego nie tworzy i tylko czyta. Tak samo we wszystkich usługach opisanych danymi: sprawdza klucz, konto i wyszukanie zmyślonego adresu, a że konto jest testowe, potwierdzasz sam zmienną `STONEKEEP_CONTRACT_<USŁUGA>_ACCOUNT=test`.
- Wynik zapisuje w pliku `stonekeep-contract-<dostawca>.json`: dostawca, data, adres i lista założeń ze słowem `seen` (zgodne), `differs` (inaczej niż zakładano) albo `not_checked` (niesprawdzone). W pliku nie ma treści odpowiedzi dostawcy.
- Bez kluczy albo na adresie, który nie jest testowy, niczego nie wywołuje i pisze wprost, że niczego nie sprawdzono. Kod wyjścia 2 nie oznacza wyniku pozytywnego. Kod 1 oznacza różnicę albo rekord testowy, który mógł zostać u dostawcy.

Dla PayU, Przelewy24, Fakturowni i BaseLinkera jest też wersja dla osoby, która nie programuje: `node packages/connectors/scripts/sprawdz-konta.mjs`. Pyta po polsku o usługę i o klucz, ukrywa klucz podczas wpisywania, trzyma go tylko w pamięci i uruchamia to samo sprawdzenie. Bez terminala niczego nie wywołuje. Jak otworzyć konta testowe i jak je potem zamknąć, opisuje [konta-testowe.md](konta-testowe.md).

Sprawdzenie Fakturowni ma osobno włączaną część o fakturach: zmienna `STONEKEEP_CONTRACT_FAKTUROWNIA_INVOICES=yes` albo odpowiedź `tak` w wersji z pytaniami. Dodaje ona dwóch wymyślonych klientów i dwie faktury proforma, czyta je tak jak łącznik, czyści jedną kartę, usuwa drugą i na końcu usuwa wszystko, co dodała. Działa tylko na koncie testowym bez żadnej faktury. Proformy Fakturownia nie wysyła do KSeF; sprawdzenie niczego nie wysyła e-mailem i nie wywołuje niczego, co dotyczy KSeF. Tę część uruchomiono 27 grudnia 2026 na koncie próbnym: zgodnych było osiemnaście założeń, żadne się nie różniło i wszystko zostało usunięte. Wynik dotyczy faktur proforma; zwykłej faktury VAT nikt tam nie wystawił. Jedno warto wiedzieć: klienta, który ma fakturę, da się w Fakturowni usunąć, a jego faktura zostaje wtedy z danymi nabywcy i bez karty. Lista faktur pytana o numer usuniętego klienta nie zwróciła listy; kodu tej odpowiedzi wtedy nie zapisaliśmy, od tej wersji sprawdzenie go podaje.

Sprawdzenia PayU, Fakturowni i BaseLinkera mają jeszcze jedną, osobno włączaną część: zmienna `STONEKEEP_CONTRACT_<USŁUGA>_CONNECTOR=yes` albo odpowiedź `tak` na pytanie o sam program. W tej części zapytania wysyła łącznik Stonekeep, utworzony tak samo jak przy poleceniach `delete` i `export`, a sprawdzenie po każdym kroku samo czyta konto. W Fakturowni łącznik pracuje na pięciu wymyślonych klientach i dwóch fakturach proforma, które sprawdzenie dodaje i na końcu usuwa: karta bez faktury, karta z fakturą, dwie karty z jednym adresem, osoba nieznana i faktura, której kartę usunięto. W PayU i BaseLinkerze łącznik tylko czyta, dla wymyślonego klienta, który niczego nie ma. Wynik podaje dla każdej operacji, czy łącznik zrobił to, co powinien, i czy był wpis, na którym mógł to zrobić.

Stan w tabeli wyżej bierze się z pliku z wynikiem takiego uruchomienia, a nie z ręcznej zmiany: polecenie `node packages/connectors/scripts/record-connector-run.mjs <plik z wynikiem>` zapisuje uruchomienie, a słowo „sprawdzono” przy operacji zmienia się tylko dla operacji wykonanych na wpisie, który istniał. Wynik z różnicą, z pozostawionym rekordem albo z adresu, który nie jest kontem testowym, jest odrzucany.

Poza PayU i Fakturownią polecenie przetestowano tylko na atrapach. W Fakturowni zapytania wysyłało dotąd sprawdzenie, a nie sam łącznik, i nie objęły one zwykłej faktury VAT. W sandboksie PayU 27 grudnia 2026 działał także sam łącznik, ale tylko tyle, ile da się bez zapisanej karty: zalogował się i przeczytał pustą listę. Kolumna stanu w tabeli wyżej mówi przy każdej z tych usług, co sprawdzono i czego nie.

## Krótko: jedna linia na usługę

Poniższe zestawienie pokazuje dla każdej usługi, co Stonekeep robi automatycznie, co wymaga udziału człowieka i co leży poza zakresem. Pomija to, czego nie wiadomo. Wtyczka bez deklaracji możliwości jest opisana jako „Nie wiadomo: brak deklaracji”.

<!-- generated:capabilities-summary:start -->
**Sprawdzone tylko na atrapie API, nie na prawdziwym dostawcy: Auth0, BaseLinker, Brevo, Fakturownia, Freshdesk, GetResponse, HubSpot, IdoSell, InPost (ShipX), Intercom, Klaviyo, Livespace, Mailchimp, MailerLite, PayU, Pipedrive, SendGrid, Shopify, SMSAPI, Stripe, User.com, WooCommerce, Zendesk.**

Zestawienie pochodzi wyłącznie z deklaracji w kodzie; to, czego nie wiadomo, pominięto (szczegóły w pełnej tabeli w dokumentacji). Wypisanie z wiadomości to nie usunięcie danych. Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

| Usługa | Automatycznie | Z udziałem człowieka | Poza zakresem |
| --- | --- | --- | --- |
| Auth0 | Profil użytkownika: wyszukiwanie, usunięcie danych (Usuwa profil bez cofnięcia, także w trybie czyszczenia danych (anonymize).); Inne konta z tym samym adresem e-mail: wyszukiwanie | Inne konta z tym samym adresem e-mail: pozostaje: potrzebna zatwierdzona podstawa; Dzienniki zdarzeń (logi): krok ręczny, Auth0 trzyma logi od 1 do 30 dni, zależnie od planu. Okres dla Twojego konta sprawdź w panelu Auth0.; Sesje i tokeny odświeżania: krok ręczny; Członkostwo w organizacjach: krok ręczny; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Dzienniki zdarzeń (logi): wyszukiwanie (API dostawcy pozwala, Stonekeep jeszcze nie); Sesje i tokeny odświeżania: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| BaseLinker | Zamówienia z adresem e-mail tej osoby: wyszukiwanie, eksport danych; Inne zamówienia z tym samym adresem e-mail: wyszukiwanie | Zamówienia z adresem e-mail tej osoby: krok ręczny, Stonekeep podaje liczbę zamówień tej osoby. Decyduje i usuwa człowiek.; Inne zamówienia z tym samym adresem e-mail: pozostaje: potrzebna zatwierdzona podstawa; Zamówienia, których wyszukiwanie mogło nie zwrócić (archiwalne, niepotwierdzone, bardzo stare): krok ręczny, Każdy raport o tym przypomina.; Zwroty, faktury, paragony i karta klienta w CRM: krok ręczny, Każdy raport o tym przypomina.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Zamówienia z adresem e-mail tej osoby: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie); Zamówienia, których wyszukiwanie mogło nie zwrócić (archiwalne, niepotwierdzone, bardzo stare): wyszukiwanie (dostawca tego nie opisuje); Zwroty, faktury, paragony i karta klienta w CRM: wyszukiwanie (API dostawcy pozwala, Stonekeep jeszcze nie), eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie), usunięcie danych (dostawca tego nie opisuje) |
| Brevo | Kontakt w Brevo: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (kontakt): wyszukiwanie | Kontakt w Brevo: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Logi i treść wiadomości transakcyjnych do tej osoby: krok ręczny, Dokumentacja opisuje osobne usuwanie logów wiadomości transakcyjnych po adresie odbiorcy. Stonekeep go nie wywołuje.; Adres na liście zablokowanych i w statystykach kampanii: krok ręczny, Dokumentacja nie mówi, czy po usunięciu kontaktu adres zostaje na liście zablokowanych i w statystykach kampanii.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w Brevo: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Fakturownia | Karta klienta: wyszukiwanie, eksport danych, usunięcie danych (Tylko gdy klient nie ma żadnej faktury. Dokumentacja nie mówi, co usunięcie karty robi z fakturami, dlatego karta z fakturami zostaje.), potwierdzenie zmiany; Dane kontaktowe na karcie klienta z fakturami: wyszukiwanie, usunięcie danych (Czyści e-mail, telefony, notatkę, osobę kontaktową, adres do korespondencji i rachunek. Nazwa, adres i NIP zostają.), potwierdzenie zmiany; Inne karty z tym samym adresem e-mail: wyszukiwanie; Faktury i inne dokumenty klienta: wyszukiwanie, eksport danych | Inne karty z tym samym adresem e-mail: pozostaje: potrzebna zatwierdzona podstawa; Faktury i inne dokumenty klienta: pozostaje: potrzebna zatwierdzona podstawa; Faktury bez karty tej osoby: krok ręczny, Każdy raport o tym przypomina: sprawdź w panelu albo zatwierdź raz.; Wydatki i dokumenty magazynowe: krok ręczny; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Faktury i inne dokumenty klienta: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie); Faktury bez karty tej osoby: wyszukiwanie (dostawca tego nie opisuje); Wydatki i dokumenty magazynowe: wyszukiwanie (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Freshdesk | Kontakt w Freshdesk: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (kontakt): wyszukiwanie | Kontakt w Freshdesk: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Kontakty zablokowane i wcześniej usunięte (do przywrócenia): krok ręczny, Lista kontaktów pokazuje domyślnie tylko kontakty niezablokowane i nieusunięte. Stonekeep nie przegląda pozostałych.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w Freshdesk: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| GetResponse | Kontakt na wybranych listach: wyszukiwanie, eksport danych, usunięcie danych (Usuwa kontakt z wybranych list. Kopia zostaje na liście nieaktywnych do 60 dni.), potwierdzenie zmiany; Inne kontakty z tym samym adresem na listach z konfiguracji: wyszukiwanie | Inne kontakty z tym samym adresem na listach z konfiguracji: pozostaje: potrzebna zatwierdzona podstawa; Ten sam adres na listach spoza konfiguracji: krok ręczny, Każdy raport o tym przypomina.; Ślad po usuniętych kontaktach (lista nieaktywnych): krok ręczny, Każdy raport o tym przypomina: zatwierdź to raz albo poproś o szybsze usunięcie.; Otwarcia, kliknięcia i zgody kontaktu: krok ręczny; Dane sklepu podłączonego do GetResponse (koszyki, zamówienia): krok ręczny; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt na wybranych listach: wypisanie z wiadomości (API dostawcy pozwala, Stonekeep jeszcze nie); Ten sam adres na listach spoza konfiguracji: wyszukiwanie (dostawca tego nie opisuje); Ślad po usuniętych kontaktach (lista nieaktywnych): wyszukiwanie (dostawca tego nie opisuje), usunięcie danych (dostawca tego nie opisuje); Otwarcia, kliknięcia i zgody kontaktu: eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| HubSpot | Kontakt w HubSpot: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (kontakt): wyszukiwanie | Kontakt w HubSpot: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Kosz HubSpot: krok ręczny, Zwykle usunięty kontakt leży w koszu 90 dni i da się go przywrócić. Wyszukiwanie przez API kosza nie pokazuje, więc Stonekeep nie wie, czy osoba już tam jest.; Transakcje, zgłoszenia, notatki, wiadomości i połączenia powiązane z kontaktem: krok ręczny, Stonekeep czyta tylko kontakt. Dokumentacja API nie mówi, co dzieje się z powiązanymi wpisami po usunięciu kontaktu; pomoc HubSpot podaje, że część z nich zostaje przy innych rekordach.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w HubSpot: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| IdoSell | Klient sklepu IdoSell: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (konto klienta): wyszukiwanie | Klient sklepu IdoSell: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (konto klienta): pozostaje: potrzebna zatwierdzona podstawa; Zamówienia i dokumenty sprzedaży: krok ręczny, Faktury i dane zamówień potrzebne do rozliczeń zostają na okres wymagany przepisami. Stonekeep ich nie czyta ani nie zmienia, a dokumentacja nie mówi, co anonimizacja klienta w nich zostawia.; Newsletter e-mail i SMS: krok ręczny, Listy newslettera nie da się przeszukać po adresie ani numerze: trzeba by pobrać wszystkich zapisanych. Stonekeep tego nie robi.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Klient sklepu IdoSell: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| InPost (ShipX) | Przesyłka InPost z danymi odbiorcy: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (przesyłka): wyszukiwanie | Przesyłka InPost z danymi odbiorcy: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (przesyłka): pozostaje: potrzebna zatwierdzona podstawa; Przesyłki, w których jest tylko numer telefonu odbiorcy: krok ręczny, Stonekeep szuka przesyłek po adresie e-mail. Paczkomat wymaga numeru telefonu, a adres bywa pominięty.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Przesyłka InPost z danymi odbiorcy: usunięcie danych (dostawca tego nie opisuje) |
| Intercom | Kontakt w Intercom: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (kontakt): wyszukiwanie | Kontakt w Intercom: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Rozmowy i zgłoszenia tej osoby: krok ręczny, Stonekeep czyta tylko kontakt. Dokumentacja nie mówi, co dzieje się z rozmowami po usunięciu kontaktu, a klucz widzi tylko rozmowy dostępne dla osoby, która go utworzyła.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w Intercom: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Klaviyo | Profil w Klaviyo: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (profil): wyszukiwanie | Profil w Klaviyo: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (profil): pozostaje: potrzebna zatwierdzona podstawa; Zdarzenia tej osoby w Klaviyo: krok ręczny, Stonekeep czyta tylko profil. Pomoc Klaviyo podaje, że po usunięciu profilu zdarzenia zostają, a dane wskazujące osobę są w nich zamazywane; interfejs API tego nie opisuje.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Profil w Klaviyo: usunięcie danych (dostawca tego nie opisuje) |
| Livespace | Osoba w Livespace: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (wpis osoby): wyszukiwanie | Osoba w Livespace: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (wpis osoby): pozostaje: potrzebna zatwierdzona podstawa; Kosz Livespace: krok ręczny, Usunięta osoba trafia do kosza i da się ją przywrócić. Dokumentacja nie opisuje, jak opróżnić kosz przez API ani jak długo kosz trzyma wpisy.; Notatki, wiadomości e-mail, połączenia i szanse sprzedaży tej osoby: krok ręczny, Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Osoba w Livespace: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Mailchimp | Subskrybent w wybranych odbiorcach (audience): wyszukiwanie, usunięcie danych (Trwałe usunięcie (delete-permanent): kasuje dane osobowe i blokuje ponowny import. Archiwizacja to co innego.); Inne listy odbiorców: wyszukiwanie | Zarchiwizowane kontakty: krok ręczny; Raporty kampanii: krok ręczny, Dane o otwarciach i kliknięciach sprawdź w panelu.; Klienci i zamówienia (e-commerce): krok ręczny; Inne listy odbiorców: pozostaje: potrzebna zatwierdzona podstawa; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Subskrybent w wybranych odbiorcach (audience): eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie), wypisanie z wiadomości (API dostawcy pozwala, Stonekeep jeszcze nie) |
| MailerLite | Subskrybent w MailerLite: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (subskrybent): wyszukiwanie | Subskrybent w MailerLite: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (subskrybent): pozostaje: potrzebna zatwierdzona podstawa; Dane subskrybenta do czasu, aż MailerLite je skasuje (do 30 dni): krok ręczny, MailerLite kasuje dane w ciągu 30 dni od wywołania. API nie pokazuje, czy to już się stało ani czy coś zostaje potem.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Subskrybent w MailerLite: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| PayU | Zapisane karty (tokeny kartowe): wyszukiwanie, usunięcie danych (Usuwa token karty. Odpowiedź 404 nie jest uznawana za potwierdzenie.); Zapisane tokeny BLIK: wyszukiwanie; Zapisane tokeny bankowe (PEX): wyszukiwanie; Inne listy tokenów w odpowiedzi PayU, których dokumentacja nie opisuje: wyszukiwanie | Zapisane tokeny BLIK: krok ręczny; Zapisane tokeny bankowe (PEX): krok ręczny; Inne listy tokenów w odpowiedzi PayU, których dokumentacja nie opisuje: pozostaje: potrzebna zatwierdzona podstawa; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Zapisane karty (tokeny kartowe): potwierdzenie zmiany (API dostawcy pozwala, Stonekeep jeszcze nie); Zapisane tokeny BLIK: usunięcie danych (dostawca tego nie opisuje); Zapisane tokeny bankowe (PEX): usunięcie danych (dostawca tego nie opisuje); Zamówienia i płatności: wyszukiwanie (dostawca tego nie opisuje), eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie), usunięcie danych (dostawca tego nie opisuje); Prawdziwe dane (środowisko produkcyjne): wyszukiwanie (dostawca tego nie opisuje) |
| Pipedrive | Osoba kontaktowa w Pipedrive: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (wpis osoby): wyszukiwanie | Osoba kontaktowa w Pipedrive: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (wpis osoby): pozostaje: potrzebna zatwierdzona podstawa; Szanse sprzedaży, aktywności, notatki, poczta i pliki tej osoby: krok ręczny, Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia.; Wpis osoby do czasu trwałego usunięcia (30 dni): krok ręczny, Pipedrive trzyma usunięty wpis jeszcze 30 dni. Dokumentacja nie opisuje, jak sprawdzić ani przyspieszyć trwałe usunięcie.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Osoba kontaktowa w Pipedrive: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Przelewy24 | Nic | Transakcje: krok ręczny, Stonekeep zgłasza krok ręczny; liczby transakcji nie zna.; Aliasy BLIK: krok ręczny, Stonekeep przypomina o sprawdzeniu aliasów w Przelewy24. | Transakcje: wyszukiwanie (API dostawcy pozwala, Stonekeep jeszcze nie), usunięcie danych (dostawca tego nie opisuje); Aliasy BLIK: wyszukiwanie (API dostawcy pozwala, Stonekeep jeszcze nie), usunięcie danych (dostawca tego nie opisuje) |
| SendGrid | Kontakt w SendGrid (Marketing Campaigns): wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (kontakt): wyszukiwanie | Kontakt w SendGrid (Marketing Campaigns): krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Adres na listach wypisanych, odbić, blokad i zgłoszeń spamu: krok ręczny, Te listy SendGrid trzyma osobno od kontaktów. Stonekeep ich nie czyta ani nie zmienia. Adres na liście wypisanych chroni osobę przed kolejnymi wiadomościami.; Historia wysłanych wiadomości i zdarzeń tej osoby: krok ręczny, SendGrid ma osobne żądanie usunięcia danych odbiorcy, wykonywane później. Dokumentacja nie mówi, czy obejmuje ono kontakty i listy wypisanych, ani jak sprawdzić jego wynik. Stonekeep go nie wysyła.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w SendGrid (Marketing Campaigns): usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Shopify | Klient w Shopify: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (klient): wyszukiwanie | Klient w Shopify: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (klient): pozostaje: potrzebna zatwierdzona podstawa; Zamówienia tej osoby w Shopify: krok ręczny, Stonekeep czyta tylko klienta. Zamówienia zostają także po usunięciu danych osobowych w panelu: Shopify zamazuje w nich dane osoby, a nie usuwa sprzedaży. Dane do faktury zostają na okres wymagany przepisami.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Klient w Shopify: usunięcie danych (dostawca tego nie opisuje) |
| SMSAPI | Kontakt w bazie SMSAPI: wyszukiwanie, eksport danych; Inne wpisy z tym samym numerem (kontakt): wyszukiwanie | Kontakt w bazie SMSAPI: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym numerem (kontakt): pozostaje: potrzebna zatwierdzona podstawa; Kosz kontaktów: krok ręczny, Specyfikacja SMSAPI ma kosz kontaktów z przywracaniem. Nie mówi, czy usunięty kontakt do niego trafia ani jak długo tam leży, a Stonekeep kosza nie czyta i nie opróżnia.; Historia wiadomości wysłanych na ten numer i raporty: krok ręczny, Dokumentacja nie pokazuje ani wyszukiwania wysłanych wiadomości po numerze, ani ich usuwania, ani czasu ich przechowywania.; Czarna lista i lista wypisanych: krok ręczny, Numer na czarnej liście chroni osobę przed kolejnymi wiadomościami, więc zwykle zostaje. Stonekeep jej nie czyta ani nie zmienia.; wyszukiwanie po polu phone: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Kontakt w bazie SMSAPI: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Stripe | Klient (obiekt Customer): wyszukiwanie, usunięcie danych (Stonekeep nie usuwa klienta: czyści imię i nazwę, e-mail, telefon, opis, adresy i metadane. Obiekt klienta zostaje w Stripe.); Inni klienci z tym samym adresem e-mail: wyszukiwanie; Zapisane metody płatności: wyszukiwanie, ograniczenie przetwarzania; Numery podatkowe klienta: wyszukiwanie, usunięcie danych; Faktury: wyszukiwanie; Subskrypcje: wyszukiwanie; Płatności i obciążenia przypisane do klienta: wyszukiwanie; Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources): wyszukiwanie | Inni klienci z tym samym adresem e-mail: pozostaje: potrzebna zatwierdzona podstawa; Zapisane metody płatności: pozostaje: potrzebna zatwierdzona podstawa; Faktury: pozostaje: potrzebna zatwierdzona podstawa; Subskrypcje: pozostaje: potrzebna zatwierdzona podstawa; Płatności i obciążenia przypisane do klienta: pozostaje: potrzebna zatwierdzona podstawa; Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources): krok ręczny, Krok dla człowieka pojawia się tylko wtedy, gdy lista coś zawiera (raport podaje liczbę) albo gdy klucz nie może jej odczytać.; Płatności gości (bez obiektu Customer): krok ręczny, Każdy raport wymienia je jako sprawę do sprawdzenia w panelu Stripe albo do zatwierdzenia.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Klient (obiekt Customer): eksport danych (API dostawcy pozwala, Stonekeep jeszcze nie), ograniczenie przetwarzania (dostawca tego nie opisuje), potwierdzenie zmiany (API dostawcy pozwala, Stonekeep jeszcze nie); Zapisane metody płatności: usunięcie danych (dostawca tego nie opisuje); Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources): usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie); Płatności gości (bez obiektu Customer): usunięcie danych (dostawca tego nie opisuje) |
| User.com | Profil osoby w User.com: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (profil osoby): wyszukiwanie | Profil osoby w User.com: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (profil osoby): pozostaje: potrzebna zatwierdzona podstawa; Rozmowy, zgłoszenia, szanse sprzedaży i notatki tej osoby: krok ręczny, Dokumentacja nie mówi, co zostaje po usunięciu profilu, a rozmów przez API usunąć się nie da. Stonekeep ich nie czyta ani nie zmienia.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Profil osoby w User.com: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| WooCommerce | Konto klienta w WooCommerce: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (konto klienta): wyszukiwanie | Konto klienta w WooCommerce: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (konto klienta): pozostaje: potrzebna zatwierdzona podstawa; Zamówienia z danymi do faktury i dostawy, także gości: krok ręczny, Zamówienie trzyma własną kopię danych (adres, telefon, adres IP). Dokumentacja REST nie ma wywołania, które je anonimizuje, ani wyszukiwania zamówień gościa po adresie e-mail.; Opinie o produktach podpisane adresem tej osoby: krok ręczny, Dokumentacja opisuje wyszukiwanie opinii po adresie autora. Stonekeep go nie wywołuje.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Konto klienta w WooCommerce: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
| Zendesk | Użytkownik w Zendesk: wyszukiwanie, eksport danych; Inne wpisy z tym samym adresem (użytkownik): wyszukiwanie | Użytkownik w Zendesk: krok ręczny, Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.; Inne wpisy z tym samym adresem (użytkownik): pozostaje: potrzebna zatwierdzona podstawa; Lista usuniętych użytkowników Zendesk: krok ręczny, Po zwykłym usunięciu użytkownik zostaje na liście usuniętych, dopóki ktoś nie usunie go trwale. Stonekeep tej listy nie czyta i nie zmienia.; Zgłoszenia i komentarze tej osoby: krok ręczny, Stonekeep czyta tylko użytkownika. Przeczytane strony dokumentacji nie mówią, co dzieje się ze zgłoszeniami i komentarzami po usunięciu użytkownika.; wyszukiwanie po polu email: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek | Użytkownik w Zendesk: usunięcie danych (API dostawcy pozwala, Stonekeep jeszcze nie) |
<!-- generated:capabilities-summary:end -->

## Szczegóły

Rodzaje danych, o których nic nie zadeklarowano w żadnej operacji, nie dostają wiersza z identycznymi komórkami „Nie wiadomo”. Zbiera je jedno zdanie pod tabelą („Tego Stonekeep nie sprawdza: …”).

<!-- generated:capabilities:start -->
Każda komórka mówi to samo słowami: czy krok wykonuje Stonekeep automatycznie, czy robi go człowiek, czy API dostawcy go przewiduje, a Stonekeep jeszcze go nie obsługuje, oraz na czym sprawdzono implementację. Wypisanie z wiadomości nie jest usunięciem danych: rekord zostaje. Atrapa API pokazuje tylko, jak reaguje kod Stonekeep na zaplanowane odpowiedzi, nie jak działa prawdziwy dostawca.

### Auth0 (auth0)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Profil użytkownika | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po numerze konta lub e-mailu. Szukanie po e-mailu nie dowodzi, że to wszystkie konta. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Usuwa profil bez cofnięcia, także w trybie czyszczenia danych (anonymize). | **Nie wiadomo**. Po usunięciu nie sprawdzamy wyniku. | **Nie wiadomo** |
| Inne konta z tym samym adresem e-mail | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Na przykład konto z logowaniem przez Google. Stonekeep podaje, ile ich jest, i nie usuwa ich bez potwierdzenia człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Dzienniki zdarzeń (logi) | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Auth0 pozwala odczytać logi, ale Stonekeep ich nie sprawdza. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo**. W dokumentacji nie znaleźliśmy usuwania logów. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Auth0 trzyma logi od 1 do 30 dni, zależnie od planu. Okres dla Twojego konta sprawdź w panelu Auth0. |
| Sesje i tokeny odświeżania | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Auth0 pozwala usunąć sesje użytkownika, ale Stonekeep tego nie robi. Usunięcie profilu nie jest tu potwierdzone jako koniec sesji. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Członkostwo w organizacjach | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo**. Nie wiemy, czy członkostwa znikają razem z profilem. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |

**Dopasowanie osoby**

- userId: Dokładne (identyfikator dostawcy lub dokładny klucz). Numer konta nadany przez Auth0, np. auth0\|abc. Trafienie jest pewne.
- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Auth0 rozróżnia wielkość liter w adresie, a na małe litery zamienia go tylko przy logowaniu hasłem. Jakieś konto mogło zostać pominięte. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** read:users; delete:users

**Dokumentacja dostawcy**

- <https://auth0.com/docs/api/authentication>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/users/get-users-by-id>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/users/get-users>, sprawdzona 2026-12-26
- <https://auth0.com/docs/customize/custom-domains/configure-features-to-use-custom-domains>, sprawdzona 2026-12-26
- <https://auth0.com/docs/manage-users/user-accounts/delete-users>, sprawdzona 2026-12-26
- <https://auth0.com/docs/troubleshoot/customer-support/operational-policies/rate-limit-policy>, sprawdzona 2026-12-26
- <https://auth0.com/docs/deploy-monitor/logs/log-data-retention>, sprawdzona 2026-12-26
- <https://auth0.com/docs/secure/data-privacy-and-compliance/gdpr>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/users/delete-users-by-id>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/users-by-email/get-users-by-email>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/users/delete-sessions-for-user>, sprawdzona 2026-12-15
- <https://auth0.com/docs/api/management/v2/logs/get-logs>, sprawdzona 2026-12-26
- <https://auth0.com/docs/api/management/v2/organizations/get-organization-member-roles>, sprawdzona 2026-12-15

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie, nie na prawdziwym Auth0.
- Konto z odpowiedzi na wyszukiwanie po adresie musi mieć ten adres. Konto z innym adresem albo bez adresu kończy się wynikiem „nie wiadomo, sprawdź ręcznie” i nie jest usuwane.
- Logi, sesje, tokeny odświeżania i członkostwa w organizacjach nie są sprawdzane ani usuwane.
- Usunięcie profilu jest nieodwracalne.
- Przy własnej domenie Auth0 wpisz w konfiguracji audience z adresem dzierżawy (np. https://nazwa.eu.auth0.com/api/v2/). Bez tego Stonekeep nie zaczyna pracy.
- Dokumentacja nie podaje kodu błędu dla konta, którego nie ma, ani odpowiedzi 404 przy usuwaniu. Taka odpowiedź kończy się wynikiem „nie wiadomo”.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### BaseLinker (baselinker)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Zamówienia z adresem e-mail tej osoby | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail (getOrdersByEmail i getOrders). Adresy porównuje Stonekeep. Gdy zamówień jest kilka albo imię się nie zgadza, Stonekeep pyta, które są jej. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dane kupującego, dostawy, faktury i pozycje zamówienia. Bez uwag sprzedawcy i pól dodatkowych. | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. API ma usuwanie zamówień (deleteOrders), ale dokumentacja nie mówi, co ono robi z fakturą, przesyłką i kopią w serwisie sprzedażowym. Stonekeep niczego nie usuwa. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje liczbę zamówień tej osoby. Decyduje i usuwa człowiek. |
| Inne zamówienia z tym samym adresem e-mail | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest. Ten sam adres może mieć ktoś inny. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zamówienia, których wyszukiwanie mogło nie zwrócić (archiwalne, niepotwierdzone, bardzo stare) | **Dostawca nie opisuje takiej możliwości**. Dokumentacja nie mówi, czy wyszukiwanie po adresie obejmuje archiwum i zamówienia niepotwierdzone ani ile wyników zwraca. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport o tym przypomina. |
| Zwroty, faktury, paragony i karta klienta w CRM | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. API pozwala je odczytać po numerze zamówienia. Stonekeep jeszcze tego nie robi. | **API dostawcy na to pozwala, Stonekeep jeszcze nie** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. W przeczytanej dokumentacji nie ma usuwania faktury ani zwrotu. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport o tym przypomina. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Dokumentacja nie mówi, jak BaseLinker porównuje adres. Sam adres nie dowodzi, czyje to zamówienie: musi się zgadzać też imię z nazwiskiem albo zamówienia wskazuje człowiek (orderIds).

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** Token API konta BaseLinker. UWAGA: dokumentacja nie opisuje tokenu tylko do odczytu ani tokenu ograniczonego do wybranych metod, więc token otwiera także metody, które zmieniają i usuwają dane. Stonekeep wysyła tylko trzy metody odczytu: getOrderSources, getOrdersByEmail i getOrders.

**Dokumentacja dostawcy**

- <https://api.baselinker.com/index.php>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=getOrdersByEmail>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=getOrders>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=getOrderSources>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=deleteOrders>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=setOrderFields>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=getInvoices>, sprawdzona 2026-12-26
- <https://api.baselinker.com/index.php?method=getOrderReturns>, sprawdzona 2026-12-26

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie BaseLinkera, nie na prawdziwym koncie.
- Ta wersja niczego w BaseLinkerze nie zmienia ani nie usuwa: także prawdziwe uruchomienie tylko czyta.
- Zanim wpiszesz token: token BaseLinkera daje pełny dostęp do konta przez API. Dokumentacja nie opisuje tokenu tylko do odczytu. Trzymaj go jak hasło.
- BaseLinker pozwala na 100 zapytań na minutę i nie opisuje, co odpowiada po przekroczeniu limitu ani jakie ma kody błędów. Każda odmowa zatrzymuje przebieg i jest pokazana z kodem.
- Zamówienia są czytane stronami po 100, według daty potwierdzenia. Gdy listy nie da się przeczytać do końca (ponad 5000 zamówień albo 100 zamówień potwierdzonych w tej samej sekundzie), przebieg się zatrzymuje.
- Dokumentacja nie mówi, czy wyszukiwanie zwraca zamówienia archiwalne i niepotwierdzone. Dlatego „nie znaleziono” nigdy nie znaczy „nie ma”.
- Serwisy sprzedażowe (np. Allegro) i przewoźnicy, do których BaseLinker przekazuje zamówienia, nie są częścią tej integracji.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Brevo (brevo)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w Brevo | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa kontakt (odpowiedź 204). Dokumentacja nie mówi, czy trwale, czy da się go przywrócić ani co po nim zostaje. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Logi i treść wiadomości transakcyjnych do tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja opisuje osobne usuwanie logów wiadomości transakcyjnych po adresie odbiorcy. Stonekeep go nie wywołuje. |
| Adres na liście zablokowanych i w statystykach kampanii | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja nie mówi, czy po usunięciu kontaktu adres zostaje na liście zablokowanych i w statystykach kampanii. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API konta (api-key); gdy konto ogranicza adresy IP, także adres tego komputera

**Dokumentacja dostawcy**

- <https://developers.brevo.com/reference/get-contact-info>, sprawdzona 2026-12-27
- <https://developers.brevo.com/reference/delete-contact>, sprawdzona 2026-12-27
- <https://developers.brevo.com/reference/get-account>, sprawdzona 2026-12-27
- <https://developers.brevo.com/docs/api-key-authentication>, sprawdzona 2026-12-27
- <https://developers.brevo.com/docs/api-limits>, sprawdzona 2026-12-27
- <https://developers.brevo.com/reference/delete-an-smtp-transactional-log>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- „Nie znaleziono” Stonekeep przyjmuje tylko po odpowiedzi 404 z kodem document\_not\_found, który dokumentacja Brevo podaje dla zasobu, którego nie ma. Odpowiedź 404 z samym komunikatem, na przykład od serwera pośredniczącego, kończy się wynikiem „nie wiadomo, sprawdź ręcznie”.
- Imię i nazwisko Brevo trzyma w atrybutach, których nazwy ustala konto. Stonekeep czyta FIRSTNAME i LASTNAME, FNAME i LNAME oraz FIRST\_NAME i LAST\_NAME; przy innych nazwach zapyta człowieka.
- Sprawdzenie klucza i konta liczy się do limitu 100 wywołań na godzinę (plan podstawowy).
- Dokumentacja nie opisuje odpowiedzi 401 i 403.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Fakturownia (fakturownia)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Karta klienta | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po numerze klienta ze sklepu (external\_id) albo po e-mailu. Gdy wyszukiwanie nikogo nie znajdzie, Stonekeep nie twierdzi, że karty nie ma: na prawdziwym koncie próbnym (2026-12-27) sam program nie znalazł kart, które tam były. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Tylko gdy klient nie ma żadnej faktury. Dokumentacja nie mówi, co usunięcie karty robi z fakturami, dlatego karta z fakturami zostaje. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po usunięciu karta jest szukana jeszcze raz. | **Nie wiadomo** |
| Dane kontaktowe na karcie klienta z fakturami | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Czyści e-mail, telefony, notatkę, osobę kontaktową, adres do korespondencji i rachunek. Nazwa, adres i NIP zostają. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Karta jest czytana ponownie, a faktury porównane ze stanem sprzed zmiany. | **Nie wiadomo** |
| Inne karty z tym samym adresem e-mail | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i ich nie zmienia. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Faktury i inne dokumenty klienta | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dane faktur z pozycjami. Pliki PDF pobierz w panelu. | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Celowo nie: przepisy podatkowe każą przechowywać faktury (art. 112, 112a i 112aa ustawy o VAT), a okres zależy m.in. od tego, czy faktura jest w KSeF. Podstawę i okres zatwierdza osoba odpowiedzialna. | **Nie wiadomo** | **Nie wiadomo** |
| Faktury bez karty tej osoby | **Dostawca nie opisuje takiej możliwości**. W dokumentacji nie ma wyszukiwania faktur po adresie e-mail nabywcy. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport o tym przypomina: sprawdź w panelu albo zatwierdź raz. |
| Wydatki i dokumenty magazynowe | **API dostawcy na to pozwala, Stonekeep jeszcze nie** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |

**Dopasowanie osoby**

- externalId: Dokładne (identyfikator dostawcy lub dokładny klucz). Numer klienta nadany przez Twój sklep i zapisany w polu external\_id.
- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Dokumentacja nie mówi, czy wyszukiwanie jest dokładne, więc Stonekeep porównuje adresy sam. Kilka kart albo kilka adresów na jednej karcie zatrzymuje usuwanie. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** kod autoryzacyjny API konta (węższych uprawnień nie sprawdzono)

**Dokumentacja dostawcy**

- <https://github.com/fakturownia/API/blob/master/README.md>, sprawdzona 2026-12-26
- <https://app.fakturownia.pl/api>, sprawdzona 2026-12-26
- <https://github.com/fakturownia/API/blob/master/KSeF.md>, sprawdzona 2026-12-27
- <https://fakturownia.pl/api>, sprawdzona 2026-12-19
- <https://dziennikustaw.gov.pl/D2025000077501.pdf>, sprawdzona 2026-12-19

**Ograniczenia**

- UWAGA: 27 grudnia 2026 sam program działał na prawdziwym koncie próbnym i nie znalazł wymyślonych klientów, którzy tam byli. Wysłał po dwa zapytania o listę klientów, niczego nie zmienił i nie zgłosił błędu. Przyczyna nie jest ustalona: tamto uruchomienie nie zapisało, co odpowiedziała usługa. Od tej wersji Stonekeep czyta numer ze sklepu także na karcie znalezionej po adresie e-mail, a gdy wyszukiwanie po numerze nikogo nie znajdzie, pisze „nie wiadomo”, a nie „nie znaleziono”. Dopóki kolejne uruchomienie na prawdziwym koncie nie pokaże, że program znajduje karty, traktuj wynik „nie znaleziono” z Fakturowni jako niepewny i sprawdź osobę w panelu.
- Dokumentacja nie pokazuje treści odpowiedzi 404 dla karty, której nie ma. Po usunięciu karty Stonekeep czyta ją jeszcze raz i szuka jej na liście: usunięcie liczy się tylko wtedy, gdy lista jej nie zawiera, a odpowiedź 404 jest odpowiedzią API w JSON. Strona serwera pośredniczącego, pusta odpowiedź 404 albo 404 na samo usunięcie kończą się wynikiem „nie wiadomo”.
- Na prawdziwym koncie próbnym (2026-12-27) osobne sprawdzenie, a nie sam program, potwierdziło założenia dotyczące klientów: wyszukanie po całym adresie e-mail i po numerze, zmianę karty oraz usunięcie karty bez faktur (odpowiedź 200, a potem 404). Tego samego dnia sprawdzono tam założenia o fakturach, tylko na fakturach proforma: lista faktur klienta, brak wyszukiwania po adresie nabywcy, faktura bez zmian po wyczyszczeniu karty. Po usunięciu klienta przez API jego proforma została z danymi nabywcy, bez karty. Zwykłej faktury VAT, wysyłki e-mailem i KSeF nie sprawdzano. Czy na takim koncie działał też sam program, mówi stan w tabeli.
- Dokumentacja podaje tylko błąd 422 (odrzucona zmiana). Nie podaje limitów zapytań, odpowiedzi 401, 404 i 429 ani treści odpowiedzi na usunięcie. Stonekeep czeka po odpowiedzi 429 i czyta wynik jeszcze raz.
- Faktur Stonekeep nigdy nie zmienia, nie anuluje i nie usuwa. Faktury w KSeF też zostają.
- Przed wyczyszczeniem danych kontaktowych sprawdź, czy klient nie ma nieopłaconych faktur.
- Wydatków, dokumentów magazynowych i płatności Stonekeep nie sprawdza.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Freshdesk (freshdesk)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w Freshdesk | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: trwałe usunięcie kontaktu usuwa też wszystkie jego zgłoszenia i nie da się go cofnąć. Zwykłe usunięcie tylko przenosi kontakt do usuniętych, skąd można go przywrócić. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Kontakty zablokowane i wcześniej usunięte (do przywrócenia) | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Lista kontaktów pokazuje domyślnie tylko kontakty niezablokowane i nieusunięte. Stonekeep nie przegląda pozostałych. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API agenta; dokumentacja nie mówi, jaka rola może czytać dane konta

**Dokumentacja dostawcy**

- <https://developers.freshdesk.com/api/>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Trwałe usunięcie kontaktu w Freshdesk kasuje też wszystkie jego zgłoszenia.
- Dokumentacja nie mówi, czy filtr po adresie obejmuje dodatkowe adresy kontaktu (other\_emails) ani jak porównuje litery.
- Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.
- Limit zależy od planu (od 50 wywołań na minutę w wersji próbnej).
- Adres własny helpdesku (CNAME) nie działa z API: potrzebny jest adres w domenie freshdesk.com.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### GetResponse (getresponse)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt na wybranych listach | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail, osobno na każdej liście z konfiguracji. Adresy porównuje Stonekeep. Gdy kontakty mają różne imiona, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dane kontaktu z tagami i polami własnymi. Bez historii otwarć i treści zgód. | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. API pozwala zapisać wypisanie z konkretnej wiadomości. Stonekeep tego nie robi. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Usuwa kontakt z wybranych list. Kopia zostaje na liście nieaktywnych do 60 dni. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po usunięciu kontakt jest czytany jeszcze raz i musi go już nie być. | **Nie wiadomo** |
| Inne kontakty z tym samym adresem na listach z konfiguracji | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Ten sam adres na listach spoza konfiguracji | **Dostawca nie opisuje takiej możliwości**. W przeczytanej części opisu API jest tylko wyszukiwanie w jednej liście. Stonekeep nie zna pozostałych list konta. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport o tym przypomina. |
| Ślad po usuniętych kontaktach (lista nieaktywnych) | **Dostawca nie opisuje takiej możliwości**. API pokazuje tylko aktywne kontakty. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. GetResponse podaje, że usunięty kontakt można przywrócić przez 60 dni. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport o tym przypomina: zatwierdź to raz albo poproś o szybsze usunięcie. |
| Otwarcia, kliknięcia i zgody kontaktu | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Do kopii danych dołącz je ręcznie z panelu. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Dane sklepu podłączonego do GetResponse (koszyki, zamówienia) | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Kontakt to adres e-mail na liście, więc wyszukiwanie jest dokładne. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API konta (zakresów klucza nie sprawdzono)

**Dokumentacja dostawcy**

- <https://apireference.getresponse.com/open-api.json>, sprawdzona 2026-12-26
- <https://apidocs.getresponse.com/v3/limits>, sprawdzona 2026-12-26
- <https://apidocs.getresponse.com/v3/errors>, sprawdzona 2026-12-26
- <https://www.getresponse.com/help/how-do-i-remove-a-list-of-contacts.html>, sprawdzona 2026-12-26
- <https://apidocs.getresponse.com/v3/authentication>, sprawdzona 2026-12-26
- <https://apidocs.getresponse.com/v3/quick-start>, sprawdzona 2026-12-26
- <https://www.getresponse.com/help/where-can-i-find-inactive-contacts.html>, sprawdzona 2026-12-26

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie GetResponse, nie na prawdziwym koncie.
- Opis API GetResponse udało się 26.12.2026 przeczytać tylko w części (cała grupa kontaktów). Jest w niej wyszukiwanie w jednej liście, nie ma wyszukiwania w całym koncie. Stonekeep szuka więc tylko na listach z konfiguracji, a pozostałe listy zostawia człowiekowi.
- Dokumentacja nie mówi, jak GetResponse porównuje adres przy wyszukiwaniu, więc Stonekeep porównuje go sam.
- Usunięty kontakt GetResponse trzyma jeszcze do 60 dni. Tego API nie pokazuje, więc raport zostawia to do decyzji człowieka.
- Konta GetResponse MAX mają inny adres API i nie są obsługiwane.
- Danych sklepu, stron docelowych i webinarów w GetResponse Stonekeep nie sprawdza.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### HubSpot (hubspot)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w HubSpot | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie przenosi kontakt do kosza HubSpot, skąd przez 90 dni da się go przywrócić. To nie jest trwałe usunięcie: do niego HubSpot ma osobne usunięcie zgodne z RODO, którego Stonekeep nie wywołuje. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Kosz HubSpot | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Zwykle usunięty kontakt leży w koszu 90 dni i da się go przywrócić. Wyszukiwanie przez API kosza nie pokazuje, więc Stonekeep nie wie, czy osoba już tam jest. |
| Transakcje, zgłoszenia, notatki, wiadomości i połączenia powiązane z kontaktem | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep czyta tylko kontakt. Dokumentacja API nie mówi, co dzieje się z powiązanymi wpisami po usunięciu kontaktu; pomoc HubSpot podaje, że część z nich zostaje przy innych rekordach. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token aplikacji prywatnej z zakresem crm.objects.contacts.read. Zakresu crm.objects.contacts.write nie nadawaj: Stonekeep niczego tu nie usuwa

**Dokumentacja dostawcy**

- <https://developers.hubspot.com/docs/api-reference/legacy/crm/search-the-crm.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/search/search-contacts.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/get-contact.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/delete-contact.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/contacts/gdpr/gdpr-delete-contact.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/api-reference/legacy/account/account-information/get-account-details.md>, sprawdzona 2026-12-27
- <https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines.md>, sprawdzona 2026-12-27
- <https://knowledge.hubspot.com/privacy-and-consent/how-do-i-perform-a-gdpr-delete-in-hubspot>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Szukany jest główny adres kontaktu (właściwość email). Dokumentacja nie mówi, czy to wyszukiwanie obejmuje adresy dodatkowe, więc takie kontakty sprawdź ręcznie.
- Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę wyników.
- Dokumentacja nie podaje, jak odpowiada odczyt kontaktu, którego nie ma. Stonekeep przyjmuje 404, a każdą inną odpowiedź traktuje jako nieznaną.
- Wyszukiwanie ma własny limit pięciu zapytań na sekundę na konto i oddaje najwyżej 10 000 wyników.
- Sprawdzenie klucza czyta dane konta (numer portalu, strefa czasowa, waluta), bez danych osób.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### IdoSell (idosell)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Klient sklepu IdoSell | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa dane osobowe klienta i blokuje jego konto, a w odpowiedzi podaje zanonimizowany login. Dokumentacja nie mówi, co zostaje w zamówieniach, dokumentach sprzedaży i newsletterze. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (konto klienta) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zamówienia i dokumenty sprzedaży | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Faktury i dane zamówień potrzebne do rozliczeń zostają na okres wymagany przepisami. Stonekeep ich nie czyta ani nie zmienia, a dokumentacja nie mówi, co anonimizacja klienta w nich zostawia. |
| Newsletter e-mail i SMS | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Listy newslettera nie da się przeszukać po adresie ani numerze: trzeba by pobrać wszystkich zapisanych. Stonekeep tego nie robi. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API panelu sklepu (X-API-KEY) z dostępem do klientów

**Dokumentacja dostawcy**

- <https://idosell.readme.io/docs/getting-started>, sprawdzona 2026-12-27
- <https://idosell.readme.io/reference/clientscrmsearchpost>, sprawdzona 2026-12-27
- <https://idosell.readme.io/reference/clientsclientsget>, sprawdzona 2026-12-27
- <https://idosell.readme.io/reference/clientsremovedelete-1.md>, sprawdzona 2026-12-27
- <https://idosell.readme.io/reference/systemshopsdataget.md>, sprawdzona 2026-12-27
- <https://idosell.readme.io/docs/sandbox>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie pokazuje przykładu wyszukiwania po adresie: zapytanie jest złożone z opisanych pól. Inna odpowiedź niż opisana kończy się jako „nie wiadomo”.
- Sprawdzenie klucza czyta dane sklepu, w tym dane kontaktowe właściciela. Wywołanie czasu serwera jest lżejsze, ale dokumentacja nie mówi, czy wymaga klucza.
- Dokumentacja nie mówi, czy wyszukiwanie rozróżnia wielkość liter, jakie uprawnienia ma mieć klucz ani jaki jest limit wywołań.
- Klient znaleziony tylko po numerze telefonu nie jest szukany: dokumentacja takiego wyszukiwania nie pokazuje.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### InPost (ShipX) (inpost)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Przesyłka InPost z danymi odbiorcy | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Dokumentacja nie opisuje usuwania przez API. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (przesyłka) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Przesyłki, w których jest tylko numer telefonu odbiorcy | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep szuka przesyłek po adresie e-mail. Paczkomat wymaga numeru telefonu, a adres bywa pominięty. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token API ShipX z Managera Paczek; musi należeć do właściciela organizacji

**Dokumentacja dostawcy**

- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/18153477>, sprawdzona 2026-12-27
- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/18153485/Shipment>, sprawdzona 2026-12-27
- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/18153512/Shipment+search+and+sorting>, sprawdzona 2026-12-27
- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/18153504/Shipment+cancellation>, sprawdzona 2026-12-27
- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/18153487/Organization>, sprawdzona 2026-12-27
- <https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages/53706753>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie pokazuje usuwania danych odbiorcy. DELETE na przesyłce to anulowanie, możliwe tylko przed nadaniem, i Stonekeep go nie wywołuje.
- Jedna osoba ma zwykle kilka przesyłek. Wtedy Stonekeep pyta człowieka, które są jej, zanim zrobi kopię.
- Wyszukiwanie InPost dopasowuje początek adresu. Stonekeep przyjmuje tylko przesyłki z dokładnie tym adresem.
- Dokumentacja nie mówi, jak długo InPost trzyma dane przesyłek, jaki jest największy rozmiar strony ani jak wygląda odpowiedź, gdy nic nie znaleziono.
- Środowisko testowe InPost (sandbox) ma inny adres i nie jest tu obsługiwane.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Intercom (intercom)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w Intercom | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie odpowiada, że kontakt jest usunięty. Dokumentacja nie mówi, co dokładnie znika, co dzieje się z rozmowami ani po jakim czasie dane są usuwane trwale. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Rozmowy i zgłoszenia tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep czyta tylko kontakt. Dokumentacja nie mówi, co dzieje się z rozmowami po usunięciu kontaktu, a klucz widzi tylko rozmowy dostępne dla osoby, która go utworzyła. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token dostępu aplikacji prywatnej (Developer Hub, Authentication) z uprawnieniem odczytu użytkowników i firm oraz odczytu jednego administratora. Uprawnień do zapisu nie nadawaj: Stonekeep niczego tu nie usuwa

**Dokumentacja dostawcy**

- <https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/searchcontacts.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/showcontact.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/references/rest-api/api.intercom.io/contacts/deletecontact.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/references/rest-api/api.intercom.io/admins/identifyadmin.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/build-an-integration/learn-more/authentication.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/build-an-integration/learn-more/rest-apis/pagination.md>, sprawdzona 2026-12-27
- <https://developers.intercom.com/docs/references/rest-api/errors/http-responses.md>, sprawdzona 2026-12-27
- <https://raw.githubusercontent.com/intercom/Intercom-OpenAPI/main/descriptions/2.14/api.intercom.io.yaml>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja pokazuje liczbę wyników w polu total\_count, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.
- Trzeba podać adres API regionu konta. Dokumentacja nie mówi, jak poznać region przed pierwszym wywołaniem; widać go w ustawieniach konta.
- Dokumentacja nie pokazuje wyszukiwania po adresie e-mail na przykładzie: zapytanie jest złożone z opisu pól i operatorów. Nie wiadomo, jak porównywane są litery.
- Intercom oddaje imię i adres z zamienionymi znakami specjalnymi (np. apostrof). Kontakt z takim znakiem w adresie może zostać pominięty.
- Każde wywołanie niesie nagłówek Intercom-Version 2.14, czyli wersję, której specyfikację czytaliśmy.
- Sprawdzenie klucza czyta dane osoby, która utworzyła token (imię i adres administratora), oraz nazwę konta.
- Trwałe usunięcie na żądanie jest opisane tylko w starych wersjach interfejsu (1.x). W wersji 2 dokumentacja go nie pokazuje, więc Stonekeep go nie proponuje.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Klaviyo (klaviyo)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Profil w Klaviyo | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Dokumentacja nie opisuje usuwania przez API. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (profil) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zdarzenia tej osoby w Klaviyo | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep czyta tylko profil. Pomoc Klaviyo podaje, że po usunięciu profilu zdarzenia zostają, a dane wskazujące osobę są w nich zamazywane; interfejs API tego nie opisuje. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** prywatny klucz API (pk\_…) z zakresami profiles:read i accounts:read, tylko do odczytu. Zakresu data-privacy:write nie nadawaj: Stonekeep niczego tu nie usuwa

**Dokumentacja dostawcy**

- <https://developers.klaviyo.com/en/reference/get_profiles.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/reference/get_profile.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/reference/get_accounts.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/docs/filtering_.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/reference/api_overview.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/docs/rate_limits_and_error_handling.md>, sprawdzona 2026-12-27
- <https://developers.klaviyo.com/en/reference/request_profile_deletion.md>, sprawdzona 2026-12-27
- <https://raw.githubusercontent.com/klaviyo/openapi/2026-10-15/openapi/stable.json>, sprawdzona 2026-12-27
- <https://help.klaviyo.com/hc/en-us/articles/360004217631>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Klaviyo nie ma zwykłego usunięcia profilu, tylko zadanie usunięcia wykonywane później, bez numeru i bez odczytu wyniku. Dlatego Stonekeep tu tylko znajduje i kopiuje, a usunięcie jest krokiem dla człowieka.
- Dokumentacja mówi, że porównania tekstu rozróżniają wielkość liter, jeśli nie zaznaczono inaczej. Profil z adresem pisanym innymi literami może zostać pominięty.
- Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w wyrażeniu wyszukiwania: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.
- Każde wywołanie niesie nagłówek revision 2026-10-15, czyli wersję interfejsu, którą czytaliśmy. Klaviyo wycofuje stare wersje, więc tę datę trzeba będzie odświeżać.
- Sprawdzenie klucza czyta dane konta sklepu (nazwa firmy, adres nadawcy), bez danych profili. Nazwy konta Stonekeep nie pokazuje.
- Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Livespace (livespace)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Osoba w Livespace | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie przenosi osobę do kosza Livespace, skąd użytkownik może ją przywrócić. To ukrycie, a nie usunięcie: dokumentacja nie opisuje ani trwałego usunięcia, ani czasu trzymania kosza. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (wpis osoby) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Kosz Livespace | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Usunięta osoba trafia do kosza i da się ją przywrócić. Dokumentacja nie opisuje, jak opróżnić kosz przez API ani jak długo kosz trzyma wpisy. |
| Notatki, wiadomości e-mail, połączenia i szanse sprzedaży tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API v2 (ls\_…) z zakresem crm:person:read; zakresy nadaje się przy tworzeniu klucza. Usuwanie wymagałoby zakresu crm:person:delete: nie nadawaj go, Stonekeep niczego tu nie usuwa; na koncie musi być włączone API v2 (Livespace Labs)

**Dokumentacja dostawcy**

- <https://api.docs.livespace.io/getting-started/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/authentication/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/searching/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/pagination/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/conventions/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/errors/>, sprawdzona 2026-12-27
- <https://api.docs.livespace.io/openapi.json>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Dokumentacja podaje liczbę wyników w polu extra.totalCount (najwyżej 10 000), ale nie potwierdziliśmy, że lista osób ją przysyła. Gdy jest, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”.
- API v2 było wersją beta w dniu czytania dokumentacji: adresy i nagłówki limitów mogą się zmienić.
- Klucz znajduje tylko osoby, które widzi w całości. Wpisów ukrytych przed nim Stonekeep nie znajdzie.
- Sprawdzenie klucza czyta dane użytkownika integracji (imię, nazwisko, adres). Nazwy konta dokumentacja nie podaje.
- Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono, ani liczb limitu. Stonekeep przyjmuje tylko pustą listę.
- Osoba zapisana tylko z numerem telefonu nie jest szukana.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Mailchimp (mailchimp)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Subskrybent w wybranych odbiorcach (audience) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Szukamy adresu e-mail osobno w każdej wskazanej liście odbiorców. | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Mailchimp pozwala pobrać dane osoby, ale Stonekeep tego nie robi. | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Wypisanie to nie usunięcie: osoba zostaje w bazie. Stonekeep tego nie robi. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Trwałe usunięcie (delete-permanent): kasuje dane osobowe i blokuje ponowny import. Archiwizacja to co innego. | **Nie wiadomo**. Po usunięciu nie sprawdzamy wyniku. Pewność daje dopiero kolejne uruchomienie. | **Nie wiadomo** |
| Zarchiwizowane kontakty | **Nie wiadomo**. Dokumentacja nie mówi, czy wyszukiwanie ich znajduje. Archiwizacja zostawia dane osoby, więc sprawdź zarchiwizowane kontakty w panelu. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Raporty kampanii | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dane o otwarciach i kliknięciach sprawdź w panelu. |
| Klienci i zamówienia (e-commerce) | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Inne listy odbiorców | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep sprawdza też listy spoza konfiguracji. Gdy osoba tam jest, podaje to i niczego na nich nie zmienia. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Mailchimp ma w liście jeden wpis na adres e-mail zapisany małymi literami, więc wyszukiwanie jest dokładne. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API konta z dostępem do wskazanych list (zakresów nie sprawdzono)

**Dokumentacja dostawcy**

- <https://mailchimp.com/developer/marketing/docs/fundamentals/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/docs/errors/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api-concepts/authentication>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api-concepts/rate-limits-and-timeouts/>, sprawdzona 2026-12-26
- <https://mailchimp.com/help/delete-contacts/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api/lists/list>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api/list-members/delete-list-member/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api/list-members/archive-list-member/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api/list-members/get-member-info/>, sprawdzona 2026-12-26
- <https://mailchimp.com/developer/marketing/api/list-members/add-or-update-list-member/>, sprawdzona 2026-12-15

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie Mailchimpa, nie na prawdziwym koncie.
- „Osoby nie ma w liście” Stonekeep przyjmuje tylko po odpowiedzi 404 w postaci opisanej przez Mailchimpa (tytuł „Resource Not Found”). Strona o błędach podaje ten tytuł, ale nie pokazuje całej odpowiedzi 404. Każda inna odpowiedź 404, na przykład strona serwera pośredniczącego, kończy się wynikiem „nie wiadomo, sprawdź ręcznie”.
- Gdy nie ma osoby w liście, sprawdzamy jeszcze, czy lista istnieje. Przy błędnym identyfikatorze listy wynik to „nie wiadomo”, a nie „osoby nie ma”.
- Raporty kampanii i dane sklepu nie są sprawdzane.
- Dokumentacja Mailchimpa nie mówi, czy wyszukiwanie po adresie znajduje kontakty zarchiwizowane. Sprawdź je w panelu.
- Dokumentacja podaje jeden adres API (api.mailchimp.com). Dla klucza z końcówką centrum danych (np. -us21) Stonekeep używa adresu tego centrum, dla klucza bez końcówki adresu z dokumentacji.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### MailerLite (mailerlite)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Subskrybent w MailerLite | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie „forget” usuwa subskrybenta z konta, a jego dane MailerLite kasuje w ciągu 30 dni. Zwykłe usunięcie (DELETE) zostawia wszystkie dane, więc Stonekeep go nie używa. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (subskrybent) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Dane subskrybenta do czasu, aż MailerLite je skasuje (do 30 dni) | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. MailerLite kasuje dane w ciągu 30 dni od wywołania. API nie pokazuje, czy to już się stało ani czy coś zostaje potem. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token API (Bearer); przestaje działać, gdy konto jego autora zostanie usunięte

**Dokumentacja dostawcy**

- <https://developers.mailerlite.com/getting-started>, sprawdzona 2026-12-27
- <https://developers.mailerlite.com/api/subscribers>, sprawdzona 2026-12-27
- <https://developers.mailerlite.com/api/fields>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Wyszukiwanie tylko po adresie e-mail: dokumentacja nie opisuje szukania po telefonie ani po własnym numerze.
- Dokumentacja nie pokazuje treści odpowiedzi 404, więc Stonekeep nie odróżni „nie ma takiego subskrybenta” od złego adresu wywołania. Przy usuwaniu takie wyszukiwanie zostaje nierozstrzygnięte, a kopii danych po odpowiedzi 404 Stonekeep nie uznaje za pustą: każe sprawdzić w panelu.
- Limit: 120 wywołań na minutę. Po przekroczeniu Stonekeep czeka tyle, ile każe nagłówek Retry-After.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### PayU (payu)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Zapisane karty (tokeny kartowe) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Wymaga e-maila i identyfikatora klienta w Twoim sklepie (extCustomerId) jednocześnie. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Usuwa token karty. Odpowiedź 404 nie jest uznawana za potwierdzenie. | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Po usunięciu lista nie jest czytana ponownie; sprawdzi to następne uruchomienie. | **Nie wiadomo** |
| Zapisane tokeny BLIK | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Tokeny BLIK są na liście metod płatności klienta (według przykładowej odpowiedzi w dokumentacji). Gdy klient ich nie ma, PayU pomija tę listę w odpowiedzi. Stonekeep je tylko liczy. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. PayU nie pozwala usuwać tokenów BLIK przez API. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Zapisane tokeny bankowe (PEX) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Lista pexTokens była w starszej dokumentacji PayU; w opisie API czytanym 2026-12-27 już jej nie ma. Jeśli odpowiedź ją zawiera, Stonekeep liczy tokeny. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Dokumentacja PayU nie opisuje usuwania tokenów bankowych przez API. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy |
| Inne listy tokenów w odpowiedzi PayU, których dokumentacja nie opisuje | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje nazwę pola i liczbę pozycji, niczego z takiej listy nie usuwa i zostawia wniosek otwarty. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zamówienia i płatności | **Dostawca nie opisuje takiej możliwości**. Zamówienie pobiera się po orderId; nie znaleziono wyszukiwania po kliencie. | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Tylko po znanym orderId. | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Zamówienia są zachowywane jako dokumenty księgowe; nie są ruszane. | **Nie wiadomo** | **Nie wiadomo** |
| Prawdziwe dane (środowisko produkcyjne) | **Dostawca nie opisuje takiej możliwości**. Piaskownica (sandbox) ich nie widzi, więc wniosek zostaje wtedy otwarty. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |

**Dopasowanie osoby**

- extCustomerId: Dokładne (identyfikator dostawcy lub dokładny klucz). Identyfikator klienta nadany przez Twój sklep; PayU wystawia na niego token.
- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Podawany razem z extCustomerId; PayU nie opisuje, co się dzieje przy niezgodnym e-mailu.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** Dane dostępowe punktu płatności w PayU (client\_id i client\_secret). Drugi klucz punktu płatności nie jest używany.; Token klienta (trusted\_merchant) dla jego e-maila i identyfikatora w sklepie (extCustomerId): do listy i usuwania tokenów.; Sprawdzenie danych dostępowych nie dotyczy żadnego klienta.

**Dokumentacja dostawcy**

- <https://developers.payu.com/europe/resources/payu-api-ref.yaml>, sprawdzona 2026-12-27
- <https://developers.payu.com/europe/docs/payment-flows/auth-and-order/>, sprawdzona 2026-12-26
- <https://developers.payu.com/europe/docs/payment-solutions/blik/recurring/>, sprawdzona 2026-12-26
- <https://developers.payu.com/europe/docs/testing/sandbox/>, sprawdzona 2026-12-27
- <https://poland.payu.com/privacy-portal/privacy-statement/>, sprawdzona 2026-12-26
- <https://developers.payu.com/europe/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/>, sprawdzona 2026-12-26
- <https://developers.payu.com/europe/api/>, sprawdzona 2026-12-26

**Ograniczenia**

- Opis API PayU (czytany 2026-12-27) wymienia w odpowiedzi z metodami płatności trzy listy: zapisane karty, tokeny BLIK i sposoby płatności dostępne w sklepie. Ta trzecia nie dotyczy osoby. Zapisane tokeny bankowe (pexTokens) były w starszej dokumentacji i Stonekeep nadal je liczy, ale usuwa je człowiek. Każda inna lista tokenów w odpowiedzi zostawia wniosek otwarty: Stonekeep podaje nazwę pola i liczbę pozycji, bez wartości.
- Testy działają na lokalnej atrapie PayU. Na prawdziwym sandboksie PayU (publiczny punkt testowy z dokumentacji, 2026-12-27) sprawdzono tylko logowanie, pustą listę wymyślonego klienta i odmowę usunięcia tokenu, którego klient nie ma. Tego samego dnia sam program zalogował się tam i przeczytał pustą listę kart wymyślonego klienta, raz na próbę i raz naprawdę. Usunięcia prawdziwego tokenu karty nie sprawdzono.
- Lista tokenów liczy się tylko ze statusem SUCCESS i bez pola błędu. Pusta lista obok błędu to „nie wiadomo”, a nie „brak kart”.
- Tokeny BLIK i zamówienia pozostają; wymagają decyzji osoby odpowiedzialnej albo kontaktu z PayU.
- Liczba zamówień klienta nie jest dostępna przez API.
- Dokumentacja PayU zapisuje nazwę pola z numerem klienta na dwa sposoby (extCustomerId i ext\_customer\_id). Stonekeep wysyła oba.
- Sandbox PayU wydaje token także dla numeru klienta, którego nie zna, i odpowiada pustą listą (sprawdzone 2026-12-27; dokumentacja tego nie opisuje). Pusta lista kart dowodzi więc tylko tego, że pod tym numerem i adresem nie ma kart.
- Znane ograniczenie: gdy sklep poda zły numer klienta (extCustomerId), raport mówi „nie znaleziono”, choć karty tej osoby mogą być zapisane pod innym numerem. PayU nie daje sposobu, żeby to odróżnić, więc numer musi pochodzić z bazy sklepu, a nie z pamięci.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Pipedrive (pipedrive)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Osoba kontaktowa w Pipedrive | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie oznacza osobę jako usuniętą, a po 30 dniach Pipedrive usuwa ją trwale. Dokumentacja nie opisuje ani natychmiastowego usunięcia, ani tego, co dzieje się z jej szansami, notatkami i pocztą. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (wpis osoby) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Szanse sprzedaży, aktywności, notatki, poczta i pliki tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia. |
| Wpis osoby do czasu trwałego usunięcia (30 dni) | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Pipedrive trzyma usunięty wpis jeszcze 30 dni. Dokumentacja nie opisuje, jak sprawdzić ani przyspieszyć trwałe usunięcie. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token API użytkownika (x-api-token); widzi tylko to, co widzi ten użytkownik

**Dokumentacja dostawcy**

- <https://developers.pipedrive.com/docs/api/v1/Persons>, sprawdzona 2026-12-27
- <https://developers.pipedrive.com/docs/api/v1/Users>, sprawdzona 2026-12-27
- <https://developers.pipedrive.com/docs/api/v1/openapi-v2.yaml>, sprawdzona 2026-12-27
- <https://pipedrive.readme.io/docs/core-api-concepts-authentication>, sprawdzona 2026-12-27
- <https://pipedrive.readme.io/docs/core-api-concepts-pagination>, sprawdzona 2026-12-27
- <https://pipedrive.readme.io/docs/core-api-concepts-rate-limiting>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Token widzi tylko osoby widoczne dla swojego użytkownika. Wpisów ukrytych przed nim Stonekeep nie znajdzie.
- Dokumentacja nie mówi, czy wyszukiwanie pokazuje osoby już oznaczone jako usunięte, ani po jakim czasie nowy wpis da się wyszukać.
- Wyszukiwanie jest drogie w limicie Pipedrive (20 jednostek) i ograniczone do 10 wywołań na 2 sekundy.
- Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Przelewy24 (przelewy24)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Transakcje | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Tylko po znanym numerze transakcji (sessionId), nie po osobie. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Stonekeep niczego nie usuwa. Wniosek do Przelewy24 wysyła człowiek. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep zgłasza krok ręczny; liczby transakcji nie zna. |
| Aliasy BLIK | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. API pozwala wyszukać aliasy po adresie e-mail. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep przypomina o sprawdzeniu aliasów w Przelewy24. |

**Dopasowanie osoby**

- email: Bez pewności (decyzja należy do człowieka). Stonekeep nie wysyła adresu do Przelewy24 i niczego po nim nie szuka.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** Identyfikator sklepu (posId) i klucz do raportów; używane tylko w testAccess.

**Dokumentacja dostawcy**

- <https://developers.przelewy24.pl/index.php?en>, sprawdzona 2026-12-26
- <https://www.przelewy24.pl/obowiazek-informacyjny-rodo-akceptanci>, sprawdzona 2026-12-26

**Ograniczenia**

- Sprawdzenie dostępu nie potwierdza żadnej operacji na danych osoby.
- Transakcje pozostają w Przelewy24; wniosek o usunięcie danych trzeba wysłać ręcznie.
- Aliasów BLIK Stonekeep nie sprawdza sam; zgłasza je jako krok ręczny.
- Test używa lokalnej atrapy, nie prawdziwego Przelewy24.
- Dokumentacji API Przelewy24 nie udało się odczytać 26.12.2026 (stronę buduje skrypt). Opis pochodzi z odczytu z 15.12.2026.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### SendGrid (sendgrid)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w SendGrid (Marketing Campaigns) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie tylko przyjmuje zadanie usunięcia kontaktu, wykonywane później. Dokumentacja nie pokazuje, jak sprawdzić wynik zadania, ani nie mówi, co zostaje w historii wysyłek. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Adres na listach wypisanych, odbić, blokad i zgłoszeń spamu | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Te listy SendGrid trzyma osobno od kontaktów. Stonekeep ich nie czyta ani nie zmienia. Adres na liście wypisanych chroni osobę przed kolejnymi wiadomościami. |
| Historia wysłanych wiadomości i zdarzeń tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. SendGrid ma osobne żądanie usunięcia danych odbiorcy, wykonywane później. Dokumentacja nie mówi, czy obejmuje ono kontakty i listy wypisanych, ani jak sprawdzić jego wynik. Stonekeep go nie wysyła. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz API z uprawnieniem do Marketing (marketing.read). Dokumentacja podaje, że to uprawnienie pozwala też zapisywać; węższego nie opisuje. Stonekeep niczego tu nie usuwa

**Dokumentacja dostawcy**

- <https://raw.githubusercontent.com/twilio/sendgrid-oai/main/spec/yaml/tsg_mc_contacts_v3.yaml>, sprawdzona 2026-12-27
- <https://raw.githubusercontent.com/twilio/sendgrid-oai/main/spec/yaml/tsg_scopes_v3.yaml>, sprawdzona 2026-12-27
- <https://raw.githubusercontent.com/twilio/sendgrid-oai/main/spec/yaml/tsg_suppressions_v3.yaml>, sprawdzona 2026-12-27
- <https://raw.githubusercontent.com/twilio/sendgrid-oai/main/spec/yaml/tsg_recipients_data_erasure_v3.yaml>, sprawdzona 2026-12-27
- <https://www.twilio.com/docs/sendgrid/api-reference/how-to-use-the-sendgrid-v3-api/authentication.md>, sprawdzona 2026-12-27
- <https://www.twilio.com/docs/sendgrid/api-reference/api-key-permissions.md>, sprawdzona 2026-12-27
- <https://www.twilio.com/docs/sendgrid/ui/managing-contacts/create-and-manage-contacts.md>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Obsługiwany jest adres api.sendgrid.com. Dla kontaktów Marketing Campaigns specyfikacja nie wymienia adresu regionu UE, więc kont regionalnych Stonekeep nie obsługuje.
- Wyszukiwanie obejmuje adres główny i adresy dodatkowe kontaktu. SendGrid trzyma adresy małymi literami.
- Gdy nikogo nie znaleziono, SendGrid odpowiada kodem 404 z listą errors. Stonekeep przyjmuje ją tylko jako listę obiektów z komunikatem (message); odpowiedź 404 w innej postaci (na przykład strona pośrednika) traktuje jako nieznaną. Dokumentacja nie podaje dla tej odpowiedzi żadnego kodu, więc cudzej odpowiedzi 404 o tej samej postaci nie da się od niej odróżnić. Także „nie znaleziono” nigdy nie znaczy „nie ma”.
- Sprawdzenie klucza czyta listę uprawnień klucza, bez danych osób. Nazwy konta Stonekeep nie pokazuje.
- Dokumentacja nie podaje limitów dla wywołań kontaktów ani nagłówka Retry-After.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Shopify (shopify)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Klient w Shopify | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Dokumentacja nie opisuje usuwania przez API. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (klient) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zamówienia tej osoby w Shopify | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep czyta tylko klienta. Zamówienia zostają także po usunięciu danych osobowych w panelu: Shopify zamazuje w nich dane osoby, a nie usuwa sprzedaży. Dane do faktury zostają na okres wymagany przepisami. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token dostępu Admin API aplikacji własnej sklepu z zakresem read\_customers. Zakresu write\_customers nie nadawaj: Stonekeep niczego tu nie usuwa; aplikacja musi mieć dostęp do chronionych danych klientów (imię, adres, e-mail, telefon); bez niego Shopify nie oddaje tych danych

**Dokumentacja dostawcy**

- <https://shopify.dev/docs/api/admin-rest/latest/resources/customer.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/api/admin-rest.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/api/admin-rest/usage/pagination.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/api/admin-rest/latest/resources/shop.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/api/usage/access-scopes.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/api/usage/versioning.md>, sprawdzona 2026-12-27
- <https://shopify.dev/docs/apps/launch/protected-customer-data.md>, sprawdzona 2026-12-27
- <https://help.shopify.com/en/manual/privacy-and-security/privacy/processing-customer-data-requests.md>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Stonekeep używa interfejsu REST Admin API, który Shopify nazywa starszym (legacy) od 1.10.2024. Wersja 2026-10 jest dostępna do 16.10.2027; potem opis trzeba odświeżyć. Shopify nie pozwala już tworzyć nowych aplikacji własnych w panelu sklepu, istniejące zachowują token.
- Dokumentacja nie mówi, czy „email:adres” dopasowuje dokładnie, ani jak porównuje litery. Stonekeep bierze tylko wiersze z tym samym adresem.
- Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w zapytaniu: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.
- Kolejną stronę wyników wskazuje nagłówek Link. Stonekeep bierze z niego tylko znacznik strony i tylko wtedy, gdy odsyłacz prowadzi do tego samego sklepu i tej samej ścieżki; każdy inny kończy odczyt jako „nie wiadomo”.
- Klienta z zamówieniami nie da się usunąć przez ten interfejs, a usunięcie danych osobowych zgłasza się w panelu albo innym interfejsem (GraphQL). Dlatego Stonekeep tu tylko znajduje i kopiuje.
- Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono, ani odpowiedzi bez dostępu do chronionych danych. Stonekeep przyjmuje tylko pustą listę.
- Sprawdzenie klucza czyta numer, nazwę i adres sklepu, bez adresu e-mail właściciela.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### SMSAPI (smsapi)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Kontakt w bazie SMSAPI | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po numerze telefonu. Numery porównuje Stonekeep po cyfrach. Sam numer nie rozstrzyga, czyj jest wpis: Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa kontakt z bazy kontaktów i odpowiada kodem 204. Specyfikacja ma też kosz kontaktów z przywracaniem i nie mówi, czy usunięty kontakt do niego trafia, ani co zostaje w historii wysłanych wiadomości. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym numerem (kontakt) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Kosz kontaktów | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Specyfikacja SMSAPI ma kosz kontaktów z przywracaniem. Nie mówi, czy usunięty kontakt do niego trafia ani jak długo tam leży, a Stonekeep kosza nie czyta i nie opróżnia. |
| Historia wiadomości wysłanych na ten numer i raporty | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja nie pokazuje ani wyszukiwania wysłanych wiadomości po numerze, ani ich usuwania, ani czasu ich przechowywania. |
| Czarna lista i lista wypisanych | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Numer na czarnej liście chroni osobę przed kolejnymi wiadomościami, więc zwykle zostaje. Stonekeep jej nie czyta ani nie zmienia. |

**Dopasowanie osoby**

- phone: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam numer telefonu nie dowodzi, czyj to wpis: jeden numer ma często cała rodzina albo firma. Musi się zgadzać też pełne imię z nazwiskiem i nic nie może przeczyć. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** token OAuth z panelu SMSAPI z dostępem do stref contacts i profile

**Dokumentacja dostawcy**

- <https://www.smsapi.pl/docs>, sprawdzona 2026-12-27
- <https://www.smsapi.pl/rest/specifications/contacts_pl.yml>, sprawdzona 2026-12-27
- <https://www.smsapi.pl/rest/specifications/panel_pl.yml>, sprawdzona 2026-12-27
- <https://www.smsapi.com/docs>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja pokazuje liczbę wyników w polu size, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.
- Sam numer telefonu nie rozstrzyga, czyj jest kontakt. Bez zgodnego imienia i nazwiska Stonekeep zawsze pyta człowieka.
- Numer jest wysyłany z kierunkowym i bez plusa (48 i dziewięć cyfr), jak w przykładach dokumentacji. Kontakt zapisany inaczej może zostać pominięty, dlatego brak wyniku nie znaczy, że kontaktu nie ma.
- Sprawdzenie klucza czyta profil konta (nazwa, adres i numer właściciela). Specyfikacja ma też lżejsze /ping, ale nie opisuje jego odpowiedzi na tyle, by na niej polegać.
- Obsługiwany jest adres api.smsapi.pl. Konta z api.smsapi.com i adres zapasowy api2 nie są obsługiwane.
- Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Domyślnie lista oddaje 5 kontaktów, więc Stonekeep zawsze sam podaje rozmiar strony (100).

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Stripe (stripe)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Klient (obiekt Customer) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po identyfikatorze klienta (dokładnie) albo po e-mailu (filtr z rozróżnianiem wielkości liter). | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Dane klienta można pobrać z API, ale Stonekeep ich nie eksportuje. | **Dostawca nie opisuje takiej możliwości** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep nie usuwa klienta: czyści imię i nazwę, e-mail, telefon, opis, adresy i metadane. Obiekt klienta zostaje w Stripe. | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Po zapisie Stonekeep nie odczytuje klienta ponownie; opiera się na odpowiedzi 2xx. | **Nie wiadomo** |
| Inni klienci z tym samym adresem e-mail | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep szuka ich i podaje, ilu ich jest. Nie zmienia ich, dopóki człowiek nie potwierdzi, że to ta sama osoba. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zapisane metody płatności | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Odłączenie od klienta: metoda nie nadaje się już do płatności, ale jej dane zostają u Stripe. | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Stripe nie opisuje usuwania metody płatności, tylko jej odłączenie. Stonekeep nie usuwa tych danych. | **Nie wiadomo** | **Nie wiadomo** |
| Numery podatkowe klienta | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** |
| Faktury | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Tylko liczone. Faktur się nie zmienia: są zachowywane jako dokumenty księgowe. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo**. Nie jest wykonywane. Zachowanie faktur to decyzja osoby odpowiedzialnej. | **Nie wiadomo** | **Nie wiadomo** |
| Subskrypcje | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Aktywna subskrypcja zatrzymuje usuwanie. Zakończone są tylko liczone. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo**. Stonekeep nie kończy subskrypcji za sklep: zrób to w panelu Stripe. | **Nie wiadomo** | **Nie wiadomo** |
| Płatności i obciążenia przypisane do klienta | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Tylko liczone. Płatności się nie zmienia. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stripe pokazuje je osobno od metod płatności (lista sources klienta). Rachunek bankowy ma tam imię i nazwisko posiadacza, a karta adres. Stonekeep tę listę tylko czyta i liczy: pusta lista znaczy, że nic tam nie ma. Klucz ograniczony bez prawa do tej listy: miejsce zostaje do sprawdzenia przez człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stripe pozwala je odłączyć albo usunąć, ale Stonekeep tego nie robi. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Krok dla człowieka pojawia się tylko wtedy, gdy lista coś zawiera (raport podaje liczbę) albo gdy klucz nie może jej odczytać. |
| Płatności gości (bez obiektu Customer) | **Nie wiadomo**. Brak klienta do wyszukania: Stonekeep takich płatności nie znajdzie. | **Nie wiadomo**. Dokumentacja opisuje eksport gości w panelu Stripe. | **Nie wiadomo** | **Nie wiadomo** | **Dostawca nie opisuje takiej możliwości**. Według dokumentacji Stripe danych gości nie da się usunąć w panelu ani przez API, tylko na prośbę skierowaną do obsługi Stripe. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Każdy raport wymienia je jako sprawę do sprawdzenia w panelu Stripe albo do zatwierdzenia. |

Tego Stonekeep nie sprawdza: Prawdziwe dane (tryb produkcyjny).

**Dopasowanie osoby**

- customerId: Dokładne (identyfikator dostawcy lub dokładny klucz). Identyfikator klienta Stripe wskazuje jeden obiekt.
- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Filtr po e-mailu rozróżnia wielkość liter i nie obejmuje płatności gości, więc wynik może być niepełny. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** Klucz tajny (sk\_) albo ograniczony (rk\_); klucze live wymagają allowLiveMode.; Klucz ograniczony: Customers (zapis), PaymentMethods (zapis), Tax IDs (zapis), Invoices, Subscriptions, Charges i PaymentIntents (odczyt). Zapis obejmuje odczyt. Nazwy zasobów w panelu Stripe mogą się różnić.; Lista kart i rachunków zapisanych starszym sposobem (sources klienta) wymaga prawa odczytu, którego nazwy w panelu Stripe nie potwierdziliśmy. Bez niego program mówi, że tego miejsca nie sprawdził.; Próba na sucho i sprawdzenie klucza korzystają tylko z odczytu.

**Dokumentacja dostawcy**

- <https://docs.stripe.com/api/authentication>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/errors>, sprawdzona 2026-12-26
- <https://docs.stripe.com/error-codes>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/pagination>, sprawdzona 2026-12-26
- <https://docs.stripe.com/payments/payment-methods/migrate-from-legacy-cards-sources>, sprawdzona 2026-12-27
- <https://docs.stripe.com/api/customer_bank_accounts/list>, sprawdzona 2026-12-27
- <https://docs.stripe.com/api/customers/object>, sprawdzona 2026-12-27
- <https://docs.stripe.com/api/cash_balance/object>, sprawdzona 2026-12-27
- <https://docs.stripe.com/api/idempotent_requests>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/versioning>, sprawdzona 2026-12-26
- <https://docs.stripe.com/rate-limits>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customers/retrieve>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/subscriptions/object>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/invoices/object>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/accounts/retrieve>, sprawdzona 2026-12-26
- <https://docs.stripe.com/privacy/redaction>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customers/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customers/update>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customers/delete>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customers/object>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/payment_methods/detach>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/payment_methods/customer_list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/payment_methods/object>, sprawdzona 2026-12-15
- <https://docs.stripe.com/api/customer_tax_ids/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/invoices/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/charges/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/payment_intents/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/customer_tax_ids/delete>, sprawdzona 2026-12-26
- <https://docs.stripe.com/api/subscriptions/list>, sprawdzona 2026-12-26
- <https://docs.stripe.com/payments/checkout/guest-customers>, sprawdzona 2026-12-26
- <https://docs.stripe.com/keys/restricted-api-keys>, sprawdzona 2026-12-26

**Ograniczenia**

- Wszystkie testy działają na lokalnej atrapie Stripe, nie na prawdziwym Stripe.
- Klient z odpowiedzi na wyszukiwanie po adresie musi mieć ten adres, a faktura, subskrypcja i płatność muszą należeć do klienta, o którego pytano. Inna odpowiedź, także lista z polem błędu, kończy się wynikiem „nie wiadomo, sprawdź ręcznie” i niczego nie zmienia.
- Klient nie jest usuwany. Stonekeep czyści imię, e-mail, telefon, opis, adresy i metadane, a identyfikator klienta, historia i dane w fakturach mogą zostać w Stripe. To, co zostaje, nadal może być danymi osobowymi.
- Pola „nazwa osoby” (individual\_name) i „nazwa firmy” (business\_name) są czyszczone, gdy są wypełnione.
- Dokumentacja Stripe nie mówi, że pusta wartość czyści pola klienta inne niż metadane. Dlatego zmiana liczy się dopiero wtedy, gdy odpowiedź Stripe pokazuje te pola puste.
- Płatności i obciążenia są tylko liczone. Płatności gości nie da się wyszukać po kliencie: trzeba je sprawdzić w panelu.
- Inni klienci z tym samym adresem e-mail są wymieniani, ale bez potwierdzenia człowieka nie są zmieniani.
- Stripe opisuje własne narzędzie do trwałej redakcji danych (Redaction Jobs: wersja próbna, dostęp na wniosek). Stonekeep go nie używa.
- Brak odczytu kontrolnego po zapisie.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### User.com (usercom)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Profil osoby w User.com | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa profil osoby. Dokumentacja API nie mówi, co dzieje się z jej rozmowami, zgłoszeniami i szansami sprzedaży ani czy usunięcie jest natychmiastowe; rozmów przez API usunąć się nie da. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (profil osoby) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Rozmowy, zgłoszenia, szanse sprzedaży i notatki tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja nie mówi, co zostaje po usunięciu profilu, a rozmów przez API usunąć się nie da. Stonekeep ich nie czyta ani nie zmienia. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz Public API o zakresie Read Only (sam odczyt); klucz o zakresie Write Only niczego nie znajdzie

**Dokumentacja dostawcy**

- <https://apidocs.user.com/guides/api/basic-api-usage>, sprawdzona 2026-12-27
- <https://apidocs.user.com/guides/api/token-authentication>, sprawdzona 2026-12-27
- <https://apidocs.user.com/api/application/application-info>, sprawdzona 2026-12-27
- <https://apidocs.user.com/api/users/find-user-by-email>, sprawdzona 2026-12-27
- <https://apidocs.user.com/api/users/get-single-user-details>, sprawdzona 2026-12-27
- <https://apidocs.user.com/api/users/delete-user>, sprawdzona 2026-12-27
- <https://apidocs.user.com/guides/api/rate-limits>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Sprawdzenie klucza czyta dane aplikacji, a razem z nimi listę pracowników obsługi (imię i adres). Lżejszego wywołania dokumentacja nie podaje; Stonekeep tej listy nie zapisuje.
- Dokumentacja nie mówi, czy wyszukiwanie po adresie rozróżnia wielkość liter. Stonekeep pyta o adres w kilku zapisach i przyjmuje tylko profile z dokładnie tym adresem.
- Limit to 10 wywołań na sekundę na całe konto, wspólny dla wszystkich kluczy.
- Profil znaleziony tylko po numerze telefonu albo własnym identyfikatorze nie jest szukany.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### WooCommerce (woocommerce)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Konto klienta w WooCommerce | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa konto klienta trwale (kosza nie ma). Dokumentacja nie mówi, co dzieje się z jego zamówieniami. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (konto klienta) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Zamówienia z danymi do faktury i dostawy, także gości | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Zamówienie trzyma własną kopię danych (adres, telefon, adres IP). Dokumentacja REST nie ma wywołania, które je anonimizuje, ani wyszukiwania zamówień gościa po adresie e-mail. |
| Opinie o produktach podpisane adresem tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Dokumentacja opisuje wyszukiwanie opinii po adresie autora. Stonekeep go nie wywołuje. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klucz REST API sklepu z prawem odczytu (Consumer Key i Consumer Secret); do usuwania potrzebne byłoby prawo zapisu

**Dokumentacja dostawcy**

- <https://woocommerce.github.io/woocommerce-rest-api-docs/>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Stonekeep łączy się tylko przez https. Sklep bez https wymaga innego logowania (OAuth 1.0a), którego Stonekeep nie obsługuje.
- Dokumentacja nie podaje żadnego numeru sklepu, więc Stonekeep nie potwierdzi sam, że klucz otwiera właściwy sklep.
- Dokumentacja nie mówi, czy filtr po adresie obejmuje adres do faktury ani jak porównuje litery.
- Sklep w podkatalogu albo ze zmienionym adresem wp-json nie jest obsługiwany.
- Klucz sprawdzany jest odczytem stanu systemu sklepu (system\_status). Dokumentacja nie mówi, jak ciężkie jest to wywołanie, a lżejszego, które wymaga klucza i nie pokazuje danych żadnej osoby, nie podaje.
- Dokumentacja nie opisuje odpowiedzi 403 i 429 ani limitów.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.

### Zendesk (zendesk)

| Rodzaj danych | Wyszukiwanie | Eksport danych | Ograniczenie przetwarzania | Wypisanie z wiadomości | Usunięcie danych | Potwierdzenie zmiany | Krok ręczny |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Użytkownik w Zendesk | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta. | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy | **Nie wiadomo** | **Nie wiadomo** | **API dostawcy na to pozwala, Stonekeep jeszcze nie**. Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny. Według dokumentacji: wywołanie usuwa użytkownika z listy, ale Zendesk sam podaje, że dla RODO potrzebny jest drugi krok: trwałe usunięcie z listy usuniętych użytkowników. Tego drugiego kroku Stonekeep nie wykonuje. | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka. |
| Inne wpisy z tym samym adresem (użytkownik) | **Automatycznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka. | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** |
| Lista usuniętych użytkowników Zendesk | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Po zwykłym usunięciu użytkownik zostaje na liście usuniętych, dopóki ktoś nie usunie go trwale. Stonekeep tej listy nie czyta i nie zmienia. |
| Zgłoszenia i komentarze tej osoby | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Nie wiadomo** | **Ręcznie**. sprawdzono: tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy. Stonekeep czyta tylko użytkownika. Przeczytane strony dokumentacji nie mówią, co dzieje się ze zgłoszeniami i komentarzami po usunięciu użytkownika. |

**Dopasowanie osoby**

- email: Prawdopodobne (wymaga potwierdzenia przez człowieka). Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.

**Próba bez zmian.** Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.

**Uprawnienia danych dostępowych.** klient OAuth typu poufnego z przepływem client credentials: identyfikator klienta jako klucz i jego sekret jako drugi sekret; zakresy users:read i account\_settings:read, tylko do odczytu. Zakresu users:write nie nadawaj: Stonekeep niczego tu nie usuwa

**Dokumentacja dostawcy**

- <https://developer.zendesk.com/zendesk/oas.yaml>, sprawdzona 2026-12-27
- <https://developer.zendesk.com/api-reference/introduction/security-and-auth/>, sprawdzona 2026-12-27
- <https://developer.zendesk.com/api-reference/introduction/pagination/>, sprawdzona 2026-12-27
- <https://developer.zendesk.com/api-reference/introduction/rate-limits/>, sprawdzona 2026-12-27
- <https://developer.zendesk.com/api-reference/introduction/requests/>, sprawdzona 2026-12-27
- <https://support.zendesk.com/hc/en-us/articles/4408886879258>, sprawdzona 2026-12-27

**Ograniczenia**

- Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.
- Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.
- Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.
- Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.
- Dokumentacja pokazuje liczbę wyników w polu count, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.
- Zapytanie „email:adres” jest złożone z dwóch stron dokumentacji (opis wywołania i opis składni wyszukiwania); w całości nie pokazuje go żadna. Nie wiadomo też, czy dopasowanie jest dokładne, więc Stonekeep bierze tylko wiersze z tym samym adresem.
- Wyszukiwanie pokazuje adres do powiadomień. Użytkownik, który ma ten adres jako dodatkowy, może zostać pominięty: sprawdź go ręcznie.
- Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w zapytaniu: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.
- Token jest pobierany na czas jednego uruchomienia i nigdzie nie jest zapisywany. Gdy Zendesk go odrzuci, Stonekeep prosi o nowy jeden raz.
- Sprawdzenie klucza czyta ustawienia konta, bez danych osób. Wywołanie „kim jestem” Zendesk pozwala też bez logowania, więc niczego by nie dowodziło. Nazwy konta Stonekeep nie pokazuje.
- Dokumentacja nie opisuje odpowiedzi na zły sekret ani na brak wyników. Zendesk wydaje token także dla nieznanego zakresu i odmawia dopiero przy wywołaniu (403).
- Wyszukiwanie oddaje najwyżej 10 000 rekordów na zapytanie.

**Rola w rozumieniu RODO.** Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.
<!-- generated:capabilities:end -->
