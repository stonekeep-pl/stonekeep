/**
 * Where her values are looked for, what cannot be looked into, and what only looks like her number. A
 * request that ends as done leaves nothing of hers behind that the result does not name.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
  type UncoveredTable,
} from '../../src/engine/index.js';
import { CONNECTOR_YAML, asRole, pg, sql, startHarness, type PgHarness } from './harness.js';

const { pii } = loadEngineContext(CONNECTOR_YAML);
let harness: PgHarness;
let url: string;
beforeAll(async () => {
  harness = await startHarness();
}, 60_000);
afterAll(async () => {
  await harness.stop();
});
beforeEach(async () => {
  url = await harness.newDatabase();
});
type Query = (this: pg.Client, ...args: unknown[]) => Promise<unknown>;
const plain = Reflect.get(pg.Client.prototype, 'query') as Query;
afterEach(() => {
  Reflect.set(pg.Client.prototype, 'query', plain);
});

const engine = (yaml = '', at = url, subject = '{ table: klienci, key: id }'): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: ${subject}\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url: at,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', at = url): Promise<DeleteResult> =>
  engine(yaml, at).delete('1', 'delete', { dryRun: true });
const open = (r: { uncovered?: UncoveredTable[] }, table: string): UncoveredTable[] =>
  (r.uncovered ?? []).filter((u) => u.table === table);

const K = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
  INSERT INTO klienci VALUES (1, 'anna.kowalska@example.pl', '+48 600 700 800'), (2, 'b@example.pl', '+48 500 100 200');`;

describe('a number that only happens to be hers', () => {
  it('post_id leads to wp_posts, and customers and posts both count from 1', async () => {
    await sql(
      url,
      `CREATE TABLE wp_users ("ID" int PRIMARY KEY, user_email text); INSERT INTO wp_users VALUES (1, 'a@example.pl'), (2, 'b@example.pl');
       CREATE TABLE wp_posts ("ID" int PRIMARY KEY, post_title text, menu_order int); INSERT INTO wp_posts VALUES (1, 'kubek', 1);
       CREATE TABLE wp_postmeta (meta_id int PRIMARY KEY, post_id int, meta_key text, meta_value text); INSERT INTO wp_postmeta VALUES (7, 1, 'cena', '20');
       CREATE TABLE wp_comments ("comment_ID" int PRIMARY KEY, "comment_post_ID" int, tresc text); INSERT INTO wp_comments VALUES (7, 1, 'x');`,
    );
    const shop = engine('', url, '{ table: wp_users, key: ID }');
    const guessed = (await shop.delete('1', 'delete', { dryRun: true })).uncovered?.filter(
      (u) => u.guess !== undefined,
    );
    expect(guessed).toEqual([]);
  });

  it('a name that leads to no table here is still a question', async () => {
    await sql(
      url,
      `${K} CREATE TABLE lokale (id int PRIMARY KEY, najemca_id int); INSERT INTO lokale VALUES (5, 1);`,
    );
    expect(open(await plan(), 'lokale')).toMatchObject([{ columns: ['najemca_id'], rows: 1 }]);
  });
});

describe('a find is never lost because the table is listed for another reason', () => {
  it('JSON: the rows are named, and where nothing was found it stays a question', async () => {
    await sql(
      url,
      `${K} CREATE TABLE notatki (id int PRIMARY KEY, dane jsonb); INSERT INTO notatki VALUES (1, '{"kontakt": {"email": "anna.kowalska@example.pl"}}'), (2, '{}');`,
    );
    expect(open(await plan(), 'notatki')).toMatchObject([
      { reason: 'looks_linked', columns: ['dane'], values: ['dane'], rows: 1 },
    ]);
    expect((await engine().export('1', { dryRun: true })).complete).toBe(false);
    await sql(url, 'DELETE FROM notatki WHERE id = 1');
    expect(open(await plan(), 'notatki')).toEqual([
      { table: 'notatki', reason: 'free_form', columns: ['dane'] },
    ]);
  });

  it('a table kept with its invoice: her address in the row of somebody else is named as well', async () => {
    await sql(
      url,
      `${K} CREATE TABLE faktury (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO faktury VALUES (1, 1), (2, 2);
       CREATE TABLE pozycje (id int PRIMARY KEY, faktura_id int NOT NULL REFERENCES faktury (id), opis text); INSERT INTO pozycje VALUES (1, 1, 'x'), (2, 2, 'dla anna.kowalska@example.pl');`,
    );
    const r = await plan("tables: { faktury: { retain: { reason: 'x' } } }\n");
    expect(open(r, 'pozycje')).toContainEqual(
      expect.objectContaining({ reason: 'looks_linked', columns: ['opis'], rows: 1 }),
    );
  });
});

describe('other places', () => {
  it('a text in another schema is searched, and named with the rows', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA logi; CREATE TABLE logi.zdarzenia (id int PRIMARY KEY, tresc text);
       INSERT INTO logi.zdarzenia VALUES (1, 'zapis: anna.kowalska%40example.pl'), (2, 'zapis: b@example.pl');
       CREATE TABLE logi.licznik (id int PRIMARY KEY, opis text); INSERT INTO logi.licznik VALUES (1, 'x');`,
    );
    const r = await plan();
    expect(open(r, 'logi.zdarzenia')).toMatchObject([
      { reason: 'other_schema', columns: ['tresc'], values: ['tresc'], rows: 1 },
    ]);
    expect(open(r, 'logi.licznik')).toEqual([]);
    expect((await engine().export('1', { dryRun: true })).complete).toBe(false);
    await sql(url, 'DELETE FROM logi.zdarzenia WHERE id = 1');
    expect(open(await plan(), 'logi.zdarzenia')).toEqual([]);
  });

  it('a table this login may not read is named once, and one decision settles it', async () => {
    await sql(
      url,
      `${K} CREATE SCHEMA tajne; CREATE TABLE tajne.notatki (id int PRIMARY KEY, tresc text); CREATE TABLE tajne.liczby (id int, n int);`,
    );
    await asRole(
      harness,
      url,
      (role) =>
        `GRANT USAGE ON SCHEMA public TO ${role}; GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role};`,
      async (at) => {
        const r = await plan('', at);
        expect(open(r, 'tajne.notatki')).toEqual([
          {
            table: 'tajne.notatki',
            reason: 'not_searched',
            columns: ['id', 'tresc'],
            why: 'no_rights',
          },
        ]);
        // A phone fits into a number as well.
        expect(open(r, 'tajne.liczby')).toMatchObject([{ why: 'no_rights', columns: ['id', 'n'] }]);
        const settled =
          "unrelatedTables: { tajne.notatki: { reason: 'sprawdził administrator', columns: [id, tresc] } }\n";
        expect(open(await plan(settled, at), 'tajne.notatki')).toEqual([]);
      },
    );
  });

  it('a column of files is named once; a search index is searched, and silent when it is made of its row', async () => {
    await sql(
      url,
      `${K} CREATE TABLE pliki (id int PRIMARY KEY, zawartosc bytea); INSERT INTO pliki VALUES (1, 'x');
       CREATE TABLE indeks (id int PRIMARY KEY, szukaj tsvector); INSERT INTO indeks VALUES (1, to_tsvector('simple', 'pisze anna.kowalska@example.pl'));
       CREATE TABLE towary (id int PRIMARY KEY, opis text, szukaj tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(opis, ''))) STORED);
       CREATE TABLE zdjecia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), plik bytea);`,
    );
    const r = await plan();
    expect(open(r, 'pliki')).toEqual([
      { table: 'pliki', reason: 'not_searched', columns: ['zawartosc'], why: 'type' },
    ]);
    expect(open(r, 'indeks')).toMatchObject([{ columns: ['szukaj'], values: ['szukaj'], rows: 1 }]);
    for (const table of ['towary', 'zdjecia']) expect(open(r, table)).toEqual([]);
    const settled =
      "tables: { pliki: { notSearched: [{ column: zawartosc, reason: 'zdjęcia towarów' }] } }\n";
    expect(open(await plan(settled), 'pliki')).toEqual([]);
  });

  it('a materialized view keeps her row until it is refreshed', async () => {
    await sql(url, `${K} CREATE MATERIALIZED VIEW zestawienie AS SELECT id, email FROM klienci;`);
    expect((await plan()).sideEffects).toContainEqual({
      table: 'zestawienie',
      cause: 'materialized_view',
      rows: null,
    });
  });
});

describe('her values in rows that are certainly hers', () => {
  const ORDERS = `${K} CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), email_kontaktowy text, telefon text, miasto text);
    CREATE TABLE newsletter (id int PRIMARY KEY, email text); CREATE TABLE dziennik (id int PRIMARY KEY, tresc text);`;

  it('the address of one order is looked for as well, a value of somebody else is not', async () => {
    await sql(
      url,
      `${ORDERS} INSERT INTO zamowienia VALUES (1, 1, 'praca@firma.example.pl', '501 502 503', 'Wrocław'), (2, 1, 'b@example.pl', NULL, 'Opole');
       INSERT INTO newsletter VALUES (1, 'praca@firma.example.pl'), (2, 'b@example.pl'); INSERT INTO dziennik VALUES (1, 'tel. 501-502-503'), (2, 'Wrocław');`,
    );
    const r = await plan();
    expect(open(r, 'newsletter')).toMatchObject([{ columns: ['email'], rows: 1 }]);
    expect(open(r, 'dziennik')).toMatchObject([{ columns: ['tresc'], rows: 1 }]);
  });

  it('more than twenty are not all looked for, and the result says how many were not', async () => {
    await sql(
      url,
      `${ORDERS} INSERT INTO zamowienia SELECT g, 1, 'adres' || g || '@example.pl', NULL, NULL FROM generate_series(1, 25) g;`,
    );
    expect(open(await plan(), 'zamowienia')).toEqual([
      {
        table: 'zamowienia',
        reason: 'not_searched',
        columns: ['email_kontaktowy'],
        why: 'too_many',
        more: 5,
      },
    ]);
  });
});

describe('what the server keeps or compares in its own way', () => {
  const answering = (rows: unknown[] | Error): void => {
    Reflect.set(pg.Client.prototype, 'query', function (this: pg.Client, ...args: unknown[]) {
      const q = args[0] as string | { text: string };
      const text = typeof q === 'string' ? q : q.text;
      if (!text.includes('pg_replication_slots')) return plain.apply(this, args);
      if (rows instanceof Error) return plain.call(this, 'SELECT 1 FROM nie_ma_takiej_tabeli');
      return Promise.resolve({ rows, rowCount: rows.length });
    });
  };

  it('a logical replication slot still gives back her rows: named, with its reader', async () => {
    await sql(url, K);
    // The test server writes no logical log, so the answer of the catalog is given here.
    answering([{ n: 'archiwum', p: 'wal2json', a: 'false' }]);
    expect((await plan()).sideEffects).toContainEqual({
      table: 'archiwum',
      cause: 'replication_slot',
      plugin: 'wal2json',
      active: false,
      rows: null,
    });
    answering(new Error('no rights'));
    expect((await plan()).sideEffects).toContainEqual({
      table: 'pg_replication_slots',
      cause: 'replication_slots_hidden',
      rows: null,
    });
  });

  it('a column that does not tell large letters from small ones is searched like any other', async ({
    skip,
  }) => {
    const there = await sql(
      url,
      `CREATE COLLATION bez_wielkosci (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`,
    ).then(
      () => true,
      () => false,
    );
    if (!there) return skip();
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text COLLATE bez_wielkosci UNIQUE, telefon text COLLATE bez_wielkosci); INSERT INTO klienci VALUES (1, 'Anna@Example.pl', '600 700 800'), (2, 'b@example.pl', NULL);
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), kod text COLLATE bez_wielkosci, uwagi text COLLATE bez_wielkosci); INSERT INTO zamowienia VALUES (1, 1, 'x', 'y'), (2, 2, 'z', 'pisze ANNA@example.pl');
       CREATE TABLE newsletter (id int PRIMARY KEY, email text COLLATE bez_wielkosci); INSERT INTO newsletter VALUES (1, 'ANNA@example.PL'), (2, 'b@example.pl');`,
    );
    const r = await plan();
    expect(open(r, 'newsletter')).toMatchObject([{ columns: ['email'], rows: 1 }]);
    expect(open(r, 'zamowienia')).toMatchObject([{ columns: ['uwagi'], rows: 1 }]);
    await engine().delete('1', 'delete', { dryRun: false });
    expect(await sql(url, 'SELECT id FROM klienci')).toEqual([{ id: 2 }]);
  });

  const PARTED = `${K} CREATE TABLE zamowienia (id int, klient_id int REFERENCES klienci (id), polecil_id int REFERENCES klienci (id), kwota int) PARTITION BY LIST (polecil_id);
     CREATE TABLE z1 PARTITION OF zamowienia FOR VALUES IN (1); CREATE TABLE z2 PARTITION OF zamowienia DEFAULT;
     INSERT INTO zamowienia VALUES (1, 1, NULL, 10), (2, 2, 1, 250), (3, 2, 2, 70);`;
  const OWNER = 'tables: { zamowienia: { owner: [klient_id] } }\n';
  const orders = (): Promise<unknown[]> => sql(url, 'SELECT * FROM zamowienia ORDER BY id');

  it('a link that moves the row into another partition is cut, and the row keeps the rest', async () => {
    await sql(url, PARTED);
    await engine(OWNER).delete('1', 'delete', { dryRun: false });
    expect(await orders()).toEqual([
      { id: 2, klient_id: 2, polecil_id: null, kwota: 250 },
      { id: 3, klient_id: 2, polecil_id: 2, kwota: 70 },
    ]);
  });

  it.each([
    [
      'a row of somebody else removed and written again',
      'CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN DELETE FROM zamowienia WHERE id = 3; INSERT INTO zamowienia VALUES (3, 2, 2, 70); RETURN OLD; END$$; CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION w();',
    ],
    [
      'a trigger that fires when the row arrives in its new place',
      'CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN NEW.kwota := 0; RETURN NEW; END$$; CREATE TRIGGER t BEFORE INSERT ON z2 FOR EACH ROW EXECUTE FUNCTION w();',
    ],
  ])('the move with %s is a rollback', async (_name, ddl) => {
    await sql(url, `${PARTED} ${ddl}`);
    const before = await orders();
    await expect(engine(OWNER).delete('1', 'delete', { dryRun: false })).rejects.toMatchObject({
      reason: 'unplanned_change',
    });
    expect(await orders()).toEqual(before);
  });

  it('the same move with a row of somebody else removed on the way is still a rollback', async () => {
    await sql(
      url,
      `${PARTED} CREATE FUNCTION w() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN DELETE FROM zamowienia WHERE id = 3; RETURN OLD; END$$;
       CREATE TRIGGER t AFTER DELETE ON klienci FOR EACH ROW EXECUTE FUNCTION w();`,
    );
    const before = await orders();
    await expect(engine(OWNER).delete('1', 'delete', { dryRun: false })).rejects.toMatchObject({
      reason: 'unplanned_change',
    });
    expect(await orders()).toEqual(before);
  });
});

describe('letters and phones that programs write in more than one way', () => {
  it.each(['İLKER@example.com.tr', 'Straße.SÖZ@example.de', 'ΟΔΟΣ@example.gr'])(
    '%s is found in the identical text, and in her orders',
    async (mail) => {
      await sql(
        url,
        `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, '${mail}'), (2, 'b@example.pl'), (3, 'c@example.pl');
         CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), kontakt text);
         INSERT INTO zamowienia VALUES (1, 1, 'x${mail}'), (2, 1, 'SKLEP.${mail}'), (3, 2, 'sklep.${mail}'), (4, 3, 'SKLEP.${mail}');
         CREATE TABLE wpisy (id int PRIMARY KEY, tresc text); INSERT INTO wpisy VALUES (1, 'do ${mail}'), (2, 'do x${mail}'), (3, 'nic');`,
      );
      const r = await plan();
      expect(open(r, 'wpisy')).toMatchObject([{ columns: ['tresc'], rows: 2 }]);
      // Two other people have it in their orders, so it is the address of the shop.
      expect(r.shopWide).toEqual([{ table: 'zamowienia', column: 'kontakt', values: 1 }]);
    },
  );

  it('a phone with the number of a desk is the same phone, hers and that of somebody else', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '600 700 800 wew. 12'), (2, 'b@example.pl', '500 100 200');
       CREATE TABLE wpisy (id int PRIMARY KEY, tresc text); INSERT INTO wpisy VALUES (1, 'dzwonić 600-700-800'), (2, 'nr 070080012');
       CREATE TABLE newsletter (id int PRIMARY KEY, telefon text); INSERT INTO newsletter VALUES (1, '+48600700800'), (2, '600 700 800 ext 7'), (3, '070080012');`,
    );
    const r = await plan();
    expect(open(r, 'wpisy')).toMatchObject([{ columns: ['tresc'], rows: 1 }]);
    expect(open(r, 'newsletter')).toMatchObject([{ columns: ['telefon'], rows: 2 }]);
    // A company with one phone and many desks: it points at nobody alone.
    await sql(url, "UPDATE klienci SET telefon = '600700800 w. 3' WHERE id = 2");
    expect(open(await plan(), 'wpisy')).toEqual([]);
  });
});
