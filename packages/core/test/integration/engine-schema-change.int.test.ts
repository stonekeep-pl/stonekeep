/**
 * A migration in the middle of a run. The catalog is read before any lock, so the tables may be other
 * ones a moment later. The run says so in a sentence (exit code 5) and changes nothing; until now it
 * ended with a bare SQLSTATE.
 */
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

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

const BEFORE = `DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;
  CREATE TABLE klienci (id int PRIMARY KEY, email text);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text);
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), opis text);
  INSERT INTO klienci VALUES (1, 'a@example.test'), (2, 'b@example.test');
  INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'x'); INSERT INTO pozycje VALUES (1, 1, 'x'), (2, 2, 'x');`;
/** The same names with other columns, and the same number is somebody else. */
const AFTER = `DROP SCHEMA public CASCADE; CREATE SCHEMA public;
  CREATE TABLE klienci (id int PRIMARY KEY, adres_email text);
  CREATE TABLE zamowienia (id int PRIMARY KEY, kupujacy_id int NOT NULL REFERENCES klienci (id), opis text);
  INSERT INTO klienci VALUES (1, 'nowy@example.test'); INSERT INTO zamowienia VALUES (1, 1, 'nowe');`;

type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});
const textOf = (q: unknown): string =>
  typeof q === 'string' ? q : ((q as { text?: string }).text ?? '');

/**
 * Change the schema right before the `k`-th query of the run. On a server by another session, which
 * gives up when the tables are locked. PGlite has one session only: there the change is made inside
 * the transaction of the run, and made again after its rollback, as the other session would leave it.
 */
async function changeBefore(k: number, dryRun: boolean, start = BEFORE) {
  await sql(url, start);
  const own = harness.backend === 'pglite';
  let n = 0;
  let marks = 0;
  let began = false;
  let changed = false;
  let asked = '';
  let early = false;
  let looks = 0;
  Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
    const text = textOf(args[0]);
    n++;
    if (n === k && marks < 3 && !text.startsWith('COMMIT') && (!own || began)) {
      asked = text;
      early = marks === 0;
      looks = marks;
      if (own) {
        await plain.call(this, AFTER);
        changed = true;
      } else {
        const other = new pg.Client({ connectionString: url });
        await other.connect();
        changed = await plain
          .call(other, `SET lock_timeout = '200ms'; ${AFTER}`)
          .then(() => true)
          .catch(() => false);
        await other.end();
      }
    }
    if (text.includes('schema mark')) marks++;
    // The run rehearses itself read-only first; there nothing can be changed.
    if (text.startsWith('BEGIN') && !text.includes('READ ONLY')) began = true;
    const answer = await plain.apply(this, args);
    if (own && changed && text.startsWith('ROLLBACK')) await plain.call(this, AFTER);
    return answer;
  });
  const result = await new PostgresConnector({
    config: parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  })
    .delete('1', 'delete', { dryRun })
    .then(
      () => 'done',
      (e: unknown) => (e as { reason?: string }).reason ?? (e as Error).message,
    );
  Reflect.set(pg.Client.prototype, 'query', plain);
  return { result, changed, asked, early, looks, marks, queries: n };
}

const everywhere = async (dryRun: boolean): Promise<{ stops: number; wrong: string[] }> => {
  const { queries, marks: all } = await changeBefore(-1, dryRun);
  // `kupujacy_id` does not say that the row is hers, so a real run on the new tables asks first.
  const ordinary = (await changeBefore(-1, dryRun, AFTER)).result;
  expect(ordinary).toBe(dryRun ? 'done' : 'decision_needed');
  const wrong: string[] = [];
  let stops = 0;
  for (let k = 1; k <= queries; k++) {
    const { result, changed, asked, early, looks } = await changeBefore(k, dryRun);
    if (!changed) {
      if (result !== 'done') wrong.push(`${k}: not changed, yet ${result}`);
      continue;
    }
    if (result === 'schema_changed') stops++;
    // Between two looks: nobody may be told that this was an ordinary run.
    else if (result === 'done' && !early && looks < all)
      wrong.push(`${k}: done, although the tables changed before ${asked.slice(0, 80)}`);
    // Late in the run every table is locked on a server. In the one session of PGlite the change is made
    // by the transaction itself, so the checks before COMMIT find it first and blame the run.
    else if (harness.backend === 'pglite' && ['rows_stayed', 'unplanned_change'].includes(result))
      continue;
    // Changed before the run looked at anything: an ordinary run on the new tables. After its last look:
    // an ordinary run on the old ones.
    else if (result !== (early ? ordinary : 'done'))
      wrong.push(`${k}: ${result}, before ${asked.slice(0, 80)}`);
    const people = await sql<{ id: number }>(url, 'SELECT id FROM klienci ORDER BY id');
    if (result !== 'done' && people[0]?.id !== 1)
      wrong.push(`${k}: the person is gone after a stop`);
  }
  return { stops, wrong };
};

it('a real run: whatever query the change comes before, a sentence and no row lost', async () => {
  const { stops, wrong } = await everywhere(false);
  expect(wrong).toEqual([]);
  expect(stops).toBeGreaterThan(3);
}, 300_000);

it('a dry run says it too', async () => {
  if (harness.backend === 'pglite') {
    // One session, and a read-only transaction: the change can only be shown after it.
    await sql(url, BEFORE);
    let marks = 0;
    Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
      if (textOf(args[0]).includes('schema mark') && ++marks === 2) await plain.call(this, AFTER);
      return plain.apply(this, args);
    });
    await expect(
      new PostgresConnector({
        config: parseConnectorConfig(
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
          CONNECTOR_YAML,
        ).config,
        url,
        pii: { ...pii, datamap: undefined },
      }).delete('1', 'delete', { dryRun: true }),
    ).rejects.toEqual(expect.objectContaining({ reason: 'schema_changed' }));
    return;
  }
  const { stops, wrong } = await everywhere(true);
  expect(wrong).toEqual([]);
  expect(stops).toBeGreaterThan(3);
}, 300_000);

it('the last look of a dry run comes after its transaction, where a change of others can be seen', async () => {
  await sql(url, BEFORE);
  const asked: string[] = [];
  Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
    asked.push(textOf(args[0]));
    return plain.apply(this, args);
  });
  await new PostgresConnector({
    config: parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', 'delete', { dryRun: true });
  const last = (part: string): number => asked.findLastIndex((t) => t.includes(part));
  expect(last('ROLLBACK')).toBeGreaterThan(0);
  expect(last('schema mark')).toBeGreaterThan(last('ROLLBACK'));
});

it('an error of the run itself is not blamed on a migration', async () => {
  await sql(url, BEFORE);
  await sql(url, 'ALTER TABLE klienci ADD COLUMN x int; ALTER TABLE klienci DROP COLUMN x;');
  const { result } = await changeBefore(-1, false);
  expect(result).toBe('done');
});
