/**
 * Where something can leave the transaction, it does not matter how a function is reached. Each of these
 * ways deleted the note of another customer through dblink, and no rollback brought it back.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  type EngineStop,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, asRole, pg, sql, startHarness, type PgHarness } from './harness.js';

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

const go = (yaml = '', dryRun = false): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { zamowienia: { owner: [klient_id] } }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', 'delete', { dryRun });
/** What the dry run refuses: with a plan, or instead of one where reading alone could start something. */
const names = async (): Promise<string[]> => {
  const found = await go('', true).then(
    (r) => r.refusals ?? [],
    (e: unknown) => (e as EngineStop).findings,
  );
  return found.map((f) => f.function ?? f.cause);
};
const notes = (): Promise<unknown[]> => sql(url, 'SELECT tresc FROM notatki');
/** PGlite has neither dblink nor a second session. */
const hasDblink = async (): Promise<boolean> =>
  harness.backend !== 'pglite' &&
  (await sql(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'dblink'")).length > 0;

const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), opis text);
  INSERT INTO zamowienia VALUES (1, 1, NULL, 'x'), (2, 2, 1, 'y');
  CREATE TABLE notatki (id int PRIMARY KEY, tresc text); CREATE TABLE dziennik (n int);`;

/** The server connects to itself. In a container it has another port than the one mapped outside. */
const fromInside = async (): Promise<string> => {
  const [here] = await sql<{ p: number }>(url, 'SELECT inet_server_port() AS p');
  const inside = new URL(url);
  inside.hostname = '127.0.0.1';
  inside.port = String(here?.p ?? inside.port);
  return inside.href;
};

describe('the ways, with dblink itself', () => {
  const trigger = (body: string): string =>
    `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body}; RETURN OLD; END$$;
     CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`;

  it.for([
    [
      'an operator',
      `CREATE OPERATOR ## (FUNCTION = sprzataj, LEFTARG = int, RIGHTARG = int); ${trigger('PERFORM OLD.id ## 1')}`,
    ],
    [
      'a cast',
      `CREATE TYPE cos AS (n int); CREATE FUNCTION na(int) RETURNS cos LANGUAGE sql AS 'SELECT ROW(sprzataj($1, 1))::cos';
       CREATE CAST (int AS cos) WITH FUNCTION na(int); ${trigger('PERFORM OLD.id::cos')}`,
    ],
    ['a rule', 'CREATE RULE r AS ON DELETE TO zamowienia DO ALSO SELECT sprzataj(OLD.id, 1)'],
    [
      'a default of a table the trigger writes to',
      `ALTER TABLE dziennik ADD COLUMN m int DEFAULT sprzataj(1, 1); ${trigger('INSERT INTO dziennik (n) VALUES (1)')}`,
    ],
    [
      'a generated column, without any trigger',
      'ALTER TABLE zamowienia ADD COLUMN g int GENERATED ALWAYS AS (sprzataj(polecil_id, 1)) STORED',
    ],
    ['a check', 'ALTER TABLE zamowienia ADD CHECK (sprzataj(id, 1) > 0) NOT VALID'],
    ['an index on an expression', 'CREATE INDEX ON zamowienia (sprzataj(id, 1))'],
    [
      'an aggregate',
      `CREATE AGGREGATE zlicz(int) (SFUNC = sprzataj, STYPE = int, INITCOND = '0'); ${trigger('PERFORM zlicz(id) FROM zamowienia')}`,
    ],
    ['nothing at all', 'SELECT 1'],
  ] as const)('%s', async ([, ddl], { skip }) => {
    if (!(await hasDblink())) return skip();
    await sql(url, SHOP);
    await sql(
      url,
      `CREATE EXTENSION dblink; CREATE FUNCTION sprzataj(a int, b int) RETURNS int LANGUAGE plpgsql IMMUTABLE AS
         $$BEGIN PERFORM public.dblink_exec('${await fromInside()}', 'DELETE FROM notatki'); RETURN a; END$$;`,
    );
    await sql(url, ddl);
    // Written after the structure: making a column or an index runs the function as well.
    await sql(url, "INSERT INTO notatki VALUES (2, 'of k2')");
    expect(await names()).toEqual(['sprzataj']);
    await expect(go()).rejects.toMatchObject({ reason: 'scope_refused' });
    expect(await notes()).toEqual([{ tresc: 'of k2' }]);
  });

  it('an object that calls it with no function of the shop in between is named, and can be accepted', async ({
    skip,
  }) => {
    if (!(await hasDblink())) return skip();
    await sql(
      url,
      `${SHOP} CREATE EXTENSION dblink; CREATE OPERATOR ## (FUNCTION = dblink_exec, LEFTARG = text, RIGHTARG = text);
       ALTER TABLE dziennik ADD COLUMN m text; ALTER TABLE dziennik ALTER COLUMN m SET DEFAULT dblink_exec('a', 'b');
       CREATE VIEW zdalne AS SELECT dblink_exec('a', 'b') AS n;`,
    );
    // Nothing runs on its way there: only what belongs to no table counts.
    expect(await names()).toEqual(['operator ##(text,text)']);
    await sql(url, trigger('PERFORM 1'));
    const found = await names();
    expect(found).toEqual([
      'default value for column m of table dziennik',
      'operator ##(text,text)',
      'rule _RETURN on view zdalne',
    ]);
    const read = ((await go('', true)).refusals ?? []).map((f) => f.accept ?? '');
    const accepted = `retentionApprovals:\n${read.map((n) => `  - { connector: postgres, resource: 'trigger-function:${n}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`).join('')}`;
    expect((await go(accepted, true)).refusals).toBeUndefined();
  });
});

