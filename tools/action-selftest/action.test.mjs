/**
 * The action's own script, run the way the runner runs it, with a stand-in for the CLI that only
 * writes down its arguments. No network, no build. Also: every workflow parses and keeps the
 * permissions the self-test promises.
 *
 *   node --test tools/action-selftest/action.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// The YAML library that the packages use; the root of the repository has none of its own.
const { parse } = createRequire(join(ROOT, 'packages/core/package.json'))('yaml');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const action = parse(read('action.yml'));
const step = action.runs.steps.find((s) => s.id === 'check');
const temps = [];
after(() => temps.forEach((t) => rmSync(t, { recursive: true, force: true })));

/** What `${{ inputs.x }}` becomes in `env:` of the step. */
function envOf(inputs) {
  const defaults = Object.fromEntries(
    Object.entries(action.inputs).map(([name, i]) => [name, String(i.default ?? '')]),
  );
  const given = { ...defaults, ...inputs };
  return Object.fromEntries(
    Object.entries(step.env).map(([key, expression]) => {
      const name = /inputs\.([\w-]+)/.exec(expression)[1];
      return [key, given[name]];
    }),
  );
}

/** Runs the script of the step. `exit` is what the stand-in CLI answers to `check`. */
function runAction(inputs, { exit = 0, base = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-action-'));
  temps.push(dir);
  const calls = join(dir, 'calls.txt');
  const cli = join(dir, 'stonekeep-stand-in');
  writeFileSync(
    cli,
    `#!/usr/bin/env bash\necho "$*" >> "${calls.replaceAll('\\', '/')}"\n` +
      `case "$*" in *"--format sarif"*) echo '{"version":"2.1.0"}' ;; *"--format markdown"*) echo '## Stonekeep summary' ;; esac\n` +
      `exit ${base ? exit : 0}\n`,
  );
  chmodSync(cli, 0o755);
  writeFileSync(join(dir, 'script.sh'), step.run);
  const out = join(dir, 'output.txt');
  const summary = join(dir, 'summary.md');
  writeFileSync(out, '');
  writeFileSync(summary, '');
  const wanted = inputs.cli === 'STAND-IN' ? { ...inputs, cli: cli.replaceAll('\\', '/') } : inputs;
  const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', 'script.sh'], {
    cwd: dir,
    env: { ...process.env, ...envOf(wanted), GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary },
    encoding: 'utf8',
  });
  const read2 = (f) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return '';
    }
  };
  return {
    code: r.status,
    stderr: r.stderr,
    calls: read2(calls).split('\n').filter(Boolean),
    output: read2(out),
    summary: read2(summary),
    files: readdirSync(dir),
    dir,
  };
}
const bash = spawnSync('bash', ['-c', 'true']).status === 0;

describe('action.yml', { skip: !bash && 'bash is not available' }, () => {
  it('runs the executable it is given, not npx, once per format', () => {
    const r = runAction({ cli: 'STAND-IN', path: 'shop' });
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(r.calls, ['check shop --format sarif', 'check shop --format github']);
    assert.match(r.output, /sarif-file=stonekeep\.sarif/);
    assert.ok(r.files.includes('stonekeep.sarif'));
    assert.equal(JSON.parse(readFileSync(join(r.dir, 'stonekeep.sarif'), 'utf8')).version, '2.1.0');
  });

  it('passes strict, allow-incomplete and base on, and writes the review summary', () => {
    const r = runAction({
      cli: 'STAND-IN',
      strict: 'true',
      'allow-incomplete': 'true',
      base: 'origin/main',
    });
    assert.equal(r.code, 0, r.stderr);
    const flags = '--strict --allow-incomplete --base origin/main';
    assert.deepEqual(r.calls, [
      `check . --format markdown ${flags}`,
      `check . --format sarif ${flags}`,
      `check . --format github ${flags}`,
    ]);
    assert.match(r.summary, /Stonekeep summary/);
  });

  it('leaves out the SARIF file when it is not wanted, and does not review without base', () => {
    const r = runAction({ cli: 'STAND-IN', sarif: 'false' });
    assert.deepEqual(r.calls, ['check . --format github']);
    assert.equal(r.summary, '');
    assert.ok(!r.files.includes('stonekeep.sarif'));
    assert.equal(r.output, '');
  });

  it('fails with the exit code of the final check, after the SARIF and the summary', () => {
    const r = runAction({ cli: 'STAND-IN', base: 'main' }, { exit: 1 });
    assert.equal(r.code, 1);
    assert.equal(r.calls.length, 3);
    assert.match(r.output, /sarif-file=stonekeep\.sarif/);
  });

  it('refuses an option where a git ref or an executable is expected, before running anything', () => {
    for (const inputs of [{ base: '--output=x' }, { cli: '--version' }]) {
      const r = runAction(inputs);
      assert.equal(r.code, 2, JSON.stringify(inputs));
      assert.match(r.stderr, /must be/);
      assert.deepEqual(r.calls, []);
    }
  });

  it('without cli, goes to the published package at the version asked for', () => {
    assert.match(step.run, /npx --yes "@stonekeep\/cli@\$KS_VERSION" "\$@"/);
    assert.equal(action.inputs.cli.default, '');
  });

  it('runs by default the version it belongs to, never whatever is newest', () => {
    const { version } = JSON.parse(read('packages/cli/package.json'));
    assert.match(version, /^\d+\.\d+\.\d+/);
    assert.equal(action.inputs.version.default, version);
    const r = runAction({ version: '' }); // a variable that is not set
    assert.equal(r.code, 2);
    assert.match(r.stderr, /version must not be empty/);
  });
});

