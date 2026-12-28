/** `stonekeep odlacz` removes what `init` created, as long as nobody has written anything into it. */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const SQL = 'CREATE TABLE users (\n  id int,\n  email text\n);\n';
const LIST = 'stonekeep-files.json';
const MAP = 'stonekeep-datamap.json';
const CONFIG = 'stonekeep.config.json';
const ROPA = 'stonekeep.ropa.yaml';
const WORKFLOW = '.github/workflows/stonekeep.yml';

function put(dir: string, name: string, text: string): void {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
}
function project(files: Record<string, string> = { 'db/1.sql': SQL }): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-odlacz-'));
  temps.push(dir);
  mkdirSync(join(dir, '.git'));
  for (const [name, text] of Object.entries(files)) put(dir, name, text);
  return dir;
}
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => relative(dir, join(e.parentPath, e.name)).replace(/\\/g, '/'))
    .filter((f) => !f.startsWith('.git/') && f !== '.git')
    .sort();

interface Options {
  env?: Io['env'];
  answer?: string;
}
async function run(cwd: string, argv: string[], { env = {}, answer }: Options = {}) {
  let stdout = '';
  let stderr = '';
  const asked: string[] = [];
  const io: Io = {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    cwd,
    env,
    ...(answer === undefined
      ? {}
      : {
          ask: (q: string) => {
            asked.push(q);
            return Promise.resolve(answer);
          },
        }),
  };
  return { code: await main(argv, io), stdout, stderr, asked };
}
const init = (dir: string, ...argv: string[]) => run(dir, ['init', '--ci', 'github', ...argv]);

