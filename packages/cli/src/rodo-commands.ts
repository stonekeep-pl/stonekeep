import { existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import {
  StonekeepError,
  ROPA_FILENAME,
  adviseProject,
  createDataMap,
  dateInZone,
  errorMessage,
  generateDocumentPack,
  loadConfig,
  readDataMap,
  readRopaFile,
  renderAdviceMarkdown,
  renderAdviceText,
  scan,
  ownFile,
  writeFileAtomic,
  type DataMap,
  type ResolvedConfig,
  type RopaConfig,
} from '@stonekeep/core';
import { ciChecks } from './ci.js';
import { fromKit, speaking } from './hint.js';
import type { Io } from './index.js';
import { noteOpenQuestions } from './open-questions.js';
import { PARTIAL_MAP_EN, PARTIAL_MAP_PL } from './partial-map.js';

export const DOCUMENTS_DIR = 'rodo';

interface ProjectContext {
  config: ResolvedConfig;
  root: string;
  datamap: DataMap;
  datamapFromScan: boolean;
  ropa: RopaConfig | undefined;
  ropaError: string | undefined;
  hasCi: boolean;
  hasDocuments: boolean;
}

function gitRoot(start: string): string | undefined {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** A workflow that may check this project counts: advice must not ask for a second one. */
function hasStonekeepCi(root: string): boolean {
  const repo = gitRoot(root) ?? root;
  return ciChecks(repo, relative(repo, root).split(sep).join('/')) !== 'no';
}

/** Datamap (committed, or a live scan), ROPA (if any) and process facts for one project. */
function loadProject(
  path: string,
  io: Io,
  { config, datamap: map }: { config?: string | undefined; datamap?: string | undefined },
): ProjectContext {
  const root = resolve(io.cwd, path);
  const cfg = loadConfig(root, {
    configPath: config !== undefined ? resolve(io.cwd, config) : undefined,
    datamapPath: map !== undefined ? resolve(io.cwd, map) : undefined,
  });
  let datamap: DataMap;
  let datamapFromScan = false;
  if (existsSync(cfg.datamapPath)) {
    datamap = readDataMap(cfg.datamapPath);
  } else {
    datamap = createDataMap(scan(cfg).fields, cfg);
    datamapFromScan = true;
  }
  let ropa: RopaConfig | undefined;
  let ropaError: string | undefined;
  const ropaPath = join(root, ROPA_FILENAME);
  if (existsSync(ropaPath)) {
    try {
      ropa = readRopaFile(ropaPath);
    } catch (error) {
      ropaError = errorMessage(error);
    }
  }
  return {
    config: cfg,
    root,
    datamap,
    datamapFromScan,
    ropa,
    ropaError,
    hasCi: hasStonekeepCi(root),
    hasDocuments: existsSync(join(root, DOCUMENTS_DIR, 'README.md')),
  };
}

/** `--lang`, then `language` of the project, then Polish. */
function parseLang(value: string | undefined, config: ResolvedConfig): 'pl' | 'en' {
  const v = value ?? config.language ?? 'pl';
  if (v !== 'pl' && v !== 'en') {
    throw new StonekeepError('CONFIG', `unknown --lang "${v}" (expected pl or en)`);
  }
  return v;
}

export interface AdviceFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  lang?: string | undefined;
  format?: string | undefined;
  out?: string | undefined;
  strict: boolean;
  /** For tests: as if the program came from the pilot kit. */
  kit?: boolean;
}

/**
 * What to do about a project without CI, said by a program of the pilot kit: the job that `init` writes
 * fetches Stonekeep from npm, which need not have this version, so the kit's own files are the way.
 */
export const KIT_CI_ACTION = {
  pl: 'Ten program pochodzi z zestawu pilotażowego: użyj gotowego zadania z folderu ci zestawu (ci/github.yml albo ci/gitlab.yml), kroki są na początku każdego pliku. Zadanie, które zapisuje stonekeep init --ci github, pobierałoby Stonekeep z npm, a nie z zestawu.',
  en: 'This program comes from the pilot kit: use a ready job from the folder ci of the kit (ci/github.yml or ci/gitlab.yml); the steps are at the top of each file. The job that stonekeep init --ci github writes would fetch Stonekeep from npm, not from the kit.',
} as const;

/** `stonekeep porady [path]` (alias `advise`): project-specific RODO checklist. */
export const runAdviceCommand = (path: string, flags: AdviceFlags, io: Io): number =>
  speaking(io, (spoken) => advise(path, flags, io, spoken));

function advise(path: string, flags: AdviceFlags, plain: Io, io: Io): number {
  const format = flags.format ?? 'text';
  if (!['text', 'markdown', 'json'].includes(format)) {
    throw new StonekeepError(
      'CONFIG',
      `unknown --format "${format}" (expected text, markdown or json)`,
    );
  }
  const project = loadProject(path, io, flags);
  const lang = parseLang(flags.lang, project.config);
  if (project.ropaError !== undefined) {
    io.stderr(
      lang === 'pl'
        ? `uwaga: nie udało się odczytać ${ROPA_FILENAME}, porady pomijają rejestr:\n${project.ropaError}\n`
        : `warning: could not read ${ROPA_FILENAME}; advice ignores the record:\n${project.ropaError}\n`,
    );
  }
  if (project.datamapFromScan && format === 'text') {
    io.stderr(
      lang === 'pl'
        ? 'uwaga: brak stonekeep-datamap.json, porady na podstawie bieżącego skanu (zacznij od: stonekeep init)\n'
        : 'warning: no stonekeep-datamap.json; advice uses a live scan (start with: stonekeep init)\n',
    );
  }
  if (format === 'text') noteOpenQuestions(project.config, io, lang);
  const partial = project.datamap.incomplete === true;
  if (partial)
    io.stderr(
      `${lang === 'pl' ? 'uwaga' : 'warning'}: ${lang === 'pl' ? PARTIAL_MAP_PL : PARTIAL_MAP_EN}\n`,
    );
  const kit = flags.kit ?? fromKit();
  const advice = adviseProject({
    datamap: project.datamap,
    ropa: project.ropa,
    hasCi: project.hasCi,
    hasDocuments: project.hasDocuments,
    language: lang,
  }).map((a) => (kit && a.id === 'noCi' ? { ...a, action: KIT_CI_ACTION[lang] } : a));
  const said = lang === 'pl' ? PARTIAL_MAP_PL : PARTIAL_MAP_EN;
  const output =
    format === 'json'
      ? `${JSON.stringify(partial ? { mapIncomplete: said, advice } : advice, null, 2)}\n`
      : format === 'markdown'
        ? `${partial ? `> ${said}\n\n` : ''}${renderAdviceMarkdown(advice, lang)}`
        : renderAdviceText(advice, lang);
  if (flags.out !== undefined) {
    const file = resolve(io.cwd, flags.out);
    writeFileAtomic(file, output);
    io.stdout(`${lang === 'pl' ? 'Zapisano' : 'Wrote'} ${relative(io.cwd, file) || file}\n`);
  } else {
    // JSON and Markdown go to other people and programs, the text to who runs it now
    (format === 'text' ? io : plain).stdout(output);
  }
  return flags.strict && advice.some((a) => a.severity === 'high') ? 1 : 0;
}

export interface DocumentsFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  out?: string | undefined;
  date?: string | undefined;
  force: boolean;
  dryRun: boolean;
}

