// What the scenario needs from this computer, and the folder it may delete again.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';

const MB = 1024 * 1024;
/** Databases, two repositories and the reports need far less; the rest is room for the system. */
const ROOM_MB = 500;

/** `^20.19.0 || ^22.13.0 || >=24.0.0`, as in package.json. */
export function nodeFits(version) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  return (major === 20 && minor >= 19) || (major === 22 && minor >= 13) || major >= 24;
}

/**
 * Bash that runs the scripts of a CI job. On Windows the one that belongs to Git: `bash` alone may be
 * the Linux subsystem, which does not see these folders.
 */
export function findBash(run = spawnSync, platform = process.platform) {
  const works = (file) => run(file, ['-c', 'exit 0']).status === 0;
  if (platform !== 'win32') return works('bash') ? 'bash' : undefined;
  const exec = run('git', ['--exec-path'], { encoding: 'utf8' });
  if (exec.status !== 0) return undefined;
  for (let dir = resolve(exec.stdout.trim()); dir !== dirname(dir); dir = dirname(dir)) {
    const file = join(dir, 'bin', 'bash.exe');
    if (existsSync(file) && works(file)) return file;
  }
  return undefined;
}

function gitFits(run) {
  const r = run('git', ['--version'], { encoding: 'utf8' });
  const [, major, minor] = /(\d+)\.(\d+)/.exec(r.stdout ?? '') ?? [];
  return r.status === 0 && (Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 28));
}

const portOpens = (port) =>
  new Promise((done) => {
    const s = createServer();
    s.once('error', () => done(false));
    s.listen(port, '127.0.0.1', () => s.close(() => done(true)));
  });

/** The nearest folder that exists: the result folder itself may be new. */
function standing(path) {
  let dir = resolve(path);
  while (!existsSync(dir)) dir = dirname(dir);
  return dir;
}

/**
 * Everything that is missing, at once, each with what to do. Creates nothing.
 * `builds`: files that exist only after a build. `ports`: 0 asks whether any port can be opened.
 * `probe` replaces the questions to the system in the tests.
 */
export async function whatIsMissing({ out, builds = [], ports = [0], probe = {} }) {
  const run = probe.run ?? spawnSync;
  const missing = [];
  const version = probe.node ?? process.version;
  if (!nodeFits(version))
    missing.push(`Node.js w wersji 20.19, 22.13 albo 24 i nowszej (jest ${version}).`);
  if (!gitFits(run)) missing.push('Program git w wersji 2.28 lub nowszej.');
  else if (findBash(run, probe.platform) === undefined)
    missing.push('Bash, w którym działają skrypty CI. W Windows zainstaluj Git for Windows.');
  for (const { file, how } of builds)
    if (!existsSync(file)) missing.push(`Zbudowany projekt: ${how} (nie ma ${basename(file)}).`);
  for (const port of ports)
    if (!(await portOpens(port)))
      missing.push(
        port === 0
          ? 'Możliwość otwarcia portu na 127.0.0.1.'
          : `Wolny port ${port} na 127.0.0.1. Podaj inny.`,
      );
  const { bavail, bsize } = (probe.statfs ?? statfsSync)(standing(out));
  const free = Math.floor((Number(bavail) * Number(bsize)) / MB);
  if (free < ROOM_MB) missing.push(`Co najmniej ${ROOM_MB} MB wolnego miejsca (jest ${free} MB).`);
  return missing;
}

// ---------------------------------------------------------------------------
// The folder

export const MARK = '.stonekeep-scenariusz.json';
const KIND = 'stonekeep-scenariusz';
/** The same mark next to the folder. A copy of the folder, or one moved elsewhere, has no pair here. */
const pairOf = (out) => join(dirname(out), `.${basename(out)}.stonekeep-scenariusz.json`);

function readMark(file) {
  try {
    const mark = JSON.parse(readFileSync(file, 'utf8'));
    return mark?.kind === KIND && typeof mark.id === 'string' && Array.isArray(mark.entries)
      ? mark
      : undefined;
  } catch {
    return undefined;
  }
}

/** A new folder with its mark. `entries`: the only names the scenario puts into it. */
export function makeFolder(out, entries) {
  const path = resolve(out);
  if (existsSync(path) && readdirSync(path).length > 0)
    throw new Error(
      `Folder wyniku nie jest pusty: ${path}. Podaj inny (--out) albo usuń poprzedni wynik (--reset).`,
    );
  mkdirSync(path, { recursive: true });
  const mark = { kind: KIND, id: randomUUID(), folder: realpathSync(path), entries };
  const text = `${JSON.stringify(mark, null, 2)}\n`;
  writeFileSync(join(path, MARK), text, { flag: 'wx' });
  writeFileSync(pairOf(path), text);
  return path;
}

/** Why this folder may not be deleted, or undefined. */
export function whyNotOurs(out) {
  const path = resolve(out);
  if (!existsSync(path)) return 'nie ma takiego folderu';
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory())
    return 'to nie jest zwykły folder';
  const mark = readMark(join(path, MARK));
  if (!mark) return 'nie ma w nim znaku tego scenariusza';
  if (readMark(pairOf(path))?.id !== mark.id || mark.folder !== realpathSync(path))
    return 'jego znak pochodzi z innego miejsca (folder skopiowano albo przeniesiono)';
  const foreign = readdirSync(path).filter((n) => n !== MARK && !mark.entries.includes(n));
  if (foreign.length > 0) return `są w nim cudze pliki: ${foreign.join(', ')}`;
  return undefined;
}

/** Deletes the folder only when it carries our mark, the mark has its pair, and nothing else is in it. */
export function reset(out) {
  const path = resolve(out);
  const why = whyNotOurs(path);
  if (why !== undefined) throw new Error(`Niczego nie usunięto: ${path}: ${why}.`);
  rmSync(path, { recursive: true, force: true, maxRetries: 5 });
  rmSync(pairOf(path), { force: true });
  return path;
}
