/**
 * One question about one table, with true numbers, and every answer it offers works: for every type of
 * column the search reads, in a deletion and in a copy.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getCurrentTest } from 'vitest/suite';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-places-'));
const file = join(dir, 'stonekeep.connector.yaml');
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
  url = await harness.newDatabase();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n');
});

async function run(args: string[], answers: string[]) {
  let stdout = '';
  let stderr = '';
  let asked = 0;
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ask: (q) => {
      if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
      if (q.includes('Wykonać')) return Promise.resolve('tak');
      asked++;
      return Promise.resolve(answers.shift() ?? '');
    },
  };
  const code = await main([...args, '--subject-env', 'KTO'], io);
  expect(notCarriedOut(args, code, stdout)).toBeUndefined();
  return { code, stdout, stderr, asked };
}
const DELETE = ['delete', '--apply', '--require-closable'];
const EXPORT = ['export', '-o', 'kopia.zip'];
const left = async (): Promise<unknown[]> =>
  (await sql(url, 'SELECT id FROM notatki ORDER BY id')).map((r) => r.id);
const copied = (): string =>
  strFromU8(
    unzipSync(readFileSync(join(dir, 'kopia.zip')))['data/notatki.json'] ?? new Uint8Array(),
  );

const K = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
  INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '600700800'), (2, 'jan@sklep.pl', '500100200');`;
/** A type, and how a text gets into it. */
const TYPES: [type: string, value: (text: string) => string][] = [
  ['text', (t) => `'pisze ${t}'`],
  ['varchar(80)', (t) => `'${t}'`],
  ['char(40)', (t) => `'${t}'`],
  ['json', (t) => `'{"kontakt": {"email": "${t}"}}'`],
  ['jsonb', (t) => `'{"kontakt": {"email": "${t}"}}'`],
  ['text[]', (t) => `ARRAY['${t}', 'x']`],
  ['varchar(80)[]', (t) => `ARRAY['${t}']`],
  ['xml', (t) => `'<k>${t}</k>'`],
  ['tsvector', (t) => `to_tsvector('simple', '${t}')`],
];

describe('every answer works for every type', () => {
  it.each(TYPES)('%s', async (type, value) => {
    // A skip inside the build below would be caught with its error, and its reason lost.
    if (
      process.env.STONEKEEP_TEST_ENGINE !== undefined &&
      ['text[]', 'varchar(80)[]', 'tsvector'].includes(type)
    )
      getCurrentTest()?.context.skip(
        type === 'tsvector'
          ? 'no such type on MySQL and MariaDB: columns of files are in mysql-search.int'
          : 'no arrays on MySQL and MariaDB: JSON, which stands for them, is in the list above',
      );
    const ddl = `${K} CREATE TABLE notatki (id int PRIMARY KEY, dane ${type});
      INSERT INTO notatki VALUES (1, ${value('ola@sklep.pl')}), (2, ${value('jan@sklep.pl')});`;
    const built = await sql(url, ddl).then(
      () => true,
      (e: unknown) => (e as Error).message,
    );
    // PGlite is built without XML.
    if (type === 'xml' && built !== true) return;
    expect(built).toBe(true);
    // A search index alone is named as well, so there is a second question after the answer.
    const rest = type === 'tsvector' ? ['2'] : [];

    const not = await run(EXPORT, ['3', ...rest]);
    expect([type, 'copy, not hers', not.code, not.stderr.includes('error')]).toEqual([
      type,
      'copy, not hers',
      0,
      false,
    ]);
    expect(copied()).not.toContain('ola@sklep.pl');
    const hers = await run(EXPORT, ['2', ...rest]);
    expect([type, 'copy, hers', hers.code]).toEqual([type, 'copy, hers', 0]);
    expect(copied()).toContain('ola');
    expect(copied()).not.toContain('jan');

    const stays = await run(DELETE, ['']);
    expect([type, 'delete, Enter', stays.code]).toEqual([type, 'delete, Enter', 4]);
    expect(await left()).toEqual([1, 2]);
    await sql(url, "INSERT INTO klienci VALUES (1, 'ola@sklep.pl', '600700800')");
    const gone = await run(DELETE, ['2', ...rest]);
    expect([type, 'delete, hers', gone.code]).toEqual([type, 'delete, hers', 0]);
    expect(await left()).toEqual([2]);
  });

  it.each([
    ['int', '1', '2'],
    ['bigint', '1', '2'],
    ['text', "'1'", "'2'"],
  ])('a number in a column of type %s', async (type, hers, his) => {
    await sql(
      url,
      `${K} CREATE TABLE notatki (id int PRIMARY KEY, dotyczy ${type}); INSERT INTO notatki VALUES (5, ${hers}), (6, ${his});`,
    );
    expect((await run(EXPORT, ['2'])).code).toBe(0);
    expect((await run(DELETE, ['2'])).code).toBe(0);
    expect(await left()).toEqual([6]);
  });
});

