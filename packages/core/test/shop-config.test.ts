/** The connector config made from the tables of a shop. No server: `tools/shop-proof` has real ones. */
import { describe, expect, it } from 'vitest';
import { parseConnectorConfig, shopConfig, shopOf, type Catalog } from '../src/engine/index.js';
import { WHOSE, namesPerson, namesSomebody } from '../src/engine/key-names.js';
import { impliedKeys } from '../src/engine/links.js';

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

  it('settles the tables of PrestaShop without a customer, each with its reason, and no other', () => {
    const shop = shopConfig(
      catalog({
        ps_customer: ['id_customer', 'id_shop_group', 'secure_key', 'email'],
        ps_customer_thread: ['id_customer_thread', 'id_customer', 'id_contact'],
        ps_contact: ['id_contact', 'email', 'customer_service', 'position'],
        ps_currency: ['id_currency', 'precision'],
        // A saved filter can hold the name of a customer, and an employee can be one.
        ps_admin_filter: ['id', 'employee', 'filter'],
        ps_request_sql: ['id_request_sql', 'name', 'sql'],
        ps_employee: ['id_employee', 'email'],
        ps_mail: ['id_mail', 'recipient'],
      }),
    );
    const { config } = parseConnectorConfig(shop?.yaml ?? '');
    expect(
      Object.entries(config.unrelatedTables).map(([t, x]) => [t, x.reason, x.columns.length]),
    ).toEqual([
      ['ps_contact', expect.stringContaining('działy sklepu'), 4],
      ['ps_currency', 'waluty sklepu', 2],
    ]);
    expect([...(shop?.extensions ?? [])].sort()).toEqual([
      ...['admin_filter', 'employee', 'mail', 'request_sql'],
    ]);
  });
});

describe('a word for people that is also the name of a table', () => {
  const { config } = parseConnectorConfig(
    'version: 1\nconnector: postgres\nsubject: { table: uczestnicy, key: id }\n',
  );
  const leadsTo = (table: string, column: string): string[] =>
    impliedKeys(
      catalog({ uczestnicy: ['id'], [table]: ['id', 'uczestnik_nr'], wpisy: ['id', column] }),
      config,
    )
      .filter((k) => k.table === 'wpisy' && k.columns[0] === column)
      .map((k) => k.refTable);
  // Every word of the list, so a new one is in this test without anybody thinking of it. With `konta` in the
  // list and no such rule, the answer "this is hers" did not count for a row that led to her own account.
  it.each([...WHOSE].flatMap((w) => [`${w}_id`, `id_${w}`].map((column) => [column, w])))(
    '%s leads to a table called %s',
    (column, table) => {
      expect(namesSomebody(column, 'uczestnicy')).toBe(true);
      expect(leadsTo(table, column)).toEqual([table]);
      expect(leadsTo('towary', column)).toEqual([]);
    },
  );
});

describe('a key that begins with "id"', () => {
  it.each(['id_customer', 'id_klienta', 'id_klient', 'klienta_id', 'id_uzytkownika', 'id_osoby'])(
    '%s is looked at',
    (column) => {
      expect(namesSomebody(column, 'klienci')).toBe(true);
    },
  );
  it('but never decides by itself whose a row is', () => {
    expect(namesPerson('id_klienta', 'klienci')).toBe(false);
  });
  it.each([
    'id_guest',
    'id_contact',
    'id_order',
    'id_product',
    'id_zamowienia',
    'id',
    'identyfikator',
    'id_shop',
  ])('%s is not a person', (column) => {
    expect(namesSomebody(column, 'klienci')).toBe(false);
  });
});
