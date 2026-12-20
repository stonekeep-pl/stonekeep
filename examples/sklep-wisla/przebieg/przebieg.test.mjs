// The whole run from the built CLI, and the parts that could let it lie: the runner of the CI files and
// the search for words of the other client.
// Run: node --test examples/sklep-wisla/przebieg/przebieg.test.mjs   (needs pnpm install && pnpm build first)
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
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
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { FALA, WISLA, granica } from '../przebieg.mjs';
import { runGithub, runGitlab } from './ci.mjs';
import { findBash } from './srodowisko.mjs';

const PRZEBIEG = fileURLToPath(new URL('../przebieg.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'przebieg-test-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const put = (path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

describe('the CI files on this computer', () => {
  const bash = findBash();
  const { env } = process;
  let n = 0;
  const repo = (file, text) => {
    const name = `ci-${++n}`;
    put(`${name}/.git/HEAD`, '');
    put(`${name}/${file}`, text);
    return join(dir, name);
  };
  const github = (steps, on = 'pull_request:') => {
    const text = `on:\n  ${on}\njobs:\n  a:\n    steps:\n${steps.map((s) => `      - ${s}\n`).join('')}`;
    return runGithub({ repo: repo('w.yml', text), file: 'w.yml', base: 'main', bash, env });
  };
  const gitlab = (script, rule = '$CI_PIPELINE_SOURCE == "merge_request_event"') => {
    const text = `a:\n  rules:\n    - if: '${rule}'\n  script:\n${script.map((s) => `    - ${s}\n`).join('')}`;
    return runGitlab({ repo: repo('.gitlab-ci.yml', text), baseSha: 'abc', bash, env });
  };

  it('a failing step ends the job with its code; the next one does not run', () => {
    const r = github(['run: echo raz', 'run: exit 7', 'run: echo trzy']);
    assert.deepEqual([r.code, r.steps.map((s) => s.code)], [7, [0, 7]]);
    const g = gitlab(['exit 5', 'echo dalej']);
    assert.equal(g.code, 5);
    assert.doesNotMatch(g.steps[0].text, /dalej/);
  });

  it('a failure on the left of a pipe counts', () => {
    assert.notEqual(github(['run: "false | cat"']).code, 0);
    assert.notEqual(gitlab(['"false | cat"']).code, 0);
  });

  it('gives the variables of a pull and a merge request', () => {
    const r = github(['run: echo "${{ github.base_ref }} $GITHUB_EVENT_NAME"']);
    assert.match(r.steps[0].text, /main pull_request/);
    assert.match(gitlab(['echo "$CI_MERGE_REQUEST_DIFF_BASE_SHA"']).steps[0].text, /abc/);
  });

  it('stops at what it does not know, instead of leaving it out', () => {
    assert.throws(() => github(['uses: ktos/akcja@v1']), /nieobsługiwana akcja/);
    assert.throws(() => github(['run: echo ${{ secrets.X }}']), /nieobsługiwane wyrażenie/);
    assert.throws(() => github(['run: echo'], 'push:'), /nie działa dla pull requestów/);
    assert.throws(() => gitlab(['echo'], '$CI_COMMIT_TAG'), /dla merge requestów/);
    assert.throws(
      () => github(['{ uses: stonekeep-pl/stonekeep@v1, with: { nieznane: x } }']),
      /nie zna ustawienia/,
    );
  });

  it('npx starts only the program built here, never a download', () => {
    const r = gitlab(['npx stonekeep --version', 'npx cowsay']);
    assert.equal(r.code, 127);
    assert.match(r.steps[0].text, /^\d+\.\d+\.\d+/m);
    assert.match(r.steps[0].text, /działa tylko stonekeep/);
    assert.equal(gitlab(['npm install lodash']).code, 127);
  });
});

describe('the boundary between the clients', () => {
  const folder = (name, { wisla = '', fala = '' } = {}) => {
    for (const [k, more] of [
      [WISLA, wisla],
      [FALA, fala],
    ]) {
      put(`${name}/${k.id}/projekt/opis.md`, `${k.nazwa}\n${more}\n`);
      put(`${name}/${k.id}/do-panelu/a.json`, '{}');
    }
    return join(dir, name);
  };

  it('counts the files and passes when nothing crossed', () => {
    assert.equal(
      granica(folder('czysto'), () => ''),
      6,
    );
  });

  it('finds the other client in a file, in a file name and in the history', () => {
    const bad = /jest tu coś o innym kliencie/;
    assert.throws(() => granica(folder('a', { wisla: 'Bogumił Faliński' }), () => ''), bad);
    assert.throws(() => granica(folder('b', { fala: 'FV/WISLA/2026/0001' }), () => ''), bad);
    const out = folder('c');
    put(`c/${FALA.id}/raporty/sklep-wisla.txt`, '');
    assert.throws(() => granica(out, () => ''), bad);
    assert.throws(() => granica(folder('d'), (k) => (k === WISLA ? 'Falowo' : '')), bad);
  });

  it('finds the person in a file for the panel', () => {
    const out = folder('e');
    put(`e/${WISLA.id}/do-panelu/sprawa.json`, '"Teodozja Krzemieniecka"');
    assert.throws(() => granica(out, () => ''), /w pliku dla panelu nie ma danych osoby/);
  });
});

describe('przebieg.mjs', () => {
  const run = (...args) =>
    promisify(execFile)(process.execPath, [PRZEBIEG, ...args], { maxBuffer: 2 ** 24 }).catch(
      (e) => e,
    );

  it('one command takes two clients from a change to a report, and --reset removes it', async () => {
    const out = join(dir, 'wynik');
    const done = await run('--out', out);
    assert.equal(done.code, undefined, done.stderr);
    assert.match(done.stdout, /maszyny GitHuba i GitLaba NIE biorą udziału/);
    const wynik = JSON.parse(readFileSync(join(out, 'wynik.json'), 'utf8'));
    assert.equal(wynik.chmuroweRunnery, false);
    assert.deepEqual(
      wynik.kroki.map((k) => k.kod).filter((k) => k !== undefined),
      [1, 1, 1, 1, 1, 0, 0, 2, 0, 10, 1],
    );
    const again = await run('--out', out);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /nie jest pusty/);

    const moje = join(out, WISLA.id, 'raporty', 'moje.txt');
    writeFileSync(moje, 'x');
    const r = await run('--reset', '--out', out);
    assert.equal(r.code, undefined, r.stderr);
    assert.match(r.stdout, /zostaje[\s\S]*raporty\/moje\.txt/);
    assert.equal(existsSync(moje), true);
    assert.equal(readdirSync(out, { recursive: true }).length, 3); // the file and its two folders
  });
});
