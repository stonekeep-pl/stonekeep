/**
 * Every git command of the program runs here. A project can come with its .git, as an archive or a copied
 * folder, and its config could make git start a program (a filter, a monitor of the file system, a converter
 * for diffs, an extension of Git LFS), work on another folder or read another repository.
 *
 * So git never sees the config of the repository. Each run gets a git folder of its own in a temporary
 * folder: HEAD, the refs and a copy of the index of the repository, its objects where they are, and a
 * config written here. Of the repository's config only the few keys that git needs to read the repository
 * the same way are taken over, each with a value checked here; the config of the person (global and system)
 * gives the same keys and nothing else. No name of a driver, no command and no included file of anybody
 * reaches git, so no list of forbidden keys has to be complete.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { StonekeepError } from './errors.js';
import { answerFromPast, readPastObjects, type PastObjects } from './past-objects.js';
import { makeTemporary, removeTemporary, sweepTemporary } from './temp-folders.js';

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
/** Files of refs copied for one run; more is no repository that a person keeps by hand. */
const MAX_REF_FILES = 200_000;

/**
 * The environment of git: none of the person's GIT_ variables, which could point git at another folder,
 * config, graft file or trace file, except where git itself is installed. Then ours.
 */
function environment(own: Record<string, string> | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env))
    if (!/^GIT_/i.test(name) || name.toUpperCase() === 'GIT_EXEC_PATH') env[name] = value;
  return {
    ...env,
    LC_ALL: 'C',
    LANGUAGE: 'C',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    // A partial clone downloads missing files by itself. Nothing here uses the network.
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'none',
    // replacements change what a commit holds, even one named by its id
    GIT_NO_REPLACE_OBJECTS: '1',
    ...own,
  };
}

export interface GitFailure {
  stderr: string;
}

export function failed(result: Buffer | GitFailure): result is GitFailure {
  return !Buffer.isBuffer(result);
}

/** The failure of a step that gives something else than the output of git. */
const broken = (result: unknown): result is GitFailure =>
  typeof result === 'object' && result !== null && 'stderr' in result && !Buffer.isBuffer(result);

/**
 * Given on the command line as well. With the config of the run they say nothing new; they hold where an
 * older git does not know GIT_CONFIG_GLOBAL (2.32) and reads the config of the person.
 */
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
  'filter.lfs.clean=',
  'filter.lfs.smudge=',
  'filter.lfs.process=',
  'filter.lfs.required=false',
  // a submodule has a config of its own, which none of this replaces: git never goes into one
  'submodule.recurse=false',
  'diff.ignoreSubmodules=all',
  'status.submoduleSummary=false',
];

const BOOLEAN = /^(?:true|false|yes|no|on|off|1|0|)$/i;
/** Keys that change how git reads the files of this repository, and the values they can have. */
const TAKEN = new Map<string, RegExp>([
  ['core.autocrlf', /^(?:true|false|yes|no|on|off|1|0|input|)$/i],
  ['core.eol', /^(?:lf|crlf|native)$/i],
  ['core.ignorecase', BOOLEAN],
  ['core.filemode', BOOLEAN],
  ['core.symlinks', BOOLEAN],
  ['core.precomposeunicode', BOOLEAN],
  ['core.longpaths', BOOLEAN],
  ['core.sparsecheckout', BOOLEAN],
  ['core.sparsecheckoutcone', BOOLEAN],
  ['index.sparse', BOOLEAN],
]);
/** Only the repository says how it is stored. An extension git does not know makes it refuse to read. */
const EXTENSION = /^extensions\.[a-z0-9]{1,40}$/;
const EXTENSION_VALUE = /^[A-Za-z0-9._-]{1,64}$/;

type Entry = [key: string, value: string];

interface Repository {
  /** The top of the working tree. */
  top: string;
  /** The git folder of this working tree: HEAD and the index. */
  gitDir: string;
  /** The git folder with the config, the refs and the objects; the same one, except in a linked work tree. */
  common: string;
}

/** A plain file, not a link, a pipe or a device: reading a pipe would wait forever. */
function plainFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}
const real = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};
const refused = (text: string): StonekeepError => new StonekeepError('SAFETY', text);
const OWN_COPY = 'Porównaj z kopią projektu z własnym folderem .git.';

