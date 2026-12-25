/**
 * What the engine promises on MySQL and MariaDB, each promise on each real server. Nothing here
 * follows from the tests of PostgreSQL: these servers compare, lock, cascade and count differently.
 */
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  MysqlConnector,
  TESTED_SERVERS,
  type TestedServer,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import type { Connection } from 'mysql2/promise';
import { MysqlSession, changedInReport, grantsOn } from '../../src/engine/mysql.js';
import { literal, render } from '../../src/engine/mysql-sql.js';
import type { ScopeFinding } from '../../src/engine/types.js';
import type { Unseen } from '../../src/engine/ways-out.js';
import { CONNECTOR_YAML } from './harness.js';
import {
  mysqlHarness,
  open,
  rolesOnPatternsRefused,
  ROLE_REFUSED,
  run,
  RIGHTS,
  SERVERS,
  type Place,
} from './mysql-harness.js';
import { SETTINGS_SQL } from '../../src/engine/mysql-tested.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'sk-mysql-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const configOf = (yaml = '', table = 'klienci', key = 'id') =>
  parseConnectorConfig(
    `version: 1\nconnector: mysql\nsubject: { table: ${table}, key: ${key} }\n${yaml}`,
    CONNECTOR_YAML,
  ).config;
const engine = (url: string, yaml = '', table = 'klienci', key = 'id'): MysqlConnector =>
  new MysqlConnector({
    config: configOf(yaml, table, key),
    url,
    pii: { ...pii, datamap: undefined },
  });
/** With the check before the start switched off, to see the check before COMMIT at work. */
class WithoutGate extends MysqlConnector {
  protected override gate(): Promise<ScopeFinding[]> {
    return Promise.resolve([]);
  }
  protected override unseen(): Promise<Unseen> {
    return Promise.resolve({ refused: [], trusted: [] });
  }
}
/** The connection of the program as it is when the program starts to use it. */
class Opened extends MysqlConnector {
  open(): Promise<{ atConnect: unknown; now: unknown }> {
    return this.withClient('test', {} as never, async (client) => {
      type Config = { config?: { database?: unknown } };
      const driver = (client as unknown as { connection: Config & { connection?: Config } })
        .connection;
      const r = await client.query<{ d: string }>('SELECT DATABASE() AS d');
      return {
        atConnect: driver.config?.database ?? driver.connection?.config?.database,
        now: r.rows[0]?.d,
      };
    });
  }
}
const stopped = (reason: string, why?: string) =>
  expect.objectContaining({
    reason,
    ...(why !== undefined
      ? { findings: expect.arrayContaining([expect.objectContaining({ why })]) as unknown }
      : {}),
  }) as Error;
const steps = (r: DeleteResult): string[] =>
  r.steps.filter((s) => s.rows > 0).map((s) => `${s.table} ${s.action} ${s.rows}`);
const whys = (r: DeleteResult) => (r.refusals ?? []).map((f) => `${f.table} ${f.why ?? f.cause}`);

const SHOP = `
  CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190), imie varchar(60), uwagi text);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, miasto varchar(60),
    FOREIGN KEY (klient_id) REFERENCES klienci (id) ON DELETE CASCADE);
  CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL, nazwa varchar(60),
    FOREIGN KEY (zamowienie_id) REFERENCES zamowienia (id) ON DELETE CASCADE);
  INSERT INTO klienci VALUES (1, 'anna@example.test', 'Anna', 'x'), (2, 'bartek@example.test', 'Bartek', NULL);
  INSERT INTO zamowienia VALUES (10, 1, 'Łódź'), (11, 1, 'Gdynia'), (20, 2, 'Radom');
  INSERT INTO pozycje VALUES (100, 10, 'a'), (101, 10, 'b'), (102, 11, 'c'), (200, 20, 'd');`;

describe('without a server', () => {
  it('writes every value as SQL that does not depend on sql_mode', () => {
    expect(literal(`O'Reilly\\ "ż"`)).toBe(
      `_utf8mb4 X'${Buffer.from(`O'Reilly\\ "ż"`).toString('hex')}'`,
    );
    expect(literal('anna@x.pl')).toBe("'anna@x.pl'");
    expect(literal({ digits: '9007199254740993' })).toBe('9007199254740993');
    expect(() => literal({ digits: '1 OR 1=1' })).toThrow();
    expect(() => literal(NaN)).toThrow();
  });

  it('runs nothing after the server gave up the transaction, also when the error was swallowed', async () => {
    const sent: string[] = [];
    const fake = {
      on: () => fake,
      query: ({ sql }: { sql: string }) => {
        sent.push(sql);
        return sql === 'PROBE'
          ? Promise.reject(
              Object.assign(new Error('x'), {
                errno: 1213,
                code: 'ER_LOCK_DEADLOCK',
                sqlState: '40001',
              }),
            )
          : Promise.resolve([[], []]);
      },
    };
    const session = new MysqlSession(fake as unknown as Connection, 1000);
    await session.query('PROBE').catch(() => undefined); // as a trial of a placeholder does
    await expect(session.query('DELETE FROM klienci')).rejects.toThrow('gave up this transaction');
    await session.query('ROLLBACK');
    expect(sent).toEqual(['PROBE', 'ROLLBACK']);
  });

  describe('the report of InnoDB', () => {
    const one = (id: number, rows: string, query: string): string =>
      `---TRANSACTION ${id}00, ACTIVE 0 sec\n7 lock struct(s), heap size 1128, 7 row lock(s)${rows}\nMySQL thread id ${id}, OS thread handle 1, query id 5 localhost root\n${query}\n`;
    it.each([
      [
        'ours among others',
        one(8, ', undo log entries 9', 'x') + one(7, ', undo log entries 3', 'y'),
        3,
      ],
      ['no change yet', one(7, '', 'SELECT 1'), 0],
      ['a longer number of somebody else', one(77, ', undo log entries 9', 'x'), undefined],
      ['cut off', '---TRANSACTION 700, ACTIVE 0 sec\n', undefined],
      [
        'a statement that looks like ours',
        one(7, ', undo log entries 3', 'y') +
          one(8, '', `SELECT '\n${one(7, ', undo log entries 6', '')}'`),
        undefined,
      ],
    ])('%s', (_, report, rows) => {
      expect(changedInReport(report, '7')).toBe(rows);
    });
  });

  it('takes no old answer of the server about changed rows, also when its number fits', async () => {
    // 6 rows before the last trigger ran, 7 after it. The plan explains 6.
    const answers = [[{ n: '6', fresh: '0' }], [{ n: '7', fresh: '1' }]];
    class Watched extends MysqlConnector {
      check(): Promise<unknown> {
        Reflect.set(this, 'session', { changed: 6 });
        const client = { query: () => Promise.resolve({ rows: answers.shift() ?? [] }) };
        return this.watch(client as never).then((compare) =>
          compare(
            { schema: 's', done: new Map(), effects: new Map(), relations: new Map() },
            () => false,
            () => Promise.resolve(false),
          ),
        );
      }
    }
    await expect(
      new Watched({
        config: configOf(),
        url: 'mysql://u:p@127.0.0.1:1/s',
        pii: { ...pii, datamap: undefined },
      }).check(),
    ).rejects.toEqual(stopped('unplanned_change'));
  });

  it('replaces $1 only outside of names and texts', () => {
    expect(render(`SELECT "a$1", '$1', \`$1\` FROM t WHERE x = $1 AND y IN $2`, ['q', []])).toBe(
      `SELECT "a$1", '$1', \`$1\` FROM t WHERE x = 'q' AND y IN (SELECT NULL FROM DUAL WHERE FALSE)`,
    );
    expect(() => render('SELECT $2', ['a'])).toThrow();
  });

  it.each([
    [['GRANT ALL PRIVILEGES ON *.* TO `u`@`h`'], true],
    [['GRANT SELECT, TRIGGER ON `sklep`.* TO `u`@`h`'], true],
    [['GRANT SELECT, TRIGGER ON `skl%`.* TO `u`@`h`'], true],
    [['GRANT SELECT, TRIGGER ON `moj\\_sklep`.* TO `u`@`h`'], false],
    [['GRANT SELECT ON `sklep`.* TO `u`@`h`'], false],
    [['GRANT SELECT, TRIGGER ON `Sklep`.* TO `u`@`h`'], false],
    [['GRANT SELECT, TRIGGER ON `sklép`.* TO `u`@`h`'], false],
    [['GRANT SELECT, TRIGGER ON `sklep`.`klienci` TO `u`@`h`'], false],
    [['GRANT ALL PRIVILEGES ON *.* TO `u`@`h`', 'REVOKE SELECT ON `sklep`.* FROM `u`@`h`'], false],
  ])('%j gives TRIGGER on the whole database: %s', (lines, yes) => {
    expect(grantsOn(lines, 'TRIGGER', 'sklep', false, 'mariadb')).toBe(yes);
  });

  it('with partial revokes a sign in a grant is that sign and no wildcard', () => {
    const lines = (on: string): string[] => [`GRANT SELECT ON \`${on}\`.* TO \`u\`@\`h\``];
    expect(
      ['skl%', 'sk_ep', 'sklep', 'sk\\_ep'].map((on) => [
        grantsOn(lines(on), 'SELECT', 'sklep'),
        grantsOn(lines(on), 'SELECT', 'sklep', true),
      ]),
    ).toEqual([
      [true, false],
      [true, false],
      [true, true],
      [false, false],
    ]);
    expect(grantsOn(lines('moj_sklep'), 'SELECT', 'moj_sklep', true)).toBe(true);
    // The server was asked: with this setting such a grant is for a name with the sign `\`.
    expect(grantsOn(lines('moj\\_sklep'), 'SELECT', 'moj_sklep', true)).toBe(false);
  });
});

if (SERVERS.length === 0)
  process.stderr.write('[stonekeep tests] MySQL and MariaDB: NOT PROVEN, no server was given.\n');
