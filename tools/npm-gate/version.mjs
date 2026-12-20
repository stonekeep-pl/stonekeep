/**
 * The second half of the gate before `npm publish`: is this a new version, written down?
 *
 *   node tools/npm-gate/version.mjs [--registry <url>]
 *
 * All public packages have one version; it is also in packages/core/src/version.ts (what `--version`
 * prints), in action.yml (what the action runs), in the tag (`npm-v1.2.3`, when a tag started the workflow) and as a section with text in
 * CHANGELOG.md; and npm has none of them yet. Only reads, sends nothing but package names.
 * An answer other than "found" or "not found" fails: not knowing is not a yes. Exit 0 or 1.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packageUrl } from './registry-url.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8');
const option = process.argv.indexOf('--registry');
const registry = (option === -1 ? 'https://registry.npmjs.org' : process.argv[option + 1]).replace(
  /\/$/,
  '',
);

let failed = 0;
function check(name, ok, why) {
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `: ${why}`}\n`);
  if (!ok) failed++;
}

const packages = readdirSync(`${ROOT}packages`)
  .map((dir) => JSON.parse(read(`packages/${dir}/package.json`)))
  .filter((m) => m.private !== true);
const version = packages.find((m) => m.name === '@stonekeep/cli').version;
const others = packages.filter((m) => m.version !== version);
check(
  `all ${packages.length} packages are ${version}`,
  others.length === 0,
  others.map((m) => `${m.name} is ${m.version}`).join(', '),
);

const printed = /VERSION = '([^']+)'/.exec(read('packages/core/src/version.ts'))?.[1];
check('`stonekeep --version` prints it', printed === version, `version.ts says ${printed}`);

const action = /^ {2}version:\n(?: {4}.*\n)*? {4}default: '([^']+)'/m.exec(read('action.yml'))?.[1];
check('the GitHub Action runs it', action === version, `action.yml says ${action}`);

const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
if (tag !== undefined)
  check('the tag names it', tag === `npm-v${version}`, `the tag is ${tag}, not npm-v${version}`);

const sections = read('CHANGELOG.md').split(/^## /m);
const section = sections.find((s) => s.split('\n')[0].trim().split(' ')[0] === version);
check(
  'CHANGELOG.md has a section for it',
  section !== undefined && section.split('\n').slice(1).join('').trim() !== '',
  `there is no "## ${version}" with text below it`,
);

for (const { name } of packages) {
  let answer;
  try {
    const response = await globalThis.fetch(packageUrl(registry, name), {
      signal: globalThis.AbortSignal.timeout(30_000),
    });
    if (response.status === 404) answer = { versions: {} };
    else if (response.ok) answer = await response.json();
    else answer = `npm answered ${response.status}`;
  } catch (error) {
    answer = `npm gave no answer (${error instanceof Error ? error.message : 'unknown'})`;
  }
  check(
    `npm does not have ${name}@${version}`,
    typeof answer !== 'string' && answer.versions?.[version] === undefined,
    typeof answer === 'string'
      ? answer
      : 'it does. A published version cannot be replaced. If a release stopped half way, publish the missing packages by hand',
  );
}
process.exitCode = failed === 0 ? 0 : 1;
