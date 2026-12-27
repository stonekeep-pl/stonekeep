/**
 * The adapter with the OFFICIAL `mongodb` driver, over a socket, against a local imitation of the wire
 * protocol (`mongo-wire.ts`). NOT against a MongoDB server: none was at hand, and the imitation answers
 * queries with the code of the stand-in. What is real here is everything on the driver's side of the socket.
 *
 * Runs where `STONEKEEP_MONGODB_DRIVER` names a folder in which `npm install mongodb@8` was run; Stonekeep
 * itself does not depend on the package. Everywhere else every test below is skipped, and says why.
 */
import { describe, expect, it } from 'vitest';
import { buildMongoCopy } from '../src/mongo/copy.js';
import {
  MissingMongoDriverError,
  RUN_WITH,
  WRITTEN_FOR,
  findPerson,
  isTimeLimit,
  judgeSample,
  keyOf,
  loadMongoDriver,
  sampleCollection,
  sanitizeMongoError,
  toExport,
  typeOf,
  withMongo,
  type Doc,
  type MongoConfig,
  type MongoDb,
  type MongoDriver,
} from '../src/mongo/index.js';
import { DRIVER_ENV, SKIPPED, realDriver, toReal } from './mongo-real.js';
import { ANNA, SECRETS, judging, leaked, shop, shopConfig } from './mongo-shop.js';
import {
  Binary,
  CLIENT_OPTIONS,
  Decimal128,
  Long,
  ObjectId,
  Timestamp,
  oid,
  standIn,
  type StandInCollection,
} from './mongo-standin.js';
import {
  READ_COMMANDS,
  wire,
  type Wire,
  type WireCollection,
  type WireOptions,
} from './mongo-wire.js';

const real = realDriver();
const rules = judging();
const NOW = new Date('2026-12-27T10:00:00Z');

type Data = Record<string, StandInCollection | Doc[]>;
type Client = {
  connect(): Promise<unknown>;
  close(): Promise<unknown>;
  db(name: string): {
    collection(name: string): Record<string, (...a: unknown[]) => unknown>;
    command(command: Doc, options?: Doc): Promise<Doc>;
  };
};

/** Every imitation a test of the adapter talked to: at the end, what arrived at all of them is looked at. */
const wires: Wire[] = [];

async function imitation(
  data: Data,
  options: Partial<Omit<WireOptions, 'bson' | 'databases'>> = {},
): Promise<{ wire: Wire; env: Record<string, string>; url: string }> {
  if (!real) throw new Error(SKIPPED);
  const w = await wire({
    bson: real.bson,
    databases: { sklep: toReal(real.bson, data) },
    users: { czytelnik: { password: SECRETS.password, role: 'read' } },
    ...options,
  });
  wires.push(w);
  const url = `mongodb://czytelnik:${SECRETS.password}@127.0.0.1:${String(w.port)}/`;
  return { wire: w, url, env: { SKLEP_MONGO_URL: url } };
}

/** What `schema`, `find` and `export` read, in a form that two runs can be compared in. */
async function everything(
  db: MongoDb,
  driver: MongoDriver,
  config: MongoConfig,
  options: { subject?: string; keyField?: string } = {},
) {
  const infos = await db.listCollections({}, { nameOnly: false, maxTimeMS: 5000 }).toArray();
  const samples = [];
  for (const info of infos) {
    const sample = await sampleCollection(db, info, {
      sample: config.sample,
      timeoutMs: config.connection.timeoutMs,
    });
    samples.push({ ...sample, ...judgeSample(sample, rules) });
  }
  const found = await findPerson({
    config,
    db,
    driver,
    subject: options.subject ?? SECRETS.email,
    keyField: options.keyField,
    judging: rules,
  });
  const { manifest } = buildMongoCopy(found, config, NOW);
  const docs = (map: Map<string, Doc[]>): [string, unknown][] =>
    [...map].map(([name, list]): [string, unknown] => [name, list.map((doc) => toExport(doc))]);
  return {
    infos: infos.map(({ name, type, options: o }) => ({ name, type, options: o })),
    samples,
    result: found.result,
    hers: docs(found.hers),
    shared: docs(found.shared),
    // the SHA-256 of every file of the copy: the same documents, byte for byte
    files: manifest.files,
    complete: manifest.complete,
  };
}

/** The same work with the stand-in in memory and with the official driver over the socket. */
async function both(
  data: () => Data,
  config: MongoConfig,
  options: { subject?: string; keyField?: string } = {},
) {
  if (!real) throw new Error(SKIPPED);
  const driver = real.module;
  const stand = standIn({ sklep: data() });
  const viaStandIn = await withMongo(
    stand.driver,
    config,
    { SKLEP_MONGO_URL: 'mongodb://localhost/' },
    (db) => everything(db, stand.driver, config, options),
  );
  const { wire: w, env } = await imitation(data());
  try {
    const viaDriver = await withMongo(driver, config, env, (db) =>
      everything(db, driver, config, options),
    );
    return { viaStandIn, viaDriver, wire: w };
  } finally {
    await w.close();
  }
}

