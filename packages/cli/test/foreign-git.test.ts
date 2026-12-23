/**
 * A project handed over with its .git, as an archive or a copied folder. Its own git config and its .git
 * file must not make `pr`, `wydanie` and the other commands run a program, read another repository or
 * write any index.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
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

  it('git LFS from the config of the project stays as it is', async () => {
    const dir = project();
    for (const [key, value] of [
      ['filter.lfs.clean', 'git-lfs clean -- %f'],
      ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
      ['filter.lfs.process', 'git-lfs filter-process'],
      ['filter.lfs.required', 'true'],
    ] as const)
      git(dir, 'config', key, value);
    const { gitConfigOverrides } = await import('../../core/src/git.js');
    const said = gitConfigOverrides(join(dir, '.git')).join(' ');
    expect(said).not.toContain('filter.lfs');
    expect(said).toContain('core.fsmonitor=false');
  });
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
