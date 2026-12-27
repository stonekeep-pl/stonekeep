/**
 * The names and types of the fields of a collection. Checked against the stand-in driver of
 * `mongo-standin.ts`, not against a server.
 */
import { describe, expect, it } from 'vitest';
import {
  fieldsOf,
  isFieldName,
  judgeSample,
  sampleCollection,
  sanitizeMongoError,
  typeOf,
  toExport,
  valuesAt,
  keyOf,
  type Doc,
} from '../src/mongo/index.js';
import { judging, leaked, SECRETS, shop } from './mongo-shop.js';
import { Binary, Decimal128, Long, ObjectId, Timestamp, oid, standIn } from './mongo-standin.js';

const paths = (docs: Doc[]): Record<string, string> =>
  Object.fromEntries(fieldsOf(docs).fields.map((f) => [f.path, `${f.types.join('|')} ${f.seen}`]));

describe('the fields of some documents', () => {
  it('are nested paths, arrays as [], with every type that was seen and in how many documents', () => {
    expect(
      paths([
        {
          _id: oid(1),
          email: SECRETS.email,
          adres: { ulica: 'Lipowa 7', kod: '87-100' },
          telefony: ['601', '602'],
          zamowienia: [{ numer: 7, pozycje: [{ sku: 'A' }] }],
          urodzona: new Date('1990-01-01'),
          saldo: new Decimal128('12.50'),
        },
        { _id: 'k-2', email: null, adres: null, saldo: 3, zamowienia: [] },
        { _id: oid(3), punkty: new Long(12), podpis: new Binary(new Uint8Array([1, 2])) },
      ]),
    ).toEqual({
      _id: 'objectId|string 3',
      adres: 'null|object 2',
      'adres.kod': 'string 1',
      'adres.ulica': 'string 1',
      email: 'null|string 2',
      podpis: 'binary 1',
      punkty: 'long 1',
      saldo: 'decimal|number 2',
      telefony: 'array 1',
      'telefony[]': 'string 1',
      urodzona: 'date 1',
      zamowienia: 'array 2',
      'zamowienia[]': 'object 1',
      'zamowienia[].numer': 'number 1',
      'zamowienia[].pozycje': 'array 1',
      'zamowienia[].pozycje[]': 'object 1',
      'zamowienia[].pozycje[].sku': 'string 1',
    });
  });

  it('never print a key that is data: an e-mail, a number, an id, a text with spaces', () => {
    const r = fieldsOf([
      {
        _id: 1,
        zgody: { [SECRETS.email]: true, 'piotr.nowak@example.pl': false },
        rabaty: { [SECRETS.pesel]: { procent: 5 }, '89020254321': { procent: 7 } },
        sesje: { [oid(9).toHexString()]: { ip: '203.0.113.7' } },
        [`Anna ${SECRETS.surname}`]: 'tak',
        [SECRETS.token]: 1,
      },
    ]);
    expect(JSON.stringify(r)).not.toMatch(/@|\d{5}|Anna/);
    expect(leaked(JSON.stringify(r))).toEqual([]);
    expect(r.dynamicKeys).toEqual([
      { under: '(dokument)', keys: 2 },
      { under: 'rabaty', keys: 2 },
      { under: 'sesje', keys: 1 },
      { under: 'zgody', keys: 2 },
    ]);
    expect(r.fields.map((f) => f.path)).toEqual([
      '_id',
      'rabaty',
      'rabaty.*',
      'rabaty.*.procent',
      'sesje',
      'sesje.*',
      'sesje.*.ip',
      'zgody',
      'zgody.*',
      '*',
    ]);
  });

  it('take many keys that each stand in one document for data, also when they look like names', () => {
    // surnames as keys: nothing in one of them says that it is a value
    const surnames = Array.from(
      { length: 30 },
      (_, i) => `nazwisko${String.fromCharCode(97 + (i % 26))}${'x'.repeat(i)}`,
    );
    const docs = surnames.map((s, i) => ({ _id: i, obecnosc: { [s]: true, klasa: '2b' } }));
    const r = fieldsOf(docs);
    expect(r.fields.map((f) => f.path)).toEqual(['_id', 'obecnosc', 'obecnosc.*']);
    expect(r.dynamicKeys).toEqual([{ under: 'obecnosc', keys: 31 }]);
    // a few fixed fields stay names
    expect(isFieldName('klasa')).toBe(true);
    expect(isFieldName('adres_2')).toBe(true);
    expect(isFieldName('user_12345678')).toBe(false);
    expect(isFieldName('a b')).toBe(false);
    for (const name of ['adres2', 'sha256sum', 'oauth2Token', 'linia_1', '__v', 'żółw'])
      expect(isFieldName(name), name).toBe(true);
    for (const key of [SECRETS.token, 'a1b2c', 'k1_2_3', '2026-12-01', 'x'.repeat(65), ''])
      expect(isFieldName(key), key).toBe(false);
  });

  it('name a type from a fixed list and never by what a document says of itself', () => {
    expect(typeOf(new Timestamp('7'))).toBe('timestamp');
    // a field of a document called `_bsontype` is a field, not a class of the driver
    expect(typeOf({ _bsontype: SECRETS.email })).toBe('object');
    expect(typeOf({ _bsontype: 'ObjectId' })).toBe('object');
    class Odd {
      get _bsontype(): string {
        return SECRETS.token;
      }
    }
    expect(typeOf(new Odd())).toBe('object');
    expect(paths([{ _id: 1, x: { _bsontype: SECRETS.email } }])).toEqual({
      _id: 'number 1',
      x: 'object 1',
      'x._bsontype': 'string 1',
    });
  });

  it('are cut at a depth and at a number of fields, and that is said', () => {
    let deep: Doc = { koniec: 1 };
    for (let i = 0; i < 20; i++) deep = { glebiej: deep };
    expect(fieldsOf([deep]).cut).toBe(true);
    const letters = (i: number): string =>
      Array.from(i.toString(26), (c) => 'abcdefghijklmnopqrstuvwxyz'[Number.parseInt(c, 26)]).join(
        '',
      );
    const wide = Object.fromEntries(
      Array.from({ length: 2100 }, (_, i) => [`pole_${letters(i)}`, i]),
    );
    const r = fieldsOf([wide, wide, wide]);
    expect(r.cut).toBe(true);
    expect(r.fields).toHaveLength(2000);
    expect(fieldsOf([{ a: 1 }]).cut).toBe(false);
  });
});

