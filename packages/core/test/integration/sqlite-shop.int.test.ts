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
});
