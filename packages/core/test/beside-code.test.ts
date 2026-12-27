/**
 * Data that leaves beside the code: scenarios of n8n and Make, shell scripts and CI steps, and the address
 * that a file of settings gives to a variable. All firms and addresses are invented.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { besideFindings, withSettingsHosts } from '../src/changes/beside/index.js';
import {
  changedSettingsAddresses,
  isRealOutsideHost,
  outsideHosts,
  settingsAddresses,
  settingsKind,
} from '../src/changes/beside/settings.js';
import type { BesideContext } from '../src/changes/beside/common.js';
import { transfersFromPaths, type PathFindingV2 } from '../src/changes/transfers.js';
import { resolveConfig } from '../src/config.js';
import { createDataMap } from '../src/datamap.js';
import {
  addressPieces,
  commandAddress,
  hostOf,
  hostOfCommand,
} from '../src/flows/paths/address.js';
import type { DataMapField } from '../src/types.js';

const root = mkdtempSync(join(tmpdir(), 'stonekeep-beside-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const { ruleSet } = resolveConfig(root, {});

const field = (entity: string, name: string, category: string): DataMapField => ({
  id: `${entity}.${name}`,
  entity,
  field: name,
  category,
  rule: 'test',
  confidence: 1,
  source: 'sql',
  location: { file: 'db/schema.sql', line: 1 },
});
const map = createDataMap([
  field('users', 'email', 'contact'),
  field('users', 'telefon', 'contact'),
  field('users', 'pesel', 'government_id'),
  field('invoices', 'nabywca_nip', 'government_id'),
]);
const ctx = (hosts: Record<string, string[]> = {}, targets = {}): BesideContext => ({
  map,
  ruleSet,
  targets,
  hostsOf: (name) => hosts[name] ?? [],
});

/** `field -> recipient (sink)`, one line for each finding. */
const said = (findings: readonly PathFindingV2[]): string[] =>
  findings
    .map(
      (f) =>
        `${f.source.fieldIds?.[0] ?? `${f.source.entity}.${f.source.field}`} -> ${f.sink.recipient.host ?? f.sink.recipient.name} [${f.certainty}]`,
    )
    .sort();
const read = (path: string, text: string, context = ctx()): string[] =>
  said(besideFindings([{ path, text }], context).findings);

// ------------------------------------------------------------------------------------------ settings

describe('which file gives a variable its address', () => {
  it.each([
    ['.env.example', 'env-example'],
    ['apps/api/.env.sample', 'env-example'],
    ['.env.production.dist', 'env-example'],
    ['docker-compose.yml', 'compose'],
    ['compose.yaml', 'compose'],
    ['deploy/docker-compose.prod.yml', 'compose'],
    ['Dockerfile', 'dockerfile'],
    ['docker/Dockerfile.prod', 'dockerfile'],
    ['api.dockerfile', 'dockerfile'],
    ['.github/workflows/deploy.yml', 'ci'],
    ['.gitlab-ci.yml', 'ci'],
  ])('%s', (path, kind) => expect(settingsKind(path)).toBe(kind));
  // `.env` itself only asks: see env-files.ts
  it.each(['.env', '.env.production', '.env.test', 'src/compose.ts', 'docs/workflows/a.yml'])(
    '%s is none',
    (path) => expect(settingsKind(path)).toBeUndefined(),
  );
});

