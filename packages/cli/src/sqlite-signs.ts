/**
 * Signs that a project keeps its data in SQLite, for `init`: a package, the provider of Prisma, the dialect of
 * Drizzle, or a file that begins as every SQLite file does. Only names and the first 16 bytes are read.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';

const MAGIC = 'SQLite format 3\u0000';
const PACKAGES = ['better-sqlite3', 'sqlite3', 'sqlite', '@libsql/client', 'expo-sqlite'];
const FOLDERS = ['', 'data', 'db', 'database', 'prisma', 'storage', 'var'];
const DRIZZLE = ['drizzle.config.ts', 'drizzle.config.js', 'drizzle.config.mjs'];
const PRISMA = ['prisma/schema.prisma', 'schema.prisma'];

const text = (path: string): string => {
  try {
    return statSync(path).size > 1_000_000 ? '' : readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

const isSqliteFile = (path: string): boolean => {
  try {
    if (!statSync(path).isFile()) return false;
    const head = Buffer.alloc(MAGIC.length);
    const fd = openSync(path, 'r');
    try {
      readSync(fd, head, 0, MAGIC.length, 0);
    } finally {
      closeSync(fd);
    }
    return head.toString('latin1') === MAGIC;
  } catch {
    return false;
  }
};

/** What was seen, in words for a person: `plik data/sklep.sqlite`, `pakiet better-sqlite3`. At most four. */
export function sqliteSigns(root: string, english = false): string[] {
  const out: string[] = [];
  for (const folder of FOLDERS) {
    const dir = join(root, folder);
    let names: string[] = [];
    try {
      names = existsSync(dir) ? readdirSync(dir).sort() : [];
    } catch {
      // a folder nobody may list holds no sign
    }
    for (const name of names)
      if (/\.(?:sqlite3?|db)$/i.test(name) && isSqliteFile(join(dir, name)))
        out.push(`${english ? 'file' : 'plik'} ${folder === '' ? '' : `${folder}/`}${name}`);
  }
  try {
    const manifest = JSON.parse(text(join(root, 'package.json')) || '{}') as Record<
      string,
      unknown
    >;
    const listed = new Set(
      ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) =>
        Object.keys((manifest[k] as Record<string, unknown> | undefined) ?? {}),
      ),
    );
    for (const name of PACKAGES)
      if (listed.has(name)) out.push(`${english ? 'package' : 'pakiet'} ${name}`);
  } catch {
    // a package.json that cannot be read is said by the scan
  }
  for (const file of PRISMA)
    if (/\bprovider\s*=\s*"sqlite"/.test(text(join(root, file))))
      out.push(`${english ? 'Prisma provider in' : 'provider Prismy w'} ${file}`);
  for (const file of DRIZZLE)
    if (/\bdialect\s*:\s*['"](?:sqlite|turso)['"]/.test(text(join(root, file))))
      out.push(`${english ? 'Drizzle dialect in' : 'dialekt Drizzle w'} ${file}`);
  return out.slice(0, 4);
}
