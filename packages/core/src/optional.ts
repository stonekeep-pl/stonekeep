/**
 * Packages that only some commands need. They are optional peers: npm does not download them with
 * Stonekeep, so a first scan stays small. Whoever uses such a command installs them by name.
 */
import { createRequire } from 'node:module';
import { StonekeepError } from './errors.js';

/** Name and the major version Stonekeep is tested with (see `peerDependencies`). */
export const OPTIONAL_PACKAGES = {
  pg: 8,
  mysql2: 3,
  '@faker-js/faker': 10,
  'better-sqlite3': 12,
  '@anthropic-ai/sdk': 1,
} as const;
export type OptionalPackage = keyof typeof OPTIONAL_PACKAGES;

/** `pg@8 @faker-js/faker@10`: a major version only, because `^` is a special sign in cmd.exe. */
export const packageSpecs = (packages: readonly OptionalPackage[]): string[] =>
  packages.map((name) => `${name}@${OPTIONAL_PACKAGES[name]}`);

/** Thrown before anything is changed or sent. The CLI replaces the message by its own. */
export class MissingPackageError extends StonekeepError {
  readonly packages: readonly OptionalPackage[];
  /** Set when a package is there in another major version, e.g. `pg 7.18.2`. */
  readonly found: string | undefined;

  constructor(
    packages: readonly OptionalPackage[],
    { found, ...options }: ErrorOptions & { found?: string } = {},
  ) {
    super(
      'CONFIG',
      `${found === undefined ? `brakuje pakietów: ${packages.join(', ')}` : `zainstalowany jest ${found}, a Stonekeep potrzebuje innej wersji`}. Stonekeep nie pobiera ich od razu, bo potrzebuje ich tylko część funkcji. ` +
        `Zainstaluj je: npm install ${packageSpecs(packages).join(' ')}`,
      options,
    );
    this.name = 'MissingPackageError';
    this.packages = packages;
    this.found = found;
  }
}

/** Which optional package Node.js could not find. `undefined` for every other error. */
export function missingPackage(error: unknown): OptionalPackage | undefined {
  if (!(error instanceof Error) || !('code' in error)) return undefined;
  if (error.code !== 'ERR_MODULE_NOT_FOUND' && error.code !== 'MODULE_NOT_FOUND') return undefined;
  const name = /^Cannot find (?:package|module) '([^']+)'/.exec(error.message)?.[1];
  return (Object.keys(OPTIONAL_PACKAGES) as OptionalPackage[]).find(
    (p) => name === p || name?.startsWith(`${p}/`) === true,
  );
}

const require = createRequire(import.meta.url);

/**
 * npm only warns when the project has its own, other major version of an optional peer, and this
 * package then gets that one. Erasing or masking data with a version nobody tested is refused.
 */
export function otherVersion(
  name: OptionalPackage,
  version: (name: string) => unknown = (n) =>
    (require(`${n}/package.json`) as { version?: unknown }).version,
): string | undefined {
  let found: unknown;
  try {
    found = version(name);
  } catch {
    return undefined; // not there, or it does not say: the import decides
  }
  return typeof found === 'string' && Number.parseInt(found, 10) !== OPTIONAL_PACKAGES[name]
    ? `${name} ${found}`
    : undefined;
}

function refuseOtherVersion(packages: readonly OptionalPackage[]): void {
  const found = packages.map((p) => otherVersion(p)).find((f) => f !== undefined);
  if (found !== undefined) throw new MissingPackageError(packages, { found });
}

/**
 * Load a module that needs `packages`; when one of them is missing, the error names all of them at once. When
 * another one is missing, it names that one: telling somebody to install what is there helps nobody.
 */
export async function loadOptional<T>(
  packages: readonly OptionalPackage[],
  load: () => Promise<T>,
): Promise<T> {
  refuseOtherVersion(packages);
  try {
    return await load();
  } catch (error) {
    const missing = missingPackage(error);
    if (missing === undefined) throw error;
    throw new MissingPackageError(packages.includes(missing) ? packages : [missing], {
      cause: error,
    });
  }
}

/**
 * The native SQLite module, loaded when a file is opened and not when the code is imported. Its type is
 * given by the caller: the declarations of the main entry would otherwise need `better-sqlite3`.
 */
export function loadSqlite(): unknown {
  refuseOtherVersion(['better-sqlite3']);
  try {
    return require('better-sqlite3') as unknown;
  } catch (error) {
    if (missingPackage(error) === undefined) throw error;
    throw new MissingPackageError(['better-sqlite3'], { cause: error });
  }
}

/** One prepared statement of either driver. Integers come as `bigint`, bytes as `Uint8Array`. */
export interface SqliteStatement {
  /** Does it answer with rows? */
  readonly reader: boolean;
  all: (...params: unknown[]) => Record<string, unknown>[];
  run: (...params: unknown[]) => { changes: number };
}

