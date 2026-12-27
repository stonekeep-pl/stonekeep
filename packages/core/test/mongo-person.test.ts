/**
 * The documents of one person in MongoDB, and what the search must never do. Every statement here was
 * checked against the stand-in driver of `mongo-standin.ts`, not against a server.
 */
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildMongoCopy } from '../src/mongo/copy.js';
import {
  findPerson,
  withMongo,
  type Doc,
  type MongoConfig,
  type MongoFound,
} from '../src/mongo/index.js';
import {
  ANNA,
  CONFIG_YAML,
  EWA,
  judging,
  leaked,
  PIOTR,
  SECRETS,
  shop,
  shopConfig,
} from './mongo-shop.js';
import { Long, oid, standIn, type StandInCollection } from './mongo-standin.js';

const rules = judging();
type Data = Record<string, StandInCollection | Doc[]>;

async function find(
  options: {
    data?: Data;
    config?: MongoConfig;
    subject?: string;
    keyField?: string;
  } = {},
): Promise<MongoFound & { calls: ReturnType<typeof standIn>['calls'] }> {
  const { driver, calls } = standIn({ sklep: options.data ?? shop() });
  const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
  const found = await findPerson({
    config: options.config ?? shopConfig(),
    db,
    driver,
    subject: options.subject ?? SECRETS.email,
    keyField: options.keyField,
    judging: rules,
  });
  return { ...found, calls };
}
const ids = (docs: Doc[] | undefined): number[] =>
  (docs ?? []).map((d) => Number.parseInt(String(d['_id']), 16)).sort((a, b) => a - b);
const kinds = (found: MongoFound): string[] =>
  found.result.questions
    .map(
      (q) =>
        `${q.kind} ${q.collection}${q.path === undefined ? '' : `.${q.path}`}${q.documents === undefined ? '' : ` ${q.documents}`}`,
    )
    .sort();

describe('the documents of one person', () => {
  it('are found by her key, by the fields that hold a value of hers, and along the references', async () => {
    const found = await find();
    expect(found.result.subjectDocuments).toBe(1);
    expect(ids(found.hers.get('klienci'))).toEqual([1]);
    // 201 by her id, 204 a guest order by her address; 202 names Piotr too
    expect(ids(found.hers.get('zamowienia'))).toEqual([201, 204]);
    expect(ids(found.shared.get('zamowienia'))).toEqual([202]);
    // the lines of her order; not the line of the shared order, not Piotr's
    expect(ids(found.hers.get('pozycje'))).toEqual([301, 302]);
    expect(ids(found.hers.get('adresy'))).toEqual([101]);
    expect(found.result.collections).toEqual([
      { collection: 'adresy', documents: 1, shared: 0, via: ['klienci.adresId -> adresy._id'] },
      { collection: 'klienci', documents: 1, shared: 0, via: ['email'] },
      {
        collection: 'pozycje',
        documents: 2,
        shared: 0,
        via: ['pozycje.zamowienieId -> zamowienia._id'],
      },
      {
        collection: 'zamowienia',
        documents: 2,
        shared: 1,
        via: ['klientId', 'kupujacy', 'odbiorca.email'],
        retained: true,
      },
    ]);
  });

  it('nothing of the result holds a value: only names, kinds and counts', async () => {
    const found = await find();
    const text = JSON.stringify(found.result);
    expect(leaked(text)).toEqual([]);
    expect(text).not.toMatch(/@|\d{5}|Lipowa|Anna/);
  });

  it('reads only: no call that is not a reading reaches the driver', async () => {
    const { calls } = await find();
    expect([...new Set(calls.map((c) => c.method))].sort()).toEqual([
      'countDocuments',
      'cursor.close',
      'estimatedDocumentCount',
      'find',
      'listCollections',
    ]);
    // the stand-in itself: anything else throws, a write the loudest
    const { driver } = standIn({ sklep: shop() });
    const collection = new driver.MongoClient('mongodb://localhost/')
      .db('sklep')
      .collection('klienci') as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const write of [
      'insertOne',
      'updateMany',
      'deleteOne',
      'deleteMany',
      'replaceOne',
      'bulkWrite',
      'drop',
      'findOneAndDelete',
    ])
      expect(() => collection[write]?.({}), write).toThrow(/asked to WRITE/);
    expect(() => collection['distinct']?.('email')).toThrow(/not written against it/);
  });
});

