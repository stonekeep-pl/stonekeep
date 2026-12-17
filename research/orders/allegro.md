# Allegro REST API: чтение одного заказа (Task 10, роль 2)

## Уточнение 2026-12-15: подтверждено спецификацией OpenAPI

Источник: https://developer.allegro.pl/swagger.yaml (version latest), прочитан координатором в браузере. Подтверждено: `GET /order/checkout-forms/{id}` со scope `allegro:api:orders:read`; ответы 200, 400, 401, 404, 406, 422; тип `application/vnd.allegro.public.v1+json`; 403 и 429 для ресурса не описаны. Схема CheckoutForm не содержит поля `seller`. Утверждение ниже "токен виден только своему продавцу" в спецификации не подтверждено; продавец токена определяется `GET /me` (scope `allegro:api:profile:read`, 403 при токене без пользователя), MeResponse: id, login, firstName, lastName, email и др. status: BOUGHT, FILLED_IN, READY_FOR_PROCESSING, CANCELLED. Остальные цитаты ниже остаются пересказами WebFetch и не сверены побуквенно.

Дата просмотра всех страниц: 2026-12-15. Без аккаунта, без токена, без реальных вызовов.

Метод и ограничение достоверности: страницы получены через WebFetch, то есть через промежуточную модель-краткое изложение, а не сырой HTML. Цитаты ниже переданы ею и не сверены побуквенно с оригиналом. Спецификацию REST API (операции `getOrdersCheckoutForms`, `getOrdersCheckoutFormById`, `getOrderEvents`) прочитать не удалось: страница /documentation на 211 тыс. знаков, нужных разделов в прочитанных кусках не оказалось. Всё, что про схему полей, взято из туториала и новостей, не из swagger. Перед использованием в продукте цитаты нужно проверить вручную.

## Источники

- U1 https://developer.allegro.pl/tutorials/jak-obslugiwac-zamowienia-GRaj0qyvwtR (туториал "Zamówienia"; прочитаны первые ~100 тыс. из 127 тыс. знаков, хвост про возвраты частично)
- U2 https://developer.allegro.pl/tutorials/uwierzytelnianie-i-autoryzacja-zlq9e75GdIR
- U3 https://developer.allegro.pl/tutorials/informacje-podstawowe-b21569boAI1 (лимиты)
- U4 https://developer.allegro.pl/news/od-26-marca-zaczniemy-maskowac-e-maile-w-api-allegro-9gxznddzYso
- U5 https://developer.allegro.pl/tutorials/jak-zarzadzac-kontem-danymi-uzytkownika-ZM9YAKgPgi2
- U6 https://developer.allegro.pl/news/zmieniamy-zasady-komunikacji-od-sprzedajacego-do-kupujacego-po-zakupie-eKlPlLRPZuD
- U7 https://developer.allegro.pl/news/zamowienia-allegro-rest-api-rozbudowalismy-sekcje-buyer-o-dodatkowe-informacje-ZM9L19GLbuo
- U8 https://developer.allegro.pl/orders (раздел "Zamówienia", частично)
- U9 https://developer.allegro.pl/faq

## Что доказуемо (минимальный доступ)

Один заказ читается так: OAuth Authorization Code от имени продавца, scope `allegro:api:orders:read`, запрос `GET /order/checkout-forms/{id}` с `Authorization: Bearer {token}`. Токен выдан одному пользователю (продавцу), который его авторизовал. Явной фразы "токен видит только заказы своего продавца" на прочитанных страницах нет; есть лишь совет проверять, что вы авторизованы как продавец, которому принадлежат заказы (U2). Для чтения одного заказа достаточно этого scope; `payments:read` нужен только для истории платежей и возвратов.

## Ответы по пунктам

**OAuth.** Scope `allegro:api:orders:read` = "Odczyt zamówień": "Odczyt szczegółów zamówień" и "Odczyt dziennika zdarzeń o zamówieniach" (U2). Изменение статусов и отправления: `allegro:api:orders:write`. Платежи/возвраты: `payments:read`/`payments:write` (U2). Access token 12 часов, refresh token 3 месяца (после первого обновления ещё 60 секунд) (U2). Client credentials годятся только для публичных данных (U2).

**Один заказ.** `GET /order/checkout-forms/{id}`, раздел "Szczegóły zamówienia" (U1). Список: `GET /order/checkout-forms`, limit 1-100, offset+limit не больше 10 000, глубина 12 месяцев (U1, U8). Сам список нам не нужен.

