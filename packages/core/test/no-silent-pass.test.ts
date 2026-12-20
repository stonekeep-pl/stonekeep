// Nothing is passed over: in a table about people every column is told, any other table waits for one
// decision. A command that changes data does not take that list for a list of personal data.
import { describe, expect, it } from 'vitest';
import {
  compileRuleSet,
  judgeFields,
  judgeTable,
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
  const { found, toCheck, notAssessed } = judgeFields(fields, { ...config, ...more });
  return {
    found: found.map((f) => f.field),
    asked: toCheck.map((f) => f.field),
    tables: notAssessed.map(({ table, columns }) => ({ table, columns })),
  };
};

describe('a table about people', () => {
  it('one finding, one question or one key to a person is enough, then every column is told', () => {
    expect(scan('wpisy_qx', 'email', 'pokoj', 'kwota:numeric', 'rola')).toMatchObject({
      found: ['email'],
      asked: ['kwota', 'pokoj', 'rola'],
    });
    expect(scan('wpisy_qx', 'pacjent_id:int', 'pokoj', 'kwota:numeric').asked).toEqual([
      'kwota',
      'pokoj',
    ]);
    // the name says nothing, the schema does
    const sql =
      'CREATE TABLE osoby (id int PRIMARY KEY); CREATE TABLE wpisy_qx (os int REFERENCES osoby, pokoj text);';
    const fields = parseSql([{ path: 'a.sql', content: sql }]);
    const asked = judgeFields(fields, config).toCheck.map((f) => f.id);
    expect(asked).toEqual(['wpisy_qx.pokoj']);
  });

  it('what is ordinary elsewhere is not harmless here', () => {
    const columns = [
      'stanowisko_nr',
      'nr_dzialki',
      'liczba_osob:int',
      'data_pisma:date',
      'skan',
      'nr_identyfikatora',
    ];
    const { found, asked } = scan('wpisy_qx', 'pacjent_id:int', ...columns);
    expect([...found, ...asked].sort()).toEqual(columns.map((c) => c.split(':')[0]).sort());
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
    expect(judgeFields(fields, config).toCheck.map((f) => f.field)).toEqual(['etap']);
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
    expect(scan('slowniki', 'id:int', 'kod', 'nazwa').tables).toEqual([]);
    expect(scan('zlecenie_etap', 'zlecenie_id:int', 'etap_id:int').tables).toEqual([]);
    // the name of the table is no structure
    expect(scan('towary', 'id:int', 'nazwa', 'ean', 'odbior_qx').tables).toHaveLength(1);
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
