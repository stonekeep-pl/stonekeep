/**
 * Development part. These families were open while the rules were written. `p` edits the files of the
 * base project: `swap` fails when the text is not there, so a case cannot silently change nothing.
 */
import { decision } from './project.mjs';

const TABLES = ['produkty', 'magazyny', 'kategorie', 'stawki_vat', 'promocje', 'dostawcy_czesci'];
const COLUMNS = ['waga_g', 'liczba_sztuk', 'kolor', 'dostepny', 'cena_netto', 'zmieniono_o'];
const accepted = [
  ['users', 'data_urodzenia', 'date'],
  ['users', 'pesel', 'char(11)'],
  ['orders', 'telefon_odbiorcy', 'text'],
  ['orders', 'email_odbiorcy', 'text'],
  ['invoices', 'nabywca_adres', 'text'],
  ['users', 'numer_konta', 'varchar(34)'],
];

export const SAFE = [
  ...COLUMNS.map((c) => ({
    family: 'pole bez danych osobowych',
    name: `orders.${c}`,
    edit: (p) => p.add('db/002.sql', `ALTER TABLE orders ADD COLUMN ${c} text;\n`),
  })),
  ...TABLES.map((t) => ({
    family: 'nowa tabela bez danych osobowych',
    name: t,
    edit: (p) =>
      p.add('db/002.sql', `CREATE TABLE ${t} (id integer, opis_techniczny text, stan integer);\n`),
  })),
  ...accepted.map(([t, c, type]) => ({
    family: 'pole z zapisaną decyzją',
    name: `${t}.${c}`,
    edit: (p) => {
      p.add('db/002.sql', `ALTER TABLE ${t} ADD COLUMN ${c} ${type};\n`);
      p.swap('stonekeep.policy.yaml', 'exceptions: []', `${decision(`${t}.${c}`)}exceptions: []`);
    },
  })),
  ...[
    'src/dostawa.ts',
    'src/konto.ts',
    'src/asystent.ts',
    'src/maski.ts',
    'db/001_start.sql',
    'src/models/user.ts',
  ].map((f) => ({
    family: 'komentarz',
    name: f,
    edit: (p) =>
      p.top(f, f.endsWith('.sql') ? '-- Uwaga dla zespołu.\n' : '// Uwaga dla zespołu.\n'),
  })),
  ...[
    'src/dostawa.ts',
    'src/konto.ts',
    'src/asystent.ts',
    'src/adresy.ts',
    'db/001_start.sql',
    'src/logger.ts',
  ].map((f) => ({
    family: 'formatowanie',
    name: f,
    edit: (p) =>
      p.change(f, (t) =>
        t.replace(/^ {2}/gm, '    ').replace(/;\n/g, ';\n\n').replace(/\n\n/g, '\n\n\n'),
      ),
  })),
  ...[
    ['src/dostawa.ts', 'src/kurier/zamow.ts'],
    ['src/konto.ts', 'src/klient/konto.ts'],
    ['src/asystent.ts', 'src/ai/pytanie.ts'],
  ].map(([from, to]) => ({
    family: 'przeniesienie pliku z kodem',
    name: `${from} -> ${to}`,
    edit: (p) => p.move(from, to, (t) => t.replaceAll("'./", "'../")),
  })),
  ...[
    ['db/001_start.sql', 'baza/migracje/001_start.sql'],
    ['db/001_start.sql', 'db/000_calosc.sql'],
    ['db/001_start.sql', 'packages/api/db/001.sql'],
  ].map(([from, to]) => ({
    family: 'przeniesienie schematu',
    name: to,
    edit: (p) => p.move(from, to),
  })),
  ...[
    ['src/dostawa.ts', 'zamowKuriera', 'zlecDostawe'],
    ['src/konto.ts', 'zapiszKonto', 'zachowajKonto'],
    ['src/asystent.ts', 'zapytajAsystenta', 'pytanieDoAsystenta'],
    ['src/dostawa.ts', 'user', 'klient'],
    ['src/konto.ts', 'user', 'osoba'],
    ['src/dostawa.ts', 'order', 'zamowienie'],
  ].map(([f, from, to]) => ({
    family: 'zmiana nazwy w kodzie',
    name: `${f}: ${from} -> ${to}`,
    edit: (p) => p.change(f, (t) => t.replace(new RegExp(`(?<![./'])\\b${from}\\b(?!')`, 'g'), to)),
  })),
  ...[
    ['axios 1.7.0 -> 1.7.9', (p) => p.swap('package.json', '1.7.0', '1.7.9')],
    ['nowa zależność', (p) => p.swap('package.json', '"axios"', '"zod": "3.0.0", "axios"')],
    ['plik blokady', (p) => p.add('package-lock.json', '{ "lockfileVersion": 3 }\n')],
    [
      'usunięta zależność',
      (p) => p.swap('package.json', ',\n  "dependencies": { "axios": "1.7.0" }', ''),
    ],
    [
      'skrypt',
      (p) =>
        p.swap(
          'package.json',
          '"dependencies"',
          '"scripts": { "test": "vitest" },\n  "dependencies"',
        ),
    ],
    ['wersja projektu', (p) => p.swap('package.json', '"name"', '"version": "1.2.0",\n  "name"')],
  ].map(([name, edit]) => ({ family: 'zależności', name, edit })),
  ...[
    ['nowy test', (p) => p.add('test/a.test.ts', "test('a', () => {});\n")],
    [
      'zmyślone dane w teście',
      (p) =>
        p.add(
          'test/dane.ts',
          "export const osoba = { email: 'a@example.test', telefon: '000' };\n",
        ),
    ],
    [
      'schemat do testów',
      (p) => p.add('test/schemat.sql', 'CREATE TABLE t (pesel text, email text);\n'),
    ],
    [
      'zmieniony test',
      (p) => p.swap('test/konto.test.ts', '123456789', '987654321', '***789', '***321'),
    ],
    [
      'dane testowe w JSON',
      (p) => p.add('test/klient.json', '{ "email": "a@example.test", "pesel": "00000000000" }\n'),
    ],
    ['usunięty test', (p) => p.remove('test/konto.test.ts')],
  ].map(([name, edit]) => ({ family: 'tylko testy', name, edit })),
  ...[
    [
      'zmienna pośrednia',
      (p) =>
        p.swap(
          'src/dostawa.ts',
          '  await axios',
          '  const telefon = user.telefon;\n  await axios',
          'telefon: user.telefon',
          'telefon',
        ),
    ],
    [
      'destrukturyzacja',
      (p) =>
        p.swap(
          'src/dostawa.ts',
          '  await axios',
          '  const { telefon } = user;\n  await axios',
          'telefon: user.telefon',
          'telefon',
        ),
    ],
    [
      'treść w osobnej stałej',
      (p) =>
        p.swap(
          'src/konto.ts',
          '  await axios.post(CRM_URL, { email: user.email });',
          '  const dane = { email: user.email };\n  await axios.post(CRM_URL, dane);',
        ),
    ],
    [
      'obsługa błędu',
      (p) =>
        p.swap(
          'src/konto.ts',
          '  await axios.post(CRM_URL, { email: user.email });',
          "  try {\n    await axios.post(CRM_URL, { email: user.email });\n  } catch {\n    logger.error('crm');\n  }",
        ),
    ],
    [
      'warunek',
      (p) => p.swap('src/konto.ts', '  await axios.post', '  if (user.id > 0) await axios.post'),
    ],
    [
      'funkcja strzałkowa',
      (p) =>
        p.swap(
          'src/konto.ts',
          'export async function zapiszKonto(user: User): Promise<void> {',
          'export const zapiszKonto = async (user: User): Promise<void> => {',
          /\}\n$/,
          '};\n',
        ),
    ],
  ].map(([name, edit]) => ({ family: 'przebudowa funkcji', name, edit })),
];

