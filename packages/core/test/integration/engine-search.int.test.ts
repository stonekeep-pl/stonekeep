/**
 * Where her values are looked for, what cannot be looked into, and what only looks like her number. A
 * request that ends as done leaves nothing of hers behind that the result does not name.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getCurrentTest } from 'vitest/suite';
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
    if (!there)
      return skip(
        'no collation of ICU that ignores case can be made here (PGlite, MySQL, MariaDB): MySQL and MariaDB compare without regard to case in their own collations, proven in own-values.int',
      );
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
      // The address of her order may be somebody else's: named apart, and no answer deletes that row.
      expect(open(r, 'wpisy')).toMatchObject([
        { reason: 'looks_linked', columns: ['tresc'], rows: 1 },
        { reason: 'not_searched', why: 'her_rows', columns: ['tresc'], rows: 1 },
      ]);
      // Two other people have it in their orders, so it is the address of the shop.
      expect(r.shopWide).toEqual([{ table: 'zamowienia', column: 'kontakt', values: 1 }]);
    },
  );

  it('a phone and its desk: her desk is hers, another desk of the same phone is somebody else', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '22 123 45 67 wew. 12'), (2, 'b@example.pl', '22 123 45 67 wew. 15');
       CREATE TABLE wpisy (id int PRIMARY KEY, tresc text);
       INSERT INTO wpisy VALUES (1, 'dzwonić 22-123-45-67 w. 12'), (2, 'Bartek: 22 123 45 67 wew. 15'), (3, 'centrala 22 123 45 67'), (4, 'nr 234567125');
       CREATE TABLE newsletter (id int PRIMARY KEY, telefon text);
       INSERT INTO newsletter VALUES (1, '+48 22 123 45 67 wew.12'), (2, '22 123 45 67 ext 15'), (3, '221234567');`,
    );
    const r = await plan();
    expect(open(r, 'wpisy')).toMatchObject([{ columns: ['tresc'], rows: 1 }]);
    expect(open(r, 'newsletter')).toMatchObject([{ columns: ['telefon'], rows: 1 }]);
    // Whatever is answered, the rows of Bartek and of the switchboard stay.
    await engine().delete('1', 'delete', {
      dryRun: false,
      places: [
        { table: 'wpisy', column: 'tresc', answer: 'hers' },
        { table: 'newsletter', column: 'telefon', answer: 'hers' },
      ],
    });
    expect(await sql(url, 'SELECT id FROM wpisy ORDER BY id')).toEqual([
      { id: 2 },
      { id: 3 },
      { id: 4 },
    ]);
    expect(await sql(url, 'SELECT id FROM newsletter ORDER BY id')).toEqual([{ id: 2 }, { id: 3 }]);
  });

  it('the same desk of the same phone for two people points at nobody alone', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '22 123 45 67 wew. 12'), (2, 'b@example.pl', '+48 22 123-45-67 w.012');
       CREATE TABLE wpisy (id int PRIMARY KEY, tresc text); INSERT INTO wpisy VALUES (1, 'dzwonić 22 123 45 67 w. 12');`,
    );
    // Alone it says nothing about her, so the row is never hers; but it stands there, and a person has to look.
    expect(open(await plan(), 'wpisy')).toEqual([
      { table: 'wpisy', reason: 'not_searched', why: 'same_value', columns: ['tresc'], rows: 1 },
    ]);
  });
});

describe('a short number of hers in a column of whole numbers is chance', () => {
  it('a phone of 7 digits: found in a text and in a column of phones, never in a key or an order number', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'iii@ii.pl', '222 33 44'), (2, 'b@example.pl', '500 100 200');
       CREATE TABLE zdarzenia (id int PRIMARY KEY, tresc text);
       INSERT INTO zdarzenia VALUES (2223344, 'logowanie ok: klient515427@example.pl'), (5, 'oddzwonić 222-33-44'), (6, 'nic');
       CREATE TABLE pozycje (id bigint PRIMARY KEY, ilosc int, numer_zamowienia bigint, cena numeric);
       INSERT INTO pozycje VALUES (2223344, 2223344, 2223344, 2223344), (7, 1, 1, 1);
       CREATE TABLE kontakty (id int PRIMARY KEY, telefon_kontaktowy bigint, nr text);
       INSERT INTO kontakty VALUES (1, 2223344, NULL), (2, NULL, 'tel. 222 33 44'), (3, 5, 'x');`,
    );
    const r = await plan();
    expect(open(r, 'zdarzenia')).toMatchObject([{ columns: ['tresc'], rows: 1 }]);
    // Equal to her phone in whole numbers: chance, so only asked about as a number, never as her value.
    expect(open(r, 'pozycje')).toMatchObject([
      { guess: ['ilosc', 'numer_zamowienia', 'cena'], rows: 1 },
    ]);
    expect(open(r, 'pozycje')[0]?.values).toBeUndefined();
    expect(open(r, 'kontakty')).toMatchObject([{ rows: 2 }]);
    expect(open(r, 'kontakty')[0]?.columns?.sort()).toEqual(['nr', 'telefon_kontaktowy']);
    // Whatever is answered, the row of the log is no row of hers.
    await engine().delete('1', 'delete', {
      dryRun: false,
      places: [{ table: 'zdarzenia', column: 'tresc', answer: 'hers' }],
    });
    expect(await sql(url, 'SELECT id FROM zdarzenia ORDER BY id')).toEqual([
      { id: 6 },
      { id: 2223344 },
    ]);
  });

  it('a phone of 9 digits in an order number is chance too', async () => {
    await sql(
      url,
      `${K} CREATE TABLE archiwum (id int PRIMARY KEY, numer bigint, opis text);
       INSERT INTO archiwum VALUES (1, 600700800, 'x'), (2, NULL, 'tel 600 700 800');`,
    );
    const [found] = open(await plan(), 'archiwum');
    expect(found).toMatchObject({ values: ['opis'], guess: ['numer'] });
  });
});

describe('a database whose encoding has one byte for each sign', () => {
  const admin = process.env.STONEKEEP_TEST_DATABASE_URL;
  it.each([
    [
      'LATIN2',
      "LC_COLLATE 'C' LC_CTYPE 'C'",
      'żaneta.łącka@sklep.example',
      'ŻANETA.ŁĄCKA@SKLEP.EXAMPLE',
    ],
    [
      'WIN1250',
      "LC_COLLATE 'C' LC_CTYPE 'C'",
      'żaneta.łącka@sklep.example',
      'ŻANETA.ŁĄCKA@SKLEP.EXAMPLE',
    ],
    [
      'SQL_ASCII',
      "LC_COLLATE 'C' LC_CTYPE 'C'",
      'żaneta.łącka@sklep.example',
      'ŻANETA.ŁĄCKA@SKLEP.EXAMPLE',
    ],
    [
      'LATIN2',
      "LOCALE_PROVIDER icu ICU_LOCALE 'tr-TR' LOCALE 'C'",
      'IZA.KILIC@sklep.example',
      'iza.kilic@sklep.example',
    ],
    [
      'WIN1250',
      "LOCALE_PROVIDER icu ICU_LOCALE 'tr-TR' LOCALE 'C'",
      'IZA.KILIC@sklep.example',
      'IZA.KILIC@SKLEP.EXAMPLE',
    ],
  ])(
    '%s %s: her address in the other letters is found, and nothing fails',
    async (encoding, how, hers, other) => {
      if (admin === undefined)
        getCurrentTest()?.context.skip(
          'a database of another encoding needs a server of PostgreSQL (STONEKEEP_TEST_DATABASE_URL): PGlite has only UTF8, and the latin2 columns of MySQL and MariaDB are in own-values.int',
        );
      const [{ v } = { v: '0' }] = await sql<{ v: string }>(
        admin ?? '',
        'SELECT current_setting($1) AS v',
        ['server_version_num'],
      );
      // PostgreSQL before 15 has no LOCALE_PROVIDER: such a database cannot be made there.
      if (how.includes('LOCALE_PROVIDER') && Number(v) < 150_000) return;
      const name = `${(process.env.STONEKEEP_TEST_DB_PREFIX ?? 'stonekeep_test').replace(/\W/g, '_')}_${encoding.toLowerCase()}_${String(process.pid)}_${String(Date.now())}`;
      await sql(
        admin ?? '',
        `CREATE DATABASE "${name}" ENCODING '${encoding}' ${how} TEMPLATE template0`,
      );
      try {
        const there = new URL(admin ?? '');
        there.pathname = `/${name}`;
        await sql(
          there.toString(),
          `CREATE TABLE klienci (id int PRIMARY KEY, email text); INSERT INTO klienci VALUES (1, '${hers}'), (2, 'b@example.pl');
         CREATE TABLE wpisy (id int PRIMARY KEY, tresc text);
         INSERT INTO wpisy VALUES (1, 'do ${other}'), (2, 'do ${hers}'), (3, 'do x${hers}'), (4, 'nic');`,
        );
        const r = await plan('', there.toString());
        expect([encoding, how, open(r, 'wpisy')]).toMatchObject([
          encoding,
          how,
          [{ columns: ['tresc'], rows: 2 }],
        ]);
      } finally {
        await sql(admin ?? '', `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    },
  );
});

it('a value of her own row that another customer has too: the place is named, and no answer makes its rows hers', async () => {
  const shop = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
    INSERT INTO klienci VALUES (1, 'anna@example.pl', '22 123 45 67 wew. 12'), (2, 'jan@example.pl', '+48 22 123-45-67 w. 12');
    CREATE TABLE newsletter (id int PRIMARY KEY, telefon text); INSERT INTO newsletter VALUES (1, '22 123 45 67 wew. 12'), (2, '22 123 45 67');`;
  await sql(url, shop);
  const r = await plan();
  expect(r.shopWide).toContainEqual({ table: 'klienci', column: 'telefon', values: 1, own: true });
  expect(open(r, 'newsletter')).toEqual([
    {
      table: 'newsletter',
      reason: 'not_searched',
      why: 'same_value',
      columns: ['telefon'],
      rows: 1,
    },
  ]);
  for (const answer of ['hers', 'not_hers', 'leave'] as const) {
    url = await harness.newDatabase();
    await sql(url, shop);
    await engine().delete('1', 'delete', {
      dryRun: false,
      places: [{ table: 'newsletter', column: 'telefon', answer }],
    });
    expect([answer, await sql(url, 'SELECT id FROM newsletter ORDER BY id')]).toEqual([
      answer,
      [{ id: 1 }, { id: 2 }],
    ]);
    expect([answer, await sql(url, 'SELECT id FROM klienci ORDER BY id')]).toEqual([
      answer,
      [{ id: 2 }],
    ]);
  }
});

describe('no number of hers is left out in silence', () => {
  const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text, nr_klienta int UNIQUE);
    INSERT INTO klienci VALUES (1, 'anna.kowalska@example.pl', '+48 600 700 800', 12345678), (2, 'jan@example.pl', '+48 500 100 200', 87654321);`;

  it.each([12345678, 123456])(
    'her number of a customer (%i) in a column that names one',
    async (nr) => {
      await sql(
        url,
        `${PEOPLE.replace('12345678', String(nr))}
       CREATE TABLE reklamacje (id int PRIMARY KEY, nr_klienta int, opis text);
       INSERT INTO reklamacje VALUES (1, ${String(nr)}, 'pękł kubek'), (2, 87654321, 'rysa');`,
      );
      expect(open(await plan(), 'reklamacje')).toMatchObject([
        { columns: ['nr_klienta'], rows: 1 },
      ]);
    },
  );

  it('her phone as a whole number in a column of phones, also with the prefix of the country', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE sms (id int PRIMARY KEY, kom numeric(15)); INSERT INTO sms VALUES (1, 48600700800), (2, 48500100200);`,
    );
    expect(open(await plan(), 'sms')).toMatchObject([{ columns: ['kom'], rows: 1 }]);
  });

  it.each([
    ['kontrahent', 'int', '12345678'],
    ['numer', 'int', '12345678'],
    ['kom', 'bigint', '48600700800'],
    ['nr_kom', 'bigint', '600700800'],
    ['msisdn', 'bigint', '48600700800'],
    ['kontakt', 'bigint', '600700800'],
    ['klient', 'bigint', '48600700800'],
    ['odbiorca', 'bigint', '600700800'],
  ])('%s %s with %s is found, as before', async (column, type, value) => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE wpisy (id int PRIMARY KEY, ${column} ${type}); INSERT INTO wpisy VALUES (1, ${value}), (2, 87654321)${type === 'int' ? '' : ', (3, 48500100200)'};`,
    );
    const [found] = open(await plan(), 'wpisy');
    expect(found).toMatchObject({ columns: [column], rows: 1 });
    // Her number of a customer or her phone in such a column is her value, not a number that may be chance.
    expect(found?.guess ?? []).not.toContain(column);
  });

  it('a number of an order or of a row equal to her phone is no value of hers', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE zamowienia (id bigint PRIMARY KEY, numer bigint, kwota numeric);
       INSERT INTO zamowienia VALUES (600700800, 1, 10), (2, 600700800, 20), (3, 3, 600700800);`,
    );
    const [found] = open(await plan(), 'zamowienia');
    // Named as a number that may be hers, and asked about; the key of the row is no question at all.
    expect(found).toMatchObject({ guess: ['numer', 'kwota'], rows: 2 });
    expect(found?.values).toBeUndefined();
  });

  it('a value she shares with another customer keeps the case open', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '+48 600 700 800'), (2, 'jan@example.pl', '600-700-800');`,
    );
    expect(open(await plan(), 'klienci')).toContainEqual({
      table: 'klienci',
      reason: 'not_searched',
      columns: ['telefon'],
      why: 'shared',
    });
  });

  it('seven digits in a row in a text are no phone of hers; written as a phone they are', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, telefon text);
       INSERT INTO klienci VALUES (1, 'anna@example.pl', '222 33 44'), (2, 'jan@example.pl', '500 100 200');
       CREATE TABLE wpisy (id int PRIMARY KEY, tresc text);
       INSERT INTO wpisy VALUES (1, 'zamówienie nr 2223344 wysłane'), (2, 'oddzwonić 222 33 44'), (3, 'tel. 2223344'), (4, 'kom.:2223344'), (5, 'faktura 2223344/2026');`,
    );
    const r = await plan();
    expect(open(r, 'wpisy')).toMatchObject([{ columns: ['tresc'], rows: 3 }]);
    expect(r.shopWide).toContainEqual({
      table: 'klienci',
      column: 'telefon',
      values: 1,
      grouped: true,
    });
  });
});

describe('her short number in a column of text that names a person', () => {
  const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, email text, nr_klienta int UNIQUE);
    INSERT INTO klienci VALUES (1, 'ola@sklep.pl', 12345), (2, 'jan@sklep.pl', 123450);`;
  it.each([
    [['12345', '+12345'], 2],
    [['12345', '12345.0'], 2],
    [['0012345', '12345.0', '+12345', '12345', '123450'], 4],
    [['12345', 'nie wiem'], 1],
    [['12345', '123450'], 1],
  ])('%j: named, whatever else stands in the column', async (values, rows) => {
    await sql(
      url,
      `${SHOP} CREATE TABLE reklamacje (id int PRIMARY KEY, nr_klienta text, opis text);
       INSERT INTO reklamacje VALUES ${values.map((v, i) => `(${String(i + 1)}, '${v}', 'x')`).join(', ')};`,
    );
    expect(open(await plan(), 'reklamacje')).toMatchObject([{ columns: ['nr_klienta'], rows }]);
  });

  it('the number of somebody else alone is no number of hers', async () => {
    await sql(
      url,
      `${SHOP} CREATE TABLE reklamacje (id int PRIMARY KEY, nr_klienta text, opis text);
       INSERT INTO reklamacje VALUES (1, '123450', 'x'), (2, '99999', 'x'), (3, '+123450', 'x');`,
    );
    expect(open(await plan(), 'reklamacje')).toEqual([]);
  });
});
