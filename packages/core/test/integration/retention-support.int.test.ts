import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  applyConfig,
  introspect,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
} from '../../src/engine/index.js';
import {
  checkEngineSupport,
  type EngineRequirement,
  type EngineSupportCode,
} from '../../src/retention/engine-support.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

/**
 * Every check is compared with what the engine really does on a throw-away PGlite database
 * (synthetic data only). This proves the engine's behaviour, not that of a production database
 * with its own triggers, views or rules.
 */
let harness: PgHarness;
const pii = loadEngineContext(CONNECTOR_YAML).pii;

beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});

const HEAD = `version: 1\nconnector: postgres\nsubject:\n  table: users\n  key: id\n`;

const BASE_DDL = `
CREATE TABLE users (id int PRIMARY KEY, email text, full_name text, nip text);
CREATE TABLE addresses (id int PRIMARY KEY, user_id int REFERENCES users(id), street text);
CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users(id), total int);
CREATE TABLE order_items (id int PRIMARY KEY, order_id int REFERENCES orders(id), sku text);
INSERT INTO users VALUES (1,'a@example.test','Jan Testowy','1234563218'),(2,'b@example.test','Ewa Testowa','5260250274'),(0,'anon','anon','anon');
INSERT INTO addresses VALUES (1,1,'ul. Testowa 1');
INSERT INTO orders VALUES (10,1,100),(20,2,200);
INSERT INTO order_items VALUES (100,10,'sku-1');
`;

interface Scenario {
  url: string;
  support: (req: EngineRequirement) => ReturnType<typeof checkEngineSupport>;
  run: (dryRun: boolean) => Promise<DeleteResult>;
  rows: (table: string, where?: string) => Promise<Record<string, unknown>[]>;
}

async function scenario(ddl: string, yamlTail: string): Promise<Scenario> {
  const url = await harness.newDatabase();
  await sql(url, BASE_DDL);
  await sql(url, ddl);
  const { config } = parseConnectorConfig(HEAD + yamlTail, CONNECTOR_YAML);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const catalog = applyConfig(await introspect(client, 'public'), config);
  await client.end();
  const connector = new PostgresConnector({ config, url, pii });
  return {
    url,
    support: (req) => checkEngineSupport(catalog, config, req),
    run: (dryRun) => connector.delete('1', 'delete', { dryRun }),
    rows: (table, where = 'true') => sql(url, `SELECT * FROM ${table} WHERE ${where} ORDER BY id`),
  };
}

const codes = (r: ReturnType<typeof checkEngineSupport>): string[] =>
  r.problems.map((p) => p.code).sort();
const has = (r: ReturnType<typeof checkEngineSupport>, code: EngineSupportCode): boolean =>
  r.problems.some((p) => p.code === code);

const INVOICES = `
CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id), order_id int REFERENCES orders(id),
  number text, buyer_name text, buyer_nip text, contact text);
INSERT INTO invoices VALUES (1,1,10,'FV/1','Jan Testowy','1234563218','a@example.test'),(2,2,20,'FV/2','Ewa Testowa','5260250274','b@example.test');
`;
const RETAIN_INV = `tables:\n  invoices:\n    retain: { reason: "Art. 74 ustawy o rachunkowości" }\n`;

