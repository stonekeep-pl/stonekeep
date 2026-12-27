import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const WIKI = 'https://dokumentacja-inpost.atlassian.net/wiki/spaces/PL/pages';
const SEARCH = `${WIKI}/18153512/Shipment+search+and+sorting`;
const SHIPMENT = `${WIKI}/18153485/Shipment`;

/**
 * InPost ShipX. There is no customer here: a person is the receiver of a shipment. The documentation
 * shows only the cancelling of a shipment that was not sent yet, and no erasing of a receiver.
 */
export const inpost: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'inpost',
    labelPl: 'InPost (ShipX)',
    descriptionEn: 'InPost ShipX: the shipments whose receiver has this address',
    host: 'api-shipx-pl.easypack24.net',
    settings: {
      organizationId: {
        form: 'id',
        labelPl: 'numer organizacji z Managera Paczek (Moje konto, API)',
        labelEn: 'the number of the organization from Manager Paczek (Moje konto, API)',
      },
    },
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    check: { path: '/v1/organizations/{organizationId}/statistics' },
    account: { path: '/v1/organizations/{organizationId}', idAt: 'id', nameAt: 'name' },
    record: {
      resource: 'shipment',
      labelPl: 'Przesyłka InPost z danymi odbiorcy',
      recordPl: 'przesyłka',
      lookPl: 'Manager Paczek, Przesyłki, wyszukiwanie po adresie e-mail odbiorcy',
      find: {
        by: 'email',
        path: '/v1/organizations/{organizationId}/shipments',
        query: { receiver_email: '{value}' },
        result: 'list',
        rowsAt: 'items',
        totalAt: 'count',
        paging: { kind: 'page', param: 'page', first: 1, sizeParam: 'per_page', size: 100 },
        fields: {
          id: 'id',
          value: ['receiver.email'],
          name: [['receiver.first_name', 'receiver.last_name'], 'receiver.name'],
          phones: ['receiver.phone'],
        },
      },
      missingPl: [
        'przesyłki nadane bez adresu e-mail odbiorcy (tylko z numerem telefonu)',
        'zlecenia odbioru, etykiety i raporty pobrań',
      ],
      manualPl: [
        'W Managerze Paczek wyszukaj przesyłki po adresie e-mail odbiorcy, a potem także po jego numerze telefonu.',
        'Przesyłkę, która nie została jeszcze nadana, możesz anulować. Nadanych przesyłek usunąć się nie da.',
        'O usunięcie albo ograniczenie danych odbiorcy w nadanych przesyłkach napisz do InPost (formularz kontaktowy dla klientów biznesowych albo opiekun umowy). Podaj numery przesyłek, a nie dane osoby.',
        'Zapisz datę i numer zgłoszenia. Dopóki InPost nie odpowie, wniosek zostaje otwarty.',
      ],
    },
    staying: [
      {
        resource: 'shipment_by_phone',
        labelPl: 'Przesyłki, w których jest tylko numer telefonu odbiorcy',
        reasonPl:
          'Stonekeep szuka przesyłek po adresie e-mail. Paczkomat wymaga numeru telefonu, a adres bywa pominięty.',
        stepsPl: [
          'W Managerze Paczek wyszukaj przesyłki po numerze telefonu tej osoby (9 cyfr, bez +48).',
          'Sprawdź po imieniu, nazwisku i adresie, czy to jej przesyłki: jeden numer może mieć kilka osób.',
        ],
        missingPl: 'przesyłki InPost znalezione tylko po numerze telefonu',
      },
    ],
    lettersDocumented: false,
    permissionsPl: ['token API ShipX z Managera Paczek; musi należeć do właściciela organizacji'],
    limitsPl: [
      'Dokumentacja nie pokazuje usuwania danych odbiorcy. DELETE na przesyłce to anulowanie, możliwe tylko przed nadaniem, i Stonekeep go nie wywołuje.',
      'Jedna osoba ma zwykle kilka przesyłek. Wtedy Stonekeep pyta człowieka, które są jej, zanim zrobi kopię.',
      'Wyszukiwanie InPost dopasowuje początek adresu. Stonekeep przyjmuje tylko przesyłki z dokładnie tym adresem.',
      'Dokumentacja nie mówi, jak długo InPost trzyma dane przesyłek, jaki jest największy rozmiar strony ani jak wygląda odpowiedź, gdy nic nie znaleziono.',
      'Środowisko testowe InPost (sandbox) ma inny adres i nie jest tu obsługiwane.',
    ],
    docs: [
      { url: `${WIKI}/18153477`, checkedOn: READ },
      { url: SHIPMENT, checkedOn: READ },
      { url: SEARCH, checkedOn: READ },
      { url: `${WIKI}/18153504/Shipment+cancellation`, checkedOn: READ },
      { url: `${WIKI}/18153487/Organization`, checkedOn: READ },
      { url: `${WIKI}/53706753`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      `${WIKI}/18153477`,
      'Production is https://api-shipx-pl.easypack24.net, the token goes as "Authorization: Bearer".',
    ],
    ['auth', 'confirmed', `${WIKI}/53706753`, 'A wrong token is 401, a wrong organization 403.'],
    [
      'check',
      'confirmed',
      `${WIKI}/18153487/Organization`,
      'GET /v1/organizations/<id>/statistics answers with counts only.',
    ],
    [
      'account',
      'confirmed',
      `${WIKI}/18153487/Organization`,
      'GET /v1/organizations/<id> names the organization by "id" and "name".',
    ],
    [
      'find_by_email',
      'confirmed',
      SEARCH,
      'GET /v1/organizations/<id>/shipments?receiver_email= brings the shipments whose receiver address starts with the value.',
    ],
    [
      'fields',
      'confirmed',
      SHIPMENT,
      'The list is in "items"; the receiver has email, phone, first_name, last_name and name.',
    ],
    [
      'paging',
      'not_documented',
      SHIPMENT,
      'The size of a page is asked for with per_page, and 100 is allowed.',
      'per_page stands only in an example address. The list ends only on an empty page, and a page that repeats is an unexpected answer.',
    ],
    [
      'nothing',
      'not_documented',
      SEARCH,
      'Nobody found is 200 with empty "items".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'no_erase',
      'confirmed',
      `${WIKI}/18153504/Shipment+cancellation`,
      'DELETE /v1/shipments/<id> cancels a shipment that is not sent yet; no call erases the data of a receiver.',
    ],
  ],
  raw: ['host', 'auth', 'check', 'account', 'find_by_email', 'fields', 'no_erase'],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    hosts: ['api-shipx-pl.easypack24.net'],
    env: ['INPOST_API_TOKEN', 'INPOST_ORGANIZATION_ID'],
  },
};
