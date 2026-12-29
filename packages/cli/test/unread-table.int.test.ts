/**
 * A role that may not read a table whose foreign key points at her rows. Nobody can say which rows that
 * table needs, so every row it may point at stays, with that reason, and nothing is written about a table
 * that nobody read.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asRole, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-unread-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const BASE = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');
  CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int); INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(3,2,30);
  CREATE TABLE adresy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), miasto text); INSERT INTO adresy VALUES (1,1,'Gdynia'),(2,2,'Sopot');`;
/** Another schema; its second key leads to the customers themselves. */
const FAR = `CREATE SCHEMA obce; CREATE TABLE obce.opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES public.zamowienia (id), autor_id int NOT NULL REFERENCES public.klienci (id)); INSERT INTO obce.opinie VALUES (1,1,2);`;
/** Only her orders can be needed there. */
const FAR_ORDERS = `CREATE SCHEMA obce; CREATE TABLE obce.opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES public.zamowienia (id)); INSERT INTO obce.opinie VALUES (1,1);`;
/** The same schema, and a link that the database would empty by itself. */
const NEAR = `CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE SET NULL); INSERT INTO opinie VALUES (1,1);`;
const KEY = `tables:\n  zamowienia:\n    foreignKeys:\n      - column: klient_id\n        references: klienci.id\n    owner: [ klient_id ]\n`;

interface Ran {
  code: number;
  out: string;
  config: string;
  people: unknown[];
  orders: unknown[];
  addresses: unknown[];
  opinions: unknown[];
  email: () => Promise<unknown>;
}
const run = async (
  ddl: string,
  more: string,
  args: string[],
  answers?: string[],
  all = false,
): Promise<Ran> => {
  const admin = await harness.newDatabase();
  await sql(admin, `${BASE} ${ddl}`);
  writeFileSync(
    file,
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
  );
  const table = ddl === NEAR ? 'opinie' : 'obce.opinie';
  let out = '';
  const code = await asRole(
    harness,
    admin,
    (role) =>
      `GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT, UPDATE, DELETE ON klienci, zamowienia, adresy TO ${role};` +
      (all
        ? ` GRANT USAGE ON SCHEMA obce TO ${role}; GRANT SELECT, UPDATE, DELETE ON ${table} TO ${role};`
        : ''),
    async (url) => {
      const io: Io = {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
        ...(answers === undefined
          ? {}
          : {
              ask: (q: string) =>
                Promise.resolve(/^Zapisać je\?|Wykona/.test(q) ? 'tak' : (answers.shift() ?? '2')),
            }),
      };
      const cmd = [
        'delete',
        ...args,
        '--require-closable',
        '--subject-env',
        'KTO',
        '--connector',
        file,
      ];
      const first = await main(answers === undefined ? cmd : [...cmd, '--apply'], io);
      const seen = /--apply --plan (\S+)/.exec(out)?.[1];
      return answers !== undefined || seen === undefined
        ? first
        : main([...cmd, '--apply', '--plan', seen], io);
    },
  );
  return {
    code,
    out,
    config: readFileSync(file, 'utf8'),
    people: await sql(admin, 'SELECT id FROM klienci ORDER BY id'),
    orders: await sql(admin, 'SELECT id, klient_id FROM zamowienia ORDER BY id'),
    addresses: await sql(admin, 'SELECT id FROM adresy ORDER BY id'),
    opinions: await sql(admin, `SELECT * FROM ${table}`),
    email: async () =>
      (await sql<{ email: string | null }>(admin, 'SELECT email FROM klienci WHERE id = 1'))[0]
        ?.email,
  };
};
const UNTOUCHED = [
  { id: 1, klient_id: 1 },
  { id: 2, klient_id: 1 },
  { id: 3, klient_id: 2 },
];
const ids = (rows: unknown[]): unknown[] => rows.map((r) => (r as { id: number }).id);
const SAYS = /której ta rola nie może czytać, ma klucz obcy/;
const FAILED = /23503|błąd bazy|\[DATABASE\]|Database error|Baza zgłosiła błąd/;
const PLACE = ['--place', 'zamowienia.klient_id=hers'];
/** The three ways to call her orders hers: on the command line, in the dialog, in the config. */
const ways = (ddl: string): (() => Promise<Ran>)[] => [
  () => run(ddl, '', PLACE),
  () => run(ddl, '', [], []),
  () => run(ddl, KEY, []),
];

