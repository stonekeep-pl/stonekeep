import { mapProblemPl, setAddressVariable } from './parser-pl.js';
import { categoryName } from './scan-text.js';
import { constants, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import {
  PILOT,
  StonekeepError,
  ROPA_FILENAME,
  describeInstant,
  describePolicyIssuePl,
  loadConfig,
  loadOptional,
  parseRetentionFacts,
  parseRetentionPolicy,
  printable,
  readRopaFile,
  renderBreachMarkdown,
  resolveInstant,
  withBreachAwareness,
  writeFileAtomic,
  dateInZone,
} from '@stonekeep/core';
import { CONNECTOR_CONFIG_FILENAME, loadConnectorConfig } from '@stonekeep/core/connector-config';
import type {
  ConfigDecision,
  DeleteMode,
  DeleteResult,
  OwnCode,
  DiscoveryResult,
  EngineContext,
  EngineLogger,
  ExportResult,
  MaskResult,
  PostgresConnector,
  QuestionColumn,
  RunNote,
  ScopeFinding,
  StayingColumn,
  UncoveredTable,
} from '@stonekeep/core/engine';
import type {
  DeletionOptions,
  DeletionReport,
  PickedRecords,
  PostErasureStep,
  ProviderCopyResult,
  ShownAccount,
  SubjectIdentity,
} from '@stonekeep/connectors';
import { searchTime, textsNotRead } from '@stonekeep/connectors';
import {
  askDecisions,
  kindsPl,
  ofRowsPl,
  onlyNamedPl,
  printDecisions,
  concernPl,
  rowsPl,
  rowsStayPl,
  type PlaceAnswer,
  type Question,
} from './decisions.js';
import { parseAcceptedAccounts, readAccounts, saveAccounts } from './accounts-file.js';
import { copiesPl, searchedAtPl, succeededPl } from './after-run.js';
import { Interrupted, interrupted } from './hint.js';
import {
  askWhere,
  assertDatabase,
  needsWords,
  servicesPl,
  targetPl,
  type Service,
} from './where.js';
import { identityHint } from './identity-hint.js';
import { RECORDS_FILENAME, openRecords, passwordIn } from './records-file.js';
import { databaseDriver, hasLedger, openConfiguredLedger } from './evidence-commands.js';
import { printRequestAssessment, reserveRunReport, systemPl } from './request-status-command.js';
import { noTableRightPl, reasonPl } from './parser-pl.js';
import { MONGO_OPEN_PL, keptOpen, mongoOpen } from './mongo-open.js';
import {
  SQLITE_BYTES_LEFT_PL,
  SQLITE_BYTES_STAY_PL,
  sqliteNotCheckedHerePl,
  sqliteNoWriterPl,
  sqliteProblemPl,
} from './sqlite-pl.js';
import { explainLeftRun, leftRuns, startJournal, type NoteMarks } from './run-journal.js';
import type { Io } from './index.js';

/** Some connectors failed while others succeeded (see the report). */
export const EXIT_PARTIAL = 3;
/**
 * `--require-closable` only: the run itself succeeded, but the request cannot be closed (dry run,
 * unknown outcome, manual step, unapproved retention). Technical failures keep codes 2 and 3.
 */
export const EXIT_NOT_CLOSABLE = 4;
/**
 * `delete`, also as a dry run: the run stopped on purpose and changed nothing. The key names nobody
 * or several people, the plan or an account changed, a retention rule or the database forbids it.
 */
export const EXIT_STOPPED = 5;

export interface EngineFlags {
  connector?: string | undefined;
  subject?: string | undefined;
  subjectEnv?: string | undefined;
  /** `<connector>.<field>=<value>`, repeatable. */
  saasIdentity?: string[] | undefined;
  /** `<connector>.<field>=<ENV_VAR>`, repeatable: keeps the value out of the process list. */
  saasIdentityEnv?: string[] | undefined;
  /** delete: code printed by an earlier run that erased the person but could not record it. */
  finishEarlierErasure?: string | undefined;
  /** delete --apply: code of the dry run a person saw, or the file it wrote. */
  plan?: string | undefined;
  /** `<connector>=<account id>`, repeatable: a person confirms whose account a key opens. */
  acceptAccount?: string[] | undefined;
  /** Facts about the records of this person, for the retention rules. */
  retentionFacts?: string | undefined;
  /** Reason to run against the retention rules, kept in the report. */
  overrideRetention?: string | undefined;
  /** `<table>.<column>=hers|not-hers|leave`, repeatable: about a place without a link, for this request. */
  place?: string[] | undefined;
  mode?: string | undefined;
  out?: string | undefined;
  /** delete: the name of the database that `--apply` changes, typed by a person. */
  database?: string | undefined;
  /** delete: the services of the config that may be changed as well, exactly these. */
  services?: string[] | undefined;
  /** delete: leave the services of the config alone. */
  onlyDatabase?: boolean | undefined;
  apply: boolean;
  dryRun: boolean;
  truncate: boolean;
  json: boolean;
  /** delete: exit 4 unless the request can be closed. */
  requireClosable?: boolean | undefined;
  /** export: also ask the services in `saas`. */
  withProviders?: boolean | undefined;
  /** breach: comma-separated affected tables (repeatable). */
  tables?: string[] | undefined;
  /** breach: when the controller became aware of the breach (stwierdzenie naruszenia). */
  aware?: string | undefined;
  /** breach: older name of `aware`. */
  discovered?: string | undefined;
  /** breach: report language. */
  lang?: string | undefined;
  /** breach: ROPA file for the DPO contact (default: stonekeep.ropa.yaml next to the connector). */
  ropa?: string | undefined;
}

/** Why there is no copy, when the engine stopped on purpose. */
const EXPORT_STOPS: Readonly<Partial<Record<string, string>>> = {
  subject_not_found:
    'Nie znaleziono osoby o tym kluczu. Nie utworzono pliku. Sprawdź klucz i to, czy dane usunięto wcześniej.',
  subject_not_unique:
    'Pod tym kluczem jest więcej niż jedna osoba. Nie utworzono pliku. Ustaw w subject.key kolumnę z wartością niepowtarzalną.',
  schema_changed:
    'Ktoś zmienił tabele bazy w trakcie tego przebiegu (np. migracja). Nie utworzono pliku. Poczekaj na koniec zmian i spróbuj ponownie.',
};

const DRY_RUN_NOTE = 'PRÓBA: w bazie niczego nie zmieniono.';
const namesOf = (code: readonly { function: string }[]): string =>
  [...new Set(code.map((c) => c.function))].join(', ');
/**
 * "Nothing was changed" is true only where nothing of the shop ran. What was only named in advance is said as
 * a possibility: the report must not state what nobody saw. `hidden` will run at the deletion: in a dry run it
 * has not run, and the plan says that by itself.
 */
const dryRunNote = ({ ran = [], mayRun = [] }: Pick<DeleteResult, 'ran' | 'mayRun'>): string => {
  const tried = ran.filter((c) => c.why !== 'hidden');
  return tried.length + mayRun.length === 0
    ? DRY_RUN_NOTE
    : `PRÓBA: program niczego w bazie nie zapisał.${
        tried.length > 0 ? ` Wypróbowano jednak warunki, w których jest: ${namesOf(tried)}.` : ''
      }${
        mayRun.length > 0
          ? ` Samo czytanie mogło uruchomić funkcje tej bazy: ${namesOf(mayRun)}.`
          : ''
      } Czy coś zrobiły poza nią, tego program nie widzi.`;
};
const WHY_RAN: Readonly<Record<OwnCode['why'], string>> = {
  policy: 'zasada dostępu do wierszy',
  generated: 'kolumna wyliczana przy czytaniu',
  cast: 'zamiana typu na inny',
  operator: 'własny operator',
  name: 'nazwa funkcji wbudowanej',
  check: 'warunek, na którym wypróbowano wartość zastępczą',
  hidden: 'zatwierdzona, a jej treści program nie widział',
};
/** Said on the side of errors, so that it comes before the first table and also beside `--json`. */
const tellOwnCode = (io: Io): EngineLogger => {
  const told = new Set<string>();
  return (e) => {
    if (e.type !== 'own_code') return;
    const names = e.functions.filter((f) => !told.has(f));
    names.forEach((f) => told.add(f));
    if (names.length > 0)
      io.stderr(
        `uwaga: samo czytanie tabel może uruchomić funkcje tej bazy: ${names.join(', ')}. Program nie może tego wykluczyć ani ominąć. Jeśli nie wiesz, co robią, przerwij teraz.\n`,
      );
  };
};
/** Accepted once, named every time: what they do leaves the database and cannot be undone. */
function printTrusted(r: Pick<DeleteResult, 'trusted'>, io: Io): void {
  const all = r.trusted ?? [];
  if (all.length === 0) return;
  const blind = all.filter((t) => t.blind).map((t) => t.function);
  io.stdout(
    `Zaakceptowane, choć mogą sięgnąć poza transakcję: ${all.map((t) => t.function).join(', ')}. Ich treść i droga do nich są takie, jak przy akceptacji. Nie widać stąd, co jest w danych, które dostają.\n`,
  );
  if (blind.length > 0)
    io.stdout(
      `${blind.join(', ')}: część tej drogi powstaje dopiero podczas działania (EXECUTE) albo jest kodem, którego program nie czyta (biblioteka w C, język taki jak plperlu), więc zmiany tam program nie zauważy. Pomaga tylko ponowne sprawdzenie w terminie (reviewBy).\n`,
    );
}
function printOwnCode(
  r: Pick<DeleteResult, 'ran' | 'mayRun' | 'untried'> & { dryRun?: boolean },
  io: Io,
): void {
  for (const c of r.ran ?? [])
    io.stdout(
      c.why !== 'hidden'
        ? `Wypróbowano: ${c.function} (${c.on}, ${WHY_RAN[c.why]}).\n`
        : r.dryRun === false
          ? `Uruchomiła się funkcja tej bazy ${c.function} (${c.on}), której treści program nie widział. Co zrobiła poza tabelami planu, tego nikt tu nie sprawdził.\n`
          : `Przy usuwaniu uruchomi się funkcja tej bazy ${c.function} (${c.on}), której treści program nie widzi. Co robi, tego nikt tu nie sprawdził.\n`,
    );
  for (const c of r.mayRun ?? [])
    io.stdout(
      `Czytanie może uruchomić funkcję tej bazy: ${c.function} (${c.on}, ${WHY_RAN[c.why]}).\n`,
    );
  for (const u of r.untried ?? [])
    io.stdout(
      u.functions.length === 0
        ? `${u.table} (${u.columns.join(', ')}): nie sprawdzono, czy baza przyjmie wartość zastępczą. Reguły ${u.guard} (EXCLUDE) nie da się wypróbować bez zapisu. Jeśli odrzuci tę wartość, przebieg zatrzyma się i wycofa zmiany w tej bazie.\n`
        : `${u.table} (${u.columns.join(', ')}): nie sprawdzono, czy baza przyjmie wartość zastępczą. W warunku ${u.guard} jest coś, o czym nie wiadomo, czy tylko liczy: ${u.functions.join(', ')}. Nikt tego jeszcze nie zaakceptował.${
            u.accept.length > 0
              ? ` Po przeczytaniu: ${u.accept.map((a) => `{ connector: postgres, resource: 'trigger-function:${a.replaceAll("'", "''")}', reference: 'dlaczego', approvedBy: 'właściciel sklepu', approvedOn: 'RRRR-MM-DD' }`).join(', ')} w retentionApprovals.`
              : ''
          }\n`,
    );
}
const MODE_PL: Readonly<Record<DeleteMode, string>> = {
  delete: 'usuwanie',
  anonymize: 'czyszczenie danych',
};
const CONNECTOR_PL: Readonly<Record<DeletionReport['connectors'][number]['status'], string>> = {
  succeeded: 'gotowe',
  skipped: 'pominięto',
  failed: 'błąd',
};
const systemsPl = (n: number): string =>
  `${n} ${n === 1 ? 'system' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'systemy' : 'systemów'}`;

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** The subject key is personal data: accept it from a flag or an env var, never print it. */
function subjectFrom(flags: EngineFlags, io: Io): string {
  if (flags.subject !== undefined && flags.subjectEnv !== undefined) {
    throw new StonekeepError('CONFIG', 'Podaj --subject albo --subject-env, nie oba naraz.');
  }
  const value = flags.subjectEnv !== undefined ? io.env[flags.subjectEnv] : flags.subject;
  if (value === undefined || value.length === 0) {
    throw new StonekeepError(
      'CONFIG',
      flags.subjectEnv !== undefined
        ? `Zmienna środowiskowa ${flags.subjectEnv} (klucz osoby) nie jest ustawiona.`
        : 'Podaj klucz osoby: --subject-env <ZMIENNA> albo --subject <klucz>.',
    );
  }
  return value;
}

/** What ties a table to the person, in words. The words of the connector file stand beside those it has. */
const ROLE_PL: Readonly<Record<DiscoveryResult['tables'][number]['role'], string>> = {
  subject: 'osoba',
  'subject-data': 'dane osoby',
  retained: 'zostaje (retain)',
  excluded: 'pominięta (exclude)',
  unrelated: 'bez powiązania',
};

/** Exported for the test: the text is made from a result alone, without a database. */
export function printDiscovery(r: DiscoveryResult, io: Io): void {
  io.stdout(
    `Schemat „${r.schema}”. Osobę opisuje tabela ${r.subject.table}, jej klucz to kolumna ${r.subject.key}.\n`,
  );
  const head = ['Tabela', 'Rola', 'Kolumny z danymi osobowymi'] as const;
  const w = r.tables.reduce((w, t) => Math.max(w, t.name.length), head[0].length);
  const roles = Math.max(...Object.values(ROLE_PL).map((x) => x.length));
  const row = (name: string, role: string, columns: string): string =>
    `  ${pad(name, w)}  ${pad(role, roles)}  ${columns}`.trimEnd() + '\n';
  io.stdout(row(...head));
  for (const t of r.tables) {
    const pii = t.columns
      .filter((c) => c.pii)
      .map(
        (c) =>
          `${c.name} (${categoryName(c.pii?.category ?? '', 'pl')})${c.pii?.question !== undefined ? '?' : ''}`,
      );
    io.stdout(row(t.name, ROLE_PL[t.role], pii.join(', ')));
  }
  if (r.tables.some((t) => t.columns.some((c) => c.pii?.question !== undefined)))
    io.stdout('Znak „?”: nazwa kolumny nie rozstrzyga, czy to dane osobowe. Sprawdź sam.\n');
  const apart = r.tables
    .filter((t) => t.role === 'unrelated' && t.columns.some((c) => c.pii))
    .map((t) => t.name);
  if (apart.length > 0)
    io.stdout(
      `Bez powiązania z osobą, a z danymi osobowymi: ${apart.join(', ')}. Usunięcie i kopia same ich nie obejmą. ` +
        `Dopisz powiązanie (tables.<tabela>.foreignKeys w ${CONNECTOR_CONFIG_FILENAME}) albo rozstrzygnij je przy wniosku, gdy delete lub export znajdzie tam wartość tej osoby.\n${apart.map((t) => ruleWithoutLinkPl(t)).join('')}`,
    );
  const soft = r.foreignKeys.filter((fk) => fk.source === 'config');
  if (soft.length > 0) {
    io.stdout(
      `Powiązania z konfiguracji: ${soft.map((fk) => `${fk.table}(${fk.columns.join(',')}) -> ${fk.refTable}`).join('; ')}\n`,
    );
  }
  if (r.unmatchedDatamap.length > 0) {
    io.stdout(`Wpisy mapy danych bez kolumny w bazie: ${r.unmatchedDatamap.join(', ')}\n`);
  }
}

/**
 * Fields the map knows from entities of Doctrine, tables of Drizzle or models written in Python alone. The commands that work on the database do not
 * take them from the map (an entity says a class and a property, not the table and the column of the
 * database for sure), so the person who runs the command is told.
 */
export function knownFromEntitiesOnly(
  fields: readonly { id: string; source: string }[],
): string | undefined {
  const list = (ids: readonly string[]): string =>
    ids.slice(0, 5).join(', ') + (ids.length > 5 ? ` i ${ids.length - 5} innych` : '');
  const count = (n: number): string => (n === 1 ? 'jedno pole' : `pola (${n})`);
  // The engine takes from the map what a schema of SQL, Prisma or TypeORM says, and nothing else.
  const php = fields.filter((f) => f.source === 'doctrine' || f.source === 'drizzle');
  const python = fields.filter((f) => f.source === 'django' || f.source === 'sqlalchemy');
  const kindsInCode = [
    ...(php.length > 0 ? ['encje Doctrine, tabele Drizzle'] : []),
    ...(python.length > 0 ? ['modele Django, SQLAlchemy i SQLModel'] : []),
  ].join(', ');
  const ids = fields.filter((f) => php.includes(f) || python.includes(f)).map((f) => f.id);
  const entities =
    ids.length === 0
      ? ''
      : `ostrzeżenie: mapa danych zna ${count(ids.length)} tylko ze schematu w kodzie (${kindsInCode}): ${list(ids)}. ` +
        'Polecenia działające na bazie nie biorą takich pól z mapy. Kolumny tych tabel rozpoznaję tylko regułami, po nazwach w bazie, ' +
        'więc kolumna opisana tylko komentarzem albo decyzją w mapie może zostać pominięta. ' +
        'Dodaj do projektu migracje albo zrzut schematu SQL i uruchom `stonekeep scan`, a mapa pozna kolumny bazy.\n';
  // Documents of MongoDB and models of a warehouse are not in this database at all: another advice.
  const elsewhere = fields.filter((f) => f.source === 'mongoose' || f.source === 'dbt');
  if (elsewhere.length === 0) return entities === '' ? undefined : entities;
  const kinds = [
    ...(elsewhere.some((f) => f.source === 'mongoose') ? ['modele Mongoose'] : []),
    ...(elsewhere.some((f) => f.source === 'dbt') ? ['modele dbt'] : []),
  ];
  const advice = [
    ...(elsewhere.some((f) => f.source === 'mongoose')
      ? ['Dokumenty MongoDB czyta osobne polecenie `stonekeep mongo`.']
      : []),
    ...(elsewhere.some((f) => f.source === 'dbt')
      ? ['Z hurtownią opisaną w dbt program się nie łączy.']
      : []),
  ];
  return (
    entities +
    `ostrzeżenie: mapa danych zna ${count(elsewhere.length)} ze schematów, które nie opisują tej bazy (${kinds.join(', ')}): ${list(elsewhere.map((f) => f.id))}. ` +
    `To polecenie ich nie obejmuje, więc jego wynik nie mówi nic o tych danych. ${advice.join(' ')}\n`
  );
}

const NOTE: Readonly<Record<RunNote['kind'], (name: string) => string>> = {
  event: (name) =>
    `zdarzenie ${name} działa w bazie samo, w swoim czasie, i może skopiować albo przywrócić dane. Sprawdź, co robi`,
  binary_log: () =>
    'serwer prowadzi dziennik binarny. Dawne dane tej osoby zostaną w nim, aż wygaśnie, i trafiają do replik oraz programów, które go czytają. Sprawdź, kto to jest',
  sequence: (name) =>
    `wyzwalacz pobiera numer z sekwencji ${name}. Ten numer nie wraca, gdy zmiany są wycofane`,
  general_log: () =>
    'serwer zapisuje każde zapytanie w dzienniku (general_log). Będą w nim też szukane wartości, np. e-mail tej osoby',
  events_unseen: () =>
    'serwer uruchamia zdarzenia (event_scheduler), a to konto nie widzi zdarzeń wszystkich baz. Zdarzeń innych baz program nie sprawdził: każde z nich może w swoim czasie zmienić dane tej osoby',
  slow_log: () =>
    'serwer zapisuje wolne zapytania w dzienniku (slow_query_log). Mogą w nim być szukane wartości, np. e-mail tej osoby',
};
/** The variable that holds the address, for the sentences about an SQLite file. */
let addressVariable: string | undefined;
/** An error inside a report: what the SQLite connector says first, then everything else as it was. */
const problemPl = (message: string): string =>
  sqliteProblemPl(message, addressVariable) ?? mapProblemPl(message);
/** Nobody can name a table that this login does not see; the missing right can be named. */
const printBlind = (places: readonly UncoveredTable[] | undefined, io: Io): void => {
  for (const u of places ?? [])
    if (u.grant !== undefined)
      io.stdout(
        `  cała baza: to konto nie widzi wszystkich tabel, więc nikt nie wie, czego brakuje. Administrator może dać prawo: ${u.grant};\n`,
      );
    else if (besideSqlite(u)) io.stdout(`  ${otherSqliteFilesPl(u.rows ?? 0)}\n`);
};
/** SQLite only: other SQLite files lie in the folder of the file, and nobody here opened them. */
const besideSqlite = (u: UncoveredTable): boolean => u.table === '*' && u.grant === undefined;
/** Said in a plan and beside a copy. A second file is seen only by the application that attaches it. */
export const otherSqliteFilesPl = (files: number): string =>
  `inne pliki: w folderze tego pliku ${files === 1 ? 'jest jeszcze jeden plik SQLite' : `są jeszcze inne pliki SQLite (${files})`}. Program czyta tylko plik z adresu. ` +
  'Jeśli to kopie zapasowe albo bazy, które aplikacja dołącza poleceniem ATTACH, dane tej osoby mogą w nich być. Sprawdź je osobno: każdy taki plik można wskazać w adresie i uruchomić polecenie jeszcze raz.';
/** What is complete, and for what. The server does not say that there is a database this login may not see. */
const printDatabases = (names: readonly string[] | undefined, io: Io): void => {
  if (names?.length)
    io.stdout(
      `Przeszukano tylko bazy, które widzi to konto: ${names.join(', ')}. O innych bazach na tym serwerze wynik nic nie mówi.\n`,
    );
};
const printNotes = (notes: readonly RunNote[] | undefined, io: Io): void => {
  for (const n of notes ?? []) io.stdout(`  uwaga      ${NOTE[n.kind](n.name ?? '')}.\n`);
};

const REFUSED: Readonly<Partial<Record<ScopeFinding['cause'], string>>> = {
  key_loop: 'dwie tabele wskazują się nawzajem kluczami, które nie mogą być puste',
  not_supported: 'tu usuwanie się nie uruchomi (powód niżej)',
  inherited_table: 'dziedziczy po tabeli z planu i ma wiersze tej osoby',
  shared_key: 'wartość, która łączy wiersze z osobą, ma też ktoś inny',
  collation_key:
    'klucz obcy łączy te wiersze z osobą tylko dlatego, że nie rozróżnia wielkości liter albo spacji na końcu (COLLATE NOCASE, RTRIM). SQLite sam by je usunął lub zmienił, a plan ich nie liczy',
  needed_outside: 'ma wiersze, które wskazują wiersze z planu i nie mogą zostać bez nich',
  unseen_function: 'funkcja może sięgnąć poza transakcję, a tego wycofanie nie cofnie',
  large_object_shared: 'duży obiekt wskazuje też wiersz, który zostaje',
  no_replica_identity: 'publikowana tabela bez REPLICA IDENTITY: serwer odmówi usunięcia',
};
const UNTOUCHED: Readonly<Record<UncoveredTable['reason'], string>> = {
  excluded: 'wyłączona w konfiguracji',
  not_linked: 'dane osobowe bez powiązania z osobą',
  kept_with_parent: 'zachowane jako część',
  no_known_fields: 'wiersze tej osoby bez znanej kolumny',
  looks_linked: 'kolumna wygląda na klucz osoby, ale nie jest kluczem obcym',
  other_schema: 'inny schemat, może zawierać dane osobowe',
  undeclared_link:
    'wskazuje wiersze tej osoby przez kolumnę, której baza nie deklaruje jako klucza',
  only_named: 'ta osoba jest w tych wierszach tylko wskazana',
  not_readable: 'ta rola nie widzi wszystkich wierszy albo kolumn',
  inherited: 'tabela dziedzicząca: jej własnych kolumn nie ma w kopii',
  materialized_view: 'widok zmaterializowany zawiera dane tej osoby, dopóki go nie odświeżysz',
  not_searched: 'zabrakło czasu na szukanie danych tej osoby (connection.searchTimeoutMs)',
  free_form: 'JSON albo XML bez powiązania z osobą, może zawierać wszystko',
  shared_rows: 'wiersze, które dotyczą też innych osób',
  linked_text: 'wiersze wskazują tę osobę, ich tekstu nikt nie wyczyścił',
};
/** What was left out on purpose, so that nobody takes it for looked at. */
export function printLooked(
  r: Pick<DeleteResult, 'looked' | 'shopWide' | 'byChance' | 'lists' | 'empty'>,
  io: Io,
): void {
  const of = (r.looked ?? []).filter((t) => t.columns.some((c) => c.state === 'extension'));
  if (of.length > 0)
    io.stdout(
      `Ustawienia zainstalowanych rozszerzeń, nie dane sklepu: ${of.map((t) => t.table).join(', ')}.\n`,
    );
  for (const s of r.shopWide ?? [])
    io.stdout(
      s.grouped
        ? `${s.table}.${s.column}: krótki numer telefonu tej osoby (7 lub 8 cyfr) liczę w tekstach tylko tam, gdzie tekst mówi, że to telefon, albo cyfry są pogrupowane. Samych 7 cyfr z rzędu nie uznano za nią.\n`
        : s.own
          ? `${s.table}.${s.column}: tę wartość tej osoby ma też inna osoba w tej tabeli, więc wskazuje ona nie tylko ją. Miejsca, w których stoi, są niżej albo wyżej jako „może cudze”; wierszy tamtej osoby nie wymieniam. Sprawdź je ręcznie.\n`
          : `${s.table}.${s.column}: adresy albo telefony z jej wierszy, które mają też inne osoby (${s.values}), to raczej dane sklepu. Nie szukano ich gdzie indziej.\n`,
    );
  if (r.byChance?.length)
    io.stdout(
      `Liczby równe jej numerowi, uznane za przypadek: ${r.byChance.flatMap((t) => t.columns.map((c) => `${t.table}.${c}`)).join(', ')}.\n`,
    );
  if (r.lists?.length)
    io.stdout(
      `Listy, z których korzystają inne tabele. Szukano w nich numerów, e-maila i telefonu tej osoby, nazwiska nie: ${r.lists.join(', ')}.\n`,
    );
  if (r.empty?.length) io.stdout(`Puste: ${r.empty.join(', ')}.\n`);
}
/** Said every time: nobody should think that a name in a remark was looked for. */
const SEARCHED_PL =
  'Szukano e-maila, telefonu i numerów tej osoby. Imienia, nazwiska ani adresu w tekstach nie szukano. ' +
  'Jej numerów nie szukano w kluczach wierszy ani w kolumnach, które wskazują wiersze innych tabel, a numeru krótszego niż 7 cyfr także wewnątrz dłuższego tekstu.';
/** Why a place was left as it is, with what is known about it. */
const NOT_SEARCHED: Readonly<Record<NonNullable<UncoveredTable['why']>, string>> = {
  time: 'zabrakło czasu na szukanie danych tej osoby, więc sprawa zostaje otwarta. Daj więcej czasu w konfiguracji konektora, np. 5 minut: connection: { searchTimeoutMs: 300000, statementTimeoutMs: 300000 }',
  type: 'pliki albo indeks wyszukiwania: tu nie umiem szukać danych tej osoby',
  no_rights: 'ta rola nie może tu czytać, więc nie szukano danych tej osoby',
  foreign: 'tabela na innym serwerze: nie szukano tu danych tej osoby',
  foreign_part:
    'część tej tabeli leży na innym serwerze (dziedziczy z niej tabela stamtąd), więc nie szukano danych tej osoby także w jej własnych wierszach',
  objects:
    'duże obiekty (pliki w bazie), których nie wskazuje żadna kolumna typu oid: tu nie umiem szukać danych tej osoby',
  unknown:
    'program nie przeszukał tych kolumn, choć powinien, więc sprawa zostaje otwarta. To błąd programu: zgłoś go',
  too_many: 'w jej wierszach jest za dużo różnych adresów i telefonów',
  shared:
    'tę wartość tej osoby ma też inna osoba, więc sama nie mówi, czyj jest wiersz; sprawa zostaje otwarta, dopóki ktoś nie sprawdzi jej wierszy ręcznie',
  her_rows:
    'adres albo telefon, który stoi tylko w wierszach tej osoby (np. w jej zamówieniu albo książce adresowej), więc może być cudzy',
  same_value: 'wartość tej osoby, którą ma też inna osoba',
  same_name: 'imię i nazwisko tej osoby, ale nic nie mówi, czy to ona',
  in_list: 'numer tej osoby na liście numerów, zwykle obok innych osób',
  others_too:
    'cudzy adres e-mail albo telefon obok danych tej osoby, więc zostają mimo odpowiedzi „to jej dane”',
  set_aside:
    'wartość tej osoby w kolumnie, którą konfiguracja odkłada na bok (notPerson albo owner: []), choć to może być ona',
};
/** Found, and nobody can say from the data whose it is: no answer deletes such rows. */
const MAYBE_HERS: ReadonlySet<UncoveredTable['why']> = new Set([
  'her_rows',
  'same_value',
  'same_name',
  'in_list',
  'set_aside',
  'others_too',
]);
/** What to do with them, once for the whole plan. */
function printMaybeHers(uncovered: DeleteResult['uncovered'], io: Io, forCopy = false): void {
  const these = (uncovered ?? []).filter((u) => MAYBE_HERS.has(u.why));
  const [first] = these;
  if (first === undefined) return;
  const own = these.find((u) => u.why === 'her_rows');
  io.stdout(
    `Co zrobić z miejscami „może cudze”: przejrzyj te wiersze${forCopy ? ' i dołącz dane tej osoby do kopii ręcznie' : ', dane tej osoby popraw albo usuń ręcznie, najlepiej przed wykonaniem planu: po nim jej adresu nie będzie już w bazie. Po przebiegu zapisz to: stonekeep request-status raport.json --decisions decyzje.yaml --confirm postgres:' + first.table + ' --role "rola" --evidence "jak sprawdzono"'}.\n` +
      (own
        ? `  Jeśli kolumna w jej wierszach zawsze zawiera jej własny adres albo telefon, zapisz to raz: tables: { <tabela>: { personContact: [<kolumna>] } }. Wtedy program szuka go jak jej danych.\n`
        : ''),
  );
}
/** Why rows stay that a table needs, or may need, which this role may not read. */
const unreadPl = (tables: readonly string[], below = false, person?: 'goes' | 'gone'): string => {
  const where = below ? 'do tych wierszy albo do wierszy pod nimi' : 'do tych wierszy';
  const one = tables.length === 1;
  const role = `rolą, która może ${one ? 'ją' : 'je'} czytać`;
  // Another role finds her only while her own row is there: as in `WITHOUT_HER` of the report.
  const way =
    person === 'gone'
      ? `Wpisu tej osoby już nie ma, więc żadne polecenie jej nie znajdzie: sprawdź te wiersze ręcznie ${role}, i zapisz wynik`
      : `Uruchom polecenie ${role}${person === 'goes' ? ', przed wykonaniem planu: po nim wpisu tej osoby nie będzie i żadne polecenie już jej nie znajdzie' : ''}`;
  return one
    ? `tabela ${tables[0] ?? ''}, której ta rola nie może czytać, ma klucz obcy ${where}. Nie wiadomo, których z nich potrzebuje, więc zostają wszystkie. ${way}`
    : `tabele ${tables.join(', ')}, których ta rola nie może czytać, mają klucze obce ${where}. Nie wiadomo, których z nich potrzebują, więc zostają wszystkie. ${way}`;
};
/** The way out for a script where a dialog would offer "this column never names a customer". */
const guessedPl = (u: UncoveredTable): string =>
  (u.guessed ?? [])
    .map((g) => {
      const table = g.slice(0, g.lastIndexOf('.'));
      const c = g.slice(g.lastIndexOf('.') + 1);
      return `. W wierszach pod nimi jest w kolumnie ${table}.${c} numer innego klienta. Jeśli ta kolumna nigdy nie wskazuje klienta (np. to numer pracownika), zapisz to w konfiguracji: tables: { ${table}: { notPerson: [{ column: ${c}, reason: 'dlaczego' }] } }`;
    })
    .join('');
/**
 * Tables that the connector file gives a rule of keeping, and the table of people: what the file of this
 * run says, for the lines that tell a person that a rule does nothing. Set when the file is read.
 */
let fileRules: { retained: ReadonlySet<string>; subject: string } | undefined;
export const setFileRules = (rules: typeof fileRules): void => {
  fileRules = rules;
};
/**
 * A rule of keeping on a table that nothing links to the person is never used: the plan cannot tell which
 * rows are hers. Said where the table is shown, with the entry that makes the link.
 */
export const ruleWithoutLinkPl = (table: string, columns: readonly string[] = []): string => {
  if (fileRules?.retained.has(table) !== true) return '';
  const [column] = columns;
  const link =
    column === undefined
      ? `tables: { ${table}: { foreignKeys: [{ column: <kolumna>, references: ${fileRules.subject}.<kolumna> }] } }`
      : `tables: { ${table}: { foreignKeys: [{ column: ${column}, references: ${fileRules.subject}.<kolumna z tą samą wartością> }] } }`;
  return `  uwaga: reguła „retain” tabeli ${table} z ${CONNECTOR_CONFIG_FILENAME} nic tu nie robi, bo tabeli nie łączy z osobą żaden klucz. Powiązanie dopisuje wpis: ${link}\n`;
};
const NO_LINK: ReadonlySet<UncoveredTable['reason']> = new Set(['looks_linked', 'not_linked']);

const untouchedPl = (u: UncoveredTable, person?: 'goes' | 'gone'): string => {
  const n = rowsPl(u.rows ?? 0);
  if (u.reason === 'materialized_view')
    return `widok zmaterializowany, ${n} z danymi tej osoby. Odśwież go: REFRESH MATERIALIZED VIEW ${u.table}`;
  if (u.unreached)
    return `tabela w innym schemacie ma klucz obcy do tabeli z tej sprawy, więc może wskazywać wiersze tej osoby. Ten przebieg czeka na odpowiedzi i tam nie zajrzał: po odpowiedziach plan to sprawdzi`;
  if (u.reason === 'other_schema' && u.rows !== undefined)
    return `w innym schemacie: ${n} z danymi tej osoby. Plan tam nie sięga, usuń je ręcznie`;
  // Her address in a line of a log is no key to a person.
  if (u.reason === 'looks_linked' && (u.values?.length ?? 0) > 0 && !u.guess?.length)
    return u.both?.length
      ? `${n} z numerem tej osoby, które wskazują też inną osobę. Odpowiedź --place o nich nie rozstrzyga`
      : `${n} z danymi, które wskazują tę osobę${u.people || u.theirs ? '. To wiersze innych osób: popraw je ręcznie' : ''}`;
  // Found, and nobody has said yet whose it is.
  if (u.reason === 'not_linked' && u.rows !== undefined && u.rows > 0)
    return `${n} z danymi, które wskazują tę osobę. Nikt jeszcze nie rozstrzygnął, czyje to wiersze`;
  if (u.side !== undefined)
    return `${n} z tą samą wartością, co u tej osoby ${u.side.from.join(', ')}. Nikt jeszcze nie rozstrzygnął, czy to jej wiersze`;
  if (u.heldBelow && u.unread?.length)
    return `${rowsStayPl(u.rows ?? 0)} mimo odpowiedzi „to jej dane”: ${unreadPl(u.unread, true, person)}${u.emptied?.length ? `. Znika z nich tylko numer tej osoby (${u.emptied.join(', ')})` : ''}`;
  if (u.heldBelow && u.emptied?.length)
    return `${rowsStayPl(u.rows ?? 0)} mimo odpowiedzi „to jej dane”: zależą od nich wiersze innych osób albo zapisy, które muszą zostać. Znika z nich tylko numer tej osoby (${u.emptied.join(', ')})${guessedPl(u)}`;
  if (u.heldBelow)
    return `${n} bez zmian mimo odpowiedzi „to jej dane”: zależą od nich wiersze innych osób albo zapisy, które muszą zostać${guessedPl(u)}`;
  if (u.nobody !== undefined)
    return `${n} pod wierszami tej osoby (${u.nobody.parent}) bez wpisanej osoby. Nikt jeszcze nie rozstrzygnął, czyje to wiersze`;
  // Her e-mail in a column of a table without a key is no key of a person: say what was found. Last of
  // all, because every line above is about rows somebody has already answered for, or asks more exactly.
  if (u.reason === 'looks_linked' && u.rows !== undefined && u.rows > 0)
    return `${n} z wartością tej osoby, ale tabeli nie łączy z nią żaden klucz. Nikt jeszcze nie rozstrzygnął, czyje to wiersze`;
  if (u.reason !== 'not_searched') return UNTOUCHED[u.reason];
  if (u.file)
    return 'tabela czyta plik albo wynik programu na serwerze bazy (file_fdw): nie szukano tu danych tej osoby';
  if (u.why === 'others_too' && u.columns?.length)
    return `może cudze: ${ofRowsPl(u.rows ?? 0, u.of ?? u.rows ?? 0, ['wskazuje', 'wskazują'])} w ${u.columns.length === 1 ? 'kolumnie' : 'kolumnach'} ${u.columns.join(', ')} inną osobę, a powiązanie zna tylko konfiguracja, więc zostają, cokolwiek w niej wpisano`;
  if (u.why === 'others_too')
    return `może cudze: ${ofRowsPl(u.rows ?? 0, u.of ?? u.rows ?? 0)} też ${NOT_SEARCHED.others_too}`;
  if (MAYBE_HERS.has(u.why)) return `może cudze: ${n}, w nich ${NOT_SEARCHED[u.why ?? 'time']}`;
  return u.why === 'too_many'
    ? `${NOT_SEARCHED.too_many}, ${u.more ?? 0} z nich nie szukano w innych tabelach`
    : NOT_SEARCHED[u.why ?? 'time'];
};
const CHECK: Readonly<Partial<Record<ScopeFinding['cause'], string>>> = {
  link_cleared: 'poza planem, zniknie tylko powiązanie',
  linked_outside: 'poza planem, powiązane z osobą i bez zmian',
  trigger: 'wyzwalacz albo reguła: może kopiować dane i zmieniać wiersze innych tabel',
  trigger_table: 'zapis wyzwalacza, przyjęty w konfiguracji',
  replication_slot: 'slot replikacji odda jeszcze usunięte wiersze temu, kto go czyta',
  replication_slots_hidden: 'ta rola nie widzi slotów replikacji: sprawdź je jako administrator',
  publication_keeps: 'publikacja nie przekazuje usunięcia: odbiorcy zachowają wiersze',
  derived_column: 'kolumna wyliczona przez wyzwalacz, przyjęta w konfiguracji',
  materialized_view: 'widok zmaterializowany, trzyma kopię do odświeżenia',
  row_security: 'zabezpieczenia wierszy mogą coś ukrywać przed tą rolą',
  no_rights: 'ta rola nie widzi tabeli albo części kolumn',
  large_object: 'wskazuje duże obiekty, które zostają w bazie (usuń je: lo_unlink albo vacuumlo)',
  still_needed: 'wiersze tej osoby zostają, bo potrzebują ich inne',
  record_needs: 'wiersze tej osoby zostają, bo potrzebują ich zachowane dokumenty',
  similar_key: 'wartość łącząca różni się tylko wielkością liter lub spacjami, wierszy nie ruszono',
};

const WHY_ASKED: Readonly<Record<QuestionColumn['why'], string>> = {
  free_text: 'wolny tekst',
  unclear: 'nazwa może oznaczać dane osobowe',
  unrecognised: 'nieznana nazwa w tabeli o osobach',
  retyped: 'zmieniony typ kolumny',
};
const WHY_STAYING: Readonly<Record<StayingColumn['cause'], string>> = {
  not_recognised: 'nie rozpoznano danych osobowych, sprawdź',
  kept: 'zostaje decyzją w konfiguracji',
  ignored: 'pominięte w konfiguracji skanera (ignore)',
  key: 'klucz osoby',
  retained: 'dane osobowe w tabeli zachowywanej',
  not_masked: 'dane osobowe bez maski',
};

function printStaying(title: string, list: readonly StayingColumn[] | undefined, io: Io): void {
  if (!list?.length) return;
  io.stdout(`${title}\n`);
  for (const c of list)
    io.stdout(
      `  ${c.table}.${c.column}: ${WHY_STAYING[c.cause]}${c.reason !== undefined ? ` (${reasonPl(c.reason)})` : ''}\n`,
    );
}

function printQuestions(r: DeleteResult, io: Io): void {
  const [example] = r.questions ?? [];
  if (!example) return;
  io.stdout(
    r.dryRun
      ? 'Nie mamy pewności, zostaną wyczyszczone:\n'
      : 'Nie mieliśmy pewności, wyczyszczono:\n',
  );
  for (const c of r.questions ?? []) io.stdout(`  ${c.table}.${c.column}: ${WHY_ASKED[c.why]}\n`);
  if (r.dryRun)
    io.stdout(
      'Jeśli któraś ma zostać, wpisz decyzję z powodem w konfiguracji konektora, np.:\n' +
        `  tables: { ${example.table}: { keep: [{ column: ${example.column}, reason: 'dlaczego' }] } }\n`,
    );
}

/** The first and only line about the database when the key matches nobody. */
export const NOBODY_PL =
  'Nie ma osoby o tym kluczu: niczego nie próbowano zmienić. Sprawdź klucz: to wartość kolumny subject.key z stonekeep.connector.yaml, taka jak w bazie.';

/** The way out for an account that row level security keeps rows from. */
const SEES_ALL_PL =
  'Uruchom to samo polecenie kontem, które widzi wszystkie wiersze, np. właścicielem tabel albo rolą z prawem BYPASSRLS.';
/** Instead of "nobody has this key", which this account cannot know. */
export const PEOPLE_HIDDEN_PL = `Nie wiadomo, czy jest osoba o tym kluczu: baza ukrywa przed tym kontem część wierszy tabeli osób (row level security). Niczego nie próbowano zmienić. ${SEES_ALL_PL}`;
/** Said before the plan: "0 wierszy" and "nie ma tu tej osoby" mean nothing in such a table. */
function printHidden(tables: readonly string[], io: Io): void {
  if (tables.length > 0)
    io.stdout(
      `UWAGA: baza ukrywa przed tym kontem część wierszy (row level security) w tabelach: ${[...new Set(tables)].sort().join(', ')}. Ile jest tam danych tej osoby, nie wiadomo, także gdy niżej stoi „0 wierszy”. ${SEES_ALL_PL}\n`,
    );
}

const ACTION: Readonly<Record<DeleteResult['steps'][number]['action'], string>> = {
  delete: 'usuń',
  detach: 'odłącz',
  retain: 'zachowaj',
  anonymize: 'wyczyść',
};

/**
 * The rows of one step and what happens inside them. Beside "zachowaj" a bare list of columns was read as
 * "these are kept", and they are the ones that are emptied.
 */
export function stepRowsPl(s: DeleteResult['steps'][number], people?: string): string {
  // The row of the person herself goes by another step: one that only loses a link here is somebody else.
  const whose =
    s.action === 'detach' && s.table === people && s.rows > 0
      ? s.rows === 1
        ? ' innej osoby'
        : ' innych osób'
      : '';
  const rows = `${rowsPl(s.rows)}${whose}`;
  if (s.rows === 0 || s.columns.length === 0) return rows;
  return s.action === 'anonymize'
    ? `${rows}: ${s.columns.join(', ')}`
    : `${rows}, wyczyść w ${s.changed !== undefined ? `${s.changed} z nich` : s.rows === 1 ? 'nim' : 'nich'}: ${s.columns.join(', ')}`;
}

/** The sentence `setup` writes for a table that only looks like accounting. It is a guess, not a reason. */
export const GUESSED_REASON =
  /^(?:Accounting records are usually subject to statutory retention|[Dd]okumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem)/;

/** Texts that were searched for her e-mail, phone and numbers, and may still speak of her by name. */
function notLookedPl(r: Pick<DeleteResult, 'looked' | 'vacant'>): string {
  const all = textsNotRead(r);
  const more = all.length - 6;
  return `NIE SZUKANO w tekstach: imienia, nazwiska i adresu.${all.length > 0 ? ` Przejrzyj sam: ${all.slice(0, 6).join(', ')}${more > 0 ? ` i jeszcze ${more}` : ''}.` : ''}`;
}

/** Rows that stay and lose their link. In the table of people each is the record of somebody else. */
export function unlinkedPl(
  u: { table: string; rows: number; columns: readonly string[] },
  steps: DeleteResult['steps'],
  dryRun: boolean,
  people: string | undefined,
): string {
  const links = [
    ...new Set(
      steps.filter((s) => s.action === 'detach' && s.table === u.table).flatMap((s) => s.columns),
    ),
  ];
  const whose = u.table === people ? (u.rows === 1 ? ' innej osoby' : ' innych osób') : '';
  const stays = rowsStayPl(u.rows).slice(rowsPl(u.rows).length);
  return (
    `${u.table}: ${rowsPl(u.rows)}${whose}${stays}; ${dryRun ? 'zniknie' : 'znikło'} w ${u.rows === 1 ? 'nim' : 'nich'} tylko powiązanie z osobą z wniosku` +
    `${links.length > 0 ? ` (${links.join(', ')})` : ''}.${u.columns.length > 0 ? ` Treść zostaje w kolumnach: ${u.columns.join(', ')}.` : ''}`
  );
}

/** Said in every plan and report, so that no table vanishes because somebody once put it aside. */
function printAside(r: Pick<DeleteResult, 'putAside' | 'clearedBefore' | 'lacks'>, io: Io): void {
  for (const a of r.putAside ?? [])
    io.stdout(
      a.by === 'owner'
        ? `  odłożone   ${a.table}: według konfiguracji (owner: []) żadne powiązanie nie czyni tych wierszy danymi tej osoby\n`
        : `  odłożone   ${a.table}.${a.column ?? ''}: według konfiguracji (notPerson) nigdy nie wskazuje osoby: ${reasonPl(a.reason ?? '')}\n`,
    );
  if (r.clearedBefore)
    io.stdout(
      'UWAGA: wpis tej osoby jest już wyczyszczony, nie ma w nim adresu, telefonu ani nazwiska. Ten przebieg nie mógł jej więc nigdzie znaleźć i nic nie mówi o innych tabelach. Liczy się raport z przebiegu, który czyścił.\n',
    );
  else if (r.lacks?.length)
    io.stdout(
      `We wpisie tej osoby nie ma ${r.lacks.map((x) => (x === 'email' ? 'adresu e-mail' : 'telefonu')).join(' ani ')}, więc ${r.lacks.length === 1 ? 'go' : 'ich'} nie szukałem. Jeśli wyczyścił ${r.lacks.length === 1 ? 'go' : 'je'} wcześniejszy przebieg, liczy się tamten raport.\n`,
    );
}

/** A record that has to stay is of use only while it says whose it is. */
function printLosesPerson(r: DeleteResult, io: Io): void {
  const person = fileRules?.subject;
  const kept = r.steps.filter((s) => s.action === 'retain' && s.rows > 0).map((s) => s.table);
  const cleared = r.steps.find((s) => s.action === 'anonymize' && s.table === person && s.rows > 0);
  const [first] = cleared?.columns.filter((c) => /nazwisko|last_?name|surname|name/i.test(c)) ?? [];
  if (kept.length === 0 || !cleared) return;
  // Before the run it is a question of its own, asked until somebody has decided about her name.
  if (r.dryRun ? !r.decisions?.some((d) => d.kind === 'record_person') : first === undefined)
    return;
  io.stdout(
    `UWAGA: zostają zapisy, które trzeba zachować (${kept.join(', ')}), a ${r.dryRun ? 'ten plan czyści' : 'ten przebieg wyczyścił'} dane, które mówią, czyje one są (${cleared.table}: ${cleared.columns.join(', ')}). ` +
      `${r.dryRun ? `Jeśli zapis musi mówić, kogo dotyczy (np. dokumentacja medyczna), nie wykonuj tego planu i dopisz: tables: { ${cleared.table}: { keep: [{ column: ${first ?? cleared.columns[0] ?? ''}, reason: 'dlaczego' }] } }` : 'Zapisz w sprawie, dlaczego to dopuszczalne'}.\n`,
  );
}

function printDelete(r: DeleteResult, io: Io): void {
  // nobody has this key: that comes first, and a plan of rows that are none would only hide it
  if (r.subjectFound === false) {
    io.stdout(`${r.peopleHidden ? PEOPLE_HIDDEN_PL : NOBODY_PL}\n`);
    return;
  }
  io.stdout(
    `${r.mode === 'delete' ? 'Plan usunięcia' : 'Plan czyszczenia danych'} (klucza osoby nie pokazuję):\n`,
  );
  printHidden(
    [
      ...(r.uncovered ?? []).filter((u) => u.rowsHidden),
      ...(r.sideEffects ?? []).filter((f) => f.cause === 'row_security'),
    ].map((x) => x.table),
    io,
  );
  const person = r.personGoes ? (r.dryRun ? 'goes' : 'gone') : undefined;
  const w = r.steps.reduce((w, s) => Math.max(w, s.table.length), 5);
  for (const s of r.steps) {
    const reason =
      s.reason === undefined
        ? ''
        : GUESSED_REASON.test(s.reason)
          ? `  (powód zgadnięty z nazwy tabeli, wpisz prawdziwy: tables.${s.table}.retain.reason)`
          : `  (${reasonPl(s.reason)})`;
    const line = `  ${pad(ACTION[s.action], 10)} ${pad(s.table, w)}  ${stepRowsPl(s, fileRules?.subject)}${reason}`;
    io.stdout(`${line.trimEnd()}\n`);
    // A name stays on the invoice: said here, not only in the list ten lines below.
    const stays = (r.staying ?? []).filter((c) => c.table === s.table).map((c) => c.column);
    if (s.action === 'retain' && s.rows > 0 && stays.length > 0)
      io.stdout(
        `  ${pad('', 10)} ${pad('', w)}  zostaje w ${s.rows === 1 ? 'nim' : 'nich'}: ${stays.join(', ')}\n`,
      );
  }
  for (const s of r.skipped)
    io.stdout(`  pominięto  ${s.table}.${s.column}: ${reasonPl(s.reason)}\n`);
  const unseen = (r.refusals ?? []).filter((f) => f.cause === 'unseen_function');
  if (unseen.length > 0)
    io.stdout(
      `  ODMOWA     ${unseen.map((f) => f.function ?? f.table).join(', ')}: ${REFUSED.unseen_function ?? ''}\n`,
    );
  for (const f of r.refusals ?? [])
    if (f.cause !== 'unseen_function')
      io.stdout(
        `  ODMOWA     ${f.table}: ${REFUSED[f.cause] ?? 'baza skasowałaby tu wiersze poza planem'}${f.rows === null ? '' : ` (${rowsPl(f.rows)})`}${f.unread?.length ? ', a tej tabeli ta rola nie może czytać, więc nie wiadomo, ile i czyje. Uruchom polecenie rolą, która może ją czytać, albo zmień ten klucz obcy w bazie tak, żeby nie kasował wierszy' : ''}\n`,
      );
  printBlind(r.uncovered, io);
  for (const u of (r.uncovered ?? []).filter((x) => x.grant === undefined && !besideSqlite(x)))
    io.stdout(
      `  bez zmian  ${u.table}${u.columns?.length ? ` (${u.columns.join(', ')})` : ''}: ${untouchedPl(u, person)}${u.parent !== undefined ? ` ${u.parent}` : ''}\n${NO_LINK.has(u.reason) ? ruleWithoutLinkPl(u.table, u.columns) : ''}`,
    );
  printAside(r, io);
  printLosesPerson(r, io);
  printMaybeHers(r.uncovered, io);
  if (r.unrelated?.length)
    io.stdout(`  uznane za niezwiązane z tymi osobami: ${r.unrelated.join(', ')}\n`);
  for (const t of r.statements ?? [])
    io.stdout(
      `    ${t.table}${t.column !== undefined ? `.${t.column}` : ''}: ${t.reason} (${t.on ?? 'bez daty'}, ${t.by ?? 'nie zapisano, kto'}). Przestaje obowiązywać, gdy zmienią się kolumny.\n`,
    );
  for (const f of r.sideEffects ?? [])
    io.stdout(
      `  sprawdź    ${f.trigger === undefined ? f.table : `${f.table}.${f.trigger}`}${f.cause === 'no_rights' && f.columns?.length ? ` (${f.columns.join(', ')})` : ''}: ${CHECK[f.cause] ?? f.cause}${f.writes?.length ? `. W jego treści są zapisy do: ${f.writes.join(', ')}` : ''}\n` +
        (f.unread?.length ? `             ${unreadPl(f.unread, false, person)}.\n` : '') +
        (f.guessed ?? [])
          .map((g) => {
            const t = g.slice(0, g.lastIndexOf('.'));
            const c = g.slice(g.lastIndexOf('.') + 1);
            return `             wiersze, które ich potrzebują, mają w kolumnie ${g} numer innego klienta, więc są jego. Jeśli ta kolumna nigdy nie wskazuje klienta (np. to numer pracownika), zapisz to w konfiguracji: tables: { ${t}: { notPerson: [{ column: ${c}, reason: 'dlaczego' }] } }\n`;
          })
          .join(''),
    );
  printNotes(r.notes, io);
  if (r.elsewhere?.length)
    io.stdout(
      `Ta osoba ma identyfikator w innym systemie: ${r.elsewhere.join(', ')}. Żaden łącznik z konfiguracji go nie używa, więc usuń tam dane ręcznie. Po usunięciu nikt już nie pozna tego identyfikatora.\n`,
    );
  for (const u of r.unlinked ?? [])
    io.stdout(`${unlinkedPl(u, r.steps, r.dryRun, fileRules?.subject)}\n`);
  const looked = searchTime(r.searchedAt)?.time;
  for (const p of r.notFound ?? [])
    io.stdout(
      `${p.table} (${p.columns.join(', ')}): ${looked === undefined ? 'sprawdzono' : `sprawdzono o ${looked}`}, nie ma tu tej osoby.\n`,
    );
  for (const p of r.judged ?? [])
    io.stdout(
      p.theirs
        ? `${p.table} (${p.columns.join(', ')}): ${rowsStayPl(p.rows)} z danymi tej osoby, bo to wiersze innych osób. Tak postanowił człowiek.\n`
        : p.through === undefined
          ? `${p.table} (${p.columns.join(', ')}): ${rowsStayPl(p.rows)}, bo człowiek ocenił, że to nie dane tej osoby.\n`
          : `${p.table} (${p.columns.join(', ')}): ${rowsStayPl(p.rows)}, choć wskazują wiersze tej osoby w tabeli ${p.through}. Tak postanowiono w konfiguracji (keepRows).\n`,
    );
  printTrusted(r, io);
  printOwnCode(r, io);
  io.stdout(`${SEARCHED_PL}\n`);
  printLooked(r, io);
  printQuestions(r, io);
  printStaying(
    'Co zostaje w bazie w tabelach tej osoby (bez kluczy i pól technicznych):',
    r.staying,
    io,
  );
  const others = (r.alsoOthers ?? []).reduce((n, a) => n + a.rows, 0);
  if (r.alsoOthers?.length)
    io.stdout(
      `UWAGA: ${rowsPl(others)} z ${r.dryRun ? 'usuwanych' : 'usuniętych'} ${concernPl(others)} też innych osób: ${r.alsoOthers.map((a) => `${a.table} ${a.rows}`).join(', ')}.\n`,
    );
  io.stdout(`${notLookedPl(r)}\n`);
  io.stdout(
    `${r.dryRun ? dryRunNote(r) : `Gotowe: w jednej transakcji zmieniono ${rowsPl(r.totalRows)}.`}\n`,
  );
}

/** `stripe.customerId=cus_123` -> `{ stripe: { customerId: 'cus_123' } }`. Values are never printed. */
function parseSaasIdentities(
  flags: Pick<EngineFlags, 'saasIdentity' | 'saasIdentityEnv'>,
  env: Io['env'],
): Record<string, SubjectIdentity> {
  const out: Record<string, SubjectIdentity> = {};
  const add = (v: string, usage: string, resolveValue: (raw: string) => string): void => {
    const m = /^([a-z][a-z0-9_-]*)\.([A-Za-z][A-Za-z0-9]*)=(.+)$/.exec(v);
    if (!m?.[1] || !m[2] || m[3] === undefined) throw new StonekeepError('CONFIG', usage);
    if (out[m[1]]?.[m[2]] !== undefined) {
      throw new StonekeepError('CONFIG', `Identyfikator ${m[1]}.${m[2]} podano dwa razy.`);
    }
    out[m[1]] = { ...out[m[1]], [m[2]]: resolveValue(m[3]) };
  };
  for (const v of flags.saasIdentity ?? []) {
    add(
      v,
      '--saas-identity ma postać <usługa>.<pole>=<wartość>, np. stripe.customerId=cus_123',
      (raw) => raw,
    );
  }
  for (const v of flags.saasIdentityEnv ?? []) {
    const usage =
      '--saas-identity-env ma postać <usługa>.<pole>=<ZMIENNA>, np. stripe.customerId=STRIPE_ID';
    add(v, usage, (name) => {
      // The message never repeats `name`: somebody may have typed the value itself.
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new StonekeepError('CONFIG', usage);
      const value = env[name];
      if (value === undefined || value === '') {
        throw new StonekeepError(
          'CONFIG',
          'Zmienna środowiskowa podana w --saas-identity-env nie jest ustawiona.',
        );
      }
      return value;
    });
  }
  return out;
}

/** Exported for its test: no stand-in of a service keeps a record that it says is gone. */
/** "2" alone beside the word "contact" reads like the number of a contact. */
const recordsPl = (n: number): string => {
  const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
  return `${n} ${n === 1 ? 'wpis' : few ? 'wpisy' : 'wpisów'}`;
};
/** Why a record was taken for hers. The person who approves the plan reads this. */
const BASIS_PL: Readonly<Record<PickedRecords['basis'], string>> = {
  linked: 'numer zapisany w bazie sklepu',
  named: 'wskazany w tej sprawie',
  named_differs:
    'wskazany w tej sprawie numerem, choć nazywa się inaczej niż ta osoba w bazie sklepu. Sprawdź, czy to na pewno ona',
  name: 'wpis z tym adresem, to samo imię i nazwisko, ten sam telefon',
  name_only:
    'wpis z tym adresem, to samo imię i nazwisko. Telefonu nie porównano, więc może to być ktoś o tym samym imieniu i nazwisku',
};
const FATE_PL = { delete: 'usunięcia', anonymize: 'wyczyszczenia' } as const;

/** The outside services of a report, without the database, the ledger and those that were left out. */
const servicesOf = (r: DeletionReport): Service[] =>
  r.connectors
    .filter(
      (c) =>
        c.connector !== 'postgres' &&
        c.type !== 'ledger' &&
        c.coverage?.some((x) => x.cause === 'left_out') !== true,
    )
    .map((c) => ({ name: c.connector, type: c.type, environment: c.environment }));

export function printDeletionReport(
  r: DeletionReport,
  io: Io,
  /** Answers of the dialog that are kept nowhere: a command that the report advises repeats them. */
  said: readonly PlaceAnswer[] = [],
  /** `--require-closable`: the command ends with code 4 while the request is open. */
  strict = false,
): void {
  const first = succeededPl(r, r.request, strict);
  const where = targetPl(r.target);
  const label = r.stopped
    ? 'ZATRZYMANO'
    : { completed: 'ZAKOŃCZONO', partial: 'CZĘŚCIOWY BŁĄD', failed: 'BŁĄD' }[r.status];
  io.stdout(
    `${label}  ${MODE_PL[r.mode]}, ${systemsPl(r.connectors.length)} (${r.durationMs} ms)${r.dryRun ? ', próba' : ''}\n${first === undefined ? '' : `${first}\n`}${where === undefined ? '' : `${where}\n`}${servicesPl(servicesOf(r), r.dryRun)}\n`,
  );
  for (const c of r.connectors) {
    const server = systemPl(c.connector, r.connectors);
    // The service said yes, and the record can still be read there. That is not "done".
    const left = c.coverage?.some((x) => x.cause === 'still_there') === true;
    io.stdout(
      `[${server}] ${left ? 'NIE USUNIĘTO, wpis nadal jest u dostawcy' : CONNECTOR_PL[c.status]} (${c.durationMs} ms)\n`,
    );
    if (c.database) printDelete(c.database, io);
    for (const s of c.steps ?? [])
      io.stdout(
        `  ${pad(s.action, 9)}  ${pad(s.resource, 15)}  ${s.countKnown === false ? 'nie policzono' : recordsPl(s.count)}\n`,
      );
    for (const p of c.records ?? [])
      io.stdout(`  dlaczego   ${recordsPl(p.count)} do ${FATE_PL[p.does]}: ${BASIS_PL[p.basis]}\n`);
    for (const k of c.retained ?? [])
      io.stdout(
        `  retain     ${pad(k.resource, 15)}  ${k.countKnown === false ? 'nie policzono' : recordsPl(k.count)}  (${k.reason})\n`,
      );
    if (c.note !== undefined) io.stdout(`  informacja: ${c.note}\n`);
    // A stop has its reason in Polish at the end; the sentence of the engine is for the JSON.
    if (c.error) {
      const said = problemPl(c.error.message);
      io.stdout(
        `  błąd: ${r.stopped && said === c.error.message ? 'zatrzymano, powód jest niżej przy słowie „Zatrzymano”' : said}\n`,
      );
    }
    const rights = c.error ? noTableRightPl(c.error.message, r.dryRun) : undefined;
    if (rights !== undefined) io.stdout(`  wskazówka: ${rights}\n`);
    io.stdout('\n');
  }
  // Why a run stopped is said in Polish at the end (`Zatrzymano:`).
  if (!r.stopped) for (const h of r.hints) io.stdout(`wskazówka: ${h}\n`);
  // The plan of the database ends with the same line already.
  if (r.dryRun && !r.stopped && !r.connectors.some((c) => c.database))
    io.stdout(`${DRY_RUN_NOTE}\n`);
  printRequestStatus(r, io, placeArgs(said));
}

const TECHNICAL_PL: Readonly<Record<DeletionReport['status'], string>> = {
  completed: 'przebieg zakończony bez błędów technicznych',
  partial: 'część systemów zakończyła się błędem',
  failed: 'przebieg zakończony niepowodzeniem',
};

/** Operator summary in Polish: the technical status is not the answer to "can we close the request". */
function printRequestStatus(r: DeletionReport, io: Io, places = ''): void {
  // a dry run is where the questions are: it must not send the reader to itself
  const why =
    r.stopped !== undefined && r.dryRun
      ? r.stopped.messagePl.replace(
          'Pytania i gotowe odpowiedzi do konfiguracji pokazuje próba bez --apply.',
          'Pytania i gotowe odpowiedzi do konfiguracji są wypisane wyżej; w terminalu program zada je po kolei.',
        )
      : r.stopped?.messagePl;
  if (r.stopped) io.stdout(`\nZatrzymano: ${why ?? ''}\n`);
  else io.stdout(`\nStan techniczny: ${TECHNICAL_PL[r.status]}\n`);
  const asked = r.stopped?.reason === 'decision_needed';
  printRequestAssessment(r.request, io, r.id, places, r.connectors, asked, {
    dryRun: r.dryRun,
    nobody: r.stopped?.reason === 'subject_not_found',
  });
  for (const line of [searchedAtPl(r), copiesPl(r)]) if (line !== undefined) io.stdout(`${line}\n`);
  if (!r.dryRun && r.request.nextActions.some((a) => a.code === 'do_manual_step'))
    io.stdout(
      'Instrukcje kroków ręcznych, kto je robi i do kiedy: stonekeep request-status <raport z -o>\n',
    );
}

/**
 * Step shown when the ledger file does not exist yet. A dry run must not create it, so nothing was
 * looked at: the count is unknown, not zero.
 */
async function ledgerNotCreatedStep(secret: string): Promise<PostErasureStep> {
  // The code of the plan covers the person through this secret. The real run creates the ledger and
  // has to come to the same code.
  const { ConsentLedger } = await import('@stonekeep/core/consent');
  return {
    name: 'consent-ledger',
    type: 'ledger',
    finishCode: (subject, context) => {
      const memory = ConsentLedger.open(':memory:', { secret });
      try {
        return memory.finishCode(subject, context);
      } finally {
        memory.close();
      }
    },
    run: () =>
      Promise.resolve({
        status: 'succeeded',
        steps: [],
        retained: [],
        note: 'plik rejestru zgód jeszcze nie istnieje; próba go nie tworzy',
        coverage: [{ resource: 'consent_entry', state: 'planned', reason: 'dry_run', count: null }],
      }),
  };
}

/** What the copy will hold and what it will not. Shown before there is a file. */
function printExportPlan(r: ExportResult, io: Io): void {
  io.stdout('Plan kopii (klucza osoby nie pokazuję):\n');
  printHidden(
    (r.uncovered ?? []).filter((u) => u.rowsHidden).map((u) => u.table),
    io,
  );
  const w = r.tables.reduce((w, t) => Math.max(w, t.table.length), 5);
  for (const t of r.tables) io.stdout(`  ${pad(t.table, w)}  ${rowsPl(t.rows)}\n`);
  printNotes(r.notes, io);
  printBlind(r.uncovered, io);
  printAside(r, io);
  for (const u of (r.uncovered ?? []).filter((x) => x.grant === undefined && !besideSqlite(x)))
    io.stdout(
      `  ${u.table}: ${
        u.reason === 'shared_rows'
          ? u.settled
            ? `${rowsPl(u.rows ?? 0)} innych osób, nie ma ich w kopii`
            : `${rowsPl(u.rows ?? 0)} może być też czyjeś${u.columns?.length ? ` (${u.columns.join(', ')})` : ''}, więc nie ma ich w kopii. Oceń je ręcznie`
          : u.reason === 'only_named'
            ? `${onlyNamedPl(u).slice(u.table.length + 2)} Nie ma ${u.rows === 1 ? 'go' : 'ich'} w kopii, bo nikt nie powiedział, czyj${u.rows === 1 ? ' jest' : 'e są'}`
            : u.reason === 'undeclared_link'
              ? `do sprawdzenia: ${rowsPl(u.rows ?? 0)}, bo ${(u.columns ?? []).join(', ')} wskazuje wiersze tej osoby w tabeli ${u.parent ?? ''}, a baza nie ma tu klucza obcego; nie ma ich w kopii`
              : u.reason === 'other_schema' && u.rows !== undefined
                ? `${untouchedPl(u)}; nie ma ich w kopii`
                : u.theirs
                  ? `${untouchedPl(u)}; nie ma ich w kopii`
                  : u.reason === 'looks_linked' && u.rows !== undefined && !u.kinds?.length
                    ? `do sprawdzenia: ${rowsPl(u.rows)}, bo nie wiadomo, czy to jej dane (${(u.columns ?? []).join(', ')}); nie ma ich w kopii`
                    : u.reason === 'not_readable'
                      ? `${untouchedPl(u)}${u.columns?.length ? `: ${u.columns.join(', ')}` : ''}`
                      : u.reason === 'inherited' || u.reason === 'not_searched'
                        ? untouchedPl(u)
                        : u.kinds?.length
                          ? `może zawierać dane tej osoby (${(u.columns ?? []).join(', ')}).${kindsPl(u, true)} Nie ma jej w kopii`
                          : `może zawierać dane tej osoby, ale ${u.reason === 'excluded' ? 'jest wyłączona w konfiguracji' : 'nie ma powiązania z osobą'}; nie ma jej w kopii`
      }\n`,
    );
  printMaybeHers(r.uncovered, io, true);
  if (r.alsoOthers?.length)
    io.stdout(
      `UWAGA: w kopii są też wiersze, które wskazują inne osoby: ${r.alsoOthers.map((a) => `${a.table}: ${rowsPl(a.rows)} (${a.columns.join(', ')})`).join('; ')}. Przejrzyj je, zanim wydasz kopię.\n`,
    );
  for (const l of r.leftOut ?? [])
    io.stdout(
      `Pominięte decyzją administratora: ${l.table}, ${rowsPl(l.rows)}${l.columns.length > 0 ? ` (${l.columns.join(', ')})` : ''}. Powiedz tej osobie, że część danych pominięto.\n`,
    );
  for (const p of r.judged ?? [])
    io.stdout(
      `${p.table} (${p.columns.join(', ')}): ${rowsPl(p.rows)} poza kopią, bo ${p.theirs ? 'to wiersze innych osób, choć są w nich dane tej osoby. Tak postanowił człowiek.' : p.through === undefined ? 'człowiek ocenił, że to nie dane tej osoby.' : 'konfiguracja mówi (keepRows), że to nie dane tej osoby.'}\n`,
    );
  printOwnCode(r, io);
  io.stdout(`${SEARCHED_PL}\n`);
  printLooked(r, io);
  if (!r.complete)
    io.stdout(
      'Kopia nie jest pełna: ktoś musi sprawdzić miejsca wymienione wyżej. Archiwum to zapisze, a kod wyjścia to 4.\n',
    );
  printDatabases(r.databases, io);
}

function printExportFile(r: ExportResult, io: Io): void {
  const shown = r.file === undefined ? '' : relative(io.cwd, r.file) || r.file;
  io.stdout(`Zapisano ${shown} (${r.bytes ?? 0} B, sha256 ${r.sha256 ?? ''})\n`);
  io.stdout(
    'Archiwum zawiera dane osobowe tej osoby: przekaż je bezpiecznie i usuń kopie z tego komputera.\n',
  );
}

const COPY_PL: Readonly<Record<ProviderCopyResult['state'], string>> = {
  copied: 'w kopii',
  // Never "this person has no data there": a search by one identifier cannot prove that.
  nothing_found:
    'nie znaleziono wpisu tej osoby po podanym identyfikatorze. To nie dowód, że usługa nie ma jej danych: wpis zapisany inaczej mógł zostać, sprawdź w panelu usługi',
  several_records:
    'pasuje kilka wpisów i nie wiadomo, czyje są, więc nic nie trafiło do kopii. Podaj numer właściwego (--saas-identity-env)',
  shared_identifier:
    'ten sam identyfikator ma w bazie też inna osoba, więc nie pytano dostawcy. Sprawdź ręcznie',
  missing_identifier: 'nie ma identyfikatora tej osoby, więc nie pytano dostawcy',
  by_hand: 'łącznik nie umie zrobić kopii. Pobierz dane z panelu dostawcy albo poproś go o nie',
  failed: 'BŁĄD, danych nie ma w kopii',
};

/** One line about the copy from one service. The real reason, not a general one. */
export function copyStatePl(c: Pick<ProviderCopyResult, 'state' | 'undecided'>): string {
  // One record under her address with another name is not "several records".
  if (c.state === 'several_records' && c.undecided === 1)
    return (
      'jest jeden wpis z tym identyfikatorem, ale jego imię i nazwisko nie zgadzają się z osobą z wniosku albo nie da się ich porównać, ' +
      'więc nie wiadomo, czy to ona, i nic nie trafiło do kopii. Jeśli to jej wpis, podaj jego numer (--saas-identity-env)'
    );
  return COPY_PL[c.state];
}

function printProviderCopies(
  copies: readonly ProviderCopyResult[],
  complete: boolean,
  io: Io,
): void {
  io.stdout('Dane u dostawców:\n');
  for (const c of copies) {
    const counts = new Map<string, number>();
    for (const r of c.records) counts.set(r.resource, (counts.get(r.resource) ?? 0) + 1);
    const list = [...counts].map(([k, n]) => `${k}: ${n}`).join(', ');
    io.stdout(
      `  ${c.connector}: ${copyStatePl(c)}${list === '' ? '' : ` (${list})`}${c.error ? ` (${problemPl(c.error.message)})` : ''}\n`,
    );
    for (const m of c.missingPl) io.stdout(`    poza kopią: ${m}\n`);
  }
  if (!complete)
    io.stdout(
      'Kopia danych z usług nie jest pełna: uzupełnij ręcznie to, co wymieniono wyżej. Kod wyjścia to 4.\n',
    );
}

function printMask(r: MaskResult, io: Io): void {
  const w = r.tables.reduce((w, t) => Math.max(w, t.table.length), 5);
  for (const t of r.tables) {
    const masked = t.masked.map((m) => `${m.column}=${m.strategy}`).join(', ');
    io.stdout(
      `  ${pad(t.table, w)}  ${pad(rowsPl(t.rows), 12)}  ${masked ? `maskuj ${masked}` : 'bez zmian'}\n`,
    );
  }
  const unsure = r.tables.flatMap((t) =>
    t.masked.filter((m) => m.question !== undefined).map((m) => `${t.table}.${m.column}`),
  );
  if (unsure.length > 0)
    io.stdout(
      `Nie mamy pewności, ${r.dryRun ? 'zostaną zamaskowane' : 'zamaskowano'}: ${unsure.join(', ')}\n` +
        (r.dryRun
          ? `Jeśli któraś ma zostać bez zmian: mask: { columns: { ${unsure[0] ?? ''}: keep } }\n`
          : ''),
    );
  printStaying(
    r.dryRun
      ? 'Trafi do kopii z prawdziwymi wartościami (bez kluczy i pól technicznych):'
      : 'Skopiowano z prawdziwymi wartościami (bez kluczy i pól technicznych):',
    r.unmasked,
    io,
  );
  if (r.skippedTables.length > 0) io.stdout(`Nie skopiowano: ${r.skippedTables.join(', ')}\n`);
  io.stdout(
    `${r.dryRun ? DRY_RUN_NOTE : `Gotowe: skopiowano ${rowsPl(r.totalRows)} do bazy docelowej, dane osobowe zamaskowane.`}\n`,
  );
}

/** `stonekeep breach --tables a,b`: impact of a breach plus a draft Art. 33 notification. */
/** Zone for times typed without an offset and for times in reports. */
const REPORT_TIME_ZONE = 'Europe/Warsaw';

/** The awareness time, or null: the legally important moment is never filled in for the user. */
function awarenessFrom(flags: EngineFlags, io: Io): Date | null {
  if (flags.discovered !== undefined) {
    if (flags.aware !== undefined) {
      throw new StonekeepError('CONFIG', 'Podaj tylko --aware. --discovered to jego dawna nazwa.');
    }
    io.stderr(
      'uwaga: --discovered to dawna nazwa --aware. Podaj chwilę, w której administrator stwierdził naruszenie, a nie chwilę alarmu.\n',
    );
  }
  const value = flags.aware ?? flags.discovered;
  if (value === undefined) {
    io.stderr(
      'uwaga: bez --aware nie policzono 72 godzin. Jeśli naruszenie już stwierdzono, ten czas biegnie.\n',
    );
    return null;
  }
  const option = flags.aware === undefined ? '--discovered' : '--aware';
  return new Date(resolveInstant(value, REPORT_TIME_ZONE, option));
}

async function runBreach(
  connector: PostgresConnector,
  connectorPath: string,
  flags: EngineFlags,
  io: Io,
): Promise<number> {
  const tables = (flags.tables ?? [])
    .flatMap((t) => t.split(','))
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tables.length === 0) {
    throw new StonekeepError(
      'CONFIG',
      'Podaj tabele, których dotyczy naruszenie: --tables <tabela,tabela,...>',
    );
  }
  const lang = flags.lang ?? loadConfig(dirname(connectorPath)).language ?? 'pl';
  if (lang !== 'en' && lang !== 'pl') {
    throw new StonekeepError('CONFIG', `nieznany --lang „${lang}” (dozwolone: pl, en)`);
  }
  const awareAt = awarenessFrom(flags, io);

  // Counting needs no awareness time; it is added here, or stays null when not given.
  const impact = withBreachAwareness(await connector.assessBreach(tables), awareAt);

  // DPO and controller contact for the draft, from the ROPA file when there is one.
  const ropaPath =
    flags.ropa !== undefined
      ? resolve(io.cwd, flags.ropa)
      : join(dirname(connectorPath), ROPA_FILENAME);
  const ropa =
    flags.ropa !== undefined || existsSync(ropaPath) ? readRopaFile(ropaPath) : undefined;

  const output = flags.json
    ? `${JSON.stringify(impact, null, 2)}\n`
    : renderBreachMarkdown(impact, {
        language: lang,
        timeZone: REPORT_TIME_ZONE,
        ...(ropa?.dpo ? { dpo: ropa.dpo } : {}),
        ...(ropa ? { controller: ropa.controller } : {}),
      });
  if (flags.out !== undefined) {
    const file = resolve(io.cwd, flags.out);
    writeFileSync(file, output);
    const unclassified = impact.tables.filter((t) => t.columns.length === 0).length;
    if (unclassified > 0) {
      io.stderr(
        lang === 'pl'
          ? `uwaga: tabele, w których nie rozpoznano danych osobowych: ${unclassified}. Sprawdź je, bo osób może być więcej.\n`
          : `warning: no personal data columns detected in ${plural(unclassified, 'table')}; check by hand, the number of people may be too low\n`,
      );
    }
    const people =
      impact.subjects.min === impact.subjects.max
        ? String(impact.subjects.min)
        : `${impact.subjects.min}-${impact.subjects.max}`;
    const shown = relative(io.cwd, file) || file;
    const end =
      impact.notifyBy === null ? undefined : describeInstant(impact.notifyBy, REPORT_TIME_ZONE);
    io.stdout(
      lang === 'pl'
        ? `Zapisano ${shown}: ${rowsPl(impact.records)}, osoby: ${people}, ryzyko (wskazówka): ${impact.risk}. ${
            end === undefined
              ? 'Nie policzono 72 godzin (brak --aware).'
              : `Jeśli zgłoszenie jest potrzebne, 72 godziny kończą się ${end}.`
          }\n`
        : `Wrote ${shown}: ${plural(impact.records, 'record')}, ${people} data subjects, risk signal ${impact.risk}. ${
            end === undefined
              ? 'The 72 hours were not calculated (no --aware).'
              : `If notification is required, 72 hours end at ${end}.`
          }\n`,
    );
  } else {
    io.stdout(output);
  }
  return 0;
}