describe('a document that also names somebody else', () => {
  it('two customers on one order: it is counted apart, asked about, and nothing is found through it', async () => {
    const found = await find();
    expect(kinds(found)).toContain('shared zamowienia 1');
    expect(ids(found.hers.get('pozycje'))).not.toContain(304);
    expect(ids(found.shared.get('pozycje'))).toEqual([]);
  });

  it('the recipient of her order is another person: the order is not hers alone', async () => {
    const data = shop();
    (data['zamowienia'] as Doc[]).push({
      _id: oid(205),
      klientId: ANNA,
      odbiorca: { email: 'piotr.nowak@example.pl' },
    });
    const found = await find({ data });
    expect(ids(found.shared.get('zamowienia'))).toEqual([202, 205]);
    expect(ids(found.hers.get('zamowienia'))).toEqual([201, 204]);
  });

  it('an address two customers live at is named and not taken as hers', async () => {
    const data = shop();
    ((data['klienci'] as Doc[])[1] as Doc)['adresId'] = oid(101);
    const found = await find({ data });
    expect(ids(found.hers.get('adresy'))).toEqual([]);
    expect(ids(found.shared.get('adresy'))).toEqual([101]);
    expect(kinds(found)).toContain('shared adresy 1');
    // Piotr's own documents are not hers because they share an address
    expect(ids(found.hers.get('klienci'))).toEqual([1]);
  });

  it('the same e-mail on two accounts: neither account is taken as hers, and nothing is found by their ids', async () => {
    const data = shop();
    (data['klienci'] as Doc[]).push({
      _id: oid(4),
      email: SECRETS.email,
      imie: 'Anna',
      nazwisko: 'Inna',
      adresId: oid(103),
    });
    (data['zamowienia'] as Doc[]).push({ _id: oid(206), klientId: oid(4) });
    const found = await find({ data });
    expect(found.result.subjectDocuments).toBe(0);
    expect(kinds(found)).toContain('subject_not_unique klienci.email 2');
    expect(ids(found.shared.get('klienci'))).toEqual([1, 4]);
    expect(found.hers.get('klienci')).toBeUndefined();
    // By the typed address itself, which is hers whoever the accounts belong to. Order 201 has her address
    // and the id of an account, and no account is known to be hers: it names somebody, so it is not hers alone.
    expect(ids(found.hers.get('zamowienia'))).toEqual([204]);
    expect(ids(found.shared.get('zamowienia'))).toEqual([201]);
    expect(found.hers.get('adresy')).toBeUndefined();
    expect(found.result.complete).toBe(false);
    // by a key that is one account, she is one person again
    const one = await find({ data, subject: ANNA.toHexString(), keyField: '_id' });
    expect(one.result.subjectDocuments).toBe(1);
    expect(ids(one.hers.get('zamowienia'))).toEqual([201, 204]);
  });

  it('a line that names an order of hers and an order of somebody else is shared', async () => {
    const data = shop();
    (data['pozycje'] as Doc[]).push({ _id: oid(305), zamowienieId: [oid(201), oid(203)] });
    const found = await find({ data });
    expect(ids(found.shared.get('pozycje'))).toEqual([305]);
    expect(ids(found.hers.get('pozycje'))).toEqual([301, 302]);
  });
});

