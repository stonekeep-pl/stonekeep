// What the scenario needs from this computer, and the folder it may delete again.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  statfsSync,
  unlinkSync,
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
    return mark?.kind === KIND && typeof mark.id === 'string' ? mark : undefined;
  } catch {
    return undefined;
  }
}

/** A new folder with its mark. What the run makes in it is written down by `spisz`. */
export function makeFolder(out) {
  const path = resolve(out);
  if (existsSync(path) && readdirSync(path).length > 0)
    throw new Error(
      `Folder wyniku nie jest pusty: ${path}. Podaj inny (--out) albo usuń poprzedni wynik (--reset).`,
    );
  mkdirSync(path, { recursive: true });
  const mark = { kind: KIND, id: randomUUID(), folder: realpathSync(path) };
  const text = `${JSON.stringify(mark, null, 2)}\n`;
  writeFileSync(join(path, MARK), text, { flag: 'wx' });
  writeFileSync(pairOf(path), text);
  return path;
}

/** The programs rewrite these on their own, so their content may differ from the list. */
const ALIVE = /(^|\/)(\.git|zdalne\.git)\/|^panel\//;

/** Every file and folder inside, with `/` between the names. A link is named and not followed. */
function inside(root) {
  const found = { files: [], folders: [], links: [] };
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir === '' ? e.name : `${dir}/${e.name}`;
      if (e.isFile()) found.files.push(path);
      else if (e.isDirectory()) {
        found.folders.push(path);
        walk(path);
      } else found.links.push(path);
    }
  };
  walk('');
  return found;
}
const sum = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/**
 * Writes down what the run made: the only things that a reset may delete. Called at the end of a run,
 * also of one that failed. The list stands beside the folder, not among the files. `pod`: add only what
 * lies under these folders, when a program of ours worked there later. A person may have put files into
 * the other folders in between.
 */
export function spisz(out, pod) {
  const path = resolve(out);
  const mark = readMark(pairOf(path));
  if (mark === undefined || readMark(join(path, MARK))?.id !== mark.id) return;
  const ours = (p) =>
    p !== MARK && (pod === undefined || pod.some((d) => p === d || p.startsWith(`${d}/`)));
  const { files, folders } = inside(path);
  const before = pod === undefined ? {} : mark;
  mark.files = { ...before.files };
  for (const f of files.filter(ours)) mark.files[f] = sum(join(path, f));
  mark.folders = [...new Set([...(before.folders ?? []), ...folders.filter(ours)])];
  writeFileSync(pairOf(path), `${JSON.stringify(mark)}\n`);
}

/** Why nothing in this folder may be deleted, or undefined. */
export function whyNotOurs(out) {
  const path = resolve(out);
  if (!existsSync(path)) return 'nie ma takiego folderu';
  if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory())
    return 'to nie jest zwykły folder';
  const mark = readMark(join(path, MARK));
  if (!mark) return 'nie ma w nim znaku tego scenariusza';
  const pair = readMark(pairOf(path));
  if (pair?.id !== mark.id || pair.folder !== realpathSync(path))
    return 'jego znak pochodzi z innego miejsca (folder skopiowano albo przeniesiono)';
  if (pair.files === undefined)
    return 'nie ma spisu plików, bo przebieg przerwano w trakcie. Przejrzyj folder i usuń go sam';
  return undefined;
}

/** Deletes one file. Windows refuses the read-only objects of git at first. */
function unlink(file) {
  try {
    unlinkSync(file);
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    chmodSync(file, 0o666);
    unlinkSync(file);
  }
}

/**
 * Deletes what the run made and nothing else. A file that a person added or changed stays, with its
 * folder, and is named in `rest`.
 */
export function reset(out) {
  const path = resolve(out);
  const why = whyNotOurs(path);
  if (why !== undefined) throw new Error(`Niczego nie usunięto: ${path}: ${why}.`);
  const list = readMark(pairOf(path));
  const now = inside(path);
  const rest = [...now.links];
  let deleted = 0;
  for (const f of now.files) {
    if (f === MARK) continue;
    const known = Object.hasOwn(list.files, f) ? list.files[f] : undefined;
    if (known !== undefined && (ALIVE.test(f) || known === sum(join(path, f)))) {
      unlink(join(path, f));
      deleted += 1;
    } else rest.push(f);
  }
  const ours = new Set(list.folders);
  // From the inside out, so that a folder is empty when its turn comes.
  for (const d of now.folders.sort((a, b) => b.split('/').length - a.split('/').length)) {
    if (readdirSync(join(path, d)).length > 0) continue;
    if (ours.has(d)) rmdirSync(join(path, d));
    else rest.push(`${d}/`);
  }
  rmSync(join(path, MARK), { force: true });
  rmSync(pairOf(path), { force: true });
  if (readdirSync(path).length === 0) rmdirSync(path);
  return { path, deleted, rest: rest.sort() };
}

export const opisResetu = ({ path, deleted, rest }) =>
  rest.length === 0
    ? `Usunięto wynik poprzedniego przebiegu: ${path}`
    : `Usunięto pliki przebiegu: ${deleted}. Folder ${path} zostaje, bo są w nim inne lub zmienione pliki:\n${rest.map((r) => `  ${r}`).join('\n')}`;
