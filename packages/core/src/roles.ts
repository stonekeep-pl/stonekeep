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
  /** Is it about people? */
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

/** Does this key lead to that table? By what the schema declares, otherwise by the name. */
function leadsTo({ to, stem }: Key, name: readonly string[]): boolean {
  if (to !== undefined) return to === name.join();
  const from = stem.length - name.length;
  return from >= 0 && name.length > 0 && name.every((w, i) => sameWord(w, stem[from + i] ?? ''));
}

/**
 * Goods or a list of codes by its structure: every open column is a price, an amount or a label. That is
 * not enough, because an invitation has a name and a code too. There has to be a sign as well: another
 * table refers to it, or it has a price or a unit. What belongs to an order, a request or a person is no
 * such list: the lines of an order say what somebody bought.
 */
export function listsThings(
  table: TableShape,
  open: readonly SchemaField[],
  all: readonly TableShape[],
): boolean {
  const words = open.map(wordsOf);
  if (!words.every((w) => within(w, SOLD, GOODS, LABEL))) return false;
  const named = [
    ...table.name,
    ...table.keys.flatMap((k) => [...k.stem, ...(k.to?.split(',') ?? [])]),
  ];
  if (named.some((w) => ORDERED.has(w))) return false;
  const others = all.filter((t) => t !== table);
  if (others.some((t) => t.about && table.keys.some((k) => leadsTo(k, t.name)))) return false;
  return (
    words.some((w) => w.some((x) => SOLD.has(x))) ||
    others.some((t) => t.keys.some((k) => leadsTo(k, table.name)))
  );
}