describe('mandatory_data_in_subject_table', () => {
  const req: EngineRequirement = {
    documents: [
      {
        table: 'invoices',
        dataHeldIn: [{ table: 'users', columns: ['full_name', 'nip'] }],
      },
    ],
  };
  it('positive: buyer data only in users is lost with the user', async () => {
    const s = await scenario(
      `CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id), number text);
       INSERT INTO invoices VALUES (1,1,'FV/1');`,
      RETAIN_INV,
    );
    expect(codes(s.support(req))).toEqual(['mandatory_data_in_subject_table']);
    const dry = await s.run(true);
    expect(dry.steps.find((x) => x.table === 'invoices')).toMatchObject({
      action: 'retain',
      rows: 1,
    });
    await s.run(false);
    expect(await s.rows('users', 'id = 1')).toEqual([]);
    expect(await s.rows('invoices')).toMatchObject([{ number: 'FV/1', user_id: null }]);
  });
  it('negative: the document carries its own copy of the buyer data', async () => {
    const s = await scenario(INVOICES, RETAIN_INV);
    const r = s.support({
      documents: [{ table: 'invoices', mandatoryColumns: ['buyer_name', 'buyer_nip'] }],
    });
    expect(r).toEqual({ supported: true, problems: [] });
    await s.run(false);
    expect(await s.rows('invoices', 'id = 1')).toMatchObject([
      { buyer_name: 'Jan Testowy', buyer_nip: '1234563218', user_id: null, order_id: null },
    ]);
  });
  it('negative: the data holder is itself retained', async () => {
    const s = await scenario(
      `CREATE TABLE invoices (id int PRIMARY KEY, buyer_id int REFERENCES addresses(id), n text);
       INSERT INTO invoices VALUES (1,1,'FV/1');`,
      `tables:\n  addresses:\n    retain: { reason: "x" }\n  invoices:\n    retain: { reason: "x" }\n`,
    );
    const r = s.support({
      documents: [{ table: 'invoices', dataHeldIn: [{ table: 'addresses', columns: ['street'] }] }],
    });
    expect(r.supported).toBe(true);
    await s.run(false);
    expect(await s.rows('addresses')).toMatchObject([{ street: 'ul. Testowa 1', user_id: null }]);
  });
});

describe('mandatory_link_cut', () => {
  const req: EngineRequirement = {
    documents: [{ table: 'invoices', linkedTables: ['orders'], mandatoryColumns: ['number'] }],
  };
  it('positive: invoice -> order link is nulled when the order is deleted', async () => {
    const s = await scenario(INVOICES, RETAIN_INV);
    const r = s.support(req);
    expect(codes(r)).toEqual(['mandatory_link_cut']);
    expect(r.problems[0]).toMatchObject({ table: 'invoices', column: 'order_id' });
    expect(r.problems[0]?.explanation).toMatch(/Dokument/);
    await s.run(false);
    expect(await s.rows('orders', 'id = 10')).toEqual([]);
    expect(await s.rows('invoices', 'id = 1')).toMatchObject([{ order_id: null }]);
  });
  it('negative: the order is retained too, the link survives', async () => {
    const s = await scenario(
      INVOICES,
      RETAIN_INV + `  orders:\n    retain: { reason: "Art. 74 ustawy o rachunkowości" }\n`,
    );
    expect(s.support(req).supported).toBe(true);
    await s.run(false);
    expect(await s.rows('invoices', 'id = 1')).toMatchObject([{ order_id: 10 }]);
    expect(await s.rows('orders', 'id = 10')).toHaveLength(1);
  });
  it('positive: ON DELETE SET NULL on a table the engine does not touch', async () => {
    const s = await scenario(
      `CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id) ON DELETE SET NULL, number text);
       INSERT INTO invoices VALUES (1,1,'FV/1');`,
      `tables:\n  invoices:\n    exclude: true\n`,
    );
    const r = s.support({ documents: [{ table: 'invoices', linkedTables: ['users'] }] });
    expect(codes(r)).toEqual(['mandatory_link_cut']);
    await s.run(false);
    expect(await s.rows('invoices')).toMatchObject([{ user_id: null }]);
  });
  it('positive: composite key, both columns of the link are overwritten', async () => {
    const s = await scenario(
      `CREATE TABLE orders2 (a int, b int, user_id int REFERENCES users(id), PRIMARY KEY (a, b));
       CREATE TABLE invoices (id int PRIMARY KEY, oa int, ob int, number text, FOREIGN KEY (oa, ob) REFERENCES orders2(a, b));
       INSERT INTO orders2 VALUES (1,1,1);
       INSERT INTO invoices VALUES (1,1,1,'FV/1');`,
      RETAIN_INV,
    );
    const r = s.support({ documents: [{ table: 'invoices', linkedTables: ['orders2'] }] });
    expect(r.problems).toMatchObject([{ code: 'mandatory_link_cut', column: 'oa, ob' }]);
    await s.run(false);
    expect(await s.rows('invoices')).toMatchObject([{ oa: null, ob: null }]);
  });
  it('negative: composite key to a retained parent stays linked', async () => {
    const s = await scenario(
      `CREATE TABLE orders2 (a int, b int, user_id int REFERENCES users(id), PRIMARY KEY (a, b));
       CREATE TABLE invoices (id int PRIMARY KEY, oa int, ob int, number text, FOREIGN KEY (oa, ob) REFERENCES orders2(a, b));
       INSERT INTO orders2 VALUES (1,1,1);
       INSERT INTO invoices VALUES (1,1,1,'FV/1');`,
      RETAIN_INV + `  orders2:\n    retain: { reason: "x" }\n`,
    );
    expect(
      s.support({ documents: [{ table: 'invoices', linkedTables: ['orders2'] }] }).supported,
    ).toBe(true);
    await s.run(false);
    expect(await s.rows('invoices')).toMatchObject([{ oa: 1, ob: 1 }]);
  });
  it('shared address table: profile and invoice both point at an address that is deleted', async () => {
    const ddl = `
      CREATE TABLE profiles (id int PRIMARY KEY, user_id int REFERENCES users(id), address_id int REFERENCES addresses(id));
      CREATE TABLE invoices (id int PRIMARY KEY, billing_address_id int REFERENCES addresses(id), number text);
      INSERT INTO profiles VALUES (1,1,1);
      INSERT INTO invoices VALUES (1,1,'FV/1');`;
    const doc: EngineRequirement = {
      documents: [
        {
          table: 'invoices',
          linkedTables: ['addresses'],
          dataHeldIn: [{ table: 'addresses', columns: ['street'] }],
        },
      ],
    };
    const bad = await scenario(ddl, RETAIN_INV);
    expect(codes(bad.support(doc))).toEqual([
      'mandatory_data_in_subject_table',
      'mandatory_link_cut',
    ]);
    await bad.run(false);
    expect(await bad.rows('addresses')).toEqual([]);
    expect(await bad.rows('invoices')).toMatchObject([{ billing_address_id: null }]);

    const good = await scenario(ddl, RETAIN_INV + `  addresses:\n    retain: { reason: "x" }\n`);
    expect(good.support(doc).supported).toBe(true);
    await good.run(false);
    expect(await good.rows('invoices')).toMatchObject([{ billing_address_id: 1 }]);
    expect(await good.rows('addresses')).toMatchObject([{ street: 'ul. Testowa 1' }]);
  });
});

