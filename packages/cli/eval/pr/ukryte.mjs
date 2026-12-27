/**
 * What the two parts about data that leaves beside the code share (`cases-ukryte.mjs`, the open one, and
 * `cases-ukryte-heldout.mjs`): the first commit of the shop and the builders of the files. A scenario of n8n
 * or Make, a shell script, a command started from the code, and an address that only a file of settings
 * gives (`.env.example`, docker-compose, a Dockerfile, a CI workflow).
 *
 * The shop has no rules of the client (`without`), so only what the program stops by itself is stopped: a
 * number of the state or of the tax office on its way to a new recipient outside. Contact data ask.
 * Every firm and address is invented.
 */
export const without = ['stonekeep.change-policy.yaml'];

const USER_MODEL = `export interface User {
  id: number;
  email: string;
  telefon: string;
  imie_nazwisko: string;
  pesel: string;
}
`;

let serial = 0;
const id = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;

/**
 * An exported workflow of n8n. `nodes`: `{ name, type, v, parameters, disabled, at }`; `links`: pairs of
 * names, with the number of the output and the kind of the connection when they are not `0` and `main`.
 */
export function n8n(name, nodes, links, more = {}) {
  serial = 0;
  const connections = {};
  for (const [from, to, output = 0, type = 'main'] of links) {
    const outputs = ((connections[from] ??= {})[type] ??= []);
    while (outputs.length <= output) outputs.push([]);
    outputs[output].push({ node: to, type, index: 0 });
  }
  return `${JSON.stringify(
    {
      name,
      nodes: nodes.map((n, i) => ({
        parameters: n.parameters ?? {},
        id: id(),
        name: n.name,
        type: n.type,
        typeVersion: n.v ?? 1,
        position: n.at ?? [240 + i * 220, 300],
        ...(n.disabled && { disabled: true }),
        ...(n.credentials && { credentials: n.credentials }),
      })),
      connections,
      active: false,
      settings: { executionOrder: 'v1' },
      versionId: id(),
      meta: { instanceId: 'wymyslona-instancja' },
      id: 'Wf000000000001',
      tags: [],
      ...more,
    },
    null,
    2,
  )}\n`;
}

/** A blueprint of Make. `flow`: `{ module, v, parameters, mapper, routes }`, numbered from 1 in this order. */
export function make(name, flow) {
  let n = 0;
  const one = (m) => ({
    id: ++n,
    module: m.module,
    version: m.v ?? 1,
    parameters: m.parameters ?? {},
    ...(m.mapper !== undefined && { mapper: m.mapper }),
    metadata: { designer: { x: m.x ?? n * 300, y: m.y ?? 0 } },
    ...(m.routes && { routes: m.routes.map((r) => ({ flow: r.map(one) })) }),
  });
  return `${JSON.stringify(
    {
      name,
      flow: flow.map(one),
      metadata: {
        instant: true,
        version: 1,
        scenario: { roundtrips: 1, maxErrors: 3, autoCommit: true, sequential: false },
        designer: { orphans: [] },
        zone: 'eu1.make.com',
      },
    },
    null,
    4,
  )}\n`;
}

export const KURIER_N8N = n8n(
  'Zamówienie do kuriera',
  [
    {
      name: 'Nowe zamówienie',
      type: 'n8n-nodes-base.webhook',
      v: 2,
      parameters: { httpMethod: 'POST', path: 'zamowienie', options: {} },
    },
    {
      name: 'Nadaj paczkę',
      type: 'n8n-nodes-base.httpRequest',
      v: 4.2,
      parameters: {
        method: 'POST',
        url: 'https://api.kurier-brzoza.pl/v1/przesylki',
        sendBody: true,
        bodyParameters: {
          parameters: [
            { name: 'telefon', value: '={{ $json.body.telefon }}' },
            { name: 'adres', value: '={{ $json.body.adres_dostawy }}' },
          ],
        },
        options: {},
      },
    },
  ],
  [['Nowe zamówienie', 'Nadaj paczkę']],
);

export const STATUS_MAKE = make('Status zamówienia na czat', [
  { module: 'gateway:CustomWebHook', parameters: { hook: 1001, maxResults: 1 }, mapper: {} },
  {
    module: 'slack:CreateMessage',
    v: 4,
    parameters: { __IMTCONN__: 2002 },
    mapper: { channel: 'C0ZAMOWIENIA', text: 'Zamówienie {{1.id}} ma status {{1.status}}' },
  },
]);

export const base = {
  'db/002_pesel.sql': 'ALTER TABLE users ADD COLUMN pesel varchar(11);\n',
  'src/models/user.ts': USER_MODEL,
  '.env.example':
    'PORT=3000\nDATABASE_URL=postgres://sklep:zmien-mnie@localhost:5432/sklep\nPARTNER_URL=https://api.partner-jodla.pl/v2\n',
  'docker-compose.yml': `services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      DATABASE_URL: postgres://sklep:zmien-mnie@db:5432/sklep
      HURTOWNIA_URL: https://api.hurtownia-sosna.pl/v1
    depends_on:
      - db
  db:
    image: postgres:16
`,
  'src/partner.ts': `import axios from 'axios';
import type { User } from './models/user';

export async function zglosPartnerowi(user: User): Promise<void> {
  await axios.post(process.env.PARTNER_URL ?? '', { email: user.email });
}
`,
  'src/hurtownia.ts': `import axios from 'axios';
import type { Order } from './models/order';

export async function zamowTowar(order: Order): Promise<void> {
  await axios.post(\`\${process.env.HURTOWNIA_URL}/dostawy\`, { adres: order.adres_dostawy });
}
`,
  'automaty/zamowienie-do-kuriera.json': KURIER_N8N,
  'automaty/make-status.json': STATUS_MAKE,
  'bin/kopia.sh': `#!/bin/bash
set -euo pipefail
pg_dump "$DATABASE_URL" | gzip > "/var/backups/sklep-$(date +%F).sql.gz"
`,
};

export const add = (file, text) => (p) => p.add(file, text);
export const USER = "import type { User } from './models/user';\n";
export const ORDER = "import type { Order } from './models/order';\n";

/** Nodes that many scenarios begin with. */
export const postgres = (name, query) => ({
  name,
  type: 'n8n-nodes-base.postgres',
  v: 2.5,
  parameters: { operation: 'executeQuery', query, options: {} },
  credentials: { postgres: { id: '1', name: 'Baza sklepu' } },
});
export const webhook = (name, path = 'wejscie') => ({
  name,
  type: 'n8n-nodes-base.webhook',
  v: 2,
  parameters: { httpMethod: 'POST', path, options: {} },
});
export const co = (name) => ({
  name,
  type: 'n8n-nodes-base.scheduleTrigger',
  v: 1.2,
  parameters: { rule: { interval: [{ field: 'hours' }] } },
});
/** HTTP Request as n8n writes it since version 3 of the node. */
export const http = (name, url, fields, more = {}) => ({
  name,
  type: 'n8n-nodes-base.httpRequest',
  v: 4.2,
  parameters: {
    method: 'POST',
    url,
    sendBody: true,
    bodyParameters: {
      parameters: Object.entries(fields).map(([k, value]) => ({ name: k, value })),
    },
    options: {},
    ...more,
  },
});
