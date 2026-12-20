// Nothing is passed over: in a table about people every column is told, any other table waits for one
// decision. A command that changes data does not take that list for a list of personal data.
import { describe, expect, it } from 'vitest';
import {
  compileRuleSet,
  judgeFields,
  judgeTable,
  createDataMap,
  parseDataMap,
  reopened,
  serializeDataMap,
  settledTypes,
  loadDefaultRules,
  parsePrisma,
  parseSql,
  resolveConfig,
} from '../src/index.js';

const config = { ruleSet: compileRuleSet(loadDefaultRules()), minConfidence: 0.5, overrides: {} };
const columnsOf = (specs: string[]) =>
  specs.map((s) => {
    const [name = '', type = 'text'] = s.split(':');
    return { name, type };
  });
const scan = (
  table: string,
  ...specs: (string | { overrides: Record<string, { ignore: true }> })[]
) => {
  const names = specs.filter((s): s is string => typeof s === 'string');
  const more = specs.find((s) => typeof s !== 'string');
  const fields = columnsOf(names).map(({ name, type }, i) => ({
    entity: table,
    field: name,
    rawType: type,
    source: 'sql' as const,
    location: { file: 'a.sql', line: i + 1 },
  }));
  const { found, toCheck, notAssessed, passedOver } = judgeFields(fields, { ...config, ...more });
  return {
    found: found.map((f) => f.field),
    asked: toCheck.map((f) => f.field),
    tables: notAssessed.map(({ table, columns }) => ({ table, columns })),
    /** Only where there is one: most of these tests are about the other three answers. */
    ...(passedOver.some((p) => p.as === 'record') && {
      record: passedOver.filter((p) => p.as === 'record').flatMap((p) => p.columns),
    }),
  };
};

/** A whole schema: what is asked about, what waits, and what was passed over. */
const all = (sql: string) => {
  const r = judgeFields(parseSql([{ path: 'a.sql', content: sql }]), config);
  return {
    asked: r.toCheck.map((f) => f.id),
    tables: r.notAssessed.map((t) => t.table),
    passed: r.passedOver.map((p) => `${p.as} ${p.table}: ${p.columns.join(', ')}`),
  };
};

