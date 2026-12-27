/**
 * `stonekeep flows`, version 2: possible paths of personal data in the code of a project, across
 * functions and files, in TypeScript, JavaScript, PHP and Python. Files are read as text. Nothing of the
 * project is executed, installed or sent anywhere.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { classify } from '../../classifier.js';
import type { FieldOverride } from '../../config.js';
import { StonekeepError } from '../../errors.js';
import { boundAddresses, isComponentFile, typeScriptIn } from '../../changes/component.js';
import { DEFAULT_EXCLUDED_DIRS, globToRegExp, listFiles } from '../../files.js';
import { formatZodError, type RuleSet } from '../../rules.js';
import { MAX_FILE_BYTES, decodeSource } from '../../scanner.js';
import { compareStrings } from '../../text.js';
import type { DataMap, DataMapField } from '../../types.js';
import { flowsConfigSchema, type FlowsConfig, type FlowsConfigInput } from '../config.js';
import { FlowBudgetError, loadTypeScript, type TypeScript } from '../internal.js';
import type { FlowConfigWarning } from '../types.js';
import {
  Engine,
  type Escape,
  type FieldJudgement,
  type RawFinding,
  type Target,
} from './engine.js';
import { foreignForms, bladeToPhp, twigToPhp } from './address.js';
import {
  CI_DIR,
  DECLARATIONS,
  JS_FILE,
  PHP_FILE,
  PY_FILE,
  TS_FILE,
  TWIG_FILE,
  isBundle,
  isCodeFile,
  skippedKind,
} from './files.js';
import { digest } from './ids.js';
import { EditRules } from './rules.js';
import { wordsOf, type Aside } from './unused.js';
import { emptyProgram, type Pos } from './ir.js';
import type { FieldRef, Taint } from './values.js';
import { lowerPhp } from './php-front.js';
import {
  PATH_LIMITS,
  type CoverageItem,
  type PathCertainty,
  type PathCoverage,
  type PathFinding,
  type PathLimit,
  type PathLocation,
  type PathReport,
} from './report.js';
import { lowerTypeScript, type PathAliases, type SourceText } from './ts-front.js';

export const PATHS_TIME_BUDGET_MS = 120_000;
/** Shares of the time: reading has to leave enough for following what was read. */
const READ_TS = 0.4;
const READ_ALL = 0.6;
/** What is left after it goes to the question which paths `--popraw` can cut. */
const FOLLOW = 0.9;
/** Everything was followed once, but the time was too short to follow changed shared values again. */
export const NOT_SETTLED = 'not_settled';
/** Below it a name alone says too little (`name`, `code`). */
const NAME_CONFIDENCE = 0.55;
/** From here on the name says it whoever the object belongs to (`phone`, `pesel`). */
const STRONG_NAME = 0.7;
const MAX_PLACES = 20;

/** Code that may handle data and that this analysis does not read. */
const OTHER_CODE =
  /\.(?:ipynb|rb|java|kt|kts|cs|go|rs|scala|swift|dart|ex|exs|vue|svelte|astro|twig|tpl|pl|lua|groovy)$/i;

export interface Unassessed {
  fields: readonly { entity: string; field: string }[];
  tables: readonly { table: string; columns: readonly string[] }[];
  /**
   * Tables that the schema describes: `describedTables()`. A whole row of another table that goes to
   * somebody outside is asked about. Not given: nothing is known of the schema, and nothing is asked.
   */
  described?: readonly string[] | undefined;
}

/**
 * Every table that a scan read, with or without a person in it. A row of one of them holds what the schema
 * says; a row of any other table holds what nobody here knows.
 */
export function describedTables(found: { identities: readonly { entity: string }[] }): string[] {
  return [...new Set(found.identities.map((f) => f.entity))].sort();
}

const lastName = (table: string): string => table.split('.').pop()?.toLowerCase() ?? '';

export interface AnalysePathsOptions {
  /** Project root; the same one the data map was made from. */
  root: string;
  config: FlowsConfigInput;
  map: DataMap;
  /** The map is empty because the project has no schema, not because the schema has no fields. */
  noSchema?: boolean | undefined;
  ruleSet: RuleSet;
  overrides?: Readonly<Record<string, FieldOverride>> | undefined;
  exclude?: readonly string[] | undefined;
  /** What a scan left open: fields that no name settles, and tables that nobody has assessed. */
  unassessed?: Unassessed | undefined;
  timeBudgetMs?: number | undefined;
  /** Clock of the limit, in milliseconds. Only for tests. */
  now?: (() => number) | undefined;
  /**
   * Read these too, whatever their folder (`dist`, `vendor`) or a mark `@generated` says: the files of a
   * change that git keeps. Only `exclude`, a test and a minified library are left out.
   */
  always?: readonly string[] | undefined;
  /** Files of a change. A value that nobody knows is asked about there, when it goes somewhere. */
  askIn?: readonly string[] | undefined;
  /** What `onHosts` told of the earlier version. See `EngineOptions`. */
  hostsBefore?: ReadonlySet<string> | undefined;
  /** Called with the constants of the code and their hosts, as `nameWithHost`. */
  onHosts?: ((hosts: ReadonlySet<string>) => void) | undefined;
  /** Called with each call to a constant whose host is another one than in `hostsBefore`. */
  onMoved?: ((call: MovedCall) => void) | undefined;
  /** Called with each field whose way ends at a place that cannot be followed. */
  onLost?: ((lost: LostField) => void) | undefined;
  /** Called with each file whose text was read: what is not named was not seen at all. */
  onRead?: ((file: string) => void) | undefined;
  /** Read and followed before the others: if the time is short, it goes to these files. */
  first?: readonly string[] | undefined;
  /** Every field counts and not only personal ones: the check of a fix has to see what else is lost. */
  everyField?: boolean | undefined;
  /** Work out `fixable` only for paths with these ids. It takes time, and `pr` has no use for it. */
  fixesFor?: readonly string[] | undefined;
  /** `false`: no result is kept between passes. Only for the test that this changes nothing. */
  reuse?: boolean | undefined;
  /** Texts to use instead of the files on disk: an edit is checked before it is written. */
  overlay?: ReadonlyMap<string, string> | undefined;
  /** Use this scope instead of the one of the project: a base version is compared as the same project. */
  scope?: PathReport['scope'] | undefined;
}

