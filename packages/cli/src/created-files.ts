/**
 * `stonekeep-files.json`: what `stonekeep init` created in a project, with a hash of every file.
 * `stonekeep odlacz` reads it. The file lives in the repository, where anybody can change it, so it
 * can only name files that `init` writes, and a name outside of that stops the command.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import {
  CONFIG_FILENAME,
  ROPA_FILENAME,
  StonekeepError,
  errorMessage,
  loadConfig,
  parseJsonText,
  readOwnBytes,
  ownFile,
  writeFileAtomic,
} from '@stonekeep/core/scan';
import type { Io } from './index.js';
import type { InitFlags } from './init-command.js';

export const LIST_FILENAME = 'stonekeep-files.json';
const NOTE = 'Pliki, które utworzył „stonekeep init”. Usuwa je „stonekeep odlacz”.';

export interface CreatedFile {
  /** Relative to the project, with `/`. A workflow may lie above it: `../../.github/workflows/…`. */
  path: string;
  /** SHA-256 of the text with `\n` line ends: Git on Windows changes them. */
  sha256: string;
}
export interface CreatedList {
  files: CreatedFile[];
  /** Folders `init` had to create, deepest first. */
  folders: string[];
}

const posix = (p: string): string => p.split(sep).join('/');
const hash = (text: string): string =>
  createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
export const hashFile = (file: string): string => hash(readOwnBytes(file).toString('utf8'));

