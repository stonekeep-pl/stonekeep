import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve } from 'node:path';
import {
  MIGRATION_BACKUP_FILENAME,
  MissingPackageError,
  StonekeepError,
  VERSION,
  ambiguousText,
  byReviewPriority,
  check,
  createDataMap,
  errorMessage,
  loadConfig,
  oneQuestionPerField,
  oldNames,
  printable,
  readDataMap,
  refuseForeignMap,
  reopened,
  settledTypes,
  reviewPriority,
  mapTooLarge,
  scan,
  serializeDataMap,
  renderReviewMarkdown,
  reviewMessage,
  toSarif,
  writeDataMap,
  type CheckResult,
  type DataMap,
  type DataMapField,
  type Reason,
  type ResolvedConfig,
} from '@stonekeep/core/scan';
// Commands are imported where they run: a static import here slows down every start.
import {
  Interrupted,
  interrupted,
  inProjectWords,
  readable,
  settledLanguage,
  typed,
  typedCommand,
  unexpected,
} from './hint.js';
import { mapMadeByInit, refreshCreated } from './created-files.js';
import type { Working } from './progress.js';
import { howToAdd } from './missing-package.js';
import type { Review } from './review-command.js';
import { saveForUndo } from './undo-copy.js';
import {
  mapAboveEn,
  mapProblemPl,
  mapTooLargePl,
  noTableRightPl,
  parserProblemPl,
} from './parser-pl.js';
import {
  because,
  categoryName,
  decisionsLeft,
  isLang,
  openLines,
  unreasonedLines,
  stateLines,
  textsOf,
  type Lang,
  unknownCategories,
  unknownCategoryLines,
} from './scan-text.js';

const ENGINE_COMMANDS = new Set(['discover', 'export', 'delete', 'mask', 'breach']);

export const EXIT_OK = 0;
export const EXIT_UNMAPPED = 1;
export const EXIT_ERROR = 2;

export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Interactive prompt; only present in a terminal: somebody has to see the question and be able to answer. */
  ask?: (question: string) => Promise<string>;
  color?: boolean;
  /**
   * A word before a long run, by the name of the work; wiped by the next thing that is printed, and `''`
   * wipes it. Only present where a person watches a terminal (`progress.ts`). Never call it for a result
   * that a program reads.
   */
  progress?: (what: Working | '', lang?: 'pl' | 'en') => void;
  /**
   * The system this process is taken for; `process.platform` when absent. Only a test sets it, to see what a
   * system says on which a change was never checked. It can only refuse more, never open anything.
   */
  platform?: string;
  /** Only a test sets it: which of the two SQLite drivers opens the file. The program takes the first that loads. */
  sqliteDriver?: 'node:sqlite' | 'better-sqlite3';
}

/** Exported for the test: a terminal is two streams. */
export async function askOn(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  question: string,
): Promise<string> {
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input, output });
  try {
    // after Ctrl+D newer versions of Node.js reject the question, older ones never answer it
    return await new Promise<string>((ok, fail) => {
      rl.once('close', () => fail(new Interrupted()));
      rl.question(question).then(ok, () => fail(new Interrupted()));
    });
  } finally {
    rl.close();
  }
}
const askTerminal = (question: string): Promise<string> =>
  askOn(process.stdin, process.stdout, question);

/**
 * A question needs somebody who can answer it and who sees it. With the output in a pipe or a file it went
 * there, and `delete --apply` waited for the answer without a word.
 */
export const canAsk = (
  input: { isTTY?: boolean | undefined },
  output: { isTTY?: boolean | undefined },
): boolean => input.isTTY === true && output.isTTY === true;

const heard = new WeakSet<NodeJS.WriteStream>();

/**
 * `stonekeep report verify … | head` closes the pipe before the end. Then nobody reads the rest, and that is
 * no error: the command goes on to its end, and its exit code stays the one of its result.
 */
function writerTo(stream: NodeJS.WriteStream): (text: string) => void {
  if (!heard.has(stream)) {
    heard.add(stream);
    stream.on('error', (error: NodeJS.ErrnoException) => {
      // Windows says EOF for the same
      if (error.code === 'EPIPE' || error.code === 'EOF') return;
      // the result did not arrive, e.g. on a full disk, so no exit code of a result may be given
      process.once('exit', () => (process.exitCode = EXIT_ERROR));
      if (stream !== process.stderr) unexpected(error, defaultIo());
    });
  }
  return (text) => {
    if (stream.writable) stream.write(text);
  };
}

const defaultIo = (): Io => ({
  stdout: writerTo(process.stdout),
  stderr: writerTo(process.stderr),
  cwd: process.cwd(),
  env: process.env,
  ...(canAsk(process.stdin, process.stdout) ? { ask: askTerminal } : {}),
  color: process.stdout.isTTY && !('NO_COLOR' in process.env),
});

/**
 * The same with a word before a long run, where a person watches the terminal. The few lines that draw it
 * are loaded only there: a pipe, a file and a build never pay for them.
 */
