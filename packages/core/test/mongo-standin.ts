/**
 * A stand-in for the `mongodb` driver and a server behind it, in memory. No driver and no server were at hand,
 * so everything the MongoDB adapter is shown to do, it is shown to do against THIS, written from the
 * documentation of MongoDB 7 and of the driver 6 and 7. It is as strict as could be made: an operator, a
 * stage or a method that the adapter was not written for throws, so a test cannot pass by an accident of
 * the stand-in being kinder than a server.
 *
 * Where a real server may differ, and a first run against one has to look:
 * - equality of texts is by code points here, as with the simple collation; a collection with a collation
 *   of its own compares by that collation on a server, and then finds what this does not;
 * - numbers: JS numbers, Long and Decimal128 are compared by value; NaN, -0 and numbers beyond 2^53 are not
 *   modelled;
 * - a path enters arrays as the manual describes; a position written as a number (`a.0.b`) is not read;
 * - `$sample` is a shuffle with a fixed seed here; a server may use another plan and can return a
 *   document twice on a collection that is written to meanwhile;
 * - documents come in the order they were given; a server promises no order;
 * - `estimatedDocumentCount` on a view throws here (CommandNotSupportedOnView); what each server version
 *   does there was not checked;
 * - `maxTimeMS`: here a slow collection fails at the first document; a server counts the time of all
 *   batches together and may fail in the middle;
 * - the texts of the errors are made up, with values in them on purpose; only the code and the code name
 *   are those of the server;
 * - the read preference, authentication, TLS, replica sets and sharding are not modelled at all.
 */
import type {
  CollectionInfo,
  Doc,
  FindOptions,
  MongoClientOptions,
  MongoDriver,
} from '../src/mongo/index.js';

export class ObjectId {
  private readonly hex: string;
  constructor(hex: string) {
    if (!/^[0-9a-f]{24}$/i.test(hex))
      throw Object.assign(new Error(`input must be a 24 character hex string, got ${hex}`), {
        name: 'BSONError',
      });
    this.hex = hex.toLowerCase();
  }
  get _bsontype(): string {
    return 'ObjectId';
  }
  toHexString(): string {
    return this.hex;
  }
  toString(): string {
    return this.hex;
  }
  toJSON(): string {
    return this.hex;
  }
}

export class Decimal128 {
  constructor(private readonly text: string) {}
  get _bsontype(): string {
    return 'Decimal128';
  }
  toString(): string {
    return this.text;
  }
}

export class Long {
  private readonly text: string;
  constructor(value: bigint | number | string) {
    this.text = String(value);
  }
  get _bsontype(): string {
    return 'Long';
  }
  toString(): string {
    return this.text;
  }
}

export class Binary {
  readonly buffer: Uint8Array;
  readonly sub_type: number;
  constructor(bytes: Uint8Array, subType = 0) {
    this.buffer = bytes;
    this.sub_type = subType;
  }
  get _bsontype(): string {
    return 'Binary';
  }
  toString(): string {
    return Buffer.from(this.buffer).toString('base64');
  }
}

/** The BSON `timestamp` of the oplog, as an example of a type the adapter only names. */
export class Timestamp {
  constructor(private readonly text: string) {}
  get _bsontype(): string {
    return 'Timestamp';
  }
  toString(): string {
    return this.text;
  }
}

export const oid = (n: number): ObjectId => new ObjectId(n.toString(16).padStart(24, '0'));

const isBson = (v: unknown): v is { _bsontype: string; toString(): string } =>
  typeof v === 'object' && v !== null && !Object.hasOwn(v, '_bsontype') && '_bsontype' in v;
const isDoc = (v: unknown): v is Doc =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date) && !isBson(v);
const numeric = (v: unknown): number | undefined =>
  typeof v === 'number'
    ? v
    : isBson(v) && ['Long', 'Decimal128', 'Double', 'Int32'].includes(v._bsontype)
      ? Number(v.toString())
      : undefined;