/** The share of a path to another computer or a device (`//server/share`, `\\?\UNC\`, `\\.\`); undefined for a local one. */
function shareOf(path: string): string | undefined {
  const named = path.trim().replace(/\//g, '\\');
  if (!named.startsWith('\\\\')) return undefined;
  const parts = named.slice(2).split('\\');
  // `\\?\UNC\server\share` is `\\server\share`
  const at = (parts[0] === '?' || parts[0] === '.') && parts[1]?.toUpperCase() === 'UNC' ? 2 : 0;
  return `${parts[at] ?? ''}\\${parts[at + 1] ?? ''}`.toLowerCase();
}

/**
 * A path that a file of the repository names, resolved from `base`. One that leads to another computer is
 * refused before anything looks at it: on Windows looking signs in there with the account of the person.
 * Only a project that lies on that share itself may name it.
 */
function followed(base: string, written: string, project: string, file: string): string {
  const path = resolve(base, written);
  const far = shareOf(written) ?? shareOf(path);
  if (far !== undefined && far !== shareOf(resolve(project)))
    throw refused(
      `${file} wskazuje miejsce na innym komputerze albo urządzenie. Niczego tam nie otwarto. ${OWN_COPY}`,
    );
  return path;
}

/** The common folder of a linked work tree, when it really holds this tree among its own. */
function commonOf(gitDir: string, dotGit: string, project: string): string {
  const file = join(gitDir, 'commondir');
  if (!existsSync(file)) return gitDir;
  if (!plainFile(file))
    throw refused(`${file} nie jest zwykłym plikiem. Niczego nie odczytano. ${OWN_COPY}`);
  const common = followed(gitDir, readFileSync(file, 'utf8').trim(), project, file);
  if (real(dirname(gitDir)) !== real(join(common, 'worktrees')))
    throw refused(
      `Repozytorium wskazane przez ${dotGit} przenosi odczyt do innego repozytorium. Niczego z niego nie odczytano. ${OWN_COPY}`,
    );
  return common;
}

/** The folder of a `.git` file, when the repository it names says that this folder is one of its trees. */
function linkedGitDir(dotGit: string, folder: string): string | undefined {
  if (!plainFile(dotGit)) return undefined;
  const written = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, 'utf8'))?.[1];
  if (written === undefined) return undefined;
  const gitDir = followed(folder, written, folder, dotGit);
  // a linked work tree: `git worktree add` keeps the way back in `gitdir`
  const back = join(gitDir, 'gitdir');
  if (plainFile(back)) {
    const named = followed(gitDir, readFileSync(back, 'utf8').trim(), folder, back);
    if (real(named) === real(dotGit)) return gitDir;
  }
  // a submodule: its repository lies in the one above and names this folder as its work tree
  const config = join(gitDir, 'config');
  if (plainFile(config)) {
    const tree = /^\s*worktree\s*=\s*(.+?)\s*$/m.exec(readFileSync(config, 'utf8'))?.[1];
    if (tree !== undefined && real(followed(gitDir, tree, folder, config)) === real(folder))
      return gitDir;
  }
  return undefined;
}

/** Folders of ours that hold the files of an earlier commit, see `openPastTree`. No `.git` lies in them. */
const pastTrees = new Map<string, Repository>();

/**
 * The repository of a folder, found without asking git: only a `.git` folder or file counts, never a folder
 * laid out as a repository by itself. Undefined outside of any.
 */
function repositoryOf(root: string): Repository | undefined {
  for (let folder = resolve(root); ; folder = dirname(folder)) {
    const past = pastTrees.get(folder);
    if (past !== undefined) return past;
    const dotGit = join(folder, '.git');
    const found = lstatSync(dotGit, { throwIfNoEntry: false });
    if (found?.isDirectory()) {
      // a `.git` folder of its own is the common folder; one that says otherwise reads somebody else's
      if (existsSync(join(dotGit, 'commondir')))
        throw refused(
          `${dotGit} przenosi odczyt do innego repozytorium (plik commondir). Niczego z niego nie odczytano. ${OWN_COPY}`,
        );
      return { top: folder, gitDir: dotGit, common: dotGit };
    }
    if (found?.isFile()) {
      const gitDir = linkedGitDir(dotGit, folder);
      if (gitDir === undefined)
        throw refused(
          `Plik ${dotGit} wskazuje repozytorium, które nie uznaje tego folderu za swój: ani za drzewo robocze, ani za moduł. Niczego z niego nie odczytano. ${OWN_COPY}`,
        );
      return { top: folder, gitDir, common: commonOf(gitDir, dotGit, folder) };
    }
    if (found !== undefined)
      throw refused(
        `${dotGit} nie jest ani folderem, ani zwykłym plikiem (na przykład dowiązaniem do innego miejsca). Niczego z niego nie odczytano. ${OWN_COPY}`,
      );
    if (dirname(folder) === folder) return undefined;
  }
}

