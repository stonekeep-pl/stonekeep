import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const D = 'https://developers.klaviyo.com/en';
const SPEC = 'https://raw.githubusercontent.com/klaviyo/openapi/2026-10-15/openapi/stable.json';
const HELP = 'https://help.klaviyo.com/hc/en-us/articles/360004217631';

/**
 * Klaviyo, the profiles. There is no plain deletion of a profile: only a deletion job that runs
 * later and names no result. So this description only finds and copies.
 */
export const klaviyo: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'klaviyo',
    labelPl: 'Klaviyo',
    descriptionEn: 'Klaviyo: the profiles with this address (found and copied, never erased)',
    host: 'a.klaviyo.com',
    settings: {},
    auth: { kind: 'header', header: 'Authorization', format: 'Klaviyo-API-Key {secret}' },
    headers: { revision: '2026-10-15' },
    accept: 'application/vnd.api+json',
    check: { path: '/api/accounts' },
    record: {
      resource: 'profile',
      labelPl: 'Profil w Klaviyo',
      recordPl: 'profil',
      lookPl: 'Audience, Profiles, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        path: '/api/profiles',
        query: { filter: 'equals(email,"{value}")' },
        result: 'list',
        rowsAt: 'data',
        paging: {
          kind: 'cursor',
          param: 'page[cursor]',
          nextAt: 'links.next',
          nextParam: 'page[cursor]',
          sizeParam: 'page[size]',
          size: 100,
        },
        fields: {
          id: 'id',
          value: ['attributes.email'],
          name: [['attributes.first_name', 'attributes.last_name']],
          phones: ['attributes.phone_number'],
        },
      },
      read: { path: '/api/profiles/{id}', at: 'data', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'zdarzenia tej osoby (zamówienia, otwarcia, kliknięcia), które Klaviyo trzyma pod numerem profilu',
        'listy i segmenty, do których profil należy, oraz zgody i wypisania',
        'profile zapisane tylko z numerem telefonu albo z adresem pisanym innymi literami',
      ],
      manualPl: [
        'W Klaviyo otwórz Audience, Profiles i wyszukaj adres e-mail tej osoby. Jeśli profili jest kilka, sprawdź każdy.',
        'Jeśli osoba prosi o kopię, w profilu użyj eksportu profilu i dołącz plik do sprawy.',
        'Aby usunąć, w profilu wybierz usunięcie profilu (żądanie usunięcia danych). Klaviyo wykonuje je później i nie podaje terminu.',
        'Po kilku dniach otwórz stronę Deleted Profiles i zapisz datę zgłoszenia i datę wykonania. Bez tego wpisu sprawa zostaje otwarta.',
        'Wstrzymaj źródła, które wysyłają dane tej osoby do Klaviyo (sklep, formularze): nowe zdarzenie może utworzyć profil od nowa.',
      ],
    },
    staying: [
      {
        resource: 'event',
        labelPl: 'Zdarzenia tej osoby w Klaviyo',
        reasonPl:
          'Stonekeep czyta tylko profil. Pomoc Klaviyo podaje, że po usunięciu profilu zdarzenia zostają, a dane wskazujące osobę są w nich zamazywane; interfejs API tego nie opisuje.',
        stepsPl: [
          'Po wykonaniu usunięcia sprawdź w raportach, czy zdarzenia nie pokazują już adresu tej osoby.',
          'Jeśli pokazują, napisz do obsługi Klaviyo i zapisz numer zgłoszenia.',
        ],
        missingPl: 'zdarzenia tej osoby w Klaviyo (zamówienia, otwarcia, kliknięcia)',
      },
    ],
    lettersDocumented: false,
    permissionsPl: [
      'prywatny klucz API (pk_…) z zakresami profiles:read i accounts:read, tylko do odczytu. Zakresu data-privacy:write nie nadawaj: Stonekeep niczego tu nie usuwa',
    ],
    limitsPl: [
      'Klaviyo nie ma zwykłego usunięcia profilu, tylko zadanie usunięcia wykonywane później, bez numeru i bez odczytu wyniku. Dlatego Stonekeep tu tylko znajduje i kopiuje, a usunięcie jest krokiem dla człowieka.',
      'Dokumentacja mówi, że porównania tekstu rozróżniają wielkość liter, jeśli nie zaznaczono inaczej. Profil z adresem pisanym innymi literami może zostać pominięty.',
      'Adres ze znakiem cudzysłowu, spacją albo nawiasem nie jest wysyłany w wyrażeniu wyszukiwania: taka sprawa kończy się jako „nie wiadomo, sprawdź ręcznie”.',
      'Każde wywołanie niesie nagłówek revision 2026-10-15, czyli wersję interfejsu, którą czytaliśmy. Klaviyo wycofuje stare wersje, więc tę datę trzeba będzie odświeżać.',
      'Sprawdzenie klucza czyta dane konta sklepu (nazwa firmy, adres nadawcy), bez danych profili. Nazwy konta Stonekeep nie pokazuje.',
      'Dokumentacja nie pokazuje odpowiedzi, gdy nikogo nie znaleziono. Stonekeep przyjmuje tylko pustą listę.',
    ],
    docs: [
      { url: `${D}/reference/get_profiles.md`, checkedOn: READ },
      { url: `${D}/reference/get_profile.md`, checkedOn: READ },
      { url: `${D}/reference/get_accounts.md`, checkedOn: READ },
      { url: `${D}/docs/filtering_.md`, checkedOn: READ },
      { url: `${D}/reference/api_overview.md`, checkedOn: READ },
      { url: `${D}/docs/rate_limits_and_error_handling.md`, checkedOn: READ },
      { url: `${D}/reference/request_profile_deletion.md`, checkedOn: READ },
      { url: SPEC, checkedOn: READ },
      { url: HELP, checkedOn: READ },
    ],
  },
  assumptions: [
    ['host', 'confirmed', SPEC, 'One host for every account: https://a.klaviyo.com.'],
    [
      'auth',
      'confirmed',
      `${D}/reference/get_profiles.md`,
      'The private key goes as "Authorization: Klaviyo-API-Key <key>"; a wrong key is 401, a missing scope 403.',
    ],
    [
      'revision',
      'confirmed',
      `${D}/reference/get_profiles.md`,
      'Every call needs the header "revision" with a date; 2026-10-15 is the one that was read.',
    ],
    [
      'check',
      'confirmed',
      `${D}/reference/get_accounts.md`,
      'GET /api/accounts answers with one account in "data" and no profile.',
    ],
    [
      'find_by_email',
      'confirmed',
      `${D}/docs/filtering_.md`,
      'GET /api/profiles?filter=equals(email,"…") brings the profiles with exactly this address in "data", with id and attributes.',
    ],
    [
      'letters',
      'not_documented',
      `${D}/docs/filtering_.md`,
      'The address is matched whatever its letters.',
      'The page says comparisons mind the case unless noted; "not found" is never reported as "not there".',
    ],
    [
      'paging',
      'confirmed',
      `${D}/reference/api_overview.md`,
      'page[size] is at most 100; links.next is the whole address of the next page and carries page[cursor].',
    ],
    [
      'last_page',
      'not_documented',
      `${D}/reference/api_overview.md`,
      'On the last page links.next is null.',
      'Shown only by an example with a null link. A cursor that comes twice or a page with nothing new ends as unknown.',
    ],
    [
      'nothing',
      'not_documented',
      `${D}/reference/get_profiles.md`,
      'Nobody found is 200 with empty "data".',
      'Only an empty list is taken for nothing; anything else is an unexpected answer.',
    ],
    [
      'read',
      'confirmed',
      `${D}/reference/get_profile.md`,
      'GET /api/profiles/<id> gives the profile in "data".',
    ],
    [
      'read_missing',
      'not_documented',
      `${D}/docs/rate_limits_and_error_handling.md`,
      'An unknown profile id is answered with 404.',
      'It stands in the general table of errors, not on the page of the call. Another answer ends as an error.',
    ],
    [
      'no_delete',
      'confirmed',
      SPEC,
      'A profile has no DELETE; the only way is POST /api/data-privacy-deletion-jobs, answered 202 without a job id and done later.',
      'The program never sends it: there is nothing to read back. It is a manual step.',
    ],
    [
      'deletion_meaning',
      'confirmed',
      HELP,
      'A deleted profile is gone for good, events stay with the identifying data redacted, and the Deleted Profiles page keeps the dates.',
      'Read through a summarising reader only; it is used in the manual step, not in code.',
    ],
  ],
  raw: ['host', 'auth', 'revision', 'check', 'find_by_email', 'paging', 'read', 'no_delete'],
  marks: { key: ['host', 'auth', 'check'], account: [], nothing: ['nothing'] },
  signs: {
    npm: ['klaviyo-api'],
    composer: ['klaviyo/api'],
    hosts: ['a.klaviyo.com'],
    env: ['KLAVIYO_API_KEY', 'KLAVIYO_PRIVATE_KEY', 'KLAVIYO_PRIVATE_API_KEY'],
  },
};
