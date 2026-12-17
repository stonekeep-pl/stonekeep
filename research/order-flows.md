# Allegro i Base.com: odczyt jednego zamówienia (сводка)

Сведено из research/orders/allegro.md и research/orders/base.md. Даты просмотра: 2026-12-15. Все страницы читались через WebFetch (пересказ малой моделью), цитаты не сверены побуквенно. Исключения: статью Base об архиве и раздел servers в swagger.yaml Allegro координатор открыл в браузере сам. Ничего не проверялось на живом API: мок не показывает поведения реального провайдера.

## Подтверждено чтением спецификации (2026-12-15)

Официальная спецификация https://developer.allegro.pl/swagger.yaml (version latest), прочитана координатором в браузере; scope `/me` я сверил по сохранённой копии:

- `GET /order/checkout-forms/{id}`: security `allegro:api:orders:read`; ответы 200, 400, 401, 404, 406, 422 (неверный UUID); тип `application/vnd.allegro.public.v1+json`. 403 и 429 для ресурса не описаны.
- Схема CheckoutForm: id, messageToSeller, buyer, payment, status, fulfillment, delivery, invoice, lineItems, surcharges, codBookedPayments, note, marketplace, summary, updatedAt, revision. Поля `seller` НЕТ (моя прежняя догадка о нём была неверной).
- `GET /me` (operationId meGET): scope `allegro:api:profile:read`; 200 MeResponse (id, login, firstName, lastName, email, ...), 401, 403 "when token is without user context". Продавец токена определяется по `/me.id`.
- status: BOUGHT, FILLED_IN, READY_FOR_PROCESSING, CANCELLED. База: `https://api.{environment}`, окружения `allegro.pl` и `allegro.pl.allegrosandbox.pl`.
  Остальные цитаты ниже остаются пересказами WebFetch, не сверенными побуквенно.

## Решение координатора

Адаптер получает Allegro, Base идёт ручной карточкой, потому что ограничение токена Base не доказано.

## Сравнение

| Аспект                 | Allegro                                                                                                                                                                                                                                 | Base.com                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Права                  | scope `allegro:api:orders:read` ("Odczyt szczegółów zamówień"); токен одного пользователя; продавец определяется `GET /me` (scope `allegro:api:profile:read`), поля seller в заказе нет (спецификация). Фразы "только свои заказы" нет. | Токен аккаунта (`X-BLToken`). Ограничение по методам/правам в официальной доке НЕ описано; неофициальный Nango: "Read is enough". Не доказано, поэтому ручная карточка. |
| Один заказ             | `GET /order/checkout-forms/{id}`                                                                                                                                                                                                        | `getOrders` с `order_id` ("Returns one specific order")                                                                                                                 |
| Идентификаторы         | checkoutForm id (UUID), `lineItems[].id`, `payment.id`, buyer id/login, `revision`                                                                                                                                                      | `order_id`, `shop_order_id`, `external_order_id`, `order_source`+`order_source_id`, `crm_client_id`                                                                     |
| История                | список заказов 12 месяцев; события 60 дней; по id старше: не документировано                                                                                                                                                            | авто-архив старше ~3 мес. (справка zh-CN); доступность через API не документирована; журнал 3 дня                                                                       |
| Лимиты                 | 9000 запросов/мин на Client ID, 429; на ресурсах ниже; "50/с на checkout-forms" не подтверждено                                                                                                                                         | 100 запросов/мин; 100 заказов за вызов                                                                                                                                  |
| Маскировка             | e-mail `@allegromail.pl` (пара продавец-покупатель плюс `+транзакция`; с 2026 уникален на заказ и оферту); маска телефона не документирована; `guest` флаг                                                                              | не описана; `getOrders` возвращает email, phone, адреса, NIP без возможности сузить поля                                                                                |
| Объединение/разделение | новая checkoutForm.id, прежние заказы удаляются; общий lineItem.id                                                                                                                                                                      | `setOrdersMerge`: `technical_merge` (новый технический заказ) или `into_main_order` (остальные удаляются); `addOrderBySplit` копирует поля                              |
| Удаление/анонимизация  | не найдено                                                                                                                                                                                                                              | `deleteOrders` (до 1000; семантика не описана); анонимизации нет, только перезапись полей `setOrderFields`; `deleteCrmClient` заказы не затрагивает                     |
| Роль контролёра        | не найдено в API-документации                                                                                                                                                                                                           | не найдено                                                                                                                                                              |

