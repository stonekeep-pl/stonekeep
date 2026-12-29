/**
 * The databases of WooCommerce and PrestaShop. Neither declares a single foreign key, so the engine
 * would only see columns with telling names. The relations below were read from the code of the
 * versions in `SHOP_VERSIONS` and checked against real installations (`tools/shop-proof`).
 */
import type { Catalog } from './catalog.js';
import { exactly } from './dialect.js';
import { qt } from './sql.js';

export interface Shop {
  platform: 'woocommerce' | 'prestashop';
  /** What the owner chose at the installation, e.g. `wp_`. */
  prefix: string;
}
export interface ShopConfig extends Shop {
  yaml: string;
  /** Tables this config says nothing about, without the prefix. */
  extensions: string[];
}

/** [table, column, parent table, parent column]; the first column leads to the person. */
type Link = readonly [table: string, column: string, parent: string, parentColumn: string];

const WOO: readonly Link[] = [
  ['usermeta', 'user_id', 'users', 'ID'],
  ['comments', 'user_id', 'users', 'ID'],
  ['commentmeta', 'comment_id', 'comments', 'comment_ID'],
  ['wc_orders', 'customer_id', 'users', 'ID'],
  ['wc_orders_meta', 'order_id', 'wc_orders', 'id'],
  ['wc_order_addresses', 'order_id', 'wc_orders', 'id'],
  ['wc_order_operational_data', 'order_id', 'wc_orders', 'id'],
  ['woocommerce_order_items', 'order_id', 'wc_orders', 'id'],
  ['woocommerce_order_itemmeta', 'order_item_id', 'woocommerce_order_items', 'order_item_id'],
  ['wc_customer_lookup', 'user_id', 'users', 'ID'],
  ['wc_order_stats', 'customer_id', 'wc_customer_lookup', 'customer_id'],
  ['woocommerce_payment_tokens', 'user_id', 'users', 'ID'],
  ['woocommerce_payment_tokenmeta', 'payment_token_id', 'woocommerce_payment_tokens', 'token_id'],
  ['woocommerce_downloadable_product_permissions', 'user_id', 'users', 'ID'],
  ['wc_download_log', 'user_id', 'users', 'ID'],
  ['woocommerce_api_keys', 'user_id', 'users', 'ID'],
];
const PRESTA: readonly Link[] = [
  ['address', 'id_customer', 'customer', 'id_customer'],
  ['cart', 'id_customer', 'customer', 'id_customer'],
  ['cart_product', 'id_cart', 'cart', 'id_cart'],
  ['customization', 'id_cart', 'cart', 'id_cart'],
  ['customized_data', 'id_customization', 'customization', 'id_customization'],
  ['cart_rule', 'id_customer', 'customer', 'id_customer'],
  ['customer_group', 'id_customer', 'customer', 'id_customer'],
  ['customer_session', 'id_customer', 'customer', 'id_customer'],
  ['customer_thread', 'id_customer', 'customer', 'id_customer'],
  ['customer_message', 'id_customer_thread', 'customer_thread', 'id_customer_thread'],
  ['guest', 'id_customer', 'customer', 'id_customer'],
  ['connections', 'id_guest', 'guest', 'id_guest'],
  ['connections_page', 'id_connections', 'connections', 'id_connections'],
  ['connections_source', 'id_connections', 'connections', 'id_connections'],
  ['message', 'id_customer', 'customer', 'id_customer'],
  ['message_readed', 'id_message', 'message', 'id_message'],
  ['orders', 'id_customer', 'customer', 'id_customer'],
  ['order_detail', 'id_order', 'orders', 'id_order'],
  ['order_detail_tax', 'id_order_detail', 'order_detail', 'id_order_detail'],
  ['order_history', 'id_order', 'orders', 'id_order'],
  ['order_carrier', 'id_order', 'orders', 'id_order'],
  ['order_cart_rule', 'id_order', 'orders', 'id_order'],
  ['order_invoice', 'id_order', 'orders', 'id_order'],
  ['order_invoice_tax', 'id_order_invoice', 'order_invoice', 'id_order_invoice'],
  ['order_return', 'id_customer', 'customer', 'id_customer'],
  ['order_return_detail', 'id_order_return', 'order_return', 'id_order_return'],
  ['order_slip', 'id_customer', 'customer', 'id_customer'],
  ['order_slip_detail', 'id_order_slip', 'order_slip', 'id_order_slip'],
  ['specific_price', 'id_customer', 'customer', 'id_customer'],
  // modules that come with the shop
  ['wishlist', 'id_customer', 'customer', 'id_customer'],
  ['wishlist_product', 'id_wishlist', 'wishlist', 'id_wishlist'],
  ['product_comment', 'id_customer', 'customer', 'id_customer'],
  ['mailalert_customer_oos', 'id_customer', 'customer', 'id_customer'],
  ['psgdpr_log', 'id_customer', 'customer', 'id_customer'],
];