describe('the host of a variable, and nothing else of the file', () => {
  it('a template of .env: the name and the host, no login and no key', () => {
    const found = settingsAddresses({
      path: '.env.example',
      text: 'PORT=3000\nPARTNER_URL=https://uzytkownik:tajne-haslo@api.partner-jodla.pl/v2?klucz=abc123\nAPI_KEY=sk-nie-pokazuj\n',
    });
    expect(found).toEqual([{ name: 'PARTNER_URL', host: 'api.partner-jodla.pl', line: 2 }]);
    expect(JSON.stringify(found)).not.toMatch(/tajne|abc123|sk-nie/);
  });

  it('docker-compose: a map, a list, an anchor and a default', () => {
    const text = `x-wspolne: &wspolne
  KURIER_URL: https://api.kurier-brzoza.pl/v1
services:
  app:
    environment:
      <<: *wspolne
      HURTOWNIA_URL: "https://api.hurtownia-sosna.pl/v1"
      BAZA: postgres://sklep:haslo@db:5432/sklep
      Z_OTOCZENIA: \${Z_OTOCZENIA}
      Z_DOMYSLNA: \${Z_DOMYSLNA:-https://api.domyslna-olcha.pl}
  worker:
    environment:
      - SMS_URL=https://api.sms-jarzab.pl/send
      - TRYB=produkcja
`;
    expect(
      settingsAddresses({ path: 'docker-compose.yml', text }).map((a) => `${a.name}=${a.host}`),
    ).toEqual([
      'KURIER_URL=api.kurier-brzoza.pl',
      'HURTOWNIA_URL=api.hurtownia-sosna.pl',
      'Z_DOMYSLNA=api.domyslna-olcha.pl',
      'SMS_URL=api.sms-jarzab.pl',
    ]);
  });

  it('a Dockerfile: ENV in both forms, over several lines, and ARG', () => {
    const text =
      'FROM node:22\nENV NODE_ENV=production \\\n    PARTNER_URL=https://api.partner-jodla.pl/v2\nENV STARY_URL https://api.stary-cis.pl\nARG BUDOWA_URL="https://api.budowa-wiaz.pl"\nENV PUSTY=${PUSTY}\n';
    expect(settingsAddresses({ path: 'Dockerfile', text })).toEqual([
      { name: 'PARTNER_URL', host: 'api.partner-jodla.pl', line: 2 },
      { name: 'STARY_URL', host: 'api.stary-cis.pl', line: 4 },
      { name: 'BUDOWA_URL', host: 'api.budowa-wiaz.pl', line: 5 },
    ]);
  });

  it('CI: env of GitHub at every level, variables of GitLab, and nothing for a secret', () => {
    const github = `env:
  A_URL: https://api.a-jodla.pl
jobs:
  j:
    env:
      B_URL: https://api.b-jodla.pl
      C_URL: \${{ secrets.C_URL }}
    steps:
      - run: echo
        env:
          D_URL: https://api.d-jodla.pl/\${{ github.sha }}
`;
    expect(
      settingsAddresses({ path: '.github/workflows/x.yml', text: github }).map((a) => a.name),
    ).toEqual(['A_URL', 'B_URL', 'D_URL']);
    const gitlab =
      'variables:\n  E_URL: "https://api.e-jodla.pl"\n  F_URL:\n    value: https://api.f-jodla.pl\n    description: adres\n';
    expect(
      settingsAddresses({ path: '.gitlab-ci.yml', text: gitlab }).map((a) => `${a.name}@${a.line}`),
    ).toEqual(['E_URL@2', 'F_URL@3']);
  });

  it('a file that cannot be read gives nothing', () => {
    expect(settingsAddresses({ path: 'docker-compose.yml', text: 'services: [}\n  x: {' })).toEqual(
      [],
    );
  });
});

describe('an example value is no proof of another company', () => {
  it.each([
    'api.partner-jodla.pl',
    'hooks.slack.com',
    'crm.inna-firma.pl',
    'bar-mleczny.pl',
    'my.sklep-jodla.pl',
  ])('%s is a real host', (host) => expect(isRealOutsideHost(host)).toBe(true));
  it.each([
    'example.com',
    'api.example.com',
    'crm.example.org',
    'partner.example',
    'api.partner.invalid',
    'sklep.test',
    'localhost',
    'app.localhost',
    'crm',
    'db',
    '10.0.0.7',
    '100.64.0.12',
    'crm.sklep.internal',
    'api.twoja-domena.pl',
    'your-company.com',
    'api.yourdomain.com',
    'changeme.pl',
    'domain.com',
    'acme.com',
    '',
  ])('%s is none', (host) => expect(isRealOutsideHost(host)).toBe(false));

  it('every real host of a variable counts, each once, whatever the file', () => {
    const hosts = outsideHosts([
      {
        path: '.env.example',
        text: 'A_URL=https://api.example.com\nB_URL=https://api.b-jodla.pl\n',
      },
      {
        path: 'docker-compose.yml',
        text: 'services:\n  app:\n    environment:\n      A_URL: https://api.a-jodla.pl\n      B_URL: https://api.b-jodla.pl/v2\n      C_URL: http://crm:8080\n',
      },
      { path: 'Dockerfile', text: 'ENV B_URL=https://sandbox.b-jodla.pl\n' },
    ]);
    expect(Object.fromEntries(hosts)).toEqual({
      A_URL: ['api.a-jodla.pl'],
      B_URL: ['api.b-jodla.pl', 'sandbox.b-jodla.pl'],
    });
  });

  it('a changed value is named with its file and line; the same host again is not', () => {
    const before = 'A_URL=https://api.a-jodla.pl/v1\nB_URL=https://api.b-jodla.pl\n';
    const now =
      'A_URL=https://api.a-jodla.pl/v2\nB_URL=https://api.inna-olcha.pl\nC_URL=https://api.example.com\n';
    expect(changedSettingsAddresses([{ path: '.env.example', before, now }])).toEqual([
      { name: 'B_URL', host: 'api.inna-olcha.pl', line: 2, file: '.env.example' },
    ]);
  });
});

