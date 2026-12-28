/**
 * What no key and no familiar name ties to a person. Two signs, and neither is ever an answer: a row
 * below hers that somebody else signed, or nobody, and her own value in a column that does not say
 * what it holds. Both keep the request open until a person looks.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ColumnInfo, ForeignKeyInfo } from './catalog.js';
import { countsThings, isFlag, isSmall } from './chance.js';
import { canHoldValue, isFile, valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { joined, linkedTo, sqlOf } from './dialect.js';
import { isOwner } from './graph.js';
import { herKeyColumns, herKeys, holdsKey, inWhole, keysFor, type HerKey } from './her-keys.js';
import {
  namesOtherTable,
  namesOwnRow,
  namesSomebody,
  namesTable,
  bareName,
  personKeys,
} from './key-names.js';
import {
  herPattern,
  hersIn,
  isNumberType,
  isPhoneName,
  same,
  type HerValues,
  type Hers,
} from './own-values.js';
import { kindColumn, kindsOfPerson } from './kinds.js';
import { inTime, limited } from './short-reads.js';
import { pointers } from './links.js';
import { touchingPeople } from './others.js';
import type { PiiColumn } from './pii.js';
import type { RowId, RowIds } from './row-plan.js';
import { q, qt } from './sql.js';
import { hisOwn } from './walls.js';
import type { UncoveredTable } from './types.js';
import { keysWithoutLink, settledUnrelated } from './unclear-rows.js';

/** The same as `written` of the dialect: letter case and spaces do not count. */
const normal = (value: string): string => value.trim().replace(/\s+/g, ' ').toLowerCase();

const isNumber = (c: ColumnInfo): boolean => /^int[248]$/.test(c.udtName);
const isText = (c: ColumnInfo): boolean => valueKind(c) === 'text';
const holdsMail = (c: string): boolean => /(?:^|_)(?:e_?)?mail(?:e|s)?$/.test(normalizeName(c));
const isLogin = (c: string): boolean =>
  /^(?:login|user_?name|nick(?:_?name)?|pseudonim|screen_name|handle)$/.test(normalizeName(c));
const FIRST = /^(?:imie|first_?name|given_?name|name_first)$/;
const LAST = /^(?:nazwisko|last_?name|family_?name|surname|name_last)$/;
const WHOLE = /^(?:imie_(?:i_)?nazwisko|full_?name|display_?name|name|nazwa|osoba)$/;

interface Herself {
  /** Values that nobody else in the table of people has: her number, e-mail, login, full name. */
  sure: ReadonlySet<string>;
  /** Everything written in her row. A first name is there too, so one match proves nothing. */
  all: ReadonlySet<string>;
}

/** A short number is in every table; a long one is nowhere by chance. */
const isLongNumber = (value: string): boolean => /^\d{7,}$/.test(value);

