/**
 * A list that everybody shares is no person. In a PrestaShop the address of a customer "concerned other
 * people" because it lies in a country, and her carts because they have a language. A real person behind a
 * key stays a question, also in a table whose name nobody knows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PostgresConnector,
  loadEngineContext,
  parseConnectorConfig,
  type DeleteResult,
  type ExportResult,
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

const engine = (yaml: string, table: string): PostgresConnector =>
  new PostgresConnector({
    config: parseConnectorConfig(
      `version: 1\nconnector: postgres\nsubject: { table: ${table}, key: id }\n${yaml}`,
      CONNECTOR_YAML,
    ).config,
    url,
    pii: { ...pii, datamap: undefined },
  });
const plan = (yaml = '', table = 'customers'): Promise<DeleteResult> =>
  engine(yaml, table).delete('1', 'delete', { dryRun: true });
const copy = (yaml = '', table = 'customers'): Promise<ExportResult> =>
  engine(yaml, table).export('1', { dryRun: true });
const going = (r: DeleteResult): Record<string, number> =>
  Object.fromEntries(r.steps.filter((s) => s.action === 'delete').map((s) => [s.table, s.rows]));
const shared = (r: DeleteResult): string[] =>
  (r.decisions ?? []).flatMap((d) =>
    d.kind === 'shared' ? [`${d.table}.${d.keys.join('+')}`] : [],
  );
/** Nothing is asked, nothing is open, and the copy is whole. */
const settled = async (yaml = '', table = 'customers'): Promise<DeleteResult> => {
  const r = await plan(yaml, table);
  expect(r.decisions ?? []).toEqual([]);
  expect(r.uncovered ?? []).toEqual([]);
  const c = await copy(yaml, table);
  expect(c.decisions ?? []).toEqual([]);
  expect(c.uncovered ?? []).toEqual([]);
  expect(c.complete).toBe(true);
  return r;
};

const PEOPLE = `CREATE TABLE customers (id int PRIMARY KEY, email varchar(190));
  INSERT INTO customers VALUES (1, 'anna@example.test'), (2, 'b@example.test');`;
const shop = (keys: boolean): string => `${PEOPLE}
  CREATE TABLE zones (id int PRIMARY KEY, name varchar(50)); INSERT INTO zones VALUES (1, 'Europe');
  CREATE TABLE countries (id int PRIMARY KEY, zone_id int ${keys ? 'REFERENCES zones (id)' : ''}, iso varchar(3)); INSERT INTO countries VALUES (14, 1, 'PL');
  CREATE TABLE addresses (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), country_id int ${keys ? 'REFERENCES countries (id)' : ''}, street varchar(90));
  INSERT INTO addresses VALUES (5, 1, 14, 'Polna 1'), (6, 2, 14, 'Lesna 2');`;
/** Her order 10 and his 20, both with row 7 of another table. */
const orders = (other: string, column: string, key = `REFERENCES ${other} (id)`): string =>
  `CREATE TABLE orders (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), ${column} int ${key});
   INSERT INTO orders VALUES (10, 1, 7), (20, 2, 7);`;