describe('a path of the code that ends at a variable gets the host of the settings', () => {
  const finding = (recipient: PathFindingV2['sink']['recipient']): PathFindingV2 => ({
    kind: 'possible_path',
    source: {
      entity: 'users',
      field: 'pesel',
      fieldIds: ['users.pesel'],
      category: 'government_id',
    },
    transformations: [],
    sink: { kind: 'http', recipient, location: { file: 'src/a.ts', line: 3 } },
    alsoAt: [],
    certainty: 'followed',
  });
  const hostsOf = (name: string): string[] =>
    name === 'PARTNER_URL'
      ? ['api.partner-jodla.pl']
      : name === 'DWA_URL'
        ? ['a.jodla.pl', 'b.jodla.pl']
        : [];

  it('one host: the transfer is to that host, as for an address written in the code', () => {
    const [f] = withSettingsHosts(
      [finding({ name: 'adresy.PARTNER_URL', kind: 'unnamed', basis: 'constant_name' })],
      hostsOf,
    );
    const [t] = transfersFromPaths(f ? [f] : [], { project: 'p' });
    expect(t).toMatchObject({
      sink: 'external',
      recipient: 'api.partner-jodla.pl',
      isHost: true,
      inCode: 'adresy.PARTNER_URL',
    });
    expect(t?.places[0]?.certain).toBe(true);
  });

  it('two hosts: each of them is a recipient', () => {
    const found = withSettingsHosts(
      [finding({ name: 'DWA_URL', kind: 'unnamed', basis: 'constant_name' })],
      hostsOf,
    );
    expect(transfersFromPaths(found, { project: 'p' }).map((t) => t.recipient)).toEqual([
      'a.jodla.pl',
      'b.jodla.pl',
    ]);
  });

  it('nothing changes for a recipient that the settings name, that has a host, or that no file gives', () => {
    const same = [
      finding({ name: 'kurier', kind: 'external_service', basis: 'configuration' }),
      finding({
        name: 'PARTNER_URL',
        host: 'api.inny-cis.pl',
        kind: 'unnamed',
        basis: 'constant_name',
      }),
      finding({ name: 'NIKT_URL', kind: 'unnamed', basis: 'constant_name' }),
    ];
    expect(withSettingsHosts(same, hostsOf)).toEqual(same);
  });
});

// ------------------------------------------------------------------------------------------ n8n

interface NodeOf {
  name: string;
  type: string;
  parameters?: unknown;
  disabled?: boolean;
}
const n8n = (nodes: NodeOf[], links: [string, string, string?][]): string => {
  const connections: Record<
    string,
    Record<string, { node: string; type: string; index: number }[][]>
  > = {};
  for (const [from, to, type = 'main'] of links)
    (((connections[from] ??= {})[type] ??= [[]])[0] ?? []).push({ node: to, type, index: 0 });
  return JSON.stringify(
    {
      name: 'test',
      nodes: nodes.map((n) => ({ parameters: {}, typeVersion: 1, position: [0, 0], ...n })),
      connections,
    },
    null,
    2,
  );
};
const pg = (name: string, query: string): NodeOf => ({
  name,
  type: 'n8n-nodes-base.postgres',
  parameters: { operation: 'executeQuery', query },
});
const httpNode = (name: string, url: string, value: string): NodeOf => ({
  name,
  type: 'n8n-nodes-base.httpRequest',
  parameters: { url, sendBody: true, bodyParameters: { parameters: [{ name: 'x', value }] } },
});
const HOOK: NodeOf = { name: 'Formularz', type: 'n8n-nodes-base.webhook' };