/** Equality of two values as BSON compares them: by type first. Embedded documents by keys in order. */
export function bsonEqual(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined)
    return (a ?? null) === (b ?? null);
  const [x, y] = [numeric(a), numeric(b)];
  if (x !== undefined || y !== undefined) return x !== undefined && y !== undefined && x === y;
  if (
    typeof a === 'string' ||
    typeof b === 'string' ||
    typeof a === 'boolean' ||
    typeof b === 'boolean'
  )
    return a === b;
  if (a instanceof Date || b instanceof Date)
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (isBson(a) || isBson(b))
    return (
      isBson(a) &&
      isBson(b) &&
      a._bsontype === b._bsontype &&
      a.toString() === b.toString() &&
      (a as { sub_type?: number }).sub_type === (b as { sub_type?: number }).sub_type
    );
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => bsonEqual(v, b[i]))
    );
  if (isDoc(a) && isDoc(b)) {
    const [ka, kb] = [Object.keys(a), Object.keys(b)];
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && bsonEqual(a[k], b[k]));
  }
  return false;
}

/** What a query looks at for a dotted path. `missing`: no value stood there in some branch. */
function candidates(doc: unknown, path: string): { values: unknown[]; missing: boolean } {
  let here: unknown[] = [doc];
  let missing = false;
  for (const step of path.split('.')) {
    const next: unknown[] = [];
    for (const value of here) {
      const docs = Array.isArray(value) ? value.filter(isDoc) : isDoc(value) ? [value] : [];
      if (docs.length === 0) missing = true;
      for (const one of docs) {
        if (Object.hasOwn(one, step)) next.push(one[step]);
        else missing = true;
      }
    }
    here = next;
  }
  // an array at the end is compared as a whole and element by element
  return {
    values: here.flatMap((v) => (Array.isArray(v) ? [v, ...(v as unknown[])] : [v])),
    missing: missing || here.length === 0,
  };
}

const serverError = (code: number, codeName: string, message: string): Error =>
  Object.assign(new Error(message), { name: 'MongoServerError', code, codeName });

function holds(doc: Doc, path: string, condition: unknown): boolean {
  const { values, missing } = candidates(doc, path);
  const equals = (wanted: unknown): boolean =>
    wanted === null
      ? missing || values.some((v) => v === null || v === undefined)
      : values.some((v) => bsonEqual(v, wanted));
  if (!isDoc(condition) || !Object.keys(condition).some((k) => k.startsWith('$')))
    return equals(condition);
  return Object.entries(condition).every(([operator, operand]) => {
    switch (operator) {
      case '$eq':
        return equals(operand);
      case '$ne':
        return !equals(operand);
      case '$in':
      case '$nin': {
        if (!Array.isArray(operand))
          throw serverError(
            2,
            'BadValue',
            `${operator} needs an array, got ${JSON.stringify(operand)}`,
          );
        const any = (operand as unknown[]).some(equals);
        return operator === '$in' ? any : !any;
      }
      case '$exists':
        return values.length > 0 === Boolean(operand);
      default:
        throw serverError(
          2,
          'BadValue',
          `unknown operator: ${operator} in ${JSON.stringify(condition)}`,
        );
    }
  });
}

export function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or' || key === '$and') {
      if (!Array.isArray(condition) || condition.length === 0)
        throw serverError(2, 'BadValue', `${key} must be a nonempty array`);
      const parts = (condition as Doc[]).map((part) => matches(doc, part));
      return key === '$or' ? parts.some(Boolean) : parts.every(Boolean);
    }
    if (key.startsWith('$')) throw serverError(2, 'BadValue', `unknown top level operator: ${key}`);
    return holds(doc, key, condition);
  });
}

/** A copy as the driver would hand out: a new object every time, the BSON values as they are. */
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T;
  if (isDoc(value))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)])) as T;
  return value;
}

