import { StonekeepError, errorMessage } from './errors.js';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { compareStrings } from './text.js';

/** Directories that never contain first-party schema definitions. */
export const DEFAULT_EXCLUDED_DIRS: readonly string[] = [
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  // CI configuration (workflows are YAML, not data schemas).
  '.github',
  '.gitlab',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'vendor',
  '.venv',
  'venv',
  'target',
];

/**
 * Convert a gitignore-style glob to a RegExp over POSIX relative paths.
 * `**` spans directories, `*` and `?` stay within a segment. A pattern without
 * a `/` matches at any depth.
 */
export function globToRegExp(glob: string): RegExp {
  let pattern = glob.replace(/\\/g, '/').replace(/^\.\//, '');
  const anchored = pattern.startsWith('/') || pattern.replace(/\/$/, '').includes('/');
  pattern = pattern.replace(/^\//, '').replace(/\/$/, '');
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern.charAt(i);
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        const slash = pattern[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}(?:/.*)?$`);
}

function folderProblem(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'ENOENT') return 'it does not exist';
  if (code === 'ENOTDIR') return 'it is not a folder';
  return code ?? errorMessage(error);
}

/** What a listing leaves out, for callers that have to say so. */
export interface LeftOut {
  /** A symbolic link (or a junction) that is not excluded. */
  onLink?: (rel: string) => void;
  /** A folder left out by default, see {@link DEFAULT_EXCLUDED_DIRS}. */
  onSkipped?: (dirRel: string) => void;
}

/**
 * Does this link lead to a schema that nobody reads at its own place? Looks at names only, in the folder and
 * one level below, as in `prisma/schema.prisma` and `prisma/migrations`.
 */
export function leadsToSchema(root: string, rel: string): boolean {
  const isSchema = (name: string): boolean => /\.(?:sql|prisma)$/i.test(name);
  try {
    const target = realpathSync(join(root, rel));
    const inside = relative(realpathSync(root), target);
    if (inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)) return false;
    if (!statSync(target).isDirectory()) return isSchema(target);
    return readdirSync(target, { withFileTypes: true })
      .slice(0, MAX_LOOKED_AT)
      .some(
        (e) =>
          isSchema(e.name) ||
          (e.isDirectory() &&
            readdirSync(join(target, e.name)).slice(0, MAX_LOOKED_AT).some(isSchema)),
      );
  } catch {
    // it leads nowhere on this computer, and perhaps to a schema on another
    return isSchema(rel) || /(?:^|\/)prisma$/i.test(rel);
  }
}
/** A link may lead to a whole disk. */
const MAX_LOOKED_AT = 200;

/** Recursively list files under `root` as sorted POSIX relative paths. Symlinks are not followed. */
export function listFiles(
  root: string,
  exclude: readonly string[] = [],
  /** Called with the relative path of a directory that could not be listed; it is then skipped. */
  onUnreadable?: (dirRel: string, error: unknown) => void,
  leftOut: LeftOut = {},
): string[] {
  const excluded = exclude.map(globToRegExp);
  const skipDirs = new Set(DEFAULT_EXCLUDED_DIRS);
  const isExcluded = (rel: string): boolean => excluded.some((re) => re.test(rel));
  const out: string[] = [];

  const walk = (dirAbs: string, dirRel: string): void => {
    let entries;
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true });
    } catch (error) {
      // the root must be readable; a subdirectory that is not is reported and skipped
      if (dirRel === '')
        throw new StonekeepError('IO', `Cannot read the folder ${root}: ${folderProblem(error)}`, {
          cause: error,
        });
      if (!onUnreadable) throw error;
      onUnreadable(dirRel, error);
      return;
    }
    for (const entry of entries) {
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (isExcluded(rel)) continue;
        if (skipDirs.has(entry.name)) leftOut.onSkipped?.(rel);
        else walk(join(dirAbs, entry.name), rel);
      } else if (entry.isSymbolicLink()) {
        if (!skipDirs.has(entry.name) && !isExcluded(rel)) leftOut.onLink?.(rel);
      } else if (entry.isFile() && !isExcluded(rel)) {
        out.push(rel);
      }
    }
  };
  walk(root, '');
  return out.sort(compareStrings);
}
