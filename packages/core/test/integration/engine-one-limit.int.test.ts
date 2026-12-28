/**
 * `connection.searchTimeoutMs` is one limit for the whole search of a run: what points at her alone, the tables
 * of this schema, the rows found there, every other schema, and a second look inside the transaction. A table
 * that was not reached is named for that and for nothing else.
 *
 * The clock is moved by the test when a certain query is sent, so a slow computer decides nothing here.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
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
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
     INSERT INTO klienci VALUES (1, 'anna.kowalska@example.pl', '+48 600 700 800'), (2, 'b@example.pl', '+48 500 100 200');
     CREATE TABLE a_wpisy (id int PRIMARY KEY, linia text); INSERT INTO a_wpisy VALUES (1, 'mail do anna.kowalska@example.pl'), (2, 'nic');
     CREATE TABLE newsletter (id int PRIMARY KEY, email text); INSERT INTO newsletter VALUES (1, 'anna.kowalska@example.pl');
     CREATE TABLE z_wpisy (id int PRIMARY KEY, linia text); INSERT INTO z_wpisy VALUES (1, 'nic');
     CREATE SCHEMA crm; CREATE TABLE crm.wpisy (id int PRIMARY KEY, linia text); INSERT INTO crm.wpisy VALUES (1, 'nic');`,
  );
});
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
  vi.restoreAllMocks();
});

const LIMIT = 100_000;
const engine = (): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\nconnection: { searchTimeoutMs: ${LIMIT}, statementTimeoutMs: ${LIMIT} }\n`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (): Promise<DeleteResult> => engine().delete('1', 'delete', { dryRun: true });
const late = (r: { uncovered?: DeleteResult['uncovered'] }): string[] =>
  (r.uncovered ?? []).filter((u) => u.why === 'time').map((u) => u.table);
const ALL = ['a_wpisy', 'crm.wpisy', 'klienci', 'newsletter', 'z_wpisy'];

/** The query that is sent as the `nth` one like `which` takes `ms`. Returns what was sent, with its limit. */
function takes(which: RegExp, ms: number, nth = 1): { text: string; limit: number }[] {
  const now = Date.now.bind(Date);
  let moved = 0;
  let limit = 0;
  let seen = 0;
  const sent: { text: string; limit: number }[] = [];
  vi.spyOn(Date, 'now').mockImplementation(() => now() + moved);
  Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
    const [first] = args;
    const text = typeof first === 'string' ? first : ((first as { text?: string }).text ?? '');
    limit = Number(/statement_timeout = (\d+)/.exec(text)?.[1] ?? limit);
    sent.push({ text, limit });
    const r = await plain.apply(this, args);
    if (which.test(text) && ++seen === nth) moved += ms;
    return r;
  });
  return sent;
}
const FIRST = /bool_or[^]*FROM "public"\."a_wpisy"/;

it('the tables of this schema use it up: the rows there and the other schemas are out of time too', async () => {
  takes(FIRST, LIMIT + 1);
  const r = await plan();
  // `a_wpisy` was read, but nobody could look whose the rows are any more.
  expect(late(r).sort()).toEqual(ALL);
  // What was read of it does not make it searched.
  const states = r.looked?.flatMap((t) => t.columns.map((c) => c.state)) ?? [];
  expect(states).not.toContain('searched');
  // Lack of time comes before every other reason, and no table is named twice.
  expect((r.uncovered ?? []).map((u) => [u.table, u.reason]).sort()).toEqual(
    ALL.map((t) => [t, 'not_searched']),
  );
});

it('what is left is all that the next query gets', async () => {
  const sent = takes(FIRST, LIMIT - 5_000);
  const r = await plan();
  expect(late(r)).toEqual([]);
  expect(r.uncovered).toContainEqual(expect.objectContaining({ table: 'a_wpisy', rows: 1 }));
  const at = sent.findIndex((s) => FIRST.test(s.text));
  const after = sent
    .slice(at + 1)
    .filter((s) => /FROM "(?:crm|public)"\."\w*(?:wpisy|newsletter)"/.test(s.text))
    // The guard comes after the search and reads the rows that were found by their key.
    .filter((s) => !/ AS k, [^]* AS c0/.test(s.text));
  // The scan of the two other tables here, the rows of two places, and the other schema.
  expect(after.length).toBeGreaterThanOrEqual(5);
  for (const s of after) expect([s.text, s.limit <= 5_000]).toEqual([s.text, true]);
});

it('it ends before anybody knows what points at her alone: every table is named, none passes for searched', async () => {
  // The first question whether somebody else has her address or phone as well.
  takes(/FROM "public"\."klienci"[^]*IS DISTINCT FROM \$/, LIMIT + 1);
  const r = await plan();
  expect(late(r).sort()).toEqual(ALL);
  const states = r.looked?.flatMap((t) => t.columns.map((c) => c.state)) ?? [];
  expect(states).toContain('open');
  expect(states).not.toContain('searched');
  expect((await engine().export('1', { dryRun: true })).complete).toBe(false);
});

it('the second look in the transaction gets what the first one left, and rows it could not read again stay', async () => {
  const hers = [{ table: 'newsletter', column: 'email', answer: 'hers' as const }];
  const sent = takes(/bool_or[^]*FROM "crm"\."wpisy"/, LIMIT - 5_000);
  const r = await engine().delete('1', 'delete', { dryRun: false, places: hers });
  expect(late(r)).toEqual([]);
  expect(await sql(url, 'SELECT id FROM newsletter')).toEqual([]);
  const end = sent.findIndex((s) => /FROM "crm"\."wpisy"/.test(s.text));
  const again = sent
    .slice(end + 1)
    .filter((s) => /^SELECT[^]*FROM "public"\."newsletter"/.test(s.text));
  expect(again[0]?.limit).toBeLessThanOrEqual(5_000);
});

it('and when the first one left nothing, the table is named and its rows are still there', async () => {
  const hers = [{ table: 'newsletter', column: 'email', answer: 'hers' as const }];
  takes(/bool_or[^]*FROM "crm"\."wpisy"/, LIMIT + 1);
  const r = await engine().delete('1', 'delete', { dryRun: false, places: hers });
  expect(late(r)).toEqual(['newsletter']);
  const searched = (r.looked ?? []).filter((t) => t.columns.some((c) => c.state === 'searched'));
  expect(searched.map((t) => t.table)).not.toContain('newsletter');
  expect(searched.map((t) => t.table)).toContain('z_wpisy');
  expect((await sql(url, 'SELECT id FROM newsletter')).length).toBe(1);
  expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
});
