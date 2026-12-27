import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const D = 'https://shopify.dev/docs/api';
const CUST = `${D}/admin-rest/latest/resources/customer.md`;
const REST = `${D}/admin-rest.md`;
const PAG = `${D}/admin-rest/usage/pagination.md`;
const HELP =
  'https://help.shopify.com/en/manual/privacy-and-security/privacy/processing-customer-data-requests.md';
const V = '/admin/api/2026-10';

/**
 * Shopify, the customers of a shop, through the REST Admin API. Read and copied only: a customer
 * with orders cannot be deleted by this API, and the erasure of personal data is asked for in the
 * admin of the shop. So the description has no erase at all.
 */
export const shopify: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'shopify',
    labelPl: 'Shopify',
    descriptionEn: 'Shopify: the customers with this address (found and copied, never erased)',
    host: '{shop}.myshopify.com',
    settings: {
      shop: {
        form: 'label',
        labelPl: 'nazwa sklepu, np. moj-sklep dla moj-sklep.myshopify.com',
        labelEn: 'the name of the shop, e.g. my-shop for my-shop.myshopify.com',
      },
    },
    auth: { kind: 'header', header: 'X-Shopify-Access-Token', format: '{secret}' },
    check: { path: `${V}/shop.json`, query: { fields: 'id,name,myshopify_domain' } },
    account: {
      path: `${V}/shop.json`,
      query: { fields: 'id,name,myshopify_domain' },
      idAt: 'shop.id',
      nameAt: 'shop.name',
    },
    record: {
      resource: 'customer',
      labelPl: 'Klient w Shopify',
      recordPl: 'klient',
      lookPl: 'Klienci, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        path: `${V}/customers/search.json`,
        query: { query: 'email:{value}' },
        result: 'list',
        rowsAt: 'customers',
        paging: { kind: 'link', param: 'page_info', sizeParam: 'limit', size: 250 },
        fields: {
          id: 'id',
          value: ['email'],
          name: [['first_name', 'last_name']],
          phones: ['phone', 'default_address.phone'],
        },
      },
      read: {
        path: `${V}/customers/{id}.json`,
        at: 'customer',
        idAt: 'id',
        notFound: { status: 404 },
      },
      missingPl: [
        'zamówienia tej osoby, także złożone bez konta',
        'porzucone koszyki, zwroty, karty podarunkowe i dane zebrane przez aplikacje zainstalowane w sklepie',
        'klienci zapisani tylko z numerem telefonu',
      ],
      manualPl: [
        'W panelu Shopify otwórz Klienci i wyszukaj adres e-mail tej osoby.',
        'Jeśli osoba prosi o kopię, w profilu klienta wybierz Więcej działań, a potem żądanie danych klienta (Request customer data).',
        'Aby usunąć dane, w profilu klienta wybierz Więcej działań, a potem usunięcie danych osobowych (Erase personal data). Shopify podaje, że przez 5 dni żądanie można cofnąć.',
        'Shopify zamazuje wtedy imię, nazwisko i adres, a profil i historia zamówień zostają: widać, co i kiedy sprzedano. Zapisz datę żądania i kto je złożył.',
        'Sprawdź aplikacje zainstalowane w sklepie: Shopify zawiadamia je o usunięciu, ale każda usuwa dane u siebie sama.',
      ],
    },
    staying: [
      {
        resource: 'order',
        labelPl: 'Zamówienia tej osoby w Shopify',
        reasonPl:
          'Stonekeep czyta tylko klienta. Zamówienia zostają także po usunięciu danych osobowych w panelu: Shopify zamazuje w nich dane osoby, a nie usuwa sprzedaży. Dane do faktury zostają na okres wymagany przepisami.',
        stepsPl: [
          'W profilu klienta przejrzyj zamówienia i dołącz ich listę do kopii danych, jeśli osoba o nią prosi.',
          'Zamówień nie usuwaj. Zapisz podstawę, dla której zostają.',
        ],
        missingPl: 'zamówienia tej osoby w Shopify',
      },
    ],
    lettersDocumented: false,
    permissionsPl: [
      'token dostępu Admin API aplikacji własnej sklepu z zakresem read_customers. Zakresu write_customers nie nadawaj: Stonekeep niczego tu nie usuwa',
      'aplikacja musi mieć dostęp do chronionych danych klientów (imię, adres, e-mail, telefon); bez niego Shopify nie oddaje tych danych',
    ],
    limitsPl: [
      'Stonekeep używa interfejsu REST Admin API, który Shopify nazywa starszym (legacy) od 1.10.2024. Wersja 2026-10 jest dostępna do 16.10.2027; potem opis trzeba odświeżyć. Shopify nie pozwala już tworzyć nowych aplikacji własnych w panelu sklepu, istniejące zachowują token.',
      'Dokumentacja nie mówi, czy „email:adres” dopasowuje dokładnie, ani jak porównuje litery. Stonekeep bierze tylko wiersze z tym samym adresem.',
      'Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w zapytaniu: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.',
      'Kolejną stronę wyników wskazuje nagłówek Link. Stonekeep bierze z niego tylko znacznik strony i tylko wtedy, gdy odsyłacz prowadzi do tego samego sklepu i tej samej ścieżki; każdy inny kończy odczyt jako „nie wiadomo”.',
      'Klienta z zamówieniami nie da się usunąć przez ten interfejs, a usunięcie danych osobowych zgłasza się w panelu albo innym interfejsem (GraphQL). Dlatego Stonekeep tu tylko znajduje i kopiuje.',
      'Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono, ani odpowiedzi bez dostępu do chronionych danych. Stonekeep przyjmuje tylko pustą listę.',
      'Sprawdzenie klucza czyta numer, nazwę i adres sklepu, bez adresu e-mail właściciela.',
    ],
    docs: [
      { url: CUST, checkedOn: READ },
      { url: REST, checkedOn: READ },
      { url: PAG, checkedOn: READ },
      { url: `${D}/admin-rest/latest/resources/shop.md`, checkedOn: READ },
      { url: `${D}/usage/access-scopes.md`, checkedOn: READ },
      { url: `${D}/usage/versioning.md`, checkedOn: READ },
      { url: 'https://shopify.dev/docs/apps/launch/protected-customer-data.md', checkedOn: READ },
      { url: HELP, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      REST,
      'The API of a shop is at https://<shop>.myshopify.com/admin/api/<version>/.',
    ],
    [
      'version',
      'confirmed',
      `${D}/usage/versioning.md`,
      'Version 2026-10 is stable and accessible until 2027-10-16.',
    ],
    [
      'auth',
      'confirmed',
      REST,
      'The token goes in the header X-Shopify-Access-Token; a wrong one is 401, a missing scope 403.',
    ],
    [
      'check',
      'confirmed',
      `${D}/admin-rest/latest/resources/shop.md`,
      'GET shop.json with "fields" answers with "shop" holding id, name and myshopify_domain.',
    ],
    [
      'account',
      'confirmed',
      `${D}/admin-rest/latest/resources/shop.md`,
      'The shop is named by shop.id and shop.name.',
    ],
    [
      'find_by_email',
      'confirmed',
      CUST,
      'GET customers/search.json?query=email:<address> answers 200 with "customers" that have id, email, first_name, last_name and phone.',
    ],
    [
      'find_exact',
      'not_documented',
      CUST,
      'query=email:<address> brings only the customers with exactly this address.',
      'Only rows with the same address are taken, and "not found" is never reported as "not there".',
    ],
    [
      'nothing',
      'not_documented',
      CUST,
      'Nobody found is 200 with empty "customers".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'paging',
      'confirmed',
      PAG,
      'limit is at most 250; the next page stands in the Link header as rel=next with page_info, on the host of the shop; a request with page_info takes only limit besides it; no header or no next link ends the list.',
    ],
    [
      'link_path',
      'not_documented',
      PAG,
      'The next link of a search leads to the path of the search.',
      'The example on the page is for another list. A link to another host or path ends the read as unknown.',
    ],
    ['read', 'confirmed', CUST, 'GET customers/<id>.json gives the customer in "customer".'],
    [
      'read_missing',
      'not_documented',
      REST,
      'An unknown customer id is answered with 404.',
      'It stands in the general table of statuses only. Another answer ends as an error.',
    ],
    [
      'protected_data',
      'not_documented',
      `${D}/usage/access-scopes.md`,
      'With access to protected customer data the answer holds name, e-mail and phone.',
      'How REST answers without that access is not shown. A row without the address is not taken.',
    ],
    [
      'no_erase',
      'confirmed',
      CUST,
      'A customer with existing orders cannot be deleted by DELETE customers/<id>.json; the erasure of personal data is requested elsewhere.',
      'The program sends no write to Shopify at all.',
    ],
    [
      'erase_in_admin',
      'confirmed',
      HELP,
      'In the admin: Customers, the profile, More actions, Erase personal data; 5 days to cancel; name and address are redacted, the profile and the order history remain.',
      'Used in the manual step only, not in code.',
    ],
  ],
  raw: [
    ...['host', 'version', 'auth', 'check', 'account', 'find_by_email', 'paging', 'read'],
    ...['no_erase', 'erase_in_admin'],
  ],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    npm: ['@shopify/shopify-api', '@shopify/admin-api-client', 'shopify-api-node'],
    composer: ['shopify/shopify-api'],
    hosts: ['myshopify.com'],
    env: ['SHOPIFY_ACCESS_TOKEN', 'SHOPIFY_ADMIN_ACCESS_TOKEN', 'SHOPIFY_ADMIN_API_ACCESS_TOKEN'],
  },
};
