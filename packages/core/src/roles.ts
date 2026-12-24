/**
 * Why a column needs no question: what it does in its row, never what its name is about. In a table
 * about people every other column is found or asked about, also one with an ordinary name: a room, a
 * role, an amount or the date of a document says something about the person there.
 */
import { coarseType, normalizeName } from './normalize.js';
import { tick } from './time-limit.js';
import type { SchemaField } from './types.js';

const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/));
const KEY = set('id ids uuid guid pk fk');
/** The program wrote the row. `by` is missing on purpose: that is a person. */
const WRITTEN = set(
  'created create updated update modified modify deleted inserted insert changed synced imported crt ' +
    'upd utworzono utworzenia utworzony zmodyfikowano modyfikacji zmieniono zmiany aktualizacji ' +
    'zaktualizowano usunieto usuniecia wpisu zapisu dodano dodania importu synchronizacji',
);
const TIME = set('at on date data dt ts time timestamp datetime last ostatniej row rekordu utc');
const COUNTER = set(
  'version wersja ver sort sorting order ordering kolejnosc lp seq sequence revision rev row rownum ' +
    'etag checksum crc',
);
/** These keep the row in order as a text too. A hash does not: it may be one of an e-mail or a PESEL. */
const STAMP = set('version wersja ver revision rev etag checksum crc');
/** A key with such a name is a number that a person or an account was given. */
const ACCOUNT = set('account accounts konto konta rachunek rachunku card karta karty');
const GIVEN = set('nr numer number num no');
const FLAG = set(
  'active inactive aktywny aktywna aktywne nieaktywny enabled disabled deleted usuniety usunieta ' +
    'usuniete archived archiwalny archiwalna visible hidden widoczny widoczna published opublikowany ' +
    'opublikowana locked default domyslny domyslna synced exported imported draft is czy flag flaga',
);
/** How much of something, for goods and for a record alike. */
const COUNTED = set(
  'qty quantity ilosc vat tax rate stawka podatek rabat discount cents grosze net gross netto brutto min max',
);
/** Of which kind, for goods and for a record alike. */
const SORTS = set(
  'type typ rodzaj category kategoria status stan currency waluta size rozmiar color kolor model',
);
/** What only goods have, and how a list of goods or codes calls its entries. */
const SOLD = set(
  'price prices cena ceny sku ean isbn stock magazyn magazynowy mag jednostka jm unit',
);
const GOODS = set('producent producer manufacturer brand marka weight waga');
/** What somebody ordered, asked for or gave back belongs to that person, whatever its columns are. */
const ORDERED = set(
  'order orders zamowienie zamowienia zamowien zlecenie zlecenia zlecen request requests wniosek wniosku ' +
    'wnioski wnioskow zgloszenie zgloszenia zgloszen reklamacja reklamacje reklamacji zwrot zwroty zwrotu ' +
    'zwrotow return returns refund refunds cart carts koszyk koszyki koszyka basket invoice invoices ' +
    'faktura faktury faktur receipt paragon paragony paragonu booking bookings reservation reservations ' +
    'rezerwacja rezerwacje rezerwacji purchase purchases zakup zakupy zakupu sale sales sprzedaz umowa ' +
    'umowy contract contracts',
);
const LABEL = set('name nazwa title tytul code kod symbol skrot label slug');

const split = (name: string): string[] =>
  normalizeName(name)
    .split('_')
    .filter((w) => w.length > 0);
const wordsOf = (f: SchemaField): string[] =>
  split(f.columnName ?? f.field.split('.').pop() ?? f.field);
const within = (words: readonly string[], ...lists: ReadonlySet<string>[]): boolean =>
  words.length > 0 && words.every((w) => lists.some((l) => l.has(w)));

/**
 * Does this column only keep the row in order? Then nobody has to be asked about it. `ofPerson`: a row of
 * the table is a person, so its number is the number of that person.
 */
