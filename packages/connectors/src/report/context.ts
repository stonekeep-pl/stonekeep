/**
 * Facts for the technical appendix, read from the project directory only: the git commit, the
 * versions and hashes of the data map and the policy, the version of the tool.
 *
 * Nothing runs through a shell and nothing touches the network. The result holds no file contents,
 * remote URLs, user names or absolute paths: a hash and a version say which files were meant, the
 * files themselves stay where they are.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  POLICY_FILENAME,
  VERSION,
  insideProject,
  git as runGit,
  gitFailed,
} from '@stonekeep/core';

export interface ReportContext {
  tool: { name: string; version: string };
  /** Full commit id of HEAD, or null when the directory is not in a repository or has no commit. */
  commit: string | null;
  /** True when tracked files differ from the commit or new files are not tracked, besides our reports. */
  dirty: boolean;
  /** SHA-256 of the bytes as stored (line endings are not normalised), and the declared version. */
  dataMap: { version: number; sha256: string } | null;
  policy: { version: number; sha256: string } | null;
}

/** For the `commit` field of the appendix: a working tree with changes is said so in the text. */
export function commitLabel(context: Pick<ReportContext, 'commit' | 'dirty'>): string | null {
  if (context.commit === null) return null;
  return context.dirty ? `${context.commit} (są niezatwierdzone zmiany)` : context.commit;
}

export function collectReportContext(root: string): ReportContext {
  const dir = resolve(root);
  const head = git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const commit =
    head !== null && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head.trim()) ? head.trim() : null;
  // Raw output is never kept: the list of changed paths could name a person.
  const status =
    commit === null
      ? null
      : git(dir, [
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=normal',
          // a submodule has its own config, with its own programs: its changes are its own report
          '--ignore-submodules=all',
        ]);
  return {
    tool: { name: '@stonekeep/core', version: VERSION },
    commit,
    dirty: commit !== null && (status === null || changesIn(dir, status)),
    dataMap: fileFact(dir, datamapPath(dir), (text) => {
      try {
        const v = (JSON.parse(text) as { version?: unknown }).version;
        return typeof v === 'number' ? v : null;
      } catch {
        return null;
      }
    }),
    policy: fileFact(dir, POLICY_FILENAME, (text) => {
      const m = /^version:[ \t]*(\d+)[ \t]*(?:#.*)?$/m.exec(text);
      return m?.[1] === undefined ? null : Number(m[1]);
    }),
  };
}

const REPORT_FILE =
  /^(?:raport-[a-z-]+\.(?:html|json)|manifest\.json|podpis-manifest\.\w+|szczegoly-techniczne\.\w+)$/;

/** A line of `git status` about a state file of this program, changed or new, in any folder. */
const OWN_STATE = /^(?: M|M |MM|A |AM|\?\?) (?:.*\/)?stonekeep-files\.json$/;

/** An earlier report in the project is no change of the project. A folder with anything else in it is one. */
function changesIn(dir: string, status: string): boolean {
  const top = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
  return status
    .split('\0')
    .filter((line) => line !== '')
    .some((line) => {
      // the list of files that `init` created is the program's own note: `scan` writes it beside the map
      if (OWN_STATE.test(line)) return false;
      if (top === undefined || !/^\?\? .*\/$/.test(line)) return true;
      try {
        const files = readdirSync(join(top, line.slice(3)), { withFileTypes: true });
        return !files.every((f) => f.isFile() && REPORT_FILE.test(f.name));
      } catch {
        return true;
      }
    });
}

/** A version that cannot be read gives null for the whole fact: a hash alone does not say which format. */
function fileFact(
  dir: string,
  path: string,
  versionOf: (text: string) => number | null,
): { version: number; sha256: string } | null {
  const file = insideProject([dir], path);
  if (file === undefined) return null;
  let bytes: Buffer;
  try {
    if (!statSync(file).isFile()) return null; // a pipe would be waited for
    bytes = readFileSync(file);
  } catch {
    return null;
  }
  const version = versionOf(bytes.toString('utf8'));
  if (version === null) return null;
  return { version, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** The map path from the project config when it stays inside the project, else the default. */
function datamapPath(dir: string): string {
  try {
    const path = resolve(dir, CONFIG_FILENAME);
    if (!statSync(path).isFile()) return DEFAULT_DATAMAP_FILENAME;
    const config = JSON.parse(readFileSync(path, 'utf8')) as {
      datamap?: unknown;
    };
    if (typeof config.datamap === 'string' && config.datamap !== '') return config.datamap;
  } catch {
    // no config, or not readable: the default applies
  }
  return DEFAULT_DATAMAP_FILENAME;
}

/** The one runner of the program, see `git.ts` of the core. Null on any failure. */
function git(root: string, args: readonly string[]): string | null {
  const result = runGit(root, args);
  return gitFailed(result) ? null : result.toString('utf8');
}
