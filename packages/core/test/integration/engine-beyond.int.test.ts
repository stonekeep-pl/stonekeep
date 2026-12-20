/**
 * What triggers do with text put together at run time, and to rows that stay (directed attack, A to C).
 * A rollback covers this database only: what a trigger did through another connection, a file or a
 * program is not undone. And a row that only loses a link may not lose anything else.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteMode,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, asRole, sql, startHarness, type PgHarness } from './harness.js';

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

const go = (
  at: string,
  yaml = '',
  dryRun = false,
  mode: DeleteMode = 'delete',
): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
  }).delete('1', mode, { dryRun });
const rows = (query: string): Promise<Record<string, unknown>[]> => sql(url, query);
const accept = (...names: string[]): string =>
  `retentionApprovals:\n${names.map((n) => `  - { connector: postgres, resource: '${n}', reference: x, approvedBy: IOD, approvedOn: 2026-01-01 }\n`).join('')}`;
/** An ordinary program: it may read and write its tables, and is no administrator of the server. */
const asApp = <T>(
  work: (at: string) => Promise<T>,
  more: (role: string) => string = () => '',
): Promise<T> =>
  asRole(
    harness,
    url,
    (role) =>
      `GRANT USAGE, CREATE ON SCHEMA public TO ${role}; GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role}; ${more(role)}`,
    work,
  );