const YES = /^(?:t|tak|y|yes)$/i;

/** `--plan`: the code of a dry run, or the file its `-o` wrote. */
function planFrom(value: string, io: Io): unknown {
  const file = resolve(io.cwd, value);
  // `-o plan-1.json` is a file of the dry run, whatever its name begins with
  if (/^plan\d*-/.test(value) && !existsSync(file)) return value;
  let plan: unknown;
  try {
    plan = (JSON.parse(readFileSync(file, 'utf8')) as { plan?: unknown } | null)?.plan;
  } catch {
    // said below
  }
  if (plan === undefined)
    throw new StonekeepError(
      'CONFIG',
      `--plan wymaga kodu, który wypisała próba (plan1-…), albo pliku, który zapisała z -o. Niczego nie zmieniono.`,
    );
  return plan;
}

function retentionFrom(
  rulesPath: string | undefined,
  flags: EngineFlags,
  io: Io,
): DeletionOptions['retention'] {
  if (rulesPath === undefined) {
    if (flags.retentionFacts !== undefined)
      throw new StonekeepError(
        'CONFIG',
        '--retention-facts wymaga reguł: dopisz „retention: { rules: <plik> }” w konfiguracji łącznika.',
      );
    return undefined;
  }
  const read = (path: string, what: string): string => {
    if (!existsSync(path)) throw new StonekeepError('CONFIG', `Nie ma pliku: ${what}, ${path}`);
    return readFileSync(path, 'utf8');
  };
  const rules = parseRetentionPolicy(read(rulesPath, 'reguły przechowywania'));
  if (!rules.ok)
    throw new StonekeepError(
      'CONFIG',
      `Reguły przechowywania mają błędy, więc niczego nie zmieniono:\n${rules.issues.map((x) => `  - ${describePolicyIssuePl(x)}`).join('\n')}`,
    );
  return {
    policy: rules.policy,
    ...(flags.retentionFacts !== undefined
      ? {
          facts: parseRetentionFacts(read(resolve(io.cwd, flags.retentionFacts), 'Retention facts'))
            .records,
        }
      : {}),
  };
}

