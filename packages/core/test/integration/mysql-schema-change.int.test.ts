/**
 * A migration in the middle of a run, as in `engine-schema-change.int.test.ts`, on MySQL and MariaDB:
 * right before every single query of the run another session makes the same tables again with other
 * columns, where the same number is somebody else. The run says so in a sentence, or nothing happened.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { MysqlConnector, loadEngineContext, parseConnectorConfig } from '../../src/engine/index.js';
import { MysqlSession } from '../../src/engine/mysql.js';
import { CONNECTOR_YAML } from './harness.js';
import { mysqlHarness, open, run, SERVERS, type Place } from './mysql-harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const KEY = (column: string, table: string): string =>
  `FOREIGN KEY (${column}) REFERENCES ${table} (id)`;
const BEFORE = `DROP TABLE IF EXISTS pozycje, zamowienia, klienci;
  CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190));
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, opis varchar(60), ${KEY('klient_id', 'klienci')});
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL, opis varchar(60), ${KEY('zamowienie_id', 'zamowienia')});
  INSERT INTO klienci VALUES (1, 'a@example.test'), (2, 'b@example.test');
  INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'x'); INSERT INTO pozycje VALUES (1, 1, 'x'), (2, 2, 'x');`;
const AFTER = `DROP TABLE pozycje, zamowienia, klienci;
  CREATE TABLE klienci (id int PRIMARY KEY, adres_email varchar(190));
  CREATE TABLE zamowienia (id int PRIMARY KEY, klienci_id int NOT NULL, opis varchar(60), ${KEY('klienci_id', 'klienci')});
  INSERT INTO klienci VALUES (1, 'nowy@example.test'); INSERT INTO zamowienia VALUES (1, 1, 'nowe');`;

type Query = MysqlSession['query'];
const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')?.value as Query;
afterEach(() => {
  Reflect.set(MysqlSession.prototype, 'query', plain);
});

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  afterAll(() => harness.stop());

  /** Runs once, with the change right before the `k`-th query, while the run still has a look to come. */
  async function changeBefore(p: Place, k: number, dryRun: boolean) {
    await run(p.admin, BEFORE);
    const other = await open(p.admin);
    await other.query('SET SESSION lock_wait_timeout = 1');
    let n = 0;
    let marks = 0;
    let changed = false;
    let asked = '';
    Reflect.set(
      MysqlSession.prototype,
      'query',
      async function (this: MysqlSession, ...args: Parameters<Query>) {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        n++;
        if (n === k && marks < (dryRun ? 2 : 3) && text !== 'COMMIT') {
          asked = text;
          changed = await other.query(AFTER).then(
            () => true,
            () => false,
          );
        }
        if (text.includes('schema mark')) marks++;
        return plain.apply(this, args);
      },
    );
    const result = await new MysqlConnector({
      config: parseConnectorConfig(
        'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
      ).config,
      url: p.url,
      pii: { ...pii, datamap: undefined },
    })
      .delete('1', 'delete', { dryRun })
      .then(
        () => 'done',
        (e: unknown) => (e as { reason?: string }).reason ?? (e as Error).message,
      );
    Reflect.set(MysqlSession.prototype, 'query', plain);
    await other.end();
    return { result, changed, asked, queries: n };
  }

  it.each([
    ['a real run', false],
    ['a dry run', true],
  ])(
    '%s: whatever query the change comes before, a sentence and no row lost',
    async (_, dryRun) => {
      const p = await harness.place();
      const { queries } = await changeBefore(p, -1, dryRun);
      const wrong: string[] = [];
      let stops = 0;
      for (let k = 1; k <= queries; k++) {
        const { result, changed, asked } = await changeBefore(p, k, dryRun);
        const people = await run<{ id: number }>(p.admin, 'SELECT id FROM klienci ORDER BY id');
        if (!changed) {
          // The tables were locked by the run: it went on as if nothing had been.
          if (result !== 'done')
            wrong.push(`${k}: not changed, yet ${result}: ${asked.slice(0, 80)}`);
          continue;
        }
        if (result === 'schema_changed') stops++;
        else if (result !== 'done') wrong.push(`${k}: ${result}, before ${asked.slice(0, 80)}`);
        if ((result === 'schema_changed' || dryRun) && people[0]?.id !== 1)
          wrong.push(`${k}: the person is gone after "${result}"`);
      }
      expect(wrong).toEqual([]);
      expect(stops).toBeGreaterThan(3);
    },
    400_000,
  );
});
