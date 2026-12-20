import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { printable, type ResolvedConfig } from '@stonekeep/core';
import type { Io } from './index.js';

/** The name of a project and where it stands. The folder comes last, because it differs between computers. */
export function nameOfProject(config: Pick<ResolvedConfig, 'project' | 'root'>): {
  name: string;
  from: 'settings' | 'package' | 'folder';
} {
  if (config.project !== undefined) return { name: config.project, from: 'settings' };
  let name: unknown;
  try {
    const text = readFileSync(join(config.root, 'package.json'), 'utf8');
    ({ name } = JSON.parse(text) as { name?: unknown });
  } catch {
    // no package.json, or not readable: the folder remains
  }
  return typeof name === 'string' && name.trim() !== ''
    ? { name: name.trim().slice(0, 120), from: 'package' }
    : { name: basename(config.root), from: 'folder' };
}

/**
 * The name in what a client reads, when nobody gave one with the command. A name that nobody chose for this is
 * said once, with the way to change it.
 */
export function projectName(config: ResolvedConfig, io: Io): string {
  const { name, from } = nameOfProject(config);
  if (from !== 'settings')
    io.stderr(
      `Nazwa projektu w raporcie: ${printable(name)} (${from === 'package' ? 'z package.json' : 'od folderu'}). Inną podaj w --project albo na stałe jako "project" w stonekeep.config.json.\n`,
    );
  return name;
}