describe('every pair of answers, for every type beside a column with her number', () => {
  // Row 1: her number and her address. Row 3: her address alone. Rows 2 and 4 are not hers.
  const yes = '2';
  const PAIRS = ['1', yes, '3'].flatMap((a) => ['1', yes, '3'].map((b) => [a, b] as const));

  it.each(TYPES)(
    '%s',
    async (type, value) => {
      const reset = `DROP TABLE IF EXISTS notatki, klienci; ${K}
        CREATE TABLE notatki (id int PRIMARY KEY, autor_id int, dane ${type});
        INSERT INTO notatki VALUES (1, 1, ${value('ola@sklep.pl')}), (2, 2, ${value('jan@sklep.pl')}), (3, NULL, ${value('ola@sklep.pl')}), (4, NULL, NULL);`;
      const built = await sql(url, reset).then(
        () => true,
        () => false,
      );
      if (type === 'xml' && !built) return;
      const wrong: string[] = [];
      const answers: [name: string, given: string[], number: string, address: string][] = [
        ['1', ['1'], '1', '1'],
        ['2', ['2'], yes, yes],
        ['3', ['3'], '3', '3'],
        ...PAIRS.map(([a, b]): [string, string[], string, string] => [
          `4: ${a}, ${b}`,
          ['4', a, b],
          a,
          b,
        ]),
      ];
      for (const [name, given, number, address] of answers) {
        // One yes decides for the whole row; what nobody knows keeps the request open.
        const first = number === yes || address === yes;
        const third = address === yes;
        const unknown =
          (!first && (number === '1' || address === '1')) || (!third && address === '1');
        const rows = [...(first ? [1] : []), ...(third ? [3] : [])];
        for (const op of ['copy', 'delete'] as const) {
          await sql(url, reset);
          writeFileSync(
            file,
            'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
          );
          const r = await run(op === 'copy' ? EXPORT : DELETE, [...given]);
          const there = op === 'copy' ? copied() : '';
          const still = op === 'copy' ? [] : await left();
          const gone =
            op === 'delete'
              ? [1, 2, 3, 4].filter((id) => !still.includes(id))
              : there === ''
                ? []
                : (JSON.parse(there) as { rows: { id: number }[] }).rows.map((x) => x.id);
          if (r.code !== (unknown ? 4 : 0) || JSON.stringify(gone) !== JSON.stringify(rows))
            wrong.push(
              `${op}, ${name}: exit ${r.code}, rows ${gone.join(' ')} ${r.stderr.slice(0, 120)}`,
            );
        }
      }
      expect(wrong).toEqual([]);
    },
    240_000,
  );
});

describe('one question about one table', () => {
  const TWO = `${K} CREATE TABLE notatki (id int PRIMARY KEY, email text, telefon text, tresc text, dotyczy int);
    INSERT INTO notatki VALUES (1, 'ola@sklep.pl', NULL, NULL, NULL), (2, NULL, '600 700 800', NULL, NULL), (3, NULL, NULL, 'x', 1), (4, 'jan@sklep.pl', NULL, 'y', 2);`;

  // A number that may be hers by chance (`dotyczy`) is no one answer with her address and phone, so each
  // column is its own question since 0.10.0; the outcome is the same.
  it('names every column with its own number of rows, a number that may be chance apart', async () => {
    await sql(url, TWO);
    const r = await run(DELETE, ['2', '2', '2']);
    expect(r.asked).toBe(3);
    for (const line of [
      'notatki: w 1 wierszu jest jej adres e-mail (kolumna email).',
      'notatki: w 1 wierszu jest jej numer telefonu (kolumna telefon).',
      'notatki: w 1 wierszu kolumna dotyczy ma numer tej osoby, ale jej nazwa nie mówi, że chodzi o osobę: to może być numer kogoś lub czegoś innego. Zajrzyj do wiersza, zanim odpowiesz.',
    ])
      expect(r.stdout).toContain(line);
    expect(r.code).toBe(0);
    expect(await left()).toEqual([4]);
  });

  it('can be answered column by column', async () => {
    await sql(url, TWO);
    const r = await run(DELETE, ['4', '2', '3', '3']);
    expect(r.asked).toBe(4);
    expect(r.code).toBe(0);
    expect(await left()).toEqual([2, 3, 4]);
  });

  it('a file beside her e-mail: both in one question', async () => {
    await sql(
      url,
      `${K} CREATE TABLE notatki (id int PRIMARY KEY, od text, zalacznik bytea); INSERT INTO notatki VALUES (1, 'ola@sklep.pl', 'x'), (2, 'jan@sklep.pl', 'y');`,
    );
    const r = await run(DELETE, ['2', '2']);
    // First what was found; then, only about what nobody can look into.
    expect(r.asked).toBe(2);
    expect(await left()).toEqual([2]);
  });
});

it('says what was looked for, and that names and streets were not', async () => {
  await sql(
    url,
    `${K} CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (1, 'zamówiła Ola Kowalska');`,
  );
  const said =
    'Szukano e-maila, telefonu i numerów tej osoby. Imienia, nazwiska ani adresu w tekstach nie szukano.';
  expect((await run(['delete'], [])).stdout).toContain(said);
  expect((await run(EXPORT, [])).stdout).toContain(said);
});

it('says that a short number of hers was not looked for inside a text', async () => {
  await sql(
    url,
    `${K} CREATE TABLE notatki (id int PRIMARY KEY, tresc text); INSERT INTO notatki VALUES (1, 'klient nr 1 dzwonił');`,
  );
  for (const args of [['delete'], EXPORT])
    expect((await run(args, [])).stdout).toContain(
      'a numeru krótszego niż 7 cyfr także wewnątrz dłuższego tekstu',
    );
});
