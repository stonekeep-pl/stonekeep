/** Names of keys and columns: which of them say "this is the person", and which only may. */
import { normalizeName } from '../normalize.js';
import type { Catalog, ForeignKeyInfo } from './catalog.js';

/**
 * A closed list. A key with any other name (`lekarz_id`, `autor_id`, `created_by`, `owner_id`) leads to
 * a person too, but it may say who did something, so a person is asked.
 */
export const PERSON_WORDS =
  'user|uzytkownik|klient|client|customer|account|konto|member|czlonek|person|osoba|pacjent|patient|subscriber|subskrybent|abonent|kursant|uczen|student';
const PERSON = new RegExp(`^(?:${PERSON_WORDS})s?$`);

export const bareName = (column: string): string =>
  normalizeName(column).replace(/_?(?:id|uuid|key|nr|no|email|mail)$/, '');

/** Singular and plural of the table of people, as a column would call it: `klienci` → `klient`. */
export function namesTable(name: string, table: string): boolean {
  if (name.length < 3) return false;
  const t = normalizeName(table);
  const stem = (x: string): string => x.replace(/(?:ies|owie|ci|cy|ki|s|y|i|e|a)$/, '');
  return name === t || `${name}s` === t || `${name}es` === t || stem(name) === stem(t);
}

/** `klient_id`, `customerId`, `users_email`: the column is called like the key of a person. */
export function namesPerson(column: string, subjectTable: string): boolean {
  const name = bareName(column);
  return name !== normalizeName(column) && (PERSON.test(name) || namesTable(name, subjectTable));
}

/** Words for somebody who did something or whom something concerns. Never enough to delete a row. */
const SOMEBODY =
  /^(?:owner|wlasciciel|author|autor|creator|tworca|sender|nadawca|recipient|receiver|odbiorca|buyer|seller|kupujacy|nabywca|sprzedawca|actor|assignee|agent|employee|pracownik|lekarz|doctor|opiekun|contact|kontakt|guest|gosc|profile|profil|lead|reporter|requester|subject|worker|staff|manager|od|do|from|to)$/;
/**
 * The same people in the case Polish uses after "number of": `id_klienta`, `klienta_id`. Some of these are
 * also names of tables: `konta_id` leads to a table `konta` where there is one. See `givesWay`.
 */
export const WHOSE: ReadonlySet<string> = new Set(
  (
    'klienta klientki uzytkownika pacjenta osoby konta czlonka abonenta subskrybenta kursanta ucznia studenta ' +
    'kupujacego odbiorcy nadawcy pracownika lekarza goscia autora'
  ).split(' '),
);
const DID = /(?:^|_)(?:by|przez)(?:_id)?$/;

/** `created_by`, `dodane_przez`. */
export const isDeed = (column: string): boolean => DID.test(normalizeName(column));

/** A column without a foreign key that may hold the key of a person: worth looking for hers. */
export const namesSomebody = (column: string, subjectTable: string): boolean => {
  return saysSomebody(column, subjectTable) || byItsForm(column, subjectTable);
};
const saysSomebody = (column: string, subjectTable: string): boolean => {
  const name = bareName(column);
  return (
    namesPerson(column, subjectTable) ||
    DID.test(normalizeName(column)) ||
    (name !== normalizeName(column) && SOMEBODY.test(name))
  );
};
const byItsForm = (column: string, subjectTable: string): boolean => {
  const name = bareName(column);
  // `id_customer`, `id_klienta`: shops and older Polish programs put the word first. Only clear words:
  // `id_contact` of PrestaShop is a department and `id_guest` a visit.
  const turned = /^id_(.+)$/.exec(normalizeName(column))?.[1];
  return (
    (name !== normalizeName(column) && WHOSE.has(name)) ||
    (turned !== undefined &&
      (PERSON.test(turned) || WHOSE.has(turned) || namesTable(turned, subjectTable)))
  );
};

/**
 * Only the form of the name speaks of a person, so a table that is called exactly so comes first. Otherwise a
 * new word in the list above takes the link to that table away, and a person's "this is hers" counts for nothing.
 */
