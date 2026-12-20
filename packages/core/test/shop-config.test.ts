/** The connector config made from the tables of a shop. No server: `tools/shop-proof` has real ones. */
import { describe, expect, it } from 'vitest';
import { parseConnectorConfig, shopConfig, shopOf, type Catalog } from '../src/engine/index.js';
import { namesPerson, namesSomebody } from '../src/engine/key-names.js';

const catalog = (tables: Record<string, string[]>): Catalog => ({
  schema: 'sklep',
  foreignKeys: [],
  tables: new Map(
    Object.entries(tables).map(([name, columns]) => [
      name,
      {
        name,
        primaryKey: [columns[0] ?? ''],
        columns: columns.map((c) => ({
          ...{ name: c, dataType: 'int', udtName: 'int4', nullable: false },
          ...{ maxLength: null, identity: null, generated: false },
        })),
      },
    ]),
  ),
});
const WP = {
  sklep7_users: ['ID', 'user_login', 'user_pass', 'user_email', 'user_activation_key'],
  sklep7_usermeta: ['umeta_id', 'user_id', 'meta_key', 'meta_value'],
  sklep7_wc_orders: ['id', 'customer_id', 'billing_email'],
  sklep7_wc_order_addresses: ['id', 'order_id', 'email'],
  sklep7_paczki_kurier: ['id', 'order_id', 'telefon'],
};

describe('a connector config for a shop', () => {
  it('finds the platform and the prefix by the columns, not by the name', () => {
    expect(shopOf(catalog(WP))).toEqual({ platform: 'woocommerce', prefix: 'sklep7_' });
    expect(
      shopOf(catalog({ customer: ['id_customer', 'id_shop_group', 'secure_key', 'email'] })),
    ).toEqual({ platform: 'prestashop', prefix: '' });
    expect(shopOf(catalog({ users: ['id', 'email'], customer: ['id', 'email'] }))).toBeUndefined();
    expect(shopConfig(catalog({ users: ['id', 'email'] }))).toBeUndefined();
  });

  it('names only what is there, keeps orders, and lists the tables of extensions', () => {
    const shop = shopConfig(catalog(WP));
    const { config } = parseConnectorConfig(shop?.yaml ?? '');
    expect(config.subject).toEqual({ table: 'sklep7_users', key: 'ID' });
    expect(Object.keys(config.tables).sort()).toEqual([
      'sklep7_usermeta',
      'sklep7_wc_order_addresses',
      'sklep7_wc_orders',
    ]);
    expect(config.tables.sklep7_wc_orders?.retain?.reason).toContain('DO UZUPEŁNIENIA');
    expect(shop?.extensions).toEqual(['paczki_kurier']);
  });
});

describe('a key that begins with "id"', () => {
  it.each([
    'id_customer',
    'id_klienta',
    'id_klient',
    'klienta_id',
    'id_uzytkownika',
    'id_osoby',
    'id_employee',
    'id_guest',
  ])('%s is looked at', (column) => {
    expect(namesSomebody(column, 'klienci')).toBe(true);
  });
  it('but never decides by itself whose a row is', () => {
    expect(namesPerson('id_klienta', 'klienci')).toBe(false);
  });
  it.each(['id_order', 'id_product', 'id_zamowienia', 'id', 'identyfikator', 'id_shop'])(
    '%s is not a person',
    (column) => {
      expect(namesSomebody(column, 'klienci')).toBe(false);
    },
  );
});
