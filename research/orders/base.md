# Base.com (ранее BaseLinker): что доказуемо из официальной документации

Дата просмотра: 2026-12-15. Метод: WebFetch (страница -> markdown -> ответ малой модели по моему промпту). Это значит, что формулировки ниже получены через пересказ инструмента, а не копированием вручную; имена полей и методов инструмент подтверждал как точные, описания нередко сокращены. Колонка «буквальное свидетельство» поэтому помечена: цитаты короткие, взяты из выдачи инструмента, перед внедрением сверить глазами на самой странице. Аккаунта, токена, реальных вызовов нет.

Источники (все смотрелись 2026-12-15):

- Главная/общая часть и список методов: https://api.base.com/ (на странице «The API was last updated 2026-12-09»)
- Страницы методов: `https://api.base.com/index.php?method=<имя>` (getOrders, getOrdersByEmail, getOrdersByPhone, getJournalList, deleteOrders, getOrderSources, setOrdersMerge, addOrderBySplit, setOrderFields, getInvoices, getReceipts, getOrderReturns, getCrmClients, getCrmClientData, deleteCrmClient, getOrderTransactionData)
- Справка (не API-документация): https://base.com/en-EN/help/knowledgebase/api-token-how-to-generate/ ; https://base.com/zh-CN/help/wp-json/wp/v2/manual_kb/11782 (статья «Order Archive», китайская версия)
- Сторонний источник (НЕ официальный): https://nango.dev/docs/api-integrations/baselinker/connect.md

## 1. Протокол и аутентификация

- Единственная точка: `https://api.base.com/connector.php`, POST, JSON. Поля: `method`, `parameters` (JSON-строка), токен. Токен в заголовке `X-BLToken` рекомендован; передача токена в POST-поле `token` помечена как deprecated.
- Токен привязан к пользовательскому аккаунту BaseLinker и создаётся в «Account & other -> My account -> API».
- Лимит: 100 запросов в минуту (на странице общий, без уточнения «на токен/аккаунт/метод»).
- Ограничение токена по методам/областям (scope) в официальной API-документации и в официальной справке о генерации токена НЕ описано. Это «не документировано», а не «невозможно».
- Сторонняя инструкция Nango (не официальная) пишет: при создании токена в вкладке API «choose the API permissions your integration needs (Read is enough for read-only access)». Это указывает, что в интерфейсе панели, вероятно, есть выбор прав на токен (как минимум Read), но: источник неофициальный, перечень прав и их соответствие методам нигде не найден. Вывод: нельзя утверждать ни что токен всегда с полными правами, ни что read-only токен гарантированно блокирует `deleteOrders`/`setOrderFields`. Проверяется только в панели аккаунта (вне этого исследования).
- Кодов ошибок на странице нет; при ошибке: `status: ERROR`, `error_message`, `error_code`.

## 2. Получение ОДНОГО заказа по точному id

`getOrders` (все параметры необязательные):

- `order_id` (int): «Returns one specific order» (по пересказу). Да, один заказ по точному id документирован.
- Остальные фильтры: `date_confirmed_from`, `date_from` (Unix), `id_from`, `get_unconfirmed_orders` (по умолчанию false), `status_id`, `filter_email` (varchar 50), `filter_order_source`, `filter_order_source_id` (требует `filter_order_source`), `filter_shop_order_id`, `filter_external_order_id` (не сочетать с `filter_shop_order_id`), `include_custom_extra_fields`, `include_commissions`, `include_connect_data`, `include_discounts_data`.
- Максимум 100 заказов за вызов. Пагинация: по `date_confirmed` последнего заказа + 1 секунда, либо `id_from`.
- Неподтверждённые заказы по умолчанию не возвращаются (нужно `get_unconfirmed_orders=true`): заказ может быть невидим при `order_id`, если не подтверждён? Страница не говорит, действует ли это условие вместе с `order_id`. Не документировано.
- Фильтр по e-mail есть (`filter_email`), точность совпадения (точное/частичное) на странице не указана. Фильтра по телефону в `getOrders` нет, но есть отдельный метод `getOrdersByPhone`.
- Сузить набор возвращаемых полей персональных данных нельзя: параметров вида «fields»/«only» нет. Через `include_*` поля только добавляются.

