import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type ts from 'typescript';
import { StonekeepError } from '../errors.js';
import { isComponentFile, typeScriptIn } from '../changes/component.js';
import { mayHoldTypeScript, isDeclarationFile } from '../changes/unread.js';
import { globToRegExp, listFiles } from '../files.js';
import { formatZodError } from '../rules.js';
import { MAX_FILE_BYTES, decodeSource } from '../scanner.js';
import { compareStrings } from '../text.js';
import type { DataMap } from '../types.js';
import { flowsConfigSchema, type FlowsConfigInput } from './config.js';
import {
  FlowBudgetError,
  loadTypeScript,
  type FlowUnit,
  type TraceUnit,
  type TypeScript,
} from './internal.js';
import { traceUnit } from './propagate.js';
import { isFunctionWithBody, walk } from './scopes.js';
import { ModuleCheck, buildModelIndex, createFileContext, type ProjectFiles } from './sources.js';
import type { FlowAnalysis, FlowFinding } from './types.js';

export const DEFAULT_TIME_BUDGET_MS = 30_000;

export interface AnalyseFlowsOptions {
  /** Project root; the same one the data map was made from. */
  root: string;
  /** Section `flows` of the configuration. Without it nothing is read and nothing is reported. */
  config: FlowsConfigInput | undefined;
  map: DataMap;
  /** Glob patterns to skip, as `exclude` of the configuration. */
  exclude?: readonly string[] | undefined;
  /** Analyse only these files (POSIX paths relative to the root), e.g. those of a pull request. */
  files?: readonly string[] | undefined;
  /** Files that are not reached in this time are listed as incomplete. */
  timeBudgetMs?: number | undefined;
  /** Read before all the others, e.g. the files of a change: what time runs out for comes last. */
  first?: readonly string[] | undefined;
  /**
   * Read these too, whatever their folder (`dist`, `vendor`) or a mark `@generated` says: the files of
   * a change that git keeps. Only `exclude` leaves them out.
   */
  always?: readonly string[] | undefined;
  /**
   * Called for a file that is in `incomplete` only because the analysis did not get to its end: out
   * of time, nested too deeply, or the file (or a folder) could not be opened at that moment.
   * Another run or another version of the project may well read it.
   */
  onUnfinished?: ((file: string) => void) | undefined;
  /** The clock of the budget, in milliseconds. */
  now?: (() => number) | undefined;
}

/**
 * Follow mapped personal-data fields to logs and to the configured HTTP client, inside one function
 * at a time. Reads TypeScript files as text: nothing is executed, compiled or type-checked, and no
 * `tsconfig.json`, package or `.env` file is opened. Findings never carry source text.
 */
export function analyseFlows(options: AnalyseFlowsOptions): Promise<FlowAnalysis> {
  return analyseFlowsWith(traceUnit, options);
}

