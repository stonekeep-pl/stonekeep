/**
 * What the scanner says about a file it could not read, in Polish. The scanner itself speaks English: its
 * sentences stand in JSON and SARIF, where programs read them, so they are turned here, where people do.
 * A sentence that is not known stays as it is; `parser-pl.test.ts` finds every one that the sources can say.
 */
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { textsOf } from './scan-text.js';

/** The variable that holds the address of the database in this run, once the connector file was read. */
let addressVariable: string | undefined;
/** Called by an engine command with `connection.urlEnv` as the file, or its default, gives it. */
export const setAddressVariable = (name: string | undefined): void => {
  addressVariable = name;
};
/** Where the address is: the variable really used when it is known, and never a key the file does not have. */
const whereAddressPl = (): string =>
  addressVariable !== undefined
    ? `w zmiennej środowiskowej ${addressVariable}`
    : 'w zmiennej środowiskowej STONEKEEP_DATABASE_URL (inną nazwę podaje connection.urlEnv, jeśli jest w stonekeep.connector.yaml)';

const AT = String.raw`(.+?) near line (\d+)`;
const at = (file = '', line = ''): string => `${file}, wiersz ${line}`;
const LIST = '(?:\\. (?:Split it, or list|List) it under "exclude" if it holds no schema)?';

const megabytesPl = (bytes = ''): string => `${Number(bytes) / 1024 / 1024} MB`;

/** The limits for all schemas together. */
function whySkipped(why = ''): string {
  const size = /more than (\d+) MB together/.exec(why)?.[1];
  if (size !== undefined)
    return `schematy tego projektu mają razem ponad ${size} MB. Dane i zrzuty wpisz w „exclude” albo skanuj części projektu osobno`;
  const columns = /^the project has more than (\d+) columns/.exec(why)?.[1];
  if (columns !== undefined)
    return `projekt ma więcej niż ${columns} kolumn. Zrzuty wpisz w „exclude” albo skanuj części projektu osobno`;
  return why.startsWith('the time for reading was up')
    ? 'skończył się czas na czytanie. Skanuj części projektu osobno'
    : why.startsWith('the time for judging was up')
      ? 'skończył się czas na ocenę nazw. Skanuj części projektu osobno'
      : why;
}

