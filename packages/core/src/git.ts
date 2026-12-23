/**
 * Every git command of the program runs here. A project can come with its .git, as an archive or a copied
 * folder, and its own config could make git start a program (a filter, a monitor of the file system, a
 * converter for diffs), work on another folder or read another repository. So the program finds the
 * repository itself, accepts a `.git` file only where the other side points back, neutralises every key of
 * the repository's own config that can start a program, and lets git touch a copy of the index only.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { StonekeepError } from './errors.js';

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;

/** Variables that a git hook sets. They would point git at another repository or directory. */
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_PREFIX',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXTERNAL_DIFF',
  'GIT_PAGER',
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_ASKPASS',
];

export interface GitFailure {
  stderr: string;
}

export function failed(result: Buffer | GitFailure): result is GitFailure {
  return !Buffer.isBuffer(result);
}

/** The commands of Git LFS as `git lfs install --local` writes them: the same as in the global config. */
const LFS = new Map([
  ['filter.lfs.clean', 'git-lfs clean -- %f'],
  ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
  ['filter.lfs.process', 'git-lfs filter-process'],
]);

/** Keys whose value git starts as a program, whatever the repository says. */
const ALWAYS = [
  'core.fsmonitor=false',
  'core.pager=cat',
  'diff.external=',
  'core.sshCommand=false',
  'gpg.program=false',
  'gpg.ssh.program=false',
  'gpg.x509.program=false',
  'core.alternateRefsCommand=',
  'core.askPass=',
  'core.untrackedCache=false',
  'protocol.allow=never',
  'log.showSignature=false',
];

/**
 * `-c` arguments for the repository at `gitDir`. Named drivers of filters and diffs are defined by the keys
 * of the repository and its included files: each of them is emptied, which git reads as "no program".
 */
export function gitConfigOverrides(gitDir: string): string[] {
  const listed = run(['--git-dir', gitDir, 'config', '--list', '--show-scope', '-z'], {});
  const own = failed(listed)
    ? []
    : listed
        .toString('utf8')
        .split('\0')
        .reduce<[scope: string, key: string, value: string][]>((all, item, i, parts) => {
          if (i % 2 === 1) {
            const [key = '', ...value] = item.split('\n');
            all.push([parts[i - 1] ?? '', key.toLowerCase(), value.join('\n')]);
          }
          return all;
        }, [])
        .filter(([scope]) => scope === 'local' || scope === 'worktree');
  const out = [...ALWAYS, `core.hooksPath=${join(tmpdir(), 'stonekeep-bez-hakow')}`];
  const drivers = (kind: string) =>
    new Set(
      own.flatMap(([, key]) => {
        const name = new RegExp(`^${kind}\\.(.+)\\.[^.]+$`).exec(key)?.[1];
        return name === undefined ? [] : [name];
      }),
    );
  for (const name of drivers('filter')) {
    const keys = ['clean', 'smudge', 'process'].map((k) => `filter.${name}.${k}`);
    // the commands of Git LFS stay, and only when the repository says nothing else
    if (keys.every((k) => own.every(([, key, value]) => key !== k || LFS.get(k) === value)))
      continue;
    out.push(...keys.map((k) => `${k}=`), `filter.${name}.required=false`);
  }
  for (const name of drivers('diff'))
    out.push(`diff.${name}.textconv=`, `diff.${name}.command=`, `diff.${name}.cachetextconv=false`);
  return out.flatMap((setting) => ['-c', setting]);
}

interface Repository {
  /** The top of the working tree. */
  top: string;
  gitDir: string;
}

/** The folder of a `.git` file, when the repository it names says that this folder is one of its trees. */
function linkedGitDir(dotGit: string, folder: string): string | undefined {
  const written = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, 'utf8'))?.[1];
  if (written === undefined) return undefined;
  const gitDir = resolve(folder, written);
  const real = (path: string): string | undefined => {
    try {
      return realpathSync(path);
    } catch {
      return undefined;
    }
  };
  // a linked work tree: `git worktree add` keeps the way back in `gitdir`
  const back = join(gitDir, 'gitdir');
  if (existsSync(back)) {
    const named = readFileSync(back, 'utf8').trim();
    if (real(resolve(gitDir, named)) === real(dotGit)) return gitDir;
  }
  // a submodule: its repository lies in the one above and names this folder as its work tree
  const config = join(gitDir, 'config');
  if (existsSync(config)) {
    const tree = /^\s*worktree\s*=\s*(.+?)\s*$/m.exec(readFileSync(config, 'utf8'))?.[1];
    if (tree !== undefined && real(resolve(gitDir, tree)) === real(folder)) return gitDir;
  }
  return undefined;
}

