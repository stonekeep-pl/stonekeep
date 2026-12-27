/**
 * The loading of the driver the user installed, and the stand-in itself: what it takes for equal is what
 * the manual of MongoDB says, so that the other tests of the adapter mean something. No server was asked.
 */
import { describe, expect, it } from 'vitest';
import {
  MissingMongoDriverError,
  NOT_CHECKED,
  NOT_CHECKED_PL,
  WRITTEN_FOR,
  isTimeLimit,
  loadMongoDriver,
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
  it('is not here: the adapter was never run against it, and the real loader says what to install', async () => {
    const error = await loadMongoDriver().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MissingMongoDriverError);
    expect((error as Error).message).toBe(
      'Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko polecenie „stonekeep mongo”. Zainstaluj go w projekcie: npm install mongodb@7, potem uruchom to samo polecenie jeszcze raz. Adapter napisano dla wersji 6 i 7 sterownika i nie sprawdzono na prawdziwym serwerze.',
    );
  });

  it('a version it was not written for is refused before it is loaded', async () => {
    let loaded = false;
    const error = await loadMongoDriver({
      version: () => '5.9.2',
      load: () => {
        loaded = true;
        return Promise.resolve({});
      },
    }).catch((e: unknown) => e);
    expect((error as MissingMongoDriverError).found).toBe('5.9.2');
    expect((error as Error).message).toBe(
      'W projekcie jest mongodb 5.9.2, a adapter napisano dla wersji 6 i 7 sterownika. Niczego nie odczytano. Zainstaluj jedną z nich: npm install mongodb@7.',
    );
    expect(loaded).toBe(false);
    expect(WRITTEN_FOR).toEqual([6, 7]);
  });

  it('versions 6 and 7 are taken, as a module or as its default', async () => {
    const { driver } = standIn({});
    for (const version of ['6.21.0', '7.0.0']) {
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
    expect(NOT_CHECKED).toBe('nie sprawdzono na prawdziwym serwerze');
    expect(NOT_CHECKED_PL).toBe(
      'Uwaga: tej części nie sprawdzono na prawdziwym serwerze MongoDB. Testy przeszła tylko na atrapie sterownika, więc pierwszy wynik porównaj ręcznie z bazą.',
    );
    expect(NOT_CHECKED_PL).not.toMatch(/[—–]/);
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
