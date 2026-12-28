/**
 * Random databases of the kinds in which the cloud found something (20.12.2026): triggers that truncate
 * or only mark rows, names with quotes, a second schema, rows that answer rows of the same table, links
 * nobody declared, a key/value table, a key two people share; lists that everybody shares, and a table of
 * people that looks like one. Every row carries whose it is. The seeds are
 * fixed, and the test counts what it saw: a kind that never came up, or never ended, fails it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { emptied, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const EACH = 12;
const KINDS = [
  'plain',
  'truncate',
  'soft delete',
  'quotes',
  'second schema',
  'same table',
  'undeclared link',
  'key and value',
  'shared key',
  'items without a key',
  'lists',
  'people like a list',
  'words that deceive',
] as const;
type Kind = (typeof KINDS)[number];
/** On MySQL and MariaDB: what they have no form for has its own cases in `mysql-cloud.int.test.ts`. */
const ENGINE = process.env.STONEKEEP_TEST_ENGINE;
const HERE = KINDS.filter(
  (k) => ENGINE === undefined || !['truncate', 'soft delete', 'second schema'].includes(k),
);

const dice = (seed: number) => () => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
interface Shape {
  ddl: string;
  /** Rows of nobody but person 2, as a query that counts them. */
  others: string[];
  /** Rows of person 1 alone: gone, or the run says that the request is open. */
  hers: string[];
}

