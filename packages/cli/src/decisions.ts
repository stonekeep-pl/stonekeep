/**
 * The questions a plan has for a person, in the words of somebody who runs a shop: how many rows, and
 * what happens after each answer. The first answer is always the safe one (nothing more is deleted), and
 * Enter means that one, because the prompt says so. Deleting has to be chosen by its number.
 */
import type {
  ConfigDecision,
  CopyDecision,
  Decision,
  UncoveredTable,
} from '@stonekeep/core/engine';
import { Interrupted } from './hint.js';
import type { Io } from './index.js';

type Owner = Extract<Decision, { kind: 'owner' }>;
type Shared = Extract<Decision, { kind: 'shared' }>;
type Lost = Extract<Decision, { kind: 'place' }>;
type Nameless = Extract<Decision, { kind: 'record_person' }>;
type Retention = Extract<Decision, { kind: 'retention' }>;
/** A question of a deletion or of a copy. */
export type Question = Decision | CopyDecision;

export interface SubjectKey {
  table: string;
  key: string;
}
/** An answer about a place without a link, for this one request. */
export interface PlaceAnswer {
  table: string;
  column: string;
  answer: 'hers' | 'not_hers' | 'leave';
  /** About the rows with a number of hers that another person has too, and only about them. */
  shared?: true;
  /** About the rows with another number of hers than the column is compared with, and only about them. */
  side?: true;
  /** With `side`, where the column has several such questions: the column of hers this one is about. */
  from?: string;
}
export interface Answers {
  config: ConfigDecision[];
  places: PlaceAnswer[];
  /** Copy: tables where somebody did not know whose the rows are. For this one request. */
  unsure: string[];
  /** Not asked yet: an answer of this round may change the question, or settle it. */
  later: (Question | UncoveredTable)[];
}

/** `1 wiersz`, `3 wiersze`, `12 wierszy`. */
export const rowsPl = (n: number): string =>
  `${n} ${n === 1 ? 'wiersz' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'wiersze' : 'wierszy'}`;
/** `1 wiersz dotyczy`, `3 wiersze dotyczą`, `12 wierszy dotyczy`; the same for `2 z nich`. */
export const concernPl = (n: number, may = false): string =>
  /wiersze$/.test(rowsPl(n))
    ? may
      ? 'mogą dotyczyć'
      : 'dotyczą'
    : may
      ? 'może dotyczyć'
      : 'dotyczy';
/** `1 wiersz zostaje`, `3 wiersze zostają`, `12 wierszy zostaje`. */
export const rowsStayPl = (n: number): string =>
  `${rowsPl(n)} ${/wiersze$/.test(rowsPl(n)) ? 'zostają' : 'zostaje'}`;
/** `w 1 wierszu`, `w 5 wierszach`. */
const inRowsPl = (n: number): string => `w ${n} ${n === 1 ? 'wierszu' : 'wierszach'}`;
const RECORDS: Readonly<Record<Retention['record'], string>> = {
  accounting: 'dokumenty księgowe',
  medical: 'dokumentację medyczną',
};
const KEPT: Readonly<Record<Retention['record'], string>> = {
  accounting: 'Dokumenty księgowe',
  medical: 'Dokumentacja medyczna',
};

const sum = (list: readonly { rows: number }[]): number => list.reduce((n, x) => n + x.rows, 0);
/** `rzecz1: 1 wiersz, projekty2: 3 wiersze` */
const byTable = (list: readonly { table: string; rows: number }[]): string =>
  list.map((b) => `${b.table}: ${rowsPl(b.rows)}`).join(', ');
/** Rows of other tables that hang on these and share their fate, or nothing. */
const belowPl = (list: readonly { table: string; rows: number }[] | undefined): string =>
  list?.length
    ? ` Od nich zależ${sum(list) === 1 ? 'y' : 'ą'} ${rowsPl(sum(list))} w innych tabelach (${byTable(list)}).`
    : '';