/**
 * Dictionaries of PrestaShop 8.2.9: names of taxes, countries, products and pages. Looked through in a
 * real installation, by exact name, so a table of an extension is never taken for one of them. What may
 * hold people (`log`, `mail`, `order_payment`, `employee`, `store`) is not here on purpose, and neither are
 * `admin_filter` and `request_sql`: a filter or a question somebody saved can have the name of a customer.
 */
const DICTIONARIES = new Set(
  (
    'attachment_lang attribute_group_lang attribute_lang authorized_application carrier carrier_tax_rules_group_shop ' +
    'cart_rule_lang category_lang cms_category_lang cms_role_lang configuration_kpi contact_lang country country_lang currency_lang ' +
    'customization_field_lang feature_flag feature_lang gender_lang group_lang hook hook_alias lang layered_filter link_block_lang ' +
    'module operating_system order_message_lang order_return_state_lang order_state_lang product product_comment_criterion_lang ' +
    'product_country_tax product_lang product_shop profile_lang quick_access_lang risk_lang smarty_cache specific_price_rule ' +
    'stock_mvt_reason_lang supply_order_detail supply_order_state supply_order_state_lang tab_lang tax tax_lang tax_rule ' +
    'tax_rules_group tax_rules_group_shop timezone web_browser zone'
  ).split(' '),
);

const tableNames = (catalog: Catalog): string[] => [...catalog.tables.keys()];
/** Tables of PrestaShop 8.2.9 that look like people and hold no customer, each with its reason for the config. */
const NO_CUSTOMER: Readonly<Record<string, string>> = {
  contact: 'działy sklepu, do których piszą klienci, i adresy tych działów',
  currency: 'waluty sklepu',
  specific_price_rule_condition: 'warunki promocji, np. kategoria albo producent',
  webservice_account: 'klucze programów, które łączą się ze sklepem',
};

const has = (catalog: Catalog, table: string, ...columns: string[]): boolean =>
  columns.every((c) => catalog.tables.get(table)?.columns.some((x) => x.name === c));

const reasonOf = (table: string): string | undefined =>
  DICTIONARIES.has(table) ? 'słownik PrestaShop' : NO_CUSTOMER[table];

export function shopOf(catalog: Catalog): Shop | undefined {
  for (const t of tableNames(catalog)) {
    if (t.endsWith('users') && has(catalog, t, 'user_login', 'user_pass', 'user_activation_key'))
      return { platform: 'woocommerce', prefix: t.slice(0, -'users'.length) };
    if (t.endsWith('customer') && has(catalog, t, 'id_customer', 'id_shop_group', 'secure_key'))
      return { platform: 'prestashop', prefix: t.slice(0, -'customer'.length) };
  }
  return undefined;
}

/** One account or guest of a shop. Numbers only: never the address or a name. */
export interface ShopPerson {
  /** The key for `--subject`. */
  id: string;
  guest: boolean;
  /** PrestaShop: the shop of a multistore. */
  shop?: string;
  orders: number;
}

/**
 * Everybody with this address, `$1`, in letters as they are typed or not. One address can have an
 * account, guests and accounts of other shops, and each is a person of its own for the shop.
 */
