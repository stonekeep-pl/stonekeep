import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  MIGRATION_BACKUP_FILENAME,
  StonekeepError,
  loadConfig,
  printable,
} from '@stonekeep/core/scan';
import { ciChecks } from './ci.js';
import {
  LIST_FILENAME,
  hashFile,
  places,
  readCreated,
  repository,
  writeCreated,
  type CreatedFile,
} from './created-files.js';
import { typed } from './hint.js';
import type { Io } from './index.js';

export interface DetachFlags {
  /** Remove without a question. */
  apply: boolean;
  dryRun: boolean;
}

/** Written by other commands, often with decisions of people in them. Named, never removed. */
const OTHER = ['stonekeep.policy.yaml', 'stonekeep.connector.yaml', 'rodo'];

const posix = (p: string): string => p.split(sep).join('/');
const yes = (answer: string): boolean => /^(t|tak|y|yes)$/i.test(answer.trim());

/** An ordinary file, reached from `top` without a link: a link could lead out of the project. */
function plainFile(file: string, top: string): boolean {
  if (lstatSync(file, { throwIfNoEntry: false })?.isFile() !== true) return false;
  for (let dir = dirname(file); dir !== top && dir !== dirname(dir); dir = dirname(dir))
    if (lstatSync(dir).isSymbolicLink()) return false;
  return true;
}

/**
 * `stonekeep odlacz [path]`: shows what `init` created here, asks, and removes the files nobody has
 * changed since. Without a terminal and in CI it only shows, unless `--apply` is given.
 */
