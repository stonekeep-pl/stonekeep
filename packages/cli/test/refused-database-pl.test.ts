/** The refusal of a database in a Polish run: Polish, short sentences, the catch first, each way out on its own line. */
import { describe, expect, it } from 'vitest';
import { refusedDatabase } from '../../core/src/engine/mysql.js';
import { mapProblemPl } from '../src/parser-pl.js';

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