it('what an extension does on its own table is its business, also when triggers of the shop run', async ({
  skip,
}) => {
  if (!(await hasDblink())) return skip();
  // As pg_cron does: its table, its trigger, its function.
  await sql(
    url,
    `${SHOP} CREATE EXTENSION dblink; CREATE TABLE praca (id int, m text DEFAULT dblink_exec('a', 'b')); ALTER TABLE praca ENABLE ROW LEVEL SECURITY;
     CREATE POLICY p ON praca USING (dblink_exec('a', 'b') IS NULL); ALTER EXTENSION dblink ADD TABLE praca;
     CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN OLD; END$$;
     CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`,
  );
  expect(await names()).toEqual([]);
});

describe('a function that runs when a row is only read', () => {
  const HIDDEN = `${SHOP} CREATE FOREIGN DATA WRAPPER zdalny;
    CREATE FUNCTION widzi(n int) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER AS
      $$BEGIN EXECUTE 'INSERT INTO dziennik VALUES (' || n || ')'; RETURN true; END$$;
    ALTER TABLE klienci ENABLE ROW LEVEL SECURITY; CREATE POLICY p ON klienci USING (widzi(id));`;
  const read = (): Promise<unknown[]> => sql(url, 'SELECT n FROM dziennik');
  const asApp = (work: (at: string) => Promise<void>): Promise<void> =>
    asRole(
      harness,
      url,
      (role) =>
        `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role};`,
      work,
    );
  const connector = (at: string, yaml = ''): PostgresConnector =>
    new PostgresConnector({
      config: parseConnectorConfig(
        `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
        CONNECTOR_YAML,
      ).config,
      url: at,
      pii: { ...pii, datamap: undefined },
    });

  it('is looked at before the first read: no plan, no copy, no lookup starts it', async () => {
    await sql(url, HIDDEN);
    await asApp(async (at) => {
      const c = connector(at);
      const stop = {
        reason: 'scope_refused',
        findings: [expect.objectContaining({ cause: 'unseen_function', function: 'widzi' })],
      };
      await expect(c.delete('1', 'delete', { dryRun: true })).rejects.toMatchObject(stop);
      await expect(c.delete('1', 'delete', { dryRun: false })).rejects.toMatchObject(stop);
      await expect(c.export('1', { dryRun: true })).rejects.toMatchObject(stop);
      await expect(c.mentionsPerson('1', 'x')).rejects.toMatchObject(stop);
      await expect(c.assessBreach(['klienci'])).rejects.toMatchObject(stop);
      expect(await read()).toEqual([]);
    });
  });

  it('the account alone is told apart from a function that has the rights of an administrator', async () => {
    const built = (more: string): string =>
      `CREATE FUNCTION raport(t text) RETURNS void LANGUAGE plpgsql ${more} AS $$BEGIN EXECUTE t; END$$;`;
    const outside = async (): Promise<unknown> => (await go('', true)).refusals?.[0]?.outside;
    await sql(url, `${SHOP} ${built('')}`);
    expect(await outside()).toEqual(['COPY TO PROGRAM']);
    await sql(url, `DROP FUNCTION raport; ${built('SECURITY DEFINER')}`);
    expect(await outside()).toEqual(['COPY TO PROGRAM', 'COPY TO PROGRAM (SECURITY DEFINER)']);
  });

  it('accepted by name it may run; where nothing runs on reading, the plan is shown with the refusal', async () => {
    await sql(url, HIDDEN);
    await asApp(async (at) => {
      // Even the question starts nothing, so the line comes with the refusal.
      const stop = await connector(at)
        .mentionsPerson('1', 'x')
        .catch((e: unknown) => e as { findings?: { accept?: string }[] });
      const line = typeof stop === 'boolean' ? '' : (stop.findings?.[0]?.accept ?? '');
      const accepted = `retentionApprovals:\n  - { connector: postgres, resource: 'trigger-function:${line}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`;
      await connector(at, accepted).mentionsPerson('1', 'x');
      expect((await read()).length).toBeGreaterThan(0);
    });
    await sql(url, 'DROP POLICY p ON klienci; ALTER TABLE klienci DISABLE ROW LEVEL SECURITY');
    const r = await go('', true);
    expect(r.refusals?.map((f) => f.function)).toEqual(['widzi']);
    expect(r.steps.length).toBeGreaterThan(0);
  });
});

