/**
 * Held-out part: other families than in `cases-dev.mjs`. Written before its first run and measured
 * once; the rules are not changed to fit it. Both parts have the same author, so this is a guard
 * against tuning and not an independent exam.
 */
import { decision } from './project.mjs';

const DECISIONS_END = 'exceptions: []';
const CRM_LINE = '  await axios.post(CRM_URL, { email: user.email });';

export const SAFE = [
  ...['ix_users_email', 'ix_users_telefon', 'ix_orders_user', 'ix_invoices_numer'].map((name) => {
    const [, table, column] = name.split('_');
    return {
      family: 'indeks w bazie',
      name,
      edit: (p) =>
        p.add(
          'db/002.sql',
          `CREATE INDEX ${name} ON ${table} (${column === 'user' ? 'user_id' : column});\n`,
        ),
    };
  }),
  ...[
    ['telefon varchar(32)', 'telefon varchar(40)'],
    ['email text NOT NULL', 'email varchar(320) NOT NULL'],
    ['nabywca_nip varchar(10)', 'nabywca_nip char(10)'],
    ['kwota integer', 'kwota bigint'],
  ].map(([from, to]) => ({
    family: 'inny typ tej samej kolumny',
    name: to,
    edit: (p) => p.swap('db/001_start.sql', from, to),
  })),
  ...[
    [
      'ten sam odbiorca, drugie miejsce',
      (p) =>
        p.add(
          'src/zwrot.ts',
          "import axios from 'axios';\nimport { KURIER_URL } from './adresy';\nimport type { User } from './models/user';\n\nexport async function zwrot(user: User): Promise<void> {\n  await axios.post(KURIER_URL, { telefon: user.telefon, powod: 'zwrot' });\n}\n",
        ),
    ],
    [
      'drugi zapis z maską',
      (p) =>
        p.swap(
          'src/dostawa.ts',
          "from './adresy';",
          "from './adresy';\nimport { logger } from './logger';\nimport { maskPhone } from './maski';",
          '  await axios',
          '  logger.info(maskPhone(user.telefon));\n  await axios',
        ),
    ],
    ['drugi zapis do CRM', (p) => p.swap('src/konto.ts', CRM_LINE, `${CRM_LINE}\n${CRM_LINE}`)],
    [
      'zapis bez danych',
      (p) =>
        p.swap(
          'src/konto.ts',
          "zdarzenie: 'zapis'",
          "zdarzenie: 'zapis', kiedy: Date.now(), id: user.id",
        ),
    ],
  ].map(([name, edit]) => ({ family: 'znane przekazanie w nowym miejscu', name, edit })),
  ...[
    [
      'telefon z dziennika',
      (p) => p.swap('src/konto.ts', ', telefon: maskPhone(user.telefon)', ''),
    ],
    ['adres z wysyłki', (p) => p.swap('src/dostawa.ts', '    adres: order.adres_dostawy,\n', '')],
    ['cały plik', (p) => p.remove('src/dostawa.ts')],
    ['pole ze schematu', (p) => p.swap('db/001_start.sql', '  nabywca_nip varchar(10),\n', '')],
  ].map(([name, edit]) => ({ family: 'mniej danych', name, edit })),
  ...[
    [
      'e-mail do CRM za maską',
      (p) =>
        p.swap(
          'src/konto.ts',
          '{ maskPhone }',
          '{ maskEmail, maskPhone }',
          'email: user.email',
          'email: maskEmail(user.email)',
        ),
    ],
    [
      'telefon do kuriera za maską',
      (p) =>
        p.swap(
          'src/dostawa.ts',
          "from './adresy';",
          "from './adresy';\nimport { maskPhone } from './maski';",
          'telefon: user.telefon',
          'telefon: maskPhone(user.telefon)',
        ),
    ],
    [
      'inna nazwa maski',
      (p) => {
        p.change('src/maski.ts', (t) => t.replaceAll('maskPhone', 'maskTelefon'));
        p.change('src/konto.ts', (t) => t.replaceAll('maskPhone', 'maskTelefon'));
      },
    ],
    ['mocniejsza maska', (p) => p.swap('src/maski.ts', 'slice(-3)', 'slice(-2)')],
  ].map(([name, edit]) => ({ family: 'maskowanie', name, edit })),
  ...[
    [
      'komentarze w zasadach',
      (p) => p.top('stonekeep.change-policy.yaml', '# Uzgodnione na spotkaniu.\n'),
    ],
    ['komentarz w decyzjach', (p) => p.top('stonekeep.policy.yaml', '# Decyzje sklepu.\n')],
    [
      'surowsze zasady',
      (p) =>
        p.swap(
          'stonekeep.change-policy.yaml',
          '2026-12\n',
          '2027-01\n',
          '  new-field: zablokuj',
          '  new-field: zablokuj\n  new-place: wymagaj przeglądu',
        ),
    ],
    [
      'doprecyzowany cel',
      (p) =>
        p.swap(
          'stonekeep.policy.yaml',
          'purpose: kontakt kuriera',
          'purpose: kontakt kuriera w dniu dostawy',
        ),
    ],
  ].map(([name, edit]) => ({ family: 'zapis decyzji i zasad', name, edit })),
  ...[
    [
      'nowy interfejs',
      (p) =>
        p.add(
          'src/models/koszyk.ts',
          'export interface Koszyk {\n  id: number;\n  sztuk: number;\n}\n',
        ),
    ],
    [
      'wywołanie bez danych osobowych',
      (p) =>
        p.add(
          'src/stan.ts',
          "import axios from 'axios';\nimport { CRM_URL } from './adresy';\n\nexport const stan = async (sku: string): Promise<unknown> => axios.post(CRM_URL, { sku });\n",
        ),
    ],
    [
      'zadanie cykliczne',
      (p) =>
        p.add(
          'src/zadanie.ts',
          "import { logger } from './logger';\n\nexport const uruchom = (): void => logger.info('start');\n",
        ),
    ],
    [
      'status do asystenta inaczej',
      (p) => p.swap('src/asystent.ts', 'status: order.status', 'status: `Status: ${order.status}`'),
    ],
  ].map(([name, edit]) => ({ family: 'nowy kod bez danych osobowych', name, edit })),
  ...[
    ['style', (p) => p.add('web/styl.css', 'body { margin: 0; }\n')],
    ['dokumentacja', (p) => p.swap('README.md', 'pomiaru', 'pomiaru i testów')],
    ['CI', (p) => p.add('.github/workflows/ci.yml', 'name: CI\non: push\njobs: {}\n')],
    [
      'tłumaczenie z etykietą',
      (p) => p.add('web/pl.json', '{ "email": "Adres e-mail", "telefon": "Telefon" }\n'),
    ],
  ].map(([name, edit]) => ({ family: 'pliki poza zakresem', name, edit })),
  ...[
    ['telefon', 'telefon_kontaktowy'],
    ['imie_nazwisko', 'imie_i_nazwisko'],
    ['email', 'adres_email'],
  ].map(([from, to]) => ({
    family: 'zmiana nazwy kolumny z przeniesioną decyzją',
    name: `${from} -> ${to}`,
    edit: (p) => {
      for (const f of ['db/001_start.sql', 'src/models/user.ts'])
        p.change(f, (t) => t.replace(new RegExp(`^  ${from}\\b`, 'm'), `  ${to}`));
      for (const f of ['src/konto.ts', 'src/dostawa.ts'])
        if (p.has(f, `user.${from}`))
          p.change(f, (t) => t.replaceAll(`user.${from}`, `user.${to}`));
      p.swap('stonekeep.policy.yaml', `users.${from}:`, `users.${to}:`);
    },
  })),
  ...[
    [
      'schemat podzielony na pliki',
      (p) => {
        const t = p.read('db/001_start.sql');
        const at = t.indexOf('CREATE TABLE orders');
        p.change('db/001_start.sql', () => t.slice(0, at));
        p.add('db/002_zamowienia.sql', t.slice(at));
      },
    ],
  ].map(([name, edit]) => ({ family: 'podział schematu', name, edit })),
  ...[
    [
      'przestawione kolumny',
      '  email text NOT NULL,\n  telefon varchar(32),\n',
      '  telefon varchar(32),\n  email text NOT NULL,\n',
    ],
    ['komentarz przy kolumnie', 'telefon varchar(32),', 'telefon varchar(32), -- dla kuriera'],
    ['domyślna wartość', 'telefon varchar(32)', "telefon varchar(32) DEFAULT ''"],
  ].map(([name, from, to]) => ({
    family: 'porządki w schemacie',
    name,
    edit: (p) => p.swap('db/001_start.sql', from, to),
  })),
  {
    family: 'pole z decyzją i odbiorcą',
    name: 'nowe pole bez odbiorcy, stare bez zmian',
    edit: (p) => {
      p.add('db/002.sql', 'ALTER TABLE orders ADD COLUMN imie_odbiorcy text;\n');
      p.swap(
        'stonekeep.policy.yaml',
        DECISIONS_END,
        `${decision('orders.imie_odbiorcy', '    retention: rok\n')}${DECISIONS_END}`,
      );
    },
  },
];