/** A call whose code is the same as before, and only the constant with its address is not. */
export interface MovedCall {
  /** What makes the call, e.g. `fetch`. */
  via: string;
  host: string;
  name: string;
  location: PathLocation;
}

/** Nobody can tell where the value goes from here. */
export interface LostField {
  source: Pick<
    PathFinding['source'],
    'entity' | 'model' | 'field' | 'fieldIds' | 'severalTables' | 'category'
  >;
  location: PathLocation;
}

/** What the fix needs and the report does not say: offsets of the piece of code to change. */
export interface FindingSites {
  id: string;
  variant: string;
  raws: RawFinding[];
}

/** Where one field arrives, questions and unknown functions included. */
export interface Reach {
  /** Of the finding; none for a place that is no finding. */
  id?: string | undefined;
  title: string;
  places: PathLocation[];
  /** The value is only assumed: a parameter of a function that nobody in the project calls. */
  isAssumed: boolean;
}

export interface PathAnalysis {
  report: PathReport;
  sites: ReadonlyMap<string, FindingSites>;
  /** Everything that arrives anywhere, to see what a fix changed. */
  reach: ReadonlyMap<string, Reach>;
  /** What an edit may do without changing anything else. */
  rules: EditRules;
  /** Texts of the files that were read. */
  texts: ReadonlyMap<string, string>;
}

export async function analysePaths(options: AnalysePathsOptions): Promise<PathReport> {
  return (await analysePathsWithSites(options)).report;
}

