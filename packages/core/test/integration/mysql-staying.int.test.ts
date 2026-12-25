/**
 * Rows that stay, on real MySQL and MariaDB: they change only where the plan says. The count before COMMIT
 * does not see this, because a trigger that rewrites the amount changes no further row. The same rule for
 * PostgreSQL is in `engine-beyond.int.test.ts`; its triggers are written in another language.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  MysqlConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteMode,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML } from './harness.js';
import { mysqlHarness, open, run, SERVERS, type Place } from './mysql-harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, imie varchar(60), email varchar(190));
  INSERT INTO klienci VALUES (1, 'k1', 'anna@example.test'), (2, 'k2', 'b@example.test');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL, polecajacy_id int, kwota decimal(10,2), uwagi text, plik blob, updated_at datetime,
    FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (polecajacy_id) REFERENCES klienci (id));
  INSERT INTO zamowienia VALUES (1, 1, NULL, 10, 'k1', NULL, NULL), (2, 2, 1, 250, 'zostaw u sasiada', X'00FF10', NULL);`;
const BEFORE = (body: string, table = 'zamowienia'): string =>
  `CREATE TRIGGER licz BEFORE UPDATE ON ${table} FOR EACH ROW BEGIN ${body}; END`;
const OWNER = 'tables: { zamowienia: { owner: [klient_id] } }\n';
const approve = (resource: string): string =>
  `retentionApprovals:\n  - { connector: postgres, resource: '${resource}', reference: x, approvedBy: właściciel sklepu, approvedOn: 2026-01-01 }\n`;

// Without a server the file would have no test at all, and that is an error, not a skip.
if (SERVERS.length === 0)
  it.skip('MySQL and MariaDB: not proven, no server was given (STONEKEEP_TEST_MYSQL_URL, STONEKEEP_TEST_MARIADB_URL)', () =>
    undefined);

describe.skipIf(SERVERS.length === 0).each(SERVERS)('$name', (server) => {
  const harness = mysqlHarness(server);
  afterAll(() => harness.stop());

  const go = (
    p: Place,
    yaml = OWNER,
    mode: DeleteMode = 'delete',
    more: DeleteOptions = {},
  ): Promise<DeleteResult> =>
    new MysqlConnector({
      config: parseConnectorConfig(
        `version: 1\nconnector: mysql\nsubject: { table: klienci, key: id }\n${yaml}`,
      ).config,
      url: p.url,
      pii: { ...pii, datamap: undefined },
    }).delete('1', mode, { dryRun: false, ...more });
  const shop = async (...statements: string[]): Promise<Place> => {
    const p = await harness.place();
    await run(p.admin, SHOP);
    for (const s of statements) await run(p.admin, s);
    return p;
  };
  const orders = (p: Place): Promise<unknown[]> =>
    run(
      p.admin,
      'SELECT id, klient_id, polecajacy_id, CAST(kwota AS CHAR) AS kwota, uwagi, HEX(plik) AS plik FROM zamowienia ORDER BY id',
    );
  const changed = (...columns: string[]): unknown =>
    expect.objectContaining({
      reason: 'unplanned_change',
      findings: [
        expect.objectContaining({
          ...{ table: 'zamowienia', cause: 'unplanned_change', columns, trigger: 'licz' },
        }),
      ],
    });

  it('without a trigger the link is cut and everything else stays', async () => {
    const p = await shop();
    await go(p);
    expect(await orders(p)).toEqual([
      {
        ...{ id: 2, klient_id: 2, polecajacy_id: null, kwota: '250.00' },
        ...{ uwagi: 'zostaw u sasiada', plik: '00FF10' },
      },
    ]);
  });

  it('a trigger that rewrites the order of somebody else when its link is cut: everything is rolled back', async () => {
    const p = await shop(BEFORE("SET NEW.kwota = 0, NEW.uwagi = ''"));
    const was = await orders(p);
    await expect(go(p)).rejects.toEqual(changed('kwota', 'uwagi'));
    expect(await orders(p)).toEqual(was);
  });

  it('one byte of a file is a difference too', async () => {
    const p = await shop(BEFORE("SET NEW.plik = X'00FF11'"));
    const was = await orders(p);
    await expect(go(p)).rejects.toEqual(changed('plik'));
    expect(await orders(p)).toEqual(was);
  });

  it('a changed time of the last change is no difference', async () => {
    const p = await shop(BEFORE('SET NEW.updated_at = NOW()'));
    expect((await go(p)).subjectFound).toBe(true);
    expect((await orders(p)).length).toBe(1);
  });

  it('two rows with different links: a column planned in one of them is not free in the other', async () => {
    const p = await shop(
      'ALTER TABLE zamowienia ADD COLUMN opiekun_id int, ADD FOREIGN KEY (opiekun_id) REFERENCES klienci (id)',
      'INSERT INTO zamowienia (id, klient_id, opiekun_id, kwota) VALUES (3, 2, 1, 5)',
      'UPDATE zamowienia SET opiekun_id = 2 WHERE id = 2',
      BEFORE('IF OLD.id = 2 THEN SET NEW.opiekun_id = NULL; END IF'),
    );
    await expect(go(p)).rejects.toEqual(changed('opiekun_id'));
  });

  it('a record that is kept, and a row of hers that is only cleared', async () => {
    const p = await shop(
      'ALTER TABLE zamowienia ADD COLUMN adres varchar(190)',
      "UPDATE zamowienia SET adres = 'Polna 1'",
      BEFORE('SET NEW.kwota = 0'),
    );
    const was = await orders(p);
    const KEEP =
      "tables: { zamowienia: { owner: [klient_id], retain: { reason: 'x', anonymize: [adres] } } }\n";
    await expect(go(p, KEEP)).rejects.toEqual(changed('kwota'));
    await expect(go(p, OWNER, 'anonymize')).rejects.toEqual(changed('kwota'));
    expect(await orders(p)).toEqual(was);
  });

  describe('a column that a trigger fills from others, accepted by name', () => {
    const filled = (text: string): Promise<Place> =>
      shop(
        'ALTER TABLE klienci ADD COLUMN szukaj varchar(250)',
        "UPDATE klienci SET szukaj = CONCAT(email, ' #1')",
        BEFORE(`SET NEW.szukaj = ${text}`, 'klienci'),
      );
    const ACCEPTED = OWNER + approve('derived-column:klienci.szukaj');
    const search = (p: Place): Promise<unknown[]> =>
      run(p.admin, 'SELECT id, szukaj FROM klienci ORDER BY id');

    it('with the acceptance: done, named, and nothing of hers is in it', async () => {
      const p = await filled("CONCAT('klient ', IFNULL(NEW.email, ''))");
      const r = await go(p, ACCEPTED, 'anonymize');
      expect(r.sideEffects).toContainEqual(
        expect.objectContaining({
          ...{ table: 'klienci', cause: 'derived_column', columns: ['szukaj'], rows: 1, others: 0 },
        }),
      );
      expect(JSON.stringify(await search(p))).not.toContain('anna');
    });

    it.each([
      ['as it was', "CONCAT(OLD.email, ' #2')"],
      ['written for an address line', "REPLACE(OLD.email, '@', '%40')"],
      ['in other letters', 'UPPER(OLD.email)'],
    ])('her value still in it (%s): rollback, accepted or not', async (_, text) => {
      const p = await filled(text);
      const was = await search(p);
      await expect(go(p, ACCEPTED, 'anonymize')).rejects.toMatchObject({
        reason: 'unplanned_change',
        findings: [{ table: 'klienci', columns: ['szukaj'], holds: true }],
      });
      expect(await search(p)).toEqual(was);
    });
  });

  it('somebody else who writes into such a row waits, and is not taken for a trigger', async () => {
    const p = await shop();
    const other = await open(p.admin);
    let writing: Promise<unknown> | undefined;
    let before = false;
    try {
      await go(p, OWNER, 'delete', {
        beforeCommit: () => {
          // The row is locked since it was read, so this waits until the run is over.
          writing = other
            .query("UPDATE zamowienia SET uwagi = 'inny program' WHERE id = 2")
            .then(() => {
              before = true;
            });
        },
      });
      await writing;
      expect(before).toBe(true);
      expect(await orders(p)).toEqual([
        expect.objectContaining({ id: 2, polecajacy_id: null, uwagi: 'inny program' }),
      ]);
    } finally {
      await other.end();
    }
  });

  it('a cascade of the server itself fires no trigger, so nothing has to be compared there', async () => {
    const p = await shop(
      'CREATE TABLE polecenia (id int PRIMARY KEY, kto int, kwota int, FOREIGN KEY (kto) REFERENCES klienci (id) ON DELETE SET NULL)',
      'INSERT INTO polecenia VALUES (1, 1, 5)',
      'DELETE FROM zamowienia',
      BEFORE('SET NEW.kwota = 0', 'polecenia'),
    );
    // Without the engine: the day a server fires it, this fails, and `staying.ts` has to look there as well.
    await run(p.admin, 'DELETE FROM klienci WHERE id = 1');
    expect(await run(p.admin, 'SELECT kto, kwota FROM polecenia')).toEqual([
      { kto: null, kwota: 5 },
    ]);
  });
});
