import { GETRESPONSE_PRIVACY } from './contacts.js';
import type { PluginCapabilities } from '../capabilities.js';

/**
 * Based on the OpenAPI description of API v3 (version 3.2026-12-18) and the help pages listed in
 * `docs`. The plugin ran only against local fakes, so nothing is above `mock`.
 */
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
            'Po dokładnym adresie e-mail, na wszystkich listach konta. Gdy kontakty mają różne imiona, Stonekeep się zatrzymuje i pyta.',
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
      labelPl: 'Ten sam adres na innych listach',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep podaje, ile ich jest, i nic na tych listach nie zmienia.',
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
      },
    },
    {
      resource: 'shop_customer',
      labelPl: 'Dane sklepu podłączonego do GetResponse (koszyki, zamówienia)',
      operations: {
        search: { api: 'unknown', implemented: false, verified: 'none' },
      },
    },
  ],
  matching: [
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Kontakt to adres e-mail na liście, więc wyszukiwanie jest dokładne. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem albo telefon, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  permissions: ['klucz API konta (zakresów klucza nie sprawdzono)'],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://apireference.getresponse.com/', checkedOn: '2026-12-19' },
    { url: 'https://apidocs.getresponse.com/v3/limits', checkedOn: '2026-12-19' },
    { url: 'https://apidocs.getresponse.com/v3/errors', checkedOn: '2026-12-19' },
    {
      url: 'https://www.getresponse.com/help/how-do-i-remove-a-list-of-contacts.html',
      checkedOn: '2026-12-19',
    },
    {
      url: 'https://www.getresponse.com/help/how-do-i-get-my-account-ready-for-gdpr.html',
      checkedOn: '2026-12-19',
    },
  ],
  limitsPl: [
    'Sprawdzone tylko na lokalnej atrapie GetResponse, nie na prawdziwym koncie.',
    'Usunięty kontakt GetResponse trzyma jeszcze do 60 dni. Tego API nie pokazuje, więc raport zostawia to do decyzji człowieka.',
    'Konta GetResponse MAX mają inny adres API i nie są obsługiwane.',
    'Danych sklepu, stron docelowych i webinarów w GetResponse Stonekeep nie sprawdza.',
  ],
  gdprRole: 'to_be_assessed',
};