export function keepsOrder(f: SchemaField, ofPerson = false): boolean {
  const words = wordsOf(f);
  const type = coarseType(f.nativeType ?? f.rawType);
  // a key leads to a table that is judged on its own
  if (f.references !== undefined) return true;
  const isNumber =
    type === 'number' ||
    f.format === 'uuid' ||
    /uuid|uniqueidentifier|char\s*\(\s*36\s*\)/i.test(f.rawType ?? '');
  const given = words.some((w) => ACCOUNT.has(w) || (ofPerson && GIVEN.has(w)));
  if (f.primaryKey === true && isNumber && !(given && !words.some((w) => KEY.has(w)))) return true;
  // without facts in the schema the name has to do; a text `insurance_id` may be the number itself
  if (words.some((w) => KEY.has(w)) && (isNumber || type === 'unknown' || words.length === 1))
    return true;
  if (within(words, COUNTER) && (isNumber || type === 'unknown' || within(words, STAMP)))
    return true;
  if (type === 'boolean') return within(words, FLAG);
  if (type === 'date' || f.format === 'date-time')
    return (
      within(words, WRITTEN, TIME) &&
      words.some((w) => WRITTEN.has(w) || w === 'timestamp' || w === 'ts')
    );
  return false;
}

/** How much or how many, for a number. A weight or a height is left out: of a person it is about health. */
const MEASURE = set(
  'kwota kwoty amount total sum suma razem wartosc value cena ceny price koszt koszty cost costs oplata fee kurs procent percent pct proc udzial zaliczka zadatek deposit doplata subtotal zaplacono paid liczba count licznik counter sztuk szt items pozycji litry litrow liters km przebieg mileage distance dystans metraz powierzchnia area m2 pojemnosc capacity dlugosc length szerokosc width pietro floor czas trwania duration minuty minutes godziny godzin hours dni days rok year miesiac month tydzien week kwartal quarter okres period semestr sezon season kolejnosc pozycja position rzad row sektor sector miejsce seat limit zl pln eur usd gr jednostkowa unit per za kg start stop od do from to poczatkowy koncowy poczatkowe koncowe l ml g mm cm mb bytes bajty masa gramatura porcji porcje opak opakowan zebrano uzyto widzow headcount robocizny czesci materialow mat laczna laczny srednia godz osobogodziny',
);
/** Of a row that is a person this may be pay or a debt. */
const SUM = set('kwota kwoty amount total sum suma razem wartosc value');
/** Before and after tax, or with and without the packaging. */
const NET = set('brutto netto gross net');
const SIZE = set('powierzchnia area m2 masa kg waga weight pojemnosc capacity');
/** What an employer, an office or a club counts for a person. The vocabulary knows `wyplaty` and `payroll`. */
const PAYROLL = set(
  'skladka skladki skladek contribution contributions zus ppk krus potracenie potracenia potracen ' +
    'deduction deductions premia premie premii bonus bonuses prowizja prowizje commission commissions',
);
/** The same in the names of old systems, where `skl` may be a shop too. */
const PAYROLL_SHORT = set('plac lplac lpl wynagr wyn potr skl prem nadg zasil');
/** Goods, services and what was paid for them, besides `SOLD` and `ORDERED`. */
const TRADE = set(
  'vat nip fv sprz produkt produkty product products towar towary usluga uslugi service services oferta ' +
    'oferty offer offers wycena wyceny quote quotes abonament abonamenty subscription subscriptions ' +
    'platnosc platnosci payment payments transakcja transakcje transaction transactions',
);
/** Of these, work may be the subject: a contract says what a person earns. */
const CONTRACT = set('umowa umowy contract contracts');

/**
 * Words of an amount that may be what this person earns, owes or pays in, so it is asked about. An amount
 * before and after tax is pay unless the table shows goods, an order or an invoice.
 */
