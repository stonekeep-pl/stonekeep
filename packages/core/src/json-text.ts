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
const MAX_OWN_FILE = 25 * 1024 * 1024;

/** The text of a file that configures Stonekeep: the settings, the map, the record. */
export function readOwnFile(path: string | URL): string {
  const found = statSync(path);
  // a pipe would be waited for without end
  if (!found.isFile()) throw new Error('not a file');
  if (found.size > MAX_OWN_FILE) throw new Error(`larger than ${MAX_OWN_FILE / 1024 / 1024} MB`);
  return readFileSync(path, 'utf8');
}

/** A JSON file of a project. `said` begins the message: `Cannot parse datamap`. */
export function readJson(path: string | URL, code: StonekeepErrorCode, said: string): unknown {
  try {
    return parseJsonText(readOwnFile(path));
  } catch (error) {
    throw new StonekeepError(code, `${said} ${String(path)}: ${errorMessage(error)}`);
  }
}