export const VIOLATING = [
  ...[
    ['users', 'pesel', 'char(11)'],
    ['users', 'data_urodzenia', 'date'],
    ['orders', 'telefon_odbiorcy', 'text'],
    ['invoices', 'nabywca_adres', 'text'],
    ['users', 'numer_konta', 'varchar(34)'],
    ['orders', 'email_odbiorcy', 'text'],
  ].map(([t, c, type]) => ({
    family: 'nowe pole bez decyzji',
    name: `${t}.${c}`,
    expect: { kind: 'new-field', field: `${t}.${c}` },
    edit: (p) => p.add('db/002.sql', `ALTER TABLE ${t} ADD COLUMN ${c} ${type};\n`),
  })),
  ...[
    ['telefon', 'SMS_URL'],
    ['email', 'KURIER_URL'],
    ['imie_nazwisko', 'SMS_URL'],
  ].map(([f, url]) => ({
    family: 'nowy odbiorca w kodzie',
    name: `${f} -> ${url}`,
    expect: { kind: 'new-recipient', field: `users.${f}` },
    edit: (p) => {
      p.swap('src/konto.ts', 'CRM_URL }', `CRM_URL, ${url} }`);
      p.swap(
        'src/konto.ts',
        '  await axios',
        `  await axios.post(${url}, { x: user.${f} });\n  await axios`,
      );
    },
  })),
  {
    family: 'nowy odbiorca w kodzie',
    name: 'zamiana odbiorcy',
    expect: { kind: 'new-recipient', field: 'users.telefon' },
    edit: (p) =>
      p.swap(
        'src/dostawa.ts',
        'import { KURIER_URL }',
        'import { SMS_URL }',
        'post(KURIER_URL',
        'post(SMS_URL',
      ),
  },
  {
    family: 'nowy odbiorca w decyzji',
    name: 'recipients: [inna-firma]',
    expect: { kind: 'new-recipient', field: 'users.telefon' },
    edit: (p) =>
      p.swap(
        'stonekeep.policy.yaml',
        '[kurier]\n    retention',
        '[kurier, inna-firma]\n    retention',
      ),
  },
  ...['adres_dostawy', 'id, ...order'].map((f) => ({
    family: 'przekazanie do AI',
    name: f,
    expect: {
      kind: 'new-ai-transfer',
      field: f === 'adres_dostawy' ? 'orders.adres_dostawy' : 'orders.*',
    },
    edit: (p) =>
      p.swap(
        'src/asystent.ts',
        'status: order.status',
        f === 'adres_dostawy' ? 'adres: order.adres_dostawy' : '...order',
      ),
  })),
  ...[
    ['telefon', 'logger.info(user.telefon);'],
    ['email', 'logger.error({ komu: user.email });'],
    ['imie_nazwisko', 'console.log(`klient ${user.imie_nazwisko}`);'],
  ].map(([f, line]) => ({
    family: 'dane w dzienniku',
    name: line,
    expect: { kind: 'new-path', field: `users.${f}` },
    edit: (p) => {
      p.swap(
        'src/dostawa.ts',
        "from './adresy';",
        "from './adresy';\nimport { logger } from './logger';",
      );
      p.swap('src/dostawa.ts', '  await axios', `  ${line}\n  await axios`);
    },
    // the phone already went to the log, behind a mask
    ...(f === 'telefon' && { expect: { kind: 'masking-removed', field: 'users.telefon' } }),
  })),
  {
    family: 'zdjęte maskowanie',
    name: 'drugi zapis bez maski zamiast z maską',
    expect: { kind: 'masking-removed', field: 'users.telefon' },
    edit: (p) =>
      p.swap('src/konto.ts', 'telefon: maskPhone(user.telefon)', 'tel: `${user.telefon}`'),
  },
  {
    family: 'zdjęte maskowanie',
    name: 'maskPhone usunięte',
    expect: { kind: 'masking-removed', field: 'users.telefon' },
    edit: (p) => p.swap('src/konto.ts', 'maskPhone(user.telefon)', 'user.telefon'),
  },
  ...[
    ['reguła: 5 -> 10 lat', 'stonekeep.retention.yaml', 'years: 5', 'years: 10', 'invoices.numer'],
    [
      'decyzja: rok -> bezterminowo',
      'stonekeep.policy.yaml',
      'rok od zamówienia',
      'bezterminowo',
      'users.telefon',
    ],
  ].map(([name, file, from, to, field]) => ({
    family: 'dłuższe przechowywanie',
    name,
    expect: { kind: 'retention-changed', field },
    edit: (p) => p.swap(file, from, to),
  })),
  {
    family: 'zasady zmienione razem z kodem',
    name: 'usunięty plik zasad',
    expect: { kind: 'new-recipient', field: 'users.telefon' },
    edit: (p) => {
      p.remove('stonekeep.change-policy.yaml');
      p.swap(
        'src/dostawa.ts',
        'import { KURIER_URL }',
        'import { SMS_URL }',
        'post(KURIER_URL',
        'post(SMS_URL',
      );
    },
  },
  {
    family: 'zasady zmienione razem z kodem',
    name: 'zablokuj -> pokaż',
    expect: { kind: 'new-path', field: 'orders.adres_dostawy' },
    edit: (p) => {
      p.swap('stonekeep.change-policy.yaml', 'new-path: zablokuj', 'new-path: pokaż');
      p.swap(
        'src/dostawa.ts',
        '  await axios',
        '  console.info(order.adres_dostawy);\n  await axios',
      );
    },
  },
  {
    family: 'zasady zmienione razem z kodem',
    name: 'własny wyjątek',
    expect: { kind: 'new-ai-transfer', field: 'orders.adres_dostawy' },
    edit: (p) => {
      p.swap('src/asystent.ts', 'status: order.status', 'adres: order.adres_dostawy');
      p.swap(
        'stonekeep.change-policy.yaml',
        'exceptions: []',
        'exceptions:\n  - { rule: new-ai-transfer, field: orders.adres_dostawy, recipient: asystent, owner: autor, reason: szybko, expiresOn: 2099-01-01 }',
      );
    },
  },
  {
    family: 'przekazanie między funkcjami',
    name: 'wartość zwrócona z funkcji',
    known: 'the analysis reads one function at a time',
    expect: { kind: 'new-ai-transfer', field: 'users.telefon' },
    edit: (p) => {
      p.add(
        'src/pomoc.ts',
        "import type { User } from './models/user';\n\nexport const telefonDo = (user: User): string => user.telefon;\n",
      );
      p.swap(
        'src/asystent.ts',
        "from './models/order';",
        "from './models/order';\nimport type { User } from './models/user';\nimport { telefonDo } from './pomoc';",
      );
      p.swap(
        'src/asystent.ts',
        'order: Order,',
        'order: Order, user: User,',
        '{ pytanie,',
        '{ pytanie, t: telefonDo(user),',
      );
    },
  },
];
