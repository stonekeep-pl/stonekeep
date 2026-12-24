/**
 * A statement whose messages pass 8 KB together. PGlite lost every message that started at byte 8192 or later,
 * so the client waited for ever; PostgreSQL answers either way. Every client here gives up after 15 s, so a lost
 * message is a failed test and not a test that never ends.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, pg, sql, startHarness, type PgHarness } from './harness.js';

let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});

it.each([8_134, 100_000])(
  'one value of %i characters, and the statement after it',
  async (n) => {
    const url = await harness.newDatabase();
    const client = new pg.Client({ connectionString: url, query_timeout: 15_000 });
    await client.connect();
    try {
      const r = await client.query<{ n: number }>('SELECT length($1::text) AS n', ['x'.repeat(n)]);
      expect(r.rows[0]?.n).toBe(n);
      expect((await client.query<{ one: number }>('SELECT 1 AS one')).rows[0]?.one).toBe(1);
    } finally {
      await client.end();
    }
  },
  40_000,
);

it('a dry run whose first look is longer than 8 KB answers', async () => {
  const url = await harness.newDatabase();
  // Twenty addresses of her orders, each looked for in every way it may be written.
  const mails = Array.from(
    { length: 20 },
    (_, i) => `anna.zamowienie.numer.${String(i)}@sklep-przyklad.pl`,
  );
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
     INSERT INTO klienci VALUES (1, 'anna.kowalska@example.pl', '+48 600 700 800'), (2, 'jan@example.pl', '+48 500 100 200');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), kontakt text, uwagi text, dostawa text);
     INSERT INTO zamowienia VALUES ${mails.map((m, i) => `(${String(i + 1)}, 1, '${m}', 'x', 'y')`).join(', ')};
     CREATE TABLE wpisy (id int PRIMARY KEY, tresc text, opis text, dane text, kopia text);
     INSERT INTO wpisy VALUES (1, 'do ${mails[7] ?? ''}', 'x', 'y', 'z'), (2, 'nic', 'x', 'y', 'z');`,
  );
  const { pii } = loadEngineContext(CONNECTOR_YAML);
  const r = await Promise.race([
    new PostgresConnector({
      config: parseConnectorConfig(
        'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
        CONNECTOR_YAML,
      ).config,
      url,
      pii: { ...pii, datamap: undefined },
    }).delete('1', 'delete', { dryRun: true }),
    new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error('no answer in 30 s: a message was lost')), 30_000).unref(),
    ),
  ]);
  expect((r.uncovered ?? []).filter((u) => u.table === 'wpisy')).toMatchObject([
    { columns: ['tresc'], rows: 1 },
  ]);
}, 60_000);