async function watchedIo(): Promise<Io> {
  const io = defaultIo();
  if (!process.stderr.isTTY) return io;
  const status = (await import('./progress.js')).statusLine(process.stderr, process.env);
  if (!status.working) return io;
  const ask = io.ask;
  return {
    ...io,
    stdout: status.before(io.stdout),
    stderr: status.before(io.stderr),
    ...(ask
      ? {
          ask: (question: string) => {
            status.clear();
            return ask(question);
          },
        }
      : {}),
    progress: status.working,
  };
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

/** One line per field, and under it why it was reported. Stale entries have no reason any more. */
function fieldRows(
  fields: readonly DataMapField[],
  lang: Lang,
  reasons: Readonly<Record<string, Reason>> = {},
): string {
  const catW = fields.reduce((w, f) => Math.max(w, categoryName(f.category, lang).length), 8);
  const idW = fields.reduce((w, f) => Math.max(w, printable(f.id).length), 5);
  return fields
    .map((f) => {
      const reason = reasons[f.id];
      return (
        `  ${pad(categoryName(f.category, lang), catW)}  ${pad(printable(f.id), idW)}  ${printable(f.location.file)}:${f.location.line}  (${f.rule}, ${f.confidence.toFixed(2)})\n` +
        (reason === undefined ? '' : `  ${pad('', catW)}    ${because(reason, lang)}\n`)
      );
    })
    .join('');
}

/** GitHub Actions workflow command; escape per the runner's rules. */
function ghEscapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
function ghEscapeProp(s: string): string {
  return ghEscapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}
function ghAnnotation(
  level: 'error' | 'warning' | 'notice',
  f: { location?: DataMapField['location'] | undefined },
  message: string,
  prefix = '',
): string {
  const file = f.location?.file ?? '';
  const path = prefix !== '' && file !== '' ? posix.join(prefix, file) : file;
  return `::${level} file=${ghEscapeProp(path)},line=${f.location?.line ?? 1},title=${ghEscapeProp('Stonekeep')}::${ghEscapeData(printable(message))}\n`;
}

interface CommonFlags {
  config?: string | undefined;
}

/**
 * Writes over an old or a damaged map, as always, but not over the map of another project. Returns the
 * map that was there.
 */
/** The map at its place, or nothing when there is none or it cannot be read. */
function mapIfReadable(path: string): DataMap | undefined {
  try {
    return existsSync(path) ? readDataMap(path) : undefined;
  } catch {
    return undefined;
  }
}

function refuseToReplace(config: ResolvedConfig): DataMap | undefined {
  let map: DataMap;
  try {
    map = readDataMap(config.datamapPath);
  } catch {
    return undefined;
  }
  refuseForeignMap(map, config, config.datamapPath);
  return map;
}

/**
 * The copy that the first map of version 2 left is there, and the map is of version 1 again: somebody has
 * run an older program since, and its map has lost the types of the settled columns.
 */
const scanCopyIsThere = (root: string): boolean => {
  try {
    const text = readFileSync(join(root, MIGRATION_BACKUP_FILENAME), 'utf8');
    return (JSON.parse(text) as { madeBy?: unknown }).madeBy === 'scan';
  } catch {
    return false;
  }
};
const wroteBack = (root: string, map: DataMap): boolean =>
  map.version === 1 && scanCopyIsThere(root);

/** Earlier names stay in the map as long as their field is in the code. */
const namesKept = (
  before: DataMap | undefined,
  now: readonly { id: string }[],
): DataMap['renamed'] => {
  const ids = new Set(now.map((f) => f.id));
  return Object.fromEntries(Object.entries(before?.renamed ?? {}).filter(([id]) => ids.has(id)));
};

/** What the person asked for now, then what the project has settled, then Polish. */
const languageOf = (asked: Lang | undefined, config: ResolvedConfig): Lang =>
  asked ?? config.language ?? 'pl';

/** The scanner speaks English; JSON and SARIF keep its words. */
const inLanguage = (problems: readonly string[], lang: Lang): string[] =>
  lang === 'en'
    ? [...problems]
    : problems.map((p) =>
        p.startsWith('No schema was read') ? textsOf(lang).nothingRead : parserProblemPl(p),
      );

/** What was not read ends like a copy with gaps: the result is there, and it is not whole. */
export const EXIT_INCOMPLETE = 4;

function runScan(
  path: string,
  flags: CommonFlags & {
    out?: string | undefined;
    dryRun: boolean;
    json: boolean;
    allowIncomplete: boolean;
    lang?: Lang | undefined;
    /** Every table that waits, with its line to paste: nothing is cut. */
    allQuestions?: boolean;
  },
  io: Io,
): number {
  const root = resolve(io.cwd, path);
  const config = loadConfig(root, {
    configPath: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
    datamapPath: flags.out !== undefined ? resolve(io.cwd, flags.out) : undefined,
  });
  const lang = languageOf(flags.lang, config);
  io.stderr(unknownCategoryLines(config, lang));
  const t = textsOf(lang);
  const before = flags.dryRun ? undefined : refuseToReplace(config);
  // the map before this scan, also in a dry run: a file it has fields from must not be lost unseen
  const earlier = before ?? (flags.dryRun ? mapIfReadable(config.datamapPath) : undefined);
  if (!flags.json) io.progress?.('schemas', lang);
  const scanned = scan(config, {}, earlier);
  const result = {
    ...scanned,
    toCheck: [...scanned.toCheck, ...reopened(before, scanned.settled)],
  };
  // A scan that did not read everything marks its map, and keeps what the map before it had and it could
  // not confirm: an entry is never lost because a file could not be read this time.
  const partial = result.incomplete.length > 0;
  const found = new Set(result.fields.map((f) => f.id));
  const kept = partial ? (before?.fields ?? []).filter((f) => !found.has(f.id)) : [];
  const made = createDataMap(
    [...result.fields, ...kept],
    config,
    settledTypes(result.settled),
    namesKept(before, result.identities),
  );
  const map = {
    ...made,
    // The copy of the first map of version 2 is there, and the last decision with a type is gone: the map
    // stays of version 2. Version 1 beside that copy would read as the work of an older program.
    ...(before?.version === 2 &&
      made.version === 1 &&
      scanCopyIsThere(root) && { version: 2 as const }),
    ...(partial && { incomplete: true as const }),
  };
  // An empty map would look like a result, and would replace a good one.
  const nothing = result.nothingRead === true;
  // A map that no other command would read is no result either: said before it replaces anything.
  const tooLarge = nothing ? undefined : mapTooLarge(serializeDataMap(map), map.fields.length);
  const whole =
    tooLarge !== undefined || (result.incomplete.length > 0 && !flags.allowIncomplete)
      ? EXIT_INCOMPLETE
      : EXIT_OK;
  const said: string[] = [];
  if (tooLarge !== undefined) said.push(lang === 'pl' ? mapTooLargePl(tooLarge) : tooLarge);
  let listWritten = false;
  let copyWritten = false;
  if (!flags.dryRun && !nothing && tooLarge === undefined) {
    const copy = join(root, MIGRATION_BACKUP_FILENAME);
    // A map that `init` of this program created was never read by an older one: the new version needs
    // no copy and no word about 0.9.0. Every other map of version 1 may be one that 0.9.0 still reads.
    const older =
      before?.version === 1 &&
      map.version === 2 &&
      (existsSync(copy) || !mapMadeByInit(root, config.datamapPath));
    if (older) {
      if (wroteBack(root, before)) said.push(t.olderWrote);
      else if (!existsSync(copy)) {
        const old = readFileSync(config.datamapPath, 'utf8');
        saveForUndo(copy, [
          { path: relative(root, config.datamapPath), before: old, after: serializeDataMap(map) },
        ]);
        said.push(t.newVersion);
        copyWritten = true;
      }
    }
    writeDataMap(config.datamapPath, map);
    listWritten = refreshCreated(root, config.datamapPath);
  }

  if (flags.json) {
    io.stdout(
      `${JSON.stringify(
        {
          complete: result.incomplete.length === 0,
          ...(partial && { keptFromEarlierMap: kept.length }),
          filesScanned: result.filesScanned,
          schemaFields: result.schemaFieldCount,
          datamap: flags.dryRun || nothing || tooLarge !== undefined ? null : config.datamapPath,
          ...(tooLarge !== undefined && { notWritten: tooLarge }),
          warnings: result.warnings,
          incomplete: result.incomplete,
          fields: map.fields,
          // `fields` are probable unless their rule is "override": then a person decided
          reasons: result.reasons,
          toCheck: result.toCheck,
          notAssessed: result.notAssessed,
          passedOver: result.passedOver,
          /** Tables that wait for a person: one decision settles one of them. */
          decisionsLeft: decisionsLeft(result.toCheck, result.notAssessed),
          notChecked: result.notChecked,
          ambiguous: result.ambiguous,
        },
        null,
        2,
      )}\n`,
    );
    return nothing ? EXIT_ERROR : whole;
  }

  for (const w of inLanguage(result.warnings, lang))
    io.stderr(`${lang === 'pl' ? 'uwaga' : 'warning'}: ${printable(w)}\n`);
  for (const line of said) io.stderr(`${line}\n`);
  for (const a of result.ambiguous) io.stderr(`${printable(ambiguousText(a))}\n`);
  if (nothing) {
    for (const w of inLanguage(result.incomplete, lang)) io.stderr(`error: ${printable(w)}\n`);
    io.stderr(openLines(result, lang)); // a schema that was seen and is not read
    io.stderr(`${existsSync(config.datamapPath) ? t.mapLeft : t.mapNotWritten}\n`);
    return EXIT_ERROR;
  }
  for (const w of inLanguage(result.incomplete, lang))
    io.stderr(`${lang === 'pl' ? 'nie odczytano' : 'incomplete'}: ${printable(w)}\n`);
  if (result.incomplete.length > 0) io.stderr(`${t.notWhole}\n`);
  if (partial && !flags.dryRun && tooLarge === undefined)
    io.stderr(`${t.partialMap(kept.length)}\n`);
  io.stdout(`${t.scanned(result.filesScanned, result.schemaFieldCount, map.fields.length)}\n`);
  if (map.fields.length > 0) io.stdout(fieldRows(map.fields, lang, result.reasons));
  io.stdout(stateLines(map.fields, lang, unknownCategories(config)));
  io.stdout(openLines(result, lang, { all: flags.allQuestions === true }));
  io.stdout(unreasonedLines(config, lang));
  // `scan` writes the full names into the map; the decisions in the other files keep the short ones.
  if (before !== undefined && oldNames(before, result.identities) > 0) io.stdout(`\n${oldMap(io)}`);
  io.stdout(`\n${t.notFound}\n`);
  const shown = relative(io.cwd, config.datamapPath) || config.datamapPath;
  const done = flags.dryRun
    ? t.dryRun
    : tooLarge !== undefined
      ? existsSync(config.datamapPath)
        ? t.mapLeft
        : t.mapNotWritten
      : t.wrote(shown);
  const beside = (name: string): string => slashed(relative(io.cwd, join(root, name)));
  const also =
    (listWritten ? `${t.wroteList(slashed(shown), beside('stonekeep-files.json'))}\n` : '') +
    (copyWritten ? `${t.wroteCopy(beside(MIGRATION_BACKUP_FILENAME))}\n` : '');
  io.stdout(`${done}\n${also}${t.disclaimer}\n`);
  return whole;
}

/** Scanning tools show the results of a log, not its exit code, so the failure must be one of them. */
function sarifNothingRead(log: object, incomplete: readonly string[], prefix?: string): object {
  const text = incomplete.join(' ');
  const { runs } = log as { runs: { results: object[] }[] };
  return {
    ...log,
    runs: runs.map((run) => ({
      ...run,
      invocations: [
        {
          executionSuccessful: false,
          toolExecutionNotifications: [{ level: 'error', message: { text } }],
        },
      ],
      results: [
        {
          ruleId: 'stonekeep/nothing-read',
          level: 'error',
          message: { text },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: posix.join(prefix ?? '', 'stonekeep.config.json'),
                },
                region: { startLine: 1 },
              },
            },
          ],
        },
        ...run.results,
      ],
    })),
  };
}