const ACCOUNT_PL: Readonly<Record<ShownAccount['state'], string>> = {
  accepted: 'zaakceptowane wcześniej',
  not_accepted: 'JESZCZE NIE zaakceptowane',
  changed: 'INNE niż zaakceptowane',
  unreadable: 'dostawca nie podał konta tego klucza',
  not_supported: 'ten łącznik nie umie zapytać o konto',
};

/** The name may be a person's, so it is shown on a terminal only and not in the log of a CI job. */
function printAccounts(accounts: readonly ShownAccount[], io: Io): void {
  if (accounts.length === 0) return;
  io.stdout('Konta u dostawców:\n');
  for (const a of accounts) {
    const name = a.name !== undefined && io.ask ? `"${printable(a.name)}" ` : '';
    const id = a.id === undefined ? '' : `${printable(a.id)} `;
    io.stdout(`  ${a.connector}: ${name}${id}(${ACCOUNT_PL[a.state]})\n`);
  }
  const fresh = accounts.filter((a) => a.state === 'not_accepted' && a.id !== undefined);
  if (fresh.length > 0)
    io.stdout(
      `Czy to Twoje konta? Porównaj je z panelem dostawcy i zaakceptuj raz: ${fresh
        .map((a) => `--accept-account ${a.connector}=${a.id ?? ''}`)
        .join(' ')}\n`,
    );
}