/** Entries of one config file as git reads it; `--no-includes`, so no other file is opened. */
function entriesOf(args: readonly string[], empty: string): Entry[] | GitFailure {
  // from an empty folder, with a ceiling above it: git finds no repository to read on the way
  const listed = run(['config', ...args, '--list', '-z'], {
    cwd: empty,
    env: { GIT_CEILING_DIRECTORIES: dirname(empty) },
  });
  if (failed(listed)) return listed;
  return listed
    .toString('utf8')
    .split('\0')
    .filter((item) => item !== '')
    .map((item): Entry => {
      const [key = '', ...value] = item.split('\n');
      // a key without `=` is a boolean that is true
      return [key.toLowerCase(), value.length === 0 ? 'true' : value.join('\n')];
    });
}

/**
 * The config of the run. From the person's system and global config and from the repository only the keys
 * of TAKEN, from the repository also its format and extensions, each with a value that is checked here.
 */
function configOf(repo: Repository, empty: string): string | GitFailure {
  const local = join(repo.common, 'config');
  if (!plainFile(local)) return { stderr: `${local} is not a regular file` };
  const theirs = entriesOf(['--file', local, '--no-includes'], empty);
  if (broken(theirs)) return theirs;
  const worktreeConfig = theirs.some(
    ([key, value]) => key === 'extensions.worktreeconfig' && /^(?:true|yes|on|1)$/i.test(value),
  );
  const perTree = join(repo.gitDir, 'config.worktree');
  let tree: Entry[] = [];
  if (worktreeConfig && repo.gitDir !== repo.common && existsSync(perTree)) {
    if (!plainFile(perTree)) return { stderr: `${perTree} is not a regular file` };
    const read = entriesOf(['--file', perTree, '--no-includes'], empty);
    if (broken(read)) return read;
    tree = read;
  }
  // the person's own config, includes and all; a missing file is no failure
  const person = (['--system', '--global'] as const).flatMap((scope) => {
    const read = entriesOf([scope, '--includes'], empty);
    return broken(read) ? [] : read;
  });
  const version =
    theirs.filter(([key]) => key === 'core.repositoryformatversion').at(-1)?.[1] ?? '0';
  if (!/^[01]$/.test(version))
    return {
      stderr: `unsupported repository format version ${JSON.stringify(version.slice(0, 20))}`,
    };
  const settings = new Map<string, string>();
  for (const [key, value] of [...person, ...theirs, ...tree]) {
    const allowed = TAKEN.get(key);
    if (allowed?.test(value)) settings.set(key, value === '' ? 'true' : value);
  }
  const extensions = new Map<string, string>();
  for (const [key, value] of theirs) {
    if (!EXTENSION.test(key)) continue;
    // an extension with a value that cannot be written here is one that git would read differently
    if (!EXTENSION_VALUE.test(value))
      return { stderr: `the repository has an extension that cannot be read: ${key}` };
    extensions.set(key.slice('extensions.'.length), value);
  }
  const core = [...settings].filter(([key]) => key.startsWith('core.'));
  const index = [...settings].filter(([key]) => key.startsWith('index.'));
  const section = (name: string, keys: [string, string][]) =>
    keys.length === 0 ? '' : `[${name}]\n${keys.map(([k, v]) => `\t${k} = ${v}\n`).join('')}`;
  return (
    `[core]\n\trepositoryformatversion = ${version}\n\tbare = false\n` +
    core.map(([key, value]) => `\t${key.slice('core.'.length)} = ${value}\n`).join('') +
    section(
      'index',
      index.map(([key, value]) => [key.slice('index.'.length), value]),
    ) +
    section('extensions', [...extensions])
  );
}

const REPACK =
  'Niczego nie odczytano. Uruchom w projekcie „git repack -a -d”, a potem usuń plik .git/objects/info/alternates; albo porównaj w kopii z „git clone --no-local”.';

/**
 * Every entry of the folder of objects is a plain folder or file: a link inside it (`pack`, `info`, a
 * two-letter folder, one pack or one object; an archive carries links, Windows has junctions) would read
 * another repository as well as the folder itself. Looking costs one listing per folder: no file is opened.
 */
