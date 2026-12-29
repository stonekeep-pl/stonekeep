# WordPress / WooCommerce: хуки персональных данных для read-only пилота

Роль: эксперт по WordPress (задача 09, роль 1). Дата просмотра всех источников: 2026-12-15.
Среды PHP, Docker, WP-CLI и Composer на этой машине нет (проверено `which`), поэтому ничего из описанного ниже не запускалось. Всё основано на чтении документации и исходников. Имитация или чтение кода не доказывает поведение реального магазина с реальными плагинами.

## 0. Источники и версии

| Обозначение | URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Версия / дата                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| H-exp       | https://developer.wordpress.org/plugins/privacy/adding-the-personal-data-exporter-to-your-plugin/                                                                                                                                                                                                                                                                                                                                                                                                                    | инструменты с WP 4.9.6; страница изменена 2022-11-17                                               |
| H-era       | https://developer.wordpress.org/plugins/privacy/adding-the-personal-data-eraser-to-your-plugin/                                                                                                                                                                                                                                                                                                                                                                                                                      | изменена 2024-09-16                                                                                |
| H-caps      | https://developer.wordpress.org/plugins/privacy/privacy-related-options-hooks-and-capabilities/                                                                                                                                                                                                                                                                                                                                                                                                                      | изменена 2020-04-23                                                                                |
| H-unin      | https://developer.wordpress.org/plugins/plugin-basics/uninstall-methods/                                                                                                                                                                                                                                                                                                                                                                                                                                             | изменена 2024-02-20                                                                                |
| CLI-exp     | https://developer.wordpress.org/cli/commands/user/privacy-request/export/                                                                                                                                                                                                                                                                                                                                                                                                                                            | WP-CLI 3.0.0+; изменена 2026-12-15                                                                 |
| CLI-list    | https://developer.wordpress.org/cli/commands/ ; поиск показал также страницы `.../user/privacy-request/{create,erase,list,delete}/`                                                                                                                                                                                                                                                                                                                                                                                  | без даты (страницы erase/create/list/delete сам не открывал, только результат поиска)              |
| WP-src      | https://raw.githubusercontent.com/WordPress/WordPress/master/ (файлы `wp-admin/includes/ajax-actions.php`, `privacy-tools.php`, `wp-includes/capabilities.php`, `user.php`, `functions.php`, `comment.php`, `default-filters.php`, `wp-admin/includes/class-wp-privacy-requests-table.php`)                                                                                                                                                                                                                          | ветка master, `$wp_version = '7.3-alpha-66028'` (разработческая, не релиз); скачано 2026-12-15     |
| WC-src      | https://raw.githubusercontent.com/woocommerce/woocommerce/11.3.2/plugins/woocommerce/ (`includes/class-wc-privacy.php`, `class-wc-privacy-exporters.php`, `class-wc-privacy-erasers.php`, `abstracts/abstract-wc-privacy.php`, `admin/settings/class-wc-settings-accounts.php`, `uninstall.php`, `class-wc-install.php`, `class-wc-rest-authentication.php`, `rest-api/Controllers/Version2/class-wc-rest-orders-v2-controller.php`, `.../Version3/class-wc-rest-customers-controller.php`, `wc-rest-functions.php`) | тег 11.3.2 (последний релиз по api.github.com, опубликован 2026-12-10); скачано 2026-12-15         |
| WC-REST     | https://woocommerce.github.io/woocommerce-rest-api-docs/                                                                                                                                                                                                                                                                                                                                                                                                                                                             | REST v3, дата на странице не указана; прочитана только первая часть (100 000 из ~300 000 символов) |

Пересказы страниц делала быстрая модель WebFetch. Ключевые утверждения (сигнатуры, права, статусы, опции) я перепроверял по скачанным исходникам через grep. Что проверено только по пересказу, помечено «по пересказу».

## 1. Фильтры экспортёров и ирайзеров

