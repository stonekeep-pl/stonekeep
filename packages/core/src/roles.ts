/**
 * Why a column needs no question: what it does in its row, never what its name is about. In a table
 * about people every other column is found or asked about, also one with an ordinary name: a room, a
 * role, an amount or the date of a document says something about the person there.
 */
import { coarseType, normalizeName } from './normalize.js';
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
/** What only goods have, and how a list of goods or codes calls its entries. */
const SOLD = set(
  'price prices cena ceny sku ean isbn stock magazyn magazynowy mag jednostka jm unit',
);
const GOODS = set(
  'qty quantity ilosc producent producer manufacturer brand marka vat tax rate stawka podatek rabat ' +
    'discount weight waga',
);
/** What somebody ordered, asked for or gave back belongs to that person, whatever its columns are. */
const ORDERED = set(
  'order orders zamowienie zamowienia zamowien zlecenie zlecenia zlecen request requests wniosek wniosku ' +
    'wnioski wnioskow zgloszenie zgloszenia zgloszen reklamacja reklamacje reklamacji zwrot zwroty zwrotu ' +
    'zwrotow return returns refund refunds cart carts koszyk koszyki koszyka basket invoice invoices ' +
    'faktura faktury faktur receipt paragon paragony paragonu booking bookings reservation reservations ' +
    'rezerwacja rezerwacje rezerwacji purchase purchases zakup zakupy zakupu sale sales sprzedaz umowa ' +
    'umowy contract contracts',
);
const LABEL = set(
  'name nazwa title tytul code kod symbol skrot label slug type typ rodzaj category kategoria status stan ' +
    'currency waluta cents grosze net gross netto brutto min max size rozmiar color kolor model',
);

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
  'kwota kwoty amount total sum suma razem wartosc value cena ceny price koszt koszty cost costs oplata fee ' +
    'netto brutto net gross vat tax podatek rabat discount stawka rate kurs procent percent pct proc udzial ' +
    'zaliczka zadatek deposit doplata subtotal zaplacono paid ilosc qty quantity liczba count licznik counter ' +
    'sztuk szt items pozycji litry litrow liters km przebieg mileage distance dystans metraz powierzchnia area ' +
    'm2 pojemnosc capacity dlugosc length szerokosc width pietro floor czas trwania duration minuty minutes ' +
    'godziny godzin hours dni days rok year miesiac month tydzien week kwartal quarter okres period semestr ' +
    'sezon season kolejnosc pozycja position rzad row sektor sector miejsce seat max min limit zl pln eur usd ' +
    'gr cents grosze jednostkowa unit per za kg szt start stop od do from to poczatkowy koncowy ' +
    'poczatkowe koncowe l ml g mm cm mb bytes bajty masa gramatura porcji porcje opak opakowan zebrano uzyto ' +
    'widzow headcount robocizny czesci materialow mat pln laczna laczny srednia godz osobogodziny',
);
/** Of a row that is a person this may be pay or a debt. */
const SUM = set('kwota kwoty amount total sum suma razem wartosc value');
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
  'status stan state typ type rodzaj kind kategoria category waluta currency jednostka unit jm priorytet ' +
    'priority poziom level klasa class tryb mode zrodlo source kanal channel kolor color rozmiar size marka ' +
    'brand model wersja version kolejka queue etap stage faza phase sektor sector',
);
/** Ordinary words for a moment that the vocabulary would take for something about a life. */
const MOMENT = set('declared zgloszenia sesji');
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
  },
  meaningOf: (words: readonly string[]) => Meaning,
): boolean {
  const words = wordsOf(f).filter((w) => !/^\d+$/.test(w));
  const type = coarseType(f.nativeType ?? f.rawType);
  const left = (...lists: ReadonlySet<string>[]): string[] =>
    words.filter((w) => !lists.some((l) => l.has(w)));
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
  if (type === 'number' && words.some((w) => HERS.has(w) || (table.ofPerson && SUM.has(w))))
    return false;
  if (type === 'number')
    return words.length > 0 && left(MEASURE).length < words.length && ordinary(left(MEASURE));
  if (type === 'boolean') return left(FLAG, PAID, set('is has czy ma')).length === 0;
  if (type !== 'string') return false;
  // a text of any length can hold a sentence
  const short = /\(\s*(\d+)/.exec(f.rawType ?? '');
  const limited = /enum/i.test(f.rawType ?? '') || (short !== null && Number(short[1]) <= 50);
  return limited && left(KIND).length < words.length && ordinary(left(KIND));
}

/** `kategoria_id` and `kategorie`: one word in another form. */
function sameWord(a: string, b: string): boolean {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n >= 3 && n >= Math.max(a.length, b.length) - 3;
}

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
  const names = [...new Set(tables)].map(split);
  return (f) => {
    if (f.references !== undefined || !wordsOf(f).some((w) => KEY.has(w))) return false;
    const stem = wordsOf(f).filter((w) => !KEY.has(w));
    return stem.length > 0 && names.some((name) => leadsTo({ stem }, name));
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
  const ordered = new Set(all.filter((t) => t.name.some((w) => ORDERED.has(w))));
  for (let found = true; found;) {
    found = false;
    for (const t of all) {
      if (t.about) continue;
      const of = [...ordered].find(
        (o) => o !== t && o.about && t.keys.some((k) => leadsTo(k, o.name)),
      );
      if (!of) continue;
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
  const likely = tables.filter(({ shape, open }) => {
    if (shape.about || open.length === 0) return false;
    if (!open.map(wordsOf).every((w) => within(w, SOLD, GOODS, LABEL))) return false;
    const named = [
      ...shape.name,
      ...shape.keys.flatMap((k) => [...k.stem, ...(k.to?.split(',') ?? [])]),
    ];
    if (named.some((w) => ORDERED.has(w))) return false;
    return !tables.some(
      ({ shape: t }) => t !== shape && t.about && shape.keys.some((k) => leadsTo(k, t.name)),
    );
  });
  for (const { shape, open } of likely) {
    const sold = open.map(wordsOf).some((w) => w.some((x) => SOLD.has(x)));
    const referred = tables.some(
      ({ shape: t }) => t !== shape && t.keys.some((k) => leadsTo(k, shape.name)),
    );
    if (sold || referred) out.add(shape);
  }
  for (let size = -1; size !== out.size;) {
    size = out.size;
    for (const { shape } of likely)
      if (
        shape.keys.length > 0 &&
        shape.keys.every((k) => [...out].some((t) => leadsTo(k, t.name)))
      )
        out.add(shape);
  }
  return out;
}
