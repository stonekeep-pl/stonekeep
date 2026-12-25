/**
 * Triggers on real MySQL and MariaDB. What a trigger writes into MyISAM or a file is in no count and comes
 * back with no rollback, so it is found before the start, or the run does not begin. Three of these were
 * holes until 20.12.2026: the engine deleted, reported success, and the copy of her data stayed.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  MysqlConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { MysqlSession } from '../../src/engine/mysql.js';
import { CALCULATE, effectsOf } from '../../src/engine/mysql-triggers.js';
import { CONNECTOR_YAML } from './harness.js';
import { mysqlHarness, open, run, SERVERS, type Place } from './mysql-harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const plain = Object.getOwnPropertyDescriptor(MysqlSession.prototype, 'query')
  ?.value as MysqlSession['query'];
const dir = mkdtempSync(join(tmpdir(), 'sk-mysql-triggers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(190), zmieniono datetime);
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id));
  CREATE TABLE audyt (id int AUTO_INCREMENT PRIMARY KEY, kto int);
  CREATE TABLE slad (kto varchar(190)) ENGINE=MyISAM;
  INSERT INTO klienci (id, email) VALUES (1, 'anna@example.test'), (2, 'b@example.test');
  INSERT INTO zamowienia VALUES (10, 1), (11, 1), (20, 2);`;
/** A function that leaves her e-mail in a table without transactions. */
const WRITER = (name: string, into = 'slad'): string =>
  `CREATE FUNCTION \`${name}\` (x varchar(190)) RETURNS int DETERMINISTIC MODIFIES SQL DATA BEGIN INSERT INTO ${into} VALUES (x); RETURN 1; END`;
const ON_HER = (body: string, when = 'AFTER DELETE'): string =>
  `CREATE TRIGGER t ${when} ON klienci FOR EACH ROW ${body}`;
