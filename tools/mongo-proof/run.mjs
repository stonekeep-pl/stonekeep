#!/usr/bin/env node
/**
 * A run of `stonekeep mongo` against a REAL MongoDB server, with invented data.
 *
 * It ran on 2026-12-27 against MongoDB 8.3.18 with the drivers 8.0.0, 7.10.1 and 6.22.0, 34 of 34 each
 * (`packages/docs/mongodb.md`). It is here for a server or a driver that was not run yet: it makes a
 * database of its own on a disposable server, fills it with an invented shop, runs `schema`, `find` and
 * `export` through the command itself, compares what they say with what the script knows it wrote, and
 * shows that the database is the same afterwards.
 *
 *   pnpm install && pnpm build
 *   npm install --prefix ../mongodb-driver mongodb@8        # outside the repository
 *   docker run --rm -d -p 127.0.0.1:27017:27017 mongo:8      # or any mongod that holds nothing of value
 *   SERVER_URL=mongodb://127.0.0.1:27017/ STONEKEEP_MONGODB_DRIVER=../mongodb-driver node tools/mongo-proof/run.mjs
 *
 * SERVER_URL must be a login that may create a database, a user and a view (on a mongod started without
 * access control, any). The script WRITES: it creates the database `stonekeep_proba_<random>`, one user
 * `stonekeep_czytelnik_<random>` with the role `read` on it, and removes both at the end (`--keep` leaves
 * the database). It never touches a database it did not make. Stonekeep itself is run with the reading
 * login and writes nothing; that is what is being shown.
 *
 * Any address that is not this computer is refused, unless `--this-is-a-disposable-server` is given.
 *
 * Exit 0: every check passed. 1: a check failed. 2: it did not start. 3: nothing failed, but something
 * could not be shown (for example the server does not enforce roles, or it is the imitation of the tests).
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const say = (text) => process.stdout.write(`${text}\n`);
const stop = (text) => {
  process.stderr.write(`${text}\n`);
  process.exit(2);
};
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const flags = new Set(process.argv.slice(2));
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// ---- the address: this computer, or said to be disposable -------------------------------------------
const serverUrl = process.env.SERVER_URL ?? '';
const address = /^mongodb:\/\/(?:([^@/]*)@)?([^/?]+)(?:\/[^?]*)?(?:\?(.*))?$/.exec(serverUrl);
if (!address)
  stop(
    'SERVER_URL must be the address of a disposable MongoDB server, such as mongodb://127.0.0.1:27017/ .\n' +
      'An address that starts with mongodb+srv:// is never this computer and is not taken.',
  );
const [, , hostList, query = ''] = address;
const hosts = hostList.split(',').map((host) => host.replace(/:\d+$/, '').toLowerCase());
if (!hosts.every((host) => LOCAL.has(host)) && !flags.has('--this-is-a-disposable-server'))
  stop(
    'The server of SERVER_URL is not on this computer. The script creates a database and a user there.\n' +
      'If it is a server that holds nothing of value, add --this-is-a-disposable-server.',
  );

// ---- the driver and the built program --------------------------------------------------------------------
const folder = resolve(process.env.STONEKEEP_MONGODB_DRIVER ?? process.cwd());
const fromFolder = createRequire(join(folder, 'package.json'));
let driver, bson, manifestOfDriver;
try {
  manifestOfDriver = fromFolder('mongodb/package.json');
  driver = fromFolder('mongodb');
  bson = createRequire(fromFolder.resolve('mongodb'))('bson');
} catch {
  stop(
    `There is no mongodb package in ${folder}. Install the official driver outside the repository,\n` +
      'for example: npm install --prefix ../mongodb-driver mongodb@8 , and name that folder in STONEKEEP_MONGODB_DRIVER.',
  );
}
const built = [
  join(root, 'packages/core/dist/index.js'),
  join(root, 'packages/cli/dist/mongo-commands.js'),
];
if (!built.every((file) => existsSync(file)))
  stop('The program is not built: run "pnpm install && pnpm build" first.');
const { mongo } = await import(pathToFileURL(built[0]).href);
const { runMongoCommand } = await import(pathToFileURL(built[1]).href);
const { unzipSync, strFromU8 } = createRequire(join(root, 'packages/cli/package.json'))('fflate');
/** The driver as the program loads it for a user: by version, and by the Node.js it needs. */
const loadDriver = () =>
  mongo.loadMongoDriver({
    version: () => manifestOfDriver.version,
    needsNode: () => manifestOfDriver.engines?.node,
    load: () => import(pathToFileURL(fromFolder.resolve('mongodb')).href),
  });

