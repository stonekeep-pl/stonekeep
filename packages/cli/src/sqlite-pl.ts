/**
 * What the engine says about an SQLite file, in Polish. Only sentences that the SQLite connector writes are
 * known here: an error of PostgreSQL, MySQL or MariaDB never matches and goes on as it is.
 */

const STILL_WORKS_PL =
  'Działają plan (to samo polecenie bez --apply) i kopia danych osoby (stonekeep export).';

/** A caller that is not `stonekeep delete --apply`: the engine changes no SQLite file for it. */
export const SQLITE_WRITES_REFUSED_PL = `Plik SQLite zmienia tylko polecenie stonekeep delete --apply. Tutaj program go nie zmieni. Pliku nie otwarto i niczego nie zmieniono. ${STILL_WORKS_PL}`;

const SYSTEMS_PL: Readonly<Record<string, string>> = { darwin: 'macOS', freebsd: 'FreeBSD' };
/** `delete --apply` on a system where nobody ran the proofs. Said before the file is opened. */
export const sqliteNotCheckedHerePl = (platform: string): string =>
  `Zmianę pliku SQLite sprawdzono tylko w systemach Linux i Windows, a to jest ${SYSTEMS_PL[platform] ?? platform}. Tutaj jej nie sprawdzono, więc usuwanie i anonimizacja z --apply są w tym systemie wyłączone. Pliku nie otwarto i niczego nie zmieniono. ${STILL_WORKS_PL}`;
/** `delete --apply` on a Node.js whose SQLite is an experiment behind a flag, without `better-sqlite3`. */
export const sqliteNoWriterPl = (node: string): string =>
  `Do zmiany pliku SQLite potrzebny jest SQLite z Node.js 22.13 lub nowszego albo pakiet better-sqlite3, a to Node.js ${node} nie ma żadnego z nich. Pliku nie otwarto i niczego nie zmieniono. Co zrobić: uruchom Stonekeep w Node.js 22.13 lub nowszym albo zainstaluj pakiet: npm install --save-dev better-sqlite3@12. ${STILL_WORKS_PL}`;

/**
 * After a real run, as the thing a person still has to do. A fact about the file, as a backup is one about a
 * disk: the assessment of the request does not count it, and says so.
 */
export const SQLITE_BYTES_LEFT_PL =
  'Zostało do zrobienia: program usunął lub wyczyścił wiersze, ale ich bajtów z pliku nie wymazał. Stare wartości leżą jeszcze w wolnych stronach pliku i w pliku WAL (secure_delete jest wyłączone) i da się je odczytać narzędziem do odzyskiwania danych. Gdy żaden inny program nie ma pliku otwartego, wykonaj w programie sqlite3 dwa polecenia: VACUUM; a potem PRAGMA wal_checkpoint(TRUNCATE); Stonekeep nie robi tego sam, bo oba przepisują plik, z którego korzysta aplikacja. Ocena wniosku tego nie obejmuje, tak samo jak nie obejmuje kopii zapasowych pliku: w nich dane tej osoby też zostają, dopóki kopie nie wygasną.';

const ADDRESS_PL = 'Podaj ścieżkę pliku SQLite albo adres file: bez opcji. Niczego nie odczytano.';

