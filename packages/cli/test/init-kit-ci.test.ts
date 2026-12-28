/**
 * A program of the pilot kit is not what npm has. The CI job of `init` fetches from npm, so there it says
 * plainly what will happen and which file of the kit to take; everywhere else nothing changes.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CI_PACKAGE, githubWorkflow, gitlabJob, planWorkflow } from '../src/ci.js';
import { runInitCommand, type InitFlags } from '../src/init-command.js';
import { KIT_CI_ACTION, runAdviceCommand } from '../src/rodo-commands.js';

const { parse: parseYaml } = createRequire(new URL('../../core/package.json', import.meta.url))(
  'yaml',
) as { parse: (text: string) => unknown };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stonekeep-zestaw-ci-'));
  mkdirSync(join(dir, 'db'));
  writeFileSync(
    join(dir, 'db', '1.sql'),
    'CREATE TABLE klienci (id int PRIMARY KEY, email text);\n',
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

function init(flags: Partial<InitFlags>) {
  const io = { out: '', err: '' };
  const code = runInitCommand(
    '.',
    { dryRun: false, force: false, ...flags },
    { stdout: (t) => (io.out += t), stderr: (t) => (io.err += t), cwd: dir, env: {} },
  );
  return { code, ...io };
}
const WORKFLOW = join('.github', 'workflows', 'stonekeep.yml');

describe('init from the pilot kit', () => {
  it('writes no CI file by itself, says why, and names the files of the kit', () => {
    mkdirSync(join(dir, '.github'));
    const r = init({ kit: true });
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, WORKFLOW))).toBe(false);
    expect(r.out).toContain('! Ten program pochodzi z zestawu pilotażowego');
    expect(r.out).toMatch(
      /Gotowe\. Do planu usunięcia potrzebne jest teraz tylko: stonekeep(?:\.cmd)? setup --offline\n+Co dalej/,
    );
    expect(r.out).toContain('ci/github.yml i ci/gitlab.yml');
    // it did not look for GitHub, so it may not say that it found none, nor advise the file that fails
    expect(r.out).not.toContain('Nie wykryto GitHub ani GitLab');
    expect(r.out).not.toMatch(/init --ci github/);
  });

  it('asked for the file, it writes it with the warning inside, and says the same after the files', () => {
    const r = init({ kit: true, ci: 'github' });
    expect(r.code).toBe(0);
    const text = readFileSync(join(dir, WORKFLOW), 'utf8');
    expect(text).toContain(`# Uwaga: to zadanie pobiera ${CI_PACKAGE} z npm`);
    expect(text).toContain('# Wtedy użyj pliku ci/github.yml z zestawu');
    // still the same job: the comment changes nothing that runs
    expect(parseYaml(text)).toEqual(parseYaml(githubWorkflow('', 'pl', '', 'main', false)));
    expect(r.out).toContain(`Uwaga: zapisane zadanie CI pobiera ${CI_PACKAGE} z npm`);
    expect(r.out).toContain('Wtedy użyj pliku ci/github.yml z zestawu');
    // a second run finds its own file whole and does not "repair" it
    expect(planWorkflow(dir, '', 'pl', 'main', true).kind).toBe('covered');
  });

  it('the job for GitLab carries the same warning and stays valid YAML', () => {
    const r = init({ kit: true, ci: 'gitlab' });
    expect(r.out).toContain('\n  # Wtedy użyj pliku ci/gitlab.yml z zestawu');
    expect(r.out).toContain(
      'Wtedy użyj pliku ci/gitlab.yml z zestawu: instaluje Stonekeep z pliku ZIP',
    );
    expect(parseYaml(gitlabJob('', '', 'pl', true))).toEqual(
      parseYaml(gitlabJob('', '', 'pl', false)),
    );
    expect(gitlabJob('', '', 'en', true)).toContain('# Then use ci/gitlab.yml of the kit');
  });
});

describe('init from npm', () => {
  it('says nothing about a kit, in the file or after it', () => {
    const r = init({ kit: false, ci: 'github' });
    expect(r.code).toBe(0);
    const text = readFileSync(join(dir, WORKFLOW), 'utf8');
    expect(text).toBe(githubWorkflow('', 'pl', '', 'main', false));
    for (const said of [text, r.out, gitlabJob('', '', 'pl', false)])
      expect(/.*(?:zestawu|pilotaż|E404).*/i.exec(said)?.[0]).toBeUndefined();
  });

  it('without a repository it still says that nothing was detected', () => {
    const r = init({ kit: false });
    expect(r.out).toContain('Nie wykryto GitHub ani GitLab');
    expect(r.out).not.toContain('zestawu pilotażowego');
  });

  it('asked for no CI, a kit warns about no file it did not write, and advises none that fails', () => {
    const r = init({ kit: true, ci: 'none' });
    expect(r.out).toContain('ci/github.yml i ci/gitlab.yml');
    expect(r.out).not.toContain('Uwaga: zapisane zadanie CI');
    expect(r.out).not.toMatch(/init --ci github/);
  });
});

describe('what a kit promises about CI', () => {
  const GUARDED = 'dostanie czerwoną kontrolę';
  const repository = (): void => {
    for (const args of [
      ['init', '-q', '-b', 'main'],
      ['add', '-A'],
    ])
      execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'a'],
      { cwd: dir, stdio: 'ignore' },
    );
  };

  it('init: no red check is promised for a job that fetches a version npm may not have', () => {
    repository();
    const kit = init({ kit: true, ci: 'github' });
    expect(kit.out).toContain(`! Uwaga: zapisane zadanie CI pobiera ${CI_PACKAGE} z npm`);
    expect(kit.out).not.toContain(GUARDED);
  });

  it('init outside of a kit promises it as before', () => {
    repository();
    const plain = init({ kit: false, ci: 'github' });
    expect(plain.out).toContain(GUARDED);
    expect(plain.out).not.toContain('zestawu');
  });

  it('porady: a kit names its own jobs, and the program from npm advises init as before', () => {
    init({ kit: true });
    const advise = (kit: boolean): string => {
      let out = '';
      runAdviceCommand(
        '.',
        { strict: false, kit },
        { stdout: (t) => (out += t), stderr: () => undefined, cwd: dir, env: {} },
      );
      return out;
    };
    const fromKit = advise(true);
    expect(fromKit).toContain('Brak automatycznej kontroli w CI');
    expect(KIT_CI_ACTION.pl).toContain('użyj gotowego zadania z folderu ci zestawu (ci/github.yml');
    expect(fromKit).toContain('użyj gotowego zadania z folderu ci zestawu (ci/github.yml');
    expect(fromKit).not.toContain('Dodaj workflow:');
    const fromNpm = advise(false);
    expect(fromNpm).toContain('Dodaj workflow:');
    expect(fromNpm).not.toContain('zestawu pilotażowego');
  });
});
