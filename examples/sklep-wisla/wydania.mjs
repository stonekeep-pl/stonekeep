/**
 * Dwa wydania Sklepu Wisła i decyzja. Jedno polecenie na stan, takie samo w PowerShell i bash:
 *
 *   node examples/sklep-wisla/wydania.mjs A
 *   node examples/sklep-wisla/wydania.mjs B
 *   node examples/sklep-wisla/wydania.mjs po-decyzji
 *
 * Skrypt składa projekt w nowym folderze, zapisuje wydania w lokalnym repozytorium git i uruchamia
 * prawdziwe polecenia `stonekeep`. Niczego nie wysyła. Wszystkie dane są zmyślone.
 *
 *   node examples/sklep-wisla/wydania.mjs raporty   odświeża raporty w examples/sklep-wisla/raporty
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const say = (text) => process.stdout.write(`${text}\n`);
const complain = (text) => process.stderr.write(`${text}\n`);

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', '..', 'packages', 'cli', 'bin', 'stonekeep.js');
export const STATES = ['A', 'B', 'po-decyzji'];
const MARKER = '.przyklad-stonekeep';
/** Stałe daty: raport wygląda tak samo każdego dnia i na każdym komputerze. */
const DAY = { A: '2026-12-01', B: '2026-12-10', 'po-decyzji': '2026-12-14' };
const epoch = (state) => String(Date.parse(`${DAY[state]}T11:00:00Z`) / 1000);

function run(command, args, cwd, env = {}) {
  const r = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** Składa stan w folderze `out` i zwraca wyniki poleceń. Folder musi być nowy albo pusty. */
export function build(state, out, { log = () => {} } = {}) {
  if (!STATES.includes(state)) throw new Error(`nieznany stan: ${state}`);
  if (!existsSync(CLI.replace(/bin.stonekeep\.js$/, 'dist/index.js')))
    throw new Error('najpierw zbuduj projekt: pnpm install, potem pnpm build');
  const project = join(out, 'projekt');
  mkdirSync(project, { recursive: true });
  const git = (args, when = 'A') => {
    const date = `${DAY[when]}T12:00:00+01:00`;
    const r = run(
      'git',
      [
        '-c',
        'user.name=Sklep',
        '-c',
        'user.email=sklep@example.test',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      project,
      { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    );
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.err}`);
  };
  const stonekeep = (args, ok, when = state) => {
    const r = run(process.execPath, [CLI, ...args], project, { SOURCE_DATE_EPOCH: epoch(when) });
    if (!ok.includes(r.code))
      throw new Error(`stonekeep ${args.join(' ')} (${r.code}): ${r.err}${r.out}`);
    return r;
  };
  const release = (name) => {
    stonekeep(['scan'], [0]);
    git(['add', '-A'], name);
    git(['commit', '-q', '-m', `wydanie ${name}`], name);
    git(['tag', `wydanie-${name}`], name);
  };
  const overlay = (from) => cpSync(join(HERE, 'wydania', from), project, { recursive: true });
  const report = (when, folder, more = []) =>
    stonekeep(
      [
        'wydanie',
        '--base',
        'wydanie-A',
        '--client',
        'Sklep Wisła',
        '--issuer',
        'Studio Fala, opiekun projektu (przykład)',
        '--project',
        'Sklep internetowy',
        '--version',
        'wydanie B',
        '--labels',
        join(HERE, 'wydania', 'nazwy.yaml'),
        '--demonstration',
        '-o',
        join(out, folder),
        '--technical',
        join(out, `${folder}-dla-programistow`),
        ...more,
      ],
      [0, 1],
      when,
    );

  git(['init', '-q', '-b', 'main']);
  git(['config', 'core.autocrlf', 'false']);
  cpSync(join(HERE, 'projekt', 'migracje'), join(project, 'migracje'), { recursive: true });
  cpSync(
    join(HERE, 'projekt', 'retencja', 'reguly.yaml'),
    join(project, 'retencja', 'reguly.yaml'),
  );
  overlay('a');
  release('A');
  log('Wydanie A zapisane jako punkt odniesienia (tag wydanie-A).');
  if (state === 'A') {
    const check = stonekeep(['check'], [0]);
    return { project, check };
  }

  overlay('b');
  release('B');
  const before = {
    pr: stonekeep(['pr', '--base', 'wydanie-A'], [0, 1], 'B'),
    report: report('B', 'raport'),
  };
  if (state === 'B') return { project, ...before, folder: join(out, 'raport') };

  log('Raport sprzed decyzji gotowy. Zapisuję poprawkę i odpowiedzi.');
  overlay('po-decyzji');
  release('po-decyzji');
  return {
    project,
    before,
    pr: stonekeep(['pr', '--base', 'wydanie-A'], [0, 1]),
    report: report(state, 'raport-po-decyzji', [
      '--previous',
      join(out, 'raport', 'raport-wydania.json'),
    ]),
    folder: join(out, 'raport-po-decyzji'),
  };
}

/** Raporty dla klienta, które leżą w repozytorium jako przykład. */
export function reports(target) {
  const work = mkdtempSync(join(tmpdir(), 'stonekeep-wydania-'));
  try {
    build('po-decyzji', work);
    for (const [from, to] of [
      ['raport', 'przed-decyzja'],
      ['raport-po-decyzji', 'po-decyzji'],
    ]) {
      rmSync(join(target, to), { recursive: true, force: true });
      cpSync(join(work, from), join(target, to), { recursive: true });
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

function newFolder(out) {
  if (existsSync(out) && readdirSync(out).length > 0) {
    // tylko folder, który zrobił ten skrypt
    if (!existsSync(join(out, MARKER)))
      throw new Error(`folder nie jest pusty: ${out}. Podaj inny: --out <folder>`);
    rmSync(out, { recursive: true, force: true, maxRetries: 5 });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, MARKER), 'Folder przykładu. Skrypt może go utworzyć od nowa.\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { out: { type: 'string' } },
    });
    const [state] = positionals;
    if (state === 'raporty') {
      reports(join(HERE, 'raporty'));
      say('Odświeżono examples/sklep-wisla/raporty.');
    } else if (!STATES.includes(state)) {
      throw new Error(`podaj stan: ${STATES.join(', ')} albo raporty`);
    } else {
      const out = resolve(values.out ?? join('wynik-wydania', state));
      newFolder(out);
      const r = build(state, out, { log: say });
      const show = (title, x) => say(`\n== ${title} (kod wyjścia ${x.code})\n${x.out.trimEnd()}`);
      if (r.check) show('stonekeep check', r.check);
      if (r.pr) show('stonekeep pr --base wydanie-A', r.pr);
      if (r.report) show('stonekeep wydanie --base wydanie-A', r.report);
      say(`\nProjekt: ${relative(process.cwd(), r.project)}`);
      if (r.folder)
        say(
          `Raport dla klienta: ${join(relative(process.cwd(), r.folder), 'raport-wydania.html')}`,
        );
    }
  } catch (error) {
    complain(`error: ${error.message}`);
    process.exitCode = 2;
  }
}
