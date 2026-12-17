/** Which project of a repository does its CI check? Read from the text of the workflow files. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { StonekeepError } from '@stonekeep/core';

export type CiLang = 'pl' | 'en';

/** A project path inside the repository, `''` for its root, or `undefined`: the text does not say. */
type Checked = string | undefined;

const VALUE_FLAGS = new Set(['-c', '--config', '-d', '--datamap', '--format', '--base']);
const clean = (path: string): string => {
  const p = posix.normalize(path.trim() === '' ? '.' : path.trim()).replace(/\/$/, '');
  return p === '.' ? '' : p;
};

/** Words of a shell command up to its end. `undefined` stands for a word with a variable. */
function words(text: string): (string | undefined)[] {
  const out: (string | undefined)[] = [];
  for (const m of text.matchAll(/((?:'[^']*'|"[^"]*"|\\.|[^\s'"\\;&|<>])+)|([;&|<>])/g)) {
    if (m[2] !== undefined) break;
    const raw = m[1] ?? '';
    const literal = raw.replace(/'[^']*'/g, '');
    if (/\$/.test(literal) || /\$\{\{/.test(raw)) out.push(undefined);
    else
      out.push(
        raw.replace(/'([^']*)'|"([^"]*)"|\\(.)/g, (_, a, b, c) => String(a ?? b ?? c ?? '')),
      );
  }
  return out;
}

export function checkedPaths(text: string): Checked[] {
  const lines = text.split(/\r?\n/).map((l) => (/^\s*#/.test(l) ? '' : l));
  const found: Checked[] = [];
  lines.forEach((line, i) => {
    const command =
      /(?:@stonekeep\/cli(?:@[^\s'"]+)?|(?:^|[\s/])stonekeep)\s+check(?=\s|$)(.*)$/.exec(line);
    if (command) {
      const args = words(command[1] ?? '');
      let path: Checked = '';
      for (let k = 0; k < args.length; k++) {
        const word = args[k];
        if (word !== undefined && VALUE_FLAGS.has(word)) k++;
        else if (word?.startsWith('-')) continue;
        else {
          path = word === undefined ? undefined : clean(word);
          break;
        }
      }
      found.push(path);
      return;
    }
    if (/^\s*(?:-\s+)?uses:\s*['"]?stonekeep-pl\/stonekeep@/.test(line)) {
      // inputs of this step: up to the next step
      const rest = lines.slice(i + 1);
      const end = rest.findIndex((l) => /^\s*-\s/.test(l));
      const path = /^\s*path:\s*(.+)$/m.exec(
        rest.slice(0, end === -1 ? undefined : end).join('\n'),
      );
      const value = path?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
      found.push(value === undefined ? '' : /\$\{\{/.test(value) ? undefined : clean(value));
    }
  });
  // the command then runs in a folder this function does not follow
  return /^\s*working-directory:/m.test(lines.join('\n')) ? found.map(() => undefined) : found;
}

/** One word for the shell and for YAML. A plain path stays as it is. */
function argument(path: string): string {
  if (/[\r\n]|\$\{\{/.test(path))
    throw new StonekeepError(
      'CONFIG',
      'the folder name holds a line break or "${{", which GitHub would run as an expression. Rename the folder. Nothing was written',
    );
  const safe = path.startsWith('-') ? `./${path}` : path;
  return /^[\w./@-]+$/.test(safe) ? safe : `'${safe.replace(/'/g, `'\\''`)}'`;
}

/** `npx ... check path` as a YAML value: a block when the path needs quotes. */
function commandYaml(path: string, indent: string): string {
  if (path === '') return 'npx --yes @stonekeep/cli check';
  const word = argument(path);
  const command = `npx --yes @stonekeep/cli check ${word}`;
  return word.startsWith("'") ? `|\n${indent}${command}` : command;
}

const slug = (path: string): string =>
  path
    .replace(/[łŁ]/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'projekt';

export function githubWorkflow(projectPath: string, lang: CiLang, suffix = ''): string {
  const comment =
    lang === 'pl'
      ? '# Stonekeep: blokuje PR, który dodaje dane osobowe bez wpisu w mapie danych (RODO).'
      : '# Stonekeep: blocks a PR that adds personal data without a datamap entry (GDPR).';
  return `${comment}
name: ${suffix === '' ? 'Stonekeep' : JSON.stringify(`Stonekeep: ${projectPath}`)}
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  pii-check${suffix}:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: ${commandYaml(projectPath, '          ')}
`;
}

/** `existing`: the text of `.gitlab-ci.yml`, where a job of another project may hold the name. */
export function gitlabJob(projectPath: string, existing = ''): string {
  return `stonekeep${/^stonekeep:/m.test(existing) ? `-${slug(projectPath)}` : ''}:
  image: node:20
  script:
    - ${commandYaml(projectPath, '      ')}
`;
}

export type WorkflowPlan =
  /** Nothing checks this project: write the file. */
  | { kind: 'create'; file: string; content: string }
  /** The file is the beginning of what `init` writes: a stopped run left it. */
  | { kind: 'repair'; file: string; content: string }
  /** A workflow checks this project already. `content`: what `--force` may replace it with. */
  | { kind: 'covered'; file: string; content?: string }
  /** A workflow runs Stonekeep, but for which folder is not in its text. */
  | { kind: 'unclear'; file: string }
  /** `stonekeep.yml` exists and does not run the check. Somebody may have wanted that. */
  | { kind: 'other'; file: string; content: string };

const unix = (text: string): string => text.replace(/\r\n/g, '\n');

export function planWorkflow(repo: string, projectPath: string, lang: CiLang): WorkflowPlan {
  const dir = join(repo, '.github', 'workflows');
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /\.ya?ml$/.test(f))
        .sort()
    : [];
  const texts = new Map(names.map((f) => [f, unix(readFileSync(join(dir, f), 'utf8'))]));
  const suffixes = (file: string): string => /^stonekeep(-.+)?\.yml$/.exec(file)?.[1] ?? '';
  const expected = (file: string, l: CiLang = lang): string =>
    githubWorkflow(projectPath, l, suffixes(file));

  const own = `stonekeep-${slug(projectPath)}`;
  for (const [name, text] of texts) {
    if (name !== 'stonekeep.yml' && !(name.startsWith(own) && projectPath !== '')) continue;
    for (const l of ['pl', 'en'] as const) {
      const whole = expected(name, l);
      if (text !== whole && whole.startsWith(text))
        return { kind: 'repair', file: join(dir, name), content: whole };
    }
  }
  for (const [name, text] of texts) {
    const paths = checkedPaths(text);
    if (!paths.includes(projectPath)) continue;
    const ours = /^stonekeep(-.+)?\.yml$/.test(name) && paths.length === 1;
    return {
      kind: 'covered',
      file: join(dir, name),
      ...(ours ? { content: expected(name) } : {}),
    };
  }
  const unclear = [...texts].find(([, text]) => checkedPaths(text).includes(undefined));
  if (unclear) return { kind: 'unclear', file: join(dir, unclear[0]) };

  const main = texts.get('stonekeep.yml');
  if (main === undefined)
    return {
      kind: 'create',
      file: join(dir, 'stonekeep.yml'),
      content: expected('stonekeep.yml'),
    };
  if (checkedPaths(main).length === 0)
    return { kind: 'other', file: join(dir, 'stonekeep.yml'), content: expected('stonekeep.yml') };
  let name = `${own}.yml`;
  for (let n = 2; texts.has(name); n++) name = `${own}-${n}.yml`;
  return { kind: 'create', file: join(dir, name), content: expected(name) };
}

/** Does the CI of this repository check the project? `unclear` when its text does not say. */
export function ciChecks(repo: string, projectPath: string): 'yes' | 'no' | 'unclear' {
  const dir = join(repo, '.github', 'workflows');
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /\.ya?ml$/.test(f))
        .map((f) => join(dir, f))
    : [];
  const gitlab = join(repo, '.gitlab-ci.yml');
  if (existsSync(gitlab)) files.push(gitlab);
  const paths = files.flatMap((f) => checkedPaths(readFileSync(f, 'utf8')));
  return paths.includes(projectPath) ? 'yes' : paths.includes(undefined) ? 'unclear' : 'no';
}
