import type { ServiceDefinitionInput } from '../schema.js';

const READ = '2026-12-27';

/**
 * Freshdesk, API v2. The permanent deletion of a contact also deletes every ticket of that contact and
 * cannot be undone, so here a refused erasure matters more than anywhere else. The list of contacts
 * shows neither blocked nor soft-deleted ones.
 */
export const freshdesk: ServiceDefinitionInput = {
  version: 1,
  id: 'freshdesk',
  labelPl: 'Freshdesk',
  descriptionEn: 'Freshdesk: the contact with this address',
  host: '{domain}.freshdesk.com',
  settings: {
    domain: {
      form: 'label',
      labelPl: 'pierwsza część adresu helpdesku, np. sklep dla sklep.freshdesk.com',
      labelEn: 'the first part of the helpdesk address, e.g. shop for shop.freshdesk.com',
    },
  },
  auth: { kind: 'basic', password: 'X' },
  check: { path: '/api/v2/account' },
  account: { path: '/api/v2/account', idAt: 'account_id', nameAt: 'account_name' },
  record: {
    resource: 'contact',
    labelPl: 'Kontakt w Freshdesk',
    recordPl: 'kontakt',
    lookPl: 'Contacts, wyszukiwanie po adresie',
    find: {
      by: 'email',
      path: '/api/v2/contacts',
      query: { email: '{value}' },
      result: 'list',
      paging: { kind: 'page', param: 'page', sizeParam: 'per_page', size: 100 },
      fields: {
        id: 'id',
        value: ['email', 'other_emails'],
        name: ['name'],
        phones: ['phone', 'mobile'],
      },
    },
    read: { path: '/api/v2/contacts/{id}', idAt: 'id', notFound: { status: 404 } },
    missingPl: [
      'zgłoszenia (tickets) tej osoby i rozmowy w nich: lista zgłoszeń pokazuje domyślnie tylko ostatnie 30 dni',
    ],
    erase: {
      method: 'DELETE',
      path: '/api/v2/contacts/{id}/hard_delete',
      query: { force: 'true' },
      success: [204],
      readBack: true,
      meansPl:
        'trwałe usunięcie kontaktu usuwa też wszystkie jego zgłoszenia i nie da się go cofnąć. Zwykłe usunięcie tylko przenosi kontakt do usuniętych, skąd można go przywrócić.',
    },
    manualPl: [
      'Zanim cokolwiek usuniesz, zdecyduj, czy zgłoszenia tej osoby trzeba zachować (reklamacje, spory): trwałe usunięcie kontaktu kasuje je wszystkie.',
      'W panelu Freshdesk otwórz Contacts, wyszukaj adres e-mail tej osoby i usuń kontakt, a potem usuń go trwale z listy usuniętych.',
      'Zapisz datę, kto to zrobił i ile zgłoszeń miał kontakt.',
    ],
  },
  staying: [
    {
      resource: 'hidden_contact',
      labelPl: 'Kontakty zablokowane i wcześniej usunięte (do przywrócenia)',
      reasonPl:
        'Lista kontaktów pokazuje domyślnie tylko kontakty niezablokowane i nieusunięte. Stonekeep nie przegląda pozostałych.',
      stepsPl: [
        'W panelu Freshdesk otwórz Contacts i przełącz widok na usunięte, a potem na zablokowane.',
        'Wyszukaj adres e-mail tej osoby. Znaleziony kontakt usuń trwale albo zapisz, dlaczego zostaje.',
      ],
      missingPl: 'kontakty tej osoby, które w Freshdesk są zablokowane albo usunięte',
    },
  ],
  permissionsPl: ['klucz API agenta; dokumentacja nie mówi, jaka rola może czytać dane konta'],
  limitsPl: [
    'Trwałe usunięcie kontaktu w Freshdesk kasuje też wszystkie jego zgłoszenia.',
    'Dokumentacja nie mówi, czy filtr po adresie obejmuje dodatkowe adresy kontaktu (other_emails) ani jak porównuje litery.',
    'Dokumentacja nie opisuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.',
    'Limit zależy od planu (od 50 wywołań na minutę w wersji próbnej).',
    'Adres własny helpdesku (CNAME) nie działa z API: potrzebny jest adres w domenie freshdesk.com.',
  ],
  docs: [{ url: 'https://developers.freshdesk.com/api/', checkedOn: READ }],
};
