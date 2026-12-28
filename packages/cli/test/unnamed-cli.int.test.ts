/**
 * The questions of D01 and of the copy in the terminal: what is asked, what one answer saves, and the
 * exit code. A request nobody judged does not end with "można zamknąć", a copy with gaps not with 0.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pg, sql, startHarness, type PgHarness } from '../../core/test/integration/harness.js';
import type { Io } from '../src/index.js';
import { main } from './agreed.js';
import { notCarriedOut } from './carried-out.js';

const dir = mkdtempSync(join(tmpdir(), 'stonekeep-unnamed-'));
const file = join(dir, 'stonekeep.connector.yaml');
const zip = join(dir, 'kopia.zip');
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'anna@example.test'), (2, 'bartek@example.test');`;
beforeEach(async () => {
  url = await harness.newDatabase();
  writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n');
  rmSync(zip, { force: true });
});

/** `answers`: a person at the terminal; `undefined`: a script. */
async function run(args: string[], answers?: string[], rows: 'some' | 'none' = 'some') {
  let stdout = '';
  let stderr = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd: dir,
    env: { STONEKEEP_DATABASE_URL: url, KTO: '1' },
    ...(answers
      ? {
          ask: (q: string) => {
            if (q.startsWith('Zapisać je?')) return Promise.resolve('tak');
            asked.push(q);
            return Promise.resolve(q.includes('Wykonać') ? 'tak' : (answers.shift() ?? ''));
          },
        }
      : {}),
  };
  const code = await main([...args, '--subject-env', 'KTO'], io);
  expect(notCarriedOut(args, code, stdout, rows)).toBeUndefined();
  return { code, stdout, stderr, asked };
}
const DELETE = ['delete', '--apply', '--require-closable'];
const EXPORT = ['export', '-o', 'kopia.zip'];
const yaml = (): string => readFileSync(file, 'utf8');
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

const FORUM = `${USERS}
  CREATE TABLE watki (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), tytul text);
  CREATE TABLE odpowiedzi (id int PRIMARY KEY, watek_id int NOT NULL REFERENCES watki (id), autor text, tresc text);
  INSERT INTO watki VALUES (1, 1, 'w'); INSERT INTO odpowiedzi VALUES (1, 1, 'Bartek', 'odp'), (2, 1, NULL, 'odp');`;
const NOTES = `${USERS}
  CREATE TABLE uwagi (id int PRIMARY KEY, dotyczy int, tresc text); INSERT INTO uwagi VALUES (1, 1, 'x'), (2, 2, 'y');`;

