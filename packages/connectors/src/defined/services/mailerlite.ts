import type { ServiceDefinitionInput } from '../schema.js';

const READ = '2026-12-27';

/**
 * MailerLite, the API at connect.mailerlite.com. A plain DELETE keeps everything about the subscriber,
 * so erasing is the "forget" call, which the service completes within 30 days. No call says whose
 * account a key opens.
 */
export const mailerlite: ServiceDefinitionInput = {
  version: 1,
  id: 'mailerlite',
  labelPl: 'MailerLite',
  descriptionEn: 'MailerLite: the subscriber with this address',
  host: 'connect.mailerlite.com',
  auth: { kind: 'header', header: 'Authorization', format: 'Bearer {secret}' },
  // The documented answer holds only the number of subscribers.
  check: { path: '/api/subscribers', query: { limit: 0 } },
  record: {
    resource: 'subscriber',
    labelPl: 'Subskrybent w MailerLite',
    recordPl: 'subskrybent',
    lookPl: 'Subscribers, wyszukiwanie po adresie',
    find: {
      by: 'email',
      path: '/api/subscribers/{value}',
      result: 'one',
      at: 'data',
      notFound: { status: 404 },
      fields: {
        id: 'id',
        value: ['email'],
        name: [['fields.name', 'fields.last_name']],
        phones: ['fields.phone'],
      },
    },
    read: { path: '/api/subscribers/{id}', at: 'data', idAt: 'id', notFound: { status: 404 } },
    missingPl: [
      'historia aktywności subskrybenta (otwarcia, kliknięcia) i jego zamówienia z e-commerce',
    ],
    erase: {
      method: 'POST',
      path: '/api/subscribers/{id}/forget',
      success: [200],
      readBack: false,
      meansPl:
        'wywołanie „forget” usuwa subskrybenta z konta, a jego dane MailerLite kasuje w ciągu 30 dni. Zwykłe usunięcie (DELETE) zostawia wszystkie dane, więc Stonekeep go nie używa.',
    },
    manualPl: [
      'W panelu MailerLite otwórz Subscribers i wyszukaj adres e-mail tej osoby.',
      'Wybierz usunięcie z zapomnieniem danych (forget), nie zwykłe usunięcie: zwykłe zostawia dane.',
      'Zapisz datę. MailerLite podaje, że dane znikają w ciągu 30 dni.',
    ],
  },
  staying: [
    {
      resource: 'pending_forget',
      labelPl: 'Dane subskrybenta do czasu, aż MailerLite je skasuje (do 30 dni)',
      reasonPl:
        'MailerLite kasuje dane w ciągu 30 dni od wywołania. API nie pokazuje, czy to już się stało ani czy coś zostaje potem.',
      stepsPl: [
        'Zdecyduj, czy wystarczy poczekać do 30 dni. Jeśli tak, osoba odpowiedzialna może zatwierdzić to raz w retentionApprovals.',
        'Jeśli nie, napisz do obsługi MailerLite z prośbą o wcześniejsze skasowanie i zapisz numer zgłoszenia.',
      ],
    },
  ],
  permissionsPl: ['token API (Bearer); przestaje działać, gdy konto jego autora zostanie usunięte'],
  limitsPl: [
    'Wyszukiwanie tylko po adresie e-mail: dokumentacja nie opisuje szukania po telefonie ani po własnym numerze.',
    'Dokumentacja nie pokazuje treści odpowiedzi 404, więc Stonekeep nie odróżni „nie ma takiego subskrybenta” od złego adresu wywołania. Przy usuwaniu takie wyszukiwanie zostaje nierozstrzygnięte, a kopii danych po odpowiedzi 404 Stonekeep nie uznaje za pustą: każe sprawdzić w panelu.',
    'Limit: 120 wywołań na minutę. Po przekroczeniu Stonekeep czeka tyle, ile każe nagłówek Retry-After.',
  ],
  docs: [
    { url: 'https://developers.mailerlite.com/getting-started', checkedOn: READ },
    { url: 'https://developers.mailerlite.com/api/subscribers', checkedOn: READ },
    { url: 'https://developers.mailerlite.com/api/fields', checkedOn: READ },
  ],
};
