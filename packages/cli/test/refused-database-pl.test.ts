/** The refusal of a database in a Polish run: Polish, short sentences, the catch first, each way out on its own line. */
import { describe, expect, it } from 'vitest';
import { refusedDatabase } from '../../core/src/engine/mysql.js';
import { requireEnv } from '../../core/src/engine/context.js';
import { sanitizeDbError } from '../../core/src/engine/sql.js';
import { setAddressVariable, mapProblemPl, noTableRightPl } from '../src/parser-pl.js';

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

describe('any other answer of a server, in Polish', () => {
  /** An answer as the driver gives it: the engine knows it by these fields. */
  const answer = (code: string, more: Record<string, string> = {}): Error =>
    Object.assign(new Error('Key (email)=(ola@sklep.test) is not present'), {
      code,
      severity: 'ERROR',
      ...more,
    });
  const said = (code: string, context: string, more?: Record<string, string>): string =>
    mapProblemPl(sanitizeDbError(answer(code, more), context).message);

  it('an e-mail where the key is a number: the step, the code, and what to give', () => {
    const text = said('22P02', 'subject lock');
    expect(text).toBe(
      'Baza zgłosiła błąd 22P02 (invalid_text_representation) przy blokowaniu wiersza osoby. Wartość nie pasuje do typu kolumny. Najczęściej to klucz osoby podany w innej postaci niż kolumna subject.key z stonekeep.connector.yaml, np. e-mail zamiast numeru. Podaj wartość z tej kolumny.',
    );
    // the same code in a step that takes no key of a person says nothing about the key
    expect(said('22P02', 'copying "opinie"')).toBe(
      'Baza zgłosiła błąd 22P02 (invalid_text_representation) przy kopiowaniu tabeli opinie. Wartość nie pasuje do typu kolumny.',
    );
  });

  it('42883 during a deletion names the table and where to look', () => {
    const text = said('42883', 'delete on "zamowienia"');
    expect(text).toMatch(/^Baza zgłosiła błąd 42883 przy usuwaniu z tabeli zamowienia\. /);
    expect(text).toContain('foreignKeys tej tabeli w stonekeep.connector.yaml');
  });

  it('the names the engine kept are said, and nothing else of the answer', () => {
    const text = said('23503', 'delete on "klienci"', {
      table: 'zamowienia',
      constraint: 'zamowienia_klient_fk',
    });
    expect(text).toBe(
      'Baza zgłosiła błąd 23503 (foreign_key_violation) przy usuwaniu z tabeli klienci. Tabela: zamowienia. Ograniczenie: zamowienia_klient_fk. Wiersza nie da się usunąć ani zmienić, bo wskazuje go inna tabela (klucz obcy).',
    );
    expect(text).not.toContain('ola@sklep.test');
  });

  it.each([
    ['delete', 'przy usuwaniu'],
    ['anonymize', 'przy czyszczeniu danych'],
    ['export', 'przy kopii danych'],
    ['discover', 'przy czytaniu listy tabel'],
    ['detach on "opinie"', 'przy odłączaniu wierszy w tabeli opinie'],
    ['anonymize on "opinie"', 'przy czyszczeniu danych w tabeli opinie'],
    ['a step of tomorrow', 'w kroku „a step of tomorrow”'],
  ])('the step "%s"', (context, step) => {
    // a code nobody listed: said as it came, without a guess about its meaning
    expect(said('XX000', context)).toBe(`Baza zgłosiła błąd XX000 ${step}.`);
  });

  it('a connection that was lost or never made', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
      code: 'ECONNREFUSED',
    });
    const text = mapProblemPl(sanitizeDbError(refused, 'discover').message);
    expect(text).toBe(
      'Nie udało się połączyć z bazą albo połączenie zostało przerwane przy czytaniu listy tabel (ECONNREFUSED). Sprawdź adres bazy w zmiennej środowiskowej STONEKEEP_DATABASE_URL (inną nazwę podaje connection.urlEnv, jeśli jest w stonekeep.connector.yaml), i to, czy serwer działa.',
    );
    expect(text).not.toContain('127.0.0.1');
    // once the connector file was read, the variable that was really used is named, and no key of the file
    try {
      setAddressVariable('SKLEP_BAZA');
      const named = mapProblemPl(sanitizeDbError(refused, 'discover').message);
      expect(named).toContain(
        'Sprawdź adres bazy w zmiennej środowiskowej SKLEP_BAZA, i to, czy serwer działa.',
      );
      expect(named).not.toMatch(/connection\.urlEnv|STONEKEEP_DATABASE_URL/);
    } finally {
      setAddressVariable(undefined);
    }
  });

  it('no sentence of the engine about a server stays in English', () => {
    for (const code of ['22P02', '23505', '23502', '23514', '22001', '40P01', '57014', '42P01'])
      for (const context of ['subject lock', 'delete on "t"', 'mask', 'breach assessment'])
        expect(said(code, context)).not.toMatch(/Database|during|\b(?:the|was|on)\b/);
  });

  it('a sentence that is no answer of a server is left as it is', () => {
    for (const other of [
      'Database errors are rare',
      'A note that mentions Database error 23503 during delete in its middle',
      'Database error during delete',
    ])
      expect(mapProblemPl(other)).toBe(other);
    // the sentences with words of their own keep them
    expect(mapProblemPl('Database error 55P03 (lock_not_available) during delete')).toMatch(
      /^Tabela, której potrzebuje ta operacja, jest zablokowana/,
    );
  });
});

describe('a variable of the environment that is not set', () => {
  const refusal = (name: string, purpose: string): string => {
    try {
      requireEnv({}, name, purpose);
    } catch (error) {
      return mapProblemPl((error as Error).message);
    }
    throw new Error('the engine accepted a variable that is not set');
  };

  it('the address of the database: what is missing and how to give it in both shells', () => {
    const text = refusal('STONEKEEP_DATABASE_URL', 'database URL');
    expect(text.split('\n')).toEqual([
      'Zmienna środowiskowa STONEKEEP_DATABASE_URL (adres bazy) nie jest ustawiona. Ustaw ją w tym terminalu i uruchom polecenie ponownie:',
      "  bash, zsh:   export STONEKEEP_DATABASE_URL='postgresql://login:hasło@serwer:5432/baza'",
      "  PowerShell:  $env:STONEKEEP_DATABASE_URL = 'postgresql://login:hasło@serwer:5432/baza'",
      'Adres bazy MySQL albo MariaDB zaczyna się od mysql://. Nie wpisuj adresu z hasłem do plików projektu.',
    ]);
    expect(text).not.toMatch(/Environment variable|is not set/);
  });

  it('a secret gets no example of an address, and a purpose nobody listed stays as it was said', () => {
    const secret = refusal('MASKA', 'mask secret');
    expect(secret).toContain('Zmienna środowiskowa MASKA (sekret maskowania) nie jest ustawiona.');
    expect(secret).not.toMatch(/postgresql|mysql/);
    expect(secret).toContain('Nie wpisuj sekretu do plików projektu.');
    expect(refusal('X', 'something new')).toContain('Zmienna środowiskowa X (something new)');
  });

  it('a variable that is set stops nothing, and another sentence is left alone', () => {
    expect(requireEnv({ A: 'x' }, 'A', 'database URL')).toBe('x');
    expect(mapProblemPl('Environment variable is a word')).toBe('Environment variable is a word');
  });
});
