/**
 * Facts for the technical appendix, read from the project directory only: the git commit, the
 * versions and hashes of the data map and the policy, the version of the tool.
 *
 * Nothing runs through a shell and nothing touches the network. The result holds no file contents,
 * remote URLs, user names or absolute paths: a hash and a version say which files were meant, the
 * files themselves stay where they are.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  CONFIG_FILENAME,
  DEFAULT_DATAMAP_FILENAME,
  POLICY_FILENAME,
  VERSION,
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
      : git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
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

/** An earlier report in the project is no change of the project. A folder with anything else in it is one. */
function changesIn(dir: string, status: string): boolean {
  const top = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
  return status
    .split('\0')
    .filter((line) => line !== '')
    .some((line) => {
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
  const file = resolve(dir, path);
  if (isOutside(relative(dir, file))) return null;
  let bytes: Buffer;
  try {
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
    const config = JSON.parse(readFileSync(resolve(dir, CONFIG_FILENAME), 'utf8')) as {
      datamap?: unknown;
    };
    if (typeof config.datamap === 'string' && config.datamap !== '') return config.datamap;
  } catch {
    // no config, or not readable: the default applies
  }
  return DEFAULT_DATAMAP_FILENAME;
}

function isOutside(rel: string): boolean {
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
}

/** Variables that a git hook sets. They would point git at another repository. */
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
];

/** Same hardening as the review base: no shell, no prompt, no lazy fetch, no locks. Null on any failure. */
function git(root: string, args: readonly string[]): string | null {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...Object.fromEntries(REPOSITORY_VARIABLES.map((name) => [name, undefined])),
    LC_ALL: 'C',
    LANGUAGE: 'C',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
  };
  try {
    return execFileSync('git', ['-C', root, '--no-pager', ...args], {
      // Windows looks in the working directory first, and the project could carry its own git.exe.
      cwd: dirname(process.execPath),
      env,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).toString('utf8');
  } catch {
    return null;
  }
}
