import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const DOCS = 'https://www.smsapi.pl/docs';
/** The published specifications, listed in https://www.smsapi.pl/rest/services.json. */
const SPEC = 'https://www.smsapi.pl/rest/specifications/contacts_pl.yml';
const PANEL = 'https://www.smsapi.pl/rest/specifications/panel_pl.yml';

/**
 * SMSAPI.pl, the contacts database. Found by the phone number: a number is often shared, so a match
 * by the number alone is always a question for a person. The documentation shows no list of the
 * messages that were sent to a number.
 */
export const smsapi: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'smsapi',
    labelPl: 'SMSAPI',
    descriptionEn: 'SMSAPI.pl: the contacts with this phone number',
    host: 'api.smsapi.pl',
    settings: {},
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    check: { path: '/profile' },
    account: { path: '/profile', idAt: 'username', nameAt: 'name' },
    record: {
      resource: 'contact',
      labelPl: 'Kontakt w bazie SMSAPI',
      recordPl: 'kontakt',
      lookPl: 'Kontakty, wyszukiwanie po numerze telefonu',
      find: {
        by: 'phone',
        phoneForms: ['digits'],
        path: '/contacts',
        query: { phone_number: '{value}' },
        result: 'list',
        rowsAt: 'collection',
        // Shown in examples only.
        totalAt: 'size',
        totalOptional: true,
        paging: { kind: 'offset', param: 'offset', sizeParam: 'limit', size: 100 },
        fields: {
          id: 'id',
          value: ['phone_number'],
          name: [['first_name', 'last_name']],
          phones: [],
        },
      },
      read: { path: '/contacts/{id}', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'wiadomości wysłane na ten numer i raporty doręczeń (dokumentacja nie pokazuje ich wyszukiwania po numerze)',
        'czarna lista i lista wypisanych',
        'kontakty zapisane tylko z adresem e-mail',
      ],
      erase: {
        method: 'DELETE',
        path: '/contacts/{id}',
        success: [204],
        readBack: true,
        meansPl:
          'wywołanie usuwa kontakt z bazy kontaktów i odpowiada kodem 204. Specyfikacja ma też kosz kontaktów z przywracaniem i nie mówi, czy usunięty kontakt do niego trafia, ani co zostaje w historii wysłanych wiadomości.',
      },
      manualPl: [
        'W panelu SMSAPI otwórz Kontakty i wyszukaj numer telefonu tej osoby.',
        'Sprawdź po imieniu i nazwisku, czy to jej kontakt: jeden numer może mieć kilka osób albo firma.',
        'Usuń kontakt. Jeśli osoba nie chce więcej wiadomości, zostaw jej numer na czarnej liście i zapisz podstawę (zobowiązanie, by do niej nie pisać).',
        'O usunięcie historii wiadomości wysłanych na ten numer napisz do obsługi SMSAPI i zapisz numer zgłoszenia.',
      ],
    },
    staying: [
      {
        resource: 'contacts_trash',
        labelPl: 'Kosz kontaktów',
        reasonPl:
          'Specyfikacja SMSAPI ma kosz kontaktów z przywracaniem. Nie mówi, czy usunięty kontakt do niego trafia ani jak długo tam leży, a Stonekeep kosza nie czyta i nie opróżnia.',
        stepsPl: [
          'Po usunięciu kontaktu otwórz w panelu SMSAPI kosz kontaktów i sprawdź, czy kontakt tej osoby tam jest.',
          'Jeśli jest, usuń go z kosza i zapisz datę. Opróżnienie całego kosza usuwa też kontakty innych osób, więc najpierw sprawdź, co w nim leży.',
        ],
      },
      {
        resource: 'message_history',
        labelPl: 'Historia wiadomości wysłanych na ten numer i raporty',
        reasonPl:
          'Dokumentacja nie pokazuje ani wyszukiwania wysłanych wiadomości po numerze, ani ich usuwania, ani czasu ich przechowywania.',
        stepsPl: [
          'W panelu SMSAPI wyeksportuj raport wysyłek dla tego numeru, jeśli osoba prosi o kopię.',
          'O usunięcie historii poproś obsługę SMSAPI i zapisz numer zgłoszenia.',
        ],
        missingPl: 'historia wiadomości SMS wysłanych na numer tej osoby',
      },
      {
        resource: 'blacklist',
        labelPl: 'Czarna lista i lista wypisanych',
        reasonPl:
          'Numer na czarnej liście chroni osobę przed kolejnymi wiadomościami, więc zwykle zostaje. Stonekeep jej nie czyta ani nie zmienia.',
        stepsPl: [
          'Zdecyduj, czy numer ma zostać na czarnej liście, i zapisz podstawę.',
          'Jeśli ma zniknąć, usuń ten jeden wpis w panelu SMSAPI.',
        ],
      },
    ],
    lettersDocumented: false,
    permissionsPl: ['token OAuth z panelu SMSAPI z dostępem do stref contacts i profile'],
    limitsPl: [
      'Dokumentacja pokazuje liczbę wyników w polu size, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.',
      'Sam numer telefonu nie rozstrzyga, czyj jest kontakt. Bez zgodnego imienia i nazwiska Stonekeep zawsze pyta człowieka.',
      'Numer jest wysyłany z kierunkowym i bez plusa (48 i dziewięć cyfr), jak w przykładach dokumentacji. Kontakt zapisany inaczej może zostać pominięty, dlatego brak wyniku nie znaczy, że kontaktu nie ma.',
      'Sprawdzenie klucza czyta profil konta (nazwa, adres i numer właściciela). Specyfikacja ma też lżejsze /ping, ale nie opisuje jego odpowiedzi na tyle, by na niej polegać.',
      'Obsługiwany jest adres api.smsapi.pl. Konta z api.smsapi.com i adres zapasowy api2 nie są obsługiwane.',
      'Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Domyślnie lista oddaje 5 kontaktów, więc Stonekeep zawsze sam podaje rozmiar strony (100).',
    ],
    docs: [
      { url: DOCS, checkedOn: READ },
      { url: SPEC, checkedOn: READ },
      { url: PANEL, checkedOn: READ },
      { url: 'https://www.smsapi.com/docs', checkedOn: READ },
    ],
  },
  assumptions: [
    ['host', 'confirmed', DOCS, 'The API is at https://api.smsapi.pl/.'],
    ['auth', 'confirmed', DOCS, 'The token goes as "Authorization: Bearer".'],
    [
      'check',
      'confirmed',
      PANEL,
      'GET /profile answers with the name and the username of the account.',
    ],
    ['account', 'confirmed', PANEL, 'The account is named by "username".'],
    [
      'find_by_phone',
      'confirmed',
      SPEC,
      'GET /contacts takes phone_number, offset and limit and answers with "size" and "collection".',
    ],
    [
      'phone_form',
      'not_documented',
      SPEC,
      'A number is matched when it is sent as digits with the country code and no plus.',
      'The specification gives only the pattern of 8 to 16 digits; rows are compared here by digits, and nothing found is never reported as absent.',
    ],
    [
      'nothing',
      'not_documented',
      SPEC,
      'Nobody found is 200 with an empty "collection".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'limit',
      'confirmed',
      SPEC,
      'Without "limit" the list gives 5 rows, so the size of a page is always sent.',
    ],
    [
      'limit_max',
      'not_documented',
      'https://www.smsapi.com/docs',
      'A page of 100 rows is accepted.',
      'The specification names no upper bound; 200 stands only in the text of error 4004 on the English page. A refused size ends as an error.',
    ],
    [
      'read',
      'confirmed',
      SPEC,
      'GET /contacts/<id> answers 200 with the contact, 404 when there is none.',
    ],
    [
      'delete',
      'confirmed',
      SPEC,
      'DELETE /contacts/<id> answers 204, and 404 when there is no such contact.',
      'Erasing stays refused in the program.',
    ],
    [
      'trash',
      'not_documented',
      SPEC,
      'A deleted contact is gone for good.',
      'The specification has a trash of contacts with a restore call and does not say whether a deleted contact lands there. The trash is a manual step.',
    ],
    [
      'auth_error',
      'not_documented',
      DOCS,
      'A wrong token is answered with HTTP 401.',
      'Any answer that is not the documented shape ends as an error, never as done.',
    ],
  ],
  raw: ['check', 'account', 'find_by_phone', 'limit', 'read', 'delete'],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    npm: ['smsapi'],
    composer: ['smsapi/php-client'],
    hosts: ['api.smsapi.pl'],
    env: ['SMSAPI_TOKEN', 'SMSAPI_ACCESS_TOKEN'],
  },
};