export interface StandInCollection {
  docs: Doc[];
  type?: 'collection' | 'view' | 'timeseries';
  options?: Doc;
  /** How long every operation on it takes. Longer than `maxTimeMS`: error 50. */
  takesMs?: number;
  /** Thrown by every reading of it, as a server error whose text holds a value. */
  fails?: Error;
}

export interface StandIn {
  driver: MongoDriver;
  /** Every call that reached the stand-in, by name, with the collection where there is one. */
  calls: { method: string; collection?: string; argument?: unknown }[];
  /** What the client was made with. */
  clients: { url: string; options: MongoClientOptions | undefined; closed: boolean }[];
}

const WRITES =
  /^(?:insert|update|replace|delete|remove|bulk|findOneAnd|drop|rename|create|save|watch|initialize|findAndModify|mapReduce)/;

/** Anything that is not one of `allowed` throws: a method that writes loudest. */
function only<T extends object>(target: T, what: string): T {
  return new Proxy(target, {
    get(inner, name, receiver) {
      if (typeof name === 'symbol' || name in inner || name === 'then')
        return Reflect.get(inner, name, receiver) as unknown;
      throw new Error(
        WRITES.test(name)
          ? `the stand-in was asked to WRITE: ${what}.${name}`
          : `the stand-in has no ${what}.${name}: the adapter was not written against it`,
      );
    },
  });
}