const SENTENCES: readonly (readonly [RegExp, (...parts: string[]) => string])[] = [
  [
    new RegExp(
      `^A quote, comment or block opened in ${AT} is never closed: what follows it was not read$`,
    ),
    (f, l) =>
      `${at(f, l)}: cudzysłów, komentarz lub blok nie ma końca, więc reszty pliku nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} takes its columns from "(.+)", which no file defines: they were not read$`,
    ),
    (t, f, l, s) =>
      `${at(f, l)}: tabela „${t}” bierze kolumny z „${s}”, której nie ma w plikach, więc ich nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} is a partition of "(.+)", which no file defines: its columns were not read$`,
    ),
    (t, f, l, s) =>
      `${at(f, l)}: tabela „${t}” jest częścią „${s}”, której nie ma w plikach, więc jej kolumn nie odczytano`,
  ],
  [
    new RegExp(
      `^Table "(.+)" in ${AT} is made by a query whose columns cannot all be told from the files: it was not read completely$`,
    ),
    (t, f, l) =>
      `${at(f, l)}: tabela „${t}” powstaje z zapytania, a z plików nie wynikają wszystkie jej kolumny, więc odczytano ją tylko w części`,
  ],
  [
    new RegExp(`^Unbalanced brackets in CREATE TABLE in ${AT}: its columns were not read$`),
    (f, l) => `${at(f, l)}: w CREATE TABLE brakuje nawiasu, więc kolumn tej tabeli nie odczytano`,
  ],
  [
    new RegExp(`^A CREATE TABLE in ${AT} was not understood: the columns of "(.+)" were not read$`),
    (f, l, t) =>
      `${at(f, l)}: nie udało się zrozumieć CREATE TABLE, więc kolumn tabeli „${t}” nie odczytano`,
  ],
  [
    new RegExp(`^A CREATE TABLE in ${AT} was not understood: its columns were not read$`),
    (f, l) =>
      `${at(f, l)}: nie udało się zrozumieć CREATE TABLE, więc kolumn tej tabeli nie odczytano`,
  ],
  [
    new RegExp(`^Could not parse a statement in ${AT}$`),
    (f, l) => `${at(f, l)}: nie udało się odczytać polecenia SQL`,
  ],
  [
    /^Could not parse (.+?): (?:class )?"(.+)" has no closing brace$/,
    (f, what) => `${f}: „${what}” nie ma klamry zamykającej, więc pól nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the PHP is broken near line (\d+) \(.*\), so its tables were not read$/,
    (f, l) => `${at(f, l)}: błąd składni PHP, więc tabel z tej migracji nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the Python is broken near line (\d+) \(.*\), so its tables were not read$/,
    (f, l) => `${at(f, l)}: błąd składni Pythona, więc tabel z tego pliku nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the Python could not be read, so its tables were not read$/,
    (f) => `${f}: nie udało się odczytać pliku Pythona, więc jego tabel nie odczytano`,
  ],
  [
    /^Could not parse (.+?): its tables were not read$/,
    (f) => `${f}: nie udało się odczytać migracji, więc jej tabel nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the PHP is broken, so its entities were not read$/,
    (f) => `${f}: błąd składni PHP, więc encji z tego pliku nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the XML is not well formed \(line (.+?)\), so its mapping was not read$/,
    (f, l) => `${at(f, l)}: błąd w składni XML, więc tego mapowania nie odczytano`,
  ],
  [
    /^Could not parse (.+?): the brackets of a table of Drizzle on line (.+?) never close, so it and what follows it were not read$/,
    (f, l) =>
      `${at(f, l)}: nawias tabeli Drizzle nie ma zamknięcia, więc tej tabeli i reszty pliku nie odczytano`,
  ],
  [
    /^Could not parse (.+?): it has syntax errors, so its fields were not read$/,
    (f) => `${f}: błędy składni, więc pól nie odczytano`,
  ],
  [
    /^Could not parse (.+?): it has syntax errors, so its columns were not read$/,
    (f) => `${f}: błędy składni, więc kolumn z tego pliku nie odczytano`,
  ],
  [
    /^Could not parse (.+?): it is nested too deep, so its schemas were not read$/,
    (f) => `${f}: zbyt głęboko zagnieżdżony kod, więc schematów z tego pliku nie odczytano`,
  ],
  [/^Could not parse (.+)$/, (f) => `${f}: nie udało się odczytać pliku`],
  [
    /^Skipped (.+?): larger than (\d+) bytes, and (it has the marks of a schema|the data map has fields from it)\. Split it, or list it under "exclude" if it holds no schema$/,
    (f, n, why) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}), a ${why.startsWith('the') ? 'mapa danych ma z niego pola' : 'wygląda na schemat'}. Podziel go albo, jeśli nie ma w nim schematu, wpisz w „exclude”`,
  ],
  [
    /^Skipped (.+?): larger than (\d+) bytes; it has no marks of a schema$/,
    (f, n) => `${f}: plik jest za duży (limit: ${megabytesPl(n)}); nie widać w nim schematu`,
  ],
  [
    /^Skipped (.+?): larger than (\d+) bytes; its first (\d+) bytes have no marks of a schema$/,
    (f, n, seen) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}); w pierwszych ${megabytesPl(seen)} nie widać schematu, reszty nie przejrzano`,
  ],
  [
    new RegExp(`^Skipped (.+?): larger than (\\d+) bytes${LIST}$`),
    (f, n) =>
      `${f}: plik jest za duży (limit: ${megabytesPl(n)}). Podziel go albo, jeśli nie ma w nim schematu, wpisz w „exclude”`,
  ],
  [
    /^Skipped (.+?): not a regular file \(a pipe, a device or a link to one\), which is never opened$/,
    (f) =>
      `${f}: to nie jest zwykły plik (potok, urządzenie albo dowiązanie do nich), więc go nie otwarto. Zastąp go zwykłym plikiem albo wpisz w „exclude”`,
  ],
  [
    new RegExp(`^Skipped (.+?): not a text file${LIST}$`),
    (f) => `${f}: to nie jest plik tekstowy. Jeśli nie ma w nim schematu, wpisz go w „exclude”`,
  ],
  [
    /^Could not read directory (.+?): ([\s\S]+)$/,
    (d, why) => `${d}: nie udało się otworzyć folderu (${why})`,
  ],
  [
    /^A name of (.+?) characters in (.+?) near line (.+?) was not judged: the longest that is read has (.+)$/,
    (n, f, l, most) =>
      `${at(f, l)}: nazwa ma ${n} znaków, więc jej nie oceniono (najdłuższa czytana ma ${most})`,
  ],
  [
    new RegExp(`^${AT}: the time for reading was up, so the rest of the file was not read$`),
    (f, l) => `${at(f, l)}: skończył się czas na czytanie, więc reszty pliku nie odczytano`,
  ],
  [
    /^(.+): the time for reading was up, so they were not read to the end$/,
    (what) => `Skończył się czas na czytanie, więc nie odczytano do końca: ${what}`,
  ],
  [
    /^Skipped (\d+) more files: ([\s\S]+)$/,
    (n, why) => `Pominięto jeszcze plików: ${n}, bo ${whySkipped(why)}`,
  ],
  [/^Skipped (.+?): ([\s\S]+)$/, (f, why) => `${f}: pominięto, bo ${whySkipped(why)}`],
  [
    /^Not judged (\d+) more files: ([\s\S]+)$/,
    (n, why) => `Nie oceniono nazw w kolejnych plikach: ${n}, bo ${whySkipped(why)}`,
  ],
  [
    /^Not judged (.+?): ([\s\S]+)$/,
    (f, why) => `${f}: nie oceniono wszystkich nazw, bo ${whySkipped(why)}`,
  ],
  [/^Could not read (.+?): ([\s\S]+)$/, (f, why) => `${f}: nie udało się otworzyć pliku (${why})`],
  [/^Failed to parse (.+?): ([\s\S]+)$/, (what, why) => `Nie udało się odczytać: ${what} (${why})`],
  [
    /^(.+?) removes or renames something in table "(.+)", which is created only in (.+?)\. The paths look like two projects, so its fields were kept\. [\s\S]+$/,
    (f, t, other) =>
      `${f} usuwa lub zmienia coś w tabeli „${t}”, którą tworzy tylko ${other}. Ścieżki wyglądają na dwa projekty, więc jej pola zostały. Jeśli to jeden projekt, wpisz „ignore”: true przy starych polach w „overrides”`,
  ],
];

/** What a person meets who runs a command before the first `scan`, or with a damaged map. */
const RIGHT_FILE_PL =
  'Sprawdź, czy to właściwy plik. Projekt, który potrzebuje więcej, skanuj częściami, folder po folderze.';

/** The refusal of a database by MySQL or MariaDB (`refusedDatabase` of the engine), in Polish. */
const ROLE_80_PL = [
  'MySQL 8.0 nie uznaje praw, które login ma tylko przez rolę na nazwę bazy z `\\_` albo na wzorzec.',
  'Login, który zachowuje aktywną rolę, nie wejdzie nawet z własnym prawem do takiej nazwy (zmierzone na 8.0.46; MySQL 8.4 te prawa uznaje). Co pomaga:',
  '- odbierz loginowi rolę (albo wyłącz ją jako domyślną) i nadaj prawa wprost;',
  '- przejdź na MySQL 8.4;',
  '- nadaj roli prawo na nazwę bez ukośnika. Wtedy `_` oznacza dowolny jeden znak, więc rola dostaje też inne bazy, których nazwa różni się tylko w tym miejscu.',
].join('\n');
function refusedDatabasePl(message: string): string | undefined {
  const m =
    /^The server does not let this login into the database "(.*)" \(ER_DBACCESS_DENIED_ERROR\)\. Nothing was read or changed\. Check the grants of this login, also those that come through a role\.(\nIf this server is MySQL 8\.0[^\n]*)?(\nOn MySQL 8\.0 rights[\s\S]*)?$/.exec(
      message,
    );
  if (!m) return undefined;
  const general = `Serwer nie wpuszcza tego loginu do bazy "${m[1] ?? ''}" (ER_DBACCESS_DENIED_ERROR). Niczego nie odczytano ani nie zmieniono. Sprawdź prawa tego loginu, także te, które ma przez rolę.`;
  if (m[3] === undefined) return general;
  return m[2] === undefined
    ? `${general}\n${ROLE_80_PL}`
    : `${general}\nJeśli to MySQL 8.0, a login ma rolę, dotyczy to tego przypadku:\n${ROLE_80_PL}`;
}

/** The sentence of a map that would be larger than every command reads. */
export function mapTooLargePl(message: string): string {
  const said =
    /^The data map would have (.+?) \((\d+) fields\), more than the (.+?) that the other commands read\. Nothing was written\. Scan the project in parts of at most about (\d+) personal fields \((\d+) if its policy[\s\S]*More: (\S+)$/.exec(
      message,
    );
  if (!said) return message;
  return `Mapa danych miałaby ${said[1] ?? ''} (pól: ${said[2] ?? ''}), a pozostałe polecenia czytają najwyżej ${said[3] ?? ''}. Nie zapisano jej, więc dotychczasowa mapa została bez zmian. Skanuj projekt w częściach, z których każda ma najwyżej około ${said[4] ?? ''} pól z danymi osobowymi (około ${said[5] ?? ''}, jeśli jej zasady mają objąć wszystkie): dla każdej części plik ustawień (wystarczy w nim „{}”) i własna mapa, „stonekeep scan <folder> --config <ustawienia> --datamap <mapa>”, a te same --config i --datamap dla check i pr. Część we własnym folderze ma tam własne zasady; części wycięte z jednego folderu przez „exclude” mają wspólne zasady tego folderu. Więcej: ${said[6] ?? ''}`;
}

/** A lock that another session holds: the same words for PostgreSQL (lock_timeout), MySQL and MariaDB. */
function lockedPl(message: string): string | undefined {
  const m =
    /^Database error (?:55P03|ER_LOCK_WAIT_TIMEOUT|ER_LOCK_NOWAIT)\b[^,]* during [^,]+(?:, table "([^"]+)")?/.exec(
      message,
    );
  if (!m) return undefined;
  return `${m[1] === undefined ? 'Tabela, której potrzebuje ta operacja,' : `Tabela ${m[1]}`} jest zablokowana przez inną sesję bazy danych, która nie zwolniła blokady w wyznaczonym czasie. Niczego nie zmieniono. Spróbuj ponownie później, gdy tamta sesja skończy pracę (zamknie transakcję albo zwolni LOCK TABLES).`;
}

/** The refusal of a server that does not keep the setting the search needs. */
function pushdownPl(message: string): string | undefined {
  const m =
    /^The server (.+?) did not keep derived_condition_pushdown=off for this connection\. With it on, MySQL left out a row of a search \(measured on ([^)]+)\)\./.exec(
      message,
    );
  if (!m) return undefined;
  return `Serwer ${m[1] ?? ''} nie zachował dla tego połączenia ustawienia derived_condition_pushdown=off. Gdy ta optymalizacja jest włączona, MySQL pomijał w wyszukiwaniu wiersz, który był w tabeli (zmierzone na ${(m[2] ?? '').replace(' and ', ' i ')}). Ustawienia sesji gubi zwykle pośrednik albo pula połączeń (proxy, pooler): połącz się z serwerem bezpośrednio. Niczego nie odczytano ani nie zmieniono.`;
}

/** What the run was doing when the server answered with an error (`context` of `sanitizeDbError`). */
const STEP_PL: Readonly<Record<string, string>> = {
  'subject lock': 'przy blokowaniu wiersza osoby',
  'subject key': 'przy sprawdzaniu klucza osoby',
  'subject lookup': 'przy szukaniu osoby',
  'erasure check': 'przy sprawdzaniu wcześniejszego usunięcia',
  'unrelated tables': 'przy sprawdzaniu tabel bez powiązania z osobą',
  'breach assessment': 'przy liczeniu skutków naruszenia',
  discover: 'przy czytaniu listy tabel',
  export: 'przy kopii danych',
  delete: 'przy usuwaniu',
  anonymize: 'przy czyszczeniu danych',
  mask: 'przy tworzeniu kopii do testów',
};
const TABLE_STEP_PL: Readonly<Record<string, (table: string) => string>> = {
  'delete on': (t) => `przy usuwaniu z tabeli ${t}`,
  'detach on': (t) => `przy odłączaniu wierszy w tabeli ${t}`,
  'anonymize on': (t) => `przy czyszczeniu danych w tabeli ${t}`,
  copying: (t) => `przy kopiowaniu tabeli ${t}`,
};
function stepPl(context: string): string {
  const known = STEP_PL[context];
  if (known !== undefined) return known;
  const at = /^(delete on|detach on|anonymize on|copying) "(.+)"$/.exec(context);
  const say = at === null ? undefined : TABLE_STEP_PL[at[1] ?? ''];
  return say !== undefined ? say(at?.[2] ?? '') : `w kroku „${context}”`;
}

/** Steps in which the first value the server reads is the key of the person. */
const TAKES_SUBJECT = /^(?:subject (?:lock|key|lookup)|export|delete|anonymize)$/;
const CONNECTOR_FILE = 'stonekeep.connector.yaml';

/** What a code of the server means for the person who has to do something about it. Short, no promise. */
function meaningPl(code: string, context: string): string {
  switch (code) {
    case '22P02':
    case '22007':
      return TAKES_SUBJECT.test(context)
        ? `Wartość nie pasuje do typu kolumny. Najczęściej to klucz osoby podany w innej postaci niż kolumna subject.key z ${CONNECTOR_FILE}, np. e-mail zamiast numeru. Podaj wartość z tej kolumny.`
        : 'Wartość nie pasuje do typu kolumny.';
    case '42883':
      return `Baza nie ma funkcji albo operatora dla tych typów. Zwykle znaczy to, że połączone kolumny mają różne typy, np. tekst i liczbę: sprawdź foreignKeys tej tabeli w ${CONNECTOR_FILE}.`;
    case '23503':
      return 'Wiersza nie da się usunąć ani zmienić, bo wskazuje go inna tabela (klucz obcy).';
    case '23505':
      return 'Wartość powtórzyłaby się w kolumnie, która wymaga unikalnych wartości.';
    case '23502':
      return 'Kolumna nie przyjmuje pustej wartości (NOT NULL).';
    case '23514':
      return 'Wartość nie spełnia warunku CHECK tej tabeli.';
    case '22001':
      return 'Wartość jest dłuższa, niż pozwala kolumna.';
    case '40001':
    case '40P01':
      return 'Inna sesja zmieniała te same wiersze w tym samym czasie. Uruchom polecenie ponownie.';
    case '57014':
      return 'Baza przerwała zapytanie przed końcem.';
    case '42P01':
      return `Takiej tabeli nie ma w bazie. Sprawdź nazwy tabel i schemat (connection.schema) w ${CONNECTOR_FILE}.`;
    case '42703':
      return `Takiej kolumny nie ma w bazie. Sprawdź nazwy kolumn w ${CONNECTOR_FILE}.`;
    case '42501':
      return 'Ta rola nie ma potrzebnego prawa.';
    case '25006':
      return 'To połączenie pozwala tylko czytać, a ten krok zmienia dane.';
    case '28P01':
      return `Baza odrzuciła hasło. Sprawdź adres bazy ${whereAddressPl()}.`;
    case '3D000':
      return `Na serwerze nie ma bazy o tej nazwie. Sprawdź adres bazy ${whereAddressPl()}.`;
    default:
      return '';
  }
}

/**
 * Any other answer of a server (`sanitizeDbError` of the engine), in Polish: the code as the server gave it,
 * the step, the names the engine kept, and what the code usually means. Nothing here says what was or was
 * not changed: the run says that itself, beside this sentence.
 */
function databaseErrorPl(message: string): string | undefined {
  const lost = /^Database connection or driver error during (.+?)(?: \(([A-Z_0-9]+)\))?$/.exec(
    message,
  );
  if (lost)
    return `Nie udało się połączyć z bazą albo połączenie zostało przerwane ${stepPl(lost[1] ?? '')}${lost[2] === undefined ? '' : ` (${lost[2]})`}. Sprawdź adres bazy ${whereAddressPl()}, i to, czy serwer działa.`;
  const m =
    /^Database error (\S+?)(?: \(([a-z_]+)\))? during (.+?)((?:, (?:table|column|command|constraint) "[^"]*")*)$/.exec(
      message,
    );
  if (!m) return undefined;
  const [, code = '', name, context = '', rest = ''] = m;
  const part = (what: string): string | undefined =>
    new RegExp(`, ${what} "([^"]*)"`).exec(rest)?.[1];
  const names = [
    ['Tabela', part('table')],
    ['Kolumna', part('column')],
    ['Ograniczenie', part('constraint')],
  ]
    .filter(([, value]) => value !== undefined)
    .map(([label, value]) => ` ${label ?? ''}: ${value ?? ''}.`)
    .join('');
  const meaning = meaningPl(code, context);
  return `Baza zgłosiła błąd ${code}${name === undefined ? '' : ` (${name})`} ${stepPl(context)}.${names}${meaning === '' ? '' : ` ${meaning}`}`;
}