describe('values, for keys and for a copy', () => {
  it('a key of one type is never the same digits in another type', () => {
    const id = oid(77);
    expect(keyOf(id)).not.toBe(keyOf(id.toHexString()));
    expect(keyOf(42)).not.toBe(keyOf('42'));
    expect(keyOf(42)).toBe(keyOf(new Long(42)));
    expect(keyOf(42)).toBe(keyOf(new Decimal128('42.0')));
    expect(keyOf(id)).toBe(keyOf(new ObjectId(id.toHexString().toUpperCase())));
    expect(keyOf('Anna')).not.toBe(keyOf('anna'));
    expect(keyOf('zolw')).not.toBe(keyOf('żółw'));
    expect(keyOf(null)).toBeUndefined();
    expect(keyOf({ a: 1 })).toBeUndefined();
  });

  it('a path enters arrays and gives the elements of an array at its end', () => {
    const doc = { a: [{ b: [1, 2] }, { b: 3 }, 'x', { c: 4 }], d: { e: null } };
    expect(valuesAt(doc, 'a.b')).toEqual([1, 2, 3]);
    expect(valuesAt(doc, 'd.e')).toEqual([null]);
    expect(valuesAt(doc, 'd.nic')).toEqual([]);
    expect(valuesAt(doc, 'a.b.c')).toEqual([]);
  });

  it('the types of BSON are kept in a copy', () => {
    expect(
      toExport({
        _id: oid(5),
        kiedy: new Date('2026-12-01T08:00:00.000Z'),
        suma: new Decimal128('129.90'),
        licznik: new Long('9007199254740993'),
        plik: new Binary(new Uint8Array([104, 105]), 4),
        lista: [oid(6), null, { x: undefined }],
        ts: new Timestamp('7'),
      }),
    ).toEqual({
      _id: { $oid: '000000000000000000000005' },
      kiedy: { $date: '2026-12-01T08:00:00.000Z' },
      suma: { $numberDecimal: '129.90' },
      licznik: { $numberLong: '9007199254740993' },
      plik: { $binary: { base64: 'aGk=', subType: '04' } },
      lista: [{ $oid: '000000000000000000000006' }, null, { x: null }],
      ts: { $bson: 'timestamp', text: '7' },
    });
  });
});

describe('classes of BSON that print themselves as "[object Object]"', () => {
  /** As the classes of the `bson` package are: the mark on the prototype, the value in fields. */
  const marked = (type: string, fields: object): object =>
    Object.assign(
      Object.create({
        get _bsontype() {
          return type;
        },
      }) as object,
      fields,
    );

  it('are written into a copy by their fields, as Extended JSON names them', () => {
    const exported = toExport({
      kod: marked('Code', { code: 'function () {}', scope: null }),
      zakres: marked('Code', { code: 'f(x)', scope: { x: oid(5) } }),
      odnosnik: marked('DBRef', { collection: 'klienci', oid: oid(1), db: 'sklep' }),
      bez_bazy: marked('DBRef', { collection: 'klienci', oid: 7 }),
      min: marked('MinKey', {}),
      max: marked('MaxKey', {}),
      wzor: marked('BSONRegExp', { pattern: 'ab+c', options: 'i' }),
      wzor_js: /ab+c/i,
    });
    expect(exported).toEqual({
      kod: { $code: 'function () {}' },
      zakres: { $code: 'f(x)', $scope: { x: { $oid: '000000000000000000000005' } } },
      odnosnik: { $ref: 'klienci', $id: { $oid: '000000000000000000000001' }, $db: 'sklep' },
      bez_bazy: { $ref: 'klienci', $id: 7 },
      min: { $minKey: 1 },
      max: { $maxKey: 1 },
      wzor: { $regularExpression: { pattern: 'ab+c', options: 'i' } },
      wzor_js: { $bson: 'regex', text: '/ab+c/i' },
    });
    expect(JSON.stringify(exported)).not.toContain('[object Object]');
  });
});