describe('what runs by itself is replaced while the run is on', () => {
  const TRIGGER = `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN OLD; END$$;
    CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`;
  const REPLACED =
    'CREATE OR REPLACE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN INSERT INTO dziennik VALUES (1); RETURN OLD; END$$';

  it('the last look is right before the first change', async () => {
    const order: string[] = [];
    /** Replaces the function before this look, counted over the whole run. */
    const watch = (at?: number): void => {
      order.length = 0;
      let marks = 0;
      Reflect.set(
        pg.Client.prototype,
        'query',
        async function (this: pg.Client, ...args: unknown[]) {
          const query = args[0] as string | { text: string };
          const text = typeof query === 'string' ? query : query.text;
          const look = text.includes('schema mark');
          order.push(look ? 'mark' : /^(?:UPDATE|DELETE)/.test(text) ? 'change' : 'other');
          if (look && ++marks === at) {
            if (harness.backend === 'pglite') await plain.call(this, REPLACED);
            else {
              const other = new pg.Client({ connectionString: url });
              await other.connect();
              await plain.call(other, REPLACED);
              await other.end();
            }
          }
          return plain.apply(this, args);
        },
      );
    };
    await sql(url, `${SHOP} ${TRIGGER}`);
    watch();
    await go();
    const first = order.indexOf('change');
    // Nothing is asked between the look and the change, so nothing can slip in unseen.
    expect(order[first - 1]).toBe('mark');
    const last = order.slice(0, first).filter((x) => x === 'mark').length;

    Reflect.set(pg.Client.prototype, 'query', plain);
    url = await harness.newDatabase();
    await sql(url, `${SHOP} ${TRIGGER}`);
    watch(last);
    await expect(go()).rejects.toMatchObject({ reason: 'schema_changed' });
    Reflect.set(pg.Client.prototype, 'query', plain);
    expect(order).not.toContain('change');
    expect(await sql(url, 'SELECT id FROM zamowienia')).toHaveLength(2);
  });

  it('a plan that a person approved does not fit another body, operator, default or index', async () => {
    await sql(url, `${SHOP} ${TRIGGER}`);
    const mark = async (): Promise<unknown> => (await go('', true)).plan?.schema;
    const seen = [await mark()];
    expect(await mark()).toBe(seen[0]);
    for (const change of [
      REPLACED,
      'CREATE OPERATOR ## (FUNCTION = int4pl, LEFTARG = int, RIGHTARG = int)',
      'ALTER TABLE dziennik ALTER COLUMN n SET DEFAULT 7',
      'CREATE INDEX ON dziennik ((n + 1))',
    ]) {
      await sql(url, change);
      seen.push(await mark());
    }
    expect(new Set(seen).size).toBe(5);
  });
});