function plainTree(objects: string): void {
  const walk = (folder: string, depth: number): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory() && depth < 3) walk(path, depth + 1);
      else if (!entry.isFile())
        throw refused(
          `${path} w folderze obiektów repozytorium jest dowiązaniem albo nie jest zwykłym plikiem ani folderem. Niczego nie odczytano. Porównaj w kopii projektu z „git clone --no-local”.`,
        );
    }
  };
  walk(objects, 0);
}

/**
 * The objects of the repository, and only those. `objects/info/alternates` lets git read the objects of
 * another repository, so a version of this project could show a table that only the other one has. Each
 * line is checked by its name first (a share is never touched) and refused when it leads out of this `.git`;
 * so is a folder of objects that is a link to another place.
 */
function checkObjects(repo: Repository): void {
  const objects = join(repo.common, 'objects');
  const own = real(repo.common);
  const inside = (path: string): boolean => {
    const found = real(path);
    return own !== undefined && found !== undefined && (found + sep).startsWith(own + sep);
  };
  if (lstatSync(objects).isSymbolicLink() || real(objects) !== join(own ?? '', 'objects'))
    throw refused(
      `Folder ${objects} prowadzi do innego miejsca. Niczego nie odczytano. Porównaj w kopii projektu z „git clone --no-local”.`,
    );
  plainTree(objects);
  const seen = new Set<string>();
  const check = (folder: string, depth: number): void => {
    if (depth > 5 || seen.has(folder)) return;
    seen.add(folder);
    const http = join(folder, 'info', 'http-alternates');
    if (lstatSync(http, { throwIfNoEntry: false }) !== undefined)
      throw refused(`Repozytorium czyta obiekty z innego miejsca (${http}). ${REPACK}`);
    const file = join(folder, 'info', 'alternates');
    if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return;
    if (!plainFile(file))
      throw refused(`${file} nie jest zwykłym plikiem. Niczego nie odczytano. ${OWN_COPY}`);
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (line.trim() === '' || line.startsWith('#')) continue;
      let written = line.trim();
      if (written.startsWith('"'))
        try {
          written = JSON.parse(written) as string;
        } catch {
          // C quoting that JSON does not read: the path as written, which only adds to what is refused
        }
      const other = followed(folder, written, repo.top, file);
      if (statSync(other, { throwIfNoEntry: false }) === undefined) continue; // git passes over it
      if (!inside(other))
        throw refused(`Repozytorium czyta obiekty z innego repozytorium (${file}). ${REPACK}`);
      if (!statSync(other).isDirectory())
        throw refused(
          `${file} wskazuje coś, co nie jest folderem (na przykład potok albo urządzenie). Niczego nie odczytano. ${OWN_COPY}`,
        );
      check(other, depth + 1);
    }
  };
  check(objects, 0);
}

/** Copies the plain files of a folder; links, pipes and devices stay behind. Returns how many it copied. */
function copyPlain(
  from: string,
  to: string,
  budget: number,
  leave: readonly string[] = [],
): number {
  let copied = 0;
  const walk = (source: string, target: string): void => {
    mkdirSync(target, { recursive: true });
    for (const entry of readdirSync(source, { withFileTypes: true })) {
      const path = join(source, entry.name);
      if (source === from && leave.includes(entry.name)) continue;
      if (entry.isDirectory()) walk(path, join(target, entry.name));
      else if (entry.isFile()) {
        if (++copied > budget) throw new RangeError('too many');
        copyFileSync(path, join(target, entry.name));
      }
    }
  };
  if (lstatSync(from, { throwIfNoEntry: false })?.isDirectory()) walk(from, to);
  return copied;
}

interface Prepared {
  args: string[];
  env: Record<string, string>;
  folder: string;
  /** Answers about refs and commits; in a run they cannot change, so each question is asked once. */
  answers?: Map<string, Buffer | GitFailure>;
  /**
   * For a working tree of the program itself (`openPastTree`): nobody else writes there, so between two
   * commits every question has one answer, and the objects read ahead answer most of them.
   */
  past?: { head: string; objects?: PastObjects | undefined; quick: boolean };
}

/** The git folders of the working trees of `openPastTree`, each kept until its tree is closed. */
const pastRuns = new Map<string, Prepared>();

