/**
 * What no key and no familiar name ties to a person. Two signs, and neither is ever an answer: a row
 * below hers that somebody else signed, or nobody, and her own value in a column that does not say
 * what it holds. Both keep the request open until a person looks.
 */
import type pg from 'pg';
import { normalizeName } from '../normalize.js';
import type { Catalog, ColumnInfo } from './catalog.js';
import { countsThings, isFlag, isSmall } from './chance.js';
import { canHoldValue, isFile, valueKind } from './coltypes.js';
import type { ConnectorConfig } from './config.js';
import { herKeys } from './her-keys.js';
import { namesSomebody, namesTable, bareName, personKeys } from './key-names.js';
import { herPattern, holdsHers, type HerValues, type Hers } from './own-values.js';
import { inTime, limited } from './short-reads.js';
import { pointers } from './links.js';
import { touchingPeople } from './others.js';
import type { PiiColumn } from './pii.js';
import type { RowId, RowIds } from './row-plan.js';
import { asText, q, qt } from './sql.js';
import type { UncoveredTable } from './types.js';
import { keysWithoutLink, settledUnrelated } from './unclear-rows.js';

/** Compared the way people write: letter case and spaces do not count. */
const written = (column: string): string =>
  `lower(regexp_replace(btrim(${asText(column)}), '\\s+', ' ', 'g'))`;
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
        where: written(`(${q(a)}::text || ' ' || ${q(b)}::text)`),
      });
  const sure = new Set(keys.map((k) => normal(k.value)));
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
  }[];
  /** Columns that were really read, by table. */
  searched: ReadonlyMap<string, ReadonlySet<string>>;
  /** The pattern for her values, read before anything is changed. */
  pattern: Hers | undefined;
  /** Values of her rows that are the shop's own, and were not looked for. */
  shared: { table: string; column: string; values: number }[];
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
  match: (column: string, params: unknown[], numbers: boolean) => string;
}
export const noGuesses: Guesses = {
  found: [],
  notSearched: [],
  searched: new Map(),
  pattern: undefined,
  shared: [],
  chance: [],
  checked: new Map(),
  late: false,
  match: () => 'false',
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
): Promise<Guesses> {
  const person = config.subject.table;
  const short = (await herKeys(client, catalog, config, subject))
    // A number that somebody else has too points at nobody: like an e-mail of two people.
    .filter((k) => k.shared === undefined)
    .map((k) => k.value)
    .filter((v) => /^\d+$/.test(v) && !isLongNumber(v));
  const { pattern, left, shared, checked, late } = await herPattern(
    client,
    catalog,
    config,
    subject,
    pii,
    end,
    { ids, own },
  );
  const reader = limited(client, end, config.connection.statementTimeoutMs);
  const elsewhere = new Set(pointers(catalog, config).map((p) => `${p.table} ${p.column}`));
  const isNumbers = (column: string, params: unknown[]): string => {
    params.push(short);
    return `btrim(${q(column)}::text) = ANY ($${params.length}::text[])`;
  };
  const isHers = (column: string, params: unknown[]): string =>
    pattern === undefined ? 'false' : holdsHers(pattern, params)(q(column));
  const found: Guess[] = [];
  const chance: Guesses['chance'] = [];
  const long = short.filter((v) => !isSmall(v));
  const touches = touchingPeople(catalog, config, pii);
  const searched = new Map<string, Set<string>>();
  const notSearched: Guesses['notSearched'] = left.map(({ table, column, more }) => ({
    table,
    columns: [column],
    why: 'too_many',
    more,
  }));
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
        (pattern !== undefined || late) &&
        isLongText(c) &&
        !isKey(c.name) &&
        // Her number under the name of a key is compared with it; a text there may hold more.
        !(isNumber(c) && keysWithoutLink(catalog, config, table).includes(c.name)),
    );
    // Without any value of hers alone there is nothing to look for, and that is said.
    if (pattern === undefined && !late)
      searched.set(table, new Set(info.columns.filter(isLongText).map((c) => c.name)));
    if (numbers.length + values.length === 0) continue;
    if (late) {
      notSearched.push({ table, why: 'time' });
      continue;
    }
    const params: unknown[] = [];
    const look = [
      ...numbers.map((c) => ({ c, strong: false, sql: isNumbers(c.name, params) })),
      ...values.map((c) => ({ c, strong: true, sql: isHers(c.name, params) })),
    ];
    const mine = own.get(table);
    let rest = mine && mine.size > 0 ? ` AND NOT ${ids.among(table, mine, params)}` : '';
    if (table === person) {
      params.push(subject);
      rest += ` AND ${q(config.subject.key)} IS DISTINCT FROM $${params.length}`;
    }
    const at = qt(catalog.schema, table);
    const alone = (): boolean => (mine?.size ?? 0) === 0 && !touches(table);
    const hits = await inTime(async () => {
      const r = await reader.query<Record<string, string | null>>(
        `SELECT ${look.map((l, i) => `(bool_or(${l.sql}))::text AS c${i}`).join(', ')} FROM ${at} WHERE (${look.map((l) => l.sql).join(' OR ')})${rest}`,
        params,
      );
      const hit: Guess = { table, numbers: [], values: [] };
      const only: string[] = [];
      for (const [i, l] of look.entries()) {
        if (r.rows[0]?.[`c${i}`] !== 'true') continue;
        // A column of text holds numbers of persons only when it holds nothing but numbers.
        if (!l.strong && isText(l.c)) {
          const words = await reader.query(
            `SELECT 1 FROM ${at} WHERE ${asText(q(l.c.name))} !~ '^\\s*[0-9]*\\s*$' LIMIT 1`,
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
  return {
    found,
    searched,
    pattern,
    shared,
    chance,
    checked,
    late,
    notSearched,
    match: (column, params, numbers) =>
      numbers
        ? `(${isNumbers(column, params)} OR ${isHers(column, params)})`
        : isHers(column, params),
  };
}