/** What a person can do with the plan: in the trial version nothing, and it says so. */
export function nextAfterPlan(
  plan: { code: string; expiresAt: string },
  pilot: boolean = PILOT,
  /** Answers of the dialog that are kept nowhere: the plan counts on them, so the line repeats them. */
  said: readonly PlaceAnswer[] = [],
  /** Services this plan changes as well. */
  services: readonly string[] = [],
  onlyDatabase = false,
): string {
  const places = `${placeArgs(said)}${onlyDatabase ? ' --only-database' : ''}`;
  return pilot
    ? '\nTu kończy się wersja pilotażowa: pokazuje plan i niczego nie usuwa. Pełna wersja zapyta o zgodę, wykona dokładnie ten plan i zapisze dowód.\n'
    : (said.length > 0
        ? `\nOdpowiedzi o wierszach, których z tą osobą nie łączy żaden klucz (${said.length}), dotyczą tylko tej sprawy. Nie ma ich w konfiguracji, więc następne polecenie musi je powtórzyć:${places}\n`
        : '') +
        `\nKod tego planu, ważny do ${plan.expiresAt}:\n  ${plan.code}\n` +
        `Aby wykonać dokładnie ten plan, powtórz polecenie z: --apply --plan ${plan.code}${places}\n` +
        `Program zapyta o nazwę bazy. W skrypcie dodaj ją sam: --database <nazwa>${services.length > 0 ? `, a zgodę na zmiany w usługach tak: --services ${services.join(',')}` : ''}.\n`;
}

