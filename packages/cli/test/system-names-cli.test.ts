/** request-status names MySQL and MariaDB by the server, in the next step and in what is wrong with a report. */
import { describe, expect, it } from 'vitest';
import type { RequestAssessment } from '@stonekeep/connectors';
import { printRequestAssessment } from '../src/request-status-command.js';

const said = (systems: readonly unknown[]): string => {
  let out = '';
  printRequestAssessment(
    {
      decision: 'open',
      resources: [],
      problems: [
        { code: 'system_missing', connector: 'postgres' },
        { code: 'result_differs', connector: 'postgres', resource: 'klienci' },
      ],
      nextActions: [{ code: 'fix_error_and_retry', connector: 'postgres', resource: 'klienci' }],
    } as unknown as RequestAssessment,
    { stdout: (t: string) => (out += t), stderr: () => undefined, env: {}, cwd: '.' },
    undefined,
    '',
    systems,
  );
  return out;
};

describe('request-status on MySQL and MariaDB', () => {
  it('says MySQL where the report says so, and never the id of the connector', () => {
    const text = said([{ connector: 'postgres', database: { server: 'mysql' } }]);
    expect(text).toContain(
      'Następny krok: Usuń przyczynę błędu i uruchom ponownie (MySQL: klienci)',
    );
    expect(text).toContain('brakuje wyniku systemu, który był w planie: MySQL');
    expect(text).toContain('wynik nie zgadza się z zapisaną oceną: MySQL: klienci');
    expect(text).not.toContain('postgres');
  });

  it('PostgreSQL keeps its texts', () => {
    expect(said([{ connector: 'postgres' }])).toContain('(postgres: klienci)');
  });
});
