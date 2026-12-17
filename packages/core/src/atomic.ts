import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** A temporary file this old was left by a run that was killed. */
const ABANDONED_MS = 10 * 60 * 1000;

/**
 * Write a file beside its place and move it there, so that a stopped run leaves the old file or the
 * new one, never half of it.
 */
export function writeFileAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const exists = existsSync(path);
  // a rename would replace a link by a file
  const target = exists ? realpathSync(path) : path;
  clearAbandoned(target);
  const temp = `${target}.tmp-${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(temp, text, {
      encoding: 'utf8',
      flag: 'wx',
      ...(exists ? { mode: statSync(target).mode } : {}),
    });
    move(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function clearAbandoned(target: string): void {
  const prefix = `${basename(target)}.tmp-`;
  for (const name of readdirSync(dirname(target))) {
    if (!name.startsWith(prefix) || !/^[0-9a-f]{12}$/.test(name.slice(prefix.length))) continue;
    const file = join(dirname(target), name);
    try {
      if (Date.now() - statSync(file).mtimeMs > ABANDONED_MS) rmSync(file);
    } catch {
      // gone already, or not ours to remove: it does no harm
    }
  }
}

/** On Windows a virus scanner or an editor may hold a file for a moment. */
function move(from: string, to: string): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (
        process.platform !== 'win32' ||
        !['EPERM', 'EACCES', 'EBUSY'].includes(code) ||
        attempt >= 10
      )
        throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt);
    }
  }
}