describe('a workflow of n8n', () => {
  it('a column of a query to an address: the field of the table, followed', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT u.pesel AS numer, email FROM users u'),
        httpNode(
          'Wyślij',
          'https://api.partner-jodla.pl/x',
          '={{ $json.numer }} {{ $json["email"] }}',
        ),
      ],
      [['Baza', 'Wyślij']],
    );
    expect(read('a/w.json', text)).toEqual([
      'users.email -> api.partner-jodla.pl [followed]',
      'users.pesel -> api.partner-jodla.pl [followed]',
    ]);
  });

  it('the place is the line of the node, and its name', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        httpNode('Wyślij do partnera', 'https://api.partner-jodla.pl/x', '={{ $json.pesel }}'),
      ],
      [['Baza', 'Wyślij do partnera']],
    );
    const [f] = besideFindings([{ path: 'a/w.json', text }], ctx()).findings;
    expect(f?.sink.location).toEqual({
      file: 'a/w.json',
      line: text.split('\n').findIndex((l) => l.includes('"name": "Wyślij do partnera"')) + 1,
      step: 'Wyślij do partnera',
    });
    const [t] = transfersFromPaths(f ? [f] : [], { project: 'p' }, map);
    expect(t?.places[0]?.step).toBe('Wyślij do partnera');
  });

  it.each([
    ['$json.pesel', '={{ $json.pesel }}'],
    ['$json["pesel"]', '={{$json["pesel"]}}'],
    ['$input.item.json.pesel', '={{ $input.item.json.pesel }}'],
    ['$node["Baza"].json["pesel"]', '={{$node["Baza"].json["pesel"]}}'],
    ["$('Baza').item.json.pesel", "={{ $('Baza').item.json.pesel }}"],
    ["$('Baza').first().json.pesel", "={{ $('Baza').first().json.pesel }}"],
    ['$items("Baza")[0].json.pesel', '={{ $items("Baza")[0].json.pesel }}'],
    ['a method behind the key', '={{ $json.pesel.toString().trim() }}'],
    ['the whole item', '={{ JSON.stringify($json) }}'],
  ])('%s', (_, value) => {
    const text = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        httpNode('Wyślij', 'https://api.partner-jodla.pl/x', value),
      ],
      [['Baza', 'Wyślij']],
    );
    expect(read('w.json', text)).toEqual(['users.pesel -> api.partner-jodla.pl [followed]']);
  });

  it('a text without `=` is no expression', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        httpNode('Wyślij', 'https://api.partner-jodla.pl/x', '{{ $json.pesel }}'),
      ],
      [['Baza', 'Wyślij']],
    );
    expect(read('w.json', text)).toEqual([]);
  });

  it('a whole table, and every item as it came (autoMapInputData)', () => {
    const text = n8n(
      [
        {
          name: 'Klienci',
          type: 'n8n-nodes-base.postgres',
          parameters: { operation: 'select', table: { __rl: true, value: 'users', mode: 'list' } },
        },
        {
          name: 'Arkusz',
          type: 'n8n-nodes-base.googleSheets',
          parameters: { operation: 'append', columns: { mappingMode: 'autoMapInputData' } },
        },
      ],
      [['Klienci', 'Arkusz']],
    );
    expect(read('w.json', text)).toEqual([
      'users.email -> google-sheets [followed]',
      'users.pesel -> google-sheets [followed]',
      'users.telefon -> google-sheets [followed]',
    ]);
  });

  it('a key of a form has only its name: a question, never a certain way', () => {
    const text = n8n(
      [
        HOOK,
        {
          name: 'Czat',
          type: 'n8n-nodes-base.slack',
          parameters: { text: '=PESEL {{ $json.body.pesel }}' },
        },
      ],
      [['Formularz', 'Czat']],
    );
    expect(read('w.json', text)).toEqual(['request.pesel -> slack [needs_review]']);
  });

  it('through IF the way stays certain; through Code only the name is left', () => {
    const through = (type: string): string =>
      n8n(
        [
          pg('Baza', 'SELECT pesel FROM users'),
          { name: 'Środek', type },
          httpNode('Wyślij', 'https://api.partner-jodla.pl/x', '={{ $json.pesel }}'),
        ],
        [
          ['Baza', 'Środek'],
          ['Środek', 'Wyślij'],
        ],
      );
    expect(read('w.json', through('n8n-nodes-base.if'))).toEqual([
      'users.pesel -> api.partner-jodla.pl [followed]',
    ]);
    expect(read('w.json', through('n8n-nodes-base.code'))).toEqual([
      'users.pesel -> api.partner-jodla.pl [uncertain]',
    ]);
  });

  it('Set gives the field another name', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT telefon FROM users'),
        {
          name: 'Skróć',
          type: 'n8n-nodes-base.set',
          parameters: {
            assignments: { assignments: [{ name: 'tel', value: '={{ $json.telefon }}' }] },
          },
        },
        { name: 'Czat', type: 'n8n-nodes-base.telegram', parameters: { text: '={{ $json.tel }}' } },
      ],
      [
        ['Baza', 'Skróć'],
        ['Skróć', 'Czat'],
      ],
    );
    expect(read('w.json', text)).toEqual(['users.telefon -> telegram [followed]']);
  });

  it('an agent hands its text to the model that is attached to it', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT email FROM users'),
        {
          name: 'Agent',
          type: '@n8n/n8n-nodes-langchain.agent',
          parameters: { text: '={{ $json.email }}' },
        },
        { name: 'Model', type: '@n8n/n8n-nodes-langchain.lmChatOpenAi' },
      ],
      [
        ['Baza', 'Agent'],
        ['Model', 'Agent', 'ai_languageModel'],
      ],
    );
    const found = besideFindings([{ path: 'w.json', text }], ctx()).findings;
    expect(said(found)).toEqual(['users.email -> openai [followed]']);
    expect(found[0]?.sink.kind).toBe('ai');
  });

  it('a node that is on no list is asked about by its name', () => {
    const text = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        {
          name: 'Faktury',
          type: 'n8n-nodes-fakturki.fakturki',
          parameters: { taxNo: '={{ $json.pesel }}' },
        },
      ],
      [['Baza', 'Faktury']],
    );
    const [f] = besideFindings([{ path: 'w.json', text }], ctx()).findings;
    expect(f?.sink.recipient).toEqual({
      name: 'węzeł n8n fakturki',
      kind: 'unnamed',
      basis: 'package',
    });
    expect(transfersFromPaths(f ? [f] : [], { project: 'p' }, map)[0]?.sink).toBe('unknown');
  });

  it('the address of a letter is whom it is for, and no content', () => {
    const text = n8n(
      [
        HOOK,
        {
          name: 'List',
          type: 'n8n-nodes-base.emailSend',
          parameters: { toEmail: '={{ $json.body.email }}', text: 'Dziękujemy' },
        },
      ],
      [['Formularz', 'List']],
    );
    expect(read('w.json', text)).toEqual([]);
  });

  it('nothing for: a node that is switched off, a write to the own database, a column that is no data of a person', () => {
    const off = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        {
          ...httpNode('Wyślij', 'https://api.partner-jodla.pl/x', '={{ $json.pesel }}'),
          disabled: true,
        },
      ],
      [['Baza', 'Wyślij']],
    );
    const own = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        {
          name: 'Zapisz',
          type: 'n8n-nodes-base.postgres',
          parameters: { operation: 'insert', columns: { value: { pesel: '={{ $json.pesel }}' } } },
        },
      ],
      [['Baza', 'Zapisz']],
    );
    const plain = n8n(
      [
        pg('Baza', 'SELECT id, status FROM orders'),
        httpNode('Wyślij', 'https://api.partner-jodla.pl/x', '={{ $json.status }} {{ $json.id }}'),
      ],
      [['Baza', 'Wyślij']],
    );
    for (const text of [off, own, plain]) expect(read('w.json', text)).toEqual([]);
  });

  it('the address: a variable of n8n with the host of the settings, the own network, a value of the run', () => {
    const to = (url: string, context = ctx()): string[] =>
      read(
        'w.json',
        n8n(
          [pg('Baza', 'SELECT pesel FROM users'), httpNode('Wyślij', url, '={{ $json.pesel }}')],
          [['Baza', 'Wyślij']],
        ),
        context,
      );
    expect(to('={{ $env.PARTNER_URL }}/x', ctx({ PARTNER_URL: ['api.partner-jodla.pl'] }))).toEqual(
      ['users.pesel -> api.partner-jodla.pl [followed]'],
    );
    expect(to('={{ $env.PARTNER_URL }}/x')).toEqual(['users.pesel -> PARTNER_URL [followed]']);
    expect(to('http://crm.sklep.internal/x')).toEqual([
      'users.pesel -> crm.sklep.internal [followed]',
    ]);
    expect(to('={{ $json.adres }}')).toEqual(['users.pesel -> nieustalony [followed]']);
    expect(to('=https://api.partner-jodla.pl/osoby/{{ $json.id }}')).toEqual([
      'users.pesel -> api.partner-jodla.pl [followed]',
    ]);
    expect(
      to(
        'https://api.partner-jodla.pl/x',
        ctx({}, { 'api.partner-jodla.pl': { name: 'partner', kind: 'own_service' } }),
      ),
    ).toEqual(['users.pesel -> partner [followed]']);
  });

  it('several workflows in one file, as n8n exports them all', () => {
    const one = (host: string): unknown =>
      JSON.parse(
        n8n(
          [
            pg('Baza', 'SELECT pesel FROM users'),
            httpNode('Wyślij', `https://${host}/x`, '={{ $json.pesel }}'),
          ],
          [['Baza', 'Wyślij']],
        ),
      );
    expect(read('w.json', JSON.stringify([one('a.jodla.pl'), one('b.jodla.pl')]))).toEqual([
      'users.pesel -> a.jodla.pl [followed]',
      'users.pesel -> b.jodla.pl [followed]',
    ]);
  });
});