**Персональные поля заказа.** buyer: id, email, login, firstName, lastName, companyName, guest, personalIdentity, phoneNumber, preferences, address (U1). delivery.address: firstName, lastName, street, city, zipCode, countryCode, phoneNumber, modifiedAt; delivery.pickupPoint (U1). invoice: required, address (companyName, taxId или naturalPerson), dueDate (U1). Поле `personalIdentity` описано как "numer PESEL" (U7, U8). Важно для минимизации: PESEL в схеме есть, при каких условиях он заполнен, не документировано на прочитанных страницах. Адрес доставки виден только в статусе READY_FOR_PROCESSING: "Dopiero w tym statusie zobaczysz adres dostawy" (U1). Раздел buyer расширен для заказов в статусах BOUGHT, FILLED_IN, READY_FOR_PROCESSING и созданных после 1 августа 2019 (U7).

**Маскированный e-mail.** Формат: домен `@allegromail.pl`, локальная часть кодирует пару продавец-покупатель, вариант с `+` добавляет информацию о транзакции: `8awgqyk6a5@allegromail.pl`, `8awgqyk6a5+cub31c122@allegromail.pl` (U4, U5). Из U5 следует: часть до `+` привязана к паре продавец-покупатель (по формулировке "zakodowana para sprzedawca-kupujący"), часть после `+` к транзакции. Стабильность для пары покупатель/продавец прямо не заявлена; формулировка подразумевает, но не гарантирует. Новое (U6): адреса "unikatowe dla każdego zamówienia i dla każdej oferty"; идентификатор транзакции/оферты становится обязательным: для новых контактов между парой пользователей с Q1 2026, для всех писем с Q2 2026; письма без него не доставляются. Из этого следует, что e-mail в заказе нельзя считать устойчивым идентификатором человека между заказами. Срок жизни адреса не документирован. Тот ли адрес приходит у гостя (`guest: true`), не документировано. Не документировано также, меняется ли адрес после удаления данных покупателя.

**Телефон.** buyer.phoneNumber: "numer telefonu z ustawień konta kupującego" (U7, U8); delivery.address.phoneNumber: телефон из формы доставки (U1). Маскирование телефона на прочитанных страницах не описано (не документировано, это не "невозможно"). Сниппет поиска утверждает, что приходят полные номера с префиксом; в первоисточнике этого не подтвердил.

**Гости.** `guest`: "false (zalogowany klient) i true (zakup przez niezalogowanego)" (U8; в U7 иная формулировка "czy kupujący jest zarejestrowanym użytkownikiem"). Обе формулировки находятся в разных местах, трактовать осторожно. Какие поля buyer пусты у гостя (login, id), не документировано.

**Идентификаторы.** checkoutForm `id` (UUID заказа, стабилен в событиях как `order.checkoutForm.id`); `lineItems[].id` (позиция заказа, "identyfikator pozycji zamówienia"); `payment.id` ("identyfikator płatności kupującego"; берётся из GET order/checkout-forms); buyer `id` и `login`; `revision` ("wersja zamówienia", при несовпадении 409 CONFLICT) (U1). Является ли buyer.id постоянным между продавцами, не документировано.

**Объединённые покупки.** Если покупатель объединяет покупки в одну оплату: "W zamówieniach zobaczysz tylko ostateczne zamówienie z nowym checkoutForm.id - poprzednie usuniemy"; признак: один `lineItem.id` встречается в нескольких заказах (U1). В событиях приходит новое событие с новым `checkoutForm.id` (U1). Следствия: (1) заказ может содержать позиции нескольких исходных покупок, и они могут быть от одного покупателя, но у разных продавцов быть не должны, т.к. заказ принадлежит продавцу (не документировано явно); (2) прежний checkoutForm id исчезает, поэтому сохранённый ранее id может перестать резолвиться, и это не удаление данных по запросу; (3) "один заказ = один человек" на уровне buyer верно, но "один человек = один заказ" и "один id навсегда" неверно. Адрес доставки у объединённого заказа общий: о правиле объединения доставки на прочитанных страницах нет.

**Журнал событий.** `GET /order/events`, по умолчанию 100 самых старых событий, limit 1-1000, `from` для следующей порции; `GET /order/event-stats` даёт последний id; ретенция "zdarzenia z ostatnich 60 dni" (U1). Типы: BOUGHT, FILLED_IN, READY_FOR_PROCESSING, BUYER_CANCELLED, FULFILLMENT_STATUS_CHANGED, AUTO_CANCELLED (U1). Дубликаты: "możesz ustalić na podstawie typu zdarzenia i pola occurredAt"; порядок может нарушаться "w pojedynczych przypadkach" (U1). Для нашей задачи (один заказ) журнал не нужен.

**Глубина.** Список заказов: 12 месяцев (U1, U8). Прямой GET по id старше 12 месяцев: не документировано (ограничение 12 месяцев описано для списка).