const list = (names: readonly string[]): string => names.join(', ');
/** One number, several kinds of people: why her number is not enough here, and what a person does now. */
export const kindsPl = (u: UncoveredTable, forCopy = false): string => {
  if (!u.kinds?.length) return '';
  const each = (u.kindRows ?? []).map(
    (k) => `${k.by === undefined ? '' : `${k.by} `}${k.kind} (${rowsPl(k.rows)})`,
  );
  const hers = [...new Set((u.kindRows ?? []).filter((k) => k.person).map((k) => k.kind))];
  const which =
    hers.length > 0 ? `rodzaju ${list(hers)}, jeśli są tej osoby` : 'które są tej osoby';
  return (
    ` ${u.kinds.length > 1 ? `Kolumny ${list(u.kinds)} mówią` : `Kolumna ${list(u.kinds)} mówi`}, czyj jest ten numer${each.length > 0 ? `: ${each.join(', ')}` : ', a są tu różne rodzaje'}.` +
    ` Ten sam numer ma więc ktoś inny albo coś innego, dlatego takich wierszy nie usuwam ani nie kopiuję.` +
    (forCopy
      ? ` Co zrobić: dołącz do kopii ręcznie wiersze ${which}.`
      : ` Co zrobić: usuń w swojej aplikacji albo ręcznie tylko wiersze ${which}, a po przebiegu potwierdź to miejsce: stonekeep request-status raport.json --decisions decyzje.yaml --confirm postgres:${u.table} --role "rola" --evidence "jak sprawdzono".`)
  );
};
const quoted = (name: string): string =>
  /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`;

/** Her phone or address that another customer has too: nobody can tell whose these rows are. */
export const othersHavePl = (u: UncoveredTable, person: string): string =>
  u.othersHave?.length
    ? ` Jej wartość w kolumnie ${list(u.othersHave)} ma też inna osoba z tabeli ${person}, więc sama nie mówi, czyj jest wiersz.`
    : '';

/** Rows that point to rows of hers by the name of a column, without a declared key. */
const hangs = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter((u) => u.reason === 'undeclared_link');
const hangPl = (u: UncoveredTable, forCopy: boolean): string => {
  const n = u.rows ?? 0;
  const [column = ''] = u.columns ?? [];
  return (
    `${u.table}: ${rowsPl(n)} ${/wiersze$/.test(rowsPl(n)) ? 'wskazują' : 'wskazuje'} przez ${column} wiersze tej osoby w tabeli ${u.parent ?? ''}${forCopy ? '' : ', które obejmuje plan'}. ` +
    `Baza nie ma tu klucza obcego: sądzę tak po nazwie kolumny i po równych wartościach (${u.parent ?? ''}.${u.match ?? ''}).`
  );
};

/** A copy: rows with her number in a column that does not say the row is hers, and with nobody else. */
export const onlyNamedPl = (u: UncoveredTable): string =>
  `${u.table}: ${rowsPl(u.rows ?? 0)}, w ${u.rows === 1 ? 'którym' : 'których'} ta osoba jest tylko wskazana (${list(u.columns ?? [])}).`;
const onlyNamed = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter((u) => u.reason === 'only_named');

/** Nobody asks for a name here. Whoever writes the config may put the role instead. */
const AT_TERMINAL = 'osoba przy terminalu';
/** Files, an index of words, tables this role may not read: a person has to look, once. */
const unseen = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter(
    (u) =>
      u.reason === 'not_searched' &&
      u.why !== undefined &&
      u.why !== 'time' &&
      u.why !== 'too_many' &&
      // A person looks at her rows, and no line in the config can end that.
      u.why !== 'shared' &&
      u.why !== 'her_rows' &&
      u.why !== 'same_value' &&
      u.why !== 'same_name' &&
      u.why !== 'in_list' &&
      u.why !== 'set_aside' &&
      u.why !== 'others_too' &&
      // The program should have looked there. Nobody may be offered to end the search of such a column.
      u.why !== 'unknown',
  );
/** Tables the config does not know column by column are settled as a whole. */
const wholeTable = (u: UncoveredTable): boolean =>
  u.why === 'no_rights' ||
  u.why === 'foreign' ||
  u.why === 'foreign_part' ||
  u.why === 'objects' ||
  // A table of another schema has no entry of its own under `tables`.
  u.table.includes('.');
const unseenPl = (u: UncoveredTable): string =>
  `${u.table} (${list(u.columns ?? [])})${u.why === 'no_rights' ? ': ta rola nie może tu czytać' : u.why === 'foreign' ? (u.file ? ': tabela czyta plik albo wynik programu na serwerze bazy' : ': tabela na innym serwerze') : u.why === 'foreign_part' ? ': część tej tabeli leży na innym serwerze (dziedziczy z niej tabela stamtąd), więc nie przeszukano też jej własnych wierszy' : u.why === 'objects' ? ': duże obiekty, czyli pliki w bazie, których nie wskazuje żadna kolumna typu oid' : ''}`;

const places = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter(
    (u) =>
      ['looks_linked', 'other_schema', 'not_linked', 'free_form'].includes(u.reason) &&
      // Found in another schema: there is nothing to decide, only to delete there by hand.
      !(u.reason === 'other_schema' && u.rows !== undefined) &&
      // Nothing to answer here either: the plan line says what to do.
      u.unreached !== true &&
      // Called hers already, and it stays: the same answer would be offered again and change nothing.
      u.heldBelow !== true,
  );
/** No question of its own: about another number of hers, a number of two people, rows of nobody or of others. */
const isPlain = (u: UncoveredTable): boolean => !u.side && !u.sharedKey && !u.nobody && !u.theirs;
/** Her e-mail, phone or key was really found there. */
const found = (u: UncoveredTable): boolean => (u.rows ?? 0) > 0 && (u.columns?.length ?? 0) > 0;

/** Rows of somebody else in which something of hers is written. */
const theirsPl = (u: UncoveredTable): string => {
  const one = u.rows === 1;
  const columns = u.columns ?? [];
  // Called hers by an answer, and naming somebody else too: hers AND his, not "a row of other people".
  if (columns.length > 0 && columns.every((c) => u.both?.includes(c) === true))
    return (
      `${u.table}: ${rowsPl(u.rows ?? 0)} tej osoby (jej numer jest ${columns.length > 1 ? 'w kolumnach' : 'w kolumnie'} ${list(columns)}) ${concernPl(u.rows ?? 0)} też innych osób. ` +
      `O takich wierszach odpowiedź --place nie rozstrzyga, więc ich nie usuwam ani nie kopiuję.`
    );
  return (
    `${u.table}: ${rowsPl(u.rows ?? 0)} ${one ? 'należy' : 'należą'} do innych osób, a ${(u.columns?.length ?? 0) > 1 ? 'w kolumnach' : 'w kolumnie'} ${list(u.columns ?? [])} ` +
    `${one ? 'są' : 'są w nich'} dane tej osoby (np. jej telefon, e-mail albo numer). Tych wierszy nie usuwam ani nie kopiuję.`
  );
};

/** A row with her number that names somebody else too: what `--place` cannot say, and who can. */
const bothPl = (table: string, c: string, subject: { table: string; key: string }): string => {
  const link = `foreignKeys: [{ column: ${quoted(c)}, references: ${subject.table}.${subject.key} }]`;
  return (
    `    w kolumnie ${c} jest numer tej osoby, a wiersz wskazuje też inną osobę: dotyczy obu, a o takich wierszach --place nie rozstrzyga.\n` +
    `    Zostają, cokolwiek odpowiesz: usuń z nich ręcznie tylko dane tej osoby. Żeby raport to zapisał bez pytania, wpisz do konfiguracji:\n` +
    `      zostaw: tables: { ${quoted(table)}: { ${link}, sharedRows: { action: keep, reason: 'dlaczego' } } }\n`
  );
};

/** Nobody's rows, but whoever typed a country in stands behind that country. */
const typedPl = (u: UncoveredTable): string =>
  u.typedBy?.length
    ? ` Wpis na liście, z którego korzystają, mógł dodać ktoś inny (${list(u.typedBy)}).`
    : '';

/** Rows nobody signed: the key to the row above says only where they are. */
const unsignedPl = (d: Shared): string => {
  const n = d.unsigned ?? 0;
  if (n === 0) return '';
  return n === d.rows
    ? ' Nic w nich nie mówi, kto je wpisał: łączy je z tą osobą tylko wiersz nadrzędny.'
    : ` W ${n} z nich nic nie mówi, kto je wpisał.`;
};
/** What the answer "delete" does to rows of other people that point at these rows. Said before it is given. */
const losesPl = (d: Shared): string =>
  d.loses?.length
    ? ` Jeśli ${d.rows === 1 ? 'go' : 'je'} usuniesz, zmienią się wiersze innych osób: ${d.loses
        .map((l) => {
          const many = l.columns.length > 1;
          const what =
            l.value === 'empty'
              ? many
                ? 'zostaną puste'
                : 'zostanie pusta'
              : many
                ? 'dostaną wartość zastępczą z konfiguracji'
                : 'dostanie wartość zastępczą z konfiguracji';
          return `${l.table}: ${inRowsPl(l.rows)} ${many ? 'kolumny' : 'kolumna'} ${list(l.columns)} ${what}`;
        })
        .join('; ')}.`
    : '';
/** Rows that no answer can delete, and what a shop does then. Said before the answer. */
const heldPl = (d: Shared): string =>
  d.held
    ? ` ${d.held.rows === d.rows ? (d.rows === 1 ? 'Tego wiersza' : 'Tych wierszy') : `${rowsPl(d.held.rows)} z nich`} nie da się usunąć: ` +
      `wskazują ${d.held.rows === 1 && d.held.rows === d.rows ? 'go' : 'je'} wiersze, które zostają (${list(d.held.by)}), a to powiązanie nie może być puste. ` +
      (d.held.personGoes
        ? `Cudzych wierszy nie usuwam. Odpowiedź 2 usunie tylko resztę. Wpis tej osoby też zniknie i żadne polecenie już jej potem nie znajdzie: jeśli w ${d.held.rows === 1 ? 'takim wierszu' : 'takich wierszach'} są jej dane, wyczyść je przed usuwaniem (to samo polecenie z --mode anonymize) albo po nim sprawdź ${d.held.rows === 1 ? 'go' : 'je'} ręcznie.`
        : `Cudzych wierszy nie usuwam. Odpowiedź 2 usunie tylko resztę, a dane tej osoby w ${d.held.rows === 1 ? 'takim wierszu' : 'takich wierszach'} wyczyścisz potem tym samym poleceniem z --mode anonymize.`)
    : '';
/** Her number, and another person's too: nobody can say whose these rows are. */
const sharedKeyPl = (u: UncoveredTable, subject: SubjectKey): string => {
  const one = u.rows === 1;
  if (u.numbering !== undefined)
    return (
      `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${list(u.columns ?? [])} ma wartość, która wskazuje dwie osoby z tabeli ${subject.table}: ` +
      `u tej osoby jest w kolumnie ${list(u.numbering.hers)}, a u innej osoby w kolumnie ${list(u.numbering.his)}. ` +
      `Nazwa kolumny nie mówi, którą numerację trzyma, więc ${one ? 'tego wiersza' : 'tych wierszy'} nie usuwam ani nie kopiuję.`
    );
  return (
    `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${list(u.columns ?? [])} ma numer tej osoby, który ma też inna osoba z tabeli ${subject.table}. ` +
    `Nic w ${one ? 'tym wierszu' : 'tych wierszach'} nie mówi, o kogo chodzi, więc ${one ? 'go' : 'ich'} nie usuwam ani nie kopiuję.`
  );
};
/** Rows with the value of another column of her row than the one this column is compared with. */
/** Which column of hers the rows were compared with, and whose number the value is as well. */
export const byPl = (u: UncoveredTable, subject: SubjectKey): string => {
  if (u.by === undefined) return '';
  const { from, alsoHis = [] } = u.by;
  return (
    (from.length > 0
      ? ` U tej osoby ten numer jest w ${from.length === 1 ? 'kolumnie' : 'kolumnach'} ${list(from)} tabeli ${subject.table}.`
      : '') +
    (alsoHis.length > 0
      ? ` Uwaga: w tych wierszach jest numer, który ma inna osoba (${alsoHis.length === 1 ? 'kolumna' : 'kolumny'} ${list(alsoHis)} w tabeli ${subject.table}), więc te wiersze mogą należeć do niej, a nie do osoby z wniosku.`
      : '')
  );
};
/**
 * A column whose name names no person holds her number: the name may be an irregular word for another
 * table (`dziecko_id` beside `dzieci`), which no rule of names can know.
 */
export const GUESS_PL =
  'to może być numer kogoś lub czegoś innego. Zajrzyj do wiersza, zanim odpowiesz.';
const guessPl = (u: UncoveredTable): string => {
  const columns = [...(u.guess ?? []), ...(u.unnamed ?? [])];
  return columns.length > 0
    ? ` Nazwa kolumny ${list(columns)} nie mówi, że chodzi o osobę: ${GUESS_PL}`
    : '';
};
const sidePl = (u: UncoveredTable, subject: SubjectKey, never = u.side?.never === true): string => {
  const from = u.side?.from ?? [];
  const one = from.length === 1;
  const also = u.side?.alsoHis ?? [];
  return (
    `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${list(u.columns ?? [])} ma tę samą wartość, co u tej osoby ${one ? 'kolumna' : 'kolumny'} ${list(from)} w tabeli ${subject.table}. ` +
    `To może być jej drugi numer, ale może też oznaczać coś innego (np. jej firmę, grupę albo opiekuna), więc pytam o te wiersze osobno.` +
    (never
      ? ` Mówisz, że kolumna ${list(u.columns ?? [])} nigdy nie wskazuje osoby, ale w tych wierszach jest wartość z kolumny ${list(from)} tej osoby, a tych wierszy tamto pytanie nie pokazało.`
      : '') +
    (also.length > 0
      ? ` Uwaga: w tych wierszach jest numer, który ma inna osoba (${also.length === 1 ? 'kolumna' : 'kolumny'} ${list(also)} w tabeli ${subject.table}), więc te wiersze mogą należeć do niej, a nie do osoby z wniosku.`
      : '')
  );
};
/** The word of `--place` for a side question: with the column of hers where the column has several. */
export const sideWord = (u: UncoveredTable, answer: 'hers' | 'not-hers'): string =>
  `side-${answer}${u.side?.several ? `:${u.side.from[0] ?? ''}` : ''}`;
/** Rows below hers whose own column of a customer names nobody. */
const nobodyPl = (u: UncoveredTable, forCopy = false): string => {
  const saved = forCopy ? (u.nobody?.savedCopy ?? []) : [];
  const n = u.rows ?? 0;
  const other = u.nobody?.contactOfOther ?? 0;
  const many = /wiersze$/.test(rowsPl(n));
  return (
    `${u.table}: ${rowsPl(n)} ${many ? 'wskazują' : 'wskazuje'} na wiersze tej osoby w tabeli ${u.nobody?.parent ?? ''} (kolumna ${list(u.columns ?? [])}), ` +
    `ale nie ${many ? 'mają' : 'ma'} wpisanej osoby (${list(u.nobody?.columns ?? [])}: puste albo numer, którego nikt nie ma). ` +
    `Nie wiadomo, czyje to dane, więc ${n === 1 ? 'tego wiersza' : 'tych wierszy'} nie usuwam ani nie kopiuję.` +
    (other > 0
      ? ` Uwaga: ${n === 1 ? 'w tym wierszu' : `${inRowsPl(other)} z nich`} jest adres e-mail albo telefon innej osoby z tabeli osób, więc ${n === 1 || other === 1 ? 'to może być jej wiersz' : 'to mogą być jej wiersze'}, a nie osoby z wniosku.`
      : '') +
    (saved.length > 0
      ? ` Zapisana w konfiguracji odpowiedź o kopii (copyRows: ${list(saved)}) nie rozstrzyga już o takich wierszach: potrzebna jest odpowiedź na to pytanie.`
      : '')
  );
};
/** `table.column` in two parts. */
const columnAt = (g: string): { table: string; c: string } => ({
  table: g.slice(0, g.lastIndexOf('.')),
  c: g.slice(g.lastIndexOf('.') + 1),
});
// A column such as `autor_id` gives a row below to another customer by his number. Where it is the number
// of an employee, a person says so about the column, and the rows are asked about anew.
const noCustomerPl = ({ table, c }: { table: string; c: string }): string =>
  `Kolumna ${table}.${c} nigdy nie wskazuje klienta (np. to numer pracownika). Zapamiętaj i zapytaj jeszcze raz.`;
const noCustomerYaml = ({ table, c }: { table: string; c: string }): string =>
  `    kolumna ${table}.${c} nigdy nie wskazuje klienta (np. to numer pracownika): tables: { ${quoted(table)}: { notPerson: [{ column: ${quoted(c)}, reason: 'dlaczego' }] } }\n`;
/** Columns that give rows below to another customer although their name only may mean a person. */
const guessedOf = (u: UncoveredTable): { table: string; c: string }[] =>
  (u.usedBy ?? []).flatMap((b) => (b.guessed ?? []).map((c) => ({ table: b.table, c })));
/**
 * Rows of other customers that point at the rows found: they stay, whatever is answered. `way`: where
 * nobody is asked, the way out is a line for the config.
 */
const usedByPl = (u: UncoveredTable, way = true): string =>
  u.usedBy?.length
    ? ` ${u.rows === 1 ? 'Ten wiersz wskazują' : 'Te wiersze wskazują'} wiersze innych osób (${byTable(u.usedBy)}): one zostają, cokolwiek odpowiesz, a z nimi wiersze, na które wskazują.` +
      (way ? guessedOf(u) : [])
        .map(
          ({ table, c }) =>
            ` Jeśli kolumna ${table}.${c} nigdy nie wskazuje klienta, zapisz to w konfiguracji: tables: { ${table}: { notPerson: [{ column: ${c}, reason: 'dlaczego' }] } }.`,
        )
        .join('')
    : '';
/** Her number written another way. */
const writtenPl = (u: UncoveredTable): string =>
  u.written
    ? ` ${u.written === u.rows ? 'Numer' : `${inRowsPl(u.written).replace(/^w/, 'W')} numer`} jest zapisany inaczej niż w tabeli osób (np. „007” albo „7.0” zamiast „7”).`
    : '';
const sharedPl = (d: Shared): string =>
  `${rowsPl(d.rows)} tej osoby ${concernPl(d.rows, d.unsigned === d.rows)} też innych osób (${list(d.keys)}).${unsignedPl(d)}`;

const copyPl = (d: CopyDecision): string =>
  d.why === 'names_other'
    ? `${d.table}: ${rowsPl(d.rows)} tej osoby wskazuje też kogoś innego (${d.column}).`
    : d.why === 'unsigned'
      ? `${d.table}: ${rowsPl(d.rows)} pod wierszami tej osoby i nic nie mówi, kto je wpisał (${d.column}).`
      : `${d.table}: ${rowsPl(d.rows)} pod wierszami tej osoby, ale kolumna osoby (${d.column}) jest w nich pusta.`;
const withBelow = (d: CopyDecision): string =>
  d.below?.length ? ` i to, co od nich zależy: ${byTable(d.below)}` : '';
const COPY_WHY =
  'Kopia dla jednej osoby może naruszyć prawa innej, a bez tych wierszy będzie węższa. Decyduje administrator danych. Program nie udziela porady prawnej.';

/** "1 z 2 wierszy zawiera", "2 z 3 wierszy zawierają". */
export const ofRowsPl = (n: number, of: number, does = ['zawiera', 'zawierają']): string =>
  `${n} z ${of} ${of === 1 ? 'wiersza' : 'wierszy'} ${does[/wiersze$/.test(rowsPl(n)) ? 1 : 0] ?? ''}`;
/** Said before anybody answers: the answer "hers" never takes the mail of three people. */
const withOthersPl = (u: UncoveredTable): string =>
  u.withOthers
    ? ` UWAGA: ${ofRowsPl(u.withOthers, u.rows ?? 0)} też cudzy adres e-mail albo telefon. Tych nie usunę, cokolwiek odpowiesz: usuń z nich ręcznie tylko dane tej osoby.`
    : '';
/** A medical file that no longer says whose it is. */
const namelessPl = (d: Nameless): string =>
  `${d.table}: czyszczenie usunie dane, które mówią, kto to jest (${list(d.columns)}), a zachowane zapisy nadal wskazują ten wpis (${list(d.records)}). Po czyszczeniu nie będzie wiadomo, czyje są.`;
/** The cleaning takes away the address by which these rows were found. */
const lostPl = (lost: readonly Lost[]): string =>
  `Najpierw rozstrzygnij, czyje są wiersze w: ${lost.map((d) => `${d.table} (${rowsPl(d.rows)})`).join(', ')}. Czyszczenie usunie adres i telefon, po których je znalazłem, a po nim żadne polecenie już ich nie znajdzie. Odpowiedzi są niżej (--place).`;

/** Questions sorted by what a wrong answer would destroy: records, other people, the rest. */
const byHarm = (decisions: readonly Question[]) => ({
  records: decisions.filter((d): d is Retention => d.kind === 'retention'),
  shared: decisions.filter((d): d is Shared => d.kind === 'shared'),
  owner: decisions.filter((d): d is Owner => d.kind === 'owner'),
  copies: decisions.filter((d): d is CopyDecision => d.kind === 'copy'),
  lost: decisions.filter((d): d is Lost => d.kind === 'place'),
  nameless: decisions.filter((d): d is Nameless => d.kind === 'record_person'),
});

/** For a script or a log: what is open, what happens by itself, and lines for the config. */
export function printDecisions(
  decisions: readonly Question[],
  uncovered: readonly UncoveredTable[],
  subject: SubjectKey,
  io: Io,
  columnsOf: (table: string) => readonly string[] = () => [],
  /** The questions are about a copy: nothing is deleted. */
  forCopy = false,
): void {
  const { records, shared, owner, copies, lost, nameless } = byHarm(decisions);
  const open = places(uncovered);
  if (decisions.length > 0)
    io.stdout(
      forCopy
        ? '\nZanim powstanie kopia, ktoś musi to rozstrzygnąć. Raz: odpowiedzi zostają w konfiguracji konektora.\n'
        : '\nZanim cokolwiek zostanie usunięte, ktoś musi to rozstrzygnąć. Raz: odpowiedzi zostają w konfiguracji konektora.\nPierwsza odpowiedź jest zawsze bezpieczna. Plan poniżej policzono bez odpowiedzi: po nich uruchom próbę jeszcze raz.\n',
    );
  for (const d of nameless)
    io.stdout(
      `  ${namelessPl(d)}\n` +
        `    zostaw te dane:   tables: { ${quoted(d.table)}: { keep: [${d.columns.map((c) => `{ column: ${quoted(c)}, reason: 'dlaczego' }`).join(', ')}] } }\n` +
        `    wyczyść mimo to:  tables: { ${quoted(d.table)}: { anonymize: [${d.columns.map(quoted).join(', ')}] } }\n`,
    );
  if (lost.length > 0) io.stdout(`  ${lostPl(lost)}\n`);
  for (const d of records)
    io.stdout(
      `  ${d.table}: ${rowsPl(d.rows)}, ${d.rows === 1 ? 'który wygląda' : 'które wyglądają'} na ${RECORDS[d.record]}. Prawo zwykle każe je zachować.\n` +
        `    zachowaj: tables: { ${quoted(d.table)}: { retain: { reason: '${KEPT[d.record]}' } } }\n` +
        `    usuń:     tables: { ${quoted(d.table)}: { erase: 'dlaczego wolno' } }\n`,
    );
  for (const d of shared)
    io.stdout(
      `  ${d.table}: ${sharedPl(d)}${belowPl(d.below)}${losesPl(d)}${heldPl(d)}\n` +
        `    zostaw:   tables: { ${quoted(d.table)}: { sharedRows: { action: keep, reason: 'dlaczego' } } }\n` +
        `    usuń:     tables: { ${quoted(d.table)}: { sharedRows: { action: delete, reason: 'dlaczego wolno' } } }\n` +
        (d.held?.guessed ?? []).map((g) => noCustomerYaml(columnAt(g))).join(''),
    );
  if (copies.length > 0) io.stdout(`  ${COPY_WHY}\n`);
  for (const d of copies) {
    const line = (action: string, reason: string): string =>
      `tables: { ${quoted(d.table)}: { copyRows: [{ column: ${quoted(d.column)}, action: ${action}, reason: '${reason}' }] } }`;
    io.stdout(
      `  ${copyPl(d)}${d.below?.length ? ` Od nich zależy: ${byTable(d.below)}.` : ''}\n` +
        `    pomiń w kopii:   ${line('leave_out', 'dlaczego')}\n` +
        `    zostaw w kopii:  ${line('keep', 'dlaczego wolno')}\n`,
    );
  }
  for (const d of owner) {
    io.stdout(
      `  ${d.table}: ta osoba jest wpisana w kolumnie ${d.keys.map((k) => `${list(k.columns)} (${rowsPl(k.rows)})`).join(', ')}, ale nazwa nie mówi, że to jej dane.\n` +
        (forCopy
          ? `    to nie jej wiersze: tables: { ${quoted(d.table)}: { copyRows: [${d.keys.map((k) => `{ column: ${quoted(k.name)}, action: leave_out, reason: 'dlaczego' }`).join(', ')}] } }\n`
          : `    zostaw wiersze, usuń jej ślad: tables: { ${quoted(d.table)}: { owner: [${d.owned.map(quoted).join(', ')}] } }\n`),
    );
    for (const k of d.keys)
      io.stdout(
        `    to jej dane, ${forCopy ? 'do kopii' : 'usuń'} ${k.rows}:${' '.repeat(Math.max(1, 13 - String(k.rows).length))}tables: { ${quoted(d.table)}: { owner: [${[...d.owned, k.name].map(quoted).join(', ')}] } }${k.others > 0 ? `   (${k.others} z nich ${concernPl(k.others)} też innych osób)` : ''}\n`,
      );
  }
  const closed = unseen(uncovered);
  if (closed.length > 0)
    io.stdout(
      `\nTu nie umiem szukać danych tej osoby. Dopóki nikt tego nie sprawdzi, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}. Jeśli nie ma tam danych osób:\n`,
    );
  for (const u of closed)
    io.stdout(
      `  ${unseenPl(u)}\n    ${
        wholeTable(u)
          ? `unrelatedTables: { ${quoted(u.table)}: { reason: 'dlaczego', on: 'RRRR-MM-DD', by: 'rola', ${u.source !== undefined ? `source: ${quoted(u.source)}, ` : ''}columns: [${columnsOf(u.table).map(quoted).join(', ')}] } }`
          : `tables: { ${quoted(u.table)}: { notSearched: [${(u.columns ?? []).map((c) => `{ column: ${quoted(c)}, reason: 'dlaczego', on: 'RRRR-MM-DD', by: 'rola' }`).join(', ')}] } }`
      }\n` +
        `    Jeśli dane mogą tu być, sprawdź to w tej sprawie i zapisz po przebiegu (request-status raport.json --decisions plik.yaml): confirmations: [{ report: 'numer raportu', connector: postgres, resource: ${quoted(u.table)}, confirmedBy: 'rola', confirmedOn: 'RRRR-MM-DD', evidence: 'jak sprawdzono, całym zdaniem' }]\n`,
    );
  if (closed.length > 0)
    io.stdout(
      '  Zatwierdzenie „zostaje, bo …” (retentionApprovals) tu nie wystarcza: nie mówi, czy są tam dane ludzi.\n',
    );
  const naming = onlyNamed(uncovered);
  if (naming.length > 0)
    io.stdout('\nCzyje to wiersze? Dopóki nikt nie odpowie, kopia nie będzie pełna:\n');
  for (const u of naming) {
    const column = quoted((u.columns ?? []).join('+'));
    for (const [said, action] of [
      ['to nie jej wiersze', 'leave_out'],
      ['do kopii', 'keep'],
    ] as const)
      io.stdout(
        `${action === 'leave_out' ? `  ${onlyNamedPl(u)}\n` : ''}    ${said}: tables: { ${quoted(u.table)}: { copyRows: [{ column: ${column}, action: ${action}, reason: 'dlaczego' }] } }\n`,
      );
  }
  const hanging = hangs(uncovered);
  if (hanging.length > 0)
    io.stdout(
      `\nWiersze bez zadeklarowanego klucza. Dopóki nikt ich nie oceni, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}:\n`,
    );
  for (const u of hanging) {
    const [column = ''] = u.columns ?? [];
    io.stdout(
      `  ${hangPl(u, forCopy)}\n` +
        `    ${forCopy ? 'należą do kopii' : 'mają iść razem z nimi'}: tables: { ${quoted(u.table)}: { foreignKeys: [{ column: ${quoted(column)}, references: ${quoted(`${u.parent ?? ''}.${u.match ?? ''}`)} }] } }\n` +
        `    ${forCopy ? 'to nie jej dane' : 'mają zostać'}: tables: { ${quoted(u.table)}: { keepRows: [{ column: ${quoted(column)}, reason: 'dlaczego' }] } }\n`,
    );
  }
  if (open.length > 0) {
    io.stdout(
      `\nMiejsca, których nic nie łączy z osobą. Dopóki nikt ich nie oceni, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}:\n`,
    );
    for (const u of open) {
      // One table, two questions, and the answer above usually settles both. So one is asked; what it leaves
      // open comes back by itself, because the next plan looks again.
      if (isPlain(u) && decisions.some((d) => d.kind === 'owner' && d.table === u.table)) {
        io.stdout(
          `  ${u.table}${u.columns?.length ? ` (${list(u.columns)})` : ''}: najpierw odpowiedz na pytanie wyżej. Jeśli coś zostanie, zapytam w następnej próbie.\n`,
        );
        continue;
      }
      if (u.theirs) {
        io.stdout(
          `  ${theirsPl(u)}\n` +
            (u.columns ?? [])
              .map((c) => `    zostaw je, raport to zapisze: --place "${u.table}.${c}=leave"\n`)
              .join('') +
            (u.both ?? []).map((c) => bothPl(u.table, c, subject)).join(''),
        );
        continue;
      }
      if (u.nobody) {
        io.stdout(
          `  ${nobodyPl(u, forCopy)}\n` +
            (u.columns ?? [])
              .map(
                (c) =>
                  `    tylko w tej sprawie: --place "${u.table}.${c}=hers" (to jej dane, ${forCopy ? 'do kopii' : 'usuń'}) albo --place "${u.table}.${c}=not-hers" (to nie są jej dane, ${forCopy ? 'nie do kopii' : 'zostaw'})\n`,
              )
              .join(''),
        );
        continue;
      }
      if (u.side) {
        io.stdout(
          `  ${sidePl(u, subject)}${forCopy ? '' : withOthersPl(u)}\n` +
            (u.columns ?? [])
              .map(
                (c) =>
                  (u.side?.short
                    ? `    Odpowiedź --place "${u.table}.${c}=side-..." nie mówi, o którą kolumnę tej osoby chodzi, więc jej nie biorę. Podaj ją tak:\n`
                    : '') +
                  `    tylko w tej sprawie: --place "${u.table}.${c}=${sideWord(u, 'hers')}" (to jej dane, ${forCopy ? 'do kopii' : 'usuń'}) albo --place "${u.table}.${c}=${sideWord(u, 'not-hers')}" (to nie są jej dane, ${forCopy ? 'nie do kopii' : 'zostaw'})\n`,
              )
              .join(''),
        );
        continue;
      }
      if (u.sharedKey) {
        io.stdout(
          `  ${sharedKeyPl(u, subject)}\n` +
            (u.columns ?? [])
              .map(
                (c) =>
                  `    sprawdzone, nie ma wśród nich jej wierszy: --place "${u.table}.${c}=shared-not-hers"\n`,
              )
              .join(''),
        );
        continue;
      }
      const columns = columnsOf(u.table);
      io.stdout(
        found(u)
          ? `  ${u.table}: ${inRowsPl(u.rows ?? 0)} jest wartość tej osoby (${list(u.columns ?? [])}).${guessPl(u)}${byPl(u, subject)}${typedPl(u)}${writtenPl(u)}${usedByPl(u)}${belowPl(u.below)}${forCopy ? '' : withOthersPl(u)}${kindsPl(u, forCopy)}\n`
          : `  ${u.table}${u.columns?.length ? ` (${list(u.columns)})` : ''}: sprawdź, czy są tu jej dane.${othersHavePl(u, subject.table)}${kindsPl(u, forCopy)}\n`,
      );
      // A link is offered for a column it fits.
      const column = u.links?.[0] ?? u.columns?.[0];
      if (u.kinds?.length && column !== undefined) {
        // No line that would take every kind: the files of a tool have the same number as she has.
        io.stdout(
          found(u)
            ? `    sprawdzone, nie ma wśród nich jej wierszy: --place "${u.table}.${column}=not-hers"\n`
            : '',
        );
        continue;
      }
      for (const c of u.guess ?? [])
        io.stdout(
          `    kolumna ${c} nigdy nie wskazuje osoby: tables: { ${quoted(u.table)}: { notPerson: [{ column: ${quoted(c)}, reason: 'dlaczego' }] } }\n`,
        );
      if (
        u.reason === 'looks_linked' &&
        column !== undefined &&
        // A key in the config would take the rows with the address of somebody else too: only the answer leaves them.
        !u.withOthers &&
        u.links?.length !== 0 &&
        (u.match !== undefined || !found(u))
      )
        io.stdout(
          `    to jej dane: tables: { ${quoted(u.table)}: { ${u.keyed ? '' : `owner: ${quoted(column)}, `}foreignKeys: [{ column: ${quoted(column)}, references: ${subject.table}.${u.match ?? subject.key} }] } }\n`,
        );
      if (
        found(u) &&
        column !== undefined &&
        (u.reason === 'not_linked' ||
          (u.reason === 'looks_linked' && (u.match === undefined || Boolean(u.withOthers))))
      )
        io.stdout(
          `    tylko w tej sprawie: --place "${u.table}.${column}=hers" (to jej dane, ${forCopy ? 'do kopii' : 'usuń'}) albo --place "${u.table}.${column}=not-hers" (to nie są jej dane, ${forCopy ? 'nie do kopii' : 'zostaw'})\n`,
        );
      if (columns.length > 0)
        io.stdout(
          `    to nie są dane tych osób: unrelatedTables: { ${quoted(u.table)}: { reason: 'dlaczego', on: 'RRRR-MM-DD', by: 'rola', columns: [${columns.map(quoted).join(', ')}] } }\n`,
        );
    }
  }
}

/** What somebody answered when there were far fewer rows. */
const earlierPl = (d: Decision): string =>
  d.before === undefined
    ? ''
    : ` Wcześniejsza odpowiedź „usuń" (${d.before.on}${d.before.reason !== undefined ? `, ${d.before.reason}` : ''}) dotyczyła ${d.before.rows === 1 ? '1 wiersza' : `${d.before.rows} wierszy`}, więc pytam jeszcze raz.`;