describe('mandatory_column_anonymized', () => {
  const req: EngineRequirement = {
    documents: [{ table: 'invoices', mandatoryColumns: ['buyer_name'] }],
  };
  it('positive: retain.anonymize lists the buyer name', async () => {
    const s = await scenario(
      INVOICES,
      `tables:\n  invoices:\n    retain: { reason: "x", anonymize: [buyer_name, contact] }\n`,
    );
    expect(codes(s.support(req))).toEqual(['mandatory_column_anonymized']);
    await s.run(false);
    expect((await s.rows('invoices', 'id = 1'))[0]?.buyer_name).not.toBe('Jan Testowy');
  });
  it('negative: only a non-mandatory column is anonymized', async () => {
    const s = await scenario(
      INVOICES,
      `tables:\n  invoices:\n    retain: { reason: "x", anonymize: [contact] }\n`,
    );
    expect(s.support(req).supported).toBe(true);
    await s.run(false);
    expect(await s.rows('invoices', 'id = 1')).toMatchObject([
      { buyer_name: 'Jan Testowy', contact: null },
    ]);
  });
});

describe('not_null_link', () => {
  const NN = `CREATE TABLE invoices (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users(id), number text);
    INSERT INTO invoices VALUES (1,1,'FV/1');`;
  const req: EngineRequirement = {
    documents: [{ table: 'invoices', mandatoryColumns: ['number'] }],
  };
  it('positive: a NOT NULL link stays, so the row of the person stays and the erasure is not done', async () => {
    const s = await scenario(NN, RETAIN_INV);
    expect(codes(s.support(req))).toEqual(['not_null_link']);
    expect((await s.run(false)).sideEffects?.[0]?.cause).toBe('record_needs');
    expect(await s.rows('users', 'id = 1')).toHaveLength(1);
    expect(await s.rows('invoices')).toMatchObject([{ user_id: 1, number: 'FV/1' }]);
  });
  it('negative: nullable link', async () => {
    const s = await scenario(INVOICES, RETAIN_INV);
    expect(has(s.support(req), 'not_null_link')).toBe(false);
  });
});

