/**
 * The few calls of the MongoDB driver that Stonekeep uses, as types of its own, and the loading of the
 * driver that the user installed. Stonekeep does not depend on `mongodb` and never downloads it.
 *
 * Written for the drivers `mongodb` 6 and 7, from their documentation. NOT run against either: no driver and
 * no server were at hand when this was written. The tests run against a stand-in (`test/mongo-standin.ts`).
 *
 * There is no call that writes in these types, on purpose: what is not here cannot be called by this code.
 */
import { createRequire } from 'node:module';
import { StonekeepError } from '../errors.js';

export type Doc = Record<string, unknown>;

export interface MongoCursor {
  [Symbol.asyncIterator](): AsyncIterator<Doc>;
  close(): Promise<unknown>;
}

export interface TimeLimit {
  /** The server ends the operation after this many milliseconds (error 50, MaxTimeMSExpired). */
  maxTimeMS?: number;
}

export interface FindOptions extends TimeLimit {
  projection?: Doc;
  limit?: number;
}

export interface MongoCollection {
  find(filter: Doc, options?: FindOptions): MongoCursor;
  countDocuments(filter: Doc, options?: TimeLimit): Promise<number>;
  /** From the metadata of the collection: quick, and not exact after an unclean shutdown. */
  estimatedDocumentCount(options?: TimeLimit): Promise<number>;
  aggregate(pipeline: Doc[], options?: TimeLimit): MongoCursor;
}

/** One entry of `listCollections`. `type` is `collection`, `view` or `timeseries`. */
export interface CollectionInfo {
  name: string;
  type?: string;
  options?: Doc;
}

export interface MongoDb {
  listCollections(filter?: Doc, options?: Doc): { toArray(): Promise<CollectionInfo[]> };
  collection(name: string): MongoCollection;
  command(command: Doc, options?: TimeLimit): Promise<Doc>;
}

export interface MongoClient {
  connect(): Promise<unknown>;
  db(name?: string): MongoDb;
  close(): Promise<unknown>;
}

export interface MongoClientOptions {
  readPreference?: string;
  serverSelectionTimeoutMS?: number;
  connectTimeoutMS?: number;
  socketTimeoutMS?: number;
  appName?: string;
  retryWrites?: boolean;
}

export interface MongoDriver {
  MongoClient: new (url: string, options?: MongoClientOptions) => MongoClient;
  /** For a key that the config says is an ObjectId: 24 hexadecimal digits. */
  ObjectId: new (hex: string) => unknown;
}

/** Major versions of `mongodb` this was written for. Written for, not run against. */
export const WRITTEN_FOR = [6, 7] as const;

/** In every output of the adapter, also as the field `checked` of its JSON. */
export const NOT_CHECKED = 'nie sprawdzono na prawdziwym serwerze';
export const NOT_CHECKED_PL = `Uwaga: tej części ${NOT_CHECKED} MongoDB. Testy przeszła tylko na atrapie sterownika, więc pierwszy wynik porównaj ręcznie z bazą.`;

const versions = WRITTEN_FOR.join(' i ');
const install = `npm install mongodb@${WRITTEN_FOR.at(-1) ?? ''}`;

/** Thrown before anything is read. */
export class MissingMongoDriverError extends StonekeepError {
  /** Set when `mongodb` is there in a version this was not written for, e.g. `5.9.2`. */
  readonly found: string | undefined;

  constructor(found?: string) {
    super(
      'CONFIG',
      found === undefined
        ? `Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko polecenie „stonekeep mongo”. Zainstaluj go w projekcie: ${install}, potem uruchom to samo polecenie jeszcze raz. Adapter napisano dla wersji ${versions} sterownika i ${NOT_CHECKED}.`
        : `W projekcie jest mongodb ${found}, a adapter napisano dla wersji ${versions} sterownika. Niczego nie odczytano. Zainstaluj jedną z nich: ${install}.`,
    );
    this.name = 'MissingMongoDriverError';
    this.found = found;
  }
}

const require = createRequire(import.meta.url);
/** Not a literal in `import()`: the compiler must not look for a package that is not installed. */
const PACKAGE = 'mongodb';

export interface DriverSource {
  version: () => unknown;
  load: () => Promise<unknown>;
}