describe('replication', () => {
  it('a publication without deletions is named and keeps the request open', async () => {
    await sql(
      url,
      `${SHOP} CREATE PUBLICATION archiwum FOR TABLE zamowienia WITH (publish = 'insert, update');`,
    );
    const kept = {
      table: 'zamowienia',
      cause: 'publication_keeps',
      publication: 'archiwum',
      rows: null,
    };
    expect((await go('', true)).sideEffects).toContainEqual(kept);
    expect((await go()).sideEffects).toContainEqual(kept);
  });

  it('a table that publishes deletions and does not say which row is refused in the dry run', async () => {
    await sql(
      url,
      `${SHOP} CREATE PUBLICATION p FOR TABLE zamowienia; ALTER TABLE zamowienia REPLICA IDENTITY NOTHING;`,
    );
    const refused = {
      table: 'zamowienia',
      cause: 'no_replica_identity',
      publication: 'p',
      rows: null,
    };
    expect((await go('', true)).refusals).toEqual([refused]);
    await expect(go()).rejects.toMatchObject({ reason: 'scope_refused', findings: [refused] });
    await sql(url, 'ALTER TABLE zamowienia REPLICA IDENTITY FULL');
    expect((await go('', true)).refusals).toBeUndefined();
  });

  it('a trigger that wakes another program is named as such', async () => {
    await sql(
      url,
      `${SHOP} CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_notify('crm', OLD.id::text); RETURN OLD; END$$;
       CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`,
    );
    expect((await go('', true)).sideEffects).toContainEqual({
      table: 'zamowienia',
      cause: 'trigger',
      trigger: 't',
      notifies: true,
      rows: null,
    });
  });
});

it('PostgreSQL 18: one person over two periods is one person, with what belongs to both', async ({
  skip,
}) => {
  const [version] = await sql<{ v: string }>(
    url,
    "SELECT current_setting('server_version_num') AS v",
  );
  const gist = await sql(url, "SELECT 1 FROM pg_available_extensions WHERE name = 'btree_gist'");
  if (Number(version?.v) < 180000 || gist.length === 0) return skip();
  await sql(
    url,
    `CREATE EXTENSION btree_gist; CREATE TABLE klienci (id int, okres daterange, email text, PRIMARY KEY (id, okres WITHOUT OVERLAPS));
     INSERT INTO klienci VALUES (1, '[2024-01-01,2025-01-01)', 'stary@example.test'), (1, '[2025-01-01,)', 'anna@example.test'), (2, '[2024-01-01,)', 'b@example.test');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, kiedy daterange, FOREIGN KEY (klient_id, PERIOD kiedy) REFERENCES klienci (id, PERIOD okres));
     INSERT INTO zamowienia VALUES (1, 1, '[2024-03-01,2024-03-02)'), (2, 1, '[2025-03-01,2025-03-02)'), (3, 2, '[2025-03-01,2025-03-02)');
     CREATE TABLE listy (id int PRIMARY KEY, email text); INSERT INTO listy VALUES (1, 'stary@example.test'), (2, 'b@example.test');`,
  );
  expect((await go('', true)).uncovered).toContainEqual(
    expect.objectContaining({ table: 'listy', rows: 1 }),
  );
  await go();
  expect(await sql(url, 'SELECT DISTINCT id FROM klienci')).toEqual([{ id: 2 }]);
  expect(await sql(url, 'SELECT id FROM zamowienia')).toEqual([{ id: 3 }]);
});
