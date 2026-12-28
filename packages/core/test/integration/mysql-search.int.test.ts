/**
 * The search for her values on real MySQL and MariaDB: it holds nobody up, what changes on the way is seen,
 * and every column of the server is in the list of places. The same for PostgreSQL is in `engine-locks` and
 * `engine-everything`, which look inside of its driver or ask for things that do not exist here.
 */
import type pg from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
  MysqlConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { mariadb, mysql } from '../../src/engine/mysql-catalog.js';
import { MysqlSession } from '../../src/engine/mysql.js';
import { CONNECTOR_YAML } from './harness.js';
import { mysqlHarness, open, run, SERVERS, type Place } from './mysql-harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190));
  INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'b@example.test');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, uwagi text, FOREIGN KEY (klient_id) REFERENCES klienci (id));
  INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'y');
  CREATE TABLE meta (id int PRIMARY KEY, wartosc text);
  INSERT INTO meta VALUES (1, 'pisze anna@example.test'), (2, 'z');`;
const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
  ?.value as MysqlSession['query'];
/** Sees every statement of the engine before it is sent. */
const watch = (seen: (text: string) => Promise<void> | void): void => {
  vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(async function (
    this: MysqlSession,
    ...args
  ) {
    await seen(typeof args[0] === 'string' ? args[0] : args[0].text);
    return plain.apply(this, args);
  });
};
afterEach(() => {
  vi.restoreAllMocks();
});
/** The query that goes through one table for her values. */
const isSearch = (text: string): boolean => text.startsWith('SELECT CASE WHEN MAX(');

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  afterAll(() => harness.stop());

  const engine = (p: Place, yaml = ''): MysqlConnector =>
    new MysqlConnector({
      config: parseConnectorConfig(
        `version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n${yaml}`,
      ).config,
      url: p.url,
      pii: { ...pii, datamap: undefined },
    });
  const shop = async (...statements: string[]): Promise<Place> => {
    const p = await harness.place();
    await run(p.admin, SHOP);
    for (const s of statements) await run(p.admin, s);
    return p;
  };
  const go = (p: Place, more: DeleteOptions = {}): Promise<DeleteResult> =>
    engine(p).delete('1', 'delete', { dryRun: false, ...more });
  const ids = async (p: Place, table: string): Promise<number[]> =>
    (await run<{ id: number }>(p.admin, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

  it('a deletion, a plan and a copy search outside of any transaction', async () => {
    for (const what of ['plan', 'copy', 'deletion'] as const) {
      const p = await shop();
      let inside = false;
      const searches: boolean[] = [];
      let begun = 0;
      watch((text) => {
        if (text.startsWith('START TRANSACTION')) {
          inside = true;
          begun += 1;
        } else if (/^(?:COMMIT|ROLLBACK)\b/.test(text)) inside = false;
        else if (isSearch(text)) searches.push(inside);
      });
      const r =
        what === 'copy'
          ? await engine(p).export('1', { dryRun: true })
          : await go(p, { dryRun: what === 'plan' });
      vi.restoreAllMocks();
      expect(r.uncovered).toMatchObject([{ table: 'meta', columns: ['wartosc'], rows: 1 }]);
      expect([what, searches.length > 0, searches.includes(true)]).toEqual([what, true, false]);
      // Once as a rehearsal and once for good.
      expect([what, begun]).toEqual([what, 2]);
    }
  });

  it('a migration gets its lock while the search is on, and the run says that the tables changed', async () => {
    const p = await shop();
    const got: string[] = [];
    watch(async (text) => {
      if (!isSearch(text) || got.length > 0) return;
      got.push('asked');
      const other = await open(p.admin);
      try {
        await other.query('SET SESSION lock_wait_timeout = 1');
        for (const table of ['klienci', 'zamowienia'])
          got.push(
            await other.query(`ALTER TABLE ${table} ADD COLUMN nowa int`).then(
              () => `${table} changed`,
              (e: unknown) => (e as Error).message,
            ),
          );
      } finally {
        await other.end();
      }
    });
    await expect(go(p)).rejects.toMatchObject({ reason: 'schema_changed' });
    expect(got).toEqual(['asked', 'klienci changed', 'zamowienia changed']);
    expect(await ids(p, 'klienci')).toEqual([1, 2]);
  });

  /** Does something in another session at the moment the transaction that deletes begins. */
  const meanwhile = (what: () => Promise<unknown>): { searches: () => number } => {
    let done = false;
    let after = 0;
    watch(async (text) => {
      if (done && isSearch(text)) after += 1;
      if (done || !text.startsWith('START TRANSACTION READ WRITE')) return;
      done = true;
      await what();
    });
    return { searches: () => (done ? after : -1) };
  };

  it('a row of hers that comes meanwhile is deleted with the rest, and the search is made again', async () => {
    const p = await shop();
    const seen = meanwhile(() => run(p.admin, "INSERT INTO zamowienia VALUES (3, 1, 'nowe')"));
    const r = await go(p);
    expect(seen.searches()).toBeGreaterThan(0);
    expect(r.uncovered).toMatchObject([{ table: 'meta', rows: 1 }]);
    expect(await ids(p, 'zamowienia')).toEqual([2]);
  });

  it('rows a person called hers are read again: what is not hers any more stays', async () => {
    const p = await shop("INSERT INTO meta VALUES (3, 'tez anna@example.test')");
    const seen = meanwhile(() => run(p.admin, "UPDATE meta SET wartosc = 'nic' WHERE id = 1"));
    const r = await go(p, { places: [{ table: 'meta', column: 'wartosc', answer: 'hers' }] });
    expect(seen.searches()).not.toBe(-1);
    expect(r.steps.find((s) => s.table === 'meta')?.rows).toBe(1);
    expect(await ids(p, 'meta')).toEqual([1, 2]);
  });

  it('a column of files is named once, also where her address is in it; a key to her settles it', async () => {
    const p = await shop(
      'CREATE TABLE pliki (id int PRIMARY KEY, zawartosc longblob)',
      "INSERT INTO pliki VALUES (1, CONCAT(X'00FF', 'anna@example.test'))",
      'CREATE TABLE zdjecia (id int PRIMARY KEY, klient_id int, plik blob, FOREIGN KEY (klient_id) REFERENCES klienci (id))',
    );
    const about = async (yaml: string, table: string): Promise<unknown[]> =>
      ((await engine(p, yaml).export('1', { dryRun: true })).uncovered ?? []).filter(
        (u) => u.table === table,
      );
    expect(await about('', 'pliki')).toEqual([
      { table: 'pliki', reason: 'not_searched', columns: ['zawartosc'], why: 'type' },
    ]);
    expect(await about('', 'zdjecia')).toEqual([]);
    const settled =
      "tables: { pliki: { notSearched: [{ column: zawartosc, reason: 'zdjęcia towarów' }] } }\n";
    expect(await about(settled, 'pliki')).toEqual([]);
  });

  it('the same phone with the same desk for two people points at nobody alone', async () => {
    // MySQL 8.4 pushed the comparison into each branch of a UNION and lost the row of the other person
    // (derived_condition_pushdown): then her phone was hers alone, and a text with it was looked for.
    const p = await harness.place();
    await run(
      p.admin,
      `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190), telefon varchar(60));
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '22 123 45 67 wew. 12'), (2, 'b@example.pl', '+48 22 123-45-67 w.012');
       CREATE TABLE wpisy (id int PRIMARY KEY, tresc text); INSERT INTO wpisy VALUES (1, 'dzwonić 22 123 45 67 w. 12');`,
    );
    const r = await engine(p).delete('1', 'delete', { dryRun: true });
    // Named as a value of two people, never as hers: `looks_linked` here would be the old fault of MySQL again.
    expect((r.uncovered ?? []).filter((u) => u.table === 'wpisy')).toEqual([
      { table: 'wpisy', reason: 'not_searched', why: 'same_value', columns: ['tresc'], rows: 1 },
    ]);
  });

  it('every column of every table and view this login sees is in the list, and a hole is open', async () => {
    const p = await shop(
      'CREATE VIEW widok AS SELECT id, email FROM klienci',
      `CREATE TABLE typy (id int PRIMARY KEY, a char(9), b enum('x','y'), c set('x','y'), d year, e bit(8), f geometry, g json, h time, i double, j decimal(20,0), k binary(16), l tinytext, m date, n bigint,
         o bigint GENERATED ALWAYS AS (n + 1) STORED) ENGINE=InnoDB;
       INSERT INTO typy (id) VALUES (1)`,
      'CREATE TABLE stara (id int PRIMARY KEY, v varchar(50)) ENGINE=MyISAM',
    );
    const wanted = (
      await run<{ t: string; c: string }>(
        server.admin,
        'SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY 1, 2',
        [p.name],
      )
    ).map(({ t, c }) => `${t}.${c}`);
    for (const r of [
      await go(p, { dryRun: true }),
      await engine(p).export('1', { dryRun: true }),
    ]) {
      const own = (r.looked ?? []).filter((x) => !x.table.includes('.'));
      const seen = own.flatMap((x) => x.columns.map((c) => `${x.table}.${c.name}`));
      expect(seen.sort()).toEqual(wanted.sort());
      const state = (table: string, column: string): string | undefined =>
        own.find((x) => x.table === table)?.columns.find((c) => c.name === column)?.state;
      expect(
        ['a', 'b', 'c', 'e', 'f', 'g', 'h', 'i', 'j', 'l', 'm', 'n'].map((c) => state('typy', c)),
      ).toEqual([
        ...['searched', 'searched', 'searched', 'no_value', 'no_value', 'searched'],
        ...['no_value', 'no_value', 'searched', 'searched', 'no_value', 'searched'],
      ]);
      expect([state('widok', 'email'), state('stara', 'v'), state('meta', 'wartosc')]).toEqual([
        ...['view', 'searched', 'searched'],
      ]);
      // What is open in the list is named for a person as well.
      for (const { table, columns } of own)
        for (const c of columns.filter((x) => x.state === 'open'))
          expect([
            table,
            c.name,
            (r.uncovered ?? []).some(
              (u) => u.table === table && (u.columns?.includes(c.name) ?? true),
            ),
          ]).toEqual([table, c.name, true]);
    }
  });

  it('one number over several periods (WITHOUT OVERLAPS) is refused, and every row stays', async ({
    skip,
  }) => {
    if (server.name !== 'mariadb')
      skip('only MariaDB has keys over periods of time (WITHOUT OVERLAPS): MySQL has no such key');
    const p = await harness.place();
    await run(
      p.admin,
      'CREATE TABLE klienci (id int, od date, do_dnia date, email varchar(190), PERIOD FOR okres (od, do_dnia), PRIMARY KEY (id, okres WITHOUT OVERLAPS))',
    );
    await run(
      p.admin,
      "INSERT INTO klienci VALUES (1, '2024-01-01', '2025-01-01', 'stary@example.test'), (1, '2025-01-01', '2026-01-01', 'anna@example.test'), (2, '2024-01-01', '2026-01-01', 'b@example.test')",
    );
    for (const dryRun of [true, false])
      await expect(go(p, { dryRun })).rejects.toMatchObject({ reason: 'subject_not_unique' });
    expect(await ids(p, 'klienci')).toEqual([1, 1, 2]);
  });

  describe('names that this server calls equal', () => {
    class Inside extends MysqlConnector {
      ask<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
        return this.withClient('discover', {} as never, fn);
      }
      mark(): Promise<string> {
        return this.ask((client) => this.schemaMark(client));
      }
    }
    const inside = (p: Place): Inside =>
      new Inside({
        config: parseConnectorConfig(
          'version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n',
        ).config,
        url: p.url,
        pii: { ...pii, datamap: undefined },
      });
    /** One more database that this login may read, gone at the end of the test. */
    const beside = async (p: Place, name: string, work: () => Promise<void>): Promise<void> => {
      // Fails when there is one: nothing of somebody else is ever dropped here.
      await run(server.admin, `CREATE DATABASE "${name}" CHARACTER SET utf8mb4`);
      try {
        await run(server.admin, `GRANT SELECT, TRIGGER, EVENT ON "${name}".* TO ${p.login}`);
        await work();
      } finally {
        await run(server.admin, `DROP DATABASE "${name}"`);
      }
    };

    it('triggers, events and tables of a database that differs by an accent stay out', async () => {
      const p = await shop();
      await run(server.admin, `GRANT EVENT ON "${p.name.replaceAll('_', '\\_')}".* TO ${p.login}`);
      const twin = p.name.replace('sklepy', 'sklepý');
      await beside(p, twin, async () => {
        const at = `"${twin}"`;
        for (const ddl of [
          `CREATE TABLE ${at}.klienci (id int PRIMARY KEY, nip varchar(20), email varchar(190))`,
          `CREATE TABLE ${at}.obce (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES ${at}.klienci (id))`,
          `INSERT INTO ${at}.klienci VALUES (1, '1', 'ktos@example.test')`,
          `INSERT INTO ${at}.obce VALUES (5, 1)`,
        ])
          await run(server.admin, ddl);
        const mark = await inside(p).mark();
        await run(
          server.admin,
          `CREATE TRIGGER ${at}.w AFTER DELETE ON ${at}.klienci FOR EACH ROW SET @x = 1; CREATE EVENT ${at}.co_noc ON SCHEDULE EVERY 1 DAY DO SET @x = 1`,
        );
        expect(await inside(p).mark()).toBe(mark);
        const plan = await go(p, { dryRun: true });
        expect((plan.notes ?? []).filter((n) => n.kind === 'event')).toEqual([]);
        expect(plan.steps.map((s) => [s.table, s.rows])).toEqual([
          ['zamowienia', 1],
          ['klienci', 1],
        ]);
        await go(p);
        const left = await run<{ n: number }>(
          server.admin,
          `SELECT (SELECT count(*) FROM ${at}.klienci) + (SELECT count(*) FROM ${at}.obce) AS n`,
        );
        expect(left).toEqual([{ n: 2 }]);
      });
    });

    it('a grant that names this database only as a pattern counts as a pattern, and the refusal names it', async () => {
      const p = await shop();
      // `_` in a name of a grant matches any sign: MariaDB then takes every line that matches.
      await run(server.admin, `GRANT EVENT ON "${p.name}".* TO ${p.login}`);
      const refusals = (await engine(p).delete('1', 'delete')).refusals ?? [];
      if (server.name === 'mysql') expect(refusals).toEqual([]);
      else
        expect(refusals).toContainEqual(
          expect.objectContaining({
            why: 'no_proof',
            grantsBy: 'each',
            grants: [
              expect.stringMatching(new RegExp(`^GRANT EVENT ON ["\`]${p.name}["\`]\\.\\* TO `)),
            ],
          }),
        );
    });

    it('a refusal says "other databases" only of a line that is a pattern', async () => {
      const p = await shop();
      const escaped = p.name.replaceAll('_', '\\_');
      await run(
        server.admin,
        `REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${p.login}; GRANT SELECT, SHOW VIEW, UPDATE, DELETE ON "${escaped}".* TO ${p.login}; GRANT PROCESS ON *.* TO ${p.login}`,
      );
      const { refusals = [] } = await engine(p).delete('1', 'delete');
      const said = refusals.find((f) => f.why === 'no_proof');
      // MySQL and MariaDB write the rights in another order: the line on the escaped name, without TRIGGER.
      expect(said?.grants).toEqual([
        expect.stringMatching(/^GRANT (?!.*TRIGGER)[A-Z, ]+ ON ["`]sk\\_sklepy\\_/),
      ]);
      const { refusalsPl } = await import('../../../connectors/src/orchestrator.js');
      const text = refusalsPl(refusals).join(' ');
      expect(text).not.toContain('innych baz');
      expect(text).toContain('Dopisz je tam');
    });

    it('a database that only looks like one of the server is searched like any other', async () => {
      const p = await shop();
      await beside(p, 'sýs', async () => {
        await run(server.admin, 'CREATE TABLE "sýs".listy (id int PRIMARY KEY, tresc text)');
        await run(server.admin, 'INSERT INTO "sýs".listy VALUES (1, \'do anna@example.test\')');
        const r = await engine(p).export('1', { dryRun: true });
        expect([r.complete, (r.uncovered ?? []).map((u) => u.table)]).toEqual([
          false,
          expect.arrayContaining(['sýs.listy']),
        ]);
      });
    });

    it('a table of another database that is called like hers and is empty is no question', async () => {
      const p = await shop('DROP TABLE meta');
      const other = `${p.name}_szablon`;
      await beside(p, other, async () => {
        const table = `${other}.szablon_zamowienia`;
        await run(
          server.admin,
          `CREATE TABLE "${other}".szablon_zamowienia (id int PRIMARY KEY, klient_id int, email varchar(190))`,
        );
        const look = async () => {
          const r = await engine(p).export('1', { dryRun: true });
          return [
            r.complete,
            (r.uncovered ?? []).filter((u) => u.table === table).map((u) => u.reason),
          ];
        };
        expect(await look()).toEqual([true, []]);
        await run(server.admin, `INSERT INTO "${other}".szablon_zamowienia VALUES (1, 1, NULL)`);
        expect(await look()).toEqual([false, ['other_schema']]);
      });
    });

    it('two tables that differ by an accent keep their own unique columns', async () => {
      const p = await shop(
        'CREATE TABLE kody (id int PRIMARY KEY, numer varchar(50), UNIQUE KEY u (numer))',
        'CREATE TABLE "kódy" (id int PRIMARY KEY, numer varchar(50), UNIQUE KEY u (numer))',
      );
      const { other } = server.name === 'mariadb' ? mariadb : mysql;
      const unique = (await inside(p).ask(async (c) => other?.unique(c, p.name))) ?? [];
      expect(unique.filter((u) => u.t.startsWith('k') && u.c === 'numer').map((u) => u.t)).toEqual(
        expect.arrayContaining(['kody', 'kódy']),
      );
    });
  });

  it('a name in the config that the database does not have is refused, and nothing of it runs as SQL', async () => {
    const p = await shop();
    for (const name of ['x"; DROP TABLE meta; -- ', 'x`; DROP TABLE meta; -- ', "x' OR 1=1 -- "]) {
      const yaml = `tables: { meta: { anonymize: [${JSON.stringify(name)}] } }\n`;
      await expect(
        Promise.resolve().then(() => engine(p, yaml).delete('1', 'delete', { dryRun: false })),
      ).rejects.toBeDefined();
    }
    expect([await ids(p, 'meta'), await ids(p, 'klienci')]).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });
});
