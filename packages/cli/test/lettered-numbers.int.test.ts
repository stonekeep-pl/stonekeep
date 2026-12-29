/**
 * A customer number with letters ("N-70", "K-0012", "PL/2024/7") is ordinary. A row that holds hers in a
 * column the lists of names know was named nowhere, and the request ended as if nothing of hers were left.
 * And a long number that is the key of another customer is never "data that point only to this person".
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-lettered-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

const run = async (
  url: string,
  who: string,
  args: string[],
  answers?: (q: string) => string,
): Promise<{ code: number; out: string }> => {
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: who },
    ...(answers ? { ask: (q: string) => Promise.resolve(answers(q)) } : {}),
  };
  const code = await main([...args, '--subject-env', 'KTO', '--connector', file], io);
  return { code, out: out.replace(/\s+/g, ' ') };
};

const FORMS: [hers: string, his: string][] = [
  ['N-70', 'N-71'],
  ['K-0012', 'K-0013'],
  ['PL/2024/7', 'PL/2024/8'],
  ['AB12', 'AB13'],
  ['ą-1', 'ą-2'],
];

describe.each(FORMS)('her customer number %s', (hers, his) => {
  describe.each([
    ['under the same name', 'nr_klienta'],
    ['under another name the lists know', 'klient_nr'],
  ])('%s', (_, column) => {
    it.each(['int', 'text'])(
      'is found where the key of the people is %s: named, open, and asked about once, and deleted by "hers"',
      async (type) => {
        const id = (n: number): string => (type === 'int' ? String(n) : `'u${n}'`);
        const url = await harness.newDatabase();
        await sql(
          url,
          `CREATE TABLE klienci (id ${type} PRIMARY KEY, email text, nr_klienta text UNIQUE);
           INSERT INTO klienci VALUES (${id(1)}, 'ola@sklep.test', '${hers}'), (${id(2)}, 'jan@sklep.test', '${his}');
           CREATE TABLE historia (id int PRIMARY KEY, ${column} text, opis text);
           INSERT INTO historia VALUES (1, '${hers}', 'x'), (2, '${his}', 'y');`,
        );
        const who = type === 'int' ? '1' : 'u1';
        const dry = await run(url, who, ['delete', '--require-closable']);
        expect(dry.out).toMatch(/historia: w 1 wierszu/);
        expect(dry.code).not.toBe(0);
        // The dialog: "to jej dane" to the one question, and yes to carrying it out.
        const asked: string[] = [];
        const done = await run(url, who, ['delete', '--apply'], (q) => {
          asked.push(q);
          return /^Zapisać/.test(q) ? 'nie' : /^Wykona/.test(q) ? 'tak' : '2';
        });
        expect(asked.filter((q) => !/^Zapisać|^Wykona/.test(q)).length).toBe(1);
        expect([done.out, await sql(url, 'SELECT id FROM historia ORDER BY id')]).toEqual([
          done.out,
          [{ id: 2 }],
        ]);
      },
      120_000,
    );
  });
});

describe('her customer number with leading zeros', () => {
  it.each([
    ['nr_klienta', 'int'],
    ['nr_klienta', 'bigint'],
    ['klient_nr', 'int'],
  ])(
    'is found in %s of type %s, where 0012 is written 12',
    async (column, type) => {
      const url = await harness.newDatabase();
      await sql(
        url,
        `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta text);
         INSERT INTO klienci VALUES (1, 'ola@sklep.test', '0012'), (2, 'jan@sklep.test', '0034');
         CREATE TABLE historia (id int PRIMARY KEY, ${column} ${type}, opis text);
         INSERT INTO historia VALUES (1, 12, 'x'), (2, 34, 'y');`,
      );
      const dry = await run(url, '1', ['delete', '--require-closable']);
      expect(dry.out).toMatch(/historia: w 1 wierszu/);
      expect(dry.code).not.toBe(0);
      const asked: string[] = [];
      await run(url, '1', ['delete', '--apply'], (q) => {
        asked.push(q);
        return /^Zapisać/.test(q) ? 'nie' : /^Wykona/.test(q) ? 'tak' : '2';
      });
      expect(asked.filter((q) => !/^Zapisać|^Wykona/.test(q)).length).toBe(1);
      expect(await sql(url, 'SELECT id FROM historia ORDER BY id')).toEqual([{ id: 2 }]);
    },
    120_000,
  );
});

describe('a long number that is the key of another customer', () => {
  it('is never said to point only at her, and "hers" is not offered without the warning', async () => {
    const url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE klienci (id bigint PRIMARY KEY, email text, nr_klienta text);
       INSERT INTO klienci VALUES (9000000001, 'ola@sklep.test', '9000000002'), (9000000002, 'jan@sklep.test', 'N-1');
       CREATE TABLE notatki (id int PRIMARY KEY, kto bigint, tresc text); INSERT INTO notatki VALUES (2, 9000000002, 'x');`,
    );
    const dry = await run(url, '9000000001', ['delete']);
    // The dialog, with Enter to every question: what it says before anybody answers.
    const said = await run(url, '9000000001', ['delete', '--apply'], (q) =>
      /^Zapisać|^Wykona/.test(q) ? 'nie' : '',
    );
    for (const out of [dry.out, said.out]) {
      expect(out).not.toMatch(/notatki[^.]*wskazują tylko tę osobę/);
      expect(out).toMatch(
        /notatki: w 1 wierszu.{0,400}?Uwaga: w tych wierszach jest numer, który ma inna osoba \(kolumna id w tabeli klienci\)/,
      );
    }
    expect(await sql(url, 'SELECT id FROM notatki')).toEqual([{ id: 2 }]);
  }, 120_000);
});

describe('her long id in a column called like another table', () => {
  const UUID = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
  it.each([
    ['bigint', '9000000001', '9000000002'],
    ['uuid', UUID[0] ?? '', UUID[1] ?? ''],
  ])(
    'of type %s is never "data that point only to this person"',
    async (type, hers, his) => {
      for (const [people, column] of [
        // Found by value in both, and asked with the plain question and its warning. The engine takes no
        // column out of the search for its name: it would count as not searched.
        ['kontakty', 'kontakt_id'],
        ['dzieci', 'dziecko_id'],
      ] as const) {
        const url = await harness.newDatabase();
        await sql(
          url,
          `CREATE TABLE klienci (id ${type} PRIMARY KEY, email text);
           INSERT INTO klienci VALUES ('${hers}', 'ola@sklep.test'), ('${his}', 'jan@sklep.test');
           CREATE TABLE ${people} (id ${type} PRIMARY KEY, imie text); INSERT INTO ${people} VALUES ('${hers}', 'Ewa');
           CREATE TABLE notatki (id int PRIMARY KEY, ${column} ${type}, tresc text); INSERT INTO notatki VALUES (1, '${hers}', 'x');`,
        );
        const dry = await run(url, hers, ['delete']);
        const said = await run(url, hers, ['delete', '--apply'], (q) =>
          /^Zapisać|^Wykona/.test(q) ? 'nie' : '',
        );
        for (const out of [dry.out, said.out]) {
          expect([column, out]).toEqual([
            column,
            expect.not.stringMatching(/wskazują tylko tę osobę/),
          ]);
          expect([column, /notatki: w 1 wierszu/.test(out)]).toEqual([column, true]);
          expect(out).toContain('to może być numer kogoś lub czegoś innego');
        }
        expect(await sql(url, 'SELECT id FROM notatki')).toEqual([{ id: 1 }]);
      }
    },
    240_000,
  );

  it('her uuid in a column that names her keeps the sentence it had', async () => {
    const url = await harness.newDatabase();
    await sql(
      url,
      `CREATE TABLE klienci (id uuid PRIMARY KEY, email text);
       INSERT INTO klienci VALUES ('${UUID[0] ?? ''}', 'ola@sklep.test'), ('${UUID[1] ?? ''}', 'jan@sklep.test');
       CREATE TABLE notatki (id int PRIMARY KEY, klient_uuid uuid, tresc text); INSERT INTO notatki VALUES (1, '${UUID[0] ?? ''}', 'x');`,
    );
    const dry = await run(url, UUID[0] ?? '', ['delete']);
    expect(dry.out).toMatch(/notatki: w 1 wierszu/);
    expect(dry.out).not.toContain('to może być numer kogoś lub czegoś innego');
  }, 120_000);
});

describe('her customer number written in another case', () => {
  it.each([
    ['nr_klienta', 'ab12', 'N-1', false],
    ['klient_nr', 'ab12', 'N-1', false],
    ['nr_klienta', 'Ab12', 'ab12', true],
  ])(
    'in %s as %s is found and asked about (the other customer has %s)',
    async (column, written, his, warns) => {
      const url = await harness.newDatabase();
      await sql(
        url,
        `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta text);
         INSERT INTO klienci VALUES (1, 'ola@sklep.test', 'AB12'), (2, 'jan@sklep.test', '${his}');
         CREATE TABLE historia (id int PRIMARY KEY, ${column} text, opis text);
         INSERT INTO historia VALUES (1, '${written}', 'x'), (2, 'zz99', 'y');`,
      );
      const dry = await run(url, '1', ['delete', '--require-closable']);
      expect(dry.out).toMatch(/historia: w 1 wierszu/);
      expect(dry.code).not.toBe(0);
      expect(dry.out.includes('w tych wierszach jest numer, który ma inna osoba')).toBe(warns);
      await run(url, '1', ['delete', '--apply'], (q) =>
        /^Zapisać/.test(q) ? 'nie' : /^Wykona/.test(q) ? 'tak' : '2',
      );
      expect(await sql(url, 'SELECT id FROM historia ORDER BY id')).toEqual([{ id: 2 }]);
    },
    120_000,
  );
});
