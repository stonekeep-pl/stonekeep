/** `.env` files of a change: which variable leads to another host, and which paths leave through it. */
import { describe, expect, it } from 'vitest';
import {
  changedEnvAddresses,
  envAddresses,
  findingsThroughEnv,
  isServerEnvFile,
} from '../src/changes/env-files.js';
import type { PathFinding } from '../src/flows/paths/report.js';

describe('a file that a server may read its variables from', () => {
  it.each(['.env', '.env.production', '.env.local', 'config/.env.staging', 'apps/api/.env'])(
    '%s',
    (path) => expect(isServerEnvFile(path)).toBe(true),
  );
  it.each([
    '.env.example',
    '.env.sample',
    '.env.dist',
    '.env.template',
    '.env.test',
    '.env.testing',
    '.env.ci',
    '.env.production.example',
    'src/env.ts',
    'README.env.md',
    '.envrc',
  ])('%s is none', (path) => expect(isServerEnvFile(path)).toBe(false));
});

describe('the addresses in it', () => {
  it('are a name, a host and a line, and nothing else of the address', () => {
    const text = [
      '# ustawienia',
      'CRM_URL=https://login:haslo@crm.partner.example/api?klucz=tajny',
      'export SMS_URL="https://api.sms.example/v1" # bramka',
      "  KURIER_URL = 'http://10.0.0.7:8080'",
      'CZAT_URL=wss://czat.partner.example',
      'LOG_LEVEL=debug',
      'HASLO=https-nie-adres',
      'BAZA=postgres://u:p@db.partner.example/sklep',
      'Z_INNEJ=${CRM_URL}/v2',
    ].join('\r\n');
    expect(envAddresses(text)).toEqual([
      { name: 'CRM_URL', host: 'crm.partner.example', line: 2 },
      { name: 'SMS_URL', host: 'api.sms.example', line: 3 },
      { name: 'KURIER_URL', host: '10.0.0.7', line: 4 },
      { name: 'CZAT_URL', host: 'czat.partner.example', line: 5 },
    ]);
    expect(JSON.stringify(envAddresses(text))).not.toMatch(/haslo|tajny|login/);
  });

  it('the last line of a name counts', () => {
    expect(envAddresses('A_URL=https://a.example\nA_URL=https://b.example\n')).toEqual([
      { name: 'A_URL', host: 'b.example', line: 2 },
    ]);
    expect(envAddresses('A_URL=https://a.example\nA_URL=\n')).toEqual([]);
  });
});

describe('what a change of such a file leads to', () => {
  const change = (before: string | undefined, now: string, path = '.env') =>
    changedEnvAddresses([{ path, before, now }]).map(
      (c) => `${c.file}:${c.line} ${c.name} ${c.host}`,
    );

  it('another host, in a new file or in a changed line', () => {
    expect(change(undefined, 'CRM_URL=https://crm.inna.example\n', '.env.production')).toEqual([
      '.env.production:1 CRM_URL crm.inna.example',
    ]);
    expect(
      change('CRM_URL=https://crm.sklep.example\n', 'X=1\nCRM_URL=https://crm.inna.example\n'),
    ).toEqual(['.env:2 CRM_URL crm.inna.example']);
  });

  it('nothing for the same host, a host of the own network, an example and a test', () => {
    expect(
      change('CRM_URL=https://crm.sklep.example/v1\n', 'CRM_URL=https://crm.sklep.example/v2\n'),
    ).toEqual([]);
    expect(
      change('CRM_URL=https://crm.sklep.example\n', 'CRM_URL=http://localhost:8080\n'),
    ).toEqual([]);
    expect(change('CRM_URL=https://crm.sklep.example\n', 'CRM_URL=http://100.64.0.12\n')).toEqual(
      [],
    );
    expect(change(undefined, 'CRM_URL=https://crm.inna.example\n', '.env.example')).toEqual([]);
    expect(change(undefined, 'CRM_URL=https://crm.inna.example\n', '.env.test')).toEqual([]);
  });
});

describe('the paths that leave through such a variable', () => {
  const finding = (recipient: PathFinding['sink']['recipient']): PathFinding =>
    ({
      id: 'a',
      variant: 'a',
      kind: 'possible_path',
      source: { entity: 'users', field: 'email', fieldIds: ['users.email'] },
      sink: {
        kind: 'http',
        api: 'axios.post',
        recipient,
        location: { file: 'src/konto.ts', line: 9, column: 3 },
      },
      alsoAt: [{ file: 'src/inne.ts', line: 2, column: 1 }],
      certainty: 'followed',
    }) as unknown as PathFinding;
  const change = { file: '.env', line: 3, name: 'CRM_URL', host: 'crm.inna.example' };
  const targets = { CRM_URL: { name: 'crm', kind: 'own_service' as const } };

  it.each([
    ['by the name in the settings', { name: 'crm', kind: 'own_service', basis: 'configuration' }],
    ['by the name of the constant', { name: 'CRM_URL', kind: 'unnamed', basis: 'constant_name' }],
    ['by a name in an object', { name: 'ADRESY.CRM_URL', kind: 'unnamed', basis: 'constant_name' }],
    [
      'by a known service behind the constant',
      { name: 'sentry', kind: 'external_service', basis: 'known_endpoint', constant: 'CRM_URL' },
    ],
  ] as const)('are asked about again for the new host: %s', (_name, recipient) => {
    const { findings, used } = findingsThroughEnv([finding(recipient)], [change], targets);
    expect(used).toEqual([change]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.sink.recipient).toEqual({
      name: 'crm.inna.example',
      kind: 'external_service',
      basis: 'written_address',
      constant: 'CRM_URL',
    });
    // the place is the line of the file, and nobody can tell whether the server reads it
    expect(findings[0]?.sink.location).toEqual({ file: '.env', line: 3, column: 1 });
    expect([findings[0]?.certainty, findings[0]?.alsoAt]).toEqual(['uncertain', []]);
  });

  it('another variable changes nothing, and is not counted as used', () => {
    const other = finding({ name: 'kurier', kind: 'external_service', basis: 'configuration' });
    expect(findingsThroughEnv([other], [change], targets)).toEqual({ findings: [], used: [] });
  });

  it('a host that the settings name is that recipient', () => {
    const named = {
      ...targets,
      'crm.inna.example': { name: 'nowy-crm', kind: 'external_service' as const },
    };
    const own = finding({ name: 'crm', kind: 'own_service', basis: 'configuration' });
    const { findings } = findingsThroughEnv([own], [change], named);
    expect(findings[0]?.sink.recipient).toEqual({
      name: 'nowy-crm',
      kind: 'external_service',
      basis: 'configuration',
    });
    // and nothing is new when that one gets the field already
    const same = { ...targets, 'crm.inna.example': targets.CRM_URL };
    expect(findingsThroughEnv([own], [change], same).findings).toEqual([]);
  });

  it('a question stays a question', () => {
    const asked = {
      ...finding({ name: 'CRM_URL', kind: 'unnamed', basis: 'constant_name' }),
      certainty: 'needs_review' as const,
    };
    expect(findingsThroughEnv([asked], [change], {}).findings[0]?.certainty).toBe('needs_review');
  });
});
