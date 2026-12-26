/**
 * Temporary folders of a run: the git folder of a repository and the files of an earlier version. They
 * hold names and sources of a project, so they go when the run ends. A run that was stopped (Ctrl+C, a
 * signal of a supervisor) ends at once, as without this program: its work is synchronous, so a handler of
 * the signal would only run at its end and the stop would not be obeyed. Its folders carry the place of
 * the process and its id, and the next run in the same place removes them once that process is gone.
 *
 * Nothing else is ever removed: not a file, not a link, not a folder of another user, not a folder whose
 * name has not the whole form this file writes, not a folder of a process that lives, however old it
 * looks, and not a folder of another place (another machine or container that shares the folder), because
 * nobody here can tell whether that run lives. The age of a folder decides nothing: a clock can jump, and a
 * person can keep a folder under a name that begins like ours. Better a forgotten folder than a removed one.
 */
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { StonekeepError } from './errors.js';

const PREFIXES = [
  'stonekeep-git-',
  'stonekeep-base-',
  'stonekeep-schema-',
  // a package or the files of a panel on their way to a signature: names and answers of a customer
  'stonekeep-pakiet-',
  'stonekeep-weryfikacja-',
  'stonekeep-panel-',
] as const;
type Prefix = (typeof PREFIXES)[number];
/** Under these the message of a folder that cannot be made speaks of a signature. */
const FOR_SIGNING: ReadonlySet<string> = new Set([
  'stonekeep-pakiet-',
  'stonekeep-weryfikacja-',
  'stonekeep-panel-',
]);
/**
 * Every folder of ours is `<prefix><place>-<pid>-<six characters>`. Earlier versions wrote other names, and
 * so does anybody else (a test, a person who keeps a copy as `stonekeep-git-kopia-projektu`): a folder that
 * has not exactly this form is not ours.
 */
const WHOLE_FORM = /^([0-9a-f]{8})-([1-9]\d*)-[A-Za-z0-9]{6}$/;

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
 * Folders of ours that a stopped run left: made in this place by a process that is gone. Only folders of
 * this user, never through a link: run as root, it would otherwise remove those of others.
 */
export function sweepTemporary(here: string = placeOfProcess()): void {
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
    const [, at, id] = WHOLE_FORM.exec(name.slice(prefix.length)) ?? [];
    if (at !== here || id === undefined) continue;
    const pid = Number(id);
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || running(pid)) continue;
    const path = join(tmpdir(), name);
    if (living.has(path)) continue;
    try {
      const found = lstatSync(path);
      if (!found.isDirectory() || (uid !== undefined && found.uid !== uid)) continue;
      rmSync(path, { recursive: true, force: true });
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
    const what = FOR_SIGNING.has(prefix)
      ? 'Nie udało się przygotować plików do podpisu ani do sprawdzenia'
      : 'Nie udało się zapisać wcześniejszej wersji ani kopii repozytorium';
    throw new StonekeepError(
      'IO',
      `${what}: folder tymczasowy ${tmpdir()} nie przyjmuje plików (${code}). Ustaw zmienną TEMP (Windows) albo TMPDIR na istniejący folder z wolnym miejscem.`,
    );
  }
  living.add(folder);
  return folder;
}

export function removeTemporary(folder: string): void {
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  living.delete(folder);
}
