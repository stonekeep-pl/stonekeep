/**
 * How long is it from the ZIP to the first report that a client can read? The time of the machine only,
 * each step apart, with the programs that a person would use.
 *
 *   node tools/pilot-kit/zmierz.mjs <stonekeep-zestaw-….zip> --fingerprint "<odcisk>" [--runs 3]
 *
 * Run it when nothing else works on the computer. The first step of each run is done by the system (`tar`
 * on Windows and macOS, `unzip` on Linux). Connections to other computers are counted in a run of its own
 * at the end, because the guard that counts them costs time.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { cpus, tmpdir, totalmem, type } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { emptyComputer, filesIn, run, shop, windows } from './sklep.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { fingerprint: { type: 'string' }, runs: { type: 'string', default: '3' } },
});
if (positionals.length !== 1 || !values.fingerprint) {
  process.stderr.write(
    'usage: node tools/pilot-kit/zmierz.mjs <kit.zip> --fingerprint "<fingerprint>" [--runs 3]\n',
  );
  process.exit(2);
}
const zip = resolve(positionals[0]);
const say = (text) => process.stdout.write(`${text}\n`);

function once(guard) {
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-czas-'));
  try {
    const pc = emptyComputer(join(work, 'komputer'), { guard });
    const project = join(work, 'sklep');
    const kits = join(work, 'zestaw');
    for (const d of [project, kits]) mkdirSync(d);
    shop(project, pc.env);
    const times = [];
    const step = (name, command, args, options, codes = [0]) => {
      const start = performance.now();
      const r = run(command, args, { env: pc.env, ...options });
      times.push([name, performance.now() - start]);
      if (!codes.includes(r.code)) throw new Error(`${name}: ${r.all}`);
    };
    // bash puts a tar of its own before the one of Windows, and that one knows no ZIP
    const tar = windows
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
    if (process.platform === 'linux')
      step('rozpakowanie', 'unzip', ['-q', zip, '-d', kits], { cwd: work });
    else step('rozpakowanie', tar, ['-xf', zip, '-C', kits], { cwd: work });
    const kit = join(kits, readdirSync(kits)[0]);
    step('sprawdzenie i odcisk', process.execPath, ['instaluj.mjs'], { cwd: kit }, [3]);
    step('instalacja', process.execPath, ['instaluj.mjs', '--fingerprint', values.fingerprint], {
      cwd: kit,
    });
    const program = join(kits, 'stonekeep', windows ? 'stonekeep.cmd' : 'stonekeep');
    const inProject = { cwd: project, shell: windows };
    step('init', program, ['init'], inProject);
    step(
      'wydanie (pierwszy raport)',
      program,
      ['wydanie', '--base', 'v1.0', '--client', 'Sklep Przykładowy', '-o', 'raport'],
      inProject,
      [0, 1],
    );
    if (!filesIn(project).includes('raport/raport-wydania.html'))
      throw new Error('there is no report');
    return { times, tried: pc.tried(), called: pc.called() };
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

const runs = Array.from({ length: Number(values.runs) }, () => once(false));
const s = (ms) => (ms / 1000).toFixed(2).padStart(7);
say(
  `${type()}, ${cpus()[0]?.model.trim()}, ${Math.round(totalmem() / 2 ** 30)} GB, Node.js ${process.versions.node}`,
);
say(`${'krok (sekundy)'.padEnd(28)}${runs.map((_, i) => `próba ${i + 1}`.padStart(9)).join('')}`);
runs[0].times.forEach(([name], i) =>
  say(`${name.padEnd(28)}${runs.map((r) => `  ${s(r.times[i][1])}`).join('')}`),
);
say(
  `${'razem'.padEnd(28)}${runs.map((r) => `  ${s(r.times.reduce((a, [, t]) => a + t, 0))}`).join('')}`,
);
const counted = once(true);
say(
  `połączenia z innymi komputerami: ${counted.tried.length}; wywołania npm, npx, curl i podobnych: ${counted.called.length}`,
);
