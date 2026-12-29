/**
 * The program does what its sentence says. Her thread was called hers, and below it stood a post with her phone that
 * the same plan called a row of somebody else: "tych wierszy nie usuwam". It was deleted all the same, also after the
 * offered answer `leave`, and the report said that it had stayed.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import { main } from './agreed.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-below-'));
let harness: PgHarness;
let url: string;
let seq = 0;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    'version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n',
  );
});
async function run(...argv: string[]) {
  let out = '';
  const code = await main(argv, {
    stdout: (t) => (out += t),
    stderr: (t) => (out += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url },
  });
  return { code, out };
}
/** The plan, that plan carried out, and the state of the request by its report. */
async function whole(...places: string[]) {
  const args = ['delete', '--subject', '1', ...places.flatMap((p) => ['--place', p])];
  const plan = await run(...args);
  const [code = 'none'] = /plan1-[\w-]+/.exec(plan.out) ?? [];
  const report = `raport-${++seq}.json`;
  const done = await run(...args, '--apply', '--plan', code, '-o', join(dir, report));
  return { plan, done, status: await run('request-status', report) };
}
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r['id']);
/** Thread 1 has a post without a word about her, thread 2 the post with her phone and a file below it. */
const THREADS = (rule: string): string =>
  `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(80), telefon varchar(40)); INSERT INTO klienci VALUES (1, 'anna@example.test', '600 100 200'), (2, 'jan@example.test', NULL);
   CREATE TABLE watki (id int PRIMARY KEY, email varchar(80)); INSERT INTO watki VALUES (1, 'anna@example.test'), (2, 'anna@example.test');
   CREATE TABLE wpisy (id int PRIMARY KEY, watek_id int NOT NULL, telefon varchar(40), FOREIGN KEY (watek_id) REFERENCES watki (id)${rule}); INSERT INTO wpisy VALUES (1, 1, NULL), (2, 2, '600 100 200');
   CREATE TABLE pliki (id int PRIMARY KEY, wpis_id int NOT NULL, nazwa varchar(40), FOREIGN KEY (wpis_id) REFERENCES wpisy (id)${rule}); INSERT INTO pliki VALUES (1, 1, 'a'), (2, 2, 'b');`;
const rows = async (): Promise<unknown[][]> => [
  await ids('watki'),
  await ids('wpisy'),
  await ids('pliki'),
];

describe.each(['', ' ON DELETE CASCADE'])('a post below her thread%s', (rule) => {
  beforeEach(async () => {
    await sql(url, THREADS(rule));
  });

  it('the question says before any answer what goes with the thread and what stays', async () => {
    const { plan } = await whole();
    expect(plan.out).toMatch(
      /watki: .*Od nich zależą 2 wiersze w innych tabelach \(pliki: 1 wiersz, wpisy: 1 wiersz\)/,
    );
    expect(plan.out).toMatch(
      /one zostają, cokolwiek odpowiesz, a z nimi wiersze, na które wskazują/,
    );
    expect(plan.out).toMatch(/wpisy: 1 wiersz należy do innych osób.*Tych wierszy nie usuwam/);
    expect(await rows()).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
  });

  it.each([
    ['no answer about the post', ['watki.email=hers']],
    ['the offered `leave`', ['watki.email=hers', 'wpisy.telefon=leave']],
    ['hers about both', ['watki.email=hers', 'wpisy.telefon=hers']],
    ['not hers about the post', ['watki.email=hers', 'wpisy.telefon=not-hers']],
  ])('%s: the post stays with its file, and so does the thread it needs', async (name, places) => {
    const { plan, done, status } = await whole(...places);
    expect(await rows()).toEqual([[2], [2], [2]]);
    for (const { out } of [plan, done]) {
      for (const table of ['watki', 'wpisy', 'pliki'])
        expect(out).toMatch(new RegExp(`usuń +${table} +1 wiersz`));
      expect(out).not.toMatch(/usuń +(?:watki|wpisy|pliki) +2/);
      // The thread that stays is named, with the reason, and no answer is offered that would change nothing.
      expect(out).not.toContain('--place "watki.email=hers"');
      expect(out).toMatch(/watki(?: \(email\))?: 1 wiersz bez zmian mimo odpowiedzi „to jej dane”/);
    }
    expect(done.out).toContain('Wniosku nie można jeszcze zamknąć');
    expect(status.code).toBe(4);
    expect(status.out).toMatch(/watki +wynik nieznany +1/);
    // Both are named as left: the post as an open place, or as the place somebody decided to leave.
    expect(status.out).toMatch(
      name.includes('leave')
        ? /zostały w cudzym zapisie, bo tak ktoś odpowiedział: wpisy \(telefon\): 1 wiersz/
        : /wpisy +wynik nieznany +1/,
    );
  });
});