/** How to get the whole history, where a clone has only its end. */
const FULL_HISTORY_PL =
  'W GitHub Actions ustaw „fetch-depth: 0” przy actions/checkout. W innych miejscach uruchom `git fetch --unshallow`.';

/** Why a comparison with an earlier version (`--base`) could not start: git and its names, in Polish. */
function gitProblemPl(message: string): string | undefined {
  const ref =
    /^Git ref "(.*)" (was not found in this repository|is not in this shallow clone)/.exec(message);
  if (ref)
    return ref[2]?.startsWith('was') === true
      ? `W tym repozytorium nie ma wersji „${ref[1] ?? ''}”: ani gałęzi, ani znacznika, ani commitu o tej nazwie.\nSprawdź nazwę (gałęzie pokaże \`git branch -a\`, znaczniki \`git tag\`) albo najpierw uruchom \`git fetch\`. Stonekeep sam niczego nie pobiera.`
      : `Wersji „${ref[1] ?? ''}” nie ma w tej płytkiej kopii repozytorium, więc nie ma z czym porównać.\n${FULL_HISTORY_PL}`;
  const none = /^Not a git repository: ([\s\S]+?)\n/.exec(message);
  if (none)
    return `To nie jest repozytorium Git: ${none[1] ?? ''}\nPorównanie z wcześniejszą wersją czyta ją z historii Git. Uruchom polecenie w folderze sklonowanego repozytorium (tam, gdzie jest .git).`;
  const invalid = /^Invalid git ref (.+)\. Give one branch, tag or commit/.exec(message);
  if (invalid)
    return `Błędna nazwa wersji ${invalid[1] ?? ''}. Podaj jedną gałąź, znacznik albo commit, np. origin/main.`;
  const apart =
    /^(This shallow clone does not reach the common history of HEAD and|HEAD and) "(.*)"/.exec(
      message,
    );
  if (apart)
    return apart[1] === 'HEAD and'
      ? `Bieżąca wersja i „${apart[2] ?? ''}” nie mają wspólnej historii, więc nie ma wersji, z którą można porównać. Podaj w --base commit, od którego zaczyna się ta zmiana.`
      : `Ta płytka kopia repozytorium nie sięga wspólnej historii bieżącej wersji i „${apart[2] ?? ''}”.\n${FULL_HISTORY_PL}`;
  const foreign = /^git refuses to read ([\s\S]+?): the directory belongs to another user\./.exec(
    message,
  );
  if (foreign)
    return `git nie chce czytać ${foreign[1] ?? ''}: folder należy do innego użytkownika.\nW CI dopisz go do „safe.directory” w ustawieniach git tego użytkownika.`;
  return undefined;
}