/** Which answer was given: its number, its words, or the words before the first `:`, `.` or `(`. */
export function answerNumber(typed: string, answers: readonly string[]): number | undefined {
  if (typed === '') return 1;
  if (/^\d+$/.test(typed)) {
    const n = Number(typed);
    return n >= 1 && n <= answers.length ? n : undefined;
  }
  const plain = (s: string): string => s.trim().replace(/\.$/, '').toLowerCase();
  const said = plain(typed);
  // "Nie wiem" is an answer, "nie" is none
  if (!said.includes(' ')) return undefined;
  const fits = answers.flatMap((a, i) =>
    plain(a) === said || plain(a.split(/[:.(]/)[0] ?? '') === said ? [i + 1] : [],
  );
  return fits.length === 1 ? fits[0] : undefined;
}

/** Ask everything at once, the most harmful first. The safe answer needs no thinking: Enter. */
export async function askDecisions(
  decisions: readonly Question[],
  uncovered: readonly UncoveredTable[],
  subject: SubjectKey,
  today: string,
  io: Io & { ask: NonNullable<Io['ask']> },
  columnsOf: (table: string) => readonly string[],
  /** An anonymization clears rows instead of deleting them. */
  clears = false,
  /** The questions are about a copy: nothing is deleted. */
  forCopy = false,
): Promise<Answers> {
  const remove = forCopy ? 'dodaj do kopii' : clears ? 'wyczyść' : 'usuń';
  /** Tables about whose rows this dialog was told "they stay". */
  const stay = new Set<string>();
  /** Tables whose rows were called hers by a key that leads to her. */
  const whole = new Set<string>();
  const out: Answers = { config: [], places: [], unsure: [], later: [] };
  const { records, shared, owner, copies, nameless } = byHarm(decisions);
  const open = places(uncovered).filter(found);
  const blind = places(uncovered).filter((u) => !found(u));
  const told = `decyzja w terminalu ${today}`;
  const hanging = hangs(uncovered);
  const naming = onlyNamed(uncovered);
  // Nobody here read a table without rights, so no answer of this dialog is written down about it.
  const unread = unseen(uncovered).filter((u) => u.why === 'no_rights');
  const closed = unseen(uncovered).filter((u) => u.why !== 'no_rights');
  if (
    decisions.length +
      open.length +
      blind.length +
      hanging.length +
      naming.length +
      unread.length +
      closed.length ===
    0
  )
    return out;

  /**
   * The number of the answer. "tak" once meant answer 1, and to "to jej dane: usuń" beside it that is the
   * opposite of what the person said. So only a number counts, or an answer typed out; Enter is answer 1,
   * because the prompt says so. Whoever goes on typing something else gets no answer written down for her.
   */
  const choose = async (question: string, answers: readonly string[]): Promise<number> => {
    io.stdout(`\n${question}\n${answers.map((a, i) => `  ${i + 1}. ${a}\n`).join('')}`);
    for (let i = 0; i < 5; i++) {
      const answer = (
        await io.ask(
          `Numer odpowiedzi (Enter = 1, ${forCopy ? 'nic nie dojdzie do kopii' : 'nic więcej nie zniknie'}): `,
        )
      ).trim();
      const n = answerNumber(answer, answers);
      if (n !== undefined) return n;
      io.stdout(
        `${/^(?:t|tak|y|yes|n|nie|no)$/i.test(answer) ? `„${answer}” nie mówi, o którą odpowiedź chodzi. ` : ''}Wpisz numer od 1 do ${answers.length}.\n`,
      );
    }
    io.stdout(
      `Pięć razy nie padł numer, więc kończę i nic z tego pytania nie zapisuję. Uruchom to samo polecenie jeszcze raz i wpisz samą cyfrę, od 1 do ${answers.length}, albo naciśnij Enter.\n`,
    );
    throw new Interrupted();
  };
  io.stdout(
    forCopy
      ? '\nKilka pytań o Twoją bazę, zanim powstanie kopia. Odpowiedź 1 niczego nie dodaje do kopii. Odpowiedzi o tabelach zostają w konfiguracji konektora, więc pytam o nie raz.\n'
      : '\nKilka pytań o Twoją bazę. Odpowiedź 1 jest zawsze bezpieczna: niczego więcej nie usuwa. Odpowiedzi o tabelach zostają w konfiguracji konektora, więc pytam o nie raz.\n',
  );

  for (const d of nameless) {
    const answer = await choose(namelessPl(d), [
      `Zostaw te dane (${list(d.columns)}). Reszta wpisu zostanie wyczyszczona.`,
      'Wyczyść je mimo to.',
    ]);
    out.config.push(
      answer === 1
        ? {
            table: d.table,
            keep: d.columns.map((column) => ({
              column,
              reason: `Zachowane zapisy muszą mówić, czyje są; ${told}`,
            })),
          }
        : { table: d.table, anonymize: d.columns },
    );
  }

  for (const record of ['accounting', 'medical'] as const) {
    const these = records.filter((d) => d.record === record);
    if (these.length === 0) continue;
    const answer = await choose(
      `${these.map((d) => `${d.table} (${rowsPl(d.rows)})`).join(', ')}: to wygląda na ${RECORDS[record]}. Prawo zwykle każe je przechowywać przez lata.${these.map(earlierPl).join('')}`,
      [
        'Zachowaj je. Zniknie powiązanie z osobą; gdzie nie może być puste, zostaje też wpis osoby, a sprawa będzie otwarta.',
        `Nie trzeba ich przechowywać: usuń ${rowsPl(sum(these))}.`,
      ],
    );
    for (const { table, rows } of these)
      out.config.push(
        answer === 1
          ? { table, retain: KEPT[record] }
          : { table, erase: `Wolno usunąć, ${told}`, decided: { rows, on: today } },
      );
  }

  const PLACE_OPEN = forCopy
    ? 'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze.'
    : clears
      ? 'Nie wiem. Wiersze zostają, a czyszczenie nie ruszy, dopóki tego nie rozstrzygniesz: po nim nikt by ich już nie znalazł.'
      : 'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.';
  /** "Hers" about rows that no key links to her. An anonymization deletes them too: afterwards nobody finds them. */
  const hersPl = (rows: number, along = ''): string =>
    `To jej dane: ${forCopy ? remove : 'usuń'} ${rowsPl(rows)}${along}.`;
  const answered = new Map<UncoveredTable, number>();
  const aboutNobody = async (u: UncoveredTable, column: string): Promise<number> => {
    const before = answered.get(u);
    if (before !== undefined) return before;
    // Her key leads to these rows, so a cleaning loses nothing: it clears in them what it knows.
    const answer = await choose(nobodyPl(u, forCopy), [
      clears ? 'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.' : PLACE_OPEN,
      clears
        ? `To jej dane: ${rowsStayPl(u.rows ?? 0)}, a znikną z nich dane osobowe, które program rozpoznał. Resztę wymieni raport.`
        : hersPl(u.rows ?? 0),
      forCopy
        ? 'To nie są jej dane: nie ma ich w kopii.'
        : `To nie są jej dane: zostają. Gdy jej wiersz z tabeli ${u.nobody?.parent ?? ''} ma zniknąć, zapytam osobno, co z tym powiązaniem.`,
    ]);
    answered.set(u, answer);
    if (answer === 2 || answer === 3)
      out.places.push({ table: u.table, column, answer: answer === 2 ? 'hers' : 'not_hers' });
    return answer;
  };

  for (const d of shared) {
    // Whose the rows of nobody below these rows are comes first: "hers" may leave nothing that holds them.
    let changed = false;
    for (const u of open) {
      const [column] = u.columns ?? [];
      if (u.nobody?.parent === d.table && column !== undefined)
        changed = (await aboutNobody(u, column)) !== 1 || changed;
    }
    if (changed) {
      out.later.push(d);
      continue;
    }
    const along = d.below?.length
      ? clears
        ? ` Razem z nimi zostaną wyczyszczone wiersze pod nimi: ${byTable(d.below)}.`
        : ` Razem z nimi mogą zniknąć wiersze pod nimi: ${byTable(d.below)}.`
      : '';
    const answer = await choose(
      `${d.table}: ${sharedPl(d)}${belowPl(d.below)}${losesPl(d)}${heldPl(d)}${earlierPl(d)}`,
      [
        'Zostaw te wiersze. Zniknie tylko powiązanie z tą osobą, jeśli może być puste. Sprawa zostanie otwarta.',
        `${clears ? 'Wyczyść' : 'Usuń'} ${rowsPl(d.rows)}, choć ${concernPl(d.rows)} też innych osób.${along}`,
        ...(d.held?.guessed ?? []).map((g) => noCustomerPl(columnAt(g))),
      ],
    );
    const guessed = (d.held?.guessed ?? [])[answer - 3];
    if (guessed !== undefined) {
      const { table, c } = columnAt(guessed);
      out.config.push({
        table,
        notPerson: { column: c, reason: `To nie jest numer klienta, ${told}` },
      });
      continue;
    }
    out.config.push({
      table: d.table,
      sharedRows: { action: answer === 1 ? 'keep' : 'delete', reason: told },
      ...(answer === 1 ? {} : { decided: { rows: d.rows, on: today } }),
    });
  }

  /** Whose rows are these, for a copy? Only a clear answer makes it complete. */
  const ONLY_NAMED = [
    'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze: kopia nie będzie pełna.',
    'To nie jej wiersze: ona tylko coś w nich zrobiła albo prowadziła. Zapamiętaj.',
    'Dodaj je do kopii. Zapamiętaj.',
  ];
  const settleNamed = (table: string, column: string, answer: number): void => {
    if (answer !== 1)
      out.config.push({
        table,
        copyRows: { column, action: answer === 3 ? 'keep' : 'leave_out', reason: told },
      });
  };
  for (const u of naming)
    settleNamed(
      u.table,
      (u.columns ?? []).join('+'),
      await choose(`${onlyNamedPl(u)} Czyje to wiersze?`, ONLY_NAMED),
    );

  const separately = async (d: Owner): Promise<void> => {
    const hers: Owner['keys'] = [];
    if (forCopy) {
      for (const k of d.keys)
        settleNamed(
          d.table,
          k.name,
          await choose(
            `${d.table}: ${rowsPl(k.rows)} ${/wiersze$/.test(rowsPl(k.rows)) ? 'łączą' : 'łączy'} z tą osobą kolumna ${list(k.columns)}.${earlierPl(d)}`,
            ONLY_NAMED,
          ),
        );
      // Whatever was not answered stays open in this copy. For a deletion nothing is decided here.
      out.unsure.push(d.table);
      return;
    }
    for (const k of d.keys) {
      const answer = await choose(
        `${d.table}: ${rowsPl(k.rows)} ${/wiersze$/.test(rowsPl(k.rows)) ? 'łączą' : 'łączy'} z tą osobą kolumna ${list(k.columns)}.${earlierPl(d)}`,
        [
          k.required
            ? 'Ta osoba jest w nich tylko wpisana: wiersze zostają razem z jej wpisem, bo ta kolumna nie może być pusta. Sprawa zostanie otwarta.'
            : 'Ta osoba jest w nich tylko wpisana: wiersze zostają, znika jej ślad.',
          `To jej własne dane: ${remove} ${rowsPl(k.rows)}.${k.others > 0 ? ` Inne osoby są wpisane w ${k.others} z nich: o to zapytam jeszcze raz.` : ''}`,
        ],
      );
      if (answer === 2) hers.push(k);
    }
    if (hers.length < d.keys.length) stay.add(d.table);
    if (hers.length > 0) whole.add(d.table);
    out.config.push({
      table: d.table,
      owner: [...d.owned, ...hers.map((k) => k.name)],
      ...(hers.length > 0 ? { decided: { rows: sum(hers), on: today } } : {}),
    });
  };
  const [first] = owner;
  if (first && owner.length === 1) await separately(first);
  else if (first) {
    const answer = await choose(
      `Ta osoba jest wpisana jeszcze w tych tabelach, ale nazwy kolumn nie mówią, że to jej dane (raczej: kto coś zrobił albo prowadził):\n${owner
        .map(
          (d) =>
            `     ${d.table}: ${d.keys.map((k) => `${list(k.columns)}, ${rowsPl(k.rows)}`).join('; ')}.${earlierPl(d)}\n`,
        )
        .join('')}Co z tymi wierszami?`,
      [
        forCopy
          ? 'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze: kopia nie będzie pełna.'
          : owner.some((d) => d.keys.some((k) => k.required))
            ? 'We wszystkich: wiersze zostają, znika jej ślad. Gdzie kolumna nie może być pusta, zostaje też jej wpis, a sprawa będzie otwarta.'
            : 'We wszystkich: wiersze zostają, znika jej ślad.',
        'Zapytaj o każdą tabelę osobno.',
      ],
    );
    if (answer === 1 && forCopy) for (const one of owner.map((d) => d.table)) out.unsure.push(one);
    else if (answer === 1)
      for (const d of owner) {
        stay.add(d.table);
        out.config.push({ table: d.table, owner: [...d.owned] });
      }
    else for (const d of owner) await separately(d);
  }

  const put = (d: CopyDecision, keep: boolean): void => {
    out.config.push({
      table: d.table,
      copyRows: { column: d.column, action: keep ? 'keep' : 'leave_out', reason: told },
    });
  };
  const oneCopy = async (d: CopyDecision): Promise<void> => {
    const answer = await choose(`${copyPl(d)}\n${COPY_WHY}`, [
      'Jeszcze nie wiem. Plik nie powstanie.',
      `Pomiń te wiersze${withBelow(d)}. Archiwum to zapisze, a Ty powiedz tej osobie, że część pominięto.`,
      `Zostaw je w kopii${withBelow(d)}.`,
    ]);
    if (answer !== 1) put(d, answer === 3);
  };
  const [copy] = copies;
  if (copy && copies.length === 1) await oneCopy(copy);
  else if (copy) {
    const answer = await choose(
      `Czy te wiersze mają trafić do kopii?\n${copies.map((d) => `     ${copyPl(d)}${d.below?.length ? ` Od nich zależy: ${byTable(d.below)}.` : ''}\n`).join('')}${COPY_WHY}`,
      [
        'Jeszcze nie wiem. Plik nie powstanie.',
        'Pomiń je wszystkie. Archiwum to zapisze, a Ty powiedz tej osobie, że część pominięto.',
        'Zostaw wszystkie w kopii.',
        'Zapytaj o każdą kolumnę osobno.',
      ],
    );
    if (answer === 4) for (const d of copies) await oneCopy(d);
    else if (answer !== 1) for (const d of copies) put(d, answer === 3);
  }

  const settleUnseen = (u: UncoveredTable): void => {
    if (wholeTable(u))
      out.config.push({
        table: u.table,
        unrelated: {
          reason: 'Sprawdzone, nie ma tu danych tych osób',
          on: today,
          by: AT_TERMINAL,
          ...(u.source !== undefined ? { source: u.source } : {}),
          columns: [...columnsOf(u.table)],
        },
      });
    else
      for (const column of u.columns ?? [])
        out.config.push({
          table: u.table,
          notSearched: {
            column,
            reason: 'Sprawdzone, nie ma tu danych tych osób',
            on: today,
            by: AT_TERMINAL,
          },
        });
  };
  const settleHanging = (u: UncoveredTable, along: boolean): void => {
    const [column = ''] = u.columns ?? [];
    out.config.push(
      along
        ? { table: u.table, link: { column, references: `${u.parent ?? ''}.${u.match ?? ''}` } }
        : { table: u.table, keepRows: { column, reason: `Zostają, ${told}` } },
    );
  };
  const HANGING = forCopy
    ? [
        'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze.',
        'Należą do kopii. Zapamiętaj ten klucz: przy usuwaniu też pójdą razem.',
        'To nie są jej dane. Zapamiętaj: nie ma ich w kopii, a przy usuwaniu zostaną.',
      ]
    : [
        'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.',
        `${clears ? 'Wyczyść' : 'Usuń'} je razem z nimi. Zapamiętaj ten klucz.`,
        'Zostaw je na stałe, to nie są dane tej osoby. Zapamiętaj, raport je wymieni.',
      ];
  const oneHanging = async (u: UncoveredTable): Promise<void> => {
    const answer = await choose(hangPl(u, forCopy), HANGING);
    if (answer !== 1) settleHanging(u, answer === 2);
  };
  const [loose] = hanging;
  if (loose && hanging.length === 1) await oneHanging(loose);
  else if (loose) {
    const answer = await choose(
      `Te wiersze wskazują wiersze tej osoby, choć baza nie ma tu kluczy obcych:\n${hanging.map((u) => `     ${hangPl(u, forCopy)}\n`).join('')}Co z nimi?`,
      [...HANGING, 'Zapytaj o każdą kolumnę osobno.'],
    );
    if (answer === 4) for (const u of hanging) await oneHanging(u);
    else if (answer !== 1) for (const u of hanging) settleHanging(u, answer === 2);
  }

  /** What was found in one column, and what an answer about it saves. */
  const about = (u: UncoveredTable, column: string) => {
    const rows = u.hits?.find((h) => h.column === column)?.rows ?? u.rows ?? 0;
    const guess = u.guess?.includes(column) === true;
    // Her e-mail, phone or another value of hers alone: that never depends on the column.
    const telling = !guess && u.values?.includes(column) === true;
    const phone = /tel|phone|komork|mobile|gsm/i.test(column);
    const id = u.reason === 'looks_linked' && !/mail$/i.test(column) && !phone;
    return { rows, guess, telling, id, mail: /mail/i.test(column) };
  };
  const recordPl = (u: UncoveredTable): string =>
    u.record !== undefined
      ? `Uwaga: to wygląda na ${RECORDS[u.record]}. Prawo zwykle każe je przechowywać przez lata.\n`
      : '';
  const withThem = (u: UncoveredTable): string =>
    u.below?.length ? `, razem z tym, co od nich zależy (${byTable(u.below)})` : '';
  const notHersPl = (u: UncoveredTable): string =>
    u.below?.length
      ? `To nie są jej dane, ani wiersze, które od nich zależą (${byTable(u.below)}): wszystkie zostają, raport to zapisze.`
      : forCopy
        ? 'To nie są jej dane: nie ma ich w kopii.'
        : 'To nie są jej dane: wiersze zostają, raport to zapisze.';
  /** "Hers" about this column is kept as a key in the config, so every mode follows it. */
  const becomesKey = (u: UncoveredTable, column: string): boolean =>
    u.reason === 'looks_linked' &&
    u.match !== undefined &&
    !u.withOthers &&
    (u.links ?? u.columns ?? []).includes(column);
  const settlePlace = (u: UncoveredTable, column: string, answer: number): void => {
    const { guess, rows } = about(u, column);
    // One row, two answers: "the rows stay" about the table a moment ago, and now "hers, delete" about a
    // column of it. Neither wins in silence: the rows stay, and the request stays open.
    if (answer === 2 && stay.has(u.table))
      io.stdout(
        `${u.table}: te dwie odpowiedzi przeczą sobie. O wierszach tej tabeli padło przed chwilą „wiersze zostają”, a teraz o kolumnie ${column} „to jej dane: usuń”. ` +
          `Wiersze zostają, a sprawa zostanie otwarta. Jeśli mają zniknąć, uruchom polecenie jeszcze raz i odpowiedz o tabeli ${u.table} „to jej własne dane”.\n`,
      );
    if (answer === 2 && becomesKey(u, column)) {
      out.config.push({
        table: u.table,
        link: { column, references: `${subject.table}.${u.match}` },
      });
      // With another key to the person, whose the rows are is a question of its own: it comes next.
      if (!u.keyed)
        out.config.push({ table: u.table, owner: [column], decided: { rows, on: today } });
    } else if (answer === 3 && guess)
      out.config.push({
        table: u.table,
        notPerson: { column, reason: `To nie jest numer osoby, ${told}` },
      });
    else if (answer === 2 || answer === 3)
      out.places.push({ table: u.table, column, answer: answer === 2 ? 'hers' : 'not_hers' });
  };
  const noCustomer = (u: UncoveredTable, index: number): void => {
    const one = guessedOf(u)[index];
    if (one !== undefined)
      out.config.push({
        table: one.table,
        notPerson: { column: one.c, reason: `To nie jest numer klienta, ${told}` },
      });
  };
  const onePlace = async (u: UncoveredTable, column: string): Promise<void> => {
    if (u.theirs) {
      const answer = await choose(theirsPl(u), [
        forCopy
          ? 'Nie wiem. Kopia nie będzie pełna.'
          : clears
            ? 'Najpierw sprawdzę i poprawię ręcznie. Czyszczenie nie ruszy: po nim nie byłoby wiadomo, gdzie to było.'
            : 'Sprawdzę i poprawię ręcznie. Sprawa zostanie otwarta.',
        forCopy
          ? 'Zostaw je poza kopią: to sprawy innych osób. Archiwum to zapisze.'
          : 'Zostaw je bez zmian: ten zapis jest potrzebny w sprawie innej osoby. Raport to zapisze.',
      ]);
      if (answer === 2)
        for (const c of u.columns ?? [])
          out.places.push({ table: u.table, column: c, answer: 'leave' });
      return;
    }
    if (u.nobody) {
      await aboutNobody(u, column);
      return;
    }
    if (u.side) {
      const answer = await choose(
        sidePl(u, subject, u.side.never === true || namesNobody(u.table, column)) +
          (forCopy ? '' : withOthersPl(u)),
        [
          PLACE_OPEN,
          hersPl(u.rows ?? 0),
          forCopy
            ? 'To nie są jej dane: nie ma ich w kopii.'
            : 'To nie są jej dane: wiersze zostają, raport to zapisze.',
        ],
      );
      if (answer === 2 || answer === 3)
        out.places.push({
          table: u.table,
          column,
          answer: answer === 2 ? 'hers' : 'not_hers',
          side: true,
          ...(u.side.several ? { from: u.side.from[0] ?? '' } : {}),
        });
      return;
    }
    if (u.sharedKey) {
      const answer = await choose(sharedKeyPl(u, subject), [
        forCopy
          ? 'Nie wiem. Kopia nie będzie pełna.'
          : 'Sprawdzę i poprawię ręcznie. Sprawa zostanie otwarta.',
        'Sprawdzone, nie ma wśród nich jej wierszy: wszystkie zostają, raport to zapisze.',
      ]);
      if (answer === 2)
        out.places.push({ table: u.table, column, answer: 'not_hers', shared: true });
      return;
    }
    if (u.people) {
      // Other customers. What is written there about her, somebody has to correct by hand.
      const answer = await choose(
        `${u.table}: ${inRowsPl(about(u, column).rows)} innych osób kolumna ${column} zawiera dane, które wskazują tę osobę. Tych wierszy nie usuwam ani nie kopiuję: to inni ludzie.`,
        [
          forCopy
            ? 'Nie wiem. Kopia nie będzie pełna.'
            : 'Sprawdzę i poprawię ręcznie. Sprawa zostanie otwarta.',
          'Sprawdzone, to nie jej dane: wiersze zostają, raport to zapisze.',
        ],
      );
      if (answer === 2) out.places.push({ table: u.table, column, answer: 'not_hers' });
      return;
    }
    if (u.kinds?.length) {
      const answer = await choose(
        `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${column} ma numer tej osoby.${belowPl(u.below)}${kindsPl(u, forCopy)}`,
        [
          'Sprawdzę. Wiersze zostają, sprawa zostanie otwarta.',
          'Sprawdzone, nie ma wśród nich jej wierszy: wszystkie zostają, raport to zapisze.',
        ],
      );
      if (answer === 2) out.places.push({ table: u.table, column, answer: 'not_hers' });
      return;
    }
    const { rows, guess, telling, id, mail } = about(u, column);
    const answer = await choose(
      recordPl(u) +
        (guess || (telling && u.unnamed?.includes(column))
          ? `${u.table}: ${inRowsPl(rows)} kolumna ${column} ma numer tej osoby, ale jej nazwa nie mówi, że chodzi o osobę: ${GUESS_PL}`
          : telling && u.by?.alsoHis?.length
            ? `${u.table}: ${inRowsPl(rows)} kolumna ${column} ma wartość, która jest numerem tej osoby.`
            : telling
              ? `${u.table}: ${inRowsPl(rows)} kolumna ${column} zawiera dane, które wskazują tylko tę osobę (np. jej e-mail, telefon albo numer), także wewnątrz dłuższego tekstu.`
              : id
                ? `${u.table}: ${inRowsPl(rows)} kolumna ${column} ma numer tej osoby, ale baza nie mówi, że to ona.`
                : `${u.table}: ${inRowsPl(rows)} jest ${mail ? 'jej adres e-mail' : 'jej numer telefonu'} (kolumna ${column}).`) +
        (guess || id || (telling && u.by?.alsoHis?.length) ? byPl(u, subject) : '') +
        typedPl(u) +
        writtenPl(u) +
        usedByPl(u, false) +
        belowPl(u.below) +
        (forCopy ? '' : withOthersPl(u)),
      [
        PLACE_OPEN,
        becomesKey(u, column)
          ? `To jej dane: ${remove} ${rowsPl(rows)}${withThem(u)}.`
          : hersPl(rows, withThem(u)),
        guess
          ? `Kolumna ${column} nigdy nie wskazuje osoby z tabeli ${subject.table}. Zapamiętaj.`
          : notHersPl(u),
        ...guessedOf(u).map(noCustomerPl),
      ],
    );
    if (answer > 3) noCustomer(u, answer - 4);
    else settlePlace(u, column, answer);
  };
  /** Said a moment ago to name no person at all: the next plan asks nothing more about this column. */
  const namesNobody = (table: string, column: string): boolean =>
    out.config.some((d) => d.table === table && 'notPerson' in d && d.notPerson.column === column);
  for (const u of open) {
    const columns = u.columns ?? [];
    const [first] = columns;
    if (first === undefined) continue;
    // One row, one question: an answer about these rows would be lost with the column.
    // Not the rows that hold another number of hers or a number of two people: nobody was shown those.
    if (!u.side && !u.sharedKey && columns.every((c) => namesNobody(u.table, c))) continue;
    // "Hers, delete" about the whole row a moment ago: the next plan shows whether anything is left to ask.
    // Not after an answer about a place: that makes the column a key, and rows with another number of hers in
    // the same column are then in no question any more.
    if (whole.has(u.table) && isPlain(u)) {
      out.later.push(u);
      continue;
    }
    if (decisions.some((d) => d.table === u.table))
      io.stdout(
        `\nJeszcze jedno pytanie o tabelę ${u.table}, tym razem o ${columns.length === 1 ? 'kolumnę' : 'kolumny'} ${list(columns)}.`,
      );
    if (u.theirs || u.sharedKey || u.nobody || u.side) {
      await onePlace(u, first);
      continue;
    }
    // A number that may be hers by chance and her address in a text are no one answer.
    const mixed = (u.guess?.length ?? 0) > 0 && (u.guess?.length ?? 0) < columns.length;
    if (columns.length === 1 || u.kinds?.length || u.people || mixed) {
      for (const column of columns) await onePlace(u, column);
      continue;
    }
    // One table, one question: every column with its own number of rows.
    const line = (column: string): string => {
      const { rows, guess, telling, id, mail } = about(u, column);
      const what = guess
        ? 'jej numer, ale nazwa kolumny nie mówi, że chodzi o osobę'
        : telling
          ? 'dane, które wskazują tylko tę osobę (np. jej e-mail, telefon albo numer), także wewnątrz dłuższego tekstu'
          : id
            ? 'jej numer, ale baza nie mówi, że to ona'
            : mail
              ? 'jej adres e-mail'
              : 'jej numer telefonu';
      return `     ${column}: ${what} (${rowsPl(rows)})\n`;
    };
    const answer = await choose(
      `${recordPl(u)}${u.table}: ${inRowsPl(u.rows ?? 0)} są dane, które wskazują tę osobę:\n${columns.map(line).join('')}${typedPl(u).trim()}${u.typedBy?.length ? ' ' : ''}${writtenPl(u).trim()}${u.written ? ' ' : ''}${usedByPl(u, false).trim()}${u.usedBy?.length ? ' ' : ''}${belowPl(u.below).trim()}${u.below?.length ? ' ' : ''}${forCopy ? '' : withOthersPl(u).trim()}${u.withOthers ? ' ' : ''}Czyje to wiersze?`,
      [
        PLACE_OPEN,
        columns.some((c) => becomesKey(u, c))
          ? `To jej dane: ${remove} ${rowsPl(u.rows ?? 0)}${withThem(u)}.`
          : hersPl(u.rows ?? 0, withThem(u)),
        notHersPl(u),
        'Zapytaj o każdą kolumnę osobno. Wiersz, o którym raz powiesz „to jej dane”, jest jej w całości.',
        ...guessedOf(u).map(noCustomerPl),
      ],
    );
    if (answer > 4) noCustomer(u, answer - 5);
    else if (answer === 4) for (const column of columns) await onePlace(u, column);
    else for (const column of columns) settlePlace(u, column, answer);
  }
  if (unread.length > 0)
    io.stdout(
      `\nTu ta rola nie może czytać, więc nie szukano danych tej osoby i niczego o tych tabelach nie zapisuję:\n${unread.map((u) => `     ${unseenPl(u)}\n`).join('')}${forCopy ? 'Kopia nie będzie pełna.' : 'Sprawa zostanie otwarta.'} Uruchom polecenie rolą, która może tam czytać. Jeśli ktoś sprawdził to inaczej, niech sam wpisze do konfiguracji, co ustalił:\n${unread.map((u) => `     unrelatedTables: { ${quoted(u.table)}: { reason: 'dlaczego', on: 'RRRR-MM-DD', by: 'rola', columns: [${columnsOf(u.table).map(quoted).join(', ')}] } }\n`).join('')}`,
    );
  if (closed.length > 0) {
    const one = closed.length === 1;
    const answer = await choose(
      `Tu nie umiem szukać danych tej osoby (pliki, indeksy wyszukiwania, tabele na innym serwerze):\n${closed.map((u) => `     ${unseenPl(u)}\n`).join('')}Zdanie „zostaje, bo …” tu nie wystarcza. Czy są tam dane osób?`,
      [
        `Nie wiem. ${forCopy ? 'Kopia nie będzie pełna.' : 'Sprawa zostanie otwarta.'}`,
        `Sprawdzone: ${one ? 'nie ma tam' : 'nigdzie tam nie ma'} danych tych osób. Zapamiętaj.`,
        ...(one ? [] : ['Zapytaj o każde miejsce osobno.']),
      ],
    );
    if (answer === 2) closed.forEach(settleUnseen);
    if (answer === 3)
      for (const u of closed)
        if (
          (await choose(`${unseenPl(u)}. Czy są tam dane osób?`, [
            'Nie wiem.',
            'Sprawdzone: nie ma tam danych tych osób. Zapamiętaj.',
          ])) === 2
        )
          settleUnseen(u);
  }

  const blindStays = forCopy
    ? 'Nie wiem, sprawdzę. Kopia będzie oznaczona jako niepełna.'
    : 'Nie wiem, sprawdzę. Sprawa zostanie otwarta.';
  const unrelated = (u: UncoveredTable): void => {
    const columns = columnsOf(u.table);
    if (columns.length > 0)
      out.config.push({
        table: u.table,
        unrelated: { reason: 'Nie ma tu danych tych osób', on: today, by: AT_TERMINAL, columns },
      });
  };
  const where = (u: UncoveredTable): string =>
    `${u.table}${u.columns?.length ? ` (${list(u.columns)})` : ''}`;
  const oneByOne = async (u: UncoveredTable): Promise<void> => {
    const answer = await choose(
      u.othersHave?.length
        ? `${where(u)}:${othersHavePl(u, subject.table)}`
        : `${where(u)}: nic nie łączy tej tabeli z osobą i nie umiem sprawdzić, czy są tu jej dane.`,
      [
        blindStays,
        `Nie ma tu danych osób z tabeli ${subject.table}. Zapamiętaj, dopóki tabela się nie zmieni.`,
      ],
    );
    if (answer === 2) unrelated(u);
  };
  const [only] = blind;
  if (only && blind.length === 1) await oneByOne(only);
  else if (only) {
    const answer = await choose(
      `Nic nie łączy tych tabel z osobą i nie umiem sprawdzić, czy są w nich jej dane:\n${blind.map((u) => `     ${where(u)}${othersHavePl(u, subject.table)}\n`).join('')}Co z nimi?`,
      [
        blindStays,
        `W żadnej nie ma danych osób z tabeli ${subject.table}. Zapamiętaj, dopóki tabele się nie zmienią.`,
        'Zapytaj o każdą osobno.',
      ],
    );
    if (answer === 2) blind.forEach(unrelated);
    if (answer === 3) for (const u of blind) await oneByOne(u);
  }
  return out;
}