// ---- the invented shop. Nobody here exists. ----------------------------------------------------------
const { ObjectId, Decimal128, Long, Binary, EJSON } = bson;
const oid = (n) => new ObjectId(n.toString(16).padStart(24, '0'));
const EMAIL = 'anna.kowalska@example.pl';
const SECRETS = [
  EMAIL,
  '90010112345',
  'tok_Zx9Qw7Lk2M',
  '601000111',
  'Kowalska',
  'Lipowa 7',
  '203.0.113.7',
];
const [ANNA, PIOTR, EWA] = [oid(1), oid(2), oid(3)];
const HER_CARD = '9007199254740993'; // beyond 2^53: a JS number cannot hold it
const NEXT_CARD = '9007199254740992';
const SHOP = {
  klienci: [
    {
      _id: ANNA,
      email: EMAIL,
      imie: 'Anna',
      nazwisko: 'Kowalska',
      telefon: '+48 601000111',
      pesel: '90010112345',
      adresId: oid(101),
      kartaId: Long.fromString(HER_CARD),
      zgody: { marketing: true, data: new Date('2026-03-01T10:00:00Z') },
    },
    {
      _id: PIOTR,
      email: 'piotr.nowak@example.pl',
      imie: 'Piotr',
      nazwisko: 'Nowak',
      adresId: oid(102),
      kartaId: Long.fromString(NEXT_CARD),
    },
    {
      _id: EWA,
      email: 'ewa.zielinska@example.pl',
      imie: 'Ewa',
      nazwisko: 'Zielińska',
      adresId: oid(103),
    },
  ],
  adresy: [
    { _id: oid(101), ulica: 'Lipowa 7', miasto: 'Toruń', kod: '87-100' },
    { _id: oid(102), ulica: 'Polna 3', miasto: 'Gniezno', kod: '62-200' },
    { _id: oid(103), ulica: 'Długa 11', miasto: 'Sopot', kod: '81-700' },
  ],
  karty: [
    { _id: Long.fromString(HER_CARD), numer: 'K-1' },
    { _id: Long.fromString(NEXT_CARD), numer: 'K-2' },
  ],
  zamowienia: [
    {
      _id: oid(201),
      klientId: ANNA,
      suma: Decimal128.fromString('129.90'),
      odbiorca: { email: EMAIL },
    },
    // bought together: it names Piotr too
    {
      _id: oid(202),
      klientId: ANNA,
      kupujacy: [ANNA, PIOTR],
      suma: Decimal128.fromString('58.00'),
    },
    { _id: oid(203), klientId: PIOTR, suma: Decimal128.fromString('15.00') },
    // a guest order: no account, her address
    { _id: oid(204), klientId: null, odbiorca: { email: EMAIL, uwagi: 'tok_Zx9Qw7Lk2M' } },
  ],
  pozycje: [
    { _id: oid(301), zamowienieId: oid(201), sku: 'KUBEK-01', ilosc: 2 },
    { _id: oid(302), zamowienieId: oid(201), sku: 'HERBATA-07', ilosc: 1 },
    { _id: oid(303), zamowienieId: oid(203), sku: 'KUBEK-01', ilosc: 1 },
    { _id: oid(304), zamowienieId: oid(202), sku: 'MIOD-02', ilosc: 1 },
  ],
  // another program wrote the id of the author as text
  opinie: [
    { _id: oid(401), autorId: ANNA.toHexString(), tresc: 'Szybka dostawa.', gwiazdki: 5 },
    { _id: oid(402), autorId: PIOTR.toHexString(), tresc: 'W porządku.', gwiazdki: 4 },
  ],
  newsletter: [
    { _id: oid(501), email: EMAIL.toUpperCase() },
    { _id: oid(502), email: 'ewa.zielinska@example.pl' },
  ],
  // not in the config, and larger than the sample: the server is asked for `$sample`
  logi_logowania: Array.from({ length: 250 }, (_, i) => ({
    _id: oid(6000 + i),
    email: i % 50 === 0 ? EMAIL : `osoba${String(i)}@example.pl`,
    ip: '203.0.113.7',
    kiedy: new Date(Date.UTC(2026, 11, 1, 8, 0, i)),
  })),
  produkty: [
    {
      _id: oid(701),
      sku: 'KUBEK-01',
      nazwa: 'Kubek',
      cena: Decimal128.fromString('24.90'),
      miniatura: new Binary(new Uint8Array([1, 2, 3])),
    },
  ],
};
const CONFIG = `version: 1
connection:
  urlEnv: PROBA_MONGO_URL
  database: DATABASE
subject:
  collection: klienci
  keys:
    - field: email
    - field: _id
      type: objectId
collections:
  zamowienia:
    person:
      - path: klientId
      - path: kupujacy
      - path: odbiorca.email
        equals: email
    retain:
      reason: Dowody księgowe przechowujemy pięć lat od końca roku podatkowego.
  opinie:
    person:
      - path: autorId
  newsletter:
    person:
      - path: email
        equals: email
references:
  - from: { collection: pozycje, path: zamowienieId }
    to: { collection: zamowienia, path: _id }
  - from: { collection: klienci, path: adresId }
    to: { collection: adresy, path: _id }
    owned: true
  - from: { collection: klienci, path: kartaId }
    to: { collection: karty, path: _id }
    owned: true
notPersonal:
  produkty: Katalog towarów, bez danych osób.
`;