/** {@link analyseFlows} with another way to follow values; the tests of this layer use their own. */
export async function analyseFlowsWith(
  trace: TraceUnit,
  options: AnalyseFlowsOptions,
): Promise<FlowAnalysis> {
  const analysis: FlowAnalysis = { version: 1, findings: [], filesAnalysed: 0, incomplete: [] };
  if (options.config === undefined) return analysis;
  const parsed = flowsConfigSchema.safeParse(options.config);
  if (!parsed.success)
    throw new StonekeepError(
      'CONFIG',
      `Invalid section "flows" of the config:\n${formatZodError(parsed.error)}`,
    );
  const config = parsed.data;
  const models = buildModelIndex(options.map, config);
  // a misspelt entity would look like a project without any flow
  if (models.unknownTypes.length > 0)
    throw new StonekeepError(
      'CONFIG',
      // the type name only: what stands at the wrong entity could be anything that was pasted there
      `flows.models leads to no entity of the data map for: ${models.unknownTypes.join(', ')}`,
    );

  const ts = await loadTypeScript();
  const clock = options.now ?? (() => performance.now());
  const deadline = clock() + (options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS);
  const expired = (): boolean => clock() >= deadline;
  let ticks = 0;
  const tick = (): void => {
    // the clock is slower than a step of the walk
    if ((++ticks & 255) === 0 && expired()) throw new FlowBudgetError();
  };

  const root = resolve(options.root);
  const incomplete = new Set<string>();
  const unfinished = (file: string): void => {
    incomplete.add(file);
    options.onUnfinished?.(file);
  };
  const leftOut = (options.exclude ?? []).map(globToRegExp);
  const always = new Set(
    (options.always ?? []).filter((f) => mayHoldTypeScript(f) && !leftOut.some((re) => re.test(f))),
  );
  const paths = [
    ...new Set([
      ...listFiles(root, options.exclude ?? [], unfinished).filter(mayHoldTypeScript),
      ...always,
    ]),
  ];
  // what an import can lead to: a declaration file is found by its own name only
  const known = new Set(paths.filter((f) => !isDeclarationFile(f)));
  const wanted = options.files && new Set(options.files);
  const early = new Set(options.first);
  // The disk lists files in an order of its own. What is left out must not depend on that.
  const ordered = paths.sort(
    (a, b) => Number(early.has(b)) - Number(early.has(a)) || compareStrings(a, b),
  );

  /** Files that imports of a mapped class pass through. The same few are asked for again and again. */
  const barrels = new Map<string, ts.SourceFile | undefined>();
  const project: ProjectFiles = {
    paths: known,
    parse(path) {
      if (!barrels.has(path)) {
        const source = readSource(root, path);
        const text = source === undefined ? undefined : typeScriptIn(path, source);
        barrels.set(path, text === undefined ? undefined : parseSource(ts, path, text));
      }
      return barrels.get(path);
    },
  };

  const findings = new Map<string, FlowFinding>();
  const modules = new ModuleCheck();
  let everything = wanted === undefined;
  for (const file of ordered) {
    if (wanted && !wanted.has(file)) continue;
    if (expired()) {
      everything = false;
      unfinished(file);
      continue;
    }
    // a declaration file that nobody changed and that cannot be read holds types, as its name says
    const types = isDeclarationFile(file) && !always.has(file);
    const source = readSource(root, file, unfinished);
    if (source === undefined && types) continue;
    if (source === undefined) {
      incomplete.add(file);
      continue;
    }
    const text = typeScriptIn(file, source);
    if (text === undefined) continue; // a component in JavaScript, or of markup only
    // A source needs a type by name. Most files of a project have none and need no syntax tree.
    if (!models.typeNames.some((name) => text.includes(name))) {
      if (!isDeclarationFile(file)) analysis.filesAnalysed++;
      continue;
    }
    if (isGenerated(text) && !always.has(file) && !isDeclarationFile(file)) {
      incomplete.add(file);
      continue;
    }
    try {
      const sourceFile = parseSource(ts, file, text);
      if (isDeclarationFile(file) && sourceFile && !holdsCode(ts, sourceFile)) continue;
      if (sourceFile === undefined) {
        incomplete.add(file);
        continue;
      }
      const ctx = createFileContext({
        ts,
        file,
        sourceFile,
        config,
        models,
        project,
        modules,
        tick,
      });
      const found = unitsOf(ts, sourceFile).flatMap((unit) => trace(ctx, unit));
      for (const finding of found) findings.set(JSON.stringify(sortKey(finding)), finding);
      analysis.filesAnalysed++;
    } catch (error) {
      if (error instanceof StonekeepError) throw error;
      // Out of time, or nested too deeply for the stack. One file must not take the others with it.
      // The error is dropped on purpose: its text could quote the source.
      unfinished(file);
    }
  }

  analysis.findings = [...findings.values()]
    .map((finding) => ({ finding, key: sortKey(finding) }))
    .sort((a, b) => compareKeys(a.key, b.key))
    .map(({ finding }) => finding);
  analysis.incomplete = [...incomplete].sort(compareStrings);
  const warnings = modules.warnings(models, everything);
  if (warnings.length > 0) analysis.warnings = warnings;
  return analysis;
}

/**
 * Does a declaration file do anything? Its name promises types only, but a bundler runs what stands in
 * it, and the compiler says nothing with `skipLibCheck`. A body, a statement or a value that is made is
 * code; a constant (`declare const version = '1.0'`) is not.
 */