describe('a table about people', () => {
  it('one finding, one question or one key to a person is enough, then every column is told', () => {
    expect(scan('wpisy_qx', 'email', 'pokoj', 'kwota:numeric', 'rola')).toMatchObject({
      found: ['email'],
      asked: ['pokoj', 'rola'],
    });
    // the amount is told as well, with the record and not as a question
    expect(scan('wpisy_qx', 'pacjent_id:int', 'pokoj', 'kwota:numeric')).toMatchObject({
      asked: ['pokoj'],
      record: ['kwota'],
    });
    // the name says nothing, the schema does
    const sql =
      'CREATE TABLE osoby (id int PRIMARY KEY); CREATE TABLE wpisy_qx (os int REFERENCES osoby, pokoj text);';
    const fields = parseSql([{ path: 'a.sql', content: sql }]);
    const asked = judgeFields(fields, config).toCheck.map((f) => f.id);
    expect(asked).toEqual(['wpisy_qx.pokoj']);
  });

  it('what is ordinary elsewhere is not harmless here', () => {
    const columns = ['stanowisko_nr', 'nr_dzialki', 'liczba_osob:int', 'skan', 'nr_identyfikatora'];
    const { found, asked, record } = scan(
      'wpisy_qx',
      'pacjent_id:int',
      ...columns,
      'data_pisma:date',
    );
    expect([...found, ...asked].sort()).toEqual(columns.map((c) => c.split(':')[0]).sort());
    expect(record).toEqual(['data_pisma']);
  });

  it('asks nothing about a column that only keeps the row in order', () => {
    const order = [
      'id:int',
      'klient_id:int',
      'row_uuid:uuid',
      'created_at:timestamp',
      'data_modyfikacji:date',
      'version:int',
    ];
    const more = ['sort_order:int', 'lp:int', 'etag', 'is_active:boolean', 'usuniety:boolean'];
    expect(scan('klienci', ...order, ...more)).toEqual({ found: [], asked: [], tables: [] });
  });

  it('the role decides and not the word', () => {
    // a number that only looks like a key, a person behind "by", a flag that says something
    const { asked, found } = scan('klienci', 'insurance_id', 'created_by', 'is_student:boolean');
    expect([...asked, ...found].sort()).toEqual(['created_by', 'insurance_id', 'is_student']);
  });

  it('declared keys need no telling name', () => {
    const sql =
      'CREATE TABLE klienci (nr int PRIMARY KEY, grupa int, opieka int REFERENCES app.zespoly(id), CONSTRAINT x FOREIGN KEY (grupa) REFERENCES grupy (id), etap int);';
    const fields = parseSql([{ path: 'a.sql', content: sql }]);
    // the number of a customer is the number of a person, also as a key
    expect(judgeFields(fields, config).toCheck.map((f) => f.field)).toEqual(['etap', 'nr']);
    // as pg_dump writes them
    const dump =
      'CREATE TABLE app.wpisy_qx (nr integer NOT NULL, os integer, etap integer);\n' +
      'ALTER TABLE ONLY app.wpisy_qx ADD CONSTRAINT wpisy_pkey PRIMARY KEY (nr);\n' +
      'ALTER TABLE ONLY app.wpisy_qx ADD CONSTRAINT wpisy_os_fkey FOREIGN KEY (os) REFERENCES app.osoby(id) ON DELETE CASCADE;\n';
    const dumped = parseSql([{ path: 'a.sql', content: dump }]);
    expect(judgeFields(dumped, config).toCheck.map((f) => f.field)).toEqual(['etap']);
    const prisma =
      'model User {\n  id String @id\n  posts Post[]\n}\nmodel Post {\n  id String @id\n  autor User @relation(fields: [autorNr], references: [id])\n  autorNr String\n  body String\n}\n';
    const posts = judgeFields(parsePrisma([{ path: 'a.prisma', content: prisma }]), config);
    expect(posts.toCheck.map((f) => f.id)).toEqual(['Post.body']);
  });
});

describe('a table in which nothing speaks of people', () => {
  it('is not assessed until somebody has said so, and a new column brings it back', () => {
    const columns = ['id:int', 'miara_qz:int', 'zmienna_qy'];
    expect(scan('wpisy_qx', ...columns)).toEqual({
      found: [],
      asked: [],
      tables: [{ table: 'wpisy_qx', columns: ['miara_qz', 'zmienna_qy'] }],
    });
    const overrides: Record<string, { ignore: true }> = {
      'wpisy_qx.miara_qz': { ignore: true },
      'wpisy_qx.zmienna_qy': { ignore: true },
    };
    expect(scan('wpisy_qx', ...columns, { overrides }).tables).toEqual([]);
    expect(scan('wpisy_qx', ...columns, 'nowa_qw', { overrides }).tables).toEqual([
      { table: 'wpisy_qx', columns: ['nowa_qw'] },
    ]);
  });

  it('needs no decision when its structure shows goods, a list of codes or only keys', () => {
    expect(scan('towary', 'id:int', 'nazwa', 'ean', 'cena:numeric', 'stan_mag:int').tables).toEqual(
      [],
    );
    const { tables, passed } = all(
      'CREATE TABLE slowniki (id int, kod text, nazwa text); CREATE TABLE wpisy_qx (slownik_id int, miara_qz int);',
    );
    expect(tables).toEqual(['wpisy_qx']);
    expect(passed).toContain('things slowniki: kod, nazwa');
    expect(scan('zlecenie_etap', 'zlecenie_id:int', 'etap_id:int').tables).toEqual([]);
    // the name of the table is no structure
    expect(scan('towary', 'id:int', 'nazwa', 'ean', 'odbior_qx').tables).toHaveLength(1);
  });
});