describe('a key in another type or spelling', () => {
  it('an ObjectId never equals the text of its digits: such documents are asked about, not taken', async () => {
    const found = await find();
    expect(found.hers.get('opinie')).toBeUndefined();
    expect(kinds(found)).toContain('other_type opinie.autorId 1');
    expect(found.result.complete).toBe(false);
  });

  it('after the config says in which type the collection keeps the key, they are hers', async () => {
    const config = shopConfig((y) =>
      y.replace('      - path: autorId\n', '      - path: autorId\n        as: string\n'),
    );
    const found = await find({ config });
    expect(ids(found.hers.get('opinie'))).toEqual([401]);
    expect(kinds(found).filter((k) => k.startsWith('other_type'))).toEqual([]);
  });

  it('a number never equals the text of its digits, in the people collection either', async () => {
    const data: Data = {
      osoby: [
        { _id: 7, nazwa: 'pierwsza' },
        { _id: '7', nazwa: 'druga' },
      ],
      wpisy: [
        { _id: 1, osoba: 7 },
        { _id: 2, osoba: '7' },
      ],
    };
    const config = shopConfig(
      () => `version: 1
connection: { database: sklep }
subject: { collection: osoby, keys: [{ field: _id, type: number }] }
collections: { wpisy: { person: [{ path: osoba }] } }
`,
    );
    const found = await find({ data, config, subject: '7' });
    expect(found.hers.get('osoby')?.map((d) => d['nazwa'])).toEqual(['pierwsza']);
    expect(found.hers.get('wpisy')?.map((d) => d['_id'])).toEqual([1]);
    expect(kinds(found)).toEqual(['other_type osoby._id 1', 'other_type wpisy.osoba 1']);
  });

  it('a 64-bit number of hers that another collection keeps as text is asked about, as bigint and as the class of the driver', async () => {
    const data = (): Data => ({
      osoby: [{ _id: 7, karta: new Long('9007199254740993') }],
      karty: [
        { _id: 1, numer: new Long('9007199254740993') },
        { _id: 2, numer: '9007199254740993' },
        { _id: 3, numer: new Long('9007199254740992') },
      ],
    });
    const config = shopConfig(
      () => `version: 1
connection: { database: sklep }
subject: { collection: osoby, keys: [{ field: _id, type: number }] }
collections: { karty: { person: [{ path: numer, equals: karta }] } }
`,
    );
    // without `useBigInt64` the driver hands out its class for a number this large
    const asClass = await find({ data: data(), config, subject: '7' });
    // with it, as the adapter opens every connection, a bigint
    const stand = standIn({ sklep: data() });
    const asBigint = await withMongo(
      stand.driver,
      config,
      { STONEKEEP_MONGO_URL: 'mongodb://localhost/' },
      (db) => findPerson({ config, db, driver: stand.driver, subject: '7', judging: rules }),
    );
    for (const found of [asClass, asBigint]) {
      expect(found.hers.get('karty')?.map((d) => d['_id'])).toEqual([1]);
      expect(kinds(found)).toEqual(['other_type karty.numer 1']);
    }
  });

  it('other letter case, or spaces around the address: asked about, not taken and not passed by', async () => {
    const found = await find();
    expect(found.hers.get('newsletter')).toBeUndefined();
    expect(kinds(found).filter((k) => k.startsWith('other_spelling'))).toEqual([]);
    // `Anna.Kowalska@Example.PL` is neither the small nor the capital form: this the search does NOT see
    const data = shop();
    (data['newsletter'] as Doc[]).push(
      { _id: oid(503), email: SECRETS.email.toUpperCase() },
      { _id: oid(504), email: `${SECRETS.email} ` },
    );
    const again = await find({ data });
    expect(kinds(again)).toContain('other_spelling newsletter.email 2');
    expect(again.hers.get('newsletter')).toBeUndefined();
  });

  it('letters with and without Polish marks are different people', async () => {
    const data: Data = {
      klienci: [
        { _id: 1, email: 'zolw@example.pl' },
        { _id: 2, email: 'żółw@example.pl' },
      ],
    };
    const config = shopConfig(
      () =>
        'version: 1\nconnection: { database: sklep }\nsubject: { collection: klienci, keys: [{ field: email }] }\n',
    );
    const found = await find({ data, config, subject: 'żółw@example.pl' });
    expect(found.hers.get('klienci')?.map((d) => d['_id'])).toEqual([2]);
  });

  it('a key that cannot be of the type of the config ends the run, and the key is not repeated', async () => {
    const error = await find({ subject: SECRETS.email, keyField: '_id' }).catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/nie jest wartością typu objectId/);
    expect(leaked((error as Error).message)).toEqual([]);
    await expect(find({ keyField: 'telefon' })).rejects.toThrow(/nie ma wśród subject\.keys/);
  });

  it('nobody has the key: said, and the guest order is still found by the typed address', async () => {
    const data = shop();
    (data['klienci'] as Doc[]).shift();
    const found = await find({ data });
    expect(kinds(found)).toContain('subject_not_found klienci.email');
    // 201 carries the id of an account that is not there any more: whose it was cannot be told
    expect(ids(found.hers.get('zamowienia'))).toEqual([204]);
    expect(ids(found.shared.get('zamowienia'))).toEqual([201]);
    // of somebody who is nowhere, nothing is found and nothing is open but the other collection
    const nobody = await find({ subject: 'nikt@example.pl' });
    expect(nobody.hers.size).toBe(0);
    expect(kinds(nobody)).toEqual([
      'not_searched logi_logowania',
      'subject_not_found klienci.email',
    ]);
  });
});

