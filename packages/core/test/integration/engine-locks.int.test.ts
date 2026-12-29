/**
 * The search for her values must not hold up the shop, and a trigger on a partition is a trigger like any
 * other: allowed when it does no harm, named and undone when it does.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, pg, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-locks-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
});
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
const restore = (): void => {
  Reflect.set(pg.Client.prototype, 'query', plain);
};
afterEach(restore);
/** Sees every query of the run, before it is sent. */
const watch = (seen: (text: string, client: pg.Client) => Promise<void> | void): void => {
  Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
    const q = args[0] as string | { text: string };
    await seen(typeof q === 'string' ? q : q.text, this);
    return plain.apply(this, args);
  });
};

const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const run = (
  yaml = '',
  dryRun = false,
  places: NonNullable<DeleteOptions['places']> = [],
): Promise<DeleteResult> => engine(yaml).delete('1', 'delete', { dryRun, places });

const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, 'anna@example.pl'), (2, 'b@example.pl');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), uwagi text); INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'y');
  CREATE TABLE meta (id int PRIMARY KEY, wartosc text); INSERT INTO meta VALUES (1, 'pisze anna@example.pl'), (2, 'z');`;
/** The query that goes through a table for her values. */
const isSearch = (text: string): boolean => text.includes('bool_or(');

describe('the search holds no lock longer than one query', () => {
  it('a deletion, a plan and a copy look before their own transaction begins', async () => {
    await sql(url, SHOP);
    for (const what of ['plan', 'copy', 'deletion'] as const) {
      const order: string[] = [];
      watch((text) => {
        if (text.startsWith('BEGIN')) order.push(text.includes('ISOLATION') ? 'long' : 'short');
        else if (
          text.startsWith('COMMIT') ||
          text.startsWith('ROLLBACK') ||
          /^ROLLBACK$/.test(text)
        )
          order.push('end');
        else if (isSearch(text)) order.push('search');
      });
      const r =
        what === 'copy'
          ? await engine().export('1', { outFile: join(dir, 'k.zip') })
          : await run('', what === 'plan');
      restore();
      expect(r.uncovered).toMatchObject([{ table: 'meta', columns: ['wartosc'], rows: 1 }]);
      const last = order.lastIndexOf('long');
      const searches = order.flatMap((x, i) => (x === 'search' ? [i] : []));
      expect([what, searches.length > 0]).toEqual([what, true]);
      for (const i of searches) {
        expect([what, order[i - 1], order[i + 1]]).toEqual([what, 'short', 'end']);
        expect(i).toBeLessThan(last);
      }
    }
  });

  it('a migration gets its lock while the search is on, and the run says that the tables changed', async ({
    skip,
  }) => {
    // PGlite has one session only.
    if (harness.backend === 'pglite') return skip();
    await sql(url, SHOP);
    const got: string[] = [];
    watch(async (text) => {
      if (!isSearch(text) || got.length > 0) return;
      got.push('asked');
      const other = new pg.Client({ connectionString: url });
      await other.connect();
      await plain.call(other, "SET lock_timeout = '300ms'");
      for (const table of ['klienci', 'zamowienia'])
        got.push(
          await plain.call(other, `ALTER TABLE ${table} ADD COLUMN nowa int`).then(
            () => `${table} changed`,
            (e: unknown) => (e as Error).message,
          ),
        );
      await other.end();
    });
    await expect(run()).rejects.toMatchObject({ reason: 'schema_changed' });
    restore();
    expect(got).toEqual(['asked', 'klienci changed', 'zamowienia changed']);
    expect(await sql(url, 'SELECT id FROM klienci')).toHaveLength(2);
  });

  it('a row of hers that comes meanwhile is deleted with the rest, and the search is made again', async () => {
    await sql(url, SHOP);
    let done = false;
    let searches = 0;
    watch(async (text, client) => {
      if (isSearch(text)) searches++;
      if (done || !text.startsWith('BEGIN ISOLATION LEVEL READ COMMITTED')) return;
      done = true;
      await plain.call(client, "INSERT INTO zamowienia VALUES (3, 1, 'nowe')");
      searches = 0;
    });
    const r = await run();
    restore();
    expect(done).toBe(true);
    expect(searches).toBeGreaterThan(0);
    expect(r.uncovered).toMatchObject([{ table: 'meta', rows: 1 }]);
    expect(await sql(url, 'SELECT id FROM zamowienia')).toEqual([{ id: 2 }]);
  });

  it('rows a person called hers are read again: what is not hers any more stays', async () => {
    await sql(url, `${SHOP} INSERT INTO meta VALUES (3, 'tez anna@example.pl');`);
    let done = false;
    watch(async (text, client) => {
      if (done || !text.startsWith('BEGIN ISOLATION LEVEL READ COMMITTED')) return;
      done = true;
      await plain.call(client, "UPDATE meta SET wartosc = 'nic' WHERE id = 1");
    });
    const r = await run('', false, [{ table: 'meta', column: 'wartosc', answer: 'hers' }]);
    restore();
    expect(r.steps.find((s) => s.table === 'meta')?.rows).toBe(1);
    expect(await sql(url, 'SELECT id FROM meta ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

describe('triggers on partitions', () => {
  const PARTED = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
    CREATE TABLE zamowienia (id int, rok int, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), kwota int, zmieniono timestamptz, PRIMARY KEY (id, rok)) PARTITION BY LIST (rok);
    CREATE TABLE z24 PARTITION OF zamowienia FOR VALUES IN (2024); CREATE TABLE z25 PARTITION OF zamowienia FOR VALUES IN (2025);
    INSERT INTO zamowienia VALUES (1, 2024, 1, NULL, 10), (2, 2025, 1, NULL, 20), (3, 2025, 2, 1, 250); CREATE TABLE dziennik (n int);`;
  const OWNER = 'tables: { zamowienia: { owner: [klient_id] } }\n';
  const trigger = (body: string, on: string): string =>
    `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body} END$$; CREATE TRIGGER licz ${on} FOR EACH ROW EXECUTE FUNCTION w();`;
  const orders = (): Promise<unknown[]> =>
    sql(url, 'SELECT id, klient_id, polecil_id, kwota FROM zamowienia ORDER BY id');

  it('a harmless one on the whole table, or on one partition, stops nothing and is named once', async () => {
    for (const table of ['zamowienia', 'z25']) {
      await sql(
        url,
        `DROP TABLE IF EXISTS zamowienia, klienci, dziennik; DROP FUNCTION IF EXISTS w(); ${PARTED}
         ${trigger('NEW.zmieniono := now(); RETURN NEW;', `BEFORE UPDATE ON ${table}`)}`,
      );
      const r = await run(OWNER);
      expect(r.sideEffects?.filter((f) => f.cause === 'trigger')).toEqual([
        { table: 'zamowienia', cause: 'trigger', trigger: 'licz', rows: null },
      ]);
      expect(await orders()).toEqual([{ id: 3, klient_id: 2, polecil_id: null, kwota: 250 }]);
    }
  });

  it.each([
    [
      'writes elsewhere',
      trigger('INSERT INTO dziennik VALUES (1); RETURN OLD;', 'AFTER DELETE ON z25'),
      { reason: 'unplanned_change', findings: [{ table: 'dziennik' }] },
    ],
    [
      'keeps the row',
      trigger('RETURN NULL;', 'BEFORE DELETE ON z25'),
      { reason: 'rows_stayed', findings: [{ table: 'zamowienia', rows: 1, trigger: 'licz' }] },
    ],
    [
      'rewrites the order of somebody else',
      trigger('NEW.kwota := 0; RETURN NEW;', 'BEFORE UPDATE ON z25'),
      {
        reason: 'unplanned_change',
        findings: [{ table: 'zamowienia', columns: ['kwota'], trigger: 'licz', others: 1 }],
      },
    ],
  ])('one that %s ends in a rollback that names it', async (_name, ddl, stop) => {
    await sql(url, `${PARTED} ${ddl}`);
    const before = await orders();
    await expect(run(OWNER)).rejects.toMatchObject(stop);
    expect(await orders()).toEqual(before);
    expect(await sql(url, 'SELECT n FROM dziennik')).toEqual([]);
  });

  it('tcn only sends a NOTIFY: allowed, and named as what it is', async ({ skip }) => {
    const there = await sql(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'tcn'");
    if (there.length === 0 || harness.backend === 'pglite') return skip();
    await sql(
      url,
      `${PARTED} CREATE EXTENSION tcn; CREATE TRIGGER licz AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION triggered_change_notification();`,
    );
    const r = await run(OWNER);
    expect(r.sideEffects).toContainEqual(
      expect.objectContaining({ cause: 'trigger', trigger: 'licz', notifies: true }),
    );
  });
});

it('an owner without administrator rights is not told about COPY only because dblink is installed', async ({
  skip,
}) => {
  const there = await sql(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'dblink'");
  if (there.length === 0 || harness.backend === 'pglite') return skip();
  const { asRole } = await import('./harness.js');
  await sql(
    url,
    `${SHOP} CREATE EXTENSION dblink; CREATE FUNCTION raport(t text) RETURNS void LANGUAGE plpgsql AS $$BEGIN EXECUTE t; END$$;`,
  );
  await asRole(
    harness,
    url,
    (role) =>
      `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role};`,
    async (at) => {
      const r = await new PostgresConnector({
        config: parseConnectorConfig(
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
          CONNECTOR_YAML,
        ).config,
        url: at,
        pii: { ...pii, datamap: undefined },
      }).delete('1', 'delete', { dryRun: true });
      expect(r.refusals?.map((f) => [f.function, f.outside])).toEqual([['raport', ['dblink']]]);
    },
  );
});
