/**
 * Proves a pilot kit: does it install and work for somebody who has Node.js, git and no internet?
 *
 *   node tools/pilot-kit/sprawdz.mjs <stonekeep-zestaw-….zip> --fingerprint "<odcisk>"
 *
 * Works in a new temporary folder and removes it. A connection to another computer fails and counts
 * (tools/test-network); on Linux the whole proof also runs in a network of its own, without a route out,
 * where the system allows that. `npm`, `npx`, `curl` and the like are traps. Exit 0: all passed, 1: not.
 */
import { Buffer } from 'node:buffer';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CHANGE, FLOWS, emptyComputer, filesIn, put, run, shop, unzip, windows } from './sklep.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const { parse } = createRequire(join(ROOT, 'packages/core/package.json'))('yaml');
const signing = await import(new URL('../../packages/core/dist/signing/index.js', import.meta.url));
const say = (text) => process.stdout.write(`${text}\n`);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { fingerprint: { type: 'string' } },
});
if (positionals.length !== 1 || !values.fingerprint) {
  process.stderr.write(
    'usage: node tools/pilot-kit/sprawdz.mjs <kit.zip> --fingerprint "<fingerprint>"\n',
  );
  process.exit(2);
}
// Linux: again from the beginning, in a network that has no way out
const ALONE = 'STONEKEEP_KIT_WITHOUT_ROUTE';
if (process.platform === 'linux' && !process.env[ALONE]) {
  if (spawnSync('unshare', ['-rn', 'true']).status === 0) {
    const r = spawnSync('unshare', ['-rn', process.execPath, ...process.argv.slice(1)], {
      stdio: 'inherit',
      env: { ...process.env, [ALONE]: '1' },
    });
    process.exit(r.status ?? 1);
  }
  say(
    '--    this system does not allow a network without a route out (unshare); only the guard watches',
  );
}