/** Deterministic: the same sample in every run. */
function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  let seed = 20261227;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export function standIn(
  databases: Record<string, Record<string, StandInCollection | Doc[]>>,
  server: { unreachable?: boolean; refusesBuildInfo?: boolean; refusesList?: Error } = {},
): StandIn {
  const calls: StandIn['calls'] = [];
  const clients: StandIn['clients'] = [];
  const said = (method: string, collection?: string, argument?: unknown): void => {
    calls.push({
      method,
      ...(collection !== undefined ? { collection } : {}),
      ...(argument !== undefined ? { argument } : {}),
    });
  };

  const cursorOf = (
    name: string,
    spec: StandInCollection | undefined,
    produce: () => Doc[],
    maxTimeMS: number | undefined,
  ) => {
    let closed = false;
    return only(
      {
        async *[Symbol.asyncIterator](): AsyncGenerator<Doc> {
          await Promise.resolve();
          if (spec?.fails) throw spec.fails;
          if (spec?.takesMs !== undefined && maxTimeMS !== undefined && spec.takesMs > maxTimeMS)
            throw serverError(50, 'MaxTimeMSExpired', `operation exceeded time limit on ${name}`);
          for (const doc of produce()) {
            if (closed) return;
            yield clone(doc);
          }
        },
        close: () => {
          closed = true;
          said('cursor.close', name);
          return Promise.resolve();
        },
      },
      'cursor',
    );
  };

  const collectionOf = (dbName: string, name: string) => {
    const raw = databases[dbName]?.[name];
    const spec: StandInCollection | undefined = Array.isArray(raw) ? { docs: raw } : raw;
    const docs = spec?.docs ?? []; // a collection that does not exist reads as empty, as on a server
    const timed = (maxTimeMS: number | undefined): void => {
      if (spec?.fails) throw spec.fails;
      if (spec?.takesMs !== undefined && maxTimeMS !== undefined && spec.takesMs > maxTimeMS)
        throw serverError(50, 'MaxTimeMSExpired', `operation exceeded time limit on ${name}`);
    };
    return only(
      {
        find(filter: Doc, options: FindOptions = {}) {
          said('find', name, { filter, options });
          const unknown = Object.keys(options).filter(
            (k) => !['limit', 'maxTimeMS', 'projection'].includes(k),
          );
          if (unknown.length > 0) throw new Error(`stand-in: find option ${unknown.join(', ')}`);
          if (options.projection !== undefined)
            throw new Error('stand-in: projections are not modelled');
          return cursorOf(
            name,
            spec,
            () => {
              const found = docs.filter((d) => matches(d, filter));
              // limit 0 means no limit
              return options.limit ? found.slice(0, options.limit) : found;
            },
            options.maxTimeMS,
          );
        },
        countDocuments(filter: Doc, options: { maxTimeMS?: number } = {}) {
          said('countDocuments', name, { filter, options });
          return Promise.resolve().then(() => {
            timed(options.maxTimeMS);
            return docs.filter((d) => matches(d, filter)).length;
          });
        },
        estimatedDocumentCount(options: { maxTimeMS?: number } = {}) {
          said('estimatedDocumentCount', name);
          return Promise.resolve().then(() => {
            if (spec?.type === 'view')
              throw serverError(166, 'CommandNotSupportedOnView', `${dbName}.${name} is a view`);
            timed(options.maxTimeMS);
            return docs.length;
          });
        },
        aggregate(pipeline: Doc[], options: { maxTimeMS?: number } = {}) {
          said('aggregate', name, { pipeline, options });
          const [stage, ...rest] = pipeline;
          const size = (stage?.['$sample'] as { size?: unknown } | undefined)?.size;
          if (rest.length > 0 || typeof size !== 'number' || Object.keys(stage ?? {}).length !== 1)
            throw serverError(
              40324,
              'Location40324',
              `unrecognized pipeline ${JSON.stringify(pipeline)}`,
            );
          return cursorOf(name, spec, () => shuffled(docs).slice(0, size), options.maxTimeMS);
        },
      },
      'collection',
    );
  };

  const dbOf = (dbName: string) =>
    only(
      {
        listCollections(filter: Doc = {}) {
          said('listCollections');
          if (Object.keys(filter).length > 0) throw new Error('stand-in: listCollections filter');
          return only(
            {
              toArray: (): Promise<CollectionInfo[]> =>
                Promise.resolve().then(() => {
                  if (server.refusesList) throw server.refusesList;
                  return Object.entries(databases[dbName] ?? {}).map(([name, raw]) => {
                    const spec: StandInCollection = Array.isArray(raw) ? { docs: raw } : raw;
                    return {
                      name,
                      type: spec.type ?? 'collection',
                      options: clone(spec.options ?? {}),
                    };
                  });
                }),
            },
            'listCollections cursor',
          );
        },
        collection: (name: string) => collectionOf(dbName, name),
        command(command: Doc) {
          const [name] = Object.keys(command);
          said('command', undefined, name);
          return Promise.resolve().then((): Doc => {
            if (name === 'ping') return { ok: 1 };
            if (name === 'buildInfo') {
              if (server.refusesBuildInfo === true)
                throw serverError(
                  13,
                  'Unauthorized',
                  'not authorized on admin to execute buildInfo',
                );
              return { ok: 1, version: '7.0.14' };
            }
            throw new Error(`the stand-in was asked to run the command ${String(name)}`);
          });
        },
      },
      'db',
    );

  class MongoClient {
    private readonly record: StandIn['clients'][number];
    constructor(url: string, options?: MongoClientOptions) {
      if (!/^mongodb(\+srv)?:\/\/[^/\s]+/.test(url))
        throw Object.assign(new Error(`Invalid connection string "${url}"`), {
          name: 'MongoParseError',
        });
      this.record = { url, options, closed: false };
      clients.push(this.record);
      return only(this, 'client');
    }
    connect(): Promise<this> {
      said('connect');
      if (server.unreachable === true)
        return Promise.reject(
          Object.assign(new Error(`connect ECONNREFUSED ${this.record.url}`), {
            name: 'MongoServerSelectionError',
          }),
        );
      return Promise.resolve(this);
    }
    db(name?: string) {
      if (name === undefined) throw new Error('stand-in: db() without a name');
      return dbOf(name);
    }
    close(): Promise<void> {
      this.record.closed = true;
      return Promise.resolve();
    }
  }

  return { driver: { MongoClient, ObjectId }, calls, clients };
}