## Дополнение после рецензии (2026-12-15)

- Прочитано мной 2026-12-15 (через WebFetch): https://base.com/pl-PL/pomoc/wiedza/archiwum-zamowien/ : заказы старше 3 месяцев (в ноябре-декабре 2) уходят в архив автоматически; удаляется история заказа, включая сообщения и карту транзакции; поиск в архиве требует полной фразы (имя и фамилия, полный e-mail, телефон, логин). Номер заказа в статье не назван. Что архив это отдельная база с отдельным поиском, в этой статье нет; это сказано в FAQ https://base.com/pl-PL/pomoc/faq/zamowienia/ (прочитано мной, раздел про архив).
- `external_order_id` по странице getOrders (перечитано мной 2026-12-15): в поле ответа: "taken from an external source, e.g. the order number in the store, or the eBay transaction number"; в описании параметра `filter_external_order_id`: "original order ID assigned by the marketplace or online store (e.g. Allegro transaction number, Amazon order number)". Значит для Allegro это, по странице, transaction number, а не обязательно checkout form id (не подтверждено живым ответом).
- Уникальность `@allegromail.pl` на заказ и оферту это анонс Allegro на 2026, не подтверждённый факт.
- `orders:read` шире одного чтения (список и журнал тоже доступны с этим scope): ограничение до одного заказа обеспечивает код адаптера.
- Адаптер: нет редиректов (`redirect: 'error'`), таймаут, только официальные хосты (api.allegro.pl и sandbox по документации), 404 на /me = "не проверено".

## Что значит для продукта

1. Связь копий только по точному id или явной ссылке; e-mail (даже маскированный) и buyer id не связывают.
2. Нет доказательства отсутствия: not_found, недоступная история, карточка не доказывают, что копий нет.
3. Объединённый заказ Allegro меняет id: сохранённый id может перестать находиться (кейс 22).
4. Права на чтение не равны праву на стирание; delete* и set* не вызываются.
5. Адаптер Allegro: сначала `GET /me` (берётся только id, сверяется с ожидаемым продавцом, иначе stop до чтения заказа), затем ровно один GET заказа; сбрасывает персональные поля сразу и возвращает идентификаторы, статус и флаги.

## Неизвестное

маска телефона Allegro; поведение гостя; доступ по id старше 12 месяцев; права токена Base; семантика `deleteOrders` и архив Base; роль Allegro как отдельного контролёра. Всё это проверяется человеком на тестовых аккаунтах и в условиях API.

## Источники

Allegro: https://developer.allegro.pl/tutorials/jak-obslugiwac-zamowienia-GRaj0qyvwtR ; https://developer.allegro.pl/tutorials/uwierzytelnianie-i-autoryzacja-zlq9e75GdIR ; https://developer.allegro.pl/tutorials/informacje-podstawowe-b21569boAI1 ; https://developer.allegro.pl/tutorials/jak-zarzadzac-kontem-danymi-uzytkownika-ZM9YAKgPgi2 ; https://developer.allegro.pl/news/zmieniamy-zasady-komunikacji-od-sprzedajacego-do-kupujacego-po-zakupie-eKlPlLRPZuD
Base: https://api.base.com/ ; https://api.base.com/index.php?method=getOrders ; https://api.base.com/index.php?method=setOrdersMerge ; https://api.base.com/index.php?method=deleteOrders ; https://base.com/zh-CN/help/wp-json/wp/v2/manual_kb/11782 ; https://nango.dev/docs/api-integrations/baselinker/connect.md (неофициальный)
