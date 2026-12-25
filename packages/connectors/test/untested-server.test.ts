/** The refusal of an untested server says which server this is, what is tested, and why this one is not. */
import { describe, expect, it } from 'vitest';
import { refusalsPl } from '../src/orchestrator.js';

const base = {
  table: 'klienci',
  cause: 'not_supported',
  rows: null,
  why: 'server_untested',
} as const;
const TESTED =
  'MySQL 8.4.7 (Windows 64), 8.4.13 (Linux), 8.0.46 (Ubuntu 22.04); MariaDB 11.4.14 (Windows 64, Ubuntu 24.04)';

describe('an untested server', () => {
  it('another version: this server and the tested ones, from the list', () => {
    const [text = ''] = refusalsPl([
      { ...base, untested: { server: 'MySQL 8.0.45 (Ubuntu 22.04)', tested: TESTED } },
    ]);
    expect(text).toContain('MySQL 8.0.45 (Ubuntu 22.04)');
    expect(text).toContain(TESTED);
    expect(text).not.toContain('w systemie Windows');
    expect(text).toContain('Podgląd i kopia danych działają');
  });

  it('a tested version with another setting: the setting, the value here and the proven one', () => {
    const [text = ''] = refusalsPl([
      {
        ...base,
        untested: {
          server: 'MySQL 8.0.46 (Ubuntu 22.04)',
          tested: TESTED,
          setting: { name: 'partial_revokes', here: 'ON', proven: 'OFF' },
        },
      },
    ]);
    expect(text).toContain('MySQL 8.0.46 (Ubuntu 22.04)');
    expect(text).toMatch(/partial_revokes.*ON.*OFF/);
    expect(text).not.toContain(TESTED);
  });

  it('a setting the server does not have is said as such', () => {
    const [text = ''] = refusalsPl([
      {
        ...base,
        untested: {
          server: 'MySQL 8.0.46 (Ubuntu 22.04)',
          tested: TESTED,
          setting: { name: 'log_bin', here: null, proven: 'ON' },
        },
      },
    ]);
    expect(text).toMatch(/log_bin.*brak.*ON/);
  });

  it('a finding of an older version, without the details: no list that could be wrong', () => {
    const [text = ''] = refusalsPl([base]);
    expect(text).toContain('nie sprawdzono');
    expect(text).not.toMatch(/8\.4\.7|11\.4\.14|Windows/);
  });
});