// ---- checks -----------------------------------------------------------------------------------------
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: ok === true, detail });
  say(
    `${ok === true ? 'ok      ' : 'FAILED  '}${name}${ok === true || detail === '' ? '' : `\n          ${detail}`}`,
  );
};
const unproven = [];
const notShown = (name, why) => {
  unproven.push(name);
  say(`NOT SHOWN  ${name}: ${why}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const code = (error) =>
  typeof error?.code === 'number' ? `code ${String(error.code)}` : (error?.name ?? 'error');

// ---- the run ----------------------------------------------------------------------------------------
const suffix = randomBytes(4).toString('hex');
const database = `stonekeep_proba_${suffix}`;
const reader = { name: `stonekeep_czytelnik_${suffix}`, password: randomBytes(18).toString('hex') };
const work = mkdtempSync(join(tmpdir(), 'stonekeep-mongo-proof-'));
const admin = new driver.MongoClient(serverUrl, {
  appName: 'stonekeep-proof',
  serverSelectionTimeoutMS: 10_000,
});
let made = false;
let userMade = false;
let failedHard;

/** Every collection that is not the server's own: what it is, and a digest of its documents in the order of their ids. */
async function fingerprint(db) {
  const infos = (await db.listCollections({}, { nameOnly: false }).toArray())
    .filter((info) => !info.name.startsWith('system.'))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  const out = {};
  for (const info of infos) {
    const docs = info.type === 'view' ? [] : await db.collection(info.name).find({}).toArray();
    const lines = docs.map((doc) => EJSON.stringify(doc, { relaxed: false })).sort();
    out[info.name] = {
      type: info.type,
      options: EJSON.stringify(info.options ?? {}),
      documents: docs.length,
      sha256: createHash('sha256').update(lines.join('\n')).digest('hex'),
    };
  }
  let dbHash;
  try {
    // per collection, without the ones the server keeps for itself (the profiler writes into one)
    const { collections } = await db.command({ dbHash: 1 });
    dbHash = Object.fromEntries(
      Object.entries(collections)
        .filter(([name]) => !name.startsWith('system.'))
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  } catch {
    dbHash = undefined; // not every login may ask for it; the digests above stand without it
  }
  return { collections: out, dbHash };
}

async function stonekeep(argv, url) {
  const io = { out: '', err: '' };
  const exit = await runMongoCommand(
    argv,
    {
      stdout: (t) => (io.out += t),
      stderr: (t) => (io.err += t),
      cwd: work,
      env: { PROBA_MONGO_URL: url, OSOBA: EMAIL },
    },
    { loadDriver, now: () => new Date() },
  );
  return { exit, ...io };
}

try {
  await admin.connect();
  const info = await admin.db('admin').command({ buildInfo: 1 });
  const imitation = info.stonekeepImitation === true;
  say(
    `Server: MongoDB ${String(info.version)}${imitation ? '. NOT A REAL SERVER: it is the imitation of the tests and says so itself' : ''}`,
  );
  say(`Driver: mongodb ${String(manifestOfDriver.version)}, Node.js ${process.versions.node}`);
  say(`Database of this run: ${database}\n`);
  if (imitation)
    notShown(
      'anything about a MongoDB server',
      'this is the imitation of the tests; the run shows only that the script works',
    );

  const db = admin.db(database);
  if ((await db.listCollections({}, { nameOnly: true }).toArray()).length > 0)
    throw new Error('the database of this run already exists; nothing was touched');
  made = true;
  for (const [name, docs] of Object.entries(SHOP)) await db.collection(name).insertMany(docs);
  await db.createCollection('klienci_widok', {
    viewOn: 'klienci',
    pipeline: [{ $project: { email: 1 } }],
  });
  await db.createCollection('zdarzenia', { capped: true, size: 4096 });
  await db.collection('zdarzenia').insertOne({ _id: oid(901), typ: 'start' });

  // A login that may only read. Whether the server holds it to that is asked once, before anything is measured.
  let readerUrl = serverUrl;
  try {
    await db.command({
      createUser: reader.name,
      pwd: reader.password,
      roles: [{ role: 'read', db: database }],
    });
    userMade = true;
    const options = [
      `authSource=${database}`,
      ...query.split('&').filter((part) => part !== '' && !/^authSource=/i.test(part)),
    ];
    readerUrl = `mongodb://${reader.name}:${reader.password}@${hostList}/?${options.join('&')}`;
    const asReader = new driver.MongoClient(readerUrl, {
      appName: 'stonekeep-proof',
      serverSelectionTimeoutMS: 10_000,
    });
    try {
      await asReader.connect();
      await asReader.db(database).collection('proba_uprawnien').insertOne({ _id: 1 });
      await db.collection('proba_uprawnien').drop();
      notShown(
        'the role "read" stops a write',
        'this server let the reading login write: it runs without access control (start mongod with --auth)',
      );
    } catch (error) {
      check(
        'the reading login is refused a write by the server (code 13), so Stonekeep runs with a login that cannot write',
        error?.code === 13,
        code(error),
      );
    } finally {
      await asReader.close();
    }
  } catch (error) {
    notShown(
      'a login with the role "read"',
      `the user could not be created (${code(error)}); Stonekeep runs with the login of SERVER_URL`,
    );
  }

  writeFileSync(join(work, 'stonekeep.mongo.yaml'), CONFIG.replace('DATABASE', database));
  const before = await fingerprint(db);
  let profiling = false;
  try {
    await db.command({ profile: 2 });
    profiling = true;
  } catch (error) {
    notShown(
      'the list of operations the server saw',
      `the profiler could not be turned on (${code(error)})`,
    );
  }

  // ---- schema
  const schemaText = await stonekeep(['schema'], readerUrl);
  const schemaRun = await stonekeep(['schema', '--json'], readerUrl);
  check(
    'schema ends with 0',
    schemaText.exit === 0 && schemaRun.exit === 0,
    schemaText.err || schemaRun.err,
  );
  const schema = schemaRun.exit === 0 ? JSON.parse(schemaRun.out) : { collections: [] };
  const by = Object.fromEntries(schema.collections.map((c) => [c.collection, c]));
  check(
    'schema names the version of the server',
    schema.serverVersion === info.version,
    `${String(schema.serverVersion)} / ${String(info.version)}`,
  );
  const there = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .sort();
  check(
    'schema lists every collection the server lists',
    same(Object.keys(by).sort(), there),
    `${Object.keys(by).sort().join(' ')} / ${there.join(' ')}`,
  );
  check(
    'a view is called a view and a capped collection capped',
    by.klienci_widok?.kind === 'view' && by.zdarzenia?.kind === 'capped',
    `${String(by.klienci_widok?.kind)}, ${String(by.zdarzenia?.kind)}`,
  );
  if (profiling)
    check(
      'the collection of the server itself (system.profile) is named and not opened',
      by['system.profile']?.kind === 'system' && by['system.profile']?.read === false,
    );
  /** The fields of a collection with their types, in the order of their names. */
  const types = (collection) =>
    Object.fromEntries(
      (by[collection]?.fields ?? [])
        .map((f) => [f.path, f.types.join('|')])
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  check(
    'the fields of klienci, with their types: an ObjectId, a 64-bit integer, a date in a nested document',
    same(types('klienci'), {
      _id: 'objectId',
      adresId: 'objectId',
      email: 'string',
      imie: 'string',
      kartaId: 'long',
      nazwisko: 'string',
      pesel: 'string',
      telefon: 'string',
      zgody: 'object',
      'zgody.data': 'date',
      'zgody.marketing': 'boolean',
    }),
    JSON.stringify(types('klienci')),
  );
  check(
    'a decimal and a binary field are named as such',
    types('zamowienia').suma === 'decimal' && types('produkty').miniatura === 'binary',
    `${String(types('zamowienia').suma)}, ${String(types('produkty').miniatura)}`,
  );
  check(
    'klienci is read whole (3 documents)',
    by.klienci?.whole === true && by.klienci?.sampled === 3,
    JSON.stringify({ whole: by.klienci?.whole, sampled: by.klienci?.sampled }),
  );
  check(
    'of 250 documents a sample of 200 is read, through $sample, and it says so',
    by.logi_logowania?.sampled === 200 &&
      by.logi_logowania?.whole === false &&
      by.logi_logowania?.estimated === 250,
    JSON.stringify({
      sampled: by.logi_logowania?.sampled,
      whole: by.logi_logowania?.whole,
      estimated: by.logi_logowania?.estimated,
    }),
  );

  // ---- find
  const findText = await stonekeep(['find', '--subject-env', 'OSOBA'], readerUrl);
  const findRun = await stonekeep(['find', '--subject-env', 'OSOBA', '--json'], readerUrl);
  check(
    'find ends with 4: something is open, and it says so',
    findText.exit === 4 && findRun.exit === 4,
    `${String(findText.exit)}, ${String(findRun.exit)} ${findRun.err}`,
  );
  const found = findRun.out.startsWith('{') ? JSON.parse(findRun.out) : {};
  const counted = (found.collections ?? []).map((c) => [c.collection, c.documents, c.shared]);
  check(
    'her documents: one account, her address, her card and not the card with the next number, two orders and a shared one, two lines',
    same(counted, [
      ['adresy', 1, 0],
      ['karty', 1, 0],
      ['klienci', 1, 0],
      ['pozycje', 2, 0],
      ['zamowienia', 2, 1],
    ]),
    JSON.stringify(counted),
  );
  // the same counts asked of the server directly, by another query than the one of the program
  const direct = [
    await db.collection('zamowienia').countDocuments({ klientId: ANNA }),
    await db.collection('zamowienia').countDocuments({ kupujacy: ANNA }),
    await db.collection('zamowienia').countDocuments({ 'odbiorca.email': EMAIL }),
    await db.collection('karty').countDocuments({ _id: Long.fromString(HER_CARD) }),
  ];
  check(
    'the server itself counts 2 orders by her id, 1 bought together, 2 by her address, 1 card',
    same(direct, [2, 1, 2, 1]),
    JSON.stringify(direct),
  );
  const asked = (found.questions ?? []).map(
    (q) =>
      `${q.kind} ${q.collection}${q.path ? `.${q.path}` : ''}${q.documents ? ` ${String(q.documents)}` : ''}`,
  );
  for (const question of [
    'other_type opinie.autorId 1',
    'other_spelling newsletter.email 1',
    'shared zamowienia 1',
    'not_searched logi_logowania',
    'not_searched klienci_widok',
  ])
    check(`it asks: ${question}`, asked.includes(question), asked.join('; '));
  check('it does not say "that is all"', found.complete === false && found.deletion === 'refused');

  // ---- export
  const zipFile = join(work, 'kopia.zip');
  const dry = await stonekeep(['export', '--subject-env', 'OSOBA', '--dry-run'], readerUrl);
  check(
    'export --dry-run writes no file',
    dry.exit === 4 && !existsSync(zipFile),
    `${String(dry.exit)} ${dry.err}`,
  );
  const exported = await stonekeep(
    ['export', '--subject-env', 'OSOBA', '--out', 'kopia.zip'],
    readerUrl,
  );
  check(
    'export writes the copy',
    exported.exit === 4 && existsSync(zipFile),
    `${String(exported.exit)} ${exported.err}`,
  );
  const zip = existsSync(zipFile) ? unzipSync(readFileSync(zipFile)) : {};
  const file = (name) => (zip[name] ? strFromU8(zip[name]) : '');
  const rows = (name) => (file(name) === '' ? [] : JSON.parse(file(name)).rows);
  const sums = file('SHA256SUMS')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(/\s+/));
  check(
    'every file of the copy has the SHA-256 that SHA256SUMS says',
    sums.length > 0 &&
      sums.every(
        ([sum, name]) =>
          zip[name.replace(/^\*/, '')] &&
          createHash('sha256').update(zip[name.replace(/^\*/, '')]).digest('hex') === sum,
      ),
  );
  const manifest = file('manifest.json') === '' ? {} : JSON.parse(file('manifest.json'));
  check(
    'the manifest says how far the reading of MongoDB was checked, and that the copy is not whole',
    manifest.checked === mongo.checkedFor(info.version) && manifest.complete === false,
    String(manifest.checked),
  );
  const [her] = rows('data/klienci.json');
  check(
    'her document in the copy, with its types: $oid, $numberLong beyond 2^53 to the last digit, $date',
    rows('data/klienci.json').length === 1 &&
      same(her?._id, { $oid: ANNA.toHexString() }) &&
      same(her?.kartaId, { $numberLong: HER_CARD }) &&
      same(her?.zgody?.data, { $date: '2026-03-01T10:00:00.000Z' }) &&
      her?.email === EMAIL,
    JSON.stringify(her),
  );
  check(
    'her card and no other',
    same(rows('data/karty.json'), [{ _id: { $numberLong: HER_CARD }, numer: 'K-1' }]),
    file('data/karty.json'),
  );
  const orders = rows('data/zamowienia.json');
  check(
    'her two orders with $numberDecimal; the order bought together and the order of Piotr are not in the copy',
    same(orders.map((o) => o._id.$oid).sort(), [oid(201).toHexString(), oid(204).toHexString()]) &&
      orders.some((o) => same(o.suma, { $numberDecimal: '129.90' })),
    JSON.stringify(orders.map((o) => o._id)),
  );
  check(
    'nothing of opinie, newsletter or the logs is in the copy',
    !Object.keys(zip).some((name) => /opinie|newsletter|logi/.test(name)),
    Object.keys(zip).join(' '),
  );

  // ---- what is printed, and what is refused
  const printed = [schemaText, schemaRun, findText, findRun, dry, exported]
    .map((r) => r.out + r.err)
    .join('\n');
  const leaked = [
    ...SECRETS,
    reader.password,
    ...hosts.filter((host) => host !== 'localhost'),
    reader.name,
  ].filter((secret) => printed.includes(secret));
  check(
    'no output holds a value of a document, the login or the address',
    leaked.length === 0,
    `${String(leaked.length)} of them`,
  );
  check(
    'every output says what was checked and what was not, and that this server is another version where it is',
    [schemaText, findText, exported].every(
      (r) =>
        r.out.includes(mongo.CHECKED_PL) &&
        r.out.includes('Ten serwer podaje') === (info.version !== mongo.CHECKED_SERVER) &&
        r.out.includes(mongo.otherServerPl(String(info.version)) ?? ''),
    ),
  );
  const refused = await stonekeep(['delete', '--subject-env', 'OSOBA', '--apply'], readerUrl);
  check('delete is refused with 5', refused.exit === 5);
  if (userMade) {
    const wrong = await stonekeep(
      ['schema'],
      readerUrl.replace(reader.password, 'zle-haslo-proby'),
    );
    check(
      'a wrong password: exit 2, the variable is named, nothing of the address',
      wrong.exit === 2 &&
        wrong.out === '' &&
        wrong.err.includes('PROBA_MONGO_URL') &&
        !wrong.err.includes(reader.name) &&
        !hosts.some((host) => host !== 'localhost' && wrong.err.includes(host)),
      wrong.err.trim(),
    );
  }

  // ---- the database afterwards
  if (profiling) {
    await db.command({ profile: 0 });
    const seen = await db.collection('system.profile').find({ appName: 'stonekeep' }).toArray();
    const names = [
      ...new Set(seen.map((entry) => Object.keys(entry.command ?? {})[0] ?? entry.op)),
    ].sort();
    const reads = [
      'aggregate',
      'buildInfo',
      'count',
      'endSessions',
      'find',
      'getMore',
      'hello',
      'isMaster',
      'ismaster',
      'killCursors',
      'listCollections',
      'ping',
      'saslContinue',
      'saslStart',
    ];
    const writes = seen.filter((entry) => ['insert', 'update', 'remove'].includes(entry.op)).length;
    check(
      `the server saw only readings from Stonekeep (${String(seen.length)} operations: ${names.join(', ')})`,
      seen.length > 0 && writes === 0 && names.every((name) => reads.includes(name)),
      names.join(', '),
    );
  }
  const after = await fingerprint(db);
  check(
    `the database is unchanged: ${String(Object.keys(before.collections).length)} collections, every document byte for byte`,
    same(before.collections, after.collections),
    JSON.stringify(
      Object.entries(after.collections)
        .filter(([name, value]) => !same(value, before.collections[name]))
        .map(([name]) => name),
    ),
  );
  if (before.dbHash !== undefined)
    check(
      'dbHash of the server, collection by collection, is the same before and after',
      same(before.dbHash, after.dbHash),
      `${JSON.stringify(before.dbHash)} / ${JSON.stringify(after.dbHash)}`,
    );
  else
    notShown(
      'dbHash of the server',
      'this login may not ask for it; the digests of the script stand',
    );

  const failed = results.filter((r) => !r.ok);
  say('');
  if (failed.length === 0 && unproven.length === 0)
    say(
      `ALL ${String(results.length)} CHECKS PASSED on MongoDB ${String(info.version)} with mongodb ${String(manifestOfDriver.version)}, Node.js ${process.versions.node}, ${new Date().toISOString().slice(0, 10)}.\n` +
        'Keep this line: packages/docs/mongodb.md lists the runs on a real server, and a server or driver that is not there yet is news.',
    );
  else
    say(
      `${String(results.length - failed.length)} of ${String(results.length)} checks passed, ${String(failed.length)} failed, ${String(unproven.length)} not shown.`,
    );
  process.exitCode = failed.length > 0 ? 1 : unproven.length > 0 ? 3 : 0;
} catch (error) {
  failedHard = error;
} finally {
  // Only what this run made.
  try {
    if (userMade) await admin.db(database).command({ dropUser: reader.name });
    if (made && !flags.has('--keep')) await admin.db(database).dropDatabase();
  } catch (error) {
    say(
      `Could not clean up (${code(error)}): remove the database ${database} and the user ${reader.name} by hand.`,
    );
  }
  await admin.close().catch(() => undefined);
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
if (failedHard !== undefined) {
  // the text of the driver can repeat the address with its password: only what kind of error it was
  process.stderr.write(
    `The run did not finish: ${failedHard instanceof Error && !/^Mongo/.test(failedHard.name) ? failedHard.message : code(failedHard)} (${String(failedHard?.name ?? '')}).\n`,
  );
  process.exitCode = 1;
}