/** A map from before the full names: one line that leads to the command for it. */
const oldMap = (io: Io): string =>
  typed(
    'Mapa albo decyzje mają jeszcze krótkie nazwy pól. Pełne nazwy wpisze: stonekeep migracja (najpierw podgląd)\n',
    io.env,
  );

type Format = 'text' | 'json' | 'github' | 'sarif' | 'markdown';

function printCheck(
  result: CheckResult,
  format: Format,
  strict: boolean,
  allowIncomplete: boolean,
  io: Io,
  lang: Lang,
  review?: Review,
  printReview?: (review: Review, io: Io) => void,
  pathPrefix = review?.pathPrefix,
  /** In the text: every table that waits (`--pytania`), and the decisions without a reason. */
  questions: { all?: boolean; unreasoned?: string } = {},
): void {
  const t = textsOf(lang);
  const nothing = result.nothingRead === true;
  if (format === 'sarif') {
    const log = toSarif(result, strict, review?.result, { pathPrefix });
    io.stdout(
      `${JSON.stringify(nothing ? sarifNothingRead(log, result.incomplete, pathPrefix) : log, null, 2)}\n`,
    );
    return;
  }
  if (format === 'markdown' && review) {
    io.stdout(
      renderReviewMarkdown(review.result, {
        baseLabel: review.baseLabel,
        baseHadMap: review.baseHadMap,
        command: typedCommand(io.env),
      }),
    );
    return;
  }
  if (format === 'json') {
    io.stdout(
      `${JSON.stringify(
        {
          ok: result.ok,
          complete: result.incomplete.length === 0,
          ...(nothing ? { nothingRead: true } : {}),
          detected: result.detected,
          filesScanned: result.filesScanned,
          unmapped: result.unmapped,
          stale: result.stale,
          changed: result.changed.map(({ id, mapped, detected }) => ({ id, mapped, detected })),
          warnings: result.warnings,
          incomplete: result.incomplete,
          reasons: result.reasons,
          toCheck: result.toCheck,
          notAssessed: result.notAssessed,
          passedOver: result.passedOver,
          /** Tables that wait for a person: one decision settles one of them. */
          decisionsLeft: decisionsLeft(result.toCheck, result.notAssessed),
          notChecked: result.notChecked,
          ambiguous: result.ambiguous,
          ...(review
            ? {
                review: { base: review.baseLabel, baseHadMap: review.baseHadMap, ...review.result },
              }
            : {}),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  if (format === 'github') {
    for (const problem of inLanguage(result.incomplete, lang)) {
      io.stdout(
        `::${allowIncomplete ? 'warning' : 'error'} title=Stonekeep::${ghEscapeData(printable(problem))}\n`,
      );
    }
    for (const f of result.unmapped) {
      io.stdout(
        ghAnnotation(
          'error',
          f,
          t.unmappedField(f.id, categoryName(f.category, lang), f.confidence.toFixed(2)),
          pathPrefix,
        ),
      );
    }
    for (const c of result.changed) {
      io.stdout(
        ghAnnotation(
          strict ? 'error' : 'warning',
          c.field,
          t.changedField(c.id, categoryName(c.mapped, lang), categoryName(c.detected, lang)),
          pathPrefix,
        ),
      );
    }
  }

  for (const w of inLanguage(result.warnings, lang))
    io.stderr(`${lang === 'pl' ? 'uwaga' : 'warning'}: ${printable(w)}\n`);
  if (result.incomplete.length > 0) {
    io.stdout(
      `${allowIncomplete ? 'WARN' : 'FAIL'}  ${t.unreadSources(result.incomplete.length)}\n`,
    );
    for (const problem of inLanguage(result.incomplete, lang))
      io.stdout(`  ${printable(problem)}\n`);
    if (!allowIncomplete) io.stdout(`\n${t.unreadHow}\n`);
  }
  for (const a of result.ambiguous) io.stdout(`${printable(ambiguousText(a))}\n`);
  if (result.oldNames > 0 || result.ambiguous.some((a) => a.where === 'map')) io.stdout(oldMap(io));
  if (result.unmapped.length > 0) {
    io.stdout(`${t.unmapped(result.unmapped.length)}\n`);
    io.stdout(fieldRows(result.unmapped, lang, result.reasons));
    io.stdout(typed(t.resolve, io.env));
  }
  if (result.stale.length > 0) {
    io.stdout(
      `${strict ? 'FAIL' : 'WARN'}  ${t.stale(result.stale.length, `\`${typedCommand(io.env)} scan\``)}\n`,
    );
    io.stdout(fieldRows(result.stale, lang));
  }
  if (result.changed.length > 0) {
    io.stdout(`${strict ? 'FAIL' : 'WARN'}  ${t.changed(result.changed.length)}\n`);
    for (const c of result.changed)
      io.stdout(`  ${printable(c.id)}: ${c.mapped} -> ${c.detected}\n`);
  }
  if (result.ok) {
    io.stdout(`${t.ok(result.detected, result.filesScanned)}\n`);
  }
  io.stdout(openLines(result, lang, { all: questions.all === true }));
  io.stdout(questions.unreasoned ?? '');
  if (review) {
    if (format === 'github') {
      for (const n of review.result.notes ?? []) {
        io.stdout(`::warning title=Stonekeep::${ghEscapeData(reviewMessage(n))}\n`);
      }
      // GitHub shows only the first annotations of a step, so the important ones go first.
      for (const f of byReviewPriority(oneQuestionPerField(review.result.findings))) {
        if (!f.location) continue; // the job summary and SARIF show the rest
        if (!review.baseHadMap && reviewPriority(f) >= 2) continue; // a first map: all is new
        const level = f.blocking ? 'error' : reviewPriority(f) < 4 ? 'warning' : 'notice';
        io.stdout(ghAnnotation(level, f, reviewMessage(f), review.pathPrefix));
      }
    }
    printReview?.(review, io);
  }
}

async function runCheck(
  path: string,
  flags: CommonFlags & {
    datamap?: string | undefined;
    format?: string | undefined;
    strict: boolean;
    allowIncomplete: boolean;
    base?: string | undefined;
    lang?: Lang | undefined;
    allQuestions?: boolean;
  },
  io: Io,
): Promise<number> {
  const format: Format =
    flags.format === undefined
      ? io.env.GITHUB_ACTIONS === 'true'
        ? 'github'
        : 'text'
      : (flags.format as Format);
  if (!['text', 'json', 'github', 'sarif', 'markdown'].includes(format)) {
    usageProblem(
      io,
      flags.lang,
      `unknown --format "${String(flags.format)}" (expected text, json, github, sarif or markdown)`,
      resolve(io.cwd, path),
    );
    return EXIT_ERROR;
  }
  if (format === 'markdown' && flags.base === undefined) {
    usageProblem(
      io,
      flags.lang,
      '--format markdown describes changes, so it needs --base <ref>',
      resolve(io.cwd, path),
    );
    return EXIT_ERROR;
  }
  const root = resolve(io.cwd, path);
  const config = loadConfig(root, {
    configPath: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
    datamapPath: flags.datamap !== undefined ? resolve(io.cwd, flags.datamap) : undefined,
  });
  const lang = languageOf(flags.lang, config);
  io.stderr(unknownCategoryLines(config, lang));
  const datamap = readDataMap(config.datamapPath);
  if (format === 'text') io.progress?.('schemas', lang);
  const result = check(config, datamap, {
    strict: flags.strict,
    allowIncomplete: flags.allowIncomplete,
  });
  if (wroteBack(root, datamap)) io.stderr(`${textsOf(lang).olderWrote}\n`);
  // `--allow-incomplete` accepts a gap in what was read, not that nothing was read.
  const nothing = result.nothingRead === true;
  const allowIncomplete = flags.allowIncomplete && !nothing;
  const reviews = flags.base === undefined ? undefined : await import('./review-command.js');
  const review =
    flags.base === undefined
      ? undefined
      : reviews?.reviewAgainst(flags.base, config, result, {
          config: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
          datamap: flags.datamap !== undefined ? resolve(io.cwd, flags.datamap) : undefined,
        });
  // GitHub and code scanning name a file from the top of the repository, not from the project
  const pathPrefix =
    review?.pathPrefix ??
    (format === 'github' || format === 'sarif'
      ? (await import('@stonekeep/core')).pathInRepository(root)
      : undefined);
  printCheck(
    result,
    format,
    flags.strict,
    allowIncomplete,
    io,
    lang,
    review,
    reviews?.printReview,
    pathPrefix,
    { all: flags.allQuestions === true, unreasoned: unreasonedLines(config, lang) },
  );
  if (nothing) return EXIT_ERROR;
  return result.ok && review?.result.ok !== false ? EXIT_OK : EXIT_UNMAPPED;
}

/** CLI entry point. Returns the process exit code; never calls `process.exit`. */
/** Commands that read their own positional arguments. */
const SUBCOMMANDS: ReadonlySet<string> = new Set([
  'request-status',
  'zamowienia',
  'orders',
  'shop',
  'sklep',
  'retention',
  'przechowywanie',
  'report',
  'raport',
  'ankieta',
  'questionnaire',
]);

/** Every name that starts a command, for the answer to one that starts none. A test runs each of them. */
export const COMMAND_NAMES: readonly string[] = [
  ...['init', 'scan', 'check', 'policy', 'migracja', 'migrate-map', 'odlacz', 'detach'],
  ...['pr', 'zmiany', 'wydanie', 'release', 'flows', 'report', 'raport', 'przejrzystosc'],
  ...['transparency', 'panel', 'porady', 'advise', 'dokumenty', 'documents', 'ropa', 'breach'],
  ...['breach-card', 'ankieta', 'questionnaire', 'setup', 'skill', 'discover', 'delete', 'export'],
  ...['mask', 'request-status', 'retention', 'przechowywanie', 'evidence', 'zamowienia', 'orders'],
  ...['shop', 'sklep', 'mongo', 'help'],
];

const REPOSITORY_COMMANDS = new Set([
  'pr',
  'zmiany',
  'wydanie',
  'release',
  'report',
  'init',
  'statystyki',
  'stats',
]);
/** Every option of the commands that do not parse their own arguments. The help has to name each. */
export const OPTIONS = {
  config: { type: 'string', short: 'c' },
  out: { type: 'string', short: 'o' },
  datamap: { type: 'string', short: 'd' },
  format: { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  strict: { type: 'boolean', default: false },
  'allow-incomplete': { type: 'boolean', default: false },
  pytania: { type: 'boolean', default: false },
  connector: { type: 'string' },
  subject: { type: 'string' },
  'subject-env': { type: 'string' },
  'saas-identity': { type: 'string', multiple: true },
  'saas-identity-env': { type: 'string', multiple: true },
  'finish-earlier-erasure': { type: 'string' },
  plan: { type: 'string' },
  'accept-account': { type: 'string', multiple: true },
  place: { type: 'string', multiple: true },
  'retention-facts': { type: 'string' },
  'override-retention': { type: 'string' },
  mode: { type: 'string' },
  apply: { type: 'boolean', default: false },
  database: { type: 'string' },
  services: { type: 'string', multiple: true },
  'only-database': { type: 'boolean', default: false },
  undo: { type: 'boolean', default: false },
  'zakazy-pelne': { type: 'boolean', default: false },
  rename: { type: 'string', multiple: true },
  truncate: { type: 'boolean', default: false },
  'require-closable': { type: 'boolean', default: false },
  decisions: { type: 'string' },
  'assign-to': { type: 'string' },
  step: { type: 'string', multiple: true },
  received: { type: 'string' },
  reason: { type: 'string' },
  'told-on': { type: 'string' },
  due: { type: 'string' },
  confirm: { type: 'string', multiple: true },
  'with-providers': { type: 'boolean', default: false },
  role: { type: 'string' },
  client: { type: 'string' },
  issuer: { type: 'string' },
  project: { type: 'string' },
  case: { type: 'string' },
  release: { type: 'string' },
  'case-file': { type: 'string' },
  deletion: { type: 'string' },
  labels: { type: 'string' },
  demonstration: { type: 'boolean', default: false },
  'manifest-sha256': { type: 'string' },
  key: { type: 'string' },
  'public-key': { type: 'string' },
  fingerprint: { type: 'string' },
  'passphrase-env': { type: 'string' },
  rules: { type: 'string' },
  facts: { type: 'string' },
  request: { type: 'boolean', default: false },
  'shop-rules': { type: 'string' },
  'request-date': { type: 'string' },
  'request-ref': { type: 'string' },
  'identity-confirmed': { type: 'boolean', default: false },
  base: { type: 'string' },
  'fail-on-new': { type: 'boolean', default: false },
  pokaz: { type: 'string' },
  popraw: { type: 'string' },
  zastosuj: { type: 'boolean', default: false },
  akceptuj: { type: 'string' },
  wlasciciel: { type: 'string' },
  uzasadnienie: { type: 'string' },
  do: { type: 'string' },
  engine: { type: 'string' },
  model: { type: 'string' },
  offline: { type: 'boolean', default: false },
  preview: { type: 'boolean', default: false },
  send: { type: 'boolean', default: false },
  alias: { type: 'string', multiple: true },
  ropa: { type: 'string' },
  lang: { type: 'string' },
  date: { type: 'string' },
  init: { type: 'boolean', default: false },
  ci: { type: 'string' },
  from: { type: 'string' },
  force: { type: 'boolean', default: false },
  tables: { type: 'string', multiple: true },
  aware: { type: 'string' },
  discovered: { type: 'string' },
  card: { type: 'string' },
  entry: { type: 'string' },
  questionnaire: { type: 'string' },
  status: { type: 'string' },
  evidence: { type: 'string', multiple: true },
  note: { type: 'string' },
  answer: { type: 'string' },
  scope: { type: 'string' },
  'valid-until': { type: 'string' },
  revision: { type: 'string' },
  zip: { type: 'boolean', default: false },
  'nadpisz-nowsze': { type: 'boolean', default: false },
  template: { type: 'boolean', default: false },
  'confirm-deadline-change': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
} as const;

const slashed = (path: string): string => path.replace(/\\/g, '/');

/** A command typed in a way it does not take, said in the language of the project. */
function usageProblem(io: Io, asked: string | undefined, english: string, root = io.cwd): void {
  const said = settledLanguage(asked, root) === 'en' ? english : mapProblemPl(english);
  io.stderr(`error: ${said}\n`);
}

const readsRepository = (argv: readonly string[]): boolean =>
  REPOSITORY_COMMANDS.has(argv[0] ?? '') ||
  argv.some((a) => a === '--base' || a.startsWith('--base='));

export async function main(argv: readonly string[], given?: Io): Promise<number> {
  const io = inProjectWords(readable(given ?? (await watchedIo())), argv);
  // a command that reads the repository reads it once; the panel serves for hours and reads it anew
  // for each request. The core is loaded here only for those commands, which load it anyway.
  const close = readsRepository(argv)
    ? (await import('@stonekeep/core')).openGitRun()
    : () => undefined;
  try {
    return await run(argv, io);
  } catch (error) {
    return error instanceof Interrupted ? interrupted(io) : unexpected(error, io);
  } finally {
    // a command that printed nothing leaves no word behind either
    io.progress?.('');
    close();
  }
}

async function run(argv: readonly string[], io: Io): Promise<number> {
  if (argv[0] === 'przejrzystosc' || argv[0] === 'przejrzystość' || argv[0] === 'transparency') {
    // own options and Polish help: see `stonekeep przejrzystosc --help`
    const { runTransparencyCommand } = await import('./transparency-command.js');
    return runTransparencyCommand(argv.slice(1), io);
  }
  if (argv[0] === 'ropa' && /^przetwarzaj[aą]cy$/.test(argv[1] ?? '')) {
    const { runProcessorRecordCommand } = await import('./ropa-processor-command.js');
    return runProcessorRecordCommand(argv.slice(2), io);
  }
  if (argv[0] === 'dpia') {
    const { runDpiaCommand } = await import('./dpia-command.js');
    return runDpiaCommand(argv.slice(1), io);
  }
  if (argv[0] === 'audyt') {
    const { runAuditCommand } = await import('./audyt-command.js');
    return runAuditCommand(argv.slice(1), io);
  }
  if (argv[0] === 'pr' || argv[0] === 'zmiany') {
    const { runPrCommand } = await import('./pr-command.js');
    return runPrCommand(argv.slice(1), io);
  }
  if (argv[0] === 'wydanie' || argv[0] === 'release') {
    const { runReleaseCommand } = await import('./release-command.js');
    return runReleaseCommand(argv.slice(1), io);
  }
  if (argv[0] === 'statystyki' || argv[0] === 'stats') {
    const { runStatisticsCommand } = await import('./statystyki-command.js');
    return runStatisticsCommand(argv.slice(1), io);
  }
  if (argv[0] === 'mongo') {
    // own options and Polish help: see `stonekeep mongo --help`
    const { runMongoCommand } = await import('./mongo-commands.js');
    return runMongoCommand(argv.slice(1), io);
  }
  if (argv[0] === 'uslugi' || argv[0] === 'usługi' || argv[0] === 'services') {
    const { runServicesCommand } = await import('./uslugi-command.js');
    return runServicesCommand(argv.slice(1), io);
  }
  if (argv[0] === 'panel') {
    const { runPanelCommand } = await import('./panel-command.js');
    return runPanelCommand(argv.slice(1), io);
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: OPTIONS,
    });
  } catch (error) {
    const { parseProblemPl } = await import('./usage-pl.js');
    const said =
      settledLanguage(undefined, io.cwd) === 'en'
        ? errorMessage(error)
        : parseProblemPl(error, Object.keys(OPTIONS));
    io.stderr(`error: ${said}\n${(await import('./help.js')).seeHelp(typedCommand(io.env))}`);
    return EXIT_ERROR;
  }

  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return EXIT_OK;
  }
  const [command, ...rest] = positionals;
  const isEngine = command !== undefined && ENGINE_COMMANDS.has(command);
  const isEvidence = command === 'evidence';
  const isAi = command === 'setup' || command === 'skill';
  const parsesOwnArgs = isEngine || isEvidence || isAi || (command && SUBCOMMANDS.has(command));
  const [path = '.', ...extra] = parsesOwnArgs ? ['.'] : rest;
  if (values.help || command === undefined || command === 'help') {
    const about = command === 'help' ? rest[0] : values.help ? command : undefined;
    // the texts are loaded only when somebody asks for them
    const { helpFor } = await import('./help.js');
    io.stdout(typed(helpFor(about, typedCommand(io.env)), io.env));
    return command === undefined && !values.help ? EXIT_ERROR : EXIT_OK;
  }
  if (extra.length > 0) {
    usageProblem(io, values.lang, `unexpected arguments: ${extra.join(' ')}`);
    return EXIT_ERROR;
  }

  try {
    if (command === 'setup' || command === 'skill') {
      if (rest.length > 0) {
        usageProblem(io, values.lang, `unexpected arguments: ${rest.join(' ')}`);
        return EXIT_ERROR;
      }
      const { runAiCommand } = await import('./ai-commands.js');
      return await runAiCommand(
        command,
        {
          connector: values.connector,
          datamap: values.datamap,
          model: values.model,
          out: values.out,
          offline: values.offline,
          preview: values.preview,
          send: values.send,
          alias: values.alias,
        },
        io,
      );
    }
    if (command === 'zamowienia' || command === 'orders') {
      const { runOrdersCommand } = await import('./orders-command.js');
      return runOrdersCommand(rest, { role: values.role, json: values.json }, io);
    }
    if (command === 'shop' || command === 'sklep') {
      const { runShopCommand, runShopConfig, runShopSearch } = await import('./shop-command.js');
      if (rest[0] === 'konfiguracja' || rest[0] === 'config') return await runShopConfig(rest, io);
      if (rest[0] === 'szukaj' || rest[0] === 'find')
        return await runShopSearch(rest, { env: values['subject-env'], json: values.json }, io);
      return runShopCommand(
        rest,
        {
          format: values.format,
          shopRules: values['shop-rules'],
          requestDate: values['request-date'],
          requestRef: values['request-ref'],
          identityConfirmed: values['identity-confirmed'],
        },
        io,
      );
    }
    if (command === 'retention' || command === 'przechowywanie') {
      if (rest[0] !== 'plan' || rest.length > 1) {
        throw new StonekeepError(
          'CONFIG',
          'usage: stonekeep retention plan --rules <file> --facts <file> [--request] [--json]',
        );
      }
      const { runRetentionPlan } = await import('./retention-command.js');
      return runRetentionPlan(
        { rules: values.rules, facts: values.facts, request: values.request, json: values.json },
        io,
      );
    }
    if (command === 'ankieta' || command === 'questionnaire') {
      const { runQuestionnaireCommand } = await import('./ankieta-command.js');
      return await runQuestionnaireCommand(
        rest,
        {
          questionnaire: values.questionnaire,
          status: values.status,
          evidence: values.evidence,
          note: values.note,
          answer: values.answer,
          scope: values.scope,
          validUntil: values['valid-until'],
          revision: values.revision,
          role: values.role,
          client: values.client,
          project: values.project,
          format: values.format,
          out: values.out,
          date: values.date,
          manifestSha256: values['manifest-sha256'],
          key: values.key,
          passphraseEnv: values['passphrase-env'],
          publicKey: values['public-key'],
          fingerprint: values.fingerprint,
          zip: values.zip,
          overrideNewer: values['nadpisz-nowsze'],
          strict: values.strict,
          json: values.json,
          dryRun: values['dry-run'],
        },
        io,
      );
    }
    if (command === 'report' || command === 'raport') {
      const { runReportCommand } = await import('./report-command.js');
      return runReportCommand(
        rest,
        {
          client: values.client,
          issuer: values.issuer,
          project: values.project,
          caseNumber: values.case,
          deletion: values.deletion,
          caseFile: values['case-file'],
          decisions: values.decisions,
          labels: values.labels,
          base: values.base,
          out: values.out,
          demonstration: values.demonstration,
          release: values.release,
          manifestSha256: values['manifest-sha256'],
          key: values.key,
          publicKey: values['public-key'],
          fingerprint: values.fingerprint,
          passphraseEnv: values['passphrase-env'],
          force: values.force,
        },
        io,
      );
    }
    if (command === 'request-status') {
      const file = rest[0];
      if (file === undefined || rest.length > 1) {
        throw new StonekeepError(
          'CONFIG',
          'usage: stonekeep request-status <report.json> [--decisions <file.yaml>] [--assign-to <role> --received <date>] [--confirm <system:resource> --role <role> --evidence <ref>]',
        );
      }
      const { runRequestStatus } = await import('./request-status-command.js');
      return runRequestStatus(
        file,
        {
          decisions: values.decisions,
          json: values.json,
          assignTo: values['assign-to'],
          step: values.step,
          received: values.received,
          due: values.due,
          reason: values.reason,
          toldOn: values['told-on'],
          confirm: values.confirm,
          role: values.role,
          evidence: values.evidence?.join(', '),
        },
        io,
      );
    }
    if (isEvidence) {
      const { runEvidenceCommand } = await import('./evidence-commands.js');
      return await runEvidenceCommand(
        rest,
        {
          connector: values.connector,
          subject: values.subject,
          subjectEnv: values['subject-env'],
          out: values.out,
          json: values.json,
        },
        io,
      );
    }
    if (isEngine) {
      if (rest.length > 0) {
        usageProblem(io, values.lang, `unexpected arguments: ${rest.join(' ')}`);
        return EXIT_ERROR;
      }
      const { runEngineCommand } = await import('./engine-commands.js');
      return await runEngineCommand(
        command,
        {
          connector: values.connector,
          subject: values.subject,
          subjectEnv: values['subject-env'],
          saasIdentity: values['saas-identity'],
          saasIdentityEnv: values['saas-identity-env'],
          finishEarlierErasure: values['finish-earlier-erasure'],
          plan: values.plan,
          acceptAccount: values['accept-account'],
          place: values.place,
          retentionFacts: values['retention-facts'],
          overrideRetention: values['override-retention'],
          mode: values.mode,
          out: values.out,
          apply: values.apply,
          database: values.database,
          services: values.services,
          onlyDatabase: values['only-database'],
          dryRun: values['dry-run'],
          truncate: values.truncate,
          requireClosable: values['require-closable'],
          withProviders: values['with-providers'],
          json: values.json,
          tables: values.tables,
          aware: values.aware,
          discovered: values.discovered,
          lang: values.lang,
          ropa: values.ropa,
        },
        io,
      );
    }
    if (command === 'breach-card') {
      if (rest.length > 0) {
        usageProblem(io, values.lang, `unexpected arguments: ${rest.join(' ')}`);
        return EXIT_ERROR;
      }
      const { runBreachCardCommand } = await import('./breach-card-command.js');
      return runBreachCardCommand(
        {
          card: values.card,
          entry: values.entry,
          template: values.template,
          confirmDeadlineChange: values['confirm-deadline-change'],
          dryRun: values['dry-run'],
          json: values.json,
          out: values.out,
        },
        io,
      );
    }
    const { lang } = values;
    if ((command === 'scan' || command === 'check') && lang !== undefined && !isLang(lang)) {
      usageProblem(io, undefined, `unknown --lang "${lang}" (expected pl or en)`);
      return EXIT_ERROR;
    }
    const spoken = lang !== undefined && isLang(lang) ? lang : undefined;
    switch (command) {
      case 'scan':
        return runScan(
          path,
          {
            config: values.config,
            out: values.out ?? values.datamap,
            dryRun: values['dry-run'],
            json: values.json,
            allowIncomplete: values['allow-incomplete'],
            lang: spoken,
            allQuestions: values.pytania,
          },
          io,
        );
      case 'check':
        return await runCheck(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            format: values.format,
            strict: values.strict,
            allowIncomplete: values['allow-incomplete'],
            base: values.base,
            lang: spoken,
            allQuestions: values.pytania,
          },
          io,
        );
      case 'flows': {
        const { runFlowsCommand } = await import('./flows-command.js');
        return await runFlowsCommand(
          resolve(io.cwd, path),
          {
            config: values.config !== undefined ? resolve(io.cwd, values.config) : undefined,
            datamap: values.datamap !== undefined ? resolve(io.cwd, values.datamap) : undefined,
            format: values.json ? 'json' : values.format,
            base: values.base,
            failOnNew: values['fail-on-new'],
            show: values.pokaz,
            fix: values.popraw,
            apply: values.zastosuj,
            accept: values.akceptuj,
            owner: values.wlasciciel,
            reason: values.uzasadnienie,
            until: values.do,
            init: values.init,
            engine: values.engine,
          },
          io,
        );
      }
      case 'policy': {
        const { runPolicyCommand } = await import('./review-command.js');
        return runPolicyCommand(
          resolve(io.cwd, path),
          {
            config: values.config !== undefined ? resolve(io.cwd, values.config) : undefined,
            datamap: values.datamap !== undefined ? resolve(io.cwd, values.datamap) : undefined,
            init: values.init,
            dryRun: values['dry-run'],
          },
          io,
        );
      }
      case 'porady':
      case 'advise': {
        const { runAdviceCommand } = await import('./rodo-commands.js');
        return runAdviceCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            lang: values.lang,
            format: values.format,
            out: values.out,
            strict: values.strict,
          },
          io,
        );
      }
      case 'dokumenty':
      case 'documents': {
        const { runDocumentsCommand } = await import('./rodo-commands.js');
        return runDocumentsCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            out: values.out,
            date: values.date,
            force: values.force,
            dryRun: values['dry-run'],
          },
          io,
        );
      }
      case 'init': {
        const { runInitAndList } = await import('./created-files.js');
        return await runInitAndList(
          path,
          {
            lang: values.lang,
            ci: values.ci,
            from: values.from,
            dryRun: values['dry-run'],
            force: values.force,
          },
          io,
        );
      }
      case 'migracja':
      case 'migrate-map': {
        const { runMigrateCommand } = await import('./migrate-command.js');
        return await runMigrateCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            labels: values.labels,
            narrowBans: values['zakazy-pelne'],
            rename: values.rename,
            apply: values.apply,
            undo: values.undo,
          },
          io,
        );
      }
      case 'odlacz':
      case 'odłącz':
      case 'detach': {
        const { runDetachCommand } = await import('./detach-command.js');
        return await runDetachCommand(path, { apply: values.apply, dryRun: values['dry-run'] }, io);
      }
      case 'ropa': {
        const { runRopaCommand } = await import('./ropa-commands.js');
        return runRopaCommand(
          path,
          {
            config: values.config,
            datamap: values.datamap,
            ropa: values.ropa,
            lang: values.lang,
            format: values.format,
            out: values.out,
            date: values.date,
            init: values.init,
            strict: values.strict,
          },
          io,
        );
      }
      default: {
        const { unknownCommandPl } = await import('./usage-pl.js');
        const said =
          settledLanguage(values.lang, io.cwd) === 'en'
            ? `unknown command "${command}"`
            : unknownCommandPl(command, COMMAND_NAMES);
        io.stderr(`error: ${said}\n${(await import('./help.js')).seeHelp(typedCommand(io.env))}`);
        return EXIT_ERROR;
      }
    }
  } catch (error) {
    if (error instanceof MissingPackageError) {
      io.stderr(`error: ${howToAdd(error, command)}\n`);
      return EXIT_ERROR;
    }
    if (error instanceof StonekeepError) {
      const english =
        settledLanguage(
          values.lang,
          resolve(io.cwd, path),
          values.config && resolve(io.cwd, values.config),
        ) === 'en';
      const said = english
        ? mapAboveEn(error.message)
        : ((await import('./category-help.js')).wrongCategoryPl(error) ??
          mapProblemPl(error.message));
      io.stderr(`error: ${typed(said, io.env)}\n`);
      const rights =
        error.code === 'DATABASE'
          ? noTableRightPl(error.message, command === 'export' || command === 'discover')
          : undefined;
      if (rights !== undefined) io.stderr(`wskazówka: ${rights}\n`);
      return EXIT_ERROR;
    }
    throw error;
  }
}
