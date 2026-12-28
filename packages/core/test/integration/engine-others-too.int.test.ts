/**
 * The guard behind every answer: a row that no key gives to her is not deleted as hers when somebody else's e-mail
 * or phone is in it. One mail went to three people, and "to jej dane" deleted it for all of them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteOptions,
  type DeleteResult,
} from '../../src/engine/index.js';
import { contactsOfCell } from '../../src/engine/foreign-contacts.js';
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
const run = (
  options: DeleteOptions = { dryRun: true },
  more = '',
  mode: 'delete' | 'anonymize' = 'delete',
): Promise<DeleteResult> =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: klienci, key: id }\n${more}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  }).delete('1', mode, options);
const hers = (table: string, column: string): DeleteOptions => ({
  dryRun: false,
  places: [{ table, column, answer: 'hers' }],
});
const openAt = (r: DeleteResult, table: string) =>
  (r.uncovered ?? []).filter((u) => u.table === table);
const ids = async (table: string): Promise<unknown[]> =>
  (await sql(url, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r['id']);
const PEOPLE = `CREATE TABLE klienci (id int PRIMARY KEY, imie text, email text, telefon text, telefon_matki text);
  INSERT INTO klienci VALUES (1, 'Anna', 'anna@example.test', '600 100 200', '600 999 888'), (2, 'Jan', 'jan@example.test', '600 300 400', NULL);`;

describe('a row that also holds the address of somebody else stays', () => {
  const MAILS = `${PEOPLE} CREATE TABLE poczta (id int PRIMARY KEY, nadawca text, adresaci text[], tresc text);
    INSERT INTO poczta VALUES (1, 'sklep@sklep.test', '{anna@example.test}', 'x'), (2, 'sklep@sklep.test', '{Anna@Example.test,obcy@example.test}', 'x'),
      (3, 'sklep@sklep.test', '{jan@example.test,anna@example.test}', 'x'), (4, 'sklep@sklep.test', '{jan@example.test}', 'x'), (5, 'sklep@sklep.test', '{ewa@example.test}', 'x');`;

  it.each(['delete', 'anonymize'] as const)(
    'said before the answer, and kept after it: %s',
    async (mode) => {
      await sql(url, MAILS);
      expect(openAt(await run(undefined, '', mode), 'poczta')).toMatchObject([
        { columns: ['adresaci'], rows: 3, withOthers: 2 },
      ]);
      const done = await run(hers('poczta', 'adresaci'), '', mode);
      expect(await ids('poczta')).toEqual([2, 3, 4, 5]);
      expect(openAt(done, 'poczta')).toEqual([
        { table: 'poczta', reason: 'not_searched', why: 'others_too', rows: 2, of: 3 },
      ]);
    },
  );

  it('the address of the shop in every row is nobody else, and her own in another spelling is hers', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE sms (id int PRIMARY KEY, od text, tresc jsonb);
       INSERT INTO sms SELECT g, 'biuro@sklep.test', '{}' FROM generate_series(10, 20) g;
       INSERT INTO sms VALUES (1, 'biuro@sklep.test', '{"do": "+48600100200", "mail": "anna@example.test"}'), (2, 'biuro@sklep.test', '{"do": "600-100-200", "kopia": "600-300-400"}');`,
    );
    await run(hers('sms', 'tresc'));
    expect((await ids('sms')).slice(0, 2)).toEqual([2, 10]);
  });

  it('a row below it that names somebody else keeps the row above', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE watki (id int PRIMARY KEY, email text); INSERT INTO watki VALUES (1, 'anna@example.test'), (2, 'anna@example.test');
       CREATE TABLE wpisy (id int PRIMARY KEY, watek_id int NOT NULL REFERENCES watki (id), tresc text);
       INSERT INTO wpisy VALUES (1, 1, 'dzień dobry'), (2, 2, 'proszę pisać do obcy@example.test');`,
    );
    const done = await run(hers('watki', 'email'));
    expect([await ids('watki'), await ids('wpisy')]).toEqual([[2], [2]]);
    expect(openAt(done, 'wpisy')).toMatchObject([{ why: 'others_too', rows: 1 }]);
    expect(openAt(done, 'watki')).toMatchObject([{ heldBelow: true, rows: 1 }]);
  });

  it('an owner of the config over an e-mail is an answer too; a key to the person is none', async () => {
    const LOG = `${PEOPLE} CREATE TABLE zgloszenia (id int PRIMARY KEY, email text, klient_id int, kopia_do text);
      INSERT INTO zgloszenia VALUES (1, 'anna@example.test', 1, NULL), (2, 'anna@example.test', 1, 'obcy@example.test');`;
    await sql(url, LOG);
    const byMail =
      'tables: { zgloszenia: { owner: email, foreignKeys: [{ column: email, references: klienci.email }] } }\n';
    const done = await run({ dryRun: false }, byMail);
    expect(await ids('zgloszenia')).toEqual([2]);
    expect(openAt(done, 'zgloszenia')).toContainEqual(
      expect.objectContaining({ why: 'others_too', rows: 1, of: 2 }),
    );
    url = await harness.newDatabase();
    await sql(url, LOG);
    await run(
      { dryRun: false },
      'tables: { zgloszenia: { owner: klient_id, foreignKeys: [{ column: klient_id, references: klienci.id }] } }\n',
    );
    expect(await ids('zgloszenia')).toEqual([]);
  });
});

/** One kind of column: how it is made, and a cell with these addresses in it. */
const COLUMNS: Record<string, { type: string; cell: (values: string[]) => string }> = {
  'a text': { type: 'text', cell: (v) => v.join(', ') },
  'a longer text': { type: 'text', cell: (v) => `Wysłano do ${v.join(' oraz ')}, dziękujemy.` },
  'an array': { type: 'text[]', cell: (v) => `{${v.map((x) => `"${x}"`).join(',')}}` },
  json: { type: 'jsonb', cell: (v) => JSON.stringify({ do: v, nr: 12 }) },
  'JSON in a text': { type: 'text', cell: (v) => JSON.stringify([{ kontakt: v.join(';') }]) },
  'a varchar': { type: 'varchar(300)', cell: (v) => v.join(' ') },
};
const HERS = [
  'anna@example.test',
  'ANNA@example.test',
  '600100200',
  '+48 600 100 200',
  '600-100-200',
];
const OTHERS = [
  'obcy@example.test',
  'jan@example.test',
  '+48 700 800 900',
  '700-800-900',
  '700 800 900',
  '0048 700 800 900',
];

