// Three answers for a column in a table about people: found, asked about, or stated once as a part of the
// person's record. Stated is not harmless: it is data of that person, only without a question of its own.
import { describe, expect, it } from 'vitest';
import { compileRuleSet, judgeFields, loadDefaultRules, parseSql } from '../src/index.js';

const config = { ruleSet: compileRuleSet(loadDefaultRules()), minConfidence: 0.5, overrides: {} };
const judge = (sql: string) => judgeFields(parseSql([{ path: 'a.sql', content: sql }]), config);
/** What is said about each column of one table that leads to a customer. */
function say(table: string, ...columns: string[]): Record<string, string> {
  const r = judge(`CREATE TABLE ${table} (id int, klient_id int, ${columns.join(', ')});`);
  const of = (name: string): string =>
    r.found.find((f) => f.field === name)?.category ??
    (r.toCheck.some((f) => f.field === name) ? 'asked' : undefined) ??
    r.passedOver.find((p) => p.columns.includes(name))?.as ??
    (r.notAssessed.some((t) => t.columns.includes(name)) ? 'not assessed' : 'silent');
  return Object.fromEntries(columns.map((c) => [c.split(' ')[0] ?? '', of(c.split(' ')[0] ?? '')]));
}

describe('an amount', () => {
  it('is financial data only when its name or its table says pay, debt, balance or income', () => {
    expect(
      say(
        'zamowienia',
        'kwota_zadluzenia numeric',
        'saldo numeric',
        'wynagrodzenie numeric',
        'dochod numeric',
      ),
    ).toEqual({
      kwota_zadluzenia: 'financial',
      saldo: 'financial',
      wynagrodzenie: 'financial',
      dochod: 'financial',
    });
    for (const table of ['wyplaty', 'pensje', 'zadluzenia'])
      expect(say(table, 'kwota numeric'), table).toEqual({ kwota: 'financial' });
    for (const table of ['payroll', 'debts'])
      expect(say(table, 'amount numeric'), table).toEqual({ amount: 'financial' });
  });
  it('is a part of the record otherwise, the same in every table: "pay" is not "payment"', () => {
    for (const table of ['faktury', 'platnosci', 'zwroty', 'zamowienia', 'darowizny'])
      expect(say(table, 'kwota numeric(10,2)'), table).toEqual({ kwota: 'record' });
    for (const table of ['payments', 'orders', 'donations'])
      expect(say(table, 'amount numeric'), table).toEqual({ amount: 'record' });
  });
  it('is asked about where a row is a person: there it may be pay or a debt', () => {
    expect(
      judge('CREATE TABLE pracownicy (id int, kwota numeric);').toCheck.map((f) => f.field),
    ).toEqual(['kwota']);
  });
});