/** What a variable of the environment is for (`purpose` of `requireEnv` in the engine). */
const PURPOSE_PL: Readonly<Record<string, string>> = {
  'database URL': 'adres bazy',
  'source database URL': 'adres bazy źródłowej',
  'target database URL': 'adres bazy docelowej',
  'mask secret': 'sekret maskowania',
  'consent ledger secret': 'sekret rejestru zgód',
};

/** The first stop after `setup`: the address of the database is nowhere. Says how to give it, in both shells. */
function missingVariablePl(message: string): string | undefined {
  const m = /^Environment variable (\S+) \((.+)\) is not set$/.exec(message);
  if (!m) return undefined;
  const [, name = '', purpose = ''] = m;
  const address = /URL$/.test(purpose);
  const value = address ? 'postgresql://login:hasło@serwer:5432/baza' : '…';
  return (
    `Zmienna środowiskowa ${name} (${PURPOSE_PL[purpose] ?? purpose}) nie jest ustawiona. Ustaw ją w tym terminalu i uruchom polecenie ponownie:\n` +
    `  bash, zsh:   export ${name}='${value}'\n` +
    `  PowerShell:  $env:${name} = '${value}'\n` +
    (address ? 'Adres bazy MySQL albo MariaDB zaczyna się od mysql://. ' : '') +
    `Nie wpisuj ${address ? 'adresu z hasłem' : 'sekretu'} do plików projektu.`
  );
}

