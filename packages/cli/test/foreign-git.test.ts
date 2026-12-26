/**
 * A project handed over with its .git, as an archive or a copied folder. Its own git config and its .git
 * file must not make `pr`, `wydanie` and the other commands run a program, read another repository or
 * write any index.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { main, type Io } from '../src/index.js';

/** git starts of one `pr` on a small project (29 on 24.12): the config three times, then each question once. */
const GIT_STARTS_OF_PR = 32;
const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));
const folder = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `stonekeep-${name}-`));
  temps.push(dir);
  return dir;
};

const git = (dir: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-C', dir, '-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).toString();

/** A program outside that leaves a file behind when anything starts it. */
function trap(): { marks: string; run: (name: string) => string } {
  const marks = folder('slady');
  const script = join(marks, 'slad.cjs');
  writeFileSync(
    script,
    "require('fs').writeFileSync(require('path').join(__dirname, process.argv[2] + '.slad'), 'x');",
  );
  const q = (s: string): string => `'${s.replace(/\\/g, '/')}'`;
  return { marks, run: (name) => `${q(process.execPath)} ${q(script)} ${name}` };
}
const traces = (marks: string): string[] => readdirSync(marks).filter((f) => f.endsWith('.slad'));
/** A value of a git config file, as git reads it back. */
const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** A file that git has to read again: its time no longer matches the index. */
const later = (file: string): void => {
  appendFileSync(file, '-- ktos tu byl\n');
  utimesSync(file, new Date(), new Date(Date.now() + 60_000));
};

