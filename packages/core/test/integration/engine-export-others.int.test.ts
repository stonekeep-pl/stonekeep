/**
 * The copy for one person (art. 15) holds no rows of somebody else, also where only a column without
 * a foreign key says whose a row is. Every row left out is counted, so a person can look at it.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
const dir = mkdtempSync(join(tmpdir(), 'sk-export-others-'));
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  url = await harness.newDatabase();
});

const engine = (yaml = '', subject = 'users'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${subject}, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
let n = 0;
const copy = async (yaml = '', subject = 'users', who = '1') => {
  const file = join(dir, `copy-${++n}.zip`);
  const r = await engine(yaml, subject).export(who, { outFile: file });
  const text = Object.values(unzipSync(readFileSync(file)))
    .map((f) => strFromU8(f))
    .join('\n');
  return { r, text };
};

const USERS = `CREATE TABLE users (id int PRIMARY KEY, email text);
  INSERT INTO users VALUES (1, 'anna@example.test'), (2, 'bartek@example.test');`;

describe('comments of others under her posts (E04 in an export)', () => {
  const BLOG = (fk: string) => `${USERS}
    CREATE TABLE posts (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), tresc text);
    CREATE TABLE comments (id int PRIMARY KEY, user_id int ${fk}, post_id int NOT NULL REFERENCES posts (id), tresc text);
    CREATE TABLE likes (id int PRIMARY KEY, comment_id int NOT NULL REFERENCES comments (id), opis text);
    INSERT INTO posts VALUES (1, 1, 'post of anna'), (2, 2, 'post of bartek');
    INSERT INTO comments VALUES (1, 2, 1, 'bartek under anna'), (2, 1, 1, 'anna under anna'), (3, 1, 2, 'anna under bartek');
    INSERT INTO likes VALUES (1, 1, 'like of bartek comment'), (2, 2, 'like of anna comment');`;

  it('a column without a foreign key: the comment of another person is not in her copy', async () => {
    await sql(url, BLOG(''));
    const { r, text } = await copy();
    for (const hers of ['post of anna', 'anna under anna', 'like of anna comment'])
      expect(text).toContain(hers);
    for (const other of ['bartek under anna', 'like of bartek comment', 'post of bartek'])
      expect(text).not.toContain(other);
    // The comment of Bartek and the like below it are his: no rows of hers that were left out.
    expect((r.uncovered ?? []).filter((u) => u.reason === 'shared_rows')).toEqual([]);
  });

  it('the dry run counts the same rows as the file', async () => {
    await sql(url, BLOG(''));
    const dry = await engine().export('1', { dryRun: true });
    const { r } = await copy();
    expect(dry.tables).toEqual(r.tables);
    expect(r.tables.find((t) => t.table === 'comments')?.rows).toBe(1);
  });

  it('with a foreign key the key says whose a comment is, under any post', async () => {
    await sql(url, BLOG('REFERENCES users (id)'));
    const { text } = await copy();
    expect(text).not.toContain('bartek under anna');
    expect(text).not.toContain('like of bartek comment');
    for (const hers of ['anna under anna', 'anna under bartek', 'like of anna comment'])
      expect(text).toContain(hers);
  });

  it('an empty column says nothing about another person, nor that it is hers: it is asked', async () => {
    await sql(url, `${BLOG('')} INSERT INTO comments VALUES (4, NULL, 1, 'nobody under anna');`);
    // Until 2db15ad this was a question of the copy about the text (`copyRows`, why `unsigned`). Since a
    // deletion asks about such a row too, both ask the same thing: whose is the row that points at her
    // post and names nobody. Before the answer it is in no copy.
    const dry = await engine().export('1', { dryRun: true });
    expect(dry.decisions).toBeUndefined();
    expect(dry.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'comments',
        columns: ['post_id'],
        rows: 1,
        nobody: { parent: 'posts', columns: ['user_id'] },
      }),
    );
    const said = async (answer?: 'hers' | 'not_hers'): Promise<string> => {
      const file = join(dir, `copy-${++n}.zip`);
      await engine().export('1', {
        outFile: file,
        ...(answer ? { places: [{ table: 'comments', column: 'post_id', answer }] } : {}),
      });
      return Object.values(unzipSync(readFileSync(file)))
        .map((f) => strFromU8(f))
        .join('\n');
    };
    expect(await said()).not.toContain('nobody under anna');
    // The old answer about the text of these rows is named, so that it does not stop deciding in silence.
    const old = await engine(
      'tables: { comments: { copyRows: [{ column: tresc, action: keep, reason: x }] } }\n',
    ).export('1', { dryRun: true });
    expect(old.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'comments',
        nobody: { parent: 'posts', columns: ['user_id'], savedCopy: ['tresc'] },
      }),
    );
    expect(await said('hers')).toContain('nobody under anna');
    expect(await said('not_hers')).not.toContain('nobody under anna');
  });
});

describe('rows that point at another table of people', () => {
  it('an order with a partner of the shop is left out and counted', async () => {
    await sql(
      url,
      `${USERS} CREATE TABLE partnerzy (id int PRIMARY KEY, nazwisko text, email text);
       INSERT INTO partnerzy VALUES (1, 'Nowak', 'p@example.test');
       CREATE TABLE zamowienia (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), partner_id int REFERENCES partnerzy (id), opis text);
       INSERT INTO zamowienia VALUES (1, 1, 1, 'with partner'), (2, 1, NULL, 'only hers');`,
    );
    // A decision of the controller since the copy asks about rows of hers that name somebody else.
    expect((await engine().export('1', { dryRun: true })).decisions).toEqual([
      { kind: 'copy', table: 'zamowienia', column: 'partner_id', rows: 1, why: 'names_other' },
    ]);
    const { r, text } = await copy(
      'tables: { zamowienia: { copyRows: [{ column: partner_id, action: leave_out, reason: x }] } }\n',
    );
    expect(text).toContain('only hers');
    expect(text).not.toContain('with partner');
    expect(text).not.toContain('Nowak');
    expect(r.leftOut).toEqual([{ table: 'zamowienia', rows: 1, columns: ['partner_id'] }]);
  });
});

describe('a config of 0.9.0 (no answers in it) and two kinds of people with the same ids', () => {
  // klienci 1 is Anna; kontrahenci 1 is somebody else with the same number (GHSA-xcqr-f4x9-fp5q).
  const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, imie text);
    CREATE TABLE kontrahenci (id int PRIMARY KEY, email text, nazwisko text);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), adres text);
    CREATE TABLE wiadomosci (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kontrahent_id int REFERENCES kontrahenci (id), tresc text);
    CREATE TABLE notatki (id int PRIMARY KEY, osoba_id int, tresc text);
    INSERT INTO klienci VALUES (1, 'anna@example.test', 'Anna'), (2, 'bartek@example.test', 'Bartek');
    INSERT INTO kontrahenci VALUES (1, 'firma@example.test', 'Kontrahent');
    INSERT INTO zamowienia VALUES (1, 1, 'adres anny'), (2, 2, 'adres bartka');
    INSERT INTO wiadomosci VALUES (1, 1, NULL, 'anna pisze'), (2, 1, 1, 'anna i kontrahent 1'), (3, NULL, 1, 'kontrahent sam');
    INSERT INTO notatki VALUES (1, 1, 'notatka osoby numer 1'), (2, 2, 'notatka osoby numer 2');`;

  it('the copy holds only her rows; shared and unclear rows are left out and named', async () => {
    await sql(url, SHOP);
    expect((await engine('', 'klienci').export('1', { dryRun: true })).decisions).toEqual([
      { kind: 'copy', table: 'wiadomosci', column: 'kontrahent_id', rows: 1, why: 'names_other' },
    ]);
    const { r, text } = await copy(
      'tables: { wiadomosci: { copyRows: [{ column: kontrahent_id, action: leave_out, reason: x }] } }\n',
      'klienci',
    );
    for (const hers of ['adres anny', 'anna pisze']) expect(text).toContain(hers);
    for (const other of [
      'adres bartka',
      'anna i kontrahent 1',
      'kontrahent sam',
      'firma@example.test',
      'notatka osoby numer 1',
      'notatka osoby numer 2',
    ])
      expect(text).not.toContain(other);
    expect(r.leftOut).toEqual([{ table: 'wiadomosci', rows: 1, columns: ['kontrahent_id'] }]);
    expect(r.complete).toBe(false);
    expect(r.uncovered?.map((u) => u.table)).toContain('notatki');
  });

  it('a row that may be hers or only names her is asked about before a file is written', async () => {
    await sql(
      url,
      `${SHOP} ALTER TABLE zamowienia ADD COLUMN obsluguje_id int REFERENCES klienci (id);
       UPDATE zamowienia SET obsluguje_id = 1 WHERE id = 2;`,
    );
    const file = join(dir, 'never.zip');
    await expect(engine('', 'klienci').export('1', { outFile: file })).rejects.toEqual(
      expect.objectContaining({ reason: 'decision_needed' }),
    );
    expect(() => readFileSync(file)).toThrow();
    const dry = await engine('', 'klienci').export('1', { dryRun: true });
    expect(dry.decisions).toContainEqual(
      expect.objectContaining({ kind: 'owner', table: 'zamowienia' }),
    );
  });
});

describe('rows of hers that also name somebody else', () => {
  const ORDERS = `${USERS}
    CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), polecony_id int REFERENCES users (id), opis text);
    CREATE TABLE items (id int PRIMARY KEY, order_id int NOT NULL REFERENCES orders (id), opis text);
    INSERT INTO orders VALUES (1, 1, 2, 'hers, names bartek'), (2, 1, NULL, 'only hers'), (3, 2, 1, 'of bartek');
    INSERT INTO items VALUES (1, 1, 'item one'), (2, 2, 'item two'), (3, 3, 'item of bartek');`;
  const KEEP = 'copyRows: [{ column: polecony_id, action: keep, reason: x }]';
  const OWNER = `tables: { orders: { owner: [user_id], ${KEEP} } }\n`;

  it('they stay in the copy, and the plan and the result name them with the column', async () => {
    await sql(url, ORDERS);
    const { r, text } = await copy(OWNER);
    for (const hers of ['hers, names bartek', 'only hers', 'item one', 'item two'])
      expect(text).toContain(hers);
    expect(text).not.toContain('of bartek');
    const named = [
      { table: 'items', rows: 1, columns: ['order_id'] },
      { table: 'orders', rows: 1, columns: ['polecony_id'] },
    ];
    expect(r.alsoOthers).toEqual(named);
    expect((await engine(OWNER).export('1', { dryRun: true })).alsoOthers).toEqual(named);
  });

  it('a decision about deleting such rows does not silence it', async () => {
    await sql(url, ORDERS);
    const { r } = await copy(
      `tables: { orders: { owner: [user_id], ${KEEP}, sharedRows: { action: delete, reason: 'x' } } }\n`,
    );
    const open = await engine(
      "tables: { orders: { owner: [user_id], sharedRows: { action: delete, reason: 'x' } } }\n",
    ).export('1', { dryRun: true });
    expect(open.decisions?.map((d) => d.kind)).toEqual(['copy']);
    expect(r.alsoOthers?.map((a) => a.table)).toEqual(['items', 'orders']);
  });

  it('nothing is said when no row names anybody else', async () => {
    await sql(url, `${ORDERS} UPDATE orders SET polecony_id = NULL;`);
    expect((await copy(OWNER)).r).not.toHaveProperty('alsoOthers');
  });
});

describe('rows that may be hers and are not in the copy are named (generator F01)', () => {
  it('an empty column of the person below her row', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), opis text);
       CREATE TABLE parcels (id int PRIMARY KEY, user_id int REFERENCES users (id), order_id int NOT NULL REFERENCES orders (id), opis text);
       CREATE TABLE marks (id int PRIMARY KEY, parcel_id int NOT NULL REFERENCES parcels (id), opis text);
       INSERT INTO orders VALUES (1, 1, 'order of anna'), (2, 2, 'order of bartek');
       INSERT INTO parcels VALUES (1, 1, 1, 'of anna'), (2, NULL, 1, 'of nobody'), (3, NULL, 2, 'other order'), (4, 2, 1, 'of bartek');
       INSERT INTO marks VALUES (1, 2, 'below nobody'), (2, 4, 'below bartek');`,
    );
    expect((await engine().export('1', { dryRun: true })).decisions).toEqual([
      expect.objectContaining({ table: 'parcels', column: 'user_id', rows: 1, why: 'nobody' }),
    ]);
    const { r, text } = await copy(
      'tables: { parcels: { copyRows: [{ column: user_id, action: leave_out, reason: x }] } }\n',
    );
    expect(text).not.toContain('of nobody');
    // With the mark below it; the mark below the parcel of Bartek is nobody's business here.
    expect(r.leftOut).toEqual([
      { table: 'marks', rows: 1, columns: [] },
      { table: 'parcels', rows: 1, columns: ['user_id'] },
    ]);
  });

  it('a column without a foreign key beside a key that does not say whose the row is', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, klient_id int NOT NULL, updated_by int REFERENCES users (id), opis text);
       INSERT INTO orders VALUES (1, 1, NULL, 'of anna'), (2, 2, NULL, 'of bartek');`,
    );
    const { r } = await copy();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'orders', reason: 'looks_linked', rows: 1 }),
    );
  });

  it('somebody who has no such row is told nothing about it', async () => {
    await sql(
      url,
      `${USERS}
       CREATE TABLE orders (id int PRIMARY KEY, user_id int NOT NULL REFERENCES users (id), opis text);
       CREATE TABLE parcels (id int PRIMARY KEY, user_id int REFERENCES users (id), order_id int NOT NULL REFERENCES orders (id), opis text);
       INSERT INTO orders VALUES (1, 1, 'order of anna'), (2, 2, 'order of bartek');
       INSERT INTO parcels VALUES (1, 1, 1, 'of anna'), (3, NULL, 2, 'other order'), (4, 2, 1, 'of bartek');`,
    );
    expect((await copy()).r).not.toHaveProperty('uncovered');
  });
});