describe('a table this role may not read has a foreign key to her rows', () => {
  it.each([
    ['another schema', FAR_ORDERS, [{ id: 1, zamowienie_id: 1 }]],
    ['the same schema, with ON DELETE SET NULL', NEAR, [{ id: 1, zamowienie_id: 1 }]],
  ])(
    '%s: her orders stay with the reason, and the rest of hers goes',
    async (_, ddl, opinion) => {
      for (const way of ways(ddl)) {
        const r = await way();
        expect(r.out).not.toMatch(FAILED);
        expect(r.out.replace(/\s+/g, ' ')).toMatch(SAYS);
        // Her own row goes, and no later run would find her number in the orders that stay.
        expect(r.orders).toEqual([
          { id: 1, klient_id: null },
          { id: 2, klient_id: null },
          { id: 3, klient_id: 2 },
        ]);
        expect(r.opinions).toEqual(opinion);
        expect(r.addresses).toEqual([{ id: 2 }]);
        expect(r.people).toEqual([{ id: 2 }]);
        expect(r.code).toBe(4);
        expect(r.config).not.toMatch(/unrelated|opinie/);
        // Before the run another role can still find her; after it nobody can, and the text says so.
        const said = r.out.replace(/\s+/g, ' ');
        const last = said.slice(said.lastIndexOf('ZAKOŃCZONO'));
        expect(said.slice(0, said.lastIndexOf('ZAKOŃCZONO'))).toMatch(
          /Uruchom polecenie rolą, która może ją czytać, przed wykonaniem planu: po nim wpisu tej osoby nie będzie/,
        );
        expect(last).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
        expect(last).toMatch(
          /Wpisu tej osoby już nie ma, więc żadne polecenie jej nie znajdzie: sprawdź te wiersze ręcznie/,
        );
        expect(last).not.toMatch(/Uruchom polecenie rolą/);
      }
    },
    240_000,
  );

  it('a key to the customers themselves holds her own row as well', async () => {
    for (const way of ways(FAR)) {
      const r = await way();
      expect(r.out).not.toMatch(FAILED);
      expect(r.out.replace(/\s+/g, ' ')).toMatch(SAYS);
      expect(r.orders).toEqual(UNTOUCHED);
      expect(r.opinions).toEqual([{ id: 1, zamowienie_id: 1, autor_id: 2 }]);
      expect(r.people).toEqual([{ id: 1 }, { id: 2 }]);
      expect(r.code).toBe(4);
      expect(r.config).not.toMatch(/unrelated|opinie/);
    }
  }, 240_000);

  it('a role that may read it holds only the order the opinion needs', async () => {
    const r = await run(FAR_ORDERS, '', PLACE, undefined, true);
    expect(ids(r.orders)).toEqual([1, 3]);
    expect(r.out).not.toMatch(SAYS);
    expect(r.code).toBe(4);
  }, 240_000);

  it('a statement written by hand about that table does not let her rows go', async () => {
    const said = `unrelatedTables:\n  obce.opinie:\n    columns: [autor_id, id, zamowienie_id]\n    reason: sprawdzone\n`;
    const r = await run(FAR, said, PLACE);
    expect(r.out.replace(/\s+/g, ' ')).toMatch(SAYS);
    expect(r.orders).toEqual(UNTOUCHED);
    expect(r.people).toEqual([{ id: 1 }, { id: 2 }]);
    expect(r.code).toBe(4);
  }, 240_000);

  it('an anonymization deletes no row, so nothing holds it', async (t) => {
    // PGlite refuses a catalog query of every anonymization to a role that is not the owner (42501).
    if (harness.backend === 'pglite') return t.skip();
    const r = await run(FAR, KEY, ['--mode', 'anonymize']);
    expect(r.out).not.toMatch(FAILED);
    expect(r.out).toMatch(/Gotowe: w jednej transakcji zmieniono [1-9]/);
    expect(r.out.replace(/\s+/g, ' ')).not.toMatch(SAYS);
    expect(await r.email()).not.toBe('ola@sklep.test');
    expect(r.opinions).toEqual([{ id: 1, zamowienie_id: 1, autor_id: 2 }]);
  }, 240_000);
});
