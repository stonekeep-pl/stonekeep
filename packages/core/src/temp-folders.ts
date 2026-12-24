/**
 * Temporary folders of a run: the git folder of a repository and the files of an earlier version. They
 * hold names and sources of a project, so they go when the run ends. A run that was stopped (Ctrl+C, a
 * signal of a supervisor) ends at once, as without this program: its work is synchronous, so a handler of
 * the signal would only run at its end and the stop would not be obeyed. Its folders carry its process id,
 * and the next run removes them as soon as that process is gone; any of ours older than a day too.
 */
import { lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StonekeepError } from './errors.js';

const PREFIXES = ['stonekeep-git-', 'stonekeep-base-', 'stonekeep-schema-'] as const;
type Prefix = (typeof PREFIXES)[number];
const DAY_MS = 24 * 60 * 60 * 1000;

const living = new Set<string>();
let started = false;

function removeLiving(): void {
  for (const folder of living) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  living.clear();
}

/** Whether a process runs; one of another user counts as running. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Folders of ours that a stopped run left: its process is gone, or the folder is older than a day. Only
 * folders of this user, never through a link: run as root, it would otherwise remove those of others.
 */
export function sweepTemporary(): void {
  const now = Date.now();
  const uid = process.getuid?.();
  let names: string[];
  try {
    names = readdirSync(tmpdir());
  } catch {
    return; // no such folder: making ours says so
  }
  for (const name of names) {
    const prefix = PREFIXES.find((p) => name.startsWith(p));
    if (prefix === undefined) continue;
    const path = join(tmpdir(), name);
    if (living.has(path)) continue;
    try {
      const found = lstatSync(path);
      if (!found.isDirectory() || (uid !== undefined && found.uid !== uid)) continue;
      const pid = Number(/^(\d+)-/.exec(name.slice(prefix.length))?.[1] ?? NaN);
      const gone = Number.isInteger(pid) && pid !== process.pid && !running(pid);
      if (gone || now - found.mtimeMs > DAY_MS) rmSync(path, { recursive: true, force: true });
    } catch {
      // gone already, or not ours to remove
    }
  }
}

/** A new temporary folder, removed by `removeTemporary`, at the end of the process or by a later run. */
export function makeTemporary(prefix: Prefix): string {
  if (!started) {
    started = true;
    sweepTemporary();
    process.once('exit', removeLiving);
  }
  let folder: string;
  try {
    folder = mkdtempSync(join(tmpdir(), `${prefix}${process.pid}-`));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? String(error);
    throw new StonekeepError(
      'IO',
      `Nie udało się zapisać wcześniejszej wersji ani kopii repozytorium: folder tymczasowy ${tmpdir()} nie przyjmuje plików (${code}). Ustaw zmienną TEMP (Windows) albo TMPDIR na istniejący folder z wolnym miejscem.`,
    );
  }
  living.add(folder);
  return folder;
}

export function removeTemporary(folder: string): void {
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  living.delete(folder);
}