/** Questions whose answer depends only on the refs and objects of the run, not on the working tree. */
const SETTLED = new Set(['rev-parse', 'merge-base', 'ls-tree']);

/** The git folder of one run: what git needs to read the repository, and the config of the run. */
function prepare(repo: Repository): Prepared | GitFailure {
  const head = join(repo.gitDir, 'HEAD');
  const index = join(repo.gitDir, 'index');
  const objects = join(repo.common, 'objects');
  for (const [path, needed] of [
    [head, true],
    [index, false],
  ] as const) {
    if (!existsSync(path) && !needed) continue;
    if (!plainFile(path)) return { stderr: `${path} is not a regular file` };
  }
  if (!statSync(objects, { throwIfNoEntry: false })?.isDirectory())
    return { stderr: `not a git repository: ${objects} is not a folder` };
  checkObjects(repo);
  const folder = makeTemporary('stonekeep-git-');
  try {
    const config = configOf(repo, folder);
    if (broken(config)) {
      removeTemporary(folder);
      return config;
    }
    writeFileSync(join(folder, 'config'), config);
    writeFileSync(join(folder, 'pusty-config'), '');
    mkdirSync(join(folder, 'objects'));
    // the index is copied, so that git can refresh it without touching the repository
    // a split index keeps most of itself in `sharedindex.<id>` beside it
    const shared = readdirSync(repo.gitDir).filter((name) =>
      /^sharedindex\.[0-9a-f]{40,64}$/.test(name),
    );
    for (const name of ['HEAD', 'index', 'FETCH_HEAD', 'ORIG_HEAD', 'MERGE_HEAD', ...shared])
      if (plainFile(join(repo.gitDir, name)))
        copyFileSync(join(repo.gitDir, name), join(folder, name));
    // git reads a file again when the index is not younger than the file. Outside of Windows a copy gets
    // the time of now: a change of the same size in the second of the last commit would pass unseen
    if (existsSync(index)) {
      const written = Math.floor(statSync(index).mtimeMs / 1000);
      utimesSync(join(folder, 'index'), written, written);
    }
    for (const name of ['packed-refs', 'shallow'])
      if (plainFile(join(repo.common, name)))
        copyFileSync(join(repo.common, name), join(folder, name));
    let budget = MAX_REF_FILES;
    // replacements and grafts change what a commit holds: they stay behind
    const leave = { refs: ['replace'], reftable: [], info: ['grafts'] };
    for (const name of ['refs', 'reftable', 'info'] as const) {
      budget -= copyPlain(join(repo.common, name), join(folder, name), budget, leave[name]);
    }
    // a linked work tree keeps its own sparse checkout
    if (repo.gitDir !== repo.common)
      copyPlain(join(repo.gitDir, 'info'), join(folder, 'info'), budget, leave.info);
    mkdirSync(join(folder, 'refs'), { recursive: true });
  } catch (error) {
    removeTemporary(folder);
    if (error instanceof RangeError)
      return { stderr: `the repository has more than ${MAX_REF_FILES} files of refs` };
    throw error;
  }
  return {
    folder,
    args: [
      ...ALWAYS.flatMap((setting) => ['-c', setting]),
      '-c',
      `core.hooksPath=${join(folder, 'bez-hakow')}`,
      // An explicit git folder also turns off git's own check for a repository of another user
      // (safe.directory). That is meant: the check guards against the config of such a repository, and
      // git never reads it here.
      '--git-dir',
      folder,
      '--work-tree',
      repo.top,
    ],
    env: {
      GIT_OBJECT_DIRECTORY: objects,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: join(folder, 'pusty-config'),
      // a git older than 2.32 reads $HOME/.gitconfig whatever GIT_CONFIG_GLOBAL says, and HOME can lie in
      // the project: the person's few keys were read before, here it finds nothing
      HOME: folder,
      XDG_CONFIG_HOME: folder,
    },
  };
}

/**
 * The folders of the open run, one for each repository; outside of a run each command gets its own. Kept
 * on the global object, so that two copies of this module (one loaded through each entry of the package)
 * see the same run.
 */
const held = ((globalThis as Record<symbol, unknown>)[Symbol.for('stonekeep.git.run')] ??= {}) as {
  current?: Map<string, Prepared> | undefined;
};
const removeAll = (run: Map<string, Prepared>): void => {
  for (const p of run.values()) removeTemporary(p.folder);
  run.clear();
};