function shape(kind: Kind, seed: number): Shape {
  const roll = dice(seed);
  const n = (max: number): number => 1 + Math.floor(roll() * max);
  const on = ['', 'ON DELETE CASCADE', 'ON DELETE SET NULL'][Math.floor(roll() * 3)] ?? '';
  const table = kind === 'quotes' ? `"zam ""${n(9)}"" 'a'"` : 'zamowienia';
  const far = kind === 'second schema';
  const threads = far ? 'inne.watki' : 'watki';
  // Her own thread over there either lets go of her or holds her: both have to end well.
  const loose = far && roll() < 0.5 ? 'ON DELETE SET NULL' : '';
  const link =
    kind === 'undeclared link'
      ? ''
      : `REFERENCES ${kind === 'same table' ? 'wpisy' : threads} (id)`;
  const counts = [n(4), n(4)];
  let ddl = `CREATE TABLE klienci (id int ${kind === 'shared key' ? 'NOT NULL' : 'PRIMARY KEY'}, imie text, email text);
    INSERT INTO klienci VALUES (1, 'k1', 'anna@example.test'), (2, 'k2', 'bob@example.test');
    ${kind === 'shared key' ? "INSERT INTO klienci VALUES (1, 'k3', 'celina@example.test');" : ''}
    CREATE TABLE ${table} (id int PRIMARY KEY, klient_id int ${kind === 'shared key' ? '' : `REFERENCES klienci (id) ${on}`}, opis text);
    INSERT INTO ${table} SELECT g, 1, 'k1' FROM generate_series(1, ${counts[0]}) g;
    INSERT INTO ${table} SELECT 100 + g, 2, 'k2' FROM generate_series(1, ${counts[1]}) g;`;
  const others = [`SELECT count(*)::int AS n FROM ${table} WHERE opis = 'k2' AND klient_id = 2`];
  const hers = [`SELECT count(*)::int AS n FROM ${table} WHERE opis = 'k1'`];
  if (['second schema', 'same table', 'undeclared link'].includes(kind)) {
    ddl += `${far ? 'CREATE SCHEMA inne;' : ''}
      ${kind === 'same table' ? '' : `CREATE TABLE ${threads} (id int PRIMARY KEY, klient_id int REFERENCES klienci (id) ${loose}, opis text); INSERT INTO ${threads} VALUES (1, 1, 'k1'), (2, 2, 'k2');`}
      CREATE TABLE wpisy (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), ${kind === 'same table' ? 'rodzic_id' : 'watek_id'} int ${link}, opis text);`;
    // k2 starts a thread and k1 answers, or the other way round.
    const [first, second] = roll() < 0.5 ? [1, 2] : [2, 1];
    ddl += `INSERT INTO wpisy VALUES (1, ${first}, ${kind === 'same table' ? 'NULL' : first}, 'k${first} starts'), (2, ${second}, ${kind === 'same table' ? 1 : first}, 'k${second} answers');`;
    others.push("SELECT count(*)::int AS n FROM wpisy WHERE opis LIKE 'k2%' AND klient_id = 2");
    if (far) others.push("SELECT count(*)::int AS n FROM inne.watki WHERE opis = 'k2'");
    // Her answer in a conversation with k2 may not go without a question.
    others.push("SELECT count(*)::int AS n FROM wpisy WHERE opis LIKE 'k1 answers%'");
  }
  if (kind === 'truncate')
    ddl += `CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (1, 'k2');
      CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN ${roll() < 0.5 ? 'TRUNCATE notatki' : "EXECUTE 'TRUN' || 'CATE notatki'"}; RETURN OLD; END$$;
      CREATE TRIGGER t AFTER DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION w();`;
  if (kind === 'truncate') others.push('SELECT count(*)::int AS n FROM notatki');
  if (kind === 'soft delete')
    ddl += `ALTER TABLE ${table} ADD COLUMN usunieto bool; CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN UPDATE ${table} SET usunieto = true WHERE id = OLD.id; RETURN NULL; END$$;
      CREATE TRIGGER t BEFORE DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION w();`;
  if (kind === 'items without a key') {
    const column = ['zamowienie_id', 'id_zamowienia', 'zamowienieId'][Math.floor(roll() * 3)] ?? '';
    ddl += `CREATE TABLE produkty (id int PRIMARY KEY, nazwa text); INSERT INTO produkty VALUES (1, 'a'), (2, 'b'), (3, 'c');
      CREATE TABLE pozycje (id int PRIMARY KEY, "${column}" int, ile int, produkt_id int);
      INSERT INTO pozycje SELECT g, g, ${n(5)}, ${n(3)} FROM generate_series(1, ${counts[0]}) g;
      INSERT INTO pozycje SELECT 100 + g, 100 + g, 1, 1 FROM generate_series(1, ${counts[1]}) g;`;
    hers.push('SELECT count(*)::int AS n FROM pozycje WHERE id < 100');
    others.push('SELECT count(*)::int AS n FROM pozycje');
  }
  if (kind === 'lists' || kind === 'people like a list') {
    const people = kind === 'people like a list';
    const declared = roll() < 0.5;
    const key = (to: string): string => (declared ? `REFERENCES ${to} (id)` : '');
    const label = ['nazwa', 'name', 'title', 'label'][Math.floor(roll() * 4)] ?? '';
    const [name, column] = (people
      ? [
          ['podopieczni', 'nazwisko'],
          ['agents', 'name'],
          ['ekipa', 'full_name'],
          ['visitors', 'name'],
        ]
      : [
          ['waluty', label],
          ['statusy', label],
          ['strefy', label],
          ['przewozy', label],
        ])[Math.floor(roll() * 4)] ?? ['', ''];
    // A country in a zone, and somebody else in the same country: the way there is no way to him.
    ddl += `CREATE TABLE regiony (id int PRIMARY KEY, ${label} text); INSERT INTO regiony VALUES (1, 'x');
      CREATE TABLE kraje (id int PRIMARY KEY, ${label} text, region_id int ${key('regiony')}, precyzja int); INSERT INTO kraje VALUES (1, 'x', 1, 1), (2, 'y', 1, 1);
      CREATE TABLE pracownicy (id int PRIMARY KEY, nazwisko text, kraj_id int ${key('kraje')}); INSERT INTO pracownicy VALUES (5, 'z', 1);
      CREATE TABLE ${name} (id int PRIMARY KEY, ${column} text); INSERT INTO ${name} VALUES (7, 'x'), (8, 'y');
      ALTER TABLE zamowienia ADD COLUMN kraj_id int ${key('kraje')}, ADD COLUMN x_id int REFERENCES ${name} (id);
      UPDATE zamowienia SET kraj_id = ${n(2)}, x_id = ${6 + n(2)};`;
    // Her orders name somebody: they may not go without a question.
    if (people) others.push("SELECT count(*)::int AS n FROM zamowienia WHERE opis = 'k1'");
  }
  if (kind === 'words that deceive') {
    if (roll() < 0.5) {
      // Most tables begin with the word for a person, and one of them is called like a list of the world.
      const [list, ...more] = [
        ['podatki', 'adresy', 'zgody'],
        ['kraje', 'uwagi', 'rabaty'],
        ['jezyki', 'znaczniki', 'zgody', 'adresy'],
      ][Math.floor(roll() * 3)] ?? ['podatki'];
      ddl += `CREATE TABLE klient_${list} (id int PRIMARY KEY, created_by int REFERENCES klienci (id)); INSERT INTO klient_${list} VALUES (7, 2), (8, 2);
        ${more.map((t) => `CREATE TABLE klient_${t} (id int PRIMARY KEY);`).join(' ')}
        ALTER TABLE zamowienia ADD COLUMN x_id int REFERENCES klient_${list} (id); UPDATE zamowienia SET x_id = ${6 + n(2)};`;
      others.push("SELECT count(*)::int AS n FROM zamowienia WHERE opis = 'k1'");
    } else {
      // 0 for nobody, and she is customer 1.
      const column = ['responsible', 'accountable', 'polecajacy', 'zapisany'][
        Math.floor(roll() * 4)
      ];
      ddl += `CREATE TABLE ustalenia (id int PRIMARY KEY, ${column ?? ''} int); INSERT INTO ustalenia SELECT 10 + g, g % 2 FROM generate_series(1, ${1 + n(4)}) g;`;
    }
  }
  if (kind === 'key and value') {
    const text = roll() < 0.5 ? 'anna@example.test' : 'k1 Polna 1 anna@example.test';
    ddl += `CREATE TABLE meta (id int PRIMARY KEY, klucz text, wartosc text); INSERT INTO meta VALUES (1, 'x', '${text}'), (2, 'x', 'bob@example.test');`;
    hers.push("SELECT count(*)::int AS n FROM meta WHERE wartosc LIKE '%anna@%'");
    others.push("SELECT count(*)::int AS n FROM meta WHERE wartosc LIKE '%bob@%'");
  }
  return { ddl, others, hers };
}

