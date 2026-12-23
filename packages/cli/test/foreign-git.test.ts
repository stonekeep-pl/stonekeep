/**
 * A project handed over with its .git, as an archive or a copied folder. Its own git config and its .git
 * file must not make `pr`, `wydanie` and the other commands run a program, read another repository or
 * write any index.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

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
