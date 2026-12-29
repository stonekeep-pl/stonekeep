/**
 * The few calls of the MongoDB driver that Stonekeep uses, as types of its own, and the loading of the
 * driver that the user installed. Stonekeep does not depend on `mongodb` and never downloads it.
 *
 * Written for the drivers `mongodb` 6 and 7 from their documentation, and then read against the code and
 * the types of the official `mongodb` 8.0.0. With that driver the tests run over a socket against a local
 * imitation of the wire protocol (`test/mongo-wire.ts`), which is NOT a MongoDB server; the drivers 6 and 7
 * were never run, and no server was ever asked. The other tests run against a stand-in in memory
 * (`test/mongo-standin.ts`).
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

export interface ListOptions extends TimeLimit {
  /** `false`: with the type and the options of each collection. */
  nameOnly?: boolean;
}

export interface MongoDb {
  listCollections(filter?: Doc, options?: ListOptions): { toArray(): Promise<CollectionInfo[]> };
  collection(name: string): MongoCollection;
  /**
   * No options, on purpose. The driver takes no `maxTimeMS` beside a command and drops one without a word:
   * the time limit of a command stands in the command itself (`{ ping: 1, maxTimeMS: 5000 }`).
   */
  command(command: Doc): Promise<Doc>;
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
  /** The driver gives up on an answer after this time. Without it a server that goes silent is waited for. */
  socketTimeoutMS?: number;
  appName?: string;
  retryWrites?: boolean;
  /**
   * 64-bit integers come as `bigint`, all of them. Without it the driver hands out a plain number where one
   * holds the value and its own class beyond 2^53, so the same field reads as two types and a copy cannot
   * say that a small one was a 64-bit integer.
   */
  useBigInt64?: boolean;
}

export interface MongoDriver {
  MongoClient: new (url: string, options?: MongoClientOptions) => MongoClient;
  /** For a key that the config says is an ObjectId: 24 hexadecimal digits. */
  ObjectId: new (hex: string) => unknown;
}

/** Major versions of `mongodb` that are taken. Any other is refused before it is loaded. */
export const WRITTEN_FOR = [6, 7, 8] as const;
/**
 * The majors that were run against a real server: 8.0.0, 7.10.1 and 6.22.0, each through the whole of
 * `tools/mongo-proof/run.mjs` (34 checks). Other releases of a major were not run.
 */
export const RUN_WITH = [6, 7, 8] as const;

/**
 * The one real server the adapter was run against, and the day. MongoDB 8.3.18 (image `mongo:8`), access
 * control on, on a disposable machine with invented data; driver 8.0.0 on Node.js 24.22.3, drivers 7.10.1
 * and 6.22.0 on Node.js 22.23.5. See `packages/docs/mongodb.md`.
 */
export const CHECKED_SERVER = '8.3.18';
export const CHECKED_DATE = '2026-12-27';
export const CHECKED_DRIVERS = ['8.0.0', '7.10.1', '6.22.0'] as const;

/**
 * The oldest Node.js each major runs on, as its own package says (`engines` of 6.0.0 and 6.22.0, of 7.0.0
 * and 7.10.1, of 8.0.0). The run on the server does not show a minimum: 6.22.0 and 7.10.1 ran on Node.js
 * 22.23.5, 8.0.0 on 24.22.3.
 */
const NODE_FOR: Readonly<Record<number, string>> = { 6: '16.20.1', 7: '20.19.0', 8: '22.24.0' };