describe('cascade_would_delete', () => {
  const DDL = `CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id) ON DELETE CASCADE, number text);
    INSERT INTO invoices VALUES (1,1,'FV/1'),(2,2,'FV/2');`;
  const req: EngineRequirement = { documents: [{ table: 'invoices' }] };
  // Until 0.9.0 the engine let the database take these rows; now it refuses the same cases.
  it('positive: the engine refuses a cascade into an excluded table', async () => {
    const s = await scenario(DDL, `tables:\n  invoices:\n    exclude: true\n`);
    expect(codes(s.support(req))).toEqual(['cascade_would_delete']);
    const refusals = [{ table: 'invoices', cause: 'cascade_into_excluded', rows: 1 }];
    expect((await s.run(true)).refusals).toEqual(refusals);
    await expect(s.run(false)).rejects.toMatchObject({ reason: 'scope_refused' });
    expect(await s.rows('invoices')).toHaveLength(2);
  });
  it('negative: retain nulls the link first, the cascade finds nothing', async () => {
    const s = await scenario(DDL, RETAIN_INV);
    expect(s.support(req).supported).toBe(true);
    await s.run(false);
    expect(await s.rows('invoices')).toHaveLength(2);
  });
  it('positive: transitive cascade through an excluded table into a retained one', async () => {
    const s = await scenario(
      `CREATE TABLE carts (id int PRIMARY KEY, user_id int REFERENCES users(id) ON DELETE CASCADE);
       CREATE TABLE invoices (id int PRIMARY KEY, cart_id int REFERENCES carts(id) ON DELETE CASCADE, number text);
       INSERT INTO carts VALUES (1,1);
       INSERT INTO invoices VALUES (1,1,'FV/1');`,
      `tables:\n  carts:\n    exclude: true\n  invoices:\n    retain: { reason: "x" }\n`,
    );
    expect(codes(s.support(req))).toEqual(['cascade_would_delete']);
    await expect(s.run(false)).rejects.toMatchObject({
      findings: [{ table: 'carts' }, { table: 'invoices' }],
    });
    expect(await s.rows('invoices')).toHaveLength(1);
  });
});

