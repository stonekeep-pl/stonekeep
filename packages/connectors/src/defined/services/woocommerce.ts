import type { ServiceDefinitionInput } from '../schema.js';

const READ = '2026-12-27';

/**
 * WooCommerce REST API v3, on the shop's own host. A customer account can be found by its address and
 * deleted; the orders stay with the billing data, and the documentation has no call that empties them
 * or finds the orders of a guest by an address.
 */
export const woocommerce: ServiceDefinitionInput = {
  version: 1,
  id: 'woocommerce',
  labelPl: 'WooCommerce',
  descriptionEn: 'WooCommerce: the customer account with this address',
  host: '{shopHost}',
  settings: {
    shopHost: {
      form: 'host',
      labelPl: 'adres sklepu bez https://, np. sklep.example',
      labelEn: 'the address of the shop without https://, e.g. shop.example',
    },
  },
  auth: { kind: 'basic', second: true },
  // The documentation names no lighter call that needs the key and holds no person: a page of one
  // customer would read somebody's record, and the index needs no key at all.
  check: { path: '/wp-json/wc/v3/system_status' },
  record: {
    resource: 'customer',
    labelPl: 'Konto klienta w WooCommerce',
    recordPl: 'konto klienta',
    lookPl: 'WooCommerce, Klienci, wyszukiwanie po adresie',
    find: {
      by: 'email',
      path: '/wp-json/wc/v3/customers',
      query: { email: '{value}', role: 'all' },
      result: 'list',
      // The documentation names 10 as the default and no largest page.
      paging: { kind: 'page', param: 'page', sizeParam: 'per_page', size: 10 },
      fields: {
        id: 'id',
        value: ['email', 'billing.email'],
        name: [
          ['first_name', 'last_name'],
          ['billing.first_name', 'billing.last_name'],
        ],
        phones: ['billing.phone'],
      },
    },
    read: { path: '/wp-json/wc/v3/customers/{id}', idAt: 'id', notFound: { status: 404 } },
    missingPl: [
      'zamówienia tej osoby z danymi do faktury i dostawy, także złożone bez konta',
      'opinie o produktach i pliki do pobrania',
    ],
    erase: {
      method: 'DELETE',
      path: '/wp-json/wc/v3/customers/{id}',
      query: { force: 'true' },
      success: [200],
      readBack: true,
      meansPl:
        'wywołanie usuwa konto klienta trwale (kosza nie ma). Dokumentacja nie mówi, co dzieje się z jego zamówieniami.',
    },
    manualPl: [
      'W panelu sklepu otwórz WooCommerce, Klienci i wyszukaj adres e-mail tej osoby.',
      'Najpierw wykonaj krok o zamówieniach: po usunięciu konta trudniej je znaleźć.',
      'Usuń konto klienta. Zapisz datę i kto to zrobił.',
    ],
  },
  staying: [
    {
      resource: 'order',
      labelPl: 'Zamówienia z danymi do faktury i dostawy, także gości',
      reasonPl:
        'Zamówienie trzyma własną kopię danych (adres, telefon, adres IP). Dokumentacja REST nie ma wywołania, które je anonimizuje, ani wyszukiwania zamówień gościa po adresie e-mail.',
      stepsPl: [
        'W panelu sklepu otwórz WooCommerce, Zamówienia i wyszukaj adres e-mail tej osoby, także wśród zamówień bez konta.',
        'Zdecyduj z księgowością, które zamówienia trzeba zachować jako dowody sprzedaży i jak długo.',
        'W pozostałych usuń dane osobowe w panelu sklepu i zapisz, ile zamówień zmieniono.',
      ],
      missingPl: 'zamówienia tej osoby w WooCommerce',
    },
    {
      resource: 'review',
      labelPl: 'Opinie o produktach podpisane adresem tej osoby',
      reasonPl:
        'Dokumentacja opisuje wyszukiwanie opinii po adresie autora. Stonekeep go nie wywołuje.',
      stepsPl: [
        'W panelu sklepu otwórz Produkty, Opinie i wyszukaj adres e-mail tej osoby (także opinie niezatwierdzone).',
        'Usuń opinie albo usuń z nich dane autora. Zapisz, ile ich było.',
      ],
      missingPl: 'opinie o produktach w WooCommerce',
    },
  ],
  permissionsPl: [
    'klucz REST API sklepu z prawem odczytu (Consumer Key i Consumer Secret); do usuwania potrzebne byłoby prawo zapisu',
  ],
  limitsPl: [
    'Stonekeep łączy się tylko przez https. Sklep bez https wymaga innego logowania (OAuth 1.0a), którego Stonekeep nie obsługuje.',
    'Dokumentacja nie podaje żadnego numeru sklepu, więc Stonekeep nie potwierdzi sam, że klucz otwiera właściwy sklep.',
    'Dokumentacja nie mówi, czy filtr po adresie obejmuje adres do faktury ani jak porównuje litery.',
    'Sklep w podkatalogu albo ze zmienionym adresem wp-json nie jest obsługiwany.',
    'Klucz sprawdzany jest odczytem stanu systemu sklepu (system_status). Dokumentacja nie mówi, jak ciężkie jest to wywołanie, a lżejszego, które wymaga klucza i nie pokazuje danych żadnej osoby, nie podaje.',
    'Dokumentacja nie opisuje odpowiedzi 403 i 429 ani limitów.',
  ],
  docs: [{ url: 'https://woocommerce.github.io/woocommerce-rest-api-docs/', checkedOn: READ }],
};