const SENTENCES: readonly (readonly [RegExp, (m: RegExpExecArray, variable: string) => string])[] =
  [
    [/^Changing an SQLite file is refused here: /, () => SQLITE_WRITES_REFUSED_PL],
    [
      /^Changing an SQLite file was checked on Linux and Windows only, and this system is (\S+): /,
      (m) =>
        sqliteNotCheckedHerePl(
          Object.entries(SYSTEMS_PL).find(([, name]) => name === m[1])?.[0] ?? m[1] ?? '',
        ),
    ],
    [
      /^Changing an SQLite file needs the SQLite of Node\.js 22\.13 or later, or the package better-sqlite3, and this Node\.js (\S+) has neither\./,
      (m) => sqliteNoWriterPl(m[1] ?? ''),
    ],
    [
      /^The SQLite file of the address does not exist\./,
      (_m, variable) =>
        `Pod adresem ze zmiennej ${variable} nie ma pliku SQLite. Niczego nie utworzono, nie odczytano ani nie zmieniono. Sprawdź ścieżkę: program nigdy nie tworzy brakującego pliku.`,
    ],
    [
      /^A database in memory cannot be read\./,
      (_m, variable) =>
        `Zmienna ${variable} jest pusta albo wskazuje bazę w pamięci (:memory:), a takiej bazy nie da się odczytać. ${ADDRESS_PL}`,
    ],
    [
      /^This address is not a file\./,
      (_m, variable) =>
        `Adres w zmiennej ${variable} nie jest plikiem, a konfiguracja mówi „connector: sqlite”. ${ADDRESS_PL}`,
    ],
    [
      /^A file: URL with options is not taken\./,
      (_m, variable) =>
        `Adres file: w zmiennej ${variable} ma opcje (część po „?” albo „#”). O tym, jak otworzyć plik, decyduje program: zawsze tylko do odczytu. ${ADDRESS_PL}`,
    ],
    [
      /^This file: URL names no file of this computer\./,
      (_m, variable) =>
        `Adres file: w zmiennej ${variable} nie wskazuje pliku na tym komputerze. ${ADDRESS_PL}`,
    ],
    [
      /^connection\.schema: an SQLite file has one database/,
      () =>
        'connection.schema: plik SQLite ma jedną bazę, „main”. Usuń ten wiersz z stonekeep.connector.yaml. Niczego nie odczytano.',
    ],
    [
      /^SQLite did not take the setting (\w+)\./,
      (m) =>
        `SQLite nie przyjął ustawienia ${m[1] ?? ''}, bez którego program nie pracuje na cudzym pliku. Niczego nie odczytano ani nie zmieniono.`,
    ],
    [
      /^Database error SQLITE_NOTADB\b/,
      (_m, variable) =>
        `Plik ze zmiennej ${variable} nie jest bazą SQLite albo jest zaszyfrowany (na przykład SQLCipher). Niczego nie odczytano.`,
    ],
    [
      /^Database error SQLITE_(?:BUSY|LOCKED)\b/,
      () =>
        'Plik SQLite jest zajęty przez inny program, który nie zwolnił go w wyznaczonym czasie (connection.lockTimeoutMs). Niczego nie zmieniono. Spróbuj ponownie, gdy tamten program skończy zapis.',
    ],
    [
      /^Database error SQLITE_CORRUPT\b/,
      () =>
        'SQLite zgłasza, że plik jest uszkodzony (SQLITE_CORRUPT). Niczego nie zmieniono. Sprawdź plik poleceniem PRAGMA integrity_check w programie sqlite3 albo użyj kopii zapasowej.',
    ],
    [
      /^Database error SQLITE_CANTOPEN\b/,
      (_m, variable) =>
        `Pliku ze zmiennej ${variable} nie udało się otworzyć (SQLITE_CANTOPEN). Sprawdź, czy ten użytkownik systemu może czytać plik i jego folder. Niczego nie odczytano.`,
    ],
    [
      /^Database error SQLITE_READONLY\b/,
      () =>
        'SQLite odmówił zapisu (SQLITE_READONLY). Niczego nie zmieniono. Ten użytkownik systemu nie może zmieniać pliku albo tworzyć plików w jego folderze. Do usunięcia danych (--apply) potrzebne jest jedno i drugie. Jeśli plik pracuje w trybie WAL, SQLite potrzebuje obok niego pliku -shm także do samego odczytu: uruchom wtedy program z konta, które może pisać w tym folderze, albo na kopii pliku razem z plikiem -wal.',
    ],
  ];

/** The Polish sentence, or `undefined` for anything the SQLite connector did not say. */
export function sqliteProblemPl(message: string, variable = 'DATABASE_URL'): string | undefined {
  for (const [pattern, say] of SENTENCES) {
    const m = pattern.exec(message);
    if (m) return say(m, variable);
  }
  return undefined;
}

/** Signs of SQLite in a project, for `init`. */
export const sqliteSeenPl = (signs: readonly string[]): string =>
  `W projekcie widać bazę SQLite (${signs.join(', ')}). Z plikiem SQLite program czyta dane osoby, robi ich kopię i pokazuje plan usunięcia albo anonimizacji. Sam plik zmienia tylko polecenie delete --apply, w systemach Linux i Windows; po nim trzeba jeszcze samemu wymazać bajty z pliku (VACUUM). W stonekeep.connector.yaml wpisz „connector: sqlite”, a zmienna z connection.urlEnv ma zawierać ścieżkę pliku. Opis: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/sqlite.md`;
export const sqliteSeenEn = (signs: readonly string[]): string =>
  `The project seems to use SQLite (${signs.join(', ')}). With an SQLite file the program reads the data of a person, makes a copy of it and shows the plan of a deletion or anonymization. Only delete --apply changes the file, on Linux and Windows; the bytes are then still to be erased from the file by hand (VACUUM). Write "connector: sqlite" in stonekeep.connector.yaml, and let the variable of connection.urlEnv hold the path of the file. More: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/sqlite.md`;

/**
 * Said with every plan of a deletion on SQLite: a later change of the file would take the rows away and leave
 * their bytes. `secure_delete` is off in both drivers, and the program runs no VACUUM and no checkpoint.
 */
export const SQLITE_BYTES_STAY_PL =
  'usunięcie wiersza z pliku SQLite nie wymazuje jego bajtów. Zostają w wolnych stronach pliku i w pliku WAL, dopóki ktoś nie wykona VACUUM i punktu kontrolnego (secure_delete jest wyłączone). Program tego nie robi: po prawdziwym przebiegu trzeba to wykonać osobno, a wynik przebiegu poda oba polecenia.';
