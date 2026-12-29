import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const D = 'https://developer.zendesk.com';
const OAS = `${D}/zendesk/oas.yaml`;
const SEARCH_HELP = 'https://support.zendesk.com/hc/en-us/articles/4408886879258';

/**
 * Zendesk Support, the users (the people who write in). The client id and its secret are exchanged
 * for a token first. A deletion is two steps there, and the second is left to a person.
 */
export const zendesk: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'zendesk',
    labelPl: 'Zendesk',
    descriptionEn: 'Zendesk Support: the users with this address',
    host: '{subdomain}.zendesk.com',
    settings: {
      subdomain: {
        form: 'label',
        labelPl: 'nazwa konta Zendesk, np. sklep dla sklep.zendesk.com',
        labelEn: 'the name of the Zendesk account, e.g. shop for shop.zendesk.com',
      },
    },
    auth: {
      kind: 'token',
      path: '/oauth/tokens',
      send: 'json',
      fields: { grant_type: 'client_credentials', scope: 'users:read account_settings:read' },
      tokenAt: 'access_token',
    },
    check: { path: '/api/v2/account/settings' },
    record: {
      resource: 'user',
      labelPl: 'Użytkownik w Zendesk',
      recordPl: 'użytkownik',
      lookPl: 'Klienci, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        path: '/api/v2/users/search',
        query: { query: 'email:{value}' },
        result: 'list',
        rowsAt: 'users',
        // The page of the search shows no `count`; the guide to offset paging does.
        totalAt: 'count',
        totalOptional: true,
        paging: { kind: 'page', param: 'page', first: 1, sizeParam: 'per_page', size: 100 },
        fields: { id: 'id', value: ['email'], name: ['name'], phones: ['phone'] },
      },
      read: { path: '/api/v2/users/{id}', at: 'user', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'zgłoszenia i komentarze tej osoby',
        'pozostałe adresy i numery użytkownika (Zendesk pokazuje w wyszukiwaniu tylko adres do powiadomień)',
        'użytkownicy już usunięci, którzy czekają na trwałe usunięcie',
      ],
      erase: {
        method: 'DELETE',
        path: '/api/v2/users/{id}',
        success: [200],
        readBack: false,
        meansPl:
          'wywołanie usuwa użytkownika z listy, ale Zendesk sam podaje, że dla RODO potrzebny jest drugi krok: trwałe usunięcie z listy usuniętych użytkowników. Tego drugiego kroku Stonekeep nie wykonuje.',
      },
      manualPl: [
        'W Zendesk otwórz Klienci i wyszukaj adres e-mail tej osoby. Sprawdź też użytkowników, u których to adres dodatkowy.',
        'Przejrzyj jej zgłoszenia: zdecyduj, co trzeba zachować (np. reklamacje), i zapisz podstawę.',
        'Usuń użytkownika, a potem w Centrum administracyjnym otwórz Usunięci użytkownicy i usuń go trwale. Dopiero ten drugi krok usuwa dane.',
        'Zapisz datę obu kroków i kto je wykonał. Postęp trwałego usunięcia pokazuje Zendesk przy usuniętym użytkowniku.',
      ],
    },
    staying: [
      {
        resource: 'deleted_user',
        labelPl: 'Lista usuniętych użytkowników Zendesk',
        reasonPl:
          'Po zwykłym usunięciu użytkownik zostaje na liście usuniętych, dopóki ktoś nie usunie go trwale. Stonekeep tej listy nie czyta i nie zmienia.',
        stepsPl: [
          'W Centrum administracyjnym Zendesk otwórz Usunięci użytkownicy i wyszukaj tę osobę.',
          'Usuń ją trwale i zapisz datę.',
        ],
      },
      {
        resource: 'ticket',
        labelPl: 'Zgłoszenia i komentarze tej osoby',
        reasonPl:
          'Stonekeep czyta tylko użytkownika. Przeczytane strony dokumentacji nie mówią, co dzieje się ze zgłoszeniami i komentarzami po usunięciu użytkownika.',
        stepsPl: [
          'W karcie użytkownika przejrzyj zgłoszenia, w których pisała ta osoba albo była w kopii.',
          'Usuń albo zanonimizuj to, czego nie trzeba zachować. Dla reszty zapisz podstawę.',
        ],
        missingPl: 'zgłoszenia i komentarze tej osoby w Zendesk',
      },
    ],
    lettersDocumented: false,
    permissionsPl: [
      'klient OAuth typu poufnego z przepływem client credentials: identyfikator klienta jako klucz i jego sekret jako drugi sekret',
      'zakresy users:read i account_settings:read, tylko do odczytu. Zakresu users:write nie nadawaj: Stonekeep niczego tu nie usuwa',
    ],
    limitsPl: [
      'Dokumentacja pokazuje liczbę wyników w polu count, ale nie mówi wprost, co ona liczy. Gdy usługa ją przysyła, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”. Gdy jej nie ma, niczego z tego nie wnioskuje.',
      'Zapytanie „email:adres” jest złożone z dwóch stron dokumentacji (opis wywołania i opis składni wyszukiwania); w całości nie pokazuje go żadna. Nie wiadomo też, czy dopasowanie jest dokładne, więc Stonekeep bierze tylko wiersze z tym samym adresem.',
      'Wyszukiwanie pokazuje adres do powiadomień. Użytkownik, który ma ten adres jako dodatkowy, może zostać pominięty: sprawdź go ręcznie.',
      'Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w zapytaniu: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.',
      'Token jest pobierany na czas jednego uruchomienia i nigdzie nie jest zapisywany. Gdy Zendesk go odrzuci, Stonekeep prosi o nowy jeden raz.',
      'Sprawdzenie klucza czyta ustawienia konta, bez danych osób. Wywołanie „kim jestem” Zendesk pozwala też bez logowania, więc niczego by nie dowodziło. Nazwy konta Stonekeep nie pokazuje.',
      'Dokumentacja nie opisuje odpowiedzi na zły sekret ani na brak wyników. Zendesk wydaje token także dla nieznanego zakresu i odmawia dopiero przy wywołaniu (403).',
      'Wyszukiwanie oddaje najwyżej 10 000 rekordów na zapytanie.',
    ],
    docs: [
      { url: OAS, checkedOn: READ },
      { url: `${D}/api-reference/introduction/security-and-auth/`, checkedOn: READ },
      { url: `${D}/api-reference/introduction/pagination/`, checkedOn: READ },
      { url: `${D}/api-reference/introduction/rate-limits/`, checkedOn: READ },
      { url: `${D}/api-reference/introduction/requests/`, checkedOn: READ },
      { url: SEARCH_HELP, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      OAS,
      'The API of an account is at https://<subdomain>.zendesk.com/api/v2.',
    ],
    [
      'auth',
      'confirmed',
      OAS,
      'POST /oauth/tokens with grant_type client_credentials, client_id, client_secret and scope, as JSON, answers 201 with "access_token", which then goes as "Authorization: Bearer".',
    ],
    [
      'scope_form',
      'confirmed',
      OAS,
      'Several scopes go in one string, separated by spaces; an unknown scope still gives a token and the calls then answer 403.',
    ],
    [
      'auth_error',
      'not_documented',
      OAS,
      'A wrong client secret is answered with 401.',
      'An answer without a token ends as an error, never as done.',
    ],
    [
      'check',
      'confirmed',
      OAS,
      'GET /api/v2/account/settings needs an agent with the scope account_settings:read and holds no person.',
    ],
    [
      'find_by_email',
      'confirmed',
      OAS,
      'GET /api/v2/users/search takes "query" in the search syntax, page and per_page, and answers with "users" that have id, email, name and phone.',
    ],
    [
      'email_keyword',
      'not_documented',
      SEARCH_HELP,
      'query=email:<address> brings the users with exactly this address.',
      'The keyword stands on the help page of the search syntax, the call in the specification; no page shows both together. Only rows with the same address are taken.',
    ],
    [
      'paging',
      'confirmed',
      `${D}/api-reference/introduction/pagination/`,
      'per_page is at most 100 and pages are counted from 1.',
    ],
    [
      'nothing',
      'not_documented',
      OAS,
      'Nobody found is 200 with empty "users".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    ['read', 'confirmed', OAS, 'GET /api/v2/users/<id> gives the user in "user".'],
    [
      'read_missing',
      'not_documented',
      OAS,
      'An unknown user id is answered with 404.',
      'The 404 body is documented for another call only. Another answer ends as an error.',
    ],
    [
      'delete',
      'confirmed',
      OAS,
      'DELETE /api/v2/users/<id> answers 200; for the GDPR a second call on /api/v2/deleted_users/<id> is needed.',
      'Erasing stays refused in the program; the second step is a manual one.',
    ],
    [
      'tickets',
      'not_documented',
      OAS,
      'The tickets and comments of a deleted user lose her data.',
      'It is not assumed: tickets are a manual step.',
    ],
  ],
  raw: ['host', 'auth', 'scope_form', 'check', 'find_by_email', 'paging', 'read', 'delete'],
  marks: { key: ['host', 'auth', 'check'], account: [], nothing: ['nothing'] },
  signs: {
    npm: ['node-zendesk'],
    composer: ['zendesk/zendesk_api_client_php'],
    hosts: ['zendesk.com'],
    env: ['ZENDESK_SUBDOMAIN', 'ZENDESK_CLIENT_ID', 'ZENDESK_API_TOKEN'],
  },
};
