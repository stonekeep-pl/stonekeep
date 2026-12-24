import type { PluginCapabilities } from '../capabilities.js';

/**
 * PayU (Poland), as implemented in `plugins/payu.ts`. `verified: 'mock'` means msw handlers in
 * `test/coverage.test.ts` only; it says nothing about how the real PayU behaves.
 * Docs read on 2026-12-15. The API reference was read only in part (first 100000 of 143560
 * characters), so `not_documented` below means "not found in what was read".
 */
export const payuCapabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'PayU',
  resources: [
    {
      resource: 'card_token',
      labelPl: 'Zapisane karty (tokeny kartowe)',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Wymaga e-maila i identyfikatora klienta w Twoim sklepie (extCustomerId) jednocześnie.',
        },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Usuwa token karty. Odpowiedź 404 nie jest uznawana za potwierdzenie.',
        },
        confirm: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Po usunięciu lista nie jest czytana ponownie; sprawdzi to następne uruchomienie.',
        },
      },
    },
    {
      resource: 'blik_token',
      labelPl: 'Zapisane tokeny BLIK',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Tokeny BLIK są na liście metod płatności klienta (według przykładowej odpowiedzi w dokumentacji). Stonekeep je tylko liczy.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'PayU nie pozwala usuwać tokenów BLIK przez API.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          stepsPl: [
            'Napisz do obsługi PayU kontaktem z umowy albo z panelu.',
            'Poproś o usunięcie zapisanych tokenów BLIK tego klienta. Podaj jego identyfikator w sklepie (extCustomerId), nie cały wniosek.',
            'Po odpowiedzi zapisz numer zgłoszenia i datę.',
          ],
        },
      },
    },
    {
      resource: 'order',
      labelPl: 'Zamówienia i płatności',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'Zamówienie pobiera się po orderId; nie znaleziono wyszukiwania po kliencie.',
        },
        export: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Tylko po znanym orderId.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'Zamówienia są zachowywane jako dokumenty księgowe; nie są ruszane.',
        },
      },
    },
    {
      resource: 'live_data',
      labelPl: 'Prawdziwe dane (środowisko produkcyjne)',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'Piaskownica (sandbox) ich nie widzi, więc wniosek zostaje wtedy otwarty.',
        },
      },
    },
  ],
  matching: [
    {
      field: 'extCustomerId',
      trust: 'exact',
      notePl: 'Identyfikator klienta nadany przez Twój sklep; PayU wystawia na niego token.',
    },
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Podawany razem z extCustomerId; PayU nie opisuje, co się dzieje przy niezgodnym e-mailu.',
    },
  ],
  permissions: [
    'Dane dostępowe punktu płatności w PayU (client_id i client_secret). Drugi klucz punktu płatności nie jest używany.',
    'Token klienta (trusted_merchant) dla jego e-maila i identyfikatora w sklepie (extCustomerId): do listy i usuwania tokenów.',
    'Sprawdzenie danych dostępowych nie dotyczy żadnego klienta.',
  ],
  dryRun: 'reads_only',
  docs: [
    {
      url: 'https://developers.payu.com/europe/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/',
      checkedOn: '2026-12-15',
    },
    { url: 'https://developers.payu.com/europe/api/', checkedOn: '2026-12-15' },
  ],
  limitsPl: [
    'Wszystkie testy działają na lokalnej atrapie PayU, nie na prawdziwym PayU.',
    'Tokeny BLIK i zamówienia pozostają; wymagają decyzji osoby odpowiedzialnej albo kontaktu z PayU.',
    'Liczba zamówień klienta nie jest dostępna przez API.',
    'Dokumentacja referencyjna została przeczytana tylko w części.',
  ],
  gdprRole: 'to_be_assessed',
};
