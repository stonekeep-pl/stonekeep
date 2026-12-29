import type { PluginCapabilities } from '../capabilities.js';
import { withConnectorRun } from '../connector-runs.js';
import { CONNECTOR_RUNS } from './connector-runs.js';

/**
 * PayU (Poland), as implemented in `plugins/payu.ts`. `verified: 'mock'` means msw handlers in
 * `test/coverage.test.ts` only; it says nothing about how the real PayU behaves. The contract check
 * ran once on the public sandbox of PayU (2026-12-27): the login, an empty list of an invented
 * customer and a refused deletion were seen there. The plugin itself ran there on the same day and
 * read that empty list (`connector-runs.ts`). No operation was run on a stored card, so every
 * `verified` stays `mock`.
 * Docs compared again on 2026-12-26, the API reference in full (see `assumptions.ts`).
 */
/** What is declared by hand. No `verified` here is above `mock`. */
export const payuDeclared: PluginCapabilities = {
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
            'Tokeny BLIK są na liście metod płatności klienta (według przykładowej odpowiedzi w dokumentacji). Gdy klient ich nie ma, PayU pomija tę listę w odpowiedzi. Stonekeep je tylko liczy.',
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
            'Według dokumentacji PayU kupujący może sam usunąć token BLIK w aplikacji swojego banku. Napisz mu to w odpowiedzi na wniosek.',
            'Jeśli osoba chce, żeby PayU usunęło jej dane, wskaż jej formularz prywatności PayU (poland.payu.com/privacy-form) albo wyślij prośbę kontaktem z umowy. Podaj identyfikator klienta w sklepie (extCustomerId), nie cały wniosek.',
            'Zapisz, co i kiedy przekazano, oraz numer zgłoszenia, jeśli jest. Wniosek zostaje otwarty, dopóki człowiek tego nie potwierdzi.',
          ],
        },
      },
    },
    {
      resource: 'pex_token',
      labelPl: 'Zapisane tokeny bankowe (PEX)',
      operations: {
        search: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Lista pexTokens była w starszej dokumentacji PayU; w opisie API czytanym 2026-12-27 już jej nie ma. Jeśli odpowiedź ją zawiera, Stonekeep liczy tokeny.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'Dokumentacja PayU nie opisuje usuwania tokenów bankowych przez API.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          stepsPl: [
            'Sprawdź w panelu PayU zapisane metody płatności tego klienta i usuń token bankowy, jeśli panel na to pozwala.',
            'Jeśli panel na to nie pozwala, wyślij prośbę kontaktem z umowy z PayU. Podaj identyfikator klienta w sklepie (extCustomerId), nie cały wniosek.',
            'Zapisz, co i kiedy zrobiono. Wniosek zostaje otwarty, dopóki człowiek tego nie potwierdzi.',
          ],
        },
      },
    },
    {
      resource: 'other_token',
      labelPl: 'Inne listy tokenów w odpowiedzi PayU, których dokumentacja nie opisuje',
      operations: {
        search: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Stonekeep podaje nazwę pola i liczbę pozycji, niczego z takiej listy nie usuwa i zostawia wniosek otwarty.',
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
    // The description file behind the API reference: which lists the answer of paymethods holds.
    {
      url: 'https://developers.payu.com/europe/resources/payu-api-ref.yaml',
      checkedOn: '2026-12-27',
    },
    {
      url: 'https://developers.payu.com/europe/docs/payment-flows/auth-and-order/',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://developers.payu.com/europe/docs/payment-solutions/blik/recurring/',
      checkedOn: '2026-12-26',
    },
    { url: 'https://developers.payu.com/europe/docs/testing/sandbox/', checkedOn: '2026-12-27' },
    { url: 'https://poland.payu.com/privacy-portal/privacy-statement/', checkedOn: '2026-12-26' },
    {
      url: 'https://developers.payu.com/europe/docs/payment-solutions/cards/tokenization/retrieve-and-delete-token/',
      checkedOn: '2026-12-26',
    },
    { url: 'https://developers.payu.com/europe/api/', checkedOn: '2026-12-26' },
  ],
  limitsPl: [
    'Opis API PayU (czytany 2026-12-27) wymienia w odpowiedzi z metodami płatności trzy listy: zapisane karty, tokeny BLIK i sposoby płatności dostępne w sklepie. Ta trzecia nie dotyczy osoby. Zapisane tokeny bankowe (pexTokens) były w starszej dokumentacji i Stonekeep nadal je liczy, ale usuwa je człowiek. Każda inna lista tokenów w odpowiedzi zostawia wniosek otwarty: Stonekeep podaje nazwę pola i liczbę pozycji, bez wartości.',
    'Testy działają na lokalnej atrapie PayU. Na prawdziwym sandboksie PayU (publiczny punkt testowy z dokumentacji, 2026-12-27) sprawdzono tylko logowanie, pustą listę wymyślonego klienta i odmowę usunięcia tokenu, którego klient nie ma. Tego samego dnia sam program zalogował się tam i przeczytał pustą listę kart wymyślonego klienta, raz na próbę i raz naprawdę. Usunięcia prawdziwego tokenu karty nie sprawdzono.',
    'Lista tokenów liczy się tylko ze statusem SUCCESS i bez pola błędu. Pusta lista obok błędu to „nie wiadomo”, a nie „brak kart”.',
    'Tokeny BLIK i zamówienia pozostają; wymagają decyzji osoby odpowiedzialnej albo kontaktu z PayU.',
    'Liczba zamówień klienta nie jest dostępna przez API.',
    'Dokumentacja PayU zapisuje nazwę pola z numerem klienta na dwa sposoby (extCustomerId i ext_customer_id). Stonekeep wysyła oba.',
    'Sandbox PayU wydaje token także dla numeru klienta, którego nie zna, i odpowiada pustą listą (sprawdzone 2026-12-27; dokumentacja tego nie opisuje). Pusta lista kart dowodzi więc tylko tego, że pod tym numerem i adresem nie ma kart.',
    'Znane ograniczenie: gdy sklep poda zły numer klienta (extCustomerId), raport mówi „nie znaleziono”, choć karty tej osoby mogą być zapisane pod innym numerem. PayU nie daje sposobu, żeby to odróżnić, więc numer musi pochodzić z bazy sklepu, a nie z pamięci.',
  ],
  contractSeen: [
    {
      on: '2026-12-27',
      wherePl: 'na publicznym sandboksie PayU',
      scopePl:
        'logowanie, pusta lista kart wymyślonego klienta i odmowa usunięcia cudzego tokenu, bez usunięcia prawdziwego tokenu karty',
    },
  ],
  gdprRole: 'to_be_assessed',
};

/** The declaration with what a recorded run of the connector on a test account showed, if there is one. */
export const payuCapabilities: PluginCapabilities = withConnectorRun(
  payuDeclared,
  'payu',
  CONNECTOR_RUNS.payu,
);