describe('random rows with one, two, own and foreign addresses', () => {
  /** The same numbers in every run, and another shop for each seed. */
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  it.each(
    Object.entries(COLUMNS).flatMap(([name, c]) => [1, 2, 3].map((n) => [name, n, c] as const)),
  )(
    '%s, shop %i: exactly the rows without a foreign address go',
    async (_, seed, { type, cell }) => {
      const next = random(seed * 7919);
      const pick = (list: string[]): string => list[Math.floor(next() * list.length)] ?? '';
      const rows = Array.from({ length: 24 }, (_x, i) => {
        const own = next() < 0.75;
        const values = [
          ...(own ? [pick(HERS)] : []),
          ...(next() < 0.45 || !own ? [pick(OTHERS)] : []),
          ...(next() < 0.2 ? [pick(own ? HERS : OTHERS)] : []),
        ].sort(() => next() - 0.5);
        return { id: i + 1, values };
      });
      await sql(
        url,
        `${PEOPLE} CREATE TABLE dziennik (id int PRIMARY KEY, wpis ${type}); ${rows
          .map((r) => `INSERT INTO dziennik VALUES (${r.id}, '${cell(r.values)}');`)
          .join(' ')}`,
      );
      await run(hers('dziennik', 'wpis'));
      const left = await ids('dziennik');
      const foreign = rows.filter((r) => r.values.some((v) => OTHERS.includes(v))).map((r) => r.id);
      // Nobody else ever loses a row, whatever the search found; and hers alone go.
      expect(left).toEqual(foreign);
    },
  );
});

