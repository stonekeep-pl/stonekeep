/**
 * Temporary folders of a run: the git folder of a repository and the files of an earlier version. They
 * hold names and sources of a project, so they go when the run ends, also by Ctrl+C or a signal to stop.
 * What a killed process could not remove is removed by the next run, after a day.
 */
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StonekeepError } from './errors.js';

const PREFIXES = ['stonekeep-git-', 'stonekeep-base-', 'stonekeep-schema-'] as const;
type Prefix = (typeof PREFIXES)[number];
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

const living = new Set<string>();
let started = false;

function removeLiving(): void {
  for (const folder of living) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  living.clear();
}

function onSignal(signal: NodeJS.Signals): void {
  removeLiving();
  for (const s of SIGNALS) process.removeListener(s, onSignal);
  // what would have happened without us: the default ending, with the exit code of the signal
  process.kill(process.pid, signal);
}

/** Folders of ours that a killed run left behind more than a day ago. Folders of other users stay. */
export function sweepTemporary(): void {
  const now = Date.now();
  let names: string[];
  try {
    names = readdirSync(tmpdir());
  } catch {
    return; // no such folder: making ours says so
  }
  for (const name of names) {
    if (!PREFIXES.some((p) => name.startsWith(p))) continue;
    const path = join(tmpdir(), name);
    try {
      const found = statSync(path);
      if (found.isDirectory() && now - found.mtimeMs > DAY_MS)
        rmSync(path, { recursive: true, force: true });
    } catch {
      // somebody else's, or gone already
    }
  }
}

/** A new temporary folder, removed by `removeTemporary`, at the end of the process or at a signal. */
export function makeTemporary(prefix: Prefix): string {
  if (!started) {
    started = true;
    sweepTemporary();
    process.once('exit', removeLiving);
    for (const s of SIGNALS) process.once(s, onSignal);
  }
  let folder: string;
  try {
    folder = mkdtempSync(join(tmpdir(), prefix));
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
