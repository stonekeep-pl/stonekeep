import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  CHANGE_POLICY_FILENAME,
  CONFIG_FILENAME,
  DECISIONS_FILENAME,
  MIGRATION_BACKUP_FILENAME,
  POLICY_FILENAME,
  ROPA_FILENAME,
  StonekeepError,
  analysePaths,
  dateInZone,
  fieldFinder,
  letsInMore,
  loadConfig,
  mapWithName,
  planMigration,
  printable,
  readDataMap,
  refuseForeignMap,
  scan,
  writeFileAtomic,
  type DataMap,
  type MigratedFile,
  type ResolvedConfig,
  type MigrationItem,
  type Renames,
  type ScanResult,
} from '@stonekeep/core';
import { refreshCreated } from './created-files.js';
import { speaking } from './hint.js';
import { saveForUndo, type SavedFile } from './undo-copy.js';
import type { Io } from './index.js';
import { parserProblemPl } from './parser-pl.js';

export interface MigrateFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  /** The file given to `--labels` of the reports: it has no fixed place. */
  labels?: string | undefined;
  /** Full names in bans too. */
  narrowBans?: boolean | undefined;
  /** `Klient=Customer` or `Klient.telefon=Customer.phone`: what a person says about a new name. */
  rename?: readonly string[] | undefined;
  /** Write the new files, with a backup of the old ones. */
  apply: boolean;
  /** Put the files from the backup back. */
  undo: boolean;
}

const FILES = ['map', 'config', 'policy', 'ropa', 'changes', 'labels', 'decisions'] as const;
const TITLE: Record<MigratedFile, string> = {
  map: 'Mapa danych',
  config: 'Decyzje w konfiguracji',
  policy: 'Decyzje w polityce',
  ropa: 'Rejestr czynności',
  changes: 'Zasady klienta dla zmian',
  labels: 'Nazwy w raporcie dla klienta',
  decisions: 'Decyzje o ścieżkach danych',
};

/** The labels are the only file without a fixed place. */
type Places = Record<Exclude<MigratedFile, 'labels'>, string> & { labels?: string };

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const posix = (p: string): string => p.split(sep).join('/');
const textOf = (file: string): string | undefined =>
  existsSync(file) ? readFileSync(file, 'utf8') : undefined;

function row({ id, state, to = '', change = '', candidates = [] }: MigrationItem): string {
  const name = printable(id);
  const list = printable(candidates.join(', '));
  return {
    moved: `  -> ${name} otrzyma nazwę ${printable(to)}`,
    ambiguous: `  ?  ${name} pasuje do kilku pól: ${list}. Zostaje otwarte, wybierz sam.`,
    taken: `  !  ${name} to ${printable(to)}, które ma już własną decyzję. Usuń jedną z nich.`,
    kept: `  =  Zakaz na ${name} zostaje z krótką nazwą. Obejmuje teraz: ${list}, a także każdą taką kolumnę dodaną później.`,
    gone: `  =  ${name}: nie ma takiego pola w kodzie. Zostaje bez zmian. Jeśli ma nową nazwę: --rename ${name}=<nowa nazwa>.`,
    changed: `  ?  ${name} to teraz ${printable(to)}, ale zmienił się typ albo znaczenie (${printable(change)}). Decyzja zostaje przy starej nazwie: podejmij ją od nowa.`,
    missing: `  ?  ${name}: w ${printable(to)} nie ma takiej kolumny. Wskaż ją: --rename ${name}=${printable(to)}.<kolumna>`,
  }[state];
}

/**
 * `stonekeep migracja [path]`: gives the fields in the map and in the decisions their full names
 * (data source, schema, table, column). Shows the plan and writes nothing without `--apply`.
 */
export const runMigrateCommand = (path: string, flags: MigrateFlags, raw: Io): Promise<number> =>
  speaking(raw, (io) => migrate(path, flags, io));

