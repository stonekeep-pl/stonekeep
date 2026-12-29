/**
 * The weaknesses a hostile test proved on PostgreSQL (praca/D/CHMURA-SILNIK.md), asked again on real
 * MySQL and MariaDB. Every case says what should happen.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import {
  MysqlConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import type { ScopeFinding } from '../../src/engine/types.js';
import type { Unseen } from '../../src/engine/ways-out.js';
import { CONNECTOR_YAML } from './harness.js';
import { mysqlHarness, RIGHTS, run, SERVERS, type Place } from './mysql-harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'sk-mysql-cloud-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const options = (url: string, yaml = '') => ({
  config: parseConnectorConfig(
    `version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n${yaml}`,
  ).config,
  url,
  pii: { ...pii, datamap: undefined },
});
/** Without the refusal before the start, to see what the server itself does. */
class WithoutGate extends MysqlConnector {
  protected override gate(): Promise<ScopeFinding[]> {
    return Promise.resolve([]);
  }
  protected override unseen(): Promise<Unseen> {
    return Promise.resolve({ refused: [], trusted: [] });
  }
}
const KLIENCI = `CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60), email varchar(190));
  INSERT INTO klienci VALUES (1, 'k1', 'anna@example.test'), (2, 'k2', 'bartek@example.test');`;

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  afterAll(() => harness.stop());
  const base = async (ddl: string, first = KLIENCI): Promise<Place> => {
    const place = await harness.place();
    await run(place.admin, `${first}${ddl}`);
    return place;
  };
  const look = (p: Place, yaml = ''): Promise<DeleteResult> =>
    new MysqlConnector(options(p.url, yaml)).delete('1', 'delete');
  const go = (p: Place, yaml = '', more: DeleteOptions = {}): Promise<DeleteResult> =>
    new MysqlConnector(options(p.url, yaml)).delete('1', 'delete', { dryRun: false, ...more });
  const rows = (p: Place, text: string) => run(p.admin, text);
  /** A second database that the login of the engine sees too. */
  const neighbour = async (p: Place): Promise<string> => {
    const { name } = await harness.place();
    await run(server.admin, `GRANT ${RIGHTS} ON "${name.replaceAll('_', '\\_')}".* TO ${p.login}`);
    return name;
  };
  let files = 0;
  const copy = async (connector: MysqlConnector) => {
    const outFile = join(dir, `${server.name}-${(files += 1)}.zip`);
    const result = await connector.export('1', { outFile });
    return { result, zip: unzipSync(readFileSync(outFile)) };
  };

  it('1: a key that two people have stops the copy as well', async () => {
    const p = await base(
      '',
      `CREATE TABLE klienci (id int NOT NULL, imie varchar(60)); INSERT INTO klienci VALUES (1, 'Anna'), (1, 'Jan');`,
    );
    const stop = expect.objectContaining({ reason: 'subject_not_unique' }) as Error;
    await expect(copy(new MysqlConnector(options(p.url)))).rejects.toEqual(stop);
    await expect(new MysqlConnector(options(p.url)).export('1', { dryRun: true })).rejects.toEqual(
      stop,
    );
  });

  describe('3: a trigger cannot commit half of a run', () => {
    const OTHER = `CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, opis varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id));
      CREATE TABLE notatki (id int PRIMARY KEY, tresc varchar(60));
      INSERT INTO zamowienia VALUES (1, 1, 'x'), (2, 2, 'y'); INSERT INTO notatki VALUES (1, 'of k2');`;

    it.each([
      'TRUNCATE TABLE notatki',
      'ALTER TABLE zamowienia DROP COLUMN opis',
      'COMMIT',
      "PREPARE s FROM 'TRUNCATE TABLE notatki'",
    ])('the server takes no trigger with %s', async (statement) => {
      const p = await base(OTHER);
      await expect(
        rows(p, `CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW ${statement}`),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^ER_/) as string });
    });

    it.each(['TRUNCATE TABLE notatki', 'ALTER TABLE zamowienia DROP COLUMN opis', 'COMMIT'])(
      'hidden in a procedure, %s stops the run and everything is as before',
      async (statement) => {
        const p = await base(OTHER);
        await rows(p, `CREATE PROCEDURE zrob() ${statement}`);
        // A server may also refuse the trigger at once.
        const made = await rows(
          p,
          'CREATE TRIGGER t AFTER DELETE ON zamowienia FOR EACH ROW CALL zrob()',
        ).then(
          () => true,
          () => false,
        );
        if (made) {
          await expect(
            new WithoutGate(options(p.url)).delete('1', 'delete', { dryRun: false }),
          ).rejects.toThrow('Database error');
          // and the engine does not even begin
          expect((await look(p)).refusals?.map((f) => f.function)).toEqual(['zrob']);
        }
        expect(await rows(p, 'SELECT * FROM zamowienia')).toEqual([
          { id: 1, klient_id: 1, opis: 'x' },
          { id: 2, klient_id: 2, opis: 'y' },
        ]);
        expect(await rows(p, 'SELECT * FROM notatki')).toHaveLength(1);
      },
    );
  });

  const THREAD = `CREATE TABLE posty (id int PRIMARY KEY, klient_id int, rodzic_id int, usuniety tinyint(1) NOT NULL DEFAULT 0, opis varchar(60),
      FOREIGN KEY (klient_id) REFERENCES klienci (id) ON DELETE SET NULL, FOREIGN KEY (rodzic_id) REFERENCES posty (id) ON DELETE CASCADE);
    INSERT INTO posty VALUES (3, 1, NULL, 0, 'post of k1'), (5, 2, 3, 0, 'reply of k2');`;
  const TAKE = 'tables: { posty: { sharedRows: { action: delete, reason: test } } }\n';

  it('6: a trigger that keeps the row can only stop the run, so no link of others is cut', async () => {
    const p = await base(THREAD);
    await rows(
      p,
      "CREATE TRIGGER t BEFORE DELETE ON posty FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'kept'",
    );
    await expect(
      new WithoutGate(options(p.url, TAKE)).delete('1', 'delete', { dryRun: false }),
    ).rejects.toThrow('Database error');
    expect(await rows(p, 'SELECT id, rodzic_id FROM posty ORDER BY id')).toEqual([
      { id: 3, rodzic_id: null },
      { id: 5, rodzic_id: 3 },
    ]);
  });

  it('6: a run that deletes fewer rows than planned keeps no change', async () => {
    const p = await base(THREAD);
    // The shop gives her post to somebody else between the plan and the deletion.
    class Slow extends MysqlConnector {
      protected override async countsChanges(
        ...a: Parameters<MysqlConnector['countsChanges']>
      ): Promise<void> {
        await rows(p, 'UPDATE posty SET klient_id = 2 WHERE id = 3');
        return super.countsChanges(...a);
      }
    }
    await new Slow(options(p.url, TAKE))
      .delete('1', 'delete', { dryRun: false })
      .catch(() => undefined);
    expect(await rows(p, 'SELECT id, klient_id, rodzic_id FROM posty ORDER BY id')).toEqual([
      { id: 3, klient_id: 2, rodzic_id: null },
      { id: 5, klient_id: 2, rodzic_id: 3 },
    ]);
  });

  it('5: the invoice of another customer keeps its link to a note that stays', async () => {
    const p = await base(`
      CREATE TABLE notatki (id int PRIMARY KEY, klient_id int, opis varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id));
      CREATE TABLE faktury (id int PRIMARY KEY, klient_id int, notatki_id int, opis varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (notatki_id) REFERENCES notatki (id) ON DELETE SET NULL);
      INSERT INTO notatki VALUES (6, 1, 'note of k1'); INSERT INTO faktury VALUES (5, 1, NULL, 'invoice of k1'), (6, 2, 6, 'invoice of k2');`);
    await go(
      p,
      'tables: { faktury: { retain: { reason: test } }, notatki: { sharedRows: { action: keep, reason: test } } }\n',
    );
    const [note] = await rows(p, 'SELECT id FROM notatki');
    const [invoice] = await rows(p, 'SELECT notatki_id AS n FROM faktury WHERE id = 6');
    expect({ note: note?.id, invoice: invoice?.n }).toEqual({ note: 6, invoice: 6 });
  });

  it('4: her answer to a ticket of another customer is a question, also by a key inside the table', async () => {
    const p = await base(`
      CREATE TABLE tickets (id int PRIMARY KEY, klient_id int, rodzic_id int, opis varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (rodzic_id) REFERENCES tickets (id));
      INSERT INTO tickets VALUES (1, 2, NULL, 'k2 asks'), (2, 1, 1, 'k1 answers k2');`);
    expect((await look(p)).decisions).toMatchObject([
      { kind: 'shared', table: 'tickets', rows: 1 },
    ]);
  });

  it('4: the same when the thread is in another database', async () => {
    const p = await base('');
    const other = await neighbour(p);
    await rows(
      p,
      `CREATE TABLE "${other}"."watki" (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES "${p.name}"."klienci" (id));
       INSERT INTO "${other}"."watki" VALUES (1, 2);
       CREATE TABLE posty (id int PRIMARY KEY, klient_id int, watek_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (watek_id) REFERENCES "${other}"."watki" (id));
       INSERT INTO posty VALUES (1, 1, 1);`,
    );
    expect((await look(p)).decisions).toMatchObject([{ kind: 'shared', table: 'posty', rows: 1 }]);
  });

  describe('4c: a login that may read only parts of the database (role-rights.int and unread-table.int there)', () => {
    const ORDERS = `CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id));
      INSERT INTO zamowienia VALUES (10, 1), (20, 2);
      CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL, autor_id int, tresc varchar(60),
        FOREIGN KEY (zamowienie_id) REFERENCES zamowienia (id));
      INSERT INTO opinie VALUES (1, 10, 2, 'opinia Jana');`;
    /** Rights to klienci and zamowienia only, and to `opinie` what `of` says. */
    const partly = async (of: string | undefined): Promise<Place> => {
      const place = await harness.place({ rights: 'USAGE' });
      await run(place.admin, `${KLIENCI}${ORDERS}`);
      for (const t of ['klienci', 'zamowienia'])
        await run(server.admin, `GRANT ${RIGHTS} ON "${place.name}"."${t}" TO ${place.login}`);
      if (of !== undefined)
        await run(server.admin, `GRANT ${of} ON "${place.name}"."opinie" TO ${place.login}`);
      return place;
    };
    const all = (p: Place): Promise<string> =>
      Promise.all(
        ['klienci', 'zamowienia', 'opinie'].map((t) => rows(p, `SELECT * FROM ${t} ORDER BY id`)),
      ).then((x) => JSON.stringify(x));

    it('rights to single columns of a table: named, or refused before the first change', async () => {
      const p = await partly('SELECT (id, zamowienie_id)');
      const before = await all(p);
      const dry = await look(p).catch((e: unknown) => e as Error);
      if (server.name === 'mysql')
        // MySQL refuses to give the whole rows, and names the table; the Polish sentence is in parser-pl.
        expect((dry as Error).message).toBe(
          'Database error ER_TABLEACCESS_DENIED_ERROR during delete, table "opinie", command "SELECT"',
        );
      // MariaDB gives the plan; a run, as on MySQL, is refused before it changes anything.
      else expect((dry as DeleteResult).refusals?.map((f) => f.why)).toContain('no_proof');
      await expect(go(p)).rejects.toThrow();
      expect(await all(p)).toBe(before);
    });

    it('a table without any right to it: the server shows neither it nor its keys, and a run is refused', async () => {
      const p = await partly(undefined);
      const before = await all(p);
      // A known limit, said in mysql.md: neither information_schema nor a statement names this table.
      const [keys] = await run<{ n: number }>(
        p.url,
        "SELECT count(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'opinie'",
      );
      expect(Number(keys?.n)).toBe(0);
      const dry = await look(p);
      expect(dry.refusals?.map((f) => f.why)).toContain('no_proof');
      expect(JSON.stringify(dry)).not.toContain('opinie');
      await expect(go(p)).rejects.toThrow();
      expect(await all(p)).toBe(before);
    });
  });

  it.each([
    ['hers', 'delete'],
    ['hers', 'anonymize'],
    ['leave', 'delete'],
    ['not_hers', 'delete'],
    [undefined, 'delete'],
  ] as const)(
    '4b: his opinion in another database below her order stays, answered %s, %s',
    async (answer, mode) => {
      // PostgreSQL: "his opinion in another schema below her order" in other-customers.int (cli). On 8a7fcd2
      // the plan took her order there and the database refused it. Here a schema is a database.
      const p = await base(`CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int);
        INSERT INTO zamowienia VALUES (1, 1, 10), (2, 1, 20), (3, 2, 30);`);
      const other = await neighbour(p);
      await rows(
        p,
        `CREATE TABLE "${other}"."opinie" (id int PRIMARY KEY, zamowienie_id int NOT NULL, autor_id int, tresc varchar(60),
           FOREIGN KEY (zamowienie_id) REFERENCES "${p.name}"."zamowienia" (id));
         INSERT INTO "${other}"."opinie" VALUES (1, 1, 2, 'opinia Jana');`,
      );
      const his = `SELECT id, zamowienie_id, autor_id, tresc FROM "${other}"."opinie"`;
      const before = JSON.stringify(await rows(p, his));
      const places =
        answer === undefined ? [] : [{ table: 'zamowienia', column: 'klient_id', answer }];
      const plan = await new MysqlConnector(options(p.url)).delete('1', mode, { places });
      // The order his opinion needs is not planned away: it is held, and the request stays open.
      expect(
        plan.steps.find((s) => s.table === 'zamowienia' && s.action === 'delete')?.rows ?? 0,
      ).toBeLessThan(2);
      const done = await new MysqlConnector(options(p.url))
        .delete('1', mode, { dryRun: false, places })
        .catch((error: unknown) => error as Error);
      expect(done instanceof Error ? done.message : '').not.toMatch(
        /\[DATABASE\]|ER_ROW_IS_REFERENCED|1451/,
      );
      expect(JSON.stringify(await rows(p, his))).toBe(before);
      expect(await rows(p, 'SELECT id FROM zamowienia WHERE id = 1')).toEqual([{ id: 1 }]);
    },
  );

  it.each([
    ['meta', 'klucz', 'wartosc'],
    ['wp_postmeta', 'meta_key', 'meta_value'],
    ['wp_usermeta', 'meta_key', 'meta_value'],
    ['wp_wc_orders_meta', 'meta_key', 'meta_value'],
    ['ps_configuration', 'name', 'value'],
  ])('8: her e-mail in the key and value table %s keeps the request open', async (table, k, v) => {
    const p = await base(`
      CREATE TABLE ${table} (id int PRIMARY KEY, ${k} varchar(190), ${v} longtext);
      INSERT INTO ${table} VALUES (1, 'billing_email', 'Anna@example.test'), (2, 'billing_email', 'bartek@example.test');`);
    const named = (r: { uncovered?: { table: string }[] }) =>
      r.uncovered?.find((u) => u.table === table);
    expect(named(await look(p))).toMatchObject({
      columns: expect.arrayContaining([v]) as string[],
      rows: 1,
    });
    const copied = await new MysqlConnector(options(p.url)).export('1', { dryRun: true });
    expect(named(copied)).toBeDefined();
    expect(copied.complete).toBe(false);
  });

  it('8: also inside of a longer value, as WordPress stores a whole address', async () => {
    const p = await base(`
      CREATE TABLE wp_postmeta (meta_id int PRIMARY KEY, post_id int, meta_key varchar(190), meta_value longtext);
      INSERT INTO wp_postmeta VALUES (1, 9, '_billing_address_index', 'Anna Nowak Polna 1 anna@example.test 600100200');`);
    expect((await look(p)).uncovered?.map((u) => u.table)).toContain('wp_postmeta');
  });

  it('7: an answer that clears a shared row names the rows below that it clears too', async () => {
    const p = await base(`
      CREATE TABLE zwroty (id int PRIMARY KEY, klient_id int, drugi_klient_id int, uwagi varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (drugi_klient_id) REFERENCES klienci (id));
      CREATE TABLE zamowienia (id int PRIMARY KEY, zwroty_id int, uwagi varchar(60), FOREIGN KEY (zwroty_id) REFERENCES zwroty (id));
      INSERT INTO zwroty VALUES (3, 1, 2, 'x'); INSERT INTO zamowienia VALUES (3, 3, 'y');`);
    const owner = 'tables: { zwroty: { owner: [klient_id]';
    const asked = await new MysqlConnector(options(p.url, `${owner} } }\n`)).delete(
      '1',
      'anonymize',
    );
    const answer = `${owner}, sharedRows: { action: delete, reason: test } } }\n`;
    await new MysqlConnector(options(p.url, answer)).delete('1', 'anonymize', { dryRun: false });
    const [below] = await rows(p, 'SELECT uwagi FROM zamowienia');
    expect(asked.decisions).toMatchObject([{ kind: 'shared', table: 'zwroty', rows: 1 }]);
    const named = JSON.stringify(asked.decisions ?? []).includes('zamowienia');
    // Either the row below keeps its text, or the question said that it goes.
    expect(below?.uwagi === 'y' || named).toBe(true);
  });

  it('9: two tables whose names differ by a Polish letter are both in the copy', async () => {
    const p = await base(`
      CREATE TABLE "zamówienia" (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id));
      CREATE TABLE "zam_wienia" (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id));
      INSERT INTO "zamówienia" VALUES (101, 1); INSERT INTO "zam_wienia" VALUES (202, 1);`);
    const { zip } = await copy(new MysqlConnector(options(p.url)));
    const all = Object.entries(zip)
      .filter(([name]) => name.startsWith('data/') && name.endsWith('.csv'))
      .map(([, f]) => strFromU8(f))
      .join('\n');
    expect([all.includes('101,1'), all.includes('202,1')]).toEqual([true, true]);
  });

  it('10: what the copy says about its rows is as old as the rows', async () => {
    const p = await base(`
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, polecony_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (polecony_id) REFERENCES klienci (id));
      INSERT INTO zamowienia VALUES (1, 1, NULL);`);
    /** The shop writes a second person into her order right before the rows are read. */
    class Late extends MysqlConnector {
      protected override async transaction<T>(
        client: Parameters<MysqlConnector['countsChanges']>[0],
        begin: string,
        fn: () => Promise<T>,
        unchanged?: () => boolean,
      ): Promise<T> {
        await rows(p, 'UPDATE zamowienia SET polecony_id = 2 WHERE id = 1');
        return super.transaction(client, begin, fn, unchanged);
      }
    }
    const yaml = 'tables: { zamowienia: { owner: [klient_id] } }\n';
    const end = await copy(new Late(options(p.url, yaml))).catch(() => undefined);
    // Stopped with a question, or the order as it was, or the second person is mentioned.
    const second =
      end !== undefined &&
      strFromU8(end.zip['data/zamowienia.csv'] as Uint8Array).includes('1,1,2');
    expect(second && (end.result.alsoOthers ?? []).length === 0).toBe(false);
  });

  it('11: a required key without an action from another database is refused before the start', async () => {
    const p = await base('');
    const other = await neighbour(p);
    await rows(
      p,
      `CREATE TABLE "${other}"."wiadomosci" (id int PRIMARY KEY, klient_id int NOT NULL, FOREIGN KEY (klient_id) REFERENCES "${p.name}"."klienci" (id));
       INSERT INTO "${other}"."wiadomosci" VALUES (1, 1);`,
    );
    const dry = await look(p);
    const named = [...(dry.refusals ?? []), ...(dry.sideEffects ?? [])].map((f) => f.table);
    const end = await go(p).catch((e: unknown) => (e as { reason?: string }).reason ?? 'error');
    expect(await rows(p, 'SELECT id FROM klienci')).toHaveLength(2);
    expect([named.includes(`${other}.wiadomosci`), end]).toEqual([true, 'scope_refused']);
  });

  it.each(['za`m', 'za"m', "za'm", 'za$1m', 'sklep.zam', 'za\\m'])(
    '11: rows of a table and a column called %s go, and only hers',
    async (name) => {
      const quoted = (n: string): string => `"${n.replaceAll('"', '""')}"`;
      const t = quoted(name);
      const p = await base(`
        CREATE TABLE ${t} (id int PRIMARY KEY, klient_id int NOT NULL, ${quoted(`k${name}`)} varchar(60), FOREIGN KEY (klient_id) REFERENCES klienci (id));
        INSERT INTO ${t} VALUES (1, 1, 'x'), (2, 2, 'y');`);
      const r = await go(p);
      expect(r.steps.filter((s) => s.rows > 0).map((s) => s.rows)).toEqual([1, 1]);
      expect(await rows(p, `SELECT id FROM ${t}`)).toEqual([{ id: 2 }]);
    },
  );

  it('11: a copy for a key that nobody has is refused', async () => {
    const p = await base('');
    await expect(new MysqlConnector(options(p.url)).export('77', { dryRun: true })).rejects.toThrow(
      'Nobody has this key',
    );
  });
});
