import type { ServiceDefinitionInput } from '../schema.js';

const READ = '2026-12-27';

/**
 * Pipedrive, persons through API v2. A deleted person is only marked, and removed for good after 30
 * days. The documentation does not say what happens to her deals, notes, mail and files.
 */
export const pipedrive: ServiceDefinitionInput = {
  version: 1,
  id: 'pipedrive',
  labelPl: 'Pipedrive',
  descriptionEn: 'Pipedrive: the persons with this address',
  host: '{domain}.pipedrive.com',
  settings: {
    domain: {
      form: 'label',
      labelPl: 'domena firmy w Pipedrive, np. firma dla firma.pipedrive.com',
      labelEn: 'the company domain in Pipedrive, e.g. company for company.pipedrive.com',
    },
  },
  auth: { kind: 'header', header: 'x-api-token', format: '{secret}' },
  check: { path: '/api/v1/users/me' },
  account: { path: '/api/v1/users/me', idAt: 'data.company_id', nameAt: 'data.company_name' },
  record: {
    resource: 'person',
    labelPl: 'Osoba kontaktowa w Pipedrive',
    recordPl: 'wpis osoby',
    lookPl: 'Kontakty, Osoby, wyszukiwanie po adresie',
    find: {
      by: 'email',
      path: '/api/v2/persons/search',
      query: { term: '{value}', fields: 'email', exact_match: 'true' },
      result: 'list',
      rowsAt: 'data.items',
      rowAt: 'item',
      paging: {
        kind: 'cursor',
        param: 'cursor',
        nextAt: 'additional_data.next_cursor',
        sizeParam: 'limit',
        size: 100,
      },
      fields: { id: 'id', value: ['emails'], name: ['name'], phones: ['phones'] },
    },
    read: { path: '/api/v2/persons/{id}', at: 'data', idAt: 'id', notFound: { status: 404 } },
    missingPl: [
      'szanse sprzedaży, aktywności, notatki, wiadomości e-mail i pliki powiązane z tą osobą',
    ],
    erase: {
      method: 'DELETE',
      path: '/api/v2/persons/{id}',
      success: [200],
      readBack: false,
      meansPl:
        'wywołanie oznacza osobę jako usuniętą, a po 30 dniach Pipedrive usuwa ją trwale. Dokumentacja nie opisuje ani natychmiastowego usunięcia, ani tego, co dzieje się z jej szansami, notatkami i pocztą.',
    },
    manualPl: [
      'W Pipedrive otwórz Kontakty, Osoby i wyszukaj adres e-mail tej osoby.',
      'Przejrzyj jej szanse sprzedaży, notatki, wiadomości i pliki: zdecyduj, co trzeba zachować, a resztę usuń.',
      'Usuń wpis osoby. Zapisz datę: Pipedrive podaje, że trwale usuwa po 30 dniach.',
    ],
  },
  staying: [
    {
      resource: 'linked_item',
      labelPl: 'Szanse sprzedaży, aktywności, notatki, poczta i pliki tej osoby',
      reasonPl:
        'Dokumentacja nie mówi, co dzieje się z nimi po usunięciu osoby. Stonekeep ich nie czyta ani nie zmienia.',
      stepsPl: [
        'W karcie osoby w Pipedrive przejrzyj szanse sprzedaży, aktywności, notatki, wiadomości i pliki.',
        'Usuń to, czego nie trzeba zachować. Dla reszty zapisz podstawę (np. dokumentacja umowy).',
      ],
      missingPl: 'szanse sprzedaży, notatki, poczta i pliki tej osoby w Pipedrive',
    },
    {
      resource: 'pending_delete',
      labelPl: 'Wpis osoby do czasu trwałego usunięcia (30 dni)',
      reasonPl:
        'Pipedrive trzyma usunięty wpis jeszcze 30 dni. Dokumentacja nie opisuje, jak sprawdzić ani przyspieszyć trwałe usunięcie.',
      stepsPl: [
        'Zdecyduj, czy wystarczy poczekać 30 dni. Jeśli tak, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
        'Jeśli nie, napisz do obsługi Pipedrive i zapisz numer zgłoszenia.',
      ],
    },
  ],
  lettersDocumented: true,
  permissionsPl: ['token API użytkownika (x-api-token); widzi tylko to, co widzi ten użytkownik'],
  limitsPl: [
    'Token widzi tylko osoby widoczne dla swojego użytkownika. Wpisów ukrytych przed nim Stonekeep nie znajdzie.',
    'Dokumentacja nie mówi, czy wyszukiwanie pokazuje osoby już oznaczone jako usunięte, ani po jakim czasie nowy wpis da się wyszukać.',
    'Wyszukiwanie jest drogie w limicie Pipedrive (20 jednostek) i ograniczone do 10 wywołań na 2 sekundy.',
    'Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.',
  ],
  docs: [
    { url: 'https://developers.pipedrive.com/docs/api/v1/Persons', checkedOn: READ },
    { url: 'https://developers.pipedrive.com/docs/api/v1/Users', checkedOn: READ },
    { url: 'https://developers.pipedrive.com/docs/api/v1/openapi-v2.yaml', checkedOn: READ },
    { url: 'https://pipedrive.readme.io/docs/core-api-concepts-authentication', checkedOn: READ },
    { url: 'https://pipedrive.readme.io/docs/core-api-concepts-pagination', checkedOn: READ },
    { url: 'https://pipedrive.readme.io/docs/core-api-concepts-rate-limiting', checkedOn: READ },
  ],
};