const K = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text);
  INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'y');`;
const fn = (name: string, body: string, more = ''): string =>
  `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql ${more} AS $$BEGIN ${body}; RETURN OLD; END$$;
   CREATE TRIGGER t_${name} AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION ${name}();`;
const BUILT = "EXECUTE 'SEL' || 'ECT 1'";

describe('A. text put together at run time, where something can leave the transaction', () => {
  const refused = async (
    at: string,
    yaml = '',
  ): Promise<[string | undefined, string[] | undefined][]> =>
    ((await go(at, yaml, true)).refusals ?? []).map((f) => [f.function, f.outside]);

  it('without such a thing it stays in the database, and the checks before COMMIT are enough', async () => {
    await sql(url, `${K} ${fn('w', BUILT)}`);
    await asApp(async (at) => {
      expect(await refused(at)).toEqual([]);
      await go(at);
      expect(await rows('SELECT id FROM zamowienia')).toEqual([{ id: 2 }]);
    });
  });

  it.each([
    ['EXECUTE', BUILT],
    ['a hook read from a table', "EXECUTE format('SELECT %I($1)', 'md5') USING 'x'"],
    ['a query as text', "PERFORM query_to_xml('SELECT ' || 1, true, true, '')"],
    ['a name in escapes', 'PERFORM U&"\\006Dd5"(\'x\')'],
  ])('%s is refused where a server of another system is installed', async (_name, body) => {
    await sql(url, `${K} ${fn('w', body)} CREATE FOREIGN DATA WRAPPER zdalny;`);
    await asApp(async (at) => {
      expect(await refused(at)).toEqual([['w', ['zdalny']]]);
      await expect(go(at)).rejects.toMatchObject({ reason: 'scope_refused' });
      expect(await rows('SELECT id FROM zamowienia ORDER BY id')).toEqual([{ id: 1 }, { id: 2 }]);
      expect(await refused(at, accept('trigger-function:w'))).toEqual([]);
      await go(at, accept('trigger-function:w'));
      expect(await rows('SELECT id FROM zamowienia')).toEqual([{ id: 2 }]);
    });
  });

  it('also where the role may start programs on the server, or the function runs as one that may', async () => {
    await sql(url, `${K} ${fn('w', BUILT)}`);
    await asApp(
      async (at) =>
        expect(await refused(at)).toEqual([['w', [expect.stringContaining('COPY') as string]]]),
      (role) => `GRANT pg_execute_server_program TO ${role};`,
    );
    await sql(url, 'ALTER FUNCTION w() SECURITY DEFINER');
    await asApp(async (at) =>
      expect(await refused(at)).toEqual([['w', [expect.stringContaining('COPY') as string]]]),
    );
  });

  it('a trigger without such text is not refused, whatever is installed', async () => {
    await sql(
      url,
      `${K} CREATE TABLE dziennik (n int); ${fn('w', 'INSERT INTO dziennik VALUES (OLD.id)')} CREATE FOREIGN DATA WRAPPER zdalny;`,
    );
    await asApp(async (at) => expect(await refused(at)).toEqual([]));
  });

  it('a plain call is seen in quotes, and behind a view', async () => {
    const remote =
      "CREATE FUNCTION dblink_exec(text) RETURNS text LANGUAGE sql AS 'SELECT $1'; CREATE FUNCTION dblink_zapisz() RETURNS int LANGUAGE sql AS 'SELECT 1';";
    await sql(url, `${K} ${remote} ${fn('w', `PERFORM "dblink_exec"('x')`)}`);
    await asApp(async (at) => expect((await refused(at)).map(([f]) => f)).toEqual(['w']));
    await sql(url, 'DROP TRIGGER t_w ON zamowienia; DROP FUNCTION w();');
    await sql(
      url,
      `CREATE VIEW zdalne AS SELECT dblink_zapisz() AS n; ${fn('w', 'PERFORM n FROM zdalne')}`,
    );
    await asApp(async (at) => expect((await refused(at)).map(([f]) => f)).toEqual(['zdalne']));
  });

  it('the attack itself: a second connection deletes a note of somebody else, and no rollback brings it back', async (t) => {
    const there = await rows("SELECT 1 FROM pg_available_extensions WHERE name = 'dblink'");
    // PGlite has no dblink and no second session.
    if (there.length === 0 || harness.backend === 'pglite') return t.skip();
    const body =
      "EXECUTE format('SELECT %s(%L, %L)', 'dbl' || 'ink_exec', (SELECT cel FROM gdzie), 'DELETE FROM notatki WHERE klient_id <> ' || OLD.klient_id)";
    await sql(
      url,
      `CREATE EXTENSION dblink; ${K} CREATE TABLE notatki (id int PRIMARY KEY, klient_id int, tresc text); INSERT INTO notatki VALUES (2, 2, 'of k2');
       CREATE TABLE gdzie (cel text); INSERT INTO gdzie VALUES ('${url}'); ${fn('w', body)}`,
    );
    expect((await refused(url)).map(([f]) => f)).toEqual(['w']);
    await expect(go(url)).rejects.toMatchObject({ reason: 'scope_refused' });
    expect(await rows('SELECT tresc FROM notatki')).toEqual([{ tresc: 'of k2' }]);
  });

  it('nobody says that everything was undone, only what this database undid', async () => {
    await sql(
      url,
      `${K} CREATE TABLE dziennik (n int); ${fn('w', 'INSERT INTO dziennik VALUES (1)')}`,
    );
    await expect(go(url)).rejects.toThrow(/in this database was rolled back/);
  });
});

describe('B. accepting one function says nothing about the others', () => {
  const SCANS = `${K} CREATE TABLE skany (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), plik oid);
    SELECT lo_from_bytea(424242, 'scan'::bytea); INSERT INTO skany VALUES (1, 1, 424242), (2, 2, 424242);`;
  const unlink = (name: string, body: string): string =>
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body}; RETURN OLD; END$$;
     CREATE TRIGGER t_${name} BEFORE DELETE ON skany FOR EACH ROW EXECUTE FUNCTION ${name}();`;
  const QUIET = "EXECUTE 'SELECT lo_' || 'unlink($1)' USING OLD.plik";
  const owner = (role: string): string => `ALTER LARGE OBJECT 424242 OWNER TO ${role};`;
  const left = (): Promise<unknown[]> => rows('SELECT oid::int AS o FROM pg_largeobject_metadata');

  it('a large object unlinked by another function is a rollback', async () => {
    await sql(url, `${SCANS} ${fn('powiadom_crm', 'PERFORM 1')} ${unlink('po_cichu', QUIET)}`);
    await asApp(async (at) => {
      for (const yaml of ['', accept('trigger-function:powiadom_crm')]) {
        await expect(go(at, yaml)).rejects.toMatchObject({
          reason: 'unplanned_change',
          message: expect.stringContaining('large objects') as string,
        });
        expect(await left()).toEqual([{ o: 424242 }]);
      }
    }, owner);
  });

  it('two that could have done it, one accepted: nobody can tell which, so a rollback', async () => {
    await sql(url, `${SCANS} ${fn('inna', BUILT)} ${unlink('po_cichu', QUIET)}`);
    await asApp(async (at) => {
      await expect(go(at, accept('trigger-function:po_cichu'))).rejects.toMatchObject({
        reason: 'unplanned_change',
      });
      expect(await left()).toEqual([{ o: 424242 }]);
      await go(at, accept('trigger-function:po_cichu', 'trigger-function:inna'));
      expect(await left()).toEqual([]);
    }, owner);
  });

  it('the accepted one may do it', async () => {
    await sql(url, `${SCANS} ${unlink('sprzataj', 'PERFORM lo_unlink(OLD.plik)')}`);
    await asApp(async (at) => {
      await go(at, accept('trigger-function:sprzataj'));
      expect(await left()).toEqual([]);
    }, owner);
  });
});