### Регистрация (H-exp, H-era; WP-src `ajax-actions.php`)

- `add_filter( 'wp_privacy_personal_data_exporters', fn )`: функция получает массив и добавляет запись `$exporters['slug'] = [ 'exporter_friendly_name' => '...', 'callback' => callable ]`. Аналогично `wp_privacy_personal_data_erasers` с ключом `eraser_friendly_name`.
- Ядро проверяет: массив ли это, есть ли у записи friendly name и callback, `is_callable`. Иначе возвращает JSON-ошибку (`ajax-actions.php`).
- Friendly name по документации служит для отладки и пользователю не показывается (H-exp, H-era).

### Сигнатура колбэка

- `callback( string $email_address, int $page = 1 )`. `$page` начинается с 1.
- Экспортёр возвращает `[ 'data' => [ [ 'group_id', 'group_label'(необяз.), 'item_id', 'data' => [ ['name'=>..., 'value'=>...], ... ] ], ... ], 'done' => bool ]` (H-exp).
- Ирайзер возвращает `[ 'items_removed' => bool, 'items_retained' => bool, 'messages' => string[], 'done' => bool ]` (H-era). Ядро в `wp_privacy_process_personal_data_erasure_page` требует все четыре ключа.
- Колбэк может вернуть `WP_Error`; тогда ядро отвечает ошибкой (в исходнике ирайзера это видно, для экспортёра по структуре аналогично).

### Постраничность

- Если `done === false`, ядро вызывает колбэк снова с `$page + 1` в отдельном AJAX-запросе. Размер страницы выбирает сам плагин (в примерах документации 500, у WooCommerce 10, см. §4).
- Внешний цикл: сначала по индексу экспортёра (с 1), внутри по страницам. Состояние накапливается в мета записи запроса (`_export_data_raw`, затем `_export_data_grouped`), см. §2.

### Кто может запускать (WP-src)

- AJAX `wp_ajax_wp_privacy_export_personal_data`: `current_user_can( 'export_others_personal_data' )` и `check_ajax_referer( 'wp-privacy-export-personal-data-' . $request_id )`.
- AJAX `wp_ajax_wp_privacy_erase_personal_data`: `current_user_can( 'erase_others_personal_data' )` И `current_user_can( 'delete_users' )` и свой nonce.
- В `capabilities.php` (`map_meta_cap`) обе привилегии, как и `manage_privacy_options`, отображаются на `manage_options`, а в multisite на `manage_network` (то есть не у администратора отдельного сайта сети). H-caps: на одиночном сайте это администраторы. Shop Manager по умолчанию этих прав не имеет (вывод из карты прав; роль shop_manager в источниках не открывал).
- Сами колбэки не проверяют права: это обычные PHP-функции. Любой код с доступом к PHP (wp eval, свой плагин) вызывает их напрямую без проверок.

### Работа по e-mail

- Ключ всего механизма: адрес e-mail. Колбэки получают только адрес. Гости (без аккаунта) покрываются тем, что плагин ищет по e-mail (WooCommerce ищет заказы по `billing_email`, см. §4). H-era: стирание по e-mail не удаляет учётную запись пользователя, это отдельное решение администратора.
- Запрос создаётся как запись типа `user_request`: e-mail хранится в `post_title`, тип действия в `post_name`, статус `request-pending` / `request-confirmed` / `request-completed` (`wp_create_user_request`, `functions.php`). Дубликаты отклоняются (`duplicate_request`).

### Подтверждение