describe('told by form', () => {
  it.each([
    ['jan@x.pl i ewa@x.pl', 'tresc', 'text', ['jan@x.pl', 'ewa@x.pl']],
    ['jan%40x.pl', 'link', 'text', ['jan@x.pl']],
    ['tel. 600700800', 'opis', 'text', ['600700800']],
    ['{600700800,"+48 700 800 900"}', 'telefony', '_text', ['600700800', '700800900']],
    ['{"phone": 600700800, "order": 600700801}', 'dane', 'jsonb', ['600700800']],
    ['600700800', 'telefon', 'int8', ['600700800']],
    // No phone: an order, a tax number, a day, a computer, an amount.
    ['600700800', 'numer_zamowienia', 'text', []],
    ['zamówienie 600700800', 'opis', 'text', []],
    ['525-000-22-83', 'nip', 'text', []],
    ['2026-12-28 10', 'dzien', 'text', []],
    ['192.168.100.200', 'adres_ip', 'text', []],
    ['1 234 567,89', 'kwota', 'text', []],
  ])('%s in %s', (text, column, type, found) => {
    expect(contactsOfCell(text, column, type)).toEqual(found);
  });
});

it('every pair and triple of written addresses, one behind the other: no foreign one is missed', () => {
  const all = [...HERS, ...OTHERS];
  const same = (v: string): string =>
    v.includes('@') ? v.toLowerCase() : v.replace(/\D/g, '').slice(-9);
  const missed: string[] = [];
  for (const a of all)
    for (const b of all)
      for (const c of [undefined, ...all])
        for (const between of [' ', ', ', '; ', '/', '\n', '|']) {
          const list = [a, b, ...(c === undefined ? [] : [c])];
          const found = contactsOfCell(list.join(between), 'wpis', 'text');
          for (const v of list)
            if (OTHERS.includes(v) && !found.includes(same(v))) missed.push(list.join(between));
        }
  expect(missed).toEqual([]);
});

describe('versions of her own card', () => {
  const HISTORY = `${PEOPLE} CREATE TABLE uzytkownicy (id int PRIMARY KEY, login text); INSERT INTO uzytkownicy VALUES (7, 'recepcja');
    CREATE TABLE klienci_historia (history_id int PRIMARY KEY, id int NOT NULL, imie text, email text, telefon text, telefon_matki text, history_date timestamptz, history_type text, history_user_id int REFERENCES uzytkownicy (id));
    INSERT INTO klienci_historia VALUES (1, 1, 'Anna', 'stary@example.test', '600 100 200', NULL, now(), '+', 7), (2, 1, 'Anna', 'anna@example.test', '600 100 200', NULL, now(), '~', 7), (3, 2, 'Jan', 'jan@example.test', NULL, NULL, now(), '+', 7);`;

  it('are found by her key and called hers, not rows of other people', async () => {
    await sql(url, HISTORY);
    const [found, ...rest] = openAt(await run(), 'klienci_historia');
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ reason: 'looks_linked', rows: 2 });
    expect(found?.columns).toContain('id');
    expect(found?.theirs).toBeUndefined();
  });
});

describe('what a shop books is asked about', () => {
  it.each(['sales', 'sale_items', 'sprzedaz', 'transactions'])('%s', async (table) => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE ${table} (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO ${table} VALUES (1, 1);`,
    );
    expect((await run()).decisions).toContainEqual(
      expect.objectContaining({ kind: 'retention', table, record: 'accounting', rows: 1 }),
    );
  });
  // A payment hangs on its order: "keep" would keep the order and her own card in the commonest shop.
  it.each(['payments', 'platnosci', 'payment_methods', 'sales_regions', 'zamowienia'])(
    'not %s',
    async (table) => {
      await sql(
        url,
        `${PEOPLE} CREATE TABLE ${table} (id int PRIMARY KEY, klient_id int REFERENCES klienci (id)); INSERT INTO ${table} VALUES (1, 1);`,
      );
      expect((await run()).decisions ?? []).toEqual([]);
    },
  );
});
