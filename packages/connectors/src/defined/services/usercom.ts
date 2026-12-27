import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const DOCS = 'https://apidocs.user.com';

/**
 * User.com, the profiles of people ("users"). Several profiles may share one address, so the search
 * asks for all of them. The documentation does not say what a deletion leaves behind.
 */
export const usercom: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'usercom',
    labelPl: 'User.com',
    descriptionEn: 'User.com: the profiles of people with this address',
    host: '{app}.user.com',
    settings: {
      app: {
        form: 'label',
        labelPl: 'nazwa aplikacji w User.com, np. sklep dla sklep.user.com',
        labelEn: 'the name of the application in User.com, e.g. shop for shop.user.com',
      },
    },
    auth: { kind: 'header', header: 'Authorization', format: 'Token {secret}' },
    accept: '*/*; version=2',
    check: { path: '/api/public/application/' },
    account: { path: '/api/public/application/', idAt: 'id', nameAt: 'title' },
    record: {
      resource: 'user',
      labelPl: 'Profil osoby w User.com',
      recordPl: 'profil osoby',
      lookPl: 'Ludzie, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        path: '/api/public/users/search/',
        query: { email: '{value}', many: 'true' },
        result: 'list',
        complete: true,
        fields: { id: 'id', value: ['email'], name: ['name'], phones: ['phone_number'] },
      },
      read: { path: '/api/public/users/{id}/', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'rozmowy, zdarzenia, oś czasu, wysłane wiadomości, notatki, szanse sprzedaży i zgłoszenia tej osoby (User.com trzyma je osobno, pod numerem profilu)',
      ],
      erase: {
        method: 'DELETE',
        path: '/api/public/users/{id}/',
        success: [204],
        readBack: true,
        meansPl:
          'wywołanie usuwa profil osoby. Dokumentacja API nie mówi, co dzieje się z jej rozmowami, zgłoszeniami i szansami sprzedaży ani czy usunięcie jest natychmiastowe; rozmów przez API usunąć się nie da.',
      },
      manualPl: [
        'W User.com otwórz Ludzie i wyszukaj adres e-mail tej osoby. Jeśli profili jest kilka, sprawdź każdy.',
        'Przejrzyj rozmowy, zgłoszenia, notatki i szanse sprzedaży: zdecyduj, co trzeba zachować, i zapisz podstawę.',
        'Usuń profil. User.com podaje, że tego nie da się cofnąć. Zapisz datę i kto to zrobił.',
      ],
    },
    staying: [
      {
        resource: 'conversation',
        labelPl: 'Rozmowy, zgłoszenia, szanse sprzedaży i notatki tej osoby',
        reasonPl:
          'Dokumentacja nie mówi, co zostaje po usunięciu profilu, a rozmów przez API usunąć się nie da. Stonekeep ich nie czyta ani nie zmienia.',
        stepsPl: [
          'Po usunięciu profilu sprawdź w User.com, czy rozmowy i zgłoszenia tej osoby nadal są widoczne.',
          'Jeśli są, usuń je w panelu albo poproś o to obsługę User.com i zapisz numer zgłoszenia.',
        ],
        missingPl: 'rozmowy, zgłoszenia, szanse sprzedaży i notatki tej osoby w User.com',
      },
    ],
    lettersDocumented: false,
    permissionsPl: [
      'klucz Public API o zakresie Read Only (sam odczyt); klucz o zakresie Write Only niczego nie znajdzie',
    ],
    limitsPl: [
      'Sprawdzenie klucza czyta dane aplikacji, a razem z nimi listę pracowników obsługi (imię i adres). Lżejszego wywołania dokumentacja nie podaje; Stonekeep tej listy nie zapisuje.',
      'Dokumentacja nie mówi, czy wyszukiwanie po adresie rozróżnia wielkość liter. Stonekeep pyta o adres w kilku zapisach i przyjmuje tylko profile z dokładnie tym adresem.',
      'Limit to 10 wywołań na sekundę na całe konto, wspólny dla wszystkich kluczy.',
      'Profil znaleziony tylko po numerze telefonu albo własnym identyfikatorze nie jest szukany.',
    ],
    docs: [
      { url: `${DOCS}/guides/api/basic-api-usage`, checkedOn: READ },
      { url: `${DOCS}/guides/api/token-authentication`, checkedOn: READ },
      { url: `${DOCS}/api/application/application-info`, checkedOn: READ },
      { url: `${DOCS}/api/users/find-user-by-email`, checkedOn: READ },
      { url: `${DOCS}/api/users/get-single-user-details`, checkedOn: READ },
      { url: `${DOCS}/api/users/delete-user`, checkedOn: READ },
      { url: `${DOCS}/guides/api/rate-limits`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      `${DOCS}/guides/api/basic-api-usage`,
      'The API is at https://<app>.user.com/api/public/ and wants the header Accept with version=2.',
    ],
    [
      'auth',
      'confirmed',
      `${DOCS}/guides/api/token-authentication`,
      'The key goes as "Authorization: Token <key>"; a wrong key is 401, a missing scope 403.',
    ],
    [
      'check',
      'confirmed',
      `${DOCS}/api/application/application-info`,
      'GET application/ answers with the id and the title of the workspace.',
    ],
    [
      'account',
      'confirmed',
      `${DOCS}/api/application/application-info`,
      'The workspace is named by "id" and "title".',
    ],
    [
      'find_by_email',
      'confirmed',
      `${DOCS}/api/users/find-user-by-email`,
      'GET users/search/?email=…&many=true answers with a plain array of every profile with the address, not paged.',
    ],
    [
      'nothing',
      'confirmed',
      `${DOCS}/api/users/find-user-by-email`,
      'With "many" nobody found is 200 and an empty array.',
    ],
    [
      'letters',
      'not_documented',
      `${DOCS}/api/users/find-user-by-email`,
      'The search by "email" is exact and its case rule is known.',
      'Several spellings are asked for, rows are compared here, and nothing found is never reported as absent.',
    ],
    [
      'read',
      'confirmed',
      `${DOCS}/api/users/get-single-user-details`,
      'GET users/<id>/ gives the profile; an unknown id is 404.',
    ],
    ['delete', 'confirmed', `${DOCS}/api/users/delete-user`, 'DELETE users/<id>/ answers 204.'],
    [
      'delete_meaning',
      'not_documented',
      `${DOCS}/api/users/delete-user`,
      'What a deletion removes besides the profile.',
      'Erasing is refused in the program; the manual step tells a person to look at conversations and tickets.',
    ],
  ],
  raw: ['host', 'auth', 'check', 'account', 'find_by_email', 'nothing', 'read', 'delete'],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: { hosts: ['user.com/api/public'], env: ['USERCOM_API_KEY', 'USER_COM_API_KEY'] },
};
