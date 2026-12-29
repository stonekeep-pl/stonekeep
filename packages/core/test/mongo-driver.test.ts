/**
 * The loading of the driver the user installed, and the stand-in itself: what it takes for equal is what
 * the manual of MongoDB says, so that the other tests of the adapter mean something. No server was asked.
 * The official driver is not loaded here; `mongo-real.test.ts` does that where it is installed.
 */
import { describe, expect, it } from 'vitest';
import {
  CHECKED,
  CHECKED_DATE,
  CHECKED_DRIVERS,
  CHECKED_PL,
  CHECKED_SERVER,
  CHECKED_SHORT,
  MissingMongoDriverError,
  RUN_WITH,
  WRITTEN_FOR,
  checkedFor,
  isTimeLimit,
  loadMongoDriver,
  otherServerPl,
  type Doc,
} from '../src/mongo/index.js';
import { leaked, SECRETS } from './mongo-shop.js';
import { Decimal128, Long, ObjectId, bsonEqual, matches, oid, standIn } from './mongo-standin.js';

const notFound = (name: string): Error =>
  Object.assign(
    new Error(`Cannot find package '${name}' imported from C:\\Users\\${SECRETS.surname}\\projekt`),
    {
      code: 'ERR_MODULE_NOT_FOUND',
    },
  );