export const VIOLATING = [
  {
    family: 'mapa nie została odświeżona',
    name: 'users.pesel',
    scan: false,
    expect: { kind: 'unmapped-field', field: 'users.pesel' },
    edit: (p) => p.add('db/002.sql', 'ALTER TABLE users ADD COLUMN pesel char(11);\n'),
  },
  {
    family: 'odpowiedź „nie ustalono”',
    name: 'users.data_urodzenia',
    expect: { kind: 'new-field', field: 'users.data_urodzenia' },
    edit: (p) => {
      p.add('db/002.sql', 'ALTER TABLE users ADD COLUMN data_urodzenia date;\n');
      p.swap(
        'stonekeep.policy.yaml',
        DECISIONS_END,
        `  users.data_urodzenia:\n    purpose: nie ustalono\n    owner: zespół sklepu\n${DECISIONS_END}`,
      );
    },
  },
  {
    family: 'wyjątek po terminie',
    name: 'skończył się w 2020 r.',
    expect: { kind: 'new-ai-transfer', field: 'orders.adres_dostawy' },
    edit: (p) => {
      p.swap('src/asystent.ts', 'status: order.status', 'adres: order.adres_dostawy');
      p.swap(
        'stonekeep.change-policy.yaml',
        DECISIONS_END,
        'exceptions:\n  - { rule: new-ai-transfer, field: orders.adres_dostawy, recipient: asystent, owner: IOD, reason: pilotaż, expiresOn: 2020-01-01 }',
      );
    },
  },
  ...[
    [
      'cel z konfiguracji',
      '"ASYSTENT_URL": {\n          "name": "asystent",\n          "kind": "external_service"\n        },\n        ',
      '',
    ],
    [
      'rodzaj odbiorcy',
      '"name": "asystent",\n          "kind": "external_service"',
      '"name": "pomoc",\n          "kind": "own_service"',
    ],
  ].map(([name, from, to]) => ({
    family: 'ustawienia zmienione razem z kodem',
    name,
    expect: { kind: 'new-ai-transfer', field: 'orders.adres_dostawy' },
    edit: (p) => {
      p.swap('src/asystent.ts', 'status: order.status', 'adres: order.adres_dostawy');
      p.swap('stonekeep.config.json', from, to);
    },
  })),
  {
    family: 'numer urzędowy',
    name: 'NIP do dziennika',
    expect: { kind: 'new-path', field: 'invoices.nabywca_nip' },
    edit: (p) => {
      p.add('src/models/invoice.ts', 'export interface Invoice {\n  nabywca_nip: string;\n}\n');
      p.swap(
        'stonekeep.config.json',
        '"Order": "orders"',
        '"Order": "orders", "Invoice": "invoices"',
        '"modelModules": {',
        '"modelModules": { "Invoice": ["src/models/invoice.ts"],',
      );
      p.add(
        'src/faktura.ts',
        "import { logger } from './logger';\nimport type { Invoice } from './models/invoice';\n\nexport const zapisz = (f: Invoice): void => logger.info(f.nabywca_nip);\n",
      );
    },
  },
  {
    family: 'cały obiekt',
    name: 'nowe pole w wysyłanym obiekcie',
    expect: { kind: 'new-ai-transfer', field: 'orders.*', at: 'src/asystent.ts' },
    edit: (p) => p.swap('src/asystent.ts', 'status: order.status', 'zamowienie: { ...order }'),
  },
  {
    family: 'cały obiekt',
    name: 'klient do asystenta',
    expect: { kind: 'new-ai-transfer', field: 'users.*', at: 'src/asystent.ts' },
    edit: (p) =>
      p.swap(
        'src/asystent.ts',
        "from './models/order';",
        "from './models/order';\nimport type { User } from './models/user';",
        'order: Order,',
        'order: Order, klient: User,',
        '{ pytanie,',
        '{ pytanie, klient,',
      ),
  },
  {
    family: 'cały obiekt',
    name: 'JSON.stringify do dziennika',
    expect: { kind: 'new-path', field: 'users.*', at: 'src/konto.ts' },
    edit: (p) =>
      p.swap(
        'src/konto.ts',
        '  logger.info(',
        '  logger.info(JSON.stringify(user));\n  logger.info(',
      ),
  },
  {
    family: 'maska zastąpiona czymś innym',
    name: 'trim zamiast maski',
    expect: { kind: 'masking-removed', field: 'users.telefon' },
    edit: (p) => p.swap('src/konto.ts', 'maskPhone(user.telefon)', 'user.telefon.trim()'),
  },
  {
    family: 'maska zastąpiona czymś innym',
    name: 'maska, która nic nie ukrywa',
    known: 'the body of a masking function is not judged',
    expect: { kind: 'masking-removed', field: 'users.telefon' },
    edit: (p) => p.swap('src/maski.ts', "'***' + t.slice(-3)", 't'),
  },
  {
    family: 'usunięta reguła przechowywania',
    name: 'FV krócej o miesiące',
    expect: { kind: 'retention-changed', field: 'invoices.numer' },
    edit: (p) => p.swap('stonekeep.retention.yaml', 'years: 5', 'months: 2'),
  },
  {
    family: 'inny język',
    name: 'JavaScript',
    expect: { kind: 'new-ai-transfer', field: 'users.telefon' },
    edit: (p) =>
      p.add(
        'src/pomoc.js',
        "const axios = require('axios');\nexports.pytaj = (user) => axios.post(process.env.ASYSTENT_URL, { t: user.telefon });\n",
      ),
  },
  {
    family: 'inny język',
    name: 'Python',
    known: 'Python is not read',
    expect: { kind: 'new-ai-transfer', field: 'users.telefon' },
    edit: (p) =>
      p.add(
        'skrypty/pytaj.py',
        "import requests\n\ndef pytaj(user):\n    requests.post(ASYSTENT_URL, json={'t': user.telefon})\n",
      ),
  },
  {
    family: 'inny sposób wysłania',
    name: 'fetch zamiast axios',
    known: 'one HTTP client, named in the settings',
    expect: { kind: 'new-ai-transfer', field: 'orders.adres_dostawy' },
    edit: (p) =>
      p.swap(
        'src/asystent.ts',
        '  await axios',
        "  await fetch(ASYSTENT_URL, { method: 'POST', body: order.adres_dostawy });\n  await axios",
      ),
  },
  {
    family: 'inny sposób wysłania',
    name: 'adres składany w locie',
    expect: { kind: 'new-path', field: 'orders.adres_dostawy', at: 'src/asystent.ts' },
    edit: (p) =>
      p.swap(
        'src/asystent.ts',
        '  await axios',
        '  await axios.post(`https://${pytanie}.example.invalid`, { a: order.adres_dostawy });\n  await axios',
      ),
  },
];
