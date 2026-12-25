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
