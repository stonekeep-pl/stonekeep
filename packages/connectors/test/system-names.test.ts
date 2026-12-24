/** On MySQL and MariaDB the texts name the server; the id of the connector in files stays `postgres`. */
import { describe, expect, it } from 'vitest';
import { describeNextActionPl, systemNamePl } from '../src/index.js';

const MYSQL = [{ connector: 'postgres', database: { server: 'mysql' } }];

describe('the name of a database system', () => {
  it('the next step names MySQL, and PostgreSQL stays as it was', () => {
    const step = {
      code: 'fix_error_and_retry',
      connector: 'postgres',
      resource: 'klienci',
    } as const;
    expect(describeNextActionPl(step, false, MYSQL)).toBe(
      'Usuń przyczynę błędu i uruchom ponownie (MySQL: klienci)',
    );
    expect(
      describeNextActionPl(step, false, [
        { connector: 'postgres', database: { server: 'mariadb' } },
      ]),
    ).toContain('(MariaDB: klienci)');
    expect(describeNextActionPl(step, false, [{ connector: 'postgres' }])).toContain(
      '(postgres: klienci)',
    );
    expect(describeNextActionPl(step)).toContain('(postgres: klienci)');
  });

  it('a damaged list names the connector by its id', () => {
    expect(systemNamePl('postgres', [null, 3, { connector: 'postgres', database: null }])).toBe(
      'postgres',
    );
    expect(
      systemNamePl('postgres', [{ connector: 'postgres', database: { server: 'constructor' } }]),
    ).toBe('postgres');
  });
});
