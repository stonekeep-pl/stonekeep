import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const DOCS = 'https://idosell.readme.io';
const CRM = `${DOCS}/reference/clientscrmsearchpost`;
const REMOVE = `${DOCS}/reference/clientsremovedelete-1.md`;

/**
 * IdoSell, the clients of a shop through the Admin API. The documented removal empties the personal
 * data of a client and blocks the account: it anonymises, and says nothing about orders and invoices.
 */
export const idosell: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'idosell',
    labelPl: 'IdoSell',
    descriptionEn: 'IdoSell: the clients of the shop with this address',
    host: '{shopHost}',
    settings: {
      shopHost: {
        form: 'host',
        labelPl: 'domena panelu sklepu, np. client12345.idosell.com',
        labelEn: 'the domain of the shop panel, e.g. client12345.idosell.com',
      },
    },
    auth: { kind: 'header', header: 'X-API-KEY', format: '{secret}' },
    check: { path: '/api/admin/v8/system/shopsData' },
    account: { path: '/api/admin/v8/system/shopsData', idAt: 'client_id' },
    record: {
      resource: 'client',
      labelPl: 'Klient sklepu IdoSell',
      recordPl: 'konto klienta',
      lookPl: 'CRM, Klienci, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        method: 'POST',
        path: '/api/admin/v8/clients/crm/search',
        body: { params: { clientEmail: '{value}', settingsExactSearch: true } },
        pagingIn: 'body',
        pagingAt: 'params',
        paging: {
          kind: 'page',
          param: 'resultsPage',
          first: 0,
          sizeParam: 'resultsLimit',
          size: 100,
        },
        nothing: { at: 'errors.faultCode', code: 2 },
        totalAt: 'resultsNumberAll',
        result: 'list',
        rowsAt: 'clientsResults',
        fields: {
          id: 'clientId',
          value: ['clientEmail'],
          name: [['clientFirstName', 'clientLastName']],
          phones: ['clientPhone1', 'clientPhone2'],
        },
      },
      missingPl: [
        'zamówienia, dokumenty sprzedaży, reklamacje i zwroty tej osoby',
        'zapisy do newslettera e-mail i SMS (IdoSell trzyma je osobno i nie pozwala szukać w nich po adresie)',
        'adresy dostawy i dane płatnika',
      ],
      erase: {
        method: 'DELETE',
        path: '/api/admin/v8/clients/remove',
        query: { clientId: '{id}' },
        success: [200],
        fate: 'anonymize',
        readBack: false,
        meansPl:
          'wywołanie usuwa dane osobowe klienta i blokuje jego konto, a w odpowiedzi podaje zanonimizowany login. Dokumentacja nie mówi, co zostaje w zamówieniach, dokumentach sprzedaży i newsletterze.',
      },
      manualPl: [
        'W panelu IdoSell otwórz CRM, Klienci i wyszukaj adres e-mail tej osoby.',
        'Sprawdź jej zamówienia i dokumenty sprzedaży: faktur nie usuwaj, obowiązuje je okres z przepisów podatkowych i rachunkowych.',
        'Użyj w karcie klienta usunięcia danych osobowych (anonimizacji). Zapisz datę i zanonimizowany login.',
        'Osobno sprawdź newsletter e-mail i SMS i wypisz z nich tę osobę.',
      ],
    },
    staying: [
      {
        resource: 'order',
        labelPl: 'Zamówienia i dokumenty sprzedaży',
        reasonPl:
          'Faktury i dane zamówień potrzebne do rozliczeń zostają na okres wymagany przepisami. Stonekeep ich nie czyta ani nie zmienia, a dokumentacja nie mówi, co anonimizacja klienta w nich zostawia.',
        stepsPl: [
          'Po anonimizacji klienta otwórz jedno z jego zamówień i sprawdź, jakie dane osoby nadal w nim są.',
          'Zapisz podstawę przechowywania (przepisy podatkowe i rachunkowe) i termin, po którym dane trzeba usunąć.',
        ],
        missingPl: 'zamówienia i dokumenty sprzedaży tej osoby w IdoSell',
      },
      {
        resource: 'newsletter',
        labelPl: 'Newsletter e-mail i SMS',
        reasonPl:
          'Listy newslettera nie da się przeszukać po adresie ani numerze: trzeba by pobrać wszystkich zapisanych. Stonekeep tego nie robi.',
        stepsPl: [
          'W panelu IdoSell wyszukaj adres i numer telefonu tej osoby w newsletterze.',
          'Wypisz ją i zapisz datę.',
        ],
        missingPl: 'zapis tej osoby do newslettera IdoSell',
      },
    ],
    lettersDocumented: false,
    permissionsPl: ['klucz API panelu sklepu (X-API-KEY) z dostępem do klientów'],
    limitsPl: [
      'Dokumentacja nie pokazuje przykładu wyszukiwania po adresie: zapytanie jest złożone z opisanych pól. Inna odpowiedź niż opisana kończy się jako „nie wiadomo”.',
      'Sprawdzenie klucza czyta dane sklepu, w tym dane kontaktowe właściciela. Wywołanie czasu serwera jest lżejsze, ale dokumentacja nie mówi, czy wymaga klucza.',
      'Dokumentacja nie mówi, czy wyszukiwanie rozróżnia wielkość liter, jakie uprawnienia ma mieć klucz ani jaki jest limit wywołań.',
      'Klient znaleziony tylko po numerze telefonu nie jest szukany: dokumentacja takiego wyszukiwania nie pokazuje.',
    ],
    docs: [
      { url: `${DOCS}/docs/getting-started`, checkedOn: READ },
      { url: CRM, checkedOn: READ },
      { url: `${DOCS}/reference/clientsclientsget`, checkedOn: READ },
      { url: REMOVE, checkedOn: READ },
      { url: `${DOCS}/reference/systemshopsdataget.md`, checkedOn: READ },
      { url: `${DOCS}/docs/sandbox`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      `${DOCS}/reference/clientsclientsget`,
      'The API is at https://<shop domain>/api/admin/v8/.',
    ],
    [
      'auth',
      'confirmed',
      CRM,
      'The key goes in the header X-API-KEY; a wrong key is 401, a missing permission 403, too many requests 429.',
    ],
    [
      'check',
      'confirmed',
      `${DOCS}/reference/systemshopsdataget.md`,
      'GET system/shopsData answers with client_id and the shops of the account.',
    ],
    [
      'account',
      'confirmed',
      `${DOCS}/reference/systemshopsdataget.md`,
      'The account is named by "client_id".',
    ],
    [
      'find_by_email',
      'confirmed',
      CRM,
      'POST clients/crm/search takes params.clientEmail and params.settingsExactSearch and answers with "clientsResults".',
    ],
    [
      'search_body',
      'not_documented',
      CRM,
      'The whole body of a search by e-mail, as the program sends it.',
      'The page shows no example; the body is put together from the documented fields, and another answer ends as unknown.',
    ],
    [
      'paging',
      'confirmed',
      CRM,
      'params.resultsPage starts at 0 and params.resultsLimit is at most 100.',
    ],
    ['nothing', 'confirmed', CRM, 'Nothing found is the answer 207 with errors.faultCode 2.'],
    [
      'delete',
      'confirmed',
      REMOVE,
      'DELETE clients/remove?clientId= answers 200 with an anonymised login: the personal data are removed and the account is blocked.',
    ],
    [
      'delete_rest',
      'not_documented',
      REMOVE,
      'What the removal leaves in orders, documents and the newsletter.',
      'Erasing is refused in the program; the manual step tells a person to look at orders and the newsletter.',
    ],
  ],
  raw: ['host', 'auth', 'check', 'account', 'find_by_email', 'paging', 'nothing', 'delete'],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: { hosts: ['idosell.com'], env: ['IDOSELL_API_KEY'] },
};