const notThere = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND') &&
  /^Cannot find (?:package|module) 'mongodb['/]/.test(error.message);

const installed: DriverSource = {
  version: () => (require(`${PACKAGE}/package.json`) as { version?: unknown }).version,
  load: () => {
    // Node itself is asked first whether the package is there. A bundler or a test runner may answer a missing
    // package in words of its own, and those would read as "cannot be loaded". The package is named in no
    // package.json of Stonekeep: it is the user's own, and the versions it was written for are `WRITTEN_FOR`.
    try {
      require.resolve(PACKAGE);
    } catch (error) {
      if (error instanceof Error && notThere(error)) return Promise.reject(error);
    }
    return import(PACKAGE);
  },
};

/** The driver of the project, or an error in Polish that says what to install. */
export async function loadMongoDriver(source: DriverSource = installed): Promise<MongoDriver> {
  let version: unknown;
  try {
    version = source.version();
  } catch {
    version = undefined; // not there, or it does not say: the import decides
  }
  if (typeof version === 'string') {
    const major = Number.parseInt(version, 10);
    if (!WRITTEN_FOR.some((v) => v === major))
      throw new MissingMongoDriverError(/^\d+(?:\.\d+){0,2}/.exec(version)?.[0] ?? '?');
  }
  let loaded: unknown;
  try {
    loaded = await source.load();
  } catch (error) {
    if (notThere(error)) throw new MissingMongoDriverError();
    throw new StonekeepError(
      'CONFIG',
      'Pakiet mongodb jest zainstalowany, ale nie daje się wczytać. Niczego nie odczytano.',
    );
  }
  const module = (loaded ?? {}) as Partial<MongoDriver> & { default?: Partial<MongoDriver> };
  const driver = typeof module.MongoClient === 'function' ? module : (module.default ?? {});
  if (typeof driver.MongoClient !== 'function' || typeof driver.ObjectId !== 'function')
    throw new StonekeepError(
      'CONFIG',
      'Pakiet mongodb nie ma klas MongoClient i ObjectId, których adapter potrzebuje. Niczego nie odczytano.',
    );
  return { MongoClient: driver.MongoClient, ObjectId: driver.ObjectId };
}

/** MaxTimeMSExpired, and the name the driver gives to its own time limits. */
export function isTimeLimit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, codeName, name } = error as { code?: unknown; codeName?: unknown; name?: unknown };
  return (
    code === 50 ||
    codeName === 'MaxTimeMSExpired' ||
    name === 'MongoOperationTimeoutError' ||
    name === 'MongoNetworkTimeoutError'
  );
}

/** Names of the driver's own error classes. Anything else is not repeated: a name can be made up by anybody. */
const CLASSES =
  /^Mongo(?:Server|Network|NetworkTimeout|ServerSelection|Parse|API|Runtime|InvalidArgument|OperationTimeout|TopologyClosed|NotConnected|Cursor\w{0,20}|Compatibility|MissingCredentials|AWS|Azure|GCP|Kerberos|Driver|TLS\w{0,20}|Batch\w{0,20}|Transaction|ExpiredSession|Decompression|ChangeStream|GridFS\w{0,20}|System|Unexpected\w{0,20}|WriteConcern|Bulk\w{0,20})?Error$/;

/**
 * An error of the driver or the server without its text. A message of MongoDB can hold a value of a
 * document (a duplicate key, a failed validation, a bad query) and the address with its password, so only
 * the number of the error, its name where it is one word, and the class of the driver are kept.
 * The original error is deliberately not attached as `cause`.
 */
export function sanitizeMongoError(error: unknown, context: string): StonekeepError {
  if (error instanceof StonekeepError) return error;
  const { code, codeName, name } = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown;
    codeName?: unknown;
    name?: unknown;
  };
  const parts = [
    typeof name === 'string' && CLASSES.test(name) ? name : 'error',
    ...(typeof code === 'number' && Number.isInteger(code) ? [`code ${code}`] : []),
    ...(typeof codeName === 'string' && /^[A-Za-z]{1,60}$/.test(codeName) ? [codeName] : []),
  ];
  return new StonekeepError('DATABASE', `MongoDB ${parts.join(', ')} during ${context}`);
}
