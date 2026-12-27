import type { PluginCapabilities } from '../capabilities.js';

/** Based on the Management API v2 pages listed in `docs`; the mock in test/fakes.ts is the only run. */
/** One step for what hangs on a profile: sessions and memberships are checked in one look. */
const AFTER_PROFILE_PL = [
  'Po usunięciu profilu wyszukaj w panelu Auth0 identyfikator albo adres e-mail tej osoby. Sprawdź, czy nie została aktywna sesja, token odświeżania ani członkostwo w organizacji.',
  'Jeśli coś zostało, usuń to w panelu Auth0.',
  'Zapisz, co i kiedy sprawdzono. Jeśli nie używasz organizacji ani tokenów odświeżania, osoba odpowiedzialna może to raz zatwierdzić w retentionApprovals.',
];

export const auth0Capabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'Auth0',
  resources: [
    {
      resource: 'user',
      labelPl: 'Profil użytkownika',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Po numerze konta lub e-mailu. Szukanie po e-mailu nie dowodzi, że to wszystkie konta.',
        },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Usuwa profil bez cofnięcia, także w trybie czyszczenia danych (anonymize).',
        },
        confirm: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Po usunięciu nie sprawdzamy wyniku.',
        },
      },
    },
    {
      resource: 'other_user',
      labelPl: 'Inne konta z tym samym adresem e-mail',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Na przykład konto z logowaniem przez Google. Stonekeep podaje, ile ich jest, i nie usuwa ich bez potwierdzenia człowieka.',
        },
      },
    },
    {
      resource: 'log',
      labelPl: 'Dzienniki zdarzeń (logi)',
      operations: {
        search: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Auth0 pozwala odczytać logi, ale Stonekeep ich nie sprawdza.',
        },
        erase: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'W dokumentacji nie znaleźliśmy usuwania logów.',
        },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          notePl:
            'Auth0 trzyma logi od 1 do 30 dni, zależnie od planu. Okres dla Twojego konta sprawdź w panelu Auth0.',
          stepsPl: [
            'Sprawdź w panelu Auth0, jak długo Twój plan trzyma logi (od 1 do 30 dni). W logach zostaje adres e-mail i adres IP tej osoby.',
            'Jeśli logi trafiają też do innego systemu (eksport logów), usuń lub zanonimizuj je tam osobno.',
            'Osoba odpowiedzialna może raz zatwierdzić ten okres w retentionApprovals. Bez tego każdy wniosek zostaje otwarty, dopóki ktoś nie zapisze, że to sprawdził.',
          ],
        },
      },
    },
    {
      resource: 'session',
      labelPl: 'Sesje i tokeny odświeżania',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
        erase: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Auth0 pozwala usunąć sesje użytkownika, ale Stonekeep tego nie robi. Usunięcie profilu nie jest tu potwierdzone jako koniec sesji.',
        },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: AFTER_PROFILE_PL,
        },
      },
    },
    {
      resource: 'organization_member',
      labelPl: 'Członkostwo w organizacjach',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
        erase: {
          api: 'unknown',
          implemented: false,
          verified: 'none',
          notePl: 'Nie wiemy, czy członkostwa znikają razem z profilem.',
        },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: AFTER_PROFILE_PL,
        },
      },
    },
  ],
  matching: [
    {
      field: 'userId',
      trust: 'exact',
      notePl: 'Numer konta nadany przez Auth0, np. auth0|abc. Trafienie jest pewne.',
    },
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Auth0 rozróżnia wielkość liter w adresie, a na małe litery zamienia go tylko przy logowaniu hasłem. Jakieś konto mogło zostać pominięte. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  permissions: ['read:users', 'delete:users'],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://auth0.com/docs/api/authentication', checkedOn: '2026-12-26' },
    {
      url: 'https://auth0.com/docs/api/management/v2/users/get-users-by-id',
      checkedOn: '2026-12-26',
    },
    { url: 'https://auth0.com/docs/api/management/v2/users/get-users', checkedOn: '2026-12-26' },
    {
      url: 'https://auth0.com/docs/customize/custom-domains/configure-features-to-use-custom-domains',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/manage-users/user-accounts/delete-users',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/troubleshoot/customer-support/operational-policies/rate-limit-policy',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/deploy-monitor/logs/log-data-retention',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/secure/data-privacy-and-compliance/gdpr',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/api/management/v2/users/delete-users-by-id',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/api/management/v2/users-by-email/get-users-by-email',
      checkedOn: '2026-12-26',
    },
    {
      url: 'https://auth0.com/docs/api/management/v2/users/delete-sessions-for-user',
      checkedOn: '2026-12-15',
    },
    { url: 'https://auth0.com/docs/api/management/v2/logs/get-logs', checkedOn: '2026-12-26' },
    {
      url: 'https://auth0.com/docs/api/management/v2/organizations/get-organization-member-roles',
      checkedOn: '2026-12-15',
    },
  ],
  limitsPl: [
    'Sprawdzone tylko na lokalnej atrapie, nie na prawdziwym Auth0.',
    'Konto z odpowiedzi na wyszukiwanie po adresie musi mieć ten adres. Konto z innym adresem albo bez adresu kończy się wynikiem „nie wiadomo, sprawdź ręcznie” i nie jest usuwane.',
    'Logi, sesje, tokeny odświeżania i członkostwa w organizacjach nie są sprawdzane ani usuwane.',
    'Usunięcie profilu jest nieodwracalne.',
    'Przy własnej domenie Auth0 wpisz w konfiguracji audience z adresem dzierżawy (np. https://nazwa.eu.auth0.com/api/v2/). Bez tego Stonekeep nie zaczyna pracy.',
    'Dokumentacja nie podaje kodu błędu dla konta, którego nie ma, ani odpowiedzi 404 przy usuwaniu. Taka odpowiedź kończy się wynikiem „nie wiadomo”.',
  ],
  gdprRole: 'to_be_assessed',
};
