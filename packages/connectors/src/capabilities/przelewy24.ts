import type { PluginCapabilities } from '../capabilities.js';

/**
 * Przelewy24, as implemented in `plugins/przelewy24.ts`: it checks access and names a manual step.
 * The documentation (REST API 1.0.18) is rendered by a script, so it was read in a browser on
 * 2026-12-15. It lists no method that deletes anything and finds transactions only by `sessionId`
 * or `orderId`, never by person. `verified: 'mock'` means msw handlers in our tests only.
 */
export const przelewy24Capabilities: PluginCapabilities = {
  version: 1,
  labelPl: 'Przelewy24',
  resources: [
    {
      resource: 'transaction',
      labelPl: 'Transakcje',
      operations: {
        search: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'Tylko po znanym numerze transakcji (sessionId), nie po osobie.',
        },
        erase: {
          api: 'not_documented',
          implemented: false,
          verified: 'none',
          notePl: 'Stonekeep niczego nie usuwa. Wniosek do Przelewy24 wysyła człowiek.',
        },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep zgłasza krok ręczny; liczby transakcji nie zna.',
          stepsPl: [
            'Weź numery zamówień tej osoby z kopii danych zrobionej przed usunięciem albo z wniosku i znajdź te transakcje w panelu Przelewy24.',
            'Jeśli są, przekaż wniosek do Przelewy24 przez kontakt w sprawach danych osobowych podany w ich polityce prywatności. Podaj numery transakcji.',
            'Zapisz odpowiedź: co usunięto, co zostaje i na jakiej podstawie.',
          ],
        },
      },
    },
    {
      resource: 'blik_alias',
      labelPl: 'Aliasy BLIK',
      operations: {
        search: {
          api: 'documented',
          implemented: false,
          verified: 'none',
          notePl: 'API pozwala wyszukać aliasy po adresie e-mail.',
        },
        erase: { api: 'not_documented', implemented: false, verified: 'none' },
        manual: {
          api: 'not_documented',
          implemented: true,
          verified: 'mock',
          notePl: 'Stonekeep przypomina o sprawdzeniu aliasów w Przelewy24.',
          stepsPl: [
            'Sprawdź w panelu Przelewy24 albo zapytaj obsługę, czy ta osoba ma zapisany alias BLIK (płatność bez kodu).',
            'Jeśli ma, poproś o jego wyrejestrowanie.',
            'Zapisz numer zgłoszenia i datę odpowiedzi.',
          ],
        },
      },
    },
  ],
  matching: [
    {
      field: 'email',
      trust: 'none',
      notePl: 'Stonekeep nie wysyła adresu do Przelewy24 i niczego po nim nie szuka.',
    },
  ],
  permissions: ['Identyfikator sklepu (posId) i klucz do raportów; używane tylko w testAccess.'],
  dryRun: 'reads_only',
  docs: [{ url: 'https://developers.przelewy24.pl/index.php?pl', checkedOn: '2026-12-15' }],
  limitsPl: [
    'Sprawdzenie dostępu nie potwierdza żadnej operacji na danych osoby.',
    'Transakcje pozostają w Przelewy24; wniosek o usunięcie danych trzeba wysłać ręcznie.',
    'Aliasów BLIK Stonekeep nie sprawdza sam; zgłasza je jako krok ręczny.',
    'Test używa lokalnej atrapy, nie prawdziwego Przelewy24.',
  ],
  gdprRole: 'to_be_assessed',
};
