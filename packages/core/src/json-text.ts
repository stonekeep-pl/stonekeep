import { readFileSync, statSync } from 'node:fs';
import { StonekeepError, errorMessage, type StonekeepErrorCode } from './errors.js';

/**
 * JSON text into a value. The parser quotes the text it stops at, which can be a pasted address, a key,
 * or any file that a link leads to. Here an error says where, never what.
 */
export function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const at = /position (\d+)/.exec(errorMessage(error))?.[1];
    throw new Error(`not valid JSON${at !== undefined ? ` (near character ${at})` : ''}`);
  }
}

/** A map of a hundred thousand fields fits. The parsers need many times the size of a file in memory. */
const MAX_OWN_JSON = 25 * 1024 * 1024;
/** People write these, and their parser is slower by far. */
const MAX_OWN_YAML = 5 * 1024 * 1024;
/** More columns than a scan judges. */
const MAX_ENTRIES = 300_000;
/** What to do when a file of a project is over a limit: it is the wrong file, or a project for parts. */
const RIGHT_FILE = 'Check that it is the right file.';
const IN_PARTS = 'A project that needs more is scanned in parts, one folder at a time.';

/** The size of a file, when it may be read: a pipe would be waited for without end. */
export function refuseLargeFile(path: string | URL): void {
  const most = /\.ya?ml$/i.test(String(path)) ? MAX_OWN_YAML : MAX_OWN_JSON;
  const found = statSync(path);
  if (!found.isFile()) throw new Error('not a file');
  if (found.size > most)
    throw new Error(
      most === MAX_OWN_YAML
        ? `larger than ${most / 1024 / 1024} MB, the limit for a YAML file of a project, which people write. ${RIGHT_FILE}`
        : `larger than ${most / 1024 / 1024} MB, the limit for a JSON file of a project. ${RIGHT_FILE} ${IN_PARTS}`,
    );
}

/** The bytes of a file of the project. Anything else, a pipe above all, is refused before it is opened. */
export function readOwnBytes(path: string): Buffer {
  if (!statSync(path).isFile()) throw new Error('not a file');
  return readFileSync(path);
}

/**
 * Counts the entries of all lists before a schema looks at them: it goes through a list that is too long to
 * its end, and keeps a complaint about every entry. An object of fixed keys has a few dozen of them.
 */
export function refuseLongLists(value: unknown): void {
  let entries = 0;
  const open: unknown[] = [value];
  while (open.length > 0) {
    const now = open.pop();
    if (typeof now !== 'object' || now === null) continue;
    const inside: unknown[] = Array.isArray(now) ? now : Object.values(now);
    if (Array.isArray(now) || inside.length > 100) entries += inside.length;
    if (entries > MAX_ENTRIES)
      throw new Error(
        `more than ${MAX_ENTRIES} entries in its lists, the limit for a file of a project. ${RIGHT_FILE} ${IN_PARTS}`,
      );
    for (const x of inside) if (typeof x === 'object') open.push(x);
  }
}

/** The text of a file that configures Stonekeep: the settings, the map, the record. */
export function readOwnFile(path: string | URL): string {
  refuseLargeFile(path);
  return readFileSync(path, 'utf8');
}

/** A JSON file of a project. `said` begins the message: `Cannot parse datamap`. */
export function readJson(path: string | URL, code: StonekeepErrorCode, said: string): unknown {
  try {
    refuseLargeFile(path);
  } catch (error) {
    // it is not even read: `Cannot read datamap x.json: not a file`
    const read = said.replace(/^Cannot parse/, 'Cannot read');
    throw new StonekeepError(code, `${read} ${String(path)}: ${errorMessage(error)}`);
  }
  try {
    const value = parseJsonText(readOwnFile(path));
    refuseLongLists(value);
    return value;
  } catch (error) {
    throw new StonekeepError(code, `${said} ${String(path)}: ${errorMessage(error)}`);
  }
}