export function holdsCode(ts: TypeScript, root: ts.SourceFile): boolean {
  const constant = (e: ts.Expression | undefined): boolean =>
    e === undefined ||
    ts.isLiteralExpression(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(e) && ts.isLiteralExpression(e.operand)) ||
    ts.isIdentifier(e) ||
    (ts.isPropertyAccessExpression(e) && constant(e.expression));
  const declares = (node: ts.Statement): boolean => {
    if (ts.isVariableStatement(node))
      return node.declarationList.declarations.every((d) => constant(d.initializer));
    if (ts.isFunctionDeclaration(node)) return node.body === undefined;
    if (ts.isClassDeclaration(node))
      return node.members.every(
        (m) =>
          !ts.isClassStaticBlockDeclaration(m) &&
          (ts.isPropertyDeclaration(m) ? constant(m.initializer) : !isFunctionWithBody(ts, m)),
      );
    if (ts.isModuleDeclaration(node))
      return node.body === undefined || !ts.isModuleBlock(node.body)
        ? true
        : node.body.statements.every(declares);
    if (ts.isExportAssignment(node)) return constant(node.expression);
    return (
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isNamespaceExportDeclaration(node) ||
      ts.isEmptyStatement(node)
    );
  };
  return !root.statements.every(declares);
}

/** Text of a file, or `undefined` when it is too large, binary or unreadable. */
function readSource(
  root: string,
  path: string,
  onError?: (path: string) => void,
): string | undefined {
  const absolute = join(root, path);
  try {
    if (statSync(absolute).size > MAX_FILE_BYTES) return undefined;
    return decodeSource(readFileSync(absolute));
  } catch {
    // e.g. held by another program: the file is there and says something that nobody has read
    onError?.(path);
    return undefined;
  }
}

/** `@generated` in a comment near the top: nobody edits the file, so it is not read further. */
function isGenerated(text: string): boolean {
  return /^\s*(?:\/\/|\/?\*+).*@generated\b/m.test(text.slice(0, 4096));
}

/** Syntax tree of one file, or `undefined` when it has syntax errors: a repaired tree may mislead. */
function parseSource(ts: TypeScript, file: string, text: string): ts.SourceFile | undefined {
  const path = isComponentFile(file) ? `${file}.ts` : file;
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  // A program of this one file, without a library and without resolving imports: the public way to
  // ask for syntax errors. It reads nothing from the disk.
  const program = ts.createProgram({
    rootNames: [path],
    options: { noLib: true, noResolve: true, types: [] },
    host: {
      getSourceFile: (name) => (name === path ? sourceFile : undefined),
      getDefaultLibFileName: () => '',
      writeFile: () => undefined,
      getCurrentDirectory: () => '',
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      fileExists: (name) => name === path,
      readFile: () => undefined,
    },
  });
  return program.getSyntacticDiagnostics(sourceFile).length > 0 ? undefined : sourceFile;
}

/** The module itself and every function that no other function encloses, in source order. */
export function unitsOf(ts: TypeScript, sourceFile: ts.SourceFile): FlowUnit[] {
  const units: FlowUnit[] = [sourceFile];
  walk(ts, sourceFile, (node) => {
    if (!isFunctionWithBody(ts, node)) return true;
    units.push(node);
    return false;
  });
  return units;
}

type SortKey = readonly (string | number)[];

/** Everything a reader can see. Two findings with equal keys say the same. */
function sortKey({ source, sink, steps, certainty, limits }: FlowFinding): SortKey {
  return [
    sink.location.file,
    sink.location.line,
    source.fieldId,
    source.location.file,
    source.location.line,
    sink.kind,
    sink.recipient,
    sink.recipientName ?? '',
    certainty,
    steps.join(),
    limits.join(),
    source.basis,
  ];
}

function compareKeys(a: SortKey, b: SortKey): number {
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i], b[i]];
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x - y;
    } else {
      const order = compareStrings(String(x), String(y));
      if (order !== 0) return order;
    }
  }
  return 0;
}
