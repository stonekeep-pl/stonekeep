/**
 * Whose row is it, where a number alone does not say. Found by the cloud on 569539a in 1814 random shops:
 * a number two customers share deleted the order of the other one, his order below her category was offered
 * for deletion as hers, a question did not say that it empties a column in his rows, and her number written
 * another way was found by nobody.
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
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
const dir = mkdtempSync(join(tmpdir(), 'stonekeep-whose-'));
let harness: PgHarness;
let url: string;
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

type Places = NonNullable<DeleteOptions['places']>;
const engine = (yaml = ''): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (who: string, places: Places = [], yaml = ''): Promise<DeleteResult> =>
  engine(yaml).delete(who, 'delete', { dryRun: true, places });
const remove = (who: string, places: Places = [], yaml = ''): Promise<DeleteResult | Error> =>
  engine(yaml)
    .delete(who, 'delete', { dryRun: false, places })
    .catch((error: unknown) => error as Error);
/** The rows of the copy, as the file holds them. */
const copied = async (who: string, places: Places = [], yaml = ''): Promise<string> => {
  const file = join(dir, `k${Date.now()}.zip`);
  const failed = await engine(yaml)
    .export(who, { outFile: file, places, unsure: ['zamowienia'] })
    .then(() => undefined)
    .catch((error: unknown) => error as Error);
  if (failed) return `NO FILE: ${failed.message}`;
  try {
    return Object.entries(unzipSync(readFileSync(file)))
      .filter(([name]) => name.startsWith('data/'))
      .map(([, f]) => strFromU8(f))
      .join('\n');
  } catch {
    return '';
  }
};
const ids = async (table: string): Promise<number[]> =>
  (await sql<{ id: number }>(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);
const hers = (table: string, column: string): Places => [{ table, column, answer: 'hers' }];
const open = (r: DeleteResult, table: string) =>
  (r.uncovered ?? []).filter((u) => u.table === table);

const TWO = `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1,'ola@sklep.test'),(2,'jan@sklep.test');`;

describe('a number that two customers have', () => {
  const SHOPS = `CREATE TABLE klienci (id int PRIMARY KEY, sklep_id int, nr int, email text, UNIQUE (sklep_id, nr));
    INSERT INTO klienci VALUES (7,1,5,'ola@sklep.test'),(8,2,5,'jan@sklep.test');`;
  /** Every step on a shop of its own: a deletion takes the person with it. */
  const shop = async (rest: string): Promise<void> => {
    url = await harness.newDatabase();
    await sql(url, `${SHOPS} ${rest}`);
  };

  it('is hers only together with the rest of the unique key', async () => {
    const ORDERS = `CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, sklep_id int, klient_nr int);
      INSERT INTO zamowienia VALUES (1,'jej zamowienie',1,5),(2,'jego zamowienie',2,5),(3,'bez sklepu',NULL,5);`;
    await shop(ORDERS);
    const asked = open(await plan('7'), 'zamowienia');
    // Her order by the whole key, and one that no shop is written in: nobody can say whose.
    expect(asked).toContainEqual(expect.objectContaining({ columns: ['klient_nr'], rows: 1 }));
    expect(asked).toContainEqual(
      expect.objectContaining({ columns: ['klient_nr'], rows: 1, sharedKey: true }),
    );
    // The names of the columns are a guess: without a yes of a person no row is hers.
    expect(await copied('7')).not.toContain('zamowienie');
    await remove('7');
    expect(await ids('zamowienia')).toEqual([1, 2, 3]);

    await shop(ORDERS);
    const text = await copied('7', hers('zamowienia', 'klient_nr'));
    expect(text).toContain('jej zamowienie');
    expect(text).not.toContain('jego zamowienie');
    expect(text).not.toContain('bez sklepu');
    // The row without a shop is still named: the case cannot close over it.
    expect(open(await plan('7', hers('zamowienia', 'klient_nr')), 'zamowienia')).toContainEqual(
      expect.objectContaining({ sharedKey: true, rows: 1 }),
    );
    await remove('7', hers('zamowienia', 'klient_nr'));
    expect(await ids('zamowienia')).toEqual([2, 3]);
  });

  it('is nobody\'s where the table has no column for the rest of the key: asked, and never "hers"', async () => {
    const ORDERS = `CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, klient_nr int);
      INSERT INTO zamowienia VALUES (1,'jej zamowienie',5),(2,'jego zamowienie',5);`;
    await shop(ORDERS);
    for (const places of [[], hers('zamowienia', 'klient_nr')]) {
      const r = await plan('7', places);
      expect(open(r, 'zamowienia')).toEqual([
        expect.objectContaining({ columns: ['klient_nr'], rows: 2, sharedKey: true }),
      ]);
      expect(r.steps.filter((s) => s.table === 'zamowienia' && s.rows > 0)).toEqual([]);
    }
    expect(await copied('7', hers('zamowienia', 'klient_nr'))).not.toContain('zamowienie');
    // A person who looked at them may say that none is hers.
    const said = await plan('7', [
      { table: 'zamowienia', column: 'klient_nr', answer: 'not_hers', shared: true },
    ]);
    expect(open(said, 'zamowienia')).toEqual([]);
    expect(said.judged).toContainEqual(
      expect.objectContaining({ table: 'zamowienia', columns: ['klient_nr'], rows: 2 }),
    );
    await remove('7', hers('zamowienia', 'klient_nr'));
    expect(await ids('zamowienia')).toEqual([1, 2]);
  });

  it('a declared key of two columns with other names: her order alone is copied, a deletion is refused by name', async () => {
    await shop(
      `CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, punkt int, klient_nr int, FOREIGN KEY (punkt, klient_nr) REFERENCES klienci (sklep_id, nr));
       INSERT INTO zamowienia VALUES (1,'jej zamowienie',1,5),(2,'jego zamowienie',2,5);`,
    );
    const r = await plan('7');
    expect(open(r, 'zamowienia')).toEqual([]);
    expect(r.decisions ?? []).toEqual([]);
    const text = await copied('7');
    expect(text).toContain('jej zamowienie');
    expect(text).not.toContain('jego zamowienie');
    const done = await remove('7');
    // A key of two columns into the table of people is one of the databases a deletion does not support yet
    // (engine.md, "Which databases"): it is refused by name, and nothing is changed.
    expect(done instanceof Error ? done.message : '').toContain(
      'not supported for a deletion: zamowienia',
    );
    expect(await ids('zamowienia')).toEqual([1, 2]);
  });

  it('his row with the same number below a row of hers, over a declared key, is never in the plan', async () => {
    const CATEGORY = `CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',7);`;
    const DELETE = 'tables: { kategorie: { sharedRows: { action: delete, reason: x } } }\n';
    const HIS = [{ opis: 'jego zamowienie', klient_nr: 5 }];
    const his = (): Promise<unknown> =>
      sql(url, 'SELECT opis, klient_nr FROM zamowienia WHERE id = 2');
    const taken = (r: DeleteResult): number =>
      r.steps
        .filter((s) => s.table === 'zamowienia' && s.action === 'delete')
        .reduce((n, s) => n + s.rows, 0);

    // With the rest of the key in the row: her order is hers by the whole key and goes with her category;
    // his order (shop 2) is his, whatever is answered.
    const WITH = `${CATEGORY} CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, sklep_id int, klient_nr int, kategoria_id int REFERENCES kategorie (id));
      INSERT INTO zamowienia VALUES (1,'jej zamowienie',1,5,1),(2,'jego zamowienie',2,5,1);`;
    await shop(WITH);
    const one = await plan('7', [], DELETE);
    expect(taken(one)).toBe(1);
    expect((one.decisions ?? []).filter((d) => d.table === 'zamowienia')).toEqual([]);
    for (const places of [[], hers('zamowienia', 'klient_nr')])
      expect(await copied('7', places, DELETE)).not.toContain('jego zamowienie');
    await remove('7', hers('zamowienia', 'klient_nr'), DELETE);
    expect(await ids('zamowienia')).toEqual([2]);
    expect(await his()).toEqual(HIS);

    // Without it nobody can say whose either order is: none is in the plan, both are named, none goes.
    const WITHOUT = `${CATEGORY} CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, klient_nr int, kategoria_id int REFERENCES kategorie (id));
      INSERT INTO zamowienia VALUES (1,'jej zamowienie',5,1),(2,'jego zamowienie',5,1);`;
    await shop(WITHOUT);
    for (const places of [[], hers('zamowienia', 'klient_nr')]) {
      const none = await plan('7', places, DELETE);
      expect(taken(none)).toBe(0);
      expect((none.decisions ?? []).filter((d) => d.table === 'zamowienia')).toEqual([]);
      expect(open(none, 'zamowienia')).toContainEqual(
        expect.objectContaining({ sharedKey: true, rows: 2 }),
      );
      expect(await copied('7', places, DELETE)).not.toContain('zamowienie');
    }
    await remove('7', hers('zamowienia', 'klient_nr'), DELETE);
    expect(await ids('zamowienia')).toEqual([1, 2]);
    expect(await his()).toEqual(HIS);
  });

  it('a number only she has stays her number', async () => {
    await shop(
      `INSERT INTO klienci VALUES (9,2,6,'ewa@sklep.test');
       CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, klient_nr int);
       INSERT INTO zamowienia VALUES (1,'zamowienie ewy',6),(2,'jego zamowienie',5);`,
    );
    const asked = open(await plan('9'), 'zamowienia');
    expect(asked).toEqual([expect.objectContaining({ columns: ['klient_nr'], rows: 1 })]);
    expect(asked[0]?.sharedKey).toBeUndefined();
    await remove('9', hers('zamowienia', 'klient_nr'));
    expect(await ids('zamowienia')).toEqual([2]);
  });
});

describe('his order below her category', () => {
  const CATEGORY = (key: string, orders: string): string =>
    `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id)); INSERT INTO kategorie VALUES (1,'kat0',1);
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int ${key}, kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES ${orders};`;
  const DELETE = (table: string): string =>
    `tables: { ${table}: { sharedRows: { action: delete, reason: x } } }\n`;

  it('his own clear key without a foreign key makes it his: never offered for deletion as hers', async () => {
    await sql(url, CATEGORY('', '(10,2,1)'));
    const r = await plan('1');
    expect((r.decisions ?? []).filter((d) => d.table === 'zamowienia')).toEqual([]);
    expect(r.steps.filter((s) => s.table === 'zamowienia' && s.rows > 0)).toEqual([]);
    // Whatever was answered about the category, or written about orders before.
    for (const yaml of [
      DELETE('kategorie'),
      'tables: { kategorie: { sharedRows: { action: delete, reason: x } }, zamowienia: { sharedRows: { action: delete, reason: x } } }\n',
    ]) {
      await remove('1', [], yaml);
      expect(await sql(url, 'SELECT id, klient_id FROM zamowienia')).toEqual([
        { id: 10, klient_id: 2 },
      ]);
    }
    expect(await copied('1')).not.toContain('"id":10');
  });

  it.each([
    ['declared', 'REFERENCES klienci (id)'],
    ['not declared', ''],
  ])(
    'the question about her category says in how many rows of others a column is emptied (key %s)',
    async (_, key) => {
      await sql(url, CATEGORY(key, '(10,2,1),(11,2,1),(12,2,1),(13,1,1)'));
      const r = await plan('1');
      expect(r.decisions).toContainEqual(
        expect.objectContaining({
          kind: 'shared',
          table: 'kategorie',
          rows: 1,
          loses: [{ table: 'zamowienia', columns: ['kategoria_id'], rows: 3, value: 'empty' }],
        }),
      );
      await remove('1', [], DELETE('kategorie'));
      expect(
        await sql(url, 'SELECT id, klient_id, kategoria_id FROM zamowienia ORDER BY id'),
      ).toEqual([10, 11, 12].map((id) => ({ id, klient_id: 2, kategoria_id: null })));
    },
  );

  it('a guest, a customer who is gone and an empty key are nobody: such an order is asked about as before', async () => {
    await sql(url, CATEGORY('', '(10,0,1),(11,-1,1),(12,99,1),(13,NULL,1),(14,2,1)'));
    const r = await plan('1');
    // Order 14 is his. The others have nobody behind them, so they are not left out in silence.
    const named = [...(r.decisions ?? []), ...(r.uncovered ?? [])].filter(
      (x) => x.table === 'zamowienia',
    );
    expect(named.length).toBeGreaterThan(0);
    expect(JSON.stringify(named)).not.toContain('"rows":5');
    await remove('1', [], DELETE('kategorie'));
    expect(await ids('zamowienia')).toContain(14);
  });
});

describe('his comment under her post, by what the key of the comment does when the post goes', () => {
  const BLOG = (rule: string): string =>
    `${TWO} CREATE TABLE posty (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), tresc text);
     CREATE TABLE komentarze (id int PRIMARY KEY, klient_id int, post_id int ${rule}, tresc text);
     INSERT INTO posty VALUES (1,1,'jej post'),(2,2,'jego post');
     INSERT INTO komentarze VALUES (1,2,1,'jego komentarz'),(2,1,1,'jej komentarz');`;
  const DELETE = 'tables: { posty: { sharedRows: { action: delete, reason: x } } }\n';
  const his = (): Promise<unknown> =>
    sql(url, 'SELECT klient_id, tresc FROM komentarze WHERE id = 1');
  const HIS = [{ klient_id: 2, tresc: 'jego komentarz' }];
  /** The post is asked about or named as a row that stays: never silence. */
  const named = (r: DeleteResult): unknown[] => [
    ...(r.decisions ?? []).filter((d) => d.table === 'posty'),
    ...(r.uncovered ?? []).filter((u) => u.table === 'posty'),
    ...(r.sideEffects ?? []).filter((u) => u.table === 'posty' && u.cause === 'still_needed'),
  ];

  it.each([
    ['may be empty', 'REFERENCES posty (id)'],
    ['SET NULL', 'REFERENCES posty (id) ON DELETE SET NULL'],
    ['SET DEFAULT', 'REFERENCES posty (id) ON DELETE SET DEFAULT'],
    ['CASCADE, may be empty', 'REFERENCES posty (id) ON DELETE CASCADE'],
  ])(
    '%s: asked with the number of his rows; "delete" empties the link and his comment stays',
    async (_, rule) => {
      await sql(url, BLOG(rule));
      const r = await plan('1');
      expect(r.decisions).toContainEqual(
        expect.objectContaining({
          kind: 'shared',
          table: 'posty',
          rows: 1,
          loses: [{ table: 'komentarze', columns: ['post_id'], rows: 1, value: 'empty' }],
        }),
      );
      expect((r.decisions ?? []).filter((d) => d.table === 'komentarze')).toEqual([]);
      // Without an answer nothing of his changes and her post stays.
      const stop = await remove('1');
      expect(stop instanceof Error ? stop.message : '').toContain('A person has to decide first');
      expect(await sql(url, 'SELECT post_id FROM komentarze WHERE id = 1')).toEqual([
        { post_id: 1 },
      ]);
      expect(await ids('posty')).toEqual([1, 2]);
      expect(await remove('1', [], DELETE)).not.toBeInstanceOf(Error);
      expect(await his()).toEqual(HIS);
      expect(await sql(url, 'SELECT post_id FROM komentarze WHERE id = 1')).toEqual([
        { post_id: null },
      ]);
      expect(await ids('posty')).toEqual([2]);
      expect(await ids('komentarze')).toEqual([1]);
    },
  );

  it.each([
    ['NOT NULL', 'NOT NULL REFERENCES posty (id)'],
    ['NOT NULL and CASCADE', 'NOT NULL REFERENCES posty (id) ON DELETE CASCADE'],
    ['NOT NULL and SET DEFAULT', 'NOT NULL DEFAULT 2 REFERENCES posty (id) ON DELETE SET DEFAULT'],
  ])(
    '%s: her post stays and is named, his comment is never taken, the database refuses nothing',
    async (_, rule) => {
      await sql(url, BLOG(rule));
      for (const yaml of ['', DELETE]) {
        const r = await plan('1', [], yaml);
        expect(named(r).length).toBeGreaterThan(0);
        expect(r.steps.filter((s) => s.table === 'komentarze' && s.rows > 1)).toEqual([]);
        const done = await remove('1', [], yaml);
        if (done instanceof Error) expect(done.message).not.toMatch(/violates|constraint|23\d{3}/);
        expect(await his()).toEqual(HIS);
        expect(await sql(url, 'SELECT post_id FROM komentarze WHERE id = 1')).toEqual([
          { post_id: 1 },
        ]);
        expect(await ids('posty')).toEqual([1, 2]);
      }
      // What a shop does then: her data in the post are cleared in place.
      const cleared = await engine().delete('1', 'anonymize', { dryRun: true });
      expect(cleared.steps.some((s) => s.table === 'klienci' && s.rows > 0)).toBe(true);
      // And the question said before the answer that this row cannot go.
      expect((await plan('1')).decisions).toContainEqual(
        expect.objectContaining({
          kind: 'shared',
          table: 'posty',
          held: { rows: 1, by: ['komentarze.post_id'] },
        }),
      );
    },
  );
});

describe('her number written another way', () => {
  const ORDERS = (rows: string): string =>
    `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (7,'ola@sklep.test'),(2,'jan@sklep.test');
     CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id text, opis text); INSERT INTO zamowienia VALUES ${rows};`;

  it('007, 7.0 and +7 for 7 are found, counted and asked about; 70 and 17 are not', async () => {
    await sql(
      url,
      ORDERS(
        `(10,'007','a'),(11,'7.0','b'),(12,' +7 ','c'),(13,'2','d'),(14,'70','e'),(15,'17','f'),(16,'7.5','g')`,
      ),
    );
    const r = await plan('7');
    expect(open(r, 'zamowienia')).toEqual([
      expect.objectContaining({ columns: ['klient_id'], rows: 3, written: 3 }),
    ]);
    await remove('7', hers('zamowienia', 'klient_id'));
    expect(await ids('zamowienia')).toEqual([13, 14, 15, 16]);
  });

  it('beside rows with the number itself: one question for all, and no link that would pass over them', async () => {
    await sql(url, ORDERS(`(9,'7','z'),(10,'007','a'),(13,'2','d')`));
    const [place] = open(await plan('7'), 'zamowienia');
    expect(place).toMatchObject({ columns: ['klient_id'], rows: 2, written: 1 });
    expect(place?.match).toBeUndefined();
    expect(await copied('7', hers('zamowienia', 'klient_id'))).not.toContain('"opis":"d"');
    await remove('7', hers('zamowienia', 'klient_id'));
    expect(await ids('zamowienia')).toEqual([13]);
  });
});

describe('her category that orders of others point at (seed 9300352)', () => {
  const SEED = `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int); INSERT INTO kategorie VALUES (1,'kat0',1);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kategoria_id int REFERENCES kategorie (id)); INSERT INTO zamowienia VALUES (10,2,1);`;

  it('is not called a row of other people: her clear key is in it, and their rows are named beside it', async () => {
    await sql(url, SEED);
    const [place, ...more] = open(await plan('1'), 'kategorie');
    expect(more).toEqual([]);
    expect(place).toMatchObject({
      reason: 'looks_linked',
      columns: ['klient_id'],
      rows: 1,
      usedBy: [{ table: 'zamowienia', rows: 1 }],
    });
    expect(place?.theirs).toBeUndefined();
  });

  it('"leave" keeps the case open, "hers" never takes his order', async () => {
    await sql(url, SEED);
    const left = await plan('1', [{ table: 'kategorie', column: 'klient_id', answer: 'leave' }]);
    expect(open(left, 'kategorie')).toHaveLength(1);
    await remove('1', hers('kategorie', 'klient_id'));
    expect(await sql(url, 'SELECT id, klient_id FROM zamowienia')).toEqual([
      { id: 10, klient_id: 2 },
    ]);
  });
});

describe('a column of the table of people that names something else', () => {
  // Found by the cloud on 9fd5de5: two customers of one firm, and her own id was called a number that
  // somebody else has too.
  it('`firma_id` that two customers share does not make her id shared: the ordinary question, with "hers"', async () => {
    const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, firma_id int, czyj text);
      INSERT INTO klienci VALUES (1,'ola@sklep.pl',1,'k1'),(2,'jan@sklep.pl',1,'k2');
      CREATE TABLE user_orders (id int PRIMARY KEY, klient_id int, stan int, czyj text);
      INSERT INTO user_orders VALUES (1,1,1,'k1'),(2,2,0,'k2');`;
    await sql(url, SHOP);
    const asked = open(await plan('1'), 'user_orders');
    expect(asked).toEqual([expect.objectContaining({ columns: ['klient_id'], rows: 1 })]);
    expect(asked[0]?.sharedKey).toBeUndefined();
    await remove('1', hers('user_orders', 'klient_id'));
    expect(await ids('user_orders')).toEqual([2]);
  });

  it('`firma_id` of hers that is the id of another customer does not make his order hers', async () => {
    // Her firm has the number 7, and Jan is the customer 7.
    const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, firma_id int);
      INSERT INTO klienci VALUES (1,'ola@sklep.pl',7),(7,'jan@sklep.pl',3);
      CREATE TABLE user_orders (id int PRIMARY KEY, klient_id int, opis text);
      INSERT INTO user_orders VALUES (1,1,'jej zamowienie'),(2,7,'jego zamowienie');`;
    await sql(url, SHOP);
    const asked = open(await plan('1'), 'user_orders');
    expect(asked).toEqual([expect.objectContaining({ columns: ['klient_id'], rows: 1 })]);
    await remove('1', hers('user_orders', 'klient_id'));
    expect(await ids('user_orders')).toEqual([2]);
  });

  it('a number of hers under another name is still compared where the column carries that name', async () => {
    const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, crm_id int);
      INSERT INTO klienci VALUES (1,'ola@sklep.pl',501),(2,'jan@sklep.pl',502);
      CREATE TABLE zgloszenia (id int PRIMARY KEY, klient_crm_id int, opis text);
      INSERT INTO zgloszenia VALUES (1,501,'jej'),(2,502,'jego');`;
    await sql(url, SHOP);
    expect(open(await plan('1'), 'zgloszenia')).toEqual([
      expect.objectContaining({ columns: ['klient_crm_id'], rows: 1 }),
    ]);
  });
});

describe('a row below hers whose own column of a customer names nobody', () => {
  // Found by the cloud on 9fd5de5, the same on 6a15614: such an order went into her copy and was deleted
  // without a question, only because it points at her category.
  const shop = async (klient: string, value: string): Promise<void> => {
    url = await harness.newDatabase();
    await sql(
      url,
      `${TWO} CREATE TABLE kategorie (id int PRIMARY KEY, name text, klient_id int REFERENCES klienci (id));
       INSERT INTO kategorie VALUES (1,'kat0',1);
       CREATE TABLE zamowienia (id int PRIMARY KEY, opis text, klient_id int ${klient}, kategoria_id int REFERENCES kategorie (id));
       INSERT INTO zamowienia VALUES (13, 'zamowienie niczyje', ${value}, 1);`,
    );
  };
  const asked = (r: DeleteResult) => open(r, 'zamowienia').filter((u) => u.nobody !== undefined);
  const goes = (r: DeleteResult): number =>
    r.steps
      .filter((x) => x.table === 'zamowienia' && x.action === 'delete')
      .reduce((n, x) => n + x.rows, 0);

  it.each([
    ['no declared key, empty', '', 'NULL'],
    ['a declared key, empty', 'REFERENCES klienci (id)', 'NULL'],
    ['no declared key, a guest', '', '0'],
    ['no declared key, a customer who is gone', '', '99'],
  ])('is asked about before the copy and the deletion: %s', async (_name, klient, value) => {
    await shop(klient, value);
    const first = await plan('1');
    expect(asked(first)).toEqual([
      expect.objectContaining({
        columns: ['kategoria_id'],
        rows: 1,
        nobody: { parent: 'kategorie', columns: ['klient_id'] },
      }),
    ]);
    expect(goes(first)).toBe(0);
    expect(await copied('1')).not.toContain('zamowienie niczyje');
    await remove('1');
    expect(await ids('zamowienia')).toEqual([13]);

    // A person says that it is hers: it goes with her category, and into her copy.
    await shop(klient, value);
    const yes = hers('zamowienia', 'kategoria_id');
    // With a declared key the copy has asked this for long, as a rule about the table (`copyRows`).
    const keep =
      klient === ''
        ? ''
        : 'tables: { zamowienia: { copyRows: [{ column: klient_id, action: keep, reason: x }] } }\n';
    expect(await copied('1', yes, keep)).toContain('zamowienie niczyje');
    expect(asked(await plan('1', yes))).toEqual([]);
    await remove('1', yes);
    expect(await ids('zamowienia')).toEqual([]);
    expect(await ids('kategorie')).toEqual([]);

    // A person says that it is not: it stays, is in no copy, and the question is not asked again.
    await shop(klient, value);
    const no: Places = [{ table: 'zamowienia', column: 'kategoria_id', answer: 'not_hers' }];
    expect(await copied('1', no)).not.toContain('zamowienie niczyje');
    const said = await plan('1', no);
    expect(asked(said)).toEqual([]);
    expect(goes(said)).toBe(0);
    await remove('1', no);
    expect(await ids('zamowienia')).toEqual([13]);
  });

  it('a row without any column of a customer stays hers without a question', async () => {
    await sql(
      url,
      `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id));
       INSERT INTO zamowienia VALUES (1, 1);
       CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id), towar text);
       INSERT INTO pozycje VALUES (1, 1, 'kubek');`,
    );
    const r = await plan('1');
    expect(r.uncovered ?? []).toEqual([]);
    await remove('1');
    expect(await ids('pozycje')).toEqual([]);
  });
});

describe('a row of another customer below rows that a person called hers', () => {
  // Found by the cloud on 9fd5de5 and 9475c96: after "hers" about her orders the opinion of another customer
  // below one of them was deleted and the request closed. bf554cc held the order.
  const ORDERS = `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int);
    INSERT INTO zamowienia VALUES (1,1,10),(2,1,20),(3,2,30);`;
  const CASES: Record<string, { ddl: string; table: string; text: string }> = {
    'an opinion with a declared key that names him by an unclear word': {
      ddl: `CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), autor_id int NOT NULL REFERENCES klienci (id), tresc text);
        INSERT INTO opinie VALUES (1,1,2,'opinia Jana');`,
      table: 'opinie',
      text: 'opinia Jana',
    },
    'a comment whose key to him cascades': {
      ddl: `CREATE TABLE komentarze (id int PRIMARY KEY, zamowienie_id int REFERENCES zamowienia (id) ON DELETE CASCADE, napisal_id int REFERENCES klienci (id) ON DELETE CASCADE, tresc text);
        INSERT INTO komentarze VALUES (1,1,2,'komentarz Jana');`,
      table: 'komentarze',
      text: 'komentarz Jana',
    },
    'a message from him to her': {
      ddl: `CREATE TABLE wiadomosci (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id) ON DELETE CASCADE, od_id int REFERENCES klienci (id), do_id int REFERENCES klienci (id), tresc text);
        INSERT INTO wiadomosci VALUES (1,1,2,1,'wiadomosc Jana');`,
      table: 'wiadomosci',
      text: 'wiadomosc Jana',
    },
    'a row that also hangs below a row of his, and the database would delete it itself': {
      ddl: `CREATE TABLE paczki (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id));
        INSERT INTO paczki VALUES (1,2);
        CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id) ON DELETE CASCADE, paczka_id int NOT NULL REFERENCES paczki (id), tresc text);
        INSERT INTO pozycje VALUES (1,1,1,'pozycja w paczce Jana');`,
      table: 'pozycje',
      text: 'pozycja w paczce Jana',
    },
  };
  const yes = hers('zamowienia', 'klient_id');

  it.each(Object.entries(CASES))('%s: her order above it stays and is named', async (_, c) => {
    // His row, with what is his in it. That she is named in it as well (`do_id`) is hers to clear.
    const before = async (): Promise<unknown> =>
      sql(url, `SELECT ${c.table === 'wiadomosci' ? 'id, od_id, tresc' : '*'} FROM ${c.table}`);
    for (const mode of ['delete', 'anonymize'] as const) {
      url = await harness.newDatabase();
      await sql(url, `${ORDERS} ${c.ddl}`);
      const his = await before();
      const planned = await engine().delete('1', mode, { dryRun: true, places: yes });
      expect(
        planned.steps.filter((x) => x.table === c.table && x.action === 'delete' && x.rows > 0),
      ).toEqual([]);
      const done = await engine()
        .delete('1', mode, { dryRun: false, places: yes })
        .catch((error: unknown) => error as Error);
      expect(await before()).toEqual(his);
      if (mode === 'delete' && done instanceof Error) {
        // A message to her from him is a row of both: the plan asks about it first, and changes nothing.
        expect(c.table).toBe('wiadomosci');
        expect(done.message).toContain('A person has to decide first');
        expect(await ids('zamowienia')).toEqual([1, 2, 3]);
      } else if (mode === 'delete') {
        // Order 2 has nothing of his below it and goes; order 1 is held and named.
        expect(await ids('zamowienia')).toEqual([1, 3]);
        expect(open(done as DeleteResult, 'zamowienia')).toContainEqual(
          expect.objectContaining({ rows: 1 }),
        );
      }
    }
    // A row with a key of his own is in no copy of hers. The item of her order that lies in his parcel
    // has none: whether it belongs to her copy is not decided here.
    if (c.table === 'pozycje') return;
    url = await harness.newDatabase();
    await sql(url, `${ORDERS} ${c.ddl}`);
    expect(await copied('1', yes)).not.toContain(c.text);
  });
});

describe('many rows a person called hers, and rows of another customer below some of them', () => {
  // On 8a7fcd2 a place of more than 500 rows was held as a whole.
  it('only the rows he hangs below stay, and they are named as held', async () => {
    await sql(
      url,
      `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int, kwota int);
       INSERT INTO zamowienia SELECT g, 1, g FROM generate_series(1, 600) g;
       CREATE TABLE opinie (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), klient_id int REFERENCES klienci (id), tresc text);
       INSERT INTO opinie SELECT g, g, 2, 'opinia Jana' FROM generate_series(1, 300) g;
       CREATE TABLE pozycje (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), nazwa text);
       INSERT INTO pozycje SELECT g, g, 'kubek' FROM generate_series(1, 600) g;`,
    );
    const r = await remove('1', hers('zamowienia', 'klient_id'));
    expect(r).not.toBeInstanceOf(Error);
    expect((await ids('zamowienia')).length).toBe(300);
    expect(Math.min(...(await ids('zamowienia')))).toBe(1);
    expect(Math.max(...(await ids('zamowienia')))).toBe(300);
    expect((await ids('opinie')).length).toBe(300);
    // The items of the orders that went are gone with them; those of the held orders stay.
    expect((await ids('pozycje')).length).toBe(300);
    expect(open(r as DeleteResult, 'zamowienia')).toContainEqual(
      expect.objectContaining({ rows: 300, heldBelow: true }),
    );
  }, 120_000);
});

describe('a column that only may name a person, in a row below hers', () => {
  const SHOP = (column: string): string =>
    `${TWO} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), kwota int); INSERT INTO zamowienia VALUES (1,1,10),(3,2,30);
     CREATE TABLE notatki (id int PRIMARY KEY, zamowienie_id int NOT NULL REFERENCES zamowienia (id), ${column} int, tresc text); INSERT INTO notatki VALUES (1,1,2,'notatka');`;

  it('`autor_id` with the number of another customer makes the row his, until a person says that the column names no customer', async () => {
    await sql(url, SHOP('autor_id'));
    const dry = await plan('1');
    // Her order cannot go while his row needs it, and the question names the column that makes it his.
    expect(dry.decisions).toEqual([
      expect.objectContaining({
        kind: 'shared',
        table: 'zamowienia',
        rows: 1,
        held: { rows: 1, by: ['notatki.zamowienie_id'], guessed: ['notatki.autor_id'] },
      }),
    ]);
    expect(dry.steps.some((s) => s.table === 'notatki' && s.rows > 0)).toBe(false);
    await remove('1');
    expect(await ids('notatki')).toEqual([1]);
    expect(await ids('zamowienia')).toEqual([1, 3]);
    // An employee with the number 2, like customer 2: said about the column, and her order goes.
    // Then the note is a row below hers like any other: a text nobody signed, with its own question.
    const settled =
      "tables: { notatki: { notPerson: [{ column: autor_id, reason: 'numer pracownika' }], sharedRows: { action: delete, reason: 'notatki do zamowienia' } } }\n";
    expect(JSON.stringify((await plan('1', [], settled)).decisions ?? [])).not.toContain('held');
    expect(await remove('1', [], settled)).not.toBeInstanceOf(Error);
    expect(await ids('notatki')).toEqual([]);
    expect(await ids('zamowienia')).toEqual([3]);
  });

  it('`created_by` says who typed the row in: a question about a row of hers, as before', async () => {
    await sql(url, SHOP('created_by'));
    const dry = await plan('1');
    expect(dry.decisions).toContainEqual(
      expect.objectContaining({ kind: 'shared', table: 'notatki', rows: 1 }),
    );
    expect(JSON.stringify(dry)).not.toContain('guessed');
  });
});

describe('a row of nobody below a row that a person put into the copy', () => {
  // Found by the cloud on 8a7fcd2: the order without a customer went into her copy with her language.
  const SHOP = `${TWO} CREATE TABLE jezyki (id int PRIMARY KEY, name text, created_by int REFERENCES klienci (id)); INSERT INTO jezyki VALUES (2,'angielski',1);
    CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), jezyk_id int REFERENCES jezyki (id), opis text);
    INSERT INTO zamowienia VALUES (12,NULL,2,'zamowienie bez klienta'),(11,1,NULL,'jej zamowienie');`;
  const KEEP =
    'tables: { jezyki: { copyRows: [{ column: created_by, action: keep, reason: x }] } }\n';

  it('is asked about, and is in no copy before the answer', async () => {
    await sql(url, SHOP);
    const dry = await engine(KEEP).export('1', { dryRun: true });
    expect(dry.uncovered).toContainEqual(
      expect.objectContaining({
        table: 'zamowienia',
        columns: ['jezyk_id'],
        rows: 1,
        nobody: { parent: 'jezyki', columns: ['klient_id'] },
      }),
    );
    const before = await copied('1', [], KEEP);
    expect(before).toContain('angielski');
    expect(before).toContain('jej zamowienie');
    expect(before).not.toContain('zamowienie bez klienta');
    expect(await copied('1', hers('zamowienia', 'jezyk_id'), KEEP)).toContain(
      'zamowienie bez klienta',
    );
    expect(
      await copied('1', [{ table: 'zamowienia', column: 'jezyk_id', answer: 'not_hers' }], KEEP),
    ).not.toContain('zamowienie bez klienta');
  });
});
