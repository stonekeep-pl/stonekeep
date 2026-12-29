/**
 * What identifies a person, and what may be called searched. A contractor used the program on ten databases
 * its authors had never seen: phones of people in her address book counted as hers, and a column was called
 * searched although her value had never been looked for in it.
 */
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

const run = (options: DeleteOptions = { dryRun: true }, more = ''): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', 'delete', options);
/** What became of one column in this run. */
const stateOf = (r: DeleteResult, table: string, column: string): string | undefined =>
  r.looked?.find((t) => t.table === table)?.columns.find((c) => c.name === column)?.state;
const openAt = (r: DeleteResult, table: string) =>
  (r.uncovered ?? []).filter((u) => u.table === table);

describe('whose value it is', () => {
  const SHOP = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text, telefon text);
    INSERT INTO klienci VALUES (1, 'Anna', 'anna@example.test', '600100200'), (2, 'Jan', 'jan@example.test', '600300400');
    CREATE TABLE ksiazka_adresowa (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), nazwa text, telefon text);
    INSERT INTO ksiazka_adresowa VALUES (1, 1, 'Sylwia', '700800900'), (2, 1, 'ja', '600100200');
    CREATE TABLE paczki (id int PRIMARY KEY, odbiorca text, odbiorca_telefon text);
    INSERT INTO paczki VALUES (10, 'Anna', '600 100 200'), (44, 'Sylwia', '700 800 900');`;

  it('a phone in her address book is the phone of the person in it, and its rows are not hers', async () => {
    await sql(url, SHOP);
    const plan = await run();
    // hers, and apart from it a phone that is somebody else's or a second one of hers: open, never deleted
    expect(openAt(plan, 'paczki')).toMatchObject([
      { reason: 'not_linked', columns: ['odbiorca_telefon'], rows: 1 },
      { reason: 'not_searched', why: 'her_rows', columns: ['odbiorca_telefon'], rows: 1 },
    ]);
    expect(stateOf(plan, 'paczki', 'odbiorca_telefon')).toBe('open');
    // The answer "hers" once took the parcel of Sylwia as well.
    await run({
      dryRun: false,
      places: [{ table: 'paczki', column: 'odbiorca_telefon', answer: 'hers' }],
    });
    expect(await sql(url, 'SELECT id FROM paczki')).toEqual([{ id: 44 }]);
  });

  it('the row that is the person, one for each by a declared key, still tells her address', async () => {
    await sql(
      url,
      `${SHOP} CREATE TABLE profile (klient_id int PRIMARY KEY REFERENCES klienci (id), email_prywatny text);
       INSERT INTO profile VALUES (1, 'ania@dom.example'), (2, 'janek@dom.example');
       CREATE TABLE newsletter (id int PRIMARY KEY, adres text);
       INSERT INTO newsletter VALUES (1, 'ania@dom.example'), (2, 'janek@dom.example');`,
    );
    expect(openAt(await run(), 'newsletter')).toMatchObject([{ rows: 1 }]);
  });

  it('the config may say that a column of her rows holds her own address', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text);
       INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), kontakt text);
       INSERT INTO zamowienia VALUES (1, 1, 'praca@example.test'), (2, 2, 'inny@example.test');
       CREATE TABLE newsletter (id int PRIMARY KEY, adres text);
       INSERT INTO newsletter VALUES (1, 'praca@example.test'), (2, 'inny@example.test');`,
    );
    expect(openAt(await run(), 'newsletter')).toMatchObject([{ why: 'her_rows', rows: 1 }]);
    const said = 'tables: { zamowienia: { personContact: [kontakt] } }\n';
    expect(openAt(await run({ dryRun: true }, said), 'newsletter')).toMatchObject([
      { reason: 'not_linked', columns: ['adres'], rows: 1 },
    ]);
    await expect(
      run({ dryRun: true }, 'tables: { zamowienia: { personContact: [nie_ma] } }\n'),
    ).rejects.toThrow('personContact');
  });

  it('in another schema such a place is named as well', async () => {
    await sql(
      url,
      `${SHOP} CREATE SCHEMA kurier; CREATE TABLE kurier.sms (id int, tresc text);
       INSERT INTO kurier.sms VALUES (1, 'do 700-800-900'), (2, 'nic');`,
    );
    const place = { why: 'her_rows', columns: ['tresc'], rows: 1 };
    expect(openAt(await run(), 'kurier.sms')).toMatchObject([place]);
    // A table that is open for another reason, or for another column, does not swallow it.
    await sql(
      url,
      `ALTER TABLE kurier.sms ADD plik bytea, ADD od text;
       INSERT INTO kurier.sms (id, od) VALUES (3, '600100200');
       INSERT INTO kurier.sms (id, od, tresc) VALUES (4, '600100200', 'o 700800900');`,
    );
    expect(openAt(await run(), 'kurier.sms')).toMatchObject([
      { why: 'type', columns: ['plik'] },
      { reason: 'other_schema', columns: ['od'], rows: 2 },
      place,
    ]);
  });

  it('an empty number beside such a phone does not hide the row', async () => {
    await sql(
      url,
      `${SHOP} CREATE TABLE zgloszenia (id int PRIMARY KEY, kto int, numer text);
       INSERT INTO zgloszenia VALUES (1, NULL, '700800900'), (2, 9, '700800900');`,
    );
    expect(openAt(await run(), 'zgloszenia')).toMatchObject([
      { why: 'her_rows', columns: ['numer'], rows: 2 },
    ]);
  });

  /** One column of her own row beside her phone, and a table without a key that holds its value. */
  const besides = (column: string, type = 'text'): Promise<unknown> =>
    sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, telefon text, ${column} ${type});
       INSERT INTO klienci VALUES (1, '600100200', '700800900'), (2, '600300400', '700900100');
       CREATE TABLE sms (id int PRIMARY KEY, numer_do text); INSERT INTO sms VALUES (1, '700 800 900');`,
    );

  it.each([
    ...['opiekun_telefon', 'telefon_opiekuna', 'kontakt_awaryjny', 'emergency_contact_phone'],
    ...['ice_phone', 'polecajacy_telefon', 'referrer_phone', 'osoba_kontaktowa_telefon'],
    ...['guardianPhone', 'telefon_matki', 'spouse_phone', 'next_of_kin_phone'],
  ])('%s in her own row is the phone of somebody else', async (column) => {
    await besides(`"${column}"`);
    expect(openAt(await run(), 'sms')).toMatchObject([{ why: 'her_rows', rows: 1 }]);
    await run({
      dryRun: false,
      places: [{ table: 'sms', column: 'numer_do', answer: 'hers' }],
    }).catch(() => undefined);
    expect(await sql(url, 'SELECT id FROM sms')).toEqual([{ id: 1 }]);
    const said = `tables: { klienci: { personContact: ['${column}'] } }\n`;
    const [found] = openAt(await run({ dryRun: true }, said), 'sms');
    expect(found?.why).toBeUndefined();
  });

  it.each(['kontakt', 'telefon_kontaktowy', 'telefon_dodatkowy', 'contact_phone', 'tel_domowy'])(
    '%s in her own row is hers',
    async (column) => {
      await besides(column);
      const [found] = openAt(await run(), 'sms');
      expect(found).toMatchObject({ rows: 1 });
      expect(found?.why).toBeUndefined();
    },
  );

  it('the phone of her mother as a number is not hers either', async () => {
    await besides('telefon_matki', 'bigint');
    await sql(url, 'ALTER TABLE sms ALTER numer_do TYPE bigint USING 700800900');
    expect(openAt(await run(), 'sms').filter((u) => u.why !== 'her_rows')).toEqual([]);
  });
});

describe('a column is called searched only when her value was looked for there', () => {
  it('her number in an array of numbers is found', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text);
       INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');
       CREATE TABLE listy (id int PRIMARY KEY, klient_ids bigint[], tag_ids int[]);
       INSERT INTO listy VALUES (10, '{2}', '{1}'), (11, '{2,1}', '{3}'), (12, '{21}', '{4}');
       CREATE TABLE tags (id int PRIMARY KEY, nazwa text); INSERT INTO tags VALUES (1, 'a'), (3, 'b'), (4, 'c');`,
    );
    const r = await run();
    expect(openAt(r, 'listy')).toMatchObject([{ columns: ['klient_ids'], rows: 1 }]);
    // without her number the same column is searched, and nothing is open
    await sql(url, "UPDATE listy SET klient_ids = '{2}' WHERE id = 11");
    const none = await run();
    expect(openAt(none, 'listy')).toEqual([]);
    expect(stateOf(none, 'listy', 'klient_ids')).toBe('searched');
  });

  const FAMILY = `CREATE TABLE klienci (id int PRIMARY KEY, imie_nazwisko text, email text);
    INSERT INTO klienci VALUES (1, 'Barbara Wilk', 'rodzina@example.test'), (2, 'Ola Wilk', 'rodzina@example.test');
    CREATE TABLE ankiety (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), podpis text, odpowiedzi jsonb);
    INSERT INTO ankiety VALUES (13, 1, NULL, '{}');`;

  it('a value that another person has too: the places where it stands are open and named', async () => {
    await sql(
      url,
      `${FAMILY} INSERT INTO ankiety VALUES (14, NULL, NULL, '{"kontakt": "rodzina@example.test"}');
       CREATE TABLE usterki (id int PRIMARY KEY, kontakt text); INSERT INTO usterki VALUES (1, 'nikt');`,
    );
    const r = await run();
    expect(openAt(r, 'ankiety')).toMatchObject([
      { reason: 'not_searched', why: 'same_value', columns: ['odpowiedzi'], rows: 1 },
    ]);
    expect(stateOf(r, 'ankiety', 'odpowiedzi')).toBe('open');
    // looked for as well, and not there: that is searched
    expect(stateOf(r, 'usterki', 'kontakt')).toBe('searched');
    expect(openAt(r, 'usterki').filter((u) => u.reason === 'not_searched')).toEqual([]);
  });

  it('her name in a column of names, in a row that no key gives to anybody', async () => {
    await sql(
      url,
      `${FAMILY} ALTER TABLE ankiety RENAME COLUMN podpis TO imie_nazwisko;
       INSERT INTO ankiety VALUES (15, NULL, ' barbara wilk ', '{}'), (16, NULL, 'Ola Wilk', '{}');`,
    );
    const r = await run();
    expect(openAt(r, 'ankiety')).toMatchObject([
      { reason: 'not_searched', why: 'same_name', columns: ['imie_nazwisko'], rows: 1 },
    ]);
    expect(stateOf(r, 'ankiety', 'imie_nazwisko')).toBe('open');
  });

  describe('a record that a rule keeps says her name, and a key gives it to her', () => {
    /** The commonest shape of a Polish shop: the invoice hangs on the order, and both have to stay. */
    const KEPT = (
      invoice: string,
    ): string => `CREATE TABLE klienci (id int PRIMARY KEY, imie_nazwisko text, email text);
      INSERT INTO klienci VALUES (1, 'Anna Nowak', 'dom@example.test'), (2, 'Jan Nowak', 'dom@example.test'), (3, 'Ewa Lis', 'ewa@example.test');
      CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int REFERENCES klienci (id), adres text);
      INSERT INTO zamowienia VALUES (10, 1, 'x'), (20, 2, 'x'), (30, 3, 'x');
      CREATE TABLE faktury (id int PRIMARY KEY, ${invoice}, nabywca text, nabywca_email text);
      CREATE TABLE pozycje (id int PRIMARY KEY, faktura_id int REFERENCES faktury (id), opis text);`;
    const UNDER_ORDER = 'zamowienie_id int REFERENCES zamowienia (id)';
    const RULES = `tables:
  zamowienia: { retain: { reason: 'Dowód sprzedaży', anonymize: [adres] } }
  faktury: { retain: { reason: 'Podatki' } }\n`;
    const doubts = (r: DeleteResult): unknown[] =>
      (r.uncovered ?? [])
        .filter((u) => u.table !== 'klienci' && u.why !== undefined)
        .map((u) => [u.table, u.why, u.rows]);

    it('an invoice under her kept order, and its lines, are hers and no open place', async () => {
      await sql(
        url,
        `${KEPT(UNDER_ORDER)} INSERT INTO faktury VALUES (1, 10, 'Anna Nowak', 'dom@example.test');
         INSERT INTO pozycje VALUES (1, 1, 'Anna Nowak'), (2, 1, 'dla dom@example.test');`,
      );
      expect(doubts(await run({ dryRun: true }, RULES))).toEqual([]);
      // The same without any rule, where the rows go.
      expect(doubts(await run())).toEqual([]);
    });

    it('an invoice with her own number in it, kept by a rule', async () => {
      await sql(
        url,
        `${KEPT('klient_id int REFERENCES klienci (id)')} INSERT INTO faktury VALUES (1, 1, 'Anna Nowak', 'dom@example.test');
         INSERT INTO pozycje VALUES (1, 1, 'Anna Nowak');`,
      );
      expect(doubts(await run({ dryRun: true }, RULES))).toEqual([]);
    });

    it("her name under another customer's order is a place: somebody bought for her", async () => {
      await sql(
        url,
        `${KEPT(UNDER_ORDER)} INSERT INTO faktury VALUES (3, 30, 'Anna Nowak', 'ewa@example.test');`,
      );
      expect(doubts(await run({ dryRun: true }, RULES))).toEqual([['faktury', 'same_name', 1]]);
    });

    it('a value of two people under the order of the other one is his, and under a third one a place', async () => {
      await sql(
        url,
        `${KEPT(UNDER_ORDER)} INSERT INTO faktury VALUES (2, 20, 'Jan Nowak', 'dom@example.test');
         INSERT INTO pozycje VALUES (1, 2, 'dla dom@example.test');`,
      );
      expect(doubts(await run({ dryRun: true }, RULES))).toEqual([]);
      await sql(url, "INSERT INTO faktury VALUES (3, 30, 'Ewa Lis', 'dom@example.test')");
      expect(doubts(await run({ dryRun: true }, RULES))).toEqual([['faktury', 'same_value', 1]]);
    });
  });

  describe('a column that "never names a person", beside one that says of whom the number is', () => {
    const TICKETS = `CREATE TABLE klienci (id int PRIMARY KEY, email text);
      INSERT INTO klienci VALUES (1, 'anna@example.test'), (2, 'jan@example.test');
      CREATE TABLE wiadomosci (id int PRIMARY KEY, autor_typ text, autor_id int, tresc text);`;
    const NEVER =
      "tables: { wiadomosci: { notPerson: [{ column: autor_id, reason: 'konsultant' }] } }\n";

    it('her own rows stay named, those of the employee with her number do not', async () => {
      await sql(
        url,
        `${TICKETS} INSERT INTO wiadomosci VALUES (22, 'pracownik', 1, 'x'), (23, 'klient', 1, 'y'), (24, 'klient', 2, 'z');`,
      );
      const r = await run({ dryRun: true }, NEVER);
      expect(openAt(r, 'wiadomosci')).toMatchObject([
        { reason: 'not_searched', why: 'set_aside', columns: ['autor_id'], rows: 1 },
      ]);
      expect(stateOf(r, 'wiadomosci', 'autor_id')).toBe('open');
      await sql(url, 'DELETE FROM wiadomosci WHERE id = 23');
      const none = openAt(await run({ dryRun: true }, NEVER), 'wiadomosci');
      expect(none.filter((u) => u.why !== undefined)).toEqual([]);
    });

    it('where no kind is called like the table of people, every row with her number is named', async () => {
      await sql(
        url,
        `${TICKETS} INSERT INTO wiadomosci VALUES (22, 'P', 1, 'x'), (23, 'K', 1, 'y');`,
      );
      expect(openAt(await run({ dryRun: true }, NEVER), 'wiadomosci')).toMatchObject([
        { why: 'set_aside', rows: 2 },
      ]);
    });
  });
});