const SCHEMA = 'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n';
/** A repository with two commits, a schema and a map, and the files that a person changed since. */
function project(): string {
  const dir = folder('projekt');
  mkdirSync(join(dir, 'db'));
  writeFileSync(join(dir, 'db/1.sql'), SCHEMA);
  writeFileSync(join(dir, 'stonekeep.policy.yaml'), 'version: 1\nfields: {}\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'a');
  writeFileSync(join(dir, 'db/2.sql'), 'ALTER TABLE klienci ADD COLUMN pesel char(11);\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'b');
  // a change and a new file in the working tree, which `pr` compares too
  writeFileSync(join(dir, 'db/3.sql'), 'ALTER TABLE klienci ADD COLUMN telefon text;\n');
  writeFileSync(join(dir, 'db/1.sql'), `${SCHEMA}-- zmiana\n`);
  return dir;
}

async function run(argv: string[], cwd: string) {
  let out = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd, env: {} };
  return { code: await main(argv, io), out };
}
/** What reads the repository: the comparison, the report of a release, the report of a change, init. */
async function everything(dir: string): Promise<string> {
  let said = '';
  for (const argv of [
    ['scan'],
    ['pr', '--base', 'HEAD~1'],
    ['wydanie', '--base', 'HEAD~1', '--client', 'K', '-o', join(folder('raport'), 'r')],
    ['report', 'create', '--client', 'K', '--base', 'HEAD~1', '-o', join(folder('zmiana'), 'r')],
    ['init', '--dry-run', '--ci', 'github'],
  ])
    said += (await run(argv, dir)).out;
  return said;
}

describe('the git config of the project starts nothing', () => {
  it.each<[string, (t: string) => [string, string][]]>([
    ['core.fsmonitor', (t: string) => [['core.fsmonitor', t]]],
    [
      'a clean, smudge and process filter',
      (t: string) => [
        ['filter.zly.clean', t],
        ['filter.zly.smudge', t],
        ['filter.zly.process', t],
      ],
    ],
    [
      'a textconv and an external diff',
      (t: string) => [
        ['diff.zly.textconv', t],
        ['diff.zly.command', t],
        ['diff.external', t],
      ],
    ],
    [
      'a pager, gpg and ssh',
      (t: string) => [
        ['core.pager', t],
        ['gpg.program', t],
        ['core.sshCommand', t],
      ],
    ],
  ])('%s', async (_, keys) => {
    const dir = project();
    const { marks, run: command } = trap();
    writeFileSync(join(dir, '.gitattributes'), '* filter=zly diff=zly\n');
    for (const [key, value] of keys(command('x'))) git(dir, 'config', key, value);
    const index = statSync(join(dir, '.git/index')).mtimeMs;
    await everything(dir);
    expect(traces(marks)).toEqual([]);
    expect(statSync(join(dir, '.git/index')).mtimeMs).toBe(index);
  });

  it('also through an included file, the attributes of the config and every hook', async () => {
    const dir = project();
    const { marks, run: command } = trap();
    const other = folder('inny');
    writeFileSync(join(other, 'cfg'), `[filter "z2"]\n\tclean = ${command('include')}\n`);
    writeFileSync(join(other, 'attr'), '* filter=z2\n');
    git(dir, 'config', 'include.path', join(other, 'cfg').replace(/\\/g, '/'));
    git(dir, 'config', 'core.attributesFile', join(other, 'attr').replace(/\\/g, '/'));
    const hooks = folder('haki');
    for (const hook of [
      'post-index-change',
      'reference-transaction',
      'post-checkout',
      'pre-auto-gc',
    ])
      writeFileSync(join(hooks, hook), `#!/bin/sh\n${command(hook)}\n`, { mode: 0o755 });
    git(dir, 'config', 'core.hooksPath', hooks.replace(/\\/g, '/'));
    await everything(dir);
    expect(traces(marks)).toEqual([]);
  });

  it('a project in another work tree is not read in its place', async () => {
    const dir = project();
    const other = project();
    writeFileSync(join(other, 'db/9.sql'), 'CREATE TABLE cudza (pesel_cudzy text);\n');
    git(dir, 'config', 'core.worktree', other.replace(/\\/g, '/'));
    expect(await everything(dir)).not.toContain('cudz');
  });

  it.each([
    ['in capitals', 'Zly'],
    ['with "=" in it', 'a=b'],
  ])('a name of a driver %s', async (_, name) => {
    const dir = project();
    const { marks, run: command } = trap();
    writeFileSync(join(dir, '.gitattributes'), `* filter=${name} diff=${name}\n`);
    appendFileSync(
      join(dir, '.git/config'),
      `[filter "${name}"]\n\tclean = ${quoted(command('clean'))}\n\tsmudge = ${quoted(command('smudge'))}\n` +
        `[diff "${name}"]\n\ttextconv = ${quoted(command('textconv'))}\n`,
    );
    await everything(dir);
    expect(traces(marks)).toEqual([]);
  });

  it('an extension of git LFS, next to the commands of git LFS', async () => {
    const dir = project();
    const { marks } = trap();
    // git LFS splits a command by itself, without a shell: a script with a plain path
    const command = (name: string): string => {
      const script = join(marks, `${name}.sh`).replace(/\\/g, '/');
      writeFileSync(script, `echo x > "${script.replace(/\.sh$/, '.slad')}"\ncat\n`);
      return `sh ${script}`;
    };
    writeFileSync(join(dir, '.gitattributes'), '*.sql filter=lfs diff=lfs merge=lfs\n');
    appendFileSync(
      join(dir, '.git/config'),
      '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n' +
        '\tprocess = git-lfs filter-process\n\trequired = true\n' +
        `[lfs "extension.zly"]\n\tclean = ${quoted(command('lfs-clean'))}\n\tsmudge = ${quoted(command('lfs-smudge'))}\n\tpriority = 0\n` +
        `[lfs "customtransfer.zly"]\n\tpath = ${quoted(command('lfs-transfer'))}\n[lfs]\n\tstandalonetransferagent = zly\n`,
    );
    later(join(dir, 'db/1.sql'));
    await everything(dir);
    expect(traces(marks)).toEqual([]);
  });

  it('every key that git knows, each one set to a program', async () => {
    const dir = project();
    const { marks, run: command } = trap();
    writeFileSync(join(dir, '.gitattributes'), '* filter=zly diff=zly merge=zly\n');
    const known = execFileSync('git', ['help', '--config']).toString().split(/\r?\n/);
    let text = '';
    for (const key of known) {
      if (!/^[A-Za-z0-9]+(?:\.(?:<[^>]+>|[A-Za-z0-9-]+))*\.[A-Za-z0-9-]+$/.test(key)) continue;
      // the format of the repository and its place: git refuses to read it at all with another value
      if (/^(?:core\.(?:repositoryformatversion|bare|worktree)|extensions\.|include)/i.test(key))
        continue;
      const parts = key.split('.');
      const middle = parts
        .slice(1, -1)
        .join('.')
        .replace(/<[^>]+>/g, 'zly');
      text += `[${parts[0]}${middle === '' ? '' : ` "${middle}"`}]\n\t${parts.at(-1)} = ${quoted(command(key.replace(/[^A-Za-z0-9.-]/g, '_')))}\n`;
    }
    expect(text.length).toBeGreaterThan(10_000);
    appendFileSync(join(dir, '.git/config'), text);
    later(join(dir, 'db/1.sql'));
    // and git still reads the repository
    expect(await everything(dir)).toContain('klienci.telefon');
    expect(traces(marks)).toEqual([]);
  });

  it('a folder laid out as a repository without .git is no repository', async () => {
    const source = project();
    git(source, 'add', '-A');
    git(source, 'commit', '-q', '-m', 'c');
    const dir = join(folder('goly'), 'r');
    execFileSync('git', ['clone', '-q', '--bare', source, dir], { stdio: 'pipe' });
    const { marks, run: command } = trap();
    appendFileSync(
      join(dir, 'config'),
      `[core]\n\tbare = false\n\tworktree = .\n\tfsmonitor = ${quoted(command('fsmonitor'))}\n`,
    );
    await everything(dir);
    expect(traces(marks)).toEqual([]);
  });

  it('a submodule with its own config, which wants to be looked into', async () => {
    const part = project();
    git(part, 'add', '-A');
    git(part, 'commit', '-q', '-m', 'c');
    const dir = project();
    git(dir, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', part, 'czesc');
    git(dir, 'config', '-f', '.gitmodules', 'submodule.czesc.ignore', 'none');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'd');
    const { marks, run: command } = trap();
    appendFileSync(
      join(dir, '.git/modules/czesc/config'),
      `[filter "zly"]\n\tclean = ${quoted(command('clean'))}\n[core]\n\tfsmonitor = ${quoted(command('fsmonitor'))}\n`,
    );
    writeFileSync(join(dir, 'czesc/.gitattributes'), '* filter=zly\n');
    later(join(dir, 'czesc/db/1.sql'));
    await everything(dir);
    expect(traces(marks)).toEqual([]);
  });

  it('each command reads the index as it is then', async () => {
    const dir = project();
    const { git: ours } = await import('../../core/src/git.js');
    const listed = (): string => {
      const r = ours(dir, ['ls-files']);
      return Buffer.isBuffer(r) ? r.toString() : r.stderr;
    };
    expect(listed()).not.toContain('db/3.sql');
    git(dir, 'add', 'db/3.sql');
    expect(listed()).toContain('db/3.sql');
  });

  it.skipIf(process.platform === 'win32')(
    'an index or a config that is a pipe stops nothing',
    async () => {
      for (const name of ['index', 'config']) {
        const dir = project();
        await run(['scan'], dir);
        rmSync(join(dir, '.git', name));
        execFileSync('mkfifo', [join(dir, '.git', name)]);
        const r = await run(['pr', '--base', 'HEAD~1'], dir);
        expect(r.code).toBe(2);
        expect(r.out).toContain(name);
      }
    },
    20_000,
  );
});

describe('a .git file', () => {
  it('that leads to another repository is refused, which stays untouched', async () => {
    const dir = project();
    const other = project();
    writeFileSync(join(other, 'db/9.sql'), 'CREATE TABLE cudza (pesel_cudzy text);\n');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'c');
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    writeFileSync(join(dir, '.git'), `gitdir: ${join(other, '.git').replace(/\\/g, '/')}\n`);
    await run(['scan'], dir);
    const index = readFileSync(join(other, '.git/index'));
    const r = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('.git');
    expect(r.out).not.toContain('cudz');
    expect(readFileSync(join(other, '.git/index')).equals(index)).toBe(true);
  });

  it('a .git folder that names another common folder is refused', async () => {
    const dir = project();
    const other = project();
    writeFileSync(join(other, 'db/9.sql'), 'CREATE TABLE cudza (pesel_cudzy text);\n');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'c');
    await run(['scan'], dir);
    writeFileSync(join(dir, '.git/commondir'), `${join(other, '.git').replace(/\\/g, '/')}\n`);
    const r = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('commondir');
    expect(r.out).not.toContain('cudz');
  });

  it('of a linked work tree and of a submodule works as before', async () => {
    const main = project();
    git(main, 'add', '-A');
    git(main, 'commit', '-q', '-m', 'c');
    const linked = join(folder('drzewo'), 'w');
    git(main, 'worktree', 'add', '-q', linked, 'HEAD');
    expect(existsSync(join(linked, '.git'))).toBe(true);
    await run(['scan'], linked);
    writeFileSync(join(linked, 'db/4.sql'), 'ALTER TABLE klienci ADD COLUMN pesel2 char(11);\n');
    const r = await run(['pr', '--base', 'HEAD~1'], linked);
    expect(r.code).toBe(1);
    expect(r.out).toContain('„klienci.pesel2”');

    const top = project();
    git(top, 'add', '-A');
    git(top, 'commit', '-q', '-m', 'c');
    git(top, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', main, 'czesc');
    git(top, 'commit', '-q', '-m', 'd');
    const part = join(top, 'czesc');
    await run(['scan'], part);
    writeFileSync(join(part, 'db/4.sql'), 'ALTER TABLE klienci ADD COLUMN pesel3 char(11);\n');
    const s = await run(['pr', '--base', 'HEAD~1'], part);
    expect(s.code).toBe(1);
    expect(s.out).toContain('„klienci.pesel3”');
  });
});