export function moneyOf(
  entity: string,
  columns: readonly SchemaField[],
  ofPerson: boolean,
): (word: string) => boolean {
  const name = split(entity);
  const trade = [...name, ...columns.flatMap(wordsOf)].some(
    (w) => TRADE.has(w) || SOLD.has(w) || (ORDERED.has(w) && !CONTRACT.has(w)),
  );
  const pay = ofPerson || name.some((w) => PAYROLL.has(w) || (!trade && PAYROLL_SHORT.has(w)));
  return (w) => (pay && SUM.has(w)) || ((pay || !trade) && NET.has(w));
}

/** What happened to the paper and not to the person, for a yes or no. */
const PAID = set(
  'paid oplacone oplacona oplacony zaplacone zaplacona sent wyslano wyslany wyslane approved zatwierdzone ' +
    'zatwierdzony zatwierdzona processed przetworzono completed zrealizowano closed zamkniete cancelled canceled ' +
    'wycofana anulowane returned zwrocone refunded printed wydrukowane',
);
/** Money that a person has or looks for, whatever the table is. */
const HERS = set('budzet budget');
/** Which of a short list, for a short text. */
const KIND = set(
  'state kind jednostka unit jm priorytet priority poziom level klasa class tryb mode zrodlo source kanal channel marka brand wersja version kolejka queue etap stage faza phase sektor sector',
);
/** Ordinary words for a moment that the vocabulary would take for something about a life. */
const MOMENT = set('declared zgloszenia sesji');
/**
 * An examination, a vaccination, a certificate for work, a sick leave: here even a date or a yes and no says
 * something about health. These are the short forms; the vocabulary of the rules knows the whole words.
 */
const EXAMINED = set(
  'bad badan badanie badania lek lekarskie med medicals orz orzecz zdol zdolnosc zdolny szczep szczepien san sanit ' +
    'sanepid sanepidu sanitarna sanitarne sanitarnej sanitarny sanitary epid chor zwol zwolnienie zwolnienia ' +
    'niepeln niepelnospr inwal ciaz vacc vax immun physical fit fitness sicknote disab preg',
);
/** With `no` or `nr` this is the number that one calls. */
const CALLED = set('call callback contact kontakt mobile mob cell kom tel phone fax');
/** The number of a paper or a place, not of a person: `nr_faktury`, `room_no`. */
const NUMBERED = set(
  'faktury faktura fv invoice zamowienia order paragonu receipt rezerwacji booking reservation zlecenia job ' +
    'przesylki shipment parcel tracking pokoju pok room sali stolika table partii batch lot serii linii line ' +
    'uchwaly dostawy delivery dokumentu dok document wydania issue po',
);

/** What the vocabulary of the rules knows about a name, without the words of the lists here. */
export type Meaning =
  /** Every word is known, and none of them speaks of a person's life, health, beliefs or money. */
  'ordinary' | 'telling' | 'unknown';

/**
 * Does this column only complete the record of a person: how much, how many, when, of which kind? Then it
 * is stated once for the table and not asked about one by one. It is data of that person all the same. The
 * name and the type have to say it together: a text called `kwota` can hold anything, and a name that
 * nobody knows is a question whatever its type is.
 */
