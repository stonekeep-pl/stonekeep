/** The refusal of a database in a Polish run: Polish, short sentences, the catch first, each way out on its own line. */
import { describe, expect, it } from 'vitest';
import { refusedDatabase } from '../../core/src/engine/mysql.js';
import { mapProblemPl, noTableRightPl } from '../src/parser-pl.js';

describe('a database the server refuses, in Polish', () => {
  it('MySQL 8.0 with an active role', () => {
    const text = mapProblemPl(refusedDatabase('sklep_1', { version: '8.0.46', role: '`r`@`%`' }));
    expect(text).toMatch(/^Serwer nie wpuszcza tego loginu do bazy "sklep_1"/);
    expect(text).toContain('Niczego nie odczytano ani nie zmieniono.');
    const ways = text.split('\n').filter((l) => l.startsWith('- '));
    expect(ways).toEqual([
      expect.stringContaining(
        'odbierz loginowi rolę (albo wyłącz ją jako domyślną) i nadaj prawa wprost',
      ),
      expect.stringContaining('MySQL 8.4'),
      expect.stringContaining('dowolny jeden znak'),
    ]);
    expect(text.indexOf('nie wejdzie')).toBeLessThan(text.indexOf('- '));
    expect(text).not.toMatch(/[A-Z][a-z]+ (?:the|this|login|role) /);
  });

  it('the general sentence, and both with "jeśli" where the version is not known', () => {
    expect(mapProblemPl(refusedDatabase('sklep', { version: '8.4.7', role: null }))).toBe(
      'Serwer nie wpuszcza tego loginu do bazy "sklep" (ER_DBACCESS_DENIED_ERROR). Niczego nie odczytano ani nie zmieniono. Sprawdź prawa tego loginu, także te, które ma przez rolę.',
    );
    const maybe = mapProblemPl(refusedDatabase('sklep', undefined));
    expect(maybe).toContain('Jeśli to MySQL 8.0, a login ma rolę');
    expect(maybe.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(3);
  });
});

describe('a table that another session holds', () => {
  it.each([
    ['Database error ER_LOCK_WAIT_TIMEOUT during delete, table "notatki"', 'Tabela notatki'],
    ['Database error ER_LOCK_NOWAIT during delete, table "notatki"', 'Tabela notatki'],
    ['Database error 55P03 (lock_not_available) during delete, table "notatki"', 'Tabela notatki'],
    [
      'Database error 55P03 (lock_not_available) during delete',
      'Tabela, której potrzebuje ta operacja,',
    ],
    ['Database error ER_LOCK_WAIT_TIMEOUT during export', 'Tabela, której potrzebuje ta operacja,'],
  ])('%s: in Polish, the same words on PostgreSQL, MySQL and MariaDB', (message, table) => {
    const said = mapProblemPl(message);
    expect(said).toBe(
      `${table} jest zablokowana przez inną sesję bazy danych, która nie zwolniła blokady w wyznaczonym czasie. Niczego nie zmieniono. Spróbuj ponownie później, gdy tamta sesja skończy pracę (zamknie transakcję albo zwolni LOCK TABLES).`,
    );
  });
});

describe('a server that does not keep derived_condition_pushdown=off', () => {
  it('is named as it answered, and the way out is said in Polish', () => {
    const said = mapProblemPl(
      'The server MySQL 8.0.46-0ubuntu0.24.04.1 did not keep derived_condition_pushdown=off for this connection. With it on, MySQL left out a row of a search (measured on 8.4.7 and 8.0.46). A proxy or a pool of connections can drop the settings of a session: connect to the server directly. Nothing was read or changed.',
    );
    expect(said).toBe(
      'Serwer MySQL 8.0.46-0ubuntu0.24.04.1 nie zachował dla tego połączenia ustawienia derived_condition_pushdown=off. Gdy ta optymalizacja jest włączona, MySQL pomijał w wyszukiwaniu wiersz, który był w tabeli (zmierzone na 8.4.7 i 8.0.46). Ustawienia sesji gubi zwykle pośrednik albo pula połączeń (proxy, pooler): połącz się z serwerem bezpośrednio. Niczego nie odczytano ani nie zmieniono.',
    );
    expect(said).not.toMatch(/8\.4\.7 \(|MySQL 8\.4\.7 left/);
  });
});

describe('a right that MySQL or MariaDB says is missing', () => {
  it('names the right the server named, the table, and a GRANT line of these servers', () => {
    const read = noTableRightPl(
      'Database error ER_TABLEACCESS_DENIED_ERROR during delete, table "opinie", command "SELECT"',
    );
    expect(read).toContain(
      'Baza odmówiła dostępu (ER_TABLEACCESS_DENIED_ERROR): ten login nie może czytać całych wierszy tabeli opinie.',
    );
    expect(read).toContain("GRANT SELECT ON baza.opinie TO 'login'@'host'");
    expect(read).toContain('MySQL i MariaDB nie pokazują wcale');
    expect(read).not.toContain('program pomija, nazywa');
    const gone = noTableRightPl(
      'Database error ER_TABLEACCESS_DENIED_ERROR during delete on "pozycje", table "pozycje", command "DELETE"',
    );
    expect(gone).toContain('temu loginowi brakuje prawa DELETE do tabeli pozycje.');
    expect(gone).toContain("GRANT DELETE ON baza.pozycje TO 'login'@'host'");
    // Without a word of the server a dry run can only have needed to read; otherwise no right is guessed.
    expect(
      noTableRightPl('Database error ER_COLUMNACCESS_DENIED_ERROR during export', true),
    ).toContain('ten login nie może czytać całych wierszy jednej z tabel');
    expect(noTableRightPl('Database error ER_COLUMNACCESS_DENIED_ERROR during delete')).toContain(
      'brakuje jednego z praw',
    );
    // PostgreSQL keeps its own sentences.
    expect(noTableRightPl('Database error 42501 during copying, table "opinie"')).toContain(
      'GRANT SELECT ON opinie TO rola',
    );
  });
});