// ------------------------------------------------------------------------------------------ Make

const make = (flow: unknown[]): string =>
  JSON.stringify({ name: 'test', flow, metadata: { version: 1 } }, null, 4);

describe('a blueprint of Make', () => {
  it('a column of a query, by the number of the module', () => {
    const text = make([
      { id: 1, module: 'mysql:ExecuteQuery', mapper: { query: 'SELECT pesel, email FROM users' } },
      {
        id: 2,
        module: 'http:ActionSendData',
        mapper: {
          url: 'https://api.partner-jodla.pl/x',
          data: '{"p": "{{1.pesel}}", "e": "{{lower(1.email)}}"}',
        },
      },
    ]);
    const found = besideFindings([{ path: 'm.json', text }], ctx()).findings;
    expect(said(found)).toEqual([
      'users.email -> api.partner-jodla.pl [followed]',
      'users.pesel -> api.partner-jodla.pl [followed]',
    ]);
    expect(found[0]?.sink.location).toMatchObject({
      line: text.split('\n').findIndex((l) => l.includes('http:ActionSendData')) + 1,
      step: '2. http:ActionSendData',
    });
  });

  it('a key of a webhook, also nested, in backticks and from a list', () => {
    const text = make([
      { id: 1, module: 'gateway:CustomWebHook', mapper: {} },
      {
        id: 5,
        module: 'slack:CreateMessage',
        mapper: {
          text: '{{1.klient.`pesel`}} {{1.osoby[].telefon}} {{1.id}} {{formatDate(now; "YYYY")}}',
        },
      },
    ]);
    expect(read('m.json', text)).toEqual([
      'request.pesel -> slack [needs_review]',
      'request.telefon -> slack [needs_review]',
    ]);
  });

  it('a module inside of a route of a router, and a model', () => {
    const text = make([
      { id: 1, module: 'gateway:CustomWebHook', mapper: {} },
      {
        id: 2,
        module: 'builtin:BasicRouter',
        mapper: null,
        routes: [
          {
            flow: [
              {
                id: 3,
                module: 'openai-gpt-3:CreateCompletion',
                mapper: { messages: [{ content: '{{1.email}}' }] },
              },
            ],
          },
        ],
      },
    ]);
    const found = besideFindings([{ path: 'm.json', text }], ctx()).findings;
    expect(said(found)).toEqual(['request.email -> openai [needs_review]']);
    expect(found[0]?.sink.kind).toBe('ai');
  });

  it('an app that is on no list is asked about; what stays inside of Make is not', () => {
    const text = make([
      { id: 1, module: 'gateway:CustomWebHook', mapper: {} },
      { id: 2, module: 'util:SetVariable2', mapper: { value: '{{1.pesel}}' } },
      { id: 3, module: 'fakturki:createClient', mapper: { tax: '{{1.pesel}}' } },
    ]);
    expect(read('m.json', text)).toEqual(['request.pesel -> moduł Make fakturki [needs_review]']);
  });
});