describe('a list that many share leads to nobody', () => {
  it.each([
    ['E: no key declared', shop(false), ''],
    ['E3: declared keys', shop(true), ''],
    [
      'E2: the config says that the zones hold nobody',
      shop(false),
      "unrelatedTables: { zones: { reason: 'strefy', columns: [id, name] } }\n",
    ],
  ])('%s: her address is hers', async (_name, ddl, yaml) => {
    await sql(url, ddl);
    const r = await settled(yaml);
    expect(going(r)).toEqual({ addresses: 1, customers: 1 });
    // Not asked about, and not passed over either. What the config says about a table stands there.
    expect([r.lists, (await copy(yaml)).lists]).toEqual(
      yaml === '' ? [['zones'], ['zones']] : [undefined, undefined],
    );
  });

  it('a shop with a Polish schema', async () => {
    await sql(
      url,
      `CREATE TABLE klienci (id int PRIMARY KEY, email text, jezyk_id int); INSERT INTO klienci VALUES (1, 'ola@example.test', 3), (2, 'jan@example.test', 3);
       CREATE TABLE kraje (id int PRIMARY KEY, nazwa text); INSERT INTO kraje VALUES (3, 'Polska');
       CREATE TABLE jezyki (id int PRIMARY KEY, nazwa text); INSERT INTO jezyki VALUES (3, 'polski');
       CREATE TABLE waluty (id int PRIMARY KEY, nazwa text, kraj_id int); INSERT INTO waluty VALUES (3, 'zloty', 3);
       CREATE TABLE wojewodztwa (id int PRIMARY KEY, nazwa text, kraj_id int REFERENCES kraje (id)); INSERT INTO wojewodztwa VALUES (3, 'pomorskie', 3);
       CREATE TABLE statusy (id int PRIMARY KEY, nazwa text); INSERT INTO statusy VALUES (3, 'nowe');
       CREATE TABLE adresy (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), wojewodztwo_id int, kraj_id int REFERENCES kraje (id), ulica text); INSERT INTO adresy VALUES (5, 1, 3, 3, 'Polna 1'), (6, 2, 3, 3, 'Lesna 2');
       CREATE TABLE zamowienia (id int PRIMARY KEY, klient_id int NOT NULL REFERENCES klienci (id), adres_id int REFERENCES adresy (id), status_id int REFERENCES statusy (id), waluta_id int REFERENCES waluty (id), jezyk_id int); INSERT INTO zamowienia VALUES (10, 1, 5, 3, 3, 3), (20, 2, 6, 3, 3, 3);`,
    );
    expect(going(await settled('', 'klienci'))).toEqual({ zamowienia: 1, adresy: 1, klienci: 1 });
  });

  it('the number of a tax is no tax number of a person', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE ps_tax (id_tax int PRIMARY KEY, active int); INSERT INTO ps_tax VALUES (7, 1);
       CREATE TABLE ps_shop (id_shop int PRIMARY KEY, active int);
       CREATE TABLE ps_tax_rule (id_tax_rule int PRIMARY KEY, id_tax int); INSERT INTO ps_tax_rule VALUES (7, 7);
       ${orders('ps_tax_rule', 'id_tax_rule', 'REFERENCES ps_tax_rule (id_tax_rule)')}`,
    );
    expect(going(await settled())).toEqual({ orders: 1, customers: 1 });
  });

  it('H: an employee in the same country says nothing about her address', async () => {
    await sql(
      url,
      `${shop(true)} CREATE TABLE employees (id int PRIMARY KEY, lastname text, country_id int REFERENCES countries (id)); INSERT INTO employees VALUES (3, 'Kowal', 14);`,
    );
    const r = await plan();
    expect(shared(r)).toEqual([]);
    expect(going(r)).toEqual({ addresses: 1, customers: 1 });
  });
});

describe('a person behind the key stays a question', () => {
  it('F: a cart that names another customer', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE carts (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), gift_for int REFERENCES customers (id));
       INSERT INTO carts VALUES (1, 1, 2), (2, 1, NULL);`,
    );
    const r = await plan();
    expect(shared(r)).toEqual(['carts.gift_for']);
    expect(going(r).carts).toBe(1);
  });

  it.each([
    ['the role is the name of the table', 'agents', 'name text', "'Kowal'"],
    ['a role that only the rules know', 'visitors', 'name text', "'Kowal'"],
    ['a role that only its form shows', 'salesmen', 'name text', "'Kowal'"],
    ['the same in Polish', 'polecajacy', 'name text', "'Kowal'"],
    ['a side of a contract', 'strony', 'name text', "'Kowal'"],
    ['the same in English', 'parties', 'name text', "'Kowal'"],
    ['a family', 'family', 'name text', "'Kowal'"],
    ['victims', 'ofiary', 'name text', "'Kowal'"],
    ['a column that is only for people', 'podopieczni', 'nazwisko text', "'Kowal'"],
    ['a first name', 'spis', 'imie text', "'Jan'"],
    ['a whole name', 'spis', 'full_name text', "'Jan Kowal'"],
    ['a name with a birth date', 'spis', 'name text, birth_date date', "'Kowal', '1980-01-01'"],
    ['a name with an e-mail', 'spis', 'name text, email text', "'Kowal', 'k@example.test'"],
    ['a name with a phone', 'spis', 'name text, telefon text', "'Kowal', '600100200'"],
    ['a name with a street', 'spis', 'name text, ulica text', "'Kowal', 'Polna 1'"],
    ['a name with a login', 'spis', 'name text, login text, password text', "'K', 'k', 'x'"],
    ['a number of the state', 'spis', 'pesel text', "'80010112345'"],
  ])('%s: %s (id, %s)', async (_why, table, columns, values) => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE ${table} (id int PRIMARY KEY, ${columns}); INSERT INTO ${table} VALUES (7, ${values});
       ${orders(table, 'x_id')}`,
    );
    const r = await plan();
    expect(shared(r)).toEqual(['orders.x_id']);
    expect(going(r).orders).toBe(0);
  });

  it.each(['opiekun_id', 'created_by', 'seller_id'])(
    'a list of names under a key called %s',
    async (column) => {
      await sql(
        url,
        `${PEOPLE} CREATE TABLE spis (id int PRIMARY KEY, name text); INSERT INTO spis VALUES (7, 'Kowal'); ${orders('spis', column)}`,
      );
      expect(shared(await plan())).toEqual([`orders.${column}`]);
    },
  );

  it('the config does not turn a salesperson into nobody', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE agents (id int PRIMARY KEY, name text); INSERT INTO agents VALUES (7, 'Kowal'); ${orders('agents', 'agent_id')}`,
    );
    const yaml = "unrelatedTables: { agents: { reason: 'x', columns: [id, name] } }\n";
    expect(shared(await plan(yaml))).toEqual(['orders.agent_id']);
  });

  it('an employee with only a name under an order: hers, as before', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE employees (id int PRIMARY KEY, name text); INSERT INTO employees VALUES (7, 'Kowal'); ${orders('employees', 'employee_id')}`,
    );
    const r = await plan();
    expect(shared(r)).toEqual([]);
    expect(going(r).orders).toBe(1);
  });

  it('a list that belongs to one person: his own group above her row', async () => {
    await sql(
      url,
      `${PEOPLE} CREATE TABLE kategorie (id int PRIMARY KEY, nazwa text, customer_id int REFERENCES customers (id)); INSERT INTO kategorie VALUES (7, 'moje', 2); ${orders('kategorie', 'kategoria_id')}`,
    );
    expect(shared(await plan())).toEqual(['orders.kategoria_id']);
  });
});

describe('a small number that only happens to equal hers', () => {
  const currencies = (column: string): string =>
    `${PEOPLE} CREATE TABLE currencies (id int PRIMARY KEY, iso text, "${column}" int); INSERT INTO currencies VALUES (7, 'PLN', 1); ${orders('currencies', 'currency_id')}`;

  it('G: is named, stops no copy and keeps nothing open', async () => {
    await sql(url, currencies('decimals'));
    const chance = [{ table: 'currencies', columns: ['decimals'] }];
    expect((await settled()).byChance).toEqual(chance);
    expect((await copy()).byChance).toEqual(chance);
  });

  it.each(
    (
      'klient owner user salon_id id_salon dotyczy wystawil polecajacy skladajacy wnioskujacy wysylajacy ' +
      'placacy zamawial zapisany patron submitted kto dla ref strona'
    ).split(' '),
  )('a column called %s stays a question', async (column) => {
    await sql(url, currencies(column));
    const r = await plan();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'currencies', columns: [column], rows: 1 }),
    );
    expect(r.byChance).toBeUndefined();
  });

  it('so does the number of a customer, and a person where the shop writes 0 for nobody', async () => {
    await sql(url, currencies('klient_nr'));
    expect((await plan()).uncovered).toContainEqual(
      expect.objectContaining({ table: 'currencies', columns: ['klient_nr'] }),
    );
    await sql(
      url,
      `DROP TABLE orders, currencies, customers; ${currencies('polecajacy')} INSERT INTO currencies VALUES (8, 'EUR', 0);`,
    );
    const r = await plan();
    expect(r.uncovered).toContainEqual(
      expect.objectContaining({ table: 'currencies', columns: ['polecajacy'], rows: 1 }),
    );
    expect(r.byChance).toBeUndefined();
  });

  it.each(['responsible', 'accountable'])(
    '%s is somebody, also with nothing but 0 and 1',
    async (c) => {
      await sql(url, `${currencies(c)} INSERT INTO currencies VALUES (8, 'EUR', 0);`);
      const r = await plan();
      expect(r.uncovered).toContainEqual(
        expect.objectContaining({ table: 'currencies', columns: [c], rows: 1 }),
      );
      expect(r.byChance).toBeUndefined();
    },
  );

  it('a flag is chance while it holds only yes and no', async () => {
    for (const [other, chance] of [
      [0, [{ table: 'currencies', columns: ['recyclable'] }]],
      [5, undefined],
    ] as const) {
      await sql(
        url,
        `DROP TABLE IF EXISTS orders, currencies, customers; ${currencies('recyclable')} INSERT INTO currencies VALUES (8, 'EUR', ${other});`,
      );
      const r = await plan();
      expect([other, r.byChance]).toEqual([other, chance]);
      expect([other, (r.uncovered ?? []).some((u) => u.table === 'currencies')]).toEqual([
        other,
        chance === undefined,
      ]);
    }
  });

  it('so does a number too long for chance, and a table that leads to a person', async () => {
    await sql(
      url,
      `CREATE TABLE customers (id int PRIMARY KEY, email text); INSERT INTO customers VALUES (1, 'a@example.test'), (48213, 'b@example.test');
       CREATE TABLE currencies (id int PRIMARY KEY, decimals int); INSERT INTO currencies VALUES (7, 48213);
       CREATE TABLE carts (id int PRIMARY KEY, customer_id int REFERENCES customers (id), recyclable int); INSERT INTO carts VALUES (3, 48213, 1);`,
    );
    const open = async (who: string): Promise<unknown> =>
      (await engine('', 'customers').delete(who, 'delete', { dryRun: true })).uncovered?.map(
        (u) => [u.table, u.columns],
      );
    expect(await open('48213')).toEqual([['currencies', ['decimals']]]);
    expect(await open('1')).toEqual([['carts', ['recyclable']]]);
  });
});

it('a list nobody points at may be a guest book, so somebody looks at it once', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE goscinna (id int PRIMARY KEY, name text); INSERT INTO goscinna VALUES (1, 'Anna');`,
  );
  expect((await plan()).uncovered).toEqual([
    { table: 'goscinna', reason: 'not_linked', columns: ['name'] },
  ]);
});

