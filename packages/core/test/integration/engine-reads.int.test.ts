/**
 * On a large database the search takes as long as it reads tables from end to end. So the number of those reads
 * is fixed here.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, pg, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
});
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});

/** A dry run and every query it sent that looks for a value in the whole of a table. */
async function plan(): Promise<{
  r: DeleteResult;
  sent: { text: string; values: unknown[] }[];
  reads: (table: string) => string[];
}> {
  const sent: { text: string; values: unknown[] }[] = [];
  Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
    const [first, values = []] = args;
    const text = typeof first === 'string' ? first : ((first as { text?: string }).text ?? '');
    sent.push({ text, values: values as unknown[] });
    return plain.apply(this, args);
  });
  const r = await new PostgresConnector({
    config: parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', 'delete', { dryRun: true });
  Reflect.set(pg.Client.prototype, 'query', plain);
  return {
    r,
    sent,
    reads: (table) =>
      sent
        .map((x) => x.text)
        .filter(
          (t) =>
            t.includes(`FROM "public"."${table}"`) &&
            /LIKE ANY|lower\(btrim|regexp_replace/.test(t),
        ),
  };
}

const K = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text, telefon_domowy text);
  INSERT INTO klienci VALUES (1, 'anna@example.pl', '+48 600 700 800', '22 100 20 30'), (2, 'b@example.pl', '+48 500 100 200', '22 100 20 31');`;

it('the server is told that few rows are hers, so it may read a large table with several processes', async () => {
  await sql(
    url,
    `${K} CREATE TABLE wpisy (id int PRIMARY KEY, tresc text);
     INSERT INTO wpisy SELECT g, CASE WHEN g = 7 THEN 'do anna@example.pl' ELSE 'wpis ' || g END FROM generate_series(1, 2000) g; ANALYZE wpisy;`,
  );
  const { r, sent } = await plan();
  expect(r.uncovered).toContainEqual(expect.objectContaining({ table: 'wpisy', rows: 1 }));
  // Not the guard, which reads the rows that were found by their key.
  const rows = sent.filter(
    (x) => /^SELECT json_build_array[^]*"public"\."wpisy"/.test(x.text) && !/ AS c0/.test(x.text),
  );
  expect(rows.length).toBe(1);
  const [{ text, values } = { text: '', values: [] }] = rows;
  const [row] = await sql<Record<string, [{ Plan: { 'Plan Rows': number } }]>>(
    url,
    `EXPLAIN (FORMAT JSON) ${text}`,
    values,
  );
  expect(row?.['QUERY PLAN']?.[0].Plan['Plan Rows']).toBeLessThan(100);
});

it('the table of people: once for her own row, once for what somebody else has too, once for her values, once for those of her orders', async () => {
  await sql(
    url,
    `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), email_faktury text, telefon_dostawy text);
     INSERT INTO zamowienia VALUES (1, 1, 'firma@example.pl', '700 100 200'), (2, 2, 'biuro@example.pl', '700 100 300');
     CREATE TABLE newsletter (id int PRIMARY KEY, email text, telefon text); INSERT INTO newsletter VALUES (1, 'anna@example.pl', NULL), (2, 'x@example.pl', '600700800');`,
  );
  const { r, reads } = await plan();
  expect(r.uncovered).toContainEqual(
    expect.objectContaining({ table: 'newsletter', rows: 2, columns: ['email', 'telefon'] }),
  );
  // By her key, one for each column: no read of the table.
  const whole = reads('klienci').filter(
    (t) => !/ WHERE "id" = \$1$/.test(t) && !t.startsWith('SELECT DISTINCT btrim'),
  );
  // The values of her orders may be somebody else's, so they have a read of their own, apart from hers.
  expect(whole.length, whole.join('\n\n')).toBe(3);
  // Values of two columns, and whether they are the address of the shop: one read. Then hers, then those.
  const orders = reads('zamowienia').filter((t) => !/SELECT DISTINCT btrim/.test(t));
  expect(orders.length, orders.join('\n\n')).toBe(3);
});
