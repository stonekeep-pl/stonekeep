/**
 * Temporary folders of a run: the git folder of a repository and the files of an earlier version. They
 * hold names and sources of a project, so they go when the run ends. A run that was stopped (Ctrl+C, a
 * signal of a supervisor) ends at once, as without this program: its work is synchronous, so a handler of
 * the signal would only run at its end and the stop would not be obeyed. Its folders carry the place of
 * the process and its id, and the next run in the same place removes them as soon as that process is gone;
 * any of ours older than a day too.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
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

/**
 * Where process ids are counted: the machine, and on Linux the pid namespace of a container. Two containers
 * can share a temporary folder and have the same ids. A short digest, so that no machine name stands in a
 * folder name.
 */
function placeNow(): string {
  let namespace = '';
  try {
    if (process.platform === 'linux') namespace = readlinkSync('/proc/self/ns/pid');
  } catch {
    // no /proc: the machine alone
  }
  return createHash('sha256').update(`${hostname()}\0${namespace}`).digest('hex').slice(0, 8);
}
let place: string | undefined;
/** The place of this process, as its folders carry it. */
export const placeOfProcess = (): string => (place ??= placeNow());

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
export function sweepTemporary(here: string = placeOfProcess()): void {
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
      // `<place>-<pid>-`: a process of another place, or a folder without one, is alive for a day
      const [, at, id] = /^([0-9a-f]{8})-(\d+)-/.exec(name.slice(prefix.length)) ?? [];
      const pid = Number(id);
      const gone = at === here && Number.isInteger(pid) && pid !== process.pid && !running(pid);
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
    folder = mkdtempSync(join(tmpdir(), `${prefix}${placeOfProcess()}-${process.pid}-`));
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
