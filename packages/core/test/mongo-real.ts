/**
 * The official `mongodb` driver for the tests that need it. Stonekeep does not depend on the package, so
 * these tests run only where `STONEKEEP_MONGODB_DRIVER` names a folder in which somebody ran
 * `npm install mongodb@8`, and are skipped with that sentence everywhere else.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Doc, DriverSource, MongoDriver } from '../src/mongo/index.js';
import type { BsonLib } from './mongo-wire.js';
import { Binary, Decimal128, Long, ObjectId, Timestamp } from './mongo-standin.js';

export const DRIVER_ENV = 'STONEKEEP_MONGODB_DRIVER';
export const SKIPPED = `the official mongodb driver is not in this repository: set ${DRIVER_ENV} to a folder where "npm install mongodb@8" was run`;

/** The classes of the driver's own `bson`, as far as the tests name them. */
export interface RealBson extends BsonLib {
  ObjectId: new (hex: string) => object;
  Decimal128: { fromString(text: string): object };
  Long: { fromString(text: string): object; fromBigInt(value: bigint): object };
  Timestamp: { fromString(text: string, radix: number): object };
  Double: new (value: number) => object;
  Int32: new (value: number) => object;
  MinKey: new () => object;
  MaxKey: new () => object;
  Code: new (code: string) => object;
  BSONRegExp: new (pattern: string, flags?: string) => object;
  BSONSymbol: new (value: string) => object;
  DBRef: new (collection: string, id: object) => object;
  UUID: new (text: string) => object;
}

export interface RealDriver {
  folder: string;
  version: string;
  /** The whole module, as `import('mongodb')` gives it in the project of a user. */
  module: MongoDriver & Record<string, unknown>;
  bson: RealBson;
  /** For `loadMongoDriver`: the package of that folder, as if it were the project of a user. */
  source: DriverSource;
}

export function realDriver(): RealDriver | undefined {
  const folder = process.env[DRIVER_ENV];
  if (folder === undefined || folder.length === 0) return undefined;
  const fromFolder = createRequire(join(folder, 'package.json'));
  const manifest = fromFolder('mongodb/package.json') as {
    version: string;
    engines?: { node?: string };
  };
  const { version } = manifest;
  const module = fromFolder('mongodb') as RealDriver['module'];
  // the `bson` the driver itself loads, not another copy that may lie about
  const bson = createRequire(fromFolder.resolve('mongodb'))('bson') as RealBson;
  const source: DriverSource = {
    version: () => version,
    needsNode: () => manifest.engines?.node,
    load: () => import(pathToFileURL(fromFolder.resolve('mongodb')).href),
  };
  return { folder, version, module, bson, source };
}

/** A document of the stand-in with the classes of the real `bson` in the place of the stand-in's. */
export function toReal<T>(bson: RealBson, value: T): T {
  const turn = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(turn);
    if (v instanceof ObjectId) return new bson.ObjectId(v.toHexString());
    if (v instanceof Decimal128) return bson.Decimal128.fromString(v.toString());
    if (v instanceof Long) return bson.Long.fromString(v.toString());
    if (v instanceof Timestamp) return bson.Timestamp.fromString(v.toString(), 10);
    if (v instanceof Binary) return new bson.Binary(v.buffer, v.sub_type);
    if (v instanceof Date || v instanceof RegExp || v instanceof Uint8Array) return v;
    if (typeof v === 'object' && v !== null)
      return Object.fromEntries(Object.entries(v as Doc).map(([k, x]) => [k, turn(x)]));
    return v;
  };
  return turn(value) as T;
}