describe('nothing is left out without a word', () => {
  it('a table with a name and a code is no list of codes for want of anything else', () => {
    const { tables, passed } = all(`
      CREATE TABLE invitations (id int, name text, code text, status text);
      CREATE TABLE zaproszenia (id int, nazwa text, kod text, status text);
      CREATE TABLE vouchers (id int, code text, name text);
      CREATE TABLE polecenia (id int, kod text, nazwa text, typ text);
      CREATE TABLE zwroty (id int, nazwa text, ilosc int, cena numeric, status text);`);
    expect(tables).toEqual(['invitations', 'zaproszenia', 'vouchers', 'polecenia', 'zwroty']);
    expect(passed.filter((p) => p.startsWith('things'))).toEqual([]);
  });

  it('the lines of an order say what somebody bought, in both languages', () => {
    const { tables } = all(`
      CREATE TABLE pozycje_zamowien (zamowienie_id int, produkt_id int, nazwa text, ilosc int, cena_netto numeric, stawka_vat int);
      CREATE TABLE pozycje_koszyka (id int, nazwa text, ilosc int, cena numeric);
      CREATE TABLE cart_items (id int, cart_id int, name text, quantity int, unit_price numeric);
      CREATE TABLE order_items (order_id int, sku text, name text, quantity int, unit_price numeric, tax_rate numeric);
      CREATE TABLE linie_qx (id int, osoba_qx_id int, nazwa text, cena numeric);
      CREATE TABLE osoba_qx (id int, email text);`);
    expect(tables.sort()).toEqual([
      'cart_items',
      'order_items',
      'pozycje_koszyka',
      'pozycje_zamowien',
    ]);
  });

  it('goods and codes are named, by a key with or without a declaration', () => {
    const { tables, passed } = all(`
      CREATE TABLE kategorie (id int, nazwa text);
      CREATE TABLE produkty (id int, nazwa text, cena numeric, kategoria_id int);
      CREATE TABLE kraje_qx (kod text PRIMARY KEY, nazwa text);
      CREATE TABLE products (id int, name text, unit_price numeric, tax_rate numeric, pochodzenie text REFERENCES kraje_qx(kod));
      CREATE TABLE produkt_kraj (produkt_id int, kraj_id int);`);
    expect(tables).toEqual([]);
    expect(passed).toEqual(
      expect.arrayContaining([
        'things kategorie: nazwa',
        'things produkty: nazwa, cena',
        'things kraje_qx: kod, nazwa',
        'things products: name, unit_price, tax_rate',
        'order produkty: id, kategoria_id',
        'keys produkt_kraj: produkt_id, kraj_id',
      ]),
    );
  });

  it('a hash, a text called row and an account number keep no order', () => {
    const { asked, passed } = all(`
      CREATE TABLE konta_qx (id int, email text, hash text, row text, lp int, etag text);
      CREATE TABLE wpisy_qx (nr int PRIMARY KEY, klient_id int, etap int);`);
    expect(asked).toEqual(['konta_qx.hash', 'konta_qx.row', 'wpisy_qx.etap']);
    expect(passed).toEqual(['order konta_qx: id, lp, etag', 'order wpisy_qx: nr, klient_id']);
  });
});