describe('mandatory_table_deleted and dependents', () => {
  it('positive: refunds have their own key to the person and a decision that it counts', async () => {
    const s = await scenario(
      INVOICES +
        `CREATE TABLE refunds (id int PRIMARY KEY, user_id int REFERENCES users(id), invoice_id int REFERENCES invoices(id), amount int);
         INSERT INTO refunds VALUES (1,1,1,50);`,
      `${RETAIN_INV}  refunds: { owner: user_id }\n`,
    );
    const r = s.support({
      documents: [{ table: 'invoices', dependentTables: ['refunds'] }],
    });
    expect(codes(r)).toEqual(['mandatory_table_deleted']);
    await s.run(false);
    expect(await s.rows('refunds')).toEqual([]);
  });
  it('negative: corrections are kept with the retained invoice', async () => {
    const s = await scenario(
      INVOICES +
        `CREATE TABLE invoice_corrections (id int PRIMARY KEY, invoice_id int REFERENCES invoices(id), reason text);
         INSERT INTO invoice_corrections VALUES (1,1,'x');`,
      RETAIN_INV,
    );
    const r = s.support({
      documents: [{ table: 'invoices', dependentTables: ['invoice_corrections'] }],
    });
    expect(r.supported).toBe(true);
    const dry = await s.run(true);
    expect(dry.uncovered).toContainEqual({
      table: 'invoice_corrections',
      reason: 'kept_with_parent',
      parent: 'invoices',
    });
    await s.run(false);
    expect(await s.rows('invoice_corrections')).toHaveLength(1);
  });
  it('negative: refunds that also hang off a deleted order stay with the invoice', async () => {
    const s = await scenario(
      INVOICES +
        `CREATE TABLE refunds (id int PRIMARY KEY, order_id int REFERENCES orders(id), invoice_id int REFERENCES invoices(id), amount int);
         INSERT INTO refunds VALUES (1,10,1,50);`,
      RETAIN_INV,
    );
    const r = s.support({ documents: [{ table: 'invoices', dependentTables: ['refunds'] }] });
    expect(r.supported).toBe(true);
    await s.run(false);
    expect(await s.rows('refunds')).toMatchObject([{ invoice_id: 1, order_id: null }]);
  });
  it('positive: a part of the invoice with a required key keeps the order, so not all is erased', async () => {
    const s = await scenario(
      INVOICES +
        `CREATE TABLE invoice_lines (id int PRIMARY KEY, invoice_id int REFERENCES invoices(id), order_id int NOT NULL REFERENCES orders(id));
         INSERT INTO invoice_lines VALUES (1,1,10);`,
      RETAIN_INV,
    );
    const r = s.support({ documents: [{ table: 'invoices', dependentTables: ['invoice_lines'] }] });
    expect(codes(r)).toEqual(['delete_would_fail']);
    await s.run(false);
    expect(await s.rows('invoice_lines')).toHaveLength(1);
    expect(await s.rows('orders', 'id = 10')).toHaveLength(1);
    // The order stays without her, but its items go: they are hers only through the order.
    expect(await s.rows('orders', 'id = 10')).toMatchObject([{ user_id: null }]);
    expect(await s.rows('order_items')).toEqual([]);
    expect(await s.rows('users', 'id = 1')).toEqual([]);
  });
  it('an order that a row of nobody needs stays without her, and no trigger is blamed (smallest case of the random runs)', async () => {
    const url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY); INSERT INTO klienci VALUES (1), (2);
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO zamowienia VALUES (6, 1);
       CREATE TABLE uwagi (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id)); INSERT INTO uwagi VALUES (3, 6);
       CREATE TABLE linie (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), zamowienie_id int NOT NULL REFERENCES zamowienia (id)); INSERT INTO linie VALUES (4, NULL, 6);`,
    );
    const { config } = parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { linie: { sharedRows: { action: keep, reason: x } }, zamowienia: { sharedRows: { action: keep, reason: x } } }\n`,
      CONNECTOR_YAML,
    );
    // Line 4 names no customer of its own: whose it is was a question, answered here for the order.
    const r = await new PostgresConnector({ config, url, pii }).delete('1', 'delete', {
      dryRun: false,
    });
    expect(r.steps.every((s) => (s.remaining ?? 0) === 0)).toBe(true);
    const left = await Promise.all(
      ['klienci', 'zamowienia', 'uwagi', 'linie'].map(
        async (t) => await sql(url, `SELECT * FROM ${t}`),
      ),
    );
    expect(left).toEqual([
      [{ id: 2 }],
      [{ id: 6, klient_id: null }],
      [{ id: 3, zamowienie_id: 6 }],
      [{ id: 4, klient_id: null, zamowienie_id: 6 }],
    ]);
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'linie',
        rows: 1,
        nobody: { parent: 'zamowienia', columns: ['klient_id'] },
      }),
    );
  });
  it('the same two steps further down: the row between them stays', async () => {
    const url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY); INSERT INTO klienci VALUES (1), (2);
       CREATE TABLE rzecz0 (id int PRIMARY KEY, klient_id int REFERENCES klienci (id) ON DELETE SET NULL); INSERT INTO rzecz0 VALUES (3, 1), (4, 2), (6, 1);
       CREATE TABLE rzecz1 (id int PRIMARY KEY, rzecz0_id int NOT NULL REFERENCES rzecz0 (id) ON DELETE CASCADE); INSERT INTO rzecz1 VALUES (3, 6), (6, 3);
       CREATE TABLE rzecz2 (id int UNIQUE, rzecz0_id int NOT NULL REFERENCES rzecz0 (id)); INSERT INTO rzecz2 VALUES (4, 4);
       CREATE TABLE rzecz3 (id int PRIMARY KEY, rzecz1_id int NOT NULL REFERENCES rzecz1 (id), rzecz2_id int REFERENCES rzecz2 (id) ON DELETE SET NULL); INSERT INTO rzecz3 VALUES (3, 6, 4), (6, 3, NULL);
       CREATE TABLE rzecz4 (id int PRIMARY KEY, rzecz0_id int REFERENCES rzecz0 (id) ON DELETE SET NULL, rzecz1_id int NOT NULL REFERENCES rzecz1 (id) ON DELETE CASCADE); INSERT INTO rzecz4 VALUES (6, 3, 3);`,
    );
    const { config } = parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { rzecz3: { sharedRows: { action: keep, reason: x } }, rzecz4: { sharedRows: { action: keep, reason: x } } }\n`,
      CONNECTOR_YAML,
    );
    const engine = new PostgresConnector({ config, url, pii });
    const planned = (await engine.delete('1', 'delete', { dryRun: true })).steps;
    const done = (await engine.delete('1', 'delete', { dryRun: false })).steps;
    expect(done.map((s) => [s.table, s.action, s.rows])).toEqual(
      planned.map((s) => [s.table, s.action, s.rows]),
    );
  });
  it('negative: invoice lines are kept although they are also reachable through order items', async () => {
    const s = await scenario(
      INVOICES +
        `CREATE TABLE invoice_lines (id int PRIMARY KEY, invoice_id int REFERENCES invoices(id),
           order_item_id int REFERENCES order_items(id), name text);
         INSERT INTO invoice_lines VALUES (1,1,100,'x');`,
      RETAIN_INV,
    );
    const r = s.support({ documents: [{ table: 'invoices', dependentTables: ['invoice_lines'] }] });
    expect(r.supported).toBe(true);
    await s.run(false);
    expect(await s.rows('invoice_lines')).toMatchObject([{ invoice_id: 1, order_item_id: null }]);
  });
  it('negative: the document table itself has no retain rule and is deleted', async () => {
    const s = await scenario(INVOICES, `tables: { invoices: { erase: 'test data' } }\n`);
    expect(codes(s.support({ documents: [{ table: 'invoices' }] }))).toEqual([
      'mandatory_table_deleted',
    ]);
    await s.run(false);
    expect(await s.rows('invoices', 'id = 1')).toEqual([]);
  });
});

