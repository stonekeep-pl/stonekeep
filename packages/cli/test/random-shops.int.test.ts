/**
 * Hundreds of small random databases and somebody who only presses Enter. Every row carries the names
 * of the people it is about, so a lost row of somebody else and a false "can be closed" are both seen.
 * The seed is fixed; a failure prints the seed of the one database.
 *
 * In every second database somebody has already said that the table of employees holds none of these
 * people. Without that nothing here can ever be closed, and "too early" would be checked nowhere.
 *
 * A second group hangs lists that everybody shares (countries, currencies, states) on the same databases:
 * the plan has to be the one it was without them. Then a table of people nobody expected is hung on too.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../core/src/engine/index.js';
import {
  CONNECTOR_YAML,
  emptied,
  sql,
  startHarness,
  type PgHarness,
} from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const PARTS = 6;
const EACH = 60;
const LIST_PARTS = 4;
const LISTS_EACH = 30;

interface Row {
  id: number;
  owners: ReadonlySet<string>;
}
interface Table {
  name: string;
  rows: Row[];
}

/** mulberry32 */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** People in `klienci`, sometimes also in `pracownicy`; two to five tables with random keys. */
function shop(seed: number): { ddl: string; tables: Table[] } {
  const roll = dice(seed);
  const yes = (p: number): boolean => roll() < p;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)] as T;
  const unclear = yes(0.5);
  const staff = yes(0.3);
  // In every second database some keys to people were never declared. Dice of their own.
  const other = dice(seed ^ 0x5bd1e995);
  const careless = other() < 0.5;
  let ddl = `CREATE TABLE klienci (id int PRIMARY KEY, imie text); INSERT INTO klienci VALUES (1, 'k1'), (2, 'k2'), (3, 'k3');
    CREATE TABLE pracownicy (id int PRIMARY KEY, imie text); INSERT INTO pracownicy VALUES (1, 'p1'), (2, 'p2'), (3, 'p3');`;
  const tables: Table[] = [];
  const size = 2 + Math.floor(roll() * 4);
  for (let i = 0; i < size; i++) {
    const keys: { column: string; to: string; required: boolean; on: string; declared: boolean }[] =
      [];
    const key = (column: string, to: string): void => {
      const required = yes(0.5);
      const on = pick(['', 'ON DELETE CASCADE', required ? '' : 'ON DELETE SET NULL']);
      const declared = to !== 'klienci' || !careless || other() < 0.5;
      keys.push({ column, to, required, on, declared });
    };
    if (i === 0 || yes(0.5))
      key(unclear && yes(0.4) ? pick(['autor_id', 'opiekun_id', 'od_id']) : 'klient_id', 'klienci');
    if (staff && yes(0.3)) key('obsluga', 'pracownicy');
    for (const t of tables) if (yes(0.45)) key(`${t.name}_id`, t.name);
    if (keys.length === 0) key('klient_id', 'klienci');
    const table: Table = { name: `rzecz${i}`, rows: [] };
    ddl += `CREATE TABLE ${table.name} (id int ${yes(0.85) ? 'PRIMARY KEY' : 'UNIQUE'}, opis text, ${keys
      .map(
        (k) =>
          `${k.column} int ${k.required ? 'NOT NULL' : ''} ${k.declared ? `REFERENCES ${k.to} (id) ${k.on}` : ''}`,
      )
      .join(', ')});`;
    for (let id = 1; id <= 6; id++) {
      const who = 1 + (id % 3);
      const owners = new Set<string>();
      const values = keys.map((k): string | undefined => {
        if (!k.required && yes(0.2)) return 'NULL';
        if (k.to === 'klienci' || k.to === 'pracownicy') {
          owners.add(`${k.to} ${who}`);
          return String(who);
        }
        const parents = tables.find((t) => t.name === k.to)?.rows ?? [];
        const same = parents.filter((r) => r.owners.size === 1 && r.owners.has(`klienci ${who}`));
        const from = yes(0.85) && same.length > 0 ? same : parents;
        if (from.length === 0) return k.required ? undefined : 'NULL';
        const parent = pick(from);
        parent.owners.forEach((o) => owners.add(o));
        return String(parent.id);
      });
      if (values.includes(undefined)) continue;
      table.rows.push({ id, owners });
      ddl += `INSERT INTO ${table.name} VALUES (${id}, 'x', ${values.join(', ')});`;
    }
    tables.push(table);
  }
  return { ddl, tables };
}