describe('"that is all" is never said when it is not', () => {
  it('a collection outside the config whose names look personal is named as not searched', async () => {
    const found = await find();
    expect(found.result.notSearched).toEqual([
      {
        collection: 'logi_logowania',
        kind: 'collection',
        personal: expect.any(Number) as number,
        toDecide: expect.any(Number) as number,
      },
    ]);
    expect(found.result.notSearched[0]?.personal).toBeGreaterThan(0);
    expect(found.result.noSign).toEqual(['stany_magazynu']);
    expect(found.result.complete).toBe(false);
    // `produkty` has a written reason and is not looked at
    expect(found.calls.some((c) => c.collection === 'produkty')).toBe(false);
  });

  it('with every collection settled and no question open, it is whole', async () => {
    const data = shop();
    delete data['logi_logowania'];
    delete data['opinie'];
    (data['zamowienia'] as Doc[]).splice(1, 1);
    const found = await find({
      data,
      config: shopConfig((y) => y.replace('  opinie:\n    person:\n      - path: autorId\n', '')),
    });
    expect(kinds(found)).toEqual([]);
    expect(found.result.complete).toBe(true);
  });

  it('a view over people is named as not searched', async () => {
    const data = shop();
    data['v_kontakty'] = {
      docs: [{ _id: 1, email: SECRETS.email, telefon: SECRETS.phone }],
      type: 'view',
      options: { viewOn: 'klienci' },
    };
    const found = await find({ data });
    expect(found.result.notSearched.map((n) => `${n.collection} ${n.kind}`)).toEqual([
      'logi_logowania collection',
      'v_kontakty view',
    ]);
  });

  it('a time limit in a collection of the config is said, and the run goes on', async () => {
    const data = shop();
    data['zamowienia'] = { docs: data['zamowienia'] as Doc[], takesMs: 60_000 };
    const found = await find({ data });
    expect(kinds(found)).toContain('time_limit zamowienia');
    expect(found.hers.get('zamowienia')).toBeUndefined();
    expect(ids(found.hers.get('adresy'))).toEqual([101]);
    expect(found.result.complete).toBe(false);
  });

  it('a time limit in a collection outside the config: not searched, whatever its names', async () => {
    const data = shop();
    data['stany_magazynu'] = { docs: data['stany_magazynu'] as Doc[], takesMs: 60_000 };
    const found = await find({ data });
    expect(found.result.notSearched.map((n) => n.collection)).toContain('stany_magazynu');
    expect(kinds(found)).toContain('time_limit stany_magazynu');
  });

  it('more documents than the limit: said, and the rest is not made up', async () => {
    const data = shop();
    (data['zamowienia'] as Doc[]).push(
      ...Array.from({ length: 30 }, (_, i) => ({ _id: oid(1000 + i), klientId: ANNA })),
    );
    const found = await find({ data, config: shopConfig((y) => `${y}maxDocuments: 10\n`) });
    expect(kinds(found)).toContain('too_many zamowienia.klientId');
    expect(found.result.complete).toBe(false);
  });

  it('a collection of the config that the database does not have is said', async () => {
    const data = shop();
    delete data['newsletter'];
    const found = await find({ data });
    expect(kinds(found)).toContain('no_collection newsletter');
  });

  it('references in a circle end, and a chain longer than the depth is said', async () => {
    // a thread of messages: each names the one before it, the last names the first
    const data: Data = {
      klienci: [{ _id: 1, email: SECRETS.email }],
      wiadomosci: [
        { _id: 10, autor: 1, poprzednia: 14 },
        ...[11, 12, 13, 14].map((n) => ({ _id: n, poprzednia: n - 1 })),
      ],
    };
    const yaml = (depth: number): string => `version: 1
connection: { database: sklep }
subject: { collection: klienci, keys: [{ field: email }] }
collections: { wiadomosci: { person: [{ path: autor }] } }
references:
  - from: { collection: wiadomosci, path: poprzednia }
    to: { collection: wiadomosci, path: _id }
depth: ${depth}
`;
    const whole = await find({ data, config: shopConfig(() => yaml(6)) });
    expect(
      whole.hers
        .get('wiadomosci')
        ?.map((d) => d['_id'])
        .sort(),
    ).toEqual([10, 11, 12, 13, 14]);
    expect(kinds(whole)).toEqual([]);
    const short = await find({ data, config: shopConfig(() => yaml(2)) });
    expect(
      short.hers
        .get('wiadomosci')
        ?.map((d) => d['_id'])
        .sort(),
    ).toEqual([10, 11, 12]);
    expect(kinds(short)).toEqual(['depth wiadomosci']);
    expect(short.result.complete).toBe(false);
  });

  it('somebody else is never found: the documents of Ewa stay out of everything', async () => {
    const found = await find();
    const all = [...found.hers.values(), ...found.shared.values()].flat();
    expect(JSON.stringify(all)).not.toContain('ewa.zielinska');
    expect(all.some((d) => String(d['_id']) === EWA.toHexString())).toBe(false);
    expect(all.some((d) => String(d['_id']) === PIOTR.toHexString())).toBe(false);
  });
});

