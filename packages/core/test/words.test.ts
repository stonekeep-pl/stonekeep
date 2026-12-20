// The mechanism behind the rules: names are read as words with meanings, and the table helps where a
// name alone says too little. The examples stand for a mechanism each, not for a list of names.
import { describe, expect, it } from 'vitest';
import {
  classify,
  compileRuleSet,
  judgeFields,
  judgeTable,
  loadDefaultRules,
  resolveConfig,
  type SchemaField,
} from '../src/index.js';

const rules = compileRuleSet(loadDefaultRules());
const REPORTED = 0.5; // the default `minConfidence`
const of = (entity: string | undefined, field: string, rawType = 'text') => {
  const c = classify({ names: [field], entity, rawType }, rules);
  return c && c.confidence >= REPORTED ? c.category : null;
};

const config = resolveConfig('.', {});
/** Columns as `name` or `name:type`, judged together as one table. */
const judge = (entity: string, ...columns: string[]) => {
  const fields = columns.map((column, i): SchemaField => {
    const [field = '', rawType = 'text'] = column.split(':');
    return { entity, field, rawType, source: 'sql', location: { file: 'a.sql', line: i + 1 } };
  });
  const { found, toCheck, reasons } = judgeFields(fields, config);
  return {
    found: Object.fromEntries(found.map((f) => [f.field, f.category])),
    toCheck: Object.fromEntries(toCheck.map((f) => [f.field, f.why])),
    reasons,
  };
};