describe('a path that a file of the repository writes', () => {
  /** A share that does not exist: refused by its name, so nothing waits for it. */
  const FAR = '//127.0.0.1/nie-ma-takiego-udzialu/r';
  const refusedFast = async (dir: string): Promise<void> => {
    await run(['scan'], dir);
    const started = Date.now();
    const r = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('innym komputerze');
    expect(Date.now() - started).toBeLessThan(15_000);
  };
  /** A linked work tree, whose files in the main repository a test then changes. */
  const linked = (): { main: string; tree: string; admin: string } => {
    const main = project();
    git(main, 'add', '-A');
    git(main, 'commit', '-q', '-m', 'c');
    const tree = join(folder('drzewo'), 'w');
    git(main, 'worktree', 'add', '-q', tree, 'HEAD');
    return { main, tree, admin: join(main, '.git/worktrees/w') };
  };

  it('to another computer, in the .git file', async () => {
    const dir = project();
    rmSync(join(dir, '.git'), { recursive: true, force: true });
    writeFileSync(join(dir, '.git'), `gitdir: ${FAR}/.git\n`);
    await refusedFast(dir);
  });

  it('to another computer, in commondir and in the way back of a linked work tree', async () => {
    const one = linked();
    writeFileSync(join(one.admin, 'commondir'), `${FAR}/.git\n`);
    await refusedFast(one.tree);
    const two = linked();
    writeFileSync(join(two.admin, 'gitdir'), `${FAR}/w/.git\n`);
    await refusedFast(two.tree);
  });

  it('to another repository in the alternates, by any way, and a linked folder of objects', async () => {
    const dir = project();
    await run(['scan'], dir);
    const objects = join(dir, '.git/objects');
    const alternates = join(objects, 'info/alternates');
    const other = project();
    const otherObjects = join(other, '.git/objects');
    const refused = async (): Promise<void> => {
      const r = await run(['pr', '--base', 'HEAD~1'], dir);
      expect(r.code).toBe(2);
      expect(r.out).toContain('git repack -a -d');
    };
    writeFileSync(alternates, `${otherObjects.replace(/\\/g, '/')}\n`);
    await refused();
    writeFileSync(alternates, `${relative(objects, otherObjects).replace(/\\/g, '/')}\n`);
    await refused();
    writeFileSync(alternates, `${FAR}/objects\n`);
    await refusedFast(dir);
    rmSync(alternates);
    writeFileSync(join(objects, 'info/http-alternates'), 'https://example.invalid/objects\n');
    await refused();
    rmSync(join(objects, 'info/http-alternates'));
    expect([0, 1]).toContain((await run(['pr', '--base', 'HEAD~1'], dir)).code);

    // the folder of objects itself, moved away and linked back
    const away = join(folder('obiekty'), 'objects');
    renameSync(objects, away);
    symlinkSync(away, objects, 'junction');
    const r = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('git clone --no-local');
  });

  it('a link inside the folder of objects, to the objects of another repository', async () => {
    /** Another repository with a commit that holds a table of another client, and its id. */
    const stranger = (avoid: string): { objects: string; id: string } => {
      const other = project();
      writeFileSync(join(other, 'db/9.sql'), 'CREATE TABLE cudza (pesel_cudzy text);\n');
      git(other, 'add', '-A');
      git(other, 'commit', '-q', '-m', 'c');
      // a commit whose two-letter folder this project does not have yet
      let id = git(other, 'rev-parse', 'HEAD').trim();
      for (let i = 0; existsSync(join(avoid, id.slice(0, 2))) && i < 50; i++) {
        git(other, 'commit', '-q', '--amend', '-m', `c${i}`);
        id = git(other, 'rev-parse', 'HEAD').trim();
      }
      return { objects: join(other, '.git/objects'), id };
    };
    const linked = (target: string, path: string): void =>
      symlinkSync(target, path, statSync(target).isDirectory() ? 'junction' : 'file');
    const refusedWith = async (dir: string, base: string): Promise<void> => {
      const r = await run(['pr', '--base', base], dir);
      expect(r.code).toBe(2);
      expect(r.out).toContain('dowiązaniem');
      expect(r.out).not.toContain('cudz');
    };

    // a two-letter folder
    const one = project();
    await run(['scan'], one);
    const a = stranger(join(one, '.git/objects'));
    linked(join(a.objects, a.id.slice(0, 2)), join(one, '.git/objects', a.id.slice(0, 2)));
    await refusedWith(one, a.id);

    // the folder of packs, after the other repository packed everything
    const two = project();
    await run(['scan'], two);
    const b = stranger(join(two, '.git/objects'));
    git(join(b.objects, '../..'), 'gc', '-q');
    rmSync(join(two, '.git/objects/pack'), { recursive: true, force: true });
    linked(join(b.objects, 'pack'), join(two, '.git/objects/pack'));
    await refusedWith(two, b.id);

    // the folder info
    const three = project();
    await run(['scan'], three);
    rmSync(join(three, '.git/objects/info'), { recursive: true, force: true });
    linked(join(b.objects, 'info'), join(three, '.git/objects/info'));
    await refusedWith(three, 'HEAD~1');

    // one object; a link to a file needs a right that Windows gives only to some
    const four = project();
    await run(['scan'], four);
    const c = stranger(join(four, '.git/objects'));
    const loose = join(c.objects, c.id.slice(0, 2), c.id.slice(2));
    mkdirSync(join(four, '.git/objects', c.id.slice(0, 2)));
    try {
      linked(loose, join(four, '.git/objects', c.id.slice(0, 2), c.id.slice(2)));
    } catch {
      return;
    }
    await refusedWith(four, c.id);
  });

  it('git reads its own config from a folder that is no project', async () => {
    const dir = project();
    // node installed inside another project, as the npm package "node" does
    const host = folder('node-w-projekcie');
    git(host, 'init', '-q');
    mkdirSync(join(host, 'bin'));
    // the person's config takes a key only inside that project; found there, it would come into the run
    const home = folder('dom');
    const extra = join(home, 'w-projekcie.cfg');
    writeFileSync(extra, '[core]\n\tautocrlf = input\n');
    const slash = (p: string): string => p.replace(/\\/g, '/');
    writeFileSync(
      join(home, '.gitconfig'),
      `[includeIf "gitdir/i:${slash(host)}/.git"]\n\tpath = ${slash(extra)}\n`,
    );
    const { git: ours } = await import('../../core/src/git.js');
    const execPath = process.execPath;
    process.execPath = join(host, 'bin', 'node');
    vi.stubEnv('HOME', home);
    let said = '';
    try {
      const r = ours(dir, ['config', 'core.autocrlf']);
      said = Buffer.isBuffer(r) ? r.toString().trim() : '';
    } finally {
      process.execPath = execPath;
      vi.unstubAllEnvs();
    }
    expect(said).not.toBe('input');
  });

  it.skipIf(process.platform === 'win32')(
    'a pipe in place of an object ends in time, with a sentence',
    async () => {
      const dir = project();
      const head = git(dir, 'rev-parse', 'HEAD').trim();
      const object = join(dir, '.git/objects', head.slice(0, 2), head.slice(2));
      rmSync(object, { force: true });
      execFileSync('mkfifo', [object]);
      const { git: ours } = await import('../../core/src/git.js');
      // refused by the look at the folder of objects, before git starts and waits at it
      const started = Date.now();
      expect(() => ours(dir, ['cat-file', '-p', head], undefined, 2000)).toThrow(
        /nie jest zwykłym plikiem ani folderem/,
      );
      expect(Date.now() - started).toBeLessThan(2000);
    },
    20_000,
  );
});