const list = (items: readonly (number | string)[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} i ${String(items.at(-1))}`;

const day = CHECKED_DATE.split('-').reverse().join('.');
/** What no run has shown. It stands beside every sentence that says what was checked. */
const OPEN_PL =
  'innych wersji serwera, zestawu replik z kilku węzłów, przełączenia na inny węzeł po awarii, shardingu, adresów mongodb+srv ani usługi Atlas';

/** The short form, for a place that is about something else (`request-status`). */
export const CHECKED_SHORT = `odczyt sprawdzono na prawdziwym serwerze MongoDB ${CHECKED_SERVER} (${day})`;
/** What was checked and what was not, exactly. The field `checked` of every JSON and of the manifest. */
export const CHECKED = `${CHECKED_SHORT} ze sterownikami mongodb ${list(CHECKED_DRIVERS)}; nie sprawdzono ${OPEN_PL}`;
/** In every output of the adapter. */
export const CHECKED_PL = `Uwaga: tę część sprawdzono na jednym prawdziwym serwerze, MongoDB ${CHECKED_SERVER} (${day}), ze sterownikami mongodb ${list(CHECKED_DRIVERS)}. Nie sprawdzono ${OPEN_PL}, więc tam pierwszy wynik porównaj ręcznie z bazą.`;

/**
 * For a server that says another version than the one checked: one sentence more. Nothing where the
 * version is the checked one, and nothing where the server did not say it (a login may be refused
 * `buildInfo`); the sentence in every output names the checked version anyway.
 */
export const otherServerPl = (version: string | undefined): string | undefined =>
  version === undefined || version === CHECKED_SERVER
    ? undefined
    : `Ten serwer podaje wersję ${version}, a sprawdzono tylko ${CHECKED_SERVER}.`;
/** `checked` of one result: `CHECKED`, and what `otherServerPl` says of this server. */
export const checkedFor = (version: string | undefined): string => {
  const other = otherServerPl(version);
  return other === undefined ? CHECKED : `${CHECKED}. ${other}`;
};

const parts = (version: string): number[] => version.split('.').map((n) => Number.parseInt(n, 10));
/** Is Node.js `node` at least `least`? Both as `22.24.0`. */
const atLeast = (node: string, least: string): boolean => {
  const [a, b] = [parts(node), parts(least)];
  for (let i = 0; i < 3; i++) {
    const [x, y] = [a[i] ?? 0, b[i] ?? 0];
    if (x !== y) return x > y;
  }
  return true;
};
const short = (version: string): string => version.replace(/\.0$/, '');

const versions = list(WRITTEN_FOR);
/** The newest major that runs on this Node.js. */
const installFor = (node: string): string =>
  `npm install mongodb@${String([...WRITTEN_FOR].reverse().find((v) => atLeast(node, NODE_FOR[v] ?? '0')) ?? WRITTEN_FOR[0])}`;
const newest = WRITTEN_FOR.at(-1) ?? 0;
const needs = `wersja ${String(newest)} wymaga Node.js ${short(NODE_FOR[newest] ?? '')} lub nowszego`;

/** Thrown before anything is read. */
export class MissingMongoDriverError extends StonekeepError {
  /** Set when `mongodb` is there in a version that is not taken, e.g. `5.9.2`. */
  readonly found: string | undefined;

  constructor(found?: string, node: string = process.versions.node, nodeNeeded?: string) {
    const install = installFor(node);
    super(
      'CONFIG',
      found === undefined
        ? `Brakuje pakietu mongodb. Niczego nie odczytano. Stonekeep nie pobiera go sam, bo potrzebuje go tylko polecenie „stonekeep mongo”. Zainstaluj go w projekcie: ${install}, potem uruchom to samo polecenie jeszcze raz. Adapter napisano dla wersji ${versions} sterownika (${needs}).`
        : nodeNeeded !== undefined
          ? `W projekcie jest mongodb ${found}, które wymaga Node.js ${nodeNeeded} lub nowszego, a tu działa Node.js ${node}. Niczego nie odczytano. Uruchom Stonekeep na nowszym Node.js albo zainstaluj starszy sterownik: ${install}.`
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
  /** `engines.node` of the package, e.g. `>=22.24.0`. */
  needsNode?: () => unknown;
  /** The Node.js this runs on. Default: the real one. */
  node?: () => string;
  load: () => Promise<unknown>;
}

const notThere = (error: unknown): boolean =>
  error instanceof Error &&
  'code' in error &&
  (error.code === 'ERR_MODULE_NOT_FOUND' || error.code === 'MODULE_NOT_FOUND') &&
  /^Cannot find (?:package|module) 'mongodb['/]/.test(error.message);

const installed: DriverSource = {
  version: () => (require(`${PACKAGE}/package.json`) as { version?: unknown }).version,
  needsNode: () =>
    (require(`${PACKAGE}/package.json`) as { engines?: { node?: unknown } }).engines?.node,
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
    const found = /^\d+(?:\.\d+){0,2}/.exec(version)?.[0] ?? '?';
    const node = source.node?.() ?? process.versions.node;
    if (!WRITTEN_FOR.some((v) => v === major)) throw new MissingMongoDriverError(found, node);
    // A driver on a Node.js older than it asks for fails while it loads, with words about its own code.
    let needed: unknown;
    try {
      needed = source.needsNode?.();
    } catch {
      needed = undefined;
    }
    const least =
      typeof needed === 'string' ? /^>=\s*(\d+\.\d+\.\d+)$/.exec(needed)?.[1] : undefined;
    if (least !== undefined && !atLeast(node, least))
      throw new MissingMongoDriverError(found, node, least);
  }
  let loaded: unknown;
  try {
    loaded = await source.load();
  } catch (error) {
    if (notThere(error))
      throw new MissingMongoDriverError(undefined, source.node?.() ?? process.versions.node);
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

/**
 * Names of the driver's own error classes, every one that `mongodb` 8.0.0 exports among them. Anything else
 * is not repeated: a name can be made up by anybody.
 */
const CLASSES =
  /^Mongo(?:Server|Network|NetworkTimeout|ServerSelection|Parse|API|Runtime|InvalidArgument|OperationTimeout|TopologyClosed|NotConnected|Cursor\w{0,20}|Compatibility|MissingCredentials|AWS|Azure|GCP|Kerberos|Driver|TLS\w{0,20}|Batch\w{0,20}|Transaction|ExpiredSession|Decompression|ChangeStream|GridFS\w{0,20}|System|Unexpected\w{0,20}|WriteConcern|Bulk\w{0,20}|Client\w{0,30}|ServerClosed|MissingDependency|OIDC|StalePrimary|TailableCursor|Crypt\w{0,40})?Error$/;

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