describe('a copy', () => {
  const files = (zip: Uint8Array): Record<string, string> =>
    Object.fromEntries(
      Object.entries(unzipSync(zip)).map(([name, data]) => [name, strFromU8(data)]),
    );

  it('is the ZIP of the relational engine: a table per collection, digests, and what is not in it', async () => {
    const found = await find();
    const config = shopConfig();
    const { zip, manifest } = buildMongoCopy(found, config, new Date('2026-12-27T10:00:00Z'));
    const inside = files(zip);
    expect(Object.keys(inside).sort()).toEqual([
      'SHA256SUMS',
      'data/adresy.csv',
      'data/adresy.json',
      'data/klienci.csv',
      'data/klienci.json',
      'data/pozycje.csv',
      'data/pozycje.json',
      'data/zamowienia.csv',
      'data/zamowienia.json',
      'manifest.json',
    ]);
    expect(manifest.complete).toBe(false);
    expect(manifest.missing).toEqual([{ table: 'logi_logowania' }]);
    expect(manifest.leftOut).toEqual([
      { table: 'zamowienia', rows: 1, columns: ['klientId', 'kupujacy', 'odbiorca.email', '_id'] },
    ]);
    expect(manifest.tables.map((t) => `${t.table} ${t.rows}`)).toEqual([
      'adresy 1',
      'klienci 1',
      'pozycje 2',
      'zamowienia 2',
    ]);
    const people = JSON.parse(inside['data/klienci.json'] ?? '') as { rows: Doc[] };
    expect(people.rows).toEqual([
      {
        _id: { $oid: ANNA.toHexString() },
        email: SECRETS.email,
        imie: 'Anna',
        nazwisko: SECRETS.surname,
        telefon: `+48 ${SECRETS.phone}`,
        pesel: SECRETS.pesel,
        adresId: { $oid: oid(101).toHexString() },
        zgody: { marketing: true, data: { $date: '2026-03-01T10:00:00.000Z' } },
      },
    ]);
    // nothing of Piotr, and not the order he shares with her
    const everything = Object.values(inside).join('\n');
    expect(everything).not.toMatch(/piotr|Nowak|Polna/);
    expect(everything).not.toContain(oid(202).toHexString());
  });

  it('with "shared: include" the shared documents are in it and marked', async () => {
    const config = shopConfig((y) => y.replace('    retain:', '    shared: include\n    retain:'));
    const found = await find({ config });
    const { manifest } = buildMongoCopy(found, config, new Date('2026-12-27T10:00:00Z'));
    expect(manifest.leftOut).toBeUndefined();
    expect(manifest.alsoOthers).toEqual([
      { table: 'zamowienia', rows: 1, columns: ['klientId', 'kupujacy', 'odbiorca.email', '_id'] },
    ]);
    expect(manifest.tables.find((t) => t.table === 'zamowienia')?.rows).toBe(3);
  });
});

