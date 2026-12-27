import type { PluginCapabilities } from '../capabilities.js';
import { withConnectorRun } from '../connector-runs.js';
import { CONNECTOR_RUNS } from './connector-runs.js';

/**
 * BaseLinker, as implemented in `plugins/baselinker.ts`: it finds orders by the address of a person
 * and copies her data from them. It erases nothing. Based on https://api.baselinker.com/ as read on
 * 2026-12-26 (the start page and the pages of the methods listed in `docs`); the pages of the CRM
 * methods and of `setOrderReturnFields` were not read. `verified: 'mock'` means a stand-in of our
 * tests only: nobody has run it on a real account.
 */
const API = 'https://api.baselinker.com/index.php';
const read = (method: string): { url: string; checkedOn: string } => ({
  url: `${API}?method=${method}`,
  checkedOn: '2026-12-26',
});

/** What is declared by hand. No `verified` here is above `mock`. */
export const baselinkerDeclared: PluginCapabilities = {
  version: 1,
  labelPl: 'BaseLinker',
  resources: [
    {
      resource: 'order',
      labelPl: 'Zamówienia z adresem e-mail tej osoby',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Po adresie e-mail (getOrdersByEmail i getOrders). Adresy porównuje Stonekeep. Gdy zamówień jest kilka albo imię się nie zgadza, Stonekeep pyta, które są jej.',
        },
        export: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Dane kupującego, dostawy, faktury i pozycje zamówienia. Bez uwag sprzedawcy i pól dodatkowych.',
        },
        erase: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl:
            'API ma usuwanie zamówień (deleteOrders), ale dokumentacja nie mówi, co ono robi z fakturą, przesyłką i kopią w serwisie sprzedażowym. Stonekeep niczego nie usuwa.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep podaje liczbę zamówień tej osoby. Decyduje i usuwa człowiek.',
          stepsPl: [
            'Weź numery zamówień tej osoby z kopii danych (export --with-providers) albo wyszukaj jej adres e-mail w panelu BaseLinkera (Zamówienia, wyszukiwarka). Raport podaje tylko ich liczbę.',
            'Dla każdego zamówienia sprawdź, czy ma fakturę albo paragon. Dokumenty księgowe i dane potrzebne do nich zwykle trzeba przechowywać przez okres wymagany przepisami podatkowymi: o tym, co zostaje i na jakiej podstawie, decyduje osoba odpowiedzialna.',
            'Sprawdź, skąd przyszło zamówienie. Zamówienie z serwisu sprzedażowego (np. Allegro) ma kopię także tam, a dane przesyłki ma przewoźnik: usunięcie w BaseLinkerze ich nie usuwa.',
            'Sprawdź archiwum zamówień, zwroty i kartę klienta w CRM BaseLinkera: Stonekeep ich nie czyta.',
            'Usuń albo zanonimizuj w panelu to, co nie musi zostać. Zapisz, które zamówienia usunięto, które zostają i dlaczego, kto to zrobił i kiedy. Wniosek zostaje otwarty, dopóki człowiek nie potwierdzi tego kroku.',
          ],
        },
      },
    },
    {
      resource: 'other_order',
      labelPl: 'Inne zamówienia z tym samym adresem e-mail',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep podaje, ile ich jest. Ten sam adres może mieć ktoś inny.',
        },
      },
    },
    {
      resource: 'unlisted_order',
      labelPl:
        'Zamówienia, których wyszukiwanie mogło nie zwrócić (archiwalne, niepotwierdzone, bardzo stare)',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Dokumentacja nie mówi, czy wyszukiwanie po adresie obejmuje archiwum i zamówienia niepotwierdzone ani ile wyników zwraca.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Każdy raport o tym przypomina.',
          stepsPl: [
            'W panelu BaseLinkera wyszukaj adres e-mail tej osoby także w archiwum zamówień i wśród zamówień niepotwierdzonych.',
            'Porównaj liczbę znalezionych zamówień z liczbą z raportu. Dodatkowe zamówienia obsłuż tak jak pozostałe.',
            'Zapisz, gdzie szukano i co znaleziono.',
          ],
        },
      },
    },
    {
      resource: 'order_attachment',
      labelPl: 'Zwroty, faktury, paragony i karta klienta w CRM',
      operations: {
        search: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'API pozwala je odczytać po numerze zamówienia. Stonekeep jeszcze tego nie robi.',
        },
        export: { api: 'documented', implemented: false, verified: 'none' },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'W przeczytanej dokumentacji nie ma usuwania faktury ani zwrotu.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Każdy raport o tym przypomina.',
          stepsPl: [
            'Dla zamówień tej osoby sprawdź w panelu BaseLinkera zwroty (także numer rachunku do zwrotu), faktury i paragony oraz kartę klienta w CRM.',
            'Do kopii danych dołącz je ręcznie. Przy usuwaniu zdecyduj, co musi zostać jako dokument księgowy.',
            'Zapisz wynik. Jeśli sklep nie używa zwrotów, faktur ani CRM w BaseLinkerze, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
          ],
        },
      },
    },
  ],
  matching: [
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Dokumentacja nie mówi, jak BaseLinker porównuje adres. Sam adres nie dowodzi, czyje to zamówienie: musi się zgadzać też imię z nazwiskiem albo zamówienia wskazuje człowiek (orderIds).',
    },
  ],
  permissions: [
    'Token API konta BaseLinker. UWAGA: dokumentacja nie opisuje tokenu tylko do odczytu ani tokenu ograniczonego do wybranych metod, więc token otwiera także metody, które zmieniają i usuwają dane. Stonekeep wysyła tylko trzy metody odczytu: getOrderSources, getOrdersByEmail i getOrders.',
  ],
  dryRun: 'reads_only',
  docs: [
    { url: API, checkedOn: '2026-12-26' },
    read('getOrdersByEmail'),
    read('getOrders'),
    read('getOrderSources'),
    read('deleteOrders'),
    read('setOrderFields'),
    read('getInvoices'),
    read('getOrderReturns'),
  ],
  limitsPl: [
    'Sprawdzone tylko na lokalnej atrapie BaseLinkera, nie na prawdziwym koncie.',
    'Ta wersja niczego w BaseLinkerze nie zmienia ani nie usuwa: także prawdziwe uruchomienie tylko czyta.',
    'Zanim wpiszesz token: token BaseLinkera daje pełny dostęp do konta przez API. Dokumentacja nie opisuje tokenu tylko do odczytu. Trzymaj go jak hasło.',
    'BaseLinker pozwala na 100 zapytań na minutę i nie opisuje, co odpowiada po przekroczeniu limitu ani jakie ma kody błędów. Każda odmowa zatrzymuje przebieg i jest pokazana z kodem.',
    'Zamówienia są czytane stronami po 100, według daty potwierdzenia. Gdy listy nie da się przeczytać do końca (ponad 5000 zamówień albo 100 zamówień potwierdzonych w tej samej sekundzie), przebieg się zatrzymuje.',
    'Dokumentacja nie mówi, czy wyszukiwanie zwraca zamówienia archiwalne i niepotwierdzone. Dlatego „nie znaleziono” nigdy nie znaczy „nie ma”.',
    'Serwisy sprzedażowe (np. Allegro) i przewoźnicy, do których BaseLinker przekazuje zamówienia, nie są częścią tej integracji.',
  ],
  gdprRole: 'to_be_assessed',
};

/** The declaration with what a recorded run of the connector on a test account showed, if there is one. */
export const baselinkerCapabilities: PluginCapabilities = withConnectorRun(
  baselinkerDeclared,
  'baselinker',
  CONNECTOR_RUNS.baselinker,
);