function printPlanCode(
  report: DeletionReport,
  io: Io,
  said: readonly PlaceAnswer[],
  services: readonly string[],
  onlyDatabase: boolean,
): void {
  const { plan } = report;
  if (!plan || !report.dryRun || report.stopped) return;
  io.stdout(
    nextAfterPlan(plan, PILOT, said, services, onlyDatabase) +
      (plan.coversPerson
        ? ''
        : 'Uwaga: kod nie obejmuje osoby, bo połączenie z bazą nie ma hasła i nie ma rejestru zgód. Sprawdź klucz sam.\n'),
  );
}

interface Questions {
  decisions: readonly Question[];
  uncovered: readonly UncoveredTable[];
  layout: Readonly<Record<string, readonly string[]>>;
  /** No answer would make this database fit for a deletion, so nothing is asked. */
  unsupported?: boolean;
}
/** What was already asked in this command, and answers that count for this request only. */
interface Talk {
  asked: Set<string>;
  places: PlaceAnswer[];
  /** How many of `places` came with the command; the rest were said in the dialog. */
  given: number;
  unsure: string[];
  /** The config that answers were written into, and the copy of what it was before this command. */
  saved?: { file: string; copy: string };
}
const savedPl = ({ saved }: Talk): string | undefined =>
  saved &&
  `Zapisano tylko odpowiedzi w ${saved.file}; plik sprzed tego polecenia to ${saved.copy}.`;