- Через Tools > Export/Erase Personal Data админ создаёт запрос. Если галка «Send confirmation email» стоит, запрос `pending`, субъекту уходит письмо со ссылкой (`wp_send_user_request`), ключ действует `user_request_key_expiration` = 1 день по умолчанию; после клика статус `request-confirmed` (`_wp_privacy_account_request_confirmed`). Просроченные `pending` убирает ежедневная очистка (`_wp_personal_data_cleanup_requests`).
- Если галку снять, `_wp_personal_data_handle_actions` в `privacy-tools.php` (строки 114-117) создаёт запрос сразу со статусом `confirmed`. То есть подтверждение субъектом обходится самим администратором.
- AJAX-обработчики экспорта и стирания сами статус запроса НЕ проверяют (в `ajax-actions.php` нет `request-confirmed`); проверяются только тип запроса, e-mail и nonce. Ограничение «только подтверждённые» держится на интерфейсе и политике. Как именно таблица запросов скрывает кнопки для неподтверждённых, я не проверял (прочитан только `column_status`).

## 2. Побочные эффекты регистрации и вызова

### Только регистрация (`add_filter` и `apply_filters`)

- Регистрация сама по себе данных не читает и не пишет. Вызов `apply_filters( 'wp_privacy_personal_data_exporters', [] )` запускает только функции регистрации и возвращает массив имён и колбэков; колбэки не выполняются (в обработчиках `apply_filters` отдельно от `call_user_func`).
- Оговорка: в фильтр может быть подключён чужой код. Невозможно гарантировать, что сторонний плагин не делает в нём ничего лишнего (HTTP-запрос, запись). Не проверено без PHP.
- Ядро регистрирует свои три экспортёра и один ирайзер в `default-filters.php`: комментарии, медиа, пользователь (приоритет 1) и ирайзер комментариев. WooCommerce добавляет свои на хуке `init` (`register_erasers_exporters`), поэтому читать реестр нужно после `init`.

### Вызов экспортёра

- Чтение колбэков WooCommerce: только `get_user_by`, `wc_get_orders`, запросы к таблицам загрузок и токенов (см. §4). Явных записей в данных нет. Кэши объектов WP/WC наполняются.
- Вызов внешних экспортёров (Mailchimp for WooCommerce, плагины форм, CRM) может быть любым, вплоть до запросов во внешний сервис; не проверено и не проверяемо без запуска конкретных плагинов.
- Через админский поток (не прямой вызов) остаются следы: запись `user_request` с e-mail в БД; временные мета `_export_data_raw`/`_export_data_grouped` с самими персональными данными; ZIP с `export.json` и `index.html` в `wp-content/uploads/wp-personal-data-exports/` (`wp_privacy_exports_dir`); при режиме «отправить e-mail» письмо субъекту со ссылкой на архив (`wp_privacy_send_personal_data_export_email`) и перевод запроса в `completed`. Срок хранения файла 3 дня (`wp_privacy_export_expiration`), удаляет ежедневный cron `wp_privacy_delete_old_export_files`.
- Вывод для пилота: админский поток (и `wp user privacy-request export`, который по CLI-exp создаёт ZIP и помечает запрос завершённым) не read-only. Он создаёт копию персональных данных на диске и запись в БД. Прямой вызов колбэка в PHP избегает этого, но возвращает значения данных в память процесса, а мы хотим только счётчики.

### Почему ирайзер нельзя вызывать «для предпросмотра»

- У ирайзера нет режима dry run: сигнатура `( $email, $page )`, возвращаемые флаги только сообщают, что уже сделано. Предпросмотра в контракте нет (H-era).
- Ирайзеры WooCommerce необратимо меняют данные (исходник 11.3.2):
  - `customer_data_eraser` затирает свойства клиента (billing/shipping и др.) и вызывает `$customer->save()`; при этом без условия по настройке удаляет e-mail из записей использования купонов (`remove_used_by_email_records`). Эта часть работает независимо от опций «Account erasure requests».
  - `order_data_eraser` анонимизирует заказы только если включена `woocommerce_erasure_request_removes_order_data` (по умолчанию `no`), иначе возвращает `items_retained`. Фильтр `woocommerce_privacy_erase_order_personal_data` может переопределить решение любым плагином.
  - `download_data_eraser` удаляет права на загрузку при `woocommerce_erasure_request_removes_download_data` (по умолчанию `no`).
  - `customer_tokens_eraser` в этом разборе не читал; по имени и контракту он удаляет токены оплаты.
