/** Which project of a repository does its CI check? Read from the text of the workflow files. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { StonekeepError } from '@stonekeep/core/scan';
import { aheadOf, fromKit, NEXT_RELEASE, versionFor } from './hint.js';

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

/**
 * One version for the whole team: a new one is a change of this file, which somebody decides about. It
 * has to know `pr`, the newest command of the job, or every change would be red for the wrong reason.
 */
/** The name of the package on npm, in one place for every job file that the program writes. */
export const CI_PACKAGE_NAME = '@stonekeep/cli';
const CLI = `${CI_PACKAGE_NAME}@${versionFor('pr')}`;
/** Said in the file while the job names a version newer than this program, which npm may not have yet. */
const waitsFor = (lang: CiLang, indent: string): string =>
  !aheadOf('pr')
    ? ''
    : `${indent}# ${
        lang === 'pl'
          ? `Stonekeep: pr działa od wersji ${NEXT_RELEASE}. Dopóki nie ma jej w npm, to zadanie kończy się błędem pobierania, a nie oceną zmiany.`
          : `Stonekeep: pr needs ${NEXT_RELEASE}. Until it is on npm, this job fails to download it instead of judging the change.`
      }\n`;
/** The package and version that the written job fetches from npm. */
export const CI_PACKAGE = CLI;
/**
 * Said in a file that a program of the pilot kit writes: the job fetches from npm, and the kit is not
 * what npm has. The kit brings jobs of its own, which install from its ZIP.
 */
const fromKitNote = (lang: CiLang, indent: string, file: 'github' | 'gitlab'): string =>
  (lang === 'pl'
    ? [
        `Uwaga: to zadanie pobiera ${CLI} z npm, a zapisał je program z zestawu pilotażowego.`,
        'Gdy npm nie ma tej wersji, zadanie kończy się błędem pobierania (E404 albo ETARGET), a nie oceną zmiany.',
        `Wtedy użyj pliku ci/${file}.yml z zestawu: instaluje Stonekeep z pliku ZIP, a kroki są na jego początku.`,
      ]
    : [
        `Note: this job fetches ${CLI} from npm, and a program of the pilot kit wrote it.`,
        'When npm does not have that version, the job fails to download it (E404 or ETARGET) instead of judging the change.',
        `Then use ci/${file}.yml of the kit: it installs Stonekeep from the ZIP, and its steps are at its top.`,
      ]
  )
    .map((line) => `${indent}# ${line}\n`)
    .join('');
/**
 * `pr` reads TypeScript with the compiler of TypeScript, which Stonekeep does not bring along. One
 * version, the one Stonekeep is tested with: a range would run whatever was published that day.
 */
const WITH_TYPESCRIPT = `npx --yes -p ${CLI} -p typescript@5.9.3 stonekeep`;
/** The commit of v4.4.0, the same as in action.yml. A tag can be moved to other code, a commit cannot. */
export const SETUP_NODE = 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0';

/** A command as a YAML value: a block when the path needs quotes. */
function commandYaml(command: string, path: string, indent: string, options = ''): string {
  const word = path === '' ? '' : ` ${argument(path)}`;
  const line = `${command}${word}${options}`;
  return word.startsWith(" '") ? `|\n${indent}${line}` : line;
}

/** Written by an older `init`: it takes whatever version is the newest, or does not judge the change. */
export const isOldWorkflow = (text: string): boolean =>
  /@stonekeep\/cli(?!@)/.test(text) || !/stonekeep\s+pr\s/.test(text);

const slug = (path: string): string =>
  path
    .replace(/[łŁ]/g, 'l')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'projekt';

/** The name of a branch as an entry of `branches:`, where `+` and `!` are part of a pattern. */
function branchYaml(branch: string): string {
  if (/^[A-Za-z][\w/-]*$/.test(branch) && !/^(?:true|false|null|yes|no|on|off|y|n)$/i.test(branch))
    return branch;
  return JSON.stringify(branch.replace(/[+!?*[\]\\]/g, '\\$&'));
}