describe('the connection', () => {
  const env = {
    SKLEP_MONGO_URL: `mongodb://czytelnik:${SECRETS.password}@db.sklep.example.pl:27017/?tls=true`,
  };

  it('is opened with the read preference and the time limits of the config, and closed after the work', async () => {
    const { driver, clients, calls } = standIn({ sklep: shop() });
    const said = await withMongo(driver, shopConfig(), env, (_db, server) =>
      Promise.resolve(server.version),
    );
    expect(said).toBe('7.0.14');
    expect(clients).toEqual([
      {
        url: env.SKLEP_MONGO_URL,
        options: {
          readPreference: 'primaryPreferred',
          serverSelectionTimeoutMS: 15000,
          connectTimeoutMS: 15000,
          socketTimeoutMS: 35000,
          appName: 'stonekeep',
          retryWrites: false,
          useBigInt64: true,
        },
        closed: true,
      },
    ]);
    expect(
      calls.map((c) => (typeof c.argument === 'string' ? `${c.method} ${c.argument}` : c.method)),
    ).toEqual(['connect', 'command ping', 'command buildInfo']);
  });

  it('names the variable and never the address: not set, not an address, refused by the driver, unreachable', async () => {
    const { driver } = standIn({ sklep: shop() });
    const config = shopConfig();
    const run = (e: Record<string, string>, d = driver): Promise<unknown> =>
      withMongo(d, config, e, () => Promise.resolve(1)).catch(
        (error: unknown) => (error as Error).message,
      );
    expect(await run({})).toBe(
      'Zmienna środowiskowa SKLEP_MONGO_URL (adres bazy MongoDB) nie jest ustawiona. Niczego nie odczytano.',
    );
    const wrong = await run({
      SKLEP_MONGO_URL: `postgres://u:${SECRETS.password}@db.example.pl/x`,
    });
    expect(wrong).toMatch(/^Zmienna środowiskowa SKLEP_MONGO_URL nie zawiera adresu MongoDB/);
    const odd = await run({ SKLEP_MONGO_URL: `mongodb:///${SECRETS.password}` });
    expect(odd).toMatch(/^Sterownik MongoDB nie przyjął adresu ze zmiennej SKLEP_MONGO_URL/);
    const down = await run(env, standIn({ sklep: shop() }, { unreachable: true }).driver);
    expect(down).toMatch(
      /^Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL/,
    );
    for (const message of [wrong, odd, down]) {
      expect(leaked(String(message))).toEqual([]);
      expect(String(message)).not.toMatch(/example\.pl|czytelnik|27017/);
    }
  });

  it('closes the connection after an error of the work too, and the error has no text of the server', async () => {
    const { driver, clients } = standIn({ sklep: shop() }, { refusesBuildInfo: true });
    const error = await withMongo(driver, shopConfig(), env, () =>
      Promise.reject(
        Object.assign(new Error(`bad value ${SECRETS.email}`), {
          name: 'MongoServerError',
          code: 2,
          codeName: 'BadValue',
        }),
      ),
    ).catch((e: unknown) => e);
    expect((error as Error).message).toBe(
      'MongoDB MongoServerError, code 2, BadValue during reading MongoDB',
    );
    expect(clients[0]?.closed).toBe(true);
  });
});

describe('the config', () => {
  it('takes the name of a variable, never an address', () => {
    expect(() => shopConfig((y) => y.replace('SKLEP_MONGO_URL', 'mongodb://u:p@host/db'))).toThrow(
      /NAME of an environment variable/,
    );
  });
  it('refuses a collection that is both searched and "not personal", unknown keys, and "$" in a path', () => {
    expect(() => shopConfig((y) => y.replace('produkty:', 'zamowienia:'))).toThrow(
      /cannot be "not personal"/,
    );
    expect(() => shopConfig((y) => `${y}usun: true\n`)).toThrow(/Invalid MongoDB config/);
    expect(() => shopConfig((y) => y.replace('path: klientId', 'path: $where'))).toThrow(
      /path to a field/,
    );
    expect(() => shopConfig((y) => y.replace('reason: Dowody', 'reason: bo tak #'))).toThrow(
      /reason/,
    );
    expect(() => shopConfig((y) => y.replace('version: 1', 'version: 2'))).toThrow(/version/);
    expect(shopConfig().connection).toEqual({
      urlEnv: 'SKLEP_MONGO_URL',
      database: 'sklep',
      timeoutMs: 30000,
      readPreference: 'primaryPreferred',
    });
    expect(CONFIG_YAML).not.toMatch(/mongodb:\/\//);
  });
});
