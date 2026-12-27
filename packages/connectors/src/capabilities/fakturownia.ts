import type { PluginCapabilities } from '../capabilities.js';
import { withConnectorRun } from '../connector-runs.js';
import { CONNECTOR_RUNS } from './connector-runs.js';

/**
 * Based on the README of https://github.com/fakturownia/API (read in full on 2026-12-26). In what is
 * declared here by hand nothing is above `mock`; only a recorded run of the plugin on a test account
 * raises it (`connector-runs.ts`). Nothing that changes an invoice is implemented,
 * although the API offers it.
 *
 * The contract check ran on a trial account on 2026-12-27, for clients and for proformas: eighteen
 * assumptions agreed, none differed (see `contractSeen` and `assumptions.ts`). No VAT invoice was
 * made, nothing was sent by e-mail and nothing about KSeF was called.
 */
/** What is declared by hand. No `verified` here is above `mock`. */
export const fakturowniaDeclared: PluginCapabilities = {
  version: 1,
  labelPl: 'Fakturownia',
  resources: [
    {
      resource: 'client_card',
      labelPl: 'Karta klienta',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Po numerze klienta ze sklepu (external_id) albo po e-mailu. Gdy wyszukiwanie nikogo nie znajdzie, Stonekeep nie twierdzi, że karty nie ma: na prawdziwym koncie próbnym (2026-12-27) sam program nie znalazł kart, które tam były.',
        },
        export: { api: 'documented', implemented: true, verified: 'mock' },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Tylko gdy klient nie ma żadnej faktury. Dokumentacja nie mówi, co usunięcie karty robi z fakturami, dlatego karta z fakturami zostaje.',
        },
        confirm: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Po usunięciu karta jest szukana jeszcze raz.',
        },
      },
    },
    {
      resource: 'client_contact',
      labelPl: 'Dane kontaktowe na karcie klienta z fakturami',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        erase: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl:
            'Czyści e-mail, telefony, notatkę, osobę kontaktową, adres do korespondencji i rachunek. Nazwa, adres i NIP zostają.',
        },
        confirm: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Karta jest czytana ponownie, a faktury porównane ze stanem sprzed zmiany.',
        },
      },
    },
    {
      resource: 'other_client',
      labelPl: 'Inne karty z tym samym adresem e-mail',
      operations: {
        search: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep podaje, ile ich jest, i ich nie zmienia.',
        },
      },
    },
    {
      resource: 'invoice',
      labelPl: 'Faktury i inne dokumenty klienta',
      operations: {
        search: { api: 'documented', implemented: true, verified: 'mock' },
        export: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Dane faktur z pozycjami. Pliki PDF pobierz w panelu.',
        },
        erase: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl:
            'Celowo nie: przepisy podatkowe każą przechowywać faktury (art. 112, 112a i 112aa ustawy o VAT), a okres zależy m.in. od tego, czy faktura jest w KSeF. Podstawę i okres zatwierdza osoba odpowiedzialna.',
        },
      },
    },
    {
      resource: 'invoice_not_linked',
      labelPl: 'Faktury bez karty tej osoby',
      operations: {
        search: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'W dokumentacji nie ma wyszukiwania faktur po adresie e-mail nabywcy.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Każdy raport o tym przypomina: sprawdź w panelu albo zatwierdź raz.',
          stepsPl: [
            'Sprawdź w panelu Fakturowni, czy są faktury na nazwisko albo adres e-mail tej osoby.',
            'Faktur nie usuwaj. Zapisz, ile ich jest, i dołącz je do kopii danych, jeśli osoba o nią prosi.',
            'Jeśli w Twojej firmie każda faktura ma kartę klienta, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
          ],
        },
      },
    },
    {
      resource: 'cost_invoice',
      labelPl: 'Wydatki i dokumenty magazynowe',
      operations: {
        search: { api: 'documented', implemented: false, verified: 'none' },
        manual: {
          api: 'documented',
          implemented: true,
          verified: 'mock',
          stepsPl: [
            'Wyszukaj w panelu Fakturowni nazwisko, NIP albo adres e-mail tej osoby w zakładkach Wydatki i Magazyn. Osoba może tam być dostawcą albo odbiorcą.',
            'Dokumenty księgowe zostają na podstawie przepisów podatkowych. Okres i podstawę zatwierdza administrator danych w retentionApprovals.',
            'Zapisz, co i kiedy sprawdzono.',
          ],
        },
      },
    },
  ],
  matching: [
    {
      field: 'externalId',
      trust: 'exact',
      notePl: 'Numer klienta nadany przez Twój sklep i zapisany w polu external_id.',
    },
    {
      field: 'email',
      trust: 'probable',
      notePl:
        'Dokumentacja nie mówi, czy wyszukiwanie jest dokładne, więc Stonekeep porównuje adresy sam. Kilka kart albo kilka adresów na jednej karcie zatrzymuje usuwanie. Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
    },
  ],
  permissions: ['kod autoryzacyjny API konta (węższych uprawnień nie sprawdzono)'],
  dryRun: 'reads_only',
  docs: [
    { url: 'https://github.com/fakturownia/API/blob/master/README.md', checkedOn: '2026-12-26' },
    { url: 'https://app.fakturownia.pl/api', checkedOn: '2026-12-26' },
    { url: 'https://github.com/fakturownia/API/blob/master/KSeF.md', checkedOn: '2026-12-27' },
    { url: 'https://fakturownia.pl/api', checkedOn: '2026-12-19' },
    // VAT Act, consolidated text, Art. 112: how long invoices are kept.
    { url: 'https://dziennikustaw.gov.pl/D2025000077501.pdf', checkedOn: '2026-12-19' },
  ],
  limitsPl: [
    'UWAGA: 27 grudnia 2026 sam program działał na prawdziwym koncie próbnym i nie znalazł wymyślonych klientów, którzy tam byli. Wysłał po dwa zapytania o listę klientów, niczego nie zmienił i nie zgłosił błędu. Przyczyna nie jest ustalona: tamto uruchomienie nie zapisało, co odpowiedziała usługa. Od tej wersji Stonekeep czyta numer ze sklepu także na karcie znalezionej po adresie e-mail, a gdy wyszukiwanie po numerze nikogo nie znajdzie, pisze „nie wiadomo”, a nie „nie znaleziono”. Dopóki kolejne uruchomienie na prawdziwym koncie nie pokaże, że program znajduje karty, traktuj wynik „nie znaleziono” z Fakturowni jako niepewny i sprawdź osobę w panelu.',
    'Dokumentacja nie pokazuje treści odpowiedzi 404 dla karty, której nie ma. Po usunięciu karty Stonekeep czyta ją jeszcze raz i szuka jej na liście: usunięcie liczy się tylko wtedy, gdy lista jej nie zawiera, a odpowiedź 404 jest odpowiedzią API w JSON. Strona serwera pośredniczącego, pusta odpowiedź 404 albo 404 na samo usunięcie kończą się wynikiem „nie wiadomo”.',
    'Na prawdziwym koncie próbnym (2026-12-27) osobne sprawdzenie, a nie sam program, potwierdziło założenia dotyczące klientów: wyszukanie po całym adresie e-mail i po numerze, zmianę karty oraz usunięcie karty bez faktur (odpowiedź 200, a potem 404). Tego samego dnia sprawdzono tam założenia o fakturach, tylko na fakturach proforma: lista faktur klienta, brak wyszukiwania po adresie nabywcy, faktura bez zmian po wyczyszczeniu karty. Po usunięciu klienta przez API jego proforma została z danymi nabywcy, bez karty. Zwykłej faktury VAT, wysyłki e-mailem i KSeF nie sprawdzano. Czy na takim koncie działał też sam program, mówi stan w tabeli.',
    'Dokumentacja podaje tylko błąd 422 (odrzucona zmiana). Nie podaje limitów zapytań, odpowiedzi 401, 404 i 429 ani treści odpowiedzi na usunięcie. Stonekeep czeka po odpowiedzi 429 i czyta wynik jeszcze raz.',
    'Faktur Stonekeep nigdy nie zmienia, nie anuluje i nie usuwa. Faktury w KSeF też zostają.',
    'Przed wyczyszczeniem danych kontaktowych sprawdź, czy klient nie ma nieopłaconych faktur.',
    'Wydatków, dokumentów magazynowych i płatności Stonekeep nie sprawdza.',
  ],
  contractSeen: [
    {
      on: '2026-12-27',
      wherePl: 'na koncie próbnym Fakturowni',
      scopePl:
        'klienci i faktury proforma: wyszukanie, zmiana i usunięcie karty, lista faktur klienta, faktura po wyczyszczeniu i po usunięciu karty, bez zwykłej faktury VAT, bez KSeF i bez wysyłki e-mailem',
    },
  ],
  gdprRole: 'to_be_assessed',
};

/** The declaration with what a recorded run of the connector on a test account showed, if there is one. */
export const fakturowniaCapabilities: PluginCapabilities = withConnectorRun(
  fakturowniaDeclared,
  'fakturownia',
  CONNECTOR_RUNS.fakturownia,
);