/** The word of `--place` for an answer. */
function placeWord(a: PlaceAnswer): string {
  return a.answer === 'leave'
    ? 'leave'
    : `${a.side ? 'side-' : ''}${a.shared ? 'shared-' : ''}${a.answer === 'hers' ? 'hers' : 'not-hers'}${a.from === undefined ? '' : `:${a.from}`}`;
}
/** The answers as a person types them: ` --place "t.c=hers"` for each. */
function placeArgs(said: readonly PlaceAnswer[]): string {
  return said.map((a) => ` --place "${a.table}.${a.column}=${placeWord(a)}"`).join('');
}

/** `newsletter.email=hers` */
function placesFrom(values: readonly string[] | undefined): PlaceAnswer[] {
  return (values ?? []).map((v) => {
    const m =
      /^([^.=]+)\.([^.=]+)=(hers|not-hers|shared-not-hers|leave|side-hers|side-not-hers)(?::([^.=:]+))?$/.exec(
        v,
      );
    if (!m?.[1] || !m[2] || (m[4] !== undefined && !m[3]?.startsWith('side-')))
      throw new StonekeepError(
        'CONFIG',
        '--place ma postać <tabela>.<kolumna>=hers, =not-hers, =side-hers, =side-not-hers, =shared-not-hers albo =leave, tak jak wypisuje ją próba. Po side-hers i side-not-hers może stać :<kolumna tej osoby>.',
      );
    const said = m[3] ?? '';
    const answer = said === 'leave' ? said : said.endsWith('not-hers') ? 'not_hers' : 'hers';
    return {
      table: m[1],
      column: m[2],
      answer,
      ...(said.startsWith('shared-') ? { shared: true as const } : {}),
      ...(said.startsWith('side-') ? { side: true as const } : {}),
      ...(m[4] === undefined ? {} : { from: m[4] }),
    };
  });
}

/**
 * Ask a person in the terminal what only a person can decide, and keep the answers in the config.
 * True when something was written: then the plan has to be made again. Elsewhere the questions are
 * printed with the lines to paste.
 */
async function settleDecisions(
  ctx: EngineContext,
  connectorPath: string,
  questions: Questions,
  talk: Talk,
  flags: EngineFlags,
  io: Io,
  /** The questions are about a copy: nothing is deleted. */
  forCopy = false,
): Promise<boolean> {
  const { asked } = talk;
  const columnsOf = (table: string): readonly string[] => questions.layout[table] ?? [];
  const { subject } = ctx.connector.config;
  if (flags.json || questions.unsupported) return false;
  const { ask } = io;
  if (!ask) {
    printDecisions(questions.decisions, questions.uncovered, subject, io, columnsOf, forCopy);
    return false;
  }
  // One answer may raise the next question about the same table, so the kind counts too.
  const name = (x: Question | UncoveredTable): string =>
    JSON.stringify([
      x.table,
      'kind' in x ? x.kind : 'place',
      ...('column' in x ? [x.column] : []),
      ...('reason' in x && x.reason === 'undeclared_link' ? [x.columns, x.parent] : []),
      ...('reason' in x && x.reason === 'only_named' ? ['named'] : []),
      ...('theirs' in x ? ['theirs'] : []),
    ]);
  const fresh = <T extends Question | UncoveredTable>(list: readonly T[]): T[] =>
    list.filter((x) => !asked.has(name(x)));
  const answers = await askDecisions(
    fresh(questions.decisions),
    fresh(questions.uncovered),
    subject,
    dateInZone(new Date().toISOString()),
    { ...io, ask },
    columnsOf,
    flags.mode === 'anonymize',
    forCopy,
  );
  for (const x of [...questions.decisions, ...questions.uncovered])
    if (!answers.later.some((d) => d === x)) asked.add(name(x));
  // The same rows under another name once somebody pressed Enter: one question is enough.
  if (forCopy)
    for (const d of questions.decisions)
      if (d.kind === 'owner') asked.add(JSON.stringify([d.table, 'place', 'named']));
  for (const one of answers.places) talk.places.push(one);
  for (const one of answers.unsure) talk.unsure.push(one);
  const forThisOne = answers.places.length + answers.unsure.length > 0;
  if (answers.config.length === 0) return forThisOne;
  const engine = await import('@stonekeep/core/engine');
  const before = readFileSync(connectorPath, 'utf8');
  // "Nothing of these people here" cannot stand for a table that the other answers link to her:
  // every plan would refuse it, so it is refused now, with the reason, and the table is planned.
  const linked = await engine
    .createPostgresConnector(ctx, io.env)
    .linkedUnrelated(
      engine.parseConnectorConfig(engine.withDecisions(before, answers.config), connectorPath)
        .config,
    );
  const now = new Set(answers.config.flatMap((d) => ('unrelated' in d ? [d.table] : [])));
  for (const l of linked) {
    io.stdout(
      `\n${l.table}: ${now.has(l.table) ? 'nie zapisuję odpowiedzi' : 'usuwam wcześniejszą odpowiedź'} „nie ma tu danych tych osób”. ` +
        `Klucz ${l.table}.${l.key} prowadzi do wierszy tej osoby w tabeli ${l.parent}, więc jej wiersze ${l.parent === subject.table ? 'też należą do sprawy' : `wejdą do planu razem z wierszami ${l.parent}`}.\n`,
    );
  }
  const off = new Set(linked.map((l) => l.table));
  // "Delete the shared rows" was said about the rows counted then. When another answer makes more rows
  // hers, it may not cover them too: it is taken back and asked again with all of them.
  const widened = answers.config.some(
    (d) => 'link' in d || ('owner' in d && d.decided !== undefined),
  );
  const saved = engine.parseConnectorConfig(before, connectorPath).config.tables;
  const again = new Set(
    !widened
      ? []
      : [
          ...answers.config.flatMap((d) =>
            'sharedRows' in d && d.sharedRows?.action === 'delete' ? [d.table] : [],
          ),
          ...Object.entries(saved).flatMap(([table, t]) =>
            t.sharedRows?.action === 'delete' && t.decided?.sharedRows !== undefined ? [table] : [],
          ),
        ],
  );
  if (again.size > 0) {
    for (const table of again) asked.delete(JSON.stringify([table, 'shared']));
    io.stdout(
      `\nDoszły nowe wiersze tej osoby, więc odpowiedź „usuń” o wierszach wspólnych z innymi już nie wystarcza. Zapytam jeszcze raz, jeśli nadal takie są: ${[...again].sort().join(', ')}.\n`,
    );
  }
  const config: ConfigDecision[] = [
    ...answers.config.filter(
      (d) => !('unrelated' in d && off.has(d.table)) && !('sharedRows' in d && again.has(d.table)),
    ),
    ...[...again]
      .filter((table) => saved[table]?.sharedRows !== undefined)
      .map((table) => ({ table, sharedRows: null })),
    ...linked.filter((l) => !now.has(l.table)).map((l) => ({ table: l.table, unrelated: null })),
  ];
  if (config.length === 0) return forThisOne;
  const after = engine.withDecisions(before, config);
  const file = relative(io.cwd, connectorPath) || connectorPath;
  const { diffLines } = await import('@stonekeep/ai');
  const lines = diffLines(before, after).filter((l) => l.op !== ' ');
  io.stdout(
    `\nOdpowiedzi (${config.length}) trafią do pliku ${file}. Zmienią się w nim te wiersze:\n` +
      lines.map((l) => `  ${l.op} ${printable(l.text)}\n`).join(''),
  );
  let n = 1;
  while (existsSync(`${connectorPath}.kopia-${n}`)) n++;
  const copy = talk.saved?.copy ?? `${file}.kopia-${n}`;
  const answer = await ask(
    `Zapisać je? ${talk.saved ? `Plik sprzed tego polecenia jest już w ${basename(copy)}` : `Dzisiejszy plik zostanie obok jako ${basename(copy)}`}. [tak/nie] `,
  );
  if (!YES.test(answer.trim())) {
    io.stdout(`Nie zapisano tych odpowiedzi, więc plan ich nie uwzględnia.\n\n`);
    return forThisOne;
  }
  // a person may have taken a long time, with the file open in an editor
  if (readFileSync(connectorPath, 'utf8') !== before)
    throw new StonekeepError(
      'CONFIG',
      `Plik ${file} zmienił się w czasie pytania, więc nie zapisano w nim odpowiedzi. Uruchom polecenie jeszcze raz`,
    );
  if (!talk.saved) copyFileSync(connectorPath, resolve(io.cwd, copy), constants.COPYFILE_EXCL);
  writeFileAtomic(connectorPath, after);
  talk.saved = { file, copy };
  io.stdout(`Zapisano odpowiedzi (${config.length}) w ${file}.\n\n`);
  return true;
}

