/** After `USE` the session must stand in the database of the address, compared as the server compares names. */
import { describe, expect, it } from 'vitest';
import { refusedDatabase, sameDatabase } from '../src/engine/mysql.js';

describe('the database of the session', () => {
  it.each([
    ['sklep', 'sklep', '0', true],
    ['Sklep', 'sklep', '0', false],
    ['Sklep', 'sklep', '1', true],
    ['Sklep', 'sklep', '2', true],
    ['sklep', 'sklep2', '1', false],
    ['sklep', null, '0', false],
    ['sklep', undefined, '1', false],
    ['sklep', 'sklep', undefined, false],
  ] as const)('%s and %s with lower_case_table_names %s: %s', (asked, now, names, same) => {
    expect(sameDatabase(asked, now, names)).toBe(same);
  });
});

describe('the sentence when the server refuses the database', () => {
  const general = /refuses this login the database "sklep".*Nothing was read or changed/;
  const role = /only through a role on a database name with `\\_` or on a pattern/;

  it('MySQL 8.0 with an active role: the cause a shop can act on, and what the other grant costs', () => {
    const text = refusedDatabase('sklep', { version: '8.0.46-0ubuntu0.22.04.6', role: '`r`@`%`' });
    expect(text).toMatch(general);
    expect(text).toMatch(role);
    expect(text).toContain('Give the rights to the login itself and no role');
    expect(text).toContain('any one character');
    expect(text).not.toMatch(/\bIf\b/);
  });

  it.each([
    ['8.0 without an active role', { version: '8.0.46', role: 'NONE' }],
    ['8.0 with no role at all', { version: '8.0.46', role: null }],
    ['8.4 with a role', { version: '8.4.7', role: '`r`@`%`' }],
    ['MariaDB with a role', { version: '10.11.6-MariaDB', role: 'r' }],
  ])('%s: the general sentence only', (_, server) => {
    const text = refusedDatabase('sklep', server);
    expect(text).toMatch(general);
    expect(text).not.toMatch(role);
  });

  it('a version nobody could read: both, the cause with "if"', () => {
    const text = refusedDatabase('sklep', undefined);
    expect(text).toMatch(general);
    expect(text).toMatch(/If this server is MySQL 8\.0 and the rights come through a role/);
  });
});
