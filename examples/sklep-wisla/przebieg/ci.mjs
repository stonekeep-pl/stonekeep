// Runs the CI files of a client on this computer. NO CLOUD RUNNER TAKES PART.
//
// What is real: the committed CI file, a fresh clone of what was pushed, the scripts of its steps in bash
// with `-e -o pipefail`, the variables a pull or merge request gets, the action of this repository, the
// exit codes and the files. What is replaced: the container, `actions/checkout` and `setup-node` (the clone
// and the Node of this computer), `npm ci`, and `npx`, which leads to the CLI built here instead of npm.
//
// It knows only what the two files of the example use. Anything else stops it: a step that is silently
// left out would look like a passed check.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = join(ROOT, 'packages/cli/bin/stonekeep.js');
// The YAML library that the packages use; the root of the repository has none of its own.
const { parse } = createRequire(join(ROOT, 'packages/core/package.json'))('yaml');
const posix = (path) => path.replaceAll('\\', '/');
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** `npx stonekeep …` and `npm ci`, as the job calls them. Everything else they refuse. */
function standIns(dir) {
  mkdirSync(dir, { recursive: true });
  const script = (name, body) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  const run = `exec ${quote(posix(process.execPath))} ${quote(posix(CLI))} "$@"`;
  script('stonekeep', run);
  script(
    'npx',
    // `-p <package>` names what npx installs; here it only has to be one of the two we use.
    `[ "$1" = --yes ] && shift\nwhile [ "$1" = -p ]; do case "$2" in @stonekeep/cli@*|typescript@5*) shift 2 ;; *) echo "npx -p $2: nieznany pakiet" >&2; exit 127 ;; esac; done\ncase "$1" in stonekeep|@stonekeep/cli|@stonekeep/cli@*) shift; ${run} ;; esac\n` +
      `echo "npx $1: w tym przebiegu działa tylko stonekeep" >&2; exit 127`,
  );
  script(
    'npm',
    `[ "$1" = ci ] && { echo "npm ci: pominięte, używam zbudowanego CLI"; exit 0; }\necho "npm $1: nieobsługiwane" >&2; exit 127`,
  );
}

/** Only the expressions the example uses. An unknown one stops the run instead of becoming empty. */
const expand = (text, values) =>
  String(text).replace(/\$\{\{\s*([\w.-]+)\s*\}\}/g, (all, name) => {
    if (!Object.hasOwn(values, name)) throw new Error(`nieobsługiwane wyrażenie: ${all}`);
    return values[name];
  });

