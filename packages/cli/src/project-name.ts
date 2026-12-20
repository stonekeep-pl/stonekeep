import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { printable, type ResolvedConfig } from '@stonekeep/core';
import type { Io } from './index.js';

/**
 * The name of the project in what a client reads, when nobody gave one with the command: from the settings,
 * from package.json, and the name of the folder last, because it differs between computers. A name that nobody
 * chose for this is said once, with the way to change it.
 */
export function projectName(config: ResolvedConfig, io: Io): string {
  if (config.project !== undefined) return config.project;
  let name: unknown;
  try {
    const text = readFileSync(join(config.root, 'package.json'), 'utf8');
    ({ name } = JSON.parse(text) as { name?: unknown });
  } catch {
    // no package.json, or not readable: the folder remains
  }
  const [found, from] =
    typeof name === 'string' && name.trim() !== ''
      ? [name.trim().slice(0, 120), 'z package.json']
      : [basename(config.root), 'od folderu'];
  io.stderr(
    `Nazwa projektu w raporcie: ${printable(found)} (${from}). Inną podaj w --project albo na stałe jako "project" w stonekeep.config.json.\n`,
  );
  return found;
}