/** A file that a command was sent to and that is not there. */
function missingFilePl(message: string): string | undefined {
  const config = /^Config file not found: (.+)$/.exec(message);
  if (config)
    return `Nie ma pliku ustawień: ${config[1] ?? ''}\nSprawdź ścieżkę podaną w --config. Bez tej opcji program czyta stonekeep.config.json z folderu projektu, a gdy go nie ma, przyjmuje ustawienia domyślne.`;
  const ropa = /^ROPA file not found: (.+)\n/.exec(message);
  if (ropa)
    return `Nie ma pliku rejestru czynności: ${ropa[1] ?? ''}\nSzablon do uzupełnienia zapisze: \`stonekeep ropa --init\``;
  const entry = /^Entry file (.+) not found$/.exec(message);
  if (entry)
    return `Nie ma pliku z wpisem: ${entry[1] ?? ''}\nPusty formularz zapisze: \`stonekeep breach-card --template -o wpis.yaml\``;
  return undefined;
}

/** A command that was typed in a way it does not take: the sentences of `index.ts` and of `init`. */
function usageProblemPl(message: string): string | undefined {
  const value = /^unknown --(\S+) "(.*)" \(expected (.+)\)$/.exec(message);
  if (value) {
    const allowed = (value[3] ?? '').replace(/,? or /, ', ');
    return `nieznana wartość opcji --${value[1] ?? ''}: „${value[2] ?? ''}”. Dozwolone wartości: ${allowed}.`;
  }
  const extra = /^unexpected arguments: (.+)$/.exec(message);
  if (extra)
    return `nadmiarowe argumenty: ${extra[1] ?? ''}. To polecenie ich nie przyjmuje. Wartość ze spacją ujmij w cudzysłów.`;
  if (message === '--format markdown describes changes, so it needs --base <ref>')
    return '--format markdown opisuje zmiany, więc potrzebuje wersji do porównania: dodaj --base <wersja>, np. --base main.';
  return undefined;
}

/**
 * The map of the same name in a folder above, up to the root of the repository (the folder with `.git`).
 * Outside of a repository nothing is looked for: a map of another project could stand anywhere above.
 */
export function mapAbove(missing: string): string | undefined {
  const name = basename(missing);
  const found: string[] = [];
  // the folder itself is the root of the repository: nothing above belongs to it
  if (existsSync(join(dirname(missing), '.git'))) return undefined;
  for (let at = dirname(dirname(missing)), last = dirname(missing); at !== last; at = dirname(at)) {
    last = at;
    if (existsSync(join(at, name))) found.push(join(at, name));
    if (existsSync(join(at, '.git'))) return found[0];
  }
  return undefined;
}

/** The same for a project in English: the sentence of the core, and where the map is. */
export function mapAboveEn(message: string): string {
  const gone = /^Datamap not found: (.+)\n/.exec(message);
  const above = gone ? mapAbove(gone[1] ?? '') : undefined;
  return above === undefined
    ? message
    : `No data map in this folder: ${gone?.[1] ?? ''}\nThe map of this project is above: ${above}\nRun the command in ${dirname(above)} (where that map is). Do not run scan here: it would write a second map, for this subfolder only.`;
}