/**
 * Opens a run: until the returned function is called, the commands read the repository as it was at the
 * first of them, and copy it once. A command line opens one for each command; a server for each request.
 */
export function openGitRun(): () => void {
  sweepTemporary();
  const previous = held.current;
  const run = new Map<string, Prepared>();
  held.current = run;
  return () => {
    removeAll(run);
    held.current = previous;
  };
}

/**
 * The folder of the project from the top of its repository, with `/` ('' at the top), as GitHub and SARIF
 * name files; undefined outside of a repository or when its `.git` is refused. Runs no git.
 */
export function pathInRepository(root: string): string | undefined {
  let place: Repository | undefined;
  try {
    place = repositoryOf(root);
  } catch {
    return undefined;
  }
  if (place === undefined) return undefined;
  const top = real(place.top) ?? resolve(place.top);
  const parts: string[] = [];
  for (let folder = real(root) ?? resolve(root); folder !== top; folder = dirname(folder)) {
    if (dirname(folder) === folder) return undefined;
    parts.unshift(basename(folder));
  }
  return parts.join('/');
}

/** How long one git command may take; then it is stopped, for example at a pipe inside the repository. */
export const GIT_LIMIT_MS = 10 * 60 * 1000;

/** Run git without a shell. Returns the failure, because each step explains it differently. */
export function git(
  root: string,
  args: readonly string[],
  input?: string,
  limitMs = GIT_LIMIT_MS,
): Buffer | GitFailure {
  root = resolve(root);
  const place = repositoryOf(root);
  // where no `.git` is found, git is not asked: it would look for a repository by itself
  if (place === undefined)
    return { stderr: 'fatal: not a git repository (or any of the parent directories): .git' };
  const key = `${place.gitDir}\0${place.top}`;
  let own = pastRuns.get(key) ?? held.current?.get(key);
  const once = own === undefined && held.current === undefined;
  if (own === undefined) {
    const made = prepare(place);
    if (broken(made)) return made;
    own = made;
    if (held.current) held.current.set(key, { ...own, answers: new Map() });
    own = held.current?.get(key) ?? own;
  }
  const past = own.past?.quick === true ? own.past : undefined;
  if (past?.objects !== undefined) {
    const answer = answerFromPast(past.objects, past.head, args, input);
    if (answer !== undefined) return answer;
  }
  // a fresh tree of one commit holds no file that git does not know
  if (past !== undefined && input === undefined && args[0] === 'ls-files' && args[1] === '--others')
    return Buffer.alloc(0);
  const question =
    own.answers && input === undefined && (past !== undefined || SETTLED.has(args[0] ?? ''))
      ? `${root}\0${args.join('\0')}`
      : undefined;
  const known = question === undefined ? undefined : own.answers?.get(question);
  if (known !== undefined) return known;
  try {
    const answer = run([...own.args, '-C', root, '--no-pager', ...args], {
      env: own.env,
      input,
      cwd: own.folder,
      limitMs,
    });
    if (question !== undefined) own.answers?.set(question, answer);
    return answer;
  } finally {
    if (once) removeTemporary(own.folder);
  }
}

interface RunOptions {
  env?: Record<string, string>;
  input?: string | undefined;
  /**
   * Where git starts. Windows looks for the program in the working directory first, so it is a folder of
   * the program, never one of a project, which could hold its own `git.exe`.
   */
  cwd: string;
  limitMs?: number;
}

/** The sentence for a command that was stopped. */
function tooLong(limitMs: number): string {
  const time =
    limitMs >= 60_000 ? `${Math.round(limitMs / 60_000)} min` : `${Math.round(limitMs / 1000)} s`;
  return `git nie skończył w ciągu ${time} i został zatrzymany. Sprawdź, czy w folderze .git nie ma potoku albo pliku urządzenia, i uruchom polecenie jeszcze raz.`;
}

let starts = 0;
/** How many times this process started git: a command that asks it anew for each question is slow. */
export const gitStarts = (): number => starts;