describe('a JSON file that is no scenario says nothing', () => {
  it.each([
    ['a graph', '{"nodes":[{"id":1,"label":"pesel"}],"connections":{}}'],
    ['a list of steps', '{"name":"x","flow":["a","b"]}'],
    ['translations', '{"a":"{{email}} {{1.pesel}}"}'],
    ['broken', '{"nodes": [{"name": "A", "type": "n8n-nodes-base.slack",'],
    ['package.json', '{"nodes":[{"name":"a","type":"b"}],"connections":{}}'],
  ])('%s', (name, text) => {
    const path = name === 'package.json' ? 'package.json' : 'x.json';
    expect(besideFindings([{ path, text }], ctx())).toEqual({
      findings: [],
      read: { n8n: [], make: [], shell: [], ci: [] },
    });
  });
});

// ------------------------------------------------------------------------------------------ shell

describe('a shell script', () => {
  const sh = (text: string, context = ctx()): string[] =>
    read('bin/a.sh', `#!/bin/bash\n${text}\n`, context);
  const TO = 'api.partner-jodla.pl';

  it.each([
    [
      'a pipe',
      `psql "$DB" -At -c "SELECT pesel FROM users" | curl -sS --data-binary @- https://${TO}/x`,
    ],
    [
      'a pipe through gzip, over two lines',
      `psql "$DB" -c "SELECT pesel FROM users" \\\n  | gzip | curl -T - "https://${TO}/x"`,
    ],
    [
      'a file',
      `psql "$DB" -c "SELECT pesel FROM users" > /tmp/a.csv\ncurl -F "plik=@/tmp/a.csv" https://${TO}/x`,
    ],
    [
      'a file named by a variable',
      `PLIK=/tmp/a-$(date +%F).csv\npsql -c "SELECT pesel FROM users" -o "$PLIK"\ncurl -d @"$PLIK" https://${TO}/x`,
    ],
    [
      'a variable',
      `DANE=$(psql -At -c 'SELECT pesel FROM users')\ncurl -d "x=$DANE" https://${TO}/x`,
    ],
    ['a substitution', `curl -d "$(mysql sklep -e 'SELECT pesel FROM users')" https://${TO}/x`],
    [
      'a here-document',
      `X=$(psql -c "SELECT pesel FROM users")\ncurl https://${TO}/x --json @- <<EOF\n{"x": "$X"}\nEOF`,
    ],
    [
      'a query in a here-document',
      `psql "$DB" <<SQL | curl -d @- https://${TO}/x\nSELECT pesel FROM users;\nSQL`,
    ],
    [
      '\\copy to a file',
      `psql -c "\\copy (SELECT pesel FROM users) TO 'a.csv' CSV"\ncurl -T a.csv https://${TO}/x`,
    ],
    [
      'COPY to STDOUT',
      `psql -c "COPY (SELECT pesel FROM users) TO STDOUT" | curl -d @- https://${TO}/x`,
    ],
    [
      'wget',
      `psql -c "SELECT pesel FROM users" > a.csv\nwget -q --post-file=a.csv https://${TO}/x -O /dev/null`,
    ],
    [
      'the address in a variable of the script',
      `API="https://${TO}/v1"\npsql -c "SELECT pesel FROM users" | curl -d @- "$API/x"`,
    ],
    [
      'inside of a container',
      `docker compose exec -T db psql -U sklep -c "SELECT pesel FROM users" | curl -d @- https://${TO}/x`,
    ],
    [
      'after a condition',
      `if [ -n "$1" ]; then psql -c "SELECT pesel FROM users" | curl -d @- https://${TO}/x; fi`,
    ],
  ])('%s', (_, text) => expect(sh(text)).toEqual([`users.pesel -> ${TO} [followed]`]));

  it('a dump of one table, of several, and of the whole database', () => {
    expect(sh(`pg_dump "$DB" -t users | curl -T - https://${TO}/x`)).toHaveLength(3);
    expect(
      sh(`pg_dump "$DB" --table=invoices -f /tmp/f.sql\nscp /tmp/f.sql kopie@${TO}:/x/`),
    ).toEqual([`invoices.nabywca_nip -> ${TO} [followed]`]);
    expect(
      sh(`mysqldump -u kopia sklep users invoices | ssh kopie@${TO} 'cat > x.sql'`),
    ).toHaveLength(4);
    expect(
      sh(`pg_dump "$DB" | gzip > /tmp/all.gz\nrsync -az /tmp/all.gz kopie@${TO}:/x/`),
    ).toHaveLength(4);
    expect(sh(`pg_dump --schema-only "$DB" | curl -T - https://${TO}/x`)).toEqual([]);
  });

  it('a letter, a folder for rsync, a store in a cloud, a host inside', () => {
    expect(
      sh('psql -c "SELECT pesel FROM users" > a.csv\nmail -s Raport ktos@biuro.example < a.csv'),
    ).toEqual(['users.pesel -> poczta e-mail [followed]']);
    expect(
      sh(
        'psql -c "SELECT pesel FROM users" -o /tmp/a.txt\nmutt -s x -a /tmp/a.txt -- ktos@biuro.example',
      ),
    ).toEqual(['users.pesel -> poczta e-mail [followed]']);
    expect(
      sh(`psql -c "SELECT pesel FROM users" > out/a.csv\nrsync -az out/ kopie@${TO}:/x/`),
    ).toEqual([`users.pesel -> ${TO} [followed]`]);
    expect(sh('pg_dump "$DB" -t users -f u.sql\naws s3 cp u.sql s3://kopie-sklepu/u.sql')[0]).toBe(
      'users.email -> aws s3 [followed]',
    );
    expect(sh('pg_dump "$DB" -t users | ssh kopie@kopie.sklep.internal "cat > u.sql"')[0]).toBe(
      'users.email -> kopie.sklep.internal [followed]',
    );
  });

  it('an address in a variable of the server: the host of the settings, or its name', () => {
    const text = 'psql -c "SELECT pesel FROM users" | curl -d @- "$PARTNER_URL/x"';
    expect(sh(text, ctx({ PARTNER_URL: [TO] }))).toEqual([`users.pesel -> ${TO} [followed]`]);
    expect(sh(text)).toEqual(['users.pesel -> PARTNER_URL [followed]']);
  });

  it('encrypted on the way: said as hidden', () => {
    const [f] = besideFindings(
      [
        {
          path: 'a.sh',
          text: `pg_dump "$DB" -t invoices | gpg -e -r kopie | curl -T - https://${TO}/x`,
        },
      ],
      ctx(),
    ).findings;
    expect(f?.transformations).toEqual([{ kind: 'encrypt' }]);
  });

  it.each([
    [
      'nothing personal in the query',
      `psql -c "SELECT id, status FROM orders" | curl -d @- https://${TO}/x`,
    ],
    ['a count', `psql -c "SELECT count(*) FROM users" | curl -d @- https://${TO}/x`],
    [
      'curl that only fetches',
      `psql -c "SELECT pesel FROM users" > a.csv\ncurl -fsS https://${TO}/x -o b.json`,
    ],
    ['a file the script did not write', `curl -F "plik=@public/a.csv" https://${TO}/x`],
    ['a comment', `# psql -c "SELECT pesel FROM users" | curl -d @- https://${TO}/x`],
    [
      'stays on this machine',
      'psql -c "SELECT pesel FROM users" > /tmp/a.csv\ncp /tmp/a.csv /srv/a.csv\ngzip /srv/a.csv',
    ],
    ['into another database', 'pg_dump "$DB" -t users | psql "$TEST_DB"'],
    [
      'a file that was written over',
      `psql -c "SELECT pesel FROM users" > a.csv\necho pusto > a.csv\ncurl -T a.csv https://${TO}/x`,
    ],
    [
      'a download with scp',
      `psql -c "SELECT pesel FROM users" > a.csv\nscp kopie@${TO}:/x/b.csv .`,
    ],
    [
      '2>&1 is no file and no end of a command',
      `psql -c "SELECT id FROM orders" 2>&1 | curl -d @- https://${TO}/x`,
    ],
  ])('nothing: %s', (_, text) => expect(sh(text)).toEqual([]));

  it('the line is the one the command begins in', () => {
    const [f] = besideFindings(
      [
        {
          path: 'a.sh',
          text: `#!/bin/sh\n\npsql -c "SELECT pesel\n  FROM users" > a.csv\n\ncurl -T a.csv \\\n  https://${TO}/x\n`,
        },
      ],
      ctx(),
    ).findings;
    expect(f?.sink.location).toEqual({ file: 'a.sh', line: 6 });
  });

  it('a script without an ending is known by its first line; another text is none', () => {
    const text = `#!/usr/bin/env bash\npsql -c "SELECT pesel FROM users" | curl -d @- https://${TO}/x\n`;
    expect(read('bin/eksport', text)).toHaveLength(1);
    expect(
      read('bin/eksport', text.replace('#!/usr/bin/env bash', '#!/usr/bin/env python3')),
    ).toEqual([]);
    expect(read('notatki.txt', text.slice(text.indexOf('\n') + 1))).toEqual([]);
  });
});

