# Данные одного покупателя в WooCommerce

Просмотрено 2026-12-15. Код: WooCommerce 11.3.2 (выпуск от 2026-12-10) и WordPress 7.2. Ссылки `[S…]` раскрыты в конце.

Всё ниже прочитано в коде и документации. PHP, WordPress и магазин не запускались. Выводы, которые следуют из кода, но не проверены на живом магазине, отмечены словом **вывод**.

## Главное

1. **Считать нужно внутри магазина через CRUD.** `wc_get_orders` ищет сразу по учётной записи и по billing e-mail, сам выбирает HPOS или legacy и может вернуть только число. REST v3 не умеет искать заказы по e-mail, поэтому для гостя внешний коннектор вынужден листать чужие заказы.
2. **`customer_id = 0` нельзя использовать как условие поиска.** Ноль не считается пустым значением, и запрос вернёт всех гостей магазина [S3].
3. **Возвраты, доставка и заметки находятся только через заказ.** У возврата нет ни покупателя, ни e-mail.
4. **Штатное удаление не доказывает, что данных больше нет.** По умолчанию заказы сохраняются, а при включённом удалении и более чем 10 заказах часть пропускается. Это открытая ошибка [S15].
5. **Совпадение e-mail доказывает адрес, а не человека.** Семейный e-mail и чужая учётная запись требуют решения человека.

## Три способа доступа

| Вопрос                     | REST v3                                                           | CRUD в магазине                                                      | Прямые таблицы                                                      |
| -------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Учётная запись             | `GET /customers?email=`; по умолчанию только роль `customer` [S9] | `get_user_by('email')`, `WC_Customer`                                | `wp_users`, `wp_usermeta`                                           |
| Заказы учётной записи      | `GET /orders?customer=<id>`                                       | `wc_get_orders(['customer_id' => $id])`                              | HPOS `customer_id`; legacy `_customer_user`                         |
| Гостевые заказы по e-mail  | фильтра нет, `customer` принимает только число [S8, S10]          | `wc_get_orders(['customer' => [$email]])`                            | HPOS `billing_email`; legacy `_billing_email`                       |
| Учётная запись и гость     | несколько запросов и листание                                     | `'customer' => [$email, $id]` объединяет через ИЛИ [S3]              | свой SQL для каждого хранилища                                      |
| Возвраты                   | `GET /orders/<id>/refunds`                                        | `$order->get_refunds()`                                              | `type = shop_order_refund`, `parent_order_id`; legacy `post_parent` |
| Заметки                    | `GET /orders/<id>/notes`, вместе с текстом                        | `wc_get_order_notes`, текст тоже загружается                         | `wp_comments`, можно сделать `COUNT`                                |
| Токены, сессии, разрешения | сессий и токенов нет; загрузки: `/customers/<id>/downloads`       | токены и загрузки есть; сессия по ключу                              | всё, но схема не является обещанным API                             |
| Чужие exporters и erasers  | нет                                                               | фильтры WordPress, только имена                                      | нет                                                                 |
| Права                      | ключ `read` видит заказы всех покупателей                         | действие администратора на месте                                     | полный доступ к базе                                                |
| Что уходит из магазина     | полные записи с адресами                                          | только файл с числами                                                | зависит от инструмента                                              |
| Корзина и черновики        | зависит от `status`                                               | по умолчанию корзины нет, `checkout-draft` есть; `any` его исключает | видно всё                                                           |

**Выбор: тонкий плагин и CRUD.** SQL нужен только для чисел, которых CRUD не даёт без загрузки содержимого: заметки, строка сессии, `wc_customer_lookup`. REST v4 принимает в `customer` строку, но включается отдельным флагом `rest-api-v4` и лежит в `Internal` [S11]. Опираться на него рано.

Число без загрузки заказов даёт `paginate`: в ответе есть поле `total` [S12].

```php
// Not run. Trash is not in the default statuses, so it is added explicitly.
$result = wc_get_orders( array(
  'type'     => 'shop_order',
  'customer' => $confirmed_user_id > 0 ? array( $email, $confirmed_user_id ) : array( $email ),
  'status'   => array_merge( array_keys( wc_get_order_statuses() ), array( 'trash' ) ),
  'return'   => 'ids',
  'limit'    => 1,
  'paginate' => true,
) );
$count = $result->total;
```

Этот запрос находит и заказы **других** учётных записей с тем же e-mail. Их надо посчитать отдельно (`otherAccountWithEmail`) и вычесть из `orders`.