- Ядро: ирайзер комментариев анонимизирует комментарии (по контракту, тело функции не читалось).
- Потому ирайзер для пилота не вызывается вообще, включая «только счётчики». Если нужно узнать, что стёрлось бы, это отдельная логика подсчёта, а не вызов ирайзера. Кроме того, прямой вызов в обход цикла ядра не переводит запрос в завершённый и не пишет журнал ядра, то есть создаёт расхождение между состоянием данных и учётом запросов.

## 3. Что можно прочитать локально без запуска экспортёров

- Реестр: `array_keys` и `exporter_friendly_name` результата `apply_filters( 'wp_privacy_personal_data_exporters', [] )` (после `init`). Ожидаемый набор для WooCommerce-магазина: ядро (user, comments, media) плюс четыре WooCommerce (§4). Любая лишняя запись указывает на плагин, хранящий персональные данные (подсказка о неизвестных расширениях). Аналогично реестр ирайзеров, и расхождение «есть экспортёр, нет ирайзера» тоже сигнал.
- Имя на деле метка для отладки и может быть пустой или неточной. Определить плагин надёжнее по `callback` (класс или функция, путь файла через Reflection). Это идея, не проверена.
- Не покрыто: плагины, хранящие персональные данные, но не зарегистрировавшие экспортёр (это нарушение, а не редкость). Реестр только нижняя оценка.
- Дополнительно локально: список установленных и активных плагинов, версия WC, значения опций из §4. Всё это без чтения персональных данных.

## 4. Что регистрирует WooCommerce (11.3.2, `class-wc-privacy.php`)

Экспортёры и ирайзеры с одинаковыми id:

| id                               | Название                            | Страница                     | Поиск                                                                                 |
| -------------------------------- | ----------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------- |
| `woocommerce-customer-data`      | WooCommerce Customer Data           | единственная (`done` = true) | `get_user_by('email')`; данные только если есть аккаунт                               |
| `woocommerce-customer-orders`    | WooCommerce Customer Orders         | по 10 заказов (`limit` 10)   | `wc_get_orders` с `customer` = [e-mail, user ID]; гостевые заказы находятся по e-mail |
| `woocommerce-customer-downloads` | WooCommerce Customer Downloads      | по 10                        | по `user_id`, иначе по e-mail                                                         |
| `woocommerce-customer-tokens`    | WooCommerce Customer Payment Tokens | по 10                        | по пользователю; без аккаунта пусто                                                   |

Настройки (WooCommerce > Settings > Accounts & Privacy, `class-wc-settings-accounts.php`):

- `woocommerce_erasure_request_removes_order_data`, `woocommerce_erasure_request_removes_download_data` (по умолчанию `no`).
- «Allow personal data to be removed in bulk from orders» (массовая очистка заказов из списка; id опции не выписывал).
- Хранение: `woocommerce_trash_pending_orders`, `woocommerce_trash_failed_orders`, `woocommerce_trash_cancelled_orders`, `woocommerce_anonymize_refunded_orders`, `woocommerce_anonymize_completed_orders`, `woocommerce_delete_inactive_accounts`. Пустое значение: хранить бессрочно (текст настройки). Ежедневный cron `woocommerce_cleanup_personal_data` ставит эти задачи в фоновую очередь (`queue_cleanup_personal_data`). Следствие для пилота: счётчики могут занижаться, если сроки заданы и заказы уже анонимизированы; значения опций стоит сообщать вместе со счётчиками.
- Фильтры вмешательства: `woocommerce_privacy_erase_order_personal_data`, `woocommerce_privacy_erase_download_personal_data`, `woocommerce_privacy_erase_customer_personal_data_props`.

## 5. WP-CLI