const questionsOf = (report: DeletionReport): Questions => {
  const database = report.connectors.find((c) => c.database)?.database;
  // nobody has this key, so there is nobody to ask about: the places wait for a request of a person
  const nobody = database?.subjectFound === false;
  return {
    decisions: nobody ? [] : (database?.decisions ?? report.stopped?.decisions ?? []),
    uncovered: report.dryRun && !nobody ? (database?.uncovered ?? []) : [],
    layout: database?.layout ?? {},
    unsupported: database?.refusals?.some((f) => f.cause === 'not_supported') === true,
  };
};

/**
 * `stonekeep delete`. A real run does exactly what a person saw: with `--plan`, or after showing the
 * plan in a terminal and asking. Both go through the same comparison inside the transaction.
 */
async function runDelete(
  ctx: EngineContext,
  connectorPath: string,
  flags: EngineFlags,
  io: Io,
  talk: Talk,
): Promise<number> {
  const engine = await import('@stonekeep/core/engine');
  const requested = flags.mode ?? 'delete';
  if (requested !== 'delete' && requested !== 'anonymize')
    throw new StonekeepError('CONFIG', '--mode: dozwolone są „delete” i „anonymize”.');
  const mode: DeleteMode = requested;
  const typed = subjectFrom(flags, io);
  if (flags.plan !== undefined && !flags.apply)
    throw new StonekeepError(
      'CONFIG',
      '--plan działa tylko razem z --apply. Próba robi nowy plan.',
    );
  if (flags.apply && flags.plan === undefined && (!io.ask || flags.json))
    throw new StonekeepError(
      'CONFIG',
      (flags.json
        ? ''
        : 'Nie mogę tu pokazać planu i zapytać o zgodę, bo wejście albo wyjście tego polecenia nie jest terminalem. ') +
        'Niczego nie zmieniono. --apply wymaga planu, który ktoś obejrzał: uruchom to samo polecenie bez --apply, ' +
        'obejrzyj plan i podaj jego kod w --plan. W skrypcie: pole „plan.code” z wyniku --json.',
    );

  const { consentLedgerStep, createSaasConnectors, ownServiceNoticePl, runDeletion, withAnswers } =
    await import('@stonekeep/connectors');
  const { config, ledgerPath, retentionRulesPath } = ctx.connector;
  const projectDir = dirname(connectorPath);
  const onlyDatabase = flags.onlyDatabase === true;
  /** Left out: not even their keys are read, and nobody asks them anything. */
  const leftOut = onlyDatabase
    ? config.saas.map((c) => ({ name: c.name ?? c.type, type: c.type }))
    : [];
  if (!onlyDatabase)
    await (await import('./uslugi-command.js')).approveOwnServices(config.saas, projectDir, io);
  const saas = onlyDatabase ? [] : await createSaasConnectors(config.saas, io.env, { projectDir });
  needsWords(flags, saas, io.ask !== undefined && !flags.json);
  for (const line of ownServiceNoticePl(projectDir, saas)) io.stderr(`${line}\n`);
  const retention = retentionFrom(retentionRulesPath, flags, io);
  const dir = dirname(connectorPath);
  const given = parseAcceptedAccounts(flags.acceptAccount);
  const strangers = Object.keys(given).filter((n) => !saas.some((c) => c.name === n));
  if (strangers.length > 0)
    throw new StonekeepError(
      'CONFIG',
      `--accept-account: nie ma takich usług w konfiguracji: ${strangers.join(', ')}`,
    );
  const known = readAccounts(dir);
  const replaced = Object.keys(given).filter(
    (n) => known[n] !== undefined && known[n] !== given[n],
  );
  if (replaced.length > 0)
    io.stderr(
      `uwaga: --accept-account zastępuje konto zaakceptowane wcześniej: ${replaced.map((n) => `${n}: ${printable(known[n] ?? '')} -> ${printable(given[n] ?? '')}`).join(', ')}\n`,
    );
  const accepted = { ...known, ...given };
  const book = openRecords(dir, passwordIn(io.env[config.connection.urlEnv]));
  // A missing secret must show up now, not only at the real run.
  const ledgerSecret = config.consent
    ? engine.requireEnv(io.env, config.consent.secretEnv, 'consent ledger secret')
    : '';
  // Only a real run may change an SQLite file, and only on a system where that was checked.
  const database = engine.createPostgresConnector(ctx, io.env, tellOwnCode(io), {
    sqliteWrites: flags.apply,
    ...(io.platform !== undefined ? { platform: io.platform } : {}),
    ...(io.sqliteDriver !== undefined ? { sqliteDriver: io.sqliteDriver } : {}),
  });
  // A database that does not answer is reported by the run itself.
  let unanswered: unknown;
  const subject = await database.canonicalKey(typed).catch((error: unknown) => {
    unanswered = error;
    return typed;
  });
  await database.identify();
  const { target } = database;
  assertDatabase(flags, target);
  // Nobody could say which database this is, so nobody can agree to change it.
  if (flags.apply && target === undefined) {
    io.stderr(
      'Niczego nie zmieniono: baza nie podała swojej nazwy, więc nie wiadomo, co miałoby się zmienić.\n',
    );
    throw unanswered instanceof Error
      ? unanswered
      : new StonekeepError('DATABASE', 'Baza nie odpowiedziała. Uruchom polecenie jeszcze raz.');
  }
  const marks: NoteMarks = {
    person: database.finishCode(subject, 'run-note'),
    key: database.finishCode('', 'run-note key'),
  };
  for (const left of leftRuns(dir)) io.stderr(explainLeftRun(left, marks));

  let shown: ShownAccount[] = [];
  const once = async (
    dryRun: boolean,
    over: Partial<DeletionOptions> = {},
  ): Promise<DeletionReport> => {
    shown = [];
    // Erasure hook: record proof in the consent ledger when one is configured.
    // A dry run must not create or change anything on disk, so it never creates the ledger file.
    const skipLedger = dryRun && ledgerPath !== undefined && !existsSync(ledgerPath);
    const ledger =
      config.consent && !skipLedger
        ? await openConfiguredLedger(connectorPath, io.env, { readOnly: dryRun, say: io.stderr })
        : undefined;
    try {
      return await runDeletion({
        postErasure: ledger
          ? [consentLedgerStep(ledger)]
          : config.consent
            ? [await ledgerNotCreatedStep(ledgerSecret)]
            : [],
        retentionApprovals: config.retentionApprovals,
        database,
        saas,
        subject,
        mode,
        dryRun,
        ...(leftOut.length > 0 ? { leftOut } : {}),
        identityOverrides: parseSaasIdentities(flags, io.env),
        acceptedAccounts: accepted,
        records: {
          known: book.known(),
          keyed: book.keyed,
          save: (added) => {
            const fresh = book.save(added, withAnswers);
            if (fresh > 0)
              io.stderr(
                `Zapamiętano wpisy u dostawców, które nie należą do tej osoby albo nie wiadomo czyje są: ${fresh}. Zatwierdź w repozytorium plik ${RECORDS_FILENAME}: chroni je także po przywróceniu bazy z kopii.\n`,
              );
          },
        },
        onAccount: (a) => shown.push(a),
        ...(talk.places.length > 0 ? { places: talk.places } : {}),
        ...(retention ? { retention } : {}),
        ...(flags.overrideRetention !== undefined
          ? { overrideRetention: flags.overrideRetention }
          : {}),
        ...(flags.finishEarlierErasure !== undefined
          ? { finishEarlierErasure: flags.finishEarlierErasure }
          : {}),
        ...over,
      });
    } finally {
      ledger?.close();
    }
  };
  /** Only what the provider really confirmed, and only once a person said so. */
  const remember = (): void => {
    const proven = Object.keys(given).filter((n) =>
      shown.some((a) => a.connector === n && a.state === 'accepted'),
    );
    if (proven.length > 0)
      saveAccounts(dir, Object.fromEntries(proven.map((n) => [n, given[n] ?? ''])));
  };
  const sqlite = ctx.connector.config.connector === 'sqlite';
  // MongoDB beside this database: nothing is deleted there, so this run cannot say that the request is done.
  const mongoHere = mongoOpen(dirname(connectorPath));
  /** A real run on SQLite that changed rows: their bytes are still in the file. */
  const bytesLeft = (report: DeletionReport): boolean =>
    sqlite &&
    !report.dryRun &&
    report.connectors.some((c) =>
      (c.database?.steps ?? []).some((s) => s.action !== 'retain' && s.rows > 0),
    );
  const show = (whole: DeletionReport): void => {
    const report = mongoHere ? { ...whole, request: keptOpen(whole.request) } : whole;
    if (flags.json) {
      io.stdout(`${JSON.stringify(report, null, 2)}\n`);
      // never inside the JSON: a program reads that
      if (sqlite && report.dryRun) io.stderr(`uwaga: ${SQLITE_BYTES_STAY_PL}\n`);
      if (bytesLeft(report)) io.stderr(`uwaga: ${SQLITE_BYTES_LEFT_PL}\n`);
      if (mongoHere) io.stderr(`uwaga: ${MONGO_OPEN_PL}\n`);
      const copies = copiesPl(report);
      if (copies !== undefined) io.stderr(`uwaga: ${copies}\n`);
      return;
    }
    printDeletionReport(report, io, talk.places.slice(talk.given), flags.requireClosable === true);
    const hint = report.dryRun ? identityHint(ctx) : undefined;
    if (hint !== undefined) io.stdout(`${hint}\n`);
    printAccounts(shown, io);
    printPlanCode(
      report,
      io,
      talk.places.slice(talk.given),
      saas.map((c) => c.name),
      onlyDatabase,
    );
    const saved = savedPl(talk);
    if (report.dryRun && saved !== undefined)
      io.stdout(`\nW bazie niczego nie zmieniono. ${saved}\n`);
    if (sqlite && report.dryRun) io.stdout(`\nUwaga: ${SQLITE_BYTES_STAY_PL}\n`);
    if (bytesLeft(report)) io.stdout(`\n${SQLITE_BYTES_LEFT_PL}\n`);
    if (mongoHere) io.stdout(`\n${MONGO_OPEN_PL}\n`);
  };
  const exitCode = (report: DeletionReport): number => {
    if (report.stopped) return EXIT_STOPPED;
    if (report.status === 'partial') return EXIT_PARTIAL;
    if (report.status !== 'completed') return 2;
    return flags.requireClosable && (!report.request.canConfirm || mongoHere)
      ? EXIT_NOT_CLOSABLE
      : 0;
  };

  let expectedPlan = flags.plan === undefined ? undefined : planFrom(flags.plan, io);
  if (flags.apply && expectedPlan === undefined && io.ask) {
    const seen = await once(true);
    if (await settleDecisions(ctx, connectorPath, questionsOf(seen), talk, flags, io))
      return runDelete(engine.loadEngineContext(connectorPath), connectorPath, flags, io, talk);
    show(seen);
    if (seen.stopped || seen.status !== 'completed') return exitCode(seen);
    for (const a of shown) {
      if (a.state !== 'not_accepted' || a.id === undefined) continue;
      const answer = await io.ask(
        `Czy konto ${a.connector}: ${a.name === undefined ? '' : `"${printable(a.name)}" `}${printable(a.id)} należy do Twojej firmy? [tak/nie] `,
      );
      if (!YES.test(answer.trim())) {
        io.stdout('Niczego nie zmieniono. Sprawdź, skąd jest ten klucz.\n');
        return EXIT_STOPPED;
      }
      given[a.connector] = a.id;
      accepted[a.connector] = a.id;
    }
    if (flags.out === undefined)
      io.stdout(
        'Raport zobaczysz tylko na ekranie. To jedyny dowód usunięcia: żeby go zapisać, przerwij i dodaj -o raport.json.\n',
      );
    expectedPlan = seen.plan;
  }
  // Also with --plan: the person who typed the code has not read here which database it goes to.
  if (
    flags.apply &&
    target !== undefined &&
    io.ask &&
    !flags.json &&
    (await askWhere(flags, target, saas, io.ask, io.stdout)) === 'stopped'
  )
    return EXIT_STOPPED;

  /** The dry run nobody had to answer anything about is the result. A second one would say the same. */
  let seenNow: DeletionReport | undefined;
  if (!flags.apply && !flags.json) {
    seenNow = await once(true, expectedPlan !== undefined ? { expectedPlan } : {});
    if (await settleDecisions(ctx, connectorPath, questionsOf(seenNow), talk, flags, io))
      return runDelete(engine.loadEngineContext(connectorPath), connectorPath, flags, io, talk);
  }

  const file =
    flags.out !== undefined ? reserveRunReport(resolve(io.cwd, flags.out), io) : undefined;
  const journal = flags.apply
    ? startJournal(dir, { mode, ...marks, report: flags.out })
    : undefined;
  let report: DeletionReport;
  try {
    report =
      seenNow ??
      (await once(!flags.apply, {
        ...(expectedPlan !== undefined
          ? { expectedPlan, planShownHere: flags.plan === undefined }
          : {}),
        ...(journal
          ? {
              onFinishCode: (code) => {
                journal.note({ phase: 'commit', finishCode: code });
                io.stderr(
                  `Jeśli ten przebieg zatrzyma się przed raportem, dokończ albo zapisz usunięcie później: --finish-earlier-erasure ${code}\n`,
                );
              },
              logger: (e) => {
                if (e.type === 'phase' && (e.phase === 'commit' || e.phase === 'providers'))
                  journal.note({ phase: e.phase });
                else if (e.type === 'provider') journal.provider(e.connector, e.state);
              },
            }
          : {}),
      }));
  } catch (error) {
    file?.discard();
    journal?.close();
    throw error;
  }
  file?.write(report);
  journal?.close();
  try {
    remember();
  } catch (error) {
    // The run is done and its report is kept. Only the next run will ask about the account again.
    io.stderr(
      `uwaga: nie udało się zapisać zaakceptowanego konta: ${error instanceof Error ? error.message : 'nieznany błąd'}\n`,
    );
  }
  // A finished run settles what an interrupted one about the same person left open.
  if (flags.apply && !report.stopped && report.status === 'completed' && marks.person !== undefined)
    for (const left of leftRuns(dir))
      if (left.alive === false && left.note.person === marks.person)
        rmSync(left.file, { force: true });
  show(report);
  return exitCode(report);
}

