/**
 * Which server counts as a tested one. Everything is compared exactly, except the last number of a package of a
 * distribution, which changes with every monthly update; that one is left open only for a line that holds the
 * settings of its proof, and only while the server still has them.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SETTINGS,
  serverName,
  testedLine,
  testedList,
  testedRows,
  versionParts,
  whyUntested,
  type TestedServer,
} from '../src/engine/mysql-tested.js';

const PROVED = {
  lower_case_table_names: '0',
  partial_revokes: 'OFF',
  sql_mode: 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES',
  activate_all_roles_on_login: 'OFF',
  mandatory_roles: '',
  log_bin: 'ON',
};
const UBUNTU: TestedServer = {
  version: '8.0.46-0ubuntu0.22.04.6',
  system: 'Linux',
  build: '(Ubuntu)',
  settings: PROVED,
};
const settings = (more: Record<string, string> = {}): Map<string, string> =>
  new Map(Object.entries({ ...PROVED, ...more }));
const server = (version: string, more: Partial<TestedServer> = {}) => ({
  version,
  system: 'Linux',
  build: '(Ubuntu)',
  ...more,
});

describe('a tested server', () => {
  it('reads the parts of a version, and opens only the number of the packager', () => {
    expect(versionParts('8.0.46-0ubuntu0.22.04.6')).toEqual({
      fixed: '8.0.46-0ubuntu0.22.04',
      packager: '6',
    });
    expect(versionParts('10.11.14-MariaDB-0ubuntu0.24.04.1')).toEqual({
      fixed: '10.11.14-MariaDB-0ubuntu0.24.04',
      packager: '1',
    });
    expect(versionParts('10.11.6-MariaDB-0+deb12u1-log')).toEqual({
      fixed: '10.11.6-MariaDB-0+deb12u-log',
      packager: '1',
    });
    // Builds of the makers and of images: nothing is open.
    for (const exact of ['8.4.7', '11.4.14-MariaDB', '11.4.14-MariaDB-ubu2404', '8.0.46-log'])
      expect(versionParts(exact)).toEqual({ fixed: exact, packager: undefined });
  });

  it('the same package after a monthly update, with the settings of the proof', () => {
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.7'), settings(), [UBUNTU])).toBe(UBUNTU);
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.6'), settings(), [UBUNTU])).toBe(UBUNTU);
  });

  it.each([
    ['another upstream version', server('8.0.47-0ubuntu0.22.04.6')],
    ['another release of the distribution', server('8.0.46-0ubuntu0.24.04.6')],
    ['another product', server('8.0.46-MariaDB-0ubuntu0.22.04.6')],
    [
      'another builder',
      server('8.0.46-0ubuntu0.22.04.7', { build: 'MySQL Community Server - GPL' }),
    ],
    ['another system', server('8.0.46-0ubuntu0.22.04.7', { system: 'Win64' })],
    ['a version with no packager', server('8.0.46')],
  ])('%s is not tested', (_, s) => {
    expect(testedLine(s, settings(), [UBUNTU])).toBeUndefined();
  });

  it.each(SETTINGS.map((s) => [s]))('another %s is the ordinary refusal', (name) => {
    const other = settings({ [name]: `${PROVED[name]}X` });
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.7'), other, [UBUNTU])).toBeUndefined();
    // Also on exactly the version of the proof.
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.6'), other, [UBUNTU])).toBeUndefined();
    const missing = settings();
    missing.delete(name);
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.6'), missing, [UBUNTU])).toBeUndefined();
  });

  it('a line without the settings of its proof is compared as a whole, as before', () => {
    const bare: TestedServer = { ...UBUNTU };
    delete bare.settings;
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.6'), settings(), [bare])).toBe(bare);
    expect(testedLine(server('8.0.46-0ubuntu0.22.04.7'), settings(), [bare])).toBeUndefined();
  });

  it('the proof prints the same settings that the program reads', () => {
    const run = readFileSync(
      new URL('../../../tools/mysql-proof/run.mjs', import.meta.url),
      'utf8',
    );
    for (const name of SETTINGS) expect([name, run.includes(`'${name}'`)]).toEqual([name, true]);
  });
});

describe('what the refusal of an untested server says', () => {
  const LIST: TestedServer[] = [
    { version: '8.4.7', system: 'Win64', build: 'MySQL Community Server - GPL' },
    { version: '8.4.13', system: 'Linux', build: 'MySQL Community Server - GPL', settings: PROVED },
    UBUNTU,
    { version: '11.4.14-MariaDB', system: 'Win64', build: 'MariaDB Server' },
    {
      version: '11.4.14-MariaDB-ubu2404',
      system: 'debian-linux-gnu',
      build: 'mariadb.org binary distribution',
    },
    {
      version: '10.11.14-MariaDB-0ubuntu0.24.04.1',
      system: 'debian-linux-gnu',
      build: 'Ubuntu 24.04',
    },
    {
      version: '10.6.28-MariaDB-ubu2004',
      system: 'debian-linux-gnu',
      build: 'mariadb.org binary distribution',
    },
    {
      version: '10.11.20-MariaDB-ubu2204',
      system: 'debian-linux-gnu',
      build: 'mariadb.org binary distribution',
    },
  ];

  it('lists the tested servers short, by product, and readable with eight lines', () => {
    expect(testedList(LIST)).toBe(
      'MySQL 8.4.7 (Windows 64), 8.4.13 (Linux), 8.0.46 (Ubuntu 22.04); MariaDB 11.4.14 (Windows 64, Ubuntu 24.04), 10.11.14 (Ubuntu 24.04), 10.6.28 (Ubuntu 20.04), 10.11.20 (Ubuntu 22.04)',
    );
  });

  it('another version is said as that; a setting other than the proved one is named with both values', () => {
    expect(whyUntested(server('8.0.45-0ubuntu0.22.04.1'), settings(), LIST)).toEqual({});
    expect(
      whyUntested(server('8.0.46-0ubuntu0.22.04.7'), settings({ partial_revokes: 'ON' }), LIST),
    ).toEqual({ setting: { name: 'partial_revokes', here: 'ON', proven: 'OFF' } });
    const missing = settings();
    missing.delete('log_bin');
    expect(whyUntested(server('8.0.46-0ubuntu0.22.04.6'), missing, LIST)).toEqual({
      setting: { name: 'log_bin', here: null, proven: 'ON' },
    });
    // Both differ: the version first.
    expect(
      whyUntested(server('8.0.47-0ubuntu0.22.04.6'), settings({ sql_mode: '' }), LIST),
    ).toEqual({});
  });

  it('names a server as the list does', () => {
    expect(serverName({ version: '8.0.46-0ubuntu0.22.04.6', system: 'Linux' })).toBe(
      'MySQL 8.0.46 (Ubuntu 22.04)',
    );
    expect(serverName({ version: '11.4.14-MariaDB', system: 'Win64' })).toBe(
      'MariaDB 11.4.14 (Windows 64)',
    );
  });

  it('the table of docs/mysql.md lists exactly the tested servers', () => {
    const docs = readFileSync(new URL('../../docs/mysql.md', import.meta.url), 'utf8');
    const start = docs.indexOf('| Serwer');
    const rows = docs.slice(start).split('\n').slice(2);
    const end = rows.findIndex((l) => !l.startsWith('|'));
    const table = rows.slice(0, end < 0 ? undefined : end).map((l) =>
      l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
    expect(table).toEqual(testedRows().map((r) => [r.product, r.version, r.system]));
  });
});