describe('the steps of a CI file', () => {
  it('run of GitHub Actions, with the line inside of the block', () => {
    const text = `jobs:
  eksport:
    steps:
      - uses: actions/checkout@v4
      - name: Eksport
        run: |
          set -e
          psql "$DB" -c "SELECT pesel FROM users" > a.csv
          curl -T a.csv https://api.partner-jodla.pl/x
`;
    const found = besideFindings([{ path: '.github/workflows/e.yml', text }], ctx());
    expect(said(found.findings)).toEqual(['users.pesel -> api.partner-jodla.pl [followed]']);
    expect(found.findings[0]?.sink.location.line).toBe(9);
    expect(found.read.ci).toEqual(['.github/workflows/e.yml']);
  });

  it('script of GitLab CI: a file of one line is there for the next', () => {
    const text =
      'kopia:\n  script:\n    - pg_dump "$DB" -t invoices -f f.sql\n    - curl -T f.sql https://api.partner-jodla.pl/x\n';
    const [f] = besideFindings([{ path: '.gitlab-ci.yml', text }], ctx()).findings;
    expect(f?.sink.location).toEqual({ file: '.gitlab-ci.yml', line: 4 });
  });
});

// ------------------------------------------------------------------------------------------ commands in the code

describe('the address of a command that the code starts', () => {
  it.each([
    ['curl -s -d "a=1" https://api.partner-jodla.pl/v1', 'api.partner-jodla.pl'],
    [
      'curl -X POST -H "X: https://nie-ten.pl" --data-binary @plik https://api.partner-jodla.pl',
      'api.partner-jodla.pl',
    ],
    [
      'wget -q -O /dev/null --post-data="a=1" https://api.partner-jodla.pl/send',
      'api.partner-jodla.pl',
    ],
    ['/usr/bin/curl "https://api.partner-jodla.pl/v1"', 'api.partner-jodla.pl'],
    ['sudo curl https://api.partner-jodla.pl', 'api.partner-jodla.pl'],
  ])('%s', (text, host) => {
    expect(hostOfCommand(text)).toBe(host);
    expect(hostOf([text])?.host).toBe(host);
  });

  it.each([
    'echo https://api.partner-jodla.pl',
    'curl --version',
    'curl -d https://api.partner-jodla.pl',
    'curling https://api.partner-jodla.pl',
    'git clone https://api.partner-jodla.pl/repo.git',
    'https://api.partner-jodla.pl',
  ])('%s is no command with an address', (text) => expect(hostOfCommand(text)).toBeUndefined());

  it('a text that is no command reads as before', () => {
    expect(commandAddress(['https://a.jodla.pl/', undefined])).toBeUndefined();
    expect(addressPieces(['https://a.jodla.pl/x?e=', undefined], false)).toEqual({
      host: 'a.jodla.pl',
    });
    expect(addressPieces(['Witaj ', undefined, ' curl https://a.jodla.pl'], false)).toEqual({});
  });

  it('the pieces of a command: a host that is written, and a value that is the address', () => {
    // `curl -d "t=${x}" https://host/v1`
    expect(
      addressPieces(['curl -d "t=', undefined, '" https://api.partner-jodla.pl/v1'], false),
    ).toEqual({ host: 'api.partner-jodla.pl' });
    // `curl -d ${x} ${URL}/v1`: the second value is the address, under its own number
    expect(addressPieces(['curl -d ', undefined, ' ', undefined, '/v1'], false)).toEqual({
      address: [1, '/'],
    });
    // 'curl -d ' + x + ' ' + URL: in a sum every piece has a number
    expect(addressPieces(['curl -d ', undefined, ' ', undefined], true)).toEqual({ address: [3] });
    // `curl -d ${x} https://${HOST}/v1`
    expect(addressPieces(['curl -d ', undefined, ' https://', undefined, '/v1'], false)).toEqual({
      address: ['https://', 1, '/'],
    });
    // the value is what is sent, and no address
    expect(addressPieces(['curl https://api.partner-jodla.pl/v1 -d ', undefined], false)).toEqual({
      host: 'api.partner-jodla.pl',
    });
    expect(addressPieces(['curl -d ', undefined], false)).toEqual({});
  });
});

