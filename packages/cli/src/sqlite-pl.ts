/**
 * What the engine says about an SQLite file, in Polish. Only sentences that the SQLite connector writes are
 * known here: an error of PostgreSQL, MySQL or MariaDB never matches and goes on as it is.
 */

/** `delete --apply`, in the words of the command line. The engine refuses the same on its own. */
export const SQLITE_WRITES_REFUSED_PL =
  'Zmiana pliku SQLite nie jest jeszcze udostępniona: ta część programu czeka na niezależny przegląd, więc usuwanie i anonimizacja z --apply są wyłączone. Pliku nie otwarto i niczego nie zmieniono. Działają plan (to samo polecenie bez --apply) i kopia danych osoby (stonekeep export).';

const ADDRESS_PL = 'Podaj ścieżkę pliku SQLite albo adres file: bez opcji. Niczego nie odczytano.';

const SENTENCES: readonly (readonly [RegExp, (m: RegExpExecArray, variable: string) => string])[] =
  [
    [/^Changing an SQLite file is not released yet: /, () => SQLITE_WRITES_REFUSED_PL],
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
        'SQLite odmówił zapisu (SQLITE_READONLY). Program otwiera plik tylko do odczytu. Jeśli plik pracuje w trybie WAL, a w jego folderze nie wolno tworzyć plików, SQLite nie może go nawet odczytać, bo potrzebuje obok pliku -shm: uruchom wtedy program z konta, które może pisać w tym folderze, albo na kopii pliku razem z plikiem -wal. Niczego nie zmieniono.',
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
  `W projekcie widać bazę SQLite (${signs.join(', ')}). Z plikiem SQLite program czyta dane osoby, robi ich kopię i pokazuje plan usunięcia albo anonimizacji; samego pliku jeszcze nie zmienia. W stonekeep.connector.yaml wpisz „connector: sqlite”, a zmienna z connection.urlEnv ma zawierać ścieżkę pliku. Opis: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/sqlite.md`;
export const sqliteSeenEn = (signs: readonly string[]): string =>
  `The project seems to use SQLite (${signs.join(', ')}). With an SQLite file the program reads the data of a person, makes a copy of it and shows the plan of a deletion or anonymization; it does not change the file yet. Write "connector: sqlite" in stonekeep.connector.yaml, and let the variable of connection.urlEnv hold the path of the file. More: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/sqlite.md`;

/**
 * Said with every plan of a deletion on SQLite: a later change of the file would take the rows away and leave
 * their bytes. `secure_delete` is off in both drivers, and the program runs no VACUUM and no checkpoint.
 */
export const SQLITE_BYTES_STAY_PL =
  'usunięcie wiersza z pliku SQLite nie wymazuje jego bajtów. Zostają w wolnych stronach pliku i w pliku WAL, dopóki ktoś nie wykona VACUUM i punktu kontrolnego (secure_delete jest wyłączone). Program tego nie robi i nie zrobi także wtedy, gdy zmiana pliku zostanie udostępniona: trzeba to będzie wykonać osobno.';