describe('workflows', () => {
  const files = readdirSync(join(ROOT, '.github/workflows')).filter((f) => f.endsWith('.yml'));
  for (const file of files) {
    it(`${file} is valid YAML with a name, triggers and jobs`, () => {
      const y = parse(read(`.github/workflows/${file}`));
      assert.equal(typeof y.name, 'string');
      assert.ok(y.on, 'on');
      assert.ok(Object.keys(y.jobs).length > 0, 'jobs');
    });
  }

  const selftest = parse(read('.github/workflows/action-selftest.yml'));
  it('the self-test keeps read-only permissions, which one of its steps checks', () => {
    assert.deepEqual(selftest.permissions, { contents: 'read' });
    assert.match(
      read('.github/workflows/action-selftest.yml'),
      /^permissions:\n {2}contents: read\n/m,
    );
  });

  it('a pull request that changes the CLI runs the self-test, and the base check uses that CLI', () => {
    const paths = selftest.on.pull_request.paths;
    for (const p of ['packages/**', 'action.yml', 'tools/action-selftest/**'])
      assert.ok(paths.includes(p), `${p} is not in paths`);
    const using = (job) =>
      selftest.jobs[job].steps.some(
        (s) => s.uses === './' && /steps\.local\.outputs\.cli/.test(String(s.with?.cli)),
      );
    assert.ok(using('selftest-local'), 'selftest-local');
    assert.ok(using('selftest-base'), 'selftest-base');
  });

  it('the published version stays checked, with and without base', () => {
    const published = (job) =>
      selftest.jobs[job].steps.some((s) => s.uses === './' && s.with?.cli === undefined);
    assert.ok(published('selftest'), 'selftest');
    // Between the commit with a new version and its publication, npm does not have the default yet.
    const { version } = selftest.jobs.selftest.steps.find((s) => s.uses === './').with;
    assert.match(version, /refs\/tags\/v'\) && '\d+\.\d+\.\d+[^']*' \|\| 'latest'/);
    assert.ok(version.includes(`'${action.inputs.version.default}'`));
    assert.ok(published('selftest-base-published'), 'selftest-base-published');
  });

  it('the published base check never passes without checking: it runs only on demand or on a v* tag', () => {
    const job = selftest.jobs['selftest-base-published'];
    assert.match(String(job.if), /workflow_dispatch/);
    assert.match(String(job.if), /refs\/tags\/v/);
    assert.ok('workflow_dispatch' in selftest.on, 'workflow_dispatch trigger');
    assert.ok(selftest.on.push.tags.includes('v*'), 'v* tag trigger');
    // no step of the job may be skipped by a condition: when it runs, every check runs
    for (const s of job.steps)
      assert.equal(s.if, undefined, `conditional step ${s.name ?? s.uses}`);
  });
});
