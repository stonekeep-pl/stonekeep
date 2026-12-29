// Names that mean nothing alone and are settled by the table, the neighbours or the comment.
// The labelled sets in packages/core/eval/context give the numbers; this test stops a silent drop.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as core from '../src/index.js';

const rules = core.compileRuleSet(core.loadDefaultRules());
const judging = { ruleSet: rules, minConfidence: 0.5, overrides: {} };

/** `{ klienci: 'ulica nr:int' }` -> categories of the reported columns. */
function found(table: string, columns: string): Record<string, string> {
  const judged = core.judgeTable(
    {
      name: table,
      columns: columns.split(' ').map((c) => {
        const [name = '', type = 'text'] = c.split(':');
        return { name, type };
      }),
    },
    judging,
  );
  return Object.fromEntries(judged.found.map((f) => [f.column, f.category]));
}

describe('the neighbours settle a name that is ambiguous alone', () => {
  it('reads nr, kod and lokal next to a street as parts of an address', () => {
    expect(found('adresy_dostaw', 'klient_id:int ulica nr kod lokal poczta')).toEqual({
      ulica: 'location',
      nr: 'location',
      kod: 'location',
      lokal: 'location',
      poczta: 'location',
    });
  });

  it('does not read them so without an address, or when the name says whose number it is', () => {
    expect(found('zamowienia', 'klient_id:int nr kod')).toEqual({});
    const inAddress = found('klienci', 'ulica kod_klienta kod_rabatowy nr_zamowienia');
    expect(inAddress).toEqual({ ulica: 'location' });
  });

  it('leaves the address of a pickup point or a warehouse alone', () => {
    expect(found('magazyny', 'ulica nr kod miasto')).toEqual({});
  });

  it('tells the weight of a person from the weight of a parcel', () => {
    expect(found('karta', 'waga:int wzrost:int')).toEqual({ waga: 'health', wzrost: 'health' });
    expect(found('zamowienia', 'telefon waga:int')).toEqual({ telefon: 'contact' });
  });

  it('reads mac next to an IP address as a device', () => {
    expect(found('devices', 'user_id:int mac last_seen_ip')).toHaveProperty(
      'mac',
      'online_identifier',
    );
  });
});

describe('the table settles a name that is ambiguous alone', () => {
  it('reads amounts of a payroll as pay, and the same names on an invoice as sums', () => {
    expect(found('wynagrodzenia', 'pracownik_id:int kwota_brutto:numeric netto:numeric')).toEqual({
      kwota_brutto: 'financial',
      netto: 'financial',
    });
    expect(found('faktury', 'nr kwota_brutto:numeric netto:numeric')).toEqual({});
  });

  it('reads rachunek of an employee as a bank account, and of a restaurant as a bill', () => {
    expect(found('pracownicy', 'rachunek')).toEqual({ rachunek: 'financial' });
    expect(found('stoliki', 'rachunek')).toEqual({});
  });

  it('keeps the data of an animal apart from the data of its owner', () => {
    expect(found('psy', 'imie rasa data_ur:date choroby telefon_wlasciciela')).toEqual({
      telefon_wlasciciela: 'contact',
    });
    expect(found('wlasciciele_psow', 'imie')).toEqual({ imie: 'identity' });
    expect(found('dogs', 'name breed gender date_of_birth:date owner_phone')).toEqual({
      owner_phone: 'contact',
    });
  });

  it('finds the person who did something in a table about things', () => {
    expect(found('faktury', 'nr wystawil')).toEqual({ wystawil: 'identity' });
    expect(found('oddzialy', 'nazwa kierownik')).toEqual({ kierownik: 'identity' });
    expect(found('zgloszenia', 'przypisany_do')).toEqual({ przypisany_do: 'identity' });
  });
});

describe('a short comment speaks against a name too', () => {
  const judge = (comment?: string) => {
    const field = { entity: 'pracownicy', field: 'komorka', rawType: 'text' };
    const at = { source: 'sql' as const, location: { file: 'a.sql', line: 1 } };
    return core.judgeFields([core.withComment({ ...field, ...at }, comment)], judging).found;
  };
  it('komórka organizacyjna is no phone', () => {
    expect(judge()).toHaveLength(1);
    expect(judge('telefon komórkowy')).toHaveLength(1);
    expect(judge('komórka organizacyjna')).toEqual([]);
  });
});

describe('labelled context sets', () => {
  // The published numbers are in packages/core/eval/README.md. These are floors, not targets.
  it.each([['pl'], ['en']])('dev, %s: does not get worse', async (lang) => {
    const runner = '../eval/context/run.mjs';
    const { measure, summary } = (await import(runner)) as {
      measure: (part: string, api: typeof core) => { case: { lang: string } }[];
      summary: (results: unknown[]) => { micro: { precision: number; recall: number } };
    };
    const results = measure('dev', core).filter((r) => r.case.lang === lang);
    const { micro } = summary(results);
    expect(micro.precision).toBeGreaterThanOrEqual(0.93);
    expect(micro.recall).toBeGreaterThanOrEqual(0.96);
  });

  it.each([['dev-2-open'], ['dev-2-held'], ['dev-3-open'], ['dev-3-held'], ['dev-4-open']])(
    '%s: nothing personal is silent, for at most one decision per table',
    async (part) => {
      const runner = '../eval/context/run.mjs';
      const { measure, summary } = (await import(runner)) as {
        measure: (part: string, api: typeof core) => unknown[];
        summary: (
          results: unknown[],
        ) => Record<'reached' | 'stated' | 'silent' | 'decisions' | 'tables', number>;
      };
      const { reached, stated, silent, decisions, tables } = summary(measure(part, core));
      // stated with the record of the person is told, but nobody is asked: it has a limit of its own
      expect(reached + stated).toBeGreaterThanOrEqual(0.95);
      expect(stated).toBeLessThanOrEqual(0.02);
      expect(silent).toBeLessThanOrEqual(0.01);
      expect(decisions).toBeLessThanOrEqual(tables);
    },
  );

  const at = (file: string) => new URL(`../eval/context/${file}`, import.meta.url);

  it('the control set is the one that was frozen before the rules were changed', () => {
    const text = readFileSync(at('control.json'), 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe(
      'e5a20c785159c61e42e6db90f0228010dd12905bfa7117f0280e8311b4af4fae',
    );
  });
});