- Ядро WP-CLI (список команд, CLI-list) не содержит команд privacy/gdpr на верхнем уровне; на странице скрыта 1 команда, имя не видно. Есть группа `wp user privacy-request` (create, list, export, erase, delete; по пересказу поиска). `export` (CLI-exp): запускает все экспортёры по e-mail запроса, пишет ZIP в `uploads/wp-personal-data-exports/`, помечает запрос завершённым. Требует существующего ID запроса. `delete` по пересказу пока только в nightly. `create` может создать запрос в статусе `confirmed` (по пересказу поиска).
- Вывод: CLI даёт то же, что админ (запись, ZIP), а не «лёгкий read-only». Для пилота полезен `wp eval-file` / собственная команда `wp stonekeep ...` (WP-CLI позволяет регистрировать команды; здесь это знание общее, страницу про `WP_CLI::add_command` не открывал).

## 6. Удаление и uninstall (H-unin; WC-src `uninstall.php`)

Для любого нашего плагина (вариант A):

- Деактивация и удаление разные события. Чистка данных только в `uninstall.php` (проверка `defined('WP_UNINSTALL_PLUGIN')`) или `register_uninstall_hook`.
- Что надо убрать: опции (`delete_option`, в multisite `delete_site_option`; обход всех блогов тяжёл, H-unin), транзиенты, свои таблицы (лучше не создавать), файлы в uploads (лучше не писать вообще), cron-события (`wp_clear_scheduled_hook`; лучше не создавать cron). Если плагин только читает и печатает JSON в stdout, чистить почти нечего: хорошая причина так и проектировать.
- Контрольный пример: `uninstall.php` WooCommerce снимает свои cron-хуки (в т.ч. `woocommerce_cleanup_personal_data`), а удаление таблиц, ролей и страниц делает только при константе `WC_REMOVE_ALL_DATA === true`. То есть по умолчанию удаление WooCommerce данные магазина не стирает.
- Не удаляйте через uninstall нашего плагина данные ядра/WC.

## 7. Сравнение вариантов

### A. Тонкий локальный WP-плагин (счётчики по группам, без значений)

- Доступ: код выполняется в процессе WP, уровень доступа задаёт входной канал. Рекомендую только WP-CLI-команду (или страницу админа с `manage_options`), без HTTP-эндпоинта; нет сетевой поверхности, права ядра проверяются.
- Что видит: всё, включая реестр экспортёров (§3), опции хранения, версии. Счётчики считать собственными запросами (`wc_get_orders` с `return=ids`, `paginate=true`) без вызова экспортёров/ирайзеров. Вывод: идентификаторы групп и числа.
- Гостевые заказы: покрываются запросом по `billing_email` (так же, как в `order_data_exporter`).
- Установка в 20 магазинов: ставить один раз на магазин (mu-plugin через деплой или `wp plugin install` скриптом), обновлять отдельно; есть риск расхождения версий. Требуется доступ агентства к файлам/WP-CLI, что у агентства обычно есть (допущение).
- Поверхность атаки: новый PHP-код на каждом продакшене. Минимизируется отсутствием эндпоинтов и записи, но ошибка в коде работает с правами WP.
- Обновления: на нас, 20 копий. Совместимость с версиями WC/PHP проверяется нами.

### B. Внешний коннектор через WooCommerce REST API (ключ read)

