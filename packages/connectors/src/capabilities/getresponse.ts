import { GETRESPONSE_PRIVACY } from './contacts.js';
import type { PluginCapabilities } from '../capabilities.js';

/**
 * Based on the OpenAPI description of API v3 (version 3.2026-12-18, of which the first sixth was
 * read on 2026-12-26: all paths of contacts and lists, not the schemas) and the pages listed in `docs`. The plugin ran only against local fakes, so nothing is above `mock`.
 */
/** One step for what only the panel of GetResponse shows. */
const IN_PANEL_PL = [
  'Wyszukaj adres e-mail tej osoby w panelu GetResponse. Sprawdź historię kontaktu (otwarcia, kliknięcia, zgody) oraz koszyki i zamówienia podłączonego sklepu.',
  'Usuń to, co należy do tej osoby, albo poproś o to obsługę GetResponse.',
  'Zapisz, co i kiedy sprawdzono. Jeśli nie masz podłączonego sklepu, osoba odpowiedzialna może to raz zatwierdzić w retentionApprovals.',
];

export const getresponseCapabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'GetResponse',
  resources: [
    {
      resource: 'contact',
      labelPl: 'Kontakt na wybranych listach',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Po adresie e-mail, osobno na każdej liście z konfiguracji. Adresy porównuje Stonekeep. Gdy kontakty mają różne imiona, Stonekeep się zatrzymuje i pyta.',
        },
        export: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Dane kontaktu z tagami i polami własnymi. Bez historii otwarć i treści zgód.',
        },
        unsubscribe: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'API pozwala zapisać wypisanie z konkretnej wiadomości. Stonekeep tego nie robi.',
        },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Usuwa kontakt z wybranych list. Kopia zostaje na liście nieaktywnych do 60 dni.',
        },
        confirm: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Po usunięciu kontakt jest czytany jeszcze raz i musi go już nie być.',
        },
      },
    },
    {
      resource: 'other_contact',
      labelPl: 'Inne kontakty z tym samym adresem na listach z konfiguracji',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka.',
        },
      },
    },
    {
      resource: 'other_list',
      labelPl: 'Ten sam adres na listach spoza konfiguracji',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl:
            'W przeczytanej części opisu API jest tylko wyszukiwanie w jednej liście. Stonekeep nie zna pozostałych list konta.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Każdy raport o tym przypomina.',
          stepsPl: [
            'W panelu GetResponse wyszukaj adres e-mail tej osoby we wszystkich listach (Kontakty, Szukaj).',
            'Listę, na której jest ta osoba, dopisz do campaignIds i uruchom usuwanie ponownie albo usuń kontakt w panelu.',
            'Zapisz, na których listach szukano i co znaleziono. Jeśli konto ma tylko listy z konfiguracji, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
          ],
        },
      },
    },
    {
      resource: 'inactive_contact',
      labelPl: 'Ślad po usuniętych kontaktach (lista nieaktywnych)',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'API pokazuje tylko aktywne kontakty.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'GetResponse podaje, że usunięty kontakt można przywrócić przez 60 dni.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Każdy raport o tym przypomina: zatwierdź to raz albo poproś o szybsze usunięcie.',
          stepsPl: [
            'Zdecyduj, czy wystarczy poczekać do 60 dni. Jeśli tak, osoba odpowiedzialna zatwierdza to raz w retentionApprovals.',
            `Jeśli nie, napisz do obsługi GetResponse (${GETRESPONSE_PRIVACY}) z prośbą o trwałe usunięcie kontaktu.`,
            'Zapisz numer zgłoszenia i datę odpowiedzi.',
          ],
        },
      },
    },
    {
      resource: 'contact_activity',
      labelPl: 'Otwarcia, kliknięcia i zgody kontaktu',
      operations: {
        export: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Do kopii danych dołącz je ręcznie z panelu.',
        },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: IN_PANEL_PL,
        },
      },
    },
    {
      resource: 'shop_customer',
      labelPl: 'Dane sklepu podłączonego do GetResponse (koszyki, zamówienia)',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
        manual: {
          api: 'unknown',
          implemented: true,
          verified: 'mock',
          stepsPl: IN_PANEL_PL,
        },
      },
    },
  ],
  matching: [
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Kontakt to adres e-mail na liście, więc wyszukiwanie jest dokładne. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  permissions: ['klucz API konta (zakresów klucza nie sprawdzono)'],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://apireference.getresponse.com/open-api.json', checkedOn: '2026-12-26' },
    { url: 'https://apidocs.getresponse.com/v3/limits', checkedOn: '2026-12-26' },
    { url: 'https://apidocs.getresponse.com/v3/errors', checkedOn: '2026-12-26' },
    {
      url: 'https://www.getresponse.com/help/how-do-i-remove-a-list-of-contacts.html',
      checkedOn: '2026-12-26',
    },
    // https://www.getresponse.com/help/how-do-i-get-my-account-ready-for-gdpr.html answered 404 on 2026-12-26.
    { url: 'https://apidocs.getresponse.com/v3/authentication', checkedOn: '2026-12-26' },
    { url: 'https://apidocs.getresponse.com/v3/quick-start', checkedOn: '2026-12-26' },
    {
      url: 'https://www.getresponse.com/help/where-can-i-find-inactive-contacts.html',
      checkedOn: '2026-12-26',
    },
  ],
  limitsPl: [
    'Sprawdzone tylko na lokalnej atrapie GetResponse, nie na prawdziwym koncie.',
    'Opis API GetResponse udało się 26.12.2026 przeczytać tylko w części (cała grupa kontaktów). Jest w niej wyszukiwanie w jednej liście, nie ma wyszukiwania w całym koncie. Stonekeep szuka więc tylko na listach z konfiguracji, a pozostałe listy zostawia człowiekowi.',
    'Dokumentacja nie mówi, jak GetResponse porównuje adres przy wyszukiwaniu, więc Stonekeep porównuje go sam.',
    'Usunięty kontakt GetResponse trzyma jeszcze do 60 dni. Tego API nie pokazuje, więc raport zostawia to do decyzji człowieka.',
    'Konta GetResponse MAX mają inny adres API i nie są obsługiwane.',
    'Danych sklepu, stron docelowych i webinarów w GetResponse Stonekeep nie sprawdza.',
  ],
  gdprRole: 'to_be_assessed',
};