let failed = 0;
function check(name, ok, why = '') {
  say(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (ok) return;
  failed++;
  if (why !== '') say(String(why).trim().slice(0, 900).replace(/^/gm, '        '));
}

const zip = resolve(positionals[0]);
const fingerprint = values.fingerprint;
const work = mkdtempSync(join(tmpdir(), 'stonekeep-kit-'));
try {
  const pc = emptyComputer(join(work, 'komputer'));
  const node = (args, cwd, env = pc.env) => run(process.execPath, args, { cwd, env });

  // The guard itself: without this line "0 connections" could mean that nobody looked.
  node(
    ['-e', "require('node:net').connect(443, 'registry.npmjs.org').on('error', () => {})"],
    work,
  );
  check(
    'the guard sees a connection to another computer',
    pc.tried().join() === 'registry.npmjs.org',
    pc.tried().join(),
  );
  writeFileSync(pc.env.STONEKEEP_TESTS_BLOCKED, '');
  if (process.env[ALONE]) {
    const r = node(
      ['-e', "require('node:dns').lookup('registry.npmjs.org', (e) => process.exit(e ? 0 : 1))"],
      work,
      { ...pc.env, NODE_OPTIONS: '' },
    );
    check('this network has no route out', r.code === 0, r.all);
  }

  // 1. Unpack and install
  const kit = unzip(zip, join(work, 'pobrane'));
  const facts = JSON.parse(readFileSync(join(kit, 'zestaw.json'), 'utf8'));
  const app = join(work, 'narzedzia', 'stone keep'); // a space, as in "Program Files"
  let r = node(['instaluj.mjs'], kit);
  check(
    'without the fingerprint it shows it and installs nothing',
    r.code === 3 &&
      r.out.includes(signing.formatFingerprint(signing.normalizeFingerprint(fingerprint))) &&
      !existsSync(join(kit, '..', 'stonekeep')),
    r.all,
  );
  // killed in the middle: the folder of the program is not there yet, and the next run just works
  const half = `${app}.w-trakcie`;
  const begun = spawn(process.execPath, ['instaluj.mjs', app, '--fingerprint', fingerprint], {
    cwd: kit,
    env: pc.env,
    stdio: 'ignore',
  });
  const ended = new Promise((done) => begun.once('exit', done));
  while (begun.exitCode === null && !existsSync(join(half, 'node_modules')))
    await new Promise((next) => setTimeout(next, 2));
  begun.kill('SIGKILL');
  await ended;
  check(
    'an installation killed in the middle leaves no half of a program',
    existsSync(half) && !existsSync(app),
    existsSync(app) ? 'the folder is there' : 'it was not caught in the middle',
  );
  r = node(['instaluj.mjs', app, '--remove'], kit);
  check('and --remove takes away what it left', r.code === 0 && !existsSync(half), r.all);
  put(half, { 'instalacja-w-trakcie.txt': '', 'node_modules/resztka.js': '' });
  r = node(['instaluj.mjs', app, '--fingerprint', fingerprint], kit);
  check('the next run does not mind what is left of a killed one', !existsSync(half), r.all);
  check(
    'it installs into an empty folder',
    r.code === 0 && r.out.includes(`Zainstalowano Stonekeep ${facts.version}`),
    r.all,
  );
  const sums = readFileSync(join(kit, 'SUMY.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => l.slice(66));
  const outside = ['SUMY.txt', 'podpis-manifest.json', 'podpis-manifest.sig'];
  check(
    'SUMY.txt names every file',
    JSON.stringify(sums) ===
      JSON.stringify(
        filesIn(kit)
          .filter((f) => !outside.includes(f))
          .sort((a, b) => (a < b ? -1 : 1)),
      ),
  );
  const licences = readFileSync(join(kit, 'LICENCJE.md'), 'utf8');
  check(
    'every package has its licence on the list',
    facts.packages.every((p) => licences.includes(`| ${p.name} | ${p.version} | ${p.licence} |`)),
  );

  const unsorted = facts.packages.filter(({ name }) => {
    if (!name.startsWith('@stonekeep/')) return false;
    const file = join(app, 'node_modules', name, 'package.json');
    const names = Object.keys(JSON.parse(readFileSync(file, 'utf8')).dependencies ?? {});
    return names.join() !== [...names].sort().join();
  });
  check(
    'the dependencies of our packages are in order, so that the kit is the same every time',
    unsorted.length === 0,
    unsorted.map((p) => p.name).join(', '),
  );

  // 2. The invented shop, with the launcher that a person types
  const project = join(work, 'sklep');
  mkdirSync(project);
  const git = shop(project, pc.env);
  const launcher = join(app, windows ? 'stonekeep.cmd' : 'stonekeep');
  const stonekeep = (...args) => run(launcher, args, { cwd: project, env: pc.env, shell: windows });
  const own = () => filesIn(project).filter((f) => !f.startsWith('.git/'));
  const before = own();
  r = stonekeep('--version');
  check('--version', r.code === 0 && r.out.trim() === facts.version, r.all);
  check(
    'the number is the one of a trial and names the commit',
    facts.version.startsWith(`0.10.0-pilot.g${facts.commit.slice(0, 7)}`),
    facts.version,
  );
  r = stonekeep('init');
  const told = r.out;
  const written = own().filter((f) => !before.includes(f));
  check(
    'init writes the data map, and no workflow that would fetch another version from npm',
    r.code === 0 &&
      written.includes('stonekeep-datamap.json') &&
      !written.some((f) => f.startsWith('.github/')),
    `${r.all}\n${written.join('\n')}`,
  );
  r = stonekeep('scan');
  check('scan finds users.telefon', r.code === 0 && r.out.includes('users.telefon'), r.all);
  r = stonekeep('check');
  check('check passes', r.code === 0, r.all);
  r = stonekeep('check', '--format', 'sarif');
  check(
    'the results name this version of the tool',
    r.out.includes(facts.version),
    r.out.slice(0, 300),
  );
  // The folder of the program is not on the PATH: what the program prints has to run as it stands.
  const printed = /((?:& )?(?:"[^"\n]+"|'[^'\n]+'|[^\s`"']+) check)\s*$/m.exec(told)?.[1] ?? '';
  check(
    'init prints its commands with the path of the launcher',
    printed.includes(launcher) && !/(^|[\s`(„])stonekeep(\.cmd)? [a-z]/m.test(told),
    told,
  );
  // a path of Windows has `\`: a result for a program has to stay one although it names commands
  for (const args of [
    ['porady', '--format', 'json'],
    ['check', '--format', 'sarif'],
  ]) {
    r = stonekeep(...args);
    let names = false;
    try {
      names = JSON.stringify(JSON.parse(r.out)).includes(JSON.stringify(launcher).slice(1, -1));
    } catch {
      names = false;
    }
    check(`${args.join(' ')} stays JSON and names the launcher in its hints`, names, r.all);
  }
  // a shell may leave files of its own in the home folder; they are not the program's
  const shellHome = emptyComputer(join(work, 'powloka'));
  const shells = windows
    ? [
        // encoded: PowerShell gets the line as a person types it, not as the arguments of a program
        [
          'PowerShell',
          [
            'powershell.exe',
            [
              ...['-NoProfile', '-NonInteractive', '-EncodedCommand'],
              Buffer.from(`${printed}; exit $LASTEXITCODE`, 'utf16le').toString('base64'),
            ],
          ],
        ],
        // cmd.exe runs a quoted path without the `&` of PowerShell, as the instruction says
        ['cmd.exe', ['cmd.exe', ['/d', '/s', '/c', `"${printed.replace(/^& /, '')}"`]]],
      ]
    : [['sh', ['sh', ['-c', printed]]]];
  for (const [name, [shell, args]] of shells) {
    const x = spawnSync(shell, args, {
      cwd: project,
      env: shellHome.env,
      encoding: 'utf8',
      windowsVerbatimArguments: true,
    });
    check(
      `the printed command runs as it stands in ${name}`,
      printed !== '' && x.status === 0 && shellHome.called().length === 0,
      `${printed}\nkod ${x.status}\n${x.stdout}${x.stderr}${x.error ?? ''}`,
    );
  }

  // The chapter about a person's request, command by command as the instruction prints it. Nobody
  // answers a question here and no database listens: the commands have to get as far as that.
  const manual = readFileSync(join(kit, 'INSTRUKCJA.md'), 'utf8').replaceAll('\r\n', '\n');
  const commandsIn = (text) => {
    let block; // the language of the block that is open; '' is a block of commands
    return text
      .split('\n')
      .filter((line) => {
        const fence = /^ *```(\w*)$/.exec(line);
        if (fence) block = block === undefined ? fence[1] : undefined;
        return !fence && block === '' && line.trim().startsWith('stonekeep ');
      })
      .map((line) => line.trim());
  };
  const chapter = /^## 4\. Wniosek osoby: sam plan\n([\s\S]*?)^## /m.exec(manual)?.[1] ?? '';
  const asPrinted = (line, env = pc.env) =>
    run(launcher, line.split(' ').slice(1), { cwd: project, env, shell: windows });
  check(
    'the instruction has the chapter about a request of a person, with its commands',
    commandsIn(chapter).join('\n') ===
      'stonekeep setup --offline\nstonekeep discover\nstonekeep delete --subject 1\nstonekeep export --subject 1 --dry-run',
    commandsIn(chapter).join('\n'),
  );
  check(
    'it says that the trial ends at the plan and carries out no request',
    ['delete --apply', 'export -o', 'mask --apply'].every((c) => chapter.includes(c)) &&
      chapter.includes('Wniosku osoby tym zestawem się nie wykonuje') &&
      !manual.includes('nie ma ich w zestawie'),
  );
  const withMysql = facts.packages.some((p) => p.name === 'mysql2');
  check(
    withMysql
      ? 'it names MySQL and MariaDB, which the kit can reach'
      : 'it says that MySQL and MariaDB are not served yet',
    chapter.includes(withMysql ? 'PostgreSQL, MySQL albo MariaDB' : 'jeszcze nie obsługuje') &&
      !manual.includes('{{'),
  );
  const triedToConnect = (text) => /ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/.test(text);
  const variable = /`(STONEKEEP_[A-Z_]+)`/.exec(chapter)?.[1] ?? '';
  const withAddress = { ...pc.env, [variable]: 'postgres://u:p@127.0.0.1:1/x' };
  const connector = join(project, 'stonekeep.connector.yaml');
  r = asPrinted('stonekeep setup --offline');
  const proposal = [...r.out.matchAll(/^\+ (.*)$/gm)].map((l) => `${l[1]}\n`).join('');
  check(
    'setup --offline proposes the connector file without a network, and saves nothing unasked',
    r.code === 1 &&
      /^subject:\n {2}table: users\n {2}key: id$/m.test(proposal) &&
      // the lines of the file are shown as the file will hold them
      proposal.includes('propozycja polecenia `stonekeep setup`') &&
      !existsSync(connector),
    r.all,
  );
  check(
    'the instruction says that it only shows the proposal where nobody can answer',
    /Bez terminala.*niczego nie zapisuje i kończy się kodem 1\./.test(
      chapter.replaceAll(/\s+/g, ' '),
    ),
  );
  writeFileSync(connector, proposal); // what the answer "tak" saves
  r = asPrinted('stonekeep discover');
  check(
    'the variable of the address is the one that the program asks for',
    variable !== '' && r.code === 2 && r.err.includes(variable) && !triedToConnect(r.all),
    r.all,
  );
  r = asPrinted('stonekeep discover', withAddress);
  check('discover reaches for the database', r.code === 2 && triedToConnect(r.err), r.all);
  r = asPrinted('stonekeep delete --subject 1', withAddress);
  check(
    'the dry run of delete reaches for the database and says that nothing was changed',
    triedToConnect(r.all) && /PRÓBA: .*niczego nie zmieniono/.test(r.all),
    r.all,
  );
  const filesBefore = own().join();
  r = asPrinted('stonekeep export --subject 1 --dry-run', withAddress);
  check(
    'the dry run of export reaches for the database and writes no file',
    r.code === 2 && triedToConnect(r.all) && own().join() === filesBefore,
    r.all,
  );
  if (withMysql) {
    writeFileSync(connector, 'version: 1\nconnector: mysql\nsubject: { table: users, key: id }\n');
    r = asPrinted('stonekeep discover', { ...pc.env, [variable]: 'mysql://u:p@127.0.0.1:1/x' });
    check(
      'MySQL: discover reaches for the database and misses no package',
      r.code === 2 && !r.err.includes('brakuje pakiet') && triedToConnect(r.err),
      r.all,
    );
  }
  rmSync(connector);
  // the first day: the tag is the present state, and the list of what is there is on the screen
  check(
    'the instruction shows the list of the present state with a command that is in it',
    commandsIn(manual).includes('stonekeep scan --dry-run') &&
      manual.includes('co się zmieniło') &&
      manual.includes('Porównano wersję z nią samą'),
  );
  const filesNow = own().join();
  r = asPrinted('stonekeep scan --dry-run');
  check(
    'scan --dry-run lists the fields and writes nothing',
    r.code === 0 && r.out.includes('users.telefon') && own().join() === filesNow,
    r.all,
  );
  r = stonekeep('wydanie', '--base', 'v1.0', '--client', 'Sklep', '-o', 'raport-pierwszy');
  check(
    'wydanie against the present state says so, in the words that the instruction quotes',
    r.code === 1 && r.out.includes('Porównano wersję z nią samą'),
    r.all,
  );
  rmSync(join(project, 'raport-pierwszy'), { recursive: true, force: true });

  r = stonekeep('odlacz', '--apply');
  check(
    'odlacz leaves the project as it was',
    r.code === 0 && own().join() === before.join(),
    `${r.all}\n${own().join('\n')}`,
  );

  // a connector file: every library of the kit is really loaded, and the missing part is a sentence
  put(project, {
    'stonekeep.connector.yaml':
      'version: 1\nconnector: postgres\nconnection: { urlEnv: STONEKEEP_DATABASE_URL }\nsubject: { table: users, key: id }\nconsent: { secretEnv: STONEKEEP_CONSENT_SECRET }\n',
  });
  const closed = {
    ...pc.env,
    STONEKEEP_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/x',
    STONEKEEP_CONSENT_SECRET: 'x'.repeat(40),
  };
  // a closed port refuses; in a network without a route (the sealed proof on Linux) nothing is reachable
  r = run(launcher, ['discover'], { cwd: project, env: closed, shell: windows });
  check(
    'the database commands reach for the database and miss no package',
    r.code === 2 && !r.err.includes('brakuje pakiet') && triedToConnect(r.err),
    r.all,
  );
  r = run(launcher, ['evidence', 'verify-ledger'], { cwd: project, env: closed, shell: windows });
  check(
    'what needs better-sqlite3 says so in a sentence',
    r.code === 2 &&
      r.err.includes('w zestawie pilotażowym nie ma części: better-sqlite3') &&
      !/\n\s+at /.test(r.err),
    r.all,
  );
  const inKit = (...args) => run(launcher, args, { cwd: project, env: closed, shell: windows });
  for (const args of [
    ['delete', '--subject', '1', '--apply'],
    ['delete', '--subject', '1', '--apply', '--plan', 'abc', '--json'],
    ['mask', '--apply'],
    ['export', '--subject', '1', '-o', 'kopia.zip'],
  ]) {
    const files = own().join();
    r = inKit(...args);
    const ok = r.code === 2 && r.err.includes('W wersji pilotażowej Stonekeep tylko czyta');
    const untouched = !triedToConnect(r.all) && own().join() === files;
    check(`refuses, before it connects: stonekeep ${args.join(' ')}`, ok && untouched, r.all);
  }
  // the ledger of consents needs the part that is left out, and a plan has to look into it
  writeFileSync(connector, readFileSync(connector, 'utf8').replace(/^consent:.*\n/m, ''));
  r = inKit('delete', '--subject', '1');
  check(
    'the plan of a deletion is still made',
    triedToConnect(r.all) && r.all.includes('niczego nie zmieniono'),
    r.all,
  );
  rmSync(join(project, 'stonekeep.connector.yaml'));

  // 3. A change: pr and the report for the client
  stonekeep('init');
  writeFileSync(join(project, 'stonekeep.config.json'), FLOWS);
  git('add', '-A');
  git('commit', '-q', '-m', 'stonekeep');
  git('switch', '-q', '-c', 'zmiana');
  put(project, CHANGE);
  r = stonekeep('pr', '--base', 'main');
  check(
    'pr stops a field that the map does not have',
    r.code === 1 && r.out.includes('users.pesel'),
    r.all,
  );
  stonekeep('scan');
  git('add', '-A');
  git('commit', '-q', '-m', 'zmiana');
  r = stonekeep('pr', '--base', 'main');
  check(
    'pr reads the code too',
    r.code === 0 &&
      r.out.includes('users.telefon') &&
      /pliki TypeScript, JavaScript, PHP i Python: [1-9]/.test(r.out),
    r.all,
  );
  r = stonekeep('wydanie', '--base', 'v1.0', '--client', 'Sklep Przykładowy', '-o', 'raport');
  const report = join(project, 'raport/raport-wydania.html');
  const html = existsSync(report) ? readFileSync(report, 'utf8') : '';
  check(
    'wydanie writes a report that a client can read',
    r.code === 0 && html.includes('Sklep Przykładowy') && !html.includes('db/002.sql'),
    r.all,
  );

  // 4. The examples for CI, as the runner would do it
  const ci = join(work, 'ci');
  const runner = {
    ...pc.env,
    RUNNER_TEMP: join(ci, 'temp').replaceAll('\\', '/'),
    GITHUB_OUTPUT: join(ci, 'output.txt'),
    GITHUB_STEP_SUMMARY: join(ci, 'summary.md'),
    GITHUB_BASE_REF: 'main',
    ODCISK: fingerprint,
  };
  mkdirSync(join(ci, 'temp'), { recursive: true });
  for (const f of [runner.GITHUB_OUTPUT, runner.GITHUB_STEP_SUMMARY]) writeFileSync(f, '');
  const bash = (script, env) =>
    run('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script], {
      cwd: project,
      env,
    });
  if (bash('command -v unzip', pc.env).code !== 0)
    say('--    the CI examples need bash and unzip; they were not tried here');
  else {
    const steps = parse(readFileSync(join(kit, 'ci/github.yml'), 'utf8')).jobs.stonekeep.steps;
    const action = parse(readFileSync(join(kit, 'ci/action.yml'), 'utf8'));
    const using = steps.find((s) => s.uses?.startsWith('./'));
    check(
      'GitHub: the action in the kit knows the inputs that the example gives',
      Object.keys(using.with).every((i) => i in action.inputs),
    );
    mkdirSync(join(project, 'narzedzia'));
    cpSync(zip, join(project, 'narzedzia/stonekeep-zestaw.zip'));
    git('update-ref', 'refs/remotes/origin/main', 'main');
    r = bash(steps.find((s) => s.id === 'zestaw').run, runner);
    const cli = /cli=(.*)/.exec(readFileSync(runner.GITHUB_OUTPUT, 'utf8'))?.[1] ?? '';
    check('GitHub: the kit installs in the runner', r.code === 0 && existsSync(cli), r.all);
    const inputs = {
      ...Object.fromEntries(
        Object.entries(action.inputs).map(([k, i]) => [k, String(i.default ?? '')]),
      ),
      ...using.with,
      cli,
    };
    const main = action.runs.steps.find((s) => s.id === 'check');
    const env = Object.fromEntries(
      Object.entries(main.env).map(([k, e]) => [k, inputs[/inputs\.([\w-]+)/.exec(e)[1]]]),
    );
    r = bash(main.run, { ...runner, ...env });
    check('GitHub: the action runs the program of the kit', r.code === 0, r.all);
    r = bash(steps.at(-1).run, { ...runner, CLI: cli });
    check(
      'GitHub: pr writes the summary',
      r.code === 0 && readFileSync(runner.GITHUB_STEP_SUMMARY, 'utf8').includes('Stonekeep'),
      r.all,
    );
    const always = steps.at(-1).if;
    check('GitHub: pr runs after a failed check too', /^always\(\) && /.test(always ?? ''), always);
    check(
      'GitHub: the action keeps the Node.js that the job has chosen',
      action.runs.steps.find((s) => s.uses?.startsWith('actions/setup-node')).if ===
        "inputs.cli == ''",
    );
    const job = parse(readFileSync(join(kit, 'ci/gitlab.yml'), 'utf8'))['dane-osobowe'];
    const gitlab = () => {
      rmSync(join(ci, 'temp/gitlab'), { recursive: true, force: true, maxRetries: 5 });
      rmSync(join(project, 'gl-code-quality.json'), { force: true });
      mkdirSync(join(ci, 'temp/gitlab'));
      return bash(job.script.join('\n').replaceAll('/tmp/', `${runner.RUNNER_TEMP}/gitlab/`), {
        ...pc.env,
        STONEKEEP_ODCISK: fingerprint,
        CI_MERGE_REQUEST_DIFF_BASE_SHA: 'main',
      });
    };
    put(project, { 'db/900.sql': 'ALTER TABLE users ADD COLUMN nr_dowodu text;\n' });
    r = gitlab();
    check(
      'GitLab: a red check does not take the report of pr away, and the job stays red',
      r.code === 1 && existsSync(join(project, 'gl-code-quality.json')),
      r.all,
    );
    rmSync(join(project, 'db/900.sql'));
    r = gitlab();
    check(
      'GitLab: the job passes and writes its report',
      r.code === 0 && existsSync(join(project, 'gl-code-quality.json')),
      r.all,
    );
  }

  // 5. Removal
  const beside = join(app, '../inny sklep');
  put(beside, { 'stonekeep-files.json': '{}' });
  r = node(['instaluj.mjs', app, '--remove'], kit);
  check(
    '--remove stops while a project beside the program still has the files of init',
    r.code === 1 &&
      r.err.includes('inny sklep') &&
      r.err.includes('odlacz --apply') &&
      existsSync(launcher),
    r.all,
  );
  r = node(['instaluj.mjs', app, '--remove', '--keep-project-files'], kit);
  check('--remove takes the whole folder away', r.code === 0 && !existsSync(app), r.all);
  check(
    'nothing is left in the home folder, the caches and the temporary files',
    pc.left().length === 0,
    pc.left().slice(0, 20).join('\n'),
  );
  check('0 connections to other computers', pc.tried().length === 0, pc.tried().join(', '));
  check(
    'npm, npx, pnpm, yarn, curl and wget were not called',
    pc.called().length === 0,
    pc.called().join(', '),
  );

  // 6. What has to stop the installation: a sentence, nothing installed, no stack
  const other = signing.generateSigningKeyPair();
  const packageFile = readdirSync(join(kit, 'paczki'))[0];
  const refused = (
    name,
    word,
    change,
    { args = ['--fingerprint', fingerprint], env = pc.env, code = 1 } = {},
  ) => {
    const folder = join(work, 'zle', name.replaceAll(/\W+/g, '-'));
    cpSync(kit, join(folder, 'zestaw'), { recursive: true });
    change(join(folder, 'zestaw'));
    const target = join(folder, 'cel');
    const x = node(['instaluj.mjs', target, ...args], join(folder, 'zestaw'), env);
    check(
      `stops: ${name}`,
      x.code === code &&
        x.err.includes(word) &&
        /nic nie zainstalowano/i.test(x.err) &&
        !/\n\s+at /.test(x.err) &&
        !existsSync(target),
      x.all,
    );
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  const nothing = () => undefined;
  refused('a changed byte', packageFile, (k) => {
    const file = join(k, 'paczki', packageFile);
    const bytes = readFileSync(file);
    bytes[bytes.length >> 1] ^= 1;
    writeFileSync(file, bytes);
  });
  refused('a missing file', 'Brakuje pliku', (k) => rmSync(join(k, 'paczki', packageFile)));
  refused('an added file', 'nie podpisano', (k) => writeFileSync(join(k, 'paczki/inna.tgz'), 'x'));
  refused('a changed list of files', 'Lista plików', (k) =>
    appendFileSync(join(k, 'podpis-manifest.json'), ' '),
  );
  refused('a signature that is gone', 'odczytać podpisu', (k) =>
    rmSync(join(k, 'podpis-manifest.sig')),
  );
  try {
    symlinkSync(join(kit, 'SUMY.txt'), join(work, 'proba-dowiazania'));
    refused('a link in the kit', 'dowiązanie', (k) =>
      symlinkSync(join(kit, 'SUMY.txt'), join(k, 'paczki/skrot.txt')),
    );
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    say('--    this account may not make links; a link in the kit was not tried');
  }
  refused('signed with another key', 'innym kluczem', (k) => {
    for (const f of signing.SIGNATURE_FILES) rmSync(join(k, f));
    signing.signFolder(k, {
      privateKey: signing.parsePrivateKey(other.privateKeyPem),
      meta: { project: 'podmieniony' },
    });
  });
  refused('the fingerprint of another key', 'innym kluczem', nothing, {
    args: ['--fingerprint', other.fingerprint],
  });
  refused('a fingerprint with a typing error', '64 znaki', nothing, {
    args: ['--fingerprint', fingerprint.slice(3)],
    code: 2,
  });
  const old = `data:text/javascript,${encodeURIComponent("Object.defineProperty(process.versions, 'node', { value: '18.20.0' })")}`;
  refused('an old Node.js', '18.20.0', nothing, {
    env: { ...pc.env, NODE_OPTIONS: `--import ${old}` },
    code: 2,
  });
} catch (error) {
  check('the proof itself', false, error instanceof Error ? error.stack : error);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
say(
  failed === 0
    ? '\nPASSED: the kit installs, works and goes away without npm and without the internet.'
    : `\nNOT PASSED: ${failed} check(s) failed.`,
);
process.exitCode = failed === 0 ? 0 : 1;