describe('money of a person in the narrow sense', () => {
  const each = (cases: readonly (readonly [string, ...string[]])[], wanted: string) => {
    for (const [table, ...columns] of cases)
      expect(new Set(Object.values(say(table, ...columns))), `${table}: ${columns.join()}`).toEqual(
        new Set([wanted]),
      );
  };
  it('is an amount before and after tax where nothing shows goods, an order or an invoice', () => {
    each(
      [
        ['lp_poz', 'kwota_brutto numeric', 'kwota_netto numeric'],
        ['lp_poz', 'brutto numeric', 'netto numeric'],
        ['rozl_mies', 'suma_brutto numeric(10,2)', 'suma_netto numeric(10,2)'],
        ['settlements', 'gross_amount numeric', 'net_amount numeric'],
      ],
      'asked',
    );
  });
  it('is an amount in a table of contributions, deductions or a payroll, also with a short name', () => {
    each(
      [
        ...['skladki', 'skl_zus', 'potracenia', 'premie', 'prowizje', 'wynagr', 'lista_plac'].map(
          (table) => [table, 'kwota numeric'] as const,
        ),
        ...['contributions', 'deductions', 'commissions'].map(
          (table) => [table, 'amount numeric'] as const,
        ),
        // the subject of the bonus is a sale, and it is still what somebody earns
        ['premie_sprzedaz', 'kwota numeric'],
      ],
      'asked',
    );
    // what is counted there besides money stays a part of the record
    expect(say('skladki', 'rok int')).toEqual({ rok: 'record' });
  });
  it('is not the price of an order, an invoice, goods or a service', () => {
    each(
      [
        ['faktury', 'netto numeric', 'brutto numeric'],
        ['zamowienia', 'suma_netto numeric', 'suma_brutto numeric'],
        ['orders', 'net_total numeric', 'gross_total numeric'],
        ['invoices', 'net_amount numeric', 'gross_amount numeric'],
        ['wyceny', 'kwota_netto numeric', 'kwota_brutto numeric'],
        // the columns show what the name of the table does not
        ['dokumenty', 'nr_faktury varchar(20)', 'kwota_brutto numeric'],
        ['dokumenty', 'kwota_netto numeric', 'stawka_vat int', 'kwota_brutto numeric'],
        // `skl` of a shop
        ['skl_zamowienia', 'kwota numeric', 'brutto numeric'],
      ],
      'record',
    );
  });
  it('is not a weight or an area without the packaging', () => {
    each(
      [
        ['paczki', 'masa_brutto numeric', 'masa_netto numeric'],
        ['lokale', 'powierzchnia_netto numeric'],
      ],
      'record',
    );
  });
});

describe('a part of the record', () => {
  it('is what name and type together say: how much, how many, when, of which kind', () => {
    const columns = [
      'ilosc int',
      'cena numeric',
      'rok int',
      'data_wizyty date',
      'scanned_at timestamp',
      'rodzaj varchar(20)',
      'priority varchar(10)',
      'invoice_no varchar(30)',
    ];
    expect(new Set(Object.values(say('zlecenia_qx', ...columns)))).toEqual(new Set(['record']));
  });
  it('is no text that can hold a sentence, and no name that nobody knows', () => {
    expect(
      say('zlecenia_qx', 'kwota text', 'rodzaj text', 'qzw int', 'qzw_xy varchar(10)'),
    ).toEqual({
      kwota: 'asked',
      rodzaj: 'asked',
      qzw: 'asked',
      qzw_xy: 'asked',
    });
  });
  it('is nothing about a life, health, beliefs, status in a country or money of a person', () => {
    const said = say(
      'zlecenia_qx',
      'data_zgonu date',
      'data_slubu date',
      'budzet_max numeric',
      'visa_type varchar(20)',
      'asylum_status varchar(30)',
      'nr_rejestracyjny varchar(10)',
      'liczba_dzieci int',
    );
    expect(Object.entries(said).filter(([, v]) => v === 'record' || v === 'silent')).toEqual([]);
  });
  it('is no date, flag or number that points to an examination or to fitness for work', () => {
    const asks = [
      'bad_lek_do date',
      'data_badania date',
      'orzeczenie_wazne_do date',
      'szczep_data date',
      'sanepid_do date',
      'ksiazeczka_san date',
      'zwol_od date',
      'l4_do date',
      'niepeln_od date',
      'ciaza_od date',
      'med_exam_at timestamp',
      'fit_to_work_until date',
      'vacc_date date',
      'sanitary_cert_expiry date',
      'sick_from date',
      'disability_since date',
      'pregnancy_due date',
      'baptism_date date',
      'szczep boolean',
      'liczba_dni_zwolnienia int',
    ];
    for (const column of asks)
      expect(Object.values(say('wolontariat_qx', column)), column).not.toEqual(['record']);
    // the same words of time about anything else stay quiet
    expect(
      new Set(
        Object.values(
          say(
            'wolontariat_qx',
            'umowa_do date',
            'wazne_od date',
            'data_zwrotu date',
            'dyzur_od timestamp',
            'returned_at timestamp',
            'valid_until date',
            'liczba_dni int',
          ),
        ),
      ),
    ).toEqual(new Set(['record']));
  });
  it('is the number of a paper or a place, and not a number that one calls', () => {
    const said = (columns: string[]) => Object.values(say('zlecenia_qx', ...columns));
    for (const column of ['callback_no', 'call_nr', 'contact_no', 'mob_no', 'nr_kontaktowy_kom'])
      expect(said([`${column} varchar(20)`]), column).not.toEqual(['record']);
    expect(
      new Set(said(['invoice_no varchar(20)', 'nr_zlecenia varchar(20)', 'room_no varchar(5)'])),
    ).toEqual(new Set(['record']));
  });
  it('is not found in a table that is itself about health, beliefs or pay', () => {
    expect(say('zwolnienia_lekarskie', 'od_dnia date', 'liczba_dni int')).toEqual({
      od_dnia: 'asked',
      liczba_dni: 'asked',
    });
    expect(say('congregation_members', 'confirmed boolean')).not.toEqual({ confirmed: 'record' });
  });
  it('may be a date of birth called data where a row is a person', () => {
    expect(
      judge('CREATE TABLE klienci (id int, imie text, data date);').toCheck.map((f) => f.field),
    ).toEqual(['data']);
  });
});