export async function runDetachCommand(path: string, flags: DetachFlags, raw: Io): Promise<number> {
  const io: Io = { ...raw, stdout: (t) => raw.stdout(typed(t, raw.env)) };
  const root = resolve(io.cwd, path);
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new StonekeepError('CONFIG', `to nie jest folder: ${root}`);
  const shown = (file: string): string => printable(posix(relative(io.cwd, file)) || '.');
  const lines = (title: string, files: readonly string[], mark: string): void => {
    if (files.length > 0)
      io.stdout(`\n${title}\n${files.map((f) => `  ${mark} ${shown(f)}\n`).join('')}`);
  };

  const { datamapPath } = loadConfig(root);
  const repo = repository(root);
  const top = repo ?? root;
  const list = readCreated(root, datamapPath);
  const at = places(root, datamapPath);
  const mine = (f: CreatedFile): string => resolve(root, f.path);

  const listed = (list?.files ?? []).filter((f) => existsSync(mine(f)));
  const unchanged = (f: CreatedFile): boolean =>
    plainFile(mine(f), top) && hashFile(mine(f)) === f.sha256;
  const remove = listed.filter(unchanged);
  const changed = listed.filter((f) => !remove.includes(f));
  const listFile = join(root, LIST_FILENAME);
  const onList = new Set(listed.map(mine));
  const projectPath = posix(relative(top, root));
  const others = [
    ...at.files,
    join(at.workflows, 'stonekeep.yml'),
    ...OTHER.map((name) => join(root, name)),
  ].filter((f, i, all) => existsSync(f) && !onList.has(f) && all.indexOf(f) === i);
  const unlisted =
    ciChecks(top, projectPath) === 'no'
      ? others.filter((f) => dirname(f) !== at.workflows) // the workflow of another project
      : others;

  io.stdout('Stonekeep: odłączenie od projektu\n');
  const removable = remove.map(mine);
  if (list !== undefined && changed.length === 0) removable.push(listFile);
  lines('Do usunięcia, bez zmian od utworzenia:', removable, '-');
  lines('Zostają, bo ktoś je zmienił (mogą być w nich Wasze decyzje):', changed.map(mine), '=');
  lines(
    list
      ? 'Zostają, bo nie ma na liście plików utworzonych przez init:'
      : `Zostają, bo nie ma na liście: projekt nie ma pliku ${LIST_FILENAME} (init w wersji 0.9.0 go nie tworzył). Przejrzyj je i usuń ręcznie:`,
    unlisted,
    '=',
  );
  // Written by `scan` or `migracja`, not by `init`: it is on no list and holds the earlier map.
  const backup = [join(root, MIGRATION_BACKUP_FILENAME)].filter((f) => existsSync(f));
  lines(
    'Zostaje też kopia mapy danych, którą program zapisał przed zmianą wersji mapy albo nazw pól (przywraca ją „stonekeep migracja --undo”). Usuń ją ręcznie, gdy dawna mapa nie jest już potrzebna:',
    backup,
    '=',
  );
  // Written beside a file before an answer or `init --force` changed it, with the decisions of that day.
  const copies = readdirSync(root)
    .filter((f) => /^stonekeep[\w.-]*\.kopia-\d+$/.test(f))
    .sort()
    .map((f) => join(root, f));
  lines(
    'Zostają też kopie plików, które program zapisał przed ich zmianą. Mogą być w nich Wasze decyzje; gdy nie są już potrzebne, usuń je ręcznie:',
    copies,
    '=',
  );
  if (list === undefined && unlisted.length === 0 && backup.length + copies.length === 0)
    io.stdout(`\nW folderze ${shown(root)} nie ma plików Stonekeep.\n`);

  const notes = [
    ...(ciChecks(top, projectPath) !== 'no' &&
    !remove.some((f) => dirname(mine(f)) === at.workflows)
      ? [
          'CI nadal uruchamia Stonekeep dla tego projektu i bez mapy danych będzie czerwone. Usuń tę kontrolę z .github/workflows albo .gitlab-ci.yml.',
        ]
      : []),
    ...(remove.some((f) => dirname(mine(f)) === at.workflows)
      ? [
          'Jeśli kontrola Stonekeep jest w GitHub ustawiona jako wymagana, wyłącz to w Settings, Rules. Inaczej każdy pull request będzie na nią czekał.',
        ]
      : []),
    ...(dependsOnUs(root) ? ['Usuń pakiet z projektu: npm uninstall @stonekeep/cli'] : []),
  ];
  const finish = (): number => {
    if (notes.length > 0)
      io.stdout(`\nZostaje do zrobienia:\n${notes.map((n) => `  ! ${n}\n`).join('')}`);
    return 0;
  };

  if (removable.length === 0) {
    if (list !== undefined || unlisted.length > 0 || backup.length + copies.length > 0)
      io.stdout('\nNiczego nie usunięto.\n');
    return finish();
  }

  const ci = io.env.CI !== undefined && io.env.CI !== '' && io.env.CI !== 'false';
  if (flags.dryRun || (!flags.apply && (ci || !io.ask))) {
    io.stdout(
      '\nTo był podgląd, niczego nie usunięto. Żeby usunąć bez pytania: stonekeep odlacz --apply\n',
    );
    return finish();
  }
  if (!flags.apply) {
    const answer = await io.ask?.(`\nUsunąć te pliki (${removable.length})? [t/N] `);
    if (!yes(answer ?? '')) {
      io.stdout('Niczego nie usunięto.\n');
      return 0;
    }
  }

  const gone = new Set<CreatedFile>();
  for (const f of remove) {
    if (!unchanged(f)) continue; // somebody saved it while the question was open
    rmSync(mine(f));
    gone.add(f);
  }
  const left = listed.filter((f) => !gone.has(f));
  if (left.length > 0) writeCreated(root, { files: left, folders: list?.folders ?? [] });
  else {
    rmSync(listFile);
    for (const folder of at.folders) {
      const name = posix(relative(root, folder));
      if (!list?.folders.includes(name) || !existsSync(folder)) continue;
      if (!lstatSync(folder).isSymbolicLink() && readdirSync(folder).length === 0)
        rmdirSync(folder);
    }
  }
  io.stdout(
    `\nUsunięto pliki: ${gone.size + (left.length > 0 ? 0 : 1)}.${repo === undefined ? '' : ' Zatwierdź to w Git jak każdą inną zmianę.'}\n`,
  );
  if (left.length > 0)
    io.stdout(
      `${LIST_FILENAME} zostaje z nazwami zmienionych plików. Gdy usuniesz je sam, usuń też tę listę.\n`,
    );
  return finish();
}

function dependsOnUs(root: string): boolean {
  try {
    const text = readFileSync(join(root, 'package.json'), 'utf8');
    return text.includes('"@stonekeep/cli"');
  } catch {
    return false;
  }
}
