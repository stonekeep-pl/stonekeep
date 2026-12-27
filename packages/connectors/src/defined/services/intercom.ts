import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const D = 'https://developers.intercom.com/docs';
const R = `${D}/references/rest-api/api.intercom.io`;
const SPEC =
  'https://raw.githubusercontent.com/intercom/Intercom-OpenAPI/main/descriptions/2.14/api.intercom.io.yaml';

/**
 * Intercom, the contacts (users and leads). The documentation says that a contact can be deleted and
 * not what that erases, so the deletion is left to a person.
 */
export const intercom: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'intercom',
    labelPl: 'Intercom',
    descriptionEn: 'Intercom: the contacts with this address',
    host: '{apiHost}',
    settings: {
      apiHost: {
        form: 'host',
        labelPl:
          'adres API regionu konta: api.intercom.io (USA), api.eu.intercom.io (Europa) albo api.au.intercom.io (Australia)',
        labelEn:
          'the API host of the region of the account: api.intercom.io (US), api.eu.intercom.io (Europe) or api.au.intercom.io (Australia)',
        oneOf: ['api.intercom.io', 'api.eu.intercom.io', 'api.au.intercom.io'],
      },
    },
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    headers: { 'Intercom-Version': '2.14' },
    check: { path: '/me' },
    account: { path: '/me', idAt: 'app.id_code', nameAt: 'app.name' },
    record: {
      resource: 'contact',
      labelPl: 'Kontakt w Intercom',
      recordPl: 'kontakt',
      lookPl: 'Kontakty, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        method: 'POST',
        path: '/contacts/search',
        body: { query: { field: 'email', operator: '=', value: '{value}' } },
        pagingIn: 'body',
        pagingAt: 'pagination',
        result: 'list',
        rowsAt: 'data',
        // "A count of the total number of objects": of the matches, as far as the page lets one read it.
        totalAt: 'total_count',
        totalOptional: true,
        fault: { at: 'type', code: 'error.list' },
        paging: {
          kind: 'cursor',
          param: 'starting_after',
          nextAt: 'pages.next.starting_after',
          sizeParam: 'per_page',
          size: 100,
        },
        fields: { id: 'id', value: ['email'], name: ['name'], phones: ['phone'] },
      },
      read: { path: '/contacts/{id}', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'rozmowy i zgłoszenia tej osoby (Intercom trzyma je osobno, pod numerem kontaktu)',
        'notatki, znaczniki, firmy i zdarzenia kontaktu',
        'kontakty połączone z innym kontaktem (wyszukiwanie ich nie pokazuje)',
        'kontakty dodane w ostatnich minutach',
      ],
      erase: {
        method: 'DELETE',
        path: '/contacts/{id}',
        success: [200],
        readBack: false,
        meansPl:
          'wywołanie odpowiada, że kontakt jest usunięty. Dokumentacja nie mówi, co dokładnie znika, co dzieje się z rozmowami ani po jakim czasie dane są usuwane trwale.',
      },
      manualPl: [
        'W Intercom otwórz Kontakty i wyszukaj adres e-mail tej osoby, osobno wśród użytkowników i wśród leadów.',
        'Przejrzyj jej rozmowy i zgłoszenia: zdecyduj, co trzeba zachować, i zapisz podstawę.',
        'Usuń kontakt w panelu. Zapytaj obsługę Intercom na piśmie, kiedy dane zostaną usunięte trwale, i zapisz odpowiedź z numerem zgłoszenia.',
        'Rozmowy usuń osobno, jeśli nie ma podstawy, by je zachować.',
      ],
    },
    staying: [
      {
        resource: 'conversation',
        labelPl: 'Rozmowy i zgłoszenia tej osoby',
        reasonPl:
          'Stonekeep czyta tylko kontakt. Dokumentacja nie mówi, co dzieje się z rozmowami po usunięciu kontaktu, a klucz widzi tylko rozmowy dostępne dla osoby, która go utworzyła.',
        stepsPl: [
          'W karcie kontaktu przejrzyj rozmowy i zgłoszenia.',
          'Usuń te, których nie trzeba zachować. Dla reszty zapisz podstawę.',
        ],
        missingPl: 'rozmowy i zgłoszenia tej osoby w Intercom',
      },
    ],
    lettersDocumented: false,
    permissionsPl: [
      'token dostępu aplikacji prywatnej (Developer Hub, Authentication) z uprawnieniem odczytu użytkowników i firm oraz odczytu jednego administratora. Uprawnień do zapisu nie nadawaj: Stonekeep niczego tu nie usuwa',
    ],
    limitsPl: [
      'Dokumentacja pokazuje liczbę wyników w polu total_count, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.',
      'Trzeba podać adres API regionu konta. Dokumentacja nie mówi, jak poznać region przed pierwszym wywołaniem; widać go w ustawieniach konta.',
      'Dokumentacja nie pokazuje wyszukiwania po adresie e-mail na przykładzie: zapytanie jest złożone z opisu pól i operatorów. Nie wiadomo, jak porównywane są litery.',
      'Intercom oddaje imię i adres z zamienionymi znakami specjalnymi (np. apostrof). Kontakt z takim znakiem w adresie może zostać pominięty.',
      'Każde wywołanie niesie nagłówek Intercom-Version 2.14, czyli wersję, której specyfikację czytaliśmy.',
      'Sprawdzenie klucza czyta dane osoby, która utworzyła token (imię i adres administratora), oraz nazwę konta.',
      'Trwałe usunięcie na żądanie jest opisane tylko w starych wersjach interfejsu (1.x). W wersji 2 dokumentacja go nie pokazuje, więc Stonekeep go nie proponuje.',
    ],
    docs: [
      { url: `${R}/contacts/searchcontacts.md`, checkedOn: READ },
      { url: `${R}/contacts/showcontact.md`, checkedOn: READ },
      { url: `${R}/contacts/deletecontact.md`, checkedOn: READ },
      { url: `${R}/admins/identifyadmin.md`, checkedOn: READ },
      { url: `${D}/build-an-integration/learn-more/authentication.md`, checkedOn: READ },
      { url: `${D}/build-an-integration/learn-more/rest-apis/pagination.md`, checkedOn: READ },
      { url: `${D}/references/rest-api/errors/http-responses.md`, checkedOn: READ },
      { url: SPEC, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      SPEC,
      'Three fixed hosts by region: api.intercom.io, api.eu.intercom.io and api.au.intercom.io.',
    ],
    [
      'auth',
      'confirmed',
      `${D}/build-an-integration/learn-more/authentication.md`,
      'The access token goes as "Authorization: Bearer"; a wrong one is 401.',
    ],
    [
      'version',
      'confirmed',
      `${D}/references/rest-api/errors/http-responses.md`,
      'The header Intercom-Version chooses the version; without it the default of the app is used.',
    ],
    [
      'check',
      'confirmed',
      `${R}/admins/identifyadmin.md`,
      'GET /me answers with the admin of the token and with "app".',
    ],
    [
      'account',
      'confirmed',
      `${R}/admins/identifyadmin.md`,
      'The workspace is named by app.id_code and app.name.',
    ],
    [
      'find_by_email',
      'confirmed',
      `${R}/contacts/searchcontacts.md`,
      'POST /contacts/search takes query with field, operator and value, and answers with "data" whose rows have id, email, name and phone.',
    ],
    [
      'search_body',
      'not_documented',
      `${R}/contacts/searchcontacts.md`,
      'The whole body of a search by e-mail, as the program sends it.',
      'The documented example filters by a date; the body is put together from the documented schema, and another answer ends as unknown.',
    ],
    [
      'paging',
      'confirmed',
      `${D}/build-an-integration/learn-more/rest-apis/pagination.md`,
      'pagination.per_page is 1 to 150; the next cursor is pages.next.starting_after, and no "next" ends the list.',
    ],
    [
      'nothing',
      'confirmed',
      `${R}/contacts/searchcontacts.md`,
      'Nobody found is 200 with an empty "data".',
    ],
    [
      'escaped',
      'confirmed',
      `${R}/contacts/searchcontacts.md`,
      'Name and e-mail come HTML-escaped by default.',
      'A row whose address does not compare equal is not taken, and "not found" is never reported as "not there".',
    ],
    [
      'read',
      'confirmed',
      `${R}/contacts/showcontact.md`,
      'GET /contacts/<id> gives the contact; an unknown id is 404.',
    ],
    [
      'delete',
      'confirmed',
      `${R}/contacts/deletecontact.md`,
      'DELETE /contacts/<id> answers 200 with "deleted": true.',
      'Erasing stays refused in the program.',
    ],
    [
      'delete_meaning',
      'not_documented',
      `${R}/contacts/deletecontact.md`,
      'A deleted contact and its conversations are erased for good.',
      'It is not assumed: the report says only what the call answers, and conversations are a manual step.',
    ],
  ],
  raw: [
    'host',
    'auth',
    'version',
    'check',
    'account',
    'find_by_email',
    'paging',
    'nothing',
    'escaped',
    'read',
    'delete',
  ],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    npm: ['intercom-client'],
    composer: ['intercom/intercom-php'],
    hosts: ['api.intercom.io', 'api.eu.intercom.io', 'api.au.intercom.io'],
    env: ['INTERCOM_ACCESS_TOKEN', 'INTERCOM_TOKEN'],
  },
};
