import { describe, expect, it } from 'vitest';
import { connector, DRIVERS, newFile, shopSql } from './sqlite-harness.js';

describe.each(DRIVERS)('SQLite engine on %s: the shop', (driver) => {
  it('discover() maps the schema, relations and PII columns', async () => {
    const d = await connector(newFile(shopSql()), driver).discover();
    const role = Object.fromEntries(d.tables.map((t) => [t.name, t.role]));
    expect(role).toMatchObject({
      users: 'subject',
      addresses: 'subject-data',
      orders: 'subject-data',
      order_items: 'subject-data',
      login_events: 'subject-data',
      support_tickets: 'subject-data',
      invoices: 'retained',
      products: 'unrelated',
    });
  });

  it('plans a deletion without changing the file', async () => {
    const r = await connector(newFile(shopSql()), driver).delete('1', 'delete');
    expect(r.dryRun).toBe(true);
    const rows = Object.fromEntries(r.steps.map((s) => [`${s.action}:${s.table}`, s.rows]));
    expect(rows).toMatchObject({
      'retain:invoices': 1,
      'detach:users': 1,
      'delete:order_items': 3,
      'delete:orders': 2,
      'delete:addresses': 1,
      'delete:login_events': 2,
      'delete:support_tickets': 2,
      'delete:users': 1,
    });
  });

  it('a receipt loses its card only where the card goes: the plan says how many of them', async () => {
    const file = newFile(`CREATE TABLE klienci (id INTEGER PRIMARY KEY, email TEXT);
      INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');
      CREATE TABLE karty (nr INTEGER PRIMARY KEY, klient_id INTEGER NOT NULL REFERENCES klienci (id), drugi_klient_id INTEGER REFERENCES klienci (id));
      INSERT INTO karty VALUES (1, 1, NULL), (2, 1, 2);
      CREATE TABLE paragony (id INTEGER PRIMARY KEY, nr_karty INTEGER REFERENCES karty (nr));
      INSERT INTO paragony VALUES (1, 1), (2, 1), (3, 1), (4, 2), (5, 2);`);
    const yaml = `version: 1
connector: sqlite
subject: { table: klienci, key: id }
tables:
  karty: { sharedRows: { action: keep, reason: 'i męża' } }
  paragony: { retain: { reason: 'Podatki' } }
`;
    const r = await connector(file, driver, { yaml, rulesOnly: true }).delete('1', 'delete');
    expect(r.steps).toContainEqual(
      expect.objectContaining({ table: 'paragony', rows: 5, changed: 3, columns: ['nr_karty'] }),
    );
  });
});
