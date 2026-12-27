import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const DOCS = 'https://www.smsapi.pl/docs';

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
        paging: { kind: 'offset', param: 'offset', sizeParam: 'limit', size: 100 },
        fields: {
          id: 'id',
          value: ['phone_number'],
          name: [['first_name', 'last_name']],
          phones: [],
        },
      },
      missingPl: [
        'wiadomości wysłane na ten numer i raporty doręczeń (dokumentacja nie pokazuje ich wyszukiwania po numerze)',
        'czarna lista i lista wypisanych',
        'kontakty zapisane tylko z adresem e-mail',
      ],
      erase: {
        method: 'DELETE',
        path: '/contacts/{id}',
        success: [200, 204],
        readBack: false,
        meansPl:
          'wywołanie usuwa kontakt z bazy kontaktów. Dokumentacja nie podaje kodu odpowiedzi, nie pokazuje odczytu jednego kontaktu i nie mówi, co zostaje w historii wysłanych wiadomości.',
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
      'Sam numer telefonu nie rozstrzyga, czyj jest kontakt. Bez zgodnego imienia i nazwiska Stonekeep zawsze pyta człowieka.',
      'Numer jest wysyłany w zapisie 48600100200 (z kierunkowym, bez plusa), jak w przykładach dokumentacji. Kontakt zapisany inaczej może zostać pominięty, dlatego brak wyniku nie znaczy, że kontaktu nie ma.',
      'Sprawdzenie klucza czyta profil konta (nazwa, adres i numer właściciela). Lżejszego wywołania dokumentacja nie podaje.',
      'Obsługiwany jest adres api.smsapi.pl. Konta z api.smsapi.com i adres zapasowy api2 nie są obsługiwane.',
      'Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono, ani domyślnego rozmiaru strony.',
    ],
    docs: [
      { url: DOCS, checkedOn: READ },
      { url: 'https://www.smsapi.com/docs', checkedOn: READ },
    ],
  },
  assumptions: [
    ['host', 'confirmed', DOCS, 'The API is at https://api.smsapi.pl/.'],
    ['auth', 'confirmed', DOCS, 'The token goes as "Authorization: Bearer".'],
    [
      'check',
      'confirmed',
      DOCS,
      'GET /profile answers with the name and the username of the account.',
    ],
    ['account', 'confirmed', DOCS, 'The account is named by "username".'],
    [
      'find_by_phone',
      'confirmed',
      DOCS,
      'GET /contacts takes phone_number, offset and limit and answers with "size" and "collection".',
    ],
    [
      'phone_form',
      'not_documented',
      DOCS,
      'A number is matched when it is sent as digits with the country code and no plus.',
      'The examples write numbers so; rows are compared here by digits, and nothing found is never reported as absent.',
    ],
    [
      'nothing',
      'not_documented',
      DOCS,
      'Nobody found is 200 with an empty "collection".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'limit',
      'confirmed',
      'https://www.smsapi.com/docs',
      'The list of contacts gives at most 200 rows a page (from the text of error 4004).',
    ],
    [
      'delete',
      'not_documented',
      DOCS,
      'DELETE /contacts/<id> answers 200 or 204 and the contact is gone.',
      'The call is documented, its answer is not. Erasing is refused in the program.',
    ],
    [
      'auth_error',
      'not_documented',
      DOCS,
      'A wrong token is answered with HTTP 401.',
      'Any answer that is not the documented shape ends as an error, never as done.',
    ],
  ],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    npm: ['smsapi'],
    composer: ['smsapi/php-client'],
    hosts: ['api.smsapi.pl'],
    env: ['SMSAPI_TOKEN', 'SMSAPI_ACCESS_TOKEN'],
  },
};