describe('delete_would_fail and unknown_reference', () => {
  it('positive: NO ACTION foreign key from an excluded table keeps the row of the person', async () => {
    const s = await scenario(
      `CREATE TABLE invoices (id int PRIMARY KEY, user_id int REFERENCES users(id), number text);
       INSERT INTO invoices VALUES (1,1,'FV/1');`,
      `tables:\n  invoices:\n    exclude: true\n`,
    );
    expect(codes(s.support({ documents: [{ table: 'invoices' }] }))).toEqual(['delete_would_fail']);
    await s.run(false);
    expect(await s.rows('users', 'id = 1')).toHaveLength(1);
    expect(await s.rows('invoices')).toHaveLength(1);
  });
  it('positive: unknown table and column are reported, not guessed', async () => {
    const s = await scenario(INVOICES, RETAIN_INV);
    const r = s.support({
      documents: [{ table: 'invoices', mandatoryColumns: ['nope'], dependentTables: ['ghost'] }],
    });
    expect(r.problems.map((p) => `${p.code}:${p.table}`).sort()).toEqual([
      'unknown_reference:ghost',
      'unknown_reference:invoices',
    ]);
    expect(r.supported).toBe(false);
  });
  it('positive: link declared in the requirement but invisible to the engine', async () => {
    const s = await scenario(
      `CREATE TABLE invoices (id int PRIMARY KEY, order_ref int, number text);`,
      RETAIN_INV,
    );
    expect(
      codes(s.support({ documents: [{ table: 'invoices', linkedTables: ['orders'] }] })),
    ).toEqual(['unknown_reference']);
  });
  it('explanations are Polish and carry identifiers only', async () => {
    const s = await scenario(INVOICES, RETAIN_INV);
    const r = s.support({ documents: [{ table: 'invoices', linkedTables: ['orders'] }] });
    for (const p of r.problems) {
      expect(p.explanation).toMatch(/[ąćęłńóśźż]/i);
      expect(p.explanation).not.toMatch(/Jan Testowy|1234563218/);
    }
  });
});