- Доступ: ключ привязан к пользователю WP и даёт права `read` на ВСЕ ресурсы REST WooCommerce (`check_permissions` в `class-wc-rest-authentication.php`: read / write / read_write; гранулярности по ресурсам нет). Коннектор технически может скачать все заказы и клиентов со значениями; ограничение «только счётчики» держится на нашем клиенте, а не на ключе. Это прямо противоречит «без массового экспорта» как гарантии, хотя бы как возможность при утечке ключа.
- Счётчики: заголовки `X-WP-Total` и `X-WP-TotalPages` (WC-REST), и `_fields=id` стандартного REST WP уменьшает тело (параметр WP REST, на WC-эндпоинтах не проверен).
- Гостевые заказы: фильтр `customer` в orders v2 это числовой ID (`prepare_objects_query`), гость (ID 0) по e-mail ищется лишь через `search` (`wc_order_search`: нечёткий поиск по многим полям; точность не проверена). Эндпоинт customers отдаёт зарегистрированных клиентов (WP-пользователи с ролью, `role` в схеме); гостей нет (по структуре, не запускал).
- Что не видно: реестр экспортёров, чужие плагины, опции хранения (только если открыты в других эндпоинтах, не проверял). Слепое пятно по расширениям, а именно это и нужно.
- Установка в 20 магазинов: код не ставится, но в каждом магазине создаётся ключ вручную в админке, а 20 секретов надо хранить и ротировать. Требуется HTTPS (Basic) или OAuth1 для HTTP (WC-REST). На каждый запрос ядро обновляет `last_access` ключа в БД (`update_last_access`): мелкая запись.
- Поверхность атаки: нет нашего кода на магазине, но есть сетевой секрет с чтением всех ПДн; REST публично доступен и без нас.
- Обновления: контракт REST v3 стабилен, но поведение эндпоинтов и HPOS у разных версий WC различается (в коде есть ветка `OrderUtil::custom_orders_table_usage_is_enabled()`).

### Рекомендация для read-only пилота без массового экспорта

Вариант A в минимальной форме: одна WP-CLI-команда, которая печатает JSON с идентификаторами групп и числами плюс реестр экспортёров/ирайзеров и значения опций хранения; без HTTP-эндпоинта, без записи в БД и файлы, без cron, без вызова экспортёров/ирайзеров. Причины: (1) ограничение «только счётчики» обеспечивается самим кодом, а не доверием к клиенту; (2) только A видит реестр экспортёров, то есть неизвестные расширения; (3) не создаёт долгоживущий секрет с правом чтения всех ПДн на 20 сайтах; (4) uninstall тривиален.

Что опровергнет рекомендацию:

- Агентство/хостинг не разрешает ставить код в продакшен (политика, managed-хостинг) или требует аудит каждой версии: тогда B (или ручной отчёт по §3 из админки) практичнее.
- PHP-тест покажет, что `apply_filters` реестра в типичных магазинах запускает побочные эффекты сторонних плагинов (HTTP-запросы, запись).
- Подсчёт `wc_get_orders` по e-mail окажется слишком медленным на больших магазинах (HPOS vs posts), а REST по заголовку быстрее.
- Окажется, что ключ REST можно жёстко ограничить (отдельный плагин, фильтр полей) или что клиенту нужны только публичные счётчики без реестра: тогда довод про «слепое пятно» и широкий ключ слабеет.
- Выяснится, что в большинстве магазинов реестр экспортёров совпадает с базовым набором (расширений нет): ценность A над B падает.

## 8. Не проверено без PHP (и без живого WordPress)

- Ни один код не запущен: вызовы `apply_filters`, `wc_get_orders`, CLI-команды, REST-запросы.
- Поведение на реальных магазинах: сторонние экспортёры/ирайзеры, побочные эффекты, производительность, HPOS против posts-хранилища.
- Тела `customer_tokens_eraser`, ирайзера комментариев, `wp_user_personal_data_exporter`; ограничения кнопок в таблице запросов; список `wp user privacy-request` по первоисточнику (кроме `export`); `WP_CLI::add_command`; точность `search` по e-mail в orders REST; поведение `_fields` на WC-эндпоинтах; WC `customers` на гостях; права роли shop_manager.
- Исходники ядра взяты из master (7.3-alpha), а не из последнего стабильного релиза; номер стабильной версии я не проверял. Права и ключи AJAX-обработчиков действуют с 4.9.6 по документации, но детали могли измениться.
- Юридические выводы (законность стирания, сроки хранения) не делались: решение за ответственным лицом.