## HPOS и legacy

HPOS включён по умолчанию для новых магазинов с версии 8.2. Старые магазины включают его вручную [S1].

| Данные                | HPOS [S2]                                                                       | Legacy                                          |
| --------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------- |
| Заказ                 | `wc_orders`: `customer_id`, `billing_email`, IP, user agent, `customer_note`    | `wp_posts` с типом `shop_order` и `wp_postmeta` |
| Адреса                | `wc_order_addresses`: до двух строк на заказ, `billing` и `shipping`            | `_billing_*`, `_shipping_*`                     |
| Служебное             | `wc_order_operational_data`: `order_key`, `cart_hash`, даты оплаты и завершения | `_order_key`, `_cart_hash` и другие             |
| Прочее                | `wc_orders_meta`: сюда пишут и расширения                                       | `wp_postmeta`                                   |
| Примечание покупателя | `wc_orders.customer_note`                                                       | `wp_posts.post_excerpt`                         |
| Позиции и заметки     | общие: `woocommerce_order_items`, `woocommerce_order_itemmeta`, `wp_comments`   | те же таблицы                                   |

Какое хранилище главное, решает настройка `woocommerce_custom_orders_table_enabled`. Вторую копию поддерживает `woocommerce_custom_orders_table_data_sync_enabled` [S1, S4].

| Состояние магазина                              | `storage` в отчёте                                               |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| Синхронизация включена, ожидающих заказов 0     | `both_in_sync`, `secondCopy: in_sync`                            |
| Синхронизация включена, но есть ожидающие       | главное хранилище, `secondCopy: may_differ`, `ordersPendingSync` |
| Синхронизация выключена, старые записи остались | главное хранилище, `secondCopy: may_differ`                      |
| Второй копии нет или она очищена                | главное хранилище, `secondCopy: absent`                          |
| Определить нельзя или хранилище своё            | `unknown`                                                        |

- **Не складывать оба хранилища.** Один заказ имеет один и тот же id в обоих.
- **Устаревшая копия опаснее двойного счёта.** При выключенной синхронизации анонимизация HPOS не меняет старые `postmeta` (**вывод** из S2 и S4). Очистка существует отдельно, её выполняет `LegacyDataHandler` [S5].
- **Чтение может оказаться записью.** При включённой синхронизации HPOS умеет при чтении заказа переносить данные из `posts`. В 11.3.2 это выключено по умолчанию, управляет фильтр `woocommerce_hpos_enable_sync_on_read` [S2]. Плагин отключает его на время своей команды.
- `shop_order_placehold` только резервирует id. Это не второй заказ.
- `is_custom_order_tables_in_sync()` возвращает `false` и при расхождении, и при выключенной синхронизации. Одного этого значения для отчёта мало.

## Где искать и что нельзя посчитать

| Группа            | Связь с человеком                                                               | Ловушка                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| account           | `wp_users.ID`, подтверждает администратор                                       | E-mail учётной записи и billing e-mail заказа могут различаться                                                                                      |
| orders            | `customer_id` или billing e-mail                                                | Корзина не входит в обычный запрос, поэтому штатные exporter и eraser её не видят (**вывод** из S6)                                                  |
| refunds           | только `parent_order_id`                                                        | `reason` — свободный текст. Eraser обрабатывает сам заказ, а не его возвраты (**вывод** из S6)                                                       |
| shipping          | адрес в найденном заказе                                                        | Получателем может быть другой человек. Трек-номера бывают в `wc_order_fulfillments` и у курьерского плагина                                          |
| notes             | `comment_post_ID`                                                               | Свободный текст. В авторе заметки — имя и e-mail сотрудника [S7]                                                                                     |
| tokens            | только `user_id`                                                                | CRUD по умолчанию отдаёт одну страницу размером `posts_per_page` и только для зарегистрированных платёжных методов [S13]. Карта остаётся у оператора |
| downloads         | `user_id`, `user_email`, `order_id`                                             | Если учётная запись есть, штатный инструмент ищет только по `user_id` и пропускает гостевые разрешения. В `wc_download_log` хранится IP              |
| sessions          | ключ равен `user_id`; у гостя случайный `t_…`                                   | Гостя можно найти, только прочитав содержимое всех сессий. Этого не делаем. Обычный срок: 7 дней с учётной записью, 2 дня для гостя [S14]            |
| analytics         | `wc_customer_lookup.user_id` или `email`; заказы связаны через `wc_order_stats` | `customer_id` здесь **не** равен id пользователя WordPress. Импорт бывает отложенным                                                                 |
| unknown_extension | неизвестна                                                                      | Расширение без exporter и eraser может хранить данные в своих таблицах                                                                               |