describe('a settled column that can hold more than before', () => {
  const overrides = { 'wpisy_qx.kwota': { ignore: true }, 'wpisy_qx.opis': { ignore: true } };
  const judged = (columns: string) =>
    judgeFields(
      parseSql([{ path: 'a.sql', content: `CREATE TABLE wpisy_qx (id int, ${columns});` }]),
      { ...config, overrides },
    );
  const { found, settled } = judged('kwota numeric, opis varchar(20)');
  const map = createDataMap(found, {}, settledTypes(settled));
  it('comes back as a question', () => {
    const kept = parseDataMap(JSON.parse(serializeDataMap(map)), 'mapa');
    expect(kept.settled).toEqual({ 'wpisy_qx.kwota': 'closed', 'wpisy_qx.opis': 'short' });
    for (const [columns, back] of [
      ['kwota numeric(10,2), opis varchar(30)', []],
      ['kwota text, opis varchar(20)', ['wpisy_qx.kwota']],
      ['kwota int, opis jsonb', ['wpisy_qx.opis']],
      ['kwota bytea, opis int', ['wpisy_qx.kwota']],
    ] as const)
      expect(reopened(kept, judged(columns).settled).map((f) => f.id)).toEqual(back);
  });
  it('comes back for every type that lets in more, or that is an address or a place', () => {
    const again = (from: string, to: string): boolean => {
      const { found: f, settled: s } = judged(`kwota ${from}, opis int`);
      return reopened(
        createDataMap(f, {}, settledTypes(s)),
        judged(`kwota ${to}, opis int`).settled,
      ).some((x) => x.id === 'wpisy_qx.kwota');
    };
    for (const to of [
      'text',
      'citext',
      'json',
      'jsonb',
      'bytea',
      'hstore',
      'xml',
      'inet',
      'cidr',
      'macaddr',
      'point',
      'tsvector',
      'text[]',
      'varchar(255)',
    ])
      expect(again('numeric(10,2)', to), to).toBe(true);
    for (const to of ['text', 'varchar(255)', 'text[]'])
      expect(again('varchar(10)', to), to).toBe(true);
    for (const [from, to] of [
      ['numeric(10,2)', 'numeric(12,4)'],
      ['int', 'bigint'],
      ['int', 'int[]'],
      ['varchar(10)', 'varchar(20)'],
      ['text', 'varchar(20)'],
      ['text', 'int'],
      ['inet', 'inet'],
      ['jsonb', 'text'],
      ['date', 'timestamp'],
    ] as const)
      expect(again(from, to), `${from} -> ${to}`).toBe(false);
  });
  it('asks nothing where the map is older, and leaves such a map as it was', () => {
    const old = createDataMap([]);
    expect(old).toEqual({ version: 1, fields: [] });
    expect(serializeDataMap(old)).not.toContain('settled');
    expect(reopened(old, judged('kwota text').settled)).toEqual([]);
  });
});

describe('around the list', () => {
  it('the first word may be a module: klub_zawodnicy are people', () => {
    expect(scan('klub_zawodnicy', 'imie', 'miasto').found).toEqual(['imie', 'miasto']);
    expect(scan('firmy_klientow', 'nip').found).toEqual([]);
  });

  it('the telephone of a department is a question, of its manager a finding', () => {
    expect(scan('dzialy', 'id:int', 'telefon')).toMatchObject({ found: [], asked: ['telefon'] });
    expect(scan('dzialy', 'id:int', 'telefon_kierownika').found).toEqual(['telefon_kierownika']);
  });

  it('a command that changes data gets the narrow list', () => {
    const live = judgeTable(
      {
        name: 'wpisy_qx',
        columns: columnsOf(['pacjent_id:int4', 'miara_qz:int4', 'zmienna_qy', 'uwagi']),
        linked: true,
      },
      config,
    );
    expect(live.questions.map((q) => q.column)).toEqual(['uwagi']);
    // a word with a meaning of its own counts like one nobody knows
    const intake = {
      name: 'patient_intake',
      columns: columnsOf(['blood_pressure', 'chief_complaint']),
    };
    expect(judgeTable(intake, config).questions.map((q) => q.column)).toEqual(['chief_complaint']);
    // a table of things: the engine names it as not covered, which a question here would hide
    const things = { name: 'tagi', columns: columnsOf(['user_id:int4', 'uwagi']), linked: true };
    expect(judgeTable(things, config).questions).toEqual([]);
    expect(scan('tagi', 'user_id:int', 'uwagi').asked).toEqual(['uwagi']);
  });
});

describe('one decision for several columns', () => {
  it('counts for the columns it names, and the decision about one column is stronger', () => {
    const { overrides } = resolveConfig('.', {
      overrides: {
        'wizyty.uwagi': { category: 'health' },
        'app.wizyty.{uwagi, wywiad}': { ignore: true },
        'wizyty.{uwagi,wywiad}': { ignore: true },
      },
    });
    expect(Object.keys(overrides).sort()).toEqual([
      'app.wizyty.uwagi',
      'app.wizyty.wywiad',
      'wizyty.uwagi',
      'wizyty.wywiad',
    ]);
    expect(overrides['wizyty.uwagi']).toEqual({ category: 'health' });
  });
});
