import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const D = 'https://developers.hubspot.com/docs';
const L = `${D}/api-reference/legacy/crm/objects/contacts`;
const SEARCH = `${D}/api-reference/legacy/crm/search-the-crm.md`;
const KB = 'https://knowledge.hubspot.com/privacy-and-consent';

/**
 * HubSpot CRM, the contacts. An ordinary deletion only moves a contact to a bin for 90 days; the
 * permanent one is another call that this description does not make.
 */
export const hubspot: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'hubspot',
    labelPl: 'HubSpot',
    descriptionEn: 'HubSpot CRM: the contacts with this address',
    host: 'api.hubapi.com',
    settings: {},
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    check: { path: '/account-info/v3/details' },
    account: { path: '/account-info/v3/details', idAt: 'portalId' },
    record: {
      resource: 'contact',
      labelPl: 'Kontakt w HubSpot',
      recordPl: 'kontakt',
      lookPl: 'CRM, Kontakty, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        method: 'POST',
        path: '/crm/v3/objects/contacts/search',
        body: {
          filterGroups: [
            { filters: [{ propertyName: 'email', operator: 'EQ', value: '{value}' }] },
          ],
          properties: ['email', 'firstname', 'lastname', 'phone', 'mobilephone'],
        },
        pagingIn: 'body',
        result: 'list',
        rowsAt: 'results',
        totalAt: 'total',
        fault: { at: 'status', code: 'error' },
        paging: {
          kind: 'cursor',
          param: 'after',
          nextAt: 'paging.next.after',
          sizeParam: 'limit',
          size: 100,
        },
        fields: {
          id: 'id',
          value: ['properties.email'],
          name: [['properties.firstname', 'properties.lastname']],
          phones: ['properties.phone', 'properties.mobilephone'],
        },
      },
      read: {
        path: '/crm/v3/objects/contacts/{id}',
        query: { properties: 'email,firstname,lastname,phone,mobilephone' },
        idAt: 'id',
        notFound: { status: 404 },
      },
      missingPl: [
        'pozostałe właściwości kontaktu poza adresem, imieniem, nazwiskiem i telefonami',
        'transakcje, zgłoszenia, notatki, wiadomości, połączenia i spotkania powiązane z kontaktem',
        'kontakty, u których ten adres jest tylko adresem dodatkowym',
        'kontakty leżące w koszu (wyszukiwanie ich nie pokazuje)',
      ],
      erase: {
        method: 'DELETE',
        path: '/crm/v3/objects/contacts/{id}',
        success: [204],
        readBack: false,
        meansPl:
          'wywołanie przenosi kontakt do kosza HubSpot, skąd przez 90 dni da się go przywrócić. To nie jest trwałe usunięcie: do niego HubSpot ma osobne usunięcie zgodne z RODO, którego Stonekeep nie wywołuje.',
      },
      manualPl: [
        'W HubSpot otwórz CRM, Kontakty i wyszukaj adres e-mail tej osoby. Sprawdź też kontakty, u których jest to adres dodatkowy.',
        'Przejrzyj powiązane transakcje, zgłoszenia i notatki: zdecyduj, co trzeba zachować, i zapisz podstawę.',
        'W karcie kontaktu wybierz Działania, Usuń i zaznacz trwałe usunięcie zgodne z RODO (wymaga włączonych ustawień prywatności na koncie). Zwykłe usunięcie zostawia kontakt w koszu na 90 dni.',
        'Zapisz datę, kto to zrobił i zrzut potwierdzenia. HubSpot podaje, że trwałe usunięcie może potrwać do 30 dni.',
      ],
    },
    staying: [
      {
        resource: 'recycling_bin',
        labelPl: 'Kosz HubSpot',
        reasonPl:
          'Zwykle usunięty kontakt leży w koszu 90 dni i da się go przywrócić. Wyszukiwanie przez API kosza nie pokazuje, więc Stonekeep nie wie, czy osoba już tam jest.',
        stepsPl: [
          'W HubSpot otwórz Kontakty, Działania, Przywróć rekordy i sprawdź, czy jest tam kontakt tej osoby.',
          'Jeśli jest, usuń go trwale (usunięcie zgodne z RODO) i zapisz datę.',
        ],
      },
      {
        resource: 'linked_item',
        labelPl: 'Transakcje, zgłoszenia, notatki, wiadomości i połączenia powiązane z kontaktem',
        reasonPl:
          'Stonekeep czyta tylko kontakt. Dokumentacja API nie mówi, co dzieje się z powiązanymi wpisami po usunięciu kontaktu; pomoc HubSpot podaje, że część z nich zostaje przy innych rekordach.',
        stepsPl: [
          'W karcie kontaktu przejrzyj powiązane transakcje, zgłoszenia, notatki, wiadomości i połączenia.',
          'Usuń to, czego nie trzeba zachować. Dla reszty zapisz podstawę.',
        ],
        missingPl: 'transakcje, zgłoszenia, notatki i wiadomości powiązane z kontaktem w HubSpot',
      },
    ],
    lettersDocumented: true,
    permissionsPl: [
      'token aplikacji prywatnej z zakresem crm.objects.contacts.read. Zakresu crm.objects.contacts.write nie nadawaj: Stonekeep niczego tu nie usuwa',
    ],
    limitsPl: [
      'Szukany jest główny adres kontaktu (właściwość email). Dokumentacja nie mówi, czy to wyszukiwanie obejmuje adresy dodatkowe, więc takie kontakty sprawdź ręcznie.',
      'Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę wyników.',
      'Dokumentacja nie podaje, jak odpowiada odczyt kontaktu, którego nie ma. Stonekeep przyjmuje 404, a każdą inną odpowiedź traktuje jako nieznaną.',
      'Wyszukiwanie ma własny limit pięciu zapytań na sekundę na konto i oddaje najwyżej 10 000 wyników.',
      'Sprawdzenie klucza czyta dane konta (numer portalu, strefa czasowa, waluta), bez danych osób.',
    ],
    docs: [
      { url: SEARCH, checkedOn: READ },
      { url: `${L}/search/search-contacts.md`, checkedOn: READ },
      { url: `${L}/get-contact.md`, checkedOn: READ },
      { url: `${L}/delete-contact.md`, checkedOn: READ },
      { url: `${L}/gdpr/gdpr-delete-contact.md`, checkedOn: READ },
      {
        url: `${D}/api-reference/legacy/account/account-information/get-account-details.md`,
        checkedOn: READ,
      },
      { url: `${D}/developer-tooling/platform/usage-guidelines.md`, checkedOn: READ },
      { url: `${KB}/how-do-i-perform-a-gdpr-delete-in-hubspot`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      `${L}/search/search-contacts.md`,
      'One host for every account: https://api.hubapi.com.',
    ],
    [
      'auth',
      'confirmed',
      `${D}/apps/legacy-apps/private-apps/overview.md`,
      'The token of a private app goes as "Authorization: Bearer"; a wrong one is 401, a missing scope 403.',
    ],
    [
      'check',
      'confirmed',
      `${D}/api-reference/legacy/account/account-information/get-account-details.md`,
      'GET /account-info/v3/details answers with portalId and settings of the account, no person.',
    ],
    [
      'account',
      'confirmed',
      `${D}/api-reference/legacy/account/account-information/get-account-details.md`,
      'The account is named by "portalId".',
    ],
    [
      'find_by_email',
      'confirmed',
      SEARCH,
      'POST /crm/v3/objects/contacts/search takes filterGroups with propertyName, operator EQ and value, and answers with "results" whose rows have "id" and "properties".',
    ],
    [
      'search_body',
      'not_documented',
      SEARCH,
      'The whole body of a search by e-mail, as the program sends it.',
      'The documented example filters with another operator; the body is put together from the documented members, and another answer ends as unknown.',
    ],
    ['letters', 'confirmed', SEARCH, 'Values of a filter are compared without regard to case.'],
    [
      'paging',
      'confirmed',
      SEARCH,
      'limit (at most 200) and after go in the body; the next cursor is paging.next.after, and its absence ends the list.',
    ],
    [
      'nothing',
      'not_documented',
      SEARCH,
      'Nobody found is 200 with empty "results".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'additional_emails',
      'not_documented',
      SEARCH,
      'A contact that has the address only as an additional one is found by this search.',
      'It is not assumed: such contacts are named as a manual check, and "not found" is never reported as "not there".',
    ],
    [
      'read',
      'confirmed',
      `${L}/get-contact.md`,
      'GET /crm/v3/objects/contacts/<id> with "properties" gives the same object.',
    ],
    [
      'read_missing',
      'not_documented',
      `${L}/get-contact.md`,
      'An unknown contact id is answered with 404.',
      'Any other answer ends as an error, never as "not there".',
    ],
    [
      'delete',
      'confirmed',
      `${L}/delete-contact.md`,
      'DELETE /crm/v3/objects/contacts/<id> answers 204 and moves the contact to the recycling bin, restorable for 90 days.',
      'Erasing stays refused in the program; the permanent deletion is a manual step.',
    ],
    [
      'gdpr_delete',
      'confirmed',
      `${L}/gdpr/gdpr-delete-contact.md`,
      'The permanent deletion is another call, POST …/contacts/gdpr-delete, which the program never sends.',
    ],
    [
      'gdpr_delay',
      'confirmed',
      `${KB}/how-do-i-perform-a-gdpr-delete-in-hubspot`,
      'A permanent deletion may take up to 30 days and leaves anonymised statistics.',
      'Read through a summarising reader only; it is used in the manual step, not in code.',
    ],
  ],
  raw: [
    'host',
    'auth',
    'check',
    'account',
    'find_by_email',
    'letters',
    'paging',
    'read',
    'delete',
    'gdpr_delete',
  ],
  marks: { key: ['host', 'auth', 'check'], account: ['account'], nothing: ['nothing'] },
  signs: {
    npm: ['@hubspot/api-client'],
    composer: ['hubspot/api-client'],
    hosts: ['api.hubapi.com'],
    env: ['HUBSPOT_ACCESS_TOKEN', 'HUBSPOT_API_KEY', 'HUBSPOT_PRIVATE_APP_TOKEN'],
  },
};
