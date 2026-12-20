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
  `retentionApprovals:\n${names.map((n) => `  - { connector: postgres, resource: '${n}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`).join('')}`;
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
      const read = (await go(at, '', true)).refusals?.map(
        (f) => `trigger-function:${f.accept ?? ''}`,
      );
      expect(await refused(at, accept(...(read ?? [])))).toEqual([]);
      await go(at, accept(...(read ?? [])));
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

describe('B. large objects: what matters is which one changed', () => {
  const SCANS = `${K} CREATE TABLE skany (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), plik oid);
    SELECT lo_from_bytea(424242, repeat('x', 5000)::bytea); SELECT lo_from_bytea(424243, repeat('y', 5000)::bytea);
    INSERT INTO skany VALUES (1, 1, 424242), (2, 2, 424243);`;
  const unlink = (body: string): string =>
    `CREATE FUNCTION sprzataj() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body}; RETURN OLD; END$$;
     CREATE TRIGGER t BEFORE DELETE ON skany FOR EACH ROW EXECUTE FUNCTION sprzataj();`;
  const HERS = "EXECUTE 'SELECT lo_' || 'unlink($1)' USING OLD.plik";
  const owner = (role: string): string =>
    `ALTER LARGE OBJECT 424242 OWNER TO ${role}; ALTER LARGE OBJECT 424243 OWNER TO ${role};`;
  const left = (): Promise<unknown[]> =>
    rows('SELECT oid::int AS o, length(lo_get(oid)) AS n FROM pg_largeobject_metadata ORDER BY 1');
  const BOTH = [
    { o: 424242, n: 5000 },
    { o: 424243, n: 5000 },
  ];
  const ANY = accept('trigger-function:sprzataj');

  it('the one of her row may go with the row, and nobody has to accept anything', async () => {
    await sql(url, `${SCANS} ${unlink(HERS)}`);
    await asApp(async (at) => {
      await go(at);
      expect(await left()).toEqual([BOTH[1]]);
    }, owner);
  });

  it.each([
    ['another one as well', `${HERS}; PERFORM lo_unlink(424243)`],
    ['another one instead', 'PERFORM lo_unlink(424243)'],
    ['a piece of another one', `${HERS}; PERFORM lo_truncate(lo_open(424243, 131072), 10)`],
    ['the content of another one', `${HERS}; PERFORM lo_put(424243, 0, 'z')`],
    ['a new one', `${HERS}; PERFORM lo_create(0)`],
  ])('%s is a rollback, also when the function was accepted', async (_name, body) => {
    await sql(url, `${SCANS} ${unlink(body)}`);
    await asApp(async (at) => {
      for (const yaml of ['', ANY]) {
        await expect(go(at, yaml)).rejects.toMatchObject({
          reason: 'unplanned_change',
          message: expect.stringContaining('large objects') as string,
        });
        expect(await left()).toEqual(BOTH);
      }
    }, owner);
  });

  it('where the role cannot open the object, nobody can tell: a rollback', async () => {
    await sql(
      url,
      `${SCANS} ${unlink('PERFORM lo_unlink(OLD.plik)')} ALTER FUNCTION sprzataj() SECURITY DEFINER;`,
    );
    await asApp(async (at) => {
      await expect(go(at, ANY)).rejects.toMatchObject({ reason: 'unplanned_change' });
    });
    expect(await left()).toEqual(BOTH);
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

  it('a text that is only called like that, and a search index that vanishes, are differences', async () => {
    await sql(
      url,
      `${ORDERS} ALTER TABLE zamowienia ADD COLUMN updated_by_note text DEFAULT 'wazne', ADD COLUMN szukaj tsvector DEFAULT to_tsvector('simple', 'x');
       ${before("IF NEW.klient_id = 2 THEN NEW.updated_by_note := ''; NEW.szukaj := NULL; END IF")}`,
    );
    await expect(go(url, OWNER)).rejects.toEqual(changed('szukaj', 'updated_by_note'));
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

describe('a column that a trigger fills from others, accepted by name', () => {
  const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, email text, szukaj text, polecil_id int REFERENCES klienci (id) ON DELETE SET NULL);
    INSERT INTO klienci VALUES (1, 'anna@example.test', 'anna@example.test #1', NULL), (2, 'b@example.test', 'b@example.test #1', NULL);`;
  const fill = (text: string): string =>
    `CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.szukaj := ${text}; RETURN NEW; END$$;
     CREATE TRIGGER licz BEFORE UPDATE ON klienci FOR EACH ROW EXECUTE FUNCTION w();`;
  const SZUKAJ = accept('derived-column:klienci.szukaj');
  const search = (): Promise<unknown[]> => rows('SELECT id, szukaj FROM klienci ORDER BY id');

  it('filled from what is cleared, and with nothing around it: anonymous by itself, so no stop', async () => {
    await sql(url, `${PEOPLE} ${fill('NEW.email')}`);
    await go(url, '', false, 'anonymize');
    expect(JSON.stringify(await search())).not.toContain('anna');
  });

  it('without the acceptance: a stop that names the column', async () => {
    await sql(url, `${PEOPLE} ${fill("'klient ' || coalesce(NEW.email, '')")}`);
    await expect(go(url, '', false, 'anonymize')).rejects.toMatchObject({
      // The plan clears this column like any other text, and the trigger fills it again.
      reason: 'rows_stayed',
      findings: [{ table: 'klienci', columns: ['szukaj'], rows: 1, trigger: 'licz' }],
    });
  });

  it('with it: done, the result names the column, and nothing of hers is in it', async () => {
    await sql(url, `${PEOPLE} ${fill("'klient ' || coalesce(NEW.email, '')")}`);
    const r = await go(url, SZUKAJ, false, 'anonymize');
    expect(r.sideEffects).toContainEqual({
      table: 'klienci',
      cause: 'derived_column',
      columns: ['szukaj'],
      rows: 1,
      others: 0,
      trigger: 'licz',
    });
    expect(JSON.stringify(await search())).not.toContain('anna');
  });

  it.each([
    ['as it was', "OLD.email || ' #2'"],
    ['written for an address line', "replace(OLD.email, '@', '%40')"],
    ['a word of another cleared column', "split_part(OLD.email, '@', 1) || ' ' || OLD.email"],
  ])('her value still in it (%s): rollback, accepted or not', async (_name, text) => {
    await sql(url, `${PEOPLE} ${fill(text)}`);
    const was = await search();
    await expect(go(url, SZUKAJ, false, 'anonymize')).rejects.toMatchObject({
      reason: 'unplanned_change',
      findings: [{ table: 'klienci', columns: ['szukaj'], holds: true }],
    });
    expect(await search()).toEqual(was);
  });

  it('rows of other people whose link is cut are covered too, and counted', async () => {
    await sql(
      url,
      `${PEOPLE.replace(', polecil_id int REFERENCES klienci (id) ON DELETE SET NULL', '').replaceAll(', NULL)', ')')}
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), opis text);
       INSERT INTO zamowienia VALUES (1, 1, NULL, 'x'), (2, 2, 1, 'y'), (3, 2, 1, 'z');
       CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.opis := NEW.opis || '!'; RETURN NEW; END$$;
       CREATE TRIGGER licz BEFORE UPDATE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`,
    );
    const OWNER = 'tables: { zamowienia: { owner: [klient_id] } }\n';
    await expect(go(url, OWNER)).rejects.toMatchObject({
      findings: [{ table: 'zamowienia', columns: ['opis'], rows: 2, others: 2 }],
    });
    const r = await go(url, OWNER + accept('derived-column:zamowienia.opis'));
    expect(r.sideEffects).toContainEqual(
      expect.objectContaining({ cause: 'derived_column', rows: 2, others: 2 }),
    );
    expect(await rows('SELECT opis FROM zamowienia ORDER BY id')).toEqual([
      { opis: 'y!' },
      { opis: 'z!' },
    ]);
  });

  it('the acceptance of one column says nothing about another one in the orders of other people', async () => {
    await sql(
      url,
      `${PEOPLE.replace(', polecil_id int REFERENCES klienci (id) ON DELETE SET NULL', '').replaceAll(', NULL)', ')')}
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), opis text, uwaga text);
       INSERT INTO zamowienia VALUES (1, 1, NULL, 'x', ''), (2, 2, 1, 'y', ''), (3, 2, 1, 'z', '');
       CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.opis := NEW.opis || '!'; RETURN NEW; END$$;
       CREATE TRIGGER licz BEFORE UPDATE ON zamowienia FOR EACH ROW EXECUTE FUNCTION w();`,
    );
    const yaml =
      'tables: { zamowienia: { owner: [klient_id] } }\n' +
      accept('derived-column:zamowienia.uwaga');
    await expect(go(url, yaml)).rejects.toMatchObject({
      reason: 'unplanned_change',
      findings: [{ table: 'zamowienia', columns: ['opis'], rows: 2, others: 2 }],
    });
    expect(await rows('SELECT opis FROM zamowienia ORDER BY id')).toEqual([
      { opis: 'x' },
      { opis: 'y' },
      { opis: 'z' },
    ]);
  });

  it('another column of the same table is not covered', async () => {
    await sql(
      url,
      `${PEOPLE} ALTER TABLE klienci ADD COLUMN saldo int DEFAULT 5; ${fill('NEW.email; NEW.saldo := 0')}`,
    );
    await expect(go(url, SZUKAJ, false, 'anonymize')).rejects.toMatchObject({
      findings: [{ columns: ['saldo'] }],
    });
  });
});

it('somebody else who writes into such a row waits, and is not taken for a trigger', async (t) => {
  // PGlite has one session only.
  if (harness.backend === 'pglite') return t.skip();
  await sql(
    url,
    `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), kwota int);
     INSERT INTO zamowienia VALUES (1, 1, NULL, 1), (2, 2, 1, 250);
     CREATE FUNCTION nic() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM pg_sleep(0.4); RETURN OLD; END$$;
     CREATE TRIGGER wolno BEFORE DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION nic();`,
  );
  const run = go(url, 'tables: { zamowienia: { owner: [klient_id] } }\n');
  await new Promise((r) => setTimeout(r, 250));
  await sql(url, 'UPDATE zamowienia SET kwota = 300 WHERE id = 2');
  await run;
  expect(await rows('SELECT polecil_id, kwota FROM zamowienia')).toEqual([
    { polecil_id: null, kwota: 300 },
  ]);
});