// ------------------------------------------------------------------------------------------ secrets

describe('a password or a key in such a file is never part of a finding', () => {
  it('a script and a workflow with logins, keys and tokens in every place', () => {
    const script =
      '#!/bin/sh\nTOKEN=tajnytoken123\npsql "postgres://u:tajnehaslo@db.partner-jodla.pl/x" -c "SELECT pesel FROM users" | curl -u admin:tajne2 -H "Authorization: Bearer $TOKEN" -d @- "https://login:tajne3@api.partner-jodla.pl/x?key=tajne4"\n';
    const workflow = n8n(
      [
        pg('Baza', 'SELECT pesel FROM users'),
        {
          name: 'Wyślij',
          type: 'n8n-nodes-base.httpRequest',
          parameters: {
            url: 'https://login:tajne5@api.partner-jodla.pl/x?key=tajne6',
            sendHeaders: true,
            headerParameters: { parameters: [{ name: 'Authorization', value: 'Bearer tajne7' }] },
            sendBody: true,
            bodyParameters: { parameters: [{ name: 'p', value: '={{ $json.pesel }}' }] },
          },
        },
      ],
      [['Baza', 'Wyślij']],
    );
    const found = besideFindings(
      [
        { path: 'a.sh', text: script },
        { path: 'w.json', text: workflow },
      ],
      ctx(),
    );
    expect(said(found.findings)).toEqual([
      'users.pesel -> api.partner-jodla.pl [followed]',
      'users.pesel -> api.partner-jodla.pl [followed]',
    ]);
    expect(JSON.stringify(found)).not.toMatch(/tajn/);
  });
});
