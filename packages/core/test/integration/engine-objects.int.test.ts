/** A large object is a file: only its number stands in a row, and nobody here opens it. So it is a place. */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type UncoveredTable,
} from '../../src/engine/index.js';
import { objectPlaces } from '../../src/engine/object-places.js';
import type { Surroundings } from '../../src/engine/scope.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const HER = 'ola@sklep.pl';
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
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, '${HER}'), (2, 'jan@sklep.pl');`,
  );
});

const engine = (yaml = '', at = url): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
  });
const open = async (yaml = '', at = url): Promise<UncoveredTable[]> => {
  const [plan, copy] = [
    await engine(yaml, at).delete('1', 'delete', { dryRun: true }),
    await engine(yaml, at).export('1', { dryRun: true }),
  ];
  const left = (r: { uncovered?: UncoveredTable[] }) =>
    (r.uncovered ?? []).filter((u) => u.settled !== true);
  expect(left(copy).map((u) => u.table)).toEqual(left(plan).map((u) => u.table));
  return left(plan);
};
const FILE = `lo_from_bytea(0, convert_to('list od ${HER}', 'UTF8'))`;

describe('a column whose numbers lead to large objects', () => {
  it.each([
    ['oid', 'obraz oid', FILE],
    ['a domain over it', 'obraz skan', FILE],
    ['an array', 'obraz oid[]', `ARRAY[${FILE}]`],
  ])(
    '%s: is a place nobody can search, until somebody says what it is',
    async (_name, column, value) => {
      await sql(
        url,
        `CREATE DOMAIN skan AS oid; CREATE TABLE skany (id int PRIMARY KEY, ${column}); INSERT INTO skany VALUES (1, ${value});`,
      );
      expect(await open()).toEqual([
        { table: 'skany', reason: 'not_searched', columns: ['obraz'], why: 'type' },
      ]);
      expect(
        await open(
          "tables: { skany: { notSearched: [{ column: obraz, reason: 'zdjęcia towaru' }] } }\n",
        ),
      ).toEqual([]);
      expect(
        await open(
          "unrelatedTables: { skany: { reason: 'zdjęcia towaru', columns: [id, obraz] } }\n",
        ),
      ).toEqual([]);
    },
  );

  it('is quiet where the numbers lead to nothing', async () => {
    await sql(
      url,
      `CREATE TABLE skany (id int PRIMARY KEY, obraz oid); INSERT INTO skany VALUES (1, 4242), (2, NULL);`,
    );
    expect(await open()).toEqual([]);
  });

  it('is a place in another schema, and where this role may not read it', async () => {
    await sql(
      url,
      `CREATE SCHEMA crm; CREATE TABLE crm.skany (id int PRIMARY KEY, obraz oid); INSERT INTO crm.skany VALUES (1, ${FILE});`,
    );
    expect(await open()).toEqual([
      { table: 'crm.skany', reason: 'not_searched', columns: ['obraz'], why: 'type' },
    ]);
    await asRole(
      harness,
      url,
      (role) => `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON klienci TO ${role};`,
      async (at) => {
        expect(await open('', at)).toContainEqual({
          table: 'crm.skany',
          reason: 'not_searched',
          columns: ['obraz'],
          why: 'no_rights',
        });
      },
    );
  });

  it('is no question in a table of the plan: the file goes by its row', async () => {
    await sql(
      url,
      `CREATE TABLE skany (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), obraz oid); INSERT INTO skany VALUES (1, 1, ${FILE});`,
    );
    expect(await open()).toEqual([]);
    const plan = await engine().delete('1', 'delete', { dryRun: true });
    expect(plan.sideEffects).toContainEqual({
      table: 'skany',
      cause: 'large_object',
      rows: 1,
      columns: ['obraz'],
    });
  });
});

describe('a large object that no such column names', () => {
  const LOOSE = {
    table: 'pg_catalog.pg_largeobject',
    reason: 'not_searched',
    columns: ['data'],
    why: 'objects',
  };
  it.each([
    ['no row at all', `SELECT ${FILE}`],
    [
      'a row that keeps the number in a text',
      `CREATE TABLE listy (id int PRIMARY KEY, tresc text); INSERT INTO listy VALUES (1, ${FILE}::text)`,
    ],
  ])('%s: is a place of its own', async (_name, ddl) => {
    await sql(url, ddl);
    expect(await open()).toEqual([LOOSE]);
    expect(
      await open(
        "unrelatedTables: { pg_catalog.pg_largeobject: { reason: 'kopie faktur', columns: [data] } }\n",
      ),
    ).toEqual([]);
  });
});

it('the look whether there is any object runs out of time: that is said, and no column is offered for a line', async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('BEGIN');
    // The answer of a server that stopped the statement at its limit.
    const slow = new Proxy(client, {
      get: (target, name): unknown => {
        const value: unknown = Reflect.get(target, name);
        return name === 'query'
          ? (text: string) =>
              text.startsWith('SELECT 1 FROM pg_largeobject_metadata')
                ? Promise.reject(Object.assign(new Error('stopped'), { code: '57014' }))
                : target.query(text)
          : value;
      },
    });
    const { config } = parseConnectorConfig(
      'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
      CONNECTOR_YAML,
    );
    const none = {} as Surroundings;
    expect(await objectPlaces(slow, none, config, new Set(), Date.now() + 60_000)).toEqual([
      { table: 'pg_catalog.pg_largeobject', reason: 'not_searched', why: 'time' },
    ]);
    // The time of the search is over, but the look itself answers: there is no object, so nothing is asked.
    expect(await objectPlaces(client, none, config, new Set(), 0)).toEqual([]);
  } finally {
    await client.end();
  }
});
