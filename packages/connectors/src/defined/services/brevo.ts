import type { ServiceDefinitionInput } from '../schema.js';

const READ = '2026-12-27';

/**
 * Brevo (formerly Sendinblue), API v3. One contact per address: the documentation treats the address as
 * unique. It does not say what a deleted contact leaves behind, so the logs of transactional mail stay a
 * step for a person.
 */
export const brevo: ServiceDefinitionInput = {
  version: 1,
  id: 'brevo',
  labelPl: 'Brevo',
  descriptionEn: 'Brevo (Sendinblue): the contact with this address',
  host: 'api.brevo.com',
  auth: { kind: 'header', header: 'api-key', format: '{secret}' },
  check: { path: '/v3/account' },
  account: { path: '/v3/account', idAt: 'organization_id', nameAt: 'companyName' },
  record: {
    resource: 'contact',
    labelPl: 'Kontakt w Brevo',
    recordPl: 'kontakt',
    lookPl: 'Contacts, wyszukiwanie po adresie',
    find: {
      by: 'email',
      path: '/v3/contacts/{value}',
      query: { identifierType: 'email_id' },
      result: 'one',
      notFound: { status: 404, codeAt: 'code', code: 'document_not_found' },
      fields: {
        id: 'id',
        value: ['email'],
        // The names of attributes belong to the account. The pages show FIRST_NAME and LAST_NAME in an answer, FNAME and LNAME
        // in a request, FIRSTNAME in a filter: the other spellings are guesses that cost nothing.
        name: [
          ['attributes.FIRSTNAME', 'attributes.LASTNAME'],
          ['attributes.FNAME', 'attributes.LNAME'],
          ['attributes.FIRST_NAME', 'attributes.LAST_NAME'],
        ],
        phones: ['attributes.SMS'],
      },
    },
    read: {
      path: '/v3/contacts/{id}',
      query: { identifierType: 'contact_id' },
      idAt: 'id',
      notFound: { status: 404, codeAt: 'code', code: 'document_not_found' },
    },
    missingPl: [
      'treść i logi wiadomości transakcyjnych wysłanych na ten adres (Transactional, Logs)',
      'statystyki kontaktu starsze niż 90 dni: API domyślnie pokazuje ostatnie 90 dni',
    ],
    erase: {
      method: 'DELETE',
      path: '/v3/contacts/{id}',
      query: { identifierType: 'contact_id' },
      success: [204],
      readBack: true,
      meansPl:
        'wywołanie usuwa kontakt (odpowiedź 204). Dokumentacja nie mówi, czy trwale, czy da się go przywrócić ani co po nim zostaje.',
    },
    manualPl: [
      'W panelu Brevo otwórz Contacts i wyszukaj adres e-mail tej osoby.',
      'Usuń kontakt w panelu. Zapisz datę i kto to zrobił.',
      'Jeśli sklep wysyła przez Brevo wiadomości transakcyjne, wykonaj też krok o logach.',
    ],
  },
  staying: [
    {
      resource: 'transactional_log',
      labelPl: 'Logi i treść wiadomości transakcyjnych do tej osoby',
      reasonPl:
        'Dokumentacja opisuje osobne usuwanie logów wiadomości transakcyjnych po adresie odbiorcy. Stonekeep go nie wywołuje.',
      stepsPl: [
        'W panelu Brevo otwórz Transactional, Logs i wyszukaj adres tej osoby.',
        'Usuń jej logi w panelu albo wywołaniem opisanym w dokumentacji (usuwanie logów po adresie odbiorcy).',
        'Zapisz datę i zakres dat, który usunięto.',
      ],
      missingPl: 'logi wiadomości transakcyjnych w Brevo',
    },
    {
      resource: 'blocklist_entry',
      labelPl: 'Adres na liście zablokowanych i w statystykach kampanii',
      reasonPl:
        'Dokumentacja nie mówi, czy po usunięciu kontaktu adres zostaje na liście zablokowanych i w statystykach kampanii.',
      stepsPl: [
        'Zapytaj obsługę Brevo, czy po usunięciu kontaktu adres zostaje na liście zablokowanych i w statystykach.',
        'Zapisz odpowiedź. Jeśli zostaje, zdecyduj z osobą odpowiedzialną, czy jest do tego podstawa.',
      ],
    },
  ],
  permissionsPl: [
    'klucz API konta (api-key); gdy konto ogranicza adresy IP, także adres tego komputera',
  ],
  limitsPl: [
    '„Nie znaleziono” Stonekeep przyjmuje tylko po odpowiedzi 404 z kodem document_not_found, który dokumentacja Brevo podaje dla zasobu, którego nie ma. Odpowiedź 404 z samym komunikatem, na przykład od serwera pośredniczącego, kończy się wynikiem „nie wiadomo, sprawdź ręcznie”.',
    'Imię i nazwisko Brevo trzyma w atrybutach, których nazwy ustala konto. Stonekeep czyta FIRSTNAME i LASTNAME, FNAME i LNAME oraz FIRST_NAME i LAST_NAME; przy innych nazwach zapyta człowieka.',
    'Sprawdzenie klucza i konta liczy się do limitu 100 wywołań na godzinę (plan podstawowy).',
    'Dokumentacja nie opisuje odpowiedzi 401 i 403.',
  ],
  docs: [
    { url: 'https://developers.brevo.com/reference/get-contact-info', checkedOn: READ },
    { url: 'https://developers.brevo.com/reference/delete-contact', checkedOn: READ },
    { url: 'https://developers.brevo.com/reference/get-account', checkedOn: READ },
    { url: 'https://developers.brevo.com/docs/api-key-authentication', checkedOn: READ },
    { url: 'https://developers.brevo.com/docs/api-limits', checkedOn: READ },
    {
      url: 'https://developers.brevo.com/reference/delete-an-smtp-transactional-log',
      checkedOn: READ,
    },
  ],
};