/** `stonekeep dokumenty [path]` (alias `documents`): Polish RODO document pack. */
export const runDocumentsCommand = (path: string, flags: DocumentsFlags, io: Io): number =>
  speaking(io, (spoken) => writeDocuments(path, flags, spoken));

function writeDocuments(path: string, flags: DocumentsFlags, io: Io): number {
  if (flags.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(flags.date)) {
    throw new StonekeepError('CONFIG', `--date must be YYYY-MM-DD, got "${flags.date}"`);
  }
  const project = loadProject(path, io, flags);
  if (project.ropaError !== undefined) {
    io.stderr(
      `uwaga: nie udało się odczytać ${ROPA_FILENAME}; dokumenty będą zawierać więcej pól do uzupełnienia:\n${project.ropaError}\n`,
    );
  }
  noteOpenQuestions(project.config, io, 'pl');
  const partial = project.datamap.incomplete === true;
  if (partial) io.stderr(`uwaga: ${PARTIAL_MAP_PL}\n`);
  const outDir =
    flags.out !== undefined ? resolve(io.cwd, flags.out) : join(project.root, DOCUMENTS_DIR);
  const files = generateDocumentPack({
    ropa: project.ropa,
    datamap: project.datamap,
    asOf: flags.date ?? dateInZone(new Date().toISOString()),
  }).map((f) =>
    // each document says it under its title, so that it is not handed over as if it were whole
    partial && f.path.endsWith('.md')
      ? {
          ...f,
          content: /^# [^\n]*\n/.test(f.content)
            ? f.content.replace(/^(# [^\n]*\n)/, `$1\n> **Uwaga.** ${PARTIAL_MAP_PL}\n`)
            : `> **Uwaga.** ${PARTIAL_MAP_PL}\n\n${f.content}`,
        }
      : f,
  );
  const shown = (p: string) => relative(io.cwd, p).split(sep).join('/') || p;

  io.stdout('Pakiet dokumentów RODO\n');
  if (flags.dryRun) io.stdout('Tryb próbny: nic nie zostanie zapisane.\n');
  io.stdout('\n');
  let written = 0;
  for (const f of files) {
    const target = join(outDir, ...f.path.split('/'));
    const exists = existsSync(target);
    if (exists && !flags.force) {
      io.stdout(`  = ${shown(target)}  (pominięto, plik już istnieje; nadpisz: --force)\n`);
      continue;
    }
    if (!flags.dryRun) {
      writeFileAtomic(flags.out === undefined ? ownFile(project.root, target) : target, f.content);
    }
    written++;
    io.stdout(
      `  + ${shown(target)}  (${flags.dryRun ? 'zostanie utworzony' : exists ? 'nadpisano' : 'utworzono'})\n`,
    );
  }
  const todo = files.reduce((n, f) => n + (f.content.match(/\[UZUPEŁNIJ:/g)?.length ?? 0), 0);
  io.stdout(
    `\nPlików: ${written} z ${files.length}. Pól do uzupełnienia: ${todo} (oznaczone jako [UZUPEŁNIJ: …]).\n` +
      (project.ropa === undefined
        ? 'Wskazówka: uzupełnij rejestr (stonekeep ropa --init --lang pl), a Stonekeep wypełni dokumenty za Ciebie.\n'
        : '') +
      'Wzory nie stanowią porady prawnej. Dostosuj je do swojej sytuacji.\n',
  );
  return 0;
}