Вне десяти групп остаются подписки на наличие товара (`wc_stock_notifications`), e-mail в учёте купонов, отзывы, журналы и резервные копии. Для них есть ограничения на уровне отчёта. В 11.3.2 у уведомлений о наличии есть eraser, но класса exporter рядом с ним я не нашёл [S16].

**Подписки и другие расширения.** WooCommerce Subscriptions хранит `shop_subscription` в `wc_orders` или `wp_posts`, с теми же адресами, e-mail и телефоном [S17]. Удаление включается отдельной настройкой, и оно же **отменяет** подписки [S18]. Поэтому активная подписка — это действующий договор, а не просто запись. В ветке 11.3.2 есть и отдельный пакет subscriptions engine со своими таблицами. Включён ли он в готовый плагин, не проверено.

## Что делает штатный eraser

Прочитано в `WC_Privacy_Erasers` [S6]. Для предпросмотра его вызывать нельзя: он сразу пишет данные.

- Заказы меняются, только если включено `woocommerce_erasure_request_removes_order_data`. По умолчанию оно выключено.
- Меняются имя, адреса, телефон, e-mail, IP, user agent и id транзакции. `customer_id` становится 0, e-mail — `deleted@site.invalid`, появляется `_anonymized = yes`.
- Все заметки заказа удаляются, вместо них добавляется одна.
- `customer_note` в списке полей нет. Из метаданных меняются четыре ключа, остальное зависит от расширений.
- После этого заказ нельзя связать с человеком. Отчёт не может сказать, сколько таких заказов принадлежало ему.
- `wc_customer_lookup` обезличивается через связанный заказ [S19]. Статистика в `wc_order_stats` остаётся.
- **Открытая ошибка #70568:** у покупателя с 25 заказами 10 остались с данными. Страница увеличивается, а обработанные заказы уже выпали из выборки. Исправление #70569 закрыто без слияния [S15]. После удаления нужен новый отчёт.

## Сложные случаи

| Случай                           | Что покажет отчёт                                           | Кто решает                                       |
| -------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| Гость                            | `email_only`; токены, сессии и учётная запись не измерены   | человек подтверждает личность                    |
| Учётная запись и гостевые заказы | `orderLinks.account` и `guestWithEmail` раздельно           | человек подтверждает гостевую часть              |
| E-mail сменился                  | `otherEmailsOnAccount: true`, `old_email_possible`          | спросить о прежних адресах и сделать новый отчёт |
| Общий e-mail семьи               | `sharedEmail: possible`; чужие учётные записи только числом | всегда человек                                   |
| Нет признаков общего e-mail      | `no_signal`                                                 | это не доказательство, что человек один          |
| Multisite                        | `multisite: true`, `other_sites_not_checked`                | отчёт на каждый сайт                             |
| Два магазина                     | разные `shopId`                                             | числа не складывать и не считать одним магазином |
| Период претензий                 | число закрытых заказов за срок, который задал магазин       | ответственный; Stonekeep срок не предлагает      |

В multisite пользователи общие для сети, а таблицы заказов у каждого сайта свои. Штатные права на экспорт и удаление там требуют `manage_network` [S20].

## Контракт отчёта

Схема: `packages/core/src/shop/woo-report-schema.ts`, версия 1. Все объекты строгие, лишний ключ отклоняется.

- Группы перечислены все десять, каждая один раз. Неизмеренное число равно `null` и требует причины. Число рядом с `query_failed`, `too_many_records`, `not_permitted` или `not_available` отклоняется.
- `orders = account + guestWithEmail`. Заказы чужой учётной записи туда не входят.
- `orders = open + closed + draft + other + trashed`.
- При `email_only` связь через учётную запись запрещена.
- `unknown_extension` никогда не измеряется, даже если незнакомых расширений нет.
- `WOO_LIMITS` говорит, к какой группе относится каждая причина.
- Ошибки печатать через `wooReportProblems`: обычный текст zod повторяет отклонённое значение.