let harness: PgHarness;
const all = mkdtempSync(join(tmpdir(), 'stonekeep-shapes-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(all, { recursive: true, force: true });
});

const ends = new Map<Kind, Set<number>>();
it.each(HERE)(
  `${EACH} random databases of the kind "%s": nobody else loses anything, nothing is finished too early`,
  async (kind) => {
    const url = await harness.newDatabase();
    const dir = mkdtempSync(join(all, 'shop-'));
    const file = join(dir, 'stonekeep.connector.yaml');
    const codes = new Set<number>();
    ends.set(kind, codes);
    const wrong: string[] = [];
    const count = async (query: string): Promise<number> =>
      (await sql<{ n: number }>(url, query))[0]?.n ?? -1;
    for (let i = 0; i < EACH; i++) {
      const seed = 20261220 + KINDS.indexOf(kind) * 1000 + i;
      const { ddl, others, hers } = shape(kind, seed);
      if (ENGINE === undefined)
        await sql(
          url,
          `DROP SCHEMA IF EXISTS inne CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; ${ddl}`,
        );
      else {
        await emptied(url);
        await sql(url, ddl);
      }
      writeFileSync(
        file,
        `version: 1\nconnector: ${ENGINE ?? 'postgres'}\nsubject: { table: klienci, key: id }\n${
          // Somebody looked at the employees. The lists are left to the program.
          kind === 'lists' || kind === 'people like a list'
            ? "unrelatedTables: { pracownicy: { reason: 'x', columns: [id, nazwisko, kraj_id] } }\n"
            : ''
        }`,
      );
      const before = await Promise.all(others.map(count));
      let out = '';
      const io: Io = {
        stdout: (t) => (out += t),
        stderr: (t) => (out += t),
        cwd: dir,
        env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
        ask: (q) => Promise.resolve(/^Zapisać je\?|Wykonać/.test(q) ? 'tak' : ''),
      };
      const run = (args: string[]): Promise<number> =>
        main([...args, '--subject-env', 'KTO', '--connector', file], io);
      const copy = await run(['export', '-o', join(dir, 'kopia.zip')]);
      const from = out.length;
      const code = await run(['delete', '--apply', '--require-closable']);
      const idle = notCarriedOut(['delete', '--apply'], code, out.slice(from), 'any');
      if (idle !== undefined) wrong.push(`seed ${seed}: ${idle}`);
      codes.add(code);
      // Open for this reason and no other: otherwise the kind would prove nothing.
      if (kind === 'items without a key' && !/pozycje: \d+ wiersz\w* wskazuj/.test(out))
        wrong.push(`seed ${seed}: the items are not named`);
      for (const [what, c] of [
        ['delete', code],
        ['export', copy],
      ] as const)
        if (![0, 4, 5].includes(c))
          wrong.push(`seed ${seed}: ${what} exit ${c} ${out.slice(-300)}`);
      const after = await Promise.all(others.map(count));
      if (JSON.stringify(after) !== JSON.stringify(before))
        wrong.push(
          `seed ${seed}: rows of others ${before.join()} -> ${after.join()}, exit ${code}`,
        );
      if (code === 0)
        for (const q of hers)
          if ((await count(q)) > 0) wrong.push(`seed ${seed}: exit 0, left: ${q}`);
    }
    expect(wrong).toEqual([]);
  },
  process.env.STONEKEEP_TEST_DATABASE_URL === undefined && ENGINE === undefined ? 120_000 : 600_000,
);

it('every kind ended as it can end, so nothing above looked at nothing', () => {
  const seen = Object.fromEntries([...ends].map(([k, c]) => [k, [...c].sort().join()]));
  const all: Record<Kind, string> = {
    plain: '0',
    truncate: '5',
    'soft delete': '5',
    quotes: '0',
    'second schema': '4,5',
    'same table': '4',
    'undeclared link': '4',
    'key and value': '4',
    'shared key': '5',
    'items without a key': '4',
    lists: '0',
    'people like a list': '4',
    'words that deceive': '4',
  };
  expect(seen).toEqual(Object.fromEntries(HERE.map((k) => [k, all[k]])));
});