/** What the two files of rules and decisions expect, in the words of `policy.ts` and `changes/policy-file.ts`. */
const EXPECTED_PL: readonly (readonly [RegExp, string])[] = [
  [/^is required$/, 'tego brakuje'],
  [/^is required for this rule$/, 'ta zasada wymaga tego wpisu'],
  [
    /^is required here, "log" for the log\. An exception never covers another recipient$/,
    'tego brakuje; dla dziennika wpisz log. Wyjątek nigdy nie obejmuje innego odbiorcy',
  ],
  [/^must be 1(?:, the only policy version this release reads)?$/, 'wpisz 1'],
  [/^must be one of: (.+)$/, 'dozwolone wartości: $1'],
  [
    /^expected string(?:, got \w+)?(?:: put the value in quotes)?$/,
    'to ma być tekst; weź go w cudzysłów',
  ],
  [/^expected array(?:, got \w+)?$/, 'to ma być lista, np. [a, b]'],
  [/^expected object(?:, got \w+)?$/, 'to ma być grupa wpisów, każdy z nazwą i dwukropkiem'],
  [/^unknown key$/, 'nieznana nazwa wpisu'],
  [/^unknown key\. Known keys here: (.+)$/, 'nieznana nazwa wpisu. Tu można wpisać: $1'],
  [/^must not be empty$/, 'nie może być puste'],
  [/^must have at most (\d+) characters$/, 'najwięcej $1 znaków'],
  [
    /^must say who or why, not a sign or "nie ustalono"$/,
    'wpisz, kto odpowiada albo dlaczego; znak, „TODO” ani „nie ustalono” nie wystarczy',
  ],
  [/^must be one line without control characters$/, 'to ma być jeden wiersz zwykłego tekstu'],
  [/^must not contain control characters$/, 'to ma być zwykły tekst, bez znaków sterujących'],
  [
    /^must not contain an e-mail address: name a role(?: or a team)?$/,
    'bez adresu e-mail: wpisz rolę albo zespół',
  ],
  [
    /^must be lowercase words joined by "-"$/,
    'wpisz małe litery i cyfry, słowa połącz znakiem „-”',
  ],
  [
    /^must be an activity id: lowercase kebab\/snake case$/,
    'wpisz identyfikator czynności: małe litery, cyfry, „-” albo „_”',
  ],
  [
    /^must be a (?:calendar )?date\b.*$/,
    'wpisz prawdziwą datę w postaci RRRR-MM-DD, z lat 2000–2099',
  ],
  [
    /^needs "categories" or "fields": a ban on everything is a mistake$/,
    'wpisz categories albo fields: zakaz wszystkiego to pomyłka',
  ],
  [
    /^the id is the name of a kind of change: choose another$/,
    'tak nazywa się rodzaj zmiany: wybierz inną nazwę',
  ],
  [
    /^no kind of change and no prohibition is called so$/,
    'nie ma takiego rodzaju zmiany ani takiego zakazu',
  ],
  [/^this kind of change cannot be excepted$/, 'od tego rodzaju zmiany nie ma wyjątków'],
  [/^does not belong to this rule$/, 'ten wpis nie pasuje do tej zasady'],
  [/^two have the same id$/, 'dwa wpisy mają tę samą nazwę (id)'],
  [
    /^duplicate key: one of the two would be lost$/,
    'ta nazwa jest dwa razy, jeden z wpisów by przepadł',
  ],
  [/^key is not allowed$/, 'takiej nazwy nie można użyć'],
  [
    /^YAML (?:aliases|anchors|tags|anchors and aliases)\b.*$/,
    'skróty YAML (&nazwa, *nazwa, !nazwa) są niedozwolone: wpisz wartość wprost',
  ],
  [/^the file cannot be read as YAML$/, 'tego pliku nie da się odczytać jako YAML'],
  [/^the file is larger than (\d+) bytes$/, 'plik jest większy niż $1 bajtów'],
  [/^and (\d+) more$/, 'i jeszcze: $1'],
  [/^invalid YAML \((.+)\)$/, 'to nie jest poprawny YAML ($1)'],
];
/** `Invalid rules in …` and `Invalid policy …`: the head and each line, or the line as it is when it is not known. */
function rulesFilePl(message: string): string | undefined {
  const m = /^Invalid (?:rules in|policy) (.+?):\n([\s\S]+)$/.exec(message);
  if (!m) return undefined;
  const lines = (m[2] ?? '').split('\n').map((l) => {
    const [, mark = '', row, rest = ''] = /^(\s*- )(?:line (\d+): )?(.*)$/.exec(l) ?? [];
    if (mark === '') return l;
    const cut = rest.indexOf(': ');
    for (const [at, what] of [
      ['', rest],
      [rest.slice(0, cut + 2), rest.slice(cut + 2)],
    ] as const)
      for (const [en, pl] of EXPECTED_PL)
        if (en.test(what))
          return `${mark}${row === undefined ? '' : `wiersz ${row}: `}${at.replace(/^the file: $/, 'cały plik: ')}${what.replace(en, pl)}`;
    return l;
  });
  return `Plik ${m[1] ?? ''} ma błędy i niczego z niego nie użyto:\n${lines.join('\n')}`;
}