async function migrate(path: string, flags: MigrateFlags, io: Io): Promise<number> {
  if (flags.apply && flags.undo)
    throw new StonekeepError('CONFIG', 'podaj --apply albo --undo, nie oba naraz');
  const root = resolve(io.cwd, path);
  const given = (file?: string): string | undefined =>
    file === undefined ? undefined : resolve(io.cwd, file);
  const config = loadConfig(root, {
    configPath: given(flags.config),
    datamapPath: given(flags.datamap),
  });
  const labels = given(flags.labels);
  if (labels !== undefined && !existsSync(labels))
    throw new StonekeepError('CONFIG', `nie ma pliku z nazwami: ${printable(flags.labels ?? '')}`);
  const places: Places = {
    map: config.datamapPath,
    config: given(flags.config) ?? join(root, CONFIG_FILENAME),
    policy: join(root, POLICY_FILENAME),
    ropa: join(root, ROPA_FILENAME),
    changes: join(root, CHANGE_POLICY_FILENAME),
    decisions: join(root, DECISIONS_FILENAME),
    ...(labels !== undefined && { labels }),
  };
  const shown = (file: string): string => printable(posix(relative(io.cwd, file)));
  const backup = join(root, MIGRATION_BACKUP_FILENAME);
  if (flags.undo) return undo(root, places, backup, shown, io);

  const map = readDataMap(config.datamapPath);
  refuseForeignMap(map, config, config.datamapPath);
  const result = scan(config);
  const texts: Partial<Record<MigratedFile, string>> = {};
  for (const f of FILES) {
    const at = places[f];
    const text = at === undefined ? undefined : textOf(at);
    if (text !== undefined) texts[f] = text;
  }
  const renames = renamesFrom(flags.rename, result, map, config);
  // a decision is about a path, so its new id is only known from the code of today
  const paths =
    texts.decisions === undefined || config.flows === undefined
      ? undefined
      : await analysePaths({
          root: config.root,
          config: config.flows,
          map: { version: 1, fields: result.fields },
          noSchema: result.fields.length === 0,
          ruleSet: config.ruleSet,
          overrides: config.overrides,
          exclude: config.exclude,
        });
  const plan = planMigration({
    map,
    texts,
    identities: result.identities,
    owner: config,
    paths,
    narrowBans: flags.narrowBans,
    renames,
  });

  io.stdout(
    renames
      ? `Stonekeep: nowe nazwy (${renames.names.map((r) => `${printable(r.from)} → ${printable(r.to)}`).join(', ')})\n`
      : 'Stonekeep: pełne nazwy pól (źródło, schemat, tabela, kolumna)\n',
  );
  for (const f of FILES) {
    const rows = plan.items.filter((i) => i.file === f).map((i) => `${row(i)}\n`);
    if (rows.length > 0) io.stdout(`\n${TITLE[f]} (${shown(places[f] ?? '')}):\n${rows.join('')}`);
  }
  if (plan.items.some((i) => i.state === 'kept'))
    io.stdout(
      '\nZakazy mają zostać szerokie, więc migracja ich nie zawęża. Jeśli mają dotyczyć tylko dzisiejszych pól, dodaj --zakazy-pelne.\n',
    );
  else if (flags.narrowBans && plan.items.some((i) => i.file === 'changes' && i.state === 'moved'))
    io.stdout(
      '\nUwaga: zakaz z pełną nazwą nie obejmie takiej samej kolumny w tabeli dodanej później. Bez --zakazy-pelne zostanie szeroki.\n',
    );
  const open = plan.items.filter((i) => i.state === 'ambiguous').length;
  if (open > 0)
    io.stdout(
      `\nNazwy, których nie da się przypisać do jednego pola: ${open}. Stonekeep nie zgaduje. Wpis z mapy zostaje tylko w kopii, a „stonekeep check” zapyta o te pola. Decyzja i wyjątek czekają pod starą nazwą i nie działają, dopóki nie wpiszesz pełnej. Zakaz klienta z taką nazwą obejmuje wszystkie te pola.\n`,
    );

  // A field that was not read could be the second one a short name fits.
  if (result.incomplete.length > 0) {
    for (const w of result.incomplete)
      io.stderr(`nie odczytano: ${printable(parserProblemPl(w))}\n`);
    io.stderr(
      'Nie wszystkie schematy dało się przeczytać, więc nie wiadomo, czy stare nazwy są jednoznaczne. Niczego nie zapisano. Popraw te pliki albo dopisz je do „exclude”.\n',
    );
    return 2;
  }
  const changed = FILES.flatMap((f) => {
    const [before, after] = [texts[f], plan.texts[f]];
    const file = places[f];
    return file === undefined || before === undefined || after === undefined
      ? []
      : [{ file, before, after }];
  });
  if (changed.length === 0) {
    io.stdout('\nNie ma nic do zapisania.\n');
    return 0;
  }
  io.stdout(`\nPliki do zmiany: ${changed.map((c) => shown(c.file)).join(', ')}\n`);
  if (!flags.apply) {
    io.stdout(
      `To był podgląd, niczego nie zapisano. Żeby zapisać: stonekeep migracja${(flags.rename ?? []).map((r) => ` --rename ${printable(r)}`).join('')} --apply (stare pliki trafią do ${MIGRATION_BACKUP_FILENAME}).\n`,
    );
    return 0;
  }
  if (existsSync(backup))
    throw new StonekeepError(
      'CONFIG',
      `jest już kopia z wcześniejszej migracji: ${shown(backup)}. Cofnij ją (stonekeep migracja --undo) albo usuń ten plik, jeśli tamte zmiany są w porządku. Niczego nie zapisano.`,
    );
  // The backup is complete before the first file changes, so a stopped run can be taken back.
  saveForUndo(
    backup,
    changed.map(({ file, before, after }) => ({ path: relative(root, file), before, after })),
    'migracja',
  );
  for (const { file, after } of changed) writeFileAtomic(file, after);
  refreshCreated(root, places.map);
  io.stdout(
    `Zapisano. Kopia starych plików: ${shown(backup)}. Cofnięcie: stonekeep migracja --undo\n`,
  );
  return 0;
}