Поля ответа (на заказ), включая персональные: `order_id`, `shop_order_id`, `external_order_id`, `order_source`, `order_source_id`, `order_source_info` («currently unavailable»), `order_status_id`, `date_add`, `date_confirmed`, `date_in_status`, `confirmed`, `user_login` (логин Allegro/eBay), `email`, `phone`, `user_comments`, `admin_comments`, `delivery_fullname`, `delivery_company`, `delivery_address`, `delivery_postcode`, `delivery_city`, `delivery_state`, `delivery_country(_code)`, `delivery_point_*`, `delivery_package_nr` (трекинг), `invoice_fullname`, `invoice_company`, `invoice_nip`, `invoice_address`, `invoice_postcode`, `invoice_city`, `invoice_state`, `invoice_country(_code)`, `want_invoice`, `extra_field_1`, `extra_field_2`, `custom_extra_fields` (только с флагом), `order_page`, `crm_client_id`, `is_technical_order`, `products[]` (name, sku, ean, auction_id, price_brutto и др.).

Глубина истории / архив:

- API-страница `getOrders` про архив ничего не говорит. Метод описан как «from a given date»; ограничения глубины в API не указано.
- Справка (китайская версия статьи «Order Archive»): заказы старше 3 месяцев автоматически архивируются (в ноябре-декабре через 2 месяца); при архивации «история заказа, включая сообщения и transaction cards, удаляется»; архивный заказ можно восстановить кнопкой на карточке. Про API статья не упоминает. Достижимы ли архивные заказы через `getOrders(order_id)` или `getOrdersByEmail`, ЯВНО не документировано. Не делать предположений.
- Английская версия статьи не открылась (404/403), смотрелась только zh-CN через wp-json. Уверенность средняя.

## 3. Быстрые поиски без полной выгрузки

- `getOrdersByEmail`: вход только `email` (varchar 50). Ответ узкий: `order_id`, `order_status_id`, `date_in_status`, `date_add`. Документирован «for mail client plugins». Лимитов результата на странице нет. Это самый узкий документированный путь «e-mail -> список id», без ПД в ответе (кроме самого факта связи).
- `getOrdersByPhone`: вход `phone` (varchar 50). Ответ: `order_id`, `order_status_id`, `delivery_fullname`, `delivery_company`, даты. То есть возвращает имя получателя и компанию. «For caller recognition programs».
- Режим совпадения (точный/подстрока/нормализация) и охват архива для обоих методов не документированы.
- Дальше `getOrders(order_id=<id>)` по найденному id даёт полную карточку заказа. Именно эта пара (поиск по e-mail -> чтение по id) является минимальной документированной схемой доступа без перебора заказов. Массовое чтение не проектировалось.

## 4. Источник заказа и внешние id

- `order_source` (shop, personal, order_return или код маркетплейса: allegro, ebay, amazon, ceneo, emag ...) + `order_source_id` (уникален только в паре с `order_source`; расшифровка через `getOrderSources`: personal, shop, blconnect, allegro, ebay, amazon, amazon_vendor, order_return).
- `shop_order_id` (id, присвоенный магазином) и `external_order_id` (описание на странице getOrders, прочитано 2026-12-15: «An order identifier taken from an external source, e.g. the order number in the store, or the eBay transaction number»; описание параметра `filter_external_order_id` (перечитано 2026-12-15): «original order ID assigned by the marketplace or online store (e.g. Allegro transaction number, Amazon order number)»; по ним есть фильтры `filter_shop_order_id`, `filter_external_order_id`). Для Allegro по описанию фильтра это «Allegro transaction number»; совпадает ли он с checkout form id, не документировано.
- `extra_field_1/2` и `custom_extra_fields` свободные поля продавца (могут содержать что угодно, в том числе ПД).
- `getOrderTransactionData(order_id)`: `marketplace_transaction_id`, `account_id`, `transaction_date`; данные по Amazon-исполнению. Для не-Amazon содержание не раскрыто.
- Слияние: `setOrdersMerge` (`main_order_id`, `order_ids_to_merge`, `merge_mode` = `technical_merge` | `into_main_order`, `sum_delivery_costs`). `technical_merge`: создаётся новый технический заказ, исходные не меняются (поле `is_technical_order` в getOrders). `into_main_order`: позиции переносятся в главный, остальные заказы удаляются. Значит искомый по id заказ мог быть удалён слиянием; документация не говорит, остаётся ли след.
- Разделение: `addOrderBySplit` создаёт новый заказ (`new_order_id`), наследует поля исходного (в том числе ПД покупателя). Значит ПД одного человека могут жить в нескольких `order_id`. В журнале события 5 (merged) и 6 (split) дают связанный id в `object_id`.