export function completesRecord(
  f: SchemaField,
  table: {
    /** A row is a person. */
    ofPerson: boolean;
    /** The table itself is about health, beliefs, pay or crime: what it counts is the point of it. */
    sensitive: boolean;
    /** See `moneyOf`. */
    money: (word: string) => boolean;
  },
  meaningOf: (words: readonly string[]) => Meaning,
): boolean {
  const words = wordsOf(f).filter((w) => !/^\d+$/.test(w));
  const type = coarseType(f.nativeType ?? f.rawType);
  const left = (...lists: ReadonlySet<string>[]): string[] =>
    words.filter((w) => !lists.some((l) => l.has(w)));
  if (words.some((w) => EXAMINED.has(w))) return false;
  if (words.some((w) => GIVEN.has(w)) && words.some((w) => CALLED.has(w))) return false;
  const ordinary = (rest: readonly string[]): boolean =>
    rest.length === 0 || meaningOf(rest) === 'ordinary';
  if (type === 'date' || f.format === 'date-time') {
    // in a table of people a bare `data` may be the date of birth
    if (table.ofPerson && within(words, set('data date'))) return false;
    // the type says that it is a moment; the name only has to say nothing about a life
    return !table.sensitive && meaningOf(left(MOMENT, WRITTEN, TIME)) !== 'telling';
  }
  if (table.sensitive) return false;
  const numbered =
    words.length > 1 && words.some((w) => GIVEN.has(w) || w === 'kod' || w === 'code');
  if (numbered && !words.some((w) => ACCOUNT.has(w) || /^(?:rejestr|registration|plate)/.test(w))) {
    return ordinary(left(GIVEN, NUMBERED, set('kod code')));
  }
  if (type === 'number' && words.some((w) => HERS.has(w))) return false;
  if (type === 'number' && words.some(table.money) && !words.some((w) => SIZE.has(w))) return false;
  if (type === 'number')
    return (
      words.length > 0 &&
      left(MEASURE, COUNTED).length < words.length &&
      ordinary(left(MEASURE, COUNTED))
    );
  if (type === 'boolean') return left(FLAG, PAID, set('is has czy ma')).length === 0;
  if (type !== 'string') return false;
  // a text of any length can hold a sentence
  const short = /\(\s*(\d+)/.exec(f.rawType ?? '');
  const limited = /enum/i.test(f.rawType ?? '') || (short !== null && Number(short[1]) <= 50);
  return limited && left(KIND, SORTS).length < words.length && ordinary(left(KIND, SORTS));
}

/** `kategoria_id` and `kategorie`: one word in another form. */
function sameWord(a: string, b: string): boolean {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n >= SAME && n >= Math.max(a.length, b.length) - SAME;
}
/** So many letters have to agree, and so many may differ at the end. */
const SAME = 3;

interface Key {
  /** The table that the schema names. */
  to?: string | undefined;
  /** The words of its name without `id`. */
  stem: string[];
}
export interface TableShape {
  /** Is it about people? `followOrders` finds more of them. */
  about: boolean;
  name: string[];
  keys: Key[];
}

/** What the other tables have to know about this one. */
export function shapeOf(
  entity: string,
  columns: readonly SchemaField[],
  about: boolean,
): TableShape {
  const keys = columns.flatMap((f): Key[] => {
    const words = wordsOf(f);
    const stem = words.filter((w) => !KEY.has(w));
    if (f.references !== undefined)
      return [{ to: split(f.references.split('.').pop() ?? '').join(), stem }];
    return stem.length < words.length && stem.length > 0 ? [{ stem }] : [];
  });
  return { about, name: split(entity), keys };
}

/**
 * `stawka_vat_id` where the schema has `stawki_vat`: a key to that table, whatever its words resemble. The
 * table is judged on its own.
 */
export function keysTo(tables: readonly string[]): (f: SchemaField) => boolean {
  const find = byKey([...new Set(tables)].map((t) => ({ name: split(t) })));
  /** `klient_id` stands in many tables. */
  const known = new Map<string, boolean>();
  return (f) => {
    const words = f.references !== undefined ? [] : wordsOf(f);
    if (!words.some((w) => KEY.has(w))) return false;
    const stem = words.filter((w) => !KEY.has(w));
    const key = stem.join();
    const leads = known.get(key) ?? (stem.length > 0 && find({ stem }, () => true));
    known.set(key, leads);
    return leads;
  };
}

/**
 * Finds the tables that a key may lead to, and asks `fits` about each until one does. A schema can have ten
 * thousand tables with keys, and to compare each key with each table took most of a minute. So the tables
 * are found by the beginning of their last word: two forms of a word differ in three letters at most, see
 * `sameWord`.
 */
function byKey<T extends { name: readonly string[] }>(
  tables: readonly T[],
): (key: Key, fits: (table: T) => boolean) => boolean {
  const declared = new Map<string, T[]>();
  const named = new Map<string, T[]>();
  const put = (into: Map<string, T[]>, key: string, table: T): void => {
    const list = into.get(key);
    if (list) list.push(table);
    else into.set(key, [table]);
  };
  for (const t of tables) {
    put(declared, t.name.join(), t);
    const last = t.name.at(-1) ?? '';
    if (last.length >= SAME) put(named, last.slice(0, Math.max(SAME, last.length - SAME)), t);
  }
  return (key, fits) => {
    tick();
    if (key.to !== undefined) return declared.get(key.to)?.some(fits) === true;
    const last = key.stem.at(-1) ?? '';
    for (let n = Math.max(SAME, last.length - 2 * SAME); n <= last.length; n++)
      if (named.get(last.slice(0, n))?.some((t) => leadsTo(key, t.name) && fits(t))) return true;
    return false;
  };
}

/** Does this key lead to that table? By what the schema declares, otherwise by the name. */
function leadsTo({ to, stem }: Key, name: readonly string[]): boolean {
  if (to !== undefined) return to === name.join();
  const from = stem.length - name.length;
  return from >= 0 && name.length > 0 && name.every((w, i) => sameWord(w, stem[from + i] ?? ''));
}

/**
 * What somebody ordered, paid, sent back or put into a basket belongs to that person, also two keys away:
 * the line leads to the order, and the order to the customer. Marks such tables as being about people.
 */
export function followOrders(all: readonly TableShape[]): void {
  const find = byKey(all);
  const ordered = new Set(all.filter((t) => t.name.some((w) => ORDERED.has(w))));
  for (let found = true; found;) {
    found = false;
    for (const t of all) {
      if (t.about) continue;
      if (!t.keys.some((k) => find(k, (o) => o !== t && o.about && ordered.has(o)))) continue;
      t.about = true;
      ordered.add(t);
      found = true;
    }
  }
}

/**
 * Goods and lists of codes by their structure: every open column is a price, an amount or a label. That is
 * not enough, because an invitation has a name and a code too. There has to be a sign as well: another
 * table refers to it, it has a price or a unit, or all its keys lead to such lists (a stock of goods in a
 * warehouse). What belongs to an order, a request or a person is no such list.
 */
export function listsOfThings(
  tables: readonly { shape: TableShape; open: readonly SchemaField[] }[],
): ReadonlySet<TableShape> {
  const out = new Set<TableShape>();
  const shapes = tables.map(({ shape }) => shape);
  const find = byKey(shapes);
  const referred = new Set<TableShape>();
  for (const t of shapes)
    for (const k of t.keys)
      find(k, (to) => {
        if (to !== t) referred.add(to);
        return false;
      });
  const likely = tables.filter(({ shape, open }) => {
    if (shape.about || open.length === 0) return false;
    if (!open.map(wordsOf).every((w) => within(w, SOLD, GOODS, LABEL, COUNTED, SORTS)))
      return false;
    const named = [
      ...shape.name,
      ...shape.keys.flatMap((k) => [...k.stem, ...(k.to?.split(',') ?? [])]),
    ];
    if (named.some((w) => ORDERED.has(w))) return false;
    return !shape.keys.some((k) => find(k, (t) => t !== shape && t.about));
  });
  for (const { shape, open } of likely) {
    const sold = open.map(wordsOf).some((w) => w.some((x) => SOLD.has(x)));
    if (sold || referred.has(shape)) out.add(shape);
  }
  for (let size = -1; size !== out.size;) {
    size = out.size;
    for (const { shape } of likely)
      if (shape.keys.length > 0 && shape.keys.every((k) => find(k, (t) => out.has(t))))
        out.add(shape);
  }
  return out;
}