export function peopleSql({ platform, prefix }: Shop, catalog: Catalog): string {
  const { schema } = catalog;
  const t = (name: string): string => qt(schema, prefix + name);
  const same = (column: string): string =>
    `${exactly(`LOWER(TRIM(${column}))`)} = ${exactly('LOWER(TRIM($1))')}`;
  if (platform === 'prestashop')
    return `SELECT c.id_customer AS id, c.is_guest AS guest, c.id_shop AS shop, (SELECT count(*) FROM ${t('orders')} o WHERE o.id_customer = c.id_customer) AS orders
      FROM ${t('customer')} c WHERE ${same('c.email')} ORDER BY c.id_customer`;
  const hpos = has(catalog, `${prefix}wc_orders`, 'customer_id', 'billing_email');
  return `SELECT u.ID AS id, 0 AS guest, NULL AS shop, ${hpos ? `(SELECT count(*) FROM ${t('wc_orders')} o WHERE o.customer_id = u.ID AND o.type = 'shop_order')` : '0'} AS orders
    FROM ${t('users')} u WHERE ${same('u.user_email')} OR EXISTS (SELECT 1 FROM ${t('usermeta')} m WHERE m.user_id = u.ID AND m.meta_key = 'billing_email' AND ${same('m.meta_value')})${
      hpos
        ? ` UNION ALL SELECT 0, 1, NULL, count(*) FROM ${t('wc_orders')} g WHERE g.customer_id = 0 AND g.type = 'shop_order' AND ${same('g.billing_email')} HAVING count(*) > 0`
        : ''
    } ORDER BY 1`;
}

/** Records of sales. What becomes of them is a decision of the shop, so nothing here deletes them. */
const SALES = {
  woocommerce: ['wc_orders'],
  prestashop: ['orders', 'order_slip', 'order_return'],
} as const;

export function shopConfig(catalog: Catalog): ShopConfig | undefined {
  const shop = shopOf(catalog);
  if (!shop) return undefined;
  const { platform, prefix } = shop;
  const links = (platform === 'woocommerce' ? WOO : PRESTA).filter(
    ([table, column, parent, parentColumn]) =>
      has(catalog, prefix + table, column) && has(catalog, prefix + parent, parentColumn),
  );
  const lines = [
    '# Zrobione przez Stonekeep z tabel tego sklepu. Sprawdź przed użyciem.',
    '# Ten plik służy do podglądu i kopii danych. Zapis do bazy sklepu jest zablokowany.',
    'version: 1',
    'connector: mysql',
    platform === 'woocommerce'
      ? `subject: { table: ${prefix}users, key: ID }`
      : `subject: { table: ${prefix}customer, key: id_customer }`,
    'tables:',
    ...links.flatMap(([table, column, parent, parentColumn]) => [
      `  ${prefix}${table}:`,
      `    foreignKeys: [{ column: ${column}, references: ${prefix}${parent}.${parentColumn} }]`,
      `    owner: [${column}]`,
      ...((SALES[platform] as readonly string[]).includes(table)
        ? ["    retain: { reason: 'DO UZUPEŁNIENIA: podstawa i okres przechowywania zamówień' }"]
        : []),
    ]),
  ];
  const settled = [...catalog.tables.values()].filter(
    ({ name }) =>
      platform === 'prestashop' &&
      name.startsWith(prefix) &&
      reasonOf(name.slice(prefix.length)) !== undefined,
  );
  if (settled.length > 0)
    lines.push(
      '# Słowniki sklepu bez danych klientów. Gdy tabela dostanie nowe kolumny, program znowu o nią zapyta.',
      'unrelatedTables:',
      ...settled.map(
        ({ name, columns }) =>
          `  ${name}: { reason: '${reasonOf(name.slice(prefix.length)) ?? ''}', columns: [${columns.map((c) => c.name).join(', ')}] }`,
      ),
    );
  const own = new Set((platform === 'woocommerce' ? WOO : PRESTA).flatMap((l) => [l[0], l[2]]));
  return {
    ...shop,
    yaml: `${lines.join('\n')}\n`,
    extensions: tableNames(catalog)
      .filter((t) => t.startsWith(prefix))
      .map((t) => t.slice(prefix.length))
      .filter((t) => !own.has(t) && reasonOf(t) === undefined),
  };
}