**Намеренно не включены:** e-mail и его хеш (адрес можно подобрать), id пользователя, номера, даты и суммы заказов, платёжный метод, город, тексты, имя администратора, название и домен магазина. Имена расширений относятся ко всему магазину. Сочетание «у человека есть записи в расширении клиники» уже раскрыло бы сведения о здоровье.

Файл без имени всё равно становится персональными данными, когда связан с запросом. Хранить его нужно вместе с делом.

## Что не проверено

- Ни один запрос не выполнен на настоящем магазине. Fixture докажет только работу импорта.
- Другие версии WooCommerce не сравнивались.
- Расширения польских курьеров, платежей и фактур не изучались.
- Официальное расширение Data Privacy Manager [S21] пересекается с нашей задачей. На прочитанной странице нет сведений о предпросмотре, гостях и конфликте хранения. Это не значит, что их нет.

## Источники

Все открыты 2026-12-15. `WC` = `https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/`. У страниц документации дата и версия не указаны.

- S1. [HPOS, документация](https://developer.woocommerce.com/docs/features/orders/high-performance-order-storage/)
- S2. [WC `src/Internal/DataStores/Orders/OrdersTableDataStore.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Internal/DataStores/Orders/OrdersTableDataStore.php), `get_database_schema`, `update`; legacy: [`class-wc-order-data-store-cpt.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/data-stores/class-wc-order-data-store-cpt.php)
- S3. [WC `src/Internal/DataStores/Orders/OrdersTableQuery.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Internal/DataStores/Orders/OrdersTableQuery.php), `SKIPPED_VALUES`, `generate_customer_query`
- S4. [WC `src/Internal/DataStores/Orders/DataSynchronizer.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Internal/DataStores/Orders/DataSynchronizer.php)
- S5. [WC `src/Internal/DataStores/Orders/LegacyDataHandler.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Internal/DataStores/Orders/LegacyDataHandler.php)
- S6. [WC `includes/class-wc-privacy-erasers.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-privacy-erasers.php), [`class-wc-privacy-exporters.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-privacy-exporters.php), [`class-wc-order-query.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-order-query.php)
- S7. [WC `includes/class-wc-order.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-order.php), `add_order_note`; [`wc-order-functions.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/wc-order-functions.php), `wc_get_order_notes`
- S8. [REST API, документация](https://woocommerce.github.io/woocommerce-rest-api-docs/)
- S9. [WC `class-wc-rest-customers-v1-controller.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/rest-api/Controllers/Version1/class-wc-rest-customers-v1-controller.php)
- S10. [WC `class-wc-rest-orders-v2-controller.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/rest-api/Controllers/Version2/class-wc-rest-orders-v2-controller.php), основа v3
- S11. [WC `includes/rest-api/Server.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/rest-api/Server.php), [`V4/Orders/CollectionQuery.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Internal/RestApi/Routes/V4/Orders/CollectionQuery.php)
- S12. [`wc_get_orders`, документация](https://developer.woocommerce.com/docs/features/orders/wc-get-orders/)
- S13. [WC `class-wc-payment-token-data-store.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/data-stores/class-wc-payment-token-data-store.php), `get_tokens`
- S14. [WC `includes/class-wc-session-handler.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-session-handler.php); таблицы: [`class-wc-install.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/includes/class-wc-install.php)
- S15. [Issue #70568](https://github.com/woocommerce/woocommerce/issues/70568) (открыта), [PR #70569](https://github.com/woocommerce/woocommerce/pull/70569)
- S16. [WC `src/Internal/StockNotifications/Privacy`](https://github.com/woocommerce/woocommerce/tree/11.3.2/plugins/woocommerce/src/Internal/StockNotifications/Privacy)
- S17. [Subscriptions: структура данных](https://woocommerce.com/document/subscriptions/develop/data-structure/)
- S18. [Subscriptions и GDPR](https://woocommerce.com/document/subscriptions/gdpr/)
- S19. [WC `src/Admin/API/Reports/Customers/DataStore.php`](https://github.com/woocommerce/woocommerce/blob/11.3.2/plugins/woocommerce/src/Admin/API/Reports/Customers/DataStore.php), `anonymize_customer`
- S20. [WordPress 7.2 `wp-includes/capabilities.php`](https://github.com/WordPress/WordPress/blob/7.2/wp-includes/capabilities.php); exporters и erasers ядра: `user.php`, `comment.php`, `media.php` там же
- S21. [Data Privacy Manager: запросы](https://woocommerce.com/document/data-privacy-manager/manage-privacy-requests-in-woocommerce/)