export function mapProblemPl(message: string): string {
  const refused =
    refusedDatabasePl(message) ??
    lockedPl(message) ??
    pushdownPl(message) ??
    gitProblemPl(message) ??
    missingVariablePl(message) ??
    usageProblemPl(message) ??
    missingFilePl(message) ??
    rulesFilePl(message);
  if (refused !== undefined) return refused;
  const config = /^Connector config does not match the database:\n([\s\S]+)$/.exec(message);
  if (config)
    return `Konfiguracja łącznika nie pasuje do bazy:\n${(config[1] ?? '')
      .split('\n')
      .map((line) => `  - ${configProblemPl(line.replace(/^\s*- /, ''))}`)
      .join('\n')}`;
  if (/^The data map would have /.test(message)) return mapTooLargePl(message);
  const policy = /^Policy (.+?) is too large: more than ([\d.]+) MB/.exec(message);
  if (policy)
    return `Plik zasad ${policy[1] ?? ''} jest za duży: ma ponad ${policy[2] ?? ''} MB, a tyle wynosi granica dla zasad projektu, które piszą ludzie. Sprawdź, czy to właściwy plik. Projekt z większą liczbą decyzji sprawdzaj częściami, folder po folderze.`;
  const gone = /^Datamap not found: (.+)\n/.exec(message);
  if (gone) {
    // a subfolder of a project that has its map above: `scan` here would write a second map
    const above = mapAbove(gone[1] ?? '');
    if (above !== undefined)
      return `Nie ma mapy danych w tym folderze: ${gone[1] ?? ''}\nMapa tego projektu jest wyżej: ${above}\nUruchom polecenie w folderze ${dirname(above)} (tam, gdzie jest ta mapa). Nie uruchamiaj tu scan: zapisałby drugą mapę, tylko dla tego podfolderu.`;
  }
  if (gone)
    return `Nie ma mapy danych: ${gone[1] ?? ''}\nNajpierw uruchom \`stonekeep scan\` i dodaj do repozytorium plik, który powstanie. Jeśli scan odpowiedział, że mapa byłaby za duża, podaj tu też każdej części projektu jej własne --config i --datamap.`;
  const connector = /^Cannot read connector config (.+?): ENOENT\b/.exec(message);
  if (connector)
    return `Nie ma pliku ${connector[1] ?? ''}. Ten plik mówi programowi, która tabela opisuje osobę i co wolno usunąć. Propozycję przygotuje \`stonekeep setup --offline\` (niczego nie wysyła, pyta przed zapisem); można go też napisać ręcznie według https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/engine.md`;
  const kind = /^Cannot read datamap (.+?): (not a file|larger than ([\d.]+) MB)/.exec(message);
  if (kind)
    return `Nie da się odczytać mapy danych ${kind[1] ?? ''}: ${kind[3] === undefined ? 'to nie jest zwykły plik.' : `plik jest większy niż ${kind[3]} MB, a tyle wynosi granica dla pliku JSON projektu. ${RIGHT_FILE_PL}`}`;
  const long = /^Cannot parse datamap (.+?): more than (\d+) entries in its lists/.exec(message);
  if (long)
    return `Mapa danych ${long[1] ?? ''} ma ponad ${long[2] ?? ''} wpisów, a tyle wynosi granica dla pliku projektu. ${RIGHT_FILE_PL}`;
  // the settings, the policy or another file of the project in place of which stands a pipe or a device
  const rules = /^Cannot read rules file (.+?): not a (?:regular )?file$/.exec(message);
  if (rules)
    return `Nie da się odczytać pliku reguł ${rules[1] ?? ''}: to nie jest zwykły plik (na przykład potok albo urządzenie). Postaw w tym miejscu zwykły plik i uruchom polecenie jeszcze raz.`;
  const other = /^Cannot read (?:policy )?(.+?): not a (?:regular )?file$/.exec(message);
  if (other)
    return `Nie da się odczytać ${other[1] ?? ''}: to nie jest zwykły plik (na przykład potok albo urządzenie). Postaw w tym miejscu zwykły plik i uruchom polecenie jeszcze raz.`;
  const broken = /^Cannot parse datamap (.+?): ([\s\S]+)$/.exec(message);
  if (broken)
    return `Nie da się odczytać mapy danych ${broken[1] ?? ''}, bo to nie jest poprawny JSON (${broken[2] ?? ''}). Przywróć ją z historii repozytorium albo utwórz na nowo: \`stonekeep scan\`.`;
  return databaseErrorPl(message) ?? message;
}

export function parserProblemPl(sentence: string): string {
  // nothing at all was read: the one sentence that `scan` and `check` say for it
  if (sentence.startsWith('No schema was read')) return textsOf('pl').nothingRead;
  for (const [pattern, say] of SENTENCES) {
    const found = pattern.exec(sentence);
    if (found) return say(...found.slice(1));
  }
  return sentence;
}

/**
 * 42501, in words: which right is missing, by what the run was doing when the server refused, and what to
 * grant. Undefined for any other error. `message` is the sanitized one of the engine, which names the table
 * only where the server named it plainly. `readsOnly`: the command changes nothing (a dry run, a copy), so
 * the right can only be the one to read. Where nothing tells, no single right is named.
 */