describe('delete', () => {
  it('Enter on a reply signed only with a text: it stays, and the request is not closed', async () => {
    await sql(url, FORUM);
    // Her thread holds replies of others, and her own row holds the thread: the run changes no row.
    const r = await run(DELETE, [], 'none');
    expect(r.stdout).toContain('users: wiersze tej osoby zostają, bo potrzebują ich inne');
    expect(r.stdout).toContain(
      'odpowiedzi: 2 wiersze tej osoby dotyczą też innych osób (autor, tresc). W 1 z nich nic nie mówi, kto je wpisał.',
    );
    expect(r.code).toBe(4);
    expect(await ids('odpowiedzi')).toEqual([1, 2]);
    expect(yaml()).toContain('action: keep');
  });

  it('one answer settles the table for the next person too', async () => {
    await sql(url, FORUM);
    const r = await run(DELETE, ['2']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('UWAGA: ');
    expect(await ids('odpowiedzi')).toEqual([]);
  });

  it('her number in a column with another name: asked, and Enter leaves the request open', async () => {
    await sql(url, NOTES);
    const r = await run(DELETE, []);
    expect(r.stdout).toContain(
      'uwagi: w 1 wierszu kolumna dotyczy ma numer tej osoby, ale jej nazwa nie mówi, że chodzi o osobę: to może być numer kogoś lub czegoś innego. Zajrzyj do wiersza, zanim odpowiesz.',
    );
    expect(r.code).toBe(4);
    expect(await ids('uwagi')).toEqual([1, 2]);
  });

  it('"never a person" is remembered for the column, "hers" links it', async () => {
    await sql(url, NOTES);
    const never = await run(['delete'], ['3']);
    expect(never.code).toBe(0);
    expect(yaml()).toMatch(/notPerson:\n +- column: dotyczy/);
    expect((await run(['delete'], [])).asked).toEqual([]);

    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n');
    const hers = await run(DELETE, ['2']);
    expect(hers.code).toBe(0);
    expect(yaml()).toContain('references: users.id');
    expect(await ids('uwagi')).toEqual([2]);
  });

  it('in a table with a key to her the new link does not take the place of the old owner', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), wystawil int);
       INSERT INTO orders VALUES (1, 1, 2), (2, 2, 1);`,
    );
    // Her order names him too and stays, and it holds her own row: the run changes no row.
    const r = await run(DELETE, ['2', '1', '1', '1'], 'none');
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('users: wiersze tej osoby zostają, bo potrzebują ich inne');
    expect(yaml()).not.toContain('owner: [ wystawil ]');
    expect(await ids('orders')).toEqual([1, 2]);
    expect(r.stdout).toContain('wystawil');
  });

  it('a script gets the lines for the config', async () => {
    await sql(url, NOTES);
    const r = await run(['delete']);
    expect(r.stdout).toContain(
      "kolumna dotyczy nigdy nie wskazuje osoby: tables: { uwagi: { notPerson: [{ column: dotyczy, reason: 'dlaczego' }] } }",
    );
  });
});

describe('export', () => {
  const ORDERS = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), polecony_id int REFERENCES users (id), opis text);
    CREATE TABLE pozycje (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), opis text);
    INSERT INTO orders VALUES (1, 1, 2, 'z polecenia'), (2, 1, NULL, 'zwykle');
    INSERT INTO pozycje VALUES (1, 1, 'kubek z polecenia');`;
  const manifest = () =>
    JSON.parse(strFromU8(unzipSync(readFileSync(zip))['manifest.json'] ?? new Uint8Array())) as {
      complete: boolean;
      leftOut?: unknown;
      missing?: unknown;
    };
  const text = (): string =>
    Object.values(unzipSync(readFileSync(zip)))
      .map((f) => strFromU8(f))
      .join('\n');

  it('a script without an answer: no file, code 5, and lines for both answers', async () => {
    await sql(url, ORDERS);
    const r = await run(EXPORT);
    expect(r.code).toBe(5);
    expect(existsSync(zip)).toBe(false);
    expect(r.stdout).toContain('Zanim powstanie kopia, ktoś musi to rozstrzygnąć.');
    expect(r.stdout).not.toContain('usunięte');
    expect(r.stdout).toContain(
      'Decyduje administrator danych. Program nie udziela porady prawnej.',
    );
    for (const action of ['leave_out', 'keep'])
      expect(r.stdout).toContain(`copyRows: [{ column: polecony_id, action: ${action}`);
  });

  it('Enter is no answer: no file, code 5, nothing saved; the question names what follows', async () => {
    await sql(url, ORDERS);
    const r = await run(EXPORT, []);
    expect(r.code).toBe(5);
    expect(existsSync(zip)).toBe(false);
    expect(yaml()).not.toContain('copyRows');
    expect(r.stdout).toContain('1. Jeszcze nie wiem. Plik nie powstanie.');
    expect(r.stdout).toContain('Pomiń te wiersze i to, co od nich zależy: pozycje: 1 wiersz.');
  });

  it('"leave out" is kept for the next time, and the archive says so', async () => {
    await sql(url, ORDERS);
    const r = await run(EXPORT, ['2']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(
      'Pominięte decyzją administratora: orders, 1 wiersz (polecony_id). Powiedz tej osobie, że część danych pominięto.',
    );
    expect(text()).not.toContain('z polecenia');
    expect(manifest()).toMatchObject({
      complete: true,
      leftOut: [
        { table: 'orders', rows: 1 },
        { table: 'pozycje', rows: 1 },
      ],
    });
    expect((await run(EXPORT, [])).asked).toEqual([]);
  });

  it('"keep" puts them in, with a warning before the file', async () => {
    await sql(url, ORDERS);
    const r = await run(EXPORT, ['3']);
    expect(r.code).toBe(0);
    expect(text()).toContain('z polecenia');
    expect(r.stdout.indexOf('UWAGA: w kopii są też wiersze')).toBeLessThan(
      r.stdout.indexOf('Zapisano kopia.zip'),
    );
  });

  it('a copy with a gap is written and ends with 4, also as a dry run and from a script', async () => {
    await sql(url, NOTES);
    const r = await run(EXPORT);
    expect(r.code).toBe(4);
    expect(r.stdout).toContain('Kopia nie jest pełna');
    expect(manifest()).toMatchObject({
      complete: false,
      missing: [{ table: 'uwagi', rows: 1, columns: ['dotyczy'] }],
    });
    expect((await run(['export', '--dry-run'])).code).toBe(4);
    const judged = await run([...EXPORT, '--place', 'uwagi.dotyczy=not-hers']);
    expect(judged.code).toBe(0);
    const hers = await run([...EXPORT, '--place', 'uwagi.dotyczy=hers']);
    expect(hers.code).toBe(0);
    expect(text()).toContain('"dotyczy": 1');
  });

  it('the questions about a copy do not speak of deleting', async () => {
    await sql(url, NOTES);
    const r = await run(EXPORT, ['2']);
    expect(r.stdout).toContain('To jej dane: dodaj do kopii 1 wiersz.');
    expect(r.stdout).not.toMatch(/: usuń /);
    expect(r.code).toBe(0);
  });
});

describe('rows that hang on hers through a column nobody declared', () => {
  const ITEMS = `${USERS}
    CREATE TABLE zamowienia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), stan text);
    INSERT INTO zamowienia VALUES (10, 1, 'x'), (20, 2, 'x');
    CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int, ile int); INSERT INTO pozycje VALUES (1, 10, 1), (2, 20, 1);`;

  it('Enter: they stay, named with the reason, and the request is open', async () => {
    await sql(url, ITEMS);
    const r = await run(DELETE, []);
    expect(r.stdout).toContain(
      'pozycje: 1 wiersz wskazuje przez zamowienie_id wiersze tej osoby w tabeli zamowienia, które obejmuje plan. Baza nie ma tu klucza obcego: sądzę tak po nazwie kolumny i po równych wartościach (zamowienia.id).',
    );
    expect(r.code).toBe(4);
    expect(await ids('pozycje')).toEqual([1, 2]);
    expect(yaml()).not.toContain('pozycje');
  });

  it('one answer settles the column: with them, or kept and named every time', async () => {
    await sql(url, ITEMS);
    const along = await run(DELETE, ['2']);
    expect(along.code).toBe(0);
    expect(yaml()).toContain('references: zamowienia.id');
    expect(await ids('pozycje')).toEqual([2]);

    url = await harness.newDatabase();
    await sql(url, ITEMS);
    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n');
    await run(['delete'], ['3']);
    expect(yaml()).toContain('keepRows');
    const kept = await run(DELETE, []);
    expect(kept.code).toBe(0);
    expect(kept.stdout).toContain('pozycje (zamowienie_id): 1 wiersz zostaje, choć wskazują');
    expect(await ids('pozycje')).toEqual([1, 2]);
  });

  it('several columns are one question, and each can be answered by itself', async () => {
    await sql(
      url,
      `${ITEMS} CREATE TABLE wysylki (id int PRIMARY KEY, zamowienie_id int); INSERT INTO wysylki VALUES (1, 10);`,
    );
    const r = await run(DELETE, ['4', '2', '3']);
    expect(r.code).toBe(0);
    expect(r.asked.filter((q) => q.startsWith('Numer'))).toHaveLength(3);
    expect(await ids('pozycje')).toEqual([2]);
    expect(await ids('wysylki')).toEqual([1]);
  });

  it('the copy is not complete without an answer; a script gets both lines', async () => {
    await sql(url, ITEMS);
    const script = await run(EXPORT);
    expect(script.code).toBe(4);
    expect(script.stdout).toContain('Kopia nie jest pełna');
    const lines = (await run(['delete'])).stdout;
    expect(lines).toContain(
      "foreignKeys: [{ column: zamowienie_id, references: 'zamowienia.id' }]",
    );
    expect(lines).toContain("keepRows: [{ column: zamowienie_id, reason: 'dlaczego' }]");
    const r = await run(EXPORT, ['2']);
    expect(r.code).toBe(0);
  });
});

describe('the base changes between the plan on the screen and the file', () => {
  it('no file, exit 5, and the table is named', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE uwagi (id int PRIMARY KEY, user_id int REFERENCES users (id), tresc text); INSERT INTO uwagi VALUES (1, 1, 'x');`,
    );
    type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
    const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
    let begins = 0;
    Reflect.set(pg.Client.prototype, 'query', async function (this: pg.Client, ...args: unknown[]) {
      // The plan is rehearsed and made (1, 2), then the same for the file (3, 4).
      if (typeof args[0] === 'string' && args[0].startsWith('BEGIN ISOLATION') && ++begins === 3)
        await plain.call(this, "INSERT INTO uwagi VALUES (2, 1, 'nowa')");
      return plain.apply(this, args);
    });
    try {
      const r = await run(EXPORT);
      expect(begins).toBe(4);
      expect(r.code).toBe(5);
      expect(r.stderr).toContain(
        'Od pokazania planu baza się zmieniła (uwagi). Nie utworzono pliku.',
      );
      expect(existsSync(zip)).toBe(false);
    } finally {
      Reflect.set(pg.Client.prototype, 'query', plain);
    }
    expect((await run(EXPORT)).code).toBe(0);
  });
});

it('a number equal to hers by chance is said in one line, stops no copy and closes the request', async () => {
  await sql(
    url,
    `${USERS} CREATE TABLE currencies (id int PRIMARY KEY, iso text, decimals int, recyclable int); INSERT INTO currencies VALUES (7, 'PLN', 1, 1);`,
  );
  const line =
    'Liczby równe jej numerowi, uznane za przypadek: currencies.decimals, currencies.recyclable.\n';
  const copy = await run(EXPORT);
  expect([copy.code, existsSync(zip)]).toEqual([0, true]);
  expect(copy.stdout).toContain(line);
  const json = await run(['delete', '--json']);
  expect(json.stdout).toContain('"byChance"');
  const done = await run(DELETE, []);
  expect(done.code).toBe(0);
  expect(done.stdout).toContain(line);
  expect(done.asked).toHaveLength(1);
});

describe('a copy of rows in which she is only named', () => {
  const POSTS = `${USERS} CREATE TABLE wpisy (id int PRIMARY KEY, opis text, autor_id int NOT NULL REFERENCES users (id)); INSERT INTO wpisy VALUES (1, 'jej', 1), (2, 'jego', 2);`;

  it('Enter is no answer that completes a copy: exit 4, named, and asked once', async () => {
    await sql(url, POSTS);
    const r = await run(EXPORT, []);
    expect(r.code).toBe(4);
    expect(r.asked).toHaveLength(1);
    expect(r.stdout).toContain(
      'wpisy: 1 wiersz, w którym ta osoba jest tylko wskazana (autor_id). Nie ma go w kopii',
    );
    expect(r.stdout).toContain('Kopia nie jest pełna');
    expect(r.stdout).not.toContain('innych osób');
    // The next run asks again: nobody has answered.
    const later = await run(EXPORT, ['2']);
    expect(later.code).toBe(0);
    expect((await run(EXPORT)).code).toBe(0);
  });

  it('"not hers" and "hers" settle it in one answer', async () => {
    await sql(url, POSTS);
    const not = await run(EXPORT, ['2']);
    expect([not.code, not.asked.length]).toEqual([0, 1]);
    expect(yaml()).toContain('action: leave_out');
    writeFileSync(file, 'version: 1\nconnector: postgres\nsubject: { table: users, key: id }\n');
    const hers = await run(EXPORT, ['3']);
    expect([hers.code, hers.asked.length]).toEqual([0, 1]);
    expect(
      strFromU8(unzipSync(readFileSync(zip))['data/wpisy.json'] ?? new Uint8Array()),
    ).toContain('"jej"');
  });
});
