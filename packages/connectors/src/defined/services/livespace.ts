import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const DOCS = 'https://api.docs.livespace.io';

/**
 * Livespace CRM, persons through API v2 (a beta when read). A deleted person goes to the trash of
 * Livespace, from where a user can bring her back: that is hiding, not erasing.
 */
export const livespace: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'livespace',
    labelPl: 'Livespace',
    descriptionEn: 'Livespace CRM: the persons with this address',
    host: '{tenantHost}',
    settings: {
      tenantHost: {
        form: 'host',
        labelPl: 'adres konta Livespace z Ustawień konta, API, np. firma.livespace.io',
        labelEn:
          'the address of the Livespace account from the account settings, API, e.g. company.livespace.io',
      },
    },
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    check: { path: '/api/v2/users/me' },
    record: {
      resource: 'person',
      labelPl: 'Osoba w Livespace',
      recordPl: 'wpis osoby',
      lookPl: 'Kontakty, Osoby, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        method: 'POST',
        path: '/api/v2/people/searches',
        body: { filter: { field: 'communication.email', operator: 'eq', value: '{value}' } },
        pagingIn: 'body',
        paging: { kind: 'page', param: 'page', first: 1, sizeParam: 'perPage', size: 100 },
        result: 'list',
        rowsAt: 'data',
        // Documented as capped at 10 000; whether the list of people sends it was not confirmed.
        totalAt: 'extra.totalCount',
        totalOptional: true,
        fields: {
          id: 'id',
          value: ['communication.email'],
          name: [['firstName', 'lastName']],
          phones: ['communication.phoneMobile', 'communication.phoneLandline'],
        },
      },
      read: { path: '/api/v2/people/{id}', at: 'data', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'notatki, wiadomości e-mail i połączenia przypięte do tej osoby (Livespace trzyma je osobno)',
        'osoby w koszu Livespace: wyszukiwanie ich nie pokazuje',
      ],
      erase: {
        method: 'DELETE',
        path: '/api/v2/people/{id}',
        success: [204],
        readBack: true,
        meansPl:
          'wywołanie przenosi osobę do kosza Livespace, skąd użytkownik może ją przywrócić. To ukrycie, a nie usunięcie: dokumentacja nie opisuje ani trwałego usunięcia, ani czasu trzymania kosza.',
      },
      manualPl: [
        'W Livespace otwórz Kontakty, Osoby i wyszukaj adres e-mail tej osoby.',
        'Przejrzyj jej notatki, wiadomości, połączenia i szanse sprzedaży: zdecyduj, co trzeba zachować, i zapisz podstawę.',
        'Usuń osobę, a potem usuń ją także z kosza. Jeśli panel na to nie pozwala, poproś obsługę Livespace o trwałe usunięcie i zapisz numer zgłoszenia.',
      ],
    },
    staying: [
      {
        resource: 'trash',
        labelPl: 'Kosz Livespace',
        reasonPl:
          'Usunięta osoba trafia do kosza i da się ją przywrócić. Dokumentacja nie opisuje, jak opróżnić kosz przez API ani jak długo kosz trzyma wpisy.',
        stepsPl: [
          'Sprawdź kosz w Livespace i usuń z niego wpis tej osoby.',
          'Jeśli się nie da, napisz do obsługi Livespace i zapisz numer zgłoszenia.',
        ],
      },
      {
        resource: 'linked_item',
        labelPl: 'Notatki, wiadomości e-mail, połączenia i szanse sprzedaży tej osoby',
        reasonPl:
          'Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia.',
        stepsPl: [
          'W karcie osoby przejrzyj notatki, wiadomości, połączenia i szanse sprzedaży.',
          'Usuń to, czego nie trzeba zachować. Dla reszty zapisz podstawę.',
        ],
        missingPl: 'notatki, wiadomości, połączenia i szanse sprzedaży tej osoby w Livespace',
      },
    ],
    lettersDocumented: true,
    permissionsPl: [
      'klucz API v2 (ls_…) z zakresem crm:person:read; zakresy nadaje się przy tworzeniu klucza. Usuwanie wymagałoby zakresu crm:person:delete: nie nadawaj go, Stonekeep niczego tu nie usuwa',
      'na koncie musi być włączone API v2 (Livespace Labs)',
    ],
    limitsPl: [
      'Dokumentacja podaje liczbę wyników w polu extra.totalCount (najwyżej 10 000), ale nie potwierdziliśmy, że lista osób ją przysyła. Gdy jest, Stonekeep porównuje ją z liczbą odczytanych wpisów i przy różnicy kończy wynikiem „nie wiadomo, sprawdź ręcznie”.',
      'API v2 było wersją beta w dniu czytania dokumentacji: adresy i nagłówki limitów mogą się zmienić.',
      'Klucz znajduje tylko osoby, które widzi w całości. Wpisów ukrytych przed nim Stonekeep nie znajdzie.',
      'Sprawdzenie klucza czyta dane użytkownika integracji (imię, nazwisko, adres). Nazwy konta dokumentacja nie podaje.',
      'Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono, ani liczb limitu. Stonekeep przyjmuje tylko pustą listę.',
      'Osoba zapisana tylko z numerem telefonu nie jest szukana.',
    ],
    docs: [
      { url: `${DOCS}/getting-started/`, checkedOn: READ },
      { url: `${DOCS}/authentication/`, checkedOn: READ },
      { url: `${DOCS}/searching/`, checkedOn: READ },
      { url: `${DOCS}/pagination/`, checkedOn: READ },
      { url: `${DOCS}/conventions/`, checkedOn: READ },
      { url: `${DOCS}/errors/`, checkedOn: READ },
      { url: `${DOCS}/openapi.json`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      `${DOCS}/getting-started/`,
      'The API is at https://<account host>/api/v2.',
    ],
    [
      'auth',
      'confirmed',
      `${DOCS}/authentication/`,
      'The key goes as "Authorization: Bearer ls_…"; a wrong key is 401, a missing scope 403.',
    ],
    [
      'check',
      'confirmed',
      `${DOCS}/getting-started/`,
      'GET /users/me answers 200 for a valid key and needs no scope.',
    ],
    [
      'find_by_email',
      'confirmed',
      `${DOCS}/searching/`,
      'POST /people/searches with a filter on communication.email and the operator eq matches exactly, whatever the case.',
    ],
    [
      'search_body',
      'not_documented',
      `${DOCS}/searching/`,
      'The whole body of a search by e-mail, as the program sends it.',
      'The body is put together from the documented members and the documented phone example; another answer ends as unknown.',
    ],
    [
      'email_shape',
      'confirmed',
      `${DOCS}/openapi.json`,
      'The e-mails of a person in the answer are a list of plain strings (the Communication schema).',
    ],
    [
      'paging',
      'confirmed',
      `${DOCS}/pagination/`,
      'page and perPage go in the body of a search; perPage is at most 500.',
    ],
    [
      'nothing',
      'not_documented',
      `${DOCS}/searching/`,
      'Nobody found is 200 with an empty "data".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'read',
      'confirmed',
      `${DOCS}/openapi.json`,
      'GET /people/<id> gives the person in "data"; an unknown or deleted id is 404.',
    ],
    [
      'delete',
      'confirmed',
      `${DOCS}/conventions/`,
      'DELETE /people/<id> answers 204 and moves the person to the trash, from where she can be restored.',
    ],
  ],
  raw: ['host', 'check', 'find_by_email', 'email_shape', 'paging', 'read', 'delete'],
  marks: { key: ['host', 'auth', 'check'], account: [], nothing: ['nothing'] },
  signs: { hosts: ['livespace.io'], env: ['LIVESPACE_API_KEY'] },
};