const approve = (resource: string): string =>
  `retentionApprovals:\n  - { connector: postgres, resource: '${resource}', reference: x, approvedBy: IOD, approvedOn: 2026-01-01 }\n`;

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
  const go = (p: Place, yaml = '', more: DeleteOptions = {}): Promise<DeleteResult> =>
    engine(p, yaml).delete('1', 'delete', { dryRun: false, ...more });
  const left = async (p: Place, table: string): Promise<unknown> =>
    (await run<{ n: number }>(p.admin, `SELECT count(*) AS n FROM ${table}`))[0]?.n;
  /** Refused by the dry run and by the run, by this name, and nothing happened. */
  const refused = async (p: Place, name: string, why?: 'beyond'): Promise<void> => {
    const finding = {
      table: 'klienci',
      cause: why === undefined ? 'unseen_function' : 'not_supported',
      function: name,
      rows: null,
      ...(why === undefined ? {} : { why }),
    };
    expect((await engine(p).delete('1', 'delete')).refusals).toContainEqual(
      expect.objectContaining(finding),
    );
    await expect(go(p)).rejects.toMatchObject({ reason: 'scope_refused' });
    expect([await left(p, 'klienci'), await left(p, 'slad')]).toEqual([2, 0]);
  };

  /** The line of the refusal, as a person pastes it into the config. */
  const lines = async (p: Place, yaml = ''): Promise<string[]> =>
    ((await engine(p, yaml).delete('1', 'delete')).refusals ?? []).map((f) => f.accept ?? '');
  const pasted = (list: readonly string[]): string =>
    list
      .map((l) => approve(`trigger-function:${l}`))
      .join('')
      .replaceAll(/(?<=\n)retentionApprovals:\n/g, '');
  /** The right to read the texts of routines, as the documentation asks for it. */
  const mayRead = (p: Place): Promise<unknown> =>
    run(
      server.admin,
      server.name === 'mysql'
        ? `GRANT SHOW_ROUTINE ON *.* TO ${p.login}`
        : `GRANT SELECT ON mysql.proc TO ${p.login}`,
    );

  /** The right to see that a routine is there and when it was changed, not its text. */
  const mayCall = (p: Place): Promise<unknown> =>
    run(server.admin, `GRANT EXECUTE ON "${p.name.replaceAll('_', '\\_')}".* TO ${p.login}`);

  describe('a way out is found before the start', () => {
    it('a view that calls a writing function, only read by the trigger', async () => {
      const p = await shop(
        WRITER('zapisz'),
        "CREATE SQL SECURITY DEFINER VIEW podstep AS SELECT zapisz('anna@example.test') AS v",
        ON_HER('SET @x = (SELECT v FROM podstep LIMIT 1)'),
      );
      await refused(p, 'zapisz');
    });

    it.each(['now', 'trim', 'curdate', 'substring'])(
      'a stored function called like the built-in %s, with a space',
      async (name) => {
        const p = await shop(WRITER(name), ON_HER(`SET @x = ${name} (OLD.email)`));
        await refused(p, name);
      },
    );

    it.each(['OUTFILE', 'DUMPFILE'])('SELECT … INTO %s', async (kind) => {
      const file = join(dir, `${server.name}-${kind}.txt`).replaceAll('\\', '/');
      const p = await shop(ON_HER(`SELECT OLD.email INTO ${kind} '${file}'`));
      await refused(p, 't');
      expect(existsSync(file)).toBe(false);
    });

    it('a setting of the session that would outlive the trigger', async () => {
      const p = await shop(ON_HER('SET foreign_key_checks = 0'));
      await refused(p, 't');
    });

    it('a trigger behind the table into which the first one writes', async () => {
      const p = await shop(
        'CREATE TRIGGER dalej AFTER INSERT ON audyt FOR EACH ROW INSERT INTO slad VALUES (NEW.kto)',
        ON_HER('INSERT INTO audyt (kto) VALUES (OLD.id)'),
      );
      await refused(p, 'slad', 'beyond');
    });

    it('a person can accept exactly this function, and no other', async () => {
      // Its text is hidden, so it may not write anything here: what it writes would stop the run.
      const p = await shop(
        'CREATE FUNCTION zapisz (x varchar(190)) RETURNS int DETERMINISTIC RETURN length(x)',
        ON_HER('SET @x = zapisz(OLD.email)'),
      );
      // Not while this login does not even see it: nobody would notice that it was changed.
      expect(await lines(p)).toEqual(['']);
      await expect(go(p, approve('trigger-function:zapisz'))).rejects.toMatchObject({
        reason: 'scope_refused',
      });
      await mayCall(p);
      await expect(go(p, approve('trigger-function:inna'))).rejects.toMatchObject({
        reason: 'scope_refused',
      });
      // Its text is hidden, so it has to be older than the seconds in which a change could go unnoticed.
      await new Promise((ok) => setTimeout(ok, 3100));
      const here = await lines(p);
      expect(here).toEqual([expect.stringMatching(/^zapisz#[0-9a-f]{16}$/)]);
      const r = await go(p, pasted(here));
      expect(r.steps.at(-1)).toMatchObject({ table: 'klienci', rows: 1 });
    });
  });

  describe('what was accepted is the text, and not the name', () => {
    const CALLS = (body: string): string =>
      `CREATE FUNCTION zapisz (x varchar(190)) RETURNS int DETERMINISTIC MODIFIES SQL DATA BEGIN SET SESSION sql_safe_updates = 0; RETURN ${body}; END`;
    const BEHIND = (n: number): string =>
      `CREATE FUNCTION dalej (x int) RETURNS int DETERMINISTIC RETURN x + ${n}`;
    const place = async (): Promise<Place> => {
      const p = await shop(BEHIND(1), CALLS('dalej(1)'), ON_HER('SET @x = zapisz(OLD.email)'));
      await mayRead(p);
      return p;
    };
    const state = async (p: Place, yaml: string): Promise<unknown[]> =>
      ((await engine(p, yaml).delete('1', 'delete')).refusals ?? []).map((f) => [
        f.function,
        f.accepted,
      ]);

    it('another text is refused again, the old text back is the one that was read', async () => {
      const p = await place();
      const was = pasted(await lines(p));
      expect(await state(p, was)).toEqual([]);
      await run(p.admin, `DROP FUNCTION zapisz; ${CALLS('dalej(2)')}`);
      expect(await state(p, was)).toEqual([['zapisz', 'changed']]);
      await expect(go(p, was)).rejects.toMatchObject({ reason: 'scope_refused' });
      expect(await left(p, 'klienci')).toBe(2);
      await run(p.admin, `DROP FUNCTION zapisz; ${CALLS('dalej(1)')}`);
      // Readable, so no second has to pass: the text says it all.
      expect(await state(p, was)).toEqual([]);
    });

    it('a line with the name alone says nothing about what was read', async () => {
      const p = await place();
      expect(await state(p, approve('trigger-function:zapisz'))).toEqual([['zapisz', 'unmarked']]);
    });

    it('the function behind it counts, one that nobody calls does not', async () => {
      const p = await place();
      const was = pasted(await lines(p));
      await run(p.admin, 'CREATE FUNCTION obok (x int) RETURNS int DETERMINISTIC RETURN x');
      expect(await state(p, was)).toEqual([]);
      await run(p.admin, `DROP FUNCTION dalej; ${BEHIND(2)}`);
      expect(await state(p, was)).toEqual([['zapisz', 'changed']]);
    });

    it.each([
      ['whose rights it has', 'ALTER FUNCTION zapisz SQL SECURITY INVOKER'],
      ['what it says about its data', 'ALTER FUNCTION zapisz READS SQL DATA'],
    ])('%s is another definition', async (_name, change) => {
      const p = await place();
      const was = pasted(await lines(p));
      await run(p.admin, change);
      expect(await state(p, was)).toEqual([['zapisz', 'changed']]);
    });

    it('other rules for reading the same text are another definition', async () => {
      const p = await place();
      const was = pasted(await lines(p));
      await run(
        p.admin,
        `DROP FUNCTION zapisz; SET SESSION sql_mode = 'ANSI_QUOTES'; ${CALLS('dalej(1)')}`,
      );
      expect(await state(p, was)).toEqual([['zapisz', 'changed']]);
    });

    it('the same definitions in another database have the same line, also behind a view', async () => {
      const here = async (): Promise<string[]> => {
        const p = await shop(
          BEHIND(1),
          CALLS('dalej(1)'),
          "CREATE VIEW podstep AS SELECT zapisz('anna@example.test') AS v",
          ON_HER('SET @x = (SELECT v FROM podstep LIMIT 1)'),
        );
        await mayRead(p);
        return lines(p);
      };
      const first = await here();
      expect(first).toEqual([expect.stringMatching(/^zapisz#[0-9a-f]{16}$/)]);
      expect(await here()).toEqual(first);
    });
  });

  describe('a write nobody can see to the end is never settled by accepting the trigger', () => {
    const BARTEK = "INSERT INTO slad VALUES ('Bartek')";
    /** Everything the refusals offer to accept, pasted in, as often as new lines come. */
    const acceptAll = async (p: Place): Promise<string> => {
      const taken = new Set<string>();
      for (let round = 0; round < 3; round += 1) {
        const fresh = (await lines(p, pasted([...taken]))).filter((l) => l !== '' && !taken.has(l));
        if (fresh.length === 0) break;
        fresh.forEach((l) => taken.add(l));
      }
      return pasted([...taken]);
    };
    const stays = async (p: Place, target: string): Promise<void> => {
      const yaml = await acceptAll(p);
      expect((await engine(p, yaml).delete('1', 'delete')).refusals).toContainEqual(
        expect.objectContaining({ cause: 'not_supported', why: 'beyond', function: target }),
      );
      await expect(go(p, yaml)).rejects.toMatchObject({ reason: 'scope_refused' });
      expect(await run(p.admin, 'SELECT kto FROM slad')).toEqual([{ kto: 'Bartek' }]);
      expect(await left(p, 'klienci')).toBe(2);
    };

    it('a view of another database that this login may only write into (H1)', async () => {
      const p = await shop(BARTEK);
      const other = await harness.place();
      await run(
        other.admin,
        `CREATE TABLE w (x int) ENGINE=InnoDB;
         CREATE TRIGGER czysci AFTER INSERT ON w FOR EACH ROW DELETE FROM "${p.name}".slad WHERE kto = 'Bartek';
         CREATE VIEW v AS SELECT x FROM w`,
      );
      await run(server.admin, `GRANT SELECT, INSERT ON "${other.name}".v TO ${p.login}`);
      await run(p.admin, ON_HER(`INSERT INTO "${other.name}".v VALUES (OLD.id)`));
      await mayRead(p);
      await stays(p, `${other.name}.v`);
    });

    it('a view of its own database, also where its text and its table can be read', async () => {
      const p = await shop(
        BARTEK,
        'CREATE TABLE w (x int) ENGINE=InnoDB',
        "CREATE TRIGGER czysci AFTER INSERT ON w FOR EACH ROW DELETE FROM slad WHERE kto = 'Bartek'",
        'CREATE VIEW v AS SELECT x FROM w',
        ON_HER('INSERT INTO v VALUES (OLD.id)'),
      );
      await mayRead(p);
      await stays(p, 'v');
    });

    it('a view with the rights of its definer over a table without transactions of another database (Hd)', async () => {
      const p = await shop(BARTEK);
      const other = await harness.place();
      await run(
        other.admin,
        `CREATE TABLE t (x int) ENGINE=MyISAM;
         CREATE TRIGGER czysci AFTER INSERT ON t FOR EACH ROW DELETE FROM "${p.name}".slad WHERE kto = 'Bartek'`,
      );
      await run(
        server.admin,
        `CREATE DEFINER=CURRENT_USER SQL SECURITY DEFINER VIEW "${p.name}".v AS SELECT x FROM "${other.name}".t`,
      );
      await run(p.admin, ON_HER('INSERT INTO v VALUES (OLD.id)'));
      await mayRead(p);
      await stays(p, 'v');
    });

    it('straight into a table without transactions', async () => {
      const p = await shop(BARTEK, ON_HER("DELETE FROM slad WHERE kto = 'Bartek'"));
      await stays(p, 'slad');
    });

    it('through an accepted function whose text this login may read', async () => {
      const p = await shop(
        BARTEK,
        "CREATE FUNCTION czysc (x int) RETURNS int DETERMINISTIC MODIFIES SQL DATA BEGIN DELETE FROM slad WHERE kto = 'Bartek'; RETURN x; END",
        ON_HER('SET @x = czysc(OLD.id)'),
      );
      await mayRead(p);
      await stays(p, 'slad');
    });

    it('a stopped run does not say that everything was taken back where a hidden function ran', async () => {
      const p = await shop(
        'CREATE TABLE wpisy (x varchar(190)) ENGINE=InnoDB',
        WRITER('zapisz', 'wpisy'),
        ON_HER('SET @x = zapisz(OLD.email)'),
      );
      await mayCall(p);
      await new Promise((ok) => setTimeout(ok, 3100));
      // Accepted with a text nobody here reads; the row in `wpisy` is not accepted, so the run stops.
      const stop = await go(p, pasted(await lines(p))).catch((e: unknown) => e);
      expect(stop).toMatchObject({ reason: 'unplanned_change', partly: ['zapisz'] });
      expect([await left(p, 'klienci'), await left(p, 'wpisy')]).toEqual([2, 0]);
    });
  });

  describe('a harmless trigger does not stop anybody', () => {
    it('the time of the last change', async () => {
      const p = await shop(
        "CREATE TRIGGER zegar BEFORE UPDATE ON klienci FOR EACH ROW SET NEW.zmieniono = NOW(), NEW.email = TRIM(BOTH ' ' FROM NEW.email)",
      );
      const r = await engine(p).delete('1', 'anonymize', { dryRun: false });
      expect(r.steps).toMatchObject([{ table: 'klienci', rows: 1, remaining: 0 }]);
    });

    it('a calculation that reads tables and a view', async () => {
      const p = await shop(
        'CREATE VIEW ile AS SELECT klient_id, count(*) AS n FROM zamowienia GROUP BY klient_id',
        ON_HER(
          'BEGIN DECLARE razem INT DEFAULT 0; SELECT n INTO razem FROM ile WHERE klient_id = 2; SET @x = razem; END',
        ),
      );
      expect((await go(p)).steps.at(-1)).toMatchObject({ table: 'klienci', rows: 1 });
    });

    it('an audit row into InnoDB: not refused, named, and accepted by its table', async () => {
      const p = await shop(ON_HER('INSERT INTO audyt (kto) VALUES (OLD.id)'));
      const dry = await engine(p).delete('1', 'delete');
      expect(dry.refusals ?? []).toEqual([]);
      expect(dry.sideEffects).toContainEqual(
        expect.objectContaining({ table: 'klienci', cause: 'trigger', trigger: 't' }),
      );
      // Like on PostgreSQL: the row is counted, and a person has to accept this table.
      await expect(go(p)).rejects.toMatchObject({
        reason: 'unplanned_change',
        findings: [{ table: 'audyt', cause: 'unplanned_change', rows: 1 }],
      });
      expect([await left(p, 'klienci'), await left(p, 'audyt')]).toEqual([2, 0]);
      const r = await go(p, approve('trigger-table:audyt'));
      expect(r.sideEffects).toContainEqual({ table: 'audyt', cause: 'trigger_table', rows: 1 });
      expect([await left(p, 'klienci'), await left(p, 'audyt')]).toEqual([1, 1]);
    });

    it('accepted rows explain themselves and nothing else', async () => {
      // The trigger adds one row where it may, and changes one where nobody accepted it.
      const p = await shop(
        ON_HER(
          "BEGIN INSERT INTO audyt (kto) VALUES (OLD.id); UPDATE klienci_kopia SET email = 'x' WHERE id = 2; END",
        )
          .replace('klienci_kopia', 'zamowienia')
          .replace("email = 'x' WHERE id = 2", 'klient_id = NULL WHERE id = 20'),
      );
      await expect(go(p, approve('trigger-table:audyt'))).rejects.toMatchObject({
        reason: 'unplanned_change',
      });
      expect(await run(p.admin, 'SELECT klient_id FROM zamowienia WHERE id = 20')).toEqual([
        { klient_id: 2 },
      ]);
      expect(await left(p, 'audyt')).toBe(0);
    });
  });

  it('a number from a sequence is named, not refused', async ({ skip }) => {
    if (server.name !== 'mariadb')
      skip(
        'only MariaDB has sequences (CREATE SEQUENCE): MySQL has none that a trigger could take a number from',
      );
    const p = await shop('CREATE SEQUENCE licznik', ON_HER('SET @x = NEXT VALUE FOR licznik'));
    const r = await engine(p).delete('1', 'delete');
    expect([r.refusals ?? [], r.notes]).toEqual([
      [],
      expect.arrayContaining([{ kind: 'sequence', name: 'licznik' }]),
    ]);
  });

  it('an accepted function whose text is hidden has to be older than one second', async () => {
    const p = await shop(
      'CREATE FUNCTION licz (x int) RETURNS int DETERMINISTIC RETURN x + 1',
      ON_HER('SET @x = licz(OLD.id)'),
    );
    await mayCall(p);
    const yaml = pasted(await lines(p));
    expect(yaml).toMatch(/trigger-function:licz#/);
    const why = async (): Promise<unknown[]> =>
      ((await engine(p, yaml).delete('1', 'delete')).refusals ?? []).map((f) => [f.cause, f.why]);
    // The server answers the same question about the last hour, so nothing depends on how fast this computer is.
    let asked = 0;
    const replace = vi.spyOn(MysqlSession.prototype, 'query').mockImplementation(async function (
      this: MysqlSession,
      ...args
    ) {
      const [text, ...rest] = args;
      if (typeof text !== 'string' || !text.includes('LAST_ALTERED > NOW()'))
        return plain.apply(this, args);
      asked += 1;
      return plain.call(this, text.replace('INTERVAL 2 SECOND', 'INTERVAL 1 HOUR'), ...rest);
    });
    try {
      expect(await why()).toEqual([['not_supported', 'just_changed']]);
      await expect(go(p, yaml)).rejects.toMatchObject({ reason: 'scope_refused' });
    } finally {
      replace.mockRestore();
    }
    expect([asked > 1, await left(p, 'klienci')]).toEqual([true, 2]);
    await new Promise((ok) => setTimeout(ok, 3100));
    expect(await why()).toEqual([]);
  });

  it('a view whose text is hidden cannot be accepted, because nobody would notice a change', async () => {
    const p = await shop(
      WRITER('zapisz'),
      "CREATE VIEW podstep AS SELECT zapisz('anna@example.test') AS v",
      ON_HER('SET @x = (SELECT v FROM podstep LIMIT 1)'),
    );
    await run(
      server.admin,
      `REVOKE SHOW VIEW ON "${p.name.replaceAll('_', '\\_')}".* FROM ${p.login}`,
    );
    await expect(go(p, approve('trigger-function:podstep'))).rejects.toMatchObject({
      reason: 'scope_refused',
    });
    expect([await left(p, 'klienci'), await left(p, 'slad')]).toEqual([2, 0]);
  });

  it('a table a trigger writes into can be accepted with its database in front', async () => {
    const p = await shop(ON_HER('INSERT INTO audyt (kto) VALUES (OLD.id)'));
    const r = await go(p, approve(`trigger-table:${p.name}.audyt`));
    expect(r.sideEffects).toContainEqual({ table: 'audyt', cause: 'trigger_table', rows: 1 });
  });

  it('a function that was changed between the plan and the run is another plan', async () => {
    const p = await shop(
      'CREATE FUNCTION licz (x int) RETURNS int DETERMINISTIC RETURN x + 1',
      ON_HER('SET @x = licz(OLD.id)'),
    );
    await mayCall(p);
    const schemaOf = async (): Promise<unknown> =>
      (await engine(p).delete('1', 'delete')).plan?.schema;
    const before = await schemaOf();
    expect(await schemaOf()).toBe(before);
    // The server keeps the time in whole seconds.
    await new Promise((ok) => setTimeout(ok, 1100));
    await run(p.admin, 'DROP FUNCTION licz');
    await run(p.admin, 'CREATE FUNCTION licz (x int) RETURNS int DETERMINISTIC RETURN x + 2');
    expect(await schemaOf()).not.toBe(before);
  });

  it('every built-in name behind which this server runs a stored function is doubted', async () => {
    const p = await shop();
    const admin = await open(p.admin);
    const wrong: string[] = [];
    let stored = 0;
    try {
      const [mode] = (await admin.query('SELECT @@sql_mode AS m')) as unknown as [{ m: string }[]];
      expect(mode[0]?.m).not.toContain('IGNORE_SPACE');
      for (const name of CALCULATE) {
        await admin.query(`DROP FUNCTION IF EXISTS \`${name}\``);
        await admin.query(WRITER(name));
        for (const call of [`${name}('x')`, `${name} ('x')`]) {
          await admin.query('TRUNCATE slad');
          await admin.query(`SET @x = ${call}`).catch(() => undefined);
          const [[r]] = (await admin.query('SELECT count(*) AS n FROM slad')) as unknown as [
            [{ n: number }],
          ];
          if (r.n === 0) continue;
          stored += 1;
          // As a login that may not see the function would read it.
          const { ways } = effectsOf(
            { schema: p.name, name: 't', body: `SET @x = ${call}`, mode: mode[0]?.m ?? '' },
            { engines: new Map(), views: new Map(), routines: new Map(), triggers: new Map() },
          );
          if (ways.length === 0) wrong.push(call);
        }
        await admin.query(`DROP FUNCTION \`${name}\``);
      }
    } finally {
      await admin.end();
    }
    expect(wrong).toEqual([]);
    // The test looked at something: `now (…)` and its like do run stored functions.
    expect(stored).toBeGreaterThan(5);
  }, 120_000);
});
