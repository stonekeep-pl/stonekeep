import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StonekeepError } from './errors.js';

const within = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

function isThere(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false; // behind a file that stands where a folder should be
  }
}

/** Where a path really leads, links followed. Undefined when that cannot be said, as for a link to nowhere. */
function realOf(path: string): string | undefined {
  const missing: string[] = [];
  for (let p = path; ; p = dirname(p)) {
    try {
      return join(realpathSync(p), ...missing);
    } catch {
      // the end of a path may be missing: the file is written later. A link is never missing.
      if (dirname(p) === p || isThere(p)) return undefined;
      missing.unshift(basename(p));
    }
  }
}

/** On Linux `..\x` is the name of a file. The same project on Windows would leave its folder with it. */
function leavesOnWindows(written: string): boolean {
  if (/^(?:[a-z]:|\\)/i.test(written)) return true;
  if (!written.includes('\\')) return false;
  let depth = 0;
  for (const part of written.split(/[\\/]/)) {
    depth += part === '..' ? -1 : part === '.' || part === '' ? 0 : 1;
    if (depth < 0) return true;
  }
  return false;
}

/**
 * The absolute path of a file that a file of a project names, or undefined when it lies outside of all
 * these folders: by its name, through a link, on another drive or as `\\server\share`. Whoever wrote the
 * project must not choose which other files of this computer are read or written. A person who runs a
 * command may, so paths from the command line do not come here.
 */
export function insideProject(
  folders: readonly string[],
  written: string,
  base: string = folders[0] ?? '.',
): string | undefined {
  // no system has a file with NUL in its name, and the functions for files throw at one
  if (written.includes('\0') || (sep === '/' && leavesOnWindows(written))) return undefined;
  const file = resolve(base, written);
  const real: { path?: string | undefined } = {};
  const inside = folders.some((folder) => {
    const root = resolve(folder);
    const realRoot = realOf(root);
    // by name first: merely looking at a UNC path contacts another computer
    if (realRoot === undefined || (!within(root, file) && !within(realRoot, file))) return false;
    if (!('path' in real)) real.path = realOf(file);
    return real.path !== undefined && within(realRoot, real.path);
  });
  return inside ? file : undefined;
}

/**
 * A path that stands in the project by its name and is still refused by insideProject: a link on the way
 * leads out of it, to another folder or to a device. Said as a link, because by its name it is inside.
 */
export function leavesByLink(
  folders: readonly string[],
  written: string,
  base = folders[0] ?? '.',
): boolean {
  if (written.includes('\0')) return false;
  const file = resolve(base, written);
  const folder = folders.map((f) => resolve(f)).find((f) => within(f, file));
  if (folder === undefined || insideProject(folders, written, base) !== undefined) return false;
  // only a real link on the way: a name that Windows would read as another place is no link
  let at = folder;
  for (const part of relative(folder, file).split(sep)) {
    at = join(at, part);
    const found = lstatSync(at, { throwIfNoEntry: false });
    if (found === undefined) return false;
    if (found.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * A file that a command writes at its usual place in the project. The project may hold a link there, and
 * writing follows links. Not for a path that a person typed.
 */
export function ownFile(root: string, file: string): string {
  if (insideProject([root], file) !== undefined) return file;
  throw new StonekeepError(
    'SAFETY',
    `${relative(root, file).split(sep).join('/')} w tym projekcie prowadzi przez dowiązanie do miejsca poza projektem. Niczego tam nie zapisano. Zastąp dowiązanie zwykłym plikiem albo folderem.`,
  );
}