/** Checks what a person wrote against the code: the new name is there, the old one is not any more. */
function renamesFrom(
  written: readonly string[] | undefined,
  { identities, fields, holds }: ScanResult,
  map: DataMap,
  config: ResolvedConfig,
): Renames | undefined {
  if (written === undefined || written.length === 0) return undefined;
  const refuse = (message: string): never => {
    throw new StonekeepError('CONFIG', `${message} Niczego nie zapisano.`);
  };
  const find = fieldFinder(identities);
  const tables = new Set(identities.flatMap((f) => [f.entity, f.id.slice(0, -f.field.length - 1)]));
  const isThere = (name: string): boolean => tables.has(name) || find(name).length > 0;
  const names = written.map((w) => {
    const [from = '', to = '', ...more] = w.split('=').map((x) => x.trim());
    if (from === '' || to === '' || more.length > 0)
      return refuse('--rename ma postać Klient=Customer albo Klient.telefon=Customer.phone.');
    if (!isThere(to)) return refuse(`W kodzie nie ma nazwy ${printable(to)}.`);
    if (isThere(from))
      return refuse(`${printable(from)} jest nadal w kodzie, więc to nie jest zmiana nazwy.`);
    if (
      tables.has(to) &&
      find(to).length === 0 &&
      from.includes('.') &&
      !tables.has(from) &&
      to.split('.').length < from.split('.').length
    )
      return refuse(`${printable(from)} to pole, a ${printable(to)} to tabela.`);
    return { from, to };
  });
  const now = new Map(fields.map((f) => [f.id, f.category]));
  const holdsNow = new Map(identities.map((f, n) => [f.id, holds[n]]));
  /** One search in the history for a table: its columns left the map together. */
  const earlier = new Map<string, DataMap | undefined>();
  const mapOf = (from: string): DataMap | undefined => {
    if (map.fields.some((f) => f.id === from) || Object.hasOwn(map.settled ?? {}, from)) return map;
    const known = [...earlier.values()].find(
      (m) => m?.fields.some((f) => f.id === from) || Object.hasOwn(m?.settled ?? {}, from),
    );
    if (known) return known;
    if (!earlier.has(from)) earlier.set(from, mapWithName(config.root, config.datamapPath, from));
    return earlier.get(from);
  };
  return {
    names,
    on: dateInZone(new Date().toISOString()),
    changeOf: (from, to) => {
      const [is] = find(to);
      const then = mapOf(from);
      if (!is || !then) return undefined;
      const was = then.fields.find((f) => f.id === from)?.category;
      const held = then.settled?.[from];
      const [category, holding] = [now.get(is.id), holdsNow.get(is.id)];
      if (was !== undefined && was !== category)
        return `${was}, teraz ${category ?? 'nierozpoznane'}`;
      if (held !== undefined && holding !== undefined && letsInMore(held, holding))
        return `typ ${held}, teraz ${holding}`;
      return undefined;
    },
  };
}

function undo(
  root: string,
  places: Places,
  backup: string,
  shown: (file: string) => string,
  io: Io,
): number {
  const text = textOf(backup);
  if (text === undefined)
    throw new StonekeepError('CONFIG', `nie ma kopii do przywrócenia: ${shown(backup)}`);
  const files = savedFiles(text);
  // The file lies in the repository, where anybody can edit it: it may name only the files of this run.
  const known = new Set(Object.values(places).map((p: string) => posix(relative(root, p))));
  if (!files || files.some((f) => !known.has(f.path)))
    throw new StonekeepError(
      'CONFIG',
      `kopia ${shown(backup)} jest uszkodzona albo wskazuje inne pliki. Jeśli migracja zmieniła plik z nazwami, podaj go też teraz: --labels <plik>. Niczego nie przywrócono; stare wersje znajdziesz też w historii Git.`,
    );
  const edited = files.filter((f) => {
    const now = textOf(resolve(root, f.path));
    return now === undefined || (now !== f.before && sha256(now) !== f.after);
  });
  if (edited.length > 0)
    throw new StonekeepError(
      'CONFIG',
      `te pliki ktoś zmienił po migracji, a cofnięcie skasowałoby te zmiany: ${edited.map((f) => shown(resolve(root, f.path))).join(', ')}. Niczego nie przywrócono.`,
    );
  for (const f of files) writeFileAtomic(resolve(root, f.path), f.before);
  rmSync(backup);
  refreshCreated(root, places.map);
  io.stdout(
    `Przywrócono pliki sprzed migracji: ${files.map((f) => shown(resolve(root, f.path))).join(', ')}\n`,
  );
  return 0;
}

function savedFiles(text: string): SavedFile[] | undefined {
  try {
    const { version, files } = JSON.parse(text) as { version?: unknown; files?: unknown };
    const ok = (f: Partial<Record<keyof SavedFile, unknown>> | null): boolean =>
      [f?.path, f?.before, f?.after].every((v) => typeof v === 'string');
    return version === 1 && Array.isArray(files) && files.length > 0 && files.every(ok)
      ? (files as SavedFile[])
      : undefined;
  } catch {
    return undefined;
  }
}