/** Walk up from `start` to the folder that contains `.git`. */
export function repository(start: string): string | undefined {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The folders and files `init` may create for this project, as absolute paths. */
export function places(root: string, datamap: string) {
  const github = join(repository(root) ?? root, '.github');
  const workflows = join(github, 'workflows');
  return {
    // The policy only with `init --from`.
    files: [
      datamap,
      ...[CONFIG_FILENAME, ROPA_FILENAME, 'stonekeep.policy.yaml'].map((f) => join(root, f)),
    ],
    workflows,
    folders: [workflows, github],
  };
}
const WORKFLOW = /^stonekeep(-[a-z0-9-]+)?\.yml$/;

function existing(root: string, datamap: string): Map<string, string> {
  const { files, workflows } = places(root, datamap);
  const ours = existsSync(workflows) ? readdirSync(workflows).filter((f) => WORKFLOW.test(f)) : [];
  return new Map(
    [...files, ...ours.map((f) => join(workflows, f))]
      .filter((f) => existsSync(f))
      .map((f) => [f, hashFile(f)]),
  );
}

/** The list of a project, or `undefined` when there is none. Throws when it cannot be trusted. */
export function readCreated(root: string, datamap: string): CreatedList | undefined {
  const file = join(root, LIST_FILENAME);
  if (!existsSync(file)) return undefined;
  const refuse = (why: string): StonekeepError =>
    new StonekeepError(
      'CONFIG',
      `nie można użyć pliku ${LIST_FILENAME}: ${why}. Niczego nie usunięto. Przywróć ten plik z Git albo usuń pliki Stonekeep ręcznie`,
    );
  let raw: unknown;
  try {
    raw = parseJsonText(readOwnBytes(file).toString('utf8'));
  } catch (error) {
    throw refuse(errorMessage(error));
  }
  const { version, files, folders = [] } = (raw ?? {}) as Record<string, unknown>;
  if (version !== 1 || !Array.isArray(files) || !Array.isArray(folders))
    throw refuse('to nie jest lista w znanej wersji');
  const allowed = places(root, datamap);
  const same = (path: string, list: readonly string[]): boolean =>
    list.some((f) => posix(relative(root, f)) === path);
  for (const f of files as unknown[]) {
    const { path, sha256 } = (f ?? {}) as Record<string, unknown>;
    if (typeof path !== 'string' || typeof sha256 !== 'string')
      throw refuse('wpis bez ścieżki albo sumy');
    const isWorkflow =
      WORKFLOW.test(basename(path)) && same(path, [join(allowed.workflows, basename(path))]);
    if (!isWorkflow && !same(path, allowed.files))
      throw refuse(`wskazuje plik, którego „stonekeep init” nie tworzy: ${path}`);
  }
  for (const f of folders as unknown[])
    if (typeof f !== 'string' || !same(f, allowed.folders))
      throw refuse(`wskazuje folder, którego „stonekeep init” nie tworzy: ${String(f)}`);
  return { files: files as CreatedFile[], folders: folders as string[] };
}

export function writeCreated(root: string, list: CreatedList): void {
  const content = { note: NOTE, version: 1, files: list.files, folders: list.folders };
  writeFileAtomic(
    ownFile(root, join(root, LIST_FILENAME)),
    `${JSON.stringify(content, null, 2)}\n`,
  );
}

/**
 * `scan` wrote a listed map again: it is still our file. Any problem here is for `odlacz` to name.
 * True when the list itself was written again: then two files differ from the repository, not one.
 */
export function refreshCreated(root: string, file: string): boolean {
  if (!existsSync(join(root, LIST_FILENAME))) return false;
  try {
    const list = readCreated(root, file);
    const entry = list?.files.find((f) => resolve(root, f.path) === file);
    const sha256 = hashFile(file);
    if (!list || !entry || entry.sha256 === sha256) return false;
    entry.sha256 = sha256;
    writeCreated(root, list);
    return true;
  } catch {
    // a list nobody can read must not stop a scan
    return false;
  }
}

/**
 * The map of this project was created by `init` of this program, which writes the list: no older version
 * ever wrote it, since a file that was there before `init` stays out of the list. A list that cannot be
 * read proves nothing.
 */
export function mapMadeByInit(root: string, file: string): boolean {
  if (!existsSync(join(root, LIST_FILENAME))) return false;
  try {
    return readCreated(root, file)?.files.some((f) => resolve(root, f.path) === file) === true;
  } catch {
    return false;
  }
}

/** `stonekeep init`, and then a note of what it created. Files that were there before stay out. */
export async function runInitAndList(path: string, flags: InitFlags, io: Io): Promise<number> {
  const { runInitCommand } = await import('./init-command.js');
  const root = resolve(io.cwd, path);
  let datamap: string;
  let before: Map<string, string>;
  let folders: string[];
  let list: CreatedList | undefined;
  try {
    datamap = loadConfig(root).datamapPath;
    before = existing(root, datamap);
    folders = places(root, datamap).folders.filter((f) => !existsSync(f));
    list = readCreated(root, datamap);
  } catch {
    return runInitCommand(path, flags, io); // it names the problem, or the list is for a person
  }
  const code = runInitCommand(path, flags, io);
  if (code !== 0 || flags.dryRun) return code;

  const entries = new Map((list?.files ?? []).map((f) => [f.path, f.sha256]));
  const known = new Map(entries);
  for (const [file, sha256] of existing(root, datamap)) {
    const name = posix(relative(root, file));
    const old = before.get(file);
    // Without --force `init` changes a file only to finish one that its own stopped run left.
    if (old === undefined || (old !== sha256 && (!flags.force || known.has(name))))
      entries.set(name, sha256);
  }
  const created = [
    ...(list?.folders ?? []),
    ...folders.filter((f) => existsSync(f)).map((f) => posix(relative(root, f))),
  ];
  const next: CreatedList = {
    files: [...entries].map(([p, sha256]) => ({ path: p, sha256 })),
    folders: [...new Set(created)],
  };
  if (next.files.length === 0 || JSON.stringify(next) === JSON.stringify(list)) return code;
  writeCreated(root, next);
  const shown = posix(relative(io.cwd, join(root, LIST_FILENAME)));
  io.stdout(
    flags.lang === 'en'
      ? `\nThe list of created files is in ${shown}. Commit it too: \`stonekeep odlacz\` uses it to remove Stonekeep.\n`
      : `\nLista utworzonych plików: ${shown}. Zatwierdź ją razem z nimi, z niej korzysta „stonekeep odlacz”, gdy zechcesz usunąć Stonekeep.\n`,
  );
  return code;
}
