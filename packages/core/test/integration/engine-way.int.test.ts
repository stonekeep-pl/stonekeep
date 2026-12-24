/**
 * `audyt(t)` sends its argument away only when it holds an address. It was accepted while its one caller
 * passed a name. Whatever makes an address reach it later has to ask again, and what has nothing to do with
 * it may not.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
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

const run = (lines: readonly string[] = [], subject = '1'): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${
        lines.length === 0
          ? ''
          : `retentionApprovals:\n${lines.map((n) => `  - { connector: postgres, resource: 'trigger-function:${n}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`).join('')}`
      }`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete(subject, 'delete', { dryRun: true });
const lines = async (): Promise<string[]> =>
  ((await run()).refusals ?? []).map((f) => f.accept ?? '');

const caller = (body: string): string =>
  `CREATE OR REPLACE FUNCTION po_usunieciu() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${body} RETURN OLD; END$$;`;
const SHOP = `
  CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text);
  INSERT INTO klienci VALUES (1, 'Ola', 'ola@sklep.pl'), (2, 'Jan', 'jan@sklep.pl');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), opis text);
  INSERT INTO zamowienia VALUES (10, 1, 'x');
  CREATE TABLE produkty (id int PRIMARY KEY, nazwa text);
  CREATE DOMAIN wpis AS text;
  CREATE TABLE dziennik (n serial, kto wpis, kiedy date);
  CREATE VIEW ostatni AS SELECT imie AS co FROM klienci;
  CREATE FOREIGN DATA WRAPPER zdalny;
  CREATE FUNCTION audyt(t text) RETURNS boolean LANGUAGE plpgsql AS $$BEGIN IF t LIKE '%@%' THEN PERFORM http_post(t); END IF; RETURN true; END$$;
  ${caller('PERFORM audyt(OLD.imie); INSERT INTO dziennik (kto) VALUES (OLD.imie); PERFORM co FROM ostatni;')}
  CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION po_usunieciu();`;

beforeEach(async () => {
  url = await harness.newDatabase();
  await sql(url, SHOP);
});

describe('what can bring something else to an accepted function asks again', () => {
  it.each([
    [
      'another text of the trigger that calls it',
      caller(
        'PERFORM audyt(OLD.email); INSERT INTO dziennik (kto) VALUES (OLD.imie); PERFORM co FROM ostatni;',
      ),
    ],
    [
      'a view that the trigger reads',
      'CREATE OR REPLACE VIEW ostatni AS SELECT email AS co FROM klienci',
    ],
    [
      'a check of a domain, in a table the trigger writes to',
      'ALTER DOMAIN wpis ADD CONSTRAINT w CHECK (audyt(VALUE))',
    ],
    [
      'a default in a table the trigger writes to',
      "ALTER TABLE dziennik ADD COLUMN slad boolean DEFAULT audyt('x@y.pl')",
    ],
    [
      'a trigger on a table the trigger writes to',
      `CREATE FUNCTION dalej() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM audyt(NEW.kto); RETURN NEW; END$$;
       CREATE TRIGGER d AFTER INSERT ON dziennik FOR EACH ROW EXECUTE FUNCTION dalej()`,
    ],
    [
      'a check of a table the trigger writes to',
      'ALTER TABLE dziennik ADD CONSTRAINT k CHECK (audyt(kto)) NOT VALID',
    ],
    [
      'a trigger on a table that her rows lead to',
      `CREATE FUNCTION zam() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM audyt(OLD.opis); RETURN OLD; END$$;
       CREATE TRIGGER z AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION zam()`,
    ],
    [
      'a trigger switched on again, or to run always',
      'ALTER TABLE klienci ENABLE ALWAYS TRIGGER t',
    ],
  ])('%s', async (_name, change) => {
    const was = await lines();
    expect(was).toHaveLength(1);
    expect((await run(was)).refusals).toBeUndefined();
    await sql(url, change);
    const now = (await run(was)).refusals ?? [];
    expect(now).toMatchObject([{ function: 'audyt', accepted: 'changed' }]);
    expect((await run(now.map((f) => f.accept ?? ''))).refusals).toBeUndefined();
  });
});

describe('what has nothing to do with it does not ask', () => {
  it.each([
    [
      'another column of a table nobody goes through',
      'ALTER TABLE produkty ADD COLUMN cena numeric',
    ],
    [
      'a trigger elsewhere',
      `CREATE FUNCTION obok() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.nazwa := upper(NEW.nazwa); RETURN NEW; END$$;
       CREATE TRIGGER o BEFORE INSERT ON produkty FOR EACH ROW EXECUTE FUNCTION obok()`,
    ],
    [
      'a new function nobody calls',
      'CREATE FUNCTION nowa() RETURNS int LANGUAGE sql AS $$SELECT 1$$',
    ],
    ['new rows', "INSERT INTO klienci VALUES (3, 'Iga', 'iga@sklep.pl')"],
    ['an ordinary index', 'CREATE INDEX ON klienci (email)'],
  ])('%s', async (_name, change) => {
    const was = await lines();
    await sql(url, change);
    expect((await run(was)).refusals).toBeUndefined();
  });

  it('another person: one has orders and the other has none', async () => {
    const was = await lines();
    expect((await run(was, '2')).refusals).toBeUndefined();
  });
});

describe('a function whose body the server keeps in its own form (BEGIN ATOMIC)', () => {
  beforeEach(async (ctx) => {
    const old = await sql(
      url,
      'CREATE FUNCTION jest() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END',
    ).then(
      () => false,
      () => true,
    );
    if (old)
      ctx.skip('BEGIN ATOMIC exists from PostgreSQL 14, so no function of 13 has such a body.');
  });
  const names = async (): Promise<(string | undefined)[]> =>
    ((await run()).refusals ?? []).map((f) => f.function);
  const FAR = `CREATE SERVER daleko FOREIGN DATA WRAPPER zdalny; CREATE FOREIGN TABLE zdalne_log (x text) SERVER daleko;`;

  it('is refused where it writes to a table on another server', async () => {
    await sql(
      url,
      `${FAR} CREATE FUNCTION wyslij(x text) RETURNS void LANGUAGE sql BEGIN ATOMIC INSERT INTO zdalne_log VALUES (x); END;
       CREATE FUNCTION zam() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN PERFORM wyslij(OLD.opis); RETURN OLD; END$$;
       CREATE TRIGGER z AFTER DELETE ON zamowienia FOR EACH ROW EXECUTE FUNCTION zam();`,
    );
    // By its name, like every function, and not as "function wyslij(text)".
    expect(await names()).toEqual(['audyt', 'wyslij']);
  });

  it('what it calls is followed', async () => {
    await sql(
      url,
      `CREATE FUNCTION glebiej() RETURNS int LANGUAGE sql AS 'SELECT 1'; CREATE FUNCTION pomoc() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT glebiej(); END;
       CREATE OR REPLACE FUNCTION audyt(t text) RETURNS boolean LANGUAGE plpgsql AS $$BEGIN IF t LIKE '%@%' THEN PERFORM http_post(t); END IF; RETURN pomoc() = 1; END$$;`,
    );
    const was = await lines();
    expect((await run(was)).refusals).toBeUndefined();
    await sql(url, "CREATE OR REPLACE FUNCTION glebiej() RETURNS int LANGUAGE sql AS 'SELECT 2'");
    expect((await run(was)).refusals).toMatchObject([{ function: 'audyt', accepted: 'changed' }]);
  });

  it('another text of its own asks again, and the reason is not a wrong one', async () => {
    const body = (n: string): string =>
      `CREATE OR REPLACE FUNCTION wyslij(x text) RETURNS void LANGUAGE sql BEGIN ATOMIC INSERT INTO zdalne_log VALUES (x || '${n}'); END;`;
    await sql(url, `${FAR} ${body('1')}`);
    const was = (await run()).refusals ?? [];
    expect(was.map((f) => [f.function, f.blind === true])).toEqual([
      ['audyt', false],
      ['wyslij', false],
    ]);
    const said = was.map((f) => f.accept ?? '');
    await sql(url, body('2'));
    expect((await run(said)).refusals).toMatchObject([{ function: 'wyslij', accepted: 'changed' }]);
  });
});

it('a function that only prepares what is passed on is followed', async () => {
  await sql(
    url,
    `CREATE FUNCTION oczysc(t text) RETURNS text LANGUAGE sql AS 'SELECT left(t, 1)';
     ${caller('PERFORM audyt(oczysc(OLD.email));')}`,
  );
  const was = await lines();
  expect((await run(was)).refusals).toBeUndefined();
  await sql(
    url,
    "CREATE OR REPLACE FUNCTION oczysc(t text) RETURNS text LANGUAGE sql AS 'SELECT t'",
  );
  expect((await run(was)).refusals).toMatchObject([{ function: 'audyt', accepted: 'changed' }]);
});

it('the function behind an operator of the shop is followed', async () => {
  await sql(
    url,
    `CREATE FUNCTION mniej(a int, b int) RETURNS boolean LANGUAGE sql AS 'SELECT a < b'; CREATE OPERATOR <<< (FUNCTION = mniej, LEFTARG = int, RIGHTARG = int);
     ${caller('IF OLD.id <<< 0 THEN PERFORM audyt(OLD.imie); END IF;')}`,
  );
  const was = await lines();
  expect((await run(was)).refusals).toBeUndefined();
  await sql(
    url,
    "CREATE OR REPLACE FUNCTION mniej(a int, b int) RETURNS boolean LANGUAGE sql AS 'SELECT a <= b'",
  );
  expect((await run(was)).refusals).toMatchObject([{ function: 'audyt', accepted: 'changed' }]);
});

describe('the line and the result', () => {
  it('are the same in another database with other object ids', async () => {
    const was = await lines();
    url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE zajmuje (a int); CREATE FUNCTION zajmuje() RETURNS int LANGUAGE sql AS 'SELECT 1'; DROP TABLE zajmuje; DROP FUNCTION zajmuje; ${SHOP}`,
    );
    expect(await lines()).toEqual(was);
  });

  it('every run names an accepted function whose way holds a text made at run time', async () => {
    const was = await lines();
    expect((await run(was)).trusted).toEqual([{ function: 'audyt' }]);
    await sql(
      url,
      caller(
        "EXECUTE 'SELECT audyt($1)' USING OLD.imie; INSERT INTO dziennik (kto) VALUES (OLD.imie);",
      ),
    );
    // The text is fixed, so the caller itself is not refused. Who reads it has to see that it is one.
    const now = (await run(was)).refusals ?? [];
    expect(now).toMatchObject([{ function: 'audyt', accepted: 'changed', blind: true }]);
    const r = await run(now.map((f) => f.accept ?? ''));
    expect(r.refusals).toBeUndefined();
    expect(r.trusted).toEqual([{ function: 'audyt', blind: true }]);
  });
});
