/**
 * Random databases with random answers. Whatever somebody presses, no row that a key gives to another
 * person alone is deleted or gets into her copy. Every row carries whose it is in `czyj`, set by its keys:
 * `k1` hers, `k2` somebody else's, `oba` both, `nikt` nobody's. Rows of both may go after a yes.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { emptied, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const SEEDS = 60;
const dice = (seed: number) => () => {
  let t = (seed = (seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const TABLES = ['zamowienia', 'pozycje', 'adresy', 'notatki'];
function shop(roll: () => number): string {
  const one = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)] as T;
  const link = (table: string): string =>
    one([`REFERENCES ${table} (id)`, `REFERENCES ${table} (id) ON DELETE CASCADE`, '']);
  const texts = [
    'x',
    'x',
    'oddzwonić: +48 600 100 001',
    'pisała ola@sklep.pl',
    'ola@sklep.pl',
    'jan@sklep.pl',
    '1',
  ];
  const json = roll() < 0.3;
  const text = (): string => (json ? `'{"t": "${one(texts)}"}'` : `'${one(texts)}'`);
  const type = json ? 'jsonb' : 'text';
  const who = [1, 2, 3, null] as const;
  const of = (...people: (number | null)[]): string => {
    const hers = people.includes(1);
    const others = people.some((p) => p !== null && p !== 1);
    return hers ? (others ? 'oba' : 'k1') : others ? 'k2' : 'nikt';
  };
  const null_ = (x: number | null): string => (x === null ? 'NULL' : String(x));
  const second = roll() < 0.4;
  const orders = [...Array(6).keys()].map((i) => ({
    id: i + 10,
    klient: one(who),
    adres: 1 + Math.floor(roll() * 4),
    drugi: second && roll() < 0.4 ? one([1, 2, 3] as const) : null,
  }));
  const items = [...Array(8).keys()].map((i) => ({
    id: i + 1,
    order: one([...orders, undefined]),
  }));
  const notes = [...Array(6).keys()].map((i) => ({ id: i + 1, autor: one(who) }));
  return `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
    INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '+48 600 100 001'), (2, 'jan@sklep.pl', '+48 600 100 002'), (3, 'iga@sklep.pl', NULL);
    CREATE TABLE adresy (id int PRIMARY KEY, uwagi ${type}, czyj text);
    ${[1, 2, 3, 4]
      .map(
        (id) =>
          `INSERT INTO adresy VALUES (${id}, ${text()}, '${of(...orders.filter((o) => o.adres === id).flatMap((o) => [o.klient, o.drugi]))}');`,
      )
      .join('')}
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int ${link('klienci')}, adres_id int ${link('adresy')}, ${one(['polecajacy_id', 'opiekun_id', 'user_id'])} int ${link('klienci')}, notatka ${type}, czyj text);
    ${orders.map((o) => `INSERT INTO zamowienia VALUES (${o.id}, ${null_(o.klient)}, ${o.adres}, ${null_(o.drugi)}, ${text()}, '${of(o.klient, o.drugi)}');`).join('')}
    CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int ${link('zamowienia')}, opis ${type}, czyj text);
    ${items.map((i) => `INSERT INTO pozycje VALUES (${i.id}, ${null_(i.order?.id ?? null)}, ${text()}, '${of(i.order?.klient ?? null, i.order?.drugi ?? null)}');`).join('')}
    CREATE TABLE notatki (id int PRIMARY KEY, autor_id int ${link('klienci')}, tresc ${type}, czyj text);
    ${notes.map((n) => `INSERT INTO notatki VALUES (${n.id}, ${null_(n.autor)}, ${text()}, '${of(n.autor)}');`).join('')}`;
}

let harness: PgHarness;
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-answers-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});

// In parts, so that one part stays well within its time also on a busy server; what the whole run must have
// seen is checked at the end, over all parts.
const PARTS = 4;
const seen = { theirs: 0, taken: 0, copied: 0, codes: new Set<number>(), parts: 0 };
it.each(Array.from({ length: PARTS }, (_, i) => i + 1))(
  `${SEEDS} random databases, each with other random answers: nothing of others goes, nothing of theirs is copied, part %i of ${PARTS}`,
  async (part) => {
    const url = await harness.newDatabase();
    const file = join(dir, 'stonekeep.connector.yaml');
    const zip = join(dir, 'kopia.zip');
    const wrong: string[] = [];
    const his = async (): Promise<string> =>
      JSON.stringify(
        await Promise.all(
          TABLES.map((t) => sql(url, `SELECT id FROM ${t} WHERE czyj = 'k2' ORDER BY id`)),
        ),
      );
    const nobody = async (): Promise<number> => {
      let n = 0;
      for (const t of TABLES)
        n +=
          (
            await sql<{ n: number }>(url, `SELECT count(*)::int AS n FROM ${t} WHERE czyj = 'nikt'`)
          )[0]?.n ?? 0;
      return n;
    };
    for (let i = ((part - 1) * SEEDS) / PARTS; i < (part * SEEDS) / PARTS; i++) {
      const seed = 20261500 + i;
      const roll = dice(seed);
      await emptied(url);
      await sql(url, shop(roll));
      let out = '';
      const run = (args: string[]): Promise<number> => {
        writeFileSync(
          file,
          'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
        );
        const io: Io = {
          stdout: (t) => (out += t),
          stderr: (t) => (out += t),
          cwd: dir,
          env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
          ask: (q) =>
            Promise.resolve(
              /^Zapisać je\?|Wykona/.test(q) ? 'tak' : String(1 + Math.floor(roll() * 4)),
            ),
        };
        return main([...args, '--subject-env', 'KTO', '--connector', file], io);
      };
      const [before, free] = [await his(), await nobody()];
      rmSync(zip, { force: true });
      const copy = await run(['export', '-o', zip]);
      if (existsSync(zip)) {
        seen.copied++;
        const text = Object.entries(unzipSync(readFileSync(zip)))
          .filter(([name]) => name.startsWith('data/'))
          .map(([, f]) => strFromU8(f))
          .join('\n');
        if (/"czyj": ?"k2"/.test(text)) wrong.push(`seed ${seed}: a row of others is in the copy`);
      }
      const from = out.length;
      const code = await run(['delete', '--apply', '--require-closable']);
      const idle = notCarriedOut(['delete', '--apply'], code, out.slice(from), 'any');
      if (idle !== undefined) wrong.push(`seed ${seed}: ${idle}`);
      seen.codes.add(code);
      for (const c of [copy, code])
        if (![0, 4, 5].includes(c)) wrong.push(`seed ${seed}: exit ${c} ${out.slice(-300)}`);
      if ((await his()) !== before) wrong.push(`seed ${seed}: ${before} -> ${await his()}`);
      if (/do innych osób, a w kolumn/.test(out)) seen.theirs++;
      if ((await nobody()) < free) seen.taken++;
    }
    expect(wrong).toEqual([]);
    seen.parts++;
  },
  process.env.STONEKEEP_TEST_DATABASE_URL === undefined ? 300_000 : 900_000,
);

it(`the ${SEEDS} random databases looked at something`, () => {
  expect(seen.parts).toBe(PARTS);
  // Rows of others were named, and a yes did delete rows of nobody.
  expect(seen.theirs).toBeGreaterThan(20);
  expect(seen.taken).toBeGreaterThan(5);
  expect(seen.copied).toBeGreaterThan(5);
  expect([...seen.codes]).toContain(4);
});