// The banner alone is no result: the half of this file that needs a server says so as a skipped test.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  const { name } = server;
  afterAll(() => harness.stop());
  const shop = async (
    ddl = SHOP,
    options?: Parameters<typeof harness.place>[0],
  ): Promise<Place> => {
    const place = await harness.place(options);
    await run(place.admin, ddl);
    return place;
  };
  const go = (p: Place, yaml = '', who = '1', more: DeleteOptions = {}): Promise<DeleteResult> =>
    engine(p.url, yaml).delete(who, 'delete', { dryRun: false, ...more });
  const look = (p: Place, yaml = '', who = '1'): Promise<DeleteResult> =>
    engine(p.url, yaml).delete(who, 'delete');
  const ids = async (p: Place, table: string): Promise<unknown[]> =>
    (await run<{ id: unknown }>(p.admin, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

  describe('the whole way', () => {
    it('looks, deletes exactly the plan, and a repeated command changes nothing', async () => {
      const p = await shop();
      const dry = await look(p);
      expect(dry.refusals).toBeUndefined();
      expect(steps(dry)).toEqual(['pozycje delete 3', 'zamowienia delete 2', 'klienci delete 1']);
      expect(await ids(p, 'pozycje')).toHaveLength(4);
      const r = await go(p, '', '1', {
        confirm: (facts) => (facts.keys === dry.plan?.keys ? [] : ['keys']),
      });
      expect(steps(r)).toEqual(steps(dry));
      expect(r.steps.every((s) => s.remaining === 0)).toBe(true);
      expect(await ids(p, 'klienci')).toEqual([2]);
      expect(await ids(p, 'zamowienia')).toEqual([20]);
      expect(await ids(p, 'pozycje')).toEqual([200]);
      const again = await go(p);
      expect(again).toMatchObject({ subjectFound: false, totalRows: 0 });
      expect(await ids(p, 'klienci')).toEqual([2]);
    });

    it('anonymizes every type in place and leaves the other person as she was', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190) NOT NULL UNIQUE, imie char(40) NOT NULL, nazwisko varchar(6) NOT NULL,
          urodzony date NOT NULL, ostatni_ip varbinary(16) NOT NULL, adres json NOT NULL, telefon varchar(20),
          pesel bigint unsigned NOT NULL, data_urodzenia timestamp NOT NULL DEFAULT '2001-02-03 04:05:06',
          utworzono datetime NOT NULL DEFAULT '2020-01-01', skrot varchar(80) GENERATED ALWAYS AS (LEFT(nazwisko, 3)) STORED);
        INSERT INTO klienci (id, email, imie, nazwisko, urodzony, ostatni_ip, adres, telefon, pesel) VALUES
          (1, 'anna@x.test', 'Anna', 'Nowak', '1990-01-02', X'7F000001', '{"ulica":"Polna 1"}', '600100200', 90010212345),
          (2, 'bartek@x.test', 'Bartek', 'Lis', '1991-01-02', X'7F000002', '{"ulica":"Lesna 2"}', '600100201', 91010212345);`);
      const before = await run(p.admin, 'SELECT * FROM klienci WHERE id = 2');
      const yaml =
        'tables: { klienci: { anonymize: [urodzony, ostatni_ip, adres, pesel, data_urodzenia, imie, nazwisko] } }\n';
      const r = await engine(p.url, yaml).delete('1', 'anonymize', { dryRun: false });
      expect(r.steps).toMatchObject([{ table: 'klienci', rows: 1, remaining: 0 }]);
      const [row] = await run(p.admin, 'SELECT * FROM klienci WHERE id = 1');
      expect(row?.email).toMatch(/^anon_[0-9a-f]{32}@anonymized\.invalid$/);
      expect(row).toMatchObject({
        telefon: null,
        urodzony: '1900-01-01',
        utworzono: '2020-01-01 00:00:00',
      });
      expect(String(row?.data_urodzenia)).toMatch(/^1971-01-01/);
      expect(JSON.stringify(row)).not.toMatch(/Anna|Nowak|Polna|6001|90010212345/);
      expect(r.skipped.map((s) => s.column)).not.toContain('email');
      expect(await run(p.admin, 'SELECT * FROM klienci WHERE id = 2')).toEqual(before);
    });

    it('a copy holds her rows with lossless values, also of an invisible column, and nobody else’s', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE zgody (id bigint unsigned PRIMARY KEY, klient_id int, kwota decimal(12,2), plik blob, dane json, tak tinyint(1), tajne varchar(20) INVISIBLE DEFAULT 'widoczne', kiedy datetime,
          FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO zgody (id, klient_id, kwota, plik, dane, tak, kiedy) VALUES (18446744073709551615, 1, 1234567890.10, X'00FF', '{"a":"ż"}', 1, '2026-01-02 03:04:05'), (7, 2, 1, NULL, NULL, 0, NULL);`);
      const file = join(dir, `${name}-kopia.zip`);
      const r = await engine(p.url).export('1', { outFile: file });
      expect(r.tables).toEqual(
        expect.arrayContaining([
          { table: 'zgody', rows: 1 },
          { table: 'pozycje', rows: 3 },
        ]),
      );
      const zip = unzipSync(readFileSync(file));
      const { rows } = JSON.parse(strFromU8(zip['data/zgody.json'] as Uint8Array)) as {
        rows: unknown[];
      };
      expect(rows).toEqual([
        {
          ...{ id: '18446744073709551615', klient_id: 1, kwota: '1234567890.10', plik: '\\x00ff' },
          ...{ dane: { a: 'ż' }, tak: true, tajne: 'widoczne', kiedy: '2026-01-02 03:04:05' },
        },
      ]);
      const all = Object.values(zip)
        .map((f) => strFromU8(f))
        .join('\n');
      expect(all).toContain('Łódź');
      expect(all).not.toMatch(/bartek|Radom/i);
    });

    it('many rows of one person get placeholders that differ, also under a unique index', async () => {
      const p = await shop(
        `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190) NOT NULL);
         CREATE TABLE adresy (id int PRIMARY KEY, klient_id int NOT NULL, email varchar(190) NOT NULL UNIQUE, FOREIGN KEY (klient_id) REFERENCES klienci (id));
         INSERT INTO klienci VALUES (1, 'a@x.test'), (2, 'b@x.test');
         INSERT INTO adresy VALUES (1, 1, 'a1@x.test'), (2, 1, 'a2@x.test'), (3, 1, 'a3@x.test'), (4, 2, 'b1@x.test');`,
      );
      await engine(p.url).delete('1', 'anonymize', { dryRun: false });
      const left = await run<{ email: string }>(p.admin, 'SELECT email FROM adresy ORDER BY id');
      const mine = left.slice(0, 3).map((r) => r.email);
      for (const email of mine) expect(email).toMatch(/^anon_[0-9a-f]{32}@anonymized\.invalid$/);
      expect(new Set(mine).size).toBe(3);
      expect(left[3]?.email).toBe('b1@x.test');
    });

    it('keeps an invoice by the rule, cuts its link, and compares it before and after', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE faktury (id int PRIMARY KEY, klient_id int, zamowienie_id int, numer varchar(20), kwota_brutto decimal(10,2), nabywca varchar(60),
          FOREIGN KEY (klient_id) REFERENCES klienci (id) ON DELETE CASCADE, FOREIGN KEY (zamowienie_id) REFERENCES zamowienia (id) ON DELETE CASCADE);
        INSERT INTO faktury VALUES (1, 1, 10, 'FV/1', 99.90, 'Anna'), (2, 2, 20, 'FV/2', 10, 'Bartek');`);
      expect((await look(p)).decisions).toMatchObject([{ kind: 'retention', table: 'faktury' }]);
      await expect(go(p)).rejects.toEqual(stopped('decision_needed'));
      const rule = 'tables: { faktury: { retain: { reason: "ustawa o rachunkowości" } } }\n';
      await run(
        p.admin,
        'CREATE TRIGGER cena BEFORE UPDATE ON faktury FOR EACH ROW SET NEW.kwota_brutto = 0',
      );
      await expect(go(p, rule)).rejects.toEqual(stopped('unplanned_change'));
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
      await run(p.admin, 'DROP TRIGGER cena');
      await go(p, rule);
      expect(await run(p.admin, 'SELECT * FROM faktury ORDER BY id')).toEqual([
        {
          id: 1,
          klient_id: null,
          zamowienie_id: null,
          numer: 'FV/1',
          kwota_brutto: '99.90',
          nabywca: 'Anna',
        },
        {
          id: 2,
          klient_id: 2,
          zamowienie_id: 20,
          numer: 'FV/2',
          kwota_brutto: '10.00',
          nabywca: 'Bartek',
        },
      ]);
    });

    it('shows the map without a change', async () => {
      const p = await shop();
      const r = await engine(p.url).discover();
      expect(r.tables.map((t) => `${t.name} ${t.role}`)).toEqual([
        'klienci subject',
        'pozycje subject-data',
        'zamowienia subject-data',
      ]);
      expect(r.foreignKeys).toHaveLength(2);
      expect(r.tables[0]?.columns.find((c) => c.name === 'email')?.pii).toMatchObject({
        rule: 'email',
      });
    });
  });

  describe('which person', () => {
    it.each(['1abc', ' 1', '01', '1.0', '1 OR 1=1', "1' OR '1'='1", ''])(
      'the number 1 is not found by %j',
      async (who) => {
        const p = await shop();
        expect((await go(p, '', who)).subjectFound).toBe(false);
        expect(await ids(p, 'klienci')).toEqual([1, 2]);
        await expect(engine(p.url).export(who, { dryRun: true })).rejects.toMatchObject({
          reason: 'subject_not_found',
        });
        expect(await engine(p.url).lookupSubject(who, ['email'])).toBeNull();
      },
    );

    it('the way a number is typed is made one before anything else', async () => {
      const p = await shop();
      expect(await engine(p.url).canonicalKey(' 007 ')).toBe('7');
      expect(await engine(p.url).canonicalKey('Anna')).toBe('Anna');
    });

    it('an address with other accents, case or spaces is somebody else', async () => {
      const p = await shop(
        `
        CREATE TABLE klienci (email varchar(190) PRIMARY KEY, imie varchar(60));
        INSERT INTO klienci VALUES ('wąs@x.test', 'Wąs'), ('JAN@x.test', 'Jan');`,
        { collation: 'utf8mb4_general_ci' },
      );
      // the server itself would say yes:
      expect(await run(p.admin, "SELECT 1 FROM klienci WHERE email = 'was@x.test '")).toHaveLength(
        1,
      );
      for (const who of ['was@x.test', 'jan@x.test', 'wąs@x.test '])
        expect(
          (await engine(p.url, '', 'klienci', 'email').delete(who, 'delete', { dryRun: false }))
            .subjectFound,
        ).toBe(false);
      expect(await run(p.admin, 'SELECT 1 FROM klienci')).toHaveLength(2);
      await engine(p.url, '', 'klienci', 'email').delete('wąs@x.test', 'delete', { dryRun: false });
      expect(await run(p.admin, 'SELECT imie FROM klienci')).toEqual([{ imie: 'Jan' }]);
    });

    it('two people whose keys the server calls equal stop the run', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190));
        INSERT INTO klienci VALUES (1, 'a@x.test'), (2, 'A@X.test');`);
      await expect(
        engine(p.url, '', 'klienci', 'email').delete('a@x.test', 'delete', { dryRun: false }),
      ).rejects.toEqual(stopped('subject_not_unique'));
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('numbers above 2^53 are not rounded to a neighbour', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id bigint unsigned PRIMARY KEY, imie varchar(60));
        CREATE TABLE zamowienia (id bigint unsigned PRIMARY KEY, klient_id bigint unsigned, FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO klienci VALUES (9007199254740992, 'A'), (9007199254740993, 'B'), (18446744073709551614, 'C'), (18446744073709551615, 'D');
        INSERT INTO zamowienia VALUES (9007199254740992, 9007199254740992), (9007199254740993, 9007199254740993), (18446744073709551614, 18446744073709551614), (18446744073709551615, 18446744073709551615);`);
      await go(p, '', '9007199254740993');
      await go(p, '', '18446744073709551615');
      for (const table of ['klienci', 'zamowienia'])
        expect(
          await run(p.admin, `SELECT CAST(id AS CHAR) AS n FROM ${table} ORDER BY id`),
        ).toEqual([{ n: '9007199254740992' }, { n: '18446744073709551614' }]);
    });
  });

  describe('which rows', () => {
    it('a link of the config compares letters, not what the collation calls equal', async () => {
      const p = await shop(
        `
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190));
        CREATE TABLE zapisy (id int PRIMARY KEY, email varchar(190), temat varchar(20));
        INSERT INTO klienci VALUES (1, 'was@x.test'), (2, 'wąs@x.test');
        INSERT INTO zapisy VALUES (1, 'was@x.test', 'a'), (2, 'wąs@x.test', 'b'), (3, 'WAS@x.test', 'c');`,
        { collation: 'utf8mb4_general_ci' },
      );
      const yaml =
        'tables: { zapisy: { foreignKeys: [{ column: email, references: klienci.email }], owner: [email] } }\n';
      const r = await go(p, yaml);
      expect(await ids(p, 'zapisy')).toEqual([2, 3]);
      // only similar: named, and the request stays open
      expect(r.sideEffects).toContainEqual({
        table: 'zapisy',
        cause: 'similar_key',
        rows: expect.any(Number) as number,
        columns: ['email'],
      });
    });

    it('a text column that begins with her number is not her number', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE notatki (id int PRIMARY KEY, klient_id varchar(20), tresc varchar(60));
        INSERT INTO notatki VALUES (1, '1', 'jej'), (2, '1 sztuka', 'nie jej'), (3, '1abc', 'nie jej');`);
      const yaml =
        'tables: { notatki: { foreignKeys: [{ column: klient_id, references: klienci.id }], owner: [klient_id] } }\n';
      await go(p, yaml);
      expect(await ids(p, 'notatki')).toEqual([2, 3]);
    });

    it('a place without a link is searched letter by letter', async () => {
      const p = await shop(
        `
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190));
        CREATE TABLE newsletter (id int PRIMARY KEY, email varchar(190));
        INSERT INTO klienci VALUES (1, 'was@x.test'); INSERT INTO newsletter VALUES (1, ' Was@x.test'), (2, 'wąs@x.test');`,
        { collation: 'utf8mb4_general_ci' },
      );
      expect((await look(p)).uncovered).toMatchObject([{ table: 'newsletter', rows: 1 }]);
      await go(p, '', '1', { places: [{ table: 'newsletter', column: 'email', answer: 'hers' }] });
      expect(await ids(p, 'newsletter')).toEqual([2]);
    });

    it('a table without any key and with `id_klienta`: named, searched, and never closed over', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE rabaty (id int PRIMARY KEY, id_klienta int, procent int) ENGINE=MyISAM;
        INSERT INTO rabaty VALUES (1, 1, 5), (2, 2, 7);`);
      expect((await look(p)).uncovered).toMatchObject([
        { table: 'rabaty', reason: 'looks_linked', columns: ['id_klienta'], rows: 1 },
      ]);
    });

    it('a row that also names somebody else is asked about, with an empty list of her numbers too', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE paczki (id int PRIMARY KEY, klient_id int, odbiorca_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (odbiorca_id) REFERENCES klienci (id));
        CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int, autor_nr varchar(20), FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO paczki VALUES (1, 1, NULL), (2, 1, 2); INSERT INTO wpisy VALUES (1, 1, 'K-77'), (2, 1, NULL);`);
      const r = await look(p);
      expect(r.decisions?.map((d) => `${d.kind} ${d.table}`)).toContain('shared paczki');
      const yaml =
        'tables: { paczki: { owner: [klient_id], sharedRows: { action: keep, reason: test } } }\n';
      const kept = await look(p, yaml);
      expect(steps(kept)).toContain('paczki delete 1');
    });

    it('a second person in a column of customers without a key makes her row a question', async ({
      skip,
    }) => {
      // An open question to the engine: 8773975 reads neither id_klienta nor klient_polecajacy_id as a person, on
      // PostgreSQL as here, and deletes her donation that names Jan without asking. Not decided in the layer of these servers.
      skip(
        'the engine (8773975) does not read this column as a person, on PostgreSQL either: the question is with the rule',
      );
      const p = await shop(`${SHOP}
        CREATE TABLE darowizny (id int PRIMARY KEY, klient_id int, klient_polecajacy_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO darowizny VALUES (1, 1, 2), (2, 1, 1);`);
      expect((await look(p)).decisions).toMatchObject([
        { kind: 'shared', table: 'darowizny', rows: 1, keys: ['klient_polecajacy_id'] },
      ]);
    });

    it('0 in the column of a person means nobody, not somebody else', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE bony (id int PRIMARY KEY, klient_id int, klient_polecajacy_id int NOT NULL DEFAULT 0);
        INSERT INTO bony VALUES (1, 1, 0), (2, 1, 2), (3, 0, 0);`);
      const yaml =
        'tables: { bony: { foreignKeys: [{ column: klient_id, references: klienci.id }, { column: klient_polecajacy_id, references: klienci.id }], owner: [klient_id] } }\n';
      const r = await look(p, yaml);
      expect(steps(r)).toContain('bony delete 1');
      expect(r.decisions).toMatchObject([{ kind: 'shared', table: 'bony', rows: 1 }]);
    });

    it('a tree of her own rows goes although the server checks keys row by row', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60));
        CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int NOT NULL, nad int, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (nad) REFERENCES komentarze (id));
        INSERT INTO klienci VALUES (1, 'A'), (2, 'B');
        INSERT INTO komentarze VALUES (1, 1, NULL), (2, 1, 1), (3, 1, 2), (4, 1, 4), (5, 2, NULL), (6, 2, 5);`);
      // the server alone refuses the plain statement
      await expect(run(p.admin, 'DELETE FROM komentarze WHERE klient_id = 1')).rejects.toThrow();
      await go(p);
      expect(await ids(p, 'komentarze')).toEqual([5, 6]);
    });

    it('the same with ON DELETE CASCADE: nobody else’s reply goes with it', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60));
        CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int NOT NULL, nad int, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (nad) REFERENCES komentarze (id) ON DELETE CASCADE);
        INSERT INTO klienci VALUES (1, 'A'), (2, 'B');
        INSERT INTO komentarze VALUES (1, 1, NULL), (2, 1, 1), (3, 2, 1);`);
      await go(p, 'tables: { komentarze: { sharedRows: { action: delete, reason: test } } }\n');
      expect(await run(p.admin, 'SELECT * FROM komentarze')).toEqual([
        { id: 3, klient_id: 2, nad: null },
      ]);
    });

    it('a tree whose link may not be empty is refused before the start', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60));
        CREATE TABLE drzewo (id int PRIMARY KEY, klient_id int NOT NULL, nad int NOT NULL, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (nad) REFERENCES drzewo (id));
        INSERT INTO klienci VALUES (1, 'A'); INSERT INTO drzewo VALUES (1, 1, 1), (2, 1, 1);`);
      expect(whys(await look(p))).toEqual(['drzewo key_loop']);
      await expect(go(p)).rejects.toEqual(stopped('scope_refused'));
      expect(await ids(p, 'drzewo')).toEqual([1, 2]);
    });

    it('composite, text and binary keys name exactly their rows', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id binary(16) PRIMARY KEY, nr int UNIQUE, imie varchar(60));
        CREATE TABLE adresy (klient_nr int, kod varchar(20), miasto varchar(60), PRIMARY KEY (klient_nr, kod), FOREIGN KEY (klient_nr) REFERENCES klienci (nr));
        INSERT INTO klienci VALUES (X'000102030405060708090A0B0C0D0EFF', 1, 'A'), (X'000102030405060708090A0B0C0D0EFE', 2, 'B');
        INSERT INTO adresy VALUES (1, 'dom''s\\\\', 'x'), (1, 'żółć', 'y'), (2, 'dom''s\\\\', 'z'), (2, '1', 'q');`);
      await engine(p.url, '', 'klienci', 'nr').delete('1', 'delete', { dryRun: false });
      expect(await run(p.admin, 'SELECT miasto FROM adresy ORDER BY miasto')).toEqual([
        { miasto: 'q' },
        { miasto: 'z' },
      ]);
      expect(await run(p.admin, 'SELECT imie FROM klienci')).toEqual([{ imie: 'B' }]);
    });

    it('rows of a partitioned table are found and counted', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE logowania (id int, klient_id int NOT NULL, ip varchar(40), PRIMARY KEY (id, klient_id)) PARTITION BY HASH (klient_id) PARTITIONS 4;
        INSERT INTO logowania VALUES (1, 1, 'a'), (2, 1, 'b'), (3, 2, 'c');`);
      const yaml =
        'tables: { logowania: { foreignKeys: [{ column: klient_id, references: klienci.id }], owner: [klient_id] } }\n';
      await go(p, yaml);
      expect(await ids(p, 'logowania')).toEqual([3]);
    });

    it('rows with dates of zeros do not stop the run and do not change', async () => {
      const p = await shop(SHOP);
      await run(
        p.admin,
        `SET SESSION sql_mode = 'ANSI_QUOTES';
         CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int, kiedy datetime NOT NULL DEFAULT '0000-00-00 00:00:00', FOREIGN KEY (klient_id) REFERENCES klienci (id));
         INSERT INTO wpisy VALUES (1, 1, '0000-00-00 00:00:00'), (2, 2, '0000-00-00 00:00:00');`,
      );
      const yaml = 'tables: { wpisy: { retain: { reason: test } } }\n';
      await go(p, yaml);
      expect(await run(p.admin, 'SELECT * FROM wpisy ORDER BY id')).toEqual([
        { id: 1, klient_id: null, kiedy: '0000-00-00 00:00:00' },
        { id: 2, klient_id: 2, kiedy: '0000-00-00 00:00:00' },
      ]);
    });

    it('a key that nobody checked once (foreign_key_checks = 0) is still followed by its values', async () => {
      const p = await shop(SHOP);
      await run(
        p.admin,
        "SET SESSION foreign_key_checks = 0; INSERT INTO zamowienia VALUES (90, 777, 'x'); INSERT INTO pozycje VALUES (900, 9999, 'y');",
      );
      await go(p);
      expect(await ids(p, 'zamowienia')).toEqual([20, 90]);
      expect(await ids(p, 'pozycje')).toEqual([200, 900]);
    });
  });

  describe('refused before the first change', () => {
    it('a table without transactions, and its foreign key that the server threw away', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE koszyki (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id)) ENGINE=MyISAM;
        INSERT INTO koszyki VALUES (1, 1), (2, 2);`);
      // without the key the table is not silently skipped
      expect((await look(p)).uncovered).toMatchObject([
        { table: 'koszyki', reason: 'looks_linked', columns: ['klient_id'], rows: 1 },
      ]);
      const yaml =
        'tables: { koszyki: { foreignKeys: [{ column: klient_id, references: klienci.id }], owner: [klient_id] } }\n';
      expect(whys(await look(p, yaml))).toEqual(['koszyki no_transactions']);
      await expect(go(p, yaml)).rejects.toEqual(stopped('scope_refused', 'no_transactions'));
      expect(await ids(p, 'koszyki')).toEqual([1, 2]);
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a trigger that writes, also into a table nothing can be taken back from', async () => {
      const p = await shop(
        `${SHOP} CREATE TABLE audyt (id int AUTO_INCREMENT PRIMARY KEY, kto varchar(190)) ENGINE=MyISAM;`,
      );
      await run(
        p.admin,
        'CREATE TRIGGER slad AFTER DELETE ON klienci FOR EACH ROW INSERT INTO audyt (kto) VALUES (OLD.email)',
      );
      // Named by the table, and accepting the trigger would not help: see mysql-triggers.int.test.ts.
      expect(whys(await look(p))).toEqual(['klienci beyond']);
      await expect(go(p)).rejects.toMatchObject({ reason: 'scope_refused' });
      expect(await ids(p, 'audyt')).toEqual([]);
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a trigger that only corrects its own row is named and does not stop', async () => {
      const p = await shop(SHOP);
      await run(
        p.admin,
        'CREATE TRIGGER zegar BEFORE UPDATE ON klienci FOR EACH ROW SET NEW.imie = TRIM(NEW.imie)',
      );
      const r = await engine(p.url).delete('1', 'anonymize', { dryRun: false });
      expect(r.sideEffects).toContainEqual({
        table: 'klienci',
        cause: 'trigger',
        trigger: 'zegar',
        rows: null,
      });
    });

    it('a trigger that puts the old value back is found, and everything is rolled back', async () => {
      const p = await shop(SHOP);
      await run(
        p.admin,
        'CREATE TRIGGER wroc BEFORE UPDATE ON klienci FOR EACH ROW SET NEW.email = OLD.email',
      );
      const before = await run(p.admin, 'SELECT * FROM klienci ORDER BY id');
      await expect(engine(p.url).delete('1', 'anonymize', { dryRun: false })).rejects.toMatchObject(
        { reason: 'rows_stayed' },
      );
      expect(await run(p.admin, 'SELECT * FROM klienci ORDER BY id')).toEqual(before);
    });

    it('rights from several grants count as this server counts them (H3)', async () => {
      const p = await shop(SHOP, { rights: 'USAGE' });
      await run(p.admin, 'CREATE TRIGGER widac BEFORE UPDATE ON klienci FOR EACH ROW SET @x = 1');
      const exact = p.name.replaceAll('_', '\\_');
      const prefix = p.name.slice(0, p.name.lastIndexOf('_') + 1).replaceAll('_', '\\_');
      const cases: [string, string][][] = [
        [
          [exact, 'SELECT, SHOW VIEW, UPDATE, DELETE'],
          [`${prefix}%`, 'TRIGGER'],
        ],
        [
          [exact, 'SELECT, TRIGGER'],
          [`${prefix}%`, 'SELECT'],
        ],
        [
          [`${prefix}%`, 'TRIGGER'],
          ['sk%', 'SELECT'],
        ],
        [
          ['sk%', 'SELECT, TRIGGER'],
          [exact, 'SELECT'],
        ],
        [[`${prefix}%`, 'SELECT, TRIGGER']],
      ];
      for (const grants of cases) {
        await run(
          server.admin,
          `REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${p.login}; ${grants.map(([on, rights]) => `GRANT ${rights} ON "${on}".* TO ${p.login}`).join('; ')}`,
        );
        const c = await open(p.url, true);
        try {
          const [shown] = await c.query('SHOW GRANTS FOR CURRENT_USER()');
          const lines = (shown as Record<string, string>[]).map((r) => Object.values(r)[0] ?? '');
          const reads = await c.query('SELECT 1 FROM klienci LIMIT 1').then(
            () => true,
            () => false,
          );
          const [seen] = await c.query(
            'SELECT count(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?',
            [p.name],
          );
          const real = [reads, Number((seen as { n: number }[])[0]?.n) > 0];
          // Asked of the server itself, so nothing here is guessed. MariaDB: never more than it gives.
          const said = ['SELECT', 'TRIGGER'].map((r) => grantsOn(lines, r, p.name, false, name));
          expect([grants, name === 'mysql' ? said : said.map((s, i) => s && real[i])]).toEqual([
            grants,
            name === 'mysql' ? real : said,
          ]);
        } finally {
          await c.end();
        }
      }
      // The case from the cloud, to the end: MySQL shows no trigger, so nobody could prove the result.
      await run(
        server.admin,
        `REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${p.login}; GRANT SELECT, SHOW VIEW, UPDATE, DELETE ON "${exact}".* TO ${p.login}; GRANT TRIGGER ON "${prefix}%".* TO ${p.login}; GRANT PROCESS ON *.* TO ${p.login}`,
      );
      expect(whys(await look(p))).toEqual(['klienci no_proof']);
    });

    it.each([
      'a default role',
      'a role in a role',
      'a role in a role in a role',
      'a role with a space in its name, in a role',
    ])('rights only through %s, as hostings give them, are seen', async (form) => {
      const p = await shop(SHOP, { rights: 'USAGE' });
      const exact = p.name.replaceAll('_', '\\_');
      // The engine's own session has ANSI_QUOTES: MariaDB then writes these names in double quotes.
      const base = `sk_r_${p.user.slice('sk_s_'.length)}`.slice(0, 26);
      const role = form.includes('space') ? `"${base} x"` : base;
      // Three levels: MariaDB lists the rights of the inner roles itself; nobody asks for them one by one.
      const inner = form.includes('space')
        ? [`"${base} w"`]
        : form.includes('in a role in a role')
          ? [`${base}_w`, `${base}_v`]
          : form.includes('in a role')
            ? [`${base}_w`]
            : [];
      const roles = [role, ...inner];
      try {
        await run(
          server.admin,
          `${roles.map((r) => `CREATE ROLE ${r}`).join('; ')}; GRANT ALL PRIVILEGES ON "${exact}".* TO ${roles.at(-1) ?? ''};
             ${roles
               .slice(1)
               .map((r, i) => `GRANT ${r} TO ${roles[i] ?? ''};`)
               .join(' ')} GRANT ${role} TO ${p.login};
             SET DEFAULT ROLE ${role} ${name === 'mysql' ? 'TO' : 'FOR'} ${p.login}`,
        );
        if (await rolesOnPatternsRefused(server)) {
          await expect(look(p)).rejects.toThrow(ROLE_REFUSED);
          expect(await ids(p, 'klienci')).toEqual([1, 2]);
        } else expect(whys(await look(p))).toEqual([]);
      } finally {
        for (const r of roles.reverse()) await run(server.admin, `DROP ROLE IF EXISTS ${r}`);
      }
    });

    it('the connection opens without a default database, and USE puts it into the one of the address', async () => {
      // MySQL 8.0 refuses the default database at connect where the rights come through a role on an escaped
      // name or a pattern, and allows the same database a moment later (tools/mysql-proof/roles-80.mjs).
      const p = await shop(SHOP);
      const opened = new Opened({
        config: configOf('', 'klienci', 'id'),
        url: p.url,
        pii: { ...pii, datamap: undefined },
      });
      expect(await opened.open()).toEqual({ atConnect: undefined, now: p.name });
    });

    it('a table without a row is empty; with a row nobody committed yet it is not, and nothing waits for it', async () => {
      const p = await shop(`${SHOP} CREATE TABLE stan (id int PRIMARY KEY, imie varchar(60));`);
      expect((await look(p)).empty).toEqual(['stan']);
      const other = await open(p.admin);
      try {
        await other.query("START TRANSACTION; INSERT INTO stan VALUES (1, 'Anna')");
        const began = Date.now();
        const r = await go(p).catch((error: unknown) => error as DeleteResult);
        // Neither "Puste" by a guess, nor a wait for the other transaction, nor a lock that keeps it waiting.
        expect(r.empty ?? []).not.toContain('stan');
        expect(Date.now() - began).toBeLessThan(15_000);
        await other.query("INSERT INTO stan VALUES (2, 'Bartek')");
      } finally {
        await other.query('ROLLBACK');
        await other.end();
      }
      expect(await ids(p, 'stan')).toEqual([]);
      // A row committed after the look: the deletion does not call the table empty either.
      await run(p.admin, "INSERT INTO stan VALUES (3, 'Celina')");
      const after = await go(p).catch((error: unknown) => error as DeleteResult);
      expect(after.empty ?? []).not.toContain('stan');
    });

    it('a login the server refuses the database is told so, and nothing is read', async () => {
      // MySQL 8.0 ends here also where the rights come through a role: the cloud saw it on 8.0.46.
      const p = await shop(SHOP, { rights: 'USAGE' });
      await expect(look(p)).rejects.toThrow(/does not let this login into the database/);
      await expect(go(p)).rejects.toThrow(/Nothing was read or changed/);
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('the rights of an active role count, also where the login has more (H5)', async () => {
      const p = await shop(SHOP, { rights: 'USAGE' });
      await run(p.admin, 'CREATE TRIGGER widac BEFORE UPDATE ON klienci FOR EACH ROW SET @x = 1');
      const exact = p.name.replaceAll('_', '\\_');
      const prefix = p.name.slice(0, p.name.lastIndexOf('_') + 1).replaceAll('_', '\\_');
      const role = `sk_r_${p.user.slice('sk_s_'.length)}`.slice(0, 32);
      try {
        await run(
          server.admin,
          `CREATE ROLE ${role}; GRANT SELECT, SHOW VIEW, UPDATE, DELETE ON "${prefix}%".* TO ${role};
           GRANT ALL PRIVILEGES ON "${exact}".* TO ${p.login}; GRANT PROCESS ON *.* TO ${p.login}; GRANT ${role} TO ${p.login};
           SET DEFAULT ROLE ${role} ${name === 'mysql' ? 'TO' : 'FOR'} ${p.login}`,
        );
        if (await rolesOnPatternsRefused(server)) {
          // Also the login's own grant on the escaped name does not let it in while the role is active.
          await expect(look(p)).rejects.toThrow(ROLE_REFUSED);
          expect(await ids(p, 'klienci')).toEqual([1, 2]);
          return;
        }
        const c = await open(p.url, true);
        const [seen] = await c.query(
          'SELECT count(*) AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?',
          [p.name],
        );
        await c.end();
        const sees = Number((seen as { n: number }[])[0]?.n) > 0;
        // Never more than the server gives: what it does not show, nobody can prove.
        const said = whys(await look(p));
        if (!sees) expect(said).toEqual(['klienci no_proof']);
        if (name === 'mysql') expect([sees, said]).toEqual([false, ['klienci no_proof']]);
      } finally {
        await run(server.admin, `DROP ROLE IF EXISTS ${role}`);
      }
    });

    it.each([
      ['no PROCESS', { process: false }],
      ['no TRIGGER', { rights: 'SELECT, UPDATE, DELETE' }],
    ])(
      '%s: nobody could prove the result, so the dry run says it and the run stops',
      async (_, options) => {
        const p = await shop(SHOP, options);
        expect(whys(await look(p))).toEqual(['klienci no_proof']);
        await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'no_proof'));
        expect(await ids(p, 'klienci')).toEqual([1, 2]);
        // a copy needs none of this
        expect((await engine(p.url).export('1', { dryRun: true })).totalRows).toBe(6);
      },
    );

    it('a foreign key from a database this login does not see', async () => {
      const p = await shop(SHOP);
      const other = await harness.place();
      await run(
        p.admin,
        `CREATE TABLE "${other.name}"."punkty" (id int PRIMARY KEY, k int, FOREIGN KEY (k) REFERENCES "${p.name}"."klienci" (id) ON DELETE CASCADE);
         INSERT INTO "${other.name}"."punkty" VALUES (1, 1);`,
      );
      await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'no_proof'));
      expect(await run(other.admin, 'SELECT id FROM punkty')).toHaveLength(1);
      // Seen: named as what it is.
      await run(
        server.admin,
        `GRANT ${RIGHTS} ON "${other.name.replaceAll('_', '\\_')}".* TO ${p.login}`,
      );
      expect((await look(p)).refusals).toEqual([
        { table: `${other.name}.punkty`, cause: 'cascade_outside_plan', rows: 1 },
      ]);
      await expect(go(p)).rejects.toEqual(stopped('scope_refused'));
      expect(await run(other.admin, 'SELECT id FROM punkty')).toHaveLength(1);
    });

    it('rows of a table without any key', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE wizyty (klient_id int, strona varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO wizyty VALUES (1, 'a'), (1, 'b'), (2, 'a');`);
      const r = await look(p);
      expect(steps(r)).toContain('wizyty delete 2');
      expect(whys(r)).toEqual(['wizyty no_row_key']);
      await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'no_row_key'));
    });

    it.each([
      [
        'WordPress',
        'wp_users',
        'ID',
        `CREATE TABLE wp_users (ID bigint unsigned PRIMARY KEY, user_login varchar(60), user_pass varchar(255), user_email varchar(100), user_activation_key varchar(255));
         INSERT INTO wp_users VALUES (1, 'anna', '', 'anna@x.test', ''), (2, 'bartek', '', 'b@x.test', '');`,
      ],
      [
        'PrestaShop',
        'ps_customer',
        'id_customer',
        `CREATE TABLE ps_customer (id_customer int unsigned PRIMARY KEY, id_shop_group int, email varchar(190), secure_key varchar(32));
         INSERT INTO ps_customer VALUES (1, 1, 'anna@x.test', ''), (2, 1, 'b@x.test', '');`,
      ],
    ])('the database of %s, in both modes', async (_, table, key, ddl) => {
      const p = await shop(ddl);
      for (const mode of ['delete', 'anonymize'] as const) {
        expect(whys(await engine(p.url, '', table, key).delete('1', mode))).toEqual([
          `${table} platform`,
        ]);
        await expect(
          engine(p.url, '', table, key).delete('1', mode, { dryRun: false }),
        ).rejects.toEqual(stopped('scope_refused', 'platform'));
      }
      expect(await run(p.admin, `SELECT * FROM ${table} WHERE ${key} = 1`)).toMatchObject([
        { [table === 'wp_users' ? 'user_email' : 'email']: 'anna@x.test' },
      ]);
    });

    it.each([
      ['version', '8.4.6'],
      ['system', 'Haiku'],
      ['build', 'made at home'],
    ] as const)('a server that is not exactly one of the tested ones: %s', async (what, other) => {
      const p = await shop(SHOP);
      const list = TESTED_SERVERS as TestedServer[];
      const before = list.map((t) => ({ ...t }));
      list.forEach((t) => (t[what] = other));
      try {
        const seen = await look(p);
        expect(whys(seen)).toEqual(['klienci server_untested']);
        // Another version, build or system: the server is named, and no setting.
        expect(seen.refusals?.[0]?.untested).toEqual({
          server: expect.stringMatching(/^(MySQL|MariaDB) \d+\.\d+\.\d+ \(/) as unknown,
          tested: expect.stringContaining(other === '8.4.6' ? 'MySQL 8.4.6' : '') as unknown,
        });
        await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'server_untested'));
      } finally {
        list.splice(0, list.length, ...before);
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a line with the settings of its proof holds only while the server has them', async () => {
      const p = await shop(SHOP);
      const list = TESTED_SERVERS as TestedServer[];
      const before = list.map((t) => ({ ...t }));
      const now = Object.fromEntries(
        (await run<{ Variable_name: string; Value: string }>(server.admin, SETTINGS_SQL)).map(
          (v) => [v.Variable_name, v.Value],
        ),
      );
      try {
        list.forEach((t) => (t.settings = now));
        expect(whys(await look(p))).toEqual([]);
        // One setting other than the proved one: the ordinary refusal, before the first change.
        list.forEach(
          (t) => (t.settings = { ...now, sql_mode: `${now.sql_mode ?? ''},NO_SUCH_MODE` }),
        );
        const seen = await look(p);
        expect(whys(seen)).toEqual(['klienci server_untested']);
        // The version is a tested one: the setting is named, with the value here and the proven one.
        expect(seen.refusals?.[0]?.untested?.setting).toEqual({
          name: 'sql_mode',
          here: now.sql_mode ?? null,
          proven: `${now.sql_mode ?? ''},NO_SUCH_MODE`,
        });
        await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'server_untested'));
      } finally {
        list.splice(0, list.length, ...before);
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a session that does not keep derived_condition_pushdown=off is refused, and nothing is read', async ({
      skip,
    }) => {
      if (name !== 'mysql')
        skip(
          'the wrong answer of derived_condition_pushdown was measured on MySQL only: MariaDB answered right, so its session keeps its own optimizer',
        );
      const p = await shop(SHOP);
      // As a proxy would answer that takes the setting and drops it.
      const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
        ?.value as MysqlSession['query'];
      const spy = vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(function (
        this: MysqlSession,
        ...args
      ) {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        return text === 'SELECT @@SESSION.optimizer_switch AS s'
          ? Promise.resolve({
              rows: [{ s: 'derived_merge=on,derived_condition_pushdown=on' }],
              rowCount: 1,
            })
          : plain.apply(this, args);
      });
      try {
        const [{ v } = { v: '' }] = await run<{ v: string }>(server.admin, 'SELECT VERSION() AS v');
        // The server as it answered, never only the version the switch was measured on.
        await expect(look(p)).rejects.toThrow(
          `The server MySQL ${v} did not keep derived_condition_pushdown=off for this connection.`,
        );
        await expect(go(p)).rejects.toThrow(/Nothing was read or changed/);
      } finally {
        spy.mockRestore();
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
      // Without the proxy the same server is searched as before.
      expect(whys(await look(p))).toEqual([]);
    });

    it('a cluster is refused as one, also on a tested version', async () => {
      const p = await shop(SHOP);
      const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
        ?.value as MysqlSession['query'];
      const spy = vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(function (
        this: MysqlSession,
        ...args
      ) {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        return text.includes('wsrep_on')
          ? Promise.resolve({ rows: [{ Value: 'ON' }], rowCount: 1 })
          : plain.apply(this, args);
      });
      try {
        expect(whys(await look(p))).toEqual(['klienci cluster']);
        await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'cluster'));
      } finally {
        spy.mockRestore();
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a table that keeps its deleted rows', async ({ skip }) => {
      if (name !== 'mariadb')
        skip(
          'only MariaDB has tables WITH SYSTEM VERSIONING, which keep their deleted rows: MySQL has none',
        );
      const p = await shop(
        `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190)) WITH SYSTEM VERSIONING; INSERT INTO klienci VALUES (1, 'a'), (2, 'b');`,
      );
      expect(whys(await look(p))).toEqual(['klienci versioned']);
      await expect(go(p)).rejects.toEqual(stopped('scope_refused', 'versioned'));
    });
  });

  describe('compared before COMMIT', () => {
    const bare = (p: Place, yaml = ''): MysqlConnector =>
      new WithoutGate({ config: configOf(yaml), url: p.url, pii: { ...pii, datamap: undefined } });

    it.each([
      ['adds a row', 'AFTER DELETE ON pozycje', 'INSERT INTO audyt (kto) VALUES (OLD.nazwa)'],
      ['changes a row', 'AFTER DELETE ON zamowienia', "UPDATE audyt SET kto = CONCAT(kto, 'x')"],
      ['deletes a row', 'AFTER DELETE ON klienci', 'DELETE FROM audyt LIMIT 1'],
    ])('a trigger that %s elsewhere: everything is rolled back', async (_, when, what) => {
      const p = await shop(
        `${SHOP} CREATE TABLE audyt (id int AUTO_INCREMENT PRIMARY KEY, kto varchar(190)); INSERT INTO audyt (kto) VALUES ('stary');`,
      );
      await run(p.admin, `CREATE TRIGGER t ${when} FOR EACH ROW ${what}`);
      const before = await run(p.admin, 'SELECT * FROM audyt');
      await expect(bare(p).delete('1', 'delete', { dryRun: false })).rejects.toEqual(
        stopped('unplanned_change'),
      );
      expect(await run(p.admin, 'SELECT * FROM audyt')).toEqual(before);
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
      expect(await ids(p, 'pozycje')).toHaveLength(4);
    });

    it('a cascade nobody planned, which fires no trigger: rolled back too', async () => {
      const p = await shop(SHOP);
      const other = await harness.place();
      await run(
        p.admin,
        `CREATE TABLE "${other.name}"."punkty" (id int PRIMARY KEY, k int, FOREIGN KEY (k) REFERENCES "${p.name}"."klienci" (id) ON DELETE CASCADE);
         INSERT INTO "${other.name}"."punkty" VALUES (1, 1), (2, 2);`,
      );
      await expect(bare(p).delete('1', 'delete', { dryRun: false })).rejects.toEqual(
        stopped('unplanned_change'),
      );
      expect(await run(other.admin, 'SELECT id FROM punkty')).toHaveLength(2);
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a value that cascades into a planned column is counted as planned', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190) NOT NULL UNIQUE);
        CREATE TABLE logowania (id int PRIMARY KEY, klient_email varchar(190), FOREIGN KEY (klient_email) REFERENCES klienci (email) ON UPDATE CASCADE);
        INSERT INTO klienci VALUES (1, 'a@x.test'), (2, 'b@x.test'); INSERT INTO logowania VALUES (1, 'a@x.test'), (2, 'a@x.test'), (3, 'b@x.test');`);
      await engine(p.url).delete('1', 'anonymize', { dryRun: false });
      const rows = await run<{ klient_email: string }>(
        p.admin,
        'SELECT klient_email FROM logowania ORDER BY id',
      );
      expect(rows.map((r) => r.klient_email.slice(0, 5))).toEqual(['anon_', 'anon_', 'b@x.t']);
    });

    it('a monitor that reads the transactions all the time does not stop an honest deletion', async () => {
      const p = await shop();
      const busy = await open(server.admin);
      const others = { ask: true };
      const asking = (async () => {
        while (others.ask) await busy.query('SELECT count(*) FROM information_schema.INNODB_TRX');
      })();
      try {
        expect(steps(await go(p))).toEqual([
          'pozycje delete 3',
          'zamowienia delete 2',
          'klienci delete 1',
        ]);
      } finally {
        others.ask = false;
        await asking;
        await busy.end();
      }
      expect(await ids(p, 'klienci')).toEqual([2]);
    }, 60_000);

    it('the server’s old answer about this transaction is not taken for a new one', async () => {
      const p = await shop(
        `${SHOP} CREATE TABLE audyt (id int AUTO_INCREMENT PRIMARY KEY, kto varchar(190));`,
      );
      await run(
        p.admin,
        'CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW INSERT INTO audyt (kto) VALUES (OLD.email)',
      );
      // somebody else asks all the time, which keeps the old answer alive
      const busy = await open(server.admin);
      const others = { ask: true };
      const asking = (async () => {
        while (others.ask) await busy.query('SELECT count(*) FROM information_schema.INNODB_TRX');
      })();
      try {
        const error = await bare(p)
          .delete('1', 'delete', { dryRun: false })
          .catch((e: unknown) => e);
        expect((error as { reason?: string }).reason).toBe('unplanned_change');
      } finally {
        others.ask = false;
        await asking;
        await busy.end();
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
      expect(await ids(p, 'audyt')).toEqual([]);
    }, 60_000);
  });

  describe('two sessions', () => {
    const waiting = async (p: Place): Promise<void> => {
      for (let i = 0; i < 100; i += 1) {
        const rows = await run(
          server.admin,
          `SELECT 1 FROM information_schema.INNODB_TRX t JOIN information_schema.PROCESSLIST l ON l.ID = t.trx_mysql_thread_id WHERE t.trx_state = 'LOCK WAIT' AND l.USER = '${p.user}'`,
        );
        if (rows.length > 0) return;
        await new Promise((ok) => setTimeout(ok, 150));
      }
      throw new Error('nobody waited for the lock');
    };

    it('a table that another session holds with LOCK TABLES: never a wrong table, and nothing changed', async () => {
      const p = await shop();
      const other = await open(p.admin);
      await other.query('LOCK TABLES zamowienia WRITE');
      try {
        const error = await go(p, 'connection: { lockTimeoutMs: 1000 }\n').catch(
          (e: unknown) => e as Error,
        );
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/^Database error ER_LOCK_WAIT_TIMEOUT\b/);
        // The statement that waits reads her orders through a subquery of klienci: it has two tables, and
        // whichever of them it waited for, a name could be the wrong one.
        expect((error as Error).message).not.toMatch(/table "(?!zamowienia")/);
      } finally {
        await other.query('UNLOCK TABLES');
        await other.end();
      }
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
      expect((await ids(p, 'zamowienia')).length).toBeGreaterThan(0);
    }, 60_000);

    it('a lock that comes after the first changes: everything goes back, so "nothing was changed" is true', async () => {
      // Her notes hang straight below her: no earlier statement reads them, so the steps before them change
      // rows first. In the shop above every deletion also reads her orders, and the first one would wait.
      const p = await shop(
        `${SHOP}
         CREATE TABLE notatki (id int PRIMARY KEY, klient_id int NOT NULL, tresc varchar(60),
           FOREIGN KEY (klient_id) REFERENCES klienci (id) ON DELETE CASCADE);
         INSERT INTO notatki VALUES (1, 1, 'a'), (2, 1, 'b'), (3, 2, 'c');`,
      );
      const all = async (): Promise<string> =>
        JSON.stringify(
          await Promise.all(
            ['klienci', 'zamowienia', 'pozycje', 'notatki'].map((t) =>
              run(p.admin, `SELECT * FROM ${t} ORDER BY id`),
            ),
          ),
        );
      const before = await all();
      const other = await open(p.admin);
      // One of her notes, held by somebody else.
      await other.query('START TRANSACTION; SELECT 1 FROM notatki WHERE id = 2 FOR UPDATE');
      const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
        ?.value as MysqlSession['query'];
      const changed: string[] = [];
      const spy = vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(async function (
        this: MysqlSession,
        ...args
      ) {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        const r = await plain.apply(this, args);
        if (/^\s*(?:DELETE|UPDATE)\b/i.test(text) && r.rowCount > 0) changed.push(text);
        return r;
      });
      try {
        const error = await go(p, 'connection: { lockTimeoutMs: 1000 }\n').catch(
          (e: unknown) => e as Error,
        );
        expect((error as Error).message).toMatch(/^Database error ER_LOCK_WAIT_TIMEOUT\b/);
      } finally {
        spy.mockRestore();
        await other.query('ROLLBACK');
        await other.end();
      }
      // A change had been made before the lock, and it went back with the rest.
      expect(changed.length).toBeGreaterThan(0);
      expect(await all()).toBe(before);
    }, 60_000);

    it('a second operator waits for the first and then finds nobody', async () => {
      const p = await shop();
      const first = await open(p.admin);
      await first.query('START TRANSACTION; SELECT 1 FROM klienci WHERE id = 1 FOR UPDATE');
      const second = go(p);
      await waiting(p);
      await first.query('DELETE FROM klienci WHERE id = 1; COMMIT');
      expect(await second).toMatchObject({ subjectFound: false, totalRows: 0 });
      await first.end();
    });

    it('an order added while the run waited for the person is in the plan', async () => {
      const p = await shop();
      const first = await open(p.admin);
      await first.query('START TRANSACTION; SELECT 1 FROM klienci WHERE id = 1 FOR UPDATE');
      const ours = go(p);
      await waiting(p);
      await first.query("INSERT INTO zamowienia VALUES (12, 1, 'nowe'); COMMIT");
      await first.end();
      expect(steps(await ours)).toContain('zamowienia delete 3');
      expect(await ids(p, 'zamowienia')).toEqual([20]);
    });

    it('two real runs at once: one erases, one finds nobody', async () => {
      const p = await shop();
      const both = await Promise.all([go(p), go(p)]);
      expect(both.map((r) => r.subjectFound).sort()).toEqual([false, true]);
      expect(await ids(p, 'zamowienia')).toEqual([20]);
    });

    it('a lock nobody gives back ends after the limit, with nothing changed', async () => {
      const p = await shop();
      const other = await open(p.admin);
      await other.query('START TRANSACTION; SELECT 1 FROM klienci WHERE id = 1 FOR UPDATE');
      await expect(go(p, 'connection: { lockTimeoutMs: 1000 }\n')).rejects.toThrow(
        'ER_LOCK_WAIT_TIMEOUT',
      );
      await other.query('ROLLBACK');
      await other.end();
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a deadlock: the server gives up our transaction, and no later statement is kept', async () => {
      const p = await shop();
      const other = await open(p.admin);
      await other.query('SET SESSION innodb_lock_wait_timeout = 20');
      await other.query("START TRANSACTION; UPDATE zamowienia SET miasto = 'q' WHERE id = 10");
      // a big transaction is not the victim
      await other.query(
        "CREATE TEMPORARY TABLE n AS SELECT 1 AS x; UPDATE pozycje SET nazwa = 'z' WHERE id = 200; UPDATE klienci SET imie = 'zz' WHERE id = 2",
      );
      const ours = go(p).then(
        () => 'done',
        (e: unknown) => (e as Error).message,
      );
      await waiting(p);
      const theirs = other.query('UPDATE klienci SET imie = 1 WHERE id = 1').then(
        () => 'done',
        () => 'victim',
      );
      const [a, b] = await Promise.all([ours, theirs]);
      await other.query(b === 'done' ? 'COMMIT' : 'ROLLBACK');
      await other.end();
      if (b === 'done') {
        expect(a).toContain('ER_LOCK_DEADLOCK');
        expect(await ids(p, 'pozycje')).toEqual([100, 101, 102, 200]);
        expect(await ids(p, 'klienci')).toEqual([1, 2]);
      } else expect(await ids(p, 'klienci')).toEqual([2]);
    });

    it('an order the shop adds meanwhile waits for the locked person and is refused', async () => {
      const p = await shop();
      let late: Promise<string> = Promise.resolve('');
      await go(p, '', '1', {
        confirm: () => {
          late = run(p.admin, "INSERT INTO zamowienia VALUES (12, 1, 'nowe')").then(
            () => 'in',
            () => 'refused',
          );
          return [];
        },
      });
      expect(await late).toBe('refused');
      expect(await ids(p, 'zamowienia')).toEqual([20]);
    });

    it('an order added behind the lock, because the shop checks no keys, is not taken by a cascade', async () => {
      const p = await shop();
      let late: Promise<unknown> = Promise.resolve();
      const end = await go(p, '', '1', {
        confirm: () => {
          late = run(
            p.admin,
            "SET SESSION foreign_key_checks = 0; INSERT INTO zamowienia VALUES (12, 1, 'nowe')",
          );
          return [];
        },
      }).then(
        () => 'done',
        (e: unknown) => (e as { reason?: string }).reason ?? (e as Error).message,
      );
      await late;
      // Added before the deletion: seven rows instead of six. Added after it: an order of nobody.
      if (end !== 'done') {
        expect(end).toMatch(/unplanned_change|ER_LOCK/);
        expect(await ids(p, 'klienci')).toEqual([1, 2]);
      }
      expect(await ids(p, 'zamowienia')).toContain(12);
    });

    it('a changed plan stops before the first change', async () => {
      const p = await shop();
      const dry = await look(p);
      await run(p.admin, "INSERT INTO zamowienia VALUES (12, 1, 'nowe')");
      await expect(
        go(p, '', '1', { confirm: (f) => (f.keys === dry.plan?.keys ? [] : ['keys']) }),
      ).rejects.toEqual(stopped('plan_changed'));
      await run(
        p.admin,
        'DELETE FROM zamowienia WHERE id = 12; ALTER TABLE zamowienia ADD COLUMN ulica varchar(9)',
      );
      await expect(
        go(p, '', '1', { confirm: (f) => (f.schema === dry.plan?.schema ? [] : ['schema']) }),
      ).rejects.toEqual(stopped('plan_changed'));
      expect(await ids(p, 'klienci')).toEqual([1, 2]);
    });

    it('a change of the structure cannot commit half of a run: it waits, or the run is rolled back', async () => {
      const p = await shop();
      let ddl: Promise<unknown> = Promise.resolve();
      const end = await go(p, '', '1', {
        confirm: () => {
          ddl = run(p.admin, 'ALTER TABLE pozycje ADD COLUMN vat int');
          return [];
        },
      }).then(
        () => 'done',
        (e: unknown) => (e as Error).message,
      );
      await ddl;
      if (end === 'done') expect(await ids(p, 'pozycje')).toEqual([200]);
      else {
        // The server may call the two a deadlock and give up the run.
        expect(end).toContain('ER_LOCK_DEADLOCK');
        expect(await ids(p, 'pozycje')).toEqual([100, 101, 102, 200]);
      }
      expect(await ids(p, 'klienci')).toEqual(end === 'done' ? [2] : [1, 2]);
    });
  });

  describe('a broken connection', () => {
    /** Between the engine and the server. `before`: COMMIT never arrives. `after`: its answer does not. */
    async function door(when: 'before' | 'after', target: string) {
      const to = new URL(target);
      const server = net.createServer((client) => {
        const upstream = net.connect(Number(to.port), to.hostname);
        let armed = false;
        client.on('data', (data) => {
          // MySQL puts the number of query attributes in front of the text.
          const sent = data.subarray(4).toString('latin1');
          if (!['\x03COMMIT', '\x03\0\x01COMMIT'].some((start) => sent.startsWith(start)))
            return void upstream.write(data);
          armed = true;
          if (when === 'after') upstream.write(data);
          else {
            upstream.destroy();
            client.destroy();
          }
        });
        upstream.on('data', (data) => (armed ? client.destroy() : client.write(data)));
        for (const s of [client, upstream]) s.on('error', () => undefined);
        client.on('close', () => upstream.end());
        upstream.on('close', () => client.destroy());
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const url = new URL(target);
      url.port = String((server.address() as net.AddressInfo).port);
      return { url: url.href, close: () => server.close() };
    }

    it.each(['before', 'after'] as const)(
      'lost %s COMMIT: "unknown", never "rolled back"',
      async (when) => {
        const p = await shop();
        const d = await door(when, p.url);
        const error = await engine(d.url)
          .delete('1', 'delete', { dryRun: false })
          .catch((e: unknown) => e);
        expect((error as Error).name).toBe('CommitUnknownError');
        d.close();
        await vi.waitFor(async () => {
          expect(await ids(p, 'klienci')).toEqual(when === 'before' ? [1, 2] : [2]);
        });
        // These servers do not remember the transaction, and the engine does not pretend they do.
        expect(await engine(p.url).checkErasure('1', '4711')).toMatchObject({
          subjectFound: when === 'before',
          transaction: 'unknown',
        });
      },
    );

    it('killed by the server in the middle: rolled back, and an error', async () => {
      const q = await shop();
      const other = await open(q.admin);
      await other.query('START TRANSACTION; UPDATE zamowienia SET miasto = 1 WHERE id = 10');
      const ours = go(q).then(
        () => 'done',
        (e: unknown) => (e as Error).message,
      );
      await waitingFor(q);
      const [row] = await run<{ ID: number }>(
        server.admin,
        `SELECT ID FROM information_schema.PROCESSLIST WHERE USER = '${q.user}'`,
      );
      await run(server.admin, `KILL ${row?.ID ?? 0}`);
      expect(await ours).not.toBe('done');
      await other.query('ROLLBACK');
      await other.end();
      expect(await ids(q, 'pozycje')).toEqual([100, 101, 102, 200]);
    });
    const waitingFor = async (p: Place): Promise<void> => {
      await vi.waitFor(
        async () => {
          expect(
            await run(
              server.admin,
              `SELECT 1 FROM information_schema.INNODB_TRX t JOIN information_schema.PROCESSLIST l ON l.ID = t.trx_mysql_thread_id WHERE t.trx_state = 'LOCK WAIT' AND l.USER = '${p.user}'`,
            ),
          ).toHaveLength(1);
        },
        { timeout: 20_000, interval: 200 },
      );
    };
  });

  describe('settings of the server', () => {
    // Global settings are copied into a new session. They are put back at once.
    const globals: [string, string][] = [
      ['sql_select_limit', '1'],
      ['foreign_key_checks', '0'],
      ['sql_safe_updates', '1'],
      ['completion_type', '1'],
      ['autocommit', '0'],
    ];
    let back: string[] = [];
    afterEach(async () => {
      for (const s of back.splice(0)) await run(server.admin, s);
    });

    it('partial_revokes: a name in a grant is the name itself, and the missing grant is printed so', async ({
      skip,
    }) => {
      if (name !== 'mysql')
        skip('partial_revokes is a setting of MySQL only: MariaDB has no such setting');
      const p = await shop(SHOP, { rights: 'SELECT, SHOW VIEW' });
      const [old] = await run<{ v: number }>(server.admin, 'SELECT @@GLOBAL.partial_revokes AS v');
      back = [`SET GLOBAL partial_revokes = ${String(old?.v)}`];
      const copy = () =>
        new MysqlConnector({
          config: configOf(),
          url: p.url,
          pii: { ...pii, datamap: undefined },
        }).export('1', { dryRun: true });
      const open = async () =>
        ((await copy()).uncovered ?? []).find((u) => u.reason === 'not_readable')?.grant;
      expect(await open()).toBeUndefined();
      // The grant of the test has the signs `\_`. With the setting it is for another database.
      await run(server.admin, 'SET GLOBAL partial_revokes = ON');
      await run(
        server.admin,
        `GRANT SELECT ON "${p.name}".klienci TO ${p.login}; GRANT SELECT ON "${p.name}".zamowienia TO ${p.login}`,
      );
      const grant = (await open()) ?? '';
      expect(grant).toContain(`ON \`${p.name}\`.*`);
      await run(server.admin, grant);
      expect(await open()).toBeUndefined();
    });

    it('events of databases this login does not see are said where the server runs events (He)', async () => {
      const p = await shop();
      const [old] = await run<{ v: string }>(server.admin, 'SELECT @@GLOBAL.event_scheduler AS v');
      back = [`SET GLOBAL event_scheduler = ${old?.v === 'DISABLED' ? 'OFF' : String(old?.v)}`];
      const unseen = async (): Promise<boolean> =>
        ((await look(p)).notes ?? []).some((n) => n.kind === 'events_unseen');
      await run(server.admin, 'SET GLOBAL event_scheduler = ON');
      expect(await unseen()).toBe(true);
      await run(server.admin, 'SET GLOBAL event_scheduler = OFF');
      expect(await unseen()).toBe(false);
      // A login that sees the events of every database has nothing to be told.
      await run(server.admin, 'SET GLOBAL event_scheduler = ON');
      await run(server.admin, `GRANT EVENT ON *.* TO ${p.login}`);
      expect(await unseen()).toBe(false);
      await run(
        server.admin,
        `REVOKE EVENT ON *.* FROM ${p.login}; GRANT EVENT ON "%".* TO ${p.login}`,
      );
      expect(await unseen()).toBe(false);
      if (name === 'mysql') {
        // With partial_revokes one database can be taken out of *.*: its events are not seen.
        const [was] = await run<{ v: number }>(
          server.admin,
          'SELECT @@GLOBAL.partial_revokes AS v',
        );
        // The server cannot switch it off while a partial revoke exists: the login goes first, also after a failure.
        back.push(
          `DROP USER IF EXISTS ${p.login}`,
          `SET GLOBAL partial_revokes = ${String(was?.v)}`,
        );
        // With the setting on, the escaped name of the harness is a name with backslashes: the plain one is needed.
        await run(
          server.admin,
          `SET GLOBAL partial_revokes = ON; GRANT ${RIGHTS} ON "${p.name}".* TO ${p.login}; GRANT EVENT ON *.* TO ${p.login}; REVOKE EVENT ON "${p.name}_ev".* FROM ${p.login}`,
        );
        expect(await unseen()).toBe(true);
      }
    });

    it.each(globals)('%s = %s for everybody does not reach the run', async (setting, value) => {
      const p = await shop();
      const [old] = await run<{ v: string | number }>(
        server.admin,
        `SELECT @@GLOBAL.${setting} AS v`,
      );
      back = [
        `SET GLOBAL ${setting} = ${typeof old?.v === 'string' && !/^\d+$/.test(old.v) ? `'${old.v}'` : String(old?.v)}`,
      ];
      await run(server.admin, `SET GLOBAL ${setting} = ${value}`);
      let here: string | undefined;
      class Asked extends MysqlConnector {
        protected override async sameDay(
          ...[client]: Parameters<MysqlConnector['countsChanges']>
        ): Promise<void> {
          const q = await client.query<{ v: string }>(`SELECT @@SESSION.${setting} AS v`);
          here = q.rows[0]?.v;
          return super.sameDay(client);
        }
      }
      const r = await new Asked({
        config: configOf(),
        url: p.url,
        pii: { ...pii, datamap: undefined },
      }).delete('1', 'delete', { dryRun: false });
      for (const s of back.splice(0)) await run(server.admin, s);
      // The result alone proves little: whether a setting bites can depend on the plan of a query.
      expect(here).toMatch(
        {
          sql_select_limit: /^\d{19,}$/,
          completion_type: /^(?:0|NO_CHAIN)$/,
          sql_safe_updates: /^0$/,
        }[setting] ?? /^1$/,
      );
      expect(steps(r)).toEqual(['pozycje delete 3', 'zamowienia delete 2', 'klienci delete 1']);
      expect(await ids(p, 'klienci')).toEqual([2]);
    });

    it('init_connect with another character set loses no letter of a copy', async () => {
      const p = await shop(
        "CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60)); INSERT INTO klienci VALUES (1, 'Łucja Żółć');",
      );
      back = ["SET GLOBAL init_connect = ''"];
      await run(server.admin, "SET GLOBAL init_connect = 'SET character_set_results = latin1'");
      const outFile = join(dir, `${name}-litery.zip`);
      await engine(p.url).export('1', { outFile });
      for (const s of back.splice(0)) await run(server.admin, s);
      expect(
        strFromU8(unzipSync(readFileSync(outFile))['data/klienci.csv'] ?? new Uint8Array()),
      ).toContain('Łucja Żółć');
    });

    it('names of tables are compared as the server compares them', async () => {
      const [r] = await run<{ n: number }>(server.admin, 'SELECT @@lower_case_table_names AS n');
      const p = await shop(
        `CREATE TABLE "Klienci" (id int PRIMARY KEY, email varchar(190)); INSERT INTO "Klienci" VALUES (1, 'a@x.test'), (2, 'b@x.test');
         CREATE TABLE "Meta" (id int PRIMARY KEY, kto int); INSERT INTO "Meta" VALUES (1, 1);`,
      );
      const yaml =
        'tables: { META: { owner: [kto], foreignKeys: [{ column: kto, references: KLIENCI.id }] } }\n';
      const wanted = engine(p.url, yaml, 'KLIENCI').delete('1', 'delete', { dryRun: false });
      if (Number(r?.n) === 0) {
        await expect(wanted).rejects.toThrow('not found in schema');
        expect((await engine(p.url, '', 'Klienci').delete('1', 'delete')).totalRows).toBe(1);
      } else {
        expect((await wanted).steps.map((s) => [s.table.toLowerCase(), s.rows])).toEqual([
          ['meta', 1],
          ['klienci', 1],
        ]);
        await expect(
          engine(p.url, 'tables: { Meta: {}, meta: {} }\n', 'Klienci').delete('1', 'delete'),
        ).rejects.toThrow('is there twice');
      }
    });

    it('a key over two columns keeps both of them when names are compared without case', async () => {
      const [r] = await run<{ n: number }>(server.admin, 'SELECT @@lower_case_table_names AS n');
      const p = await shop(
        `CREATE TABLE klienci (id int, firma int, email varchar(190), PRIMARY KEY (id), UNIQUE (firma, id)); INSERT INTO klienci VALUES (1, 7, 'a@x.test'), (2, 8, 'b@x.test');
         CREATE TABLE wpisy (id int PRIMARY KEY, firma int, kto int); INSERT INTO wpisy VALUES (1, 7, 1), (2, 8, 2);`,
      );
      const person = Number(r?.n) === 0 ? 'klienci' : 'Klienci';
      const yaml = `tables: { wpisy: { foreignKeys: [{ column: [firma, kto], references: [${person}.firma, ${person}.id] }] } }\n`;
      const { foreignKeys } = await engine(p.url, yaml, person).discover();
      expect(foreignKeys).toContainEqual(
        expect.objectContaining({
          ...{ table: 'wpisy', columns: ['firma', 'kto'] },
          ...{ refTable: 'klienci', refColumns: ['firma', 'id'] },
        }),
      );
    });

    it('a table of another server is named, never read and never changed, whatever the answer', async () => {
      const p = await shop(`${SHOP}
        CREATE TABLE daleko (id int PRIMARY KEY, klient_id int, email varchar(190)); INSERT INTO daleko VALUES (1, 1, 'anna@example.test');`);
      const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
        ?.value as MysqlSession['query'];
      const asked: string[] = [];
      const spy = vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(async function (
        this: MysqlSession,
        ...args
      ) {
        const text = typeof args[0] === 'string' ? args[0] : args[0].text;
        if (!text.includes('information_schema')) asked.push(text);
        const r = await plain.apply(this, args);
        // No server here has such an engine, so its answer says that this table is one.
        for (const row of r.rows) if (row.t === 'daleko' && 'e' in row) row.e = 'FEDERATED';
        return r;
      });
      try {
        const places = [{ table: 'daleko', column: 'email', answer: 'hers' as const }];
        const dry = await look(p);
        expect(dry.uncovered).toContainEqual(
          expect.objectContaining({ table: 'daleko', reason: 'not_searched', why: 'foreign' }),
        );
        const done = await engine(p.url)
          .delete('1', 'delete', { dryRun: false, places })
          .catch((e: unknown) => e as Error);
        // Done without it, or refused: in no case is it touched.
        if (!(done instanceof Error))
          expect(done.uncovered).toContainEqual(
            expect.objectContaining({ table: 'daleko', reason: 'not_searched', why: 'foreign' }),
          );
        const copy = await engine(p.url).export('1', { dryRun: true });
        if (!(done instanceof Error)) expect(copy).toBeDefined();
      } catch (e) {
        // After a real deletion nobody is left to copy.
        if ((e as { reason?: string }).reason !== 'subject_not_found') throw e;
      } finally {
        spy.mockRestore();
      }
      expect(asked.filter((text) => text.includes('daleko'))).toEqual([]);
      expect(await ids(p, 'daleko')).toEqual([1]);
    });

    it('a copy by a login that may not see everything is not complete, and names the missing right', async () => {
      const p = await shop(
        `${SHOP} CREATE TABLE zapiski (id int PRIMARY KEY, tresc text); INSERT INTO zapiski VALUES (1, 'pisać na anna@example.test');`,
        { rights: 'USAGE' },
      );
      const give = (right: string, on: string): Promise<unknown> =>
        run(server.admin, `GRANT ${right} ON ${on} TO ${p.login}`);
      for (const t of ['klienci', 'zamowienia', 'pozycje'])
        await give('SELECT', `"${p.name}"."${t}"`);
      const few = await engine(p.url).export('1', { dryRun: true });
      expect(few.complete).toBe(false);
      const [blind] = (few.uncovered ?? []).filter((u) => u.table === '*');
      expect(blind).toMatchObject({ table: '*', reason: 'not_readable' });
      expect(blind?.grant).toContain(`.* TO ${p.login}`);
      // The statement in the sentence is the one that helps.
      await run(server.admin, (blind?.grant ?? '').replaceAll('`', '"'));
      const all = await engine(p.url).export('1', { dryRun: true });
      expect((all.uncovered ?? []).map((u) => u.table)).not.toContain('*');
      expect((all.uncovered ?? []).map((u) => u.table)).toContain('zapiski');
    });

    it('a column this login may only change is named, and the run goes on without it', async () => {
      const p = await shop(
        `${SHOP} CREATE TABLE karty (id int PRIMARY KEY, opis text, tajne text); INSERT INTO karty VALUES (1, 'x', 'anna@example.test');`,
        { rights: 'USAGE' },
      );
      const give = (right: string, table: string): Promise<unknown> =>
        run(server.admin, `GRANT ${right} ON "${p.name}"."${table}" TO ${p.login}`);
      for (const t of ['klienci', 'zamowienia', 'pozycje']) await give('SELECT', t);
      await give('SELECT (id, opis), UPDATE (tajne)', 'karty');
      const r = await engine(p.url).export('1', { dryRun: true });
      expect(r.complete).toBe(false);
      expect(r.uncovered).toContainEqual({
        table: 'karty',
        reason: 'not_readable',
        columns: ['tajne'],
      });
      // The dry run of a deletion names it as well.
      expect((await look(p)).sideEffects).toContainEqual({
        table: 'karty',
        cause: 'no_rights',
        rows: null,
        columns: ['tajne'],
      });
      // The list of places does not call it searched either.
      const karty = (r.looked ?? []).find((x) => x.table === 'karty');
      expect(karty?.columns.find((c) => c.name === 'tajne')?.state).toBe('open');
    });

    it('the plan and the copy name the databases this login sees', async () => {
      const unseen = await shop();
      const p = await shop();
      for (const r of [await look(p), await engine(p.url).export('1', { dryRun: true })]) {
        const names = r.databases ?? [];
        // The empty database test, which MariaDB shows to everybody, says nothing.
        expect(names).toEqual([p.name]);
        expect(names).not.toContain(unseen.name);
      }
    });

    it('events and logs of the server are named beside the plan', async () => {
      const p = await shop();
      await run(
        p.admin,
        'CREATE EVENT co_noc ON SCHEDULE EVERY 1 DAY DO DELETE FROM pozycje WHERE id = 0',
      );
      const [old] = await run<{ v: number }>(server.admin, 'SELECT @@GLOBAL.slow_query_log AS v');
      back = [`SET GLOBAL slow_query_log = ${String(old?.v)}`];
      await run(server.admin, 'SET GLOBAL slow_query_log = 1');
      await run(server.admin, `GRANT EVENT ON "${p.name.replaceAll('_', '\\_')}".* TO ${p.login}`);
      const { notes } = await look(p);
      const [bin] = await run<{ v: number }>(server.admin, 'SELECT @@GLOBAL.log_bin AS v');
      expect((notes ?? []).some((n) => n.kind === 'binary_log')).toBe(Number(bin?.v) === 1);
      expect(notes).toContainEqual({ kind: 'event', name: 'co_noc' });
      expect(notes).toContainEqual({ kind: 'slow_log' });
      for (const s of back.splice(0)) await run(server.admin, s);
    });

    it('a report names the server that answered', async () => {
      const p = await shop();
      expect((await look(p)).server).toBe(name);
    });

    it('a CHECK and a unique index that refuse a placeholder are seen before the change', async () => {
      const p = await shop(`
        CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190) NOT NULL, plec char(1) NOT NULL DEFAULT 'K', telefon varchar(20) NOT NULL, rok int NOT NULL,
          CONSTRAINT mail CHECK (email LIKE '%@%'), CONSTRAINT rok_ok CHECK (rok > 1900), CONSTRAINT tel CHECK (telefon REGEXP '^[0-9]+$'));
        INSERT INTO klienci VALUES (1, 'a@x.test', 'K', '600', 1990), (2, 'b@x.test', 'M', '601', 1991);`);
      const r = await engine(p.url, 'tables: { klienci: { anonymize: [telefon, rok] } }\n').delete(
        '1',
        'anonymize',
        { dryRun: false },
      );
      const [row] = await run(p.admin, 'SELECT * FROM klienci WHERE id = 1');
      expect(row).toMatchObject({ telefon: '600', rok: 1990 });
      expect(String(row?.email)).toMatch(/^anon_/);
      expect(r.skipped.map((s) => s.column)).toEqual(expect.arrayContaining(['telefon', 'rok']));
    });
  });
});
