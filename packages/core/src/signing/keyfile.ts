/**
 * Writing a key pair to disk. The private key goes where the user says, never into a project by
 * default, with owner-only permissions where the system honours them (not on Windows: there the
 * folder's access rights decide).
 */
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';
import { StonekeepError } from '../errors.js';
import type { SigningKeyPair } from './keys.js';

/** Is this path inside a git working tree (a `.git` folder or file in it or above)? No git needed. */
export function isInsideGitWorkingTree(path: string): boolean {
  let dir = dirname(resolve(path));
  const { root } = parse(dir);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dir === root) return false;
    dir = dirname(dir);
  }
}

export interface WrittenKeyPair {
  privatePath: string;
  publicPath: string;
  fingerprint: string;
  /** The private key sits in a git working tree (only with `force`). */
  insideRepository: boolean;
}

/**
 * Write `<file>` (private) and `<file>.pub` (public). Existing files are never overwritten.
 * Refuses a place inside a git working tree unless `force`.
 */
export function writeKeyPair(
  file: string,
  pair: SigningKeyPair,
  options: { force?: boolean } = {},
): WrittenKeyPair {
  const privatePath = resolve(file);
  const publicPath = `${privatePath}.pub`;
  const insideRepository = isInsideGitWorkingTree(privatePath);
  if (insideRepository && options.force !== true)
    throw new StonekeepError(
      'SAFETY',
      'The private key would land inside a git working tree, where it can be committed by mistake. Choose a folder outside the project, or repeat with --force. Nothing was written',
    );
  if (existsSync(privatePath) || existsSync(publicPath))
    throw new StonekeepError('SAFETY', 'A key file already exists there. Nothing was written');
  try {
    mkdirSync(dirname(privatePath), { recursive: true });
    writeFileSync(privatePath, pair.privateKeyPem, { flag: 'wx', mode: 0o600 });
    chmodSync(privatePath, 0o600);
    writeFileSync(publicPath, pair.publicKeyPem, { flag: 'wx', mode: 0o644 });
  } catch (error) {
    throw new StonekeepError('IO', `Cannot write the key files: ${(error as Error).message}`);
  }
  return { privatePath, publicPath, fingerprint: pair.fingerprint, insideRepository };
}