describe('what belongs to whom, by the names of the keys alone', () => {
  const whole = (sql: string) => {
    const r = judge(sql);
    return {
      asked: r.toCheck.map((f) => f.id),
      waits: r.notAssessed.map((t) => t.table),
      record: r.passedOver.filter((p) => p.as === 'record').map((p) => p.table),
      things: r.passedOver.filter((p) => p.as === 'things').map((p) => p.table),
    };
  };
  it('the line of an order and its payment belong to the customer, two keys away', () => {
    const r = whole(`
      CREATE TABLE klienci (id int, email text);
      CREATE TABLE zamowienia (id int, klient_id int, kwota numeric);
      CREATE TABLE pozycje_zamowien (id int, zamowienie_id int, ilosc int, cena numeric);
      CREATE TABLE platnosci (id int, zamowienie_id int, kwota numeric, powod text);
      CREATE TABLE zwroty (id int, platnosc_id int, kwota numeric);`);
    expect(r.waits).toEqual([]);
    expect(r.record).toEqual(['zamowienia', 'pozycje_zamowien', 'platnosci', 'zwroty']);
    expect(r.asked).toEqual(['platnosci.powod']);
  });
  it('parent_id of a category is another category, unless the schema has parents', () => {
    const tree =
      'CREATE TABLE stawki_vat (id int, nazwa varchar(50)); CREATE TABLE kategorie (id int, nazwa varchar(50), rodzic_id int); CREATE TABLE produkty (id int, nazwa varchar(50), cena numeric, kategoria_id int, stawka_vat_id int);';
    expect(whole(tree)).toMatchObject({
      asked: [],
      waits: [],
      things: ['stawki_vat', 'kategorie', 'produkty'],
    });
    const school =
      'CREATE TABLE rodzice (id int, email text); CREATE TABLE zgody_qx (id int, rodzic_id int, tresc text);';
    expect(whole(school).asked).toEqual(['zgody_qx.tresc']);
  });
  it('a stock leads only to lists of things, so it is one', () => {
    const r = whole(`
      CREATE TABLE produkty (id int, nazwa varchar(50), cena numeric);
      CREATE TABLE magazyny (id int, nazwa varchar(50));
      CREATE TABLE stany (id int, produkt_id int, magazyn_id int, ilosc int);`);
    expect(r).toMatchObject({ waits: [], things: ['produkty', 'magazyny', 'stany'] });
  });
  it('a supplier is no customer: what is bought from one is not made personal by it', () => {
    const r = whole(`
      CREATE TABLE dostawcy (id int, osoba_kontaktowa text, email text);
      CREATE TABLE produkty (id int, nazwa varchar(50), cena numeric, dostawca_id int);`);
    expect(r.record).toEqual([]);
  });
});