/** The first search in a collection: a `find` with a filter. The samples read with an empty one. */
const searched = (w: Wire, collection: string): Doc | undefined =>
  w.commands.find(
    (c) =>
      c.name === 'find' &&
      c.command['find'] === collection &&
      Object.keys(c.command['filter'] as Doc).length > 0,
  )?.command;

const fast = (y: string): string =>
  y.replace('database: sklep', 'database: sklep\n  timeoutMs: 200');
const message = (error: unknown): string => (error as Error).message;
/** Nothing of the address, the login or a document. */
const clean = (text: string): void => {
  expect(leaked(text)).toEqual([]);
  expect(text).not.toMatch(/127\.0\.0\.1|czytelnik|localhost|:\d{4,5}\b|Lipowa|@/);
};

describe.skipIf(!real)(
  `the official mongodb driver${real ? ` ${real.version}` : ` (skipped: ${SKIPPED})`}`,
  () => {
    if (!real) return;
    const driver = real.module;
    const bson = real.bson;

    describe('the package', () => {
      it('is of a major that is taken, and of one these tests are said to run with', async () => {
        const major = Number.parseInt(real.version, 10);
        expect(WRITTEN_FOR).toContain(major);
        expect(RUN_WITH).toContain(major);
        const loaded = await loadMongoDriver(real.source);
        expect(loaded.MongoClient).toBe(driver.MongoClient);
        expect(loaded.ObjectId).toBe(driver.ObjectId);
      });

      it('names the Node.js it needs, and on an older one it is refused before it is loaded', async () => {
        // `>=22.24.0` in 8.0.0: newer than the oldest Node.js Stonekeep itself runs on
        expect(real.source.needsNode?.()).toBe('>=22.24.0');
        let loaded = false;
        const error = await loadMongoDriver({
          ...real.source,
          node: () => '22.13.0',
          load: () => {
            loaded = true;
            return Promise.resolve(driver);
          },
        }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(MissingMongoDriverError);
        expect(message(error)).toBe(
          `W projekcie jest mongodb ${real.version}, które wymaga Node.js 22.24.0 lub nowszego, a tu działa Node.js 22.13.0. Niczego nie odczytano. Uruchom Stonekeep na nowszym Node.js albo zainstaluj starszy sterownik: npm install mongodb@7.`,
        );
        expect(loaded).toBe(false);
      });

      it('has every call the adapter makes, under the name the adapter calls it by', () => {
        const methods = (name: string): string[] =>
          Object.getOwnPropertyNames((driver[name] as { prototype: object }).prototype);
        const inherited = (name: string, method: string | symbol): boolean =>
          method in (driver[name] as { prototype: object }).prototype;
        expect(methods('MongoClient')).toEqual(expect.arrayContaining(['connect', 'db', 'close']));
        expect(methods('Db')).toEqual(
          expect.arrayContaining(['listCollections', 'collection', 'command']),
        );
        expect(methods('Collection')).toEqual(
          expect.arrayContaining(['find', 'countDocuments', 'estimatedDocumentCount', 'aggregate']),
        );
        for (const cursor of ['FindCursor', 'AggregationCursor', 'ListCollectionsCursor'])
          for (const method of ['close', 'toArray', Symbol.asyncIterator])
            expect(inherited(cursor, method)).toBe(true);
      });
    });

    describe('the stand-in, compared with the driver call by call', () => {
      it('the options of the client: what the stand-in takes the driver takes, and both refuse another', () => {
        const options = {
          readPreference: 'primaryPreferred',
          serverSelectionTimeoutMS: 15_000,
          connectTimeoutMS: 15_000,
          socketTimeoutMS: 35_000,
          appName: 'stonekeep',
          retryWrites: false,
          useBigInt64: true,
        };
        expect(Object.keys(options).sort()).toEqual([...CLIENT_OPTIONS].sort());
        const stand = standIn({}).driver;
        for (const [key, value] of Object.entries(options)) {
          expect(
            () => new driver.MongoClient('mongodb://127.0.0.1:1/', { [key]: value }),
          ).not.toThrow();
          expect(
            () => new stand.MongoClient('mongodb://127.0.0.1:1/', { [key]: value }),
          ).not.toThrow();
        }
        // the option the adapter once gave to a command, and one that does not exist
        for (const odd of [{ maxTimeMS: 5 }, { nonsense: 1 }]) {
          expect(() => new driver.MongoClient('mongodb://127.0.0.1:1/', odd as never)).toThrow();
          expect(() => new stand.MongoClient('mongodb://127.0.0.1:1/', odd as never)).toThrow();
        }
      });

      it('an address neither can read is refused by both, and the adapter repeats nothing of it', async () => {
        const url = `mongodb:///${SECRETS.password}`;
        const stand = standIn({}).driver;
        expect(() => new driver.MongoClient(url)).toThrow();
        expect(() => new stand.MongoClient(url)).toThrow();
        for (const d of [driver, stand]) {
          const said = await withMongo(d, shopConfig(), { SKLEP_MONGO_URL: url }, () =>
            Promise.resolve(1),
          ).catch(message);
          expect(said).toBe(
            'Sterownik MongoDB nie przyjął adresu ze zmiennej SKLEP_MONGO_URL. Sprawdź jego zapis. Niczego nie odczytano.',
          );
        }
      });

      it('the BSON classes: the same mark, on the prototype, and the same text for the same value', () => {
        const pairs: [object, object][] = [
          [oid(77), new bson.ObjectId(oid(77).toHexString())],
          [new Decimal128('129.90'), bson.Decimal128.fromString('129.90')],
          [new Long('9007199254740993'), bson.Long.fromString('9007199254740993')],
          [new Timestamp('30064771077'), bson.Timestamp.fromString('30064771077', 10)],
          [new Binary(new Uint8Array([1, 2]), 0), new bson.Binary(new Uint8Array([1, 2]), 0)],
        ];
        for (const [ours, theirs] of pairs) {
          const mark = (v: object): unknown => (v as { _bsontype?: unknown })._bsontype;
          expect(mark(ours)).toBe(mark(theirs));
          expect(Object.hasOwn(theirs, '_bsontype')).toBe(false);
          expect(Object.hasOwn(ours, '_bsontype')).toBe(false);
          expect(typeOf(ours)).toBe(typeOf(theirs));
          expect(toExport(ours)).toEqual(toExport(theirs));
          if (keyOf(theirs) !== undefined) expect(keyOf(ours)).toBe(keyOf(theirs));
        }
        expect(oid(77).toHexString()).toBe(
          (new bson.ObjectId(oid(77).toHexString()) as ObjectId).toHexString(),
        );
        // both refuse what is not 24 hexadecimal digits; the adapter never gives them such a key
        expect(() => new ObjectId('zz')).toThrow();
        expect(() => new bson.ObjectId('zz')).toThrow();
      });

      it('every error class the driver exports is one whose name the adapter repeats', () => {
        const names = Object.keys(driver).filter((name) => /^Mongo\w*Error$/.test(name));
        expect(names.length).toBeGreaterThan(30);
        for (const name of names)
          expect(sanitizeMongoError({ name }, 'x').message).toBe(`MongoDB ${name} during x`);
        expect(sanitizeMongoError({ name: `Mongo${SECRETS.surname}` }, 'x').message).toBe(
          'MongoDB error during x',
        );
      });
    });

    describe('over a socket, against a local imitation of the protocol that is not a server', () => {
      it('schema, find and the copy are the same as with the stand-in: fields, counts, questions and every byte of the copy', async () => {
        const { viaStandIn, viaDriver } = await both(shop, shopConfig());
        expect(viaDriver).toEqual(viaStandIn);
        // and it is the shop: something was found, something is shared, something is open
        expect(viaDriver.result.subjectDocuments).toBe(1);
        expect(
          viaDriver.result.collections.map((c) => [c.collection, c.documents, c.shared]),
        ).toEqual([
          ['adresy', 1, 0],
          ['klienci', 1, 0],
          ['pozycje', 2, 0],
          ['zamowienia', 2, 1],
        ]);
        expect(viaDriver.files.length).toBeGreaterThan(4);
      });

      it('the same by her ObjectId: the class of the driver itself goes into the query', async () => {
        const {
          viaStandIn,
          viaDriver,
          wire: w,
        } = await both(shop, shopConfig(), {
          subject: ANNA.toHexString().toUpperCase(),
          keyField: '_id',
        });
        expect(viaDriver).toEqual(viaStandIn);
        expect(viaDriver.result.subjectDocuments).toBe(1);
        const filter = searched(w, 'klienci')?.['filter'] as Doc;
        expect(typeOf(filter['_id'])).toBe('objectId');
        expect(keyOf(filter['_id'])).toBe(keyOf(ANNA));
      });

      it('what the driver sends: every command has the time limit of the config, the ones without a cursor too', async () => {
        const { wire: w, env } = await imitation(shop());
        const config = shopConfig((y) =>
          y.replace('database: sklep', 'database: sklep\n  timeoutMs: 4321'),
        );
        await withMongo(driver, config, env, (db) => everything(db, driver, config)).finally(() =>
          w.close(),
        );
        const mine = w.commands.filter((c) => !READ_COMMANDS.slice(0, 5).some((n) => n === c.name));
        expect([...new Set(mine.map((c) => c.name))].sort()).toEqual([
          'aggregate',
          'buildInfo',
          'count',
          'find',
          'listCollections',
          'ping',
        ]);
        // `everything` lists the collections once more with a limit of its own
        const limits = mine.map((c) => c.command['maxTimeMS']);
        expect(limits.filter((ms) => ms !== 4321)).toEqual([5000]);
        expect(mine.every((c) => c.db === 'sklep')).toBe(true);
        expect(searched(w, 'klienci')).toMatchObject({
          filter: { email: SECRETS.email },
          limit: 10_001,
          maxTimeMS: 4321,
        });
        expect(mine.find((c) => c.name === 'listCollections')?.command).toMatchObject({
          filter: {},
          nameOnly: false,
        });
        // what `countDocuments` of the driver is on the wire
        expect(mine.find((c) => c.name === 'aggregate')?.command['pipeline']).toEqual([
          { $match: { email: { $in: expect.any(Array) as unknown } } },
          { $group: { _id: 1, n: { $sum: 1 } } },
        ]);
        expect(w.openCursors()).toBe(0);
      });

      it('a time limit given BESIDE a command is dropped by the driver without a word, which is why it stands inside', async () => {
        const { wire: w, url } = await imitation(shop());
        const client = new driver.MongoClient(url) as unknown as Client;
        try {
          await client.connect();
          await client.db('sklep').command({ ping: 1 }, { maxTimeMS: 77 });
          await client.db('sklep').command({ ping: 1, maxTimeMS: 78 });
        } finally {
          await client.close();
          await w.close();
        }
        expect(
          w.commands.filter((c) => c.name === 'ping').map((c) => c.command['maxTimeMS']),
        ).toEqual([undefined, 78]);
      });

      it('logs in with SCRAM-SHA-256, and the password never travels', async () => {
        const { wire: w, env } = await imitation(shop());
        const version = await withMongo(driver, shopConfig(), env, (_db, server) =>
          Promise.resolve(server.version),
        ).finally(() => w.close());
        expect(version).toBe('7.0.14');
        expect(w.sent().slice(0, 4)).toEqual(['saslStart', 'saslContinue', 'ping', 'buildInfo']);
        expect(w.commands.find((c) => c.name === 'saslStart')?.command['mechanism']).toBe(
          'SCRAM-SHA-256',
        );
        expect(w.received()).not.toContain(SECRETS.password);
        expect(w.received()).toContain('stonekeep'); // the name it gives itself, and it is readable there
      });

      it('a wrong password, an unknown login, a login without rights: the variable is named, nothing of the address or of the answer', async () => {
        const { wire: w } = await imitation(shop(), {
          users: {
            czytelnik: { password: SECRETS.password, role: 'read' },
            gosc: { password: 'inne-haslo-Zz1', role: 'nothing' },
          },
        });
        const at = (login: string): Record<string, string> => ({
          SKLEP_MONGO_URL: `mongodb://${login}@127.0.0.1:${String(w.port)}/`,
        });
        const run = (login: string): Promise<unknown> =>
          withMongo(driver, shopConfig(fast), at(login), (db) =>
            findPerson({
              config: shopConfig(fast),
              db,
              driver,
              subject: SECRETS.email,
              judging: rules,
            }),
          ).catch(message);
        try {
          const refused =
            'Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL. Sprawdź adres, hasło i to, czy serwer przyjmuje połączenia z tego komputera. Niczego nie odczytano.';
          expect(await run('czytelnik:zle-haslo-Xx9')).toBe(refused);
          expect(await run('nikt:cokolwiek-Yy2')).toBe(refused);
          expect(w.sent().filter((name) => !name.startsWith('sasl'))).toEqual([]);
          // logged in, and refused the first reading: the text of the server repeats the command
          const none = await run('gosc:inne-haslo-Zz1');
          expect(none).toBe(
            'MongoDB MongoServerError, code 13, Unauthorized during listing the collections',
          );
          clean(String(none));
          expect(w.received()).not.toMatch(/zle-haslo-Xx9|cokolwiek-Yy2|inne-haslo-Zz1/);
        } finally {
          await w.close();
        }
      });

      it('the imitation would see a write and refuse it to the role "read": asked for one with the driver itself, past the adapter', async () => {
        const { wire: w, url } = await imitation(shop());
        wires.pop(); // the one imitation that is written to on purpose
        const client = new driver.MongoClient(url, { retryWrites: false }) as unknown as Client;
        const refusals: unknown[] = [];
        try {
          await client.connect();
          const klienci = client.db('sklep').collection('klienci');
          for (const write of [
            () => klienci['insertOne']?.({ email: 'nowy@example.pl' }),
            () => klienci['updateOne']?.({ email: SECRETS.email }, { $set: { imie: 'X' } }),
            () => klienci['deleteMany']?.({}),
            () => klienci['drop']?.(),
          ])
            refusals.push(
              await Promise.resolve(write()).then(
                () => 'done',
                (e: unknown) => [(e as { code?: number }).code, sanitizeMongoError(e, 'x').message],
              ),
            );
        } finally {
          await client.close();
          await w.close();
        }
        const refused = [13, 'MongoDB MongoServerError, code 13, Unauthorized during x'];
        expect(refusals).toEqual([refused, refused, refused, refused]);
        const written = w.sent().filter((name) => !READ_COMMANDS.some((r) => r === name));
        expect(written).toEqual(['insert', 'update', 'delete', 'drop']);
      });

      it('cursors: a reading in several batches gets every document once, and a cursor left early is closed on the other side', async () => {
        const many = (): Data => ({
          ...shop(),
          zamowienia: Array.from({ length: 23 }, (_, i) => ({
            _id: oid(1000 + i),
            klientId: ANNA,
          })),
        });
        const { wire: w, env } = await imitation(many(), { firstBatch: 4 });
        const config = shopConfig();
        try {
          const got = await withMongo(driver, config, env, async (db) => {
            const run = await everything(db, driver, config);
            // a cursor of the adapter's own interface, left after the first document
            const cursor = db.collection('zamowienia').find({}, { limit: 50, maxTimeMS: 5000 });
            const seen: unknown[] = [];
            for await (const doc of cursor) {
              seen.push(doc['_id']);
              break;
            }
            await cursor.close();
            return { run, seen };
          });
          const orders = got.run.hers.find(([name]) => name === 'zamowienia')?.[1] as Doc[];
          expect(orders.map((d) => (d['_id'] as { $oid: string }).$oid)).toEqual(
            Array.from({ length: 23 }, (_, i) => oid(1000 + i).toHexString()),
          );
          expect(got.seen).toHaveLength(1);
          expect(w.sent().filter((name) => name === 'getMore').length).toBeGreaterThan(5);
          expect(w.sent()).toContain('killCursors');
          expect(w.openCursors()).toBe(0);
        } finally {
          await w.close();
        }
      });

      it('more documents than the limit of the config: one more is asked for, and no cursor is left open', async () => {
        const many = (): Data => ({
          ...shop(),
          zamowienia: Array.from({ length: 30 }, (_, i) => ({
            _id: oid(1000 + i),
            klientId: ANNA,
          })),
        });
        const config = shopConfig((y) => `${y}maxDocuments: 10\n`);
        const { wire: w, env } = await imitation(many(), { firstBatch: 4 });
        const stand = standIn({ sklep: many() });
        try {
          const viaDriver = await withMongo(driver, config, env, (db) =>
            everything(db, driver, config),
          );
          const viaStandIn = await withMongo(
            stand.driver,
            config,
            { SKLEP_MONGO_URL: 'mongodb://localhost/' },
            (db) => everything(db, stand.driver, config),
          );
          expect(viaDriver).toEqual(viaStandIn);
          expect(viaDriver.result.questions).toContainEqual({
            kind: 'too_many',
            collection: 'zamowienia',
            path: 'klientId',
          });
          expect(searched(w, 'zamowienia')?.['limit']).toBe(11);
          expect(w.openCursors()).toBe(0);
        } finally {
          await w.close();
        }
      });

      it('a sample of a collection larger than the sample is asked for with $sample, and read', async () => {
        const many = (): Data => ({
          stany_magazynu: Array.from({ length: 12 }, (_, i) => ({
            _id: oid(800 + i),
            sku: `KUBEK-${String(i)}`,
            sztuk: i,
          })),
        });
        const { wire: w, env } = await imitation(many());
        const config = shopConfig((y) => `${y}sample: 5\n`);
        try {
          const sample = await withMongo(driver, config, env, (db) =>
            sampleCollection(
              db,
              { name: 'stany_magazynu', type: 'collection' },
              { sample: 5, timeoutMs: 4000 },
            ),
          );
          expect(sample).toMatchObject({
            estimated: 12,
            sampled: 5,
            whole: false,
            timeLimit: false,
          });
          expect(
            sample.fields.map((f) => `${f.path}:${f.types.join('|')}:${String(f.seen)}`),
          ).toEqual(['_id:objectId:5', 'sku:string:5', 'sztuk:number:5']);
          expect(w.commands.find((c) => c.name === 'aggregate')?.command).toMatchObject({
            aggregate: 'stany_magazynu',
            pipeline: [{ $sample: { size: 5 } }],
            maxTimeMS: 4000,
          });
          expect(w.commands.find((c) => c.name === 'count')?.command).toMatchObject({
            count: 'stany_magazynu',
            maxTimeMS: 4000,
          });
        } finally {
          await w.close();
        }
      });

      it('the time limit of the server (error 50), at the start of a reading and in the middle of one: said as with the stand-in, and the run goes on', async () => {
        const slow = (): Data => {
          const data = shop();
          data['zamowienia'] = { docs: data['zamowienia'] as Doc[], takesMs: 60_000 };
          data['stany_magazynu'] = { docs: data['stany_magazynu'] as Doc[], takesMs: 60_000 };
          return data;
        };
        const { viaStandIn, viaDriver } = await both(slow, shopConfig());
        expect(viaDriver).toEqual(viaStandIn);
        expect(viaDriver.result.questions).toContainEqual({
          kind: 'time_limit',
          collection: 'zamowienia',
        });
        expect(viaDriver.samples.find((s) => s.collection === 'stany_magazynu')).toMatchObject({
          timeLimit: true,
          whole: false,
        });
        expect(viaDriver.result.complete).toBe(false);

        // in the middle: the first batch comes, the next one is the error, in a `getMore`
        const data: Record<string, WireCollection | Doc[]> = {
          logi: {
            docs: Array.from({ length: 9 }, (_, i) => ({ _id: oid(600 + i), poziom: 'info' })),
            slowAfter: 4,
          },
        };
        const { wire: w, env } = await imitation(data, { firstBatch: 3 });
        try {
          const sample = await withMongo(driver, shopConfig(), env, (db) =>
            sampleCollection(db, { name: 'logi' }, { sample: 200, timeoutMs: 4000 }),
          );
          expect(sample).toMatchObject({ sampled: 3, whole: false, timeLimit: true });
          expect(w.sent()).toContain('getMore');
          expect(w.openCursors()).toBe(0);
        } finally {
          await w.close();
        }
      });

      it('a server that goes silent in the middle of the work is not waited for: the driver gives up, and it is a time limit', async () => {
        const { wire: w, env } = await imitation(shop(), {
          hangs: (name, command) => name === 'find' && command['find'] === 'zamowienia',
        });
        const config = shopConfig(fast);
        const started = Date.now();
        try {
          const found = await withMongo(driver, config, env, (db) =>
            findPerson({ config, db, driver, subject: SECRETS.email, judging: rules }),
          );
          expect(found.result.questions).toContainEqual({
            kind: 'time_limit',
            collection: 'zamowienia',
          });
          expect(found.result.complete).toBe(false);
          expect(found.hers.get('adresy')).toHaveLength(1);
          expect(Date.now() - started).toBeLessThan(20_000);
        } finally {
          await w.close();
        }
      }, 30_000);

      it('a server that takes the connection and never answers the first command: "cannot connect", not a wait without end', async () => {
        const { wire: w, env } = await imitation(shop(), { hangs: (name) => name === 'ping' });
        const started = Date.now();
        const said = await withMongo(driver, shopConfig(fast), env, () => Promise.resolve(1))
          .catch(message)
          .finally(() => w.close());
        expect(said).toMatch(
          /^Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL/,
        );
        clean(String(said));
        expect(Date.now() - started).toBeLessThan(10_000);
        expect(w.commands.find((c) => c.name === 'ping')?.command['maxTimeMS']).toBe(200);
      }, 20_000);

      it('nothing listens at the address: the same sentence, soon', async () => {
        const { wire: w, env } = await imitation(shop());
        await w.close();
        const started = Date.now();
        const said = await withMongo(driver, shopConfig(fast), env, () => Promise.resolve(1)).catch(
          message,
        );
        expect(said).toMatch(
          /^Nie udało się połączyć z bazą MongoDB pod adresem ze zmiennej SKLEP_MONGO_URL/,
        );
        clean(String(said));
        expect(Date.now() - started).toBeLessThan(10_000);
      }, 20_000);

      it('the connection is closed in the middle of a reading: an error with the class of the driver and nothing of the address', async () => {
        const { wire: w, env } = await imitation(shop(), {
          drops: (name, command) => name === 'find' && command['find'] === 'pozycje',
        });
        // the driver asks once more on a new connection, and that one is closed too
        const config = shopConfig();
        const error = await withMongo(driver, config, env, (db) =>
          findPerson({ config, db, driver, subject: SECRETS.email, judging: rules }),
        )
          .catch((e: unknown) => e)
          .finally(() => w.close());
        expect(message(error)).toBe(
          'MongoDB MongoNetworkError during the search for the documents of a person',
        );
        expect(w.commands.filter((c) => c.command['find'] === 'pozycje')).toHaveLength(2);
        expect((error as Error).cause).toBeUndefined();
        expect(isTimeLimit(error)).toBe(false);
      }, 30_000);

      it('an error of the server whose text quotes a document: the number and the name are kept, the text is not', async () => {
        const data = shop();
        data['opinie'] = {
          docs: data['opinie'] as Doc[],
          fails: Object.assign(new Error(`E11000 dup key: { email: "${SECRETS.email}" }`), {
            code: 11000,
            codeName: 'DuplicateKey',
          }),
        };
        const { wire: w, env } = await imitation(data);
        const config = shopConfig();
        const error = await withMongo(driver, config, env, (db) =>
          findPerson({ config, db, driver, subject: SECRETS.email, judging: rules }),
        )
          .catch((e: unknown) => e)
          .finally(() => w.close());
        expect(message(error)).toBe(
          'MongoDB MongoServerError, code 11000, DuplicateKey during the search for the documents of a person',
        );
        clean(message(error));
      });

      it('every BSON type comes through the driver as the type the adapter names, and into the copy as what it was', async () => {
        const id = oid(1);
        const all: Doc = {
          _id: new bson.ObjectId(id.toHexString()),
          tekst: 'a',
          calkowita: new bson.Int32(3),
          ulamek: new bson.Double(1.5),
          dlugi: bson.Long.fromString('9007199254740993'),
          maly_dlugi: bson.Long.fromString('12'),
          kwota: bson.Decimal128.fromString('129.90'),
          kiedy: new Date('2026-03-01T10:00:00Z'),
          brak: null,
          prawda: true,
          podpis: new bson.Binary(new Uint8Array([1, 2]), 0),
          uuid: new bson.UUID('11111111-2222-4333-8444-555555555555'),
          wzor: new bson.BSONRegExp('ab+c', 'i'),
          znacznik: bson.Timestamp.fromString('30064771077', 10),
          min: new bson.MinKey(),
          max: new bson.MaxKey(),
          kod: new bson.Code('function () {}'),
          symbol: new bson.BSONSymbol('s'),
          odnosnik: new bson.DBRef('klienci', new bson.ObjectId(id.toHexString())),
          lista: [1, { a: true }],
          wnetrze: { ulica: 'Lipowa 7' },
        };
        const w = await wire({ bson, databases: { sklep: { typy: [all] } } });
        wires.push(w);
        const env = { SKLEP_MONGO_URL: `mongodb://127.0.0.1:${String(w.port)}/` };
        try {
          const got = await withMongo(driver, shopConfig(), env, async (db) => {
            const docs: Doc[] = [];
            for await (const doc of db.collection('typy').find({}, { limit: 5, maxTimeMS: 5000 }))
              docs.push(doc);
            return docs;
          });
          const [doc = {}] = got;
          expect(Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, typeOf(v)]))).toEqual({
            _id: 'objectId',
            tekst: 'string',
            calkowita: 'number',
            ulamek: 'number',
            dlugi: 'long',
            maly_dlugi: 'long',
            kwota: 'decimal',
            kiedy: 'date',
            brak: 'null',
            prawda: 'boolean',
            podpis: 'binary',
            uuid: 'binary',
            wzor: 'regex',
            znacznik: 'timestamp',
            min: 'minKey',
            max: 'maxKey',
            kod: 'code',
            symbol: 'string',
            odnosnik: 'dbRef',
            lista: 'array',
            wnetrze: 'object',
          });
          expect(toExport(doc)).toEqual({
            _id: { $oid: id.toHexString() },
            tekst: 'a',
            calkowita: 3,
            ulamek: 1.5,
            dlugi: { $numberLong: '9007199254740993' },
            maly_dlugi: { $numberLong: '12' },
            kwota: { $numberDecimal: '129.90' },
            kiedy: { $date: '2026-03-01T10:00:00.000Z' },
            brak: null,
            prawda: true,
            podpis: { $binary: { base64: 'AQI=', subType: '00' } },
            uuid: { $binary: { base64: 'ERERESIiQzOERFVVVVVVVQ==', subType: '04' } },
            wzor: { $bson: 'regex', text: '/ab+c/i' },
            znacznik: { $bson: 'timestamp', text: '30064771077' },
            min: { $minKey: 1 },
            max: { $maxKey: 1 },
            kod: { $code: 'function () {}' },
            symbol: 's',
            odnosnik: { $ref: 'klienci', $id: { $oid: id.toHexString() } },
            lista: [1, { a: true }],
            wnetrze: { ulica: 'Lipowa 7' },
          });
          expect(JSON.stringify(toExport(doc))).not.toContain('[object Object]');
        } finally {
          await w.close();
        }
      });

      it('a 64-bit number beyond 2^53 is the number of the database: her card is found, the card with the neighbouring number is not', async () => {
        const HERS = '9007199254740993';
        const NEXT = '9007199254740992';
        const cards = (): Data => {
          const data = shop();
          const [anna, piotr] = data['klienci'] as Doc[];
          if (anna) anna['kartaId'] = new Long(HERS);
          if (piotr) piotr['kartaId'] = new Long(NEXT);
          data['karty'] = [
            { _id: new Long(HERS), numer: 'K-1' },
            { _id: new Long(NEXT), numer: 'K-2' },
          ];
          return data;
        };
        const config = shopConfig((y) =>
          y.replace(
            'notPersonal:',
            '  - from: { collection: klienci, path: kartaId }\n    to: { collection: karty, path: _id }\n    owned: true\nnotPersonal:',
          ),
        );
        const { viaStandIn, viaDriver, wire: w } = await both(cards, config);
        expect(viaDriver).toEqual(viaStandIn);
        expect(viaDriver.hers.find(([name]) => name === 'karty')?.[1]).toEqual([
          { _id: { $numberLong: HERS }, numer: 'K-1' },
        ]);
        expect(searched(w, 'karty')?.['filter']).toEqual({ _id: { $in: [BigInt(HERS)] } });
      });

      it('64-bit integers without "useBigInt64": a small one comes as a plain number and loses its type, a large one as a class; the stand-in does the same', async () => {
        const data = (): Data => ({
          liczniki: [{ _id: oid(1), maly: new Long('12'), duzy: new Long('9007199254740993') }],
        });
        const { wire: w, url } = await imitation(data());
        const stand = standIn({ sklep: data() }).driver;
        const read = async (d: MongoDriver, address: string, big: boolean): Promise<Doc> => {
          const client = new d.MongoClient(address, big ? { useBigInt64: true } : {});
          try {
            await client.connect();
            const cursor = client.db('sklep').collection('liczniki').find({}, { limit: 1 });
            for await (const doc of cursor) return doc;
            return {};
          } finally {
            await client.close();
          }
        };
        try {
          for (const [d, address] of [
            [driver, url],
            [stand, 'mongodb://localhost/'],
          ] as const) {
            const plain = await read(d, address, false);
            expect([typeOf(plain['maly']), typeOf(plain['duzy'])]).toEqual(['number', 'long']);
            expect(toExport(plain)).toMatchObject({
              maly: 12,
              duzy: { $numberLong: '9007199254740993' },
            });
            // what the adapter asks for: both are 64-bit integers in the copy, as in the database
            const big = await read(d, address, true);
            expect([big['maly'], big['duzy']]).toEqual([12n, 9007199254740993n]);
            expect(toExport(big)).toMatchObject({
              maly: { $numberLong: '12' },
              duzy: { $numberLong: '9007199254740993' },
            });
          }
        } finally {
          await w.close();
        }
      });

      it('in all of the above the adapter sent nothing but readings, and waited for the answer to each', () => {
        expect(wires.length).toBeGreaterThan(15);
        const all = wires.flatMap((w) => w.commands);
        expect(all.length).toBeGreaterThan(300);
        const names = [...new Set(all.map((c) => c.name))].sort();
        expect(names.filter((name) => !READ_COMMANDS.some((r) => r === name))).toEqual([]);
        // What was in fact sent, beside what the driver says for itself: its greetings (`ismaster`, and
        // `hello` when a test lasts long enough for a second one) and `endSessions` when it closes, which
        // it was seen to send in some runs and not in others.
        const greetings = ['hello', 'isMaster', 'ismaster'];
        const own = [...greetings, 'endSessions'];
        expect(names.filter((name) => !own.includes(name))).toEqual([
          'aggregate',
          'buildInfo',
          'count',
          'find',
          'getMore',
          'killCursors',
          'listCollections',
          'ping',
          'saslContinue',
          'saslStart',
        ]);
        // the one thing the driver says without waiting for an answer is that its session is over
        expect(
          all.filter((c) => c.unacknowledged && c.name !== 'endSessions').map((c) => c.name),
        ).toEqual([]);
        // only the first greeting of a connection comes in the old framing (OP_QUERY)
        expect(all.filter((c) => c.legacy && !greetings.includes(c.name))).toEqual([]);
        // the pipelines: the count of `countDocuments` and `$sample`, nothing that writes (`$out`, `$merge`)
        const stages = all
          .filter((c) => c.name === 'aggregate')
          .flatMap((c) => (c.command['pipeline'] as Doc[]).flatMap((stage) => Object.keys(stage)));
        expect([...new Set(stages)].sort()).toEqual(['$group', '$match', '$sample']);
      });
    });
  },
);

// Counted as skipped in the summary of a run, with the reason in its name.
if (!real)
  it.skip(`the official mongodb driver is not here, so nothing above ran: ${SKIPPED}`, () => {
    expect(process.env[DRIVER_ENV]).toBeDefined();
  });