it('where the only post stays, no line of the plan deletes anything of the two tables', async () => {
  await sql(
    url,
    `${THREADS('')} DELETE FROM pliki WHERE id = 1; DELETE FROM wpisy WHERE id = 1; DELETE FROM watki WHERE id = 1;`,
  );
  const { plan, done } = await whole('watki.email=hers', 'wpisy.telefon=leave');
  expect([plan.code, done.code]).toEqual([0, 0]);
  for (const { out } of [plan, done]) expect(out).not.toMatch(/usuń +(?:watki|wpisy|pliki)/);
  expect(await ids('klienci')).toEqual([2]);
  expect(await rows()).toEqual([[2], [2], [2]]);
});

/** Writes the config with these tables in it. */
const config = (tables: string): void =>
  writeFileSync(
    join(dir, 'stonekeep.connector.yaml'),
    `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\ntables: { ${tables} }\n`,
  );
const times = (out: string, what: RegExp): number => [...out.matchAll(what)].length;

describe.each(['', ' ON DELETE CASCADE'])(
  'a row that stays keeps what hangs below it%s',
  (rule) => {
    /** Thread 2: post 2 with the address of somebody else, post 3 without one. Every post has a file with a note. */
    const FOREIGN = (more = '', values = ['', '', '', '']): string =>
      `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(80), telefon varchar(40)); INSERT INTO klienci VALUES (1, 'anna@example.test', '600 100 200'), (2, 'jan@example.test', NULL);
     CREATE TABLE watki (id int PRIMARY KEY, email varchar(80)); INSERT INTO watki VALUES (1, 'anna@example.test'), (2, 'anna@example.test');
     CREATE TABLE wpisy (id int PRIMARY KEY, watek_id int NOT NULL, kontakt varchar(80), FOREIGN KEY (watek_id) REFERENCES watki (id)${rule}); INSERT INTO wpisy VALUES (1, 1, NULL), (2, 2, 'obcy@example.test'), (3, 2, NULL);
     CREATE TABLE pliki (id int PRIMARY KEY, wpis_id int NOT NULL, nazwa varchar(40)${more}, FOREIGN KEY (wpis_id) REFERENCES wpisy (id)${rule}); INSERT INTO pliki VALUES (1, 1, 'a'${values[0] ?? ''}), (2, 2, 'b'${values[1] ?? ''}), (3, 2, 'c'${values[2] ?? ''}), (4, 3, 'd'${values[3] ?? ''});
     CREATE TABLE uwagi (id int PRIMARY KEY, plik_id int NOT NULL, FOREIGN KEY (plik_id) REFERENCES pliki (id)${rule}); INSERT INTO uwagi VALUES (1, 1), (2, 2), (3, 3), (4, 4);`;

    it('the address of somebody else in a post: its files and their notes stay, and the rest of that thread', async () => {
      await sql(url, FOREIGN());
      const { plan, done, status } = await whole('watki.email=hers');
      expect([await rows(), await ids('uwagi')]).toEqual([
        [[2], [2, 3], [2, 3, 4]],
        [2, 3, 4],
      ]);
      for (const { out } of [plan, done]) {
        for (const table of ['watki', 'wpisy', 'pliki', 'uwagi'])
          expect(out).toMatch(new RegExp(`usuń +${table} +1 wiersz\\n`));
        expect(out).toMatch(/wpisy: może cudze: 1 z 3 wierszy zawiera też cudzy adres/);
        expect(times(out, /watki(?: \(email\))?: 1 wiersz bez zmian mimo odpowiedzi/g)).toBe(1);
        expect(out).not.toContain('--place "watki.email=hers"');
      }
      expect(status.code).toBe(4);
    });

    it('a file with a key to her below it goes, once somebody decided so, and nothing else of the post', async () => {
      // Files 1 and 2 are hers by their own key; 3 and 4 name nobody.
      await sql(
        url,
        FOREIGN(', klient_id int, FOREIGN KEY (klient_id) REFERENCES klienci (id)', [
          ', 1',
          ', 1',
          ', NULL',
          ', NULL',
        ]),
      );
      const asked = await run('delete', '--subject', '1', '--place', 'watki.email=hers');
      expect(times(asked.out, /pliki: 2 wiersze tej osoby dotyczą też innych osób/g)).toBe(1);
      config("pliki: { sharedRows: { action: delete, reason: 'jej pliki' } }");
      const { plan } = await whole('watki.email=hers');
      expect(plan.out).toMatch(/usuń +pliki +2 wiersze/);
      expect(plan.out).not.toMatch(/też innych osób \(wpis_id\)/);
      expect([await rows(), await ids('uwagi')]).toEqual([
        [[2], [2, 3], [3, 4]],
        [3, 4],
      ]);
    });

    it('a file with the address of somebody else: the post above it is named as well', async () => {
      await sql(
        url,
        `${FOREIGN()} UPDATE wpisy SET kontakt = NULL; UPDATE pliki SET nazwa = 'obcy@example.test' WHERE id = 2;`,
      );
      const { plan } = await whole('watki.email=hers');
      expect([await rows(), await ids('uwagi')]).toEqual([
        [[2], [2, 3], [2, 3, 4]],
        [2, 3, 4],
      ]);
      expect(plan.out).toMatch(/wpisy: 1 wiersz bez zmian mimo odpowiedzi/);
      expect(plan.out).toMatch(/pliki: może cudze: 1 z 4/);
    });

    it('an answer below a post that somebody left stays with it, though it hangs below her other thread too', async () => {
      await sql(
        url,
        `${FOREIGN()} ALTER TABLE wpisy ADD COLUMN na_wpis_id int REFERENCES wpisy (id); UPDATE wpisy SET na_wpis_id = 2 WHERE id = 1; UPDATE wpisy SET kontakt = '600 100 200' WHERE id = 2;`,
      );
      const { status } = await whole('watki.email=hers', 'wpisy.kontakt=leave');
      expect([await rows(), await ids('uwagi')]).toEqual([
        [
          [1, 2],
          [1, 2, 3],
          [1, 2, 3, 4],
        ],
        [1, 2, 3, 4],
      ]);
      expect(status.out).toMatch(/watki +wynik nieznany +2/);
    });
  },
);

