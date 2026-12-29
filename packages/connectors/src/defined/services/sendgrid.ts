import type { ServiceModule } from '../module.js';

const READ = '2026-12-27';
const SPEC = 'https://raw.githubusercontent.com/twilio/sendgrid-oai/main/spec/yaml';
const CONTACTS = `${SPEC}/tsg_mc_contacts_v3.yaml`;
const DOC = 'https://www.twilio.com/docs/sendgrid';

/**
 * Twilio SendGrid, the contacts of Marketing Campaigns. The search answers with an object keyed by
 * the address. A deletion is a job that runs later and has no documented status call.
 */
export const sendgrid: ServiceModule = {
  readOn: READ,
  definition: {
    version: 1,
    id: 'sendgrid',
    labelPl: 'SendGrid',
    descriptionEn: 'Twilio SendGrid: the marketing contacts with this address',
    host: 'api.sendgrid.com',
    settings: {},
    auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
    check: { path: '/v3/scopes' },
    record: {
      resource: 'contact',
      labelPl: 'Kontakt w SendGrid (Marketing Campaigns)',
      recordPl: 'kontakt',
      lookPl: 'Marketing, Contacts, wyszukiwanie po adresie e-mail',
      find: {
        by: 'email',
        method: 'POST',
        path: '/v3/marketing/contacts/search/emails',
        body: { emails: ['{value}'] },
        result: 'list',
        complete: true,
        rowsAt: 'result',
        rowsKeyed: true,
        rowAt: 'contact',
        notFound: { status: 404, keyAt: 'errors', itemKey: 'message' },
        rowNothing: { at: 'error', code: 'contact not found' },
        fields: {
          id: 'id',
          value: ['email', 'alternate_emails'],
          name: [['first_name', 'last_name']],
          phones: ['phone_number'],
        },
      },
      read: { path: '/v3/marketing/contacts/{id}', idAt: 'id', notFound: { status: 404 } },
      missingPl: [
        'historia wysłanych wiadomości i zdarzeń (otwarcia, kliknięcia) tej osoby',
        'adres na listach wypisanych, odbić, blokad i zgłoszeń spamu',
        'odbiorcy wiadomości transakcyjnych, którzy nie są kontaktem w Marketing Campaigns',
      ],
      erase: {
        method: 'DELETE',
        path: '/v3/marketing/contacts',
        query: { ids: '{id}' },
        success: [202],
        readBack: false,
        meansPl:
          'wywołanie tylko przyjmuje zadanie usunięcia kontaktu, wykonywane później. Dokumentacja nie pokazuje, jak sprawdzić wynik zadania, ani nie mówi, co zostaje w historii wysyłek.',
      },
      manualPl: [
        'W SendGrid otwórz Marketing, Contacts, All Contacts i wyszukaj adres e-mail tej osoby.',
        'Usuń kontakt (Delete This Contact) i potwierdź. Zapisz datę i kto to zrobił.',
        'Sprawdź listy wypisanych, odbić, blokad i zgłoszeń spamu. Adres na liście wypisanych chroni osobę przed kolejnymi wiadomościami, więc zwykle zostaje: zapisz podstawę.',
        'O usunięcie danych z historii wysłanych wiadomości (nazwisko, adres, tematy, adresy IP) złóż żądanie usunięcia danych odbiorcy albo napisz do obsługi SendGrid i zapisz numer zgłoszenia.',
      ],
    },
    staying: [
      {
        resource: 'suppression',
        labelPl: 'Adres na listach wypisanych, odbić, blokad i zgłoszeń spamu',
        reasonPl:
          'Te listy SendGrid trzyma osobno od kontaktów. Stonekeep ich nie czyta ani nie zmienia. Adres na liście wypisanych chroni osobę przed kolejnymi wiadomościami.',
        stepsPl: [
          'W SendGrid otwórz Suppressions i wyszukaj adres na każdej z list.',
          'Zdecyduj, czy wpis ma zostać, i zapisz podstawę. Jeśli ma zniknąć, usuń ten jeden wpis.',
        ],
      },
      {
        resource: 'email_activity',
        labelPl: 'Historia wysłanych wiadomości i zdarzeń tej osoby',
        reasonPl:
          'SendGrid ma osobne żądanie usunięcia danych odbiorcy, wykonywane później. Dokumentacja nie mówi, czy obejmuje ono kontakty i listy wypisanych, ani jak sprawdzić jego wynik. Stonekeep go nie wysyła.',
        stepsPl: [
          'Złóż żądanie usunięcia danych odbiorcy dla tego adresu albo poproś o to obsługę SendGrid.',
          'Zapisz numer zadania albo zgłoszenia i datę. Sprawa zostaje otwarta do potwierdzenia.',
        ],
        missingPl: 'historia wiadomości wysłanych do tej osoby przez SendGrid',
      },
    ],
    lettersDocumented: true,
    permissionsPl: [
      'klucz API z uprawnieniem do Marketing (marketing.read). Dokumentacja podaje, że to uprawnienie pozwala też zapisywać; węższego nie opisuje. Stonekeep niczego tu nie usuwa',
    ],
    limitsPl: [
      'Obsługiwany jest adres api.sendgrid.com. Dla kontaktów Marketing Campaigns specyfikacja nie wymienia adresu regionu UE, więc kont regionalnych Stonekeep nie obsługuje.',
      'Wyszukiwanie obejmuje adres główny i adresy dodatkowe kontaktu. SendGrid trzyma adresy małymi literami.',
      'Gdy nikogo nie znaleziono, SendGrid odpowiada kodem 404 z listą errors. Stonekeep przyjmuje ją tylko jako listę obiektów z komunikatem (message); odpowiedź 404 w innej postaci (na przykład strona pośrednika) traktuje jako nieznaną. Dokumentacja nie podaje dla tej odpowiedzi żadnego kodu, więc cudzej odpowiedzi 404 o tej samej postaci nie da się od niej odróżnić. Także „nie znaleziono” nigdy nie znaczy „nie ma”.',
      'Sprawdzenie klucza czyta listę uprawnień klucza, bez danych osób. Nazwy konta Stonekeep nie pokazuje.',
      'Dokumentacja nie podaje limitów dla wywołań kontaktów ani nagłówka Retry-After.',
    ],
    docs: [
      { url: CONTACTS, checkedOn: READ },
      { url: `${SPEC}/tsg_scopes_v3.yaml`, checkedOn: READ },
      { url: `${SPEC}/tsg_suppressions_v3.yaml`, checkedOn: READ },
      { url: `${SPEC}/tsg_recipients_data_erasure_v3.yaml`, checkedOn: READ },
      {
        url: `${DOC}/api-reference/how-to-use-the-sendgrid-v3-api/authentication.md`,
        checkedOn: READ,
      },
      { url: `${DOC}/api-reference/api-key-permissions.md`, checkedOn: READ },
      { url: `${DOC}/ui/managing-contacts/create-and-manage-contacts.md`, checkedOn: READ },
    ],
  },
  assumptions: [
    [
      'host',
      'confirmed',
      CONTACTS,
      'The marketing contacts are at https://api.sendgrid.com only; no EU host is listed for them.',
    ],
    [
      'auth',
      'confirmed',
      `${DOC}/api-reference/how-to-use-the-sendgrid-v3-api/authentication.md`,
      'The key goes as "Authorization: Bearer"; a wrong key is 401.',
    ],
    [
      'check',
      'confirmed',
      `${SPEC}/tsg_scopes_v3.yaml`,
      'GET /v3/scopes answers with the list "scopes" of the key and no person.',
    ],
    [
      'find_by_email',
      'confirmed',
      CONTACTS,
      'POST /v3/marketing/contacts/search/emails takes "emails" and answers 200 with "result", an object keyed by address whose values hold "contact" or "error".',
    ],
    [
      'letters',
      'confirmed',
      CONTACTS,
      'The case of the address asked for does not matter; addresses in the answer are lower case; alternate_emails are matched too.',
    ],
    [
      'nothing',
      'confirmed',
      CONTACTS,
      'When no contact is found the answer is 404 with a list "errors"; in a 200 an address that is not found carries error "contact not found".',
      'Only these two forms mean "nobody found"; any other 404 or error under the address is unknown, and none is reported as "not there".',
    ],
    [
      'key_form',
      'not_documented',
      CONTACTS,
      'The key of "result" is the address in lower case.',
      'The key is not read at all: every value is taken and compared by the address inside the contact.',
    ],
    [
      'fields',
      'confirmed',
      CONTACTS,
      'A contact has id, email, alternate_emails, first_name, last_name and phone_number.',
    ],
    [
      'read',
      'confirmed',
      CONTACTS,
      'GET /v3/marketing/contacts/<id> gives the contact as a flat object; an unknown id is 404.',
    ],
    [
      'delete',
      'confirmed',
      CONTACTS,
      'DELETE /v3/marketing/contacts?ids=<id> answers 202 with a job id and is done later.',
      'Erasing stays refused in the program.',
    ],
    [
      'delete_result',
      'not_documented',
      CONTACTS,
      'The deletion job ends well and nothing of the contact remains.',
      'No status call is documented, so nothing is read back and the report says "accepted", never "gone".',
    ],
    [
      'erase_job',
      'confirmed',
      `${SPEC}/tsg_recipients_data_erasure_v3.yaml`,
      'POST /v3/recipients/erasejob takes addresses and deletes the personal data of the matched recipients later.',
      'The program never sends it; it is a manual step.',
    ],
    [
      'in_app',
      'confirmed',
      `${DOC}/ui/managing-contacts/create-and-manage-contacts.md`,
      'In the web app: Marketing, Contacts, All Contacts, search, Delete This Contact.',
      'Used in the manual step only.',
    ],
  ],
  raw: [
    ...['host', 'auth', 'check', 'find_by_email', 'letters', 'nothing', 'fields', 'read'],
    ...['delete', 'erase_job', 'in_app'],
  ],
  marks: { key: ['host', 'auth', 'check'], account: [], nothing: ['nothing'] },
  signs: {
    npm: ['@sendgrid/client', '@sendgrid/mail'],
    composer: ['sendgrid/sendgrid'],
    hosts: ['api.sendgrid.com'],
    env: ['SENDGRID_API_KEY'],
  },
};