/**
 * In the pilot kit nothing writes: no deletion, no masking, no file with somebody's data. Asked before
 * anything is loaded or connected. A plan without changes stays.
 */
export function refusedInPilot(
  command: string,
  flags: Pick<EngineFlags, 'apply' | 'dryRun'>,
  pilot: boolean = PILOT,
): string | undefined {
  if (!pilot) return undefined;
  const writes = command === 'export' ? !flags.dryRun : flags.apply;
  return writes
    ? `W wersji pilotażowej Stonekeep tylko czyta projekt i pokazuje plan. Usuwania i kopii danych jeszcze nie oddajemy. Niczego nie zmieniono. Sam plan: to samo polecenie ${command === 'export' ? 'z --dry-run' : 'bez --apply'}.`
    : undefined;
}

/**
 * SQLite: what was written for PostgreSQL alone is refused here, before the engine is loaded and before the
 * file is opened. A real deletion is judged a moment later, by system and driver: `sqliteApplyRefusedPl`.
 */
export function refusedOnSqlite(command: string): string | undefined {
  if (command === 'mask' || command === 'breach')
    return `\`stonekeep ${command}\` nie działa z plikiem SQLite, tylko z bazą PostgreSQL. Niczego nie odczytano ani nie zmieniono. Z plikiem SQLite działają: discover, export i delete (usunięcie albo anonimizacja).`;
  return undefined;
}

/**
 * `delete --apply` on an SQLite file: allowed only where an independent review ran the proofs of the write
 * path. Linux and Windows, through the SQLite of Node.js 22.13 or later or through better-sqlite3. Asked
 * before the config is read and before the file is opened; the engine refuses the same on its own.
 */
export function sqliteApplyRefusedPl(
  here: { driver: string } | { refused: 'platform' | 'node'; platform: string; node: string },
): string | undefined {
  if (!('refused' in here)) return undefined;
  return here.refused === 'platform'
    ? sqliteNotCheckedHerePl(here.platform)
    : sqliteNoWriterPl(here.node);
}

/** Node.js without `node:sqlite`, and no `better-sqlite3` in reach. */
export const noSqliteModulePl = (node: string): string =>
  `Do czytania pliku SQLite potrzebny jest moduł SQLite. To Node.js (${node}) nie ma go w sobie, a pakietu better-sqlite3 nie ma w projekcie. Niczego nie odczytano.\n` +
  'Co zrobić: uruchom Stonekeep w Node.js 22.13 lub nowszym (ma SQLite w sobie) albo zainstaluj pakiet: npm install --save-dev better-sqlite3@12, potem uruchom to samo polecenie jeszcze raz.';

export async function runEngineCommand(
  command: string,
  flags: EngineFlags,
  io: Io,
): Promise<number> {
  try {
    return await runEngine(command, flags, io);
  } catch (error) {
    // Only a sentence of the SQLite connector is known there: every other error goes on as it is.
    if (
      !(error instanceof StonekeepError) ||
      error.name !== 'StonekeepError' ||
      flags.lang === 'en'
    )
      throw error;
    let variable: string | undefined;
    try {
      const path = resolve(io.cwd, flags.connector ?? CONNECTOR_CONFIG_FILENAME);
      variable = loadConnectorConfig(path).config.connection.urlEnv;
    } catch {
      // the config itself is the problem, and says so
    }
    const said = sqliteProblemPl(error.message, variable);
    throw said === undefined ? error : new StonekeepError(error.code, said, { cause: error });
  }
}

async function runEngine(command: string, flags: EngineFlags, io: Io): Promise<number> {
  const refused = refusedInPilot(command, flags);
  if (refused !== undefined) throw new StonekeepError('SAFETY', refused);
  if (flags.requireClosable === true && command !== 'delete') {
    throw new StonekeepError(
      'CONFIG',
      '--require-closable działa tylko z poleceniem stonekeep delete.',
    );
  }
  const connectorPath = resolve(io.cwd, flags.connector ?? CONNECTOR_CONFIG_FILENAME);
  const driver = databaseDriver(connectorPath);
  if (driver === 'mysql2' && (command === 'mask' || command === 'breach'))
    throw new StonekeepError(
      'CONFIG',
      `\`stonekeep ${command}\` działa tylko z bazą PostgreSQL. Niczego nie odczytano ani nie zmieniono.`,
    );
  // Before anything is loaded and before the file is opened.
  const noSqlite = driver === 'sqlite' ? refusedOnSqlite(command) : undefined;
  if (noSqlite !== undefined) throw new StonekeepError('SAFETY', noSqlite);
  const engine = await loadOptional(
    [
      ...(driver === 'sqlite' ? [] : [driver]),
      '@faker-js/faker',
      ...(command === 'delete' && hasLedger(connectorPath) ? (['better-sqlite3'] as const) : []),
    ],
    () => import('@stonekeep/core/engine'),
  );
  if (driver === 'sqlite' && engine.sqliteDrivers().length === 0)
    throw new StonekeepError('CONFIG', noSqliteModulePl(process.version));
  if (driver === 'sqlite' && command === 'delete' && flags.apply) {
    const notHere = sqliteApplyRefusedPl(
      engine.sqliteWritesHere({
        ...(io.platform !== undefined ? { platform: io.platform } : {}),
        ...(io.sqliteDriver !== undefined ? { drivers: [io.sqliteDriver] } : {}),
      }),
    );
    if (notHere !== undefined) throw new StonekeepError('SAFETY', notHere);
  }
  const ctx = engine.loadEngineContext(connectorPath);
  // a refused connection names the variable that was really read
  setAddressVariable(ctx.connector.config.connection.urlEnv);
  addressVariable = ctx.connector.config.connection.urlEnv;
  setFileRules({
    retained: new Set(
      Object.entries(ctx.connector.config.tables)
        .filter(([, t]) => t.retain !== undefined)
        .map(([name]) => name),
    ),
    subject: ctx.connector.config.subject.table,
  });
  if (!ctx.datamapFound && !flags.json) {
    io.stderr(
      `ostrzeżenie: nie ma mapy danych (${relative(io.cwd, ctx.connector.datamapPath)}); kolumny rozpoznaję tylko regułami. Najpierw uruchom \`stonekeep scan\`.\n`,
    );
  }
  // not beside the progress lines only: with --json it goes to stderr as well, never into the JSON
  const entitiesOnly = knownFromEntitiesOnly(ctx.pii.datamap?.fields ?? []);
  if (entitiesOnly !== undefined) io.stderr(entitiesOnly);
  const logger = tellOwnCode(io);
  const out = (value: unknown): void => {
    io.stdout(`${JSON.stringify(value, null, 2)}\n`);
  };
  // a far or a big database answers after many seconds: say what the wait is for, never beside JSON
  const working =
    command === 'discover' || command === 'mask' || command === 'breach'
      ? command
      : command === 'export' || command === 'delete'
        ? 'person'
        : undefined;
  if (!flags.json && working !== undefined)
    io.progress?.(working, flags.lang === 'en' ? 'en' : 'pl');

  switch (command) {
    case 'discover': {
      const r = await engine.createPostgresConnector(ctx, io.env, logger).discover();
      if (flags.json) out(r);
      else printDiscovery(r, io);
      // A plan and a copy say it themselves; here nothing else would.
      const beside =
        driver === 'sqlite'
          ? engine.sqliteFilesBeside(io.env[ctx.connector.config.connection.urlEnv] ?? '')
          : 0;
      if (beside > 0) io.stderr(`ostrzeżenie: ${otherSqliteFilesPl(beside)}\n`);
      return 0;
    }
    case 'export': {
      const subject = subjectFrom(flags, io);
      const stopPl = (error: unknown): string | undefined =>
        !(error instanceof engine.EngineStop)
          ? undefined
          : error.reason === 'plan_changed'
            ? `Od pokazania planu baza się zmieniła (${error.findings.map((f) => f.table).join(', ')}). Nie utworzono pliku. Uruchom polecenie jeszcze raz i obejrzyj nowy plan.`
            : error.reason === 'scope_refused'
              ? `Nie utworzono pliku: samo czytanie tabel może tu uruchomić funkcje (na przykład przez zasady row level security), a w bazie jest coś, co sięga poza transakcję. Przeczytaj je i zatwierdź po nazwie w retentionApprovals (resource: 'trigger-function:<nazwa>'): ${error.findings.map((f) => f.function ?? f.table).join(', ')}.`
              : error.reason === 'subject_not_found' &&
                  error.findings.some((f) => f.cause === 'row_security')
                ? `${PEOPLE_HIDDEN_PL} Nie utworzono pliku.`
                : EXPORT_STOPS[error.reason];
      // An early end must not pass over them in silence: what do the services hold about her?
      const services = flags.withProviders
        ? ctx.connector.config.saas.map((c) => c.name ?? c.type)
        : [];
      let asked = false;
      const servicesPl = (): string =>
        services.length === 0
          ? ''
          : asked
            ? `Usługi odczytano (${services.join(', ')}), ale ich danych też nie zapisano.\n`
            : `Nie zapytano usług: ${services.join(', ')}. Ich danych o tej osobie nikt jeszcze nie sprawdził.\n`;
      const places = placesFrom(flags.place);
      const talk: Talk = { asked: new Set(), places, given: places.length, unsure: [] };
      try {
        for (let now = ctx; ; now = engine.loadEngineContext(connectorPath)) {
          const copy = engine.createPostgresConnector(now, io.env, logger);
          // Whose rows are these? Asked before the file is made, not after.
          const { places, unsure } = talk;
          const seen = await copy.export(subject, { dryRun: true, places, unsure });
          const decisions = seen.decisions ?? [];
          const uncovered = (seen.uncovered ?? []).filter((u) => u.settled !== true);
          if (
            await settleDecisions(
              now,
              connectorPath,
              { decisions, uncovered, layout: seen.layout ?? {} },
              talk,
              flags,
              io,
              true,
            )
          )
            continue;
          if (decisions.length > 0) {
            if (flags.json)
              out(services.length > 0 ? { ...seen, providersNotAsked: services } : seen);
            else
              io.stdout(
                `Nie utworzono pliku: najpierw trzeba odpowiedzieć na pytania wymienione wyżej.\n${servicesPl()}`,
              );
            return EXIT_STOPPED;
          }
          // No file without a plan: what goes in and what is left out is said before it exists.
          if (!flags.json) printExportPlan(seen, io);
          const { saas } = now.connector.config;
          let providers: ProviderCopyResult[] | undefined;
          /** One service with a gap makes the whole copy incomplete, like one table. */
          let servicesComplete = true;
          if (flags.withProviders) {
            const { copyFromProviders, createSaasConnectors, isWholeCopy, ownServiceNoticePl } =
              await import('@stonekeep/connectors');
            const book = openRecords(
              dirname(connectorPath),
              passwordIn(io.env[now.connector.config.connection.urlEnv]),
            );
            await (
              await import('./uslugi-command.js')
            ).approveOwnServices(saas, dirname(connectorPath), io);
            const connectors = await createSaasConnectors(saas, io.env, {
              projectDir: dirname(connectorPath),
            });
            // the same word as in `delete`: a copy from an own service is as unproven as a deletion
            for (const line of ownServiceNoticePl(dirname(connectorPath), connectors))
              io.stderr(`${line}\n`);
            providers = await copyFromProviders({
              database: copy,
              saas: connectors,
              subject: await copy.canonicalKey(subject),
              identityOverrides: parseSaasIdentities(flags, io.env),
              known: book.known(),
              keyed: book.keyed,
            });
            asked = true;
            servicesComplete = providers.every(isWholeCopy);
            if (!flags.json) printProviderCopies(providers, servicesComplete, io);
          } else if (saas.length > 0 && !flags.json)
            io.stdout(
              'Kopia obejmuje tylko bazę. Dane z usług z konfiguracji (saas) dodaje --with-providers.\n',
            );
          // The records are personal data: counts go to the screen, the rest only into the file.
          const counted = providers?.map(({ records, ...p }) => ({
            ...p,
            records: records.length,
          }));
          if (flags.dryRun) {
            if (flags.json)
              out(
                counted
                  ? { ...seen, complete: seen.complete && servicesComplete, providers: counted }
                  : seen,
              );
            else
              io.stdout(
                `Próba: wiersze, które objęłaby kopia: ${seen.totalRows}. Nie zapisano pliku.\n`,
              );
            return seen.complete && servicesComplete ? 0 : EXIT_NOT_CLOSABLE;
          }
          if (flags.out === undefined)
            throw new StonekeepError(
              'CONFIG',
              'Nie utworzono pliku: podaj, gdzie zapisać kopię (-o kopia.zip), albo obejrzyj sam plan (--dry-run). (export requires an output file or --dry-run)',
            );
          const outFile = resolve(io.cwd, flags.out);
          const servicesFile = `${outFile.replace(/\.zip$/i, '')}-uslugi.json`;
          if (providers && existsSync(servicesFile))
            throw new StonekeepError(
              'CONFIG',
              `Nie utworzono pliku: ${relative(io.cwd, servicesFile) || servicesFile} już istnieje. (The file exists and is never overwritten)`,
            );
          const r = await copy.export(subject, { outFile, places, unsure, confirmed: seen });
          if (providers)
            writeFileSync(
              servicesFile,
              `${JSON.stringify({ version: 1, complete: servicesComplete, providers }, null, 2)}\n`,
              {
                flag: 'wx',
                mode: 0o600,
              },
            );
          const complete = r.complete && servicesComplete;
          if (flags.json) out(counted ? { ...r, complete, providers: counted, servicesFile } : r);
          else {
            printExportFile(r, io);
            if (providers)
              io.stdout(`Dane od dostawców: ${relative(io.cwd, servicesFile) || servicesFile}\n`);
          }
          return complete ? 0 : EXIT_NOT_CLOSABLE;
        }
      } catch (error) {
        if (error instanceof Interrupted)
          return interrupted(
            io,
            `Nie utworzono pliku z kopią danych. ${savedPl(talk) ?? ''}`.trim(),
          );
        const why = stopPl(error);
        if (why === undefined) throw error;
        io.stderr(`${why}\n${servicesPl()}`);
        return EXIT_STOPPED;
      }
    }
    case 'delete': {
      const places = placesFrom(flags.place);
      const talk: Talk = { asked: new Set(), places, given: places.length, unsure: [] };
      try {
        return await runDelete(ctx, connectorPath, flags, io, talk);
      } catch (error) {
        // a question is asked only before anything is deleted
        if (!(error instanceof Interrupted)) throw error;
        const saved = savedPl(talk);
        return interrupted(io, saved && `W bazie niczego nie zmieniono. ${saved}`);
      }
    }
    case 'mask': {
      const { mask } = ctx.connector.config;
      const r = await engine.runMask({
        config: ctx.connector.config,
        sourceUrl: engine.requireEnv(io.env, mask.sourceUrlEnv, 'source database URL'),
        targetUrl: engine.requireEnv(io.env, mask.targetUrlEnv, 'target database URL'),
        secret: engine.requireEnv(io.env, mask.secretEnv, 'mask secret'),
        pii: ctx.pii,
        dryRun: !flags.apply,
        truncate: flags.truncate,
        logger,
      });
      if (flags.json) out(r);
      else printMask(r, io);
      return 0;
    }
    case 'breach':
      return runBreach(
        engine.createPostgresConnector(ctx, io.env, logger),
        connectorPath,
        flags,
        io,
      );
    default:
      throw new StonekeepError('CONFIG', `unknown engine command "${command}"`);
  }
}