describe('one word in many spellings', () => {
  it.each([
    ['inflection', 'numerow_telefonow'],
    ['word order', 'telefon_numer'],
    ['two languages in one name', 'customerTelefon'],
    ['an abbreviation', 'nr_tel'],
    ['a number behind the name', 'telefon2'],
    ['capitals run into the next word', 'TELklienta'],
    ['no separator at all', 'numertelefonu'],
    ['a type prefix', 'strTelefon'],
    ['an English plural', 'cellphones'],
    ['a missing letter', 'telfon_klienta'],
    ['two letters swapped', 'teelfon_klienta'],
  ])('%s: %s', (_what, field) => {
    expect(of(undefined, field)).toBe('contact');
  });

  it('takes a hostile name of any length in no time', () => {
    const started = performance.now();
    for (const name of ['a'.repeat(100_000), 'A'.repeat(100_000), 'nr_tel_'.repeat(10_000)])
      of('klienci', name);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('does not cut or correct ordinary words into personal ones', () => {
    for (const field of ['storage', 'package', 'mailbox_size', 'zipper', 'counter', 'proration_id'])
      expect([field, of('users', field)]).toEqual([field, null]);
  });
});

describe('the other words of a name', () => {
  it.each([
    'liczba_telefonow',
    'email_template_id',
    'data_wyslania_email',
    'adres_magazynu',
    'telefon_recepcji',
    'srednie_wynagrodzenie',
    'haslo_reklamowe',
    'dowod_zakupu',
    'adres_strony_www',
  ])('%s is something about the data or belongs to something else', (field) => {
    expect(of('klienci', field)).toBeNull();
  });

  it("the address or phone OF a consent, a change or an attempt is still somebody's", () => {
    expect(of('zgody_rodo', 'adres_ip_zgody')).toBe('online_identifier');
    expect(of('logowania', 'adres_ip_proby')).toBe('online_identifier');
    expect(of('konta', 'telefon_weryfikacji')).toBe('contact');
    expect(of('konta', 'email_zgoda', 'boolean')).toBeNull();
    expect(of('konta', 'telefon_zweryfikowany', 'boolean')).toBeNull();
    expect(of('konta', 'email_weryfikacja')).toBeNull();
  });

  it('a person named by a role is a finding, the attribute of a person is not', () => {
    expect(of('sprawy', 'lekarz_prowadzacy')).toBe('identity');
    expect(of('cases', 'legal_guardian')).toBe('identity');
    expect(of('cases', 'guardian_mode')).toBeNull();
    expect(of('cases', 'guardian', 'uuid')).toBe(of('cases', 'guardian', 'varchar(36)'));
    expect(of('cases', 'guardian_id', 'int')).toBeNull();
  });
});

describe('the table', () => {
  it('its name settles a doubtful column', () => {
    expect(of('pacjenci', 'waga', 'numeric')).toBe('health');
    expect(of('paczki', 'waga', 'numeric')).toBeNull();
    expect(of('role_uzytkownikow', 'name')).toBeNull(); // Polish: the first word is the head
    expect(of('user_roles', 'name')).toBeNull(); // English: the last one
    expect(of('company_employees', 'name')).toBe('identity');
    expect(of('cardholders', 'name')).toBe('identity');
  });

  it('dictionaries, templates, goods and places hold nobody', () => {
    expect(of('slownik_imion', 'imie')).toBeNull();
    expect(of('szablony_wiadomosci', 'email')).toBeNull();
    expect(of('ubrania', 'plec')).toBeNull();
    expect(of('magazyny', 'ulica')).toBeNull();
    // a clear personal number is reported everywhere
    expect(of('produkty', 'pesel')).toBe('government_id');
  });

  it('the tax number of a company is not personal, that of a person is', () => {
    expect(of('spolki', 'nip')).toBeNull();
    expect(of('klienci', 'nip')).toBe('government_id');
    expect(judge('spolki', 'nip', 'regon').toCheck).toEqual({ nip: 'unclear', regon: 'unclear' });
  });

  it('a list of medicines is a dictionary until a column leads to a patient', () => {
    expect(judge('leki', 'nazwa_leku', 'dawka_leku').found).toEqual({});
    expect(judge('leki', 'pacjent_id:int', 'nazwa_leku', 'dawka_leku').found).toEqual({
      nazwa_leku: 'health',
      dawka_leku: 'health',
    });
  });

  it('other columns tell whom a table with a silent name describes', () => {
    expect(judge('rekordy', 'name', 'color').found).toEqual({});
    const { found, reasons } = judge('rekordy', 'name', 'first_name');
    expect(found).toEqual({ name: 'identity', first_name: 'identity' });
    expect(reasons['rekordy.name']).toMatchObject({ context: 'fields' });
    expect(reasons['rekordy.first_name']).toEqual({ by: 'name', words: ['first', 'name'] });
  });

  it('the id at a payment provider is personal in a table about people only', () => {
    expect(of('customers', 'stripe_customer_id')).toBe('identity');
    expect(of('stripe_events', 'stripe_customer_id')).toBeNull();
  });
});

describe('rules of the team', () => {
  const withRule = (confidence: number) =>
    compileRuleSet(loadDefaultRules(), [
      {
        id: 'team',
        category: 'identity',
        match: [{ pattern: '^(pesel|numer_karty)', confidence }],
      },
    ]);
  const category = (set: ReturnType<typeof withRule>, field: string) =>
    classify({ names: [field], entity: 'x' }, set)?.category;

  it('a clear rule of the team wins over the built-in ones', () => {
    expect(category(withRule(0.9), 'numer_karty')).toBe('identity');
  });

  it('a vague one does not push aside a clear built-in finding', () => {
    expect(category(withRule(0.5), 'pesel')).toBe('government_id');
  });

  it('the chart of a patient is no payment card', () => {
    expect(of('wizyty', 'numer_karty_pacjenta')).toBe('health');
    expect(of('platnosci', 'numer_karty')).toBe('financial');
  });
});

describe('what a name cannot say is a question, not a finding', () => {
  it('free text in a table about people', () => {
    const { found, toCheck } = judge('klienci', 'uwagi', 'opis_sprawy', 'comment');
    expect(found).toEqual({});
    expect(toCheck).toEqual({ uwagi: 'free_text', opis_sprawy: 'free_text', comment: 'free_text' });
  });

  it('unknown and empty names in a table about people, but not its bookkeeping', () => {
    const { toCheck } = judge(
      'klienci',
      'wskaznik_qx',
      'pole7',
      'id:int',
      'grupa_id:int',
      'created_at:timestamp',
      'data_modyfikacji:timestamp',
      'is_active:boolean',
      'status',
      'locale',
      'sort_order:int',
    );
    // only keys, the dates of the row, counters and plain flags need no question
    expect(toCheck).toEqual({
      wskaznik_qx: 'unrecognised',
      pole7: 'unrecognised',
      status: 'unrecognised',
      locale: 'unrecognised',
    });
  });

  it('nothing is asked about things', () => {
    expect(judge('produkty', 'opis', 'wskaznik_qx').toCheck).toEqual({});
    expect(judge('build_queue', 'notes', 'wskaznik_qx').toCheck).toEqual({});
  });

  it('in a table that leads to a person, a thing or a company is a question and never silence', () => {
    expect(
      judge('companies', 'owner_id:int', 'nip', 'reception_phone', 'founded:date'),
    ).toMatchObject({
      found: {},
      toCheck: { nip: 'unclear', reception_phone: 'unclear' },
    });
    // the key leads to a person; how much fits in is a part of the record and no question
    expect(judge('warehouses', 'user_id:int', 'adres', 'capacity:int', 'qzw:int').toCheck).toEqual({
      adres: 'unclear',
      qzw: 'unrecognised',
    });
    expect(judge('klienci', 'adres_magazynu', 'email_template').toCheck).toEqual({
      adres_magazynu: 'unclear',
      email_template: 'unrecognised',
    });
    // nobody is involved: the address of a building is no question
    expect(judge('warehouses', 'adres', 'capacity:int').toCheck).toEqual({});
  });

  it('judges the columns of a database table, linked by a key whose name says nothing', () => {
    const columns = [
      { name: 'ref', type: 'int4' },
      { name: 'nip', type: 'text' },
      { name: 'email', type: 'text' },
      { name: 'created_at', type: 'timestamptz' },
    ];
    const { found, questions } = judgeTable({ name: 'firmy', columns }, config);
    expect(found).toMatchObject([{ column: 'email', category: 'contact' }]);
    expect(questions).toEqual([{ column: 'nip', why: 'unclear', category: 'government_id' }]);
    const warehouse = { name: 'magazyny', columns: [{ name: 'adres', type: 'text' }] };
    expect(judgeTable(warehouse, config).questions).toEqual([]);
    expect(judgeTable({ ...warehouse, linked: true }, config).questions).toEqual([
      { column: 'adres', why: 'unclear', category: 'location' },
    ]);
    const ignored = resolveConfig('.', { overrides: { 'firmy.nip': { ignore: true } } });
    expect(judgeTable({ name: 'firmy', columns }, ignored).questions).toEqual([]);
  });

  it('a decision of a person closes the question', () => {
    const decided = resolveConfig('.', {
      overrides: { 'klienci.uwagi': { ignore: true }, 'klienci.pole7': { category: 'other' } },
    });
    const fields = ['uwagi', 'pole7'].map((field, i): SchemaField => ({
      entity: 'klienci',
      field,
      source: 'sql',
      location: { file: 'a.sql', line: i + 1 },
    }));
    const { found, toCheck, reasons } = judgeFields(fields, decided);
    expect(toCheck).toEqual([]);
    expect(found).toMatchObject([{ id: 'klienci.pole7', rule: 'override' }]);
    expect(reasons['klienci.pole7']).toEqual({ by: 'decision', words: [] });
  });
});