describe('the driver of the user', () => {
  const missing = (major: number): string =>
    `Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko polecenie „stonekeep mongo”. Zainstaluj go w projekcie: npm install mongodb@${String(major)}, potem uruchom to samo polecenie jeszcze raz. Adapter napisano dla wersji 6, 7 i 8 sterownika (wersja 8 wymaga Node.js 22.24 lub nowszego).`;

  it('is not among the packages of Stonekeep, and the real loader says what to install on this Node.js', async () => {
    const error = await loadMongoDriver().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MissingMongoDriverError);
    const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
    expect((error as Error).message).toBe(
      missing(major > 22 || (major === 22 && minor >= 24) ? 8 : 7),
    );
  });

  it('the driver it tells to install is one that runs on the Node.js at hand', async () => {
    const on = (node: string): Promise<string> =>
      loadMongoDriver({
        version: () => undefined,
        node: () => node,
        load: () => Promise.reject(notFound('mongodb')),
      }).then(
        () => 'loaded',
        (e: unknown) => (e as Error).message,
      );
    expect(await on('20.19.0')).toBe(missing(7));
    expect(await on('22.13.0')).toBe(missing(7));
    expect(await on('22.23.9')).toBe(missing(7));
    expect(await on('22.24.0')).toBe(missing(8));
    expect(await on('24.0.0')).toBe(missing(8));
  });

  it('a driver that needs a newer Node.js is refused before it is loaded, with both versions named', async () => {
    let loaded = false;
    const source = (node: string, needsNode: () => unknown) => ({
      version: () => '8.0.0',
      needsNode,
      node: () => node,
      load: () => {
        loaded = true;
        return Promise.resolve(standIn({}).driver);
      },
    });
    const error = await loadMongoDriver(source('22.13.1', () => '>=22.24.0')).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(MissingMongoDriverError);
    expect((error as Error).message).toBe(
      'W projekcie jest mongodb 8.0.0, które wymaga Node.js 22.24.0 lub nowszego, a tu działa Node.js 22.13.1. Niczego nie odczytano. Uruchom Stonekeep na nowszym Node.js albo zainstaluj starszy sterownik: npm install mongodb@7.',
    );
    expect(loaded).toBe(false);
    // new enough, or a range this does not read, or none said: the driver is loaded and decides for itself
    await loadMongoDriver(source('22.24.0', () => '>=22.24.0'));
    await loadMongoDriver(source('26.1.0', () => '>=22.24.0'));
    await loadMongoDriver(source('20.19.0', () => '^22.24.0 || >=24'));
    await loadMongoDriver(
      source('20.19.0', () => {
        throw new Error('no package.json exported');
      }),
    );
    expect(loaded).toBe(true);
  });

  it('a version it was not written for is refused before it is loaded', async () => {
    let loaded = false;
    const error = await loadMongoDriver({
      version: () => '5.9.2',
      node: () => '26.1.0',
      load: () => {
        loaded = true;
        return Promise.resolve({});
      },
    }).catch((e: unknown) => e);
    expect((error as MissingMongoDriverError).found).toBe('5.9.2');
    expect((error as Error).message).toBe(
      'W projekcie jest mongodb 5.9.2, a adapter napisano dla wersji 6, 7 i 8 sterownika. Niczego nie odczytano. Zainstaluj jedną z nich: npm install mongodb@8.',
    );
    expect(loaded).toBe(false);
    expect(WRITTEN_FOR).toEqual([6, 7, 8]);
    // a major nobody has looked at yet is refused in the same way
    const nine = await loadMongoDriver({
      version: () => '9.0.0',
      node: () => '26.1.0',
      load: () => {
        loaded = true;
        return Promise.resolve({});
      },
    }).catch((e: unknown) => e);
    expect((nine as MissingMongoDriverError).found).toBe('9.0.0');
    expect(loaded).toBe(false);
  });

  it('versions 6, 7 and 8 are taken, as a module or as its default', async () => {
    const { driver } = standIn({});
    for (const version of ['6.21.0', '7.0.0', '8.0.0']) {
      const got = await loadMongoDriver({
        version: () => version,
        load: () => Promise.resolve(driver),
      });
      expect(got.MongoClient).toBe(driver.MongoClient);
    }
    const viaDefault = await loadMongoDriver({
      version: () => {
        throw new Error('no package.json exported');
      },
      load: () => Promise.resolve({ default: driver }),
    });
    expect(viaDefault.ObjectId).toBe(driver.ObjectId);
  });

  it('another package that is missing, or a package without the classes, is not called "install mongodb"', async () => {
    const other = await loadMongoDriver({
      version: () => '7.0.0',
      load: () => Promise.reject(notFound('bson')),
    }).catch((e: unknown) => e);
    expect(other).not.toBeInstanceOf(MissingMongoDriverError);
    expect((other as Error).message).toMatch(
      /^Pakiet mongodb jest zainstalowany, ale nie daje się wczytać/,
    );
    expect(leaked((other as Error).message)).toEqual([]);
    expect((other as Error).cause).toBeUndefined();
    await expect(
      loadMongoDriver({ version: () => '7.0.0', load: () => Promise.resolve({ MongoClient: 1 }) }),
    ).rejects.toThrow(/nie ma klas MongoClient i ObjectId/);
    await expect(
      loadMongoDriver({ version: () => '7.0.0', load: () => Promise.reject(notFound('mongodb')) }),
    ).rejects.toBeInstanceOf(MissingMongoDriverError);
  });

  it('the sentence that goes into every output', () => {
    // the one run on a real server: which server, which day, which drivers, and what stays open beside it
    expect(CHECKED_PL).toBe(
      'Uwaga: tę część sprawdzono na jednym prawdziwym serwerze, MongoDB 8.3.18 (27.12.2026), ze sterownikami mongodb 8.0.0, 7.10.1 i 6.22.0. Nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas, więc tam pierwszy wynik porównaj ręcznie z bazą.',
    );
    expect(CHECKED_PL).not.toMatch(/[—–]/);
    // what a program reads, and the short form of it
    expect(CHECKED).toBe(
      'odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026) ze sterownikami mongodb 8.0.0, 7.10.1 i 6.22.0; nie sprawdzono innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas',
    );
    expect(CHECKED_SHORT).toBe(
      'odczyt sprawdzono na prawdziwym serwerze MongoDB 8.3.18 (27.12.2026)',
    );
    expect(CHECKED.startsWith(CHECKED_SHORT)).toBe(true);
    expect([CHECKED_SERVER, CHECKED_DATE, [...CHECKED_DRIVERS]]).toEqual([
      '8.3.18',
      '2026-12-27',
      ['8.0.0', '7.10.1', '6.22.0'],
    ]);
    // every major that is taken was run, each in one release
    expect(RUN_WITH).toEqual([6, 7, 8]);
    expect(CHECKED_DRIVERS.map((v) => Number.parseInt(v, 10)).sort()).toEqual([...RUN_WITH]);
  });

  it('a server of another version is told that only one version was checked', () => {
    for (const version of ['7.0.14', '8.3.17', '8.3.19', '8.4.0', '9.0.0']) {
      expect(otherServerPl(version)).toBe(
        `Ten serwer podaje wersję ${version}, a sprawdzono tylko 8.3.18.`,
      );
      expect(checkedFor(version)).toBe(
        `${CHECKED}. Ten serwer podaje wersję ${version}, a sprawdzono tylko 8.3.18.`,
      );
    }
    // the checked version, and a server that did not say its version: nothing is added, nothing is claimed
    for (const version of ['8.3.18', undefined]) {
      expect(otherServerPl(version)).toBeUndefined();
      expect(checkedFor(version)).toBe(CHECKED);
    }
  });

  it('a time limit is told from other errors by its number or name, never by its text', () => {
    expect(isTimeLimit({ code: 50 })).toBe(true);
    expect(isTimeLimit({ codeName: 'MaxTimeMSExpired' })).toBe(true);
    expect(isTimeLimit({ name: 'MongoOperationTimeoutError' })).toBe(true);
    expect(isTimeLimit(new Error('operation exceeded time limit'))).toBe(false);
    expect(isTimeLimit(null)).toBe(false);
  });
});