/** Lists as shops have them. `x_id` in a row leads to one of three entries. */
const LISTS: readonly (readonly [name: string, columns: string, values: string])[] = [
  ['kraje', 'nazwa text', "'x'"],
  ['strefy', 'name text', "'x'"],
  ['waluty', 'name text, iso text, decimals int', "'x', 'PLN', 1"],
  ['statusy', 'label text, kolor text', "'x', 'red'"],
  ['tematy', 'title text, aktywny int', "'x', 1"],
  ['podatki', 'nazwa text, stawka int, precision int', "'x', 23, 1"],
];
/** One column, or the name of the table, says that these are people. */
const PERSONS: readonly (readonly [name: string, columns: string, values: string])[] = [
  ['podopieczni', 'nazwisko text', "'y'"],
  ['agents', 'name text', "'y'"],
  ['salesmen', 'name text', "'y'"],
  ['rejestr', 'name text, email text', "'y', 'y@example.test'"],
  ['zespol', 'name text, birth_date date', "'y', '1980-01-01'"],
];

/** Tables with three entries each, and columns that lead to them, on a database that is there already. */
function hang(
  tables: readonly Table[],
  what: typeof LISTS,
  roll: () => number,
  people: boolean,
): { ddl: string; tables: Table[]; hung: number } {
  let ddl = '';
  let hung = 0;
  const made: string[] = [];
  const owners = new Map(tables.map((t) => [t, t.rows.map((r) => new Set(r.owners))]));
  for (const [name, columns, values] of what) {
    if (roll() < 0.3) continue;
    // A country lies in a zone: the way to a list may lead over other lists, never over people.
    const above = people || roll() < 0.4 ? undefined : made[Math.floor(roll() * made.length)];
    ddl += `CREATE TABLE ${name} (id int PRIMARY KEY, ${columns}${above ? `, ${above}_id int ${roll() < 0.5 ? `REFERENCES ${above} (id)` : ''}` : ''});
      INSERT INTO ${name} SELECT g, ${values}${above ? ', g' : ''} FROM generate_series(1, 3) g;`;
    made.push(name);
    // A list that nobody points at may be a guest book, and that is asked about on purpose.
    const first = Math.floor(roll() * tables.length);
    for (const [at, table] of tables.entries()) {
      if (at !== first && roll() < 0.5) continue;
      const declared = roll() < 0.5;
      const step = 1 + Math.floor(roll() * 2);
      // Shops without keys write 0 where nothing was chosen.
      const none = declared || people ? 'NULL' : '0';
      ddl += `ALTER TABLE ${table.name} ADD COLUMN ${name}_id int ${declared ? `REFERENCES ${name} (id)` : ''};
        UPDATE ${table.name} SET ${name}_id = CASE WHEN id = 4 THEN ${none} ELSE 1 + (id * ${step}) % 3 END;`;
      hung++;
      if (people)
        table.rows.forEach(({ id }, i) => {
          if (id !== 4) owners.get(table)?.[i]?.add(`${name} ${1 + ((id * step) % 3)}`);
        });
    }
  }
  return {
    ddl,
    hung,
    tables: tables.map((t) => ({
      name: t.name,
      rows: t.rows.map((r, i) => ({ id: r.id, owners: owners.get(t)?.[i] ?? r.owners })),
    })),
  };
}

let harness: PgHarness;
const all = mkdtempSync(join(tmpdir(), 'stonekeep-random-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(all, { recursive: true, force: true });
});

/** Somebody presses Enter until the end. Every row that is gone or left is held against its owners. */
async function enter(
  url: string,
  dir: string,
  file: string,
  seed: number,
  tables: readonly Table[],
  wrong: string[],
): Promise<number> {
  let out = '';
  const io: Io = {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => Promise.resolve(/^Zapisać je\?|Wykonać/.test(q) ? 'tak' : ''),
  };
  const code = await main(
    ['delete', '--subject-env', 'KTO', '--apply', '--require-closable', '--connector', file],
    io,
  );
  const idle = notCarriedOut(['delete', '--apply'], code, out, 'any');
  if (idle !== undefined) wrong.push(`seed ${seed}: ${idle}`);
  if (![0, 4, 5].includes(code))
    wrong.push(
      `seed ${seed}: exit ${code} ${/błąd: .*|Zatrzymano: .*|\[(?:CONFIG|DATABASE)\].*/.exec(out)?.[0] ?? out.slice(-300)}`,
    );
  for (const { name, rows } of tables) {
    const left = new Set(
      (await sql<{ id: number }>(url, `SELECT id FROM ${name}`)).map((r) => r.id),
    );
    for (const { id, owners } of rows) {
      // The employee who handled a row of a customer does not own it: `pracownicy` has no key to
      // the customers, so it is a separate table of employees. A row of nobody else but an
      // employee is not hers.
      const customers = [...owners].filter((o) => !o.startsWith('pracownicy '));
      const onlyHers = customers.length === 1 && customers[0] === 'klienci 1';
      if (!left.has(id) && !onlyHers)
        wrong.push(`seed ${seed}: ${name} ${id} of ${[...owners].join(' and ')} is gone`);
      if (left.has(id) && onlyHers && code === 0)
        wrong.push(`seed ${seed}: ${name} ${id} of the person stayed, exit 0`);
    }
  }
  return code;
}