export const givesWay = (column: string, subjectTable: string): boolean =>
  byItsForm(column, subjectTable) && !saysSomebody(column, subjectTable);

/**
 * `user_id` beside a table `users`, `pracownik_id` beside `pracownicy`: an undeclared key to that table and
 * no column of the table of people, however much its name sounds like a person.
 */
export const namesOtherTable = (
  catalog: Pick<Catalog, 'tables'>,
  column: string,
  subjectTable: string,
): boolean => {
  const name = bareName(column);
  // Polish plurals change the last letter too: `pracownik` and `pracownicy`, `klient` and `klienci`.
  const stem = (x: string): string =>
    normalizeName(x)
      .replace(/(?:ies|owie|cy|ci|ki|s|y|i|e|a)$/, '')
      .replace(/[tkc]$/, '');
  const names = (t: string): boolean => namesTable(name, t) || stem(name) === stem(t);
  return (
    name !== normalizeName(column) &&
    name.length >= 3 &&
    !names(subjectTable) &&
    [...catalog.tables.keys()].some((t) => t !== subjectTable && names(t))
  );
};

/**
 * `wc_customer_lookup.customer_id`: the key of the table itself, or what other tables point at, in a table
 * that has another link to the person (`user_id`). It numbers the rows of this table and names no person,
 * whatever it is called. Without another link the key may well be the number of the customer
 * (`profil.klient_id PRIMARY KEY`): then it is compared, and asked about.
 */
export const namesOwnRow = (
  catalog: Pick<Catalog, 'tables' | 'foreignKeys'>,
  table: string,
  column: string,
  subjectTable: string,
): boolean => {
  const key = catalog.tables.get(table)?.primaryKey ?? [];
  const own =
    (key.length === 1 && key[0] === column) ||
    catalog.foreignKeys.some(
      (fk) => fk.refTable === table && fk.table !== table && fk.refColumns.includes(column),
    );
  return (
    own &&
    table !== subjectTable &&
    catalog.foreignKeys.some(
      (fk) => fk.table === table && fk.refTable === subjectTable && !fk.columns.includes(column),
    )
  );
};

/** One name for a whole key. Parts of a composite key are no key of their own. */
export const keyName = (fk: Pick<ForeignKeyInfo, 'columns'>): string => fk.columns.join('+');

/** Keys from a table into the table of people, each once, without keys of that table into itself. */
export function personKeys(catalog: Catalog, subject: string, table: string): ForeignKeyInfo[] {
  if (table === subject) return [];
  const seen = new Set<string>();
  return catalog.foreignKeys.filter((fk) => {
    if (fk.table !== table || fk.refTable !== subject || seen.has(keyName(fk))) return false;
    seen.add(keyName(fk));
    return true;
  });
}

/** In a composite key (`tenant_id, user_id`) the last column names the person. */
export const isClearKey = (fk: ForeignKeyInfo, subject: string): boolean =>
  fk.refTable === subject && namesPerson(fk.columns.at(-1) ?? '', subject);

/**
 * Words for people by their form, where the rules know no such word: `salesmen`, `moderators`,
 * `konsultanci`, `polecajacy`. Unsure is yes, so a list of things may be asked about.
 */
const ROLE_NAME =
  /(?:m[ae]n|people|persons?|ers?|ors?|ists?|ees?|istants?|ultants?|mates?|heirs?|guides?|coach(?:es)?|cy|rzy|(?<!o)sci|nci|owie|istki|antki|ksiegow[aiey]|polozn[ae]|konsultant|zaloga|kadra|obsluga|ekipa|brygada|druzyna|stron[ay]|part(?:y|ies)|famil(?:y|ies)|ofiar[ay])$/;
/** The same endings in things a shop has. */
const THING_NAME =
  /(?:order|offer|banner|slider|voucher|container|poster|layer|paper|filter|parameter|sticker|folder|header|footer|number|letter|newsletter|cover|buffer|register|calendar|colou?r|factor|sector|sensor|carrier|tier|fee|list|numer|kolor|towar|rower|przewoznicy)s?$/;
export const namesRole = (table: string): boolean => {
  const name = normalizeName(table);
  return ROLE_NAME.test(name) && !THING_NAME.test(name);
};
