/** What `init` says must be true for this project, and what it prints must work as typed. */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkedPaths } from '../src/ci.js';
import { typedCommand } from '../src/hint.js';
import { EXIT_ERROR, EXIT_OK, main, type Io } from '../src/index.js';
import { printReview } from '../src/review-command.js';

const temps: string[] = [];
afterAll(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

const SQL = 'CREATE TABLE users (\n  id int,\n  email text\n);\n';
function project(files: Record<string, string>, { git = true } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-'));
  temps.push(dir);
  if (git) mkdirSync(join(dir, '.git'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
async function run(cwd: string, ...argv: string[]) {
  return runIn(cwd, {}, ...argv);
}
async function runIn(cwd: string, env: Io['env'], ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = { stdout: (t) => (stdout += t), stderr: (t) => (stderr += t), cwd, env };
  return { code: await main(argv, io), stdout, stderr };
}
const WORKFLOWS = join('.github', 'workflows');
const workflow = (dir: string, name = 'stonekeep.yml') =>
  readFileSync(join(dir, WORKFLOWS, name), 'utf8');
const GUARDED = 'Od teraz każdy pull request';

describe('init promises a check in CI only where there is one', () => {
  it('says so for a Git project with its workflow, and that blocking is a setting of GitHub', async () => {
    const dir = project({ 'db/1.sql': SQL });
    const r = await run(dir, 'init', '--ci', 'github');
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain(GUARDED);
    expect(r.stdout).toContain('wymagan');
    expect((await run(dir, 'init', '--ci', 'github')).stdout).toContain(GUARDED);
  });

  it.each<[string, () => string, string[], string]>([
    [
      'no Git',
      () => project({ 'db/1.sql': SQL }, { git: false }),
      ['--ci', 'github'],
      'Nie widzę tu repozytorium Git',
    ],
    ['no CI', () => project({ 'db/1.sql': SQL }), [], 'nic nie pilnuje'],
    [
      'GitLab without the job',
      () => project({ 'db/1.sql': SQL, '.gitlab-ci.yml': 'stages: [test]\n' }),
      [],
      'dopiero gdy dodasz',
    ],
    [
      'a schema that could not be read',
      () => project({ 'db/1.sql': SQL, 'db/2.sql': 'CREATE TABLE a (\n email text,\n' }),
      ['--ci', 'github'],
      'Nie odczytano 1',
    ],
    [
      'a workflow of that name that runs something else',
      () =>
        project({ 'db/1.sql': SQL, '.github/workflows/stonekeep.yml': 'name: Inny\non: push\n' }),
      [],
      'nie uruchamia kontroli',
    ],
    [
      'a workflow nobody can judge from its text',
      () =>
        project({
          'db/1.sql': SQL,
          '.github/workflows/ci.yml':
            'jobs:\n  a:\n    steps:\n      - run: npx @stonekeep/cli check ${{ matrix.app }}\n',
        }),
      ['--ci', 'github'],
      'Sprawdź w nim sam',
    ],
  ])('does not promise it: %s', async (_name, make, flags, reason) => {
    const r = await run(make(), 'init', ...flags);
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).not.toContain(GUARDED);
    expect(r.stdout).toContain(reason);
  });

  it('GitLab: promises it when the job is there', async () => {
    const dir = project({
      'db/1.sql': SQL,
      '.gitlab-ci.yml':
        'stonekeep:\n  image: node:20\n  script:\n    - npx --yes @stonekeep/cli check\n',
    });
    expect((await run(dir, 'init')).stdout).toContain('Od teraz każdy merge request');
  });

  it('says that the kept map lacks new fields', async () => {
    const dir = project({ 'db/1.sql': SQL });
    await run(dir, 'init', '--ci', 'github');
    writeFileSync(join(dir, 'db/2.sql'), 'ALTER TABLE users ADD COLUMN pesel char(11);\n');
    const r = await run(dir, 'init', '--ci', 'github');
    expect(r.stdout).toContain('brakuje 1');
    expect(r.stdout).toContain('users.pesel');
  });
});

describe('init does not let "nothing found" pass for "all clear"', () => {
  const files = {
    'db/1.sql':
      'CREATE TABLE klienci (\n  id int,\n  email text,\n  uwagi text,\n  wskaznik_qx text\n);\nCREATE VIEW raport AS SELECT * FROM inna;\n',
    // Rails: a model of Django stood here until those were read
    'db/migrate/001_a.rb': 'create_table "a" do |t|\n  t.string "x"\nend\n',
  };
  it('counts and lists what nobody could judge or read, and still promises the check', async () => {
    const r = await run(project(files), 'init', '--ci', 'github');
    expect(r.code).toBe(EXIT_OK);
    expect(r.stdout).toContain('z danymi osobowymi: 1, nierozpoznane: 2, nieodczytane miejsca: 2.');
    expect(r.stdout).toContain('Sprawdź sam: 2 pola');
    expect(r.stdout).toMatch(/klienci\.uwagi {2}db\/1\.sql:4 {2}wolny tekst/);
    expect(r.stdout).toMatch(/klienci\.wskaznik_qx .*nierozpoznane, w tabeli o ludziach/);
    expect(r.stdout).toMatch(/db\/migrate\/001_a\.rb {2}schemat Rails/);
    expect(r.stdout).toContain(GUARDED); // a question does not turn the check red
    expect(r.stdout).not.toContain('! ');
    const en = await run(project(files), 'init', '--ci', 'github', '--lang', 'en');
    expect(en.stdout).toContain('1 with personal data, 2 not recognised, 2 places not read');
    expect(en.stdout).not.toMatch(/Sprawdź sam|nierozpoznane/);
  });

  it.each(['pl', 'en'])('names every category in words, also "other" (%s)', async (lang) => {
    const { rules } = JSON.parse(
      readFileSync(join(import.meta.dirname, '../../core/rules/default-rules.json'), 'utf8'),
    ) as { rules: { category: string }[] };
    const all = [...new Set(rules.map((r) => r.category))];
    const dir = project({
      'db/1.sql': `CREATE TABLE t (\n${all.map((_, i) => `  zq${i} text`).join(',\n')}\n);\n`,
      'stonekeep.config.json': JSON.stringify({
        overrides: Object.fromEntries(all.map((category, i) => [`t.zq${i}`, { category }])),
      }),
    });
    const r = await run(dir, 'init', '--ci', 'none', '--lang', lang);
    expect(r.stdout).toContain(lang === 'pl' ? 'inne dane o osobie: 1' : 'other personal data: 1');
    for (const code of all) expect(r.stdout).not.toMatch(new RegExp(`^ {2}[!-] ${code}: `, 'm'));
  });

  it('the cut list names a command that has all of it', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `  zxqv${'abcdefghijklmnopqrst'[i]}w text`);
    const dir = project({ 'db/1.sql': `CREATE TABLE klienci (\n${many.join(',\n')}\n);\n` });
    const r = await run(dir, 'init', '--ci', 'none');
    expect(r.stdout).toContain('nierozpoznane: 20');
    expect(r.stdout).toMatch(/i jeszcze 5 \(pełna lista: stonekeep(?:\.cmd)? scan --json\)/);
  });
});

describe('one check per project of a repository', () => {
  const mono = () => project({ 'apps/panel/db/1.sql': SQL, 'apps/Sklep Wisła/db/1.sql': SQL });

  it('the second project gets its own workflow, with a path the shell reads as one word', async () => {
    const dir = mono();
    await run(dir, 'init', 'apps/panel', '--ci', 'github');
    const first = workflow(dir);
    const r = await run(dir, 'init', 'apps/Sklep Wisła', '--ci', 'github');
    expect(r.stdout).toContain(GUARDED);
    expect(workflow(dir)).toBe(first);
    expect(first).toContain('check apps/panel\n');
    const names = readdirSync(join(dir, WORKFLOWS)).sort();
    expect(names).toEqual(['stonekeep-apps-sklep-wisla.yml', 'stonekeep.yml']);
    expect(workflow(dir, names[0])).toContain("check 'apps/Sklep Wisła'");
    expect(workflow(dir, names[0])).toContain('pii-check-apps-sklep-wisla:');
    // and a third run changes nothing
    const again = await run(dir, 'init', 'apps/Sklep Wisła', '--ci', 'github');
    expect(again.stdout).toContain(GUARDED);
    expect(readdirSync(join(dir, WORKFLOWS))).toHaveLength(2);
  });

  it('two names with the same letters do not share a file', async () => {
    const dir = project({ 'a b/1.sql': SQL, 'a-b/1.sql': SQL, 'c/1.sql': SQL });
    for (const p of ['c', 'a b', 'a-b']) await run(dir, 'init', p, '--ci', 'github');
    const all = readdirSync(join(dir, WORKFLOWS))
      .map((f) => workflow(dir, f))
      .join('\n');
    expect(readdirSync(join(dir, WORKFLOWS))).toHaveLength(3);
    expect(all).toContain("check 'a b'");
    expect(all).toContain('check a-b\n');
  });

  it('--force does not take the workflow of the other project', async () => {
    const dir = mono();
    await run(dir, 'init', 'apps/panel', '--ci', 'github');
    await run(dir, 'init', 'apps/Sklep Wisła', '--ci', 'github', '--force');
    expect(workflow(dir)).toContain('check apps/panel\n');
  });

  it.each([
    ["it's", "'it'\\''s'"],
    ['$(echo x)', "'$(echo x)'"],
    ['a: b #c', "'a: b #c'"],
  ])('quotes the folder %s', async (name, quoted) => {
    if (process.platform === 'win32' && name.includes(':')) return;
    const dir = project({ [`${name}/1.sql`]: SQL });
    await run(dir, 'init', name, '--ci', 'github');
    expect(workflow(dir)).toContain(`check ${quoted}\n`);
  });

  it('refuses a folder name that GitHub would run as an expression', async () => {
    const dir = project({ '${{ x }}/1.sql': SQL });
    const r = await run(dir, 'init', '${{ x }}', '--ci', 'github');
    expect(r.code).toBe(EXIT_ERROR);
    expect(existsSync(join(dir, '.github'))).toBe(false);
    expect(existsSync(join(dir, '${{ x }}', 'stonekeep-datamap.json'))).toBe(false);
  });
});

describe('what an interrupted run left', () => {
  it('finishes a workflow that was cut in the middle, also with Windows line ends', async () => {
    const dir = project({ 'db/1.sql': SQL });
    await run(dir, 'init', '--ci', 'github');
    const whole = workflow(dir);
    for (const cut of [whole.slice(0, 196), whole.slice(0, 300).replace(/\n/g, '\r\n'), '']) {
      writeFileSync(join(dir, WORKFLOWS, 'stonekeep.yml'), cut);
      const r = await run(dir, 'init', '--ci', 'github');
      expect(workflow(dir)).toBe(whole);
      expect(r.stdout).toContain('dokończono');
      expect(r.stdout).toContain(GUARDED);
    }
  });

  it('a cut data map stops init before it writes anything, and says what to do', async () => {
    const dir = project({ 'db/1.sql': SQL, 'stonekeep-datamap.json': '{ "version": 1, "fie' });
    const r = await run(dir, 'init', '--ci', 'github');
    expect(r.code).toBe(EXIT_ERROR);
    expect(r.stderr).toContain('Niczego nie zmieniono');
    expect(r.stderr).toMatch(/stonekeep(\.cmd)? scan/);
    expect(readdirSync(dir).sort()).toEqual(['.git', 'db', 'stonekeep-datamap.json']);
  });
});

describe('--force and the decisions of people', () => {
  const CONFIG = JSON.stringify(
    { overrides: { 'users.email': { ignore: true, note: 'decyzja zespołu' } } },
    null,
    2,
  );
  it.each([['--force'], ['--force', '--dry-run']])(
    'shows every line it removes: %s %s',
    async (...flags) => {
      const dir = project({ 'db/1.sql': SQL });
      await run(dir, 'init', '--ci', 'none');
      writeFileSync(join(dir, 'stonekeep.config.json'), CONFIG);
      const ropa = readFileSync(join(dir, 'stonekeep.ropa.yaml'), 'utf8');
      writeFileSync(
        join(dir, 'stonekeep.ropa.yaml'),
        ropa.replace(/retention: .*/, 'retention: "5 lat od końca umowy"'),
      );
      const r = await run(dir, 'init', '--ci', 'none', ...flags);
      expect(r.stdout).toContain('decyzja zespołu');
      expect(r.stdout).toContain('- ' + '    retention: "5 lat od końca umowy"');
    },
  );

  it('shows nothing when the file is as it was', async () => {
    const dir = project({ 'db/1.sql': SQL });
    await run(dir, 'init', '--ci', 'none');
    const r = await run(dir, 'init', '--ci', 'none', '--force');
    expect(r.stdout).not.toContain('Usunięte wiersze');
  });
});

describe('checkedPaths reads which folder a workflow checks', () => {
  it.each<[string, (string | undefined)[]]>([
    ['- run: npx --yes @stonekeep/cli check', ['']],
    ['- run: npx --yes @stonekeep/cli check .', ['']],
    ['- run: npx @stonekeep/cli@0.9.0 check ./apps/panel/ --strict', ['apps/panel']],
    ['- run: npx @stonekeep/cli check --base origin/main apps/panel', ['apps/panel']],
    ['- run: stonekeep check "apps/Sklep Wisła" && echo ok', ['apps/Sklep Wisła']],
    ["- run: stonekeep check 'it'\\''s'", ["it's"]],
    ['- run: stonekeep check apps/Sklep\\ Wisła', ['apps/Sklep Wisła']],
    ['- run: stonekeep check $APP', [undefined]],
    ['# - run: npx @stonekeep/cli check', []],
    ['- run: npx @stonekeep/cli scan', []],
    ['- run: npx @stonekeep/cli check\n  working-directory: apps/panel', [undefined]],
    ['- uses: stonekeep-pl/stonekeep@v0', ['']],
    [
      '- uses: stonekeep-pl/stonekeep@v0\n  with:\n    path: "apps/panel"\n- uses: x',
      ['apps/panel'],
    ],
    ['- uses: stonekeep-pl/stonekeep@v0\n- uses: x\n  with:\n    path: inny', ['']],
    ['- uses: stonekeep-pl/stonekeep@v0\n  with:\n    path: ${{ matrix.app }}', [undefined]],
  ])('%s', (text, expected) => {
    expect(checkedPaths(text)).toEqual(expected);
  });
});

describe('printed commands work as typed', () => {
  it.each([
    ['linux', { npm_command: 'exec' }, 'npx @stonekeep/cli@1.2.3'],
    ['win32', { npm_command: 'exec' }, 'npx.cmd @stonekeep/cli@1.2.3'],
    ['linux', {}, 'stonekeep'],
    ['win32', {}, 'stonekeep.cmd'],
  ] as const)('%s %j: %s', (platform, env, expected) => {
    expect(typedCommand(env, platform, '1.2.3')).toBe(expected);
  });

  it.each([['init'], ['porady'], ['dokumenty'], ['ropa']])('%s', async (command) => {
    const dir = project({ 'db/1.sql': SQL });
    const env = { npm_command: 'exec' };
    if (command !== 'init') await runIn(dir, env, 'init', '--ci', 'none');
    if (command === 'ropa' || command === 'dokumenty') rmSync(join(dir, 'stonekeep.ropa.yaml'));
    const r = await runIn(dir, env, command, ...(command === 'init' ? ['--ci', 'none'] : []));
    const text = r.stdout + r.stderr;
    expect(text).toMatch(/npx(\.cmd)? @stonekeep\/cli@\S+ [a-z]/);
    // a bare `stonekeep x` does not exist for somebody who came with npx
    expect(text).not.toMatch(/(^|[\s`(])stonekeep (init|scan|check|porady|dokumenty|ropa|mask)\b/m);
  });
});

describe('policy and review after npx', () => {
  const env = { npm_command: 'exec' };
  const bare = /(^|[\s`(„])stonekeep (init|scan|check|policy)\b/m;

  it('policy names commands as they can be typed, also in its errors', async () => {
    const dir = project({ 'db/1.sql': SQL });
    const missing = await runIn(dir, env, 'policy', '--init');
    expect(missing.code).toBe(EXIT_ERROR);
    expect(missing.stderr).toMatch(/npx(\.cmd)? @stonekeep\/cli@\S+ scan/);
    await runIn(dir, env, 'init', '--ci', 'none');
    const r = await runIn(dir, env, 'policy', '--init');
    expect(r.stdout).toMatch(/npx(\.cmd)? @stonekeep\/cli@\S+ check --base/);
    expect(r.stdout + missing.stderr).not.toMatch(bare);
  });

  it('the questions of a review too', () => {
    let out = '';
    printReview(
      {
        result: {
          version: 1,
          ok: true,
          findings: [],
          notes: [{ code: 'map-outdated', items: ['users.pesel'] }],
        },
        baseLabel: 'main',
        baseHadMap: true,
        pathPrefix: '',
      },
      { stdout: (t) => (out += t), stderr: () => undefined, cwd: '.', env },
    );
    expect(out).toMatch(/npx(\.cmd)? @stonekeep\/cli@\S+ scan/);
    expect(out).not.toMatch(bare);
  });
});

it('keeps working for the fixture projects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-init-'));
  temps.push(dir);
  cpSync(new URL('../../../fixtures/sql-migrations', import.meta.url), dir, { recursive: true });
  expect((await run(dir, 'init')).code).toBe(EXIT_OK);
});