describe('a kept order and its lines, as ever', () => {
  const ORDERS = `CREATE TABLE klienci (id int PRIMARY KEY, email varchar(80)); INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, opiekun_id int, uwagi varchar(80)FK); INSERT INTO zamowienia VALUES (1, 1, NULL, NULL), (2, 1, 2, NULL), (3, 1, NULL, 'dla jan@example.test');
    CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL, nazwa varchar(40), FOREIGN KEY (zamowienie_id) REFERENCES zamowienia (id)); INSERT INTO pozycje VALUES (1, 1, 'a'), (2, 2, 'b'), (3, 3, 'c');
    CREATE TABLE rabaty (id int PRIMARY KEY, pozycja_id int NOT NULL, FOREIGN KEY (pozycja_id) REFERENCES pozycje (id)); INSERT INTO rabaty VALUES (1, 1), (2, 2), (3, 3);`;
  const KEYS =
    ', FOREIGN KEY (klient_id) REFERENCES klienci (id), FOREIGN KEY (opiekun_id) REFERENCES klienci (id)';
  const left = async () => [
    await sql(url, 'SELECT id, klient_id FROM zamowienia ORDER BY id'),
    await ids('pozycje'),
    await ids('rabaty'),
  ];

  it.each([
    ['kept by a rule', KEYS, "zamowienia: { retain: { reason: 'x' } }", [1, 2, 3]],
    [
      'kept because it names somebody else',
      KEYS,
      "zamowienia: { owner: klient_id, sharedRows: { action: keep, reason: 'x' } }",
      [2],
    ],
    [
      'her key only in the config',
      '',
      "zamowienia: { owner: klient_id, foreignKeys: [{ column: klient_id, references: klienci.id }], sharedRows: { action: delete, reason: 'x' } }",
      [2, 3],
    ],
  ] as const)('%s: only her number goes out of it', async (_, keys, tables, stay) => {
    await sql(url, ORDERS.replace('FK', keys));
    config(tables);
    await whole();
    expect(await left()).toEqual([stay.map((id) => ({ id, klient_id: null })), stay, stay]);
  });
});