export function noTableRightPl(message: string, readsOnly = false): string | undefined {
  const mysql = /\b(ER_TABLEACCESS_DENIED_ERROR|ER_COLUMNACCESS_DENIED_ERROR)\b/.exec(message)?.[1];
  if (!/\b42501\b/.test(message) && mysql === undefined) return undefined;
  const table = /table "([^"]+)"/.exec(message)?.[1];
  const on = table ?? 'tabela';
  const where = table === undefined ? 'jednej z tabel' : `tabeli ${table}`;
  // MySQL and MariaDB name the right themselves (`DELETE command denied`), so that is exact there. They show
  // no table this login has no right to: it cannot be named, and a run without the rights to the whole
  // database is refused before it changes anything.
  if (mysql !== undefined) {
    const right =
      /command "(SELECT|INSERT|UPDATE|DELETE)"/.exec(message)?.[1] ??
      (readsOnly ? 'SELECT' : undefined);
    const unseen =
      'Tabeli, do której login nie ma żadnych praw, MySQL i MariaDB nie pokazują wcale, więc program jej nie nazwie; bez praw do całej bazy żaden przebieg niczego nie usunie.';
    if (right === 'SELECT')
      return `Baza odmówiła dostępu (${mysql}): ten login nie może czytać całych wierszy ${where}. Niczego nie zmieniono. Nadaj mu prawo do całej tabeli (GRANT SELECT ON baza.${on} TO 'login'@'host') albo odbierz mu prawa do pojedynczych kolumn: program czyta całe wiersze. ${unseen}`;
    if (right !== undefined)
      return `Baza odmówiła dostępu (${mysql}): temu loginowi brakuje prawa ${right} do ${where}. Niczego nie zmieniono. Nadaj je (GRANT ${right} ON baza.${on} TO 'login'@'host') i uruchom polecenie ponownie.`;
    return `Baza odmówiła dostępu (${mysql})${table === undefined ? '' : ` do tabeli ${table}`}: temu loginowi brakuje jednego z praw, których potrzebuje to polecenie. Niczego nie zmieniono. ${unseen}`;
  }
  const step = /during (subject lock|delete on|detach on|anonymize on|copying)/.exec(message)?.[1];
  const right =
    step === 'detach on' || step === 'anonymize on'
      ? 'UPDATE'
      : step === 'delete on'
        ? 'DELETE'
        : step === 'copying' || readsOnly
          ? 'SELECT'
          : undefined;
  const columns =
    'Prawa tylko do pojedynczych kolumn nie wystarczą, bo program czyta i zmienia całe wiersze: nadaj prawo do całej tabeli albo odbierz jej prawa do pojedynczych kolumn. Tabelę, której rola nie może czytać wcale, program pomija, nazywa i zostawia wiersze, których ta tabela może potrzebować.';
  if (right === 'SELECT')
    return `Baza odmówiła dostępu (42501): ta rola nie może czytać całych wierszy ${where}. Niczego nie zmieniono. Nadaj jej prawo do całej tabeli (GRANT SELECT ON ${on} TO rola). ${columns}`;
  // The lock (`SELECT ... FOR UPDATE`) needs both, and the server does not say which of them is missing.
  if (step === 'subject lock')
    return (
      `Baza odmówiła dostępu (42501): blokada wiersza osoby przed zmianą wymaga praw SELECT i UPDATE do ${where}, a tej roli brakuje co najmniej jednego z nich. Niczego nie zmieniono. ` +
      `Nadaj oba (GRANT SELECT, UPDATE ON ${on} TO rola) i uruchom polecenie ponownie.`
    );
  if (right !== undefined)
    return (
      `Baza odmówiła dostępu (42501): tej roli brakuje prawa ${right} do ${where}. Niczego nie zmieniono. ` +
      `Nadaj je (GRANT ${right} ON ${on} TO rola) i uruchom polecenie ponownie.`
    );
  return `Baza odmówiła dostępu (42501)${table === undefined ? '' : ` do tabeli ${table}`}: tej roli brakuje jednego z praw, których potrzebuje to polecenie. Niczego nie zmieniono. Usuwanie i czyszczenie danych potrzebują praw SELECT, UPDATE i DELETE do tabel sprawy, a kopia danych samego SELECT. ${columns}`;
}

/** Why a column was left as it is. */
const SKIPPED_PL: Readonly<Partial<Record<string, string>>> = {
  'primary key column': 'to klucz główny',
  'foreign key column (updated via its parent)':
    'to klucz obcy, zmienia się razem z wierszem, który wskazuje',
  'foreign key column into another schema': 'to klucz obcy do innego schematu',
  'referenced by a foreign key without ON UPDATE CASCADE':
    'wskazuje ją klucz obcy bez ON UPDATE CASCADE',
  'generated column': 'tę kolumnę wylicza baza',
  'personal data that the config keeps': 'konfiguracja każe zostawić te dane',
};
/** What `buildCatalog` finds wrong between the config and the database, line by line. */
function configProblemPl(line: string): string {
  const said = (
    [
      [
        /^(.+?): table "(.+)" not found in schema "(.+)"$/,
        (w: string, t: string, s: string) => `${w}: w schemacie ${s} nie ma tabeli ${t}`,
      ],
      [/^(.+?): column "(.+)" not found$/, (w: string, c: string) => `${w}: nie ma kolumny ${c}`],
      [
        /^(.+?): "(.+)" is a view, lies on another server or has a part there/,
        (w: string, t: string) =>
          `${w}: ${t} to widok albo tabela, która cała lub w części leży na innym serwerze, więc nic jej tu nie czyta ani nie zmienia. Podaj jej części z tej bazy`,
      ],
      [
        /^(.+?): the reference or placeholder for "(.+)" would hand the records to another row of "(.+?)"/,
        (w: string, k: string, t: string) =>
          `${w}: wartość dla „${k}” oddałaby te zapisy innej osobie z tabeli ${t}. Usuń ją z konfiguracji: powiązanie, które nie może być puste, zostaje razem z wierszem, którego potrzebuje`,
      ],
      [
        /^(.+?): no foreign key is "(.+)"$/,
        (w: string, k: string) => `${w}: nie ma klucza obcego „${k}”`,
      ],
    ] as [RegExp, (...parts: string[]) => string][]
  ).flatMap(([pattern, say]) => {
    const found = pattern.exec(line);
    return found ? [say(...found.slice(1))] : [];
  });
  return said[0] ?? line;
}

/**
 * A reason that the program wrote in English, in Polish: what the engine says about a column it could
 * not empty, and the reason that `setup` proposes for accounting records. Words of a person are returned
 * as they are.
 */
export function reasonPl(reason: string): string {
  const limit =
    /^the (CHECK constraint|unique index|type) (.+) refuses a (second )?placeholder$/.exec(reason);
  if (limit)
    return limit[1] === 'CHECK constraint'
      ? `ograniczenie CHECK ${limit[2] ?? ''} nie przyjmuje wartości zastępczej`
      : limit[1] === 'unique index'
        ? `indeks unikalny ${limit[2] ?? ''} nie przyjmuje drugiej takiej samej wartości zastępczej`
        : `typ ${limit[2] ?? ''} nie przyjmuje wartości zastępczej`;
  const type = /^type (.+) cannot be anonymized$/.exec(reason);
  if (type) return `typu ${type[1] ?? ''} nie da się wyczyścić`;
  const skipped = SKIPPED_PL[reason];
  if (skipped !== undefined) return skipped;
  return reason ===
    'Accounting records are usually subject to statutory retention (verify the period)'
    ? 'dokumenty księgowe zwykle trzeba przechowywać przez okres wymagany prawem (sprawdź, jaki)'
    : reason;
}
