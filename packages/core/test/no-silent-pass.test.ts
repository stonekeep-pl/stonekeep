// In a table about people nothing is passed over without a reason, and a command that changes data does
// not take that list for a list of personal data.
import { describe, expect, it } from 'vitest';
import {
  compileRuleSet,
  judgeFields,
  judgeTable,
  loadDefaultRules,
  resolveConfig,
} from '../src/index.js';

const config = { ruleSet: compileRuleSet(loadDefaultRules()), minConfidence: 0.5, overrides: {} };
const columns = (specs: string[]) =>
  specs.map((s) => {
    const [name = '', type = 'text'] = s.split(':');
    return { name, type };
  });
const scan = (table: string, ...specs: string[]) => {
  const fields = columns(specs).map(({ name, type }, i) => ({
    entity: table,
    field: name,
    rawType: type,
    source: 'sql' as const,
    location: { file: 'a.sql', line: i + 1 },
  }));
  const { found, toCheck } = judgeFields(fields, config);
  return { found: found.map((f) => f.field), asked: toCheck.map((f) => f.field) };
};

describe('no silent pass', () => {
  it('asks about a column nobody knows, also where only a key leads to the person', () => {
    expect(scan('wpisy_qx', 'pacjent_id:int', 'zmienna_qy', 'miara_qz:int').asked).toEqual([
      'miara_qz',
      'zmienna_qy',
    ]);
    // nobody is involved
    expect(scan('wpisy_qx', 'zmienna_qy', 'miara_qz:int').asked).toEqual([]);
  });

  it('asks nothing about keys, bookkeeping, dates, goods and places in a hall', () => {
    const plain = ['id:int', 'klient_id:int', 'created_at:timestamp', 'status', 'sort_order:int'];
    const goods = ['ilosc:int', 'cena:numeric', 'nr_paczki', 'data_odbioru:date', 'nr_stolika:int'];
    expect(scan('zlecenia', ...plain, ...goods)).toEqual({ found: [], asked: [] });
  });

  it('does not explain a telling word away with a harmless one', () => {
    for (const name of ['punkty', 'ocena_srednia:numeric', 'insurance_member_id', 'kod'])
      expect(
        scan('uwagi', 'uczen_id:int', name).found.length +
          scan('uwagi', 'uczen_id:int', name).asked.length,
        name,
      ).toBe(1);
  });

  it('takes a date for personal only where the date is the point', () => {
    expect(scan('kadry_zwolnienia', 'pracownik_id:int', 'od_dnia:date').asked).toEqual(['od_dnia']);
    expect(scan('kadry_delegacje', 'pracownik_id:int', 'od_dnia:date').asked).toEqual([]);
  });

  it('the first word may be a module: klub_zawodnicy are people', () => {
    expect(scan('klub_zawodnicy', 'imie', 'miasto').found).toEqual(['imie', 'miasto']);
    expect(scan('firmy_klientow', 'nip').found).toEqual([]);
  });

  it('the telephone of a department is a question, of its manager a finding', () => {
    expect(scan('dzialy', 'id:int', 'telefon')).toEqual({ found: [], asked: ['telefon'] });
    expect(scan('dzialy', 'id:int', 'telefon_kierownika').found).toEqual(['telefon_kierownika']);
  });

  it('a command that changes data gets the narrow list', () => {
    const live = judgeTable(
      {
        name: 'wpisy_qx',
        columns: columns(['pacjent_id:int4', 'miara_qz:int4', 'zmienna_qy', 'uwagi']),
        linked: true,
      },
      config,
    );
    expect(live.questions.map((q) => q.column)).toEqual(['uwagi']);
    // a word with a meaning of its own counts like one nobody knows
    const intake = {
      name: 'patient_intake',
      columns: columns(['blood_pressure', 'chief_complaint']),
    };
    expect(judgeTable(intake, config).questions.map((q) => q.column)).toEqual(['chief_complaint']);
    // a table of things: the engine names it as not covered, which a question here would hide
    const things = { name: 'tagi', columns: columns(['user_id:int4', 'uwagi']), linked: true };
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