function run(args: readonly string[], options: RunOptions): Buffer | GitFailure {
  starts++;
  const { input, limitMs = GIT_LIMIT_MS } = options;
  const env = environment(options.env);
  try {
    return execFileSync('git', [...args], {
      cwd: options.cwd,
      env,
      timeout: limitMs,
      killSignal: 'SIGKILL',
      maxBuffer: MAX_OUTPUT_BYTES,
      ...(input !== undefined && { input }),
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stderr?: Buffer | null };
    if (e.code === 'ETIMEDOUT') return { stderr: tooLong(limitMs) };
    // git starts in its own temporary folder: when that is gone, git is not the one missing
    if (e.code === 'ENOENT' && !existsSync(options.cwd))
      throw new StonekeepError(
        'IO',
        `Folder tymczasowy ${options.cwd} zniknął w trakcie pracy (usunął go inny proces albo porządki systemu). Niczego nie porównano. Uruchom polecenie jeszcze raz.`,
      );
    if (e.code === 'ENOENT') {
      throw new StonekeepError('IO', 'git was not found. Install git or compare with a directory.');
    }
    if (e.code !== undefined) {
      throw new StonekeepError('IO', `Cannot run git: ${e.code}`);
    }
    return { stderr: e.stderr?.toString('utf8').trim() ?? '' };
  }
}

/** The files of earlier commits of a repository, one commit at a time, in a folder of the program. */
export interface PastTree {
  /** The top of the working tree with the files. The repository itself is never written to. */
  top: string;
  /** Puts the files of this commit there, in place of those of the commit before. */
  show(commit: string, limitMs?: number): GitFailure | undefined;
  /**
   * Reads these commits ahead, in a few starts of git for all of them, so that questions about them are
   * answered from memory. Best effort: false when they were not read, and then git is asked as before.
   */
  readAhead(commits: readonly string[]): boolean;
  close(): void;
}

/**
 * A working tree of our own for commands that read a project as it was at an earlier commit and need git
 * to answer there too (what changed since the parent, the rules of the base). The folder and a git folder
 * with HEAD and an index are temporary; the objects, the refs and the config are those of the repository,
 * read once when the tree is opened and never written. Moving to the next commit rewrites only the
 * changed files.
 *
 * `plain` asks git every question anew, as a command in a real working tree does: for the test that the
 * answers from memory are the same.
 */
export function openPastTree(
  root: string,
  options: { plain?: boolean } = {},
): PastTree | GitFailure {
  const place = repositoryOf(resolve(root));
  if (place === undefined)
    return { stderr: 'fatal: not a git repository (or any of the parent directories): .git' };
  const top = resolve(makeTemporary('stonekeep-base-'));
  const stand = makeTemporary('stonekeep-git-');
  const repo: Repository = { top, gitDir: stand, common: place.common };
  const key = `${repo.gitDir}\0${repo.top}`;
  writeFileSync(join(stand, 'HEAD'), `${'0'.repeat(40)}\n`);
  pastTrees.set(top, repo);
  let made: Prepared | undefined;
  const ready = (): Prepared | GitFailure => {
    if (made !== undefined) return made;
    const fresh = prepare(repo);
    if (broken(fresh)) return fresh;
    made = { ...fresh, answers: new Map(), past: { head: '', quick: options.plain !== true } };
    pastRuns.set(key, made);
    return made;
  };
  return {
    top,
    show(commit, limitMs = GIT_LIMIT_MS) {
      if (!/^[0-9a-f]{40,64}$/.test(commit)) return { stderr: 'not a full commit id' };
      const own = ready();
      if (broken(own)) return own;
      // the answers were those of the commit before; where the tree stands does not change
      for (const question of own.answers?.keys() ?? [])
        if (!question.endsWith('\0rev-parse\0--show-toplevel')) own.answers?.delete(question);
      if (own.past) own.past.head = '';
      const out = run([...own.args, '--no-pager', 'read-tree', '-u', '--reset', commit], {
        env: own.env,
        cwd: own.folder,
        limitMs,
      });
      if (failed(out)) return out;
      writeFileSync(join(own.folder, 'HEAD'), `${commit}\n`);
      if (own.past) own.past.head = commit;
      return undefined;
    },
    readAhead(commits) {
      const own = ready();
      if (broken(own) || own.past === undefined || !own.past.quick) return false;
      own.past.objects = readPastObjects((args, input) => {
        const out = run([...own.args, '--no-pager', ...args], {
          env: own.env,
          cwd: own.folder,
          input,
        });
        return failed(out) ? undefined : out;
      }, commits);
      return own.past.objects !== undefined;
    },
    close() {
      if (made !== undefined) removeTemporary(made.folder);
      pastRuns.delete(key);
      pastTrees.delete(top);
      removeTemporary(top);
      removeTemporary(stand);
    },
  };
}