describe('what else could change what is read', () => {
  const ours = async () => (await import('../../core/src/git.js')).git;
  const text = (r: Buffer | { stderr: string }): string =>
    Buffer.isBuffer(r) ? r.toString().trim() : `FAILED ${r.stderr}`;
  /** The project, and a commit beside its history that holds a table of another client. */
  const withStranger = (): { dir: string; parent: string; stranger: string } => {
    const dir = project();
    const parent = git(dir, 'rev-parse', 'HEAD~1').trim();
    git(dir, 'stash', '-u', '-q');
    git(dir, 'switch', '-q', '-c', 'obcy', 'HEAD~1');
    writeFileSync(join(dir, 'db/9.sql'), 'CREATE TABLE cudza (pesel_cudzy text);\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'obcy');
    const stranger = git(dir, 'rev-parse', 'HEAD').trim();
    git(dir, 'switch', '-q', 'main');
    git(dir, 'branch', '-q', '-D', 'obcy');
    git(dir, 'stash', 'pop', '-q');
    return { dir, parent, stranger };
  };

  it('a replacement or a graft does not change a commit named by its id', async () => {
    const ask = await ours();
    const one = withStranger();
    git(one.dir, 'replace', one.parent, one.stranger);
    expect(text(ask(one.dir, ['cat-file', '-p', `${one.parent}:db/2.sql`]))).toContain('FAILED');
    expect(text(ask(one.dir, ['ls-tree', '-r', '--name-only', one.parent]))).not.toContain('9.sql');

    const two = withStranger();
    writeFileSync(
      join(two.dir, '.git/info/grafts'),
      `${git(two.dir, 'rev-parse', 'HEAD').trim()} ${two.stranger}\n`,
    );
    expect(text(ask(two.dir, ['rev-parse', 'HEAD~1']))).toBe(two.parent);
  });

  it('no GIT_ variable of the person reaches git', async () => {
    const ask = await ours();
    const one = withStranger();
    const graft = join(folder('przeszczep'), 'grafts');
    writeFileSync(graft, `${git(one.dir, 'rev-parse', 'HEAD').trim()} ${one.stranger}\n`);
    const trace = join(folder('slad'), 'trace.json');
    vi.stubEnv('GIT_GRAFT_FILE', graft);
    vi.stubEnv('GIT_TRACE2_EVENT', trace);
    vi.stubEnv('GIT_REPLACE_REF_BASE', 'refs/inne/');
    try {
      expect(text(ask(one.dir, ['rev-parse', 'HEAD~1']))).toBe(one.parent);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(existsSync(trace)).toBe(false);
  });

  it('HOME of the person does not choose what git ignores', async () => {
    const ask = await ours();
    const dir = project();
    const home = folder('dom');
    mkdirSync(join(home, '.config/git'), { recursive: true });
    writeFileSync(join(home, '.config/git/ignore'), '*.sql\n');
    writeFileSync(join(home, '.config/git/attributes'), '* filter=zly\n');
    vi.stubEnv('HOME', home);
    vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
    try {
      expect(text(ask(dir, ['ls-files', '--others', '--exclude-standard']))).toContain('db/3.sql');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a split index is read, and an index that cannot be read is said', async () => {
    const dir = project();
    await run(['scan'], dir);
    writeFileSync(join(dir, 'db/4.sql'), 'ALTER TABLE klienci ADD COLUMN pesel2 char(11);\n');
    git(dir, 'add', 'db/4.sql');
    git(dir, 'update-index', '--split-index');
    expect(readdirSync(join(dir, '.git')).some((f) => f.startsWith('sharedindex.'))).toBe(true);
    const split = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(split.out).toContain('„klienci.pesel2”');
    expect(split.out).not.toContain('Nie ustalono');

    for (const f of readdirSync(join(dir, '.git')).filter((n) => n.startsWith('sharedindex.')))
      rmSync(join(dir, '.git', f));
    const broken = await run(['pr', '--base', 'HEAD~1'], dir);
    expect(broken.code).not.toBe(0);
    expect(broken.out).toMatch(/Nie ustalono|nie może odczytać|cannot read|Cannot read/);
  });

  it('a relative folder is the folder from where the program runs', async () => {
    const ask = await ours();
    const dir = project();
    expect(text(ask(relative(process.cwd(), dir), ['rev-parse', '--show-toplevel']))).not.toContain(
      'FAILED',
    );
  });

  it('a command leaves no folder of its own behind, and the next one removes those of a stopped one', async () => {
    const dir = project();
    await run(['scan'], dir);
    const tmp = folder('tmp');
    // a name that only begins like ours is somebody's folder, however old: it stays
    const old = join(tmp, 'stonekeep-git-zabity');
    mkdirSync(old);
    utimesSync(old, new Date(Date.now() - 2 * 86_400_000), new Date(Date.now() - 2 * 86_400_000));
    // of a process here that has ended: removed at once; of one that runs: stays
    const { placeOfProcess } = await import('../../core/src/temp-folders.js');
    const here = placeOfProcess();
    const ended = spawnSync(process.execPath, ['-e', '']).pid;
    mkdirSync(join(tmp, `stonekeep-schema-${here}-${ended}-Ab3dE9`));
    const fresh = join(tmp, `stonekeep-base-${here}-${process.ppid}-Dzis12`);
    mkdirSync(fresh);
    // a link with our name is not followed, and what it leads to stays
    const elsewhere = folder('gdzie-indziej');
    writeFileSync(join(elsewhere, 'zostaje.txt'), 'x');
    const link = join(tmp, `stonekeep-git-${here}-${ended}-Link12`);
    symlinkSync(elsewhere, link, 'junction');
    utimesSync(
      elsewhere,
      new Date(Date.now() - 2 * 86_400_000),
      new Date(Date.now() - 2 * 86_400_000),
    );
    vi.stubEnv('TMPDIR', tmp);
    vi.stubEnv('TEMP', tmp);
    vi.stubEnv('TMP', tmp);
    try {
      await run(['pr', '--base', 'HEAD~1'], dir);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(readdirSync(tmp).sort()).toEqual(
      [
        `stonekeep-base-${here}-${process.ppid}-Dzis12`,
        `stonekeep-git-${here}-${ended}-Link12`,
        'stonekeep-git-zabity',
      ].sort(),
    );
    expect(existsSync(join(elsewhere, 'zostaje.txt'))).toBe(true);
  });

  it('a process of another place is not taken for gone: two containers, one temporary folder', async () => {
    const tmp = folder('tmp');
    const ended = spawnSync(process.execPath, ['-e', '']).pid;
    const { sweepTemporary } = await import('../../core/src/temp-folders.js');
    // the same process id in two places; and one folder of a version that wrote no place
    for (const name of [
      `stonekeep-git-0badc0de-${ended}-Aaaaa1`,
      `stonekeep-git-feedf00d-${ended}-Bbbbb2`,
      `stonekeep-git-${ended}-Ccccc3`,
    ])
      mkdirSync(join(tmp, name));
    vi.stubEnv('TMPDIR', tmp);
    vi.stubEnv('TEMP', tmp);
    vi.stubEnv('TMP', tmp);
    try {
      sweepTemporary('0badc0de');
    } finally {
      vi.unstubAllEnvs();
    }
    expect(readdirSync(tmp).sort()).toEqual(
      [`stonekeep-git-${ended}-Ccccc3`, `stonekeep-git-feedf00d-${ended}-Bbbbb2`].sort(),
    );
  });

  it('a git folder that disappears in the middle of a run is said as such', async () => {
    const dir = project();
    const tmp = folder('tmp');
    const { git: ask, openGitRun } = await import('../../core/src/git.js');
    vi.stubEnv('TMPDIR', tmp);
    vi.stubEnv('TEMP', tmp);
    vi.stubEnv('TMP', tmp);
    const close = openGitRun();
    try {
      expect(Buffer.isBuffer(ask(dir, ['rev-parse', 'HEAD']))).toBe(true);
      for (const name of readdirSync(tmp))
        rmSync(join(tmp, name), { recursive: true, force: true });
      expect(() => ask(dir, ['rev-parse', 'HEAD~1'])).toThrow(/zniknął w trakcie pracy/);
    } finally {
      close();
      vi.unstubAllEnvs();
    }
  });

  it('one command starts git a few times, not for each question again', async () => {
    const dir = project();
    await run(['scan'], dir);
    const { gitStarts } = await import('../../core/src/git.js');
    const before = gitStarts();
    await run(['pr', '--base', 'HEAD~1'], dir);
    expect(gitStarts() - before).toBeLessThanOrEqual(GIT_STARTS_OF_PR);
  });
});

const BIN = fileURLToPath(new URL('../bin/stonekeep.js', import.meta.url));
const built = existsSync(fileURLToPath(new URL('../dist/index.js', import.meta.url)));

describe.skipIf(process.platform === 'win32' || !built)('the built program', () => {
  /** A git on PATH that writes each start down and, when asked, waits before it runs a question. */
  const counting = (): { env: NodeJS.ProcessEnv; log: string } => {
    const bin = folder('git-licznik');
    const log = join(bin, 'starty');
    const real = execFileSync('sh', ['-c', 'command -v git']).toString().trim();
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\necho "$1" >> "${log}"\nif [ -n "$STONEKEEP_TEST_CZEKAJ" ] && [ "$1" != config ]; then sleep "$STONEKEEP_TEST_CZEKAJ"; fi\nexec "${real}" "$@"\n`,
      { mode: 0o755 },
    );
    return { env: { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` }, log };
  };
  const starts = (log: string): number =>
    existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;

  it('starts git a few times for one pr', async () => {
    const dir = project();
    await run(['scan'], dir);
    const { env, log } = counting();
    spawnSync(process.execPath, [BIN, 'pr', '--base', 'HEAD~1'], {
      cwd: dir,
      env,
      stdio: 'ignore',
    });
    expect(starts(log)).toBeGreaterThan(0);
    expect(starts(log)).toBeLessThanOrEqual(GIT_STARTS_OF_PR);
  });

  it.each([
    ['Ctrl+C, to the whole group', 'SIGINT', true],
    ['SIGTERM, to the program alone', 'SIGTERM', false],
  ] as const)(
    'ends at once at %s, and the next run removes its folder',
    async (_, signal, group) => {
      const dir = project();
      await run(['scan'], dir);
      const { env, log } = counting();
      const tmp = folder('tmp');
      const child = spawn(process.execPath, [BIN, 'pr', '--base', 'HEAD~1'], {
        cwd: dir,
        env: { ...env, TMPDIR: tmp, STONEKEEP_TEST_CZEKAJ: '3' },
        stdio: 'ignore',
        detached: group,
      });
      const ended = new Promise((done) => child.once('exit', (...how) => done(how)));
      // until the program asks git its first question, with its own folder made
      for (let i = 0; i < 100 && !readFileSync(log, { flag: 'a+' }).toString().includes('-c'); i++)
        await new Promise((r) => setTimeout(r, 100));
      expect(readdirSync(tmp).some((n) => n.startsWith('stonekeep-git-'))).toBe(true);
      if (group && child.pid !== undefined) process.kill(-child.pid, signal);
      else child.kill(signal);
      const started = Date.now();
      const [code, by] = (await ended) as [number | null, string | null];
      // stopped is never success: no exit 0, and within the wait of the one git question
      expect(code === 0 && by === null).toBe(false);
      expect(Date.now() - started).toBeLessThan(10_000);
      spawnSync(process.execPath, [BIN, 'pr', '--base', 'HEAD~1'], {
        cwd: dir,
        env: { ...env, TMPDIR: tmp },
        stdio: 'ignore',
      });
      expect(readdirSync(tmp).filter((n) => n.startsWith('stonekeep-'))).toEqual([]);
    },
    30_000,
  );
});