/** What the engine needs of an SQLite file, the same from `node:sqlite` and from `better-sqlite3`. */
export interface SqliteFile {
  readonly driver: SqliteDriver;
  prepare: (sql: string) => SqliteStatement;
  exec: (sql: string) => void;
  /** A function for the statements of this connection only. It runs in this process. */
  define: (name: string, fn: (...args: unknown[]) => unknown) => void;
  close: () => void;
}

export type SqliteDriver = 'node:sqlite' | 'better-sqlite3';

interface NodeSqlite {
  DatabaseSync: new (
    path: string,
    options: { readOnly: boolean; timeout: number; enableForeignKeyConstraints: boolean },
  ) => {
    prepare: (sql: string) => {
      all: (...params: unknown[]) => Record<string, unknown>[];
      run: (...params: unknown[]) => { changes: number | bigint };
      columns: () => unknown[];
      setReadBigInts: (on: boolean) => void;
    };
    exec: (sql: string) => void;
    function: (
      name: string,
      options: { varargs: boolean; deterministic: boolean; useBigIntArguments: boolean },
      fn: (...args: unknown[]) => unknown,
    ) => void;
    close: () => void;
  };
}

interface BetterSqlite {
  prepare: (sql: string) => {
    reader: boolean;
    all: (...params: unknown[]) => Record<string, unknown>[];
    run: (...params: unknown[]) => { changes: number };
    safeIntegers: (on: boolean) => unknown;
  };
  exec: (sql: string) => void;
  function: (
    name: string,
    options: { varargs: boolean; deterministic: boolean; safeIntegers: boolean },
    fn: (...args: unknown[]) => unknown,
  ) => void;
  close: () => void;
}

/** `node:sqlite`, where this Node.js has it (22.13 and later without a flag). */
function builtInSqlite(): NodeSqlite | undefined {
  try {
    return require('node:sqlite') as NodeSqlite;
  } catch {
    return undefined;
  }
}

/** Which drivers this process can load, the built-in one first. */
export function sqliteDrivers(): SqliteDriver[] {
  const out: SqliteDriver[] = builtInSqlite() ? ['node:sqlite'] : [];
  try {
    require.resolve('better-sqlite3');
    out.push('better-sqlite3');
  } catch {
    // not installed
  }
  return out;
}

/**
 * An SQLite file of somebody else, for the engine. The file has to be there: it is never made. The module that
 * Node.js brings is taken first, so that nothing has to be installed; on a Node.js without it the optional
 * `better-sqlite3` is. `driver` is for tests, which run on both.
 */
export function openSqliteFile(
  path: string,
  options: { readOnly: boolean; timeoutMs: number; driver?: SqliteDriver },
): SqliteFile {
  const builtIn = options.driver === 'better-sqlite3' ? undefined : builtInSqlite();
  if (builtIn) {
    const db = new builtIn.DatabaseSync(path, {
      readOnly: options.readOnly,
      timeout: options.timeoutMs,
      // Set and checked by the engine itself, in one way for both drivers.
      enableForeignKeyConstraints: false,
    });
    return {
      driver: 'node:sqlite',
      prepare: (sql) => {
        const s = db.prepare(sql);
        s.setReadBigInts(true);
        return {
          reader: s.columns().length > 0,
          all: (...params) => s.all(...params),
          run: (...params) => ({ changes: Number(s.run(...params).changes) }),
        };
      },
      exec: (sql) => {
        db.exec(sql);
      },
      define: (name, fn) => {
        db.function(name, { varargs: true, deterministic: true, useBigIntArguments: true }, fn);
      },
      close: () => {
        db.close();
      },
    };
  }
  if (options.driver === 'node:sqlite')
    throw new StonekeepError('CONFIG', 'This Node.js has no node:sqlite');
  const Database = loadSqlite() as new (
    path: string,
    options: { readonly: boolean; fileMustExist: boolean; timeout: number },
  ) => BetterSqlite;
  const db = new Database(path, {
    readonly: options.readOnly,
    fileMustExist: true,
    timeout: options.timeoutMs,
  });
  return {
    driver: 'better-sqlite3',
    prepare: (sql) => {
      const s = db.prepare(sql);
      s.safeIntegers(true);
      return {
        reader: s.reader,
        all: (...params) => s.all(...params),
        run: (...params) => ({ changes: s.run(...params).changes }),
      };
    },
    exec: (sql) => {
      db.exec(sql);
    },
    define: (name, fn) => {
      db.function(name, { varargs: true, deterministic: true, safeIntegers: true }, fn);
    },
    close: () => {
      db.close();
    },
  };
}