## 5. Журнал событий

`getJournalList`: «order events from the last 3 days» (хранение 3 суток), параметры `last_log_id`, `logs_types[]`, `order_id`. Метод может возвращать пустой ответ, если не включён в настройках API аккаунта. Записи: `id`/`log_id`, `order_id`, `log_type` (22 типа, в том числе 4 «Order, invoice, or receipt removed», 16 «Order data edited», 19/20 удаление счёта/чека), `object_id`, `date`. Содержимого ПД в записи нет (только ссылки). Для поиска человека непригоден (нет истории глубже 3 суток), но подтверждает, что удаление заказа логируется как событие 4.

## 6. Счета, чеки, CRM, возвраты

- `getInvoices`: фильтры `invoice_id`, `order_id`, `date_from`, `id_from`, `series_id`; max 100. Ответ содержит `invoice_fullname`, `invoice_company`, `invoice_nip`, адрес, `seller`, `issuer`. Фильтра по e-mail/имени нет; один счёт достаётся по `order_id`. Есть `addInvoiceCorrection`, `getInvoiceFile`. Удаления счёта через API: в списке методов не видно (только событие журнала 19 «Invoice deleted»).
- `getReceipts`: `series_id`, `id_from`, `date_from`, `date_to`; max 100. Из ПД только `nip`. Фильтра по заказу нет.
- CRM: `getCrmClients` (page по 100; фильтры по частичному совпадению `filter_email`, `filter_phone`, `filter_login`, `filter_invoice_*`; точный `filter_crm_client_id`). Список содержит email, phone, login, invoice_* и delivery_* поля; примечания и custom extra только через `getCrmClientData(crm_client_id)`. Это единственное место, где документирован поиск по e-mail/телефону с частичным совпадением (шире, чем нужно; использовать с осторожностью).
- Возвраты: `getOrderReturns` (`order_id`, `return_id`, `date_from`, `id_from`, `status_id`, `filter_order_return_source*`; max 100). Фильтра по e-mail нет. В ответе ПД шире заказа: email, phone, user_login, адрес доставки, банковские реквизиты возврата (`order_return_account_number`, `..._iban`, `..._swift`), `return_reason_comment`. В примере страницы имена полей расходятся с перечнем (`refund_*`); сверять по живому ответу. Журнал возвратов: `getOrderReturnJournalList` (срок хранения не смотрел).

## 7. Удаление и анонимизация

- `deleteOrders`: `order_ids` (массив, до 1000 за раз); ответ `deleted_order_ids`. «allows you to delete multiple orders». Документация НЕ говорит: окончательное ли удаление, затрагивает ли счета/чеки, CRM-клиента, копии в архиве/резервных копиях, журнале. Семантика не документирована. Метод разрушающий и необратимо-по-умолчанию с точки зрения осторожного подхода. Право чтения не есть право стирания; в продукте стирания не использовать без отдельного решения ответственного лица.
- `deleteCrmClient(crm_client_id)`: удаляет только запись CRM-клиента; «Orders previously associated with the deleted client are not affected». То есть удаление CRM-клиента НЕ стирает ПД в заказах.
- Анонимизации отдельным методом нет. Косвенно: `setOrderFields(order_id, ...)` позволяет перезаписать `email`, `phone`, `user_login`, `user_comments`, `delivery_*`, `invoice_*`, `admin_comments`, `extra_field_*`, `custom_extra_fields` (пустая строка удаляет custom field). Это правка, а не документированная анонимизация. Не покрывает: счета и чеки (уже выпущенные), историю журнала, возвраты (`setOrderReturnFields` существует, не читал), CRM (`addCrmClient` есть, обновления клиента в списке методов нет), внешние хранилища. Юридическая достаточность не оценивалась.
- Для коннектора: безопасная позиция по умолчанию: только чтение, сухой прогон, перечень «что нашли» по идентификаторам и числам; методы `delete*`/`set*` не вызывать без явного решения человека.

## Что доказуемо как минимальный доступ

1. Токен аккаунта (X-BLToken). Реальная возможность выдать токен с правом только чтения: по неофициальному источнику вероятна, официально не подтверждена.
2. Поиск `getOrdersByEmail(email)` -> список id (без ПД, кроме связи) и/или `getOrders(order_id=...)` для карточки одного заказа. В документации это два вызова на человека, плюс при желании `getOrdersByPhone`.
3. Для счета: `getInvoices(order_id=...)`. Для возвратов: `getOrderReturns(order_id=...)`. Для CRM: `getCrmClientData(crm_client_id)` по `crm_client_id` из заказа.

