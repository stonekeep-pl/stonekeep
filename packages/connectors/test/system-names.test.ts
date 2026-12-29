/** On MySQL and MariaDB the texts name the server; the id of the connector in files stays `postgres`. */
import { describe, expect, it } from 'vitest';
import { describeNextActionPl, runDeletion, systemNamePl } from '../src/index.js';

const MYSQL = [{ connector: 'postgres', database: { server: 'mysql' } }];

describe('the name of a database system', () => {
  it('the next step names MySQL, and PostgreSQL stays as it was', () => {
    const step = {
      code: 'fix_error_and_retry',
      connector: 'postgres',
      resource: 'klienci',
    } as const;
    expect(describeNextActionPl(step, false, '', MYSQL)).toBe(
      'Usuń przyczynę błędu i uruchom ponownie (MySQL: klienci)',
    );
    expect(
      describeNextActionPl(step, false, '', [
        { connector: 'postgres', database: { server: 'mariadb' } },
      ]),
    ).toContain('(MariaDB: klienci)');
    expect(describeNextActionPl(step, false, '', [{ connector: 'postgres' }])).toContain(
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

describe('a database of MySQL or MariaDB that fails', () => {
  const failing = (server: 'mysql' | 'mariadb' | undefined, at: 'lookup' | 'delete') => ({
    ...(server === undefined ? {} : { server }),
    lookupSubject: () =>
      at === 'lookup'
        ? Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:3306'))
        : Promise.resolve({ email: 'synthetic@example.test' }),
    delete: () => Promise.reject(new Error('Database error ER_LOCK_WAIT_TIMEOUT during delete')),
  });
  it.each(['lookup', 'delete'] as const)(
    'is named as the server in the report and in the next step, also when the %s fails',
    async (at) => {
      for (const [server, name] of [
        ['mysql', 'MySQL'],
        ['mariadb', 'MariaDB'],
        [undefined, 'postgres'],
      ] as const) {
        const report = await runDeletion({
          database: failing(server, at),
          saas: [],
          subject: '1',
          mode: 'delete',
          dryRun: false,
        });
        const db = report.connectors.find((c) => c.connector === 'postgres');
        expect([at, server, db?.status]).toEqual([at, server, 'failed']);
        expect(systemNamePl('postgres', report.connectors)).toBe(name);
        const step = report.request.nextActions.find((a) => a.connector === 'postgres');
        expect(step).toBeDefined();
        if (step)
          expect(describeNextActionPl(step, false, '', report.connectors)).toContain(`(${name}`);
      }
    },
  );
});