it.each(Array.from({ length: PARTS }, (_, i) => i))(
  `${EACH} random databases, part %i: nobody else loses a row, nothing is called finished too early`,
  async (part) => {
    // Vitest does not stop a part that is out of time. With a database and a folder of its own it
    // cannot change the result of the next one.
    const url = await harness.newDatabase();
    const dir = mkdtempSync(join(all, `part-${part}-`));
    const file = join(dir, 'stonekeep.connector.yaml');
    const wrong: string[] = [];
    let closed = 0;
    for (let i = 0; i < EACH; i++) {
      const seed = 20261217 + part * EACH + i;
      const { ddl, tables } = shop(seed);
      await emptied(url);
      await sql(url, ddl);
      writeFileSync(
        file,
        `version: 1\nconnector: ${process.env.STONEKEEP_TEST_ENGINE ?? 'postgres'}\nsubject: { table: klienci, key: id }\n${
          seed % 2 === 0
            ? "unrelatedTables: { pracownicy: { reason: 'sami pracownicy', columns: [id, imie] } }\n"
            : ''
        }`,
      );
      if ((await enter(url, dir, file, seed, tables, wrong)) === 0) closed++;
    }
    expect(wrong).toEqual([]);
    // Otherwise the check above looked at nothing.
    expect(closed).toBeGreaterThan(0);
  },
  // A real server writes every schema to its disk.
  process.env.STONEKEEP_TEST_DATABASE_URL === undefined &&
    process.env.STONEKEEP_TEST_ENGINE === undefined
    ? 120_000
    : 600_000,
);

it.each(Array.from({ length: LIST_PARTS }, (_, i) => i))(
  `${LISTS_EACH} random databases with lists, part %i: a list changes no answer, a person behind a key does`,
  async (part) => {
    const url = await harness.newDatabase();
    const dir = mkdtempSync(join(all, `lists-${part}-`));
    const file = join(dir, 'stonekeep.connector.yaml');
    const yaml = `version: 1\nconnector: ${process.env.STONEKEEP_TEST_ENGINE ?? 'postgres'}\nsubject: { table: klienci, key: id }
unrelatedTables: { pracownicy: { reason: 'sami pracownicy', columns: [id, imie] } }\n`;
    writeFileSync(file, yaml);
    const { pii } = loadEngineContext(CONNECTOR_YAML);
    const engine = new PostgresConnector({
      config: parseConnectorConfig(yaml, CONNECTOR_YAML).config,
      url,
      pii: { ...pii, datamap: undefined },
    });
    const wrong: string[] = [];
    const seen = { hung: 0, chance: 0, closed: 0, people: 0 };
    const answers = async (): Promise<string> => {
      const r = await engine.delete('1', 'delete', { dryRun: true });
      const c = await engine.export('1', { dryRun: true });
      seen.chance += r.byChance?.length ?? 0;
      return JSON.stringify([
        r.steps.filter((s) => s.rows > 0).map((s) => [s.table, s.action, s.rows]),
        r.decisions,
        r.uncovered,
        c.tables,
        c.decisions,
        c.uncovered,
      ]);
    };
    for (let i = 0; i < LISTS_EACH; i++) {
      const seed = 20271217 + part * LISTS_EACH + i;
      const roll = dice(seed ^ 0x2545f491);
      const bare = shop(seed);
      await emptied(url);
      await sql(url, bare.ddl);
      const before = await answers();
      const listed = hang(bare.tables, LISTS, roll, false);
      seen.hung += listed.hung;
      await sql(url, listed.ddl);
      const after = await answers();
      if (after !== before) wrong.push(`seed ${seed}: lists change ${before} -> ${after}`);
      let { tables } = listed;
      if (roll() < 0.5) {
        const people = hang(tables, PERSONS, roll, true);
        await sql(url, people.ddl);
        ({ tables } = people);
        seen.people += people.hung;
      }
      // The terminal writes the answers into the config; they were about the database before.
      writeFileSync(file, yaml);
      if ((await enter(url, dir, file, seed, tables, wrong)) === 0) seen.closed++;
    }
    expect(wrong).toEqual([]);
    for (const n of Object.values(seen)) expect(n).toBeGreaterThan(0);
  },
  process.env.STONEKEEP_TEST_DATABASE_URL === undefined &&
    process.env.STONEKEEP_TEST_ENGINE === undefined
    ? 180_000
    : 600_000,
);