function runner({ bash, env }) {
  const tools = mkdtempSync(join(tmpdir(), 'stonekeep-ci-'));
  standIns(tools);
  const path = [tools, env.PATH ?? env.Path].filter(Boolean).join(delimiter);
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !/^path$/i.test(name)));
  return {
    cli: posix(join(tools, 'stonekeep')),
    /** One script, the way both systems run it: the first failing command ends it. */
    script(text, cwd, extra) {
      const file = join(tools, 'krok.sh');
      writeFileSync(file, text);
      const r = spawnSync(bash, ['--noprofile', '--norc', '-e', '-o', 'pipefail', posix(file)], {
        cwd,
        encoding: 'utf8',
        maxBuffer: 2 ** 26,
        env: { ...clean, PATH: path, CI: 'true', ...extra },
      });
      if (r.error) throw r.error;
      return { code: r.status, text: `${r.stdout}${r.stderr}` };
    },
    end: () => rmSync(tools, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** The first step that fails ends the job; `code` is its exit code. */
const result = (steps) => ({ code: steps.find((s) => s.code !== 0)?.code ?? 0, steps });

/** The step `check` of the published action, taken from this repository, with a local build as `cli`. */
function actionStep(given, values, cli) {
  const action = parse(readFileSync(join(ROOT, 'action.yml'), 'utf8'));
  const step = action.runs.steps.find((s) => s.id === 'check');
  const inputs = {};
  for (const [name, input] of Object.entries(action.inputs))
    inputs[`inputs.${name}`] = String(input.default ?? '');
  for (const [name, value] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(inputs, `inputs.${name}`))
      throw new Error(`akcja nie zna ustawienia ${name}`);
    inputs[`inputs.${name}`] = expand(value, values);
  }
  inputs['inputs.cli'] = cli; // a path: the script has a function of the name `stonekeep`
  const env = Object.fromEntries(
    Object.entries(step.env).map(([name, value]) => [name, expand(value, inputs)]),
  );
  return { script: step.run, env };
}

/**
 * `repo`: a fresh clone of the pushed branch. `base`: the branch the pull request goes into. `event`:
 * `pull_request` or `push`. Without `fetch-depth: 0` the caller gives a clone without history.
 */
export function runGithub({ repo, file, base, bash, env, event = 'pull_request' }) {
  const workflow = parse(readFileSync(join(repo, file), 'utf8'));
  if (!(event in (workflow.on ?? {})))
    throw new Error(
      `${file}: workflow nie działa dla ${event === 'pull_request' ? 'pull requestów' : `zdarzenia ${event}`}`,
    );
  const jobs = Object.values(workflow.jobs ?? {});
  if (jobs.length !== 1) throw new Error(`${file}: ten przebieg zna workflow z jednym zadaniem`);
  const summary = join(repo, '.git', 'podsumowanie-ci.md');
  const output = join(repo, '.git', 'wyjscie-ci.txt');
  writeFileSync(summary, '');
  writeFileSync(output, '');
  const github = {
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: event,
    GITHUB_BASE_REF: event === 'pull_request' ? base : '',
    GITHUB_STEP_SUMMARY: posix(summary),
    GITHUB_OUTPUT: posix(output),
  };
  const values = { 'github.base_ref': base };
  const steps = [];
  const ci = runner({ bash, env });
  try {
    for (const step of jobs[0].steps) {
      const name = step.name ?? step.uses ?? String(step.run).trim();
      if (step.if !== undefined) {
        const [, wanted] = /^github\.event_name == '(\w+)'$/.exec(step.if) ?? [];
        if (wanted === undefined) throw new Error(`${file}: nieobsługiwany warunek ${step.if}`);
        if (wanted !== event) continue;
      }
      if (/^actions\/(checkout|setup-node)@/.test(step.uses ?? '')) continue;
      if (step.uses === undefined) {
        steps.push({ name, ...ci.script(expand(step.run, values), repo, github) });
      } else if (/^stonekeep-pl\/stonekeep@/.test(step.uses)) {
        const own = actionStep(step.with, values, ci.cli);
        steps.push({ name, ...ci.script(own.script, repo, { ...github, ...own.env }) });
      } else throw new Error(`${file}: nieobsługiwana akcja ${step.uses}`);
      if (steps.at(-1).code !== 0) break;
    }
  } finally {
    ci.end();
  }
  return { ...result(steps), summary: readFileSync(summary, 'utf8') };
}

/** `baseSha`: where the branch began, as GitLab gives it for a merge request. */
export function runGitlab({ repo, file = '.gitlab-ci.yml', baseSha, bash, env }) {
  const pipeline = parse(readFileSync(join(repo, file), 'utf8'));
  const jobs = Object.entries(pipeline).filter(([, job]) => Array.isArray(job?.script));
  if (jobs.length !== 1) throw new Error(`${file}: ten przebieg zna plik z jednym zadaniem`);
  const [[name, job]] = jobs;
  const event = 'merge_request_event';
  const rules = (job.rules ?? []).map((r) => r.if);
  if (rules.length !== 1 || rules[0] !== `$CI_PIPELINE_SOURCE == "${event}"`)
    throw new Error(`${file}: zadanie ma działać dokładnie dla merge requestów`);
  const own = Object.entries(job.variables ?? {}).map(([k, v]) => [k, String(v)]);
  const ci = runner({ bash, env });
  try {
    const ran = ci.script(job.script.join('\n'), repo, {
      GITLAB_CI: 'true',
      CI_PIPELINE_SOURCE: event,
      CI_MERGE_REQUEST_DIFF_BASE_SHA: baseSha,
      ...Object.fromEntries(own),
    });
    const quality = job.artifacts?.reports?.codequality;
    const artifact = quality === undefined ? undefined : join(repo, quality);
    return {
      ...result([{ name, ...ran }]),
      artifact: artifact !== undefined && existsSync(artifact) ? artifact : undefined,
    };
  } finally {
    ci.end();
  }
}