/** `branch`: the default branch of the repository, whose state is checked after every merge. */
export function githubWorkflow(
  projectPath: string,
  lang: CiLang,
  suffix = '',
  branch = 'main',
  kit: boolean = fromKit(),
): string {
  const comment =
    lang === 'pl'
      ? '# Stonekeep: blokuje PR, który dodaje dane osobowe bez wpisu w mapie danych (RODO).'
      : '# Stonekeep: blocks a PR that adds personal data without a datamap entry (GDPR).';
  return `${comment}
${waitsFor(lang, '')}${kit ? fromKitNote(lang, '', 'github') : ''}name: ${suffix === '' ? 'Stonekeep' : JSON.stringify(`Stonekeep: ${projectPath}`)}
on:
  pull_request:
  push:
    branches: [${branchYaml(branch)}]
permissions:
  contents: read
jobs:
  pii-check${suffix}:
    runs-on: ubuntu-latest
    steps:
${
  lang === 'pl'
    ? `      # v4 to znacznik, który właściciel akcji może przestawić na inny kod. Żeby go przypiąć, wpisz zamiast v4
      # pełny skrót commitu wydania z github.com/actions/checkout/releases, tak jak niżej przy setup-node.`
    : `      # v4 is a tag, which the owner of the action can move to other code. To pin it, write the full commit hash
      # of a release from github.com/actions/checkout/releases instead of v4, as setup-node has below.`
}
      - uses: actions/checkout@v4
        with:
          persist-credentials: false # ${lang === 'pl' ? 'kolejne kroki nie potrzebują tokenu' : 'the next steps need no token'}
          fetch-depth: 0 # ${lang === 'pl' ? 'pr porównuje z gałęzią docelową' : 'pr compares with the target branch'}
      - uses: ${SETUP_NODE}
        with:
          node-version: 22
      - run: ${commandYaml(`npx --yes ${CLI} check`, projectPath, '          ')}
      - if: github.event_name == 'pull_request'
        run: ${commandYaml(`${WITH_TYPESCRIPT} pr`, projectPath, '          ', ' --base "origin/$GITHUB_BASE_REF" --format github')}
`;
}

/** `existing`: the text of `.gitlab-ci.yml`, where a job of another project may hold the name. */
export function gitlabJob(
  projectPath: string,
  existing = '',
  lang: CiLang = 'pl',
  kit: boolean = fromKit(),
): string {
  return `stonekeep${/^stonekeep:/m.test(existing) ? `-${slug(projectPath)}` : ''}:
  image: node:22
${waitsFor(lang, '  ')}${kit ? fromKitNote(lang, '  ', 'gitlab') : ''}  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: 0
  script:
    - ${commandYaml(`npx --yes ${CLI} check`, projectPath, '      ')}
    - ${commandYaml(`${WITH_TYPESCRIPT} pr`, projectPath, '      ', ' --base "$CI_MERGE_REQUEST_DIFF_BASE_SHA" --zapisz gitlab=gl-code-quality.json')}
  artifacts:
    when: always
    reports:
      codequality: gl-code-quality.json
`;
}

export type WorkflowPlan =
  /** Nothing checks this project: write the file. */
  | { kind: 'create'; file: string; content: string }
  /** The file is the beginning of what `init` writes: a stopped run left it. */
  | { kind: 'repair'; file: string; content: string }
  /** A workflow checks this project already. `content`: what `--force` may replace it with. */
  | { kind: 'covered'; file: string; content?: string; old?: boolean }
  /** A workflow runs Stonekeep, but for which folder is not in its text. */
  | { kind: 'unclear'; file: string }
  /** `stonekeep.yml` exists and does not run the check. Somebody may have wanted that. */
  | { kind: 'other'; file: string; content: string };

const unix = (text: string): string => text.replace(/\r\n/g, '\n');

export function planWorkflow(
  repo: string,
  projectPath: string,
  lang: CiLang,
  branch = 'main',
  kit: boolean = fromKit(),
): WorkflowPlan {
  const dir = join(repo, '.github', 'workflows');
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /\.ya?ml$/.test(f))
        .sort()
    : [];
  const texts = new Map(names.map((f) => [f, unix(readFileSync(join(dir, f), 'utf8'))]));
  const suffixes = (file: string): string => /^stonekeep(-.+)?\.yml$/.exec(file)?.[1] ?? '';
  const expected = (file: string, l: CiLang = lang): string =>
    githubWorkflow(projectPath, l, suffixes(file), branch, kit);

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
      ...(ours ? { content: expected(name), old: isOldWorkflow(text) } : {}),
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