/** The repository of a folder, found without asking git; undefined outside of any. */
function repositoryOf(root: string): Repository | undefined {
  for (let folder = resolve(root); ; folder = dirname(folder)) {
    const dotGit = join(folder, '.git');
    const found = lstatSync(dotGit, { throwIfNoEntry: false });
    if (found?.isDirectory()) return { top: folder, gitDir: dotGit };
    if (found?.isFile()) {
      const gitDir = linkedGitDir(dotGit, folder);
      if (gitDir === undefined)
        throw new StonekeepError(
          'SAFETY',
          `Plik ${dotGit} wskazuje repozytorium, które nie uznaje tego folderu za swój: ani za drzewo robocze, ani za moduł. Niczego z niego nie odczytano. Porównaj z kopią projektu z własnym folderem .git.`,
        );
      return { top: folder, gitDir };
    }
    if (found?.isSymbolicLink())
      throw new StonekeepError(
        'SAFETY',
        `${dotGit} jest dowiązaniem do innego miejsca. Niczego z niego nie odczytano. Porównaj z kopią projektu z własnym folderem .git.`,
      );
    if (dirname(folder) === folder) return undefined;
  }
}

/** The copy of the index for git to read and to refresh, one for each repository of a run. */
let copies: string | undefined;
const copied = new Map<string, string>();
function indexCopy(gitDir: string): string | undefined {
  const index = join(gitDir, 'index');
  if (!existsSync(index)) return undefined;
  const known = copied.get(gitDir);
  if (known !== undefined) return known;
  if (copies === undefined) {
    const made = mkdtempSync(join(tmpdir(), 'stonekeep-indeks-'));
    copies = made;
    process.once('exit', () => rmSync(made, { recursive: true, force: true }));
  }
  const copy = join(copies, `${copied.size}`);
  copyFileSync(index, copy);
  copied.set(gitDir, copy);
  return copy;
}

const settled = new Map<string, { args: string[]; env: Record<string, string> }>();

/** Run git without a shell. Returns the failure, because each step explains it differently. */
export function git(root: string, args: readonly string[], input?: string): Buffer | GitFailure {
  const place = repositoryOf(root);
  let own = place && settled.get(place.gitDir);
  if (place && !own) {
    const index = indexCopy(place.gitDir);
    own = {
      args: [
        ...gitConfigOverrides(place.gitDir),
        '--git-dir',
        place.gitDir,
        '--work-tree',
        place.top,
      ],
      env: index === undefined ? {} : { GIT_INDEX_FILE: index },
    };
    settled.set(place.gitDir, own);
  }
  return run([...(own?.args ?? []), '-C', root, '--no-pager', ...args], own?.env ?? {}, input);
}

function run(
  args: readonly string[],
  extra: Record<string, string>,
  input?: string,
): Buffer | GitFailure {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...Object.fromEntries(REPOSITORY_VARIABLES.map((name) => [name, undefined])),
    LC_ALL: 'C',
    LANGUAGE: 'C',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    // A partial clone downloads missing files by itself. Nothing here uses the network.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
    ...extra,
  };
  try {
    return execFileSync('git', [...args], {
      // Windows looks for the program in the working directory first, and a repository under
      // review could contain its own `git.exe`.
      cwd: dirname(process.execPath),
      env,
      maxBuffer: MAX_OUTPUT_BYTES,
      ...(input !== undefined && { input }),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: Buffer | null };
    if (e.code === 'ENOENT') {
      throw new StonekeepError('IO', 'git was not found. Install git or compare with a directory.');
    }
    if (e.code !== undefined) {
      throw new StonekeepError('IO', `Cannot run git: ${e.code}`);
    }
    return { stderr: e.stderr?.toString('utf8').trim() ?? '' };
  }
}