describe('stonekeep odlacz', () => {
  it('leaves the project as it was before init', async () => {
    const dir = project();
    const before = files(dir);
    const started = await init(dir);
    expect(started.code).toBe(EXIT_OK);
    expect(started.stdout).toContain(LIST);
    expect(files(dir)).toEqual(expect.arrayContaining([LIST, MAP, CONFIG, ROPA, WORKFLOW]));

    const r = await run(dir, ['odlacz'], { answer: 't' });
    expect(r.code).toBe(EXIT_OK);
    expect(r.asked).toHaveLength(1);
    for (const f of [MAP, CONFIG, ROPA, WORKFLOW, LIST]) expect(r.stdout).toContain(f);
    expect(files(dir)).toEqual(before);
  });

  it('names the copies written beside a file before it changed, and leaves them', async () => {
    const dir = project();
    await init(dir);
    for (const n of [1, 2]) put(dir, `stonekeep.connector.yaml.kopia-${n}`, 'version: 1\n');
    put(dir, 'cudzy.yaml.kopia-1', 'x\n');
    for (const args of [['odlacz'], ['odlacz', '--apply']]) {
      const said = (await run(dir, args)).stdout.replace(/\s+/g, ' ');
      expect(said).toContain(
        '= stonekeep.connector.yaml.kopia-1 = stonekeep.connector.yaml.kopia-2',
      );
      expect(said).not.toContain('cudzy');
    }
    expect(files(dir)).toContain('stonekeep.connector.yaml.kopia-1');
  });

  it('names the copy of the map that the program wrote, with the reason, and leaves it', async () => {
    const dir = project();
    await init(dir);
    put(dir, 'stonekeep-mapa-kopia.json', '{"version":1,"madeBy":"scan","files":[]}\n');
    for (const args of [['odlacz'], ['odlacz', '--apply']]) {
      const said = (await run(dir, args)).stdout.replace(/\s+/g, ' ');
      expect(said).toMatch(
        /Zostaje też kopia mapy danych[^:]*migracja --undo[^:]*: = stonekeep-mapa-kopia\.json/,
      );
    }
    expect(files(dir)).toEqual(['db', 'db/1.sql', 'stonekeep-mapa-kopia.json']);
  });

  it('keeps folders that were there, and folders that hold something else', async () => {
    const dir = project({ 'db/1.sql': SQL, '.github/dependabot.yml': 'version: 2\n' });
    await init(dir);
    put(dir, '.github/workflows/test.yml', 'on: push\n');
    await run(dir, ['odlacz', '--apply']);
    expect(files(dir)).toContain('.github/workflows/test.yml');
    expect(files(dir)).toContain('.github/dependabot.yml');
    expect(files(dir)).not.toContain(WORKFLOW);
  });

  it('names a changed file, leaves it and keeps it on the list', async () => {
    const dir = project();
    await init(dir);
    const ropa = `${readFileSync(join(dir, ROPA), 'utf8')}\n# cel ustalony z Anną\n`;
    put(dir, ROPA, ropa);
    const r = await run(dir, ['odlacz'], { answer: 'tak' });
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toMatch(/Zostają, bo ktoś je zmienił[^\n]*\n\s+= stonekeep\.ropa\.yaml\n/);
    expect(readFileSync(join(dir, ROPA), 'utf8')).toBe(ropa);
    expect(files(dir)).not.toContain(MAP);
    const left = JSON.parse(readFileSync(join(dir, LIST), 'utf8')) as { files: { path: string }[] };
    expect(left.files.map((f) => f.path)).toEqual([ROPA]);
  });

  it('counts line endings changed by Git on Windows as no change', async () => {
    const dir = project();
    await init(dir);
    for (const f of [MAP, CONFIG, ROPA, WORKFLOW])
      put(dir, f, readFileSync(join(dir, f), 'utf8').replace(/\n/g, '\r\n'));
    await run(dir, ['odlacz', '--apply']);
    expect(files(dir)).toEqual(['db', 'db/1.sql']);
  });

  it('a map refreshed by scan is still our file', async () => {
    const dir = project();
    await init(dir);
    put(dir, 'db/2.sql', 'CREATE TABLE firms (id int, nip text);\n');
    expect((await run(dir, ['scan'])).code).toBe(EXIT_OK);
    await run(dir, ['odlacz', '--apply']);
    expect(files(dir)).not.toContain(MAP);
  });

  it('a file that existed before init is never on the list, also after --force', async () => {
    const dir = project({ 'db/1.sql': SQL, [CONFIG]: '{ "minConfidence": 0.7 }\n' });
    await init(dir);
    await init(dir, '--force');
    const r = await run(dir, ['odlacz', '--apply']);
    expect(files(dir)).toContain(CONFIG);
    expect(r.stdout).toMatch(/nie ma na liście[\s\S]*stonekeep\.config\.json/);
  });

  it('a second init changes nothing on the list', async () => {
    const dir = project();
    await init(dir);
    const before = readFileSync(join(dir, LIST), 'utf8');
    await init(dir);
    expect(readFileSync(join(dir, LIST), 'utf8')).toBe(before);
  });

  it('init --from puts the copied policy on the list too', async () => {
    const first = project();
    await init(first);
    await run(first, ['policy', '--init']);
    const policy = readFileSync(join(first, 'stonekeep.policy.yaml'), 'utf8');
    put(
      first,
      'stonekeep.policy.yaml',
      policy.replace(/^blocking:.*$/m, 'blocking: [field-added]'),
    );
    const second = project();
    const before = files(second);
    expect((await init(second, '--from', first)).code).toBe(EXIT_OK);
    expect(readFileSync(join(second, LIST), 'utf8')).toContain('"stonekeep.policy.yaml"');
    await run(second, ['odlacz', '--apply']);
    expect(files(second)).toEqual(before);
    expect(files(first)).toContain('stonekeep.policy.yaml');
  });

  it('init --dry-run and a failed init write no list', async () => {
    const dir = project();
    await init(dir, '--dry-run');
    expect(files(dir)).toEqual(['db', 'db/1.sql']);
    const empty = project({ 'a.txt': 'x' });
    expect((await init(empty)).code).toBe(EXIT_ERROR);
    expect(files(empty)).toEqual(['a.txt']);
  });

  describe('nothing is removed without a decision', () => {
    it.each<[string, string[], Options]>([
      ['--dry-run', ['--dry-run'], { answer: 't' }],
      ['--dry-run wins over --apply', ['--dry-run', '--apply'], { answer: 't' }],
      ['in CI', [], { env: { CI: 'true' }, answer: 't' }],
      ['without a terminal', [], {}],
      ['the answer is no', [], { answer: 'n' }],
      ['an empty answer', [], { answer: '' }],
    ])('%s', async (_name, flags, options) => {
      const dir = project();
      await init(dir);
      const before = files(dir);
      const r = await run(dir, ['odlacz', ...flags], options);
      expect(r.code).toBe(EXIT_OK);
      expect(files(dir)).toEqual(before);
      expect(r.stdout).toContain(MAP);
      expect(r.stdout).toMatch(/[Nn]iczego nie usunięto/);
    });

    it('--apply removes in CI too', async () => {
      const dir = project();
      await init(dir);
      await run(dir, ['odlacz', '--apply'], { env: { CI: 'true' } });
      expect(files(dir)).toEqual(['db', 'db/1.sql']);
    });
  });

  it('a project set up before the list existed: names the files, removes nothing', async () => {
    const dir = project();
    await init(dir);
    rmSync(join(dir, LIST));
    const before = files(dir);
    const r = await run(dir, ['odlacz', '--apply']);
    expect(r.code).toBe(EXIT_OK);
    expect(files(dir)).toEqual(before);
    for (const f of [MAP, CONFIG, ROPA, WORKFLOW]) expect(r.stdout).toContain(f);
  });

  it('says so when there is nothing of ours', async () => {
    const r = await run(project(), ['odlacz']);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('nie ma plików Stonekeep');
  });

  it('names the files of other commands and the CI job it did not write', async () => {
    const dir = project({
      'db/1.sql': SQL,
      'rodo/klauzula.md': 'x',
      'stonekeep.policy.yaml': 'x: 1\n',
      'package.json': '{"devDependencies":{"@stonekeep/cli":"0.9.0"}}',
      '.gitlab-ci.yml': 'a:\n  script:\n    - npx @stonekeep/cli check\n',
    });
    await run(dir, ['init']);
    const r = await run(dir, ['odlacz', '--apply']);
    for (const f of ['rodo', 'stonekeep.policy.yaml', '.gitlab-ci.yml', 'npm uninstall'])
      expect(r.stdout).toContain(f);
    expect(files(dir)).toEqual(
      expect.arrayContaining(['rodo/klauzula.md', 'stonekeep.policy.yaml']),
    );
  });

  it('one project of a repository leaves the workflow of the other', async () => {
    const dir = project({ 'apps/a/1.sql': SQL, 'apps/b/1.sql': SQL });
    await init(dir, 'apps/a');
    await init(dir, 'apps/b');
    const b = files(dir).filter((f) => f.startsWith('apps/b') || f.includes('workflows/'));
    expect(b.filter((f) => f.includes('workflows/'))).toHaveLength(2);
    await run(dir, ['odlacz', 'apps/a', '--apply']);
    const left = files(dir);
    expect(left.filter((f) => f.startsWith('apps/a'))).toEqual(['apps/a', 'apps/a/1.sql']);
    expect(left.filter((f) => f.includes('workflows/'))).toEqual([
      '.github/workflows/stonekeep-apps-b.yml',
    ]);
    expect((await run(dir, ['check', 'apps/b'])).code).toBe(EXIT_OK);
    await run(dir, ['odlacz', 'apps/b', '--apply']);
    // The empty folder was on the list of the project that left first. Git does not see it.
    expect(files(dir).filter((f) => !f.startsWith('.github'))).toEqual([
      'apps',
      'apps/a',
      'apps/a/1.sql',
      'apps/b',
      'apps/b/1.sql',
    ]);
    expect(files(dir).filter((f) => f.endsWith('.yml'))).toEqual([]);
  });

  describe('the list is a file in the repository, so it is not trusted', () => {
    const sha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'; // empty file
    it.each([
      'src/index.ts',
      '../obok.txt',
      '../.github/workflows/stonekeep.yml',
      '.github/workflows/test.yml',
      'stonekeep.config.json/../src/index.ts',
      'C:/Windows/stonekeep.yml',
      '/etc/stonekeep.yml',
    ])('refuses %s', async (path) => {
      const outer = project({ 'in/.git/x': '', 'in/src/index.ts': '', 'obok.txt': '' });
      put(outer, '.github/workflows/stonekeep.yml', '');
      put(outer, 'in/.github/workflows/test.yml', '');
      const dir = join(outer, 'in');
      put(dir, LIST, JSON.stringify({ version: 1, files: [{ path, sha256: sha }], folders: [] }));
      const before = files(outer);
      const r = await run(dir, ['odlacz', '--apply']);
      expect(r.code).toBe(EXIT_ERROR);
      expect(r.stderr).toContain(LIST);
      expect(files(outer)).toEqual(before);
    });

    it.each(['{', '[]', '{"version":2,"files":[]}', '{"version":1,"files":[{"path":1}]}'])(
      'a broken list stops the command: %s',
      async (text) => {
        const dir = project({ 'db/1.sql': SQL, [LIST]: text });
        const r = await run(dir, ['odlacz', '--apply']);
        expect(r.code).toBe(EXIT_ERROR);
        expect(r.stderr).toContain(LIST);
        // init and scan still work and leave the file to a person
        expect((await init(dir)).code).toBe(EXIT_OK);
        expect((await run(dir, ['scan'])).code).toBe(EXIT_OK);
        expect(readFileSync(join(dir, LIST), 'utf8')).toBe(text);
      },
    );

    it('does not follow a link out of the project', async () => {
      const dir = project();
      const other = project({ 'workflows/stonekeep.yml': '' });
      put(
        dir,
        LIST,
        JSON.stringify({ version: 1, files: [{ path: WORKFLOW, sha256: sha }], folders: [] }),
      );
      symlinkSync(other, join(dir, '.github'), 'junction');
      await run(dir, ['odlacz', '--apply']);
      expect(existsSync(join(other, 'workflows/stonekeep.yml'))).toBe(true);
    });
  });

  it('git sees a clean tree afterwards', async () => {
    const dir = project();
    rmSync(join(dir, '.git'), { recursive: true });
    const git = (...a: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], {
        cwd: dir,
        encoding: 'utf8',
      });
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'a');
    await init(dir);
    expect(git('status', '--porcelain')).not.toBe('');
    await run(dir, ['odlacz', '--apply']);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('a path that is not a folder is an error', async () => {
    const r = await run(project(), ['odlacz', 'nie-ma']);
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('nie-ma');
  });
});