## Неизвестно (не документировано)

Ограничение токена по методам; точная семантика `deleteOrders`; охват архива старше ~3 мес. всеми методами; режим совпадения e-mail; лимит на «на токен или на аккаунт»; поведение `order_id` с неподтверждённым заказом; что лежит в `external_order_id` для Allegro; сохраняются ли данные после слияния `into_main_order`; влияние удаления на журнал/резервные копии.

## Таблица

| Вопрос                 | Ответ                                                                           | Буквальное свидетельство                                     | URL                                                           | Уверенность                     |
| ---------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------- | ------------------------------- |
| Аутентификация         | Токен аккаунта, заголовок X-BLToken, POST на connector.php                      | "Authorization with http header (X-BLToken) is recommended." | https://api.base.com/                                         | высокая                         |
| Scope/read-only токена | В API-доке не описано; неофициально есть выбор Read                             | "Read is enough for read-only access" (Nango)                | https://nango.dev/docs/api-integrations/baselinker/connect.md | низкая-средняя                  |
| Один заказ по id       | Да, `getOrders` с `order_id`                                                    | "Returns one specific order." (пересказ)                     | https://api.base.com/index.php?method=getOrders               | высокая                         |
| Фильтры e-mail/дата    | `filter_email`, `date_from`, `date_confirmed_from`; режим совпадения не указан  | `filter_email` (varchar 50)                                  | https://api.base.com/index.php?method=getOrders               | высокая (режим: неизвестно)     |
| Поиск по e-mail без ПД | `getOrdersByEmail` возвращает id, статус, даты                                  | "email (varchar 50)"; ответ order_id, даты                   | https://api.base.com/index.php?method=getOrdersByEmail        | высокая                         |
| Глубина/архив          | Авто-архив старше 3 мес.; доступность через API не документирована              | "订单超过3个月将自动归档"                                    | https://base.com/zh-CN/help/wp-json/wp/v2/manual_kb/11782     | средняя                         |
| Лимиты                 | 100 запросов/мин; 100 заказов за вызов                                          | "100 requests per minute"                                    | https://api.base.com/                                         | высокая                         |
| ПД в заказе / сужение  | email, phone, адреса, NIP, логин; сузить поля нельзя                            | нет параметра выбора полей                                   | https://api.base.com/index.php?method=getOrders               | средняя-высокая                 |
| Источник и внешние id  | order_source+order_source_id, shop_order_id, external_order_id, extra_field_1/2 | "unique only together with order_source" (пересказ)          | https://api.base.com/index.php?method=getOrders               | высокая                         |
| Слияние/разделение     | merge: технический или с удалением; split: копия полей в новый заказ            | "the other orders are deleted" (into_main_order)             | https://api.base.com/index.php?method=setOrdersMerge          | высокая                         |
| Журнал                 | События за 3 дня; может быть выключен                                           | "events from the last 3 days"                                | https://api.base.com/index.php?method=getJournalList          | высокая                         |
| Счета/чеки             | По `order_id` счёт; чек без фильтра по заказу; max 100                          | "order_id: invoice linked to that order" (пересказ)          | https://api.base.com/index.php?method=getInvoices             | высокая                         |
| CRM                    | Поиск по частичному e-mail/телефону; детали отдельным методом                   | "filter_email ... Partial match" (пересказ)                  | https://api.base.com/index.php?method=getCrmClients           | высокая                         |
| Возвраты               | По order_id; широкие ПД, включая банк; без фильтра e-mail                       | "no input parameter for filtering by email" (пересказ)       | https://api.base.com/index.php?method=getOrderReturns         | высокая                         |
| Удаление               | `deleteOrders` до 1000; семантика не описана                                    | "max 1000 at a time"                                         | https://api.base.com/index.php?method=deleteOrders            | высокая (семантика: неизвестно) |
| Анонимизация           | Метода нет; возможна лишь перезапись полей `setOrderFields`                     | перечень editable: email, phone, delivery__, invoice__       | https://api.base.com/index.php?method=setOrderFields          | средняя                         |
| Удаление CRM-клиента   | Не затрагивает заказы                                                           | "Orders ... are not affected"                                | https://api.base.com/index.php?method=deleteCrmClient         | высокая                         |