async function herself(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<Herself> {
  const { table, key } = config.subject;
  const { written, both } = sqlOf(catalog);
  const columns = (catalog.tables.get(table)?.columns ?? []).filter(isText);
  const at = qt(catalog.schema, table);
  const own = new Map<string, string>();
  if (columns.length > 0) {
    const r = await client.query<Record<string, string | null>>(
      `SELECT ${columns.map((c, i) => `${written(q(c.name))} AS c${i}`).join(', ')} FROM ${at} WHERE ${q(key)} = $1`,
      [subject],
    );
    columns.forEach((c, i) => {
      const v = r.rows[0]?.[`c${i}`];
      if (v !== null && v !== undefined && v !== '') own.set(c.name, v);
    });
  }
  const keys = await herKeys(client, catalog, config, subject);
  const names = [...own.keys()];
  const first = names.find((c) => FIRST.test(normalizeName(c)));
  const last = names.find((c) => LAST.test(normalizeName(c)));
  const candidates: { value: string; where: string }[] = names
    .filter((c) => holdsMail(c) || isLogin(c) || WHOLE.test(normalizeName(c)))
    .map((c) => ({ value: own.get(c) ?? '', where: written(q(c)) }));
  if (first !== undefined && last !== undefined)
    for (const [a, b] of [
      [first, last],
      [last, first],
    ] as const)
      candidates.push({
        value: `${own.get(a) ?? ''} ${own.get(b) ?? ''}`,
        where: written(both(q(a), q(b))),
      });
  // As the server writes it: it made the other side small too.
  const sure = new Set(keys.map((k) => own.get(k.column) ?? normal(k.value)));
  for (const { value, where } of candidates) {
    const r = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM ${at} WHERE ${where} = $1`,
      [value],
    );
    if (r.rows[0]?.n === '1') sure.add(value);
  }
  return {
    sure,
    all: new Set([...own.values(), ...sure]),
  };
}

/** Why a place may be hers and may be somebody else's. */
type MaybeWhy = 'her_rows' | 'same_value' | 'same_name' | 'in_list' | 'set_aside';

/** The whole name of a person of the table of people, as SQL: one column, or two of them both ways round. */
function nameOf(catalog: Catalog, person: string, at = ''): string[] {
  const { written, both } = sqlOf(catalog);
  const texts = (catalog.tables.get(person)?.columns ?? []).filter(isText).map((c) => c.name);
  const first = texts.find((c) => FIRST.test(normalizeName(c)));
  const last = texts.find((c) => LAST.test(normalizeName(c)));
  const of = (c: string): string => `${at}${q(c)}`;
  return [
    ...texts.filter((c) => WHOLE.test(normalizeName(c))).map((c) => written(of(c))),
    ...(first !== undefined && last !== undefined
      ? [written(both(of(first), of(last))), written(both(of(last), of(first)))]
      : []),
  ];
}

/** A link of the config to the person that, says the config as well, makes no row hers. */
const isAside = (catalog: Catalog, config: ConnectorConfig, fk: ForeignKeyInfo): boolean =>
  fk.source === 'config' && fk.refTable === config.subject.table && !isOwner(catalog, config, fk);

/**
 * Rows that a key gives to her over any number of tables, beside those of the plan: an invoice under an order
 * that a rule keeps is reached by no step, and it is hers all the same. Also rows that only name her by a key,
 * such as an order she packed: they are said where links are. A row of somebody else is no way further down.
 */
async function hersByKeys(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
): Promise<Map<string, Set<RowId>>> {
  const person = config.subject.table;
  const out = new Map<string, Set<RowId>>();
  let ways = new Map([...own].filter(([, rows]) => rows.size > 0));
  while (ways.size > 0) {
    const next = new Map<string, Set<RowId>>();
    for (const fk of catalog.foreignKeys) {
      const above = ways.get(fk.refTable);
      if (above === undefined || fk.table === person || !catalog.tables.has(fk.table)) continue;
      const direct = fk.refTable === person;
      // `owner: []` beside a key that only the config knows: nothing says these rows anywhere else.
      if (direct && isAside(catalog, config, fk)) continue;
      // A row with a key of its own to a person is hers by that key, not by a list it stands in.
      if (!direct && personKeys(catalog, person, fk.table).length > 0) continue;
      const params: unknown[] = [subject];
      const where = linkedTo(
        fk,
        qt(catalog.schema, fk.refTable),
        ids.among(fk.refTable, above, params),
      );
      const his = hisOwn(catalog, config, fk.table);
      const seen = (r: RowId): boolean =>
        own.get(fk.table)?.has(r) === true || out.get(fk.table)?.has(r) === true;
      // `$1` is asked for by `hisOwn` alone. `client` is the one of `limited`, which sends only what is used.
      const all = await ids.matching(client, fk.table, where, params);
      const theirs =
        his === undefined
          ? new Set<RowId>()
          : await ids.matching(client, fk.table, `${where} AND ${his}`, params);
      for (const r of all) {
        if (seen(r)) continue;
        if (direct || !theirs.has(r))
          out.set(fk.table, (out.get(fk.table) ?? new Set<RowId>()).add(r));
        if (!theirs.has(r)) next.set(fk.table, (next.get(fk.table) ?? new Set<RowId>()).add(r));
      }
    }
    ways = next;
  }
  return out;
}

/** Her first and last name together, both ways round, as the server writes them small. Never one word alone. */
async function namesOf(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  subject: string,
): Promise<string[]> {
  const { table, key } = config.subject;
  const asked = nameOf(catalog, table);
  if (asked.length === 0) return [];
  const r = await client.query<Record<string, string | null>>(
    `SELECT ${asked.map((x, i) => `${x} AS c${i}`).join(', ')} FROM ${qt(catalog.schema, table)} WHERE ${q(key)} = $1`,
    [subject],
  );
  const found = asked.flatMap((_, i) => r.rows[0]?.[`c${i}`] ?? []);
  return [...new Set(found.filter((n) => n.length >= 5 && n.trim().includes(' ')))];
}

// --------------------------------------------------------------- who wrote it

const WRITER =
  'autor|author|nadawca|sender|napisal|dodal|tworca|creator|poster|commenter|komentujacy|recenzent|reviewer|zglaszajacy|reporter|podpis|signed|signature';
/** `autor`, `author_name`, `comment_author_email`, `nick`, `kto`, `created_by`. */
const SIGNED = new RegExp(
  `^(?:(?:\\w+_)?(?:${WRITER})(?:_(?:name|nazwa|imie|nazwisko|e?_?mail|login|nick|nickname))?|nick(?:_?name)?|pseudonim|login|user_?name|uzytkownik|user|kto|who|od|from|(?:created|written|posted|added|sent|submitted|dodan[ey]|napisan[ey]|wyslan[ey]|utworzon[ey])_(?:by|przez))$`,
);
/** Where people write to each other. Remarks and descriptions (`uwagi`, `opis`) are not here. */
const SPEECH =
  /(?:^|_)(?:tresc|content|body|message|wiadomosc|komentarz|comment|reply|odpowiedz|text|tekst|wpis|opinia|recenzja|review)$/;
const NAMES_PERSON =
  /(?:person-name|username|social-handle|employment|external-account|person-number|court-party)$/;
const NAME_RULE = /(?:^|-)(?:person-name|username|social-handle|email)$/;

export interface Unsigned {
  column: string;
  /** Nothing in the row says who wrote it. */
  unsigned: boolean;
}

/**
 * Rows that are hers only through the row above them, in tables without any key to people, when their
 * text names somebody else as the author or when somebody wrote something and nothing says who.
 */
export async function signedByOthers(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
): Promise<Map<string, Map<RowId, Unsigned>>> {
  const person = config.subject.table;
  const { written } = sqlOf(catalog);
  const out = new Map<string, Map<RowId, Unsigned>>();
  let her: Herself | undefined;
  for (const [table, rows] of own) {
    if (table === person || rows.size === 0) continue;
    if (personKeys(catalog, person, table).length > 0) continue;
    const numbered = keysWithoutLink(catalog, config, table);
    const columns = (catalog.tables.get(table)?.columns ?? []).filter(
      (c) =>
        !numbered.includes(c.name) &&
        !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c.name)) &&
        config.tables[table]?.notPerson.some((n) => n.column === c.name) !== true,
    );
    const speech = columns.filter((c) => isText(c) && SPEECH.test(normalizeName(c.name)));
    const named = new Set(
      (pii.get(table) ?? []).filter((p) => NAME_RULE.test(p.rule)).map((p) => p.column),
    );
    const signed = columns.filter(
      (c) => (isText(c) || isNumber(c)) && SIGNED.test(normalizeName(c.name)),
    );
    const who = [
      ...signed,
      ...(speech.length === 0
        ? []
        : columns.filter(
            (c) =>
              !signed.includes(c) &&
              !speech.includes(c) &&
              isText(c) &&
              (named.has(c.name) || holdsMail(c.name) || FIRST.test(c.name) || LAST.test(c.name)),
          )),
    ];
    if (who.length + speech.length === 0) continue;
    her ??= await herself(client, catalog, config, subject);
    const params: unknown[] = [];
    const among = ids.among(table, rows, params);
    const shown = [...who, ...speech, ...numbered.map((name) => ({ name }))];
    const r = await client.query<Record<string, string | null>>(
      `SELECT ${ids.id(table)} AS k, ${shown.map((c, i) => `${written(q(c.name))} AS c${i}`).join(', ')}
         FROM ${qt(catalog.schema, table)} WHERE ${among}`,
      params,
    );
    const list = new Map<RowId, Unsigned>();
    for (const row of r.rows) {
      const value = (i: number): string => row[`c${i}`] ?? '';
      // A number says it better than a text; whose number it is, is looked at elsewhere.
      if (numbered.some((_, i) => value(who.length + speech.length + i) !== '')) continue;
      const filled = who.map((c, i) => ({ c, v: value(i) })).filter((x) => x.v !== '');
      const { sure, all } = her;
      if (filled.some((x) => sure.has(x.v))) continue;
      if (filled.length > 1 && filled.every((x) => all.has(x.v))) continue;
      const [author] = filled;
      const said = speech.find((_, i) => value(who.length + i) !== '');
      if (author) list.set(row.k ?? '', { column: author.c.name, unsigned: false });
      else if (said) list.set(row.k ?? '', { column: said.name, unsigned: true });
    }
    if (list.size > 0) out.set(table, list);
  }
  return out;
}

// ------------------------------------------------------ what the column is about

/** Words that say "a quantity, a state, an order of things". A number there is no person. */
const MEASURE = new Set(
  (
    'ilosc ile liczba sztuk szt qty quantity count counter licznik total sum suma razem kwota cena price cost koszt amount value wartosc netto brutto net gross ' +
    'rabat znizka discount procent percent pct marza margin prowizja commission bonus vat tax podatek stawka rate kurs ocena rating score wynik punkty points pkt saldo balance limit min max minimum maximum ' +
    'stan stany stock zapas waga weight height wysokosc width szerokosc length dlugosc depth glebokosc rozmiar size pojemnosc capacity powierzchnia area temperatura lat lon lng ' +
    'rok year miesiac month dzien day dni days tydzien week godzina hour hours godziny minuta minuty minutes sekundy seconds ms czas duration time timeout termin wiek age ttl ' +
    'wersja version revision rev seq sequence kolejnosc order sort position pozycja poz lp index idx no nr numer number poziom level rank priority priorytet waznosc ' +
    'status state type typ kind rodzaj flag flags flaga mode tryb role rola aktywny active enabled deleted kod code zip port http bytes bajty grosze gr cents centy ' +
    'pietro floor rzad row kolumna miejsce miejsca seats page pages strony proba proby attempts retries retry sku ean isbn indeks symbol barcode hash token slug ' +
    'method metoda warehouse magazyn shelf polka regal channel kanal source zrodlo lang language jezyk currency waluta country kraj region category kategoria brand marka color kolor variant wariant group grupa package paczka carrier przewoznik wyswietlenia views clicks klikniecia likes dislikes glosy votes'
  ).split(' '),
);
/** The place of a row in its own table, or the number of something at another system. */
const ELSEWHERE =
  /^(?:parent|nadrzedn\w*|root|external|ext|legacy|old|stare?|remote|zewnetrzn\w*)(?:_|$)/;

/** Can a short number in this column be the number of a person? Only a name that proves it can not. */
function mayBePerson(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  c: string,
  /** Columns whose name leads to another table that is there, as `table column`. */
  elsewhere: ReadonlySet<string>,
): boolean {
  // `post_id` where there is `wp_posts`: customers and posts both count from 1.
  if (elsewhere.has(`${table} ${c}`)) return false;
  const name = normalizeName(c);
  const words = name.split('_').filter((w) => w !== '');
  // `numer_klienta`, `nr_osoby`
  if (words.some((w) => namesSomebody(`${w}_id`, config.subject.table))) return true;
  if (words.some((w) => MEASURE.has(w)) || ELSEWHERE.test(name)) return false;
  const bare = bareName(c);
  // Shops on MySQL: `id_lang` beside `ps_lang`, `id_address_delivery` beside `ps_address`.
  const turned = catalog.sql?.other ? /^id_(.+)$/.exec(name)?.[1]?.split('_') : undefined;
  if (
    turned?.some((_, i) => {
      const start = turned.slice(0, i + 1).join('_');
      return [...catalog.tables.keys()].some((t) => t === start || t.endsWith(`_${start}`));
    }) === true
  )
    return false;
  // `magazyn_id` where there is a table `magazyny`: the key was never declared, but it is no riddle.
  return ![...catalog.tables.keys()].some(
    (t) => t !== config.subject.table && (namesTable(bare, t) || namesTable(words.at(-2) ?? '', t)),
  );
}

export interface Guess {
  table: string;
  /** Columns that may hold the number of a person: a short number equal to hers was found. */
  numbers: string[];
  /** Columns in which a value that points at her alone was found, also inside a longer text. */
  values: string[];
}
export interface Guesses {
  found: Guess[];
  /** What the search did not reach or cannot look into, with the reason. */
  notSearched: {
    table: string;
    columns?: string[];
    why: NonNullable<UncoveredTable['why']>;
    more?: number;
    /** Rows with a value that may be hers or somebody else's. */
    rows?: number;
  }[];
  /** Columns that were really read, by table. */
  searched: ReadonlyMap<string, ReadonlySet<string>>;
  /** The pattern for her values, read before anything is changed. */
  pattern: Hers | undefined;
  /** Values that may be hers or somebody else's: `HerValues.maybe`. */
  maybe: Hers | undefined;
  /** Values of her own row that another person has too. */
  common: Hers | undefined;
  /** Her first and last name together, in small letters. */
  names: readonly string[];
  /** The shop's own addresses: `HerValues.shop`. */
  shop: ReadonlySet<string>;
  watched: Hers | undefined;
  /** Values of her rows that are the shop's own, and were not looked for. */
  shared: { table: string; column: string; values: number; own?: true; grouped?: true }[];
  /** Numbers equal to hers that are only numbers. Said, and asked about by nobody. See `chance.ts`. */
  chance: { table: string; columns: string[] }[];
  /** What was read of her own row a moment ago: `HerValues`. A second look reads it again. */
  checked: HerValues['checked'];
  /** The time ended before it was known what points at her alone: no table was searched. */
  late: boolean;
  /**
   * Condition for the rows of a column found so; adds its value to `params`. `numbers`: the column holds
   * nothing but numbers of persons. In any other text a row with "1" alone says nothing about her.
   */
  match: (table: string, column: string, params: unknown[], numbers: boolean) => string;
  /** Is this a column that may hold the number of a person, whatever was found in it? */
  riddle: (table: string, column: string) => boolean;
}
export const noGuesses: Guesses = {
  found: [],
  notSearched: [],
  searched: new Map(),
  pattern: undefined,
  maybe: undefined,
  common: undefined,
  names: [],
  shop: new Set(),
  watched: undefined,
  shared: [],
  chance: [],
  checked: new Map(),
  late: false,
  match: () => 'false',
  riddle: () => false,
};

/** Everything that can show a value of hers as text; files and impossible types are no text. */
const isLongText = (c: ColumnInfo): boolean => canHoldValue(c.udtName) && !isFile(c.udtName);

/**
 * Columns nobody can look into: files, and an index for searching that keeps only words. Not where a key
 * says whose the row is, nor where the database makes the index of the row itself.
 */
function filesOf(
  catalog: Catalog,
  config: ConnectorConfig,
  table: string,
  planned: boolean,
): string[] {
  if (planned || personKeys(catalog, config.subject.table, table).length > 0) return [];
  const settled = new Set(config.tables[table]?.notSearched.map((n) => n.column));
  return (catalog.tables.get(table)?.columns ?? [])
    .filter(
      (c) =>
        (isFile(c.udtName) || c.udtName === 'tsvector') && !c.generated && !settled.has(c.name),
    )
    .map((c) => c.name);
}

/**
 * `klient`, `odbiorca`, `kontrahent`, `nr_klienta`: a column that names a person, also without `_id`, the way the
 * names of keys are read.
 */
const namesPersonOf =
  (person: string) =>
  (column: string): boolean =>
    namesSomebody(column, person) ||
    // `nr_klienta`, `numer_klienta`: a word of the name, also in another case (`klienta` for `klient`).
    normalizeName(column)
      .split('_')
      .some(
        (w) =>
          w !== '' &&
          (namesSomebody(`${w}_id`, person) ||
            namesSomebody(`${w.replace(/(?:a|y|u|ow|i)$/, '')}_id`, person)),
      );

/**
 * Her number, e-mail, phone and other values of hers in rows that the plan does not know. Looked up in
 * the data, so nobody else is asked about them. The search has a limit of time: a table it did not
 * reach is named, never passed over.
 */
export async function guessedColumns(
  client: pg.Client,
  catalog: Catalog,
  config: ConnectorConfig,
  ids: RowIds,
  own: ReadonlyMap<string, ReadonlySet<RowId>>,
  subject: string,
  pii: ReadonlyMap<string, readonly PiiColumn[]>,
  /** The moment the whole search of this run ends. */
  end: number = Date.now() + config.connection.searchTimeoutMs,
  /** `table column` of the links that this run empties itself. */
  cut: ReadonlySet<string> = new Set(),
): Promise<Guesses> {
  const person = config.subject.table;
  const named = namesPersonOf(person);
  const namesPerson = (column: string): boolean =>
    named(column) && !namesOtherTable(catalog, column, person);
  const keys = await herKeys(client, catalog, config, subject);
  // A number that somebody else has too points at nobody: like an e-mail of two people.
  const alone = keys.filter((k) => k.shared === undefined);
  const isShort = (v: string): boolean => /^\d+$/.test(v) && !isLongNumber(v);
  /** Her short numbers that this column is compared with: those of one column of hers (`keysFor`). */
  const shortAt = (column: string): string[] =>
    keysFor(alone, column)
      .map((k) => k.value)
      .filter(isShort);
  const short = alone
    .filter((k) => k.weak !== true)
    .map((k) => k.value)
    .filter(isShort);
  const {
    pattern,
    maybe,
    common,
    watched,
    left,
    shop,
    shared,
    checked,
    phones,
    numbers: hersShort,
    late,
  } = await herPattern(client, catalog, config, subject, pii, end, { ids, own });
  const sql = sqlOf(catalog);
  const reader = limited(client, sql, end, config.connection.statementTimeoutMs);
  const elsewhere = new Set(pointers(catalog, config).map((p) => `${p.table} ${p.column}`));
  const isNumbers = (table: string, column: string, params: unknown[]): string => {
    const info = catalog.tables.get(table)?.columns.find((c) => c.name === column);
    // Her `0012` is 12 in a column of whole numbers.
    params.push(info !== undefined && isNumber(info) ? inWhole(shortAt(column)) : shortAt(column));
    return sql.anyOf(sql.numberText(q(column)), params.length);
  };
  // `2223344` in the key of a log or in an order number is chance; in a text, or in a column of phones, of
  // contacts or of people, it is her.
  const whereIn = (table: string, column: string): 'text' | 'phone' | 'number' | 'key' => {
    const info = catalog.tables.get(table);
    const c = info?.columns.find((x) => x.name === column);
    if (c === undefined) return 'text';
    if (isPhoneName(column) || namesPerson(column)) return 'phone';
    const own = info?.primaryKey.length === 1 && info.primaryKey[0] === column;
    if (own || elsewhere.has(`${table} ${column}`)) return 'key';
    return isNumberType(c.udtName) ? 'number' : 'text';
  };
  const hersAt = (table: string, column: string): Hers | undefined =>
    pattern && hersIn(pattern, whereIn(table, column));
  const isHers = (table: string, column: string, params: unknown[]): string => {
    const these = hersAt(table, column);
    return these === undefined ? 'false' : sql.matches(q(column), these, params);
  };
  /**
   * Her phone as a whole number in a column of numbers that is no key: there it may be chance, so it is only
   * compared and asked about, never said to point at her alone.
   */
  const phoneAt = (table: string, column: string): boolean =>
    phones.length > 0 &&
    whereIn(table, column) === 'number' &&
    config.tables[table]?.notPerson.some((n) => n.column === column) !== true &&
    !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column));
  const isPhone = (column: string, params: unknown[]): string => {
    params.push(phones);
    return sql.anyOf(sql.numberText(q(column)), params.length);
  };
  /** Her short number in a column that names a person: compared, and asked about. */
  // A second number of hers only in the column that is compared with it: her old id 3 is no customer 3.
  const numbered = new Set(keys.map((k) => k.value));
  const shortHere = (column: string): string[] => {
    const first = keysFor(alone, column);
    const values = new Set(first.map((k) => k.value));
    // Her own key too, where the search by the names of keys does not read the column (`nr_klienta_txt`):
    // otherwise her id there would be compared by nobody.
    const own = namesSomebody(column, person)
      ? []
      : first.filter((k) => k.own === true && isShort(k.value)).map((k) => k.value);
    return [...new Set([...hersShort.filter((v) => !numbered.has(v) || values.has(v)), ...own])];
  };
  const ownAt = (table: string, column: string): boolean =>
    shortHere(column).length > 0 &&
    table !== person &&
    !namesOwnRow(catalog, table, column, person) &&
    namesPerson(column) &&
    !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column));
  // Compared the way her keys are (`holdsKey`): `007`, `7.0` and `+7` in a text are her 7 as well.
  const isOwn = (table: string, column: string, params: unknown[]): string =>
    holdsKey(
      catalog,
      table,
      column,
      shortHere(column).map((value) => ({ column, value, type: 'text' })),
      params,
      'hers',
    ).hers;
  /**
   * Her number with letters that is too short to be looked for in texts (`N-70`, `AB12`), for a column the
   * lists of names compare with it (`keysFor`): `nr_klienta` beside her `nr_klienta`. Whole and equal, so
   * no chance; without this nobody would compare it, and her row would be named nowhere.
   */
  const letteredHere = (column: string): HerKey[] =>
    keysFor(alone, column).filter(
      (k) =>
        k.own !== true &&
        k.weak !== true &&
        !/^[\d\s.()/-]+$/.test(k.value) &&
        !(k.value.length >= 6 && /\d/.test(k.value)),
    );
  const letteredAt = (table: string, column: string): boolean =>
    table !== person &&
    letteredHere(column).length > 0 &&
    !namesOwnRow(catalog, table, column, person) &&
    config.tables[table]?.notPerson.some((n) => n.column === column) !== true &&
    !catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(column));
  const isLettered = (table: string, column: string, params: unknown[]): string =>
    holdsKey(catalog, table, column, letteredHere(column), params, 'hers').hers;
  /** Columns that may hold her short number as the number of a person, by table. */
  const numberColumns = new Set<string>();
  /** What makes a row of this column a number that may be hers: the same in the first look and in its rows. */
  const weakAt = (table: string, column: string, params: unknown[]): string | undefined => {
    const parts = [
      ...(numberColumns.has(`${table} ${column}`) ? [isNumbers(table, column, params)] : []),
      ...(phoneAt(table, column) ? [isPhone(column, params)] : []),
      ...(ownAt(table, column) ? [isOwn(table, column, params)] : []),
      ...(letteredAt(table, column) ? [isLettered(table, column, params)] : []),
    ];
    return parts.length === 0 ? undefined : `(${parts.join(' OR ')})`;
  };
  /** The columns of the table of people that hold a number somebody is called by. */
  const numbersOfPeople = herKeyColumns(catalog, config).map((c) => c.name);
  const found: Guess[] = [];
  const chance: Guesses['chance'] = [];
  const long = short.filter((v) => !isSmall(v));
  const touches = touchingPeople(catalog, config, pii);
  const searched = new Map<string, Set<string>>();
  const notSearched: Guesses['notSearched'] = [
    ...left.map(({ table, column, more }) => ({
      table,
      columns: [column],
      why: 'too_many' as const,
      more,
    })),
    // Another person has it too: not looked for, and until a person looked the case stays open.
    ...shared
      .filter((x) => x.own === true)
      .map(({ table, column }) => ({ table, columns: [column], why: 'shared' as const })),
  ];
  for (const [table, info] of [...catalog.tables].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const settings = config.tables[table];
    if (settings?.exclude === true) continue;
    if (settledUnrelated(config, table, info.columns)) continue;
    const files = table === person ? [] : filesOf(catalog, config, table, own.has(table));
    if (files.length > 0) notSearched.push({ table, columns: files, why: 'type' });
    // `pesel` or `phone` holding "1": the rules know what that is, and it is no number of a person here.
    // A column they call a person (`wystawil`) may well hold one.
    const understood = new Set(
      (pii.get(table) ?? [])
        .filter((p) => p.question === undefined && !NAMES_PERSON.test(p.rule))
        .map((p) => p.column),
    );
    const isKey = (c: string): boolean =>
      catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c));
    const numbers = info.columns.filter(
      (c) =>
        (isNumber(c) || isText(c)) &&
        // Other people are people: their numbers are their own.
        table !== person &&
        short.length > 0 &&
        !isKey(c.name) &&
        !namesSomebody(c.name, person) &&
        // `id` is the number of the row itself, also in a table that declares no primary key.
        !(info.primaryKey.length === 1 && info.primaryKey[0] === c.name) &&
        !/^(?:id|pk|uuid|guid|row_?id)$/.test(normalizeName(c.name)) &&
        !understood.has(c.name) &&
        settings?.notPerson.some((n) => n.column === c.name) !== true &&
        mayBePerson(catalog, config, table, c.name, elsewhere),
    );
    // A column the plan or the search by name already compares is not asked about twice.
    const values = info.columns.filter(
      (c) =>
        (late || hersAt(table, c.name) !== undefined) &&
        isLongText(c) &&
        !isKey(c.name) &&
        // Her number under the name of a key is compared with it; a text there may hold more.
        !(isNumber(c) && keysWithoutLink(catalog, config, table).includes(c.name)),
    );
    // Without any value of hers alone there is nothing to look for, and that is said.
    // Read for what it can hold: a column that cannot hold her values at all is searched as well.
    if (!late)
      searched.set(
        table,
        new Set(
          info.columns
            .filter((c) => isLongText(c) && hersAt(table, c.name) === undefined)
            .map((c) => c.name),
        ),
      );
    for (const c of numbers) numberColumns.add(`${table} ${c.name}`);
    const weak = info.columns.filter(
      (c) => table !== person && weakAt(table, c.name, []) !== undefined,
    );
    if (weak.length + values.length === 0) continue;
    if (late) {
      notSearched.push({ table, why: 'time' });
      continue;
    }
    const params: unknown[] = [];
    const look = [
      ...weak.map((c) => ({ c, strong: false, sql: weakAt(table, c.name, params) ?? 'false' })),
      ...values.map((c) => ({ c, strong: true, sql: isHers(table, c.name, params) })),
    ];
    const mine = own.get(table);
    let rest = mine && mine.size > 0 ? ` AND NOT ${ids.among(table, mine, params)}` : '';
    if (table === person) {
      params.push(subject);
      rest += ` AND ${sql.differs(q(config.subject.key), `$${params.length}`)}`;
    }
    const at = qt(catalog.schema, table);
    const alone = (): boolean => (mine?.size ?? 0) === 0 && !touches(table);
    const hits = await inTime(async () => {
      const r = await reader.query<Record<string, string | null>>(
        `SELECT ${look.map((l, i) => `${sql.yesNo(sql.some(l.sql))} AS c${i}`).join(', ')} FROM ${at} WHERE (${look.map((l) => l.sql).join(' OR ')})${rest}`,
        params,
      );
      const hit: Guess = { table, numbers: [], values: [] };
      const only: string[] = [];
      for (const [i, l] of look.entries()) {
        if (r.rows[0]?.[`c${i}`] !== 'true') continue;
        // A column of text holds numbers of persons only when it holds nothing but numbers; `+12345`, `012345`
        // and `12345.0` are numbers too. A column that names a person holds hers whatever else stands in it.
        if (!l.strong && isText(l.c) && !ownAt(table, l.c.name) && !letteredAt(table, l.c.name)) {
          // A login or a uuid of a person is a number of a person too, whatever it is written with: beside
          // them the column still holds nothing else, and her id in it is asked about. One condition for
          // each column of the people, so that the server can hash them.
          const theirs = numbersOfPeople
            .map(
              (c) =>
                ` AND NOT EXISTS (SELECT 1 FROM ${qt(catalog.schema, person)} p WHERE ${sql.eq(sql.trim(sql.asText(`p.${q(c)}`)), sql.trim(sql.asText(`${at}.${q(l.c.name)}`)))})`,
            )
            .join('');
          const words = await reader.query(
            `SELECT 1 FROM ${at} WHERE ${sql.notOnlyDigits(q(l.c.name))}${theirs} LIMIT 1`,
          );
          if ((words.rowCount ?? 0) > 0) continue;
        }
        const { name } = l.c;
        const counts = countsThings(name);
        if (!l.strong && isNumber(l.c) && (counts || isFlag(name)) && alone()) {
          // What would speak against chance: a long number of hers, or a flag that is no flag. Whole numbers
          // need no cast and no parameter, so this is the same SQL on every server. Keep it so.
          const against = counts
            ? long.length > 0
              ? `IN (${long.join(', ')})`
              : ''
            : 'NOT IN (0, 1)';
          const other =
            against === ''
              ? undefined
              : await reader.query(`SELECT 1 FROM ${at} WHERE ${q(name)} ${against} LIMIT 1`);
          if ((other?.rowCount ?? 0) === 0) {
            only.push(name);
            continue;
          }
        }
        (l.strong ? hit.values : hit.numbers).push(name);
      }
      return { hit, only };
    });
    if (hits === undefined) notSearched.push({ table, why: 'time' });
    else {
      searched.set(table, new Set([...(searched.get(table) ?? []), ...look.map((l) => l.c.name)]));
      const { hit, only } = hits;
      if (hit.numbers.length + hit.values.length > 0) found.push(hit);
      if (only.length > 0) chance.push({ table, columns: only });
    }
  }
  /**
   * What may be hers and may be somebody else's. One read of a table, after everything that points at her alone:
   * a value that stands only in her other rows, one that a second person has too, her whole name, her number in
   * a list of numbers. The place is named; no answer makes the rows hers.
   */
  const names = late ? [] : await inTime(() => namesOf(reader, catalog, config, subject));
  const reached = late
    ? new Map<string, Set<RowId>>()
    : await inTime(() => hersByKeys(reader, catalog, config, ids, own, subject));
  /**
   * SQL: a key gives this row to a person for whom `is` holds, straight or over the rows above it. The value or
   * the name is his own there, and nobody has to look.
   */
  const givenTo = (
    table: string,
    at: string,
    is: string,
    above: readonly string[] = [],
  ): string[] => {
    const people = `${qt(catalog.schema, person)} p WHERE`;
    const keys = personKeys(catalog, person, table);
    return [
      // Any key to him explains why his phone stands in the row, also one that only says who reported it. For the
      // rows below, only a key that makes the row his.
      ...keys
        .filter((fk) => above.length === 0 || isOwner(catalog, config, fk))
        .map((fk) => `EXISTS (SELECT 1 FROM ${people} ${joined(fk, at, 'p')} AND (${is}))`),
      ...keysWithoutLink(catalog, config, table).map(
        (c) =>
          `EXISTS (SELECT 1 FROM ${people} ${sql.eq(sql.trim(sql.asText(`p.${q(config.subject.key)}`)), sql.trim(sql.asText(`${at}.${q(c)}`)))} AND (${is}))`,
      ),
      ...(keys.length > 0 || above.length > 3 ? [] : catalog.foreignKeys)
        .filter((fk) => fk.table === table && ![person, table, ...above].includes(fk.refTable))
        .flatMap((fk) => {
          const up = `o${above.length}`;
          const his = givenTo(fk.refTable, up, is, [...above, table]);
          return his.length === 0
            ? []
            : [
                `EXISTS (SELECT 1 FROM ${qt(catalog.schema, fk.refTable)} ${up} WHERE ${joined(fk, at, up)} AND (${his.join(' OR ')}))`,
              ];
        }),
    ];
  };
  for (const [table, info] of late ? [] : catalog.tables) {
    if (config.tables[table]?.exclude === true) continue;
    if (settledUnrelated(config, table, info.columns)) continue;
    if (notSearched.some((n) => n.table === table && n.why === 'time')) continue;
    if (names === undefined || reached === undefined) {
      notSearched.push({ table, why: 'time' });
      continue;
    }
    const params: unknown[] = [];
    const at = qt(catalog.schema, table);
    const loose = table === person ? [] : keysWithoutLink(catalog, config, table);
    const values = (these: Hers | undefined): { name: string; sql: string }[] =>
      these === undefined
        ? []
        : info.columns.flatMap((c) => {
            const here = isLongText(c) ? hersIn(these, whereIn(table, c.name)) : undefined;
            return here ? [{ name: c.name, sql: sql.matches(q(c.name), here, params) }] : [];
          });
    const kinds: { why: MaybeWhy; look: { name: string; sql: string }[]; not: string[] }[] = [
      { why: 'her_rows', look: values(maybe), not: [] },
      { why: 'same_value', look: values(common?.hers), not: [] },
      { why: 'same_name', look: [], not: [] },
      { why: 'in_list', look: [], not: [] },
      { why: 'set_aside', look: [], not: [] },
    ];
    const [, twice, called, listed, aside] = kinds;
    if (twice && twice.look.length > 0) {
      const places = (common?.at ?? []).map((x) => {
        params.push([x.is]);
        return { ...x, place: params.length };
      });
      const has = (at: string): string =>
        places
          .map(({ column, kind, place }) => sql.anyOf(same(kind, `${at}${q(column)}`, sql), place))
          .join(' OR ');
      // The row of the other person, and the rows a key gives to him: there the value is his.
      twice.not = table === person ? [has('')] : givenTo(table, at, has('p.'));
    }
    if (called && table !== person && names.length > 0) {
      const texts = info.columns.filter(isText).map((c) => c.name);
      const first = texts.find((c) => FIRST.test(normalizeName(c)));
      const last = texts.find((c) => LAST.test(normalizeName(c)));
      params.push(names);
      const place = params.length;
      const most = Math.max(...names.map((n) => n.length)) + 8;
      const least = Math.min(...names.map((n) => n.length));
      const is = (x: string): string =>
        `CASE WHEN ${sql.chars(sql.asText(x))} BETWEEN ${least} AND ${most} THEN ${sql.anyOf(sql.written(x), place)} ELSE false END`;
      called.look = [
        ...texts.map((name) => ({ name, sql: is(q(name)) })),
        ...(first !== undefined && last !== undefined
          ? [{ name: last, sql: is(sql.both(q(first), q(last))) }]
          : []),
      ];
      // The row of a namesake is his. Under the order of anybody else her name says that he bought for her.
      const namesake = nameOf(catalog, person, 'p.').map((x) => sql.anyOf(x, place));
      called.not = givenTo(table, at, namesake.join(' OR '));
    }
    if (listed && table !== person)
      listed.look = info.columns.flatMap(({ name, udtName }) => {
        const one = name.replace(/(?<=[a-z])s$/i, '');
        if (!/^_int[248]$/.test(udtName)) return [];
        if (config.tables[table]?.notPerson.some((n) => n.column === name) === true) return [];
        if (
          !namesPerson(one) &&
          !(/_?id$/i.test(one) && mayBePerson(catalog, config, table, one, elsewhere))
        )
          return [];
        const numbers = keysFor(alone, one)
          .map((k) => k.value)
          .filter((v) => /^\d+$/.test(v));
        if (numbers.length === 0) return [];
        params.push(numbers);
        return [
          {
            name,
            sql: `EXISTS (SELECT 1 FROM unnest(${q(name)}) x WHERE x::text = ANY ($${params.length}::text[]))`,
          },
        ];
      });
    // "This column never names a person", but one beside it says of whom the number is, and here it is she.
    for (const { column } of table === person ? [] : (config.tables[table]?.notPerson ?? [])) {
      const kind = kindColumn(info.columns, column);
      if (aside === undefined || kind === undefined) continue;
      const which = await inTime(async () => ({
        these: await kindsOfPerson(reader, catalog, table, kind, person),
      }));
      const { hers } = holdsKey(catalog, table, column, keysFor(alone, column), params, 'hers');
      if (which?.these) params.push(which.these);
      const she = which?.these ? ` AND ${sql.anyOf(sql.asText(q(kind)), params.length)}` : '';
      aside.look.push({ name: column, sql: `((${hers})${she})` });
    }
    // Her address in a column that the config links to her and puts aside in one breath (`owner: []`).
    for (const fk of catalog.foreignKeys) {
      if (aside === undefined || fk.table !== table || !isAside(catalog, config, fk)) continue;
      if (fk.columns.some((c) => cut.has(`${table} ${c}`))) continue;
      params.push(subject);
      const she = `${q(config.subject.key)} = $${params.length}`;
      const linked = linkedTo(fk, qt(catalog.schema, person), she);
      for (const name of fk.columns) aside.look.push({ name, sql: `(${linked})` });
    }
    const asked = kinds.filter((k) => k.look.length > 0);
    if (asked.length === 0) continue;
    // Not her own rows, and not those a value or a number of hers names already. A key is compared by nobody there.
    const keyed = (c: string): boolean =>
      catalog.foreignKeys.some((fk) => fk.table === table && fk.columns.includes(c));
    const named = info.columns.flatMap((c) => [
      ...(isLongText(c) && !keyed(c.name) ? [isHers(table, c.name, params)] : []),
      ...[table === person ? undefined : weakAt(table, c.name, params)].filter(
        (x) => x !== undefined,
      ),
      ...(loose.includes(c.name)
        ? [holdsKey(catalog, table, c.name, keysFor(alone, c.name), params, 'hers').hers]
        : []),
    ]);
    const mine = own.get(table);
    if (mine && mine.size > 0) named.push(ids.among(table, mine, params));
    const below = reached.get(table);
    if (below) named.push(ids.among(table, below, params));
    if (table === person) {
      params.push(subject);
      named.push(`NOT ${sql.differs(q(config.subject.key), `$${params.length}`)}`);
    }
    // An empty column compares to nothing, and nothing is no reason to leave the row out.
    const none = (x: string): string => `CASE WHEN ${x} THEN 1 ELSE 0 END = 0`;
    const rest = named.filter((x) => x !== 'false').map((x) => ` AND ${none(x)}`);
    const wanted = asked.map((k) => ({
      ...k,
      where: [`(${k.look.map((l) => l.sql).join(' OR ')})`, ...k.not.map(none)].join(' AND '),
    }));
    const r = await inTime(() =>
      reader.query<Record<string, string | null>>(
        `SELECT ${wanted
          .flatMap((k, i) => [
            `${sql.countIf(k.where)} AS n${i}`,
            ...k.look.map(
              (l, j) => `${sql.yesNo(sql.some(`(${l.sql}) AND ${k.where}`))} AS c${i}_${j}`,
            ),
          ])
          .join(
            ', ',
          )} FROM ${at} WHERE (${wanted.map((k) => `(${k.where})`).join(' OR ')})${rest.join('')}`,
        params,
      ),
    );
    if (r === undefined) {
      notSearched.push({ table, why: 'time' });
      continue;
    }
    for (const [i, { why, look }] of wanted.entries()) {
      const columns = [
        ...new Set(look.filter((_, j) => r.rows[0]?.[`c${i}_${j}`] === 'true').map((l) => l.name)),
      ];
      if (columns.length === 0) continue;
      notSearched.push({ table, columns, why, rows: Number(r.rows[0]?.[`n${i}`] ?? 0) });
      for (const c of columns) searched.get(table)?.delete(c);
    }
  }
  return {
    found,
    searched,
    pattern,
    maybe,
    common: common?.hers,
    names: names ?? [],
    shop,
    watched,
    shared,
    chance,
    checked,
    late,
    notSearched,
    riddle: (table, column) => {
      const keys = catalog.foreignKeys.filter(
        (fk) => fk.table === table && fk.columns.includes(column),
      );
      // A key to the person that only the config knows holds whatever was written into the column: her
      // second number stands there as before the answer that made it a key.
      const said = keys.some((fk) => fk.source === 'config' && fk.refTable === person);
      return (
        table !== person &&
        !namesOwnRow(catalog, table, column, person) &&
        (numberColumns.has(`${table} ${column}`) ||
          namesPerson(column) ||
          said ||
          letteredAt(table, column)) &&
        !keys.some((fk) => fk.source === 'database' || fk.refTable !== person)
      );
    },
    match: (table, column, params, numbers) => {
      const weak = numbers ? weakAt(table, column, params) : undefined;
      return `${sql.yesNo(`${weak === undefined ? '' : `${weak} OR `}${isHers(table, column, params)}`)} = 'true'`;
    },
  };
}
