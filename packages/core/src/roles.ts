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
    'etag checksum hash crc',
);
const FLAG = set(
  'active inactive aktywny aktywna aktywne nieaktywny enabled disabled deleted usuniety usunieta ' +
    'usuniete archived archiwalny archiwalna visible hidden widoczny widoczna published opublikowany ' +
    'opublikowana locked default domyslny domyslna synced exported imported draft is czy flag flaga',
);
/** What only goods have, and how a list of goods or codes calls its entries. */
const GOODS = set(
  'price prices cena ceny sku ean isbn stock magazyn magazynowy mag qty quantity ilosc jednostka jm unit ' +
    'producent producer manufacturer brand marka vat stawka rabat discount weight waga',
);
const LABEL = set(
  'name nazwa title tytul code kod symbol skrot label slug type typ rodzaj category kategoria status stan ' +
    'currency waluta cents grosze net gross netto brutto min max size rozmiar color kolor model',
);

const wordsOf = (f: SchemaField): string[] =>
  normalizeName(f.columnName ?? f.field.split('.').pop() ?? f.field)
    .split('_')
    .filter((w) => w.length > 0);
const within = (words: readonly string[], ...lists: ReadonlySet<string>[]): boolean =>
  words.length > 0 && words.every((w) => lists.some((l) => l.has(w)));

/** Does this column only keep the row in order? Then nobody has to be asked about it. */
export function keepsOrder(f: SchemaField): boolean {
  const words = wordsOf(f);
  const type = coarseType(f.nativeType ?? f.rawType);
  // a key leads to a table that is judged on its own
  if (f.references !== undefined) return true;
  const isNumber =
    type === 'number' ||
    f.format === 'uuid' ||
    /uuid|uniqueidentifier|char\s*\(\s*36\s*\)/i.test(f.rawType ?? '');
  if (f.primaryKey === true && isNumber) return true;
  // without facts in the schema the name has to do; a text `insurance_id` may be the number itself
  if (words.some((w) => KEY.has(w)) && (isNumber || type === 'unknown' || words.length === 1))
    return true;
  if (within(words, COUNTER)) return true;
  if (type === 'boolean') return within(words, FLAG);
  if (type === 'date' || f.format === 'date-time')
    return (
      within(words, WRITTEN, TIME) &&
      words.some((w) => WRITTEN.has(w) || w === 'timestamp' || w === 'ts')
    );
  return false;
}

/** Goods or a list of codes by its structure: every column is a price, an amount or a label. */
export function listsThings(columns: readonly SchemaField[]): boolean {
  const all = columns.map(wordsOf);
  const goods = all.some((words) => words.some((w) => GOODS.has(w)));
  return all.every((words) => within(words, GOODS, LABEL)) && (goods || all.length <= 3);
}
