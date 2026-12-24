/** After `USE` the session must stand in the database of the address, compared as the server compares names. */
import { describe, expect, it } from 'vitest';
import { sameDatabase } from '../src/engine/mysql.js';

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
