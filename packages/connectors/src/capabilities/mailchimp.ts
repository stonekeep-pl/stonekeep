import type { PluginCapabilities } from '../capabilities.js';

/**
 * Based on the Marketing API 3.0 pages listed in `docs`. The plugin is run only against the local fake
 * in test/contract.test.ts (search and permanent delete), so nothing is above `mock`. Unsubscribe, archive and permanent delete are three different
 * things: only the permanent delete is called, and only it is declared as `erase`.
 */
/** One step for the three places that only the panel of Mailchimp shows. */
const IN_PANEL_PL = [
  'Wyszukaj adres e-mail tej osoby w panelu Mailchimp. Sprawdź trzy miejsca: zarchiwizowane kontakty, raporty kampanii (otwarcia i kliknięcia) oraz klientów i zamówienia podłączonego sklepu.',
  'Usuń trwale to, co znajdziesz. Archiwizacja nie wystarcza, bo zostawia dane osoby.',
  'Zapisz, co i kiedy sprawdzono. Jeśli nie masz podłączonego sklepu, osoba odpowiedzialna może to raz zatwierdzić w retentionApprovals.',
];

export const mailchimpCapabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'Mailchimp',
  resources: [
    {
      resource: 'subscriber',
      labelPl: 'Subskrybent w wybranych odbiorcach (audience)',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Szukamy adresu e-mail osobno w każdej wskazanej liście odbiorców.',
        },
        export: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Mailchimp pozwala pobrać dane osoby, ale Stonekeep tego nie robi.',
        },
        unsubscribe: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Wypisanie to nie usunięcie: osoba zostaje w bazie. Stonekeep tego nie robi.',
        },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Trwałe usunięcie (delete-permanent): kasuje dane osobowe i blokuje ponowny import. Archiwizacja to co innego.',
        },
        confirm: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Po usunięciu nie sprawdzamy wyniku. Pewność daje dopiero kolejne uruchomienie.',
        },
      },
    },
    {
      resource: 'archived_contact',
      labelPl: 'Zarchiwizowane kontakty',
      operations: {
        search: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl:
            'Dokumentacja nie mówi, czy wyszukiwanie ich znajduje. Archiwizacja zostawia dane osoby, więc sprawdź zarchiwizowane kontakty w panelu.',
        },
        erase: { api: 'unknown', implemented: false, verified: 'none' },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: IN_PANEL_PL,
        },
      },
    },
    {
      resource: 'campaign_report',
      labelPl: 'Raporty kampanii',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          notePl: 'Dane o otwarciach i kliknięciach sprawdź w panelu.',
          stepsPl: IN_PANEL_PL,
        },
      },
    },
    {
      resource: 'ecommerce_customer',
      labelPl: 'Klienci i zamówienia (e-commerce)',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
        erase: { api: 'unknown', implemented: false, verified: 'none' },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: IN_PANEL_PL,
        },
      },
    },
    {
      resource: 'other_audience',
      labelPl: 'Inne listy odbiorców',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Stonekeep sprawdza też listy spoza konfiguracji. Gdy osoba tam jest, podaje to i niczego na nich nie zmienia.',
        },
      },
    },
  ],
  matching: [
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Mailchimp ma w liście jeden wpis na adres e-mail zapisany małymi literami, więc wyszukiwanie jest dokładne. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  // Mailchimp API keys carry no scopes in what we read; the key sees whatever its user sees.
  permissions: ['klucz API konta z dostępem do wskazanych list (zakresów nie sprawdzono)'],
  dryRun: 'reads_only',
  docs: [
    {
      url: 'https://mailchimp.com/developer/marketing/docs/fundamentals/',
      checkedOn: '2026-12-26',
    },
    { url: 'https://mailchimp.com/developer/marketing/docs/errors/', checkedOn: '2026-12-26' },
    {
      url: 'https://mailchimp.com/developer/marketing/api-concepts/authentication',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://mailchimp.com/developer/marketing/api-concepts/rate-limits-and-timeouts/',
      checkedOn: '2026-12-26',
    },
    { url: 'https://mailchimp.com/help/delete-contacts/', checkedOn: '2026-12-26' },
    {
      url: 'https://mailchimp.com/developer/marketing/api/lists/list',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://mailchimp.com/developer/marketing/api/list-members/delete-list-member/',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://mailchimp.com/developer/marketing/api/list-members/archive-list-member/',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://mailchimp.com/developer/marketing/api/list-members/get-member-info/',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://mailchimp.com/developer/marketing/api/list-members/add-or-update-list-member/',
      checkedOn: '2026-12-15',
    },
  ],
  limitsPl: [
    'Sprawdzone tylko na lokalnej atrapie Mailchimpa, nie na prawdziwym koncie.',
    '„Osoby nie ma w liście” Stonekeep przyjmuje tylko po odpowiedzi 404 w postaci opisanej przez Mailchimpa (tytuł „Resource Not Found”). Strona o błędach podaje ten tytuł, ale nie pokazuje całej odpowiedzi 404. Każda inna odpowiedź 404, na przykład strona serwera pośredniczącego, kończy się wynikiem „nie wiadomo, sprawdź ręcznie”.',
    'Gdy nie ma osoby w liście, sprawdzamy jeszcze, czy lista istnieje. Przy błędnym identyfikatorze listy wynik to „nie wiadomo”, a nie „osoby nie ma”.',
    'Raporty kampanii i dane sklepu nie są sprawdzane.',
    'Dokumentacja Mailchimpa nie mówi, czy wyszukiwanie po adresie znajduje kontakty zarchiwizowane. Sprawdź je w panelu.',
    'Dokumentacja podaje jeden adres API (api.mailchimp.com). Dla klucza z końcówką centrum danych (np. -us21) Stonekeep używa adresu tego centrum, dla klucza bez końcówki adresu z dokumentacji.',
  ],
  gdprRole: 'to_be_assessed',
};