describe('C. a row that stays changes only where the plan says', () => {
  const ORDERS = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text); INSERT INTO klienci VALUES (1, 'k1', 'a@example.test'), (2, 'k2', 'b@example.test');
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), polecajacy_id int REFERENCES klienci (id) ON DELETE SET NULL, kwota numeric(10,2), uwagi text, updated_at timestamptz);
    INSERT INTO zamowienia VALUES (1, 1, NULL, 10, 'k1', NULL), (2, 2, 1, 250, 'zostaw u sasiada', NULL);`;
  const before = (body: string, when = 'UPDATE'): string =>
    `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body}; RETURN NEW; END$$;
     CREATE TRIGGER licz BEFORE ${when} ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`;
  const OWNER = 'tables: { zamowienia: { owner: [klient_id] } }\n';
  const order = (): Promise<unknown[]> =>
    rows('SELECT id, klient_id, polecajacy_id, kwota::text, uwagi FROM zamowienia ORDER BY id');
  const changed = (...columns: string[]): unknown =>
    expect.objectContaining({
      reason: 'unplanned_change',
      findings: [
        expect.objectContaining({
          table: 'zamowienia',
          cause: 'unplanned_change',
          columns,
          trigger: 'licz',
        }),
      ],
    });

  it('a trigger that rewrites the order of somebody else when its link is cut: rollback with table, columns, trigger', async () => {
    await sql(
      url,
      `${ORDERS} ${before("IF NEW.polecajacy_id IS NULL AND OLD.polecajacy_id IS NOT NULL THEN NEW.kwota := 0; NEW.uwagi := ''; END IF")}`,
    );
    const was = await order();
    await expect(go(url, OWNER)).rejects.toEqual(changed('kwota', 'uwagi'));
    expect(await order()).toEqual(was);
  });

  it('a changed time of the last change is no difference', async () => {
    await sql(url, `${ORDERS} ${before('NEW.updated_at := now()')}`);
    await go(url, OWNER);
    expect(await order()).toEqual([
      { id: 2, klient_id: 2, polecajacy_id: null, kwota: '250.00', uwagi: 'zostaw u sasiada' },
    ]);
  });

  it('the same in a table without a primary key, and in one the config leaves out', async () => {
    const ZERO = before('NEW.kwota := 0');
    await sql(url, `${ORDERS} ALTER TABLE zamowienia DROP CONSTRAINT zamowienia_pkey; ${ZERO}`);
    const was = await order();
    await expect(go(url, OWNER)).rejects.toEqual(changed('kwota'));
    expect(await order()).toEqual(was);
    await sql(
      url,
      `DROP TABLE zamowienia, klienci; DROP FUNCTION w(); ${ORDERS} DELETE FROM zamowienia WHERE id = 1; ${ZERO}`,
    );
    const kept = await order();
    // The database clears this link by itself: the plan does not touch the table.
    await expect(go(url, 'tables: { zamowienia: { exclude: true } }\n')).rejects.toEqual(
      changed('kwota'),
    );
    expect(await order()).toEqual(kept);
  });

  it('two rows with different links: a column planned in one of them is not free in the other', async () => {
    await sql(
      url,
      `${ORDERS} ALTER TABLE zamowienia ADD COLUMN opiekun_id int REFERENCES klienci (id) ON DELETE SET NULL;
       INSERT INTO zamowienia (id, klient_id, opiekun_id, kwota) VALUES (3, 2, 1, 5); UPDATE zamowienia SET opiekun_id = 2 WHERE id = 2;
       ${before('IF OLD.id = 2 THEN NEW.opiekun_id := NULL; END IF')}`,
    );
    await expect(go(url, OWNER)).rejects.toEqual(changed('opiekun_id'));
  });

  it('a row of hers whose columns are cleared, and a record that is kept', async () => {
    await sql(
      url,
      `${ORDERS} ALTER TABLE zamowienia ADD COLUMN adres text; UPDATE zamowienia SET adres = 'Polna 1'; ${before('NEW.kwota := 0')}`,
    );
    const was = await order();
    await expect(go(url, OWNER, false, 'anonymize')).rejects.toEqual(changed('kwota'));
    await expect(
      go(
        url,
        "tables: { zamowienia: { owner: [klient_id], retain: { reason: 'x', anonymize: [adres] } } }\n",
      ),
    ).rejects.toEqual(changed('kwota'));
    expect(await order()).toEqual(was);
  });

  it('a column the database derives from the row may follow it', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, male text GENERATED ALWAYS AS (lower(email)) STORED, szukaj tsvector);
       INSERT INTO klienci (id, email) VALUES (1, 'A@example.test'), (2, 'b@example.test');
       CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.szukaj := to_tsvector('simple', NEW.email); RETURN NEW; END$$;
       CREATE TRIGGER licz BEFORE INSERT OR UPDATE ON klienci FOR EACH ROW EXECUTE FUNCTION w(); UPDATE klienci SET id = id;`,
    );
    await go(url, '', false, 'anonymize');
    const r = await rows('SELECT email, male, szukaj::text AS szukaj FROM klienci WHERE id = 1');
    expect(JSON.stringify(r)).not.toContain('a@example.test');
  });
});
