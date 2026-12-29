/**
 * Accepting a function means: this text was read. A text that changed since then is asked about again, and
 * the same text in another database is the same text.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type ScopeFinding,
} from '../../src/engine/index.js';
import {
  CONNECTOR_YAML,
  sql,
  startHarness,
  type PgHarness,
  NO_ATOMIC,
  majorVersion,
} from './harness.js';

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

const accept = (...lines: string[]): string =>
  `retentionApprovals:\n${lines.map((n) => `  - { connector: postgres, resource: 'trigger-function:${n.replaceAll("'", "''")}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`).join('')}`;
const refused = async (yaml = ''): Promise<ScopeFinding[]> =>
  (
    await new PostgresConnector({
      config: parseConnectorConfig(
        `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
        CONNECTOR_YAML,
      ).config,
      url,
      pii: { ...pii, datamap: undefined },
    }).delete('1', 'delete', { dryRun: true })
  ).refusals ?? [];
const lines = async (yaml = ''): Promise<string[]> =>
  (await refused(yaml)).map((f) => f.accept ?? '');

const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
  CREATE FOREIGN DATA WRAPPER zdalny;`;
const fn = (name: string, body: string, more = '', args = ''): string =>
  `CREATE OR REPLACE FUNCTION ${name}(${args}) RETURNS void LANGUAGE plpgsql ${more} AS $$BEGIN ${body}; END$$;`;
const SENDS = "PERFORM http_post('x')";

describe('a function that was accepted', () => {
  it('is accepted by the line of the refusal, and refused again after another text', async () => {
    await sql(url, `${SHOP} ${fn('w', SENDS)}`);
    const [line = ''] = await lines();
    expect(line).toMatch(/^w#[0-9a-f]{16}$/);
    expect(await refused(accept(line))).toEqual([]);

    await sql(url, fn('w', `${SENDS}; PERFORM http_post('y')`));
    const again = await refused(accept(line));
    expect(again).toMatchObject([{ function: 'w', accepted: 'changed' }]);
    expect(again[0]?.accept).not.toBe(line);
    expect(await refused(accept(again[0]?.accept ?? ''))).toEqual([]);

    // The old text back: that one was read.
    await sql(url, fn('w', SENDS));
    expect(await refused(accept(line))).toEqual([]);
  });

  it('a line with the name alone says nothing about what was read', async () => {
    await sql(url, `${SHOP} ${fn('w', SENDS)}`);
    expect(await refused(accept('w'))).toMatchObject([
      { function: 'w', accepted: 'unmarked', accept: expect.stringMatching(/^w#/) as string },
    ]);
    expect((await refused())[0]?.accepted).toBeUndefined();
  });

  it('another text of a function it calls by name is asked about as well, also two steps away', async () => {
    await sql(
      url,
      `${SHOP} ${fn('daleko', 'PERFORM 1')} ${fn('blisko', 'PERFORM daleko()')} ${fn('obok', 'PERFORM 1')} ${fn('w', `${SENDS}; PERFORM blisko()`)}`,
    );
    const was = await lines();
    expect(was).toHaveLength(1);
    await sql(url, fn('obok', 'PERFORM 2'));
    expect(await refused(accept(...was))).toEqual([]);
    await sql(url, fn('daleko', 'PERFORM 2'));
    expect(await refused(accept(...was))).toMatchObject([{ function: 'w', accepted: 'changed' }]);
  });

  it.each([
    ['the rights of its owner', 'ALTER FUNCTION w() SECURITY DEFINER'],
    ['another search_path', 'ALTER FUNCTION w() SET search_path = obcy'],
    ['another function with the same name', fn('w', 'PERFORM 1', '', 'a text')],
    ['another answer to the same question', 'ALTER FUNCTION w() STABLE'],
  ])('%s is another definition', async (_name, change) => {
    await sql(url, `${SHOP} ${fn('w', SENDS)}`);
    const was = await lines();
    await sql(url, change);
    expect(await refused(accept(...was))).toMatchObject([{ function: 'w', accepted: 'changed' }]);
  });

  it('what decides nothing is no change: rights to call it, a comment on it', async () => {
    await sql(url, `${SHOP} ${fn('w', SENDS)}`);
    const was = await lines();
    await sql(url, "COMMENT ON FUNCTION w() IS 'x'; REVOKE ALL ON FUNCTION w() FROM PUBLIC");
    expect(await refused(accept(...was))).toEqual([]);
  });

  it('the same definition has the same line in another database, with other object ids', async () => {
    const all = `CREATE TYPE stan AS ENUM ('a'); ${fn('blisko', 'PERFORM 1', '', 's stan')} ${fn('w', `${SENDS}; PERFORM blisko('a')`, 'SECURITY DEFINER SET search_path = public', 's stan, t text[]')}`;
    await sql(url, `${SHOP} ${all}`);
    const here = await lines();
    expect(here).toHaveLength(1);
    url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE zajmuje (a int); ${fn('zajmuje', 'PERFORM 1')} DROP TABLE zajmuje; DROP FUNCTION zajmuje(); ${SHOP} ${all}`,
    );
    expect(await lines()).toEqual(here);
  });

  it('says where a later change stays unseen: a text put together at run time', async () => {
    await sql(
      url,
      `${SHOP} ${fn('w', "EXECUTE 'SELECT ' || 1")} ${fn('v', `${SENDS}; PERFORM ukryta()`)} ${fn('ukryta', "EXECUTE 'SELECT 1'")} ${fn('jawna', SENDS)}`,
    );
    expect((await refused()).map((f) => [f.function, f.blind === true])).toEqual([
      ['jawna', false],
      ['v', true],
      ['w', true],
    ]);
  });

  it('a function written as SQL of the server has a text too', async (ctx) => {
    if ((await majorVersion(url)) < 14) ctx.skip(NO_ATOMIC);
    const body = (n: number): string =>
      `CREATE OR REPLACE FUNCTION liczy() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT ${n}; END;`;
    await sql(url, `${SHOP} ${body(1)} ${fn('w', `${SENDS}; PERFORM liczy()`)}`);
    const was = await lines();
    expect(await refused(accept(...was))).toEqual([]);
    await sql(url, body(2));
    expect(await refused(accept(...was))).toMatchObject([{ function: 'w', accepted: 'changed' }]);
  });
});