it('who typed a country in is nobody behind an address there, but is behind his own category', async () => {
  for (const [list, asked] of [
    ['countries', []],
    ['kategorie', ['orders.x_id']],
  ] as const) {
    await sql(
      url,
      `DROP TABLE IF EXISTS orders, countries, customers; ${PEOPLE} CREATE TABLE ${list} (id int PRIMARY KEY, name text, created_by int REFERENCES customers (id)); INSERT INTO ${list} VALUES (7, 'x', 2); ${orders(list, 'x_id')}`,
    );
    expect([list, shared(await plan())]).toEqual([list, [...asked]]);
  }
});

it('the one who typed a tax of a user in is the one it is about, whatever list has the same word', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE ps_tax (id int PRIMARY KEY, created_by int REFERENCES customers (id)); INSERT INTO ps_tax VALUES (7, 2);
     CREATE TABLE ps_shop (id int PRIMARY KEY); CREATE TABLE ps_lang (id int PRIMARY KEY); CREATE TABLE ps_zone (id int PRIMARY KEY); CREATE TABLE ps_gender (id int PRIMARY KEY);
     CREATE TABLE ps_state (id int PRIMARY KEY); CREATE TABLE ps_group (id int PRIMARY KEY);
     CREATE TABLE user_taxes (id int PRIMARY KEY, created_by int REFERENCES customers (id)); INSERT INTO user_taxes VALUES (7, 2);
     ${orders('user_taxes', 'x_id')}
     CREATE TABLE payments (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), tax int REFERENCES ps_tax (id)); INSERT INTO payments VALUES (1, 1, 7);`,
  );
  // Seven of eleven tables begin with ps_: that is the word of the program, and `user_` is not.
  const r = await plan();
  expect(shared(r)).toEqual(['orders.x_id']);
  expect(going(r).payments).toBe(1);
});

it.each([
  ['klienci', 'klient', ['podatki', 'adresy', 'zgody']],
  ['users', 'user', ['taxes', 'countries', 'orders']],
])(
  'where most tables begin with the word for a person (%s), %s_ is no prefix of a program',
  async (people, word, [list = '', ...more]) => {
    await sql(
      url,
      `CREATE TABLE ${people} (id int PRIMARY KEY, email text); INSERT INTO ${people} VALUES (1, 'anna@example.test'), (2, 'b@example.test');
       CREATE TABLE ${word}_${list} (id int PRIMARY KEY, created_by int REFERENCES ${people} (id)); INSERT INTO ${word}_${list} VALUES (7, 2);
       ${more.map((t) => `CREATE TABLE ${word}_${t} (id int PRIMARY KEY);`).join(' ')}
       CREATE TABLE wizyty (id int PRIMARY KEY, ${word}_id int NOT NULL REFERENCES ${people} (id), x_id int REFERENCES ${word}_${list} (id)); INSERT INTO wizyty VALUES (1, 1, 7);`,
    );
    const r = await plan('', people);
    expect(shared(r)).toEqual(['wizyty.x_id']);
    expect(going(r).wizyty).toBe(0);
  },
);

it('a row with nothing but a country that somebody else typed in is a question that shows this key', async () => {
  for (const [who, typedBy] of [
    [2, ['kraje.created_by']],
    ['NULL', undefined],
  ] as const) {
    await sql(
      url,
      `DROP TABLE IF EXISTS wpisy, kraje, customers; ${PEOPLE} CREATE TABLE kraje (id int PRIMARY KEY, nazwa text, created_by int REFERENCES customers (id)); INSERT INTO kraje VALUES (3, 'x', ${who});
       CREATE TABLE wpisy (id int PRIMARY KEY, kraj_id int REFERENCES kraje (id), tresc text); INSERT INTO wpisy VALUES (1, 3, 'pisala anna@example.test');`,
    );
    const open = (await plan()).uncovered?.filter((u) => u.table === 'wpisy') ?? [];
    expect([who, open.length, open[0]?.rows, open[0]?.theirs, open[0]?.typedBy]).toEqual([
      who,
      1,
      1,
      undefined,
      typedBy,
    ]);
  }
});

it('a carrier with a phone of its own is asked about, as one with a surname is', async () => {
  for (const [column, asked] of [
    ['phone', ['orders.x_id']],
    ['nazwisko', ['orders.x_id']],
  ] as const) {
    await sql(
      url,
      `DROP TABLE IF EXISTS orders, carriers, customers; ${PEOPLE} CREATE TABLE carriers (id int PRIMARY KEY, name text, ${column} text); INSERT INTO carriers VALUES (7, 'x', 'y'); ${orders('carriers', 'x_id')}`,
    );
    expect([column, shared(await plan())]).toEqual([column, [...asked]]);
  }
});

it('zero instead of NULL is a number like any other', async () => {
  await sql(
    url,
    `${PEOPLE} CREATE TABLE zones (id int PRIMARY KEY, name text); INSERT INTO zones VALUES (0, 'brak'), (1, 'x');
     CREATE TABLE addresses (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers (id), zone_id int, owner_id int); INSERT INTO addresses VALUES (5, 1, 0, 0), (6, 1, 1, NULL);`,
  );
  // A zone 0 is a zone. An owner 0 is a person nobody can name, so it is asked about as before.
  const r = await plan();
  expect(shared(r)).toEqual(['addresses.owner_id']);
  expect(going(r).addresses).toBe(1);
});

// A known limit (engine.md): with the key declared the row is a question, and without it nothing says so.
it('another customer in a second column is asked about where the config declares that key', async () => {
  await sql(
    url,
    `${PEOPLE}
     CREATE TABLE darowizny (id int PRIMARY KEY, klient_id int REFERENCES customers (id), klient_polecajacy_id int);
     INSERT INTO darowizny VALUES (1, 1, 2), (2, 1, 1);`,
  );
  expect(shared(await plan())).toEqual([]);
  expect(
    shared(
      await plan(
        'tables: { darowizny: { foreignKeys: [{ column: klient_polecajacy_id, references: customers.id }] } }',
      ),
    ),
  ).toEqual(['darowizny.klient_polecajacy_id']);
});