export async function analysePathsWithSites(options: AnalysePathsOptions): Promise<PathAnalysis> {
  const parsed = flowsConfigSchema.safeParse(options.config);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Invalid section "flows" of the config:\n${formatZodError(parsed.error)}`,
    );
  const config = parsed.data;
  const root = resolve(options.root);
  const entities = new Entities(options.map, config, options.unassessed);
  const described =
    options.unassessed?.described && new Set(options.unassessed.described.map(lastName));
  if (entities.unknownTypes.length > 0)
    throw new StonekeepError(
      'CONFIG',
      `flows.models leads to no entity of the data map for: ${entities.unknownTypes.join(', ')}`,
    );
  const stage = stages(options.timeBudgetMs ?? PATHS_TIME_BUDGET_MS, options.now);

  const project = readProject(
    root,
    options.exclude ?? [],
    options.overlay,
    options.onRead,
    options.always,
  );
  const { coverage, gaps } = project;
  if (options.first !== undefined) {
    const wanted = new Set(options.first);
    const order = (x: SourceText, y: SourceText): number =>
      Number(wanted.has(y.file)) - Number(wanted.has(x.file));
    project.ts.sort(order);
    project.php.sort(order);
    project.py.sort(order);
  }
  if (options.noSchema === true) coverage.dataMap = 'none';
  const libraries = knownLibraries(project.php);
  if (libraries.length > 0) coverage.knownLibraries = libraries;
  const program = emptyProgram();
  const warnings: FlowConfigWarning[] = [];
  let raws: RawFinding[] = [];
  const unread = (
    files: readonly string[],
    reason: PathCoverage['unread'][number]['reason'],
  ): void => {
    for (const file of files) coverage.unread.push({ file, reason });
  };
  let engine: Engine | undefined;
  const aside = asideOf(root, project);
  try {
    if (project.ts.length > 0) {
      const ts = await loadTypeScript();
      const done = lowerTypeScript({
        aside,
        sentBy: project.sentBy,
        scriptOf: new Map(
          [...project.sentBy.keys()].map((x) => [
            x,
            typeScriptIn(x, project.texts.get(x) ?? '') ?? '',
          ]),
        ),
        ts,
        files: project.ts,
        known: project.known,
        aliases: pathAliases(ts, root, project.paths),
        packages: workspacePackages(root, project.paths),
        entityOf: (name) => entities.of(name),
        models: config.models,
        modelModules: config.modelModules,
        program,
        ...stage(READ_TS),
      });
      unread(done.syntaxErrors, 'syntax');
      unread(done.tooDeep, 'too_deep');
      unread(done.late, 'time');
      for (const one of done.warnings) warnings.push(one);
    }
    const php = lowerPhp({ aside, files: project.php, program, ...stage(READ_ALL) });
    unread(php.syntaxErrors, 'syntax');
    unread(php.tooDeep, 'too_deep');
    unread(php.late, 'time');
    if (project.py.length > 0) {
      // a project without Python never loads its parser
      const { lowerPython } = await import('./py-front.js');
      const py = lowerPython({
        aside,
        files: project.py,
        all: project.paths.filter((p) => PY_FILE.test(p)),
        program,
        entityOf: (name) => entities.of(name),
        ...stage(READ_ALL),
      });
      unread(py.syntaxErrors, 'syntax');
      unread(py.tooDeep, 'too_deep');
      unread(py.late, 'time');
    }
    const judge = fieldJudge(options, entities, config.models);
    engine = new Engine({
      program,
      classify: judge,
      fieldsOf: (entity) => entities.fields(entity),
      isDescribed: described && ((table) => described.has(lastName(table))),
      entityOf: (name, origin) => entities.of(name, origin),
      loggers: new Set(config.loggers),
      httpClient: config.http?.client,
      targets: new Map<string, Target>([
        ...Object.entries(config.http?.targets ?? {}),
        ...Object.entries(config.targets),
      ]),
      isNamed: (name) => Object.hasOwn(config.models, name),
      tick: stage(FOLLOW).tick,
      reuse: options.reuse,
      wantsLost: options.onLost !== undefined,
      askIn: options.askIn && new Set(options.askIn),
      hostsBefore: options.hostsBefore,
      hasBaseAddress: [...project.texts.values()].some((x) =>
        /\.defaults\s*(?:\.\s*baseURL|\[|=)/.test(x),
      ),
    });
    raws = engine.run().findings;
    // the number of passes is limited: say so when values were still changing
    for (const fn of engine.unfinished().fns) gaps.push({ code: NOT_SETTLED, pos: fn.pos });
  } catch (error) {
    if (!(error instanceof FlowBudgetError)) throw error;
    // what was found so far stands; the rest is unknown, not clean
    raws = engine?.result().findings ?? [];
    const left = engine?.unfinished();
    const known = new Set(coverage.unread.map((u) => u.file));
    if (left?.isFirst === true)
      unread(
        [...new Set(left.fns.map((fn) => fn.file))].filter((f) => !known.has(f)),
        'time',
      );
    else for (const fn of left?.fns ?? []) gaps.push({ code: NOT_SETTLED, pos: fn.pos });
  }
  for (const one of [program.gaps, engine?.result().gaps ?? []].flat()) gaps.push(one);
  const named = new Set(coverage.unread.map((u) => u.file));
  unread(
    (engine?.result().tooDeep ?? []).filter((f) => !named.has(f)),
    'too_deep',
  );
  coverage.gaps = countGaps(gaps);
  coverage.unread.sort((a, b) => compareStrings(a.file, b.file));

  const scope = options.scope ?? projectScope(root, config);
  const escapes = engine?.result().escapes ?? [];
  if (engine) options.onHosts?.(engine.hosts);
  for (const { api, host, name, pos } of engine?.moved.values() ?? [])
    options.onMoved?.({ via: api, host, name, location: place(pos) });
  for (const { taint, pos } of engine?.result().lost ?? []) {
    const { entity, model, field, category } = taint.field;
    const { ids, tables } = entities.meanings(taint.field);
    options.onLost?.({
      source: {
        entity,
        ...(model !== undefined && { model }),
        field,
        fieldIds: ids,
        ...(tables > 1 && { severalTables: true as const }),
        category,
      },
      location: place(pos),
    });
  }
  const rules = new EditRules({
    program,
    texts: project.texts,
    escapes,
    tests: engine?.result().tests ?? [],
    callsOf: (fn, param, field) => engine?.callsOf(fn, param, field) ?? [],
  });
  const { isLate } = stage(1);
  const { findings, uncalled, sites, reach } = toFindings(raws, escapes, scope, rules, entities, {
    wanted: options.fixesFor && new Set(options.fixesFor),
    isLate: () => isLate(1),
  });
  const report: PathReport = { version: 2, kind: 'possible_paths', scope, findings, coverage };
  if (uncalled.length > 0) report.uncalled = uncalled;
  if (warnings.length > 0) report.warnings = warnings;
  return { report, sites, reach, rules, texts: project.texts };
}

/** Puts the ways of fields that nobody has assessed beside the findings, not among them. */
export function askApart(report: PathReport): PathReport {
  const questions = report.findings
    .filter((f) => f.source.unassessed === true)
    .map((f) => ({ ...f, fixable: false }));
  if (questions.length === 0) return report;
  return {
    ...report,
    findings: report.findings.filter((f) => f.source.unassessed !== true),
    questions,
  };
}

/** Files that were not read for a reason that leaves the result open. */
export function isIncomplete(report: PathReport): boolean {
  return (report.warnings?.length ?? 0) > 0 || isPartial(report.coverage);
}

/** Some code was not read, or not followed to the end. */
export function isPartial(coverage: PathCoverage): boolean {
  return (
    coverage.unread.length > 0 ||
    coverage.gaps.some((g) => g.code === NOT_SETTLED) ||
    nothingRead(coverage)
  );
}

interface StageClock {
  tick: () => void;
  isLate: (share: number) => boolean;
}

/**
 * Time for the parts of the work. A part ends at a share of the whole budget and begins when it is asked
 * for, so a slow part never takes the time of the next one.
 */
function stages(
  budget: number,
  now: () => number = () => performance.now(),
): (end: number) => StageClock {
  const start = now();
  let ticks = 0;
  return (end) => {
    const from = now();
    const time = start + budget * end - from;
    let passed = -1;
    const isLate = (share: number): boolean => {
      if (share > passed && now() >= from + time * share) passed = share;
      return share <= passed;
    };
    return {
      isLate,
      tick: () => {
        // one step over a very large object takes milliseconds, so a thousand of them are too many
        if ((++ticks & 31) === 0 && isLate(1)) throw new FlowBudgetError();
      },
    };
  };
}

/** No code was read at all: the result says nothing, and least of all that there is no path. */
export function nothingRead({ files }: PathCoverage): boolean {
  return files.ts + files.js + files.php + (files.py ?? 0) === 0;
}

/** [name, how code uses it, what only its own code defines] */
const LIBRARIES: readonly [string, RegExp, RegExp][] = [
  [
    'WooCommerce',
    /\bwc_\w+\s*\(|\bWC_\w+|['"]woocommerce_\w+['"]/,
    /\bfunction\s+wc_get_order\s*\(/,
  ],
  ['WordPress', /\badd_(?:action|filter)\s*\(|\bwp_\w+\s*\(/, /\bfunction\s+add_action\s*\(/],
  [
    'PrestaShop',
    /\bextends\s+\\?Module(?:FrontController|AdminController)?\b|\bPrestaShopLogger::|\bTools::getValue\b/,
    /\bclass\s+ToolsCore\b/,
  ],
];

function knownLibraries(files: readonly SourceText[]): string[] {
  return LIBRARIES.filter(
    ([, uses, defines]) =>
      files.some((f) => uses.test(f.text)) && !files.some((f) => defines.test(f.text)),
  ).map(([name]) => name);
}

// -------------------------------------------------------------------- files

interface ProjectFiles {
  paths: string[];
  known: Set<string>;
  ts: SourceText[];
  php: SourceText[];
  py: SourceText[];
  texts: Map<string, string>;
  /** File -> place of an expression in its template -> the company whose form sends it. */
  sentBy: Map<string, ReadonlyMap<number, string>>;
  coverage: PathCoverage;
  gaps: { code: string; pos: Pos }[];
  /** Files that are not followed and may still name a function: templates, settings, tests, bundles. */
  aside: string[];
}

/** Pictures, fonts, archives and lists of versions: nothing in them names a method to call. */
const NO_WORDS =
  /\.(?:png|jpe?g|gif|webp|avif|ico|bmp|svgz|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|phar|woff2?|ttf|otf|eot|mp[34]|mov|webm|wav|ogg|sqlite3?|db|exe|dll|so|dylib|wasm|map|lock|snap)$|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|composer\.lock|yarn\.lock)$/i;
/** Above it a file that is no code is data, and no template or settings. */
const MAX_ASIDE_BYTES = 1_000_000;

/**
 * What the files aside say, read when a function is about to be called unreached, and once. A file of code
 * among them that cannot be read leaves the question open for the whole project.
 */
function asideOf(root: string, project: ProjectFiles): () => Aside {
  let aside: Aside | undefined;
  return () => {
    if (aside) return aside;
    const words = new Set<string>();
    let blind = project.coverage.unread.some(
      (u) => u.reason === 'unreadable' || u.reason === 'too_large' || u.reason === 'link',
    );
    for (const file of project.aside) {
      if (NO_WORDS.test(file)) continue;
      const isCode = isCodeFile(file) || OTHER_CODE.test(file);
      const absolute = join(root, file);
      try {
        const found = statSync(absolute);
        if (!found.isFile()) continue;
        if (found.size > (isCode ? MAX_FILE_BYTES : MAX_ASIDE_BYTES)) {
          if (isCode) blind = true;
          continue;
        }
        const text = decodeSource(readFileSync(absolute));
        if (text === undefined) {
          if (isCode) blind = true;
        } else wordsOf(text, words);
      } catch {
        if (isCode) blind = true;
      }
    }
    aside = { words, blind };
    return aside;
  };
}

function readProject(
  root: string,
  exclude: readonly string[],
  overlay?: ReadonlyMap<string, string>,
  onRead?: (file: string) => void,
  always: readonly string[] = [],
): ProjectFiles {
  const coverage: PathCoverage = {
    files: { ts: 0, js: 0, php: 0 },
    unread: [],
    unsupported: [],
    gaps: [],
  };
  const links: string[] = [];
  const skipped: string[] = [];
  const out: ProjectFiles = {
    paths: [],
    known: new Set(),
    ts: [],
    php: [],
    py: [],
    texts: new Map(),
    sentBy: new Map(),
    coverage,
    gaps: [],
    aside: [],
  };
  const list = (dir: string): void => {
    const inside = (rel: string): string => (dir === '' ? rel : `${dir}/${rel}`);
    const files = listFiles(
      join(root, dir),
      dir === '' ? exclude : [],
      (file) => coverage.unread.push({ file: inside(file), reason: 'unreadable' }),
      { onLink: (rel) => links.push(inside(rel)), onSkipped: (rel) => skipped.push(inside(rel)) },
    );
    for (const one of files.map(inside)) out.paths.push(one);
  };
  list('');
  // scripts of the CI are code of the project like any other
  const leftOut = exclude.map(globToRegExp);
  for (const dir of skipped.filter((x) => CI_DIR.test(basename(x)))) list(dir);
  const wanted = new Set(always.filter(isCodeFile));
  out.paths = [...new Set([...out.paths, ...wanted])]
    .filter((f) => !leftOut.some((x) => x.test(f)))
    .sort(compareStrings);
  for (const file of links)
    if (leadsToUnreadCode(root, file)) coverage.unread.push({ file, reason: 'link' });
  const other = new Map<string, number>();
  const skip = (code: string, file: string): void => {
    out.gaps.push({ code, pos: { file, line: 1, column: 1, start: 0, end: 0 } });
  };
  // `.git` and the caches hold no code of the project
  for (const dir of skipped) if (!basename(dir).startsWith('.')) skip('excluded_folder', dir);
  for (const file of out.paths) {
    const isPhp = PHP_FILE.test(file);
    const isComponent = isComponentFile(file);
    const isTs = TS_FILE.test(file) || isComponent;
    // whether it holds code is seen when it has been parsed
    const isTypes = DECLARATIONS.test(file);
    const isJs = JS_FILE.test(file);
    const isPy = PY_FILE.test(file);
    // the markup of a component calls methods of its script by their names
    if (isComponent) out.aside.push(file);
    if (!isPhp && !isTs && !isJs && !isPy) {
      const ext = OTHER_CODE.exec(file)?.[0].toLowerCase();
      if (ext !== undefined) other.set(ext, (other.get(ext) ?? 0) + 1);
      const twig = TWIG_FILE.test(file) ? readSource(root, file) : undefined;
      const text = typeof twig === 'string' ? twigToPhp(twig) : '';
      if (text.includes('<?')) {
        out.php.push({ file, text });
        out.texts.set(file, text);
      }
      out.aside.push(file);
      continue;
    }
    const kind = skippedKind(file);
    if (kind !== undefined) {
      skip(`${kind}_file`, file);
      out.aside.push(file);
      continue;
    }
    const source = overlay?.get(file) ?? readSource(root, file);
    if (typeof source !== 'string') {
      // one that nobody changed holds types, as its name says
      if (!isTypes || wanted.has(file)) coverage.unread.push({ file, reason: source.reason });
      continue;
    }
    onRead?.(file);
    const text = isComponent
      ? withTemplate(file, source, out.sentBy)
      : /\.blade\.php$/i.test(file)
        ? bladeToPhp(source)
        : source;
    // a component in JavaScript, or of markup only: its script stays unread, whatever its template shows
    if (isComponent && typeScriptIn(file, source) === undefined) {
      const ext = OTHER_CODE.exec(file)?.[0].toLowerCase() ?? '';
      other.set(ext, (other.get(ext) ?? 0) + 1);
    }
    if (text === undefined) continue;
    if (isComponent) skip('component_markup', file);
    if (
      !wanted.has(file) &&
      !isTypes &&
      (isPy ? /^\s*#.*@generated\b/m : /^\s*(?:\/\/|\/?\*+).*@generated\b/m).test(
        text.slice(0, 4096),
      )
    ) {
      coverage.unread.push({ file, reason: 'generated' });
      out.aside.push(file);
      continue;
    }
    if (isBundle(text)) {
      skip('library_file', file);
      out.aside.push(file);
      continue;
    }
    if (isPy) {
      coverage.files.py = (coverage.files.py ?? 0) + 1;
      out.py.push({ file, text });
    } else if (isPhp) {
      if (!text.includes('<?')) continue;
      coverage.files.php++;
      out.php.push({ file, text });
    } else {
      if (isTs && !isTypes) coverage.files.ts++;
      else if (!isTypes) coverage.files.js++;
      out.ts.push({ file, text });
      // an import finds a declaration file by its own name only
      if (!isTypes) out.known.add(file);
    }
    // the whole file: a fix writes it back, and only what it changes may be different
    out.texts.set(file, source);
  }
  coverage.unsupported = [...other]
    .map(([extension, files]) => ({ extension, files }))
    .sort((a, b) => b.files - a.files || compareStrings(a.extension, b.extension));
  return out;
}

/** The script of a component and the addresses in its template, one over the other in their places. */
function withTemplate(
  file: string,
  source: string,
  sentBy: Map<string, ReadonlyMap<number, string>>,
): string | undefined {
  const script = typeScriptIn(file, source);
  const all = foreignForms(source);
  const bound = boundAddresses(
    file,
    source,
    (at) => all.find((f) => at > f.from && at < f.to)?.host,
  );
  if (!bound) return script;
  sentBy.set(file, bound.forms);
  if (script === undefined) return bound.code;
  let text = '';
  for (let i = 0; i < source.length; i++)
    text += /\s/.test(bound.code[i] ?? ' ') ? (script[i] ?? ' ') : (bound.code[i] ?? ' ');
  return text;
}

/** A link to a folder or to a code file that is not read at its real place either. */
function leadsToUnreadCode(root: string, rel: string): boolean {
  try {
    const top = realpathSync(root);
    const real = realpathSync(join(root, rel));
    const isInside = real === top || real.startsWith(top + sep);
    const inside = isInside ? real.slice(top.length).split(sep) : [];
    if (isInside && !inside.some((part) => DEFAULT_EXCLUDED_DIRS.includes(part))) return false;
    return (
      statSync(real).isDirectory() ||
      [PHP_FILE, TS_FILE, JS_FILE, PY_FILE].some((x) => x.test(real))
    );
  } catch {
    // it leads nowhere
    return [PHP_FILE, TS_FILE, JS_FILE, PY_FILE].some((x) => x.test(rel));
  }
}

function readSource(root: string, path: string): string | { reason: 'too_large' | 'unreadable' } {
  const absolute = join(root, path);
  try {
    const found = statSync(absolute);
    if (!found.isFile()) return { reason: 'unreadable' }; // a pipe would be waited for
    if (found.size > MAX_FILE_BYTES) return { reason: 'too_large' };
    return decodeSource(readFileSync(absolute)) ?? { reason: 'unreadable' };
  } catch {
    return { reason: 'unreadable' };
  }
}

const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function readJson(root: string, path: string): Record<string, unknown> | undefined {
  const text = readSource(root, path);
  if (typeof text !== 'string') return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function workspacePackages(root: string, paths: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of paths) {
    if (basename(path) !== 'package.json') continue;
    const name = readJson(root, path)?.name;
    if (typeof name === 'string' && name !== '') out.set(name, folderOf(path));
  }
  return out;
}

/** Aliases of `tsconfig.json`/`jsconfig.json`, also through a relative `extends`. */
function pathAliases(ts: TypeScript, root: string, paths: readonly string[]): PathAliases[] {
  const known = new Set(paths);
  const read = (path: string, depth: number): Omit<PathAliases, 'folder'> | undefined => {
    const text = readSource(root, path);
    if (typeof text !== 'string' || depth > 4) return undefined;
    const raw = ts.parseConfigFileTextToJson(path, text).config as
      { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } } | undefined;
    const own = raw?.compilerOptions;
    const mapped: Record<string, string[]> = {};
    if (typeof own?.paths === 'object' && own.paths !== null)
      for (const [k, v] of Object.entries(own.paths))
        if (Array.isArray(v)) mapped[k] = v.filter((x): x is string => typeof x === 'string');
    const baseUrl = typeof own?.baseUrl === 'string' ? own.baseUrl : undefined;
    if (Object.keys(mapped).length > 0 || baseUrl !== undefined) return { baseUrl, paths: mapped };
    if (typeof raw?.extends !== 'string' || !raw.extends.startsWith('.')) return undefined;
    const up = normal(`${folderOf(path)}/${raw.extends}`);
    const parent = known.has(up) ? up : `${up}.json`;
    const found = known.has(parent) ? read(parent, depth + 1) : undefined;
    if (!found) return undefined;
    // paths of the parent start at the parent
    const from = relativeFolder(folderOf(path), folderOf(parent));
    return { paths: found.paths, baseUrl: `${from}/${found.baseUrl ?? '.'}` };
  };
  return paths
    .filter((p) => /^(?:ts|js)config(?:\.[\w-]+)?\.json$/.test(basename(p)))
    .flatMap((p) => {
      const found = read(p, 0);
      return found ? [{ folder: folderOf(p), ...found }] : [];
    });
}

function normal(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') out.pop();
    else if (part !== '' && part !== '.') out.push(part);
  }
  return out.join('/');
}

function relativeFolder(from: string, to: string): string {
  const a = from === '' ? [] : from.split('/');
  const b = to === '' ? [] : to.split('/');
  while (a.length > 0 && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return [...a.map(() => '..'), ...b].join('/') || '.';
}

export function projectScope(root: string, config: FlowsConfig): PathReport['scope'] {
  const organization = config.organization ?? '-';
  if (config.project !== undefined)
    return { organization, project: config.project, projectFrom: 'configuration' };
  const name = readJson(root, 'package.json')?.name;
  return typeof name === 'string' && name !== ''
    ? { organization, project: name.slice(0, 120), projectFrom: 'package' }
    : { organization, project: basename(root), projectFrom: 'folder' };
}

// -------------------------------------------------------------------- fields

/** Where the map has the models of an ORM from. */
const SOURCE_OF: Partial<Record<string, string>> = { prisma: 'prisma', typeorm: 'typeorm' };

/** One spelling of a model or a field: `Klient`, `klienci` in a path are no reason for another id. */
const inCode = (name: string): string =>
  name
    .split('.')
    .map((part) => nameForms(part).pop() ?? part)
    .join('.');

/** Entities of the data map by the names the code uses for them. */
class Entities {
  readonly unknownTypes: string[] = [];
  private readonly byName = new Map<string, string>();
  private readonly byEntity = new Map<string, DataMapField[]>();
  /** Entities that a person named for a type of the code. */
  private readonly chosen = new Set<string>();

  constructor(map: DataMap, config: FlowsConfig, unassessed?: Unassessed) {
    // a table without one personal field is in no map, and still a person may say which type it is
    const open = new Set(unassessed?.tables.map((t) => t.table));
    for (const f of map.fields) {
      const list = this.byEntity.get(f.entity) ?? [];
      list.push(f);
      this.byEntity.set(f.entity, list);
    }
    for (const entity of this.byEntity.keys())
      for (const form of nameForms(entity.split('.').pop() ?? entity))
        if (!this.byName.has(form)) this.byName.set(form, entity);
    for (const [type, entity] of Object.entries(config.models)) {
      if (!this.byEntity.has(entity)) {
        if (!open.has(entity)) this.unknownTypes.push(type);
      } else {
        this.byName.set(type.toLowerCase(), entity);
        this.chosen.add(entity);
      }
    }
  }

  /** `origin`: how the code reaches it. A Prisma model is none of the tables of an SQL file. */
  of(name: string, origin?: string): string | undefined {
    if (this.byEntity.has(name)) return name;
    for (const form of nameForms(name.split('.').pop() ?? name)) {
      const found = this.byName.get(form);
      if (found === undefined) continue;
      const source = SOURCE_OF[origin ?? ''];
      if (source === undefined || this.chosen.has(found) || this.has(found, source)) return found;
      const other = [...this.byEntity.keys()].find(
        (x) => this.has(x, source) && nameForms(x.split('.').pop() ?? x).includes(form),
      );
      return other ?? found;
    }
    return undefined;
  }

  private has(entity: string, source: string): boolean {
    return this.byEntity.get(entity)?.some((f) => f.source === source) === true;
  }

  /** Names that the map has for a word in the code: earlier ids of a path were made of them. */
  namesFor({ entity, field, model }: FieldRef): [entity: string, field: string][] {
    const forms = new Set(
      [entity, model ?? entity].flatMap((x) => nameForms(x.split('.').pop() ?? x)),
    );
    const plain = squeeze(field);
    const out: [string, string][] = [[entity, field]];
    for (const [x, fields] of this.byEntity) {
      if (!nameForms(x.split('.').pop() ?? x).some((form) => forms.has(form))) continue;
      out.push([x, field]);
      for (const f of fields) if (squeeze(f.field) === plain) out.push([x, f.field]);
    }
    if (model !== undefined) out.push([model, field]);
    return out;
  }

  /**
   * Everything in the map that a field of a finding can mean. Two schemas may have a table of one name,
   * and `User` of one source and `users` of another are the same word in code: none of them is dropped.
   */
  meanings({ entity, field, origin }: FieldRef): { ids: string[]; tables: number } {
    const mapped = origin === 'request' ? undefined : this.of(entity);
    if (mapped === undefined) return { ids: [], tables: 0 };
    const forms = new Set(nameForms(mapped.split('.').pop() ?? mapped));
    const same = this.chosen.has(mapped)
      ? [mapped]
      : [...this.byEntity.keys()].filter((e) =>
          nameForms(e.split('.').pop() ?? e).some((form) => forms.has(form)),
        );
    const plain = squeeze(field);
    const all = same
      .flatMap((e) => this.byEntity.get(e) ?? [])
      .filter((f) => field === '*' || squeeze(f.field) === plain);
    // the client of an ORM reads its own models, whatever tables have the same name elsewhere
    const source = SOURCE_OF[origin];
    const own = all.filter((f) => f.source === source);
    const found = source !== undefined && own.length > 0 ? own : all;
    const tables = found.map((f) =>
      f.id.endsWith(`.${f.field}`) ? f.id.slice(0, -f.field.length - 1) : f.entity,
    );
    return {
      ids: [...new Set(found.map((f) => f.id))].sort(compareStrings),
      tables: new Set(tables).size,
    };
  }

  fields(entity: string): string[] {
    return (this.byEntity.get(entity) ?? []).map((f) => f.field);
  }

  field(entity: string, name: string): DataMapField | undefined {
    const fields = this.byEntity.get(entity);
    if (!fields) return undefined;
    const plain = squeeze(name);
    return fields.find((f) => f.field === name) ?? fields.find((f) => squeeze(f.field) === plain);
  }
}

/** `firstName`, `first_name` and `FIRST_NAME` are one field: an ORM maps one onto the other. */
const squeeze = (name: string): string => name.replace(/[_-]/g, '').toLowerCase();

/** `Order`, `orders`, `order_item`: one form for all, English plural dropped. */
function nameForms(name: string): string[] {
  const low = squeeze(name);
  const out = [low];
  if (/(?:ss|x|ch|sh)es$/.test(low)) out.push(low.slice(0, -2));
  if (low.endsWith('ies')) out.push(`${low.slice(0, -3)}y`);
  else if (low.endsWith('s') && !low.endsWith('ss')) out.push(low.slice(0, -1));
  return out;
}

/** By the name of the table and of the column, as the code may write them. */
function openColumns(
  all: Unassessed | undefined,
  models: Readonly<Record<string, string>> = {},
): (entity: string | undefined, field: string) => 'field' | 'table' | undefined {
  const known = new Map<string, 'field' | 'table'>();
  const add = (entity: string, field: string, kind: 'field' | 'table'): void => {
    for (const form of nameForms(entity.split('.').pop() ?? entity))
      known.set(`${form}\u0000${squeeze(field)}`, kind);
  };
  for (const { table, columns } of all?.tables ?? [])
    for (const c of columns) add(table, c, 'table');
  for (const { entity, field } of all?.fields ?? []) add(entity, field, 'field');
  return (entity, field) => {
    if (entity === undefined || known.size === 0) return undefined;
    // a table without one personal field is in no map, so only the settings connect a type with it
    const table = Object.hasOwn(models, entity) ? (models[entity] ?? entity) : entity;
    for (const form of nameForms(table.split('.').pop() ?? table)) {
      const found = known.get(`${form}\u0000${squeeze(field)}`);
      if (found) return found;
    }
    return undefined;
  };
}

function fieldJudge(
  options: AnalysePathsOptions,
  entities: Entities,
  models: Readonly<Record<string, string>>,
): (entity: string | undefined, field: string) => FieldJudgement | undefined {
  const { ruleSet, overrides = {} } = options;
  const cache = new Map<string, FieldJudgement | undefined>();
  const other: FieldJudgement | undefined =
    options.everyField === true
      ? { category: 'other', basis: 'name_rule', plain: true }
      : undefined;
  const open = openColumns(options.unassessed, models);
  const judge = (entity: string | undefined, field: string): FieldJudgement | undefined => {
    const mapped = entity === undefined ? undefined : entities.of(entity);
    if (mapped !== undefined) {
      const f = entities.field(mapped, field);
      if (f)
        return {
          category: f.category,
          basis: 'data_map',
          rule: f.rule,
          schemaFile: f.location.file,
        };
      // a person decided that it is no personal data
      if (overrides[`${mapped}.${field}`]?.ignore === true) return undefined;
    }
    // the rules read it as the German word for a child; in code it is a sort of something
    if (field === 'kind') return undefined;
    let found = classify({ names: [field], entity: mapped ?? entity }, ruleSet);
    // `tenant` may be a company, but not when the map says it has a surname
    if (
      found?.reason?.doubts !== undefined &&
      mapped !== undefined &&
      entities.fields(mapped).some((f) => entities.field(mapped, f)?.category === 'identity')
    )
      found = classify({ names: [field] }, ruleSet);
    if (found && found.confidence >= NAME_CONFIDENCE)
      return {
        category: found.category,
        basis: 'name_rule',
        rule: found.rule,
        strong: found.confidence >= STRONG_NAME,
      };
    const left = open(mapped ?? entity, field);
    return left && { category: 'unknown', basis: 'data_map', unassessed: left };
  };
  return (entity, field) => {
    const key = `${entity ?? ''}\u0000${field}`;
    if (!cache.has(key)) cache.set(key, judge(entity, field) ?? other);
    return cache.get(key);
  };
}

// -------------------------------------------------------------------- findings

const place = (p: Pos): PathLocation => ({ file: p.file, line: p.line, column: p.column });

const samePlace = (a: PathLocation, b: PathLocation): boolean =>
  a.file === b.file && a.line === b.line && a.column === b.column;

const spot = (p: PathLocation): string => `${p.file}|${p.line}|${p.column}`;

function comparePlaces(a: PathLocation, b: PathLocation): number {
  return compareStrings(a.file, b.file) || a.line - b.line || a.column - b.column;
}

/** Ids that this path had before they were made of the code alone. */
function formerIds(
  id: string,
  kinds: readonly string[],
  idOf: (entity: string, field: string) => string,
  names: readonly [string, string][],
): [id: string, variant: string][] {
  const ids = new Set(names.map(([entity, field]) => idOf(entity, field)));
  ids.delete(id);
  return [...ids].map((x) => [x, digest([x, ...kinds])]);
}

function toFindings(
  raws: readonly RawFinding[],
  escapes: readonly Escape[],
  scope: PathReport['scope'],
  rules: EditRules,
  entities: Entities,
  preview: { wanted: ReadonlySet<string> | undefined; isLate: () => boolean },
): {
  findings: PathFinding[];
  uncalled: PathFinding[];
  sites: Map<string, FindingSites>;
  reach: Map<string, Reach>;
} {
  const reach = new Map<string, Reach>();
  const arrived = new Set<string>();
  const arrive = (what: string, t: Taint, pos: Pos, title: string, id?: string): void => {
    const isAssumed = t.given !== undefined;
    const key = `${what}|${form(t)}|${isAssumed ? 'assumed' : ''}`;
    const r = reach.get(key) ?? { id, title, places: [], isAssumed };
    const here = place(pos);
    const there = `${key}|${spot(here)}`;
    if (!arrived.has(there)) r.places.push(here);
    arrived.add(there);
    reach.set(key, r);
  };
  const form = (t: Taint): string =>
    `${[...new Set(t.tf.map((x) => x.kind))].sort().join()}|${t.review === true ? '?' : ''}`;
  for (const { taint, pos } of escapes) {
    const { entity, field } = taint.field;
    arrive(`${entity}|${field}`, taint, pos, `${entity}.${field}`);
  }
  const at = (r: RawFinding): string => `${r.sink.kind}|${r.sink.pos.file}|${r.sink.pos.start}`;
  // a question is not asked where the answer is known
  const certain = new Set(
    raws.filter((r) => r.taint.review !== true).map((r) => `${at(r)}|${r.taint.field.category}`),
  );
  const certainSinks = new Set(raws.filter((r) => r.taint.review !== true).map(at));
  const certainFields = new Set(
    raws
      .filter((r) => r.taint.review !== true)
      .map((r) => `${at(r)}|${r.taint.field.entity}|${r.taint.field.field}`),
  );
  const sites = new Map<string, FindingSites>();
  const groups = new Map<
    string,
    {
      id: string;
      variant: string;
      raws: RawFinding[];
      former: Map<string, string>;
      uncalled: boolean;
    }
  >();
  const everyPlace = new Map<string, RawFinding[]>();
  for (const r of raws) {
    const { field, review, tf } = r.taint;
    const idOf = (entity: string, name: string): string =>
      digest([
        scope.organization,
        scope.project,
        entity,
        name,
        r.sink.kind,
        r.sink.api,
        r.sink.recipient.name,
      ]);
    // made of what the code says: a table that is added somewhere makes no new path
    const id = idOf(inCode(field.model ?? field.entity), squeeze(field.field));
    const kinds = [...new Set(tf.map((x) => x.kind))].sort();
    const former = formerIds(id, kinds, idOf, entities.namesFor(field));
    const title = `${field.entity}.${field.field} -> ${r.sink.kind}:${r.sink.recipient.name}`;
    arrive(id, r.taint, r.sink.pos, title, id);
    const places = everyPlace.get(id);
    if (places) places.push(r);
    else everyPlace.set(id, [r]);
    if (review === true) {
      // a guess adds nothing where this kind of data arrives anyway; a field that was really read does
      const isGuess = r.taint.limits.includes('origin_guessed');
      if (isGuess && certain.has(`${at(r)}|${field.category}`)) continue;
      if (certainFields.has(`${at(r)}|${field.entity}|${field.field}`)) continue;
      if (field.field === '*' && certainSinks.has(at(r))) continue;
    }
    const variant = digest([id, ...kinds]);
    // what nothing calls stands apart, also when the same field goes to the same recipient elsewhere
    const uncalled = r.uncalled === true;
    const key = uncalled ? `${variant}|uncalled` : variant;
    const group = groups.get(key) ?? {
      id,
      variant,
      raws: [],
      former: new Map<string, string>(),
      uncalled,
    };
    for (const [x, y] of former) group.former.set(x, y);
    group.raws.push(r);
    groups.set(key, group);
  }
  const findings: PathFinding[] = [];
  const apart: PathFinding[] = [];
  rules.findings = [...groups.values()].flatMap((g) => g.raws.map((raw) => ({ id: g.id, raw })));
  // a fix has to reach every place of the path, also one that is only a question and not shown
  const isFixable = new Map<string, boolean | 'late'>();
  const canFix = (id: string): boolean | 'late' => {
    if (preview.wanted?.has(id) === false) return false;
    let can = isFixable.get(id);
    if (can === undefined) {
      can = true;
      for (const raw of everyPlace.get(id) ?? []) {
        // the path was found and stays; only nobody knows whether it can be cut
        if (preview.isLate()) can = 'late';
        else if (rules.isFixable(raw, id)) continue;
        else can = false;
        break;
      }
      isFixable.set(id, can);
    }
    return can;
  };
  // a place that the program comes to is said once, with the ways that are followed
  const placeOf = (variant: string, r: RawFinding): string =>
    `${variant}|${r.sink.pos.file}|${r.sink.pos.start}`;
  const reached = new Set<string>();
  for (const group of groups.values())
    if (!group.uncalled) for (const r of group.raws) reached.add(placeOf(group.variant, r));
  for (const group of groups.values()) {
    const { variant } = group;
    if (group.uncalled) group.raws = group.raws.filter((r) => !reached.has(placeOf(variant, r)));
    // the same field already goes to the same recipient for certain: one more question adds nothing
    if (group.raws.some((r) => r.taint.review !== true))
      group.raws = group.raws.filter((r) => r.taint.review !== true);
    // the plainest example first: certain before uncertain, short before long
    const ordered = [...group.raws].sort(
      (a, b) =>
        Number(a.taint.review === true) - Number(b.taint.review === true) ||
        a.taint.limits.length - b.taint.limits.length ||
        comparePlaces(a.sink.pos, b.sink.pos) ||
        a.taint.steps.length - b.taint.steps.length,
    );
    const [first] = ordered;
    if (!first) continue;
    const known = sites.get(variant);
    sites.set(variant, {
      id: group.id,
      variant,
      raws: known ? [...known.raws, ...ordered] : ordered,
    });
    // a function that nothing calls is removed, not mended
    const fixable = group.uncalled ? false : canFix(group.id);
    const finding = toFinding(
      first,
      ordered,
      group.id,
      variant,
      scope,
      fixable,
      entities.meanings(first.taint.field),
      group.former,
    );
    if (group.uncalled) apart.push({ ...finding, uncalled: true });
    else findings.push(finding);
  }
  const inOrder = (a: PathFinding, b: PathFinding): number =>
    comparePlaces(a.sink.location, b.sink.location) ||
    compareStrings(a.source.entity, b.source.entity) ||
    compareStrings(a.source.field, b.source.field) ||
    compareStrings(a.variant, b.variant);
  findings.sort(inOrder);
  apart.sort(inOrder);
  return { findings, uncalled: apart, sites, reach };
}

function toFinding(
  first: RawFinding,
  all: readonly RawFinding[],
  id: string,
  variant: string,
  scope: PathReport['scope'],
  fixable: boolean | 'late',
  means: { ids: string[]; tables: number },
  former: ReadonlyMap<string, string>,
): PathFinding {
  const { taint, sink } = first;
  const { field } = taint;
  const limits = new Set(
    taint.limits.filter((l): l is PathLimit => (PATH_LIMITS as readonly string[]).includes(l)),
  );
  if (sink.kind === 'http' && sink.recipient.kind === 'unknown') limits.add('dynamic_target');
  const certainty: PathCertainty =
    taint.review === true
      ? 'needs_review'
      : limits.has('opaque_call') || limits.has('dynamic_target') || limits.has('origin_guessed')
        ? 'uncertain'
        : 'followed';
  const location = place(sink.pos);
  const path: PathFinding['path'] = [];
  for (const s of taint.steps) {
    if (s.kind === 'mix') continue;
    const here = place(s.pos);
    const last = path[path.length - 1];
    if (last && last.step === s.kind && samePlace(last.location, here)) continue;
    path.push(
      s.name === undefined
        ? { step: s.kind, location: here }
        : { step: s.kind, name: s.name, location: here },
    );
  }
  const places = new Map(all.map(({ sink: { pos } }) => [spot(pos), place(pos)]));
  places.delete(spot(location));
  const alsoAt = [...places.values()];
  return {
    id,
    variant,
    ...(former.size > 0 ? { former: [...former].map(([x, y]) => ({ id: x, variant: y })) } : {}),
    kind: 'possible_path',
    source: {
      organization: scope.organization,
      project: scope.project,
      entity: field.entity,
      ...(field.model !== undefined ? { model: field.model } : {}),
      field: field.field,
      fieldIds: means.ids,
      ...(means.tables > 1 ? { severalTables: true as const } : {}),
      category: field.category,
      ...(field.unassessed && { unassessed: true as const }),
      basis: field.basis,
      ...(field.rule !== undefined ? { rule: field.rule } : {}),
      origin: field.origin,
      ...(field.schemaFile !== undefined ? { schemaFile: field.schemaFile } : {}),
      location: place(taint.steps[0]?.pos ?? sink.pos),
    },
    path,
    transformations: taint.tf.map((t) => ({ kind: t.kind, via: t.via, location: place(t.pos) })),
    sink: {
      kind: sink.kind,
      api: sink.api,
      recipient: sink.recipient,
      function: sink.fn,
      location,
    },
    alsoAt: alsoAt.sort(comparePlaces),
    certainty,
    limits: PATH_LIMITS.filter((l) => limits.has(l)),
    reproduce: `stonekeep flows --pokaz ${id}`,
    fixable: fixable === true,
    ...(fixable === 'late' && { fixUnchecked: true as const }),
  };
}

function countGaps(gaps: readonly { code: string; pos: Pos }[]): CoverageItem[] {
  const byCode = new Map<string, Map<string, PathLocation>>();
  for (const { code, pos } of gaps) {
    const places = byCode.get(code) ?? new Map<string, PathLocation>();
    places.set(`${pos.file}:${pos.line}:${pos.column}`, place(pos));
    byCode.set(code, places);
  }
  return [...byCode]
    .sort(([a], [b]) => compareStrings(a, b))
    .map(([code, places]) => ({
      code,
      count: places.size,
      at: [...places.values()].sort(comparePlaces).slice(0, MAX_PLACES),
      ...(places.size > MAX_PLACES ? { more: places.size - MAX_PLACES } : {}),
    }));
}