describe('a sample of a collection', () => {
  const info = (name: string, type = 'collection') => ({ name, type, options: {} });
  const limits = { sample: 50, timeoutMs: 1000 };

  it('reads a small collection whole and says so; of a big one it says that it saw a part', async () => {
    const many = Array.from({ length: 500 }, (_, i) => ({
      _id: i,
      email: `osoba${i}@example.pl`,
      ...(i === 499 ? { pesel: SECRETS.pesel } : {}),
    }));
    const { driver, calls } = standIn({ sklep: { ...shop(), wielka: many } });
    const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
    const small = await sampleCollection(db, info('klienci'), limits);
    expect(small).toMatchObject({
      sampled: 3,
      estimated: 3,
      whole: true,
      timeLimit: false,
      kind: 'collection',
    });
    const big = await sampleCollection(db, info('wielka'), limits);
    expect(big).toMatchObject({ sampled: 50, estimated: 500, whole: false });
    expect(calls.filter((c) => c.method === 'aggregate')).toHaveLength(1);
    // exactly as many documents as fit: the whole of them was seen
    const exact = await sampleCollection(db, info('klienci'), { sample: 3, timeoutMs: 1000 });
    expect(exact).toMatchObject({ sampled: 3, whole: true });
    expect(leaked(JSON.stringify([small, big, exact]))).toEqual([]);
  });

  it('says so when the server ended the reading at the time limit', async () => {
    const { driver } = standIn({
      sklep: { wolna: { docs: [{ _id: 1, email: SECRETS.email }], takesMs: 5000 } },
    });
    const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
    const r = await sampleCollection(db, info('wolna'), limits);
    expect(r).toMatchObject({ timeLimit: true, whole: false, sampled: 0, fields: [] });
  });

  it('reads a view without its count, and names views, time series, capped and system collections apart', async () => {
    const { driver } = standIn({
      sklep: {
        v_klienci: {
          docs: [{ _id: 1, email: SECRETS.email }],
          type: 'view',
          options: { viewOn: 'klienci' },
        },
      },
    });
    const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
    const view = await sampleCollection(db, info('v_klienci', 'view'), limits);
    expect(view).toMatchObject({ kind: 'view', estimated: null, sampled: 1, whole: true });
    expect((await sampleCollection(db, info('pomiary', 'timeseries'), limits)).kind).toBe(
      'timeseries',
    );
    expect(
      (await sampleCollection(db, { name: 'kolejka', options: { capped: true } }, limits)).kind,
    ).toBe('capped');
    expect((await sampleCollection(db, info('system.views'), limits)).kind).toBe('system');
  });

  it('an error of the server is passed on without its text', async () => {
    const fails = Object.assign(
      new Error(
        `E11000 duplicate key error dup key: { email: "${SECRETS.email}" } at mongodb://admin:${SECRETS.password}@db.example.pl`,
      ),
      { name: 'MongoServerError', code: 11000, codeName: 'DuplicateKey' },
    );
    const { driver } = standIn({ sklep: { zla: { docs: [{ _id: 1 }], fails } } });
    const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
    const error = await sampleCollection(db, info('zla'), limits).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    const { message, cause, stack } = error as Error;
    expect(message).toBe(
      'MongoDB MongoServerError, code 11000, DuplicateKey during reading a sample of a collection',
    );
    expect(cause).toBeUndefined();
    expect(leaked(`${message} ${stack ?? ''}`)).toEqual([]);
    // a name and a code name that somebody made up are not repeated either
    expect(
      sanitizeMongoError(
        { name: SECRETS.email, code: SECRETS.pesel, codeName: `x ${SECRETS.token}` },
        'a test',
      ).message,
    ).toBe('MongoDB error during a test');
  });
});

describe('the judgement of the names', () => {
  it('is that of the scan: what looks personal, and what a person has to decide', async () => {
    const { driver } = standIn({ sklep: shop() });
    const db = new driver.MongoClient('mongodb://localhost/').db('sklep');
    const sample = await sampleCollection(db, { name: 'klienci' }, { sample: 50, timeoutMs: 1000 });
    const judged = judgeSample(sample, judging());
    const found = Object.fromEntries(judged.personal.map((p) => [p.path, p.category]));
    expect(Object.keys(found).sort()).toEqual(
      expect.arrayContaining(['email', 'imie', 'nazwisko', 'pesel', 'telefon']),
    );
    expect(leaked(JSON.stringify(judged))).toEqual([]);
    const stock = await sampleCollection(
      db,
      { name: 'stany_magazynu' },
      { sample: 50, timeoutMs: 1000 },
    );
    expect(judgeSample(stock, judging())).toEqual({ personal: [], toDecide: [] });
  });
});
