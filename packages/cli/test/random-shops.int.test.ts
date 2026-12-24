/**
 * Hundreds of small random databases and somebody who only presses Enter. Every row carries the names
 * of the people it is about, so a lost row of somebody else and a false "can be closed" are both seen.
 * The seed is fixed; a failure prints the seed of the one database.
 *
 * In every second database somebody has already said that the table of employees holds none of these
 * people. Without that nothing here can ever be closed, and "too early" would be checked nowhere.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { emptied, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main, type Io } from '../src/index.js';

const PARTS = 6;
const EACH = 60;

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

let harness: PgHarness;
const all = mkdtempSync(join(tmpdir(), 'stonekeep-random-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(all, { recursive: true, force: true });
});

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
      if (code === 0) closed++;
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