**Статусы, отмены, возвраты.** Статусы заказа: BOUGHT, FILLED_IN, READY_FOR_PROCESSING, CANCELLED; fulfillment: NEW, PROCESSING, READY_FOR_SHIPMENT, SENT, READY_FOR_PICKUP, PICKED_UP (U1). Возвраты платежей: `POST/GET /payments/refunds`, статусы WAITING, IN_PROGRESS, SUCCESS, CANCELLED, PARTIAL; `GET /order/customer-returns` (U1). Поле `delivery.cancellation` относится только к алкоголю (U1), не к общей отмене.

**Лимиты.** Глобально 9000 запросов в минуту на Client ID, превышение блокирует Client ID до конца минуты, ответ 429; на отдельных ресурсах ниже, плюс Leaky Bucket по user.id (U3, U9). Цифру "50 в секунду для checkout-forms" дал только сниппет поиска, на страницах не подтверждена: считать непроверенной.

**Удаление/анонимизация, роль Allegro как отдельного контролёра.** На прочитанных страницах не найдено ничего про удаление, анонимизацию, RODO/GDPR или роль администратора данных. Единственное: маскирование e-mail "ze względów bezpieczeństwa i ochrony danych osobowych" (U5). Не документировано, не значит "невозможно"; смотреть условия API (Regulamin Allegro REST API) и политику конфиденциальности, мною не читались.

## Неизвестное (список для проверки человеком)

Схема swagger для checkout-forms/{id}; маска телефона; поведение гостя (email, login, id); срок жизни и стабильность маскированного адреса; доступ к заказу старше 12 месяцев по id; правило общей доставки при объединении; заполнение personalIdentity; удаление/анонимизация и роль контролёра; точный лимит checkout-forms.

## Таблица

| Вопрос                           | Ответ                                                                     | Дословное свидетельство (<15 слов)                               | URL   | Уверенность                                 |
| -------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----- | ------------------------------------------- |
| Scope чтения заказа              | `allegro:api:orders:read`                                                 | "Odczyt szczegółów zamówień"                                     | U2    | высокая                                     |
| Токен привязан к одному продавцу | да, токен одного пользователя; "только свои заказы" явно не сказано       | "Raz wygenerowany token dla jednego użytkownika"                 | U2    | средняя                                     |
| Один заказ                       | `GET /order/checkout-forms/{id}`                                          | "Szczegóły zamówienia" (заголовок раздела)                       | U1    | высокая                                     |
| Персональные поля                | buyer: email, login, имя, phoneNumber, personalIdentity; delivery.address | "numer PESEL"                                                    | U7    | высокая (поля), низкая (условия заполнения) |
| Маска e-mail, форма              | `@allegromail.pl`, пара продавец-покупатель плюс `+транзакция`            | "zakodowanej pary sprzedawca-kupujący i informacji o transakcji" | U5    | высокая                                     |
| Срок жизни / стабильность e-mail | не документировано; с 2026 уникален на заказ и оферту                     | "unikatowe dla każdego zamówienia i dla każdej oferty"           | U6    | средняя                                     |
| Маска телефона                   | не документирована                                                        | "numer telefonu z ustawień konta kupującego"                     | U7    | низкая                                      |
| Гости                            | флаг `guest`; содержимое полей гостя не документировано                   | "true (zakup przez niezalogowanego)"                             | U8    | средняя                                     |
| Идентификаторы                   | checkoutForm id, lineItems[].id, payment.id, buyer id/login, revision     | "identyfikator płatności kupującego"                             | U1    | высокая                                     |
| Объединённые покупки             | новый id, прежние заказы удаляются, общий lineItem.id                     | "poprzednie usuniemy"                                            | U1    | высокая                                     |
| Журнал событий: ретенция         | 60 дней                                                                   | "zdarzenia z ostatnich 60 dni"                                   | U1    | высокая                                     |
| Повторы событий                  | возможны, дедуп по типу и occurredAt                                      | "Duplikaty zdarzeń możesz ustalić"                               | U1    | высокая                                     |
| Глубина заказов                  | 12 месяцев для списка; по id не документировано                           | "zamówienia z ostatnich 12 miesięcy"                             | U1    | средняя                                     |
| Статусы/возвраты                 | BOUGHT..CANCELLED; /payments/refunds; customer-returns                    | "BUYER_CANCELLED"                                                | U1    | высокая                                     |
| Лимиты                           | 9000/мин на Client ID, 429; checkout-forms отдельно не подтверждено       | "9000 zapytań na minutę"                                         | U3    | высокая (глобально), низкая (ресурс)        |
| Удаление/анонимизация, контролёр | не найдено                                                                | (нет цитаты)                                                     | U1-U9 | не документировано                          |
