/**
 * Which undeclared columns point to which table. The names are those of WordPress 7.2 with WooCommerce
 * 11.3.2 and of PrestaShop 8.2.9: neither has a single foreign key.
 */
import { describe, expect, it } from 'vitest';
import type { Catalog } from '../src/engine/catalog.js';
import { parseConnectorConfig } from '../src/engine/config.js';
import { pointers } from '../src/engine/links.js';

/** `table: 'key other other:text'`; the first column is the primary key, all are numbers unless named. */
function links(tables: Record<string, string>, person: string): string[] {
  const catalog: Catalog = {
    schema: 'public',
    foreignKeys: [],
    tables: new Map(
      Object.entries(tables).map(([name, columns]) => {
        const list = columns.split(' ').map((c) => c.split(':'));
        return [
          name,
          {
            name,
            primaryKey: [list[0]?.[0] ?? ''],
            columns: list.map(([column = '', type = 'int8']) => ({
              name: column,
              dataType: type,
              udtName: type,
              nullable: true,
              maxLength: null,
              identity: null,
              generated: false,
            })),
          },
        ];
      }),
    ),
  };
  const { config } = parseConnectorConfig(
    `version: 1\nconnector: postgres\nsubject: { table: ${person}, key: ${catalog.tables.get(person)?.primaryKey[0] ?? ''} }\n`,
  );
  return pointers(catalog, config)
    .map((p) => `${p.table}.${p.column} -> ${p.refTable}`)
    .sort();
}

describe('one word in singular and plural', () => {
  it.each([
    ['adres', 'adresy'],
    ['wpis', 'wpisy'],
    ['opis', 'opisy'],
    ['zapis', 'zapisy'],
    ['address', 'addresses'],
    ['process', 'processes'],
    ['status', 'statuses'],
    ['kasa', 'kasy'],
    ['klasa', 'klasy'],
    ['watek', 'watki'],
    ['przesylka', 'przesylki'],
    ['zamowienie', 'zamowienia'],
    ['category', 'categories'],
    ['lease', 'leases'],
    ['box', 'boxes'],
  ])('%s_id leads to %s', (one, many) => {
    expect(links({ klienci: 'id', [many]: 'id', sprawy: `id ${one}_id` }, 'klienci')).toEqual([
      `sprawy.${one}_id -> ${many}`,
    ]);
  });

  it.each([
    ['kasa', 'kosy'],
    ['adres', 'adaptery'],
    ['bus', 'buty'],
  ])('%s_id does not lead to %s', (one, other) => {
    expect(links({ klienci: 'id', [other]: 'id', sprawy: `id ${one}_id` }, 'klienci')).toEqual([]);
  });
});

describe('WooCommerce', () => {
  it('finds the tables behind the prefixes', () => {
    expect(
      links(
        {
          wp_users: 'ID user_email:text',
          wp_posts: 'ID post_author post_parent post_title:text menu_order',
          wp_postmeta: 'meta_id post_id meta_key:text',
          wp_comments: 'comment_ID comment_post_ID comment_parent comment_karma',
          wp_commentmeta: 'meta_id comment_id',
          wp_wc_orders: 'id parent_order_id total_amount:numeric',
          wp_wc_orders_meta: 'id order_id',
          wp_woocommerce_order_items: 'order_item_id order_id order_item_name:text',
          wp_woocommerce_order_itemmeta: 'meta_id order_item_id',
          wp_woocommerce_payment_tokens: 'token_id gateway_id:text',
          wp_woocommerce_payment_tokenmeta: 'meta_id payment_token_id',
        },
        'wp_users',
      ),
    ).toEqual([
      'wp_commentmeta.comment_id -> wp_comments',
      'wp_comments.comment_parent -> wp_comments',
      'wp_comments.comment_post_ID -> wp_posts',
      'wp_postmeta.post_id -> wp_posts',
      'wp_posts.post_parent -> wp_posts',
      'wp_wc_orders.parent_order_id -> wp_wc_orders',
      'wp_wc_orders_meta.order_id -> wp_wc_orders',
      'wp_woocommerce_order_itemmeta.order_item_id -> wp_woocommerce_order_items',
      'wp_woocommerce_order_items.order_id -> wp_wc_orders',
      'wp_woocommerce_payment_tokenmeta.payment_token_id -> wp_woocommerce_payment_tokens',
    ]);
  });
});

describe('PrestaShop', () => {
  const SHOP = {
    ps_customer: 'id_customer email:text',
    ps_address: 'id_address id_customer',
    ps_cart: 'id_cart id_customer id_guest id_address_delivery id_address_invoice id_shop id_lang',
    ps_guest: 'id_guest id_customer',
    ps_orders: 'id_order id_cart id_address_delivery current_state',
    ps_order_detail: 'id_order_detail id_order',
    ps_order_detail_tax: 'id_order_detail_tax id_order_detail',
    ps_order_history: 'id_order_history id_order id_order_state',
    ps_order_state: 'id_order_state',
    ps_order_message: 'id_order_message',
    ps_cart_rule: 'id_cart_rule',
    ps_cart_cart_rule: 'id_cart_cart_rule id_cart id_cart_rule',
    ps_message: 'id_message id_cart id_order',
    ps_message_readed: 'id_message_readed id_message',
    ps_employee: 'id_employee id_last_order id_last_customer_message',
  };
  const found = links(SHOP, 'ps_customer');

  it('reads the word first, with a role behind it', () => {
    for (const link of [
      'ps_cart.id_guest -> ps_guest',
      'ps_cart.id_address_delivery -> ps_address',
      'ps_cart.id_address_invoice -> ps_address',
      'ps_orders.id_cart -> ps_cart',
      'ps_order_detail.id_order -> ps_orders',
      'ps_order_detail_tax.id_order_detail -> ps_order_detail',
      'ps_message_readed.id_message -> ps_message',
    ])
      expect(found).toContain(link);
  });

  it('is not caught by names that only begin like a link, nor by "seen up to here"', () => {
    const to = (column: string): string[] =>
      found.filter((l) => l.includes(`.${column} `)).map((l) => l.split(' -> ')[1] ?? '');
    expect(to('id_order_state')).toEqual(['ps_order_state']);
    expect(to('id_cart_rule')).toEqual(['ps_cart_rule']);
    for (const column of ['id_last_order', 'id_last_customer_message', 'id_shop', 'id_lang'])
      expect([column, to(column)]).toEqual([column, []]);
  });

  it('a word in front says which one, a table of guests makes guest_id a key', () => {
    const shop = {
      klienci: 'id imie:text',
      zamowienia: 'id klient_id',
      goscie: 'id',
      guests: 'id',
      zwroty: 'id powiazane_zamowienie_id guest_id autor_id',
    };
    expect(links(shop, 'klienci')).toEqual([
      'zwroty.guest_id -> guests',
      'zwroty.powiazane_zamowienie_id -> zamowienia',
    ]);
  });

  it('a state without a table of its own is no order', () => {
    const rest = Object.fromEntries(Object.entries(SHOP).filter(([t]) => t !== 'ps_order_state'));
    expect(links(rest, 'ps_customer').filter((l) => l.includes('id_order_state'))).toEqual([]);
  });
});
