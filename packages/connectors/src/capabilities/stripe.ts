import type { PluginCapabilities } from '../capabilities.js';

/**
 * Stripe, as implemented in `plugins/stripe.ts`. `verified: 'mock'` means the local FakeStripe in
 * `test/fakes.ts` only; it says nothing about how the real Stripe behaves.
 * Docs compared again on 2026-12-26 (see `assumptions.ts`); pages not listed in `docs` were not read.
 */
export const stripeCapabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'Stripe',
  resources: [
    {
      resource: 'customer',
      labelPl: 'Klient (obiekt Customer)',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Po identyfikatorze klienta (dokładnie) albo po e-mailu (filtr z rozróżnianiem wielkości liter).',
        },
        export: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Dane klienta można pobrać z API, ale Stonekeep ich nie eksportuje.',
        },
        restrict: { api: 'not_documented', implemented: false, verified: 'none' },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Stonekeep nie usuwa klienta: czyści imię i nazwę, e-mail, telefon, opis, adresy i metadane. Obiekt klienta zostaje w Stripe.',
        },
        confirm: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Po zapisie Stonekeep nie odczytuje klienta ponownie; opiera się na odpowiedzi 2xx.',
        },
      },
    },
    {
      resource: 'other_customer',
      labelPl: 'Inni klienci z tym samym adresem e-mail',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Stonekeep szuka ich i podaje, ilu ich jest. Nie zmienia ich, dopóki człowiek nie potwierdzi, że to ta sama osoba.',
        },
      },
    },
    {
      resource: 'payment_method',
      labelPl: 'Zapisane metody płatności',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        restrict: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Odłączenie od klienta: metoda nie nadaje się już do płatności, ale jej dane zostają u Stripe.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Stripe nie opisuje usuwania metody płatności, tylko jej odłączenie. Stonekeep nie usuwa tych danych.',
        },
        confirm: { api: 'unknown', implemented: false, verified: 'none' },
      },
    },
    {
      resource: 'tax_id',
      labelPl: 'Numery podatkowe klienta',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        erase: { api: 'documented', implemented: true, verified: 'mock' },
        confirm: { api: 'unknown', implemented: false, verified: 'none' },
      },
    },
    {
      resource: 'invoice',
      labelPl: 'Faktury',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Tylko liczone. Faktur się nie zmienia: są zachowywane jako dokumenty księgowe.',
        },
        export: { api: 'unknown', implemented: false, verified: 'none' },
        erase: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Nie jest wykonywane. Zachowanie faktur to decyzja osoby odpowiedzialnej.',
        },
      },
    },
    {
      resource: 'subscription',
      labelPl: 'Subskrypcje',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Aktywna subskrypcja zatrzymuje usuwanie. Zakończone są tylko liczone.',
        },
        erase: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Stonekeep nie kończy subskrypcji za sklep: zrób to w panelu Stripe.',
        },
      },
    },
    {
      resource: 'payment',
      labelPl: 'Płatności i obciążenia przypisane do klienta',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Tylko liczone. Płatności się nie zmienia.',
        },
        export: { api: 'unknown', implemented: false, verified: 'none' },
        erase: { api: 'unknown', implemented: false, verified: 'none' },
      },
    },
    {
      resource: 'legacy_source',
      labelPl: 'Karty, rachunki bankowe i źródła płatności zapisane starszym sposobem (Sources)',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Stripe pokazuje je osobno od metod płatności (lista sources klienta). Rachunek bankowy ma tam imię i nazwisko posiadacza, a karta adres. Stonekeep tę listę tylko czyta i liczy: pusta lista znaczy, że nic tam nie ma. Klucz ograniczony bez prawa do tej listy: miejsce zostaje do sprawdzenia przez człowieka.',
        },
        erase: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Stripe pozwala je odłączyć albo usunąć, ale Stonekeep tego nie robi.',
        },
        manual: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Krok dla człowieka pojawia się tylko wtedy, gdy lista coś zawiera (raport podaje liczbę) albo gdy klucz nie może jej odczytać.',
          stepsPl: [
            'Otwórz klienta w panelu Stripe i znajdź w sekcji metod płatności karty, rachunki bankowe i źródła dodane starszym sposobem. Raport podaje, ile ich jest.',
            'Usuń te, które należą do tej osoby.',
            'Zapisz, co i kiedy usunięto. Jeśli raport mówi, że listy nie dało się odczytać, dodaj kluczowi prawo odczytu albo sprawdź to miejsce w panelu.',
          ],
        },
      },
    },
    {
      resource: 'guest_payment',
      labelPl: 'Płatności gości (bez obiektu Customer)',
      operations: {
        search: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Brak klienta do wyszukania: Stonekeep takich płatności nie znajdzie.',
        },
        export: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Dokumentacja opisuje eksport gości w panelu Stripe.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Według dokumentacji Stripe danych gości nie da się usunąć w panelu ani przez API, tylko na prośbę skierowaną do obsługi Stripe.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Każdy raport wymienia je jako sprawę do sprawdzenia w panelu Stripe albo do zatwierdzenia.',
          stepsPl: [
            'Wyszukaj w panelu Stripe adres e-mail tej osoby wśród płatności bez konta klienta.',
            'Jeśli są takie płatności, zapisz ich liczbę i ustal z osobą odpowiedzialną, co zostaje.',
            'Jeśli mają zniknąć, poproś o to obsługę Stripe z panelu: podaj, że chodzi o dane gościa, i identyfikatory płatności. Zapisz numer zgłoszenia, datę i odpowiedź. Wniosek zostaje otwarty, dopóki człowiek tego nie potwierdzi.',
            'Jeśli sklep nie sprzedaje gościom, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
          ],
        },
      },
    },
    {
      resource: 'live_data',
      labelPl: 'Prawdziwe dane (tryb produkcyjny)',
      operations: {
        search: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Klucz testowy ich nie widzi, więc wniosek zostaje wtedy otwarty.',
        },
      },
    },
  ],
  matching: [
    {
      field: 'customerId',
      trust: 'exact',
      notePl: 'Identyfikator klienta Stripe wskazuje jeden obiekt.',
    },
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Filtr po e-mailu rozróżnia wielkość liter i nie obejmuje płatności gości, więc wynik może być niepełny. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  permissions: [
    'Klucz tajny (sk_) albo ograniczony (rk_); klucze live wymagają allowLiveMode.',
    'Klucz ograniczony: Customers (zapis), PaymentMethods (zapis), Tax IDs (zapis), Invoices, Subscriptions, Charges i PaymentIntents (odczyt). Zapis obejmuje odczyt. Nazwy zasobów w panelu Stripe mogą się różnić.',
    'Lista kart i rachunków zapisanych starszym sposobem (sources klienta) wymaga prawa odczytu, którego nazwy w panelu Stripe nie potwierdziliśmy. Bez niego program mówi, że tego miejsca nie sprawdził.',
    'Próba na sucho i sprawdzenie klucza korzystają tylko z odczytu.',
  ],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://docs.stripe.com/api/authentication', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/errors', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/error-codes', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/pagination', checkedOn: '2026-12-26' },
    // Cards and bank accounts saved the older way stand in a list of their own.
    {
      url: 'https://docs.stripe.com/payments/payment-methods/migrate-from-legacy-cards-sources',
      checkedOn: '2026-12-27',
    },
    { url: 'https://docs.stripe.com/api/customer_bank_accounts/list', checkedOn: '2026-12-27' },
    // `sources` of a customer: a list object with `has_more` and its own `url`.
    { url: 'https://docs.stripe.com/api/customers/object', checkedOn: '2026-12-27' },
    { url: 'https://docs.stripe.com/api/cash_balance/object', checkedOn: '2026-12-27' },
    { url: 'https://docs.stripe.com/api/idempotent_requests', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/versioning', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/rate-limits', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customers/retrieve', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/subscriptions/object', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/invoices/object', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/accounts/retrieve', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/privacy/redaction', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customers/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customers/update', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customers/delete', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customers/object', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/payment_methods/detach', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/payment_methods/customer_list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/payment_methods/object', checkedOn: '2026-12-15' },
    { url: 'https://docs.stripe.com/api/customer_tax_ids/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/invoices/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/charges/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/payment_intents/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/customer_tax_ids/delete', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/api/subscriptions/list', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/payments/checkout/guest-customers', checkedOn: '2026-12-26' },
    { url: 'https://docs.stripe.com/keys/restricted-api-keys', checkedOn: '2026-12-26' },
  ],
  limitsPl: [
    'Wszystkie testy działają na lokalnej atrapie Stripe, nie na prawdziwym Stripe.',
    'Klient z odpowiedzi na wyszukiwanie po adresie musi mieć ten adres, a faktura, subskrypcja i płatność muszą należeć do klienta, o którego pytano. Inna odpowiedź, także lista z polem błędu, kończy się wynikiem „nie wiadomo, sprawdź ręcznie” i niczego nie zmienia.',
    'Klient nie jest usuwany. Stonekeep czyści imię, e-mail, telefon, opis, adresy i metadane, a identyfikator klienta, historia i dane w fakturach mogą zostać w Stripe. To, co zostaje, nadal może być danymi osobowymi.',
    'Pola „nazwa osoby” (individual_name) i „nazwa firmy” (business_name) są czyszczone, gdy są wypełnione.',
    'Dokumentacja Stripe nie mówi, że pusta wartość czyści pola klienta inne niż metadane. Dlatego zmiana liczy się dopiero wtedy, gdy odpowiedź Stripe pokazuje te pola puste.',
    'Płatności i obciążenia są tylko liczone. Płatności gości nie da się wyszukać po kliencie: trzeba je sprawdzić w panelu.',
    'Inni klienci z tym samym adresem e-mail są wymieniani, ale bez potwierdzenia człowieka nie są zmieniani.',
    'Stripe opisuje własne narzędzie do trwałej redakcji danych (Redaction Jobs: wersja próbna, dostęp na wniosek). Stonekeep go nie używa.',
    'Brak odczytu kontrolnego po zapisie.',
  ],
  gdprRole: 'to_be_assessed',
};