describe('the stand-in compares as the manual of MongoDB says', () => {
  const doc: Doc = {
    _id: oid(1),
    email: 'Anna@example.pl',
    wiek: 30,
    brak: null,
    tagi: ['a', 'b'],
    adres: { miasto: 'Toruń', kod: '87-100' },
    zamowienia: [{ klient: oid(7), pozycje: [{ sku: 'X' }, { sku: 'Y' }] }, { klient: oid(8) }],
  };
  const hit = (filter: Doc): boolean => matches(doc, filter);

  it('by type first: an ObjectId is not its digits, a number is not its text', () => {
    expect(hit({ _id: oid(1) })).toBe(true);
    expect(hit({ _id: oid(1).toHexString() })).toBe(false);
    expect(hit({ wiek: 30 })).toBe(true);
    expect(hit({ wiek: '30' })).toBe(false);
    expect(hit({ wiek: new Long(30) })).toBe(true);
    expect(hit({ wiek: new Decimal128('30') })).toBe(true);
    expect(bsonEqual(new ObjectId('0'.repeat(24)), '0'.repeat(24))).toBe(false);
  });

  it('texts letter by letter: case, Polish marks and spaces count', () => {
    expect(hit({ email: 'anna@example.pl' })).toBe(false);
    expect(hit({ email: 'Anna@example.pl ' })).toBe(false);
    expect(hit({ 'adres.miasto': 'Torun' })).toBe(false);
    expect(hit({ 'adres.miasto': 'Toruń' })).toBe(true);
  });

  it('null finds a missing field too, and $exists tells them apart', () => {
    expect(hit({ brak: null })).toBe(true);
    expect(hit({ nie_ma: null })).toBe(true);
    expect(hit({ nie_ma: { $in: [null] } })).toBe(true);
    expect(hit({ nie_ma: { $in: ['x'] } })).toBe(false);
    expect(hit({ brak: { $exists: true } })).toBe(true);
    expect(hit({ nie_ma: { $exists: true } })).toBe(false);
  });

  it('a path enters arrays; an array is equal as a whole or by one element', () => {
    expect(hit({ tagi: 'b' })).toBe(true);
    expect(hit({ tagi: ['a', 'b'] })).toBe(true);
    expect(hit({ tagi: ['b', 'a'] })).toBe(false);
    expect(hit({ 'zamowienia.klient': oid(8) })).toBe(true);
    expect(hit({ 'zamowienia.klient': { $in: [oid(9), oid(7)] } })).toBe(true);
    expect(hit({ 'zamowienia.pozycje.sku': 'Y' })).toBe(true);
    expect(hit({ 'zamowienia.pozycje.sku': 'Z' })).toBe(false);
  });

  it('an embedded document is equal with the same fields in the same order only', () => {
    expect(hit({ adres: { miasto: 'Toruń', kod: '87-100' } })).toBe(true);
    expect(hit({ adres: { kod: '87-100', miasto: 'Toruń' } })).toBe(false);
    expect(hit({ adres: { miasto: 'Toruń' } })).toBe(false);
  });

  it('$or, $and, $ne, $nin; anything it was not written for throws like a server', () => {
    expect(hit({ $or: [{ wiek: 1 }, { email: 'Anna@example.pl' }] })).toBe(true);
    expect(hit({ $and: [{ wiek: 30 }, { tagi: 'c' }] })).toBe(false);
    expect(hit({ wiek: { $ne: 31 }, tagi: { $nin: ['c'] } })).toBe(true);
    expect(() => hit({ email: { $regex: '^anna' } })).toThrow(/unknown operator/);
    expect(() => hit({ $where: 'true' })).toThrow(/unknown top level operator/);
    expect(() => hit({ wiek: { $in: 30 } })).toThrow(/needs an array/);
  });

  it('hands out copies, so a caller cannot change what the next reading sees', async () => {
    const { driver } = standIn({ sklep: { k: [{ _id: 1, a: { b: 1 } }] } });
    const collection = new driver.MongoClient('mongodb://localhost/').db('sklep').collection('k');
    for await (const d of collection.find({})) (d['a'] as Doc)['b'] = 2;
    const again: Doc[] = [];
    for await (const d of collection.find({})) again.push(d);
    expect(again).toEqual([{ _id: 1, a: { b: 1 } }]);
  });
});
